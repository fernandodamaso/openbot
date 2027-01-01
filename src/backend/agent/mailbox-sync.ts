import { isDeepStrictEqual } from "node:util";
import { sortConversationMessages } from "@openbot/contracts/conversation-order";
import {
  type AgentEvent,
  type AgentSummary,
  type ConversationMessage,
  type ConversationPage,
  type ConversationSnapshot,
  modelSwitchReason,
  type QueueChannelRequest,
  type QueueDeliveryStatus,
  type QueueHold,
  type QueueSnapshot,
} from "@openbot/contracts/ipc";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, type Scope } from "effect";
import { isMailboxMessageCopy } from "../conversation-snapshots";
import { withoutQueuePositions } from "../database/conversation-writer";
import { databaseRow } from "../database/database-rows";
import { cachedStatement } from "../database/statement-cache";
import { turnStartedAt } from "../delivery-turn-start";
import type { MailboxStore } from "../mailbox-store";
import type { OpenBotDatabase } from "../openbot-database";
import type { ConversationRuntime } from "./conversation-runtime";
import { conversationContentSignature } from "./delivery-content";
import type { RoutineScheduler } from "./routine-scheduler";

const logger = createOpenBotLogger("mailbox-sync");
const OPEN_STATUSES: ReadonlySet<QueueDeliveryStatus> = new Set(["queued", "starting", "running"]);

interface ReconciledThreadKey {
  readonly threadId: string;
  readonly revision: number;
  readonly messageChangeSequence: number | null;
  readonly mailboxGeneration: number;
  readonly hadMailboxActivity: boolean;
  readonly live: WeakRef<ConversationSnapshot> | undefined;
  readonly liveRevision: number | undefined;
  readonly liveMessageCount: number | undefined;
}

export interface MailboxSyncHooks {
  emit(event: AgentEvent): void;
  emitError(code: string, error: unknown, agentId?: string): void;
  queueHold(agentId: string): QueueHold | null;
  channelRequests(agentId: string): QueueChannelRequest[];
  threadRequestsChanged(agentId: string): void;
  agentExists(agentId: string): boolean;
}

export interface MailboxSyncOptions {
  database: OpenBotDatabase;
  mailbox: MailboxStore;
  conversation: ConversationRuntime;
  routines: RoutineScheduler;
  scope: () => Scope.Scope;
  hooks: MailboxSyncHooks;
}

export class MailboxSync {
  readonly #database: OpenBotDatabase;
  readonly #mailbox: MailboxStore;
  readonly #conversation: ConversationRuntime;
  readonly #routines: RoutineScheduler;
  readonly #scope: () => Scope.Scope;
  readonly #hooks: MailboxSyncHooks;
  #threadRequests = new Map<string, string>();
  readonly #refreshedRequests = new Map<string, Map<string, string>>();
  readonly #reconciledThreads = new Map<string, ReconciledThreadKey>();

  constructor(options: MailboxSyncOptions) {
    this.#database = options.database;
    this.#mailbox = options.mailbox;
    this.#conversation = options.conversation;
    this.#routines = options.routines;
    this.#scope = options.scope;
    this.#hooks = options.hooks;
  }

  syncDeliveryMessage(snapshot: ConversationSnapshot, deliveryId: string): void {
    const context = this.#mailbox.getDelivery(deliveryId);
    const index = snapshot.messages.findIndex((candidate) => candidate.id === deliveryId);
    const message = index === -1 ? undefined : snapshot.messages[index];
    if (!context || !message) return;
    const nextMessage: ConversationMessage = { ...message };
    const turnId =
      context.planContinuation?.turnIds[0] ??
      context.resumeAfterUsageLimit?.previousTurnIds[0] ??
      (context.delivery.sender.kind === "user" ? context.restartedTurnId : undefined) ??
      context.delivery.turnId;
    if (turnId === null) delete nextMessage.turnId;
    else nextMessage.turnId = turnId;
    const started = turnStartedAt(context.turnStarts, turnId).turnStartedAt;
    if (started === undefined) delete nextMessage.turnStartedAt;
    else nextMessage.turnStartedAt = started;
    if (turnId !== null && turnId !== deliveryId) {
      for (let noteIndex = 0; noteIndex < snapshot.messages.length; noteIndex += 1) {
        const note = snapshot.messages[noteIndex];
        if (note && note.turnId === deliveryId && modelSwitchReason(note) !== null)
          snapshot.messages[noteIndex] = { ...note, turnId };
      }
    }
    const { shownAt } = context;
    if (shownAt !== undefined && shownAt > nextMessage.createdAt) nextMessage.createdAt = shownAt;
    const status = context.continuesAnswered ? "completed" : context.delivery.status;
    if (shownAt === undefined && returnsToQueue(nextMessage, status))
      nextMessage.createdAt = context.delivery.createdAt;
    nextMessage.delivery = {
      id: context.delivery.id,
      status,
      position: context.delivery.position,
    };
    snapshot.messages[index] = nextMessage;
  }

  syncMailboxMessages(snapshot: ConversationSnapshot): void {
    if (this.#conversation.isExecutionThread(snapshot.threadId)) return;
    const fromCreatedAt = snapshot.messages[0]?.createdAt;
    const mailboxCopies = this.#mailbox.conversationMessages(
      snapshot.agentId,
      fromCreatedAt === undefined ? {} : { fromCreatedAt },
    );
    const deleted = snapshot.threadId
      ? this.#database.deletedConversationMessageIds(snapshot.threadId)
      : new Set<string>();
    const incomingMailboxMessages =
      deleted.size === 0 ? mailboxCopies : mailboxCopies.filter((message) => !deleted.has(message.id));
    const incomingMessages = new Map(
      mailboxCopies.flatMap((message) =>
        message.exchange?.direction === "incoming" ? [[message.exchange.messageId, message] as const] : [],
      ),
    );
    for (let index = snapshot.messages.length - 1; index >= 0; index--) {
      const message = snapshot.messages[index];
      if (message && isMailboxMessageCopy(message, incomingMessages)) snapshot.messages.splice(index, 1);
    }
    const indexes = new Map(snapshot.messages.map((message, index) => [message.id, index]));
    for (const mailboxMessage of incomingMailboxMessages) {
      const index = indexes.get(mailboxMessage.id);
      const placed = index === undefined ? undefined : snapshot.messages[index];
      if (index !== undefined && placed) snapshot.messages[index] = keepPlacedTime(placed, mailboxMessage);
      else {
        indexes.set(mailboxMessage.id, snapshot.messages.length);
        snapshot.messages.push(mailboxMessage);
      }
    }
    const read = new Set(mailboxCopies.map((message) => message.id));
    for (let index = 0; index < snapshot.messages.length; index += 1) {
      const message = snapshot.messages[index];
      if (!message || read.has(message.id)) continue;
      const refreshed = this.#refreshOpenRequest(message);
      if (refreshed !== message) snapshot.messages[index] = refreshed;
    }
    const reactions = this.#mailbox.reactionsFor(snapshot.agentId);
    for (let index = 0; index < snapshot.messages.length; index += 1) {
      const message = snapshot.messages[index];
      if (!message) continue;
      const next = reactions.get(message.id) ?? EMPTY_REACTIONS;
      const nextReaction = next.find((reaction) => reaction.actor.kind === "user")?.emoji ?? null;
      const reactionsChanged = !sameReactions(message.reactions, next);
      if (reactionsChanged || message.reaction !== nextReaction) {
        snapshot.messages[index] = {
          ...message,
          ...(reactionsChanged ? { reactions: [...next] } : {}),
          reaction: nextReaction,
        };
      }
    }
    sortConversationMessages(snapshot.messages);
  }

  #refreshOpenRequest(message: ConversationMessage): ConversationMessage {
    const exchange = message.exchange;
    if (exchange?.direction !== "outgoing" || !exchange.deliveries.some(({ status }) => OPEN_STATUSES.has(status)))
      return message;
    return {
      ...message,
      exchange: {
        ...exchange,
        deliveries: exchange.deliveries.map((delivery) => {
          const current = this.#mailbox.getDelivery(delivery.id)?.delivery;
          if (!current)
            return OPEN_STATUSES.has(delivery.status) && !this.#hooks.agentExists(delivery.recipientAgentId)
              ? { ...delivery, status: "cancelled", position: null }
              : delivery;
          return {
            ...delivery,
            status: this.#mailbox.outgoingRequestStatus(current, exchange.expectsReply !== false),
            position: current.position,
            error: current.error,
          };
        }),
      },
    };
  }

  #emitThreadRequests(): void {
    const requests = new Map<string, string>();
    for (const request of this.#mailbox.awaitedThreadRequests()) {
      const key = `${request.deliveryId}:${request.status};`;
      requests.set(request.senderAgentId, (requests.get(request.senderAgentId) ?? "") + key);
    }
    const before = this.#threadRequests;
    this.#threadRequests = requests;
    for (const agentId of new Set([...before.keys(), ...requests.keys()]))
      if (before.get(agentId) !== requests.get(agentId)) this.#hooks.threadRequestsChanged(agentId);
  }

  refreshPage(page: Pick<ConversationPage, "agentId" | "threadId" | "activeTurnId" | "revision" | "messages">): void {
    const stored = new Map(page.messages.map((message) => [message.id, { ...message }]));
    for (let index = 0; index < page.messages.length; index += 1) {
      const message = page.messages[index];
      if (!message) continue;
      const refreshed = this.#refreshOpenRequest(message);
      if (refreshed !== message) page.messages[index] = refreshed;
    }
    const refreshed = page.messages.filter((message) => message.exchange !== stored.get(message.id)?.exchange);
    const changedMessages =
      page.threadId && refreshed.length > 0
        ? this.#database.changedConversationMessages(page.threadId, refreshed, stored)
        : [];
    if (page.threadId && changedMessages.length > 0)
      page.revision = this.#database.persistConversationChanges({
        agentId: page.agentId,
        threadId: page.threadId,
        activeTurnId: page.activeTurnId,
        changedMessages,
        eventType: "conversation.mailbox-reconciled",
        detail: { messageCount: changedMessages.length },
      });
    this.#refreshQueuePositions(page.messages);
  }

  #refreshQueuePositions(messages: readonly ConversationMessage[]): void {
    const queued = (delivery: { status: string } | undefined) => delivery?.status === "queued";
    if (!messages.some((message) => queued(message.delivery) || message.exchange?.deliveries.some(queued))) return;
    const positions = this.#mailbox.queuedPositions();
    for (const message of messages) {
      if (message.delivery && queued(message.delivery))
        message.delivery.position = positions.get(message.delivery.id) ?? message.delivery.position;
      for (const delivery of message.exchange?.deliveries ?? [])
        if (queued(delivery)) delivery.position = positions.get(delivery.id) ?? delivery.position;
    }
  }

  reconcilePersistedMailboxMessages(agent: AgentSummary): void {
    if (!agent.threadId || this.#conversation.isExecutionThread(agent.threadId)) return;
    const before = this.#reconciledThreadKey(agent.id, agent.threadId);
    const known = this.#reconciledThreads.get(agent.id);
    if (before && known && sameReconciledThreadKey(before, known)) return;
    if (before && known && this.#skipReconcileWithoutActivity(agent.threadId, known, before)) {
      this.#reconciledThreads.set(agent.id, before);
      return;
    }
    this.#reconciledThreads.delete(agent.id);
    const settled = this.#reconcileThread(agent, agent.threadId);
    const after = settled ? this.#reconciledThreadKey(agent.id, agent.threadId) : null;
    if (after) this.#reconciledThreads.set(agent.id, after);
  }

  #skipReconcileWithoutActivity(threadId: string, known: ReconciledThreadKey, before: ReconciledThreadKey): boolean {
    if (
      known.threadId !== before.threadId ||
      known.hadMailboxActivity ||
      before.hadMailboxActivity ||
      known.messageChangeSequence === null ||
      before.messageChangeSequence === null ||
      before.messageChangeSequence < known.messageChangeSequence ||
      known.live?.deref() !== before.live?.deref() ||
      known.liveRevision !== before.liveRevision ||
      known.liveMessageCount !== before.liveMessageCount
    )
      return false;
    if (before.messageChangeSequence === known.messageChangeSequence) return true;
    const needsSync = databaseRow(
      cachedStatement(
        this.#database.connection,
        `SELECT 1 AS hit FROM sync_message_changes c
         JOIN projection_thread_messages m
           ON m.thread_id = c.owner_id AND m.message_id = c.message_id
         WHERE c.scope = 'thread' AND c.owner_id = ? AND c.sequence > ? AND c.sequence <= ?
           AND (
             json_type(m.message_json, '$.exchange') IS NOT NULL
             OR json_type(m.message_json, '$.reactions') IS NOT 'array'
             OR json_array_length(m.message_json, '$.reactions') != 0
             OR json_type(m.message_json, '$.reaction') IS NOT 'null'
           )
         LIMIT 1`,
      ).get(threadId, known.messageChangeSequence, before.messageChangeSequence),
    );
    return needsSync === null;
  }

  #reconciledThreadKey(agentId: string, threadId: string): ReconciledThreadKey | null {
    if (this.#database.connection.isTransaction) return null;
    const mailboxGeneration = this.#mailbox.savedStateGeneration();
    if (mailboxGeneration === null) return null;
    const live = this.#conversation.loadedSnapshot(agentId);
    return {
      threadId,
      revision: this.#database.readConversationRevision(agentId, threadId),
      messageChangeSequence: this.#database.threadMessageChangeSequence(threadId),
      mailboxGeneration,
      hadMailboxActivity: this.#mailbox.hasConversationActivity(agentId),
      live: live ? new WeakRef(live) : undefined,
      liveRevision: live?.revision,
      liveMessageCount: live?.messages.length,
    };
  }

  #reconcileThread(agent: AgentSummary, threadId: string): boolean {
    const page = this.#database.readLatestConversation(agent.id, threadId);
    const copies = page.messages.map((message) => ({ ...message }));
    const originals = new Map(copies.map((copy, index) => [copy, page.messages[index]] as const));
    const persisted: ConversationSnapshot = {
      ...page,
      messages: copies,
    };
    this.syncMailboxMessages(persisted);
    if (!sameReconciledMessages(persisted.messages, page.messages, originals))
      this.#persistMailboxChanges(threadId, page, persisted);
    const live = this.#conversation.snapshot(agent.id);
    if (live) this.syncMailboxMessages(live);
    return !hasOpenOutgoingRequest(persisted.messages) && !(live && hasOpenOutgoingRequest(live.messages));
  }

  #persistMailboxChanges(threadId: string, page: ConversationSnapshot, persisted: ConversationSnapshot): void {
    const stored = new Map(page.messages.map((message) => [message.id, message]));
    const changedMessages = this.#database.changedConversationMessages(threadId, persisted.messages, stored);
    const keptMessageIds = new Set(persisted.messages.map((message) => message.id));
    const removedMessageIds = [...stored.keys()].filter((messageId) => !keptMessageIds.has(messageId));
    if (changedMessages.length === 0 && removedMessageIds.length === 0) return;
    this.#database.persistConversationChanges({
      agentId: page.agentId,
      threadId,
      activeTurnId: persisted.activeTurnId,
      changedMessages,
      removedMessageIds,
      eventType: "conversation.mailbox-reconciled",
      detail: {
        messageCount: changedMessages.length,
      },
    });
  }

  queueSnapshot(agentId: string): QueueSnapshot {
    const queue = this.withHold(this.#mailbox.listQueue(agentId));
    const channelRequests = this.#hooks.channelRequests(agentId);
    return channelRequests.length ? { ...queue, channelRequests } : queue;
  }

  withHold(queue: QueueSnapshot): QueueSnapshot {
    if (!queue.deliveries.some((delivery) => delivery.status === "queued")) return queue;
    const hold = this.#hooks.queueHold(queue.agentId);
    return hold ? { ...queue, hold } : queue;
  }

  emitQueue(agentId: string): void {
    const queue = this.queueSnapshot(agentId);
    const routinesChanged = this.#routines.reconcileDeliveries(agentId, [
      ...queue.deliveries,
      ...this.#mailbox.taskRoutineDeliveries(agentId),
    ]);
    this.#hooks.emit({ type: "queue-changed", snapshot: queue });
    if (routinesChanged) this.#routines.stateChanged(agentId);
    this.#emitThreadRequests();
    const requests = this.#mailbox.requestStatesFor(agentId);
    const refreshed = this.#refreshedRequests.get(agentId) ?? new Map<string, string>();
    this.#refreshedRequests.set(agentId, refreshed);
    this.#refreshConversation(agentId);
    for (const senderAgentId of new Set([...refreshed.keys(), ...requests.keys()])) {
      const state = requests.get(senderAgentId) ?? "";
      if (senderAgentId === agentId || refreshed.get(senderAgentId) === state) continue;
      if (this.#refreshConversation(senderAgentId)) refreshed.set(senderAgentId, state);
    }
  }

  #refreshConversation(agentId: string): boolean {
    const snapshot = this.#conversation.snapshot(agentId);
    if (!snapshot) return false;
    const before = syncedFields(snapshot);
    this.syncMailboxMessages(snapshot);
    if (syncChanged(before, snapshot)) this.#conversation.emitConversation(snapshot);
    else if (!this.#conversation.hasPublishedConversation(agentId))
      this.#conversation.publishConversation(snapshot, conversationContentSignature(snapshot));
    return true;
  }

  emitQueueOrRetry(agentId: string): void {
    try {
      this.emitQueue(agentId);
    } catch (error) {
      logFailedRefresh(error);
      this.retryDeliveryReconciliation(agentId);
    }
  }

  refreshOrRetry(refresh: () => void): void {
    try {
      refresh();
    } catch (error) {
      logFailedRefresh(error);
      try {
        refresh();
      } catch (retryError) {
        logFailedRefresh(retryError);
      }
    }
  }

  retryDeliveryReconciliation(agentId: string, turnId?: string, deliveryIds: readonly string[] = []): void {
    queueMicrotask(() => {
      Effect.runFork(
        Effect.gen({ self: this }, function* () {
          if (turnId && this.#conversation.snapshotWithTurn(agentId, turnId)) {
            const accepted = new Set(deliveryIds);
            for (const deliveryId of accepted) {
              const current = this.#mailbox.getDelivery(deliveryId)?.delivery;
              if (current?.recipientAgentId !== agentId || current.status !== "starting" || current.turnId !== null)
                continue;
              yield* this.#mailbox.markRunning(deliveryId, turnId);
            }
          }
          yield* Effect.sync(() => {
            this.emitQueue(agentId);
            const snapshot = this.#conversation.snapshot(agentId);
            if (snapshot) this.#conversation.emitConversation(snapshot);
          });
        })
          .pipe(
            Effect.catch((failure) =>
              Effect.sync(() => {
                this.#hooks.emitError("delivery_reconciliation_pending", failure, agentId);
              }),
            ),
          )
          .pipe(Effect.forkIn(this.#scope(), { startImmediately: true })),
      );
    });
  }
}

function logFailedRefresh(error: unknown): void {
  logger.warn("A chat could not be updated after a saved queue change.", { error: toLogValue(error) });
}

function keepPlacedTime(placed: ConversationMessage, mailboxMessage: ConversationMessage): ConversationMessage {
  const movesBack = Date.parse(mailboxMessage.createdAt) < Date.parse(placed.createdAt);
  const returnedToQueue =
    (placed.steered === true && mailboxMessage.steered !== true) ||
    (mailboxMessage.turnId === undefined && returnsToQueue(placed, mailboxMessage.delivery?.status));
  return movesBack && !returnedToQueue ? { ...mailboxMessage, createdAt: placed.createdAt } : mailboxMessage;
}

function returnsToQueue(placed: ConversationMessage, status: string | undefined): boolean {
  return status === "queued" && placed.delivery !== undefined && placed.delivery.status !== "queued";
}

interface SyncedMessageFields {
  readonly message: ConversationMessage;
  readonly exchange: ConversationMessage["exchange"];
  readonly reactions: ConversationMessage["reactions"];
  readonly reaction: ConversationMessage["reaction"];
}

function syncedFields(snapshot: ConversationSnapshot): SyncedMessageFields[] {
  return snapshot.messages.map((message) => ({
    message,
    exchange: message.exchange,
    reactions: message.reactions,
    reaction: message.reaction,
  }));
}

function syncChanged(before: readonly SyncedMessageFields[], snapshot: ConversationSnapshot): boolean {
  if (before.length !== snapshot.messages.length) return true;
  return snapshot.messages.some((message, index) => {
    const previous = before[index];
    if (!previous) return true;
    if (
      previous.message === message &&
      previous.exchange === message.exchange &&
      previous.reaction === message.reaction &&
      sameReactions(previous.reactions, message.reactions)
    )
      return false;
    const { message: previousMessage, ...previousFields } = previous;
    return JSON.stringify({ ...previousMessage, ...previousFields }) !== JSON.stringify(message);
  });
}

const EMPTY_REACTIONS: readonly NonNullable<ConversationMessage["reactions"]>[number][] = [];

function sameReactions(
  left: ConversationMessage["reactions"],
  right: readonly NonNullable<ConversationMessage["reactions"]>[number][] | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (!a || !b || a.emoji !== b.emoji || a.actor.kind !== b.actor.kind) return false;
    if (a.actor.kind === "agent" && b.actor.kind === "agent" && a.actor.agentId !== b.actor.agentId) return false;
  }
  return true;
}

function sameReconciledThreadKey(left: ReconciledThreadKey, right: ReconciledThreadKey): boolean {
  return (
    left.threadId === right.threadId &&
    left.revision === right.revision &&
    left.messageChangeSequence === right.messageChangeSequence &&
    left.hadMailboxActivity === right.hadMailboxActivity &&
    (!left.hadMailboxActivity || left.mailboxGeneration === right.mailboxGeneration) &&
    left.live?.deref() === right.live?.deref() &&
    left.liveRevision === right.liveRevision &&
    left.liveMessageCount === right.liveMessageCount
  );
}

function hasOpenOutgoingRequest(messages: readonly ConversationMessage[]): boolean {
  return messages.some(
    (message) =>
      message.exchange?.direction === "outgoing" &&
      message.exchange.deliveries.some(({ status }) => OPEN_STATUSES.has(status)),
  );
}

function sameReconciledMessages(
  synced: readonly ConversationMessage[],
  stored: readonly ConversationMessage[],
  originals: ReadonlyMap<ConversationMessage, ConversationMessage | undefined>,
): boolean {
  if (synced.length === stored.length) {
    let unchanged = true;
    for (const [index, left] of synced.entries()) {
      const right = stored[index];
      if (
        right === undefined ||
        originals.get(left) !== right ||
        left.exchange !== right.exchange ||
        left.reaction !== right.reaction ||
        !isDeepStrictEqual(left.reactions, right.reactions)
      ) {
        unchanged = false;
        break;
      }
    }
    if (unchanged) return true;
  }
  return sameStoredContent(synced, stored);
}

function sameStoredContent(synced: readonly ConversationMessage[], stored: readonly ConversationMessage[]): boolean {
  return isDeepStrictEqual(
    JSON.parse(JSON.stringify(synced.map(withoutQueuePositions))),
    stored.map(withoutQueuePositions),
  );
}
