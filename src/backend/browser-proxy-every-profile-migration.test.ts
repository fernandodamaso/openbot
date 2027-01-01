// @vitest-environment node
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { migration as everyProfileMigration } from "./migrations/0095-browser-proxy-every-profile";
import { LATEST_SCHEMA_VERSION, migrateOpenBotDatabase, NewerDatabaseError } from "./openbot-database-schema";

const PREVIOUS = everyProfileMigration.version - 1;
const SOURCES = [46, 57, 71, 80, PREVIOUS];

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function migrateUpTo(db: DatabaseSync, version: number): void {
  if (version === LATEST_SCHEMA_VERSION) {
    migrateOpenBotDatabase(db);
    return;
  }
  db.exec(`CREATE TEMP TRIGGER stop_at_version BEFORE INSERT ON schema_migrations WHEN new.version > ${version}
    BEGIN SELECT RAISE(ABORT, 'fixture stop'); END;`);
  expect(() => migrateOpenBotDatabase(db)).toThrow(`migration to version ${version + 1} failed`);
  db.exec("DROP TRIGGER stop_at_version");
}

function databaseAt(version: number): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  db.exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  migrateUpTo(db, version);
  return db;
}

const PROFILE = "a".repeat(32);
const ADDRESS = "b".repeat(32);
const COMPUTER = "c".repeat(32);
const OTHER_COMPUTER = "d".repeat(32);

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  return db
    .prepare(`PRAGMA table_info("${table}")`)
    .all()
    .some(({ name }) => name === column);
}

function seed(db: DatabaseSync): void {
  db.prepare(`INSERT INTO browser_profiles (profile_id, name, hue, created_at, updated_at)
    VALUES (?, 'Client A 界', 215, '2026-01-02', '2026-01-02')`).run(PROFILE);
  if (!hasColumn(db, "browser_proxies", "proxy_id")) return;
  db.prepare(`INSERT INTO browser_proxies (proxy_id, scheme, host, port, username, password, created_at, updated_at)
    VALUES (?, 'http', 'proxy.example', 8080, 'user', x'01ff', '2026-01-03', '2026-01-03')`).run(ADDRESS);
  if (!hasColumn(db, "browser_proxies", "kind")) return;
  const computer = db.prepare(`INSERT INTO browser_proxies (proxy_id, kind, member_id, created_at, updated_at)
    VALUES (?, 'computer', ?, '2026-01-04', '2026-01-04')`);
  computer.run(COMPUTER, "member-1");
  computer.run(OTHER_COMPUTER, "member-2");
  db.prepare("INSERT INTO browser_profile_proxies (profile_id, proxy_id) VALUES (?, ?)").run(PROFILE, COMPUTER);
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

function expectHealthy(db: DatabaseSync): void {
  expect(db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({
    version: everyProfileMigration.version,
  });
  expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
}

describe("browser proxy every profile migration", () => {
  it.each(SOURCES)("keeps every row from schema %i and chooses no computer", (version) => {
    const db = databaseAt(version);
    seed(db);
    if (version < PREVIOUS) migrateUpTo(db, PREVIOUS);
    const before = contents(db);
    migrateUpTo(db, everyProfileMigration.version);
    expect(contents(db)).toEqual({
      ...before,
      browser_proxies: (before.browser_proxies ?? []).map((row) => ({ ...row, every_profile: 0 })),
    });
    expectHealthy(db);
  });

  it("rolls back after a late failure and succeeds on retry", () => {
    const db = databaseAt(PREVIOUS);
    seed(db);
    const before = contents(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version=${everyProfileMigration.version}
      BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migrateOpenBotDatabase(db)).toThrow(`migration to version ${everyProfileMigration.version} failed`);
    expect(contents(db)).toEqual(before);
    db.exec("DROP TRIGGER fail_marker");
    migrateUpTo(db, everyProfileMigration.version);
    expectHealthy(db);
  });

  it("keeps a column and a choice that a development build added before the marker", () => {
    const db = databaseAt(PREVIOUS);
    seed(db);
    db.exec(
      "ALTER TABLE browser_proxies ADD COLUMN every_profile INTEGER NOT NULL DEFAULT 0 CHECK(every_profile = 0 OR (every_profile = 1 AND kind = 'computer'))",
    );
    db.prepare("UPDATE browser_proxies SET every_profile=1 WHERE proxy_id=?").run(COMPUTER);
    migrateUpTo(db, everyProfileMigration.version);
    expect(db.prepare("SELECT proxy_id FROM browser_proxies WHERE every_profile=1").all()).toEqual([
      { proxy_id: COMPUTER },
    ]);
    expectHealthy(db);
  });

  it("permits one computer and no address, and refuses a database of a newer version", () => {
    const db = databaseAt(everyProfileMigration.version);
    seed(db);
    const choose = db.prepare("UPDATE browser_proxies SET every_profile=1 WHERE proxy_id=?");
    expect(() => choose.run(ADDRESS)).toThrow(/CHECK constraint failed/u);
    choose.run(COMPUTER);
    expect(() => choose.run(OTHER_COMPUTER)).toThrow(/UNIQUE constraint failed/u);
    db.prepare("INSERT INTO schema_migrations VALUES(?, 'now')").run(LATEST_SCHEMA_VERSION + 1);
    expect(() => migrateOpenBotDatabase(db)).toThrow(NewerDatabaseError);
  });
});
