const OFFLINE_FETCH_SOURCE = `
const directFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return directFetch(input, init);
  counts.blocked?.push(url.host);
  return Promise.resolve(Response.json({ error: { code: "blocked", message: "blocked" } }, { status: 503 }));
};
`;

interface ObjectProbeOptions {
  methods: string;
  tables: string;
  settlePauseMs: number;
}

export function objectProbeSource(options: ObjectProbeOptions): string {
  return `
const pending = new Set();
const statements = new WeakMap();
const cursors = new Map();
const down = new Set();
let depth = 0;
let patched = false;
let rawAll = null;
${OFFLINE_FETCH_SOURCE}
function track(value) {
  if (!value || typeof value.then !== "function") return value;
  const settled = Promise.resolve(value).then(() => undefined, () => undefined);
  pending.add(settled);
  settled.then(() => pending.delete(settled));
  return value;
}

function guarded(original, before) {
  return function (...args) {
    if (depth > 0) return original.apply(this, args);
    before(this, args);
    depth += 1;
    try {
      return track(original.apply(this, args));
    } finally {
      depth -= 1;
    }
  };
}

function trackedStub(stub) {
  return new Proxy(stub, {
    get(target, property) {
      const value = target[property];
      if (typeof value !== "function" || typeof property !== "string" || !property.startsWith("${options.methods}")) return value;
      return (...args) => {
        countObjectCall(property);
        const result = target[property](...args);
        Promise.resolve(result).catch((error) => counts.objectErrors.push(property + ": " + String(error)));
        return track(result);
      };
    },
  });
}

function patch(env) {
  if (patched) return;
  patched = true;
  const database = env.DB;
  const databaseProto = Object.getPrototypeOf(database);
  const sessionProto = Object.getPrototypeOf(database.withSession("first-unconstrained"));
  const statementProto = Object.getPrototypeOf(database.prepare("SELECT 1"));
  for (const proto of [databaseProto, sessionProto]) {
    const prepare = proto.prepare;
    proto.prepare = function (sql) {
      const statement = prepare.call(this, sql);
      statements.set(statement, sql);
      return statement;
    };
    proto.batch = guarded(proto.batch, (_, [list]) => {
      for (const statement of list) countStatement(statement);
    });
  }
  const bind = statementProto.bind;
  statementProto.bind = function (...values) {
    const bound = bind.apply(this, values);
    statements.set(bound, statements.get(this));
    return bound;
  };
  rawAll = statementProto.all;
  for (const method of ["first", "all", "run", "raw"]) {
    statementProto[method] = guarded(statementProto[method], (self) => countStatement(self));
  }
  const namespaceProto = Object.getPrototypeOf(env.ACCOUNT_LIVE);
  const get = namespaceProto.get;
  namespaceProto.get = function (...args) {
    return trackedStub(get.apply(this, args));
  };
}

async function settle() {
  let quiet = 0;
  const deadline = Date.now() + 6000;
  while (quiet < 3) {
    if (pending.size > 0 && Date.now() < deadline) {
      quiet = 0;
      await Promise.race([Promise.all([...pending]), new Promise((done) => setTimeout(done, 100))]);
      continue;
    }
    pending.clear();
    quiet += 1;
    await new Promise((done) => setTimeout(done, ${options.settlePauseMs}));
  }
}

class MeasuredAccountLive extends AccountLive {
  constructor(ctx, env) {
    const sql = ctx.storage.sql;
    const exec = sql.exec.bind(sql);
    const key = ctx.id.toString();
    const opened = cursors.get(key) ?? [];
    cursors.set(key, opened);
    sql.exec = (query, ...bindings) => {
      const cursor = exec(query, ...bindings);
      if (query.includes("${options.tables}")) opened.push(cursor);
      return cursor;
    };
    super(ctx, env);
    this.probeKey = key;
    this.probeExec = exec;
  }

  probeStopped() {
    if (down.has(this.probeKey)) throw new Error("The probe stops this object.");
  }

  probeRowsWritten() {
    return (cursors.get(this.probeKey) ?? []).reduce((sum, cursor) => sum + cursor.rowsWritten, 0);
  }

  probeAlarm() {
    return this.alarm();
  }

  probeDown(on) {
    if (on) down.add(this.probeKey);
    else down.delete(this.probeKey);
  }

  probeInject(query, values) {
    this.probeExec(query, ...values);
  }
}

function objectOf(env, userId) {
  return env.ACCOUNT_LIVE.get(env.ACCOUNT_LIVE.idFromName(userId));
}
`;
}

export const SESSION_CACHE_PROBE_SOURCE = `
let failChanges = false;
const CACHE_ORIGIN = "https://openbot.run";

function base64Url(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
}

async function entryRequest(key) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("openbot-auth-session-cache:v1:" + key));
  return new Request(CACHE_ORIGIN + "/__openbot/auth-session/v1/" + base64Url(new Uint8Array(digest)));
}

async function ageEntry(key, ms) {
  const cache = await caches.open("auth-sessions");
  const request = await entryRequest(key);
  const response = await cache.match(request);
  if (!response) return false;
  const entry = await response.json();
  entry.readAt -= ms;
  await cache.put(
    request,
    new Response(JSON.stringify(entry), {
      headers: { "Content-Type": "application/json", "Cache-Control": response.headers.get("Cache-Control") ?? "max-age=600" },
    }),
  );
  return true;
}

async function breakChanges(on) {
  failChanges = on;
  const cache = await caches.open("auth-sessions");
  await cache.delete(new Request(CACHE_ORIGIN + "/__openbot/auth-session-changes/v2"));
}
`;

export const SPLIT_PROBE_SOURCE = `
let quiet = false;
const pending = new Set();
const statements = new WeakMap();
const tags = new WeakMap();
const patchedPrototypes = new Set();
${OFFLINE_FETCH_SOURCE}
function track(value) {
  const settled = Promise.resolve(value).then(() => undefined, () => undefined);
  pending.add(settled);
  settled.then(() => pending.delete(settled));
  return value;
}

function patchPrototypes(database) {
  if (!database) return;
  const databaseProto = Object.getPrototypeOf(database);
  if (patchedPrototypes.has(databaseProto)) return;
  patchedPrototypes.add(databaseProto);
  const sessionProto = Object.getPrototypeOf(database.withSession("first-unconstrained"));
  const statementProto = Object.getPrototypeOf(database.prepare("SELECT 1"));
  const withSession = databaseProto.withSession;
  databaseProto.withSession = function (...args) {
    const session = withSession.apply(this, args);
    tags.set(session, tags.get(this) ?? "main");
    return session;
  };
  for (const proto of [databaseProto, sessionProto]) {
    const prepare = proto.prepare;
    proto.prepare = function (sql) {
      const statement = prepare.call(this, sql);
      statements.set(statement, { sql, tag: tags.get(this) ?? "main", session: proto === sessionProto });
      return statement;
    };
    proto.batch = measuredBatch(proto.batch, proto === sessionProto);
  }
  if (patchedPrototypes.has(statementProto)) return;
  patchedPrototypes.add(statementProto);
  const bind = statementProto.bind;
  statementProto.bind = function (...values) {
    const bound = bind.apply(this, values);
    statements.set(bound, statements.get(this));
    return bound;
  };
  measureStatements(statementProto);
}

async function quietly(operation) {
  await settle();
  quiet = true;
  try {
    return await operation();
  } finally {
    quiet = false;
  }
}

async function runSql(operation) {
  try {
    const results = await quietly(operation);
    return Response.json(results.map((result) => result.results ?? []));
  } catch (error) {
    return Response.json({ error: String(error && error.message) }, { status: 409 });
  }
}

async function runScheduled(cron, env, ctx) {
  const waits = [];
  await worker.scheduled(
    { cron, scheduledTime: Date.now(), noRetry() {} },
    env,
    { waitUntil: (promise) => waits.push(track(promise)), passThroughOnException() {}, props: ctx.props },
  );
  await Promise.allSettled(waits);
  await settle();
  return new Response(null, { status: 204 });
}
`;
