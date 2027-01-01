import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import fsPromises, { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { decodeMcpManagementState } from "@openbot/contracts/openbot-mcp";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { z } from "zod";
import type { McpToolArguments } from "../src/backend/mcp-probe";
import { parseCreateAgent } from "../src/main/ipc/agent-inputs";
import { readJsonLines } from "./complete-lines";
import { makePass } from "./e2e-report";
import { mcpServerConfig } from "./mcp-e2e-support";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser } from "./provider-fakes/host";
import { type ToolLog, toolCallHarness } from "./provider-fakes/tool-calls";
import { waitFor, waitForIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-delete-tool-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-delete-tool-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
const promptLog = join(root, "prompts.jsonl");
const heldLog = join(root, "held-releases.jsonl");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const removeFiles = fsPromises.rm;
let refusedFolderId: string | null = null;
let refusedRemovals = 0;
fsPromises.rm = async (path, options) => {
  if (refusedFolderId === null || !String(path).endsWith(join("Agents", refusedFolderId)))
    return removeFiles(path, options);
  refusedRemovals += 1;
  throw Object.assign(new Error("EPERM: operation not permitted, unlink"), { code: "EPERM" });
};

const changeMode = fsPromises.chmod;
let foreignFolder: string | null = null;
fsPromises.chmod = async (path, mode) => {
  if (path === foreignFolder)
    throw Object.assign(new Error("EPERM: operation not permitted, chmod"), { code: "EPERM" });
  return changeMode(path, mode);
};

const listFolder = fsPromises.readdir;
let vanishingFolder: string | null = null;
Object.assign(fsPromises, {
  readdir: async (...parameters: Parameters<typeof listFolder>) => {
    if (parameters[0] === vanishingFolder) rmSync(vanishingFolder, { recursive: true });
    return listFolder(...parameters);
  },
});

const { AgentLifecycleFailed, AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");
const { LibraryFoldersStore } = await import("../src/backend/library-folders-store");
const { callMcpServerTool } = await import("../src/backend/mcp-probe");
const { NO_MCP_TOOL_RUNTIMES } = await import("../src/backend/mcp-provider-shapes");
const { OpenBotMcpServer } = await import("../src/main/openbot-mcp-server");
const { AgentApiKeys } = await import("../src/backend/agent-api-keys");
const { VaultService } = await import("../src/main/vault-service");
const { VaultStore } = await import("../src/main/vault-store");

const CALL_MARK = "DELETE-CALL";
const HOLD_MARK = "HOLD-RELEASE";
const PERSON = { id: "local", name: "Alex" };
const MEMBER = { id: "member-remote", name: "Sam" };
const REFUSAL = "Only a person's message";
const agentRows = z.object({
  agents: z.array(z.looseObject({ id: z.string(), status: z.string().optional(), deleting: z.boolean().optional() })),
});

const FAKE_CODEX = fakeCodexProgram({
  logPath: fakeLog,
  callMark: CALL_MARK,
  setup: `const { appendFileSync } = require("node:fs");
const heldThreads = new Set();`,
  onMessage: `if (message.method === "turn/start") {
      const text = inputText(message);
      appendFileSync(${JSON.stringify(promptLog)}, JSON.stringify(text) + "\\n");
      if (text.includes(${JSON.stringify(HOLD_MARK)})) heldThreads.add(message.params.threadId);
    }`,
  cases: `case "thread/unsubscribe":
      if (heldThreads.has(params.threadId)) return appendFileSync(${JSON.stringify(heldLog)}, JSON.stringify({ threadId: params.threadId, at: Date.now() }) + "\\n");
      return reply(message, { status: "Unsubscribed" });`,
});

const report: {
  calls: { name: string; turnId: string; success: boolean | null; text: string }[];
  checks: { name: string; passed: boolean }[];
  passed: boolean;
  error?: string;
} = { calls: [], checks: [], passed: false };
const pass = makePass(report.checks);

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const library = new LibraryFoldersStore(join(userData, "library-folders.json"));
const vault = new VaultService({
  store: new VaultStore(join(userData, "vault.json"), {
    encrypt: (value) => Buffer.from(value, "utf8").reverse(),
    decrypt: (value) => Buffer.from(value).reverse().toString("utf8"),
  }),
  canPersist: () => true,
});
await Effect.runPromise(vault.load());
const apiKeys = new AgentApiKeys(join(userData, "agent-api-keys"), vault.items);
const agents = new AgentService({
  agentApiKeys: apiKeys,
  store,
  mailbox,
  browser: idleAgentBrowser,
  sidebarLayout: sidebar,
  libraryFolders: {
    getSnapshot: () => library.getSnapshot(),
    placeInPath: (agentId, names, fileIds, context) => library.placeInPath(agentId, names, fileIds, context),
    mutate: (action, context) => library.mutate(action, context),
    removeAgent: (agentId) => library.removeAgent(agentId),
    fileAgents: () => Effect.succeed(new Map<string, string | null>()),
    fileWorkflows: () => Effect.succeed(new Map()),
  },
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  timezone: () => "UTC",
  providerIdleRelease: { afterMs: 3_600_000, checkMs: 1_000, unassignedAfterMs: 3_600_000 },
  channelRemotePerson: (personId) => personId === MEMBER.id,
  approvalAutomation: {
    autoApproves: () => true,
    set: () => Effect.succeed({ defaultAutoApprove: true, autoApproveOverrides: {} }),
  },
});

const approvals: { requestId: string | number; reason: string | null }[] = [];
const queueEvents: { agentId: string; senders: string[] }[] = [];
const folderNotices: string[] = [];
agents.on("event", (event) => {
  if (event.type === "error" && event.code === "agent_folder_held") folderNotices.push(event.message);
  if (event.type === "approval") approvals.push({ requestId: event.approval.requestId, reason: event.approval.reason });
  if (event.type === "queue-changed")
    queueEvents.push({
      agentId: event.snapshot.agentId,
      senders: event.snapshot.deliveries.map((delivery) =>
        delivery.sender.kind === "agent" ? delivery.sender.agentId : delivery.sender.kind,
      ),
    });
});

const queuedSenders = (agentId: string) =>
  agents
    .listQueue(agentId)
    .deliveries.filter((delivery) => delivery.status === "queued")
    .map((delivery) => (delivery.sender.kind === "agent" ? delivery.sender.agentId : delivery.sender.kind));

const idle = (agentId: string) => waitForIdle(agents, agentId);
const { callFromChat: chatCall, callFromRoutine: routineCall } = toolCallHarness({
  agents,
  calls: report.calls,
  toolLogs: () => readJsonLines<ToolLog>(fakeLog),
});

const toolText = (tool: string, args: McpToolArguments) =>
  `${CALL_MARK} <<ARGS${JSON.stringify({ __tool: tool, ...args })}ARGS>>`;
const callText = (agentIds: string[]) => toolText("delete_agent", { agentIds });

const callTool = (tool: string, agentId: string, args: McpToolArguments) =>
  chatCall(tool, agentId, toolText(tool, args), PERSON);

async function openOutsideAccess(agentId: string) {
  const server = new OpenBotMcpServer(join(root, "mcp"), { agents, mailbox, turnAnswer: () => null });
  const issued = await Effect.runPromise(
    server.manage({
      action: "create",
      name: "outside",
      agentIds: [agentId],
      actions: ["tasks"],
      resourceIds: [],
      runsPerHour: 10,
    }),
  );
  const { connection } = decodeMcpManagementState(issued);
  assert.ok(connection);
  return {
    call: async (tool: string, args: McpToolArguments) => {
      const response = await runCauseEffect(
        callMcpServerTool(
          mcpServerConfig({
            id: "outside",
            name: "outside",
            url: connection.url,
            headers: [{ key: "Authorization", value: `Bearer ${connection.apiKey}` }],
          }),
          tool,
          args,
          NO_MCP_TOOL_RUNTIMES,
        ),
      );
      if ("error" in response) throw new Error(response.error);
      return response.result;
    },
    stop: () => Effect.runPromise(server.stop()),
  };
}

const callFromChat = (name: string, agentId: string, agentIds: string[], sender = PERSON) =>
  chatCall(name, agentId, callText(agentIds), sender);

const callFromRoutine = (name: string, agentId: string, agentIds: string[]) =>
  routineCall(name, agentId, callText(agentIds));

const heldReleases = () => readJsonLines<{ threadId: string; at: number }>(heldLog);

function useWindowsFolderRemoval(): () => void {
  const platform = process.platform;
  const removalCode = /\/agent-(?:removal|store)\.ts/u;
  Object.defineProperty(process, "platform", {
    configurable: true,
    get: () => (removalCode.test(new Error().stack?.split("\n").slice(2, 4).join("\n") ?? "") ? "win32" : platform),
  });
  return () => Object.defineProperty(process, "platform", { configurable: true, value: platform });
}

let outside: Awaited<ReturnType<typeof openOutsideAccess>> | null = null;
const exists = (agentId: string) => agents.listAgents().some((agent) => agent.id === agentId);

try {
  await runCauseEffect(sidebar.initialize());
  await runCauseEffect(library.initialize());
  await runCauseEffect(agents.initialize());
  const chief = await runCauseEffect(
    agents.createAgent({
      name: "Chief",
      description: "Chief organizes the team.",
      avatarSeed: "chief",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await idle(chief.id);
  const profile = (name: string) =>
    runCauseEffect(
      agents.createAgentProfile({
        name,
        description: name,
        avatarSeed: name.toLowerCase().replace(" ", "-"),
        avatarHue: null,
      }),
    );
  const editorA = await profile("Editor A");
  const editorB = await profile("Editor B");
  const keeper = await profile("Keeper");
  const twinB = await profile("Editor B");
  const asker = await profile("Asker");
  const reader = await profile("Reader");
  const setup = parseCreateAgent({
    setupGuide: true,
    name: "OpenBot",
    description: "Research",
    avatarSeed: "openbot:face:243",
    avatarHue: null,
    initialMessage: "Welcome.",
  });
  const failed = await Effect.runPromise(
    Effect.result(
      agents.createAgent(
        setup,
        () => Effect.fail(new AgentLifecycleFailed({ operation: "setup", cause: new Error("Cannot finish setup.") })),
        undefined,
        PERSON,
        true,
      ),
    ),
  );
  pass(
    "An unfinished setup leaves no protected agent",
    failed._tag === "Failure" && !agents.listAgents().some((agent) => agent.setupGuide),
  );
  const guide = await runCauseEffect(agents.createAgent(setup, undefined, undefined, PERSON, true));
  await idle(guide.id);
  assert.equal(guide.title, "");
  assert.equal(guide.setupGuide, true);
  const messages = mailbox.conversationMessages(guide.id);
  const before = store.get(guide.id);
  await assert.rejects(runCauseEffect(store.deleteAgent(guide.id)), {
    message: sourceText("error.agent.setupGuideProtected"),
  });
  await assert.rejects(runCauseEffect(agents.deleteAgent(guide.id)), {
    message: sourceText("error.agent.setupGuideProtected"),
  });
  assert.deepEqual(store.get(guide.id), before);
  assert.deepEqual(mailbox.conversationMessages(guide.id), messages);
  const protectedCall = await callFromChat("delete the setup agent", chief.id, [editorA.id, guide.id]);
  pass(
    "A request that includes the setup agent deletes nothing and shows no approval card",
    !protectedCall.success &&
      protectedCall.text.includes(sourceText("error.agent.setupGuideProtected")) &&
      exists(guide.id) &&
      exists(editorA.id) &&
      approvals.length === 0,
    protectedCall.text,
  );
  const ids = new Set(agents.listAgents().map((agent) => agent.id));
  const folderContext = { agentIds: ids, fileAgent: () => undefined };
  await runCauseEffect(
    library.mutate({ type: "create", id: "folder-a", agentId: editorA.id, name: "Drafts" }, folderContext),
  );
  await runCauseEffect(
    library.mutate({ type: "create", id: "folder-k", agentId: keeper.id, name: "Notes" }, folderContext),
  );
  await runCauseEffect(sidebar.mutate({ type: "create", name: "Editors", agentId: editorA.id }, ids));
  const sectionId = sidebar.getSnapshot().agentAssignments[editorA.id];
  assert.ok(sectionId, "Editor A is in the Editors section.");
  await runCauseEffect(sidebar.mutate({ type: "assign", agentId: keeper.id, sectionId }, ids));
  const targets = [editorA.id, editorB.id];

  const fromRoutine = await callFromRoutine("delete from a routine run", chief.id, targets);
  pass(
    "A routine run cannot delete an agent",
    !fromRoutine.success && fromRoutine.text.includes(REFUSAL),
    fromRoutine.text,
  );
  const fromMember = await callFromChat("delete from a team member", chief.id, targets, MEMBER);
  pass(
    "A team member's message cannot delete an agent",
    !fromMember.success && fromMember.text.includes(REFUSAL),
    fromMember.text,
  );
  const self = await callFromChat("delete itself", chief.id, [editorA.id, chief.id]);
  pass("An agent cannot delete itself", !self.success && self.text.includes("cannot delete yourself"), self.text);
  const unknown = await callFromChat("delete an unknown agent", chief.id, [editorA.id, "agent-missing"]);
  pass(
    "An unknown id fails and names the id",
    !unknown.success && unknown.text.includes("agent-missing"),
    unknown.text,
  );
  pass("No refused call showed an approval card", approvals.length === 0, JSON.stringify(approvals));
  pass(
    "The refused calls deleted nothing",
    [chief.id, editorA.id, editorB.id, keeper.id, twinB.id].every(exists),
    JSON.stringify(agents.listAgents().map((agent) => agent.name)),
  );

  const declinedCall = callFromChat("delete declined", chief.id, targets);
  const declinedCard = await waitFor("the first card", () => approvals[0]);
  await runCauseEffect(agents.respondToApproval({ requestId: declinedCard.requestId, decision: "decline" }));
  const declined = await declinedCall;
  pass(
    "A deletion waits for the owner's card, which names the agents, also with Full access",
    declinedCard.reason ===
      sourceText("status.agent.deleteAgentsWithProviderHistory", { agents: `Editor A, Editor B (${editorB.id})` }),
    String(declinedCard.reason),
  );
  pass(
    "A declined card deletes nothing",
    declined.success && declined.text.includes('"declined"') && exists(editorA.id) && exists(editorB.id),
    declined.text,
  );

  await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: editorA.id },
      recipientAgentIds: [keeper.id],
      text: "A late answer from Editor A.",
      expectsReply: false,
    }),
  );
  await runCauseEffect(
    mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [keeper.id], text: "Keep this." }),
  );
  pass(
    "Before the deletion, a message from Editor A waits in Keeper's queue",
    queuedSenders(keeper.id).includes(editorA.id),
    JSON.stringify(queuedSenders(keeper.id)),
  );
  const request = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: asker.id },
      recipientAgentIds: [twinB.id],
      text: "A request that waits for a thread.",
    }),
  );
  const thread = await runCauseEffect(agents.startTask({ agentId: twinB.id, text: "Ask Editor A." }));
  const brief = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: twinB.id },
      recipientAgentIds: [twinB.id],
      text: "Answer the request.",
      taskId: thread.id,
      heldRequestIds: [request.messageId],
    }),
  );
  for (const delivery of [...request.deliveries, ...brief.deliveries]) {
    await runCauseEffect(mailbox.markStarting(delivery.id));
    await runCauseEffect(mailbox.markTerminal(delivery.id, "completed"));
  }
  await waitFor("the thread turn to end", () => !mailbox.taskWork(twinB.id).has(thread.id));
  await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: editorA.id },
      recipientAgentIds: [twinB.id],
      text: "The answer for the thread.",
      taskId: thread.id,
      expectsReply: false,
    }),
  );
  const releasedRequest = () =>
    agents
      .listQueue(twinB.id)
      .deliveries.some((delivery) => delivery.sender.kind === "agent" && delivery.sender.agentId === twinB.id);
  pass("Before the deletion, the thread holds the request for Editor A's answer", !releasedRequest());
  await runCauseEffect(agents.sendMessage({ agentId: reader.id, text: "Hello." }, PERSON));
  await idle(reader.id);
  const question = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: reader.id },
      recipientAgentIds: [editorB.id],
      text: "A question for Editor B.",
    }),
  );
  for (const delivery of question.deliveries) {
    await runCauseEffect(mailbox.markStarting(delivery.id));
    await runCauseEffect(mailbox.markTerminal(delivery.id, "completed"));
  }
  const unread = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "agent", agentId: editorB.id },
      recipientAgentIds: [reader.id],
      text: "UNREAD-REPLY of Editor B.",
      replyToMessageId: question.messageId,
      expectsReply: false,
    }),
  );
  const unreadId = unread.deliveries[0]?.id ?? "";
  await runCauseEffect(mailbox.markStarting(unreadId));
  await runCauseEffect(mailbox.markTerminal(unreadId, "failed", "The provider did not start."));
  pass(
    "Before the deletion, Reader has an unread reply of Editor B",
    mailbox.unreadReplies(reader.id, null).length === 1,
  );
  const queueEventsBefore = queueEvents.length;

  const acceptedCall = callFromChat("delete accepted", chief.id, targets);
  const card = await waitFor("the second card", () => approvals[1]);
  const byMember = await Effect.runPromise(
    Effect.result(agents.respondToApproval({ requestId: card.requestId, decision: "accept" }, { owner: false })),
  );
  pass("A member cannot answer the card", byMember._tag === "Failure" && exists(editorA.id), JSON.stringify(byMember));
  await runCauseEffect(agents.respondToApproval({ requestId: card.requestId, decision: "accept" }));
  const accepted = await acceptedCall;
  const result = JSON.parse(accepted.text);
  pass(
    "After the owner accepts, the agents are deleted",
    accepted.success && result.status === "deleted" && result.deleted === 2 && result.failed === 0,
    accepted.text,
  );
  pass("The deleted agents are not listed", !exists(editorA.id) && !exists(editorB.id));
  pass("The other agents stay", exists(chief.id) && exists(keeper.id) && exists(twinB.id));
  pass(
    "The deleted agent's queued message leaves Keeper's queue, and the person's message stays",
    !queuedSenders(keeper.id).includes(editorA.id) && queuedSenders(keeper.id).includes("user"),
    JSON.stringify(queuedSenders(keeper.id)),
  );
  pass(
    "Keeper's queue is sent again without the deleted agent's message",
    queueEvents
      .slice(queueEventsBefore)
      .some((event) => event.agentId === keeper.id && !event.senders.includes(editorA.id)),
    JSON.stringify(queueEvents.slice(queueEventsBefore)),
  );
  await waitFor("the held request to go back to the main chat", releasedRequest);
  pass("The thread that waited for the deleted agent gives its request back", releasedRequest());
  pass(
    "The unread reply of the deleted agent stays in the chat as failed",
    mailbox.unreadReplies(reader.id, null).length === 0 && mailbox.getDelivery(unreadId)?.delivery.status === "failed",
  );
  await runCauseEffect(agents.sendMessage({ agentId: reader.id, text: "READER-NEXT" }, PERSON));
  await idle(reader.id);
  const nextPrompt = readFileSync(promptLog, "utf8")
    .split("\n")
    .find((line) => line.includes("READER-NEXT"));
  pass(
    "The next turn does not get the unread reply of the deleted agent",
    nextPrompt !== undefined && !nextPrompt.includes("UNREAD-REPLY"),
    nextPrompt,
  );
  const layout = sidebar.getSnapshot();
  pass(
    "The sidebar no longer places the deleted agents, and keeps the others",
    !(editorA.id in layout.agentAssignments) &&
      !layout.agentOrder.includes(editorA.id) &&
      !layout.agentOrder.includes(editorB.id) &&
      layout.agentAssignments[keeper.id] === sectionId,
    JSON.stringify(layout),
  );
  const folders = library.getSnapshot().folders;
  pass(
    "The Library no longer has folders of the deleted agents, and keeps the others",
    !folders.some((folder) => folder.agentId === editorA.id) &&
      folders.some((folder) => folder.id === "folder-k" && folder.agentId === keeper.id),
    JSON.stringify(folders),
  );

  const held = await profile("Held Release");
  await runCauseEffect(agents.sendMessage({ agentId: held.id, text: `${HOLD_MARK} Hello.` }, PERSON));
  await idle(held.id);
  const heldTask = await runCauseEffect(agents.startTask({ agentId: held.id, text: `${HOLD_MARK} Task.` }, PERSON));
  await waitFor("the held task to end", () =>
    agents.listTasks(held.id).tasks.some((task) => task.id === heldTask.id && task.state === "idle"),
  );
  const listedRow = async () => {
    const { text } = await callTool("list_agents", chief.id, {});
    return agentRows.parse(JSON.parse(text)).agents.find((row) => row.id === held.id);
  };
  outside = await openOutsideAccess(held.id);
  const outsideAgents = outside;
  const outsideRow = async () =>
    agentRows
      .parse((await outsideAgents.call("list_agents", {})).structuredContent)
      .agents.find((row) => row.id === held.id);
  const rowBefore = await listedRow();
  const outsideBefore = await outsideRow();
  pass(
    "An agent that nobody deletes has no deleting mark",
    rowBefore?.status === "ready" && outsideBefore !== undefined && !("deleting" in outsideBefore),
    JSON.stringify({ rowBefore, outsideBefore }),
  );
  const deleteStarted = Date.now();
  let deleteMs = 0;
  const deletion = runCauseEffect(agents.deleteAgent(held.id)).then(() => {
    deleteMs = Date.now() - deleteStarted;
  });
  await waitFor("the provider to hold the delete", () => heldReleases().some((entry) => entry.at >= deleteStarted));
  const rowDuring = await listedRow();
  const readDuring = await callTool("read_agent", chief.id, { agentId: held.id });
  const sentDuring = await callTool("send_message", chief.id, {
    recipientAgentIds: [held.id],
    text: "Please check this.",
    expectsReply: false,
  });
  const outsideDuring = await outsideRow();
  assert.equal(deleteMs, 0, "The delete still ran during the tool calls.");
  pass(
    "list_agents and read_agent show that an agent is being deleted while send_message refuses it",
    rowDuring?.status === "deleting" &&
      JSON.parse(readDuring.text).status === "deleting" &&
      !sentDuring.success &&
      sentDuring.text.includes(sourceText("error.backend.recipientDeleting")),
    JSON.stringify({ rowDuring, readDuring, sentDuring }),
  );
  pass(
    "An outside app sees that an agent is being deleted",
    outsideDuring?.deleting === true,
    JSON.stringify(outsideDuring),
  );
  await deletion;
  pass(
    "The provider did not answer the session release of the deleted agent and of its task",
    new Set(
      heldReleases()
        .filter((entry) => entry.at >= deleteStarted)
        .map((entry) => entry.threadId),
    ).size >= 2,
    JSON.stringify(heldReleases()),
  );
  pass(
    "A delete ends before the provider request limit when the provider does not release the sessions",
    !exists(held.id) && deleteMs < 25_000,
    `${deleteMs} ms`,
  );

  const removals = join(userData, "agent-folder-removals");
  const agentFolder = (agentId: string) => join(home, "OpenBot", "Agents", agentId);
  const keptFile = join(agentFolder(chief.id), "keep.txt");
  const goneIds = [`agent-${randomUUID()}`, `agent-${randomUUID()}`];
  mkdirSync(removals, { recursive: true });
  for (const agentId of goneIds) {
    mkdirSync(agentFolder(agentId), { recursive: true });
    writeFileSync(join(agentFolder(agentId), "notes.txt"), "left");
  }
  writeFileSync(keptFile, "keep");
  const saved = JSON.stringify({ version: 1, workspacePath: null, providers: [], noticeShown: false });
  const removalFiles = [
    [goneIds[0], saved],
    [goneIds[1], "{damaged"],
    [chief.id, saved],
  ].map(([agentId, contents]) => {
    const path = join(removals, `${agentId}.json`);
    writeFileSync(path, contents ?? "");
    return path;
  });
  await waitFor("the saved folder removals", () => removalFiles.every((path) => !existsSync(path)));
  pass(
    "The saved folder removals of deleted agents finish, also from a damaged file",
    goneIds.every((agentId) => !existsSync(agentFolder(agentId))),
  );
  pass(
    "A saved folder removal does not touch the folder of an agent in the list",
    exists(chief.id) && readFileSync(keptFile, "utf8") === "keep",
  );

  const deleteFromChat = async (label: string, agentId: string) => {
    const cards = approvals.length;
    const call = callFromChat(label, chief.id, [agentId]);
    const card = await waitFor(`the card to ${label}`, () => approvals[cards]);
    await runCauseEffect(agents.respondToApproval({ requestId: card.requestId, decision: "accept" }));
    const { text } = await call;
    return { text, row: JSON.parse(text).results?.[0] };
  };
  const readOnlyFolder = (agentId: string, name: string) => {
    const folder = join(agentFolder(agentId), "output", name);
    mkdirSync(join(folder, "case"), { recursive: true });
    writeFileSync(join(folder, "result.txt"), "result");
    chmodSync(folder, 0o500);
    return folder;
  };

  const racing = await profile("Read-only Output");
  vanishingFolder = join(readOnlyFolder(racing.id, "locked"), "case");
  const racingResult = await deleteFromChat("delete an agent with read-only folders", racing.id);
  pass(
    "An agent with read-only folders goes away also when one of its folders disappears during the delete",
    racingResult.row?.ok === true &&
      !exists(racing.id) &&
      !existsSync(agentFolder(racing.id)) &&
      !existsSync(vanishingFolder),
    racingResult.text,
  );
  vanishingFolder = null;

  const foreign = await profile("Foreign Folder");
  foreignFolder = readOnlyFolder(foreign.id, "foreign");
  const ownedFolders = ["before", "later"].map((name) => readOnlyFolder(foreign.id, name));
  const foreignKey = join(userData, "agent-api-keys", ".vault", foreign.id, "SERVICE_TOKEN");
  await Effect.runPromise(
    vault.save({
      kind: "apiKey",
      id: null,
      name: "SERVICE_TOKEN",
      notes: "",
      key: "e2e-delete-key-51c7",
      agents: [foreign.id],
    }),
  );
  await Effect.runPromise(apiKeys.syncVault(store.agentIds()));
  assert.ok(existsSync(foreignKey));
  const foreignResult = await deleteFromChat("delete an agent with a folder of another user", foreign.id);
  pass(
    "A folder of another user keeps the agent, and the result says that some files may be gone",
    foreignResult.row?.ok === false &&
      foreignResult.row.error === sourceText("error.agent.deleteFolderPartlyRefused") &&
      exists(foreign.id) &&
      existsSync(join(foreignFolder, "result.txt")) &&
      ownedFolders.every((folder) => !existsSync(folder) || (statSync(folder).mode & 0o700) === 0o700),
    foreignResult.text,
  );
  pass(
    "An agent that stays after a failed delete keeps the key file that the user chose for it",
    existsSync(foreignKey),
  );
  chmodSync(foreignFolder, 0o700);
  foreignFolder = null;
  const freedResult = await deleteFromChat("delete the agent again", foreign.id);
  pass(
    "The agent goes away after the folder of the other user is free",
    freedResult.row?.ok === true &&
      !exists(foreign.id) &&
      !existsSync(agentFolder(foreign.id)) &&
      !existsSync(dirname(foreignKey)),
    freedResult.text,
  );

  const refused = await profile("Refused Folder");
  const refusedFolder = join(agentFolder(refused.id), "tmp");
  mkdirSync(refusedFolder);
  writeFileSync(join(refusedFolder, "notes.txt"), "refused");
  chmodSync(refusedFolder, 0o500);
  const restorePlatform = useWindowsFolderRemoval();
  try {
    const cards = approvals.length;
    const refusedCall = callFromChat("delete an agent with a refused folder", chief.id, [refused.id]);
    const refusedCard = await waitFor("the card for the refused folder", () => approvals[cards]);
    await runCauseEffect(agents.respondToApproval({ requestId: refusedCard.requestId, decision: "accept" }));
    const refusedResult = await refusedCall;
    const refusedRow = JSON.parse(refusedResult.text).results?.[0];
    pass(
      "On Windows, an agent goes away also when the system refuses to remove its files",
      !exists(refused.id) && refusedRow?.ok === true && refusedRow.folderLeft === true && existsSync(refusedFolder),
      refusedResult.text,
    );
    await waitFor("the notice about the refused files", () => folderNotices.length > 0);
    pass(
      "One notice says that Windows refused to remove the files, and the removal stays saved",
      folderNotices.length === 1 &&
        folderNotices[0] === sourceText("error.agent.deletedFolderRefused") &&
        existsSync(join(removals, `${refused.id}.json`)),
      JSON.stringify(folderNotices),
    );
    chmodSync(refusedFolder, 0o700);
    await waitFor("the refused folder to go", () => !existsSync(join(removals, `${refused.id}.json`)));
    pass(
      "OpenBot removes the files by itself when the system permits it, with no second notice",
      !existsSync(agentFolder(refused.id)) && folderNotices.length === 1,
    );

    const locked = await profile("Locked File");
    refusedFolderId = locked.id;
    const lockedStarted = Date.now();
    await runCauseEffect(agents.deleteAgent(locked.id));
    const lockedMs = Date.now() - lockedStarted;
    pass(
      "On Windows, an agent with a locked file goes away after one short series of tries",
      !exists(locked.id) && existsSync(agentFolder(locked.id)) && refusedRemovals === 11 && lockedMs < 15_000,
      `${refusedRemovals} tries, ${lockedMs} ms`,
    );
    await waitFor("the next try to remove the locked file", () => refusedRemovals > 11);
    const createStarted = Date.now();
    const created = await profile("Made Meanwhile");
    const createMs = Date.now() - createStarted;
    pass(
      "A new agent does not wait for the locked file",
      exists(created.id) && createMs < 2_000 && folderNotices.length === 1,
      `${createMs} ms`,
    );
    await waitFor("the notice about the locked file", () => folderNotices.length > 1, 40_000);
    const triesAtNotice = refusedRemovals;
    await waitFor("two more checks of the locked file", () => refusedRemovals >= triesAtNotice + 2);
    pass(
      "Checks that start during a long check show no second notice",
      folderNotices.length === 2 && triesAtNotice === 33,
      `${folderNotices.length} notices, ${triesAtNotice} tries`,
    );
    refusedFolderId = null;
    await waitFor("the locked file to go", () => !existsSync(join(removals, `${locked.id}.json`)));
    pass("OpenBot removes the locked file by itself later", !existsSync(agentFolder(locked.id)));
  } finally {
    refusedFolderId = null;
    restorePlatform();
    if (existsSync(refusedFolder)) chmodSync(refusedFolder, 0o700);
  }

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await outside?.stop();
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  if (foreignFolder !== null && existsSync(foreignFolder)) chmodSync(foreignFolder, 0o700);
  if (vanishingFolder !== null && existsSync(vanishingFolder)) chmodSync(dirname(vanishingFolder), 0o700);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
