import type { DatabaseSync } from "node:sqlite";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { SHORT_MESSAGE_ID, shortMessageId } from "../short-message-id";
import { databaseRows, requiredStringColumn } from "./database-rows";
import { cachedStatement } from "./statement-cache";

const LONG_IDS_SQL = ["projection_thread_messages", "projection_deleted_thread_messages"]
  .map((table) => `SELECT message_id FROM ${table} WHERE thread_id = $thread AND length(message_id) > $limit`)
  .join(" UNION ");
const THREAD_LONG_IDS_CACHE_LIMIT = 2_048;
const threadHasLongIds = new WeakMap<DatabaseSync, Map<string, boolean>>();

function longIdsCache(db: DatabaseSync): Map<string, boolean> {
  let cache = threadHasLongIds.get(db);
  if (!cache) {
    cache = new Map();
    threadHasLongIds.set(db, cache);
  }
  return cache;
}

function rememberThreadLongIds(cache: Map<string, boolean>, threadId: string, hasLongIds: boolean): void {
  if (cache.size >= THREAD_LONG_IDS_CACHE_LIMIT && !cache.has(threadId)) cache.clear();
  cache.set(threadId, hasLongIds);
}

export function clearStoredMessageIdsCache(db: DatabaseSync, threadId: string): void {
  threadHasLongIds.get(db)?.delete(threadId);
}

export function storedMessageIds(db: DatabaseSync, threadId: string, ids: readonly string[]): string[] {
  const cache = longIdsCache(db);
  let hasShortCandidate = false;
  for (const id of ids) {
    if (id.length > INPUT_LIMITS.identifier) rememberThreadLongIds(cache, threadId, true);
    else if (!hasShortCandidate && SHORT_MESSAGE_ID.test(id)) hasShortCandidate = true;
  }
  if (!hasShortCandidate || cache.get(threadId) === false) return [...ids];
  const rows = cachedStatement(db, LONG_IDS_SQL).all({ thread: threadId, limit: INPUT_LIMITS.identifier });
  const longIds = databaseRows(rows).map((row) => requiredStringColumn(row, "message_id"));
  if (longIds.length === 0) {
    rememberThreadLongIds(cache, threadId, false);
    return [...ids];
  }
  rememberThreadLongIds(cache, threadId, true);
  const stored = new Map(longIds.map((id) => [shortMessageId(id), id]));
  return ids.map((id) => stored.get(id) ?? id);
}

export function storedMessageId(db: DatabaseSync, threadId: string, id: string): string {
  return storedMessageIds(db, threadId, [id])[0] ?? id;
}

export function withStoredIds<T extends { id: string }>(db: DatabaseSync, threadId: string, messages: readonly T[]) {
  const ids = messages.map((message) => message.id);
  const stored = storedMessageIds(db, threadId, ids);
  return messages.map((message, index): T => {
    const id = stored[index] ?? message.id;
    return id === message.id ? message : { ...message, id };
  });
}
