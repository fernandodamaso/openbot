import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { migrated } from "../scripts/migrated-databases";

export function migratedDatabase(last?: string): DatabaseSync {
  return migrated("migrations", last);
}

export function migration(name: string): string {
  return readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
}

export function migratedBillingDatabase(): DatabaseSync {
  return migrated("migrations-billing");
}

export function migratedAppsDatabase(): DatabaseSync {
  return migrated("migrations-apps");
}
