// @vitest-environment node
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { itemTypeCountsAsUnread } from "@openbot/contracts/conversation-read";
import { afterEach, describe, expect, it } from "vitest";
import { ORDER_KEY_COLUMNS, ORDERED_THREAD_MESSAGES } from "./database/conversation-queries";
import { refreshThreadOrder } from "./database/thread-message-order";
import {
  buildDatabaseAtVersion,
  healthProblems,
  latestAppliedVersion,
  openHarnessDatabase,
  schemaVersionsThatChange,
} from "./migration-harness";
import { LATEST_SCHEMA_VERSION, migrateOpenBotDatabase } from "./openbot-database-schema";

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

const THREAD = "openbot-thread-agent-chief";
const ORDER_KEYS_VERSION = 40;
const MIGRATION_VERSION = 92;
const TABLES = [
  "projection_threads",
  "projection_thread_messages",
  "projection_thread_reads",
  "projection_thread_read_baselines",
];

const RELEASED_KEYS = `WITH ranked AS (
  SELECT message_id, created_at, ordinal, NULLIF(turn_id, '') AS turn, CASE
      WHEN author = 'user' THEN 0
      WHEN author = 'assistant' THEN CASE WHEN item_type IN ('commentary', 'plan') THEN 1 ELSE 3 END
      WHEN json_extract(message_json, '$.exchange.direction') = 'incoming' THEN 0
      WHEN author = 'system' AND item_type = 'no-answer-notice' THEN 4
      ELSE 2
    END AS role_rank,
    json_extract(message_json, '$.steered') IS 1 AS steered, item_type = 'question_prompt' AS question,
    json_extract(message_json, '$.exchange.direction') IS 'outgoing' AS outgoing
  FROM projection_thread_messages WHERE thread_id = $thread
), steers AS (
  SELECT *, role_rank = 0 AND created_at > CASE WHEN steered THEN MIN(created_at) OVER (PARTITION BY turn)
    ELSE asked_at END AS late_steer
  FROM (
    SELECT *, MIN(CASE WHEN question THEN created_at END) OVER (PARTITION BY turn) AS asked_at FROM ranked
  )
), keyed AS (
  SELECT message_id,
    CASE WHEN turn IS NULL THEN created_at ELSE MIN(created_at) OVER turn_by_time END AS group_start,
    CASE WHEN turn IS NULL THEN ordinal ELSE FIRST_VALUE(ordinal) OVER turn_by_time END AS group_first,
    CASE WHEN turn IS NULL THEN 'message:' || message_id ELSE 'turn:' || turn END AS group_id,
    CASE WHEN turn IS NULL THEN 0
      WHEN SUM(role_rank = 0) OVER turn_by_time >= 2 OR SUM(late_steer) OVER turn_by_time >= 1 THEN 4
      WHEN role_rank = 2 AND outgoing AND created_at >= asked_at THEN 3
      ELSE role_rank END AS turn_rank
  FROM steers
  WINDOW turn_by_time AS (PARTITION BY turn ORDER BY created_at, ordinal)
)
UPDATE projection_thread_messages AS message
SET group_start = keyed.group_start, group_first = keyed.group_first,
  group_id = keyed.group_id, turn_rank = keyed.turn_rank
FROM keyed
WHERE (message.thread_id, message.message_id) = ($thread, keyed.message_id)
  AND (message.group_start, message.group_first, message.group_id, message.turn_rank)
    IS NOT (keyed.group_start, keyed.group_first, keyed.group_id, keyed.turn_rank)`;

interface Seed {
  readonly id: string;
  readonly minute: number;
  readonly turn?: string;
  readonly author: string;
  readonly itemType?: string;
  readonly direction?: "incoming" | "outgoing";
  readonly steered?: true;
}

const MESSAGES: readonly Seed[] = [
  { id: "ask", minute: 0, turn: "long", author: "user" },
  { id: "first-note", minute: 5, turn: "long", author: "assistant", itemType: "commentary" },
  { id: "ann-update", minute: 26, turn: "ann", author: "agent", direction: "incoming" },
  { id: "ann-answer", minute: 27, turn: "ann", author: "assistant" },
  { id: "bob-update", minute: 57, author: "agent", direction: "incoming" },
  { id: "join-1", minute: 70, turn: "long", author: "user", steered: true },
  { id: "join-1-answer", minute: 71, turn: "long", author: "assistant" },
  { id: "cat-update", minute: 75, turn: "", author: "agent", direction: "incoming" },
  { id: "join-2", minute: 80, turn: "long", author: "user", steered: true },
  { id: "join-2-note", minute: 81, turn: "long", author: "assistant", itemType: "commentary" },
  { id: "join-2-answer", minute: 82, turn: "long", author: "assistant" },
  { id: "batch-1", minute: 90, turn: "batch", author: "user" },
  { id: "report", minute: 91, author: "system" },
  { id: "batch-2", minute: 92, turn: "batch", author: "user" },
  { id: "batch-answer", minute: 93, turn: "batch", author: "assistant" },
];

const RELEASED_ORDER = [
  "ask",
  "first-note",
  "join-1",
  "join-1-answer",
  "join-2",
  "join-2-note",
  "join-2-answer",
  "ann-update",
  "ann-answer",
  "bob-update",
  "cat-update",
  "batch-1",
  "batch-2",
  "batch-answer",
  "report",
];

const JOINED_ORDER = [
  "ask",
  "first-note",
  "ann-update",
  "ann-answer",
  "bob-update",
  "join-1",
  "join-1-answer",
  "cat-update",
  "join-2",
  "join-2-note",
  "join-2-answer",
  "batch-1",
  "batch-2",
  "batch-answer",
  "report",
];

const MESSAGE_COLUMNS =
  "thread_id, message_id, turn_id, author, status, item_type, created_at, ordinal, message_json, last_event_sequence";

type TableRow = Record<string, SQLOutputValue>;

function databaseAt(version: number): DatabaseSync {
  const db = openHarnessDatabase();
  databases.push(db);
  buildDatabaseAtVersion(db, version);
  return db;
}

function seed(db: DatabaseSync): void {
  db.prepare(
    `INSERT INTO projection_threads (thread_id, agent_id, title, active_turn_id, created_at, updated_at, last_event_sequence)
     VALUES (?, 'agent-chief', 'Chat', NULL, '2026-11-26T19:00:00.000Z', '2026-11-26T19:00:00.000Z', 1)`,
  ).run(THREAD);
  const insert = db.prepare(
    `INSERT INTO projection_thread_messages (${MESSAGE_COLUMNS}) VALUES (?, ?, ?, ?, 'completed', ?, ?, ?, ?, 2)`,
  );
  MESSAGES.forEach(({ id, minute, turn, author, itemType, direction, steered }, ordinal) => {
    const createdAt = new Date(Date.UTC(2026, 10, 26, 19, minute)).toISOString();
    const message = {
      id,
      author,
      status: "completed",
      text: `${id} 界 "steered":true`,
      createdAt,
      ...(turn ? { turnId: turn } : {}),
      ...(itemType ? { itemType } : {}),
      ...(direction ? { exchange: { direction, messageId: `exchange-${id}` } } : {}),
      ...(steered ? { steered } : {}),
    };
    insert.run(THREAD, id, turn ?? null, author, itemType ?? null, createdAt, ordinal, JSON.stringify(message));
  });
  if (latestAppliedVersion(db) >= ORDER_KEYS_VERSION) db.prepare(RELEASED_KEYS).run({ thread: THREAD });
}

const MARKERS = [...MESSAGES.map(({ id }) => id), null, "missing"];

function seedMarkers(db: DatabaseSync): void {
  const read = db.prepare("INSERT INTO projection_thread_reads VALUES (?, ?, ?, '2026-11-26T21:00:00.000Z')");
  for (const marker of MARKERS) read.run(THREAD, `member-${marker}`, marker);
  db.prepare(
    "INSERT INTO projection_thread_read_baselines VALUES (?, 'join-2-answer', '2026-11-26T21:00:00.000Z')",
  ).run(THREAD);
}

function unreadOf(db: DatabaseSync): Map<string, { marker: SQLOutputValue; unread: string[] }> {
  const shown = db
    .prepare(
      `${ORDERED_THREAD_MESSAGES} SELECT message_id, author, item_type FROM ordered ORDER BY ${ORDER_KEY_COLUMNS}`,
    )
    .all(THREAD);
  const markers = db
    .prepare(
      `SELECT member_id, through_message_id FROM projection_thread_reads
       UNION ALL SELECT 'baseline', through_message_id FROM projection_thread_read_baselines`,
    )
    .all();
  return new Map(
    markers.map(({ member_id, through_message_id }) => [
      String(member_id),
      {
        marker: through_message_id ?? null,
        unread: shown
          .slice(shown.findIndex((row) => row.message_id === through_message_id) + 1)
          .filter((row) => row.author !== "user" && itemTypeCountsAsUnread(row.item_type?.toString()))
          .map((row) => String(row.message_id)),
      },
    ]),
  );
}

function messageRows(db: DatabaseSync): TableRow[] {
  return db.prepare(`SELECT ${MESSAGE_COLUMNS} FROM projection_thread_messages ORDER BY rowid`).all();
}

function keys(db: DatabaseSync): TableRow[] {
  return db
    .prepare(`${ORDERED_THREAD_MESSAGES} SELECT ${ORDER_KEY_COLUMNS} FROM ordered ORDER BY ${ORDER_KEY_COLUMNS}`)
    .all(THREAD);
}

function shownOrder(db: DatabaseSync) {
  return keys(db).map((row) => row.message_id);
}

function expectJoinedOrder(db: DatabaseSync, before: TableRow[]): void {
  expect(messageRows(db)).toEqual(before);
  expect(shownOrder(db)).toEqual(JOINED_ORDER);
  const migrated = keys(db);
  refreshThreadOrder(db, THREAD);
  expect(keys(db)).toEqual(migrated);
  expect(latestAppliedVersion(db)).toBe(LATEST_SCHEMA_VERSION);
  expect(healthProblems(db)).toEqual([]);
  expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
}

describe("joined message order migration", () => {
  it.each(schemaVersionsThatChange({ tables: TABLES, from: 8, through: MIGRATION_VERSION - 1 }))(
    "shows a joined message at its own time from schema %i and keeps every message",
    (version) => {
      const db = databaseAt(version);
      seed(db);
      const before = messageRows(db);
      const untouched = (rows: TableRow[]) => rows.filter((row) => !String(row.group_id).startsWith("turn:long"));
      const released = version >= ORDER_KEYS_VERSION ? keys(db) : null;
      if (released) expect(released.map((row) => row.message_id)).toEqual(RELEASED_ORDER);

      migrateOpenBotDatabase(db);

      if (released) expect(untouched(keys(db))).toEqual(untouched(released));
      expectJoinedOrder(db, before);
    },
  );

  it("keeps each unread message unread and each fully read chat read, for a marker on any message", () => {
    const db = databaseAt(MIGRATION_VERSION - 1);
    seed(db);
    seedMarkers(db);
    const before = unreadOf(db);
    const updatedAt = db.prepare("SELECT member_id, updated_at FROM projection_thread_reads ORDER BY member_id").all();

    migrateOpenBotDatabase(db);

    const after = unreadOf(db);
    for (const [member, { unread }] of before) {
      const kept = after.get(member)?.unread ?? [];
      expect(kept, member).toEqual(expect.arrayContaining(unread));
      if (unread.length === 0) expect(kept, member).toEqual([]);
    }
    expect(before.get("member-report")?.unread).toEqual([]);
    expect(before.get("member-join-2-answer")?.unread).toContain("ann-answer");
    expect(after.get("member-join-2-answer")?.marker).toBe("first-note");
    expect(after.get("baseline")?.marker).toBe("first-note");
    expect(after.get("member-null")?.marker).toBeNull();
    expect(after.get("member-missing")?.marker).toBe("missing");
    expect(db.prepare("SELECT member_id, updated_at FROM projection_thread_reads ORDER BY member_id").all()).toEqual(
      updatedAt,
    );
    expect(db.prepare("SELECT name FROM sqlite_temp_master").all()).toEqual([]);
    expect(healthProblems(db)).toEqual([]);
  });

  it("rolls back the keys and the marker after a late failure, then retries", () => {
    const db = databaseAt(MIGRATION_VERSION - 1);
    seed(db);
    seedMarkers(db);
    const markers = unreadOf(db);
    const before = messageRows(db);
    const released = keys(db);
    db.exec(`CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON schema_migrations WHEN new.version = ${MIGRATION_VERSION}
      BEGIN SELECT RAISE(ABORT, 'late failure'); END;`);
    expect(() => migrateOpenBotDatabase(db)).toThrow(`migration to version ${MIGRATION_VERSION} failed`);
    expect(keys(db)).toEqual(released);
    expect(unreadOf(db)).toEqual(markers);
    expect(messageRows(db)).toEqual(before);
    expect(latestAppliedVersion(db)).toBe(MIGRATION_VERSION - 1);
    db.exec("DROP TRIGGER fail_marker");
    migrateOpenBotDatabase(db);
    expectJoinedOrder(db, before);
  });

  it("changes nothing at the next start", () => {
    const db = databaseAt(MIGRATION_VERSION - 1);
    seed(db);
    migrateOpenBotDatabase(db);
    const migrated = keys(db);
    const changes = db.prepare("SELECT total_changes() AS changes").get();
    migrateOpenBotDatabase(db);
    expect(db.prepare("SELECT total_changes() AS changes").get()).toEqual(changes);
    expect(keys(db)).toEqual(migrated);
  });

  it("rejects newer and incomplete migration histories before it changes a key", () => {
    const db = databaseAt(MIGRATION_VERSION - 1);
    seed(db);
    const released = keys(db);
    db.prepare("INSERT INTO schema_migrations VALUES (?, 'now')").run(LATEST_SCHEMA_VERSION + 1);
    expect(() => migrateOpenBotDatabase(db)).toThrow("newer than this application supports");
    db.prepare("DELETE FROM schema_migrations WHERE version = ?").run(LATEST_SCHEMA_VERSION + 1);
    db.exec("DELETE FROM schema_migrations WHERE version = 86");
    expect(() => migrateOpenBotDatabase(db)).toThrow("missing version 86");
    expect(keys(db)).toEqual(released);
  });
});
