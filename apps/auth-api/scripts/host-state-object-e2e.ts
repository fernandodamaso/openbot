import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isAccountBookmark } from "@openbot/contracts/account-bookmark";
import type { Unstable_DevWorker } from "wrangler";
import { createChecks, reportChecks } from "./e2e-checks.ts";
import type { D1Call, ProbeRequest } from "./host-state-object-worker";
import { probeCaller, startProbeWorker } from "./probe-stack.ts";
import { quote, ticketKeys, tokenHash } from "./test-keys.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const APP = join(ROOT, "apps", "auth-api");
const OUT = join(ROOT, ".openbot-build", "host-state-object-e2e");
const PROBE_WORKER = join(APP, "scripts", "host-state-object-worker.ts");
const RECHECK_MS = 10 * 60_000;
const OLD_OBJECT_CALL_LIMIT_MS = 1_000;

interface ProbeResult {
  ok: boolean;
  code?: string;
  status?: number | null;
  authEpoch?: number;
  machineToken?: string | null;
  generation?: number;
  cached?: boolean;
  pending?: number;
  hostStateCalls?: { invalidates: number };
  d1: D1Call[];
}

type Mode = "off" | "write" | "read";
type ObjectKind = "healthy" | "broken" | "slow";

interface ProbeReport {
  burst?: { requests: number; offQueries: number; readQueries: number; readQueriesAfterFirst: number };
  slowObject?: { fallbackMs: number; oldLimitMs: number };
  d1?: {
    sequence: typeof SEQUENCE;
    offQueries: number;
    writeQueries: number;
    readQueries: number;
    brokenReadQueries: number;
  };
  objectTruthSource?: {
    d1RotateInvalidates: number;
    objectRotateInvalidates: number;
    d1CronQueries: number;
    objectCronQueries: number;
  };
}

const { checks, check } = createChecks();

const OWNER = { id: "owner", email: "owner@example.test", name: "Owner" };
const MEMBER = { id: "member", email: "member@example.test", name: "Member" };
const AUTH_USER = { ...OWNER, avatarUrl: null, analyticsEnabled: null, chatColor: null };

function hostToken(hostId: string): string {
  return `token-${hostId}`;
}

function seedSql(hostIds: readonly string[]): string {
  const users = [OWNER, MEMBER].map(
    (user) =>
      `INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES (${quote(user.id)}, ${quote(`email:${user.email}`)}, ${quote(user.email)}, ${quote(user.name)}, 1, 1);`,
  );
  const hosts = hostIds.flatMap((hostId) => [
    `INSERT INTO remote_hosts(host_id, owner_user_id, name, machine_token_hash, auth_epoch, created_at, updated_at) VALUES (${quote(hostId)}, 'owner', 'Probe host', ${quote(tokenHash(hostToken(hostId)))}, 1, 1, 1);`,
    `INSERT INTO remote_memberships(membership_id, host_id, user_id, role, status, created_at, updated_at) VALUES (${quote(`${hostId}:owner`)}, ${quote(hostId)}, 'owner', 'owner', 'active', 1, 1);`,
    `INSERT INTO remote_memberships(membership_id, host_id, user_id, role, status, created_at, updated_at) VALUES (${quote(`${hostId}:member`)}, ${quote(hostId)}, 'member', 'member', 'active', 1, 1);`,
  ]);
  return [...users, ...hosts].join("\n");
}

function startProbe(vars: Record<string, string>, hostIds: readonly string[]) {
  return startProbeWorker({
    work: join(OUT, "probe"),
    name: "host-state-object",
    main: PROBE_WORKER,
    seeds: { "openbot-auth": seedSql(hostIds) },
    config: {
      durable_objects: {
        bindings: [
          { name: "HOST_STATE", class_name: "MeasuredHostState" },
          { name: "BROKEN_HOST_STATE", class_name: "BrokenHostState" },
          { name: "SLOW_HOST_STATE", class_name: "SlowHostState" },
        ],
      },
      migrations: [
        { tag: "host-state-v1", new_sqlite_classes: ["MeasuredHostState", "BrokenHostState", "SlowHostState"] },
      ],
      vars,
    },
  });
}

function caller(worker: Unstable_DevWorker, clock: { now: number }) {
  const probe = probeCaller<object, ProbeResult>(worker);
  return (
    mode: Mode,
    request: ProbeRequest,
    object: ObjectKind = "healthy",
    failInvalidate = false,
    truthSource?: "d1" | "object",
  ) =>
    probe({
      options: { mode, object, clock: clock.now, failInvalidate, ...(truthSource ? { truthSource } : {}) },
      request,
    });
}

const hostReads = (result: ProbeResult) => result.d1.filter((call) => call.sql.includes("FROM remote_hosts"));
const summary = (result: ProbeResult) => ({
  ok: result.ok,
  code: result.code,
  authEpoch: result.authEpoch,
  d1: result.d1.length,
  hostReads: hostReads(result).map((call) => call.session),
});

const SEQUENCE = [
  { op: "ticket", correct: true },
  { op: "ticket", correct: true },
  { op: "ticket", correct: true },
  { op: "homes", correct: true },
  { op: "homes", correct: true },
  { op: "ticket", correct: false },
  { op: "homes", correct: false },
] as const;

async function hostAuthSequence(
  call: ReturnType<typeof caller>,
  mode: Mode,
  hostId: string,
  object: ObjectKind = "healthy",
) {
  const results: ProbeResult[] = [];
  for (const item of SEQUENCE) {
    results.push(
      await call(mode, { op: item.op, hostId, token: item.correct ? hostToken(hostId) : "wrong-token" }, object),
    );
  }
  return results;
}

const sameQueries = (left: ProbeResult[], right: ProbeResult[]) =>
  JSON.stringify(left.map((result) => [result.ok, result.code ?? null, result.d1])) ===
  JSON.stringify(right.map((result) => [result.ok, result.code ?? null, result.d1]));

const totalQueries = (results: ProbeResult[]) => results.reduce((total, result) => total + result.d1.length, 0);

await rm(OUT, { recursive: true, force: true });
const vars = await ticketKeys();
const clock = { now: Date.now() };
const hostIds = [
  "h-off",
  "h-write",
  "h-read",
  "h-epoch",
  "h-broken",
  "h-slow",
  "h-burst",
  "h-retry",
  "h-object",
  "h-d1-rotate",
] as const;
const report: ProbeReport = {};
const current = await startProbe(vars, hostIds);

try {
  const callCurrent = caller(current, clock);

  const currentOff = await hostAuthSequence(callCurrent, "off", "h-off");
  check(
    "flag off: each host authentication reads the host from D1",
    currentOff.every((result) => hostReads(result).length > 0),
    { current: currentOff.map(summary) },
  );
  const offState = await callCurrent("off", { op: "state", hostId: "h-off" });
  check("flag off: no host state object is written", offState.ok && offState.generation === 0 && !offState.cached, {
    offState,
  });

  const currentWrite = await hostAuthSequence(callCurrent, "write", "h-write");
  const offWrite = await hostAuthSequence(callCurrent, "off", "h-write");
  check("flag write: host authentication makes the same D1 queries as flag off", sameQueries(offWrite, currentWrite), {
    current: currentWrite.map(summary),
  });

  const burstBaseline: ProbeResult[] = [];
  const burstRead: ProbeResult[] = [];
  for (let index = 0; index < 20; index += 1) {
    burstBaseline.push(
      await callCurrent("off", { op: index % 2 ? "homes" : "ticket", hostId: "h-burst", token: hostToken("h-burst") }),
    );
    burstRead.push(
      await callCurrent("read", { op: index % 2 ? "homes" : "ticket", hostId: "h-burst", token: hostToken("h-burst") }),
    );
  }
  report.burst = {
    requests: burstRead.length,
    offQueries: totalQueries(burstBaseline),
    readQueries: totalQueries(burstRead),
    readQueriesAfterFirst: totalQueries(burstRead.slice(1)),
  };
  check(
    "flag read: 0 D1 queries for host authentication after the first request",
    burstRead.every((result) => result.ok) && burstRead[0]?.d1.length === 1 && totalQueries(burstRead.slice(1)) === 0,
    report.burst,
  );

  const read = await hostAuthSequence(callCurrent, "read", "h-read");
  check(
    "flag read: a wrong token is still refused with a fresh entry",
    read[5]?.code === "host_unauthorized" && read[6]?.code === "host_unauthorized",
    {
      read: read.map(summary),
    },
  );

  clock.now += RECHECK_MS + 1_000;
  const expired = await callCurrent("read", { op: "ticket", hostId: "h-read", token: hostToken("h-read") });
  const refreshed = await callCurrent("read", { op: "ticket", hostId: "h-read", token: hostToken("h-read") });
  check(
    "flag read: an entry older than 10 min is checked again on a replica at the stored bookmark",
    expired.ok &&
      hostReads(expired).length === 1 &&
      hostReads(expired).every((call) => isAccountBookmark(call.session)) &&
      refreshed.d1.length === 0,
    { expired: summary(expired), refreshed: summary(refreshed) },
  );

  const beforeRotation = await callCurrent("read", { op: "ticket", hostId: "h-read", token: hostToken("h-read") });
  const rotation = await callCurrent("read", {
    op: "rotate",
    hostId: "h-read",
    token: hostToken("h-read"),
    user: AUTH_USER,
    ownerMembershipId: "h-read:owner",
  });
  const oldToken = await callCurrent("read", { op: "ticket", hostId: "h-read", token: hostToken("h-read") });
  const newToken = await callCurrent("read", { op: "ticket", hostId: "h-read", token: rotation.machineToken ?? "" });
  const newTokenAgain = await callCurrent("read", {
    op: "ticket",
    hostId: "h-read",
    token: rotation.machineToken ?? "",
  });
  check(
    "flag read: a key rotation is seen at once",
    rotation.ok &&
      typeof rotation.machineToken === "string" &&
      oldToken.code === "host_unauthorized" &&
      newToken.ok &&
      newToken.authEpoch === (beforeRotation.authEpoch ?? 0) + 1 &&
      newTokenAgain.d1.length === 0,
    {
      beforeRotation: summary(beforeRotation),
      rotation: { ok: rotation.ok, code: rotation.code, authEpoch: rotation.authEpoch },
      oldToken: summary(oldToken),
      newToken: summary(newToken),
      newTokenAgain: summary(newTokenAgain),
    },
  );

  const epochToken = hostToken("h-epoch");
  const beforeEpoch = await callCurrent("read", { op: "ticket", hostId: "h-epoch", token: epochToken });
  const cachedEpoch = await callCurrent("read", { op: "ticket", hostId: "h-epoch", token: epochToken });
  const removal = await callCurrent("read", {
    op: "revoke-member",
    hostId: "h-epoch",
    actorUserId: OWNER.id,
    membershipId: "h-epoch:member",
  });
  const afterEpoch = await callCurrent("read", { op: "ticket", hostId: "h-epoch", token: epochToken });
  const revoke = await callCurrent("read", {
    op: "revoke-host",
    hostId: "h-epoch",
    token: epochToken,
    user: AUTH_USER,
  });
  const afterRevoke = await callCurrent("read", { op: "ticket", hostId: "h-epoch", token: epochToken });
  check(
    "flag read: a member removal keeps the host auth epoch and the host credential",
    cachedEpoch.d1.length === 0 &&
      removal.ok &&
      afterEpoch.ok &&
      beforeEpoch.authEpoch !== undefined &&
      afterEpoch.authEpoch === beforeEpoch.authEpoch,
    { beforeEpoch: summary(beforeEpoch), cachedEpoch: summary(cachedEpoch), removal, afterEpoch: summary(afterEpoch) },
  );
  check(
    "flag read: a revoked host credential is refused at once",
    revoke.ok && afterRevoke.code === "host_unauthorized",
    { revoke: { ok: revoke.ok, code: revoke.code }, afterRevoke: summary(afterRevoke) },
  );

  const brokenRead = await hostAuthSequence(callCurrent, "read", "h-broken", "broken");
  const brokenBaseline = await hostAuthSequence(callCurrent, "off", "h-broken");
  check(
    "flag read: an object failure falls back to D1 with the flag off queries",
    sameQueries(brokenBaseline, brokenRead),
    { brokenRead: brokenRead.map(summary) },
  );
  const brokenRotation = await callCurrent(
    "read",
    {
      op: "rotate",
      hostId: "h-broken",
      token: hostToken("h-broken"),
      user: AUTH_USER,
      ownerMembershipId: "h-broken:owner",
    },
    "broken",
  );
  const brokenAfter = await callCurrent(
    "read",
    { op: "ticket", hostId: "h-broken", token: brokenRotation.machineToken ?? "" },
    "broken",
  );
  check("flag read: a key rotation succeeds while the object fails", brokenRotation.ok && brokenAfter.ok, {
    brokenRotation: { ok: brokenRotation.ok, code: brokenRotation.code },
    brokenAfter: summary(brokenAfter),
  });

  const slowRequest: ProbeRequest = { op: "ticket", hostId: "h-slow", token: hostToken("h-slow") };
  const slowStarted = performance.now();
  const slowRead = await callCurrent("read", slowRequest, "slow");
  const slowFallbackMs = Math.round(performance.now() - slowStarted);
  const slowBaseline = await callCurrent("off", slowRequest);
  report.slowObject = { fallbackMs: slowFallbackMs, oldLimitMs: OLD_OBJECT_CALL_LIMIT_MS };
  check(
    "flag read: an object that starts slowly falls back to D1 before the old 1 s limit",
    sameQueries([slowBaseline], [slowRead]) && slowFallbackMs < OLD_OBJECT_CALL_LIMIT_MS,
    { slowRead: summary(slowRead), fallbackMs: slowFallbackMs },
  );

  const retryToken = hostToken("h-retry");
  const retryFilled = await callCurrent("read", { op: "ticket", hostId: "h-retry", token: retryToken });
  const retryRotation = await callCurrent(
    "read",
    { op: "rotate", hostId: "h-retry", token: retryToken, user: AUTH_USER, ownerMembershipId: "h-retry:owner" },
    "healthy",
    true,
  );
  const retryStale = await callCurrent("read", { op: "ticket", hostId: "h-retry", token: retryToken });
  const retryQueued = await callCurrent("read", { op: "state", hostId: "h-retry" });
  clock.now += 60_000;
  const retried = await callCurrent("read", { op: "host-state-retry" });
  const retryApplied = await callCurrent("read", { op: "state", hostId: "h-retry" });
  const retryOldToken = await callCurrent("read", { op: "ticket", hostId: "h-retry", token: retryToken });
  const retryNewToken = await callCurrent("read", {
    op: "ticket",
    hostId: "h-retry",
    token: retryRotation.machineToken ?? "",
  });
  check(
    "flag read: a failed invalidation is queued, retried by the cron within 60 s, and applied",
    retryFilled.ok &&
      retryRotation.ok &&
      retryStale.ok &&
      retryQueued.pending === 1 &&
      retried.ok &&
      retried.pending === 0 &&
      (retryApplied.generation ?? 0) > (retryQueued.generation ?? 0) &&
      retryOldToken.code === "host_unauthorized" &&
      retryNewToken.ok,
    {
      retryStale: summary(retryStale),
      retryQueued: { generation: retryQueued.generation, pending: retryQueued.pending },
      retried: { ok: retried.ok, code: retried.code, pending: retried.pending, d1: retried.d1.length },
      retryApplied: { generation: retryApplied.generation, pending: retryApplied.pending },
      retryOldToken: summary(retryOldToken),
      retryNewToken: summary(retryNewToken),
    },
  );
  clock.now += RECHECK_MS;
  const expiredRetry = await callCurrent("read", { op: "host-state-retry" });
  check("flag read: the cron makes 1 D1 query when no invalidation waits", expiredRetry.d1.length === 1, {
    d1: expiredRetry.d1,
  });

  const d1Rotate = await callCurrent(
    "read",
    {
      op: "rotate",
      hostId: "h-d1-rotate",
      token: hostToken("h-d1-rotate"),
      user: AUTH_USER,
      ownerMembershipId: "h-d1-rotate:owner",
    },
    "healthy",
    false,
    "d1",
  );
  const objectRotate = await callCurrent(
    "read",
    {
      op: "rotate",
      hostId: "h-object",
      token: hostToken("h-object"),
      user: AUTH_USER,
      ownerMembershipId: "h-object:owner",
    },
    "healthy",
    false,
    "object",
  );
  const objectCronRetry = await callCurrent("read", { op: "host-state-retry" }, "healthy", false, "object");
  report.objectTruthSource = {
    d1RotateInvalidates: d1Rotate.hostStateCalls?.invalidates ?? -1,
    objectRotateInvalidates: objectRotate.hostStateCalls?.invalidates ?? -1,
    d1CronQueries: expiredRetry.d1.length,
    objectCronQueries: objectCronRetry.d1.length,
  };
  check(
    "HOST_TRUTH_SOURCE=object skips hostState.invalidate and 1-min cron retry polling while HOST_TRUTH_SOURCE=d1 keeps both",
    d1Rotate.ok &&
      d1Rotate.hostStateCalls?.invalidates === 1 &&
      objectRotate.ok &&
      objectRotate.hostStateCalls?.invalidates === 0 &&
      objectCronRetry.ok &&
      objectCronRetry.d1.length === 0,
    report.objectTruthSource,
  );

  report.d1 = {
    sequence: SEQUENCE,
    offQueries: totalQueries(currentOff),
    writeQueries: totalQueries(currentWrite),
    readQueries: totalQueries(read),
    brokenReadQueries: totalQueries(brokenRead),
  };
} finally {
  await current.stop();
}

if (!(await reportChecks(OUT, checks, { fields: report }))) process.exitCode = 1;
