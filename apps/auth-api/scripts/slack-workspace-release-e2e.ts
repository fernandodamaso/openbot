import { join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { Effect, Schema } from "effect";
import { RemoteControlPlane } from "../src/server/remote-control-plane";
import { migratedDatabase } from "../test/sqlite-d1";
import { createChecks, reportChecks } from "./e2e-checks";
import { sqliteD1 } from "./sqlite-d1";
import { ticketKeys } from "./test-keys";

const ROOT = resolve(import.meta.dirname, "../../..");
const OUT = join(ROOT, ".openbot-build", "slack-workspace-release-e2e");
const NOW = Date.parse("2026-11-30T12:00:00Z");
const APP_ID = "A0RELEASE";
const OWNER = "user-holder";
const decodeAuthEvent = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.String,
      appId: Schema.optional(Schema.String),
      teamId: Schema.optional(Schema.String),
      through: Schema.optional(Schema.Number),
    }),
  ),
);

const { checks, check } = createChecks();

function addRoute(database: DatabaseSync, teamId: string, hostId: string, connectedAt: number, appId = APP_ID) {
  database
    .prepare("INSERT INTO remote_hosts(host_id, owner_user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run(hostId, OWNER, hostId, NOW, NOW);
  database
    .prepare(
      `INSERT INTO slack_workspace_routes(team_id, host_id, account_id, app_id, bot_user_id, connected_at)
       VALUES (?, ?, ?, ?, 'U0RELEASE', ?)`,
    )
    .run(teamId, hostId, OWNER, appId, connectedAt);
}

async function main() {
  const database = migratedDatabase();
  database
    .prepare("INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(OWNER, `email:${OWNER}`, `${OWNER}@example.test`, OWNER, NOW, NOW);
  addRoute(database, "T0STALE", "host-offline", NOW - 60_000);
  addRoute(database, "T0NEWER", "host-reinstalled", NOW + 5_000);
  addRoute(database, "T0OTHERAPP", "host-other-app", NOW - 60_000, "A0OTHER");
  const plane = new RemoteControlPlane(
    {
      DB: sqliteD1(database),
      ...(await ticketKeys()),
    },
    { now: () => NOW, schedule: () => undefined },
  );
  const routes = () =>
    database
      .prepare("SELECT team_id, host_id FROM slack_workspace_routes ORDER BY team_id")
      .all()
      .map((row) => `${row.team_id}:${row.host_id}`);
  const events = () =>
    database
      .prepare("SELECT payload FROM remote_auth_events ORDER BY created_at, event_id")
      .all()
      .map((row) => decodeAuthEvent(String(row.payload)))
      .filter((event) => event.type === "slack-route-revoked");

  await Effect.runPromise(plane.removeSlackWorkspace({ appId: APP_ID, teamId: "T0STALE", removedAt: NOW }));
  check("an uninstall releases the claim of a server that is offline", !routes().includes("T0STALE:host-offline"), {
    routes: routes(),
  });
  const stale = events().find((event) => event.teamId === "T0STALE");
  check(
    "the release tells Signal to drop routes linked before the uninstall",
    stale?.appId === APP_ID && stale.through === NOW - 1,
    { events: events() },
  );

  await Effect.runPromise(plane.removeSlackWorkspace({ appId: APP_ID, teamId: "T0NEWER", removedAt: NOW }));
  check("a late uninstall keeps a claim made after it", routes().includes("T0NEWER:host-reinstalled"), {
    routes: routes(),
  });
  check(
    "a late uninstall queues no revocation",
    events().every((event) => event.teamId !== "T0NEWER"),
    { events: events() },
  );

  await Effect.runPromise(plane.removeSlackWorkspace({ appId: APP_ID, teamId: "T0OTHERAPP", removedAt: NOW }));
  check("an uninstall of one app keeps the claim of another app", routes().includes("T0OTHERAPP:host-other-app"), {
    routes: routes(),
  });

  await Effect.runPromise(plane.removeSlackWorkspace({ appId: APP_ID, teamId: "T0STALE", removedAt: NOW }));
  check("a repeated uninstall changes nothing", events().filter((event) => event.teamId === "T0STALE").length === 1, {
    events: events(),
  });

  if (!(await reportChecks(OUT, checks))) process.exit(1);
}

await main();
