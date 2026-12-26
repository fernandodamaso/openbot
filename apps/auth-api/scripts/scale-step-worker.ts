import { env, waitUntil, withEnv } from "cloudflare:workers";
import { AsyncLocalStorage } from "node:async_hooks";
import "../src/routes/v1/auth/access-token";
import "../src/routes/v1/me";
import "../src/routes/v1/me/credits/index";
import "../src/routes/v1/me/credits/activity";
import "../src/routes/v2/remote/hosts/index";
import "../src/routes/v2/remote/hosts/$hostId/ticket";
import "../src/routes/v2/remote/sessions/$sessionId/ticket";
import {
  AUTH_EVENT_STORE_HEADER,
  AUTH_EVENT_STORE_VERSION,
  AUTH_EVENT_STORED_HEADER,
} from "@openbot/contracts/signal-protocol/auth-events";
import { AccountLive } from "../src/server/account-live-object";
import { ApnsProviderToken } from "../src/server/apns-provider-token-object";
import { installBillingCopyNotice } from "../src/server/billing-copy";
import { setD1SplitDefer } from "../src/server/d1-split-mode";
import { HostCopySink } from "../src/server/host-copy-sink-object";
import { HostState } from "../src/server/host-state-object";
import { TruthCounterSink } from "../src/server/truth-counter-sink-object";
import { requireWorkerBindings, type WorkerBindings } from "../src/server/types";
import { createWorkerHandler } from "../src/server/worker-handler";
import { CountedStatement, countedNamespace } from "./counted-bindings";
import { shimRouteHandler } from "./file-route-shim";

const SCALE_ROUTE_HEADER = "X-Scale-Step-Route";
const OBJECTS_BUCKET = "objects";
const STATEMENT_KEY_LENGTH = 160;

export type D1Name = "main" | "billing" | "hosts";
export type D1Session = "raw" | "first-primary" | "first-unconstrained" | "bookmark";
export type D1Access = "read" | "write";
export type QueryOrigin = "worker" | "object";

interface QueryTarget {
  readonly db: D1Name;
  readonly origin: QueryOrigin;
}

export interface D1CountRow {
  readonly route: string;
  readonly db: D1Name;
  readonly session: D1Session;
  readonly access: D1Access;
  readonly origin: QueryOrigin;
  readonly count: number;
}

export interface StatementCountRow {
  readonly route: string;
  readonly db: D1Name;
  readonly session: D1Session;
  readonly access: D1Access;
  readonly origin: QueryOrigin;
  readonly statement: string;
  readonly count: number;
}

export interface ObjectCountRow {
  readonly route: string;
  readonly call: string;
  readonly count: number;
}

export interface OutboundCountRow {
  readonly route: string;
  readonly host: string;
  readonly count: number;
}

export interface ScaleCounts {
  readonly requests: Record<string, number>;
  readonly d1: D1CountRow[];
  readonly statements: StatementCountRow[];
  readonly objects: ObjectCountRow[];
  readonly outbound: OutboundCountRow[];
  readonly loggedErrors: Record<string, number>;
  readonly objectInstances: number;
}

interface FileRoute {
  readonly method: string;
  readonly path: string;
  readonly pattern: RegExp;
  readonly params: readonly string[];
}

const FILE_ROUTES: readonly FileRoute[] = [
  { method: "POST", path: "/v1/auth/access-token", pattern: /^\/v1\/auth\/access-token$/u, params: [] },
  { method: "GET", path: "/v1/me", pattern: /^\/v1\/me$/u, params: [] },
  { method: "GET", path: "/v1/me/credits/", pattern: /^\/v1\/me\/credits\/?$/u, params: [] },
  { method: "GET", path: "/v1/me/credits/activity", pattern: /^\/v1\/me\/credits\/activity$/u, params: [] },
  { method: "GET", path: "/v2/remote/hosts/", pattern: /^\/v2\/remote\/hosts\/?$/u, params: [] },
  {
    method: "POST",
    path: "/v2/remote/hosts/$hostId/ticket",
    pattern: /^\/v2\/remote\/hosts\/([^/]+)\/ticket$/u,
    params: ["hostId"],
  },
  {
    method: "POST",
    path: "/v2/remote/sessions/$sessionId/ticket",
    pattern: /^\/v2\/remote\/sessions\/([^/]+)\/ticket$/u,
    params: ["sessionId"],
  },
];

const CONTROL_BUCKET = "control";
const WRITE_KEYWORDS = /\b(?:INSERT|UPDATE|DELETE|REPLACE|UPSERT|CREATE|DROP|ALTER)\b/iu;
const READ_START = /^\s*(?:SELECT|WITH|PRAGMA|EXPLAIN)\b/iu;

const routes = new AsyncLocalStorage<string>();
const d1Counts = new Map<string, D1CountRow>();
const statementCounts = new Map<string, StatementCountRow>();
const objectCounts = new Map<string, ObjectCountRow>();
const outboundCounts = new Map<string, OutboundCountRow>();
const loggedErrors = new Map<string, number>();
const objectInstances = { count: 0 };
const requestCounts = new Map<string, number>();
const countedEnvs: Record<QueryOrigin, WeakMap<object, WorkerBindings>> = {
  worker: new WeakMap(),
  object: new WeakMap(),
};

function currentRoute(): string {
  return routes.getStore() ?? OBJECTS_BUCKET;
}

function queryAccess(sql: string): D1Access {
  return READ_START.test(sql) && !WRITE_KEYWORDS.test(sql) ? "read" : "write";
}

function noteQuery(target: QueryTarget, session: D1Session, sql: string): void {
  const route = currentRoute();
  if (route === CONTROL_BUCKET) return;
  const access = queryAccess(sql);
  const { db, origin } = target;
  const key = `${route}|${db}|${session}|${access}|${origin}`;
  const known = d1Counts.get(key);
  d1Counts.set(key, { route, db, session, access, origin, count: (known?.count ?? 0) + 1 });
  const statement = statementKey(sql);
  const statementKeyed = `${key}|${statement}`;
  const counted = statementCounts.get(statementKeyed);
  statementCounts.set(statementKeyed, {
    route,
    db,
    session,
    access,
    origin,
    statement,
    count: (counted?.count ?? 0) + 1,
  });
}

function statementKey(sql: string): string {
  return sql.replace(/\s+/gu, " ").trim().slice(0, STATEMENT_KEY_LENGTH);
}

function objectNote(binding: string) {
  return (method: string): void => {
    const route = currentRoute();
    if (route === CONTROL_BUCKET) return;
    const call = `${binding}.${method}`;
    const key = `${route}|${call}`;
    objectCounts.set(key, { route, call, count: (objectCounts.get(key)?.count ?? 0) + 1 });
  };
}

const SIGNAL_AUTH_EVENTS_PATH = "/internal/auth-events";

function storesAuthEvent(url: URL, input: RequestInfo | URL, init: RequestInit | undefined): boolean {
  if (url.pathname !== SIGNAL_AUTH_EVENTS_PATH) return false;
  const request = input instanceof Request ? input : null;
  const method = init?.method ?? request?.method ?? "GET";
  const headers = new Headers(init?.headers ?? request?.headers);
  return method === "POST" && headers.get(AUTH_EVENT_STORE_HEADER) === AUTH_EVENT_STORE_VERSION;
}

function blockedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const host = url.host;
  const route = currentRoute();
  const stored = storesAuthEvent(url, input, init);
  const target = stored ? `${host} stored auth event` : host;
  const key = `${route}|${target}`;
  outboundCounts.set(key, { route, host: target, count: (outboundCounts.get(key)?.count ?? 0) + 1 });
  if (stored) {
    return Promise.resolve(
      new Response(null, { status: 204, headers: { [AUTH_EVENT_STORED_HEADER]: AUTH_EVENT_STORE_VERSION } }),
    );
  }
  return Promise.reject(new TypeError(`The scale step test blocks outbound fetch to ${host}.`));
}

const writeError = console.error.bind(console);
console.error = (...values: unknown[]) => {
  const route = currentRoute();
  loggedErrors.set(route, (loggedErrors.get(route) ?? 0) + 1);
  writeError(...values);
};

Object.defineProperty(globalThis, "fetch", { value: blockedFetch, writable: true, configurable: true });

function sessionLabel(
  constraint: D1SessionConstraint | D1SessionBookmark | undefined,
): "first-primary" | "first-unconstrained" | "bookmark" {
  if (constraint === "first-primary") return "first-primary";
  if (constraint === undefined || constraint === "first-unconstrained") return "first-unconstrained";
  return "bookmark";
}

function sourceStatement(statement: D1PreparedStatement): D1PreparedStatement {
  return statement instanceof CountedStatement ? statement.source : statement;
}

function countedBatch(db: QueryTarget, session: D1Session, statements: D1PreparedStatement[]): void {
  for (const statement of statements) {
    noteQuery(db, session, statement instanceof CountedStatement ? statement.sql : "");
  }
}

function countedPrepare(db: QueryTarget, session: D1Session, target: { prepare(query: string): D1PreparedStatement }) {
  return (query: string): D1PreparedStatement =>
    new CountedStatement(target.prepare(query), query, () => noteQuery(db, session, query));
}

function countedSession(db: QueryTarget, source: D1DatabaseSession, session: D1Session): D1DatabaseSession {
  return {
    prepare: countedPrepare(db, session, source),
    batch: <T = unknown>(statements: D1PreparedStatement[]) => {
      countedBatch(db, session, statements);
      return source.batch<T>(statements.map(sourceStatement));
    },
    getBookmark: () => source.getBookmark(),
  };
}

function countedDatabase(db: QueryTarget, source: D1Database): D1Database {
  return {
    prepare: countedPrepare(db, "raw", source),
    batch: <T = unknown>(statements: D1PreparedStatement[]) => {
      countedBatch(db, "raw", statements);
      return source.batch<T>(statements.map(sourceStatement));
    },
    exec: (query: string) => {
      noteQuery(db, "raw", query);
      return source.exec(query);
    },
    withSession: (constraint) => countedSession(db, source.withSession(constraint), sessionLabel(constraint)),
    dump: () => source.dump(),
  };
}

function countedEnv(source: WorkerBindings, origin: QueryOrigin): WorkerBindings {
  const known = countedEnvs[origin].get(source);
  if (known) return known;
  const counted: WorkerBindings = {
    ...source,
    DB: countedDatabase({ db: "main", origin }, source.DB),
    ...(source.BILLING_DB && { BILLING_DB: countedDatabase({ db: "billing", origin }, source.BILLING_DB) }),
    ...(source.HOST_DB && { HOST_DB: countedDatabase({ db: "hosts", origin }, source.HOST_DB) }),
    ...(source.HOST_STATE && { HOST_STATE: countedNamespace(source.HOST_STATE, objectNote("HostState")) }),
    ...(source.ACCOUNT_LIVE && { ACCOUNT_LIVE: countedNamespace(source.ACCOUNT_LIVE, objectNote("AccountLive")) }),
    ...(source.APNS_PROVIDER_TOKEN && {
      APNS_PROVIDER_TOKEN: countedNamespace(source.APNS_PROVIDER_TOKEN, objectNote("ApnsProviderToken")),
    }),
    ...(source.TRUTH_COUNTERS && {
      TRUTH_COUNTERS: countedNamespace(source.TRUTH_COUNTERS, objectNote("TruthCounterSink")),
    }),
    ...(source.HOST_COPY_SINK && {
      HOST_COPY_SINK: countedNamespace(source.HOST_COPY_SINK, objectNote("HostCopySink")),
    }),
  };
  countedEnvs[origin].set(source, counted);
  return counted;
}

function offlineHost(ctx: DurableObjectState): DurableObjectState {
  ctx.storage.sql.exec(
    "CREATE TABLE IF NOT EXISTS host_presence (slot INTEGER PRIMARY KEY CHECK (slot = 1), offline_at INTEGER NOT NULL)",
  );
  ctx.storage.sql.exec("INSERT OR IGNORE INTO host_presence(slot, offline_at) VALUES (1, ?)", Date.now());
  return ctx;
}

export class ScaleHostState extends HostState {
  constructor(ctx: DurableObjectState, source: WorkerBindings) {
    super(offlineHost(ctx), countedEnv(source, "object"));
    objectInstances.count += 1;
  }
}

export class ScaleAccountLive extends AccountLive {
  constructor(ctx: DurableObjectState, source: WorkerBindings) {
    super(ctx, countedEnv(source, "object"));
    objectInstances.count += 1;
  }
}

export class ScaleApnsProviderToken extends ApnsProviderToken {
  constructor(ctx: DurableObjectState, source: WorkerBindings) {
    super(ctx, countedEnv(source, "object"));
    objectInstances.count += 1;
  }
}

export class ScaleTruthCounterSink extends TruthCounterSink {
  constructor(ctx: DurableObjectState, source: WorkerBindings) {
    super(ctx, countedEnv(source, "object"));
    objectInstances.count += 1;
  }
}

export class ScaleHostCopySink extends HostCopySink {
  constructor(ctx: DurableObjectState, source: WorkerBindings) {
    super(ctx, countedEnv(source, "object"));
    objectInstances.count += 1;
  }
}

function routeResponse(request: Request): Response | Promise<Response> {
  const url = new URL(request.url);
  for (const route of FILE_ROUTES) {
    const match = route.pattern.exec(url.pathname);
    if (!match || route.method !== request.method) continue;
    const handler = shimRouteHandler(route.method, route.path);
    if (!handler) throw new Error(`No handler for ${route.method} ${route.path}.`);
    const params = Object.fromEntries(
      route.params.map((name, index) => [name, decodeURIComponent(match[index + 1] ?? "")]),
    );
    return handler({ request, params });
  }
  return new Response(null, { status: 404 });
}

const app = createWorkerHandler(routeResponse);

setD1SplitDefer(waitUntil);
installBillingCopyNotice(() => requireWorkerBindings(env), waitUntil);

function snapshot(): ScaleCounts {
  return {
    requests: Object.fromEntries(requestCounts),
    d1: [...d1Counts.values()],
    statements: [...statementCounts.values()],
    objects: [...objectCounts.values()],
    outbound: [...outboundCounts.values()],
    loggedErrors: Object.fromEntries(loggedErrors),
    objectInstances: objectInstances.count,
  };
}

function control(path: string): Response {
  if (path === "/__scale/counts") return Response.json(snapshot());
  if (path === "/__scale/reset") {
    d1Counts.clear();
    statementCounts.clear();
    objectCounts.clear();
    outboundCounts.clear();
    loggedErrors.clear();
    requestCounts.clear();
    return Response.json(snapshot());
  }
  return new Response(null, { status: 404 });
}

async function countedFetch(request: Request, counted: WorkerBindings, context: ExecutionContext): Promise<Response> {
  const response = await withEnv(counted, () => app.fetch(request, counted, context));
  if (response instanceof Response) return response;
  throw new Error("The handler did not return a response.");
}

export default {
  async fetch(request: Request, source: WorkerBindings, context: ExecutionContext): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/__scale/")) return routes.run(CONTROL_BUCKET, () => control(path));
    const route = request.headers.get(SCALE_ROUTE_HEADER) ?? "other";
    requestCounts.set(route, (requestCounts.get(route) ?? 0) + 1);
    return routes.run(route, () => countedFetch(request, countedEnv(source, "worker"), context));
  },
};
