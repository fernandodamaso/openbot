import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { CreditMediaModel } from "@openbot/contracts/credit-media";
import { AGENT_PROVIDERS, type AgentAccessLevel, type AgentApproval } from "@openbot/contracts/ipc";
import { workflowChangeApproval } from "@openbot/team-client/workflow-change-approval";
import { Effect } from "effect";
import { z } from "zod";
import { creditWorkflowModel, creditWorkflowModelId } from "../src/backend/workflows/credit-media";
import type { WorkflowsHandle } from "../src/backend/workflows/workflows";
import { readJsonLines } from "./complete-lines";
import { makePass } from "./e2e-report";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import type { ToolLog } from "./provider-fakes/tool-calls";
import { isIdle, waitFor, waitForIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-workflow-gate-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-workflow-gate-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
const reportPlan = join(root, "report-plan.json");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { WorkflowGitHubStore } = await import("../src/backend/workflows/workflow-github-store");
const { WorkflowRunStore } = await import("../src/backend/workflows/workflow-run-store");
const { WorkflowStore } = await import("../src/backend/workflows/workflow-store");
const { workflowScheduleDueAt } = await import("../src/backend/workflows/workflow-triggers");
const { createWorkflows } = await import("../src/backend/workflows/workflows");

const CALL_MARK = "WORKFLOW-CALL";
const PERSON = { id: "local", name: "Alex" };
const MEMBER = { id: "member-remote", name: "Sam" };
const REFUSAL = "Only a person's message";
const STOPPED = "The user stopped this work";
const REPORT_MARK = "Workflow report from OpenBot";
const FAKE_REPORT_TURNS = `
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const PLAN = ${JSON.stringify(reportPlan)};
const openCalls = new Map();
threads = process.pid * 1000;
turns = process.pid * 1000;
const readPlans = () => (existsSync(PLAN) ? JSON.parse(readFileSync(PLAN, "utf8")) : []);
const laterCalls = new Map();
const callAll = (threadId, turnId, calls, inOrder) => {
  openCalls.set(turnId, calls.length);
  const now = inOrder ? calls.slice(0, 1) : calls;
  laterCalls.set(turnId, calls.slice(now.length));
  now.forEach((call, index) => sendCall(threadId, turnId, call, index));
};
const sendCall = (threadId, turnId, { tool, args }, index) => {
    const id = "report-tool-" + turnId + "-" + index;
    waiting.set(id, { threadId, turnId });
    write({ id, method: "item/tool/call", params: { threadId, turnId, callId: "report-call-" + turnId + "-" + index, namespace: "openbot", tool: "tool_call", arguments: { name: "openbot." + tool, arguments: args } } });
};
`;
const ON_REPORT_TURN = `
    const [plan, ...morePlans] = readPlans();
    if (plan && message.method === "turn/start" && inputText(message).includes(${JSON.stringify(REPORT_MARK)})) {
      if (!plan.always) writeFileSync(PLAN, JSON.stringify(morePlans));
      callAll(message.params.threadId, startTurn(message), plan.calls, plan.inOrder);
      continue;
    }
    if (message.method === "turn/steer" && openCalls.has(message.params.expectedTurnId)) {
      const { threadId, expectedTurnId: turnId, input } = message.params;
      reply(message, { turnId });
      const item = { type: "userMessage", id: "user-" + turnId, content: input };
      write({ method: "item/started", params: { threadId, turnId, item } });
      write({ method: "item/completed", params: { threadId, turnId, item } });
      const { __tool, ...args } = markedCall(inputText(message));
      callAll(threadId, turnId, [{ tool: __tool, args }]);
      continue;
    }
    const caller = message.method ? undefined : waiting.get(message.id);
    if (caller && (openCalls.has(caller.turnId) || plan?.holdsTurn)) {
      waiting.delete(message.id);
      log({ turnId: caller.turnId, result: message.result ?? null, error: message.error ?? null });
      const open = (openCalls.get(caller.turnId) ?? 0) - 1;
      openCalls.set(caller.turnId, open);
      const next = laterCalls.get(caller.turnId)?.shift();
      if (next) sendCall(caller.threadId, caller.turnId, next, "later-" + open);
      if (open === 0) finish(caller.threadId, caller.turnId);
      continue;
    }
`;
let memberLevel: AgentAccessLevel = "chat";

interface WorkflowToolArgs {
  workflowId?: string;
  title?: string;
  brief?: string;
  ops?: (
    | { op: "add"; ref: string; kind: "trigger"; fields: { trigger: "manual" } }
    | { op: "add"; ref: string; kind: "agent"; fields: { agentId: string } }
    | { op: "add"; ref: string; kind: "llm"; fields: { prompt: string } }
    | {
        op: "add";
        ref: string;
        kind: "output";
        from: string;
        fields: { target: "email"; mode: "send" | "draft"; action: "send"; to: string; title: string };
      }
    | {
        op: "update";
        node: string;
        fields: { schedule: { kind: string } } | { prompt: string } | { trigger: "schedule" } | { channelId: string };
      }
    | { op: "remove"; node: string }
    | { op: "connect" | "disconnect"; from: string; to: string }
  )[];
  fromNodeId?: string;
}

interface ReportPlan {
  calls: { tool: string; args: WorkflowToolArgs }[];
  always?: true;
  inOrder?: true;
  holdsTurn?: true;
}

const toolLogs = () => readJsonLines<ToolLog>(fakeLog);

const report: {
  calls: { name: string; turnId: string; success: boolean | null; text: string }[];
  checks: { name: string; passed: boolean }[];
  passed: boolean;
  error?: string;
} = { calls: [], checks: [], passed: false };

const pass = makePass(report.checks);

await writeFile(
  fakeCodex,
  fakeCodexProgram({
    logPath: fakeLog,
    callMark: CALL_MARK,
    setup: FAKE_REPORT_TURNS,
    onMessage: ON_REPORT_TURN,
  }),
  { mode: 0o755 },
);
let workflows: WorkflowsHandle | null = null;
let builderId = "";
let heldRunMayEnd = false;
let paidPictureMayEnd = false;
const PAID_MODEL: CreditMediaModel = {
  id: "image-one",
  name: "Image One",
  maker: "Maker",
  variant: null,
  kind: "image",
  aspects: ["1:1"],
  defaultAspect: "1:1",
  resolutions: [],
  defaultResolution: null,
  durations: [],
  defaultDuration: null,
  frames: 0,
  references: 0,
  audio: false,
  maxCount: 1,
  promptRequired: true,
  prices: [{ resolution: null, unit: "item", credits: 1.5, silentCredits: null }],
};
const approvals: AgentApproval[] = [];
const openAgents = () => {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    timezone: () => "UTC",
    channelRemotePerson: (personId) => personId === MEMBER.id,
    channelPersonAgentLevel: (personId) => (personId === MEMBER.id ? memberLevel : "manage"),
    personCanAdminister: (personId) => personId !== MEMBER.id,
    approvalAutomation: {
      autoApproves: () => true,
      set: () => Effect.succeed({ defaultAutoApprove: true, autoApproveOverrides: {} }),
    },
    workflowTools: () => {
      assert.ok(workflows, "The workflow service is not ready.");
      return workflows;
    },
  });

  agents.on("event", (event) => {
    if (event.type === "approval") approvals.push(event.approval);
  });
  return { database, agents };
};
let { database, agents } = openAgents();
const openWorkflows = () =>
  Effect.runPromise(
    createWorkflows({
      store: new WorkflowStore({ database, nextDueAt: workflowScheduleDueAt(() => "UTC") }),
      runs: new WorkflowRunStore({ database }),
      github: new WorkflowGitHubStore({ database }),
      githubApp: () => null,
      delivery: () => ({ status: "running", turnId: null, error: null }),
      turnAnswer: () => null,
      sendHandoff: () => Effect.succeed(`delivery-${crypto.randomUUID()}`),
      stopDelivery: () => Effect.void,
      generateText: ({ prompt }) =>
        prompt.startsWith("Wait")
          ? Effect.never
          : Effect.promise(() =>
              waitFor(
                "the turn that started the run to end",
                () => (heldRunMayEnd || !prompt.startsWith("Hold")) && isIdle(agents, builderId),
              ),
            ).pipe(
              Effect.andThen(
                prompt.startsWith("Break")
                  ? Effect.fail({ message: "The prompt is wrong." })
                  : Effect.succeed("Passed."),
              ),
            ),
      mediaCatalog: () => Effect.succeed({ models: [creditWorkflowModel(PAID_MODEL)] }),
      generateMedia: () =>
        Effect.promise(() => waitFor("the paid picture", () => paidPictureMayEnd)).pipe(Effect.as("picture-1")),
      reportToStarter: (end) => agents.reportWorkflowRun(end),
      notify: () => {},
      connectionOn: () => false,
      post: () => Effect.die(new Error("No output step runs in this test.")),
      changed: () => {},
      rearm: () => {},
      timezone: () => "UTC",
    }),
  );

async function restart() {
  if (workflows) await Effect.runPromise(workflows.close());
  await runCauseEffect(agents.stop());
  database.close();
  ({ database, agents } = openAgents());
  await runCauseEffect(agents.initialize());
  workflows = await openWorkflows();
  await Effect.runPromise(workflows.sweep());
}

async function logged(name: string, before: number) {
  const entry = await waitFor(`${name} tool result`, () => toolLogs()[before]);
  const text = entry.result?.contentItems.map((item) => item.text).join("\n") ?? JSON.stringify(entry.error);
  report.calls.push({ name, turnId: entry.turnId, success: entry.result?.success === true, text });
  return { success: entry.result?.success === true, text };
}

const callText = (tool: string, args: WorkflowToolArgs) =>
  `${CALL_MARK} <<ARGS${JSON.stringify({ __tool: tool, ...args })}ARGS>>`;

async function callFromChat(
  name: string,
  agentId: string,
  tool: string,
  args: WorkflowToolArgs,
  sender: { id: string; name: string } = PERSON,
) {
  const before = toolLogs().length;
  await runCauseEffect(agents.sendMessage({ agentId, text: callText(tool, args) }, sender));
  const result = await logged(name, before);
  await waitForIdle(agents, agentId);
  return result;
}

async function deleteWithAnswer(name: string, agentId: string, workflowId: string, decision: "accept" | "decline") {
  const before = approvals.length;
  const result = callFromChat(name, agentId, "delete_workflow", { workflowId });
  const approval = await waitFor(`${name} approval`, () => approvals[before]);
  await runCauseEffect(agents.respondToApproval({ requestId: approval.requestId, decision }));
  return { ...(await result), reason: approval.reason };
}

async function callFromRoutine(name: string, agentId: string, tool: string, args: WorkflowToolArgs) {
  const before = toolLogs().length;
  const routine = agents.createRoutine({
    agentId,
    name,
    instruction: callText(tool, args),
    active: false,
    timezone: "UTC",
    schedule: { kind: "daily", time: "09:00" },
  });
  await runCauseEffect(agents.testRoutine({ agentId, routineId: routine.id }));
  const result = await logged(name, before);
  await waitForIdle(agents, agentId);
  return result;
}

async function proposedFromRoutine(
  name: string,
  agentId: string,
  args: WorkflowToolArgs,
  answer: (approval: AgentApproval) => Promise<void>,
) {
  const before = approvals.length;
  const result = callFromRoutine(name, agentId, "edit_workflow", args);
  const approval = await waitFor(`${name} card`, () => approvals[before]);
  await answer(approval);
  return { ...(await result), approval, card: workflowChangeApproval(approval) };
}

const answerCard = (decision: "accept" | "decline") => (approval: AgentApproval) =>
  runCauseEffect(agents.respondToApproval({ requestId: approval.requestId, decision }));

function threadsIdle(agentId: string) {
  return waitFor("the side thread turns to end", () =>
    agents.listTasks(agentId).tasks.every((task) => task.state !== "running" && task.state !== "queued"),
  );
}

async function callFromNewThread(name: string, agentId: string, tool: string, args: WorkflowToolArgs) {
  const before = toolLogs().length;
  await runCauseEffect(agents.startTask({ agentId, text: callText(tool, args) }, PERSON));
  const result = await logged(name, before);
  await threadsIdle(agentId);
  return result;
}

async function stored(workflowId: string) {
  assert.ok(workflows);
  const summary = (await Effect.runPromise(workflows.list())).find((item) => item.id === workflowId);
  if (!summary) return null;
  const detail = await Effect.runPromise(workflows.get(workflowId));
  return { title: summary.title, revision: detail.revision, nodes: detail.graph.nodes.length };
}

try {
  await runCauseEffect(agents.initialize());
  workflows = await openWorkflows();
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Builder",
      description: "Builder makes workflows.",
      avatarSeed: "builder",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitForIdle(agents, agent.id);
  builderId = agent.id;

  const created = await callFromChat("create from the person", agent.id, "edit_workflow", {
    title: "Gate check",
    ops: [{ op: "add", ref: "start", kind: "trigger", fields: { trigger: "manual" } }],
  });
  const workflowId = created.success
    ? z.object({ workflowId: z.string() }).parse(JSON.parse(created.text)).workflowId
    : "";
  const before = await stored(workflowId);
  pass("A person's message can create a workflow", created.success && before?.nodes === 1, created.text);
  assert.ok(before);

  const badArgs = await callFromChat("edit with a field that is an object", agent.id, "edit_workflow", {
    workflowId,
    ops: [{ op: "update", node: "start", fields: { schedule: { kind: "daily" } } }],
  });
  pass(
    "Bad arguments give a tool failure that names the field",
    !badArgs.success &&
      badArgs.text.includes("ops.0.fields.schedule") &&
      JSON.stringify(await stored(workflowId)) === JSON.stringify(before),
    badArgs.text,
  );

  const read = await callFromRoutine("read from a routine run", agent.id, "read_workflow", { workflowId });
  pass("A routine run can read a workflow", read.success && read.text.includes("trigger"), read.text);
  const listed = await callFromRoutine("list from a routine run", agent.id, "list_workflows", {});
  pass("A routine run can list workflows", listed.success && listed.text.includes("Gate check"), listed.text);
  for (const [tool, args] of [
    ["run_workflow", { workflowId }],
    ["delete_workflow", { workflowId }],
  ] as const) {
    const refused = await callFromRoutine(`${tool} from a routine run`, agent.id, tool, args);
    pass(`A routine run cannot use ${tool}`, !refused.success && refused.text.includes(REFUSAL), refused.text);
  }
  const runsAfterRoutine = await callFromChat("runs after the routine", agent.id, "read_workflow_runs", {
    workflowId,
  });
  pass(
    "The refused calls changed and ran nothing",
    JSON.stringify(await stored(workflowId)) === JSON.stringify(before) &&
      runsAfterRoutine.success &&
      z.object({ runs: z.array(z.unknown()) }).parse(JSON.parse(runsAfterRoutine.text)).runs.length === 0,
    runsAfterRoutine.text,
  );

  const memberFlow = await callFromChat("create a workflow with an agent step", agent.id, "edit_workflow", {
    title: "Member check",
    ops: [{ op: "add", ref: "step", kind: "agent", fields: { agentId: agent.id } }],
  });
  const memberFlowId = memberFlow.success
    ? z.object({ workflowId: z.string() }).parse(JSON.parse(memberFlow.text)).workflowId
    : "";
  const memberBefore = await stored(memberFlowId);
  assert.ok(memberBefore, memberFlow.text);

  const readFromMember = await callFromChat(
    "read from a team member",
    agent.id,
    "read_workflow",
    { workflowId: memberFlowId },
    MEMBER,
  );
  pass("A team member's message can read a workflow", readFromMember.success, readFromMember.text);
  const listFromMember = await callFromChat("list from a team member", agent.id, "list_workflows", {}, MEMBER);
  pass(
    "A team member's message can list workflows",
    listFromMember.success && listFromMember.text.includes("Member check"),
    listFromMember.text,
  );

  const chatOnlyEdit = await callFromChat(
    "edit from a member who only chats",
    agent.id,
    "edit_workflow",
    { workflowId: memberFlowId, title: "Changed by a member" },
    MEMBER,
  );
  pass(
    "A member who does not manage the step agent cannot change the workflow",
    !chatOnlyEdit.success &&
      chatOnlyEdit.text.includes("does not manage") &&
      JSON.stringify(await stored(memberFlowId)) === JSON.stringify(memberBefore),
    chatOnlyEdit.text,
  );

  memberLevel = "view";
  const viewOnlyRun = await callFromChat(
    "run from a member who only views",
    agent.id,
    "run_workflow",
    { workflowId: memberFlowId },
    MEMBER,
  );
  pass(
    "A member who cannot chat with the step agent cannot run the workflow",
    !viewOnlyRun.success && viewOnlyRun.text.includes("cannot run it"),
    viewOnlyRun.text,
  );

  memberLevel = "none";
  const noAccessList = await callFromChat("list from a member without access", agent.id, "list_workflows", {}, MEMBER);
  const noAccessRead = await callFromChat(
    "read from a member without access",
    agent.id,
    "read_workflow",
    { workflowId: memberFlowId },
    MEMBER,
  );
  pass(
    "A member without access to the step agent does not see the workflow",
    noAccessList.success &&
      !noAccessList.text.includes(memberFlowId) &&
      !noAccessRead.success &&
      noAccessRead.text.includes(`No workflow ${memberFlowId}`),
    `${noAccessList.text} ${noAccessRead.text}`,
  );
  const nearMemberFlowId = `${memberFlowId.slice(0, -1)}${memberFlowId.endsWith("a") ? "b" : "a"}`;
  const noAccessNear = await callFromChat(
    "read with a near id from a member without access",
    agent.id,
    "read_workflow",
    { workflowId: nearMemberFlowId },
    MEMBER,
  );
  pass(
    "A near id does not show a hidden workflow to a member without access",
    !noAccessNear.success &&
      noAccessNear.text.includes("openbot.list_workflows") &&
      !noAccessNear.text.includes(memberFlowId) &&
      !noAccessNear.text.includes("Member check"),
    noAccessNear.text,
  );

  memberLevel = "manage";
  const fromMember = await callFromChat(
    "edit from a member who manages the agent",
    agent.id,
    "edit_workflow",
    { workflowId: memberFlowId, title: "Changed by a member" },
    MEMBER,
  );
  pass(
    "A member who manages each step agent can change the workflow",
    fromMember.success && (await stored(memberFlowId))?.title === "Changed by a member",
    fromMember.text,
  );
  const createdByMember = await callFromChat(
    "create from a team member",
    agent.id,
    "edit_workflow",
    { title: "Made by a member", ops: [{ op: "add", ref: "start", kind: "trigger", fields: { trigger: "manual" } }] },
    MEMBER,
  );
  pass("A team member's message can create a workflow", createdByMember.success, createdByMember.text);

  const fromThread = await callFromNewThread("edit from the person's side thread", agent.id, "edit_workflow", {
    workflowId,
    title: "Gate check 2",
  });
  const renamed = await stored(workflowId);
  pass(
    "A person's message in a side thread they opened can use edit_workflow",
    fromThread.success && renamed?.title === "Gate check 2",
    fromThread.text,
  );
  assert.ok(renamed);

  const started = await callFromChat("start a thread as the agent", agent.id, "start_task", {
    title: "Agent thread",
    brief: "Say hello.",
  });
  await threadsIdle(agent.id);
  const agentThread = agents.listTasks(agent.id).tasks.find((task) => task.origin === "agent");
  assert.ok(started.success && agentThread, started.text);
  pass("No refused call showed an approval card", approvals.length === 0, JSON.stringify(approvals));
  const beforeAgentThread = toolLogs().length;
  await runCauseEffect(
    agents.sendMessage(
      { agentId: agent.id, taskId: agentThread.id, text: callText("edit_workflow", { workflowId, title: "No" }) },
      PERSON,
    ),
  );
  await answerCard("decline")(await waitFor("the card in the agent's thread", () => approvals[0]));
  const inAgentThread = await logged("edit in the agent's thread", beforeAgentThread);
  await threadsIdle(agent.id);
  pass(
    "An edit in a thread that the agent started waits for a card, and a decline saves nothing",
    !inAgentThread.success &&
      inAgentThread.text.includes("did not approve") &&
      approvals.length === 1 &&
      JSON.stringify(await stored(workflowId)) === JSON.stringify(renamed),
    inAgentThread.text,
  );

  const run = await callFromChat("run from the person", agent.id, "run_workflow", { workflowId });
  pass("A person's message can run a workflow", run.success && run.text.includes("runId"), run.text);

  const SAVED_KEY = `sk-proj-${"a1B2c3D4".repeat(6)}`;
  const planned = await callFromChat("create the workflow to propose for", agent.id, "edit_workflow", {
    title: "Proposal check",
    ops: [
      { op: "add", ref: "first", kind: "llm", fields: { prompt: "Check\nthe case." } },
      { op: "add", ref: "second", kind: "llm", fields: { prompt: "Write the note." } },
    ],
  });
  const plannedIds = z
    .object({ workflowId: z.string(), ids: z.object({ first: z.string(), second: z.string() }) })
    .parse(JSON.parse(planned.text));
  const proposal: WorkflowToolArgs = {
    workflowId: plannedIds.workflowId,
    title: "Proposal checked",
    ops: [
      { op: "update", node: plannedIds.ids.first, fields: { prompt: `Check\n+ all cases with ${SAVED_KEY}` } },
      { op: "remove", node: plannedIds.ids.second },
      { op: "add", ref: "third", kind: "agent", fields: { agentId: agent.id } },
    ],
  };
  const plannedGraph = async () =>
    JSON.stringify((await Effect.runPromise((workflows ?? assert.fail()).get(plannedIds.workflowId))).graph);
  const plannedBefore = JSON.stringify([await stored(plannedIds.workflowId), await plannedGraph()]);
  const refusedCard = await proposedFromRoutine(
    "declined edit of a routine run",
    agent.id,
    proposal,
    async (approval) => {
      await assert.rejects(
        runCauseEffect(
          agents.respondToApproval(
            { requestId: approval.requestId, decision: "accept" },
            { owner: false, person: { id: MEMBER.id, canAdminister: false } },
          ),
        ),
      );
      await answerCard("decline")(approval);
    },
  );
  pass(
    "An edit of a routine run shows a card with the exact changes and no secret, also when the agent approves by itself",
    refusedCard.card?.title === "Proposal check" &&
      isDeepStrictEqual(
        refusedCard.card.changes.map(({ change, subject, name }) => [change, subject, name]),
        [
          ["Removed", "llm", ""],
          ["Changed", "title", ""],
          ["Changed", "llm", ""],
          ["Added", "agent", "Builder"],
        ],
      ) &&
      refusedCard.card.changes[2]?.fields[0]?.before === "Check\nthe case." &&
      refusedCard.card.changes[2].fields[0].after?.startsWith("Check\n+ all cases with ") === true &&
      !JSON.stringify(refusedCard.approval).includes(SAVED_KEY),
    JSON.stringify(refusedCard.approval),
  );
  pass(
    "A member cannot approve the card, and a declined card saves nothing",
    !refusedCard.success &&
      refusedCard.text.includes("did not approve") &&
      JSON.stringify([await stored(plannedIds.workflowId), await plannedGraph()]) === plannedBefore,
    refusedCard.text,
  );
  const outdated = await proposedFromRoutine("edit that waited too long", agent.id, proposal, async (approval) => {
    await Effect.runPromise(
      (workflows ?? assert.fail()).rename({ workflowId: plannedIds.workflowId, title: "Renamed by the person" }),
    );
    await answerCard("accept")(approval);
  });
  pass(
    "An approved card saves nothing when the workflow changed after the card opened",
    !outdated.success &&
      outdated.text.includes("changed while the card waited") &&
      (await stored(plannedIds.workflowId))?.title === "Renamed by the person" &&
      !(await plannedGraph()).includes("all cases"),
    outdated.text,
  );
  const approved = await proposedFromRoutine("approved edit", agent.id, proposal, answerCard("accept"));
  const approvedGraph = await plannedGraph();
  pass(
    "One approval saves the listed changes",
    approved.success &&
      (await stored(plannedIds.workflowId))?.title === "Proposal checked" &&
      approvedGraph.includes(SAVED_KEY) &&
      !approvedGraph.includes("Write the note.") &&
      approvedGraph.includes('"kind":"agent"'),
    approved.text,
  );
  const hooked = await Effect.runPromise(
    workflows.create({
      title: "Webhook check",
      graph: {
        nodes: [
          {
            kind: "trigger",
            id: "hook",
            at: { x: 0, y: 0 },
            fields: { trigger: "webhook" },
            schedule: { kind: "daily", time: "09:00" },
          },
          {
            kind: "trigger",
            id: "timer",
            at: { x: 0, y: 400 },
            fields: { trigger: "webhook", timezone: "UTC" },
            schedule: { kind: "daily", time: "06:15" },
          },
        ],
        edges: [],
        strokes: [],
      },
    }),
  );
  const readForEdit = await callFromRoutine("read before a proposal", agent.id, "read_workflow", {
    workflowId: hooked.summary.id,
  });
  const readByPerson = await callFromChat("read by the person", agent.id, "read_workflow", {
    workflowId: hooked.summary.id,
  });
  pass(
    "A read tells the agent about the card only in a turn that needs it",
    readForEdit.text.includes("Approve button") &&
      readByPerson.success &&
      !readByPerson.text.includes("Approve button"),
    readForEdit.text,
  );
  const triggers = await proposedFromRoutine(
    "trigger change",
    agent.id,
    {
      workflowId: hooked.summary.id,
      ops: [
        { op: "remove", node: "hook" },
        { op: "update", node: "timer", fields: { trigger: "schedule" } },
      ],
    },
    answerCard("decline"),
  );
  pass(
    "The card names a removed webhook, and shows a saved schedule only when it starts to run",
    isDeepStrictEqual(
      triggers.card?.changes.map(({ change, fields }) => ({ change, fields })),
      [
        { change: "Removed", fields: [{ name: "trigger", before: "webhook" }] },
        {
          change: "Changed",
          fields: [
            { name: "schedule", after: JSON.stringify({ kind: "daily", time: "06:15" }) },
            { name: "trigger", before: "webhook", after: "schedule" },
          ],
        },
      ],
    ),
    JSON.stringify(triggers.card),
  );
  const saveChannel = async (name: string) => {
    const channelId = crypto.randomUUID();
    await runCauseEffect(
      agents.channels.command(
        {
          type: "save",
          operationId: crypto.randomUUID(),
          channelId,
          draft: { name, title: "", instructions: "Answer.", members: [{ agentId: agent.id }], leadAgentId: agent.id },
        },
        PERSON,
      ),
    );
    return channelId;
  };
  const firstChannel = await saveChannel("market");
  const secondChannel = await saveChannel("Market");
  const twin = (id: string, channelId: string, x: number) => ({
    kind: "output" as const,
    id,
    at: { x, y: 0 },
    fields: { target: "chat-channel", channelId, stepName: "Post" },
  });
  const posting = await Effect.runPromise(
    workflows.create({
      title: "Twin posts",
      graph: {
        nodes: [
          { kind: "llm", id: "write", at: { x: 0, y: 0 }, fields: { prompt: "Write.", stepName: "Write" } },
          twin("one", firstChannel, 500),
          twin("two", secondChannel, 1000),
          twin("three", secondChannel, 1500),
        ],
        edges: [{ id: "write>one:text", from: "write", to: "one", type: "text" }],
        strokes: [],
      },
    }),
  );
  const moved = await proposedFromRoutine(
    "move an output to a channel with the same name",
    agent.id,
    {
      workflowId: posting.summary.id,
      ops: [
        { op: "update", node: "one", fields: { channelId: secondChannel } },
        { op: "disconnect", from: "write", to: "one" },
        { op: "connect", from: "write", to: "two" },
      ],
    },
    answerCard("decline"),
  );
  const movedFields = moved.card?.changes.flatMap(({ fields }) => fields) ?? [];
  const channelField = movedFields.find(({ name }) => name === "channelId");
  const linkField = movedFields.find(({ name }) => name === "connections");
  pass(
    "The card tells channels and steps with the same name apart",
    channelField?.before?.includes(firstChannel) === true &&
      channelField.after?.includes(secondChannel) === true &&
      linkField?.before?.includes(firstChannel) === true &&
      linkField.after?.includes(secondChannel) === true &&
      linkField.after.endsWith("#1"),
    JSON.stringify(moved.card),
  );
  const cardsBeforeNext = approvals.length;
  const next = await proposedFromRoutine(
    "edit after the approval",
    agent.id,
    { workflowId: plannedIds.workflowId, title: "Changed again" },
    answerCard("decline"),
  );
  pass(
    "An approval does not cover the next edit",
    !next.success && approvals.length === cardsBeforeNext + 1,
    next.text,
  );
  const listedBefore = (await Effect.runPromise(workflows.list())).length;
  const newFlow: WorkflowToolArgs = {
    title: "Made by a routine",
    ops: [{ op: "add", ref: "start", kind: "trigger", fields: { trigger: "manual" } }],
  };
  const notMade = await proposedFromRoutine("declined create", agent.id, newFlow, answerCard("decline"));
  const listedAfterDecline = (await Effect.runPromise(workflows.list())).length;
  const made = await proposedFromRoutine("approved create", agent.id, newFlow, answerCard("accept"));
  pass(
    "A new workflow of a routine run is made only after an approval",
    notMade.card?.creates === true &&
      !notMade.success &&
      listedAfterDecline === listedBefore &&
      made.success &&
      (await Effect.runPromise(workflows.list())).length === listedBefore + 1,
    made.text,
  );
  approvals.length = 0;
  const declined = await deleteWithAnswer("delete declined", agent.id, workflowId, "decline");
  pass(
    "A delete waits for the person's approval, also with Full access, and a decline keeps the workflow",
    declined.reason?.includes("Gate check 2") === true &&
      !declined.success &&
      declined.text.includes("declined") &&
      (await stored(workflowId)) !== null,
    `${declined.reason} ${declined.text}`,
  );
  const removed = await deleteWithAnswer("delete from the person", agent.id, workflowId, "accept");
  pass(
    "A person's message can delete a workflow after the approval",
    removed.success && (await stored(workflowId)) === null,
    removed.text,
  );

  const startFromChat = async (name: string, args: WorkflowToolArgs, sender = PERSON) => {
    const before = toolLogs().length;
    await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: callText("run_workflow", args) }, sender));
    return logged(name, before);
  };
  const planReport = (...plans: ReportPlan[]) => writeFileSync(reportPlan, JSON.stringify(plans));
  const promptWorkflow = async (title: string, prompt: string) => {
    const made = await callFromChat(`create ${title}`, agent.id, "edit_workflow", {
      title,
      ops: [{ op: "add", ref: "ask", kind: "llm", fields: { prompt } }],
    });
    assert.ok(made.success, made.text);
    return z.object({ workflowId: z.string(), ids: z.object({ ask: z.string() }) }).parse(JSON.parse(made.text));
  };
  const runsOf = async (id: string) => {
    assert.ok(workflows);
    return (await Effect.runPromise(workflows.runs({ workflowId: id, limit: 50 }))).runs.map(({ run }) => run);
  };
  const runsEnded = (id: string) =>
    waitFor(
      "the runs to end",
      async () =>
        (await runsOf(id)).every(({ status }) => status !== "running" && status !== "stopping") &&
        isIdle(agents, agent.id),
    );

  const tests = await promptWorkflow("Test cases", "Check the case.");
  planReport({ calls: [{ tool: "run_workflow", args: { workflowId: tests.workflowId } }] });
  let at = toolLogs().length;
  await startFromChat("first test run", { workflowId: tests.workflowId });
  const secondRun = await logged("second test run from the report", at + 1);
  await runsEnded(tests.workflowId);
  pass(
    "The report of a run can start the next run of the person's request",
    secondRun.success && (await runsOf(tests.workflowId)).length === 2,
    secondRun.text,
  );

  const broken = await promptWorkflow("Broken", "Break here.");
  planReport({
    calls: [
      {
        tool: "edit_workflow",
        args: {
          workflowId: broken.workflowId,
          ops: [{ op: "update", node: broken.ids.ask, fields: { prompt: "Fixed." } }],
        },
      },
    ],
  });
  at = toolLogs().length;
  await startFromChat("run that fails", { workflowId: broken.workflowId });
  const fixed = await logged("fix from the report", at + 1);
  await runsEnded(broken.workflowId);
  assert.ok(workflows);
  const fixedGraph = (await Effect.runPromise(workflows.get(broken.workflowId))).graph;
  pass(
    "The report of a failed run can fix the workflow",
    fixed.success && JSON.stringify(fixedGraph).includes("Fixed."),
    fixed.text,
  );

  const digest = await promptWorkflow("Digest", "Check the case.");
  const digestEdit = (mode: "send" | "draft", ref: string): WorkflowToolArgs => ({
    workflowId: digest.workflowId,
    ops: [
      {
        op: "add",
        ref,
        kind: "output",
        from: digest.ids.ask,
        fields: { target: "email", mode, action: "send", to: "boss@acme.test", title: "Digest" },
      },
    ],
  });
  planReport({
    calls: [
      { tool: "edit_workflow", args: digestEdit("send", "late") },
      { tool: "edit_workflow", args: digestEdit("draft", "draft") },
    ],
  });
  at = toolLogs().length;
  await startFromChat("test run before the send", { workflowId: digest.workflowId });
  await waitFor("both edits of the report turn", () => toolLogs().length === at + 3);
  const reportEdits = [await logged("report edit 1", at + 1), await logged("report edit 2", at + 2)];
  await runsEnded(digest.workflowId);
  const refusedSend = reportEdits.find((edit) => !edit.success);
  const reportGraph = JSON.stringify((await Effect.runPromise(workflows.get(digest.workflowId))).graph);
  pass(
    "The report of a run can add an email draft, but not an email that sends, and says why",
    refusedSend?.text.includes("the report of a workflow run") === true &&
      refusedSend.text.includes("one new message from an owner or admin") &&
      reportEdits.some((edit) => edit.success) &&
      reportGraph.includes('"mode":"draft"') &&
      !reportGraph.includes('"mode":"send"'),
    JSON.stringify(reportEdits),
  );
  const ownSend = await callFromChat(
    "email send from the person",
    agent.id,
    "edit_workflow",
    digestEdit("send", "own"),
  );
  pass("A new message of the person can add the email that sends", ownSend.success, ownSend.text);

  const loop = await promptWorkflow("Loop", "Check the case.");
  const loopCall = { tool: "run_workflow", args: { workflowId: loop.workflowId } };
  planReport({ calls: [loopCall, loopCall, loopCall, loopCall], always: true });
  at = toolLogs().length;
  await startFromChat("run that never stops", { workflowId: loop.workflowId });
  await waitFor("each report turn of the loop", () => toolLogs().length === at + 1 + 10 * 4);
  await runsEnded(loop.workflowId);
  rmSync(reportPlan);
  const refusedRuns = toolLogs()
    .slice(at)
    .filter((entry) => JSON.stringify(entry.result).includes("at most 10 workflow runs"));
  pass(
    "One request starts at most 10 runs, also when each report starts several",
    (await runsOf(loop.workflowId)).length === 10 && refusedRuns.length === 31,
    `${(await runsOf(loop.workflowId)).length} runs, ${refusedRuns.length} refused`,
  );
  const afterLimit = await callFromChat("run after the limit", agent.id, "run_workflow", {
    workflowId: loop.workflowId,
  });
  await runsEnded(loop.workflowId);
  pass("A new message can run the workflow after the limit", afterLimit.success, afterLimit.text);

  const waits = await promptWorkflow("Waits", "Wait for the person.");
  const waitsCall = { tool: "run_workflow", args: { workflowId: waits.workflowId } };
  planReport({ calls: [waitsCall] });
  at = toolLogs().length;
  await startFromChat("run to stop", { workflowId: waits.workflowId });
  const [openRun] = await runsOf(waits.workflowId);
  assert.ok(openRun);
  await Effect.runPromise(workflows.stopRun(openRun.id));
  const afterStoppedRun = await logged("run after a stopped run", at + 1);
  await runsEnded(waits.workflowId);
  pass(
    "The report of a run that the person stopped cannot start a run",
    !afterStoppedRun.success && afterStoppedRun.text.includes(STOPPED) && (await runsOf(waits.workflowId)).length === 1,
    afterStoppedRun.text,
  );

  planReport({ calls: [{ tool: "run_workflow", args: { workflowId: tests.workflowId } }], holdsTurn: true });
  at = toolLogs().length;
  await runCauseEffect(
    agents.sendMessage({ agentId: agent.id, text: callText("run_workflow", { workflowId: tests.workflowId }) }, PERSON),
  );
  const beforeStop = await waitFor("the run of the turn to stop", () => toolLogs()[at]);
  await runCauseEffect(agents.interrupt(agent.id, beforeStop.turnId));
  const afterStoppedTurn = await logged("run after a stopped turn", at + 1);
  await runsEnded(tests.workflowId);
  pass(
    "A report does not continue a request whose turn the person stopped",
    !afterStoppedTurn.success && afterStoppedTurn.text.includes(STOPPED),
    afterStoppedTurn.text,
  );

  const testRun = { tool: "run_workflow", args: { workflowId: tests.workflowId } };
  const loopRun = { tool: "run_workflow", args: { workflowId: loop.workflowId } };
  planReport({ calls: [testRun, loopRun] }, { calls: [] }, { calls: [testRun] });
  at = toolLogs().length;
  await startFromChat("run before two runs", { workflowId: tests.workflowId });
  await waitFor("two open runs", () => toolLogs().length === at + 3);
  const earlierTurns = toolLogs().map(({ turnId }) => turnId);
  const stoppedReportTurn = await waitFor("the report turn to stop", async () => {
    const { activeTurnId } = await runCauseEffect(agents.readConversation(agent.id));
    return activeTurnId && !earlierTurns.includes(activeTurnId) && activeTurnId;
  });
  await runCauseEffect(agents.interrupt(agent.id, stoppedReportTurn));
  const afterStoppedReport = await logged("run from the other report of a stopped request", at + 3);
  await runsEnded(tests.workflowId);
  await runsEnded(loop.workflowId);
  pass(
    "A stop of one report turn also stops the other open run of the request from continuing",
    !afterStoppedReport.success && afterStoppedReport.text.includes(STOPPED),
    afterStoppedReport.text,
  );

  const held = await promptWorkflow("Held", "Hold until the other run stops.");
  const paid = await Effect.runPromise(
    workflows.create({
      title: "Paid picture",
      graph: {
        nodes: [
          {
            id: "picture",
            kind: "image",
            at: { x: 0, y: 0 },
            fields: { media: "image", model: creditWorkflowModelId(PAID_MODEL.id), prompt: "A red boat" },
          },
        ],
        edges: [],
        strokes: [],
      },
    }),
  );
  const heldRun = { tool: "run_workflow", args: { workflowId: held.workflowId } };
  const paidRun = { tool: "run_workflow", args: { workflowId: paid.summary.id } };
  planReport({ calls: [heldRun, paidRun], inOrder: true }, { calls: [testRun] });
  at = toolLogs().length;
  await startFromChat("run before a stopping run", { workflowId: tests.workflowId });
  await waitFor("the held run and the paid run", () => toolLogs().length === at + 3);
  const [stoppingRun] = await runsOf(paid.summary.id);
  assert.ok(stoppingRun);
  await Effect.runPromise(workflows.stopRun(stoppingRun.id));
  assert.equal((await runsOf(paid.summary.id))[0]?.status, "stopping");
  heldRunMayEnd = true;
  const whileStopping = await logged("run while another run stops", at + 3);
  await runsEnded(held.workflowId);
  paidPictureMayEnd = true;
  await runsEnded(paid.summary.id);
  pass(
    "A run that still stops keeps the other report of the request from continuing",
    !whileStopping.success && whileStopping.text.includes(STOPPED),
    whileStopping.text,
  );

  const old = await promptWorkflow("Old", "Check the case.");
  planReport({
    calls: [
      { tool: "delete_workflow", args: { workflowId: old.workflowId } },
      {
        tool: "edit_workflow",
        args: { title: "New", ops: [{ op: "add", ref: "ask", kind: "llm", fields: { prompt: "Check the case." } }] },
      },
      ...Array.from({ length: 10 }, () => testRun),
    ],
    inOrder: true,
  });
  at = toolLogs().length;
  const approvalsBefore = approvals.length;
  await startFromChat("run before a delete", { workflowId: old.workflowId });
  const deletion = await waitFor("the approval of the delete", () => approvals[approvalsBefore]);
  await runCauseEffect(agents.respondToApproval({ requestId: deletion.requestId, decision: "accept" }));
  const replacement = await logged("replacement after the delete", at + 2);
  await waitFor("each call after the delete", () => toolLogs().length === at + 13);
  await runsEnded(tests.workflowId);
  const afterDelete = toolLogs().slice(at + 3);
  pass(
    "A report turn that deletes the reported workflow can create its replacement",
    replacement.success && (await stored(old.workflowId)) === null,
    replacement.text,
  );
  pass(
    "The runs of a deleted workflow still count for the limit",
    afterDelete.filter(({ result }) => result?.success).length === 9 &&
      JSON.stringify(afterDelete.at(-1)?.result).includes("at most 10 workflow runs"),
    JSON.stringify(afterDelete.map(({ result }) => result?.success)),
  );

  planReport({ calls: [] });
  at = toolLogs().length;
  await runCauseEffect(
    agents.sendMessage({ agentId: agent.id, text: callText("run_workflow", { workflowId: tests.workflowId }) }, PERSON),
  );
  const firstTurn = (await waitFor("the run before a message", () => toolLogs()[at])).turnId;
  const reportTurn = await waitFor("the open report turn", async () => {
    const { activeTurnId } = await runCauseEffect(agents.readConversation(agent.id));
    return activeTurnId !== firstTurn && activeTurnId;
  });
  await runCauseEffect(
    agents.sendMessage({ agentId: agent.id, text: callText("run_workflow", { workflowId: tests.workflowId }) }, PERSON),
  );
  const joined = await logged("run from a message in the report turn", at + 1);
  await runsEnded(tests.workflowId);
  pass(
    "A person's message that joins a report turn can run a workflow there",
    joined.success && toolLogs()[at + 1]?.turnId === reportTurn,
    joined.text,
  );

  const shared = await callFromChat("create a member workflow", agent.id, "edit_workflow", {
    title: "Shared",
    ops: [
      { op: "add", ref: "step", kind: "agent", fields: { agentId: agent.id } },
      { op: "add", ref: "ask", kind: "llm", fields: { prompt: "Check the case." } },
    ],
  });
  const sharedFlow = z
    .object({ workflowId: z.string(), ids: z.object({ ask: z.string() }) })
    .parse(JSON.parse(shared.text));
  const sharedRun = { workflowId: sharedFlow.workflowId, fromNodeId: sharedFlow.ids.ask };
  memberLevel = "chat";
  planReport({
    calls: [
      { tool: "edit_workflow", args: { workflowId: sharedFlow.workflowId, title: "Changed by a member" } },
      { tool: "run_workflow", args: sharedRun },
    ],
  });
  at = toolLogs().length;
  await startFromChat("run from a member who only chats", sharedRun, MEMBER);
  await waitFor("both calls of the member's report turn", () => toolLogs().length === at + 3);
  const memberCalls = [await logged("member call 1", at + 1), await logged("member call 2", at + 2)];
  await runsEnded(sharedFlow.workflowId);
  pass(
    "The report of a member's run keeps the access of the member",
    memberCalls.some((call) => !call.success && call.text.includes("does not manage")) &&
      memberCalls.some((call) => call.success && call.text.includes("runId")) &&
      (await stored(sharedFlow.workflowId))?.title === "Shared",
    JSON.stringify(memberCalls),
  );

  memberLevel = "manage";
  planReport({ calls: [{ tool: "run_workflow", args: { workflowId: tests.workflowId } }], holdsTurn: true });
  at = toolLogs().length;
  await runCauseEffect(
    agents.startTask({ agentId: agent.id, text: callText("run_workflow", { workflowId: waits.workflowId }) }, PERSON),
  );
  await waitFor("the run of the side thread", () => toolLogs()[at]);
  await restart();
  const afterRestart = await logged("run after a restart", at + 1);
  await threadsIdle(agent.id);
  await runsEnded(tests.workflowId);
  pass("A report continues a request whose turn a restart cut off", afterRestart.success, afterRestart.text);

  planReport({ calls: [testRun], holdsTurn: true });
  at = toolLogs().length;
  await runCauseEffect(
    agents.sendMessage({ agentId: agent.id, text: callText("run_workflow", { workflowId: waits.workflowId }) }, PERSON),
  );
  await waitFor("the run before the message is queued again", () => toolLogs()[at]);
  await restart();
  const resumed = await waitFor("the same message in a new turn", () => toolLogs()[at + 1]);
  assert.notEqual(resumed.turnId, toolLogs()[at]?.turnId);
  await runCauseEffect(agents.interrupt(agent.id, resumed.turnId));
  const afterResumedStop = await logged("run after a stop of the new turn", at + 2);
  pass(
    "A stop also holds after the message got a new turn",
    !afterResumedStop.success && afterResumedStop.text.includes(STOPPED),
    afterResumedStop.text,
  );

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  if (workflows) await Effect.runPromise(workflows.close()).catch(() => {});
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
