import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { releasedDatabaseCases, schemaVersionsThatChange } from "./migration-harness";
import { migration as trustMigration } from "./migrations/0093-crm-agent-trust";
import type * as Registry from "./migrations/registry";
import { LATEST_SCHEMA_VERSION, migrateOpenBotDatabase, NewerDatabaseError } from "./openbot-database-schema";

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  vi.doUnmock("./migrations/registry");
  vi.resetModules();
});

const PREVIOUS = trustMigration.version - 1;
const SOURCES = schemaVersionsThatChange({
  tables: ["crm_agent_access", "crm_customers", "crm_proposals"],
  from: 63,
  through: PREVIOUS,
});

function databaseAt(version: number): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  db.exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  migrateUpTo(db, version);
  return db;
}

function migrateUpTo(db: DatabaseSync, version: number): void {
  if (version >= LATEST_SCHEMA_VERSION) {
    migrateOpenBotDatabase(db);
    return;
  }
  db.exec(`CREATE TEMP TRIGGER stop_at_version BEFORE INSERT ON schema_migrations WHEN new.version > ${version}
    BEGIN SELECT RAISE(ABORT, 'fixture stop'); END;`);
  expect(() => migrateOpenBotDatabase(db)).toThrow(`migration to version ${version + 1} failed`);
  db.exec("DROP TRIGGER stop_at_version");
}

const CUSTOMER_ID = "c".repeat(32);
const PROPOSAL_ID = "d".repeat(32);

function seed(db: DatabaseSync): void {
  db.exec(`
    INSERT INTO crm_agent_access (agent_id, granted_at)
      VALUES ('agent-1', '2026-11-01T08:00:00.000Z'), ('agent 界"\\', '2026-11-02T08:00:00.000Z');
    INSERT INTO crm_customers (customer_id, number, name, status_id, currency, created_at, updated_at)
      VALUES ('${CUSTOMER_ID}', 1, 'Acme 界', 'lead', 'EUR', '2026-11-01', '2026-11-01');
    INSERT INTO crm_proposals (proposal_id, agent_id, customer_id, reason, change_json, created_at)
      VALUES ('${PROPOSAL_ID}', 'agent-1', '${CUSTOMER_ID}', 'Moved',
        '{"kind":"customer-update","customerId":"${CUSTOMER_ID}","patch":{"phone":"1"}}', '2026-11-03');
  `);
}

type Contents = Record<string, Record<string, SQLOutputValue>[]>;

function contents(db: DatabaseSync): Contents {
  const tables = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'
       AND name <> 'schema_migrations' AND name NOT LIKE 'agent_memory_search%' AND name NOT LIKE 'thread_message_search%' ORDER BY name`,
    )
    .all()
    .map((row) => String(row.name));
  return Object.fromEntries(tables.map((table) => [table, db.prepare(`SELECT * FROM "${table}"`).all()]));
}

function withoutTrust(before: Contents): Contents {
  return {
    ...before,
    crm_agent_access: (before.crm_agent_access ?? []).map((row) => ({ ...row, trusted_at: null })),
  };
}

function columns(db: DatabaseSync): string[] {
  return db
    .prepare("PRAGMA table_info(crm_agent_access)")
    .all()
    .map((column) => String(column.name));
}

function expectHealthy(db: DatabaseSync, version = trustMigration.version): void {
  expect(db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({ version });
  expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
}

describe("CRM agent trust migration", () => {
  it.each(SOURCES)("keeps every row from released schema %i, and trusts no agent", (version) => {
    const db = databaseAt(version);
    seed(db);
    if (version < PREVIOUS) migrateUpTo(db, PREVIOUS);
    const before = contents(db);
    expect(before.crm_agent_access).toHaveLength(2);
    migrateUpTo(db, trustMigration.version);
    expect(contents(db)).toEqual(withoutTrust(before));
    expect(columns(db)).toEqual(["agent_id", "granted_at", "trusted_at"]);
    expectHealthy(db);
  });

  it("rolls back the column and the marker after a late failure, then retries", () => {
    const db = databaseAt(PREVIOUS);
    seed(db);
    const before = contents(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations
      WHEN new.version=${trustMigration.version} BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migrateOpenBotDatabase(db)).toThrow(`migration to version ${trustMigration.version} failed`);
    expect(contents(db)).toEqual(before);
    expect(columns(db)).toEqual(["agent_id", "granted_at"]);
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    db.exec("DROP TRIGGER fail_marker");
    migrateUpTo(db, trustMigration.version);
    expect(contents(db)).toEqual(withoutTrust(before));
    expectHealthy(db);
  });

  it("keeps a column and its value that a development build added before the marker", () => {
    const db = databaseAt(PREVIOUS);
    seed(db);
    db.exec("ALTER TABLE crm_agent_access ADD COLUMN trusted_at TEXT");
    db.exec("UPDATE crm_agent_access SET trusted_at='2026-12-01' WHERE agent_id='agent-1'");
    const before = contents(db);
    migrateUpTo(db, trustMigration.version);
    expect(contents(db)).toEqual(before);
    expect(columns(db)).toEqual(["agent_id", "granted_at", "trusted_at"]);
    expectHealthy(db);
  });

  it("rejects newer and incomplete migration histories before it adds the column", () => {
    const db = databaseAt(PREVIOUS);
    seed(db);
    const before = contents(db);
    db.prepare("INSERT INTO schema_migrations VALUES(?, 'now')").run(LATEST_SCHEMA_VERSION + 1);
    expect(() => migrateOpenBotDatabase(db)).toThrow(NewerDatabaseError);
    db.prepare("DELETE FROM schema_migrations WHERE version = ?").run(LATEST_SCHEMA_VERSION + 1);
    db.exec("DELETE FROM schema_migrations WHERE version=63");
    expect(() => migrateOpenBotDatabase(db)).toThrow("missing version 63");
    expect(contents(db)).toEqual(before);
    expect(columns(db)).toEqual(["agent_id", "granted_at"]);
  });

  it("makes a release before agent trust refuse the database, and changes nothing", async () => {
    const olderNewest = Math.max(
      ...releasedDatabaseCases()
        .filter((release) => !release.migrations.includes(trustMigration.version))
        .flatMap((release) => release.migrations),
    );
    expect(trustMigration.version).toBeGreaterThan(olderNewest);
    const db = databaseAt(PREVIOUS);
    seed(db);
    migrateOpenBotDatabase(db);
    db.exec("UPDATE crm_agent_access SET trusted_at='2026-12-29' WHERE agent_id='agent-1'");
    const after = contents(db);
    vi.resetModules();
    vi.doMock("./migrations/registry", async (importOriginal) => {
      const registry = await importOriginal<typeof Registry>();
      return { ...registry, MIGRATIONS: registry.MIGRATIONS.filter((entry) => entry.version <= olderNewest) };
    });
    const older = await import("./openbot-database-schema");
    expect(() => older.migrateOpenBotDatabase(db)).toThrow(older.NewerDatabaseError);
    expect(contents(db)).toEqual(after);
  });
});
