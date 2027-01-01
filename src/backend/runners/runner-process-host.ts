import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Writable } from "node:stream";
import { type DynamicRecord, isDynamicRecord, isOneOf } from "@openbot/contracts/runtime-values";
import {
  RUNNER_LIMITS,
  RUNNER_PLATFORMS,
  RUNNER_PROVIDERS,
  type RunnerClaimAnswer,
  type RunnerClaimRequest,
  type RunnerExit,
  type RunnerForgetSessionsRequest,
  type RunnerOpenAnswer,
  type RunnerOpenRequest,
  type RunnerPlatform,
  type RunnerProvider,
  type RunnerProviderId,
  type RunnerReadAnswer,
  type RunnerReadRequest,
  type RunnerRun,
  type RunnerStartRequest,
  type RunnerStopRequest,
  type RunnerWaitsRequest,
  type RunnerWriteRequest,
} from "@openbot/contracts/team-protocol/runner-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Semaphore } from "effect";
import { deleteSessionHistoryFiles } from "../agent/provider-session-history";
import { codexEnvironment } from "../app-server-client";
import { type AgentCliInfo, claudeCommandEnvironment, cliPathEnvironment, cliSpawnTarget } from "../cli";
import { codexVariableOverrides } from "../codex-provider-variables";
import { withLocalAddressesDirect } from "../codex-proxy-bypass";
import { sessionWaitTargets } from "../codex-session-waits";
import { LineSplitter } from "../jsonl";
import { codexHomeDirectory } from "../process-confinement";
import { limitProcessOutputDrain } from "../process-launch";
import { endProcessGroupOnExit, PROVIDER_PROCESS_GROUP, withParentDeathSignal } from "../provider-process-group";
import { endProcessTree } from "../windows-process-tree";
import { clearOldRecovery } from "./folder-sync";
import { ProcessJournal } from "./process-journal";
import { runnerVariables } from "./runner-environment";
import {
  RunnerFailure,
  RunnerOff,
  RunnerProcessGone,
  runnerFailed,
  runnerIO,
  runnerRefused,
  runnerSync,
} from "./runner-failure";
import { SyncFolder } from "./sync-folder";

const logger = createOpenBotLogger("runner-host");

export const LAUNCH_FILE_ARGUMENT = "openbot-runner-file:";
const SETTINGS_ARGUMENT = "--settings";
const LAUNCH_FOLDER = ".launch";
const OWNER_FILE = "owner";
const UNSEEN_OUTPUT_BYTES = 512 * 1024 * 1024;
const UNREAD_IDLE_MS = 10 * 60_000;
const UNREAD_RUN_MS = 24 * 60 * 60_000;
const ENDED_PROCESS_MS = 2 * 60_000;
const UNREAD_CHECK_MS = 30_000;
const STOPPED_EARLY_LIMIT = 100;

const wholeLines = () =>
  new LineSplitter(() => new Error("A line of the agent process is too long."), { keepsNewline: true });

interface RunnerProcess {
  readonly homeId: string;
  readonly provider: RunnerProviderId;
  readonly executable: string;
  readonly key: string | null;
  readonly child: ChildProcess;
  readonly files: string;
  readonly codexHome: string;
  readonly journal: ProcessJournal;
  homeRun: string;
  input: LineSplitter;
  lastWrite: number;
  exit: RunnerExit | null;
  unrecorded: boolean;
  endKnown: boolean;
  readAt: number;
  readonly waiters: Set<() => void>;
}

export interface RunnerHostOptions {
  readonly root: string;
  readonly enabled: (homeId: string) => boolean;
  readonly cli: (provider: RunnerProviderId) => Effect.Effect<AgentCliInfo | null>;
  readonly environment?: (provider: RunnerProviderId) => Readonly<Record<string, string>>;
  readonly claudeSignIn?: (environment: Readonly<Record<string, string>>) => Effect.Effect<DynamicRecord>;
}

export function runnerPlatform(): RunnerPlatform {
  return isOneOf(RUNNER_PLATFORMS, process.platform) ? process.platform : "linux";
}

export class RunnerHost {
  readonly #options: RunnerHostOptions;
  readonly #processes = new Map<string, RunnerProcess>();
  readonly #folders = new Map<string, SyncFolder>();
  readonly #homeRuns = new Map<string, string>();
  readonly #starts = Semaphore.makeUnsafe(1);
  readonly #stoppedEarly = new Set<string>();
  #disposed = false;
  readonly #unreadCheck: ReturnType<typeof setInterval>;
  readonly #oldRunsCleared: Promise<void>;

  constructor(options: RunnerHostOptions) {
    this.#options = options;
    this.#oldRunsCleared = clearEndedRuns(options.root).catch((error: unknown) => {
      logger.warn("The runner could not delete the files of old agent processes.", { error: toLogValue(error) });
    });
    this.#unreadCheck = setInterval(() => this.#endUnread(Date.now()), UNREAD_CHECK_MS);
    this.#unreadCheck.unref();
  }

  runningExecutables(): string[] {
    return [...this.#processes.values()].flatMap((entry) => (entry.exit === null ? [entry.executable] : []));
  }

  get busy(): boolean {
    return [...this.#processes.values()].some((entry) => entry.exit === null && entry.journal.turnOpen);
  }

  readonly open = Effect.fn("RunnerHost.open")(function* (this: RunnerHost, { homeId, homeRun }: RunnerOpenRequest) {
    if (this.#homeRuns.get(homeId) !== homeRun) {
      this.#homeRuns.set(homeId, homeRun);
      yield* this.#starts.withPermit(this.#clearOlderRuns(homeId, homeRun));
    }
    const enabled = this.#options.enabled(homeId);
    const root = this.#root(homeId);
    const providers: RunnerProvider[] = [];
    if (enabled) {
      yield* runnerIO(async () => {
        await mkdir(join(root, "Agents"), { recursive: true, mode: 0o700 });
        await mkdir(join(root, "Shared"), { recursive: true, mode: 0o700 });
      });
      yield* clearOldRecovery(this.#recovery(homeId), Date.now());
      for (const id of RUNNER_PROVIDERS) {
        const cli = yield* this.#options.cli(id);
        if (cli) providers.push({ id, version: cli.version });
      }
    }
    return {
      enabled,
      platform: runnerPlatform(),
      root,
      providers,
      runs: this.#runsFor(homeId, homeRun),
    } satisfies RunnerOpenAnswer;
  }).bind(this);

  readonly #clearOlderRuns = Effect.fn("RunnerHost.clearOlderRuns")(function* (
    this: RunnerHost,
    homeId: string,
    homeRun: string,
  ) {
    yield* this.#endProcesses((entry) => entry.homeId === homeId && entry.homeRun !== homeRun && !keptForHome(entry));
  });

  start(request: RunnerStartRequest): Effect.Effect<{ pid: number }, RunnerFailure> {
    return this.#starts.withPermit(this.#start(request));
  }

  readonly #start = Effect.fn("RunnerHost.start")(function* (this: RunnerHost, request: RunnerStartRequest) {
    yield* this.#requireEnabled(request.homeId);
    yield* Effect.promise(() => this.#oldRunsCleared);
    if (this.#stoppedEarly.delete(request.processId)) return yield* gone();
    const known = this.#processes.get(request.processId);
    if (known) {
      if (known.homeId !== request.homeId || known.child.pid === undefined) return yield* gone();
      return { pid: known.child.pid };
    }
    const cli = yield* this.#options.cli(request.provider);
    if (!cli) return yield* runnerRefused(sourceText("error.runner.providerMissing"));
    const root = this.#root(request.homeId);
    const cwd = request.cwd === null ? root : join(root, ...request.cwd.split("/"));
    const files = join(root, LAUNCH_FOLDER, request.processId);
    yield* runnerIO(() => mkdir(cwd, { recursive: true, mode: 0o700 }));
    return yield* this.#startIn(request, cli, cwd, files).pipe(
      Effect.onError(() => runnerIO(() => rm(files, { recursive: true, force: true })).pipe(Effect.ignore)),
    );
  }, Effect.uninterruptible);

  readonly #startIn = Effect.fn("RunnerHost.startIn")(function* (
    this: RunnerHost,
    request: RunnerStartRequest,
    cli: AgentCliInfo,
    cwd: string,
    files: string,
  ) {
    yield* runnerIO(() => mkdir(files, { recursive: true, mode: 0o700 }));
    yield* runnerIO(() => writeFile(join(files, OWNER_FILE), String(process.pid), { mode: 0o600 }));
    const environment = this.#options.environment?.(request.provider) ?? {};
    for (const file of request.files)
      yield* runnerIO(() => writeFile(join(files, `${file.token}.json`), file.text, { mode: 0o600 }));
    const args = request.args.map((argument) =>
      argument.startsWith(LAUNCH_FILE_ARGUMENT)
        ? join(files, `${argument.slice(LAUNCH_FILE_ARGUMENT.length)}.json`)
        : argument,
    );
    if (request.provider === "claude") yield* this.#addClaudeSignIn(args, files, environment);
    else
      args.splice(
        args.indexOf("app-server") + 1,
        0,
        ...codexVariableOverrides(environment).flatMap((override) => ["-c", override]),
      );
    yield* this.#requireEnabled(request.homeId);
    const journal = yield* runnerSync(() => new ProcessJournal(join(files, "journal"), request.provider));
    const env = processEnvironment(request.provider, cli, { ...runnerVariables(request.env), ...environment });
    const child = yield* runnerSync(() => startProcess(cli, args, cwd, env));
    const entry: RunnerProcess = {
      homeId: request.homeId,
      child,
      files,
      codexHome: codexHomeDirectory(env, env.HOME),
      provider: request.provider,
      executable: cli.executable,
      key: request.key,
      homeRun: request.homeRun,
      journal,
      input: wholeLines(),
      lastWrite: 0,
      exit: null,
      unrecorded: false,
      endKnown: false,
      readAt: Date.now(),
      waiters: new Set(),
    };
    const pid = yield* Effect.callback<number, RunnerFailure>((resume) => {
      child.once("spawn", () => resume(Effect.succeed(child.pid ?? 0)));
      child.once("error", (cause) => resume(Effect.fail(new RunnerFailure({ cause }))));
      this.#follow(request.processId, entry);
    });
    this.#processes.set(request.processId, entry);
    logger.info("Started a provider process for a home computer.", { provider: request.provider, pid });
    return { pid };
  });

  readonly #addClaudeSignIn = Effect.fn("RunnerHost.addClaudeSignIn")(function* (
    this: RunnerHost,
    args: string[],
    files: string,
    environment: Readonly<Record<string, string>>,
  ) {
    const signIn = this.#options.claudeSignIn ? yield* this.#options.claudeSignIn(environment) : {};
    const argument = args.indexOf(SETTINGS_ARGUMENT) + 1;
    const given = args[argument];
    if (Object.keys(signIn).length === 0 || argument === 0 || given === undefined) return;
    const text = given.startsWith("{") ? given : yield* runnerIO(() => readFile(given, "utf8"));
    const path = join(files, "claude-settings.json");
    const settings = yield* runnerSync(() => withSignIn(text, signIn));
    yield* runnerIO(() => writeFile(path, settings, { mode: 0o600 }));
    args[argument] = path;
  });

  readonly claim = Effect.fn("RunnerHost.claim")(function* (this: RunnerHost, request: RunnerClaimRequest) {
    const entry = yield* this.#process(request);
    entry.homeRun = request.homeRun;
    entry.readAt = Date.now();
    entry.input = wholeLines();
    const { sent, seen, last } = entry.journal;
    return { lastWrite: entry.lastWrite, seen: Math.max(sent, seen), last } satisfies RunnerClaimAnswer;
  }).bind(this);

  readonly read = Effect.fn("RunnerHost.read")(function* (this: RunnerHost, request: RunnerReadRequest) {
    const entry = yield* this.#process(request);
    entry.readAt = Date.now();
    let page = entry.journal.read(request.after, request.journal);
    if (entry.journal.unseenBytes < UNSEEN_OUTPUT_BYTES) {
      entry.child.stdout?.resume();
      entry.child.stderr?.resume();
    }
    if (page.output.length === 0 && entry.exit === null && request.waitMs > 0) {
      yield* waitForOutput(entry, request.waitMs);
      page = entry.journal.read(request.after, request.journal);
    }
    entry.readAt = Date.now();
    const exit = page.more ? null : entry.exit;
    if (exit) entry.endKnown = true;
    return { output: page.output, exit } satisfies RunnerReadAnswer;
  }).bind(this);

  readonly write = Effect.fn("RunnerHost.write")(function* (this: RunnerHost, request: RunnerWriteRequest) {
    const entry = yield* this.#process(request);
    if (request.seq <= entry.lastWrite) return;
    if (request.seq !== entry.lastWrite + 1) return yield* runnerRefused("A part of the input is missing.");
    entry.lastWrite = request.seq;
    const { stdin } = entry.child;
    if (!stdin || stdin.destroyed || entry.exit) return;
    const lines: Buffer[] = [];
    const split = () => {
      lines.push(...entry.input.push(Buffer.from(request.data, "base64")));
      if (request.end) lines.push(entry.input.rest());
    };
    if (!this.#record(entry, split)) return yield* runnerRefused(sourceText("error.runner.processGone"));
    let flowing = true;
    for (const line of lines) {
      if (line.length === 0) continue;
      if (!this.#record(entry, () => entry.journal.input(line)))
        return yield* runnerRefused(sourceText("error.runner.processGone"));
      flowing = stdin.write(line);
    }
    if (request.end) stdin.end();
    else if (!flowing) yield* waitForDrain(stdin);
  }).bind(this);

  readonly waits = Effect.fn("RunnerHost.waits")(function* (this: RunnerHost, request: RunnerWaitsRequest) {
    const { codexHome } = yield* this.#process(request);
    const candidates = new Map(request.candidates.map(({ itemId, processId }) => [itemId, processId]));
    const { path, threadId, turnId, terminals, reason } = request;
    return yield* sessionWaitTargets(codexHome, path, threadId, turnId, terminals, candidates, reason);
  }).bind(this);

  readonly forgetSessions = Effect.fn("RunnerHost.forgetSessions")(function* (
    this: RunnerHost,
    { homeId, sessionIds }: RunnerForgetSessionsRequest,
  ) {
    yield* this.#requireEnabled(homeId);
    const keys = new Set(sessionIds.map((id) => `claude:${id}`));
    yield* this.#endProcesses((entry) => entry.homeId === homeId && entry.key !== null && keys.has(entry.key));
    const environments = [{ ...process.env, ...this.#options.environment?.("claude") }];
    const outcomes = yield* deleteSessionHistoryFiles(
      sessionIds.map((externalSessionId) => ({ provider: "claude", externalSessionId, environments })),
    );
    if (!outcomes.every(({ deleted }) => deleted))
      return yield* runnerFailed("The runner could not delete the history of a Claude session.");
  }).bind(this);

  readonly stop = Effect.fn("RunnerHost.stop")(function* (this: RunnerHost, request: RunnerStopRequest) {
    if (!this.#processes.has(request.processId)) yield* this.#starts.withPermit(Effect.void);
    if (!this.#processes.has(request.processId)) this.#rememberStop(request.processId);
    const entry = yield* this.#process(request);
    if (request.signal === "SIGINT") {
      yield* runnerSync(() => entry.child.kill("SIGINT"));
      return;
    }
    entry.endKnown = true;
    yield* endProcessTree(entry.child).pipe(Effect.mapError((cause) => new RunnerFailure({ cause })));
  }).bind(this);

  folder(homeId: string): Effect.Effect<SyncFolder, RunnerFailure> {
    return this.#requireEnabled(homeId).pipe(
      Effect.map(() => {
        const known = this.#folders.get(homeId);
        if (known) return known;
        const folder = new SyncFolder({ root: this.#root(homeId), recovery: this.#recovery(homeId) });
        this.#folders.set(homeId, folder);
        return folder;
      }),
    );
  }

  endHome(homeId: string): Effect.Effect<void> {
    return this.#starts.withPermit(this.#endProcesses((entry) => entry.homeId === homeId));
  }

  #endProcesses(ends: (entry: RunnerProcess) => boolean): Effect.Effect<void> {
    return Effect.forEach(
      [...this.#processes.values()].filter(ends),
      ({ child }) => endProcessTree(child).pipe(Effect.ignore),
      { concurrency: "unbounded", discard: true },
    );
  }

  readonly dispose = Effect.fn("RunnerHost.dispose")(function* (this: RunnerHost) {
    clearInterval(this.#unreadCheck);
    this.#disposed = true;
    yield* this.#endProcesses(() => true);
    for (const entry of this.#processes.values()) {
      entry.journal.close();
      yield* runnerIO(() => rm(entry.files, { recursive: true, force: true })).pipe(Effect.ignore);
    }
  }).bind(this);

  #root(homeId: string): string {
    return join(this.#options.root, homeId);
  }

  #recovery(homeId: string): string {
    return join(this.#options.root, ".recovery", homeId);
  }

  #requireEnabled(homeId: string): Effect.Effect<void, RunnerFailure> {
    return this.#options.enabled(homeId) && !this.#disposed
      ? Effect.void
      : Effect.fail(new RunnerFailure({ cause: new RunnerOff(sourceText("error.runner.off")) }));
  }

  #rememberStop(processId: string): void {
    this.#stoppedEarly.add(processId);
    const [oldest] = this.#stoppedEarly;
    if (this.#stoppedEarly.size > STOPPED_EARLY_LIMIT && oldest !== undefined) this.#stoppedEarly.delete(oldest);
  }

  #process(request: { homeId: string; processId: string }): Effect.Effect<RunnerProcess, RunnerFailure> {
    const entry = this.#processes.get(request.processId);
    return entry?.homeId === request.homeId ? Effect.succeed(entry) : gone();
  }

  #runsFor(homeId: string, homeRun: string): RunnerRun[] {
    return [...this.#processes]
      .flatMap(([processId, { key, provider, journal, ...entry }]) =>
        entry.homeId === homeId && entry.homeRun !== homeRun && entry.exit === null && key !== null
          ? [{ processId, provider, key, messages: journal.messages() }]
          : [],
      )
      .slice(0, RUNNER_LIMITS.runs);
  }

  #follow(processId: string, entry: RunnerProcess): void {
    const { child, journal } = entry;
    const splitters = { stdout: wholeLines(), stderr: wholeLines() };
    const hold = (stream: "stdout" | "stderr") => (chunk: Buffer) => {
      let lines = 0;
      this.#record(entry, () => {
        for (const line of splitters[stream].push(chunk)) {
          journal.output(stream, line);
          lines += 1;
        }
      });
      if (journal.unseenBytes >= UNSEEN_OUTPUT_BYTES) {
        child.stdout?.pause();
        child.stderr?.pause();
      }
      if (lines > 0) wake(entry);
    };
    child.stdout?.on("data", hold("stdout"));
    child.stderr?.on("data", hold("stderr"));
    child.stdin?.on("error", () => undefined);
    child.stdout?.on("error", () => undefined);
    child.stderr?.on("error", () => undefined);
    child.on("error", () => undefined);
    child.once("close", (code, signal) => {
      this.#record(entry, () => {
        journal.output("stdout", splitters.stdout.rest());
        journal.output("stderr", splitters.stderr.rest());
      });
      entry.exit = { code, signal };
      wake(entry);
      this.#forgetLater(processId, entry);
    });
  }

  #record(entry: RunnerProcess, write: () => void): boolean {
    if (entry.unrecorded) return false;
    try {
      write();
      return true;
    } catch (error) {
      entry.unrecorded = true;
      logger.warn("The runner could not save the output of a provider process and ended it.", {
        error: toLogValue(error),
      });
      Effect.runFork(endProcessTree(entry.child).pipe(Effect.ignore));
      return false;
    }
  }

  #forgetLater(processId: string, entry: RunnerProcess): void {
    const timer = setInterval(() => {
      const keptMs = entry.journal.unseenTurn && !entry.endKnown ? UNREAD_RUN_MS : ENDED_PROCESS_MS;
      if (Date.now() - entry.readAt >= keptMs) this.#forget(processId, entry, timer);
    }, UNREAD_CHECK_MS);
    timer.unref();
  }

  #forget(processId: string, entry: RunnerProcess, timer: ReturnType<typeof setInterval>): void {
    clearInterval(timer);
    entry.journal.close();
    this.#processes.delete(processId);
    Effect.runFork(runnerIO(() => rm(entry.files, { recursive: true, force: true })).pipe(Effect.ignore));
  }

  #endUnread(now: number): void {
    for (const entry of this.#processes.values()) {
      if (entry.exit !== null) continue;
      if (now - entry.readAt < (entry.journal.unseenTurn ? UNREAD_RUN_MS : UNREAD_IDLE_MS)) continue;
      logger.warn("Ended a provider process that its home computer no longer reads.");
      Effect.runFork(endProcessTree(entry.child).pipe(Effect.ignore));
    }
  }
}

async function namesIn(folder: string): Promise<string[]> {
  return readdir(folder).catch(() => []);
}

async function clearEndedRuns(root: string): Promise<void> {
  for (const homeId of await namesIn(root)) {
    const folder = join(root, homeId, LAUNCH_FOLDER);
    for (const name of await namesIn(folder)) {
      const owner = Number(await readFile(join(folder, name, OWNER_FILE), "utf8").catch(() => ""));
      if (owner === process.pid || !isAlive(owner)) await rm(join(folder, name), { recursive: true, force: true });
    }
  }
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

function recordOf(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : {};
}

function withSignIn(text: string, signIn: DynamicRecord): string {
  const settings = recordOf(JSON.parse(text));
  const env = { ...recordOf(signIn.env), ...recordOf(settings.env) };
  return JSON.stringify({ ...signIn, ...settings, ...(Object.keys(env).length > 0 ? { env } : {}) });
}

function keptForHome(entry: RunnerProcess): boolean {
  return entry.key !== null && entry.journal.messages().length > 0;
}

function gone(): Effect.Effect<never, RunnerFailure> {
  return Effect.fail(new RunnerFailure({ cause: new RunnerProcessGone(sourceText("error.runner.processGone")) }));
}

function wake(entry: RunnerProcess): void {
  for (const waiter of [...entry.waiters]) waiter();
}

function waitForDrain(stdin: Writable): Effect.Effect<void> {
  return Effect.callback<void>((resume) => {
    const done = () => {
      stdin.off("drain", done);
      stdin.off("close", done);
      resume(Effect.void);
    };
    stdin.on("drain", done);
    stdin.on("close", done);
    return Effect.sync(done);
  });
}

function waitForOutput(entry: RunnerProcess, waitMs: number): Effect.Effect<void> {
  return Effect.callback<void>((resume) => {
    const done = () => {
      clearTimeout(timer);
      entry.waiters.delete(done);
      resume(Effect.void);
    };
    const timer = setTimeout(done, waitMs);
    entry.waiters.add(done);
    return Effect.sync(done);
  });
}

function processEnvironment(
  provider: RunnerProviderId,
  cli: AgentCliInfo,
  own: Readonly<Record<string, string>>,
): NodeJS.ProcessEnv & { HOME: string } {
  const added = { ...cliPathEnvironment(cli), ...own };
  const env =
    provider === "codex" ? codexEnvironment(added) : { ...process.env, ...added, ...claudeCommandEnvironment(cli) };
  if (provider === "codex") withLocalAddressesDirect(env, cli.windowsProxyExceptions);
  return Object.assign(env, { HOME: env.HOME ?? homedir() });
}

function startProcess(cli: AgentCliInfo, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv): ChildProcess {
  const target = cliSpawnTarget(cli.executable, args);
  const launch = withParentDeathSignal(target.command, target.args, { cwd, env });
  const child = spawn(launch.command, launch.args, {
    cwd,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    windowsVerbatimArguments: target.windowsVerbatimArguments,
    detached: PROVIDER_PROCESS_GROUP,
  });
  endProcessGroupOnExit(child);
  limitProcessOutputDrain(child);
  return child;
}
