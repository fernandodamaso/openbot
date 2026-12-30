import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentProviderId } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { isCauseCode } from "@openbot/telemetry";
import { Effect } from "effect";
import runtimeLock from "../native-runtime.lock.json";
import { shownFailureDetail } from "../src/backend/acp-flavor";
import { ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import { CONTINUED_REQUEST_NOTE, withoutTurnContext } from "../src/backend/agent/developer-instructions";
import {
  generateTextWithoutTools,
  ProfileGenerationFailed,
  ProviderReportedError,
} from "../src/backend/agent/profile-generation";
import { providerResetDelayMs, reportedRetryAfter } from "../src/backend/agent/provider-diagnostics";
import { ProviderRuntime } from "../src/backend/agent/provider-runtime";
import { providerFailureStatus } from "../src/backend/agent/provider-status";
import { refusedSessionFailure } from "../src/backend/agent/thread-items";
import { FAILOVER_CAUSES } from "../src/backend/agent/turn-lifecycle";
import { USAGE_LIMIT_METHOD } from "../src/backend/agent/usage-limit-gate";
import { workflowGenerationError } from "../src/backend/agent/workflow-generation-error";
import { type AgentClient, ProviderModelNotOfferedError } from "../src/backend/agent-client";
import { AgentStore } from "../src/backend/agent-store";
import { noteManagedStartFailure, resolveOpencodeCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { type AppServerNotification, isRecord } from "../src/backend/protocol";
import {
  BUILT_IN_PROVIDER_DRIVERS,
  NO_PROVIDER_CREDENTIALS,
  requireProviderDriver,
} from "../src/backend/provider-drivers";
import {
  installFakeAgent,
  providerExited,
  readJsonl,
  runTurn,
  startThread,
  stopClients,
  waitForProvider,
} from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/opencode-service-failure-e2e");
const WAIT_MS = 45_000;
const VERSION = "2.1.3";
const CUSTOM_MODEL = "cc/claude-sonnet-5-5";
const LOADING_REFUSAL_MS = 4_500;
const CONTEXT_FULL = "Context size has been exceeded.";
const WRAPPED_CONTEXT_FULL = `Engine protocol predict stream returned an error: {"code":500,"message":"${CONTEXT_FULL}","type":"server_error"}`;

type StartFailureCase =
  | "copyGone"
  | "copyBroken"
  | "copyBlockedThenGone"
  | "noCopyForThisComputer"
  | "configuredPath"
  | "nothingInstalled";

interface StartReport {
  state: string | undefined;
  message: string | null | undefined;
  starts: number;
  activationFailures: number;
}

interface ModelReport {
  refusals: number;
  prompts: number;
  notOffered: boolean;
  durationMs: number;
}

interface EffortGoneReport {
  status: string | null;
  error: string | null;
  reply: string;
  prompts: string[];
  sets: string[];
}

interface InvalidRequestReport {
  status: number;
  reason: string;
  newSession: boolean;
  error: string | null;
  causes: unknown[];
}

interface Report {
  passed: boolean;
  turn?: { error: string };
  oversizedEvent?: { error: string };
  workflowSteps?: Record<string, string>;
  usageLimits?: Record<string, string[]>;
  freeLimitResets?: Record<string, number | null>;
  goActive?: { error: string | null; causes: unknown[] };
  resetDelays?: Record<string, number | null>;
  storageFailure?: { error: string; diagnostics: string[] };
  providerLock?: { error: string | null };
  requestNotFound?: InvalidRequestReport[];
  otherApi?: InvalidRequestReport[];
  slowPlugins?: StartReport;
  stuckPlugins?: StartReport;
  blockedLocalService?: StartReport;
  loadingModel?: ModelReport;
  goneModel?: ModelReport;
  stuckModel?: ModelReport;
  effortGone?: Record<string, EffortGoneReport>;
  slowOtherProvider?: { otherProvider: string | undefined; models: string[] };
  stuckHelper?: { helperStopped: boolean; commandKept: boolean };
  startFailures?: Record<StartFailureCase, ReturnType<typeof providerFailureStatus>>;
}

const root = await mkdtemp(join(tmpdir(), "openbot-opencode-service-failure-e2e-"));
const report: Report = { passed: false };
const clients: AgentClient[] = [];

function openClient(executable: string, version: string, provider: AgentProviderId = "opencode"): AgentClient {
  const client = requireProviderDriver(provider).createClient(
    { executable, version, source: "managed" },
    10_000,
    NO_PROVIDER_CREDENTIALS,
  );
  clients.push(client);
  return client;
}

async function startFailures(): Promise<NonNullable<Report["startFailures"]>> {
  const broken = join(root, "broken-opencode");
  await writeFile(broken, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const gone = join(root, "store", "opencode");
  const blocked = join(root, "blocked-store", "opencode");
  noteManagedStartFailure(blocked, true);
  const failure = async (input: Parameters<typeof resolveOpencodeCli>[0]) => {
    const error = await Effect.runPromise(Effect.flip(resolveOpencodeCli(input)));
    return providerFailureStatus("opencode", error.cause, null);
  };
  const cases = {
    copyGone: await failure({ systemCandidates: [broken], bundledExecutable: gone }),
    copyBroken: await failure({ systemCandidates: [], bundledExecutable: broken }),
    copyBlockedThenGone: await failure({ systemCandidates: [broken], bundledExecutable: blocked }),
    noCopyForThisComputer: await failure({ systemCandidates: [broken], bundledExecutable: null }),
    nothingInstalled: await failure({ systemCandidates: [], bundledExecutable: gone }),
  };
  const configured = process.env.OPENBOT_OPENCODE_PATH;
  process.env.OPENBOT_OPENCODE_PATH = broken;
  try {
    return { ...cases, configuredPath: await failure({ bundledExecutable: gone }) };
  } finally {
    if (configured === undefined) delete process.env.OPENBOT_OPENCODE_PATH;
    else process.env.OPENBOT_OPENCODE_PATH = configured;
  }
}

async function stopStuckOpenCode(): Promise<NonNullable<Report["stuckHelper"]>> {
  const log = join(root, "stuck-helper.jsonl");
  const executable = join(root, "opencode-detached-helper", "bin", "opencode");
  await installFakeAgent(executable, "opencode-detached-helper", { FAKE_LOG: log });
  const client = openClient(executable, "2.6.7");
  client.start();
  const { agent, helper, command } = await waitFor(
    "OpenCode to start its helper",
    async () => (await readJsonl<{ agent: number; helper: number; command: number }>(log))[0],
  );
  try {
    process.kill(helper, "SIGSTOP");
    process.kill(agent, "SIGSTOP");
    await runCauseEffect(client.stop());
    const helperStopped = await waitFor("the stuck helper to stop", () => providerExited(helper), 5_000).catch(
      () => false,
    );
    return { helperStopped, commandKept: !providerExited(command) };
  } finally {
    for (const pid of [helper, command]) if (!providerExited(pid)) process.kill(pid, "SIGKILL");
  }
}

async function turnWithModelRefusals(name: string, refusals: number, refusalMs: number): Promise<ModelReport> {
  const folder = join(root, name);
  const log = join(folder, "fake.jsonl");
  const executable = join(folder, "bin", "opencode");
  await installFakeAgent(executable, "opencode-model-loading", {
    FAKE_LOG: log,
    FAKE_OPENCODE_MODEL_REFUSALS: String(refusals),
    FAKE_OPENCODE_REFUSAL_MS: String(refusalMs),
  });
  const client = openClient(executable, "2.6.6");
  client.start();
  const thread = await startThread(client, { cwd: folder });
  const startedAt = Date.now();
  const failure = await runTurn(client, thread, { model: CUSTOM_MODEL, timeoutMs: 60_000 }).then(
    () => null,
    (error: unknown) => error,
  );
  const durationMs = Date.now() - startedAt;
  if (failure !== null && !(failure instanceof ProviderModelNotOfferedError)) throw failure;
  const events = (await readJsonl<{ event: string }>(log)).map((entry) => entry.event);
  return {
    refusals: events.filter((event) => event === "model-refused").length,
    prompts: events.filter((event) => event === "prompt").length,
    notOffered: failure !== null,
    durationMs,
  };
}

async function turnWithGoneEffort(name: string, env: Record<string, string>): Promise<EffortGoneReport> {
  const folder = join(root, name);
  const log = join(folder, "fake.jsonl");
  const executable = join(folder, "bin", "opencode");
  await installFakeAgent(executable, "opencode-effort-gone", { FAKE_LOG: log, ...env });
  const client = openClient(executable, "2.4.5");
  client.start();
  const thread = await startThread(client, { cwd: folder });
  const model = "ollama/qwen38-64k:latest";
  const { status, error, reply } = await runTurn(client, thread, { model, effort: "medium", text: "List the files." });
  const events = await readJsonl<{ event: string; text?: string; configId?: string; value?: string }>(log);
  const firstPrompt = events.findIndex(({ event }) => event === "prompt");
  return {
    status,
    error,
    reply,
    prompts: events.flatMap(({ event, text }) => (event === "prompt" && text !== undefined ? [text] : [])),
    sets: events
      .slice(firstPrompt)
      .flatMap(({ event, configId, value }) => (event === "set" ? [`${configId}=${value}`] : [])),
  };
}

async function runInvalidRequestTurn(status: number, reason: string): Promise<InvalidRequestReport> {
  const folder = await mkdtemp(join(root, "opencode-invalid-request-"));
  const executable = join(folder, "bin", "opencode");
  await installFakeAgent(executable, "opencode-service-failure", {
    FAKE_OPENCODE_ERROR_NAME: "provider.invalid-request",
    FAKE_OPENCODE_ERROR_MESSAGE: `Internal error: ${reason}`,
    FAKE_OPENCODE_ERROR_STATUS: String(status),
  });
  const client = openClient(executable, VERSION);
  const causes: unknown[] = [];
  let refusedRequest = false;
  client.on("notification", (notification: AppServerNotification) => {
    if (notification.method !== "error" || !isRecord(notification.params)) return;
    causes.push(notification.params.causeCode);
    refusedRequest = notification.params.refusedRequest === true;
  });
  client.start();
  const workspace = join(folder, "workspace");
  await mkdir(workspace);
  const { error } = await runTurn(client, await startThread(client, { cwd: workspace }));
  const newSession = refusedRequest || refusedSessionFailure("opencode", error ?? "") !== null;
  return { status, reason, error, causes, newSession };
}

async function workflowStepError(
  name: string,
  env: Record<string, string>,
  provider: "opencode" | "antigravity" | "grok" = "opencode",
  closesOutputBeforeExit = false,
): Promise<[string, string]> {
  const executable = join(root, `step ${name}`, "bin", provider);
  await installFakeAgent(executable, "opencode-service-failure", env);
  if (closesOutputBeforeExit) {
    await rename(executable, `${executable}-agent`);
    await writeFile(executable, `#!/bin/sh\n"${executable}-agent" "$@"\nexec 1>&-\nsleep 0.7\nexit 1\n`);
    await chmod(executable, 0o755);
  }
  const client = openClient(executable, "2.6.6", provider);
  const failure = await Effect.runPromise(
    generateTextWithoutTools(
      client,
      {
        id: "opencode/big-pickle",
        provider,
        name: "Big Pickle",
        description: "",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: ["medium"],
      },
      "Translate this line.",
    ).pipe(Effect.flip),
  );
  assert.ok(failure instanceof ProfileGenerationFailed, `The ${name} step fails as a generation.`);
  return [name, workflowGenerationError(failure.cause, provider)];
}

function providerRuntime(
  folder: string,
  options: {
    requestTimeoutMs: number;
    bundledExecutables: { opencode: string; kimi?: string };
    preferredProvider?: "acp";
  },
): ProviderRuntime {
  const store = new AgentStore(
    join(folder, "profile"),
    join(folder, "home"),
    new OpenBotDatabase(join(folder, "profile")),
  );
  return new ProviderRuntime({
    offProviders: BUILT_IN_PROVIDER_DRIVERS.map((driver) => driver.id).filter(
      (id) => !Object.hasOwn(options.bundledExecutables, id) && id !== options.preferredProvider,
    ),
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
      isStopping: () => false,
      isProviderBusy: () => false,
      isAgentBusy: () => false,
      isProviderAssigned: () => true,
      onAgentClientLost: () => Effect.void,
      sharedRoot: () => join(folder, "shared"),
      onProviderResumed: () => undefined,
      onProviderActivated: () => Effect.void,
      captureConfigRevision: () => 0,
    },
    emit: () => undefined,
    emitError: () => undefined,
    requestTimeoutMs: options.requestTimeoutMs,
    preferredProvider: options.preferredProvider ?? "opencode",
    clientFactory: null,
    bundledExecutables: options.bundledExecutables,
    saveInstalledCliChoice: () => Effect.void,
    credentials: { ...NO_PROVIDER_CREDENTIALS, providerTempDirectory: join(folder, "temp") },
    redactMcp: (text) => text,
  });
}

async function startWithActivationFailures(
  name: string,
  activationFailures: number,
  requestTimeoutMs: number,
  activationDelayMs: number,
  settled: (row: { state: string; message: string | null } | undefined) => boolean,
  activationError?: "server-unavailable",
  startCount = 1,
): Promise<StartReport> {
  const folder = join(root, name);
  const log = join(folder, "fake.jsonl");
  const executable = join(folder, "runtime", "opencode", "bin", "opencode");
  await installFakeAgent(executable, "opencode-plugin-activation", {
    FAKE_LOG: log,
    FAKE_OPENCODE_ACTIVATION_FAILURES: String(activationFailures),
    FAKE_OPENCODE_ACTIVATION_DELAY_MS: String(activationDelayMs),
    ...(activationError ? { FAKE_OPENCODE_ACTIVATION_ERROR: activationError } : {}),
  });
  const providers = providerRuntime(folder, { requestTimeoutMs, bundledExecutables: { opencode: executable } });
  const row = () => providers.status().providers?.find((candidate) => candidate.id === "opencode");
  try {
    for (let start = 0; start < startCount; start++) {
      await runCauseEffect(providers.ensureProvider("opencode").pipe(Effect.ignore));
      await waitForProvider(`${name} to settle`, () => settled(row()), WAIT_MS);
    }
    const entries = await readJsonl<{ event: string }>(log);
    return {
      state: row()?.state,
      message: row()?.message,
      starts: entries.filter((entry) => entry.event === "start").length,
      activationFailures: entries.filter((entry) => entry.event === "plugins-activating").length,
    };
  } finally {
    for (const client of await runCauseEffect(providers.dispose())) await runCauseEffect(client.stop());
  }
}

async function modelsWhileAnotherProviderStarts(): Promise<NonNullable<Report["slowOtherProvider"]>> {
  const folder = join(root, "slow-other-provider");
  const opencode = join(folder, "runtime", "opencode", "bin", "opencode");
  const kimi = join(folder, "runtime", "kimi", "bin", "kimi");
  await installFakeAgent(opencode, "opencode-plugin-activation", {
    FAKE_LOG: join(folder, "fake.jsonl"),
    FAKE_OPENCODE_ACTIVATION_FAILURES: "0",
    FAKE_OPENCODE_ACTIVATION_DELAY_MS: "0",
  });
  await mkdir(join(kimi, ".."), { recursive: true });
  await writeFile(
    kimi,
    `#!/bin/sh\ncase "$1" in --version) echo "${runtimeLock.kimi.version}"; exit 0;; esac\nexec sleep 60\n`,
  );
  await chmod(kimi, 0o755);
  const savedKimiPath = process.env.OPENBOT_KIMI_PATH;
  process.env.OPENBOT_KIMI_PATH = kimi;
  const providers = providerRuntime(folder, {
    requestTimeoutMs: 8_000,
    bundledExecutables: { opencode, kimi },
    preferredProvider: "acp",
  });
  const state = (id: string) => providers.status().providers?.find((row) => row.id === id)?.state;
  const models = () => providers.listModels().flatMap(({ provider, id }) => (provider === "opencode" ? [id] : []));
  const started = runCauseEffect(providers.start().pipe(Effect.ignore));
  try {
    await waitForProvider("OpenCode to list its models", () => models().length > 0, WAIT_MS);
    return { otherProvider: state("kimi"), models: models() };
  } finally {
    for (const client of await runCauseEffect(providers.dispose())) await runCauseEffect(client.stop());
    await started;
    if (savedKimiPath === undefined) delete process.env.OPENBOT_KIMI_PATH;
    else process.env.OPENBOT_KIMI_PATH = savedKimiPath;
  }
}

try {
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const executable = join(root, "opencode", "bin", "opencode");
  await installFakeAgent(executable, "opencode-service-failure");
  const client = openClient(executable, VERSION);
  client.start();
  const { error } = await runTurn(client, await startThread(client, { cwd: workspace }));
  assert.equal(error, sourceText("error.provider.opencodeServiceFailure"), "A failed turn names OpenCode's service.");
  report.turn = { error };

  const oversizedExecutable = join(root, "opencode-oversized-event", "bin", "opencode");
  await installFakeAgent(oversizedExecutable, "opencode-service-failure", { FAKE_OPENCODE_ERROR_NAME: "SseError" });
  const oversizedClient = openClient(oversizedExecutable, VERSION);
  oversizedClient.start();
  const { error: oversizedError } = await runTurn(
    oversizedClient,
    await startThread(oversizedClient, { cwd: workspace }),
  );
  assert.equal(
    oversizedError,
    sourceText("error.provider.opencodeEventTooLarge"),
    "A turn that OpenCode stopped for an oversized event names the large file.",
  );
  report.oversizedEvent = { error: oversizedError };

  const refusal = (errorName: string, message: string) => ({
    FAKE_OPENCODE_ERROR_NAME: errorName,
    FAKE_OPENCODE_ERROR_MESSAGE: `Internal error: ${message}`,
  });
  report.workflowSteps = Object.fromEntries(
    await Promise.all([
      workflowStepError("service failure", {}),
      workflowStepError("no answer", { FAKE_OPENCODE_PROMPT: "empty" }),
      workflowStepError("stopped", { FAKE_OPENCODE_PROMPT: "exit" }),
      workflowStepError("stopped, exit first", { FAKE_OPENCODE_PROMPT: "exit-with-open-output" }),
      workflowStepError("stopped, closed output first", { FAKE_OPENCODE_PROMPT: "exit" }, "opencode", true),
      workflowStepError("no answer with a provider name", { FAKE_OPENCODE_PROMPT: "empty" }, "grok"),
      workflowStepError("output limit", refusal("output-limit", "The reply is too long.")),
      workflowStepError("out of memory", refusal("provider.internal", "CUDA out of memory")),
      workflowStepError("shared context full", refusal("provider.internal", CONTEXT_FULL)),
      workflowStepError("wrapped shared context full", refusal("provider.internal", WRAPPED_CONTEXT_FULL)),
      workflowStepError("provider reason", refusal("unknown", "The widget is upside down.")),
      workflowStepError("other API", refusal("provider.invalid-request", "Claude models must use /v1/messages")),
      workflowStepError("no credit", refusal("unknown", "402 Payment Required")),
      workflowStepError("signed out", { FAKE_OPENCODE_PROMPT: "signed-out" }, "antigravity"),
    ]),
  );
  assert.deepEqual(
    report.workflowSteps,
    {
      "service failure": sourceText("error.provider.opencodeServiceFailure"),
      "no answer": sourceText("error.workflow.modelNoAnswer"),
      stopped: sourceText("error.workflow.modelStopped"),
      "stopped, exit first": sourceText("error.workflow.modelStopped"),
      "stopped, closed output first": sourceText("error.workflow.modelStopped"),
      "no answer with a provider name": sourceText("error.workflow.modelNoAnswer"),
      "output limit": sourceText("error.provider.opencodeOutputLimitNoLowerEffort"),
      "out of memory": sourceText("error.provider.opencodeOutOfMemory"),
      "shared context full": sourceText("error.provider.modelServerContextFull"),
      "wrapped shared context full": sourceText("error.provider.modelServerContextFull"),
      "provider reason": sourceText("error.workflow.providerRefused", {
        reason: "Internal error: The widget is upside down.",
      }),
      "other API": sourceText("error.workflow.providerRefused", { reason: "Claude models must use /v1/messages" }),
      "no credit": sourceText("error.workflow.providerBilling"),
      "signed out": sourceText("error.provider.antigravitySignIn"),
    },
    "A failed workflow model step says why, and keeps a reason that it showed before.",
  );
  const writtenOutput = sourceText("error.provider.acpProcessStoppedWithOutput", {
    provider: "OpenCode",
    detail: "The plugin folder is missing.",
  });
  const exitError = (text: string) =>
    workflowGenerationError(
      new Error(sourceText("error.agent.profileFailed"), { cause: new ProviderReportedError(text, "provider_exited") }),
      "opencode",
    );
  assert.equal(
    exitError(writtenOutput),
    sourceText("error.workflow.providerRefused", { reason: writtenOutput }),
    "What a provider wrote before it stopped stays in the step error.",
  );
  assert.equal(
    exitError(sourceText("error.provider.cpuUnsupported")),
    sourceText("error.provider.cpuUnsupported"),
    "A known cause of a stopped provider stays, because the same step fails again.",
  );
  assert.equal(
    exitError(sourceText("error.provider.piThreadStopped")),
    sourceText("error.workflow.modelStopped"),
    "A stopped Pi does not tell a workflow user to send a message.",
  );
  const contextOverflow = sourceText("error.provider.customEndpointContextOverflow", { provider: "My llama server" });
  assert.equal(
    workflowGenerationError(
      new Error(sourceText("error.agent.profileFailed"), {
        cause: new ProviderReportedError(contextOverflow, "invalid_request"),
      }),
      "opencode",
    ),
    contextOverflow,
    "A step that does not fit in the window of a custom provider keeps the advice that names it.",
  );

  const failingTurn = async (name: string, environment: Record<string, string>) => {
    const failingExecutable = join(root, name, "bin", "opencode");
    await installFakeAgent(failingExecutable, "opencode-service-failure", environment);
    const failingClient = openClient(failingExecutable, VERSION);
    const notifications: AppServerNotification[] = [];
    failingClient.on("notification", (notification) => notifications.push(notification));
    failingClient.start();
    const { error } = await runTurn(failingClient, await startThread(failingClient, { cwd: workspace }));
    return { error, notifications };
  };

  const usageLimitSignals = async (errorName: string): Promise<[string, string[]]> => {
    const { notifications } = await failingTurn(errorName, {
      FAKE_OPENCODE_ERROR_NAME: errorName,
      FAKE_OPENCODE_ERROR_MESSAGE: "Internal error: This model is paused.",
    });
    const methods = notifications.map(({ method }) => method);
    return [errorName, methods.filter((method) => method === USAGE_LIMIT_METHOD || method === "error")];
  };
  const heldLimits = ["provider.go-limit", "provider.budget-limit", "provider.free-limit", "provider.go-active"];
  const refusedLimits = ["provider.model-budget-limit", "provider.quota"];
  report.usageLimits = Object.fromEntries(await Promise.all([...heldLimits, ...refusedLimits].map(usageLimitSignals)));
  assert.deepEqual(
    report.usageLimits,
    Object.fromEntries([
      ...heldLimits.map((errorName) => [errorName, [USAGE_LIMIT_METHOD, "error"]]),
      ...refusedLimits.map((errorName) => [errorName, ["error"]]),
    ]),
    "An OpenCode Go, workspace or free limit asks to hold the message, whatever its text.",
  );

  const freeLimitReset = async (name: string, retryAfterMs: string): Promise<[string, number | null]> => {
    const { notifications } = await failingTurn(`free reset ${name}`, {
      FAKE_OPENCODE_ERROR_NAME: "provider.free-limit",
      FAKE_OPENCODE_ERROR_MESSAGE: "Internal error: Free usage exceeded.",
      FAKE_OPENCODE_ERROR_STATUS: "429",
      ...(retryAfterMs ? { FAKE_OPENCODE_RETRY_AFTER_MS: retryAfterMs } : {}),
    });
    const [reset] = notifications.flatMap(({ method, params }) =>
      method === USAGE_LIMIT_METHOD && isRecord(params) && typeof params.resetsAt === "number"
        ? [Math.round((params.resetsAt * 1_000 - Date.now()) / 60_000)]
        : [],
    );
    return [name, reset ?? null];
  };
  report.freeLimitResets = Object.fromEntries(
    await Promise.all([
      freeLimitReset("two hours", String(2 * 60 * 60_000)),
      freeLimitReset("no time", ""),
      freeLimitReset("months away", String(200 * 24 * 60 * 60_000)),
    ]),
  );
  assert.deepEqual(
    report.freeLimitResets,
    { "two hours": 120, "no time": null, "months away": null },
    "A used-up free limit holds the message until the time that the provider reports.",
  );

  const goActive = await failingTurn("opencode-go-active", {
    FAKE_OPENCODE_ERROR_NAME: "provider.go-active",
    FAKE_OPENCODE_ERROR_MESSAGE: "Internal error: OpenCode Go is active. Switch to an OpenCode Go model to keep going.",
    FAKE_OPENCODE_ERROR_STATUS: "429",
  });
  report.goActive = {
    error: goActive.error,
    causes: goActive.notifications.flatMap(({ method, params }) =>
      method === "error" && isRecord(params) ? [params.causeCode] : [],
    ),
  };
  assert.deepEqual(
    report.goActive,
    { error: sourceText("error.provider.opencodeFreeLimitWithGo"), causes: ["usage_limit"] },
    "A used-up free limit in a workspace with OpenCode Go names the limit and the next step.",
  );

  const resetDelay = async (name: string, errorName: string, retryAfterMs: number, text = "This model is paused.") => {
    const { error, notifications } = await failingTurn(`reset ${name}`, {
      FAKE_OPENCODE_ERROR_NAME: errorName,
      FAKE_OPENCODE_ERROR_MESSAGE: `Internal error: ${text}`,
      FAKE_OPENCODE_ERROR_STATUS: "429",
      FAKE_OPENCODE_RETRY_AFTER_MS: String(retryAfterMs),
    });
    const errors = notifications.filter(({ method }) => method === "error");
    assert.equal(errors.length, 1, `The limit "${name}" reports one error.`);
    const { retryAfterMs: reported } = reportedRetryAfter(errors[0]?.params);
    return [name, providerResetDelayMs(error ?? "", reported)] as const;
  };
  const day = 24 * 60 * 60_000;
  report.resetDelays = Object.fromEntries(
    await Promise.all([
      resetDelay("quota", "provider.quota", 8_273_000),
      resetDelay("rate limit", "provider.rate-limit", 8_273_000),
      resetDelay("longer time in the text", "provider.quota", 8_273_000, "Usage limit reached, resets in 3 hours."),
      resetDelay("shorter time in the text", "provider.quota", 8_273_000, "Usage limit reached, resets in 1 hour."),
      resetDelay("short default", "provider.quota", 30_000),
      resetDelay("months away", "provider.quota", 200 * day),
      resetDelay("server failure", "provider.internal", 8_273_000),
    ]),
  );
  assert.deepEqual(
    report.resetDelays,
    {
      quota: 8_273_000,
      "rate limit": 8_273_000,
      "longer time in the text": 10_800_000,
      "shorter time in the text": 8_273_000,
      "short default": null,
      "months away": null,
      "server failure": null,
    },
    "A limit ends at the provider's Retry-After time, unless that time is very short or months away.",
  );

  const storageExecutable = join(root, "opencode-storage-failure", "bin", "opencode");
  await installFakeAgent(storageExecutable, "opencode-service-failure", {
    FAKE_OPENCODE_ERROR_NAME: "unknown",
    FAKE_OPENCODE_ERROR_MESSAGE: "Internal error: Failed to execute statement",
  });
  const storageClient = openClient(storageExecutable, VERSION);
  const storageDiagnostics: string[] = [];
  storageClient.on("diagnostic", (message) => storageDiagnostics.push(message));
  storageClient.start();
  const { error: storageError } = await runTurn(storageClient, await startThread(storageClient, { cwd: workspace }));
  assert.equal(
    storageError,
    sourceText("error.provider.opencodeStorageFailure"),
    "A turn that OpenCode could not save shows plain text, not the SQL error.",
  );
  assert.deepEqual(
    storageDiagnostics,
    [],
    "A turn that OpenCode could not save sends no diagnostic, so no notification shows the SQL error.",
  );
  report.storageFailure = { error: storageError, diagnostics: storageDiagnostics };

  const providerLockExecutable = join(root, "opencode-provider-lock", "bin", "opencode");
  await installFakeAgent(providerLockExecutable, "opencode-service-failure", {
    FAKE_OPENCODE_ERROR_NAME: "provider.internal",
    FAKE_OPENCODE_ERROR_MESSAGE: "Internal error: database is locked",
  });
  const providerLockClient = openClient(providerLockExecutable, VERSION);
  providerLockClient.start();
  const { error: providerLockError } = await runTurn(
    providerLockClient,
    await startThread(providerLockClient, { cwd: workspace }),
  );
  assert.notEqual(
    providerLockError,
    sourceText("error.provider.opencodeStorageFailure"),
    "A model provider's own lock error is not shown as an OpenCode storage failure.",
  );
  report.providerLock = { error: providerLockError };

  const missing = await Promise.all(
    [
      "Provider request failed with HTTP 404: 404 page not found",
      "Provider request failed with HTTP 404 (POST https://models.example/v1/chat/completions)",
      "Provider request failed with HTTP 404: <h1>Not Found</h1>",
      "Provider request failed with HTTP 404: {'msg':'no such page'}",
      "Provider request failed with HTTP 404",
      "Not Found",
      "Resource not found",
      "Invalid URL (POST /v1/chat/completions)",
      'model "llama9" not found, try pulling it first',
      "The model 'gpt-9.1' does not exist or you do not have access to it.",
    ].map((reason) => runInvalidRequestTurn(404, reason)),
  );
  for (const { reason, error, causes, newSession } of missing) {
    assert.equal(
      error,
      sourceText("error.provider.opencodeRequestNotFound", { detail: shownFailureDetail(reason, 100) }),
      `An HTTP 404 with "${reason}" shows plain text.`,
    );
    assert.equal(newSession, false, `An HTTP 404 with "${reason}" is not sent again to the same address.`);
    assert.ok(
      causes.length === 1 && causes.every((cause) => isCauseCode(cause) && FAILOVER_CAUSES.has(cause)),
      `An HTTP 404 with "${reason}" starts a backup model.`,
    );
  }
  const refused = await Promise.all([
    runInvalidRequestTurn(404, "Item with id 'rs_1' not found. Items are not persisted when store is set to false."),
    runInvalidRequestTurn(404, "Provider request failed with HTTP 404: {'msg':'Item with id rs_1 not found.'}"),
    runInvalidRequestTurn(404, "No endpoints found that support input audio"),
    runInvalidRequestTurn(404, "Encrypted payloads can only be replayed to the endpoint that created them."),
    runInvalidRequestTurn(400, "Encrypted reasoning for this model is not supported"),
    runInvalidRequestTurn(400, "The model gpt-9 does not exist"),
  ]);
  for (const { status, reason, newSession } of refused)
    assert.equal(newSession, true, `An HTTP ${status} with "${reason}" still starts a new session.`);
  report.requestNotFound = [...missing, ...refused];

  const otherApi = await Promise.all([
    runInvalidRequestTurn(400, "Claude models must be called via /v1/messages (Anthropic Messages API)"),
    runInvalidRequestTurn(404, "Claude models must be called via /v1/messages (Anthropic Messages API)"),
    runInvalidRequestTurn(400, "claude-opus-5-5 is served on POST /v1/messages"),
    runInvalidRequestTurn(400, "gemini-4-carbon is served on POST /v1beta/models/gemini-4-carbon:generateContent"),
    runInvalidRequestTurn(400, "This site has disabled the /v1/chat/completions endpoint; use /v1/responses instead"),
    runInvalidRequestTurn(400, "本站已停用 /v1/chat/completions 接口，请改用 /v1/responses（Responses API）"),
    runInvalidRequestTurn(404, "This model is only supported in v1/responses and not in v1/chat/completions."),
    runInvalidRequestTurn(400, 'model "gpt-6-luna" is not accessible via the /chat/completions endpoint'),
  ]);
  for (const { status, reason, error, causes, newSession } of otherApi) {
    assert.equal(
      error,
      sourceText("error.provider.opencodeModelNeedsOtherApi", { detail: reason }),
      `An HTTP ${status} with "${reason}" says that the model does not work through this provider.`,
    );
    assert.equal(newSession, false, `An HTTP ${status} with "${reason}" is not sent again in a new session.`);
    assert.ok(
      causes.length === 1 && causes.every((cause) => isCauseCode(cause) && FAILOVER_CAUSES.has(cause)),
      `An HTTP ${status} with "${reason}" starts a backup model.`,
    );
  }
  const otherRefusals = await Promise.all([
    runInvalidRequestTurn(400, "Upstream request failed"),
    runInvalidRequestTurn(400, "Request to /v1/chat/completions failed: messages must alternate between roles"),
    runInvalidRequestTurn(400, "File inputs are not supported in /v1/chat/completions. Use /v1/responses instead."),
    runInvalidRequestTurn(400, "Unsupported parameter: 'seed'. This model must use /v1/responses for it."),
    runInvalidRequestTurn(
      400,
      "Function tools with reasoning_effort are not supported for gpt-6-luna in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.",
    ),
  ]);
  for (const { status, reason, newSession } of otherRefusals)
    assert.equal(newSession, true, `An HTTP ${status} with "${reason}" still starts a new session.`);
  report.otherApi = [...otherApi, ...otherRefusals];

  report.slowPlugins = await startWithActivationFailures(
    "slow-plugins",
    2,
    10_000,
    0,
    (row) => row?.state !== "starting",
  );
  assert.equal(report.slowPlugins.state, "available", "OpenCode starts once its plugins finish loading.");
  assert.equal(report.slowPlugins.starts, 1, "The first start waits for the plugins; it does not fail.");
  assert.equal(report.slowPlugins.activationFailures, 2);

  report.stuckPlugins = await startWithActivationFailures(
    "stuck-plugins",
    -1,
    6_000,
    1_500,
    (row) => row?.state === "error",
  );
  assert.equal(
    report.stuckPlugins.message,
    sourceText("error.provider.opencodeStillStarting"),
    "A start that OpenCode's plugins never let finish shows plain text.",
  );
  assert.equal(report.stuckPlugins.starts, 1, "The model list is asked again inside the same start.");
  assert.ok(report.stuckPlugins.activationFailures > 1, "The start asks again before it gives up.");

  report.blockedLocalService = await startWithActivationFailures(
    "blocked-local-service",
    -1,
    6_000,
    0,
    (row) => row?.state === "error",
    "server-unavailable",
    3,
  );
  assert.equal(report.blockedLocalService.starts, 3, "Each request starts OpenCode again.");
  assert.equal(
    report.blockedLocalService.message,
    sourceText("error.provider.opencodeLocalServiceBlocked"),
    "Starts that fail many times in a row still say what can block OpenCode's local service.",
  );

  [report.loadingModel, report.goneModel, report.stuckModel] = await Promise.all([
    turnWithModelRefusals("loading-model", 2, LOADING_REFUSAL_MS),
    turnWithModelRefusals("gone-model", -1, 0),
    turnWithModelRefusals("stuck-model", -1, LOADING_REFUSAL_MS),
  ]);
  assert.equal(report.loadingModel.notOffered, false, "A turn waits for a model that OpenCode still loads.");
  assert.equal(report.loadingModel.refusals, 2);
  assert.equal(report.loadingModel.prompts, 1, "The message is sent one time, after the model is set.");
  assert.equal(report.goneModel.notOffered, true, "A model that OpenCode does not have is refused.");
  assert.equal(report.goneModel.refusals, 1, "A quick refusal is final, so the agent can use its backup at once.");
  assert.equal(report.goneModel.prompts, 0);
  assert.equal(report.stuckModel.notOffered, true, "A load that never ends does not hold the turn without end.");
  assert.ok(report.stuckModel.refusals > 1);
  assert.ok(report.stuckModel.durationMs <= WAIT_MS + LOADING_REFUSAL_MS, "The wait for the model has a limit.");
  assert.equal(report.stuckModel.prompts, 0);

  const [beforeAnswer, afterTool, goneTwice, notReset, otherRoute] = await Promise.all([
    turnWithGoneEffort("effort-gone-before-answer", {}),
    turnWithGoneEffort("effort-gone-after-tool", { FAKE_OPENCODE_WORK_BEFORE_FAILURE: "1" }),
    turnWithGoneEffort("effort-gone-twice", { FAKE_OPENCODE_FAILING_PROMPTS: "2" }),
    turnWithGoneEffort("effort-gone-not-reset", { FAKE_OPENCODE_REFUSES_MODEL_RESET: "1" }),
    turnWithGoneEffort("effort-other-route", {
      FAKE_OPENCODE_ERROR_MESSAGE: "Internal error: No route for ollama/qwen38-64k:latest",
    }),
  ]);
  report.effortGone = { beforeAnswer, afterTool, goneTwice, notReset, otherRoute };
  for (const continued of [beforeAnswer, afterTool]) {
    assert.equal(continued.status, "completed", "A turn continues after OpenCode drops the effort of its model.");
    assert.equal(continued.error, null);
    assert.deepEqual(continued.sets, ["model=ollama/qwen38-64k:latest"], "Only the model is set again.");
    assert.equal(continued.prompts.length, 2);
    assert.equal(continued.prompts[1], CONTINUED_REQUEST_NOTE, "The second prompt does not repeat the message.");
    assert.equal(withoutTurnContext(CONTINUED_REQUEST_NOTE).trim(), "", "The note never shows as a user message.");
  }
  assert.equal(beforeAnswer.reply, "Finished.");
  assert.ok(afterTool.reply.startsWith("I list the files."), "The text from before the error stays.");
  assert.ok(afterTool.reply.endsWith("Finished."));
  const unavailable = "Variant unavailable for ollama/qwen38-64k:latest: medium";
  for (const failed of [goneTwice, notReset]) {
    assert.equal(failed.status, "failed");
    assert.ok(failed.error?.includes(unavailable), "A turn that cannot continue shows OpenCode's error.");
  }
  assert.equal(goneTwice.prompts.length, 2, "A turn continues one time only.");
  assert.equal(notReset.prompts.length, 1, "No prompt follows when the model cannot be set again.");
  assert.equal(otherRoute.status, "failed");
  assert.equal(otherRoute.prompts.length, 1, "Another missing route is not sent again.");

  report.slowOtherProvider = await modelsWhileAnotherProviderStarts();
  assert.ok(report.slowOtherProvider.models.includes("opencode/big-pickle"));
  assert.equal(
    report.slowOtherProvider.otherProvider,
    "checking",
    "The models of a ready provider show while another provider still starts.",
  );

  report.stuckHelper = await stopStuckOpenCode();
  assert.ok(report.stuckHelper.helperStopped, "The helper of a stuck OpenCode stops with it.");
  assert.ok(report.stuckHelper.commandKept, "Another process that OpenCode started keeps running.");

  report.startFailures = await startFailures();
  const notDownloaded = {
    state: "not-installed",
    version: null,
    message: sourceText("error.provider.opencodeMissing"),
  };
  const notStarted = { state: "error", version: null, message: sourceText("error.provider.opencodeNotStarted") };
  assert.deepEqual(
    report.startFailures,
    {
      copyGone: notDownloaded,
      copyBroken: notStarted,
      copyBlockedThenGone: notStarted,
      noCopyForThisComputer: notStarted,
      nothingInstalled: notDownloaded,
      configuredPath: notStarted,
    },
    "A missing OpenBot copy is named, not the installed OpenCode that does not start.",
  );
  report.passed = true;
} finally {
  await stopClients(clients);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
