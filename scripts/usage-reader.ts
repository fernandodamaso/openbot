import { DatabaseSync } from "node:sqlite";
import { decodeUsageTokens, type UsageTokens } from "@openbot/contracts/ipc";

export function createUsageReader(path: string) {
  let connection: DatabaseSync | null = null;
  const sqlite = () => {
    connection ??= new DatabaseSync(path);
    return connection;
  };
  return {
    sqlite,
    closeReader: () => connection?.close(),
    tokensOf: (turnId: string): UsageTokens[] =>
      sqlite()
        .prepare("SELECT tokens_json FROM agent_usage_records WHERE turn_id = ? ORDER BY recorded_at, rowid")
        .all(turnId)
        .map((row) => decodeUsageTokens(JSON.parse(String(row.tokens_json)))),
    turnsOf: (threadId: string): string[] =>
      sqlite()
        .prepare(
          `SELECT a.turn_id FROM agent_usage_activity a JOIN projection_provider_sessions s ON s.id = a.session_id
           WHERE a.kind = 'turn' AND s.thread_id = ? ORDER BY a.occurred_at, a.rowid`,
        )
        .all(threadId)
        .map((row) => String(row.turn_id)),
  };
}
