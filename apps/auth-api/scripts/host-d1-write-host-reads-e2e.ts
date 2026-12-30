import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  ACCOUNT_BOOKMARK_HEADER,
  ACCOUNT_HOST_BOOKMARK_HEADER,
  isAccountBookmark,
} from "@openbot/contracts/account-bookmark";
import type { IngressRoute } from "@openbot/contracts/signal-protocol/ingress-queue";
import { Effect, Schema } from "effect";
import type { AccountLive } from "../src/server/account-live-object";
import { withD1RequestSession } from "../src/server/d1-request-session";
import { HOST_D1_TABLES } from "../src/server/host-d1-tables";
import { announceHostPresence } from "../src/server/host-live";
import { HOST_STATE_RECHECK_MS, type HostStateStore } from "../src/server/host-state";
import type { HostStateFill, HostStateSnapshot } from "../src/server/host-state-object";
import type { HostTruthStore } from "../src/server/host-truth";
import type { HostTruthSourceStore } from "../src/server/host-truth-source";
import type { HostReadStart, MembershipTruth } from "../src/server/membership-truth";
import { primaryD1, sampledD1, setReplicaRoute } from "../src/server/observed-d1";
import { RemoteControlPlane, type RemoteResumeClaims } from "../src/server/remote-control-plane";
import { createChecks, reportChecks } from "./e2e-checks";
import { type Attempt, attempt, emptyHostTables, hostKeyHandover, insertUser, testUser } from "./host-d1-fixtures";
import { hostKey } from "./host-keys";
import { copyHostRows, migrated } from "./migrated-databases";
import { runOperation } from "./run-operation";
import { sqliteD1 } from "./sqlite-d1";
import { ticketKeys } from "./test-keys";

const ROOT = resolve(import.meta.dirname, "../../..");
const OUT = join(ROOT, ".openbot-build", "host-d1-write-host-reads");
const BASELINE = join(ROOT, "apps", "auth-api", "scripts", "host-d1-write-host-reads.unset.json");
const WRITE_BASELINE = process.argv.includes("--write-baseline");
const NOW = 1_800_000_000_000;
const HOST = "host-1";
const HOST_NAME = "Studio";
const BOT_ID = "7000000003";
const SLACK_TEAM = "T-write-reads";
const SLACK_APP = "A-write-reads";
const DISCORD_GUILD = "guild-write-reads";
const TELEGRAM_CHAT = "chat-write-reads";
const WEBHOOK_ROUTE = "route-write-reads";
const TRANSFER_ID = "transfer-write-reads";
const ROUTE_LINKED_AT = NOW + 500;
const INVITE_EMAIL = "guest@example.test";
const OWNER_HOSTS_READ = "SELECT host_id FROM remote_hosts WHERE owner_user_id = ?";
const REPLICA_SESSION = "first-unconstrained";
const END_SESSION = "session-write-reads-end";
const TICKET_SESSION = "session-write-reads-ticket";
const SESSION_HOST_READ = "SELECT host_id FROM remote_sessions WHERE session_id = ? LIMIT 1";
const SESSION_CANDIDATES_READ = "SELECT host_id, 1 AS copied FROM remote_sessions";
const CREDENTIALS_READ = "FROM remote_hosts WHERE host_id IN (SELECT value FROM json_each(?))";
const HOMED_ELSEWHERE_READ = "SELECT host_id, signal_home FROM remote_hosts";
const INGRESS_HOME_ROW_READ = "SELECT signal_home, ingress_signal_home FROM remote_hosts WHERE host_id = ? LIMIT 1";
const INGRESS_HOME_READ = "SELECT ingress_signal_home FROM remote_hosts WHERE host_id = ? LIMIT 1";
const WEBHOOK_LINKED_READ = "SELECT route.route_id, route.connected_at FROM webhook_routes route";
const ACTIVE_MEMBERS_READ = "SELECT user_id FROM remote_memberships WHERE host_id = ? AND status = 'active' LIMIT ?";
const SIGNAL_BINDINGS = {
  REMOTE_SIGNAL_URL: "wss://signal.test/v1/signal",
  REMOTE_SIGNAL_HOMES: "a=wss://signal-a.test/v1/signal, b=wss://signal-b.test/v1/signal",
};
const HOST_TABLES = new Set(HOST_D1_TABLES.map((table) => table.name));
const READ_PATTERN = /^\s*(?:SELECT|WITH)\b/iu;
const ALL_ROUTES = new Set(["slack", "discord", "telegram", "webhook"] as const);
const MAIN_BOOKMARK_RANGE = "0000000a";
const HOST_BOOKMARK_RANGE = "0000000b";
const COPY_SESSION = "session-write-reads-copy";

const OWNER = testUser("owner");

const { checks, check } = createChecks();

const decodeStatements = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const ticketBindings = await ticketKeys();
const TICKET_BINDINGS = {
  ...ticketBindings,
  SLACK_ROUTE_PRIVATE_JWK: ticketBindings.REMOTE_TICKET_PRIVATE_JWK,
  SLACK_ROUTE_KEY_ID: "ticket-1",
  DISCORD_ROUTE_PRIVATE_JWK: ticketBindings.REMOTE_TICKET_PRIVATE_JWK,
  DISCORD_ROUTE_KEY_ID: "ticket-1",
};

interface SessionBookmarks {
  readonly range: string;
  readonly opened: string[];
  readonly prepared: { readonly start: string; readonly query: string }[];
  given: number;
}

function sessionBookmarks(range: string): SessionBookmarks {
  return { range, opened: [], prepared: [], given: 0 };
}

function nextBookmark(bookmarks: SessionBookmarks): string {
  bookmarks.given += 1;
  return `${bookmarks.range}-${String(bookmarks.given).padStart(8, "0")}`;
}

function recorded(
  database: DatabaseSync,
  statements: string[],
  replicaStatements: string[],
  bookmarks: SessionBookmarks | null = null,
): D1Database {
  const d1 = sqliteD1(database, async (query) => {
    statements.push(query);
  });
  return {
    prepare: (query) => d1.prepare(query),
    batch: (statements) => d1.batch(statements),
    exec: (query) => d1.exec(query),
    dump: () => d1.dump(),
    withSession: (constraint) => {
      const session = d1.withSession(constraint);
      if (bookmarks) {
        const start = constraint ?? "first-unconstrained";
        bookmarks.opened.push(start);
        return {
          prepare: (query) => {
            bookmarks.prepared.push({ start, query });
            return session.prepare(query);
          },
          batch: (statements) => session.batch(statements),
          getBookmark: () => nextBookmark(bookmarks),
        };
      }
      if (constraint !== REPLICA_SESSION) return session;
      return {
        prepare: (query) => {
          replicaStatements.push(query);
          return session.prepare(query);
        },
        batch: (statements) => session.batch(statements),
        getBookmark: () => session.getBookmark(),
      };
    },
  };
}

const copiedHostState: HostStateStore = {
  mode: "read",
  read: () => Effect.succeed(null),
  fill: () => Effect.void,
  invalidate: () => Effect.succeed(false),
};

function recordedHostState(invalidated: string[]): HostStateStore {
  return {
    mode: "write",
    read: () => Effect.succeed(null),
    fill: () => Effect.void,
    invalidate: (hostId) =>
      Effect.sync(() => {
        invalidated.push(hostId);
        return true;
      }),
  };
}

interface PlaneOptions {
  readonly write?: boolean;
  readonly forcedPrimary?: boolean;
  readonly cuts?: string;
  readonly copiedHosts?: boolean;
  readonly hostState?: HostStateStore;
  readonly hostTruth?: HostTruthStore;
  readonly truthSource?: HostTruthSourceStore;
  readonly membershipTruth?: MembershipTruth;
}

interface World {
  readonly main: DatabaseSync;
  readonly host: DatabaseSync;
  readonly mainD1: D1Database;
  readonly hostD1: D1Database;
  readonly hostTruth: D1Database;
  readonly mainSql: string[];
  readonly hostSql: string[];
  readonly hostReplicaSql: string[];
  readonly clock: { now: number };
  readonly mainBookmarks: SessionBookmarks | null;
  readonly hostBookmarks: SessionBookmarks | null;
  plane(options?: PlaneOptions): RemoteControlPlane;
}

function world(bookmarked = false): World {
  const main = migrated("migrations");
  const host = migrated("migrations-hosts");
  insertUser(main, OWNER);
  const mainSql: string[] = [];
  const hostSql: string[] = [];
  const mainReplicaSql: string[] = [];
  const hostReplicaSql: string[] = [];
  const mainBookmarks = bookmarked ? sessionBookmarks(MAIN_BOOKMARK_RANGE) : null;
  const hostBookmarks = bookmarked ? sessionBookmarks(HOST_BOOKMARK_RANGE) : null;
  const mainD1 = recorded(main, mainSql, mainReplicaSql, mainBookmarks);
  const hostD1 = recorded(host, hostSql, hostReplicaSql, hostBookmarks);
  const hostTruth = sampledD1(hostD1, () => undefined);
  const apps = sqliteD1(new DatabaseSync(":memory:"));
  const clock = { now: NOW };
  return {
    main,
    host,
    mainD1,
    hostD1,
    hostTruth,
    mainSql,
    hostSql,
    hostReplicaSql,
    clock,
    mainBookmarks,
    hostBookmarks,
    plane: (options = {}) =>
      new RemoteControlPlane(
        {
          DB: mainD1,
          REMOTE_AUTH_WEBHOOK_URL: "https://signal.test/internal/auth-events",
          REMOTE_AUTH_WEBHOOK_SECRET: "webhook-secret",
          ...TICKET_BINDINGS,
          ...SIGNAL_BINDINGS,
          TELEGRAM_BOT_ID: BOT_ID,
          TELEGRAM_BOT_USERNAME: "openbot_write_reads_e2e_bot",
          APPS_DB: apps,
          APPS_D1_MODE: "shadow",
          ...(options.cuts ? { TRUTH_ADD_BACK_CUTS: options.cuts } : {}),
        },
        {
          now: () => clock.now,
          fetch: async () => new Response(null, { status: 204 }),
          ...(options.write ? { hostTruthDatabase: options.forcedPrimary ? primaryD1(hostTruth) : hostTruth } : {}),
          ...(options.copiedHosts ? { hostState: copiedHostState } : {}),
          ...(options.hostState ? { hostState: options.hostState } : {}),
          ...(options.hostTruth ? { hostTruth: options.hostTruth } : {}),
          ...(options.truthSource ? { truthSource: options.truthSource } : {}),
          ...(options.membershipTruth ? { membershipTruth: options.membershipTruth } : {}),
        },
      ),
  };
}

function namesHostTable(statement: string): boolean {
  return (statement.match(/\w+/gu) ?? []).some((word) => HOST_TABLES.has(word));
}

function hostTableReads(statements: readonly string[]): string[] {
  return statements
    .flatMap((statement) => statement.split(";\n"))
    .filter((statement) => READ_PATTERN.test(statement) && namesHostTable(statement));
}

interface Traced<A> {
  readonly result: Attempt<A>;
  readonly mainHostReads: string[];
  readonly hostReads: number;
}

async function traced<A, E>(
  target: World,
  operation: () => Effect.Effect<A, E>,
  reads: "request-replica" | "plain" = "plain",
): Promise<Traced<A>> {
  const mainStart = target.mainSql.length;
  const hostStart = target.hostSql.length;
  let result: Attempt<A> = { ok: false, code: "not_run" };
  if (reads === "request-replica") {
    await withD1RequestSession(
      new Request("https://account.test/v1/remote", { method: "GET" }),
      target.mainD1,
      async () => {
        result = await attempt(operation());
        return new Response("{}");
      },
      target.hostD1,
    );
  } else result = await attempt(operation());
  return {
    result,
    mainHostReads: hostTableReads(target.mainSql.slice(mainStart)),
    hostReads: hostTableReads(target.hostSql.slice(hostStart)).length,
  };
}

function hostRead(trace: Traced<unknown>): boolean {
  return trace.result.ok && trace.mainHostReads.length === 0 && trace.hostReads > 0;
}

function evidence(trace: Traced<unknown>) {
  return {
    error: trace.result.ok ? null : trace.result.code,
    mainHostReads: trace.mainHostReads,
    hostReads: trace.hostReads,
  };
}

function seedHostRows(database: DatabaseSync) {
  database
    .prepare(
      "INSERT INTO slack_workspace_routes(team_id, host_id, account_id, app_id, bot_user_id, connected_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(SLACK_TEAM, HOST, OWNER.id, SLACK_APP, "U-write-reads", ROUTE_LINKED_AT);
  database
    .prepare("INSERT INTO discord_guild_routes(guild_id, host_id, account_id, connected_at) VALUES (?, ?, ?, ?)")
    .run(DISCORD_GUILD, HOST, OWNER.id, ROUTE_LINKED_AT);
  database
    .prepare("INSERT INTO telegram_chat_routes(bot_id, chat_id, host_id, account_id, linked_at) VALUES (?, ?, ?, ?, ?)")
    .run(BOT_ID, TELEGRAM_CHAT, HOST, OWNER.id, ROUTE_LINKED_AT);
  database
    .prepare("INSERT INTO webhook_routes(route_id, host_id, account_id, connected_at) VALUES (?, ?, ?, ?)")
    .run(WEBHOOK_ROUTE, HOST, OWNER.id, ROUTE_LINKED_AT);
  database
    .prepare(
      `INSERT INTO remote_owner_transfers(
         transfer_id, host_id, from_user_id, to_email, to_user_id, status, created_at, expires_at, updated_at
       ) VALUES (?, ?, ?, ?, NULL, 'pending', ?, ?, ?)`,
    )
    .run(TRANSFER_ID, HOST, OWNER.id, "next-owner@example.test", NOW, NOW + 86_400_000, NOW);
}

interface Prepared {
  readonly target: World;
  readonly machineToken: string;
  readonly inviteToken: string;
}

async function prepare(plane: RemoteControlPlane, target: World, database: DatabaseSync, machineToken: string) {
  seedHostRows(database);
  const first = await hostKey();
  const next = await hostKey();
  database.prepare("UPDATE remote_hosts SET device_public_key = ? WHERE host_id = ?").run(first.pem, HOST);
  const step = await hostKeyHandover(HOST, first, next, target.clock.now);
  await runOperation(plane.handOverHostKey(OWNER, { hostId: HOST, machineToken, handover: step }));
  const invite = await runOperation(plane.createInvite(OWNER, { hostId: HOST, role: "member", email: INVITE_EMAIL }));
  return invite.token;
}

async function hostOnly(bookmarked = false): Promise<Prepared> {
  const target = world(bookmarked);
  const result = await runOperation(
    target.plane().registerHost(OWNER, { hostId: HOST, name: HOST_NAME, ownerMembershipId: "membership-owner" }),
  );
  const machineToken = result.machineToken ?? "";
  copyHostRows(target.main, target.host);
  emptyHostTables(target.main);
  target.clock.now += 1_000;
  const inviteToken = await prepare(target.plane({ write: true }), target, target.host, machineToken);
  const mainRows = HOST_D1_TABLES.reduce(
    (total, { name }) => total + Number(target.main.prepare(`SELECT COUNT(*) AS count FROM ${name}`).get()?.count),
    0,
  );
  if (mainRows !== 0) throw new Error(`The main D1 has ${mainRows} host rows after the setup.`);
  return { target, machineToken, inviteToken };
}

function ticketNames(ticket: string, value: string): boolean {
  const payload = ticket.split(".")[1] ?? "";
  return Buffer.from(payload, "base64url").toString("utf8").includes(value);
}

async function previewInviteReadsHost({ target, inviteToken }: Prepared) {
  const write = target.plane({ write: true });
  const preview = await traced(target, () => write.previewInvite(inviteToken), "request-replica");
  check(
    "previewInvite: the invite, the server name and the key handovers come from HOST_DB",
    hostRead(preview) &&
      preview.result.ok &&
      preview.result.value.hostName === HOST_NAME &&
      preview.result.value.keyHandovers.length === 1,
    {
      ...evidence(preview),
      hostName: preview.result.ok ? preview.result.value.hostName : null,
      keyHandovers: preview.result.ok ? preview.result.value.keyHandovers.length : null,
    },
  );
}

async function listInvitesReadsHost({ target }: Prepared) {
  const listed = await traced(
    target,
    () => target.plane({ write: true }).listInvites(OWNER.id, HOST),
    "request-replica",
  );
  check(
    "listInvites: the invites come from HOST_DB",
    hostRead(listed) && listed.result.ok && listed.result.value.length === 1,
    { ...evidence(listed), invites: listed.result.ok ? listed.result.value.length : null },
  );
}

async function pendingOwnerTransferReadsHost({ target }: Prepared) {
  const pending = await traced(
    target,
    () => target.plane({ write: true }).pendingOwnerTransfer(OWNER, HOST),
    "request-replica",
  );
  check(
    "pendingOwnerTransfer: the pending transfer comes from HOST_DB",
    hostRead(pending) && pending.result.ok && pending.result.value?.transferId === TRANSFER_ID,
    { ...evidence(pending), transferId: pending.result.ok ? (pending.result.value?.transferId ?? null) : null },
  );
}

async function memberListReadsHost({ target }: Prepared) {
  const members = await traced(
    target,
    () => target.plane({ write: true }).listMembers(OWNER.id, HOST),
    "request-replica",
  );
  check(
    "listMembers: the memberships come from HOST_DB",
    hostRead(members) && members.result.ok && members.result.value[0]?.email === OWNER.email,
    { ...evidence(members), members: members.result.ok ? members.result.value.length : null },
  );
}

async function serverListReadsHost({ target }: Prepared) {
  const listed = await traced(target, () => target.plane({ write: true }).listHosts(OWNER.id), "request-replica");
  check(
    "listHosts: the server list comes from HOST_DB",
    hostRead(listed) && listed.result.ok && listed.result.value[0]?.name === HOST_NAME,
    { ...evidence(listed), hosts: listed.result.ok ? listed.result.value.length : null },
  );
  const copied = await traced(
    target,
    () => target.plane({ write: true, copiedHosts: true }).listHosts(OWNER.id),
    "request-replica",
  );
  check(
    "listHosts with the host state in read mode: the copied server list comes from HOST_DB",
    hostRead(copied) && copied.result.ok && copied.result.value[0]?.name === HOST_NAME,
    { ...evidence(copied), hosts: copied.result.ok ? copied.result.value.length : null },
  );
}

async function routeTargetReadsHost({ target }: Prepared) {
  const routes: IngressRoute[] = [
    { platform: "slack", appId: SLACK_APP, teamId: SLACK_TEAM },
    { platform: "discord", guildId: DISCORD_GUILD },
    { platform: "telegram", botId: BOT_ID, chatId: TELEGRAM_CHAT },
    { platform: "webhook", routeId: WEBHOOK_ROUTE },
  ];
  for (const route of routes) {
    const found = await traced(target, () => target.plane({ write: true }).routeTarget(route));
    check(
      `routeTarget (${route.platform}): the route is found on HOST_DB`,
      hostRead(found) && found.result.ok && found.result.value.hostId === HOST,
      { ...evidence(found), target: found.result.ok ? found.result.value : null },
    );
  }
  const staleReplica = migrated("migrations-hosts");
  const staleSql: string[] = [];
  setReplicaRoute(
    target.hostTruth,
    sqliteD1(staleReplica, async (query) => {
      staleSql.push(query);
    }),
  );
  const fallback = await traced(target, () =>
    target.plane({ write: true }).routeTarget({ platform: "webhook", routeId: WEBHOOK_ROUTE }),
  );
  check(
    "routeTarget: a route that the HOST_DB replica does not show yet is found on the HOST_DB primary",
    hostRead(fallback) && fallback.result.ok && fallback.result.value.hostId === HOST && staleSql.length === 1,
    { ...evidence(fallback), target: fallback.result.ok ? fallback.result.value : null, replicaReads: staleSql.length },
  );
  seedSignalHomes(target.host);
  const partialReplica = migrated("migrations-hosts");
  partialReplica
    .prepare(
      "INSERT INTO slack_workspace_routes(team_id, host_id, account_id, app_id, bot_user_id, connected_at) VALUES (?, ?, ?, ?, 'U-bot', 1)",
    )
    .run(SLACK_TEAM, HOST, OWNER.id, SLACK_APP);
  setReplicaRoute(target.hostTruth, sqliteD1(partialReplica));
  const partial = await traced(target, () =>
    target.plane({ write: true }).routeTarget({ platform: "slack", appId: SLACK_APP, teamId: SLACK_TEAM }),
  );
  check(
    "routeTarget: a host row that the HOST_DB replica does not show yet gives the home of the HOST_DB primary",
    hostRead(partial) &&
      partial.result.ok &&
      partial.result.value.hostId === HOST &&
      partial.result.value.home?.id === "b",
    { ...evidence(partial), target: partial.result.ok ? partial.result.value : null },
  );
}

async function discordRouteReadsHost({ target, machineToken }: Prepared) {
  const write = target.plane({ write: true });
  const issued = await traced(target, () => write.issueDiscordRoute(HOST, machineToken));
  check(
    "issueDiscordRoute: the guilds of the ticket come from HOST_DB",
    hostRead(issued) && issued.result.ok && ticketNames(issued.result.value.ticket, DISCORD_GUILD),
    evidence(issued),
  );
  const validated = await traced(target, () =>
    write.validateDiscordRoute({ hostId: HOST, guilds: [{ id: DISCORD_GUILD, linkedAt: ROUTE_LINKED_AT }] }),
  );
  check(
    "validateDiscordRoute: the linked guilds come from HOST_DB",
    hostRead(validated) && validated.result.ok && validated.result.value.join() === DISCORD_GUILD,
    { ...evidence(validated), guilds: validated.result.ok ? validated.result.value : null },
  );
}

async function telegramRouteReadsHost({ target, machineToken }: Prepared) {
  const issued = await traced(target, () => target.plane({ write: true }).issueTelegramRoute(HOST, machineToken));
  check(
    "issueTelegramRoute: the chats of the ticket come from HOST_DB",
    hostRead(issued) && issued.result.ok && issued.result.value.chats.join() === TELEGRAM_CHAT,
    { ...evidence(issued), chats: issued.result.ok ? issued.result.value.chats : null },
  );
}

async function emailableInviteReadsHost({ target, inviteToken }: Prepared) {
  const emailable = await traced(target, () =>
    target
      .plane({ write: true })
      .emailableInvite(OWNER.id, { hostId: HOST, token: inviteToken, email: INVITE_EMAIL, role: "member" }),
  );
  check(
    "emailableInvite: the invite and the server name come from HOST_DB",
    hostRead(emailable) && emailable.result.ok && emailable.result.value.hostName === HOST_NAME,
    { ...evidence(emailable), hostName: emailable.result.ok ? emailable.result.value.hostName : null },
  );
}

function hostResumeClaims(database: DatabaseSync): RemoteResumeClaims {
  const row = database.prepare("SELECT auth_epoch FROM remote_hosts WHERE host_id = ?").get(HOST);
  return {
    sessionId: `host-${HOST}`,
    hostId: HOST,
    userId: OWNER.id,
    membershipId: `${HOST}:host`,
    role: "host",
    authEpoch: Number(row?.auth_epoch),
    sessionExpiresAt: Math.floor(NOW / 1_000) + 86_400,
  };
}

async function resumeClaimsReadHost({ target }: Prepared) {
  const claims = hostResumeClaims(target.host);
  const validated = await traced(target, () => target.plane({ write: true }).validateResumeClaimsBatch([claims]));
  check(
    "validateResumeClaimsBatch: the host claims are checked against the remote_hosts row on HOST_DB",
    hostRead(validated) && validated.result.ok && validated.result.value.join() === "true",
    { ...evidence(validated), valid: validated.result.ok ? validated.result.value : null },
  );
}

async function watchTicketReadsHost({ target }: Prepared) {
  const issued = await traced(target, () =>
    target.plane({ write: true }).issueWatchTicket({
      watchSessionId: "watch-write-reads",
      userId: OWNER.id,
      hostId: HOST,
      clientPublicKey: "watch-key",
      sessionExpiresAt: NOW + 86_400_000,
    }),
  );
  check(
    "issueWatchTicket: the membership comes from HOST_DB",
    hostRead(issued) && issued.result.ok && ticketNames(issued.result.value.ticket, "membership-owner"),
    evidence(issued),
  );
}

async function slackRouteReadsHost({ target, machineToken }: Prepared) {
  const write = target.plane({ write: true });
  const issued = await traced(target, () => write.issueSlackRoute(HOST, machineToken));
  check(
    "issueSlackRoute: the teams of the ticket come from HOST_DB",
    hostRead(issued) && issued.result.ok && issued.result.value.teams.join() === SLACK_TEAM,
    { ...evidence(issued), teams: issued.result.ok ? issued.result.value.teams : null },
  );
  const validated = await traced(target, () =>
    write.validateSlackRoute({
      hostId: HOST,
      teams: [{ id: SLACK_TEAM, appId: SLACK_APP, linkedAt: ROUTE_LINKED_AT }],
    }),
  );
  check(
    "validateSlackRoute: the linked teams come from HOST_DB",
    hostRead(validated) && validated.result.ok && validated.result.value.join() === SLACK_TEAM,
    { ...evidence(validated), teams: validated.result.ok ? validated.result.value : null },
  );
}

async function webhookRouteReadsHost({ target, machineToken }: Prepared) {
  const write = target.plane({ write: true });
  const issued = await traced(target, () => write.issueWebhookRoute(HOST, machineToken));
  check(
    "issueWebhookRoute: the routes of the ticket come from HOST_DB",
    hostRead(issued) && issued.result.ok && issued.result.value.routes.join() === WEBHOOK_ROUTE,
    { ...evidence(issued), routes: issued.result.ok ? issued.result.value.routes : null },
  );
  const { trace: validated, reads } = await countedReads(target, WEBHOOK_LINKED_READ, () =>
    traced(target, () =>
      write.validateWebhookRoute({ hostId: HOST, routes: [{ id: WEBHOOK_ROUTE, linkedAt: ROUTE_LINKED_AT }] }),
    ),
  );
  check(
    "validateWebhookRoute: the linked routes come from a HOST_DB replica",
    hostRead(validated) &&
      validated.result.ok &&
      validated.result.value.join() === WEBHOOK_ROUTE &&
      reads.main === 0 &&
      reads.hostReplica === 1 &&
      reads.host === 1,
    { ...evidence(validated), reads, routes: validated.result.ok ? validated.result.value : null },
  );
  const { trace: moved, reads: movedReads } = await countedReads(target, WEBHOOK_LINKED_READ, () =>
    traced(target, () =>
      write.validateWebhookRoute({ hostId: HOST, routes: [{ id: WEBHOOK_ROUTE, linkedAt: ROUTE_LINKED_AT + 1 }] }),
    ),
  );
  check(
    "validateWebhookRoute: a route the replica does not match is checked again on the HOST_DB primary and stays out",
    moved.result.ok && moved.result.value.length === 0 && movedReads.hostReplica === 1 && movedReads.host === 2,
    { ...evidence(moved), reads: movedReads, routes: moved.result.ok ? moved.result.value : null },
  );
  const staleSql = staleHostReplica(target);
  const fresh = await traced(target, () =>
    write.validateWebhookRoute({ hostId: HOST, routes: [{ id: WEBHOOK_ROUTE, linkedAt: ROUTE_LINKED_AT }] }),
  );
  check(
    "validateWebhookRoute: a route that the HOST_DB replica does not show yet is found on the HOST_DB primary",
    hostRead(fresh) &&
      fresh.result.ok &&
      fresh.result.value.join() === WEBHOOK_ROUTE &&
      countOf(staleSql, WEBHOOK_LINKED_READ) === 1,
    { ...evidence(fresh), routes: fresh.result.ok ? fresh.result.value : null, replicaReads: staleSql.length },
  );
}

function isAccountLiveNamespace(value: unknown): value is DurableObjectNamespace<AccountLive> {
  return typeof value === "object" && value !== null && "idFromName" in value && "get" in value;
}

async function presenceMembersReadHostReplica({ target }: Prepared) {
  const told: string[] = [];
  const accountLive = {
    idFromName: (name: string) => name,
    get: (userId: string) => ({
      presence: async () => {
        told.push(userId);
        return 1;
      },
    }),
  };
  if (!isAccountLiveNamespace(accountLive)) throw new Error("the ACCOUNT_LIVE fake has no idFromName or get");
  const bindings = { DB: target.mainD1, HOST_DB: target.hostD1, HOST_D1_MODE: "write", ACCOUNT_LIVE: accountLive };
  const { trace, reads } = await countedReads(target, ACTIVE_MEMBERS_READ, () =>
    traced(target, () => announceHostPresence(bindings, HOST, true, NOW)),
  );
  check(
    "announceHostPresence: the members come from a HOST_DB replica",
    trace.result.ok &&
      trace.result.value === 1 &&
      told.join() === OWNER.id &&
      reads.main === 0 &&
      reads.hostReplica === 1 &&
      reads.host === 1,
    { ...evidence(trace), reads, told },
  );
}

async function telegramValidationReadsHost({ target }: Prepared) {
  const validated = await traced(target, () =>
    target.plane({ write: true }).validateTelegramRoute({
      hostId: HOST,
      chats: [{ id: TELEGRAM_CHAT, botId: BOT_ID, linkedAt: ROUTE_LINKED_AT }],
    }),
  );
  check(
    "validateTelegramRoute: the linked chats come from HOST_DB",
    hostRead(validated) &&
      validated.result.ok &&
      validated.result.value.map((chat) => chat.id).join() === TELEGRAM_CHAT,
    { ...evidence(validated), chats: validated.result.ok ? validated.result.value.length : null },
  );
}

async function licenseChangeReadsNoOwnerHosts({ target }: Prepared) {
  const invalidated: string[] = [];
  const mainStart = target.mainSql.length;
  const hostStart = target.hostSql.length;
  const replicaStart = target.hostReplicaSql.length;
  const changed = await traced(
    target,
    () => target.plane({ write: true, hostState: recordedHostState(invalidated) }).licenseChanged(OWNER.id),
    "request-replica",
  );
  const ownerReads = (statements: readonly string[]) =>
    statements.filter((statement) => statement.includes(OWNER_HOSTS_READ)).length;
  const reads = {
    main: ownerReads(target.mainSql.slice(mainStart)),
    host: ownerReads(target.hostSql.slice(hostStart)),
    hostReplica: ownerReads(target.hostReplicaSql.slice(replicaStart)),
  };
  check(
    "licenseChanged: no copy that a reader uses has license data, so it reads no owner hosts and invalidates no host state",
    changed.result.ok && reads.main === 0 && reads.host === 0 && reads.hostReplica === 0 && invalidated.length === 0,
    { error: changed.result.ok ? null : changed.result.code, reads, invalidated },
  );
}

async function ingressRoutesReadHost({ target, machineToken }: Prepared, cuts?: string) {
  const issued = await traced(target, () =>
    target
      .plane({ write: true, ...(cuts ? { cuts } : {}) })
      .issueIngressTickets(HOST, machineToken, ALL_ROUTES, "keep"),
  );
  const routes = issued.result.ok ? issued.result.value.routes : null;
  const discord = routes?.discord && "ticket" in routes.discord ? routes.discord.ticket : "";
  const found = {
    slack: routes?.slack && "teams" in routes.slack ? routes.slack.teams.join() : null,
    discord: ticketNames(discord, DISCORD_GUILD),
    telegram: routes?.telegram && "chats" in routes.telegram ? routes.telegram.chats.join() : null,
    webhook: routes?.webhook && "routes" in routes.webhook ? routes.webhook.routes.join() : null,
  };
  check(
    `issueIngressTickets${cuts ? ` with TRUTH_ADD_BACK_CUTS=${cuts}` : ""}: the Slack, Discord, Telegram and webhook routes come from HOST_DB`,
    hostRead(issued) &&
      found.slack === SLACK_TEAM &&
      found.discord &&
      found.telegram === TELEGRAM_CHAT &&
      found.webhook === WEBHOOK_ROUTE,
    { ...evidence(issued), found },
  );
  if (!cuts) return;
  const replicaStart = target.hostReplicaSql.length;
  const ownerRoutes = await traced(
    target,
    () =>
      target
        .plane({ write: true, cuts })
        .issueIngressTickets(HOST, machineToken, new Set(["webhook", "telegram"]), "keep"),
    "request-replica",
  );
  const hostReplicaRoutes = hostTableReads(target.hostReplicaSql.slice(replicaStart)).filter((statement) =>
    /\b(webhook_routes|telegram_chat_routes)\b/.test(statement),
  );
  const owned = ownerRoutes.result.ok ? ownerRoutes.result.value.routes : null;
  const ownedFound = {
    telegram: owned?.telegram && "chats" in owned.telegram ? owned.telegram.chats.join() : null,
    webhook: owned?.webhook && "routes" in owned.webhook ? owned.webhook.routes.join() : null,
  };
  check(
    `issueIngressTickets with TRUTH_ADD_BACK_CUTS=${cuts} and only webhook and Telegram routes: the routes come from a HOST_DB replica session`,
    hostRead(ownerRoutes) &&
      hostReplicaRoutes.length > 0 &&
      ownedFound.telegram === TELEGRAM_CHAT &&
      ownedFound.webhook === WEBHOOK_ROUTE,
    { ...evidence(ownerRoutes), hostReplicaRoutes, found: ownedFound },
  );
}

async function ingressHomeStartsAtTheHostBookmark() {
  const { target, machineToken } = await hostOnly(true);
  target.host.prepare("UPDATE remote_hosts SET signal_home = 'b' WHERE host_id = ?").run(HOST);
  const hostBookmark = `${HOST_BOOKMARK_RANGE}-00ffffff`;
  const mainBookmark = `${MAIN_BOOKMARK_RANGE}-00ffffff`;
  const homeReads = async (headers: Record<string, string>, cuts?: string) => {
    const sqlStart = target.hostSql.length;
    const sessionStart = target.hostBookmarks?.prepared.length ?? 0;
    const issued: { result: Attempt<{ readonly signalUrl: string }> } = { result: { ok: false, code: "not_run" } };
    const response = await withD1RequestSession(
      new Request("https://account.test/v2/remote/hosts/ingress-tickets", {
        method: "POST",
        headers: { Authorization: "Bearer test", ...headers },
      }),
      target.mainD1,
      async () => {
        issued.result = await attempt(
          target
            .plane({ write: true, ...(cuts ? { cuts } : {}) })
            .issueIngressTickets(HOST, machineToken, new Set(["webhook"]), "place"),
        );
        return new Response("{}");
      },
      target.hostD1,
    );
    return {
      ok: issued.result.ok,
      reads: target.hostSql.slice(sqlStart).filter((query) => query === INGRESS_HOME_ROW_READ).length,
      sessions: (target.hostBookmarks?.prepared ?? [])
        .slice(sessionStart)
        .filter((entry) => entry.query === INGRESS_HOME_ROW_READ)
        .map((entry) => entry.start),
      wrote: target.hostSql.slice(sqlStart).filter((query) => query.startsWith("UPDATE remote_hosts SET ingress_"))
        .length,
      returnsHostBookmark: response.headers.has(ACCOUNT_HOST_BOOKMARK_HEADER),
    };
  };
  const first = await homeReads({ [ACCOUNT_HOST_BOOKMARK_HEADER]: hostBookmark }, "ingress");
  const second = await homeReads({ [ACCOUNT_HOST_BOOKMARK_HEADER]: hostBookmark }, "ingress");
  check(
    "issueIngressTickets with the ingress cut and a HOST_DB bookmark: the home row comes only from the session at that bookmark",
    [first, second].every((found) => found.ok && found.reads === 1 && found.sessions.join() === hostBookmark),
    { first, second },
  );
  check(
    "issueIngressTickets with the ingress cut: a ticket that stores the home returns the HOST_DB bookmark of that write, and the next ticket stores nothing",
    first.wrote === 1 && first.returnsHostBookmark && second.wrote === 0,
    { first, second },
  );
  const noBookmark = await homeReads({}, "ingress");
  const mainOnly = await homeReads({ [ACCOUNT_BOOKMARK_HEADER]: mainBookmark }, "ingress");
  const cutOff = await homeReads({ [ACCOUNT_HOST_BOOKMARK_HEADER]: hostBookmark });
  check(
    "issueIngressTickets: without a HOST_DB bookmark or without the ingress cut, the home row comes from the HOST_DB primary",
    [noBookmark, mainOnly, cutOff].every((found) => found.ok && found.reads === 1 && found.sessions.length === 0),
    { noBookmark, mainOnly, cutOff },
  );
}

interface SourceCalls {
  readonly sessions: string[];
  readonly ended: string[];
}

function recordingTruthSource(calls: SourceCalls): HostTruthSourceStore {
  return {
    host: () => Effect.succeed({ state: "deleted" }),
    session: (hostId) =>
      Effect.sync(() => {
        calls.sessions.push(hostId);
        return { state: "missing" };
      }),
    hostSessions: () => Effect.succeed(null),
    start: () => Effect.succeed({ state: "deleted" }),
    end: (input) =>
      Effect.sync(() => {
        calls.ended.push(input.host_id);
        return { state: "missing" };
      }),
    copy: () => Effect.void,
  };
}

function truthOfHost(database: DatabaseSync): HostTruthStore {
  const row = database
    .prepare(
      "SELECT owner_user_id, auth_epoch, machine_token_hash, device_public_key, signal_home FROM remote_hosts WHERE host_id = ?",
    )
    .get(HOST);
  const host = {
    owner_user_id: String(row?.owner_user_id),
    auth_epoch: Number(row?.auth_epoch),
    machine_token_hash: row?.machine_token_hash === null ? null : String(row?.machine_token_hash),
    device_public_key: row?.device_public_key === null ? null : String(row?.device_public_key),
    signal_home: row?.signal_home === null ? null : String(row?.signal_home),
  };
  return {
    mode: "read",
    sync: () => Effect.void,
    compare: () => Effect.void,
    readHost: () => Effect.succeed({ host, background: Effect.void }),
    forget: () => Effect.void,
    acceptedCredential: () => Effect.succeed(null),
    keepCredential: () => Effect.void,
    cachedSession: () => Effect.succeed(null),
    keepSession: () => Effect.void,
  };
}

function seedSession(database: DatabaseSync, sessionId: string) {
  database
    .prepare(
      `INSERT INTO remote_sessions(session_id, host_id, user_id, membership_id, started_at, expires_at, auth_session_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(sessionId, HOST, OWNER.id, "membership-owner", NOW, NOW + 86_400_000, `hash-${sessionId}`);
}

function seedSignalHomes(database: DatabaseSync) {
  database.prepare("UPDATE remote_hosts SET signal_home = 'b', ingress_signal_home = 'b' WHERE host_id = ?").run(HOST);
}

function staleHostReplica(target: World, fill?: (replica: DatabaseSync) => void): string[] {
  const replica = migrated("migrations-hosts");
  fill?.(replica);
  const replicaSql: string[] = [];
  setReplicaRoute(
    target.hostTruth,
    sqliteD1(replica, async (query) => {
      replicaSql.push(query);
    }),
  );
  return replicaSql;
}

function countOf(statements: readonly string[], fragment: string): number {
  return statements.filter((statement) => statement.includes(fragment)).length;
}

interface ReadCounts {
  readonly main: number;
  readonly host: number;
  readonly hostReplica: number;
}

async function countedReads<A>(
  target: World,
  fragment: string,
  operation: () => Promise<Traced<A>>,
): Promise<{ trace: Traced<A>; reads: ReadCounts }> {
  const mainStart = target.mainSql.length;
  const hostStart = target.hostSql.length;
  const replicaStart = target.hostReplicaSql.length;
  const trace = await operation();
  return {
    trace,
    reads: {
      main: countOf(target.mainSql.slice(mainStart), fragment),
      host: countOf(target.hostSql.slice(hostStart), fragment),
      hostReplica: countOf(target.hostReplicaSql.slice(replicaStart), fragment),
    },
  };
}

async function signalHostsReadHost({ target }: Prepared) {
  seedSignalHomes(target.host);
  const { trace: found, reads } = await countedReads(target, HOMED_ELSEWHERE_READ, () =>
    traced(target, () => target.plane({ write: true }).signalHostsHomedElsewhere("a", [HOST])),
  );
  check(
    "signalHostsHomedElsewhere: the Signal home comes from a HOST_DB replica and the HOST_DB primary",
    hostRead(found) &&
      found.result.ok &&
      found.result.value.join() === HOST &&
      reads.main === 0 &&
      reads.hostReplica === 1 &&
      reads.host === 2,
    { ...evidence(found), reads, hostIds: found.result.ok ? found.result.value : null },
  );
  const staleSql = staleHostReplica(target, (replica) => {
    copyHostRows(target.host, replica);
    seedSignalHomes(replica);
  });
  target.host.prepare("UPDATE remote_hosts SET signal_home = 'a' WHERE host_id = ?").run(HOST);
  const moved = await traced(target, () => target.plane({ write: true }).signalHostsHomedElsewhere("a", [HOST]));
  check(
    "signalHostsHomedElsewhere: a home that only a stale HOST_DB replica shows is checked again on the HOST_DB primary",
    moved.result.ok && moved.result.value.length === 0 && moved.mainHostReads.length === 0 && staleSql.length === 1,
    { ...evidence(moved), hostIds: moved.result.ok ? moved.result.value : null, replicaReads: staleSql.length },
  );
}

async function ingressHomeReadsHost({ target }: Prepared) {
  seedSignalHomes(target.host);
  const { trace: found, reads } = await countedReads(target, INGRESS_HOME_READ, () =>
    traced(target, () => target.plane({ write: true }).ingressHome(HOST)),
  );
  check(
    "ingressHome: the ingress home comes from a HOST_DB replica",
    hostRead(found) && found.result.ok && found.result.value?.id === "b" && reads.main === 0 && reads.hostReplica === 1,
    { ...evidence(found), reads, home: found.result.ok ? (found.result.value?.id ?? null) : null },
  );
  const staleSql = staleHostReplica(target);
  const fallback = await traced(target, () => target.plane({ write: true }).ingressHome(HOST));
  check(
    "ingressHome: a host that the HOST_DB replica does not show yet is read on the HOST_DB primary",
    hostRead(fallback) && fallback.result.ok && fallback.result.value?.id === "b" && staleSql.length === 1,
    {
      ...evidence(fallback),
      home: fallback.result.ok ? (fallback.result.value?.id ?? null) : null,
      replicaReads: staleSql.length,
    },
  );
}

async function endSessionReadsHostPrimary({ target }: Prepared) {
  seedSession(target.host, END_SESSION);
  const staleSql = staleHostReplica(target);
  const calls: SourceCalls = { sessions: [], ended: [] };
  const { trace: ended, reads } = await countedReads(target, SESSION_HOST_READ, () =>
    traced(
      target,
      () => target.plane({ write: true, truthSource: recordingTruthSource(calls) }).endSession(OWNER.id, END_SESSION),
      "request-replica",
    ),
  );
  check(
    "endSession with the host truth source: the session host comes from the HOST_DB primary only",
    hostRead(ended) &&
      calls.ended.join() === HOST &&
      reads.main === 0 &&
      reads.host === 1 &&
      reads.hostReplica === 0 &&
      staleSql.length === 0,
    { ...evidence(ended), reads, ended: calls.ended, replicaReads: staleSql.length },
  );
}

async function sessionTicketReadsHost({ target }: Prepared) {
  seedSession(target.host, TICKET_SESSION);
  const ticket = async () => {
    const calls: SourceCalls = { sessions: [], ended: [] };
    const counted = await countedReads(target, SESSION_CANDIDATES_READ, () =>
      traced(target, () =>
        target
          .plane({ write: true, truthSource: recordingTruthSource(calls) })
          .issueSessionTicket(OWNER.id, TICKET_SESSION, "client-key"),
      ),
    );
    return { ...counted, asked: calls.sessions };
  };
  const asked = (trace: Traced<unknown>) =>
    !trace.result.ok &&
    trace.result.code === "session_inactive" &&
    trace.mainHostReads.length === 0 &&
    trace.hostReads > 0;
  const first = await ticket();
  check(
    "issueSessionTicket with the host truth source: the session host comes from a HOST_DB replica",
    asked(first.trace) && first.asked.join() === HOST && first.reads.main === 0 && first.reads.hostReplica === 1,
    { ...evidence(first.trace), reads: first.reads, asked: first.asked },
  );
  const staleSql = staleHostReplica(target);
  const fallback = await ticket();
  check(
    "issueSessionTicket with the host truth source: a session that the HOST_DB replica does not show yet is read on the HOST_DB primary",
    asked(fallback.trace) && fallback.asked.join() === HOST && staleSql.length === 1,
    { ...evidence(fallback.trace), asked: fallback.asked, replicaReads: staleSql.length },
  );
}

async function truthHostCredentialsReadHost({ target }: Prepared) {
  const claims = hostResumeClaims(target.host);
  const plane = () => target.plane({ write: true, copiedHosts: true, hostTruth: truthOfHost(target.host) });
  const { trace: validated, reads } = await countedReads(target, CREDENTIALS_READ, () =>
    traced(target, () => plane().validateResumeClaimsBatch([claims])),
  );
  check(
    "validateResumeClaimsBatch with the host truth: the host credentials come from a HOST_DB replica",
    hostRead(validated) &&
      validated.result.ok &&
      validated.result.value.join() === "true" &&
      reads.main === 0 &&
      reads.hostReplica === 1 &&
      reads.host === 1,
    { ...evidence(validated), reads, valid: validated.result.ok ? validated.result.value : null },
  );
  const staleSql = staleHostReplica(target);
  const fallback = await traced(target, () => plane().validateResumeClaimsBatch([claims]));
  check(
    "validateResumeClaimsBatch with the host truth: a host that the HOST_DB replica does not show yet is read on the HOST_DB primary",
    hostRead(fallback) && fallback.result.ok && fallback.result.value.join() === "true" && staleSql.length === 1,
    { ...evidence(fallback), valid: fallback.result.ok ? fallback.result.value : null, replicaReads: staleSql.length },
  );
}

function keptHostState(): HostStateStore {
  const copies = new Map<string, HostStateSnapshot>();
  const kept = (hostId: string) => {
    const copy = copies.get(hostId) ?? { generation: 1, credential: null, sessions: {}, listing: null };
    copies.set(hostId, copy);
    return copy;
  };
  const keep = (hostId: string, entries: HostStateFill) => {
    const copy = kept(hostId);
    if (entries.credential) copy.credential = entries.credential;
    if (entries.listing) copy.listing = entries.listing;
    for (const session of entries.sessions ?? []) copy.sessions[session.value.session_id] = session;
    if (entries.bookmark) copy.bookmark = entries.bookmark.value;
    if (entries.hostBookmark) copy.hostBookmark = entries.hostBookmark.value;
  };
  return {
    mode: "read",
    read: (hostId) => Effect.sync(() => structuredClone(kept(hostId))),
    fill: (hostId, _generation, _now, entries) => Effect.sync(() => keep(hostId, entries)),
    invalidate: () => Effect.succeed(false),
  };
}

function sessionResumeClaims(sessionId: string): RemoteResumeClaims {
  return {
    sessionId,
    hostId: HOST,
    userId: OWNER.id,
    membershipId: "membership-owner",
    role: "owner",
    authEpoch: 1,
    sessionExpiresAt: Math.floor(NOW / 1_000) + 86_400,
  };
}

function bookmarksOutside(bookmarks: SessionBookmarks | null, range: string): string[] {
  return (bookmarks?.opened ?? []).filter((opened) => isAccountBookmark(opened) && !opened.startsWith(`${range}-`));
}

function bookmarksOf(bookmarks: SessionBookmarks | null, range: string): string[] {
  return (bookmarks?.opened ?? []).filter((opened) => opened.startsWith(`${range}-`));
}

async function hostCopyBookmarksStaySeparate() {
  const { target } = await hostOnly(true);
  seedSession(target.host, COPY_SESSION);
  const hostState = keptHostState();
  const claims = [hostResumeClaims(target.host), sessionResumeClaims(COPY_SESSION)];
  const plane = () => target.plane({ write: true, hostState });
  const filled = await attempt(plane().validateResumeClaimsBatch(claims));
  target.clock.now += HOST_STATE_RECHECK_MS + 1_000;
  const mainOpened = target.mainBookmarks?.opened.length ?? 0;
  const hostOpened = target.hostBookmarks?.opened.length ?? 0;
  const replica = await attempt(plane().validateResumeClaimsBatch(claims));
  const mainReplica = bookmarksOf(target.mainBookmarks, MAIN_BOOKMARK_RANGE).length;
  const hostReplica = bookmarksOf(target.hostBookmarks, HOST_BOOKMARK_RANGE).length;
  const hostOnMain = bookmarksOutside(target.mainBookmarks, MAIN_BOOKMARK_RANGE);
  const mainOnHost = bookmarksOutside(target.hostBookmarks, HOST_BOOKMARK_RANGE);
  check(
    "host copy in write mode: the main D1 session gets only main bookmarks and the HOST_DB session gets only HOST_DB bookmarks",
    filled.ok &&
      replica.ok &&
      (target.mainBookmarks?.opened.length ?? 0) > mainOpened &&
      (target.hostBookmarks?.opened.length ?? 0) > hostOpened &&
      mainReplica > 0 &&
      hostReplica > 0 &&
      hostOnMain.length === 0 &&
      mainOnHost.length === 0,
    {
      filled: filled.ok ? filled.value : filled.code,
      replica: replica.ok ? replica.value : replica.code,
      mainOpened: target.mainBookmarks?.opened ?? [],
      hostOpened: target.hostBookmarks?.opened ?? [],
      hostOnMain,
      mainOnHost,
    },
  );
}

function ownerTruth(hostReadStart: HostReadStart): MembershipTruth {
  return {
    mode: "read",
    compare: () => Effect.void,
    read: () =>
      Effect.succeed({
        state: "valid",
        membership: { membership_id: "membership-owner", role: "owner" },
        hostReadStart,
        members: null,
      }),
    compareRows: () => undefined,
    countRows: () => Effect.void,
    members: () => Effect.succeed({ state: "unavailable" }),
  };
}

async function memberListStartsAtTheObjectBookmark() {
  const { target } = await hostOnly(true);
  const older = `${HOST_BOOKMARK_RANGE}-00000100`;
  const newer = `${HOST_BOOKMARK_RANGE}-00000200`;
  const cases = [
    { name: "no client bookmark", client: null, object: older, expected: older },
    { name: "an older client bookmark", client: older, object: newer, expected: newer },
    { name: "a newer client bookmark", client: newer, object: older, expected: newer },
    { name: "no object bookmark", client: newer, object: null, expected: null },
    { name: "an unchanged object", client: null, object: "first-unconstrained", expected: "first-unconstrained" },
    {
      name: "an unchanged object and a client bookmark",
      client: newer,
      object: "first-unconstrained",
      expected: newer,
    },
  ] as const;
  const listed = async (client: string | null, options: PlaneOptions) => {
    const mainBefore = target.mainBookmarks?.opened.length ?? 0;
    const hostBefore = target.hostBookmarks?.opened.length ?? 0;
    const hostSqlBefore = target.hostSql.length;
    const emails: string[] = [];
    await withD1RequestSession(
      new Request("https://account.test/v2/remote/hosts/host-1/members/", {
        headers: client ? { [ACCOUNT_HOST_BOOKMARK_HEADER]: client } : {},
      }),
      target.mainD1,
      async () => {
        const members = await runOperation(target.plane(options).listMembers(OWNER.id, HOST));
        emails.push(...members.map(({ email }) => email));
        return new Response("{}");
      },
      target.hostD1,
    );
    return {
      emails,
      hostReads: hostTableReads(target.hostSql.slice(hostSqlBefore)).length,
      mainOpened: target.mainBookmarks?.opened.slice(mainBefore) ?? [],
      hostOpened: target.hostBookmarks?.opened.slice(hostBefore) ?? [],
    };
  };
  for (const { name, client, object, expected } of cases) {
    const list = await listed(client, { write: true, forcedPrimary: true, membershipTruth: ownerTruth(object) });
    check(
      `listMembers with ${name}: the read uses ${expected ? `a HOST_DB replica at ${expected}` : "the HOST_DB primary"}`,
      list.emails.includes(OWNER.email) && list.hostReads === 1 && list.hostOpened.join() === (expected ?? ""),
      list,
    );
  }
  const mainTruth = await listed(null, { membershipTruth: ownerTruth(older) });
  check(
    "listMembers with the main D1 as the host truth: the HOST_DB bookmark of the object is not used",
    mainTruth.hostReads === 0 && mainTruth.hostOpened.length === 0 && mainTruth.mainOpened.length === 0,
    mainTruth,
  );
}

async function credentialCopyReadsHostReplica() {
  const { target } = await hostOnly(true);
  const hostState = keptHostState();
  const claims = [hostResumeClaims(target.host)];
  const plane = () => target.plane({ write: true, hostState });
  const filled = await attempt(plane().validateResumeClaimsBatch(claims));
  target.clock.now += HOST_STATE_RECHECK_MS + 1_000;
  const hostBefore = bookmarksOf(target.hostBookmarks, HOST_BOOKMARK_RANGE).length;
  const replica = await attempt(plane().validateResumeClaimsBatch(claims));
  const hostReplica = bookmarksOf(target.hostBookmarks, HOST_BOOKMARK_RANGE).length - hostBefore;
  const hostOnMain = bookmarksOutside(target.mainBookmarks, MAIN_BOOKMARK_RANGE);
  check(
    "host copy in write mode with only a host credential: the recheck reads the HOST_DB replica from the stored HOST_DB bookmark",
    filled.ok && replica.ok && hostReplica > 0 && hostOnMain.length === 0,
    {
      filled: filled.ok ? filled.value : filled.code,
      replica: replica.ok ? replica.value : replica.code,
      hostOpened: target.hostBookmarks?.opened ?? [],
      mainOpened: target.mainBookmarks?.opened ?? [],
      hostOnMain,
    },
  );
}

function copyHost(database: DatabaseSync, hostId: string) {
  database.exec("CREATE TEMP TABLE copied_host AS SELECT * FROM remote_hosts WHERE 0");
  database.prepare("INSERT INTO copied_host SELECT * FROM remote_hosts WHERE host_id = ?").run(HOST);
  database.prepare("UPDATE copied_host SET host_id = ?, machine_token_hash = ?").run(hostId, `hash-${hostId}`);
  database.exec("INSERT INTO remote_hosts SELECT * FROM copied_host; DROP TABLE copied_host");
}

function otherHostResumeClaims(database: DatabaseSync, hostId: string): RemoteResumeClaims {
  return { ...hostResumeClaims(database), sessionId: `host-${hostId}`, hostId, membershipId: `${hostId}:host` };
}

async function credentialCopyKeepsBatchAccountReplica() {
  const { target } = await hostOnly(true);
  const otherHost = "host-write-reads-credential";
  copyHost(target.host, otherHost);
  seedSession(target.host, COPY_SESSION);
  const hostState = keptHostState();
  const plane = () => target.plane({ write: true, hostState });
  const credentialOnly = otherHostResumeClaims(target.host, otherHost);
  const filledCredential = await attempt(plane().validateResumeClaimsBatch([credentialOnly]));
  const filledSession = await attempt(
    plane().validateResumeClaimsBatch([hostResumeClaims(target.host), sessionResumeClaims(COPY_SESSION)]),
  );
  target.clock.now += HOST_STATE_RECHECK_MS + 1_000;
  const mainBefore = target.mainBookmarks?.opened.length ?? 0;
  const mixed = await attempt(plane().validateResumeClaimsBatch([credentialOnly, sessionResumeClaims(COPY_SESSION)]));
  const mainOpened = (target.mainBookmarks?.opened ?? []).slice(mainBefore);
  check(
    "host copy batch in write mode with a credential-only copy: the session owner read keeps the main D1 bookmark of the session copy",
    filledCredential.ok &&
      filledSession.ok &&
      mixed.ok &&
      mainOpened.some((opened) => opened.startsWith(`${MAIN_BOOKMARK_RANGE}-`)) &&
      !mainOpened.includes("first-primary"),
    {
      filledCredential: filledCredential.ok ? filledCredential.value : filledCredential.code,
      filledSession: filledSession.ok ? filledSession.value : filledSession.code,
      mixed: mixed.ok ? mixed.value : mixed.code,
      mainOpened,
    },
  );
}

async function unsetFlow() {
  const target = world();
  const plane = target.plane();
  const registered = await runOperation(
    plane.registerHost(OWNER, { hostId: HOST, name: HOST_NAME, ownerMembershipId: "membership-owner" }),
  );
  const token = registered.machineToken ?? "";
  target.clock.now += 1_000;
  const inviteToken = await prepare(plane, target, target.main, token);
  const preview = await runOperation(plane.previewInvite(inviteToken));
  const invites = await runOperation(plane.listInvites(OWNER.id, HOST));
  const transfer = await runOperation(plane.pendingOwnerTransfer(OWNER, HOST));
  const members = await runOperation(plane.listMembers(OWNER.id, HOST));
  const hosts = await runOperation(plane.listHosts(OWNER.id));
  const copiedHosts = await runOperation(target.plane({ copiedHosts: true }).listHosts(OWNER.id));
  const routeTargets = [
    await runOperation(plane.routeTarget({ platform: "slack", appId: SLACK_APP, teamId: SLACK_TEAM })),
    await runOperation(plane.routeTarget({ platform: "discord", guildId: DISCORD_GUILD })),
    await runOperation(plane.routeTarget({ platform: "telegram", botId: BOT_ID, chatId: TELEGRAM_CHAT })),
    await runOperation(plane.routeTarget({ platform: "webhook", routeId: WEBHOOK_ROUTE })),
  ];
  await runOperation(plane.issueDiscordRoute(HOST, token));
  const guilds = await runOperation(
    plane.validateDiscordRoute({ hostId: HOST, guilds: [{ id: DISCORD_GUILD, linkedAt: ROUTE_LINKED_AT }] }),
  );
  const telegram = await runOperation(plane.issueTelegramRoute(HOST, token));
  await runOperation(plane.issueIngressTickets(HOST, token, ALL_ROUTES, "keep"));
  await runOperation(target.plane({ cuts: "ingress" }).issueIngressTickets(HOST, token, ALL_ROUTES, "keep"));
  await runOperation(
    target.plane({ cuts: "ingress" }).issueIngressTickets(HOST, token, new Set(["webhook", "telegram"]), "keep"),
  );
  const emailable = await runOperation(
    plane.emailableInvite(OWNER.id, { hostId: HOST, token: inviteToken, email: INVITE_EMAIL, role: "member" }),
  );
  const resumed = await runOperation(plane.validateResumeClaimsBatch([hostResumeClaims(target.main)]));
  await runOperation(
    plane.issueWatchTicket({
      watchSessionId: "watch-write-reads",
      userId: OWNER.id,
      hostId: HOST,
      clientPublicKey: "watch-key",
      sessionExpiresAt: NOW + 86_400_000,
    }),
  );
  const slack = await runOperation(plane.issueSlackRoute(HOST, token));
  const slackTeams = await runOperation(
    plane.validateSlackRoute({
      hostId: HOST,
      teams: [{ id: SLACK_TEAM, appId: SLACK_APP, linkedAt: ROUTE_LINKED_AT }],
    }),
  );
  const webhook = await runOperation(plane.issueWebhookRoute(HOST, token));
  const webhookRoutes = await runOperation(
    plane.validateWebhookRoute({ hostId: HOST, routes: [{ id: WEBHOOK_ROUTE, linkedAt: ROUTE_LINKED_AT }] }),
  );
  const telegramChats = await runOperation(
    plane.validateTelegramRoute({
      hostId: HOST,
      chats: [{ id: TELEGRAM_CHAT, botId: BOT_ID, linkedAt: ROUTE_LINKED_AT }],
    }),
  );
  const invalidated: string[] = [];
  await runOperation(target.plane({ hostState: recordedHostState(invalidated) }).licenseChanged(OWNER.id));
  seedSignalHomes(target.main);
  seedSession(target.main, END_SESSION);
  seedSession(target.main, TICKET_SESSION);
  const homedElsewhere = await runOperation(plane.signalHostsHomedElsewhere("a", [HOST]));
  const ingressHome = await runOperation(plane.ingressHome(HOST));
  const calls: SourceCalls = { sessions: [], ended: [] };
  const sourced = target.plane({ truthSource: recordingTruthSource(calls) });
  await runOperation(sourced.endSession(OWNER.id, END_SESSION));
  const ticket = await attempt(sourced.issueSessionTicket(OWNER.id, TICKET_SESSION, "client-key"));
  const truthResumed = await runOperation(
    target
      .plane({ copiedHosts: true, hostTruth: truthOfHost(target.main) })
      .validateResumeClaimsBatch([hostResumeClaims(target.main)]),
  );
  const found =
    preview.hostName === HOST_NAME &&
    preview.keyHandovers.length === 1 &&
    invites.length === 1 &&
    transfer?.transferId === TRANSFER_ID &&
    members.length === 1 &&
    hosts.length === 1 &&
    copiedHosts.length === 1 &&
    routeTargets.every((found) => found.hostId === HOST) &&
    guilds.join() === DISCORD_GUILD &&
    telegram.chats.join() === TELEGRAM_CHAT &&
    emailable.hostName === HOST_NAME &&
    resumed.join() === "true" &&
    slack.teams.join() === SLACK_TEAM &&
    slackTeams.join() === SLACK_TEAM &&
    webhook.routes.join() === WEBHOOK_ROUTE &&
    webhookRoutes.join() === WEBHOOK_ROUTE &&
    telegramChats.length === 1 &&
    invalidated.length === 0 &&
    homedElsewhere.join() === HOST &&
    ingressHome?.id === "b" &&
    calls.ended.join() === HOST &&
    calls.sessions.join() === HOST &&
    !ticket.ok &&
    ticket.code === "session_inactive" &&
    truthResumed.join() === "true";
  check(
    "option unset: the functions read the host rows from the main D1 and send nothing to HOST_DB",
    found && target.hostSql.length === 0,
    {
      found,
      hostStatements: target.hostSql.length,
    },
  );
  const statements = target.mainSql;
  if (WRITE_BASELINE) {
    await writeFile(BASELINE, `${JSON.stringify(statements, null, 2)}\n`);
    console.log(`Wrote ${statements.length} statements to ${BASELINE}`);
    return;
  }
  const expected = decodeStatements(readFileSync(BASELINE, "utf8"));
  const firstDifference = statements.findIndex((statement, index) => statement !== expected[index]);
  check(
    "option unset: the main D1 gets the same SQL, in the same order, as the code before this change",
    expected.length > 0 && statements.length === expected.length && firstDifference === -1,
    {
      statements: statements.length,
      baseline: expected.length,
      ...(firstDifference === -1
        ? {}
        : { index: firstDifference, actual: statements[firstDifference], expected: expected[firstDifference] }),
    },
  );
}

const readScenarios: [string, (prepared: Prepared) => Promise<void>][] = [
  ["previewInvite", previewInviteReadsHost],
  ["listInvites", listInvitesReadsHost],
  ["pendingOwnerTransfer", pendingOwnerTransferReadsHost],
  ["listMembers", memberListReadsHost],
  ["listHosts", serverListReadsHost],
  ["routeTarget", routeTargetReadsHost],
  ["Discord routes", discordRouteReadsHost],
  ["issueTelegramRoute", telegramRouteReadsHost],
  ["issueIngressTickets", (prepared) => ingressRoutesReadHost(prepared)],
  ["issueIngressTickets (ingress cut)", (prepared) => ingressRoutesReadHost(prepared, "ingress")],
  ["emailableInvite", emailableInviteReadsHost],
  ["validateResumeClaimsBatch", resumeClaimsReadHost],
  ["issueWatchTicket", watchTicketReadsHost],
  ["Slack routes", slackRouteReadsHost],
  ["webhook routes", webhookRouteReadsHost],
  ["validateTelegramRoute", telegramValidationReadsHost],
  ["licenseChanged", licenseChangeReadsNoOwnerHosts],
  ["signalHostsHomedElsewhere", signalHostsReadHost],
  ["ingressHome", ingressHomeReadsHost],
  ["announceHostPresence", presenceMembersReadHostReplica],
  ["endSession (host truth source)", endSessionReadsHostPrimary],
  ["issueSessionTicket (host truth source)", sessionTicketReadsHost],
  ["validateResumeClaimsBatch (host truth)", truthHostCredentialsReadHost],
];

const separateScenarios: [string, () => Promise<void>][] = [
  ["host copy bookmarks (write mode)", hostCopyBookmarksStaySeparate],
  ["issueIngressTickets (HOST_DB bookmark)", ingressHomeStartsAtTheHostBookmark],
  ["listMembers (object bookmark)", memberListStartsAtTheObjectBookmark],
  ["host credential copy replica read (write mode)", credentialCopyReadsHostReplica],
  ["host credential copy in a batch (write mode)", credentialCopyKeepsBatchAccountReplica],
];

const scenarios: [string, () => Promise<void>][] = WRITE_BASELINE
  ? [["option unset", unsetFlow]]
  : [
      ...readScenarios.map(([name, scenario]): [string, () => Promise<void>] => [
        name,
        async () => scenario(await hostOnly()),
      ]),
      ...separateScenarios,
      ["option unset", unsetFlow],
    ];
for (const [name, scenario] of scenarios) {
  try {
    await scenario();
  } catch (error) {
    check(`${name}: the scenario runs to the end`, false, { error: String(error) });
  }
}

if (!(await reportChecks(OUT, checks))) process.exit(1);
