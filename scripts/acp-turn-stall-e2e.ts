import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { AcpAgentClient } from "../src/backend/acp-client";
import {
  type AcpCustomEndpoint,
  type AcpFlavor,
  COPILOT_ACP_FLAVOR,
  CURSOR_ACP_FLAVOR,
  customAgentFlavor,
  DEVIN_ACP_FLAVOR,
  GROK_ACP_FLAVOR,
  HERMES_ACP_FLAVOR,
  MISTRAL_ACP_FLAVOR,
} from "../src/backend/acp-flavor";
import { ANTIGRAVITY_ACP_FLAVOR } from "../src/backend/acp-flavor-antigravity";
import { OPENCODE_ACP_FLAVOR } from "../src/backend/acp-flavor-opencode";
import { RATE_LIMIT_RETRY_METHOD } from "../src/backend/agent/usage-limit-gate";
import { type AgentClient, ProviderSessionBusyError } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { acceptsConnections } from "../src/backend/network-address";
import { countOpenCodeFailedReplies } from "../src/backend/opencode-usage";
import { type AppServerNotification, getRecord, getString, isRecord } from "../src/backend/protocol";
import {
  idleAgentBrowser,
  installFakeAgent,
  readJsonl,
  runTurn,
  startThread,
  stopClients,
  type TurnResult,
  waitForEntry,
} from "./provider-fakes/host";
import { waitFor, waitForIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-turn-stall-e2e");
const STALL_MS = 1_500;
const TOOL_MS = STALL_MS * 3;
const CHUNK_GAP_MS = 500;
const FIRST_UPDATE_MS = 1_000;
const RETRY_STALL_MS = 4_000;
const RETRY_MS = RETRY_STALL_MS * 1.1;
const RATE_RETRY_MS = RETRY_STALL_MS * 0.75;
const LONG_HEADER_QUIET_MS = STALL_MS * 1.8;
const ENDPOINT_CHECK_MS = STALL_MS / 2;

interface LogEntry {
  event: string;
  sessionId?: string;
  text?: string;
}

interface Report {
  passed: boolean;
  stall?: { status: string | null; error: string | null; elapsedMs: number; cancelSent: boolean };
  afterStall?: { status: string | null; sessionRestored: boolean };
  answerAfterCancel?: { status: string | null; reply: string; error: string | null };
  confirmedCancel?: { status: string | null; error: string | null; elapsedMs: number };
  toolAfterCancel?: { status: string | null; error: string | null };
  sameStep?: Record<string, { status: string | null; reply: string; error: string | null }>;
  hermesStallNotice?: { notice: string; status: string | null; reply: string; error: string | null }[];
  retry?: { status: string | null; reply: string; elapsedMs: number };
  retryForever?: { status: string | null; error: string | null; elapsedMs: number };
  rateLimitRetry?: { status: string | null; reply: string; elapsedMs: number; progress: string[] };
  rateLimitWait?: { status: string | null; reply: string; elapsedMs: number };
  vibeRetry?: { status: string | null; reply: string; elapsedMs: number; progress: string[] };
  endpointStall?: { status: string | null; error: string | null };
  unreachableEndpoint?: { status: string | null; error: string | null; cause: string | null; elapsedMs: number };
  slowEndpoint?: { status: string | null; reply: string; elapsedMs: number };
  longHeaderModels?: {
    modelId: string;
    quietStatus: string | null;
    quietCancels: number;
    hangStatus: string | null;
    hangError: string | null;
    hangElapsedMs: number;
  }[];
  slowFlavor?: { quietStatus: string | null; hangStatus: string | null; hangElapsedMs: number };
  cursorWait?: {
    provider: string;
    waitStatus: string | null;
    waitReply: string;
    waitCancels: number;
    waitElapsedMs: number;
    hangStatus: string | null;
    hangError: string | null;
    hangElapsedMs: number;
  }[];
  openCodeCompaction?: { local: string | null; hosted: string | null };
  grokCompaction?: {
    slowStatus: string | null;
    slowReply: string;
    slowElapsedMs: number;
    failedStatus: string | null;
    failedError: string | null;
    failedElapsedMs: number;
    statuses: string[];
    noticeLimits: (number | null)[];
  };
  tool?: { status: string | null; elapsedMs: number };
  openTool?: { longToolStatus: string | null; hangStatus: string | null; error: string | null; elapsedMs: number };
  openCommand?: {
    completed: Record<string, { status: string | null; elapsedMs: number }>;
    ended: Record<string, { status: string | null; elapsedMs: number }>;
    stopStatus: string | null;
    stoppedAfterMs: number;
  };
  stop?: { status: string | null; elapsedMs: number; next: string | null };
  stream?: { deltaBeforeCompletion: boolean; reply: string };
  antigravity?: { stalled: boolean; stopStatus: string | null };
  antigravitySilent?: { status: string | null; error: string | null; elapsedMs: number };
  antigravityBusyCheck?: { endedBeforeStop: boolean; checks: number; stopStatus: string | null };
  antigravityHungCheck?: { mode: string; status: string | null; error: string | null; elapsedMs: number }[];
  slowResume?: { status: string | null; reply: string; resumes: number };
  antigravityOpenStep?: {
    longStepStatus: string | null;
    hangStatus: string | null;
    error: string | null;
    elapsedMs: number;
  };
  antigravityCommand?: Record<string, StepEnd>;
  antigravityLogged?: { status: string | null; error: string | null; elapsedMs: number };
  antigravityLoggedForbidden?: {
    status: string | null;
    errors: { causeCode: unknown; httpStatus: unknown }[];
  };
  lostPrompt?: { status: string | null; reply: string; prompts: number; cancels: number; resumes: number };
  lostTwice?: {
    status: string | null;
    error: string | null;
    elapsedMs: number;
    next: string | null;
    freshSession: unknown[];
  };
  quiet?: { status: string | null; reply: string; prompts: number };
  noLoad?: { stopStatus: string | null; next: string | null; sessionsOpened: number; loads: number };
  silentNew?: { error: string; elapsedMs: number };
  silentWithoutWork?: Record<"hermesSilent" | "hermesRetrying" | "hermesAnswered" | "otherAgentSilent", StallError>;
  heldSession?: Record<string, ActiveSessionReport>;
  closedHeldSession?: ActiveSessionReport;
  savedChatOpens?: Record<"resume" | "load", SavedChatOpens>;
  failure?: string;
}

interface StepEnd {
  status: string | null;
  error: string | null;
  elapsedMs: number;
}

interface SavedChatOpens {
  recovered: SavedChatOpen;
  exhausted: SavedChatOpen;
  message: SavedChatOpen & { provider: string | undefined };
}

interface SavedChatOpen {
  status: string;
  error: string | null;
  retryMinutes: number[];
  opens: number;
  sessions: number;
  prompts: number;
}

interface ActiveSessionReport {
  stalledStatus: string | null;
  busyWhileOpen?: boolean;
  historyBusy?: boolean;
  nextStatus: string | null;
  nextReply: string;
  refusedRestores: number;
  closes: number;
  sameSession: boolean;
}

const root = await mkdtemp(join(tmpdir(), "openbot-acp-turn-stall-e2e-"));
const openCodeDatabase = join(root, "opencode.db");
process.env.CURSOR_DATA_DIR = join(root, "cursor-data");
const report: Report = { passed: false };
const clients: AgentClient[] = [];
const openServers = new Set<Server>();

async function open(
  provider: "opencode" | "antigravity" | "cline" | "cursor" | "grok" | "mistral" | "hermes",
  flavor: AcpFlavor,
  log: string,
  env: Readonly<Record<string, string>> = {},
  customEndpoint?: (modelId: string | null) => AcpCustomEndpoint | null,
  firstUpdateMs?: number,
  turnStallMs: number | null = STALL_MS,
  argv: readonly string[] = ["acp"],
  requestTimeoutMs = 20_000,
  endpointCheckMs?: number,
): Promise<AgentClient> {
  const executable = join(root, provider, "bin", provider);
  await installFakeAgent(executable, "stall", {
    FAKE_LOG: log,
    FAKE_TOOL_MS: String(TOOL_MS),
    FAKE_CHUNK_GAP_MS: String(CHUNK_GAP_MS),
    FAKE_OPENCODE_DB: openCodeDatabase,
    ...env,
  });
  const client = new AcpAgentClient({ executable, version: "99.0.0", source: "managed" }, requestTimeoutMs, {
    provider,
    flavor,
    argv,
    env: {},
    signInMessage: "Sign in to the fake agent.",
    ...(turnStallMs !== null ? { turnStallMs } : {}),
    ...(customEndpoint ? { customEndpoint } : {}),
    ...(firstUpdateMs ? { firstUpdateMs } : {}),
    ...(endpointCheckMs ? { endpointCheckMs } : {}),
    ...(provider === "opencode"
      ? {
          failedReplies: (sessionId: string, callIds: readonly string[], sinceMs: number) =>
            Effect.runSync(
              countOpenCodeFailedReplies(sessionId, callIds, sinceMs, {
                ...process.env,
                OPENCODE_DB: openCodeDatabase,
              }),
            ),
        }
      : {}),
  });
  clients.push(client);
  client.start();
  return client;
}

async function silentCompaction(localModel: boolean, workspace: string): Promise<string | null> {
  const executable = join(root, `opencode-compaction-${localModel}`, "bin", "opencode");
  await installFakeAgent(executable, "stall", {
    FAKE_LOG: join(root, `opencode-compaction-${localModel}.jsonl`),
    FAKE_COMPACT_MS: String(STALL_MS * 3),
  });
  const client = new AcpAgentClient({ executable, version: "99.0.0", source: "managed" }, 20_000, {
    provider: "opencode",
    flavor: OPENCODE_ACP_FLAVOR,
    argv: ["acp"],
    env: {},
    signInMessage: "Sign in to the fake agent.",
    turnStallMs: STALL_MS,
    localModel: () => localModel,
  });
  clients.push(client);
  client.start();
  const threadId = await startThread(client, { cwd: workspace });
  const ended = new Promise<string | null>((resolveEnd) => {
    client.on("notification", ({ method, params }: AppServerNotification) => {
      if (method === "turn/completed") resolveEnd(getString(getRecord(params, "turn"), "status"));
    });
  });
  await Effect.runPromise(client.request("thread/compact/start", { threadId }, (value) => value));
  return ended;
}

async function listeningServer(): Promise<{ server: Server; url: string }> {
  const server = createServer(() => {});
  openServers.add(server);
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  assert.ok(address !== null && typeof address === "object", "The test endpoint listens on a port.");
  return { server, url: `http://127.0.0.1:${address.port}/v1` };
}

async function closedEndpointUrl(): Promise<string> {
  const { server, url } = await listeningServer();
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  openServers.delete(server);
  return url;
}

interface StallError {
  status: string | null;
  causeCode: string | null;
  silentWithoutWork: boolean;
}

async function openCustom(
  folder: string,
  command: string,
  fake: string,
  env: Readonly<Record<string, string>> = {},
  argv: string[] = [],
): Promise<AgentClient> {
  const executable = join(root, folder, "bin", command);
  await installFakeAgent(executable, fake, { FAKE_LOG: join(root, `${folder}.jsonl`), ...env });
  const client = new AcpAgentClient({ executable, version: "", source: "system" }, 20_000, {
    provider: "acp",
    flavor: customAgentFlavor(executable),
    label: command,
    allowNoModels: true,
    argv,
    env: {},
    signInMessage: "Sign in to the fake agent.",
    turnStallMs: STALL_MS,
  });
  clients.push(client);
  client.start();
  return client;
}

async function stallError(client: AgentClient, thread: string, text: string): Promise<StallError> {
  const errors: Omit<StallError, "status">[] = [];
  const listen = ({ method, params }: AppServerNotification) => {
    if (method !== "error" || !isRecord(params) || getString(params, "threadId") !== thread) return;
    errors.push({
      causeCode: getString(params, "causeCode") ?? null,
      silentWithoutWork: params.silentWithoutWork === true,
    });
  };
  client.on("notification", listen);
  try {
    const turn = await runTurn(client, thread, { text, timeoutMs: STALL_MS * 10 });
    return { status: turn.status, ...(errors[0] ?? { causeCode: null, silentWithoutWork: false }) };
  } finally {
    client.off("notification", listen);
  }
}

async function activeSessionReport(
  log: string,
  stalled: TurnResult,
  next: TurnResult,
  busyWhileOpen?: boolean,
): Promise<ActiveSessionReport> {
  const entries = await readJsonl<LogEntry>(log);
  const prompts = entries.filter((entry) => entry.event === "prompt");
  const session = prompts[0]?.sessionId;
  return {
    stalledStatus: stalled.status,
    ...(busyWhileOpen === undefined ? {} : { busyWhileOpen }),
    nextStatus: next.status,
    nextReply: next.reply,
    refusedRestores: entries.filter(
      (entry) => (entry.event === "session/load" || entry.event === "session/resume") && entry.text === "refused",
    ).length,
    closes: entries.filter((entry) => entry.event === "session/close" && entry.sessionId === session).length,
    sameSession: prompts.length >= 2 && prompts.every((entry) => entry.sessionId === session),
  };
}

async function timed<T>(run: () => Promise<T>): Promise<{ value: T; elapsedMs: number }> {
  const started = Date.now();
  const value = await run();
  return { value, elapsedMs: Date.now() - started };
}

const routineRetryMinutes: number[] = [];

function shortenRoutineRetries(): void {
  const realSetTimeout = globalThis.setTimeout;
  const shortened = (handler: () => void, delay?: number, ...values: unknown[]) => {
    const isRetry = new Error("stack").stack?.includes("routine-start-retry") === true;
    if (isRetry && delay !== undefined) routineRetryMinutes.push(delay / 60_000);
    return realSetTimeout(handler, isRetry ? 50 : delay, ...values);
  };
  globalThis.setTimeout = Object.assign(shortened, realSetTimeout);
}

async function savedChatOpens(method: "resume" | "load"): Promise<SavedChatOpens> {
  const folder = join(root, `saved-chat-${method}`);
  const hold = join(folder, "hold");
  const log = join(folder, "cline.jsonl");
  const executables = { cline: join(folder, "bin", "cline"), opencode: join(folder, "bin", "opencode") };
  for (const [provider, executable] of Object.entries(executables))
    await installFakeAgent(executable, "stall", {
      FAKE_LOG: provider === "cline" ? log : join(folder, "opencode.jsonl"),
      FAKE_CHECK: "noisy",
      FAKE_HOLD_RESTORE: hold,
      ...(method === "resume" ? { FAKE_RESUME: "1" } : {}),
    });
  Object.assign(process.env, {
    HOME: join(folder, "home"),
    OPENBOT_CLINE_PATH: executables.cline,
    OPENBOT_OPENCODE_PATH: executables.opencode,
  });
  const { AgentService } = await import("../src/backend/agent-service");
  const { AgentStore } = await import("../src/backend/agent-store");
  const { MailboxStore } = await import("../src/backend/mailbox-store");
  const { OpenBotDatabase } = await import("../src/backend/openbot-database");
  const database = new OpenBotDatabase(join(folder, "user-data"));
  const store = new AgentStore(join(folder, "user-data"), join(folder, "home"), database);
  const mailbox = new MailboxStore(join(folder, "user-data"), store.sharedRoot, store.database);
  const programs: AgentClient[] = [];
  const agents = new AgentService({
    store,
    mailbox,
    browser: idleAgentBrowser,
    preferredProvider: "cline",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "cline" && provider !== "opencode"),
    providerIdleRelease: { afterMs: 200, checkMs: 50 },
    clientFactory: (provider, cli) => {
      const client = new AcpAgentClient(cli, 20_000, {
        provider,
        flavor: provider === "opencode" ? OPENCODE_ACP_FLAVOR : {},
        argv: ["acp"],
        env: {},
        signInMessage: "Sign in to the fake agent.",
        turnStallMs: STALL_MS,
      });
      if (provider === "cline") programs.push(client);
      return client;
    },
  });
  shortenRoutineRetries();
  const requests = () => readJsonl<LogEntry>(log);
  const opens = (entries: readonly LogEntry[]) => entries.filter((entry) => entry.event === `session/${method}`);
  const observe = async (start: () => Promise<string>, releaseAfterOpens: number | null): Promise<SavedChatOpen> => {
    await waitFor("the idle agent program to stop", () => programs.every((program) => !program.running));
    const before = (await requests()).length;
    routineRetryMinutes.length = 0;
    await writeFile(hold, "");
    const deliveryId = await start();
    if (releaseAfterOpens !== null) {
      await waitFor("the held opens", async () => {
        const status = mailbox.getDelivery(deliveryId)?.delivery.status;
        return opens((await requests()).slice(before)).length === releaseAfterOpens && status === "queued";
      });
      await rm(hold);
    }
    const delivery = await waitFor("the delivery to end", () => {
      const current = mailbox.getDelivery(deliveryId)?.delivery;
      return current && ["completed", "failed"].includes(current.status) ? current : null;
    });
    await rm(hold, { force: true });
    const entries = (await requests()).slice(before);
    return {
      status: delivery.status,
      error: delivery.error ?? null,
      retryMinutes: [...routineRetryMinutes],
      opens: opens(entries).length,
      sessions: new Set(opens(entries).map((entry) => entry.sessionId)).size,
      prompts: entries.filter((entry) => entry.event === "prompt").length,
    };
  };
  try {
    await runCauseEffect(agents.initialize());
    const agent = await runCauseEffect(
      agents.createAgent({
        name: "Checker",
        description: "Checks the disk.",
        avatarSeed: "checker",
        avatarHue: null,
        initialMessage: "Hello.",
      }),
    );
    await waitForIdle(agents, agent.id);
    const routine = agents.createRoutine({
      agentId: agent.id,
      name: "Disk check",
      instruction: "Check the disk.",
      active: false,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
      runIn: "thread",
    });
    const runRoutine = async () => {
      const run = await runCauseEffect(agents.testRoutine({ agentId: agent.id, routineId: routine.id }));
      assert.ok(run.deliveryId, "The routine run has a delivery.");
      return run.deliveryId;
    };
    await runRoutine();
    await waitForIdle(agents, agent.id);
    const recovered = await observe(runRoutine, 2);
    const exhausted = await observe(runRoutine, null);
    await runCauseEffect(
      agents.updateAgent({
        agentId: agent.id,
        backupModels: { automatic: true, order: [{ provider: "opencode", model: "fake-alpha" }] },
      }),
    );
    const message = await observe(async () => {
      const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Ping." }));
      const deliveryId = receipt.deliveries[0]?.id;
      assert.ok(deliveryId, "The message has a delivery.");
      return deliveryId;
    }, null);
    const provider = store.list().find((item) => item.id === agent.id)?.provider;
    return { recovered, exhausted, message: { ...message, provider } };
  } finally {
    await runCauseEffect(agents.stop()).catch(() => {});
    database.close();
  }
}

function checkSavedChatOpens({ recovered, exhausted, message }: SavedChatOpens): void {
  const slowOpen = sourceText("error.provider.acpSessionOpenTimedOut", { provider: "Cline" });
  assert.deepEqual(
    recovered,
    { status: "completed", error: null, retryMinutes: [5, 15], opens: 3, sessions: 1, prompts: 1 },
    "A routine run whose saved chat opens slowly tries again in the same session and sends its prompt once.",
  );
  assert.deepEqual(
    exhausted,
    { status: "failed", error: slowOpen, retryMinutes: [5, 15, 30], opens: 4, sessions: 1, prompts: 0 },
    "A routine run fails with the slow-open text after its last try.",
  );
  assert.deepEqual(
    message,
    { status: "failed", error: slowOpen, retryMinutes: [], opens: 1, sessions: 1, prompts: 0, provider: "cline" },
    "A chat message whose saved chat opens slowly fails at once and stays on its model.",
  );
}

async function savedChatOpensInOwnProcess(method: "resume" | "load"): Promise<SavedChatOpens> {
  const { stdout } = await promisify(execFile)(process.execPath, [import.meta.filename, `--saved-chat=${method}`], {
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  const line = stdout.split("\n").find((candidate) => candidate.startsWith("SAVED-CHAT "));
  assert.ok(line, "The saved chat check wrote no result.");
  const result: SavedChatOpens = JSON.parse(line.slice("SAVED-CHAT ".length));
  checkSavedChatOpens(result);
  return result;
}

const savedChatMethod = (["resume", "load"] as const).find((method) => process.argv[2] === `--saved-chat=${method}`);
if (savedChatMethod) {
  const result = await savedChatOpens(savedChatMethod).finally(() => rm(root, { recursive: true, force: true }));
  process.stdout.write(`\nSAVED-CHAT ${JSON.stringify(result)}\n`);
  process.exit(0);
}

try {
  const [resume, load] = await Promise.all([savedChatOpensInOwnProcess("resume"), savedChatOpensInOwnProcess("load")]);
  report.savedChatOpens = { resume, load };

  const workspace = join(root, "workspace");
  await mkdir(workspace);

  const log = join(root, "opencode.jsonl");
  const client = await open("opencode", OPENCODE_ACP_FLAVOR, log);
  const thread = await startThread(client, { cwd: workspace });
  const stalled = await timed(() => runTurn(client, thread, { text: "hang", timeoutMs: STALL_MS * 10 }));
  const cancelSent = await waitForEntry(log, (entry) => entry.event === "cancel").then(
    () => true,
    () => false,
  );
  report.stall = {
    status: stalled.value.status,
    error: stalled.value.error,
    elapsedMs: stalled.elapsedMs,
    cancelSent,
  };
  assert.equal(stalled.value.status, "failed", "A silent turn fails.");
  assert.equal(
    stalled.value.error,
    sourceText("error.agent.turnStalled", { provider: "OpenCode" }),
    "A silent turn names the stall.",
  );
  assert.ok(stalled.elapsedMs >= STALL_MS, "The turn is not ended before the stall limit.");
  assert.equal(cancelSent, true, "The agent gets session/cancel for a stalled turn.");

  const sessionId = thread.split(":").at(-1);
  const afterStall = await runTurn(client, thread);
  const sessionRestored = (await readJsonl<LogEntry>(log)).some(
    (entry) => (entry.event === "session/load" || entry.event === "session/resume") && entry.sessionId === sessionId,
  );
  report.afterStall = { status: afterStall.status, sessionRestored };
  assert.equal(afterStall.status, "completed", "A turn after a stall completes.");
  assert.equal(sessionRestored, true, "A turn after a stall opens the session again.");

  const answered = await runTurn(client, thread, { text: "answer-after-cancel", timeoutMs: STALL_MS * 10 });
  report.answerAfterCancel = { status: answered.status, reply: answered.reply, error: answered.error };
  assert.equal(answered.status, "completed", "An answer that arrives after a stall cancel completes the turn.");
  assert.equal(answered.reply, "late answer", "The answer that arrives after a stall cancel is kept.");

  const confirmed = await timed(() => runTurn(client, thread, { text: "confirm-cancel", timeoutMs: STALL_MS * 10 }));
  report.confirmedCancel = {
    status: confirmed.value.status,
    error: confirmed.value.error,
    elapsedMs: confirmed.elapsedMs,
  };
  assert.equal(confirmed.value.status, "failed", "A stalled turn that the agent cancels still fails.");
  assert.equal(
    confirmed.value.error,
    sourceText("error.agent.turnStalled", { provider: "OpenCode" }),
    "A stalled turn that the agent cancels names the stall.",
  );
  assert.ok(confirmed.elapsedMs < STALL_MS * 2, "A confirmed cancel ends the stalled turn without the full wait.");

  const toolOnly = await runTurn(client, thread, { text: "tool-after-cancel", timeoutMs: STALL_MS * 10 });
  report.toolAfterCancel = { status: toolOnly.status, error: toolOnly.error };
  assert.equal(toolOnly.status, "failed", "A tool update after a stall cancel is not an answer.");
  assert.equal(
    toolOnly.error,
    sourceText("error.agent.turnStalled", { provider: "OpenCode" }),
    "A stalled turn with only a tool update after the cancel names the stall.",
  );

  const repeating = await open("opencode", OPENCODE_ACP_FLAVOR, join(root, "same-step.jsonl"));
  report.sameStep = {};
  for (const [step, stopped] of [
    ["empty:1x6", false],
    ["empty:7x1", true],
    ["empty:7x2", true],
    ["input:1x6", false],
    ["input:7x1", true],
    ["input:7x2", true],
    ["changing:1x12", false],
    ["changing:7x2", false],
    ["changing:10x1", true],
    ["changing:10x2", true],
    ["streamed:1x12", false],
    ["streamed:7x3", false],
    ["streamed:10x3", true],
    ["mixed:12x1", false],
    ["shell:12x1", false],
    ["reused:10x12", false],
  ] as const) {
    const repeatThread = await startThread(repeating, { cwd: workspace });
    const text = `same-step:${step}`;
    const { status, reply, error } = await runTurn(repeating, repeatThread, { text, timeoutMs: STALL_MS * 10 });
    report.sameStep[text] = { status, reply, error };
    assert.equal(status, stopped ? "failed" : "completed", `${text}: only a step that fails reply after reply stops.`);
    if (stopped) assert.equal(error, sourceText("error.agent.toolLoopStopped", { provider: "OpenCode" }));
    else assert.equal(reply, "Recovered answer", "The answer after failed steps that are no loop is kept.");
  }
  const reusedThread = await startThread(repeating, { cwd: workspace });
  for (const step of [...Array.from({ length: 8 }, () => "reused:1x1"), "reused:1x12"]) {
    const { status, error } = await runTurn(repeating, reusedThread, {
      text: `same-step:${step}`,
      timeoutMs: STALL_MS * 10,
    });
    report.sameStep[`earlier-turns:${step}`] = { status, reply: "", error };
    assert.equal(status, "completed", "Failed steps of earlier turns with the same call IDs do not count.");
  }

  const hermes = await open("hermes", HERMES_ACP_FLAVOR, join(root, "hermes.jsonl"));
  report.hermesStallNotice = [];
  for (const notice of ["notice-after-cancel", "translated-notice-after-cancel", "retry-notice-after-cancel"]) {
    const hermesThread = await startThread(hermes, { cwd: workspace });
    const noticed = await runTurn(hermes, hermesThread, { text: notice, timeoutMs: STALL_MS * 10 });
    report.hermesStallNotice.push({ notice, status: noticed.status, reply: noticed.reply, error: noticed.error });
    assert.equal(noticed.status, "failed", "A Hermes stop notice after a stall cancel does not complete the turn.");
    assert.equal(noticed.reply, "", "A Hermes stop notice after a stall cancel is not shown as the answer.");
    assert.equal(
      noticed.error,
      sourceText("error.agent.turnStalled", { provider: "Hermes" }),
      "A Hermes stop notice after a stall cancel leaves only the stall message.",
    );
  }

  const retrying = await open(
    "opencode",
    OPENCODE_ACP_FLAVOR,
    join(root, "retry.jsonl"),
    { FAKE_RETRY_MS: String(RETRY_MS), FAKE_RATE_RETRY_MS: String(RATE_RETRY_MS) },
    undefined,
    undefined,
    RETRY_STALL_MS,
  );
  const retryThread = await startThread(retrying, { cwd: workspace });
  const retried = await timed(() =>
    runTurn(retrying, retryThread, { text: "retry-once", timeoutMs: RETRY_STALL_MS * 10 }),
  );
  report.retry = { status: retried.value.status, reply: retried.value.reply, elapsedMs: retried.elapsedMs };
  assert.equal(retried.value.status, "completed", "A turn whose model retry comes after the plain limit goes on.");
  assert.equal(retried.value.reply, "ok", "The retried model's answer is the turn's answer.");
  assert.ok(retried.elapsedMs >= RETRY_MS * 2, "The turn waited for the retry and its answer.");

  const forever = await timed(() =>
    runTurn(retrying, retryThread, { text: "retry-forever", timeoutMs: RETRY_STALL_MS * 20 }),
  );
  report.retryForever = { status: forever.value.status, error: forever.value.error, elapsedMs: forever.elapsedMs };
  assert.equal(forever.value.status, "failed", "Retries with no answer fail the turn.");
  assert.equal(
    forever.value.error,
    sourceText("error.agent.turnStalled", { provider: "OpenCode" }),
    "Retries with no answer name the stall.",
  );
  assert.ok(forever.elapsedMs >= RETRY_MS * 2, "The first retry got the whole limit.");
  assert.ok(forever.elapsedMs < RETRY_MS * 4, "Later retries did not keep the turn open.");

  const rateThread = await startThread(retrying, { cwd: workspace });
  const rateProgress: string[] = [];
  const rateSignals: (string | null)[] = [];
  const noteRateProgress = (notification: AppServerNotification) => {
    if (notification.method === RATE_LIMIT_RETRY_METHOD && getString(notification.params, "threadId") === rateThread)
      rateSignals.push(getString(notification.params, "message"));
    if (notification.method !== "openbot/turn-progress" || getString(notification.params, "threadId") !== rateThread)
      return;
    const detail = getString(notification.params, "detail");
    if (detail) rateProgress.push(detail);
  };
  retrying.on("notification", noteRateProgress);
  const rateLimited = await timed(() =>
    runTurn(retrying, rateThread, { text: "retry-rate-limit", timeoutMs: RETRY_STALL_MS * 10 }),
  );
  retrying.off("notification", noteRateProgress);
  report.rateLimitRetry = {
    status: rateLimited.value.status,
    reply: rateLimited.value.reply,
    elapsedMs: rateLimited.elapsedMs,
    progress: rateProgress,
  };
  assert.deepEqual(
    rateProgress,
    [
      ...[1, 2, 3].map((attempt) =>
        sourceText("status.provider.modelRetryRateLimited", { provider: "OpenCode", attempt }),
      ),
      sourceText("status.provider.modelRetryRecovered"),
    ],
    "Each rate limit retry shows its status, and the answer after it shows the recovery.",
  );
  assert.deepEqual(
    rateSignals,
    Array.from({ length: 3 }, () =>
      sourceText("error.provider.opencodeRateLimited", { detail: "Rate limit exceeded" }),
    ),
    "Each rate limit retry asks for a backup model.",
  );
  assert.equal(rateLimited.value.status, "completed", "Rate limit retries keep the turn open.");
  assert.equal(rateLimited.value.reply, "ok", "The answer after the rate limit retries is the turn's answer.");
  assert.ok(
    rateLimited.elapsedMs >= RATE_RETRY_MS + RETRY_STALL_MS * 1.2,
    "The turn went on after the first retry's limit.",
  );

  const rateWait = await timed(() =>
    runTurn(retrying, rateThread, { text: "retry-rate-limit-wait", timeoutMs: RETRY_STALL_MS * 10 }),
  );
  report.rateLimitWait = { status: rateWait.value.status, reply: rateWait.value.reply, elapsedMs: rateWait.elapsedMs };
  assert.equal(rateWait.value.status, "completed", "A rate limit wait over the stall limit keeps the turn open.");
  assert.equal(rateWait.value.reply, "ok", "The answer after the rate limit wait is the turn's answer.");
  assert.ok(
    rateWait.elapsedMs > RETRY_STALL_MS * 1.2 * 2,
    "The announced wait was longer than the stall limit and the time to stop after it.",
  );

  for (const devinFlavor of [DEVIN_ACP_FLAVOR, customAgentFlavor("devin")]) {
    assert.equal(
      devinFlavor.turnStallMs,
      12 * 60_000,
      "Devin waits 12 minutes for a model that thinks or writes a long step without updates.",
    );
  }
  assert.ok(
    (MISTRAL_ACP_FLAVOR.turnStallMs ?? 0) > 12 * 60_000,
    "Mistral waits longer than Vibe's own 12 minutes for a first answer.",
  );
  const vibe = await open(
    "mistral",
    MISTRAL_ACP_FLAVOR,
    join(root, "vibe-retry.jsonl"),
    { FAKE_RATE_RETRY_MS: String(RATE_RETRY_MS) },
    undefined,
    undefined,
    RETRY_STALL_MS,
  );
  const vibeThread = await startThread(vibe, { cwd: workspace });
  const vibeProgress: string[] = [];
  const onVibeProgress = (notification: AppServerNotification) => {
    if (notification.method !== "openbot/turn-progress" || !isRecord(notification.params)) return;
    const detail = getString(notification.params, "detail");
    if (detail) vibeProgress.push(detail);
  };
  vibe.on("notification", onVibeProgress);
  const vibeRetried = await timed(() =>
    runTurn(vibe, vibeThread, { text: "vibe-retry", timeoutMs: RETRY_STALL_MS * 10 }),
  );
  vibe.off("notification", onVibeProgress);
  report.vibeRetry = {
    status: vibeRetried.value.status,
    reply: vibeRetried.value.reply,
    elapsedMs: vibeRetried.elapsedMs,
    progress: vibeProgress,
  };
  assert.equal(vibeRetried.value.status, "completed", "Vibe retry notices keep a Mistral turn open.");
  assert.equal(vibeRetried.value.reply, "ok", "The answer after the Vibe retries is the turn's answer.");
  assert.ok(vibeRetried.elapsedMs >= RETRY_STALL_MS * 2, "The turn went on past the limit while Vibe retried.");
  assert.ok(
    vibeProgress.includes(sourceText("status.provider.retryServerErrorAgain", { provider: "Mistral" })),
    "The chat says that Mistral tries again, with no attempt count.",
  );

  const endpoint = await open("opencode", OPENCODE_ACP_FLAVOR, join(root, "endpoint.jsonl"), {}, (modelId) =>
    modelId === "fake-alpha" ? { name: "My Lab", hasCredentials: false } : null,
  );
  const endpointThread = await startThread(endpoint, { cwd: workspace });
  const endpointStall = await runTurn(endpoint, endpointThread, { text: "hang", timeoutMs: STALL_MS * 10 });
  report.endpointStall = { status: endpointStall.status, error: endpointStall.error };
  assert.equal(endpointStall.status, "failed", "A silent endpoint turn fails.");
  assert.equal(
    endpointStall.error,
    sourceText("error.agent.turnStalled", { provider: "My Lab" }),
    "A stall on a custom endpoint names the endpoint.",
  );

  const closedUrl = await closedEndpointUrl();
  const unreachable = await open(
    "opencode",
    OPENCODE_ACP_FLAVOR,
    join(root, "unreachable-endpoint.jsonl"),
    {},
    () => ({
      name: "My Lab",
      hasCredentials: false,
      stallMs: STALL_MS * 10,
      answers: acceptsConnections(closedUrl, 1_000),
    }),
    undefined,
    STALL_MS,
    ["acp"],
    undefined,
    ENDPOINT_CHECK_MS,
  );
  let unreachableCause: string | null = null;
  unreachable.on("notification", ({ method, params }: AppServerNotification) => {
    if (method === "error") unreachableCause = getString(params, "causeCode") ?? null;
  });
  const unreachableThread = await startThread(unreachable, { cwd: workspace });
  const unreachableTurn = await timed(() =>
    runTurn(unreachable, unreachableThread, { text: "hang", timeoutMs: STALL_MS * 20 }),
  );
  report.unreachableEndpoint = {
    status: unreachableTurn.value.status,
    error: unreachableTurn.value.error,
    cause: unreachableCause,
    elapsedMs: unreachableTurn.elapsedMs,
  };
  assert.equal(unreachableTurn.value.status, "failed", "A turn to an endpoint that cannot be reached fails.");
  assert.equal(
    unreachableTurn.value.error,
    sourceText("error.agent.endpointUnreachable", { provider: "My Lab" }),
    "The error says that the endpoint cannot be reached and names it.",
  );
  assert.equal(unreachableCause, "network", "A backup model can take the turn, as for each connection failure.");
  assert.ok(unreachableTurn.elapsedMs < STALL_MS * 10, "The turn ended before the endpoint's silence limit.");

  const reachable = await listeningServer();
  const slow = await open(
    "opencode",
    OPENCODE_ACP_FLAVOR,
    join(root, "slow-endpoint.jsonl"),
    { FAKE_QUIET_MS: String(STALL_MS * 2) },
    () => ({
      name: "My Lab",
      hasCredentials: false,
      stallMs: STALL_MS * 10,
      answers: acceptsConnections(reachable.url, 1_000),
    }),
    undefined,
    STALL_MS,
    ["acp"],
    undefined,
    ENDPOINT_CHECK_MS,
  );
  const slowThread = await startThread(slow, { cwd: workspace });
  const slowTurn = await timed(() => runTurn(slow, slowThread, { text: "quiet", timeoutMs: STALL_MS * 10 }));
  report.slowEndpoint = { status: slowTurn.value.status, reply: slowTurn.value.reply, elapsedMs: slowTurn.elapsedMs };
  assert.equal(slowTurn.value.status, "completed", "A slow endpoint turn is not ended at the agent's limit.");
  assert.equal(slowTurn.value.reply, "working, done", "The slow endpoint's answer is complete.");
  assert.ok(slowTurn.elapsedMs >= STALL_MS * 2, "The endpoint was silent for longer than the agent's limit.");

  const hermesLimit = HERMES_ACP_FLAVOR.turnStallMs;
  assert.ok(hermesLimit && hermesLimit > 10 * 60_000, "Hermes can finish ten minutes of silent compression.");
  assert.equal(customAgentFlavor("hermes").turnStallMs, hermesLimit, "A custom Hermes agent has the same limit.");

  for (const flavor of [
    COPILOT_ACP_FLAVOR,
    ...["copilot", "codebuddy", "omp", "kimi", "kiro-cli", "droid", "opencode", "agy"].map((command) =>
      customAgentFlavor(command),
    ),
  ])
    assert.equal(flavor.turnStallMs, 15 * 60_000, "Copilot and custom agents wait 15 minutes for a silent model.");
  assert.equal(customAgentFlavor("devin").turnStallMs, DEVIN_ACP_FLAVOR.turnStallMs, "A custom Devin keeps its limit.");
  assert.equal(
    customAgentFlavor("cursor-agent").turnStallMs,
    CURSOR_ACP_FLAVOR.turnStallMs,
    "A custom Cursor keeps its limit.",
  );

  report.longHeaderModels = [];
  for (const modelId of ["opencode-go/deepseek-v4.1-flash", "openrouter/google/gemini-4-argon/high"]) {
    const longLog = join(root, `long-header-${report.longHeaderModels.length}.jsonl`);
    const longClient = await open("opencode", OPENCODE_ACP_FLAVOR, longLog, {
      FAKE_MODEL_ID: modelId,
      FAKE_QUIET_MS: String(LONG_HEADER_QUIET_MS),
    });
    const longThread = await startThread(longClient, { cwd: workspace });
    const quiet = await runTurn(longClient, longThread, { text: "quiet", timeoutMs: STALL_MS * 10 });
    const cancels = (await readJsonl<LogEntry>(longLog)).filter((entry) => entry.event === "cancel").length;
    const hung = await timed(() =>
      runTurn(longClient, longThread, { text: "confirm-cancel", timeoutMs: STALL_MS * 10 }),
    );
    report.longHeaderModels.push({
      modelId,
      quietStatus: quiet.status,
      quietCancels: cancels,
      hangStatus: hung.value.status,
      hangError: hung.value.error,
      hangElapsedMs: hung.elapsedMs,
    });
    assert.equal(quiet.status, "completed", `A ${modelId} turn is not ended at the plain limit.`);
    assert.equal(cancels, 0, `OpenBot does not cancel a ${modelId} turn that is silent past the plain limit.`);
    assert.equal(hung.value.status, "failed", `A silent ${modelId} turn still fails.`);
    assert.equal(
      hung.value.error,
      sourceText("error.agent.turnStalled", { provider: "OpenCode" }),
      `A silent ${modelId} turn names the stall.`,
    );
    assert.ok(hung.elapsedMs >= STALL_MS * 2 * 1.2, `A silent ${modelId} turn gets OpenCode's long header wait.`);
  }

  const slowFlavor = await open(
    "hermes",
    { ...HERMES_ACP_FLAVOR, turnStallMs: STALL_MS * 3 },
    join(root, "slow-flavor.jsonl"),
    { FAKE_QUIET_MS: String(STALL_MS * 2) },
    undefined,
    undefined,
    null,
  );
  const slowFlavorThread = await startThread(slowFlavor, { cwd: workspace });
  const slowQuiet = await runTurn(slowFlavor, slowFlavorThread, { text: "quiet", timeoutMs: STALL_MS * 10 });
  const slowHang = await timed(() => runTurn(slowFlavor, slowFlavorThread, { text: "hang", timeoutMs: STALL_MS * 10 }));
  report.slowFlavor = {
    quietStatus: slowQuiet.status,
    hangStatus: slowHang.value.status,
    hangElapsedMs: slowHang.elapsedMs,
  };
  assert.equal(
    slowQuiet.status,
    "completed",
    "A turn of a flavor with a longer limit is not ended at the plain limit.",
  );
  assert.equal(slowHang.value.status, "failed", "A silent prompt of that flavor still fails.");
  assert.equal(
    slowHang.value.error,
    sourceText("error.agent.turnStalled", { provider: "Hermes" }),
    "A silent prompt of that flavor names the stall.",
  );
  assert.ok(slowHang.elapsedMs >= STALL_MS * 3, "The silent prompt was ended at the flavor's limit, not before.");

  report.cursorWait = [];
  for (const [provider, flavor] of [
    ["cursor", CURSOR_ACP_FLAVOR],
    ["cline", customAgentFlavor("cursor-agent")],
  ] as const) {
    assert.equal(flavor.turnStallMs, 30 * 60_000, "Cursor can wait 30 minutes for a background job without updates.");
    const cursorLog = join(root, `${provider}-hidden-wait.jsonl`);
    const cursor = await open(
      provider,
      { ...flavor, turnStallMs: STALL_MS * 3 },
      cursorLog,
      { FAKE_QUIET_MS: String(STALL_MS * 2) },
      undefined,
      undefined,
      null,
    );
    const cursorThread = await startThread(cursor, { cwd: workspace });
    const waited = await timed(() => runTurn(cursor, cursorThread, { text: "hidden-wait", timeoutMs: STALL_MS * 10 }));
    const waitCancels = (await readJsonl<LogEntry>(cursorLog)).filter((entry) => entry.event === "cancel").length;
    const hung = await timed(() => runTurn(cursor, cursorThread, { text: "hang", timeoutMs: STALL_MS * 10 }));
    report.cursorWait.push({
      provider,
      waitStatus: waited.value.status,
      waitReply: waited.value.reply,
      waitCancels,
      waitElapsedMs: waited.elapsedMs,
      hangStatus: hung.value.status,
      hangError: hung.value.error,
      hangElapsedMs: hung.elapsedMs,
    });
    assert.equal(waited.value.status, "completed", "A Cursor turn that waits for a background job is not ended.");
    assert.equal(waited.value.reply, "job done", "The answer after the wait is the turn's answer.");
    assert.equal(waitCancels, 0, "OpenBot does not cancel a Cursor turn that waits for a background job.");
    assert.equal(hung.value.status, "failed", "A Cursor turn that hangs still fails.");
    assert.equal(
      hung.value.error,
      sourceText("error.agent.turnStalled", { provider: provider === "cursor" ? "Cursor" : "Cline" }),
      "A Cursor turn that hangs names the stall.",
    );
    assert.ok(hung.elapsedMs >= STALL_MS * 3, "The turn that hangs ends at the Cursor limit, not before.");
  }

  const [localCompaction, hostedCompaction] = await Promise.all([
    silentCompaction(true, workspace),
    silentCompaction(false, workspace),
  ]);
  report.openCodeCompaction = { local: localCompaction, hosted: hostedCompaction };
  assert.equal(localCompaction, "completed", "A silent compaction on a local model is not ended at the plain limit.");
  assert.equal(hostedCompaction, "failed", "A silent compaction on a hosted model ends at the plain limit.");

  const grok = await open("grok", GROK_ACP_FLAVOR, join(root, "grok-compaction.jsonl"), {
    FAKE_COMPACT_MS: String(STALL_MS * 3),
  });
  const compactionStatuses: string[] = [];
  const compactionNoticeLimits: (number | null)[] = [];
  let grokTurnId = "";
  grok.on("notification", (notification: AppServerNotification) => {
    if (notification.method === "turn/started")
      grokTurnId = getString(getRecord(notification.params, "turn"), "id") ?? "";
    if (notification.method !== "openbot/context-compaction") return;
    compactionStatuses.push(getString(notification.params, "status") ?? "");
    const threadId = getString(notification.params, "threadId") ?? "";
    compactionNoticeLimits.push(grok.turnSilence?.(threadId, grokTurnId)?.noticeAfterMs ?? null);
  });
  const grokThread = await startThread(grok, { cwd: workspace });
  const compacted = await timed(() => runTurn(grok, grokThread, { text: "compact-slow", timeoutMs: STALL_MS * 10 }));
  const failedThread = await startThread(grok, { cwd: workspace });
  const compactionFailed = await timed(() =>
    runTurn(grok, failedThread, { text: "compact-fail-hang", timeoutMs: STALL_MS * 10 }),
  );
  report.grokCompaction = {
    slowStatus: compacted.value.status,
    slowReply: compacted.value.reply,
    slowElapsedMs: compacted.elapsedMs,
    failedStatus: compactionFailed.value.status,
    failedError: compactionFailed.value.error,
    failedElapsedMs: compactionFailed.elapsedMs,
    statuses: compactionStatuses,
    noticeLimits: compactionNoticeLimits,
  };
  assert.equal(compacted.value.status, "completed", "A Grok turn is not ended while Grok compacts its context.");
  assert.equal(compacted.value.reply, "ok", "The answer after the compaction is the turn's answer.");
  assert.ok(compacted.elapsedMs >= STALL_MS * 3, "The compaction was silent for longer than the plain limit.");
  assert.equal(compactionFailed.value.status, "failed", "A silent Grok turn after a failed compaction still fails.");
  assert.equal(
    compactionFailed.value.error,
    sourceText("error.agent.turnStalled", { provider: "Grok" }),
    "A silent turn after a failed compaction names the stall.",
  );
  assert.ok(
    compactionFailed.elapsedMs < STALL_MS * 3 + STALL_MS * 3,
    "The plain limit applies again after the compaction fails.",
  );
  assert.deepEqual(
    compactionStatuses,
    ["running", "completed", "running", "failed"],
    "Grok's compaction notices show as context compaction.",
  );
  const [slowLimit, completedLimit, failingLimit, failedLimit] = compactionNoticeLimits;
  assert.deepEqual(
    [slowLimit, failingLimit],
    [5 * 60_000, 5 * 60_000],
    "A silent compaction shows the no-answer notice after 5 minutes.",
  );
  assert.equal(failedLimit, 2 * 60_000, "The usual notice limit applies after a failed compaction.");
  assert.notEqual(completedLimit, 5 * 60_000, "The compaction limit ends with the compaction.");

  const tool = await timed(() => runTurn(client, thread, { text: "tool" }));
  report.tool = { status: tool.value.status, elapsedMs: tool.elapsedMs };
  assert.equal(tool.value.status, "completed", "A long tool call does not stall the turn.");
  assert.ok(tool.elapsedMs >= TOOL_MS, "The tool call ran for its whole time.");

  const openToolLog = join(root, "opencode-open-tool.jsonl");
  const openToolClient = await open("opencode", { ...OPENCODE_ACP_FLAVOR, openToolStallMs: TOOL_MS * 2 }, openToolLog);
  const openToolThread = await startThread(openToolClient, { cwd: workspace });
  const longTool = await runTurn(openToolClient, openToolThread, { text: "tool" });
  const openTool = await timed(() =>
    runTurn(openToolClient, openToolThread, { text: "tool-hang", timeoutMs: TOOL_MS * 10 }),
  );
  report.openTool = {
    longToolStatus: longTool.status,
    hangStatus: openTool.value.status,
    error: openTool.value.error,
    elapsedMs: openTool.elapsedMs,
  };
  assert.equal(longTool.status, "completed", "A tool call shorter than the open tool limit still completes.");
  assert.equal(openTool.value.status, "failed", "A tool call that never ends fails the turn.");
  assert.equal(
    openTool.value.error,
    sourceText("error.agent.stepStalled", { detail: sourceText("status.agent.informationGathering") }),
    "A tool call that never ends names the open step, not the model.",
  );
  assert.ok(openTool.elapsedMs >= TOOL_MS * 2, "The open tool call was ended at the open tool limit, not before.");
  assert.ok(openTool.elapsedMs < TOOL_MS * 6, "The open tool call did not hold the turn much past its limit.");

  const commandLog = join(root, "opencode-open-command.jsonl");
  const commandClient = await open("opencode", { ...OPENCODE_ACP_FLAVOR, openToolStallMs: STALL_MS }, commandLog);
  const openCommandTurn = async (text: string) => {
    const turn = await timed(async () =>
      runTurn(commandClient, await startThread(commandClient, { cwd: workspace }), { text, timeoutMs: TOOL_MS * 10 }),
    );
    return [text, { status: turn.value.status, elapsedMs: turn.elapsedMs }] as const;
  };
  const stopOpenCommand = async () => {
    const commandThread = await startThread(commandClient, { cwd: workspace });
    const running = timed(() =>
      runTurn(commandClient, commandThread, { text: "open-steps:command", timeoutMs: TOOL_MS * 10 }),
    );
    await new Promise((settle) => setTimeout(settle, TOOL_MS));
    await runCauseEffect(commandClient.request("turn/interrupt", { threadId: commandThread }, (value) => value));
    return running;
  };
  const [completedCommands, endedSteps, stoppedCommand] = await Promise.all([
    Promise.all(["tool", "code-command"].map(openCommandTurn)),
    Promise.all(["open-steps:unstarted-command", "open-steps:code-app", "open-steps:command+app"].map(openCommandTurn)),
    stopOpenCommand(),
  ]);
  report.openCommand = {
    completed: Object.fromEntries(completedCommands),
    ended: Object.fromEntries(endedSteps),
    stopStatus: stoppedCommand.value.status,
    stoppedAfterMs: stoppedCommand.elapsedMs,
  };
  for (const [name, turn] of completedCommands) {
    assert.equal(turn.status, "completed", `A command that runs past the open tool limit completes (${name}).`);
    assert.ok(turn.elapsedMs >= TOOL_MS, `The command ran for its whole time (${name}).`);
  }
  for (const [name, turn] of endedSteps)
    assert.equal(turn.status, "failed", `A step that is not a running command keeps the open tool limit (${name}).`);
  assert.equal(stoppedCommand.value.status, "interrupted", "Stop ends a command that hangs.");
  assert.ok(stoppedCommand.elapsedMs >= TOOL_MS, "Only Stop ended the command that hangs.");

  const stopThread = await startThread(client, { cwd: workspace });
  const stopping = timed(() => runTurn(client, stopThread, { text: "hang", timeoutMs: 30_000 }));
  await waitForEntry(
    log,
    (entry) => entry.event === "prompt" && entry.text === "hang" && entry.sessionId !== sessionId,
  );
  await runCauseEffect(client.request("turn/interrupt", { threadId: stopThread }, (value) => value));
  const stopped = await stopping;
  const afterStop = await runTurn(client, stopThread);
  report.stop = { status: stopped.value.status, elapsedMs: stopped.elapsedMs, next: afterStop.status };
  assert.equal(stopped.value.status, "interrupted", "A stopped turn ends as interrupted, not as a stall.");
  assert.equal(afterStop.status, "completed", "A turn after the stop completes.");

  let deltaAt = 0;
  const onDelta = (notification: AppServerNotification) => {
    if (notification.method === "item/agentMessage/delta" && deltaAt === 0) deltaAt = Date.now();
  };
  client.on("notification", onDelta);
  const streamed = await timed(() => runTurn(client, thread, { text: "stream" }));
  client.off("notification", onDelta);
  const completedAt = Date.now();
  const deltaBeforeCompletion = deltaAt > 0 && completedAt - deltaAt >= CHUNK_GAP_MS / 2;
  report.stream = { deltaBeforeCompletion, reply: streamed.value.reply };
  assert.equal(streamed.value.status, "completed", "The streamed turn completes.");
  assert.equal(deltaBeforeCompletion, true, "Answer text streams before the prompt answers.");
  assert.equal(streamed.value.reply, "first part, second part", "The streamed answer is complete once.");

  const antigravityLog = join(root, "antigravity.jsonl");
  const antigravity = await open("antigravity", ANTIGRAVITY_ACP_FLAVOR, antigravityLog);
  const antigravityThread = await startThread(antigravity, { cwd: workspace });
  let antigravityEnded = false;
  const antigravityTurn = runTurn(antigravity, antigravityThread, { text: "hang", timeoutMs: 30_000 }).finally(() => {
    antigravityEnded = true;
  });
  await waitForEntry(antigravityLog, (entry) => entry.event === "prompt" && entry.text === "hang");
  await new Promise((settle) => setTimeout(settle, STALL_MS * 3));
  const antigravityStalled = antigravityEnded;
  await runCauseEffect(antigravity.request("turn/interrupt", { threadId: antigravityThread }, (value) => value));
  const antigravityStop = await antigravityTurn;
  report.antigravity = { stalled: antigravityStalled, stopStatus: antigravityStop.status };
  assert.equal(antigravityStalled, false, "A silent Antigravity prompt is not ended as stalled.");
  assert.equal(antigravityStop.status, "interrupted", "A stop still ends the Antigravity turn.");

  const silentFlavor: AcpFlavor = { ...ANTIGRAVITY_ACP_FLAVOR, silentTurnLimitMs: STALL_MS * 2 };
  const silentLog = join(root, "antigravity-silent.jsonl");
  const silent = await open("antigravity", silentFlavor, silentLog);
  const silentThread = await startThread(silent, { cwd: workspace });
  const silentTurn = await timed(() => runTurn(silent, silentThread, { text: "hang", timeoutMs: STALL_MS * 20 }));
  report.antigravitySilent = {
    status: silentTurn.value.status,
    error: silentTurn.value.error,
    elapsedMs: silentTurn.elapsedMs,
  };
  assert.equal(silentTurn.value.status, "failed", "A silent Antigravity prompt ends at its silent limit.");
  assert.ok(silentTurn.elapsedMs >= STALL_MS * 2, "The silent prompt is not ended before its silent limit.");

  const busyCheckLog = join(root, "antigravity-busy-check.jsonl");
  const busyCheck = await open(
    "antigravity",
    ANTIGRAVITY_ACP_FLAVOR,
    busyCheckLog,
    { FAKE_CHECK: "busy" },
    undefined,
    undefined,
    STALL_MS,
    ["acp"],
    STALL_MS,
  );
  const busyCheckThread = await startThread(busyCheck, { cwd: workspace });
  const busyCheckKept = new Promise<void>((settle) => {
    busyCheck.on("diagnostic", (message: string) => {
      if (message.includes("keeping its process")) settle();
    });
  });
  let busyCheckEnded = false;
  const busyCheckTurn = runTurn(busyCheck, busyCheckThread, { text: "hang", timeoutMs: STALL_MS * 20 }).finally(() => {
    busyCheckEnded = true;
  });
  await busyCheckKept;
  const busyCheckEndedBeforeStop = busyCheckEnded;
  await runCauseEffect(busyCheck.request("turn/interrupt", { threadId: busyCheckThread }, (value) => value));
  const busyCheckStop = await busyCheckTurn;
  report.antigravityBusyCheck = {
    endedBeforeStop: busyCheckEndedBeforeStop,
    checks: (await readJsonl<LogEntry>(busyCheckLog)).filter((entry) => entry.event === "check").length,
    stopStatus: busyCheckStop.status,
  };
  assert.ok(report.antigravityBusyCheck.checks >= 1, "OpenBot checks the silent Antigravity session.");
  assert.equal(busyCheckEndedBeforeStop, false, "A session process that still writes output is kept.");
  assert.equal(busyCheckStop.status, "interrupted", "A stop still ends the turn of the busy session.");

  report.antigravityHungCheck = [];
  for (const mode of ["hang", "noisy"] as const) {
    const hungCheck = await open(
      "antigravity",
      ANTIGRAVITY_ACP_FLAVOR,
      join(root, `antigravity-${mode}-check.jsonl`),
      { FAKE_CHECK: mode },
      undefined,
      undefined,
      STALL_MS,
      ["acp"],
      STALL_MS,
    );
    const hungCheckThread = await startThread(hungCheck, { cwd: workspace });
    const hungCheckTurn = await timed(() =>
      runTurn(hungCheck, hungCheckThread, { text: "hang", timeoutMs: STALL_MS * 20 }),
    );
    report.antigravityHungCheck.push({
      mode,
      status: hungCheckTurn.value.status,
      error: hungCheckTurn.value.error,
      elapsedMs: hungCheckTurn.elapsedMs,
    });
    assert.equal(
      hungCheckTurn.value.status,
      "failed",
      `A session process that does not answer and sends no ACP message is ended (${mode}).`,
    );
    assert.equal(
      hungCheckTurn.value.error,
      sourceText("error.provider.acpUnresponsive", { provider: "Gemini" }),
      "The failure says that Gemini did not answer.",
    );
  }

  const openStepFlavor: AcpFlavor = { ...silentFlavor, openToolStallMs: TOOL_MS * 2 };
  const openStep = await open("antigravity", openStepFlavor, join(root, "antigravity-open-step.jsonl"));
  const openStepThread = await startThread(openStep, { cwd: workspace });
  const longStep = await runTurn(openStep, openStepThread, { text: "tool" });
  const hungStep = await timed(() => runTurn(openStep, openStepThread, { text: "tool-hang", timeoutMs: TOOL_MS * 10 }));
  report.antigravityOpenStep = {
    longStepStatus: longStep.status,
    hangStatus: hungStep.value.status,
    error: hungStep.value.error,
    elapsedMs: hungStep.elapsedMs,
  };
  assert.equal(longStep.status, "completed", "An Antigravity step longer than the silent limit still completes.");
  assert.equal(hungStep.value.status, "failed", "An Antigravity step that never ends fails the turn.");
  assert.equal(
    hungStep.value.error,
    sourceText("error.agent.stepStalled", { detail: sourceText("status.agent.informationGathering") }),
    "An Antigravity step that never ends names the open step, not the model.",
  );
  assert.ok(
    hungStep.elapsedMs >= TOOL_MS * 2,
    "The open Antigravity step was ended at the open tool limit, not before.",
  );

  const commandLimitMs = TOOL_MS * 2;
  const awaitedFlavor: AcpFlavor = {
    ...silentFlavor,
    openToolStallMs: STALL_MS * 2,
    awaitedCommandStallMs: commandLimitMs,
  };
  const awaited = await open("antigravity", awaitedFlavor, join(root, "antigravity-command.jsonl"));
  const awaitedTurn = async (text: string): Promise<[string, StepEnd]> => {
    const awaitedThread = await startThread(awaited, { cwd: workspace });
    const turn = await timed(() => runTurn(awaited, awaitedThread, { text, timeoutMs: TOOL_MS * 10 }));
    return [text, { status: turn.value.status, error: turn.value.error, elapsedMs: turn.elapsedMs }];
  };
  const [longCommand, hungCommands, otherSteps] = await Promise.all([
    awaitedTurn("tool"),
    Promise.all(["open-steps:command", "open-steps:daemon+command"].map(awaitedTurn)),
    Promise.all(
      ["open-steps:daemon", "open-steps:unstarted-command", "open-steps:app", "open-steps:command+app"].map(
        awaitedTurn,
      ),
    ),
  ]);
  report.antigravityCommand = Object.fromEntries([longCommand, ...hungCommands, ...otherSteps]);
  assert.equal(longCommand[1].status, "completed", "A Gemini command that runs past the open tool limit completes.");
  for (const [name, turn] of hungCommands) {
    assert.equal(turn.status, "failed", `A Gemini command that never ends fails the turn (${name}).`);
    assert.equal(
      turn.error,
      sourceText("error.agent.stepStalled", { detail: sourceText("status.agent.commandRunningUnnamed") }),
      `The failure names the command (${name}).`,
    );
    assert.ok(turn.elapsedMs >= commandLimitMs, `The command had the longer limit (${name}).`);
  }
  for (const [name, turn] of otherSteps) {
    assert.equal(turn.status, "failed", `A step that Gemini does not wait for as a command fails the turn (${name}).`);
    assert.ok(turn.elapsedMs < commandLimitMs, `The step kept the open tool limit (${name}).`);
  }

  const geminiDir = join(root, "gemini");
  const agyLogs = join(geminiDir, "antigravity-acp", "log");
  await mkdir(agyLogs, { recursive: true });
  const loggedLog = join(root, "antigravity-logged.jsonl");
  const logged = await open("antigravity", silentFlavor, loggedLog, {}, undefined, undefined, STALL_MS, [
    "acp",
    `--gemini-dir=${geminiDir}`,
    "--app-data-dir=antigravity-acp",
  ]);
  const loggedThread = await startThread(logged, { cwd: workspace });
  const loggedTurn = timed(() => runTurn(logged, loggedThread, { text: "hang", timeoutMs: STALL_MS * 20 }));
  await waitForEntry(loggedLog, (entry) => entry.event === "prompt" && entry.text === "hang");
  const prompt = (await readJsonl<LogEntry>(loggedLog)).find((entry) => entry.event === "prompt");
  await writeFile(
    join(agyLogs, "acp-server.log"),
    [
      `I1123 10:00:00.000000 server.go:10] Sending user message to conversation ${prompt?.sessionId ?? ""}`,
      "E1123 10:00:01.000000 executor.go:20] agent executor error: Error 502, Message: Bad Gateway, Status: 502 Bad Gateway, Details: []",
      "I1123 10:00:02.000000 server.go:10] Sending user message to conversation other-session",
      "E1123 10:00:03.000000 executor.go:20] agent executor error: Error 429, Message: Resource exhausted, Status: 429 Too Many Requests, Details: []",
      "",
    ].join("\n"),
  );
  const loggedEnd = await loggedTurn;
  report.antigravityLogged = {
    status: loggedEnd.value.status,
    error: loggedEnd.value.error,
    elapsedMs: loggedEnd.elapsedMs,
  };
  assert.equal(loggedEnd.value.status, "failed", "A silent prompt with a logged error ends at its silent limit.");
  assert.equal(
    loggedEnd.value.error,
    sourceText("error.provider.antigravityServiceFailure", { detail: "Bad Gateway" }),
    "The turn shows its own error from the agy log, not a generic stall or the error of another session.",
  );

  const antigravityHarness = ANTIGRAVITY_ACP_FLAVOR.sdkHarness;
  assert.ok(antigravityHarness, "Antigravity has an SDK harness.");
  const forbiddenFlavor: AcpFlavor = {
    ...silentFlavor,
    sdkHarness: {
      ...antigravityHarness,
      silentFailure: () =>
        "agent executor error: HTTP 403 Forbidden: Your client does not have permission to get URL /v1beta/models/e2e from this server.",
    },
  };
  const forbidden = await open("antigravity", forbiddenFlavor, join(root, "antigravity-forbidden.jsonl"));
  const forbiddenThread = await startThread(forbidden, { cwd: workspace });
  const forbiddenErrors: { causeCode: unknown; httpStatus: unknown }[] = [];
  forbidden.on("notification", (notification: AppServerNotification) => {
    if (notification.method === "error" && isRecord(notification.params))
      forbiddenErrors.push({ causeCode: notification.params.causeCode, httpStatus: notification.params.httpStatus });
  });
  const forbiddenTurn = await runTurn(forbidden, forbiddenThread, { text: "hang", timeoutMs: STALL_MS * 20 });
  report.antigravityLoggedForbidden = {
    status: forbiddenTurn.status,
    errors: forbiddenErrors,
  };
  assert.deepEqual(
    report.antigravityLoggedForbidden,
    { status: "failed", errors: [{ causeCode: "permission", httpStatus: 403 }] },
    "A silent prompt with a logged 403 tells the failover check that the provider refused the request.",
  );

  const firstLog = join(root, "antigravity-first.jsonl");
  const first = await open(
    "antigravity",
    ANTIGRAVITY_ACP_FLAVOR,
    firstLog,
    { FAKE_RESUME: "1", FAKE_QUIET_MS: String(FIRST_UPDATE_MS * 3) },
    undefined,
    FIRST_UPDATE_MS,
  );
  const lostThread = await startThread(first, { cwd: workspace });
  const lostSession = lostThread.split(":").at(-1);
  const lost = await runTurn(first, lostThread, { text: "hang-once", timeoutMs: FIRST_UPDATE_MS * 10 });
  const lostEntries = (await readJsonl<LogEntry>(firstLog)).filter((entry) => entry.sessionId === lostSession);
  report.lostPrompt = {
    status: lost.status,
    reply: lost.reply,
    prompts: lostEntries.filter((entry) => entry.event === "prompt").length,
    cancels: lostEntries.filter((entry) => entry.event === "cancel").length,
    resumes: lostEntries.filter((entry) => entry.event === "session/resume").length,
  };
  assert.equal(lost.status, "completed", "A lost Antigravity prompt completes when it is sent again.");
  assert.equal(lost.reply, "ok", "The answer to the prompt sent again is the turn's answer.");
  assert.equal(report.lostPrompt.prompts, 2, "The lost prompt is sent again once.");
  assert.equal(report.lostPrompt.cancels, 1, "The lost prompt is cancelled before it is sent again.");
  assert.equal(report.lostPrompt.resumes, 1, "The session is resumed before the prompt is sent again.");

  const twiceThread = await startThread(first, { cwd: workspace });
  const freshSessionErrors: unknown[] = [];
  const noteFreshSession = (notification: AppServerNotification) => {
    if (notification.method === "error" && getString(notification.params, "threadId") === twiceThread)
      freshSessionErrors.push(isRecord(notification.params) ? notification.params.freshSession : undefined);
  };
  first.on("notification", noteFreshSession);
  const twice = await timed(() => runTurn(first, twiceThread, { text: "hang", timeoutMs: FIRST_UPDATE_MS * 20 }));
  first.off("notification", noteFreshSession);
  const afterTwice = await runTurn(first, twiceThread);
  report.lostTwice = {
    status: twice.value.status,
    error: twice.value.error,
    elapsedMs: twice.elapsedMs,
    next: afterTwice.status,
    freshSession: freshSessionErrors,
  };
  assert.deepEqual(freshSessionErrors, [true], "The failure asks for a fresh session.");
  assert.equal(twice.value.status, "failed", "A prompt that is silent twice fails the turn.");
  assert.equal(
    twice.value.error,
    sourceText("error.agent.turnStalled", { provider: "Gemini" }),
    "The failure tells the user to send the message again.",
  );
  assert.ok(twice.elapsedMs >= FIRST_UPDATE_MS * 2, "Each prompt gets the whole limit.");
  assert.equal(afterTwice.status, "completed", "The next prompt after the failure completes.");

  const quietThread = await startThread(first, { cwd: workspace });
  const quietSession = quietThread.split(":").at(-1);
  const quiet = await runTurn(first, quietThread, { text: "quiet", timeoutMs: FIRST_UPDATE_MS * 20 });
  report.quiet = {
    status: quiet.status,
    reply: quiet.reply,
    prompts: (await readJsonl<LogEntry>(firstLog)).filter(
      (entry) => entry.event === "prompt" && entry.sessionId === quietSession,
    ).length,
  };
  assert.equal(quiet.status, "completed", "A quiet prompt after its first update completes.");
  assert.equal(quiet.reply, "working, done", "The quiet prompt's answer is whole.");
  assert.equal(report.quiet.prompts, 1, "A quiet prompt is not sent again.");

  const slowResumeLog = join(root, "antigravity-slow-resume.jsonl");
  const slowResume = await open(
    "antigravity",
    ANTIGRAVITY_ACP_FLAVOR,
    slowResumeLog,
    { FAKE_RESUME: "1", FAKE_RESUME_DELAY_MS: String(FIRST_UPDATE_MS * 2) },
    undefined,
    FIRST_UPDATE_MS * 3,
    STALL_MS,
    ["acp"],
    FIRST_UPDATE_MS,
  );
  const slowResumeThread = await startThread(slowResume, { cwd: workspace });
  const slowResumed = await runTurn(slowResume, slowResumeThread, {
    text: "hang-once",
    timeoutMs: FIRST_UPDATE_MS * 20,
  });
  report.slowResume = {
    status: slowResumed.status,
    reply: slowResumed.reply,
    resumes: (await readJsonl<LogEntry>(slowResumeLog)).filter((entry) => entry.event === "session/resume").length,
  };
  assert.equal(slowResumed.status, "completed", "A resume that is slower than a request still continues the prompt.");
  assert.equal(slowResumed.reply, "ok", "The prompt sent after the slow resume answers.");
  assert.equal(report.slowResume.resumes, 1, "The session is resumed once.");

  const noLoadLog = join(root, "no-load.jsonl");
  const noLoad = await open("cline", {}, noLoadLog, { FAKE_NO_LOAD: "1" });
  const noLoadThread = await startThread(noLoad, { cwd: workspace });
  const noLoadTurn = runTurn(noLoad, noLoadThread, { text: "hang", timeoutMs: 30_000 });
  await waitForEntry(noLoadLog, (entry) => entry.event === "prompt" && entry.text === "hang");
  const sessionsBefore = (await readJsonl<LogEntry>(noLoadLog)).filter((entry) => entry.event === "session/new").length;
  await runCauseEffect(noLoad.request("turn/interrupt", { threadId: noLoadThread }, (value) => value));
  const noLoadStop = await noLoadTurn;
  const noLoadNext = await runTurn(noLoad, noLoadThread);
  const noLoadEntries = await readJsonl<LogEntry>(noLoadLog);
  report.noLoad = {
    stopStatus: noLoadStop.status,
    next: noLoadNext.status,
    sessionsOpened: noLoadEntries.filter((entry) => entry.event === "session/new").length - sessionsBefore,
    loads: noLoadEntries.filter((entry) => entry.event === "session/load" || entry.event === "session/resume").length,
  };
  assert.equal(noLoadStop.status, "interrupted", "A stop ends the turn of an agent that cannot load sessions.");
  assert.equal(noLoadNext.status, "completed", "The next turn of that agent completes.");
  assert.equal(report.noLoad.sessionsOpened, 0, "The agent keeps its session.");
  assert.equal(report.noLoad.loads, 0, "OpenBot does not try to open the session again.");

  const silentNew = await open("cline", {}, join(root, "silent-new.jsonl"), { FAKE_SILENT_NEW: "1" });
  const silentStart = await timed(() =>
    startThread(silentNew, { cwd: workspace }).then(
      () => "",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    ),
  );
  report.silentNew = { error: silentStart.value, elapsedMs: silentStart.elapsedMs };
  assert.equal(
    silentStart.value,
    sourceText("error.provider.acpUnresponsive", { provider: "Cline" }),
    "A session start that the agent never answers fails after the stall limit.",
  );
  assert.ok(silentStart.elapsedMs >= STALL_MS, "The session start waits for the stall limit first.");

  const customHermes = await openCustom("custom-hermes", "hermes", "stall", {}, ["acp"]);
  const hermesSilent = await stallError(customHermes, await startThread(customHermes, { cwd: workspace }), "hang");
  const hermesRetrying = await stallError(
    customHermes,
    await startThread(customHermes, { cwd: workspace }),
    "retry-notice-after-cancel",
  );
  const hermesAnswered = await stallError(
    customHermes,
    await startThread(customHermes, { cwd: workspace }),
    "answer-then-hang",
  );
  const other = await openCustom("custom-other-agent", "other-agent", "stall", {}, ["acp"]);
  const otherAgentSilent = await stallError(other, await startThread(other, { cwd: workspace }), "hang");
  report.silentWithoutWork = { hermesSilent, hermesRetrying, hermesAnswered, otherAgentSilent };
  assert.deepEqual(
    hermesSilent,
    { status: "failed", causeCode: "stalled", silentWithoutWork: true },
    "A silent Hermes turn that did no work can move to the backup model.",
  );
  assert.deepEqual(
    hermesRetrying,
    hermesSilent,
    "A Hermes turn that waits to retry a rate limit can move to the backup model, also when Hermes reports the stop.",
  );
  assert.equal(hermesAnswered.causeCode, "stalled", "A Hermes turn that answered first also stalls.");
  assert.equal(hermesAnswered.silentWithoutWork, false, "A Hermes turn that answered first stays on its model.");
  assert.equal(otherAgentSilent.causeCode, "stalled", "A silent turn of another agent stalls.");
  assert.equal(otherAgentSilent.silentWithoutWork, false, "A silent turn of another agent stays on its model.");

  report.heldSession = {};
  for (const refusal of ["active", "reason", "busy", "internal-busy"]) {
    const heldLog = join(root, `${refusal}-held-session.jsonl`);
    const release = join(root, `${refusal}-release`);
    const held = await openCustom(`${refusal}-held-session`, "strict-agent", "strict-session", {
      FAKE_RELEASE: release,
      ...(refusal === "active" ? {} : { FAKE_REFUSAL: refusal }),
    });
    const heldThread = await startThread(held, { cwd: workspace });
    const heldStall = await runTurn(held, heldThread, { text: "hang", timeoutMs: STALL_MS * 10 });
    const heldBusy = await runTurn(held, heldThread, { timeoutMs: 10_000 }).then(
      () => false,
      (error: unknown) => error instanceof ProviderSessionBusyError,
    );
    let historyBusy: boolean | undefined;
    if (refusal === "internal-busy") {
      assert.ok(held.readHistory, "The strict agent client reads history.");
      historyBusy = await runCauseEffect(
        held.readHistory({ threadId: heldThread, cwd: workspace, items: "full", providerOnly: true }, () =>
          Effect.succeed(true),
        ),
      ).then(
        () => false,
        (error: unknown) => error instanceof ProviderSessionBusyError,
      );
    }
    await writeFile(release, "");
    await waitForEntry(heldLog, (entry) => entry.event === "prompt-ended", 15_000);
    const heldNext = await runTurn(held, heldThread, { timeoutMs: 10_000 });
    const heldReport = await activeSessionReport(heldLog, heldStall, heldNext, heldBusy);
    report.heldSession[refusal] = historyBusy === undefined ? heldReport : { ...heldReport, historyBusy };
    if (historyBusy !== undefined)
      assert.equal(historyBusy, true, "A history read while the stopped prompt still runs is refused as busy.");
    assert.equal(heldStall.status, "failed", "A silent turn of a strict agent fails at the stall limit.");
    assert.equal(heldBusy, true, `While the stopped prompt still runs (${refusal}), the message waits as busy.`);
    assert.equal(heldNext.status, "completed", "The next message uses the session that the agent still holds.");
    assert.equal(heldNext.reply, "ok", "The agent answers in the held session.");
    assert.equal(heldReport.sameSession, true, "No new session replaces the chat.");
    assert.ok(heldReport.refusedRestores >= 2, "The agent refused to open the held session again.");
  }

  const closedLog = join(root, "closed-held-session.jsonl");
  const closed = await openCustom("closed-held-session", "strict-agent", "strict-session", {
    FAKE_CLOSE: "1",
    FAKE_RESUME: "1",
  });
  const closedThread = await startThread(closed, { cwd: workspace });
  const closedStall = await runTurn(closed, closedThread, { text: "hang", timeoutMs: STALL_MS * 10 });
  const closedNext = await runTurn(closed, closedThread, { timeoutMs: 10_000 });
  report.closedHeldSession = await activeSessionReport(closedLog, closedStall, closedNext);
  assert.equal(closedStall.status, "failed", "A silent turn of a strict agent fails at the stall limit.");
  assert.equal(closedNext.status, "completed", "The next message works after OpenBot closes the held session.");
  assert.equal(closedNext.reply, "ok", "The agent answers after the session opens again.");
  assert.equal(report.closedHeldSession.refusedRestores, 1, "The agent refused only the first resume.");
  assert.equal(report.closedHeldSession.closes, 1, "OpenBot closes the refused session once.");
  assert.equal(report.closedHeldSession.sameSession, true, "No new session replaces the chat.");

  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  for (const server of openServers) server.close();
  await stopClients(clients);
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
