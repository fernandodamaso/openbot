import { sortConversationMessages } from "@openbot/contracts/conversation-order";
import {
  type AgentEvent,
  type AgentSummary,
  CONVERSATION_SNAPSHOT_MESSAGE_LIMIT,
  type ConversationMessage,
  type ConversationSnapshot,
  type QueueDelivery,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import type { AgentClient } from "../agent-client";
import type { AgentStore } from "../agent-store";
import {
  cloneConversationSnapshot,
  hasActiveDelivery,
  isTurnEndEvent,
  withoutQueuePositions,
} from "../database/conversation-writer";
import { withTransaction } from "../database/sqlite-transaction";
import { MAILBOX_CONVERSATION_MESSAGE_LIMIT } from "../mailbox-store";
import type { OpenBotDatabase } from "../openbot-database";
import { perfCount, perfTimed } from "../perf-probe-hooks";
import { rememberNewest } from "../remember-newest";
import { conversationContentSignature, conversationMessageDigest, conversationMessageHash } from "./delivery-content";

interface TransactionScope {
  readonly rollback: (() => void)[];
  readonly commit: (() => void)[];
}

export const CONVERSATION_CACHE_BYTES_LIMIT = 8 * 1024 * 1024;

export const CONVERSATION_CACHE_TOTAL_BYTES_LIMIT = 64 * 1024 * 1024;

const UNSTORED_SENDS_WARNING_COUNT = 10;
const FORGOTTEN_THREAD_LIMIT = 4_096;
const ACTIVE_DELTA_ACCOUNTING_STEP = 64 * 1024;
const UNSTORED_SENDS_WARNING_INTERVAL_MS = 60_000;
const REPLACED_MESSAGE_EMIT_INTERVAL_MS = 250;

const logger = createOpenBotLogger("conversation-runtime");

const openTransactions = new WeakMap<OpenBotDatabase, TransactionScope>();

export function withDatabaseTransaction<T>(
  database: OpenBotDatabase,
  work: () => T,
  onRollback?: () => void,
  onCommit?: () => void,
): T {
  const connection = database.connection;
  const nested = connection.isTransaction;
  const owner = nested ? openTransactions.get(database) : undefined;
  const scope: TransactionScope = owner ?? { rollback: [], commit: [] };
  const rollbackMark = scope.rollback.length;
  const commitMark = scope.commit.length;
  let ran = false;
  let result: T;
  try {
    result = withTransaction(connection, () => {
      ran = true;
      if (!nested) openTransactions.set(database, scope);
      return work();
    });
  } catch (error) {
    if (!nested) openTransactions.delete(database);
    if (!ran) throw error;
    scope.commit.splice(commitMark);
    for (const restore of scope.rollback.splice(rollbackMark).reverse()) restore();
    onRollback?.();
    throw error;
  }
  if (owner) {
    if (onRollback) owner.rollback.push(onRollback);
    if (onCommit) owner.commit.push(onCommit);
    return result;
  }
  if (nested) {
    onCommit?.();
    return result;
  }
  openTransactions.delete(database);
  if (onCommit) scope.commit.push(onCommit);
  runCommitCallbacks(scope.commit);
  return result;
}

function runCommitCallbacks(callbacks: readonly (() => void)[]): void {
  const errors = callbacks.flatMap((callback): unknown[] => {
    try {
      callback();
      return [];
    } catch (reason) {
      return [reason];
    }
  });
  switch (errors.length) {
    case 0:
      return;
    case 1:
      throw errors[0];
    default:
      throw new AggregateError(errors, sourceText("error.agent.commitEffectsFailed"));
  }
}

const CONVERSATION_SNAPSHOT_IDLE_MS = 10 * 60_000;

interface EvictedSnapshot {
  threadId: string;
  snapshot: WeakRef<ConversationSnapshot> | undefined;
}

interface CachedSnapshot {
  snapshot: ConversationSnapshot;
  bytes: number;
  usedAt: number;
  signature: string;
  textSize: number;
  accountedTextSize: number;
  activeTurnId: string | null;
  activeMessageIds: Set<string>;
  messageSignatures: Map<string, string>;
  omittedMessageIds: Set<string>;
  outsideWindowMessageIds: Set<string>;
  windowedFrom: WeakRef<ConversationSnapshot> | undefined;
}

const NO_MESSAGE_IDS: ReadonlySet<string> = new Set();

export interface ConversationTransaction {
  threadId: string;
  snapshot: ConversationSnapshot;
}

export interface ConversationTransactionResult<T> {
  result: T;
  snapshot: ConversationSnapshot;
}

export class ConversationRuntime {
  readonly #store: AgentStore;
  readonly #emit: (event: AgentEvent) => void;
  readonly #listAgents: () => AgentSummary[];
  readonly #getAgent: ((agentId: string) => AgentSummary | undefined) | undefined;
  readonly #snapshots = new Map<string, ConversationSnapshot>();
  readonly #cachedSnapshots = new Map<string, CachedSnapshot>();
  #cachedSnapshotBytes = 0;
  readonly #snapshotUsedAt = new Map<string, number>();
  readonly #evictedSnapshots = new Map<string, EvictedSnapshot>();
  #evictionTimer: NodeJS.Timeout | null = null;
  readonly #conversationSignatures = new Map<string, string>();
  #publishes = 0;
  readonly #deletedMessageIds = new Map<string, Set<string>>();
  readonly #unstoredSends = new Map<string, { since: number; sends: number }>();
  readonly #threadToAgent = new Map<string, string>();
  #onThreadReleased?: (threadId: string) => void;
  #onThreadBound?: (threadId: string) => void;
  readonly #loadedThreads = new Map<string, AgentClient>();
  readonly #unloadedThreads = new Map<string, AgentClient>();
  readonly #executionSnapshots = new Map<string, ConversationSnapshot>();
  readonly #agentExecutionSnapshots = new Map<string, Map<string, ConversationSnapshot>>();
  readonly #cachedExecutionSnapshots = new Map<string, CachedSnapshot>();
  readonly #publicThreads = new Map<string, string>();
  readonly #forgottenExecutionThreads = new Set<string>();
  readonly #taskThreads = new Set<string>();
  readonly #channelThreads = new Map<string, string>();
  readonly #routineSessions = new Map<string, string>();
  readonly #chatSessions = new Set<string>();
  readonly #beforePublishListeners = new Set<(snapshot: ConversationSnapshot) => void>();
  readonly #replacedMessageEmits = new Map<ConversationSnapshot, PendingReplacedMessageEmit>();

  constructor(
    store: AgentStore,
    emit: (event: AgentEvent) => void,
    listAgents: () => AgentSummary[],
    getAgent?: (agentId: string) => AgentSummary | undefined,
  ) {
    this.#store = store;
    this.#emit = emit;
    this.#listAgents = listAgents;
    this.#getAgent = getAgent;
  }

  snapshot(agentId: string): ConversationSnapshot | undefined {
    const live = this.#snapshots.get(agentId);
    if (live) {
      const now = Date.now();
      this.#snapshotUsedAt.set(agentId, now);
      const cached = this.#cachedSnapshots.get(agentId);
      if (cached) {
        cached.usedAt = now;
        this.#accountActiveDeltaGrowth(cached);
      }
      return live;
    }
    const evicted = this.#evictedSnapshots.get(agentId);
    if (!evicted) return undefined;
    const snapshot =
      evicted.snapshot?.deref() ?? this.#store.database.readLatestConversation(agentId, evicted.threadId);
    this.#keepSnapshot(agentId, snapshot);
    return this.#snapshots.get(agentId) ?? snapshot;
  }

  loadedSnapshot(agentId: string): ConversationSnapshot | undefined {
    return this.#snapshots.get(agentId);
  }

  setSnapshot(agentId: string, snapshot: ConversationSnapshot): void {
    if (snapshot.threadId && this.#store.database.keepNewMessagesAfterStored(snapshot.threadId, snapshot.messages)) {
      sortConversationMessages(snapshot.messages);
    }
    this.#setSnapshot(agentId, snapshot, messageDigests());
  }

  #setSnapshot(agentId: string, snapshot: ConversationSnapshot, digests: MessageDigests): void {
    if (snapshot.threadId && this.#forgottenExecutionThreads.has(snapshot.threadId)) return;
    const current = this.#snapshots.get(agentId);
    if (
      current?.activeTurnId &&
      current.threadId === snapshot.threadId &&
      current.activeTurnId === snapshot.activeTurnId
    ) {
      const source = this.#windowSource(snapshot);
      const bounded = boundedConversationSnapshot(
        snapshot,
        digests,
        undefined,
        source?.outsideWindowMessageIds,
      ).snapshot;
      copySnapshotContents(current, bounded);
      this.#keepSnapshot(agentId, current, digests, undefined, { snapshot, source });
      this.#rememberRead(agentId);
      return;
    }
    if (snapshot.threadId && snapshot.threadId !== this.#store.get(agentId)?.threadId)
      this.#setExecutionSnapshot(snapshot.threadId, snapshot, digests);
    else {
      this.#keepSnapshot(agentId, snapshot, digests);
      this.#rememberRead(agentId);
    }
  }

  #keepSnapshot(
    agentId: string,
    snapshot: ConversationSnapshot,
    digests = messageDigests(),
    signature?: string,
    windowed: { snapshot: ConversationSnapshot; source: CachedSnapshot | undefined } = {
      snapshot,
      source: this.#windowSource(snapshot),
    },
  ): void {
    this.#evictedSnapshots.delete(agentId);
    this.#dropCachedSnapshot(agentId);
    const cached = boundedConversationSnapshot(snapshot, digests, signature, windowed.source?.outsideWindowMessageIds);
    if (windowed.source) cached.windowedFrom = new WeakRef(windowed.snapshot);
    const current = this.#snapshots.get(agentId);
    const retained = current === snapshot ? copySnapshotContents(snapshot, cached.snapshot) : cached.snapshot;
    this.#snapshots.set(agentId, retained);
    this.#cachedSnapshots.set(agentId, retained === cached.snapshot ? cached : { ...cached, snapshot: retained });
    this.#cachedSnapshotBytes += cached.bytes;
    this.#evictCachedSnapshots();
    this.#snapshotUsedAt.set(agentId, Date.now());
    this.#ensureEvictionTimer();
  }

  #ensureEvictionTimer(): void {
    this.#evictionTimer ??= setInterval(() => {
      try {
        this.evictIdleSnapshots();
      } catch {
        this.#stopEvictionTimer();
      }
    }, CONVERSATION_SNAPSHOT_IDLE_MS);
    this.#evictionTimer.unref?.();
  }

  #storeExecutionSnapshot(threadId: string, snapshot: ConversationSnapshot): void {
    const previous = this.#executionSnapshots.get(threadId);
    if (previous && previous.agentId !== snapshot.agentId) {
      const previousByAgent = this.#agentExecutionSnapshots.get(previous.agentId);
      if (previousByAgent) {
        previousByAgent.delete(threadId);
        if (previousByAgent.size === 0) this.#agentExecutionSnapshots.delete(previous.agentId);
      }
    }
    this.#executionSnapshots.delete(threadId);
    this.#executionSnapshots.set(threadId, snapshot);
    let byAgent = this.#agentExecutionSnapshots.get(snapshot.agentId);
    if (!byAgent) {
      byAgent = new Map();
      this.#agentExecutionSnapshots.set(snapshot.agentId, byAgent);
    }
    byAgent.set(threadId, snapshot);
  }

  #deleteExecutionSnapshot(threadId: string): void {
    const existing = this.#executionSnapshots.get(threadId);
    if (!existing) return;
    this.#executionSnapshots.delete(threadId);
    const byAgent = this.#agentExecutionSnapshots.get(existing.agentId);
    if (!byAgent) return;
    byAgent.delete(threadId);
    if (byAgent.size === 0) this.#agentExecutionSnapshots.delete(existing.agentId);
  }

  #setExecutionSnapshot(
    threadId: string,
    snapshot: ConversationSnapshot,
    digests = messageDigests(),
    signature?: string,
  ): void {
    const source = this.#windowSource(snapshot);
    this.#dropCachedExecutionSnapshot(threadId);
    const cached = boundedConversationSnapshot(snapshot, digests, signature, source?.outsideWindowMessageIds);
    if (source) cached.windowedFrom = new WeakRef(snapshot);
    const current = this.#executionSnapshots.get(threadId);
    const retained = current === snapshot ? copySnapshotContents(snapshot, cached.snapshot) : cached.snapshot;
    this.#storeExecutionSnapshot(threadId, retained);
    this.#cachedExecutionSnapshots.set(
      threadId,
      retained === cached.snapshot ? cached : { ...cached, snapshot: retained },
    );
    this.#cachedSnapshotBytes += cached.bytes;
    this.#evictCachedSnapshots();
    this.#ensureEvictionTimer();
  }

  #dropCachedSnapshot(agentId: string): void {
    const cached = this.#cachedSnapshots.get(agentId);
    if (!cached) return;
    this.#cachedSnapshotBytes -= cached.bytes;
    this.#cachedSnapshots.delete(agentId);
  }

  #dropCachedExecutionSnapshot(threadId: string): void {
    const cached = this.#cachedExecutionSnapshots.get(threadId);
    if (!cached) return;
    this.#cachedSnapshotBytes -= cached.bytes;
    this.#cachedExecutionSnapshots.delete(threadId);
  }

  #evictCachedSnapshots(): void {
    const committed = new Map<CachedSnapshot, boolean>();
    const digests = messageDigests();
    const isCommitted = (cached: CachedSnapshot): boolean => {
      let result = committed.get(cached);
      if (result === undefined) {
        result = cached.snapshot.activeTurnId
          ? this.#completedMessagesCommitted(cached, digests)
          : this.#cacheIsCommitted(cached);
        committed.set(cached, result);
      }
      return result;
    };
    const untrimmable = new Set<CachedSnapshot>();
    const trim = (cached: CachedSnapshot): void => {
      if (!this.#trimCompletedCache(cached)) {
        untrimmable.add(cached);
        return;
      }
      for (const other of committed.keys()) {
        if (other !== cached && other.snapshot.messages === cached.snapshot.messages) committed.delete(other);
      }
    };
    let byAge: Array<{ kind: "agent" | "execution"; id: string; cached: CachedSnapshot }> | undefined;
    while (this.#cachedSnapshotBytes > CONVERSATION_CACHE_TOTAL_BYTES_LIMIT) {
      byAge ??= [
        ...[...this.#cachedSnapshots].map(([id, cached]) => ({ kind: "agent" as const, id, cached })),
        ...[...this.#cachedExecutionSnapshots].map(([id, cached]) => ({ kind: "execution" as const, id, cached })),
      ].sort((left, right) => left.cached.usedAt - right.cached.usedAt);
      const oldest = byAge.find(({ kind, id, cached }) => {
        const current = kind === "agent" ? this.#cachedSnapshots.get(id) : this.#cachedExecutionSnapshots.get(id);
        if (current !== cached || untrimmable.has(cached)) return false;
        if (cached.snapshot.messages.every((message) => isActiveMessage(message, cached.snapshot.activeTurnId)))
          return false;
        if (!cached.snapshot.activeTurnId && cached.snapshot.messages.some(hasActiveDelivery)) return false;
        return isCommitted(cached);
      });
      if (!oldest) return;
      if (oldest.kind === "agent") {
        const cached = this.#cachedSnapshots.get(oldest.id);
        if (cached?.snapshot.activeTurnId) trim(cached);
        else {
          if (cached?.snapshot.threadId) {
            this.#evictedSnapshots.set(oldest.id, evictedSnapshot(cached.snapshot.threadId, cached.snapshot, cached));
            this.#deletedMessageIds.delete(cached.snapshot.threadId);
            this.#unstoredSends.delete(cached.snapshot.threadId);
          }
          if (cached) this.#takeReplacedMessageEmit(cached.snapshot);
          this.#dropCachedSnapshot(oldest.id);
          this.#snapshots.delete(oldest.id);
          this.#snapshotUsedAt.delete(oldest.id);
        }
      } else {
        const cached = this.#cachedExecutionSnapshots.get(oldest.id);
        if (cached?.snapshot.activeTurnId) trim(cached);
        else {
          const snapshot = this.#executionSnapshots.get(oldest.id);
          if (snapshot) {
            this.#takeReplacedMessageEmit(snapshot);
            this.#storeExecutionSnapshot(oldest.id, { ...snapshot, messages: [] });
          }
          this.#dropCachedExecutionSnapshot(oldest.id);
          this.#deletedMessageIds.delete(oldest.id);
          this.#unstoredSends.delete(oldest.id);
          this.#conversationSignatures.delete(oldest.id);
        }
      }
    }
  }

  #cacheIsCommitted(cached: CachedSnapshot): boolean {
    if (cached.textSize !== textSize(cached.snapshot)) return false;
    return cached.signature === conversationContentSignature(cached.snapshot);
  }

  #completedMessagesCommitted(cached: CachedSnapshot, digests: MessageDigests): boolean {
    const activeTurnId = cached.snapshot.activeTurnId;
    for (const message of cached.snapshot.messages) {
      if (isActiveMessage(message, activeTurnId)) continue;
      if (cached.messageSignatures.get(message.id) !== digests.signature(message)) return false;
    }
    return true;
  }

  #accountActiveDeltaGrowth(cached: CachedSnapshot | undefined): void {
    if (!cached?.snapshot.activeTurnId) return;
    const currentTextSize = textSize(cached.snapshot);
    if (currentTextSize - cached.accountedTextSize < ACTIVE_DELTA_ACCOUNTING_STEP) return;
    const digests = messageDigests();
    const nextBytes = snapshotCacheBytes(cached.snapshot, digests);
    this.#cachedSnapshotBytes += nextBytes - cached.bytes;
    cached.bytes = nextBytes;
    cached.accountedTextSize = currentTextSize;
    if (cached.bytes > CONVERSATION_CACHE_BYTES_LIMIT && this.#completedMessagesCommitted(cached, digests)) {
      this.#trimCompletedCache(cached, cached.bytes - CONVERSATION_CACHE_BYTES_LIMIT);
    }
    if (this.#cachedSnapshotBytes > CONVERSATION_CACHE_TOTAL_BYTES_LIMIT) this.#evictCachedSnapshots();
  }

  #trimCompletedCache(
    cached: CachedSnapshot,
    excessBytes = this.#cachedSnapshotBytes - CONVERSATION_CACHE_TOTAL_BYTES_LIMIT,
  ): boolean {
    const activeTurnId = cached.snapshot.activeTurnId;
    const completed = cached.snapshot.messages.filter((message) => !isActiveMessage(message, activeTurnId));
    const active = cached.snapshot.messages.filter((message) => isActiveMessage(message, activeTurnId));
    const digests = messageDigests();
    const hadCleanSignature = cached.textSize === textSize(cached.snapshot);
    const removed = oldestMessagesToRemove(completed, active, excessBytes, digests);
    if (removed.size === 0) return false;
    const messages = cached.snapshot.messages;
    let kept = 0;
    for (const message of messages) {
      if (removed.has(message)) {
        cached.omittedMessageIds.add(message.id);
        cached.messageSignatures.delete(message.id);
        continue;
      }
      messages[kept] = message;
      kept += 1;
    }
    messages.length = kept;
    const previousBytes = cached.bytes;
    cached.bytes = snapshotCacheBytes(cached.snapshot, digests);
    cached.accountedTextSize = textSize(cached.snapshot);
    const allCommitted =
      hadCleanSignature &&
      cached.snapshot.messages.every(
        (message) => cached.messageSignatures.get(message.id) === digests.signature(message),
      );
    cached.signature = allCommitted ? conversationContentSignature(cached.snapshot, digests.hash) : "";
    cached.textSize = allCommitted ? cached.accountedTextSize : -1;
    cached.activeTurnId = cached.snapshot.activeTurnId;
    this.#cachedSnapshotBytes += cached.bytes - previousBytes;
    return true;
  }

  evictIdleSnapshots(now = Date.now()): void {
    if (this.#store.database.connection.isTransaction) return;
    for (const [agentId, snapshot] of this.#snapshots) {
      if ((this.#snapshotUsedAt.get(agentId) ?? 0) > now - CONVERSATION_SNAPSHOT_IDLE_MS) continue;
      this.#snapshotUsedAt.set(agentId, now);
      if (!snapshot.threadId || snapshot.activeTurnId) continue;
      if (snapshot.messages.some(hasActiveDelivery)) continue;
      const cached = this.#cachedSnapshots.get(agentId);
      if (cached && cached.signature !== conversationContentSignature(snapshot)) continue;
      this.#takeReplacedMessageEmit(snapshot);
      this.#dropCachedSnapshot(agentId);
      this.#snapshots.delete(agentId);
      this.#snapshotUsedAt.delete(agentId);
      this.#deletedMessageIds.delete(snapshot.threadId);
      this.#unstoredSends.delete(snapshot.threadId);
      this.#evictedSnapshots.set(agentId, evictedSnapshot(snapshot.threadId, snapshot, cached));
    }
    for (const [threadId, cached] of [...this.#cachedExecutionSnapshots]) {
      if (cached.usedAt > now - CONVERSATION_SNAPSHOT_IDLE_MS) continue;
      cached.usedAt = now;
      const snapshot = cached.snapshot;
      if (!snapshot.threadId || snapshot.activeTurnId) continue;
      if (snapshot.messages.some(hasActiveDelivery)) continue;
      if (cached.signature !== conversationContentSignature(snapshot)) continue;
      this.#takeReplacedMessageEmit(snapshot);
      this.#storeExecutionSnapshot(threadId, { ...snapshot, messages: [] });
      this.#dropCachedExecutionSnapshot(threadId);
      this.#deletedMessageIds.delete(threadId);
      this.#unstoredSends.delete(threadId);
      this.#conversationSignatures.delete(threadId);
    }
    this.#pruneIdleMetadata(now);
    if (this.#snapshots.size === 0 && this.#cachedExecutionSnapshots.size === 0) this.#stopEvictionTimer();
  }

  #pruneIdleMetadata(now: number): void {
    for (const [threadId, window] of this.#unstoredSends) {
      if (now - window.since >= UNSTORED_SENDS_WARNING_INTERVAL_MS) this.#unstoredSends.delete(threadId);
    }
    const liveThreads = new Set<string>(this.#cachedExecutionSnapshots.keys());
    for (const snapshot of this.#snapshots.values()) {
      if (snapshot.threadId) liveThreads.add(snapshot.threadId);
    }
    for (const threadId of this.#deletedMessageIds.keys()) {
      if (!liveThreads.has(threadId)) this.#deletedMessageIds.delete(threadId);
    }
    const boundPublicThreads = new Set<string>(this.#publicThreads.values());
    for (const [threadId, snapshot] of [...this.#executionSnapshots]) {
      if (this.#cachedExecutionSnapshots.has(threadId) || snapshot.activeTurnId || boundPublicThreads.has(threadId))
        continue;
      if (this.#isStaleExecutionThread(threadId, snapshot)) this.#dropIdleExecutionStub(threadId);
    }
  }

  #isStaleExecutionThread(threadId: string, snapshot: ConversationSnapshot): boolean {
    if (!this.#store.get(snapshot.agentId)) return true;
    const connection = this.#store.database.connection;
    if (this.#taskThreads.has(threadId)) {
      return (
        connection.prepare("SELECT 1 FROM projection_agent_threads WHERE thread_id = ?").get(threadId) === undefined
      );
    }
    const channelId = this.#channelThreads.get(threadId);
    if (channelId !== undefined) {
      return connection.prepare("SELECT 1 FROM projection_channels WHERE channel_id = ?").get(channelId) === undefined;
    }
    if (snapshot.revision > 0) {
      return connection.prepare("SELECT 1 FROM projection_threads WHERE thread_id = ?").get(threadId) === undefined;
    }
    return false;
  }

  #dropIdleExecutionStub(threadId: string): void {
    const existing = this.#executionSnapshots.get(threadId);
    if (existing) this.#takeReplacedMessageEmit(existing);
    this.#taskThreads.delete(threadId);
    this.#channelThreads.delete(threadId);
    this.#deleteExecutionSnapshot(threadId);
    this.#dropCachedExecutionSnapshot(threadId);
    this.#conversationSignatures.delete(threadId);
    this.#unstoredSends.delete(threadId);
    this.#deletedMessageIds.delete(threadId);
  }

  #stopEvictionTimer(): void {
    if (this.#evictionTimer) clearInterval(this.#evictionTimer);
    this.#evictionTimer = null;
  }

  dispose(): void {
    this.#stopEvictionTimer();
    for (const snapshot of [...this.#replacedMessageEmits.keys()]) this.#takeReplacedMessageEmit(snapshot);
  }

  #rememberRead(agentId: string): void {
    const cached = this.#cachedSnapshots.get(agentId);
    if (cached) cached.usedAt = Date.now();
    this.#evictCachedSnapshots();
  }

  *activeSnapshots(): IterableIterator<[string, ConversationSnapshot]> {
    yield* this.#snapshots.entries();
    for (const snapshot of this.#executionSnapshots.values()) yield [snapshot.agentId, snapshot];
  }

  executionSnapshotsForAgent(agentId: string): ReadonlyMap<string, ConversationSnapshot> | undefined {
    return this.#agentExecutionSnapshots.get(agentId);
  }

  workingSnapshot(agentId: string): ConversationSnapshot | undefined {
    const main = this.#snapshots.get(agentId);
    if (main?.activeTurnId && !this.isTaskThread(main.threadId) && this.channelForThread(main.threadId) === null)
      return main;
    const execution = this.#agentExecutionSnapshots.get(agentId);
    if (!execution) return undefined;
    for (const snapshot of execution.values()) {
      if (
        snapshot.activeTurnId &&
        !this.isTaskThread(snapshot.threadId) &&
        this.channelForThread(snapshot.threadId) === null
      )
        return snapshot;
    }
    return undefined;
  }

  anyWorkingSnapshot(agentId: string): ConversationSnapshot | undefined {
    const main = this.#snapshots.get(agentId);
    if (main?.activeTurnId) return main;
    const execution = this.#agentExecutionSnapshots.get(agentId);
    if (!execution) return undefined;
    for (const snapshot of execution.values()) {
      if (snapshot.activeTurnId) return snapshot;
    }
    return undefined;
  }

  workingTaskSnapshots(agentId: string): ConversationSnapshot[] {
    const execution = this.#agentExecutionSnapshots.get(agentId);
    if (!execution) return [];
    const working: ConversationSnapshot[] = [];
    for (const snapshot of execution.values()) {
      if (snapshot.activeTurnId && this.isTaskThread(snapshot.threadId)) working.push(snapshot);
    }
    return working;
  }

  snapshotWithTurn(agentId: string, turnId: string): ConversationSnapshot | undefined {
    const main = this.#snapshots.get(agentId);
    if (main?.activeTurnId === turnId) return main;
    const execution = this.#agentExecutionSnapshots.get(agentId);
    if (!execution) return undefined;
    for (const snapshot of execution.values()) {
      if (snapshot.activeTurnId === turnId) return snapshot;
    }
    return undefined;
  }

  workingChannelSnapshots(agentId: string): ConversationSnapshot[] {
    const execution = this.#agentExecutionSnapshots.get(agentId);
    if (!execution) return [];
    const working: ConversationSnapshot[] = [];
    for (const snapshot of execution.values()) {
      if (snapshot.activeTurnId && this.channelForThread(snapshot.threadId) !== null) working.push(snapshot);
    }
    return working;
  }

  channelThreadWithTurn(agentId: string, turnId: string): string | null {
    const execution = this.#agentExecutionSnapshots.get(agentId);
    if (!execution) return null;
    for (const snapshot of execution.values()) {
      if (snapshot.activeTurnId === turnId && this.channelForThread(snapshot.threadId) !== null)
        return snapshot.threadId;
    }
    return null;
  }

  registerChannelThread(agentId: string, threadId: string, channelId: string): void {
    if (this.#forgottenExecutionThreads.has(threadId) || this.#store.ownsThread(threadId)) return;
    this.#channelThreads.set(threadId, channelId);
    this.registerExecutionThread(agentId, threadId);
  }

  channelForThread(threadId: string | null): string | null {
    return threadId === null ? null : (this.#channelThreads.get(threadId) ?? null);
  }

  isSideThread(threadId: string | null): boolean {
    return this.isTaskThread(threadId) || this.channelForThread(threadId) !== null;
  }

  registerTaskThread(agentId: string, threadId: string): void {
    if (this.#forgottenExecutionThreads.has(threadId) || this.#store.ownsThread(threadId)) return;
    this.#taskThreads.add(threadId);
    this.registerExecutionThread(agentId, threadId);
  }

  isTaskThread(threadId: string | null): boolean {
    return threadId !== null && this.#taskThreads.has(threadId);
  }

  registerExecutionThread(agentId: string, threadId: string): void {
    if (this.#forgottenExecutionThreads.has(threadId)) return;
    if (this.#store.ownsThread(threadId)) return;
    if (!this.#executionSnapshots.has(threadId)) {
      this.#storeExecutionSnapshot(threadId, {
        agentId,
        threadId,
        activeTurnId: null,
        revision: 0,
        messages: [],
      });
    }
  }

  loadedExecutionSnapshot(threadId: string): ConversationSnapshot | undefined {
    return this.#cachedExecutionSnapshots.has(threadId) ? this.#executionSnapshots.get(threadId) : undefined;
  }

  executionSnapshot(threadId: string): ConversationSnapshot | undefined {
    const execution = this.#executionSnapshots.get(threadId);
    if (!execution) return undefined;
    const cached = this.#cachedExecutionSnapshots.get(threadId);
    if (cached) {
      cached.usedAt = Date.now();
      this.#accountActiveDeltaGrowth(cached);
      return execution;
    }
    const reloaded = this.#store.database.readLatestConversation(execution.agentId, threadId);
    this.#setExecutionSnapshot(threadId, reloaded);
    return this.loadedExecutionSnapshot(threadId) ?? reloaded;
  }

  isExecutionThread(threadId: string | null): boolean {
    return threadId !== null && this.#executionSnapshots.has(threadId);
  }

  ensureSnapshot(agentId: string, threadId: string | null): ConversationSnapshot {
    const publicId = threadId ? (this.#publicThreads.get(threadId) ?? threadId) : null;
    const execution = publicId ? this.#executionSnapshots.get(publicId) : undefined;
    if (execution && publicId) {
      if (execution.agentId !== agentId) throw new Error("Execution thread belongs to another agent.");
      return this.executionSnapshot(publicId) ?? execution;
    }
    const cached = this.#snapshots.get(agentId);
    if (cached && (!publicId || cached.threadId === publicId)) {
      this.#accountActiveDeltaGrowth(this.#cachedSnapshots.get(agentId));
      return cached;
    }
    const agent = this.#store.get(agentId);
    const publicThreadId = agent?.threadId ?? threadId;
    const snapshot = this.#store.database.readLatestConversation(agentId, publicThreadId);
    if (publicId && this.#executionSnapshots.has(publicId)) {
      this.#setExecutionSnapshot(publicId, snapshot);
      return this.#executionSnapshots.get(publicId) ?? snapshot;
    }
    this.#keepSnapshot(agentId, snapshot);
    return this.#snapshots.get(agentId) ?? snapshot;
  }

  messageRepliedToByUser(
    { agentId, threadId, messages }: ConversationSnapshot,
    { sender, replyToMessageId }: Pick<QueueDelivery, "sender" | "replyToMessageId">,
  ): ConversationMessage | undefined {
    if (sender.kind !== "user" || !replyToMessageId) return undefined;
    return (
      messages.find((message) => message.id === replyToMessageId) ??
      this.#store.database.readConversationMessages(agentId, threadId, [replyToMessageId])[0]
    );
  }

  publicThreadId(agentId: string, fallback: string): string {
    return (
      this.#publicThreads.get(fallback) ??
      (this.#executionSnapshots.has(fallback) ? fallback : (this.#store.get(agentId)?.threadId ?? fallback))
    );
  }

  hasPublishedConversation(agentId: string): boolean {
    return this.#conversationSignatures.has(this.#store.get(agentId)?.threadId ?? agentId);
  }

  emitConversation(
    snapshot: ConversationSnapshot,
    eventType = "conversation.snapshot-updated",
    detail: unknown = {
      activeTurnId: snapshot.activeTurnId,
      messageCount: snapshot.messages.length,
    },
  ): void {
    this.#emitConversation(snapshot, eventType, detail);
  }

  emitReplacedMessage(snapshot: ConversationSnapshot, messageId: string, eventType: string): void {
    const pending = this.#replacedMessageEmits.get(snapshot);
    if (pending?.messageId === messageId) {
      pending.waitingEventType = eventType;
      return;
    }
    if (pending) this.#flushReplacedMessageEmit(snapshot);
    this.#emitConversation(snapshot, eventType, { messageId }, messageId);
    this.#startReplacedMessageWindow(snapshot, messageId);
  }

  #startReplacedMessageWindow(snapshot: ConversationSnapshot, messageId: string): void {
    const timer = setTimeout(() => this.#endReplacedMessageWindow(snapshot), REPLACED_MESSAGE_EMIT_INTERVAL_MS);
    timer.unref();
    this.#replacedMessageEmits.set(snapshot, { messageId, waitingEventType: null, timer });
  }

  #endReplacedMessageWindow(snapshot: ConversationSnapshot): void {
    const messageId = this.#replacedMessageEmits.get(snapshot)?.messageId;
    if (!this.#flushReplacedMessageEmit(snapshot) || messageId === undefined) return;
    this.#startReplacedMessageWindow(snapshot, messageId);
  }

  #takeReplacedMessageEmit(snapshot: ConversationSnapshot): PendingReplacedMessageEmit | undefined {
    const pending = this.#replacedMessageEmits.get(snapshot);
    if (!pending) return undefined;
    clearTimeout(pending.timer);
    this.#replacedMessageEmits.delete(snapshot);
    return pending;
  }

  #flushReplacedMessageEmit(snapshot: ConversationSnapshot): boolean {
    const pending = this.#takeReplacedMessageEmit(snapshot);
    if (!pending || pending.waitingEventType === null || !this.#isCurrentSnapshot(snapshot)) return false;
    this.#emitConversation(snapshot, pending.waitingEventType, { messageId: pending.messageId }, pending.messageId);
    return true;
  }

  #isCurrentSnapshot(snapshot: ConversationSnapshot): boolean {
    if (this.#snapshots.get(snapshot.agentId) === snapshot) return true;
    return snapshot.threadId !== null && this.#executionSnapshots.get(snapshot.threadId) === snapshot;
  }

  #emitConversation(
    snapshot: ConversationSnapshot,
    eventType: string,
    detail: unknown,
    replacedMessageId?: string,
  ): void {
    if (snapshot.threadId && this.#forgottenExecutionThreads.has(snapshot.threadId)) return;
    this.#takeReplacedMessageEmit(snapshot);
    this.#dropDeletedMessages(snapshot);
    if (snapshot.threadId) this.#store.database.keepNewMessagesAfterStored(snapshot.threadId, snapshot.messages);
    sortConversationMessages(snapshot.messages);
    const digests = messageDigests();
    perfCount("conversation.emit");
    const signature = perfTimed("conversation.signature", () => conversationContentSignature(snapshot, digests.hash));
    const unchanged = this.#conversationSignatures.get(snapshot.threadId ?? snapshot.agentId) === signature;
    const turnEnd = isTurnEndEvent(eventType);
    const cached = this.#cachedSnapshot(snapshot);
    if (unchanged && !turnEnd) {
      if (cached && cached.signature === signature && cached.activeTurnId === snapshot.activeTurnId) {
        const now = Date.now();
        cached.usedAt = now;
        if (this.#cachedSnapshots.get(snapshot.agentId) === cached) this.#snapshotUsedAt.set(snapshot.agentId, now);
        return;
      }
      this.#retainPublishedSnapshot(snapshot, digests, signature);
      return;
    }
    let singleActiveUpdate: ConversationMessage | undefined;
    if (snapshot.threadId) {
      const changedMessages = this.#changedMessages(snapshot, snapshot.threadId, digests);
      const removedMessageIds = this.#removedMessageIds(snapshot);
      const singleTrackedChange =
        cached !== undefined &&
        changedMessages.length === 1 &&
        removedMessageIds.length === 0 &&
        cached.activeTurnId === snapshot.activeTurnId &&
        changedMessages[0] !== undefined &&
        cached.messageSignatures.has(changedMessages[0].id);
      if (
        singleTrackedChange &&
        changedMessages[0] &&
        cached.activeMessageIds.has(changedMessages[0].id) &&
        !cached.outsideWindowMessageIds.has(changedMessages[0].id) &&
        isActiveMessage(changedMessages[0], snapshot.activeTurnId)
      ) {
        singleActiveUpdate = changedMessages[0];
      }
      if (singleTrackedChange && replacedMessageId !== undefined && changedMessages[0]?.id === replacedMessageId) {
        snapshot.revision = this.#store.database.persistStreamingMessage({
          snapshot,
          messageId: replacedMessageId,
          eventType,
          detail,
          timestampsNormalized: true,
        });
      } else if (
        !cached ||
        changedMessages.length > 0 ||
        removedMessageIds.length > 0 ||
        cached.activeTurnId !== snapshot.activeTurnId ||
        turnEnd
      ) {
        snapshot.revision = this.#store.database.persistConversationChanges({
          agentId: snapshot.agentId,
          threadId: snapshot.threadId,
          activeTurnId: snapshot.activeTurnId,
          changedMessages,
          removedMessageIds,
          eventType,
          detail,
          timestampsNormalized: true,
        });
      } else this.#countUnstoredSend(snapshot, snapshot.threadId);
    }
    const publishes = this.#publishes;
    const published = this.#publish(snapshot, signature);
    if (this.#publishes === publishes + 1) {
      if (
        singleActiveUpdate &&
        published !== undefined &&
        this.#tryUpdateCachedActiveMessage(snapshot, singleActiveUpdate, digests, published)
      )
        return;
      this.#retainPublishedSnapshot(snapshot, digests, published);
    } else this.#retainPublishedSnapshot(snapshot);
  }

  #tryUpdateCachedActiveMessage(
    snapshot: ConversationSnapshot,
    message: ConversationMessage,
    digests: MessageDigests,
    signature: string,
  ): boolean {
    const cached = this.#cachedSnapshot(snapshot);
    if (
      !cached ||
      cached.activeTurnId !== snapshot.activeTurnId ||
      snapshot.messages.length !== cached.messageSignatures.size ||
      !cached.messageSignatures.has(message.id) ||
      !cached.activeMessageIds.has(message.id) ||
      cached.outsideWindowMessageIds.has(message.id) ||
      !isActiveMessage(message, snapshot.activeTurnId)
    )
      return false;
    const nextBytes = snapshotCacheBytes(snapshot, digests);
    if (nextBytes > CONVERSATION_CACHE_BYTES_LIMIT && snapshot.messages.length > cached.activeMessageIds.size)
      return false;
    const now = Date.now();
    this.#cachedSnapshotBytes += nextBytes - cached.bytes;
    cached.bytes = nextBytes;
    cached.messageSignatures.set(message.id, digests.signature(message));
    cached.signature = signature;
    cached.textSize = textSize(snapshot);
    cached.accountedTextSize = cached.textSize;
    cached.usedAt = now;
    if (this.#cachedSnapshots.get(snapshot.agentId) === cached) this.#snapshotUsedAt.set(snapshot.agentId, now);
    if (this.#cachedSnapshotBytes > CONVERSATION_CACHE_TOTAL_BYTES_LIMIT) this.#evictCachedSnapshots();
    return true;
  }

  #retainPublishedSnapshot(snapshot: ConversationSnapshot, digests?: MessageDigests, signature?: string): void {
    if (snapshot.threadId && this.#executionSnapshots.has(snapshot.threadId))
      this.#setExecutionSnapshot(snapshot.threadId, snapshot, digests, signature);
    else this.#keepSnapshot(snapshot.agentId, snapshot, digests, signature);
  }

  #cachedSnapshot(snapshot: ConversationSnapshot): CachedSnapshot | undefined {
    const cached = this.#cachedSnapshots.get(snapshot.agentId);
    if (cached?.snapshot === snapshot) return cached;
    if (snapshot.threadId) {
      const execution = this.#cachedExecutionSnapshots.get(snapshot.threadId);
      if (execution?.snapshot === snapshot) return execution;
    }
    return undefined;
  }

  #changedMessages(snapshot: ConversationSnapshot, threadId: string, digests: MessageDigests): ConversationMessage[] {
    const cached = this.#cachedSnapshot(snapshot);
    if (!cached) return this.#store.database.changedConversationMessages(threadId, snapshot.messages);
    const changed = new Set<ConversationMessage>();
    const untracked: ConversationMessage[] = [];
    for (const message of snapshot.messages) {
      const signature = cached.messageSignatures.get(message.id);
      if (signature === undefined) untracked.push(message);
      else if (signature !== digests.signature(message)) changed.add(message);
    }
    if (untracked.length === 0) return [...changed];
    for (const message of this.#store.database.changedConversationMessages(threadId, untracked)) changed.add(message);
    return snapshot.messages.filter((message) => changed.has(message));
  }

  #countUnstoredSend(snapshot: ConversationSnapshot, threadId: string): void {
    const now = Date.now();
    const window = this.#unstoredSends.get(threadId);
    if (!window || now - window.since >= UNSTORED_SENDS_WARNING_INTERVAL_MS) {
      this.#unstoredSends.set(threadId, { since: now, sends: 1 });
      return;
    }
    window.sends += 1;
    if (window.sends !== UNSTORED_SENDS_WARNING_COUNT) return;
    logger.warn("A chat was sent again with no stored change many times in one minute.", {
      agentId: snapshot.agentId,
      threadId,
      sends: window.sends,
      messages: snapshot.messages.length,
    });
  }

  #removedMessageIds(snapshot: ConversationSnapshot): string[] {
    const cached = this.#cachedSnapshot(snapshot);
    if (!cached) return [];
    const currentIds = new Set<string>();
    let allTracked = true;
    for (const message of snapshot.messages) {
      currentIds.add(message.id);
      if (allTracked && !cached.messageSignatures.has(message.id)) allTracked = false;
    }
    if (allTracked && currentIds.size === cached.messageSignatures.size) return [];
    const removed: string[] = [];
    for (const messageId of cached.messageSignatures.keys()) {
      if (!currentIds.has(messageId) && !cached.omittedMessageIds.has(messageId)) removed.push(messageId);
    }
    return removed;
  }

  publishConversation(snapshot: ConversationSnapshot, signature?: string): void {
    this.#flushReplacedMessageEmit(snapshot);
    if (snapshot.threadId && this.#store.database.keepNewMessagesAfterStored(snapshot.threadId, snapshot.messages)) {
      sortConversationMessages(snapshot.messages);
      const digests = messageDigests();
      signature = conversationContentSignature(snapshot, digests.hash);
      if (this.#cachedSnapshot(snapshot)) this.#setSnapshot(snapshot.agentId, snapshot, digests);
    }
    this.#publish(snapshot, signature);
  }

  #publishPrepared(
    snapshot: ConversationSnapshot,
    signature?: string,
    detachedForEmit?: Map<ConversationMessage, ConversationMessage>,
  ): void {
    this.#flushReplacedMessageEmit(snapshot);
    this.#publish(snapshot, signature, detachedForEmit);
  }

  #publish(
    snapshot: ConversationSnapshot,
    signature?: string,
    detachedForEmit?: Map<ConversationMessage, ConversationMessage>,
  ): string | undefined {
    if (snapshot.threadId && this.#forgottenExecutionThreads.has(snapshot.threadId)) return undefined;
    if (this.#dropDeletedMessages(snapshot) || signature === undefined)
      signature = conversationContentSignature(snapshot);
    this.#conversationSignatures.set(snapshot.threadId ?? snapshot.agentId, signature);
    this.#publishes += 1;
    for (const listener of this.#beforePublishListeners) listener(snapshot);
    const windowed = this.publishedWindow(snapshot);
    const emitted = detachedForEmit
      ? cloneWithDetachedMessages(windowed, detachedForEmit)
      : cloneConversationSnapshot(windowed);
    this.#emit({ type: "conversation", snapshot: emitted });
    return signature;
  }

  onBeforePublish(listener: (snapshot: ConversationSnapshot) => void): void {
    this.#beforePublishListeners.add(listener);
  }

  #windowCache({ agentId, threadId }: ConversationSnapshot): CachedSnapshot | undefined {
    return threadId !== null && this.isTaskThread(threadId)
      ? this.#cachedExecutionSnapshots.get(threadId)
      : this.#cachedSnapshots.get(agentId);
  }

  #windowSource(snapshot: ConversationSnapshot): CachedSnapshot | undefined {
    const cached = this.#windowCache(snapshot);
    if (!cached || cached.snapshot.threadId !== snapshot.threadId) return undefined;
    return snapshot.messages.some((message) => cached.omittedMessageIds.has(message.id)) ? undefined : cached;
  }

  publishedWindow(snapshot: ConversationSnapshot): ConversationSnapshot {
    const cached = this.#windowCache(snapshot);
    const outsideWindow =
      cached?.windowedFrom?.deref() === snapshot
        ? cached.outsideWindowMessageIds
        : (this.#windowSource(snapshot)?.outsideWindowMessageIds ?? NO_MESSAGE_IDS);
    if (outsideWindow.size === 0) return snapshot;
    const messages = snapshot.messages.filter(
      (message) => !outsideWindow.has(message.id) || isActiveMessage(message, snapshot.activeTurnId),
    );
    return messages.length === snapshot.messages.length ? snapshot : { ...snapshot, messages };
  }

  rememberConversationSignature(snapshot: ConversationSnapshot): void {
    if (snapshot.threadId && this.#forgottenExecutionThreads.has(snapshot.threadId)) return;
    this.#flushReplacedMessageEmit(snapshot);
    this.#conversationSignatures.set(snapshot.threadId ?? snapshot.agentId, conversationContentSignature(snapshot));
  }

  agentForThread(externalThreadId: string): string | undefined {
    return this.#threadToAgent.get(externalThreadId);
  }

  historyScope(externalThreadId: string, client: AgentClient) {
    const agentId = this.#threadToAgent.get(externalThreadId);
    const threadId = this.#publicThreads.get(externalThreadId);
    return agentId && threadId && this.openClientFor(externalThreadId) === client ? { agentId, threadId } : null;
  }

  onThreadReleased(listener: (threadId: string) => void): void {
    this.#onThreadReleased = listener;
  }

  onThreadBound(listener: (threadId: string) => void): void {
    this.#onThreadBound = listener;
  }

  bindThread(externalThreadId: string, agentId: string, publicThreadId?: string): void {
    const owner = this.#threadToAgent.get(externalThreadId);
    if (owner && owner !== agentId) this.#onThreadReleased?.(externalThreadId);
    if (publicThreadId) this.#publicThreads.set(externalThreadId, publicThreadId);
    this.#threadToAgent.set(externalThreadId, agentId);
    this.#onThreadBound?.(externalThreadId);
  }

  unbindThread(externalThreadId: string): void {
    this.#onThreadReleased?.(externalThreadId);
    this.#chatSessions.delete(externalThreadId);
    this.#routineSessions.delete(externalThreadId);
    this.#threadToAgent.delete(externalThreadId);
    this.#publicThreads.delete(externalThreadId);
  }

  loadedClientFor(externalThreadId: string): AgentClient | undefined {
    return this.#loadedThreads.get(externalThreadId);
  }

  openClientFor(externalThreadId: string): AgentClient | undefined {
    return this.#loadedThreads.get(externalThreadId) ?? this.#unloadedThreads.get(externalThreadId);
  }

  markThreadLoaded(externalThreadId: string, client: AgentClient): void {
    const previous = this.openClientFor(externalThreadId);
    if (previous && previous !== client) this.#onThreadReleased?.(externalThreadId);
    this.#loadedThreads.set(externalThreadId, client);
    this.#unloadedThreads.delete(externalThreadId);
  }

  unloadThread(externalThreadId: string): void {
    this.#onThreadReleased?.(externalThreadId);
    this.#loadedThreads.delete(externalThreadId);
    this.#unloadedThreads.delete(externalThreadId);
  }

  clientThreads(client: AgentClient): string[] {
    return [...this.#loadedThreads, ...this.#unloadedThreads]
      .filter(([, owner]) => owner === client)
      .map(([externalThreadId]) => externalThreadId);
  }

  unloadClientThreads(client: AgentClient): void {
    for (const threads of [this.#loadedThreads, this.#unloadedThreads]) {
      for (const [externalThreadId, owner] of threads) {
        if (owner !== client) continue;
        this.#onThreadReleased?.(externalThreadId);
        threads.delete(externalThreadId);
      }
    }
  }

  unloadAgentThreads(agentId: string): void {
    for (const [externalThreadId, owner] of this.#threadToAgent) {
      const client = owner === agentId ? this.#loadedThreads.get(externalThreadId) : undefined;
      if (!client) continue;
      this.#loadedThreads.delete(externalThreadId);
      this.#unloadedThreads.set(externalThreadId, client);
    }
  }

  openAgentThreads(agentId: string): Array<[externalThreadId: string, client: AgentClient]> {
    const open: Array<[string, AgentClient]> = [];
    for (const [externalThreadId, owner] of this.#threadToAgent) {
      const client = owner === agentId ? this.openClientFor(externalThreadId) : undefined;
      if (client) open.push([externalThreadId, client]);
    }
    return open;
  }

  registerRoutineSession(agentId: string, externalThreadId: string): void {
    this.#routineSessions.set(externalThreadId, agentId);
  }

  forgetRoutineSession(externalThreadId: string): void {
    this.#routineSessions.delete(externalThreadId);
  }

  routineSession(agentId: string, publicThreadId: string): string | undefined {
    let newest: string | undefined;
    for (const [externalThreadId, owner] of this.#routineSessions)
      if (owner === agentId && this.#publicThreads.get(externalThreadId) === publicThreadId) newest = externalThreadId;
    return newest;
  }

  hasRoutineSession(agentId: string): boolean {
    for (const owner of this.#routineSessions.values()) if (owner === agentId) return true;
    return false;
  }

  isRoutineSession(externalThreadId: string): boolean {
    return this.#routineSessions.has(externalThreadId);
  }

  registerChatSession(externalThreadId: string): void {
    this.#chatSessions.add(externalThreadId);
  }

  isChatSession(externalThreadId: string): boolean {
    return this.#chatSessions.has(externalThreadId);
  }

  forgetExecutionThread(threadId: string): void {
    rememberNewest(this.#forgottenExecutionThreads, threadId, FORGOTTEN_THREAD_LIMIT);
    this.#dropIdleExecutionStub(threadId);
  }

  #dropDeletedMessages(snapshot: ConversationSnapshot): boolean {
    if (!snapshot.threadId) return false;
    let deleted = this.#deletedMessageIds.get(snapshot.threadId);
    if (!deleted) {
      deleted = this.#store.database.deletedConversationMessageIds(snapshot.threadId);
      this.#deletedMessageIds.set(snapshot.threadId, deleted);
    }
    if (deleted.size === 0) return false;
    const before = snapshot.messages.length;
    for (let index = before - 1; index >= 0; index--) {
      const message = snapshot.messages[index];
      if (message && deleted.has(message.id)) snapshot.messages.splice(index, 1);
    }
    return snapshot.messages.length !== before;
  }

  forgetDeletedMessage(
    agentId: string,
    threadId: string,
    messageId: string,
    revision: number,
  ): ConversationSnapshot | undefined {
    const remove = (snapshot: ConversationSnapshot): void => {
      const index = snapshot.messages.findIndex((message) => message.id === messageId);
      if (index !== -1) snapshot.messages.splice(index, 1);
      snapshot.revision = Math.max(snapshot.revision, revision);
    };
    const deleted = this.#deletedMessageIds.get(threadId);
    if (deleted) deleted.add(messageId);
    else this.#deletedMessageIds.set(threadId, this.#store.database.deletedConversationMessageIds(threadId));
    const execution = this.executionSnapshot(threadId);
    if (execution) {
      remove(execution);
      this.#setExecutionSnapshot(threadId, execution);
      return this.loadedExecutionSnapshot(threadId) ?? execution;
    }
    const evicted = this.#evictedSnapshots.get(agentId);
    const retained = evicted?.threadId === threadId ? evicted.snapshot?.deref() : undefined;
    if (retained) remove(retained);
    const live = this.#snapshots.get(agentId);
    if (live?.threadId !== threadId) return undefined;
    remove(live);
    this.#keepSnapshot(agentId, live);
    return this.#snapshots.get(agentId);
  }

  forgetDeletedHistory(threadId: string): void {
    this.#deletedMessageIds.delete(threadId);
  }

  forgetAgent(agentId: string): void {
    const execution = this.#agentExecutionSnapshots.get(agentId);
    if (execution) {
      for (const id of [...execution.keys()]) this.#dropIdleExecutionStub(id);
    }
    const live = this.#snapshots.get(agentId);
    if (live) this.#takeReplacedMessageEmit(live);
    const threadId = (live ?? this.#evictedSnapshots.get(agentId))?.threadId;
    if (threadId) {
      this.#conversationSignatures.delete(threadId);
      this.#unstoredSends.delete(threadId);
      this.#deletedMessageIds.delete(threadId);
    }
    this.#snapshots.delete(agentId);
    for (const [externalThreadId, owner] of this.#routineSessions)
      if (owner === agentId) this.#routineSessions.delete(externalThreadId);
    this.#dropCachedSnapshot(agentId);
    this.#snapshotUsedAt.delete(agentId);
    this.#evictedSnapshots.delete(agentId);
    this.#conversationSignatures.delete(agentId);
  }

  withConversationTransaction<T>(
    agentId: string,
    work: (transaction: ConversationTransaction) => ConversationTransactionResult<T>,
    onRollback?: () => void,
  ): T {
    const previousAgent = this.requireKnownAgent(agentId);
    const previousSnapshot = this.snapshot(agentId);
    const restorePreviousState = () => {
      onRollback?.();
      if (previousAgent.threadId === null) {
        this.#store.restoreThreadIdentity(agentId, previousAgent.threadId, previousAgent.updatedAt);
      }
      if (previousSnapshot) this.#keepSnapshot(agentId, previousSnapshot);
      else {
        this.#dropCachedSnapshot(agentId);
        this.#snapshots.delete(agentId);
        this.#snapshotUsedAt.delete(agentId);
      }
    };
    let published: ConversationSnapshot | undefined;
    let clonedToOriginal: Map<ConversationMessage, ConversationMessage> | undefined;
    return withDatabaseTransaction(
      this.#store.database,
      () => {
        const threadId = this.#store.ensureThreadIdNow(agentId);
        const prepared = prepareTransactionSnapshot(this.ensureSnapshot(agentId, threadId));
        prepared.snapshot.threadId = threadId;
        clonedToOriginal = prepared.clonedToOriginal;
        const outcome = work({ threadId, snapshot: prepared.snapshot });
        published = outcome.snapshot;
        return outcome.result;
      },
      restorePreviousState,
      () => {
        if (!published) return;
        if (published.threadId) this.#store.database.keepNewMessagesAfterStored(published.threadId, published.messages);
        sortConversationMessages(published.messages);
        const digests = messageDigests();
        const detachedForEmit = clonedToOriginal
          ? separateTransactionClones(published, clonedToOriginal, digests)
          : undefined;
        const live = this.loadedSnapshot(agentId);
        if (live && live.threadId === published.threadId) published = copySnapshotContents(live, published);
        const signature = conversationContentSignature(published, digests.hash);
        this.#keepSnapshot(agentId, published, digests, signature);
        this.#publishPrepared(published, signature, detachedForEmit);
      },
    );
  }

  withThreadTransaction<T>(
    agentId: string,
    threadId: string,
    work: (transaction: ConversationTransaction) => ConversationTransactionResult<T>,
  ): T {
    const current = this.ensureSnapshot(agentId, threadId);
    let published: ConversationSnapshot | undefined;
    let clonedToOriginal: Map<ConversationMessage, ConversationMessage> | undefined;
    return withDatabaseTransaction(
      this.#store.database,
      () => {
        const prepared = prepareTransactionSnapshot(current);
        clonedToOriginal = prepared.clonedToOriginal;
        const outcome = work({ threadId, snapshot: prepared.snapshot });
        published = outcome.snapshot;
        return outcome.result;
      },
      undefined,
      () => {
        if (!published) return;
        if (published.threadId) this.#store.database.keepNewMessagesAfterStored(published.threadId, published.messages);
        sortConversationMessages(published.messages);
        const digests = messageDigests();
        const detachedForEmit = clonedToOriginal
          ? separateTransactionClones(published, clonedToOriginal, digests)
          : undefined;
        published = copySnapshotContents(current, published);
        this.#setSnapshot(agentId, published, digests);
        this.#publishPrepared(published, conversationContentSignature(published, digests.hash), detachedForEmit);
      },
    );
  }

  requireKnownAgent(agentId: string): AgentSummary {
    const agent = this.#getAgent
      ? this.#getAgent(agentId)
      : this.#listAgents().find((candidate) => candidate.id === agentId);
    if (!agent) throw new Error(sourceText("error.agent.unknown", { id: agentId }));
    return agent;
  }
}

function evictedSnapshot(
  threadId: string,
  snapshot: ConversationSnapshot,
  cached: CachedSnapshot | undefined,
): EvictedSnapshot {
  return { threadId, snapshot: cached?.outsideWindowMessageIds.size ? undefined : new WeakRef(snapshot) };
}

function boundedConversationSnapshot(
  snapshot: ConversationSnapshot,
  digests = messageDigests(),
  signature?: string,
  outsideWindow: ReadonlySet<string> = NO_MESSAGE_IDS,
): CachedSnapshot {
  const activeMessages = snapshot.activeTurnId
    ? snapshot.messages.filter((message) => isActiveMessage(message, snapshot.activeTurnId))
    : [];
  const active = new Set(activeMessages);
  const allCompletedMessages = snapshot.messages.filter((message) => !active.has(message));
  const insideWindow =
    outsideWindow.size === 0
      ? allCompletedMessages
      : allCompletedMessages.filter((message) => !outsideWindow.has(message.id));
  const recentMessages = insideWindow.slice(-CONVERSATION_SNAPSHOT_MESSAGE_LIMIT);
  const recent = new Set(recentMessages);
  let completedMessages = withMailboxMessages(
    insideWindow === allCompletedMessages
      ? allCompletedMessages
      : [...allCompletedMessages.filter((message) => !recent.has(message)), ...recentMessages],
    recentMessages,
    activeMessages,
  );
  let totalBytes = digests.snapshotBytes(snapshot, [...completedMessages, ...activeMessages]);
  if (totalBytes > CONVERSATION_CACHE_BYTES_LIMIT && completedMessages.length > 0) {
    const removed = oldestMessagesToRemove(
      completedMessages,
      activeMessages,
      totalBytes - CONVERSATION_CACHE_BYTES_LIMIT,
      digests,
    );
    if (removed.size > 0) {
      completedMessages = completedMessages.filter((message) => !removed.has(message));
      totalBytes = digests.snapshotBytes(snapshot, [...completedMessages, ...activeMessages]);
    }
  }
  const retainedAllMessages =
    completedMessages.length === allCompletedMessages.length &&
    completedMessages.length + activeMessages.length === snapshot.messages.length;
  const retained = new Set([...completedMessages, ...activeMessages]);
  const bounded: ConversationSnapshot = retainedAllMessages
    ? snapshot
    : {
        ...snapshot,
        messages: snapshot.messages.filter((message) => retained.has(message)),
      };
  const messages = bounded.messages;
  const messageSignatures = new Map<string, string>();
  for (const message of messages) messageSignatures.set(message.id, digests.signature(message));
  const omittedMessageIds = new Set<string>();
  if (!retainedAllMessages) {
    for (const message of snapshot.messages) {
      if (!messageSignatures.has(message.id)) omittedMessageIds.add(message.id);
    }
  }
  const activeMessageIds = new Set<string>();
  for (const message of activeMessages) activeMessageIds.add(message.id);
  const outsideWindowMessageIds = new Set<string>();
  for (const message of completedMessages) {
    if (!recent.has(message)) outsideWindowMessageIds.add(message.id);
  }
  const boundedTextSize = textSize(bounded);
  return {
    snapshot: bounded,
    bytes: totalBytes,
    usedAt: Date.now(),
    signature:
      signature !== undefined && bounded === snapshot ? signature : conversationContentSignature(bounded, digests.hash),
    textSize: boundedTextSize,
    accountedTextSize: boundedTextSize,
    activeTurnId: bounded.activeTurnId,
    activeMessageIds,
    messageSignatures,
    omittedMessageIds,
    outsideWindowMessageIds,
    windowedFrom: undefined,
  };
}

function isImmutableCompletedMessage(message: ConversationMessage, activeTurnId: string | null): boolean {
  if (message.status === "streaming") return false;
  if (activeTurnId !== null && message.turnId === activeTurnId) return false;
  if (hasActiveDelivery(message)) return false;
  if (message.imageGeneration !== undefined || message.videoGeneration !== undefined) return false;
  if (message.questionPrompt !== undefined && message.questionPrompt.resolution === null) return false;
  if (message.uiBlock !== undefined && message.uiBlock.state.status === "pending") return false;
  if (message.nearPayment !== undefined && message.nearPayment.state === "sending") return false;
  if (message.subagents?.some((subagent) => subagent.status === "running")) return false;
  return true;
}

function prepareTransactionSnapshot(snapshot: ConversationSnapshot): {
  snapshot: ConversationSnapshot;
  clonedToOriginal: Map<ConversationMessage, ConversationMessage>;
} {
  const clonedToOriginal = new Map<ConversationMessage, ConversationMessage>();
  const messages = snapshot.messages.map((message) => {
    if (isImmutableCompletedMessage(message, snapshot.activeTurnId)) return message;
    const copy = structuredClone(message);
    clonedToOriginal.set(copy, message);
    return copy;
  });
  return { snapshot: { ...snapshot, messages }, clonedToOriginal };
}

function separateTransactionClones(
  published: ConversationSnapshot,
  clonedToOriginal: ReadonlyMap<ConversationMessage, ConversationMessage>,
  digests: MessageDigests,
): Map<ConversationMessage, ConversationMessage> {
  const detachedForEmit = new Map<ConversationMessage, ConversationMessage>();
  if (clonedToOriginal.size === 0) return detachedForEmit;
  for (let index = 0; index < published.messages.length; index += 1) {
    const message = published.messages[index];
    if (!message) continue;
    const original = clonedToOriginal.get(message);
    if (!original || digests.hash(message) !== digests.hash(original)) continue;
    published.messages[index] = original;
    detachedForEmit.set(original, message);
  }
  return detachedForEmit;
}

function cloneWithDetachedMessages(
  snapshot: ConversationSnapshot,
  detachedForEmit: Map<ConversationMessage, ConversationMessage>,
): ConversationSnapshot {
  return {
    ...snapshot,
    messages: snapshot.messages.map((message) => {
      if (isImmutableCompletedMessage(message, snapshot.activeTurnId)) return message;
      const detached = detachedForEmit.get(message);
      if (detached) {
        detachedForEmit.delete(message);
        return detached;
      }
      return structuredClone(message);
    }),
  };
}

function withMailboxMessages(
  completed: readonly ConversationMessage[],
  recent: ConversationMessage[],
  active: readonly ConversationMessage[],
): ConversationMessage[] {
  const older = completed.slice(0, completed.length - recent.length);
  if (older.length === 0) return recent;
  const queued = new Set(older.filter(hasActiveDelivery));
  let oldest: string | undefined;
  for (const message of [...recent, ...active, ...queued])
    if (oldest === undefined || message.createdAt < oldest) oldest = message.createdAt;
  const from = oldest;
  if (from === undefined) return recent;
  let completedLeft =
    MAILBOX_CONVERSATION_MESSAGE_LIMIT -
    [...recent, ...active].filter((message) => isMailboxMessage(message) && !hasActiveDelivery(message)).length;
  const sent = older
    .filter((message) => !queued.has(message) && isMailboxMessage(message) && message.createdAt >= from)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const kept = new Set(queued);
  for (const message of sent) {
    if (completedLeft <= 0) break;
    kept.add(message);
    completedLeft -= 1;
  }
  return [...older.filter((message) => kept.has(message)), ...recent];
}

function isMailboxMessage(message: ConversationMessage): boolean {
  return message.delivery !== undefined || message.exchange !== undefined;
}

function isActiveMessage(message: ConversationMessage, activeTurnId: string | null): boolean {
  return activeTurnId !== null && (message.turnId === activeTurnId || message.status === "streaming");
}

function snapshotCacheBytes(snapshot: ConversationSnapshot, digests: MessageDigests): number {
  return digests.snapshotBytes(snapshot, snapshot.messages);
}

function textSize(snapshot: ConversationSnapshot): number {
  let size = snapshot.messages.length;
  for (const message of snapshot.messages) size += message.text.length;
  return size;
}

function copySnapshotContents(target: ConversationSnapshot, source: ConversationSnapshot): ConversationSnapshot {
  target.threadId = source.threadId;
  target.activeTurnId = source.activeTurnId;
  target.revision = source.revision;
  target.messages = source.messages;
  return target;
}

function oldestMessagesToRemove(
  messages: readonly ConversationMessage[],
  active: readonly ConversationMessage[],
  excessBytes: number,
  digests: MessageDigests,
): Set<ConversationMessage> {
  let removed = new Set<ConversationMessage>();
  for (let count = 1; count <= messages.length; count += 1) {
    const kept = new Set(withMailboxMessages(messages, messages.slice(count), active));
    removed = new Set(messages.slice(0, count).filter((message) => !kept.has(message)));
    let bytes = 0;
    for (const message of removed) bytes += digests.bytes(message);
    if (bytes >= excessBytes) break;
  }
  return removed;
}

interface PendingReplacedMessageEmit {
  readonly messageId: string;
  waitingEventType: string | null;
  readonly timer: NodeJS.Timeout;
}

interface MessageDigests {
  readonly hash: (message: ConversationMessage) => string;
  readonly signature: (message: ConversationMessage) => string;
  readonly bytes: (message: ConversationMessage) => number;
  readonly snapshotBytes: (snapshot: ConversationSnapshot, messages: readonly ConversationMessage[]) => number;
}

function messageDigests(): MessageDigests {
  const perCall = new Map<ConversationMessage, { readonly hash: string; readonly bytes: number }>();
  const signatures = new Map<ConversationMessage, string>();
  const digest = (message: ConversationMessage) => {
    let entry = perCall.get(message);
    if (entry === undefined) {
      entry = conversationMessageDigest(message);
      perCall.set(message, entry);
    }
    return entry;
  };
  const hash = (message: ConversationMessage): string => digest(message).hash;
  const bytes = (message: ConversationMessage): number => digest(message).bytes + 1;
  return {
    hash,
    signature: (message) => {
      let signature = signatures.get(message);
      if (signature === undefined) {
        const stored = withoutQueuePositions(message);
        signature = stored === message ? hash(message) : conversationMessageHash(JSON.stringify(stored));
        signatures.set(message, signature);
      }
      return signature;
    },
    bytes,
    snapshotBytes: (snapshot, messages) => {
      let size = Buffer.byteLength(JSON.stringify({ ...snapshot, messages: [] }), "utf8");
      for (const message of messages) size += bytes(message);
      return messages.length > 0 ? size - 1 : size;
    },
  };
}
