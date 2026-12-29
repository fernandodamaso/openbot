import type { OpenBotMigration } from "./migration";

const V92_JOINED_TURNS_SQL = `CREATE TEMP TABLE joined_turns AS
  SELECT DISTINCT thread_id, turn_id FROM projection_thread_messages
  WHERE author <> 'assistant' AND turn_id <> ''
    AND instr(message_json, '"steered"') > 0 AND json_extract(message_json, '$.steered') IS 1`;

const V92_JOINED_MESSAGE_ORDER_SQL = `WITH ranked AS (
  SELECT message.thread_id, message.message_id, message.turn_id, message.created_at, message.ordinal,
    CASE
      WHEN message.author = 'user' THEN 0
      WHEN message.author = 'assistant' THEN CASE WHEN message.item_type IN ('commentary', 'plan') THEN 1 ELSE 3 END
      WHEN json_extract(message.message_json, '$.exchange.direction') = 'incoming' THEN 0
      WHEN message.author = 'system' AND message.item_type = 'no-answer-notice' THEN 4
      ELSE 2
    END AS role_rank,
    json_extract(message.message_json, '$.steered') IS 1 AS steered,
    message.item_type = 'question_prompt' AS question,
    json_extract(message.message_json, '$.exchange.direction') IS 'outgoing' AS outgoing
  FROM joined_turns
  CROSS JOIN projection_thread_messages AS message INDEXED BY thread_messages_turn
    ON message.thread_id = joined_turns.thread_id AND message.turn_id = joined_turns.turn_id
), steers AS (
  SELECT *, role_rank = 0 AND steered AS joins_turn, role_rank = 0 AND created_at > asked_at AS after_question
  FROM (
    SELECT *, MIN(CASE WHEN question THEN created_at END) OVER (PARTITION BY thread_id, turn_id) AS asked_at
    FROM ranked
  )
), parts AS (
  SELECT *, SUM(joins_turn) OVER (PARTITION BY thread_id, turn_id ORDER BY created_at, ordinal) AS part FROM steers
), keyed AS (
  SELECT thread_id, message_id,
    MIN(created_at) OVER part_by_time AS group_start,
    FIRST_VALUE(ordinal) OVER part_by_time AS group_first,
    CASE WHEN part = 0 THEN 'turn:' || turn_id ELSE 'turn:' || turn_id || '#' || part END AS group_id,
    CASE
      WHEN part > 0 OR SUM(role_rank = 0) OVER part_by_time >= 2 OR SUM(after_question) OVER part_by_time >= 1 THEN 4
      WHEN role_rank = 2 AND outgoing AND created_at >= asked_at THEN 3
      ELSE role_rank END AS turn_rank
  FROM parts
  WINDOW part_by_time AS (PARTITION BY thread_id, turn_id, part ORDER BY created_at, ordinal)
)
UPDATE projection_thread_messages AS message
SET group_start = keyed.group_start, group_first = keyed.group_first,
  group_id = keyed.group_id, turn_rank = keyed.turn_rank
FROM keyed
WHERE (message.thread_id, message.message_id) = (keyed.thread_id, keyed.message_id)
  AND (message.group_start, message.group_first, message.group_id, message.turn_rank)
    IS NOT (keyed.group_start, keyed.group_first, keyed.group_id, keyed.turn_rank)`;

const READ_MARKER_TABLES = ["projection_thread_reads", "projection_thread_read_baselines"] as const;

const orderKeys = (row: string) =>
  `(${["group_start", "group_first", "group_id", "turn_rank", "created_at", "ordinal", "message_id"].map((key) => `${row}.${key}`).join(", ")})`;

const unreadBeforeSql = (table: string) => `CREATE TEMP TABLE unread_before_${table} AS
  SELECT marker.rowid AS marker_id, marker.thread_id, message.message_id
  FROM ${table} AS marker
  JOIN projection_thread_messages AS through
    ON (through.thread_id, through.message_id) = (marker.thread_id, marker.through_message_id)
  LEFT JOIN projection_thread_messages AS message
    ON message.thread_id = marker.thread_id AND ${orderKeys("message")} > ${orderKeys("through")}
    AND message.author <> 'user' AND COALESCE(message.item_type, '') NOT IN ('commentary', 'plan', 'subagents',
      'memory-changes', 'plan-continuation', 'no-answer-notice', 'turn-failure-notice', 'instructions-change',
      'routine_quiet_answer', 'routine_reported_answer', 'routine', 'agent_attachment', 'agent-exchange',
      'context-reset', 'usage-reading')
    AND substr(COALESCE(message.item_type, ''), 1, instr(COALESCE(message.item_type, ''), ':')) NOT IN (
      'visual-reply:', 'skill-event:', 'routine-event:', 'routine-run-event:', 'hosted-site-event:',
      'marketplace-suggestion:', 'setting-link:', 'google-apps-stop:', 'dashboard-page:', 'custom-widget:',
      'model-switch:', 'sign-in-failure:')
  WHERE marker.thread_id IN (SELECT thread_id FROM joined_turns)`;

const keepUnreadSql = (table: string) => `WITH placed AS (
  SELECT unread.*, ROW_NUMBER() OVER (PARTITION BY unread.marker_id ORDER BY ${orderKeys("message").slice(1, -1)}) AS place
  FROM unread_before_${table} AS unread
  LEFT JOIN projection_thread_messages AS message USING (thread_id, message_id)
)
UPDATE ${table} AS marker
SET through_message_id = (
  SELECT message.message_id FROM projection_thread_messages AS message
  WHERE message.thread_id = marker.thread_id
    AND (placed.message_id IS NULL OR ${orderKeys("message")} < ${orderKeys("first_unread")})
  ORDER BY ${orderKeys("message").slice(1, -1).replaceAll(",", " DESC,")} DESC LIMIT 1
)
FROM placed LEFT JOIN projection_thread_messages AS first_unread USING (thread_id, message_id)
WHERE marker.rowid = placed.marker_id AND placed.place = 1`;

export const migration: OpenBotMigration = {
  version: 92,
  name: "joined-message-order",
  up: (db) => {
    db.exec(V92_JOINED_TURNS_SQL);
    for (const table of READ_MARKER_TABLES) db.exec(unreadBeforeSql(table));
    db.exec(`${V92_JOINED_MESSAGE_ORDER_SQL}; DROP TABLE joined_turns`);
    for (const table of READ_MARKER_TABLES) db.exec(`${keepUnreadSql(table)}; DROP TABLE unread_before_${table}`);
  },
};
