import { join, resolve } from "node:path";
import { ACCOUNT_BOOKMARK_HEADER } from "@openbot/contracts/account-bookmark";
import { Effect, Schema } from "effect";
import { issueAccessToken } from "../src/server/access-tokens";
import { HOST_D1_TABLES } from "../src/server/host-d1-tables";
import { createChecks, reportChecks } from "./e2e-checks";
import { bookmarkAt, type Instance, ReplicatedWorld, replicatedD1 } from "./replicated-d1";
import { ticketKeys, tokenHash } from "./test-keys";
import { type LoadedRoute, mockWorkerModules, type RouteHandler } from "./worker-modules";

const ROOT = resolve(import.meta.dirname, "../../..");
const OUT = join(ROOT, ".openbot-build", "session-ticket-replica-e2e");
const API = "https://account.openbot.test";
const NOW = Date.now();
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const TOKEN = "browser-session-token-0001";
const OTHER_TOKEN = "browser-session-token-0002";
let accountToken = TOKEN;
let accountCount = 0;
const SESSION = "remote-session-1";
const HOST_TABLE = new RegExp(`\\b(?:${HOST_D1_TABLES.map((table) => table.name).join("|")})\\b`, "u");
const CLIENT_KEY = "client-public-key-0001";
const ACCESS_TOKEN_SECRET = "session-ticket-replica-e2e-access-secret";

const { checks, check } = createChecks();

interface Query {
  instance: Instance;
  write: boolean;
  change: boolean;
  host: boolean;
  sql: string;
}

class World extends ReplicatedWorld {
  readonly queries: Query[] = [];
}

let world = new World();

const DB = replicatedD1(() => world, {
  record: (instance, write, sql) =>
    world.queries.push({
      instance,
      write,
      change: sql.includes("auth_session_changes"),
      host: HOST_TABLE.test(sql),
      sql: sql.trim().replace(/\s+/gu, " ").slice(0, 60),
    }),
});

const bucket = {
  get: async () => null,
  put: async () => null,
  delete: async () => undefined,
};
const limiter = { limit: async () => ({ success: true }) };
const extensionTickets: { keys: string[]; failing: boolean } = { keys: [], failing: false };
const extensionLimiter = {
  limit: async ({ key }: { key: string }) => {
    if (extensionTickets.failing) throw new Error("The limiter is not available");
    extensionTickets.keys.push(key);
    return { success: extensionTickets.keys.filter((used) => used === key).length <= 10 };
  },
};
const env = {
  DB,
  AVATARS: bucket,
  SKILLS: bucket,
  SITES: bucket,
  MARKETPLACE_INGRESS_RATE_LIMITER: limiter,
  MARKETPLACE_MUTATION_RATE_LIMITER: limiter,
  MARKETPLACE_UPLOAD_RATE_LIMITER: limiter,
  SITE_REPORT_RATE_LIMITER: limiter,
  GITHUB_TOKEN_RATE_LIMITER: limiter,
  EXTENSION_TICKET_RATE_LIMITER: extensionLimiter,
  AUTH_EXPOSE_DEVELOPMENT_CODE: "true",
  SITE_REPORT_HASH_SECRET: ACCESS_TOKEN_SECRET,
  REMOTE_SIGNAL_URL: "wss://signal.openbot.test",
  ...(await ticketKeys()),
};

mockWorkerModules({ env, waitUntil: (promise: Promise<unknown>) => void promise.catch(() => undefined) });

const SRC = join(ROOT, "apps", "auth-api", "src");
const v2Ticket: LoadedRoute = await import(join(SRC, "routes/v2/remote/sessions/$sessionId/ticket.ts"));
const browser: LoadedRoute = await import(join(SRC, "routes/api/browser/$.ts"));
const me: LoadedRoute = await import(join(SRC, "routes/v1/me.ts"));
const { createWorkerHandler } = await import(join(SRC, "server/worker-handler.ts"));

async function accessToken(session: { sessionId: string; userId: string }, issuedAt = NOW): Promise<string> {
  const issued = await Effect.runPromise(
    issueAccessToken(ACCESS_TOKEN_SECRET, { ...session, expiresAt: NOW + DAY_MS }, issuedAt),
  );
  return issued.accessToken;
}

function handlerOf(route: LoadedRoute, method: string): RouteHandler {
  const handler = route.Route.options.server.handlers[method];
  if (!handler) throw new Error(`Missing ${method} handler`);
  return handler;
}

const app = createWorkerHandler((request: Request) => {
  const url = new URL(request.url);
  const ticket = /^\/v2\/remote\/sessions\/([^/]+)\/ticket$/u.exec(url.pathname);
  if (ticket?.[1] && request.method === "POST")
    return handlerOf(v2Ticket, "POST")({ request, params: { sessionId: decodeURIComponent(ticket[1]) } });
  if (url.pathname.startsWith("/api/browser/")) return handlerOf(browser, "ANY")({ request, params: {} });
  if (url.pathname === "/v1/me" && request.method === "GET") return handlerOf(me, "GET")({ request, params: {} });
  return new Response("not found", { status: 404 });
});

interface Outcome {
  status: number;
  code: string | null;
  claims: TicketClaims | null;
  user: string | null;
  name: string | null;
  bookmark: string | null;
  retryAfter: string | null;
  queries: {
    primaryReads: number;
    replicaReads: number;
    hostPrimaryReads: number;
    hostReplicaReads: number;
    primaryWrites: number;
    changeReads: number;
    tables: string[];
  };
}

const Claims = Schema.Struct({
  sessionId: Schema.String,
  hostId: Schema.String,
  userId: Schema.String,
  membershipId: Schema.String,
  role: Schema.String,
  authEpoch: Schema.Number,
  sessionExpiresAt: Schema.Number,
  clientPublicKey: Schema.optional(Schema.String),
  signal: Schema.optional(Schema.String),
});
const Body = Schema.Struct({
  error: Schema.optional(Schema.Struct({ code: Schema.String })),
  ticket: Schema.optional(Schema.String),
  user: Schema.optional(Schema.Struct({ id: Schema.String, name: Schema.NullOr(Schema.String) })),
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.NullOr(Schema.String)),
});

type TicketClaims = Omit<typeof Claims.Type, "sessionExpiresAt"> & { sessionExpiresAtMatches: boolean };

function ticketClaims(ticket: string | undefined): TicketClaims | null {
  const payload = ticket?.split(".")[1];
  if (!payload) return null;
  const { sessionExpiresAt, ...claims } = Schema.decodeUnknownSync(Schema.fromJsonString(Claims))(
    Buffer.from(payload, "base64url").toString(),
  );
  return { ...claims, sessionExpiresAtMatches: sessionExpiresAt === Math.floor((NOW + DAY_MS) / 1_000) };
}

async function send(path: string, init: RequestInit): Promise<Outcome> {
  world.queries.length = 0;
  const response = await app.fetch(new Request(new URL(path, API), init), env);
  const body = Schema.decodeUnknownSync(Schema.fromJsonString(Body))(await response.text());
  const user = body.user ?? { id: body.id ?? null, name: body.name ?? null };
  const readQueries = world.queries.filter((query) => !query.change);
  const hostQueries = readQueries.filter((query) => query.host);
  const accountQueries = readQueries.filter((query) => !query.host);
  return {
    status: response.status,
    code: body.error?.code ?? null,
    claims: ticketClaims(body.ticket),
    user: user.id,
    name: user.name,
    bookmark: response.headers.get(ACCOUNT_BOOKMARK_HEADER),
    retryAfter: response.headers.get("Retry-After"),
    queries: {
      primaryReads: accountQueries.filter((query) => query.instance === "primary" && !query.write).length,
      replicaReads: accountQueries.filter((query) => query.instance === "replica").length,
      hostPrimaryReads: hostQueries.filter((query) => query.instance === "primary" && !query.write).length,
      hostReplicaReads: hostQueries.filter((query) => query.instance === "replica").length,
      primaryWrites: world.queries.filter((query) => query.write).length,
      changeReads: world.queries.length - readQueries.length,
      tables: world.queries.map((query) => `${query.instance}${query.write ? ":write" : ""}: ${query.sql}`),
    },
  };
}

type Client = "v2" | "browser";

function ticketRequest(
  client: Client,
  token: string | null,
  body: unknown = { clientPublicKey: CLIENT_KEY },
  bookmark: string | null = null,
  origin: string | null = null,
) {
  const path =
    client === "v2" ? `/v2/remote/sessions/${SESSION}/ticket` : `/api/browser/v2/remote/sessions/${SESSION}/ticket`;
  const headers: Record<string, string> =
    client === "v2"
      ? { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
      : {
          "Content-Type": "application/json",
          Origin: API,
          "X-OpenBot-Browser": "1",
          ...(token ? { Cookie: `__Host-openbot-web=${token}` } : {}),
        };
  if (bookmark) headers[ACCOUNT_BOOKMARK_HEADER] = bookmark;
  if (origin) headers.Origin = origin;
  return send(path, { method: "POST", headers, body: JSON.stringify(body) });
}

function sessionRequest(client: "me" | "browser", bookmark: string | null) {
  const headers: Record<string, string> = {
    ...(client === "me"
      ? { Authorization: `Bearer ${accountToken}` }
      : { Cookie: `__Host-openbot-web=${accountToken}` }),
    ...(bookmark ? { [ACCOUNT_BOOKMARK_HEADER]: bookmark } : {}),
  };
  return send(client === "me" ? "/v1/me" : "/api/browser/session", { headers });
}

interface Seed {
  lastUsedAt?: number;
  boundTo?: string | null;
}

function seededWorld(seed: Seed = {}): World {
  const next = new World();
  next.both(
    "INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES ('user', 'email:user', 'user@example.test', 'Old name', 1, 1)",
  );
  next.both(
    "INSERT INTO users(id, identity_key, email, created_at, updated_at) VALUES ('owner', 'email:owner', 'owner@example.test', 1, 1)",
  );
  for (const [id, token] of [
    ["auth-1", accountToken],
    ["auth-2", OTHER_TOKEN],
  ] as const) {
    next.both(
      "INSERT INTO auth_sessions(id, user_id, token_hash, expires_at, created_at, last_used_at) VALUES (?, 'user', ?, ?, ?, ?)",
      id,
      tokenHash(token),
      NOW + DAY_MS,
      NOW,
      seed.lastUsedAt ?? NOW,
    );
  }
  next.both(
    "INSERT INTO remote_hosts(host_id, owner_user_id, name, auth_epoch, created_at, updated_at) VALUES ('host-1', 'owner', 'Host', 3, 1, 1)",
  );
  next.both(
    "INSERT INTO remote_memberships(membership_id, host_id, user_id, role, status, created_at, updated_at) VALUES ('membership-1', 'host-1', 'user', 'member', 'active', 1, 1)",
  );
  const boundTo = seed.boundTo === undefined ? accountToken : seed.boundTo;
  next.both(
    "INSERT INTO remote_sessions(session_id, host_id, user_id, membership_id, started_at, expires_at, auth_session_hash) VALUES (?, 'host-1', 'user', 'membership-1', 1, ?, ?)",
    SESSION,
    NOW + DAY_MS,
    boundTo === null ? null : tokenHash(boundTo),
  );
  return next;
}

const REVOKE_AUTH = "UPDATE auth_sessions SET revoked_at = 1 WHERE id = 'auth-1'";
const EXPIRE_AUTH = "UPDATE auth_sessions SET expires_at = 1 WHERE id = 'auth-1'";
const REVOKE_MEMBERSHIP = "UPDATE remote_memberships SET status = 'revoked' WHERE membership_id = 'membership-1'";
const END_SESSION = "UPDATE remote_sessions SET ended_at = 1 WHERE session_id = ?";
const EXPIRE_SESSION = "UPDATE remote_sessions SET expires_at = 1 WHERE session_id = ?";

interface TicketCase {
  name: string;
  seed?: Seed;
  accountSessionPerClient?: true;
  token?: string | null;
  body?: unknown;
  setup?: (current: World) => void;
  bookmark?: (current: World) => string;
}

const TICKET_CASES: TicketCase[] = [
  { name: "valid session" },
  {
    name: "valid session with a 6 hour activity write",
    seed: { lastUsedAt: NOW - 7 * HOUR_MS },
    accountSessionPerClient: true,
  },
  { name: "no token", token: null },
  { name: "unknown token", token: "browser-session-token-9999" },
  { name: "missing client public key", body: {} },
  { name: "revoked account session", setup: (current) => current.both(REVOKE_AUTH) },
  { name: "expired account session", setup: (current) => current.both(EXPIRE_AUTH) },
  { name: "revoked membership", setup: (current) => current.both(REVOKE_MEMBERSHIP) },
  {
    name: "missing remote session",
    setup: (current) => current.both("DELETE FROM remote_sessions WHERE session_id = ?", SESSION),
  },
  { name: "ended remote session", setup: (current) => current.both(END_SESSION, SESSION) },
  { name: "expired remote session", setup: (current) => current.both(EXPIRE_SESSION, SESSION) },
  { name: "session of an older client with no account binding", seed: { boundTo: null } },
  { name: "session that another account session started", seed: { boundTo: OTHER_TOKEN } },
  {
    name: "just-created account session missing on the replica",
    setup: (current) => {
      current.replicaOnly("DELETE FROM remote_sessions WHERE session_id = ?", SESSION);
      current.replicaOnly("DELETE FROM auth_sessions WHERE id = 'auth-1'");
    },
  },
  {
    name: "just-created remote session missing on the replica",
    setup: (current) => current.replicaOnly("DELETE FROM remote_sessions WHERE session_id = ?", SESSION),
  },
  {
    name: "stale replica still shows a revoked membership that is active again",
    setup: (current) => current.replicaOnly(REVOKE_MEMBERSHIP),
  },
  {
    name: "stale replica does not show the account session revocation",
    setup: (current) => current.primaryOnly(REVOKE_AUTH),
  },
  {
    name: "stale replica does not show the membership revocation",
    setup: (current) => current.primaryOnly(REVOKE_MEMBERSHIP),
  },
  {
    name: "stale replica does not show the end of the session",
    setup: (current) => current.primaryOnly(END_SESSION, SESSION),
  },
  {
    name: "client bookmark of a session start that the replica does not have",
    setup: (current) => {
      current.replicaOnly("DELETE FROM remote_sessions WHERE session_id = ?", SESSION);
      current.primaryVersion += 1;
    },
    bookmark: (current) => bookmarkAt(current.primaryVersion),
  },
  {
    name: "client bookmark that the replica has",
    bookmark: (current) => bookmarkAt(current.replicaVersion),
  },
  {
    name: "client bookmark of the account session revocation",
    setup: (current) => current.primaryOnly(REVOKE_AUTH),
    bookmark: (current) => bookmarkAt(current.primaryVersion),
  },
  {
    name: "client bookmark of the end of the session",
    setup: (current) => current.primaryOnly(END_SESSION, SESSION),
    bookmark: (current) => bookmarkAt(current.primaryVersion),
  },
  {
    name: "client bookmark from before the account session revocation",
    setup: (current) => current.primaryOnly(REVOKE_AUTH),
    bookmark: () => bookmarkAt(1),
  },
  {
    name: "revoked account session with a client bookmark",
    setup: (current) => current.both(REVOKE_AUTH),
    bookmark: (current) => bookmarkAt(current.replicaVersion),
  },
];

const LAG_CASES = new Set([
  "stale replica does not show the account session revocation",
  "client bookmark from before the account session revocation",
  "stale replica does not show the membership revocation",
  "stale replica does not show the end of the session",
]);

const EXPECTED: Record<string, Record<Client, [number, string | null]>> = {
  "valid session": { v2: [200, null], browser: [200, null] },
  "valid session with a 6 hour activity write": { v2: [200, null], browser: [200, null] },
  "no token": { v2: [401, "unauthorized"], browser: [401, "sign_in_required"] },
  "unknown token": { v2: [401, "unauthorized"], browser: [401, "sign_in_required"] },
  "missing client public key": { v2: [400, "invalid_remote_request"], browser: [400, "invalid_browser_request"] },
  "revoked account session": { v2: [401, "unauthorized"], browser: [401, "sign_in_required"] },
  "expired account session": { v2: [401, "unauthorized"], browser: [401, "sign_in_required"] },
  "revoked membership": { v2: [403, "session_inactive"], browser: [403, "session_inactive"] },
  "missing remote session": { v2: [403, "session_inactive"], browser: [403, "session_inactive"] },
  "ended remote session": { v2: [403, "session_inactive"], browser: [403, "session_inactive"] },
  "expired remote session": { v2: [403, "session_inactive"], browser: [403, "session_inactive"] },
  "session of an older client with no account binding": { v2: [200, null], browser: [403, "session_inactive"] },
  "session that another account session started": { v2: [200, null], browser: [403, "session_inactive"] },
  "just-created account session missing on the replica": { v2: [200, null], browser: [200, null] },
  "just-created remote session missing on the replica": { v2: [200, null], browser: [200, null] },
  "stale replica still shows a revoked membership that is active again": { v2: [200, null], browser: [200, null] },
  "stale replica does not show the account session revocation": { v2: [200, null], browser: [200, null] },
  "stale replica does not show the membership revocation": { v2: [200, null], browser: [200, null] },
  "stale replica does not show the end of the session": { v2: [200, null], browser: [200, null] },
  "client bookmark of a session start that the replica does not have": { v2: [200, null], browser: [200, null] },
  "client bookmark that the replica has": { v2: [200, null], browser: [200, null] },
  "client bookmark of the account session revocation": {
    v2: [401, "unauthorized"],
    browser: [401, "sign_in_required"],
  },
  "client bookmark of the end of the session": { v2: [403, "session_inactive"], browser: [403, "session_inactive"] },
  "client bookmark from before the account session revocation": { v2: [200, null], browser: [200, null] },
  "revoked account session with a client bookmark": {
    v2: [401, "unauthorized"],
    browser: [401, "sign_in_required"],
  },
};

function expectedClaims(claims: TicketClaims | null): boolean {
  return (
    claims?.sessionId === SESSION &&
    claims.hostId === "host-1" &&
    claims.userId === "user" &&
    claims.membershipId === "membership-1" &&
    claims.role === "member" &&
    claims.authEpoch === 3 &&
    claims.clientPublicKey === CLIENT_KEY &&
    claims.signal === undefined &&
    claims.sessionExpiresAtMatches
  );
}

const results: Record<string, Outcome> = {};

async function ticketCases() {
  for (const entry of TICKET_CASES) {
    for (const client of ["v2", "browser"] as const) {
      accountToken = entry.accountSessionPerClient ? `${TOKEN}-${client}` : TOKEN;
      world = seededWorld(entry.seed);
      entry.setup?.(world);
      const outcome = await ticketRequest(
        client,
        entry.token === undefined ? accountToken : entry.token,
        entry.body ?? { clientPublicKey: CLIENT_KEY },
        entry.bookmark?.(world) ?? null,
      );
      const key = `${client} ticket: ${entry.name}`;
      results[key] = outcome;
      const expected = EXPECTED[entry.name]?.[client];
      const claimsMatch = outcome.status !== 200 || expectedClaims(outcome.claims);
      check(
        `${key} gives ${expected?.join(" ")}${LAG_CASES.has(entry.name) ? " for the replica lag" : ""}`,
        expected !== undefined && outcome.status === expected[0] && outcome.code === expected[1] && claimsMatch,
        outcome,
      );
    }
  }

  for (const client of ["v2", "browser"] as const) {
    const valid = results[`${client} ticket: valid session`];
    check(
      `${client} ticket: a valid session makes one replica query on each database and no primary query`,
      valid?.queries.replicaReads === 1 &&
        valid.queries.primaryReads === 0 &&
        valid.queries.hostReplicaReads === 1 &&
        valid.queries.hostPrimaryReads === 0 &&
        valid.queries.primaryWrites === 0,
      valid?.queries,
    );
    const activity = results[`${client} ticket: valid session with a 6 hour activity write`];
    check(
      `${client} ticket: the 6 hour activity write still goes to the primary`,
      activity?.queries.primaryWrites === 1,
      activity?.queries,
    );
    for (const name of [
      "just-created account session missing on the replica",
      "just-created remote session missing on the replica",
      "stale replica still shows a revoked membership that is active again",
      "revoked membership",
      "revoked account session",
      "revoked account session with a client bookmark",
    ]) {
      const outcome = results[`${client} ticket: ${name}`];
      check(
        `${client} ticket: ${name} reads the primary of each database once after the replica`,
        outcome?.queries.replicaReads === 1 &&
          outcome.queries.primaryReads === 1 &&
          outcome.queries.hostReplicaReads === 1 &&
          outcome.queries.hostPrimaryReads === 1,
        outcome?.queries,
      );
    }
    for (const name of ["ended remote session", "expired remote session", "client bookmark that the replica has"]) {
      const outcome = results[`${client} ticket: ${name}`];
      check(
        `${client} ticket: ${name} makes one replica query on each database and no primary read`,
        outcome?.queries.replicaReads === 1 &&
          outcome.queries.primaryReads === 0 &&
          outcome.queries.hostReplicaReads === 1 &&
          outcome.queries.hostPrimaryReads === 0,
        outcome?.queries,
      );
    }
    for (const name of [
      "client bookmark of a session start that the replica does not have",
      "client bookmark of the end of the session",
    ]) {
      const outcome = results[`${client} ticket: ${name}`];
      check(
        `${client} ticket: ${name} reads each database at the bookmark one time only`,
        outcome !== undefined &&
          outcome.queries.replicaReads + outcome.queries.primaryReads === 1 &&
          outcome.queries.hostReplicaReads + outcome.queries.hostPrimaryReads === 1,
        outcome?.queries,
      );
    }
  }
}

async function extensionLimitCases() {
  const extension = `chrome-extension://${"a".repeat(32)}`;
  const body = { clientPublicKey: CLIENT_KEY };
  accountToken = TOKEN;
  world = seededWorld();
  extensionTickets.keys.length = 0;
  const outcomes: Outcome[] = [];
  for (let index = 0; index < 11; index += 1) outcomes.push(await ticketRequest("v2", TOKEN, body, null, extension));
  check(
    "extension ticket: the first 10 requests of a session in a minute get a ticket",
    outcomes.slice(0, 10).every((outcome) => outcome.status === 200 && expectedClaims(outcome.claims)),
    outcomes.map((outcome) => outcome.status),
  );
  const refused = outcomes[10];
  check(
    "extension ticket: the next request is refused with a retry time and no database query",
    refused?.status === 429 &&
      refused.code === "rate_limited" &&
      refused.retryAfter === "60" &&
      refused.queries.tables.length === 0,
    refused,
  );
  const used = extensionTickets.keys.length;
  const desktop = await ticketRequest("v2", TOKEN);
  const web = await ticketRequest("browser", TOKEN);
  check(
    "extension ticket: other clients of the same session still get a ticket and do not use the limit",
    desktop.status === 200 && web.status === 200 && extensionTickets.keys.length === used,
    { desktop: desktop.status, web: web.status },
  );
  const signedOut = await ticketRequest("v2", null, body, null, extension);
  check(
    "extension ticket: a request with no credential gets 401 and does not use the limit",
    signedOut.status === 401 && extensionTickets.keys.length === used,
    signedOut.status,
  );
  extensionTickets.failing = true;
  const unavailable = await ticketRequest("v2", TOKEN, body, null, extension);
  extensionTickets.failing = false;
  check("extension ticket: a limiter failure does not refuse a ticket", unavailable.status === 200, unavailable.status);
}

async function accessTokenCases() {
  accountToken = TOKEN;
  const own = await accessToken({ sessionId: "auth-1", userId: "user" });
  const signatureAt = own.lastIndexOf(".") + 1;
  const cases: { name: string; token: string; setup?: (current: World) => void; expected: [number, string | null] }[] =
    [
      { name: "valid access token", token: own, expected: [200, null] },
      {
        name: "access token with a 6 hour activity write",
        token: own,
        setup: (current) => current.both("UPDATE auth_sessions SET last_used_at = ? WHERE id = 'auth-1'", NOW - DAY_MS),
        expected: [200, null],
      },
      {
        name: "access token of a just-created account session missing on the replica",
        token: own,
        setup: (current) => current.replicaOnly("DELETE FROM auth_sessions WHERE id = 'auth-1'"),
        expected: [200, null],
      },
      {
        name: "access token of a revoked account session",
        token: own,
        setup: (current) => current.both(REVOKE_AUTH),
        expected: [401, "unauthorized"],
      },
      {
        name: "access token of an expired account session",
        token: own,
        setup: (current) => current.both(EXPIRE_AUTH),
        expected: [401, "unauthorized"],
      },
      {
        name: "access token with the user of a different account",
        token: await accessToken({ sessionId: "auth-1", userId: "owner" }),
        expected: [401, "unauthorized"],
      },
      {
        name: "expired access token",
        token: await accessToken({ sessionId: "auth-1", userId: "user" }, NOW - DAY_MS),
        expected: [401, "access_token_expired"],
      },
      {
        name: "changed access token",
        token: `${own.slice(0, signatureAt)}${own[signatureAt] === "A" ? "B" : "A"}${own.slice(signatureAt + 1)}`,
        expected: [401, "unauthorized"],
      },
    ];
  for (const entry of cases) {
    world = seededWorld();
    entry.setup?.(world);
    const outcome = await ticketRequest("v2", entry.token);
    const key = `v2 ticket: ${entry.name}`;
    results[key] = outcome;
    check(
      `${key} gives ${entry.expected.join(" ")}`,
      outcome.status === entry.expected[0] &&
        outcome.code === entry.expected[1] &&
        (outcome.status !== 200 || expectedClaims(outcome.claims)),
      outcome,
    );
  }
  const valid = results["v2 ticket: valid access token"];
  check(
    "v2 ticket: a valid access token makes one replica query and no primary query",
    valid?.queries.replicaReads === 1 && valid.queries.primaryReads === 0 && valid.queries.primaryWrites === 0,
    valid?.queries,
  );
  const activity = results["v2 ticket: access token with a 6 hour activity write"];
  check(
    "v2 ticket: an access token keeps the 6 hour activity write of its account session",
    activity?.queries.primaryWrites === 1,
    activity?.queries,
  );
  const lag = results["v2 ticket: access token of a just-created account session missing on the replica"];
  check(
    "v2 ticket: an access token reads the primary once when the replica lags",
    lag?.queries.replicaReads === 1 && lag.queries.primaryReads === 1,
    lag?.queries,
  );
}

function freshAccountWorld(): World {
  accountCount += 1;
  accountToken = `browser-session-token-account-${accountCount}`;
  return seededWorld();
}

async function sessionCases() {
  for (const client of ["me", "browser"] as const) {
    const label = client === "me" ? "GET /v1/me" : "GET /api/browser/session";

    world = freshAccountWorld();
    const plain = await sessionRequest(client, null);
    results[`${label}: no bookmark`] = plain;
    check(
      `${label} with no bookmark reads the replica while the change list is loaded`,
      plain.status === 200 &&
        plain.user === "user" &&
        plain.queries.primaryReads === 0 &&
        plain.queries.replicaReads === 1,
      plain,
    );

    world = freshAccountWorld();
    const caughtUp = await sessionRequest(client, bookmarkAt(world.primaryVersion));
    results[`${label}: bookmark the replica has`] = caughtUp;
    check(
      `${label} with a bookmark that the replica has reads only the replica`,
      caughtUp.status === 200 && caughtUp.queries.replicaReads === 1 && caughtUp.queries.primaryReads === 0,
      caughtUp,
    );

    world = freshAccountWorld();
    world.primaryOnly("UPDATE users SET name = 'New name' WHERE id = 'user'");
    const ownWrite = await sessionRequest(client, bookmarkAt(world.primaryVersion));
    results[`${label}: bookmark of a profile write`] = ownWrite;
    check(
      `${label} with the bookmark of a profile write reads that write while the replica lags`,
      ownWrite.status === 200 && ownWrite.name === "New name",
      ownWrite,
    );

    world = freshAccountWorld();
    world.replicaOnly("DELETE FROM auth_sessions WHERE id = 'auth-1'");
    world.primaryVersion += 1;
    const signedIn = await sessionRequest(client, bookmarkAt(world.primaryVersion));
    results[`${label}: bookmark of a fresh sign-in`] = signedIn;
    check(
      `${label} with the bookmark of a fresh sign-in finds the new account session`,
      signedIn.status === 200 && signedIn.user === "user",
      signedIn,
    );

    world = freshAccountWorld();
    world.both(REVOKE_AUTH);
    const revoked = await sessionRequest(client, bookmarkAt(world.primaryVersion));
    results[`${label}: revoked account session`] = revoked;
    check(`${label} refuses a revoked account session`, revoked.status === 401, revoked);

    world = freshAccountWorld();
    world.both(EXPIRE_AUTH);
    const expired = await sessionRequest(client, bookmarkAt(world.primaryVersion));
    results[`${label}: expired account session`] = expired;
    check(`${label} refuses an expired account session`, expired.status === 401, expired);

    world = freshAccountWorld();
    const before = bookmarkAt(world.primaryVersion);
    world.primaryOnly(REVOKE_AUTH);
    const lag = await sessionRequest(client, before);
    results[`${label}: stale replica does not show the revocation`] = lag;
    check(
      `${label} with an older bookmark accepts a revoked account session for the replica lag`,
      lag.status === 200,
      lag,
    );
    world = freshAccountWorld();
    world.primaryOnly(REVOKE_AUTH);
    const lagNoBookmark = await sessionRequest(client, null);
    results[`${label}: stale replica, no bookmark`] = lagNoBookmark;
    check(
      `${label} with no bookmark accepts a revoked account session for the replica lag before the change list shows it`,
      lagNoBookmark.status === 200 && lagNoBookmark.queries.primaryReads === 0,
      lagNoBookmark,
    );
  }
}

try {
  await ticketCases();
  await extensionLimitCases();
  await accessTokenCases();
  await sessionCases();
} catch (error) {
  check("scenario", false, { error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
}

if (!(await reportChecks(OUT, checks, { fields: { results } }))) process.exitCode = 1;
