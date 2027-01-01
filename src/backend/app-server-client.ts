import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { agentProviderName } from "@openbot/contracts/ipc";
import { type DynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import type { CauseCode } from "@openbot/telemetry";
import { Deferred, Effect, Fiber, Result, Schema } from "effect";
import { retryNoticeCause } from "./agent/codex-error-cause";
import { repeatsTokenCount, type TokenCounter } from "./agent/codex-token-count";
import { type CodexPictureAccess, codexCommandSteerNote, isTurnContextBlock } from "./agent/developer-instructions";
import { CHATGPT_FREE_PLAN } from "./agent/provider-account-pool";
import { isMcpSignInDiagnostic, LOG_TIMESTAMP_PREFIX } from "./agent/provider-diagnostics";
import { TurnContext } from "./agent/turn-context";
import { leaveOutRefusedFolders } from "./agent/workspace-sandbox";
import {
  AgentProcessExitError,
  type AgentProvider,
  type CommandWaitTarget,
  type ModelResponseSignal,
  ProviderSessionBusyError,
  ProviderStoppedError,
  RequestTimeoutError,
  type ThreadMcpTools,
} from "./agent-client";
import { withLowMemoryExit } from "./agent-process-scope";
import { cliSpawnTarget, codexReportsThreadMcpTools } from "./cli";
import { CodexCommandWaits } from "./codex-command-waits";
import { listedFixedEffort, noteListedEffort, sentEffort, withoutEffort } from "./codex-fixed-efforts";
import { codexLeftOutTools } from "./codex-mcp-tools";
import { windowsCommandNoProxy, withLocalAddressesDirect } from "./codex-proxy-bypass";
import { codexRefusedFolders, type SandboxFolders, sandboxFolderNames } from "./codex-sandbox-log";
import { sessionScriptOutputs } from "./codex-script-outputs";
import { sessionWaitTargets } from "./codex-session-waits";
import { encodedAfterProvider, listedModelValue } from "./encoded-model-id";
import { JsonLineDecoder, LineTooLongError } from "./jsonl";
import { type CodexMcpRelaySpec, MCP_RECONNECT_HEADER } from "./mcp-provider-shapes";
import { startMcpToolFilterRelay } from "./mcp-tool-filter-relay";
import { codexHomeDirectory, type SpawnTarget } from "./process-confinement";
import { type ProcessLaunch, type StreamedProcess, stopUnspawned } from "./process-launch";
import {
  type AppServerNotification,
  type AppServerRequest,
  decodeRecordResponse,
  getRecord,
  getString,
  isRecord,
  type RequestId,
  type ResponseDecoder,
  type RpcError,
  type RpcMessage,
  type ThreadItem,
} from "./protocol";
import { ProviderClientOperationError, toProviderClientOperationError } from "./provider-client-effects";
import {
  PROVIDER_HISTORY_PAGE_SIZE,
  type ProviderHistoryConsumer,
  type ProviderHistoryFragment,
  type ProviderHistoryRequest,
} from "./provider-history";
import { endProcessGroupOnExit, PROVIDER_PROCESS_GROUP, withParentDeathSignal } from "./provider-process-group";
import { registerProviderProcess } from "./provider-processes";
import { createDiagnosticStream } from "./stderr-diagnostics";
import { TURN_SILENCE_NOTICE_MS, type TurnSilence, turnSilenceSince } from "./turn-silence";
import { endProcessTree } from "./windows-process-tree";

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

interface ClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string];
}

interface McpRetry {
  readonly at: number;
  readonly delay: number;
}

const nextMcpRetry = (last: McpRetry | undefined): McpRetry => {
  const delay = last ? Math.min(last.delay * 2, CODEX_MCP_RETRY_MS.max) : CODEX_MCP_RETRY_MS.first;
  return { at: Date.now() + delay, delay };
};

export function codexMcpConnectionClosed(item: DynamicRecord): boolean {
  if (item.type !== "mcpToolCall" || item.status !== "failed" || !isRecord(item.error)) return false;
  return CODEX_MCP_CONNECTION_CLOSED.test(getString(item.error, "message") ?? "");
}

export const CODEX_CLEAN_EXIT = "Codex App Server exited with code 0.";
const CRASH_RECORD = /\bpanicked at\b|^(?:\S+\s+)?FATAL\s|^(?:[A-Za-z]*Error|error|fatal)(?: ?\[[^\]]+\])?:\s*\S/u;
const PROCESS_CRASH_RECORD =
  /^thread '.*' (?:\(\d+\) )?panicked at \S|^fatal runtime error:\s*\S|^memory allocation of \d+ bytes failed\b|^FATAL ERROR:\s*\S/u;
const CRASH_SIGNALS: ReadonlySet<string> = new Set(["SIGABRT", "SIGBUS", "SIGFPE", "SIGILL", "SIGSEGV", "SIGTRAP"]);
const SURVIVED_CRASH_MS = 50;
const STDERR_END_WAIT_MS = 250;
const WINDOWS_SANDBOX_FAILURE =
  /^(?:execution error|Failed to create unified exec process): .*\b(?:CryptUnprotectData failed|registered Core)\b/su;
const WINDOWS_SANDBOX_FOLDER_FAILURE =
  /^(?:execution error|Failed to create unified exec process): .*\bsetup refresh had errors\b/su;
const LINUX_SANDBOX_FAILURE =
  /^\s*bwrap: (?:Failed to make \/ slave|setting up uid map|No permissions to creat(?:e a new|ing new) namespace|Creating new namespace failed|pivot_root\b|loopback: Failed RTM_NEW(?:ADDR|LINK))/u;
const CODEX_APP_SANDBOX_ENV = "CODEX_WINDOWS_REGISTERED_CORE";
const LINUX_SANDBOX_PROBE_TIMEOUT_MS = 10_000;
const LINUX_SANDBOX_PROBE_OUTPUT_LIMIT = 64 * 1024;
const decodeBackgroundTerminals = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.Array(Schema.Unknown) }));
const decodeBackgroundTerminalPage = Schema.decodeUnknownSync(
  Schema.Struct({
    data: Schema.Array(Schema.Struct({ itemId: Schema.String, processId: Schema.String })),
    nextCursor: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);
const decodeThreadMcpServers = Schema.decodeUnknownSync(
  Schema.Struct({
    data: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        runtimeStatus: Schema.optional(Schema.NullOr(Schema.String)),
        tools: Schema.Record(
          Schema.String,
          Schema.Struct({
            name: Schema.String,
            inputSchema: Schema.optional(Schema.Unknown),
            _meta: Schema.optional(Schema.Unknown),
          }),
        ),
        toolsError: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  }),
);
const decodeTerminateResponse = Schema.decodeUnknownSync(Schema.Struct({ terminated: Schema.Boolean }));
const SUBAGENT_OWNER_TOOLS: ReadonlySet<unknown> = new Set(["spawnAgent", "resumeAgent", "sendInput"]);
const THREAD_EFFORT_LIMIT = 512;
const THREAD_CLOSING_LIMIT = 64;
const CODEX_STOP_GRACE_MS = 10_000;
const NEWEST_TURN_PAGE_SIZE = 5;
const CODEX_STEER_GRACE_MS = 1_000;
const HOME_SESSION_CHECK_MS = 1_000;
const RUNNER_SESSION_CHECK_MS = 10_000;

const SILENT_CODEX_ITEMS: ReadonlySet<unknown> = new Set(["userMessage", "reasoning", "contextCompaction"]);
const CODEX_THREAD_CLOSE_WAIT_MS = 10_000;
const CODEX_MCP_RELOAD_TIMEOUT_MS = 5_000;
const CODEX_MCP_STATUS_TIMEOUT_MS = 5_000;
const CODEX_MCP_RETRY_MS = { first: 60_000, max: 30 * 60_000 } as const;
const CODEX_MCP_CONNECTION_CLOSED = /^\s*Transport closed\s*$/imu;
const ABANDONED_PROCESS_BACKGROUND_HOLD_MS = 10 * 60_000;
const CODEX_TURN_STALL_MS = 15 * 60_000;
const CODEX_TOOL_STALL_MS = 60 * 60_000;
const CODEX_RETRY_STALL_MS = 25 * 60_000;
const CODEX_PERSISTENT_TURN_STALL_MS = 25 * 60 * 60_000;
const CODEX_STALL_CHECK_MS = 60_000;
const CODEX_BACKGROUND_HISTORY_READ_MS = 10 * 60_000;
const APP_TOOLS_REFRESH_WAIT_MS = 30_000;
const ROUTINE_MCP_START_WAIT_MS = 30_000;
const ROUTINE_MCP_FIRST_STATUS_WAIT_MS = 1_000;
const ROUTINE_MCP_RETRY_MS = { first: 1_000, max: 8_000 } as const;
const OUTPUT_ITEM_TYPES: ReadonlySet<unknown> = new Set(["agentMessage", "reasoning", "userMessage", "plan"]);

const logger = createOpenBotLogger("codex-app-server");

function isConnectedMcpServer(server: {
  runtimeStatus?: string | null | undefined;
  toolsError?: string | null | undefined;
}): boolean {
  return !server.toolsError && (!server.runtimeStatus || server.runtimeStatus === "connected");
}

type McpStartup = "starting" | "ready" | "failed" | "sign-in";

function handedMcpServers(params: unknown): string[] {
  const servers = getRecord(getRecord(params, "config"), "mcp_servers") ?? {};
  return Object.entries(servers).flatMap(([name, server]) =>
    isRecord(server) && server.enabled !== false ? [name] : [],
  );
}

interface SteerInFlight {
  readonly threadId: string;
  readonly turnId: string;
  readonly deliveryId: string;
  readonly text: string;
  readonly input?: unknown[];
  accepted: boolean;
  turnEnd: "running" | "unread" | "stopped";
}

interface CommandContinuation {
  turnId: string;
  activeId: string;
  ids: Set<string>;
  moving?: {
    interrupted: Deferred.Deferred<DynamicRecord | null>;
    ready: Deferred.Deferred<void>;
    polled: readonly string[];
  };
  deliveries?: SteerInFlight[];
}

interface SubagentStop {
  readonly key: string;
  stopsCommands: boolean;
}

interface TurnClock extends TokenCounter {
  threadId: string;
  turnId: string;
  lastActivityAt: number;
  openItems: Set<string>;
  commands: CodexCommandWaits;
  wake?: Fiber.Fiber<void>;
  stallProbe?: Fiber.Fiber<void>;
  responding: boolean;
  retryCause: CauseCode | null;
  persistent: boolean;
  announced: boolean;
}
interface CodexThreadMcpRelays {
  readonly close: Effect.Effect<void>;
  readonly servers: Readonly<Record<string, DynamicRecord>>;
  closing: Deferred.Deferred<void> | null;
}

const THREAD_WORK_METHODS: ReadonlySet<string> = new Set([
  "thread/start",
  "thread/resume",
  "thread/fork",
  "thread/compact/start",
  "turn/start",
  "turn/steer",
]);

const CONFIG_READ_TIMEOUT_MS = 5_000;

interface AutoCompactLimit {
  tokens: number | null | undefined;
  coversTotal: boolean;
}

function startedThreadId(method: string, params: unknown, result: unknown): string | null {
  if (isRecord(params) && params.ephemeral === true) return null;
  if (method === "thread/start") {
    const thread = isRecord(result) ? result.thread : undefined;
    return isRecord(thread) && isString(thread.id) ? thread.id : null;
  }
  if (method === "thread/resume" && isRecord(params) && isString(params.threadId)) return params.threadId;
  return null;
}

function limitCoversTotal(config: unknown): boolean {
  const scope = getString(config, "model_auto_compact_token_limit_scope");
  return scope === null || scope === "total";
}

function totalAutoCompactLimit(config: unknown): number | null {
  if (!limitCoversTotal(config)) return null;
  const limit = isRecord(config) ? config.model_auto_compact_token_limit : undefined;
  return isNumber(limit) && Number.isFinite(limit) && limit > 0 ? limit : null;
}

function inputText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part) => (isRecord(part) && part.type === "text" && isString(part.text) ? [part.text] : []))
    .join("\n");
}

function isThreadClosing(error: unknown, threadId: string): boolean {
  return (
    error instanceof AppServerError &&
    error.code === -32_600 &&
    error.message.startsWith(`thread ${threadId} is closing;`)
  );
}

function threadKeyPrefix(threadId: string): string {
  return `${JSON.stringify([threadId]).slice(0, -1)},`;
}

function notificationTurnKey(params: unknown): string | null {
  if (!isRecord(params) || !isString(params.threadId)) return null;
  const turnId = isString(params.turnId) ? params.turnId : isRecord(params.turn) ? params.turn.id : null;
  return isString(turnId) ? JSON.stringify([params.threadId, turnId]) : null;
}

function isCodexThreadNotLoaded(error: unknown): boolean {
  return error instanceof AppServerError && error.code === -32600 && error.message.startsWith("thread not found:");
}

export class AppServerError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = "AppServerError";
  }
}

export class CodexAppServerClient extends EventEmitter<ClientEvents> {
  readonly contextCompaction = "events";
  readonly provider: AgentProvider = "codex";
  readonly turnContext = true;
  readonly imageInput = (): boolean => true;
  readonly modelAddressVariable?: string;
  readonly cliVersion?: string;
  readonly onRunner: boolean;
  readonly commandPlatform: NodeJS.Platform;
  readonly runnerId: string | undefined;
  readonly #turnContext: TurnContext;
  readonly #executable: string;
  readonly #requestTimeoutMs: number;
  #decoder = new JsonLineDecoder();
  readonly #pending = new Map<RequestId, PendingRequest>();
  readonly #toolRequests = new Map<RequestId, { threadId: string; turnId: string; controller: AbortController }>();
  readonly #serverRequestIds = new Map<string, RequestId>();
  readonly #elicitations = new Map<RequestId, AbortController>();
  readonly #interruptedTurns = new Set<string>();
  readonly #openTurns = new Set<string>();
  readonly #liveTurns = new Set<string>();
  readonly #unsandboxedTurns = new Set<string>();
  readonly #linuxSandboxTurns = new Set<string>();
  readonly #linuxSandboxCommands = new Map<string, { threadId: string; items: Set<string> }>();
  readonly #stopWatches = new Map<string, { timer: ReturnType<typeof setTimeout>; requests: RequestId[] }>();
  readonly #abandonedTurns = new Map<string, { threadId: string; at: number }>();
  readonly #subagentParents = new Map<string, string>();
  readonly #stoppedParents = new Map<string, SubagentStop>();
  readonly #turnCommands = new Map<string, Map<string, string | null>>();
  readonly #commandStops = new Set<string>();
  readonly #stoppedSubagentTurns = new Map<string, { threadId: string; stop: SubagentStop }>();
  readonly #turnClocks = new Map<string, TurnClock>();
  readonly #lastEndedTurns = new Map<string, string>();
  readonly #silentThreads = new Set<string>();
  readonly #continuations = new Map<string, CommandContinuation>();
  readonly #persistentThreads = new Set<string>();
  readonly #threadEfforts = new Map<string, { model: string | null; effort: string }>();
  readonly #hostRequests = new Map<string, { threadId: string; turnKey: string }>();
  readonly #steers = new Map<string, SteerInFlight[]>();
  readonly #unansweredSteers = new Map<string, SteerInFlight[]>();
  readonly #hearingModels = new Set<string>();
  readonly #turnModels = new Map<string, string>();
  readonly #userInputs = new Map<string, Set<string>>();
  readonly #hostNotes = new Map<string, string[]>();
  readonly #threadClosings = new Map<string, { deferred: Deferred.Deferred<void>; resumes: boolean }>();
  readonly #failedMcpServers = new Map<string, Map<string, string>>();
  readonly #mcpReloadRetries = new Map<string, McpRetry>();
  readonly #closedMcpServers = new Map<string, Map<string, McpRetry>>();
  readonly #primedMcpThreads = new Set<string>();
  readonly #handedMcpServers = new Map<string, readonly string[]>();
  readonly #threadMcpRelays = new Map<string, CodexThreadMcpRelays>();
  readonly #closingMcpRelays = new Set<CodexThreadMcpRelays>();
  readonly #mcpStartups = new Map<string, Map<string, McpStartup>>();
  readonly #mcpServersLeftDown = new Set<string>();
  #mcpStartupChange = Deferred.makeUnsafe<void>();
  #mcpReload: Deferred.Deferred<void> | null = null;
  #stallCheck: { timer: ReturnType<typeof setInterval>; at: number } | null = null;
  #threadWork = 0;
  readonly #sandboxWarnings = new Map<string, string>();
  readonly #sandboxFolders = new Map<string, SandboxFolders>();
  readonly #autoCompactLimits = new Map<string, AutoCompactLimit>();
  #linuxSandboxFailure: Fiber.Fiber<string | null | undefined> | null = null;
  #process: StreamedProcess | null = null;
  #ending: Fiber.Fiber<void> | null = null;
  #nextId = 1;
  #stopping = false;
  #probing = false;
  #signIn: CodexSignIn | null = null;

  readonly #extraEnv: Readonly<Record<string, string>> | undefined;
  readonly #configOverrides: readonly string[];
  readonly #launchProcess: ProcessLaunch | undefined;
  readonly #windowsProxyExceptions: readonly string[] | undefined;

  constructor(
    executable: string,
    requestTimeoutMs = 30_000,
    extraEnv?: Readonly<Record<string, string>>,
    turnContext = new TurnContext(),
    configOverrides: readonly string[] = [],
    modelAddressVariable?: string,
    launchProcess?: ProcessLaunch,
    cliVersion?: string,
    windowsProxyExceptions?: readonly string[],
  ) {
    super();
    this.#launchProcess = launchProcess;
    this.onRunner = launchProcess?.remote === true;
    this.commandPlatform = launchProcess?.platform ?? process.platform;
    this.runnerId = launchProcess?.runnerId;
    this.#windowsProxyExceptions = windowsProxyExceptions;
    if (cliVersion) this.cliVersion = cliVersion;
    this.#turnContext = turnContext;
    this.#executable = executable;
    this.#requestTimeoutMs = requestTimeoutMs;
    this.#extraEnv = extraEnv;
    this.#configOverrides = configOverrides;
    if (modelAddressVariable) this.modelAddressVariable = modelAddressVariable;
  }

  get running(): boolean {
    return this.#process !== null && this.#process.exitCode === null;
  }

  homeDirectory(): string {
    return codexHomeDirectory(codexEnvironment(this.#extraEnv));
  }

  commandProxyVariables(codexConfig: DynamicRecord | null): Readonly<Record<string, string>> {
    return windowsCommandNoProxy(codexEnvironment(this.#extraEnv), codexConfig);
  }

  start(): void {
    if (this.running) return;

    this.#stopping = false;
    this.#linuxSandboxFailure = null;
    this.#signIn = null;
    this.#decoder = new JsonLineDecoder();
    this.#serverRequestIds.clear();
    this.#elicitations.clear();
    const target = cliSpawnTarget(this.#executable, [
      "app-server",
      ...this.#configOverrides.flatMap((override) => ["-c", override]),
      "--listen",
      "stdio://",
    ]);
    const env = codexEnvironment(this.#extraEnv);
    withLocalAddressesDirect(env, this.#windowsProxyExceptions);
    const child = startCodexProcess(target, env, this.#launchProcess);
    this.#process = child;

    child.stdin.on("error", (error) => this.#fail(error, child));
    child.stdout.on("data", (chunk: Buffer) => {
      try {
        for (const message of this.#decoder.push(chunk)) this.#handleMessage(message);
      } catch (error) {
        this.#fail(
          error instanceof LineTooLongError ? error : new Error(`Codex protocol error: ${String(error)}`),
          child,
        );
      }
    });

    let lastRecord: string | null = null;
    let lastCrash: string | null = null;
    let processCrash: { record: string; at: number } | null = null;
    const diagnostics = createDiagnosticStream({
      redact: redactDiagnostic,
      emit: (message) => {
        lastRecord = message;
        if (CRASH_RECORD.test(message)) lastCrash = message;
        if (PROCESS_CRASH_RECORD.test(message)) processCrash = { record: message, at: performance.now() };
        this.emit("diagnostic", message);
      },
    });
    child.stderr.on("data", (chunk: Buffer) => diagnostics.push(chunk.toString("utf8")));
    child.stderr.once("end", () => diagnostics.flush());
    child.stderr.once("close", () => diagnostics.flush());
    child.stdout.on("data", () => {
      if (processCrash && performance.now() - processCrash.at > SURVIVED_CRASH_MS) processCrash = null;
    });

    child.once("error", (error) => this.#fail(error, child));
    child.once("exit", (code, signal) => {
      if (!signal && code === 0) return this.#fail(new Error(CODEX_CLEAN_EXIT), child);
      const ending = signal ? `signal ${signal}` : `code ${code ?? "unknown"}`;
      const fail = () => {
        const output = (lastCrash ?? lastRecord)?.replace(LOG_TIMESTAMP_PREFIX, "") ?? null;
        const crash = signal && CRASH_SIGNALS.has(signal) ? (processCrash?.record ?? null) : null;
        const detail = signal ? crash : output;
        const unshownOutput = detail === null ? output : null;
        const exit = new AgentProcessExitError(`Codex App Server exited with ${ending}.`, detail, { unshownOutput });
        this.#fail(withLowMemoryExit(child, exit), child);
      };
      if (child.stderr.readableEnded) return fail();
      const wait = setTimeout(fail, STDERR_END_WAIT_MS);
      child.stderr.once("end", () => {
        clearTimeout(wait);
        fail();
      });
    });
  }

  readonly stop = Effect.fn("CodexAppServer.stop")(function* (this: CodexAppServerClient) {
    const child = this.#process;
    if (!child) {
      if (this.#ending) yield* Fiber.join(this.#ending);
      yield* this.#closeAllMcpRelays();
      return;
    }
    this.#stopping = true;
    const sandboxProbe = this.#linuxSandboxFailure;
    this.#linuxSandboxFailure = null;
    if (sandboxProbe) yield* Fiber.interrupt(sandboxProbe);
    this.#cancelToolRequests();
    this.#process = null;
    this.#resendOpenTurns();
    this.#forgetTurns();
    for (const pending of this.#pending.values()) pending.reject(new Error("Codex App Server stopped."));
    this.#pending.clear();
    child.stdin.end();
    yield* Effect.all([endCodexProcess(child), this.#closeAllMcpRelays()], {
      concurrency: "unbounded",
      discard: true,
    });
  }, Effect.uninterruptible);

  readonly refreshAppTools = Effect.fn("CodexAppServer.refreshAppTools")(function* (
    this: CodexAppServerClient,
    threadId: string,
  ) {
    if (this.#signIn?.type !== "chatgpt") return;
    const refreshed = yield* Effect.result(
      this.request("app/installed", { threadId, forceRefresh: true }, decodeRecordResponse, APP_TOOLS_REFRESH_WAIT_MS),
    );
    if (Result.isFailure(refreshed))
      logger.warn("Codex did not refresh the ChatGPT app tools before a routine run.", {
        timedOut: refreshed.failure.cause instanceof RequestTimeoutError,
      });
  });

  readonly releaseThread = Effect.fn("CodexAppServer.releaseThread")(function* (
    this: CodexAppServerClient,
    threadId: string,
    resumes = false,
  ) {
    if (!resumes) this.#turnContext.forget(threadId);
    this.#forgetThreadMcpFailures(threadId);
    const relays = this.#threadMcpRelays.get(threadId) ?? null;
    if (!this.running) {
      this.#forgetThreadState(threadId);
      if (relays) yield* this.#closeMatchingThreadMcpRelays(threadId, relays);
      return;
    }
    if (!resumes) this.#forgetThreadState(threadId);
    const pending = this.#threadClosings.get(threadId);
    const closing = pending ?? { deferred: Deferred.makeUnsafe<void>(), resumes };
    if (pending && !resumes) pending.resumes = false;
    this.#setThreadClosing(threadId, closing);
    const response = yield* this.request("thread/unsubscribe", { threadId }, decodeRecordResponse).pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          if (!pending && this.#threadClosings.get(threadId) === closing) this.#clearThreadClosing(threadId);
        }),
      ),
    );
    const stillPending = this.#threadClosings.get(threadId) === closing;
    if (stillPending) {
      const keep = closing.resumes && this.running && response.status !== "notLoaded";
      this.#forgetThreadState(threadId, { keepEffort: keep, keepSubagents: keep });
    }
    if (response.status === "notLoaded" || (response.status === "notSubscribed" && !pending)) {
      if (stillPending) this.#clearThreadClosing(threadId);
      const keptByResume = relays !== null && this.#threadMcpRelays.get(threadId) === relays && !stillPending;
      if (relays && !keptByResume) yield* this.#closeMatchingThreadMcpRelays(threadId, relays);
    }
  });

  #threadClosed(threadId: string): void {
    const keep = this.#threadClosings.get(threadId)?.resumes === true && this.running;
    this.#forgetThreadState(threadId, { keepEffort: keep, keepSubagents: keep, clearAbandoned: true });
    const relays = this.#threadMcpRelays.get(threadId);
    if (relays) {
      this.#threadMcpRelays.delete(threadId);
      Effect.runFork(this.#closeRelayEntry(relays));
    }
    this.#clearThreadClosing(threadId);
  }

  #setThreadClosing(threadId: string, closing: { deferred: Deferred.Deferred<void>; resumes: boolean }): void {
    this.#threadClosings.delete(threadId);
    this.#threadClosings.set(threadId, closing);
    for (const oldest of [...this.#threadClosings.keys()]) {
      if (this.#threadClosings.size <= THREAD_CLOSING_LIMIT) break;
      if (oldest !== threadId) this.#clearThreadClosing(oldest);
    }
  }

  #hasRunningDescendant(threadId: string): boolean {
    return [...this.#liveTurns].some((key) => {
      const [running] = JSON.parse(key);
      return isString(running) && running !== threadId && this.#isSubagentOf(running, threadId);
    });
  }

  #forgetThreadState(
    threadId: string,
    options: { keepEffort?: boolean; keepSubagents?: boolean; clearAbandoned?: boolean } = {},
  ): void {
    const prefix = threadKeyPrefix(threadId);
    const hasRunningDescendant = this.#hasRunningDescendant(threadId);
    const keepSubagents = options.keepSubagents === true || hasRunningDescendant;
    for (const key of [...this.#turnClocks.keys()]) if (key.startsWith(prefix)) this.#forgetTurnClock(key);
    for (const [key, watch] of [...this.#stopWatches]) {
      if (!key.startsWith(prefix)) continue;
      clearTimeout(watch.timer);
      this.#stopWatches.delete(key);
    }
    for (const keys of [
      this.#interruptedTurns,
      this.#liveTurns,
      this.#unsandboxedTurns,
      this.#linuxSandboxTurns,
      this.#steers,
      this.#userInputs,
      this.#hostNotes,
    ]) {
      for (const key of [...keys.keys()]) if (key.startsWith(prefix)) keys.delete(key);
    }
    if (options.clearAbandoned) {
      for (const key of [...this.#abandonedTurns.keys()]) if (key.startsWith(prefix)) this.#abandonedTurns.delete(key);
    }
    for (const [id, request] of [...this.#hostRequests]) {
      if (request.threadId === threadId) this.#hostRequests.delete(id);
    }
    const continuation = this.#continuations.get(threadId);
    if (continuation) {
      if (continuation.moving) {
        Deferred.doneUnsafe(continuation.moving.interrupted, Effect.succeed(null));
        Deferred.doneUnsafe(continuation.moving.ready, Effect.void);
      }
      this.#continuations.delete(threadId);
    }
    this.#forgetThreadCommands(threadId, keepSubagents);
    this.#openTurns.delete(threadId);
    this.#lastEndedTurns.delete(threadId);
    this.#silentThreads.delete(threadId);
    this.#persistentThreads.delete(threadId);
    if (!options.keepEffort) this.#threadEfforts.delete(threadId);
    this.#turnModels.delete(threadId);
    this.#sandboxWarnings.delete(threadId);
    this.#sandboxFolders.delete(threadId);
    this.#autoCompactLimits.delete(threadId);
    if (!keepSubagents) {
      const descendants = [...this.#subagentParents.keys()].filter((child) => this.#isSubagentOf(child, threadId));
      for (const child of descendants) {
        this.#subagentParents.delete(child);
        this.#stoppedParents.delete(child);
      }
      for (const [stoppedThreadId, stop] of [...this.#stoppedParents]) {
        if (stop.key.startsWith(prefix)) this.#stoppedParents.delete(stoppedThreadId);
      }
      const hasTrackedChild = [...this.#subagentParents.values()].includes(threadId);
      if (!hasTrackedChild) this.#subagentParents.delete(threadId);
    }
  }

  #forgetThreadMcpFailures(threadId: string): void {
    this.#failedMcpServers.delete(threadId);
    this.#mcpReloadRetries.delete(threadId);
    this.#closedMcpServers.delete(threadId);
    this.#primedMcpThreads.delete(threadId);
    this.#handedMcpServers.delete(threadId);
    this.#mcpStartups.delete(threadId);
  }

  readonly connectMcpServers = Effect.fn("CodexAppServer.connectMcpServers")(function* (
    this: CodexAppServerClient,
    threadId: string,
  ) {
    const names = this.#handedMcpServers.get(threadId) ?? [];
    if (names.length === 0) return;
    const deadline = Date.now() + ROUTINE_MCP_START_WAIT_MS;
    const startup = (name: string) => this.#mcpStartups.get(threadId)?.get(name);
    const retried = new Set<string>();
    const failedServers = () =>
      names.filter((name) => startup(name) === "failed" || (retried.has(name) && startup(name) === undefined));
    let delay: number = ROUTINE_MCP_RETRY_MS.first;
    yield* this.#mcpStartupSettled(threadId, names, deadline);
    while (failedServers().length > 0 && Date.now() + delay < deadline) {
      yield* Effect.sleep(delay);
      if (!this.running) return;
      const failed = failedServers();
      if (failed.length > 0) {
        for (const name of failed) {
          retried.add(name);
          this.#mcpStartups.get(threadId)?.delete(name);
        }
        yield* this.#runMcpServerReload();
        delay = Math.min(delay * 2, ROUTINE_MCP_RETRY_MS.max);
      }
      yield* this.#mcpStartupSettled(threadId, names, deadline);
      const left = failedServers();
      if (left.length > 0 && left.every((name) => retried.has(name) && this.#mcpServersLeftDown.has(name))) break;
    }
    if (!this.running || retried.size === 0) return;
    const leftDown = [...retried].filter((name) => startup(name) !== "ready" && startup(name) !== "sign-in");
    for (const name of leftDown) this.#mcpServersLeftDown.add(name);
    if (leftDown.length > 0)
      logger.warn("A Codex routine run starts without some MCP servers.", { threadId, servers: leftDown });
    else logger.info("Codex connected its MCP servers again before a routine run.", { threadId });
  });

  readonly #mcpStartupSettled = Effect.fn("CodexAppServer.mcpStartupSettled")(function* (
    this: CodexAppServerClient,
    threadId: string,
    names: readonly string[],
    deadline: number,
  ) {
    const firstStatusDeadline = Math.min(deadline, Date.now() + ROUTINE_MCP_FIRST_STATUS_WAIT_MS);
    while (this.running) {
      const startups = names.map((name) => this.#mcpStartups.get(threadId)?.get(name));
      const starting = startups.includes("starting");
      if (startups.includes("failed") || (!starting && !startups.includes(undefined))) return;
      const left = (starting ? deadline : firstStatusDeadline) - Date.now();
      if (left <= 0) return;
      yield* Deferred.await(this.#mcpStartupChange).pipe(Effect.timeoutOption(left));
    }
  });

  #noteMcpStartup(threadId: string, name: string, startup: McpStartup | null): void {
    const startups = this.#mcpStartups.get(threadId) ?? new Map<string, McpStartup>();
    if (startup) startups.set(name, startup);
    else startups.delete(name);
    this.#mcpStartups.set(threadId, startups);
    if (startup === "ready") this.#mcpServersLeftDown.delete(name);
    this.#signalMcpStartupChange();
  }

  #signalMcpStartupChange(): void {
    const change = this.#mcpStartupChange;
    this.#mcpStartupChange = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(change, Effect.void);
  }

  readonly reloadMcpServers = Effect.fn("CodexAppServer.reloadMcpServers")(function* (this: CodexAppServerClient) {
    if (!this.running || this.#failedMcpServers.size === 0) return;
    this.#mcpReloadRetries.clear();
    yield* this.#reloadAfterCurrent();
  }).bind(this);

  readonly #reloadAfterCurrent = Effect.fn("CodexAppServer.reloadAfterCurrent")(function* (this: CodexAppServerClient) {
    if (this.#mcpReload) yield* Deferred.await(this.#mcpReload);
    if (!this.running || this.#failedMcpServers.size === 0) return;
    yield* this.#runMcpServerReload();
  });

  readonly #reloadFailedMcpServers = Effect.fn("CodexAppServer.reloadFailedMcpServers")(function* (
    this: CodexAppServerClient,
    threadId: string,
  ) {
    const primed = this.#primedMcpThreads.has(threadId);
    if (!primed) this.#primedMcpThreads.add(threadId);
    if (!this.running) return;
    if (this.#mcpReload) {
      yield* Deferred.await(this.#mcpReload);
      return;
    }
    if (!primed) return;
    const failed = [...(this.#failedMcpServers.get(threadId)?.keys() ?? [])];
    const servers = failed.filter((name) => !this.#closedMcpServerWaits(threadId, name));
    if (servers.length === 0) return;
    const retry = this.#mcpReloadRetries.get(threadId);
    if (retry && Date.now() < retry.at) return;
    this.#mcpReloadRetries.set(threadId, nextMcpRetry(retry));
    logger.info("Codex reloads failed MCP servers before starting a turn.", { threadId, servers });
    yield* this.#runMcpServerReload();
  });

  readonly #runMcpServerReload = Effect.fn("CodexAppServer.runMcpServerReload")(function* (this: CodexAppServerClient) {
    if (!this.running) return;
    if (this.#mcpReload) {
      yield* Deferred.await(this.#mcpReload);
      return;
    }
    const reload = Deferred.makeUnsafe<void>();
    this.#mcpReload = reload;
    yield* this.#send("config/mcpServer/reload", {}, decodeRecordResponse, CODEX_MCP_RELOAD_TIMEOUT_MS).pipe(
      Effect.catch((failure) =>
        Effect.sync(() => {
          logger.warn("Codex could not reload MCP servers.", {
            message: failure.cause instanceof Error ? failure.cause.message : String(failure.cause),
          });
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (this.#mcpReload === reload) this.#mcpReload = null;
          Deferred.doneUnsafe(reload, Effect.void);
        }),
      ),
    );
  });

  readonly threadMcpTools = Effect.fn("CodexAppServer.threadMcpTools")(function* (
    this: CodexAppServerClient,
    threadId: string,
    serverKey: string,
  ): Effect.fn.Return<ThreadMcpTools> {
    if (!this.running) return "pending";
    if (this.cliVersion !== undefined && !codexReportsThreadMcpTools(this.cliVersion)) return "unreadable";
    if (this.#mcpStartups.get(threadId)?.get(serverKey) === "starting")
      return this.#failedMcpServers.get(threadId)?.has(serverKey) ? "retrying" : "starting";
    const server = yield* this.#threadMcpServer(threadId, serverKey);
    if (server === "unanswered") return "pending";
    if (!server) return [];
    if (server.runtimeStatus === "disabled") return "off";
    if (server.runtimeStatus === "starting" || server.runtimeStatus === "notStarted") return "starting";
    const tools = Object.values(server.tools).map((tool) => tool.name);
    if (isConnectedMcpServer(server)) return tools;
    return tools.length > 0 ? "pending" : "failed";
  }).bind(this);

  readonly leftOutMcpTools = Effect.fn("CodexAppServer.leftOutMcpTools")(function* (
    this: CodexAppServerClient,
    threadId: string,
    serverKey: string,
  ) {
    if (!this.running || (this.cliVersion !== undefined && !codexReportsThreadMcpTools(this.cliVersion))) return null;
    const server = yield* this.#threadMcpServer(threadId, serverKey);
    if (server === "unanswered" || !server || !isConnectedMcpServer(server)) return null;
    return codexLeftOutTools(Object.values(server.tools).sort((left, right) => left.name.localeCompare(right.name)));
  }).bind(this);

  readonly #threadMcpServer = Effect.fn("CodexAppServer.threadMcpServer")(function* (
    this: CodexAppServerClient,
    threadId: string,
    serverKey: string,
  ) {
    const listed = yield* Effect.result(
      this.#send(
        "mcpServerStatus/list",
        { threadId, serverName: serverKey, detail: "toolsAndAuthOnly" },
        decodeThreadMcpServers,
        CODEX_MCP_STATUS_TIMEOUT_MS,
      ),
    );
    if (Result.isFailure(listed)) {
      const { cause } = listed.failure;
      logger.warn("Codex did not give the MCP tools of a chat.", {
        message: cause instanceof Error ? cause.message : String(cause),
      });
      return "unanswered" as const;
    }
    return listed.success.data.find((row) => row.name === serverKey);
  });

  #observeMcpStartupStatus(method: string, params: unknown): void {
    if (method !== "mcpServer/startupStatus/updated" || !isRecord(params)) return;
    const threadId = getString(params, "threadId");
    const name = getString(params, "name");
    const status = getString(params, "status");
    if (!threadId || !name) return;
    if (status === "starting" || status === "ready") this.#noteMcpStartup(threadId, name, status);
    else if (status === "cancelled") this.#noteMcpStartup(threadId, name, null);
    if (status === "failed") {
      const needsSignIn =
        getString(params, "failureReason") === "reauthenticationRequired" ||
        isMcpSignInDiagnostic(getString(params, "error") ?? "");
      this.#noteMcpStartup(threadId, name, needsSignIn ? "sign-in" : "failed");
      const error = getString(params, "error") ?? "";
      this.#addFailedMcpServer(threadId, name, needsSignIn ? sourceText("error.backend.mcpSignInRequired") : error);
      return;
    }
    if (status === "ready") this.#removeFailedMcpServer(threadId, name);
  }

  mcpStartError(threadId: string, serverKey: string): string | null {
    return this.#failedMcpServers.get(threadId)?.get(serverKey) || null;
  }

  #addFailedMcpServer(threadId: string, name: string, error: string): void {
    const failed = this.#failedMcpServers.get(threadId) ?? new Map<string, string>();
    failed.set(name, error);
    this.#failedMcpServers.set(threadId, failed);
  }

  #removeFailedMcpServer(threadId: string, name: string): void {
    const failed = this.#failedMcpServers.get(threadId);
    if (!failed) return;
    failed.delete(name);
    if (failed.size > 0) return;
    this.#failedMcpServers.delete(threadId);
    this.#mcpReloadRetries.delete(threadId);
  }

  #closedMcpServerWaits(threadId: string, name: string): boolean {
    const retry = this.#closedMcpServers.get(threadId)?.get(name);
    return retry !== undefined && Date.now() < retry.at;
  }

  #observeMcpCall(method: string, params: unknown): void {
    if (method !== "item/completed" || !isRecord(params) || !isRecord(params.item)) return;
    const { item } = params;
    const threadId = getString(params, "threadId");
    const name = getString(item, "server");
    if (item.type !== "mcpToolCall" || !threadId || !name) return;
    if (item.status === "completed" || isRecord(item.result)) {
      this.#closedMcpServers.get(threadId)?.delete(name);
      this.#removeFailedMcpServer(threadId, name);
      return;
    }
    if (!codexMcpConnectionClosed(item)) return;
    this.#addFailedMcpServer(threadId, name, "");
    if (this.#closedMcpServerWaits(threadId, name)) return;
    const closed = this.#closedMcpServers.get(threadId) ?? new Map<string, McpRetry>();
    closed.set(name, nextMcpRetry(closed.get(name)));
    this.#closedMcpServers.set(threadId, closed);
    logger.info("Codex reloads an MCP server whose connection closed.", { threadId, server: name });
    Effect.runFork(this.#reloadAfterCurrent());
  }

  readonly holdsBackgroundWork = Effect.fn("CodexAppServer.holdsBackgroundWork")(function* (
    this: CodexAppServerClient,
    threadId: string,
  ) {
    const terminals = yield* this.request(
      "thread/backgroundTerminals/list",
      { threadId, limit: 1 },
      decodeBackgroundTerminals,
    );
    return terminals.data.length > 0;
  });

  readonly archiveEndsWork = Effect.fn("CodexAppServer.archiveEndsWork")(function* (
    this: CodexAppServerClient,
    threadId: string,
  ) {
    if (this.#subtreeRunsTurn(threadId)) return true;
    const subagents = [...this.#subagentParents.keys()].filter((child) => this.#isSubagentOf(child, threadId));
    const checks = yield* Effect.forEach(
      [threadId, ...subagents],
      (thread) =>
        this.holdsBackgroundWork(thread).pipe(
          Effect.catch((failure) =>
            isCodexThreadNotLoaded(failure.cause) ? Effect.succeed(false) : Effect.fail(failure),
          ),
        ),
      { concurrency: "unbounded" },
    );
    return checks.some(Boolean) || this.#subtreeRunsTurn(threadId);
  });

  #subtreeRunsTurn(threadId: string): boolean {
    return [...this.#liveTurns].some((key) => {
      const [running] = JSON.parse(key);
      return isString(running) && this.#isSubagentOf(running, threadId);
    });
  }

  readonly stopTurnCommands = Effect.fn("CodexAppServer.stopTurnCommands")(function* (
    this: CodexAppServerClient,
    threadId: string,
    turnId: string,
  ) {
    if (!this.running) return;
    const key = JSON.stringify([threadId, turnId]);
    const parentStop = this.#stoppedParents.get(threadId);
    if (parentStop?.key === key) parentStop.stopsCommands = true;
    if (this.#liveTurns.has(key) || this.#abandonedTurns.has(key)) this.#commandStops.add(key);
    const owned = new Map<string, ReadonlyMap<string, string | null>>();
    const ownCommands = this.#turnCommands.get(key);
    if (ownCommands) owned.set(threadId, new Map(ownCommands));
    for (const [childKey, child] of [...this.#stoppedSubagentTurns]) {
      if (child.stop.key !== key) continue;
      this.#stoppedSubagentTurns.delete(childKey);
      if (this.#liveTurns.has(childKey) || this.#abandonedTurns.has(childKey)) this.#commandStops.add(childKey);
      const commands = this.#turnCommands.get(childKey);
      if (commands) owned.set(child.threadId, new Map([...(owned.get(child.threadId) ?? []), ...commands]));
    }
    yield* Effect.forEach(owned, ([thread, commands]) => this.#endCommands(thread, commands), {
      concurrency: "unbounded",
      discard: true,
    });
  });

  readonly #endCommands = Effect.fn("CodexAppServer.endCommands")(function* (
    this: CodexAppServerClient,
    threadId: string,
    commands: ReadonlyMap<string, string | null>,
  ) {
    const processIds = new Set([...commands.values()].filter(isString));
    const ownedBy = (rows: readonly { itemId: string; processId: string }[]) =>
      rows.filter((row) => commands.has(row.itemId) || processIds.has(row.processId));
    const running = ownedBy(yield* this.#listTerminals(threadId));
    if (running.length === 0) return;
    yield* Effect.forEach(
      running,
      (row) =>
        this.request(
          "thread/backgroundTerminals/terminate",
          { threadId, processId: row.processId },
          decodeTerminateResponse,
        ),
      { concurrency: "unbounded", discard: true },
    );
    const left = ownedBy(yield* this.#listTerminals(threadId)).length;
    if (left > 0)
      return yield* Effect.fail(
        new ProviderClientOperationError({
          cause: new Error(`Codex kept ${left} commands of a stopped turn running.`),
        }),
      );
  });

  readonly #listTerminals = Effect.fn("CodexAppServer.listTerminals")(function* (
    this: CodexAppServerClient,
    threadId: string,
  ) {
    const rows: { itemId: string; processId: string }[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const page: ReturnType<typeof decodeBackgroundTerminalPage> = yield* this.request(
        "thread/backgroundTerminals/list",
        cursor === null ? { threadId } : { threadId, cursor },
        decodeBackgroundTerminalPage,
      );
      rows.push(...page.data);
      cursor = page.nextCursor ?? null;
      if (cursor !== null) {
        if (seen.has(cursor))
          return yield* new ProviderClientOperationError({
            cause: new Error("Codex repeated a terminal list cursor."),
          });
        seen.add(cursor);
      }
    } while (cursor !== null);
    return rows;
  });

  #trackTurnCommand(method: string, params: unknown, turnKey: string | null): void {
    if (turnKey === null || !isRecord(params) || !isString(params.threadId)) return;
    if (method === "turn/completed") {
      this.#commandStops.delete(turnKey);
      if (!this.#turnCommands.has(turnKey)) this.#stoppedSubagentTurns.delete(turnKey);
      return;
    }
    const item = params.item;
    if (
      (method !== "item/started" && method !== "item/completed") ||
      !isRecord(item) ||
      item.type !== "commandExecution" ||
      !isString(item.id)
    )
      return;
    this.#trackLinuxSandboxCommand(method, params.threadId, item.id, turnKey);
    const commands = this.#turnCommands.get(turnKey) ?? new Map<string, string | null>();
    const processId = isString(item.processId) ? item.processId : null;
    if (method === "item/completed") commands.delete(item.id);
    else commands.set(item.id, processId);
    if (commands.size > 0) this.#turnCommands.set(turnKey, commands);
    else {
      this.#turnCommands.delete(turnKey);
      this.#stoppedSubagentTurns.delete(turnKey);
    }
    if (method !== "item/started" || !this.#commandStops.has(turnKey)) return;
    this.#endLateCommands(params.threadId, new Map([[item.id, processId]]));
  }

  #trackLinuxSandboxCommand(method: string, threadId: string, itemId: string, turnKey: string): void {
    const running = this.#linuxSandboxCommands.get(turnKey);
    if (method === "item/completed") {
      running?.items.delete(itemId);
      if (running?.items.size === 0) this.#linuxSandboxCommands.delete(turnKey);
    } else if (running) running.items.add(itemId);
    else if (this.#linuxSandboxTurns.has(turnKey))
      this.#linuxSandboxCommands.set(turnKey, { threadId, items: new Set([itemId]) });
  }

  turnSilence(threadId: string, turnId: string): TurnSilence | null {
    const key = JSON.stringify([threadId, turnId]);
    const clock = this.#turnClocks.get(key);
    if (!clock || clock.persistent || clock.openItems.size > 0 || !this.#canEndStalledTurn(key, clock)) return null;
    return turnSilenceSince(clock.lastActivityAt, clock.responding ? CODEX_TURN_STALL_MS : TURN_SILENCE_NOTICE_MS);
  }

  runsBackgroundWork(): boolean {
    return this.#linuxSandboxCommands.size > 0;
  }

  canReleaseProcess(): boolean {
    return !this.runsBackgroundWork();
  }

  backgroundWorkThreads(): string[] {
    return [...new Set(Array.from(this.#linuxSandboxCommands.values(), (running) => running.threadId))];
  }

  unfinishedWorkThreads(): string[] {
    return this.backgroundWorkThreads();
  }

  #endLateCommands(threadId: string, commands: ReadonlyMap<string, string | null>): void {
    Effect.runFork(
      this.#endCommands(threadId, commands).pipe(
        Effect.timeout("5 seconds"),
        Effect.catch((failure) =>
          Effect.sync(() =>
            logger.warn("Codex started a command after its turn stopped, and it could not be stopped.", {
              error: failure instanceof ProviderClientOperationError ? failure.cause : failure,
            }),
          ),
        ),
      ),
    );
  }

  #forgetThreadCommands(threadId: string, preserveStopPropagation = false): void {
    if (!preserveStopPropagation) this.#stoppedParents.delete(threadId);
    const prefix = threadKeyPrefix(threadId);
    for (const keys of [this.#turnCommands, this.#commandStops, this.#stoppedSubagentTurns, this.#linuxSandboxCommands])
      for (const key of [...keys.keys()]) if (key.startsWith(prefix)) keys.delete(key);
    if (!preserveStopPropagation) {
      for (const [key, child] of [...this.#stoppedSubagentTurns])
        if (child.stop.key.startsWith(prefix)) this.#stoppedSubagentTurns.delete(key);
    }
  }

  readonly replaceForNextTurn = Effect.fn("CodexAppServer.replaceForNextTurn")(function* (
    this: CodexAppServerClient,
    threadIds: readonly string[],
  ) {
    if (!this.#holdsOnlyAbandonedTurns()) return false;
    const since = Math.min(...[...this.#abandonedTurns.values()].map(({ at }) => at));
    if (Date.now() - since >= ABANDONED_PROCESS_BACKGROUND_HOLD_MS) return true;
    const stopped = this.blockedThreads();
    const checks = yield* Effect.forEach(
      threadIds.filter((threadId) => !stopped.has(threadId)),
      (threadId) => Effect.result(this.holdsBackgroundWork(threadId)),
      { concurrency: "unbounded" },
    );
    if (checks.some((background) => Result.isFailure(background) || background.success)) return false;
    return this.#holdsOnlyAbandonedTurns();
  });

  mustResume(threadId: string): boolean {
    return this.#silentThreads.has(threadId);
  }

  blockedThreads(): ReadonlySet<string> {
    return new Set([...this.#abandonedTurns.values()].map(({ threadId }) => threadId));
  }

  #holdsOnlyAbandonedTurns(): boolean {
    return (
      this.running &&
      this.#abandonedTurns.size > 0 &&
      this.#liveTurns.size === 0 &&
      this.#openTurns.size === 0 &&
      this.#threadWork === 0
    );
  }

  readonly archiveThread = Effect.fn("CodexAppServer.archiveThread")(function* (
    this: CodexAppServerClient,
    threadId: string,
  ) {
    if (!this.running) return;
    yield* this.request("thread/archive", { threadId }, decodeRecordResponse);
  });

  readonly newestTurn = Effect.fn("CodexAppServer.newestTurn")(function* (
    this: CodexAppServerClient,
    threadId: string,
  ) {
    const page = yield* this.request(
      "thread/turns/list",
      { threadId, limit: NEWEST_TURN_PAGE_SIZE, sortDirection: "desc", itemsView: "summary" },
      decodeTurnHistoryPage,
    );
    const turn = page.data.find(({ hasItems }) => hasItems) ?? page.data[0];
    return turn ? { id: turn.id, startedAtMs: turn.startedAt === undefined ? null : turn.startedAt * 1000 } : null;
  });

  readonly nameThread = Effect.fn("CodexAppServer.nameThread")(function* (
    this: CodexAppServerClient,
    threadId: string,
    name: string,
  ) {
    if (!this.running) return;
    yield* this.request("thread/name/set", { threadId, name }, decodeRecordResponse);
  });

  readonly threadProjectId = Effect.fn("CodexAppServer.threadProjectId")(function* (
    this: CodexAppServerClient,
    threadId: string,
  ) {
    if (!this.running) return null;
    const read = yield* this.request("thread/read", { threadId, includeTurns: false }, decodeRecordResponse);
    return getString(getRecord(read, "thread"), "projectId") || null;
  });

  #requestInBackground<T>(method: string, params: DynamicRecord, decoder: ResponseDecoder<T>) {
    const child = this.#process;
    const checkWhileWaiting = Effect.sleep(this.#requestTimeoutMs).pipe(
      Effect.andThen(Effect.sync(() => this.#checkAnswering(child, this.#requestTimeoutMs))),
      Effect.forever,
    );
    return Effect.raceFirst(this.request(method, params, decoder, CODEX_BACKGROUND_HISTORY_READ_MS), checkWhileWaiting);
  }

  readonly readHistory = Effect.fn("CodexAppServer.readHistory")(function* (
    this: CodexAppServerClient,
    request: ProviderHistoryRequest,
    consume: ProviderHistoryConsumer,
  ) {
    const readPage = <T>(method: string, params: DynamicRecord, decoder: ResponseDecoder<T>) =>
      request.background ? this.#requestInBackground(method, params, decoder) : this.request(method, params, decoder);
    let cursor: string | undefined;
    const seenTurnCursors = new Set<string>();
    while (true) {
      const page = yield* readPage(
        "thread/turns/list",
        {
          threadId: request.threadId,
          limit: PROVIDER_HISTORY_PAGE_SIZE,
          sortDirection: "desc",
          itemsView: "notLoaded",
          ...(cursor === undefined ? {} : { cursor }),
        },
        decodeTurnHistoryPage,
      );

      for (const turn of page.data) {
        if (request.items === "none") {
          if (!(yield* consume(toHistoryFragment(turn, [], true)))) return;
          continue;
        }

        let itemCursor: string | undefined;
        const seenItemCursors = new Set<string>();
        let itemOffset = 0;
        while (true) {
          const itemPage = yield* readPage(
            "thread/items/list",
            {
              threadId: request.threadId,
              turnId: turn.id,
              limit: PROVIDER_HISTORY_PAGE_SIZE,
              sortDirection: "asc",
              ...(itemCursor === undefined ? {} : { cursor: itemCursor }),
            },
            decodeItemHistoryPage,
          );
          if (itemPage.data.some((entry) => entry.turnId !== turn.id)) {
            return yield* new ProviderClientOperationError({
              cause: new Error("Codex returned an item for the wrong turn."),
            });
          }
          const complete = itemPage.nextCursor === null;
          if (
            !(yield* consume(
              toHistoryFragment(
                turn,
                itemPage.data.map((entry) => entry.item),
                complete,
                itemOffset,
              ),
            ))
          )
            return;
          itemOffset += itemPage.data.length;
          if (complete) break;
          const nextItemCursor = freshCursor(itemPage.nextCursor, seenItemCursors, "item");
          if (nextItemCursor instanceof ProviderClientOperationError) return yield* nextItemCursor;
          itemCursor = nextItemCursor;
        }
      }

      if (page.nextCursor === null) return;
      const nextTurnCursor = freshCursor(page.nextCursor, seenTurnCursors, "turn");
      if (nextTurnCursor instanceof ProviderClientOperationError) return yield* nextTurnCursor;
      cursor = nextTurnCursor;
    }
  });

  readonly #sessionPath = Effect.fn("CodexAppServer.sessionPath")(function* (
    this: CodexAppServerClient,
    threadId: string,
  ) {
    const read = yield* this.#send("thread/read", { threadId, includeTurns: false }, decodeRecordResponse, 1_000);
    const thread = getRecord(read, "thread");
    return getString(thread, "id") === threadId ? getString(thread, "path") : null;
  });

  readonly scriptOutputs = Effect.fn("CodexAppServer.scriptOutputs")(
    function* (this: CodexAppServerClient, threadId: string, turnIds: ReadonlySet<string>) {
      const path = yield* this.#sessionPath(threadId);
      return path === null ? [] : yield* sessionScriptOutputs(this.homeDirectory(), path, threadId, turnIds);
    },
    Effect.timeoutOrElse({ duration: "1 second", orElse: () => Effect.succeed([]) }),
    Effect.orElseSucceed(() => []),
  );

  readonly #sessionTargets = (
    threadId: string,
    turnId: string,
    candidates: ReadonlyMap<string, string>,
    reason: "stop" | "stall" | "steer",
    listed?: readonly unknown[],
  ) =>
    this.#waitingSessions(threadId, turnId, candidates, reason, listed).pipe(
      Effect.timeoutOrElse({
        duration: this.onRunner ? RUNNER_SESSION_CHECK_MS : HOME_SESSION_CHECK_MS,
        orElse: () => Effect.succeed([]),
      }),
      Effect.orElseSucceed((): readonly string[] => []),
    );

  readonly #waitingSessions = Effect.fn("CodexAppServer.waitingSessions")(function* (
    this: CodexAppServerClient,
    threadId: string,
    turnId: string,
    candidates: ReadonlyMap<string, string>,
    reason: "stop" | "stall" | "steer",
    listed?: readonly unknown[],
  ) {
    const child = this.#process;
    const timeoutMs = this.onRunner ? RUNNER_SESSION_CHECK_MS : HOME_SESSION_CHECK_MS;
    const [read, terminals] = yield* Effect.all(
      [
        this.#send("thread/read", { threadId, includeTurns: false }, decodeRecordResponse, timeoutMs),
        listed
          ? Effect.succeed({ data: listed })
          : this.#send(
              "thread/backgroundTerminals/list",
              { threadId, limit: 100 },
              decodeBackgroundTerminals,
              timeoutMs,
            ),
      ],
      { concurrency: "unbounded" },
    );
    const thread = getRecord(read, "thread");
    const path = getString(thread, "path");
    if (!path || getString(thread, "id") !== threadId) return [];
    if (child?.sessionWaits)
      return yield* child.sessionWaits({ path, threadId, turnId, reason, terminals: terminals.data, candidates });
    return yield* sessionWaitTargets(this.homeDirectory(), path, threadId, turnId, terminals.data, candidates, reason);
  });

  readonly request = Effect.fn("CodexAppServer.request")(function* <T>(
    this: CodexAppServerClient,
    method: string,
    params: unknown,
    decoder: ResponseDecoder<T>,
    timeoutMs = this.#requestTimeoutMs,
  ) {
    if (method === "turn/start") {
      const turnThreadId = getString(params, "threadId");
      if (turnThreadId && !this.blockedThreads().has(turnThreadId)) yield* this.#reloadFailedMcpServers(turnThreadId);
    }
    if (method === "turn/steer" && isRecord(params) && isString(params.threadId)) {
      const continuation = this.#continuations.get(params.threadId);
      if (continuation?.moving && continuation.turnId === params.expectedTurnId)
        yield* Deferred.await(continuation.moving.ready);
    }
    if (method === "turn/interrupt") {
      const key = notificationTurnKey(params);
      const clock = key ? this.#turnClocks.get(key) : undefined;
      const child = this.#process;
      const targets = clock?.commands.stopTargets() ?? [];
      const candidates = clock?.commands.waitCandidates();
      const continuation = clock && this.#continuations.get(clock.threadId);
      if (key && clock && continuation?.moving && continuation.turnId === clock.turnId) {
        this.#interruptedTurns.add(key);
        this.#watchStop(clock.threadId, clock.turnId, null, child);
        targets.push(...continuation.moving.polled);
        yield* Deferred.await(continuation.moving.ready);
      }
      const response =
        key && clock && !this.#liveTurns.has(key)
          ? yield* Effect.try({ try: () => decoder({}), catch: (cause) => new ProviderClientOperationError({ cause }) })
          : yield* this.#send(method, params, decoder, timeoutMs);
      if (clock && child === this.#process && candidates?.size) {
        const extra = yield* this.#sessionTargets(
          clock.threadId,
          continuation?.activeId ?? clock.turnId,
          candidates,
          "stop",
        );
        targets.push(...extra);
      }
      if (clock && child === this.#process) {
        yield* Effect.forEach(
          new Set(targets),
          (processId) =>
            this.#send(
              "thread/backgroundTerminals/terminate",
              { threadId: clock.threadId, processId },
              decodeRecordResponse,
              CODEX_STOP_GRACE_MS,
            ).pipe(Effect.catch(() => Effect.sync(() => logger.warn("Codex could not stop a command.")))),
          { concurrency: "unbounded", discard: true },
        );
      }
      return response;
    }
    if (method === "thread/start") {
      const prepared = yield* this.#prepareMcpRelays(params);
      const started = yield* this.#send(method, prepared.params, decoder, timeoutMs).pipe(
        Effect.onError(() => (prepared.relays ? this.#closeRelayEntry(prepared.relays) : Effect.void)),
      );
      const startedId = getString(getRecord(started, "thread"), "id");
      if (startedId) {
        this.#handedMcpServers.set(startedId, handedMcpServers(prepared.params));
        yield* this.#replaceThreadMcpRelays(startedId, prepared.relays);
      } else if (prepared.relays) {
        yield* this.#closeRelayEntry(prepared.relays);
      }
      return started;
    }
    if (method === "thread/archive" || method === "thread/delete") {
      const targetId = getString(params, "threadId");
      const relays = targetId ? (this.#threadMcpRelays.get(targetId) ?? null) : null;
      return yield* this.#send(method, params, decoder, timeoutMs).pipe(
        Effect.tap(() => (targetId && relays ? this.#closeMatchingThreadMcpRelays(targetId, relays) : Effect.void)),
      );
    }
    const threadId = method === "thread/resume" ? getString(params, "threadId") : null;
    if (!threadId) return yield* this.#send(method, params, decoder, timeoutMs);
    this.#forgetThreadMcpFailures(threadId);
    const loadedRelays = this.#threadMcpRelays.get(threadId) ?? null;
    const prepared =
      loadedRelays && isRecord(params)
        ? { params: applyLoadedMcpRelays(params, loadedRelays.servers), relays: loadedRelays, reused: true }
        : { ...(yield* this.#prepareMcpRelays(params)), reused: false };
    const resumed = yield* Effect.result(this.#send(method, prepared.params, decoder, timeoutMs));
    if (Result.isSuccess(resumed)) {
      this.#handedMcpServers.set(threadId, handedMcpServers(prepared.params));
      if (!prepared.reused) yield* this.#replaceThreadMcpRelays(threadId, prepared.relays);
      this.#clearThreadClosing(threadId);
      return resumed.success;
    }
    if (!prepared.reused && prepared.relays) yield* this.#closeRelayEntry(prepared.relays);
    if (!isThreadClosing(resumed.failure.cause, threadId)) return yield* resumed.failure;
    const closing = this.#threadClosings.get(threadId);
    if (closing) yield* Deferred.await(closing.deferred).pipe(Effect.timeoutOption(CODEX_THREAD_CLOSE_WAIT_MS));
    this.#forgetThreadMcpFailures(threadId);
    const retriedPrepared = yield* this.#prepareMcpRelays(params);
    const response = yield* this.#send(method, retriedPrepared.params, decoder, timeoutMs).pipe(
      Effect.onError(() => (retriedPrepared.relays ? this.#closeRelayEntry(retriedPrepared.relays) : Effect.void)),
    );
    this.#handedMcpServers.set(threadId, handedMcpServers(retriedPrepared.params));
    this.#clearThreadClosing(threadId);
    yield* this.#replaceThreadMcpRelays(threadId, retriedPrepared.relays);
    return response;
  });

  #clearThreadClosing(threadId: string): void {
    const closing = this.#threadClosings.get(threadId);
    if (!closing) return;
    this.#threadClosings.delete(threadId);
    Deferred.doneUnsafe(closing.deferred, Effect.void);
  }

  readonly #prepareMcpRelays = Effect.fn("CodexAppServer.prepareMcpRelays")(function* (
    this: CodexAppServerClient,
    params: unknown,
  ): Effect.fn.Return<{ params: unknown; relays: CodexThreadMcpRelays | null }, ProviderClientOperationError> {
    if (!isRecord(params)) return { params, relays: null };
    const rawRelays = getRecord(params, "openBotMcpRelays");
    const config = getRecord(params, "config");
    const servers = getRecord(config, "mcp_servers");
    if (!rawRelays || !config || !servers) return { params, relays: null };
    const entries = Object.entries(rawRelays);
    if (entries.length === 0) return { params, relays: null };
    const closers: Effect.Effect<void>[] = [];
    const close = Effect.suspend(() =>
      Effect.forEach(closers.splice(0), (end) => end, { concurrency: "unbounded", discard: true }),
    );
    const updates = new Map<string, DynamicRecord>();
    yield* Effect.forEach(
      entries,
      ([name, rawSpec]) =>
        Effect.gen({ self: this }, function* () {
          const spec = parseCodexMcpRelaySpec(rawSpec);
          const existing = getRecord(servers, name);
          if (!spec || !existing || existing.enabled === false) return;
          const existingHeaders = getRecord(existing, "http_headers");
          const reconnect =
            existingHeaders && isString(existingHeaders[MCP_RECONNECT_HEADER])
              ? { [MCP_RECONNECT_HEADER]: existingHeaders[MCP_RECONNECT_HEADER] }
              : {};
          const { url: _url, http_headers: _headers, ...preserved } = existing;
          const headers = Object.entries(spec.headers).map(([header, value]) => ({ name: header, value }));
          const relay = yield* Effect.uninterruptible(
            startMcpToolFilterRelay({ type: "http", name, url: spec.url, headers }, undefined, {
              ownsPageTool: true,
            }).pipe(
              toProviderClientOperationError,
              Effect.tap((started) => Effect.sync(() => closers.push(started.close.pipe(Effect.ignore)))),
            ),
          );
          updates.set(name, {
            ...preserved,
            url: relay.server.url,
            http_headers: {
              ...reconnect,
              ...Object.fromEntries(relay.server.headers.map((header) => [header.name, header.value])),
            },
          });
        }),
      { concurrency: "unbounded", discard: true },
    ).pipe(Effect.onError(() => close));
    if (updates.size === 0) return { params, relays: null };
    const rewrittenServers = Object.fromEntries(updates);
    return {
      params: { ...params, config: { ...config, mcp_servers: { ...servers, ...rewrittenServers } } },
      relays: { close, servers: rewrittenServers, closing: null },
    };
  });

  #closeRelayEntry(entry: CodexThreadMcpRelays): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (entry.closing) return Deferred.await(entry.closing);
      const done = Deferred.makeUnsafe<void>();
      entry.closing = done;
      this.#closingMcpRelays.add(entry);
      return entry.close.pipe(
        Effect.uninterruptible,
        Effect.ensuring(
          Effect.sync(() => {
            this.#closingMcpRelays.delete(entry);
            Deferred.doneUnsafe(done, Effect.void);
          }),
        ),
      );
    });
  }

  #replaceThreadMcpRelays(threadId: string, next: CodexThreadMcpRelays | null): Effect.Effect<void> {
    const previous = this.#threadMcpRelays.get(threadId);
    if (next === null) this.#threadMcpRelays.delete(threadId);
    else this.#threadMcpRelays.set(threadId, next);
    return previous ? this.#closeRelayEntry(previous) : Effect.void;
  }

  #closeMatchingThreadMcpRelays(threadId: string, expected: CodexThreadMcpRelays): Effect.Effect<void> {
    if (this.#threadMcpRelays.get(threadId) === expected) this.#threadMcpRelays.delete(threadId);
    return this.#closeRelayEntry(expected);
  }

  #takeAllMcpRelays(): CodexThreadMcpRelays[] {
    const all = new Set<CodexThreadMcpRelays>([...this.#threadMcpRelays.values(), ...this.#closingMcpRelays]);
    this.#threadMcpRelays.clear();
    return [...all];
  }

  #closeRelayEntries(entries: readonly CodexThreadMcpRelays[]): Effect.Effect<void> {
    return Effect.forEach(entries, (entry) => this.#closeRelayEntry(entry), {
      concurrency: "unbounded",
      discard: true,
    });
  }

  #closeAllMcpRelays(): Effect.Effect<void> {
    return Effect.suspend(() => this.#closeRelayEntries(this.#takeAllMcpRelays()));
  }

  readonly #send = Effect.fn("CodexAppServer.send")(function* <T>(
    this: CodexAppServerClient,
    method: string,
    input: unknown,
    decoder: ResponseDecoder<T>,
    timeoutMs: number,
    continuing = false,
  ) {
    const params = isRecord(input) ? this.#withServedEffort(method, input) : input;
    const id = this.#nextId++;
    const child = this.#process;
    const sentAt = Date.now();
    let answered = false;
    if ((method === "turn/start" || method === "turn/steer") && isRecord(params) && isString(params.threadId)) {
      if (this.blockedThreads().has(params.threadId))
        return yield* Effect.fail(new ProviderClientOperationError({ cause: new ProviderSessionBusyError("Codex") }));
      if (method === "turn/start" && isString(params.effort))
        this.#notePersistentEffort(params.threadId, params.effort);
      if (method === "turn/start") this.#noteThreadEffort(params.threadId, params);
    }
    let counted = false;
    const steer = this.#trackSteer(method, params);
    return yield* Effect.callback<T, ProviderClientOperationError>((resume) => {
      if (THREAD_WORK_METHODS.has(method)) {
        this.#threadWork += 1;
        counted = true;
      }
      this.#pending.set(id, {
        resolve: (value) => {
          answered = true;
          if (!continuing) this.#trackTurnContext(method, params, value, sentAt);
          this.#readAutoCompactLimit(method, params, value);
          if (isRecord(params)) this.#noteOpenedEffort(method, params, value);
          if (method === "account/read") this.#signIn = readSignIn(getRecord(value, "account"));
          if (steer) {
            this.#acceptSteer(steer);
            if (
              isRecord(value) &&
              isString(value.turnId) &&
              value.turnId === this.#continuations.get(steer.threadId)?.activeId
            )
              value = { ...value, turnId: steer.turnId };
          }
          resume(
            Effect.try({
              try: () => decoder(method === "model/list" && isRecord(value) ? this.#readModelList(value) : value),
              catch: (cause) => new ProviderClientOperationError({ cause }),
            }),
          );
        },
        reject: (cause) => resume(Effect.fail(new ProviderClientOperationError({ cause }))),
      });
      try {
        const wireParams = continuing ? params : this.#wireParams(method, params);
        this.#write({ method, id, params: isRecord(wireParams) ? withProviderModel(wireParams) : wireParams });
        if (
          !continuing &&
          method === "turn/interrupt" &&
          isRecord(params) &&
          isString(params.threadId) &&
          isString(params.turnId)
        ) {
          const stop = JSON.stringify([params.threadId, params.turnId]);
          this.#interruptedTurns.add(stop);
          this.#cancelToolRequests(params.threadId, params.turnId);
          this.#watchStop(params.threadId, params.turnId, id, child);
          const parent = this.#stoppedSubagentTurns.get(stop)?.stop;
          if (parent?.stopsCommands) this.#stoppedSubagentTurns.delete(stop);
          this.#stopSubagentsOf(params.threadId, parent ?? { key: stop, stopsCommands: false });
        }
      } catch (cause) {
        resume(Effect.fail(new ProviderClientOperationError({ cause })));
      }
      return Effect.sync(() => this.#pending.delete(id));
    }).pipe(
      Effect.timeoutOrElse({
        duration: timeoutMs,
        orElse: () =>
          Effect.sync(() => this.#checkAnswering(child, timeoutMs)).pipe(
            Effect.andThen(
              Effect.fail(new ProviderClientOperationError({ cause: new RequestTimeoutError("Codex", method) })),
            ),
          ),
      }),
      Effect.ensuring(
        Effect.sync(() => {
          this.#pending.delete(id);
          if (counted) this.#threadWork -= 1;
          if (steer && !answered) this.#dropSteer(steer);
          if (method === "turn/start" && !answered && isRecord(params) && isString(params.threadId))
            this.#turnContext.resend(params.threadId);
        }),
      ),
    );
  });

  keepsEffort(threadId: string, model: string): boolean {
    return this.#threadEfforts.has(threadId) && listedFixedEffort(this.homeDirectory(), model) !== undefined;
  }

  #withServedEffort(method: string, params: DynamicRecord): DynamicRecord {
    if (sentEffort(params) === null || !isString(params.model)) return params;
    const effort = listedFixedEffort(this.homeDirectory(), params.model);
    if (effort === undefined) return params;
    return method === "turn/start" && isString(params.threadId) && this.#threadEfforts.has(params.threadId)
      ? { ...params, effort }
      : withoutEffort(params);
  }

  #noteThreadEffort(threadId: string, params: DynamicRecord): void {
    const effort = sentEffort(params);
    if (effort === null) return;
    this.#threadEfforts.delete(threadId);
    this.#threadEfforts.set(threadId, { model: getString(params, "model"), effort });
    for (const oldest of this.#threadEfforts.keys()) {
      if (this.#threadEfforts.size <= THREAD_EFFORT_LIMIT) break;
      this.#threadEfforts.delete(oldest);
    }
  }

  #noteOpenedEffort(method: string, params: DynamicRecord, response: unknown): void {
    const threadId = startedThreadId(method, params, response);
    if (threadId === null) return;
    if (sentEffort(params) !== null) this.#noteThreadEffort(threadId, params);
    else if (!this.#rejoinedWithEffort(threadId, params, response)) this.#threadEfforts.delete(threadId);
  }

  #rejoinedWithEffort(threadId: string, params: DynamicRecord, response: unknown): boolean {
    const kept = this.#threadEfforts.get(threadId);
    if (!kept) return false;
    const requested = getString(params, "model");
    const active = getString(response, "model");
    if (requested === null || (active !== null && active !== listedModelValue(requested))) return true;
    return kept.model === requested && getString(response, "reasoningEffort") === kept.effort;
  }

  #readModelList(response: DynamicRecord): DynamicRecord {
    const listed = withListedModelIds(response, this.#hearingModels);
    if (!Array.isArray(listed.data)) return listed;
    for (const item of listed.data)
      if (isRecord(item) && isString(item.model)) noteListedEffort(this.homeDirectory(), item.model.trim(), item);
    return listed;
  }

  #trackSteer(method: string, params: unknown): SteerInFlight | null {
    if (
      method !== "turn/steer" ||
      !isRecord(params) ||
      !isString(params.threadId) ||
      !isString(params.expectedTurnId) ||
      !isString(params.clientUserMessageId)
    )
      return null;
    if (params.hostNote === true) {
      const key = JSON.stringify([params.threadId, params.expectedTurnId]);
      this.#hostNotes.set(key, [...(this.#hostNotes.get(key) ?? []), inputText(params.input)]);
      return null;
    }
    const steer: SteerInFlight = {
      threadId: params.threadId,
      turnId: params.expectedTurnId,
      deliveryId: params.clientUserMessageId,
      text: inputText(params.input),
      ...(params.steerDuringCommand === true && Array.isArray(params.input) ? { input: params.input } : {}),
      accepted: false,
      turnEnd: "running",
    };
    const key = JSON.stringify([steer.threadId, steer.turnId]);
    this.#steers.set(key, [...(this.#steers.get(key) ?? []), steer]);
    return steer;
  }

  #acceptSteer(steer: SteerInFlight): void {
    steer.accepted = true;
    const clock = this.#turnClocks.get(JSON.stringify([steer.threadId, steer.turnId]));
    if (clock) {
      clock.commands.messageAccepted();
      if (steer.input) this.#scheduleCommandWake(clock);
    }
    this.#reportUnreadSteer(steer);
  }

  #steersLostAtExit(): SteerInFlight[] {
    const unanswered = [...this.#unansweredSteers].flatMap(([turnKey, steers]) =>
      this.#interruptedTurns.has(turnKey) ? [] : steers.map((steer) => ({ ...steer, turnEnd: "unread" as const })),
    );
    const unread = [...this.#steers].flatMap(([turnKey, steers]) => {
      const turnEnd = this.#interruptedTurns.has(turnKey) ? ("stopped" as const) : ("unread" as const);
      return steers.filter((steer) => steer.accepted).map((steer) => ({ ...steer, turnEnd }));
    });
    return [...unanswered, ...unread];
  }

  #noteSteerTaken(turnKey: string, steers: readonly SteerInFlight[]): void {
    this.#unansweredSteers.set(turnKey, [...(this.#unansweredSteers.get(turnKey) ?? []), ...steers]);
  }

  #reportUnreadSteer(steer: SteerInFlight): void {
    if (steer.turnEnd === "running") return;
    const params = { threadId: steer.threadId, turnId: steer.turnId };
    this.emit(
      "notification",
      steer.turnEnd === "stopped"
        ? { method: "openbot/stopped-steers", params: { ...params, stoppedSteers: [steer.deliveryId] } }
        : { method: "openbot/unread-steers", params: { ...params, unreadSteers: [steer.deliveryId] } },
    );
  }

  #scheduleCommandWake(clock: TurnClock): void {
    if (clock.wake && !clock.wake.pollUnsafe()) return;
    if (this.#continuations.get(clock.threadId)?.moving || !clock.commands.groupFor(clock.openItems)) return;
    clock.wake = Effect.runFork(this.#wakeCommand(clock));
  }

  #canWakeCommand(key: string, clock: TurnClock): boolean {
    const pending = this.#steers.get(key);
    return (
      this.#turnClocks.get(key) === clock &&
      !this.#interruptedTurns.has(key) &&
      !this.#continuations.get(clock.threadId)?.moving &&
      clock.retryCause === null &&
      !clock.responding &&
      !!pending?.length &&
      pending.every((message) => message.accepted && message.input) &&
      ![...this.#hostRequests.values()].some((request) => request.turnKey === key) &&
      ![...this.#turnClocks.values()].some(
        (other) => other !== clock && this.#isSubagentOf(other.threadId, clock.threadId),
      )
    );
  }

  readonly #liveCommandGroup = Effect.fn("CodexAppServer.liveCommandGroup")(function* (
    this: CodexAppServerClient,
    clock: TurnClock,
  ) {
    const terminals = yield* this.#send(
      "thread/backgroundTerminals/list",
      { threadId: clock.threadId, limit: 100 },
      decodeBackgroundTerminals,
      2_000,
    ).pipe(Effect.result);
    if (Result.isFailure(terminals)) return;
    const group = clock.commands.groupFor(clock.openItems);
    if (
      !group?.active.every(({ sessionId, itemId }) =>
        terminals.success.data.some(
          (terminal) => getString(terminal, "processId") === sessionId && getString(terminal, "itemId") === itemId,
        ),
      )
    )
      return;
    return { ...group, terminals: terminals.success.data };
  });

  readonly #wakeCommand = Effect.fn("CodexAppServer.wakeCommand")(function* (
    this: CodexAppServerClient,
    clock: TurnClock,
  ) {
    const { threadId, turnId } = clock;
    const key = JSON.stringify([threadId, turnId]);
    yield* Effect.sleep(CODEX_STEER_GRACE_MS);
    if (!this.#canWakeCommand(key, clock) || !clock.commands.groupFor(clock.openItems)) return;
    const group = yield* this.#liveCommandGroup(clock);
    if (!group || !this.#canWakeCommand(key, clock)) return;
    const activeId = this.#continuations.get(threadId)?.activeId ?? turnId;
    const yielded = group.active.filter((command) => command.nativeWait !== "initial");
    const polled = yielded.length
      ? yield* this.#sessionTargets(
          threadId,
          activeId,
          new Map(yielded.map((command) => [command.itemId, command.sessionId])),
          "steer",
          group.terminals,
        )
      : [];
    const triggeringDeliveryId = this.#steers.get(key)?.[0]?.deliveryId;
    if (
      !triggeringDeliveryId ||
      !this.#canWakeCommand(key, clock) ||
      !group.active.some(
        (command) => !command.result && (command.nativeWait === "initial" || polled.includes(command.sessionId)),
      )
    )
      return;
    const continuation: CommandContinuation = this.#continuations.get(threadId) ?? {
      turnId,
      activeId: turnId,
      ids: new Set([turnId]),
    };
    const moving = {
      interrupted: Deferred.makeUnsafe<DynamicRecord | null>(),
      ready: Deferred.makeUnsafe<void>(),
      polled,
    };
    continuation.moving = moving;
    this.#continuations.set(threadId, continuation);
    const captured = group.sessions.filter((command) => !command.keepOutput);
    for (const command of captured) command.keepOutput = true;
    try {
      const interrupt = yield* this.#send(
        "turn/interrupt",
        { threadId, turnId: continuation.activeId },
        decodeRecordResponse,
        CODEX_STOP_GRACE_MS,
        true,
      ).pipe(Effect.result);
      if (Result.isFailure(interrupt) && !Deferred.isDoneUnsafe(moving.interrupted)) return;
      const ended = yield* Deferred.await(moving.interrupted).pipe(
        Effect.timeoutOrElse({ duration: CODEX_STOP_GRACE_MS, orElse: () => Effect.succeed(null) }),
      );
      if (this.#turnClocks.get(key) !== clock) return;
      if (!ended) {
        if (this.#interruptedTurns.has(key)) this.#abandonStoppedTurn(threadId, turnId, this.#process);
        return;
      }
      if (this.#interruptedTurns.has(key)) {
        delete continuation.moving;
        this.#handleMessage({ method: "turn/completed", params: ended });
        return;
      }
      for (const command of group.active) {
        if (group.foreground.includes(command) || polled.includes(command.sessionId)) command.nativeWait = "steered";
      }
      const deliveries = [...(this.#steers.get(key) ?? [])];
      continuation.deliveries = deliveries;
      const input = [
        {
          type: "text",
          text: codexCommandSteerNote(
            group.foreground.map((command) => command.sessionId),
            group.candidates.map((command) => command.sessionId),
          ),
        },
        ...this.#heardInput(
          this.#turnModels.get(threadId),
          deliveries.flatMap((message) => message.input ?? []),
        ),
      ];
      const started = yield* this.#send(
        "turn/start",
        {
          threadId,
          input,
          clientUserMessageId: deliveries[0]?.deliveryId ?? triggeringDeliveryId,
          parentTurnId: activeId,
          rootTurnId: turnId,
        },
        decodeRecordResponse,
        this.#requestTimeoutMs,
        true,
      ).pipe(Effect.result);
      if (this.#turnClocks.get(key) !== clock) return;
      const nextId = Result.isSuccess(started) ? getString(getRecord(started.success, "turn"), "id") : null;
      if (nextId) {
        continuation.activeId = nextId;
        continuation.ids.add(nextId);
      } else if (continuation.activeId === getString(getRecord(ended, "turn"), "id")) {
        delete continuation.moving;
        this.#handleMessage({ method: "turn/completed", params: ended });
      }
    } finally {
      if (!Deferred.isDoneUnsafe(moving.interrupted)) for (const command of captured) command.keepOutput = false;
      delete continuation.moving;
      Deferred.doneUnsafe(moving.ready, Effect.void);
    }
  });

  readonly waitForCommands = Effect.fn("CodexAppServer.waitForCommands")(function* (
    this: CodexAppServerClient,
    threadId: string,
    turnId: string,
    target: CommandWaitTarget,
  ) {
    const key = JSON.stringify([threadId, turnId]);
    const commands = this.#turnClocks.get(key)?.commands;
    if (!commands)
      return "sessionIds" in target ? target.sessionIds.map((sessionId) => ({ sessionId })) : ("check_output" as const);
    return yield* commands.wait(target, () => this.#steers.get(key)?.some((steer) => steer.accepted) ?? false);
  });

  #dropSteer(steer: SteerInFlight): void {
    const key = JSON.stringify([steer.threadId, steer.turnId]);
    const steers = this.#steers.get(key)?.filter((candidate) => candidate !== steer);
    if (steers?.length) this.#steers.set(key, steers);
    else this.#steers.delete(key);
  }

  #takeSteer(method: string, params: unknown, turnKey: string | null): void {
    if ((method !== "item/started" && method !== "item/completed") || turnKey === null || !isRecord(params)) return;
    const item = params.item;
    if (!isRecord(item)) return;
    if (item.type === "agentMessage" || (method === "item/started" && !SILENT_CODEX_ITEMS.has(item.type)))
      this.#unansweredSteers.delete(turnKey);
    if (item.type !== "userMessage" || !isString(item.id)) return;
    const inputs = this.#userInputs.get(turnKey) ?? new Set<string>();
    if (inputs.has(item.id)) return;
    inputs.add(item.id);
    this.#userInputs.set(turnKey, inputs);
    const text = inputText(item.content);
    const notes = this.#hostNotes.get(turnKey);
    const note = notes?.indexOf(text) ?? -1;
    if (notes && note >= 0) {
      notes.splice(note, 1);
      return;
    }
    const steers = this.#steers.get(turnKey);
    if (!steers) return;
    const continuation = isString(params.threadId) ? this.#continuations.get(params.threadId) : undefined;
    if (continuation?.deliveries) {
      this.#noteSteerTaken(turnKey, continuation.deliveries);
      for (const delivery of continuation.deliveries) this.#dropSteer(delivery);
      delete continuation.deliveries;
      return;
    }
    const matched = steers.findIndex((steer) => steer.text === text);
    const taken = matched >= 0 ? matched : inputs.size > 1 ? 0 : -1;
    if (taken >= 0) this.#noteSteerTaken(turnKey, steers.splice(taken, 1));
  }

  #withUnreadSteers(params: unknown, turnKey: string | null): unknown {
    if (turnKey === null) return params;
    const steers = this.#steers.get(turnKey) ?? [];
    this.#steers.delete(turnKey);
    this.#unansweredSteers.delete(turnKey);
    this.#userInputs.delete(turnKey);
    this.#hostNotes.delete(turnKey);
    const stopped = this.#interruptedTurns.has(turnKey);
    for (const steer of steers) steer.turnEnd = stopped ? "stopped" : "unread";
    const unread = steers.filter((steer) => steer.accepted).map((steer) => steer.deliveryId);
    if (unread.length === 0 || !isRecord(params) || !isRecord(params.turn)) return params;
    return { ...params, turn: { ...params.turn, [stopped ? "stoppedSteers" : "unreadSteers"]: unread } };
  }

  notify(method: string, params: unknown = {}): void {
    this.#write({ method, params });
  }

  respond(id: RequestId, result: unknown): void {
    const codexId = this.#takeServerRequestId(id);
    if (codexId !== undefined) this.#write({ id: codexId, result });
  }

  respondError(id: RequestId, error: RpcError): void {
    const codexId = this.#takeServerRequestId(id);
    if (codexId !== undefined) this.#write({ id: codexId, error });
  }

  accountPlan(): string | null {
    return this.#signIn?.planType ?? null;
  }

  #noteSignInUpdate(params: unknown): void {
    if (!this.#signIn) return;
    const mode = getString(params, "authMode");
    const type = mode === "apikey" ? "apiKey" : mode === "chatgpt" ? "chatgpt" : this.#signIn.type;
    this.#signIn = mode ? { type, planType: getString(params, "planType") } : null;
  }

  pictureToolNeedsPaidPlan(): boolean {
    return this.#pictureAccess() !== "available";
  }

  #pictureAccess(): CodexPictureAccess {
    if (this.#signIn?.type === "apiKey") return "api-key";
    return this.#signIn?.planType === CHATGPT_FREE_PLAN ? "free-plan" : "available";
  }

  #wireParams(method: string, params: unknown): unknown {
    if (method === "thread/start") return withoutTurnContextParams(params);
    if (method === "thread/resume") return { ...withoutTurnContextParams(params), excludeTurns: true };
    if (!isRecord(params) || !isString(params.threadId)) return params;
    const continuation = this.#continuations.get(params.threadId);
    if (method === "turn/interrupt" && continuation && params.turnId === continuation.turnId)
      return { ...params, turnId: continuation.activeId };
    if (!Array.isArray(params.input)) return params;
    if (method === "turn/steer") {
      const {
        steerDuringCommand: _steerDuringCommand,
        hostNote: _hostNote,
        userLanguageSample: _languageSample,
        ...steer
      } = params;
      return {
        ...steer,
        ...(continuation && params.expectedTurnId === continuation.turnId
          ? { expectedTurnId: continuation.activeId }
          : {}),
        input: this.#heardInput(this.#turnModels.get(params.threadId), params.input),
      };
    }
    if (method !== "turn/start") return params;
    if (isString(params.model)) this.#turnModels.set(params.threadId, params.model);
    const blocks = this.#turnContext.take(params.threadId, params, false, this.#pictureAccess());
    if (isString(params.clientUserMessageId) && this.#launchProcess?.continuesPrompt?.(params.clientUserMessageId))
      this.#turnContext.resend(params.threadId);
    const input = this.#heardInput(isString(params.model) ? params.model : undefined, params.input);
    const {
      openBotApiReference: _reference,
      openBotLocalTime: _localTime,
      openBotSharedComputers: _sharedComputers,
      openBotBigFiles: _bigFiles,
      openBotStopNote: _stopNote,
      openBotNoPersonWaits: _noPersonWaits,
      userLanguageSample: _languageSample,
      ...wire
    } = params;
    return { ...wire, input: [...blocks.map((text) => ({ type: "text", text })), ...input] };
  }

  #heardInput(model: string | undefined, input: readonly unknown[]): unknown[] {
    const hears = model !== undefined && this.#hearingModels.has(model);
    return input.map((item) => {
      if (!isVoiceMention(item)) return item;
      return hears ? { type: "localAudio", path: item.path } : { type: "mention", name: item.name, path: item.path };
    });
  }

  #trackTurnContext(method: string, params: unknown, result: unknown, sentAt: number): void {
    if (method === "thread/start") {
      const thread = isRecord(result) ? result.thread : undefined;
      if (!isRecord(thread) || !isString(thread.id)) return;
      this.#turnContext.set(thread.id, params, false);
      return;
    }
    if (!isRecord(params) || !isString(params.threadId)) return;
    if (method === "turn/start") {
      this.#openTurns.add(params.threadId);
      const turn = isRecord(result) ? result.turn : undefined;
      if (!isRecord(turn) || !isString(turn.id)) return;
      const turnKey = JSON.stringify([params.threadId, turn.id]);
      this.#liveTurns.add(turnKey);
      if (!this.#turnClocks.has(turnKey) && this.#lastEndedTurns.get(params.threadId) !== turn.id)
        this.#startTurnClock(turnKey, params.threadId, turn.id, false);
      if (isRecord(params.sandboxPolicy) && params.sandboxPolicy.type === "dangerFullAccess")
        this.#unsandboxedTurns.add(turnKey);
      this.#noteSandboxFolders(params.threadId, params, sentAt);
      if (
        this.commandPlatform === "linux" &&
        isString(params.cwd) &&
        isRecord(params.sandboxPolicy) &&
        params.sandboxPolicy.type === "workspaceWrite"
      ) {
        this.#linuxSandboxTurns.add(turnKey);
        if (!this.onRunner) this.#checkLinuxSandbox(params.threadId, turn.id, params.cwd);
      }
    } else if (method === "turn/steer") {
      if (Array.isArray(params.input)) this.#turnContext.noteSteer(params.threadId, params.input);
    } else if (method === "thread/resume") {
      this.#turnContext.set(params.threadId, params, true);
      this.#silentThreads.delete(params.threadId);
    } else if (method === "thread/archive" || method === "thread/delete") {
      this.#turnContext.forget(params.threadId);
      this.#forgetThreadMcpFailures(params.threadId);
      this.#forgetThreadState(params.threadId, { clearAbandoned: true });
    } else if (method === "thread/unsubscribe") this.#autoCompactLimits.delete(params.threadId);
    else if (method === "thread/revert") this.#turnContext.resend(params.threadId);
  }

  modelResponseSignal(): ModelResponseSignal {
    return { method: "thread/tokenUsage/updated", precedesCalls: false };
  }

  autoCompactTokenLimit(externalThreadId: string): number | null | undefined {
    return this.#autoCompactLimits.get(externalThreadId)?.tokens;
  }

  audioTrimLimit(externalThreadId: string): number | null | undefined {
    const limit = this.#autoCompactLimits.get(externalThreadId);
    return limit?.coversTotal ? limit.tokens : undefined;
  }

  #readAutoCompactLimit(method: string, params: unknown, result: unknown): void {
    const threadId = startedThreadId(method, params, result);
    if (threadId === null) return;
    const limit: AutoCompactLimit = { tokens: undefined, coversTotal: false };
    this.#autoCompactLimits.set(threadId, limit);
    const cwd = isRecord(params) && isString(params.cwd) ? params.cwd : null;
    const quietTimeoutMs = Math.min(CONFIG_READ_TIMEOUT_MS, this.#requestTimeoutMs - 1);
    Effect.runFork(
      this.request("config/read", { includeLayers: false, cwd }, decodeRecordResponse, quietTimeoutMs).pipe(
        Effect.map((response) => {
          const config = getRecord(response, "config");
          limit.coversTotal = config !== null && limitCoversTotal(config);
          return totalAutoCompactLimit(config);
        }),
        Effect.catch(() => Effect.succeed(null)),
        Effect.andThen((tokens) =>
          Effect.sync(() => {
            limit.tokens = tokens;
            if (this.#autoCompactLimits.get(threadId) === limit)
              this.emit("notification", { method: "openbot/auto-compact-limit", params: { threadId } });
          }),
        ),
      ),
    );
  }

  #observeTurnContext(method: string, params: unknown): void {
    if (!isRecord(params) || !isString(params.threadId)) return;
    if (method === "turn/completed") this.#openTurns.delete(params.threadId);
    const failed = method === "turn/completed" && isRecord(params.turn) && params.turn.status === "failed";
    const compacted =
      method === "thread/compacted" ||
      (method === "item/completed" && isRecord(params.item) && params.item.type === "contextCompaction");
    if (compacted) this.#turnContext.noteCompaction(params.threadId);
    else if (failed) this.#turnContext.resend(params.threadId);
  }

  #warnSandboxFailure(method: string, params: unknown): void {
    if (!isRecord(params) || !isString(params.threadId)) return;
    const { threadId } = params;
    if (method === "turn/completed") {
      if (isRecord(params.turn) && params.turn.id === this.#sandboxWarnings.get(threadId))
        this.#sandboxWarnings.delete(threadId);
      return;
    }
    const item = params.item;
    if (
      method !== "item/completed" ||
      !isString(params.turnId) ||
      !isRecord(item) ||
      item.type !== "commandExecution" ||
      item.status !== "failed" ||
      !isString(item.aggregatedOutput) ||
      !(
        WINDOWS_SANDBOX_FAILURE.test(item.aggregatedOutput) ||
        WINDOWS_SANDBOX_FOLDER_FAILURE.test(item.aggregatedOutput) ||
        LINUX_SANDBOX_FAILURE.test(item.aggregatedOutput)
      ) ||
      this.#sandboxWarnings.get(threadId) === params.turnId ||
      this.#unsandboxedTurns.has(JSON.stringify([threadId, params.turnId]))
    )
      return;
    const folders = WINDOWS_SANDBOX_FOLDER_FAILURE.test(item.aggregatedOutput) ? this.#foldersOf(threadId) : null;
    if (folders?.added.length) this.#warnSandboxFolders(threadId, params.turnId, folders);
    else this.#warnSandboxUnavailable(threadId, params.turnId);
  }

  #noteSandboxFolders(threadId: string, params: DynamicRecord, startedAt: number): void {
    const { sandboxPolicy, runtimeWorkspaceRoots } = params;
    if (isRecord(sandboxPolicy) && sandboxPolicy.type === "workspaceWrite" && Array.isArray(runtimeWorkspaceRoots)) {
      const roots = runtimeWorkspaceRoots.filter(isString);
      this.#sandboxFolders.set(threadId, { startedAt, kept: roots.slice(0, 2), added: roots.slice(2) });
    } else this.#sandboxFolders.delete(threadId);
  }

  #foldersOf(threadId: string): SandboxFolders | null {
    for (let thread: string | undefined = threadId; thread; thread = this.#subagentParents.get(thread)) {
      const folders = this.#sandboxFolders.get(thread);
      if (folders) return folders;
    }
    return null;
  }

  #warnSandboxFolders(threadId: string, turnId: string, folders: SandboxFolders): void {
    const child = this.#process;
    this.#sandboxWarnings.set(threadId, turnId);
    Effect.runFork(
      codexRefusedFolders(this.homeDirectory(), folders).pipe(
        Effect.tap((refused) =>
          Effect.sync(() => {
            leaveOutRefusedFolders(refused);
            logger.warn("The Codex sandbox could not prepare the folders of a turn.", { leftOut: refused.length });
            if (this.#process !== child) return;
            this.#emitSandboxWarning(
              threadId,
              turnId,
              refused.length
                ? sourceText("error.agent.codexSandboxFolderRefused", { folder: sandboxFolderNames(refused) })
                : sourceText("error.agent.codexSandboxFoldersFailed"),
            );
          }),
        ),
      ),
    );
  }

  #checkLinuxSandbox(threadId: string, turnId: string, cwd: string): void {
    const child = this.#process;
    const turnKey = JSON.stringify([threadId, turnId]);
    this.#linuxSandboxFailure ??= Effect.runFork(
      linuxSandboxFailure(this.#executable, codexEnvironment(this.#extraEnv), cwd),
    );
    const probe = this.#linuxSandboxFailure;
    Effect.runFork(
      Fiber.join(probe).pipe(
        Effect.tap((failure) =>
          Effect.sync(() => {
            if (failure === undefined && this.#linuxSandboxFailure === probe) this.#linuxSandboxFailure = null;
            if (typeof failure !== "string" || this.#process !== child || !this.#liveTurns.has(turnKey)) return;
            if (this.#sandboxWarnings.get(threadId) !== turnId) this.#warnSandboxUnavailable(threadId, turnId);
          }),
        ),
      ),
    );
  }

  #warnSandboxUnavailable(threadId: string, turnId: string): void {
    this.#sandboxWarnings.set(threadId, turnId);
    this.#emitSandboxWarning(threadId, turnId, sourceText("error.agent.codexSandboxUnavailable"));
  }

  #emitSandboxWarning(threadId: string, turnId: string, message: string): void {
    this.emit("notification", { method: "warning", params: { threadId, turnId, message } });
  }

  #resendOpenTurns(): void {
    for (const threadId of this.#openTurns) this.#turnContext.resend(threadId);
    this.#openTurns.clear();
  }

  #takeServerRequestId(id: RequestId): RequestId | undefined {
    this.#toolRequests.delete(id);
    this.#elicitations.delete(id);
    if (!isString(id)) return undefined;
    const host = this.#hostRequests.get(id);
    this.#hostRequests.delete(id);
    if (host) this.#noteTurnActivity(host.threadId);
    const codexId = this.#serverRequestIds.get(id);
    this.#serverRequestIds.delete(id);
    return codexId;
  }

  #releaseResolvedElicitation(params: unknown): void {
    if (!isRecord(params) || (!isString(params.requestId) && !isNumber(params.requestId))) return;
    for (const [id, controller] of this.#elicitations) {
      if (!isString(id) || this.#serverRequestIds.get(id) !== params.requestId) continue;
      this.#takeServerRequestId(id);
      controller.abort();
    }
  }

  #write(message: unknown): void {
    if (!this.running || !this.#process) {
      throw new ProviderStoppedError("Codex", "Codex App Server is not running.");
    }
    this.#process.stdin.write(`${JSON.stringify(message)}\n`);
  }

  #commandMessage(message: RpcMessage): RpcMessage | null {
    if (!("method" in message) || !isRecord(message.params) || !isString(message.params.threadId)) return message;
    const { method, params } = message;
    const continuation = this.#continuations.get(message.params.threadId);
    if (!continuation) return message;
    const turn = getRecord(params, "turn");
    const id = getString(params, "turnId") ?? getString(turn, "id");
    if (!id) return message;
    if (method === "turn/started" && continuation.ids.has(id)) return null;
    if (method === "turn/started" && continuation.moving && Deferred.isDoneUnsafe(continuation.moving.interrupted)) {
      continuation.activeId = id;
      continuation.ids.add(id);
      return null;
    }
    if (!continuation.ids.has(id)) return message;
    if (method === "turn/completed") {
      if (id !== continuation.activeId) return null;
      if (
        turn?.status === "interrupted" &&
        continuation.moving &&
        !this.#interruptedTurns.has(JSON.stringify([params.threadId, continuation.turnId])) &&
        !Deferred.isDoneUnsafe(continuation.moving.interrupted)
      ) {
        Deferred.doneUnsafe(continuation.moving.interrupted, Effect.succeed(params));
        return null;
      }
    }
    if (id === continuation.turnId) return message;
    return {
      ...message,
      params: {
        ...params,
        ...(params.turnId === id ? { turnId: continuation.turnId } : {}),
        ...(turn?.id === id ? { turn: { ...turn, id: continuation.turnId } } : {}),
      },
    };
  }

  #handleMessage(wireMessage: RpcMessage): void {
    const message = this.#commandMessage(wireMessage);
    if (!message) return;
    if ("method" in message) {
      if ("id" in message) {
        const requestTurn = notificationTurnKey(message.params);
        if (requestTurn !== null && this.#abandonedTurns.has(requestTurn)) {
          this.#write({ id: message.id, error: { code: -32_000, message: "OpenBot stopped this turn." } });
          return;
        }
        const id = randomUUID();
        this.#serverRequestIds.set(id, message.id);
        if (requestTurn !== null && isRecord(message.params) && isString(message.params.threadId))
          this.#hostRequests.set(id, { threadId: message.params.threadId, turnKey: requestTurn });
        let signal: AbortSignal | undefined;
        if (
          message.method === "item/tool/call" &&
          isRecord(message.params) &&
          isString(message.params.threadId) &&
          isString(message.params.turnId)
        ) {
          const controller = new AbortController();
          this.#toolRequests.set(id, {
            threadId: message.params.threadId,
            turnId: message.params.turnId,
            controller,
          });
          signal = controller.signal;
          if (this.#interruptedTurns.has(JSON.stringify([message.params.threadId, message.params.turnId]))) {
            this.#toolRequests.delete(id);
            controller.abort();
          }
        } else if (message.method === "mcpServer/elicitation/request") {
          const controller = new AbortController();
          this.#elicitations.set(id, controller);
          signal = controller.signal;
        }
        this.emit("request", {
          ...(signal ? { signal } : {}),
          method: message.method,
          id,
          params: message.params,
        });
      } else {
        const turnKey = notificationTurnKey(message.params);
        this.#trackTurnCommand(message.method, message.params, turnKey);
        if (turnKey !== null && this.#abandonedTurns.has(turnKey)) {
          if (message.method === "turn/completed") this.#abandonedTurns.delete(turnKey);
          return;
        }
        if (turnKey !== null && message.method === "turn/started") this.#liveTurns.add(turnKey);
        this.#takeSteer(message.method, message.params, turnKey);
        if (message.method === "account/updated") this.#noteSignInUpdate(message.params);
        const params =
          message.method === "turn/completed" ? this.#withUnreadSteers(message.params, turnKey) : message.params;
        if (turnKey !== null && message.method === "turn/completed") this.#endStopWatch(turnKey);
        this.#observeTurnClock(message.method, message.params, turnKey);
        this.#observeSubagents(message.method, message.params);
        if (message.method === "serverRequest/resolved") this.#releaseResolvedElicitation(message.params);
        if (
          message.method === "turn/completed" &&
          isRecord(message.params) &&
          isString(message.params.threadId) &&
          isRecord(message.params.turn) &&
          isString(message.params.turn.id)
        ) {
          this.#cancelToolRequests(message.params.threadId, message.params.turn.id);
          this.#interruptedTurns.delete(JSON.stringify([message.params.threadId, message.params.turn.id]));
        }
        this.#observeTurnContext(message.method, message.params);
        this.#observeMcpStartupStatus(message.method, message.params);
        this.#observeMcpCall(message.method, message.params);
        if (message.method === "thread/closed" && isRecord(message.params) && isString(message.params.threadId)) {
          this.#forgetThreadMcpFailures(message.params.threadId);
          this.#threadClosed(message.params.threadId);
        }
        this.emit("notification", { method: message.method, params });
        this.#warnSandboxFailure(message.method, message.params);
      }
      return;
    }

    const pending = this.#pending.get(message.id);
    if (!pending) return;

    this.#pending.delete(message.id);

    if (message.error && isRecord(message.error)) {
      const code = isNumber(message.error.code) ? message.error.code : -1;
      const text = isString(message.error.message) ? message.error.message : "Unknown error";
      pending.reject(new AppServerError(text, code, message.error.data));
      return;
    }

    pending.resolve(message.result);
  }

  #watchStop(threadId: string, turnId: string, requestId: RequestId | null, child: StreamedProcess | null) {
    const key = JSON.stringify([threadId, turnId]);
    const watch = this.#stopWatches.get(key);
    if (watch) {
      if (requestId !== null) watch.requests.push(requestId);
      return;
    }
    const timer = setTimeout(() => this.#abandonStoppedTurn(threadId, turnId, child), CODEX_STOP_GRACE_MS);
    timer.unref?.();
    this.#stopWatches.set(key, { timer, requests: requestId === null ? [] : [requestId] });
  }

  #endStopWatch(key: string): void {
    this.#liveTurns.delete(key);
    this.#unsandboxedTurns.delete(key);
    this.#linuxSandboxTurns.delete(key);
    const watch = this.#stopWatches.get(key);
    if (watch) clearTimeout(watch.timer);
    this.#stopWatches.delete(key);
  }

  endReplacedTurn(threadId: string, turnId: string): void {
    const continuation = this.#continuations.get(threadId);
    const activeId = continuation?.turnId === turnId ? continuation.activeId : turnId;
    this.#handleMessage({
      method: "turn/completed",
      params: { threadId, turn: { id: activeId, status: "interrupted" } },
    });
  }

  #abandonStoppedTurn(
    threadId: string,
    turnId: string,
    child: StreamedProcess | null,
    status: "interrupted" | "failed" = "interrupted",
  ): void {
    const key = JSON.stringify([threadId, turnId]);
    const watch = this.#stopWatches.get(key);
    if (watch) clearTimeout(watch.timer);
    const requests = watch?.requests ?? [];
    this.#stopWatches.delete(key);
    if (this.#process !== child || !this.#liveTurns.has(key)) return;
    const continuation = this.#continuations.get(threadId);
    const activeId = continuation?.turnId === turnId ? continuation.activeId : turnId;
    const silent = this.#turnClocks.get(key)?.announced === false;
    this.#handleMessage({
      method: "turn/completed",
      params: { threadId, turn: { id: activeId, status } },
    });
    this.#abandonedTurns.set(JSON.stringify([threadId, activeId]), { threadId, at: Date.now() });
    if (silent) this.#endSilentTurn(threadId, turnId, key);
    this.#linuxSandboxCommands.delete(key);
    this.#linuxSandboxCommands.delete(JSON.stringify([threadId, activeId]));
    this.#turnContext.resend(threadId);
    for (const id of requests) {
      const pending = this.#pending.get(id);
      this.#pending.delete(id);
      pending?.resolve({});
    }
  }

  #endSilentTurn(threadId: string, turnId: string, key: string): void {
    this.#silentThreads.add(threadId);
    Effect.runFork(
      this.#send("turn/interrupt", { threadId, turnId }, decodeRecordResponse, this.#requestTimeoutMs, true).pipe(
        Effect.catch((failure) =>
          failure.cause instanceof AppServerError && failure.cause.code === -32600 ? Effect.void : Effect.fail(failure),
        ),
        Effect.andThen(Effect.sync(() => this.#abandonedTurns.delete(key))),
        Effect.ignore,
      ),
    );
  }

  #observeTurnClock(method: string, params: unknown, turnKey: string | null): void {
    if (!isRecord(params) || !isString(params.threadId)) return;
    if (method === "turn/completed") {
      const endedTurnId = getString(getRecord(params, "turn"), "id");
      if (endedTurnId !== null) this.#lastEndedTurns.set(params.threadId, endedTurnId);
      if (turnKey !== null) this.#forgetTurnClock(turnKey);
      return;
    }
    if (method === "turn/started" && turnKey !== null && isRecord(params.turn) && isString(params.turn.id)) {
      this.#startTurnClock(turnKey, params.threadId, params.turn.id, true);
    }
    const clock = turnKey === null ? undefined : this.#turnClocks.get(turnKey);
    const item = params.item;
    if (clock && turnKey && method === "thread/tokenUsage/updated") {
      const steering = this.#steers.get(turnKey)?.some((message) => message.input);
      clock.commands.yielded(steering === true);
      const commands = this.#turnCommands.get(turnKey);
      if (commands) {
        for (const [itemId, processId] of clock.commands.waitCandidates())
          if (commands.get(itemId) === processId) commands.delete(itemId);
        if (commands.size === 0) this.#turnCommands.delete(turnKey);
      }
    }
    if (clock && isRecord(item) && item.type !== "userMessage" && OUTPUT_ITEM_TYPES.has(item.type)) {
      if (method === "item/started") clock.responding = true;
      if (method === "item/completed") clock.responding = false;
    }
    if (clock && isRecord(item) && isString(item.id) && !OUTPUT_ITEM_TYPES.has(item.type)) {
      if (method === "item/started") clock.openItems.add(item.id);
      else if (method === "item/completed") clock.openItems.delete(item.id);
      const commandStarted = item.type === "commandExecution" && method === "item/started";
      if (commandStarted) clock.commands.started(item);
      if (item.type === "commandExecution" && method === "item/completed") clock.commands.completed(item);
      const waitEnded =
        item.type === "dynamicToolCall" &&
        method === "item/completed" &&
        getString(getRecord(item, "arguments"), "name") === "openbot.wait_for_command";
      if (
        (commandStarted || waitEnded) &&
        turnKey &&
        this.#steers.get(turnKey)?.some((steer) => steer.input && steer.accepted)
      )
        this.#scheduleCommandWake(clock);
    }
    if (isRecord(item) && item.type === "userMessage") return;
    if (clock && repeatsTokenCount(clock, params) && clock.retryCause !== null) return;
    const error = getRecord(params, "error");
    const retried = method === "error" && params.willRetry === true;
    this.#noteTurnActivity(
      params.threadId,
      retried ? retryNoticeCause(error, getString(error, "message") ?? getString(params, "message") ?? "") : null,
    );
  }

  #startTurnClock(turnKey: string, threadId: string, turnId: string, announced: boolean): void {
    this.#turnClocks.set(turnKey, {
      threadId,
      turnId,
      lastActivityAt: Date.now(),
      openItems: new Set(),
      commands: new CodexCommandWaits(this.cliVersion),
      responding: false,
      retryCause: null,
      persistent: this.#persistentThreads.has(threadId),
      announced,
    });
    this.#startStallCheck();
  }

  #notePersistentEffort(threadId: string, effort: string): void {
    if (effort === "persistent") this.#persistentThreads.add(threadId);
    else this.#persistentThreads.delete(threadId);
  }

  #noteTurnActivity(threadId: string, retryCause: CauseCode | null = null): void {
    const now = Date.now();
    for (const clock of this.#turnClocks.values()) {
      if (!this.#isSubagentOf(threadId, clock.threadId)) continue;
      const retriesAgain = retryCause !== null && clock.retryCause !== null;
      clock.retryCause = retryCause;
      if (!retriesAgain) clock.lastActivityAt = now;
    }
  }

  #forgetTurnClock(turnKey: string): void {
    const clock = this.#turnClocks.get(turnKey);
    if (clock) {
      clock.wake?.interruptUnsafe();
      clock.stallProbe?.interruptUnsafe();
      const continuation = this.#continuations.get(clock.threadId);
      if (continuation?.turnId === clock.turnId) {
        if (continuation.moving) {
          Deferred.doneUnsafe(continuation.moving.interrupted, Effect.succeed(null));
          Deferred.doneUnsafe(continuation.moving.ready, Effect.void);
        }
        this.#continuations.delete(clock.threadId);
      }
    }
    this.#turnClocks.delete(turnKey);
    for (const [id, request] of this.#hostRequests) if (request.turnKey === turnKey) this.#hostRequests.delete(id);
    if (this.#turnClocks.size === 0 && this.#stallCheck) {
      clearInterval(this.#stallCheck.timer);
      this.#stallCheck = null;
    }
  }

  #startStallCheck(): void {
    if (this.#stallCheck) return;
    const timer = setInterval(() => Effect.runFork(this.checkStalls()), CODEX_STALL_CHECK_MS);
    timer.unref?.();
    this.#stallCheck = { timer, at: Date.now() };
  }

  readonly checkStalls = Effect.fn("CodexAppServer.checkStalls")(function* (
    this: CodexAppServerClient,
    now = Date.now(),
  ) {
    const check = this.#stallCheck;
    if (!check) return 0;
    const probes: Fiber.Fiber<void>[] = [];
    const asleep = now - check.at - CODEX_STALL_CHECK_MS;
    check.at = now;
    if (this.#outputDelayed()) for (const clock of this.#turnClocks.values()) clock.lastActivityAt = now;
    for (const [key, clock] of this.#turnClocks) {
      if (asleep > CODEX_STALL_CHECK_MS) clock.lastActivityAt = Math.min(now, clock.lastActivityAt + asleep);
      const silentFor = now - clock.lastActivityAt;
      const limit = clock.persistent
        ? CODEX_PERSISTENT_TURN_STALL_MS
        : clock.openItems.size > 0
          ? CODEX_TOOL_STALL_MS
          : clock.retryCause !== null
            ? CODEX_RETRY_STALL_MS
            : CODEX_TURN_STALL_MS;
      if (silentFor < limit || clock.stallProbe || !this.#canEndStalledTurn(key, clock)) continue;
      const active = clock.commands.groupFor(clock.openItems)?.active;
      if (!clock.responding && clock.retryCause === null && active) {
        const candidates = active.some((command) => command.nativeWait === "initial")
          ? null
          : new Map(active.map((command) => [command.itemId, command.sessionId]));
        clock.stallProbe = yield* Effect.forkChild(
          this.#checkQuietCommand(key, clock, clock.lastActivityAt, candidates, now),
        );
        probes.push(clock.stallProbe);
      } else this.#endStalledTurn(clock, silentFor);
    }
    yield* Fiber.awaitAll(probes);
    return probes.length;
  });

  #canEndStalledTurn(key: string, clock: TurnClock): boolean {
    return (
      this.#turnClocks.get(key) === clock &&
      !this.#subagentParents.has(clock.threadId) &&
      !this.#interruptedTurns.has(key) &&
      ![...this.#hostRequests.values()].some((request) => this.#isSubagentOf(request.threadId, clock.threadId))
    );
  }

  readonly #checkQuietCommand = Effect.fn("CodexAppServer.checkQuietCommand")(function* (
    this: CodexAppServerClient,
    key: string,
    clock: TurnClock,
    lastActivityAt: number,
    candidates: ReadonlyMap<string, string> | null,
    now: number,
  ) {
    const turnId = this.#continuations.get(clock.threadId)?.activeId ?? clock.turnId;
    const running = candidates
      ? (yield* this.#sessionTargets(clock.threadId, turnId, candidates, "stall")).length > 0
      : !!(yield* this.#liveCommandGroup(clock));
    delete clock.stallProbe;
    if (clock.lastActivityAt !== lastActivityAt || !this.#canEndStalledTurn(key, clock)) return;
    if (running) clock.lastActivityAt = now;
    else this.#endStalledTurn(clock, now - lastActivityAt);
  });

  #endStalledTurn(clock: TurnClock, silentFor: number): void {
    const { threadId, turnId } = clock;
    const connectionLost = clock.retryCause === "network";
    logger.warn("Ended a Codex turn that sent nothing past the stall limit.", {
      threadId,
      silentForMinutes: Math.floor(silentFor / 60_000),
      openItems: clock.openItems.size,
      retryCause: clock.retryCause,
    });
    const child = this.#process;
    Effect.runFork(this.request("turn/interrupt", { threadId, turnId }, decodeRecordResponse).pipe(Effect.ignore));
    if (!clock.announced)
      this.emit("notification", { method: "turn/started", params: { threadId, turn: { id: turnId } } });
    this.#handleMessage({
      method: "error",
      params: {
        threadId,
        turnId,
        message: sourceText(connectionLost ? "error.provider.serviceUnreachableTryAgain" : "error.agent.turnStalled", {
          provider: agentProviderName("codex"),
        }),
        causeCode: connectionLost ? "network" : "stalled",
        stoppedBy: "openbot",
      },
    });
    this.#abandonStoppedTurn(threadId, turnId, child, "failed");
  }

  #observeSubagents(method: string, params: unknown): void {
    if (!isRecord(params) || !isString(params.threadId)) return;
    const threadId = params.threadId;
    if (method === "turn/started") {
      const turnId = isRecord(params.turn) ? params.turn.id : undefined;
      if (!isString(turnId)) return;
      const parent = this.#subagentParents.get(threadId);
      const stop = parent === undefined ? undefined : this.#stoppedParents.get(parent);
      if (stop !== undefined) this.#stopSubagentTurn(threadId, turnId, stop);
      else if (!this.#interruptedTurns.has(JSON.stringify([threadId, turnId]))) this.#stoppedParents.delete(threadId);
      return;
    }
    if ((method !== "item/started" && method !== "item/completed") || !isRecord(params.item)) return;
    const item = params.item;
    const children =
      item.type === "collabAgentToolCall" &&
      SUBAGENT_OWNER_TOOLS.has(item.tool) &&
      Array.isArray(item.receiverThreadIds)
        ? item.receiverThreadIds.filter(isString)
        : item.type === "subAgentActivity" && isString(item.agentThreadId)
          ? [item.agentThreadId]
          : [];
    for (const child of children) {
      if (this.#subagentParents.get(child) === threadId || this.#isSubagentOf(threadId, child)) continue;
      this.#subagentParents.set(child, threadId);
      const stop = this.#stoppedParents.get(threadId);
      if (stop !== undefined) this.#stopSubagent(child, stop);
    }
  }

  #isSubagentOf(threadId: string, ancestor: string): boolean {
    for (
      let current: string | undefined = threadId;
      current !== undefined;
      current = this.#subagentParents.get(current)
    )
      if (current === ancestor) return true;
    return false;
  }

  #stopSubagentsOf(threadId: string, stop: SubagentStop): void {
    this.#stoppedParents.set(threadId, stop);
    for (const [child, parent] of this.#subagentParents) if (parent === threadId) this.#stopSubagent(child, stop);
  }

  #stopSubagent(threadId: string, stop: SubagentStop): void {
    const prefix = threadKeyPrefix(threadId);
    for (const key of this.#liveTurns) {
      const turnId = key.startsWith(prefix) ? JSON.parse(key)[1] : undefined;
      if (isString(turnId)) this.#stopSubagentTurn(threadId, turnId, stop);
    }
    this.#stopSubagentsOf(threadId, stop);
  }

  #stopSubagentTurn(threadId: string, turnId: string, stop: SubagentStop): void {
    const key = JSON.stringify([threadId, turnId]);
    if (this.#interruptedTurns.has(key)) return;
    this.#stoppedSubagentTurns.set(key, { threadId, stop });
    if (stop.stopsCommands) {
      this.#commandStops.add(key);
      const commands = this.#turnCommands.get(key);
      if (commands) this.#endLateCommands(threadId, new Map(commands));
    }
    Effect.runFork(this.request("turn/interrupt", { threadId, turnId }, decodeRecordResponse).pipe(Effect.ignore));
  }

  #forgetTurns(): void {
    this.#autoCompactLimits.clear();
    for (const watch of this.#stopWatches.values()) clearTimeout(watch.timer);
    this.#stopWatches.clear();
    this.#openTurns.clear();
    this.#liveTurns.clear();
    this.#unsandboxedTurns.clear();
    this.#sandboxWarnings.clear();
    this.#sandboxFolders.clear();
    this.#linuxSandboxTurns.clear();
    this.#linuxSandboxCommands.clear();
    this.#abandonedTurns.clear();
    this.#subagentParents.clear();
    this.#stoppedParents.clear();
    this.#turnCommands.clear();
    this.#commandStops.clear();
    this.#stoppedSubagentTurns.clear();
    for (const key of [...this.#turnClocks.keys()]) this.#forgetTurnClock(key);
    for (const continuation of this.#continuations.values()) {
      if (!continuation.moving) continue;
      Deferred.doneUnsafe(continuation.moving.interrupted, Effect.succeed(null));
      Deferred.doneUnsafe(continuation.moving.ready, Effect.void);
    }
    this.#continuations.clear();
    this.#lastEndedTurns.clear();
    this.#silentThreads.clear();
    this.#persistentThreads.clear();
    this.#threadEfforts.clear();
    this.#turnModels.clear();
    this.#hostRequests.clear();
    this.#steers.clear();
    this.#unansweredSteers.clear();
    this.#userInputs.clear();
    this.#hostNotes.clear();
    this.#failedMcpServers.clear();
    this.#mcpReloadRetries.clear();
    this.#closedMcpServers.clear();
    this.#primedMcpThreads.clear();
    this.#handedMcpServers.clear();
    this.#mcpStartups.clear();
    this.#mcpServersLeftDown.clear();
    this.#signalMcpStartupChange();
    if (this.#mcpReload) {
      const reload = this.#mcpReload;
      this.#mcpReload = null;
      Deferred.doneUnsafe(reload, Effect.void);
    }
    for (const threadId of [...this.#threadClosings.keys()]) this.#threadClosed(threadId);
    if (this.#stallCheck) clearInterval(this.#stallCheck.timer);
    this.#stallCheck = null;
  }

  #cancelToolRequests(threadId?: string, turnId?: string): void {
    if (threadId === undefined) this.#interruptedTurns.clear();
    for (const [id, request] of this.#toolRequests) {
      if (threadId !== undefined && (request.threadId !== threadId || request.turnId !== turnId)) continue;
      this.#toolRequests.delete(id);
      request.controller.abort();
    }
  }

  #outputDelayed(): boolean {
    return this.#launchProcess?.outputDelayed?.() === true;
  }

  #checkAnswering(child: StreamedProcess | null, timeoutMs: number): void {
    if (this.#probing || !child || this.#process !== child || timeoutMs < this.#requestTimeoutMs) return;
    if (this.#outputDelayed()) return;
    this.#probing = true;
    Effect.runFork(
      this.request("config/read", { includeLayers: false }, decodeRecordResponse).pipe(
        Effect.catch((failure) =>
          Effect.sync(() => {
            if (this.#process !== child || !(failure.cause instanceof RequestTimeoutError)) return;
            if (this.#outputDelayed()) return;
            this.#fail(new Error(sourceText("error.provider.codexUnresponsive")), child);
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            this.#probing = false;
          }),
        ),
      ),
    );
  }

  #fail(error: Error, child: StreamedProcess): void {
    if (this.#process !== child) return;
    const lostSteers = this.#stopping ? [] : this.#steersLostAtExit();
    this.#cancelToolRequests();
    this.#process = null;
    this.#resendOpenTurns();
    this.#forgetTurns();

    for (const pending of this.#pending.values()) {
      pending.reject(error);
    }
    this.#pending.clear();

    const relays = this.#takeAllMcpRelays();
    this.#ending = Effect.runFork(
      Effect.all([endCodexProcess(child), this.#closeRelayEntries(relays)], {
        concurrency: "unbounded",
        discard: true,
      }),
    );
    if (this.#stopping) return;
    for (const steer of lostSteers) this.#reportUnreadSteer(steer);
    this.emit("exit", error);
  }
}

interface HistoryTurn {
  id: string;
  rootTurnId?: string;
  status?: string;
  startedAt?: number;
  hasItems?: boolean;
}

interface HistoryTurnPage {
  data: HistoryTurn[];
  nextCursor: string | null;
}

interface HistoryItemPage {
  data: Array<{ turnId: string; item: ThreadItem }>;
  nextCursor: string | null;
}

function startCodexProcess(
  target: SpawnTarget,
  env: NodeJS.ProcessEnv,
  launchProcess: ProcessLaunch | undefined,
): StreamedProcess {
  if (launchProcess) {
    const child = launchProcess({
      command: target.command,
      args: target.args,
      env,
      windowsVerbatimArguments: target.windowsVerbatimArguments,
    });
    child.once("spawn", () => registerProviderProcess(child, "codex"));
    return child;
  }
  const launch = withParentDeathSignal(target.command, target.args, { env });
  const child = spawn(launch.command, launch.args, {
    stdio: ["pipe", "pipe", "pipe"],
    env,
    windowsVerbatimArguments: target.windowsVerbatimArguments,
    windowsHide: true,
    detached: PROVIDER_PROCESS_GROUP,
  });
  registerProviderProcess(child, "codex");
  endProcessGroupOnExit(child);
  return child;
}

function endCodexProcess(child: StreamedProcess): Effect.Effect<void> {
  return Effect.suspend(() => (stopUnspawned(child) ? Effect.void : endProcessTree(child).pipe(Effect.orDie)));
}

export function codexEnvironment(extraEnv: Readonly<Record<string, string>> | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extraEnv };
  for (const key of Object.keys(env)) if (key.toUpperCase() === CODEX_APP_SANDBOX_ENV) delete env[key];
  return env;
}

const linuxSandboxFailure = Effect.fn("CodexAppServer.linuxSandboxFailure")(function* (
  executable: string,
  env: NodeJS.ProcessEnv,
  cwd: string,
) {
  const target = cliSpawnTarget(executable, ["sandbox", "--", "/bin/true"]);
  const output = yield* Effect.callback<string | undefined>((resume) => {
    let child: ChildProcess;
    try {
      child = spawn(target.command, target.args, { stdio: ["ignore", "ignore", "pipe"], env, cwd, windowsHide: true });
    } catch {
      resume(Effect.succeed(undefined));
      return;
    }
    registerProviderProcess(child, "codex");
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < LINUX_SANDBOX_PROBE_OUTPUT_LIMIT) stderr += chunk.toString("utf8");
    });
    child.once("error", () => resume(Effect.succeed(undefined)));
    child.once("close", () => resume(Effect.succeed(stderr)));
    return Effect.sync(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    });
  }).pipe(Effect.timeoutOrElse({ duration: LINUX_SANDBOX_PROBE_TIMEOUT_MS, orElse: () => Effect.succeed(undefined) }));
  if (output === undefined) return undefined;
  const failure = output.split("\n").find((line) => LINUX_SANDBOX_FAILURE.test(line)) ?? null;
  if (failure !== null) logger.warn("The Codex sandbox cannot start on this computer.", { detail: failure.trim() });
  return failure;
});

interface CodexSignIn {
  type: string | null;
  planType: string | null;
}

function readSignIn(account: DynamicRecord | null): CodexSignIn | null {
  return account ? { type: getString(account, "type"), planType: getString(account, "planType") } : null;
}

function applyLoadedMcpRelays(params: DynamicRecord, loaded: Readonly<Record<string, DynamicRecord>>): DynamicRecord {
  const config = getRecord(params, "config");
  const servers = getRecord(config, "mcp_servers");
  if (!config || !servers) return params;
  const updates = new Map<string, DynamicRecord>();
  for (const [name, entry] of Object.entries(loaded)) {
    const existing = getRecord(servers, name);
    if (!existing || existing.enabled === false) continue;
    updates.set(name, entry);
  }
  if (updates.size === 0) return params;
  return { ...params, config: { ...config, mcp_servers: { ...servers, ...Object.fromEntries(updates) } } };
}

function parseCodexMcpRelaySpec(value: unknown): CodexMcpRelaySpec | null {
  if (!isRecord(value) || !isString(value.url) || !isRecord(value.headers)) return null;
  const headers = Object.fromEntries(
    Object.entries(value.headers).filter((entry): entry is [string, string] => isString(entry[1])),
  );
  return { url: value.url, headers };
}

function withoutTurnContextParams(params: unknown): DynamicRecord {
  if (!isRecord(params)) return {};
  const {
    memoryContext: _memories,
    memoryApp: _memoryApp,
    sectionTeammates: _section,
    savedLogins: _logins,
    instructionsFile: _instructionsFile,
    instructionsFileInSession: _instructionsFileInSession,
    agentContext: _agentContext,
    agentContextInSession: _agentContextInSession,
    turnStyleReminder: _style,
    openBotMcpRelays: _mcpRelays,
    ...rest
  } = params;
  return rest;
}

function withProviderModel(params: DynamicRecord): DynamicRecord {
  return isString(params.model) ? { ...params, model: listedModelValue(params.model) } : params;
}

function withListedModelIds(response: DynamicRecord, hearingModels: Set<string>): DynamicRecord {
  if (!Array.isArray(response.data)) return response;
  return {
    ...response,
    data: response.data.map((item) => (isRecord(item) ? withListedModelId(item, hearingModels) : item)),
  };
}

function hearsAudio(item: DynamicRecord): boolean {
  return Array.isArray(item.inputModalities) && item.inputModalities.includes("audio");
}

function isVoiceMention(item: unknown): item is { type: "mention"; name: unknown; path: string } {
  return isRecord(item) && item.type === "mention" && item.voice === true && isString(item.path);
}

function withListedModelId(item: DynamicRecord, hearingModels: Set<string>): DynamicRecord {
  const model = isString(item.model) ? item.model.trim() : "";
  const listed = model && encodedAfterProvider(model);
  const named = isString(item.displayName) && item.displayName.trim() !== "";
  const hearing = listed !== "" && hearsAudio(item);
  if (hearing) hearingModels.add(listed);
  else if (listed) hearingModels.delete(listed);
  return {
    ...item,
    ...(hearing ? { hearsAudio: true } : {}),
    ...(listed === model ? {} : { model: listed, ...(named ? {} : { displayName: model }) }),
    ...(isString(item.upgrade) && item.upgrade ? { upgrade: encodedAfterProvider(item.upgrade) } : {}),
  };
}

function decodeTurnHistoryPage(value: unknown): HistoryTurnPage {
  const record = decodeRecordResponse(value);
  if (!Array.isArray(record.data)) throw new Error("Invalid Codex turn history page.");
  return {
    data: record.data.map(decodeHistoryTurn),
    nextCursor: nullableString(record.nextCursor, "turn history cursor"),
  };
}

function decodeHistoryTurn(value: unknown): HistoryTurn {
  if (!isRecord(value) || !isString(value.id)) throw new Error("Invalid Codex history turn.");
  const status = value.status;
  const startedAt = value.startedAt;
  return {
    id: value.id,
    ...(isString(value.rootTurnId) && value.rootTurnId !== value.id ? { rootTurnId: value.rootTurnId } : {}),
    ...(isString(status) ? { status } : {}),
    ...(typeof startedAt === "number" && Number.isFinite(startedAt) ? { startedAt } : {}),
    ...(Array.isArray(value.items) && value.items.length > 0 ? { hasItems: true } : {}),
  };
}

function decodeItemHistoryPage(value: unknown): HistoryItemPage {
  const record = decodeRecordResponse(value);
  if (!Array.isArray(record.data)) throw new Error("Invalid Codex item history page.");
  return {
    data: record.data.map(decodeHistoryItemEntry),
    nextCursor: nullableString(record.nextCursor, "item history cursor"),
  };
}

function decodeHistoryItemEntry(value: unknown): { turnId: string; item: ThreadItem } {
  if (!isRecord(value) || !isString(value.turnId) || !isRecord(value.item) || !isString(value.item.type)) {
    throw new Error("Invalid Codex history item.");
  }
  const item: ThreadItem = { ...value.item, type: value.item.type };
  if (item.type === "userMessage" && Array.isArray(item.content)) {
    const last = item.content.length - 1;
    item.content = item.content.filter(
      (part, index) =>
        index === last || !(part.type === "text" && isString(part.text) && isTurnContextBlock(part.text)),
    );
  }
  return { turnId: value.turnId, item };
}

function nullableString(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (!isString(value)) throw new Error(`Invalid ${label}.`);
  return value;
}

function toHistoryFragment(
  turn: HistoryTurn,
  items: ThreadItem[],
  complete: boolean,
  itemOffset?: number,
): ProviderHistoryFragment {
  return {
    turnId: turn.id,
    ...(turn.rootTurnId ? { rootTurnId: turn.rootTurnId, liveTurnId: turn.rootTurnId } : {}),
    ...(turn.status === undefined ? {} : { status: turn.status }),
    ...(turn.startedAt === undefined ? {} : { startedAt: turn.startedAt }),
    ...(itemOffset === undefined ? {} : { itemOffset }),
    items,
    complete,
  };
}

function freshCursor(
  nextCursor: string | null,
  seenCursors: Set<string>,
  kind: "turn" | "item",
): string | ProviderClientOperationError {
  if (nextCursor === null || seenCursors.has(nextCursor)) {
    return new ProviderClientOperationError({ cause: new Error(`Codex returned a repeated ${kind} history cursor.`) });
  }
  seenCursors.add(nextCursor);
  return nextCursor;
}

function redactDiagnostic(message: string): string {
  return message
    .replace(/(?:sk|sess|Bearer|token)[-_a-zA-Z0-9.=]{8,}/gi, "[redacted]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]");
}
