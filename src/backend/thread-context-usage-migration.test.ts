// @vitest-environment node

import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { activeThreadContextUsage, saveThreadContextUsage } from "./database/thread-context-usage";
import {
  buildDatabaseAtVersion,
  healthProblems,
  latestAppliedVersion,
  openHarnessDatabase,
  query,
  readTableRows,
  schemaVersionsThatChange,
  seedEveryTable,
} from "./migration-harness";
import { LATEST_SCHEMA_VERSION, migrateOpenBotDatabase, NewerDatabaseError } from "./openbot-database-schema";

const VERSION = 91;
const TABLE = "thread_context_usage";
const SOURCES = schemaVersionsThatChange({ tables: ["projection_threads"], from: 8, through: VERSION - 1 });

const STORED = {
  usage: { usedTokens: 50_000, windowTokens: 200_000, autoCompactAt: 0.8, nativeManaged: false },
  providerLimit: 120_000,
};

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function open(version: number): DatabaseSync {
  const db = openHarnessDatabase();
  databases.push(db);
  buildDatabaseAtVersion(db, version);
  seedEveryTable(db);
  migrateOpenBotDatabase(db, { throughVersion: VERSION - 1 });
  return db;
}

function hasTable(db: DatabaseSync): boolean {
  return query(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", TABLE).length === 1;
}

function expectHealthy(db: DatabaseSync): void {
  expect(latestAppliedVersion(db)).toBe(VERSION);
  expect(query(db, "PRAGMA foreign_keys")).toEqual([{ foreign_keys: 1 }]);
  expect(healthProblems(db)).toEqual([]);
}

function addThread(db: DatabaseSync, threadId: string, sessions: readonly (readonly [id: string, state: string])[]) {
  const at = "2026-11-01T10:00:00.000Z";
  db.prepare(
    `INSERT INTO projection_threads (thread_id, agent_id, title, created_at, updated_at, last_event_sequence)
     VALUES (?, 'agent', 'Chat', ?, ?, 1)`,
  ).run(threadId, at, at);
  for (const [id, state] of sessions)
    db.prepare(
      `INSERT INTO projection_provider_sessions
         (id, thread_id, provider, external_session_id, model, effort, state, created_at, updated_at, last_event_sequence)
       VALUES (?, ?, 'codex', ?, 'model', 'high', ?, ?, ?, 1)`,
    ).run(id, threadId, id, state, at, at);
}

describe("thread context usage migration", () => {
  it.each(SOURCES)("keeps all data from schema %i and starts with no saved context size", (version) => {
    const db = open(version);
    const expected = readTableRows(db);
    expected.set(TABLE, { columns: ["thread_id", "external_session_id", "usage_json"], rows: [] });
    migrateOpenBotDatabase(db, { throughVersion: VERSION });
    expect(readTableRows(db)).toEqual(expected);
    expect(activeThreadContextUsage(db)).toEqual(new Map());
    expectHealthy(db);
  });

  it("rolls back the table if the marker fails and permits a retry", () => {
    const db = open(VERSION - 1);
    const before = readTableRows(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version = ${VERSION}
      BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;`);
    expect(() => migrateOpenBotDatabase(db)).toThrow(`migration to version ${VERSION} failed`);
    expect(latestAppliedVersion(db)).toBe(VERSION - 1);
    expect(hasTable(db)).toBe(false);
    expect(readTableRows(db)).toEqual(before);
    expect(query(db, "PRAGMA foreign_keys")).toEqual([{ foreign_keys: 1 }]);
    db.exec("DROP TRIGGER fail_marker");
    migrateOpenBotDatabase(db, { throughVersion: VERSION });
    expect(hasTable(db)).toBe(true);
    expectHealthy(db);
  });

  it("refuses a downgrade and an incomplete history before it changes the database", () => {
    const db = open(VERSION - 1);
    const before = readTableRows(db);
    db.prepare("INSERT INTO schema_migrations VALUES (?, 'now')").run(LATEST_SCHEMA_VERSION + 1);
    expect(() => migrateOpenBotDatabase(db)).toThrow(NewerDatabaseError);
    db.prepare("DELETE FROM schema_migrations WHERE version = ?").run(LATEST_SCHEMA_VERSION + 1);
    db.exec("DELETE FROM schema_migrations WHERE version = 20");
    expect(() => migrateOpenBotDatabase(db)).toThrow("missing version 20");
    expect(readTableRows(db)).toEqual(before);
    expect(hasTable(db)).toBe(false);
  });

  it("keeps the saved context sizes when it runs again", () => {
    const db = open(VERSION - 1);
    migrateOpenBotDatabase(db, { throughVersion: VERSION });
    addThread(db, "thread", [["session", "active"]]);
    saveThreadContextUsage(db, "thread", "session", STORED);
    const before = readTableRows(db);
    db.prepare("DELETE FROM schema_migrations WHERE version = ?").run(VERSION);
    migrateOpenBotDatabase(db, { throughVersion: VERSION });
    expect(readTableRows(db)).toEqual(before);
    expectHealthy(db);
  });

  it("gives a saved context size only to the active session and deletes it with its thread", () => {
    const db = open(VERSION - 1);
    migrateOpenBotDatabase(db, { throughVersion: VERSION });
    addThread(db, "thread", [
      ["old", "inactive"],
      ["current", "active"],
    ]);
    saveThreadContextUsage(db, "thread", "old", STORED);
    saveThreadContextUsage(db, "gone", "current", STORED);
    expect(query(db, `SELECT * FROM ${TABLE}`)).toEqual([]);
    saveThreadContextUsage(db, "thread", "current", STORED);
    expect(activeThreadContextUsage(db)).toEqual(new Map([["current", STORED]]));
    saveThreadContextUsage(db, "thread", "old", null);
    expect(activeThreadContextUsage(db).size).toBe(1);
    db.exec("UPDATE projection_provider_sessions SET state = 'inactive' WHERE id = 'current'");
    expect(activeThreadContextUsage(db).size).toBe(0);
    db.exec("UPDATE projection_provider_sessions SET state = 'active' WHERE id = 'current'");
    db.prepare(`UPDATE ${TABLE} SET usage_json = ?`).run('{"usage":{"usedTokens":-1}}');
    expect(activeThreadContextUsage(db).size).toBe(0);
    db.exec("DELETE FROM projection_threads WHERE thread_id = 'thread'");
    expect(query(db, `SELECT * FROM ${TABLE}`)).toEqual([]);
    expectHealthy(db);
  });
});
