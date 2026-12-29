import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { agentProviderName } from "@openbot/contracts/agent-providers";
import {
  AGENT_PROVIDERS,
  type AgentTask,
  isAgentTask,
  WORKFLOW_BUILDER_AGENT_ID,
  type WorkflowGraph,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_PROTOCOL_V1_WEBSOCKET,
  TEAM_PROTOCOL_VERSION_HEADER,
} from "@openbot/contracts/team-protocol";
import { AGENT_TASKS_CAPABILITY, AGENT_TASKS_ROUTES } from "@openbot/contracts/team-protocol/agent-tasks-v1";
import { teamCapabilitiesForProtocol, teamCapabilityHeaders } from "@openbot/contracts/team-protocol/current";
import { decodeProviderUseResponse, PROVIDER_USE_ROUTES } from "@openbot/contracts/team-protocol/provider-use-v1";
import { TEAM_PROTOCOL_V10 } from "@openbot/contracts/team-protocol/v10";
import {
  WORKFLOW_BUILDER_CAPABILITY,
  WORKFLOW_BUILDER_CODECS,
  WORKFLOW_BUILDER_ROUTES,
} from "@openbot/contracts/team-protocol/workflow-builder-v1";
import { WORKFLOWS_CAPABILITY } from "@openbot/contracts/team-protocol/workflows-v1";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import type { WorkflowsHandle } from "../src/backend/workflows/workflows";
import { readJsonLines } from "./complete-lines";
import { type E2eStep, makeStep } from "./e2e-report";
import { stubElectron } from "./electron-stub";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import {
  idleAgentBrowser as agentBrowser,
  idleTeamBrowser as teamBrowser,
  unusedInCheck as unused,
  waitForProvider as waitFor,
} from "./provider-fakes/host";
import { createTeamApiCall, login } from "./team-api-test-client";

const OUT = resolve(import.meta.dirname, "../.openbot-build/workflow-builder-e2e");
const HOST_VERSION = "0.0.0-e2e";
const OWNER = { username: "owner-user", password: "owner-password-123" };
const MEMBER = { username: "member-user", password: "member-password-123" };
const STEP_DEADLINE_MS = 30_000;
const MODEL = "gpt-6-luna";
const CALL_MARK = "E2E_CALL";
const TEAMMATE_RESULT = "Result: the brief covers sales and weather.";

const root = await mkdtemp(join(tmpdir(), "openbot-builder-e2e-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
const slowGrok = join(root, "grok");
const endGrokStart = join(root, "end-grok-start");
process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_GROK_PATH = slowGrok;
mkdirSync(home, { recursive: true });

const FAKE_CODEX = fakeCodexProgram({
  logPath: fakeLog,
  callMark: CALL_MARK,
  cases: String.raw`
    case "turn/start": {
      const text = inputText(message);
      const turnId = startTurn(message);
      const marked = markedCall(text);
      if (marked) {
        const { __tool, ...args } = marked;
        return callTool(params.threadId, turnId, __tool, args);
      }
      const request = text.match(/recipientAgentIds \["([^"]+)"\], replyToMessageId "([^"]+)"/);
      if (!request) return setTimeout(() => finish(params.threadId, turnId), 20);
      return callTool(params.threadId, turnId, "send_message", {
        recipientAgentIds: [request[1]],
        replyToMessageId: request[2],
        expectsReply: false,
        text: "${TEAMMATE_RESULT}",
      });
    }
`,
  onMessage:
    'if (message.method === "turn/start") log({ threadId: message.params.threadId, model: message.params.model ?? null, text: inputText(message) });',
});

const SLOW_GROK = `#!/bin/sh
if [ "$1" = "--version" ]; then echo "grok 99.0.0 (e2e) [stable]"; exit 0; fi
while [ ! -e "${endGrokStart}" ]; do sleep 0.1; done
exit 1
`;

stubElectron("workflow-builder-electron-boundary", HOST_VERSION);

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");
const { WorkflowGitHubStore } = await import("../src/backend/workflows/workflow-github-store");
const { WorkflowRunStore } = await import("../src/backend/workflows/workflow-run-store");
const { WorkflowStore } = await import("../src/backend/workflows/workflow-store");
const { workflowScheduleDueAt } = await import("../src/backend/workflows/workflow-triggers");
const { createWorkflows } = await import("../src/backend/workflows/workflows");
const { TeamApiServer } = await import("../src/main/team-api-server");
const { AGENT_ACCESS_FILE, AgentAccessStore } = await import("../src/main/agent-access-store");
const { TeamStore } = await import("../src/main/team-store");

const report: { passed: boolean; unverified: string[]; steps: E2eStep[]; error?: string } = {
  passed: false,
  unverified: [
    "WebRTC: the clients use HTTP and the event socket, not a WebRTC data channel.",
    "The desktop, web and mobile screens: this check drives the host routes only.",
    "A real model provider: a fake Codex app server answers the turns.",
  ],
  steps: [],
};

const step = makeStep(report.steps, { deadlineMs: STEP_DEADLINE_MS });

interface TurnLog {
  threadId: string;
  model: string | null;
  text: string;
}

interface ToolLog {
  turnId: string;
  result: unknown;
}

const fakeLogs = () => readJsonLines<TurnLog | ToolLog>(fakeLog);
const turnLogs = () => fakeLogs().filter((log): log is TurnLog => "text" in log);
const toolResults = () =>
  fakeLogs()
    .filter((log): log is ToolLog => "result" in log)
    .map((log) => JSON.stringify(log.result));

const toolCall = (tool: string, args: DynamicRecord) =>
  `${CALL_MARK} <<ARGS${JSON.stringify({ __tool: tool, ...args })}ARGS>>`;

const notUsed = (): never => {
  throw new Error("Not used by this check.");
};

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
await writeFile(slowGrok, SLOW_GROK, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const agentStore = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
const access = new AgentAccessStore(join(userData, AGENT_ACCESS_FILE));
let workflows: WorkflowsHandle | null = null;
const agents = new AgentService({
  store: agentStore,
  mailbox,
  browser: agentBrowser,
  sidebarLayout: sidebar,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  timezone: () => "UTC",
  workflowTools: () => {
    assert.ok(workflows, "The workflow service is not ready.");
    return workflows;
  },
});
let server: InstanceType<typeof TeamApiServer> | null = null;
let port = 0;
const sockets: WebSocket[] = [];

const CURRENT = teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10);

const call = createTeamApiCall({ port: () => port, version: HOST_VERSION, protocol: TEAM_PROTOCOL_V10 });

async function builder(path: string, token: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const codec = WORKFLOW_BUILDER_CODECS.get(path);
  assert.ok(codec, `No workflow-builder-v1 codec for ${path}.`);
  codec.request(body);
  const response = await call("POST", path, { token, body });
  if (response.status !== 200) return response;
  return { status: response.status, body: codec.response(response.status, response.body) };
}

function ok(response: { status: number; body: unknown }, label: string): DynamicRecord {
  assert.equal(response.status, 200, `${label} returned ${response.status}: ${JSON.stringify(response.body)}`);
  assert.ok(isDynamicRecord(response.body), `${label} returned no object.`);
  return response.body;
}

function sessionTask(session: DynamicRecord): AgentTask | null {
  if (session.task === null) return null;
  assert.ok(isAgentTask(session.task), `The session task is not an agent task: ${JSON.stringify(session.task)}`);
  return session.task;
}

function asTask(body: unknown): AgentTask {
  assert.ok(isAgentTask(body), `The response is not an agent task: ${JSON.stringify(body)}`);
  return body;
}

interface EventSocket {
  events: DynamicRecord[];
  next(type: string, match?: (event: DynamicRecord) => boolean): Promise<DynamicRecord>;
}

async function openEvents(token: string): Promise<EventSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
    TEAM_PROTOCOL_V1_WEBSOCKET,
    `openbot-token.${token}`,
  ]);
  sockets.push(socket);
  const events: DynamicRecord[] = [];
  const waiting = new Set<(event: DynamicRecord) => void>();
  socket.addEventListener("message", (message) => {
    const value = JSON.parse(String(message.data));
    if (!isDynamicRecord(value) || typeof value.type !== "string") return;
    events.push(value);
    for (const listener of waiting) listener(value);
  });
  await new Promise<void>((resolveOpen, reject) => {
    socket.addEventListener("open", () => resolveOpen(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
  });
  const next = (type: string, match: (event: DynamicRecord) => boolean = () => true) =>
    new Promise<DynamicRecord>((resolveEvent) => {
      const listener = (event: DynamicRecord) => {
        if (event.type !== type || !match(event)) return;
        waiting.delete(listener);
        resolveEvent(event);
      };
      waiting.add(listener);
    });
  const snapshot = next("runtime-snapshot");
  socket.send(
    JSON.stringify({
      type: "agent-event-scope",
      includeConversations: false,
      capabilities: ["agent-runtime-snapshots", AGENT_TASKS_CAPABILITY, WORKFLOWS_CAPABILITY],
    }),
  );
  await snapshot;
  return { events, next };
}

const graph: WorkflowGraph = {
  nodes: [{ id: "step-a", kind: "prompt", at: { x: 0, y: 0 }, fields: { text: "Start." } }],
  edges: [],
  strokes: [],
};

async function hostWorkflow(title: string): Promise<string> {
  assert.ok(workflows);
  const created = await runCauseEffect(workflows.create({ title }));
  const saved = await runCauseEffect(
    workflows.saveGraph({ workflowId: created.summary.id, baseRevision: created.revision, graph }),
  );
  assert.ok(saved.ok, `Saving ${title} conflicted.`);
  return created.summary.id;
}

function mentionsBuilder(event: DynamicRecord): boolean {
  return JSON.stringify(event).includes(JSON.stringify(WORKFLOW_BUILDER_AGENT_ID));
}

try {
  await runCauseEffect(sidebar.initialize());
  await runCauseEffect(agentStore.initialize());
  await runCauseEffect(mailbox.initialize());
  await runCauseEffect(team.initialize());
  assert.equal(await runCauseEffect(access.load()), true, "The roles file did not load.");
  await runCauseEffect(team.configure("E2E Host", OWNER.username, OWNER.password));
  workflows = await Effect.runPromise(
    createWorkflows({
      store: new WorkflowStore({ database, nextDueAt: workflowScheduleDueAt(() => "UTC") }),
      runs: new WorkflowRunStore({ database }),
      github: new WorkflowGitHubStore({ database }),
      githubApp: () => null,
      delivery: () => null,
      turnAnswer: () => null,
      sendHandoff: () => Effect.fail({ cause: new Error("No agent step runs in this check.") }),
      stopDelivery: () => Effect.void,
      generateText: () => Effect.fail({ message: "No model step runs in this check." }),
      generateMedia: () => Effect.fail({ message: "No media step runs in this check." }),
      filePath: () => Effect.succeed(null),
      notify: () => {},
      connectionOn: () => false,
      post: () => Effect.die(new Error("No post runs in this check.")),
      changed: (workflowId, agentId) => agents.notifyWorkflowsChanged(workflowId, agentId),
      rearm: () => {},
      timezone: () => "UTC",
    }),
  );
  const handle = workflows;
  server = new TeamApiServer({
    store: team,
    agents,
    mailbox,
    browser: teamBrowser,
    sidebarLayout: sidebar,
    appVersion: HOST_VERSION,
    hiddenAgents: agents,
    agentAccess: access,
    agentTasks: agents,
    workflowBuilder: agents,
    admin: {
      providers: {
        service: {
          startProviderCodeLogin: unused,
          submitProviderCodeLogin: notUsed,
          cancelProviderCodeLogin: unused,
          changeProviderCredential: unused,
          clearProviderCredential: unused,
          signInCodexWithApiKey: unused,
          getStatus: () => agents.getStatus(),
          setProviderOn: (provider, on) => agents.setProviderOn(provider, on),
        },
        credentials: { status: () => "missing", set: () => Effect.void, clear: unused },
        runtimes: {
          getStatus: notUsed,
          download: unused,
          cancel: unused,
          checkForUpdates: unused,
          startKeyProviderCli: () => Effect.succeed(false),
          measureDownload: () => Effect.succeed({ bytes: 0, versions: 0 }),
          removeDownload: () => Effect.die("unused"),
        },
        customProviders: {
          list: notUsed,
          save: unused,
          peerUpdate: unused,
          peerHarnessUpdate: unused,
          peerModelSettingsUpdate: unused,
          remove: unused,
          listUnreadable: notUsed,
          removeUnreadable: unused,
        },
        pasteSignIn: false,
      },
    },
    workflows: {
      ...handle,
      rotateWorkflowSecret: () => Effect.die(new Error("No webhook secret rotates in this check.")),
    },
  });
  port = await Effect.runPromise(server.start());
  const ownerToken = await login(call, OWNER);

  const ids = await step("setup: an owner, a member, one agent and two workflows", async () => {
    const invite = await runCauseEffect(team.createInvite("member"));
    const joined = await call("POST", TEAM_API_ROUTES.join.server, {
      body: { inviteToken: invite.token, ...MEMBER },
    });
    assert.equal(joined.status, 201, `Join returned ${joined.status}.`);
    const helper = await runCauseEffect(
      agents.createAgentProfile({ name: "Helper", description: "Helper", avatarSeed: "helper", avatarHue: null }),
    );
    return { helper: helper.id, leads: await hostWorkflow("Lead form"), invoices: await hostWorkflow("Invoices") };
  });
  const memberToken = await login(call, MEMBER);
  const ownerEvents = await openEvents(ownerToken);
  const memberEvents = await openEvents(memberToken);

  await step("capability: a client without workflow-builder-v1 gets the update message", async () => {
    const response = await call("POST", WORKFLOW_BUILDER_ROUTES.open, {
      token: ownerToken,
      body: { workflowId: ids.leads },
      capabilities: CURRENT.filter((capability) => capability !== WORKFLOW_BUILDER_CAPABILITY),
    });
    assert.equal(response.status, 400);
    assert.ok(JSON.stringify(response.body).includes(sourceText("error.workflow.serverTooOld")));
    return response;
  });

  await step("access: a member gets 403 on open, send and runtime", async () => {
    const bodies = {
      [WORKFLOW_BUILDER_ROUTES.open]: { workflowId: ids.leads },
      [WORKFLOW_BUILDER_ROUTES.send]: { workflowId: ids.leads, text: "Add a step." },
      [WORKFLOW_BUILDER_ROUTES.runtime]: {
        workflowId: ids.leads,
        provider: "codex",
        model: MODEL,
        reasoningEffort: "low",
      },
    };
    const statuses: Record<string, number> = {};
    for (const [path, body] of Object.entries(bodies)) {
      const response = await call("POST", path, { token: memberToken, body });
      assert.equal(response.status, 403, `${path} returned ${response.status}.`);
      assert.ok(JSON.stringify(response.body).includes(sourceText("error.team.adminRequired")));
      statuses[path] = response.status;
    }
    return statuses;
  });

  const opened = await step("open: the owner opens the builder; it has no thread yet", async () => {
    const session = ok(await builder(WORKFLOW_BUILDER_ROUTES.open, ownerToken, { workflowId: ids.leads }), "Open");
    assert.equal(session.agentId, WORKFLOW_BUILDER_AGENT_ID);
    assert.equal(sessionTask(session), null);
    assert.ok(agents.listAgents().some((agent) => agent.id === WORKFLOW_BUILDER_AGENT_ID));
    return session;
  });

  await step("hidden: the agent list of the owner and the member has no builder", async () => {
    const owner = await call("GET", TEAM_API_ROUTES.agents.all, { token: ownerToken });
    const member = await call("GET", TEAM_API_ROUTES.agents.all, { token: memberToken });
    assert.equal(owner.status, 200);
    assert.equal(member.status, 200);
    const idsOf = (body: unknown) =>
      Array.isArray(body) ? body.flatMap((agent) => (isDynamicRecord(agent) ? [agent.id] : [])) : [];
    assert.ok(idsOf(owner.body).includes(ids.helper), JSON.stringify(idsOf(owner.body)));
    assert.ok(!idsOf(owner.body).includes(WORKFLOW_BUILDER_AGENT_ID));
    assert.ok(!idsOf(member.body).includes(WORKFLOW_BUILDER_AGENT_ID));
    return { owner: idsOf(owner.body), member: idsOf(member.body) };
  });

  await step("runtime: the owner sets the provider, the model and the reasoning effort", async () => {
    const session = ok(
      await builder(WORKFLOW_BUILDER_ROUTES.runtime, ownerToken, {
        workflowId: ids.leads,
        provider: "codex",
        model: MODEL,
        reasoningEffort: "low",
      }),
      "Runtime",
    );
    assert.equal(session.provider, "codex");
    assert.equal(session.model, MODEL);
    assert.equal(session.reasoningEffort, "low");
    return { before: opened, after: session };
  });

  const first = await step(
    "send: the first message makes one thread for the workflow and the turn gets the workflow context",
    async () => {
      const event = ownerEvents.next("agent-tasks-changed", mentionsBuilder);
      const task = asTask(
        ok(
          await builder(WORKFLOW_BUILDER_ROUTES.send, ownerToken, {
            workflowId: ids.leads,
            text: "Add an email step.",
            stepIds: ["step-a"],
            clientMessageId: "builder-message-1",
          }),
          "Send",
        ),
      );
      assert.equal(task.agentId, WORKFLOW_BUILDER_AGENT_ID);
      const turn = await waitFor("the builder turn", () =>
        turnLogs().find((log) => log.text.includes(`<workflow id="${ids.leads}" steps="step-a" />`)),
      );
      assert.ok(turn.text.includes("Add an email step."), turn.text);
      await event;
      return { taskId: task.id, title: task.title, turn };
    },
  );

  await step("send: a second message uses the same thread; open returns it", async () => {
    const task = asTask(
      ok(
        await builder(WORKFLOW_BUILDER_ROUTES.send, ownerToken, { workflowId: ids.leads, text: "Rename it." }),
        "Send",
      ),
    );
    assert.equal(task.id, first.taskId);
    const session = ok(await builder(WORKFLOW_BUILDER_ROUTES.open, ownerToken, { workflowId: ids.leads }), "Open");
    assert.equal(sessionTask(session)?.id, first.taskId);
    await waitFor("the second builder turn", () => turnLogs().find((log) => log.text.includes("Rename it.")));
    return { taskId: task.id };
  });

  await step("send: another workflow gets its own thread", async () => {
    const task = asTask(
      ok(
        await builder(WORKFLOW_BUILDER_ROUTES.send, ownerToken, { workflowId: ids.invoices, text: "Add a total." }),
        "Send",
      ),
    );
    assert.notEqual(task.id, first.taskId);
    return { taskId: task.id };
  });

  await step("send: a file draft goes with the message, as a message with files does", async () => {
    const upload = await fetch(
      `http://127.0.0.1:${port}${TEAM_API_ROUTES.attachments}?name=brief.txt&mime=text%2Fplain`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10),
          [TEAM_APP_VERSION_HEADER]: HOST_VERSION,
          ...teamCapabilityHeaders(TEAM_PROTOCOL_V10, CURRENT),
          Authorization: `Bearer ${ownerToken}`,
          "Content-Type": "application/octet-stream",
        },
        body: "Lead form brief",
      },
    );
    assert.equal(upload.status, 201, `The upload returned ${upload.status}.`);
    const draft = await upload.json();
    assert.ok(isDynamicRecord(draft) && typeof draft.id === "string", "The upload returned no draft id.");
    const task = asTask(
      ok(
        await builder(WORKFLOW_BUILDER_ROUTES.send, ownerToken, {
          workflowId: ids.leads,
          text: "Use this brief.",
          attachmentDraftIds: [draft.id],
        }),
        "Send",
      ),
    );
    assert.equal(task.id, first.taskId);
    const conversation = await waitFor("the message with the file", () => {
      const text = JSON.stringify(agents.readTask(WORKFLOW_BUILDER_AGENT_ID, first.taskId));
      return text.includes("Use this brief.") && text.includes("brief.txt") ? text.length : null;
    });
    return { draftId: draft.id, conversationBytes: conversation };
  });

  await step("send: a workflow that does not exist gets 404", async () => {
    const response = await call("POST", WORKFLOW_BUILDER_ROUTES.send, {
      token: ownerToken,
      body: { workflowId: "workflow-missing", text: "Hello." },
    });
    assert.equal(response.status, 404, JSON.stringify(response.body));
    assert.ok(JSON.stringify(response.body).includes(sourceText("error.workflow.missing")));
    return response;
  });

  await step("tasks: the owner reads the builder threads; the member gets 404", async () => {
    const owner = await call("POST", AGENT_TASKS_ROUTES.list, {
      token: ownerToken,
      body: { agentId: WORKFLOW_BUILDER_AGENT_ID },
    });
    assert.equal(owner.status, 200, JSON.stringify(owner.body));
    assert.ok(JSON.stringify(owner.body).includes(first.taskId));
    const member = await call("POST", AGENT_TASKS_ROUTES.list, {
      token: memberToken,
      body: { agentId: WORKFLOW_BUILDER_AGENT_ID },
    });
    assert.equal(member.status, 404, JSON.stringify(member.body));
    return { owner: owner.status, member: member.status };
  });

  await step("events: the member socket gets no builder event", async () => {
    assert.ok(workflows);
    const marker = memberEvents.next("workflows-changed");
    await runCauseEffect(workflows.rename({ workflowId: ids.invoices, title: "Invoices 2" }));
    await marker;
    const leaked = memberEvents.events.filter(mentionsBuilder).map((event) => event.type);
    assert.deepEqual(leaked, [], JSON.stringify(memberEvents.events.filter(mentionsBuilder)).slice(0, 3000));
    const ownerTypes = [...new Set(ownerEvents.events.filter(mentionsBuilder).map((event) => event.type))];
    assert.ok(ownerTypes.includes("agent-tasks-changed"), JSON.stringify(ownerTypes));
    return { owner: ownerTypes, member: leaked };
  });

  await step("events: a builder save names the builder to the owner and no agent to the member", async () => {
    assert.ok(workflows);
    const detail = await runCauseEffect(workflows.get(ids.invoices));
    const forInvoices = (event: DynamicRecord) => event.workflowId === ids.invoices;
    const ownerEvent = ownerEvents.next("workflows-changed", forInvoices);
    const memberEvent = memberEvents.next("workflows-changed", forInvoices);
    const edited: WorkflowGraph = {
      ...detail.graph,
      nodes: detail.graph.nodes.map((node) => ({ ...node, fields: { ...node.fields, text: "Builder edit." } })),
    };
    const saved = await runCauseEffect(
      workflows.saveGraph(
        { workflowId: ids.invoices, baseRevision: detail.revision, graph: edited },
        WORKFLOW_BUILDER_AGENT_ID,
      ),
    );
    assert.ok(saved.ok, "The builder save conflicted.");
    const [owner, member] = await Promise.all([ownerEvent, memberEvent]);
    assert.equal(owner.agentId, WORKFLOW_BUILDER_AGENT_ID, JSON.stringify(owner));
    assert.equal(member.agentId, undefined, JSON.stringify(member));
    assert.ok(!mentionsBuilder(member), JSON.stringify(member));
    return { owner: owner.agentId, member: member.agentId ?? null };
  });

  await step("replies: an agent answers a request of the builder; the builder stays hidden from it", async () => {
    const idle = () => waitFor("no running turn", () => agents.getRuntimeSnapshot().activeTurns.length === 0);
    const helperCalls = async (tool: string, args: DynamicRecord) => {
      await idle();
      const before = toolResults().length;
      await runCauseEffect(agents.sendMessage({ agentId: ids.helper, text: toolCall(tool, args) }));
      return waitFor(`the result of ${tool}`, () => toolResults()[before]);
    };
    const refusal = sourceText("error.backend.agentIdUnknown", { id: WORKFLOW_BUILDER_AGENT_ID });
    const toBuilder = { recipientAgentIds: [WORKFLOW_BUILDER_AGENT_ID], text: "Unasked note." };

    const unasked = await helperCalls("send_message", toBuilder);
    assert.ok(unasked.includes(refusal), unasked);

    await idle();
    const before = toolResults().length;
    await builder(WORKFLOW_BUILDER_ROUTES.send, ownerToken, {
      workflowId: ids.leads,
      text: toolCall("send_message", { recipientAgentIds: [ids.helper], text: "Which topics does the brief cover?" }),
    });
    const answer = await waitFor("the reply of the agent", () => toolResults()[before + 1]);
    assert.ok(!answer.includes(refusal), answer);
    const received = await waitFor("the result in a builder turn", () =>
      turnLogs().find((log) => log.text.includes(TEAMMATE_RESULT)),
    );
    await idle();
    assert.equal(received.threadId, first.turn.threadId, "The result came to another builder thread.");
    assert.equal(turnLogs().filter((log) => log.text.includes(TEAMMATE_RESULT)).length, 1);
    assert.ok(JSON.stringify(agents.readTask(WORKFLOW_BUILDER_AGENT_ID, first.taskId)).includes(TEAMMATE_RESULT));

    const requestId = received.text.match(/This replies to message: (\S+)/)?.[1];
    assert.ok(requestId, received.text);
    const later = await helperCalls("send_message", {
      ...toBuilder,
      text: "Later result.",
      replyToMessageId: requestId,
      expectsReply: false,
    });
    assert.ok(!later.includes(refusal), later);
    const laterTurn = await waitFor("the later result in a builder turn", () =>
      turnLogs().find((log) => log.text.includes("Later result.") && !log.text.includes(CALL_MARK)),
    );
    assert.equal(laterTurn.threadId, first.turn.threadId);

    const other = await runCauseEffect(
      agents.createAgentProfile({ name: "Other", description: "Other", avatarSeed: "other", avatarHue: null }),
    );
    const shared = await helperCalls("send_message", {
      recipientAgentIds: [WORKFLOW_BUILDER_AGENT_ID, other.id],
      text: "Shared result.",
      replyToMessageId: requestId,
      expectsReply: false,
    });
    assert.ok(shared.includes("Send the answer to the Workflow builder alone"), shared);
    for (const agentId of [WORKFLOW_BUILDER_AGENT_ID, other.id])
      assert.ok(!agents.listQueue(agentId).deliveries.some(({ text }) => text === "Shared result."), agentId);
    await idle();
    await runCauseEffect(agents.deleteAgent(other.id));

    const newThread = await helperCalls("send_message", { ...toBuilder, newThreadTitle: "New work" });
    assert.ok(newThread.includes(refusal), newThread);
    const unaskedAgain = await helperCalls("send_message", toBuilder);
    assert.ok(unaskedAgain.includes(refusal), unaskedAgain);
    const listed = await helperCalls("list_agents", {});
    assert.ok(listed.includes(ids.helper) && !listed.includes(WORKFLOW_BUILDER_AGENT_ID), listed);
    await idle();
    return { unasked, answer, later, shared, newThread, unaskedAgain };
  });

  await step("peers: other agents and the agent limit do not count the builder", async () => {
    const count = agentStore.agentCount();
    assert.equal(count, 1, `The agent count is ${count}.`);
    return { agentCount: count };
  });

  await step("provider off: a listed agent on ChatGPT blocks the turn-off; the hidden builder does not", async () => {
    const setCodex = async (on: boolean) => {
      const response = await call("POST", PROVIDER_USE_ROUTES.set, {
        token: ownerToken,
        body: { provider: "codex", on },
      });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      return response;
    };
    await waitFor("no running builder turn", () => agents.getRuntimeSnapshot().activeTurns.length === 0);
    const blocked = await call("POST", PROVIDER_USE_ROUTES.set, {
      token: ownerToken,
      body: { provider: "codex", on: false },
    });
    assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
    assert.ok(
      JSON.stringify(blocked.body).includes(
        sourceText("error.provider.inUse", { provider: agentProviderName("codex") }),
      ),
      JSON.stringify(blocked.body),
    );
    await runCauseEffect(agents.deleteAgent(ids.helper));
    await waitFor("ChatGPT to end the work of the deleted agent", async () => {
      const response = await call("POST", PROVIDER_USE_ROUTES.set, {
        token: ownerToken,
        body: { provider: "codex", on: false },
      });
      return response.status === 200;
    });
    const off = await setCodex(false);
    assert.ok(decodeProviderUseResponse(off.body).includes("codex"), JSON.stringify(off.body));
    const session = ok(await builder(WORKFLOW_BUILDER_ROUTES.open, ownerToken, { workflowId: ids.leads }), "Open");
    assert.equal(session.provider, "codex", "No provider can run, so the builder keeps its stored model.");
    assert.equal(sessionTask(session)?.id, first.taskId);
    const on = await setCodex(true);
    assert.ok(!decodeProviderUseResponse(on.body).includes("codex"), JSON.stringify(on.body));
    return { blocked: blocked.status, off: off.status, builderProvider: session.provider, on: on.status };
  });

  await step("provider switches: a slow start holds neither its own answer nor the other switches", async () => {
    const setUse = (provider: string, on: boolean) =>
      call("POST", PROVIDER_USE_ROUTES.set, { token: ownerToken, body: { provider, on } });
    const providerState = (id: string) => agents.getStatus().providers?.find((row) => row.id === id)?.state;
    const grokState = () => providerState("grok");
    const startEnds = (id: string) => waitFor(`the start of ${id} to end`, () => providerState(id) !== "checking");
    await startEnds("codex");
    assert.equal((await setUse("openrouter", true)).status, 200);
    await startEnds("openrouter");
    assert.equal((await setUse("codex", false)).status, 200);

    const started = await setUse("grok", true);
    const stateAtAnswer = grokState();
    const other = await setUse("openrouter", false);
    const phaseAfterOff = agents.getStatus().phase;
    const otherOn = await setUse("openrouter", true);
    await startEnds("openrouter");
    const phaseAfterOn = agents.getStatus().phase;
    const sameOff = await setUse("grok", false);
    const sameOn = await setUse("grok", true);
    const stateBeforeEnd = grokState();
    writeFileSync(endGrokStart, "");
    await waitFor("Grok to fail", () => grokState() === "error");
    await waitFor("the last start to end", () => agents.getStatus().phase === "blocked");

    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.ok(!decodeProviderUseResponse(started.body).includes("grok"), JSON.stringify(started.body));
    assert.equal(stateAtAnswer, "checking", "The answer comes while Grok starts.");
    assert.equal(stateBeforeEnd, "checking", "The other switches answer while Grok starts.");
    assert.equal(other.status, 200, JSON.stringify(other.body));
    const offAfterOther = decodeProviderUseResponse(other.body);
    assert.ok(offAfterOther.includes("openrouter") && !offAfterOther.includes("grok"), JSON.stringify(other.body));
    assert.equal(phaseAfterOff, "starting", "Turning off another provider does not end the start of Grok.");
    assert.equal(otherOn.status, 200, JSON.stringify(otherOn.body));
    assert.equal(phaseAfterOn, "starting", "A failed start of another provider does not end the start of Grok.");
    assert.equal(sameOff.status, 409, JSON.stringify(sameOff.body));
    assert.ok(
      JSON.stringify(sameOff.body).includes(sourceText("error.provider.useBusy")),
      JSON.stringify(sameOff.body),
    );
    assert.equal(sameOn.status, 200, JSON.stringify(sameOn.body));
    return {
      other: other.status,
      phaseAfterOff,
      phaseAfterOn,
      sameOff: sameOff.status,
      sameOn: sameOn.status,
      started: started.status,
      stateAtAnswer,
      stateAfterEnd: grokState(),
    };
  });

  await step("provider switches: a launch ends when its slow provider fails and the others are off", async () => {
    await rm(endGrokStart);
    const launchData = join(root, "launch-data");
    const launchDatabase = new OpenBotDatabase(launchData);
    const launchStore = new AgentStore(launchData, home, launchDatabase);
    const launched = new AgentService({
      store: launchStore,
      mailbox: new MailboxStore(launchData, launchStore.sharedRoot, launchStore.database),
      browser: agentBrowser,
      sidebarLayout: new SidebarLayoutStore(join(launchData, "sidebar-layout.json")),
      preferredProvider: "grok",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "grok" && provider !== "openrouter"),
    });
    const grokState = () => launched.getStatus().providers?.find((row) => row.id === "grok")?.state;
    try {
      const launch = runCauseEffect(launched.initialize());
      await waitFor("Grok to start at launch", () => grokState() === "checking");
      await runCauseEffect(launched.setProviderOn("openrouter", false));
      const during = launched.getStatus().phase;
      writeFileSync(endGrokStart, "");
      await launch;
      await waitFor("Grok to fail", () => grokState() === "error");
      await waitFor("the launch to end", () => launched.getStatus().phase === "blocked");
      assert.equal(during, "starting", "Turning off another provider does not end the launch.");
      return { during, after: launched.getStatus().phase };
    } finally {
      writeFileSync(endGrokStart, "");
      await runCauseEffect(launched.stop());
      launchDatabase.close();
    }
  });

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  for (const socket of sockets.splice(0)) socket.close();
  if (server) await Effect.runPromise(server.stop()).catch(() => undefined);
  if (workflows) await Effect.runPromise(workflows.close()).catch(() => undefined);
  await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
