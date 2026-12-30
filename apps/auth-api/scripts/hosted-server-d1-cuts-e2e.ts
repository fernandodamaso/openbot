import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Unstable_DevWorker } from "wrangler";
import { createChecks, reportChecks } from "./e2e-checks.ts";
import type { D1Call } from "./host-state-object-worker";
import type { ProbeOptions, ProbeRequest } from "./hosted-server-d1-cuts-worker";
import { probeCaller, startProbeWorker } from "./probe-stack.ts";
import { quote, ticketKeys, tokenHash } from "./test-keys.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const APP = join(ROOT, "apps", "auth-api");
const OUT = join(ROOT, ".openbot-build", "hosted-server-d1-cuts");
const ENTRY = join(APP, "scripts", "hosted-server-d1-cuts-worker.ts");
const OWNER = "owner";
const OTHER = "other";
const POOL_TOKEN = "pool-token-0123456789-abcdefghijklmnop";
const FAR = 9_000_000_000_000;
const LISTER = "lister";
const LISTED = ["hs-list-a", "hs-list-b"];
const REPLICA_BOOKMARK = "00000005-00000000";
const NEWER_BOOKMARK = "00000009-00000000";
const OLDER_BOOKMARK = "00000003-00000000";

interface ProbeFields {
  code?: string;
  serverId?: string;
  sleeping?: boolean;
  state?: string;
  desired_state?: string;
  next_run_at?: number | null;
  last_active_at?: number | null;
}

interface ProbeResult {
  ok: boolean;
  status?: number;
  value?: string | string[] | ProbeFields | null;
  code?: string;
  d1: D1Call[];
  hostD1?: D1Call[];
}

const { checks, check } = createChecks();

function hostedRow(serverId: string, owner: string, desired: string, observed: string): string {
  return `INSERT INTO hosted_servers(server_id, owner_user_id, name, size, plan, billing_interval, currency, desired_state, observed_state, idempotency_key, created_at, updated_at) VALUES (${quote(serverId)}, ${quote(owner)}, ${quote(serverId)}, 'default', 'standard', 'month', 'eur', ${quote(desired)}, ${quote(observed)}, ${quote(`${serverId}-key`)}, 1, 1);`;
}

function ownHost(hostId: string): string {
  return `INSERT INTO remote_hosts(host_id, owner_user_id, name, created_at, updated_at) VALUES (${quote(hostId)}, ${quote(OWNER)}, ${quote(hostId)}, 1, 1);`;
}

const reportToken = (serverId: string) => `report-token-${serverId}`;

function reportingRow(serverId: string, desired: string, observed: string, revoked = false): string[] {
  const session = `${serverId}-session`;
  return [
    hostedRow(serverId, OWNER, desired, observed),
    `INSERT INTO auth_sessions(id, user_id, token_hash, expires_at, created_at, last_used_at, revoked_at) VALUES (${quote(session)}, ${quote(OWNER)}, ${quote(tokenHash(reportToken(serverId)))}, ${FAR}, 1, 1, ${revoked ? 1 : "NULL"});`,
    `UPDATE hosted_servers SET auth_session_id = ${quote(session)} WHERE server_id = ${quote(serverId)};`,
  ];
}

function poolSql(): string[] {
  return [
    ...["leaseweb:1", "leaseweb:2"].map(
      (hostId) =>
        `INSERT INTO operator_hosts(host_id, location, product, added_at, assign_token_hash, seen_at) VALUES (${quote(hostId)}, 'AMS-01', 'VPS10', 1, ${quote(tokenHash(POOL_TOKEN))}, NULL);`,
    ),
    hostedRow("hs-claim", OWNER, "running", "starting"),
    `UPDATE hosted_servers SET operator_host = 'leaseweb:2', last_wake_reason = 'create', claim_token_hash = 'claim-hash', claim_expires_at = ${FAR} WHERE server_id = 'hs-claim';`,
  ];
}

function hostSeedSql(): string {
  const orderedRow = (serverId: string, desired: string, observed: string) => [
    hostedRow(serverId, OWNER, desired, observed),
    `UPDATE hosted_servers SET auth_session_id = ${quote(`${serverId}-session`)} WHERE server_id = ${quote(serverId)};`,
  ];
  return [
    ...orderedRow("hs-ord-active", "running", "running"),
    ...orderedRow("hs-ord-stopped", "stopped", "stopped"),
    ...orderedRow("hs-ord-gone", "deleted", "stopped"),
    ...orderedRow("hs-ord-revoked", "running", "running"),
  ].join("\n");
}

function seedSql(): string {
  return [
    ...[OWNER, OTHER, LISTER].map(
      (id) =>
        `INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES (${quote(id)}, ${quote(`email:${id}@example.test`)}, ${quote(`${id}@example.test`)}, ${quote(id)}, 1, 1);`,
    ),
    ownHost("self-registered"),
    ownHost("hs-lag"),
    hostedRow("hs-sleep", OWNER, "idle", "running"),
    hostedRow("hs-lag", OWNER, "idle", "running"),
    hostedRow("hs-ended", OWNER, "stopped", "stopped"),
    hostedRow("hs-deleted", OWNER, "deleted", "stopped"),
    hostedRow("hs-other", OTHER, "running", "running"),
    ...["off", "on"].flatMap((cut) => [
      ...reportingRow(`hs-use-${cut}`, "running", "running"),
      ...reportingRow(`hs-routine-${cut}`, "idle", "stopped"),
      ...reportingRow(`hs-stopped-${cut}`, "stopped", "stopped"),
      ...reportingRow(`hs-gone-${cut}`, "deleted", "stopped"),
      ...reportingRow(`hs-revoked-${cut}`, "running", "running", true),
    ]),
    ...[
      ["hs-ord-active", false],
      ["hs-ord-stopped", false],
      ["hs-ord-gone", false],
      ["hs-ord-revoked", true],
    ].flatMap(([serverId, revoked]) => [
      `INSERT INTO auth_sessions(id, user_id, token_hash, expires_at, created_at, last_used_at, revoked_at) VALUES (${quote(`${String(serverId)}-session`)}, ${quote(OWNER)}, ${quote(tokenHash(reportToken(String(serverId))))}, ${FAR}, 1, 1, ${revoked ? 1 : "NULL"});`,
      `INSERT INTO session_token_directory(token_hash, user_id, kind, session_id, created_at) VALUES (${quote(tokenHash(reportToken(String(serverId))))}, ${quote(OWNER)}, 'auth', ${quote(`${String(serverId)}-session`)}, 1);`,
    ]),
    ...poolSql(),
    hostedRow("hs-list-a", LISTER, "running", "running"),
    hostedRow("hs-list-b", LISTER, "idle", "running"),
    hostedRow("hs-list-gone", LISTER, "deleted", "stopped"),
  ].join("\n");
}

async function startProbe(): Promise<Unstable_DevWorker> {
  return startProbeWorker({
    work: join(OUT, "probe"),
    name: "hosted-server-d1-cuts",
    main: ENTRY,
    seeds: { "openbot-auth": seedSql(), "openbot-hosts": hostSeedSql() },
    config: {
      durable_objects: { bindings: [{ name: "ACCOUNT_LIVE", class_name: "MeasuredAccountLive" }] },
      migrations: [{ tag: "hosted-cuts-v1", new_sqlite_classes: ["MeasuredAccountLive"] }],
      vars: { ...(await ticketKeys()), REMOTE_SIGNAL_URL: "wss://signal.test/v1/signal" },
    },
  });
}

function caller(worker: Unstable_DevWorker) {
  const call = probeCaller<{ options: ProbeOptions; request: ProbeRequest }, ProbeResult>(worker);
  return (options: ProbeOptions, request: ProbeRequest) => call({ options, request });
}

type Probe = ReturnType<typeof caller>;

const ON: ProbeOptions = { cuts: "on" };
const OFF: ProbeOptions = { cuts: "off" };
const hostedReads = (result: ProbeResult) =>
  result.d1.filter((call) => /(?:FROM|JOIN) hosted_servers\b/u.test(call.sql));
const primaryReads = (result: ProbeResult) =>
  hostedReads(result).filter((call) => call.session === "first-primary" || call.session === "primary");
const rechecks = (result: ProbeResult) => result.d1.filter((call) => call.session === "first-primary");
const absenceProbes = (result: ProbeResult) =>
  result.d1.filter(
    (call) =>
      call.session === "primary" && call.sql === "SELECT desired_state FROM hosted_servers WHERE server_id = ? LIMIT 1",
  );
const reservationReads = (result: ProbeResult) =>
  result.d1.filter((call) => call.sql.startsWith("SELECT owner_user_id, desired_state FROM hosted_servers"));
const sqlOf = (result: ProbeResult) => result.d1.map((call) => `${call.session}: ${call.sql.slice(0, 120)}`);
const summary = (result: ProbeResult) => ({
  ok: result.ok,
  status: result.status,
  code: result.code,
  value: result.value,
  d1: sqlOf(result),
});
const routeState = (hostId: string): ProbeRequest => ({ op: "route-state", hostId });
const status = (userId: string, serverId: string): ProbeRequest => ({ op: "status", userId, serverId });
const register = (userId: string, hostId: string): ProbeRequest => ({ op: "register", userId, hostId });
const fields = (result: ProbeResult): ProbeFields =>
  result.value && typeof result.value === "object" && !Array.isArray(result.value) ? result.value : {};
const list = (userId: string, bookmark?: string): ProbeRequest => ({
  op: "list",
  userId,
  ...(bookmark ? { bookmark } : {}),
});
const LIST_ON: ProbeOptions = { cuts: "on", listCache: "on", sessionBookmark: REPLICA_BOOKMARK };
const LIST_OFF: ProbeOptions = { cuts: "on", listCache: "off", sessionBookmark: REPLICA_BOOKMARK };
const listed = (result: ProbeResult, expected: readonly string[]) =>
  result.status === 200 &&
  Array.isArray(result.value) &&
  JSON.stringify([...result.value].sort()) === JSON.stringify([...expected].sort());

async function routeStateCuts(probe: Probe) {
  const offFirst = await probe(OFF, routeState("self-a"));
  const offSecond = await probe(OFF, routeState("self-a"));
  check(
    "off: each route state of a server that is not hosted reads hosted_servers",
    offFirst.value === "not_hosted" &&
      offSecond.value === "not_hosted" &&
      hostedReads(offFirst).length === 1 &&
      hostedReads(offSecond).length === 1,
    { first: summary(offFirst), second: summary(offSecond) },
  );
  const onFirst = await probe(ON, routeState("self-b"));
  const onSecond = await probe(ON, routeState("self-b"));
  check(
    "on: a repeated route state of a server that is not hosted makes 0 D1 queries",
    onFirst.value === "not_hosted" &&
      onSecond.value === "not_hosted" &&
      hostedReads(onFirst).length === 1 &&
      onSecond.d1.length === 0,
    { first: summary(onFirst), second: summary(onSecond) },
  );
  for (const [serverId, expected] of [
    ["hs-sleep", "sleeping"],
    ["hs-ended", "ended"],
  ] as const) {
    const first = await probe(ON, routeState(serverId));
    const second = await probe(ON, routeState(serverId));
    check(
      `on: a ${expected} hosted server is never cached and reads D1 each time`,
      first.value === expected &&
        second.value === expected &&
        hostedReads(first).length === hostedReads(second).length &&
        hostedReads(second).length > 0 &&
        (expected !== "ended" || primaryReads(second).length === 1),
      { first: summary(first), second: summary(second) },
    );
  }
  const deletedFirst = await probe(ON, routeState("hs-deleted"));
  const deletedSecond = await probe(ON, routeState("hs-deleted"));
  check(
    "on: a deleted hosted server is not hosted, and the repeat makes 0 D1 queries",
    deletedFirst.value === "not_hosted" && deletedSecond.value === "not_hosted" && deletedSecond.d1.length === 0,
    { first: summary(deletedFirst), second: summary(deletedSecond) },
  );
}

async function statusCuts(probe: Probe) {
  const offMissing = await probe(OFF, status(OWNER, "self-c"));
  check(
    "off: a status of a server that is not hosted reads the replica and then runs the whole request again on the primary",
    offMissing.status === 404 && hostedReads(offMissing).length === 2 && rechecks(offMissing).length === 1,
    summary(offMissing),
  );
  const onMissing = await probe(ON, status(OWNER, "self-d"));
  const onRepeat = await probe(ON, status(OWNER, "self-d"));
  check(
    "on: a status of an unknown server confirms the absence with one key read on the primary, and does not run the request again",
    onMissing.status === 404 &&
      fields(onMissing).code === "hosted_server_not_found" &&
      hostedReads(onMissing).length === 2 &&
      absenceProbes(onMissing).length === 1 &&
      rechecks(onMissing).length === 0,
    summary(onMissing),
  );
  check(
    "on: a repeated status of a server that is not hosted makes 0 D1 queries",
    onRepeat.status === 404 && onRepeat.d1.length === 0,
    summary(onRepeat),
  );
  const registered = await probe(ON, status(OWNER, "self-registered"));
  const registeredRepeat = await probe(ON, status(OWNER, "self-registered"));
  check(
    "on: a status of a registered server that is not hosted makes one replica read and no primary read",
    registered.status === 404 &&
      fields(registered).code === "hosted_server_not_found" &&
      hostedReads(registered).length === 1 &&
      primaryReads(registered).length === 0 &&
      registeredRepeat.status === 404 &&
      registeredRepeat.d1.length === 0,
    { first: summary(registered), repeat: summary(registeredRepeat) },
  );
  const refusedOff = await probe(OFF, status(OWNER, "hs-other"));
  const refusedOn = await probe(ON, status(OWNER, "hs-other"));
  check(
    "on: a user who is not a member makes no more primary reads than off",
    refusedOn.status === 404 && primaryReads(refusedOn).length === primaryReads(refusedOff).length,
    { off: summary(refusedOff), on: summary(refusedOn) },
  );
  for (const options of [OFF, ON]) {
    const found = await probe(options, status(OWNER, "hs-sleep"));
    check(
      `${options.cuts}: the owner gets the status of a hosted server from one read`,
      found.status === 200 &&
        fields(found).serverId === "hs-sleep" &&
        fields(found).sleeping === true &&
        hostedReads(found).length === 1,
      summary(found),
    );
    const refused = await probe(options, status(OWNER, "hs-other"));
    check(
      `${options.cuts}: a user who is not a member gets 404 after the primary recheck`,
      refused.status === 404 && primaryReads(refused).length > 0,
      summary(refused),
    );
  }
  const deleted = await probe(ON, status(OWNER, "hs-deleted"));
  check(
    "on: a deleted hosted server answers 404 with no primary read",
    deleted.status === 404 && primaryReads(deleted).length === 0,
    summary(deleted),
  );
  const offLag = await probe({ ...OFF, lag: true }, status(OWNER, "hs-lag"));
  check(
    "off: a replica that lags gets the row from the primary recheck",
    offLag.status === 200 && primaryReads(offLag).length === 1,
    summary(offLag),
  );
  const onLag = await probe({ ...ON, lag: true }, status(OWNER, "hs-lag"));
  check(
    "on: a replica that lags still gets the row: the primary key read finds it and the old recheck runs",
    onLag.status === 200 && absenceProbes(onLag).length === 1 && rechecks(onLag).length === 1,
    summary(onLag),
  );
}

async function reservationCuts(probe: Probe) {
  const offFirst = await probe(OFF, register(OWNER, "self-e"));
  const offSecond = await probe(OFF, register(OWNER, "self-e"));
  check(
    "off: each register reads the hosted reservation",
    offFirst.ok && offSecond.ok && reservationReads(offFirst).length === 1 && reservationReads(offSecond).length === 1,
    { first: summary(offFirst), second: summary(offSecond) },
  );
  const onFirst = await probe(ON, register(OWNER, "self-f"));
  const onSecond = await probe(ON, register(OWNER, "self-f"));
  check(
    "on: a repeated register of a host with no reservation skips the reservation read",
    onFirst.ok && onSecond.ok && reservationReads(onFirst).length === 1 && reservationReads(onSecond).length === 0,
    { first: summary(onFirst), second: summary(onSecond) },
  );
  for (const options of [OFF, ON]) {
    const other = await probe(options, register(OWNER, "hs-other"));
    check(
      `${options.cuts}: a register of another account's hosted server is refused`,
      !other.ok && other.code === "host_owner_mismatch" && reservationReads(other).length === 1,
      summary(other),
    );
    const deleted = await probe(options, register(OWNER, "hs-deleted"));
    check(
      `${options.cuts}: a register of a deleted hosted server is refused, also after route state cached it as not hosted`,
      !deleted.ok && deleted.code === "host_owner_mismatch" && reservationReads(deleted).length === 1,
      summary(deleted),
    );
  }
}

const activity = (serverId: string, inUse: boolean, nextRunAt?: number | null): ProbeRequest => ({
  op: "activity",
  serverId,
  token: reportToken(serverId),
  inUse,
  ...(nextRunAt === undefined ? {} : { nextRunAt }),
});
const primaryCalls = (result: ProbeResult) => result.d1.filter((call) => call.session === "primary");

async function storedRow(probe: Probe, serverId: string): Promise<ProbeFields> {
  return fields(await probe(OFF, { op: "row", serverId }));
}

async function activityCuts(probe: Probe) {
  const nextRunAt = Date.now() + 60 * 60_000;
  const statements = { off: 0, on: 0 };
  for (const [cut, options] of [
    ["off", OFF],
    ["on", { ...OFF, lifecycle: true }],
  ] as const) {
    const before = Date.now();
    const use = await probe(options, activity(`hs-use-${cut}`, true, nextRunAt));
    const used = await storedRow(probe, `hs-use-${cut}`);
    statements[cut] += primaryCalls(use).length;
    check(
      `${cut}: a report with use of a running server writes last_active_at and next_run_at`,
      use.ok &&
        used.desired_state === "running" &&
        used.next_run_at === nextRunAt &&
        (used.last_active_at ?? 0) >= before &&
        primaryCalls(use).length === (cut === "on" ? 1 : 3),
      { result: summary(use), row: used },
    );
    const routine = await probe(options, activity(`hs-routine-${cut}`, false, nextRunAt));
    const routined = await storedRow(probe, `hs-routine-${cut}`);
    statements[cut] += primaryCalls(routine).length;
    check(
      `${cut}: a new routine time of an idle server writes next_run_at and keeps it idle with no activity`,
      routine.ok &&
        routined.desired_state === "idle" &&
        routined.next_run_at === nextRunAt &&
        routined.last_active_at === null &&
        primaryCalls(routine).length === (cut === "on" ? 1 : 3),
      { result: summary(routine), row: routined },
    );
    const kept = await probe(options, activity(`hs-routine-${cut}`, true));
    const keptRow = await storedRow(probe, `hs-routine-${cut}`);
    check(
      `${cut}: a report with use and no routine time keeps next_run_at and does not wake an idle server`,
      kept.ok &&
        keptRow.desired_state === "idle" &&
        keptRow.next_run_at === nextRunAt &&
        keptRow.last_active_at === null,
      { result: summary(kept), row: keptRow },
    );
    const stopped = await probe(options, activity(`hs-stopped-${cut}`, true));
    const stoppedRow = await storedRow(probe, `hs-stopped-${cut}`);
    check(
      `${cut}: a report with use does not mark a stopped server active`,
      stopped.ok && stoppedRow.desired_state === "stopped" && stoppedRow.last_active_at === null,
      { result: summary(stopped), row: stoppedRow },
    );
    for (const serverId of [`hs-gone-${cut}`, `hs-revoked-${cut}`]) {
      const refused = await probe(options, activity(serverId, true, nextRunAt));
      const row = await storedRow(probe, serverId);
      check(
        `${cut}: ${serverId.startsWith("hs-gone") ? "a deleted server" : "a revoked session"} gets 404 and writes nothing`,
        !refused.ok &&
          refused.code === "hosted_server_not_found" &&
          row.next_run_at === null &&
          row.last_active_at === null,
        { result: summary(refused), row },
      );
    }
  }
  check(
    "on: the reports of use and routine time make fewer primary statements than off",
    statements.on < statements.off,
    statements,
  );
}

async function orderedActivityCuts(probe: Probe) {
  const nextRunAt = Date.now() + 60 * 60_000;
  const ORDERED_D1: ProbeOptions = { cuts: "off", lifecycle: true, ordered: true };
  const ORDERED_TRUTH: ProbeOptions = { cuts: "off", lifecycle: true, ordered: true, sessionTruth: true };
  const authPrimary = (result: ProbeResult) =>
    result.d1.filter((call) => call.session === "primary" && /\bauth_sessions\b/u.test(call.sql));
  const hostCalls = (result: ProbeResult) => result.hostD1 ?? [];

  const revokedD1 = await probe(ORDERED_D1, activity("hs-ord-revoked", true, nextRunAt));
  const stoppedD1 = await probe(ORDERED_D1, activity("hs-ord-stopped", true));
  const noopD1 = await probe(ORDERED_D1, activity("hs-ord-active", false));
  check(
    "ordered without SessionTruth: revoked session, stopped server, and no-op each query auth_sessions once (no double-query fallback)",
    !revokedD1.ok &&
      revokedD1.code === "hosted_server_not_found" &&
      authPrimary(revokedD1).length === 1 &&
      hostCalls(revokedD1).length === 0 &&
      stoppedD1.ok &&
      authPrimary(stoppedD1).length === 1 &&
      noopD1.ok &&
      authPrimary(noopD1).length === 1 &&
      hostCalls(noopD1).length === 1,
    {
      revoked: { d1: revokedD1.d1, hostD1: hostCalls(revokedD1) },
      stopped: { d1: stoppedD1.d1, hostD1: hostCalls(stoppedD1) },
      noop: { d1: noopD1.d1, hostD1: hostCalls(noopD1) },
    },
  );

  await probe(ORDERED_TRUTH, activity("hs-ord-active", true, nextRunAt));
  const warmActive = await probe(ORDERED_TRUTH, activity("hs-ord-active", true, nextRunAt));
  const warmNoopSameRun = await probe(ORDERED_TRUTH, activity("hs-ord-active", false, nextRunAt));
  const warmNoopNoRun = await probe(ORDERED_TRUTH, activity("hs-ord-active", false));
  const warmStopped = await probe(ORDERED_TRUTH, activity("hs-ord-stopped", true));
  const warmRevoked = await probe(ORDERED_TRUTH, activity("hs-ord-revoked", true, nextRunAt));
  const warmGone = await probe(ORDERED_TRUTH, activity("hs-ord-gone", true, nextRunAt));
  const counts = {
    activeMainAuthPrimary: authPrimary(warmActive).length,
    activeHostD1: hostCalls(warmActive).length,
    noopSameRunMainAuthPrimary: authPrimary(warmNoopSameRun).length,
    noopNoRunMainAuthPrimary: authPrimary(warmNoopNoRun).length,
    noopNoRunHostD1: hostCalls(warmNoopNoRun).length,
    stoppedMainAuthPrimary: authPrimary(warmStopped).length,
    revokedMainAuthPrimary: authPrimary(warmRevoked).length,
    revokedHostD1: hostCalls(warmRevoked).length,
    goneMainAuthPrimary: authPrimary(warmGone).length,
  };
  check(
    "ordered with SessionTruth: warm active, no-op, stopped, revoked, and deleted reports make 0 Main D1 primary auth_sessions queries",
    warmActive.ok &&
      counts.activeMainAuthPrimary === 0 &&
      counts.activeHostD1 === 1 &&
      warmNoopSameRun.ok &&
      counts.noopSameRunMainAuthPrimary === 0 &&
      warmNoopNoRun.ok &&
      counts.noopNoRunMainAuthPrimary === 0 &&
      counts.noopNoRunHostD1 === 1 &&
      warmStopped.ok &&
      counts.stoppedMainAuthPrimary === 0 &&
      !warmRevoked.ok &&
      warmRevoked.code === "hosted_server_not_found" &&
      counts.revokedMainAuthPrimary === 0 &&
      counts.revokedHostD1 === 0 &&
      !warmGone.ok &&
      warmGone.code === "hosted_server_not_found" &&
      counts.goneMainAuthPrimary === 0,
    counts,
  );

  const revoked = await probe(ORDERED_TRUTH, { op: "revoke-session", token: reportToken("hs-ord-active") });
  const afterRevoke = await probe(ORDERED_TRUTH, activity("hs-ord-active", true, nextRunAt));
  check(
    "ordered with SessionTruth: revoking the session immediately refuses activity reports with 404",
    revoked.ok && !afterRevoke.ok && afterRevoke.code === "hosted_server_not_found",
    { revoked, afterRevoke: summary(afterRevoke) },
  );
  return counts;
}

async function poolCuts(probe: Probe) {
  const LIFECYCLE: ProbeOptions = { ...OFF, lifecycle: true };
  const pool = (hostId: string, token = POOL_TOKEN): ProbeRequest => ({ op: "pool", hostId, token });
  const reads = (result: ProbeResult) => result.d1.filter((call) => /^SELECT\b/u.test(call.sql));
  const claimReads = (result: ProbeResult) =>
    result.d1.filter(
      (call) => call.session === "primary" && /operator_host = \? AND desired_state = 'running'/u.test(call.sql),
    );
  const offWait = await probe(OFF, pool("leaseweb:1"));
  const onWait = await probe(LIFECYCLE, pool("leaseweb:1"));
  const onRepeat = await probe(LIFECYCLE, pool("leaseweb:1"));
  const waiting = (result: ProbeResult) => result.ok && fields(result).state === "waiting";
  check(
    "off: a pool poll with no claim reads the machine and the claim on the replica",
    waiting(offWait) &&
      reads(offWait).length === 2 &&
      reads(offWait).every((call) => call.session === "first-unconstrained"),
    summary(offWait),
  );
  check(
    "on: a pool poll with no claim makes one replica read, and the seen_at write stays once each minute",
    waiting(onWait) &&
      waiting(onRepeat) &&
      reads(onWait).length === 1 &&
      onRepeat.d1.length === 1 &&
      reads(onRepeat)[0]?.session === "first-unconstrained",
    { on: summary(onWait), repeat: summary(onRepeat) },
  );
  for (const options of [OFF, LIFECYCLE]) {
    const claim = await probe(options, pool("leaseweb:2"));
    check(
      `${options.lifecycle ? "on" : "off"}: a pool poll with a claim still reads the claim on the primary`,
      claim.ok && claimReads(claim).length === 1,
      summary(claim),
    );
    const refused = await probe(options, pool("leaseweb:1", "wrong-token-0123456789-abcdefghijklmn"));
    check(
      `${options.lifecycle ? "on" : "off"}: a pool poll with a wrong token gets 401 after the primary read`,
      !refused.ok && refused.code === "hosted_pool_token_invalid" && primaryCalls(refused).length === 1,
      summary(refused),
    );
  }
}

async function sameMixReads(probe: Probe) {
  const reads = { off: 0, on: 0 };
  for (const options of [OFF, ON]) {
    const mix: ProbeRequest[] = [
      routeState(`mix-route-${options.cuts}`),
      routeState(`mix-route-${options.cuts}`),
      routeState(`mix-route-${options.cuts}`),
      routeState("hs-sleep"),
      status(OWNER, `mix-status-${options.cuts}`),
      status(OWNER, `mix-status-${options.cuts}`),
      status(OWNER, "hs-sleep"),
      register(OWNER, `mix-host-${options.cuts}`),
      register(OWNER, `mix-host-${options.cuts}`),
    ];
    for (const request of mix) reads[options.cuts] += hostedReads(await probe(options, request)).length;
  }
  check("on: the same request mix reads hosted_servers fewer times than off", reads.on < reads.off, reads);
  return reads;
}

async function listCache(probe: Probe) {
  const offFirst = await probe(LIST_OFF, list(LISTER));
  const offSecond = await probe(LIST_OFF, list(LISTER));
  check(
    "list off: each server list reads hosted_servers",
    listed(offFirst, LISTED) &&
      listed(offSecond, LISTED) &&
      hostedReads(offFirst).length === 1 &&
      hostedReads(offSecond).length === 1,
    { first: summary(offFirst), second: summary(offSecond) },
  );
  const onFirst = await probe(LIST_ON, list(LISTER));
  const onSecond = await probe(LIST_ON, list(LISTER));
  check(
    "list on: a repeated server list makes 0 D1 queries and gives the same servers as off",
    listed(onFirst, LISTED) &&
      listed(onSecond, LISTED) &&
      hostedReads(onFirst).length === 1 &&
      onSecond.d1.length === 0,
    { first: summary(onFirst), second: summary(onSecond) },
  );
  const newer = await probe(LIST_ON, list(LISTER, NEWER_BOOKMARK));
  check(
    `list on: a client bookmark that is newer than the cached read (${REPLICA_BOOKMARK}) reads D1`,
    listed(newer, LISTED) && hostedReads(newer).length === 1,
    summary(newer),
  );
  const older = await probe(LIST_ON, list(LISTER, OLDER_BOOKMARK));
  check(
    "list on: a client bookmark that is older than the cached read uses the cache",
    listed(older, LISTED) && older.d1.length === 0,
    summary(older),
  );
  const other = await probe(LIST_ON, list(OTHER));
  check(
    "list on: a different account does not get the cached list of the first account",
    listed(other, ["hs-other"]) && hostedReads(other).length === 1,
    summary(other),
  );
  const refused = await probe(LIST_ON, {
    op: "delete",
    userId: LISTER,
    serverId: "hs-list-a",
    confirmName: "wrong-name",
  });
  const afterAction = await probe(LIST_ON, list(LISTER));
  check(
    "list on: a server action of the account removes its cached list, and the next list reads D1",
    refused.status === 400 &&
      fields(refused).code === "hosted_server_confirm_mismatch" &&
      listed(afterAction, LISTED) &&
      hostedReads(afterAction).length === 1,
    { action: summary(refused), list: summary(afterAction) },
  );
  const reads = { off: 0, on: 0 };
  for (const [mode, options] of [
    ["off", LIST_OFF],
    ["on", LIST_ON],
  ] as const) {
    if (mode === "on")
      await probe(options, { op: "delete", userId: LISTER, serverId: "hs-list-b", confirmName: "wrong-name" });
    for (let index = 0; index < 5; index += 1) reads[mode] += hostedReads(await probe(options, list(LISTER))).length;
  }
  check(
    "list on: 5 server lists in a row read hosted_servers 1 time, off reads 5 times",
    reads.on === 1 && reads.off === 5,
    reads,
  );
  return reads;
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const worker = await startProbe();
let failure: unknown = null;
let hostedServerReads: unknown = null;
let listReads: unknown = null;
let orderedActivityCounts: unknown = null;
try {
  const probe = caller(worker);
  await routeStateCuts(probe);
  await statusCuts(probe);
  await reservationCuts(probe);
  await activityCuts(probe);
  orderedActivityCounts = await orderedActivityCuts(probe);
  await poolCuts(probe);
  hostedServerReads = await sameMixReads(probe);
  listReads = await listCache(probe);
} catch (error) {
  failure = error;
} finally {
  await worker.stop();
}
if (
  !(await reportChecks(OUT, checks, {
    failure,
    fields: { hostedServerReads, listReads, orderedActivityCounts },
  }))
)
  process.exit(1);
