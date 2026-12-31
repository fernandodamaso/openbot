import type { DatabaseSync } from "node:sqlite";
import type { OpenBotMigration } from "./migration";
import { isDynamicRecord } from "./runtime-values";

export const V94_WORKFLOW_CONCURRENCY_CHOSEN_COLUMN_SQL =
  "concurrency_chosen INTEGER NOT NULL DEFAULT 0 CHECK(concurrency_chosen IN (0, 1))";

function addWorkflowConcurrencyChosen(db: DatabaseSync): void {
  const columns = db.prepare("PRAGMA table_info(workflows)").all();
  if (columns.some((column) => isDynamicRecord(column) && column.name === "concurrency_chosen")) return;
  db.exec(`ALTER TABLE workflows ADD COLUMN ${V94_WORKFLOW_CONCURRENCY_CHOSEN_COLUMN_SQL}`);
}

export const migration: OpenBotMigration = {
  version: 94,
  name: "workflow-concurrency-chosen",
  up: addWorkflowConcurrencyChosen,
};
