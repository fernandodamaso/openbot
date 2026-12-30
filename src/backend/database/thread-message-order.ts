import type { DatabaseSync } from "node:sqlite";
import { type ConversationMessage, NO_ANSWER_NOTICE_ITEM_TYPE } from "@openbot/contracts/ipc";
import { databaseRow, optionalStringColumn, requiredNumberColumn, requiredStringColumn } from "./database-rows";
import { moveReadCursorsBeforePostponed } from "./deleted-thread-messages";
import { cachedStatement } from "./statement-cache";
import { storedMessageId } from "./stored-message-ids";

export const ROLE_RANK_SQL = `CASE
      WHEN author = 'user' THEN 0
      WHEN author = 'assistant' THEN CASE WHEN item_type IN ('commentary', 'plan') THEN 1 ELSE 3 END
      WHEN json_extract(message_json, '$.exchange.direction') = 'incoming' THEN 0
      WHEN author = 'system' AND item_type = '${NO_ANSWER_NOTICE_ITEM_TYPE}' THEN 4
      ELSE 2
    END`;

export const STEERED_SQL = "json_extract(message_json, '$.steered') IS 1";

function messageRoleRank(message: ConversationMessage) {
  if (message.author === "user") return 0;
  if (message.author === "assistant") {
    return message.itemType === "commentary" || message.itemType === "plan" ? 1 : 3;
  }
  if (message.exchange?.direction === "incoming") return 0;
  if (message.author === "system" && message.itemType === NO_ANSWER_NOTICE_ITEM_TYPE) return 4;
  return 2;
}

export function messageOrderInputs(message: ConversationMessage, ordinal: number, keyed: boolean): MessageOrderInputs {
  return {
    turn: message.turnId ? message.turnId : null,
    inputs: `${message.createdAt}\0${ordinal}\0${messageRoleRank(message)}\0${message.steered === true ? 1 : 0}`,
    createdAt: message.createdAt,
    keyed,
  };
}

type OrderScope = "thread" | "turn_id" | "message_id";

function refreshOrderSql(scope: OrderScope): string {
  const selection = scope === "thread" ? "thread_id = $thread" : `thread_id = $thread AND ${scope} = $key`;
  return `WITH ranked AS (
  SELECT message_id, created_at, ordinal, NULLIF(turn_id, '') AS turn, ${ROLE_RANK_SQL} AS role_rank,
    ${STEERED_SQL} AS steered, item_type = 'question_prompt' AS question,
    json_extract(message_json, '$.exchange.direction') IS 'outgoing' AS outgoing
  FROM projection_thread_messages WHERE ${selection}
), steers AS (
  SELECT *, role_rank = 0 AND steered AS joins_turn, role_rank = 0 AND created_at > asked_at AS after_question
  FROM (
    SELECT *, MIN(CASE WHEN question THEN created_at END) OVER (PARTITION BY turn) AS asked_at FROM ranked
  )
), parts AS (
  SELECT *, SUM(joins_turn) OVER (PARTITION BY turn ORDER BY created_at, ordinal) AS part FROM steers
), keyed AS (
  SELECT message_id,
    CASE WHEN turn IS NULL THEN created_at ELSE MIN(created_at) OVER part_by_time END AS group_start,
    CASE WHEN turn IS NULL THEN ordinal ELSE FIRST_VALUE(ordinal) OVER part_by_time END AS group_first,
    CASE WHEN turn IS NULL THEN 'message:' || message_id WHEN part = 0 THEN 'turn:' || turn
      ELSE 'turn:' || turn || '#' || part END AS group_id,
    CASE WHEN turn IS NULL THEN 0
      WHEN part > 0 OR SUM(role_rank = 0) OVER part_by_time >= 2 OR SUM(after_question) OVER part_by_time >= 1 THEN 4
      WHEN role_rank = 2 AND outgoing AND created_at >= asked_at THEN 3
      ELSE role_rank END AS turn_rank
  FROM parts
  WINDOW part_by_time AS (PARTITION BY turn, part ORDER BY created_at, ordinal)
)
UPDATE projection_thread_messages AS message
SET group_start = keyed.group_start, group_first = keyed.group_first,
  group_id = keyed.group_id, turn_rank = keyed.turn_rank
FROM keyed
WHERE (message.thread_id, message.message_id) = ($thread, keyed.message_id)
  AND (message.group_start, message.group_first, message.group_id, message.turn_rank)
    IS NOT (keyed.group_start, keyed.group_first, keyed.group_id, keyed.turn_rank)`;
}

export function refreshThreadOrder(db: DatabaseSync, threadId: string): void {
  cachedStatement(db, refreshOrderSql("thread")).run({ thread: threadId });
}

export interface MessageOrderInputs {
  turn: string | null;
  inputs: string;
  createdAt: string;
  keyed: boolean;
}

export function readOrderInputs(
  db: DatabaseSync,
  threadId: string,
  messageIds: readonly string[],
): Map<string, MessageOrderInputs> {
  const read = cachedStatement(
    db,
    `SELECT NULLIF(turn_id, '') AS turn,
       created_at || char(0) || ordinal || char(0) || (${ROLE_RANK_SQL}) || char(0) || (${STEERED_SQL}) AS inputs,
       created_at, group_id IS NOT NULL AS keyed
     FROM projection_thread_messages WHERE thread_id = ? AND message_id = ?`,
  );
  const result = new Map<string, MessageOrderInputs>();
  for (const messageId of new Set(messageIds)) {
    const row = databaseRow(read.get(threadId, messageId));
    if (!row) continue;
    result.set(messageId, {
      turn: optionalStringColumn(row, "turn"),
      inputs: requiredStringColumn(row, "inputs"),
      createdAt: requiredStringColumn(row, "created_at"),
      keyed: requiredNumberColumn(row, "keyed") === 1,
    });
  }
  return result;
}

export function refreshChangedOrder(
  db: DatabaseSync,
  threadId: string,
  before: ReadonlyMap<string, MessageOrderInputs>,
  messageIds: readonly string[],
  precomputedAfter?: ReadonlyMap<string, MessageOrderInputs>,
): void {
  const after = precomputedAfter ?? readOrderInputs(db, threadId, messageIds);
  const postponed = [...after].flatMap(([messageId, { createdAt }]) => {
    const previous = before.get(messageId);
    return previous?.keyed && createdAt > previous.createdAt ? [messageId] : [];
  });
  if (postponed.length > 0) moveReadCursorsBeforePostponed(db, threadId, postponed);
  const turns = new Set<string>();
  const singles = new Set<string>();
  for (const messageId of new Set(messageIds)) {
    const previous = before.get(messageId);
    const current = after.get(messageId);
    if (previous && current?.keyed && previous.inputs === current.inputs && previous.turn === current.turn) continue;
    if (previous?.turn) turns.add(previous.turn);
    if (current?.turn) turns.add(current.turn);
    else if (current) singles.add(messageId);
  }
  const refresh = (scope: Exclude<OrderScope, "thread">, keys: ReadonlySet<string>) => {
    if (!keys.size) return;
    const statement = cachedStatement(db, refreshOrderSql(scope));
    for (const key of keys) statement.run({ thread: threadId, key });
  };
  refresh("turn_id", turns);
  refresh("message_id", singles);
}

const NEWEST_STORED_TIME_SQL = `SELECT MAX(created_at) AS created_at FROM projection_thread_messages
  WHERE thread_id = $thread AND group_start >= (
    SELECT group_start FROM projection_thread_messages
    WHERE thread_id = $thread AND group_start IS NOT NULL ORDER BY group_start DESC LIMIT 1
  )`;

export function keepNewMessagesAfterStored(
  db: DatabaseSync,
  threadId: string,
  messages: ConversationMessage[],
): boolean {
  const newest = databaseRow(cachedStatement(db, NEWEST_STORED_TIME_SQL).get({ thread: threadId }));
  let floor = Date.parse((newest && optionalStringColumn(newest, "created_at")) ?? "");
  if (!(floor > Date.now())) return false;
  const storedTime = cachedStatement(
    db,
    "SELECT created_at FROM projection_thread_messages WHERE thread_id = ? AND message_id = ?",
  );
  let changed = false;
  const unstored: Array<{ index: number; message: ConversationMessage; createdAt: number }> = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message) continue;
    const stored = databaseRow(storedTime.get(threadId, storedMessageId(db, threadId, message.id)));
    if (stored) {
      const storedAt = requiredStringColumn(stored, "created_at");
      if (Date.parse(storedAt) > Date.parse(message.createdAt)) {
        messages[index] = { ...message, createdAt: storedAt };
        changed = true;
      }
      continue;
    }
    const createdAt = Date.parse(message.createdAt);
    if (Number.isFinite(createdAt)) unstored.push({ index, message, createdAt });
  }
  unstored.sort((left, right) => left.createdAt - right.createdAt);
  for (const { index, message, createdAt } of unstored) {
    if (createdAt > floor) {
      floor = createdAt;
      continue;
    }
    floor += 1;
    messages[index] = { ...message, createdAt: new Date(floor).toISOString() };
    changed = true;
  }
  return changed;
}
