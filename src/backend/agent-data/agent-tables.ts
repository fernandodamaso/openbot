import { access, chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type ReadSharedTableInput,
  SHARED_TABLE_READ_LIMITS,
  type SharedTable,
  type SharedTableCell,
  type SharedTablePage,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { redactPostText } from "@openbot/logging";
import { Effect, Schema, Semaphore } from "effect";
import {
  AGENT_DATABASE_LIMITS,
  AGENT_DATABASE_METADATA_TABLE,
  type AgentDatabaseBatchStatement,
  type AgentDatabaseLimits,
  type AgentDatabaseParameter,
  type AgentDatabaseRequestInput,
  type AgentDatabaseRows,
  type AgentDatabaseStatement,
  type AgentDatabaseValue,
} from "./agent-database-protocol";
import { type AgentDatabaseCheck, type AgentSchemaChange, checkAgentSql, schemaChange } from "./agent-database-rules";
import type { AgentDatabaseSupervisor } from "./agent-database-supervisor";

export interface AgentTablesOptions {
  sharedRoot: string;
  supervisor: AgentDatabaseSupervisor;
  agentExists: (agentId: string) => boolean;
}

export interface AgentTableSummary {
  name: string;
  ownerAgentId: string | null;
  ownerDeleted: boolean;
  rowCount: number | null;
  sql: string;
}

interface FoundTable {
  name: string;
  ownerAgentId: string | null;
}

export interface AgentDatabaseQueryResult {
  columns: string[];
  rows: AgentDatabaseValue[][];
  truncated: boolean;
}

export interface AgentDatabaseWriteResult {
  changes: number;
  lastInsertRowid: number | null;
}

type AgentTableResult = { ok: true; value: AgentDatabaseRows } | { ok: false; message: string; overPageSize?: boolean };

const DIRECTORY = "Data";
const FILE_NAME = "agent-data.db";
const SECRET_MARGIN_CHARS = 16_000;
const PAGE_CELL_CHARS = SHARED_TABLE_READ_LIMITS.cellText + SECRET_MARGIN_CHARS;
const WIDE_ROW_BYTES = 16_000_000;

const HIDDEN_TABLES = `name NOT LIKE 'sqlite~_%' ESCAPE '~' AND name <> '${AGENT_DATABASE_METADATA_TABLE}'`;

export class AgentTables {
  readonly #directory: string;
  readonly #path: string;
  readonly #supervisor: AgentDatabaseSupervisor;
  readonly #agentExists: (agentId: string) => boolean;
  readonly #schemaLock = Semaphore.makeUnsafe(1);
  #ready: Effect.Effect<AgentDatabaseCheck<true>, AgentTablesError> | null = null;

  constructor(options: AgentTablesOptions) {
    this.#directory = join(options.sharedRoot, DIRECTORY);
    this.#path = join(this.#directory, FILE_NAME);
    this.#supervisor = options.supervisor;
    this.#agentExists = options.agentExists;
  }

  list(): Effect.Effect<AgentDatabaseCheck<AgentTableSummary[]>, AgentTablesError> {
    return this.#schemaLock.withPermit(this.#listWithSchemaLockHeld());
  }

  #listWithSchemaLockHeld(): Effect.Effect<AgentDatabaseCheck<AgentTableSummary[]>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      AgentDatabaseCheck<AgentTableSummary[]>,
      AgentTablesError
    > {
      const ready = yield* this.#ensure();
      if (!ready.ok) return ready;

      const listed = yield* this.#sendRequest({
        kind: "list-tables",
        databasePath: this.#path,
        limits: AGENT_DATABASE_LIMITS,
      });
      if (!listed.ok) return { ok: false, message: listed.message };
      const entries = listed.value.tables ?? [];
      const counts =
        entries.length === 0
          ? []
          : yield* this.#sendRequest({
              kind: "table-counts",
              databasePath: this.#path,
              names: entries.map((entry) => entry.name),
              limits: AGENT_DATABASE_LIMITS,
            }).pipe(Effect.map((result) => (result.ok ? (result.value.tableCounts ?? []) : [])));
      return {
        ok: true,
        value: entries.map(({ name, ownerAgentId, sql }, index) => ({
          name,
          ownerAgentId,
          ownerDeleted: ownerAgentId !== null && !this.#agentExists(ownerAgentId),
          rowCount: counts[index] ?? null,
          sql,
        })),
      };
    });
  }

  listShared(): Effect.Effect<SharedTable[], AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<SharedTable[], AgentTablesError> {
      const tables = yield* this.list();
      if (!tables.ok)
        return yield* new AgentTablesError({ message: sourceText("error.backend.sharedDataUnavailable") });
      return tables.value.map(({ name, ownerAgentId, rowCount }) => ({ name, ownerAgentId, rowCount }));
    });
  }

  readPage(input: ReadSharedTableInput): Effect.Effect<SharedTablePage, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<SharedTablePage, AgentTablesError> {
      const ready = yield* this.#ensure();
      if (!ready.ok) return yield* new AgentTablesError({ message: sourceText("error.backend.sharedDataUnavailable") });
      const result = yield* this.#sendRequest({
        kind: "read-page",
        databasePath: this.#path,
        name: input.name,
        offset: input.offset,
        search: input.search,
        sort: input.sort,
        filters: input.filters,
        maxRows: SHARED_TABLE_READ_LIMITS.rows,
        maxResultBytes: SHARED_TABLE_READ_LIMITS.pageBytes,
        maxCellChars: PAGE_CELL_CHARS,
        wideRowBytes: WIDE_ROW_BYTES,
        limits: AGENT_DATABASE_LIMITS,
      });
      if (!result.ok) return yield* new AgentTablesError({ message: redactPostText(result.message) });
      const page = result.value.page;
      if (!page?.found) return yield* new AgentTablesError({ message: sourceText("error.backend.sharedTableMissing") });
      const { wide } = page;
      const rows = wide
        ? page.rows.map((row) =>
            fitRow(
              row.map((cell) => cellForUser(cell, wide.readChars)),
              SHARED_TABLE_READ_LIMITS.pageBytes - wide.nameBytes,
            ),
          )
        : page.rows.map((row) => row.map((cell) => cellForUser(cell, PAGE_CELL_CHARS)));
      const end = input.offset + rows.length;
      return {
        columns: page.columns,
        rows,
        total: page.total,
        next: rows.length > 0 && end < page.total ? end : null,
      };
    });
  }

  query(
    sql: string,
    parameters: AgentDatabaseParameter[],
    maxResultBytes: number = AGENT_DATABASE_LIMITS.maxResultBytes,
  ): Effect.Effect<AgentDatabaseCheck<AgentDatabaseQueryResult>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      AgentDatabaseCheck<AgentDatabaseQueryResult>,
      AgentTablesError
    > {
      const checked = yield* this.#prepare(sql, "read");
      if (!checked.ok) return checked;
      const limit = Math.min(maxResultBytes, AGENT_DATABASE_LIMITS.maxResultBytes);
      const result = yield* this.#send({
        mode: "read",
        sql: checked.value,
        parameters,
        limits: { ...AGENT_DATABASE_LIMITS, maxResultBytes: limit, maxCellChars: limit },
      });
      if (!result.ok) return { ok: false, message: result.message };
      const { columns, rows, truncated } = result.value;
      return { ok: true, value: { columns, rows, truncated } };
    });
  }

  execute(
    agentId: string,
    sql: string,
    parameters: AgentDatabaseParameter[],
  ): Effect.Effect<AgentDatabaseCheck<AgentDatabaseWriteResult>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      AgentDatabaseCheck<AgentDatabaseWriteResult>,
      AgentTablesError
    > {
      const checked = yield* this.#prepare(sql, "write");
      if (!checked.ok) return checked;
      const change = schemaChange(checked.value);
      if (change === null) return yield* this.#write(checked.value, parameters, []);
      return yield* this.#schemaLock.withPermit(this.#changeSchema(agentId, change, checked.value, parameters));
    });
  }

  remove(agentId: string, name: string): Effect.Effect<AgentDatabaseCheck<string>, AgentTablesError> {
    const remove = Effect.gen({ self: this }, function* (): Effect.fn.Return<
      AgentDatabaseCheck<string>,
      AgentTablesError
    > {
      const table = yield* this.#find(name);
      if (!table.ok) return table;

      const owner = table.value.ownerAgentId;
      if (owner !== null && this.#isProtectedFrom(agentId, owner)) {
        return {
          ok: false,
          message: `${table.value.name} was created by another agent. Ask that agent to remove it, or the user can remove it in agent settings.`,
        };
      }
      return yield* this.#drop(table.value.name);
    });
    return this.#schemaLock.withPermit(remove);
  }

  removeAsUser(name: string): Effect.Effect<void, AgentTablesError> {
    const remove = Effect.gen({ self: this }, function* (): Effect.fn.Return<void, AgentTablesError> {
      const table = yield* this.#find(name);
      if (!table.ok) return yield* new AgentTablesError({ message: table.message });
      const dropped = yield* this.#drop(table.value.name);
      if (!dropped.ok) return yield* new AgentTablesError({ message: dropped.message });
    });
    return this.#schemaLock.withPermit(remove);
  }

  prewarm(): Effect.Effect<void> {
    return Effect.tryPromise(() => access(this.#path)).pipe(
      Effect.andThen(Effect.try(() => this.#supervisor.prewarm())),
      Effect.ignore,
    );
  }

  dispose(): void {
    this.#supervisor.dispose();
  }

  #changeSchema(
    agentId: string,
    change: AgentSchemaChange,
    sql: string,
    parameters: AgentDatabaseParameter[],
  ): Effect.Effect<AgentDatabaseCheck<AgentDatabaseWriteResult>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      AgentDatabaseCheck<AgentDatabaseWriteResult>,
      AgentTablesError
    > {
      const metadata = yield* this.#schemaMetadata();
      if (!metadata.ok) return metadata;
      const { names: existing, owners } = metadata.value;
      if (change === "create" && existing.length >= INPUT_LIMITS.sharedTables) {
        return {
          ok: false,
          message: `There are already ${INPUT_LIMITS.sharedTables} tables. Add columns or rows to a table that exists, or remove one you created.`,
        };
      }
      const protectedTables = [...owners]
        .filter(([, owner]) => this.#isProtectedFrom(agentId, owner))
        .map(([table]) => table);
      return yield* Effect.uninterruptible(
        Effect.gen({ self: this }, function* (): Effect.fn.Return<
          AgentDatabaseCheck<AgentDatabaseWriteResult>,
          AgentTablesError
        > {
          const outcome = yield* this.#sendBatch(
            "write",
            [
              {
                mode: "write",
                provision: false,
                protectedTables,
                sql,
                parameters,
                limits: AGENT_DATABASE_LIMITS,
              },
              {
                mode: "write",
                provision: true,
                protectedTables: [],
                sql: `INSERT OR IGNORE INTO ${AGENT_DATABASE_METADATA_TABLE} (table_name, owner_agent_id, created_at) SELECT name, ?, ? FROM sqlite_master WHERE type = 'table' AND ${HIDDEN_TABLES} AND name NOT IN (SELECT value FROM json_each(?))`,
                parameters: [agentId, new Date().toISOString(), JSON.stringify(existing)],
                limits: AGENT_DATABASE_LIMITS,
              },
              {
                mode: "write",
                provision: true,
                protectedTables: [],
                sql: `DELETE FROM ${AGENT_DATABASE_METADATA_TABLE} WHERE table_name NOT IN (SELECT name FROM sqlite_master WHERE type = 'table')`,
                parameters: [],
                limits: AGENT_DATABASE_LIMITS,
              },
            ],
            true,
          );
          if (!outcome.ok) return { ok: false, message: outcome.message };
          const written = outcome.value[0];
          return {
            ok: true,
            value: { changes: written?.changes ?? 0, lastInsertRowid: written?.lastInsertRowid ?? null },
          };
        }),
      );
    });
  }

  #schemaMetadata(): Effect.Effect<
    AgentDatabaseCheck<{ names: string[]; owners: Map<string, string> }>,
    AgentTablesError
  > {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      AgentDatabaseCheck<{ names: string[]; owners: Map<string, string> }>,
      AgentTablesError
    > {
      const batch = yield* this.#sendBatch("read", [
        {
          mode: "read",
          provision: false,
          protectedTables: [],
          sql: `SELECT name FROM sqlite_master WHERE type = 'table' AND ${HIDDEN_TABLES} ORDER BY 1`,
          parameters: [],
          limits: AGENT_DATABASE_LIMITS,
        },
        {
          mode: "read",
          provision: false,
          protectedTables: [],
          sql: `SELECT table_name, owner_agent_id FROM ${AGENT_DATABASE_METADATA_TABLE} ORDER BY 1`,
          parameters: [],
          limits: AGENT_DATABASE_LIMITS,
        },
      ]);
      if (!batch.ok) return batch;
      const [namesResult, ownersResult] = batch.value;
      const names =
        namesResult && !namesResult.truncated
          ? namesResult.rows.map((row) => String(row[0]))
          : yield* Effect.gen({ self: this }, function* () {
              const fallback = yield* this.#tableNames();
              return fallback;
            });
      if (!Array.isArray(names)) {
        if (!names.ok) return names;
      }
      const resolvedNames = Array.isArray(names) ? names : names.value;
      if (ownersResult && !ownersResult.truncated) {
        const owners = new Map<string, string>();
        for (const row of ownersResult.rows) {
          if (typeof row[0] === "string" && typeof row[1] === "string" && row[1].length > 0) owners.set(row[0], row[1]);
        }
        return { ok: true, value: { names: resolvedNames, owners } };
      }
      const fallbackOwners = yield* this.#owners();
      if (!fallbackOwners.ok) return fallbackOwners;
      return { ok: true, value: { names: resolvedNames, owners: fallbackOwners.value } };
    });
  }

  #write(
    sql: string,
    parameters: AgentDatabaseParameter[],
    protectedTables: string[],
  ): Effect.Effect<AgentDatabaseCheck<AgentDatabaseWriteResult>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      AgentDatabaseCheck<AgentDatabaseWriteResult>,
      AgentTablesError
    > {
      const result = yield* this.#send({ mode: "write", sql, parameters, protectedTables });
      if (!result.ok) return { ok: false, message: result.message };
      const { changes, lastInsertRowid } = result.value;
      return { ok: true, value: { changes, lastInsertRowid } };
    });
  }

  #drop(name: string): Effect.Effect<AgentDatabaseCheck<string>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<AgentDatabaseCheck<string>, AgentTablesError> {
      const result = yield* this.#sendBatch(
        "write",
        [
          {
            mode: "write",
            provision: true,
            protectedTables: [],
            sql: `DROP TABLE "${quote(name)}"`,
            parameters: [],
            limits: AGENT_DATABASE_LIMITS,
          },
          {
            mode: "write",
            provision: true,
            protectedTables: [],
            sql: `DELETE FROM ${AGENT_DATABASE_METADATA_TABLE} WHERE table_name NOT IN (SELECT name FROM sqlite_master WHERE type = 'table')`,
            parameters: [],
            limits: AGENT_DATABASE_LIMITS,
          },
        ],
        true,
      );
      if (!result.ok) return { ok: false, message: result.message };
      return { ok: true, value: name };
    });
  }

  #find(name: string): Effect.Effect<AgentDatabaseCheck<FoundTable>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<AgentDatabaseCheck<FoundTable>, AgentTablesError> {
      const ready = yield* this.#ensure();
      if (!ready.ok) return ready;
      const wanted = name.trim().toLowerCase();
      const metadata = yield* this.#schemaMetadata();
      if (!metadata.ok) return metadata;
      const actualName = metadata.value.names.find((entry) => entry.toLowerCase() === wanted);
      if (!actualName) return { ok: false, message: `There is no table called ${name}.` };
      return { ok: true, value: { name: actualName, ownerAgentId: metadata.value.owners.get(actualName) ?? null } };
    });
  }

  #prepare(sql: string, mode: "read" | "write"): Effect.Effect<AgentDatabaseCheck<string>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<AgentDatabaseCheck<string>, AgentTablesError> {
      const ready = yield* this.#ensure();
      if (!ready.ok) return ready;
      return checkAgentSql(sql, mode);
    });
  }

  #ensure(): Effect.Effect<AgentDatabaseCheck<true>, AgentTablesError> {
    return Effect.gen({ self: this }, function* () {
      this.#ready ??= yield* Effect.cached(
        this.#provision().pipe(
          Effect.tapError(() =>
            Effect.sync(() => {
              this.#ready = null;
            }),
          ),
        ),
      );
      return yield* this.#ready;
    });
  }

  #provision(): Effect.Effect<AgentDatabaseCheck<true>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<AgentDatabaseCheck<true>, AgentTablesError> {
      yield* tableIO(() => mkdir(this.#directory, { recursive: true, mode: 0o700 }));
      const created = yield* this.#send({
        mode: "write",
        provision: true,
        sql: `CREATE TABLE IF NOT EXISTS ${AGENT_DATABASE_METADATA_TABLE} (table_name TEXT PRIMARY KEY, owner_agent_id TEXT NOT NULL, created_at TEXT NOT NULL)`,
      });
      if (!created.ok) {
        this.#ready = null;
        return { ok: false, message: created.message };
      }
      yield* tableIO(() => chmod(this.#path, 0o600)).pipe(Effect.catch(() => Effect.void));
      return { ok: true, value: true };
    });
  }

  #catalogRows(sql: string, parameters: AgentDatabaseParameter[] = []) {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      AgentDatabaseCheck<AgentDatabaseValue[][]>,
      AgentTablesError
    > {
      const rows: AgentDatabaseValue[][] = [];
      for (;;) {
        const page = yield* this.#send({
          mode: "read",
          sql: `${sql} ORDER BY 1 LIMIT -1 OFFSET ?`,
          parameters: [...parameters, rows.length],
        });
        if (!page.ok) return page;
        rows.push(...page.value.rows);
        if (!page.value.truncated) return { ok: true, value: rows };
      }
    });
  }

  #tableNames(): Effect.Effect<AgentDatabaseCheck<string[]>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<AgentDatabaseCheck<string[]>, AgentTablesError> {
      const result = yield* this.#catalogRows(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND ${HIDDEN_TABLES}`,
      );
      if (!result.ok) return { ok: false, message: result.message };
      return { ok: true, value: result.value.map((row) => String(row[0])) };
    });
  }

  #owners(): Effect.Effect<AgentDatabaseCheck<Map<string, string>>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      AgentDatabaseCheck<Map<string, string>>,
      AgentTablesError
    > {
      const result = yield* this.#catalogRows(
        `SELECT table_name, owner_agent_id FROM ${AGENT_DATABASE_METADATA_TABLE}`,
      );
      if (!result.ok) return result;
      const owners = new Map<string, string>();
      for (const row of result.value) {
        if (typeof row[0] === "string" && typeof row[1] === "string" && row[1].length > 0) owners.set(row[0], row[1]);
      }
      return { ok: true, value: owners };
    });
  }

  #isProtectedFrom(agentId: string, ownerAgentId: string): boolean {
    return ownerAgentId !== agentId && this.#agentExists(ownerAgentId);
  }

  #sendBatch(
    mode: "read" | "write",
    statements: AgentDatabaseBatchStatement[],
    transactional = false,
  ): Effect.Effect<AgentDatabaseCheck<AgentDatabaseRows[]>, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      AgentDatabaseCheck<AgentDatabaseRows[]>,
      AgentTablesError
    > {
      const result = yield* this.#sendRequest({
        kind: "batch",
        databasePath: this.#path,
        mode,
        ...(transactional ? { transactional: true } : {}),
        statements,
      });
      if (!result.ok) return { ok: false, message: result.message };
      return { ok: true, value: result.value.batchResults ?? [] };
    });
  }

  #send(request: {
    mode: "read" | "write";
    sql: string;
    parameters?: AgentDatabaseParameter[];
    protectedTables?: string[];
    provision?: boolean;
    limits?: AgentDatabaseLimits;
  }): Effect.Effect<AgentTableResult, AgentTablesError> {
    const statement: Omit<AgentDatabaseStatement, "id"> = {
      kind: "statement",
      databasePath: this.#path,
      mode: request.mode,
      provision: request.provision ?? false,
      protectedTables: request.protectedTables ?? [],
      sql: request.sql,
      parameters: request.parameters ?? [],
      limits: request.limits ?? AGENT_DATABASE_LIMITS,
    };
    return this.#sendRequest(statement);
  }

  #sendRequest(request: AgentDatabaseRequestInput): Effect.Effect<AgentTableResult, AgentTablesError> {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<AgentTableResult, AgentTablesError> {
      const isProvision =
        (request.kind === "statement" && request.provision) ||
        (request.kind === "batch" && request.statements[0]?.provision === true);
      let outcome = yield* this.#supervisor.send(request);
      if (!outcome.ok && outcome.failure.kind === "missing" && !isProvision) {
        yield* this.#supervisor.send({ kind: "close", databasePath: this.#path });
        this.#ready = null;
        const ready = yield* this.#ensure();
        if (!ready.ok) return ready;
        outcome = yield* this.#supervisor.send(request);
      }
      if (outcome.ok) return { ok: true, value: outcome.result };
      const { kind, message } = outcome.failure;
      return { ok: false, message, overPageSize: kind === "size-limit" };
    });
  }
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

function shortText(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function textForUser(text: string, readChars: number): string {
  const redacted = redactPostText(text);
  if (text.length <= readChars) return redacted;
  return `${redacted.slice(0, Math.max(0, redacted.length - 1 - SECRET_MARGIN_CHARS))}…`;
}

function cellForUser(value: AgentDatabaseValue, readChars: number): SharedTableCell {
  if (value === null) return null;
  if (typeof value === "string") return shortText(textForUser(value, readChars), SHARED_TABLE_READ_LIMITS.cellText);
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  return { bytes: value.blobBytes };
}

function fitRow(cells: SharedTableCell[], maxBytes: number): SharedTableCell[] {
  let fitted = cells;
  let limit: number = SHARED_TABLE_READ_LIMITS.cellText;
  while (limit > 0 && jsonBytes(fitted) > maxBytes) {
    limit = Math.floor(limit / 2);
    fitted = cells.map((cell) => (typeof cell === "string" ? shortText(cell, limit) : cell));
  }
  return fitted;
}

function quote(name: string): string {
  return name.replaceAll('"', '""');
}

class AgentTablesError extends Schema.TaggedError<AgentTablesError>()("AgentTablesError", { message: Schema.String }) {}

function tableIO<A>(operation: () => Promise<A>): Effect.Effect<A, AgentTablesError> {
  return Effect.tryPromise({
    try: operation,
    catch: (error) => new AgentTablesError({ message: error instanceof Error ? error.message : String(error) }),
  });
}
