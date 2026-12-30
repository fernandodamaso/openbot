import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { type BigIntStats, createReadStream, createWriteStream } from "node:fs";
import {
  access,
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  statfs,
  utimes,
  writeFile,
} from "node:fs/promises";
import { constants, homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { finished } from "node:stream/promises";
import { promisify } from "node:util";
import { compareReleases, isVersion, olderVersion } from "@openbot/contracts/cli-version";
import {
  type AgentProviderId,
  type AgentProviderRef,
  type AgentProviderState,
  agentProviderDescriptor,
  agentProviderName,
  type CustomProviderHarness,
  type InstallerProviderId,
  isKeyOnlyProvider,
  isManagedToolRuntime,
  KEY_ONLY_PROVIDERS,
  MANAGED_RUNTIME_PROVIDERS,
  MANAGED_TOOL_RUNTIMES,
  type ManagedProviderId,
  type ManagedRuntimeId,
  type McpServerConfig,
  type ProviderRuntimeDownload,
  type ProviderRuntimeSnapshot,
  type ProviderRuntimeStatus,
  type RemovableRuntimes,
} from "@openbot/contracts/ipc";
import { isBoolean, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { matchingSourceKeys, sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, type LogValue, redactText, toLogValue } from "@openbot/logging";
import { Deferred, Effect, Exit, Fiber, Result, Schedule, Scope, Stream } from "effect";
import lockValue from "../../native-runtime.lock.json";
import { type AgentRuntimeLock, parseAgentRuntimeLock } from "../../scripts/agent-runtime-lock";
import { reportsMissingProcessorFeature, unsupportedKernelReason } from "../backend/agent-client";
import {
  type BundledProviderExecutables,
  configuredCliPath,
  copilotPackageCache,
  managedStartFailure,
  resolveOpencodeCli,
  resolvePiCli,
} from "../backend/cli";
import { runCauseEffect } from "../backend/effect-boundary";
import { sha256File } from "../backend/file-hash";
import { type McpForwarder, type McpToolRuntimes, NO_MCP_TOOL_RUNTIMES } from "../backend/mcp-provider-shapes";
import { limitProcessOutputDrain, type ProcessLaunch } from "../backend/process-launch";
import { launchedProcessOutput } from "../backend/process-launch-output";
import { measureTree } from "../backend/storage-usage";
import { isWindowsFileBlock } from "../backend/windows-file-block";
import type { HermesInstaller } from "./hermes-installer";
import { isSafeLinkTarget } from "./provider-runtime-archive";
import {
  type ArchiveDigest,
  bunxExecutableName,
  INSTALL_RECORD,
  providerRuntimeDescriptor,
  type RuntimeSpec,
  type RuntimeTarget,
} from "./provider-runtime-descriptors";
import { ProviderRuntimeFailure, runtimeIO, runtimeSync, toProviderRuntimeFailure } from "./provider-runtime-effects";
import {
  type BlockedVersions,
  fetchBlockedVersions,
  fetchRemotePinnedRelease,
  latestRelease,
  readLimitedBody,
} from "./provider-runtime-releases";
import { TRANSIENT_NETWORK_CODES } from "./transient-network-codes";

const execFileAsync = promisify(execFile);
const logger = createOpenBotLogger("provider-runtimes");
const PROVIDERS = MANAGED_RUNTIME_PROVIDERS;
const RUNTIMES = [...MANAGED_RUNTIME_PROVIDERS, ...MANAGED_TOOL_RUNTIMES] as const;
type LockManagedProviderId = "antigravity";

function isLockManagedProvider(runtime: ManagedRuntimeId): runtime is LockManagedProviderId {
  return runtime === "antigravity";
}
const FREE_SPACE_HEADROOM = 100_000_000;
const DISK_FULL_OUTPUT = /no space left on device|not enough space on the disk/iu;
const STORAGE_LIMIT_OUTPUT = /dis[ck] quota exceeded/iu;
const SHELL_SCRIPT_LINE = /^\d+: /u;
const ELF_HEADER = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
const STALE_STAGING_MS = 6 * 60 * 60 * 1000;
const VERSION_RETENTION_MS = 2 * 24 * 60 * 60 * 1000;
const OWN_STAMP_PRECISION_MS = 1;
const COMMIT_ATTEMPTS = 3;
const DOWNLOAD_STALL_MS = 60_000;
const VERSION_CHECK_TIMEOUT_MS = 120_000;
const SMALL_FILE_ATTEMPT_MS = 30_000;
const SMALL_FILE_RETRIES = 2;
const HELD_SOURCE_WAITS_MS: readonly number[] = [100, 200, 400, 800];
const HELD_STAGE_WAIT_MS = 60_000;
const STAGING_PREFIXES = [".staging-", ".installing-", ".replaced-"];
const BUNX_PACKAGES = ".bunx-packages";
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const NOT_STARTED_VERSIONS_FILE = ".not-started-versions";
const START_CRASH_SIGNALS: ReadonlySet<unknown> = new Set(["SIGABRT", "SIGBUS", "SIGFPE", "SIGSEGV", "SIGTRAP"]);
const AWAKE_RETENTION_CHECKS = 3;
const RELEASE_CHECK_WAIT_MS = 10_000;
const MCP_FORWARDER_WAIT_MS = 60_000;

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type PartialMetadata = { url: string; etag: string | null; expectedBytes: number };
type RuntimeTaskStage = "prepare" | "download" | "verify" | "install" | "activate";
interface ProviderRuntimeManagerEvents {
  status: [snapshot: ProviderRuntimeSnapshot];
  ready: [runtime: ManagedRuntimeId];
}

export interface ProviderRuntimeManagerOptions {
  isProviderOn?: (provider: AgentProviderId) => boolean;
  prefersInstalledCli?: (provider: ManagedProviderId) => boolean;
  providerFails?: (runtime: ManagedRuntimeId) => boolean;
  root: string;
  downloadRoot?: string;
  platform?: NodeJS.Platform;
  architecture?: string;
  fetchImpl?: Fetch;
  lock?: AgentRuntimeLock;
  availableDiskBytes?: () => Promise<number>;
  hermesInstaller?: HermesInstaller;
  launchProcess?: ProcessLaunch;
  updateRuntime?: (
    runtime: ManagedRuntimeId,
    install: () => Effect.Effect<string, ProviderRuntimeFailure>,
    signal: AbortSignal,
    onWait: () => void,
    keepsWorkingCopy: boolean,
  ) => Effect.Effect<void, ProviderRuntimeFailure>;
}

export function providerRuntimeRoot(input: { appData: string; userDataOverride: string }): string {
  const override = input.userDataOverride.trim();
  if (override) return join(resolve(override), "provider-runtimes");
  return join(input.appData, "OpenBot", "provider-runtimes");
}

export class ProviderRuntimeManager extends EventEmitter<ProviderRuntimeManagerEvents> {
  #copilotState: AgentProviderState | undefined;
  readonly #isProviderOn: (provider: AgentProviderId) => boolean;
  readonly #prefersInstalledCli: (provider: ManagedProviderId) => boolean;
  readonly #providerFails: (runtime: ManagedRuntimeId) => boolean;
  #runningExecutables: () => readonly string[] = () => [];
  readonly #root: string;
  readonly #downloads: string;
  readonly #target: RuntimeTarget | null;
  #isCatalogNpxApp: (config: McpServerConfig) => boolean = () => false;
  #catalogAppPathDirectory: (config: McpServerConfig) => string | null = () => null;
  readonly #fetch: Fetch;
  readonly #lock: AgentRuntimeLock;
  readonly #availableDiskBytes: () => Promise<number>;
  readonly #hermesInstaller: HermesInstaller | null;
  readonly #launchProcess: ProcessLaunch | null;
  readonly #statuses: Record<ManagedRuntimeId, ProviderRuntimeStatus>;
  readonly #controllers = new Map<ManagedRuntimeId, AbortController>();
  readonly #tasks = new Map<ManagedRuntimeId, Fiber.Fiber<void, ProviderRuntimeFailure>>();
  readonly #cancelled = new Set<ManagedRuntimeId>();
  readonly #systemVersions = new Map<ManagedProviderId, string>();
  readonly #incompleteSystemClis = new Set<ManagedProviderId>();
  readonly #rejected = new Map<ManagedRuntimeId, string>();
  readonly #repairedCopies = new Set<string>();
  readonly #checkedStartFailures = new Map<string, symbol>();
  #checkingCopies = false;
  readonly #latest = new Map<ManagedProviderId, RuntimeSpec>();
  readonly #remotePinned = new Map<LockManagedProviderId, RuntimeSpec>();
  readonly #transfers = new Map<ManagedRuntimeId, RuntimeSpec>();
  readonly #stages = new Map<ManagedRuntimeId, RuntimeTaskStage>();
  readonly #removals = new Map<ManagedProviderId, Fiber.Fiber<boolean>>();
  readonly #pendingVerifications = new Map<ManagedRuntimeId, Fiber.Fiber<void>>();
  readonly #ownStamps = new Map<string, number>();
  readonly #updateRuntime: (
    runtime: ManagedRuntimeId,
    install: () => Effect.Effect<string, ProviderRuntimeFailure>,
    signal: AbortSignal,
    onWait: () => void,
    keepsWorkingCopy: boolean,
  ) => Effect.Effect<void, ProviderRuntimeFailure>;
  #blocked: BlockedVersions = new Map();
  #check: Deferred.Deferred<void, ProviderRuntimeFailure> | null = null;
  readonly #scope = Scope.makeUnsafe();
  #checkTimer: NodeJS.Timeout | null = null;
  #initialCheckTimer: NodeJS.Timeout | null = null;
  #lastCheckAt: number | null = null;
  #awakeSince = 0;
  #checkRetentionMs = VERSION_RETENTION_MS;
  #revision = 0;
  #stopping = false;
  readonly #declined = new Map<ManagedRuntimeId, string>();
  readonly #notStarted = new Map<ManagedRuntimeId, string>();

  constructor(options: ProviderRuntimeManagerOptions) {
    super();
    this.#isProviderOn = options.isProviderOn ?? (() => true);
    this.#prefersInstalledCli = options.prefersInstalledCli ?? (() => false);
    this.#providerFails = options.providerFails ?? (() => false);
    this.#root = options.root;
    this.#downloads = options.downloadRoot ?? join(options.root, ".downloads");
    this.#updateRuntime = options.updateRuntime ?? ((_runtime, install) => install().pipe(Effect.asVoid));
    this.#target = runtimeTarget(options.platform ?? process.platform, options.architecture ?? process.arch);
    this.#fetch = options.fetchImpl ?? fetch;
    this.#lock = options.lock ?? parseAgentRuntimeLock(lockValue);
    this.#availableDiskBytes =
      options.availableDiskBytes ??
      (async () => {
        const filesystem = await statfs(this.#root);
        return filesystem.bavail * filesystem.bsize;
      });
    this.#hermesInstaller = options.hermesInstaller ?? null;
    this.#launchProcess = options.launchProcess ?? null;
    this.#hermesInstaller?.on("status", () => {
      this.#revision += 1;
      this.emit("status", this.getStatus());
    });
    const unsupportedMessage = this.#target ? null : "This platform is not supported.";
    this.#statuses = {
      codex: emptyStatus(unsupportedMessage),
      claude: emptyStatus(unsupportedMessage),
      grok: emptyStatus(unsupportedMessage),
      opencode: emptyStatus(unsupportedMessage),
      antigravity: emptyStatus(unsupportedMessage),
      cursor: emptyStatus(unsupportedMessage),
      cline: emptyStatus(unsupportedMessage),
      kimi: emptyStatus(unsupportedMessage),
      pi: emptyStatus(unsupportedMessage),
      muse: emptyStatus(unsupportedMessage),
      devin: emptyStatus(unsupportedMessage),
      copilot: emptyStatus(unsupportedMessage),
      mistral: emptyStatus(unsupportedMessage),
      bun: emptyStatus(unsupportedMessage),
    };
  }
  initialize(): Effect.Effect<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
      yield* runtimeIO(() => mkdir(this.#root, { recursive: true }));
      yield* this.#loadNotStartedEffect();
      const deferred = yield* Effect.forEach(RUNTIMES, (runtime) => this.#fastInspectEffect(runtime), {
        concurrency: "unbounded",
      });
      const target = this.#target;
      for (const item of deferred) {
        if (!item) continue;
        const fiber = yield* Effect.forkIn(
          this.#verifyFastInstalledInBackground(item.runtime, item.installRoot, item.spec).pipe(
            Effect.ensuring(Effect.sync(() => this.#pendingVerifications.delete(item.runtime))),
          ),
          this.#scope,
        );
        this.#pendingVerifications.set(item.runtime, fiber);
      }
      yield* Effect.forkIn(
        Effect.gen({ self: this }, function* () {
          yield* this.#removeAbandonedStagingEffect().pipe(Effect.ignore);
          yield* this.#awaitAllVerificationsEffect();
          if (target) {
            const stale = Date.now() - VERSION_RETENTION_MS;
            const paths = yield* this.#oldVersionPathsEffect(target, stale, true);
            yield* this.#removeOldVersionPathsEffect(paths, stale);
            yield* this.#prepareBunxPackagesEffect(target);
          }
        }),
        this.#scope,
      );
      return this.getStatus();
    });
  }

  getStatus(): ProviderRuntimeSnapshot {
    const { bun, ...providers } = structuredClone(this.#statuses);
    if (this.#target) {
      for (const provider of PROVIDERS) {
        const version = this.#targetSpec(provider, this.#target).version;
        const system = this.#systemVersions.get(provider);
        const copy = providers[provider].phase === "ready" ? providers[provider].version : null;
        const installed = system && copy && olderVersion(system, copy) ? copy : (system ?? providers[provider].version);
        const missingCopy = this.#incompleteSystemClis.has(provider) && copy === null;
        const offer =
          missingCopy || (installed !== null && installed !== undefined && olderVersion(installed, version));
        const automatic = this.#updatesAutomatically(provider, this.#target);
        providers[provider].availableVersion =
          offer && !configuredCliPath(provider) && !automatic && this.#isProviderOn(provider) ? version : null;
      }
    }
    const hermes = this.#hermesInstaller?.status();
    return {
      revision: this.#revision,
      providers: hermes ? { ...providers, hermes } : providers,
      toolRuntimes: { bun },
    };
  }
  checkForUpdates(): Effect.Effect<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
      const target = this.#target;
      if (!target) return this.getStatus();
      if (this.#check) yield* Deferred.await(this.#check);
      else {
        const check = Deferred.makeUnsafe<void, ProviderRuntimeFailure>();
        this.#check = check;
        yield* this.#runCheck(target).pipe(
          Effect.onExit((exit) =>
            Effect.gen({ self: this }, function* () {
              yield* Deferred.done(check, exit);
              this.#check = null;
            }),
          ),
          Effect.uninterruptible,
        );
      }
      return this.getStatus();
    });
  }

  removeOldVersions(): Effect.Effect<void> {
    const target = this.#target;
    if (!target) return Effect.void;
    return this.#awaitAllVerificationsEffect().pipe(
      Effect.andThen(this.#collectVersionsEffect(target, this.#removalRetentionMs())),
    );
  }

  removableRuntimes(): Effect.Effect<RemovableRuntimes> {
    return Effect.gen({ self: this }, function* () {
      const target = this.#target;
      if (!target) return { bytes: 0, providers: [] };
      yield* this.#awaitAllVerificationsEffect();
      const old = yield* this.#oldVersionPathsEffect(target, Date.now() - this.#removalRetentionMs(), false);
      const downloads = yield* this.#removableDownloadsEffect(target);
      const paths = new Set([...old, ...downloads.flatMap((download) => download.paths)]);
      return {
        bytes: yield* measurePaths(this.#withPackageCaches([...paths])),
        providers: downloads.map((download) => download.provider),
      };
    });
  }

  removeRemovableRuntimes(): Effect.Effect<RemovableRuntimes, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<RemovableRuntimes, ProviderRuntimeFailure> {
      const target = this.#target;
      if (!target) return yield* this.removableRuntimes();
      yield* this.removeOldVersions();
      const downloads = yield* this.#removableDownloadsEffect(target);
      const failed = yield* Effect.forEach(
        downloads,
        ({ provider }) =>
          this.removeDownload(provider).pipe(
            Effect.as([]),
            Effect.catch((error) =>
              Effect.sync(() => {
                logger.warn("Provider runtime removal failed.", { runtime: provider, cause: logCause(error.cause) });
                return [provider];
              }),
            ),
          ),
        { concurrency: "unbounded" },
      );
      const providers = failed.flat();
      if (providers.length > 0)
        return yield* new ProviderRuntimeFailure({
          cause: new Error(
            sourceText("error.provider.removeDownloadsFailed", {
              providers: providers.map((provider) => agentProviderDescriptor(provider).displayName).join(", "),
            }),
          ),
        });
      return yield* this.removableRuntimes();
    });
  }

  measureDownload(provider: ManagedProviderId): Effect.Effect<ProviderRuntimeDownload> {
    return Effect.gen({ self: this }, function* () {
      if (!this.#target || this.#cliInUse(provider) || configuredCliPath(provider)) return { bytes: 0, versions: 0 };
      const paths = yield* this.#removableVersionPathsEffect(provider, this.#target);
      return { bytes: yield* measurePaths(this.#withPackageCaches(paths)), versions: paths.length };
    });
  }

  #removableDownloadsEffect(target: RuntimeTarget): Effect.Effect<{ provider: ManagedProviderId; paths: string[] }[]> {
    return Effect.forEach(
      MANAGED_RUNTIME_PROVIDERS,
      (provider) =>
        this.#tasks.has(provider) || this.#cliInUse(provider) || configuredCliPath(provider)
          ? Effect.succeed([])
          : this.#removableVersionPathsEffect(provider, target).pipe(
              Effect.map((paths) => (paths.length > 0 ? [{ provider, paths }] : [])),
            ),
      { concurrency: "unbounded" },
    ).pipe(Effect.map((downloads) => downloads.flat()));
  }

  removeDownload(provider: ManagedProviderId): Effect.Effect<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
      const target = this.#target;
      if (!target)
        return yield* new ProviderRuntimeFailure({
          cause: new Error(sourceText("error.provider.runtimesUnsupported")),
        });
      if (this.#stopping)
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.closing")) });
      if (configuredCliPath(provider))
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.cliOverride")) });
      if (this.#cliInUse(provider))
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.removeWhileOn")) });
      if (this.#tasks.has(provider))
        return yield* new ProviderRuntimeFailure({
          cause: new Error(sourceText("error.provider.removeWhileDownloading")),
        });
      yield* this.#awaitVerificationEffect(provider);
      let removal = this.#removals.get(provider);
      if (!removal) {
        removal = yield* Effect.forkIn(
          this.#removeVersionsEffect(provider, target).pipe(
            Effect.ensuring(Effect.sync(() => this.#removals.delete(provider))),
          ),
          this.#scope,
        );
        this.#removals.set(provider, removal);
      }
      if (!(yield* Fiber.join(removal)))
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.removeIncomplete")) });
      return this.getStatus();
    });
  }

  setRunningExecutables(runningExecutables: () => readonly string[]): void {
    this.#runningExecutables = runningExecutables;
  }

  #runsFrom(folder: string): boolean {
    return this.#runningExecutables().some((executable) => executable.startsWith(folder + sep));
  }

  #runningFolders(targetRoot: string): Set<string> {
    const folders = this.#runningExecutables().map((executable) => dirname(dirname(executable)));
    return new Set(folders.filter((folder) => dirname(folder) === targetRoot));
  }

  #cliInUse(runtime: ManagedRuntimeId): boolean {
    if (isManagedToolRuntime(runtime)) return true;
    if (this.#isProviderOn(runtime) && !this.#systemVersions.has(runtime)) return true;
    return runtime === "pi" && this.#keyProviderOn();
  }

  #keyProviderOn(): boolean {
    return KEY_ONLY_PROVIDERS.some((provider) => this.#isProviderOn(provider));
  }

  readonly #runsHere = (provider: ManagedProviderId): boolean =>
    this.#isProviderOn(provider) || (provider === "pi" && this.#keyProviderOn());

  #repairsPaused(provider: ManagedProviderId): boolean {
    return provider === "copilot" && this.#copilotState === "sign-in-required";
  }

  #removalRetentionMs(): number {
    return this.#lastCheckAt !== null && Date.now() - this.#lastCheckAt < UPDATE_CHECK_INTERVAL_MS
      ? this.#checkRetentionMs
      : VERSION_RETENTION_MS;
  }

  startUpdateChecks(initialDelayMs = 0): void {
    if (this.#checkTimer || !this.#target || this.#stopping) return;
    const check = () => void runCauseEffect(this.checkForUpdates()).catch(() => undefined);
    this.#checkTimer = setInterval(check, UPDATE_CHECK_INTERVAL_MS);
    this.#checkTimer.unref();
    if (initialDelayMs > 0) {
      this.#initialCheckTimer = setTimeout(() => {
        this.#initialCheckTimer = null;
        if (!this.#stopping) check();
      }, initialDelayMs);
      this.#initialCheckTimer.unref();
    } else {
      check();
    }
  }
  #runCheck(target: RuntimeTarget): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      const [blocked, , releases] = yield* Effect.all(
        [
          Effect.result(fetchBlockedVersions(this.#fetch)),
          Effect.result(
            fetchRemotePinnedRelease("antigravity", { target, lock: this.#lock, fetch: this.#fetch }).pipe(
              Effect.tap((pinned) =>
                Effect.sync(() => {
                  this.#remotePinned.set("antigravity", pinned);
                }),
              ),
            ),
          ),
          Effect.forEach(
            PROVIDERS,
            (provider) =>
              Effect.result(
                latestRelease(provider, { target, lock: this.#lock, fetch: this.#fetch }).pipe(
                  Effect.tap((release) =>
                    Effect.sync(() => {
                      this.#latest.set(provider, release);
                    }),
                  ),
                ),
              ),
            { concurrency: "unbounded" },
          ),
        ],
        { concurrency: "unbounded" },
      );
      if (Result.isSuccess(blocked)) this.#blocked = blocked.success;
      yield* this.#awaitAllVerificationsEffect();
      yield* this.#startAutomaticUpdates(target);
      yield* Effect.forEach(
        this.#stopping ? [] : PROVIDERS.filter((provider) => !this.#tasks.has(provider)),
        (provider) => this.#removeBlockedCopiesEffect(provider, target),
        { discard: true },
      );
      yield* Effect.forEach(
        PROVIDERS,
        (provider) => this.#repairRejectedCopyEffect(provider, target).pipe(Effect.ignore),
        { discard: true },
      );
      this.#revision += 1;
      this.emit("status", this.getStatus());
      const now = Date.now();
      if (this.#lastCheckAt === null || now - this.#lastCheckAt > 1.5 * UPDATE_CHECK_INTERVAL_MS)
        this.#awakeSince = now;
      this.#lastCheckAt = now;
      const awake = now - this.#awakeSince >= UPDATE_CHECK_INTERVAL_MS;
      this.#checkRetentionMs = awake ? AWAKE_RETENTION_CHECKS * UPDATE_CHECK_INTERVAL_MS : VERSION_RETENTION_MS;
      yield* Effect.forkIn(this.#collectVersionsEffect(target, this.#checkRetentionMs), this.#scope);
      if (releases.every(Result.isFailure))
        return yield* new ProviderRuntimeFailure({
          cause: new Error(sourceText("error.provider.releaseSourcesUnreachable")),
        });
    });
  }

  setCopilotState(state: AgentProviderState | undefined): void {
    const waiting = this.#waitsForCopilotSignIn();
    this.#copilotState = state;
    const target = this.#target;
    if (!waiting || this.#waitsForCopilotSignIn() || !target) return;
    if (!this.#checkTimer || this.#initialCheckTimer || this.#stopping) return;
    const pending = this.#check ? this.#awaitReleaseCheck(this.#check) : Effect.void;
    const resume = pending.pipe(Effect.andThen(() => this.#startAutomaticUpdates(target, ["copilot"])));
    void runCauseEffect(Effect.forkIn(resume, this.#scope)).catch(() => undefined);
  }

  #startAutomaticUpdates(
    target: RuntimeTarget,
    providers: readonly ManagedProviderId[] = PROVIDERS,
  ): Effect.Effect<void> {
    return Effect.forEach(
      this.#stopping
        ? []
        : providers.filter(
            (provider) =>
              (provider !== "copilot" || !this.#waitsForCopilotSignIn()) &&
              this.#updatesAutomatically(provider, target),
          ),
      (provider) =>
        Effect.ignore(this.#startDownload(provider, target, false, this.#automaticTargetSpec(provider, target))),
      { discard: true },
    );
  }

  #waitsForCopilotSignIn(): boolean {
    const state = this.#copilotState;
    return state === "sign-in-required" || state === "not-started" || state === "checking";
  }

  #updatesAutomatically(provider: ManagedProviderId, target: RuntimeTarget): boolean {
    const { phase, version } = this.#statuses[provider];
    const offered = this.#automaticTargetSpec(provider, target).version;
    return (
      this.#checkTimer !== null &&
      this.#declined.get(provider) !== offered &&
      (phase === "ready" || phase === "not-downloaded") &&
      version !== null &&
      (olderVersion(version, offered) || (version !== offered && this.#isBlocked(provider, version))) &&
      !this.#systemVersions.has(provider) &&
      !configuredCliPath(provider) &&
      this.#isProviderOn(provider)
    );
  }

  #isBlocked(runtime: ManagedRuntimeId, version: string): boolean {
    return !isManagedToolRuntime(runtime) && (this.#blocked.get(runtime)?.has(version) ?? false);
  }

  #removeBlockedCopiesEffect(runtime: ManagedRuntimeId, target: RuntimeTarget): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const targetRoot = dirname(this.#installRoot(runtimeSpec(runtime, target, this.#lock)));
      const versions = yield* runtimeIO(() => readdir(targetRoot).catch(() => []));
      const blocked = versions.filter(
        (version) =>
          version !== this.#statuses[runtime].version &&
          this.#isBlocked(runtime, version) &&
          !this.#runsFrom(join(targetRoot, version)),
      );
      const unused = yield* Effect.forEach(blocked, (version) => {
        const path = join(targetRoot, version);
        return this.#stampedBySiblingEffect(path).pipe(Effect.map((inUse) => (inUse ? [] : [path])));
      });
      yield* this.#removeOldVersionPathsEffect(unused.flat(), Number.POSITIVE_INFINITY);
    }).pipe(Effect.catch(() => Effect.void));
  }

  #pinnedSpec(runtime: ManagedRuntimeId, target: RuntimeTarget): RuntimeSpec {
    const bundled = runtimeSpec(runtime, target, this.#lock);
    if (!isLockManagedProvider(runtime)) return bundled;
    const remote = this.#remotePinned.get(runtime);
    if (!remote || this.#isBlocked(runtime, remote.version)) return bundled;
    if (
      olderVersion(bundled.version, remote.version) ||
      (remote.version !== bundled.version && this.#isBlocked(runtime, bundled.version))
    ) {
      return remote;
    }
    return bundled;
  }

  #automaticTargetSpec(provider: ManagedProviderId, target: RuntimeTarget): RuntimeSpec {
    if (!isLockManagedProvider(provider)) return this.#targetSpec(provider, target);
    const pinned = this.#pinnedSpec(provider, target);
    if (!this.#isBlocked(provider, pinned.version)) return pinned;
    const latest = this.#latest.get(provider);
    if (latest && !this.#isBlocked(provider, latest.version) && this.#notStarted.get(provider) !== latest.version)
      return latest;
    return pinned;
  }

  #targetSpec(runtime: ManagedRuntimeId, target: RuntimeTarget): RuntimeSpec {
    const pinned = this.#pinnedSpec(runtime, target);
    if (isManagedToolRuntime(runtime)) return pinned;
    const latest = this.#latest.get(runtime);
    if (
      !latest ||
      this.#blocked.get(runtime)?.has(latest.version) ||
      this.#notStarted.get(runtime) === latest.version ||
      !olderVersion(pinned.version, latest.version)
    ) {
      return pinned;
    }
    return latest;
  }

  setSystemVersion(provider: ManagedProviderId, version: string | null, incomplete = false): boolean {
    const previous = this.#systemVersions.get(provider) ?? null;
    const flagged = Boolean(version) && incomplete;
    if (previous === version && flagged === this.#incompleteSystemClis.has(provider)) return false;
    if (flagged) this.#incompleteSystemClis.add(provider);
    else this.#incompleteSystemClis.delete(provider);
    if (version) this.#systemVersions.set(provider, version);
    else this.#systemVersions.delete(provider);
    if (version && !flagged) this.#clearFailureCoveredBySystemCli(provider, version);
    this.#revision += 1;
    this.emit("status", this.getStatus());
    return previous !== null && version === null;
  }

  #clearFailureCoveredBySystemCli(provider: ManagedProviderId, systemVersion: string): void {
    const target = this.#target;
    if (!target || this.#stopping || this.#tasks.has(provider)) return;
    if (this.#statuses[provider].phase !== "download-error") return;
    if (olderVersion(systemVersion, this.#targetSpec(provider, target).version)) return;
    const reinspect = Effect.gen({ self: this }, function* () {
      const status = yield* this.#installedStatusEffect(provider);
      if (this.#tasks.has(provider) || this.#statuses[provider].phase !== "download-error") return;
      this.#setStatus(provider, status);
    }).pipe(Effect.ignore);
    void runCauseEffect(Effect.forkIn(reinspect, this.#scope)).catch(() => undefined);
  }

  providerUseChanged(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      for (const provider of PROVIDERS) {
        const executable = this.executablePath(provider);
        if (!executable || !this.#cliInUse(provider) || this.#tasks.has(provider)) continue;
        if (yield* pathExists(executable)) {
          yield* this.#stampInUseEffect(provider, dirname(dirname(executable))).pipe(Effect.ignore);
        } else if (this.#statuses[provider].phase === "ready") {
          yield* this.#inspectEffect(provider).pipe(Effect.ignore);
        }
      }
      const target = this.#target;
      const check = this.#check;
      if (target && check) {
        yield* Effect.forkIn(
          this.#awaitReleaseCheck(check).pipe(Effect.andThen(() => this.#startAutomaticUpdates(target))),
          this.#scope,
        );
      } else if (target) yield* this.#startAutomaticUpdates(target);
      this.#revision += 1;
      this.emit("status", this.getStatus());
    });
  }

  repairDamagedCopies(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const target = this.#target;
      if (!target || this.#stopping || this.#checkingCopies) return;
      this.#checkingCopies = true;
      yield* this.#awaitAllVerificationsEffect();
      yield* Effect.forEach(
        PROVIDERS,
        (provider) => this.#repairDamagedCopyEffect(provider, target).pipe(Effect.ignore),
        {
          discard: true,
        },
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#checkingCopies = false;
          }),
        ),
      );
    });
  }

  #repairDamagedCopyEffect(
    provider: ManagedProviderId,
    target: RuntimeTarget,
  ): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      const executable = this.executablePath(provider);
      const { phase, version } = this.#statuses[provider];
      if (!executable || !version || phase !== "ready" || this.#tasks.has(provider) || configuredCliPath(provider))
        return;
      const installRoot = dirname(dirname(executable));
      if (this.#repairedCopies.has(installRoot)) {
        yield* this.#offerMissingCopyEffect(provider, executable);
        return;
      }
      const damage = (yield* this.#missesFilesEffect(provider, target, executable))
        ? "missing"
        : (yield* this.#failsStartDamagedEffect(provider, target, version, executable))
          ? "damaged"
          : null;
      if (!damage) return;
      this.#repairedCopies.add(installRoot);
      const spec = yield* this.#repairSpecEffect(provider, target, version);
      if (!spec) {
        logger.warn(`Provider runtime files are ${damage}. No release to repair them was found.`, {
          runtime: provider,
          version,
        });
        yield* this.#offerMissingCopyEffect(provider, executable);
        return;
      }
      if (this.#stopping) return;
      logger.warn(`Provider runtime files are ${damage}. Repairing the runtime.`, { runtime: provider, version });
      yield* this.#startDownload(provider, target, true, spec);
    });
  }

  #offerMissingCopyEffect(
    provider: ManagedProviderId,
    executable: string,
  ): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* () {
      if (!this.#cliInUse(provider) || (yield* pathExists(executable)) || this.#tasks.has(provider)) return;
      this.#setStatus(provider, emptyStatus());
    });
  }

  #repairRejectedCopyEffect(
    provider: ManagedProviderId,
    target: RuntimeTarget,
  ): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      const rejected = this.#rejected.get(provider);
      if (this.#stopping || !rejected || this.#tasks.has(provider) || this.#repairsPaused(provider)) return;
      const { phase, version } = this.#statuses[provider];
      const missing = phase === "not-downloaded";
      const fellBack = phase === "ready" && version !== null && olderVersion(version, rejected);
      const inUse = this.#cliInUse(provider);
      if (fellBack && !inUse) return;
      this.#rejected.delete(provider);
      if (!(missing || fellBack) || !inUse || configuredCliPath(provider) || this.#declined.has(provider)) return;
      if (fellBack && this.#installedCliReplaces(provider, rejected)) return;
      const copy = installedSpec(runtimeSpec(provider, target, this.#lock), rejected, this.#lock);
      const blocked = this.#isBlocked(provider, rejected);
      const works = !blocked && (yield* this.#verifiesEffect(this.#installRoot(copy), copy));
      const damaged = !blocked && !works && (yield* this.#copyIsDamagedEffect(provider, target, rejected));
      const repair = works ? copy : damaged ? this.#knownRepairSpec(provider, target, rejected) : null;
      if (damaged && !repair) this.#rejected.set(provider, rejected);
      const spec = repair ?? (missing ? this.#automaticTargetSpec(provider, target) : null);
      if (spec) yield* this.#startDownload(provider, target, false, spec);
    });
  }

  #knownRepairSpec(provider: ManagedProviderId, target: RuntimeTarget, version: string): RuntimeSpec | null {
    return (
      [this.#automaticTargetSpec(provider, target), this.#targetSpec(provider, target)].find(
        (spec) => !olderVersion(spec.version, version),
      ) ?? null
    );
  }

  #repairSpecEffect(
    provider: ManagedProviderId,
    target: RuntimeTarget,
    version: string,
  ): Effect.Effect<RuntimeSpec | null> {
    const known = () => this.#knownRepairSpec(provider, target, version);
    return Effect.suspend(() => {
      const spec = known();
      return spec ? Effect.succeed(spec) : this.#findLatestRelease(provider, target).pipe(Effect.map(known));
    });
  }

  #missesFilesEffect(
    provider: ManagedProviderId,
    target: RuntimeTarget,
    executable: string,
  ): Effect.Effect<boolean, ProviderRuntimeFailure> {
    const installRoot = dirname(dirname(executable));
    const requiredFiles = providerRuntimeDescriptor(provider).requiredFiles?.(target) ?? [];
    if (!this.#cliInUse(provider)) return Effect.succeed(false);
    return Effect.forEach(
      [executable, ...requiredFiles.map((file) => join(installRoot, file))],
      (path) => pathExists(path),
      { concurrency: "unbounded" },
    ).pipe(Effect.map((present) => !present.every(Boolean)));
  }

  #failsStartDamagedEffect(
    provider: ManagedProviderId,
    target: RuntimeTarget,
    version: string,
    executable: string,
  ): Effect.Effect<boolean> {
    return Effect.gen({ self: this }, function* () {
      if (this.#repairsPaused(provider)) return false;
      const failure = managedStartFailure(executable);
      if (!failure || this.#checkedStartFailures.get(executable) === failure || !this.#runsHere(provider)) return false;
      if (!(yield* this.#repairSpecEffect(provider, target, version))) return false;
      this.#checkedStartFailures.set(executable, failure);
      const damaged = yield* this.#copyIsDamagedEffect(provider, target, version);
      return damaged && !this.#installedCliReplaces(provider, version);
    });
  }

  #copyIsDamagedEffect(provider: ManagedProviderId, target: RuntimeTarget, version: string): Effect.Effect<boolean> {
    const spec = installedSpec(runtimeSpec(provider, target, this.#lock), version, this.#lock);
    const installRoot = this.#installRoot(spec);
    const check =
      provider === "codex" && spec.source === "lock"
        ? verifyInstalledRuntime(installRoot, spec, this.#lock, this.#runsHere, this.#launchProcess)
        : verifyInstalledFiles(installRoot, spec, this.#lock);
    return check.pipe(
      Effect.as(false),
      Effect.catch(({ cause }) => Effect.succeed(!explainsFailedStart(cause))),
    );
  }

  #installedCliReplaces(provider: ManagedProviderId, version: string): boolean {
    const system = this.#systemVersions.get(provider);
    if (this.#prefersInstalledCli(provider)) return true;
    return system !== undefined && !this.#incompleteSystemClis.has(provider) && !olderVersion(system, version);
  }

  bundledExecutables(): BundledProviderExecutables {
    const executables: BundledProviderExecutables = {};
    for (const provider of PROVIDERS) executables[provider] = this.executablePath(provider);
    return executables;
  }

  executablePath(runtime: ManagedRuntimeId): string | null {
    if (!this.#target) return null;
    const spec = runtimeSpec(runtime, this.#target, this.#lock);
    return join(
      this.#runtimeRoot(runtime),
      spec.target,
      this.#statuses[runtime].version ?? spec.version,
      "bin",
      spec.executableName,
    );
  }

  installedExecutableFor(command: string): Effect.Effect<string | null> {
    return Effect.gen({ self: this }, function* () {
      const target = this.#target;
      if (!target || !isAbsolute(command)) return null;
      for (const provider of PROVIDERS) {
        const inside = relative(join(this.#runtimeRoot(provider), target), resolve(command));
        const [version, folder, name, ...rest] = inside.split(sep);
        if (isAbsolute(inside) || !version || version.startsWith(".") || folder !== "bin" || !name || rest.length > 0)
          continue;
        const spec = runtimeSpec(provider, target, this.#lock);
        const status = this.#statuses[provider];
        if (name !== spec.executableName || status.phase === "not-downloaded" || !status.version) return null;
        if (this.#isBlocked(provider, status.version)) return null;
        const executable = this.executablePath(provider);
        return executable && (yield* pathExists(executable)) ? executable : null;
      }
      return null;
    });
  }

  ensureToolRuntimes(): Effect.Effect<void> {
    return Effect.forEach(MANAGED_TOOL_RUNTIMES, (tool) => this.download(tool).pipe(Effect.ignore), { discard: true });
  }
  ensureToolRuntimesReady(): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      for (const tool of MANAGED_TOOL_RUNTIMES) yield* this.downloadAndWait(tool);
    });
  }

  mcpToolRuntimes(): McpToolRuntimes {
    const target = this.#target;
    if (!target) return NO_MCP_TOOL_RUNTIMES;
    const executable = this.#statuses.bun.phase === "ready" ? this.executablePath("bun") : null;
    const bunx = executable ? join(dirname(executable), bunxExecutableName(target)) : null;
    const isCatalogNpxApp = this.#isCatalogNpxApp;
    const catalogAppPathDirectory = this.#catalogAppPathDirectory;
    const bunVersion = this.#statuses.bun.version ?? runtimeSpec("bun", target, this.#lock).version;
    const packages = executable && target === "win32-x64" ? this.#bunxPackagesPath(bunVersion) : null;
    const environment = packages ? { TEMP: packages, TMP: packages, TMPDIR: packages } : null;
    const catalogCommand: McpToolRuntimes["catalogCommand"] = (config) => {
      if (!isCatalogNpxApp(config)) return null;
      if (!bunx) return "pending";
      const firstPathDirectory = catalogAppPathDirectory(config);
      return {
        command: bunx,
        args: ["--bun"],
        ...(environment ? { environment } : {}),
        ...(firstPathDirectory ? { firstPathDirectory } : {}),
      };
    };
    const managedCommand = managedBunCommand(join(this.#runtimeRoot("bun"), target), {
      [runtimeSpec("bun", target, this.#lock).executableName]: executable,
      [bunxExecutableName(target)]: bunx,
    });
    if (!(executable && bunx)) return { ...NO_MCP_TOOL_RUNTIMES, catalogCommand, managedCommand };
    return { binDirectories: [dirname(executable)], commandAliases: { npx: bunx }, catalogCommand, managedCommand };
  }

  mcpForwarder(script: string): Effect.Effect<McpForwarder | null> {
    const ready = Effect.suspend(() =>
      this.#statuses.bun.version === null ? this.downloadAndWait("bun") : Effect.void,
    );
    return ready.pipe(
      Effect.timeout(MCP_FORWARDER_WAIT_MS),
      Effect.map(() => {
        const command = this.executablePath("bun");
        return command ? { command, args: [`--cwd=${dirname(command)}`, script] } : null;
      }),
      Effect.catch((error) => {
        logger.warn("The runtime for the MCP forwarder is not ready.", { reason: String(error) });
        return Effect.succeed(null);
      }),
    );
  }

  setCatalogNpxApps(isCatalogNpxApp: (config: McpServerConfig) => boolean): void {
    this.#isCatalogNpxApp = isCatalogNpxApp;
  }

  setCatalogAppPathDirectory(catalogAppPathDirectory: (config: McpServerConfig) => string | null): void {
    this.#catalogAppPathDirectory = catalogAppPathDirectory;
  }

  download(
    runtime: ManagedRuntimeId | InstallerProviderId,
  ): Effect.Effect<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
      if (runtime === "hermes") {
        if (!this.#hermesInstaller)
          return yield* new ProviderRuntimeFailure({
            cause: new Error(sourceText("error.provider.runtimesUnsupported")),
          });
        yield* this.#hermesInstaller.install();
        return this.getStatus();
      }
      if (!this.#target)
        return yield* new ProviderRuntimeFailure({
          cause: new Error(sourceText("error.provider.runtimesUnsupported")),
        });
      if (this.#stopping)
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.closing")) });
      if (!isManagedToolRuntime(runtime) && configuredCliPath(runtime))
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.cliOverride")) });
      yield* this.#awaitVerificationEffect(runtime);
      if (this.#tasks.has(runtime)) return this.getStatus();
      if (this.#retriesKeptVersion(runtime) && this.#notStarted.delete(runtime)) yield* this.#saveNotStartedEffect();
      const missingRelease =
        !isManagedToolRuntime(runtime) &&
        (!this.#latest.has(runtime) || (isLockManagedProvider(runtime) && !this.#remotePinned.has(runtime)));
      if (missingRelease) {
        if (this.#check) yield* this.#awaitReleaseCheck(this.#check);
        else if (this.#checkTimer && this.#statuses[runtime].version === null)
          yield* this.#findLatestRelease(runtime, this.#target);
        if (this.#stopping)
          return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.closing")) });
        if (this.#tasks.has(runtime)) return this.getStatus();
      }
      const spec =
        isLockManagedProvider(runtime) && this.#statuses[runtime].version === null && !this.#systemVersions.has(runtime)
          ? this.#automaticTargetSpec(runtime, this.#target)
          : this.#targetSpec(runtime, this.#target);
      return yield* this.#startDownload(runtime, this.#target, false, spec);
    });
  }

  #startDownload(
    runtime: ManagedRuntimeId,
    target: RuntimeTarget,
    repair = false,
    targetSpec?: RuntimeSpec,
  ): Effect.Effect<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
      const removal = isManagedToolRuntime(runtime) ? undefined : this.#removals.get(runtime);
      if (removal) yield* Fiber.join(removal);
      if (this.#tasks.has(runtime)) return this.getStatus();
      const spec = targetSpec ?? this.#targetSpec(runtime, target);
      const executable = this.executablePath(runtime);
      if (repair && executable)
        yield* runtimeIO(() => rm(verificationRecordPath(dirname(dirname(executable))), { force: true }));
      if (this.#statuses[runtime].phase === "ready" && executable && !(yield* pathExists(executable)))
        this.#setStatus(runtime, yield* this.#inspectEffect(runtime));
      const current = this.#statuses[runtime];
      if (
        !repair &&
        current.version &&
        !olderVersion(current.version, spec.version) &&
        !(current.version !== spec.version && this.#isBlocked(runtime, current.version))
      ) {
        if (current.phase !== "ready") this.#setStatus(runtime, yield* this.#inspectEffect(runtime));
        const { phase, version } = this.#statuses[runtime];
        if (phase === "ready" && version && !olderVersion(version, spec.version)) return this.getStatus();
      }

      const controller = new AbortController();
      this.#controllers.set(runtime, controller);
      this.#transfers.set(runtime, spec);
      this.#stages.set(runtime, "prepare");
      this.#cancelled.delete(runtime);
      this.#setStatus(runtime, {
        phase: "downloading",
        progress: 0,
        message: null,
        version: this.#statuses[runtime].version,
      });
      const failed = (error: unknown) => {
        this.#controllers.delete(runtime);
        this.#tasks.delete(runtime);
        return this.#handleDownloadFailure(this.#transfers.get(runtime) ?? spec, error);
      };
      const task = yield* Effect.forkIn(
        this.#updateProviderRuntime(spec, controller.signal).pipe(
          Effect.catch((error) => failed(error.cause)),
          Effect.catchDefect(failed),
          Effect.ensuring(
            Effect.sync(() => {
              this.#controllers.delete(runtime);
              this.#tasks.delete(runtime);
              this.#transfers.delete(runtime);
              this.#stages.delete(runtime);
              this.#cancelled.delete(runtime);
            }),
          ),
        ),
        this.#scope,
      );
      this.#tasks.set(runtime, task);
      return this.getStatus();
    });
  }

  #awaitReleaseCheck(
    check: Deferred.Deferred<void, ProviderRuntimeFailure>,
  ): Effect.Effect<void, ProviderRuntimeFailure> {
    return Deferred.await(check).pipe(
      Effect.catch(() => Effect.void),
      Effect.timeoutOrElse({ duration: RELEASE_CHECK_WAIT_MS, orElse: () => Effect.void }),
    );
  }
  #findLatestRelease(provider: ManagedProviderId, target: RuntimeTarget): Effect.Effect<void> {
    const lookups: Effect.Effect<void, ProviderRuntimeFailure>[] = [
      fetchBlockedVersions(this.#fetch).pipe(
        Effect.tap((blocked) =>
          Effect.sync(() => {
            this.#blocked = blocked;
          }),
        ),
        Effect.asVoid,
      ),
      latestRelease(provider, { target, lock: this.#lock, fetch: this.#fetch }).pipe(
        Effect.tap((release) => Effect.sync(() => this.#latest.set(provider, release))),
        Effect.asVoid,
      ),
    ];
    if (isLockManagedProvider(provider)) {
      lookups.push(
        fetchRemotePinnedRelease(provider, { target, lock: this.#lock, fetch: this.#fetch }).pipe(
          Effect.tap((pinned) => Effect.sync(() => this.#remotePinned.set(provider, pinned))),
          Effect.asVoid,
        ),
      );
    }
    return Effect.forEach(lookups, (lookup) => Effect.ignore(lookup), { concurrency: "unbounded", discard: true }).pipe(
      Effect.timeoutOrElse({ duration: RELEASE_CHECK_WAIT_MS, orElse: () => Effect.void }),
    );
  }
  downloadAndWait(runtime: ManagedRuntimeId): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      yield* this.download(runtime);
      const task = this.#tasks.get(runtime);
      if (task) yield* Fiber.join(task);
      const status = this.#statuses[runtime];
      if (status.phase !== "ready")
        return yield* new ProviderRuntimeFailure({
          cause: new Error(status.message ?? sourceText("error.provider.runtimeUpdateIncomplete")),
        });
    });
  }
  ensureKeyProviderCli(provider: AgentProviderRef): Effect.Effect<void, ProviderRuntimeFailure> {
    if (!isKeyOnlyProvider(provider)) return Effect.void;
    return this.#awaitVerificationEffect("pi").pipe(
      Effect.andThen(
        Effect.suspend(() => {
          const removal = this.#removals.get("pi");
          return removal ? Fiber.await(removal) : Effect.void;
        }),
      ),
      Effect.andThen(
        Effect.suspend(() =>
          resolvePiCli({
            bundledExecutable: this.executablePath("pi"),
            launchProcess: this.#launchProcess ?? undefined,
          }),
        ),
      ),
      Effect.asVoid,
      Effect.catch(() => this.downloadAndWait("pi")),
    );
  }
  startKeyProviderCli(provider: AgentProviderRef): Effect.Effect<boolean, ProviderRuntimeFailure> {
    if (!isKeyOnlyProvider(provider)) return Effect.succeed(false);
    return this.#startMissingCli("pi");
  }
  startCustomProviderHarness(harness: CustomProviderHarness): Effect.Effect<void> {
    if (!this.#isProviderOn(harness)) return Effect.void;
    return this.#startMissingCli(harness).pipe(Effect.ignore, Effect.forkIn(this.#scope), Effect.asVoid);
  }
  awaitStartupVerifications(): Effect.Effect<void> {
    return this.#awaitAllVerificationsEffect();
  }

  #startMissingCli(provider: CustomProviderHarness): Effect.Effect<boolean, ProviderRuntimeFailure> {
    const resolveCli = provider === "pi" ? resolvePiCli : resolveOpencodeCli;
    return this.#awaitVerificationEffect(provider).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          const removal = this.#removals.get(provider);
          return removal ? Fiber.await(removal) : Effect.void;
        }),
      ),
      Effect.andThen(
        Effect.suspend(() =>
          resolveCli({
            bundledExecutable: this.executablePath(provider),
            launchProcess: this.#launchProcess ?? undefined,
          }),
        ),
      ),
      Effect.as(false),
      Effect.catch(() =>
        this.download(provider).pipe(
          Effect.map((snapshot) => ["downloading", "finishing"].includes(snapshot.providers[provider].phase)),
        ),
      ),
    );
  }
  cancel(
    runtime: ManagedRuntimeId | InstallerProviderId,
  ): Effect.Effect<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<ProviderRuntimeSnapshot, ProviderRuntimeFailure> {
      if (runtime === "hermes") {
        if (this.#hermesInstaller) yield* this.#hermesInstaller.cancel();
        return this.getStatus();
      }
      if (this.#statuses[runtime].phase !== "downloading") return this.getStatus();
      const task = this.#tasks.get(runtime);
      const spec = this.#transfers.get(runtime);
      this.#cancelled.add(runtime);
      if (spec) this.#declined.set(runtime, spec.version);
      this.#controllers.get(runtime)?.abort();
      if (task) yield* Fiber.join(task);
      if (spec) yield* this.#removePartialEffect(spec);
      yield* this.#inspectEffect(runtime);
      this.#setStatus(runtime, this.#statuses[runtime]);
      return this.getStatus();
    });
  }
  stop(): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      this.#stopping = true;
      if (this.#initialCheckTimer) clearTimeout(this.#initialCheckTimer);
      this.#initialCheckTimer = null;
      if (this.#checkTimer) clearInterval(this.#checkTimer);
      this.#checkTimer = null;
      for (const controller of this.#controllers.values()) controller.abort();
      if (this.#hermesInstaller) yield* this.#hermesInstaller.stop();
      yield* Effect.forEach(this.#tasks.values(), Fiber.await, { concurrency: "unbounded", discard: true });
      yield* Effect.forEach(this.#removals.values(), Fiber.await, { concurrency: "unbounded", discard: true });
      yield* Scope.close(this.#scope, Exit.void);
    });
  }

  #awaitVerificationEffect(runtime: ManagedRuntimeId): Effect.Effect<void> {
    const fiber = this.#pendingVerifications.get(runtime);
    return fiber ? Fiber.await(fiber).pipe(Effect.asVoid) : Effect.void;
  }

  #awaitAllVerificationsEffect(): Effect.Effect<void> {
    const fibers = [...this.#pendingVerifications.values()];
    return fibers.length === 0
      ? Effect.void
      : Effect.forEach(fibers, Fiber.await, { concurrency: "unbounded", discard: true });
  }

  #fastInspectEffect(
    runtime: ManagedRuntimeId,
  ): Effect.Effect<
    { runtime: ManagedRuntimeId; installRoot: string; spec: RuntimeSpec } | null,
    ProviderRuntimeFailure
  > {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      { runtime: ManagedRuntimeId; installRoot: string; spec: RuntimeSpec } | null,
      ProviderRuntimeFailure
    > {
      if (!this.#target) return null;
      const pinned = runtimeSpec(runtime, this.#target, this.#lock);
      const targetRoot = dirname(this.#installRoot(pinned));
      const entries = yield* runtimeIO(() => readdir(targetRoot, { withFileTypes: true }).catch(() => []));
      const versions = entries
        .filter((entry) => entry.isDirectory() && isVersion(entry.name))
        .map((entry) => entry.name)
        .sort((a, b) => compareReleases(b, a) || Number(b === pinned.version) - Number(a === pinned.version));
      const newest = versions[0];
      if (!newest) {
        this.#statuses[runtime] = emptyStatus();
        return null;
      }
      const spec = installedSpec(pinned, newest, this.#lock);
      const installRoot = join(targetRoot, newest);
      if (yield* this.#fastVerifyVersionEffect(installRoot, spec)) {
        this.#statuses[runtime] = readyStatus(newest);
        yield* this.#stampInUseEffect(runtime, installRoot);
        return { runtime, installRoot, spec };
      }
      yield* this.#inspectEffect(runtime, true);
      return null;
    });
  }

  #fastVerifyVersionEffect(installRoot: string, spec: RuntimeSpec): Effect.Effect<boolean> {
    return Effect.gen({ self: this }, function* () {
      const recordPath = verificationRecordPath(installRoot);
      const executableRel = `bin/${spec.executableName}`;
      const executablePath = join(installRoot, "bin", spec.executableName);
      const requiredFiles = providerRuntimeDescriptor(spec.runtime).requiredFiles?.(spec.target) ?? [];
      const [saved, accessible] = yield* Effect.all([readVerificationRecord(recordPath), pathExists(executablePath)], {
        concurrency: "unbounded",
      });
      if (!saved || !accessible) return false;
      const key = verificationKey(spec, this.#lock);
      const versionChecked = versionCheckRequired(spec, this.#runsHere);
      if (saved.key !== key || (!saved.versionChecked && versionChecked)) return false;
      const requiredSet = new Set([executableRel, ...requiredFiles]);
      const entries =
        saved.files.length <= FAST_FINGERPRINT_FILE_LIMIT
          ? saved.files
          : saved.files.filter((entry) => {
              const rel = entry.split("\0", 1)[0] ?? "";
              return requiredSet.has(rel) || (!rel.includes("/") && /^license/iu.test(rel));
            });
      let matchedRequired = 0;
      for (const entry of entries) {
        if (requiredSet.has(entry.split("\0", 1)[0] ?? "")) matchedRequired += 1;
      }
      if (matchedRequired < requiredSet.size) return false;
      const checks = yield* Effect.forEach(entries, (entry) => matchesSavedFingerprintEntry(installRoot, entry), {
        concurrency: "unbounded",
      });
      return checks.every(Boolean);
    }).pipe(Effect.catch(() => Effect.succeed(false)));
  }

  #verifyFastInstalledInBackground(
    runtime: ManagedRuntimeId,
    installRoot: string,
    spec: RuntimeSpec,
  ): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      if (
        this.#stopping ||
        this.#tasks.has(runtime) ||
        this.#statuses[runtime].phase !== "ready" ||
        this.#statuses[runtime].version !== spec.version
      )
        return;
      const failure = yield* verifyChangedRuntime(
        installRoot,
        spec,
        this.#lock,
        this.#runsHere,
        this.#launchProcess,
      ).pipe(
        Effect.as(null),
        Effect.catch((error) => Effect.succeed(error)),
      );
      if (!failure || this.#stopping || this.#tasks.has(runtime)) return;
      logger.warn("Provider runtime background check failed.", {
        runtime,
        version: spec.version,
        cause: logCause(failure.cause),
      });
      const status = yield* this.#inspectEffect(runtime, true).pipe(
        Effect.catch(() => Effect.succeed(this.#statuses[runtime])),
      );
      if (!this.#stopping && !this.#tasks.has(runtime)) this.#setStatus(runtime, status);
    }).pipe(Effect.catch(() => Effect.void));
  }

  #inspectEffect(
    runtime: ManagedRuntimeId,
    atStart = false,
  ): Effect.Effect<ProviderRuntimeStatus, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<ProviderRuntimeStatus, ProviderRuntimeFailure> {
      this.#statuses[runtime] = yield* this.#installedStatusEffect(runtime, atStart);
      return this.#statuses[runtime];
    });
  }

  #installedStatusEffect(
    runtime: ManagedRuntimeId,
    atStart = false,
  ): Effect.Effect<ProviderRuntimeStatus, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<ProviderRuntimeStatus, ProviderRuntimeFailure> {
      if (!this.#target) return this.#statuses[runtime];
      const pinned = runtimeSpec(runtime, this.#target, this.#lock);
      const { installed, rejected } = yield* this.#newestInstalledEffect(pinned);
      if (atStart && rejected) this.#rejected.set(runtime, rejected);
      return installed
        ? readyStatus(installed)
        : { ...emptyStatus(), version: yield* this.#previousVersionEffect(pinned) };
    });
  }

  #newestInstalledEffect(
    pinned: RuntimeSpec,
  ): Effect.Effect<{ installed: string | null; rejected: string | null }, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      { installed: string | null; rejected: string | null },
      ProviderRuntimeFailure
    > {
      const targetRoot = dirname(this.#installRoot(pinned));
      const entries = yield* runtimeIO(() => readdir(targetRoot, { withFileTypes: true }).catch(() => []));
      const versions = entries
        .filter((entry) => entry.isDirectory() && isVersion(entry.name))
        .map((entry) => entry.name)
        .sort((a, b) => compareReleases(b, a) || Number(b === pinned.version) - Number(a === pinned.version));
      let rejected: string | null = null;
      for (const version of versions) {
        const spec = installedSpec(pinned, version, this.#lock);
        const installRoot = join(targetRoot, version);
        const failure = yield* verifyChangedRuntime(
          installRoot,
          spec,
          this.#lock,
          this.#runsHere,
          this.#launchProcess,
        ).pipe(
          Effect.as(null),
          Effect.catch((error) => Effect.succeed(error)),
        );
        if (failure) {
          const checkable =
            spec.source === "lock" ||
            (!olderVersion(version, pinned.version) && (yield* pathExists(join(installRoot, INSTALL_RECORD))));
          if (checkable) {
            rejected ??= version;
            logger.warn("Provider runtime check failed.", {
              runtime: pinned.runtime,
              version,
              cause: logCause(failure.cause),
            });
          }
          continue;
        }
        yield* this.#stampInUseEffect(pinned.runtime, installRoot);
        return { installed: version, rejected };
      }
      return { installed: null, rejected };
    });
  }

  #readStoreEffect(spec: RuntimeSpec): Effect.Effect<ProviderRuntimeStatus, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<ProviderRuntimeStatus, ProviderRuntimeFailure> {
      const installRoot = this.#installRoot(spec);
      const verified = yield* verifyChangedRuntime(
        installRoot,
        spec,
        this.#lock,
        this.#runsHere,
        this.#launchProcess,
      ).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      );
      if (verified) {
        yield* this.#stampInUseEffect(spec.runtime, installRoot);
        return readyStatus(spec.version);
      }
      return { ...emptyStatus(), version: yield* this.#previousVersionEffect(spec) };
    });
  }
  #updateProviderRuntime(spec: RuntimeSpec, signal: AbortSignal): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      const previous = this.#statuses[spec.runtime].version;
      const keepsWorkingCopy = yield* this.#keepsWorkingCopyEffect(spec);
      const installed = yield* this.#readStoreEffect(spec);
      if (installed.phase !== "ready") {
        if (this.#stopping)
          return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.closing")) });
        yield* runtimeSync(() => signal.throwIfAborted());
        this.#setStatus(spec.runtime, { phase: "downloading", progress: 0, message: null, version: installed.version });
      }
      yield* this.#activateEffect(spec, signal, installed.phase !== "ready", keepsWorkingCopy).pipe(
        Effect.catch((failure) => this.#skipCrashedVersionEffect(spec, signal, keepsWorkingCopy, failure)),
      );
      if (previous && previous !== spec.version && this.#isBlocked(spec.runtime, previous))
        yield* this.#removeBlockedCopiesEffect(spec.runtime, spec.target);
    });
  }

  #skipCrashedVersionEffect(
    spec: RuntimeSpec,
    signal: AbortSignal,
    keepsWorkingCopy: boolean,
    failure: ProviderRuntimeFailure,
  ): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      const { runtime, version } = spec;
      if (
        this.#stages.get(runtime) !== "install" ||
        !crashedAtStart(failure.cause) ||
        version === this.#pinnedSpec(runtime, spec.target).version
      )
        return yield* failure;
      this.#notStarted.set(runtime, version);
      yield* this.#saveNotStartedEffect();
      if (keepsWorkingCopy) {
        if (this.#providerFails(runtime)) return yield* failure;
        return yield* new ProviderRuntimeFailure({
          cause: new Error(sourceText("error.provider.cliVersionNotStarted", { version }), { cause: failure.cause }),
        });
      }
      if (this.#stopping || signal.aborted) return yield* failure;
      const replacement = this.#targetSpec(runtime, spec.target);
      logger.warn("A provider version does not start on this computer. Installing another version.", {
        runtime,
        version,
        replacement: replacement.version,
        cause: logCause(failure.cause),
      });
      this.#transfers.set(runtime, replacement);
      yield* this.#updateProviderRuntime(replacement, signal);
    });
  }

  #retriesKeptVersion(runtime: ManagedRuntimeId): boolean {
    const { phase, version } = this.#statuses[runtime];
    return (
      phase === "download-error" &&
      (version !== null || (!isManagedToolRuntime(runtime) && this.#systemVersions.has(runtime)))
    );
  }

  #notStartedPath(): string | null {
    return this.#target ? join(this.#root, `${NOT_STARTED_VERSIONS_FILE}-${this.#target}.json`) : null;
  }

  #loadNotStartedEffect(): Effect.Effect<void> {
    const path = this.#notStartedPath();
    if (!path) return Effect.void;
    return Effect.gen({ self: this }, function* () {
      const text = yield* runtimeIO(() => readFile(path, "utf8"));
      const saved = yield* runtimeSync((): unknown => JSON.parse(text));
      if (!isDynamicRecord(saved)) return;
      for (const provider of PROVIDERS) {
        const version = saved[provider];
        if (isString(version) && isVersion(version)) this.#notStarted.set(provider, version);
      }
    }).pipe(Effect.ignore);
  }

  #saveNotStartedEffect(): Effect.Effect<void> {
    const path = this.#notStartedPath();
    if (!path) return Effect.void;
    const staged = `${path}.${process.pid}-${randomBytes(4).toString("hex")}`;
    return runtimeIO(async () => {
      await writeFile(staged, `${JSON.stringify(Object.fromEntries(this.#notStarted))}\n`);
      await rename(staged, path);
    }).pipe(
      Effect.catch(({ cause }) =>
        Effect.sync(() =>
          logger.warn("The list of versions that do not start was not saved.", { cause: logCause(cause) }),
        ),
      ),
    );
  }

  #keepsWorkingCopyEffect(spec: RuntimeSpec): Effect.Effect<boolean> {
    const { runtime } = spec;
    if (isManagedToolRuntime(runtime)) return Effect.succeed(false);
    if (this.#systemVersions.has(runtime) && !this.#incompleteSystemClis.has(runtime)) return Effect.succeed(true);
    const { version } = this.#statuses[runtime];
    const executable = this.executablePath(runtime);
    if (version === null || version === spec.version || executable === null || this.#isBlocked(runtime, version))
      return Effect.succeed(false);
    return pathExists(executable);
  }

  #previousVersionEffect(spec: RuntimeSpec): Effect.Effect<string | null, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<string | null, ProviderRuntimeFailure> {
      const targetRoot = dirname(this.#installRoot(spec));
      const version = yield* this.#workingBackupEffect(targetRoot, spec, spec.version);
      if (version) yield* this.#stampInUseEffect(spec.runtime, join(targetRoot, version));
      return version;
    });
  }

  #canUseBackupEffect(root: string, spec: RuntimeSpec, version: string): Effect.Effect<boolean> {
    return Effect.gen({ self: this }, function* () {
      const pinned = runtimeSpec(spec.runtime, spec.target, this.#lock);
      const backup = installedSpec(pinned, version, this.#lock);
      if (backup.source === "lock" || (yield* pathExists(join(root, INSTALL_RECORD)))) {
        yield* verifyChangedRuntime(root, backup, this.#lock, this.#runsHere, this.#launchProcess);
        return true;
      }

      const recordPath = verificationRecordPath(root);
      if (!(yield* pathExists(recordPath))) return true;
      const saved = yield* readVerificationRecord(recordPath);
      if (!saved) return false;
      const files = yield* runtimeFingerprint(root);
      return files !== null && saved.files.join("\n") === files.join("\n");
    }).pipe(Effect.catch(() => Effect.succeed(false)));
  }

  #workingBackupEffect(
    targetRoot: string,
    spec: RuntimeSpec,
    version: string,
  ): Effect.Effect<string | null, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<string | null, ProviderRuntimeFailure> {
      const entries = yield* runtimeIO(() => readdir(targetRoot, { withFileTypes: true }).catch(() => []));
      const versions = entries
        .filter((entry) => entry.isDirectory() && olderVersion(entry.name, version))
        .map((entry) => entry.name)
        .sort((a, b) => compareReleases(b, a));
      const names = [spec.executableName, ...(providerRuntimeDescriptor(spec.runtime).legacyExecutableNames ?? [])];
      for (const candidate of versions) {
        const root = join(targetRoot, candidate);
        if (!(yield* this.#canUseBackupEffect(root, spec, candidate))) continue;
        for (const name of names) {
          const executable = yield* runtimeIO(() => stat(join(root, "bin", name)).catch(() => null));
          if (executable?.isFile()) return candidate;
        }
      }
      return null;
    });
  }

  #stampInUseEffect(runtime: ManagedRuntimeId, installRoot: string): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      if (!this.#cliInUse(runtime)) return;
      const now = new Date();
      const stamped = yield* runtimeIO(async () =>
        utimes(installRoot, now, now).then(
          () => true,
          () => false,
        ),
      );
      if (stamped) this.#ownStamps.set(installRoot, now.getTime());
    });
  }

  #activateEffect(
    spec: RuntimeSpec,
    signal: AbortSignal,
    download: boolean,
    keepsWorkingCopy: boolean,
  ): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* () {
      let installed = false;
      const result = yield* Effect.result(
        Effect.gen({ self: this }, function* () {
          if (download) installed = yield* this.#runDownloadEffect(spec, signal);
          yield* this.#updateRuntime(
            spec.runtime,
            () =>
              Effect.sync(() => {
                const status = this.#statuses[spec.runtime];
                if (download) this.#setFinishing(spec.runtime);
                else if (status.message !== null) this.#setStatus(spec.runtime, { ...status, message: null });
                this.#stages.set(spec.runtime, "activate");
                return join(this.#installRoot(spec), "bin", spec.executableName);
              }),
            signal,
            () => {
              const status = this.#statuses[spec.runtime];
              this.#setStatus(spec.runtime, {
                ...status,
                ...(download ? { phase: "downloading" as const, progress: 100 } : {}),
                message: sourceText("status.provider.updateWaiting"),
              });
            },
            keepsWorkingCopy,
          );
        }),
      );
      if (Result.isFailure(result)) {
        const failure =
          keepsWorkingCopy && !this.#providerFails(spec.runtime)
            ? keptVersionFailure(spec.runtime, result.failure)
            : result.failure;
        if (installed && !this.#stopping) {
          const installRoot = this.#installRoot(spec);
          const blockedUpdate = keepsWorkingCopy && causedByWindowsBlock(failure.cause);
          if (
            signal.aborted ||
            blockedUpdate ||
            (yield* this.#workingBackupEffect(dirname(installRoot), spec, spec.version))
          )
            yield* runtimeIO(() => rm(installRoot, { recursive: true, force: true }));
          else yield* this.#removeRuntimePartialsEffect(spec.runtime, spec.target);
        }
        return yield* failure;
      }
      if (download) yield* this.#removeRuntimePartialsEffect(spec.runtime, spec.target);
      yield* this.#stampInUseEffect(spec.runtime, this.#installRoot(spec));
      yield* this.#makeBunxPackagesEffect(spec);
      this.#setStatus(spec.runtime, readyStatus(spec.version));
      this.emit("ready", spec.runtime);
    });
  }

  #runDownloadEffect(spec: RuntimeSpec, signal: AbortSignal): Effect.Effect<boolean, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<boolean, ProviderRuntimeFailure, Scope.Scope> {
      this.#stages.set(spec.runtime, "download");
      yield* runtimeIO(() => mkdir(this.#downloads, { recursive: true }));
      yield* this.#requireDiskSpaceEffect(spec);
      const partialPath = this.#partialPath(spec);
      const metadataPath = this.#partialMetadataPath(spec);
      const previous = yield* readPartialState(partialPath, metadataPath, spec);
      const digest = spec.archiveDigest;
      if (previous.complete && digest) {
        this.#stages.set(spec.runtime, "verify");
        if (yield* digestMatches(partialPath, digest)) {
          this.#setFinishing(spec.runtime);
          return yield* this.#installEffect(spec, partialPath);
        }
        this.#stages.set(spec.runtime, "download");
      }
      let offset = previous.offset;
      let response = yield* Effect.acquireRelease(
        this.#fetchRuntimeEffect(spec, signal, offset, previous.metadata?.etag ?? null),
        releaseDownloadResponse,
      );
      if (
        offset > 0 &&
        !isValidPartialResponse(response, offset, spec.downloadBytes, previous.metadata?.etag ?? null)
      ) {
        yield* runtimeIO(async () => await response.body?.cancel().catch(() => undefined));
        yield* this.#removePartialEffect(spec);
        offset = 0;
        response = yield* Effect.acquireRelease(
          this.#fetchRuntimeEffect(spec, signal, 0, null),
          releaseDownloadResponse,
        );
      }
      if (!response.ok || (offset > 0 && response.status !== 206)) {
        return yield* new ProviderRuntimeFailure({
          cause: new Error(sourceText("error.provider.downloadHttp", { status: response.status })),
        });
      }
      if (!response.body)
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.downloadNoData")) });

      const etag = response.headers.get("etag");
      yield* runtimeIO(
        async () =>
          await writeFile(
            metadataPath,
            `${JSON.stringify({ url: spec.url, etag, expectedBytes: spec.downloadBytes } satisfies PartialMetadata)}\n`,
            { mode: 0o600 },
          ),
      );
      yield* streamResponse(response, partialPath, offset, signal, (received) => {
        const progress = Math.min(99, Math.floor((received / spec.downloadBytes) * 100));
        if (progress !== this.#statuses[spec.runtime].progress) {
          this.#setStatus(spec.runtime, {
            phase: "downloading",
            progress,
            message: null,
            version: this.#statuses[spec.runtime].version,
          });
        }
      });

      this.#setFinishing(spec.runtime);
      this.#stages.set(spec.runtime, "verify");
      const downloaded = yield* runtimeIO(() => stat(partialPath));
      if (downloaded.size !== spec.downloadBytes) {
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.downloadSize")) });
      }
      if (digest && !(yield* digestMatches(partialPath, digest))) {
        yield* this.#removePartialEffect(spec);
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.downloadIntegrity")) });
      }

      return yield* this.#installEffect(spec, partialPath);
    }).pipe(Effect.scoped, Effect.mapError(diskFullFailure));
  }

  #installEffect(spec: RuntimeSpec, downloadedPath: string): Effect.Effect<boolean, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* () {
      this.#stages.set(spec.runtime, "install");
      const staging = join(
        this.#runtimeRoot(spec.runtime),
        `.staging-${spec.target}-${spec.version}-${process.pid}-${randomBytes(4).toString("hex")}`,
      );
      return yield* Effect.acquireUseRelease(
        runtimeIO(() => mkdir(staging, { recursive: true })),
        () =>
          Effect.gen({ self: this }, function* () {
            let committed = false;
            const result = yield* Effect.result(
              Effect.gen({ self: this }, function* () {
                yield* providerRuntimeDescriptor(spec.runtime).stage({
                  spec,
                  downloadedPath,
                  staging,
                  lock: this.#lock,
                  downloadSmallFile: (url, hash) => this.#downloadSmallFileEffect(url, hash),
                });
                if (spec.source === "latest") yield* writeInstallRecord(staging, spec);
                const staged = yield* verifyRuntimeFiles(
                  staging,
                  spec,
                  this.#lock,
                  this.#runsHere,
                  this.#launchProcess,
                  yield* runtimeFingerprint(staging),
                );
                const destination = this.#installRoot(spec);
                yield* runtimeIO(() => mkdir(dirname(destination), { recursive: true }));
                committed = yield* this.#commitEffect(staging, destination, spec);
                yield* verifyChangedRuntime(
                  destination,
                  spec,
                  this.#lock,
                  this.#runsHere,
                  this.#launchProcess,
                  committed ? staged : null,
                );
                return committed;
              }),
            );
            if (Result.isSuccess(result)) return result.success;
            if (committed) yield* this.#discardRejectedEffect(spec);
            return yield* result.failure;
          }),
        () =>
          runtimeIO(() => rm(staging, { recursive: true, force: true, maxRetries: 5 })).pipe(
            Effect.catch(() => Effect.void),
          ),
      );
    });
  }

  #discardRejectedEffect(spec: RuntimeSpec): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      const installRoot = this.#installRoot(spec);
      const aside = join(
        this.#runtimeRoot(spec.runtime),
        `.replaced-${spec.target}-${spec.version}-${randomBytes(4).toString("hex")}`,
      );
      if (!(yield* renameIfPresent(installRoot, aside))) return;
      if (yield* this.#verifiesEffect(aside, spec)) {
        if (yield* renameIfVacant(aside, installRoot)) return;
      }
      yield* runtimeIO(() => rm(aside, { recursive: true, force: true }).catch(() => undefined));
    });
  }

  #commitEffect(
    staging: string,
    destination: string,
    spec: RuntimeSpec,
  ): Effect.Effect<boolean, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<boolean, ProviderRuntimeFailure> {
      let held = false;
      let attempts = 0;
      const heldUntil = Date.now() + HELD_STAGE_WAIT_MS;
      while (attempts < COMMIT_ATTEMPTS) {
        if (yield* renameIfVacant(staging, destination)) return true;
        held = !(yield* pathExists(destination));
        if (held) {
          if (this.#stopping)
            return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.closing")) });
          if (Date.now() >= heldUntil) break;
          continue;
        }
        attempts += 1;
        if (yield* this.#verifiesEffect(destination, spec)) return false;
        const outcome = yield* this.#replaceUnderLockEffect(staging, destination, spec);
        if (outcome !== "moved") return outcome === "committed";
      }
      return yield* new ProviderRuntimeFailure({
        cause: new Error(sourceText(held ? "error.provider.runtimeFilesInUse" : "error.provider.runtimeReplacing")),
      });
    });
  }

  #replaceUnderLockEffect(
    staging: string,
    destination: string,
    spec: RuntimeSpec,
  ): Effect.Effect<"committed" | "adopted" | "moved", ProviderRuntimeFailure> {
    const lock = join(this.#runtimeRoot(spec.runtime), `.locking-${spec.target}-${spec.version}`);
    return Effect.acquireUseRelease(
      takeLock(lock),
      (claim) =>
        Effect.gen({ self: this }, function* (): Effect.fn.Return<
          "committed" | "adopted" | "moved",
          ProviderRuntimeFailure
        > {
          if (!claim) return "moved";

          if (yield* this.#verifiesEffect(destination, spec)) return "adopted";
          if ((yield* restoreMissingFiles(staging, destination)) && (yield* this.#verifiesEffect(destination, spec)))
            return "adopted";
          const aside = join(
            this.#runtimeRoot(spec.runtime),
            `.replaced-${spec.target}-${spec.version}-${randomBytes(4).toString("hex")}`,
          );
          if (!(yield* holdsClaim(lock, claim))) return "moved";
          if (!(yield* renameIfPresent(destination, aside))) return "moved";
          if (yield* this.#verifiesEffect(aside, spec)) {
            if (yield* renameIfVacant(aside, destination)) return "adopted";
            yield* runtimeIO(() => rm(aside, { recursive: true, force: true })).pipe(Effect.catch(() => Effect.void));
            return "moved";
          }
          const committed = yield* renameIfVacant(staging, destination).pipe(
            Effect.ensuring(
              runtimeIO(() => rm(aside, { recursive: true, force: true })).pipe(Effect.catch(() => Effect.void)),
            ),
          );
          if (committed) return "committed";
          return "moved";
        }),
      (claim) => (claim ? releaseLock(lock, claim).pipe(Effect.orDie) : Effect.void),
    ).pipe(Effect.uninterruptible);
  }

  #verifiesEffect(installRoot: string, spec: RuntimeSpec): Effect.Effect<boolean, ProviderRuntimeFailure> {
    return verifyInstalledRuntime(installRoot, spec, this.#lock, this.#runsHere, this.#launchProcess).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    );
  }

  #downloadSmallFileEffect(
    url: string,
    expectedSha256: string | null,
  ): Effect.Effect<Uint8Array, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* () {
      const value = yield* this.#fetchSmallFileEffect(url).pipe(
        Effect.interruptible,
        Effect.timeoutOrElse({
          duration: SMALL_FILE_ATTEMPT_MS,
          orElse: () => Effect.fail(new ProviderRuntimeFailure({ cause: smallFileTimeout() })),
        }),
        Effect.retry({
          times: SMALL_FILE_RETRIES,
          schedule: Schedule.exponential("1 second"),
          while: ({ cause }) => !this.#stopping && isTransientRequestError(cause),
        }),
        Effect.mapError(unreachableWhenTransient),
      );
      if (expectedSha256 !== null && createHash("sha256").update(value).digest("hex") !== expectedSha256) {
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.metadataIntegrity")) });
      }
      return value;
    });
  }

  #fetchSmallFileEffect(url: string): Effect.Effect<Uint8Array, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* () {
      const controller = yield* Effect.acquireRelease(
        Effect.sync(() => new AbortController()),
        (controller) => Effect.sync(() => controller.abort()),
      );
      const response = yield* runtimeIO((signal) =>
        this.#fetch(url, {
          headers: { "User-Agent": "OpenBot-runtime-installer" },
          signal: AbortSignal.any([signal, controller.signal]),
        }),
      ).pipe(
        Effect.mapError((failure) =>
          isTransientRequestError(failure.cause) ? failure : requestFailure(url, failure.cause),
        ),
      );
      if (!response.ok)
        return yield* new ProviderRuntimeFailure({
          cause: new Error(sourceText("error.provider.metadataHttp", { status: response.status })),
        });
      const value = yield* readLimitedBody(response, sourceText("error.provider.metadataTooLarge"));
      if (!value)
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.metadataNoData")) });
      return value;
    }).pipe(Effect.scoped);
  }

  #fetchRuntimeEffect(
    spec: RuntimeSpec,
    signal: AbortSignal,
    offset: number,
    etag: string | null,
  ): Effect.Effect<Response, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<Response, ProviderRuntimeFailure> {
      return yield* runtimeIO((effectSignal) =>
        this.#fetch(spec.url, {
          signal: AbortSignal.any([signal, effectSignal]),
          redirect: "follow",
          headers: {
            "User-Agent": "OpenBot-runtime-installer",
            ...(offset > 0 ? { Range: `bytes=${offset}-`, ...(etag ? { "If-Range": etag } : {}) } : {}),
          },
        }),
      ).pipe(
        Effect.mapError(({ cause }) =>
          isTransientRequestError(cause)
            ? unreachableFailure(requestFailure(spec.url, cause))
            : requestFailure(spec.url, cause),
        ),
        failWhenStalled,
      );
    });
  }

  #requireDiskSpaceEffect(spec: RuntimeSpec): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<void, ProviderRuntimeFailure> {
      const available = yield* runtimeIO(() => this.#availableDiskBytes());
      const existing = yield* fileSize(this.#partialPath(spec));
      const required = Math.max(0, spec.downloadBytes - existing) + spec.installedBytes + FREE_SPACE_HEADROOM;
      if (available < required)
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.diskSpace")) });
    });
  }
  #handleDownloadFailure(spec: RuntimeSpec, error: unknown): Effect.Effect<void, ProviderRuntimeFailure> {
    const runtime = spec.runtime;
    return Effect.sync(() => {
      if (this.#cancelled.has(runtime)) return;
      if (this.#stopping && isAbortError(error)) return;
      if (!isAbortError(error))
        logger.warn("Provider runtime update failed.", {
          runtime,
          version: spec.version,
          installedVersion: this.#statuses[runtime].version,
          stage: this.#stages.get(runtime) ?? "prepare",
          cause: logCause(error),
        });
      const message = isAbortError(error)
        ? sourceText("status.provider.downloadStopped")
        : error instanceof Error && matchingSourceKeys(error.message).length > 0
          ? redactText(error.message)
          : unexplainedFailureText(this.#stages.get(runtime) ?? "prepare");
      this.#setStatus(runtime, {
        phase: "download-error",
        progress: null,
        message,
        version: this.#statuses[runtime].version,
      });
    });
  }

  #setFinishing(runtime: ManagedRuntimeId): void {
    this.#setStatus(runtime, {
      phase: "finishing",
      progress: null,
      message: null,
      version: this.#statuses[runtime].version,
    });
  }

  #setStatus(runtime: ManagedRuntimeId, status: ProviderRuntimeStatus): void {
    this.#statuses[runtime] = status;
    this.#revision += 1;
    this.emit("status", this.getStatus());
  }

  #runtimeRoot(runtime: ManagedRuntimeId): string {
    return join(this.#root, runtime);
  }

  #bunxPackagesPath(bunVersion: string): string {
    return join(this.#runtimeRoot("bun"), BUNX_PACKAGES, bunVersion);
  }

  #makeBunxPackagesEffect(spec: RuntimeSpec): Effect.Effect<void> {
    if (spec.runtime !== "bun" || spec.target !== "win32-x64") return Effect.void;
    return runtimeIO(() => mkdir(this.#bunxPackagesPath(spec.version), { recursive: true })).pipe(Effect.ignore);
  }

  #prepareBunxPackagesEffect(target: RuntimeTarget): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const current = this.#statuses.bun.version;
      if (current) yield* this.#makeBunxPackagesEffect({ ...runtimeSpec("bun", target, this.#lock), version: current });
      const versions = yield* runtimeIO(() => readdir(join(this.#runtimeRoot("bun"), BUNX_PACKAGES)).catch(() => []));
      yield* Effect.forEach(
        versions,
        (version) =>
          pathExists(join(this.#runtimeRoot("bun"), target, version)).pipe(
            Effect.flatMap((installed) =>
              installed
                ? Effect.void
                : runtimeIO(() => rm(this.#bunxPackagesPath(version), { recursive: true, force: true })).pipe(
                    Effect.ignore,
                  ),
            ),
          ),
        { discard: true },
      );
    }).pipe(Effect.catch(() => Effect.void));
  }

  #installRoot(spec: RuntimeSpec): string {
    return join(this.#runtimeRoot(spec.runtime), spec.target, spec.version);
  }

  #partialPath(spec: RuntimeSpec): string {
    return join(this.#downloads, `${spec.runtime}-${spec.target}-${spec.version}.partial`);
  }

  #partialMetadataPath(spec: RuntimeSpec): string {
    return `${this.#partialPath(spec)}.json`;
  }

  #removeRuntimePartialsEffect(runtime: ManagedRuntimeId, target: RuntimeTarget): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const prefix = `${runtime}-${target}-`;
      const downloads = yield* runtimeIO(() => readdir(this.#downloads).catch(() => []));
      yield* Effect.forEach(
        downloads.filter((name) => name.startsWith(prefix) && /\.partial(?:\.json)?$/u.test(name)),
        (name) => runtimeIO(() => rm(join(this.#downloads, name), { force: true })).pipe(Effect.ignore),
        { concurrency: "unbounded", discard: true },
      );
    }).pipe(Effect.ignore);
  }

  #removePartialEffect(spec: RuntimeSpec): Effect.Effect<void, ProviderRuntimeFailure> {
    return Effect.all(
      [
        runtimeIO(() => rm(this.#partialPath(spec), { force: true })),
        runtimeIO(() => rm(this.#partialMetadataPath(spec), { force: true })),
      ],
      { concurrency: "unbounded", discard: true },
    );
  }

  #removeAbandonedStagingEffect(): Effect.Effect<void, ProviderRuntimeFailure> {
    const stale = Date.now() - STALE_STAGING_MS;
    return Effect.forEach(
      RUNTIMES,
      (runtime) =>
        Effect.gen({ self: this }, function* () {
          const root = this.#runtimeRoot(runtime);
          const entries = yield* runtimeIO(() => readdir(root, { withFileTypes: true }).catch(() => []));
          yield* Effect.forEach(
            entries.filter(
              (entry) => entry.isDirectory() && STAGING_PREFIXES.some((prefix) => entry.name.startsWith(prefix)),
            ),
            (entry) => removeStaleRuntimeDirectory(join(root, entry.name), stale),
            { concurrency: "unbounded", discard: true },
          );
        }),
      { concurrency: "unbounded", discard: true },
    );
  }

  #collectVersionsEffect(target: RuntimeTarget, retentionMs: number): Effect.Effect<void> {
    const stale = Date.now() - retentionMs;
    return this.#oldVersionPathsEffect(target, stale, true).pipe(
      Effect.flatMap((paths) => this.#removeOldVersionPathsEffect(paths, stale)),
    );
  }

  #packageCache(path: string): string | null {
    return this.#target &&
      dirname(path) === join(this.#runtimeRoot("copilot"), this.#target) &&
      isVersion(basename(path))
      ? copilotPackageCache(path)
      : null;
  }

  #withPackageCaches(paths: string[]): string[] {
    return paths.flatMap((path) => {
      const cache = this.#packageCache(path);
      return cache ? [path, cache] : [path];
    });
  }

  #removeVersionFiles(path: string): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      yield* runtimeIO(() => rm(verificationRecordPath(path), { force: true })).pipe(Effect.ignore);
      const cache = this.#packageCache(path);
      if (cache) yield* runtimeIO(() => rm(cache, { recursive: true, force: true })).pipe(Effect.ignore);
    });
  }

  #removeOldVersionPathsEffect(paths: readonly string[], stale: number): Effect.Effect<void> {
    return Effect.forEach(
      paths,
      (path) =>
        removeStaleRuntimeDirectory(path, stale).pipe(
          Effect.andThen(pathExists(path)),
          Effect.flatMap((kept) => (kept ? Effect.void : this.#removeVersionFiles(path))),
        ),
      { concurrency: "unbounded", discard: true },
    ).pipe(Effect.catch(() => Effect.void));
  }

  #oldVersionPathsEffect(target: RuntimeTarget, stale: number, stamp: boolean): Effect.Effect<string[]> {
    return Effect.forEach(
      RUNTIMES,
      (runtime) =>
        Effect.gen({ self: this }, function* () {
          const spec = runtimeSpec(runtime, target, this.#lock);
          const { phase, version } = this.#statuses[runtime];
          const targetRoot = dirname(this.#installRoot(spec));
          if (stamp && version) yield* this.#stampInUseEffect(runtime, join(targetRoot, version));
          const backup =
            version && phase !== "ready" ? yield* this.#workingBackupEffect(targetRoot, spec, version) : null;
          if (stamp && backup) yield* this.#stampInUseEffect(runtime, join(targetRoot, backup));
          if (stamp) {
            for (const folder of this.#runningFolders(targetRoot)) yield* this.#stampInUseEffect(runtime, folder);
          }
          return yield* this.#oldVersionsEffect(spec, backup, stale);
        }).pipe(Effect.catch(() => Effect.succeed([]))),
      { concurrency: "unbounded" },
    ).pipe(Effect.map((paths) => paths.flat()));
  }

  #oldVersionsEffect(
    spec: RuntimeSpec,
    backup: string | null,
    stale: number,
  ): Effect.Effect<string[], ProviderRuntimeFailure> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<string[], ProviderRuntimeFailure> {
      const targetRoot = join(this.#runtimeRoot(spec.runtime), spec.target);
      const entries = yield* runtimeIO(() => readdir(targetRoot, { withFileTypes: true }).catch(() => []));
      const versions = entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map((entry) => entry.name);
      const active = this.#statuses[spec.runtime].version;
      const keep = new Set(
        active
          ? [active, backup, ...versions.filter((version) => !olderVersion(version, active))]
          : [spec.version, ...versions.sort((a, b) => compareReleases(b, a)).slice(0, 1)],
      );
      const paths = versions
        .filter((version) => !keep.has(version))
        .map((version) => join(targetRoot, version))
        .filter((path) => !this.#runsFrom(path));
      if (spec.runtime === "copilot") {
        for (const entry of entries) {
          const version = /^\.(.+)\.copilot-pkg$/u.exec(entry.name)?.[1];
          if (entry.isDirectory() && version && isVersion(version) && !versions.includes(version) && !keep.has(version))
            paths.push(join(targetRoot, entry.name));
        }
      }
      const modified = yield* Effect.forEach(
        paths,
        (path) =>
          runtimeIO(() => stat(path)).pipe(
            Effect.map((value) => value.mtimeMs),
            Effect.catch(() => Effect.succeed(Number.POSITIVE_INFINITY)),
          ),
        { concurrency: "unbounded" },
      );
      return paths.filter((_, index) => (modified[index] ?? Number.POSITIVE_INFINITY) <= stale);
    });
  }

  #removableVersionPathsEffect(provider: ManagedProviderId, target: RuntimeTarget): Effect.Effect<string[]> {
    return Effect.gen({ self: this }, function* () {
      const targetRoot = join(this.#runtimeRoot(provider), target);
      const entries = yield* runtimeIO(() => readdir(targetRoot, { withFileTypes: true }).catch(() => []));
      const paths = entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map((entry) => join(targetRoot, entry.name))
        .filter((path) => !this.#runsFrom(path));
      const kept = yield* Effect.forEach(paths, (path) => this.#stampedBySiblingEffect(path), {
        concurrency: "unbounded",
      });
      return paths.filter((_, index) => !kept[index]);
    }).pipe(Effect.catch(() => Effect.succeed([])));
  }

  #stampedBySiblingEffect(path: string): Effect.Effect<boolean> {
    const stale = Date.now() - this.#removalRetentionMs();
    const own = (this.#ownStamps.get(path) ?? Number.NEGATIVE_INFINITY) + OWN_STAMP_PRECISION_MS;
    return runtimeIO(() => stat(path)).pipe(
      Effect.map((value) => value.mtimeMs > Math.max(stale, own)),
      Effect.catch(() => Effect.succeed(true)),
    );
  }

  #removeVersionsEffect(provider: ManagedProviderId, target: RuntimeTarget): Effect.Effect<boolean> {
    return Effect.gen({ self: this }, function* () {
      const paths = yield* this.#removableVersionPathsEffect(provider, target);
      const removed = yield* Effect.forEach(
        paths,
        (path) =>
          Effect.gen({ self: this }, function* () {
            if (yield* this.#stampedBySiblingEffect(path)) return true;
            const aside = join(
              this.#runtimeRoot(provider),
              `.replaced-${target}-${basename(path)}-${randomBytes(4).toString("hex")}`,
            );
            if (!(yield* renameIfPresent(path, aside).pipe(Effect.orElseSucceed(() => null)))) {
              return !(yield* pathExists(path));
            }
            this.#ownStamps.delete(path);
            yield* this.#removeVersionFiles(path);
            yield* runtimeIO(() => rm(aside, { recursive: true, force: true })).pipe(Effect.ignore);
            return true;
          }),
        { concurrency: "unbounded" },
      );
      yield* this.#removeRuntimePartialsEffect(provider, target);
      const status = yield* this.#inspectEffect(provider).pipe(
        Effect.catch(() => Effect.succeed(this.#statuses[provider])),
      );
      this.#setStatus(provider, status);
      return removed.every(Boolean);
    }).pipe(Effect.catch(() => Effect.succeed(false)));
  }
}

export function runtimeTarget(platform: NodeJS.Platform, architecture: string): RuntimeTarget | null {
  if (platform === "darwin" && architecture === "arm64") return "darwin-arm64";
  if (platform === "darwin" && architecture === "x64") return "darwin-x64";
  if (platform === "linux" && architecture === "x64") return "linux-x64";
  if (platform === "linux" && architecture === "arm64") return "linux-arm64";
  if (platform === "win32" && architecture === "x64") return "win32-x64";
  return null;
}

function runtimeSpec(runtime: ManagedRuntimeId, target: RuntimeTarget, lock: AgentRuntimeLock): RuntimeSpec {
  return providerRuntimeDescriptor(runtime).spec(target, lock);
}

function managedBunCommand(
  targetRoot: string,
  current: Readonly<Record<string, string | null>>,
): NonNullable<McpToolRuntimes["managedCommand"]> {
  return (command) => {
    const inside = relative(targetRoot, command);
    if (isAbsolute(inside)) return null;
    const [version, bin, name, ...rest] = inside.split(sep);
    if (rest.length > 0 || !version || version.startsWith(".") || bin !== "bin" || !name) return null;
    if (!Object.hasOwn(current, name)) return null;
    return current[name] ?? "pending";
  };
}

const verifyInstalledFiles = Effect.fn("ProviderRuntime.verifyInstalledFiles")(function* (
  root: string,
  spec: RuntimeSpec,
  lock: AgentRuntimeLock,
): Effect.fn.Return<void, ProviderRuntimeFailure> {
  yield* runtimeIO(() => access(join(root, "bin", spec.executableName)));
  if (spec.source === "lock") yield* providerRuntimeDescriptor(spec.runtime).verify(root, spec, lock);
  else yield* verifyInstallRecord(root, spec);
});

const verifyInstalledRuntime = Effect.fn("ProviderRuntime.verifyInstalledRuntime")(function* (
  root: string,
  spec: RuntimeSpec,
  lock: AgentRuntimeLock,
  isProviderOn: (provider: ManagedProviderId) => boolean,
  launchProcess: ProcessLaunch | null,
): Effect.fn.Return<void, ProviderRuntimeFailure> {
  const descriptor = providerRuntimeDescriptor(spec.runtime);
  const executable = join(root, "bin", spec.executableName);
  yield* verifyInstalledFiles(root, spec, lock);
  if (!isManagedToolRuntime(spec.runtime) && !isProviderOn(spec.runtime)) return;
  const versionFile = descriptor.versionFile;
  const env = { ...process.env, ...descriptor.versionEnvironment };
  if (spec.runtime === "copilot") {
    const installRoot = basename(root) === spec.version ? root : join(dirname(root), spec.target, spec.version);
    env.COPILOT_PKG_CACHE_HOME = copilotPackageCache(installRoot);
  }
  const output = versionFile
    ? yield* runtimeIO(() => readFile(join(root, versionFile), "utf8"))
    : (yield* runtimeVersionOutput(executable, env, launchProcess).pipe(
        Effect.mapError((failure) =>
          programNotAllowedFailure(
            executable,
            windowsBlockedFailure(spec.runtime, unsupportedProcessorFailure(spec.runtime, failure)),
          ),
        ),
        Effect.catch((failure) =>
          refusedProgramFailure(spec.runtime, executable, failure).pipe(Effect.flatMap(Effect.fail)),
        ),
      )).stdout;
  if ((yield* runtimeSync(() => descriptor.parseVersion(output))) !== spec.version) {
    return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.unexpectedVersion")) });
  }
});

function runtimeVersionOutput(
  executable: string,
  env: NodeJS.ProcessEnv,
  launchProcess: ProcessLaunch | null,
): Effect.Effect<{ stdout: string }, ProviderRuntimeFailure> {
  const output = launchProcess
    ? launchedProcessOutput(launchProcess, { command: executable, args: ["--version"], env }).pipe(
        toProviderRuntimeFailure,
      )
    : runtimeIO((signal) => {
        const read = execFileAsync(executable, ["--version"], { encoding: "utf8", env, windowsHide: true, signal });
        limitProcessOutputDrain(read.child);
        return read;
      });
  return output.pipe(
    Effect.timeoutOrElse({
      duration: VERSION_CHECK_TIMEOUT_MS,
      orElse: () => Effect.fail(new ProviderRuntimeFailure({ cause: versionCheckTimeout() })),
    }),
  );
}

function crashedAtStart(cause: unknown): boolean {
  return cause instanceof Error && "signal" in cause && START_CRASH_SIGNALS.has(cause.signal);
}

function explainsFailedStart(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    cause.message !== sourceText("error.provider.programRefused") &&
    cause.message !== sourceText("error.provider.programNotAllowed") &&
    cause.cause !== undefined &&
    matchingSourceKeys(cause.message).length > 0
  );
}

function versionCheckTimeout(): Error {
  return new Error(sourceText("error.provider.runtimeStartTimedOut"), {
    cause: new DOMException("The runtime version check did not finish in time", "TimeoutError"),
  });
}

function unsupportedProcessorFailure(
  runtime: ManagedRuntimeId,
  failure: ProviderRuntimeFailure,
): ProviderRuntimeFailure {
  const { cause } = failure;
  if (
    isManagedToolRuntime(runtime) ||
    !(cause instanceof Error) ||
    !("stderr" in cause) ||
    typeof cause.stderr !== "string"
  )
    return failure;
  const kernel = unsupportedKernelReason(cause.stderr);
  if (kernel) return new ProviderRuntimeFailure({ cause: new Error(sourceText(kernel), { cause }) });
  const illegalInstruction = "signal" in cause && cause.signal === "SIGILL";
  if (!illegalInstruction && !reportsMissingProcessorFeature(cause.stderr, false)) return failure;
  return new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.cpuUnsupported"), { cause }) });
}

function windowsBlockedFailure(runtime: ManagedRuntimeId, failure: ProviderRuntimeFailure): ProviderRuntimeFailure {
  const { cause } = failure;
  if (isManagedToolRuntime(runtime) || !isWindowsFileBlock(cause)) return failure;
  return new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.windowsBlocked"), { cause }) });
}

function causedByWindowsBlock(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    (cause.message === sourceText("error.provider.windowsBlocked") || causedByWindowsBlock(cause.cause))
  );
}

function keptVersionFailure(runtime: ManagedRuntimeId, failure: ProviderRuntimeFailure): ProviderRuntimeFailure {
  const { cause } = failure;
  if (isManagedToolRuntime(runtime) || !(cause instanceof Error)) return failure;
  const key = keptVersionKey(cause.message);
  if (!key) return failure;
  return new ProviderRuntimeFailure({
    cause: new Error(sourceText(key, { provider: agentProviderName(runtime) }), { cause }),
  });
}

function keptVersionKey(message: string) {
  if (message === sourceText("error.provider.windowsBlocked")) return "error.provider.windowsBlockedUpdate";
  if (message === sourceText("error.provider.programRefused")) return "error.provider.programRefusedUpdate";
  return null;
}

function programNotAllowedFailure(executable: string, failure: ProviderRuntimeFailure): ProviderRuntimeFailure {
  const { cause } = failure;
  if (process.platform === "win32" || !startWasDenied(executable, cause)) return failure;
  return new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.programNotAllowed"), { cause }) });
}

function startWasDenied(executable: string, cause: unknown): boolean {
  const code = errorCode(cause);
  return (
    (code === "EACCES" || code === "EPERM") &&
    isDynamicRecord(cause) &&
    cause.path === executable &&
    isString(cause.syscall) &&
    cause.syscall.includes("spawn")
  );
}

const refusedProgramFailure = Effect.fn("ProviderRuntime.refusedProgramFailure")(function* (
  runtime: ManagedRuntimeId,
  executable: string,
  failure: ProviderRuntimeFailure,
) {
  if (process.platform !== "linux" || isManagedToolRuntime(runtime)) return failure;
  if (!systemRefusedProgram(executable, failure.cause) || !(yield* startsWithElfHeader(executable))) return failure;
  return new ProviderRuntimeFailure({
    cause: new Error(sourceText("error.provider.programRefused"), { cause: failure.cause }),
  });
});

function systemRefusedProgram(executable: string, cause: unknown): boolean {
  if (!(cause instanceof Error)) return false;
  if (errorCode(cause) === "ENOEXEC") return true;
  if (!("stderr" in cause) || !isString(cause.stderr) || !cause.stderr.startsWith(`${executable}: `)) return false;
  const shellOutput = cause.stderr.slice(executable.length + 2);
  return SHELL_SCRIPT_LINE.test(shellOutput) || shellOutput.startsWith(`${executable}: cannot execute binary file`);
}

const startsWithElfHeader = Effect.fn("ProviderRuntime.startsWithElfHeader")(function* (path: string) {
  const header = yield* runtimeIO(async () => {
    const file = await open(path, "r");
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(ELF_HEADER.length), 0, ELF_HEADER.length, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await file.close();
    }
  }).pipe(Effect.catch(() => Effect.succeed(Buffer.alloc(0))));
  return header.equals(ELF_HEADER);
});

function diskFullFailure(failure: ProviderRuntimeFailure): ProviderRuntimeFailure {
  const { cause } = failure;
  const key = diskFullKey(cause);
  return key ? new ProviderRuntimeFailure({ cause: new Error(sourceText(key), { cause }) }) : failure;
}

function diskFullKey(error: unknown, depth = 0): "error.provider.storageLimit" | "error.provider.diskSpace" | null {
  if (!(error instanceof Error)) return null;
  if (
    errorCode(error) === "EDQUOT" ||
    ("errno" in error && error.errno === -constants.errno.EDQUOT) ||
    outputMatches(error, STORAGE_LIMIT_OUTPUT)
  )
    return "error.provider.storageLimit";
  if (errorCode(error) === "ENOSPC" || outputMatches(error, DISK_FULL_OUTPUT)) return "error.provider.diskSpace";
  return depth < 3 ? diskFullKey(error.cause, depth + 1) : null;
}

function outputMatches(error: Error, pattern: RegExp): boolean {
  return pattern.test(error.message) || ("stderr" in error && isString(error.stderr) && pattern.test(error.stderr));
}

const VERIFICATION_RECORD_LAYOUT = 1;

interface RuntimeVerification {
  key: string;
  versionChecked: boolean;
  files: string[];
}

function verificationKey(spec: RuntimeSpec, lock: AgentRuntimeLock): string {
  const subject =
    spec.source === "lock"
      ? [VERIFICATION_RECORD_LAYOUT, spec, lock[spec.runtime]]
      : [VERIFICATION_RECORD_LAYOUT, spec.runtime, spec.target, spec.version, spec.source, spec.executableName];
  return createHash("sha256").update(JSON.stringify(subject)).digest("hex");
}

function versionCheckRequired(spec: RuntimeSpec, isProviderOn: (provider: ManagedProviderId) => boolean): boolean {
  return isManagedToolRuntime(spec.runtime) || isProviderOn(spec.runtime);
}

function sameStringArray(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function verificationCovers(
  verification: RuntimeVerification | null,
  key: string,
  versionChecked: boolean,
  files: string[] | null,
): verification is RuntimeVerification {
  return (
    verification !== null &&
    files !== null &&
    verification.key === key &&
    (verification.versionChecked || !versionChecked) &&
    sameStringArray(verification.files, files)
  );
}

const verifyRuntimeFiles = Effect.fn("ProviderRuntime.verifyRuntimeFiles")(function* (
  root: string,
  spec: RuntimeSpec,
  lock: AgentRuntimeLock,
  isProviderOn: (provider: ManagedProviderId) => boolean,
  launchProcess: ProcessLaunch | null,
  before: string[] | null,
): Effect.fn.Return<RuntimeVerification | null, ProviderRuntimeFailure> {
  yield* verifyInstalledRuntime(root, spec, lock, isProviderOn, launchProcess);
  if (before === null) return null;
  const after = yield* runtimeFingerprint(root);
  if (after === null || !sameStringArray(after, before)) {
    logger.info("Provider runtime files changed during the check.", { runtime: spec.runtime, version: spec.version });
    return null;
  }
  return { key: verificationKey(spec, lock), versionChecked: versionCheckRequired(spec, isProviderOn), files: after };
});

const verifyChangedRuntime = Effect.fn("ProviderRuntime.verifyChangedRuntime")(function* (
  root: string,
  spec: RuntimeSpec,
  lock: AgentRuntimeLock,
  isProviderOn: (provider: ManagedProviderId) => boolean,
  launchProcess: ProcessLaunch | null,
  verified: RuntimeVerification | null = null,
): Effect.fn.Return<void, ProviderRuntimeFailure> {
  const recordPath = verificationRecordPath(root);
  const key = verificationKey(spec, lock);
  const versionChecked = versionCheckRequired(spec, isProviderOn);
  if (verified !== null) {
    const before = yield* runtimeFingerprint(root);
    if (verificationCovers(verified, key, versionChecked, before)) {
      yield* writeVerificationRecord(recordPath, verified);
      return;
    }
    const saved = yield* readVerificationRecord(recordPath);
    if (verificationCovers(saved, key, versionChecked, before)) return;
    const checked = yield* verifyRuntimeFiles(root, spec, lock, isProviderOn, launchProcess, before);
    if (checked !== null) yield* writeVerificationRecord(recordPath, checked);
    return;
  }
  const [before, saved] = yield* Effect.all([runtimeFingerprint(root), readVerificationRecord(recordPath)], {
    concurrency: "unbounded",
  });
  if (verificationCovers(saved, key, versionChecked, before)) return;
  const checked = yield* verifyRuntimeFiles(root, spec, lock, isProviderOn, launchProcess, before);
  if (checked !== null) yield* writeVerificationRecord(recordPath, checked);
});

const readVerificationRecord = Effect.fn("ProviderRuntime.readVerificationRecord")(function* (recordPath: string) {
  return yield* runtimeIO(() => readFile(recordPath, "utf8")).pipe(
    Effect.flatMap((text) => runtimeSync(() => parseVerificationRecord(text))),
    Effect.catch(() => Effect.succeed(null)),
  );
});

const writeVerificationRecord = Effect.fn("ProviderRuntime.writeVerificationRecord")(function* (
  recordPath: string,
  verification: RuntimeVerification,
) {
  const record = `${JSON.stringify(verification)}\n`;
  const staged = `${recordPath}.${process.pid}-${randomBytes(4).toString("hex")}`;
  yield* runtimeIO(async () => {
    await writeFile(staged, record);
    await rename(staged, recordPath);
  }).pipe(Effect.catch(() => runtimeIO(() => rm(staged, { force: true })).pipe(Effect.ignore)));
});

function verificationRecordPath(root: string): string {
  return join(dirname(root), `.${basename(root)}.verified.json`);
}

function parseVerificationRecord(text: string): RuntimeVerification | null {
  const value = JSON.parse(text);
  if (!isDynamicRecord(value) || !isString(value.key) || !isBoolean(value.versionChecked)) return null;
  const files = value.files;
  if (!Array.isArray(files) || !files.every(isString)) return null;
  return { key: value.key, versionChecked: value.versionChecked, files };
}

const FINGERPRINT_CONCURRENCY = 16;
const FAST_FINGERPRINT_FILE_LIMIT = 16;

const matchesSavedFingerprintEntry = Effect.fn("ProviderRuntime.matchesSavedFingerprintEntry")(function* (
  root: string,
  entry: string,
) {
  const parts = entry.split("\0");
  const rel = parts[0];
  if (!rel) return false;
  const fullPath = join(root, rel);
  const info = yield* runtimeIO(() => lstat(fullPath, { bigint: true })).pipe(Effect.orElseSucceed(() => null));
  if (!info) return false;
  if (parts[1] === "link") {
    if (!info.isSymbolicLink()) return false;
    const target = yield* runtimeIO(() => readlink(fullPath)).pipe(Effect.orElseSucceed(() => null));
    if (target === null) return false;
    return [rel, "link", target, fingerprintChangeTime(info), info.ino, info.dev].join("\0") === entry;
  }
  if (!info.isFile()) return false;
  return [rel, info.size, info.mtimeNs, fingerprintChangeTime(info), info.ino, info.dev].join("\0") === entry;
});

type FingerprintTask =
  | { readonly kind: "dir"; readonly prefix: string }
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "link"; readonly path: string };

async function collectRuntimeFingerprint(root: string): Promise<string[] | null> {
  const lines: string[] = [];
  const queue: FingerprintTask[] = [{ kind: "dir", prefix: "" }];
  let cursor = 0;
  let invalid = false;
  let active = 0;
  let firstError: unknown;
  let hasError = false;
  const waiters: Array<() => void> = [];

  const wake = () => {
    while (waiters.length > 0 && (cursor < queue.length || active === 0 || invalid || hasError)) {
      waiters.pop()?.();
    }
  };

  const worker = async (): Promise<void> => {
    for (;;) {
      if (invalid || hasError) return;
      if (cursor >= queue.length) {
        if (active === 0) return;
        await new Promise<void>((resolveWait) => {
          waiters.push(resolveWait);
        });
        continue;
      }
      const task = queue[cursor++];
      if (!task) continue;
      active += 1;
      try {
        if (task.kind === "dir") {
          const entries = await readdir(join(root, task.prefix), { withFileTypes: true });
          for (const entry of entries) {
            const path = task.prefix ? `${task.prefix}/${entry.name}` : entry.name;
            if (entry.isDirectory()) queue.push({ kind: "dir", prefix: path });
            else if (entry.isFile()) queue.push({ kind: "file", path });
            else if (entry.isSymbolicLink()) queue.push({ kind: "link", path });
            else {
              invalid = true;
              break;
            }
          }
        } else if (task.kind === "file") {
          const info = await lstat(join(root, task.path), { bigint: true });
          lines.push([task.path, info.size, info.mtimeNs, fingerprintChangeTime(info), info.ino, info.dev].join("\0"));
        } else {
          const fullPath = join(root, task.path);
          const [info, target] = await Promise.all([lstat(fullPath, { bigint: true }), readlink(fullPath)]);
          lines.push([task.path, "link", target, fingerprintChangeTime(info), info.ino, info.dev].join("\0"));
        }
      } catch (error) {
        if (!hasError) {
          hasError = true;
          firstError = error;
        }
      } finally {
        active -= 1;
        wake();
      }
    }
  };

  await Promise.all(Array.from({ length: FINGERPRINT_CONCURRENCY }, worker));
  if (hasError) throw firstError;
  if (invalid) return null;
  return lines.sort();
}

const runtimeFingerprint = Effect.fn("ProviderRuntime.runtimeFingerprint")(function* (
  root: string,
): Effect.fn.Return<string[] | null, ProviderRuntimeFailure> {
  return yield* runtimeIO(() => collectRuntimeFingerprint(root));
});

function fingerprintChangeTime(info: BigIntStats): bigint | null {
  return process.platform === "win32" ? null : info.ctimeNs;
}

const renameIfVacant = Effect.fn("ProviderRuntime.renameIfVacant")(function* (
  from: string,
  to: string,
): Effect.fn.Return<boolean, ProviderRuntimeFailure> {
  for (let attempt = 0; ; attempt += 1) {
    const renamed = yield* Effect.result(runtimeIO(() => rename(from, to)));
    if (Result.isSuccess(renamed)) return true;
    const code = errorCode(renamed.failure.cause);
    if (code === "ENOTEMPTY" || code === "EEXIST") return false;
    if (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY") return yield* renamed.failure;
    const wait = HELD_SOURCE_WAITS_MS[attempt];
    if (wait === undefined || (yield* pathExists(to))) return false;
    yield* Effect.sleep(wait);
  }
});
const pathExists = Effect.fn("ProviderRuntime.pathExists")((path: string) =>
  runtimeIO(() => access(path)).pipe(
    Effect.as(true),
    Effect.catch(() => Effect.succeed(false)),
  ),
);

const takeLock = Effect.fn("ProviderRuntime.takeLock")(function* (
  lock: string,
): Effect.fn.Return<string | null, ProviderRuntimeFailure> {
  const claim = `${process.pid}-${randomBytes(4).toString("hex")}`;
  if (yield* holdLock(lock, claim)) return claim;
  const abandoned = yield* abandonedClaim(lock);
  if (abandoned === null) return null;
  const aside = join(dirname(lock), `.replaced-claim-${randomBytes(4).toString("hex")}`);
  if (!(yield* renameIfPresent(lock, aside))) return null;
  const moved = yield* readClaim(aside);
  yield* runtimeIO(() => rm(aside, { recursive: true, force: true }).catch(() => undefined));
  if (moved !== abandoned) return null;
  return (yield* holdLock(lock, claim)) ? claim : null;
});

const abandonedClaim = Effect.fn("ProviderRuntime.abandonedClaim")(function* (
  lock: string,
): Effect.fn.Return<string | null, ProviderRuntimeFailure> {
  const named = yield* readClaim(lock);
  const held = yield* runtimeIO(() =>
    stat(lock)
      .then((value) => value.mtimeMs)
      .catch(() => null),
  );
  if (held === null || held > Date.now() - STALE_STAGING_MS) return null;
  return named;
});

const readClaim = Effect.fn("ProviderRuntime.readClaim")(function* (
  lock: string,
): Effect.fn.Return<string, ProviderRuntimeFailure> {
  const held = yield* runtimeIO(() => readFile(join(lock, "claim"), "utf8").catch(() => null));
  return held?.trim() ?? "";
});

const holdsClaim = Effect.fn("ProviderRuntime.holdsClaim")(function* (
  lock: string,
  claim: string,
): Effect.fn.Return<boolean, ProviderRuntimeFailure> {
  return (yield* readClaim(lock)) === claim;
});

const holdLock = Effect.fn("ProviderRuntime.holdLock")(function* (
  lock: string,
  claim: string,
): Effect.fn.Return<boolean, ProviderRuntimeFailure> {
  const staging = join(dirname(lock), `.replaced-claim-${randomBytes(4).toString("hex")}`);
  yield* runtimeIO(() => mkdir(staging, { recursive: true }));
  yield* runtimeIO(() => writeFile(join(staging, "claim"), `${claim}\n`, { mode: 0o600 }));
  if (yield* renameIfVacant(staging, lock)) return true;
  yield* runtimeIO(() => rm(staging, { recursive: true, force: true }).catch(() => undefined));
  return false;
});

const releaseLock = Effect.fn("ProviderRuntime.releaseLock")(function* (
  lock: string,
  claim: string,
): Effect.fn.Return<void, ProviderRuntimeFailure> {
  if (!(yield* holdsClaim(lock, claim))) return;
  yield* runtimeIO(() => rm(lock, { recursive: true, force: true }).catch(() => undefined));
});

const renameIfPresent = Effect.fn("ProviderRuntime.renameIfPresent")((from: string, to: string) =>
  runtimeIO(() => rename(from, to)).pipe(
    Effect.as(true),
    Effect.catch((error) => (errorCode(error.cause) === "ENOENT" ? Effect.succeed(false) : Effect.fail(error))),
  ),
);

function errorCode(error: unknown): string | null {
  return error instanceof Error && "code" in error && isString(error.code) ? error.code : null;
}

function releaseDownloadResponse(response: Response): Effect.Effect<void> {
  return runtimeIO(async () => {
    await response.body?.cancel();
  }).pipe(Effect.catch(() => Effect.void));
}

const failWhenStalled = <A>(step: Effect.Effect<A, ProviderRuntimeFailure>): Effect.Effect<A, ProviderRuntimeFailure> =>
  step.pipe(
    Effect.interruptible,
    Effect.timeoutOrElse({
      duration: DOWNLOAD_STALL_MS,
      orElse: () =>
        Effect.fail(new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.downloadStalled")) })),
    }),
  );

const streamResponse = Effect.fn("ProviderRuntime.streamResponse")(function* (
  response: Response,
  path: string,
  offset: number,
  signal: AbortSignal,
  onProgress: (received: number) => void,
) {
  const body = response.body;
  if (!body)
    return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.downloadNoData")) });
  yield* Effect.acquireUseRelease(
    Effect.sync(() => {
      const writer = createWriteStream(path, { flags: offset > 0 ? "a" : "w", mode: 0o600 });
      writer.on("error", () => undefined);
      return { writer, reader: body.getReader() };
    }),
    ({ writer, reader }) =>
      Effect.gen(function* () {
        let received = offset;
        while (true) {
          if (signal.aborted) return yield* new ProviderRuntimeFailure({ cause: abortError() });
          const chunk = yield* runtimeIO(() => reader.read()).pipe(
            Effect.mapError(unreachableWhenTransient),
            failWhenStalled,
          );
          if (chunk.done) break;
          yield* Effect.callback<void, ProviderRuntimeFailure>((resume) => {
            writer.write(chunk.value, (error) =>
              resume(error ? Effect.fail(new ProviderRuntimeFailure({ cause: error })) : Effect.void),
            );
          });
          received += chunk.value.byteLength;
          onProgress(received);
        }
        yield* Effect.callback<void, ProviderRuntimeFailure>((resume) => {
          const onError = (cause: Error) => resume(Effect.fail(new ProviderRuntimeFailure({ cause })));
          writer.once("error", onError);
          writer.end(() => resume(Effect.void));
          return Effect.sync(() => {
            writer.off("error", onError);
          });
        });
      }),
    ({ writer, reader }) =>
      Effect.gen(function* () {
        writer.destroy();
        yield* runtimeIO(() => finished(writer)).pipe(Effect.catch(() => Effect.void));
        yield* runtimeIO(() => reader.cancel()).pipe(Effect.catch(() => Effect.void));
        reader.releaseLock();
      }),
  );
});

const readPartialState = Effect.fn("ProviderRuntime.readPartialState")(function* (
  partialPath: string,
  metadataPath: string,
  spec: RuntimeSpec,
): Effect.fn.Return<{ offset: number; metadata: PartialMetadata | null; complete: boolean }, ProviderRuntimeFailure> {
  const restart = { offset: 0, metadata: null, complete: false };
  const content = yield* Effect.result(
    Effect.all([runtimeIO(() => readFile(metadataPath, "utf8")), runtimeIO(() => stat(partialPath))], {
      concurrency: "unbounded",
    }),
  );
  if (Result.isFailure(content)) return restart;
  const [text, partial] = content.success;
  const decoded = yield* Effect.result(runtimeSync(() => JSON.parse(text)));
  if (Result.isFailure(decoded)) return restart;
  const metadata = decoded.success;
  if (
    !isDynamicRecord(metadata) ||
    !isString(metadata.url) ||
    (metadata.etag !== null && !isString(metadata.etag)) ||
    !isNumber(metadata.expectedBytes) ||
    metadata.url !== spec.url ||
    metadata.expectedBytes !== spec.downloadBytes ||
    partial.size <= 0 ||
    partial.size > spec.downloadBytes
  )
    return restart;
  if (partial.size === spec.downloadBytes) return { ...restart, complete: true };
  return {
    offset: partial.size,
    metadata: { url: metadata.url, etag: metadata.etag, expectedBytes: metadata.expectedBytes },
    complete: false,
  };
});

function isValidPartialResponse(
  response: Response,
  offset: number,
  expectedBytes: number,
  previousEtag: string | null,
): boolean {
  if (response.status !== 206) return false;
  const responseEtag = response.headers.get("etag");
  if (previousEtag && responseEtag !== previousEtag) return false;
  const range = response.headers.get("content-range")?.match(/^bytes (\d+)-(\d+)\/(\d+)$/u);
  if (!range) return false;
  const start = Number(range[1]);
  const end = Number(range[2]);
  const total = Number(range[3]);
  return start === offset && end >= start && end < total && total === expectedBytes;
}

const fileSize = Effect.fn("ProviderRuntime.fileSize")((path: string) =>
  runtimeIO(() => stat(path)).pipe(
    Effect.map((value) => value.size),
    Effect.catch(() => Effect.succeed(0)),
  ),
);

function emptyStatus(message: string | null = null): ProviderRuntimeStatus {
  return { phase: "not-downloaded", progress: null, message, version: null };
}

function readyStatus(version: string): ProviderRuntimeStatus {
  return { phase: "ready", progress: 100, message: null, version };
}

function abortError(): Error {
  return new DOMException("The operation was aborted.", "AbortError");
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function logCause(error: unknown, depth = 0): LogValue {
  if (!(error instanceof Error)) return withoutHome(JSON.stringify(toLogValue(error)) ?? "");
  return {
    name: error.name,
    code: errorCode(error),
    message: withoutHome(redactText(error.message)),
    ...(error.cause !== undefined && depth < 3 ? { cause: logCause(error.cause, depth + 1) } : {}),
  };
}

function withoutHome(text: string): string {
  const home = homedir();
  return home.length > 1 ? text.replaceAll(home, "~") : text;
}

function unexplainedFailureText(stage: RuntimeTaskStage): string {
  if (stage === "verify" || stage === "install")
    return sourceText(
      process.platform === "win32" ? "error.provider.runtimeInstallFailed" : "error.provider.runtimeFilesNotInstalled",
    );
  if (stage === "activate") return sourceText("error.provider.runtimeSetupFailed");
  return sourceText("status.provider.downloadFailed");
}

function requestFailure(url: string, error: unknown): ProviderRuntimeFailure {
  if (isAbortError(error)) return new ProviderRuntimeFailure({ cause: error });
  return new ProviderRuntimeFailure({
    cause: new Error(sourceText("error.provider.requestFailed", { url, reason: requestFailureReason(error) }), {
      cause: error,
    }),
  });
}

function isTransientRequestError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "TimeoutError" || TRANSIENT_NETWORK_CODES.has(chromiumNetworkCode(error) ?? "")) return true;
  const cause = error.cause;
  return (
    error.name === "TypeError" &&
    cause instanceof Error &&
    (cause.name === "TimeoutError" || TRANSIENT_NETWORK_CODES.has(errorCode(cause) ?? ""))
  );
}

function chromiumNetworkCode(error: Error): string | null {
  return /^net::(ERR_[A-Z0-9_]+)$/u.exec(error.message)?.[1] ?? null;
}

function smallFileTimeout(): DOMException {
  return new DOMException("The operation was aborted due to timeout", "TimeoutError");
}

function unreachableWhenTransient(failure: ProviderRuntimeFailure): ProviderRuntimeFailure {
  return isTransientRequestError(failure.cause) ? unreachableFailure(failure) : failure;
}

function unreachableFailure(failure: ProviderRuntimeFailure): ProviderRuntimeFailure {
  return new ProviderRuntimeFailure({
    cause: new Error(sourceText("error.provider.downloadUnreachable"), { cause: failure.cause }),
  });
}

function requestFailureReason(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const detail = error.cause;
  if (detail instanceof Error) return detail.message || errorCode(detail) || error.message;
  return error.message;
}

function installedSpec(pinned: RuntimeSpec, version: string, lock: AgentRuntimeLock): RuntimeSpec {
  if (version === pinned.version) return pinned;
  const legacyKimi = pinned.runtime === "kimi" && version === lock.kimi.legacy.version;
  return {
    ...pinned,
    version,
    packageVersion: version,
    source: legacyKimi ? "lock" : "latest",
    url: "",
    archiveDigest: null,
  };
}

interface InstallRecord {
  layoutVersion: 1;
  runtime: ManagedRuntimeId;
  version: string;
  target: RuntimeTarget;
  files: Record<string, string>;
}

const writeInstallRecord = Effect.fn("ProviderRuntime.writeInstallRecord")(function* (
  root: string,
  spec: RuntimeSpec,
): Effect.fn.Return<void, ProviderRuntimeFailure> {
  const files: Record<string, string> = {};
  for (const file of yield* installedFiles(root))
    files[file.path] =
      file.link === null
        ? yield* sha256File(join(root, file.path)).pipe(
            Effect.mapError(({ cause }) => new ProviderRuntimeFailure({ cause })),
          )
        : `${INSTALL_RECORD_LINK}${file.link}`;
  const record: InstallRecord = {
    layoutVersion: 1,
    runtime: spec.runtime,
    version: spec.version,
    target: spec.target,
    files,
  };
  yield* runtimeIO(() => writeFile(join(root, INSTALL_RECORD), `${JSON.stringify(record)}\n`));
});

const verifyInstallRecord = Effect.fn("ProviderRuntime.verifyInstallRecord")(function* (
  root: string,
  spec: RuntimeSpec,
): Effect.fn.Return<void, ProviderRuntimeFailure> {
  const text = yield* runtimeIO(() => readFile(join(root, INSTALL_RECORD), "utf8"));
  const record = yield* runtimeSync(() => JSON.parse(text));
  if (
    !isDynamicRecord(record) ||
    record.layoutVersion !== 1 ||
    record.runtime !== spec.runtime ||
    record.version !== spec.version ||
    record.target !== spec.target ||
    !isDynamicRecord(record.files)
  ) {
    return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.installRecordMismatch")) });
  }
  const files = yield* installedFiles(root);
  if (files.length !== Object.keys(record.files).length)
    return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.runtimeChecksum")) });
  for (const file of files) {
    const expected = record.files[file.path];
    if (
      !isString(expected) ||
      (file.link === null
        ? yield* sha256File(join(root, file.path)).pipe(
            Effect.mapError(({ cause }) => new ProviderRuntimeFailure({ cause })),
          )
        : `${INSTALL_RECORD_LINK}${file.link}`) !== expected
    ) {
      return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.runtimeChecksum")) });
    }
  }
});

const INSTALL_RECORD_LINK = "link:";

const installedFiles = Effect.fn("ProviderRuntime.installedFiles")(function* (
  root: string,
  prefix = "",
): Effect.fn.Return<{ path: string; link: string | null }[], ProviderRuntimeFailure> {
  const files: { path: string; link: string | null }[] = [];
  for (const entry of yield* runtimeIO(() => readdir(join(root, prefix), { withFileTypes: true }))) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(yield* installedFiles(root, path)));
    else if (entry.isSymbolicLink()) {
      const link = yield* runtimeIO(() => readlink(join(root, path)));
      if (!isSafeLinkTarget(link))
        return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.runtimeSpecialFile")) });
      files.push({ path, link });
    } else if (!entry.isFile())
      return yield* new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.runtimeSpecialFile")) });
    else if (path !== INSTALL_RECORD) files.push({ path, link: null });
  }
  return files;
});

const restoreMissingFiles = Effect.fn("ProviderRuntime.restoreMissingFiles")(
  function* (staging: string, destination: string) {
    if (!(yield* pathExists(destination))) return false;
    let restored = false;
    for (const file of yield* installedFiles(staging)) {
      const target = join(destination, file.path);
      if (file.link !== null || (yield* pathExists(target))) continue;
      yield* runtimeIO(async () => {
        await mkdir(dirname(target), { recursive: true });
        const partial = `${target}.restoring-${process.pid}-${randomBytes(4).toString("hex")}`;
        try {
          await copyFile(join(staging, file.path), partial);
          await rename(partial, target);
        } finally {
          await rm(partial, { force: true });
        }
      });
      restored = true;
    }
    return restored;
  },
  Effect.catch(() => Effect.succeed(false)),
);

const digestMatches = Effect.fn("ProviderRuntime.digestMatches")(function* (path: string, digest: ArchiveDigest) {
  const hash = createHash(digest.algorithm);
  yield* Effect.acquireUseRelease(
    Effect.sync(() => createReadStream(path)),
    (stream) =>
      Stream.fromAsyncIterable(stream, (cause) => new ProviderRuntimeFailure({ cause })).pipe(
        Stream.runForEach((chunk) =>
          Effect.sync(() => {
            hash.update(chunk);
          }),
        ),
      ),
    (stream) =>
      Effect.sync(() => {
        stream.destroy();
      }),
  );
  return hash.digest("hex") === digest.hex;
});

const measurePaths = Effect.fn("ProviderRuntime.measurePaths")(function* (paths: readonly string[]) {
  const sizes = yield* Effect.forEach(
    paths,
    (path) =>
      measureTree(path).pipe(
        Effect.map((size) => size.bytes),
        Effect.catch(() => Effect.succeed(0)),
      ),
    { concurrency: 4 },
  );
  return sizes.reduce((total, bytes) => total + bytes, 0);
});

const removeStaleRuntimeDirectory = Effect.fn("ProviderRuntime.removeStaleDirectory")(function* (
  path: string,
  stale: number,
) {
  const modified = yield* runtimeIO(() => stat(path)).pipe(
    Effect.map((value) => value.mtimeMs),
    Effect.catch(() => Effect.succeed(Number.POSITIVE_INFINITY)),
  );
  if (modified > stale) return;
  yield* runtimeIO(() => rm(path, { recursive: true, force: true })).pipe(Effect.catch(() => Effect.void));
});
