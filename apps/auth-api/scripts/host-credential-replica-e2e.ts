import { join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { Effect, Exit } from "effect";
import { HostCredentialCache } from "../src/server/host-credential-cache";
import { RemoteControlPlane } from "../src/server/remote-control-plane";
import { migratedDatabase } from "../test/sqlite-d1";
import { createChecks, reportChecks } from "./e2e-checks";
import { sqliteD1 } from "./sqlite-d1";
import { ticketKeys, tokenHash } from "./test-keys";

const ROOT = resolve(import.meta.dirname, "../../..");
const OUT = join(ROOT, ".openbot-build", "host-credential-replica-e2e");

const { checks, check } = createChecks();

const ticket = await ticketKeys();
const routeKeys = {
  ...ticket,
  SLACK_ROUTE_PRIVATE_JWK: ticket.REMOTE_TICKET_PRIVATE_JWK,
  SLACK_ROUTE_KEY_ID: ticket.REMOTE_TICKET_KEY_ID,
};

function databaseWithOwners() {
  const database = migratedDatabase();
  database
    .prepare(
      "INSERT INTO users(id, identity_key, email, created_at, updated_at) VALUES ('owner', 'email:owner', ?, 1, 1)",
    )
    .run("owner@example.test");
  database
    .prepare(
      "INSERT INTO users(id, identity_key, email, created_at, updated_at) VALUES ('next-owner', 'email:next', ?, 1, 1)",
    )
    .run("next@example.test");
  return database;
}

function storeHost(database: DatabaseSync, hostId: string, token: string | null) {
  database
    .prepare(
      `INSERT INTO remote_hosts(host_id, owner_user_id, name, machine_token_hash, created_at, updated_at)
       VALUES (?, 'owner', 'Host', ?, 1, 1)
       ON CONFLICT(host_id) DO UPDATE SET machine_token_hash = excluded.machine_token_hash`,
    )
    .run(hostId, token === null ? null : tokenHash(token));
}

const tableReads: string[] = [];

function countingD1(database: DatabaseSync, reads: string[], label: string): D1Database {
  const source = sqliteD1(database);
  return {
    prepare: (query: string) => {
      if (query.includes("FROM remote_hosts")) reads.push(label);
      const table = /FROM (\w+)/.exec(query)?.[1];
      if (table) tableReads.push(`${label}:${table}`);
      return source.prepare(query);
    },
    batch: (statements) => source.batch(statements),
    exec: (query) => source.exec(query),
    withSession: (constraint) => source.withSession(constraint),
    dump: () => source.dump(),
  };
}

function withStaleReplica(primary: DatabaseSync, replica: DatabaseSync, reads: string[]): D1Database {
  const primaryD1 = countingD1(primary, reads, "primary");
  const replicaD1 = countingD1(replica, reads, "replica");
  return {
    prepare: (query) => primaryD1.prepare(query),
    batch: (statements) => primaryD1.batch(statements),
    exec: (query) => primaryD1.exec(query),
    withSession: () => ({
      prepare: (query) => replicaD1.prepare(query),
      batch: (statements) => replicaD1.batch(statements),
      getBookmark: () => null,
    }),
    dump: () => primaryD1.dump(),
  };
}

async function credentialAccepted(plane: RemoteControlPlane, hostId: string, token: string): Promise<boolean> {
  const exit = await Effect.runPromiseExit(plane.assertHostCredential(hostId, token));
  return Exit.isSuccess(exit);
}

async function scenario() {
  const primary = databaseWithOwners();
  const replica = databaseWithOwners();
  const reads: string[] = [];
  const plane = new RemoteControlPlane(
    { DB: withStaleReplica(primary, replica, reads), ...routeKeys },
    { hostCredentials: new HostCredentialCache() },
  );
  const readsFor = async (hostId: string, token: string) => {
    reads.length = 0;
    const accepted = await credentialAccepted(plane, hostId, token);
    return { accepted, reads: [...reads] };
  };

  storeHost(primary, "synced", "token-synced");
  storeHost(replica, "synced", "token-synced");
  const synced = await readsFor("synced", "token-synced");
  check(
    "a host that the replica knows is accepted with one replica read",
    synced.accepted && synced.reads.join() === "replica",
    synced,
  );

  storeHost(primary, "new", "token-new");
  const fresh = await readsFor("new", "token-new");
  check(
    "a host that is only on the primary is accepted after the primary read",
    fresh.accepted && fresh.reads.join() === "replica,primary",
    fresh,
  );

  storeHost(primary, "rotated", "token-after");
  storeHost(replica, "rotated", "token-before");
  const rotated = await readsFor("rotated", "token-after");
  check(
    "a rotated token that the replica does not have yet is accepted from the primary",
    rotated.accepted && rotated.reads.join() === "replica,primary",
    rotated,
  );

  const wrong = await readsFor("synced", "token-wrong");
  check(
    "a wrong token is refused after the primary read",
    !wrong.accepted && wrong.reads.join() === "replica,primary",
    wrong,
  );

  const missing = await readsFor("missing", "token-missing");
  check("an unknown host is refused", !missing.accepted && missing.reads.join() === "replica,primary", missing);

  storeHost(primary, "cleared", null);
  storeHost(replica, "cleared", null);
  const cleared = await readsFor("cleared", "");
  check("a host with no token refuses an empty token", !cleared.accepted, cleared);

  const full = new RemoteControlPlane(
    { DB: withStaleReplica(primary, replica, reads), ...routeKeys },
    { hostCredentials: new HostCredentialCache() },
  );
  reads.length = 0;
  const authenticated = await Effect.runPromiseExit(full.authenticateHost("rotated", "token-after"));
  check("authenticateHost still reads only the primary", Exit.isSuccess(authenticated) && reads.join() === "primary", {
    reads: [...reads],
  });

  tableReads.length = 0;
  const slack = await Effect.runPromiseExit(full.issueSlackRoute("synced", "token-synced"));
  check(
    "a Slack route ticket checks the credential on the replica and reads its routes on the primary",
    Exit.isSuccess(slack) && tableReads.join() === "replica:remote_hosts,primary:slack_workspace_routes",
    { tableReads: [...tableReads] },
  );

  tableReads.length = 0;
  const refusedSlack = await Effect.runPromiseExit(full.issueSlackRoute("synced", "token-wrong"));
  check(
    "a Slack route ticket with a wrong token is refused and reads no routes",
    Exit.isFailure(refusedSlack) && tableReads.join() === "replica:remote_hosts,primary:remote_hosts",
    { tableReads: [...tableReads] },
  );

  const signalPlane = new RemoteControlPlane(
    {
      DB: withStaleReplica(primary, replica, reads),
      REMOTE_SIGNAL_URL: "wss://signal.test",
      ...routeKeys,
    },
    { hostCredentials: new HostCredentialCache() },
  );
  const hostTicketReads = async (
    hostId: string,
    token: string,
    signalHome: boolean | null,
  ): Promise<{ accepted: boolean; reads: string[] }> => {
    reads.length = 0;
    const exit = await Effect.runPromiseExit(
      signalPlane.issueHostTicket(hostId, token, { signalHome, failedSignalUrl: null }),
    );
    return { accepted: Exit.isSuccess(exit), reads: [...reads] };
  };

  for (const signalHome of [false, true, null]) {
    const issued = await hostTicketReads("synced", "token-synced", signalHome);
    check(
      `a host ticket with signalHome ${signalHome} checks the credential only on the primary`,
      issued.accepted && issued.reads[0] === "primary" && !issued.reads.includes("replica"),
      issued,
    );
  }

  const ingressBefore = await hostTicketReads("rotated", "token-before", false);
  check(
    "an ingress host ticket with a token that only the stale replica still has is refused",
    !ingressBefore.accepted && !ingressBefore.reads.includes("replica"),
    ingressBefore,
  );

  primary.prepare("UPDATE remote_hosts SET owner_user_id = 'next-owner' WHERE host_id = 'synced'").run();
  const insertRoute = primary.prepare(
    "INSERT INTO webhook_routes(route_id, host_id, account_id, connected_at, revoked_at) VALUES (?, 'synced', ?, ?, ?)",
  );
  insertRoute.run("route-old-owner", "owner", 3, null);
  insertRoute.run("route-new-owner", "next-owner", 2, null);
  insertRoute.run("route-revoked", "next-owner", 1, 1);
  tableReads.length = 0;
  const webhook = await Effect.runPromiseExit(full.issueWebhookRoute("synced", "token-synced"));
  check(
    "a webhook route ticket uses the owner on the primary after an owner transfer and the cached credential",
    Exit.isSuccess(webhook) &&
      webhook.value.routes.join() === "route-new-owner" &&
      tableReads.join() === "primary:webhook_routes",
    { routes: Exit.isSuccess(webhook) ? webhook.value.routes : null, tableReads: [...tableReads] },
  );
}

try {
  await scenario();
} catch (error) {
  check("scenario", false, { error: error instanceof Error ? error.message : String(error) });
}

if (!(await reportChecks(OUT, checks))) process.exitCode = 1;
