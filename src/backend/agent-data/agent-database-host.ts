import {
  accessSync,
  chmodSync,
  closeSync,
  existsSync,
  constants as fileAccess,
  fstatSync,
  openSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { freemem } from "node:os";
import { basename, dirname } from "node:path";
import { createInterface } from "node:readline";
import { constants, DatabaseSync, type StatementSync } from "node:sqlite";
import { Context, Effect, Layer, ManagedRuntime, Result, Schema } from "effect";
import type {
  AgentDatabaseBatch,
  AgentDatabaseFailure,
  AgentDatabaseHostMessage,
  AgentDatabaseHostReady,
  AgentDatabaseLimits,
  AgentDatabaseListTables,
  AgentDatabaseMode,
  AgentDatabasePageResult,
  AgentDatabaseParameter,
  AgentDatabaseReadPage,
  AgentDatabaseRequest,
  AgentDatabaseResponse,
  AgentDatabaseRows,
  AgentDatabaseStatement,
  AgentDatabaseTableCounts,
  AgentDatabaseTableEntry,
  AgentDatabaseValue,
} from "./agent-database-protocol";
import { withHostTransaction } from "./agent-database-transaction.ts";

const METADATA_TABLE = "openbot_metadata";
const HIDDEN_TABLES = `name NOT LIKE 'sqlite~_%' ESCAPE '~' AND name <> '${METADATA_TABLE}'`;
const MAX_JSON_BYTES_PER_CHAR = 6;

const SCHEMA_VERSION = 1;

const MAX_OPEN_DATABASES = 8;

const MAX_PREPARED_STATEMENTS = 64;

const ALLOWED_VTABLE_MODULES = new Set(["fts5", "fts5vocab", "rtree", "rtreecheck"]);

const MODULE_PRAGMAS = new Set(["data_version", "page_size"]);

const READ_AHEAD_CHUNK_BYTES = 8 * 1024 * 1024;
const READ_AHEAD_MEMORY_SHARE = 0.8;
const READ_PROGRESS_INTERVAL_MS = 100;

const SQLITE_BUSY = 5;
const SQLITE_FULL = 13;
const SQLITE_READONLY_ROLLBACK = 776;
const SQLITE_READONLY = 8;
const SQLITE_IOERR = 10;
const SQLITE_CORRUPT = 11;

const LARGEST_PROBLEM_COUNT = 2_147_483_647;
const REBUILD_TIME_PER_QUICK_CHECK = 2;
const TIMED_LOOKUPS = 20_000;
const LOOKUP_MS_WITHOUT_ROWID = 0.01;
const INDEX_PROBLEM =
  /^(?:row \d+ missing from index|row \d+ values differ from index|wrong # of entries in index|non-unique entry in index) (.+)$/u;

const DENIED_FUNCTIONS = new Set(["load_extension", "readfile", "writefile", "edit", "fts3_tokenizer"]);

interface OpenDatabase {
  database: DatabaseSync;
  lastUsedAt: number;
  statements: Map<string, StatementSync>;
}

const open = new Map<string, OpenDatabase>();

let provisioning = false;

let protectedTables = new Set<string>();

let alteredTable: string | null = null;

function authorize(
  action: number,
  first: string | null,
  second: string | null,
  _database: string | null,
  triggerOrView: string | null,
): number {
  switch (action) {
    case constants.SQLITE_ATTACH:
    case constants.SQLITE_DETACH:
      return constants.SQLITE_DENY;
    case constants.SQLITE_PRAGMA:
      return isAddedColumnCheck(first, second) ||
        (second === null && first !== null && MODULE_PRAGMAS.has(first.toLowerCase()))
        ? constants.SQLITE_OK
        : constants.SQLITE_DENY;
    case constants.SQLITE_CREATE_VTABLE:
      return second !== null && ALLOWED_VTABLE_MODULES.has(second.toLowerCase())
        ? constants.SQLITE_OK
        : constants.SQLITE_DENY;
    case constants.SQLITE_FUNCTION:
      return second !== null && DENIED_FUNCTIONS.has(second.toLowerCase())
        ? constants.SQLITE_DENY
        : constants.SQLITE_OK;
    case constants.SQLITE_INSERT:
    case constants.SQLITE_UPDATE:
    case constants.SQLITE_DELETE:
      return first === METADATA_TABLE && !(provisioning && triggerOrView === null)
        ? constants.SQLITE_DENY
        : constants.SQLITE_OK;
    case constants.SQLITE_DROP_TABLE:
    case constants.SQLITE_DROP_VTABLE:
      return tableOwnedByAnother(first);
    case constants.SQLITE_ALTER_TABLE:
      alteredTable = second;
      return tableOwnedByAnother(second);
    case constants.SQLITE_CREATE_INDEX:
    case constants.SQLITE_DROP_INDEX:
    case constants.SQLITE_CREATE_TEMP_INDEX:
    case constants.SQLITE_DROP_TEMP_INDEX:
    case constants.SQLITE_CREATE_TRIGGER:
    case constants.SQLITE_DROP_TRIGGER:
    case constants.SQLITE_DROP_TEMP_TRIGGER:
      return tableOwnedByAnother(second);
    case constants.SQLITE_CREATE_TEMP_TRIGGER:
    case constants.SQLITE_CREATE_VIEW:
    case constants.SQLITE_CREATE_TEMP_VIEW:
      return constants.SQLITE_DENY;
    default:
      return constants.SQLITE_OK;
  }
}

function isAddedColumnCheck(pragma: string | null, table: string | null): boolean {
  return pragma === "quick_check" && table !== null && table === alteredTable;
}

function tableOwnedByAnother(table: string | null): number {
  if (provisioning) return constants.SQLITE_OK;
  if (table === null) return constants.SQLITE_OK;
  const name = table.toLowerCase();
  return name === METADATA_TABLE || protectedTables.has(name) ? constants.SQLITE_DENY : constants.SQLITE_OK;
}

function openDatabase(request: AgentDatabaseStatement): OpenDatabase {
  const key = `${request.mode}:${request.databasePath}`;
  const cached = open.get(key);
  if (cached) {
    cached.lastUsedAt = Date.now();
    return cached;
  }
  if (!request.provision && !existsSync(request.databasePath)) {
    throw new HostFailure(
      "missing",
      `${basename(request.databasePath)} does not exist yet. Write something to it first.`,
    );
  }

  const database = new DatabaseSync(request.databasePath, {
    readOnly: request.mode === "read",
    allowExtension: false,
    enableForeignKeyConstraints: true,
    enableDoubleQuotedStringLiterals: false,
    timeout: request.limits.busyTimeoutMs,
  });
  try {
    checkSchemaVersion(database, request.mode);
    database.exec("PRAGMA trusted_schema = OFF");
    database.exec(`PRAGMA max_page_count = ${request.limits.maxPageCount}`);
    if (typeof database.setAuthorizer !== "function") {
      throw new HostFailure("internal", "Shared data is unavailable in this build.");
    }
    database.setAuthorizer(authorize);
  } catch (error) {
    database.close();
    throw error;
  }

  evictOldest();
  const entry: OpenDatabase = { database, lastUsedAt: Date.now(), statements: new Map() };
  open.set(key, entry);
  return entry;
}

function statementCacheKey(request: AgentDatabaseStatement): string {
  if (request.mode === "read" && !request.provision) return request.sql;
  const protectedKey =
    request.protectedTables.length === 0
      ? ""
      : request.protectedTables
          .map((table) => table.toLowerCase())
          .sort()
          .join("\0");
  return `${request.provision ? "1" : "0"}\0${protectedKey}\0${request.sql}`;
}

function prepareStatement(
  entry: OpenDatabase,
  request: AgentDatabaseStatement,
): { key: string; statement: StatementSync } {
  const key = statementCacheKey(request);
  const cached = entry.statements.get(key);
  if (cached) {
    entry.statements.delete(key);
    entry.statements.set(key, cached);
    return { key, statement: cached };
  }
  const statement = entry.database.prepare(request.sql);
  if (alteredTable === null) {
    if (entry.statements.size >= MAX_PREPARED_STATEMENTS) {
      const oldest = entry.statements.keys().next().value;
      if (oldest !== undefined) entry.statements.delete(oldest);
    }
    entry.statements.set(key, statement);
  }
  return { key, statement };
}

function checkSchemaVersion(database: DatabaseSync, mode: AgentDatabaseMode): void {
  const row = database.prepare("PRAGMA user_version").get();
  const version = row === undefined ? 0 : Number(row.user_version);
  if (version > SCHEMA_VERSION) {
    throw new HostFailure(
      "newer-schema",
      `A newer version of OpenBot made the shared tables file (schema ${version}; this version reads ${SCHEMA_VERSION}). Nothing was read or changed. Install the newer version of OpenBot to use the shared tables.`,
    );
  }
  if (mode === "write" && version < SCHEMA_VERSION) database.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
}

function evictOldest(): void {
  while (open.size >= MAX_OPEN_DATABASES) {
    let oldestKey: string | null = null;
    let oldestAt = Number.POSITIVE_INFINITY;
    for (const [key, entry] of open) {
      if (entry.lastUsedAt < oldestAt) {
        oldestAt = entry.lastUsedAt;
        oldestKey = key;
      }
    }
    if (oldestKey === null) return;
    closeKey(oldestKey);
  }
}

function closeKey(key: string): void {
  const entry = open.get(key);
  if (!entry) return;
  open.delete(key);
  try {
    entry.database.close();
  } catch {}
}

function closePath(databasePath: string): void {
  for (const mode of ["read", "write"] satisfies AgentDatabaseMode[]) closeKey(`${mode}:${databasePath}`);
}

class HostFailure extends Schema.TaggedError<HostFailure>()("AgentDatabaseHostFailure", {
  kind: Schema.Literals(["sqlite", "not-authorized", "size-limit", "busy", "missing", "newer-schema", "internal"]),
  message: Schema.String,
  sqliteCode: Schema.optional(Schema.Number),
}) {
  constructor(kind: AgentDatabaseFailure["kind"], message: string, sqliteCode?: number) {
    super({ kind, message, ...(sqliteCode === undefined ? {} : { sqliteCode }) });
  }

  get failure(): AgentDatabaseFailure {
    return {
      kind: this.kind,
      message: this.message,
      ...(this.sqliteCode === undefined ? {} : { sqliteCode: this.sqliteCode }),
    };
  }
}

function cellValue(value: unknown, maxCellChars: number): AgentDatabaseValue {
  if (value === null || value === undefined) return null;
  if (value instanceof Uint8Array) return { blobBytes: value.byteLength };
  if (typeof value === "bigint") {
    return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  }
  if (typeof value === "number") return value;
  const text = String(value);
  return text.length > maxCellChars ? `${text.slice(0, maxCellChars)}…` : text;
}

function jsonValueByteLength(value: AgentDatabaseValue): number {
  if (value === null) return 4;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return 4;
    if (Number.isInteger(value) && value >= -999_999_999_999_999 && value <= 999_999_999_999_999) {
      let n = value < 0 ? -value : value;
      let length = value < 0 ? 2 : 1;
      while (n >= 10) {
        n = Math.floor(n / 10);
        length += 1;
      }
      return length;
    }
    return String(value).length;
  }
  if (typeof value === "string") {
    const length = value.length;
    let bytes = 2;
    for (let index = 0; index < length; index += 1) {
      const code = value.charCodeAt(index);
      if (code >= 0x20 && code <= 0x7e) {
        bytes += code === 0x22 || code === 0x5c ? 2 : 1;
      } else if (code === 0x0a || code === 0x0d || code === 0x09 || code === 0x08 || code === 0x0c) {
        bytes += 2;
      } else if (code < 0x20) {
        bytes += 6;
      } else {
        return Buffer.byteLength(JSON.stringify(value));
      }
    }
    return bytes;
  }
  return 14 + jsonValueByteLength(value.blobBytes);
}

function readRows(
  statement: StatementSync,
  parameters: readonly AgentDatabaseParameter[],
  limits: AgentDatabaseLimits,
): AgentDatabaseRows {
  statement.setReturnArrays(true);
  statement.setReadBigInts(true);
  const iterator = statement.iterate(...parameters);
  try {
    let next = iterator.next();
    const columns = statement.columns().map((column, index) => column.name ?? column.column ?? `column${index + 1}`);
    const rows: AgentDatabaseValue[][] = [];
    const result = { columns, rows, truncated: false, changes: 0, lastInsertRowid: null };
    let bytes = Buffer.byteLength(JSON.stringify(result));
    if (bytes > limits.maxResultBytes) {
      throw new HostFailure(
        "size-limit",
        "The column names exceed the page size. Select fewer columns or use shorter aliases.",
      );
    }
    for (; !next.done; next = iterator.next()) {
      if (rows.length >= limits.maxRows) {
        result.truncated = true;
        break;
      }
      const raw = next.value;
      const cells: unknown[] = Array.isArray(raw) ? raw : Object.values(raw);
      const row: AgentDatabaseValue[] = [];
      let added = 2 + (rows.length === 0 ? 0 : 1);
      for (const cell of cells) {
        const value = cellValue(cell, limits.maxCellChars);
        added += jsonValueByteLength(value) + (row.length === 0 ? 0 : 1);
        if (bytes + added > limits.maxResultBytes) break;
        row.push(value);
      }
      if (bytes + added > limits.maxResultBytes) {
        if (rows.length === 0) {
          throw new HostFailure(
            "size-limit",
            "The first row exceeds the page size. Select fewer columns or read long text in parts with substr().",
          );
        }
        result.truncated = true;
        break;
      }
      bytes += added;
      rows.push(row);
    }
    return result;
  } finally {
    iterator.return?.();
  }
}

function runStatement(statement: StatementSync, parameters: readonly AgentDatabaseParameter[]): AgentDatabaseRows {
  const result = statement.run(...parameters);
  const rowid = result.lastInsertRowid;
  return {
    columns: [],
    rows: [],
    truncated: false,
    changes: Number(result.changes),
    lastInsertRowid: typeof rowid === "bigint" ? (Number.isSafeInteger(Number(rowid)) ? Number(rowid) : null) : rowid,
  };
}

function toFailure(error: unknown, request: AgentDatabaseStatement): AgentDatabaseFailure {
  const { databasePath } = request;
  if (error instanceof HostFailure) return redactFailure(error.failure, databasePath);
  const code = typeof error === "object" && error !== null && "errcode" in error ? Number(error.errcode) : undefined;
  const message = error instanceof Error ? error.message : String(error);

  if (code === SQLITE_FULL) {
    return {
      kind: "size-limit",
      message: "The shared database reached its 256 MB limit. Delete rows or tables that are no longer needed.",
      sqliteCode: code,
    };
  }
  if (request.mode === "write" && code !== undefined && (code & 0xff) === SQLITE_READONLY) {
    return {
      kind: "sqlite",
      message:
        "Nothing was saved, because OpenBot does not have permission to change the shared tables file or its Data folder. The user account that runs OpenBot needs permission to change that folder and the files in it.",
      sqliteCode: code,
    };
  }
  if (code === SQLITE_BUSY) {
    return {
      kind: "busy",
      message: "The shared database was busy with another statement. Try the call again.",
      sqliteCode: code,
    };
  }
  if (/not authorized/i.test(message)) {
    return {
      kind: "not-authorized",
      message:
        "SQLite refused part of this statement. ATTACH, DETACH, PRAGMA, VACUUM, extensions, new views, and TEMP triggers are not available, and a table another agent created cannot be dropped, altered, or have a trigger or index added or removed.",
      ...(code === undefined ? {} : { sqliteCode: code }),
    };
  }
  return redactFailure({ kind: "sqlite", message, ...(code === undefined ? {} : { sqliteCode: code }) }, databasePath);
}

function redactFailure(failure: AgentDatabaseFailure, databasePath: string): AgentDatabaseFailure {
  return { ...failure, message: failure.message.replaceAll(databasePath, basename(databasePath)) };
}

function memoryForFileCache(): number {
  const available = process.platform === "darwin" ? process.availableMemory() : freemem();
  return Math.min(available, process.constrainedMemory() || Number.POSITIVE_INFINITY);
}

function loadFileIntoSystemCache(path: string): void {
  try {
    const file = openSync(path, "r");
    try {
      const totalBytes = fstatSync(file).size;
      if (totalBytes > memoryForFileCache() * READ_AHEAD_MEMORY_SHARE) return;
      const chunk = Buffer.allocUnsafe(READ_AHEAD_CHUNK_BYTES);
      let readBytes = 0;
      let reportedAt = Number.NEGATIVE_INFINITY;
      for (;;) {
        const chunkBytes = readSync(file, chunk, 0, chunk.length, null);
        if (chunkBytes === 0) break;
        readBytes = Math.min(readBytes + chunkBytes, totalBytes);
        if (performance.now() - reportedAt < READ_PROGRESS_INTERVAL_MS) continue;
        reportedAt = performance.now();
        send({ kind: "read-progress", readBytes, totalBytes });
      }
      send({ kind: "read-progress", readBytes: totalBytes, totalBytes });
    } finally {
      closeSync(file);
    }
  } catch {}
}

function quickCheckProblems(database: DatabaseSync): AgentDatabaseValue[][] {
  return database
    .prepare("PRAGMA quick_check(20)")
    .all()
    .map((row) => [String(row.quick_check)]);
}

function damagedIndexes(database: DatabaseSync): AgentDatabaseValue[][] {
  const tables = new Map(
    database
      .prepare("SELECT name, tbl_name FROM sqlite_schema WHERE type = 'index'")
      .all()
      .map((row) => [String(row.name), String(row.tbl_name)]),
  );
  const damaged = new Map<string, string>();
  for (const row of database.prepare(`PRAGMA integrity_check(${LARGEST_PROBLEM_COUNT})`).iterate()) {
    const problem = String(row.integrity_check);
    if (problem === "ok") break;
    const index = INDEX_PROBLEM.exec(problem)?.[1];
    const table = index === undefined ? undefined : tables.get(index);
    if (index === undefined || table === undefined) throw new Error("The database has damage outside its indexes.");
    damaged.set(index, table);
  }
  const checked = new Set<string>();
  const rebuildMs = new Map(
    [...new Set(damaged.values())].map((table) => [table, estimatedRebuildMs(database, table)]),
  );
  return [...damaged].map(([index, table]) => {
    const tableCheckMs = checked.has(table) ? 0 : estimatedLookupsMs(database, table);
    checked.add(table);
    return [index, Math.round((rebuildMs.get(table) ?? 0) + tableCheckMs)];
  });
}

function quoteName(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function estimatedRebuildMs(database: DatabaseSync, table: string): number {
  const startedAt = performance.now();
  database.prepare(`PRAGMA quick_check(${quoteName(table)})`).all();
  return (performance.now() - startedAt) * REBUILD_TIME_PER_QUICK_CHECK;
}

function estimatedLookupsMs(database: DatabaseSync, table: string): number {
  const rows = Number(
    database.prepare(`SELECT count(*) AS total FROM ${quoteName(table)} NOT INDEXED`).get()?.total ?? 0,
  );
  const indexes = Number(
    database.prepare("SELECT count(*) AS total FROM sqlite_schema WHERE type = 'index' AND tbl_name = ?").get(table)
      ?.total ?? 0,
  );
  return rows * indexes * lookupMs(database, table);
}

function lookupMs(database: DatabaseSync, table: string): number {
  const withoutRowid = database.prepare("SELECT 1 FROM pragma_table_list WHERE name = ? AND wr = 1").get(table);
  if (withoutRowid) return LOOKUP_MS_WITHOUT_ROWID;
  const lookups = database.prepare(
    `WITH RECURSIVE
       last(id) AS MATERIALIZED (SELECT max(rowid) FROM ${quoteName(table)}),
       pick(step, id) AS (
         VALUES (1, abs(random() % 1000000007))
         UNION ALL SELECT step + 1, abs(random() % 1000000007) FROM pick WHERE step < ${TIMED_LOOKUPS}
       )
     SELECT count(row.rowid) AS found
     FROM pick CROSS JOIN last CROSS JOIN ${quoteName(table)} AS row ON row.rowid = 1 + pick.id % last.id`,
  );
  const startedAt = performance.now();
  lookups.get();
  return (performance.now() - startedAt) / TIMED_LOOKUPS;
}

function checkDatabase(
  databasePath: string,
  columns: string[],
  check: (database: DatabaseSync) => AgentDatabaseValue[][],
  options?: { skipReadAhead?: boolean },
): Effect.Effect<AgentDatabaseRows, HostFailure> {
  return Effect.try({
    try: () => {
      if (!options?.skipReadAhead) loadFileIntoSystemCache(databasePath);
      const database = new DatabaseSync(databasePath, { readOnly: true, timeout: 5_000 });
      try {
        database.exec("PRAGMA temp_store = MEMORY");
        return { columns, rows: check(database), truncated: false, changes: 0, lastInsertRowid: null };
      } finally {
        database.close();
      }
    },
    catch: (error) => {
      const code =
        typeof error === "object" && error !== null && "errcode" in error ? Number(error.errcode) : undefined;
      const failure = redactFailure(
        { kind: "sqlite", message: error instanceof Error ? error.message : String(error) },
        databasePath,
      );
      return new HostFailure(failure.kind, failure.message, code);
    },
  });
}

function recoverDatabaseWal(databasePath: string): Effect.Effect<AgentDatabaseRows, HostFailure> {
  return Effect.try({
    try: () => {
      const walPath = `${databasePath}-wal`;
      if (!existsSync(databasePath) || !existsSync(walPath)) {
        return { columns: [], rows: [], truncated: false, changes: 0, lastInsertRowid: null };
      }
      const database = new DatabaseSync(databasePath, { timeout: 5_000 });
      try {
        database.exec("PRAGMA busy_timeout = 5000");
        database.exec("PRAGMA synchronous = NORMAL");
        database.exec("PRAGMA temp_store = MEMORY");
        database.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get();
        database.exec("PRAGMA wal_checkpoint(PASSIVE)");
      } finally {
        database.close();
      }
      if (!existsSync(walPath)) {
        try {
          writeFileSync(walPath, "", { mode: 0o600 });
        } catch {}
      }
      return { columns: [], rows: [], truncated: false, changes: 0, lastInsertRowid: null };
    },
    catch: (error) => {
      const code =
        typeof error === "object" && error !== null && "errcode" in error ? Number(error.errcode) : undefined;
      const failure = redactFailure(
        { kind: "sqlite", message: error instanceof Error ? error.message : String(error) },
        databasePath,
      );
      return new HostFailure(failure.kind, failure.message, code);
    },
  });
}

function databaseCall<A>(request: AgentDatabaseStatement, operation: () => A): Effect.Effect<A, HostFailure> {
  return Effect.try({
    try: operation,
    catch: (error) => {
      const failure = toFailure(error, request);
      return new HostFailure(failure.kind, failure.message, failure.sqliteCode);
    },
  });
}

function rollBackHotJournal(request: AgentDatabaseStatement): Effect.Effect<void, HostFailure> {
  return databaseCall(request, () => {
    openDatabase({ ...request, mode: "write" })
      .database.prepare("SELECT 1 FROM sqlite_master LIMIT 1")
      .get();
  });
}

function reopenWritable(request: AgentDatabaseStatement): Effect.Effect<void> {
  return Effect.sync(() => {
    closePath(request.databasePath);
    const folder = dirname(request.databasePath);
    for (const [path, ownerBits] of [
      [folder, 0o700],
      [request.databasePath, 0o600],
      [`${request.databasePath}-journal`, 0o600],
      [`${request.databasePath}-wal`, 0o600],
      [`${request.databasePath}-shm`, 0o600],
    ] as const) {
      try {
        accessSync(path, fileAccess.R_OK | fileAccess.W_OK);
      } catch {
        try {
          chmodSync(path, statSync(path).mode | ownerBits);
        } catch {}
      }
    }
  });
}

function primaryCode(failure: HostFailure): number | undefined {
  return failure.sqliteCode === undefined ? undefined : failure.sqliteCode & 0xff;
}

function lostFileAccess(failure: HostFailure): boolean {
  const code = primaryCode(failure);
  return code === SQLITE_CORRUPT || code === SQLITE_IOERR;
}

function safeToRunAgain(request: AgentDatabaseStatement, failure: HostFailure): boolean {
  return primaryCode(failure) === SQLITE_CORRUPT || request.mode === "read";
}

function reopenAfterLostFileAccess<A>(
  request: AgentDatabaseStatement,
  failure: HostFailure,
  run: Effect.Effect<A, HostFailure>,
): Effect.Effect<A, HostFailure> {
  return Effect.sync(() => closePath(request.databasePath)).pipe(
    Effect.andThen(safeToRunAgain(request, failure) ? run : Effect.fail(failure)),
  );
}

function likePatterns(text: string): string[] {
  const wanted = text.trim();
  const lower = wanted.toLowerCase();
  const spellings = new Set([wanted, lower, wanted.toUpperCase(), lower.charAt(0).toUpperCase() + lower.slice(1)]);
  return [...spellings].map((spelling) => `%${spelling.replace(/[\\%_]/gu, "\\$&")}%`);
}

function matchingPageRows(
  request: AgentDatabaseReadPage,
  columns: readonly string[],
): { sql: string; parameters: AgentDatabaseParameter[] } {
  const conditions: string[] = [];
  const parameters: AgentDatabaseParameter[] = [];
  const contains = (value: string, text: string) => {
    const patterns = likePatterns(text);
    conditions.push(`(${patterns.map(() => `${value} LIKE ? ESCAPE '\\'`).join(" OR ")})`);
    parameters.push(...patterns);
  };
  if (request.search.trim() !== "" && columns.length > 0)
    contains(
      columns.map((column) => `IFNULL(CAST(${quoteName(column)} AS TEXT), '')`).join(" || char(10) || "),
      request.search,
    );
  for (const filter of request.filters) {
    if (!columns.includes(filter.column)) continue;
    const column = quoteName(filter.column);
    if (filter.text !== null && filter.text.trim() !== "") contains(`CAST(${column} AS TEXT)`, filter.text);
    if (filter.min === null && filter.max === null) continue;
    conditions.push(`typeof(${column}) IN ('integer', 'real')`);
    if (filter.min !== null) {
      conditions.push(`${column} >= ?`);
      parameters.push(filter.min);
    }
    if (filter.max !== null) {
      conditions.push(`${column} <= ?`);
      parameters.push(filter.max);
    }
  }
  const where = conditions.length > 0 ? ` WHERE ${conditions.join(" AND ")}` : "";
  return { sql: `FROM ${quoteName(request.name)}${where}`, parameters };
}

function executeStatement(request: AgentDatabaseStatement): Effect.Effect<AgentDatabaseRows, HostFailure> {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      provisioning = request.provision;
      protectedTables = new Set(request.protectedTables.map((table) => table.toLowerCase()));
    }),
    () => {
      const run = Effect.gen(function* () {
        const entry = yield* databaseCall(request, () => openDatabase(request));
        const { key, statement } = yield* databaseCall(request, () => prepareStatement(entry, request));
        return yield* databaseCall(request, () => {
          try {
            return request.mode === "read"
              ? readRows(statement, request.parameters, request.limits)
              : runStatement(statement, request.parameters);
          } catch (error) {
            entry.statements.delete(key);
            throw error;
          }
        });
      });
      return run.pipe(
        Effect.catchIf(lostFileAccess, (failure) => reopenAfterLostFileAccess(request, failure, run)),
        Effect.catchIf(
          (failure) => request.mode === "read" && failure.sqliteCode === SQLITE_READONLY_ROLLBACK,
          () => rollBackHotJournal(request).pipe(Effect.andThen(run)),
        ),
        Effect.catchIf(
          (failure) =>
            request.mode === "write" &&
            failure.sqliteCode !== undefined &&
            (failure.sqliteCode & 0xff) === SQLITE_READONLY,
          () => reopenWritable(request).pipe(Effect.andThen(run)),
        ),
      );
    },
    () =>
      Effect.sync(() => {
        provisioning = false;
        protectedTables = new Set();
        alteredTable = null;
      }),
  );
}

function executeTransactionalBatch(request: AgentDatabaseBatch): Effect.Effect<AgentDatabaseRows, HostFailure> {
  const first = request.statements[0];
  if (!first) {
    return Effect.succeed({
      columns: [],
      rows: [],
      truncated: false,
      changes: 0,
      lastInsertRowid: null,
      batchResults: [],
    });
  }
  const opener: AgentDatabaseStatement = {
    kind: "statement",
    id: request.id,
    databasePath: request.databasePath,
    mode: request.mode,
    provision: first.provision,
    protectedTables: [],
    sql: "",
    parameters: [],
    limits: first.limits,
  };
  const run = Effect.gen(function* () {
    const entry = yield* databaseCall(opener, () => openDatabase(opener));
    return yield* databaseCall(opener, () =>
      withHostTransaction(entry.database, () => {
        const batchResults: AgentDatabaseRows[] = [];
        for (const part of request.statements) {
          const statementRequest: AgentDatabaseStatement = {
            kind: "statement",
            id: request.id,
            databasePath: request.databasePath,
            mode: part.mode,
            provision: part.provision,
            protectedTables: part.protectedTables,
            sql: part.sql,
            parameters: part.parameters,
            limits: part.limits,
          };
          provisioning = part.provision;
          protectedTables = new Set(part.protectedTables.map((table) => table.toLowerCase()));
          try {
            const { key, statement } = prepareStatement(entry, statementRequest);
            try {
              batchResults.push(
                part.mode === "read"
                  ? readRows(statement, part.parameters, part.limits)
                  : runStatement(statement, part.parameters),
              );
            } catch (error) {
              entry.statements.delete(key);
              throw error;
            }
          } catch (error) {
            const failure = toFailure(error, statementRequest);
            throw new HostFailure(failure.kind, failure.message, failure.sqliteCode);
          } finally {
            provisioning = false;
            protectedTables = new Set();
            alteredTable = null;
          }
        }
        return { columns: [], rows: [], truncated: false, changes: 0, lastInsertRowid: null, batchResults };
      }),
    );
  });
  return run.pipe(
    Effect.catchIf(lostFileAccess, (failure) => reopenAfterLostFileAccess(opener, failure, run)),
    Effect.catchIf(
      (failure) =>
        request.mode === "write" && failure.sqliteCode !== undefined && (failure.sqliteCode & 0xff) === SQLITE_READONLY,
      () => reopenWritable(opener).pipe(Effect.andThen(run)),
    ),
  );
}

function executeBatch(request: AgentDatabaseBatch): Effect.Effect<AgentDatabaseRows, HostFailure> {
  if (request.transactional) return executeTransactionalBatch(request);
  return Effect.gen(function* () {
    const batchResults: AgentDatabaseRows[] = [];
    for (const part of request.statements) {
      const statementRequest: AgentDatabaseStatement = {
        kind: "statement",
        id: request.id,
        databasePath: request.databasePath,
        mode: part.mode,
        provision: part.provision,
        protectedTables: part.protectedTables,
        sql: part.sql,
        parameters: part.parameters,
        limits: part.limits,
      };
      batchResults.push(yield* executeStatement(statementRequest));
    }
    return { columns: [], rows: [], truncated: false, changes: 0, lastInsertRowid: null, batchResults };
  });
}

function executeReadCompound<A>(
  databasePath: string,
  limits: AgentDatabaseLimits,
  operation: (entry: OpenDatabase) => A,
): Effect.Effect<A, HostFailure> {
  const probe: AgentDatabaseStatement = {
    kind: "statement",
    id: 0,
    databasePath,
    mode: "read",
    provision: false,
    protectedTables: [],
    sql: "",
    parameters: [],
    limits,
  };
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      provisioning = false;
      protectedTables = new Set();
    }),
    () => {
      const run = Effect.gen(function* () {
        const entry = yield* databaseCall(probe, () => openDatabase(probe));
        return yield* databaseCall(probe, () => operation(entry));
      });
      return run.pipe(
        Effect.catchIf(lostFileAccess, (failure) => reopenAfterLostFileAccess(probe, failure, run)),
        Effect.catchIf(
          (failure) => failure.sqliteCode === SQLITE_READONLY_ROLLBACK,
          () => rollBackHotJournal(probe).pipe(Effect.andThen(run)),
        ),
      );
    },
    () =>
      Effect.sync(() => {
        provisioning = false;
        protectedTables = new Set();
        alteredTable = null;
      }),
  );
}

function withCachedStatement<A>(
  entry: OpenDatabase,
  sql: string,
  limits: AgentDatabaseLimits,
  run: (statement: StatementSync) => A,
): A {
  const probe: AgentDatabaseStatement = {
    kind: "statement",
    id: 0,
    databasePath: "",
    mode: "read",
    provision: false,
    protectedTables: [],
    sql,
    parameters: [],
    limits,
  };
  const { key, statement } = prepareStatement(entry, probe);
  try {
    return run(statement);
  } catch (error) {
    entry.statements.delete(key);
    throw error;
  }
}

function executeListTables(request: AgentDatabaseListTables): Effect.Effect<AgentDatabaseRows, HostFailure> {
  return executeReadCompound(request.databasePath, request.limits, (entry) => {
    const schemaRows = withCachedStatement(
      entry,
      `SELECT name, sql FROM sqlite_master WHERE type = 'table' AND ${HIDDEN_TABLES} ORDER BY 1`,
      request.limits,
      (statement) => {
        statement.setReturnArrays(false);
        statement.setReadBigInts(false);
        return statement.all();
      },
    );

    const owners = new Map<string, string>();
    const ownerRows = withCachedStatement(
      entry,
      `SELECT table_name, owner_agent_id FROM ${METADATA_TABLE}`,
      request.limits,
      (statement) => {
        statement.setReturnArrays(false);
        statement.setReadBigInts(false);
        return statement.all();
      },
    );
    for (const row of ownerRows) {
      if (typeof row.table_name === "string" && typeof row.owner_agent_id === "string" && row.owner_agent_id.length > 0)
        owners.set(row.table_name, row.owner_agent_id);
    }

    const tables: AgentDatabaseTableEntry[] = schemaRows.map((row) => {
      const name = String(row.name);
      const sql = row.sql === null || row.sql === undefined ? "" : String(row.sql);
      return {
        name,
        ownerAgentId: owners.get(name) ?? null,
        sql,
      };
    });
    return { columns: [], rows: [], truncated: false, changes: 0, lastInsertRowid: null, tables };
  });
}

function executeTableCounts(request: AgentDatabaseTableCounts): Effect.Effect<AgentDatabaseRows, HostFailure> {
  return executeReadCompound(request.databasePath, request.limits, (entry) => {
    const tableCounts: (number | null)[] = request.names.map((name) => {
      try {
        const countRow = withCachedStatement(
          entry,
          `SELECT COUNT(*) AS row_count FROM ${quoteName(name)}`,
          request.limits,
          (statement) => {
            statement.setReturnArrays(false);
            statement.setReadBigInts(false);
            return statement.get();
          },
        );
        return countRow && typeof countRow.row_count === "number" ? countRow.row_count : null;
      } catch {
        return null;
      }
    });
    return { columns: [], rows: [], truncated: false, changes: 0, lastInsertRowid: null, tableCounts };
  });
}

function executeReadPage(request: AgentDatabaseReadPage): Effect.Effect<AgentDatabaseRows, HostFailure> {
  return executeReadCompound(request.databasePath, request.limits, (entry) => {
    const schemaRow = withCachedStatement(
      entry,
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ? AND ${HIDDEN_TABLES}`,
      request.limits,
      (statement) => {
        statement.setReturnArrays(false);
        statement.setReadBigInts(false);
        return statement.get(request.name);
      },
    );
    if (!schemaRow) {
      const page: AgentDatabasePageResult = { found: false, columns: [], rows: [], total: 0 };
      return { columns: [], rows: [], truncated: false, changes: 0, lastInsertRowid: null, page };
    }

    const columns = withCachedStatement(
      entry,
      `SELECT * FROM ${quoteName(request.name)} LIMIT 0`,
      request.limits,
      (statement) => readRows(statement, [], request.limits).columns,
    );
    const matching = matchingPageRows(request, columns);
    const sorted = request.sort && columns.includes(request.sort.column) ? request.sort : null;
    const order = [
      ...(sorted
        ? [`${quoteName(sorted.column)} COLLATE NOCASE ${sorted.descending ? "DESC" : "ASC"} NULLS LAST`]
        : []),
      ...(/\bWITHOUT\s+ROWID\b/iu.test(String(schemaRow.sql ?? "")) ? [] : ["rowid"]),
    ];

    const countRow = withCachedStatement(
      entry,
      `SELECT COUNT(*) AS total ${matching.sql}`,
      request.limits,
      (statement) => {
        statement.setReturnArrays(false);
        statement.setReadBigInts(false);
        return statement.get(...matching.parameters);
      },
    );
    const total = Number(countRow?.total ?? 0);

    const pageSql = `SELECT * ${matching.sql}${order.length > 0 ? ` ORDER BY ${order.join(", ")}` : ""} LIMIT ? OFFSET ?`;
    const pageLimits: AgentDatabaseLimits = {
      ...request.limits,
      maxResultBytes: request.maxResultBytes,
      maxCellChars: request.maxCellChars,
    };
    const page = withCachedStatement(entry, pageSql, request.limits, (statement): AgentDatabasePageResult => {
      try {
        const pageRows = readRows(statement, [...matching.parameters, request.maxRows, request.offset], pageLimits);
        return {
          found: true,
          columns: pageRows.columns,
          rows: pageRows.rows,
          total,
        };
      } catch (error) {
        if (!(error instanceof HostFailure) || error.kind !== "size-limit" || columns.length === 0) throw error;
        const nameBytes = Buffer.byteLength(JSON.stringify(columns));
        const cellBytes = (request.wideRowBytes - nameBytes) / columns.length;
        const readChars = Math.max(
          0,
          Math.min(request.maxCellChars, Math.floor(cellBytes / MAX_JSON_BYTES_PER_CHAR) - 2),
        );
        const wideRows = readRows(statement, [...matching.parameters, 1, request.offset], {
          ...request.limits,
          maxResultBytes: request.wideRowBytes,
          maxCellChars: readChars,
        });
        return {
          found: true,
          columns: wideRows.columns,
          rows: wideRows.rows,
          total,
          wide: { readChars, nameBytes },
        };
      }
    });
    return { columns: [], rows: [], truncated: false, changes: 0, lastInsertRowid: null, page };
  });
}

class AgentDatabaseHost extends Context.Service<
  AgentDatabaseHost,
  { execute(request: AgentDatabaseRequest): Effect.Effect<AgentDatabaseRows, HostFailure> }
>()("openbot/agent-data/AgentDatabaseHost") {
  static readonly layer = Layer.effect(
    AgentDatabaseHost,
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(closeEverything));
      const execute = Effect.fn("AgentDatabaseHost.execute")(function* (request: AgentDatabaseRequest) {
        if (request.kind === "close") {
          yield* Effect.sync(() => closePath(request.databasePath));
          return { columns: [], rows: [], truncated: false, changes: 0, lastInsertRowid: null };
        }
        if (request.kind === "read-ahead") {
          yield* Effect.sync(() => loadFileIntoSystemCache(request.databasePath));
          return { columns: [], rows: [], truncated: false, changes: 0, lastInsertRowid: null };
        }
        if (request.kind === "recover-wal") return yield* recoverDatabaseWal(request.databasePath);
        if (request.kind === "integrity-check")
          return yield* checkDatabase(
            request.databasePath,
            ["quick_check"],
            quickCheckProblems,
            request.skipReadAhead ? { skipReadAhead: true } : undefined,
          );
        if (request.kind === "index-check")
          return yield* checkDatabase(request.databasePath, ["index", "estimated_repair_ms"], damagedIndexes);
        if (request.kind === "batch") return yield* executeBatch(request);
        if (request.kind === "list-tables") return yield* executeListTables(request);
        if (request.kind === "table-counts") return yield* executeTableCounts(request);
        if (request.kind === "read-page") return yield* executeReadPage(request);
        return yield* executeStatement(request);
      });
      return AgentDatabaseHost.of({ execute });
    }),
  );
}

const runtime = ManagedRuntime.make(AgentDatabaseHost.layer);

function handle(request: AgentDatabaseRequest): AgentDatabaseResponse {
  const result = runtime.runSync(Effect.result(AgentDatabaseHost.use((host) => host.execute(request))));
  return Result.isFailure(result)
    ? { id: request.id, ok: false, failure: result.failure.failure }
    : { id: request.id, ok: true, result: result.success };
}

interface ParentPort {
  on(event: "message", listener: (message: { data: unknown }) => void): void;
  postMessage(value: unknown): void;
  start(): void;
}

function isParentPort(value: unknown): value is ParentPort {
  return typeof value === "object" && value !== null && "postMessage" in value && "start" in value;
}

const parentPort: ParentPort | undefined = isParentPort(process.parentPort) ? process.parentPort : undefined;

function send(message: AgentDatabaseHostMessage): void {
  if (parentPort) parentPort.postMessage(message);
  else process.stdout.write(`${JSON.stringify(message)}\n`);
}

function accept(value: unknown): void {
  if (!isRequest(value)) return;
  send(handle(value));
}

function isRequest(value: unknown): value is AgentDatabaseRequest {
  return typeof value === "object" && value !== null && "kind" in value && "id" in value;
}

function closeEverything(): void {
  for (const key of [...open.keys()]) closeKey(key);
}

const READY: AgentDatabaseHostReady = { kind: "ready" };

if (parentPort) {
  parentPort.on("message", (message) => accept(message.data));
  parentPort.start();
  send(READY);
} else {
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (line.trim().length === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    accept(parsed);
  });
  lines.on("close", () => {
    Effect.runSync(runtime.disposeEffect);
    process.exit(0);
  });
  send(READY);
}
