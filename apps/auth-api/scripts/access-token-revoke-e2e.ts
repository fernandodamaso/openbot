import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { RevokeProbeRequest, RevokeProbeResult } from "./access-token-revoke-worker";
import { createChecks, reportChecks } from "./e2e-checks.ts";
import { jsonOrText, type LiveClient, type LiveClose, liveClient, upgradeStatus } from "./live-socket-client.ts";
import { probeCaller, startProbeWorker } from "./probe-stack.ts";
import { localRateLimiters } from "./scale-step-stack.ts";
import { quote, ticketKeys, tokenHash } from "./test-keys.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const APP = join(ROOT, "apps", "auth-api");
const PROBE_WORKER = join(APP, "scripts", "access-token-revoke-worker.ts");
const FILE_ROUTE_SHIM = join(APP, "scripts", "file-route-shim.ts");
const OUT = join(ROOT, ".openbot-build", "access-token-revoke");
const FAR_FUTURE = 4_102_444_800_000;
const LIFETIME_MINUTES = 60;
const LIFETIME_MS = LIFETIME_MINUTES * 60_000;
const DEFAULT_LIFETIME_MS = 10 * 60_000;
const REVOKE_LIMIT_MS = 60_000;
const POLL_MS = 1_000;
const MESSAGE_LIMIT_MS = 10_000;
const CLOSE_HANDSHAKE_MS = 1_000;
const CLOCK_SLACK_MS = 5_000;
const SESSION_ENDED_CLOSE_CODE = 4001;
const MINUTE_CRON = "*/1 * * * *";
const HOST_ID = "host-revoke";
const SIGNAL_URL = "wss://signal.access-token-revoke.test";
const CLIENT_PUBLIC_KEY = "client-public-key-0123456789";
const SESSIONS = [
  { id: "auth-alice", userId: "alice" },
  { id: "auth-alice-2", userId: "alice" },
  { id: "auth-bob", userId: "bob" },
  { id: "auth-carol", userId: "carol" },
] as const;
const USERS = ["alice", "bob", "carol"] as const;

const { checks, check } = createChecks();
const timings: Record<string, number | null> = {};

const sessionToken = (sessionId: string) => `revoke-session-token-${sessionId}-0123456789`;

const remoteSession = (authSessionId: string) => `remote-${authSessionId}`;

function seedSql(): string {
  const now = Date.now();
  return [
    ...USERS.map(
      (userId) =>
        `INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES (${quote(userId)}, ${quote(`email:${userId}@example.test`)}, ${quote(`${userId}@example.test`)}, ${quote(userId)}, 1, 1);`,
    ),
    ...SESSIONS.map(
      (session) =>
        `INSERT INTO auth_sessions(id, user_id, token_hash, expires_at, created_at, last_used_at, revoked_at) VALUES (${quote(session.id)}, ${quote(session.userId)}, ${quote(tokenHash(sessionToken(session.id)))}, ${FAR_FUTURE}, 1, ${now}, NULL);`,
    ),
    `INSERT INTO hosted_servers(server_id, owner_user_id, name, size, plan, billing_interval, currency, desired_state, observed_state, auth_session_id, idempotency_key, created_at, updated_at)
     VALUES (${quote(HOST_ID)}, 'alice', 'Hosted server', 'small', 'starter', 'month', 'eur', 'running', 'running', 'auth-alice', 'activity', 1, 1);`,
    `INSERT INTO remote_hosts(host_id, owner_user_id, name, machine_token_hash, device_public_key, auth_epoch, created_at, updated_at) VALUES (${quote(HOST_ID)}, 'alice', ${quote(HOST_ID)}, ${quote(tokenHash("host-revoke-machine-token"))}, 'host-revoke-device-key', 1, 1, 1);`,
    ...USERS.map(
      (userId) =>
        `INSERT INTO remote_memberships(membership_id, host_id, user_id, role, status, created_at, updated_at) VALUES (${quote(`${HOST_ID}:${userId}`)}, ${quote(HOST_ID)}, ${quote(userId)}, ${quote(userId === "alice" ? "owner" : "member")}, 'active', 1, 1);`,
    ),
    ...SESSIONS.map(
      (session) =>
        `INSERT INTO remote_sessions(session_id, host_id, user_id, membership_id, started_at, ended_at, expires_at, auth_session_hash) VALUES (${quote(remoteSession(session.id))}, ${quote(HOST_ID)}, ${quote(session.userId)}, ${quote(`${HOST_ID}:${session.userId}`)}, 1, NULL, ${FAR_FUTURE}, ${quote(tokenHash(sessionToken(session.id)))});`,
    ),
  ].join("\n");
}

async function startWorker() {
  await mkdir(join(APP, "node_modules"), { recursive: true });
  return startProbeWorker({
    work: join(OUT, "worker"),
    name: "access-token-revoke-e2e",
    main: PROBE_WORKER,
    seeds: { "openbot-auth": seedSql() },
    testScheduled: true,
    config: {
      alias: { "@tanstack/solid-router": FILE_ROUTE_SHIM },
      durable_objects: { bindings: [{ name: "ACCOUNT_LIVE", class_name: "MeasuredAccountLive" }] },
      migrations: [{ tag: "access-token-revoke-v1", new_sqlite_classes: ["MeasuredAccountLive"] }],
      r2_buckets: ["AVATARS", "SKILLS", "SITES"].map((binding) => ({
        binding,
        bucket_name: `access-token-revoke-e2e-${binding.toLowerCase()}`,
      })),
      ratelimits: await localRateLimiters(9_400),
      triggers: { crons: [MINUTE_CRON] },
      vars: {
        ACCOUNT_LIVE_TICKETS: "on",
        SESSION_TRUTH_MODE: "read",
        REMOTE_SIGNAL_URL: SIGNAL_URL,
        ...(await ticketKeys("ticket-revoke-1")),
        SITE_REPORT_HASH_SECRET: "access-token-revoke-e2e-secret-not-for-production",
        AUTH_EXPOSE_DEVELOPMENT_CODE: "true",
      },
    },
  });
}

interface LiveMessage {
  type?: string;
  id?: string;
  status?: number;
  code?: string;
}

type Client = LiveClient<LiveMessage | string>;

const bearer = (credential: string) => ({ Authorization: `Bearer ${credential}` });

function closedWithin(client: Client, limitMs: number): Promise<LiveClose | null> {
  const timeout = new AbortController();
  return Promise.race([client.closed, delay(limitMs, null, { signal: timeout.signal })]).finally(() => timeout.abort());
}

async function waitFor(probe: () => Promise<boolean>, limitMs: number): Promise<number | null> {
  const started = Date.now();
  while (Date.now() - started <= limitMs) {
    if (await probe()) return Date.now() - started;
    await new Promise((wake) => setTimeout(wake, POLL_MS));
  }
  return null;
}

const worker = await startWorker();
const origin = `http://${worker.address}:${worker.port}`;
const liveUrl = `ws://${worker.address}:${worker.port}/v1/live`;
const opened: Client[] = [];

const probe = probeCaller<RevokeProbeRequest, RevokeProbeResult>(worker, "/__probe");

async function issue(sessionId: string): Promise<{ accessToken: string; expiresAt: number; requestedAt: number }> {
  const requestedAt = Date.now();
  const response = await worker.fetch(`${origin}/v1/auth/access-token`, {
    method: "POST",
    headers: bearer(sessionToken(sessionId)),
  });
  const text = await response.text();
  if (response.status !== 200) throw new Error(`Access token failed with ${response.status}: ${text.slice(0, 500)}`);
  return { ...JSON.parse(text), requestedAt };
}

async function runMinuteJob(): Promise<void> {
  const response = await worker.fetch(`${origin}/__scheduled?cron=${encodeURIComponent(MINUTE_CRON)}`);
  await response.arrayBuffer();
}

async function meStatus(credential: string): Promise<number> {
  const response = await worker.fetch(`${origin}/v1/me`, { headers: bearer(credential) });
  await response.arrayBuffer();
  return response.status;
}

async function ticketRouteStatus(credential: string, remoteSessionId: string): Promise<number> {
  const response = await worker.fetch(`${origin}/v2/remote/sessions/${remoteSessionId}/ticket`, {
    method: "POST",
    headers: { ...bearer(credential), "content-type": "application/json" },
    body: JSON.stringify({ clientPublicKey: CLIENT_PUBLIC_KEY }),
  });
  await response.arrayBuffer();
  return response.status;
}

async function activityStatus(credential: string): Promise<number> {
  const response = await worker.fetch(`${origin}/v2/hosting/servers/${HOST_ID}/activity`, {
    method: "POST",
    headers: { ...bearer(credential), "content-type": "application/json" },
    body: JSON.stringify({ inUse: true, nextRunAt: null }),
  });
  await response.arrayBuffer();
  return response.status;
}

async function open(credential: string): Promise<Client> {
  const client = await liveClient(liveUrl, bearer(credential), jsonOrText<LiveMessage>, CLOSE_HANDSHAKE_MS);
  opened.push(client);
  await client.next();
  return client;
}

let ticketCount = 0;
async function liveTicket(client: Client, remoteSessionId: string): Promise<LiveMessage | string> {
  ticketCount += 1;
  const id = `ticket-${ticketCount}`;
  client.socket.send(
    JSON.stringify({ type: "ticket-request", id, sessionId: remoteSessionId, clientPublicKey: CLIENT_PUBLIC_KEY }),
  );
  for (;;) {
    const reply = await client.next();
    if (typeof reply === "object" && reply.id === id) return reply;
  }
}

const isTicket = (reply: LiveMessage | string) => typeof reply === "object" && reply.type === "ticket";
const isSignInRequired = (reply: LiveMessage | string) =>
  typeof reply === "object" &&
  reply.type === "ticket-error" &&
  reply.status === 401 &&
  reply.code === "sign_in_required";

try {
  const { profile } = await probe({ op: "profile-upgrade" });
  check(
    "An old profile keeps its session and private preferences when an older Worker sends a later snapshot",
    profile?.legacy === true && profile.preserved && profile.revoked,
    profile,
  );
  check(
    "Reads and stale snapshots write no rows. The upgrade and revoke each write two rows. A profile sync writes one.",
    profile?.legacyReadRows === 0 &&
      profile.readRows === 0 &&
      profile.upgradeRows === 2 &&
      profile.oldWorkerRows === 1 &&
      profile.staleRows === 0 &&
      profile.revokeRows === 2,
    profile,
  );
  await runMinuteJob();
  const lifetimes = await Promise.all(
    [null, "", "9", "10", "17", "30", "60", "61", "15.5", "abc", " 60 "].map(async (minutes) => ({
      minutes,
      ...(await probe({ op: "lifetime", minutes })),
    })),
  );
  const expectedLifetime = (minutes: string | null) =>
    minutes?.trim() === "60"
      ? 3_600_000
      : minutes === "30"
        ? 1_800_000
        : minutes === "17"
          ? 1_020_000
          : DEFAULT_LIFETIME_MS;
  check(
    "without read mode or AccountLive, the default is 10 min and whole minutes from 10 to 60 override it",
    lifetimes.every(
      ({ minutes, lifetimeMs, withoutLiveMs }) =>
        lifetimeMs === expectedLifetime(minutes) && withoutLiveMs === expectedLifetime(minutes),
    ),
    lifetimes,
  );
  check(
    "with both safeguards, only an unset value selects the 60 min default and invalid values give 10 min",
    lifetimes.every(
      ({ minutes, readLifetimeMs }) => readLifetimeMs === (minutes === null ? LIFETIME_MS : expectedLifetime(minutes)),
    ),
    lifetimes,
  );

  const aliceAccess = await issue("auth-alice");
  const aliceOtherAccess = await issue("auth-alice-2");
  const bobAccess = await issue("auth-bob");
  const carolAccess = await issue("auth-carol");
  const issuedLifetime = aliceAccess.expiresAt - aliceAccess.requestedAt;
  check(
    "the Worker uses 60 min when AccountLive checks sessions in read mode",
    Math.abs(issuedLifetime - LIFETIME_MS) <= CLOCK_SLACK_MS && aliceAccess.accessToken.startsWith("oba1."),
    { issuedLifetime },
  );

  check(
    "before the revoke the access token works on /v1/me, the ticket route and the live upgrade",
    (await meStatus(aliceAccess.accessToken)) === 200 &&
      (await ticketRouteStatus(aliceAccess.accessToken, remoteSession("auth-alice"))) === 200 &&
      (await upgradeStatus(liveUrl, bearer(aliceAccess.accessToken))) === 101,
  );

  const aliceAccessSocket = await open(aliceAccess.accessToken);
  const aliceSessionSocket = await open(sessionToken("auth-alice"));
  const aliceOtherSocket = await open(aliceOtherAccess.accessToken);
  check(
    "an access-token socket gets a ticket",
    isTicket(await liveTicket(aliceAccessSocket, remoteSession("auth-alice"))),
  );

  const activity = {
    access: await activityStatus(aliceAccess.accessToken),
    otherSession: await activityStatus(sessionToken("auth-alice-2")),
    hostSession: await activityStatus(sessionToken("auth-alice")),
  };
  check(
    "only the hosted server's own session can report activity",
    activity.access === 401 && activity.otherSession === 404 && activity.hostSession === 204,
    activity,
  );
  const logoutAt = Date.now();
  const logout = await worker.fetch(`${origin}/v1/auth/logout`, {
    method: "POST",
    headers: bearer(sessionToken("auth-alice")),
  });
  await logout.arrayBuffer();
  check("sign-out answers 204", logout.status === 204, logout.status);
  const meAfterLogout = await meStatus(aliceAccess.accessToken);
  timings.signOutMeRefusedMs = Date.now() - logoutAt;
  check("after sign-out /v1/me refuses the old access token at once", meAfterLogout === 401, meAfterLogout);
  const activityAfterLogout = await activityStatus(sessionToken("auth-alice"));
  check("sign-out stops activity reports from that session", activityAfterLogout === 404, activityAfterLogout);
  const ticketAfterLogout = await ticketRouteStatus(aliceAccess.accessToken, remoteSession("auth-alice"));
  check("after sign-out the ticket route refuses the old access token", ticketAfterLogout === 401, ticketAfterLogout);
  const upgradeAfterLogout = await upgradeStatus(liveUrl, bearer(aliceAccess.accessToken));
  check("after sign-out the live upgrade refuses the old access token", upgradeAfterLogout === 401, upgradeAfterLogout);
  const [accessClosed, sessionClosed] = await Promise.all([
    closedWithin(aliceAccessSocket, REVOKE_LIMIT_MS),
    closedWithin(aliceSessionSocket, REVOKE_LIMIT_MS),
  ]);
  timings.signOutAccessSocketClosedMs = accessClosed ? accessClosed.at - logoutAt : null;
  timings.signOutSessionSocketClosedMs = sessionClosed ? sessionClosed.at - logoutAt : null;
  check(
    "after sign-out the live sockets of that session close with 4001 in 60 s (access token and session token)",
    accessClosed?.code === SESSION_ENDED_CLOSE_CODE && sessionClosed?.code === SESSION_ENDED_CLOSE_CODE,
    { accessClosed, sessionClosed },
  );
  aliceOtherSocket.socket.send("ping");
  const otherPong = await aliceOtherSocket.next();
  const otherTicket = await liveTicket(aliceOtherSocket, remoteSession("auth-alice-2"));
  const otherMe = await meStatus(aliceOtherAccess.accessToken);
  check(
    "the socket of another session of the same user stays open and works",
    otherPong === "pong" && aliceOtherSocket.closedAt() === null && isTicket(otherTicket) && otherMe === 200,
    { otherPong, closedAt: aliceOtherSocket.closedAt(), otherTicket, otherMe },
  );

  const bobSocket = await open(bobAccess.accessToken);
  check(
    "before the revoke bob's socket gets a ticket",
    isTicket(await liveTicket(bobSocket, remoteSession("auth-bob"))),
  );
  const foreignAt = Date.now();
  await probe({ op: "foreign-revoke", sessionId: "auth-bob" });
  const bobTicketRoute = await ticketRouteStatus(bobAccess.accessToken, remoteSession("auth-bob"));
  check(
    "a revoke by another D1 writer: the ticket route refuses the access token at once",
    bobTicketRoute === 401,
    bobTicketRoute,
  );
  const bobLiveTicket = await liveTicket(bobSocket, remoteSession("auth-bob"));
  check(
    "a revoke by another D1 writer: the open socket gets no ticket",
    isSignInRequired(bobLiveTicket) || bobSocket.closedAt() !== null,
    bobLiveTicket,
  );
  timings.foreignMeRefusedMs = await waitFor(
    async () => (await meStatus(bobAccess.accessToken)) === 401,
    REVOKE_LIMIT_MS,
  );
  check(
    "a revoke by another D1 writer: /v1/me refuses the access token in 60 s",
    timings.foreignMeRefusedMs !== null,
    timings.foreignMeRefusedMs,
  );
  timings.foreignUpgradeRefusedMs = await waitFor(
    async () => (await upgradeStatus(liveUrl, bearer(bobAccess.accessToken))) === 401,
    REVOKE_LIMIT_MS,
  );
  check(
    "a revoke by another D1 writer: the live upgrade refuses the access token in 60 s",
    timings.foreignUpgradeRefusedMs !== null,
    timings.foreignUpgradeRefusedMs,
  );
  timings.foreignSocketClosedBeforeCronMs =
    bobSocket.closedAt() === null ? null : (bobSocket.closedAt() ?? 0) - foreignAt;
  const cronAt = Date.now();
  if (bobSocket.closedAt() === null) await runMinuteJob();
  const bobClosed = await closedWithin(bobSocket, REVOKE_LIMIT_MS);
  timings.foreignSocketClosedAfterCronMs =
    bobClosed && timings.foreignSocketClosedBeforeCronMs === null ? bobClosed.at - cronAt : null;
  check(
    "a revoke by another D1 writer: the minute job (or a repair sync) closes the socket with 4001",
    bobClosed?.code === SESSION_ENDED_CLOSE_CODE,
    { bobClosed, timings },
  );

  const carolSocket = await open(carolAccess.accessToken);
  const push = await probe({
    op: "stale-sync",
    userId: "carol",
    sessionId: "auth-carol",
    tokenHash: tokenHash(sessionToken("auth-carol")),
  });
  const carolClosed = await closedWithin(carolSocket, MESSAGE_LIMIT_MS);
  check(
    "the revoke push closes the socket and writes 0 rows (a stale snapshot that the store skips)",
    push.pushRowsWritten === 0 && carolClosed?.code === SESSION_ENDED_CLOSE_CODE,
    { push, carolClosed },
  );
  check(
    "the push does not revoke: carol's access token still works",
    (await meStatus(carolAccess.accessToken)) === 200,
  );
} catch (error) {
  check("run completed", false, error instanceof Error ? (error.stack ?? error.message) : String(error));
} finally {
  for (const client of opened) client.socket.terminate();
  await worker.stop();
}

const passed = await reportChecks(OUT, checks, {
  fields: {
    setup: {
      worker:
        "wrangler unstable_dev (workerd) with the real routes, the real live route, the real AccountLive object and the real minute job",
      accessTokenLifetimeMinutes: LIFETIME_MINUTES,
      sessionTruthMode: "read",
      revokeLimitMs: REVOKE_LIMIT_MS,
    },
    timings,
  },
});
process.exitCode = passed ? 0 : 1;
