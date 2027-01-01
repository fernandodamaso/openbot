import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { agentProviderName } from "@openbot/contracts/agent-providers";
import { isVersion } from "@openbot/contracts/cli-version";
import type {
  AccountUsage,
  AccountUsageWindow,
  AgentEvent,
  AgentModelId,
  AgentModelOption,
  AgentProviderState,
  AgentProviderStatus,
  AgentReasoningEffort,
  AgentStatus,
  AgentSummary,
  CapabilityState,
  CustomAgentUsage,
  CustomProviderHarness,
  CustomProviderRestart,
  McpServerConfig,
  ProviderAccountCodeLoginStatus,
  ProviderAccountPool,
  ProviderAccountPoolStrategy,
  ProviderCodeLoginStart,
  ProviderUsageResetOutcome,
  ProviderUsageResets,
} from "@openbot/contracts/ipc";
import {
  AGENT_PROVIDERS,
  accountUsageCoversModel,
  accountUsageHasReading,
  agentProviderDescriptor,
  COMPUTER_USE_MCP_SERVER_ID,
  CUSTOM_AGENT_DEFAULT_MODEL,
  CUSTOM_AGENT_LIMITS,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  GITHUB_CONNECTOR_MCP_SERVER_ID,
  isAgentProvider,
  isCustomProviderHarness,
  isKeyOnlyProvider,
  isProviderEnvironmentProvider,
  MAX_ENDPOINT_WAIT_AGENTS,
  showsAccountUsage,
  usageGroupForModel,
  usageQuotaForModel,
  workspaceAccessEnforced,
} from "@openbot/contracts/ipc";
import { matchingSourceKeys, sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, redactText } from "@openbot/logging";
import { classifyFailure } from "@openbot/telemetry";
import { classifyUserError } from "@openbot/user-errors";
import { Cause, Deferred, Effect, Exit, Fiber, Option, Result, Schema, Scope, Semaphore } from "effect";
import { PARTIAL_LIST_RECHECK_MS } from "./../acp-flavor";
import { geminiAccountWithoutModels, geminiRefusedAccount } from "../acp-flavor-antigravity";
import { isOpenCodeInternalFailure, isOpenCodeStarting, OPENCODE_INTERNAL_FAILURE } from "./../acp-flavor-opencode";
import { devinSignInPageRelayed, googleSignInByOpenBot, startAcpAuthentication } from "./../acp-sign-in";
import {
  type AgentClient,
  AgentProcessExitError,
  type AgentProvider,
  knownProcessExitText,
  type QuietBackgroundRelease,
} from "./../agent-client";
import { readDeepSeekUsage, readOpenRouterUsage } from "../api-key-usage";
import { CodexAppServerClient } from "./../app-server-client";
import { CLAUDE_MODELS_LISTED } from "./../claude-client";
import {
  type AgentCliInfo,
  type BundledProviderExecutables,
  CodexCliError,
  chooseInstalledFirst,
  cliPathEnvironment,
  cliSpawnTarget,
  configuredCliPath,
  forgetLoginPath,
  forgetWindowsLookups,
  isCompleteCodex,
  isWindowsBlockedCopy,
  loginShellUnread,
  markCodexWithoutToolHost,
  noteManagedStartFailure,
  recoverLoginPath,
  refreshCodexProxyExceptions,
  setCodexWithoutToolHost,
} from "./../cli";
import { forgetCursorUsageCache, readCursorUsage } from "./../cursor-usage";
import { CUSTOM_AGENT_MODELS_LISTED } from "./../custom-acp-agents-client";
import { DISK_RESTORE_WAIT_MS, diskRestoring, providerCheckTimeoutMs } from "../disk-restore";
import { causeHelpers } from "../effect-boundary";
import { isPythonKimiCli, type SignInRegion } from "../kimi-region";
import { KimiSignInRenewal } from "../kimi-sign-in-renewal";
import { readKimiUsage } from "../kimi-usage";
import { McpHandoffLog } from "./../mcp-handoff-log";
import {
  devinMcpServerName,
  grokMcpServerName,
  type McpServerDrop,
  type McpSessionChat,
  providerMcpServerName,
} from "./../mcp-provider-shapes";
import { customProvidersOn, openCodeSignInMessage } from "./../opencode-config";
import { readOpenCodeGoUsage } from "./../opencode-usage";
import type { ProcessConfinement } from "../process-confinement";
import type { RunningProcess } from "../process-launch";
import { ProcessLimitStartError, processLimitStart, processLimitStartOf } from "../process-limit-start";
import {
  type AccountLoginCompletedResult,
  type AccountRateLimitsReadResult,
  type AccountReadResult,
  CLAUDE_API_KEY_ACCOUNT_TYPE,
  CODEX_MODEL_PROVIDER_ACCOUNT_TYPE,
  CREDENTIAL_REFUSAL_KINDS,
  type CredentialRefusal,
  decodeAccountRateLimitsReadResult,
  decodeAccountRateLimitsUpdated,
  decodeAccountReadResult,
  decodeCodexAccountReadResult,
  decodeRateLimitResetCreditConsumeResult,
  decodeRecordResponse,
  getRecord,
  getString,
} from "./../protocol";
import { ProviderSignInError, ProviderUnreachableError, ProviderWithoutModelsError } from "../provider-client-effects";
import {
  agentEnvironmentFor,
  antigravityTemp,
  BUILT_IN_PROVIDER_DRIVERS,
  confinedProcessContext,
  isKeyAccountSupport,
  KIMI_ENV,
  type ProviderClientContext,
  requireProviderDriver,
  runnerClientContext,
  savedCustomAgents,
} from "./../provider-drivers";
import { ProviderTempDiskSpaceError } from "../provider-temp";
import { startProviderTerminalLogin } from "../provider-terminal-login";
import { recordRestartActivity } from "../restart-activity";
import type { RunnerLaunch } from "../runners/runner-service";
import { shortenDiagnostic } from "./../stderr-diagnostics";
import { reportsWindowsFileBlock } from "./../windows-file-block";
import { stopProcessTree } from "../windows-process-tree";
import {
  ACCOUNT_USAGE_READ_TIMEOUT_MS,
  asksForAccountVerification,
  foundExpiredSignIn,
  normalizeAccountUsage,
  readFailedUsageLimit,
  type UsageReadFailure,
  usageReadFailure,
  usageReadRefused,
  usageWindowHasReset,
  usageWindowResetSince,
} from "./account-usage";
import { captureBrowser, signInPageByOpenBot } from "./browser-capture";
import {
  CliCodeLoginFailed,
  type CliCodePrompt,
  deviceCodePrompt,
  PROMPT_TIMEOUT_MS,
  startCliCodeLogin,
} from "./cli-code-login";
import { CliLoginFailed, CliLoginFlow, type CliLoginProcess, toCliLoginFailed } from "./cli-login-flow";
import {
  CodexLoginFlow,
  codexServiceUnreachableError,
  codexWorkspaceMissing,
  isCodexServiceUnreachable,
  toCodexLoginFailed,
} from "./codex-login";
import { readCodexRoutesToOpenai } from "./codex-model-source";
import type { ConversationRuntime } from "./conversation-runtime";
import type { FailureContext } from "./failure-signal";
import { ModelCatalog, type ModelRefreshScope } from "./model-catalog";
import { startMuseDeviceLogin } from "./muse-login";
import { CHATGPT_FREE_PLAN, type PoolCandidate } from "./provider-account-pool";
import type { ProviderAccountStore, StoredProviderAccount } from "./provider-account-store";
import { defaultUsageModel, ownAccountNotice, ProviderAccountFailed, ProviderAccounts } from "./provider-accounts";
import {
  type CodexMcpFailureKind,
  codexMcpFailureKind,
  codexMcpFailureText,
  createAcpRequestEchoReader,
  isAcpHandlerDiagnostic,
  isGlogBelowErrorDiagnostic,
  isIgnoredConfigDiagnostic,
  isMcpSessionClosingDiagnostic,
  isMcpSignInDiagnostic,
  isMcpStartFailureDiagnostic,
  isMcpSubsystemDiagnostic,
  isNodeProcessWarningDiagnostic,
  isPiWarningDiagnostic,
  isRustLogBelowErrorDiagnostic,
  isStructuredLogBelowErrorDiagnostic,
  isTelemetryExportDiagnostic,
  isToolCallDiagnostic,
  isUsageLimitDiagnostic,
  isUsageReadDiagnostic,
  LOG_TIMESTAMP_PREFIX,
  MCP_PROVIDER_FAILURE_TEXT,
  mcpProviderFailureKind,
} from "./provider-diagnostics";
import { withKnownModels } from "./provider-models";
import { PROVIDER_FOLDER_KEYS, PROVIDER_MISSING_KEYS } from "./provider-refusal";
import type { SessionHistoryEnvironment } from "./provider-session-history";
import { ProviderSignOutBusy } from "./provider-sign-out-busy";
import {
  isProviderTimeout,
  orNewSavedSignIn,
  providerFailureStatus,
  setProviderStatus,
  updateProviderStatus,
  waitForSignInProcess,
  watchSavedSignIn,
} from "./provider-status";
import { hasZeroRealtimeLimit } from "./realtime-limit";
import { runAccountKey, runAccountOf } from "./usage-limit-gate";
import { PacedUsageReads, USAGE_READ_INTERVAL_MS, UsageReadGate } from "./usage-read-gate";
import { checkAgentFolders, workspaceExcludedFolders, workspaceWritableRoots } from "./workspace-sandbox";

const SAME_START_LIST_MS = 60_000;
const EMPTY_SHARED_MODELS: ReadonlyMap<string, Readonly<AgentModelOption>> = new Map();

const logger = createOpenBotLogger("provider-runtime");
const stderrLogger = createOpenBotLogger("provider-stderr");

const SIGN_OUT_BUSY_NAMED_AGENTS = 5;
const START_ACCOUNT_READ_TIMEOUT_MS = 5_000;
const CODEX_START_ACCOUNT_READ_TIMEOUT_MS = 20_000;
const CUSTOM_AGENT_USAGE_REUSE_MS = 60_000;
const CUSTOM_AGENT_USAGE_WAKE_MS = 60 * 60_000;
const HOST_USAGE_READ_WAIT_MS = 1_000;
const USAGE_RESET_PROVIDERS: ReadonlySet<AgentProvider> = new Set(["codex"]);

const accountReadDecoder = (provider: AgentProvider) =>
  provider === "codex" ? decodeCodexAccountReadResult : decodeAccountReadResult;
const LONG_START_TIMEOUT_MS = 180_000;
const CUSTOM_AGENTS_FIRST_LIST_MS = 5_000;
const PROVIDER_IDLE_RELEASE_MS = 10 * 60_000;
const SLOW_WAKE_IDLE_RELEASE_MS = 30 * 60_000;
const SLOW_WAKE_PROVIDERS: ReadonlySet<AgentProvider> = new Set(["codex", "devin"]);
const PROVIDER_UNASSIGNED_RELEASE_MS = 60_000;
const PROVIDER_IDLE_CHECK_MS = 60_000;
const MAX_IDLE_CONFINED_PROCESSES = 3;
const MIN_CONFINED_IDLE_EVICTION_MS = 60_000;

export interface ProviderIdleRelease {
  afterMs: number;
  checkMs: number;
  unassignedAfterMs?: number;
}

function assignedProviderIdleReleaseMs(provider: AgentProvider, idleRelease: ProviderIdleRelease | null): number {
  if (idleRelease) return idleRelease.afterMs;
  return SLOW_WAKE_PROVIDERS.has(provider) ? SLOW_WAKE_IDLE_RELEASE_MS : PROVIDER_IDLE_RELEASE_MS;
}

interface WakeCli {
  cli: AgentCliInfo;
  fileVersion: string;
  bundledExecutable: string | null | undefined;
  installedChosen: boolean;
  preferInstalled: boolean;
}
interface ProgramVersion {
  readonly cli: AgentCliInfo;
  readonly fileVersion: string;
}

const LAUNCH_START_CONCURRENCY = 2;
const RECHECKED_STATES: ReadonlySet<AgentProviderState> = new Set(["not-installed", "outdated", "checking"]);
const AGENT_RECHECK_WAIT_MS = 20_000;
const FAILED_PROGRAM_READ_GAP_MS = 30_000;
const FAILED_SIGN_IN_READ_GAP_MS = 30_000;
const AGENT_RECHECK_FRESH_LOOKUP_GAP_MS = 15_000;
const NAMED_PAUSED_START_GAP_MS = 30_000;
const UNNAMED_PAUSED_START_GAP_MS = 5 * 60_000;
const AGENT_START_TIMEOUT_MS = 60_000;

class AgentStartEnded extends Schema.TaggedError<AgentStartEnded>()("AgentStartEnded", {}) {}

function unlessEnded<A, E, R>(
  end: Deferred.Deferred<void> | undefined,
  step: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ProviderOperationFailed, R> {
  if (!end) return step;
  return Effect.gen(function* () {
    const running = yield* step.pipe(Effect.forkDetach({ startImmediately: true }));
    return yield* Effect.raceFirst(
      Effect.interruptible(Fiber.join(running)),
      Effect.interruptible(Deferred.await(end)).pipe(
        Effect.andThen(Effect.fail(new ProviderOperationFailed({ cause: new AgentStartEnded() }))),
      ),
    ).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          if (Deferred.isDoneUnsafe(end)) running.interruptUnsafe();
        }),
      ),
    );
  });
}

interface MissingRecheckRequest {
  providers?: readonly AgentProvider[] | undefined;
  forAgent?: boolean;
}

const SIGN_IN_FILE_POLL_MS = 2_000;
const SIGN_IN_RECHECK_DELAYS_MS: readonly number[] = [5_000, 10_000, 20_000];
const LONG_SIGN_IN_RECHECK_DELAYS_MS: readonly number[] = [...SIGN_IN_RECHECK_DELAYS_MS, 60_000, 120_000, 300_000];

function releasedUsageKey(provider: AgentProvider, model: string): string {
  return `${provider}\u0000${model}`;
}

function currentSignInFiles(provider: AgentProvider, known: readonly string[]): readonly string[] {
  const paths = requireProviderDriver(provider).signInFiles?.() ?? known;
  return paths.length === known.length && paths.every((path, index) => path === known[index]) ? known : paths;
}

function filesVersion(paths: readonly string[]): string {
  return paths
    .map((path) => {
      try {
        const stats = statSync(path, { throwIfNoEntry: false });
        return stats ? statsVersion(stats) : "missing";
      } catch {
        return "unreadable";
      }
    })
    .join("|");
}

interface WatchedModelFiles {
  readonly paths: readonly string[];
  readonly signIns: () => string;
  seen: string;
  readWhileRunning?: string | undefined;
  pending?: string;
}

function statsVersion(stats: { ino: number; size: number; mtimeMs: number }): string {
  return `${stats.ino}:${stats.size}:${stats.mtimeMs}`;
}

function missingEntry(cause: unknown): boolean {
  const code = cause instanceof Error && "code" in cause ? cause.code : null;
  return code === "ENOENT" || code === "ENOTDIR";
}

const readFilesVersion = (paths: readonly string[]) =>
  Effect.forEach(paths, (path) =>
    Effect.tryPromise({ try: () => stat(path), catch: (cause) => cause }).pipe(
      Effect.map(statsVersion),
      Effect.catch((cause) => Effect.succeed(missingEntry(cause) ? "missing" : "unreadable")),
    ),
  ).pipe(Effect.map((versions) => versions.join("|")));

const readModelFilesVersion = (files: WatchedModelFiles) =>
  readFilesVersion(files.paths).pipe(Effect.map((version) => `${version}|${files.signIns()}`));

function fromAnotherDevice(provider: AgentProvider, atHost: boolean): boolean {
  return !(atHost && provider === "antigravity" && process.platform === "win32");
}
const START_FAILURE_LIMIT = 3;
const QUICK_START_RETRIES = 3;
const UNREACHABLE_RETRY_MS = 5 * 60_000;
const STABLE_RUN_MS = 2 * 60_000;
const REPORTED_MCP_FAILURES_LIMIT = 500;

function mcpFailureReportKey(
  provider: AgentProvider,
  server: string,
  kind: string,
  conversation: string | null,
): string {
  return [provider, server, kind, ...(conversation ? [conversation] : [])].join("\u0000");
}

function sameMajorVersion(copy: string, installed: string): boolean {
  return isVersion(copy) && isVersion(installed) && copy.split(".")[0] === installed.split(".")[0];
}

function cliNotFound(provider: AgentProvider, error: unknown): boolean {
  return provider !== "acp" && error instanceof CodexCliError && (error.code === "missing" || error.code === "invalid");
}

function userMustFixStart(reason: string | null | undefined): reason is string {
  return (
    reason === sourceText("error.provider.realtimeLimitZero") ||
    reason === sourceText("error.provider.cpuUnsupported") ||
    reason === sourceText("error.provider.largeMemoryPages") ||
    reason === sourceText("error.provider.ipv6Missing") ||
    reason === sourceText("error.provider.geminiSettingsUnreadable") ||
    reason === sourceText("error.provider.geminiAccountSettingsUnreadable") ||
    reason === sourceText("error.provider.grokDefaultModelNotAllowed")
  );
}

function keepsStartReason(reason: string | null | undefined): reason is string {
  return (
    reason === sourceText("error.provider.opencodeLocalServiceBlocked") ||
    reason === sourceText("error.provider.hermesBackgroundTaskOff") ||
    reason === sourceText("error.provider.hermesBackgroundServiceUnavailable") ||
    reason === sourceText("error.provider.kimiNeedsGit") ||
    geminiRefusedAccount(reason)
  );
}
function codexServiceUnreachableFailure(failure: ProviderOperationFailed): ProviderOperationFailed {
  logger.warn("A provider could not read its account.", {
    provider: "codex",
    message: failure.cause instanceof Error ? failure.cause.message : null,
  });
  return new ProviderOperationFailed({ cause: codexServiceUnreachableError(failure.cause) });
}

function withLowMemoryStop(error: Error, text: string): Error {
  return error instanceof AgentProcessExitError
    ? new AgentProcessExitError(text, null, { cause: error })
    : new Error(text, { cause: error });
}

function signInForMissingCodexWorkspace(failure: ProviderOperationFailed): ProviderOperationFailed {
  const signIn = codexWorkspaceMissing(failure.cause);
  return signIn ? new ProviderOperationFailed({ cause: signIn }) : failure;
}
const PROVIDER_RESTART_POLL_MS = 1_000;
const REPLACED_CLIENT_STOP_WARN_MS = 30_000;
export const PROVIDER_BACKGROUND_WORK_WAIT_MS = 4 * 60 * 60_000;
const FAILED_MODEL_LIST_RETRY_DELAYS_MS = [2_000, 15_000];
const MODEL_LIST_REREAD_MS = PROVIDER_IDLE_RELEASE_MS;
const KILLED = /\bsignal SIGKILL\b/u;
const LOGGED_DIAGNOSTIC = /error|failed|warning/i;
const SPAWN_ENVIRONMENT_PROVIDERS: readonly AgentProvider[] = [
  "grok",
  "opencode",
  "antigravity",
  "cursor",
  "cline",
  "kimi",
  "devin",
  "copilot",
  "mistral",
  "hermes",
  "acp",
];

function logProviderStateChanges(
  previous: readonly AgentProviderStatus[],
  next: readonly AgentProviderStatus[],
  redactMcp: (text: string) => string,
): void {
  for (const row of next) {
    const before = previous.find((candidate) => candidate.id === row.id);
    if (before?.state === row.state && before?.connectionState === row.connectionState) continue;
    logger.info("A provider changed state.", {
      provider: row.id,
      from: before?.state ?? null,
      to: row.state,
      connectionState: row.connectionState ?? null,
      version: row.version,
      message: row.message === null ? null : shortenDiagnostic(redactMcp(row.message)),
    });
  }
}

function pushedUsageLimit(provider: AgentProvider, params: unknown): AccountUsage["limits"][number] | null {
  let rateLimits: ReturnType<typeof decodeAccountRateLimitsUpdated>;
  try {
    rateLimits = decodeAccountRateLimitsUpdated(params);
  } catch {
    return null;
  }
  if ((rateLimits.limitId ?? provider) !== provider) return null;
  const { credits, ...windows } = rateLimits;
  const limit = normalizeAccountUsage({
    rateLimits: credits ? rateLimits : windows,
    rateLimitsByLimitId: null,
  }).limits[0];
  return limit && (limit.primary || limit.secondary) ? limit : null;
}

export type AgentClientFactory = (
  provider: AgentProvider,
  cli: AgentCliInfo,
  confinement?: ProcessConfinement,
  accountEnvironment?: Readonly<Record<string, string>>,
) => AgentClient;

interface OwnProcess {
  readonly runnerId?: string;
  readonly confinement?: ProcessConfinement;
  readonly account?: StoredProviderAccount;
  readonly withholdsGitHub?: true;
}

type SharedProcessChange = "settings" | "sign-in" | "process";

interface OwnProcessKeys {
  readonly process: string;
  readonly settings: string;
}

interface AccountHistoryRead {
  readonly provider: AgentProvider;
  readonly stop: Deferred.Deferred<void>;
  readonly ended: Deferred.Deferred<void>;
}

interface ConfinedClient {
  readonly agentId: string;
  readonly client: AgentClient;
  readonly keys: OwnProcessKeys;
  readonly executable: string;
  readonly accountId: string | null;
  lastUsed: number;
}

interface CredentialSettings {
  readonly key: string | null;
  readonly variables: string;
}

interface RefusedCredential extends CredentialRefusal {
  readonly settings: CredentialSettings;
  readonly account: AccountReadResult["account"] | undefined;
}

const PLAN_ACCOUNT_TYPES = { claude: "claude", codex: "chatgpt" } as const;

function ownProcessKey(agent: AgentSummary): string {
  return `${agent.id}\u0000${runAccountKey(runAccountOf(agent))}`;
}

function isProcessOfAgent(key: string, agentId: string): boolean {
  return key.startsWith(`${agentId}\u0000`);
}

export interface ProviderHooks {
  bindClient(client: AgentClient): void;
  onProvidersReady(): Effect.Effect<void, ProviderOperationFailed>;
  onProviderLost(client: AgentClient, lowMemoryStop: string | null): void;
  onProviderNotBack?(provider: AgentProvider): void;
  onClientStopped(client: AgentClient): Effect.Effect<void>;
  isStopping(): boolean;
  isProviderBusy(provider: AgentProvider): boolean;
  isProviderBusyApartFrom?(provider: AgentProvider, agentId: string): boolean;
  busyAgentNames?(provider: AgentProvider): string[];
  isAgentBusy(agentId: string): boolean;
  isAgentClientBusy?(agentId: string, client: AgentClient): boolean;
  isAgentStarting?(agentId: string, provider: AgentProvider): boolean;
  withholdsGitHub?(agentId: string): boolean;
  isProviderAssigned(provider: AgentProvider): boolean;
  isProviderAssignedToListedAgent?(provider: AgentProvider): boolean;
  isProviderReservedByAgent?(provider: AgentProvider): boolean;
  afterIdleCheck?(): Effect.Effect<void>;
  onAgentClientLost(
    agentId: string,
    client: AgentClient,
    lowMemoryStop: string | null,
    ranOn: (agent: AgentSummary) => boolean,
  ): Effect.Effect<void>;
  lowMemoryStopText?(provider: AgentProvider, exit: Error): string | null;
  sharedRoot(): string;
  onProviderResumed(provider: AgentProvider): void;
  onProviderHeld?(provider: AgentProvider): void;
  onSignInRecheckEnded?(): void;
  releasePersonWaits?(provider: AgentProvider): void;
  endDroppedTurns?(provider: AgentProvider): Effect.Effect<void>;
  onProviderActivated(provider: AgentProvider, configRevision: number): Effect.Effect<void, ProviderOperationFailed>;
  onModelsRelisted?(provider: AgentProvider, configRevision: number): Effect.Effect<void>;
  onModelsReread?(provider: AgentProvider): Effect.Effect<void>;
  onAccountModelsListed?(provider: AgentProvider, accountId: string): Effect.Effect<void>;
  onAccountSignedIn?(provider: AgentProvider, accountId: string): Effect.Effect<void>;
  onAccountStopped?(provider: AgentProvider, accountId: string): Effect.Effect<void>;
  onAccountsChanged?(): void;
  signedOutText?(agent: AgentSummary): string | null;
  onProvidersUnready?(): void;
  captureConfigRevision(): number;
  endpointsPending?(harness: CustomProviderHarness): boolean;
}

export interface ProviderPort {
  isReady(): boolean;
  isBlocked(): boolean;
  clientForAgent(agent: AgentSummary): AgentClient | null;
  lastCompactionMode(agent: AgentSummary): AgentClient["contextCompaction"] | undefined;
}

const INITIAL_STATUS: AgentStatus = {
  phase: "idle",
  cliVersion: null,
  auth: { kind: "unknown" },
  providers: AGENT_PROVIDERS.map((id) => ({ id, state: "not-started", version: null, message: null })),
  capabilities: {
    chat: "unavailable",
    browser: "ready",
    computerUse: "unavailable",
  },
  message: null,
  fullAccess: true,
};

export class ProviderRuntime implements ProviderPort {
  readonly #conversation: ConversationRuntime;
  readonly #hooks: ProviderHooks;
  readonly #emit: (event: AgentEvent) => void;
  readonly #emitError: (code: string, error: unknown, agentId?: string, context?: FailureContext) => void;
  readonly #reportFailure: (code: string, error: unknown) => void;
  readonly #requestTimeoutMs: number;
  readonly #longStartTimeoutMs: number;
  readonly #unreachableRetryMs: number;
  readonly #clientFactory: AgentClientFactory | null;
  #bundledExecutables: BundledProviderExecutables;
  readonly #credentials: ProviderClientContext;
  readonly #clients = new Map<AgentProvider, AgentClient>();
  readonly #confined = new Map<string, ConfinedClient>();
  readonly #accountHistoryReads = new Map<string, AccountHistoryRead>();
  readonly #confinedStarts = new Map<string, Deferred.Deferred<AgentClient, ProviderOperationFailed>>();
  readonly #gitHubWithheld = new Map<string, boolean>();
  readonly #activations = new Map<AgentProvider, number>();
  readonly #settingsChanges = new Map<AgentProvider, number>();
  readonly #signInChanges = new Map<AgentProvider, number>();
  readonly #changesSinceExit = new Map<AgentProvider, SharedProcessChange>();
  readonly #usageLimitRefreshes = new WeakSet<AgentClient>();
  readonly #mcpHandoff: McpHandoffLog;
  readonly #redactMcp: (text: string) => string;
  readonly #reportMcpSignIn: ((provider: AgentProvider, server: string, signInText: string) => void) | null;
  readonly #recordMcpStartFailure: ((config: McpServerConfig, codexKind?: CodexMcpFailureKind) => void) | null;
  readonly #recordCodexMcpStart: ((config: McpServerConfig) => void) | null;
  readonly #reportRefusedMcpToolList: ((server: string, text: string) => void) | null;
  readonly #mcpAwaitsSignIn: ((config: McpServerConfig) => boolean) | null;
  readonly #configRevisions = new WeakMap<AgentClient, number>();
  readonly #codexMcpKeys = new WeakMap<AgentClient, Map<string, string>>();
  readonly #cli = new Map<AgentProvider, AgentCliInfo>();
  readonly #cliSources = new Map<AgentProvider, Pick<AgentCliInfo, "source" | "incomplete">>();
  readonly #wakeClis = new Map<AgentProvider, WakeCli>();
  readonly #passedOverClis = new Map<
    AgentProvider,
    { source: AgentCliInfo["source"]; version: string; incomplete?: boolean }
  >();
  readonly #accounts = new Map<AgentProvider, AccountReadResult["account"]>();
  readonly #providerStarts = new Map<AgentProvider, Deferred.Deferred<void, ProviderOperationFailed>>();
  #firstLaunchStart: { provider: AgentProvider; ended: Deferred.Deferred<void> } | null = null;
  #launchStartsPending = false;
  readonly #providerConnectionCommands = new Map<AgentProvider, Deferred.Deferred<void, ProviderOperationFailed>>();
  readonly #replacingCli = new Set<AgentProvider>();
  #removingCustomRuntime = false;
  readonly #released = new Set<AgentProvider>();
  readonly #stoppedForIdleness = new Set<AgentProvider>();
  readonly #restartsWhenIdle = new Map<AgentProvider, NodeJS.Timeout | null>();
  readonly #restartsKeepingTurns = new Set<AgentProvider>();
  readonly #restartWaitsSince = new Map<AgentProvider, number>();
  readonly #updatesWhenIdle = new Set<AgentProvider>();
  #customAgentsReloadPending = false;
  readonly #environmentReloadPending = new Set<AgentProvider>();
  readonly #environmentReloadWaitsSince = new Map<AgentProvider, number>();
  readonly #endpointWaitShown = new Map<AgentProvider, string>();
  readonly #lastUsed = new Map<AgentProvider, number>();
  readonly #compactionModes = new Map<AgentProvider, NonNullable<AgentClient["contextCompaction"]>>();
  readonly #lastErrors = new Map<AgentProvider, { message: string; at: number; serial: number }>();
  #errorSerial = 0;
  readonly #relisting = new Set<AgentProvider>();
  readonly #lateRelists = new Set<AgentProvider>();
  readonly #heldListTimeouts = new Map<AgentProvider, unknown>();
  readonly #listedPrograms = new Map<AgentProvider, ProgramVersion>();
  readonly #failedProgramReads = new Map<AgentProvider, { fileVersion: string; at: number }>();
  readonly #programReads = new Map<AgentProvider, Fiber.Fiber<void>>();
  readonly #failedSignInReads = new Map<AgentProvider, number>();
  readonly #signInReads = new Map<AgentProvider, Fiber.Fiber<void>>();
  #modelsReadAt = 0;
  #fixedListsReadAt = 0;
  #catalogRefreshes = 0;
  readonly #modelFiles = new Map<AgentProvider, WatchedModelFiles>();
  readonly #relistedAfterFailure = new WeakSet<AgentClient>();
  readonly #reportedMcpFailures = new Set<string>();
  readonly #unboundComputerUseFailures = new Map<string, AgentProvider>();
  readonly #reportComputerUseFailure: ((provider: AgentProvider, chat: McpSessionChat | null) => void) | undefined;
  readonly #lastUsage = new Map<AgentProvider, AccountUsage["limits"][number]>();
  readonly #poolInUse = new Map<AgentProvider, string | null>();
  readonly #resetCredits = new WeakMap<AgentClient, number | null>();
  readonly #ownResetCredits = new Map<AgentProvider, number | null>();
  readonly #creditsAvailable = new WeakMap<AgentClient, boolean>();
  readonly #codexRoutesToOpenai = new WeakMap<
    AgentClient,
    { readonly routesToOpenai: boolean; readonly readAt: number }
  >();
  readonly #codexAccountReadAt = new WeakMap<AgentClient, number>();
  readonly #lastCodexRateLimits = new WeakMap<
    AgentClient,
    { readonly rateLimits: AccountRateLimitsReadResult; readonly readAt: number }
  >();
  readonly #inFlightUsage = new Map<
    AgentProvider,
    { readonly startedAt: number; readonly done: Deferred.Deferred<AccountUsage["limits"][number] | null> }
  >();
  readonly #inFlightAccountUsage = new Map<
    AgentProvider,
    { readonly startedAt: number; readonly done: Deferred.Deferred<AccountUsage["limits"]> }
  >();
  readonly #usageUnreported = new Set<AgentProvider>();
  readonly #usageReadFailed = new Map<AgentProvider, UsageReadFailure>();
  readonly #usageSignInExpired = new Set<AgentProvider>();
  readonly #endedSignInClients = new Map<AgentProvider, AgentClient>();
  readonly #endedSignInStaysListed = new Set<AgentProvider>();
  readonly #kimiSignInRenewal = new KimiSignInRenewal();
  readonly #usageForgets = new Map<AgentProvider, number>();
  readonly #checkedSignedInEmails = new WeakMap<AgentClient, string>();
  readonly #usageGates = new Map<AgentProvider, UsageReadGate>();
  readonly #releasedUsage = new PacedUsageReads();
  readonly #modelUsage = new PacedUsageReads();
  readonly #customAgentUsage = new Map<string, { prompt: string; text: string | null; readAt: number }>();
  readonly #customAgentUsageLock = Semaphore.makeUnsafe(1);
  #readingCustomAgentUsage = false;
  #idleCheck: NodeJS.Timeout | null = null;
  readonly #signInFiles = new Map<AgentProvider, { paths: readonly string[]; seen: string }>();
  readonly #signInFileRechecks = new Set<AgentProvider>();
  #signInCheck: NodeJS.Timeout | null = null;
  #signInChecking = false;
  #status: AgentStatus = structuredClone(INITIAL_STATUS);
  #providerRefresh: Deferred.Deferred<AgentStatus, ProviderOperationFailed> | null = null;
  #missingRecheck: { forAgent: boolean; done: Deferred.Deferred<AgentStatus> } | null = null;
  #missingLookupsForgottenAt = 0;
  readonly #agentStartedAt = new Map<AgentProvider, number>();
  readonly #agentStartEnds = new Map<AgentProvider, Deferred.Deferred<void>>();
  readonly #unnamedAgentStarts = Semaphore.makeUnsafe(LAUNCH_START_CONCURRENCY);
  readonly #codexLogin: CodexLoginFlow;
  readonly #cliLogin: CliLoginFlow;
  #providerActivation = Semaphore.makeUnsafe(1);
  #scope = Scope.makeUnsafe();
  #preferredProvider: AgentProvider;
  #preferredModel: AgentModelId | null;
  #preferredReasoningEffort: AgentReasoningEffort | undefined;
  readonly #restartAttempts = new Map<AgentProvider, number>();
  readonly #signInRechecks = new Map<AgentProvider, { attempts: number; timer: NodeJS.Timeout | null }>();
  readonly #ownSignedOut = new Map<AgentProvider, string | null>();
  readonly #refusedCredentials = new Map<AgentProvider, RefusedCredential>();
  readonly #clientCredentialSettings = new WeakMap<AgentClient, CredentialSettings>();
  readonly #firstSignInFailureRechecked = new Set<AgentProvider>();
  readonly #startFailures = new Map<AgentProvider, number>();
  readonly #startWaitsForUser = new Set<AgentProvider>();
  readonly #slowStarts = new Map<AgentProvider, number>();
  readonly #activatedAt = new Map<AgentProvider, number>();
  readonly #servedTurn = new WeakSet<AgentClient>();
  readonly #restartTimers = new Map<AgentProvider, NodeJS.Timeout>();
  readonly #backgroundRetries = new Set<AgentProvider>();
  readonly #backgroundStarts = new Set<AgentProvider>();
  readonly #unreachableServices = new Set<AgentProvider>();
  readonly #exitRecovery = new Set<AgentProvider>();
  readonly #restarting = new Set<AgentProvider>();
  readonly #notFoundWithoutShell = new Set<AgentProvider>();
  #recoveringLoginPath = false;
  #disposals = 0;
  readonly #modelCatalog: ModelCatalog;
  readonly #off: Set<AgentProvider>;
  readonly #lateStarts = new Set<AgentProvider>();
  readonly #startWaitEnds = new Map<AgentProvider, Deferred.Deferred<void>>();
  readonly #openStarts = new Set<ReadonlySet<AgentProvider>>();
  readonly #saveProviderUse: (provider: AgentProvider, on: boolean) => Effect.Effect<void, ProviderOperationFailed>;
  readonly #idleRelease: ProviderIdleRelease | null;
  readonly #installedChosen: Set<AgentProvider>;
  readonly #installedFallback = new Set<AgentProvider>();
  readonly #copyFallback = new Set<AgentProvider>();
  readonly #copyChosen = new Set<AgentProvider>();
  readonly #unusedCopyVersions = new Map<AgentProvider, string>();
  readonly #saveInstalledChoice: (
    provider: AgentProvider,
    installed: boolean,
  ) => Effect.Effect<void, ProviderOperationFailed>;
  readonly #saveCodexWithoutToolHost: (identities: readonly string[]) => Effect.Effect<void, ProviderOperationFailed>;
  readonly #providerAccounts: ProviderAccounts | null;

  constructor(options: {
    offProviders?: readonly AgentProvider[];
    saveProviderUse?: (provider: AgentProvider, on: boolean) => Effect.Effect<void, ProviderOperationFailed>;
    installedCliProviders?: readonly AgentProvider[];
    saveInstalledCliChoice?: (
      provider: AgentProvider,
      installed: boolean,
    ) => Effect.Effect<void, ProviderOperationFailed>;
    codexWithoutToolHost?: readonly string[];
    saveCodexWithoutToolHost?: (identities: readonly string[]) => Effect.Effect<void, ProviderOperationFailed>;
    conversation: ConversationRuntime;
    hooks: ProviderHooks;
    emit: (event: AgentEvent) => void;
    emitError: (code: string, error: unknown, agentId?: string, context?: FailureContext) => void;
    reportFailure?: (code: string, error: unknown) => void;
    requestTimeoutMs: number;
    longStartTimeoutMs?: number;
    unreachableRetryMs?: number;
    preferredProvider: AgentProvider;
    preferredModel?: AgentModelId | null;
    preferredReasoningEffort?: AgentReasoningEffort | undefined;
    clientFactory: AgentClientFactory | null;
    bundledExecutables: BundledProviderExecutables;
    credentials: ProviderClientContext;
    mcpHandoff?: McpHandoffLog;
    redactMcp: (text: string) => string;
    reportMcpSignIn?: (provider: AgentProvider, server: string, signInText: string) => void;
    recordMcpStartFailure?: (config: McpServerConfig, codexKind?: CodexMcpFailureKind) => void;
    recordCodexMcpStart?: (config: McpServerConfig) => void;
    reportRefusedMcpToolList?: (server: string, text: string) => void;
    mcpAwaitsSignIn?: (config: McpServerConfig) => boolean;
    reportComputerUseFailure?: (provider: AgentProvider, chat: McpSessionChat | null) => void;
    accounts?: ProviderAccountStore;
    idleRelease?: ProviderIdleRelease;
  }) {
    this.#off = new Set(options.offProviders);
    this.#idleRelease = options.idleRelease ?? null;
    this.#saveProviderUse = options.saveProviderUse ?? (() => Effect.void);
    this.#installedChosen = new Set(options.installedCliProviders);
    this.#saveInstalledChoice = options.saveInstalledCliChoice ?? (() => Effect.void);
    this.#saveCodexWithoutToolHost = options.saveCodexWithoutToolHost ?? (() => Effect.void);
    this.#conversation = options.conversation;
    this.#reportComputerUseFailure = options.reportComputerUseFailure;
    this.#conversation.onThreadBound((threadId) => {
      const provider = this.#unboundComputerUseFailures.get(threadId);
      if (!provider) return;
      this.#unboundComputerUseFailures.delete(threadId);
      this.#reportComputerUseFailure?.(provider, this.#boundChat(threadId));
    });
    this.#hooks = options.hooks;
    this.#emit = options.emit;
    this.#emitError = options.emitError;
    this.#reportFailure = options.reportFailure ?? options.emitError;
    this.#requestTimeoutMs = options.requestTimeoutMs;
    this.#longStartTimeoutMs = options.longStartTimeoutMs ?? LONG_START_TIMEOUT_MS;
    this.#unreachableRetryMs = options.unreachableRetryMs ?? UNREACHABLE_RETRY_MS;
    this.#preferredProvider = options.preferredProvider;
    this.#preferredModel = options.preferredModel ?? null;
    this.#preferredReasoningEffort = options.preferredReasoningEffort;
    this.#clientFactory = options.clientFactory;
    this.#bundledExecutables = { ...options.bundledExecutables };
    if (options.codexWithoutToolHost && this.#codexCopyOnDisk()) setCodexWithoutToolHost(options.codexWithoutToolHost);
    this.#credentials = options.credentials;
    this.#mcpHandoff = options.mcpHandoff ?? new McpHandoffLog();
    this.#redactMcp = options.redactMcp;
    this.#reportMcpSignIn = options.reportMcpSignIn ?? null;
    this.#recordMcpStartFailure = options.recordMcpStartFailure ?? null;
    this.#recordCodexMcpStart = options.recordCodexMcpStart ?? null;
    this.#reportRefusedMcpToolList = options.reportRefusedMcpToolList ?? null;
    this.#mcpAwaitsSignIn = options.mcpAwaitsSignIn ?? null;
    this.#codexLogin = new CodexLoginFlow({
      bundledExecutable: () => this.#bundledExecutables.codex,
      installedChosen: () => this.#installedChosen.has("codex") || this.#installedFallback.has("codex"),
      createClient: (cli) => {
        const client = this.#clientFactory
          ? this.#clientFactory("codex", cli)
          : new CodexAppServerClient(
              cli.executable,
              this.#requestTimeoutMs,
              cliPathEnvironment(cli),
              this.#credentials.codexTurnContext,
              [],
              undefined,
              this.#credentials.launchProcess,
              cli.version,
              cli.windowsProxyExceptions,
            );
        this.#bindClient(client);
        return client;
      },
      hasActiveClient: (client) => (client ? this.#clients.get("codex") === client : this.#clients.has("codex")),
      activate: (client, cli, account, activateOptions) =>
        this.#activateProviderClient("codex", client, cli, account, { ...activateOptions, change: "sign-in" }).pipe(
          toCodexLoginFailed,
        ),
      setConnecting: () => this.#setProviderConnectionState("codex", true),
      isConnecting: () =>
        this.#status.providers?.find((provider) => provider.id === "codex")?.connectionState === "connecting",
      clearConnectionState: () => this.#clearProviderConnectionState("codex"),
      setFailure: (error, version) => this.#setProviderConnectionFailure("codex", error, version),
      signedIn: () => this.#hooks.onAccountSignedIn?.("codex", DEFAULT_PROVIDER_ACCOUNT_ID) ?? Effect.void,
    });
    this.#cliLogin = new CliLoginFlow({
      scope: () => this.#scope,
      resolveCli: (provider) => this.#resolveProviderCli(provider).pipe(toCliLoginFailed),
      authenticate: (provider, cli) =>
        this.#authenticateClient(provider, cli, { startTimeoutMs: this.#longStartWaitMs(provider) }).pipe(
          toCliLoginFailed,
        ),
      activate: (provider, client, cli, account, activateOptions) =>
        this.#activateProviderClient(provider, client, cli, account, { ...activateOptions, change: "sign-in" }).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              if (this.#clients.get(provider) !== client) return;
              this.#endSignInRefusal(provider);
              this.#setStatus({});
            }),
          ),
          toCliLoginFailed,
        ),
      setConnecting: (provider) => this.#setProviderConnectionState(provider, true),
      clearConnectionState: (provider) => this.#clearProviderConnectionState(provider),
      setFailure: (provider, error, version) => {
        if (error instanceof ProviderWithoutModelsError) this.#setOwnWithoutModels(provider, error.message);
        this.#setProviderConnectionFailure(provider, error, version);
        this.#giveUpSignInRecheck(provider);
      },
      signedIn: (provider) => this.#hooks.onAccountSignedIn?.(provider, DEFAULT_PROVIDER_ACCOUNT_ID) ?? Effect.void,
    });
    this.#providerAccounts = options.accounts
      ? new ProviderAccounts(options.accounts, {
          failedCheckRetryMaxMs: this.#unreachableRetryMs,
          scope: () => this.#scope,
          cli: (provider) =>
            this.#clients.has(provider) || this.#released.has(provider) ? this.#cli.get(provider) : undefined,
          defaultLogin: (provider) => {
            const account = this.#accounts.get(provider);
            return account ? { email: account.email ?? null, organization: account.organization ?? null } : null;
          },
          apiKey: (provider) => this.#credentials.apiKey(provider),
          accountKey: (provider, accountId) => this.#credentials.accountKeys?.get(provider, accountId) ?? null,
          saveAccountKey: (provider, accountId, key) =>
            this.#credentials.accountKeys
              ? this.#credentials.accountKeys
                  .set(provider, accountId, key)
                  .pipe(Effect.mapError((error) => new ProviderAccountFailed({ cause: error.cause })))
              : Effect.fail(
                  new ProviderAccountFailed({
                    cause: new Error(
                      sourceText("error.provider.accountsUnsupported", { provider: agentProviderName(provider) }),
                    ),
                  }),
                ),
          defaultUsesApiKey: (provider) => this.ownSignInUsesKey(provider),
          defaultSignedOut: (provider) => this.#ownSignedOut.has(provider),
          signInTemp: (provider) => {
            const temp = provider === "antigravity" ? antigravityTemp(this.#credentials) : undefined;
            return temp && { ...temp, provider: agentProviderName(provider) };
          },
          signInVariables: (provider) => this.#signInVariables(provider),
          providerVariables: (provider) =>
            isProviderEnvironmentProvider(provider) ? (this.#credentials.providerEnvironment?.(provider) ?? {}) : {},
          launchProcess: this.#credentials.launchProcess,
          authenticate: (provider, cli, accountEnvironment, longStart) =>
            this.#authenticateClient(provider, cli, {
              accountEnvironment,
              interruptibleStart: true,
              ...(longStart ? { startTimeoutMs: this.#longStartWaitMs(provider) } : {}),
            }).pipe(Effect.mapError((error) => new ProviderAccountFailed({ cause: error.cause }))),
          loginClient: (provider, cli, accountEnvironment) =>
            this.#clientFactory
              ? this.#clientFactory(provider, cli, undefined, accountEnvironment)
              : requireProviderDriver(provider).createClient(cli, this.#requestTimeoutMs, {
                  ...this.#credentials,
                  accountEnvironment,
                }),
          stopClient: (client) =>
            Effect.gen({ self: this }, function* () {
              yield* client.stop().pipe(Effect.ignore);
              yield* this.#hooks.onClientStopped(client).pipe(Effect.ignore);
            }),
          agentClients: (provider, accountId) =>
            [...this.#confined.values()]
              .filter((confined) => confined.client.provider === provider && confined.accountId === accountId)
              .map((confined) => confined.client),
          isAccountBusy: (provider, accountId) =>
            [...this.#confined.values()].some(
              (confined) =>
                confined.client.provider === provider &&
                confined.accountId === accountId &&
                this.#confinedBusy(confined),
            ),
          stopAgentClients: (provider, accountId) =>
            Effect.forEach(
              [...this.#confined].filter(
                ([, confined]) => confined.client.provider === provider && confined.accountId === accountId,
              ),
              ([agentId, confined]) => this.#stopConfined(agentId, confined).pipe(Effect.ignore),
              { concurrency: "unbounded", discard: true },
            ).pipe(
              Effect.andThen(this.#stopAccountHistoryReads(provider, accountId)),
              Effect.andThen(this.#hooks.onAccountStopped?.(provider, accountId) ?? Effect.void),
            ),
          readUsage: (client, model) =>
            this.#refreshUsage(client, model, false).pipe(
              Effect.mapError((error) => new ProviderAccountFailed({ cause: error.cause })),
            ),
          readIdleUsage: (provider, accountEnvironment, model) =>
            this.#idleUsageRead(provider, accountEnvironment, model)?.pipe(
              Effect.mapError((error) => new ProviderAccountFailed({ cause: error.cause })),
            ),
          readModels: (client, newProcess) => {
            const catalog = requireProviderDriver(client.provider).catalog;
            return this.#modelCatalog.read(client, catalog, undefined, newProcess ? { newProcess } : {}).pipe(
              Effect.catch((failure) =>
                isProviderTimeout(failure.cause) && !catalog?.slowList
                  ? this.#modelCatalog.read(client, catalog, this.#requestTimeoutMs)
                  : Effect.fail(failure),
              ),
              Effect.map(({ models }) => models),
              Effect.catch((failure) =>
                Effect.sync(() => {
                  logger.warn("A provider account did not list its models.", {
                    provider: client.provider,
                    timeout: isProviderTimeout(failure.cause),
                  });
                  return null;
                }),
              ),
            );
          },
          resetCredits: (client) => this.#resetCredits.get(client),
          consumeUsageReset: (client) =>
            this.#consumeUsageReset(client).pipe(
              Effect.mapError((error) => new ProviderAccountFailed({ cause: error.cause })),
            ),
          changed: (provider) => {
            this.#inFlightAccountUsage.delete(provider);
            this.#setStatus({});
            this.#hooks.onAccountsChanged?.();
          },
          modelsListed: (provider, accountId) =>
            (this.#hooks.onAccountModelsListed?.(provider, accountId) ?? Effect.void).pipe(
              Effect.forkIn(this.#scope),
              Effect.asVoid,
            ),
          signedIn: (provider, accountId) => {
            this.#inFlightAccountUsage.delete(provider);
            return this.#hooks.onAccountSignedIn?.(provider, accountId) ?? Effect.void;
          },
          usageChanged: (limit) => this.#emit({ type: "usage-changed", usage: { limits: [structuredClone(limit)] } }),
          redact: (text) => this.#redactMcp(redactText(text)),
        })
      : null;
    this.#modelCatalog = new ModelCatalog({
      client: (provider) => (this.#off.has(provider) ? undefined : this.#clients.get(provider)),
      isSignedOut: (provider) => this.signInRequired(provider),
      requestTimeoutMs: this.#requestTimeoutMs,
      recordProviderError: (provider, error) => this.#recordProviderError(provider, error),
      startSettingsChanged: (provider) =>
        this.startSettingsChanged(provider).pipe(Effect.ignore, Effect.forkIn(this.#scope), Effect.asVoid),
      modelsChanged: () => this.#setStatus({}),
    });
  }

  accountKind(provider: AgentProvider): { type: string; planType: string | null } | null {
    const account = this.#accounts.get(provider);
    return account ? { type: account.type, planType: account.planType ?? null } : null;
  }

  #effectiveProviderState(row: AgentProviderStatus): AgentProviderStatus["state"] {
    if (this.#off.has(row.id)) return "not-started";
    if (row.id === "muse" && row.state === "available" && this.#accounts.get(row.id)?.type === "muse-unverified")
      return "sign-in-required";
    return row.state;
  }

  #effectiveProviderRow(provider: AgentProvider): AgentProviderStatus | undefined {
    const row = this.#status.providers?.find((candidate) => candidate.id === provider);
    if (!row) return undefined;
    if (this.#off.has(row.id)) return { id: row.id, state: "not-started", version: null, message: null, off: true };
    const state = this.#effectiveProviderState(row);
    if (state !== row.state) return { ...row, state, message: sourceText("error.provider.museAuthUnverified") };
    return row;
  }

  status(): AgentStatus {
    const current = this.#status;
    const base: AgentStatus = {
      phase: current.phase,
      cliVersion: current.cliVersion,
      auth: { ...current.auth },
      capabilities: { ...current.capabilities },
      message: current.message,
      fullAccess: current.fullAccess,
    };
    if (!current.providers) return base;
    return {
      ...base,
      providers: current.providers.map((row) => {
        if (this.#off.has(row.id)) return { id: row.id, state: "not-started", version: null, message: null, off: true };
        const resolved = this.#cli.get(row.id) ?? this.#cliSources.get(row.id);
        const source = resolved?.source ?? this.#cliSources.get(row.id)?.source;
        const passedOver = this.#passedOverClis.get(row.id);
        const lastError = this.#lastErrors.get(row.id);
        const unverified =
          row.id === "muse" && row.state === "available" && this.#accounts.get(row.id)?.type === "muse-unverified";
        const modelSource = this.#modelCatalog.source(row.id);
        const withSource = {
          ...row,
          ...(row.endpointsWaitFor ? { endpointsWaitFor: [...row.endpointsWaitFor] } : {}),
          ...(unverified
            ? { state: "sign-in-required" as const, message: sourceText("error.provider.museAuthUnverified") }
            : {}),
          ...(source ? { cliSource: source } : {}),
          ...(source === "system" && resolved?.incomplete ? { cliIncomplete: true } : {}),
          ...(passedOver && source && passedOver.source !== source ? { otherCliVersion: passedOver.version } : {}),
          ...(lastError ? { lastError: lastError.message, lastErrorAt: lastError.at } : {}),
          ...(row.id === "antigravity" && this.#credentials.apiKey("antigravity") ? { apiKeyInUse: true } : {}),
          ...(row.id === "codex" && this.#accounts.get("codex")?.type === "apiKey" ? { apiKeyInUse: true } : {}),
          ...(row.id === "muse" && this.#credentials.apiKey("muse") ? { apiKeyInUse: true } : {}),
          ...(modelSource ? { modelSource: { ...modelSource } } : {}),
        };
        const accounts =
          row.state === "available" && row.id !== "acp"
            ? this.#providerAccounts?.rows(
                row.id,
                row.email ?? null,
                this.#ownWithoutModels(row.id) ?? ownAccountNotice(this.#accounts.get(row.id)),
                this.#credentialRefusal(row.id),
                this.#modelCatalog.providerModels(row.id) ?? EMPTY_SHARED_MODELS,
                (accountId) => this.missingAccountModels(row.id, accountId),
              )
            : undefined;
        const pool = accounts ? this.accountPool(row.id) : null;
        const liveVoiceAccount = accounts && row.id === "codex" ? this.liveVoiceAccount() : null;
        const withAccounts = accounts
          ? {
              ...withSource,
              accounts,
              ...(pool ? { accountPool: pool } : {}),
              ...(liveVoiceAccount ? { liveVoiceAccount } : {}),
            }
          : withSource;
        const pending = isCustomProviderHarness(row.id) && this.#hooks.endpointsPending?.(row.id);
        const waitFor = pending ? this.#endpointsWaitFor(row.id) : null;
        const endpointsPending =
          isCustomProviderHarness(row.id) && this.#hooks.endpointsPending
            ? { endpointsPending: pending === true, ...(waitFor ? { endpointsWaitFor: waitFor } : {}) }
            : {};
        return this.#restartsWhenIdle.has(row.id)
          ? { ...withAccounts, ...endpointsPending, restartPending: true }
          : { ...withAccounts, ...endpointsPending };
      }),
    };
  }

  lastError(provider: AgentProvider): string | null {
    return this.#lastErrors.get(provider)?.message ?? null;
  }

  requireProviderOn(provider: AgentProvider): void {
    if (this.#off.has(provider))
      throw new Error(sourceText("error.provider.off", { provider: agentProviderName(provider) }));
  }

  #requireCliUsed(provider: AgentProvider): void {
    const runsAnother = BUILT_IN_PROVIDER_DRIVERS.some(
      (driver) => driver.cliProvider === provider && !this.#off.has(driver.id),
    );
    if (!runsAnother) this.requireProviderOn(provider);
  }

  readonly setProviderOn = Effect.fn("ProviderRuntime.setProviderOn")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    on: boolean,
  ) {
    if (provider === "acp")
      return yield* new ProviderOperationFailed({ cause: new Error("Invalid built-in provider.") });
    if (on === !this.#off.has(provider)) return false;
    if (!on) {
      const assigned =
        this.#hooks.isProviderAssignedToListedAgent?.(provider) ?? this.#hooks.isProviderAssigned(provider);
      if (assigned || this.#hooks.isProviderBusy(provider))
        return yield* new ProviderOperationFailed({
          cause: new Error(sourceText("error.provider.inUse", { provider: agentProviderName(provider) })),
        });
      yield* this.#endAgentStart(provider);
      yield* this.#endStartWait(provider);
      if (
        this.#providerRefresh ||
        this.#providerStarts.has(provider) ||
        this.#providerConnectionCommands.has(provider) ||
        this.#status.providers?.some((row) => row.id === provider && row.state === "checking") ||
        (provider === "codex" && this.#codexLogin.pending) ||
        this.#cliLogin.has(provider)
      )
        return yield* new ProviderOperationFailed({ cause: new Error(sourceText("error.provider.useBusy")) });
      this.#off.add(provider);
    }
    yield* this.#saveProviderUse(provider, on).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          if (!on) this.#off.delete(provider);
          this.#setStatus({});
        }),
      ),
    );
    if (on) {
      this.#off.delete(provider);
    } else {
      this.#resetRestarts(provider);
      this.#tryInstalledCliAgain(provider);
      this.#forgetStartFailures(provider);
      this.cancelProviderRestart(provider);
      this.#released.delete(provider);
      this.#exitRecovery.delete(provider);
      this.#lastErrors.delete(provider);
      yield* this.#stopProviderClient(provider);
      this.#reportNotBack(provider);
      this.#cli.delete(provider);
      this.#accounts.delete(provider);
      this.#forgetUsage(provider);
      this.#setStatus({
        providers: updateProviderStatus(this.#status.providers, provider, {
          state: "not-started",
          version: null,
          message: null,
        }),
      });
      const remaining = [...this.#clients.keys(), ...this.#released];
      const primary = remaining.includes(this.#preferredProvider) ? this.#preferredProvider : remaining[0];
      this.#setStatus({
        phase: primary ? "ready" : this.#startsOpen() ? "starting" : "blocked",
        cliVersion: primary ? (this.#status.providers?.find((row) => row.id === primary)?.version ?? null) : null,
        auth: primary
          ? requireProviderDriver(primary).authState(this.#accounts.get(primary) ?? null)
          : { kind: "unknown" },
        message: null,
        capabilities: { ...this.#status.capabilities, chat: primary ? "ready" : "unavailable" },
      });
    }
    return true;
  }, Effect.uninterruptible).bind(this);

  readonly #resolveProviderCli = Effect.fn("ProviderRuntime.resolveCli")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    {
      preferInstalled = true,
      wake = false,
      requireOn = true,
      agentEnd,
    }: {
      preferInstalled?: boolean;
      wake?: boolean;
      requireOn?: boolean;
      agentEnd?: Deferred.Deferred<void> | undefined;
    } = {},
  ) {
    const ended = () => agentEnd !== undefined && Deferred.isDoneUnsafe(agentEnd);
    return yield* Effect.gen({ self: this }, function* () {
      if (requireOn) yield* providerStep(() => this.requireProviderOn(provider));
      if (provider === "acp" && savedCustomAgents(this.#credentials).length === 0) {
        return yield* new ProviderOperationFailed({
          cause: new CodexCliError(sourceText("error.provider.customAgentNone"), "missing"),
        });
      }
      const driver = requireProviderDriver(provider);
      const cliProvider = driver.cliProvider ?? provider;
      const choice = this.#cliChoice(cliProvider, preferInstalled);
      const unchanged = wake ? yield* this.#readyWakeCli(provider, choice) : null;
      if (unchanged) return unchanged;
      this.#wakeClis.delete(provider);
      const { cli, passedOver, unusedCopyVersion } = yield* chooseInstalledFirst(
        (input) => driver.resolveCli({ ...input, launchProcess: this.#credentials.launchProcess }),
        choice.bundledExecutable,
        choice.preferInstalled,
        choice.installedChosen,
        this.#scope,
      ).pipe(
        toProviderOperationFailed,
        Effect.mapError((failure) =>
          failure.cause instanceof CodexCliError &&
          failure.cause.code === "invalid" &&
          isWindowsBlockedCopy(choice.bundledExecutable)
            ? new ProviderOperationFailed({
                cause: new CodexCliError(sourceText("error.provider.windowsBlocked"), "invalid"),
              })
            : failure,
        ),
      );
      if (ended()) return cli;
      this.#cliSources.set(provider, cli);
      const offeredCopy =
        passedOver ??
        (cliProvider === "opencode" && unusedCopyVersion
          ? { source: "managed" as const, version: unusedCopyVersion }
          : null);
      if (offeredCopy) this.#passedOverClis.set(provider, offeredCopy);
      else this.#passedOverClis.delete(provider);
      if (unusedCopyVersion) this.#unusedCopyVersions.set(provider, unusedCopyVersion);
      else this.#unusedCopyVersions.delete(provider);
      this.#wakeClis.set(provider, { cli, fileVersion: filesVersion([cli.executable]), ...choice });
      return cli;
    }).pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          if (ended()) return;
          this.#cliSources.delete(provider);
          this.#passedOverClis.delete(provider);
          this.#wakeClis.delete(provider);
          this.#unusedCopyVersions.delete(provider);
        }),
      ),
    );
  });

  #cliChoice(cliProvider: AgentProvider, preferInstalled: boolean): Omit<WakeCli, "cli" | "fileVersion"> {
    return {
      bundledExecutable: this.#bundledExecutables[cliProvider],
      installedChosen: this.#installedChosen.has(cliProvider) || this.#installedFallback.has(cliProvider),
      preferInstalled: preferInstalled && !this.#copyFallback.has(cliProvider) && !this.#copyChosen.has(cliProvider),
    };
  }

  #codexCopyOnDisk(): boolean {
    const copy = this.#bundledExecutables.codex;
    return Boolean(copy && existsSync(copy));
  }

  checkInstalledCodexAgain(): void {
    if (!this.#codexCopyOnDisk()) setCodexWithoutToolHost([]);
  }

  noteCodexToolHostMissing(client: AgentClient): boolean {
    const cli = this.#cli.get("codex");
    if (client.provider !== "codex" || client.onRunner || cli?.source !== "system") return false;
    if (cli.incomplete || cli.executable === configuredCliPath("codex")) return true;
    const marked = markCodexWithoutToolHost(cli);
    const incomplete: AgentCliInfo = { ...cli, incomplete: true };
    this.#cli.set("codex", incomplete);
    this.#cliSources.set("codex", incomplete);
    const save = this.#saveCodexWithoutToolHost(marked).pipe(
      Effect.catch(() => Effect.sync(() => logger.warn("The incomplete Codex was not saved."))),
    );
    const copyOnDisk = this.#codexCopyOnDisk();
    const { installedChosen } = this.#cliChoice("codex", true);
    const unusedCopy = this.#unusedCopyVersions.get("codex");
    if (copyOnDisk && installedChosen && unusedCopy)
      this.#passedOverClis.set("codex", { source: "managed", version: unusedCopy });
    const useCopy =
      copyOnDisk && !installedChosen ? this.restartProviderWhenIdle("codex").pipe(Effect.ignore) : Effect.void;
    Effect.runFork(Effect.forkIn(save.pipe(Effect.andThen(useCopy)), this.#scope));
    this.#setStatus({});
    return true;
  }

  readonly #readyWakeCli = Effect.fn("ProviderRuntime.readyWakeCli")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    choice: Omit<WakeCli, "cli" | "fileVersion">,
  ) {
    const unchanged = this.#unchangedWakeCli(provider, choice);
    if (!unchanged || (requireProviderDriver(provider).cliProvider ?? provider) !== "codex") return unchanged;
    if (!(yield* isCompleteCodex(unchanged))) return null;
    yield* refreshCodexProxyExceptions(unchanged);
    return unchanged;
  });

  #unchangedWakeCli(provider: AgentProvider, choice: Omit<WakeCli, "cli" | "fileVersion">): AgentCliInfo | null {
    const saved = this.#wakeClis.get(provider);
    if (
      !saved ||
      saved.cli.incomplete ||
      saved.bundledExecutable !== choice.bundledExecutable ||
      saved.installedChosen !== choice.installedChosen ||
      saved.preferInstalled !== choice.preferInstalled ||
      this.#cli.get(provider) !== saved.cli
    )
      return null;
    const fileVersion = filesVersion([saved.cli.executable]);
    return fileVersion === saved.fileVersion && fileVersion !== "missing" && fileVersion !== "unreadable"
      ? saved.cli
      : null;
  }

  isReady(): boolean {
    return this.#status.phase === "ready";
  }

  isRestarting(): boolean {
    return this.#status.phase === "starting" || this.#status.phase === "restarting";
  }

  isBlocked(): boolean {
    return this.#status.phase === "blocked";
  }

  signInRequired(provider: AgentProvider): boolean {
    return (
      this.#status.providers?.some((status) => status.id === provider && status.state === "sign-in-required") ?? false
    );
  }

  ownCredentialRefused(provider: AgentProvider): boolean {
    const reason = this.#credentialRefusal(provider);
    return reason !== null && !matchingSourceKeys(reason).some((key) => PROVIDER_FOLDER_KEYS.has(key));
  }

  needsConnection(provider: AgentProvider): boolean {
    const message = this.#status.providers?.find(({ id }) => id === provider)?.message ?? "";
    return (
      this.#off.has(provider) ||
      this.signInRequired(provider) ||
      matchingSourceKeys(message).some((key) => PROVIDER_MISSING_KEYS.has(key))
    );
  }

  wakesAfterIdleStop(provider: AgentProvider): boolean {
    return this.#mayStartInQueue(provider) && this.#stoppedForIdleness.has(provider) && this.#released.has(provider);
  }

  startsAfterStore(provider: AgentProvider): boolean {
    return (
      this.wakesAfterIdleStop(provider) ||
      (this.#mayStartInQueue(provider) && (this.#providerStarts.has(provider) || this.#exitRecovery.has(provider)))
    );
  }

  #mayStartInQueue(provider: AgentProvider): boolean {
    return (
      this.#status.phase === "ready" &&
      !this.#hooks.isStopping() &&
      !this.#clients.has(provider) &&
      !this.#off.has(provider) &&
      !this.#startFailures.has(provider) &&
      !this.signInRequired(provider) &&
      !(provider === "acp" && (this.#removingCustomRuntime || savedCustomAgents(this.#credentials).length === 0))
    );
  }

  hasPendingOperation(): boolean {
    return this.#providerStarts.size + this.#providerConnectionCommands.size + this.#replacingCli.size > 0;
  }

  activeProcessCount(): number {
    return (
      this.#cliLogin.size +
      this.#providerStarts.size -
      this.#backgroundStarts.size +
      this.#providerConnectionCommands.size +
      this.#replacingCli.size +
      this.#restartsWhenIdle.size +
      this.#updatesWhenIdle.size +
      (this.#codexLogin.pending ? 1 : 0)
    );
  }

  currentClient(provider: AgentProvider): AgentClient | null {
    return this.#clients.get(provider) ?? null;
  }

  clientFor(provider: AgentProvider): AgentClient | null {
    const client = this.#clients.get(provider) ?? null;
    if (client) this.#lastUsed.set(provider, Date.now());
    return client;
  }

  readonly #releaseIdleProviders = Effect.fn("ProviderRuntime.releaseIdleProviders")(function* (this: ProviderRuntime) {
    if (this.#hooks.isStopping()) return;
    if (this.isReady()) yield* this.#releaseIdleShared();
    if (this.isReady() || this.isBlocked()) yield* this.#releaseIdleConfined();
  }, Effect.uninterruptible);

  readonly #releaseIdleShared = Effect.fn("ProviderRuntime.releaseIdleShared")(function* (this: ProviderRuntime) {
    if (this.#customAgentsReloadPending && !this.#hooks.isProviderBusy("acp")) yield* this.reloadCustomAgents();
    for (const provider of [...this.#environmentReloadPending]) {
      if (this.#hooks.isProviderBusy(provider)) this.#showEndpointWait(provider);
      else yield* this.#reloadAgentEnvironment(provider);
    }
    const now = Date.now();
    for (const [provider, client] of this.#clients) {
      if (client.canReleaseProcess?.() === false) {
        this.#lastUsed.set(provider, now);
        continue;
      }
      if (this.#providerInUse(provider)) {
        this.#lastUsed.set(provider, now);
        continue;
      }
      const assigned = this.#hooks.isProviderAssigned(provider);
      const lastUsed = this.#lastUsed.get(provider) ?? (assigned ? undefined : this.#unusedSinceLaunch(provider));
      if (lastUsed === undefined) {
        this.#lastUsed.set(provider, now);
        continue;
      }
      const limit = assigned
        ? assignedProviderIdleReleaseMs(provider, this.#idleRelease)
        : this.#unassignedProviderIdleReleaseMs();
      if (now - lastUsed < limit && client.outgrewProcess?.() !== true) continue;
      if (provider === "acp" && this.#readingCustomAgentUsage) continue;
      logger.info("Stopped an idle provider CLI.", { provider });
      yield* this.#releaseClient(provider, client, true);
    }
  });

  readonly #releaseIdleConfined = Effect.fn("ProviderRuntime.releaseIdleConfined")(function* (this: ProviderRuntime) {
    const now = Date.now();
    for (const [key, confined] of this.#confined) {
      if (confined.client.canReleaseProcess?.() === false) {
        confined.lastUsed = now;
        continue;
      }
      if (this.#confinedBusy(confined)) confined.lastUsed = now;
      if (
        now - confined.lastUsed < assignedProviderIdleReleaseMs(confined.client.provider, this.#idleRelease) &&
        (confined.lastUsed === now || confined.client.outgrewProcess?.() !== true)
      )
        continue;
      logger.info("Stopped an idle Workspace only provider process.", {
        provider: confined.client.provider,
        agentId: confined.agentId,
      });
      yield* this.#stopConfined(key, confined);
    }
    yield* this.#evictExcessIdleConfined(null);
  });

  #unassignedProviderIdleReleaseMs(): number {
    return this.#idleRelease?.unassignedAfterMs ?? PROVIDER_UNASSIGNED_RELEASE_MS;
  }

  #unusedSinceLaunch(provider: AgentProvider): number | undefined {
    if (this.#launchStartsPending || this.#catalogRefreshes > 0 || this.#relisting.has(provider)) return undefined;
    const someProviderAssigned = BUILT_IN_PROVIDER_DRIVERS.some((driver) => this.#hooks.isProviderAssigned(driver.id));
    return someProviderAssigned ? this.#activatedAt.get(provider) : undefined;
  }

  #releaseUnusedAfterLaunch(): Effect.Effect<void> {
    return Effect.sleep(this.#unassignedProviderIdleReleaseMs()).pipe(
      Effect.andThen(Effect.exit(this.#releaseIdleProviders())),
      Effect.asVoid,
    );
  }

  #signInVariables(provider: AgentProvider): Readonly<Record<string, string>> {
    return provider === "antigravity" ? (this.#credentials.providerEnvironment?.("antigravity") ?? {}) : {};
  }

  #providerInUse(provider: AgentProvider, apartFrom?: string): boolean {
    const busy =
      apartFrom === undefined
        ? this.#hooks.isProviderBusy(provider)
        : (this.#hooks.isProviderBusyApartFrom?.(provider, apartFrom) ?? this.#hooks.isProviderBusy(provider));
    return busy || this.#providerChanging(provider);
  }

  #providerChanging(provider: AgentProvider): boolean {
    return (
      this.#providerStarts.has(provider) ||
      this.#providerConnectionCommands.has(provider) ||
      this.isReplacingCli(provider) ||
      this.#cliLogin.has(provider) ||
      (provider === "codex" && this.#codexLogin.pending)
    );
  }

  readonly #releaseClient = Effect.fn("ProviderRuntime.releaseClient")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    client: AgentClient,
    idle = false,
  ) {
    this.#clients.delete(provider);
    this.#released.add(provider);
    if (idle) this.#stoppedForIdleness.add(provider);
    else this.#stoppedForIdleness.delete(provider);
    this.#startFailures.delete(provider);
    this.#conversation.unloadClientThreads(client);
    yield* client.stop().pipe(Effect.ignore);
    yield* this.#hooks.onClientStopped(client);
  });

  readonly releaseSharedProcess = Effect.fn("ProviderRuntime.releaseSharedProcess")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const client = this.#clients.get(provider);
    if (!client || this.#hooks.isStopping() || this.#status.phase !== "ready") return false;
    if (this.keepsSharedProcess(provider)) {
      logger.info("Kept a provider CLI that holds a deleted agent's folder, because work uses it.", { provider });
      return true;
    }
    logger.info("Stopped a provider CLI that holds a deleted agent's folder.", { provider });
    yield* this.#releaseClient(provider, client);
    return false;
  }, Effect.uninterruptible).bind(this);

  readonly releaseFolderProcesses = Effect.fn("ProviderRuntime.releaseFolderProcesses")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    folder: string,
  ) {
    const client = this.#clients.get(provider);
    if (!client?.releaseFolderProcesses || this.#hooks.isStopping() || this.#status.phase !== "ready") return null;
    const kept = yield* client.releaseFolderProcesses(folder);
    if (kept === null) return null;
    logger.info(
      kept
        ? "Kept a provider process that holds a deleted agent's folder, because work uses it."
        : "Stopped the provider processes that hold a deleted agent's folder.",
      { provider },
    );
    return kept;
  }, Effect.uninterruptible).bind(this);

  keepsSharedProcess(provider: AgentProvider): boolean {
    const client = this.#clients.get(provider);
    return client !== undefined && (client.canReleaseProcess?.() === false || this.#providerInUse(provider));
  }

  #endpointsWaitFor(provider: AgentProvider): string[] | null {
    if (!this.#environmentReloadPending.has(provider)) return null;
    if (!this.#holdsBackgroundWork(provider, this.#environmentReloadWaitsSince.get(provider) ?? Date.now()))
      return null;
    const threads = this.#clients.get(provider)?.backgroundWorkThreads?.() ?? [];
    const agentIds = threads.flatMap((threadId) => this.#conversation.agentForThread(threadId) ?? []);
    return [...new Set(agentIds)].slice(0, MAX_ENDPOINT_WAIT_AGENTS);
  }

  #showEndpointWait(provider: AgentProvider): void {
    if (!isCustomProviderHarness(provider)) return;
    const shown = JSON.stringify(this.#endpointsWaitFor(provider));
    if (this.#endpointWaitShown.get(provider) === shown) return;
    this.#endpointWaitShown.set(provider, shown);
    this.#setStatus({});
  }

  #holdsBackgroundWork(provider: AgentProvider, waitingSince: number): boolean {
    if (Date.now() - waitingSince >= PROVIDER_BACKGROUND_WORK_WAIT_MS) return false;
    return this.#clients.get(provider)?.runsBackgroundWork?.() === true;
  }

  turnsWithOpenWork(): ReadonlySet<string> {
    const clients = [...this.#clients.values(), ...Array.from(this.#confined.values(), (entry) => entry.client)];
    return new Set(clients.flatMap((client) => client.turnsWithOpenWork?.() ?? []));
  }

  readonly releaseIdleThreads = Effect.fn("ProviderRuntime.releaseIdleThreads")(function* (this: ProviderRuntime) {
    for (const client of this.#clients.values()) if (client.releaseIdleThreads) yield* client.releaseIdleThreads();
    for (const { client } of this.#confined.values()) if (client.releaseIdleThreads) yield* client.releaseIdleThreads();
  }).bind(this);

  readonly releaseExtraIdleThreads = Effect.fn("ProviderRuntime.releaseExtraIdleThreads")(function* (
    this: ProviderRuntime,
  ) {
    const clients = [...this.#clients.values(), ...Array.from(this.#confined.values(), (entry) => entry.client)];
    for (const client of clients) if (client.releaseExtraIdleThreads) yield* client.releaseExtraIdleThreads();
  }).bind(this);

  readonly reloadMcpServers = Effect.fn("ProviderRuntime.reloadMcpServers")(function* (this: ProviderRuntime) {
    const clients = [...this.#clients.values(), ...Array.from(this.#confined.values(), (entry) => entry.client)];
    yield* Effect.forEach(clients, (client) => (client.reloadMcpServers ? client.reloadMcpServers() : Effect.void), {
      concurrency: "unbounded",
      discard: true,
    });
  }).bind(this);

  readonly releaseQuietBackgroundThreads = Effect.fn("ProviderRuntime.releaseQuietBackgroundThreads")(function* (
    this: ProviderRuntime,
    options: QuietBackgroundRelease,
  ) {
    for (const client of this.#clients.values())
      if (client.releaseQuietBackgroundThreads) yield* client.releaseQuietBackgroundThreads(options);
    for (const { client } of this.#confined.values())
      if (client.releaseQuietBackgroundThreads) yield* client.releaseQuietBackgroundThreads(options);
  }).bind(this);

  listModels(): AgentModelOption[] {
    return this.#modelCatalog.list().filter((model) => !this.#off.has(model.provider));
  }

  readonly refreshModels = Effect.fn("ProviderRuntime.refreshModels")(function* (this: ProviderRuntime) {
    return yield* this.#refreshModelCatalog().pipe(Effect.tap(() => Effect.sync(() => this.#setStatus({}))));
  }).bind(this);

  readonly listProviderModels = Effect.fn("ProviderRuntime.listProviderModels")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    yield* this.ensureProvider(provider);
    yield* this.#listModelsWhileOthersStart(provider);
  }).bind(this);

  readonly listModelsBeforeFirstRefresh = Effect.fn("ProviderRuntime.listModelsBeforeFirstRefresh")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    if (this.listModels().some((model) => model.provider === provider)) return;
    if (yield* this.#modelCatalog.relist(provider, { quiet: true })) this.#setStatus({});
  }).bind(this);

  readonly prepareBackgroundProfile = Effect.fn("ProviderRuntime.prepareBackgroundProfile")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    if (this.wakesAfterIdleStop(provider)) {
      const cliProvider = requireProviderDriver(provider).cliProvider ?? provider;
      if (yield* this.#readyWakeCli(provider, this.#cliChoice(cliProvider, true))) return;
    }
    yield* this.ensureProvider(provider);
  }).bind(this);

  createProfileClient(provider: AgentProvider, accountId?: string): AgentClient {
    return this.#sideClient(provider, accountId, "profile");
  }

  createMediaClient(provider: AgentProvider, accountId?: string): AgentClient {
    return this.#sideClient(provider, accountId, "media");
  }

  #prepareSideClient(provider: AgentProvider, accountId?: string) {
    this.requireProviderOn(provider);
    if (provider === "acp" && this.#removingCustomRuntime)
      throw new Error(sourceText("error.provider.registryRemoveBusy"));
    const cli = this.#cli.get(provider);
    if (!cli || !(this.#clients.has(provider) || this.wakesAfterIdleStop(provider)))
      throw new Error(sourceText("error.provider.connectBeforeProfile"));
    const account = this.#providerAccounts?.account(provider, accountId) ?? null;
    if (account && !this.#providerAccounts?.supported(provider))
      throw new Error(sourceText("error.provider.accountsUnsupported", { provider: agentProviderName(provider) }));
    const accountEnvironment = account ? this.#providerAccounts?.environment(account) : undefined;
    return { cli, accountEnvironment };
  }

  createSubagentClient(
    provider: AgentProvider,
    accountId?: string,
    tools = true,
    confinement?: ProcessConfinement,
    apps = false,
  ): AgentClient {
    if (!tools) return this.#sideClient(provider, accountId, "profile");
    const { cli, accountEnvironment } = this.#prepareSideClient(provider, accountId);
    if (this.#clientFactory) return this.#clientFactory(provider, cli, confinement, accountEnvironment);
    const {
      promptSuggestions: _promptSuggestions,
      history: _history,
      codexTurnContext: _codexTurnContext,
      claudeTurnContext: _claudeTurnContext,
      waitsForPerson: _waitsForPerson,
      endsQuietWithCallText: _endsQuietWithCallText,
      judgeUnfinishedReply: _judgeUnfinishedReply,
      openBotAgents: _openBotAgents,
      ...withApps
    } = this.#credentials;
    const {
      mcpEndpoint: _mcpEndpoint,
      mcpToolRuntimes: _mcpToolRuntimes,
      reportMcpDrops: _reportMcpDrops,
      ...withoutApps
    } = withApps;
    const context = {
      ...(apps ? withApps : { ...withoutApps, mcpServers: () => [] }),
      ...(accountEnvironment ? { accountEnvironment } : {}),
    };
    return requireProviderDriver(provider).createClient(
      cli,
      this.#requestTimeoutMs,
      confinedProcessContext(context, confinement),
      confinement,
    );
  }

  #sideClient(provider: AgentProvider, accountId: string | undefined, purpose: "profile" | "media"): AgentClient {
    const { cli, accountEnvironment } = this.#prepareSideClient(provider, accountId);
    if (this.#clientFactory) return this.#clientFactory(provider, cli, undefined, accountEnvironment);
    const context = accountEnvironment ? { ...this.#credentials, accountEnvironment } : this.#credentials;
    const driver = requireProviderDriver(provider);
    if (purpose === "media" && driver.createMediaClient)
      return driver.createMediaClient(cli, this.#requestTimeoutMs, context);
    if (driver.createProfileClient) return driver.createProfileClient(cli, this.#requestTimeoutMs, context);
    return driver.createClient(cli, this.#requestTimeoutMs, context);
  }

  preferredProvider(): AgentProvider {
    return this.#preferredProvider;
  }

  preferredModel(): AgentModelId | null {
    return this.#preferredModel;
  }

  preferredReasoningEffort(): AgentReasoningEffort | undefined {
    return this.#preferredReasoningEffort;
  }

  readonly usage = Effect.fn("ProviderRuntime.usage")(function* (
    this: ProviderRuntime,
    scope?: { provider: AgentProvider; model: string; accountId?: string; fresh?: boolean },
    only?: AgentProvider,
    asked = false,
    renewsSignIn = asked,
  ) {
    if (!scope) {
      const statuses = (this.#status.providers ?? []).filter(
        (item) =>
          isAgentProvider(item.id) &&
          !this.#off.has(item.id) &&
          !item.off &&
          !(item.connectionState === "connecting" && item.signInPending),
      );
      const reconnecting = new Set(
        statuses.filter((item) => item.connectionState === "connecting").map((item) => item.id),
      );
      const available = new Set(
        statuses.filter((item) => this.#effectiveProviderState(item) === "available").map((item) => item.id),
      );
      const providers = statuses
        .map((item) => item.id)
        .filter(isAgentProvider)
        .filter(
          (provider) =>
            (only === undefined || provider === only) &&
            (available.has(provider) || ProviderAccounts.support(provider)),
        )
        .sort((left, right) => agentProviderDescriptor(left).pickerOrder - agentProviderDescriptor(right).pickerOrder);
      const collected = new Map<string, AccountUsage["limits"][number]>();
      const logFailure = (provider: AgentProvider) => this.#logUsageFailure(provider);
      const keptReading = (provider: AgentProvider) => {
        if (this.#usageUnreported.has(provider)) return null;
        const failure = this.#usageReadFailed.get(provider);
        if (failure?.reason) return readFailedUsageLimit(provider, failure);
        const last = this.#lastUsage.get(provider);
        if (last && !usageWindowResetSince(last, this.#usageGate(provider).readAt)) return last;
        return failure ? readFailedUsageLimit(provider, failure) : null;
      };
      const readOwn = (provider: AgentProvider, onAdopted?: (forgets: number) => void) =>
        Effect.gen({ self: this }, function* () {
          let forgets = this.#usageForgets.get(provider) ?? 0;
          let adopted = false;
          const noteAdopted = (nextForgets: number) => {
            forgets = nextForgets;
            adopted = true;
            onAdopted?.(nextForgets);
          };
          let usage: AccountUsage;
          if (provider === "opencode") {
            usage = normalizeAccountUsage(
              yield* readOpenCodeGoUsage(this.#credentials.apiKey("opencode")).pipe(
                toProviderOperationFailed,
                usageReadDeadline,
              ),
            );
          } else if (provider === "cursor") {
            usage = normalizeAccountUsage(yield* readCursorUsage().pipe(toProviderOperationFailed, usageReadDeadline));
          } else if (provider === "kimi") {
            const cli = this.#cli.get(provider);
            if (!cli) return null;
            const env = { ...process.env, ...this.#credentials.agentEnvironment?.() };
            const read = readKimiUsage(isPythonKimiCli(cli), env).pipe(toProviderOperationFailed);
            usage = normalizeAccountUsage(
              yield* read.pipe(
                Effect.catchIf(
                  (error) => renewsSignIn && foundExpiredSignIn(error),
                  () => this.#renewKimiSignIn(cli).pipe(Effect.andThen(read)),
                ),
                usageReadDeadline,
              ),
            );
          } else if (provider === "openrouter" || provider === "deepseek") {
            const key = this.#credentials.apiKey(provider);
            if (!key) return null;
            const read = provider === "openrouter" ? readOpenRouterUsage(key) : readDeepSeekUsage(key);
            usage = normalizeAccountUsage(yield* read.pipe(toProviderOperationFailed, usageReadDeadline));
          } else {
            if (!showsAccountUsage(provider)) return null;
            const codexType = provider === "codex" ? this.#accounts.get(provider)?.type : undefined;
            if (codexType === "apiKey" || codexType === CODEX_MODEL_PROVIDER_ACCOUNT_TYPE) return null;
            const released = this.#released.has(provider) && !this.#clients.has(provider);
            const releasedCli = this.#releasedUsageCli(provider);
            const kept = released ? this.#lastUsage.get(provider) : undefined;
            const accounts = ProviderAccounts.support(provider);
            const leavesSession = Boolean(accounts && !isKeyAccountSupport(accounts) && accounts.usageLeavesSession);
            const idleRead =
              released &&
              (asked ||
                this.#usageReadFailed.get(provider)?.reason === "accountVerification" ||
                (kept ? usageWindowHasReset(kept) : !this.#usageUnreported.has(provider)))
                ? this.#idleUsageRead(provider)
                : undefined;
            if (releasedCli) {
              usage = yield* this.#readReleasedUsage(
                provider,
                releasedCli,
                defaultUsageModel(provider),
                noteAdopted,
              ).pipe(usageReadDeadline);
            } else if (idleRead) {
              usage = yield* idleRead.pipe(usageReadDeadline);
              const first = usage.limits[0];
              if (kept && !(first && accountUsageHasReading(first)) && !usageWindowHasReset(kept)) return kept;
            } else {
              const failure = released ? this.#usageReadFailed.get(provider) : undefined;
              if (failure?.reason) return readFailedUsageLimit(provider, failure);
              if (kept && !usageWindowHasReset(kept) && (leavesSession || !asked)) return kept;
              if (released && this.#usageUnreported.has(provider)) return null;
              if (released && leavesSession) return null;
              if (this.#startPaused(provider)) return keptReading(provider);
              if (!this.#clients.has(provider)) yield* this.ensureProvider(provider);
              const client = this.#clients.get(provider);
              if (!client) return null;
              usage = yield* this.#refreshUsage(client, defaultUsageModel(provider), false, false, noteAdopted).pipe(
                usageReadDeadline,
              );
              const first = usage.limits[0];
              const last = this.#lastUsage.get(provider);
              if (last && !(first && accountUsageHasReading(first)) && !usageWindowHasReset(last)) return last;
            }
          }
          const limit = usage.limits[0];
          if ((this.#usageForgets.get(provider) ?? 0) !== forgets) return null;
          if (!limit || !accountUsageHasReading(limit)) {
            this.#usageUnreported.add(provider);
            this.#usageReadFailed.delete(provider);
            this.#usageSignInExpired.delete(provider);
            return null;
          }
          this.#keepUsage(provider, usage);
          if (adopted) this.#usageGate(provider).succeeded();
          return { ...limit, id: provider };
        });
      const hasCachedReading =
        only === undefined &&
        !asked &&
        providers.some(
          (provider) =>
            (available.has(provider) && keptReading(provider) !== null) ||
            (this.#providerAccounts?.cachedUsage(provider).length ?? 0) > 0,
        );
      const runDefaultRead = (provider: AgentProvider, onAdopted?: (forgets: number) => void) =>
        Effect.gen({ self: this }, function* () {
          let forgets = this.#usageForgets.get(provider) ?? 0;
          const noteAdopted = (nextForgets: number) => {
            forgets = nextForgets;
            onAdopted?.(nextForgets);
          };
          return yield* this.#usageGate(provider)
            .run({
              read: readOwn(provider, noteAdopted),
              asked,
              kept: () => keptReading(provider),
              stale: (readAt) => {
                const kept = this.#lastUsage.get(provider);
                return kept !== undefined && usageWindowResetSince(kept, readAt);
              },
              shouldRecord: () => (this.#usageForgets.get(provider) ?? 0) === forgets,
              retriesSoon: asksForAccountVerification,
              startsNoWait: foundExpiredSignIn,
            })
            .pipe(
              Effect.catch((error) =>
                (foundExpiredSignIn(error) && this.#usageSignInExpired.has(provider)
                  ? Effect.void
                  : Effect.fail(error).pipe(this.#logUsageFailure(provider))
                ).pipe(
                  Effect.map(() => {
                    this.#noteUsageReadFailure(provider, error, forgets);
                    return keptReading(provider);
                  }),
                ),
              ),
            );
        });
      const readDefault = (provider: AgentProvider) =>
        Effect.gen({ self: this }, function* () {
          let limit: AccountUsage["limits"][number] | null;
          if (only === undefined && !asked) {
            const gate = this.#usageGate(provider);
            const stale = (readAt: number) => {
              const kept = this.#lastUsage.get(provider);
              return kept !== undefined && usageWindowResetSince(kept, readAt);
            };
            const existing = this.#inFlightUsage.get(provider);
            if (!existing && !gate.isDue({ asked: false, stale })) {
              limit = keptReading(provider);
            } else {
              let inFlight = existing;
              if (!inFlight) {
                const done = Deferred.makeUnsafe<AccountUsage["limits"][number] | null>();
                const started = { startedAt: performance.now(), done };
                inFlight = started;
                this.#inFlightUsage.set(provider, started);
                yield* runDefaultRead(provider, () => {
                  if (!this.#inFlightUsage.has(provider)) this.#inFlightUsage.set(provider, started);
                }).pipe(
                  Effect.onExit((exit) => {
                    const active = this.#inFlightUsage.get(provider) === started;
                    if (active) this.#inFlightUsage.delete(provider);
                    const value = Exit.isSuccess(exit) ? exit.value : keptReading(provider);
                    if (active && Exit.isSuccess(exit) && value)
                      this.#emit({ type: "usage-changed", usage: { limits: [structuredClone(value)] } });
                    return Deferred.succeed(done, value).pipe(Effect.asVoid);
                  }),
                  Effect.forkIn(this.#scope, { startImmediately: true }),
                );
              }
              if (hasCachedReading || keptReading(provider) !== null) {
                const remaining = inFlight.startedAt + HOST_USAGE_READ_WAIT_MS - performance.now();
                if (remaining <= 0) limit = keptReading(provider);
                else {
                  const waited = yield* Deferred.await(inFlight.done).pipe(Effect.timeoutOption(remaining));
                  limit = Option.isSome(waited) ? waited.value : keptReading(provider);
                }
              } else {
                limit = yield* Deferred.await(inFlight.done);
              }
            }
          } else {
            limit = yield* runDefaultRead(provider);
          }
          if (!limit) return;
          collected.set(provider, limit);
          if (only === undefined && asked)
            this.#emit({
              type: "usage-changed",
              usage: { limits: [...collected.values()] },
            });
        });
      const readAccounts = (provider: AgentProvider) =>
        Effect.gen({ self: this }, function* () {
          const accountLimits = yield* this.#readAccountLimits(provider, asked, only === undefined && hasCachedReading);
          if (accountLimits.length === 0) return;
          for (const accountLimit of accountLimits)
            collected.set(`${provider}:${accountLimit.accountId ?? ""}`, accountLimit);
          if (only === undefined) this.#emit({ type: "usage-changed", usage: { limits: [...collected.values()] } });
        });
      yield* Effect.forEach(
        providers,
        (provider) =>
          Effect.gen(function* () {
            if (reconnecting.has(provider)) {
              const kept = available.has(provider) ? keptReading(provider) : null;
              if (kept && !usageWindowHasReset(kept)) collected.set(provider, kept);
              return;
            }
            yield* Effect.all(
              [
                available.has(provider) ? readDefault(provider).pipe(logFailure(provider)) : Effect.void,
                readAccounts(provider).pipe(logFailure(provider)),
              ],
              { concurrency: "unbounded", discard: true },
            );
          }),
        { concurrency: "unbounded", discard: true },
      );
      return { limits: structuredClone([...collected.values()]) };
    }
    if (!agentProviderDescriptor(scope.provider).reportsUsage || !accountUsageCoversModel(scope.provider, scope.model))
      return { limits: [] };
    const account = this.#providerAccounts?.account(scope.provider, scope.accountId);
    if (account && this.#providerAccounts)
      return yield* this.#providerAccounts
        .usageFor(scope.provider, account.id, scope.model, scope.fresh === true)
        .pipe(toProviderOperationFailed);
    const gate = this.#usageGate(scope.provider);
    const client = this.#clients.get(scope.provider);
    const releasedCli = client ? undefined : this.#releasedUsageCli(scope.provider);
    if (client && scope.provider === "codex" && !scope.fresh && !gate.waitsAfterFailure) {
      const cached = this.#freshCodexRateLimits(client);
      if (cached) return structuredClone(normalizeAccountUsage(cached, scope.model));
    }
    if (client)
      return yield* this.#modelUsage.run(
        releasedUsageKey(scope.provider, scope.model),
        this.#refreshUsage(client, scope.model, false).pipe(usageReadDeadline),
        {
          outerGate: gate,
          fresh: scope.fresh === true,
          retriesSoon: asksForAccountVerification,
          startsNoWait: foundExpiredSignIn,
        },
      );
    if (!releasedCli) return { limits: [] };
    return yield* this.#releasedUsage.run(
      releasedUsageKey(scope.provider, scope.model),
      this.#readReleasedUsage(scope.provider, releasedCli, scope.model).pipe(usageReadDeadline),
      {
        outerGate: gate,
        fresh: scope.fresh === true,
        retriesSoon: asksForAccountVerification,
        startsNoWait: foundExpiredSignIn,
      },
    );
  }).bind(this);

  readonly readUsageNow = Effect.fn("ProviderRuntime.readUsageNow")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    this.#invalidateCachedUsage(provider);
    this.#providerAccounts?.forgetModelUsageForProvider(provider);
    yield* this.usage(undefined, provider, true);
    const ownUnread =
      (this.#usageGates.get(provider)?.waitsAfterFailure === true || this.#usageSignInExpired.has(provider)) &&
      this.#keptOrFailedUsage(provider) !== null;
    return {
      failedAccountIds: [
        ...(ownUnread ? [DEFAULT_PROVIDER_ACCOUNT_ID] : []),
        ...(this.#providerAccounts?.unreadUsageAccounts(provider) ?? []),
      ],
    };
  }).bind(this);

  #renewKimiSignIn(cli: AgentCliInfo): Effect.Effect<void> {
    return this.#kimiSignInRenewal.renew.call(this.#kimiSignInRenewal, {
      cli,
      environment: { ...KIMI_ENV, ...this.#credentials.agentEnvironment?.() },
      scope: this.#scope,
      launchProcess: this.#credentials.launchProcess,
    });
  }

  readonly #readKimiUsageAfterTurn = Effect.fn("ProviderRuntime.readKimiUsageAfterTurn")(function* (
    this: ProviderRuntime,
  ) {
    const { readAt } = this.#usageGate("kimi");
    this.#modelUsage.forget(releasedUsageKey("kimi", ""));
    yield* this.usage(undefined, "kimi", true, false);
    if (this.#usageGate("kimi").readAt !== readAt && !this.#usageUnreported.has("kimi")) this.#emitOwnUsage();
  });

  #releasedUsageCli(provider: AgentProvider): AgentCliInfo | undefined {
    const cli = this.#cli.get(provider);
    const accounts = ProviderAccounts.support(provider);
    const codexType = provider === "codex" ? this.#accounts.get(provider)?.type : undefined;
    return this.#released.has(provider) &&
      !this.#clients.has(provider) &&
      !this.#usageUnreported.has(provider) &&
      agentProviderDescriptor(provider).reportsUsage &&
      codexType !== "apiKey" &&
      codexType !== CODEX_MODEL_PROVIDER_ACCOUNT_TYPE &&
      accounts &&
      !isKeyAccountSupport(accounts) &&
      !accounts.usageLeavesSession
      ? cli
      : undefined;
  }

  #idleUsageRead(
    provider: AgentProvider,
    accountEnvironment?: Readonly<Record<string, string>>,
    model = defaultUsageModel(provider),
  ): Effect.Effect<AccountUsage, ProviderOperationFailed> | undefined {
    const accounts = ProviderAccounts.support(provider);
    const read = accounts && !isKeyAccountSupport(accounts) && accounts.usageLeavesSession && accounts.readIdleUsage;
    const cli = this.#cli.get(provider);
    if (!read || !cli) return undefined;
    const context = accountEnvironment ? { ...this.#credentials, accountEnvironment } : this.#credentials;
    return read(cli, context, model ?? null).pipe(
      toProviderOperationFailed,
      Effect.map((rateLimits) => normalizeAccountUsage(rateLimits)),
    );
  }

  readonly #readReleasedUsage = Effect.fn("ProviderRuntime.readReleasedUsage")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    cli: AgentCliInfo,
    model: string | undefined,
    onAdopted?: (forgets: number) => void,
  ) {
    return yield* Effect.acquireUseRelease(
      this.#authenticateClient(provider, cli, { interruptibleStart: true }),
      ({ client, account }) =>
        this.#refreshUsage(client, model, false, true).pipe(
          Effect.tap(() =>
            this.#adoptOwnAccount(provider, account, () => !this.#clients.has(provider)).pipe(
              Effect.tap((adoptedForgets) =>
                Effect.sync(() => {
                  if (adoptedForgets !== null && (this.#usageForgets.get(provider) ?? 0) === adoptedForgets)
                    onAdopted?.(adoptedForgets);
                }),
              ),
            ),
          ),
        ),
      ({ client }) =>
        client.stop().pipe(Effect.ignore, Effect.andThen(this.#hooks.onClientStopped(client)), Effect.ignore),
    ).pipe(
      Effect.tapError(({ cause }) =>
        cause instanceof ProviderSignInError && cause.message === this.#noAccountMessage(provider)
          ? this.#leaveEndedSignIn(provider)
          : Effect.void,
      ),
    );
  });

  readonly accountUsage = Effect.fn("ProviderRuntime.accountUsage")(function* (this: ProviderRuntime) {
    const providers = (this.#status.providers ?? [])
      .filter((item) => !this.#off.has(item.id) && !item.off && item.connectionState !== "connecting")
      .map((item) => item.id)
      .filter(isAgentProvider)
      .sort((left, right) => agentProviderDescriptor(left).pickerOrder - agentProviderDescriptor(right).pickerOrder);
    const limits = yield* Effect.forEach(
      providers,
      (provider) =>
        this.#readAccountLimits(provider, false, false).pipe(
          this.#logUsageFailure(provider),
          Effect.map((read) => read ?? []),
        ),
      { concurrency: "unbounded" },
    );
    return { limits: limits.flat() };
  }).bind(this);

  #readAccountLimits(provider: AgentProvider, asked: boolean, boundedWait: boolean) {
    if (
      !this.#providerAccounts ||
      !ProviderAccounts.support(provider) ||
      !agentProviderDescriptor(provider).reportsUsage
    )
      return Effect.succeed<AccountUsage["limits"]>([]);
    if (asked) return this.#accountLimits(provider, true);
    const existing = this.#inFlightAccountUsage.get(provider);
    if (existing) {
      if (!boundedWait) return Deferred.await(existing.done);
      const remaining = existing.startedAt + HOST_USAGE_READ_WAIT_MS - performance.now();
      if (remaining <= 0) return Effect.succeed(this.#providerAccounts.cachedUsage(provider));
      return Deferred.await(existing.done).pipe(
        Effect.timeoutOption(remaining),
        Effect.map((waited) =>
          Option.isSome(waited) ? waited.value : (this.#providerAccounts?.cachedUsage(provider) ?? []),
        ),
      );
    }
    return Effect.gen({ self: this }, function* () {
      const done = Deferred.makeUnsafe<AccountUsage["limits"]>();
      const started = { startedAt: performance.now(), done };
      this.#inFlightAccountUsage.set(provider, started);
      yield* this.#accountLimits(provider, false).pipe(
        Effect.onExit((exit) => {
          const active = this.#inFlightAccountUsage.get(provider) === started;
          if (active) this.#inFlightAccountUsage.delete(provider);
          const value = Exit.isSuccess(exit) ? exit.value : (this.#providerAccounts?.cachedUsage(provider) ?? []);
          if (active && Exit.isSuccess(exit) && value.length > 0)
            this.#emit({ type: "usage-changed", usage: { limits: structuredClone(value) } });
          return Deferred.succeed(done, value).pipe(Effect.asVoid);
        }),
        Effect.forkIn(this.#scope, { startImmediately: true }),
      );
      if (!boundedWait) return yield* Deferred.await(done);
      const remaining = started.startedAt + HOST_USAGE_READ_WAIT_MS - performance.now();
      if (remaining <= 0) return this.#providerAccounts?.cachedUsage(provider) ?? [];
      const waited = yield* Deferred.await(done).pipe(Effect.timeoutOption(remaining));
      return Option.isSome(waited) ? waited.value : (this.#providerAccounts?.cachedUsage(provider) ?? []);
    });
  }

  #accountLimits(provider: AgentProvider, asked = false) {
    if (
      !this.#providerAccounts ||
      !ProviderAccounts.support(provider) ||
      !agentProviderDescriptor(provider).reportsUsage
    )
      return Effect.succeed([]);
    const read = this.#providerAccounts.usage(provider, defaultUsageModel(provider), asked);
    if (asked) return read;
    return read.pipe(usageReadDeadline);
  }

  readonly usageResets = Effect.fn("ProviderRuntime.usageResets")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const resets: ProviderUsageResets[] = [];
    if (!USAGE_RESET_PROVIDERS.has(provider) || this.#off.has(provider)) return resets;
    const client = this.#clients.get(provider);
    if (client)
      yield* this.#refreshUsage(client, defaultUsageModel(provider), false).pipe(
        usageReadDeadline,
        this.#logUsageFailure(provider),
      );
    const own = this.#ownResetCredits.get(provider);
    if (typeof own === "number") resets.push({ provider, accountId: DEFAULT_PROVIDER_ACCOUNT_ID, available: own });
    if (this.#providerAccounts && ProviderAccounts.support(provider))
      resets.push(...(yield* this.#providerAccounts.usageResets(provider, defaultUsageModel(provider))));
    return resets;
  }).bind(this);

  readonly resetUsage = Effect.fn("ProviderRuntime.resetUsage")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    accountId: string,
  ) {
    if (!USAGE_RESET_PROVIDERS.has(provider))
      return yield* new ProviderOperationFailed({
        cause: new Error(sourceText("error.provider.usageResetUnsupported", { provider: agentProviderName(provider) })),
      });
    yield* providerStep(() => this.requireProviderOn(provider));
    if (accountId !== DEFAULT_PROVIDER_ACCOUNT_ID) {
      const accounts = yield* this.#requireAccounts(provider);
      this.#inFlightAccountUsage.delete(provider);
      const { outcome, limit } = yield* accounts
        .resetUsage(provider, accountId, defaultUsageModel(provider))
        .pipe(toProviderOperationFailed);
      this.#inFlightAccountUsage.delete(provider);
      if (limit) this.#emit({ type: "usage-changed", usage: { limits: [structuredClone(limit)] } });
      return outcome;
    }
    if (!this.#clients.has(provider)) yield* this.ensureProvider(provider);
    const client = this.#clients.get(provider);
    if (!client)
      return yield* new ProviderOperationFailed({
        cause: new Error(
          sourceText("error.provider.accountNeedsConnection", { provider: agentProviderName(provider) }),
        ),
      });
    const outcome: ProviderUsageResetOutcome = yield* this.#consumeUsageReset(client);
    this.#usageForgets.set(provider, (this.#usageForgets.get(provider) ?? 0) + 1);
    this.#invalidateCachedUsage(provider);
    const usage = yield* this.#refreshUsage(client, defaultUsageModel(provider), false).pipe(
      this.#logUsageFailure(provider),
    );
    const limit = usage ? usage.limits[0] : undefined;
    if (usage && limit && (limit.primary || limit.secondary)) {
      const own = { ...limit, id: provider };
      this.#keepUsage(provider, usage);
      this.#emit({ type: "usage-changed", usage: { limits: [structuredClone(own)] } });
    }
    return outcome;
  }).bind(this);

  #consumeUsageReset(client: AgentClient) {
    return client
      .request(
        "account/rateLimitResetCredit/consume",
        { idempotencyKey: randomUUID() },
        decodeRateLimitResetCreditConsumeResult,
      )
      .pipe(toProviderOperationFailed);
  }

  readonly customAgentUsage = Effect.fn("ProviderRuntime.customAgentUsage")(function* (
    this: ProviderRuntime,
  ): Effect.fn.Return<CustomAgentUsage[]> {
    return yield* this.#customAgentUsageLock.withPermit(this.#readCustomAgentUsage());
  }).bind(this);

  readonly #readCustomAgentUsage = Effect.fn("ProviderRuntime.readCustomAgentUsage")(function* (
    this: ProviderRuntime,
  ): Effect.fn.Return<CustomAgentUsage[]> {
    const agents = savedCustomAgents(this.#credentials).flatMap((agent) =>
      agent.usagePrompt === null ? [] : [{ id: agent.id, prompt: agent.usagePrompt }],
    );
    for (const id of this.#customAgentUsage.keys())
      if (!agents.some((agent) => agent.id === id)) this.#customAgentUsage.delete(id);
    if (agents.length === 0 || this.#off.has("acp")) return [];
    const kept = (): CustomAgentUsage[] =>
      agents.flatMap(({ id }) => {
        const text = this.#customAgentUsage.get(id)?.text;
        return text == null ? [] : [{ id, text }];
      });
    const readWithin = (ms: number) =>
      agents.every(({ id, prompt }) => {
        const entry = this.#customAgentUsage.get(id);
        return entry !== undefined && entry.prompt === prompt && Date.now() - entry.readAt < ms;
      });
    if (readWithin(CUSTOM_AGENT_USAGE_REUSE_MS)) return kept();
    if (this.#released.has("acp") && readWithin(CUSTOM_AGENT_USAGE_WAKE_MS)) return kept();
    if (this.#startPaused("acp")) return kept();
    if (!this.#clients.has("acp")) yield* this.ensureProvider("acp").pipe(this.#logUsageFailure("acp"));
    const client = this.#clients.get("acp");
    const readUsageText = client?.readUsageText?.bind(client);
    if (!readUsageText) return kept();
    this.#readingCustomAgentUsage = true;
    yield* Effect.forEach(
      agents,
      ({ id, prompt }) =>
        readUsageText(`${id}/${CUSTOM_AGENT_DEFAULT_MODEL}`, prompt).pipe(
          toProviderOperationFailed,
          usageReadDeadline,
          Effect.map((answer) => answer?.slice(0, CUSTOM_AGENT_LIMITS.usageAnswer) ?? null),
          Effect.catch((error: ProviderOperationFailed) =>
            Effect.sync(() => {
              logger.warn("Could not read custom agent usage.", {
                provider: "acp",
                message: error.cause instanceof Error ? this.#redactMcp(error.cause.message) : "unknown",
              });
              const previous = this.#customAgentUsage.get(id);
              return previous?.prompt === prompt ? previous.text : null;
            }),
          ),
          Effect.tap((text) =>
            Effect.sync(() => {
              this.#customAgentUsage.set(id, { prompt, text, readAt: Date.now() });
            }),
          ),
        ),
      { concurrency: "unbounded", discard: true },
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.#readingCustomAgentUsage = false;
        }),
      ),
    );
    return kept();
  });

  #keepUsage(provider: AgentProvider, usage: AccountUsage): void {
    const limit = usage.limits[0];
    if (!limit || !accountUsageHasReading(limit)) return;
    this.#usageUnreported.delete(provider);
    this.#usageReadFailed.delete(provider);
    this.#usageSignInExpired.delete(provider);
    this.#endedSignInClients.delete(provider);
    this.#endedSignInStaysListed.delete(provider);
    this.#lastUsage.set(provider, { ...limit, id: provider });
    this.#usageGate(provider).recordReading();
  }

  #noteUsageReadFailure(provider: AgentProvider, error: { readonly cause: unknown }, forgets: number): void {
    if ((this.#usageForgets.get(provider) ?? 0) !== forgets) return;
    if (foundExpiredSignIn(error)) this.#usageSignInExpired.add(provider);
    else this.#usageSignInExpired.delete(provider);
    if (usageReadRefused(error)) this.#usageReadFailed.delete(provider);
    else this.#usageReadFailed.set(provider, usageReadFailure(error));
  }

  #keptOrFailedUsage(provider: AgentProvider): AccountUsage["limits"][number] | null {
    const failure = this.#usageReadFailed.get(provider);
    if (failure?.reason) return readFailedUsageLimit(provider, failure);
    return this.#lastUsage.get(provider) ?? (failure ? readFailedUsageLimit(provider, failure) : null);
  }

  #invalidateCachedUsage(provider: AgentProvider): void {
    if (provider === "cursor") forgetCursorUsageCache();
    this.#modelUsage.forget(releasedUsageKey(provider, ""));
    this.#inFlightUsage.delete(provider);
    this.#inFlightAccountUsage.delete(provider);
    const client = this.#clients.get(provider);
    if (client) {
      this.#lastCodexRateLimits.delete(client);
      this.#codexRoutesToOpenai.delete(client);
      this.#codexAccountReadAt.delete(client);
    }
  }

  #freshCodexRateLimits(client: AgentClient): AccountRateLimitsReadResult | null {
    const cached = this.#lastCodexRateLimits.get(client);
    if (!cached) return null;
    if (Date.now() - cached.readAt >= USAGE_READ_INTERVAL_MS) return null;
    if (rateLimitsWindowResetSince(cached.rateLimits, cached.readAt)) return null;
    return cached.rateLimits;
  }

  #forgetUsage(provider: AgentProvider): void {
    this.#usageGate(provider).reset();
    this.#lastUsage.delete(provider);
    this.#usageUnreported.delete(provider);
    this.#usageReadFailed.delete(provider);
    this.#usageSignInExpired.delete(provider);
    this.#usageForgets.set(provider, (this.#usageForgets.get(provider) ?? 0) + 1);
    this.#ownResetCredits.delete(provider);
    this.#releasedUsage.forget(releasedUsageKey(provider, ""));
    this.#invalidateCachedUsage(provider);
  }

  #retryUsageAfterRecovery(provider: AgentProvider): void {
    if (!requireProviderDriver(provider).retriesUsageAfterRecovery) return;
    this.#usageGates.get(provider)?.endFailureWait();
    this.#modelUsage.endFailureWaits(releasedUsageKey(provider, ""));
    this.#releasedUsage.endFailureWaits(releasedUsageKey(provider, ""));
  }

  #retryUsageAfterWake(provider: AgentProvider): void {
    this.#retryUsageAfterRecovery(provider);
    if (!requireProviderDriver(provider).retriesUsageAfterWake) return;
    this.#usageGates.get(provider)?.endFailureWait();
    this.#modelUsage.endFailureWaits(releasedUsageKey(provider, ""));
    this.#releasedUsage.endFailureWaits(releasedUsageKey(provider, ""));
    this.#providerAccounts?.endUsageFailureWaits(provider);
  }

  #usageGate(provider: AgentProvider): UsageReadGate {
    let gate = this.#usageGates.get(provider);
    if (!gate) {
      gate = new UsageReadGate();
      this.#usageGates.set(provider, gate);
    }
    return gate;
  }

  #logUsageFailure(provider: AgentProvider) {
    return Effect.catch((error: ProviderOperationFailed | ProviderAccountFailed) =>
      Effect.sync(() => {
        logger.warn("Could not read provider usage.", {
          provider,
          message: error.cause instanceof Error ? this.#redactMcp(error.cause.message) : "unknown",
        });
      }),
    );
  }

  cleanOpenCodeToolLists(): void {
    const { openCodeHost, agentEnvironment } = this.#credentials;
    if (!this.#off.has("opencode")) openCodeHost?.toolLists.startOnce({ ...process.env, ...agentEnvironment?.() });
  }

  #startWait(provider: AgentProvider): Effect.Effect<void> | null {
    if (provider !== "opencode" || this.#clients.has(provider)) return null;
    this.cleanOpenCodeToolLists();
    return this.#credentials.openCodeHost?.toolLists.ended() ?? null;
  }

  #startsOpen(): boolean {
    return this.#openStarts.size > 0 || this.#lateStarts.size > 0;
  }

  startsLate(provider: AgentProvider): boolean {
    return this.#lateStarts.has(provider) || this.#startWait(provider) !== null;
  }

  awaitLateStarts(only?: AgentProvider): Effect.Effect<void> {
    const starts = [...this.#lateStarts]
      .filter((provider) => only === undefined || provider === only)
      .flatMap((provider) => this.#providerStarts.get(provider) ?? []);
    return Effect.forEach(starts, (start) => Deferred.await(start).pipe(Effect.ignore), { discard: true });
  }

  readonly start = Effect.fn("ProviderRuntime.start")(function* (this: ProviderRuntime) {
    if (this.#scope.state._tag === "Closed") this.#scope = Scope.makeUnsafe();
    this.#idleCheck ??= setInterval(
      () =>
        Effect.runFork(
          Effect.exit(this.#releaseIdleProviders()).pipe(
            Effect.andThen(Effect.exit(this.#hooks.afterIdleCheck?.() ?? Effect.void)),
            Effect.andThen(this.#rereadModels()),
            Effect.forkIn(this.#scope),
          ),
        ),
      this.#idleRelease?.checkMs ?? PROVIDER_IDLE_CHECK_MS,
    );
    this.#idleCheck.unref();
    this.#fixedListsReadAt = Date.now();
    this.#watchSignInFiles();
    const providers = BUILT_IN_PROVIDER_DRIVERS.map((driver) => driver.id);
    const startable = providers.filter((provider) => !this.#off.has(provider) && !this.#startStopped(provider));
    if (startable.includes("opencode") && this.#startWait("opencode"))
      yield* this.#startProvider("opencode", { quietUnusedFailure: true }).pipe(
        Effect.ignore,
        Effect.forkIn(this.#scope, { startImmediately: true }),
      );
    const canStart = startable.filter((provider) => !this.#lateStarts.has(provider));
    const first = canStart.includes(this.#preferredProvider) ? this.#preferredProvider : canStart[0];
    const startsPi = (provider: AgentProvider) => (requireProviderDriver(provider).cliProvider ?? provider) === "pi";
    const others = providers
      .filter((provider) => provider !== first)
      .sort((left, right) => Number(startsPi(left)) - Number(startsPi(right)));
    const othersFollow = others.some((provider) => canStart.includes(provider));
    this.#launchStartsPending = othersFollow;
    const completion = Deferred.makeUnsafe<void, ProviderOperationFailed>();
    let starting: AgentProvider[] = [];
    let startsReleased = false;
    const releaseStarts = Effect.gen({ self: this }, function* () {
      startsReleased = true;
      this.#launchStartsPending = false;
      yield* Deferred.succeed(completion, undefined);
      for (const provider of starting)
        if (this.#providerStarts.get(provider) === completion) this.#providerStarts.delete(provider);
    });
    const exit = yield* Effect.exit(
      Effect.gen({ self: this }, function* () {
        if (first) {
          const ended = Deferred.makeUnsafe<void>();
          this.#firstLaunchStart = { provider: first, ended };
          yield* this.#connect(
            "starting",
            [first],
            othersFollow
              ? { othersFollow, refreshRuntimeInBackground: true, skipReadyHook: true, quietUnusedFailure: true }
              : { quietUnusedFailure: true },
          ).pipe(
            Effect.ensuring(
              Effect.suspend(() => {
                this.#firstLaunchStart = null;
                return Deferred.succeed(ended, undefined);
              }),
            ),
          );
        }
        starting = others.filter((provider) => !this.#clients.has(provider) && !this.#providerStarts.has(provider));
        for (const provider of starting) this.#providerStarts.set(provider, completion);
        yield* this.#connect("starting", starting, {
          concurrency: LAUNCH_START_CONCURRENCY,
          afterStarts: releaseStarts,
          quietUnusedFailure: true,
        });
        if (startsReleased || !othersFollow) return;
        this.#launchStartsPending = false;
        if (this.#clients.size > 0) yield* this.#hooks.onProvidersReady().pipe(toProviderOperationFailed);
      }),
    );
    this.#launchStartsPending = false;
    this.#endLaunchPhase();
    yield* Deferred.done(completion, exit);
    for (const provider of starting)
      if (this.#providerStarts.get(provider) === completion) this.#providerStarts.delete(provider);
    yield* this.#releaseUnusedAfterLaunch().pipe(Effect.forkIn(this.#scope));
    yield* exit;
  }).bind(this);

  #endLaunchPhase(): void {
    const startRuns = this.#clients.size > 0 || this.#released.size > 0 || this.#startsOpen();
    if (this.#status.phase !== "starting" || startRuns || this.#hooks.isStopping()) return;
    this.#setStatus({ phase: "blocked", message: null });
  }

  #watchSignInFiles(): void {
    for (const driver of BUILT_IN_PROVIDER_DRIVERS) {
      const paths = driver.signInFiles?.() ?? [];
      if (paths.length > 0 && !this.#signInFiles.has(driver.id))
        this.#signInFiles.set(driver.id, { paths, seen: filesVersion(paths) });
    }
    if (this.#signInFiles.size === 0) return;
    this.#signInCheck ??= setInterval(() => this.#checkProviderFiles(), SIGN_IN_FILE_POLL_MS);
    this.#signInCheck.unref();
  }

  #checkProviderFiles(): void {
    if (this.#signInChecking) return;
    const candidates = [...this.#signInFiles].filter(([provider]) => this.#waitsForSignInFile(provider));
    if (candidates.length === 0 && this.#modelFiles.size === 0) return;
    this.#signInChecking = true;
    Effect.runFork(
      this.#checkProviderFileVersions(candidates).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#signInChecking = false;
          }),
        ),
        Effect.forkIn(this.#scope),
      ),
    );
  }

  readonly #checkProviderFileVersions = Effect.fn("ProviderRuntime.checkProviderFiles")(function* (
    this: ProviderRuntime,
    candidates: readonly (readonly [AgentProvider, { paths: readonly string[]; seen: string }])[],
  ) {
    for (const [provider, file] of candidates) {
      const paths = currentSignInFiles(provider, file.paths);
      if (paths !== file.paths) {
        file.paths = paths;
        file.seen = yield* readFilesVersion(paths);
        continue;
      }
      const version = yield* readFilesVersion(file.paths);
      if (version === file.seen || !this.#waitsForSignInFile(provider)) continue;
      const ownSignInReturns = this.#ownSignedOut.has(provider) && this.#clients.has(provider);
      if (ownSignInReturns && this.#hooks.isProviderBusy(provider)) continue;
      file.seen = version;
      yield* (
        ownSignInReturns
          ? this.#reconnectOwnSignIn(provider)
          : this.#startProvider(provider, { preserveCheckErrors: true })
      ).pipe(Effect.ignore, Effect.forkIn(this.#scope));
    }
    for (const [provider, files] of this.#modelFiles) yield* this.#checkModelFiles(provider, files);
  });

  readonly #checkModelFiles = Effect.fn("ProviderRuntime.checkModelFiles")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    files: WatchedModelFiles,
  ) {
    const cli = this.#cli.get(provider);
    if (!cli || this.#relisting.has(provider) || !this.#canReadModelFiles(provider) || this.#providerInUse(provider))
      return;
    const version = yield* readModelFilesVersion(files);
    const stable = files.pending === version;
    files.pending = version;
    if (!stable || version === files.seen || version.split("|").includes("unreadable")) return;
    if (this.#clients.has(provider) && version === files.readWhileRunning) return;
    if (files !== this.#modelFiles.get(provider) || cli !== this.#cli.get(provider)) return;
    if (this.#relisting.has(provider) || !this.#canReadModelFiles(provider) || this.#providerInUse(provider)) return;
    this.#relisting.add(provider);
    yield* this.#relistModelFiles(provider, cli, files, version).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (this.#heldListTimeouts.has(provider)) this.#lateRelists.add(provider);
          this.#releaseRelisting(provider);
        }),
      ),
      Effect.forkIn(this.#scope),
    );
  });

  #watchModelFiles(provider: AgentProvider): void {
    const driver = requireProviderDriver(provider);
    const environment = { ...process.env, ...this.#credentials.agentEnvironment?.() };
    const paths = driver.modelFiles?.(environment);
    if (!paths) return;
    const signIns = driver.storedSignIns?.(environment) ?? (() => "");
    this.#modelFiles.set(provider, { paths, signIns, seen: `${filesVersion(paths)}|${signIns()}` });
  }

  #canReadModelFiles(provider: AgentProvider): boolean {
    return !this.#ownSignedOut.has(provider) && this.#canReadModels(provider);
  }

  #canReadModels(provider: AgentProvider): boolean {
    return (
      this.isReady() &&
      !this.#hooks.isStopping() &&
      !this.#providerRefresh &&
      !this.#catalogRefreshes &&
      !this.#off.has(provider) &&
      !this.#startFailures.has(provider) &&
      !this.signInRequired(provider) &&
      !(isCustomProviderHarness(provider) && this.#hooks.endpointsPending?.(provider)) &&
      !this.#environmentReloadPending.has(provider) &&
      (this.#clients.has(provider) || this.wakesAfterIdleStop(provider))
    );
  }

  readonly #relistModelFiles = Effect.fn("ProviderRuntime.relistModelFiles")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    cli: AgentCliInfo,
    files: WatchedModelFiles,
    version: string,
  ) {
    const live = this.#clients.get(provider);
    const revision = this.#hooks.captureConfigRevision();
    const readAt = this.#modelsReadAt;
    const driver = requireProviderDriver(provider);
    const readOnce = (client: AgentClient) =>
      this.#modelCatalog.read(
        client,
        driver.catalog,
        this.#requestTimeoutMs,
        provider === "pi" ? { localPiModels: true } : {},
      );
    const read = (client: AgentClient) =>
      driver.catalog?.partialListAtStart
        ? readOnce(client).pipe(
            Effect.andThen(Effect.sleep(PARTIAL_LIST_RECHECK_MS)),
            Effect.andThen(Effect.suspend(() => readOnce(client))),
          )
        : readOnce(client);
    const discovery = () => (live ? read(live) : this.#withShortLivedClient(provider, cli, read));
    const isCurrent = () =>
      Effect.gen({ self: this }, function* () {
        return (
          (yield* readModelFilesVersion(files)) === version &&
          this.#modelFiles.get(provider) === files &&
          this.#clients.get(provider) === live &&
          this.#cli.get(provider) === cli &&
          this.#hooks.captureConfigRevision() === revision &&
          this.#modelsReadAt === readAt &&
          this.#canReadModelFiles(provider) &&
          !this.#providerInUse(provider)
        );
      });
    if (provider === "codex" && !live) yield* refreshCodexProxyExceptions(cli);
    let result = yield* Effect.result(discovery());
    if (!(yield* isCurrent())) return;
    for (const delayMs of FAILED_MODEL_LIST_RETRY_DELAYS_MS) {
      if (Result.isSuccess(result) && result.success.listed) break;
      logger.warn("A provider did not list models after a local change.", { provider });
      yield* Effect.sleep(delayMs);
      if (!(yield* isCurrent())) return;
      result = yield* Effect.result(discovery());
      if (!(yield* isCurrent())) return;
    }
    const readAgainAfterStop = live !== undefined && provider !== "pi";
    files.readWhileRunning = readAgainAfterStop ? version : undefined;
    files.seen = readAgainAfterStop ? "" : version;
    if (Result.isFailure(result) || !result.success.listed) return;
    const previous = this.#modelCatalog.list().filter((model) => model.provider === provider);
    if (isDeepStrictEqual(previous, result.success.models)) return;
    this.#modelCatalog.replaceProviderModels(provider, result.success.models);
    this.#setStatus({});
    yield* this.#hooks.onModelsRelisted?.(provider, revision) ?? Effect.void;
  });

  #withShortLivedClient<A, E>(
    provider: AgentProvider,
    cli: AgentCliInfo,
    use: (client: AgentClient) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E | ProviderOperationFailed> {
    return Effect.acquireUseRelease(
      providerStep(() =>
        this.#clientFactory
          ? this.#clientFactory(provider, cli)
          : requireProviderDriver(provider).createClient(cli, this.#requestTimeoutMs, this.#credentials),
      ),
      (client) => providerStep(() => client.start()).pipe(Effect.andThen(use(client))),
      (client) => client.stop().pipe(Effect.ignore),
    );
  }

  #markSignInFilesSeen(provider: AgentProvider): void {
    const file = this.#signInFiles.get(provider);
    if (!file) return;
    file.paths = currentSignInFiles(provider, file.paths);
    file.seen = filesVersion(file.paths);
  }

  #signInFilesVersion(provider: AgentProvider): string {
    return filesVersion(this.#signInFiles.get(provider)?.paths ?? []);
  }

  #settleSignInFiles(provider: AgentProvider, versionBeforeCheck: string): void {
    const file = this.#signInFiles.get(provider);
    if (!file) return;
    const changedDuringCheck = this.#signInFilesVersion(provider) !== versionBeforeCheck;
    if (changedDuringCheck && !this.#signInFileRechecks.has(provider)) {
      this.#signInFileRechecks.add(provider);
      file.seen = versionBeforeCheck;
      return;
    }
    this.#signInFileRechecks.delete(provider);
    this.#markSignInFilesSeen(provider);
  }

  #reconnectOwnSignIn(provider: AgentProvider): Effect.Effect<AgentStatus, ProviderOperationFailed> {
    return this.#runProviderConnectionCommand(provider, () =>
      Effect.gen({ self: this }, function* () {
        const client = this.#clients.get(provider);
        if (client) yield* this.#refreshAccount(provider, client);
        if (!this.#ownSignedOut.has(provider) || !this.#clients.has(provider) || this.#hooks.isProviderBusy(provider))
          return this.status();
        const disposals = this.#disposals;
        yield* this.#stopProviderClient(provider).pipe(Effect.ignore);
        if (disposals === this.#disposals && !this.#hooks.isStopping())
          yield* this.#startProvider(provider, { notifyReady: false, preserveCheckErrors: true }).pipe(Effect.ignore);
        return this.status();
      }),
    );
  }

  #waitsForSignInFile(provider: AgentProvider): boolean {
    if (this.#status.phase === "starting" || this.#status.phase === "restarting" || this.#providerRefresh) return false;
    const row = this.#status.providers?.find((candidate) => candidate.id === provider);
    const ownSignInMissing = row?.state === "available" && this.#ownSignedOut.has(provider);
    if (row?.state !== "sign-in-required" && !ownSignInMissing) return false;
    return !(
      this.#cliLogin.has(provider) ||
      this.#providerConnectionCommands.has(provider) ||
      (provider === "codex" && this.#codexLogin.pending)
    );
  }

  readonly setPreferredProvider = Effect.fn("ProviderRuntime.setPreferredProvider")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    initialized: boolean,
    model: AgentModelId | null,
    effort: AgentReasoningEffort | undefined,
  ) {
    this.#preferredProvider = provider;
    this.#preferredModel = model;
    this.#preferredReasoningEffort = effort;
    if (!initialized) return;
    yield* this.ensureProvider(provider).pipe(Effect.ignore);
    const account = this.#accounts.get(provider);
    if (!this.#clients.has(provider) || !account) return;
    this.#setStatus({
      cliVersion: this.#cli.get(provider)?.version ?? null,
      auth: requireProviderDriver(provider).authState(account),
    });
  }).bind(this);

  readonly ensureProvider = Effect.fn("ProviderRuntime.ensureProvider")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    if (provider === "acp" && this.#removingCustomRuntime)
      return yield* new ProviderOperationFailed({ cause: new Error(sourceText("error.provider.registryRemoveBusy")) });
    yield* providerStep(() => this.requireProviderOn(provider));
    this.#lastUsed.set(provider, Date.now());
    if (this.#clients.has(provider)) return;
    const wake = this.#released.has(provider);
    yield* this.#startProvider(
      provider,
      wake
        ? {
            notifyReady: false,
            startTimeoutMs: this.#longStartWaitMs(provider),
            wake: true,
            refreshRuntimeInBackground: !isCustomProviderHarness(provider),
          }
        : {},
    );
    if (this.#clients.has(provider)) return;
    const status = this.#status.providers?.find((candidate) => candidate.id === provider);
    const message =
      status?.message ?? sourceText("error.provider.cliNotReady", { provider: agentProviderName(provider) });
    return yield* new ProviderOperationFailed({ cause: processLimitStartOf(message) ?? new Error(message) });
  }).bind(this);

  readonly refreshProviders = Effect.fn("ProviderRuntime.refreshProviders")(function* (
    this: ProviderRuntime,
    options: { automatic: boolean },
  ) {
    if (!options.automatic) {
      this.#tryInstalledCliAgain("opencode");
      this.#startFailures.clear();
      this.#agentStartedAt.clear();
      forgetWindowsLookups();
    }
    if (
      options.automatic &&
      (this.#codexLogin.pending || this.#cliLogin.size > 0 || this.#providerConnectionCommands.size > 0)
    )
      return this.status();
    if (this.#providerRefresh) return yield* Deferred.await(this.#providerRefresh);
    if (this.#status.phase === "starting" || this.#status.phase === "restarting") return this.status();
    if (!options.automatic) forgetLoginPath();
    const completion = Deferred.makeUnsafe<AgentStatus, ProviderOperationFailed>();
    this.#providerRefresh = completion;
    const exit = yield* Effect.exit(this.#refreshProviders(options.automatic));
    yield* Deferred.done(completion, exit);
    if (this.#providerRefresh === completion) this.#providerRefresh = null;
    return yield* exit;
  }, Effect.uninterruptible).bind(this);

  readonly refreshProvider = Effect.fn("ProviderRuntime.refreshProvider")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    { waitForModels = false }: { waitForModels?: boolean } = {},
  ) {
    if (this.#off.has(provider) || this.#clients.has(provider)) return this.status();
    forgetLoginPath();
    forgetWindowsLookups();
    this.#resetRestarts(provider);
    this.#tryInstalledCliAgain(provider);
    this.#forgetStartFailures(provider);
    yield* this.#startProvider(provider, {
      preserveCheckErrors: true,
      refreshRuntimeInBackground: true,
      waitForModels,
    });
    this.#recoverLoginPath();
    return this.status();
  }).bind(this);

  startInBackground(provider: AgentProvider): Effect.Effect<void> {
    return this.refreshProvider(provider).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          const reason = error instanceof ProviderOperationFailed ? error.cause : error;
          logger.warn("The start of a provider that was turned on failed.", {
            provider,
            message: reason instanceof Error ? this.#redactMcp(reason.message) : "unknown",
          });
        }),
      ),
      Effect.forkDetach({ startImmediately: true }),
      Effect.asVoid,
    );
  }

  readonly recheckMissingProviders = Effect.fn("ProviderRuntime.recheckMissingProviders")(function* (
    this: ProviderRuntime,
    request: MissingRecheckRequest,
  ) {
    while (this.#missingRecheck) {
      const { forAgent, done } = this.#missingRecheck;
      const status = yield* Deferred.await(done);
      if (!forAgent && !request.forAgent) return status;
    }
    const recheck = { forAgent: request.forAgent === true, done: Deferred.makeUnsafe<AgentStatus>() };
    this.#missingRecheck = recheck;
    const exit = yield* Effect.exit(this.#recheckMissingProviders(request));
    if (this.#missingRecheck === recheck) this.#missingRecheck = null;
    yield* Deferred.done(recheck.done, exit);
    return yield* exit;
  }, Effect.uninterruptible).bind(this);

  readonly recheckMissingForAgent = Effect.fn("ProviderRuntime.recheckMissingForAgent")(function* (
    this: ProviderRuntime,
    providers?: readonly AgentProvider[],
  ) {
    const mayChange = this.#status.providers?.some(
      (row) => RECHECKED_STATES.has(row.state) && !this.#off.has(row.id) && (!providers || providers.includes(row.id)),
    );
    const paused = this.#pausedProvidersToStart(providers);
    const updated = BUILT_IN_PROVIDER_DRIVERS.map(({ id }) => id).filter(
      (provider) =>
        (!providers || providers.includes(provider)) &&
        (this.#programReads.has(provider) || this.#updatedProgram(provider) !== null),
    );
    const stopped = BUILT_IN_PROVIDER_DRIVERS.map(({ id }) => id).filter(
      (provider) =>
        (!providers || providers.includes(provider)) &&
        (this.#signInReads.has(provider) || this.#mayReadStoppedSignIn(provider)),
    );
    if (!mayChange && paused.length === 0 && updated.length === 0 && stopped.length === 0) return;
    if (paused.length > 0) {
      forgetLoginPath();
      forgetWindowsLookups();
    }
    const recheck = yield* Effect.all(
      [
        mayChange ? this.recheckMissingProviders({ providers, forAgent: true }) : Effect.void,
        Effect.forEach(paused, (provider) => this.#startPausedForAgent(provider, providers !== undefined), {
          concurrency: "unbounded",
          discard: true,
        }),
        Effect.forEach(updated, (provider) => this.#readUpdatedProgram(provider), {
          concurrency: "unbounded",
          discard: true,
        }),
        Effect.forEach(stopped, (provider) => this.#readStoppedSignIn(provider), {
          concurrency: "unbounded",
          discard: true,
        }),
      ],
      { concurrency: "unbounded", discard: true },
    ).pipe(Effect.forkDetach({ startImmediately: true }));
    yield* Effect.interruptible(Fiber.await(recheck).pipe(Effect.timeoutOption(AGENT_RECHECK_WAIT_MS)));
  }).bind(this);

  #mayReadStoppedSignIn(provider: AgentProvider): boolean {
    return (
      requireProviderDriver(provider).readsSignInWhileStopped === true &&
      (this.#released.has(provider) || this.signInRequired(provider)) &&
      !this.#clients.has(provider) &&
      !this.#off.has(provider) &&
      !this.#startFailures.has(provider) &&
      !this.#providerRefresh &&
      !this.#providerChanging(provider) &&
      !this.#hooks.isStopping() &&
      Date.now() - (this.#failedSignInReads.get(provider) ?? 0) >= FAILED_SIGN_IN_READ_GAP_MS
    );
  }

  readonly #readStoppedSignIn = Effect.fn("ProviderRuntime.readStoppedSignIn")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    let read = this.#signInReads.get(provider);
    if (!read) {
      read = yield* this.#followStoppedSignIn(provider).pipe(Effect.forkIn(this.#scope));
      this.#signInReads.set(provider, read);
    }
    yield* Fiber.await(read);
    if (this.#signInReads.get(provider) === read) this.#signInReads.delete(provider);
  });

  readonly #followStoppedSignIn = Effect.fn("ProviderRuntime.followStoppedSignIn")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const result = yield* Effect.result(
      Effect.gen({ self: this }, function* () {
        const cli = this.#cli.get(provider) ?? (yield* this.#resolveProviderCli(provider));
        return yield* this.#withShortLivedClient(provider, cli, (client) =>
          client.request("account/read", { refreshToken: false }, accountReadDecoder(provider)),
        );
      }),
    );
    if (Result.isFailure(result)) {
      logger.warn("The sign-in of a stopped provider was not read.", { provider });
      this.#failedSignInReads.set(provider, Date.now());
      return;
    }
    this.#failedSignInReads.delete(provider);
    const signedIn = result.success.account !== null;
    const shownSignedIn = !this.signInRequired(provider) && !this.#ownSignedOut.has(provider);
    if (signedIn === shownSignedIn || !this.#mayReadStoppedSignIn(provider)) return;
    logger.info("The sign-in of a stopped provider changed.", { provider, signedIn });
    if (signedIn || !this.#runsWithoutOwnSignIn(provider))
      return yield* this.ensureProvider(provider).pipe(Effect.ignore);
    this.#forgetUsage(provider);
    this.#setOwnAccount(provider, null);
    this.#setStatus({
      providers: updateProviderStatus(this.#status.providers, provider, {
        state: "available",
        version: this.#cli.get(provider)?.version ?? null,
        message: null,
        email: null,
      }),
    });
  });

  #programOnDisk(provider: AgentProvider): ProgramVersion | null {
    const cli = this.#cli.get(provider);
    if (!cli || !requireProviderDriver(provider).catalog?.listFollowsProgram) return null;
    const fileVersion = filesVersion([cli.executable]);
    return fileVersion === "missing" || fileVersion === "unreadable" ? null : { cli, fileVersion };
  }

  #updatedProgram(provider: AgentProvider): ProgramVersion | null {
    const program = this.#programOnDisk(provider);
    if (!program || this.#relisting.has(provider) || this.#providerChanging(provider) || !this.#canReadModels(provider))
      return null;
    const failed = this.#failedProgramReads.get(provider);
    if (failed?.fileVersion === program.fileVersion)
      return Date.now() - failed.at < FAILED_PROGRAM_READ_GAP_MS ? null : program;
    const listed = [this.#listedPrograms.get(provider), this.#wakeClis.get(provider)].find(
      (known) => known?.cli === program.cli,
    );
    if (!listed) this.#listedPrograms.set(provider, program);
    return !listed || listed.fileVersion === program.fileVersion ? null : program;
  }

  readonly #readUpdatedProgram = Effect.fn("ProviderRuntime.readUpdatedProgram")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    let read = this.#programReads.get(provider);
    if (!read) {
      const program = this.#updatedProgram(provider);
      if (!program) return;
      logger.info("A provider program changed, so OpenBot reads its models for an agent.", { provider });
      read = yield* this.#readProgramModels(provider, program).pipe(Effect.forkIn(this.#scope));
      this.#programReads.set(provider, read);
    }
    yield* Fiber.await(read);
    if (this.#programReads.get(provider) === read) this.#programReads.delete(provider);
  });

  readonly #readProgramModels = Effect.fn("ProviderRuntime.readProgramModels")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    { cli, fileVersion }: ProgramVersion,
  ) {
    this.#relisting.add(provider);
    const ownModels = Effect.suspend(() =>
      this.#clients.has(provider) ? this.#rereadRunningModels(provider) : this.#rereadStoppedProvider(provider, cli),
    ).pipe(Effect.ensuring(Effect.sync(() => this.#releaseRelisting(provider))));
    const [ownListed, accountsListed] = yield* Effect.all(
      [ownModels, this.#rereadAccountModels((id) => id === provider)],
      {
        concurrency: "unbounded",
      },
    );
    if (ownListed && accountsListed) this.#failedProgramReads.delete(provider);
    else this.#failedProgramReads.set(provider, { fileVersion, at: Date.now() });
  });

  #pausedProvidersToStart(named?: readonly AgentProvider[]): AgentProvider[] {
    return (this.#status.providers ?? [])
      .map((row) => row.id)
      .filter((provider) => {
        if (named && !named.includes(provider)) return false;
        if (this.#providerStarts.has(provider)) return Boolean(named) && this.startPausedAfterFailures(provider);
        return this.#mayStartPausedForAgent(provider, named !== undefined);
      });
  }

  #mayStartPausedForAgent(provider: AgentProvider, named: boolean): boolean {
    const gapMs = named ? NAMED_PAUSED_START_GAP_MS : UNNAMED_PAUSED_START_GAP_MS;
    return (
      !this.#hooks.isStopping() &&
      this.startPausedAfterFailures(provider) &&
      !this.#signInOpen(provider) &&
      !this.isReplacingCli(provider) &&
      Date.now() - (this.#agentStartedAt.get(provider) ?? 0) >= gapMs
    );
  }

  readonly #startPausedForAgent = Effect.fn("ProviderRuntime.startPausedForAgent")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    named: boolean,
  ) {
    yield* this.#startEnded(provider);
    const start = Effect.gen({ self: this }, function* () {
      if (!this.#mayStartPausedForAgent(provider, named)) return;
      logger.info("An agent asked for a paused provider, so OpenBot starts it again.", { provider });
      this.#agentStartedAt.set(provider, Date.now());
      this.#agentStartEnds.set(provider, Deferred.makeUnsafe<void>());
      yield* this.#startProvider(provider, {
        preserveCheckErrors: true,
        refreshRuntimeInBackground: true,
        waitForModels: true,
        startTimeoutMs: AGENT_START_TIMEOUT_MS,
        forAgent: true,
      }).pipe(Effect.ignore, Effect.ensuring(Effect.sync(() => this.#agentStartEnds.delete(provider))));
    });
    yield* named ? start : this.#unnamedAgentStarts.withPermits(1)(start);
  });

  readonly #endAgentStart = Effect.fn("ProviderRuntime.endAgentStart")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const end = this.#agentStartEnds.get(provider);
    if (!end) return;
    this.#agentStartedAt.set(provider, Date.now());
    yield* Deferred.succeed(end, undefined);
    yield* this.#startEnded(provider);
  });

  readonly #endStartWait = Effect.fn("ProviderRuntime.endStartWait")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const end = this.#startWaitEnds.get(provider);
    if (!end) return;
    yield* Deferred.succeed(end, undefined);
    yield* this.#startEnded(provider);
  });

  readonly #startEnded = Effect.fn("ProviderRuntime.startEnded")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const start = this.#providerStarts.get(provider);
    if (!start) return;
    yield* Deferred.await(start).pipe(Effect.ignore);
    while (this.#providerStarts.get(provider) === start) yield* Effect.yieldNow;
  });

  #forgetStartFailures(provider: AgentProvider): void {
    this.#startFailures.delete(provider);
    this.#agentStartedAt.delete(provider);
  }

  readonly #recheckMissingProviders = Effect.fn("ProviderRuntime.recheckMissingProviders.run")(function* (
    this: ProviderRuntime,
    { providers, forAgent = false }: MissingRecheckRequest,
  ) {
    if (
      this.#providerRefresh ||
      this.#status.phase === "starting" ||
      this.#status.phase === "restarting" ||
      this.#codexLogin.pending ||
      this.#cliLogin.size > 0 ||
      this.#providerConnectionCommands.size > 0
    )
      return this.status();
    const freshLookups =
      !forAgent ||
      providers !== undefined ||
      Date.now() - this.#missingLookupsForgottenAt >= AGENT_RECHECK_FRESH_LOOKUP_GAP_MS;
    const candidates = (this.#status.providers ?? [])
      .filter(
        (row) =>
          (row.state === "not-installed" || (row.state === "outdated" && freshLookups)) &&
          (!providers || providers.includes(row.id)) &&
          row.id !== "acp" &&
          !this.#off.has(row.id) &&
          !this.#clients.has(row.id) &&
          !this.#providerStarts.has(row.id) &&
          BUILT_IN_PROVIDER_DRIVERS.some((driver) => driver.id === row.id),
      )
      .map(({ id, state }) => ({ id, state }));
    if (candidates.length === 0) return this.status();
    if (freshLookups) {
      forgetLoginPath();
      forgetWindowsLookups();
      this.#missingLookupsForgottenAt = Date.now();
    }
    const changed = yield* Effect.filter(
      candidates,
      ({ id, state }) =>
        this.#resolveProviderCli(id).pipe(
          Effect.as(true),
          Effect.catch((failure) =>
            Effect.succeed(
              state === "not-installed" &&
                !(failure.cause instanceof CodexCliError && failure.cause.code === "missing"),
            ),
          ),
        ),
      { concurrency: 4 },
    );
    const options = { waitForModels: forAgent };
    for (const { id } of changed) {
      if (this.#hooks.isStopping()) break;
      yield* this.refreshProvider(id, options).pipe(Effect.ignore);
    }
    return this.status();
  }).bind(this);

  readonly #startProvider = Effect.fn("ProviderRuntime.startProvider")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    options: {
      notifyReady?: boolean;
      preserveCheckErrors?: boolean;
      refreshRuntimeInBackground?: boolean;
      waitForModels?: boolean;
      startTimeoutMs?: number;
      wake?: boolean;
      quietUnusedFailure?: boolean;
      background?: boolean;
      forAgent?: boolean;
    },
    phase: "starting" | "restarting" = "starting",
  ) {
    if (this.#off.has(provider) || (provider === "acp" && this.#removingCustomRuntime)) return;
    if (!options.forAgent) yield* this.#endAgentStart(provider);
    const pending = this.#providerStarts.get(provider);
    if (pending) return yield* Deferred.await(pending);
    const completion = Deferred.makeUnsafe<void, ProviderOperationFailed>();
    this.#providerStarts.set(provider, completion);
    if (options.background) this.#backgroundStarts.add(provider);
    else recordRestartActivity();
    const wait = this.#startWait(provider);
    if (wait) {
      this.#lateStarts.add(provider);
      const checking = { state: "checking", version: null, message: null } as const;
      const providers = updateProviderStatus(this.#status.providers, provider, checking);
      this.#setStatus(this.#clients.size > 0 ? { providers } : { phase, providers });
    }
    const afterStarts = Effect.sync(() => this.#lateStarts.delete(provider));
    const connect = Effect.suspend(() =>
      wait && this.#hooks.isStopping()
        ? Effect.interrupt
        : this.#connect(phase, [provider], wait ? { ...options, afterStarts } : options),
    );
    const end = Deferred.makeUnsafe<void>();
    if (wait) this.#startWaitEnds.set(provider, end);
    const waited = wait ? Effect.interruptible(Effect.raceFirst(wait, Deferred.await(end))) : Effect.void;
    const exit = yield* Effect.exit(Effect.andThen(waited, connect));
    this.#startWaitEnds.delete(provider);
    this.#lateStarts.delete(provider);
    this.#backgroundStarts.delete(provider);
    yield* Deferred.done(completion, exit);
    if (this.#providerStarts.get(provider) === completion) this.#providerStarts.delete(provider);
    this.#reportNotBack(provider);
    return yield* exit;
  }, Effect.uninterruptible);

  readonly connectProvider = Effect.fn("ProviderRuntime.connectProvider")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    openExternal: (url: string) => Promise<void>,
    region: SignInRegion = "global",
  ) {
    return yield* this.#connectProvider(provider, openExternal, false, region);
  }).bind(this);

  readonly #connectProvider = Effect.fn("ProviderRuntime.connectProvider")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    openExternal: (url: string) => Promise<void>,
    onHost: boolean,
    region: SignInRegion = "global",
  ) {
    const state = () => this.#status.providers?.find((row) => row.id === provider)?.state;
    const before = state();
    yield* this.#endAgentStart(provider);
    this.#forgetStartFailures(provider);
    const start = this.#providerStarts.get(provider);
    yield* this.#endStartWait(provider);
    if (start) yield* Deferred.await(start);
    if (start && this.#clients.has(provider) && this.#accounts.has(provider)) return this.status();
    let waited = false;
    while (this.#providerRefresh) {
      waited = true;
      yield* Deferred.await(this.#providerRefresh).pipe(Effect.ignore);
    }
    if (waited && before !== "available" && before !== "checking" && state() === "available") return this.status();
    if (!start && ["starting", "restarting"].includes(this.#status.phase)) return this.status();
    const signIn = requireProviderDriver(provider).signIn;
    return yield* this.#runProviderConnectionCommand(provider, () =>
      this.#signIn(provider, signIn, openExternal, onHost, region),
    );
  });

  readonly #signIn = Effect.fn("ProviderRuntime.signIn")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    signIn: ReturnType<typeof requireProviderDriver>["signIn"],
    openExternal: (url: string) => Promise<void>,
    onHost: boolean,
    region: SignInRegion,
  ) {
    switch (signIn.kind) {
      case "browser":
        yield* this.#codexLogin.cancel(null);
        yield* this.#codexLogin.startBrowser(openExternal).pipe(toProviderOperationFailed);
        return this.status();
      case "cli-command":
        yield* this.#cancelCliLogin(provider);
        yield* this.#cliLogin
          .start(provider, (cli) =>
            Effect.gen(function* () {
              const browser = signInPageByOpenBot(onHost, signIn.command) ? yield* captureBrowser(openExternal) : {};
              return yield* spawnCliSignIn(cli, signIn.command, region, browser);
            }),
          )
          .pipe(toProviderOperationFailed);
        return this.status();
      case "acp-authenticate": {
        const row = this.#status.providers?.find((status) => status.id === provider);
        const withoutModels = this.#ownWithoutModels(provider);
        const accountRefused =
          (withoutModels ?? row?.message) === sourceText("error.provider.geminiModelsAccountRefused");
        const fresh =
          provider === "antigravity" &&
          ((row?.state === "available" && !withoutModels) || accountRefused) &&
          !this.#credentials.apiKey("antigravity");
        if (fresh && this.#hooks.isProviderBusy(provider)) {
          return yield* new ProviderOperationFailed({
            cause: new Error(sourceText("error.provider.cliBusyReconnect", { provider: agentProviderName(provider) })),
          });
        }
        yield* this.#cancelCliLogin(provider);
        const disposals = this.#disposals;
        const temp = provider === "antigravity" ? antigravityTemp(this.#credentials) : undefined;
        yield* this.#cliLogin
          .start(provider, (cli) => {
            let loggedOut = false;
            return startAcpAuthentication({
              executable: cli.executable,
              argv: signIn.argv,
              env: { ...cliPathEnvironment(cli), ...signIn.env, ...this.#signInVariables(provider) },
              methodId: signIn.methodId,
              timeoutMs: signIn.timeoutMs,
              signInLog: signIn.signInLog,
              folder: signIn.folder,
              ...(fresh
                ? {
                    logout: true,
                    onLoggedOut: () => {
                      loggedOut = true;
                    },
                  }
                : {}),
              privateTemp: temp && { ...temp, provider: agentProviderName(provider) },
              launchProcess: this.#credentials.launchProcess,
              ...(provider === "antigravity" && googleSignInByOpenBot(onHost)
                ? {
                    openSignInPage: {
                      site: "google",
                      open: openExternal,
                      ...(onHost ? { otherDevice: sourceText("error.provider.geminiOtherDeviceUseCode") } : {}),
                    },
                  }
                : {}),
              ...(provider === "devin" && onHost && devinSignInPageRelayed()
                ? { openSignInPage: { site: "devin", open: openExternal } }
                : {}),
            }).pipe(
              Effect.map((login) => ({
                ...login,
                done: login.done.pipe(
                  Effect.onError(() => (loggedOut ? this.#endOwnSignIn(provider, disposals) : Effect.void)),
                ),
              })),
            );
          })
          .pipe(toProviderOperationFailed);
        return this.status();
      }
      case "external":
        return yield* this.#reprobeProvider(provider, { change: "sign-in" });
      case "terminal":
        yield* this.#cancelCliLogin(provider);
        yield* this.#cliLogin
          .start(provider, (cli) => startProviderTerminalLogin(cli, signIn.timeoutMs))
          .pipe(toProviderOperationFailed);
        return this.status();
      case "muse-device": {
        const started = yield* this.#startProviderCode(provider, signIn, false);
        if (started.kind !== "code") return this.status();
        yield* Effect.tryPromise({
          try: () => openExternal(started.verificationUrlComplete ?? started.verificationUrl),
          catch: (cause) => new ProviderOperationFailed({ cause }),
        }).pipe(Effect.tapError(() => this.#cancelCliLogin(provider).pipe(Effect.ignore)));
        return this.status();
      }
    }
  });

  readonly connectProviderAccount = Effect.fn("ProviderRuntime.connectProviderAccount")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    accountId: string | null,
    openExternal: (url: string) => Promise<void>,
  ) {
    yield* providerStep(() => this.requireProviderOn(provider));
    const accounts = yield* this.#requireAccounts(provider);
    const signIn = yield* accounts.connect(provider, accountId, openExternal, false).pipe(toProviderOperationFailed);
    if (accountId === null)
      yield* signIn.ended.pipe(
        Effect.tap((error) =>
          Effect.sync(() => {
            if (error) this.#emitError(`${provider}_account_sign_in_failed`, error);
          }),
        ),
        Effect.forkIn(this.#scope),
      );
    return this.status();
  }).bind(this);

  readonly connectProviderAccountKey = Effect.fn("ProviderRuntime.connectProviderAccountKey")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    accountId: string | null,
    key: string,
  ) {
    yield* providerStep(() => this.requireProviderOn(provider));
    const accounts = yield* this.#requireAccounts(provider);
    yield* accounts.connectKey(provider, accountId, key).pipe(toProviderOperationFailed);
    return this.status();
  }).bind(this);

  readonly signInProviderAccountOnHost = Effect.fn("ProviderRuntime.signInProviderAccountOnHost")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    accountId: string | null,
    openPage: (url: string) => Promise<void>,
    atHost = false,
  ) {
    yield* providerStep(() => this.requireProviderOn(provider));
    const accounts = yield* this.#requireAccounts(provider);
    const error = yield* Effect.acquireUseRelease(
      accounts
        .connect(provider, accountId, openPage, fromAnotherDevice(provider, atHost))
        .pipe(toProviderOperationFailed),
      (signIn) => signIn.ended,
      (signIn, exit) =>
        Exit.hasInterrupts(exit) ? accounts.cancel(provider, signIn.accountId, signIn.signIn) : Effect.void,
    );
    if (error) return yield* new ProviderOperationFailed({ cause: new Error(error) });
  }).bind(this);

  readonly startProviderAccountCodeLogin = Effect.fn("ProviderRuntime.startProviderAccountCodeLogin")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    accountId: string | null,
  ) {
    yield* providerStep(() => this.requireProviderOn(provider));
    const accounts = yield* this.#requireAccounts(provider);
    return yield* accounts.connectWithCode(provider, accountId).pipe(toProviderOperationFailed);
  }).bind(this);

  submitProviderAccountCodeLogin(provider: AgentProvider, accountId: string, code: string): void {
    const accounts = this.#providerAccounts;
    if (!accounts || provider === "acp") throw new Error(sourceText("error.provider.codeLoginNotWaiting"));
    accounts.submitCode(provider, accountId, code);
  }

  providerAccountCodeLoginStatus(provider: AgentProvider, accountId: string): ProviderAccountCodeLoginStatus {
    const accounts = this.#providerAccounts;
    if (accounts && provider !== "acp") return accounts.codeSignInStatus(provider, accountId);
    return {
      result: { error: sourceText("error.provider.accountsUnsupported", { provider: agentProviderName(provider) }) },
    };
  }

  readonly cancelProviderAccountSignIn = Effect.fn("ProviderRuntime.cancelProviderAccountSignIn")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    accountId: string,
  ) {
    const accounts = yield* this.#requireAccounts(provider);
    yield* accounts.cancel(provider, accountId);
    return this.status();
  }).bind(this);

  readonly renameProviderAccount = Effect.fn("ProviderRuntime.renameProviderAccount")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    accountId: string,
    label: string | null,
  ) {
    const accounts = yield* this.#requireAccounts(provider);
    yield* accounts.rename(provider, accountId, label).pipe(toProviderOperationFailed);
    return this.status();
  }).bind(this);

  readonly setProviderAccountPool = Effect.fn("ProviderRuntime.setProviderAccountPool")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    enabled: boolean,
    leftOut: readonly string[],
    strategy?: ProviderAccountPoolStrategy,
  ) {
    const accounts = yield* this.#requireAccounts(provider);
    yield* accounts.setPool(provider, enabled, leftOut, strategy).pipe(toProviderOperationFailed);
    if (!enabled) this.#poolInUse.delete(provider);
    return this.status();
  }).bind(this);

  readonly setLiveVoiceAccount = Effect.fn("ProviderRuntime.setLiveVoiceAccount")(function* (
    this: ProviderRuntime,
    accountId: string | null,
  ) {
    const accounts = yield* this.#requireAccounts("codex");
    yield* accounts.setLiveVoiceAccount(accountId).pipe(toProviderOperationFailed);
    return this.status();
  }).bind(this);

  liveVoiceAccount(): string | null {
    return this.#providerAccounts?.liveVoiceAccount() ?? null;
  }

  accountModelsRevision(): number {
    return this.#providerAccounts?.modelsRevision() ?? 0;
  }

  codexPlanAccountInPlaceOfKey(): string | undefined {
    if (this.#accounts.get("codex")?.type !== "apiKey") return undefined;
    return this.#providerAccounts?.planAccounts("codex")[0];
  }

  otherCodexAccounts(inUse: string): boolean {
    const ownSignIn =
      this.#effectiveProviderRow("codex")?.state === "available" &&
      !this.#ownSignedOut.has("codex") &&
      !this.ownSignInUsesKey("codex");
    const accounts = [
      ...(ownSignIn ? [DEFAULT_PROVIDER_ACCOUNT_ID] : []),
      ...(this.#providerAccounts?.planAccounts("codex") ?? []),
    ];
    return accounts.some((accountId) => accountId !== inUse);
  }

  accountPool(provider: AgentProvider): ProviderAccountPool | null {
    const pool = this.#providerAccounts?.pool(provider);
    if (!pool) return null;
    return {
      leftOut: [...pool.leftOut],
      inUse: this.#poolInUse.get(provider) ?? null,
      ...(pool.strategy ? { strategy: pool.strategy } : {}),
      accountModels: true,
    };
  }

  poolsAccount(provider: AgentProvider, accountId: string | undefined): boolean {
    if (!this.#providerAccounts?.pool(provider)) return false;
    return !accountId || !this.#providerAccounts.planless(provider, accountId);
  }

  remainingForBackground(provider: AgentProvider, accountId: string | undefined, model: string): number | null {
    if (!accountUsageCoversModel(provider, model)) return null;
    const account = this.#providerAccounts?.account(provider, accountId);
    const limit = account
      ? this.#providerAccounts?.recentUsage(account.id)
      : (accountId && accountId !== DEFAULT_PROVIDER_ACCOUNT_ID) ||
          this.#usageReadFailed.has(provider) ||
          this.#usageUnreported.has(provider) ||
          !this.#usageGate(provider).hasRecentReading()
        ? null
        : this.#lastUsage.get(provider);
    if (!limit || limit.readFailed || usageWindowHasReset(limit)) return null;
    const quota = usageQuotaForModel(limit, model);
    if (!quota) return null;
    const windows = [quota.primary, quota.secondary, limit.tertiary].flatMap((window) =>
      window ? [window.usedPercent] : [],
    );
    return windows.length ? Math.max(0, Math.min(100, Math.floor(100 - Math.max(...windows)))) : null;
  }

  keptUsageWindows(provider: AgentProvider, accountId: string | undefined, model: string): AccountUsageWindow[] | null {
    if (!accountUsageCoversModel(provider, model)) return null;
    const account = this.#providerAccounts?.account(provider, accountId);
    const limit = account
      ? this.#providerAccounts?.keptUsage(account.id)
      : (accountId && accountId !== DEFAULT_PROVIDER_ACCOUNT_ID) || this.#usageUnreported.has(provider)
        ? null
        : this.#lastUsage.get(provider);
    const quota = limit && usageQuotaForModel(limit, model);
    if (!limit || !quota) return null;
    const own = (limit.modelWindows ?? []).filter((group) => usageGroupForModel([group], model) !== undefined);
    return [
      quota.primary,
      quota.secondary,
      limit.tertiary,
      ...own.flatMap((group) => [group.primary, group.secondary]),
    ].flatMap((window) => (window ? [window] : []));
  }

  poolStrategy(provider: AgentProvider): ProviderAccountPoolStrategy {
    return this.#providerAccounts?.pool(provider)?.strategy ?? "fillFirst";
  }

  poolMembers(provider: AgentProvider, model: string): PoolCandidate[] {
    const pool = this.#providerAccounts?.pool(provider);
    if (!pool || !this.#providerAccounts) return [];
    const ownSignIn =
      this.#clients.has(provider) || this.#released.has(provider)
        ? this.#effectiveProviderRow(provider)?.state === "available" &&
          !this.#ownSignedOut.has(provider) &&
          !this.ownSignInUsesKey(provider)
        : false;
    const members = [
      ...(ownSignIn
        ? [
            {
              accountId: DEFAULT_PROVIDER_ACCOUNT_ID,
              limit: this.#usageUnreported.has(provider) ? null : (this.#lastUsage.get(provider) ?? null),
              plan: this.#clients.get(provider)?.accountPlan?.() ?? this.#accounts.get(provider)?.planType,
            },
          ]
        : []),
      ...this.#providerAccounts.planAccounts(provider).map((accountId) => ({
        accountId,
        limit: this.#providerAccounts?.keptUsage(accountId) ?? null,
        plan: this.#providerAccounts?.plan(accountId),
      })),
    ].map(({ accountId, limit, plan }) => ({
      accountId,
      freePlan: provider === "codex" && plan === CHATGPT_FREE_PLAN,
      windows: limit ? usageQuotaForModel(limit, model) : undefined,
      namesModels: limit?.groups?.some((group) => group.models.length > 0) === true,
    }));
    const named = members.some((member) => member.namesModels && member.windows !== undefined);
    const candidates = members
      .filter(
        (member) =>
          !pool.leftOut.includes(member.accountId) && !this.#providerAccounts?.removing(provider, member.accountId),
      )
      .filter((member) => !(named && member.namesModels && member.windows === undefined))
      .map(({ accountId, freePlan, windows }) => ({
        accountId,
        reading: windows ? { primary: windows.primary, secondary: windows.secondary } : null,
        ...(freePlan ? { freePlan } : {}),
      }));
    const serving = candidates.filter(
      ({ accountId }) => !this.missingAccountModels(provider, accountId).includes(model),
    );
    return serving.length > 0 ? serving : candidates;
  }

  setPoolInUse(provider: AgentProvider, accountId: string | null): void {
    if ((this.#poolInUse.get(provider) ?? null) === accountId) return;
    this.#poolInUse.set(provider, accountId);
    this.#setStatus({});
  }

  readyPlanAccounts(provider: AgentProvider): string[] {
    return [
      ...(this.#ownSignInIsPlan(provider) ? [DEFAULT_PROVIDER_ACCOUNT_ID] : []),
      ...(this.#providerAccounts?.planAccounts(provider) ?? []),
    ].filter((accountId) => this.accountReady(provider, accountId) && !this.accountRemoving(provider, accountId));
  }

  accountRemoving(provider: AgentProvider, accountId: string): boolean {
    return this.#providerAccounts?.removing(provider, accountId) ?? false;
  }

  setAccountRemoving(provider: AgentProvider, accountId: string, removing: boolean): void {
    this.#providerAccounts?.setRemoving(provider, accountId, removing);
  }

  readPoolUsage(provider: AgentProvider): Effect.Effect<void> {
    return this.usage(undefined, provider).pipe(Effect.ignore);
  }

  readonly removeProviderAccount = Effect.fn("ProviderRuntime.removeProviderAccount")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    accountId: string,
  ) {
    const accounts = yield* this.#requireAccounts(provider);
    this.#inFlightAccountUsage.delete(provider);
    yield* accounts.remove(provider, accountId).pipe(toProviderOperationFailed);
    this.#inFlightAccountUsage.delete(provider);
    if (this.#ownSignedOut.has(provider) && !this.#runsWithoutOwnSignIn(provider)) {
      if (this.#hooks.isProviderBusy(provider)) yield* this.#restartWhenIdle(provider, false);
      else yield* this.#endWithoutAccounts(provider, this.#cli.get(provider)?.version);
    }
    return this.status();
  }, Effect.uninterruptible).bind(this);

  readonly signOutProvider = Effect.fn("ProviderRuntime.signOutProvider")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const accounts = this.#providerAccounts;
    if (!accounts || !ProviderAccounts.signOutCommand(provider))
      return yield* new ProviderOperationFailed({
        cause: new Error(sourceText("error.provider.signOutUnsupported", { provider: agentProviderName(provider) })),
      });
    const codex = requireProviderDriver(provider).signIn.kind === "browser";
    return yield* this.#runProviderConnectionCommand(provider, () =>
      Effect.gen({ self: this }, function* () {
        if (this.#hooks.isProviderBusy(provider)) {
          return yield* new ProviderOperationFailed({
            cause: new ProviderSignOutBusy(this.#signOutBusyText(provider)),
          });
        }
        yield* codex ? this.#codexLogin.cancel(null) : this.#cancelCliLogin(provider);
        const disposals = this.#disposals;
        yield* accounts.signOutDefault(provider).pipe(toProviderOperationFailed);
        this.#endSignInRefusal(provider);
        this.#markSignInFilesSeen(provider);
        this.#firstSignInFailureRechecked.add(provider);
        this.#forgetUsage(provider);
        yield* this.#endSignedOutClient(provider, disposals);
        if (this.#runsWithoutOwnSignIn(provider) && disposals === this.#disposals)
          yield* this.#startProvider(provider, { notifyReady: false, preserveCheckErrors: true }).pipe(Effect.ignore);
        return this.status();
      }),
    );
  }, Effect.uninterruptible).bind(this);

  #signOutBusyText(provider: AgentProvider): string {
    const agents = this.#hooks.busyAgentNames?.(provider) ?? [];
    const label = agentProviderName(provider);
    const named =
      agents.length > SIGN_OUT_BUSY_NAMED_AGENTS ? [...agents.slice(0, SIGN_OUT_BUSY_NAMED_AGENTS), "…"] : agents;
    return agents.length > 0
      ? sourceText("error.provider.signOutBusyAgents", { provider: label, agents: named.join(", ") })
      : sourceText("error.provider.signOutBusyBackground", { provider: label });
  }

  ownSignedOut(provider: AgentProvider): boolean {
    return this.#ownSignedOut.has(provider);
  }

  #ownWithoutModels(provider: AgentProvider): string | null {
    return this.#ownSignedOut.get(provider) ?? null;
  }

  #runsWithoutOwnSignIn(provider: AgentProvider): boolean {
    return provider !== "acp" && this.#providerAccounts?.hasAddedAccounts(provider) === true;
  }

  #setOwnAccount(
    provider: AgentProvider,
    account: NonNullable<AccountReadResult["account"]> | null,
    withoutModels = this.#ownWithoutModels(provider),
  ): void {
    if (account) {
      this.#accounts.set(provider, account);
      this.#ownSignedOut.delete(provider);
      return;
    }
    this.#accounts.delete(provider);
    this.#endSignInRefusal(provider);
    this.#ownSignedOut.set(provider, withoutModels);
  }

  #usesOwnSignIn(agent: AgentSummary): boolean {
    return !this.#providerAccounts?.account(agent.provider, agent.providerAccountId);
  }

  hasProviderKey(provider: AgentProvider): boolean {
    return this.#credentials.apiKey(provider) !== null;
  }

  #ownSignInIsPlan(provider: AgentProvider): boolean {
    if (provider === "claude" || provider === "codex")
      return this.#accounts.get(provider)?.type === PLAN_ACCOUNT_TYPES[provider];
    return !this.hasProviderKey(provider);
  }

  ownSignInUsesKey(provider: AgentProvider): boolean {
    return this.#accounts.get(provider)?.type === CLAUDE_API_KEY_ACCOUNT_TYPE;
  }

  providerKeyChanged(provider: AgentProvider): Effect.Effect<AgentStatus> {
    return (this.#providerAccounts?.keyChanged(provider) ?? Effect.void).pipe(Effect.map(() => this.status()));
  }

  accountModels(provider: AgentProvider, accountId: string | undefined): AgentModelOption[] {
    if (this.#off.has(provider)) return [];
    return this.#providerAccounts?.models(provider, accountId) ?? [];
  }

  missingAccountModels(provider: AgentProvider, accountId: string | undefined): string[] {
    const list = this.#off.has(provider) ? null : this.#providerAccounts?.completeList(provider, accountId);
    if (!list) return [];
    return this.#modelCatalog
      .idsListedBy(provider, list.listedAt + SAME_START_LIST_MS)
      .filter((id) => !list.ids.has(id));
  }

  listedAccountModels(provider: AgentProvider, accountId: string | undefined): AgentModelOption[] | null {
    if (this.#off.has(provider)) return [];
    return this.#providerAccounts?.listedModels(provider, accountId) ?? [];
  }

  agentListedAccountModels(accountId: string): boolean {
    return this.#providerAccounts?.agentListedModels(accountId) ?? false;
  }

  accountReady(provider: AgentProvider, accountId: string): boolean {
    if (this.#off.has(provider)) return false;
    const row = this.#status.providers?.find((status) => status.id === provider);
    if (row?.state !== "available") return false;
    if (provider === "muse" && this.#accounts.get(provider)?.type === "muse-unverified") return false;
    const connected = provider === "acp" ? undefined : this.#providerAccounts?.connected(provider, accountId);
    return connected ?? accountId === DEFAULT_PROVIDER_ACCOUNT_ID;
  }

  startPausedAfterFailures(provider: AgentProvider): boolean {
    return !this.#off.has(provider) && this.#startPaused(provider) && !this.#startWaitsForUser.has(provider);
  }

  hasProviderAccount(provider: AgentProvider, accountId: string): boolean {
    return this.#providerAccounts?.account(provider, accountId) != null;
  }

  #requireAccounts(provider: AgentProvider): Effect.Effect<ProviderAccounts, ProviderOperationFailed> {
    const accounts = this.#providerAccounts;
    if (accounts && provider !== "acp" && ProviderAccounts.support(provider)) return Effect.succeed(accounts);
    return Effect.fail(
      new ProviderOperationFailed({
        cause: new Error(sourceText("error.provider.accountsUnsupported", { provider: agentProviderName(provider) })),
      }),
    );
  }

  readonly signInProviderOnHost = Effect.fn("ProviderRuntime.signInProviderOnHost")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    openPage: (url: string) => Promise<void>,
    atHost = false,
  ) {
    yield* this.#connectProvider(provider, openPage, fromAnotherDevice(provider, atHost));
    const pending =
      requireProviderDriver(provider).signIn.kind === "browser"
        ? this.#codexLogin.settled()
        : this.#cliLogin.settled(provider);
    const signedIn = (yield* pending) ?? (this.#clients.has(provider) && this.#accounts.has(provider));
    if (signedIn) return;
    const message = this.#status.providers?.find((status) => status.id === provider)?.message;
    return yield* new ProviderOperationFailed({
      cause: new Error(
        message ?? sourceText("error.provider.hostSignInEnded", { provider: agentProviderName(provider) }),
      ),
    });
  }).bind(this);

  readonly cancelProviderSignIn = Effect.fn("ProviderRuntime.cancelProviderSignIn")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const browser = requireProviderDriver(provider).signIn.kind === "browser";
    return yield* this.#runProviderConnectionCommand(provider, () =>
      (browser ? this.#codexLogin.cancel(null) : this.#cancelCliLogin(provider)).pipe(Effect.map(() => this.status())),
    );
  }).bind(this);

  readonly startProviderCodeLogin = Effect.fn("ProviderRuntime.startProviderCodeLogin")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    onThisComputer = false,
  ) {
    const codeSignIn = requireProviderDriver(provider).codeSignIn;
    if (!codeSignIn) {
      throw new Error(sourceText("error.provider.noCodeSignIn", { provider: agentProviderName(provider) }));
    }
    yield* this.#endAgentStart(provider);
    yield* this.#endStartWait(provider);
    const start = this.#providerStarts.get(provider);
    if (start) yield* Deferred.await(start);
    return yield* this.#runProviderConnectionCommand(provider, () =>
      this.#startProviderCode(provider, codeSignIn, onThisComputer),
    );
  }).bind(this);

  readonly saveCodexApiKey = Effect.fn("ProviderRuntime.saveCodexApiKey")(function* (
    this: ProviderRuntime,
    apiKey: string,
  ) {
    yield* this.#codexLogin.cancel(null);
    yield* this.#codexLogin.saveApiKey(apiKey).pipe(toProviderOperationFailed);
  }).bind(this);

  readonly #startProviderCode = Effect.fn("ProviderRuntime.startCodeLogin")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    codeSignIn: NonNullable<ReturnType<typeof requireProviderDriver>["codeSignIn"]>,
    onThisComputer: boolean,
  ): Effect.fn.Return<ProviderCodeLoginStart, ProviderOperationFailed> {
    if (codeSignIn.kind === "codex-device") {
      yield* this.#codexLogin.cancel(null);
      return yield* this.#codexLogin.startDevice().pipe(toProviderOperationFailed);
    }
    yield* this.#cancelCliLogin(provider);
    if (codeSignIn.kind === "muse-device") {
      return yield* this.#cliLogin
        .startCode(
          provider,
          (cli) => startMuseDeviceLogin({ cli, timeoutMs: codeSignIn.timeoutMs }),
          codeSignIn.timeoutMs,
        )
        .pipe(toProviderOperationFailed);
    }
    if (codeSignIn.kind === "acp-delegated") {
      const prompt = Deferred.makeUnsafe<CliCodePrompt>();
      return yield* this.#cliLogin
        .startCode(
          provider,
          (cli) =>
            startAcpAuthentication({
              executable: cli.executable,
              argv: codeSignIn.argv,
              env: { ...cliPathEnvironment(cli), ...codeSignIn.env },
              methodId: codeSignIn.methodId,
              timeoutMs: codeSignIn.timeoutMs,
              launchProcess: this.#credentials.launchProcess,
              onSignInUrl: (page, userCode) =>
                Deferred.doneUnsafe(
                  prompt,
                  Effect.succeed(
                    (userCode ? deviceCodePrompt(page, userCode) : null) ?? {
                      flow: "link",
                      verificationUrl: page.href,
                    },
                  ),
                ),
            }).pipe(Effect.map(({ child, done }) => linkSignIn(prompt, child, done))),
          codeSignIn.timeoutMs,
        )
        .pipe(toProviderOperationFailed);
    }
    const signIn = requireProviderDriver(provider).signIn;
    if (onThisComputer && signIn.kind === "cli-command" && capturedLinkSignIn(provider)) {
      return yield* this.#cliLogin
        .startCode(provider, (cli) => startCapturedLinkSignIn(cli, signIn.command), signIn.command.timeoutMs)
        .pipe(toProviderOperationFailed);
    }
    const { command, flow } = codeSignIn;
    const variables = this.#signInVariables(provider);
    return yield* this.#cliLogin
      .startCode(
        provider,
        (cli) =>
          Effect.gen(function* () {
            const argv = typeof command.argv === "function" ? yield* command.argv(cli, "global") : command.argv;
            const env = { ...cliPathEnvironment(cli), ...command.env(cli, "global"), ...variables };
            return yield* startCliCodeLogin({
              flow,
              executable: cli.executable,
              argv,
              env,
              timeoutMs: command.timeoutMs,
              ...(command.closeInput ? { closeInput: true } : {}),
              ...(command.pipedInput ? { pipedInput: true } : {}),
              failureText: command.failureText,
              ...(command.savedSignIn ? { savedSignIn: command.savedSignIn(cli, { ...process.env, ...env }) } : {}),
            });
          }),
        command.timeoutMs,
      )
      .pipe(toProviderOperationFailed);
  }, Effect.uninterruptible);

  submitProviderCodeLogin(provider: AgentProvider, code: string): AgentStatus {
    this.#cliLogin.submit(provider, code);
    return this.status();
  }

  readonly cancelProviderCodeLogin = Effect.fn("ProviderRuntime.cancelCodeLogin")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const codeSignIn = requireProviderDriver(provider).codeSignIn;
    if (!codeSignIn) return this.status();
    return yield* this.#runProviderConnectionCommand(provider, () =>
      Effect.gen({ self: this }, function* () {
        if (codeSignIn.kind === "codex-device") yield* this.#codexLogin.cancel(null);
        else yield* this.#cancelCliLogin(provider);
        return this.status();
      }),
    );
  }).bind(this);

  #customProviderSignInMessage(provider: AgentProvider): string | null {
    const count =
      provider === "opencode" ? customProvidersOn(this.#credentials.customProviders, "opencode")().length : 0;
    return count > 0 ? openCodeSignInMessage(count) : null;
  }

  readonly waitForProviderStart = Effect.fn("ProviderRuntime.waitForProviderStart")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    if (this.#firstLaunchStart?.provider === provider) yield* Deferred.await(this.#firstLaunchStart.ended);
    const start = this.#providerStarts.get(provider);
    if (start) yield* Deferred.await(start).pipe(Effect.ignore);
  }).bind(this);

  readonly reloadCustomProviderConfig = Effect.fn("ProviderRuntime.reloadCustomProviderConfig")(function* (
    this: ProviderRuntime,
    harness: CustomProviderHarness,
  ): Effect.fn.Return<CustomProviderRestart> {
    this.#environmentReloadPending.delete(harness);
    this.#environmentReloadWaitsSince.delete(harness);
    this.#endpointWaitShown.delete(harness);
    if (!this.#clients.has(harness)) {
      this.#changesSinceExit.delete(harness);
      if (this.#released.has(harness))
        yield* this.ensureProvider(harness).pipe(Effect.ignore, Effect.forkIn(this.#scope));
      else if (this.#waitsForEndpoint(harness)) {
        yield* this.#startProvider(harness, { preserveCheckErrors: true }).pipe(
          Effect.ignore,
          Effect.forkIn(this.#scope),
        );
        return "restarted";
      }
      return "not-running";
    }
    if (this.#hooks.isProviderBusy(harness)) {
      this.#environmentReloadPending.add(harness);
      return "skipped-busy";
    }
    const result = yield* Effect.result(
      this.#runProviderConnectionCommand(harness, () => this.#reprobeWithNewEndpoints(harness)),
    );
    if (Result.isFailure(result) && this.#hooks.isProviderBusy(harness)) {
      this.#environmentReloadPending.add(harness);
      return "skipped-busy";
    }
    if (Result.isFailure(result)) yield* this.#wakeReleasedProvider(harness);
    return "restarted";
  }, Effect.uninterruptible).bind(this);

  readonly #reprobeWithNewEndpoints = Effect.fn("ProviderRuntime.reprobeWithNewEndpoints")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    this.#countActivation(provider);
    return yield* this.#reprobeProvider(provider, { releaseOldClientOnFailure: true });
  });

  readonly #wakeReleasedProvider = Effect.fn("ProviderRuntime.wakeReleasedProvider")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    if (this.#clients.has(provider) || !this.#released.has(provider)) return;
    yield* this.ensureProvider(provider).pipe(Effect.ignore, Effect.forkIn(this.#scope));
  });

  #waitsForEndpoint(harness: CustomProviderHarness): boolean {
    return (
      !this.#off.has(harness) &&
      this.signInRequired(harness) &&
      !this.#cliLogin.has(harness) &&
      !this.#providerConnectionCommands.has(harness) &&
      customProvidersOn(this.#credentials.customProviders, harness)().length > 0
    );
  }

  readonly reloadAgentEnvironment = Effect.fn("ProviderRuntime.reloadAgentEnvironment")(function* (
    this: ProviderRuntime,
  ) {
    yield* Effect.forEach(SPAWN_ENVIRONMENT_PROVIDERS, (provider) => this.#reloadAgentEnvironment(provider), {
      concurrency: "unbounded",
      discard: true,
    });
  }).bind(this);

  readonly #reloadAgentEnvironment = Effect.fn("ProviderRuntime.reloadEnvironmentForProvider")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    if (this.#off.has(provider)) return;
    this.#environmentReloadPending.delete(provider);
    const waitingSince = this.#environmentReloadWaitsSince.get(provider) ?? Date.now();
    this.#environmentReloadWaitsSince.delete(provider);
    if (!this.#clients.has(provider)) {
      this.#changesSinceExit.delete(provider);
      return;
    }
    if (this.#hooks.isProviderBusy(provider) || this.#holdsBackgroundWork(provider, waitingSince)) {
      this.#environmentReloadPending.add(provider);
      this.#environmentReloadWaitsSince.set(provider, waitingSince);
      this.#showEndpointWait(provider);
      return;
    }
    this.#endpointWaitShown.delete(provider);
    const endpointHarness = isCustomProviderHarness(provider);
    const result = yield* Effect.result(
      this.#runProviderConnectionCommand(provider, () =>
        endpointHarness ? this.#reprobeWithNewEndpoints(provider) : this.#reprobeProvider(provider),
      ),
    );
    if (Result.isFailure(result) && this.#hooks.isProviderBusy(provider)) this.#environmentReloadPending.add(provider);
    else if (Result.isFailure(result) && endpointHarness) yield* this.#wakeReleasedProvider(provider);
  }, Effect.uninterruptible);

  readonly reloadCustomAgents = Effect.fn("ProviderRuntime.reloadCustomAgents")(function* (this: ProviderRuntime) {
    this.#customAgentsReloadPending = false;
    const result = yield* this.#reloadCustomAgents();
    if (result === "skipped-busy") this.#customAgentsReloadPending = true;
    return result;
  }, Effect.uninterruptible).bind(this);

  readonly #reloadCustomAgents = Effect.fn("ProviderRuntime.reloadCustomAgentProcess")(function* (
    this: ProviderRuntime,
  ): Effect.fn.Return<CustomProviderRestart, ProviderOperationFailed> {
    if (!this.#clients.has("acp")) {
      this.#changesSinceExit.delete("acp");
      if (savedCustomAgents(this.#credentials).length === 0) return "not-running";
      if (this.#released.has("acp")) {
        yield* this.ensureProvider("acp").pipe(Effect.ignore, Effect.forkIn(this.#scope));
        return "not-running";
      }
      yield* this.refreshProvider("acp").pipe(toProviderOperationFailed);
      return this.#clients.has("acp") ? "restarted" : "not-running";
    }
    if (this.#hooks.isProviderBusy("acp")) return "skipped-busy";
    const result = yield* Effect.result(
      this.#runProviderConnectionCommand("acp", () =>
        this.#reprobeProvider("acp", { models: { provider: "acp", firstReadMs: CUSTOM_AGENTS_FIRST_LIST_MS } }),
      ),
    );
    if (Result.isFailure(result)) {
      if (this.#hooks.isProviderBusy("acp")) return "skipped-busy";
      if (savedCustomAgents(this.#credentials).length === 0) yield* this.#stopProviderClient("acp");
    }
    return "restarted";
  }, Effect.uninterruptible);

  withCustomAgentRuntimeRemoval<T>(
    operation: () => Effect.Effect<T, ProviderOperationFailed>,
  ): Effect.Effect<T, ProviderOperationFailed> {
    return this.#runProviderConnectionCommand(
      "acp",
      () =>
        Effect.gen({ self: this }, function* () {
          this.#removingCustomRuntime = true;
          this.#replacingCli.add("acp");
          this.#hooks.onProviderHeld?.("acp");
          recordRestartActivity();
          return yield* Effect.gen({ self: this }, function* () {
            yield* this.#endAgentStart("acp");
            const start = this.#providerStarts.get("acp");
            if (start) yield* Deferred.await(start).pipe(Effect.ignore);
            for (const pending of this.#confinedStarts.values()) yield* Deferred.await(pending).pipe(Effect.ignore);
            if (this.#hooks.isProviderBusy("acp"))
              return yield* new ProviderOperationFailed({
                cause: new Error(sourceText("error.provider.registryRemoveBusy")),
              });
            yield* this.#stopProviderClient("acp");
            return yield* operation();
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                this.#removingCustomRuntime = false;
                this.#replacingCli.delete("acp");
                this.#hooks.onProviderResumed("acp");
              }),
            ),
          );
        }),
      false,
    );
  }

  readonly #stopProviderClient = Effect.fn("ProviderRuntime.stopProviderClient")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    this.#changesSinceExit.delete(provider);
    const client = this.#clients.get(provider);
    if (client) {
      yield* providerStep(() => {
        this.#clients.delete(provider);
        this.#cli.delete(provider);
        this.#accounts.delete(provider);
        this.#ownSignedOut.delete(provider);
        this.#conversation.unloadClientThreads(client);
      });
      yield* client.stop().pipe(Effect.catch(() => Effect.void));
      yield* this.#hooks.onClientStopped(client);
    }
    yield* Effect.forEach(
      [...this.#confined].filter(([, confined]) => confined.client.provider === provider && !confined.client.onRunner),
      ([key, confined]) => this.#stopConfined(key, confined),
      { concurrency: "unbounded", discard: true },
    );
    yield* this.#stopAccountHistoryReads(provider);
  }, Effect.uninterruptible);

  changeProviderCredential(
    provider: AgentProvider,
    change: () => Effect.Effect<void, ProviderOperationFailed>,
  ): Effect.Effect<AgentStatus, ProviderOperationFailed> {
    return this.#runProviderConnectionCommand(provider, () => this.#changeCredential(provider, change));
  }

  readonly #changeCredential = Effect.fn("ProviderRuntime.changeCredential")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    change: () => Effect.Effect<void, ProviderOperationFailed>,
  ) {
    yield* this.#endAgentStart(provider);
    yield* this.#endStartWait(provider);
    const start = this.#providerStarts.get(provider);
    if (start) yield* Deferred.await(start);
    if (this.#hooks.isProviderBusy(provider)) {
      if (this.keyChangesDuringTurns(provider)) return yield* this.#changeKeyDuringTurns(provider, change);
      return yield* new ProviderOperationFailed({
        cause: new Error(sourceText("error.provider.cliBusyRetry", { provider: agentProviderName(provider) })),
      });
    }
    const choosesFirstKey = this.#choosesFirstKey(provider);
    this.#replacingCli.add(provider);
    this.#hooks.onProviderHeld?.(provider);
    recordRestartActivity();
    yield* change().pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          this.#replacingCli.delete(provider);
          this.#hooks.onProviderResumed(provider);
        }),
      ),
    );
    if (choosesFirstKey && this.hasProviderKey(provider)) yield* this.#clearEndedSignIn(provider);
    this.#countActivation(provider);
    this.#forgetUsage(provider);
    return yield* this.#reprobeProvider(provider, { releaseOldClientOnFailure: true });
  }, Effect.uninterruptible);

  keyChangesDuringTurns(provider: AgentProvider): boolean {
    return provider === "claude" && this.#clients.has(provider);
  }

  #choosesFirstKey(provider: AgentProvider): boolean {
    return (
      provider === "claude" &&
      !this.hasProviderKey(provider) &&
      (this.signInRequired(provider) || this.#ownSignedOut.has(provider))
    );
  }

  readonly #changeKeyDuringTurns = Effect.fn("ProviderRuntime.changeKeyDuringTurns")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    change: () => Effect.Effect<void, ProviderOperationFailed>,
  ) {
    const choosesFirstKey = this.#choosesFirstKey(provider);
    const ownUsedKey = this.ownSignInUsesKey(provider);
    yield* change();
    const hasKey = this.hasProviderKey(provider);
    const client = this.#clients.get(provider);
    if (client) this.#clientCredentialSettings.set(client, this.#credentialSettings(provider));
    if (ownUsedKey) this.#forgetUsage(provider);
    if (ownUsedKey && !hasKey) this.#setOwnAccount(provider, null);
    if (choosesFirstKey && hasKey) {
      yield* this.#clearEndedSignIn(provider);
      if (client && this.#clients.get(provider) === client) yield* this.#refreshAccount(provider, client);
    }
    this.#setStatus({});
    if (hasKey ? choosesFirstKey : ownUsedKey) yield* this.#restartWhenIdle(provider, false);
    return this.status();
  });

  readonly #clearEndedSignIn = Effect.fn("ProviderRuntime.clearEndedSignIn")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const accounts = this.#providerAccounts;
    if (!accounts) return;
    yield* this.#resolveProviderCli(provider).pipe(
      Effect.flatMap((cli) =>
        this.#signInEnded(provider, cli).pipe(
          Effect.flatMap((ended) => (ended ? accounts.signOutDefault(provider, cli) : Effect.void)),
        ),
      ),
      Effect.catch((failure) =>
        Effect.sync(() =>
          logger.warn("Could not clear the ended sign-in of a provider.", {
            provider,
            message: shortenDiagnostic(
              this.#redactMcp(failure.cause instanceof Error ? failure.cause.message : String(failure.cause)),
            ),
          }),
        ),
      ),
    );
  });

  #signInEnded(provider: AgentProvider, cli: AgentCliInfo): Effect.Effect<boolean, ProviderOperationFailed> {
    return this.#authenticateClient(provider, cli, { startTimeoutMs: this.#longStartWaitMs(provider) }).pipe(
      Effect.flatMap(({ client }) => client.stop().pipe(Effect.ignore, Effect.as(false))),
      Effect.catch((failure) =>
        failure.cause instanceof ProviderSignInError && failure.cause.message === this.#noAccountMessage(provider)
          ? Effect.succeed(true)
          : Effect.fail(failure),
      ),
    );
  }

  readonly #releaseClientWithOldCredential = Effect.fn("ProviderRuntime.releaseClientWithOldCredential")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const client = this.#clients.get(provider);
    if (!client || this.#hooks.isProviderBusy(provider)) return;
    logger.info("Stopped a provider CLI that still uses the previous credential.", { provider });
    yield* this.#releaseClient(provider, client);
  });

  syncBundledExecutables(executables: BundledProviderExecutables): void {
    this.#bundledExecutables = { ...executables };
  }

  updateProviderCli(
    provider: AgentProvider,
    install: () => Effect.Effect<string, ProviderOperationFailed>,
    signal: AbortSignal,
    onWait: () => void,
    keepsWorkingCopy = false,
  ): Effect.Effect<AgentStatus, ProviderOperationFailed> {
    return this.#updateProviderCliWhenIdle(provider, install, signal, onWait, keepsWorkingCopy).pipe(
      Effect.ensuring(Effect.sync(() => this.#endUpdateWhenIdle(provider))),
    );
  }

  readonly #updateProviderCliWhenIdle = Effect.fn("ProviderRuntime.updateCliWhenIdle")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    install: () => Effect.Effect<string, ProviderOperationFailed>,
    signal: AbortSignal,
    onWait: () => void,
    keepsWorkingCopy: boolean,
  ) {
    const waitingSince = Date.now();
    while (true) {
      yield* this.#awaitIdleForUpdate(provider, signal, onWait, waitingSince);
      const status = yield* this.#runProviderConnectionCommand(
        provider,
        () => this.#updateProviderCli(provider, install, keepsWorkingCopy, waitingSince),
        false,
      );
      if (status) return status;
    }
  });

  readonly #awaitIdleForUpdate = Effect.fn("ProviderRuntime.awaitIdleForUpdate")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    signal: AbortSignal,
    onWait: () => void,
    waitingSince: number,
  ) {
    let waitShown = false;
    while (true) {
      if (signal.aborted) return yield* new ProviderOperationFailed({ cause: signal.reason });
      if (this.#hooks.isStopping())
        return yield* new ProviderOperationFailed({ cause: new Error(sourceText("error.provider.closing")) });
      const busy = this.#hooks.isProviderBusy(provider);
      if (!busy && !this.#holdsBackgroundWork(provider, waitingSince)) return;
      if (!waitShown && !this.#updatesWhenIdle.has(provider)) onWait();
      waitShown = true;
      if (busy) {
        if (!this.#updatesWhenIdle.has(provider)) {
          this.#updatesWhenIdle.add(provider);
          recordRestartActivity();
        }
      } else if (this.#updatesWhenIdle.delete(provider)) this.#hooks.onProviderResumed(provider);
      yield* Effect.sleep(PROVIDER_RESTART_POLL_MS);
    }
  });

  #endUpdateWhenIdle(provider: AgentProvider): void {
    if (!this.#updatesWhenIdle.delete(provider)) return;
    if (this.#restartsWhenIdle.get(provider) && this.#hooks.isProviderBusy(provider)) {
      this.cancelProviderRestart(provider);
      this.#environmentReloadPending.add(provider);
    }
    this.#hooks.onProviderResumed(provider);
  }

  readonly #updateProviderCli = Effect.fn("ProviderRuntime.updateCli")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    install: () => Effect.Effect<string, ProviderOperationFailed>,
    keepsWorkingCopy: boolean,
    waitingSince: number,
  ) {
    yield* providerStep(() => this.#requireCliUsed(provider));
    const off = this.#off.has(provider);
    yield* this.#endAgentStart(provider);
    const start = this.#providerStarts.get(provider);
    if (start) yield* Deferred.await(start);
    const realtimeLimitZero = sourceText("error.provider.realtimeLimitZero");
    const stoppedByLimit = this.#status.providers?.find((row) => row.id === provider)?.message === realtimeLimitZero;
    if (stoppedByLimit && (yield* providerStep(hasZeroRealtimeLimit)))
      return yield* new ProviderOperationFailed({ cause: new Error(realtimeLimitZero) });
    const previousVersion = this.#cli.get(provider)?.version ?? null;
    const previousExecutable = this.#bundledExecutables[provider];
    const firstInstall = yield* providerStep(
      () => !previousExecutable || !statSync(previousExecutable, { throwIfNoEntry: false }),
    );
    const wasAvailable = this.#status.providers?.find((row) => row.id === provider)?.state === "available";
    const workingCli = wasAvailable && !this.#ownSignedOut.has(provider) ? this.#cli.get(provider) : undefined;
    let installed = false;
    const replaced = yield* Effect.acquireUseRelease(
      providerStep(() => {
        if ((provider === "codex" && this.#codexLogin.pending) || this.#cliLogin.has(provider))
          throw new Error(sourceText("error.provider.cliSigningIn", { provider: agentProviderName(provider) }));
        if (this.#hooks.isProviderBusy(provider) || this.#holdsBackgroundWork(provider, waitingSince)) return false;
        this.#updatesWhenIdle.delete(provider);
        if (!off) this.#setProviderConnectionState(provider, false);
        this.#replacingCli.add(provider);
        this.#hooks.onProviderHeld?.(provider);
        recordRestartActivity();
        return true;
      }),
      (idle) =>
        Effect.gen({ self: this }, function* () {
          if (!idle) return false;
          const executable = yield* install();
          installed = true;
          forgetWindowsLookups();
          this.#bundledExecutables[provider] = executable;
          const cli = yield* this.#resolveProviderCli(provider, { preferInstalled: false, requireOn: !off });
          if (cli.source !== "managed" || cli.executable !== executable)
            return yield* new ProviderOperationFailed({
              cause: new Error(
                sourceText(
                  isWindowsBlockedCopy(executable) ? "error.provider.windowsBlocked" : "error.provider.cliSelectFailed",
                ),
              ),
            });
          if (!off) yield* this.#reloadProviderCli(provider, cli, firstInstall, keepsWorkingCopy, workingCli);
          this.cancelProviderRestart(provider);
          this.#environmentReloadPending.delete(provider);
          this.#environmentReloadWaitsSince.delete(provider);
          this.#endpointWaitShown.delete(provider);
          this.#installedFallback.delete(provider);
          if (this.#installedChosen.delete(provider))
            yield* this.#saveInstalledChoice(provider, false).pipe(
              Effect.catch(() => Effect.sync(() => logger.warn("The provider CLI choice did not save.", { provider }))),
            );
          return true;
        }).pipe(
          Effect.catch((error) =>
            Effect.gen({ self: this }, function* () {
              const installedIsOnlyCopy = installed && firstInstall;
              if (!installedIsOnlyCopy) {
                if (previousExecutable === undefined) delete this.#bundledExecutables[provider];
                else this.#bundledExecutables[provider] = previousExecutable;
              }
              const cause = error.cause;
              const blocked = cause instanceof Error && cause.message === sourceText("error.provider.windowsBlocked");
              const keptRuns = this.#clients.has(provider);
              const triesEarlier = blocked && keepsWorkingCopy;
              const keepsCurrent = triesEarlier && (yield* this.#earlierCliWorks(provider, firstInstall));
              const earlierRow = triesEarlier ? this.#status.providers?.find((row) => row.id === provider) : undefined;
              const failure = new Error(
                keepsCurrent
                  ? sourceText("error.provider.windowsBlockedUpdate", { provider: agentProviderName(provider) })
                  : sourceText("error.provider.cliUpdateFailed", {
                      provider: agentProviderName(provider),
                      reason:
                        cause instanceof Error && matchingSourceKeys(cause.message).length > 0
                          ? redactText(cause.message)
                          : sourceText("error.provider.tryAgain"),
                    }),
                { cause },
              );
              if (!off && (!keepsCurrent || keptRuns))
                this.#setProviderConnectionFailure(
                  provider,
                  failure,
                  previousVersion ?? earlierRow?.version,
                  installed,
                  !installed && wasAvailable,
                );
              return yield* new ProviderOperationFailed({ cause: failure });
            }),
          ),
        ),
      (idle) =>
        Effect.sync(() => {
          if (!idle) return;
          this.#replacingCli.delete(provider);
          this.#hooks.onProviderResumed(provider);
        }),
    );
    if (!replaced) return null;
    for (const driver of BUILT_IN_PROVIDER_DRIVERS) {
      if (driver.cliProvider !== provider || this.#off.has(driver.id)) continue;
      yield* (
        this.#clients.has(driver.id) ? this.#restartWhenIdle(driver.id, false) : this.#reprobeProvider(driver.id)
      ).pipe(Effect.ignore);
    }
    return this.status();
  }, Effect.uninterruptible);

  readonly #earlierCliWorks = Effect.fn("ProviderRuntime.earlierCliWorks")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    usesInstalledCli: boolean,
  ) {
    if (usesInstalledCli) this.#installedFallback.add(provider);
    if (this.#clients.has(provider) || this.#off.has(provider)) return true;
    yield* this.#connect("starting", [provider], {
      preserveCheckErrors: true,
      notifyReady: false,
      quietWindowsBlock: true,
    }).pipe(Effect.ignore);
    const state = this.#status.providers?.find((row) => row.id === provider)?.state;
    return state === "available" || state === "sign-in-required" || this.#restartTimers.has(provider);
  }, Effect.uninterruptible);

  clientForAgent(agent: AgentSummary): AgentClient | null {
    const confined = this.#confined.get(ownProcessKey(agent));
    if (confined) {
      confined.lastUsed = Date.now();
      return confined.client;
    }
    return this.#ownProcessFor(agent) ? null : this.clientFor(agent.provider);
  }

  sessionHistoryEnvironments(provider: AgentProvider): SessionHistoryEnvironment[] {
    return this.sessionHistoryAccounts(provider).map(({ environment }) => environment);
  }

  sessionHistoryAccounts(
    provider: AgentProvider,
  ): Array<{ accountId: string | null; environment: SessionHistoryEnvironment }> {
    const shared: SessionHistoryEnvironment = {
      ...process.env,
      ...(isProviderEnvironmentProvider(provider) ? (this.#credentials.providerEnvironment?.(provider) ?? {}) : {}),
    };
    const accounts = this.#providerAccounts?.homeEnvironments(provider) ?? [];
    return [
      { accountId: null, environment: shared },
      ...accounts.map(({ accountId, environment }) => ({ accountId, environment: { ...shared, ...environment } })),
    ];
  }

  readonly withAccountHistoryClient = Effect.fn("ProviderRuntime.withAccountHistoryClient")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    accountId: string,
    read: (client: AgentClient) => Effect.Effect<void>,
  ) {
    const accounts = this.#providerAccounts;
    const account = accounts?.account(provider, accountId);
    const cli = this.#cli.get(provider);
    if (!accounts || !account || !cli || this.#off.has(provider)) return;
    const running = [...this.#confined.values()].find(
      (confined) =>
        confined.client.provider === provider && confined.accountId === account.id && confined.client.running,
    );
    if (running) return yield* read(running.client);
    const stop = Deferred.makeUnsafe<void>();
    const ended = Deferred.makeUnsafe<void>();
    this.#accountHistoryReads.set(account.id, { provider, stop, ended });
    yield* Effect.acquireUseRelease(
      this.#authenticateClient(provider, cli, {
        accountEnvironment: accounts.environment(account),
        startTimeoutMs: this.#longStartWaitMs(provider),
        interruptibleStart: true,
      }),
      ({ client }) => read(client),
      ({ client }) =>
        client.stop().pipe(Effect.ignore, Effect.andThen(this.#hooks.onClientStopped(client).pipe(Effect.ignore))),
    ).pipe(
      Effect.raceFirst(Deferred.await(stop)),
      Effect.ensuring(
        Effect.suspend(() => {
          this.#accountHistoryReads.delete(account.id);
          return Deferred.succeed(ended, undefined);
        }),
      ),
    );
  }).bind(this);

  #stopAccountHistoryReads(provider: AgentProvider, accountId?: string): Effect.Effect<void> {
    return Effect.suspend(() =>
      Effect.forEach(
        [...this.#accountHistoryReads].filter(
          ([id, history]) => history.provider === provider && (accountId === undefined || id === accountId),
        ),
        ([, { stop, ended }]) => Deferred.succeed(stop, undefined).pipe(Effect.andThen(Deferred.await(ended))),
        { discard: true },
      ),
    );
  }

  lastCompactionMode(agent: AgentSummary): AgentClient["contextCompaction"] | undefined {
    return this.#compactionModes.get(agent.provider);
  }

  historyClientForAgent(agent: AgentSummary): AgentClient | null {
    const provider = agent.provider;
    if (agent.runnerId) return this.#confined.get(ownProcessKey(agent))?.client ?? null;
    const account = this.#providerAccounts?.account(provider, agent.providerAccountId);
    if (!account) return this.clientFor(provider);
    const confined = this.#confined.get(ownProcessKey(agent));
    return confined?.accountId === account.id ? confined.client : null;
  }

  runsOnOwnProcess(agent: AgentSummary): boolean {
    const key = ownProcessKey(agent);
    return Boolean(agent.runnerId) || this.#confined.has(key) || this.#confinedStarts.has(key);
  }

  restartPending(provider: AgentProvider): boolean {
    const restartsSoon = this.#restartTimers.has(provider) && !this.#backgroundRetries.has(provider);
    return restartsSoon || this.#restarting.has(provider) || this.#providerStarts.has(provider);
  }

  #reportNotBack(provider: AgentProvider): void {
    if (this.#hooks.isStopping() || this.#clients.has(provider) || this.restartPending(provider)) return;
    this.#hooks.onProviderNotBack?.(provider);
  }

  readonly stopAgentProcess = Effect.fn("ProviderRuntime.stopAgentProcess")(function* (
    this: ProviderRuntime,
    agentId: string,
  ) {
    for (const key of this.#confinedStarts.keys())
      if (isProcessOfAgent(key, agentId)) yield* this.#awaitConfinedStart(key);
    for (const [key, confined] of [...this.#confined])
      if (confined.agentId === agentId) yield* this.#stopConfined(key, confined);
    for (const key of [...this.#gitHubWithheld.keys()])
      if (isProcessOfAgent(key, agentId)) this.#gitHubWithheld.delete(key);
  }, Effect.uninterruptible).bind(this);

  readonly releaseAgentProcess = Effect.fn("ProviderRuntime.releaseAgentProcess")(function* (
    this: ProviderRuntime,
    agent: AgentSummary,
  ) {
    const key = ownProcessKey(agent);
    const confined = this.#confined.get(key);
    if (!confined || confined.client.canReleaseProcess?.() === false || this.#confinedBusy(confined)) return;
    yield* this.#stopConfined(key, confined).pipe(Effect.ignore);
  }, Effect.uninterruptible).bind(this);

  readonly #awaitConfinedStart = Effect.fn("ProviderRuntime.awaitConfinedStart")(function* (
    this: ProviderRuntime,
    key: string,
  ) {
    for (let pending = this.#confinedStarts.get(key); pending; pending = this.#confinedStarts.get(key)) {
      const currentStart = pending;
      yield* Deferred.await(currentStart).pipe(Effect.ignore);
    }
  });

  requireReadyClientForAgent(agent: AgentSummary): AgentClient {
    const provider = agent.provider;
    if (provider === "acp" && this.#removingCustomRuntime)
      throw new Error(sourceText("error.provider.registryRemoveBusy"));
    if (!this.#confined.has(ownProcessKey(agent)) && !this.#ownProcessFor(agent))
      return this.requireReadyClient(provider);
    const client = this.clientForAgent(agent);
    if (!client)
      throw new Error(sourceText("error.provider.noAgentProcess", { provider: agentProviderName(provider) }));
    return client;
  }

  startsOwnProcess(agent: AgentSummary): boolean {
    return this.#ownProcessFor(agent) !== null && !this.#confined.has(ownProcessKey(agent));
  }

  agentClientCurrent(agent: AgentSummary): boolean {
    if (this.#withholdsGitHub(agent) !== this.#shouldWithholdGitHub(agent)) return false;
    const current = this.#confined.get(ownProcessKey(agent));
    if (!current) return true;
    const own = this.#ownProcessFor(agent);
    return own !== null && current.keys.settings === this.#ownProcessKeys(agent.provider, own).settings;
  }

  agentClientRunning(agent: AgentSummary): boolean {
    const provider = agent.provider;
    if (!agent.runnerId && !this.#clients.has(provider)) return false;
    const own = this.#ownProcessFor(agent);
    const current = this.#confined.get(ownProcessKey(agent));
    return own === null || current?.keys.settings === this.#ownProcessKeys(provider, own).settings;
  }

  runningAgentClient(agent: AgentSummary): AgentClient | null {
    if (!this.agentClientRunning(agent)) return null;
    const provider = agent.provider;
    return this.#ownProcessFor(agent)
      ? (this.#confined.get(ownProcessKey(agent))?.client ?? null)
      : (this.#clients.get(provider) ?? null);
  }

  reloadPending(provider: AgentProvider): boolean {
    return this.#environmentReloadPending.has(provider);
  }

  runnerCli(provider: AgentProvider): AgentCliInfo | null {
    const state = this.#status.providers?.find((row) => row.id === provider)?.state;
    return state === "available" ? (this.#cli.get(provider) ?? null) : null;
  }

  runningExecutables(): string[] {
    const shared = Array.from(this.#clients.keys()).flatMap((provider) => this.#cli.get(provider)?.executable ?? []);
    return [
      ...shared,
      ...[...this.#confined.values()].flatMap(({ client, executable }) => (client.onRunner ? [] : [executable])),
    ];
  }

  readonly ensureAgentClient = Effect.fn("ProviderRuntime.ensureAgentClient")(function* (
    this: ProviderRuntime,
    agent: AgentSummary,
    otherWorkRuns: () => boolean = () => this.#hooks.isAgentBusy(agent.id),
  ) {
    const provider = agent.provider;
    if (!agent.runnerId) yield* this.#readySharedClient(agent);
    const key = ownProcessKey(agent);
    for (;;) {
      yield* this.#awaitConfinedStart(key);
      if (provider === "acp" && this.#removingCustomRuntime)
        return yield* new ProviderOperationFailed({
          cause: new Error(sourceText("error.provider.registryRemoveBusy")),
        });
      yield* checkAgentFolders(agent);
      this.#gitHubWithheld.set(key, this.#shouldWithholdGitHub(agent));
      const own = this.#ownProcessFor(agent);
      const current = this.#confined.get(key);
      const keys = own ? this.#ownProcessKeys(provider, own) : null;
      if (
        current &&
        keys &&
        current.keys.settings === keys.settings &&
        (current.keys.process === keys.process || otherWorkRuns()) &&
        !(yield* this.#mustReplace(current.client)) &&
        !this.#confinedHoldsRetiredMcpServers(agent.id, current.client)
      ) {
        current.lastUsed = Date.now();
        return current.client;
      }
      if (current) {
        yield* this.#stopConfined(key, current);
        continue;
      }
      if (!own || !keys) return yield* providerStep(() => this.requireReadyClient(provider));
      if (this.#confinedStarts.has(key)) continue;
      const completion = Deferred.makeUnsafe<AgentClient, ProviderOperationFailed>();
      this.#confinedStarts.set(key, completion);
      const exit = yield* Effect.exit(
        own.runnerId ? this.#startOnRunner(agent, own.runnerId, keys) : this.#startConfined(agent, own, keys),
      );
      yield* Deferred.done(completion, exit);
      if (this.#confinedStarts.get(key) === completion) this.#confinedStarts.delete(key);
      return yield* exit;
    }
  }, Effect.uninterruptible).bind(this);

  readonly #readySharedClient = Effect.fn("ProviderRuntime.readySharedClient")(function* (
    this: ProviderRuntime,
    agent: AgentSummary,
  ) {
    const provider = agent.provider;
    const shared = this.#clients.get(provider);
    if (
      shared &&
      !this.#providerInUse(provider, agent.id) &&
      (yield* this.#mustReplace(shared)) &&
      this.#clients.get(provider) === shared &&
      !this.#providerInUse(provider, agent.id)
    ) {
      logger.info("Replaced a provider CLI that still runs a stopped turn.", { provider });
      yield* this.#releaseClient(provider, shared);
    }
    yield* this.ensureProvider(provider);
    if (this.#ownWithoutModels(provider) && this.#usesOwnSignIn(agent)) yield* this.#readOwnModelsAgain(provider);
    const withoutModels = this.#ownWithoutModels(provider);
    if (withoutModels && !geminiRefusedAccount(withoutModels) && this.#usesOwnSignIn(agent))
      return yield* new ProviderOperationFailed({ cause: new Error(withoutModels) });
    if (this.#ownSignedOut.has(provider) && this.#usesOwnSignIn(agent))
      return yield* new ProviderOperationFailed({
        cause: new ProviderSignInError({
          message: this.#hooks.signedOutText?.(agent) ?? this.#ownSignedOutMessage(provider),
        }),
      });
  }, Effect.uninterruptible);

  #mustReplace(client: AgentClient): Effect.Effect<boolean> {
    return client.replaceForNextTurn?.(this.#conversation.clientThreads(client)) ?? Effect.succeed(false);
  }

  #countActivation(provider: AgentProvider, change: SharedProcessChange = "settings"): void {
    this.#activations.set(provider, (this.#activations.get(provider) ?? 0) + 1);
    if (change === "settings") this.#settingsChanges.set(provider, (this.#settingsChanges.get(provider) ?? 0) + 1);
    if (change === "sign-in") this.#signInChanges.set(provider, (this.#signInChanges.get(provider) ?? 0) + 1);
    this.#changesSinceExit.delete(provider);
    this.#providerAccounts?.providerRestarted(provider);
  }

  #knownChange(provider: AgentProvider, change: SharedProcessChange): SharedProcessChange {
    const settingsWait =
      this.#restartsWhenIdle.has(provider) ||
      this.#environmentReloadPending.has(provider) ||
      (provider === "acp" && this.#customAgentsReloadPending);
    return settingsWait ? "settings" : change;
  }

  #replacementChange(provider: AgentProvider, change: SharedProcessChange = "settings"): SharedProcessChange {
    const sinceExit = this.#clients.has(provider) ? change : (this.#changesSinceExit.get(provider) ?? "settings");
    return sinceExit === "settings" ? "settings" : this.#knownChange(provider, change);
  }

  #noteSignInAfterExit(provider: AgentProvider): void {
    if (this.#changesSinceExit.get(provider) === "process") this.#changesSinceExit.set(provider, "sign-in");
  }

  #shouldWithholdGitHub(agent: AgentSummary): boolean {
    return (
      agentProviderDescriptor(agent.provider).workspaceEnforcement === "confined-process" &&
      this.#hooks.withholdsGitHub?.(agent.id) === true
    );
  }

  #withholdsGitHub(agent: AgentSummary): boolean {
    return this.#gitHubWithheld.get(ownProcessKey(agent)) ?? this.#shouldWithholdGitHub(agent);
  }

  #ownProcessFor(agent: AgentSummary): OwnProcess | null {
    const provider = agent.provider;
    if (agent.runnerId) return { runnerId: agent.runnerId };
    const confined =
      workspaceAccessEnforced(agent) && agentProviderDescriptor(provider).workspaceEnforcement === "confined-process";
    const account = this.#providerAccounts?.account(provider, agent.providerAccountId) ?? null;
    const withholdsGitHub = this.#withholdsGitHub(agent);
    if (!confined && !account && !withholdsGitHub) return null;
    return {
      ...(confined
        ? {
            confinement: {
              writableRoots: workspaceWritableRoots(agent, this.#hooks.sharedRoot()),
              excludedFolders: workspaceExcludedFolders(agent),
            },
          }
        : {}),
      ...(account ? { account } : {}),
      ...(withholdsGitHub ? { withholdsGitHub } : {}),
    };
  }

  #ownProcessKeys(provider: AgentProvider, own: OwnProcess): OwnProcessKeys {
    if (own.runnerId) return { process: own.runnerId, settings: JSON.stringify([provider, own.runnerId]) };
    const cli = this.#cli.get(provider);
    return {
      process: JSON.stringify([cli?.executable ?? null, cli?.version ?? null, this.#activations.get(provider) ?? 0]),
      settings: JSON.stringify([
        provider,
        this.#settingsChanges.get(provider) ?? 0,
        own.account ? null : (this.#signInChanges.get(provider) ?? 0),
        own.confinement?.writableRoots ?? null,
        own.confinement?.excludedFolders ?? null,
        own.account?.id ?? null,
        own.withholdsGitHub === true,
      ]),
    };
  }

  readonly #readOwnModelsAgain = Effect.fn("ProviderRuntime.readOwnModelsAgain")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const shared = this.#clients.get(provider);
    const cli = this.#cli.get(provider);
    if (cli && !this.#providerChanging(provider)) {
      const candidate = yield* this.#authenticateClient(provider, cli, {
        startTimeoutMs: this.#longStartWaitMs(provider),
      }).pipe(
        Effect.catch((failure) => {
          const { cause } = failure;
          if (cause instanceof ProviderWithoutModelsError) this.#setOwnWithoutModels(provider, cause.message);
          else if (cause instanceof ProviderSignInError && cause.message === this.#noAccountMessage(provider))
            this.#setOwnWithoutModels(provider, null);
          else return Effect.fail(failure);
          return Effect.succeed(null);
        }),
      );
      if (candidate)
        yield* this.#activateProviderClient(provider, candidate.client, cli, candidate.account, {
          notifyReady: false,
          keepsAgentProcesses: true,
          isCurrent: () => {
            const current = this.#clients.get(provider);
            return (current === shared || current === candidate.client) && !this.#providerChanging(provider);
          },
        }).pipe(toProviderOperationFailed);
    }
  }, Effect.uninterruptible);

  readonly #startConfined = Effect.fn("ProviderRuntime.startConfined")(function* (
    this: ProviderRuntime,
    agent: AgentSummary,
    own: OwnProcess,
    keys: OwnProcessKeys,
  ) {
    const { id: agentId, provider } = agent;
    const cli = this.#cli.get(provider);
    if (!cli)
      return yield* new ProviderOperationFailed({
        cause: new Error(sourceText("error.provider.cliNotReady", { provider: agentProviderName(provider) })),
      });
    if (own.account && !this.#providerAccounts?.supported(provider))
      return yield* new ProviderOperationFailed({
        cause: new Error(sourceText("error.provider.accountsUnsupported", { provider: agentProviderName(provider) })),
      });
    const disposals = this.#disposals;
    const accountEnvironment = own.account ? this.#providerAccounts?.environment(own.account) : undefined;
    const generation = own.account ? (this.#providerAccounts?.agentGeneration(own.account.id) ?? 0) : 0;
    const { client, account: signedIn } = yield* this.#authenticateClient(provider, cli, {
      startTimeoutMs: this.#longStartWaitMs(provider),
      agentId,
      ...(own.confinement ? { confinement: own.confinement } : {}),
      ...(accountEnvironment ? { accountEnvironment } : {}),
    }).pipe(
      Effect.mapError((failure) => {
        const cause = failure.cause;
        if (
          !own.account ||
          !(cause instanceof ProviderSignInError) ||
          cause.message !== this.#noAccountMessage(provider)
        )
          return failure;
        const message = this.#providerAccounts?.foundSignedOut(own.account);
        return message ? new ProviderOperationFailed({ cause: new ProviderSignInError({ message }) }) : failure;
      }),
    );
    if (disposals !== this.#disposals || this.#hooks.isStopping()) {
      yield* client.stop().pipe(Effect.catch(() => Effect.void));
      return yield* new ProviderOperationFailed({
        cause: new Error(
          sourceText("error.provider.stoppedBeforeAgentProcess", { provider: agentProviderName(provider) }),
        ),
      });
    }
    this.#confined.set(ownProcessKey(agent), {
      agentId,
      client,
      keys,
      executable: cli.executable,
      accountId: own.account?.id ?? null,
      lastUsed: Date.now(),
    });
    this.#compactionModes.set(provider, client.contextCompaction ?? "unsupported");
    logger.info("Started an agent's own provider process.", {
      provider,
      agentId,
      confined: own.confinement !== undefined,
      account: own.account !== undefined,
      withholdsGitHub: own.withholdsGitHub === true,
    });
    if (own.account && this.#providerAccounts)
      yield* this.#providerAccounts.agentStarted(own.account, client, signedIn, generation, cli.version);
    yield* this.#evictExcessIdleConfined(ownProcessKey(agent));
    return client;
  }, Effect.uninterruptible);

  readonly #startOnRunner = Effect.fn("ProviderRuntime.startOnRunner")(function* (
    this: ProviderRuntime,
    agent: AgentSummary,
    runnerId: string,
    keys: OwnProcessKeys,
  ) {
    const { provider } = agent;
    const runners = this.#credentials.runners;
    if (!runners) return yield* new ProviderOperationFailed({ cause: new Error(sourceText("error.runner.removed")) });
    const disposals = this.#disposals;
    const launch = yield* runners.launch(runnerId, provider, agent).pipe(toProviderOperationFailed);
    const { client } = yield* this.#authenticateClient(provider, launch.cli, {
      startTimeoutMs: this.#longStartWaitMs(provider),
      agentId: agent.id,
      runner: launch,
    });
    if (disposals !== this.#disposals || this.#hooks.isStopping()) {
      yield* client.stop().pipe(Effect.ignore);
      return yield* new ProviderOperationFailed({
        cause: new Error(
          sourceText("error.provider.stoppedBeforeAgentProcess", { provider: agentProviderName(provider) }),
        ),
      });
    }
    this.#confined.set(ownProcessKey(agent), {
      agentId: agent.id,
      client,
      keys,
      executable: launch.cli.executable,
      accountId: runAccountOf(agent).accountId,
      lastUsed: Date.now(),
    });
    logger.info("Started an agent process on a runner.", { provider, agentId: agent.id });
    return client;
  }, Effect.uninterruptible);

  #canEvictConfined(key: string, confined: ConfinedClient, now: number): boolean {
    if (confined.client.onRunner || this.#confinedStarts.has(key)) return false;
    if (confined.client.canReleaseProcess?.() === false) return false;
    if (this.#confinedBusy(confined)) return false;
    return now - confined.lastUsed >= MIN_CONFINED_IDLE_EVICTION_MS;
  }

  readonly #evictExcessIdleConfined = Effect.fn("ProviderRuntime.evictExcessIdleConfined")(function* (
    this: ProviderRuntime,
    excludeKey: string | null,
  ) {
    const now = Date.now();
    const idle: Array<[string, ConfinedClient]> = [];
    for (const [key, confined] of this.#confined) {
      if (key === excludeKey) continue;
      if (!this.#canEvictConfined(key, confined, now)) continue;
      idle.push([key, confined]);
    }
    if (idle.length <= MAX_IDLE_CONFINED_PROCESSES) return;
    idle.sort((left, right) => left[1].lastUsed - right[1].lastUsed);
    const excess = idle.length - MAX_IDLE_CONFINED_PROCESSES;
    for (let index = 0; index < excess; index += 1) {
      const entry = idle[index];
      if (!entry) continue;
      const [key, confined] = entry;
      if (this.#confined.get(key) !== confined || !this.#canEvictConfined(key, confined, Date.now())) continue;
      logger.info("Stopped an excess idle Workspace only provider process.", {
        provider: confined.client.provider,
        agentId: confined.agentId,
      });
      yield* this.#stopConfined(key, confined);
    }
  }, Effect.uninterruptible);

  readonly #stopConfined = Effect.fn("ProviderRuntime.stopConfined")(function* (
    this: ProviderRuntime,
    key: string,
    confined: ConfinedClient,
  ) {
    yield* providerStep(() => {
      if (this.#confined.get(key) === confined) this.#confined.delete(key);
      this.#conversation.unloadClientThreads(confined.client);
    });
    yield* confined.client.stop().pipe(Effect.catch(() => Effect.void));
    yield* this.#hooks.onClientStopped(confined.client);
  }, Effect.uninterruptible);

  #handleConfinedExit(client: AgentClient, error: Error, lowMemoryStop: string | null): boolean {
    const entry = [...this.#confined].find(([, confined]) => confined.client === client);
    if (!entry) return false;
    const [key, confined] = entry;
    const { agentId } = confined;
    const lostNoWork = client.onRunner === true && !this.#confinedBusy(confined);
    this.#confined.delete(key);
    if (this.#hooks.isStopping()) return true;
    Effect.runFork(client.stop().pipe(Effect.ignore, Effect.forkIn(this.#scope)));
    this.#conversation.unloadClientThreads(client);
    Effect.runFork(
      this.#hooks
        .onAgentClientLost(agentId, client, lowMemoryStop, (agent) => ownProcessKey(agent) === key)
        .pipe(Effect.forkIn(this.#scope)),
    );
    if (!lostNoWork)
      this.#emitProviderError(client.provider, "exited", new Error(this.#redactMcp(error.message)), agentId);
    return true;
  }

  isReplacingCli(provider: AgentProvider): boolean {
    return (
      this.#replacingCli.has(provider) ||
      (this.#restartsWhenIdle.has(provider) && !this.#restartsKeepingTurns.has(provider))
    );
  }

  readonly restartProviderWhenIdle = Effect.fn("ProviderRuntime.restartProviderWhenIdle")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    return yield* this.#restartWhenIdle(provider, true);
  }).bind(this);

  readonly restartForRetiredMcpServers = Effect.fn("ProviderRuntime.restartForRetiredMcpServers")(function* (
    this: ProviderRuntime,
  ) {
    for (const [provider, client] of [...this.#clients])
      if (client.holdsRetiredMcpServers?.() === true) yield* this.restartProviderWhenIdle(provider);
  }).bind(this);

  agentProcessHoldsRetiredMcpServers(agent: AgentSummary): boolean {
    return this.#confined.get(ownProcessKey(agent))?.client.holdsRetiredMcpServers?.() === true;
  }

  #confinedBusy({ agentId, client }: ConfinedClient): boolean {
    const runs = this.#hooks.isAgentClientBusy?.(agentId, client) ?? this.#hooks.isAgentBusy(agentId);
    return runs || this.#hooks.isAgentStarting?.(agentId, client.provider) === true;
  }

  #confinedHoldsRetiredMcpServers(agentId: string, client: AgentClient): boolean {
    return client.holdsRetiredMcpServers?.() === true && !this.#hooks.isAgentBusy(agentId);
  }

  readonly #restartWhenIdle = Effect.fn("ProviderRuntime.restartWhenIdle")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    holdsTurns: boolean,
  ) {
    if (this.#restartsWhenIdle.has(provider)) {
      if (holdsTurns && this.#restartsKeepingTurns.delete(provider)) {
        this.#hooks.onProviderHeld?.(provider);
        this.#setStatus({});
      }
      return this.status();
    }
    this.#tryInstalledCliAgain(provider);
    this.#forgetStartFailures(provider);
    if (!this.#clients.has(provider)) {
      if (this.#released.has(provider)) {
        yield* this.ensureProvider(provider).pipe(Effect.ignore);
        return this.status();
      }
      return yield* this.refreshProvider(provider).pipe(toProviderOperationFailed);
    }
    yield* providerStep(() => {
      this.#restartsWhenIdle.set(provider, null);
      this.#restartWaitsSince.set(provider, Date.now());
      if (holdsTurns) this.#hooks.onProviderHeld?.(provider);
      else this.#restartsKeepingTurns.add(provider);
      recordRestartActivity();
      this.#setStatus({});
    });
    yield* this.#checkRestartWhenIdle(provider);
    return this.status();
  }).bind(this);

  readonly spawnSettingsChanged = Effect.fn("ProviderRuntime.spawnSettingsChanged")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    yield* providerStep(() => this.#countActivation(provider));
    return yield* this.restartProviderWhenIdle(provider);
  }).bind(this);

  readonly startSettingsChanged = Effect.fn("ProviderRuntime.startSettingsChanged")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    yield* providerStep(() => this.#countActivation(provider));
    return yield* this.#restartWhenIdle(provider, false);
  }).bind(this);

  readonly chooseInstalledCli = Effect.fn("ProviderRuntime.chooseInstalledCli")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    installed: boolean,
  ) {
    yield* providerStep(() => this.requireProviderOn(provider));
    if (provider === "opencode" && this.#released.has(provider))
      yield* this.ensureProvider(provider).pipe(Effect.ignore);
    this.#installedFallback.delete(provider);
    this.#copyFallback.delete(provider);
    if (installed) this.#copyChosen.delete(provider);
    else if (provider === "opencode") this.#copyChosen.add(provider);
    if (installed !== this.#installedChosen.has(provider)) {
      if (installed && provider === "codex") {
        yield* this.#saveCodexWithoutToolHost([]);
        setCodexWithoutToolHost([]);
      }
      yield* this.#saveInstalledChoice(provider, installed);
      if (installed) this.#installedChosen.add(provider);
      else this.#installedChosen.delete(provider);
    }
    return yield* this.restartProviderWhenIdle(provider);
  }).bind(this);

  cancelProviderRestart(provider: AgentProvider): AgentStatus {
    const timer = this.#restartsWhenIdle.get(provider);
    if (!timer) return this.status();
    clearTimeout(timer);
    this.#endRestartWhenIdle(provider);
    return this.status();
  }

  readonly #checkRestartWhenIdle = Effect.fn("ProviderRuntime.checkRestartWhenIdle")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ): Effect.fn.Return<void> {
    if (!this.#restartsWhenIdle.has(provider)) return;
    const waiting =
      this.#status.phase !== "ready" ||
      this.#hooks.isProviderBusy(provider) ||
      (this.#restartsKeepingTurns.has(provider) &&
        this.#holdsBackgroundWork(provider, this.#restartWaitsSince.get(provider) ?? 0)) ||
      this.#providerStarts.has(provider) ||
      this.#providerConnectionCommands.has(provider) ||
      this.#replacingCli.has(provider) ||
      this.#cliLogin.has(provider) ||
      (provider === "codex" && this.#codexLogin.pending);
    if (waiting) {
      if (this.#hooks.isProviderBusy(provider) && !this.#restartsKeepingTurns.has(provider)) {
        this.#hooks.releasePersonWaits?.(provider);
        yield* this.#hooks.endDroppedTurns?.(provider) ?? Effect.void;
        if (!this.#restartsWhenIdle.has(provider)) return;
      }
      const timer = setTimeout(
        () => Effect.runFork(this.#checkRestartWhenIdle(provider).pipe(Effect.forkIn(this.#scope))),
        PROVIDER_RESTART_POLL_MS,
      );
      timer.unref();
      this.#restartsWhenIdle.set(provider, timer);
      return;
    }
    this.#restartsWhenIdle.set(provider, null);
    const keptTurns = this.#restartsKeepingTurns.delete(provider);
    if (keptTurns) this.#hooks.onProviderHeld?.(provider);
    const disposals = this.#disposals;
    yield* this.#runProviderConnectionCommand(provider, () =>
      this.#clients.has(provider) ? this.#reprobeProvider(provider).pipe(Effect.asVoid) : Effect.void,
    ).pipe(
      Effect.match({ onSuccess: () => true, onFailure: () => !this.#hooks.isProviderBusy(provider) }),
      Effect.flatMap((done) => {
        if (disposals !== this.#disposals || !this.#restartsWhenIdle.has(provider)) return Effect.void;
        if (done) return Effect.sync(() => this.#endRestartWhenIdle(provider));
        if (keptTurns) {
          this.#restartsKeepingTurns.add(provider);
          this.#hooks.onProviderResumed(provider);
        }
        return this.#checkRestartWhenIdle(provider);
      }),
      Effect.forkIn(this.#scope),
    );
  });

  #endRestartWhenIdle(provider: AgentProvider): void {
    this.#restartsWhenIdle.delete(provider);
    this.#restartWaitsSince.delete(provider);
    this.#restartsKeepingTurns.delete(provider);
    this.#setStatus({});
    this.#hooks.onProviderResumed(provider);
  }

  requireReadyClient(provider: AgentProvider): AgentClient {
    if (provider === "acp" && this.#removingCustomRuntime)
      throw new Error(sourceText("error.provider.registryRemoveBusy"));
    const client = this.clientFor(provider);
    if (!client || this.#status.phase !== "ready") {
      throw new Error(
        this.#status.message ?? sourceText("error.provider.cliNotReady", { provider: agentProviderName(provider) }),
      );
    }
    return client;
  }

  readonly completeCodexLogin = Effect.fn("ProviderRuntime.completeCodexLogin")(function* (
    this: ProviderRuntime,
    params: unknown,
    source: AgentClient,
    decode: (params: unknown) => AccountLoginCompletedResult,
  ) {
    const decoded = yield* Effect.result(providerStep(() => decode(params)));
    if (Result.isFailure(decoded)) return yield* this.#codexLogin.failUnverified();
    yield* this.#runProviderConnectionCommand("codex", () => this.#codexLogin.complete(decoded.success, source));
  }).bind(this);

  setComputerUseCapability(computerUse: CapabilityState): void {
    this.#setStatus({ capabilities: { ...this.#status.capabilities, computerUse } });
  }

  applyPushedUsage(source: AgentClient, params: unknown): void {
    const provider = source.provider;
    const account = provider === "claude" ? this.#clientAccount(source) : null;
    if (account) {
      const accountPushed = pushedUsageLimit(provider, params);
      if (accountPushed) this.#providerAccounts?.applyPushedUsage(account, source, accountPushed);
      return;
    }
    if (this.#clients.get(provider) !== source || this.#codexRoutesToOpenai.get(source)?.routesToOpenai === false)
      return;
    const pushed = pushedUsageLimit(provider, params);
    if (!pushed) return;
    this.#modelUsage.forget(releasedUsageKey(provider, ""));
    this.#lastCodexRateLimits.delete(source);
    const kept = this.#lastUsage.get(provider);
    const limit = {
      ...kept,
      id: provider,
      primary: pushed.primary ?? kept?.primary ?? null,
      secondary: pushed.secondary ?? kept?.secondary ?? null,
      ...(pushed.creditsAvailable === undefined ? {} : { creditsAvailable: pushed.creditsAvailable }),
    };
    this.#usageUnreported.delete(provider);
    this.#usageReadFailed.delete(provider);
    this.#lastUsage.set(provider, limit);
    this.#noteCredits(source, limit);
    this.#emitOwnUsage();
  }

  #emitOwnUsage(): void {
    const shown = (item: AgentProvider) =>
      !this.#usageUnreported.has(item) && (this.#clients.has(item) || this.#released.has(item));
    const limits = [...new Set([...this.#lastUsage.keys(), ...this.#usageReadFailed.keys()])]
      .filter(shown)
      .flatMap((item) => this.#keptOrFailedUsage(item) ?? []);
    if (limits.length > 0) this.#emit({ type: "usage-changed", usage: structuredClone({ limits }) });
  }

  #noteCredits(client: AgentClient, limit: AccountUsage["limits"][number] | undefined): void {
    const available = limit?.creditsAvailable;
    if (available === undefined || this.#creditsAvailable.get(client) === available) return;
    this.#creditsAvailable.set(client, available);
    this.#emit({ type: "usage-credits-changed" });
  }

  readonly refreshUsageAfterLimit = Effect.fn("ProviderRuntime.refreshUsageAfterLimit")(function* (
    this: ProviderRuntime,
    source: AgentClient,
  ) {
    if (!agentProviderDescriptor(source.provider).reportsUsage) return;
    this.#modelUsage.forget(releasedUsageKey(source.provider, ""));
    this.#lastCodexRateLimits.delete(source);
    const accountId = this.#clientAccount(source)?.id;
    if (accountId) this.#providerAccounts?.forgetModelUsage(accountId);
    const client = this.#clients.get(source.provider);
    if (client) this.#lastCodexRateLimits.delete(client);
    if (!client || this.#usageLimitRefreshes.has(client)) return;
    this.#usageLimitRefreshes.add(client);
    yield* this.#refreshUsage(client, undefined, false).pipe(
      Effect.tap((usage) =>
        Effect.sync(() => {
          if (usage.limits.length === 0) return;
          if (defaultUsageModel(source.provider) !== undefined) this.#usageGate(source.provider).reset();
          this.#emit({ type: "usage-changed", usage });
        }),
      ),
      Effect.ignore,
      Effect.ensuring(Effect.sync(() => this.#usageLimitRefreshes.delete(client))),
      Effect.forkIn(this.#scope),
    );
  }).bind(this);

  runningClients(): AgentClient[] {
    return [...this.#clients.values(), ...[...this.#confined.values()].map((confined) => confined.client)];
  }

  readonly dispose = Effect.fn("ProviderRuntime.dispose")(function* (this: ProviderRuntime) {
    this.#disposals += 1;
    for (const timer of this.#restartTimers.values()) clearTimeout(timer);
    this.#restartTimers.clear();
    this.#backgroundRetries.clear();
    this.#unreachableServices.clear();
    for (const provider of [...this.#signInRechecks.keys()]) this.#endSignInRecheck(provider);
    for (const timer of this.#restartsWhenIdle.values()) if (timer) clearTimeout(timer);
    this.#restartsWhenIdle.clear();
    this.#restartsKeepingTurns.clear();
    if (this.#idleCheck) clearInterval(this.#idleCheck);
    this.#idleCheck = null;
    if (this.#signInCheck) clearInterval(this.#signInCheck);
    this.#signInCheck = null;
    this.#signInFiles.clear();
    this.#signInFileRechecks.clear();
    this.#modelFiles.clear();
    this.#released.clear();
    this.#notFoundWithoutShell.clear();
    const loginClient = this.#codexLogin.dispose();
    const stopCliLogins = this.#cliLogin.dispose();
    this.#providerConnectionCommands.clear();
    yield* stopCliLogins;
    const clients = [...this.runningClients(), ...(loginClient ? [loginClient] : [])];
    this.#clients.clear();
    this.#confined.clear();
    yield* Scope.close(this.#scope, Exit.void);
    return clients;
  }, Effect.uninterruptible).bind(this);

  markStopped(): void {
    this.#setStatus({ phase: "stopped", message: null });
  }

  readonly #runProviderConnectionCommand = Effect.fn("ProviderRuntime.connectionCommand")(function* <T>(
    this: ProviderRuntime,
    provider: AgentProvider,
    command: () => Effect.Effect<T, ProviderOperationFailed>,
    requireOn = true,
  ) {
    if (requireOn) yield* providerStep(() => this.requireProviderOn(provider));
    const previous = this.#providerConnectionCommands.get(provider);
    const completion = Deferred.makeUnsafe<void, ProviderOperationFailed>();
    this.#providerConnectionCommands.set(provider, completion);
    recordRestartActivity();
    if (previous) yield* Deferred.await(previous).pipe(Effect.ignore);
    const exit = yield* Effect.exit(
      Effect.gen({ self: this }, function* () {
        if (requireOn) yield* providerStep(() => this.requireProviderOn(provider));
        return yield* Effect.suspend(command);
      }),
    );
    yield* Deferred.done(completion, Exit.asVoid(exit));
    if (this.#providerConnectionCommands.get(provider) === completion)
      this.#providerConnectionCommands.delete(provider);
    return yield* exit;
  }, Effect.uninterruptible);

  readonly #refreshProviders = Effect.fn("ProviderRuntime.refreshProviders")(function* (
    this: ProviderRuntime,
    automatic: boolean,
  ) {
    yield* Effect.forEach(
      BUILT_IN_PROVIDER_DRIVERS.filter((driver) => !this.#off.has(driver.id)),
      (driver) =>
        this.#runProviderConnectionCommand(driver.id, () =>
          driver.signIn.kind === "browser" ? this.#codexLogin.settleForRefresh() : this.#cancelCliLogin(driver.id),
        ).pipe(toProviderOperationFailed),
      { concurrency: "unbounded", discard: true },
    );

    const activeClients = [...this.#clients];
    if (activeClients.length > 0) {
      let providers = this.#status.providers;
      for (const [provider] of activeClients) {
        providers = updateProviderStatus(providers, provider, {
          state: "checking",
          version: this.#cli.get(provider)?.version ?? null,
          message: null,
          email: this.#accounts.get(provider)?.email ?? null,
          checkError: null,
        });
      }
      this.#setStatus(providers === undefined ? {} : { providers });
    }
    yield* Effect.forEach(activeClients, ([provider, client]) => this.#refreshAccount(provider, client), {
      concurrency: "unbounded",
      discard: true,
    });

    const providers = BUILT_IN_PROVIDER_DRIVERS.map((driver) => driver.id).filter((provider) => {
      if (this.#off.has(provider) || this.#lateStarts.has(provider)) return false;
      if (!automatic) return true;
      if (provider === "copilot" && this.signInRequired(provider)) return false;
      return !this.#startPaused(provider);
    });
    yield* this.#connectTogether(providers, automatic);
    return this.status();
  }, Effect.uninterruptible);

  readonly #connectTogether = Effect.fn("ProviderRuntime.connectTogether")(function* (
    this: ProviderRuntime,
    candidates: AgentProvider[],
    quietUnusedFailure: boolean,
    stillNeeded: (provider: AgentProvider) => boolean = () => true,
  ) {
    yield* Effect.forEach(candidates, (provider) => this.#endAgentStart(provider), {
      concurrency: "unbounded",
      discard: true,
    });
    const pendingStarts = () => candidates.flatMap((provider) => this.#providerStarts.get(provider) ?? []);
    for (let pending = pendingStarts(); pending.length > 0; pending = pendingStarts()) {
      yield* Effect.forEach(pending, (start) => Deferred.await(start).pipe(Effect.ignore), {
        concurrency: "unbounded",
        discard: true,
      });
    }
    const providers = candidates.filter(stillNeeded);
    if (providers.length === 0) return;
    const starting = providers.filter((provider) => !this.#clients.has(provider));
    for (const provider of starting) this.#resetRestarts(provider);
    const completion = Deferred.makeUnsafe<void, ProviderOperationFailed>();
    for (const provider of starting) this.#providerStarts.set(provider, completion);
    const exit = yield* Effect.exit(
      this.#connect("starting", providers, {
        preserveCheckErrors: true,
        refreshRuntimeInBackground: true,
        quietUnusedFailure,
      }),
    );
    yield* Deferred.done(completion, exit);
    for (const provider of starting)
      if (this.#providerStarts.get(provider) === completion) this.#providerStarts.delete(provider);
    for (const provider of starting) this.#reportNotBack(provider);
    yield* exit;
  }, Effect.uninterruptible);

  readonly #refreshAccount = Effect.fn("ProviderRuntime.refreshAccount")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    client: AgentClient,
  ) {
    const result = yield* Effect.result(
      Effect.gen({ self: this }, function* () {
        const account = yield* client
          .request("account/read", { refreshToken: false }, accountReadDecoder(provider), 5_000)
          .pipe(toProviderOperationFailed);
        if (this.#clients.get(provider) !== client) return;
        const endsWhenIdle =
          this.#ownSignedOut.has(provider) &&
          (this.#restartsWhenIdle.has(provider) || this.#hooks.isProviderBusy(provider));
        if (account.account || this.#runsWithoutOwnSignIn(provider) || endsWhenIdle) {
          const value = account.account;
          if (value) yield* providerStep(() => requireProviderDriver(provider).validateAccount?.(value));
          if (!value && !this.#ownSignedOut.has(provider)) this.#forgetUsage(provider);
          this.#setOwnAccount(provider, value);
          this.#setStatus({
            providers: updateProviderStatus(this.#status.providers, provider, {
              state: "available",
              version: this.#cli.get(provider)?.version ?? null,
              message: null,
              email: value?.email ?? null,
              checkError: null,
            }),
          });
          return;
        }
        const version = this.#cli.get(provider)?.version ?? null;
        this.#clients.delete(provider);
        this.#cli.delete(provider);
        this.#accounts.delete(provider);
        this.#forgetUsage(provider);
        this.#setStatus({
          providers: updateProviderStatus(this.#status.providers, provider, {
            state: "sign-in-required",
            version,
            message: this.#signInRequiredMessage(provider),
            email: null,
            checkError: null,
          }),
        });
        yield* client.stop().pipe(Effect.ignore);
        yield* this.#hooks.onClientStopped(client);
        yield* Effect.forEach(
          [...this.#confined].filter(
            ([, confined]) => confined.client.provider === provider && !confined.client.onRunner,
          ),
          ([key, confined]) => this.#stopConfined(key, confined),
          { concurrency: "unbounded", discard: true },
        );
      }),
    );
    if (Result.isFailure(result) && this.#clients.get(provider) === client) {
      const label = provider === "codex" ? "ChatGPT" : agentProviderName(provider);
      this.#setStatus({
        providers: updateProviderStatus(this.#status.providers, provider, {
          state: "available",
          version: this.#cli.get(provider)?.version ?? null,
          message: null,
          email: this.#accounts.get(provider)?.email ?? null,
          checkError: sourceText("error.provider.accountCheckFailed", { provider: label }),
        }),
      });
    }
  });

  noteChatStartCrash(provider: AgentProvider, exit: AgentProcessExitError | null): void {
    const cli = this.#cli.get(provider);
    if (cli?.source !== "managed") return;
    if (exit && KILLED.test(exit.message) && this.#hooks.lowMemoryStopText?.(provider, exit)) return;
    if (reportsWindowsFileBlock(exit?.shownDetail(this.#redactMcp) ?? "")) return;
    noteManagedStartFailure(cli.executable);
    this.#setStatus({});
  }

  #startError(provider: AgentProvider, error: unknown): unknown {
    return processLimitStart(agentProviderName(provider), error) ?? this.#withExitDetail(error);
  }

  #withExitDetail<E>(error: E): E | AgentProcessExitError {
    if (!(error instanceof AgentProcessExitError)) return error;
    const detailed = error.withDetail(this.#redactMcp);
    const known = knownProcessExitText(error, this.#redactMcp);
    return known === null ? detailed : new AgentProcessExitError(known, null, { cause: detailed });
  }

  readonly #initializeProviderClient = Effect.fn("ProviderRuntime.initializeProviderClient")(function* (
    this: ProviderRuntime,
    client: AgentClient,
    startTimeoutMs?: number,
  ) {
    yield* client
      .request(
        "initialize",
        {
          clientInfo: { name: "openbot", title: "OpenBot", version: "0.1.0" },
          capabilities: { experimentalApi: true, mcpServerOpenaiFormElicitation: true },
        },
        decodeRecordResponse,
        startTimeoutMs,
      )
      .pipe(
        toProviderOperationFailed,
        Effect.mapError((failure) => {
          const { cause } = failure;
          if (!(cause instanceof AgentProcessExitError)) return failure;
          const detailed = cause.withDetail(this.#redactMcp);
          return reportsWindowsFileBlock(detailed.message)
            ? new ProviderOperationFailed({
                cause: new AgentProcessExitError(sourceText("error.provider.windowsBlocked"), null, {
                  cause: detailed,
                }),
              })
            : failure;
        }),
      );
    yield* providerStep(() => client.notify("initialized"));
  });

  readonly #authenticateClient = Effect.fn("ProviderRuntime.authenticateClient")(
    function* (
      this: ProviderRuntime,
      provider: AgentProvider,
      cli: AgentCliInfo,
      {
        confinement,
        startTimeoutMs,
        accountEnvironment,
        agentId,
        interruptibleStart,
        runner,
      }: {
        confinement?: ProcessConfinement;
        startTimeoutMs?: number;
        accountEnvironment?: Readonly<Record<string, string>>;
        agentId?: string;
        interruptibleStart?: boolean;
        runner?: RunnerLaunch;
      } = {},
    ) {
      const driver = requireProviderDriver(provider);
      const credentials = runner
        ? runnerClientContext(this.#credentials, runner)
        : agentId === undefined
          ? this.#credentials
          : agentEnvironmentFor(this.#credentials, agentId);
      if (provider === "codex" && !runner) yield* refreshCodexProxyExceptions(cli);
      let transferred = false;
      return yield* Effect.acquireUseRelease(
        providerStep(() =>
          this.#clientFactory
            ? this.#clientFactory(provider, cli, confinement, accountEnvironment)
            : driver.createClient(
                cli,
                this.#requestTimeoutMs,
                confinedProcessContext(
                  accountEnvironment ? { ...credentials, accountEnvironment } : credentials,
                  confinement,
                ),
                confinement,
              ),
        ),
        (client) =>
          Effect.gen({ self: this }, function* () {
            yield* providerStep(() => {
              this.#bindClient(client);
              client.start();
            });
            const startedAt = performance.now();
            const durationMs = () => Math.round(performance.now() - startedAt);
            const initialize = this.#initializeProviderClient(client, startTimeoutMs);
            const start = interruptibleStart
              ? Effect.forkIn(Effect.exit(initialize), this.#scope).pipe(
                  Effect.flatMap((fiber) => Effect.interruptible(Fiber.join(fiber))),
                  Effect.flatten,
                )
              : initialize;
            yield* start.pipe(
              Effect.tapError((failure) =>
                Effect.sync(() => {
                  const error = this.#withExitDetail(failure.cause);
                  if (isProviderTimeout(error)) this.#countSlowStart(provider, startTimeoutMs);
                  logger.warn("A provider did not start.", {
                    provider,
                    stage: "initialize",
                    durationMs: durationMs(),
                    timeout: isProviderTimeout(error),
                    message: shortenDiagnostic(this.#redactMcp(error instanceof Error ? error.message : String(error))),
                  });
                }),
              ),
            );
            logger.info("A provider answered initialize.", { provider, durationMs: durationMs() });
            const response = yield* client
              .request("account/read", { refreshToken: false }, accountReadDecoder(provider))
              .pipe(
                Effect.retry({
                  times: 1,
                  while: (failure) => provider === "codex" && isCodexServiceUnreachable(failure.cause),
                }),
                toProviderOperationFailed,
                Effect.mapError((failure) =>
                  provider === "codex" && isCodexServiceUnreachable(failure.cause)
                    ? codexServiceUnreachableFailure(failure)
                    : codexRefusedSignIn(provider, failure)
                      ? new ProviderOperationFailed({
                          cause: new ProviderSignInError({ message: this.#noAccountMessage(provider) }),
                        })
                      : signInForMissingCodexWorkspace(failure),
                ),
              );
            const account = response.account;
            if (!account)
              return yield* new ProviderOperationFailed({
                cause: client.withoutModelsReason
                  ? new ProviderWithoutModelsError({ message: client.withoutModelsReason })
                  : new ProviderSignInError({ message: this.#noAccountMessage(provider) }),
              });
            yield* providerStep(() => driver.validateAccount?.(account));
            transferred = true;
            return { client, account };
          }),
        (client) => (transferred ? Effect.void : client.stop().pipe(Effect.catch(() => Effect.void))),
      );
    },
    (effect, provider) =>
      effect.pipe(
        Effect.mapError(
          ({ cause }) =>
            new ProviderOperationFailed({
              cause: this.#startError(provider, cause),
            }),
        ),
      ),
  );

  readonly #activateProviderClient = Effect.fn("ProviderRuntime.activateClient")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    client: AgentClient,
    cli: AgentCliInfo,
    account: NonNullable<AccountReadResult["account"]>,
    options: {
      isCurrent?: () => boolean;
      notifyReady?: boolean;
      disposals?: number;
      keepsAgentProcesses?: boolean;
      change?: SharedProcessChange;
      models?: ModelRefreshScope;
    } = {},
  ) {
    const disposals = options.disposals ?? this.#disposals;
    const disposed = () => this.#hooks.isStopping() || disposals !== this.#disposals;
    return yield* this.#providerActivation.withPermit(
      Effect.gen({ self: this }, function* () {
        const { isCurrent, notifyReady = true } = options;
        const stopCandidate = client.stop().pipe(Effect.catch(() => Effect.void));
        if ((isCurrent && !isCurrent()) || disposed()) {
          yield* stopCandidate;
          return;
        }
        const previousClient = this.#clients.get(provider);
        const previousCli = this.#cli.get(provider);
        const previousAccount = this.#accounts.get(provider);
        const previousActivatedAt = this.#activatedAt.get(provider);
        const wasReleased = this.#released.delete(provider);
        if (!wasReleased && previousClient !== client && !options.keepsAgentProcesses)
          this.#countActivation(
            provider,
            withSignIn(this.#replacementChange(provider, options.change), previousAccount, account),
          );
        this.#clients.set(provider, client);
        this.#compactionModes.set(provider, client.contextCompaction ?? "unsupported");
        if (previousClient !== client) this.#activatedAt.set(provider, Date.now());
        this.#cli.set(provider, cli);
        const ownWasSignedOut = this.#ownSignedOut.has(provider);
        const ownWithoutModels = this.#ownWithoutModels(provider);
        this.#setOwnAccount(provider, account);
        if (previousAccount && accountChanged(previousAccount, account)) this.#forgetUsage(provider);
        const restorePrevious = Effect.gen({ self: this }, function* () {
          if (ownWasSignedOut) this.#ownSignedOut.set(provider, ownWithoutModels);
          if (previousClient) this.#clients.set(provider, previousClient);
          else this.#clients.delete(provider);
          if (previousActivatedAt === undefined) this.#activatedAt.delete(provider);
          else this.#activatedAt.set(provider, previousActivatedAt);
          if (previousCli) this.#cli.set(provider, previousCli);
          else this.#cli.delete(provider);
          if (previousAccount) this.#accounts.set(provider, previousAccount);
          else this.#accounts.delete(provider);
          if (client !== previousClient) yield* stopCandidate;
        });
        const updated = yield* Effect.result(
          Effect.gen({ self: this }, function* () {
            const freshCatalogs = yield* this.#refreshModelCatalog(options.models);
            if (disposed()) return null;
            if (isCurrent && !isCurrent()) return false;
            yield* providerStep(() => {
              const primaryProvider = this.#clients.has(this.#preferredProvider)
                ? this.#preferredProvider
                : this.#clients.has("codex")
                  ? "codex"
                  : provider;
              const primaryAccount = this.#accounts.get(primaryProvider);
              if (previousClient) this.#conversation.unloadClientThreads(previousClient);
              this.#retryUsageAfterRecovery(provider);
              this.#setStatus({
                phase: "ready",
                cliVersion: this.#cli.get(primaryProvider)?.version ?? null,
                auth: requireProviderDriver(primaryProvider).authState(primaryAccount ?? null),
                providers: updateProviderStatus(this.#status.providers, provider, {
                  state: "available",
                  version: cli.version,
                  message: null,
                  email: account.email ?? null,
                }),
                capabilities: { ...this.#status.capabilities, chat: "ready", browser: "ready" },
                message: null,
              });
            });
            if (freshCatalogs.has(provider))
              yield* this.#hooks
                .onProviderActivated(provider, this.#configRevisions.get(client) ?? 0)
                .pipe(Effect.forkIn(this.#scope, { startImmediately: true }));
            return true;
          }),
        );
        if (disposed()) {
          if (this.#clients.get(provider) === client) this.#clients.delete(provider);
          yield* stopCandidate;
          if (previousClient && previousClient !== client)
            yield* previousClient.stop().pipe(Effect.catch(() => Effect.void));
          return;
        }
        if (Result.isFailure(updated)) {
          yield* restorePrevious;
          return yield* updated.failure;
        }
        if (!updated.success) {
          yield* restorePrevious;
          return;
        }
        this.#endOutage(provider);
        if (previousClient && previousClient !== client) yield* this.#stopReplacedClient(provider, previousClient);
        if (disposed()) return;
        if (provider === "codex") yield* this.#refreshUsage(client).pipe(Effect.ignore, Effect.forkIn(this.#scope));
        if (this.#providerAccounts && provider !== "acp") yield* this.#providerAccounts.checkAll(provider);
        if (notifyReady && !disposed()) yield* this.#hooks.onProvidersReady().pipe(toProviderOperationFailed);
      }),
    );
  }, Effect.uninterruptible);

  #setProviderConnectionState(provider: AgentProvider, signInPending: boolean): void {
    const current = this.#status.providers?.find((candidate) => candidate.id === provider);
    this.#setStatus({
      providers: updateProviderStatus(this.#status.providers, provider, {
        state: this.#clients.has(provider) ? "available" : (current?.state ?? "checking"),
        version: this.#cli.get(provider)?.version ?? current?.version ?? null,
        message: null,
        email: this.#accounts.get(provider)?.email ?? current?.email ?? null,
        connectionState: "connecting",
        signInPending,
      }),
    });
  }

  #noAccountMessage(provider: AgentProvider): string {
    return (
      this.#customProviderSignInMessage(provider) ??
      sourceText("error.provider.noAuthenticatedAccount", { provider: agentProviderName(provider) })
    );
  }

  #ownSignedOutMessage(provider: AgentProvider): string {
    const withoutModels = this.#ownWithoutModels(provider);
    if (withoutModels) return withoutModels;
    return provider === "claude" && this.hasProviderKey(provider)
      ? sourceText("error.provider.signInExpired", { provider: agentProviderName(provider) })
      : this.#signInRequiredMessage(provider);
  }

  #signInRequiredMessage(provider: AgentProvider): string {
    return (
      this.#customProviderSignInMessage(provider) ??
      (provider === "hermes"
        ? sourceText("error.provider.hermesSignIn")
        : agentProviderDescriptor(provider).signInMessage)
    );
  }

  #clearProviderConnectionState(provider: AgentProvider): void {
    const current = this.#status.providers?.find((candidate) => candidate.id === provider);
    if (!current?.connectionState) return;
    const signedOut = !this.#clients.has(provider) && current.state === "sign-in-required";
    this.#setStatus({
      providers: updateProviderStatus(this.#status.providers, provider, {
        state: this.#clients.has(provider) ? "available" : current.state,
        version: this.#cli.get(provider)?.version ?? current.version,
        message: signedOut ? this.#signInRequiredMessage(provider) : null,
        email: this.#accounts.get(provider)?.email ?? current.email ?? null,
      }),
    });
  }

  #setProviderConnectionFailure(
    provider: AgentProvider,
    error: unknown,
    version?: string | null,
    cliFailed = error instanceof AgentProcessExitError,
    keepsReleased = false,
  ): void {
    const hasActiveClient = this.#clients.has(provider) || (keepsReleased && this.#released.has(provider));
    const fallbackMessage = `OpenBot could not connect ${agentProviderName(provider)}. Try again.`;
    const rawMessage = error instanceof Error ? error.message : String(error);
    const readable =
      matchingSourceKeys(rawMessage).length > 0 ||
      error instanceof ProviderSignInError ||
      /^(ChatGPT connection|OpenBot)/u.test(rawMessage);
    const replacesCrashOutput = rawMessage === sourceText("error.provider.kimiNeedsGit");
    if (isProviderTimeout(error) || !readable || replacesCrashOutput) this.#recordProviderError(provider, error);
    const message = readable ? redactText(rawMessage) : fallbackMessage;
    const status = hasActiveClient
      ? {
          state: "available" as const,
          version: this.#cli.get(provider)?.version ?? version ?? null,
          message,
          email: this.#accounts.get(provider)?.email ?? null,
        }
      : error instanceof CodexCliError || error instanceof ProcessLimitStartError || cliFailed
        ? providerFailureStatus(provider, error, version)
        : {
            state: "sign-in-required" as const,
            version: version ?? null,
            message,
            email: null,
          };
    const hasProvider = this.#clients.size > 0 || this.#released.size > 0;
    this.#setStatus({
      phase: hasProvider ? "ready" : "blocked",
      providers: updateProviderStatus(this.#status.providers, provider, status),
      capabilities: { ...this.#status.capabilities, chat: hasProvider ? "ready" : "unavailable" },
      message: hasProvider ? null : message,
    });
  }

  readonly #reloadProviderCli = Effect.fn("ProviderRuntime.reloadProviderCli")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    cli: AgentCliInfo,
    firstInstall: boolean,
    keepsWorkingCopy: boolean,
    workingCli: AgentCliInfo | undefined,
  ) {
    if (!this.#clients.has(provider)) {
      const learnedWaitMs = this.#slowStarts.get(provider);
      yield* providerStep(() => {
        this.#clearProviderConnectionState(provider);
        this.#cli.delete(provider);
        this.#startFailures.delete(provider);
        this.#slowStarts.delete(provider);
        this.#resetRestarts(provider);
      });
      yield* this.#connect("starting", [provider], {
        preserveCheckErrors: true,
        notifyReady: false,
        startTimeoutMs: learnedWaitMs ?? this.#longStartTimeoutMs,
        preferInstalled: false,
        quietWindowsBlock: keepsWorkingCopy,
      });
      this.#reportNotBack(provider);
      const timedOut = this.#slowStarts.has(provider);
      if (!timedOut && learnedWaitMs !== undefined) this.#slowStarts.set(provider, learnedWaitMs);
      if (firstInstall && timedOut) return;
      const status = this.#effectiveProviderRow(provider);
      if (status?.message === sourceText("error.provider.codexStateBusy")) return;
      if (status?.message === sourceText("error.provider.realtimeLimitZero")) return;
      if (
        (status?.message === OPENCODE_INTERNAL_FAILURE ||
          status?.message === sourceText("error.provider.opencodeStillStarting")) &&
        this.#restartTimers.has(provider)
      )
        return;
      const withoutModels = this.#clients.has(provider) ? this.#ownWithoutModels(provider) : status?.message;
      if (status?.version === cli.version && geminiAccountWithoutModels(withoutModels)) {
        yield* this.#requireSameWithEarlierCli(provider, workingCli, withoutModels).pipe(
          Effect.tapError(() => this.#stopProviderClient(provider).pipe(Effect.ignore)),
        );
        return;
      }
      if (status?.version !== cli.version || !["available", "sign-in-required"].includes(status.state)) {
        const message = status?.message;
        return yield* new ProviderOperationFailed({
          cause:
            message && matchingSourceKeys(message).length > 0
              ? new Error(message)
              : new Error(sourceText("error.provider.cliNewVersionNotStarted"), { cause: message }),
        });
      }
      return;
    }
    const disposals = this.#disposals;
    let withoutModels: string | undefined;
    const candidate = yield* this.#authenticateClient(provider, cli, {
      startTimeoutMs: this.#longStartWaitMs(provider),
    }).pipe(
      Effect.catchIf(
        (failure) =>
          failure.cause instanceof ProviderSignInError && failure.cause.message === this.#noAccountMessage(provider),
        () => Effect.succeed(null),
      ),
      Effect.catch((failure) => {
        if (!(failure.cause instanceof ProviderWithoutModelsError)) return Effect.fail(failure);
        withoutModels = failure.cause.message;
        return this.#requireSameWithEarlierCli(provider, workingCli, withoutModels).pipe(Effect.as(null));
      }),
    );
    if (!candidate && this.#runsWithoutOwnSignIn(provider)) {
      yield* this.#restartWithoutOwnSignIn(provider, disposals, { preferInstalled: false });
      return;
    }
    if (!candidate) {
      yield* this.#endSignedOutClient(provider, disposals, cli.version, withoutModels);
      return;
    }
    yield* this.#activateProviderClient(provider, candidate.client, cli, candidate.account, {
      notifyReady: false,
      disposals,
      change: "process",
    }).pipe(toProviderOperationFailed);
  }, Effect.uninterruptible);

  readonly #requireSameWithEarlierCli = Effect.fn("ProviderRuntime.requireSameWithEarlierCli")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    earlier: AgentCliInfo | undefined,
    withoutModels: string,
  ) {
    if (!earlier) return;
    const result = yield* Effect.result(
      this.#authenticateClient(provider, earlier, { startTimeoutMs: this.#longStartWaitMs(provider) }),
    );
    if (
      Result.isFailure(result) &&
      result.failure.cause instanceof ProviderWithoutModelsError &&
      geminiRefusedAccount(result.failure.cause.message)
    )
      return;
    if (Result.isSuccess(result)) yield* result.success.client.stop().pipe(Effect.ignore);
    return yield* new ProviderOperationFailed({ cause: new Error(withoutModels) });
  }, Effect.uninterruptible);

  readonly #stopReplacedClient = Effect.fn("ProviderRuntime.stopReplacedClient")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    client: AgentClient,
  ) {
    let cleanedUp = false;
    const cleanUp = Effect.suspend(() => {
      if (cleanedUp) return Effect.void;
      cleanedUp = true;
      return this.#hooks.onClientStopped(client);
    });
    const stopping = yield* Effect.forkDetach(client.stop().pipe(Effect.ignore, Effect.andThen(cleanUp)), {
      startImmediately: true,
    });
    yield* Effect.interruptible(
      Fiber.join(stopping).pipe(
        Effect.timeoutOrElse({
          duration: REPLACED_CLIENT_STOP_WARN_MS,
          orElse: () =>
            Effect.sync(() => logger.warn("A replaced provider process did not stop.", { provider })).pipe(
              Effect.andThen(cleanUp),
            ),
        }),
      ),
    ).pipe(Effect.forkIn(this.#scope));
  });

  readonly #reprobeProvider = Effect.fn("ProviderRuntime.reprobeProvider")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    options: { releaseOldClientOnFailure?: boolean; models?: ModelRefreshScope; change?: SharedProcessChange } = {},
  ) {
    if (this.#hooks.isProviderBusy(provider)) {
      return yield* new ProviderOperationFailed({
        cause: new Error(sourceText("error.provider.cliBusyReconnect", { provider: agentProviderName(provider) })),
      });
    }
    let cli: AgentCliInfo | null = null;
    return yield* Effect.acquireUseRelease(
      providerStep(() => {
        this.#setProviderConnectionState(provider, false);
        this.#replacingCli.add(provider);
        this.#hooks.onProviderHeld?.(provider);
        recordRestartActivity();
      }),
      () =>
        Effect.gen({ self: this }, function* () {
          const disposals = this.#disposals;
          const resolved = yield* this.#resolveProviderCli(provider);
          cli = resolved;
          const candidate = yield* this.#authenticateClient(provider, resolved, {
            startTimeoutMs: this.#longStartWaitMs(provider),
          });
          yield* this.#activateProviderClient(provider, candidate.client, resolved, candidate.account, {
            notifyReady: false,
            disposals,
            ...(options.models ? { models: options.models } : {}),
            ...(options.change ? { change: options.change } : {}),
          }).pipe(toProviderOperationFailed);
          yield* providerStep(() => this.#clearProviderConnectionState(provider));
          return this.status();
        }).pipe(
          Effect.catch((failure) => {
            const cause = failure.cause;
            const ownAccountMissing =
              (cause instanceof ProviderWithoutModelsError &&
                (this.#ownSignedOut.has(provider) || geminiRefusedAccount(cause.message))) ||
              (cause instanceof ProviderSignInError && cause.message === this.#noAccountMessage(provider));
            if (ownAccountMissing && this.#runsWithoutOwnSignIn(provider))
              return this.#restartWithoutOwnSignIn(provider, this.#disposals).pipe(
                Effect.andThen(providerStep(() => this.#clearProviderConnectionState(provider))),
                Effect.map(() => this.status()),
              );
            if (cause instanceof ProviderWithoutModelsError && this.#ownSignedOut.has(provider))
              return this.#endWithoutAccounts(provider, cli?.version, cause.message).pipe(
                Effect.map(() => this.status()),
              );
            if (!(cause instanceof ProviderSignInError)) return Effect.fail(failure);
            return Effect.gen({ self: this }, function* () {
              yield* this.#stopProviderClient(provider);
              this.#setProviderConnectionFailure(
                provider,
                cause.message === this.#noAccountMessage(provider)
                  ? new ProviderSignInError({ message: this.#signInRequiredMessage(provider) })
                  : cause,
                cli?.version,
              );
              return this.status();
            });
          }),
          Effect.tapError(() =>
            options.releaseOldClientOnFailure ? this.#releaseClientWithOldCredential(provider) : Effect.void,
          ),
          Effect.tapError(() => this.#keepRunningOpenCode(provider, cli)),
          Effect.tapError((failure) =>
            Effect.sync(() =>
              this.#setProviderConnectionFailure(
                provider,
                failure.cause,
                cli?.version,
                undefined,
                options.releaseOldClientOnFailure,
              ),
            ),
          ),
        ),
      () =>
        Effect.sync(() => {
          this.#replacingCli.delete(provider);
          this.#hooks.onProviderResumed(provider);
        }),
    );
  }, Effect.uninterruptible);

  readonly #keepRunningOpenCode = Effect.fn("ProviderRuntime.keepRunningOpenCode")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    failed: AgentCliInfo | null,
  ) {
    const running = this.#clients.has(provider) ? this.#cli.get(provider) : undefined;
    if (provider !== "opencode" || !failed?.source || !running?.source || running.source === failed.source) return;
    logger.warn("The other OpenCode did not start, so the OpenCode that runs stays in use.", {
      running: running.source,
      version: running.version,
      failedVersion: failed.version,
    });
    if (running.source === "system") {
      this.#copyChosen.delete(provider);
      this.#installedFallback.add(provider);
    } else {
      this.#copyFallback.add(provider);
      if (this.#installedChosen.delete(provider))
        yield* this.#saveInstalledChoice(provider, false).pipe(
          Effect.catch(() => Effect.sync(() => logger.warn("The provider CLI choice did not save.", { provider }))),
        );
    }
    this.#cliSources.set(provider, running);
    this.#passedOverClis.set(provider, { source: failed.source, version: failed.version });
  });

  #tryInstalledCliAgain(provider: AgentProvider): void {
    const state = this.#status.providers?.find((row) => row.id === provider)?.state;
    const failed = state === "error" || state === "sign-in-required";
    if (!failed || this.#clients.has(provider) || this.#cliSources.get(provider)?.source !== "managed") return;
    this.#copyFallback.delete(provider);
  }

  readonly #endSignedOutClient = Effect.fn("ProviderRuntime.endSignedOutClient")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    disposals: number,
    version = this.#cli.get(provider)?.version,
    message = this.#signInRequiredMessage(provider),
  ) {
    if (disposals !== this.#disposals || this.#hooks.isStopping()) return;
    yield* this.#stopProviderClient(provider).pipe(Effect.ignore);
    this.#setProviderConnectionFailure(provider, new ProviderSignInError({ message }), version);
  });

  #setOwnWithoutModels(provider: AgentProvider, reason: string | null): void {
    if (!this.#ownSignedOut.has(provider) || this.#ownWithoutModels(provider) === reason) return;
    this.#ownSignedOut.set(provider, reason);
    this.#setStatus({});
  }

  readonly #endWithoutAccounts = Effect.fn("ProviderRuntime.endWithoutAccounts")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    version: string | undefined,
    withoutModels = this.#ownWithoutModels(provider),
  ) {
    const disposals = this.#disposals;
    if (!withoutModels || geminiRefusedAccount(withoutModels))
      return yield* this.#endSignedOutClient(provider, disposals, version, withoutModels ?? undefined);
    yield* this.#stopProviderClient(provider).pipe(Effect.ignore);
    if (disposals !== this.#disposals || this.#hooks.isStopping()) return;
    yield* this.#startProvider(provider, { notifyReady: false, preserveCheckErrors: true }).pipe(Effect.ignore);
  });

  readonly #endOwnSignIn = Effect.fn("ProviderRuntime.endOwnSignIn")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    disposals: number,
  ) {
    if (!this.#runsWithoutOwnSignIn(provider)) return yield* this.#endSignedOutClient(provider, disposals);
    if (this.#ownSignedOut.has(provider) && this.#clients.has(provider))
      return this.#setOwnWithoutModels(provider, null);
    if (disposals !== this.#disposals || this.#hooks.isStopping()) return;
    yield* this.#stopProviderClient(provider).pipe(Effect.ignore);
    if (disposals !== this.#disposals || this.#hooks.isStopping()) return;
    yield* this.#startProvider(provider, { notifyReady: false, preserveCheckErrors: true }).pipe(Effect.ignore);
  });

  readonly #restartWithoutOwnSignIn = Effect.fn("ProviderRuntime.restartWithoutOwnSignIn")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    disposals: number,
    options: { preferInstalled?: boolean } = {},
  ) {
    if (disposals !== this.#disposals || this.#hooks.isStopping()) return;
    yield* this.#stopProviderClient(provider).pipe(Effect.ignore);
    if (disposals !== this.#disposals || this.#hooks.isStopping()) return;
    yield* this.#connect("starting", [provider], {
      ...options,
      notifyReady: false,
      preserveCheckErrors: true,
      startTimeoutMs: this.#longStartWaitMs(provider),
    }).pipe(Effect.ignore);
  });

  #cancelCliLogin(provider: AgentProvider): Effect.Effect<void, ProviderOperationFailed> {
    return this.#cliLogin.cancel(provider, null).pipe(toProviderOperationFailed);
  }

  readonly #connect = Effect.fn("ProviderRuntime.connect")(function* (
    this: ProviderRuntime,
    phase: "starting" | "restarting",
    requestedProviders: readonly AgentProvider[],
    options: {
      preserveCheckErrors?: boolean;
      refreshRuntimeInBackground?: boolean;
      waitForModels?: boolean;
      notifyReady?: boolean;
      startTimeoutMs?: number;
      preferInstalled?: boolean;
      concurrency?: number;
      othersFollow?: boolean;
      afterStarts?: Effect.Effect<unknown>;
      skipReadyHook?: boolean;
      wake?: boolean;
      quietUnusedFailure?: boolean;
      quietWindowsBlock?: boolean;
      forAgent?: boolean;
    } = {},
  ) {
    requestedProviders = requestedProviders.filter((provider) => !this.#off.has(provider));
    const stopped = requestedProviders.filter(
      (provider) => this.#startStopped(provider) && !this.#clients.has(provider),
    );
    for (const provider of stopped) this.#showStartStopped(provider);
    requestedProviders = requestedProviders.filter((provider) => !stopped.includes(provider));
    if (requestedProviders.length === 0) return;
    const disposals = this.#disposals;
    const disposed = () => this.#hooks.isStopping() || disposals !== this.#disposals;
    const hadClients = this.#clients.size > 0 || this.#released.size > 0;
    const providerStatuses: AgentProviderStatus[] = (this.#status.providers ?? INITIAL_STATUS.providers ?? []).map(
      (row) => ({ ...row }),
    );
    const previousVersions = new Map<AgentProvider, string | null>();
    for (const provider of requestedProviders) {
      const current = this.#status.providers?.find((candidate) => candidate.id === provider);
      previousVersions.set(provider, this.#cli.get(provider)?.version ?? current?.version ?? null);
      setProviderStatus(providerStatuses, provider, {
        state: this.#clients.has(provider) || this.#released.has(provider) ? "available" : "checking",
        version: previousVersions.get(provider) ?? null,
        message: null,
        email: this.#accounts.get(provider)?.email ?? null,
        checkError: options.preserveCheckErrors ? (current?.checkError ?? null) : null,
      });
    }
    this.#setStatus(
      hadClients
        ? { providers: providerStatuses }
        : {
            phase,
            auth: { kind: "unknown" },
            providers: providerStatuses,
            capabilities: { ...this.#status.capabilities, chat: "unavailable" },
            message: phase === "starting" ? "Starting local agent CLI…" : "Restarting local agent CLI…",
          },
    );

    const activated: AgentProvider[] = [];
    const starting = new Set(requestedProviders);
    this.#openStarts.add(starting);
    const results = yield* Effect.forEach(
      requestedProviders,
      (provider) => {
        let client: AgentClient | null = null;
        let cli: AgentCliInfo | null = null;
        let stage = "cli";
        let stageStartedAt = performance.now();
        let startTimeoutMs: number | undefined;
        const stageMs = () => Math.round(performance.now() - stageStartedAt);
        const agentEnd = options.forAgent ? this.#agentStartEnds.get(provider) : undefined;
        const signInFilesBefore = this.#signInFilesVersion(provider);
        return Effect.gen({ self: this }, function* () {
          if (this.#clients.has(provider)) return null;
          const driver = requireProviderDriver(provider);
          const resolvedCli = yield* unlessEnded(
            agentEnd,
            this.#resolveProviderCli(provider, {
              preferInstalled: options.preferInstalled ?? true,
              wake: options.wake === true && this.#released.has(provider),
              agentEnd,
            }),
          );
          cli = resolvedCli;
          logger.info("Resolved a provider CLI.", {
            provider,
            command: basename(resolvedCli.executable),
            version: resolvedCli.version,
            source: resolvedCli.source ?? null,
            durationMs: stageMs(),
          });
          stage = "initialize";
          stageStartedAt = performance.now();
          yield* providerStep(() => this.#watchModelFiles(provider));
          const candidate = yield* providerStep(() =>
            this.#clientFactory
              ? this.#clientFactory(provider, resolvedCli)
              : driver.createClient(resolvedCli, this.#requestTimeoutMs, this.#credentials),
          );
          client = candidate;
          yield* providerStep(() => {
            this.#bindClient(candidate);
            candidate.start();
          });
          startTimeoutMs =
            options.startTimeoutMs ?? (requestedProviders.length === 1 ? this.#slowStarts.get(provider) : undefined);
          yield* unlessEnded(
            agentEnd,
            this.#initializeProviderClient(candidate, startTimeoutMs ?? this.#defaultStartTimeoutMs(provider)),
          );
          logger.info("A provider answered initialize.", { provider, durationMs: stageMs() });
          stage = "account";
          stageStartedAt = performance.now();
          const account = yield* unlessEnded(
            agentEnd,
            candidate
              .request(
                "account/read",
                { refreshToken: false },
                accountReadDecoder(provider),
                providerCheckTimeoutMs(
                  provider === "codex" ? CODEX_START_ACCOUNT_READ_TIMEOUT_MS : START_ACCOUNT_READ_TIMEOUT_MS,
                ),
              )
              .pipe(
                toProviderOperationFailed,
                Effect.catchIf(
                  (failure) => codexRefusedSignIn(provider, failure) && this.#runsWithoutOwnSignIn(provider),
                  () => Effect.succeed({ account: null }),
                ),
                Effect.mapError(signInForMissingCodexWorkspace),
              ),
          );
          if (!account.account && candidate.withoutModelsReason && !this.#runsWithoutOwnSignIn(provider)) {
            stage = "initialize";
            return yield* new ProviderOperationFailed({
              cause: new ProviderWithoutModelsError({ message: candidate.withoutModelsReason }),
            });
          }
          if (!account.account && !this.#runsWithoutOwnSignIn(provider)) {
            const message = this.#signInRequiredMessage(provider);
            this.#startFailures.delete(provider);
            this.#endOutage(provider);
            this.#noteSignInAfterExit(provider);
            yield* candidate.stop().pipe(Effect.catch(() => Effect.void));
            if (provider === "copilot") this.#settleSignInFiles(provider, signInFilesBefore);
            this.#setStatus({
              providers: updateProviderStatus(this.#status.providers, provider, {
                state: "sign-in-required",
                version: resolvedCli.version,
                message,
                email: null,
              }),
            });
            if (!disposed())
              this.#recheckSignIn(provider, this.#released.has(provider) || this.#firstSignInFailure(provider));
            return message;
          }
          const authenticated = account.account;
          if (authenticated) yield* providerStep(() => driver.validateAccount?.(authenticated));
          if (disposed()) {
            yield* candidate.stop().pipe(Effect.catch(() => Effect.void));
            return null;
          }
          if (!this.#released.has(provider))
            this.#countActivation(
              provider,
              withSignIn(this.#changesSinceExit.get(provider), this.#accounts.get(provider), authenticated),
            );
          this.#cli.set(provider, resolvedCli);
          this.#clients.set(provider, candidate);
          this.#firstSignInFailureRechecked.delete(provider);
          this.#signInFileRechecks.delete(provider);
          this.#compactionModes.set(provider, candidate.contextCompaction ?? "unsupported");
          this.#activatedAt.set(provider, Date.now());
          this.#setOwnAccount(provider, authenticated, candidate.withoutModelsReason ?? null);
          this.#retryUsageAfterRecovery(provider);
          activated.push(provider);
          this.#setStatus({
            providers: updateProviderStatus(this.#status.providers, provider, {
              state: "available",
              version: resolvedCli.version,
              message: null,
              email: authenticated?.email ?? null,
            }),
          });
          starting.delete(provider);
          if (starting.size > 0) yield* this.#listModelsWhileOthersStart(provider).pipe(Effect.forkIn(this.#scope));
          if (this.#providerAccounts) yield* this.#providerAccounts.checkAll(provider);
          return null;
        }).pipe(
          Effect.catch((problem) =>
            Effect.gen({ self: this }, function* () {
              const failedClient = client;
              if (failedClient) yield* failedClient.stop().pipe(Effect.catch(() => Effect.void));
              const thrown = problem.cause;
              if (this.#clients.has(provider)) return null;
              if (thrown instanceof AgentStartEnded) return this.#showStartStopped(provider);
              const error = this.#startError(provider, thrown);
              logger.warn("A provider did not start.", {
                provider,
                stage,
                durationMs: stageMs(),
                timeout: isProviderTimeout(error),
                message: shortenDiagnostic(this.#redactMcp(error instanceof Error ? error.message : String(error))),
              });
              const processLimited = error instanceof ProcessLimitStartError;
              if (stage === "initialize" && cli?.source === "managed" && !isProviderTimeout(error) && !processLimited)
                noteManagedStartFailure(cli.executable);
              const timedOut = isProviderTimeout(error);
              if (timedOut && stage === "initialize" && !options.forAgent)
                this.#countSlowStart(provider, startTimeoutMs);
              const unreachable =
                error instanceof ProviderUnreachableError ||
                (provider === "codex" && stage === "account" && isCodexServiceUnreachable(error)) ||
                (timedOut && this.#unreachableServices.has(provider));
              if (unreachable) this.#unreachableServices.add(provider);
              else this.#unreachableServices.delete(provider);
              if (timedOut && !unreachable) {
                this.#recordProviderError(provider, error);
                if (this.#countStartFailure(provider)) return this.#showStartStopped(provider);
                const message = this.#retryAfterTimeout(provider, !disposed());
                const retryWaits = this.#restartTimers.has(provider);
                this.#setStatus({
                  providers: updateProviderStatus(this.#status.providers, provider, {
                    state: "error",
                    version: cli?.version ?? previousVersions.get(provider) ?? null,
                    message,
                    ...(retryWaits ? { connectionState: "connecting" as const, signInPending: false } : {}),
                  }),
                });
                return message;
              }
              const alreadyReported = unreachable && this.#quickRetriesUsed(provider);
              const retrying =
                unreachable && this.#scheduleUnreachableRetry(provider, !disposed() && !options.forAgent);
              const failed =
                stage === "account" && classifyUserError(error) === "auth"
                  ? new ProviderSignInError({
                      message: sourceText("error.provider.signInExpired", { provider: agentProviderName(provider) }),
                    })
                  : unreachable
                    ? new Error(
                        sourceText(
                          retrying ? "error.provider.serviceUnreachable" : "error.provider.serviceUnreachableRefresh",
                          { provider: agentProviderName(provider) },
                        ),
                        { cause: error },
                      )
                    : error;
              if (failed instanceof ProviderSignInError) this.#noteSignInAfterExit(provider);
              const message = this.#redactMcp(failed instanceof Error ? failed.message : String(failed));
              const failure = providerFailureStatus(provider, failed, cli?.version);
              if (provider === "copilot" && failure.state === "sign-in-required")
                this.#settleSignInFiles(provider, signInFilesBefore);
              this.#setStatus({
                providers: updateProviderStatus(this.#status.providers, provider, {
                  ...failure,
                  message: failure.message === null ? null : this.#redactMcp(failure.message),
                }),
              });
              if (!disposed() && cliNotFound(provider, failed) && loginShellUnread()) {
                this.#notFoundWithoutShell.add(provider);
                this.#recoverLoginPath();
              }
              if (message === sourceText("error.provider.hermesContextTooSmall")) {
                this.#recordProviderError(provider, failed);
                this.#pauseStartsUntilRequest(provider);
                return message;
              }
              if (!(failed instanceof CodexCliError || failed instanceof ProviderSignInError)) {
                const quiet = options.quietWindowsBlock && message === sourceText("error.provider.windowsBlocked");
                if (alreadyReported || options.forAgent) this.#recordProviderError(provider, failed);
                else if (!quiet) {
                  if (options.quietUnusedFailure && !this.#agentNeedsProvider(provider))
                    this.#reportQuietStartFailure(provider, failed);
                  else this.#emitProviderError(provider, "start_failed", failed);
                }
                if (!(failed instanceof ProviderTempDiskSpaceError) && !unreachable && !processLimited) {
                  if (this.#countStartFailure(provider, message))
                    return stage === "initialize" &&
                      !disposed() &&
                      (this.#fallBackToInstalledCli(provider, cli) || this.#fallBackToCopy(provider, cli))
                      ? message
                      : this.#showStartStopped(provider);
                  if (
                    stage === "initialize" &&
                    !isOpenCodeInternalFailure(failed) &&
                    (this.#copyCanReplace(provider, cli) ||
                      this.#copyFallback.has(provider) ||
                      this.#copyChosen.has(provider)) &&
                    !disposed()
                  )
                    this.#scheduleRestart(provider, 5_000 * 2 ** ((this.#startFailures.get(provider) ?? 1) - 1), true);
                }
              }
              if (provider === "opencode" && isOpenCodeInternalFailure(failed)) {
                const retryMessage = this.#retryAfterTimeout(provider, !disposed());
                if (isOpenCodeStarting(failed)) return this.#showOpenCodeStillStarting(failure, retryMessage);
              }
              return message;
            }),
          ),
          Effect.onInterrupt(() => {
            const interruptedClient = client;
            return interruptedClient && this.#clients.get(provider) !== interruptedClient
              ? interruptedClient.stop().pipe(Effect.catch(() => Effect.void))
              : Effect.void;
          }),
          Effect.ensuring(Effect.sync(() => starting.delete(provider))),
        );
      },
      { concurrency: options.concurrency ?? "unbounded" },
    ).pipe(Effect.ensuring(Effect.sync(() => this.#openStarts.delete(starting))));
    if (options.afterStarts) yield* options.afterStarts;
    if (disposed()) return;
    for (const provider of requestedProviders) this.#released.delete(provider);
    const failures = results.filter((message): message is string => message !== null);
    const finalProviderStatuses = (this.#status.providers ?? providerStatuses).map((row) => ({ ...row }));

    if (this.#clients.size === 0 && this.#released.size > 0) {
      this.#setStatus({ providers: finalProviderStatuses });
      return;
    }
    if (this.#clients.size === 0 && (options.othersFollow || this.#startsOpen())) {
      this.#setStatus({ providers: finalProviderStatuses });
      return;
    }
    if (this.#clients.size === 0) {
      this.#setStatus({
        phase: "blocked",
        cliVersion: null,
        auth: { kind: "unknown" },
        providers: finalProviderStatuses,
        capabilities: { ...this.#status.capabilities, chat: "unavailable" },
        message: failures.join(" "),
      });
      return;
    }

    const primaryProvider = this.#clients.has(this.#preferredProvider)
      ? this.#preferredProvider
      : this.#clients.has("codex")
        ? "codex"
        : this.#clients.keys().next().value;
    if (!primaryProvider)
      return yield* new ProviderOperationFailed({ cause: new Error(sourceText("error.provider.noneReady")) });
    const primaryAccount = this.#accounts.get(primaryProvider);
    for (const provider of activated) {
      this.#restartAttempts.delete(provider);
      this.#endOutage(provider);
      this.#endSignInRecheck(provider);
      if (options.notifyReady !== false) this.#exitRecovery.delete(provider);
    }
    this.#setStatus({
      phase: "ready",
      cliVersion: this.#cli.get(primaryProvider)?.version ?? null,
      auth: requireProviderDriver(primaryProvider).authState(primaryAccount ?? null),
      providers: finalProviderStatuses,
      capabilities: { ...this.#status.capabilities, chat: "ready", browser: "ready" },
      message: null,
    });
    const refreshRuntime = Effect.gen({ self: this }, function* () {
      const codexClient = this.#clients.get("codex");
      const freshCatalogs = yield* this.#refreshModelCatalog();
      for (const provider of activated) {
        const client = this.#clients.get(provider);
        if (client && freshCatalogs.has(provider)) {
          yield* this.#hooks
            .onProviderActivated(provider, this.#configRevisions.get(client) ?? 0)
            .pipe(Effect.forkIn(this.#scope, { startImmediately: true }));
        }
      }
      this.#setStatus({});
      if (codexClient) yield* this.#refreshUsage(codexClient).pipe(Effect.ignore, Effect.forkIn(this.#scope));
      if (options.notifyReady !== false && !options.skipReadyHook && !this.#launchStartsPending)
        yield* this.#hooks.onProvidersReady().pipe(toProviderOperationFailed);
    });
    if (options.refreshRuntimeInBackground) {
      const refreshing = yield* refreshRuntime.pipe(
        Effect.catch((failure) =>
          Effect.sync(() => this.#emitError("provider_metadata_refresh_failed", failure.cause)),
        ),
        Effect.catchDefect((error) => Effect.sync(() => this.#emitError("provider_metadata_refresh_failed", error))),
        Effect.forkIn(this.#scope),
      );
      if (options.waitForModels) {
        const agentEnd = options.forAgent
          ? requestedProviders.map((provider) => this.#agentStartEnds.get(provider)).find(Boolean)
          : undefined;
        yield* unlessEnded(agentEnd, Fiber.await(refreshing)).pipe(Effect.ignore);
      }
      return;
    }
    yield* refreshRuntime;
  });

  configRevision(client: AgentClient): number {
    return this.#configRevisions.get(client) ?? 0;
  }

  #bindClient(client: AgentClient): void {
    this.#configRevisions.set(client, this.#hooks.captureConfigRevision());
    this.#clientCredentialSettings.set(client, this.#credentialSettings(client.provider));
    client.on("notification", ({ method, params }) => {
      if (method === "error") this.#reportRefusedCredential(client, params);
    });
    this.#hooks.bindClient(client);
    const readAcpRequestEcho = createAcpRequestEchoReader();
    client.on("diagnostic", (raw, origin) => {
      if (origin?.shown) {
        this.#emitProviderError(client.provider, "diagnostic", shortenDiagnostic(this.#redactMcp(raw)));
        return;
      }
      const echo = readAcpRequestEcho(raw);
      if (echo !== undefined) {
        if (echo !== null) {
          stderrLogger.warn("A provider logged an error that it also sent as a reply.", {
            provider: client.provider,
            method: echo.method,
            message: echo.error === null ? null : shortenDiagnostic(this.#redactMcp(echo.error)),
          });
        }
        return;
      }
      if (!LOGGED_DIAGNOSTIC.test(raw)) return;
      const redacted = this.#redactMcp(raw);
      const message = shortenDiagnostic(redacted);
      if (origin?.duringStop) {
        stderrLogger.warn("A provider wrote an error while OpenBot stopped it.", {
          provider: client.provider,
          message,
        });
        return;
      }
      if (isMcpSessionClosingDiagnostic(redacted)) {
        stderrLogger.warn("A provider did not start an MCP server of a closing session.", {
          provider: client.provider,
          message,
        });
        return;
      }
      const mcpServer =
        isMcpSubsystemDiagnostic(message) && !isToolCallDiagnostic(message)
          ? this.#configuredMcpServerIn(redacted)
          : undefined;
      if (mcpServer !== undefined && !mcpServer?.builtIn) {
        const server = mcpServer?.name ?? null;
        if (server && !isMcpStartFailureDiagnostic(redacted)) {
          stderrLogger.warn("A provider reported a failed MCP server call.", {
            provider: client.provider,
            server,
            message,
          });
          return;
        }
        stderrLogger.warn("A provider reported an MCP server failure.", { provider: client.provider, server, message });
        if (server && client.provider !== "codex") this.#reportMcpServerFailure(client.provider, server, redacted);
        return;
      }
      if (isTelemetryExportDiagnostic(message)) {
        stderrLogger.warn("A provider reported a telemetry export failure.", { provider: client.provider, message });
        return;
      }
      if (isToolCallDiagnostic(message)) {
        stderrLogger.warn("A provider reported a failed tool call.", { provider: client.provider, message });
        return;
      }
      if (client.provider === "grok" && isUsageReadDiagnostic(message)) {
        stderrLogger.warn("A provider reported a failed usage reading.", { provider: client.provider, message });
        return;
      }
      if (isAcpHandlerDiagnostic(message)) {
        stderrLogger.warn("A provider logged a request that it answered with an error.", {
          provider: client.provider,
          message,
        });
        return;
      }
      if (
        isUsageLimitDiagnostic(message) &&
        client.provider !== "cursor" &&
        client.provider !== "kimi" &&
        agentProviderDescriptor(client.provider).reportsUsage
      ) {
        stderrLogger.warn("A provider reported an exhausted usage limit.", { provider: client.provider, message });
        Effect.runFork(this.refreshUsageAfterLimit(client));
        return;
      }
      const diagnosticText = DIAGNOSTIC_LOG_TEXTS[client.provider];
      if (diagnosticText && (origin?.stderr || (client.provider !== "acp" && client.provider !== "devin"))) {
        stderrLogger.warn(diagnosticText, { provider: client.provider, message });
        return;
      }
      if (
        isGlogBelowErrorDiagnostic(message) ||
        isRustLogBelowErrorDiagnostic(message) ||
        isStructuredLogBelowErrorDiagnostic(redacted) ||
        isNodeProcessWarningDiagnostic(message) ||
        ((client.provider === "pi" || isKeyOnlyProvider(client.provider)) && isPiWarningDiagnostic(message))
      ) {
        stderrLogger.info("A provider logged an info or warning record.", { provider: client.provider, message });
        return;
      }
      if (client.provider === "antigravity") {
        stderrLogger.warn("Gemini logged a diagnostic.", { provider: client.provider, message });
        return;
      }
      this.#emitProviderError(client.provider, "diagnostic", message.replace(LOG_TIMESTAMP_PREFIX, ""));
    });
    client.on("notification", (notification) => {
      if (
        notification.method === "turn/completed" &&
        getString(getRecord(notification.params, "turn"), "status") === "completed"
      ) {
        this.#servedTurn.add(client);
        this.#reportTurnCompleted(client, notification.params);
        if (client.provider === "kimi")
          Effect.runFork(this.#readKimiUsageAfterTurn().pipe(Effect.ignore, Effect.forkIn(this.#scope)));
        if (
          getRecord(notification.params, "turn")?.modelAnswered === true &&
          this.#clients.get(client.provider) === client &&
          this.#refusedCredentials.delete(client.provider)
        )
          this.#setStatus({});
      }
      if (notification.method === "configWarning") this.#reportConfigWarning(client, notification.params);
      if (notification.method === "mcpServer/startupStatus/updated") {
        this.#reportMcpStartupStatus(client, notification.params);
      }
      if (notification.method === "error") {
        this.#reportTurnSignedOut(client, notification.params);
      }
      if (notification.method === CUSTOM_AGENT_MODELS_LISTED || notification.method === CLAUDE_MODELS_LISTED)
        this.#relistLateModels(client);
    });
    client.once("exit", (error) => this.#handleExit(client, error));
  }

  #reportTurnSignedOut(client: AgentClient, params: unknown): void {
    const expired = sourceText("error.provider.signInExpired", { provider: agentProviderName(client.provider) });
    if (getString(params, "message") !== expired) return;
    const account = this.#clientAccount(client);
    if (account) this.#providerAccounts?.foundSignedOut(account);
  }

  reportSideRefusal(provider: AgentProvider, params: unknown): void {
    const client = this.#clients.get(provider);
    if (client) this.#reportRefusedCredential(client, params);
  }

  acceptSideAnswer(provider: AgentProvider): void {
    if (this.#refusedCredentials.delete(provider)) this.#setStatus({});
  }

  #reportTurnCompleted(client: AgentClient, params: unknown): void {
    if (getRecord(params, "turn")?.handledCommand === true) return;
    const account = this.#clientAccount(client);
    if (account && this.#providerAccounts) Effect.runFork(this.#providerAccounts.foundConnected(account, client));
  }

  #clientAccount(client: AgentClient): StoredProviderAccount | null {
    const accountId = [...this.#confined.values()].find((confined) => confined.client === client)?.accountId;
    return accountId ? (this.#providerAccounts?.account(client.provider, accountId) ?? null) : null;
  }

  #reportRefusedCredential(client: AgentClient, params: unknown): void {
    const refusal = getRecord(params, "credentialRefusal");
    const reason = getString(refusal, "reason");
    const kind = CREDENTIAL_REFUSAL_KINDS.find((candidate) => candidate === refusal?.kind);
    const { provider } = client;
    if (!reason || !kind || this.#clients.get(provider) !== client) return;
    const known = this.#credentialRefusal(provider) === reason;
    this.#refusedCredentials.set(provider, {
      kind,
      reason,
      settings: this.#clientCredentialSettings.get(client) ?? this.#credentialSettings(provider),
      account: this.#accounts.get(provider),
    });
    if (known) return;
    logger.warn("A provider refused the credential of its own account.", { provider });
    this.#setStatus({});
  }

  #endSignInRefusal(provider: AgentProvider): void {
    if (this.#refusedCredentials.get(provider)?.kind === "sign-in") this.#refusedCredentials.delete(provider);
  }

  #credentialRefusal(provider: AgentProvider): string | null {
    const refused = this.#refusedCredentials.get(provider);
    if (!refused) return null;
    const settings = this.#credentialSettings(provider);
    if (refused.settings.variables !== settings.variables) return null;
    if (refused.kind === "saved-key" && refused.settings.key !== settings.key) return null;
    const account = this.#accounts.get(provider);
    return account && refused.account && accountChanged(refused.account, account) ? null : refused.reason;
  }

  #credentialSettings(provider: AgentProvider): CredentialSettings {
    const variables = isProviderEnvironmentProvider(provider)
      ? this.#credentials.providerEnvironment?.(provider)
      : undefined;
    return {
      key: this.#credentials.apiKey(provider),
      variables: JSON.stringify([variables?.CLAUDE_CODE_OAUTH_TOKEN, variables?.ANTHROPIC_API_KEY]),
    };
  }

  #reportConfigWarning(client: AgentClient, params: unknown): void {
    const summary = getString(params, "summary");
    if (!summary || !isIgnoredConfigDiagnostic(summary)) return;
    logger.warn("A provider ignored settings in its configuration.", {
      provider: client.provider,
      message: shortenDiagnostic(this.#redactMcp(summary)),
    });
  }

  recordCodexMcpKeys(client: AgentClient, keys: ReadonlyMap<string, string>): void {
    this.#codexMcpKeys.set(client, new Map([...(this.#codexMcpKeys.get(client) ?? []), ...keys]));
  }

  #mcpServerReportedAs(client: AgentClient, key: string): McpServerConfig | undefined {
    const rows = this.#credentials.mcpServers();
    if (client.provider === "codex") {
      const sent = this.#codexMcpKeys.get(client);
      return rows.find((row) => sent?.get(row.id) === key);
    }
    return (
      rows.find((row) => key === `openbot_${providerMcpServerName(row.name)}`) ??
      rows.find((row) => key === providerMcpServerName(row.name)) ??
      rows.find((row) => key === row.name)
    );
  }

  #reportLeftOutMcpTools(client: AgentClient, name: string, threadId: string, key: string): void {
    if (!client.leftOutMcpTools) return;
    const report = client.leftOutMcpTools(threadId, key).pipe(
      Effect.tap((leftOut) =>
        Effect.sync(() => {
          const [first] = leftOut?.refused ?? [];
          if (!leftOut || first === undefined) return;
          const drop: McpServerDrop = leftOut.othersWork
            ? { name, reason: "tools_left_out", detail: leftOut.refused.join(", ") }
            : { name, reason: "unsupported_schema", detail: first };
          this.#credentials.reportMcpDrops?.(client.provider, [drop]);
        }),
      ),
    );
    Effect.runFork(report.pipe(Effect.forkIn(this.#scope)));
  }

  #reportMcpStartupStatus(client: AgentClient, params: unknown): void {
    const key = getString(params, "name");
    const status = getString(params, "status");
    if ((status !== "failed" && status !== "ready") || !key) return;
    const config = this.#mcpServerReportedAs(client, key);
    const builtIn = config?.id === COMPUTER_USE_MCP_SERVER_ID || config?.id === GITHUB_CONNECTOR_MCP_SERVER_ID;
    const server = config && !builtIn ? config.name : null;
    const threadId = getString(params, "threadId");
    const conversation = threadId && this.#conversation.isChatSession(threadId) ? threadId : null;
    if (status === "ready") {
      if (config && client.provider === "codex") this.#recordCodexMcpStart?.(config);
      if (server && conversation) this.#forgetMcpServerFailures(client.provider, server, conversation);
      if (server && threadId) this.#reportLeftOutMcpTools(client, server, threadId, key);
      return;
    }
    const message = shortenDiagnostic(this.#redactMcp(getString(params, "error") ?? ""));
    stderrLogger.warn("A provider reported an MCP server failure.", {
      provider: client.provider,
      server: server ?? config?.id ?? null,
      reportedName: this.#redactMcp(key),
      message,
    });
    if (config?.id === GITHUB_CONNECTOR_MCP_SERVER_ID && (client.provider === "codex" || key === config.name))
      this.#reportGitHubToolsFailure(client.provider);
    if (config?.id === COMPUTER_USE_MCP_SERVER_ID) {
      const chat = getRecord(params, "chat");
      const agentId = getString(chat, "agentId");
      const chatThreadId = getString(chat, "threadId");
      if (threadId && !this.#conversation.agentForThread(threadId)) {
        this.#unboundComputerUseFailures.set(threadId, client.provider);
        const [oldest] = this.#unboundComputerUseFailures.keys();
        if (oldest !== undefined && this.#unboundComputerUseFailures.size > REPORTED_MCP_FAILURES_LIMIT)
          this.#unboundComputerUseFailures.delete(oldest);
      } else {
        this.#reportComputerUseFailure?.(
          client.provider,
          agentId && chatThreadId ? { agentId, threadId: chatThreadId } : this.#boundChat(threadId),
        );
      }
    }
    if (!config || !server) return;
    const signIn =
      getString(params, "failureReason") === "reauthenticationRequired" ||
      isMcpSignInDiagnostic(message) ||
      this.#mcpAwaitsSignIn?.(config) === true;
    const codexKind = signIn ? "sign_in" : codexMcpFailureKind(message);
    this.#recordMcpStartFailure?.(config, client.provider === "codex" ? codexKind : undefined);
    this.#reportMcpServerFailure(client.provider, server, message, signIn, signIn ? null : conversation);
  }

  #forgetMcpServerFailures(provider: AgentProvider, server: string, conversation: string): void {
    for (const kind of Object.keys(MCP_PROVIDER_FAILURE_TEXT))
      this.#reportedMcpFailures.delete(mcpFailureReportKey(provider, server, kind, conversation));
  }

  #logUnshownOutput(provider: AgentProvider, exit: Error): void {
    const output = exit instanceof AgentProcessExitError ? exit.unshownOutput(this.#redactMcp) : null;
    if (output === null || LOGGED_DIAGNOSTIC.test(output)) return;
    stderrLogger.warn("A provider wrote this line before a signal stopped it.", {
      provider,
      message: shortenDiagnostic(output),
    });
  }

  #handleExit(client: AgentClient, exit: Error): void {
    this.#logUnshownOutput(client.provider, exit);
    const detailed = this.#withExitDetail(exit);
    const lowMemoryStop =
      !client.onRunner && KILLED.test(exit.message) && KILLED.test(detailed.message)
        ? (this.#hooks.lowMemoryStopText?.(client.provider, exit) ?? null)
        : null;
    if (lowMemoryStop !== null) {
      logger.warn("A provider stopped while the server was low on memory.", {
        provider: client.provider,
        exit: shortenDiagnostic(this.#redactMcp(redactText(detailed.message))),
      });
    }
    const error = lowMemoryStop === null ? detailed : withLowMemoryStop(detailed, lowMemoryStop);
    if (this.#handleConfinedExit(client, error, lowMemoryStop)) return;
    if (this.#clients.get(client.provider) !== client || this.#hooks.isStopping()) return;
    this.#clients.delete(client.provider);
    Effect.runFork(client.stop().pipe(Effect.ignore, Effect.forkIn(this.#scope)));
    this.#conversation.unloadClientThreads(client);
    this.#hooks.onProviderLost(client, lowMemoryStop);
    this.#exitRecovery.add(client.provider);
    this.#changesSinceExit.set(
      client.provider,
      this.#knownChange(client.provider, error instanceof ProviderSignInError ? "sign-in" : "process"),
    );
    this.#emitProviderError(client.provider, "exited", error);
    const ranFor = Date.now() - (this.#activatedAt.get(client.provider) ?? 0);
    const startedWell = ranFor >= STABLE_RUN_MS || this.#servedTurn.has(client);
    if (startedWell) this.#startFailures.delete(client.provider);
    const startStopped = !startedWell && this.#countStartFailure(client.provider, error.message);
    const attempts = this.#restartAttempts.get(client.provider) ?? 0;
    const stopped = startStopped || attempts >= 3;
    const providers = updateProviderStatus(this.#status.providers, client.provider, {
      state: error instanceof ProviderSignInError ? "sign-in-required" : "error",
      version: this.#cli.get(client.provider)?.version ?? null,
      message: startStopped
        ? this.#startStoppedMessage(client.provider, error.message)
        : this.#redactMcp(error.message),
    });
    const anotherProviderIsReady = this.#clients.size > 0 || this.#released.size > 0;

    if (stopped) {
      this.#setStatus(
        anotherProviderIsReady
          ? {
              phase: "ready",
              providers,
              capabilities: { ...this.#status.capabilities, chat: "ready" },
              message: null,
            }
          : {
              phase: "blocked",
              providers,
              capabilities: { ...this.#status.capabilities, chat: "unavailable" },
              message: startStopped
                ? this.#startStoppedMessage(client.provider, error.message)
                : `${agentProviderName(client.provider)} stopped repeatedly. Restart OpenBot after checking the CLI.`,
            },
      );
      this.#reportNotBack(client.provider);
      return;
    }

    const delayMs = 500 * 2 ** attempts;
    this.#restartAttempts.set(client.provider, attempts + 1);
    this.#setStatus(
      anotherProviderIsReady
        ? {
            phase: "ready",
            providers,
            capabilities: { ...this.#status.capabilities, chat: "ready" },
            message: null,
          }
        : {
            phase: "restarting",
            providers,
            capabilities: { ...this.#status.capabilities, chat: "unavailable" },
            message: `${agentProviderName(client.provider)} stopped. Retrying (${attempts + 1}/3)…`,
          },
    );
    this.#scheduleRestart(client.provider, delayMs);
  }

  #signInOpen(provider: AgentProvider): boolean {
    return (
      this.#cliLogin.has(provider) ||
      this.#providerConnectionCommands.has(provider) ||
      (provider === "codex" && this.#codexLogin.pending)
    );
  }

  #scheduleRestart(provider: AgentProvider, delayMs: number, afterTimeout = false, background = false): void {
    this.#cancelRestart(provider);
    if (background) this.#backgroundRetries.add(provider);
    this.#restartTimers.set(
      provider,
      setTimeout(() => {
        this.#restartTimers.delete(provider);
        if (afterTimeout && this.#signInOpen(provider)) {
          this.#scheduleRestart(provider, PROVIDER_RESTART_POLL_MS, afterTimeout, background);
          return;
        }
        this.#backgroundRetries.delete(provider);
        this.#restarting.add(provider);
        Effect.runFork(
          this.#restart(provider, afterTimeout, background).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                this.#restarting.delete(provider);
                this.#reportNotBack(provider);
              }),
            ),
            Effect.forkIn(this.#scope),
          ),
        );
      }, delayMs),
    );
  }

  #longStartWaitMs(provider: AgentProvider): number {
    return this.#slowStarts.get(provider) ?? this.#longStartTimeoutMs;
  }

  #defaultStartTimeoutMs(provider: AgentProvider): number | undefined {
    if (provider === "codex") return this.#longStartTimeoutMs;
    return diskRestoring() ? Math.max(this.#requestTimeoutMs, DISK_RESTORE_WAIT_MS) : undefined;
  }

  #countSlowStart(provider: AgentProvider, timedOutAfterMs: number | undefined): void {
    const nextMs = Math.max(this.#longStartTimeoutMs, this.#slowStarts.get(provider) ?? 0, 2 * (timedOutAfterMs ?? 0));
    this.#slowStarts.set(provider, Math.min(nextMs, 4 * this.#longStartTimeoutMs));
  }

  #startPaused(provider: AgentProvider): boolean {
    return (this.#startFailures.get(provider) ?? 0) >= START_FAILURE_LIMIT && !this.#clients.has(provider);
  }

  #startStopped(provider: AgentProvider): boolean {
    if ((this.#startFailures.get(provider) ?? 0) < START_FAILURE_LIMIT) return false;
    return this.#startWaitsForUser.has(provider);
  }

  #countStartFailure(provider: AgentProvider, reason?: string | null): boolean {
    const failures = (this.#startFailures.get(provider) ?? 0) + 1;
    this.#startFailures.set(provider, failures);
    if (failures < START_FAILURE_LIMIT) return false;
    this.#cancelRestart(provider);
    const waitsForUser = userMustFixStart(reason);
    if (waitsForUser) this.#startWaitsForUser.add(provider);
    else this.#startWaitsForUser.delete(provider);
    if (failures === START_FAILURE_LIMIT || waitsForUser)
      logger.warn("OpenBot stopped starting a provider by itself.", { provider, failures, waitsForUser });
    return true;
  }

  #pauseStartsUntilRequest(provider: AgentProvider): void {
    this.#startFailures.set(provider, START_FAILURE_LIMIT);
    this.#startWaitsForUser.delete(provider);
    this.#cancelRestart(provider);
    logger.warn("OpenBot stopped starting a provider by itself.", { provider, waitsForUser: false });
  }

  #cancelRestart(provider: AgentProvider): void {
    clearTimeout(this.#restartTimers.get(provider));
    this.#restartTimers.delete(provider);
    this.#backgroundRetries.delete(provider);
  }

  #startStoppedMessage(provider: AgentProvider, reason?: string | null): string {
    if (this.#startWaitsForUser.has(provider) && userMustFixStart(reason)) return reason;
    if (keepsStartReason(reason)) return reason;
    return sourceText("error.provider.startPaused", { provider: agentProviderName(provider) });
  }

  #fallBackToInstalledCli(provider: AgentProvider, cli: AgentCliInfo | null): boolean {
    const cliProvider = requireProviderDriver(provider).cliProvider ?? provider;
    const installed = this.#passedOverClis.get(provider);
    if (
      cli?.source !== "managed" ||
      installed?.source !== "system" ||
      installed.incomplete ||
      this.#installedFallback.has(cliProvider) ||
      this.#copyFallback.has(cliProvider)
    )
      return false;
    if (cliProvider === "opencode" && !sameMajorVersion(cli.version, installed.version)) {
      logger.warn(
        "OpenBot's OpenCode did not start, and the installed OpenCode of another major version does not run.",
        {
          provider,
          version: cli.version,
          installedVersion: installed.version,
        },
      );
      return false;
    }
    logger.warn("OpenBot's provider CLI did not start, so the installed CLI runs.", {
      provider,
      version: cli.version,
      installedVersion: installed.version,
    });
    this.#installedFallback.add(cliProvider);
    this.#copyChosen.delete(cliProvider);
    this.#startFailures.delete(provider);
    this.#resetRestarts(provider);
    this.#scheduleRestart(provider, 0, true);
    return true;
  }

  #copyCanReplace(provider: AgentProvider, cli: AgentCliInfo | null): boolean {
    const cliProvider = requireProviderDriver(provider).cliProvider ?? provider;
    const copyVersion = this.#unusedCopyVersions.get(provider);
    return (
      cliProvider === "opencode" &&
      cli?.source === "system" &&
      copyVersion !== undefined &&
      sameMajorVersion(copyVersion, cli.version) &&
      !this.#installedChosen.has(cliProvider) &&
      !this.#installedFallback.has(cliProvider) &&
      !this.#copyFallback.has(cliProvider)
    );
  }

  #fallBackToCopy(provider: AgentProvider, cli: AgentCliInfo | null): boolean {
    if (!cli || !this.#copyCanReplace(provider, cli)) return false;
    logger.warn("The installed provider CLI did not start, so OpenBot's copy runs.", {
      provider,
      installedVersion: cli.version,
      version: this.#unusedCopyVersions.get(provider),
    });
    this.#copyFallback.add(requireProviderDriver(provider).cliProvider ?? provider);
    this.#startFailures.delete(provider);
    this.#resetRestarts(provider);
    this.#scheduleRestart(provider, 0, true);
    return true;
  }

  #showStartStopped(provider: AgentProvider): string {
    this.#copyFallback.delete(provider);
    const row = this.#status.providers?.find((candidate) => candidate.id === provider);
    const message = this.#startStoppedMessage(provider, row?.message);
    this.#setStatus({
      providers: updateProviderStatus(this.#status.providers, provider, {
        state: "error",
        version: this.#cli.get(provider)?.version ?? row?.version ?? null,
        message,
      }),
    });
    return message;
  }

  #resetRestarts(provider: AgentProvider): void {
    this.#restartAttempts.delete(provider);
    this.#unreachableServices.delete(provider);
    this.#endSignInRecheck(provider);
    this.#cancelRestart(provider);
  }

  readonly #restart = Effect.fn("ProviderRuntime.restart")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    afterTimeout = false,
    background = false,
  ) {
    const disposals = this.#disposals;
    for (let pending = this.#providerStarts.get(provider); pending; pending = this.#providerStarts.get(provider)) {
      const currentStart = pending;
      yield* Deferred.await(currentStart).pipe(Effect.ignore);
    }
    if (this.#hooks.isStopping() || disposals !== this.#disposals || this.#clients.has(provider)) return;
    const notifyReady =
      !afterTimeout || this.#exitRecovery.has(provider) || (this.#clients.size === 0 && this.#released.size === 0);
    yield* this.#startProvider(
      provider,
      { notifyReady, background, quietUnusedFailure: afterTimeout },
      "restarting",
    ).pipe(
      Effect.catch((failure) => Effect.sync(() => this.#emitProviderError(provider, "restart_failed", failure.cause))),
    );
    if (!background) recordRestartActivity();
  }, Effect.uninterruptible);

  #showOpenCodeStillStarting(failure: Omit<AgentProviderStatus, "id">, retryMessage: string): string {
    const message = this.#restartTimers.has("opencode")
      ? sourceText("error.provider.opencodeStillStarting")
      : retryMessage;
    this.#setStatus({
      providers: updateProviderStatus(this.#status.providers, "opencode", { ...failure, message }),
    });
    return message;
  }

  #retryAfterTimeout(provider: AgentProvider, schedule: boolean): string {
    return sourceText(
      this.#scheduleStartRetry(provider, schedule) ? "error.provider.cliTimedOut" : "error.provider.cliTimedOutRefresh",
      { provider: agentProviderName(provider) },
    );
  }

  signInRecheckPending(provider: AgentProvider): boolean {
    return this.#signInRechecks.has(provider);
  }

  #recoverLoginPath(): void {
    if (this.#recoveringLoginPath || this.#notFoundWithoutShell.size === 0) return;
    this.#recoveringLoginPath = true;
    Effect.runFork(
      recoverLoginPath().pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#recoveringLoginPath = false;
          }),
        ),
        Effect.flatMap((recovered) => (recovered ? this.#startNotFoundProviders() : Effect.void)),
        Effect.ignore,
        Effect.forkIn(this.#scope),
      ),
    );
  }

  readonly #startNotFoundProviders = Effect.fn("ProviderRuntime.startNotFoundProviders")(function* (
    this: ProviderRuntime,
  ) {
    const notFound = [...this.#notFoundWithoutShell];
    this.#notFoundWithoutShell.clear();
    yield* this.#connectTogether(notFound, true, (provider) => {
      const state = this.#status.providers?.find((row) => row.id === provider)?.state;
      return !this.#hooks.isStopping() && !this.#off.has(provider) && (state === "error" || state === "not-installed");
    });
  }, Effect.uninterruptible);

  recheckAfterWake(): void {
    if (this.#hooks.isStopping()) return;
    this.#recoverLoginPath();
    for (const driver of BUILT_IN_PROVIDER_DRIVERS) {
      const provider = driver.id;
      this.#retryUsageAfterWake(provider);
      if (this.#providerAccounts && !this.#off.has(provider))
        Effect.runFork(this.#providerAccounts.recheckFailed(provider));
      if (
        !driver.hasSavedSignIn?.() ||
        !this.signInRequired(provider) ||
        this.#signInRechecks.has(provider) ||
        this.#cliLogin.has(provider) ||
        this.#providerConnectionCommands.has(provider)
      )
        continue;
      this.#recheckSignIn(provider, true);
    }
  }

  #firstSignInFailure(provider: AgentProvider): boolean {
    if (!requireProviderDriver(provider).rechecksFirstSignInFailure) return false;
    if (this.#firstSignInFailureRechecked.has(provider)) return false;
    this.#firstSignInFailureRechecked.add(provider);
    return true;
  }

  #recheckSignIn(provider: AgentProvider, woke: boolean): void {
    const current = this.#signInRechecks.get(provider);
    if ((!current && !woke) || current?.timer) return;
    const attempts = current?.attempts ?? 0;
    const delayMs = (
      requireProviderDriver(provider).hasSavedSignIn?.() ? LONG_SIGN_IN_RECHECK_DELAYS_MS : SIGN_IN_RECHECK_DELAYS_MS
    )[attempts];
    if (delayMs === undefined) {
      this.#giveUpSignInRecheck(provider);
      return;
    }
    const timer = setTimeout(() => {
      const recheck = this.#signInRechecks.get(provider);
      if (recheck?.timer !== timer) return;
      recheck.timer = null;
      if (this.#hooks.isStopping() || this.#clients.has(provider) || this.#signInOpen(provider)) {
        this.#giveUpSignInRecheck(provider);
        return;
      }
      if (this.#providerStarts.has(provider) && requireProviderDriver(provider).rechecksFirstSignInFailure) {
        recheck.attempts -= 1;
        this.#recheckSignIn(provider, false);
        return;
      }
      Effect.runFork(
        this.#startProvider(provider, { preserveCheckErrors: true, quietUnusedFailure: true }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              if (this.#signInRechecks.get(provider)?.timer === null) this.#giveUpSignInRecheck(provider);
            }),
          ),
          Effect.ignore,
          Effect.forkIn(this.#scope),
        ),
      );
    }, delayMs);
    timer.unref();
    this.#signInRechecks.set(provider, { attempts: attempts + 1, timer });
  }

  #giveUpSignInRecheck(provider: AgentProvider): void {
    if (!this.#signInRechecks.has(provider)) return;
    this.#endSignInRecheck(provider);
    this.#hooks.onSignInRecheckEnded?.();
  }

  #endSignInRecheck(provider: AgentProvider): void {
    const recheck = this.#signInRechecks.get(provider);
    if (recheck?.timer) clearTimeout(recheck.timer);
    this.#signInRechecks.delete(provider);
  }

  #scheduleStartRetry(provider: AgentProvider, schedule: boolean): boolean {
    if (!schedule || this.#quickRetriesUsed(provider)) return false;
    const attempts = this.#restartAttempts.get(provider) ?? 0;
    this.#restartAttempts.set(provider, attempts + 1);
    this.#scheduleRestart(provider, 5_000 * 2 ** attempts, true);
    return true;
  }

  #scheduleUnreachableRetry(provider: AgentProvider, schedule: boolean): boolean {
    if (!schedule) return false;
    if (!this.#scheduleStartRetry(provider, true))
      this.#scheduleRestart(provider, this.#unreachableRetryMs, true, true);
    return true;
  }

  #endOutage(provider: AgentProvider): void {
    if (this.#unreachableServices.delete(provider)) this.#restartAttempts.delete(provider);
    if (this.#backgroundRetries.has(provider)) this.#cancelRestart(provider);
  }

  #quickRetriesUsed(provider: AgentProvider): boolean {
    return (this.#restartAttempts.get(provider) ?? 0) >= QUICK_START_RETRIES;
  }

  readonly #refreshModelCatalog = Effect.fn("ProviderRuntime.refreshModelCatalog")(function* (
    this: ProviderRuntime,
    scope?: ModelRefreshScope,
  ) {
    if (!scope) this.#modelsReadAt = Date.now();
    const errorSerialAtStart = this.#errorSerial;
    this.#catalogRefreshes++;
    const { fresh, timedOut, failed, sourceChanged } = yield* this.#modelCatalog.refresh(scope).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.#catalogRefreshes--;
        }),
      ),
    );
    let changed = false;
    for (const provider of fresh) {
      const lastError = this.#lastErrors.get(provider);
      if (!lastError || lastError.serial > errorSerialAtStart) continue;
      this.#lastErrors.delete(provider);
      changed = true;
    }
    for (const [provider, cause] of timedOut)
      if (this.#relisting.has(provider)) this.#heldListTimeouts.set(provider, cause);
    if (changed || sourceChanged) this.#setStatus({});
    for (const provider of timedOut.keys()) {
      if (this.#relisting.has(provider)) continue;
      this.#relisting.add(provider);
      yield* this.#relistModels(provider).pipe(
        Effect.ensuring(Effect.sync(() => this.#releaseRelisting(provider))),
        Effect.forkIn(this.#scope),
      );
    }
    for (const provider of failed) {
      const client = this.#clients.get(provider);
      if (!client || this.#relistedAfterFailure.has(client)) continue;
      this.#relistedAfterFailure.add(client);
      yield* Effect.gen({ self: this }, function* () {
        for (const delayMs of FAILED_MODEL_LIST_RETRY_DELAYS_MS) {
          yield* Effect.sleep(delayMs);
          if (this.#clients.get(provider) !== client) return;
          if (yield* this.#relistModels(provider)) return;
        }
      }).pipe(Effect.forkIn(this.#scope));
    }
    return fresh;
  });

  readonly #listModelsWhileOthersStart = Effect.fn("ProviderRuntime.listModelsWhileOthersStart")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    if (yield* this.#modelCatalog.relist(provider, { quiet: true, onlyFirstList: true })) this.#setStatus({});
  });

  readonly #relistModels = Effect.fn("ProviderRuntime.relistModels")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const errorSerialAtStart = this.#errorSerial;
    if (!(yield* this.#modelCatalog.relist(provider))) return false;
    const lastError = this.#lastErrors.get(provider);
    if (lastError && lastError.serial <= errorSerialAtStart) this.#lastErrors.delete(provider);
    this.#setStatus({});
    const client = this.#clients.get(provider);
    if (client) yield* this.#hooks.onModelsRelisted?.(provider, this.configRevision(client)) ?? Effect.void;
    return true;
  });

  readonly #rereadModels = Effect.fn("ProviderRuntime.rereadModels")(function* (this: ProviderRuntime) {
    if (this.#hooks.isStopping() || this.#status.phase !== "ready") return;
    const now = Date.now();
    const listsDue = now - this.#modelsReadAt >= MODEL_LIST_REREAD_MS;
    const fixedListsDue = now - this.#fixedListsReadAt >= MODEL_LIST_REREAD_MS;
    if (!listsDue && !fixedListsDue) return;
    if (listsDue) this.#modelsReadAt = now;
    if (fixedListsDue) this.#fixedListsReadAt = now;
    const isDue = (provider: AgentProvider) =>
      requireProviderDriver(provider).catalog?.listFixedAtStart ? fixedListsDue : listsDue;
    yield* this.#rereadAccountModels(isDue).pipe(Effect.forkIn(this.#scope));
    if (fixedListsDue) yield* this.#rereadStoppedModels().pipe(Effect.forkIn(this.#scope));
    const providers = [...this.#clients.keys()].filter(
      (provider) =>
        BUILT_IN_PROVIDER_DRIVERS.find((driver) => driver.id === provider)?.catalog?.relistWhileRunning &&
        isDue(provider) &&
        !this.#off.has(provider) &&
        !this.#relisting.has(provider),
    );
    if (providers.length === 0) return;
    for (const provider of providers) this.#relisting.add(provider);
    yield* Effect.forEach(
      providers,
      (provider) =>
        this.#rereadRunningModels(provider).pipe(Effect.ensuring(Effect.sync(() => this.#releaseRelisting(provider)))),
      { concurrency: "unbounded", discard: true },
    );
  });

  readonly #rereadRunningModels = Effect.fn("ProviderRuntime.rereadRunningModels")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ) {
    const errorSerialAtStart = this.#errorSerial;
    const program = this.#programOnDisk(provider);
    const list = () =>
      JSON.stringify([
        this.#modelCatalog.list().filter((model) => model.provider === provider),
        this.#modelCatalog.source(provider) ?? null,
      ]);
    const before = list();
    const showHeldTimeout = () => {
      if (!this.#heldListTimeouts.has(provider)) return;
      this.#recordProviderError(provider, this.#heldListTimeouts.get(provider));
      this.#setStatus({});
    };
    const listed = yield* this.#modelCatalog.relist(provider, {
      quiet: true,
      onQuietFailure: showHeldTimeout,
      newProcess: true,
    });
    if (!listed) return false;
    if (program) this.#listedPrograms.set(provider, program);
    yield* this.#hooks.onModelsReread?.(provider) ?? Effect.void;
    const lastError = this.#lastErrors.get(provider);
    const errorEnded = lastError !== undefined && lastError.serial <= errorSerialAtStart;
    if (errorEnded) this.#lastErrors.delete(provider);
    if (errorEnded || list() !== before) this.#setStatus({});
    return true;
  });

  readonly #rereadStoppedModels = Effect.fn("ProviderRuntime.rereadStoppedModels")(function* (this: ProviderRuntime) {
    for (const provider of this.#stoppedForIdleness) {
      const cli = this.#cli.get(provider);
      if (cli && requireProviderDriver(provider).catalog?.listFixedAtStart)
        yield* this.#rereadStoppedProvider(provider, cli);
    }
  });

  readonly #rereadStoppedProvider = Effect.fn("ProviderRuntime.rereadStoppedProvider")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    cli: AgentCliInfo,
  ) {
    const mayRead = () =>
      this.wakesAfterIdleStop(provider) && !this.#providerChanging(provider) && this.#cli.get(provider) === cli;
    if (!mayRead()) return false;
    const program = this.#programOnDisk(provider);
    const result = yield* Effect.result(
      this.#withShortLivedClient(provider, cli, (client) =>
        this.#modelCatalog.read(client, requireProviderDriver(provider).catalog, this.#requestTimeoutMs),
      ),
    );
    if (Result.isFailure(result)) logger.warn("A stopped provider did not list its models.", { provider });
    if (Result.isFailure(result) || !result.success.listed || !mayRead()) return false;
    if (program) this.#listedPrograms.set(provider, program);
    const previous = this.#modelCatalog.list().filter((model) => model.provider === provider);
    const models = withKnownModels(result.success.models, previous);
    if (isDeepStrictEqual(previous, models)) return true;
    this.#modelCatalog.replaceProviderModels(provider, models);
    yield* this.#hooks.onModelsReread?.(provider) ?? Effect.void;
    this.#setStatus({});
    return true;
  });

  #rereadAccountModels(isDue: (provider: AgentProvider) => boolean): Effect.Effect<boolean> {
    const accounts = new Map<string, AgentProvider>();
    for (const { client, accountId } of this.#confined.values()) {
      if (accountId === null || this.#off.has(client.provider) || !isDue(client.provider)) continue;
      if (requireProviderDriver(client.provider).catalog?.relistWhileRunning) accounts.set(accountId, client.provider);
    }
    return Effect.forEach(
      accounts,
      ([id, provider]) => this.#providerAccounts?.readAgentModels(provider, id) ?? Effect.succeed(true),
      { concurrency: "unbounded" },
    ).pipe(Effect.map((listed) => listed.every(Boolean)));
  }

  #relistLateModels(client: AgentClient): void {
    const provider = client.provider;
    const account = this.#clientAccount(client);
    if (account && this.#providerAccounts) {
      Effect.runFork(
        this.#providerAccounts.readAgentModels(provider, account.id, client).pipe(Effect.forkIn(this.#scope)),
      );
      return;
    }
    if (this.#clients.get(provider) !== client) return;
    if (this.#relisting.has(provider)) {
      this.#lateRelists.add(provider);
      return;
    }
    this.#relisting.add(provider);
    Effect.runFork(
      this.#relistModels(provider).pipe(
        Effect.ensuring(Effect.sync(() => this.#releaseRelisting(provider))),
        Effect.forkIn(this.#scope),
      ),
    );
  }

  #releaseRelisting(provider: AgentProvider): void {
    this.#relisting.delete(provider);
    this.#heldListTimeouts.delete(provider);
    const client = this.#clients.get(provider);
    if (this.#lateRelists.delete(provider) && client) this.#relistLateModels(client);
  }

  #emitProviderError(provider: AgentProvider, kind: string, error: unknown, agentId?: string): void {
    this.#recordProviderError(provider, error);
    let context: FailureContext | undefined;
    if (kind === "exited") {
      const cause = classifyFailure(error);
      context = { causeCode: cause === "unknown" ? "provider_exited" : cause };
    }
    this.#emitError(`${provider}_${kind}`, error, agentId, context);
    this.#setStatus({});
  }

  #agentNeedsProvider(provider: AgentProvider): boolean {
    return this.#hooks.isProviderAssigned(provider) || this.#hooks.isProviderReservedByAgent?.(provider) === true;
  }

  #reportQuietStartFailure(provider: AgentProvider, error: unknown): void {
    this.#recordProviderError(provider, error);
    this.#reportFailure(`${provider}_start_failed`, error);
    this.#setStatus({});
  }

  #configuredMcpServerIn(message: string): { name: string; builtIn: boolean } | null {
    const configs = this.#credentials.mcpServers();
    const builtIn = (id: string) => id === COMPUTER_USE_MCP_SERVER_ID || id === GITHUB_CONNECTOR_MCP_SERVER_ID;
    const bounded = (text: string, before: string, after: string) =>
      new RegExp(`${before}${RegExp.escape(text)}${after}`, "u").test(message);
    const byHost = configs
      .flatMap((config) => {
        const url = config.transport === "http" ? URL.parse(config.url) : null;
        return url?.host && bounded(url.host, "(?<=//|@)", "(?![\\w.-])") ? [{ config, path: url.pathname }] : [];
      })
      .sort((a, b) => b.path.length - a.path.length);
    const byUrl = byHost.find((row) => row.path !== "/" && message.includes(row.path)) ?? byHost[0];
    if (byUrl) return { name: byUrl.config.name, builtIn: builtIn(byUrl.config.id) };
    const word = (text: string) => bounded(text, "(?<![\\w-])", "(?![\\w-])");
    const named = (name: string) => {
      const given = providerMcpServerName(name);
      const devinName = devinMcpServerName(given);
      return (
        (name !== "" && word(name)) ||
        (devinName !== given && word(devinName)) ||
        (/[A-Za-z0-9]/u.test(given) && (word(given) || word(grokMcpServerName(given))))
      );
    };
    const config = configs.find((row) => named(row.name));
    if (config) return { name: config.name, builtIn: builtIn(config.id) };
    const handedOff = this.#mcpHandoff.names().find(named);
    return handedOff ? { name: handedOff, builtIn: false } : null;
  }

  #reportMcpServerFailure(
    provider: AgentProvider,
    server: string,
    message: string,
    signIn = isMcpSignInDiagnostic(message),
    conversation: string | null = null,
  ): void {
    const codex = provider === "codex";
    const kind = signIn ? "sign_in" : codex ? codexMcpFailureKind(message) : mcpProviderFailureKind(message);
    const key = mcpFailureReportKey(provider, server, kind, conversation);
    if (this.#reportedMcpFailures.has(key)) return;
    this.#reportedMcpFailures.add(key);
    if (this.#reportedMcpFailures.size > REPORTED_MCP_FAILURES_LIMIT) {
      const [oldest] = this.#reportedMcpFailures;
      if (oldest !== undefined) this.#reportedMcpFailures.delete(oldest);
    }
    const text = codex
      ? codexMcpFailureText(kind, server)
      : sourceText(MCP_PROVIDER_FAILURE_TEXT[kind], { provider: agentProviderName(provider), name: server });
    if (kind === "sign_in" && this.#reportMcpSignIn) this.#reportMcpSignIn(provider, server, text);
    else if (kind === "refused_list" && this.#reportRefusedMcpToolList) this.#reportRefusedMcpToolList(server, text);
    else this.#emitError("mcp_server_not_started", text);
  }

  #reportGitHubToolsFailure(provider: AgentProvider): void {
    const key = [provider, GITHUB_CONNECTOR_MCP_SERVER_ID].join("\u0000");
    if (this.#reportedMcpFailures.has(key)) return;
    this.#reportedMcpFailures.add(key);
    this.#emitError(
      "mcp_server_not_started",
      sourceText("error.backend.githubToolsNotStarted", { provider: agentProviderName(provider) }),
    );
  }

  #boundChat(externalThreadId: string | null | undefined): McpSessionChat | null {
    const agentId = externalThreadId ? this.#conversation.agentForThread(externalThreadId) : undefined;
    return externalThreadId && agentId && this.#conversation.isChatSession(externalThreadId)
      ? { agentId, threadId: this.#conversation.publicThreadId(agentId, externalThreadId) }
      : null;
  }

  #recordProviderError(provider: AgentProvider, error: unknown): void {
    const message = shortenDiagnostic(
      this.#redactMcp(redactText(error instanceof Error ? error.message : String(error))),
    );
    this.#errorSerial += 1;
    this.#lastErrors.set(provider, { message, at: Date.now(), serial: this.#errorSerial });
    logger.warn("A provider failed.", { provider, message });
  }

  readonly #refreshUsage = Effect.fn("ProviderRuntime.refreshUsage")(function* (
    this: ProviderRuntime,
    client: AgentClient,
    model?: string,
    emit = true,
    released = false,
    onAdopted?: (forgets: number) => void,
  ) {
    let forgets = this.#usageForgets.get(client.provider) ?? 0;
    const startedAsOwn = this.#clients.get(client.provider) === client;
    if (client.provider === "codex" && !(yield* this.#readCodexRoute(client))) {
      if (this.#clients.get(client.provider) === client && (this.#usageForgets.get(client.provider) ?? 0) === forgets) {
        this.#lastUsage.delete(client.provider);
        this.#ownResetCredits.delete(client.provider);
        this.#usageUnreported.add(client.provider);
      }
      return { limits: [] } satisfies AccountUsage;
    }
    const readsCodexAccount =
      client.provider === "codex" &&
      (model === defaultUsageModel("codex") || !this.#codexAccountReadAt.has(client)) &&
      Date.now() - (this.#codexAccountReadAt.get(client) ?? 0) >= USAGE_READ_INTERVAL_MS;
    const rateLimitsRead = client
      .request(
        "account/rateLimits/read",
        client.provider === "codex" ? undefined : { model },
        decodeAccountRateLimitsReadResult,
      )
      .pipe(
        toProviderOperationFailed,
        Effect.catch((failure) => this.#checkRefusedSignIn(client, failure, released)),
      );
    const rateLimits = readsCodexAccount
      ? (yield* Effect.all(
          [
            rateLimitsRead,
            client.request("account/read", { refreshToken: false }, accountReadDecoder("codex"), 5_000).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  this.#codexAccountReadAt.set(client, Date.now());
                  if (this.#clients.get("codex") === client) this.#noteOwnPlan(client);
                }),
              ),
              Effect.ignore,
            ),
          ],
          { concurrency: "unbounded" },
        ))[0]
      : yield* rateLimitsRead;
    if (rateLimits.signedInEmail) {
      const adoptedForgets = yield* this.#followSignedInAccount(client, rateLimits.signedInEmail);
      if (adoptedForgets !== null && (this.#usageForgets.get(client.provider) ?? 0) === adoptedForgets) {
        forgets = adoptedForgets;
        onAdopted?.(adoptedForgets);
      }
    }
    const isOwnCurrent =
      this.#clients.get(client.provider) === client && (this.#usageForgets.get(client.provider) ?? 0) === forgets;
    if (client.provider === "codex" && (!startedAsOwn || isOwnCurrent))
      this.#lastCodexRateLimits.set(client, { rateLimits, readAt: Date.now() });
    if (rateLimits.rateLimitResetCredits !== undefined) {
      const available = rateLimits.rateLimitResetCredits?.availableCount ?? null;
      this.#resetCredits.set(client, available);
      if (isOwnCurrent) this.#ownResetCredits.set(client.provider, available);
    }
    const usage = normalizeAccountUsage(rateLimits, client.provider === "codex" ? model : undefined);
    this.#noteCredits(
      client,
      usage.limits.find((limit) => limit.id === client.provider),
    );
    if (isOwnCurrent && model === defaultUsageModel(client.provider)) {
      this.#keepUsage(client.provider, usage);
      this.#usageGate(client.provider).succeeded();
    }
    if (emit && (!startedAsOwn || isOwnCurrent))
      this.#emit({ type: "usage-changed", usage: { limits: structuredClone(usage.limits) } });
    return structuredClone(usage);
  });

  #noteOwnPlan(client: AgentClient): void {
    const own = this.#accounts.get(client.provider);
    const planType = client.accountPlan?.();
    if (own && planType) this.#accounts.set(client.provider, { ...own, planType });
  }

  readonly #checkRefusedSignIn = Effect.fn("ProviderRuntime.checkRefusedSignIn")(function* (
    this: ProviderRuntime,
    client: AgentClient,
    failure: ProviderOperationFailed,
    released: boolean,
  ): Effect.fn.Return<never, ProviderOperationFailed> {
    const { provider } = client;
    const own = released || this.#clients.get(provider) === client;
    const signedIn = own ? !this.#ownSignedOut.has(provider) : this.#clientAccount(client) !== null;
    if (!signedIn || !codexRefusedSignIn(provider, failure)) return yield* failure;
    const renewed = yield* Effect.result(
      client.request(
        "account/read",
        { refreshToken: true },
        accountReadDecoder(provider),
        CODEX_START_ACCOUNT_READ_TIMEOUT_MS,
      ),
    );
    const ended = Result.isFailure(renewed)
      ? codexRefusedSignIn(provider, renewed.failure)
      : renewed.success.account === null;
    if (!ended) return yield* failure;
    if (this.#clients.get(provider) === client) yield* this.#leaveEndedSignIn(provider);
    return yield* new ProviderOperationFailed({
      cause: new ProviderSignInError({ message: this.#noAccountMessage(provider) }),
    });
  }, Effect.uninterruptible);

  readonly #leaveEndedSignIn = Effect.fn("ProviderRuntime.leaveEndedSignIn")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
  ): Effect.fn.Return<void> {
    if (provider !== "codex" || this.#ownSignedOut.has(provider) || this.#hooks.isStopping()) return;
    if (this.#restartsWhenIdle.has(provider)) return;
    if (this.#endedSignInStaysListed.has(provider) && this.#runsWithoutOwnSignIn(provider)) return;
    const client = this.#clients.get(provider);
    const replaced = this.#endedSignInClients.get(provider);
    if (client && replaced && replaced !== client) {
      if (this.#runsWithoutOwnSignIn(provider)) {
        this.#endedSignInStaysListed.add(provider);
        return;
      }
      if (this.#hooks.isProviderBusy(provider) || this.#signInOpen(provider)) return;
      this.#forgetUsage(provider);
      yield* this.#endSignedOutClient(provider, this.#disposals).pipe(Effect.ignore, Effect.forkIn(this.#scope));
      return;
    }
    if (client) this.#endedSignInClients.set(provider, client);
    logger.warn("The sign-in of a provider ended.", { provider });
    this.#forgetUsage(provider);
    yield* this.#restartWhenIdle(provider, false).pipe(Effect.ignore, Effect.forkIn(this.#scope));
  });

  readonly #followSignedInAccount = Effect.fn("ProviderRuntime.followSignedInAccount")(function* (
    this: ProviderRuntime,
    client: AgentClient,
    signedInEmail: string,
  ): Effect.fn.Return<number | null> {
    const { provider } = client;
    const saved = this.#accounts.get(provider);
    if (!saved || this.#clients.get(provider) !== client) return null;
    const email = signedInEmail.toLowerCase();
    if (saved.email?.toLowerCase() === email || this.#checkedSignedInEmails.get(client) === email) return null;
    const read = yield* Effect.result(
      client.request("account/read", { refreshToken: false }, accountReadDecoder(provider), 5_000).pipe(
        Effect.tap(({ account }) =>
          providerStep(() => {
            if (account) requireProviderDriver(provider).validateAccount?.(account);
          }),
        ),
      ),
    );
    if (Result.isFailure(read)) {
      logger.warn("Could not read the provider account after its sign-in changed.", { provider });
      return null;
    }
    this.#checkedSignedInEmails.set(client, email);
    const account = read.success.account;
    if (!account) return null;
    return yield* this.#adoptOwnAccount(provider, account, () => this.#clients.get(provider) === client);
  });

  readonly #adoptOwnAccount = Effect.fn("ProviderRuntime.adoptOwnAccount")(function* (
    this: ProviderRuntime,
    provider: AgentProvider,
    account: NonNullable<AccountReadResult["account"]>,
    isCurrent: () => boolean,
  ): Effect.fn.Return<number | null> {
    const current = this.#accounts.get(provider);
    if (!current || !isCurrent() || !accountChanged(current, account)) return null;
    this.#accounts.set(provider, account);
    this.#forgetUsage(provider);
    const adoptedForgets = this.#usageForgets.get(provider) ?? 0;
    const row = this.#status.providers?.find((candidate) => candidate.id === provider);
    if (row)
      this.#setStatus({
        providers: updateProviderStatus(this.#status.providers, provider, { ...row, email: account.email ?? null }),
      });
    if (this.#providerAccounts && provider !== "acp") yield* this.#providerAccounts.checkAll(provider);
    return adoptedForgets;
  });

  #readCodexRoute(client: AgentClient) {
    const cached = this.#codexRoutesToOpenai.get(client);
    if (cached && Date.now() - cached.readAt < USAGE_READ_INTERVAL_MS) return Effect.succeed(cached.routesToOpenai);
    return readCodexRoutesToOpenai(client, providerCheckTimeoutMs(5_000)).pipe(
      Effect.tap((routesToOpenai) =>
        Effect.sync(() => this.#codexRoutesToOpenai.set(client, { routesToOpenai, readAt: Date.now() })),
      ),
      Effect.catch(() =>
        Effect.sync(() => {
          logger.warn("Codex did not give its model route. OpenBot reads the ChatGPT usage.");
          return this.#codexRoutesToOpenai.get(client)?.routesToOpenai ?? true;
        }),
      ),
    );
  }

  #setStatus(patch: Partial<AgentStatus>): void {
    const available: AgentProvider[] = [];
    let unready = false;
    if (patch.providers) {
      logProviderStateChanges(this.#status.providers ?? [], patch.providers, this.#redactMcp);
      for (const row of patch.providers) if (row.state === "not-installed") this.#lastErrors.delete(row.id);
      for (const row of patch.providers) {
        const current = this.#status.providers?.find((candidate) => candidate.id === row.id);
        if (row.state === "sign-in-required") this.#endSignInRefusal(row.id);
        if (row.state === "available" && current?.state !== "available") available.push(row.id);
        if (current?.state === "available" && current.off !== true && (row.state !== "available" || row.off === true))
          unready = true;
      }
    }
    this.#status = {
      ...this.#status,
      ...patch,
      capabilities: patch.capabilities ?? this.#status.capabilities,
    };
    this.#emit({ type: "status", status: this.status() });
    for (const provider of available) this.#hooks.onProviderResumed(provider);
    if (unready) this.#hooks.onProvidersUnready?.();
  }
}

export class ProviderOperationFailed extends Schema.TaggedError<ProviderOperationFailed>()("ProviderOperationFailed", {
  cause: Schema.Defect(),
}) {}
const { sync: providerStep, rewrap: toProviderOperationFailed } = causeHelpers(ProviderOperationFailed);

const usageReadDeadline = Effect.timeoutOrElse({
  duration: ACCOUNT_USAGE_READ_TIMEOUT_MS,
  orElse: () => Effect.fail(new ProviderOperationFailed({ cause: new Error("Usage read timed out.") })),
});

const DIAGNOSTIC_LOG_TEXTS: Partial<Record<AgentProvider, string>> = {
  codex: "Codex logged a diagnostic.",
  grok: "Grok logged a diagnostic.",
  hermes: "Hermes logged a diagnostic.",
  acp: "A custom agent logged a diagnostic.",
  devin: "Devin logged a diagnostic.",
  mistral: "Mistral Vibe logged a diagnostic.",
};

type CliSignInCommand = Extract<ReturnType<typeof requireProviderDriver>["signIn"], { kind: "cli-command" }>["command"];

const spawnCliSignIn = Effect.fnUntraced(function* (
  cli: AgentCliInfo,
  command: CliSignInCommand,
  region: SignInRegion,
  browser: Readonly<Record<string, string>>,
) {
  const { argv, savedSignIn } = command;
  const target = cliSpawnTarget(cli.executable, typeof argv === "function" ? yield* argv(cli, region) : argv);
  const env = { ...process.env, ...cliPathEnvironment(cli), ...command.env(cli, region), ...browser };
  const watch = yield* watchSavedSignIn(savedSignIn?.(cli, env));
  const child = yield* Effect.acquireRelease(
    Effect.try({
      try: () =>
        spawn(target.command, target.args, {
          cwd: process.cwd(),
          env,
          stdio: command.failureText ? ["ignore", "pipe", "pipe"] : "ignore",
          shell: false,
          windowsHide: process.platform === "win32",
          windowsVerbatimArguments: target.windowsVerbatimArguments,
        }),
      catch: (cause) => new CliLoginFailed({ cause }),
    }),
    (child) => stopProcessTree(child).pipe(Effect.orDie),
  );
  return { child, done: orNewSavedSignIn(waitForSignInProcess(child, command), watch) };
});

function capturedLinkSignIn(provider: AgentProvider): boolean {
  return process.platform === "win32" && agentProviderDescriptor(provider).windowsCodeSignIn === "link";
}

const startCapturedLinkSignIn = Effect.fnUntraced(function* (cli: AgentCliInfo, command: CliSignInCommand) {
  const prompt = Deferred.makeUnsafe<CliCodePrompt>();
  const browser = yield* captureBrowser((verificationUrl) => {
    Deferred.doneUnsafe(prompt, Effect.succeed({ flow: "link", verificationUrl }));
    return Promise.resolve();
  });
  const { child, done } = yield* spawnCliSignIn(cli, command, "global", browser);
  const waiting = yield* Effect.forkScoped(done);
  return linkSignIn(prompt, child, Fiber.join(waiting));
});

function linkSignIn(
  prompt: Deferred.Deferred<CliCodePrompt>,
  child: RunningProcess,
  done: CliLoginProcess["done"],
): CliLoginProcess {
  const noLink = () => new CliCodeLoginFailed({ cause: new Error(sourceText("error.provider.codeLoginNoLink")) });
  return {
    child,
    done,
    prompt: Effect.raceFirst(
      Deferred.await(prompt),
      done.pipe(
        Effect.as(null),
        Effect.mapError(
          (error) =>
            new CliCodeLoginFailed({ cause: error.cause instanceof ProviderSignInError ? error.cause : error }),
        ),
      ),
    ).pipe(
      Effect.timeoutOrElse({ duration: PROMPT_TIMEOUT_MS, orElse: () => Effect.fail(noLink()) }),
      Effect.tapError(() => stopProcessTree(child).pipe(Effect.ignore)),
    ),
    submit() {
      throw new Error(sourceText("error.provider.codeLoginNotWaiting"));
    },
  };
}

function withSignIn(
  change: SharedProcessChange | undefined,
  previous: AccountReadResult["account"] | undefined,
  next: AccountReadResult["account"],
): SharedProcessChange {
  if (change !== "process") return change ?? "settings";
  if (!previous || !next) return previous || next ? "sign-in" : "process";
  const identified = Boolean(next.email || next.organization);
  return identified && !accountChanged(previous, next) ? "process" : "sign-in";
}

function accountChanged(
  previous: NonNullable<AccountReadResult["account"]>,
  next: NonNullable<AccountReadResult["account"]>,
): boolean {
  return (
    previous.type !== next.type ||
    previous.email !== next.email ||
    previous.organization !== next.organization ||
    previous.planType !== next.planType ||
    previous.apiHost !== next.apiHost
  );
}

function codexRefusedSignIn(provider: AgentProvider, failure: { readonly cause: unknown }): boolean {
  return provider === "codex" && classifyUserError(failure.cause) === "auth";
}

function rateLimitsWindowResetSince(rateLimits: AccountRateLimitsReadResult, sinceMs: number): boolean {
  const now = Date.now() / 1_000;
  const since = sinceMs / 1_000;
  const windows = [
    rateLimits.rateLimits?.primary,
    rateLimits.rateLimits?.secondary,
    rateLimits.tertiary,
    ...(rateLimits.rateLimitsByLimitId
      ? Object.values(rateLimits.rateLimitsByLimitId).flatMap((entry) =>
          entry ? [entry.primary, entry.secondary] : [],
        )
      : []),
    ...(rateLimits.groups ?? []).flatMap((group) => [group.primary, group.secondary]),
    ...(rateLimits.modelWindows ?? []).flatMap((group) => [group.primary, group.secondary]),
  ];
  return windows.some((window) => window?.resetsAt != null && window.resetsAt > since && window.resetsAt <= now);
}

export { toProviderOperationFailed };
