import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { teeLogLines } from "@openbot/logging";
import { Effect, Result } from "effect";
import { SESSION_MODELS_RETRY_DELAYS_MS } from "../src/backend/acp-client";
import { ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import { ProviderRuntime } from "../src/backend/agent/provider-runtime";
import type { AgentClient, AgentProvider } from "../src/backend/agent-client";
import { AgentStore } from "../src/backend/agent-store";
import type { AgentCliInfo } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import {
  BUILT_IN_PROVIDER_DRIVERS,
  NO_PROVIDER_CREDENTIALS,
  requireProviderDriver,
} from "../src/backend/provider-drivers";
import { sweepProviderTemp } from "../src/backend/provider-temp";
import { restartActivityGeneration } from "../src/backend/restart-activity";
import { isProcessAlive } from "./dev-automation/registry-files";
import { readJsonl, startThread } from "./provider-fakes/host";
import { waitFor as waitForLabel } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/antigravity-start-e2e");
const WAIT_MS = 15_000;
const SLOW_UNPACK_MS = 7_000;
const FIRST_INSTALL_START_TIMEOUT_MS = 4_000;
const FIRST_INSTALL_UNPACK_MS = 6_000;
const KEY_AUTH_START_TIMEOUT_MS = 2_000;
const FAKE_VERSION = "1.5.4";
const NETWORK_FAILURE =
  'failed to get load code assist response: Post "https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist": net/http: TLS handshake timeout';
const ACCOUNT_REFUSED = "failed to get load code assist response: PERMISSION_DENIED (code 403): not eligible";
const SERVICE_BUSY = "failed to get load code assist response: UNAVAILABLE (code 503): The service is unavailable.";
const HUNG_SESSION = "hung";
const START_RETRIES_MS = 5_000 + 10_000 + 20_000;
const QUICK_STARTS = 4;
const SHORT_BACKGROUND_RETRY_MS = 500;
const REREAD_AFTER_MS = 11 * 60_000;

const FAKE_AGY = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const NL = String.fromCharCode(10);
if (process.argv[2] === "--version") {
  process.stdout.write("${FAKE_VERSION}" + NL);
  process.exit(0);
}
const temp = process.env.TMP || process.env.TEMP || process.env.TMPDIR;
const unpacked = path.join(temp, "_MEI" + process.pid.toString(16));
fs.mkdirSync(unpacked, { recursive: true });
fs.writeFileSync(path.join(unpacked, "python310.dll"), Buffer.alloc(5 * 1024 * 1024));
fs.appendFileSync(process.env.FAKE_AGY_LOG, JSON.stringify({
  pid: process.pid, TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR, unpacked,
}) + NL);
let sessions = 0;
const modelFile = process.env.FAKE_AGY_MODELS;
const models = modelFile ? JSON.parse(fs.readFileSync(modelFile, "utf8")) : ["gemini-fake"];
const modelOptions = (currentValue) => modelFile ? { configOptions: [{
  id: "model", name: "Model", category: "model", type: "select", currentValue,
  options: models.map((value) => ({ value, name: value })),
}] } : {};
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + NL);
function handle(message) {
  if (message.id === undefined) return;
  if (message.method === "initialize") {
    const authMethods = process.env.FAKE_AGY_KEY_AUTH
      ? [{ id: "gemini-api-key", name: "Gemini API key" }]
      : process.env.FAKE_AGY_SIGN_IN
        ? [{ id: "oauth-personal", name: "Google" }]
        : [];
    const agentCapabilities = modelFile ? { loadSession: true, sessionCapabilities: { resume: {} } } : {};
    write({ id: message.id, result: { protocolVersion: 1, agentCapabilities, authMethods } });
    return;
  }
  if (message.method === "authenticate" && process.env.FAKE_AGY_KEY_AUTH === "hang") return;
  if (message.method === "authenticate" && process.env.FAKE_AGY_SIGN_IN === "wait") {
    const opener = path.join((process.env.PATH || "").split(path.delimiter)[0] || "", process.platform === "darwin" ? "open" : "xdg-open");
    if (path.basename(path.dirname(opener)).startsWith("openbot-sign-in-") && fs.existsSync(opener)) {
      require("node:child_process").spawn(opener, ["https://accounts.google.com/o/oauth2/auth?state=fake"], { stdio: "ignore" });
    } else process.stderr.write("OpenBot's opener is not first on PATH." + NL);
    return;
  }
  if (message.method === "session/new" && process.env.FAKE_AGY_AUTH_REQUIRED && fs.existsSync(process.env.FAKE_AGY_AUTH_REQUIRED)) {
    write({ id: message.id, error: { code: -32000, message: "Authentication required" } });
    return;
  }
  const outage = path.resolve(temp, "../..") + ".outage";
  if (message.method === "session/new" && fs.existsSync(outage) && fs.readFileSync(outage, "utf8") === "${HUNG_SESSION}") {
    fs.appendFileSync(outage + ".hung", process.pid + NL);
    return;
  }
  if (message.method === "session/new" && fs.existsSync(outage)) {
    const flag = (name) => process.argv.find((arg) => arg.startsWith(name)).slice(name.length);
    const logs = path.join(flag("--gemini-dir="), flag("--app-data-dir="), "log");
    fs.mkdirSync(logs, { recursive: true });
    fs.appendFileSync(path.join(logs, "acp-server-20261221_225446-" + process.pid + ".log"),
      "E1221 22:54:46.801046 132 server.go:947] failed to get model config: " + fs.readFileSync(outage, "utf8") + NL);
    write({ id: message.id, result: { sessionId: "s-" + message.id } });
    return;
  }
  if (modelFile && message.method === "session/set_config_option") {
    write({ id: message.id, result: modelOptions(message.params.value) });
    return;
  }
  const resumes = modelFile && message.method === "session/resume";
  if (modelFile && (resumes || message.method === "session/new"))
    fs.appendFileSync(modelFile + ".opened", JSON.stringify({ pid: process.pid, method: message.method }) + NL);
  if (resumes || message.method === "session/new") {
    const answer = () => write({ id: message.id, result: {
      sessionId: resumes ? message.params.sessionId : "s-" + message.id,
      models: { availableModels: models.map((modelId) => ({ modelId, name: modelId })), currentModelId: models[0] },
      ...modelOptions(models[0]),
    } });
    sessions += 1;
    const hold = process.env.FAKE_AGY_HOLD;
    if (!hold || sessions === 1 || !fs.existsSync(hold)) return answer();
    fs.appendFileSync(hold + ".held", process.pid + NL);
    const wait = setInterval(() => {
      if (fs.existsSync(hold)) return;
      clearInterval(wait);
      answer();
    }, 20);
    return;
  }
  write({ id: message.id, result: {} });
}
function serve() {
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf(NL)) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.trim()) handle(JSON.parse(line));
    }
  });
}
if (process.env.FAKE_AGY_MODE === "slow") setTimeout(serve, Number(process.env.FAKE_AGY_UNPACK_MS));
else process.stdin.on("data", () => {
  if (process.env.FAKE_AGY_MODE === "crash") process.exit(3);
});
setInterval(() => {}, 1000);
`;

interface StartEntry {
  pid: number;
  TMP: string;
  TEMP: string;
  TMPDIR: string;
  unpacked: string;
}

interface OutageView {
  spawns: number;
  state: string | undefined;
  message: string | null | undefined;
  connectionState?: string | undefined;
  signInPending?: boolean | undefined;
}

interface ChatSessionOpen {
  opened: boolean;
  error: string | null;
  elapsedMs: number;
  spawns: number;
}

interface Report {
  planChange?: {
    atStart: string[];
    openChatTakes: { unknown: boolean; neon: boolean };
    whileRunning: string[];
    newProcessOpened: string[];
    whileStopped: string[];
    runningAtEnd: boolean;
  };
  passed: boolean;
  outages?: {
    short: { first: OutageView; after: OutageView };
    long: { after: OutageView; startErrors: number; restartActivity: number; workInHungStart: number };
    requestInLongOutage: { waiting: OutageView; restartPending: boolean; notBack: number; nextRequest: OutageView };
    refusedAccount: { first: OutageView; after: OutageView };
    signInDuringOutage: { afterRetryTime: OutageView; afterCancel: OutageView };
    hungStartAfterSignIn: { signedIn: OutageView; after: OutageView };
  };
  chatSessionOutages?: Record<"short" | "long" | "refused" | "providerStopped", ChatSessionOpen>;
  stoppedProcess?: { tempRoot: string; envInRoot: boolean; unpackedWhileRunning: boolean; leftAfterStop: string[] };
  startCap?: { attempts: number; spawns: number; state: string | undefined; message: string | null | undefined };
  automaticRefresh?: { spawns: number };
  sameTime?: { spawns: number; message: string | null | undefined };
  userRefresh?: { spawns: number };
  leftInTempRoot?: string[];
  launchSweep?: { left: string[] };
  lowDisk?: { attempts: number; spawns: number; message: string | null | undefined };
  slowStart?: {
    timedOut: {
      state: string | undefined;
      message: string | null | undefined;
      connectionState: string | undefined;
      signInPending: boolean | undefined;
      lastError: string | null;
    };
    retry: { spawns: number; state: string | undefined };
    keyChange: { spawns: number; state: string | undefined };
    logLines: string[];
  };
  disposeDuringKeyChange?: {
    handedToStop: number;
    keyChange: "succeeded" | "failed";
    leftInRuntime: number;
    processStopped: boolean;
  };
  disposeDuringCatalogRefresh?: {
    handedToStop: number;
    keyChange: "succeeded" | "failed";
    leftInRuntime: number;
    newProcessStopped: boolean;
    previousProcessStopped: boolean;
  };
  firstInstallTimeout?: {
    activated: boolean;
    timedOut: { state: string | undefined; message: string | null | undefined };
    retry: { spawns: number; state: string | undefined };
  };
  keyAuthenticateHang?: {
    whileWaiting: { connectionState: string | undefined; signInPending: boolean | undefined };
    keyChange: "succeeded" | "failed" | "still waiting";
    connectionState: string | undefined;
    state: string | undefined;
    lastError: string | null;
  };
  browserSignIn?: {
    whileWaiting: { connectionState: string | undefined; signInPending: boolean | undefined };
    afterCancel: { connectionState: string | undefined; signInPending: boolean | undefined };
  };
  settingsUnreadable?: {
    attempts: number;
    spawns: number;
    state: string | undefined;
    message: string | null | undefined;
  };
  settingsUnreadableAfterStart?: {
    before: string | undefined;
    chatError: string | null;
    state: string | undefined;
    message: string | null | undefined;
  };
}

const root = await mkdtemp(join(tmpdir(), "openbot-antigravity-start-e2e-"));
const systemNow = Date.now.bind(Date);
const log = join(root, "agy.jsonl");
const report: Report = { passed: false };
process.env.FAKE_AGY_LOG = log;
process.env.GEMINI_HOME = join(root, "gemini");

const starts = () => readJsonl<StartEntry>(log);
const waitFor = (label: string, check: () => Promise<boolean>, waitMs = WAIT_MS) =>
  waitForLabel(label, check, waitMs, 50);

const entries = (path: string): Promise<string[]> => readdir(path).catch(() => []);

function runtime(
  tempRoot: string,
  freeBytes: () => number,
  isStopping: () => boolean = () => false,
  firstInstall = false,
  savedKey: string | null = null,
  outage: {
    unreachableRetryMs?: number;
    onNotBack?: () => void;
    onError?: (code: string) => void;
    idle?: { isBusy: () => boolean; afterMs: number; checkMs: number };
  } = {},
): { providers: ProviderRuntime; store: AgentStore } {
  const store = new AgentStore(join(root, "profile"), join(root, "home"), new OpenBotDatabase(join(root, "profile")));
  const providers = new ProviderRuntime({
    offProviders: BUILT_IN_PROVIDER_DRIVERS.map((driver) => driver.id).filter((id) => id !== "antigravity"),
    conversation: new ConversationRuntime(
      store,
      () => undefined,
      () => store.list(),
    ),
    hooks: {
      bindClient: () => undefined,
      onProvidersReady: () => Effect.void,
      onProviderLost: () => undefined,
      onClientStopped: () => Effect.void,
      isStopping,
      isProviderBusy: () => outage.idle?.isBusy() ?? false,
      isAgentBusy: () => false,
      isProviderAssigned: () => true,
      onAgentClientLost: () => Effect.void,
      sharedRoot: () => join(root, "shared"),
      onProviderResumed: () => undefined,
      onProviderActivated: () => Effect.void,
      captureConfigRevision: () => 0,
      onProviderNotBack: () => outage.onNotBack?.(),
    },
    emit: () => undefined,
    emitError: (code) => outage.onError?.(code),
    requestTimeoutMs: 5_000,
    ...(outage.unreachableRetryMs === undefined ? {} : { unreachableRetryMs: outage.unreachableRetryMs }),
    ...(outage.idle ? { idleRelease: outage.idle } : {}),
    ...(firstInstall ? { longStartTimeoutMs: FIRST_INSTALL_START_TIMEOUT_MS } : {}),
    ...(savedKey ? { longStartTimeoutMs: KEY_AUTH_START_TIMEOUT_MS } : {}),
    preferredProvider: "antigravity",
    clientFactory: null,
    bundledExecutables: { antigravity: firstInstall ? firstInstallExecutable : executable },
    credentials: {
      ...NO_PROVIDER_CREDENTIALS,
      apiKey: (provider) => (provider === "antigravity" ? savedKey : null),
      providerTempDirectory: tempRoot,
      availableDiskBytes: freeBytes,
    },
    redactMcp: (text) => text,
  });
  return { providers, store };
}

async function stopAll(providers: ProviderRuntime): Promise<void> {
  for (const client of await runCauseEffect(providers.dispose())) await runCauseEffect(client.stop());
}

function antigravityRow(providers: ProviderRuntime) {
  return providers.status().providers?.find((row) => row.id === ("antigravity" satisfies AgentProvider));
}

async function installFakeAgy(installRoot: string): Promise<string> {
  const path = join(installRoot, FAKE_VERSION, "bin", "antigravity");
  await mkdir(join(installRoot, FAKE_VERSION, "bin"), { recursive: true });
  await writeFile(path, FAKE_AGY);
  await chmod(path, 0o755);
  return path;
}

async function readModelsAfterPlanChanges(): Promise<NonNullable<Report["planChange"]>> {
  const file = join(root, "plan-models.json");
  const setPlan = (models: readonly string[]) => writeFile(file, JSON.stringify(models));
  let clockAheadMs = 0;
  let busy = true;
  Date.now = () => systemNow() + clockAheadMs;
  process.env.FAKE_AGY_MODELS = file;
  await setPlan(["gemini-hydrogen"]);
  const { providers } = runtime(join(root, "temp-plan"), () => Number.MAX_SAFE_INTEGER, undefined, false, null, {
    idle: { isBusy: () => busy, afterMs: REREAD_AFTER_MS, checkMs: 50 },
  });
  const listed = () =>
    providers
      .listModels()
      .filter((model) => model.provider === "antigravity")
      .map((model) => model.id);
  const lists = (model: string) => waitFor(`the list to have ${model}`, async () => listed().includes(model));
  const running = () => providers.currentClient("antigravity") !== null;
  const ownClient = requireProviderDriver("antigravity").createClient(
    { executable, version: FAKE_VERSION, source: "managed" },
    WAIT_MS,
    {
      ...NO_PROVIDER_CREDENTIALS,
      providerTempDirectory: join(root, "temp-own-client"),
      availableDiskBytes: () => Number.MAX_SAFE_INTEGER,
    },
  );
  const openChatWith = async (threadId: string, model: string) => {
    const input = [{ type: "text", text: "Hello" }];
    const turn = ownClient.request("turn/start", { threadId, input, model }, (value) => value);
    return Result.isSuccess(await Effect.runPromise(Effect.result(turn)));
  };
  const liveProcesses = async () => (await starts()).filter((entry) => isProcessAlive(entry.pid)).length;
  try {
    await runCauseEffect(providers.start());
    await lists("gemini-hydrogen");
    const atStart = listed();
    ownClient.start();
    const threadId = await startThread(ownClient, { cwd: root, model: "gemini-hydrogen" });
    await setPlan(["gemini-neon", "gemini-hydrogen"]);
    const openChatTakes = {
      unknown: await openChatWith(threadId, "gemini-unknown"),
      neon: await openChatWith(threadId, "gemini-neon"),
    };
    await runCauseEffect(ownClient.stop());
    clockAheadMs += REREAD_AFTER_MS / 2;
    await runCauseEffect(providers.refreshModels());
    clockAheadMs += REREAD_AFTER_MS / 2;
    await lists("gemini-neon");
    await runCauseEffect(providers.refreshModels());
    const whileRunning = listed();
    await waitFor("the short-lived process to stop", async () => (await liveProcesses()) === 1);
    const opened = await readJsonl<{ pid: number; method: string }>(`${file}.opened`);
    const lastPid = opened.at(-1)?.pid;
    const newProcessOpened = opened.filter((entry) => entry.pid === lastPid).map((entry) => entry.method);
    busy = false;
    clockAheadMs += REREAD_AFTER_MS;
    await waitFor("the idle stop", async () => !running() && (await liveProcesses()) === 0);
    await setPlan(["gemini-carbon", "gemini-hydrogen"]);
    clockAheadMs += REREAD_AFTER_MS;
    await lists("gemini-carbon");
    await waitFor("the last process to stop", async () => (await liveProcesses()) === 0);
    return { atStart, openChatTakes, whileRunning, newProcessOpened, whileStopped: listed(), runningAtEnd: running() };
  } finally {
    Date.now = systemNow;
    delete process.env.FAKE_AGY_MODELS;
    await runCauseEffect(ownClient.stop());
    await stopAll(providers);
  }
}

async function startInOutage(name: string, cause: string, unreachableRetryMs?: number) {
  const tempRoot = join(root, `temp-outage-${name}`);
  const outage = `${tempRoot}.outage`;
  await writeFile(outage, cause);
  const seen = { notBack: 0, startErrors: 0 };
  const { providers } = runtime(tempRoot, () => Number.MAX_SAFE_INTEGER, undefined, false, null, {
    ...(unreachableRetryMs === undefined ? {} : { unreachableRetryMs }),
    onNotBack: () => {
      seen.notBack += 1;
    },
    onError: (code) => {
      if (code === "antigravity_start_failed") seen.startErrors += 1;
    },
  });
  const view = async (): Promise<OutageView> => {
    const row = antigravityRow(providers);
    const spawns = (await starts()).filter((entry) => entry.TMP.startsWith(`${tempRoot}${sep}`)).length;
    return {
      spawns,
      state: row?.state,
      message: row?.message,
      connectionState: row?.connectionState,
      signInPending: row?.signInPending,
    };
  };
  await runCauseEffect(providers.ensureProvider("antigravity").pipe(Effect.ignore));
  return {
    providers,
    view,
    seen,
    first: await view(),
    end: () => rm(outage),
    lastPid: async () => (await starts()).findLast((entry) => entry.TMP.startsWith(`${tempRoot}${sep}`))?.pid,
    setCause: (next: string) => writeFile(outage, next),
    hasHungStart: async () => (await readFile(`${outage}.hung`, "utf8").catch(() => "")) !== "",
  };
}

async function openChatInOutage(
  name: string,
  cause: string,
  during: (outage: {
    end: () => Promise<void>;
    providers: ProviderRuntime;
    emptySessions: (count: number) => Promise<true>;
  }) => Promise<void>,
): Promise<ChatSessionOpen> {
  const tempRoot = join(root, `temp-chat-outage-${name}`);
  const outage = `${tempRoot}.outage`;
  const { providers } = runtime(tempRoot, () => Number.MAX_SAFE_INTEGER);
  await runCauseEffect(providers.ensureProvider("antigravity"));
  const client = providers.clientFor("antigravity");
  assert.ok(client, "Gemini starts before the outage.");
  const spawned = async () => (await starts()).filter((entry) => entry.TMP.startsWith(`${tempRoot}${sep}`));
  const before = (await spawned()).length;
  const emptySessions = (count: number) =>
    waitFor(`${count} chat sessions with no models`, async () => {
      const logs = await entries(join(root, "gemini", "antigravity-acp", "log"));
      const answered = (await spawned()).filter(({ pid }) => logs.some((name) => name.endsWith(`-${pid}.log`)));
      return answered.length === count;
    });
  await writeFile(outage, cause);
  const startedAt = Date.now();
  const [opened] = await Promise.all([
    startThread(client, { cwd: root, model: "gemini-fake" }).then(
      () => ({ opened: true, error: null }),
      (error: unknown) => ({ opened: false, error: error instanceof Error ? error.message : String(error) }),
    ),
    during({ end: () => rm(outage), providers, emptySessions }),
  ]);
  const result = { ...opened, elapsedMs: Date.now() - startedAt, spawns: (await spawned()).length - before };
  await stopAll(providers);
  return result;
}

const executable = join(root, "agy", FAKE_VERSION, "bin", "antigravity");
const firstInstallExecutable = join(root, "agy-first-install", FAKE_VERSION, "bin", "antigravity");
try {
  await installFakeAgy(join(root, "agy"));
  const cli: AgentCliInfo = { executable, version: FAKE_VERSION, source: "managed" };

  process.env.FAKE_AGY_MODE = "hang";
  const stoppedRoot = join(root, "temp-stopped");
  const client: AgentClient = requireProviderDriver("antigravity").createClient(cli, 5_000, {
    ...NO_PROVIDER_CREDENTIALS,
    providerTempDirectory: stoppedRoot,
  });
  client.start();
  await waitFor("the fake server to unpack", async () => (await starts()).length === 1);
  const [started] = await starts();
  assert.ok(started);
  const tempRoot = join(stoppedRoot, "antigravity");
  const envInRoot = [started.TMP, started.TEMP, started.TMPDIR].every((path) => path.startsWith(`${tempRoot}${sep}`));
  const unpackedWhileRunning = (await entries(started.unpacked)).length > 0;
  await runCauseEffect(client.stop());
  await waitFor("the stopped process's folder to be removed", async () => (await entries(tempRoot)).length === 0);
  report.stoppedProcess = {
    tempRoot,
    envInRoot,
    unpackedWhileRunning,
    leftAfterStop: await entries(tempRoot),
  };
  assert.ok(envInRoot, "TMP, TEMP and TMPDIR point into OpenBot's temporary root");
  assert.ok(unpackedWhileRunning, "the fake server unpacked while it ran");

  process.env.FAKE_AGY_MODE = "crash";
  await rm(log, { force: true });
  const capRoot = join(root, "temp-cap");
  const { providers } = runtime(capRoot, () => Number.MAX_SAFE_INTEGER);
  const attempts = 6;
  for (let attempt = 0; attempt < attempts; attempt += 1)
    await runCauseEffect(providers.ensureProvider("antigravity").pipe(Effect.ignore));
  const capRow = antigravityRow(providers);
  report.startCap = {
    attempts,
    spawns: (await starts()).length,
    state: capRow?.state,
    message: capRow?.message,
  };
  assert.equal(report.startCap.spawns, attempts, "one start for each request, and no restart by itself");
  assert.equal(capRow?.state, "error");
  assert.equal(capRow?.message, sourceText("error.provider.startPaused", { provider: "Gemini" }));

  await runCauseEffect(providers.refreshProviders({ automatic: true }).pipe(Effect.ignore));
  report.automaticRefresh = { spawns: (await starts()).length - attempts };
  assert.equal(report.automaticRefresh.spawns, 0);

  const together = (await starts()).length;
  await runCauseEffect(
    Effect.all(
      Array.from({ length: attempts }, () => providers.ensureProvider("antigravity").pipe(Effect.ignore)),
      { concurrency: "unbounded" },
    ),
  );
  report.sameTime = { spawns: (await starts()).length - together, message: antigravityRow(providers)?.message };
  assert.equal(report.sameTime.spawns, 1, "one start for requests at the same time");
  assert.equal(report.sameTime.message, sourceText("error.provider.startPaused", { provider: "Gemini" }));

  const beforeUserRefresh = (await starts()).length;
  await runCauseEffect(providers.refreshProviders({ automatic: false }).pipe(Effect.ignore));
  report.userRefresh = { spawns: (await starts()).length - beforeUserRefresh };
  assert.equal(report.userRefresh.spawns, 1);
  await runCauseEffect(providers.dispose());
  await waitFor(
    "every crashed process's folder to be removed",
    async () => (await entries(join(capRoot, "antigravity"))).length === 0,
  );
  report.leftInTempRoot = await entries(join(capRoot, "antigravity"));

  await rm(log, { force: true });
  const lowDisk = runtime(join(root, "temp-low-disk"), () => 0).providers;
  for (let attempt = 0; attempt < attempts; attempt += 1)
    await runCauseEffect(lowDisk.ensureProvider("antigravity").pipe(Effect.ignore));
  report.lowDisk = { attempts, spawns: (await starts()).length, message: antigravityRow(lowDisk)?.message };
  await runCauseEffect(lowDisk.dispose());
  assert.equal(report.lowDisk.spawns, 0);
  assert.equal(report.lowDisk.message, sourceText("error.provider.tempDiskSpace", { provider: "Gemini" }));

  const sweepRoot = join(root, "temp-sweep");
  await mkdir(join(sweepRoot, "antigravity", "run-earlier", "_MEI1a2b"), { recursive: true });
  await writeFile(join(sweepRoot, "antigravity", "run-earlier", "_MEI1a2b", "python310.dll"), "");
  await Effect.runPromise(sweepProviderTemp(sweepRoot));
  await waitFor(
    "the earlier run's folder to be removed",
    async () => (await entries(join(sweepRoot, "antigravity"))).length === 0,
  );
  report.launchSweep = { left: await entries(join(sweepRoot, "antigravity")) };

  const logLines: string[] = [];
  const stopTee = teeLogLines(["acp-connection", "provider-runtime"], (line) => logLines.push(line));
  process.env.FAKE_AGY_MODE = "slow";
  process.env.FAKE_AGY_UNPACK_MS = String(SLOW_UNPACK_MS);
  await rm(log, { force: true });
  const slow = runtime(join(root, "temp-slow"), () => Number.MAX_SAFE_INTEGER).providers;
  await runCauseEffect(slow.ensureProvider("antigravity").pipe(Effect.ignore));
  const timedOutRow = antigravityRow(slow);
  const timedOut = {
    state: timedOutRow?.state,
    message: timedOutRow?.message,
    connectionState: timedOutRow?.connectionState,
    signInPending: timedOutRow?.signInPending,
    lastError: slow.lastError("antigravity"),
  };
  assert.equal(timedOut.state, "error");
  assert.equal(timedOut.message, sourceText("error.provider.cliTimedOut", { provider: "Gemini" }));
  assert.equal(timedOut.connectionState, "connecting", "the picker keeps Gemini while the retry waits");
  assert.equal(timedOut.signInPending, false, "a retry opens no sign-in page");
  assert.equal(timedOut.lastError, sourceText("error.provider.acpStartTimedOut", { provider: "Gemini", seconds: "5" }));
  await waitFor(
    "the retry to connect the slow server",
    async () => antigravityRow(slow)?.state === "available",
    5_000 + SLOW_UNPACK_MS + WAIT_MS,
  );
  const retry = { spawns: (await starts()).length, state: antigravityRow(slow)?.state };
  await stopAll(slow);
  assert.equal(retry.spawns, 2, "one start that timed out, then one retry that connected");

  await rm(log, { force: true });
  const keyChange = runtime(join(root, "temp-slow-key"), () => Number.MAX_SAFE_INTEGER).providers;
  await runCauseEffect(keyChange.changeProviderCredential("antigravity", () => Effect.void));
  const keyChangeResult = { spawns: (await starts()).length, state: antigravityRow(keyChange)?.state };
  await stopAll(keyChange);
  stopTee();
  assert.equal(keyChangeResult.state, "available");
  assert.equal(keyChangeResult.spawns, 1);
  const diagnostics = logLines.filter((line) =>
    /An ACP agent process (started|wrote its first output|ended)|A provider did not start/u.test(line),
  );
  report.slowStart = { timedOut, retry, keyChange: keyChangeResult, logLines: diagnostics };
  assert.ok(diagnostics.some((line) => line.includes("An ACP agent process started.")));
  assert.ok(diagnostics.some((line) => line.includes("An ACP agent process wrote its first output.")));
  assert.ok(diagnostics.some((line) => line.includes("An ACP agent process ended.") && line.includes('"pid"')));
  assert.ok(
    diagnostics.some((line) => line.includes("A provider did not start.") && line.includes('"stage":"initialize"')),
  );

  process.env.FAKE_AGY_UNPACK_MS = "0";
  await rm(log, { force: true });
  const [short, long, request, refusedAccount, signIn, signedIn] = await Promise.all([
    startInOutage("short", NETWORK_FAILURE),
    startInOutage("long", NETWORK_FAILURE, SHORT_BACKGROUND_RETRY_MS),
    startInOutage("request", NETWORK_FAILURE),
    startInOutage("refused", ACCOUNT_REFUSED),
    startInOutage("sign-in", NETWORK_FAILURE),
    startInOutage("signed-in", NETWORK_FAILURE),
  ]);
  process.env.FAKE_AGY_SIGN_IN = "wait";
  let outagePageOpened = false;
  await runCauseEffect(
    signIn.providers.connectProvider("antigravity", async () => {
      outagePageOpened = true;
    }),
  );
  await waitFor("the Google page to open during the outage", async () => outagePageOpened);
  delete process.env.FAKE_AGY_SIGN_IN;
  await short.end();
  await waitFor("Gemini to start by itself", async () => (await short.view()).state === "available", 5_000 + WAIT_MS);
  const afterShort = await short.view();
  const spawnsInLongOutage = async (count: number) =>
    waitFor(
      `start ${count} in the long outage`,
      async () => (await long.view()).spawns >= count,
      START_RETRIES_MS + WAIT_MS,
    );
  await spawnsInLongOutage(QUICK_STARTS + 1);
  const activityBefore = restartActivityGeneration();
  await spawnsInLongOutage(QUICK_STARTS + 2);
  await long.setCause(HUNG_SESSION);
  await waitFor("a background start to hang", long.hasHungStart);
  const workInHungStart = long.providers.activeProcessCount();
  await long.setCause(NETWORK_FAILURE);
  await spawnsInLongOutage((await long.view()).spawns + 1);
  const restartActivity = restartActivityGeneration() - activityBefore;
  const startErrors = long.seen.startErrors;
  await long.end();
  await waitFor("Gemini to start by itself after a long outage", async () => (await long.view()).state === "available");
  const afterLong = await long.view();
  await waitFor("the quick start retries to end", async () => {
    const { spawns, state } = await request.view();
    return spawns === QUICK_STARTS && state === "error";
  });
  const waiting = await request.view();
  const restartPending = request.providers.restartPending("antigravity");
  const notBack = request.seen.notBack;
  await request.end();
  await runCauseEffect(request.providers.ensureProvider("antigravity"));
  const afterRetryTime = await signIn.view();
  assert.equal(afterRetryTime.connectionState, "connecting", "a start retry does not end an open sign-in");
  assert.equal(afterRetryTime.signInPending, true, "the open sign-in keeps its Cancel");
  assert.equal(afterRetryTime.spawns, 2, "one start without a network and one sign-in");
  await signIn.end();
  await runCauseEffect(signIn.providers.cancelProviderSignIn("antigravity"));
  await waitFor("Gemini to start after the cancelled sign-in", async () => {
    const { state, signInPending } = await signIn.view();
    return signInPending !== true && state === "available";
  });
  await waitFor("the quick start retries before the sign-in to end", async () => {
    const { spawns, state } = await signedIn.view();
    return spawns === QUICK_STARTS && state === "error";
  });
  await signedIn.end();
  process.env.FAKE_AGY_SIGN_IN = "done";
  await runCauseEffect(signedIn.providers.connectProvider("antigravity", async () => undefined));
  await waitFor("the sign-in after the outage", async () => (await signedIn.view()).state === "available");
  delete process.env.FAKE_AGY_SIGN_IN;
  const afterSignIn = await signedIn.view();
  await signedIn.setCause(HUNG_SESSION);
  const signedInPid = await signedIn.lastPid();
  assert.ok(signedInPid);
  process.kill(signedInPid);
  await waitFor("a restart after the sign-in to hang", signedIn.hasHungStart);
  await waitFor("the hung restart to time out", async () => (await signedIn.view()).state === "error", 2 * WAIT_MS);
  const afterHungStart = await signedIn.view();
  report.outages = {
    short: { first: short.first, after: afterShort },
    long: { after: afterLong, startErrors, restartActivity, workInHungStart },
    requestInLongOutage: { waiting, restartPending, notBack, nextRequest: await request.view() },
    refusedAccount: { first: refusedAccount.first, after: await refusedAccount.view() },
    signInDuringOutage: { afterRetryTime, afterCancel: await signIn.view() },
    hungStartAfterSignIn: { signedIn: afterSignIn, after: afterHungStart },
  };
  for (const outage of [short, long, request, refusedAccount, signIn, signedIn]) await stopAll(outage.providers);
  assert.equal(short.first.state, "error");
  assert.equal(short.first.message, sourceText("error.provider.serviceUnreachable", { provider: "Gemini" }));
  assert.equal(afterShort.spawns, 2, "one start without a network, then one retry that connected");
  assert.equal(startErrors, QUICK_STARTS - 1, "the background retries show no error message");
  assert.equal(restartActivity, 0, "the background retries do not delay an update of the server");
  assert.equal(workInHungStart, 0, "a running background retry is not work that an update waits for");
  assert.equal(waiting.message, sourceText("error.provider.serviceUnreachable", { provider: "Gemini" }));
  assert.equal(restartPending, false, "a wait for a background retry does not hold the lost answers");
  assert.equal(notBack, 1, "the agents learn that Gemini did not come back");
  assert.equal(report.outages.requestInLongOutage.nextRequest.state, "available", "the next request starts Gemini");
  assert.equal(report.outages.requestInLongOutage.nextRequest.spawns, QUICK_STARTS + 1);
  assert.notEqual(
    afterHungStart.message,
    sourceText("error.provider.serviceUnreachable", { provider: "Gemini" }),
    "a sign-in ends the outage, so a later hung start is not a network failure",
  );
  assert.equal(refusedAccount.first.message, sourceText("error.provider.geminiModelsAccountRefused"));
  assert.deepEqual(report.outages.refusedAccount.after, refusedAccount.first, "a refused account gets no retry");

  const [chatShort, chatLong, chatRefused, chatStopped] = await Promise.all([
    openChatInOutage("short", SERVICE_BUSY, async ({ end, emptySessions }) => {
      await emptySessions(2);
      await end();
    }),
    openChatInOutage("long", NETWORK_FAILURE, async () => undefined),
    openChatInOutage("refused", ACCOUNT_REFUSED, async () => undefined),
    openChatInOutage("stopped", NETWORK_FAILURE, async ({ providers, emptySessions }) => {
      await emptySessions(2);
      await stopAll(providers);
    }),
  ]);
  report.chatSessionOutages = {
    short: chatShort,
    long: chatLong,
    refused: chatRefused,
    providerStopped: chatStopped,
  };
  assert.equal(chatShort.error, null, "a chat opens after a short outage");
  assert.equal(chatShort.spawns, 3, "the try after 5 s has the models");
  assert.equal(chatLong.error, sourceText("error.provider.acpModelsNotLoaded", { provider: "Gemini" }));
  assert.equal(chatLong.spawns, SESSION_MODELS_RETRY_DELAYS_MS.length + 1, "each try is a new process");
  assert.equal(chatRefused.error, sourceText("error.provider.geminiModelsAccountRefused"));
  assert.equal(chatRefused.spawns, 1, "a chat of a refused account gets no retry");
  assert.equal(chatStopped.opened, false);
  assert.equal(chatStopped.spawns, 2, "a stopped provider starts no more session processes");
  assert.ok(chatStopped.elapsedMs < 4_000, "a stop ends the 5 s wait");

  process.env.FAKE_AGY_UNPACK_MS = "2000";
  await rm(log, { force: true });
  let stopping = false;
  const disposing = runtime(
    join(root, "temp-dispose"),
    () => Number.MAX_SAFE_INTEGER,
    () => stopping,
  ).providers;
  const keyChangeEnd = runCauseEffect(disposing.changeProviderCredential("antigravity", () => Effect.void)).then(
    () => "succeeded" as const,
    () => "failed" as const,
  );
  await waitFor("the key change to start its process", async () => (await starts()).length === 1);
  stopping = true;
  const handed = await runCauseEffect(disposing.dispose());
  for (const client of handed) await runCauseEffect(client.stop());
  const keyChangeAfterDispose = await keyChangeEnd;
  const [keyChangeStart] = await starts();
  assert.ok(keyChangeStart);
  const left = await runCauseEffect(disposing.dispose());
  report.disposeDuringKeyChange = {
    handedToStop: handed.length,
    keyChange: keyChangeAfterDispose,
    leftInRuntime: left.length,
    processStopped: false,
  };
  for (const client of left) await runCauseEffect(client.stop());
  assert.equal(left.length, 0, "the disposed runtime holds no client");
  await waitFor("the key change's process to stop", async () => !isProcessAlive(keyChangeStart.pid));
  report.disposeDuringKeyChange.processStopped = true;

  process.env.FAKE_AGY_UNPACK_MS = "0";
  await rm(log, { force: true });
  let refreshStopping = false;
  const refreshing = runtime(
    join(root, "temp-dispose-refresh"),
    () => Number.MAX_SAFE_INTEGER,
    () => refreshStopping,
  ).providers;
  await runCauseEffect(refreshing.ensureProvider("antigravity"));
  assert.equal(antigravityRow(refreshing)?.state, "available");
  const [previousStart] = await starts();
  assert.ok(previousStart);
  const hold = join(root, "hold-catalog");
  await writeFile(hold, "");
  process.env.FAKE_AGY_HOLD = hold;
  const refreshKeyChangeEnd = runCauseEffect(
    refreshing.changeProviderCredential("antigravity", () => Effect.void),
  ).then(
    () => "succeeded" as const,
    () => "failed" as const,
  );
  await waitFor(
    "the new process to hold the catalogue refresh",
    async () => (await readFile(`${hold}.held`, "utf8").catch(() => "")).length > 0,
  );
  delete process.env.FAKE_AGY_HOLD;
  refreshStopping = true;
  const refreshHanded = await runCauseEffect(refreshing.dispose());
  for (const client of refreshHanded) await runCauseEffect(client.stop());
  await rm(hold);
  const refreshKeyChange = await refreshKeyChangeEnd;
  const newStart = (await starts()).find((entry) => entry.pid !== previousStart.pid);
  assert.ok(newStart);
  const refreshLeft = await runCauseEffect(refreshing.dispose());
  for (const client of refreshLeft) await runCauseEffect(client.stop());
  report.disposeDuringCatalogRefresh = {
    handedToStop: refreshHanded.length,
    keyChange: refreshKeyChange,
    leftInRuntime: refreshLeft.length,
    newProcessStopped: false,
    previousProcessStopped: false,
  };
  assert.equal(refreshLeft.length, 0, "the disposed runtime holds no client");
  await waitFor("the new process to stop", async () => !isProcessAlive(newStart.pid));
  report.disposeDuringCatalogRefresh.newProcessStopped = true;
  await waitFor("the previous process to stop", async () => !isProcessAlive(previousStart.pid));
  report.disposeDuringCatalogRefresh.previousProcessStopped = true;

  process.env.FAKE_AGY_UNPACK_MS = String(FIRST_INSTALL_UNPACK_MS);
  await rm(log, { force: true });
  const firstInstall = runtime(
    join(root, "temp-first-install"),
    () => Number.MAX_SAFE_INTEGER,
    () => false,
    true,
  ).providers;
  const activation = await runCauseEffect(
    firstInstall
      .updateProviderCli(
        "antigravity",
        () => Effect.promise(() => installFakeAgy(join(root, "agy-first-install"))),
        new AbortController().signal,
        () => undefined,
      )
      .pipe(Effect.result),
  );
  const activationRow = antigravityRow(firstInstall);
  report.firstInstallTimeout = {
    activated: Result.isSuccess(activation),
    timedOut: { state: activationRow?.state, message: activationRow?.message },
    retry: { spawns: 0, state: undefined },
  };
  assert.ok(report.firstInstallTimeout.activated, "a start that timed out keeps the first install");
  assert.equal(activationRow?.message, sourceText("error.provider.cliTimedOut", { provider: "Gemini" }));
  await waitFor(
    "the retry to connect the first install",
    async () => antigravityRow(firstInstall)?.state === "available",
    5_000 + FIRST_INSTALL_UNPACK_MS + WAIT_MS,
  );
  report.firstInstallTimeout.retry = { spawns: (await starts()).length, state: antigravityRow(firstInstall)?.state };
  await stopAll(firstInstall);
  assert.equal(report.firstInstallTimeout.retry.spawns, 2, "one start that timed out, then one retry that connected");

  process.env.FAKE_AGY_UNPACK_MS = "0";
  process.env.FAKE_AGY_KEY_AUTH = "hang";
  await rm(log, { force: true });
  const keyed = runtime(
    join(root, "temp-key-hang"),
    () => Number.MAX_SAFE_INTEGER,
    () => false,
    false,
    "fake-gemini-key",
  ).providers;
  const keyHangEnd = runCauseEffect(keyed.changeProviderCredential("antigravity", () => Effect.void)).then(
    () => "succeeded" as const,
    () => "failed" as const,
  );
  await waitFor("the key change to start its process", async () => (await starts()).length === 1);
  const waitingRow = antigravityRow(keyed);
  const whileWaiting = { connectionState: waitingRow?.connectionState, signInPending: waitingRow?.signInPending };
  const keyHang = await Promise.race([
    keyHangEnd,
    new Promise<"still waiting">((done) =>
      setTimeout(() => done("still waiting"), 2 * KEY_AUTH_START_TIMEOUT_MS + WAIT_MS),
    ),
  ]);
  const keyHangRow = antigravityRow(keyed);
  report.keyAuthenticateHang = {
    whileWaiting,
    keyChange: keyHang,
    connectionState: keyHangRow?.connectionState,
    state: keyHangRow?.state,
    lastError: keyed.lastError("antigravity"),
  };
  delete process.env.FAKE_AGY_KEY_AUTH;
  await stopAll(keyed);
  assert.equal(whileWaiting.connectionState, "connecting");
  assert.equal(
    whileWaiting.signInPending,
    false,
    "a check again opens no page, so the row offers no sign-in to finish",
  );
  assert.equal(keyHang, "failed", "the key change fails when `authenticate` does not answer");
  assert.equal(keyHangRow?.connectionState, undefined, "the row does not stay connecting");
  assert.equal(
    report.keyAuthenticateHang.lastError,
    sourceText("error.provider.acpStartTimedOut", {
      provider: "Gemini",
      seconds: String(KEY_AUTH_START_TIMEOUT_MS / 1_000),
    }),
  );

  await rm(log, { force: true });
  const signingIn = runtime(join(root, "temp-sign-in"), () => Number.MAX_SAFE_INTEGER).providers;
  await runCauseEffect(signingIn.ensureProvider("antigravity").pipe(Effect.ignore));
  process.env.FAKE_AGY_SIGN_IN = "wait";
  let pageOpened = false;
  await runCauseEffect(
    signingIn.connectProvider("antigravity", async () => {
      pageOpened = true;
    }),
  );
  await waitFor("the Google page to open", async () => pageOpened);
  const signInRow = antigravityRow(signingIn);
  const signInWaiting = { connectionState: signInRow?.connectionState, signInPending: signInRow?.signInPending };
  await runCauseEffect(signingIn.cancelProviderSignIn("antigravity"));
  const cancelledRow = antigravityRow(signingIn);
  report.browserSignIn = {
    whileWaiting: signInWaiting,
    afterCancel: { connectionState: cancelledRow?.connectionState, signInPending: cancelledRow?.signInPending },
  };
  delete process.env.FAKE_AGY_SIGN_IN;
  await stopAll(signingIn);
  assert.equal(signInWaiting.connectionState, "connecting");
  assert.equal(signInWaiting.signInPending, true, "a Connect that waits for the Google page offers its sign-in");
  assert.equal(report.browserSignIn.afterCancel.connectionState, undefined, "Cancel ends the sign-in");

  await rm(log, { force: true });
  const settings = join(root, "gemini", "antigravity-acp", "settings.json");
  const refused = join(root, "auth-required");
  await mkdir(settings, { recursive: true });
  await writeFile(refused, "");
  process.env.FAKE_AGY_AUTH_REQUIRED = refused;
  const unreadable = runtime(join(root, "temp-settings"), () => Number.MAX_SAFE_INTEGER).providers;
  const settingsAttempts = 6;
  for (let attempt = 0; attempt < settingsAttempts; attempt += 1)
    await runCauseEffect(unreadable.ensureProvider("antigravity").pipe(Effect.ignore));
  const unreadableRow = antigravityRow(unreadable);
  report.settingsUnreadable = {
    attempts: settingsAttempts,
    spawns: (await starts()).length,
    state: unreadableRow?.state,
    message: unreadableRow?.message,
  };
  await stopAll(unreadable);
  await rm(settings, { recursive: true, force: true });
  await rm(refused);
  assert.equal(report.settingsUnreadable.spawns, 3, "three failed starts, then no more");
  assert.equal(unreadableRow?.state, "error");
  assert.equal(unreadableRow?.message, sourceText("error.provider.geminiSettingsUnreadable"));

  const later = runtime(join(root, "temp-settings-later"), () => Number.MAX_SAFE_INTEGER).providers;
  await runCauseEffect(later.ensureProvider("antigravity"));
  const startedState = antigravityRow(later)?.state;
  await mkdir(settings, { recursive: true });
  await writeFile(refused, "");
  const laterClient = later.clientFor("antigravity");
  assert.ok(laterClient, "the started provider has a client");
  const opened = await Effect.runPromise(
    Effect.result(laterClient.request("thread/start", { cwd: root, model: "gemini-fake" }, (value) => value)),
  );
  const chatError = Result.isFailure(opened)
    ? opened.failure.cause instanceof Error
      ? opened.failure.cause.message
      : String(opened.failure.cause)
    : null;
  await waitFor("the row to show the refusal", async () => antigravityRow(later)?.state === "error");
  const laterRow = antigravityRow(later);
  report.settingsUnreadableAfterStart = {
    before: startedState,
    chatError,
    state: laterRow?.state,
    message: laterRow?.message,
  };
  delete process.env.FAKE_AGY_AUTH_REQUIRED;
  await stopAll(later);
  await rm(settings, { recursive: true, force: true });
  await rm(refused);
  assert.equal(startedState, "available");
  assert.equal(chatError, sourceText("error.provider.geminiSettingsUnreadable"));
  assert.equal(laterRow?.message, sourceText("error.provider.geminiSettingsUnreadable"));

  await rm(log, { force: true });
  report.planChange = await readModelsAfterPlanChanges();
  assert.deepEqual(report.planChange, {
    atStart: ["gemini-hydrogen"],
    openChatTakes: { unknown: false, neon: true },
    whileRunning: ["gemini-neon", "gemini-hydrogen"],
    newProcessOpened: ["session/resume"],
    whileStopped: ["gemini-carbon", "gemini-neon", "gemini-hydrogen"],
    runningAtEnd: false,
  });

  report.passed = true;
} finally {
  for (const entry of await starts()) if (isProcessAlive(entry.pid)) process.kill(entry.pid);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
