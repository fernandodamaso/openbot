import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { HOST_D1_TABLES } from "../src/server/host-d1-tables";

type MigrationFolder = "migrations" | "migrations-apps" | "migrations-hosts" | "migrations-billing";

export function migrate(database: DatabaseSync, folder: MigrationFolder, last?: string): void {
  const directory = new URL(`../${folder}/`, import.meta.url);
  for (const name of readdirSync(directory).sort()) {
    if (last && name > last) break;
    database.exec(readFileSync(new URL(name, directory), "utf8"));
  }
}

export function migrated(folder: MigrationFolder, last?: string): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  migrate(database, folder, last);
  return database;
}

export function copyHostRows(from: DatabaseSync, to: DatabaseSync): void {
  to.exec("PRAGMA foreign_keys = OFF");
  for (const { name } of HOST_D1_TABLES) {
    for (const row of from.prepare(`SELECT * FROM ${name}`).all()) {
      const columns = Object.keys(row);
      to.prepare(
        `INSERT OR REPLACE INTO ${name}(${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      ).run(...columns.map((column): SQLInputValue => row[column] ?? null));
    }
  }
  to.exec("PRAGMA foreign_keys = ON");
}
