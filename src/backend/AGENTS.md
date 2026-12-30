# Backend and SQLite guidance

## Frozen migrations

- Released migration files in `src/backend/migrations/` are immutable (`bun run check:migrations`). Repair mistakes with a new numbered migration.
- Every migration needs data-preservation tests for affected released schemas plus failure, rollback, retry, downgrade, and integrity tests. Use `schemaVersionsThatChange` in focused tests instead of looping every version. Never add automatic full-DB backups.
- `kept-data` stores hard links, not backups; never open SQLite via a `kept-data` path because it misses the WAL.
- On large tables (`orchestration_events`, `provider_history_staging`, `projection_thread_messages`), prefer `ADD COLUMN`, a new table, or a partial index over table rebuilds. Use `vacuumAfterCommit` only after major deletes (needs 2x free disk), and run `migration-large-db-e2e.ts` for data-only rewrites on large tables.
- Do not use `imported` to locate retired provider-history rows; run the matching `retired-provider-history`, `thread-event-compaction`, or `thread-event-compaction-activities` E2E when changing them.

## Transactions, attachments, and database controllers

- Apply staged generated-attachment maps only after the atomic conversation + mailbox commit; complete deletion outbox entries only after file removal.
- Database controllers under `src/backend/database/` must read `core.connection` on every use (never cache it) and keep outer transactions at the 4 load-bearing boundaries (`dispatch`, `deleteEventsAndReceipt`, `rebuildThreadProjection`, `persistConversationChangesAndMailbox`).
- Keep `agent-database-host.ts` in a separate killable process (`utilityProcess` in packaged builds because `runAsNode: false`), never a worker thread (`sqlite3_step` blocks JS).
