import type { DatabaseSync } from "node:sqlite";
import type { OpenBotMigration } from "./migration";
import { isDynamicRecord } from "./runtime-values";

function addEveryProfile(db: DatabaseSync): void {
  const columns = db.prepare("PRAGMA table_info(browser_proxies)").all();
  if (!columns.some((column) => isDynamicRecord(column) && column.name === "every_profile"))
    db.exec(`ALTER TABLE browser_proxies ADD COLUMN every_profile INTEGER NOT NULL DEFAULT 0
      CHECK(every_profile = 0 OR (every_profile = 1 AND kind = 'computer'))`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS browser_proxies_every_profile
    ON browser_proxies(every_profile) WHERE every_profile = 1`);
}

export const migration: OpenBotMigration = {
  version: 95,
  name: "browser-proxy-every-profile",
  up: addEveryProfile,
};
