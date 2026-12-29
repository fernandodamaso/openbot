import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { IngressRoute } from "@openbot/contracts/signal-protocol/ingress-queue";
import type { Unstable_DevWorker } from "wrangler";
import type { RouteTarget } from "../src/server/remote-control-plane";
import { createChecks, reportChecks } from "./e2e-checks.ts";
import type { D1Call } from "./host-state-object-worker";
import { probeCaller, startProbeWorker } from "./probe-stack.ts";
import type { ProbeOptions, ProbeRequest } from "./signal-route-cache-worker";
import { quote, ticketKeys, tokenHash } from "./test-keys.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const APP = join(ROOT, "apps", "auth-api");
const OUT = join(ROOT, ".openbot-build", "signal-route-cache");
const ENTRY = join(APP, "scripts", "signal-route-cache-worker.ts");
const ENTRY_URL = "wss://signal.test/v1/signal";
const HOME_URLS: Record<string, string> = { a: "wss://signal-a.test/v1/signal", b: "wss://signal-b.test/v1/signal" };
const HOMES = Object.entries(HOME_URLS)
  .map(([id, url]) => `${id}=${url}`)
  .join(", ");
const OWNER = "owner";
const STATE_HOSTS = ["h-idle", "h-running", "h-stopped", "h-unpaid", "h-archived", "h-restored", "h-deleted"] as const;
const HOSTS = [
  "h-off",
  "h-on",
  "h-move",
  "h-equal-off",
  "h-equal-on",
  "h-plain",
  "h-home",
  "h-race",
  ...STATE_HOSTS,
] as const;
const SLACK_APP = "A0SLACK";
const TELEGRAM_BOT = "7000000001";
const TELEGRAM_CHAT = "-1009000001";

interface ProbeResult {
  ok: boolean;
  value?: unknown;
  code?: string;
  d1: D1Call[];
}

const { checks, check } = createChecks();
const tokenOf = (hostId: string) => `token-${hostId}`;

const slackRouteSql = (teamId: string, hostId: string) =>
  `INSERT INTO slack_workspace_routes(team_id, host_id, account_id, app_id, bot_user_id, connected_at) VALUES (${quote(teamId)}, ${quote(hostId)}, ${quote(OWNER)}, ${quote(SLACK_APP)}, 'U0BOT', 1);`;
const hostedSql = (hostId: string, desired: string, observed: string) =>
  `INSERT INTO hosted_servers(server_id, owner_user_id, name, size, plan, billing_interval, currency, desired_state, observed_state, idempotency_key, created_at, updated_at) VALUES (${quote(hostId)}, ${quote(OWNER)}, ${quote(hostId)}, 'default', 'standard', 'month', 'eur', ${quote(desired)}, ${quote(observed)}, ${quote(`key-${hostId}`)}, 1, 1);`;
const archiveSql = (hostId: string, restoredAt: number | null) =>
  `INSERT INTO hosted_server_archives(object_key, server_id, region, bucket, version_id, size_bytes, sha256, wrapped_key, plan_ended_at, delete_after, created_at, restored_at) VALUES (${quote(`archive-${hostId}`)}, ${quote(hostId)}, 'eu', 'bucket', 'v1', 1, ${quote("a".repeat(64))}, 'key', 1, 9, 1, ${restoredAt ?? "NULL"});`;

function seedSql(): string {
  const rows = [
    `INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES (${quote(OWNER)}, 'email:owner@example.test', 'owner@example.test', 'Owner', 1, 1);`,
    `INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES ('old-owner', 'email:old@example.test', 'old@example.test', 'Old owner', 1, 1);`,
  ];
  for (const hostId of HOSTS)
    rows.push(
      `INSERT INTO remote_hosts(host_id, owner_user_id, name, machine_token_hash, device_public_key, auth_epoch, created_at, updated_at) VALUES (${quote(hostId)}, ${quote(OWNER)}, ${quote(hostId)}, ${quote(tokenHash(tokenOf(hostId)))}, ${quote(`key-${hostId}`)}, 1, 1, 1);`,
      `INSERT INTO remote_memberships(membership_id, host_id, user_id, role, status, created_at, updated_at) VALUES (${quote(`${hostId}:${OWNER}`)}, ${quote(hostId)}, ${quote(OWNER)}, 'owner', 'active', 1, 1);`,
    );
  rows.push(
    `INSERT INTO slack_workspace_routes(team_id, host_id, account_id, app_id, bot_user_id, connected_at) VALUES ('T0OFF', 'h-off', ${quote(OWNER)}, ${quote(SLACK_APP)}, 'U0BOT', 1);`,
    `INSERT INTO slack_workspace_routes(team_id, host_id, account_id, app_id, bot_user_id, connected_at) VALUES ('T0ON', 'h-on', ${quote(OWNER)}, ${quote(SLACK_APP)}, 'U0BOT', 1);`,
    `INSERT INTO slack_workspace_routes(team_id, host_id, account_id, app_id, bot_user_id, connected_at) VALUES ('T0GONE', 'h-on', ${quote(OWNER)}, ${quote(SLACK_APP)}, 'U0BOT', 1);`,
    `INSERT INTO discord_guild_routes(guild_id, host_id, account_id, connected_at) VALUES ('111', 'h-on', ${quote(OWNER)}, 1);`,
    `INSERT INTO telegram_chat_routes(bot_id, chat_id, host_id, account_id, linked_at) VALUES (${quote(TELEGRAM_BOT)}, ${quote(TELEGRAM_CHAT)}, 'h-on', ${quote(OWNER)}, 1);`,
    `INSERT INTO webhook_routes(route_id, host_id, account_id, connected_at) VALUES ('wh-on', 'h-on', ${quote(OWNER)}, 1);`,
    `INSERT INTO webhook_routes(route_id, host_id, account_id, connected_at, revoked_at) VALUES ('wh-revoked', 'h-on', ${quote(OWNER)}, 1, 2);`,
    `INSERT INTO webhook_routes(route_id, host_id, account_id, connected_at) VALUES ('wh-old-owner', 'h-on', 'old-owner', 1);`,
    slackRouteSql("T0HOME", "h-home"),
    slackRouteSql("T0HOME2", "h-home"),
    slackRouteSql("T0RACE", "h-race"),
    ...STATE_HOSTS.map((hostId) => slackRouteSql(`T-${hostId}`, hostId)),
    hostedSql("h-idle", "idle", "stopped"),
    hostedSql("h-running", "running", "running"),
    hostedSql("h-stopped", "stopped", "stopped"),
    hostedSql("h-unpaid", "running", "awaiting_payment"),
    hostedSql("h-archived", "running", "awaiting_payment"),
    hostedSql("h-restored", "running", "awaiting_payment"),
    hostedSql("h-deleted", "deleted", "deleted"),
    archiveSql("h-archived", null),
    archiveSql("h-restored", 2),
  );
  return rows.join("\n");
}

async function startProbe(): Promise<Unstable_DevWorker> {
  return startProbeWorker({
    work: join(OUT, "probe"),
    name: "signal-route-cache",
    main: ENTRY,
    seeds: { "openbot-auth": seedSql() },
    config: { vars: { ...(await ticketKeys()), REMOTE_SIGNAL_URL: ENTRY_URL, REMOTE_SIGNAL_HOMES: HOMES } },
  });
}

function caller(worker: Unstable_DevWorker) {
  const call = probeCaller<{ options: ProbeOptions; request: ProbeRequest }, ProbeResult>(worker);
  return (options: ProbeOptions, request: ProbeRequest) => call({ options, request });
}

const ON: ProbeOptions = { cache: "on" };
const OFF: ProbeOptions = { cache: "off" };
const routeReads = (result: ProbeResult) =>
  result.d1.filter((call) =>
    /FROM (slack_workspace_routes|discord_guild_routes|telegram_chat_routes|webhook_routes)/u.test(call.sql),
  );
const homeReads = (result: ProbeResult) =>
  result.d1.filter((call) => /SELECT (signal_home, )?ingress_signal_home FROM remote_hosts/u.test(call.sql));
const homeWrites = (result: ProbeResult) =>
  result.d1.filter((call) => call.sql.startsWith("UPDATE remote_hosts SET signal_home = ?"));
const racedReads = (result: ProbeResult) =>
  result.d1.filter((call) => call.sql === "SELECT signal_home FROM remote_hosts WHERE host_id = ? LIMIT 1");
const ingressWrites = (result: ProbeResult) =>
  result.d1.filter((call) => call.sql.startsWith("UPDATE remote_hosts SET ingress_signal_home = ?"));
const homeId = (result: ProbeResult) =>
  result.value && typeof result.value === "object" && "id" in result.value ? result.value.id : undefined;
const targetOf = (result: ProbeResult): Partial<RouteTarget> =>
  result.value && typeof result.value === "object" ? result.value : {};
const hostOf = (result: ProbeResult) => targetOf(result).hostId;
const sqlOf = (calls: D1Call[]) => calls.map((call) => `${call.session}: ${call.sql}`);
const hostCall = (hostId: string) => ({ hostId, token: tokenOf(hostId) });

const ROUTES: Record<string, IngressRoute> = {
  slack: { platform: "slack", appId: SLACK_APP, teamId: "T0ON" },
  "slack uninstall": { platform: "slack", appId: SLACK_APP, teamId: "T0GONE" },
  discord: { platform: "discord", guildId: "111" },
  telegram: { platform: "telegram", botId: TELEGRAM_BOT, chatId: TELEGRAM_CHAT },
  webhook: { platform: "webhook", routeId: "wh-on" },
  unknown: { platform: "slack", appId: SLACK_APP, teamId: "T0NONE" },
};

async function offKeepsOldReads(probe: ReturnType<typeof caller>) {
  const route: IngressRoute = { platform: "slack", appId: SLACK_APP, teamId: "T0OFF" };
  const first = await probe(OFF, { op: "route-target", route });
  const second = await probe(OFF, { op: "route-target", route });
  check(
    "off: each route lookup reads D1",
    hostOf(first) === "h-off" &&
      hostOf(second) === "h-off" &&
      routeReads(first).length > 0 &&
      routeReads(second).length > 0,
    { first: sqlOf(first.d1), second: sqlOf(second.d1) },
  );
  const homeFirst = await probe(OFF, { op: "ingress-home", hostId: "h-off" });
  const homeSecond = await probe(OFF, { op: "ingress-home", hostId: "h-off" });
  check("off: each ingress home lookup reads D1", homeReads(homeFirst).length > 0 && homeReads(homeSecond).length > 0, {
    first: sqlOf(homeFirst.d1),
    second: sqlOf(homeSecond.d1),
  });
}

async function onAnswersRepeatsFromCache(probe: ReturnType<typeof caller>) {
  const expected: Record<string, string | null> = {
    slack: "h-on",
    "slack uninstall": "h-on",
    discord: "h-on",
    telegram: "h-on",
    webhook: "h-on",
    unknown: null,
  };
  for (const [name, route] of Object.entries(ROUTES)) {
    const first = await probe(ON, { op: "route-target", route });
    const second = await probe(ON, { op: "route-target", route });
    check(
      `on: a repeated ${name} route lookup makes 0 D1 queries`,
      hostOf(first) === expected[name] &&
        hostOf(second) === expected[name] &&
        routeReads(first).length > 0 &&
        second.d1.length === 0,
      { first: { value: first.value, d1: sqlOf(first.d1) }, second: { value: second.value, d1: sqlOf(second.d1) } },
    );
  }
  const homeFirst = await probe(ON, { op: "ingress-home", hostId: "h-plain" });
  const homeSecond = await probe(ON, { op: "ingress-home", hostId: "h-plain" });
  check(
    "on: a repeated ingress home lookup makes 0 D1 queries",
    homeReads(homeFirst).length > 0 && homeSecond.d1.length === 0 && homeId(homeSecond) === homeId(homeFirst),
    { first: sqlOf(homeFirst.d1), second: sqlOf(homeSecond.d1) },
  );
}

async function oneReadAnswersTheWholeRoute(probe: ReturnType<typeof caller>) {
  const expected: Record<string, RouteTarget["state"]> = {
    "h-idle": "sleeping",
    "h-running": "starting",
    "h-stopped": null,
    "h-unpaid": null,
    "h-archived": "starting",
    "h-restored": null,
    "h-deleted": "not_hosted",
  };
  for (const [hostId, state] of Object.entries(expected)) {
    const route: IngressRoute = { platform: "slack", appId: SLACK_APP, teamId: `T-${hostId}` };
    const found = await probe(ON, { op: "route-target", route });
    check(
      `on: one read answers the host, its home and the state of ${hostId}`,
      hostOf(found) === hostId &&
        targetOf(found).state === state &&
        targetOf(found).home?.id === null &&
        found.d1.length === 1,
      { value: found.value, d1: sqlOf(found.d1) },
    );
  }
  for (const routeId of ["wh-revoked", "wh-old-owner"]) {
    const found = await probe(OFF, { op: "route-target", route: { platform: "webhook", routeId } });
    check(`off: the webhook route ${routeId} finds no host`, hostOf(found) === null, {
      value: found.value,
      d1: sqlOf(found.d1),
    });
  }
}

async function cachedHomeWins(probe: ReturnType<typeof caller>) {
  const host = hostCall("h-home");
  const routeOf = (teamId: string): IngressRoute => ({ platform: "slack", appId: SLACK_APP, teamId });
  const before = await probe(ON, { op: "route-target", route: routeOf("T0HOME") });
  const filled = await probe(ON, { op: "ingress-home", hostId: "h-home" });
  const placed = await probe(ON, { op: "host-ticket", ...host });
  const home = Object.entries(HOME_URLS).find(([, url]) => url === placed.value)?.[0];
  await probe(ON, { op: "ingress-tickets", ...host, routes: [], home: "place" });
  await probe(ON, { op: "clear-home", hostId: "h-home" });
  const cachedRoute = await probe(ON, { op: "route-target", route: routeOf("T0HOME") });
  const newRoute = await probe(ON, { op: "route-target", route: routeOf("T0HOME2") });
  const after = await probe(ON, { op: "ingress-home", hostId: "h-home" });
  check(
    "on: a route lookup fills the ingress home, and an older database row does not replace a moved home",
    targetOf(before).home?.id === null &&
      filled.d1.length === 0 &&
      home !== undefined &&
      targetOf(cachedRoute).home?.id === home &&
      targetOf(newRoute).home?.id === home &&
      newRoute.d1.length === 1 &&
      homeId(after) === home,
    {
      before: before.value,
      filled: sqlOf(filled.d1),
      home,
      cachedRoute: cachedRoute.value,
      newRoute: { value: newRoute.value, d1: sqlOf(newRoute.d1) },
      after: after.value,
    },
  );
}

async function homeMovedDuringTheReadWins(probe: ReturnType<typeof caller>) {
  const host = hostCall("h-race");
  const placed = await probe(ON, { op: "host-ticket", ...host });
  const home = Object.entries(HOME_URLS).find(([, url]) => url === placed.value)?.[0];
  const route: IngressRoute = { platform: "slack", appId: SLACK_APP, teamId: "T0RACE" };
  const raced = await probe(ON, { op: "route-target-during-move", ...host, route });
  const after = await probe(ON, { op: "ingress-home", hostId: "h-race" });
  check(
    "on: a home that moves during the route read wins over the row that was read before the move",
    home !== undefined && targetOf(raced).home?.id === home && homeId(after) === home && after.d1.length === 0,
    { home, raced: raced.value, after: { value: after.value, d1: sqlOf(after.d1) } },
  );
}

async function unlinkAndLinkPurge(probe: ReturnType<typeof caller>) {
  const unlinks: [string, ProbeRequest][] = [
    ["slack", { op: "slack-unlink", ...hostCall("h-on"), teamId: "T0ON" }],
    ["slack uninstall", { op: "slack-uninstall", appId: SLACK_APP, teamId: "T0GONE", removedAt: Date.now() }],
    ["discord", { op: "discord-unlink", ...hostCall("h-on"), guildId: "111" }],
    ["webhook", { op: "webhook-unlink", ...hostCall("h-on"), routeId: "wh-on" }],
  ];
  for (const [name, request] of unlinks) {
    const route = ROUTES[name];
    if (!route) throw new Error(`No route ${name}.`);
    const cached = await probe(ON, { op: "route-target", route });
    const unlinked = await probe(ON, request);
    const after = await probe(ON, { op: "route-target", route });
    const again = await probe(ON, { op: "route-target", route });
    check(
      `on: a ${name} unlink purges the route entry`,
      hostOf(cached) === "h-on" &&
        cached.d1.length === 0 &&
        unlinked.ok &&
        hostOf(after) === null &&
        routeReads(after).length > 0 &&
        hostOf(again) === null &&
        again.d1.length === 0,
      {
        cached: { value: cached.value, d1: sqlOf(cached.d1) },
        unlinked: { ok: unlinked.ok, code: unlinked.code },
        after: { value: after.value, d1: sqlOf(after.d1) },
        again: { value: again.value, d1: sqlOf(again.d1) },
      },
    );
  }
  const route: IngressRoute = { platform: "webhook", routeId: "wh-new" };
  const before = await probe(ON, { op: "route-target", route });
  const cachedBefore = await probe(ON, { op: "route-target", route });
  const linked = await probe(ON, { op: "webhook-register", ...hostCall("h-on"), routeId: "wh-new" });
  const after = await probe(ON, { op: "route-target", route });
  check(
    "on: a webhook link purges the cached empty answer",
    hostOf(before) === null &&
      cachedBefore.d1.length === 0 &&
      linked.ok &&
      hostOf(after) === "h-on" &&
      routeReads(after).length > 0,
    {
      before: before.value,
      cachedBefore: sqlOf(cachedBefore.d1),
      linked: { ok: linked.ok, code: linked.code },
      after: { value: after.value, d1: sqlOf(after.d1) },
    },
  );
}

async function homeMoveReplacesEntries(probe: ReturnType<typeof caller>) {
  const host = hostCall("h-move");
  const entry = await probe(ON, { op: "ingress-home", hostId: "h-move" });
  const placed = await probe(ON, { op: "host-ticket", ...host });
  const firstHome = Object.entries(HOME_URLS).find(([, url]) => url === placed.value)?.[0];
  const firstIngress = await probe(ON, { op: "ingress-tickets", ...host, routes: [], home: "place" });
  const afterFirst = await probe(ON, { op: "ingress-home", hostId: "h-move" });
  check(
    "on: an ingress home move replaces the cached ingress home",
    homeId(entry) === null &&
      firstHome !== undefined &&
      ingressWrites(firstIngress).length === 1 &&
      homeReads(firstIngress).length === 0 &&
      homeId(afterFirst) === firstHome &&
      afterFirst.d1.length === 0,
    {
      entry: entry.value,
      placed: placed.value,
      firstIngress: sqlOf(firstIngress.d1),
      afterFirst: { value: afterFirst.value, d1: sqlOf(afterFirst.d1) },
    },
  );
  const failedUrl = firstHome ? HOME_URLS[firstHome] : null;
  const moved = await probe(ON, { op: "host-ticket", ...host, failedSignalUrl: failedUrl ?? null });
  const secondHome = Object.entries(HOME_URLS).find(([, url]) => url === moved.value)?.[0];
  const secondIngress = await probe(ON, { op: "ingress-tickets", ...host, routes: [], home: "place" });
  const afterSecond = await probe(ON, { op: "ingress-home", hostId: "h-move" });
  const stored = await probe(ON, { op: "read-host", hostId: "h-move" });
  check(
    "on: a Signal home move replaces the cached Signal home, and the next ingress ticket follows it without a D1 read",
    secondHome !== undefined &&
      secondHome !== firstHome &&
      homeWrites(moved).length === 1 &&
      homeReads(secondIngress).length === 0 &&
      ingressWrites(secondIngress).length === 1 &&
      homeId(afterSecond) === secondHome &&
      afterSecond.d1.length === 0 &&
      JSON.stringify(stored.value) === JSON.stringify({ signal_home: secondHome, ingress_signal_home: secondHome }),
    {
      moved: { value: moved.value, d1: sqlOf(moved.d1) },
      secondIngress: sqlOf(secondIngress.d1),
      afterSecond: { value: afterSecond.value, d1: sqlOf(afterSecond.d1) },
      stored: stored.value,
    },
  );
  const kept = await probe(ON, { op: "ingress-tickets", ...host, routes: [], home: "place" });
  check(
    "on: an equal ingress home makes no home read and no UPDATE",
    kept.ok && homeReads(kept).length === 0 && ingressWrites(kept).length === 0,
    { kept: sqlOf(kept.d1) },
  );
}

async function staleHostRowKeepsUpdate(probe: ReturnType<typeof caller>) {
  for (const [options, hostId] of [
    [OFF, "h-equal-off"],
    [ON, "h-equal-on"],
  ] as const) {
    const host = hostCall(hostId);
    const placed = await probe(options, { op: "host-ticket", ...host });
    const stale = await probe({ ...options, staleSignalHome: null }, { op: "host-ticket", ...host });
    check(
      `${options.cache}: a host row with an old Signal home still makes its UPDATE and reads D1`,
      homeWrites(placed).length === 1 &&
        stale.value === placed.value &&
        homeWrites(stale).length === 1 &&
        racedReads(stale).length === 1,
      { placed: { value: placed.value, d1: sqlOf(placed.d1) }, stale: { value: stale.value, d1: sqlOf(stale.d1) } },
    );
  }
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const worker = await startProbe();
let failure: unknown = null;
try {
  const probe = caller(worker);
  await offKeepsOldReads(probe);
  await onAnswersRepeatsFromCache(probe);
  await oneReadAnswersTheWholeRoute(probe);
  await cachedHomeWins(probe);
  await homeMovedDuringTheReadWins(probe);
  await unlinkAndLinkPurge(probe);
  await homeMoveReplacesEntries(probe);
  await staleHostRowKeepsUpdate(probe);
} catch (error) {
  failure = error;
} finally {
  await worker.stop();
}
if (!(await reportChecks(OUT, checks, { failure }))) process.exit(1);
