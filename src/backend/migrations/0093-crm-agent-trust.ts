import type { DatabaseSync } from "node:sqlite";
import type { OpenBotMigration } from "./migration";
import { isDynamicRecord, isString } from "./runtime-values";

export const V93_CRM_AGENT_TRUST_COLUMN_SQL = "trusted_at TEXT";

function addAgentTrust(db: DatabaseSync): void {
  const existing = db
    .prepare("PRAGMA table_info(crm_agent_access)")
    .all()
    .some((column) => isDynamicRecord(column) && isString(column.name) && column.name === "trusted_at");
  if (!existing) db.exec(`ALTER TABLE crm_agent_access ADD COLUMN ${V93_CRM_AGENT_TRUST_COLUMN_SQL}`);
}

export const migration: OpenBotMigration = {
  version: 93,
  name: "crm-agent-trust",
  up: addAgentTrust,
};
