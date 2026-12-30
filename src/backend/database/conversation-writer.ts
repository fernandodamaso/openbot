import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AgentSummary,
  ConversationMessage,
  ConversationSnapshot,
  ImageGenerationInfo,
  QueueDeliveryStatus,
} from "@openbot/contracts/ipc";
import {
  mergeImageGenerationInfo,
  ROUTINE_QUIET_ANSWER_ITEM_TYPE,
  ROUTINE_REPORTED_ANSWER_ITEM_TYPE,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { perfTimed } from "../perf-probe-hooks";
import { shortMessageId } from "../short-message-id";
import type { AgentRoster } from "./agent-roster";
import { isCountedUsageMessage, recordThreadUsageMessage } from "./agent-usage";
import { type DatabaseCore, deleteReceiptsOf, deleteThreadAttachments } from "./database-core";
import {
  databaseRow,
  databaseRows,
  optionalStringColumn,
  requiredNumberColumn,
  requiredStringColumn,
} from "./database-rows";
import {
  isDeletedThreadMessage,
  moveReadCursorsBeforeRemoval,
  recordDeletedThreadHistory,
  recordDeletedThreadMessage,
  withoutDeletedMessages,
} from "./deleted-thread-messages";
import { storedConversationMessage } from "./legacy-conversation-message";
import { deleteThreadProviderHistory } from "./provider-history-store";
import { cachedStatement } from "./statement-cache";
import { storedMessageId, storedMessageIds, withStoredIds } from "./stored-message-ids";
import {
  keepNewMessagesAfterStored,
  type MessageOrderInputs,
  messageOrderInputs,
  ROLE_RANK_SQL,
  readOrderInputs,
  refreshChangedOrder,
  refreshThreadOrder,
  STEERED_SQL,
} from "./thread-message-order";

const ACTIVE_DELIVERY_STATUSES: ReadonlySet<QueueDeliveryStatus> = new Set(["queued", "starting", "running"]);

export function hasActiveDelivery(message: ConversationMessage): boolean {
  if (message.delivery) return ACTIVE_DELIVERY_STATUSES.has(message.delivery.status);
  return (
    message.exchange?.direction === "outgoing" &&
    message.exchange.deliveries.some((delivery) => ACTIVE_DELIVERY_STATUSES.has(delivery.status))
  );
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

export function cloneConversationSnapshot(snapshot: ConversationSnapshot): ConversationSnapshot {
  return {
    ...snapshot,
    messages: snapshot.messages.map((message) =>
      isImmutableCompletedMessage(message, snapshot.activeTurnId) ? message : structuredClone(message),
    ),
  };
}

export function withoutQueuePositions(message: ConversationMessage): ConversationMessage {
  const { delivery, exchange } = message;
  const hasDeliveryPosition = delivery !== undefined && delivery.position !== null;
  const hasExchangePosition = exchange?.deliveries.some((item) => item.position !== null) === true;
  if (!hasDeliveryPosition && !hasExchangePosition) return message;
  return {
    ...message,
    ...(hasDeliveryPosition ? { delivery: { ...delivery, position: null } } : {}),
    ...(hasExchangePosition && exchange
      ? { exchange: { ...exchange, deliveries: exchange.deliveries.map((item) => ({ ...item, position: null })) } }
      : {}),
  };
}

export interface ConversationWriterOptions {
  core: DatabaseCore;
  roster: AgentRoster;
}

const UPSERT_THREAD_MESSAGE_SQL = `
  INSERT INTO projection_thread_messages (
    thread_id, message_id, turn_id, author, status, item_type, created_at,
    ordinal, message_json, last_event_sequence
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(thread_id, message_id) DO UPDATE SET
    turn_id = excluded.turn_id,
    author = excluded.author,
    status = excluded.status,
    item_type = excluded.item_type,
    created_at = excluded.created_at,
    ordinal = excluded.ordinal,
    message_json = excluded.message_json,
    last_event_sequence = excluded.last_event_sequence
`;

export class ConversationWriter {
  readonly #core: DatabaseCore;
  readonly #roster: AgentRoster;
  readonly #streamedEvents = new StreamedEventSequences();

  constructor(options: ConversationWriterOptions) {
    this.#core = options.core;
    this.#roster = options.roster;
  }

  persistConversation(
    written: ConversationSnapshot,
    eventType: string,
    payload: unknown = {},
    commandId?: string,
  ): ConversationSnapshot {
    if (!written.threadId) return cloneConversationSnapshot(written);
    const threadId = written.threadId;
    const snapshot = {
      ...written,
      messages: withoutDeletedMessages(this.#core.connection, threadId, written.messages),
    };
    const recovery = conversationRecoveryState(this.#core.connection, threadId, snapshot.activeTurnId);
    const freshCommandId = commandId === undefined;
    const effectiveCommandId = commandId ?? `conversation:${eventType}:${randomUUID()}`;
    const result = this.#core.dispatch(
      effectiveCommandId,
      [
        {
          aggregateType: "thread",
          aggregateId: threadId,
          eventType,
          payload: { detail: payload, snapshot, recovery },
        },
      ],
      (db, sequences) => {
        const sequence = sequences[0] ?? snapshot.revision;
        const agent = this.#roster.getAgent(snapshot.agentId);
        if (!agent) throw new Error(`Unknown agent for conversation: ${snapshot.agentId}`);
        this.#roster.ensureThreadProjection(db, agent, sequence);
        db.prepare(
          `UPDATE projection_threads
           SET active_turn_id = ?, updated_at = ?, last_event_sequence = ? WHERE thread_id = ?`,
        ).run(snapshot.activeTurnId, new Date().toISOString(), sequence, snapshot.threadId);
        const messageIds = new Set(snapshot.messages.map((message) => message.id));
        const staleMessageIds = databaseRows(
          db.prepare("SELECT message_id FROM projection_thread_messages WHERE thread_id = ?").all(threadId),
        )
          .map((row) => requiredStringColumn(row, "message_id"))
          .filter((messageId) => !messageIds.has(messageId));
        const deleteMessage = db.prepare(
          "DELETE FROM projection_thread_messages WHERE thread_id = ? AND message_id = ?",
        );
        const deleteAttachments = db.prepare(
          "DELETE FROM projection_attachments WHERE owner_kind = 'thread-message' AND owner_id = ?",
        );
        for (const messageId of staleMessageIds) {
          deleteAttachments.run(`${threadId}:${messageId}`);
          deleteMessage.run(threadId, messageId);
        }
        const upsert = db.prepare(UPSERT_THREAD_MESSAGE_SQL);
        const insertAttachment = db.prepare(`
          INSERT OR REPLACE INTO projection_attachments
            (attachment_id, owner_kind, owner_id, name, path, metadata_json, created_at, last_event_sequence)
          VALUES (?, 'thread-message', ?, ?, '', ?, ?, ?)
        `);
        snapshot.messages.forEach((message, ordinal) => {
          recordThreadUsageMessage(db, agent, snapshot.threadId, message);
          upsert.run(
            snapshot.threadId,
            message.id,
            message.turnId ?? null,
            message.author,
            message.status,
            message.itemType ?? null,
            message.createdAt,
            ordinal,
            JSON.stringify(message),
            sequence,
          );
          for (const attachment of message.attachments ?? []) {
            insertAttachment.run(
              `${snapshot.threadId}:${message.id}:${attachment.id}`,
              `${snapshot.threadId}:${message.id}`,
              attachment.name,
              JSON.stringify(attachment),
              message.createdAt,
              sequence,
            );
          }
        });
        db.prepare(`
          INSERT INTO projection_thread_activities
            (activity_id, thread_id, turn_id, activity_type, payload_json, created_at, last_event_sequence)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          randomUUID(),
          snapshot.threadId,
          activityTurnId(eventType, payload, snapshot.activeTurnId),
          eventType,
          JSON.stringify(payload),
          new Date().toISOString(),
          sequence,
        );
        if (snapshot.activeTurnId) {
          db.prepare(`
            INSERT INTO projection_turns
              (turn_id, thread_id, provider_session_id, status, started_at, completed_at, last_event_sequence)
            VALUES (?, ?, (
              SELECT id FROM projection_provider_sessions
              WHERE thread_id = ? AND state = 'active' ORDER BY created_at DESC LIMIT 1
            ), 'running', ?, NULL, ?)
            ON CONFLICT(turn_id) DO UPDATE SET status = 'running', last_event_sequence = excluded.last_event_sequence
            WHERE projection_turns.completed_at IS NULL
          `).run(snapshot.activeTurnId, snapshot.threadId, snapshot.threadId, new Date().toISOString(), sequence);
        }
        if (isTurnEndEvent(eventType) && isDynamicRecord(payload) && "turnId" in payload && isString(payload.turnId)) {
          const status =
            "status" in payload && isString(payload.status)
              ? payload.status
              : eventType === "turn.interrupted-by-restart"
                ? "interrupted"
                : "completed";
          db.prepare(
            `UPDATE projection_turns
             SET status = ?, completed_at = ?, last_event_sequence = ?
             WHERE thread_id = ? AND turn_id = ?`,
          ).run(status, new Date().toISOString(), sequence, snapshot.threadId, payload.turnId);
        }
        refreshThreadOrder(db, threadId);
        pruneConversationSnapshots(db, threadId, sequence);
        return { revision: sequence };
      },
      { freshCommandId, keepsEvent: freshCommandId },
    );
    return { ...cloneConversationSnapshot(snapshot), revision: result.revision };
  }

  persistStreamingMessage(input: {
    snapshot: ConversationSnapshot;
    messageId: string;
    eventType: string;
    detail?: unknown;
    timestampsNormalized?: boolean;
  }): number {
    const { snapshot } = input;
    const threadId = snapshot.threadId;
    const messageId = threadId ? storedMessageId(this.#core.connection, threadId, input.messageId) : input.messageId;
    if (threadId && isDeletedThreadMessage(this.#core.connection, threadId, messageId)) {
      return this.#threadRevision(threadId);
    }
    if (!threadId) return snapshot.revision;
    const liveIndex = snapshot.messages.findLastIndex((candidate) => candidate.id === input.messageId);
    if (liveIndex < 0) return this.#threadRevision(threadId);
    const live = snapshot.messages[liveIndex];
    if (!live) return this.#threadRevision(threadId);
    let message = messageId === live.id ? live : { ...live, id: messageId };
    if (!input.timestampsNormalized) {
      const normalized = [message];
      if (keepNewMessagesAfterStored(this.#core.connection, threadId, normalized)) {
        message = normalized[0] ?? message;
        if (message.createdAt !== live.createdAt) {
          snapshot.messages[liveIndex] = { ...live, createdAt: message.createdAt };
        }
      }
    }
    const messageJson = JSON.stringify(message);
    const detailJson = JSON.stringify(input.detail ?? {}) ?? "{}";
    const payloadJson = `{"detail":${detailJson},"streamedMessage":${messageJson},"activeTurnId":${JSON.stringify(snapshot.activeTurnId)}}`;
    const streamedEvent = { threadId, messageId, eventType: input.eventType };
    const remembered = this.#streamedEvents.get(this.#core.connection, streamedEvent);
    if (remembered !== undefined) {
      const updatedRevision = this.#tryUpdateStreamingMessageInPlace({
        snapshot,
        threadId,
        message,
        messageJson,
        payloadJson,
        streamedEvent,
        remembered,
      });
      if (updatedRevision !== null) {
        this.#streamedEvents.set(this.#core.connection, streamedEvent, {
          sequence: updatedRevision,
          commandId: remembered.commandId,
        });
        return updatedRevision;
      }
    }
    const commandId = `conversation:${input.eventType}:${randomUUID()}`;
    const revision = this.#core.dispatch(
      commandId,
      [
        {
          aggregateType: "thread",
          aggregateId: threadId,
          eventType: input.eventType,
          payloadJson,
        },
      ],
      (txDb, sequences) => {
        const sequence = sequences[0] ?? snapshot.revision;
        perfTimed("db.supersedeStreamed", () =>
          supersedeStreamedMessageEvents(
            this.#core,
            streamedEvent,
            sequence,
            this.#streamedEvents.get(txDb, streamedEvent),
          ),
        );
        this.#projectStreamingMessage(txDb, snapshot, threadId, message, messageJson, sequence);
        return { revision: sequence };
      },
      { freshCommandId: true, keepsEvent: true },
    ).revision;
    this.#streamedEvents.set(this.#core.connection, streamedEvent, { sequence: revision, commandId });
    return revision;
  }

  #tryUpdateStreamingMessageInPlace(input: {
    snapshot: ConversationSnapshot;
    threadId: string;
    message: ConversationMessage;
    messageJson: string;
    payloadJson: string;
    streamedEvent: StreamedEvent;
    remembered: RememberedStreamedEvent;
  }): number | null {
    const { snapshot, threadId, message, messageJson, payloadJson, streamedEvent, remembered } = input;
    const reservedRevision = this.#core.connection.isTransaction ? null : this.#core.reserveSequence();
    return this.#core.dispatch(
      remembered.commandId,
      [],
      (txDb) => {
        const revision = reservedRevision ?? allocateTransactionSequence(this.#core);
        if (revision <= remembered.sequence) return null;
        const now = new Date().toISOString();
        const updated = this.#core
          .statement(
            `UPDATE orchestration_events
             SET sequence = ?, occurred_at = ?, payload_json = ?
             WHERE sequence = ? AND command_id = ? AND aggregate_type = 'thread' AND aggregate_id = ? AND event_type = ?`,
          )
          .run(
            revision,
            now,
            payloadJson,
            remembered.sequence,
            remembered.commandId,
            threadId,
            streamedEvent.eventType,
          );
        if (Number(updated.changes) === 0) return null;
        this.#core
          .statement(
            `UPDATE orchestration_command_receipts
             SET accepted_at = ?, first_sequence = ?, last_sequence = ?, result_json = ?
             WHERE command_id = ?`,
          )
          .run(now, revision, revision, JSON.stringify({ revision }), remembered.commandId);
        this.#projectStreamingMessage(txDb, snapshot, threadId, message, messageJson, revision, now);
        return revision;
      },
      { freshCommandId: true },
    );
  }

  #projectStreamingMessage(
    txDb: DatabaseSync,
    snapshot: ConversationSnapshot,
    threadId: string,
    message: ConversationMessage,
    messageJson: string,
    sequence: number,
    now = new Date().toISOString(),
  ): void {
    const threadUpdate = this.#core
      .statement(
        `UPDATE projection_threads
         SET active_turn_id = ?, updated_at = ?, last_event_sequence = ?
         WHERE thread_id = ? AND agent_id = ?
           AND EXISTS (SELECT 1 FROM projection_agents WHERE agent_id = ?)`,
      )
      .run(snapshot.activeTurnId, now, sequence, threadId, snapshot.agentId, snapshot.agentId);
    let agent: AgentSummary | undefined;
    if (Number(threadUpdate.changes) === 0) {
      agent = this.#roster.getAgent(snapshot.agentId);
      if (!agent) throw new Error(`Unknown agent for conversation: ${snapshot.agentId}`);
      this.#roster.ensureThreadProjection(txDb, agent, sequence);
      this.#core
        .statement(
          `UPDATE projection_threads
           SET active_turn_id = ?, updated_at = ?, last_event_sequence = ? WHERE thread_id = ?`,
        )
        .run(snapshot.activeTurnId, now, sequence, threadId);
    }
    const stored = storedMessageKey(this.#core, threadId, message.id);
    const sameKey = stored !== null && hasStoredKey(stored, message);
    const skipOrderRefresh =
      sameKey && stored.keyed === 1 && message.author === "assistant" && !message.steered && !message.exchange;
    const orderBefore = skipOrderRefresh ? null : readOrderInputs(txDb, threadId, [message.id]);
    if (sameKey) {
      this.#core
        .statement(
          `UPDATE projection_thread_messages SET status = ?, message_json = ?, last_event_sequence = ?
           WHERE thread_id = ? AND message_id = ?`,
        )
        .run(message.status, messageJson, sequence, threadId, message.id);
    } else {
      const ordinal = stored ? requiredNumberColumn(stored, "ordinal") : nextOrdinal(this.#core, threadId);
      this.#core
        .statement(UPSERT_THREAD_MESSAGE_SQL)
        .run(
          threadId,
          message.id,
          message.turnId ?? null,
          message.author,
          message.status,
          message.itemType ?? null,
          message.createdAt,
          ordinal,
          messageJson,
          sequence,
        );
    }
    if (orderBefore !== null) refreshChangedOrder(txDb, threadId, orderBefore, [message.id]);
    if (isCountedUsageMessage(message)) {
      const usageAgent = agent ?? this.#roster.getAgent(snapshot.agentId);
      if (!usageAgent) throw new Error(`Unknown agent for conversation: ${snapshot.agentId}`);
      recordThreadUsageMessage(txDb, usageAgent, threadId, message);
    }
  }

  appendConversationMessage(input: {
    agentId: string;
    threadId: string;
    activeTurnId: string | null;
    message: ConversationMessage;
    eventType: string;
    detail?: unknown;
    commandId?: string;
  }): number {
    if (isDeletedThreadMessage(this.#core.connection, input.threadId, input.message.id)) {
      return this.#threadRevision(input.threadId);
    }
    const normalized = [input.message];
    keepNewMessagesAfterStored(this.#core.connection, input.threadId, normalized);
    const message = normalized[0] ?? input.message;
    const freshCommandId = input.commandId === undefined;
    const result = this.#core.dispatch(
      input.commandId ?? `conversation:${input.eventType}:${randomUUID()}`,
      [
        {
          aggregateType: "thread",
          aggregateId: input.threadId,
          eventType: input.eventType,
          occurredAt: message.createdAt,
          payload: {
            detail: input.detail ?? {},
            appendedMessage: message,
            activeTurnId: input.activeTurnId,
          },
        },
      ],
      (db, sequences) => {
        const sequence = sequences[0] ?? 0;
        const agent = this.#roster.getAgent(input.agentId);
        if (!agent || agent.threadId !== input.threadId) {
          throw new Error(`Unknown agent thread for conversation append: ${input.agentId}`);
        }
        this.#roster.ensureThreadProjection(db, agent, sequence);
        const ordinal = nextOrdinal(this.#core, input.threadId);
        this.#core
          .statement(
            `INSERT INTO projection_thread_messages (
             thread_id, message_id, turn_id, author, status, item_type, created_at,
             ordinal, message_json, last_event_sequence
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            input.threadId,
            message.id,
            message.turnId ?? null,
            message.author,
            message.status,
            message.itemType ?? null,
            message.createdAt,
            ordinal,
            JSON.stringify(message),
            sequence,
          );
        refreshChangedOrder(db, input.threadId, new Map(), [message.id]);
        recordThreadUsageMessage(db, agent, input.threadId, message);
        for (const attachment of message.attachments ?? []) {
          this.#core
            .statement(
              `INSERT INTO projection_attachments
               (attachment_id, owner_kind, owner_id, name, path, metadata_json, created_at, last_event_sequence)
             VALUES (?, 'thread-message', ?, ?, '', ?, ?, ?)`,
            )
            .run(
              `${input.threadId}:${message.id}:${attachment.id}`,
              `${input.threadId}:${message.id}`,
              attachment.name,
              JSON.stringify(attachment),
              message.createdAt,
              sequence,
            );
        }
        this.#core
          .statement(
            `UPDATE projection_threads
           SET active_turn_id = ?, updated_at = ?, last_event_sequence = ? WHERE thread_id = ?`,
          )
          .run(input.activeTurnId, message.createdAt, sequence, input.threadId);
        this.#core
          .statement(
            `INSERT INTO projection_thread_activities
             (activity_id, thread_id, turn_id, activity_type, payload_json, created_at, last_event_sequence)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            randomUUID(),
            input.threadId,
            message.turnId ?? input.activeTurnId,
            input.eventType,
            JSON.stringify(input.detail ?? {}),
            message.createdAt,
            sequence,
          );
        return { revision: sequence };
      },
      { freshCommandId, keepsEvent: freshCommandId },
    );
    return result.revision;
  }

  changedConversationMessages(
    threadId: string,
    written: readonly ConversationMessage[],
    known: ReadonlyMap<string, ConversationMessage> = new Map(),
  ): ConversationMessage[] {
    const stored = withStoredIds(this.#core.connection, threadId, written);
    const kept = new Set(withoutDeletedMessages(this.#core.connection, threadId, stored));
    const messages: ConversationMessage[] = [];
    const unknownStoredIds: string[] = [];
    for (let index = 0; index < written.length; index += 1) {
      const message = written[index];
      const storedMessage = stored[index];
      if (!message || !storedMessage || !kept.has(storedMessage)) continue;
      messages.push(message);
      if (!known.has(message.id)) unknownStoredIds.push(storedMessage.id);
    }
    if (messages.length === 0) return [];
    const fetched = new Map<string, ConversationMessage | null>();
    if (unknownStoredIds.length > 0)
      for (const row of databaseRows(
        this.#core
          .statement(
            `SELECT message_id, message_json FROM projection_thread_messages
             WHERE thread_id = ? AND message_id IN (SELECT value FROM json_each(?))`,
          )
          .all(threadId, JSON.stringify(unknownStoredIds)),
      ))
        fetched.set(
          shortMessageId(requiredStringColumn(row, "message_id")),
          storedConversationMessage(JSON.parse(requiredStringColumn(row, "message_json"))),
        );
    return messages.filter((message) => {
      const existing = known.get(message.id) ?? fetched.get(message.id);
      if (!existing) return true;
      return !sameJsonNormalized(
        withoutQueuePositions(mergeLiveMessage(existing, message)),
        withoutQueuePositions(existing),
      );
    });
  }

  persistConversationChanges(input: {
    agentId: string;
    threadId: string;
    activeTurnId: string | null;
    changedMessages: readonly ConversationMessage[];
    removedMessageIds?: readonly string[];
    eventType: string;
    detail?: unknown;
    commandId?: string;
    deletedMessageIds?: readonly string[];
    scrubEvents?: boolean;
    timestampsNormalized?: boolean;
  }): number {
    const stored = (ids: readonly string[] = []) => storedMessageIds(this.#core.connection, input.threadId, ids);
    const deletedMessageIds = stored(input.deletedMessageIds);
    const written = withStoredIds(this.#core.connection, input.threadId, input.changedMessages);
    const removedMessageIds = [...new Set([...stored(input.removedMessageIds), ...deletedMessageIds])];
    const pendingDeletions = new Set(deletedMessageIds);
    const changedMessages = withoutDeletedMessages(
      this.#core.connection,
      input.threadId,
      pendingDeletions.size ? written.filter((message) => !pendingDeletions.has(message.id)) : written,
    );
    if (!input.timestampsNormalized) keepNewMessagesAfterStored(this.#core.connection, input.threadId, changedMessages);
    const freshCommandId = input.commandId === undefined;
    const result = this.#core.dispatch(
      input.commandId ?? `conversation:${input.eventType}:${randomUUID()}`,
      [
        {
          aggregateType: "thread",
          aggregateId: input.threadId,
          eventType: input.eventType,
          payload: {
            detail: input.detail ?? {},
            changedMessages,
            removedMessageIds,
            activeTurnId: input.activeTurnId,
          },
        },
      ],
      (db, sequences) => {
        const sequence = sequences[0] ?? 0;
        const agent = this.#roster.getAgent(input.agentId);
        const threadOwner = databaseRow(
          this.#core.statement("SELECT agent_id FROM projection_threads WHERE thread_id = ?").get(input.threadId),
        );
        if (
          !agent ||
          (threadOwner ? requiredStringColumn(threadOwner, "agent_id") !== agent.id : agent.threadId !== input.threadId)
        ) {
          throw new Error(`Unknown agent for conversation changes: ${input.agentId}`);
        }
        if (!threadOwner) this.#roster.ensureThreadProjection(db, agent, sequence);
        const writtenMessageIds = [...changedMessages.map((message) => message.id), ...removedMessageIds];
        const orderBefore =
          removedMessageIds.length > 0
            ? readOrderInputs(db, input.threadId, removedMessageIds)
            : new Map<string, MessageOrderInputs>();
        const seenBefore = new Set<string>(orderBefore.keys());
        const orderAfter = new Map<string, MessageOrderInputs>();
        const findOrdinal = this.#core.statement(
          `SELECT ordinal, message_json, NULLIF(turn_id, '') AS turn, created_at, group_id IS NOT NULL AS keyed,
                  created_at || char(0) || ordinal || char(0) || (${ROLE_RANK_SQL}) || char(0) || (${STEERED_SQL}) AS inputs
           FROM projection_thread_messages WHERE thread_id = ? AND message_id = ?`,
        );
        const nextOrdinal = this.#core.statement(
          "SELECT COALESCE(MAX(ordinal), -1) + 1 AS ordinal FROM projection_thread_messages WHERE thread_id = ?",
        );
        const upsert = this.#core.statement(UPSERT_THREAD_MESSAGE_SQL);
        const deleteAttachments = this.#core.statement(
          "DELETE FROM projection_attachments WHERE owner_kind = 'thread-message' AND owner_id = ?",
        );
        const insertAttachment = this.#core.statement(`
          INSERT OR REPLACE INTO projection_attachments
            (attachment_id, owner_kind, owner_id, name, path, metadata_json, created_at, last_event_sequence)
          VALUES (?, 'thread-message', ?, ?, '', ?, ?, ?)
        `);
        let appendOrdinal: number | undefined;
        for (const imported of changedMessages) {
          const existingRow = databaseRow(findOrdinal.get(input.threadId, imported.id));
          const wasKeyed = existingRow !== null && requiredNumberColumn(existingRow, "keyed") === 1;
          if (!seenBefore.has(imported.id)) {
            seenBefore.add(imported.id);
            if (existingRow) {
              orderBefore.set(imported.id, {
                turn: optionalStringColumn(existingRow, "turn"),
                inputs: requiredStringColumn(existingRow, "inputs"),
                createdAt: requiredStringColumn(existingRow, "created_at"),
                keyed: wasKeyed,
              });
            }
          }
          const existing = existingRow
            ? storedConversationMessage(JSON.parse(requiredStringColumn(existingRow, "message_json")))
            : null;
          const message = existing ? mergeLiveMessage(existing, imported) : imported;
          let ordinal: number;
          if (existingRow) {
            ordinal = requiredNumberColumn(existingRow, "ordinal");
          } else {
            appendOrdinal ??= requiredNumberColumn(
              databaseRow(nextOrdinal.get(input.threadId)) ?? { ordinal: 0 },
              "ordinal",
            );
            ordinal = appendOrdinal;
            appendOrdinal += 1;
          }
          upsert.run(
            input.threadId,
            message.id,
            message.turnId ?? null,
            message.author,
            message.status,
            message.itemType ?? null,
            message.createdAt,
            ordinal,
            JSON.stringify(message),
            sequence,
          );
          orderAfter.set(message.id, messageOrderInputs(message, ordinal, wasKeyed));
          recordThreadUsageMessage(db, agent, input.threadId, message);
          const nextAttachments = message.attachments ?? [];
          if ((existing?.attachments?.length ?? 0) > 0) deleteAttachments.run(`${input.threadId}:${message.id}`);
          for (const attachment of nextAttachments) {
            insertAttachment.run(
              `${input.threadId}:${message.id}:${attachment.id}`,
              `${input.threadId}:${message.id}`,
              attachment.name,
              JSON.stringify(attachment),
              message.createdAt,
              sequence,
            );
          }
        }
        const deleteMessage = this.#core.statement(
          "DELETE FROM projection_thread_messages WHERE thread_id = ? AND message_id = ?",
        );
        const deletedAt = new Date().toISOString();
        for (const messageId of deletedMessageIds)
          recordDeletedThreadMessage(db, input.threadId, messageId, deletedAt, input.scrubEvents);
        for (const messageId of removedMessageIds) {
          if (!pendingDeletions.has(messageId)) moveReadCursorsBeforeRemoval(db, input.threadId, messageId);
          deleteAttachments.run(`${input.threadId}:${messageId}`);
          deleteMessage.run(input.threadId, messageId);
          orderAfter.delete(messageId);
        }
        if (writtenMessageIds.length > 0)
          refreshChangedOrder(db, input.threadId, orderBefore, writtenMessageIds, orderAfter);
        this.#core
          .statement(
            `UPDATE projection_threads
           SET active_turn_id = ?, updated_at = ?, last_event_sequence = ? WHERE thread_id = ?`,
          )
          .run(input.activeTurnId, new Date().toISOString(), sequence, input.threadId);
        if (input.activeTurnId) {
          this.#core
            .statement(`
            INSERT INTO projection_turns
              (turn_id, thread_id, provider_session_id, status, started_at, completed_at, last_event_sequence)
            VALUES (?, ?, (
              SELECT id FROM projection_provider_sessions
              WHERE thread_id = ? AND state = 'active' ORDER BY created_at DESC LIMIT 1
            ), 'running', ?, NULL, ?)
            ON CONFLICT(turn_id) DO UPDATE SET status = 'running', last_event_sequence = excluded.last_event_sequence
            WHERE projection_turns.completed_at IS NULL
          `)
            .run(input.activeTurnId, input.threadId, input.threadId, new Date().toISOString(), sequence);
        }
        if (isTurnEndEvent(input.eventType) && isDynamicRecord(input.detail) && isString(input.detail.turnId)) {
          const status = isString(input.detail.status)
            ? input.detail.status
            : input.eventType === "turn.interrupted-by-restart"
              ? "interrupted"
              : "completed";
          this.#core
            .statement(
              `UPDATE projection_turns
             SET status = ?, completed_at = ?, last_event_sequence = ?
             WHERE thread_id = ? AND turn_id = ?`,
            )
            .run(status, new Date().toISOString(), sequence, input.threadId, input.detail.turnId);
        }
        if (input.eventType === "turn.interrupted-by-restart") {
          this.#interruptOpenTurns(input.threadId, sequence);
        }
        this.#core
          .statement(`
          INSERT INTO projection_thread_activities
            (activity_id, thread_id, turn_id, activity_type, payload_json, created_at, last_event_sequence)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
          .run(
            randomUUID(),
            input.threadId,
            activityTurnId(input.eventType, input.detail, input.activeTurnId),
            input.eventType,
            JSON.stringify(input.detail ?? {}),
            new Date().toISOString(),
            sequence,
          );
        if (input.eventType === CONVERSATION_UPDATED && input.commandId === undefined)
          supersedePreviousConversationUpdate(db, input.threadId, sequence, changedMessages, input.activeTurnId);
        return { revision: sequence };
      },
      { freshCommandId, keepsEvent: freshCommandId },
    );
    return result.revision;
  }

  deleteThreadHistory(input: { agentId: string; threadId: string }): number {
    const eventType = "conversation.history-deleted";
    return this.#core.dispatch(
      `conversation:${eventType}:${randomUUID()}`,
      [
        {
          aggregateType: "thread",
          aggregateId: input.threadId,
          eventType,
          payload: { detail: {}, changedMessages: [], removedMessageIds: [], activeTurnId: null },
        },
      ],
      (db, sequences) => {
        const sequence = sequences[0] ?? 0;
        const threadOwner = databaseRow(
          db.prepare("SELECT agent_id FROM projection_threads WHERE thread_id = ?").get(input.threadId),
        );
        if (!threadOwner || requiredStringColumn(threadOwner, "agent_id") !== input.agentId)
          throw new Error(`Unknown agent for conversation changes: ${input.agentId}`);
        recordDeletedThreadHistory(db, input.threadId, new Date().toISOString());
        deleteThreadProviderHistory(db, input.threadId);
        deleteThreadAttachments(db, input.threadId);
        db.prepare("DELETE FROM projection_thread_messages WHERE thread_id = ?").run(input.threadId);
        db.prepare("DELETE FROM projection_thread_summaries WHERE thread_id = ?").run(input.threadId);
        const summaryEvents =
          "FROM orchestration_events WHERE aggregate_type = 'thread' AND aggregate_id = ? AND event_type = 'thread.summary-created'";
        const summaryCommands = databaseRows(
          db.prepare(`SELECT DISTINCT command_id ${summaryEvents}`).all(input.threadId),
        ).map((row) => requiredStringColumn(row, "command_id"));
        db.prepare(
          `DELETE FROM projection_thread_activities WHERE thread_id = ? AND last_event_sequence IN (SELECT sequence ${summaryEvents})`,
        ).run(input.threadId, input.threadId);
        db.prepare(`DELETE ${summaryEvents}`).run(input.threadId);
        deleteReceiptsOf(db, summaryCommands);
        db.prepare("UPDATE projection_threads SET updated_at = ?, last_event_sequence = ? WHERE thread_id = ?").run(
          new Date().toISOString(),
          sequence,
          input.threadId,
        );
        return sequence;
      },
    );
  }

  upsertProviderHistoryMessage(input: {
    agentId: string;
    threadId: string;
    activeTurnId?: string | null;
    message: ConversationMessage;
    eventType?: string;
    detail?: unknown;
  }): number {
    const eventType = input.eventType ?? "provider-history.message-imported";
    if (isDeletedThreadMessage(this.#core.connection, input.threadId, input.message.id)) {
      return this.#threadRevision(input.threadId);
    }
    const existingBeforeWrite = databaseRow(
      this.#core
        .statement(
          `SELECT message_json FROM projection_thread_messages
           WHERE thread_id = ? AND message_id = ?`,
        )
        .get(input.threadId, input.message.id),
    );
    if (existingBeforeWrite && input.activeTurnId === undefined) {
      const existingMessage = storedConversationMessage(
        JSON.parse(requiredStringColumn(existingBeforeWrite, "message_json")),
      );
      if (
        existingMessage &&
        JSON.stringify(mergeImportedMessage(existingMessage, input.message)) === JSON.stringify(existingMessage)
      ) {
        return this.#threadRevision(input.threadId);
      }
    }
    const result = this.#core.dispatch(
      `conversation:${eventType}:${randomUUID()}`,
      [
        {
          aggregateType: "thread",
          aggregateId: input.threadId,
          eventType,
          occurredAt: input.message.createdAt,
          payload: {
            detail: input.detail ?? {},
            importedMessage: input.message,
            ...(input.activeTurnId === undefined ? {} : { activeTurnId: input.activeTurnId }),
          },
        },
      ],
      (db, sequences) => {
        const sequence = sequences[0] ?? 0;
        const agent = this.#roster.getAgent(input.agentId);
        if (!agent) {
          throw new Error(`Unknown agent thread for provider history: ${input.agentId}`);
        }
        const threadRow = databaseRow(
          this.#core.statement("SELECT agent_id FROM projection_threads WHERE thread_id = ?").get(input.threadId),
        );
        if (threadRow && requiredStringColumn(threadRow, "agent_id") !== agent.id) {
          throw new Error(`Provider history thread belongs to another agent: ${input.threadId}`);
        }
        if (!threadRow) {
          if (agent.threadId !== input.threadId) {
            throw new Error(`Unknown provider history thread: ${input.threadId}`);
          }
          this.#roster.ensureThreadProjection(db, agent, sequence);
        }
        const existingRow = databaseRow(
          this.#core
            .statement(
              `SELECT ordinal, message_json FROM projection_thread_messages
               WHERE thread_id = ? AND message_id = ?`,
            )
            .get(input.threadId, input.message.id),
        );
        const existing = existingRow
          ? storedConversationMessage(JSON.parse(requiredStringColumn(existingRow, "message_json")))
          : null;
        const message = existing ? mergeImportedMessage(existing, input.message) : input.message;
        const orderBefore = readOrderInputs(db, input.threadId, [message.id]);
        const ordinal = existingRow
          ? requiredNumberColumn(existingRow, "ordinal")
          : nextOrdinal(this.#core, input.threadId);
        this.#core
          .statement(
            `INSERT INTO projection_thread_messages (
             thread_id, message_id, turn_id, author, status, item_type, created_at,
             ordinal, message_json, last_event_sequence
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(thread_id, message_id) DO UPDATE SET
             turn_id = excluded.turn_id,
             author = excluded.author,
             status = excluded.status,
             item_type = excluded.item_type,
             created_at = excluded.created_at,
             ordinal = excluded.ordinal,
             message_json = excluded.message_json,
             last_event_sequence = excluded.last_event_sequence`,
          )
          .run(
            input.threadId,
            message.id,
            message.turnId ?? null,
            message.author,
            message.status,
            message.itemType ?? null,
            message.createdAt,
            ordinal,
            JSON.stringify(message),
            sequence,
          );
        refreshChangedOrder(db, input.threadId, orderBefore, [message.id]);
        recordThreadUsageMessage(db, agent, input.threadId, message);
        for (const attachment of message.attachments ?? []) {
          this.#core
            .statement(
              `INSERT OR REPLACE INTO projection_attachments
               (attachment_id, owner_kind, owner_id, name, path, metadata_json, created_at, last_event_sequence)
             VALUES (?, 'thread-message', ?, ?, '', ?, ?, ?)`,
            )
            .run(
              `${input.threadId}:${message.id}:${attachment.id}`,
              `${input.threadId}:${message.id}`,
              attachment.name,
              JSON.stringify(attachment),
              message.createdAt,
              sequence,
            );
        }
        if (input.activeTurnId !== undefined) {
          this.#core
            .statement(
              `UPDATE projection_threads
             SET active_turn_id = ?, updated_at = ?, last_event_sequence = ? WHERE thread_id = ?`,
            )
            .run(input.activeTurnId, new Date().toISOString(), sequence, input.threadId);
        } else {
          this.#core
            .statement(`UPDATE projection_threads SET updated_at = ?, last_event_sequence = ? WHERE thread_id = ?`)
            .run(new Date().toISOString(), sequence, input.threadId);
        }
        this.#core
          .statement(
            `INSERT INTO projection_thread_activities
             (activity_id, thread_id, turn_id, activity_type, payload_json, created_at, last_event_sequence)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            randomUUID(),
            input.threadId,
            message.turnId ?? input.activeTurnId ?? null,
            eventType,
            JSON.stringify(input.detail ?? {}),
            input.message.createdAt,
            sequence,
          );
        return { revision: sequence };
      },
      { freshCommandId: true, keepsEvent: true },
    );
    return result.revision;
  }

  #interruptOpenTurns(threadId: string, sequence: number): void {
    const statement = this.#core.statement(`
      UPDATE projection_turns
      SET last_event_sequence = $sequence, completed_at = COALESCE(completed_at, $now), status = 'interrupted'
      WHERE status = 'running' AND thread_id = $thread
    `);
    statement.run({ thread: threadId, sequence, now: new Date().toISOString() });
  }

  #threadRevision(threadId: string): number {
    const revision = databaseRow(
      this.#core.connection
        .prepare("SELECT last_event_sequence FROM projection_threads WHERE thread_id = ?")
        .get(threadId),
    );
    return revision ? requiredNumberColumn(revision, "last_event_sequence") : 0;
  }
}

export function isTurnEndEvent(eventType: string): boolean {
  return ["turn.completed", "turn.reconciled-after-restart", "turn.interrupted-by-restart"].includes(eventType);
}

export function activityTurnId(eventType: string, detail: unknown, activeTurnId: string | null): string | null {
  return isTurnEndEvent(eventType) && isDynamicRecord(detail) && isString(detail.turnId) ? detail.turnId : activeTurnId;
}

function keptUnsavedImage(
  existing: ConversationMessage,
  imported: ConversationMessage,
  imageGeneration: ImageGenerationInfo | undefined,
): Partial<ConversationMessage> {
  if (
    existing.itemType !== "image_generation" ||
    (existing.status !== "failed" && existing.status !== "interrupted") ||
    existing.attachments?.length ||
    imported.attachments?.length
  )
    return {};
  const stored = existing.imageGeneration;
  const providerFailure =
    existing.status === "failed" && imported.status === "failed" ? imageGeneration?.error : undefined;
  return {
    status: existing.status,
    ...(stored?.error === undefined
      ? {}
      : { imageGeneration: { ...(imageGeneration ?? stored), error: providerFailure ?? stored.error } }),
  };
}

function storedMessageKey(core: DatabaseCore, threadId: string, messageId: string): DynamicRecord | null {
  return databaseRow(
    core
      .statement(
        `SELECT ordinal, turn_id, author, item_type, created_at, group_id IS NOT NULL AS keyed
         FROM projection_thread_messages
         WHERE thread_id = ? AND message_id = ?`,
      )
      .get(threadId, messageId),
  );
}

function hasStoredKey(stored: DynamicRecord, message: ConversationMessage): boolean {
  return (
    stored.turn_id === (message.turnId ?? null) &&
    stored.author === message.author &&
    stored.item_type === (message.itemType ?? null) &&
    stored.created_at === message.createdAt
  );
}

function nextOrdinal(core: DatabaseCore, threadId: string): number {
  const next = databaseRow(
    core
      .statement("SELECT COALESCE(MAX(ordinal), -1) + 1 AS ordinal FROM projection_thread_messages WHERE thread_id = ?")
      .get(threadId),
  );
  return next ? requiredNumberColumn(next, "ordinal") : 0;
}

export function mergeImportedMessage(
  existing: ConversationMessage,
  imported: ConversationMessage,
): ConversationMessage {
  const attachments = mergeValues(existing.attachments, imported.attachments, (attachment) => attachment.id);
  const reactions = mergeValues(existing.reactions, imported.reactions, (reaction) => JSON.stringify(reaction));
  const turnId = existing.turnId ?? imported.turnId;
  const imageGeneration = mergeImageGenerationInfo(existing.imageGeneration, imported.imageGeneration);
  return {
    ...existing,
    ...imported,
    ...(existing.itemType === ROUTINE_REPORTED_ANSWER_ITEM_TYPE || existing.itemType === ROUTINE_QUIET_ANSWER_ITEM_TYPE
      ? { itemType: existing.itemType }
      : {}),
    id: existing.id,
    author: existing.author,
    createdAt: existing.createdAt,
    ...(turnId === undefined ? {} : { turnId }),
    ...(attachments === undefined ? {} : { attachments }),
    ...(reactions === undefined ? {} : { reactions }),
    ...(imported.delivery === undefined && existing.delivery ? { delivery: existing.delivery } : {}),
    ...(imported.exchange === undefined && existing.exchange ? { exchange: existing.exchange } : {}),
    ...(imported.senderMember === undefined && existing.senderMember ? { senderMember: existing.senderMember } : {}),
    ...(imageGeneration ? { imageGeneration } : {}),
    ...keptUnsavedImage(existing, imported, imageGeneration),
  };
}

function sameJsonNormalized(live: unknown, stored: unknown): boolean {
  if (typeof live === "number") {
    if (!Number.isFinite(live)) return stored === null;
    return Object.is(live === 0 ? 0 : live, stored);
  }
  if (typeof live === "string" || typeof live === "boolean" || live === null) return live === stored;
  if (Array.isArray(live)) {
    if (!Array.isArray(stored) || live.length !== stored.length) return false;
    for (let index = 0; index < live.length; index += 1) {
      const item = live[index];
      if (item === undefined) {
        if (stored[index] !== null) return false;
      } else if (!sameJsonNormalized(item, stored[index])) return false;
    }
    return true;
  }
  if (!isDynamicRecord(live)) return false;
  if (!isDynamicRecord(stored)) return false;
  if (Object.getPrototypeOf(stored) !== Object.prototype) return false;
  let liveCount = 0;
  for (const key of Object.keys(live)) {
    const value = live[key];
    if (value === undefined) continue;
    if (!Object.hasOwn(stored, key) || !sameJsonNormalized(value, stored[key])) return false;
    liveCount += 1;
  }
  return liveCount === Object.keys(stored).length;
}

export function mergeLiveMessage(existing: ConversationMessage, updated: ConversationMessage): ConversationMessage {
  const turnId = updated.turnId ?? existing.turnId;
  const merged: ConversationMessage = {
    ...existing,
    ...updated,
    id: existing.id,
    author: existing.author,
    createdAt: updated.delivery ? updated.createdAt : existing.createdAt,
    ...(turnId === undefined ? {} : { turnId }),
  };
  if (updated.delivery && !updated.steered) delete merged.steered;
  return merged;
}

function mergeValues<T>(
  existing: T[] | undefined,
  imported: T[] | undefined,
  key: (value: T) => string,
): T[] | undefined {
  if (existing === undefined && imported === undefined) return undefined;
  const values = new Map((existing ?? []).map((value) => [key(value), value]));
  for (const value of imported ?? []) values.set(key(value), value);
  return [...values.values()];
}

function conversationRecoveryState(
  db: DatabaseSync,
  threadId: string,
  activeTurnId: string | null,
): { turnProviderSessionIds: Record<string, string | null> } {
  const turnProviderSessionIds: Record<string, string | null> = {};
  for (const row of databaseRows(
    db.prepare("SELECT turn_id, provider_session_id FROM projection_turns WHERE thread_id = ?").all(threadId),
  )) {
    const turnId = requiredStringColumn(row, "turn_id");
    turnProviderSessionIds[turnId] = optionalStringColumn(row, "provider_session_id");
  }
  if (activeTurnId && !(activeTurnId in turnProviderSessionIds)) {
    const activeSession = databaseRow(
      db
        .prepare(
          `SELECT id FROM projection_provider_sessions
           WHERE thread_id = ? AND state = 'active'
           ORDER BY created_at DESC, last_event_sequence DESC LIMIT 1`,
        )
        .get(threadId),
    );
    turnProviderSessionIds[activeTurnId] = activeSession ? requiredStringColumn(activeSession, "id") : null;
  }
  return { turnProviderSessionIds };
}

interface StreamedEvent {
  threadId: string;
  messageId: string;
  eventType: string;
}

interface RememberedStreamedEvent {
  readonly sequence: number;
  readonly commandId: string;
}

const REMEMBERED_STREAMED_EVENTS = 1024;

class StreamedEventSequences {
  readonly #byDb = new WeakMap<DatabaseSync, Map<string, RememberedStreamedEvent>>();

  get(db: DatabaseSync, event: StreamedEvent): RememberedStreamedEvent | undefined {
    return this.#byDb.get(db)?.get(streamedEventKey(event));
  }

  set(db: DatabaseSync, event: StreamedEvent, remembered: RememberedStreamedEvent): void {
    let sequences = this.#byDb.get(db);
    if (!sequences) {
      sequences = new Map();
      this.#byDb.set(db, sequences);
    }
    const key = streamedEventKey(event);
    sequences.delete(key);
    sequences.set(key, remembered);
    if (sequences.size <= REMEMBERED_STREAMED_EVENTS) return;
    const oldest = sequences.keys().next().value;
    if (oldest !== undefined) sequences.delete(oldest);
  }
}

function streamedEventKey(event: StreamedEvent): string {
  return JSON.stringify([event.threadId, event.eventType, event.messageId]);
}

function allocateTransactionSequence(core: DatabaseCore): number {
  const row = databaseRow(
    core
      .statement(
        `SELECT MAX(
           COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'orchestration_events'), 0),
           COALESCE((SELECT MAX(sequence) FROM orchestration_events), 0)
         ) + 1 AS next_sequence`,
      )
      .get(),
  );
  const next = row ? requiredNumberColumn(row, "next_sequence") : 1;
  const moved = core.statement("UPDATE sqlite_sequence SET seq = ? WHERE name = 'orchestration_events'").run(next);
  if (Number(moved.changes) === 0) {
    core.statement("INSERT INTO sqlite_sequence (name, seq) VALUES ('orchestration_events', ?)").run(next);
  }
  return next;
}

const RECENT_STREAMED_EVENTS_LOOKBACK = 32;

function supersedeStreamedMessageEvents(
  core: DatabaseCore,
  event: StreamedEvent,
  retainedSequence: number,
  remembered: RememberedStreamedEvent | undefined,
): void {
  const { threadId, messageId, eventType } = event;
  if (remembered !== undefined && remembered.sequence < retainedSequence) {
    const removed = core
      .statement(
        `DELETE FROM orchestration_events
         WHERE sequence = ? AND command_id = ? AND aggregate_type = 'thread' AND aggregate_id = ? AND event_type = ?`,
      )
      .run(remembered.sequence, remembered.commandId, threadId, eventType);
    if (Number(removed.changes) > 0) {
      core.statement("DELETE FROM orchestration_command_receipts WHERE command_id = ?").run(remembered.commandId);
      return;
    }
  }
  const previous = databaseRow(
    core
      .statement(
        `SELECT e.sequence, e.command_id FROM projection_thread_messages m
       JOIN orchestration_events e ON e.sequence = m.last_event_sequence
       WHERE m.thread_id = ? AND m.message_id = ? AND e.aggregate_type = 'thread' AND e.aggregate_id = ?
         AND e.event_type = ? AND e.sequence < ? AND json_extract(e.payload_json, '$.streamedMessage.id') = ?`,
      )
      .get(threadId, messageId, threadId, eventType, retainedSequence, messageId),
  );
  if (previous) {
    core
      .statement("DELETE FROM orchestration_events WHERE sequence = ?")
      .run(requiredNumberColumn(previous, "sequence"));
    deleteReceiptsOf(core.connection, [requiredStringColumn(previous, "command_id")]);
    return;
  }
  const recent = databaseRow(
    core
      .statement(
        `SELECT sequence, command_id FROM (
           SELECT sequence, command_id, payload_json
           FROM orchestration_events
           WHERE aggregate_type = 'thread' AND aggregate_id = ? AND event_type = ? AND sequence < ?
           ORDER BY sequence DESC LIMIT ${RECENT_STREAMED_EVENTS_LOOKBACK}
         ) WHERE json_extract(payload_json, '$.streamedMessage.id') = ? LIMIT 1`,
      )
      .get(threadId, eventType, retainedSequence, messageId),
  );
  if (!recent) return;
  core.statement("DELETE FROM orchestration_events WHERE sequence = ?").run(requiredNumberColumn(recent, "sequence"));
  deleteReceiptsOf(core.connection, [requiredStringColumn(recent, "command_id")]);
}

export const CONVERSATION_UPDATED = "conversation.snapshot-updated";
export const GENERATED_UPDATE_COMMAND =
  /^conversation:conversation\.snapshot-updated:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function supersedePreviousConversationUpdate(
  db: DatabaseSync,
  threadId: string,
  sequence: number,
  changedMessages: readonly ConversationMessage[],
  activeTurnId: string | null,
): void {
  const previous = databaseRow(
    cachedStatement(
      db,
      `SELECT sequence, command_id, event_type FROM orchestration_events
         WHERE aggregate_type = 'thread' AND aggregate_id = ? AND sequence < ?
         ORDER BY sequence DESC LIMIT 1`,
    ).get(threadId, sequence),
  );
  if (!previous || requiredStringColumn(previous, "event_type") !== CONVERSATION_UPDATED) return;
  const commandId = requiredStringColumn(previous, "command_id");
  if (!GENERATED_UPDATE_COMMAND.test(commandId)) return;
  const previousSequence = requiredNumberColumn(previous, "sequence");
  const payload = databaseRow(
    cachedStatement(db, "SELECT payload_json FROM orchestration_events WHERE sequence = ?").get(previousSequence),
  );
  if (
    !payload ||
    !replacedUpdate(JSON.parse(requiredStringColumn(payload, "payload_json")), changedMessages, activeTurnId)
  )
    return;
  cachedStatement(db, "DELETE FROM projection_thread_activities WHERE thread_id = ? AND last_event_sequence = ?").run(
    threadId,
    previousSequence,
  );
  cachedStatement(db, "DELETE FROM orchestration_events WHERE sequence = ?").run(previousSequence);
  deleteReceiptsOf(db, [commandId]);
}

function replacedUpdate(
  previous: unknown,
  changedMessages: readonly ConversationMessage[],
  activeTurnId: string | null,
): boolean {
  if (!isDynamicRecord(previous) || previous.activeTurnId !== activeTurnId) return false;
  if (!Array.isArray(previous.removedMessageIds) || previous.removedMessageIds.length > 0) return false;
  const messages = previous.changedMessages;
  if (!Array.isArray(messages) || messages.length > changedMessages.length) return false;
  return messages.every((message, index) => {
    const next = changedMessages[index];
    if (!isDynamicRecord(message) || next === undefined || message.id !== next.id) return false;
    if (message.author !== next.author || (next.delivery === undefined && message.createdAt !== next.createdAt))
      return false;
    const nextKeys = new Set(Object.entries(next).flatMap(([key, value]) => (value === undefined ? [] : [key])));
    return Object.keys(message).every((key) => nextKeys.has(key));
  });
}

function pruneConversationSnapshots(db: DatabaseSync, threadId: string, retainedSequence: number): void {
  const supersededEvents = `
    aggregate_type = 'thread' AND aggregate_id = ? AND sequence < ?
      AND (json_type(payload_json, '$.snapshot') = 'object'
        OR json_type(payload_json, '$.streamedMessage') = 'object')`;
  db.prepare(
    `DELETE FROM projection_thread_activities
     WHERE thread_id = ? AND last_event_sequence IN (
       SELECT sequence FROM orchestration_events WHERE ${supersededEvents}
     )`,
  ).run(threadId, threadId, retainedSequence);
  const supersededCommandIds = databaseRows(
    db
      .prepare(`DELETE FROM orchestration_events WHERE ${supersededEvents} RETURNING command_id`)
      .all(threadId, retainedSequence),
  ).map((row) => requiredStringColumn(row, "command_id"));
  deleteReceiptsOf(db, supersededCommandIds);
}
