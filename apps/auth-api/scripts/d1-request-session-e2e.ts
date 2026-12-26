import { join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { ACCOUNT_BOOKMARK_HEADER } from "@openbot/contracts/account-bookmark";
import { DASHBOARD_ARTIFACT_DESCRIPTION } from "@openbot/contracts/artifact-links";
import { ACCOUNT_ACCESS_TOKEN_PATH } from "@openbot/team-client/account-access-token";
import { accountBookmarkHeaders, rememberAccountBookmark } from "@openbot/team-client/account-bookmark";
import { RemoteTeamDirectoryClient } from "@openbot/team-client/remote-directory";
import { Effect, Schema } from "effect";
import { CentralAuthTransport } from "../../../src/main/central-auth-effects";
import { D1AuthRepository } from "../src/server/d1-auth-repository";
import { withD1ReplicaReads } from "../src/server/d1-request-session";
import { runApiEffect } from "../src/server/effect-runtime";
import { HOSTED_SITE_PAGE_SQL, type HostedSitePageRow, hostedSitePage } from "../src/server/hosted-site-records";
import { observedD1 } from "../src/server/observed-d1";
import type { SessionReads } from "../src/server/types";
import { createWorkerHandler } from "../src/server/worker-handler";
import { migratedDatabase } from "../test/sqlite-d1";
import { createChecks, reportChecks } from "./e2e-checks";
import { bookmarkAt, RequestReplicatedD1 } from "./replicated-d1";
import { tokenHash } from "./test-keys";

const ROOT = resolve(import.meta.dirname, "../../..");
const OUT = join(ROOT, ".openbot-build", "d1-request-session-e2e");
const API = "https://account.openbot.test";
const OTHER_API = "https://other.openbot.test";
const NOW = Date.now();
const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN = "session-token";

const { checks, check } = createChecks();

function seededDatabase(): DatabaseSync {
  const database = migratedDatabase();
  database
    .prepare("INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)")
    .run("user", "email:user", "user@example.test", "Old name");
  database
    .prepare(
      "INSERT INTO auth_sessions(id, user_id, token_hash, expires_at, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run("session", "user", tokenHash(TOKEN), NOW + DAY_MS, NOW, NOW);
  return database;
}

const NamesBody = Schema.Struct({ names: Schema.Array(Schema.NullOr(Schema.String)) });

async function namesOf(response: Response): Promise<readonly (string | null)[]> {
  return Schema.decodeUnknownSync(Schema.fromJsonString(NamesBody))(await response.text()).names;
}

const replicated = new RequestReplicatedD1(seededDatabase);
const DB = replicated.database();
const repository = new D1AuthRepository(observedD1(DB));

const accountApp = (request: Request): Promise<Response> =>
  runApiEffect(
    Effect.gen(function* () {
      const url = new URL(request.url);
      if (url.pathname === ACCOUNT_ACCESS_TOKEN_PATH) return Response.json({ error: "not_found" }, { status: 404 });
      const token = request.headers.get("Authorization")?.replace(/^Bearer /u, "") ?? "";
      const reads: SessionReads = url.searchParams.has("primary-session") ? "primary" : "replica";
      const user = yield* repository.authenticate(token, NOW, reads);
      if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
      yield* Effect.yieldNow;
      if (request.method === "GET") {
        const row = yield* Effect.promise(() =>
          observedD1(DB).prepare("SELECT name FROM users WHERE id = ?").bind(user.id).first<{ name: string }>(),
        );
        yield* Effect.sleep(5);
        const again = yield* Effect.promise(() =>
          observedD1(DB).prepare("SELECT name FROM users WHERE id = ?").bind(user.id).first<{ name: string }>(),
        );
        if (url.pathname === "/v2/remote/hosts/") return Response.json({ hosts: [], names: [row?.name, again?.name] });
        return Response.json({ names: [row?.name ?? null, again?.name ?? null] });
      }
      const name = url.searchParams.get("name") ?? "New name";
      yield* Effect.promise(() =>
        observedD1(DB).prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, user.id).run(),
      );
      return Response.json({ ok: true });
    }).pipe(Effect.orDie),
  );

const handler = createWorkerHandler(accountApp);
const bindings: Parameters<typeof handler.fetch>[1] = {
  DB,
  MARKETPLACE_INGRESS_RATE_LIMITER: { limit: async () => ({ success: true }) },
};

async function send(name: string, path: string, init: RequestInit = {}): Promise<Response> {
  replicated.forRequest(name);
  return handler.fetch(new Request(new URL(path, API), init), bindings);
}

const routesOf = (name: string) => replicated.routesOf(name);
const onPrimary = (name: string, write = false) =>
  routesOf(name).filter((route) => route.instance === "primary" && route.write === write);

const auth = { Authorization: `Bearer ${TOKEN}` };

async function main() {
  const oldClient = await send("old-client-get", "/v1/me", { headers: auth });
  const oldBookmark = oldClient.headers.get(ACCOUNT_BOOKMARK_HEADER);
  check(
    "a GET without a bookmark reads the replica and gets a bookmark back",
    oldClient.status === 200 &&
      oldBookmark !== null &&
      replicated.sessions.some((session) => session.start === "first-unconstrained") &&
      routesOf("old-client-get").every((route) => route.instance === "replica"),
    { bookmark: oldBookmark, routes: routesOf("old-client-get") },
  );

  const write = await send("write", "/v1/me?name=New%20name", { method: "POST", headers: auth });
  const writeBookmark = write.headers.get(ACCOUNT_BOOKMARK_HEADER);
  check(
    "a POST sends every write to the primary and returns the bookmark of its write",
    write.status === 200 && onPrimary("write", true).length >= 1 && writeBookmark === replicated.primaryBookmark,
    { bookmark: writeBookmark, routes: routesOf("write") },
  );

  const lagging = await send("read-own-write", "/v1/me", {
    headers: { ...auth, [ACCOUNT_BOOKMARK_HEADER]: writeBookmark ?? "" },
  });
  const laggingNames = await namesOf(lagging);
  check(
    "a GET with the bookmark of a write reads that write while the replica lags",
    laggingNames.length === 2 && laggingNames.every((name) => name === "New name"),
    { names: laggingNames, routes: routesOf("read-own-write") },
  );

  replicated.syncReplica();
  const replicaGet = await send("replica-get", "/v1/me", {
    headers: { ...auth, [ACCOUNT_BOOKMARK_HEADER]: writeBookmark ?? "" },
  });
  const replicaNames = await namesOf(replicaGet);
  check(
    "a GET with a bookmark reads only from the replica when the replica has caught up",
    replicaNames.length === 2 &&
      replicaNames.every((name) => name === "New name") &&
      routesOf("replica-get").every((route) => route.instance === "replica"),
    { routes: routesOf("replica-get") },
  );

  const forged = await send("forged-bookmark", "/v1/me", {
    headers: { ...auth, [ACCOUNT_BOOKMARK_HEADER]: "not-a-bookmark'; DROP TABLE users" },
  });
  check(
    "a GET with an invalid bookmark is served as a GET without a bookmark",
    forged.status === 200 && routesOf("forged-bookmark").every((route) => route.instance === "replica"),
    { routes: routesOf("forged-bookmark") },
  );

  const anonymous = await send("anonymous", "/v1/me");
  check(
    "a response to a request that is not from an account client has no bookmark header",
    anonymous.status === 401 && !anonymous.headers.has(ACCOUNT_BOOKMARK_HEADER),
  );

  await send("second-write", "/v1/me?name=Newest%20name", { method: "POST", headers: auth });
  const [oldReader, newReader] = await Promise.all([
    send("concurrent-old", "/v1/me", { headers: { ...auth, [ACCOUNT_BOOKMARK_HEADER]: writeBookmark ?? "" } }),
    send("concurrent-new", "/v1/me", {
      headers: { ...auth, [ACCOUNT_BOOKMARK_HEADER]: replicated.primaryBookmark },
    }),
  ]);
  const oldNames = await namesOf(oldReader);
  const newNames = await namesOf(newReader);
  check(
    "two requests that run at the same time keep their own D1 session through Effect yields and sleeps",
    oldNames.length === 2 &&
      newNames.length === 2 &&
      oldNames.every((name) => name === "New name") &&
      newNames.every((name) => name === "Newest name"),
    { oldNames, newNames },
  );

  replicated.syncReplica();
  const replicaReadyBookmark = replicated.primaryBookmark;
  replicated.forRequest("other-device-sign-in");
  await DB.prepare(
    "INSERT INTO auth_sessions(id, user_id, token_hash, expires_at, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind("other-device", "user", tokenHash("other-device-token"), NOW + DAY_MS, NOW, NOW)
    .run();
  const otherDevice = await send("other-device-get", "/v1/me", {
    headers: { Authorization: "Bearer other-device-token", [ACCOUNT_BOOKMARK_HEADER]: replicaReadyBookmark },
  });
  check(
    "a GET with an older bookmark still accepts a session that another device created while the replica lags",
    otherDevice.status === 200,
    { status: otherDevice.status, routes: routesOf("other-device-get") },
  );

  replicated.forRequest("transferred-sign-in");
  await DB.prepare(
    "INSERT INTO auth_sessions(id, user_id, token_hash, expires_at, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind("transferred", "user", tokenHash("transferred-token"), NOW + DAY_MS, NOW, NOW)
    .run();
  const transferred = await send("transferred-get", "/v1/me?primary-session", {
    headers: { Authorization: "Bearer transferred-token", [ACCOUNT_BOOKMARK_HEADER]: replicaReadyBookmark },
  });
  const transferredLookup = routesOf("transferred-get")[0];
  check(
    "a GET whose route checks the session on the primary ignores the bookmark for that check",
    transferred.status === 200 && transferredLookup?.instance === "primary",
    { status: transferred.status, routes: routesOf("transferred-get") },
  );

  const store = {
    first: accountBookmarkHeaders(API),
    afterOld: (() => {
      rememberAccountBookmark(API, new Response(null, { headers: { [ACCOUNT_BOOKMARK_HEADER]: bookmarkAt(9) } }));
      rememberAccountBookmark(API, new Response(null, { headers: { [ACCOUNT_BOOKMARK_HEADER]: bookmarkAt(3) } }));
      return accountBookmarkHeaders(API)[ACCOUNT_BOOKMARK_HEADER];
    })(),
    otherOrigin: accountBookmarkHeaders(OTHER_API),
    afterFailure: (() => {
      rememberAccountBookmark(API, new Response(null, { status: 500 }));
      return accountBookmarkHeaders(API);
    })(),
  };
  check(
    "the client keeps the newest bookmark for each account origin and drops it after a server failure",
    Object.keys(store.first).length === 0 &&
      store.afterOld === bookmarkAt(9) &&
      Object.keys(store.otherOrigin).length === 0 &&
      Object.keys(store.afterFailure).length === 0,
    store,
  );

  const sent: (string | null)[] = [];
  let tokenIssues = 0;
  const throughWorker = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname === ACCOUNT_ACCESS_TOKEN_PATH) tokenIssues += 1;
      else sent.push(request.headers.get(ACCOUNT_BOOKMARK_HEADER));
      replicated.forRequest(`client-${sent.length}`);
      return handler.fetch(request, bindings);
    },
    { preconnect: fetch.preconnect },
  );
  const directory = new RemoteTeamDirectoryClient({
    apiUrl: API,
    token: TOKEN,
    fetch: throughWorker,
    verifyHostKeySignature: () => Effect.succeed(false),
  });
  await Effect.runPromise(directory.listHosts());
  const desktopTransport = CentralAuthTransport.layer(throughWorker);
  const desktopWrite = await Effect.runPromise(
    CentralAuthTransport.use((transport) =>
      transport.fetch(new URL("/v1/me?name=Desktop%20name", API), { method: "POST", headers: auth }),
    ).pipe(Effect.provide(desktopTransport)),
  );
  await Effect.runPromise(directory.listHosts());
  const clientRoutes = routesOf(`client-${sent.length}`);
  check(
    "the team client and the desktop transport send the newest bookmark, so a list after a desktop write reads it",
    sent[0] === null &&
      sent[1] !== null &&
      sent[2] === desktopWrite.headers.get(ACCOUNT_BOOKMARK_HEADER) &&
      clientRoutes.some((route) => route.instance === "primary") &&
      tokenIssues === 1,
    { sent, tokenIssues, clientRoutes },
  );

  const hostname = "report.openbot.site";
  replicated.forRequest("publish-report");
  await DB.prepare(
    "INSERT INTO hosted_sites(id, user_id, hostname, title, description, framework, status, created_at, updated_at, expires_at) VALUES ('report', 'user', ?, 'Report', ?, 'vanilla', 'active', ?, ?, ?)",
  )
    .bind(hostname, DASHBOARD_ARTIFACT_DESCRIPTION, NOW, NOW, NOW + DAY_MS)
    .run();
  const readReport = () =>
    withD1ReplicaReads(
      DB,
      null,
      async () => {
        const row = await observedD1(DB)
          .prepare(HOSTED_SITE_PAGE_SQL)
          .bind(hostname, DASHBOARD_ARTIFACT_DESCRIPTION)
          .first<HostedSitePageRow>();
        return hostedSitePage(hostname, row, NOW);
      },
      (page) => page.state === "missing",
    );
  replicated.forRequest("report-lag");
  const published = await readReport();
  check(
    "a new public report missing on the replica is confirmed on the primary",
    published.value.state === "active" &&
      published.bookmark === replicated.primaryBookmark &&
      routesOf("report-lag")
        .map((route) => route.instance)
        .join() === "replica,primary",
    routesOf("report-lag"),
  );
  replicated.syncReplica();
  replicated.forRequest("report-ready");
  const available = await readReport();
  check(
    "a public report on the replica needs no primary read",
    available.value.state === "active" &&
      routesOf("report-ready").length === 1 &&
      routesOf("report-ready")[0]?.instance === "replica",
    routesOf("report-ready"),
  );

  if (!(await reportChecks(OUT, checks))) process.exit(1);
}

await main();
