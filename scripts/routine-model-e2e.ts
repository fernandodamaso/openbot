import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  type AgentBackupModelChoice,
  type AgentEvent,
  type RoutineModelChoice,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import type { AgentClient, AgentProvider } from "../src/backend/agent-client";
import type { ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import type { AgentClientEvents } from "./provider-fakes/agent-stand-in";
import { idleAgentBrowser } from "./provider-fakes/host";
import { waitFor as waitWithLimit } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/routine-model-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-routine-model-"));
const userData = join(root, "user-data");
const home = join(root, "home");
process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
process.env.OPENBOT_CODEX_PATH = join(root, "codex");
process.env.OPENBOT_CLAUDE_PATH = join(root, "claude");
process.env.OPENBOT_PI_PATH = join(root, "pi");
process.env.OPENBOT_MUSE_PATH = join(root, "muse");
process.env.PI_CODING_AGENT_DIR = join(home, ".pi");
mkdirSync(home, { recursive: true });
await writeFile(process.env.OPENBOT_CODEX_PATH, "#!/bin/sh\necho 'codex-cli 0.178.0'\n", { mode: 0o755 });
await writeFile(process.env.OPENBOT_CLAUDE_PATH, "#!/bin/sh\necho '2.1.326 (Claude Code)'\n", { mode: 0o755 });
await writeFile(process.env.OPENBOT_PI_PATH, "#!/bin/sh\necho '1.12.0'\n", { mode: 0o755 });
await writeFile(process.env.OPENBOT_MUSE_PATH, "#!/bin/sh\necho 'muse 1.0.0'\n", { mode: 0o755 });

const WAIT_LIMIT_MS = 6_000;
const LONG_TIMER_MS = 60_000;
const FINISH_CHECK_MARKER = "OpenBot finish check";
const CHECKED_WORK = "CHAT-CHECKED";
const longTimers = new Set<() => void>();
const realSetTimeout = globalThis.setTimeout;
Object.defineProperty(globalThis, "setTimeout", {
  configurable: true,
  writable: true,
  value: (handler: (...args: unknown[]) => void, delay = 0, ...args: unknown[]) => {
    if (delay >= LONG_TIMER_MS) longTimers.add(() => handler(...args));
    return realSetTimeout(handler, delay, ...args);
  },
});

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { THREAD_TITLE_MARKER } = await import("../src/backend/agent/thread-title");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { NO_PROVIDER_CREDENTIALS } = await import("../src/backend/provider-drivers");

const BIG = "gpt-6.3-astra";
const MIDDLE = "gpt-5.6-sol";
const SMALL = "gpt-6-luna";
const OPUS = "claude-opus-5-5";
const NEWER_OPUS = "claude-opus-6";
const SPARK = "muse-spark";
const ENDPOINT = "lab/local-model";
const MODELS: Partial<Record<AgentProvider, string[]>> = {
  codex: [BIG, MIDDLE, SMALL],
  claude: [OPUS],
  pi: [ENDPOINT],
  muse: [SPARK],
};
const EFFORTS = {
  defaultReasoningEffort: "medium",
  supportedReasoningEfforts: ["low", "medium", "high"].map((reasoningEffort) => ({ reasoningEffort })),
};

interface Turn {
  client: StandIn;
  provider: AgentProvider;
  model: string;
  effort: string;
  threadId: string;
  turnId: string;
  text: string;
  ended: string | null;
  finish(status: "completed" | "failed" | "interrupted", message?: string): void;
}

const turns: Turn[] = [];
const toolAnswers = new Map<string, string>();
const limited = new Set<string>();
const signedOut = new Set<AgentProvider>();
let holdText: string | null = null;
let limitTimers: Array<() => void> = [];
let sequence = 0;

class StandIn extends EventEmitter<AgentClientEvents> implements AgentClient {
  readonly contextCompaction = "events";
  readonly turnContext = true;
  running = false;

  constructor(readonly provider: AgentProvider) {
    super();
  }

  start(): void {
    this.running = true;
  }

  stop() {
    return Effect.sync(() => {
      this.running = false;
    });
  }

  crash(): void {
    this.running = false;
    this.emit("exit", new Error(`${this.provider} stopped.`));
  }

  runsTurn = (threadId: string, turnId: string) =>
    turns.some((turn) => turn.threadId === threadId && turn.turnId === turnId && turn.ended === null);

  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>) {
    return providerSync(() => decoder(this.#answer(method, isDynamicRecord(params) ? params : {})));
  }

  notify(): void {}
  respond(id: string | number, result: unknown): void {
    toolAnswers.set(String(id), JSON.stringify(result));
  }
  respondError(id: string | number, error: unknown): void {
    toolAnswers.set(String(id), JSON.stringify(error));
  }

  #answer(method: string, params: DynamicRecord): unknown {
    switch (method) {
      case "account/read":
        if (signedOut.has(this.provider)) return { account: null, requiresOpenaiAuth: true };
        return { account: { type: this.provider === "codex" ? "chatgpt" : "claude", email: "person@example.com" } };
      case "account/rateLimits/read":
        return { rateLimits: null, rateLimitsByLimitId: null };
      case "model/list":
        return { data: (MODELS[this.provider] ?? []).map((model) => ({ model, displayName: model, ...EFFORTS })) };
      case "config/read":
        return { config: { mcp_servers: {} }, layers: [] };
      case "thread/start":
        return { thread: { id: `${this.provider}-session-${++sequence}` } };
      case "thread/resume":
        return { thread: { id: params.threadId } };
      case "turn/start":
        return this.#startTurn(params);
      case "turn/interrupt": {
        const turn = turns.find((candidate) => candidate.turnId === params.turnId);
        queueMicrotask(() => turn?.finish("interrupted"));
        return {};
      }
      default:
        return {};
    }
  }

  #startTurn(params: DynamicRecord) {
    const threadId = String(params.threadId);
    const turnId = `${this.provider}-turn-${++sequence}`;
    const text = JSON.stringify(params.input);
    const send = (method: string, body: DynamicRecord) =>
      this.emit("notification", { method, params: { threadId, ...body } });
    const turn: Turn = {
      client: this,
      provider: this.provider,
      model: String(params.model),
      effort: String(params.effort),
      threadId,
      turnId,
      text,
      ended: null,
      finish: (status, message) => {
        if (turn.ended) return;
        turn.ended = status;
        if (status === "completed") {
          if (text.includes(CHECKED_WORK) && !isSideRequest(text)) {
            const command = { type: "commandExecution", id: `command-${turnId}`, command: "ls", status: "completed" };
            send("item/started", { turnId, item: { ...command, status: "inProgress" } });
            send("item/completed", { turnId, item: { ...command, exitCode: 0, aggregatedOutput: "notes.txt" } });
            send("turn/plan/updated", { turnId, plan: [{ step: "Write the summary", status: "pending" }] });
          }
          const answer = text.includes(FINISH_CHECK_MARKER)
            ? '{"verdict":"done","otherSubject":false}'
            : `Done on ${turn.model}.`;
          const item = { type: "agentMessage", id: `message-${turnId}`, text: answer };
          send("item/completed", { turnId, item: { ...item, phase: "final_answer" } });
        }
        const error = message ? { message, codexErrorInfo: "usageLimitExceeded", additionalDetails: null } : null;
        if (error) send("error", { turnId, error, willRetry: false });
        send("turn/completed", { turn: { id: turnId, status, ...(error ? { error } : {}) } });
      },
    };
    turns.push(turn);
    setTimeout(() => {
      send("turn/started", { turn: { id: turnId } });
      if (holdText !== null && currentMark(text) === holdText) return;
      if (limited.has(turn.model)) turn.finish("failed", "You've hit your usage limit. Try again later.");
      else turn.finish("completed");
    }, 1);
    return { turn: { id: turnId, status: "inProgress", items: [] } };
  }
}

const waitFor = <T>(label: string, read: () => T | null | undefined | false) =>
  waitWithLimit(label, read, WAIT_LIMIT_MS, 10);

const clients = new Map<AgentProvider, StandIn>();
const everyClient: StandIn[] = [];
const events: AgentEvent[] = [];

const LAB = {
  id: "lab",
  name: "Lab",
  baseUrl: "http://127.0.0.1:9/v1",
  apiKey: "lab-key",
  headers: [],
  models: [{ id: "local-model", name: "Local model", contextWindow: 262_144 }],
  harness: "pi" as const,
};

async function startService(finishCheck = false, claudeModel = OPUS) {
  const providers: AgentProvider[] = ["codex", "claude", ...(finishCheck ? (["pi", "muse"] as const) : [])];
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, database);
  const service = new AgentService({
    store,
    mailbox,
    browser: idleAgentBrowser,
    preferredProvider: "codex",
    finishCheck,
    offProviders: AGENT_PROVIDERS.filter((provider) => !providers.includes(provider)),
    ...(finishCheck ? { credentials: { ...NO_PROVIDER_CREDENTIALS, customProviders: () => [LAB] } } : {}),
    clientFactory: (provider) => {
      const client = new StandIn(provider);
      clients.set(provider, client);
      everyClient.push(client);
      return client;
    },
  });
  service.on("event", (event) => events.push(event));
  await runCauseEffect(service.initialize());
  await waitFor("the models of both providers", () =>
    [BIG, claudeModel].every((id) => service.listModels().some((model) => model.id === id)),
  );
  return { database, store, service };
}

interface Check {
  name: string;
  passed: boolean;
  detail?: unknown;
}

const report: { passed: boolean; checks: Check[]; error?: string } = { passed: false, checks: [] };
let { database, store, service } = await startService();
const agentId = (
  await runCauseEffect(
    service.createAgentProfile({ name: "Chief", description: "Runs routines.", avatarSeed: "chief", avatarHue: null }),
  )
).id;
await runCauseEffect(
  service.updateAgent({ agentId, provider: "codex", model: BIG, reasoningEffort: "high", access: "full" }),
);
const agent = () => {
  const found = store.list().find((candidate) => candidate.id === agentId);
  assert.ok(found, "The agent exists.");
  return found;
};

function createRoutine(name: string) {
  return service.createRoutine({
    agentId,
    name,
    instruction: `${name}: check for changes.`,
    active: true,
    timezone: "UTC",
    schedule: { kind: "daily", time: "03:00" },
  }).id;
}

const setModel = (routineId: string, model: RoutineModelChoice | null) =>
  service.setRoutineModel({ agentId, routineId, model });
const runOf = (routineId: string, runId: string) =>
  service.listRoutineRuns({ agentId, routineId, limit: 20 }).find((run) => run.id === runId);
const turnsSince = (from: number, name: string) => turns.slice(from).filter((turn) => currentMark(turn.text) === name);

function isSideRequest(text: string): boolean {
  return text.includes(THREAD_TITLE_MARKER) || text.includes(FINISH_CHECK_MARKER);
}

function currentMark(text: string): string | undefined {
  if (isSideRequest(text)) return undefined;
  return text.match(/FOLLOW|PINNED|OLDCHAT|CHAT-[A-Z-]+/g)?.at(-1);
}

async function start(routineId: string) {
  return (await runCauseEffect(service.testRoutine({ agentId, routineId }))).id;
}

async function startScheduled(routineId: string) {
  database.connection
    .prepare("UPDATE projection_routine_triggers SET next_run_at = ? WHERE routine_id = ?")
    .run(new Date(Date.now() - 1_000).toISOString(), routineId);
  service.armRoutines();
  return waitFor("the scheduled run in the queue", () => {
    const runs = service.listRoutineRuns({ agentId, routineId, limit: 20 });
    return runs.find((run) => run.kind === "scheduled" && run.status === "queued" && run.deliveryId)?.id;
  });
}

function moveSlotToYesterday(runId: string) {
  database.connection
    .prepare("UPDATE projection_routine_runs SET scheduled_for = ? WHERE run_id = ?")
    .run(new Date(Date.now() - 26 * 60 * 60_000).toISOString(), runId);
}

async function run(routineId: string, name: string) {
  const from = turns.length;
  const runId = await start(routineId);
  const ended = await waitFor(`the end of ${name}`, () => {
    const status = runOf(routineId, runId)?.status;
    return status && !["queued", "running"].includes(status) ? status : null;
  });
  assert.equal(ended, "succeeded", `${name} succeeded: ${JSON.stringify(runOf(routineId, runId)?.error)}`);
  return turnsSince(from, name).map(({ provider, model, effort }) => `${provider} ${model} ${effort}`);
}

async function chat(text: string) {
  const from = turns.length;
  await runCauseEffect(service.sendMessage({ agentId, text, attachmentDraftIds: [] }));
  return waitFor(`the chat turn of ${text}`, () => turnsSince(from, text)[0]);
}

const taskOf = (taskId: string) => service.listTasks(agentId).tasks.find((task) => task.id === taskId);
const ran = ({ provider, model, effort }: Turn) => `${provider} ${model} ${effort}`;

function recordedModel(text: string) {
  const turn = turns.findLast((candidate) => currentMark(candidate.text) === text);
  const session = database.connection
    .prepare("SELECT provider, model, effort FROM projection_provider_sessions WHERE external_session_id = ?")
    .get(turn?.threadId ?? "");
  return session ? `${session.provider} ${session.model} ${session.effort}` : null;
}

async function startThread(text: string, model?: AgentBackupModelChoice) {
  const from = turns.length;
  const { id: taskId } = await runCauseEffect(service.startTask({ agentId, text, ...(model ? { model } : {}) }));
  const turn = await waitFor(`the first turn of ${text}`, () => turnsSince(from, text)[0]);
  return { taskId, ran: ran(turn) };
}

async function inThread(taskId: string, text: string) {
  await waitFor("the idle thread", () => !taskOf(taskId)?.activeTurnId);
  const from = turns.length;
  await runCauseEffect(service.sendMessage({ agentId, taskId, text, attachmentDraftIds: [] }));
  await waitFor(`the end of ${text}`, () => {
    const sent = turnsSince(from, text);
    return sent.at(-1)?.ended === "completed";
  });
  return turnsSince(from, text).map(ran);
}

async function callTool(turn: Turn, tool: string, args: DynamicRecord): Promise<string> {
  const id = `tool-${++sequence}`;
  turn.client.emit("request", {
    id,
    method: "item/tool/call",
    params: {
      threadId: turn.threadId,
      turnId: turn.turnId,
      callId: id,
      namespace: "openbot",
      tool,
      arguments: args,
    },
  });
  return waitFor(`the answer of ${tool}`, () => toolAnswers.get(id));
}

async function check(name: string, body: () => Promise<unknown>) {
  const startedAt = performance.now();
  try {
    const detail = await body();
    report.checks.push({ name, passed: true, detail });
    process.stdout.write(`ok   ${name} (${Math.round(performance.now() - startedAt)} ms)\n`);
  } catch (error) {
    report.checks.push({ name, passed: false, detail: String(error) });
    process.stdout.write(`FAIL ${name}\n${error instanceof Error ? error.stack : String(error)}\n`);
    throw error;
  }
}

try {
  const follow = createRoutine("FOLLOW");
  const pinned = createRoutine("PINNED");

  await check("a routine with no model follows each change of the agent's model", async () => {
    assert.deepEqual(await run(follow, "FOLLOW"), [`codex ${BIG} high`]);
    await runCauseEffect(service.updateAgent({ agentId, model: MIDDLE, reasoningEffort: "medium" }));
    assert.deepEqual(await run(follow, "FOLLOW"), [`codex ${MIDDLE} medium`]);
    assert.equal(recordedModel("FOLLOW"), `codex ${MIDDLE} medium`);
    assert.deepEqual(service.listRoutineModels({ agentId }), []);
  });

  await check("a routine with its own model keeps it when the agent's model changes", async () => {
    setModel(pinned, { provider: "codex", model: SMALL, reasoningEffort: "low" });
    assert.deepEqual(await run(pinned, "PINNED"), [`codex ${SMALL} low`]);
    assert.equal(agent().model, MIDDLE, "The run does not change the agent's model.");
    await runCauseEffect(service.updateAgent({ agentId, model: BIG, reasoningEffort: "high" }));
    assert.deepEqual(await run(pinned, "PINNED"), [`codex ${SMALL} low`]);
    assert.deepEqual(await run(follow, "FOLLOW"), [`codex ${BIG} high`]);
    assert.equal((await chat("CHAT-ONE")).model, BIG);
    const counted = database.connection
      .prepare("SELECT DISTINCT model FROM agent_usage_activity WHERE model = ?")
      .all(SMALL);
    assert.equal(counted.length, 1, "The usage of the routine's messages names its own model.");
    for (const { provider, model, turnId } of turns.filter((turn) => turn.ended === "completed")) {
      const row = database.connection
        .prepare("SELECT provider, model FROM agent_usage_activity WHERE kind = 'turn' AND turn_id = ?")
        .get(turnId);
      assert.deepEqual({ ...row }, { provider, model }, "The usage of a turn names the model that ran.");
    }
  });

  await check("a routine without its own model again follows the agent", async () => {
    setModel(pinned, null);
    assert.deepEqual(await run(pinned, "PINNED"), [`codex ${BIG} high`]);
  });

  await check("a routine on another provider runs beside the agent's chat, and stops there", async () => {
    setModel(pinned, { provider: "claude", model: OPUS, reasoningEffort: "medium" });
    assert.deepEqual(await run(pinned, "PINNED"), [`claude ${OPUS} medium`]);
    holdText = "PINNED";
    const from = turns.length;
    const runId = await start(pinned);
    const held = await waitFor("the held run", () => turnsSince(from, "PINNED")[0]);
    const beside = await chat("CHAT-BESIDE");
    await waitFor("the chat answer", () => beside.ended === "completed");
    assert.deepEqual([beside.provider, beside.model, held.ended], ["codex", BIG, null]);
    await waitFor("the running run", () => runOf(pinned, runId)?.status === "running");
    await runCauseEffect(service.stopRoutineRun({ agentId, routineId: pinned, runId }));
    await waitFor("the stop of the run", () => held.ended === "interrupted");
    holdText = null;
    assert.equal(agent().provider, "codex");
  });

  await check("a run stops on the model it started with, also when a person changes the model during it", async () => {
    for (const [before, after, provider] of [
      [null, { provider: "claude", model: OPUS, reasoningEffort: "medium" }, "codex"],
      [{ provider: "claude", model: OPUS, reasoningEffort: "medium" }, null, "claude"],
    ] as const) {
      setModel(pinned, before);
      holdText = "PINNED";
      const from = turns.length;
      const runId = await start(pinned);
      const held = await waitFor("the held run", () => turnsSince(from, "PINNED")[0]);
      await waitFor("the running run", () => runOf(pinned, runId)?.status === "running");
      setModel(pinned, after);
      await runCauseEffect(service.stopRoutineRun({ agentId, routineId: pinned, runId }));
      await waitFor("the stop of the run", () => held.ended === "interrupted");
      assert.equal(held.provider, provider);
      holdText = null;
    }
    setModel(pinned, { provider: "claude", model: OPUS, reasoningEffort: "medium" });
  });

  await check("a change of the agent's provider keeps the session of a routine with its own model", async () => {
    const sessionOf = () => turns.filter((turn) => currentMark(turn.text) === "PINNED").at(-1)?.threadId;
    await run(pinned, "PINNED");
    const before = sessionOf();
    await runCauseEffect(service.updateAgent({ agentId, provider: "claude", model: OPUS, reasoningEffort: "high" }));
    await runCauseEffect(service.updateAgent({ agentId, provider: "codex", model: BIG, reasoningEffort: "high" }));
    await run(pinned, "PINNED");
    assert.equal(sessionOf(), before);
  });

  await check("a routine that an older client keeps in the main chat runs on its own model", async () => {
    const old = service.createRoutine(
      {
        agentId,
        name: "OLDCHAT",
        instruction: "OLDCHAT: check for changes.",
        active: true,
        timezone: "UTC",
        schedule: { kind: "daily", time: "04:00" },
        runIn: "chat",
      },
      { legacyChat: true },
    ).id;
    assert.ok(service.mainChatRoutineIds(agentId).has(old));
    setModel(old, { provider: "codex", model: SMALL, reasoningEffort: "low" });
    assert.deepEqual(await run(old, "OLDCHAT"), [`codex ${SMALL} low`]);
    await runCauseEffect(service.deleteRoutine({ agentId, routineId: old }));
  });

  await check(
    "a provider switch applies while a main-chat routine waits for a provider that cannot start",
    async () => {
      const codexPath = process.env.OPENBOT_CODEX_PATH ?? "";
      const codexIs = (state: string) =>
        waitFor(`codex to be ${state}`, () =>
          service.getStatus().providers?.some((row) => row.id === "codex" && row.state === state),
        );
      const waiting = service.createRoutine(
        {
          agentId,
          name: "WAITING",
          instruction: "CHAT-WAITS: check for changes.",
          active: true,
          timezone: "UTC",
          schedule: { kind: "daily", time: "05:00" },
          runIn: "chat",
        },
        { legacyChat: true },
      ).id;
      await rename(codexPath, `${codexPath}-away`);
      clients.get("codex")?.crash();
      await runCauseEffect(service.refreshProvider("codex"));
      await codexIs("error");
      const from = turns.length;
      const runId = await start(waiting);
      await waitFor("the wait for the provider", () => {
        const deliveryId = runOf(waiting, runId)?.deliveryId;
        return deliveryId && service.deliveryStartWait(deliveryId)?.retryAt;
      });
      await runCauseEffect(
        service.updateAgent({ agentId, provider: "claude", model: OPUS, reasoningEffort: "medium" }),
      );
      await waitFor("the switch", () => agent().provider === "claude");
      const settings = await runCauseEffect(service.readAgentSessionSettings(agentId));
      assert.equal(settings.providerIdentity, "claude", "The settings read uses the new provider.");
      await waitFor("the end of the run", () => runOf(waiting, runId)?.status === "succeeded");
      assert.deepEqual(turnsSince(from, "CHAT-WAITS").map(ran), [`claude ${OPUS} medium`]);
      assert.deepEqual([agent().provider, agent().pendingRuntime], ["claude", undefined]);
      await rename(`${codexPath}-away`, codexPath);
      await runCauseEffect(service.refreshProvider("codex"));
      await codexIs("available");
      await runCauseEffect(service.updateAgent({ agentId, provider: "codex", model: BIG, reasoningEffort: "high" }));
      await runCauseEffect(service.deleteRoutine({ agentId, routineId: waiting }));
    },
  );

  await check("a provider exit ends only the runs of that provider", async () => {
    holdText = "PINNED";
    const from = turns.length;
    const runId = await start(pinned);
    const held = await waitFor("the held run", () => turnsSince(from, "PINNED")[0]);
    await waitFor("the running run", () => runOf(pinned, runId)?.status === "running");
    clients.get("codex")?.crash();
    await new Promise((done) => setTimeout(done, 200));
    assert.equal(runOf(pinned, runId)?.status, "running", "The Codex exit leaves the Claude run.");
    held.finish("completed");
    await waitFor("the end of the run", () => runOf(pinned, runId)?.status === "succeeded");
    const second = await start(pinned);
    await waitFor("the second held run", () => runOf(pinned, second)?.status === "running");
    holdText = null;
    clients.get("claude")?.crash();
    await waitFor("the end of the run of the stopped provider", () => {
      const status = runOf(pinned, second)?.status;
      return status !== "running" && status !== "queued";
    });
    await waitFor("the restarted Codex", () =>
      service.getStatus().providers?.some(({ id, state }) => id === "codex" && state === "available"),
    );
    return runOf(pinned, second)?.status;
  });

  await check("a limit on the routine's model moves only that run to a backup model", async () => {
    setModel(pinned, { provider: "codex", model: SMALL, reasoningEffort: "low" });
    await runCauseEffect(
      service.updateAgent({
        agentId,
        backupModels: { automatic: true, order: [{ provider: "claude", model: OPUS, reasoningEffort: "medium" }] },
      }),
    );
    limited.add(SMALL);
    longTimers.clear();
    assert.deepEqual(await run(pinned, "PINNED"), [`codex ${SMALL} low`, `claude ${OPUS} medium`]);
    limitTimers = [...longTimers];
    assert.deepEqual([agent().provider, agent().model], ["codex", BIG], "The agent stays on its own model.");
    const backupRun = service.listRoutineRuns({ agentId, routineId: pinned, limit: 1 })[0];
    const counted = database.connection
      .prepare("SELECT provider, model FROM agent_usage_activity WHERE activity_id = ?")
      .get(`message:${backupRun?.deliveryId}`);
    assert.equal(counted?.model, OPUS, "The usage names the backup model that ran.");
    assert.equal((await chat("CHAT-AFTER-LIMIT")).model, BIG, "The chat does not wait for the routine's limit.");
    assert.deepEqual(await run(pinned, "PINNED"), [`claude ${OPUS} medium`], "The next run starts on the backup.");
  });

  await check("with no backup model, the run waits at the limit and the chat continues", async () => {
    await runCauseEffect(service.updateAgent({ agentId, backupModels: null }));
    const from = turns.length;
    const runId = await start(pinned);
    assert.equal((await chat("CHAT-WHILE-WAITING")).model, BIG);
    assert.equal(runOf(pinned, runId)?.status, "queued");
    assert.deepEqual(turnsSince(from, "PINNED"), []);
    await waitFor("no work that holds a restart", () => {
      const work = service.workBeforeRestart();
      return !work.includes("queued-delivery") && !work.includes("routine-run");
    });
    setModel(pinned, { provider: "codex", model: MIDDLE, reasoningEffort: "low" });
    await waitFor("the run on the new model", () => runOf(pinned, runId)?.status === "succeeded");
    assert.deepEqual(
      turnsSince(from, "PINNED").map((turn) => turn.model),
      [MIDDLE],
    );
  });

  await check(
    "a scheduled run that waits at the limit of its model starts when the limit ends, also one day later",
    async () => {
      setModel(pinned, { provider: "codex", model: SMALL, reasoningEffort: "low" });
      const from = turns.length;
      const runId = await startScheduled(pinned);
      await chat("CHAT-AT-LIMIT");
      assert.equal(runOf(pinned, runId)?.status, "queued");
      moveSlotToYesterday(runId);
      limited.delete(SMALL);
      for (const wake of limitTimers) wake();
      await waitFor("the run after the limit", () => runOf(pinned, runId)?.status === "succeeded");
      assert.deepEqual(
        turnsSince(from, "PINNED").map((turn) => turn.model),
        [SMALL],
      );
      setModel(pinned, { provider: "codex", model: MIDDLE, reasoningEffort: "low" });
      const notices = events.filter((event) => event.type === "usage-limit-reached");
      assert.deepEqual(notices, [], "The agent's chat shows no limit of a model that only a routine uses.");
    },
  );

  await check("a scheduled run that never started keeps its wait for the limit after a restart", async () => {
    limited.add(SMALL);
    setModel(pinned, { provider: "codex", model: SMALL, reasoningEffort: "low" });
    const first = await start(pinned);
    await waitFor("the run that reaches the limit", () => runOf(pinned, first)?.status === "queued");
    await waitFor("the end of its turn", () => turns.at(-1)?.ended === "failed");
    const late = createRoutine("OLDCHAT");
    setModel(late, { provider: "codex", model: SMALL, reasoningEffort: "low" });
    const from = turns.length;
    const runId = await startScheduled(late);
    await chat("CHAT-AT-LIMIT");
    assert.deepEqual(turnsSince(from, "OLDCHAT"), [], "The run waits with no turn.");
    moveSlotToYesterday(runId);
    await runCauseEffect(service.stop());
    database.close();
    longTimers.clear();
    ({ database, store, service } = await startService());
    await waitFor("the turn that reaches the limit again", () => turnsSince(from, "OLDCHAT")[0]?.ended === "failed");
    await waitFor("the wait at the limit", () => runOf(late, runId)?.status === "queued");
    limited.delete(SMALL);
    for (const wake of [...longTimers]) wake();
    await waitFor("the run after the limit", () => runOf(late, runId)?.status === "succeeded");
    await waitFor("the first run after the limit", () => runOf(pinned, first)?.status === "succeeded");
    await runCauseEffect(service.deleteRoutine({ agentId, routineId: late }));
    setModel(pinned, { provider: "codex", model: MIDDLE, reasoningEffort: "low" });
  });

  await check("a sign-out moves only the runs on that provider to a backup model", async () => {
    const waits = (provider: AgentProvider) =>
      waitFor(`${provider} to need a sign-in`, () =>
        service.getStatus().providers?.some((row) => row.id === provider && row.state === "sign-in-required"),
      );
    setModel(pinned, { provider: "claude", model: OPUS, reasoningEffort: "medium" });
    await runCauseEffect(
      service.updateAgent({
        agentId,
        backupModels: { automatic: true, order: [{ provider: "codex", model: MIDDLE, reasoningEffort: "medium" }] },
      }),
    );
    signedOut.add("claude");
    clients.get("claude")?.crash();
    await waits("claude");
    assert.deepEqual(await run(pinned, "PINNED"), [`codex ${MIDDLE} medium`]);
    assert.equal(agent().model, BIG, "The agent stays on its own model.");
    signedOut.delete("claude");
    await runCauseEffect(service.refreshProvider("claude"));
    await waitFor("Claude to be ready", () =>
      service.getStatus().providers?.some((row) => row.id === "claude" && row.state === "available"),
    );
    assert.deepEqual(await run(pinned, "PINNED"), [`claude ${OPUS} medium`]);
    await runCauseEffect(service.updateAgent({ agentId, backupModels: null }));
    setModel(pinned, { provider: "codex", model: MIDDLE, reasoningEffort: "low" });
  });

  await check("a model that no provider offers, and another agent's routine, are refused", async () => {
    assert.throws(
      () => setModel(pinned, { provider: "codex", model: "gpt-none" }),
      new RegExp(sourceText("error.agent.modelUnavailable").slice(0, 20)),
    );
    assert.throws(() => service.setRoutineModel({ agentId, routineId: "routine-of-nobody", model: null }));
    assert.equal(service.listRoutineModels({ agentId })[0]?.model.model, MIDDLE);
  });

  await check("a duplicate agent gets the models of its routines", async () => {
    const copy = await runCauseEffect(service.duplicateAgent(agentId));
    assert.deepEqual(
      service.listRoutineModels({ agentId: copy.id }).map(({ model }) => model),
      [{ provider: "codex", model: MIDDLE, providerAccountId: "default", reasoningEffort: "low" }],
    );
    await runCauseEffect(service.deleteAgent(copy.id));
  });

  await runCauseEffect(service.updateAgent({ agentId, provider: "codex", model: BIG, reasoningEffort: "high" }));
  const smallLow = { provider: "codex", model: SMALL, reasoningEffort: "low" } as const;
  const opusMedium = { provider: "claude", model: OPUS, reasoningEffort: "medium" } as const;
  let own = "";
  let plain = "";

  await check("steps of two agents in one workflow keep their own models, and Stop reaches each step", async () => {
    const stepAgent = async (name: string, provider: "codex" | "claude", model: string) => {
      const { id } = await runCauseEffect(
        service.createAgentProfile({ name, description: "Runs steps.", avatarSeed: "chief", avatarHue: null }),
      );
      await runCauseEffect(service.updateAgent({ agentId: id, provider, model, reasoningEffort: "medium" }));
      return id;
    };
    const coder = await stepAgent("Coder", "codex", BIG);
    const writer = await stepAgent("Writer", "claude", OPUS);
    const runStep = (stepAgentId: string, text: string) =>
      runCauseEffect(
        service.enqueueRoutineHandoff({
          run: {
            id: "workflow-run",
            routineId: "workflow",
            routineName: "Release",
            scheduledFor: "2026-12-26T00:00:00Z",
          },
          agentId: stepAgentId,
          text,
          inThread: true,
          idempotencyKey: text,
        }),
      );
    const savedModel = (turn: Turn) =>
      database.connection
        .prepare("SELECT provider, model FROM agent_usage_activity WHERE turn_id = ? AND kind = 'turn'")
        .get(turn.turnId);
    const from = turns.length;
    holdText = "CHAT-STEP-CODER";
    const [coderDelivery] = await Promise.all([runStep(coder, "CHAT-STEP-CODER"), runStep(writer, "CHAT-STEP-WRITER")]);
    const coderTurn = await waitFor("the Codex step", () => turnsSince(from, "CHAT-STEP-CODER")[0]);
    const writerTurn = await waitFor("the Claude step", () => turnsSince(from, "CHAT-STEP-WRITER")[0]);
    await waitFor("the end of the Claude step", () => writerTurn.ended);
    await waitFor("the usage of both steps", () => savedModel(coderTurn) && savedModel(writerTurn));
    assert.deepEqual({ ...savedModel(coderTurn) }, { provider: "codex", model: BIG });
    assert.deepEqual({ ...savedModel(writerTurn) }, { provider: "claude", model: OPUS });
    await runCauseEffect(service.interruptHandoff(coder, coderDelivery, coderTurn.turnId));
    assert.equal(await waitFor("the stop of the Codex step", () => coderTurn.ended), "interrupted");
    holdText = null;
  });

  await check("a new thread runs on its own model, and other threads and the main chat do not", async () => {
    const chosen = await startThread("CHAT-THREAD-OWN", smallLow);
    const other = await startThread("CHAT-THREAD-PLAIN");
    own = chosen.taskId;
    plain = other.taskId;
    assert.deepEqual([chosen.ran, other.ran], [`codex ${SMALL} low`, `codex ${BIG} high`]);
    assert.equal(taskOf(own)?.model?.model, SMALL);
    assert.equal(taskOf(plain)?.model, undefined);
    assert.deepEqual(await inThread(own, "CHAT-THREAD-MORE"), [`codex ${SMALL} low`]);
    assert.equal((await chat("CHAT-MAIN")).model, BIG);
    assert.equal(agent().model, BIG);
  });

  await check("a thread keeps its model when the agent's model changes, and a plain thread follows it", async () => {
    await runCauseEffect(service.updateAgent({ agentId, model: MIDDLE, reasoningEffort: "medium" }));
    assert.deepEqual(await inThread(own, "CHAT-THREAD-KEEP"), [`codex ${SMALL} low`]);
    assert.deepEqual(await inThread(plain, "CHAT-THREAD-FOLLOW"), [`codex ${MIDDLE} medium`]);
    assert.deepEqual(["CHAT-THREAD-KEEP", "CHAT-THREAD-FOLLOW"].map(recordedModel), [
      `codex ${SMALL} low`,
      `codex ${MIDDLE} medium`,
    ]);
    await runCauseEffect(service.updateAgent({ agentId, model: BIG, reasoningEffort: "high" }));
  });

  await check("a person changes the model of a thread to another provider and back to the agent's", async () => {
    service.setTaskModel({ agentId, taskId: plain, model: opusMedium });
    assert.deepEqual(await inThread(plain, "CHAT-THREAD-CLAUDE"), [`claude ${OPUS} medium`]);
    assert.equal(agent().provider, "codex");
    service.setTaskModel({ agentId, taskId: plain, model: null });
    assert.deepEqual(await inThread(plain, "CHAT-THREAD-BACK"), [`codex ${BIG} high`]);
    assert.equal(taskOf(plain)?.model, undefined);
  });

  await check("a slash command in a thread on Claude starts alone, also when the agent runs on Codex", async () => {
    const { busyMessageMode = null } = agent();
    await runCauseEffect(service.updateAgent({ agentId, busyMessageMode: "queue" }));
    service.setTaskModel({ agentId, taskId: plain, model: opusMedium });
    holdText = "CHAT-CLAUDE-HOLD";
    const from = turns.length;
    const send = (text: string) =>
      runCauseEffect(service.sendMessage({ agentId, taskId: plain, text, attachmentDraftIds: [] }));
    await send("CHAT-CLAUDE-HOLD");
    const held = await waitFor("the held turn", () => turnsSince(from, "CHAT-CLAUDE-HOLD")[0]);
    await send("CHAT-CLAUDE-BEFORE");
    await send("/review the change");
    await send("CHAT-CLAUDE-AFTER");
    holdText = null;
    held.finish("completed");
    await waitFor("the last queued turn", () => turnsSince(from, "CHAT-CLAUDE-AFTER")[0]?.ended);
    const sent = turns.slice(from).filter(({ text }) => !text.includes(THREAD_TITLE_MARKER));
    assert.deepEqual(
      sent.map(({ text }) => [text.includes("/review the change"), currentMark(text)]),
      [
        [false, "CHAT-CLAUDE-HOLD"],
        [false, "CHAT-CLAUDE-BEFORE"],
        [true, undefined],
        [false, "CHAT-CLAUDE-AFTER"],
      ],
    );
    assert.deepEqual([...new Set(sent.map(ran))], [`claude ${OPUS} medium`]);
    service.setTaskModel({ agentId, taskId: plain, model: null });
    await waitFor("the idle thread", () => !taskOf(plain)?.activeTurnId);
    await runCauseEffect(service.updateAgent({ agentId, busyMessageMode }));
  });

  await check("a thread on another provider runs while the agent's own provider is signed out", async () => {
    const codexIs = (state: string) =>
      waitFor(`codex to be ${state}`, () =>
        service.getStatus().providers?.some((row) => row.id === "codex" && row.state === state),
      );
    service.setTaskModel({ agentId, taskId: plain, model: opusMedium });
    signedOut.add("codex");
    for (const client of everyClient) if (client.provider === "codex" && client.running) client.crash();
    await runCauseEffect(service.refreshProvider("codex"));
    await codexIs("sign-in-required");
    assert.deepEqual(await inThread(plain, "CHAT-THREAD-SIGNED-OUT"), [`claude ${OPUS} medium`]);
    const started = await startThread("CHAT-NEW-THREAD-SIGNED-OUT", opusMedium);
    assert.equal(started.ran, `claude ${OPUS} medium`);
    assert.equal(taskOf(started.taskId)?.model?.model, OPUS);
    signedOut.delete("codex");
    await runCauseEffect(service.refreshProvider("codex"));
    await codexIs("available");
    service.setTaskModel({ agentId, taskId: plain, model: null });
    assert.deepEqual(await inThread(plain, "CHAT-THREAD-SIGNED-IN"), [`codex ${BIG} high`]);
  });

  await check("a limit on a thread's model moves only that thread to a backup model", async () => {
    await runCauseEffect(service.updateAgent({ agentId, backupModels: { automatic: true, order: [opusMedium] } }));
    limited.add(SMALL);
    longTimers.clear();
    assert.deepEqual(await inThread(own, "CHAT-THREAD-LIMIT"), [`codex ${SMALL} low`, `claude ${OPUS} medium`]);
    assert.deepEqual([agent().provider, agent().model], ["codex", BIG]);
    const mainTurn = await chat("CHAT-MAIN-LIMIT");
    assert.equal(mainTurn.model, BIG);
    await waitFor("the end of the chat turn", () => mainTurn.ended);
    assert.equal(taskOf(own)?.model?.model, SMALL, "The thread keeps the model that the person chose.");
    limited.delete(SMALL);
    for (const wake of [...longTimers]) wake();
    await runCauseEffect(service.updateAgent({ agentId, backupModels: null }));
  });

  await check("a thread says when a backup model answers, and when its own model is back", async () => {
    const lines = (taskId: string) =>
      database.connection
        .prepare(
          `SELECT item_type, message_json FROM projection_thread_messages
           WHERE thread_id = ? AND author = 'system' ORDER BY created_at, ordinal`,
        )
        .all(taskOf(taskId)?.threadId ?? "")
        .map((row) => [row.item_type, JSON.parse(String(row.message_json)).text]);
    const middleLow = { provider: "codex", model: MIDDLE, reasoningEffort: "low" } as const;
    const nameOf = (id: string) => service.listModels().find((model) => model.id === id)?.name ?? id;
    const backup = { model: `Claude · ${nameOf(OPUS)}` };
    const ownName = { model: `ChatGPT · ${nameOf(MIDDLE)}` };
    const left = ["model-switch:usage-limit", sourceText("status.agent.modelSwitchedForLimit", backup)];
    const back = ["model-switch:usage-limit-ended", sourceText("status.agent.modelTriedAfterLimit", ownName)];
    const chatLines = () =>
      database.connection
        .prepare("SELECT count(*) AS count FROM projection_thread_messages WHERE item_type LIKE 'model-switch:%'")
        .get()?.count;
    const returns = async (text: string) => {
      limited.delete(MIDDLE);
      for (const deadline = Date.now() + 6_000; Date.now() < deadline; ) {
        for (const wake of [...longTimers]) wake();
        const [model] = await inThread(taskId, text);
        if (model === `codex ${MIDDLE} low`) return;
      }
      throw new Error("The thread did not go back to its own model.");
    };
    const earlier = Number(chatLines());
    await runCauseEffect(service.updateAgent({ agentId, backupModels: { automatic: true, order: [opusMedium] } }));

    const { taskId } = await startThread("CHAT-NOTE-FIRST", middleLow);
    await waitFor("the end of the first turn", () => !taskOf(taskId)?.activeTurnId);
    assert.deepEqual(lines(taskId), [], "A thread on its own model has no line.");
    limited.add(MIDDLE);
    longTimers.clear();
    await inThread(taskId, "CHAT-NOTE-LIMIT");
    assert.deepEqual(lines(taskId), [left]);
    const shown = await waitFor("the backup's answer", () => {
      const { messages } = service.readTask(agentId, taskId);
      return messages.some((message) => message.text === `Done on ${OPUS}.`) && messages;
    });
    const at = (matches: (message: (typeof shown)[number]) => boolean) => shown.findIndex(matches);
    const line = at((message) => message.text === left[1]);
    assert.ok(at((message) => message.text === "CHAT-NOTE-LIMIT") < line, "The line is below the message.");
    assert.ok(line < at((message) => message.text === `Done on ${OPUS}.`), "The line is above the backup's answer.");
    assert.deepEqual(await inThread(taskId, "CHAT-NOTE-AGAIN"), [`claude ${OPUS} medium`]);
    assert.deepEqual(lines(taskId), [left], "The next answer of the same backup model adds no line.");
    const held = await startThread("CHAT-NOTE-HELD", middleLow);
    await waitFor("the end of the held turn", () => !taskOf(held.taskId)?.activeTurnId);
    assert.deepEqual([held.ran, lines(held.taskId)], [`claude ${OPUS} medium`, [left]]);
    service.setTaskModel({ agentId, taskId: held.taskId, model: { ...middleLow, model: BIG } });
    assert.deepEqual(await inThread(held.taskId, "CHAT-NOTE-CHOSEN"), [`codex ${BIG} low`]);
    assert.deepEqual(lines(held.taskId), [left], "A model that a person chose adds no line.");

    await returns("CHAT-NOTE-BACK");
    assert.deepEqual(lines(taskId), [left, back]);
    await inThread(taskId, "CHAT-NOTE-STAYS");
    assert.deepEqual(lines(taskId), [left, back]);
    assert.equal(taskOf(taskId)?.model?.model, MIDDLE, "The menu keeps the model that the person chose.");

    limited.add(MIDDLE);
    await inThread(taskId, "CHAT-NOTE-RESTART");
    assert.deepEqual(lines(taskId), [left, back, left]);
    await runCauseEffect(service.stop());
    database.close();
    ({ database, store, service } = await startService());
    limited.delete(MIDDLE);
    assert.deepEqual(await inThread(taskId, "CHAT-NOTE-RESTARTED"), [`codex ${MIDDLE} low`]);
    assert.deepEqual(lines(taskId), [left, back, left, back], "A restart does not lose the return.");

    signedOut.add("codex");
    for (const client of everyClient) if (client.provider === "codex" && client.running) client.crash();
    await runCauseEffect(service.refreshProvider("codex"));
    const codexIs = (state: string) =>
      waitFor(`codex to be ${state}`, () =>
        service.getStatus().providers?.some((row) => row.id === "codex" && row.state === state),
      );
    await codexIs("sign-in-required");
    assert.deepEqual(await inThread(taskId, "CHAT-NOTE-SIGNED-OUT"), [`claude ${OPUS} medium`]);
    signedOut.delete("codex");
    await runCauseEffect(service.refreshProvider("codex"));
    await codexIs("available");
    assert.deepEqual(await inThread(taskId, "CHAT-NOTE-SIGNED-IN"), [`codex ${MIDDLE} low`]);
    assert.deepEqual(lines(taskId).slice(4), [
      ["model-switch:provider-error", sourceText("status.agent.modelSwitchedForError", backup)],
      ["model-switch:provider-error-ended", sourceText("status.agent.modelReturnedAfterError", ownName)],
    ]);
    assert.equal(Number(chatLines()), earlier + 7, "The main chat and the other threads get no line.");
    await runCauseEffect(service.updateAgent({ agentId, backupModels: null }));
    return lines(taskId);
  });

  await check("an agent chooses the model of a task that it starts", async () => {
    holdText = "CHAT-ASKS";
    const main = await chat("CHAT-ASKS");
    const from = turns.length;
    const refused = await callTool(main, "start_task", {
      title: "Refused",
      brief: "CHAT-THREAD-REFUSED",
      model: "gpt-none",
    });
    assert.match(refused, /"success":false/);
    for (const invalid of [{ provider: "openai" }, { reasoningEffort: "extreme" }]) {
      const answer = await callTool(main, "start_task", {
        title: "Refused",
        brief: "CHAT-THREAD-REFUSED",
        model: SMALL,
        ...invalid,
      });
      assert.match(answer, /"success":false.*from list_models/);
    }
    const started = await callTool(main, "start_task", {
      title: "Small work",
      brief: "CHAT-THREAD-AGENT",
      model: SMALL,
      reasoningEffort: "low",
    });
    assert.match(started, /"success":true/);
    const same = await callTool(main, "start_task", { title: "Same work", brief: "CHAT-THREAD-SAME" });
    assert.match(same, /"success":true/);
    const chosen = await waitFor("the task turn", () => turnsSince(from, "CHAT-THREAD-AGENT")[0]);
    const unchosen = await waitFor("the plain task turn", () => turnsSince(from, "CHAT-THREAD-SAME")[0]);
    assert.deepEqual([ran(chosen), ran(unchosen)], [`codex ${SMALL} low`, `codex ${BIG} high`]);
    assert.deepEqual(turnsSince(from, "CHAT-THREAD-REFUSED"), []);
    holdText = null;
    main.finish("completed");
  });

  await check("an unknown model, thread or routine thread is refused", async () => {
    const before = service.listTasks(agentId).tasks.length;
    await assert.rejects(startThread("CHAT-THREAD-NONE", { provider: "codex", model: "gpt-none" }));
    assert.equal(service.listTasks(agentId).tasks.length, before, "A refused start leaves no thread.");
    assert.throws(() => service.setTaskModel({ agentId, taskId: "thread-of-nobody", model: smallLow }));
    const routineTask = service.listTasks(agentId).tasks.find((task) => task.routineId);
    assert.ok(routineTask, "A routine thread is listed.");
    assert.throws(() => service.setTaskModel({ agentId, taskId: routineTask.id, model: smallLow }));
    assert.equal(taskOf(own)?.model?.model, SMALL);
  });

  await check(
    "off macOS, a refused Workspace only names the levels that the agent has, and changes nothing",
    async () => {
      const { id } = await runCauseEffect(
        service.createAgentProfile({ name: "Guard", description: "Stays idle.", avatarSeed: "guard", avatarHue: null }),
      );
      const routineId = service.createRoutine({
        agentId: id,
        name: "GUARD",
        instruction: "Check for changes.",
        active: true,
        timezone: "UTC",
        schedule: { kind: "daily", time: "03:00" },
      }).id;
      const guard = () => store.list().find((candidate) => candidate.id === id);
      const blocked = { provider: "opencode", model: "opencode/big-pickle", reasoningEffort: "medium" } as const;
      const codexHigh = { provider: "codex", model: BIG, reasoningEffort: "high" } as const;
      const platform = Object.getOwnPropertyDescriptor(process, "platform");
      assert.ok(platform);
      Object.defineProperty(process, "platform", { ...platform, value: "linux" });
      try {
        for (const { current, choice } of [
          { current: opusMedium, choice: "Choose Full access in" },
          { current: codexHigh, choice: "Choose Ask first or Full access in" },
        ]) {
          const refusal = (error: Error) => error.message.includes(choice);
          await runCauseEffect(service.updateAgent({ agentId: id, ...current, access: "workspace" }));
          await assert.rejects(runCauseEffect(service.updateAgent({ agentId: id, provider: "opencode" })), refusal);
          assert.throws(() => service.setRoutineModel({ agentId: id, routineId, model: blocked }), refusal);
          assert.deepEqual([guard()?.provider, guard()?.access], [current.provider, "workspace"]);
          assert.deepEqual(service.listRoutineModels({ agentId: id }), []);
          await runCauseEffect(service.updateAgent({ agentId: id, access: "full" }));
          await runCauseEffect(store.updateAgent({ agentId: id, pendingRuntime: blocked }));
          await assert.rejects(runCauseEffect(service.updateAgent({ agentId: id, access: "workspace" })), refusal);
          assert.equal(guard()?.access, "full");
          await runCauseEffect(store.updateAgent({ agentId: id, pendingRuntime: null }));
        }
      } finally {
        Object.defineProperty(process, "platform", platform);
      }
    },
  );

  await check("the models stay after a restart, and a routine's model goes with its routine", async () => {
    await runCauseEffect(service.stop());
    database.close();
    ({ database, store, service } = await startService());
    assert.deepEqual(await run(pinned, "PINNED"), [`codex ${MIDDLE} low`]);
    await runCauseEffect(service.deleteRoutine({ agentId, routineId: pinned }));
    assert.deepEqual(service.listRoutineModels({ agentId }), []);
    assert.deepEqual(await inThread(own, "CHAT-THREAD-RESTART"), [`codex ${SMALL} low`]);
    assert.deepEqual(await inThread(plain, "CHAT-THREAD-PLAIN-RESTART"), [`codex ${BIG} high`]);
  });

  await check("the finish check and the title of a thread or routine run on its own model", async () => {
    await runCauseEffect(service.stop());
    database.close();
    ({ database, store, service } = await startService(true));
    const sideRequest = async (name: string, marker: string) => {
      const mark = `${CHECKED_WORK}-${name}`;
      const { provider, model } = await waitFor(`the request with "${marker}" for ${mark}`, () =>
        turns.find((turn) => turn.text.includes(marker) && turn.text.includes(mark)),
      );
      return `${provider} ${model}`;
    };
    const onOpus = `claude ${OPUS}`;
    const onSmall = `codex ${SMALL}`;
    const checkedRoutine = async (name: string, model: RoutineModelChoice) => {
      const routineId = createRoutine(`${CHECKED_WORK}-${name}`);
      setModel(routineId, model);
      await run(routineId, `${CHECKED_WORK}-${name}`);
      return sideRequest(name, FINISH_CHECK_MARKER);
    };

    const { taskId } = await startThread(`${CHECKED_WORK}-THREAD`, opusMedium);
    assert.equal(await sideRequest("THREAD", THREAD_TITLE_MARKER), onOpus);
    assert.equal(await sideRequest("THREAD", FINISH_CHECK_MARKER), onOpus);
    assert.equal(await checkedRoutine("ROUTINE", opusMedium), onOpus);

    await startThread(`${CHECKED_WORK}-FOLLOWS`);
    assert.equal(await sideRequest("FOLLOWS", FINISH_CHECK_MARKER), onSmall);

    const onEndpoint = { provider: "pi", model: ENDPOINT, reasoningEffort: "medium" } as const;
    const onMuse = { provider: "muse", model: SPARK, reasoningEffort: "medium" } as const;
    for (const [name, model] of [
      ["ENDPOINT", onEndpoint],
      ["MUSE", onMuse],
    ] as const) {
      const started = await startThread(`${CHECKED_WORK}-${name}`, model);
      assert.equal(started.ran, `${model.provider} ${model.model} medium`);
      assert.equal(
        await sideRequest(name, THREAD_TITLE_MARKER),
        onSmall,
        `${name}: the agent's model names the thread.`,
      );
      assert.equal(await sideRequest(name, FINISH_CHECK_MARKER), onSmall, `${name}: the agent's model checks.`);
      assert.equal(await checkedRoutine(`RUN-${name}`, model), onSmall, `${name}: the agent's model checks the run.`);
    }

    MODELS.claude = [NEWER_OPUS];
    await runCauseEffect(service.stop());
    database.close();
    ({ database, store, service } = await startService(true, NEWER_OPUS));
    assert.ok(!service.listModels().some((model) => model.id === OPUS), "The provider lists the old model no more.");
    await inThread(taskId, `${CHECKED_WORK}-UNLISTED`);
    assert.equal(await sideRequest("UNLISTED", FINISH_CHECK_MARKER), onSmall);
    MODELS.claude = [OPUS];
    await runCauseEffect(service.stop());
    database.close();
    ({ database, store, service } = await startService(true));

    await runCauseEffect(
      service.updateAgent({
        agentId,
        backupModels: { automatic: true, order: [{ provider: "codex", model: MIDDLE, reasoningEffort: "medium" }] },
      }),
    );
    limited.add(OPUS);
    await inThread(taskId, `${CHECKED_WORK}-BACKUP`);
    assert.equal(await sideRequest("BACKUP", FINISH_CHECK_MARKER), onSmall);
    limited.delete(OPUS);
  });
  report.passed = true;
} catch (error) {
  report.error = String(error);
  process.stdout.write(
    `${JSON.stringify(
      events.filter((event) => event.type === "error"),
      null,
      1,
    ).slice(0, 2_000)}\n`,
  );
} finally {
  await runCauseEffect(service.stop()).catch(() => undefined);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
process.stdout.write(`${report.passed ? "Passed" : "Failed"}: ${join(OUT, "report.json")}\n`);
process.exit(report.passed ? 0 : 1);
