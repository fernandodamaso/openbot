import type { DatabaseSync } from "node:sqlite";
import { type AgentContextUsage, isAgentContextUsage } from "@openbot/contracts/ipc";
import { isDynamicRecord, isNumber } from "@openbot/contracts/runtime-values";
import { databaseRows, requiredStringColumn } from "./database-rows";
import { cachedStatement } from "./statement-cache";

export interface StoredContextUsage {
  usage: AgentContextUsage;
  providerLimit: number | null;
}

export function saveThreadContextUsage(
  db: DatabaseSync,
  threadId: string,
  externalSessionId: string,
  stored: StoredContextUsage | null,
): void {
  if (!stored) {
    cachedStatement(db, "DELETE FROM thread_context_usage WHERE thread_id = ? AND external_session_id = ?").run(
      threadId,
      externalSessionId,
    );
    return;
  }
  cachedStatement(
    db,
    `INSERT INTO thread_context_usage (thread_id, external_session_id, usage_json)
     SELECT thread_id, external_session_id, ? FROM projection_provider_sessions
     WHERE thread_id = ? AND external_session_id = ? AND state = 'active'
     ON CONFLICT(thread_id) DO UPDATE SET
       external_session_id = excluded.external_session_id,
       usage_json = excluded.usage_json`,
  ).run(JSON.stringify(stored), threadId, externalSessionId);
}

export function activeThreadContextUsage(db: DatabaseSync): Map<string, StoredContextUsage> {
  const rows = databaseRows(
    db
      .prepare(
        `SELECT saved.external_session_id, saved.usage_json
         FROM thread_context_usage saved
         JOIN projection_provider_sessions session
           ON session.thread_id = saved.thread_id
          AND session.external_session_id = saved.external_session_id
          AND session.state = 'active'`,
      )
      .all(),
  );
  return new Map(
    rows.flatMap((row) => {
      const stored = decodeStoredUsage(requiredStringColumn(row, "usage_json"));
      return stored ? [[requiredStringColumn(row, "external_session_id"), stored] as const] : [];
    }),
  );
}

function decodeStoredUsage(json: string): StoredContextUsage | null {
  const value = JSON.parse(json);
  if (!isDynamicRecord(value) || !isAgentContextUsage(value.usage)) return null;
  return { usage: value.usage, providerLimit: isNumber(value.providerLimit) ? value.providerLimit : null };
}
