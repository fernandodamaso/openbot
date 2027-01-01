import type { AgentEvent, AgentSummary } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import type { Logger } from "@openbot/logging";
import { Cause, Effect, Exit, Fiber, Option, Result, Schema } from "effect";
import type { AgentApiKeys } from "../agent-api-keys";
import type { AgentClient, AgentProvider } from "../agent-client";
import type { AgentStore } from "../agent-store";
import type { BrowserTabCloseReason } from "../browser-host";
import type { ChannelService } from "../channel-service";
import { isDamagedDatabaseCode } from "../database/database-check-worker";
import type { IndexRepairResult } from "../database/index-repair";
import type { ProviderSession } from "../database/provider-sessions";
import { causeHelpers } from "../effect-boundary";
import type { MailboxStore, RemovedAgentWork } from "../mailbox-store";
import type { MessagingThreads } from "../messaging/messaging-threads";
import { isRecord } from "../protocol";
import type { ContextCompaction } from "./context-compaction";
import type { ConversationRuntime } from "./conversation-runtime";
import type { DrainScheduler } from "./drain-scheduler";
import type { DuplicationGate } from "./duplication-gate";
import type { HostedSiteCoordinator } from "./hosted-site-coordinator";
import {
  deleteOpenCodeSessionOutput,
  type OpenCodeSessionOutput,
  readOpenCodeSessionOutput,
} from "./opencode-output-files";
import {
  deleteSessionHistoryFiles,
  type SessionHistory,
  type SessionHistoryEnvironment,
  type SessionHistoryOutcome,
  sessionHistoryInFiles,
} from "./provider-session-history";
import type { RoutineScheduler } from "./routine-scheduler";
import type { ThreadLifecycle } from "./thread-lifecycle";
import type { AgentBrowserHost, TurnLifecycle } from "./turn-lifecycle";

export type ProviderHistoryChoice = "delete" | "keep";

export interface DeletedChat {
  agentId: string;
  sessions: readonly ProviderSession[];
}

export interface AgentRemovalHooks {
  emit(event: AgentEvent): void;
  emitQueue(agentId: string): void;
  taskAnswerLost(agentId: string, taskId: string): void;
  listAgents(): AgentSummary[];
  cancelPlan(agentId: string): void;
  deleteTasks(agentId: string): Effect.Effect<void, AgentRemovalFailed>;
  clearChannelContexts(agentId: string): Effect.Effect<void, AgentRemovalFailed>;
  cancelMemoryReview(agentId: string): Effect.Effect<void>;
  forgetRunners(agentId: string, threadId: string | null): Effect.Effect<void, AgentRemovalFailed>;
  stopAgentProcess(agentId: string): Effect.Effect<boolean, AgentRemovalFailed>;
  releaseFolderHolders(agentId: string): Effect.Effect<boolean, AgentRemovalFailed>;
  folderProviders(agentId: string): AgentProvider[];
  currentClient(provider: AgentProvider): AgentClient | null;
  chatClient(agentId: string, provider: AgentProvider): AgentClient | null;
  sessionHistoryEnvironments(provider: AgentProvider): SessionHistoryEnvironment[];
  sessionHistoryClient(provider: AgentProvider): Effect.Effect<AgentClient | null>;
  sessionOnRunner(externalSessionId: string): boolean;
  forgetRunnerSessions(externalSessionIds: readonly string[]): Effect.Effect<boolean, AgentRemovalFailed>;
  usageLimitHolds(agentId: string): boolean;
  settleModelMoves(agentId: string): Effect.Effect<void>;
}

export interface AgentRemovalOptions {
  store: AgentStore;
  mailbox: MailboxStore;
  conversation: ConversationRuntime;
  browser: AgentBrowserHost;
  channels: ChannelService;
  messaging: MessagingThreads;
  routines: RoutineScheduler;
  duplication: DuplicationGate;
  drain: DrainScheduler;
  threads: ThreadLifecycle;
  turn: TurnLifecycle;
  hostedSites: HostedSiteCoordinator;
  compaction: ContextCompaction;
  apiKeys?: AgentApiKeys | null | undefined;
  deleteWithRevokedApproval: (
    agentId: string,
    remove: () => Effect.Effect<void, AgentRemovalFailed>,
  ) => Effect.Effect<void, AgentRemovalFailed>;
  logger: Logger;
  hooks: AgentRemovalHooks;
}

const WORK_SETTLE_WAIT_MS = 30_000;
const PROVIDER_STEP_WAIT_MS = 15_000;

export class AgentRemoval {
  readonly #deleting = new Set<string>();
  readonly #askingAgentIds = new Map<string, ReadonlySet<string>>();
  readonly #store: AgentStore;
  readonly #mailbox: MailboxStore;
  readonly #conversation: ConversationRuntime;
  readonly #browser: AgentBrowserHost;
  readonly #channels: ChannelService;
  readonly #messaging: MessagingThreads;
  readonly #routines: RoutineScheduler;
  readonly #duplication: DuplicationGate;
  readonly #drain: DrainScheduler;
  readonly #threads: ThreadLifecycle;
  readonly #turn: TurnLifecycle;
  readonly #hostedSites: HostedSiteCoordinator;
  readonly #compaction: ContextCompaction;
  readonly #apiKeys: AgentApiKeys | null;
  readonly #deleteWithRevokedApproval: AgentRemovalOptions["deleteWithRevokedApproval"];
  readonly #logger: Logger;
  readonly #hooks: AgentRemovalHooks;

  constructor(options: AgentRemovalOptions) {
    this.#store = options.store;
    this.#mailbox = options.mailbox;
    this.#conversation = options.conversation;
    this.#browser = options.browser;
    this.#channels = options.channels;
    this.#messaging = options.messaging;
    this.#routines = options.routines;
    this.#duplication = options.duplication;
    this.#drain = options.drain;
    this.#threads = options.threads;
    this.#turn = options.turn;
    this.#hostedSites = options.hostedSites;
    this.#compaction = options.compaction;
    this.#apiKeys = options.apiKeys ?? null;
    this.#deleteWithRevokedApproval = options.deleteWithRevokedApproval;
    this.#logger = options.logger;
    this.#hooks = options.hooks;
  }

  deleting(): ReadonlySet<string> {
    return this.#deleting;
  }

  readonly ensureDeletable = Effect.fn("AgentRemoval.ensureDeletable")(function* (this: AgentRemoval, agentId: string) {
    yield* removalStep(() => this.#deletable(agentId));
  });

  readonly delete = Effect.fn("AgentRemoval.delete")(function* (
    this: AgentRemoval,
    agentId: string,
    providerHistory: ProviderHistoryChoice = "delete",
  ) {
    const agent = yield* removalStep(() => this.#deletable(agentId));
    yield* Effect.acquireUseRelease(
      removalStep(() => {
        this.#hooks.cancelPlan(agentId);
        const gate = this.#duplication.releaseForDelete(agentId);
        this.#deleting.add(agentId);
        const releaseDeliveries = this.#mailbox.blockAgentDeliveries(agentId);
        return { ...gate, releaseDeliveries };
      }),
      ({ wasPending }) =>
        Effect.gen({ self: this }, function* () {
          yield* this.#settleWork(agentId);
          const current = yield* removalStep(() => {
            this.#assertIdle(agentId);
            return this.#store.list().find((entry) => entry.id === agentId) ?? agent;
          });
          yield* removalStep(() => this.#routines.arm());
          yield* this.deleteData(current ?? { id: agentId, threadId: null }, "delete", providerHistory);
          yield* removalStep(() => {
            this.#channels.removeDeletedMembers(new Set(this.#store.list().map((candidate) => candidate.id)));
            this.#duplication.forget(agentId);
            if (!wasPending) this.#hooks.emit({ type: "agents-changed", agents: this.#hooks.listAgents() });
          });
        }),
      ({ release, releaseDeliveries }) =>
        Effect.sync(() => {
          release();
          releaseDeliveries();
          this.#deleting.delete(agentId);
          this.#routines.arm();
          if (this.#store.list().some((candidate) => candidate.id === agentId)) this.#drain.scheduleDrain(agentId);
        }),
    );
  }, Effect.uninterruptible);

  #settleWork(agentId: string): Effect.Effect<void, AgentRemovalFailed> {
    return Effect.interruptible(
      Effect.andThen(
        this.#drain.taskFor(agentId)?.pipe(Effect.ignore) ?? Effect.void,
        this.#hooks.settleModelMoves(agentId),
      ),
    ).pipe(
      Effect.timeoutOrElse({
        duration: WORK_SETTLE_WAIT_MS,
        orElse: () =>
          Effect.fail(new AgentRemovalFailed({ cause: new Error(sourceText("error.agent.stopBeforeDelete")) })),
      }),
    );
  }

  #providerStep<A, E>(stage: string, agentId: string, work: Effect.Effect<A, E>, onTimeout: A): Effect.Effect<A, E> {
    return Effect.forkDetach(work, { startImmediately: true }).pipe(
      Effect.flatMap((running) =>
        Effect.interruptible(Fiber.join(running)).pipe(
          Effect.timeoutOrElse({
            duration: PROVIDER_STEP_WAIT_MS,
            orElse: () =>
              Effect.sync(() =>
                this.#logger.warn("A provider step of a delete did not end in time.", { stage, agentId }),
              ).pipe(
                Effect.andThen(Effect.forkDetach(this.#logLateFailure(stage, agentId, running))),
                Effect.as(onTimeout),
              ),
          }),
        ),
      ),
    );
  }

  #logLateFailure<A, E>(stage: string, agentId: string, running: Fiber.Fiber<A, E>): Effect.Effect<void> {
    return Fiber.await(running).pipe(
      Effect.tap((exit) =>
        Effect.sync(() => {
          if (Exit.isFailure(exit))
            this.#logger.warn("A provider step of a delete failed after its time limit.", {
              stage,
              agentId,
              ...removalErrorCode(Option.getOrUndefined(Cause.findErrorOption(exit.cause))),
            });
        }),
      ),
      Effect.asVoid,
    );
  }

  #sessionHistory(agentId: string): SessionHistory[] {
    return this.#store.database
      .agentOwnedProviderSessions(agentId)
      .filter((session) => session.provider !== "codex")
      .map((session) => ({ ...session, environments: this.#hooks.sessionHistoryEnvironments(session.provider) }));
  }

  readonly #deleteSessionHistory = Effect.fn("AgentRemoval.deleteSessionHistory")(function* (
    this: AgentRemoval,
    allSessions: readonly SessionHistory[],
  ) {
    const onRunner = allSessions.filter(
      ({ provider, externalSessionId }) => provider === "claude" && this.#hooks.sessionOnRunner(externalSessionId),
    );
    const sessions = allSessions.filter((session) => !onRunner.includes(session));
    const outcomes: SessionHistoryOutcome[] = [];
    if (onRunner.length > 0) {
      const forgotten = yield* Effect.result(
        this.#hooks.forgetRunnerSessions(onRunner.map(({ externalSessionId }) => externalSessionId)),
      );
      const deleted = Result.isSuccess(forgotten) && forgotten.success;
      outcomes.push(...onRunner.map(({ provider }) => ({ provider, deleted })));
    }
    const clients = new Map<AgentProvider, AgentClient | null>();
    const deletedOutput: OpenCodeSessionOutput[] = [];
    for (const session of sessions.filter((candidate) => !sessionHistoryInFiles(candidate.provider))) {
      if (!clients.has(session.provider))
        clients.set(session.provider, yield* this.#hooks.sessionHistoryClient(session.provider));
      const client = clients.get(session.provider);
      const output = client && session.provider === "opencode" ? readOpenCodeSessionOutput(session) : [];
      const outcome = client?.deleteSessionHistory
        ? yield* Effect.result(client.deleteSessionHistory(session.externalSessionId))
        : null;
      const code = outcome && Result.isFailure(outcome) ? removalErrorCode(outcome.failure).code : undefined;
      const deleted = outcome !== null && Result.isSuccess(outcome) && outcome.success;
      if (deleted) deletedOutput.push(...output);
      outcomes.push({ provider: session.provider, deleted, ...(code ? { code } : {}) });
    }
    const keptOutput = yield* Effect.promise(() => deleteOpenCodeSessionOutput(deletedOutput));
    if (keptOutput > 0)
      this.#logger.warn("Some command output of a deleted agent or chat stays on this computer.", {
        provider: "opencode",
        files: keptOutput,
      });
    outcomes.push(
      ...(yield* deleteSessionHistoryFiles(sessions.filter((session) => sessionHistoryInFiles(session.provider)))),
    );
    logKeptSessionHistory(this.#logger, outcomes);
  });

  readonly deleteChatHistory = Effect.fn("AgentRemoval.deleteChatHistory")(function* (
    this: AgentRemoval,
    chats: readonly DeletedChat[],
  ) {
    const [first] = chats;
    if (!first) return;
    const history = chats
      .flatMap(({ sessions }) => sessions)
      .filter((session) => session.provider !== "codex")
      .map(({ provider, externalSessionId }) => ({
        provider,
        externalSessionId,
        environments: this.#hooks.sessionHistoryEnvironments(provider),
      }));
    const archive = Effect.forEach(
      chats,
      ({ agentId, sessions }) =>
        this.#threads.archiveLastCodexSession(sessions, this.#hooks.chatClient(agentId, "codex")),
      { discard: true },
    );
    yield* this.#providerStep(
      "provider-history",
      first.agentId,
      Effect.andThen(archive, this.#deleteSessionHistory(history)),
      undefined,
    );
  }, Effect.uninterruptible);

  #deletable(agentId: string): AgentSummary | undefined {
    if (this.#deleting.has(agentId)) throw new Error(sourceText("error.agent.deletionBusy"));
    const agent = this.#store.agentForDeletion(agentId);
    this.#assertIdle(agentId);
    return agent;
  }

  #assertIdle(agentId: string): void {
    const pendingWork = this.#hooks.usageLimitHolds(agentId)
      ? this.#mailbox.hasStartedDelivery(agentId) || this.#channels.queueHold(agentId) !== null
      : this.#mailbox.hasUnfinishedDelivery(agentId);
    if (
      pendingWork ||
      this.#conversation.anyWorkingSnapshot(agentId)?.activeTurnId ||
      this.#compaction.heldThreads(agentId).length > 0
    ) {
      throw new Error(sourceText("error.agent.stopBeforeDelete"));
    }
  }

  readonly deleteData = Effect.fn("AgentRemoval.deleteData")(function* (
    this: AgentRemoval,
    agent: Pick<AgentSummary, "id" | "threadId">,
    reason: "delete" | "rollback-creation" = "delete",
    providerHistory: ProviderHistoryChoice = "delete",
  ) {
    if (reason === "delete") yield* removalStep(() => this.#store.agentForDeletion(agent.id));
    yield* this.#deleteWithRevokedApproval(agent.id, () => this.#removeOrRepair(agent, reason, providerHistory)).pipe(
      Effect.mapError(publicRemovalFailure),
    );
  }, Effect.uninterruptible);

  deleteUncommittedCopy(agent: Pick<AgentSummary, "id" | "threadId">): Effect.Effect<void, AgentRemovalFailed> {
    return this.#removeOrRepair(agent, "delete", "delete").pipe(
      Effect.mapError(publicRemovalFailure),
      Effect.uninterruptible,
    );
  }

  #removeOrRepair(
    agent: Pick<AgentSummary, "id" | "threadId">,
    reason: "delete" | "rollback-creation",
    providerHistory: ProviderHistoryChoice,
  ): Effect.Effect<void, AgentRemovalFailed> {
    const remove = () => this.#removeAgentDataEffect(agent, reason, providerHistory);
    return remove().pipe(
      Effect.catchIf(isDamagedIndex, (failure) =>
        this.#repairIndexes().pipe(
          Effect.flatMap(({ repaired, final }) => {
            if (repaired) return remove();
            return Effect.fail(
              final
                ? failure
                : new AgentRemovalFailed({
                    cause: new AgentRepairPostponed(sourceText("error.agent.deleteRepairLater")),
                  }),
            );
          }),
        ),
      ),
    );
  }

  #repairIndexes(): Effect.Effect<IndexRepairResult> {
    return this.#store.database.repairIndexesOnce().pipe(
      Effect.tap(({ repaired, earlier, indexes, estimatedMs, durationMs, failure }) =>
        Effect.sync(() => {
          if (earlier) return;
          const details = { indexes: indexes.join(", "), estimatedMs, durationMs, ...removalErrorCode(failure) };
          if (repaired) this.#logger.info("Built the damaged database indexes again.", details);
          else this.#logger.warn("Could not repair the damaged database.", details);
        }),
      ),
    );
  }

  readonly #removeAgentDataEffect = Effect.fn("AgentRemoval.removeData")(function* (
    this: AgentRemoval,
    agent: Pick<AgentSummary, "id" | "threadId">,
    reason: "delete" | "rollback-creation",
    providerHistory: ProviderHistoryChoice,
  ) {
    yield* this.#providerStep("memory-review", agent.id, this.#hooks.cancelMemoryReview(agent.id), undefined);
    const providerSessions = yield* removalStep(() =>
      agent.threadId ? this.#store.database.listProviderSessions(agent.threadId) : [],
    );
    const sessionHistory = yield* removalStep(() =>
      providerHistory === "delete" ? this.#sessionHistory(agent.id) : [],
    );
    const openThreads = this.#conversation.openAgentThreads(agent.id).map(([externalThreadId]) => externalThreadId);
    yield* this.#providerStep(
      "provider-sessions",
      agent.id,
      this.#threads.releaseAgentSessions(
        agent.id,
        providerSessions.map((session) => ({
          externalThreadId: session.externalSessionId,
          client: this.#hooks.currentClient(session.provider),
        })),
      ),
      undefined,
    );
    yield* removalStep(() => {
      for (const externalThreadId of openThreads) this.#conversation.unloadThread(externalThreadId);
    });
    let stage = "provider-files";
    let orchestratorOf: readonly string[] = [];
    let threadsWithoutAnswer: RemovedAgentWork["tasks"] = [];
    const removal = yield* Effect.exit(
      Effect.gen({ self: this }, function* () {
        for (const session of providerSessions)
          yield* this.#threads
            .deleteProviderSessionFiles(session.externalSessionId, session.id)
            .pipe(toAgentRemovalFailed);
        stage = "messaging";
        orchestratorOf = yield* this.#messaging.deleteForAgent(agent.id).pipe(toAgentRemovalFailed);
        stage = "tasks";
        yield* this.#hooks.deleteTasks(agent.id);
        stage = "mailbox";
        this.#askingAgentIds.set(
          agent.id,
          new Set([
            ...(this.#askingAgentIds.get(agent.id) ?? []),
            ...this.#mailbox.senderAgentIdsForRecipient(agent.id),
          ]),
        );
        const removedWork = yield* this.#mailbox
          .deleteAgentData(agent.id, this.#channels.store.allContextThreads())
          .pipe(toAgentRemovalFailed);
        threadsWithoutAnswer = removedWork.tasks;
        yield* Effect.sync(() => this.#refreshQueues(removedWork.queueAgentIds));
        stage = "channel-contexts";
        yield* this.#hooks.clearChannelContexts(agent.id);
        stage = "api-keys";
        if (this.#apiKeys) yield* this.#apiKeys.removeAgent(agent.id).pipe(toAgentRemovalFailed);
        const stopped = yield* Effect.result(
          this.#providerStep("provider-process", agent.id, this.#hooks.stopAgentProcess(agent.id), false),
        );
        if (Result.isFailure(stopped))
          this.#logger.warn("Could not stop a deleted agent's provider process.", removalErrorCode(stopped.failure));
        stage = "agent-files-and-record";
        yield* this.#store.deleteAgent(agent.id, reason).pipe(
          toAgentRemovalFailed,
          Effect.catch((failure) =>
            removalErrorCode(failure).code === "EBUSY"
              ? this.#providerStep("folder-holders", agent.id, this.#hooks.releaseFolderHolders(agent.id), false).pipe(
                  Effect.andThen(this.#store.deleteAgent(agent.id, reason).pipe(toAgentRemovalFailed)),
                )
              : Effect.fail(failure),
          ),
          Effect.catch((failure) =>
            process.platform === "win32" && leavesFolder(removalErrorCode(failure).code)
              ? this.#deleteBeforeFolder(agent.id, failure)
              : Effect.fail(failure),
          ),
        );
      }).pipe(
        Effect.tapError(() =>
          removalStep(() => {
            if (this.#store.list().some((candidate) => candidate.id === agent.id))
              this.#messaging.store.restoreOrchestrator(agent.id, orchestratorOf);
          }).pipe(
            Effect.catch((failure) =>
              Effect.sync(() =>
                this.#logger.warn("Could not restore a deleted agent's orchestrator role.", removalErrorCode(failure)),
              ),
            ),
          ),
        ),
        Effect.tapError(() =>
          this.#apiKeys && this.#store.has(agent.id)
            ? this.#apiKeys.keepAgent(agent.id).pipe(
                toAgentRemovalFailed,
                Effect.catch((failure) =>
                  Effect.sync(() =>
                    this.#logger.warn("Could not restore the key files of an agent.", removalErrorCode(failure)),
                  ),
                ),
              )
            : Effect.void,
        ),
        Effect.mapError((failure) => {
          const code = removalErrorCode(failure);
          this.#logger.warn("Agent deletion failed.", { stage, ...code });
          if (stage === "agent-files-and-record" && process.platform !== "win32" && isPermissionRefusal(code.code))
            return new AgentRemovalFailed({
              cause: new AgentFolderNotPermitted(sourceText("error.agent.deleteFolderPartlyRefused")),
            });
          if (isDamagedDatabaseCode(code.errcode)) return failure;
          return new AgentRemovalFailed({ cause: new Error(sourceText("error.agent.deleteIncomplete")) });
        }),
      ),
    );
    yield* Effect.sync(() => {
      if (Exit.isSuccess(removal)) {
        const askingAgentIds = [...(this.#askingAgentIds.get(agent.id) ?? [])];
        this.#askingAgentIds.delete(agent.id);
        this.#refreshQueues(askingAgentIds.filter((id) => this.#store.has(id)));
      }
      for (const { agentId, taskId } of threadsWithoutAnswer) this.#hooks.taskAnswerLost(agentId, taskId);
    });
    const removedHistory = Exit.isSuccess(removal)
      ? sessionHistory
      : sessionHistory.filter(
          (session) => this.#store.database.listProviderSessionIds(session.externalSessionId).length === 0,
        );
    yield* this.#providerStep("provider-history", agent.id, this.#deleteSessionHistory(removedHistory), undefined);
    if (Exit.isFailure(removal)) return yield* Effect.failCause(removal.cause);
    yield* this.closeBrowserTabs(agent);
    const forgotten = yield* Effect.result(this.#hooks.forgetRunners(agent.id, agent.threadId));
    if (Result.isFailure(forgotten))
      this.#logger.warn("Could not forget the computer of a deleted agent.", removalErrorCode(forgotten.failure));
    yield* this.#providerStep("memory-review", agent.id, this.#hooks.cancelMemoryReview(agent.id), undefined);
    const cleared = yield* Effect.result(this.#browser.clearAgentSession(agent.id));
    if (Result.isFailure(cleared))
      this.#logger.warn("Could not clear a deleted agent's browser session.", removalErrorCode(cleared.failure));
    yield* removalStep(() => {
      this.#conversation.forgetAgent(agent.id);
      this.#turn.forgetAgent(agent.id);
      this.#drain.forgetAgent(agent.id);
      this.#hostedSites.forgetAgent(agent.id);
      for (const session of providerSessions) {
        this.#conversation.unbindThread(session.externalSessionId);
        this.#conversation.unloadThread(session.externalSessionId);
        this.#compaction.forgetThread(session.externalSessionId);
      }
      this.#compaction.forgetAgent(agent.id);
    });
  });

  #deleteBeforeFolder(
    agentId: string,
    failure: AgentRemovalFailed,
  ): Effect.Effect<AgentSummary | null, AgentRemovalFailed> {
    return removalStep(() => this.#hooks.folderProviders(agentId)).pipe(
      Effect.flatMap((providers) =>
        this.#store.deleteAgentBeforeItsFolder(agentId, providers).pipe(toAgentRemovalFailed),
      ),
      Effect.tap(() =>
        Effect.sync(() =>
          this.#logger.info("Deleted an agent whose folder could not be removed now. The folder is removed later.", {
            agentId,
            ...removalErrorCode(failure),
          }),
        ),
      ),
    );
  }

  #refreshQueues(agentIds: readonly string[]): void {
    for (const agentId of agentIds) {
      try {
        this.#hooks.emitQueue(agentId);
      } catch (error) {
        this.#logger.warn("Could not refresh a queue after an agent was deleted.", removalErrorCode(error));
      }
    }
  }

  readonly closeBrowserTabs = Effect.fn("AgentRemoval.closeBrowserTabs")(function* (
    this: AgentRemoval,
    agent: Pick<AgentSummary, "id" | "threadId">,
    reason?: BrowserTabCloseReason,
  ) {
    const owned = this.#browser
      .listTabs()
      .filter((tab) =>
        tab.ownerAgentId
          ? tab.ownerAgentId === agent.id
          : Boolean(agent.threadId && tab.ownerThreadId === agent.threadId),
      );
    let closed = 0;
    for (const tab of owned) {
      const result = yield* Effect.result(this.#browser.close(tab.id, reason).pipe(toAgentRemovalFailed));
      if (Result.isSuccess(result)) closed += 1;
      else this.#logger.warn("Could not close an agent's browser tab.", removalErrorCode(result.failure));
    }
    if (closed > 0) this.#logger.info("Closed an agent's browser tabs.", { agentId: agent.id, count: closed });
  });
}

function logKeptSessionHistory(logger: Logger, outcomes: readonly SessionHistoryOutcome[]): void {
  const kept = new Map<AgentProvider, { sessions: number; code?: string }>();
  for (const outcome of outcomes) {
    if (outcome.deleted) continue;
    const current = kept.get(outcome.provider) ?? { sessions: 0 };
    kept.set(outcome.provider, {
      ...current,
      sessions: current.sessions + 1,
      ...(outcome.code ? { code: outcome.code } : {}),
    });
  }
  for (const [provider, { sessions, code }] of kept)
    logger.warn("Some provider history of a deleted agent or chat stays on this computer.", {
      provider,
      sessions,
      ...(code ? { code } : {}),
    });
}

export class AgentRemovalFailed extends Schema.TaggedError<AgentRemovalFailed>()("AgentRemovalFailed", {
  cause: Schema.Defect(),
}) {}

const { sync: removalStep, rewrap: toAgentRemovalFailed } = causeHelpers(AgentRemovalFailed);

function publicRemovalFailure(failure: AgentRemovalFailed): AgentRemovalFailed {
  if (isDamagedDatabaseCode(removalErrorCode(failure).errcode))
    return new AgentRemovalFailed({ cause: new Error(sourceText("error.agent.deleteDataDamaged")) });
  return failure.cause instanceof AgentFolderNotPermitted || failure.cause instanceof AgentRepairPostponed
    ? failure
    : new AgentRemovalFailed({ cause: new Error(sourceText("error.agent.deleteIncomplete")) });
}

class AgentFolderNotPermitted extends Error {}

class AgentRepairPostponed extends Error {}

const SQLITE_CORRUPT_INDEX = 779;

const isDamagedIndex = (failure: AgentRemovalFailed): boolean =>
  removalErrorCode(failure).errcode === SQLITE_CORRUPT_INDEX;

const isPermissionRefusal = (code: string | undefined): boolean => code === "EACCES" || code === "EPERM";

const leavesFolder = (code: string | undefined): boolean =>
  code === "EBUSY" || code === "ENOTEMPTY" || isPermissionRefusal(code);

export const isFolderAccessRefused = (failure: unknown): boolean => isPermissionRefusal(removalErrorCode(failure).code);

function removalErrorCode(failure: unknown): { code?: string; errcode?: number } {
  let cause = failure;
  for (let depth = 0; depth < 8 && isRecord(cause); depth += 1) {
    const { code, errcode } = cause;
    if (typeof code === "string" && /^[A-Z][A-Z0-9_]{1,40}$/u.test(code))
      return { code, ...(typeof errcode === "number" ? { errcode } : {}) };
    cause = cause.cause;
  }
  return {};
}

export { toAgentRemovalFailed };
