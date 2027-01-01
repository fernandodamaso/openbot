import { CHAT_VISUAL_ITEM_TYPE_PREFIX } from "@openbot/contracts/chat-visual";
import { sortConversationMessages } from "@openbot/contracts/conversation-order";
import { CUSTOM_WIDGET_EVENT_ITEM_TYPE_PREFIX } from "@openbot/contracts/custom-widgets";
import type {
  ConversationFileSearchPage,
  ConversationFileSearchResult,
  ConversationHistoryDate,
  ConversationMessage,
  ConversationPage,
  ConversationPageAnchor,
  ConversationPageInfo,
  ConversationSearchPage,
  ConversationSnapshot,
  SentMessageStats,
} from "@openbot/contracts/ipc";
import {
  AGENT_WELCOME_ITEM_TYPE,
  CHANNEL_RESUME_ITEM_TYPE,
  CONTEXT_RESET_ITEM_TYPE,
  DASHBOARD_PAGE_EVENT_ITEM_TYPE_PREFIX,
  HISTORY_DATES_LIMIT,
  HOSTED_SITE_EVENT_ITEM_TYPE_PREFIX,
  isAttachmentSummary,
  MARKETPLACE_SUGGESTION_ITEM_TYPE_PREFIX,
  ROUTINE_EVENT_ITEM_TYPE_PREFIX,
  ROUTINE_QUIET_ANSWER_ITEM_TYPE,
  ROUTINE_RUN_EVENT_ITEM_TYPE_PREFIX,
  SETTING_LINK_ITEM_TYPE_PREFIX,
  SKILL_EVENT_ITEM_TYPE_PREFIX,
  SKILL_SUGGESTION_ITEM_TYPE_PREFIX,
  USAGE_READING_ITEM_TYPE,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { shortMessageId } from "../short-message-id";
import {
  agentExclusion,
  decodeSearchCursor,
  emptySearchPage,
  encodeSearchCursor,
  escapeLike,
  type MessageSearchPlan,
  normalizeSearchQuery,
  runMessageSearch,
  searchTermCanUseIndex,
} from "./conversation-message-search";
import type { DatabaseCore } from "./database-core";
import {
  databaseRow,
  databaseRows,
  decodeConversationMessageJson,
  decodeConversationThreadRow,
  optionalNumberColumn,
  optionalStringColumn,
  requiredNumberColumn,
  requiredStringColumn,
} from "./database-rows";
import { withTransaction } from "./sqlite-transaction";
import { storedMessageId, storedMessageIds } from "./stored-message-ids";
import { COLLAPSE_WHITESPACE_FUNCTION, LOWERCASE_FUNCTION } from "./text-functions";

export interface ConversationQueriesOptions {
  core: DatabaseCore;
}

export interface ConversationMarkerExclusions {
  excludeRoutineEvents?: boolean;
  excludeRoutineRunEvents?: boolean;
  excludeHostedSiteEvents?: boolean;
  excludeRoutineQuietAnswers?: boolean;
  excludeSettingLinks?: boolean;
  excludeDashboardPageEvents?: boolean;
  excludeCustomWidgetEvents?: boolean;
  excludeUsageReadings?: boolean;
}

export interface ConversationPageOptions extends ConversationMarkerExclusions {
  history?: "exact" | "cursor";
}

interface ThreadExtent {
  readonly sequence: number;
  readonly keyedCount: number;
  readonly oldestAt: string | null;
}

const THREAD_EXTENT_CACHE_LIMIT = 256;
const LATEST_REPLY_CACHE_LIMIT = 1_024;
const LATEST_REPLY_CACHE_BYTES_LIMIT = 8 * 1024 * 1024;
const LATEST_REPLY_MAX_MESSAGE_BYTES = 256 * 1024;
const RECOVERY_MESSAGE_FILTER_SQL = `(
  message.status = 'streaming'
  OR message.message_json GLOB '*"questionPrompt"*'
  OR message.message_json GLOB '*"nearPayment"*'
  OR message.message_json GLOB '*"subagents"*'
)
AND (
  message.status = 'streaming'
  OR message.message_json GLOB '*"questionPrompt"*'
     AND json_type(message.message_json, '$.questionPrompt.resolution') = 'null'
     AND json_type(message.message_json, '$.questionPrompt') = 'object'
  OR message.message_json GLOB '*"nearPayment"*'
     AND json_extract(message.message_json, '$.nearPayment.state') = 'sending'
  OR message.message_json GLOB '*"subagents"*'
     AND json_extract(message.message_json, '$.itemType') = 'subagents'
     AND EXISTS (
       SELECT 1 FROM json_each(message.message_json, '$.subagents')
       WHERE json_extract(value, '$.status') = 'running'
     )
)`;

export class ConversationQueries {
  readonly #core: DatabaseCore;
  readonly #threadExtents = new Map<string, ThreadExtent>();
  #searchStateLoaded = false;
  #messageSearchBackfilled = false;
  #backfillAfterRowid = 0;
  readonly #latestReplies = new Map<
    string,
    { agentId: string; revision: number; message: ConversationMessage | null; bytes: number }
  >();
  #latestReplyBytes = 0;

  constructor(options: ConversationQueriesOptions) {
    this.#core = options.core;
  }

  #ensureSearchStateLoaded(): void {
    if (this.#searchStateLoaded) return;
    const row = databaseRow(
      this.#core.statement("SELECT backfilled, after_rowid FROM thread_message_search_state WHERE id = 1").get(),
    );
    if (row) {
      this.#messageSearchBackfilled = requiredNumberColumn(row, "backfilled") === 1;
      this.#backfillAfterRowid = requiredNumberColumn(row, "after_rowid");
    }
    this.#searchStateLoaded = true;
  }

  #saveSearchState(backfilled: boolean, afterRowid: number): void {
    this.#core
      .statement(
        `INSERT INTO thread_message_search_state (id, backfilled, after_rowid)
         VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET backfilled = excluded.backfilled, after_rowid = excluded.after_rowid`,
      )
      .run(backfilled ? 1 : 0, afterRowid);
    this.#messageSearchBackfilled = backfilled;
    this.#backfillAfterRowid = afterRowid;
    this.#searchStateLoaded = true;
  }

  isMessageSearchReady(): boolean {
    this.#ensureSearchStateLoaded();
    if (this.#messageSearchBackfilled) return true;
    const missing = this.#core
      .statement(
        `SELECT 1 FROM projection_thread_messages message
         WHERE message.rowid > ?
           AND NOT EXISTS (
             SELECT 1 FROM thread_message_search_map fts_map
             WHERE fts_map.thread_id = message.thread_id AND fts_map.message_id = message.message_id
           )
           AND NOT EXISTS (
             SELECT 1 FROM thread_message_search_pending pending
             WHERE pending.thread_id = message.thread_id AND pending.message_id = message.message_id
           )
         LIMIT 1`,
      )
      .get(this.#backfillAfterRowid);
    if (!missing) {
      this.#saveSearchState(true, this.#backfillAfterRowid);
      return true;
    }
    return false;
  }

  backfillMessageSearchBatch(batchSize = 500): number {
    this.#ensureSearchStateLoaded();
    if (this.#messageSearchBackfilled) return 0;
    const limit = Math.max(1, Math.floor(batchSize));
    return withTransaction(this.#core.connection, () => {
      const batch = databaseRows(
        this.#core
          .statement(
            `SELECT message.rowid AS message_rowid, message.thread_id, message.message_id
             FROM projection_thread_messages message
             WHERE message.rowid > ?
               AND NOT EXISTS (
                 SELECT 1 FROM thread_message_search_map fts_map
                 WHERE fts_map.thread_id = message.thread_id AND fts_map.message_id = message.message_id
               )
               AND NOT EXISTS (
                 SELECT 1 FROM thread_message_search_pending pending
                 WHERE pending.thread_id = message.thread_id AND pending.message_id = message.message_id
               )
             ORDER BY message.rowid ASC
             LIMIT ?`,
          )
          .all(this.#backfillAfterRowid, limit),
      );
      if (batch.length === 0) {
        this.#saveSearchState(true, this.#backfillAfterRowid);
        return 0;
      }
      const beforeRow = databaseRow(
        this.#core.statement("SELECT COALESCE(MAX(search_rowid), 0) AS max_rowid FROM thread_message_search_map").get(),
      );
      const beforeMax = beforeRow ? requiredNumberColumn(beforeRow, "max_rowid") : 0;
      const insertMap = this.#core.statement(
        "INSERT OR IGNORE INTO thread_message_search_map(thread_id, message_id) VALUES (?, ?)",
      );
      let inserted = 0;
      let lastRowid = this.#backfillAfterRowid;
      for (const row of batch) {
        lastRowid = requiredNumberColumn(row, "message_rowid");
        inserted += Number(
          insertMap.run(requiredStringColumn(row, "thread_id"), requiredStringColumn(row, "message_id")).changes,
        );
      }
      if (inserted > 0) {
        this.#core
          .statement(
            `INSERT INTO thread_message_search(rowid, text)
             SELECT fts_map.search_rowid, COALESCE(json_extract(message.message_json, '$.text'), '')
             FROM thread_message_search_map fts_map
             JOIN projection_thread_messages message
               ON message.thread_id = fts_map.thread_id AND message.message_id = fts_map.message_id
             WHERE fts_map.search_rowid > ?`,
          )
          .run(beforeMax);
      }
      this.#saveSearchState(batch.length < limit, lastRowid);
      return inserted;
    });
  }

  readConversation(agentId: string, threadId: string | null): ConversationSnapshot {
    if (!threadId) return { agentId, threadId: null, activeTurnId: null, revision: 0, messages: [] };
    return this.#snapshot(agentId, threadId, () =>
      databaseRows(
        this.#core
          .statement(
            `SELECT message_json, status FROM projection_thread_messages
               WHERE thread_id = ? ORDER BY created_at, ordinal, message_id`,
          )
          .all(threadId),
      ),
    );
  }

  readTurnConversation(agentId: string, threadId: string, turnId: string): ConversationSnapshot {
    return this.#snapshot(agentId, threadId, () =>
      databaseRows(
        this.#core
          .statement(
            `SELECT message_json, status FROM projection_thread_messages
               WHERE thread_id = ? AND turn_id = ? ORDER BY created_at, ordinal, message_id`,
          )
          .all(threadId, turnId),
      ),
    );
  }

  readLatestTurnId(turnIds: string[]): string | null {
    if (turnIds.length === 0) return null;
    const row = databaseRow(
      this.#core
        .statement(
          `SELECT turn_id FROM projection_turns
           WHERE turn_id IN (SELECT value FROM json_each(?))
           ORDER BY started_at DESC, last_event_sequence DESC LIMIT 1`,
        )
        .get(JSON.stringify(turnIds)),
    );
    return row ? requiredStringColumn(row, "turn_id") : null;
  }

  #thread(agentId: string, threadId: string) {
    return decodeConversationThreadRow(
      this.#core
        .statement(
          `SELECT active_turn_id, last_event_sequence
           FROM projection_threads WHERE thread_id = ? AND agent_id = ?`,
        )
        .get(threadId, agentId),
    );
  }

  #snapshot(agentId: string, threadId: string, readRows: () => DynamicRecord[]): ConversationSnapshot {
    const thread = this.#thread(agentId, threadId);
    return {
      agentId,
      threadId,
      activeTurnId: thread?.active_turn_id ?? null,
      revision: thread?.last_event_sequence ?? 0,
      messages: thread
        ? sortConversationMessages(
            readRows().flatMap((row) =>
              decodeConversationMessageJson(requiredStringColumn(row, "message_json"), row.status),
            ),
          )
        : [],
    };
  }

  readTurnAssistantMessages(agentId: string, turnId: string): ConversationMessage[] {
    const rows = databaseRows(
      this.#core
        .statement(
          `SELECT message.message_json FROM projection_turns AS turn
           JOIN projection_threads AS thread ON thread.thread_id = turn.thread_id
           JOIN projection_thread_messages AS message INDEXED BY thread_messages_turn
             ON message.thread_id = turn.thread_id AND message.turn_id = turn.turn_id
           WHERE turn.turn_id = ? AND thread.agent_id = ? AND message.author = 'assistant'
           ORDER BY message.created_at, message.ordinal, message.message_id`,
        )
        .all(turnId, agentId),
    );
    return rows.flatMap((row) => decodeConversationMessageJson(requiredStringColumn(row, "message_json")));
  }

  readActiveTurnId(agentId: string, threadId: string | null): string | null {
    if (!threadId) return null;
    const row = databaseRow(
      this.#core
        .statement("SELECT active_turn_id FROM projection_threads WHERE thread_id = ? AND agent_id = ?")
        .get(threadId, agentId),
    );
    return row ? optionalStringColumn(row, "active_turn_id") : null;
  }

  readLastSessionTurnId(providerSessionId: string): string | null {
    const row = databaseRow(
      this.#core
        .statement(
          `SELECT turn_id FROM projection_turns WHERE provider_session_id = ?
           ORDER BY started_at DESC, last_event_sequence DESC LIMIT 1`,
        )
        .get(providerSessionId),
    );
    return row ? requiredStringColumn(row, "turn_id") : null;
  }

  readLatestMessageTimes(notAfter: string): Map<string, number> {
    const times = new Map<string, number>();
    for (const row of databaseRows(
      this.#core
        .statement(
          `SELECT thread.agent_id AS agent_id, MAX((
             SELECT message.created_at FROM projection_thread_messages AS message
             WHERE message.thread_id = thread.thread_id AND message.author IN ('user', 'assistant')
               AND message.created_at <= ?
             ORDER BY message.created_at DESC LIMIT 1
           )) AS latest_at
           FROM projection_threads AS thread GROUP BY thread.agent_id`,
        )
        .all(notAfter),
    )) {
      const latest = Date.parse(optionalStringColumn(row, "latest_at") ?? "");
      if (latest > 0) times.set(requiredStringColumn(row, "agent_id"), latest);
    }
    return times;
  }

  readRunningTurnIds(): Map<string, string[]> {
    const turns = new Map<string, string[]>();
    for (const row of databaseRows(
      this.#core.statement("SELECT thread_id, turn_id FROM projection_turns WHERE status = 'running'").all(),
    )) {
      const threadId = requiredStringColumn(row, "thread_id");
      turns.set(threadId, [...(turns.get(threadId) ?? []), requiredStringColumn(row, "turn_id")]);
    }
    return turns;
  }

  readActiveThreadTurns(): Map<string, { agentId: string; activeTurnId: string }> {
    const turns = new Map<string, { agentId: string; activeTurnId: string }>();
    for (const row of databaseRows(
      this.#core
        .statement(
          "SELECT thread_id, agent_id, active_turn_id FROM projection_threads WHERE active_turn_id IS NOT NULL",
        )
        .all(),
    )) {
      const activeTurnId = optionalStringColumn(row, "active_turn_id");
      if (activeTurnId === null) continue;
      turns.set(requiredStringColumn(row, "thread_id"), {
        agentId: requiredStringColumn(row, "agent_id"),
        activeTurnId,
      });
    }
    return turns;
  }

  readSentMessageStats(): SentMessageStats {
    const row = databaseRow(
      this.#core
        .statement(
          "SELECT MIN(created_at) AS first_sent_at, COUNT(*) AS sent_count FROM projection_thread_messages WHERE author = 'user' AND item_type IS NOT 'routine'",
        )
        .get(),
    );
    if (!row) return { firstSentAt: null, sentCount: 0 };
    return {
      firstSentAt: optionalStringColumn(row, "first_sent_at"),
      sentCount: requiredNumberColumn(row, "sent_count"),
    };
  }

  readConversationRevision(agentId: string, threadId: string | null): number {
    if (!threadId) return 0;
    const row = databaseRow(
      this.#core
        .statement("SELECT last_event_sequence FROM projection_threads WHERE thread_id = ? AND agent_id = ?")
        .get(threadId, agentId),
    );
    return row ? requiredNumberColumn(row, "last_event_sequence") : 0;
  }

  threadMessageChangeSequence(threadId: string): number | null {
    const row = databaseRow(
      this.#core
        .statement(
          `SELECT MAX(sequence) AS sequence FROM sync_message_changes
           WHERE scope = 'thread' AND owner_id = ?`,
        )
        .get(threadId),
    );
    return row ? optionalNumberColumn(row, "sequence") : null;
  }

  readConversationRuntime(
    agentId: string,
    threadId: string | null,
  ): { activeTurnId: string | null; latestMessage: ConversationMessage | null } {
    if (!threadId) return { activeTurnId: null, latestMessage: null };
    const thread = databaseRow(
      this.#core
        .statement(
          "SELECT active_turn_id, last_event_sequence FROM projection_threads WHERE thread_id = ? AND agent_id = ?",
        )
        .get(threadId, agentId),
    );
    if (!thread) {
      this.#deleteLatestReply(threadId);
      return { activeTurnId: null, latestMessage: null };
    }
    return this.#resolveConversationRuntime(
      agentId,
      threadId,
      optionalStringColumn(thread, "active_turn_id"),
      requiredNumberColumn(thread, "last_event_sequence"),
    );
  }

  readConversationRuntimes(
    pairs: readonly { agentId: string; threadId: string }[],
  ): Map<string, { activeTurnId: string | null; latestMessage: ConversationMessage | null }> {
    const results = new Map<string, { activeTurnId: string | null; latestMessage: ConversationMessage | null }>();
    if (pairs.length === 0) return results;
    if (pairs.length === 1) {
      const pair = pairs[0];
      if (pair) results.set(pair.threadId, this.readConversationRuntime(pair.agentId, pair.threadId));
      return results;
    }
    const threadRows = new Map<string, { agentId: string; activeTurnId: string | null; revision: number }>();
    const rows = databaseRows(
      this.#core
        .statement(
          `SELECT thread_id, agent_id, active_turn_id, last_event_sequence
           FROM projection_threads
           WHERE thread_id IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify(pairs.map((pair) => pair.threadId))),
    );
    for (const row of rows) {
      const threadId = requiredStringColumn(row, "thread_id");
      threadRows.set(threadId, {
        agentId: requiredStringColumn(row, "agent_id"),
        activeTurnId: optionalStringColumn(row, "active_turn_id"),
        revision: requiredNumberColumn(row, "last_event_sequence"),
      });
    }
    for (const pair of pairs) {
      const thread = threadRows.get(pair.threadId);
      if (!thread || thread.agentId !== pair.agentId) {
        this.#deleteLatestReply(pair.threadId);
        results.set(pair.threadId, { activeTurnId: null, latestMessage: null });
        continue;
      }
      results.set(
        pair.threadId,
        this.#resolveConversationRuntime(pair.agentId, pair.threadId, thread.activeTurnId, thread.revision),
      );
    }
    return results;
  }

  #resolveConversationRuntime(
    agentId: string,
    threadId: string,
    activeTurnId: string | null,
    revision: number,
  ): { activeTurnId: string | null; latestMessage: ConversationMessage | null } {
    const cached = !this.#core.connection.isTransaction;
    const known = cached ? this.#latestReplies.get(threadId) : undefined;
    if (known?.agentId === agentId && known.revision === revision) {
      return { activeTurnId, latestMessage: known.message };
    }
    const newestReply = this.#core.statement(
      `SELECT message.message_json, message.status
                   FROM projection_thread_messages message
                   WHERE message.thread_id = ?
                     AND message.author IN ('assistant', 'agent')
                     AND COALESCE(message.item_type, '') != 'commentary'
                     AND COALESCE(message.item_type, '') != 'question_prompt'
                     AND COALESCE(message.item_type, '') != 'agent_attachment'
                     AND COALESCE(message.item_type, '') NOT LIKE '${CHAT_VISUAL_ITEM_TYPE_PREFIX}%'
                     AND COALESCE(message.item_type, '') != 'plan'
                     AND COALESCE(message.item_type, '') != 'subagents'
                     AND COALESCE(message.item_type, '') != '${ROUTINE_QUIET_ANSWER_ITEM_TYPE}'
                     AND json_extract(message.message_json, '$.senderAgentId') IS NULL
                   ORDER BY message.created_at DESC, message.ordinal DESC, message.message_id DESC
                   LIMIT 1 OFFSET ?`,
    );
    let latestMessage: ConversationMessage | null = null;
    let latestMessageBytes = 0;
    for (let skipped = 0; !latestMessage && skipped < LATEST_REPLY_TRIES; skipped += 1) {
      const row = databaseRow(newestReply.get(threadId, skipped));
      if (!row) break;
      const messageJson = requiredStringColumn(row, "message_json");
      latestMessage = decodeConversationMessageJson(messageJson, row.status)[0] ?? null;
      if (latestMessage) latestMessageBytes = messageJson.length * 2;
    }
    if (cached) {
      this.#deleteLatestReply(threadId);
      if (latestMessageBytes <= LATEST_REPLY_MAX_MESSAGE_BYTES) {
        this.#latestReplies.set(threadId, {
          agentId,
          revision,
          message: latestMessage,
          bytes: latestMessageBytes,
        });
        this.#latestReplyBytes += latestMessageBytes;
        for (const oldest of this.#latestReplies.keys()) {
          if (
            this.#latestReplies.size <= LATEST_REPLY_CACHE_LIMIT &&
            this.#latestReplyBytes <= LATEST_REPLY_CACHE_BYTES_LIMIT
          )
            break;
          this.#deleteLatestReply(oldest);
        }
      }
    }
    return { activeTurnId, latestMessage };
  }

  #deleteLatestReply(threadId: string): void {
    const existing = this.#latestReplies.get(threadId);
    if (!existing) return;
    this.#latestReplyBytes -= existing.bytes;
    this.#latestReplies.delete(threadId);
  }

  findLastConversationMessage(
    agentId: string,
    threadId: string | null,
    matches: (message: ConversationMessage) => boolean,
  ): ConversationMessage | undefined {
    if (!threadId) return;
    const rows = this.#core.statement(
      `SELECT message_json FROM projection_thread_messages
       WHERE thread_id = (SELECT thread_id FROM projection_threads WHERE thread_id = ? AND agent_id = ?)
       ORDER BY ${ORDER_KEY_DESC}`,
    );
    for (const row of rows.iterate(threadId, agentId)) {
      const [message] = decodeConversationMessageJson(requiredStringColumn(row, "message_json"));
      if (message && matches(message)) return message;
    }
  }

  readConversationMessages(
    agentId: string,
    threadId: string | null,
    messageIds: readonly string[],
  ): ConversationMessage[] {
    if (!threadId || messageIds.length === 0) return [];
    return databaseRows(
      this.#core
        .statement(
          `SELECT message_json, status FROM projection_thread_messages
           WHERE thread_id = ? AND message_id IN (SELECT value FROM json_each(?))
           AND EXISTS (SELECT 1 FROM projection_threads AS owner WHERE owner.thread_id = projection_thread_messages.thread_id AND owner.agent_id = ?)
           ORDER BY +created_at, ordinal, message_id`,
        )
        .all(threadId, JSON.stringify(storedMessageIds(this.#core.connection, threadId, messageIds)), agentId),
    ).flatMap((row) => decodeConversationMessageJson(requiredStringColumn(row, "message_json"), row.status));
  }

  meetingMessages(agentId: string, mainThreadId: string, threadId: string, marker: string): ConversationMessage[] {
    const owned = this.#core
      .statement(
        `SELECT 1 FROM projection_agent_threads AS side
       JOIN projection_threads AS main ON main.agent_id = side.agent_id
       WHERE side.thread_id = ? AND side.agent_id = ? AND side.origin = 'agent'
         AND side.routine_id IS NULL AND side.workflow_id IS NULL AND main.thread_id = ?`,
      )
      .get(threadId, agentId, mainThreadId);
    if (!owned) return [];
    return databaseRows(
      this.#core
        .statement(
          `WITH calls AS MATERIALIZED (
           SELECT json_extract(message_json, '$.replyToMessageId') AS call_id FROM projection_thread_messages
           WHERE thread_id = ? AND author = 'system' AND item_type = 'call-status'
             AND json_extract(message_json, '$.text') = ?
         ), boundary AS (
           SELECT created_at, ordinal, message_id FROM projection_thread_messages
           WHERE thread_id = ? AND author = 'system' AND item_type = ?
           ORDER BY created_at DESC, ordinal DESC, message_id DESC LIMIT 1
         )
         SELECT message_json FROM projection_thread_messages AS m
         WHERE EXISTS (SELECT 1 FROM calls) AND m.thread_id = ? AND m.author = 'system'
           AND m.item_type IN ('call-transcript','call-transcript-speaker','call-status')
           AND json_extract(m.message_json, '$.replyToMessageId') IN (SELECT call_id FROM calls)
           AND NOT EXISTS (SELECT 1 FROM boundary AS b
             WHERE (m.created_at, m.ordinal, m.message_id) <= (b.created_at, b.ordinal, b.message_id))
         ORDER BY m.created_at, m.ordinal, m.message_id`,
        )
        .all(mainThreadId, marker, mainThreadId, CONTEXT_RESET_ITEM_TYPE, mainThreadId),
    ).flatMap((row) => decodeConversationMessageJson(requiredStringColumn(row, "message_json")));
  }

  readConversationMessagesOfItemType(agentId: string, threadId: string, itemType: string): ConversationMessage[] {
    return databaseRows(
      this.#core
        .statement(
          `SELECT message_json FROM projection_thread_messages INDEXED BY thread_messages_shown_order
           WHERE thread_id = ? AND item_type = ?
           AND EXISTS (SELECT 1 FROM projection_threads AS owner WHERE owner.thread_id = projection_thread_messages.thread_id AND owner.agent_id = ?)
           ORDER BY created_at, ordinal, message_id`,
        )
        .all(threadId, itemType, agentId),
    ).flatMap((row) => decodeConversationMessageJson(requiredStringColumn(row, "message_json")));
  }

  readLatestSkillSuggestions(agentId: string, limit: number): ConversationMessage[] {
    return databaseRows(
      this.#core
        .statement(
          `WITH latest AS (
             SELECT message.thread_id, MIN(message.message_id) AS message_id, message.created_at, message.ordinal
             FROM projection_threads AS owner
             CROSS JOIN projection_thread_messages AS message INDEXED BY thread_messages_shown_order
               ON message.thread_id = owner.thread_id
             WHERE owner.agent_id = ? AND message.author = 'system'
               AND message.item_type LIKE '${SKILL_SUGGESTION_ITEM_TYPE_PREFIX}%'
             GROUP BY message.created_at, message.item_type
             ORDER BY message.created_at DESC, message.ordinal DESC, message.message_id DESC
             LIMIT ?
           )
           SELECT message.message_json FROM latest
           JOIN projection_thread_messages AS message
             ON message.thread_id = latest.thread_id AND message.message_id = latest.message_id
           ORDER BY latest.created_at, latest.ordinal, latest.message_id`,
        )
        .all(agentId, limit),
    ).flatMap((row) => decodeConversationMessageJson(requiredStringColumn(row, "message_json")));
  }

  readTurnMessagesOfItemType(
    agentId: string,
    threadId: string,
    turnId: string,
    itemType: string,
    limit: number,
  ): ConversationMessage[] {
    return databaseRows(
      this.#core
        .statement(
          `SELECT message_json FROM projection_thread_messages INDEXED BY thread_messages_turn
           WHERE thread_id = ? AND turn_id = ? AND item_type = ?
           AND EXISTS (SELECT 1 FROM projection_threads AS owner WHERE owner.thread_id = projection_thread_messages.thread_id AND owner.agent_id = ?)
           ORDER BY created_at DESC, ordinal DESC, message_id DESC
           LIMIT ?`,
        )
        .all(threadId, turnId, itemType, agentId, limit),
    ).flatMap((row) => decodeConversationMessageJson(requiredStringColumn(row, "message_json")));
  }

  readAllConversationRecoveryMessages(): Map<string, { agentId: string; messages: ConversationMessage[] }> {
    const byThread = new Map<string, { agentId: string; messages: ConversationMessage[] }>();
    const rows = databaseRows(
      this.#core
        .statement(
          `SELECT message.thread_id, owner.agent_id, message.message_json, message.status
           FROM projection_thread_messages AS message INDEXED BY thread_messages_recovery
           JOIN projection_threads AS owner ON owner.thread_id = message.thread_id
           WHERE ${RECOVERY_MESSAGE_FILTER_SQL}
           ORDER BY message.thread_id, message.created_at, message.ordinal, message.message_id`,
        )
        .all(),
    );
    for (const row of rows) {
      const decoded = decodeConversationMessageJson(requiredStringColumn(row, "message_json"), row.status);
      if (decoded.length === 0) continue;
      const threadId = requiredStringColumn(row, "thread_id");
      const agentId = requiredStringColumn(row, "agent_id");
      let entry = byThread.get(threadId);
      if (!entry) {
        entry = { agentId, messages: [] };
        byThread.set(threadId, entry);
      }
      entry.messages.push(...decoded);
    }
    return byThread;
  }

  readConversationRecoveryMessages(agentId: string, threadId: string | null): ConversationMessage[] {
    if (!threadId) return [];
    const rows = databaseRows(
      this.#core
        .statement(
          `SELECT message.message_json, message.status FROM projection_thread_messages AS message INDEXED BY thread_messages_recovery
           WHERE message.thread_id = ?
             AND EXISTS (SELECT 1 FROM projection_threads AS owner WHERE owner.thread_id = message.thread_id AND owner.agent_id = ?)
             AND ${RECOVERY_MESSAGE_FILTER_SQL}
           ORDER BY message.created_at, message.ordinal, message.message_id`,
        )
        .all(threadId, agentId),
    );
    return rows.flatMap((row) => decodeConversationMessageJson(requiredStringColumn(row, "message_json"), row.status));
  }

  readConversationHeader(agentId: string, threadId: string | null) {
    const thread = threadId ? this.#thread(agentId, threadId) : null;
    return {
      agentId,
      threadId,
      activeTurnId: thread?.active_turn_id ?? null,
      revision: thread?.last_event_sequence ?? 0,
    };
  }

  readConversationMetadata(agentId: string, threadId: string | null, options: ConversationMarkerExclusions) {
    const thread = threadId ? this.#thread(agentId, threadId) : null;
    const extent = thread && threadId ? this.#threadExtent(threadId, options) : null;
    return {
      agentId,
      threadId,
      activeTurnId: thread?.active_turn_id ?? null,
      revision: thread?.last_event_sequence ?? 0,
      messageCount: extent?.keyedCount ?? 0,
      oldestAt: extent?.oldestAt ?? null,
    };
  }

  #readWindow(
    agentId: string,
    threadId: string | null,
    anchor: ConversationPageAnchor,
    requestedLimit: number,
    options: ConversationMarkerExclusions,
  ): { snapshot: ConversationSnapshot; rows: DynamicRecord[] } {
    const limit = threadId ? pageLimit(requestedLimit) : 0;
    const thread = threadId ? this.#thread(agentId, threadId) : null;
    const rows = thread && threadId ? this.#conversationPageRows(threadId, anchor, limit, options) : [];
    return {
      snapshot: {
        agentId,
        threadId,
        activeTurnId: thread?.active_turn_id ?? null,
        revision: thread?.last_event_sequence ?? 0,
        messages: rows.flatMap((row) =>
          decodeConversationMessageJson(requiredStringColumn(row, "message_json"), row.status),
        ),
      },
      rows,
    };
  }

  readLatestConversation(agentId: string, threadId: string | null, limit = PAGE_MESSAGE_LIMIT): ConversationSnapshot {
    return this.#readWindow(agentId, threadId, { type: "latest" }, limit, {}).snapshot;
  }

  readConversationPage(
    agentId: string,
    threadId: string | null,
    anchor: ConversationPageAnchor = { type: "latest" },
    requestedLimit = 50,
    options: ConversationPageOptions = {},
  ): ConversationPage {
    const { snapshot, rows } = this.#readWindow(agentId, threadId, anchor, requestedLimit, options);
    if (!threadId) return { ...snapshot, references: {}, pageInfo: { hasOlder: false, olderCursor: null } };
    const { messages } = snapshot;
    const first = rows[0];
    if (first && messages.length === 0 && anchor.type !== "around") {
      const cursor = encodePageCursor(conversationRowCursor(first));
      return this.readConversationPage(agentId, threadId, { type: "before", cursor }, requestedLimit, options);
    }
    const messageIds = new Set(messages.map((message) => message.id));
    const referenceIdSet = new Set<string>();
    for (const message of messages) {
      const referenceId = message.replyToMessageId;
      if (referenceId && !messageIds.has(referenceId)) referenceIdSet.add(referenceId);
    }
    const referenceIds = [...referenceIdSet];
    const references: Record<string, ConversationMessage> = {};
    if (referenceIds.length > 0) {
      const referenceRows = databaseRows(
        this.#core
          .statement(
            `SELECT message_id, message_json, status FROM projection_thread_messages
             WHERE thread_id = ? AND message_id IN (SELECT value FROM json_each(?))
             ${conversationMarkerSqlFilter(options)}`,
          )
          .all(threadId, JSON.stringify(storedMessageIds(this.#core.connection, threadId, referenceIds))),
      );
      for (const row of referenceRows) {
        const [message] = decodeConversationMessageJson(requiredStringColumn(row, "message_json"), row.status);
        if (message) references[message.id] = message;
      }
    }
    return {
      ...snapshot,
      references,
      pageInfo: this.#pageInfo(threadId, rows, anchor, options),
    };
  }

  #pageInfo(
    threadId: string,
    rows: readonly DynamicRecord[],
    anchor: ConversationPageAnchor,
    options: ConversationPageOptions,
  ): ConversationPageInfo {
    const first = rows[0];
    if (!first) return { hasOlder: false, olderCursor: null };
    if (options.history === "cursor") {
      const cursor = conversationRowCursor(first);
      const hasOlder = this.#hasMessage(threadId, cursor, "<", options);
      return { hasOlder, olderCursor: hasOlder ? encodePageCursor(cursor) : null };
    }
    const older =
      anchor.type === "latest"
        ? this.#latestRowsBefore(threadId, rows, options)
        : this.#conversationRowsBefore(threadId, conversationRowCursor(first), options);
    const hasOlder = older.count > 0;
    const dates = anchor.type === "around" ? this.#historyDates(threadId, options) : [];
    return {
      hasOlder,
      olderCursor: hasOlder ? encodePageCursor(conversationRowCursor(first)) : null,
      ...(hasOlder ? { olderCount: older.count } : {}),
      ...(older.oldestAt ? { oldestAt: older.oldestAt } : {}),
      ...(dates.length > 1 ? { dates } : {}),
    };
  }

  #historyDates(threadId: string, exclusions: ConversationMarkerExclusions): ConversationHistoryDate[] {
    const span = databaseRow(
      this.#core
        .statement(
          `SELECT (SELECT MIN(group_start) FROM projection_thread_messages WHERE thread_id = ?) AS first_start,
             (SELECT MAX(group_start) FROM projection_thread_messages WHERE thread_id = ?) AS last_start`,
        )
        .get(threadId, threadId),
    );
    const firstStart = span ? optionalStringColumn(span, "first_start") : null;
    const lastStart = span ? optionalStringColumn(span, "last_start") : null;
    if (firstStart === null || lastStart === null) return [];
    const starts = historyDateStarts(new Date(firstStart), new Date(lastStart));
    const landmark = this.#core.statement(
      `SELECT message_id, created_at FROM projection_thread_messages
       WHERE thread_id = ? AND group_start >= ? AND group_start < ?
         AND (author = 'user' AND item_type IS NOT 'routine'
           OR author = 'assistant' AND COALESCE(item_type, 'agentMessage') IN ('agentMessage', 'final_answer'))
         ${conversationMarkerSqlFilter(exclusions)}
       ORDER BY ${ORDER_KEY_COLUMNS} LIMIT 1`,
    );
    return starts.slice(0, -1).flatMap((start, index) => {
      const row = databaseRow(landmark.get(threadId, start, starts[index + 1] ?? start));
      return row
        ? [
            {
              at: requiredStringColumn(row, "created_at"),
              messageId: shortMessageId(requiredStringColumn(row, "message_id")),
            },
          ]
        : [];
    });
  }

  conversationCursorAt(threadId: string, messageId: string): string | null {
    const row = this.#messageOrderRow(threadId, messageId);
    return row ? encodePageCursor(conversationRowCursor(row)) : null;
  }

  conversationHasBefore(threadId: string, messageId: string, options: ConversationMarkerExclusions = {}): boolean {
    const row = this.#messageOrderRow(threadId, messageId);
    return row !== null && this.#hasMessage(threadId, conversationRowCursor(row), "<", options);
  }

  conversationHasAfter(threadId: string, messageId: string, options: ConversationMarkerExclusions = {}): boolean {
    const row = this.#messageOrderRow(threadId, messageId);
    return row !== null && this.#hasMessage(threadId, conversationRowCursor(row), ">", options);
  }

  #hasMessage(
    threadId: string,
    cursor: ConversationPageCursor,
    comparison: "<" | ">",
    options: ConversationMarkerExclusions,
  ): boolean {
    const next = databaseRow(
      this.#core
        .statement(
          `${ORDERED_THREAD_MESSAGES}
           SELECT 1 AS found FROM ordered
           WHERE (${ORDER_KEY_COLUMNS}) ${comparison} (?, ?, ?, ?, ?, ?, ?)
           ${conversationMarkerSqlFilter(options)}
           ORDER BY ${comparison === "<" ? ORDER_KEY_DESC : ORDER_KEY_COLUMNS}
           LIMIT 1`,
        )
        .get(threadId, ...pageKeyValues(cursor)),
    );
    return next !== null;
  }

  #messageOrderRow(threadId: string, messageId: string): DynamicRecord | null {
    return databaseRow(
      this.#core
        .statement(
          `${ORDERED_THREAD_MESSAGES}
           SELECT ${ORDER_KEY_COLUMNS} FROM ordered WHERE message_id = ?`,
        )
        .get(threadId, storedMessageId(this.#core.connection, threadId, messageId)),
    );
  }

  supportedConversationCursor(
    threadId: string,
    throughMessageId: string | null,
    options: ConversationMarkerExclusions = {},
  ): string | null {
    if (!throughMessageId) return null;
    const boundary = databaseRow(
      this.#core
        .statement(
          `${ORDERED_THREAD_MESSAGES}
           SELECT ${ORDER_KEY_COLUMNS} FROM ordered WHERE message_id = ?`,
        )
        .get(threadId, throughMessageId),
    );
    if (!boundary) return null;
    const row = databaseRow(
      this.#core
        .statement(
          `${ORDERED_THREAD_MESSAGES}
           SELECT message_id FROM ordered
           WHERE (${ORDER_KEY_COLUMNS}) <= (?, ?, ?, ?, ?, ?, ?)
             ${conversationMarkerSqlFilter(options)}
           ORDER BY ${ORDER_KEY_DESC}
           LIMIT 1`,
        )
        .get(threadId, ...pageKeyValues(conversationRowCursor(boundary))),
    );
    return row ? requiredStringColumn(row, "message_id") : null;
  }

  prepareMessageSearch(
    query: string,
    agentId?: string,
    cursor?: string,
    requestedLimit = 100,
    includeSideThreads = false,
    excludedAgentIds: ReadonlySet<string> = new Set(),
  ): MessageSearchPlan | null {
    const normalized = normalizeSearchQuery(query);
    if (!normalized) return null;
    const limit = pageLimit(requestedLimit);
    const offset = cursor ? decodeSearchCursor(cursor) : 0;
    return {
      normalized,
      agentId: agentId || null,
      limit,
      offset,
      includeSideThreads,
      excludedAgentIds: [...excludedAgentIds],
      useIndex: searchTermCanUseIndex(normalized) && this.isMessageSearchReady(),
    };
  }

  searchConversationMessages(
    query: string,
    agentId?: string,
    cursor?: string,
    requestedLimit = 100,
    includeSideThreads = false,
    excludedAgentIds: ReadonlySet<string> = new Set(),
  ): ConversationSearchPage {
    const plan = this.prepareMessageSearch(
      query,
      agentId,
      cursor,
      requestedLimit,
      includeSideThreads,
      excludedAgentIds,
    );
    return plan ? runMessageSearch(this.#core.connection, plan) : emptySearchPage();
  }

  searchConversationFiles(
    query: string,
    cursor?: string,
    requestedLimit = 50,
    excludedAgentIds: ReadonlySet<string> = new Set(),
  ): ConversationFileSearchPage {
    const normalized = query.trim().replace(/\s+/g, " ").toLocaleLowerCase();
    const limit = pageLimit(requestedLimit);
    const offset = cursor ? decodeSearchCursor(cursor) : 0;
    const threadId = "substr(attachment.owner_id, 1, instr(attachment.owner_id, ':') - 1)";
    const messageId = "substr(attachment.owner_id, instr(attachment.owner_id, ':') + 1)";
    const nameFilter = normalized
      ? `AND ${LOWERCASE_FUNCTION}(${COLLAPSE_WHITESPACE_FUNCTION}(attachment.name)) LIKE ? ESCAPE '\\'`
      : "";
    const exclusion = agentExclusion(excludedAgentIds);
    const parameters = [...(normalized ? [`%${escapeLike(normalized)}%`] : []), ...exclusion.parameters];
    const candidates = this.#core.statement(
      `SELECT thread.agent_id, thread.thread_id, ${messageId} AS message_id,
              attachment.created_at, attachment.metadata_json
       FROM projection_attachments attachment
       JOIN projection_threads thread ON thread.thread_id = ${threadId}
       WHERE attachment.owner_kind = 'thread-message'
         AND instr(attachment.owner_id, ':') > 1
         ${nameFilter}
         ${exclusion.sql}
         AND thread.thread_id NOT IN (SELECT thread_id FROM projection_channel_contexts)
         AND thread.thread_id NOT IN (SELECT thread_id FROM projection_agent_threads)
       ORDER BY attachment.created_at DESC, attachment.attachment_id DESC`,
    );
    const verifyMessage = this.#core.statement(
      `SELECT 1 AS found FROM projection_thread_messages
       WHERE thread_id = ? AND message_id = ?
         AND COALESCE(json_extract(message_json, '$.delivery.status'), '') NOT IN ('queued', 'cancelled')`,
    );
    const results: ConversationFileSearchResult[] = [];
    let matched = 0;
    let hasMore = false;
    const iterator = candidates.iterate(...parameters);
    try {
      for (const value of iterator) {
        const row = databaseRow(value);
        if (!row) continue;
        const rowThreadId = requiredStringColumn(row, "thread_id");
        const rowMessageId = requiredStringColumn(row, "message_id");
        if (!verifyMessage.get(rowThreadId, rowMessageId)) continue;
        matched += 1;
        if (matched <= offset) continue;
        if (matched > offset + limit) {
          hasMore = true;
          break;
        }
        const attachment = JSON.parse(requiredStringColumn(row, "metadata_json"));
        if (!isAttachmentSummary(attachment)) continue;
        results.push({
          agentId: requiredStringColumn(row, "agent_id"),
          messageId: shortMessageId(rowMessageId),
          createdAt: requiredStringColumn(row, "created_at"),
          attachment,
        });
      }
    } finally {
      iterator.return?.();
    }
    return { results, nextCursor: hasMore ? encodeSearchCursor(offset + limit) : null };
  }

  #conversationPageRows(
    threadId: string,
    anchor: ConversationPageAnchor,
    limit: number,
    exclusions: ConversationMarkerExclusions,
  ): DynamicRecord[] {
    const rows = this.#conversationPageKeys(threadId, anchor, limit, exclusions);
    if (rows.length === 0) return [];
    const json = new Map(
      databaseRows(
        this.#core
          .statement(
            `SELECT message_id, message_json, status FROM projection_thread_messages
             WHERE thread_id = ? AND message_id IN (SELECT value FROM json_each(?))`,
          )
          .all(threadId, JSON.stringify(rows.map((row) => requiredStringColumn(row, "message_id")))),
      ).map((row) => [requiredStringColumn(row, "message_id"), row]),
    );
    return rows.map((row) => ({ ...row, ...json.get(requiredStringColumn(row, "message_id")) }));
  }

  #conversationPageKeys(
    threadId: string,
    anchor: ConversationPageAnchor,
    limit: number,
    exclusions: ConversationMarkerExclusions,
  ): DynamicRecord[] {
    const routineFilter = conversationMarkerSqlFilter(exclusions);
    if (anchor.type === "latest") {
      const rows = databaseRows(
        this.#core
          .statement(
            `${ORDERED_THREAD_MESSAGES}
             SELECT ${ORDER_KEY_COLUMNS} FROM ordered
             WHERE 1 = 1 ${routineFilter}
             ORDER BY ${ORDER_KEY_DESC} LIMIT ?`,
          )
          .all(threadId, PAGE_MESSAGE_LIMIT + 1),
      );
      return newestRows(rows, limit).reverse();
    }
    if (anchor.type === "before") {
      const cursor = this.#pageCursor(threadId, anchor.cursor);
      const rows = databaseRows(
        this.#core
          .statement(
            `${ORDERED_THREAD_MESSAGES}
             SELECT ${ORDER_KEY_COLUMNS} FROM ordered
             WHERE (${ORDER_KEY_COLUMNS}) < (?, ?, ?, ?, ?, ?, ?)
             ${routineFilter}
             ORDER BY ${ORDER_KEY_DESC} LIMIT ?`,
          )
          .all(threadId, ...pageKeyValues(cursor), PAGE_MESSAGE_LIMIT + 1),
      );
      return newestRows(rows, limit).reverse();
    }
    const anchorRow = databaseRow(
      this.#core
        .statement(
          `${ORDERED_THREAD_MESSAGES}
           SELECT ${ORDER_KEY_COLUMNS} FROM ordered
           WHERE message_id = ? ${routineFilter}`,
        )
        .get(threadId, storedMessageId(this.#core.connection, threadId, anchor.messageId)),
    );
    if (!anchorRow) return [];
    const anchorKey = pageKeyValues(conversationRowCursor(anchorRow));
    const newerRows = databaseRows(
      this.#core
        .statement(
          `${ORDERED_THREAD_MESSAGES}
           SELECT ${ORDER_KEY_COLUMNS} FROM ordered
           WHERE (${ORDER_KEY_COLUMNS}) > (?, ?, ?, ?, ?, ?, ?)
           ${routineFilter}
           ORDER BY ${ORDER_KEY_COLUMNS} LIMIT ?`,
        )
        .all(threadId, ...anchorKey, PAGE_MESSAGE_LIMIT + 1),
    );
    const anchorGroupId = requiredStringColumn(anchorRow, "group_id");
    const rowsAfterInTurn = newerRows.findIndex((row) => requiredStringColumn(row, "group_id") !== anchorGroupId);
    const reserved = Math.max(
      Math.min(rowsAfterInTurn < 0 ? newerRows.length : rowsAfterInTurn, PAGE_MESSAGE_LIMIT - 1),
      Math.ceil(limit / 2),
    );
    const olderCap = PAGE_MESSAGE_LIMIT - reserved;
    const olderRows = databaseRows(
      this.#core
        .statement(
          `${ORDERED_THREAD_MESSAGES}
           SELECT ${ORDER_KEY_COLUMNS} FROM ordered
           WHERE (${ORDER_KEY_COLUMNS}) <= (?, ?, ?, ?, ?, ?, ?)
           ${routineFilter}
           ORDER BY ${ORDER_KEY_DESC} LIMIT ?`,
        )
        .all(threadId, ...anchorKey, olderCap + 1),
    );
    const older = wholeGroups(olderRows, Math.floor(limit / 2) + 1, olderCap).reverse();
    return [...older, ...wholeGroups(newerRows, Math.max(limit - older.length, 1), PAGE_MESSAGE_LIMIT - older.length)];
  }

  #pageCursor(threadId: string, value: string): ConversationPageCursor {
    const cursor = decodeConversationCursor(value);
    if (cursor.version === 2) return cursor;
    const row = databaseRow(
      this.#core
        .statement(
          `${ORDERED_THREAD_MESSAGES}
           SELECT group_start, group_first, group_id, turn_rank FROM ordered WHERE message_id = ?`,
        )
        .get(threadId, storedMessageId(this.#core.connection, threadId, cursor.messageId)),
    );
    return {
      ...cursor,
      version: 2,
      groupStart: row ? requiredStringColumn(row, "group_start") : cursor.createdAt,
      groupFirst: row ? requiredNumberColumn(row, "group_first") : cursor.ordinal,
      groupId: row ? requiredStringColumn(row, "group_id") : `message:${cursor.messageId}`,
      turnRank: row ? requiredNumberColumn(row, "turn_rank") : 0,
    };
  }

  #latestRowsBefore(
    threadId: string,
    rows: readonly DynamicRecord[],
    exclusions: ConversationMarkerExclusions,
  ): { count: number; oldestAt: string | null } {
    const extent = this.#threadExtent(threadId, exclusions);
    const keyedRows = rows.filter((row) => optionalStringColumn(row, "group_start") !== null).length;
    return { count: Math.max(extent.keyedCount - keyedRows, 0), oldestAt: extent.oldestAt };
  }

  #threadExtent(threadId: string, exclusions: ConversationMarkerExclusions): Omit<ThreadExtent, "sequence"> {
    const routineFilter = conversationMarkerSqlFilter(exclusions);
    const key = `${threadId}\n${routineFilter}`;
    const sequence = this.#core.connection.isTransaction ? null : this.threadMessageChangeSequence(threadId);
    const known = sequence === null ? undefined : this.#threadExtents.get(key);
    if (known && known.sequence === sequence) return known;
    const row = databaseRow(
      this.#core
        .statement(
          `SELECT COUNT(group_start) AS keyed_count,
             (SELECT created_at FROM projection_thread_messages WHERE thread_id = ? ${routineFilter}
              ORDER BY created_at, ordinal, message_id LIMIT 1) AS oldest_at
           FROM projection_thread_messages
           WHERE thread_id = ? ${routineFilter}`,
        )
        .get(threadId, threadId),
    );
    const extent = {
      keyedCount: row ? requiredNumberColumn(row, "keyed_count") : 0,
      oldestAt: row ? optionalStringColumn(row, "oldest_at") : null,
    };
    if (sequence === null) return extent;
    if (this.#threadExtents.size >= THREAD_EXTENT_CACHE_LIMIT) this.#threadExtents.clear();
    this.#threadExtents.set(key, { sequence, ...extent });
    return extent;
  }

  #conversationRowsBefore(
    threadId: string,
    cursor: ConversationPageCursor,
    exclusions: ConversationMarkerExclusions,
  ): { count: number; oldestAt: string | null } {
    if (this.#nearerNewest(threadId, cursor.ordinal)) return this.#rowsBeforeFromNewest(threadId, cursor, exclusions);
    const routineFilter = conversationMarkerSqlFilter(exclusions);
    const row = databaseRow(
      this.#core
        .statement(
          `${ORDERED_THREAD_MESSAGES}
           SELECT COUNT(*) AS older_count,
             (SELECT created_at FROM projection_thread_messages WHERE thread_id = ? ${routineFilter}
              ORDER BY created_at, ordinal, message_id LIMIT 1) AS oldest_at
           FROM ordered
           WHERE (${ORDER_KEY_COLUMNS}) < (?, ?, ?, ?, ?, ?, ?)
           ${routineFilter}`,
        )
        .get(threadId, threadId, ...pageKeyValues(cursor)),
    );
    return {
      count: row ? requiredNumberColumn(row, "older_count") : 0,
      oldestAt: row ? optionalStringColumn(row, "oldest_at") : null,
    };
  }

  #nearerNewest(threadId: string, ordinal: number): boolean {
    const row = databaseRow(
      this.#core
        .statement(
          `SELECT (SELECT MIN(ordinal) FROM projection_thread_messages WHERE thread_id = ?) AS first_ordinal,
             (SELECT MAX(ordinal) FROM projection_thread_messages WHERE thread_id = ?) AS last_ordinal`,
        )
        .get(threadId, threadId),
    );
    const first = row ? optionalNumberColumn(row, "first_ordinal") : null;
    const last = row ? optionalNumberColumn(row, "last_ordinal") : null;
    return first !== null && last !== null && last - ordinal < ordinal - first;
  }

  #rowsBeforeFromNewest(
    threadId: string,
    cursor: ConversationPageCursor,
    exclusions: ConversationMarkerExclusions,
  ): { count: number; oldestAt: string | null } {
    const extent = this.#threadExtent(threadId, exclusions);
    const row = databaseRow(
      this.#core
        .statement(
          `${ORDERED_THREAD_MESSAGES}
           SELECT COUNT(*) AS newer_count FROM ordered
           WHERE (${ORDER_KEY_COLUMNS}) >= (?, ?, ?, ?, ?, ?, ?)
           ${conversationMarkerSqlFilter(exclusions)}`,
        )
        .get(threadId, ...pageKeyValues(cursor)),
    );
    const newer = row ? requiredNumberColumn(row, "newer_count") : 0;
    return { count: Math.max(extent.keyedCount - newer, 0), oldestAt: extent.oldestAt };
  }
}

export const ORDERED_THREAD_MESSAGES = `WITH ordered AS (
  SELECT created_at, ordinal, message_id, author, item_type, group_start, group_first, group_id, turn_rank
  FROM projection_thread_messages WHERE thread_id = ?
)`;
export const ORDER_KEY_COLUMNS = "group_start, group_first, group_id, turn_rank, created_at, ordinal, message_id";
export const ORDER_KEY_DESC =
  "group_start DESC, group_first DESC, group_id DESC, turn_rank DESC, created_at DESC, ordinal DESC, message_id DESC";

const PAGE_MESSAGE_LIMIT = 100;
const DAY_MS = 86_400_000;

function historyDateStarts(first: Date, last: Date): string[] {
  const dayStart = (offset: number) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + offset);
  const days = Math.floor((last.getTime() - dayStart(0).getTime()) / DAY_MS) + 1;
  if (!Number.isFinite(days) || days < 1) return [];
  const step = Math.ceil(days / HISTORY_DATES_LIMIT);
  const starts = [dayStart(0)];
  for (let offset = step; (starts.at(-1) ?? last) <= last; offset += step) starts.push(dayStart(offset));
  return starts.map((start) => start.toISOString());
}
const LATEST_REPLY_TRIES = 20;

function newestRows(rows: readonly DynamicRecord[], target: number): DynamicRecord[] {
  const whole = wholeGroups(rows, target, PAGE_MESSAGE_LIMIT);
  return whole.length < target ? rows.slice(0, PAGE_MESSAGE_LIMIT) : whole;
}

function wholeGroups(rows: readonly DynamicRecord[], target: number, cap: number): DynamicRecord[] {
  const taken: DynamicRecord[] = [];
  let start = 0;
  while (start < rows.length && taken.length < target) {
    const groupId = requiredStringColumn(rows[start] ?? {}, "group_id");
    let end = start + 1;
    while (end < rows.length && requiredStringColumn(rows[end] ?? {}, "group_id") === groupId) end += 1;
    if (end > cap) {
      if (taken.length === 0) taken.push(...rows.slice(0, cap));
      break;
    }
    taken.push(...rows.slice(start, end));
    start = end;
  }
  return taken;
}

interface ConversationPageCursor {
  version: 2;
  groupStart: string;
  groupFirst: number;
  groupId: string;
  turnRank: number;
  createdAt: string;
  ordinal: number;
  messageId: string;
}

type ConversationPageCursorV1 = Omit<
  ConversationPageCursor,
  "version" | "groupStart" | "groupFirst" | "groupId" | "turnRank"
> & {
  version: 1;
};

function pageLimit(value: number): number {
  if (!Number.isInteger(value) || value < 1) throw new Error("The conversation page limit is invalid.");
  return Math.min(value, PAGE_MESSAGE_LIMIT);
}

function conversationRowCursor(row: DynamicRecord): ConversationPageCursor {
  return {
    version: 2,
    groupStart: requiredStringColumn(row, "group_start"),
    groupFirst: requiredNumberColumn(row, "group_first"),
    groupId: requiredStringColumn(row, "group_id"),
    turnRank: requiredNumberColumn(row, "turn_rank"),
    createdAt: requiredStringColumn(row, "created_at"),
    ordinal: requiredNumberColumn(row, "ordinal"),
    messageId: requiredStringColumn(row, "message_id"),
  };
}

function pageKeyValues(cursor: ConversationPageCursor): [string, number, string, number, string, number, string] {
  return [
    cursor.groupStart,
    cursor.groupFirst,
    cursor.groupId,
    cursor.turnRank,
    cursor.createdAt,
    cursor.ordinal,
    cursor.messageId,
  ];
}

export function conversationMarkerSqlFilter(exclusions: ConversationMarkerExclusions): string {
  return [
    `AND COALESCE(item_type, '') NOT IN ('${AGENT_WELCOME_ITEM_TYPE}', '${CHANNEL_RESUME_ITEM_TYPE}')`,
    exclusions.excludeRoutineEvents
      ? `AND COALESCE(item_type, '') NOT LIKE '${SKILL_EVENT_ITEM_TYPE_PREFIX}%' AND COALESCE(item_type, '') NOT LIKE '${ROUTINE_EVENT_ITEM_TYPE_PREFIX}%' AND COALESCE(item_type, '') NOT LIKE '${MARKETPLACE_SUGGESTION_ITEM_TYPE_PREFIX}%'`
      : "",
    exclusions.excludeRoutineRunEvents
      ? `AND COALESCE(item_type, '') NOT LIKE '${ROUTINE_RUN_EVENT_ITEM_TYPE_PREFIX}%'`
      : "",
    exclusions.excludeHostedSiteEvents
      ? `AND COALESCE(item_type, '') NOT LIKE '${HOSTED_SITE_EVENT_ITEM_TYPE_PREFIX}%'`
      : "",
    exclusions.excludeRoutineQuietAnswers ? `AND COALESCE(item_type, '') != '${ROUTINE_QUIET_ANSWER_ITEM_TYPE}'` : "",
    exclusions.excludeUsageReadings ? `AND COALESCE(item_type, '') != '${USAGE_READING_ITEM_TYPE}'` : "",
    exclusions.excludeSettingLinks ? `AND COALESCE(item_type, '') NOT LIKE '${SETTING_LINK_ITEM_TYPE_PREFIX}%'` : "",
    exclusions.excludeDashboardPageEvents
      ? `AND COALESCE(item_type, '') NOT LIKE '${DASHBOARD_PAGE_EVENT_ITEM_TYPE_PREFIX}%'`
      : "",
    exclusions.excludeCustomWidgetEvents
      ? `AND COALESCE(item_type, '') NOT LIKE '${CUSTOM_WIDGET_EVENT_ITEM_TYPE_PREFIX}%'`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function encodePageCursor(cursor: ConversationPageCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeConversationCursor(value: string): ConversationPageCursor | ConversationPageCursorV1 {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (
      !isDynamicRecord(parsed) ||
      (parsed.version !== 1 && parsed.version !== 2) ||
      !isString(parsed.createdAt) ||
      !isNumber(parsed.ordinal) ||
      !Number.isInteger(parsed.ordinal) ||
      !isString(parsed.messageId)
    ) {
      throw new Error("invalid cursor");
    }
    const row = { createdAt: parsed.createdAt, ordinal: parsed.ordinal, messageId: parsed.messageId };
    if (parsed.version === 1) return { version: 1, ...row };
    if (
      !isString(parsed.groupStart) ||
      !isNumber(parsed.groupFirst) ||
      !Number.isInteger(parsed.groupFirst) ||
      !isString(parsed.groupId) ||
      !isNumber(parsed.turnRank) ||
      !Number.isInteger(parsed.turnRank)
    ) {
      throw new Error("invalid cursor");
    }
    return {
      version: 2,
      groupStart: parsed.groupStart,
      groupFirst: parsed.groupFirst,
      groupId: parsed.groupId,
      turnRank: parsed.turnRank,
      ...row,
    };
  } catch {
    throw new Error("The conversation page cursor is invalid.");
  }
}
