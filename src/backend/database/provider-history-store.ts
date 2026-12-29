import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { migration as compactionMigration } from "../migrations/0064-provider-history-compaction";
import { decodeThreadItem, type ThreadItem } from "../protocol";
import type { ProviderHistoryFragment } from "../provider-history";
import type { DatabaseCore } from "./database-core";
import {
  databaseRow,
  databaseRows,
  optionalNumberColumn,
  optionalStringColumn,
  requiredNumberColumn,
  requiredStringColumn,
} from "./database-rows";
import type { ProviderSession } from "./provider-sessions";
import { withTransaction } from "./sqlite-transaction";
import { cachedStatement } from "./statement-cache";

export interface ProviderHistorySessionInput {
  sessionId: string;
  threadId: string;
  provider: string;
  externalSessionId: string;
}

export interface ProviderHistoryImportState extends ProviderHistorySessionInput {
  state: "pending" | "active" | "complete" | "failed";
  createdAt: string;
  updatedAt: string;
}

export interface ProviderHistoryStageResult extends ProviderHistoryImportState {
  turnImported: boolean;
  rewroteItems: boolean;
  compactedItems: boolean;
}

export interface ProviderHistoryCompactionBatch {
  lastRowId: number | null;
  rows: number;
  bytes: number;
}

export interface RetiredProviderHistory {
  sessionId: string;
  threadId: string;
  replaced: boolean;
}

export interface ProviderHistoryItemCursor {
  itemIndex: number;
  itemKey: string;
}

interface ProviderHistoryStagedTurn {
  turnId: string;
  status: string | null;
  startedAt: number | null;
  complete: boolean;
  imported: boolean;
}

export interface ProviderHistoryTurnCursor {
  startedAt: number | null;
  turnId: string;
}

export interface ProviderHistoryStagedTurnPage {
  turns: ProviderHistoryStagedTurn[];
  nextCursor: ProviderHistoryTurnCursor | null;
}

export interface ProviderHistoryStagedItem {
  itemIndex: number;
  item: ThreadItem;
  imported: boolean;
}

const COMPACTED_PROVIDERS: readonly string[] = ["codex", "claude"];
const COMPACTED_PROVIDERS_SQL = `(${COMPACTED_PROVIDERS.map((provider) => `'${provider}'`).join(", ")})`;
const COMPACTED_PREFIX = '"sha256:';
const SHA256_HEX_LENGTH = 64;
const COMPACTED_BYTES = COMPACTED_PREFIX.length + SHA256_HEX_LENGTH + '"'.length;
const compactedSql = (column: string) =>
  `(octet_length(${column}) = ${COMPACTED_BYTES} AND substr(${column}, 1, ${COMPACTED_PREFIX.length}) = '${COMPACTED_PREFIX}')`;
const RETIRED_HISTORY_SQL = `FROM provider_history_imports i
  JOIN projection_provider_sessions session ON session.id = i.session_id
  WHERE i.provider NOT IN ${COMPACTED_PROVIDERS_SQL} AND i.state = 'complete'
    AND session.state = 'inactive' AND i.updated_at >= session.updated_at`;
const REPLACED_SESSION_SQL = `EXISTS (
  SELECT 1 FROM projection_provider_sessions newer
  WHERE newer.thread_id = session.thread_id
    AND (newer.created_at, newer.last_event_sequence) > (session.created_at, session.last_event_sequence)
)`;
const COMPACTION_SCHEMA_VERSION = compactionMigration.version;
const COMPACTION_BATCH_ROWS = 256;
const COMPACTION_BATCH_BYTES = 4 * 1024 * 1024;
const COMPACTION_SCAN_ROWS = 64;
const COMPACTION_PHASE_MS = 15;

export function compactedItemJson(itemJson: string): string {
  return JSON.stringify(`sha256:${createHash("sha256").update(itemJson).digest("hex")}`);
}

function isCompactedItemJson(itemJson: string): boolean {
  return itemJson.startsWith(COMPACTED_PREFIX);
}

export interface ProviderHistoryStoreOptions {
  core: DatabaseCore;
}

export class ProviderHistoryStore {
  readonly #core: DatabaseCore;

  constructor(options: ProviderHistoryStoreOptions) {
    this.#core = options.core;
  }

  ensureImport(input: ProviderHistorySessionInput): ProviderHistoryImportState {
    const now = new Date().toISOString();
    return this.#transaction((db) => {
      db.prepare(
        `INSERT INTO provider_history_imports
           (session_id, thread_id, provider, external_session_id, cursor_json, state, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, 'pending', ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           thread_id = excluded.thread_id,
           provider = excluded.provider,
           external_session_id = excluded.external_session_id,
           updated_at = excluded.updated_at
         WHERE provider_history_imports.thread_id IS NOT excluded.thread_id
            OR provider_history_imports.provider IS NOT excluded.provider
            OR provider_history_imports.external_session_id IS NOT excluded.external_session_id`,
      ).run(input.sessionId, input.threadId, input.provider, input.externalSessionId, now, now);
      return this.#requireImport(db, input.sessionId);
    });
  }

  stageProviderHistoryFragment(input: {
    sessionId: string;
    fragment: ProviderHistoryFragment;
  }): ProviderHistoryStageResult {
    const now = new Date().toISOString();
    return this.#transaction((db) => {
      const existing = this.#readImport(db, input.sessionId);
      if (!existing) throw new Error(`Unknown provider history session: ${input.sessionId}`);
      const existingTurn = databaseRow(
        cachedStatement(
          db,
          `SELECT complete, imported, turn_status FROM provider_history_turns
             WHERE session_id = ? AND turn_id = ?`,
        ).get(input.sessionId, input.fragment.turnId),
      );
      const maxItemRow = databaseRow(
        cachedStatement(
          db,
          `SELECT MAX(item_index) AS max_item_index FROM provider_history_staging
             WHERE session_id = ? AND turn_id = ?`,
        ).get(input.sessionId, input.fragment.turnId),
      );
      const maxItemIndex = maxItemRow ? optionalNumberColumn(maxItemRow, "max_item_index") : null;
      const itemOffset = input.fragment.itemOffset ?? (maxItemIndex === null ? 0 : maxItemIndex + 1);
      const turnWasImported = existingTurn !== null && requiredNumberColumn(existingTurn, "imported") === 1;
      const compactedBefore =
        existingTurn !== null &&
        COMPACTED_PROVIDERS.includes(existing.provider) &&
        this.#hasCompactedItems(db, input.sessionId, input.fragment.turnId);
      let changed =
        !existingTurn ||
        requiredNumberColumn(existingTurn, "complete") !==
          (input.fragment.complete || requiredNumberColumn(existingTurn, "complete") === 1 ? 1 : 0) ||
        optionalStringColumn(existingTurn, "turn_status") !==
          (input.fragment.status ?? optionalStringColumn(existingTurn, "turn_status"));
      cachedStatement(
        db,
        `INSERT INTO provider_history_turns
           (session_id, turn_id, turn_status, turn_started_at, complete, imported, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT(session_id, turn_id) DO UPDATE SET
           turn_status = COALESCE(excluded.turn_status, provider_history_turns.turn_status),
           turn_started_at = COALESCE(excluded.turn_started_at, provider_history_turns.turn_started_at),
           complete = MAX(provider_history_turns.complete, excluded.complete),
           updated_at = excluded.updated_at
         WHERE provider_history_turns.turn_status IS NOT COALESCE(excluded.turn_status, provider_history_turns.turn_status)
            OR provider_history_turns.turn_started_at
                 IS NOT COALESCE(excluded.turn_started_at, provider_history_turns.turn_started_at)
            OR provider_history_turns.complete < excluded.complete`,
      ).run(
        input.sessionId,
        input.fragment.turnId,
        input.fragment.status ?? null,
        input.fragment.startedAt ?? null,
        input.fragment.complete ? 1 : 0,
        now,
      );
      const writeItem = cachedStatement(
        db,
        `INSERT INTO provider_history_staging
           (session_id, turn_id, item_key, item_index, item_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, turn_id, item_key) DO UPDATE SET
           item_index = excluded.item_index,
           imported = CASE WHEN provider_history_staging.item_json = excluded.item_json
                           THEN provider_history_staging.imported ELSE 0 END,
           item_json = excluded.item_json,
           updated_at = excluded.updated_at`,
      );
      const readItem = cachedStatement(
        db,
        `SELECT item_index, item_json FROM provider_history_staging
         WHERE session_id = ? AND turn_id = ? AND item_key = ?`,
      );
      let expand = compactedBefore && (changed || !turnWasImported);
      const unchangedCompacted: Array<() => void> = [];
      for (const [itemIndex, item] of input.fragment.items.entries()) {
        const provisionalIndex = itemOffset + itemIndex;
        const provisionalKey = item.id ?? `${item.type}:${provisionalIndex}`;
        const previousRow = databaseRow(readItem.get(input.sessionId, input.fragment.turnId, provisionalKey));
        const previous = previousRow
          ? {
              itemIndex: requiredNumberColumn(previousRow, "item_index"),
              itemJson: requiredStringColumn(previousRow, "item_json"),
            }
          : null;
        const previousCompacted = previous !== null && isCompactedItemJson(previous.itemJson);
        const absoluteIndex =
          previous && item.id && input.fragment.itemOffset === undefined ? previous.itemIndex : provisionalIndex;
        const itemKey = item.id ?? `${item.type}:${absoluteIndex}`;
        const storedItem =
          previous && !previousCompacted && item.id && input.fragment.itemOffset === undefined
            ? mergeHistoryItem(previous.itemJson, item, input.fragment.replayTextOffset)
            : item;
        const itemJson = JSON.stringify(storedItem);
        const write = () =>
          writeItem.run(input.sessionId, input.fragment.turnId, itemKey, absoluteIndex, itemJson, now);
        const unchanged =
          previous !== null &&
          previous.itemIndex === absoluteIndex &&
          previous.itemJson === (previousCompacted ? compactedItemJson(itemJson) : itemJson);
        if (unchanged && !(previousCompacted && expand)) {
          if (previousCompacted) unchangedCompacted.push(write);
          continue;
        }
        changed = true;
        if (compactedBefore && !expand) {
          expand = true;
          for (const writeEarlier of unchangedCompacted.splice(0)) writeEarlier();
        }
        write();
      }
      if (changed) {
        cachedStatement(
          db,
          "UPDATE provider_history_turns SET imported = 0, updated_at = ? WHERE session_id = ? AND turn_id = ?",
        ).run(now, input.sessionId, input.fragment.turnId);
      }
      if (changed || existing.state !== "complete") {
        cachedStatement(
          db,
          `UPDATE provider_history_imports
           SET state = ?, updated_at = ?
           WHERE session_id = ?`,
        ).run(changed || existing.state !== "complete" ? "active" : "complete", now, input.sessionId);
      }
      return {
        ...this.#requireImport(db, input.sessionId),
        turnImported: !changed && turnWasImported,
        rewroteItems: compactedBefore && expand,
        compactedItems: compactedBefore && this.#hasCompactedItems(db, input.sessionId, input.fragment.turnId),
      };
    });
  }

  markImportState(sessionId: string, state: ProviderHistoryImportState["state"]): void {
    const now = new Date().toISOString();
    this.#transaction((db) => {
      this.#requireImport(db, sessionId);
      db.prepare(
        `UPDATE provider_history_imports
         SET state = ?, updated_at = ? WHERE session_id = ?`,
      ).run(state, now, sessionId);
    });
  }

  closeDeletedSessions(sessions: readonly ProviderSession[]): void {
    this.#transaction((db) => {
      for (const { id, threadId, provider, externalSessionId } of sessions) {
        this.ensureImport({ sessionId: id, threadId, provider, externalSessionId });
        db.prepare("DELETE FROM provider_history_staging WHERE session_id = ?").run(id);
        db.prepare("DELETE FROM provider_history_turns WHERE session_id = ?").run(id);
        this.markImportState(id, "complete");
      }
    });
  }

  readImport(sessionId: string): ProviderHistoryImportState | null {
    return this.#readImport(this.#core.connection, sessionId);
  }

  readStagedTurnPage(
    sessionId: string,
    input: { after?: ProviderHistoryTurnCursor; limit?: number } = {},
  ): ProviderHistoryStagedTurnPage {
    const after = input.after;
    const predicates = ["session_id = ?"];
    const parameters: Array<string | number> = [sessionId];
    if (after) {
      if (after.startedAt === null) {
        predicates.push("turn_started_at IS NULL AND turn_id < ?");
        parameters.push(after.turnId);
      } else {
        predicates.push("(turn_started_at IS NULL OR turn_started_at < ? OR (turn_started_at = ? AND turn_id < ?))");
        parameters.push(after.startedAt, after.startedAt, after.turnId);
      }
    }
    const limit = boundedLimit(input.limit ?? 50);
    const rows = databaseRows(
      this.#core.connection
        .prepare(
          `SELECT turn_id, turn_status, turn_started_at, complete, imported
           FROM provider_history_turns
           WHERE ${predicates.join(" AND ")}
           ORDER BY CASE WHEN turn_started_at IS NULL THEN 1 ELSE 0 END,
                    turn_started_at DESC,
                    turn_id DESC
           LIMIT ?`,
        )
        .all(...parameters, limit),
    );
    const turns = rows.map((row) => ({
      turnId: requiredStringColumn(row, "turn_id"),
      status: optionalStringColumn(row, "turn_status"),
      startedAt: optionalNumberColumn(row, "turn_started_at"),
      complete: requiredNumberColumn(row, "complete") === 1,
      imported: requiredNumberColumn(row, "imported") === 1,
    }));
    const last = turns.at(-1);
    return {
      turns,
      nextCursor: turns.length === limit && last ? { startedAt: last.startedAt, turnId: last.turnId } : null,
    };
  }

  readStagedItems(input: {
    sessionId: string;
    turnId: string;
    afterIndex?: number;
    limit?: number;
  }): ProviderHistoryStagedItem[] {
    const parameters = [input.sessionId, input.turnId, input.afterIndex ?? -1, boundedLimit(input.limit ?? 50)];
    const rows = databaseRows(
      this.#core.connection
        .prepare(
          `SELECT item_index, item_json, imported
           FROM provider_history_staging WHERE session_id = ? AND turn_id = ? AND item_index > ?
           ORDER BY turn_id, item_index, item_key LIMIT ?`,
        )
        .all(...parameters),
    );
    return rows.map((row) => {
      const itemJson = requiredStringColumn(row, "item_json");
      if (isCompactedItemJson(itemJson)) throw new Error("A compacted provider history item has no content.");
      return {
        itemIndex: requiredNumberColumn(row, "item_index"),
        item: decodeStoredThreadItem(JSON.parse(itemJson)),
        imported: requiredNumberColumn(row, "imported") === 1,
      };
    });
  }

  markItemsImportedThrough(sessionId: string, turnId: string, throughItemIndex: number): void {
    if (!Number.isSafeInteger(throughItemIndex) || throughItemIndex < 0) {
      throw new Error("Invalid provider history item progress.");
    }
    this.#transaction((db) => {
      db.prepare(
        `UPDATE provider_history_staging
         SET imported = 1
         WHERE session_id = ? AND turn_id = ? AND item_index <= ?`,
      ).run(sessionId, turnId, throughItemIndex);
    });
  }

  markTurnImported(sessionId: string, turnId: string): void {
    this.#transaction((db) => {
      db.prepare(
        "UPDATE provider_history_turns SET imported = 1, updated_at = ? WHERE session_id = ? AND turn_id = ?",
      ).run(new Date().toISOString(), sessionId, turnId);
      db.prepare("UPDATE provider_history_staging SET imported = 1 WHERE session_id = ? AND turn_id = ?").run(
        sessionId,
        turnId,
      );
    });
  }

  compactImportedTurn(
    sessionId: string,
    turnId: string,
    after?: ProviderHistoryItemCursor,
  ): ProviderHistoryItemCursor | null {
    const db = this.#core.connection;
    if (!hasCompactionSchema(db)) return null;
    const rows = this.#readCompactableTurn(sessionId, turnId, after);
    if (rows.length === 0) return null;
    const saved = this.#transaction(() => compactRows(db, rows, performance.now() + COMPACTION_PHASE_MS));
    const lastSaved = rows[saved.rows - 1];
    return lastSaved
      ? {
          itemIndex: requiredNumberColumn(lastSaved, "item_index"),
          itemKey: requiredStringColumn(lastSaved, "item_key"),
        }
      : null;
  }

  #readCompactableTurn(sessionId: string, turnId: string, after?: ProviderHistoryItemCursor): DynamicRecord[] {
    const select = this.#core.statement(
      `SELECT s.rowid AS row_id, s.item_index, s.item_key, s.item_json
       FROM provider_history_staging s INDEXED BY provider_history_staging_turn
       WHERE s.session_id = ? AND s.turn_id = ? AND (s.item_index, s.item_key) > (?, ?)
         AND s.imported = 1 AND NOT ${compactedSql("s.item_json")}
         AND EXISTS (
           SELECT 1 FROM provider_history_turns t
           JOIN provider_history_imports i ON i.session_id = t.session_id
           WHERE t.session_id = s.session_id AND t.turn_id = s.turn_id
             AND t.complete = 1 AND t.imported = 1 AND i.provider IN ${COMPACTED_PROVIDERS_SQL}
         )
       ORDER BY s.item_index, s.item_key`,
    );
    const deadline = performance.now() + COMPACTION_PHASE_MS;
    const rows: DynamicRecord[] = [];
    let bytes = 0;
    for (const value of select.iterate(sessionId, turnId, after?.itemIndex ?? -1, after?.itemKey ?? "")) {
      const row = databaseRow(value);
      if (!row) continue;
      rows.push(row);
      bytes += Buffer.byteLength(requiredStringColumn(row, "item_json"));
      if (compactionBatchFull(rows.length, bytes, deadline)) break;
    }
    return rows;
  }

  compactImportedItems(afterRowId: number): ProviderHistoryCompactionBatch {
    const db = this.#core.connection;
    const ended = { lastRowId: null, rows: 0, bytes: 0 };
    if (!hasCompactionSchema(db)) return ended;
    const maxRow = databaseRow(
      this.#core.statement("SELECT MAX(rowid) AS max_row_id FROM provider_history_staging").get(),
    );
    const maxRowId = maxRow ? optionalNumberColumn(maxRow, "max_row_id") : null;
    if (maxRowId === null || maxRowId <= afterRowId) return ended;
    const { rows, lastRowId } = this.#readCompactable(afterRowId, maxRowId);
    if (rows.length === 0) return { lastRowId, rows: 0, bytes: 0 };
    const saved = this.#transaction(() => compactRows(db, rows, performance.now() + COMPACTION_PHASE_MS));
    const lastSaved = rows[saved.rows - 1];
    return {
      lastRowId: saved.rows < rows.length && lastSaved ? requiredNumberColumn(lastSaved, "row_id") : lastRowId,
      rows: saved.rows,
      bytes: saved.bytes,
    };
  }

  #readCompactable(afterRowId: number, maxRowId: number): { rows: DynamicRecord[]; lastRowId: number } {
    const select = this.#core.statement(
      `SELECT s.rowid AS row_id, s.item_json FROM provider_history_staging s
       CROSS JOIN provider_history_turns t ON t.session_id = s.session_id AND t.turn_id = s.turn_id
       CROSS JOIN provider_history_imports i ON i.session_id = s.session_id
       WHERE s.rowid > ? AND s.rowid <= ? AND s.imported = 1 AND NOT ${compactedSql("s.item_json")}
         AND t.complete = 1 AND t.imported = 1 AND i.provider IN ${COMPACTED_PROVIDERS_SQL}
       ORDER BY s.rowid`,
    );
    const deadline = performance.now() + COMPACTION_PHASE_MS;
    const rows: DynamicRecord[] = [];
    let lastRowId = afterRowId;
    let bytes = 0;
    while (lastRowId < maxRowId) {
      const scanEnd = Math.min(lastRowId + COMPACTION_SCAN_ROWS, maxRowId);
      for (const value of select.iterate(lastRowId, scanEnd)) {
        const row = databaseRow(value);
        if (!row) continue;
        rows.push(row);
        bytes += Buffer.byteLength(requiredStringColumn(row, "item_json"));
        if (compactionBatchFull(rows.length, bytes, deadline))
          return { rows, lastRowId: requiredNumberColumn(row, "row_id") };
      }
      lastRowId = scanEnd;
      if (performance.now() >= deadline) break;
    }
    return { rows, lastRowId };
  }

  retiredHistory(): RetiredProviderHistory[] {
    return databaseRows(
      this.#core.connection
        .prepare(
          `SELECT session.id AS session_id, session.thread_id, ${REPLACED_SESSION_SQL} AS replaced
           ${RETIRED_HISTORY_SQL}
             AND EXISTS (SELECT 1 FROM provider_history_staging s WHERE s.session_id = i.session_id)`,
        )
        .all(),
    ).map((row) => ({
      sessionId: requiredStringColumn(row, "session_id"),
      threadId: requiredStringColumn(row, "thread_id"),
      replaced: requiredNumberColumn(row, "replaced") === 1,
    }));
  }

  deleteRetiredItems(sessionId: string, workStepsSaved: boolean): { rows: number; bytes: number } {
    return this.#transaction((db) => {
      const deleted = { rows: 0, bytes: 0 };
      const unread = cachedStatement(
        db,
        `SELECT 1 AS found ${RETIRED_HISTORY_SQL} AND session.id = ? AND (? = 1 OR ${REPLACED_SESSION_SQL})`,
      ).get(sessionId, workStepsSaved ? 1 : 0);
      if (!unread) return deleted;
      const rows = databaseRows(
        cachedStatement(
          db,
          `SELECT rowid AS row_id, octet_length(item_json) AS bytes
           FROM provider_history_staging WHERE session_id = ? LIMIT ?`,
        ).all(sessionId, COMPACTION_BATCH_ROWS),
      );
      const remove = cachedStatement(db, "DELETE FROM provider_history_staging WHERE rowid = ?");
      const deadline = performance.now() + COMPACTION_PHASE_MS;
      for (const row of rows) {
        remove.run(requiredNumberColumn(row, "row_id"));
        deleted.rows += 1;
        deleted.bytes += requiredNumberColumn(row, "bytes");
        if (compactionBatchFull(deleted.rows, deleted.bytes, deadline)) break;
      }
      return deleted;
    });
  }

  dropCompactedItems(sessionId: string, turnId: string): void {
    this.#transaction((db) => {
      db.prepare(
        `DELETE FROM provider_history_staging WHERE session_id = ? AND turn_id = ? AND ${compactedSql("item_json")}`,
      ).run(sessionId, turnId);
    });
  }

  #hasCompactedItems(db: DatabaseSync, sessionId: string, turnId: string): boolean {
    return (
      databaseRow(
        cachedStatement(
          db,
          `SELECT 1 AS found FROM provider_history_staging
             WHERE session_id = ? AND turn_id = ? AND ${compactedSql("item_json")} LIMIT 1`,
        ).get(sessionId, turnId),
      ) !== null
    );
  }

  #readImport(db: DatabaseSync, sessionId: string): ProviderHistoryImportState | null {
    const row = databaseRow(
      cachedStatement(
        db,
        `SELECT session_id, thread_id, provider, external_session_id, state, created_at, updated_at
           FROM provider_history_imports WHERE session_id = ?`,
      ).get(sessionId),
    );
    if (!row) return null;
    const state = requiredStringColumn(row, "state");
    if (state !== "pending" && state !== "active" && state !== "complete" && state !== "failed") {
      throw new Error(`Invalid provider history import state: ${state}`);
    }
    return {
      sessionId: requiredStringColumn(row, "session_id"),
      threadId: requiredStringColumn(row, "thread_id"),
      provider: requiredStringColumn(row, "provider"),
      externalSessionId: requiredStringColumn(row, "external_session_id"),
      state,
      createdAt: requiredStringColumn(row, "created_at"),
      updatedAt: requiredStringColumn(row, "updated_at"),
    };
  }

  #requireImport(db: DatabaseSync, sessionId: string): ProviderHistoryImportState {
    const state = this.#readImport(db, sessionId);
    if (!state) throw new Error(`Unknown provider history session: ${sessionId}`);
    return state;
  }

  #transaction<T>(operation: (db: DatabaseSync) => T): T {
    const db = this.#core.connection;
    return withTransaction(db, () => operation(db));
  }
}

export function deleteThreadProviderHistory(db: DatabaseSync, threadId: string): void {
  const sessions = "SELECT session_id FROM provider_history_imports WHERE thread_id = ?";
  db.prepare(`DELETE FROM provider_history_staging WHERE session_id IN (${sessions})`).run(threadId);
  db.prepare(`DELETE FROM provider_history_turns WHERE session_id IN (${sessions})`).run(threadId);
}

function hasCompactionSchema(db: DatabaseSync): boolean {
  return (
    databaseRow(
      cachedStatement(db, "SELECT 1 AS found FROM schema_migrations WHERE version = ?").get(COMPACTION_SCHEMA_VERSION),
    ) !== null
  );
}

function compactionBatchFull(rows: number, bytes: number, deadline: number): boolean {
  return rows >= COMPACTION_BATCH_ROWS || bytes >= COMPACTION_BATCH_BYTES || performance.now() >= deadline;
}

function compactRows(
  db: DatabaseSync,
  rows: readonly DynamicRecord[],
  deadline: number,
): { rows: number; bytes: number } {
  const select = cachedStatement(
    db,
    `SELECT session_id, turn_id, item_key, item_index, imported, updated_at
     FROM provider_history_staging WHERE rowid = ?`,
  );
  const remove = cachedStatement(db, "DELETE FROM provider_history_staging WHERE rowid = ?");
  const insert = cachedStatement(
    db,
    `INSERT INTO provider_history_staging
       (rowid, session_id, turn_id, item_key, item_index, item_json, imported, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let bytes = 0;
  let handled = 0;
  for (const row of rows) {
    if (handled > 0 && performance.now() >= deadline) break;
    handled += 1;
    const rowId = requiredNumberColumn(row, "row_id");
    const itemJson = requiredStringColumn(row, "item_json");
    const kept = databaseRow(select.get(rowId));
    if (!kept) continue;
    remove.run(rowId);
    insert.run(
      rowId,
      requiredStringColumn(kept, "session_id"),
      requiredStringColumn(kept, "turn_id"),
      requiredStringColumn(kept, "item_key"),
      requiredNumberColumn(kept, "item_index"),
      compactedItemJson(itemJson),
      requiredNumberColumn(kept, "imported"),
      requiredStringColumn(kept, "updated_at"),
    );
    bytes += Buffer.byteLength(itemJson);
  }
  return { rows: handled, bytes };
}

function boundedLimit(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(1, Math.min(500, Math.floor(value)));
}

function mergeHistoryItem(previousJson: string, next: ThreadItem, replayTextOffset?: number): ThreadItem {
  let previous: ThreadItem;
  try {
    previous = decodeStoredThreadItem(JSON.parse(previousJson));
  } catch {
    return next;
  }
  if (typeof previous.text !== "string" || typeof next.text !== "string") return { ...previous, ...next };
  if (replayTextOffset !== undefined) {
    const gap = previous.devinReplayGap;
    const saved = previous.text;
    let replay = saved;
    let prefixLength = saved.length;
    if (
      Array.isArray(gap) &&
      Number.isSafeInteger(gap[0]) &&
      Number.isSafeInteger(gap[1]) &&
      gap[0] >= 0 &&
      gap[0] < gap[1] &&
      gap[1] <= saved.length
    ) {
      prefixLength = gap[0];
      replay = saved.slice(0, prefixLength) + saved.slice(gap[1]);
    }
    if (replay.startsWith(next.text, replayTextOffset)) return { ...previous, ...next, text: saved };
    const tail = replay.slice(replayTextOffset);
    if (next.text.startsWith(tail)) return { ...previous, ...next, text: saved + next.text.slice(tail.length) };
    let matched = 0;
    while (matched < next.text.length && tail[matched] === next.text[matched]) matched++;
    const divergence = replayTextOffset + matched;
    const prefix = Math.min(divergence, prefixLength);
    return {
      ...previous,
      ...next,
      devinReplayGap: [prefix, saved.length],
      text: saved + replay.slice(prefix, divergence) + next.text.slice(matched),
    };
  }
  const text = next.text.startsWith(previous.text)
    ? next.text
    : previous.text.startsWith(next.text) || previous.text.endsWith(next.text)
      ? previous.text
      : `${previous.text}${next.text}`;
  return { ...previous, ...next, text };
}

function decodeStoredThreadItem(value: unknown): ThreadItem {
  const decoded = decodeThreadItem(value);
  const result: ThreadItem = { type: decoded.type };
  if (isDynamicRecord(value)) {
    for (const [key, field] of Object.entries(value)) result[key] = field;
  }
  Object.assign(result, decoded);
  return result;
}
