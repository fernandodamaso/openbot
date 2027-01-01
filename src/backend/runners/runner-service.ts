import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { isAbsolute, join, posix, relative, sep } from "node:path";
import {
  type AgentProviderId,
  type AgentSummary,
  agentProviderName,
  HOME_COMPUTER,
  type RunnerConnection,
  type RunnerLook,
} from "@openbot/contracts/ipc";
import { isOneOf } from "@openbot/contracts/runtime-values";
import {
  decodeRunnerOpenAnswer,
  RUNNER_LIMITS,
  RUNNER_PROVIDERS,
  RUNNER_ROUTES,
  type RunnerFileEntry,
  type RunnerOpenAnswer,
  type RunnerProviderId,
  type RunnerRun,
} from "@openbot/contracts/team-protocol/runner-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Deferred, Effect, Option, Result } from "effect";
import type { AgentCliInfo } from "../cli";
import { isPathInside } from "../path-containment";
import type { ProcessLaunch, ProcessLaunchOptions } from "../process-launch";
import { clearOldRecovery, copyFileBetween, FolderSync, type SyncProgress, type SyncResult } from "./folder-sync";
import { runKeyOf, turnStart } from "./run-protocol";
import { isFinal, type RunnerFailure, RunnerRefused, runnerFailed, runnerIO, toRunnerFailure } from "./runner-failure";
import {
  RemoteFolder,
  type RunnerLink,
  type RunnerRequests,
  runnerProcessLaunch,
  stopRun,
  untilLinkReturns,
} from "./runner-link";
import { RunnerPaths, slashRoot } from "./runner-paths";
import { runnerPlatform } from "./runner-process-host";
import type { RunnerStore } from "./runner-store";
import { SyncFolder } from "./sync-folder";
import { COPIED_FILE_BYTES, MARKER_SUFFIX } from "./sync-plan";
import { type IdleRepositories, noRepositories, OpenTurns, TurnFiles } from "./turn-files";

const logger = createOpenBotLogger("runner-service");

const OPEN_KEPT_MS = 60_000;
const CLOSED_KEPT_MS = 5_000;
const SHOWN_SYNC_FILES = 20;
const TRANSFER_TRIES = 2;
const FETCH_ANSWER_MS = 45_000;
const SHARED_FOLDER = "Shared";
const TRANSFER_FILE = /Shared[\\/]+Transfers[\\/]+(generated[\\/]+)?([^"\\/\s]+)/gu;
const GENERATED_FILES = "generated";
const FETCHED_FILES = `${SHARED_FOLDER}/Transfers/agent-files`;

export interface RunnerComputer {
  readonly id: string;
  readonly name: string;
  readonly connection: RunnerConnection | null;
  readonly online: boolean;
  readonly supported: boolean;
}

export interface RunnerComputers {
  list(): readonly RunnerComputer[];
  request<Answer>(
    runnerId: string,
    path: string,
    body: unknown,
    decode: (value: unknown) => Answer,
    timeoutMs?: number,
  ): Effect.Effect<Answer, RunnerFailure>;
  onChanged?(listener: () => void): () => void;
  ready?(): boolean;
}

export type RunOutlook = "none" | "waits" | "continues" | "ended";

interface WaitingRun extends RunnerRun {
  readonly runnerId: string;
}

interface OpenRunner {
  readonly computer: RunnerComputer;
  readonly answer: RunnerOpenAnswer;
  readonly paths: RunnerPaths;
  readonly requests: RunnerRequests;
  readonly folder: RemoteFolder;
  readonly openedAt: number;
}

export interface RunnerLaunch {
  readonly cli: AgentCliInfo;
  readonly launchProcess: ProcessLaunch;
  readonly configDirectory: string;
}

interface RunnerState extends RunnerComputer {
  readonly added: boolean;
  readonly enabled: boolean;
  readonly providers: readonly RunnerProviderId[];
}

interface Fetch {
  readonly end: Deferred.Deferred<void, RunnerFailure>;
  readonly total: number;
  done: number;
}

export interface FetchedFiles {
  readonly path: string;
  readonly files: number;
  readonly copy: boolean;
  readonly arriving: { readonly done: number; readonly total: number } | null;
}

interface RunnerServiceOptions {
  readonly store: RunnerStore;
  readonly computers: RunnerComputers;
  readonly openbotRoot: string;
  readonly userDataPath: string;
  readonly excludedFolders: () => readonly string[];
  readonly homeName: () => string;
}

function runsOnRunners(provider: AgentProviderId): provider is RunnerProviderId {
  return isOneOf(RUNNER_PROVIDERS, provider);
}

export class RunnerService {
  readonly store: RunnerStore;
  readonly #computers: RunnerComputers;
  readonly #originals: RunnerComputers["list"];
  readonly #openbotRoot: string;
  readonly #userDataPath: string;
  readonly #homeName: () => string;
  readonly #home: SyncFolder;
  readonly #sync: FolderSync;
  readonly #homeRun = randomUUID();
  readonly #open = new Map<string, OpenRunner>();
  readonly #syncing = new Map<string, SyncProgress>();
  readonly #syncProblems = new Map<string, string>();
  readonly #fetches = new Map<string, Fetch>();
  readonly #lostTransfers = new Map<string, string>();
  readonly #unfinishedSyncs = new Set<string>();
  readonly #incompleteRepositories = new Map<string, number>();
  readonly #listeners = new Set<() => void>();
  readonly #waitingRuns = new Map<string, WaitingRun>();
  readonly #claiming = new Set<string>();
  readonly #claimedRuns = new Map<string, WaitingRun>();
  #awaitsDecision: (message: string) => boolean = () => false;
  readonly #continued = new Map<string, ReadonlySet<string>>();
  readonly #continuedSessions = new Map<string, readonly string[]>();
  readonly #lostLinks = new Map<string, number>();
  readonly #openTurns = new Map<string, OpenTurns>();
  readonly #recoveries = new Map<string, Deferred.Deferred<void>>();
  readonly #ownRuns = new Set<string>();
  readonly #left = new Set<string>();
  #toCheck: Set<string> | null = null;
  #anyRecovery = Deferred.makeUnsafe<void>();
  readonly #online = new Set<string>();
  #detached = false;

  constructor(options: RunnerServiceOptions) {
    this.store = options.store;
    this.#originals = () => options.computers.list();
    this.#computers = {
      ...options.computers,
      list: () =>
        this.#originals().map((computer) => ({
          ...computer,
          name: this.store.look(computer.id).name ?? computer.name,
        })),
    };
    this.#openbotRoot = options.openbotRoot;
    this.#userDataPath = options.userDataPath;
    this.#homeName = options.homeName;
    this.#home = new SyncFolder({
      root: options.openbotRoot,
      recovery: this.#recovery,
      leftOut: () => {
        const excluded = options.excludedFolders();
        return (path) => {
          if (excluded.length === 0) return false;
          const target = join(options.openbotRoot, ...path.split("/"));
          return excluded.some((folder) => isPathInside(folder, target));
        };
      },
    });
    this.#sync = new FolderSync({ home: this.#home, recordsDirectory: join(options.userDataPath, "runner-sync") });
    this.#computers.onChanged?.(() => {
      for (const { id, online, supported } of this.#computers.list()) {
        if (!online || !supported) {
          if (!this.#online.delete(id)) continue;
          this.runnerChanged(id);
        } else if (!this.#online.has(id)) {
          this.#online.add(id);
          this.runnerChanged(id);
          this.#recovered(id);
          const waiting = this.#anyRecovery;
          this.#anyRecovery = Deferred.makeUnsafe<void>();
          Deferred.doneUnsafe(waiting, Effect.void);
        }
      }
    });
  }

  get #recovery(): string {
    return join(this.#userDataPath, "runner-recovery");
  }

  placed(agent: AgentSummary, threadId: string | null): AgentSummary {
    const runnerId = this.store.runnerFor(agent.id, threadId);
    if ((agent.runnerId ?? null) === runnerId) return agent;
    const { runnerId: _previous, ...rest } = agent;
    return runnerId === null ? rest : { ...rest, runnerId };
  }

  homeName(): string {
    return this.store.look(HOME_COMPUTER).name ?? this.#homeName();
  }

  looks(): RunnerLook[] {
    return [{ id: HOME_COMPUTER, name: this.#homeName() }, ...this.#originals()].map(({ id, name }) => ({
      ...this.store.look(id),
      originalName: name,
    }));
  }

  name(runnerId: string): string | null {
    return this.#computers.list().find((computer) => computer.id === runnerId)?.name ?? null;
  }

  use(runnerId: string, inUse: boolean): Effect.Effect<void, RunnerFailure> {
    const request = { homeId: this.store.homeId, inUse };
    return this.#computers
      .request(runnerId, RUNNER_ROUTES.use, request, () => undefined)
      .pipe(Effect.ensuring(Effect.sync(() => this.runnerChanged(runnerId))));
  }

  readonly add = Effect.fn("RunnerService.add")(function* (this: RunnerService, runnerId: string) {
    yield* this.use(runnerId, true);
    yield* this.store.addComputer(runnerId).pipe(toRunnerFailure);
  }).bind(this);

  readonly remove = Effect.fn("RunnerService.remove")(function* (this: RunnerService, runnerId: string) {
    const computer = this.#computers.list().find(({ id }) => id === runnerId);
    if (computer?.online && this.#openTurns.get(runnerId)?.working)
      return yield* runnerFailed(sourceText("error.runner.computerBusy", { name: computer.name }));
    yield* this.store.removeComputer(runnerId).pipe(toRunnerFailure);
  }).bind(this);

  readonly states = Effect.fn("RunnerService.states")(function* (this: RunnerService) {
    const states = yield* this.#readStates();
    for (const { id, online, supported, enabled } of states) {
      const added = this.store.isAdded(id);
      if (online && supported && added !== null && added !== enabled)
        Effect.runFork(this.use(id, added).pipe(Effect.ignore));
    }
    for (const { id, enabled } of states)
      if (enabled && this.store.isAdded(id) === null) yield* this.store.addComputer(id).pipe(Effect.ignore);
    return states.map((state): RunnerState => ({ ...state, added: this.store.isAdded(state.id) === true }));
  }).bind(this);

  readonly #readStates = Effect.fn("RunnerService.readStates")(function* (this: RunnerService) {
    return yield* Effect.forEach(
      this.#computers.list(),
      (computer) => {
        if (!computer.online || !computer.supported)
          return Effect.succeed({ ...computer, enabled: false, providers: [] });
        return this.#openRunner(computer.id, true).pipe(
          Effect.map(({ answer }) => ({
            ...computer,
            enabled: answer.enabled,
            providers: answer.providers.map(({ id }) => id),
          })),
          Effect.orElseSucceed(() => ({ ...computer, online: false, connection: null, enabled: false, providers: [] })),
        );
      },
      { concurrency: "unbounded" },
    );
  });

  readonly launch = Effect.fn("RunnerService.launch")(function* (
    this: RunnerService,
    runnerId: string,
    provider: AgentProviderId,
    agent: Pick<AgentSummary, "id" | "workspacePath">,
  ) {
    const providerName = agentProviderName(provider);
    if (!runsOnRunners(provider))
      return yield* runnerFailed(sourceText("error.runner.providerUnsupported", { provider: providerName }));
    const opened = yield* this.#openRunner(runnerId);
    const offered = opened.answer.providers.find(({ id }) => id === provider);
    if (!offered)
      return yield* runnerFailed(
        sourceText("error.runner.providerSignIn", { provider: providerName, name: opened.computer.name }),
      );
    const configDirectory = join(this.#userDataPath, "runner-state", runnerId);
    yield* runnerIO(() => mkdir(configDirectory, { recursive: true, mode: 0o700 }));
    const launch = (options: ProcessLaunchOptions) => {
      const key = runKeyOf(provider, agent.id, options.args);
      const sameKey = [...this.#waitingRuns.values()].filter((run) => run.runnerId === runnerId && run.key === key);
      const attachTo =
        sameKey.find((run) => run.messages.some((message) => this.#continued.has(message))) ??
        sameKey.find((run) => run.messages.some(this.#awaitsDecision)) ??
        null;
      for (const run of sameKey) if (run !== attachTo) this.#endWaiting(run);
      if (attachTo) this.#claiming.add(attachTo.processId);
      const files = new TurnFiles({
        provider,
        root: slashRoot({ root: this.#openbotRoot, platform: runnerPlatform() }),
        turns: this.#turnsOn(runnerId),
        agentId: agent.id,
        sync: (repositories) => this.#syncTurn(agent, opened, repositories),
      });
      return runnerProcessLaunch({
        homeId: this.store.homeId,
        homeRun: this.#homeRun,
        key,
        attachTo: attachTo?.processId ?? null,
        replaces: sameKey.flatMap((run) => (run === attachTo ? [] : [run.processId])),
        link: this.#link(runnerId),
        provider,
        requests: opened.requests,
        paths: opened.paths,
        homeRoot: this.#openbotRoot,
        launchFileFolder: this.#userDataPath,
        beforeInput: (line) =>
          files.beforeInput(line).pipe(Effect.andThen(this.#sendTransfers(agent.id, provider, opened, line))),
        beforeOutput: (line) => files.beforeOutput(line),
        claimed: () => {
          if (!attachTo) return;
          this.#claiming.delete(attachTo.processId);
          this.#take(attachTo);
          this.#claimedRuns.set(attachTo.processId, attachTo);
        },
        joined: (line) => files.joined(line),
        ended: () => {
          files.stop();
          if (attachTo) this.#claimedRuns.delete(attachTo.processId);
        },
      })(options);
    };
    return {
      cli: { executable: `openbot-runner-${provider}`, version: offered.version, onRunner: true },
      launchProcess: Object.assign(launch, {
        remote: true as const,
        platform: opened.answer.platform,
        runnerId,
        outputDelayed: () => this.linkLost(runnerId),
        continuesPrompt: (messageId: string) => this.#promptSent(messageId),
      }),
      configDirectory,
    } satisfies RunnerLaunch;
  }).bind(this);

  #take(run: WaitingRun): void {
    this.#waitingRuns.delete(run.processId);
    this.#ownRuns.add(run.processId);
  }

  #turnsOn(runnerId: string): OpenTurns {
    const turns =
      this.#openTurns.get(runnerId) ??
      new OpenTurns(
        () =>
          [...this.#waitingRuns.values()].some((run) => run.runnerId === runnerId) ||
          [...this.#claimedRuns.values()].some(
            (run) => run.runnerId === runnerId && run.messages.some(this.#awaitsDecision),
          ),
      );
    this.#openTurns.set(runnerId, turns);
    return turns;
  }

  detach(): void {
    this.#detached = true;
    for (const runnerId of this.#recoveries.keys()) this.#recovered(runnerId);
  }

  linkLost(runnerId: string): boolean {
    return (this.#lostLinks.get(runnerId) ?? 0) > 0;
  }

  readonly outlook = Effect.fn("RunnerService.outlook")(function* (
    this: RunnerService,
    sessionId: string,
    placedOn: string | null,
    messages: readonly string[],
  ) {
    const runnerId = this.store.sessionRunner(sessionId);
    if (runnerId === null) return "none" as const;
    if (placedOn !== runnerId) {
      this.leaveRuns(messages);
      return "ended" as const;
    }
    const computer = this.#computers.list().find((candidate) => candidate.id === runnerId);
    if (!computer) return this.#computers.ready?.() === false ? ("waits" as const) : ("ended" as const);
    const opened = yield* Effect.result(this.#openRunner(runnerId, true));
    if (Result.isFailure(opened)) return isFinal(opened.failure.cause) ? ("ended" as const) : ("waits" as const);
    const run = [...this.#waitingRuns.values(), ...this.#claimedRuns.values()].find(
      (candidate) =>
        candidate.runnerId === runnerId && candidate.messages.some((message) => messages.includes(message)),
    );
    if (!run) return "ended" as const;
    this.#continuedSessions.set(sessionId, messages);
    return "continues" as const;
  }).bind(this);

  leaveRuns(messages: readonly string[], runnerId?: string): void {
    if (messages.length === 0) return;
    for (const message of messages) this.#left.add(message);
    this.#toCheck = new Set([...this.store.sessionRunners(), ...(runnerId === undefined ? [] : [runnerId])]);
    this.endUnwantedRuns(() => true);
  }

  anyRecovered(): Effect.Effect<void> {
    return Effect.suspend(() => Deferred.await(this.#anyRecovery));
  }

  continueRun(messages: readonly string[], steered: ReadonlySet<string> = new Set()): void {
    const runs = [...this.#waitingRuns.values(), ...this.#claimedRuns.values()];
    const arrived = new Set(runs.flatMap((run) => run.messages));
    const batch = new Set(messages.filter((message) => !steered.has(message) || arrived.has(message)));
    for (const message of batch) this.#continued.set(message, batch);
  }

  continuedMessages(): readonly string[] {
    return [...this.#continued.keys()];
  }

  decideRunsWith(awaitsDecision: (message: string) => boolean): void {
    this.#awaitsDecision = awaitsDecision;
  }

  continuedBatch(message: string): ReadonlySet<string> | null {
    return this.#continued.get(message) ?? null;
  }

  continuesSession(sessionId: string): boolean {
    return this.#continuedSessions.has(sessionId);
  }

  #promptSent(message: string): boolean {
    for (const [sessionId, messages] of this.#continuedSessions)
      if (messages.includes(message)) this.#continuedSessions.delete(sessionId);
    return this.#continued.has(message);
  }

  runnerChanged(runnerId: string): void {
    this.#open.delete(runnerId);
    this.#notify();
  }

  stateChanged(): void {
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  endUnwantedRuns(wanted: (message: string) => boolean): void {
    this.#toCheck ??= new Set(this.store.sessionRunners());
    const online = this.#computers.list().filter((computer) => computer.online && computer.supported);
    for (const { id } of online)
      if (this.#toCheck.delete(id))
        Effect.runFork(
          this.#openRunner(id, true).pipe(
            Effect.tap(() => Effect.sync(() => this.#endUnwanted(wanted))),
            Effect.catch(() => Effect.sync(() => this.#toCheck?.add(id))),
          ),
        );
    this.#endUnwanted(wanted);
    for (const { id } of online)
      if (this.store.forgottenSessions(id).length > 0) Effect.runFork(this.#sendForgottenSessions(id));
  }

  readonly forgetSessions = Effect.fn("RunnerService.forgetSessions")(function* (
    this: RunnerService,
    sessionIds: readonly string[],
  ) {
    const runnerIds = new Set(sessionIds.flatMap((id) => this.store.sessionRunner(id) ?? []));
    yield* this.store.forgetSessions(sessionIds).pipe(toRunnerFailure);
    const sent = yield* Effect.forEach(runnerIds, (id) => this.#sendForgottenSessions(id), {
      concurrency: "unbounded",
    });
    return sent.every(Boolean);
  }).bind(this);

  readonly #sendForgottenSessions = Effect.fn("RunnerService.sendForgottenSessions")(
    function* (this: RunnerService, runnerId: string) {
      const { requests } = yield* this.#openRunner(runnerId);
      for (;;) {
        const sessionIds = this.store.forgottenSessions(runnerId).slice(0, RUNNER_LIMITS.forgottenSessions);
        if (sessionIds.length === 0) return true;
        yield* requests.request(
          RUNNER_ROUTES.forgetSessions,
          { homeId: this.store.homeId, sessionIds },
          () => undefined,
          60_000,
        );
        yield* this.store.sessionsForgotten(sessionIds).pipe(toRunnerFailure);
      }
    },
    Effect.catch(({ cause }) =>
      Effect.sync(() => {
        logger.warn("A runner did not delete the history of Claude sessions yet.", { error: cause });
        return false;
      }),
    ),
  );

  #endUnwanted(wanted: (message: string) => boolean): void {
    for (const run of [...this.#waitingRuns.values()])
      if (!run.messages.some((message) => wanted(message) && !this.#left.has(message))) this.#endWaiting(run);
    for (const message of [...this.#continued.keys()]) if (!wanted(message)) this.#continued.delete(message);
    for (const [sessionId, messages] of this.#continuedSessions)
      if (!messages.some(wanted)) this.#continuedSessions.delete(sessionId);
  }

  #endWaiting(run: WaitingRun): void {
    this.#take(run);
    const requests = this.#requests(run.runnerId);
    logger.info("Ended a provider process on a runner that no message waits for.", { provider: run.provider });
    Effect.runFork(
      stopRun({ homeId: this.store.homeId, requests, link: this.#link(run.runnerId) }, run.processId, "SIGKILL").pipe(
        Effect.ignore,
      ),
    );
  }

  #link(runnerId: string): RunnerLink {
    return {
      detached: () => this.#detached,
      changed: (lost) => {
        this.#lostLinks.set(runnerId, Math.max(0, (this.#lostLinks.get(runnerId) ?? 0) + (lost ? 1 : -1)));
        this.#notify();
      },
      recovered: Effect.suspend(() => {
        const waiting = this.#recoveries.get(runnerId) ?? Deferred.makeUnsafe<void>();
        this.#recoveries.set(runnerId, waiting);
        return Deferred.await(waiting);
      }),
    };
  }

  #recovered(runnerId: string): void {
    const waiting = this.#recoveries.get(runnerId);
    this.#recoveries.delete(runnerId);
    if (waiting) Deferred.doneUnsafe(waiting, Effect.void);
  }

  readonly syncAgent = Effect.fn("RunnerService.syncAgent")(function* (
    this: RunnerService,
    agent: Pick<AgentSummary, "id" | "workspacePath">,
    runnerId: string,
    repositories: IdleRepositories,
    progress?: (progress: SyncProgress) => void,
  ) {
    return yield* this.#syncWith(agent, yield* this.#openRunner(runnerId), repositories, progress);
  }).bind(this);

  readonly #syncWith = Effect.fn("RunnerService.syncWith")(function* (
    this: RunnerService,
    agent: Pick<AgentSummary, "id" | "workspacePath">,
    { computer, folder }: Pick<OpenRunner, "computer" | "folder">,
    repositories: IdleRepositories,
    progress?: (progress: SyncProgress) => void,
  ) {
    const workspace = this.#folderOf(agent.workspacePath);
    if (workspace === null) return [];
    const runner = { id: computer.id, name: computer.name, side: folder };
    yield* runnerIO(() => mkdir(join(this.#openbotRoot, SHARED_FOLDER), { recursive: true }));
    const results: SyncResult[] = [];
    for (const [place, copies] of [
      [workspace, () => repositories().workspace],
      [SHARED_FOLDER, () => repositories().shared],
    ] as const)
      results.push(
        yield* this.#sync.sync({ runner, folder: place, repositories: copies, ...(progress ? { progress } : {}) }),
      );
    return results;
  });

  readonly clearRecovery = Effect.suspend(() => clearOldRecovery(this.#recovery, Date.now()));

  readonly #syncTurn = Effect.fn("RunnerService.syncTurn")(function* (
    this: RunnerService,
    agent: Pick<AgentSummary, "id" | "workspacePath">,
    opened: OpenRunner,
    repositories: IdleRepositories,
  ) {
    const runnerId = opened.computer.id;
    const runner = { computer: opened.computer, folder: this.#patientFolder(opened) };
    const synced = yield* Effect.result(
      this.#syncWith(agent, runner, repositories, (progress) => this.#showSync(agent.id, runnerId, progress)).pipe(
        Effect.ensuring(Effect.sync(() => this.#showSync(agent.id, runnerId, null))),
      ),
    );
    if (Result.isSuccess(synced)) {
      const unfinished = synced.success.reduce((count, result) => count + result.unfinished, 0);
      const key = `${agent.id}\n${runnerId}`;
      const again = this.#unfinishedSyncs.has(key);
      if (unfinished > 0) this.#unfinishedSyncs.add(key);
      else this.#unfinishedSyncs.delete(key);
      for (const [place, { incomplete }] of synced.success.entries())
        if (incomplete !== null) this.#incompleteRepositories.set(`${key}\n${place}`, incomplete);
      const incomplete = synced.success.reduce(
        (count, _result, place) => count + (this.#incompleteRepositories.get(`${key}\n${place}`) ?? 0),
        0,
      );
      const tooLarge = synced.success.flatMap((result) => result.tooLarge)[0];
      if (incomplete > 0)
        this.#showProblem(key, sourceText("error.runner.repositoriesIncomplete", { count: String(incomplete) }));
      else if (unfinished > 0 && again)
        this.#showProblem(key, sourceText("error.runner.filesUnfinished", { count: String(unfinished) }));
      else if (tooLarge !== undefined)
        this.#showProblem(
          key,
          sourceText("error.runner.fileTooLarge", { path: posix.basename(tooLarge), name: opened.computer.name }),
        );
      else if (this.#syncProblems.delete(key)) this.#notify();
      return;
    }
    const { cause } = synced.failure;
    const problem = cause instanceof Error ? cause.message : String(cause);
    if (this.#showProblem(`${agent.id}\n${runnerId}`, problem))
      logger.warn("The files of an agent did not synchronize with its runner.", { agentId: agent.id, error: cause });
  });

  #patientFolder({ computer, folder, requests }: OpenRunner): RemoteFolder {
    return new RemoteFolder(this.store.homeId, untilLinkReturns(requests, this.#link(computer.id)), folder.modes);
  }

  #syncUnlessLost(owner: Pick<AgentSummary, "id" | "workspacePath">, runnerId: string): Effect.Effect<void> {
    const sync = this.syncAgent(owner, runnerId, noRepositories).pipe(Effect.ignore);
    return Effect.raceFirst(sync, this.#linkLoss(runnerId));
  }

  #linkLoss(runnerId: string): Effect.Effect<void> {
    return Effect.callback((resume) => {
      const check = () => {
        if (this.linkLost(runnerId)) resume(Effect.void);
      };
      this.#listeners.add(check);
      check();
      return Effect.sync(() => this.#listeners.delete(check));
    });
  }

  #showProblem(key: string, problem: string): boolean {
    if (this.#syncProblems.get(key) === problem) return false;
    this.#syncProblems.set(key, problem);
    this.#notify();
    return true;
  }

  #showSync(agentId: string, runnerId: string, progress: SyncProgress | null): void {
    const key = `${agentId}\n${runnerId}`;
    const shown = progress !== null && progress.done < progress.total && progress.total >= SHOWN_SYNC_FILES;
    if (!shown && !this.#syncing.delete(key)) return;
    if (shown && progress) this.#syncing.set(key, progress);
    this.#notify();
  }

  syncOf(agentId: string, runnerId: string): { progress: SyncProgress | null; problem: string | null } {
    const key = `${agentId}\n${runnerId}`;
    return {
      progress: this.#syncing.get(key) ?? null,
      problem: this.#syncProblems.get(key) ?? this.#lostTransfers.get(key) ?? null,
    };
  }

  onChanged(listener: () => void): () => void {
    const stop = this.store.onChanged(listener);
    this.#listeners.add(listener);
    return () => {
      stop();
      this.#listeners.delete(listener);
    };
  }

  readonly #sendTransfers = Effect.fn("RunnerService.sendTransfers")(function* (
    this: RunnerService,
    agentId: string,
    provider: RunnerProviderId,
    opened: OpenRunner,
    line: string,
  ) {
    const { computer } = opened;
    const key = `${agentId}\n${computer.id}`;
    if (turnStart(provider, line) && this.#lostTransfers.delete(key)) this.#notify();
    if (!line.includes("Transfers")) return;
    const transfers = new Set(
      [...line.matchAll(TRANSFER_FILE)].flatMap(([, generated, name]) => {
        if (!name || name.startsWith(".")) return [];
        if (generated) return [`${GENERATED_FILES}/${name}`];
        return name === GENERATED_FILES ? [] : [name];
      }),
    );
    const patient = this.#patientFolder(opened);
    for (const transfer of transfers)
      yield* this.#sendTransfer(patient, `${SHARED_FOLDER}/Transfers/${transfer}`).pipe(
        Effect.catch(({ cause }) =>
          Effect.sync(() => {
            logger.warn("An attachment did not reach the runner.", { error: cause });
            this.#lostTransfers.set(key, cause instanceof Error ? cause.message : String(cause));
            this.#notify();
          }),
        ),
      );
  });

  readonly #sendTransfer = Effect.fn("RunnerService.sendTransfer")(function* (
    this: RunnerService,
    folder: RemoteFolder,
    path: string,
  ) {
    for (let tries = 0; ; tries += 1) {
      const [here, there] = yield* Effect.all([this.#home.list(path), folder.list(path)], { concurrency: "unbounded" });
      const sent = new Map(there.files.map((file) => [file.path, file.hash]));
      const missing = here.files.filter((file) => sent.get(file.path) !== file.hash);
      const [first] = missing;
      if (!first) return;
      if (tries === TRANSFER_TRIES)
        return yield* runnerFailed(sourceText("error.runner.fileNotCopied", { path: posix.basename(first.path) }));
      for (const file of missing)
        yield* copyFileBetween(this.#home, folder, file, sent.get(file.path) ?? null).pipe(
          Effect.orElseSucceed(() => false),
        );
    }
  });

  readonly fetchAgentFiles = Effect.fn("RunnerService.fetchAgentFiles")(function* (
    this: RunnerService,
    owner: Pick<AgentSummary, "id" | "workspacePath" | "runnerId">,
    readerRunnerId: string | null,
    path: string,
  ) {
    const workspace = this.#folderOf(owner.workspacePath);
    if (workspace === null) return yield* runnerFailed(sourceText("error.runner.fileMissing", { path }));
    if (owner.runnerId) yield* this.#syncUnlessLost(owner, owner.runnerId);
    const copy = readerRunnerId !== null && readerRunnerId !== owner.runnerId;
    if (copy && this.#sync.knows(readerRunnerId, workspace)) yield* this.#syncUnlessLost(owner, readerRunnerId);
    if (!copy && readerRunnerId !== null) return yield* this.#fetchOwn(owner, workspace, readerRunnerId, path);
    const wanted = `${workspace}/${path}`;
    const { files } = yield* this.#home.list(workspace);
    const found = files.filter((file) => file.path === wanted || file.path.startsWith(`${wanted}/`));
    if (found.length === 0) return yield* runnerFailed(sourceText("error.runner.fileMissing", { path }));
    const root = copy ? `${FETCHED_FILES}/${owner.id}` : workspace;
    if (copy) yield* this.#copyFetched(readerRunnerId, root, path, found, workspace);
    return {
      path: join(this.#openbotRoot, ...root.split("/"), ...path.split("/")),
      files: found.length,
      copy,
      arriving: null,
    } satisfies FetchedFiles;
  }).bind(this);

  readonly #fetchOwn = Effect.fn("RunnerService.fetchOwn")(function* (
    this: RunnerService,
    owner: Pick<AgentSummary, "id" | "workspacePath">,
    workspace: string,
    runnerId: string,
    asked: string,
  ) {
    const path = asked.endsWith(MARKER_SUFFIX) ? asked.slice(0, -MARKER_SUFFIX.length) : asked;
    const places = isAbsolute(path) ? [this.#folderOf(path)] : [`${workspace}/${path}`, path];
    for (const place of places) {
      const folder = [workspace, SHARED_FOLDER].find((root) => place === root || place?.startsWith(`${root}/`));
      if (!place || !folder) continue;
      const { files } = yield* this.#home.list(folder);
      const found = files.filter((file) => file.path === place || file.path.startsWith(`${place}/`));
      if (found.length === 0) continue;
      const big = found.filter(({ size }) => size > COPIED_FILE_BYTES);
      const arriving = big.length === 0 ? null : yield* this.#bring(runnerId, place, folder, big);
      if (arriving === null) yield* this.syncAgent(owner, runnerId, noRepositories).pipe(Effect.ignore);
      return {
        path: join(this.#openbotRoot, ...place.split("/")),
        files: found.length,
        copy: false,
        arriving,
      } satisfies FetchedFiles;
    }
    return yield* runnerFailed(sourceText("error.runner.fileMissing", { path }));
  });

  readonly #bring = Effect.fn("RunnerService.bring")(function* (
    this: RunnerService,
    runnerId: string,
    place: string,
    folder: string,
    files: readonly RunnerFileEntry[],
  ) {
    const key = `${runnerId}\n${place}`;
    const running = this.#fetches.get(key);
    const fetch = running ?? {
      end: Deferred.makeUnsafe<void, RunnerFailure>(),
      total: files.reduce((sum, { size }) => sum + size, 0),
      done: 0,
    };
    if (!running) {
      const opened = yield* this.#openRunner(runnerId);
      this.#fetches.set(key, fetch);
      Effect.runFork(
        this.#bringFiles(this.#patientFolder(opened), folder, files, fetch).pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              this.#fetches.delete(key);
              Deferred.doneUnsafe(fetch.end, exit);
            }),
          ),
          Effect.ignore,
        ),
      );
    }
    const ended = yield* Deferred.await(fetch.end).pipe(Effect.timeoutOption(FETCH_ANSWER_MS));
    return Option.isSome(ended) ? null : { done: fetch.done, total: fetch.total };
  });

  readonly #bringFiles = Effect.fn("RunnerService.bringFiles")(function* (
    this: RunnerService,
    side: RemoteFolder,
    folder: string,
    files: readonly RunnerFileEntry[],
    fetch: Fetch,
  ) {
    const there = new Set((yield* side.list(folder)).files.map((file) => file.path));
    for (const file of files) {
      const before = fetch.done;
      const arrived =
        there.has(file.path) ||
        (yield* copyFileBetween(this.#home, side, file, null, file.path, (bytes) => {
          fetch.done = before + bytes;
        }));
      if (!arrived)
        return yield* runnerFailed(sourceText("error.runner.fileNotCopied", { path: posix.basename(file.path) }));
      fetch.done = before + file.size;
    }
  });

  readonly notCopied = Effect.fn("RunnerService.notCopied")(function* (
    this: RunnerService,
    agent: Pick<AgentSummary, "workspacePath">,
    runnerId: string,
  ) {
    const workspace = this.#folderOf(agent.workspacePath);
    if (workspace === null) return [];
    const own = yield* this.#sync.notCopied(runnerId, workspace);
    const shared = yield* this.#sync.notCopied(runnerId, SHARED_FOLDER);
    return [...own.map((file) => ({ ...file, path: file.path.slice(workspace.length + 1) })), ...shared];
  }).bind(this);

  readonly #copyFetched = Effect.fn("RunnerService.copyFetched")(function* (
    this: RunnerService,
    runnerId: string,
    root: string,
    path: string,
    found: readonly RunnerFileEntry[],
    workspace: string,
  ) {
    const { folder } = yield* this.#openRunner(runnerId);
    const there = new Map((yield* folder.list(root)).files.map((file) => [file.path, file.hash]));
    const targets = new Map(found.map((file) => [`${root}${file.path.slice(workspace.length)}`, file]));
    const asked = `${root}/${path}`;
    for (const [old, hash] of there)
      if (!targets.has(old) && (old === asked || old.startsWith(`${asked}/`))) yield* folder.remove(old, hash);
    let missing = false;
    for (const [target, file] of targets)
      if (there.get(target) !== file.hash)
        missing = !(yield* copyFileBetween(this.#home, folder, file, there.get(target) ?? null, target)) || missing;
    if (missing) return yield* runnerFailed(sourceText("error.runner.fileNotCopied", { path }));
  });

  #folderOf(path: string): string | null {
    if (!isPathInside(this.#openbotRoot, path)) return null;
    const folder = relative(this.#openbotRoot, path).split(sep).join("/");
    return folder === "" ? null : folder;
  }

  readonly #openRunner = Effect.fn("RunnerService.openRunner")(function* (
    this: RunnerService,
    runnerId: string,
    mayBeOff = false,
  ) {
    const computer = this.#computers.list().find((candidate) => candidate.id === runnerId);
    if (!computer) return yield* runnerFailed(sourceText("error.runner.removed"));
    if (!computer.online) return yield* runnerFailed(sourceText("error.runner.offline", { name: computer.name }));
    if (!computer.supported)
      return yield* runnerFailed(sourceText("error.runner.unsupported", { name: computer.name }));
    const known = this.#open.get(runnerId);
    const age = known ? Date.now() - known.openedAt : Number.POSITIVE_INFINITY;
    if (known && (known.answer.enabled ? age < OPEN_KEPT_MS : mayBeOff && age < CLOSED_KEPT_MS)) return known;
    const requests = this.#requests(runnerId);
    const answer = yield* requests.request(
      RUNNER_ROUTES.open,
      { homeId: this.store.homeId, homeRun: this.#homeRun },
      decodeRunnerOpenAnswer,
      60_000,
    );
    if (!answer.enabled && !mayBeOff) return yield* runnerFailed(sourceText("error.runner.off"));
    const opened: OpenRunner = {
      computer,
      answer,
      requests,
      paths: new RunnerPaths({ root: this.#openbotRoot, platform: runnerPlatform() }, answer),
      folder: new RemoteFolder(this.store.homeId, requests, answer.platform !== "win32"),
      openedAt: Date.now(),
    };
    this.#open.set(runnerId, opened);
    const listed = new Set(answer.runs.map((run) => run.processId));
    for (const run of this.#waitingRuns.values())
      if (run.runnerId === runnerId && !listed.has(run.processId) && !this.#claiming.has(run.processId))
        this.#waitingRuns.delete(run.processId);
    for (const run of answer.runs)
      if (!this.#waitingRuns.has(run.processId) && !this.#ownRuns.has(run.processId))
        this.#waitingRuns.set(run.processId, { ...run, runnerId });
    return opened;
  });

  #requests(runnerId: string): RunnerRequests {
    return {
      request: (path, body, decode, timeoutMs) =>
        this.#computers.request(runnerId, path, body, decode, timeoutMs).pipe(
          Effect.tapError(({ cause }) =>
            Effect.sync(() => {
              if (cause instanceof RunnerRefused) this.#open.delete(runnerId);
            }),
          ),
        ),
    };
  }
}
