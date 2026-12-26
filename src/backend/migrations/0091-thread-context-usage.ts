import type { OpenBotMigration } from "./migration";

export const migration: OpenBotMigration = {
  version: 91,
  name: "thread-context-usage",
  up: (db) =>
    db.exec(`
      CREATE TABLE IF NOT EXISTS thread_context_usage (
        thread_id TEXT PRIMARY KEY NOT NULL REFERENCES projection_threads(thread_id) ON DELETE CASCADE,
        external_session_id TEXT NOT NULL,
        usage_json TEXT NOT NULL CHECK(json_valid(usage_json))
      );
    `),
};
