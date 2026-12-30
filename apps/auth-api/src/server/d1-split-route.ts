import { Effect } from "effect";
import type { D1SplitMode } from "./d1-split-mode";
import { type CachedSplitTruth, splitPopTruthCache } from "./d1-split-pop-cache";
import { observedD1, replicaD1, setReplicaRoute } from "./observed-d1";

export type D1SplitTruth = "main" | "split";

const TRUTH_TTL_MS = 2_000;
const SETTLED_TRUTH_TTL_MS = 240_000;
const TRUTH_SETTLE_MARGIN_MS = 500;
export const D1_SPLIT_TRUTH_SETTLE_MS = TRUTH_TTL_MS + TRUTH_SETTLE_MARGIN_MS;
export const D1_SPLIT_SETTLED_TRUTH_SETTLE_MS = SETTLED_TRUTH_TTL_MS + TRUTH_SETTLE_MARGIN_MS;
const MOVED_TRIES = 8;
const MOVED_BASE_DELAY_MS = 100;
const MOVED_MAX_DELAY_MS = 2_000;
const CAUSE_DEPTH = 4;

type CachedTruth = CachedSplitTruth<D1SplitTruth>;

const popTruthCache = splitPopTruthCache({
  cacheName: "d1-split-truth",
  path: "/__openbot/d1-split-truth/v1/",
  splitTruth: "split",
  maxTtlMs: SETTLED_TRUTH_TTL_MS,
});

interface StateRow {
  readonly truth: string;
  readonly closed: number;
  readonly reverse: number;
  readonly hold: string | null;
  readonly updated_at: number;
  readonly synced_at: number | null;
}

const truthCache = new WeakMap<D1Database, CachedTruth>();
const truthGeneration = new WeakMap<D1Database, number>();
const sharedTruthCache = new Map<string, CachedTruth>();
let sharedTruthGeneration = 0;

function sharedTruthKey(prefix: string, version: string | undefined, mode: D1SplitMode): string | null {
  const id = version?.trim();
  return id ? `${prefix}:${id}:${mode}` : null;
}

export function clearD1SplitTruthCache(
  split: D1Database | undefined,
  prefix: string,
  version: string | undefined,
  mode: D1SplitMode,
): Effect.Effect<void> {
  const clearMemory = Effect.sync(() => {
    forgetD1SplitTruth(split);
  });
  const sharedKey = sharedTruthKey(prefix, version, mode);
  if (!sharedKey) return clearMemory;
  return clearMemory.pipe(
    Effect.andThen(Effect.promise(() => popTruthCache.delete(sharedKey))),
    Effect.andThen(clearMemory),
  );
}

function isMoved(error: unknown, moved: string): boolean {
  let current = error;
  for (let depth = 0; depth < CAUSE_DEPTH; depth += 1) {
    if (typeof current === "string") return current.includes(moved);
    if (!(current instanceof Error)) return false;
    if (current.message.includes(moved)) return true;
    current = current.cause;
  }
  return false;
}

function movedDelay(attempt: number): number {
  const ceiling = Math.min(MOVED_MAX_DELAY_MS, MOVED_BASE_DELAY_MS * 2 ** (attempt - 1));
  return ceiling / 2 + Math.random() * (ceiling / 2);
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function forgetD1SplitTruth(split: D1Database | undefined): void {
  if (!split) return;
  truthGeneration.set(split, (truthGeneration.get(split) ?? 0) + 1);
  truthCache.delete(split);
  sharedTruthGeneration += 1;
  sharedTruthCache.clear();
}

export function settledD1SplitTruth(split: D1Database, now = Date.now()): boolean {
  const cached = truthCache.get(split);
  return (
    cached !== undefined &&
    cached.truth === "split" &&
    cached.ttl === SETTLED_TRUTH_TTL_MS &&
    now >= cached.at &&
    now - cached.at < cached.ttl
  );
}

class D1SplitRoute {
  #truth: Promise<D1SplitTruth> | null = null;
  #truthAt = 0;
  readonly sharedKey: string | null;

  constructor(
    readonly prefix: string,
    readonly main: D1Database,
    readonly split: D1Database,
    readonly splitSource: D1Database,
    readonly mode: D1SplitMode,
    version?: string,
  ) {
    this.sharedKey = sharedTruthKey(prefix, version, mode);
  }

  get fallback(): D1SplitTruth | null {
    return this.mode === "write" ? null : "main";
  }

  #settled(row: StateRow | null): boolean {
    return (
      this.mode === "write" &&
      row !== null &&
      row.truth === this.prefix &&
      row.closed === 0 &&
      row.reverse === 1 &&
      row.hold === null &&
      row.synced_at !== null &&
      row.updated_at <= row.synced_at
    );
  }

  async #readStateRow(fresh: boolean): Promise<StateRow | null> {
    const sql = `SELECT truth, closed, reverse, hold, updated_at, synced_at FROM ${this.prefix}_d1_state WHERE id = 1`;
    if (!fresh && this.mode === "write") {
      const replica = await this.splitSource.withSession("first-unconstrained").prepare(sql).first<StateRow>();
      if (this.#settled(replica)) return replica;
    }
    return this.splitSource.prepare(sql).first<StateRow>();
  }

  async #read(fresh: boolean): Promise<D1SplitTruth> {
    const key = this.splitSource;
    const sharedKey = this.sharedKey;
    const generation = sharedKey ? sharedTruthGeneration : (truthGeneration.get(key) ?? 0);
    const store = (entry: CachedTruth) => {
      if (sharedKey) {
        if (sharedTruthGeneration === generation) {
          sharedTruthCache.set(sharedKey, entry);
          truthCache.set(key, entry);
        }
        return;
      }
      if ((truthGeneration.get(key) ?? 0) === generation) truthCache.set(key, entry);
    };
    if (!fresh) {
      const cached = sharedKey ? sharedTruthCache.get(sharedKey) : truthCache.get(key);
      if (cached && Date.now() - cached.at < cached.ttl) {
        if (sharedKey) truthCache.set(key, cached);
        return cached.truth;
      }
      if (sharedKey) {
        const pop = await popTruthCache.read(sharedKey);
        if (pop) {
          store(pop);
          return pop.truth;
        }
      }
    }
    try {
      const row = await this.#readStateRow(fresh);
      const truth: D1SplitTruth = row?.truth === this.prefix ? "split" : "main";
      const ttl = this.#settled(row) ? SETTLED_TRUTH_TTL_MS : TRUTH_TTL_MS;
      const entry: CachedTruth = { truth, at: Date.now(), ttl };
      store(entry);
      if (sharedKey && sharedTruthGeneration === generation) await popTruthCache.write(sharedKey, entry);
      return truth;
    } catch (error) {
      if (sharedKey) sharedTruthCache.delete(sharedKey);
      truthCache.delete(key);
      const fallback = this.fallback;
      if (fallback === null || !(await this.#mainOpen())) throw error;
      store({ truth: fallback, at: Date.now(), ttl: TRUTH_TTL_MS });
      return fallback;
    }
  }

  async #mainOpen(): Promise<boolean> {
    try {
      const row = await this.main
        .prepare(`SELECT closed FROM ${this.prefix}_d1_capture WHERE id = 1`)
        .first<{ closed: number }>();
      return row?.closed !== 1;
    } catch {
      return false;
    }
  }

  #current(fresh: boolean): Promise<D1SplitTruth> {
    if (!fresh && this.#truth && Date.now() - this.#truthAt < TRUTH_TTL_MS) return this.#truth;
    const truth = this.#read(fresh);
    this.#truth = truth;
    this.#truthAt = Date.now();
    truth.catch(() => {
      if (this.#truth === truth) this.#truth = null;
    });
    return truth;
  }

  async #moved(truth: Promise<D1SplitTruth>): Promise<void> {
    if (this.#truth === truth) this.#truth = null;
    forgetD1SplitTruth(this.splitSource);
    if (this.sharedKey) {
      await popTruthCache.delete(this.sharedKey);
      forgetD1SplitTruth(this.splitSource);
    }
  }

  async run<T>(call: (truth: D1SplitTruth) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      const pending = this.#current(attempt > 1);
      const truth = await pending;
      try {
        return await call(truth);
      } catch (error) {
        if (!isMoved(error, `${this.prefix}_d1_moved`) || attempt >= MOVED_TRIES) throw error;
        await this.#moved(pending);
        await wait(movedDelay(attempt));
      }
    }
  }
}

type RouteTarget = D1Database | D1DatabaseSession;

class RoutedStatement implements D1PreparedStatement {
  constructor(
    readonly route: D1SplitRoute,
    readonly target: (truth: D1SplitTruth) => RouteTarget,
    readonly query: string,
    readonly values: readonly unknown[] | null,
  ) {}

  on(target: RouteTarget): D1PreparedStatement {
    const statement = target.prepare(this.query);
    return this.values === null ? statement : statement.bind(...this.values);
  }

  #statement(truth: D1SplitTruth): D1PreparedStatement {
    return this.on(this.target(truth));
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new RoutedStatement(this.route, this.target, this.query, values);
  }

  first<T>(column?: string): Promise<T | null> {
    return this.route.run((truth) =>
      column === undefined ? this.#statement(truth).first<T>() : this.#statement(truth).first<T>(column),
    );
  }

  run<T>(): Promise<D1Result<T>> {
    return this.route.run((truth) => this.#statement(truth).run<T>());
  }

  all<T>(): Promise<D1Result<T>> {
    return this.route.run((truth) => this.#statement(truth).all<T>());
  }

  raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<[string[], ...T[]] | T[]> {
    if (options?.columnNames) return this.route.run((truth) => this.#statement(truth).raw<T>({ columnNames: true }));
    return this.route.run((truth) => this.#statement(truth).raw<T>());
  }
}

function routedBatch<T>(
  route: D1SplitRoute,
  target: (truth: D1SplitTruth) => RouteTarget,
  statements: D1PreparedStatement[],
): Promise<D1Result<T>[]> {
  return route.run((truth) => {
    const chosen = target(truth);
    if (truth === "split" && !statements.every((statement) => statement instanceof RoutedStatement)) {
      return Promise.reject(new Error(`${route.prefix}_d1_mixed_batch`));
    }
    return chosen.batch<T>(
      statements.map((statement) => (statement instanceof RoutedStatement ? statement.on(chosen) : statement)),
    );
  });
}

class RoutedSession implements D1DatabaseSession {
  readonly #sessions = new Map<D1SplitTruth, RouteTarget>();
  #last: D1SplitTruth | null = null;

  constructor(
    readonly route: D1SplitRoute,
    readonly open: (truth: D1SplitTruth) => RouteTarget,
  ) {}

  readonly #target = (truth: D1SplitTruth): RouteTarget => {
    this.#last = truth;
    const known = this.#sessions.get(truth);
    if (known) return known;
    const session = this.open(truth);
    this.#sessions.set(truth, session);
    return session;
  };

  prepare(query: string): D1PreparedStatement {
    return new RoutedStatement(this.route, this.#target, query, null);
  }

  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    return routedBatch(this.route, this.#target, statements);
  }

  getBookmark(): D1SessionBookmark | null {
    const session = this.#last ? this.#sessions.get(this.#last) : undefined;
    return session && "getBookmark" in session ? session.getBookmark() : null;
  }
}

class RoutedDatabase implements D1Database {
  constructor(
    readonly route: D1SplitRoute,
    readonly target: (truth: D1SplitTruth) => D1Database,
  ) {}

  prepare(query: string): D1PreparedStatement {
    return new RoutedStatement(this.route, this.target, query, null);
  }

  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    return routedBatch(this.route, this.target, statements);
  }

  exec(query: string): Promise<D1ExecResult> {
    return this.route.run((truth) => this.target(truth).exec(query));
  }

  withSession(constraintOrBookmark?: D1SessionBookmark | D1SessionConstraint): D1DatabaseSession {
    return new RoutedSession(this.route, (truth) =>
      constraintOrBookmark === "first-unconstrained"
        ? replicaD1(this.target(truth))
        : this.target(truth).withSession(constraintOrBookmark),
    );
  }

  dump(): Promise<ArrayBuffer> {
    return this.route.run((truth) => this.target(truth).dump());
  }
}

export function routedD1Split(
  prefix: string,
  main: D1Database,
  split: D1Database,
  mode: D1SplitMode,
  version?: string,
): D1Database {
  const route = new D1SplitRoute(prefix, main, observedD1(split), split, mode, version);
  const primary = (truth: D1SplitTruth) => (truth === "split" ? route.split : route.main);
  const routed = new RoutedDatabase(route, primary);
  const replica = new RoutedDatabase(route, (truth) => replicaD1(primary(truth)));
  setReplicaRoute(routed, replica);
  return routed;
}
