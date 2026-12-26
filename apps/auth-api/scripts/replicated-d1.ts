import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { migratedDatabase } from "../test/sqlite-d1";
import { sqliteD1 } from "./sqlite-d1";

export const WRITE_SQL = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/iu;

export type Instance = "primary" | "replica";
type Advance = (instance: Instance) => void;
type Pick = (write: boolean) => Instance;

interface D1Hooks {
  record(instance: Instance, write: boolean, sql: string): void;
  gate?(sql: string, values: readonly SQLInputValue[]): Promise<void> | undefined;
  batch?: D1Database["batch"];
  opened?(constraint: string): void;
  written?(sql: string, values: SQLInputValue[]): void;
  reached?(bookmark: string): void;
  firstPrimaryOnce?: boolean;
}

export function bookmarkAt(version: number): string {
  return `${version.toString(16).padStart(8, "0")}-00000000-00000000-${"0".repeat(32)}`;
}

export function versionOf(bookmark: string): number {
  return Number.parseInt(bookmark.slice(0, 8), 16);
}

function sqlValue(value: unknown): SQLInputValue {
  if (value === null || typeof value === "string" || typeof value === "number") return value;
  throw new Error("Invalid binding");
}

export class ReplicatedWorld {
  readonly primary: DatabaseSync;
  readonly replica: DatabaseSync;
  primaryVersion: number;
  replicaVersion: number;

  constructor(create: () => DatabaseSync = migratedDatabase, version = 1) {
    this.primary = create();
    this.replica = create();
    this.primaryVersion = version;
    this.replicaVersion = version;
  }

  both(sql: string, ...values: SQLInputValue[]): void {
    this.primary.prepare(sql).run(...values);
    this.replica.prepare(sql).run(...values);
  }

  primaryOnly(sql: string, ...values: SQLInputValue[]): void {
    this.primary.prepare(sql).run(...values);
    this.primaryVersion += 1;
  }

  replicaOnly(sql: string, ...values: SQLInputValue[]): void {
    this.replica.prepare(sql).run(...values);
  }
}

export function replicatedD1(world: () => ReplicatedWorld, hooks: D1Hooks): D1Database {
  const statement = (sql: string, values: SQLInputValue[], pick: Pick, advance: Advance): D1PreparedStatement => {
    const execute = async <T>(call: (prepared: D1PreparedStatement) => Promise<T>): Promise<T> => {
      if (hooks.gate) await hooks.gate(sql, values);
      const write = WRITE_SQL.test(sql);
      const instance = pick(write);
      hooks.record(instance, write, sql);
      const result = await call(
        sqliteD1(world()[instance])
          .prepare(sql)
          .bind(...values),
      );
      if (write) {
        world().primaryVersion += 1;
        hooks.written?.(sql, values);
      }
      advance(instance);
      return result;
    };
    return {
      bind: (...input: unknown[]) => statement(sql, input.map(sqlValue), pick, advance),
      first<T>(column?: string): Promise<T | null> {
        return execute((prepared) => (column === undefined ? prepared.first<T>() : prepared.first<T>(column)));
      },
      all: <T>() => execute((prepared) => prepared.all<T>()),
      run: <T>() => execute((prepared) => prepared.run<T>()),
      raw: () => {
        throw new Error("Unused raw");
      },
    };
  };
  const batch =
    hooks.batch ?? (<T>(statements: D1PreparedStatement[]) => Promise.all(statements.map((entry) => entry.all<T>())));
  const session = (constraint: string): D1DatabaseSession => {
    hooks.opened?.(constraint);
    let bookmark: string | null = constraint.startsWith("first-") ? null : constraint;
    let first = true;
    const pick = (write: boolean): Instance => {
      const onPrimary = constraint === "first-primary" && (first || !hooks.firstPrimaryOnce);
      first = false;
      if (write || onPrimary) return "primary";
      if (bookmark === null) return "replica";
      return world().replicaVersion >= versionOf(bookmark) ? "replica" : "primary";
    };
    const advance = (instance: Instance) => {
      const reached = bookmarkAt(instance === "primary" ? world().primaryVersion : world().replicaVersion);
      hooks.reached?.(reached);
      if (bookmark === null || reached > bookmark) bookmark = reached;
    };
    return { prepare: (sql) => statement(sql, [], pick, advance), batch, getBookmark: () => bookmark };
  };
  return {
    prepare: (sql) =>
      statement(
        sql,
        [],
        () => "primary",
        () => undefined,
      ),
    batch,
    exec: () => Promise.reject(new Error("Unused")),
    withSession: (constraint) => session(constraint ?? "first-unconstrained"),
    dump: () => Promise.reject(new Error("Unused")),
  };
}

export interface RequestRoute {
  readonly request: string;
  readonly sql: string;
  readonly instance: Instance;
  readonly write: boolean;
}

export class RequestReplicatedD1 extends ReplicatedWorld {
  readonly routes: RequestRoute[] = [];
  readonly sessions: { readonly request: string; readonly start: string }[] = [];
  readonly issued = new Set<string>();
  readonly #pending: { sql: string; values: SQLInputValue[] }[] = [];
  #request = "outside";

  get primaryBookmark(): string {
    return bookmarkAt(this.primaryVersion);
  }

  forRequest(name: string): void {
    this.#request = name;
  }

  routesOf(name: string): RequestRoute[] {
    return this.routes.filter((route) => route.request === name);
  }

  sessionsOf(name: string): string[] {
    return this.sessions.filter((session) => session.request === name).map((session) => session.start);
  }

  syncReplica(): void {
    for (const write of this.#pending.splice(0)) this.replica.prepare(write.sql).run(...write.values);
    this.replicaVersion = this.primaryVersion;
  }

  database(): D1Database {
    return replicatedD1(() => this, {
      opened: (start) => {
        this.sessions.push({ request: this.#request, start });
      },
      record: (instance, write, sql) => {
        this.routes.push({ request: this.#request, sql: sql.trim().slice(0, 40), instance, write });
      },
      written: (sql, values) => {
        this.#pending.push({ sql, values });
      },
      reached: (bookmark) => {
        this.issued.add(bookmark);
      },
      firstPrimaryOnce: true,
    });
  }
}
