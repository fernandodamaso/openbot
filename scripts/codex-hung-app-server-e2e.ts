import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { AGENT_PROVIDERS, type AgentEvent } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Result } from "effect";
import type { AppServerNotification } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { isProcessAlive } from "./dev-automation/registry-files";
import { mcpServerConfig } from "./mcp-e2e-support";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-hung-app-server-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-codex-hung-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const modesPath = join(root, "modes.json");
const fakeCodex = join(root, "codex");
const REQUEST_TIMEOUT_MS = 1_000;

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_FAKE_CODEX_MODES = modesPath;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { CodexAppServerClient } = await import("../src/backend/app-server-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { decodeRecordResponse, isRecord } = await import("../src/backend/protocol");

const FAKE_CODEX = fakeCodexProgram({
  models: [
    { model: "gpt-5.5", displayName: "GPT-5.5" },
    { model: "gpt-5.4", displayName: "GPT-5.4" },
  ],
  logPath,
  setup: `const fs = require("node:fs");
const logOwn = (entry) => log({ pid: process.pid, ...entry });
const mode = (key = process.pid) => {
  try { return JSON.parse(fs.readFileSync(process.env.OPENBOT_FAKE_CODEX_MODES, "utf8"))[key] ?? null; } catch { return null; }
};
logOwn({ start: true });
setInterval(() => {}, 1000);
const RETRIES = {
  connection: { message: "Reconnecting... waiting for network", codexErrorInfo: { responseStreamConnectionFailed: { httpStatusCode: null } }, additionalDetails: "Connection failed: error sending request" },
  timeout: { message: "Reconnecting... 2/5", codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: null } }, additionalDetails: "stream disconnected before completion: idle timeout waiting for SSE" },
  capacity: { message: "Reconnecting... 2/5", codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: null } }, additionalDetails: "Selected model is at capacity. Please try a different model." },
};
const COUNTED = { "same count": 15, "new count": 30 };
const unsubscribed = new Set();
const lostOnce = new Set();
const notify = (message) => {
  if (!unsubscribed.has(message.params.threadId)) write(message);
};`,
  cases: `    case "thread/start": return reply(message, { thread: { id: "thread-" + process.pid + "-" + (++threads), turns: [] } });
    case "thread/backgroundTerminals/list": return reply(message, { data: [], nextCursor: null });
    case "turn/interrupt":
      reply(message, {});
      return notify({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    case "thread/resume": unsubscribed.delete(params.threadId); return reply(message, { thread: { id: params.threadId, turns: [] } });
    case "thread/archive": return reply(message, {});
    case "thread/turns/list": {
      const lookupMs = mode("lookupMs");
      if (!lookupMs) return reply(message, { data: [], nextCursor: null });
      setTimeout(() => {
        logOwn({ lookedUp: params.threadId });
        write({ id: message.id, error: { code: -32600, message: "thread not loaded: " + params.threadId } });
      }, lookupMs);
      return;
    }
    case "turn/start": {
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const text = JSON.stringify(params.input);
      if (text.includes("Lose all events.")) unsubscribed.add(params.threadId);
      if (text.includes("Lose the events.") && !lostOnce.has(params.threadId)) {
        lostOnce.add(params.threadId);
        unsubscribed.add(params.threadId);
      }
      if (text.includes("End before the reply.")) {
        notify({ method: "turn/started", params: { threadId: params.threadId, turn: { id: turnId } } });
        notify({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: turnId, status: "completed" } } });
        return reply(message, { turn: { id: turnId, status: "inProgress", items: [] } });
      }
      reply(message, { turn: { id: turnId, status: "inProgress", items: [] } });
      notify({ method: "turn/started", params: { threadId: params.threadId, turn: { id: turnId } } });
      if (text.includes("Keep working.")) {
        const item = { type: "commandExecution", id: "command-" + turnId, command: "sleep 60", status: "inProgress" };
        return notify({ method: "item/started", params: { threadId: params.threadId, turnId, item } });
      }
      const steps = /Steps: ([a-z, ]+)\\./.exec(text)?.[1].split(", ");
      if (steps && params.model !== "gpt-5.4") {
        for (const step of steps) {
          if (RETRIES[step]) {
            notify({ method: "error", params: { threadId: params.threadId, turnId, willRetry: true, error: RETRIES[step] } });
            continue;
          }
          if (COUNTED[step]) {
            const total = { totalTokens: COUNTED[step], inputTokens: COUNTED[step], cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 };
            notify({ method: "thread/tokenUsage/updated", params: { threadId: params.threadId, turnId, tokenUsage: { total, last: total, modelContextWindow: 272000 } } });
            continue;
          }
          const item = step === "work"
            ? { type: "commandExecution", id: "command-" + turnId, command: "touch done", status: "completed", exitCode: 0, aggregatedOutput: "" }
            : { type: "agentMessage", id: "partial-" + turnId, text: "Half of the answer.", phase: "commentary" };
          notify({ method: "item/started", params: { threadId: params.threadId, turnId, item } });
          notify({ method: "item/completed", params: { threadId: params.threadId, turnId, item } });
        }
        return;
      }
      setTimeout(() => {
        if (!unsubscribed.has(params.threadId)) finish(params.threadId, turnId);
      }, 50);
      return;
    }`,
  onMessage: `const current = mode();
    logOwn({ method: message.method ?? null, mode: current, threadId: message.params?.threadId });
    if (current === "hung" || (current === "slow" && message.method === "model/list")) continue;`,
});

interface ProtocolLine {
  pid: number;
  start?: boolean;
  method?: string | null;
  mode?: string | null;
  threadId?: string;
  lookedUp?: string;
}

interface Report {
  passed: boolean;
  slowProcess?: { probed: boolean; exited: boolean; answeredAfter: boolean };
  hungProcess?: { exitMessage: string | null; alive: boolean };
  service?: {
    hungPid: number;
    restartedPid: number;
    failedDeliveryError: string | null;
    secondTurnPid: number | null;
    nextTurnPid: number | null;
  };
  slowHistory?: {
    sessions: number;
    read: number;
    mostAtOnce: number;
    processKept: boolean;
    errors: string[];
    readAgain: number;
    hungProcessReplaced: boolean;
  };
  silentTurn?: SilentTurnReport[];
  endedBeforeReply?: { stallChecks: number; errors: number };
  retriedTurns?: RetriedTurnReport[];
  error?: string;
}

interface SilentTurnReport {
  endedBy: "stall limit" | "second stall limit" | "stop";
  statusAt14Minutes: string | undefined;
  status: string | undefined;
  notices: number;
  calls: string[];
  nextStatus: string | undefined;
  lastStatus: string | undefined;
  sameProcess: boolean;
  otherStillWorks: boolean;
}

interface RetriedTurnReport {
  steps: string;
  backup: boolean;
  runningUntilMinute: number[];
  saysRecovered: boolean;
  status: string | undefined;
  notice: (typeof NOTICES)[number]["notice"] | null;
  model: string | null | undefined;
}

const report: Report = { passed: false };
const modes: Record<string, string | number> = {};
const setMode = (key: number | "lookupMs", mode: string | number) => {
  modes[key] = mode;
  writeFileSync(modesPath, JSON.stringify(modes));
};

const MCP_SERVER = mcpServerConfig({ id: "e2e-mcp", name: "e2e", transport: "stdio", command: process.execPath });

function protocol(): ProtocolLine[] {
  return readJsonLines(logPath);
}

const lastStartPid = () => protocol().findLast((line) => line.start)?.pid ?? 0;

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const codexClients: InstanceType<typeof CodexAppServerClient>[] = [];
const agents = new AgentService({
  store,
  mailbox,
  browser,
  requestTimeoutMs: REQUEST_TIMEOUT_MS,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  computerUseMcpServer: () => MCP_SERVER,
  clientFactory: (_provider, cli, _confinement, environment) => {
    const codex = new CodexAppServerClient(cli.executable, REQUEST_TIMEOUT_MS, environment);
    codexClients.push(codex);
    return codex;
  },
});
const client = new CodexAppServerClient(fakeCodex, REQUEST_TIMEOUT_MS);
const STALLED = sourceText("error.agent.turnStalled", { provider: "ChatGPT" });

const CONNECTION_LOST = sourceText("error.provider.serviceUnreachableTryAgain", { provider: "ChatGPT" });

const RECOVERED = sourceText("status.provider.retryRecovered", { provider: "ChatGPT" });
const SWITCHED = sourceText("status.agent.modelSwitchCauseConnectionLost", { provider: "ChatGPT" });
const SWITCHED_AFTER_STALL = sourceText("status.agent.modelSwitchCauseStalled", { provider: "ChatGPT" });
const NOTICES = [
  { notice: "connection", text: CONNECTION_LOST },
  { notice: "switched after stall", text: SWITCHED_AFTER_STALL },
  { notice: "stalled", text: STALLED },
  { notice: "switched", text: SWITCHED },
] as const;
const STAYS = { saysRecovered: false, status: "failed", model: "gpt-5.5" };
const MOVES = { saysRecovered: false, status: "completed", model: "gpt-5.4" };
const RETRIED_TURNS: RetriedTurnReport[] = [
  { steps: "connection", backup: false, runningUntilMinute: [24], notice: "connection", ...STAYS },
  { steps: "work, connection", backup: false, runningUntilMinute: [24], notice: "connection", ...STAYS },
  { steps: "timeout, connection", backup: false, runningUntilMinute: [24], notice: "connection", ...STAYS },
  { steps: "connection, timeout", backup: false, runningUntilMinute: [24, 24], notice: "stalled", ...STAYS },
  { steps: "connection, capacity", backup: false, runningUntilMinute: [24, 24], notice: "stalled", ...STAYS },
  {
    steps: "connection, text",
    backup: false,
    runningUntilMinute: [14],
    notice: "stalled",
    ...STAYS,
    saysRecovered: true,
  },
  {
    steps: "same count, timeout, same count, timeout, same count",
    backup: false,
    runningUntilMinute: [24, 24],
    notice: "stalled",
    ...STAYS,
  },
  {
    steps: "same count, timeout, new count",
    backup: false,
    runningUntilMinute: [14, 14],
    notice: "stalled",
    ...STAYS,
    saysRecovered: true,
  },
  { steps: "timeout", backup: true, runningUntilMinute: [24], notice: "switched after stall", ...MOVES },
  { steps: "work, connection", backup: true, runningUntilMinute: [24], notice: "switched", ...MOVES },
];

async function checkRetriedTurn(steps: string, backup: boolean): Promise<RetriedTurnReport> {
  const { id: agentId } = await runCauseEffect(
    agents.createAgent({
      name: `Retries ${steps}`,
      description: "Checks a turn that only retries.",
      avatarSeed: "codex-retries",
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  await waitFor(`the first turn for ${steps}`, () => {
    const { deliveries } = agents.listQueue(agentId);
    return deliveries.length > 0 && deliveries.every(({ status }) => status === "completed");
  });
  if (backup)
    await runCauseEffect(
      agents.updateAgent({
        agentId,
        backupModels: { automatic: true, order: [{ provider: "codex", model: "gpt-5.4" }] },
      }),
    );
  const codex = codexClients.at(-1);
  if (!codex) throw new Error("Codex has no client.");
  let received = 0;
  let ended = false;
  const noteNotification = ({ method, params }: AppServerNotification) => {
    if (
      ["item/completed", "thread/tokenUsage/updated"].includes(method) ||
      (method === "error" && isRecord(params) && params.willRetry === true)
    )
      received += 1;
    else if (method === "error") ended = true;
  };
  codex.on("notification", noteNotification);
  let saysRecovered = false;
  const noteProgress = (event: AgentEvent) => {
    if (event.type === "turn-progress" && event.agentId === agentId && event.detail === RECOVERED) saysRecovered = true;
  };
  agents.on("event", noteProgress);
  const sent = (await runCauseEffect(agents.sendMessage({ agentId, text: `Steps: ${steps}.` }))).deliveries[0]?.id;
  if (!sent) throw new Error("The message has no delivery.");
  const status = () => mailbox.getDelivery(sent)?.delivery.status;
  const over = () => ["failed", "completed"].includes(status() ?? "");
  const model = () => agents.listAgents().find(({ id }) => id === agentId)?.model;
  const waitsAgain = () => status() === "running" && model() === STAYS.model && received === steps.split(", ").length;
  const runningUntilMinute: number[] = [];
  await waitFor(`the events of ${steps}`, waitsAgain);
  while (!over()) {
    received = 0;
    ended = false;
    const from = Date.now();
    let lastMinute = 0;
    for (let minute = 1; minute <= 30; minute++) {
      await runCauseEffect(codex.checkStalls(from + minute * 60_000));
      if (ended) break;
      lastMinute = minute;
    }
    runningUntilMinute.push(lastMinute);
    await waitFor(`the end or the repeat of ${steps}`, () => over() || waitsAgain());
  }
  codex.off("notification", noteNotification);
  agents.off("event", noteProgress);
  const { messages } = await runCauseEffect(agents.readConversation(agentId));
  const shown = (text: string) => messages.some((message) => message.text.includes(text));
  return {
    steps,
    backup,
    runningUntilMinute,
    saysRecovered,
    status: status(),
    notice: NOTICES.find(({ text }) => shown(text))?.notice ?? null,
    model: model(),
  };
}

const SILENT_TURN_ENDS = [
  {
    endedBy: "stall limit",
    status: "completed",
    notices: 0,
    calls: ["turn/start", "thread/resume", "turn/start", "turn/start"],
    nextStatus: "completed",
  },
  {
    endedBy: "second stall limit",
    status: "failed",
    notices: 1,
    calls: ["turn/start", "thread/resume", "turn/start", "thread/resume", "turn/start"],
    nextStatus: "failed",
  },
  {
    endedBy: "stop",
    status: "interrupted",
    notices: 0,
    calls: ["turn/start", "thread/resume", "turn/start", "turn/start"],
    nextStatus: "completed",
  },
] satisfies Partial<SilentTurnReport>[];

async function checkSilentTurn(endedBy: SilentTurnReport["endedBy"]): Promise<SilentTurnReport> {
  const create = async (name: string) => {
    const created = await runCauseEffect(
      agents.createAgent({
        name,
        description: "Checks a turn with no events.",
        avatarSeed: "codex-silent",
        avatarHue: null,
        initialMessage: "First message.",
      }),
    );
    await waitFor(`the first turn of ${name}`, () => {
      const { deliveries } = agents.listQueue(created.id);
      return deliveries.length > 0 && deliveries.every(({ status }) => status === "completed");
    });
    return created.id;
  };
  const send = async (agentId: string, text: string) => {
    const id = (await runCauseEffect(agents.sendMessage({ agentId, text }))).deliveries[0]?.id;
    if (!id) throw new Error("The message has no delivery.");
    return id;
  };
  const delivery = (id: string) => mailbox.getDelivery(id)?.delivery;
  const other = await create(`Busy ${endedBy}`);
  const silent = await create(`Silent ${endedBy}`);
  const otherId = await send(other, "Keep working.");
  await waitFor("the other turn", () => delivery(otherId)?.status === "running");
  const session = () => store.activeProviderSession(silent)?.externalSessionId;
  const sessionCalls = () =>
    protocol()
      .filter(({ threadId }) => threadId === session())
      .flatMap(({ method }) => (method === "turn/start" || method === "thread/resume" ? [method] : []));
  const callsBefore = sessionCalls().length;
  const silentId = await send(silent, endedBy === "second stall limit" ? "Lose all events." : "Lose the events.");
  const turnId = await waitFor("the silent turn", () => delivery(silentId)?.turnId);
  const nextId = await send(silent, "Next message.");
  const pid = lastStartPid();
  let from = Date.now();
  const pass = async (first: number, last: number) => {
    for (let minute = first; minute <= last; minute++)
      for (const codex of codexClients) await runCauseEffect(codex.checkStalls(from + minute * 60_000));
  };
  await pass(1, 14);
  const statusAt14Minutes = delivery(silentId)?.status;
  if (endedBy === "stop") await runCauseEffect(agents.interrupt(silent, turnId));
  else await pass(15, 16);
  if (endedBy === "second stall limit") {
    await waitFor("the repeated turn", () => {
      const repeated = delivery(silentId);
      return repeated?.status === "running" && repeated.turnId !== null && repeated.turnId !== turnId;
    });
    from = Date.now();
    await pass(1, 16);
  }
  await waitFor("the end of the silent message", () => delivery(silentId)?.status !== "running", 30_000);
  await waitFor(
    "the end of the next message",
    () => ["completed", "failed"].includes(delivery(nextId)?.status ?? ""),
    30_000,
  );
  const lastId = await send(silent, "Last message.");
  await waitFor("the last message", () => delivery(lastId)?.status === "completed", 30_000);
  const chat = await runCauseEffect(agents.readConversation(silent));
  const result = {
    endedBy,
    statusAt14Minutes,
    status: delivery(silentId)?.status,
    notices: chat.messages.filter(({ text }) => text.includes(STALLED)).length,
    calls: sessionCalls().slice(callsBefore),
    nextStatus: delivery(nextId)?.status,
    lastStatus: delivery(lastId)?.status,
    sameProcess: lastStartPid() === pid,
    otherStillWorks: delivery(otherId)?.status === "running",
  };
  const otherTurn = delivery(otherId)?.turnId;
  if (otherTurn) await runCauseEffect(agents.interrupt(other, otherTurn));
  return result;
}

async function checkEndBeforeReply() {
  const ended = new CodexAppServerClient(fakeCodex, REQUEST_TIMEOUT_MS);
  let errors = 0;
  ended.on("notification", ({ method }) => {
    if (method === "error") errors += 1;
  });
  ended.start();
  await runCauseEffect(ended.request("initialize", {}, decodeRecordResponse));
  await runCauseEffect(
    ended.request(
      "turn/start",
      { threadId: "thread-early", input: [{ type: "text", text: "End before the reply." }] },
      decodeRecordResponse,
    ),
  );
  const from = Date.now();
  let stallChecks = 0;
  for (; stallChecks < 20; stallChecks++) await runCauseEffect(ended.checkStalls(from + (stallChecks + 1) * 60_000));
  await runCauseEffect(ended.stop());
  return { stallChecks, errors };
}

try {
  let exitMessage: string | null = null;
  client.on("exit", (error) => {
    exitMessage = error.message;
  });
  client.start();
  await runCauseEffect(client.request("initialize", {}, decodeRecordResponse));
  const clientPid = lastStartPid();
  setMode(clientPid, "slow");
  const listed = await Effect.runPromise(Effect.result(client.request("model/list", {}, decodeRecordResponse)));
  const probed = await waitFor("the probe", () => {
    const lines = protocol().filter((line) => line.pid === clientPid);
    const list = lines.findIndex((line) => line.method === "model/list");
    return list >= 0 && lines.slice(list + 1).some((line) => line.method === "config/read");
  });
  const after = await Effect.runPromise(Effect.result(client.request("account/read", {}, decodeRecordResponse)));
  report.slowProcess = {
    probed: probed && Result.isFailure(listed),
    exited: exitMessage !== null || !client.running,
    answeredAfter: Result.isSuccess(after),
  };

  setMode(clientPid, "hung");
  await Effect.runPromise(Effect.result(client.request("account/read", {}, decodeRecordResponse)));
  await waitFor("the hung process to be ended", () => exitMessage !== null);
  await waitFor("the hung process to exit", () => !isProcessAlive(clientPid), 5_000).catch(() => false);
  report.hungProcess = { exitMessage, alive: isProcessAlive(clientPid) };

  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Codex hang",
      description: "Checks the recovery from a hung Codex app-server.",
      avatarSeed: "codex-hang",
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  const idle = () =>
    !agents
      .listQueue(agent.id)
      .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
  await waitFor("the first turn to end", () => protocol().some((line) => line.method === "turn/start") && idle());
  const hungPid = lastStartPid();
  setMode(hungPid, "hung");

  await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Second message." }));
  const restarted = await waitFor("Codex to start again", () =>
    protocol().find((line) => line.start && line.pid !== hungPid && line.pid !== clientPid),
  );
  await waitFor("the second message to settle", idle, 40_000);
  await waitFor("the provider to be ready again", () => agents.getStatus().phase === "ready");
  const failed = agents
    .listQueue(agent.id)
    .deliveries.find((delivery) => delivery.status === "failed" && delivery.error !== null);
  const secondTurn = protocol().find((line) => line.pid === restarted.pid && line.method === "turn/start");

  await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Third message." }));
  const turn = await waitFor(
    "a turn on the new process",
    () => protocol().filter((line) => line.pid === restarted.pid && line.method === "turn/start")[1],
  );
  await waitFor("the third turn to end", idle);
  report.service = {
    hungPid,
    restartedPid: restarted.pid,
    failedDeliveryError: failed?.error ?? null,
    secondTurnPid: secondTurn?.pid ?? null,
    nextTurnPid: turn.pid,
  };

  for (const name of ["Second", "Third"]) {
    const other = await runCauseEffect(
      agents.createAgent({
        name,
        description: "Has a saved session that Codex must look up.",
        avatarSeed: `codex-${name.toLowerCase()}`,
        avatarHue: null,
        initialMessage: "First message.",
      }),
    );
    await waitFor(`the first turn of ${name} to end`, () => {
      const { deliveries } = agents.listQueue(other.id);
      return deliveries.length > 0 && deliveries.every(({ status }) => status === "completed");
    });
  }
  const errors: string[] = [];
  agents.on("event", (event) => {
    if (event.type === "error" && event.code === "provider_history_backfill_pending") errors.push(event.message);
  });
  const reads = (pid: number) =>
    protocol().filter((line) => line.pid === pid && (line.method === "thread/turns/list" || line.lookedUp));
  const restart = async (pid: number) => {
    process.kill(pid, "SIGKILL");
    const next = await waitFor("a replacement process", () => lastStartPid() !== pid && lastStartPid());
    await waitFor("the replacement to be ready", () => agents.getStatus().phase === "ready");
    return next;
  };
  setMode("lookupMs", REQUEST_TIMEOUT_MS * 2.5);
  const slowPid = await restart(restarted.pid);
  const sessions = agents.listAgents().length;
  await waitFor("each slow history read", () => reads(slowPid).filter((line) => line.lookedUp).length >= sessions);
  let open = 0;
  let mostAtOnce = 0;
  for (const line of reads(slowPid)) {
    open += line.lookedUp ? -1 : 1;
    mostAtOnce = Math.max(mostAtOnce, open);
  }
  const processKept = lastStartPid() === slowPid && isProcessAlive(slowPid);
  const read = new Set(reads(slowPid).map((line) => line.lookedUp ?? line.threadId)).size;

  await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Fourth message." }));
  await waitFor("a turn after the slow reads", () =>
    protocol().some((line) => line.pid === slowPid && line.method === "turn/start"),
  );
  await waitFor("the fourth turn to end", idle);
  const againPid = await restart(slowPid);
  await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Fifth message." }));
  await waitFor("a turn on the next process", () =>
    protocol().some((line) => line.pid === againPid && line.method === "turn/start"),
  );
  await waitFor("the fifth turn to end", idle);

  const hungRead = new CodexAppServerClient(fakeCodex, REQUEST_TIMEOUT_MS);
  let hungReadExit: string | null = null;
  hungRead.on("exit", (error) => {
    hungReadExit = error.message;
  });
  hungRead.start();
  await runCauseEffect(hungRead.request("initialize", {}, decodeRecordResponse));
  setMode(lastStartPid(), "hung");
  const hungResult = await Effect.runPromise(
    Effect.result(
      hungRead.readHistory({ threadId: "thread-hung", items: "full", background: true }, () => Effect.succeed(true)),
    ),
  );
  report.slowHistory = {
    sessions,
    read,
    mostAtOnce,
    processKept,
    errors,
    readAgain: reads(againPid).length,
    hungProcessReplaced:
      Result.isFailure(hungResult) && hungReadExit === sourceText("error.provider.codexUnresponsive"),
  };

  report.silentTurn = [];
  for (const { endedBy } of SILENT_TURN_ENDS) report.silentTurn.push(await checkSilentTurn(endedBy));
  report.endedBeforeReply = await checkEndBeforeReply();
  report.retriedTurns = [];
  for (const { steps, backup } of RETRIED_TURNS) report.retriedTurns.push(await checkRetriedTurn(steps, backup));

  report.passed =
    isDeepStrictEqual(
      report.silentTurn,
      SILENT_TURN_ENDS.map(({ endedBy, status, notices, calls, nextStatus }) => ({
        endedBy,
        statusAt14Minutes: "running",
        status,
        notices,
        calls,
        nextStatus,
        lastStatus: "completed",
        sameProcess: true,
        otherStillWorks: true,
      })),
    ) &&
    report.endedBeforeReply.errors === 0 &&
    isDeepStrictEqual(report.retriedTurns, RETRIED_TURNS) &&
    report.slowHistory.sessions === 3 &&
    report.slowHistory.read === 3 &&
    report.slowHistory.mostAtOnce === 1 &&
    report.slowHistory.processKept &&
    report.slowHistory.errors.length === 0 &&
    report.slowHistory.readAgain === 0 &&
    report.slowHistory.hungProcessReplaced &&
    report.slowProcess.probed &&
    !report.slowProcess.exited &&
    report.slowProcess.answeredAfter &&
    report.hungProcess.exitMessage === sourceText("error.provider.codexUnresponsive") &&
    !report.hungProcess.alive &&
    report.service.failedDeliveryError === null &&
    report.service.secondTurnPid === restarted.pid &&
    report.service.nextTurnPid === restarted.pid;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await runCauseEffect(client.stop()).catch(() => {});
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
