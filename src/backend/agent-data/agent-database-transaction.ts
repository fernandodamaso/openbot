import type { DatabaseSync } from "node:sqlite";

export function withHostTransaction<T>(database: DatabaseSync, work: () => T): T {
  if (database.isTransaction) database.exec("ROLLBACK");
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    if (database.isTransaction) {
      try {
        database.exec("ROLLBACK");
      } catch {}
    }
    throw error;
  }
}
