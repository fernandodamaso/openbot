import { randomUUID } from "node:crypto";
import {
  itemTypeCountsAsUnread,
  READ_EXCLUDED_ITEM_TYPE_PREFIXES,
  READ_EXCLUDED_ITEM_TYPES,
} from "@openbot/contracts/conversation-read";
import type { AgentSummary, ConversationReadState, ConversationSnapshot } from "@openbot/contracts/ipc";
import { isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import {
  type ConversationMarkerExclusions,
  conversationMarkerSqlFilter,
  ORDER_KEY_COLUMNS,
  ORDER_KEY_DESC,
  ORDERED_THREAD_MESSAGES,
} from "./database/conversation-queries";
import { supersedeAggregateEvents } from "./database/database-core";
import { decodeConversationMessageJson } from "./database/database-rows";
import { cachedStatement } from "./database/statement-cache";
import type { OpenBotDatabase } from "./openbot-database";
import { shortMessageId } from "./short-message-id";

const UNREAD_ITEM_TYPE_FILTER = [
  `item_type NOT IN (${READ_EXCLUDED_ITEM_TYPES.map((itemType) => `'${itemType}'`).join(", ")})`,
  ...READ_EXCLUDED_ITEM_TYPE_PREFIXES.map((prefix) => `item_type NOT LIKE '${prefix}%'`),
].join(" AND ");

const UNREAD_FILTER = `author != 'user' AND (item_type IS NULL OR (${UNREAD_ITEM_TYPE_FILTER}))`;

const UNREAD_MEMO_CURSORS_PER_THREAD = 64;
const UNREAD_MEMO_THREADS = 4096;

const LIST_THREAD_READ_STATUS_SQL = `SELECT
    t.value AS thread_id,
    r.thread_id IS NOT NULL AS has_read,
    r.through_message_id AS through_message_id,
    CASE
      WHEN r.through_message_id IS NULL THEN 0
      ELSE EXISTS (
        SELECT 1 FROM projection_thread_messages AS m
        WHERE m.thread_id = t.value AND m.message_id = r.through_message_id
      )
    END AS cursor_exists,
    (SELECT MAX(s.sequence) FROM sync_message_changes AS s
     WHERE s.scope = 'thread' AND s.owner_id = t.value) AS change_sequence
  FROM json_each(?) AS t
  LEFT JOIN projection_thread_reads AS r
    ON r.thread_id = t.value AND r.member_id = ?`;

interface ThreadUnreadMemo {
  readonly changeSequence: number | null;
  readonly states: Map<string | null, ConversationReadState>;
  readonly supportedCursors: Map<string, string | null>;
  readonly readableMessages: Map<string, boolean>;
}

export class ConversationReadStore {
  readonly #unreadMemo = new Map<string, ThreadUnreadMemo>();

  constructor(readonly database: OpenBotDatabase) {}

  listStates(
    memberId: string,
    agents: AgentSummary[],
    options: ConversationMarkerExclusions = {},
  ): Record<string, ConversationReadState> {
    if (agents.length <= 1 || this.database.connection.isTransaction) {
      return Object.fromEntries(
        agents.map((agent) => [agent.id, this.readStateForThread(memberId, agent.threadId, options)]),
      );
    }
    const threadIds: string[] = [];
    const seen = new Set<string>();
    for (const agent of agents) {
      if (agent.threadId && !seen.has(agent.threadId)) {
        seen.add(agent.threadId);
        threadIds.push(agent.threadId);
      }
    }
    if (threadIds.length === 0) {
      return Object.fromEntries(agents.map((agent) => [agent.id, emptyReadState()]));
    }
    const rows = cachedStatement(this.database.connection, LIST_THREAD_READ_STATUS_SQL).all(
      JSON.stringify(threadIds),
      memberId,
    );
    const prefetched = new Map<
      string,
      { stored: string | null | undefined; cursorExists: boolean; changeSequence: number | null }
    >();
    for (const row of rows) {
      if (!isDynamicRecord(row) || !isString(row.thread_id)) {
        throw new Error("The stored conversation read state is malformed.");
      }
      let stored: string | null | undefined;
      if (row.has_read === 1) {
        const through = row.through_message_id;
        if (through !== null && !isString(through)) {
          throw new Error("The stored conversation read cursor is malformed.");
        }
        stored = through;
      }
      const changeSequence = row.change_sequence;
      if (changeSequence !== null && !isNumber(changeSequence)) {
        throw new Error("The stored conversation read state is malformed.");
      }
      prefetched.set(row.thread_id, {
        stored,
        cursorExists: row.cursor_exists === 1,
        changeSequence,
      });
    }
    const result: Record<string, ConversationReadState> = {};
    for (const agent of agents) {
      const threadId = agent.threadId;
      if (!threadId) {
        result[agent.id] = emptyReadState();
        continue;
      }
      const info = prefetched.get(threadId);
      if (info && info.stored !== undefined && (info.stored === null || info.cursorExists)) {
        const memo = this.#threadMemoForSequence(threadId, info.changeSequence);
        const state = this.#stateFromDatabase(threadId, info.stored, memo);
        result[agent.id] = this.#withSupportedCursor(threadId, state, options, memo);
      } else {
        result[agent.id] = this.readStateForThread(memberId, threadId, options);
      }
    }
    return result;
  }

  readStateForThread(
    memberId: string,
    threadId: string | null,
    options: ConversationMarkerExclusions = {},
  ): ConversationReadState {
    if (!threadId) return emptyReadState();
    const stored = this.#storedCursor(threadId, memberId);
    let cursor: string | null;
    if (stored === undefined) {
      const baseline = this.#migrationCursor(threadId);
      cursor = baseline && !this.#messageExists(threadId, baseline) ? this.#latestMessageId(threadId) : baseline;
      this.#saveCursor(threadId, memberId, cursor, "initialized");
    } else if (stored !== null && !this.#messageExists(threadId, stored)) {
      cursor = this.#latestMessageId(threadId);
      this.#saveCursor(threadId, memberId, cursor, "initialized");
    } else {
      cursor = stored;
    }
    const memo = this.#activeThreadMemo(threadId);
    const state = this.#stateFromDatabase(threadId, cursor, memo);
    return this.#withSupportedCursor(threadId, state, options, memo);
  }

  adoptMemberState(sourceMemberId: string, targetMemberId: string): void {
    if (sourceMemberId === targetMemberId) return;
    const rows = this.database.connection
      .prepare(
        `SELECT thread_id, through_message_id FROM projection_thread_reads
         WHERE member_id = ?`,
      )
      .all(sourceMemberId);
    for (const value of rows) {
      if (!isDynamicRecord(value) || !isString(value.thread_id)) {
        throw new Error("The conversation read state is malformed.");
      }
      const cursor = value.through_message_id;
      if (cursor !== null && !isString(cursor)) {
        throw new Error("The conversation read cursor is malformed.");
      }
      if (this.#storedCursor(value.thread_id, targetMemberId) === undefined) {
        this.#saveCursor(value.thread_id, targetMemberId, cursor, "initialized");
      }
    }
  }

  readState(memberId: string, snapshot: ConversationSnapshot): ConversationReadState {
    if (!snapshot.threadId) return emptyReadState();
    const cursor = this.#storedCursor(snapshot.threadId, memberId);
    const stored = cursor && this.#shownCursor(snapshot, snapshot.threadId, cursor);
    if (stored === undefined) {
      const migrated = this.#migrationCursor(snapshot.threadId);
      const baseline = migrated && shortMessageId(migrated);
      const initialCursor =
        baseline && !snapshot.messages.some((message) => message.id === baseline)
          ? (snapshot.messages.at(-1)?.id ?? null)
          : baseline;
      return this.#initialize(memberId, snapshot, initialCursor);
    }
    if (stored !== null && !snapshot.messages.some((message) => message.id === stored)) {
      return this.#initialize(memberId, snapshot, snapshot.messages.at(-1)?.id ?? null);
    }
    return stateFromSnapshot(snapshot, stored);
  }

  markReadForThread(
    memberId: string,
    threadId: string | null,
    shownMessageId: string | null,
    options: ConversationMarkerExclusions = {},
  ): ConversationReadState {
    if (!threadId) return emptyReadState();
    const throughMessageId =
      shownMessageId && this.#lastStartedMessage(threadId, this.database.storedMessageId(threadId, shownMessageId));
    const requestedKey = throughMessageId ? this.#messageOrderKey(threadId, throughMessageId) : undefined;
    if (throughMessageId && !requestedKey) return this.readStateForThread(memberId, threadId, options);
    const stored = this.#storedCursor(threadId, memberId);
    let nextThroughMessageId = throughMessageId;
    if (stored && (!throughMessageId || this.#isAfter(threadId, stored, requestedKey))) {
      nextThroughMessageId = stored;
    }
    this.#saveCursor(threadId, memberId, nextThroughMessageId, "marked");
    const memo = this.#activeThreadMemo(threadId);
    return this.#withSupportedCursor(
      threadId,
      this.#stateFromDatabase(threadId, nextThroughMessageId, memo),
      options,
      memo,
    );
  }

  markUnreadForThread(
    memberId: string,
    threadId: string | null,
    shownMessageId: string | null = null,
    options: ConversationMarkerExclusions = {},
  ): ConversationReadState {
    if (!threadId) return emptyReadState();
    const fromMessageId = shownMessageId && this.database.storedMessageId(threadId, shownMessageId);
    const fromKey = fromMessageId ? this.#messageOrderKey(threadId, fromMessageId) : undefined;
    if (fromMessageId && !fromKey) throw new Error(sourceText("error.backend.readBoundaryUnavailable"));
    const throughMessageId = fromKey ? this.#messageBefore(threadId, fromKey) : null;
    this.#saveCursor(threadId, memberId, throughMessageId, "marked");
    const memo = this.#activeThreadMemo(threadId);
    return this.#withSupportedCursor(
      threadId,
      this.#stateFromDatabase(threadId, throughMessageId, memo),
      options,
      memo,
    );
  }

  markTurnsRead(
    threadId: string,
    turnIds: readonly string[],
    waitingSince: string | null,
    skipsMember: (memberId: string) => boolean,
  ): string[] {
    const throughMessageId = this.#lastMessageOfTurns(threadId, turnIds);
    if (!throughMessageId) return [];
    const [turnStartedAt] = this.#messageOrderKey(threadId, throughMessageId) ?? [];
    if (turnStartedAt === undefined || (waitingSince !== null && waitingSince <= turnStartedAt)) return [];
    return this.#memberIds().filter((memberId) => {
      if (skipsMember(memberId)) return false;
      const stored = this.#storedCursor(threadId, memberId);
      const cursor = stored === undefined ? this.#migrationCursor(threadId) : stored;
      const { firstUnreadMessageId } = this.#stateFromDatabase(threadId, cursor);
      if (!firstUnreadMessageId) return false;
      const unreadTurnId = this.#turnOfMessage(threadId, firstUnreadMessageId);
      if (!unreadTurnId || !turnIds.includes(unreadTurnId)) return false;
      if (this.#hasUnreadOfOtherTurns(threadId, firstUnreadMessageId, throughMessageId, turnIds)) return false;
      this.#saveCursor(threadId, memberId, throughMessageId, "marked");
      return true;
    });
  }

  #memberIds(): string[] {
    return cachedStatement(this.database.connection, "SELECT DISTINCT member_id FROM projection_thread_reads")
      .all()
      .map((row) => {
        if (!isDynamicRecord(row) || !isString(row.member_id)) {
          throw new Error("The conversation read member is malformed.");
        }
        return row.member_id;
      });
  }

  #turnOfMessage(threadId: string, messageId: string): string | null {
    const row = cachedStatement(
      this.database.connection,
      "SELECT turn_id FROM projection_thread_messages WHERE thread_id = ? AND message_id = ?",
    ).get(threadId, messageId);
    return isDynamicRecord(row) && isString(row.turn_id) ? row.turn_id : null;
  }

  #hasUnreadOfOtherTurns(
    threadId: string,
    fromMessageId: string,
    throughMessageId: string,
    turnIds: readonly string[],
  ): boolean {
    const from = this.#messageOrderKey(threadId, fromMessageId);
    const through = this.#messageOrderKey(threadId, throughMessageId);
    if (!from || !through) return false;
    return Boolean(
      cachedStatement(
        this.database.connection,
        `${ORDERED_THREAD_MESSAGES}
           SELECT 1 FROM ordered
           WHERE (${ORDER_KEY_COLUMNS}) > (?, ?, ?, ?, ?, ?, ?)
             AND (${ORDER_KEY_COLUMNS}) < (?, ?, ?, ?, ?, ?, ?)
             AND ${UNREAD_FILTER}
             AND message_id IN (
               SELECT message_id FROM projection_thread_messages
               WHERE thread_id = ? AND (turn_id IS NULL OR turn_id NOT IN (SELECT value FROM json_each(?)))
             )
           LIMIT 1`,
      ).get(threadId, ...from, ...through, threadId, JSON.stringify(turnIds)),
    );
  }

  #lastMessageOfTurns(threadId: string, turnIds: readonly string[]): string | null {
    const row = cachedStatement(
      this.database.connection,
      `${ORDERED_THREAD_MESSAGES}
         SELECT message_id FROM ordered
         WHERE message_id IN (
           SELECT message_id FROM projection_thread_messages WHERE thread_id = ? AND turn_id IN (SELECT value FROM json_each(?))
         )
         ORDER BY ${ORDER_KEY_DESC} LIMIT 1`,
    ).get(threadId, threadId, JSON.stringify(turnIds));
    return isDynamicRecord(row) && isString(row.message_id) ? row.message_id : null;
  }

  #withSupportedCursor(
    threadId: string,
    state: ConversationReadState,
    options: ConversationMarkerExclusions,
    memo: ThreadUnreadMemo | null,
  ): ConversationReadState {
    const through = this.#supportedCursor(threadId, state.throughMessageId, options, memo);
    const { unreadCount, firstUnreadMessageId: firstUnread } = this.#fromReadable(threadId, state, memo);
    return {
      unreadCount,
      firstUnreadMessageId: firstUnread && shortMessageId(firstUnread),
      throughMessageId: through && shortMessageId(through),
    };
  }

  #supportedCursor(
    threadId: string,
    throughMessageId: string | null,
    options: ConversationMarkerExclusions,
    memo: ThreadUnreadMemo | null,
  ): string | null {
    if (!throughMessageId) return null;
    if (!memo) {
      return this.database.supportedConversationCursor(threadId, throughMessageId, options);
    }
    const { supportedCursors } = memo;
    const key = `${throughMessageId}\n${conversationMarkerSqlFilter(options)}`;
    const known = supportedCursors.get(key);
    if (known !== undefined) return known;
    const supported = this.database.supportedConversationCursor(threadId, throughMessageId, options);
    if (supportedCursors.size >= UNREAD_MEMO_CURSORS_PER_THREAD) supportedCursors.clear();
    supportedCursors.set(key, supported);
    return supported;
  }

  #activeThreadMemo(threadId: string): ThreadUnreadMemo | null {
    return this.database.connection.isTransaction ? null : this.#threadMemo(threadId);
  }

  #threadMemoForSequence(threadId: string, changeSequence: number | null): ThreadUnreadMemo {
    const known = this.#unreadMemo.get(threadId);
    if (known?.changeSequence === changeSequence) return known;
    const memo: ThreadUnreadMemo = {
      changeSequence,
      states: new Map(),
      supportedCursors: new Map(),
      readableMessages: new Map(),
    };
    if (this.#unreadMemo.size >= UNREAD_MEMO_THREADS) this.#unreadMemo.clear();
    this.#unreadMemo.set(threadId, memo);
    return memo;
  }

  #threadMemo(threadId: string): ThreadUnreadMemo {
    return this.#threadMemoForSequence(threadId, this.database.threadMessageChangeSequence(threadId));
  }

  #storedCursor(threadId: string, memberId: string): string | null | undefined {
    const row = cachedStatement(
      this.database.connection,
      `SELECT through_message_id FROM projection_thread_reads
       WHERE thread_id = ? AND member_id = ?`,
    ).get(threadId, memberId);
    if (row === undefined) return undefined;
    if (!isDynamicRecord(row)) {
      throw new Error("The stored conversation read state is malformed.");
    }
    const value = row.through_message_id;
    if (value === null || isString(value)) return value;
    throw new Error("The stored conversation read cursor is malformed.");
  }

  #shownCursor({ messages }: ConversationSnapshot, threadId: string, cursor: string): string | null {
    const shownIds = new Set(messages.map((message) => message.id));
    let id: string | null = cursor;
    while (id && !shownIds.has(shortMessageId(id))) {
      const key = this.#messageOrderKey(threadId, id);
      if (!key) return cursor;
      id = this.#messageBefore(threadId, key);
    }
    return id && shortMessageId(id);
  }

  #fromReadable(threadId: string, state: ConversationReadState, memo: ThreadUnreadMemo | null): ConversationReadState {
    const next = state.firstUnreadMessageId;
    if (!next) return state;
    const knownReadable = memo?.readableMessages.get(next);
    let unreadable: boolean;
    if (knownReadable !== undefined) {
      unreadable = !knownReadable;
    } else {
      const row = cachedStatement(
        this.database.connection,
        "SELECT message_json FROM projection_thread_messages WHERE thread_id = ? AND message_id = ?",
      ).get(threadId, next);
      unreadable =
        isDynamicRecord(row) && isString(row.message_json) && !decodeConversationMessageJson(row.message_json).length;
      if (memo) {
        if (memo.readableMessages.size >= UNREAD_MEMO_CURSORS_PER_THREAD) memo.readableMessages.clear();
        memo.readableMessages.set(next, !unreadable);
      }
    }
    return unreadable ? this.#fromReadable(threadId, this.#stateFromDatabase(threadId, next, memo), memo) : state;
  }

  #messageExists(threadId: string, messageId: string): boolean {
    return Boolean(
      cachedStatement(
        this.database.connection,
        `SELECT 1 FROM projection_thread_messages
         WHERE thread_id = ? AND message_id = ? LIMIT 1`,
      ).get(threadId, messageId),
    );
  }

  #messageOrderKey(threadId: string, messageId: string): MessageOrderKey | undefined {
    const row = cachedStatement(
      this.database.connection,
      `${ORDERED_THREAD_MESSAGES}
       SELECT ${ORDER_KEY_COLUMNS} FROM ordered WHERE message_id = ?`,
    ).get(threadId, messageId);
    if (row === undefined) return undefined;
    if (
      !isDynamicRecord(row) ||
      !isString(row.group_start) ||
      !isNumber(row.group_first) ||
      !isString(row.group_id) ||
      !isNumber(row.turn_rank) ||
      !isString(row.created_at) ||
      !isNumber(row.ordinal) ||
      !isString(row.message_id)
    ) {
      throw new Error("The conversation message order is malformed.");
    }
    return [row.group_start, row.group_first, row.group_id, row.turn_rank, row.created_at, row.ordinal, row.message_id];
  }

  #isAfter(threadId: string, candidateMessageId: string, boundary: MessageOrderKey | undefined): boolean {
    if (!boundary) return false;
    return Boolean(
      cachedStatement(
        this.database.connection,
        `${ORDERED_THREAD_MESSAGES}
           SELECT 1 FROM ordered
           WHERE message_id = ? AND (${ORDER_KEY_COLUMNS}) > (?, ?, ?, ?, ?, ?, ?)`,
      ).get(threadId, candidateMessageId, ...boundary),
    );
  }

  #lastStartedMessage(threadId: string, messageId: string): string | null {
    let candidate: string | null = messageId;
    while (candidate && this.#waitsInQueue(threadId, candidate)) {
      const key = this.#messageOrderKey(threadId, candidate);
      candidate = key ? this.#messageBefore(threadId, key) : null;
    }
    return candidate;
  }

  #waitsInQueue(threadId: string, messageId: string): boolean {
    return Boolean(
      cachedStatement(
        this.database.connection,
        `SELECT 1 FROM projection_thread_messages
         WHERE thread_id = ? AND message_id = ? AND json_extract(message_json, '$.delivery.status') = 'queued'`,
      ).get(threadId, messageId),
    );
  }

  #messageBefore(threadId: string, boundary: MessageOrderKey): string | null {
    const row = cachedStatement(
      this.database.connection,
      `${ORDERED_THREAD_MESSAGES}
         SELECT message_id FROM ordered
         WHERE (${ORDER_KEY_COLUMNS}) < (?, ?, ?, ?, ?, ?, ?)
         ORDER BY ${ORDER_KEY_DESC} LIMIT 1`,
    ).get(threadId, ...boundary);
    if (row === undefined) return null;
    if (!isDynamicRecord(row) || !isString(row.message_id)) {
      throw new Error("The previous conversation message is malformed.");
    }
    return row.message_id;
  }

  #latestMessageId(threadId: string): string | null {
    const row = cachedStatement(
      this.database.connection,
      `${ORDERED_THREAD_MESSAGES}
         SELECT message_id FROM ordered ORDER BY ${ORDER_KEY_DESC} LIMIT 1`,
    ).get(threadId);
    if (row === undefined) return null;
    if (!isDynamicRecord(row) || !isString(row.message_id)) {
      throw new Error("The latest conversation message is malformed.");
    }
    return row.message_id;
  }

  #stateFromDatabase(
    threadId: string,
    throughMessageId: string | null,
    existingMemo?: ThreadUnreadMemo | null,
  ): ConversationReadState {
    const memo = existingMemo === undefined ? this.#activeThreadMemo(threadId) : existingMemo;
    if (!memo) return this.#unreadStateFromDatabase(threadId, throughMessageId);
    const known = memo.states.get(throughMessageId);
    if (known) return { ...known };
    const state = this.#unreadStateFromDatabase(threadId, throughMessageId);
    if (memo.states.size >= UNREAD_MEMO_CURSORS_PER_THREAD) memo.states.clear();
    memo.states.set(throughMessageId, state);
    return { ...state };
  }

  #unreadStateFromDatabase(threadId: string, throughMessageId: string | null): ConversationReadState {
    const boundaryKey = throughMessageId ? this.#messageOrderKey(threadId, throughMessageId) : undefined;
    const afterBoundary = boundaryKey ? `AND (${ORDER_KEY_COLUMNS}) > (?, ?, ?, ?, ?, ?, ?)` : "";
    const parameters = boundaryKey ? [threadId, ...boundaryKey, ...boundaryKey] : [threadId];
    const row = cachedStatement(
      this.database.connection,
      `${ORDERED_THREAD_MESSAGES}
       SELECT
         COUNT(*) AS unread_count,
         CASE
           WHEN COUNT(*) > 0 THEN (
             SELECT message_id FROM ordered
             WHERE 1 = 1 ${afterBoundary} AND ${UNREAD_FILTER}
             ORDER BY ${ORDER_KEY_COLUMNS} LIMIT 1
           )
         END AS message_id
       FROM ordered
       WHERE 1 = 1 ${afterBoundary} AND ${UNREAD_FILTER}`,
    ).get(...parameters);
    if (!isDynamicRecord(row) || !isNumber(row.unread_count)) {
      throw new Error("The conversation unread count is malformed.");
    }
    if (row.unread_count === 0) return { unreadCount: 0, firstUnreadMessageId: null, throughMessageId };
    if (!isString(row.message_id)) {
      throw new Error("The conversation unread count is malformed.");
    }
    return {
      unreadCount: row.unread_count,
      firstUnreadMessageId: row.message_id,
      throughMessageId,
    };
  }

  #migrationCursor(threadId: string): string | null {
    const row = cachedStatement(
      this.database.connection,
      `SELECT through_message_id FROM projection_thread_read_baselines
         WHERE thread_id = ?`,
    ).get(threadId);
    if (row === undefined) return null;
    if (!isDynamicRecord(row)) {
      throw new Error("The conversation read baseline is malformed.");
    }
    const value = row.through_message_id;
    if (value === null || isString(value)) return value;
    throw new Error("The conversation read baseline cursor is malformed.");
  }

  #initialize(
    memberId: string,
    snapshot: ConversationSnapshot,
    throughMessageId: string | null,
  ): ConversationReadState {
    if (!snapshot.threadId) return emptyReadState();
    const stored = throughMessageId && this.database.storedMessageId(snapshot.threadId, throughMessageId);
    this.#saveCursor(snapshot.threadId, memberId, stored, "initialized");
    return stateFromSnapshot(snapshot, throughMessageId);
  }

  #saveCursor(
    threadId: string,
    memberId: string,
    throughMessageId: string | null,
    event: "initialized" | "marked",
  ): void {
    if (this.#storedCursor(threadId, memberId) === throughMessageId) return;
    const updatedAt = new Date().toISOString();
    this.database.dispatch(
      `thread-read:${event}:${threadId}:${memberId}:${randomUUID()}`,
      [
        {
          aggregateType: "thread-read",
          aggregateId: `${threadId}:${memberId}`,
          eventType: `thread-read.${event}`,
          payload: { threadId, memberId, throughMessageId },
          occurredAt: updatedAt,
        },
      ],
      (db, sequences) => {
        const sequence = sequences[0];
        if (sequence !== undefined) supersedeAggregateEvents(db, "thread-read", `${threadId}:${memberId}`, sequence);
        db.prepare(
          `INSERT INTO projection_thread_reads (
             thread_id, member_id, through_message_id, updated_at
           ) VALUES (?, ?, ?, ?)
           ON CONFLICT(thread_id, member_id) DO UPDATE SET
             through_message_id = excluded.through_message_id,
             updated_at = excluded.updated_at`,
        ).run(threadId, memberId, throughMessageId, updatedAt);
        return null;
      },
    );
  }
}

function stateFromSnapshot(snapshot: ConversationSnapshot, throughMessageId: string | null): ConversationReadState {
  const throughIndex = throughMessageId
    ? snapshot.messages.findIndex((message) => message.id === throughMessageId)
    : -1;
  const unread = snapshot.messages
    .slice(throughIndex + 1)
    .filter((message) => message.author !== "user" && itemTypeCountsAsUnread(message.itemType));
  return {
    unreadCount: unread.length,
    firstUnreadMessageId: unread[0]?.id ?? null,
    throughMessageId,
  };
}

type MessageOrderKey = [
  groupStart: string,
  groupFirst: number,
  groupId: string,
  turnRank: number,
  createdAt: string,
  ordinal: number,
  messageId: string,
];

function emptyReadState(): ConversationReadState {
  return { unreadCount: 0, firstUnreadMessageId: null, throughMessageId: null };
}
