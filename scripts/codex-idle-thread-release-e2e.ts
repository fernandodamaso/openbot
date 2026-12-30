import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, EMPTY_HOST_SHARED_INSTRUCTIONS } from "@openbot/contracts/ipc";
import { readJsonLines } from "./complete-lines";
import { isProcessAlive } from "./dev-automation/registry-files";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-idle-thread-release-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-codex-idle-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const controlPath = join(root, "control.json");
const fakeCodex = join(root, "codex");
const defaultHome = join(home, ".codex");

process.env.HOME = home;
process.env.CODEX_HOME = defaultHome;
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_FAKE_CODEX_CONTROL = controlPath;
mkdirSync(defaultHome, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const FAKE_CODEX = fakeCodexProgram({
  version: "0.163.0",
  logPath,
  setup: `const fs = require("node:fs");
const path = require("node:path");
const codexHome = process.env.CODEX_HOME;
const rolloutsPath = path.join(codexHome, "fake-rollouts.json");
const rollouts = () => { try { return JSON.parse(fs.readFileSync(rolloutsPath, "utf8")); } catch { return []; } };
const hasRollout = (threadId) => rollouts().some((turn) => turn.threadId === threadId);
const control = () => { try { return JSON.parse(fs.readFileSync(process.env.OPENBOT_FAKE_CODEX_CONTROL, "utf8")); } catch { return {}; } };
const logOwn = (entry) => log({ pid: process.pid, ...entry });
logOwn({ start: true });
const loaded = new Set();
const efforts = new Map();
const models = new Map();
const openEffort = (threadId, params) => {
  if (loaded.has(threadId) || (control().keepsLoaded && models.has(threadId))) return;
  efforts.set(threadId, params.config?.model_reasoning_effort ?? null);
  models.set(threadId, params.model);
};
const settings = (threadId) => ({ model: models.get(threadId), reasoningEffort: efforts.get(threadId) ?? null });
const archivedPath = path.join(codexHome, "fake-archived.json");
const archived = () => { try { return new Set(JSON.parse(fs.readFileSync(archivedPath, "utf8"))); } catch { return new Set(); } };
const saveArchived = (threads) => fs.writeFileSync(archivedPath, JSON.stringify([...threads]));`,
  cases: `    case "initialize": {
      const send = () => (control().holdSharedStart && params.clientInfo?.name === "openbot" ? setTimeout(send, 25) : reply(message, {}));
      return send();
    }
    case "thread/read":
    case "turn/interrupt": return refuse(message);
    case "model/list": return reply(message, { data: [{ model: "gpt-5.5", displayName: "GPT-5.5" }, { model: "local-plain", defaultReasoningEffort: "none", supportedReasoningEfforts: [] }] });
    case "thread/start": {
      const id = "thread-" + process.pid + "-" + (++threads);
      openEffort(id, params);
      loaded.add(id);
      return reply(message, { thread: { id, turns: [] } });
    }
    case "thread/realtime/start": {
      const threadId = params.threadId;
      reply(message, {});
      write({ method: "thread/realtime/sdp", params: { threadId, sdp: "answer" } });
      return write({ method: "thread/realtime/transcript/delta", params: { threadId, role: "user", delta: "Where is" } });
    }
    case "thread/realtime/stop": return reply(message, {});
    case "thread/resume":
      if (control().heldThread === params.threadId)
        return write({ id: message.id, error: { code: -32600, message: "thread " + params.threadId + " already has an active writer" } });
      if (archived().has(params.threadId))
        return write({ id: message.id, error: { code: -32600, message: "session " + params.threadId + " is archived. Run codex unarchive first." } });
      if (!loaded.has(params.threadId) && !hasRollout(params.threadId))
        return write({ id: message.id, error: { code: -32600, message: "no rollout found for thread id " + params.threadId } });
      openEffort(params.threadId, params);
      if (control().refuseResume) return write({ id: message.id, error: { code: -32603, message: "The resume failed." } });
      loaded.add(params.threadId);
      return reply(message, { ...settings(params.threadId), thread: { id: params.threadId, turns: [] } });
    case "thread/unsubscribe":
      if (control().exitOnRelease === params.threadId) process.exit(1);
      loaded.delete(params.threadId);
      return reply(message, { status: "unsubscribed" });
    case "thread/unarchive": {
      const lostFile = control().lostArchive === params.threadId;
      const threads = archived();
      if (!lostFile) threads.delete(params.threadId);
      saveArchived(threads);
      if (lostFile || control().restoredElsewhere === params.threadId)
        return write({ id: message.id, error: { code: -32600, message: "no archived rollout found for thread id " + params.threadId } });
      return reply(message, {});
    }
    case "thread/archive":
      if (control().otherWriter || control().heldThread === params.threadId)
        return write({ id: message.id, error: { code: -32600, message: "thread " + params.threadId + " already has an active writer" } });
      loaded.delete(params.threadId);
      saveArchived(archived().add(params.threadId));
      return setTimeout(() => {
        reply(message, {});
        logOwn({ answered: message.method, threadId: params.threadId });
      }, 200);
    case "thread/backgroundTerminals/list": {
      const send = () => {
        if (control().holdList) return setTimeout(send, 25);
        const data = control().terminals ? [{ itemId: "item-1", processId: "1", command: "npm run dev", cwd: "/" }] : [];
        reply(message, { data, nextCursor: null });
        logOwn({ answered: message.method, threadId: params.threadId });
      };
      return send();
    }
    case "thread/turns/list": {
      const turns = rollouts().filter((turn) => turn.threadId === params.threadId).reverse().slice(0, params.limit);
      const items = (turn) => (params.itemsView === "notLoaded" || turn.compaction ? [] : [{ type: "userMessage", id: "item-" + turn.turnId, content: [] }]);
      return reply(message, { data: turns.map((turn) => ({ id: turn.turnId, startedAt: turn.startedAt, items: items(turn) })), nextCursor: null });
    }
    case "turn/start": {
      if (!loaded.has(params.threadId))
        return write({ id: message.id, error: { code: -32600, message: "thread not found: " + params.threadId } });
      if (params.effort) efforts.set(params.threadId, params.effort);
      if (params.model) models.set(params.threadId, params.model);
      logOwn({ served: params.model, effort: efforts.get(params.threadId) ?? null, threadId: params.threadId });
      const turnId = "turn-" + process.pid + "-" + (++turns);
      if (JSON.stringify(params.input).includes("earlier runs and messages in this routine thread")) logOwn({ earlierRuns: true, threadId: params.threadId });
      if (JSON.stringify(params.input).includes("HARBOR-42")) logOwn({ channelText: true, threadId: params.threadId });
      startTurn(message, turnId);
      if (control().subagent) {
        const child = "child-of-" + params.threadId;
        const item = { type: "subAgentActivity", id: "spawn-" + turnId, agentThreadId: child, kind: "started" };
        write({ method: "item/completed", params: { threadId: params.threadId, turnId, item } });
        write({ method: "turn/started", params: { threadId: child, turn: { id: "child-" + turnId } } });
        let asked = false;
        const endChild = () => {
          if (control().subagentReads && !asked) {
            asked = true;
            write({ id: "read-" + child, method: "item/tool/call", params: { threadId: child, turnId: "child-" + turnId, callId: "read-" + turnId, namespace: "openbot", tool: "read_agent", arguments: {} } });
          }
          if (control().subagent) return setTimeout(endChild, 25);
          write({ method: "turn/completed", params: { threadId: child, turn: { id: "child-" + turnId, status: "completed" } } });
          logOwn({ sent: "turn/completed", threadId: child });
        };
        setTimeout(endChild, 25);
      }
      const complete = () => {
        const holdsAssignment = control().holdAssignments && JSON.stringify(params.input).includes("Current assignment");
        if (control().holdTurns || holdsAssignment) return setTimeout(complete, 25);
        fs.writeFileSync(rolloutsPath, JSON.stringify([...rollouts(), { threadId: params.threadId, turnId, startedAt: Math.floor(Date.now() / 1000) }]));
        if (control().usage) {
          const tokens = { totalTokens: 21000, inputTokens: 20000, cachedInputTokens: 0, outputTokens: 1000, reasoningOutputTokens: 0 };
          write({ method: "thread/tokenUsage/updated", params: { threadId: params.threadId, turnId, tokenUsage: { total: tokens, last: tokens, modelContextWindow: 272000 } } });
        }
        finish(params.threadId, turnId);
        logOwn({ sent: "turn/completed", threadId: params.threadId });
      };
      setTimeout(complete, 50);
      return;
    }`,
  onMessage: `const turnInput = message.method === "turn/start" ? JSON.stringify(message.params.input) : "";
    const rules = turnInput.includes("<openbot_agent_context>") ? { rules: turnInput.match(/SHARED-RULE-\\w+/)?.[0] ?? null } : {};
    logOwn({ method: message.method ?? null, threadId: (message.params || {}).threadId ?? null, ...rules });
    if (!message.method && String(message.id).startsWith("read-")) logOwn({ subagentRead: message.result?.success === true, threadId: message.id.slice("read-".length) });`,
});

interface ProtocolLine {
  pid: number;
  start?: boolean;
  method?: string | null;
  threadId?: string | null;
  answered?: string;
  sent?: string;
  earlierRuns?: boolean;
  channelText?: boolean;
  served?: string;
  effort?: string | null;
  rules?: string | null;
  subagentRead?: boolean;
}

interface ResumedTurn {
  sameSession: boolean;
  resumedBeforeTurn: boolean;
  turnStarts: number;
  newThreads: number;
}

interface ServedEffort {
  model: string | undefined;
  effort: string | null | undefined;
  turn: ResumedTurn;
}

interface Report {
  passed: boolean;
  fixedEffort?: {
    before: ServedEffort;
    withTerminal: ServedEffort;
    keptLoaded: ServedEffort;
    refusedTurns: number;
    moved: ServedEffort;
    next: ServedEffort;
    back: ServedEffort;
  };
  timeout?: { thread: string; next: ResumedTurn };
  backgroundTerminal?: { thread: string; checksWhileHeld: number; releasedWhileHeld: boolean };
  race?: { thread: string; turnResumed: boolean; releasedAfterTurnEnd: boolean };
  voice?: { resumedWhileSpeaking: boolean; turnsBeforeHangup: number; reusedAfterHangup: boolean };
  voiceAfterIdleStop?: { startedBeforeSharedCodex: boolean; sharedCodexStarting: boolean; next: ResumedTurn };
  transcribedVoice?: { resumes: number; turnsWhilePreparing: number; next: ResumedTurn };
  refreshedVoice?: { resumes: number; turnsWhilePreparing: number; next: ResumedTurn };
  limit?: {
    older: string;
    newer: string;
    newerKept: boolean;
    olderNext: ResumedTurn;
  };
  sharedRules?: {
    unchangedKept: boolean;
    sentWithTerminal: boolean;
    sentOnce: boolean;
    revertSendsNothing: boolean;
    droppedWhenOff: boolean;
    toolsForSubagentAfterRelease: boolean;
    sentWithSubagentAfterRelease: boolean;
    keptAfterSubagent: boolean;
    sentAfterRestart: boolean;
  };
  switchedOffApp?: {
    keptDuringTurn: boolean;
    keptWithTerminal: boolean;
    keptWithSubagent: boolean;
    otherChatKept: boolean;
    nextSessionKept: boolean;
  };
  delete?: { thread: string; archivedBeforeReturn: boolean; workspaceRemoved: boolean };
  archivedThreads?: {
    archivedWhileAgentWorks: boolean;
    keptWithTerminal: boolean;
    savedWithTerminal: boolean;
    keptWithSubagent: boolean;
    savedAfterCodexExit: boolean;
    restored: { sameSession: boolean; unarchived: boolean; archivedAgain: boolean };
    restoredAfterRefusedArchive: { sameSession: boolean; archivedAgain: boolean };
    restoredBeforeCodexStartKept: boolean;
    continuedInOtherAppKept: boolean;
    openThreadKept: boolean;
    afterSkillChange: {
      sessionInactive: boolean;
      savedForStoppedCodex: boolean;
      continuedInOtherAppKept: boolean;
      restoredBeforeCodexStartKept: boolean;
    };
  };
  heldRoutine?: {
    ranInNewSession: boolean;
    gotEarlierRuns: boolean;
    oldChatArchivedWhenFree: boolean;
    continuedChatKept: boolean;
    nextRunKeptSession: boolean;
    typedReplyRefused: boolean;
    typedReplyKeptSession: boolean;
    freeRoutineKeptSession: boolean;
  };
  lostArchiveRoutine?: {
    ranInNewSession: boolean;
    gotEarlierRuns: boolean;
    nextRunKeptSession: boolean;
    restoredElsewhereKeptSession: boolean;
    refusedAfterRestoreKeptSession: boolean;
    errors: number;
  };
  heldChannelRoutine?: {
    typedMessageRefused: boolean;
    typedMessageKeptSession: boolean;
    ranInNewSession: boolean;
    gotChannelText: boolean;
    nextRunKeptSession: boolean;
    typedMessageAfterRunWorks: boolean;
    oldChatArchivedWhenFree: boolean;
    continuedChatKept: boolean;
    handoffRanInNewSession: boolean;
    typedReplyToHandoffRefused: boolean;
    typedReplyToHandoffKeptSession: boolean;
  };
  statusReads?: { threadsWithUsage: number; stoppedDuringReads: boolean; next: ResumedTurn };
  errors?: { agentId: string; code: string; message: string }[];
  error?: string;
}

const report: Report = { passed: false };

function protocol(): ProtocolLine[] {
  return readJsonLines(logPath);
}

const control = (value: {
  terminals?: boolean;
  holdList?: boolean;
  holdTurns?: boolean;
  holdAssignments?: boolean;
  otherWriter?: boolean;
  heldThread?: string;
  lostArchive?: string;
  restoredElsewhere?: string;
  subagent?: boolean;
  subagentReads?: boolean;
  exitOnRelease?: string;
  usage?: boolean;
  keepsLoaded?: boolean;
  refuseResume?: boolean;
  holdSharedStart?: boolean;
}) => writeFileSync(controlPath, JSON.stringify(value));
const requested = (method: string, threadId: string, from = 0) =>
  protocol()
    .slice(from)
    .findIndex((line) => line.method === method && line.threadId === threadId);
const count = (method: string, threadId: string, from = 0) =>
  protocol()
    .slice(from)
    .filter((line) => line.method === method && line.threadId === threadId).length;

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });

let sharedInstructions = EMPTY_HOST_SHARED_INSTRUCTIONS;

async function startApp(
  codexIdleSessions: { releaseAfterMs: number; idleLimit: number; retiredAppReleaseMs?: number },
  providerIdleRelease?: { afterMs: number; checkMs: number },
) {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    codexIdleSessions,
    sharedInstructions: () => sharedInstructions,
    ...(providerIdleRelease ? { providerIdleRelease } : {}),
  });
  const errors: { agentId: string; code: string; message: string }[] = [];
  agents.on("event", (event) => {
    if (event.type === "error" && event.agentId)
      errors.push({ agentId: event.agentId, code: event.code ?? "", message: event.message });
  });
  return { database, store, agents, errors };
}

type App = Awaited<ReturnType<typeof startApp>>;

const idle = (app: App, agentId: string) =>
  !app.agents
    .listQueue(agentId)
    .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));

async function createAgent(app: App, name: string): Promise<{ agentId: string; thread: string }> {
  const agent = await runCauseEffect(
    app.agents.createAgent({
      name,
      description: "Checks the idle release of Codex sessions.",
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  const thread = await waitFor(`the first turn of ${name} to end`, () => {
    const session = app.store.activeProviderSession(agent.id)?.externalSessionId;
    return session && count("turn/start", session) > 0 && idle(app, agent.id) ? session : null;
  });
  return { agentId: agent.id, thread };
}

async function nextTurn(app: App, agentId: string, thread: string): Promise<ResumedTurn> {
  const from = protocol().length;
  await runCauseEffect(app.agents.sendMessage({ agentId, text: "Next message." }));
  await waitFor("the next turn to end", () => count("turn/start", thread, from) > 0 && idle(app, agentId));
  const resume = requested("thread/resume", thread, from);
  const turn = requested("turn/start", thread, from);
  return {
    sameSession: app.store.activeProviderSession(agentId)?.externalSessionId === thread,
    resumedBeforeTurn: resume >= 0 && resume < turn,
    turnStarts: count("turn/start", thread, from),
    newThreads: protocol()
      .slice(from)
      .filter((line) => line.method === "thread/start").length,
  };
}

async function moveToFixedEffort(): Promise<NonNullable<Report["fixedEffort"]>> {
  const { agentId, thread } = await createAgent(app, "Effort");
  const turn = async (): Promise<ServedEffort> => {
    const next = await nextTurn(app, agentId, thread);
    const served = protocol().findLast((line) => line.served !== undefined && line.threadId === thread);
    return { model: served?.served, effort: served?.effort, turn: next };
  };
  const use = (model: string, reasoningEffort?: "high") =>
    runCauseEffect(app.agents.updateAgent({ agentId, model, ...(reasoningEffort ? { reasoningEffort } : {}) }));
  await use("gpt-5.5", "high");
  const before = await turn();
  await use("local-plain");
  control({ terminals: true });
  const withTerminal = await turn();
  control({ keepsLoaded: true });
  const keptLoaded = await turn();
  control({ refuseResume: true });
  const refusedFrom = protocol().length;
  await runCauseEffect(app.agents.sendMessage({ agentId, text: "Message during the failure." }));
  await waitFor("the refused resume", () => count("thread/resume", thread, refusedFrom) > 0);
  await waitFor("the end of the refused message", () => idle(app, agentId));
  const refusedTurns = count("turn/start", thread, refusedFrom);
  app.errors.splice(0);
  control({});
  const moved = await turn();
  const next = await turn();
  await use("gpt-5.5", "high");
  return { before, withTerminal, keptLoaded, refusedTurns, moved, next, back: await turn() };
}

async function changeSharedRules(): Promise<NonNullable<Report["sharedRules"]>> {
  const save = (rules: string, enabled = true) => {
    sharedInstructions = { enabled, aboutUser: "", rules };
    app.agents.agentPromptChanged();
  };
  save("SHARED-RULE-OLD");
  const { agentId, thread } = await createAgent(app, "Rules");
  const turn = async () => {
    const from = protocol().length;
    const before = app.store.activeProviderSession(agentId)?.externalSessionId;
    await runCauseEffect(app.agents.sendMessage({ agentId, text: "Next message." }));
    await waitFor("the turn after a change of the shared rules", () => {
      const session = app.store.activeProviderSession(agentId)?.externalSessionId;
      return session && count("turn/start", session, from) > 0 && idle(app, agentId);
    });
    const session = app.store.activeProviderSession(agentId)?.externalSessionId ?? "";
    const started = protocol()
      .slice(from)
      .find((line) => line.method === "turn/start" && line.threadId === session);
    return { session, kept: session === before, rules: started?.rules };
  };

  const unchanged = await turn();
  control({ terminals: true });
  save("SHARED-RULE-NEW");
  const withTerminal = await turn();
  const sentWithTerminal =
    withTerminal.kept && withTerminal.rules === "SHARED-RULE-NEW" && count("thread/archive", thread) === 0;
  control({});
  const next = await turn();
  save("SHARED-RULE-OTHER");
  save("SHARED-RULE-NEW");
  const reverted = await turn();
  save("SHARED-RULE-NEW", false);
  const off = await turn();
  control({ subagent: true });
  const delegating = await turn();
  const releaseFrom = protocol().length;
  await createAgent(app, "Release");
  await waitFor(
    "the idle release beside a working subagent",
    () => count("thread/unsubscribe", delegating.session, releaseFrom) > 0,
  );
  control({ subagent: true, subagentReads: true });
  const read = await waitFor("the OpenBot tool call of the working subagent", () =>
    protocol().find((line) => line.subagentRead !== undefined && line.threadId === `child-of-${delegating.session}`),
  );
  control({ subagent: true });
  save("SHARED-RULE-SUBAGENT");
  const withSubagent = await turn();
  const sentWithSubagentAfterRelease =
    withSubagent.kept &&
    withSubagent.rules === "SHARED-RULE-SUBAGENT" &&
    count("thread/archive", delegating.session) === 0;
  control({});
  await waitFor(
    "both turns of the subagent to end",
    () => protocol().filter((line) => line.sent && line.threadId === `child-of-${delegating.session}`).length >= 2,
  );
  const afterSubagent = await turn();
  await runCauseEffect(app.agents.stop());
  app.database.close();
  sharedInstructions = { enabled: true, aboutUser: "", rules: "SHARED-RULE-LATER" };
  app = await startApp({ releaseAfterMs: 10 * 60_000, idleLimit: 1 });
  await runCauseEffect(app.agents.initialize());
  await waitFor("Codex to be ready with the later rules", () => app.agents.getStatus().phase === "ready");
  const restarted = await turn();
  save("", false);
  return {
    unchangedKept: unchanged.kept && unchanged.rules === undefined,
    sentWithTerminal,
    sentOnce: next.kept && next.rules === undefined,
    revertSendsNothing: reverted.kept && reverted.rules === undefined,
    droppedWhenOff: off.kept && off.rules === null,
    toolsForSubagentAfterRelease: read.subagentRead === true,
    sentWithSubagentAfterRelease,
    keptAfterSubagent: afterSubagent.kept && afterSubagent.rules === undefined,
    sentAfterRestart: restarted.kept && restarted.rules === "SHARED-RULE-LATER",
  };
}

async function switchOffAppDuringTurn(): Promise<NonNullable<Report["switchedOffApp"]>> {
  await runCauseEffect(app.agents.stop());
  app.database.close();
  app = await startApp({ releaseAfterMs: 10 * 60_000, idleLimit: 10, retiredAppReleaseMs: 20 });
  await runCauseEffect(app.agents.initialize());
  await waitFor("Codex to be ready for the app", () => app.agents.getStatus().phase === "ready");
  const servers = await runCauseEffect(
    app.agents.saveMcpServer({
      config: {
        id: "",
        name: "notes",
        transport: "stdio",
        enabled: false,
        command: "notes-app",
        args: [],
        env: [],
        envPassthrough: [],
        workingDirectory: "",
        url: "",
        headers: [],
      },
    }),
  );
  const mcpServerId = servers.find(({ name }) => name === "notes")?.id ?? "";
  const { agentId, thread } = await createAgent(app, "Apps");
  const from = protocol().length;
  const released = () => count("thread/unsubscribe", thread, from) > 0;
  const checks = () => count("thread/backgroundTerminals/list", thread, from);
  control({ holdTurns: true, subagent: true });
  await runCauseEffect(app.agents.sendMessage({ agentId, text: "Start a server." }));
  await waitFor("the turn that uses the app", () => count("turn/start", thread, from) > 0);
  await waitFor("the running message", () =>
    app.agents.listQueue(agentId).deliveries.some((delivery) => delivery.status === "running"),
  );
  await runCauseEffect(app.agents.setMcpServerEnabled({ mcpServerId, enabled: false }));
  const keptDuringTurn = !released();
  control({ subagent: true });
  await waitFor("the turn to end", () => idle(app, agentId));
  const other = await createAgent(app, "Other");
  await nextTurn(app, other.agentId, other.thread);
  control({ terminals: true });
  const child = `child-of-${thread}`;
  const keptWithSubagent = !released();
  await waitFor("the subagent to end", () =>
    protocol()
      .slice(from)
      .some((line) => line.sent && line.threadId === child),
  );
  const held = checks();
  await waitFor("two more terminal checks", () => checks() >= held + 2);
  const keptWithTerminal = !released();
  control({});
  await waitFor("the release after the background work", released);
  const otherChatKept = count("thread/unsubscribe", other.thread, from) === 0;
  await runCauseEffect(app.agents.sendMessage({ agentId, text: "Continue without the app." }));
  const session = await waitFor("the next message to end", () => {
    const current = app.store.activeProviderSession(agentId)?.externalSessionId;
    return current && current !== thread && count("turn/start", current) > 0 && idle(app, agentId) ? current : null;
  });
  const again = await nextTurn(app, agentId, session);
  return {
    keptDuringTurn,
    keptWithTerminal,
    keptWithSubagent,
    otherChatKept,
    nextSessionKept: again.sameSession && !again.resumedBeforeTurn && again.newThreads === 0,
  };
}

const servedAs = ({ model, effort, turn }: ServedEffort, expected: [string, string | null, boolean]) =>
  model === expected[0] &&
  effort === expected[1] &&
  turn.resumedBeforeTurn === expected[2] &&
  turn.sameSession &&
  turn.turnStarts === 1 &&
  turn.newThreads === 0;

const resumedCleanly = (turn: ResumedTurn) =>
  turn.sameSession && turn.resumedBeforeTurn && turn.turnStarts === 1 && turn.newThreads === 0;

function pendingArchives(): string[] {
  try {
    return Object.keys(JSON.parse(readFileSync(join(userData, "provider-archive-retries.json"), "utf8")));
  } catch {
    return [];
  }
}

function addRolloutTurn(threadId: string, startedAt: number, compaction = false): void {
  const path = join(defaultHome, "fake-rollouts.json");
  const turns = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify([...turns, { threadId, turnId: `added-${threadId}`, startedAt, compaction }]));
}

const codexRuns = () => protocol().some((line) => line.start && isProcessAlive(line.pid));

async function archiveThreads(): Promise<NonNullable<Report["archivedThreads"]>> {
  const { agentId } = await createAgent(app, "Threads");
  const archives = (thread: string, from = 0) => count("thread/archive", thread, from);
  const finished = (taskId: string) =>
    app.agents.listTasks(agentId).tasks.some((task) => task.id === taskId && task.state === "idle" && task.outcome);
  const startThread = async (text: string) => {
    const task = await runCauseEffect(app.agents.startTask({ agentId, text, clientMessageId: crypto.randomUUID() }));
    await waitFor("the first turn of a thread", () => finished(task.id));
    const session = app.database.activeProviderSession(task.threadId, "codex");
    if (!session) throw new Error("The thread has no Codex session.");
    return { taskId: task.id, threadId: task.threadId, thread: session.externalSessionId };
  };
  type Thread = Awaited<ReturnType<typeof startThread>>;
  const close = ({ taskId }: Thread) => runCauseEffect(app.agents.closeTask({ agentId, taskId }));
  const restore = async ({ taskId, threadId, thread }: Thread) => {
    const from = protocol().length;
    app.agents.reopenTask({ agentId, taskId });
    await runCauseEffect(app.agents.sendMessage({ agentId, taskId, text: "Continue." }));
    await waitFor("the turn of a restored thread", () => count("turn/start", thread, from) > 0 && finished(taskId));
    await waitFor("the idle release of a restored thread", () => count("thread/unsubscribe", thread, from) > 0);
    return {
      sameSession: app.database.activeProviderSession(threadId, "codex")?.externalSessionId === thread,
      unarchived: count("thread/unarchive", thread, from) === 1,
      archivedAgain: archives(thread, from) > 0,
    };
  };

  const open = await startThread("Stay open.");
  const first = await startThread("First task.");
  control({ holdTurns: true });
  await runCauseEffect(app.agents.sendMessage({ agentId, text: "Long work." }));
  await waitFor("the long turn", () =>
    app.agents.listQueue(agentId).deliveries.some((delivery) => delivery.status === "running"),
  );
  await close(first);
  await waitFor("the archive during other work", () => archives(first.thread) === 1);
  const archivedWhileAgentWorks = !idle(app, agentId);
  control({});
  await waitFor("the long turn to end", () => idle(app, agentId));

  const terminal = await startThread("Start a server.");
  control({ terminals: true });
  const checksFrom = protocol().length;
  await close(terminal);
  await waitFor(
    "two terminal checks of the archived thread",
    () => count("thread/backgroundTerminals/list", terminal.thread, checksFrom) >= 2,
  );
  const keptWithTerminal = archives(terminal.thread) === 0;
  const savedWithTerminal = pendingArchives().includes(terminal.thread);
  control({});
  await waitFor("the archive after the terminal ended", () => archives(terminal.thread) === 1);
  await waitFor("the end of the saved archive", () => !pendingArchives().includes(terminal.thread));

  control({ subagent: true });
  const delegating = await startThread("Use a subagent.");
  const child = `child-of-${delegating.thread}`;
  await close(delegating);
  const mainFrom = protocol().length;
  const main = app.store.activeProviderSession(agentId)?.externalSessionId ?? "";
  await runCauseEffect(app.agents.sendMessage({ agentId, text: "Work after the archive." }));
  await waitFor("the later idle release of the main chat", () => count("thread/unsubscribe", main, mainFrom) > 0);
  const keptWithSubagent =
    archives(delegating.thread) === 0 && !protocol().some((line) => line.sent && line.threadId === child);
  control({});
  await waitFor("the archive after the subagent ended", () => archives(delegating.thread) === 1);

  const cut = await startThread("Archive while Codex stops.");
  control({ exitOnRelease: cut.thread });
  await close(cut);
  await waitFor("the release that stops Codex", () => count("thread/unsubscribe", cut.thread) === 1);
  await waitFor("the archive to stay saved", () => pendingArchives().includes(cut.thread));
  const savedAfterCodexExit = archives(cut.thread) === 0;
  control({});
  await waitFor("Codex to be ready after its exit", () => app.agents.getStatus().phase === "ready");
  await runCauseEffect(app.agents.sendMessage({ agentId, text: "Work after the exit." }));
  await waitFor("the archive after the Codex exit", () => archives(cut.thread) === 1);
  await waitFor("the end of the turn after the exit", () => idle(app, agentId));

  const restored = await restore(first);

  control({ otherWriter: true });
  const refusedFrom = protocol().length;
  await close(first);
  await waitFor("the refused archive", () => archives(first.thread, refusedFrom) === 1);
  await waitFor(
    "the last turn of the refused archive",
    () => count("thread/turns/list", first.thread, refusedFrom) > 0 && pendingArchives().includes(first.thread),
  );
  control({});
  const restoredAfterRefusedArchive = await restore(first);

  const changed = await startThread("Archive after a skill change.");
  const changedLater = await startThread("Archive after a skill change, with Codex stopped.");
  const changedContinued = await startThread("Continue in another app after a skill change.");
  const changedKept = await startThread("Restore after a skill change.");
  const compacted = await startThread("Archive a compacted chat after a skill change.");
  addRolloutTurn(compacted.thread, Math.floor(Date.now() / 1000), true);
  await runCauseEffect(app.agents.skillsChanged(agentId, "manual"));
  const inactive = ({ threadId }: Thread) => app.database.activeProviderSession(threadId, "codex") === null;
  const sessionInactive = [changed, changedLater, changedContinued, changedKept].every(inactive);
  await close(changed);
  await waitFor("the archive after a skill change", () => archives(changed.thread) === 1);
  await close(compacted);
  await waitFor("the archive of a compacted chat", () => archives(compacted.thread) === 1);

  const later = await startThread("Archive later.");
  const kept = await startThread("Restore before Codex starts.");
  const continued = await startThread("Continue in another app.");
  addRolloutTurn(later.thread, Math.floor(Date.now() / 1000));
  await runCauseEffect(app.agents.stop());
  app.database.close();
  app = await startApp({ releaseAfterMs: 1_000, idleLimit: 1 }, { afterMs: 300, checkMs: 100 });
  await runCauseEffect(app.agents.initialize());
  await waitFor("Codex to be ready before its idle stop", () => app.agents.getStatus().phase === "ready");
  await waitFor("the idle stop of Codex", () => !codexRuns());
  const laterFrom = protocol().length;
  await close(later);
  await waitFor("the saved archive of a stopped Codex", () => pendingArchives().includes(later.thread));
  await close(continued);
  await waitFor("the saved archive of the continued chat", () => pendingArchives().includes(continued.thread));
  addRolloutTurn(continued.thread, Math.floor(Date.now() / 1000) + 60);
  await close(kept);
  await waitFor("the second saved archive", () => pendingArchives().includes(kept.thread));
  app.agents.reopenTask({ agentId, taskId: kept.taskId });
  await waitFor("the drop of the second saved archive", () => !pendingArchives().includes(kept.thread));
  for (const thread of [changedLater, changedContinued, changedKept]) await close(thread);
  await waitFor("the saved archives after a skill change", () =>
    [changedLater, changedContinued, changedKept].every(({ thread }) => pendingArchives().includes(thread)),
  );
  const savedForStoppedCodex = archives(changedLater.thread) === 0;
  addRolloutTurn(changedContinued.thread, Math.floor(Date.now() / 1000));
  app.agents.reopenTask({ agentId, taskId: changedKept.taskId });
  await waitFor("the drop of a saved inactive archive", () => !pendingArchives().includes(changedKept.thread));
  await runCauseEffect(app.agents.sendMessage({ agentId, text: "Start Codex." }));
  await waitFor("the archive after the Codex start", () => archives(later.thread, laterFrom) === 1);
  await waitFor("the last turn to end", () => idle(app, agentId));
  await waitFor("the end of the saved archives", () => pendingArchives().length === 0);
  await waitFor("the archive after a skill change and a Codex start", () => archives(changedLater.thread) === 1);

  return {
    archivedWhileAgentWorks,
    keptWithTerminal,
    savedWithTerminal,
    keptWithSubagent,
    savedAfterCodexExit,
    restored,
    restoredAfterRefusedArchive,
    restoredBeforeCodexStartKept: archives(kept.thread) === 0,
    continuedInOtherAppKept: archives(continued.thread) === 0,
    openThreadKept: archives(open.thread) === 0 && count("thread/unsubscribe", open.thread) > 0,
    afterSkillChange: {
      sessionInactive,
      savedForStoppedCodex,
      continuedInOtherAppKept: archives(changedContinued.thread) === 0,
      restoredBeforeCodexStartKept: archives(changedKept.thread) === 0,
    },
  };
}

function routineRunner(agentId: string) {
  const create = (name: string) =>
    app.agents.createRoutine({
      agentId,
      name,
      instruction: `${name}: check and report.`,
      active: false,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
      runIn: "chat",
    }).id;
  const taskOf = (routineId: string) => {
    const task = app.agents.listTasks(agentId).tasks.find((entry) => entry.routineId === routineId);
    if (!task) throw new Error("The routine has no thread.");
    return task;
  };
  const sessionOf = (routineId: string) =>
    app.database.activeProviderSession(taskOf(routineId).threadId, "codex")?.externalSessionId ?? "";
  const run = async (routineId: string) => {
    const from = protocol().length;
    const { id } = await runCauseEffect(app.agents.testRoutine({ agentId, routineId }));
    const status = () => app.agents.listRoutineRuns({ agentId, routineId }).find((entry) => entry.id === id)?.status;
    await waitFor("the routine run to end", () => ["succeeded", "failed"].includes(status() ?? ""));
    const session = sessionOf(routineId);
    await waitFor("the release of the routine session", () =>
      ["thread/archive", "thread/unsubscribe"].some((method) => count(method, session, from) > 0),
    );
    return { status: status(), session, from };
  };
  return { create, taskOf, sessionOf, run };
}

async function runLostArchiveRoutine(): Promise<NonNullable<Report["lostArchiveRoutine"]>> {
  const { agentId } = await createAgent(app, "Archives");
  const { create, run, sessionOf } = routineRunner(agentId);
  const errorsFrom = app.errors.length;
  const lost = create("Lighthouse check");
  const first = await run(lost);
  await waitFor("the archive of the routine session", () => count("thread/archive", first.session) > 0);
  control({ lostArchive: first.session });
  const second = await run(lost);
  const third = await run(lost);

  const elsewhere = create("Ferry check");
  const before = await run(elsewhere);
  control({ restoredElsewhere: before.session });
  const after = await run(elsewhere);
  const errors = app.errors.length - errorsFrom;

  control({ restoredElsewhere: before.session, refuseResume: true });
  await runCauseEffect(app.agents.testRoutine({ agentId, routineId: elsewhere }));
  await waitFor("the refused resume of the restored session", () => app.errors.length > errorsFrom + errors);
  app.errors.splice(errorsFrom + errors);
  const refusedAfterRestoreKeptSession = sessionOf(elsewhere) === before.session;
  control({});

  return {
    ranInNewSession: second.status === "succeeded" && second.session !== first.session,
    gotEarlierRuns: protocol()
      .slice(second.from)
      .some((line) => line.earlierRuns && line.threadId === second.session),
    nextRunKeptSession: third.status === "succeeded" && third.session === second.session,
    restoredElsewhereKeptSession: after.status === "succeeded" && after.session === before.session,
    refusedAfterRestoreKeptSession,
    errors,
  };
}

async function runHeldRoutine(): Promise<NonNullable<Report["heldRoutine"]>> {
  const { agentId } = await createAgent(app, "Routines");
  const { create, taskOf, sessionOf, run } = routineRunner(agentId);
  const held = create("Harbor check");
  const first = await run(held);
  control({ heldThread: first.session });
  const second = await run(held);
  const third = await run(held);
  const archivesOf = ({ session }: { session: string }, from: number) => count("thread/archive", session, from);
  const savedWhileHeld = pendingArchives().includes(first.session) && archivesOf(first, second.from) > 0;
  control({});
  const freeFrom = protocol().length;
  await run(held);
  await waitFor("the archive of the old chat", () => !pendingArchives().includes(first.session));
  const oldChatArchivedWhenFree = savedWhileHeld && archivesOf(first, freeFrom) === 1;

  const continued = create("Buoy check");
  const continuedRun = await run(continued);
  addRolloutTurn(continuedRun.session, Math.floor(Date.now() / 1000));
  control({ heldThread: continuedRun.session });
  const replacing = await run(continued);
  control({});
  await run(continued);
  await waitFor("the end of the saved archive", () => !pendingArchives().includes(continuedRun.session));
  const continuedChatKept =
    replacing.session !== continuedRun.session && archivesOf(continuedRun, replacing.from) === 0;

  const typed = create("Pier check");
  const typedRun = await run(typed);
  control({ heldThread: typedRun.session });
  const { id: taskId } = taskOf(typed);
  app.agents.reopenTask({ agentId, taskId });
  const errorsFrom = app.errors.length;
  await runCauseEffect(app.agents.sendMessage({ agentId, taskId, text: "Continue." }));
  await waitFor("the refused reply", () => app.errors.length > errorsFrom);
  const refusals = app.errors.splice(errorsFrom);
  const typedReplyKeptSession = sessionOf(typed) === typedRun.session;
  control({});
  const free = await run(typed);

  return {
    ranInNewSession: second.status === "succeeded" && second.session !== first.session,
    gotEarlierRuns: protocol()
      .slice(second.from)
      .some((line) => line.earlierRuns && line.threadId === second.session),
    oldChatArchivedWhenFree,
    continuedChatKept,
    nextRunKeptSession: third.status === "succeeded" && third.session === second.session,
    typedReplyRefused:
      refusals.length === 1 && refusals.every(({ message }) => message.startsWith("Another Codex app has this chat")),
    typedReplyKeptSession,
    freeRoutineKeptSession: free.status === "succeeded" && free.session === typedRun.session,
  };
}

async function runHeldChannelRoutine(): Promise<NonNullable<Report["heldChannelRoutine"]>> {
  const { agentId } = await createAgent(app, "Channels");
  const person = { id: "local", name: "Alex" };
  const { channels } = app.agents;
  const { agentId: helperId } = await createAgent(app, "Helper");
  const create = async (name: string) => {
    const channelId = crypto.randomUUID();
    await runCauseEffect(
      channels.command(
        {
          type: "save",
          operationId: crypto.randomUUID(),
          channelId,
          draft: {
            name,
            title: "",
            instructions: "",
            members: [{ agentId }, { agentId: helperId }],
            leadAgentId: agentId,
          },
        },
        person,
      ),
    );
    const routine = app.agents.createChannelRoutine({
      channelId,
      name,
      instruction: "Check and report.",
      active: false,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
    });
    return { channelId, routineId: routine.id };
  };
  type Channel = Awaited<ReturnType<typeof create>>;
  const sessionOf = ({ channelId }: Channel, member = agentId) =>
    app.database.activeProviderSession(channels.store.context(channelId, member).threadId, "codex")
      ?.externalSessionId ?? "";
  const run = async (channel: Channel) => {
    const from = protocol().length;
    const { id } = await runCauseEffect(app.agents.testChannelRoutine(channel));
    const status = () => app.agents.listChannelRoutineRuns(channel).find((entry) => entry.id === id)?.status;
    await waitFor("the channel routine run to end", () => ["succeeded", "failed"].includes(status() ?? ""));
    const session = sessionOf(channel);
    if (status() === "succeeded")
      await waitFor("the release of the channel session", () => count("thread/unsubscribe", session, from) > 0);
    return { status: status(), session, from };
  };
  const runWithHandoff = async (channel: Channel, heldThread?: string) => {
    const { channelId } = channel;
    const held = heldThread ? { heldThread } : {};
    control({ ...held, holdAssignments: true });
    const from = protocol().length;
    const { id } = await runCauseEffect(app.agents.testChannelRoutine(channel));
    const { taskId, turnId } = await waitFor("the turn of the lead", () => {
      const lead = channels.store.assignments(channelId).find((entry) => entry.state === "running");
      return lead?.turnId ? { taskId: lead.taskId, turnId: lead.turnId } : null;
    });
    await runCauseEffect(
      channels.tool(channelId, agentId, turnId, crypto.randomUUID(), "channel_assign", {
        recipientAgentId: helperId,
        task: "Check one part.",
        expectedResult: "One word.",
        sourceMessageIds: channels.store.task(channelId, taskId)?.sourceMessageIds ?? [],
      }),
    );
    control(held);
    await waitFor("the run with a handoff to end", () =>
      ["succeeded", "failed"].includes(
        app.agents.listChannelRoutineRuns(channel).find((entry) => entry.id === id)?.status ?? "",
      ),
    );
    const session = sessionOf(channel, helperId);
    await waitFor("the release of the helper session", () => count("thread/unsubscribe", session, from) > 0);
    return session;
  };
  const type = async ({ channelId }: Channel, text: string, replyToMessageId: string | null = null) => {
    const known = new Map(channels.store.tasks(channelId).map((task) => [task.id, task.revision]));
    await runCauseEffect(
      channels.command(
        {
          type: "send",
          operationId: crypto.randomUUID(),
          channelId,
          text,
          recipientAgentId: replyToMessageId ? null : agentId,
          replyToMessageId,
          attachmentDraftIds: [],
        },
        person,
      ),
    );
    return waitFor("the typed channel message to end", () => {
      const task = channels.store.tasks(channelId).find((entry) => known.get(entry.id) !== entry.revision);
      return task && !["queued", "running"].includes(task.state) ? task : null;
    });
  };

  const held = await create("harbor");
  await type(held, "The harbor code is HARBOR-42.");
  const first = await run(held);
  control({ heldThread: first.session });
  const errorsFrom = app.errors.length;
  const refused = await type(held, "Continue.");
  await waitFor("the refused channel message", () => app.errors.length > errorsFrom);
  const refusals = app.errors.splice(errorsFrom);
  const typedMessageKeptSession = sessionOf(held) === first.session;
  const second = await run(held);
  const third = await run(held);
  const typedFrom = protocol().length;
  const answered = await type(held, "Continue again.");
  if (answered.state === "completed")
    await waitFor(
      "the release after the typed message",
      () => count("thread/unsubscribe", sessionOf(held), typedFrom) > 0,
    );
  const savedWhileHeld = pendingArchives().includes(first.session);
  control({});
  const freeFrom = protocol().length;
  await run(held);
  await waitFor("the archive of the old channel chat", () => !pendingArchives().includes(first.session));
  const oldChatArchivedWhenFree = savedWhileHeld && count("thread/archive", first.session, freeFrom) === 1;

  const continued = await create("buoy");
  const continuedRun = await run(continued);
  addRolloutTurn(continuedRun.session, Math.floor(Date.now() / 1000));
  control({ heldThread: continuedRun.session });
  const replacing = await run(continued);
  control({});
  await run(continued);
  await waitFor("the end of the saved channel archive", () => !pendingArchives().includes(continuedRun.session));

  const shared = await create("pier");
  const firstHelper = await runWithHandoff(shared);
  const secondHelper = await runWithHandoff(shared, firstHelper);
  control({ heldThread: secondHelper });
  const helperAnswer = channels.store
    .messages(shared.channelId)
    .findLast(({ author }) => author.kind === "agent" && author.id === helperId);
  if (!helperAnswer) throw new Error("The helper gave no answer.");
  const replyErrorsFrom = app.errors.length;
  const reply = await type(shared, "Check it again.", helperAnswer.id);
  await waitFor("the refused reply to the handoff", () => app.errors.length > replyErrorsFrom);
  const replyRefusals = app.errors.splice(replyErrorsFrom);
  const typedReplyToHandoffKeptSession = sessionOf(shared, helperId) === secondHelper;
  control({});

  return {
    typedMessageRefused:
      refused.state !== "completed" &&
      refusals.length === 1 &&
      refusals.every(({ message }) => message.startsWith("Another Codex app has this chat")),
    typedMessageKeptSession,
    ranInNewSession: second.status === "succeeded" && second.session !== first.session,
    gotChannelText: protocol()
      .slice(second.from)
      .some((line) => line.channelText && line.threadId === second.session),
    nextRunKeptSession: third.status === "succeeded" && third.session === second.session,
    typedMessageAfterRunWorks: answered.state === "completed" && sessionOf(held) === second.session,
    oldChatArchivedWhenFree,
    continuedChatKept:
      replacing.session !== continuedRun.session && count("thread/archive", continuedRun.session, replacing.from) === 0,
    handoffRanInNewSession: firstHelper !== "" && secondHelper !== firstHelper,
    typedReplyToHandoffRefused:
      reply.ownerAgentId === helperId &&
      reply.state !== "completed" &&
      replyRefusals.every(({ message }) => message.startsWith("Another Codex app has this chat")),
    typedReplyToHandoffKeptSession,
  };
}

async function stopDuringStatusReads(): Promise<NonNullable<Report["statusReads"]>> {
  control({ usage: true });
  const { agentId, thread } = await createAgent(app, "Status");
  const task = await runCauseEffect(
    app.agents.startTask({ agentId, text: "Stay open.", clientMessageId: crypto.randomUUID() }),
  );
  await waitFor("the turn of the open thread", () =>
    app.agents.listTasks(agentId).tasks.some(({ id, state, outcome }) => id === task.id && state === "idle" && outcome),
  );
  const readThreadsWithUsage = () =>
    (app.agents.getRuntimeSnapshot().threadContextStates ?? []).filter(
      ({ threadId, usage }) => threadId === task.threadId && usage,
    ).length;
  const threadsWithUsage = readThreadsWithUsage();
  const stoppedDuringReads = await waitFor(
    "Codex to stop during the status reads",
    () => {
      readThreadsWithUsage();
      return !codexRuns();
    },
    10_000,
  ).catch(() => false);
  control({});
  return { threadsWithUsage, stoppedDuringReads, next: await nextTurn(app, agentId, thread) };
}

async function callAfterIdleStop(): Promise<NonNullable<Report["voiceAfterIdleStop"]>> {
  const { agentId, thread } = await createAgent(app, "Recall");
  await waitFor("Codex to stop before the live voice call", () => !codexRuns());
  control({ holdSharedStart: true });
  const from = protocol().length;
  const starting = runCauseEffect(app.agents.startLiveVoice({ agentId, sdp: "offer" }, null));
  const startedBeforeSharedCodex = await waitFor(
    "the live voice call to start before the shared Codex",
    () =>
      protocol()
        .slice(from)
        .some((line) => line.method === "thread/realtime/start"),
    5_000,
  ).catch(() => false);
  const sharedCodexStarting =
    protocol()
      .slice(from)
      .filter((line) => line.method === "initialize").length === 2;
  control({});
  const call = await starting;
  await runCauseEffect(app.agents.stopLiveVoice(call.sessionId));
  return { startedBeforeSharedCodex, sharedCodexStarting, next: await nextTurn(app, agentId, thread) };
}

control({});
let app = await startApp({ releaseAfterMs: 300, idleLimit: 1 });
const errors: Report["errors"] = [];
try {
  await runCauseEffect(app.agents.initialize());
  await waitFor("Codex to be ready", () => app.agents.getStatus().phase === "ready");

  const timeout = await createAgent(app, "Timeout");
  await waitFor("the idle release of the first session", () => requested("thread/unsubscribe", timeout.thread) >= 0);
  report.timeout = {
    thread: timeout.thread,
    next: await nextTurn(app, timeout.agentId, timeout.thread),
  };

  control({ terminals: true });
  const terminal = await createAgent(app, "Terminal");
  await waitFor("two terminal checks", () => count("thread/backgroundTerminals/list", terminal.thread) >= 2);
  const releasedWhileHeld = requested("thread/unsubscribe", terminal.thread) >= 0;
  const checksWhileHeld = count("thread/backgroundTerminals/list", terminal.thread);
  control({});
  await waitFor("the release after the terminal ended", () => requested("thread/unsubscribe", terminal.thread) >= 0);
  report.backgroundTerminal = { thread: terminal.thread, checksWhileHeld, releasedWhileHeld };

  const raceFrom = protocol().length;
  control({ holdList: true });
  const race = await createAgent(app, "Race");
  await waitFor(
    "the terminal check of the race session",
    () => count("thread/backgroundTerminals/list", race.thread, raceFrom) > 0,
  );
  control({ holdList: true, holdTurns: true });
  const messageFrom = protocol().length;
  await runCauseEffect(app.agents.sendMessage({ agentId: race.agentId, text: "Message during the release." }));
  await waitFor("the turn during the release", () => count("turn/start", race.thread, messageFrom) > 0);
  control({ holdTurns: true });
  await waitFor("the terminal answer", () =>
    protocol()
      .slice(raceFrom)
      .some((line) => line.answered === "thread/backgroundTerminals/list" && line.threadId === race.thread),
  );
  control({});
  await waitFor("the race turn to end", () => idle(app, race.agentId));
  await waitFor(
    "the release after the race turn",
    () => requested("thread/unsubscribe", race.thread, messageFrom) >= 0,
  );
  const turnEnd = protocol()
    .slice(messageFrom)
    .findIndex((line) => line.sent === "turn/completed" && line.threadId === race.thread);
  report.race = {
    thread: race.thread,
    turnResumed: requested("thread/resume", race.thread, messageFrom) >= 0,
    releasedAfterTurnEnd: turnEnd >= 0 && requested("thread/unsubscribe", race.thread, messageFrom) > turnEnd,
  };
  errors.push(...app.errors);

  await runCauseEffect(app.agents.stop());
  app.database.close();
  app = await startApp({ releaseAfterMs: 10 * 60_000, idleLimit: 1 });
  await runCauseEffect(app.agents.initialize());
  await waitFor("Codex to be ready again", () => app.agents.getStatus().phase === "ready");
  const older = { agentId: timeout.agentId, thread: timeout.thread };
  const newer = { agentId: terminal.agentId, thread: terminal.thread };
  const limitFrom = protocol().length;
  await nextTurn(app, older.agentId, older.thread);
  await runCauseEffect(app.agents.skillsChanged(older.agentId, "automatic"));
  await nextTurn(app, newer.agentId, newer.thread);
  await waitFor(
    "the release of the older idle session",
    () => requested("thread/unsubscribe", older.thread, limitFrom) >= 0,
  );
  const newerKept = requested("thread/unsubscribe", newer.thread, limitFrom) < 0;
  const olderNext = await nextTurn(app, older.agentId, older.thread);
  await waitFor(
    "the release of the session that is now older",
    () => requested("thread/unsubscribe", newer.thread, limitFrom) >= 0,
  );
  report.limit = {
    older: older.thread,
    newer: newer.thread,
    newerKept,
    olderNext,
  };

  const voiceFrom = protocol().length;
  const call = await runCauseEffect(app.agents.startLiveVoice({ agentId: newer.agentId, sdp: "offer" }, null));
  await waitFor(
    "the idle chat to resume during speech",
    () => requested("thread/resume", newer.thread, voiceFrom) >= 0,
  );
  await runCauseEffect(app.agents.stopLiveVoice(call.sessionId));
  const turnsBeforeHangup = count("turn/start", newer.thread, voiceFrom);
  const next = await nextTurn(app, newer.agentId, newer.thread);
  report.voice = {
    resumedWhileSpeaking: count("thread/resume", newer.thread, voiceFrom) === 1,
    turnsBeforeHangup,
    reusedAfterHangup: next.sameSession && next.turnStarts === 1 && next.newThreads === 0 && !next.resumedBeforeTurn,
  };

  await waitFor(
    "the first chat to become idle after the live voice call",
    () => requested("thread/unsubscribe", older.thread, voiceFrom) >= 0,
  );
  const prepareAndSpeak = async () => {
    const from = protocol().length;
    await runCauseEffect(app.agents.prepareVoiceAgent(older.agentId));
    await runCauseEffect(app.agents.prepareVoiceAgent(older.agentId));
    return {
      resumes: count("thread/resume", older.thread, from),
      turnsWhilePreparing: count("turn/start", older.thread, from),
      next: await nextTurn(app, older.agentId, older.thread),
    };
  };
  report.transcribedVoice = await prepareAndSpeak();
  app.agents.agentPromptChanged();
  report.refreshedVoice = await prepareAndSpeak();

  report.fixedEffort = await moveToFixedEffort();
  errors.push(...app.errors.splice(0));
  report.sharedRules = await changeSharedRules();

  report.switchedOffApp = await switchOffAppDuringTurn();
  errors.push(...app.errors.splice(0));

  const deleted = await createAgent(app, "Delete");
  const workspace = app.store.list().find((agent) => agent.id === deleted.agentId)?.workspacePath ?? "";
  const deleteFrom = protocol().length;
  await runCauseEffect(app.agents.deleteAgent(deleted.agentId));
  report.delete = {
    thread: deleted.thread,
    archivedBeforeReturn: protocol()
      .slice(deleteFrom)
      .some((line) => line.answered === "thread/archive" && line.threadId === deleted.thread),
    workspaceRemoved: workspace !== "" && !existsSync(workspace),
  };
  errors.push(...app.errors);

  await runCauseEffect(app.agents.stop());
  app.database.close();
  app = await startApp({ releaseAfterMs: 1_000, idleLimit: 1 });
  await runCauseEffect(app.agents.initialize());
  await waitFor("Codex to be ready for the threads", () => app.agents.getStatus().phase === "ready");
  report.heldRoutine = await runHeldRoutine();
  report.lostArchiveRoutine = await runLostArchiveRoutine();
  report.heldChannelRoutine = await runHeldChannelRoutine();
  report.archivedThreads = await archiveThreads();
  errors.push(...app.errors);

  await runCauseEffect(app.agents.stop());
  app.database.close();
  app = await startApp({ releaseAfterMs: 300, idleLimit: 1 }, { afterMs: 2_000, checkMs: 100 });
  await runCauseEffect(app.agents.initialize());
  await waitFor("Codex to be ready for the status reads", () => app.agents.getStatus().phase === "ready");
  report.statusReads = await stopDuringStatusReads();
  report.voiceAfterIdleStop = await callAfterIdleStop();
  errors.push(...app.errors);
  report.errors = errors;

  report.passed =
    resumedCleanly(report.timeout.next) &&
    servedAs(report.fixedEffort.withTerminal, ["local-plain", "none", false]) &&
    servedAs(report.fixedEffort.keptLoaded, ["local-plain", "none", true]) &&
    report.fixedEffort.refusedTurns === 0 &&
    servedAs(report.fixedEffort.moved, ["local-plain", null, true]) &&
    servedAs(report.fixedEffort.next, ["local-plain", null, false]) &&
    report.fixedEffort.back.model === "gpt-5.5" &&
    Object.values(report.sharedRules).every(Boolean) &&
    !report.backgroundTerminal.releasedWhileHeld &&
    report.backgroundTerminal.checksWhileHeld >= 2 &&
    !report.race.turnResumed &&
    report.race.releasedAfterTurnEnd &&
    report.limit.newerKept &&
    resumedCleanly(report.limit.olderNext) &&
    report.voice.resumedWhileSpeaking &&
    report.voice.turnsBeforeHangup === 0 &&
    report.voice.reusedAfterHangup &&
    [report.transcribedVoice, report.refreshedVoice].every(
      (voice) =>
        voice.resumes === 1 &&
        voice.turnsWhilePreparing === 0 &&
        voice.next.sameSession &&
        voice.next.turnStarts === 1 &&
        voice.next.newThreads === 0 &&
        !voice.next.resumedBeforeTurn,
    ) &&
    Object.values(report.switchedOffApp).every(Boolean) &&
    report.delete.archivedBeforeReturn &&
    report.delete.workspaceRemoved &&
    report.archivedThreads.archivedWhileAgentWorks &&
    report.archivedThreads.keptWithTerminal &&
    report.archivedThreads.savedWithTerminal &&
    report.archivedThreads.keptWithSubagent &&
    report.archivedThreads.savedAfterCodexExit &&
    report.archivedThreads.restored.sameSession &&
    report.archivedThreads.restored.unarchived &&
    !report.archivedThreads.restored.archivedAgain &&
    report.archivedThreads.restoredAfterRefusedArchive.sameSession &&
    !report.archivedThreads.restoredAfterRefusedArchive.archivedAgain &&
    report.archivedThreads.restoredBeforeCodexStartKept &&
    report.archivedThreads.continuedInOtherAppKept &&
    report.archivedThreads.openThreadKept &&
    Object.values(report.archivedThreads.afterSkillChange).every(Boolean) &&
    Object.values(report.heldRoutine).every(Boolean) &&
    report.lostArchiveRoutine.ranInNewSession &&
    report.lostArchiveRoutine.gotEarlierRuns &&
    report.lostArchiveRoutine.nextRunKeptSession &&
    report.lostArchiveRoutine.restoredElsewhereKeptSession &&
    report.lostArchiveRoutine.refusedAfterRestoreKeptSession &&
    report.lostArchiveRoutine.errors === 0 &&
    Object.values(report.heldChannelRoutine).every(Boolean) &&
    report.statusReads.threadsWithUsage === 1 &&
    report.statusReads.stoppedDuringReads &&
    resumedCleanly(report.statusReads.next) &&
    report.voiceAfterIdleStop.startedBeforeSharedCodex &&
    report.voiceAfterIdleStop.sharedCodexStarting &&
    resumedCleanly(report.voiceAfterIdleStop.next) &&
    errors.length === 0;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  report.errors = [...errors, ...app.errors];
} finally {
  await runCauseEffect(app.agents.stop()).catch(() => {});
  app.database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
