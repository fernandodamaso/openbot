import type { DatabaseSync } from "node:sqlite";
import { sqliteD1 } from "./sqlite-d1";

export interface SessionModule {
  withD1RequestSession(
    request: Request,
    source: D1Database,
    handle: () => Promise<Response>,
    host?: D1Database,
  ): Promise<Response>;
}

export const owner = {
  id: "owner",
  email: "owner@owner.test",
  name: "Owner",
  avatarUrl: null,
  analyticsEnabled: null,
  chatColor: null,
};

export function failureOf(cause: unknown): string {
  const text = JSON.stringify(cause);
  const code = /"code":"([^"]+)"/u.exec(text);
  return code?.[1] ?? text.slice(0, 300);
}

export function recordedD1(database: DatabaseSync, label: string, log: string[]): D1Database {
  const base = sqliteD1(database);
  const sources = new WeakMap<D1PreparedStatement, { readonly query: string; readonly source: D1PreparedStatement }>();
  const record = (route: string, query: string) => {
    log.push(`${label} ${route}: ${query.replace(/\s+/gu, " ").trim()}`);
  };
  const wrap = (route: string, query: string, source: D1PreparedStatement): D1PreparedStatement => {
    const wrapped: D1PreparedStatement = {
      bind: (...values: unknown[]) => wrap(route, query, source.bind(...values)),
      async first<T>(column?: string): Promise<T | null> {
        record(route, query);
        return column === undefined ? source.first<T>() : source.first<T>(column);
      },
      async all<T>(): Promise<D1Result<T>> {
        record(route, query);
        return source.all<T>();
      },
      async run<T>(): Promise<D1Result<T>> {
        record(route, query);
        return source.run<T>();
      },
      raw: () => {
        throw new Error("Unused raw");
      },
    };
    sources.set(wrapped, { query, source });
    return wrapped;
  };
  const batch = <T>(route: string, statements: D1PreparedStatement[]) =>
    base.batch<T>(
      statements.map((statement) => {
        const entry = sources.get(statement);
        if (!entry) throw new Error("A batch statement is not from this database.");
        record(`${route} batch`, entry.query);
        return entry.source;
      }),
    );
  const routed = (route: string) => ({
    prepare: (query: string) => wrap(route, query, base.prepare(query)),
    batch: <T>(statements: D1PreparedStatement[]) => batch<T>(route, statements),
  });
  const primary = routed("primary");
  return {
    prepare: primary.prepare,
    batch: primary.batch,
    exec: (query) => base.exec(query),
    dump: () => base.dump(),
    withSession: (constraint) => ({ ...routed(`session ${String(constraint)}`), getBookmark: () => null }),
  };
}
