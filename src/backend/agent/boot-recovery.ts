import { sortConversationMessages } from "@openbot/contracts/conversation-order";
import {
  type AgentSummary,
  type AgentTaskOutcome,
  agentProviderDescriptor,
  type ConversationMessage,
  type ConversationSnapshot,
  isAgentAnswer,
  isAgentReport,
  NO_ANSWER_NOTICE_ITEM_TYPE,
  PLAN_CONTINUATION_ITEM_TYPE,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Cause, Clock, Duration, Effect, Exit, Schema } from "effect";
import { type AgentClient, type AgentProvider, MissingPiSessionError, RequestTimeoutError } from "../agent-client";
import type { AgentStore } from "../agent-store";
import { mergeConversationSnapshots } from "../conversation-snapshots";
import { FIRST_RETENTION_PRUNE_CURSOR, type RetentionPruneCursor } from "../database/retention-pruner";
import { withTransaction } from "../database/sqlite-transaction";
import { turnStartedAt } from "../delivery-turn-start";
import { causeHelpers, reportOriginalFailure } from "../effect-boundary";
import { LineTooLongError } from "../jsonl";
import type { DeliveryContext, MailboxStore } from "../mailbox-store";
import type { ProviderSession } from "../openbot-database";
import { codexHomeDirectory } from "../process-confinement";
import { providerSync } from "../provider-client-effects";
import type { ReadProviderHistory } from "../provider-history";
import {
  compactImportedProviderHistory,
  deleteRetiredProviderHistory,
  importProviderHistory,
  retiredSessionNeedsHistoryRead,
} from "../provider-history-import";
import type { RunOutlook } from "../runners/runner-service";
import { shortenDiagnostic } from "../stderr-diagnostics";
import { compactThreadEvents } from "../thread-event-compaction-run";
import { readCodexSessionFiles } from "./codex-session-files";
import type { ConversationRuntime } from "./conversation-runtime";
import { conversationContentSignature } from "./delivery-content";
import { markIncompleteMediaGeneration } from "./image-generation";
import type { MailboxSync } from "./mailbox-sync";
import { nearPaymentText } from "./near-payment-message";
import { earlierPlanOf, type PlanContinuation } from "./plan-continuation";
import { closedQuestionTitle } from "./prompts";
import type { ProviderRuntime } from "./provider-runtime";
import { stopRunningSubagents } from "./subagent-updates";
import { isCodexMissingRollout, isCodexRolloutPending, isTextBeforeWake } from "./thread-items";
import type { ThreadLifecycle } from "./thread-lifecycle";

type UnresolvedDelivery = DeliveryContext["delivery"];

export interface DeliveryLane {
  agentId: string;
  laneId: string | null;
}

interface SessionHistoryRead {
  agent: ReturnType<BootRecovery["threads"]>[number];
  session: ProviderSession;
}

interface CodexSessionOwners {
  readAt: string;
  accountOf(externalSessionId: string): string | null | undefined;
}

interface UnclosedChat {
  delivery: UnresolvedDelivery;
  lane: DeliveryLane;
  threadId: string | null;
  close: Effect.Effect<void, BootRecoveryFailed>;
}

const logger = createOpenBotLogger("provider-history");
const recoveryLogger = createOpenBotLogger("delivery-recovery");
const eventLogger = createOpenBotLogger("thread-event-compaction");
const THREAD_EVENT_COMPACTION_INTERVAL = Duration.hours(6);
const THREAD_EVENT_COMPACTION_START_DELAY = Duration.minutes(1);
const RETENTION_PRUNE_PAUSE = Duration.millis(5);
const RETENTION_PRUNE_REST = 9;
const SEARCH_BACKFILL_BATCH_SIZE = 100;
const SEARCH_BACKFILL_MIN_PAUSE_MS = 25;
const SEARCH_BACKFILL_START_DELAY = Duration.seconds(10);
const SEARCH_BACKFILL_FIRST_RETRY_MS = 1_000;
const SEARCH_BACKFILL_MAX_RETRY_MS = 5 * 60_000;

function expireUnansweredPrompt(message: ConversationMessage): string | undefined {
  const { questionPrompt, uiBlock } = message;
  if (!questionPrompt || questionPrompt.resolution !== null) return undefined;
  const title = closedQuestionTitle(questionPrompt.questions, uiBlock !== undefined);
  questionPrompt.resolution = { status: "expired" };
  if (uiBlock && uiBlock.state.status === "pending") uiBlock.state = { status: "expired" };
  return title;
}

function firstDeliveryId(deliveryId: string, batchIds: ReadonlySet<string> | null): string {
  return [deliveryId, ...(batchIds ?? [])].sort()[0] ?? deliveryId;
}

export interface BootRecoveryHooks {
  executionThreads(): Array<{ id: string; threadId: string; channelId?: string }>;
  taskThreads(): Array<{ id: string; threadId: string }>;
  recoverTaskTurn(threadId: string, turnId: string, outcome: AgentTaskOutcome, startedAt: string | null): void;
  deliveryThreadId(deliveryId: string): string | null;
  recoverRoutineReport(deliveryId: string): Effect.Effect<void>;
  deliverySettled(deliveryId: string, terminal: "completed" | "failed" | "interrupted"): void;
  taskOpen(taskId: string): boolean;
  relayHeldAnswers(deliveryId: string, note: Effect.Effect<void>): Effect.Effect<void>;
  startInProgress(deliveryId: string): boolean;
  retryRecovery(lane: DeliveryLane): void;
  quietRoutineDelivery(deliveryId: string): boolean;
  redact(text: string): string;
  redactModelText(text: string): string;
  quietRunDelivery(deliveryId: string): boolean;
  noUpdateCallTextEndsRun(deliveryId: string): boolean;
  isRoutineThread(threadId: string): boolean;
  threadAgent(agent: AgentSummary, threadId: string | null | undefined): AgentSummary;
  emitError(code: string, error: unknown, agentId?: string): void;
  turnFailed(agentId: string, turnId: string): void;
  continuesAfterProviderExit(agentId: string, turnId: string, deliveryIds: readonly string[]): boolean;
  retriesAfterRestart(deliveryId: string): boolean;
  openRoutineRun(deliveryId: string): boolean;
  runOutlook?(
    agent: AgentSummary,
    threadId: string,
    deliveryIds: readonly string[],
  ): Effect.Effect<RunOutlook, { readonly cause: unknown }>;
  runContinues?(deliveryIds: readonly string[], steeredIds: ReadonlySet<string>): void;
  runAwaitChanged?(): void;
  runLeft?(agent: AgentSummary, deliveryIds: readonly string[]): void;
  startedOnRunner?(agent: AgentSummary, threadId: string): boolean;
  questionsClosed(agentId: string, threadId: string, titles: readonly string[], turnIds: ReadonlySet<string>): void;
}

export interface BootRecoveryOptions {
  store: AgentStore;
  mailbox: MailboxStore;
  providers: ProviderRuntime;
  conversation: ConversationRuntime;
  mailboxSync: MailboxSync;
  threads: ThreadLifecycle;
  planContinuation: PlanContinuation;
  hooks: BootRecoveryHooks;
}

export class BootRecovery {
  readonly #store: AgentStore;
  readonly #mailbox: MailboxStore;
  readonly #providers: ProviderRuntime;
  readonly #conversation: ConversationRuntime;
  readonly #mailboxSync: MailboxSync;
  readonly #threads: ThreadLifecycle;
  readonly #planContinuation: PlanContinuation;
  readonly #hooks: BootRecoveryHooks;
  readonly #orphanedDeliveryIds = new Set<string>();
  readonly #recoveringDeliveryIds = new Set<string>();
  readonly #failedRecoveryIds = new Set<string>();
  readonly #unclosedChats = new Map<string, UnclosedChat>();
  readonly #lostToProviderExit = new Map<string, string | null>();
  readonly #leftToStart = new Set<string>();
  readonly #unreadableHistory = new Set<string>();
  readonly #slowCodexClients = new WeakSet<AgentClient>();
  readonly #restartNoticeThreads = new Set<string>();
  readonly #awaitedRuns = new Set<string>();
  #historyCompacted = false;
  #threadEventsCompacted = false;
  #messageSearchBackfilling = false;

  constructor(options: BootRecoveryOptions) {
    this.#store = options.store;
    this.#mailbox = options.mailbox;
    this.#providers = options.providers;
    this.#conversation = options.conversation;
    this.#mailboxSync = options.mailboxSync;
    this.#threads = options.threads;
    this.#planContinuation = options.planContinuation;
    this.#hooks = options.hooks;
  }

  private threads() {
    const agents = this.#store.list();
    const agentsById = new Map(agents.map((item) => [item.id, item]));
    return [
      ...agents,
      ...this.#hooks.executionThreads().flatMap((context) => {
        const agent = agentsById.get(context.id);
        if (!agent || agent.threadId === context.threadId) return [];
        if (context.channelId) this.#conversation.registerChannelThread(agent.id, context.threadId, context.channelId);
        else this.#conversation.registerExecutionThread(agent.id, context.threadId);
        return [{ ...agent, threadId: context.threadId }];
      }),
      ...this.#hooks.taskThreads().flatMap((context) => {
        const agent = agentsById.get(context.id);
        if (!agent || agent.threadId === context.threadId) return [];
        this.#conversation.registerTaskThread(agent.id, context.threadId);
        return [{ ...agent, threadId: context.threadId }];
      }),
    ];
  }

  #runAgentOf(delivery: UnresolvedDelivery): AgentSummary | undefined {
    const saved = this.#store.list().find((candidate) => candidate.id === delivery.recipientAgentId);
    return saved && this.#hooks.threadAgent(saved, this.#hooks.deliveryThreadId(delivery.id) ?? saved.threadId);
  }

  orphanDeliveriesOf(
    provider: AgentProvider,
    runsOnOwnProcess: (agent: AgentSummary) => boolean,
    lowMemoryStop: string | null = null,
  ): void {
    for (const { delivery } of this.#mailbox.unresolvedDeliveries()) {
      const agent = this.#runAgentOf(delivery);
      if (agent && agent.provider === provider && !runsOnOwnProcess(agent)) {
        this.#orphanForProviderExit(delivery.id, lowMemoryStop);
      }
    }
  }

  orphanDeliveriesOfAgent(
    agentId: string,
    ranOn: (agent: AgentSummary) => boolean,
    lowMemoryStop: string | null = null,
  ): void {
    const saved = this.#store.get(agentId);
    for (const { delivery } of this.#mailbox.unresolvedDeliveries()) {
      if (delivery.recipientAgentId !== agentId) continue;
      if (!saved || ranOn(this.#hooks.threadAgent(saved, this.#hooks.deliveryThreadId(delivery.id))))
        this.#orphanForProviderExit(delivery.id, lowMemoryStop);
    }
  }

  #orphanForProviderExit(deliveryId: string, lowMemoryStop: string | null): void {
    if (this.#orphanedDeliveryIds.has(deliveryId)) return;
    this.#orphanedDeliveryIds.add(deliveryId);
    this.#lostToProviderExit.set(deliveryId, lowMemoryStop);
  }

  forgetRequeuedProviderExit(deliveryId: string): void {
    if (this.#mailbox.getDelivery(deliveryId)?.delivery.status !== "queued") return;
    if (this.#lostToProviderExit.delete(deliveryId)) this.#orphanedDeliveryIds.delete(deliveryId);
  }

  startEnded(deliveryIds: readonly string[], turnRunning: (turnId: string) => boolean): boolean {
    let unsettled = false;
    for (const id of deliveryIds) {
      if (!this.#leftToStart.delete(id)) continue;
      const delivery = this.#mailbox.getDelivery(id)?.delivery;
      if (delivery?.turnId && !turnRunning(delivery.turnId)) unsettled = true;
      else if (this.#lostToProviderExit.delete(id)) this.#orphanedDeliveryIds.delete(id);
    }
    return unsettled;
  }

  #personTurnWithoutAnswer(
    delivery: UnresolvedDelivery,
    agentId: string,
    threadId: string,
    turnId: string,
    batchIds: ReadonlySet<string> | null,
  ): boolean {
    const fromPerson = (context: DeliveryContext | null | undefined) =>
      context?.delivery.sender.kind === "user" && context.channelId === undefined;
    const batch = [...(batchIds ?? [])].map((id) => this.#mailbox.getDelivery(id));
    return (
      fromPerson(this.#mailbox.getDelivery(delivery.id)) &&
      this.#mailbox.findDeliveriesByTurn(agentId, turnId).every(fromPerson) &&
      batch.every(
        (context) =>
          (context?.delivery.status !== "starting" && context?.delivery.status !== "running") || fromPerson(context),
      ) &&
      !this.#answeredTurn(agentId, threadId, turnId)
    );
  }

  #answeredTurn(agentId: string, threadId: string, turnId: string): boolean {
    const agent = this.#store.list().find((candidate) => candidate.id === agentId);
    const writesDuringWork = agent?.provider === "antigravity" || agent?.provider === "codex";
    return this.#conversation
      .ensureSnapshot(agentId, threadId)
      .messages.some(
        (message) =>
          message.turnId === turnId && isAgentAnswer(message) && !(writesDuringWork && isTextBeforeWake(message)),
      );
  }

  isOrphanedDelivery(deliveryId: string): boolean {
    return this.#orphanedDeliveryIds.has(deliveryId);
  }

  waitsAfterProviderExit(deliveryId: string): boolean {
    return this.#orphanedDeliveryIds.has(deliveryId) && this.#lostToProviderExit.has(deliveryId);
  }

  awaitsRecovery(deliveryId: string): boolean {
    return this.#orphanedDeliveryIds.has(deliveryId) || this.#recoveringDeliveryIds.has(deliveryId);
  }

  forgetThread(threadId: string): void {
    for (const [id, chat] of this.#unclosedChats) if (chat.threadId === threadId) this.#unclosedChats.delete(id);
  }

  hasUnfinishedRecovery(lane: DeliveryLane): boolean {
    for (const chat of this.#unclosedChats.values()) if (sameLane(chat.lane, lane)) return true;
    for (const id of this.#orphanedDeliveryIds) {
      const delivery = this.#mailbox.getDelivery(id)?.delivery;
      if (
        delivery &&
        (delivery.status === "starting" || delivery.status === "running") &&
        this.#inLane(delivery, lane) &&
        !this.#hooks.startInProgress(id)
      )
        return true;
    }
    return false;
  }

  #inOwnChatOf(delivery: UnresolvedDelivery, agentId: string): boolean {
    return this.#inLane(delivery, { agentId, laneId: null });
  }

  #inLane(delivery: UnresolvedDelivery, lane: DeliveryLane): boolean {
    return delivery.recipientAgentId === lane.agentId && this.#mailbox.laneIdForDelivery(delivery.id) === lane.laneId;
  }

  #isChannelWork(delivery: UnresolvedDelivery): boolean {
    return this.#mailbox.getDelivery(delivery.id)?.channelId !== undefined;
  }

  #goneProviderOf(delivery: UnresolvedDelivery): AgentProvider | null {
    const agent = this.#runAgentOf(delivery);
    if (
      !agent ||
      !this.#lostToProviderExit.has(delivery.id) ||
      !(this.#isChannelWork(delivery) || (delivery.sender.kind === "user" && this.#inOwnChatOf(delivery, agent.id))) ||
      this.#providers.runsOnOwnProcess(agent) ||
      this.#providers.startsOwnProcess(agent)
    )
      return null;
    const provider = agent.provider;
    return this.#providers.clientFor(provider) === null ? provider : null;
  }

  #personMessageInOwnChat(
    delivery: UnresolvedDelivery,
    agent: Pick<AgentSummary, "id" | "threadId">,
    threadId: string,
  ): boolean {
    return threadId === agent.threadId && this.#inOwnChatOf(delivery, agent.id) && delivery.sender.kind === "user";
  }

  #continuesAfterRestart(
    delivery: UnresolvedDelivery,
    agent: Pick<AgentSummary, "id" | "threadId">,
    threadId: string,
    turnId: string | null,
  ): boolean {
    return (
      this.#personMessageInOwnChat(delivery, agent, threadId) &&
      (turnId === null || !this.#answeredTurn(agent.id, threadId, turnId))
    );
  }

  #restartLine(
    delivery: UnresolvedDelivery,
    agent: Pick<AgentSummary, "id" | "threadId">,
    threadId: string,
    stoppedWorkId: string,
    continues: boolean,
  ): ConversationMessage | null {
    const id = `${stoppedWorkId}:${continues ? "restart-continues" : "stopped"}`;
    if (
      !this.#personMessageInOwnChat(delivery, agent, threadId) ||
      this.#restartNoticeThreads.has(threadId) ||
      this.#conversation.ensureSnapshot(agent.id, threadId).messages.some((message) => message.id === id)
    )
      return null;
    return {
      id,
      author: "system",
      source: "system",
      status: "completed",
      createdAt: new Date().toISOString(),
      itemType: NO_ANSWER_NOTICE_ITEM_TYPE,
      text: sourceText(continues ? "status.agent.restartContinues" : "status.agent.restartStopped"),
    };
  }

  readonly reconcileUnresolvedDeliveries = Effect.fn("BootRecovery.reconcileUnresolvedDeliveries")(function* (
    this: BootRecovery,
    { lane, lostProvider }: { lane?: DeliveryLane; lostProvider?: AgentProvider } = {},
  ) {
    const unresolved = yield* recoveryStep(() => this.#mailbox.unresolvedDeliveries());
    const unresolvedIds = new Set(unresolved.map(({ delivery }) => delivery.id));
    for (const id of this.#orphanedDeliveryIds) {
      if (!unresolvedIds.has(id)) this.#orphanedDeliveryIds.delete(id);
    }
    for (const id of this.#lostToProviderExit.keys()) {
      if (!unresolvedIds.has(id)) this.#lostToProviderExit.delete(id);
    }
    for (const id of this.#failedRecoveryIds) {
      if (!unresolvedIds.has(id) && !this.#unclosedChats.has(id)) this.#failedRecoveryIds.delete(id);
    }
    for (const [id, chat] of this.#unclosedChats)
      if (!this.#store.has(chat.lane.agentId)) this.#unclosedChats.delete(id);
    if (lostProvider === undefined)
      for (const chat of [...this.#unclosedChats.values()])
        if (lane === undefined || sameLane(chat.lane, lane))
          yield* this.#recover(chat.delivery, chat.lane, this.#closeChat(chat.delivery.id));
    const laneOf = (delivery: { id: string; recipientAgentId: string }) =>
      `${delivery.recipientAgentId}\u0000${this.#mailbox.laneIdForDelivery(delivery.id) ?? ""}`;
    const unconfirmedStarts = new Map<string, Set<string>>();
    for (const { delivery } of unresolved) {
      if (delivery.status !== "starting" || delivery.turnId) continue;
      const ids = unconfirmedStarts.get(laneOf(delivery)) ?? new Set<string>();
      unconfirmedStarts.set(laneOf(delivery), ids.add(delivery.id));
    }
    for (const context of unresolved) {
      const { delivery } = context;
      if (lane !== undefined && !this.#inLane(delivery, lane)) continue;
      const goneProvider = this.#goneProviderOf(delivery);
      if (lostProvider !== undefined && goneProvider !== lostProvider) continue;
      if (goneProvider !== null && this.#providers.restartPending(goneProvider)) continue;
      if (this.#failedRecoveryIds.has(delivery.id) && this.#waitsForProvider(delivery)) continue;
      if (this.#lostToProviderExit.has(delivery.id) && this.#hooks.startInProgress(delivery.id)) {
        this.#leftToStart.add(delivery.id);
        continue;
      }
      if (this.#providers.startsLate(this.#runAgentOf(delivery)?.provider ?? "codex")) continue;
      if (!this.#orphanedDeliveryIds.delete(delivery.id)) continue;
      const batchIds = delivery.turnId ? null : (unconfirmedStarts.get(laneOf(delivery)) ?? null);
      yield* this.#recover(
        delivery,
        this.#laneOf(delivery),
        Effect.gen({ self: this }, function* () {
          const outlook = yield* this.#followRun(delivery, batchIds);
          if (outlook === "waits") {
            this.#orphanedDeliveryIds.add(delivery.id);
            return;
          }
          this.#awaitedRuns.delete(delivery.id);
          if (outlook !== "continues") yield* this.#reconcileOrphanedDelivery(context, batchIds, goneProvider === null);
        }),
      );
    }
  });

  readonly #followRun = Effect.fn("BootRecovery.followRun")(function* (
    this: BootRecovery,
    delivery: UnresolvedDelivery,
    batchIds: ReadonlySet<string> | null,
  ) {
    const outlook = this.#hooks.runOutlook;
    if (!outlook || this.#lostToProviderExit.has(delivery.id) || this.#isChannelWork(delivery)) return "none" as const;
    const saved = this.#store.list().find((candidate) => candidate.id === delivery.recipientAgentId);
    const ownThreadId = this.#hooks.deliveryThreadId(delivery.id);
    const threadId = ownThreadId ?? saved?.threadId;
    if (!saved || !threadId) return "none" as const;
    const agent = this.#hooks.threadAgent(saved, threadId);
    const ids = this.#runDeliveries(delivery, batchIds);
    if (delivery.sender.kind === "routine" && ownThreadId === null) {
      this.#hooks.runLeft?.(agent, ids);
      return "none" as const;
    }
    const others = ids.filter((id) => id !== delivery.id && this.#orphanedDeliveryIds.delete(id));
    for (const id of others) this.#recoveringDeliveryIds.add(id);
    const placedOn = outlook(agent, threadId, ids).pipe(
      Effect.map((found) => {
        if (found !== "continues" || this.#hooks.threadAgent(saved, threadId).runnerId === agent.runnerId) return found;
        this.#hooks.runLeft?.(agent, ids);
        return "ended" as const;
      }),
    );
    return yield* this.#followWholeRun(delivery, agent, ids, placedOn).pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          const continues = Exit.isSuccess(exit) && exit.value === "continues";
          for (const id of others) {
            this.#recoveringDeliveryIds.delete(id);
            if (!continues) this.#orphanedDeliveryIds.add(id);
          }
        }),
      ),
    );
  });

  readonly #followWholeRun = Effect.fn("BootRecovery.followWholeRun")(function* <Failure extends { cause: unknown }>(
    this: BootRecovery,
    delivery: UnresolvedDelivery,
    agent: AgentSummary,
    ids: readonly string[],
    outlook: Effect.Effect<RunOutlook, Failure>,
  ) {
    const found = yield* outlook.pipe(toBootRecoveryFailed);
    if (found === "waits") {
      if (this.#awaitedRuns.has(delivery.id)) return found;
      recoveryLogger.info("A message waits for the runner that worked on it.", { agentId: agent.id });
      this.#awaitedRuns.add(delivery.id);
      this.#hooks.runAwaitChanged?.();
      return found;
    }
    if (ids.filter((id) => this.#awaitedRuns.delete(id)).length > 0) this.#hooks.runAwaitChanged?.();
    if (found !== "continues") return found;
    this.#hooks.runContinues?.(ids, new Set(ids.filter((id) => this.#mailbox.steeredIntoOtherWork(id))));
    yield* this.#mailbox.requeueForRun(ids).pipe(toBootRecoveryFailed);
    recoveryLogger.info("A message continues on its runner after a restart.", { agentId: agent.id });
    this.#mailboxSync.emitQueue(agent.id);
    return found;
  });

  #runDeliveries(delivery: UnresolvedDelivery, batchIds: ReadonlySet<string> | null): string[] {
    const { turnId, recipientAgentId } = delivery;
    const inTurn = turnId ? this.#mailbox.findDeliveriesByTurn(recipientAgentId, turnId) : [];
    return [...new Set([delivery.id, ...inTurn.map((context) => context.delivery.id), ...(batchIds ?? [])])];
  }

  noteRunnerWork(): void {
    for (const { delivery } of this.#mailbox.unresolvedDeliveries()) {
      if (!this.#orphanedDeliveryIds.has(delivery.id)) continue;
      if (this.#runAgentOf(delivery)?.runnerId) {
        this.#awaitedRuns.add(delivery.id);
        continue;
      }
      if (this.#isChannelWork(delivery)) continue;
      const saved = this.#store.list().find((candidate) => candidate.id === delivery.recipientAgentId);
      const threadId = this.#hooks.deliveryThreadId(delivery.id) ?? saved?.threadId;
      if (!saved || !threadId) continue;
      if (this.#hooks.startedOnRunner?.(this.#hooks.threadAgent(saved, threadId), threadId))
        this.#awaitedRuns.add(delivery.id);
    }
  }

  lanesAwaitingRunner(): DeliveryLane[] {
    const lanes = new Map<string, DeliveryLane>();
    for (const id of this.#awaitedRuns) {
      const delivery = this.#mailbox.getDelivery(id)?.delivery;
      if (!delivery || (delivery.status !== "starting" && delivery.status !== "running")) {
        this.#awaitedRuns.delete(id);
        continue;
      }
      const lane = this.#laneOf(delivery);
      lanes.set(JSON.stringify([lane.agentId, lane.laneId]), lane);
    }
    return [...lanes.values()];
  }

  #waitsForProvider(delivery: UnresolvedDelivery): boolean {
    const agent = this.#runAgentOf(delivery);
    return (
      agent !== undefined &&
      this.#providers.clientForAgent(agent) === null &&
      this.#providers.restartPending(agent.provider)
    );
  }

  #laneOf(delivery: UnresolvedDelivery): DeliveryLane {
    return { agentId: delivery.recipientAgentId, laneId: this.#mailbox.laneIdForDelivery(delivery.id) };
  }

  #recover(
    delivery: UnresolvedDelivery,
    lane: DeliveryLane,
    recovery: Effect.Effect<void, BootRecoveryFailed>,
  ): Effect.Effect<void, BootRecoveryFailed> {
    return Effect.suspend(() => {
      this.#recoveringDeliveryIds.add(delivery.id);
      return recovery.pipe(
        Effect.tap(() => Effect.sync(() => this.#failedRecoveryIds.delete(delivery.id))),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : reportOriginalFailure(cause, (failure) => {
                const failedBefore = this.#failedRecoveryIds.has(delivery.id);
                this.#failedRecoveryIds.add(delivery.id);
                if (!this.#unclosedChats.has(delivery.id)) this.#orphanedDeliveryIds.add(delivery.id);
                if (failedBefore)
                  recoveryLogger.warn("Could not save the end of a lost message yet.", {
                    agentId: delivery.recipientAgentId,
                    deliveryId: delivery.id,
                    error: toLogValue(failure),
                  });
                else this.#hooks.emitError("delivery_reconcile_failed", failure, delivery.recipientAgentId);
                this.#hooks.retryRecovery(lane);
              }),
        ),
        Effect.ensuring(Effect.sync(() => this.#recoveringDeliveryIds.delete(delivery.id))),
      );
    });
  }

  #emitRequesterQueue(requesterId: string): void {
    try {
      this.#mailboxSync.emitQueue(requesterId);
    } catch (error) {
      this.#hooks.emitError("delivery_reconciliation_pending", error, requesterId);
      this.#mailboxSync.retryDeliveryReconciliation(requesterId);
    }
  }

  #closeChat(id: string): Effect.Effect<void, BootRecoveryFailed> {
    return Effect.suspend(() => {
      const chat = this.#unclosedChats.get(id);
      if (!chat) return Effect.void;
      this.#unclosedChats.delete(id);
      return chat.close.pipe(Effect.tapCause(() => Effect.sync(() => this.#unclosedChats.set(id, chat))));
    });
  }

  readonly #reconcileOrphanedDelivery = Effect.fn("BootRecovery.reconcileOrphanedDelivery")(function* (
    this: BootRecovery,
    { delivery, turnStarts, startingAt, shownAt }: DeliveryContext,
    batchIds: ReadonlySet<string> | null,
    mayContinue: boolean,
  ) {
    const interrupted = {
      terminal: "interrupted" as const,
      reason: "OpenBot restarted before this delivery reached a confirmed terminal state.",
    };
    const recovered = yield* Effect.gen({ self: this }, function* () {
      const { agent, client, session, threadId } = yield* recoveryStep(() => {
        const saved = this.#store.list().find((candidate) => candidate.id === delivery.recipientAgentId);
        const threadId = this.#hooks.deliveryThreadId(delivery.id) ?? saved?.threadId;
        const agent = saved && this.#hooks.threadAgent(saved, threadId);
        const client = agent ? this.#providers.clientForAgent(agent) : null;
        const session = agent && threadId ? this.#store.database.activeProviderSession(threadId, agent.provider) : null;
        return { agent, client, session, threadId };
      });
      if (agent && session && client) {
        const historyKey = historyKeyOf(session);
        if (this.#unreadableHistory.has(historyKey)) return interrupted;
        if (!client.readHistory) return interrupted;
        let recovered: { turnId: string; status?: string } | undefined;
        yield* client
          .readHistory(
            {
              threadId: session.externalSessionId,
              cwd: agent.workspacePath,
              items: delivery.turnId ? "none" : "full",
            },
            (fragment) =>
              providerSync(() => {
                const turnId = fragment.rootTurnId ?? fragment.turnId;
                const matches =
                  turnId === delivery.turnId ||
                  fragment.turnId === delivery.turnId ||
                  fragment.items.some(
                    (item) =>
                      item.type === "userMessage" &&
                      !!item.clientId &&
                      (item.clientId === delivery.id || batchIds?.has(item.clientId) === true),
                  );
                if (matches)
                  recovered = fragment.status === undefined ? { turnId } : { turnId, status: fragment.status };
                return !matches;
              }),
          )
          .pipe(
            Effect.tapError((failure) =>
              Effect.sync(() => {
                if (unreadableHistory(failure)) this.#unreadableHistory.add(historyKey);
              }),
            ),
            toBootRecoveryFailed,
          );
        const turn = recovered ? { id: recovered.turnId, status: recovered.status } : undefined;
        if (turn && !delivery.turnId) {
          yield* this.#mailbox.markRunning(delivery.id, turn.id).pipe(toBootRecoveryFailed);
        }
        if (turn?.status === "completed") {
          if (threadId && delivery.sender.kind === "routine" && this.#hooks.isRoutineThread(threadId)) {
            yield* this.#importSession(agent.id, session, client.readHistory.bind(client), agent.workspacePath).pipe(
              Effect.catch((failure) =>
                Effect.sync(() => {
                  if (!this.#failedRecoveryIds.has(delivery.id))
                    this.#hooks.emitError("provider_history_backfill_pending", failure.cause, agent.id);
                }),
              ),
            );
          }
          return { terminal: "completed" as const, reason: null };
        } else if (turn?.status === "failed") {
          return {
            terminal: "failed" as const,
            reason: sourceText("error.provider.taskTurnEnded", {
              provider: agentProviderDescriptor(agent.provider).displayName,
            }),
          };
        }
      }
      return interrupted;
    }).pipe(Effect.catch(() => Effect.succeed(interrupted)));
    const target = yield* recoveryStep(() => {
      const agent = this.#store.list().find((candidate) => candidate.id === delivery.recipientAgentId);
      const threadId = this.#hooks.deliveryThreadId(delivery.id) ?? agent?.threadId;
      if (!agent || !threadId) return null;
      const recoveryTurnId =
        delivery.turnId ??
        this.#mailbox.getDelivery(delivery.id)?.delivery.turnId ??
        this.#store.database.readConversationRuntime(agent.id, threadId).activeTurnId;
      const streaming = () =>
        this.#store.database
          .readConversationRecoveryMessages(agent.id, threadId)
          .filter((message) => message.turnId === recoveryTurnId && message.status === "streaming");
      return { agent, threadId, turnId: recoveryTurnId, streaming };
    });
    const lane = yield* recoveryStep(() => this.#laneOf(delivery));
    const lowMemoryStop = this.#lostToProviderExit.get(delivery.id) ?? null;
    const cut =
      recovered.terminal === "interrupted" &&
      target?.streaming().some((message) => message.author === "assistant" && message.text.trim() !== "") === true;
    const stoppedBeforeAnswer = yield* recoveryStep(() =>
      !cut &&
      recovered.terminal === "interrupted" &&
      this.#lostToProviderExit.has(delivery.id) &&
      target?.turnId &&
      target.threadId === target.agent.threadId &&
      this.#personTurnWithoutAnswer(delivery, target.agent.id, target.threadId, target.turnId, batchIds)
        ? (lowMemoryStop ??
          sourceText("error.provider.acpProcessStopped", {
            provider: agentProviderDescriptor(target.agent.provider).displayName,
          }))
        : null,
    );
    const ended = cut || stoppedBeforeAnswer !== null;
    const ownChat = ended && target !== null && target.threadId === target.agent.threadId ? target : null;
    const deliveryIds = yield* recoveryStep(() => {
      const ids = new Set([delivery.id]);
      if (!ended || !target?.turnId) return [...ids];
      for (const context of this.#mailbox.findDeliveriesByTurn(target.agent.id, target.turnId))
        ids.add(context.delivery.id);
      for (const id of batchIds ?? []) {
        const status = this.#mailbox.getDelivery(id)?.delivery.status;
        if (status === "starting" || status === "running") ids.add(id);
      }
      return [...ids];
    });
    const continuation = yield* recoveryStep(() => {
      if (
        !mayContinue ||
        !cut ||
        !ownChat?.turnId ||
        !this.#hooks.continuesAfterProviderExit(ownChat.agent.id, ownChat.turnId, deliveryIds)
      )
        return null;
      const { messages } = this.#conversation.ensureSnapshot(ownChat.agent.id, ownChat.threadId);
      return this.#planContinuation.afterProviderExit({
        agentId: ownChat.agent.id,
        taskId: null,
        deliveryIds,
        plan: messages.find((message) => message.id === `${ownChat.turnId}:plan`)?.plan ?? null,
        earlierPlan: earlierPlanOf(messages, ownChat.turnId, (planTurnId) =>
          this.#mailbox.planWaitedForUser(ownChat.agent.id, planTurnId),
        ),
      });
    });
    const { terminal, reason } =
      cut && !continuation
        ? { terminal: "failed" as const, reason: lowMemoryStop ?? sourceText("error.agent.answerCutOff") }
        : stoppedBeforeAnswer !== null
          ? { terminal: "failed" as const, reason: stoppedBeforeAnswer }
          : recovered;
    const routineRetries = yield* recoveryStep(
      () => new Set(deliveryIds.filter((id) => this.#hooks.retriesAfterRestart(id))),
    );
    const stoppedByProviderExit = this.#lostToProviderExit.has(delivery.id);
    const personRetries = yield* recoveryStep(
      () =>
        new Set(
          target && !stoppedByProviderExit
            ? deliveryIds.filter((id) => {
                const context = this.#mailbox.getDelivery(id);
                return (
                  context !== null &&
                  this.#continuesAfterRestart(context.delivery, target.agent, target.threadId, target.turnId ?? null)
                );
              })
            : [],
        ),
    );
    const routineIds = yield* recoveryStep(() => new Set(deliveryIds.filter((id) => this.#hooks.openRoutineRun(id))));
    const routineStopReason =
      terminal !== "interrupted" || target === null || routineIds.size === 0
        ? null
        : stoppedByProviderExit
          ? (lowMemoryStop ??
            sourceText("error.agent.routineProviderStopped", {
              provider: agentProviderDescriptor(target.agent.provider).displayName,
            }))
          : sourceText("error.agent.routineRestarted");
    const requeued = new Set<string>();
    for (const id of deliveryIds) {
      if (continuation && ownChat?.turnId)
        yield* this.#mailbox.requeueForPlan(id, ownChat.turnId).pipe(toBootRecoveryFailed);
      else if (
        terminal === "interrupted" &&
        target !== null &&
        (yield* this.#mailbox
          .requeueAfterRestart(id, routineRetries.has(id), personRetries.has(id))
          .pipe(toBootRecoveryFailed))
      )
        requeued.add(id);
      else
        yield* this.#mailbox
          .markTerminal(id, terminal, routineIds.has(id) && routineStopReason !== null ? routineStopReason : reason)
          .pipe(toBootRecoveryFailed);
      if (id !== delivery.id) this.#orphanedDeliveryIds.delete(id);
      this.#lostToProviderExit.delete(id);
    }
    if (!continuation) {
      for (const id of deliveryIds) {
        if (requeued.has(id)) continue;
        const note = this.#mailbox
          .answerFailedRequest(
            id,
            (taskId) => this.#hooks.taskOpen(taskId),
            (agentId) => this.#store.list().some((agent) => agent.id === agentId),
            true,
          )
          .pipe(
            Effect.catch((failure) =>
              Effect.sync(() => {
                this.#hooks.emitError("failed_request_answer_failed", failure.cause, delivery.recipientAgentId);
                return [];
              }),
            ),
            Effect.flatMap((requesterIds) =>
              Effect.sync(() => {
                for (const requesterId of requesterIds) this.#emitRequesterQueue(requesterId);
              }),
            ),
          );
        yield* this.#hooks.relayHeldAnswers(id, note);
      }
    }
    if (ownChat && !continuation) {
      this.#hooks.emitError("agent_error", reason, ownChat.agent.id);
      if (ownChat.turnId) this.#hooks.turnFailed(ownChat.agent.id, ownChat.turnId);
    }
    let chatSaved = false;
    const saveChat = recoveryStep(() => {
      if (target && !chatSaved) {
        const { agent, threadId } = target;
        const openTurnId = this.#conversation.ensureSnapshot(agent.id, threadId).activeTurnId;
        const activeTurnId =
          this.#failedRecoveryIds.has(delivery.id) && openTurnId !== target.turnId ? openTurnId : null;
        const changedMessages = target.streaming().map((message) => {
          const changed = structuredClone(message);
          changed.status = terminal;
          markIncompleteMediaGeneration(changed, terminal);
          return changed;
        });
        const continuationLine: ConversationMessage | null = continuation
          ? {
              id: `${target.turnId}:plan-continuation`,
              author: "system",
              source: "system",
              status: "completed",
              createdAt: new Date().toISOString(),
              itemType: PLAN_CONTINUATION_ITEM_TYPE,
              text: sourceText("status.agent.providerExitContinues"),
            }
          : null;
        if (this.#conversation.isTaskThread(threadId))
          changedMessages.push(
            ...this.#settledMessages(
              agent.id,
              threadId,
              deliveryIds.filter((id) => !requeued.has(id)),
            ),
          );
        if (continuationLine) changedMessages.push(continuationLine);
        const restartLine =
          !continuation && terminal === "interrupted" && !stoppedByProviderExit
            ? this.#restartLine(
                delivery,
                agent,
                threadId,
                target.turnId ?? firstDeliveryId(delivery.id, batchIds),
                requeued.has(delivery.id),
              )
            : null;
        if (restartLine) changedMessages.push(restartLine);
        const stoppedLineId = `${target.turnId ?? delivery.id}:stopped`;
        const stoppedLine: ConversationMessage | null =
          !continuation &&
          routineStopReason !== null &&
          [...routineIds].some((id) => !requeued.has(id)) &&
          !this.#conversation
            .ensureSnapshot(agent.id, threadId)
            .messages.some((message) => message.id === stoppedLineId)
            ? {
                id: stoppedLineId,
                ...(target.turnId ? { turnId: target.turnId } : {}),
                author: "system",
                source: "system",
                status: "completed",
                createdAt: new Date().toISOString(),
                itemType: NO_ANSWER_NOTICE_ITEM_TYPE,
                text: routineStopReason,
              }
            : null;
        if (stoppedLine) changedMessages.push(stoppedLine);
        const revision = this.#persistRecoveredTurn({
          agentId: agent.id,
          threadId,
          activeTurnId,
          changedMessages,
          eventType: "turn.reconciled-after-restart",
          detail: {
            turnId: this.#conversation.isTaskThread(threadId) ? target.turnId : delivery.turnId,
            status: terminal,
          },
          pending: Boolean(continuation) || requeued.has(delivery.id),
          startedAt:
            turnStartedAt(turnStarts, target.turnId).turnStartedAt ?? startingAt ?? shownAt ?? delivery.createdAt,
        });
        if (restartLine) this.#restartNoticeThreads.add(threadId);
        const snapshot = structuredClone(this.#conversation.ensureSnapshot(agent.id, threadId));
        const changedById = new Map(changedMessages.map((message) => [message.id, message]));
        snapshot.messages = snapshot.messages.map((message) => changedById.get(message.id) ?? message);
        if (continuationLine) snapshot.messages.push(continuationLine);
        if (restartLine) snapshot.messages.push(restartLine);
        if (stoppedLine) snapshot.messages.push(stoppedLine);
        sortConversationMessages(snapshot.messages);
        snapshot.activeTurnId = activeTurnId;
        snapshot.revision = revision;
        this.#conversation.setSnapshot(agent.id, snapshot);
        chatSaved = true;
        this.#conversation.publishConversation(snapshot);
      }
    });
    const announceEnd = recoveryStep(() => {
      this.#mailboxSync.emitQueue(delivery.recipientAgentId);
      if (!continuation) for (const id of deliveryIds) if (!requeued.has(id)) this.#hooks.deliverySettled(id, terminal);
    });
    const close = saveChat.pipe(
      Effect.andThen(
        terminal === "completed" && delivery.sender.kind === "routine"
          ? this.#hooks.recoverRoutineReport(delivery.id)
          : Effect.void,
      ),
      Effect.andThen(announceEnd),
    );
    this.#unclosedChats.set(delivery.id, { delivery, lane, threadId: target?.threadId ?? null, close });
    yield* this.#closeChat(delivery.id);
  });

  #settledMessages(agentId: string, threadId: string, deliveryIds: readonly string[]): ConversationMessage[] {
    const messages = this.#store.database.readConversationMessages(agentId, threadId, deliveryIds);
    const snapshot: ConversationSnapshot = { agentId, threadId, activeTurnId: null, revision: 0, messages };
    for (const id of deliveryIds) this.#mailboxSync.syncDeliveryMessage(snapshot, id);
    return snapshot.messages;
  }

  #persistRecoveredTurn(input: {
    agentId: string;
    threadId: string;
    activeTurnId: string | null;
    changedMessages: ConversationMessage[];
    eventType: "turn.reconciled-after-restart" | "turn.interrupted-by-restart";
    detail: { turnId: string | null; status?: AgentTaskOutcome };
    pending: boolean;
    startedAt?: string;
  }): number {
    const { pending, startedAt, ...changes } = input;
    const { turnId, status = "interrupted" } = changes.detail;
    const database = this.#store.database;
    const save = () => database.persistConversationChanges(changes);
    if (pending || !turnId || !this.#conversation.isTaskThread(changes.threadId)) return save();
    return withTransaction(database.connection, () => {
      const revision = save();
      this.#hooks.recoverTaskTurn(changes.threadId, turnId, status, startedAt ?? null);
      return revision;
    });
  }

  recoverPersistedTurns(): void {
    const deliveryTurnIds = new Set<string>();
    for (const { delivery } of this.#mailbox.unresolvedDeliveries()) {
      this.#orphanedDeliveryIds.add(delivery.id);
      if (delivery.turnId) deliveryTurnIds.add(delivery.turnId);
    }
    const activeThreads = this.#store.database.readActiveThreadTurns();
    const recoveryMessages = this.#store.database.readAllConversationRecoveryMessages();
    const runningTurns = this.#store.database.readRunningTurnIds();
    for (const agent of this.threads()) {
      if (!agent.threadId) continue;
      const active = activeThreads.get(agent.threadId);
      const turnId = active?.agentId === agent.id ? active.activeTurnId : null;
      const staleTurns = (runningTurns.get(agent.threadId) ?? []).filter((candidate) => candidate !== turnId);
      const recoveryEntry = recoveryMessages.get(agent.threadId);
      const persistedRecovery = recoveryEntry?.agentId === agent.id ? recoveryEntry.messages : [];
      if (turnId === null && persistedRecovery.length === 0 && staleTurns.length === 0) continue;
      const closedQuestions: string[] = [];
      const questionTurnIds = new Set<string>();
      const changedMessages = persistedRecovery.flatMap((message) => {
        const changed = structuredClone(message);
        const title = expireUnansweredPrompt(changed);
        if (title !== undefined) closedQuestions.push(title);
        if (title !== undefined && changed.turnId) questionTurnIds.add(changed.turnId);
        const paymentLost = changed.nearPayment?.state === "sending";
        if (changed.nearPayment && paymentLost) {
          changed.nearPayment.state = "uncertain";
          changed.nearPayment.detail = sourceText("error.connector.nearUncertain");
          changed.text = nearPaymentText(changed.nearPayment);
        }
        const settledByDelivery =
          changed.turnId !== undefined && changed.turnId !== turnId && deliveryTurnIds.has(changed.turnId);
        if (changed.status === "streaming" && !settledByDelivery) {
          changed.status = "interrupted";
          markIncompleteMediaGeneration(changed, "interrupted");
        }
        const stopped = stopRunningSubagents(changed.subagents, new Date().toISOString(), { background: true });
        return stopped ||
          paymentLost ||
          changed.questionPrompt?.resolution?.status === "expired" ||
          changed.status === "interrupted"
          ? [changed]
          : [];
      });
      if (turnId === null && !changedMessages.length && !staleTurns.length) continue;
      const revision = this.#persistRecoveredTurn({
        agentId: agent.id,
        threadId: agent.threadId,
        activeTurnId: null,
        changedMessages,
        eventType: "turn.interrupted-by-restart",
        detail: { turnId },
        pending: turnId !== null && deliveryTurnIds.has(turnId),
      });
      const snapshot = structuredClone(this.#conversation.ensureSnapshot(agent.id, agent.threadId));
      const changedById = new Map(changedMessages.map((message) => [message.id, message]));
      snapshot.messages = snapshot.messages.map((message) => changedById.get(message.id) ?? message);
      snapshot.activeTurnId = null;
      snapshot.revision = revision;
      this.#conversation.setSnapshot(agent.id, snapshot);
      this.#hooks.questionsClosed(agent.id, agent.threadId, closedQuestions, questionTurnIds);
    }
  }

  readonly backfillProviderHistory = Effect.fn("BootRecovery.backfillProviderHistory")(function* (this: BootRecovery) {
    const addedAccountReads = new Map<string, SessionHistoryRead[]>();
    let codexOwners: CodexSessionOwners | null = null;
    const { threads, candidateThreads } = yield* recoveryStep(() => ({
      threads: this.threads(),
      candidateThreads: this.#store.database.threadIdsNeedingHistoryBackfill(),
    }));
    for (const agent of threads) {
      const publicThreadId = agent.threadId;
      if (!publicThreadId || !candidateThreads.has(publicThreadId)) continue;
      const sessions = this.#store.database.listProviderSessions(publicThreadId);
      if (sessions.length === 0) continue;
      const active = sessions.findLast((session) => session.state === "active" && session.provider === agent.provider);
      for (const session of sessions) {
        if (
          session.state === "inactive" &&
          !retiredSessionNeedsHistoryRead(this.#store.database.providerHistoryImport(session.id), session.updatedAt)
        )
          continue;
        const current = session.externalSessionId === active?.externalSessionId;
        const client = current
          ? this.#providers.historyClientForAgent(this.#hooks.threadAgent(agent, publicThreadId))
          : this.#providers.clientFor(session.provider);
        if (!client || this.#unreadableHistory.has(historyKeyOf(session))) continue;
        if (!current && session.provider === "codex") {
          codexOwners ??= yield* this.#codexSessionOwners();
          const owner = codexOwners.accountOf(session.externalSessionId);
          if (owner === undefined) {
            if (session.updatedAt < codexOwners.readAt) this.#unreadableHistory.add(historyKeyOf(session));
            continue;
          }
          if (owner !== null) {
            addedAccountReads.set(owner, [...(addedAccountReads.get(owner) ?? []), { agent, session }]);
            continue;
          }
        }
        yield* this.#readSessionHistory({ agent, session }, client, current);
      }
    }
    for (const [accountId, reads] of addedAccountReads) yield* this.#readAddedAccountHistory(accountId, reads);
  });

  readonly #codexSessionOwners = Effect.fn("BootRecovery.codexSessionOwners")(function* (this: BootRecovery) {
    const readAt = new Date().toISOString();
    const accounts = yield* Effect.forEach(this.#providers.sessionHistoryAccounts("codex"), (account) =>
      readCodexSessionFiles(codexHomeDirectory(account.environment)).pipe(
        Effect.map((files) => ({ accountId: account.accountId, ...files })),
      ),
    );
    const accountOf = (externalSessionId: string): string | null | undefined => {
      const owners = accounts.filter(({ sessionIds }) => sessionIds.has(externalSessionId));
      if (owners.some(({ accountId }) => accountId === null)) return null;
      if (owners.length > 0) return owners.length === 1 ? owners[0]?.accountId : undefined;
      return accounts.some(({ accountId, complete }) => accountId === null && !complete) ? null : undefined;
    };
    return { readAt, accountOf } satisfies CodexSessionOwners;
  });

  readonly #readAddedAccountHistory = Effect.fn("BootRecovery.readAddedAccountHistory")(function* (
    this: BootRecovery,
    accountId: string,
    reads: readonly SessionHistoryRead[],
  ) {
    yield* this.#providers
      .withAccountHistoryClient("codex", accountId, (client) =>
        Effect.forEach(
          reads,
          (read) =>
            Effect.suspend(() => {
              const kept = this.#store.database
                .listProviderSessions(read.session.threadId)
                .some(({ id }) => id === read.session.id);
              return kept && client.running && !this.#slowCodexClients.has(client)
                ? this.#readSessionHistory(read, client, false)
                : Effect.void;
            }),
          { discard: true },
        ),
      )
      .pipe(
        Effect.catch((failure) =>
          Effect.sync(() => {
            for (const { session } of reads) this.#unreadableHistory.add(historyKeyOf(session));
            logger.warn("An added account did not start for a history read.", {
              provider: "codex",
              sessions: reads.length,
              message: this.#failureText(failure.cause),
            });
          }),
        ),
      );
  });

  #failureText(cause: unknown): string {
    return shortenDiagnostic(this.#hooks.redact(cause instanceof Error ? cause.message : String(cause)));
  }

  #readSessionHistory(
    { agent, session }: SessionHistoryRead,
    client: AgentClient,
    current: boolean,
  ): Effect.Effect<void> {
    if (this.#slowCodexClients.has(client)) return Effect.void;
    return Effect.gen({ self: this }, function* () {
      const params = current
        ? yield* this.#threads.threadParams(agent, client, session.externalSessionId).pipe(toBootRecoveryFailed)
        : { threadId: session.externalSessionId };
      const readHistory = client.readHistory?.bind(client);
      if (!readHistory) return;
      yield* this.#importSession(
        agent.id,
        session,
        (request, consume) => readHistory({ ...request, background: true }, consume),
        "cwd" in params && typeof params.cwd === "string" ? params.cwd : agent.workspacePath,
      );
      yield* recoveryStep(() => this.refreshBackfilledConversation(agent.id, session.threadId));
    }).pipe(
      Effect.catch((failure) =>
        Effect.sync(() => {
          if (session.state === "inactive" || unreadableHistory(failure))
            this.#unreadableHistory.add(historyKeyOf(session));
          try {
            this.refreshBackfilledConversation(agent.id, session.threadId);
          } catch (refreshFailure) {
            this.#hooks.emitError("provider_history_backfill_pending", refreshFailure, agent.id);
          }
          if (containsCause(failure, (cause) => cause instanceof RequestTimeoutError)) {
            logger.warn("A provider history read timed out.", { provider: session.provider, agentId: agent.id });
            if (client.provider === "codex") this.#slowCodexClients.add(client);
            return;
          }
          if (client.provider === "codex" && !client.running) {
            logger.warn("Codex stopped during a history read.", { agentId: agent.id });
            return;
          }
          if (containsCause(failure, (cause) => missingHistory(cause) || isCodexRolloutPending(cause))) return;
          if (session.state === "inactive") {
            logger.warn("A retired provider history read failed.", {
              provider: session.provider,
              agentId: agent.id,
              message: this.#failureText(failure.cause),
            });
            return;
          }
          this.#hooks.emitError("provider_history_backfill_pending", failure.cause, agent.id);
        }),
      ),
    );
  }

  readonly compactImportedHistory = Effect.fn("BootRecovery.compactImportedHistory")(function* (this: BootRecovery) {
    if (this.#historyCompacted) return;
    this.#historyCompacted = true;
    yield* compactImportedProviderHistory(this.#store.database).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          if (result.rows > 0) logger.info("Compacted imported provider history.", toLogValue(result));
        }),
      ),
      Effect.catch((failure) =>
        Effect.sync(() => {
          this.#historyCompacted = false;
          logger.warn("Could not compact imported provider history.", toLogValue(failure.cause));
        }),
      ),
    );
  });

  compactThreadEvents(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#threadEventsCompacted) return Effect.void;
      this.#threadEventsCompacted = true;
      return Effect.sleep(THREAD_EVENT_COMPACTION_START_DELAY).pipe(
        Effect.andThen(
          this.#compactThreadEventsOnce().pipe(
            Effect.andThen(Effect.sleep(THREAD_EVENT_COMPACTION_INTERVAL)),
            Effect.forever,
          ),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            this.#threadEventsCompacted = false;
          }),
        ),
      );
    });
  }

  backfillMessageSearch(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#messageSearchBackfilling) return Effect.void;
      this.#messageSearchBackfilling = true;
      return Effect.sleep(SEARCH_BACKFILL_START_DELAY).pipe(
        Effect.andThen(this.#backfillMessageSearchUntilReady()),
        Effect.ensuring(
          Effect.sync(() => {
            this.#messageSearchBackfilling = false;
          }),
        ),
      );
    });
  }

  readonly #backfillMessageSearchUntilReady = Effect.fn("BootRecovery.backfillMessageSearch")(function* (
    this: BootRecovery,
  ) {
    let totalIndexed = 0;
    let retryMs = SEARCH_BACKFILL_FIRST_RETRY_MS;
    for (;;) {
      const batchStarted = performance.now();
      const batch = yield* Effect.sync(() => {
        try {
          const indexed = this.#store.database.backfillMessageSearchBatch(SEARCH_BACKFILL_BATCH_SIZE);
          return {
            indexed,
            ready: indexed < SEARCH_BACKFILL_BATCH_SIZE && this.#store.database.isMessageSearchReady(),
          };
        } catch (error) {
          eventLogger.warn("Could not backfill message search index.", {
            name: error instanceof Error ? error.name : typeof error,
            retryMs,
          });
          return null;
        }
      });
      if (batch === null) {
        yield* Effect.sleep(Duration.millis(retryMs));
        retryMs = Math.min(retryMs * 2, SEARCH_BACKFILL_MAX_RETRY_MS);
        continue;
      }
      retryMs = SEARCH_BACKFILL_FIRST_RETRY_MS;
      totalIndexed += batch.indexed;
      if (batch.ready) break;
      const pauseMs = Math.max(SEARCH_BACKFILL_MIN_PAUSE_MS, Math.ceil(performance.now() - batchStarted));
      yield* Effect.sleep(Duration.millis(pauseMs));
    }
    if (totalIndexed > 0) eventLogger.info("Backfilled message search index.", { totalIndexed });
  });

  readonly #pruneRetention = Effect.fn("BootRecovery.pruneRetention")(function* (this: BootRecovery) {
    const pruned = { threadActivitiesRemoved: 0, syncTombstonesRemoved: 0 };
    let cursor: RetentionPruneCursor | null = FIRST_RETENTION_PRUNE_CURSOR;
    while (cursor) {
      const from: RetentionPruneCursor = cursor;
      const started = yield* Clock.monotonicTimeNanos;
      const batch = yield* Effect.sync(() => {
        try {
          return this.#store.database.pruneRetentionBatch(from);
        } catch (error) {
          eventLogger.warn("Could not prune old database retention records.", {
            name: error instanceof Error ? error.name : typeof error,
          });
          return null;
        }
      });
      if (!batch) return;
      pruned.threadActivitiesRemoved += batch.threadActivitiesRemoved;
      pruned.syncTombstonesRemoved += batch.syncTombstonesRemoved;
      cursor = batch.next;
      const worked = Duration.nanos((yield* Clock.monotonicTimeNanos) - started);
      if (cursor)
        yield* Effect.sleep(Duration.max(RETENTION_PRUNE_PAUSE, Duration.times(worked, RETENTION_PRUNE_REST)));
    }
    if (pruned.threadActivitiesRemoved > 0 || pruned.syncTombstonesRemoved > 0)
      eventLogger.info("Pruned old database retention records.", toLogValue(pruned));
  });

  readonly #deleteRetiredHistory = Effect.fn("BootRecovery.deleteRetiredHistory")(function* (this: BootRecovery) {
    const database = this.#store.database;
    yield* deleteRetiredProviderHistory(database, ({ sessionId, threadId }) =>
      Effect.gen({ self: this }, function* () {
        const sessions = yield* recoveryStep(() => database.listProviderSessions(threadId));
        const session = sessions.find((one) => one.id === sessionId);
        return session !== undefined && (yield* this.#threads.capturedWorkSteps(session)) !== null;
      }),
    ).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          if (result.rows > 0) logger.info("Deleted the history copy of ended provider sessions.", toLogValue(result));
        }),
      ),
      Effect.catch((failure) =>
        Effect.sync(() => {
          logger.warn("Could not delete the history copy of ended provider sessions.", toLogValue(failure.cause));
        }),
      ),
    );
  });

  readonly #compactThreadEventsOnce = Effect.fn("BootRecovery.compactThreadEvents")(function* (this: BootRecovery) {
    yield* this.#deleteRetiredHistory();
    yield* this.#pruneRetention();
    yield* compactThreadEvents(this.#store.database).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          if (result.rewritten > 0 || result.deleted > 0 || Object.keys(result.failedThreads).length > 0)
            eventLogger.info("Compacted old thread events.", toLogValue(result));
        }),
      ),
      Effect.catch((failure) =>
        Effect.sync(() => {
          const cause = failure.cause;
          eventLogger.warn("Could not compact old thread events.", {
            name: cause instanceof Error ? cause.name : typeof cause,
          });
        }),
      ),
    );
  });

  #importSession(agentId: string, session: ProviderSession, readHistory: ReadProviderHistory, cwd: string) {
    const publicThreadId = session.threadId;
    return importProviderHistory({
      database: this.#store.database,
      readHistory,
      sessionId: session.id,
      provider: session.provider,
      externalSessionId: session.externalSessionId,
      agentId: agentId,
      publicThreadId,
      cwd,
      retired: session.state === "inactive",
      findDelivery: (deliveryId) => this.#mailbox.deliveryForProviderMessage(agentId, deliveryId),
      findMessageDelivery: (messageId) => this.#mailbox.deliveryForMessage(messageId, agentId),
      redactModelText: (text) => this.#hooks.redactModelText(text),
      quietRoutineDelivery: (deliveryId) => this.#hooks.quietRoutineDelivery(deliveryId),
      noUpdateCallTextEndsRun: (deliveryId) => this.#hooks.noUpdateCallTextEndsRun(deliveryId),
      quietTeammateThread:
        !this.#conversation.isExecutionThread(publicThreadId) || this.#hooks.isRoutineThread(publicThreadId),
      routineThread: this.#hooks.isRoutineThread(publicThreadId),
      continuesQuietRun: (delivery) => {
        const run = isAgentReport(delivery) ? this.#mailbox.routineDeliveryOfAnswer(delivery) : null;
        return run !== null && this.#hooks.quietRunDelivery(run.delivery.id);
      },
      skippableTaskReport: (deliveryId) => this.#mailbox.isSkippableTaskReport(deliveryId),
      requestAnswered: (deliveryId) =>
        this.#mailbox.hasOwnReplyFrom(deliveryId) || this.#mailbox.hasSentResultFor(deliveryId),
      requestReplied: (deliveryId) => this.#mailbox.hasOwnReplyFrom(deliveryId),
      followsUpOwnAnswer: (delivery) => this.#mailbox.followsUpOwnAnswer(delivery),
    }).pipe(toBootRecoveryFailed);
  }

  refreshBackfilledConversation(agentId: string, threadId: string): void {
    const persisted = this.#store.database.readLatestConversation(agentId, threadId);
    const loaded = () =>
      this.#conversation.isExecutionThread(threadId)
        ? this.#conversation.loadedExecutionSnapshot(threadId)
        : this.#conversation.loadedSnapshot(agentId);
    const live = loaded();
    const next =
      live?.activeTurnId && live.threadId === threadId ? mergeConversationSnapshots(persisted, live) : persisted;
    const previousSignature = live ? conversationContentSignature(live) : null;
    this.#conversation.setSnapshot(agentId, next);
    const published = loaded() ?? next;
    const signature = conversationContentSignature(published);
    if (!live || signature !== previousSignature) this.#conversation.publishConversation(published, signature);
  }
}

class BootRecoveryFailed extends Schema.TaggedError<BootRecoveryFailed>()("BootRecoveryFailed", {
  cause: Schema.Defect(),
}) {}

const { sync: recoveryStep, rewrap: toBootRecoveryFailed } = causeHelpers(BootRecoveryFailed);

function historyKeyOf(session: ProviderSession): string {
  return `${session.provider}:${session.externalSessionId}`;
}

function sameLane(left: DeliveryLane, right: DeliveryLane): boolean {
  return left.agentId === right.agentId && left.laneId === right.laneId;
}

function unreadableHistory(failure: unknown): boolean {
  return containsCause(failure, (cause) => cause instanceof LineTooLongError || missingHistory(cause));
}

function missingHistory(cause: unknown): boolean {
  return isCodexMissingRollout(cause) || cause instanceof MissingPiSessionError;
}

function containsCause(value: unknown, matches: (cause: unknown) => boolean): boolean {
  const seen = new Set<unknown>();
  let current = value;
  while (current && (typeof current === "object" || typeof current === "function") && !seen.has(current)) {
    seen.add(current);
    if (matches(current)) return true;
    current = "cause" in current && typeof current === "object" ? current.cause : undefined;
  }
  return false;
}
