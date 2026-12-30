import { ACCOUNT_BOOKMARK_HEADER } from "@openbot/contracts/account-bookmark";
import type { Effect } from "effect";
import { D1AuthRepository } from "../src/server/d1-auth-repository";
import { withD1RequestSession } from "../src/server/d1-request-session";
import { HostCredentialCache } from "../src/server/host-credential-cache";
import { HostedServerService } from "../src/server/hosted-server-service";
import { observedD1 } from "../src/server/observed-d1";
import { RemoteControlPlane } from "../src/server/remote-control-plane";
import { SessionCache } from "../src/server/session-cache";
import { sessionTruth } from "../src/server/session-truth";
import type { AuthUser } from "../src/server/types";
import type { D1Call } from "./host-state-object-worker";
import { MeasuredAccountLive } from "./measured-account-live";
import { compactSql, outcome } from "./probe-outcome";

const EMPTY_HOST_TABLES = `WITH hosted_servers AS (SELECT * FROM main.hosted_servers WHERE 0),
  remote_hosts AS (SELECT * FROM main.remote_hosts WHERE 0)`;

export { MeasuredAccountLive };

export interface ProbeOptions {
  cuts: "on" | "off";
  lag?: boolean;
  lifecycle?: boolean;
  listCache?: "on" | "off";
  sessionBookmark?: string;
  ordered?: boolean;
  sessionTruth?: boolean;
}

export type ProbeRequest =
  | { op: "route-state"; hostId: string }
  | { op: "status"; userId: string; serverId: string }
  | { op: "register"; userId: string; hostId: string }
  | { op: "activity"; serverId: string; token: string; inUse: boolean; nextRunAt?: number | null }
  | { op: "revoke-session"; token: string }
  | { op: "pool"; hostId: string; token: string }
  | { op: "row"; serverId: string }
  | { op: "list"; userId: string; bookmark?: string }
  | { op: "delete"; userId: string; serverId: string; confirmName: string };

interface ProbeEnv {
  DB: D1Database;
  HOST_DB?: D1Database;
  ACCOUNT_LIVE?: DurableObjectNamespace<MeasuredAccountLive>;
  REMOTE_TICKET_PRIVATE_JWK: string;
  REMOTE_TICKET_PUBLIC_JWKS: string;
  REMOTE_TICKET_KEY_ID: string;
  REMOTE_SIGNAL_URL: string;
}

const LAGGING_SESSIONS: readonly string[] = ["first-unconstrained"];

function recorded(
  source: D1Database | D1DatabaseSession,
  session: string,
  calls: D1Call[],
  lagging: boolean,
): (sql: string) => D1PreparedStatement {
  return (sql) => {
    calls.push({ session, sql: compactSql(sql) });
    const read = /^\s*SELECT\b/iu.test(sql);
    return source.prepare(lagging && read ? `${EMPTY_HOST_TABLES} ${sql}` : sql);
  };
}

function sessionStart(constraint: D1SessionConstraint | D1SessionBookmark | undefined, fake: string | undefined) {
  if (fake === undefined) return constraint;
  return constraint === "first-primary" ? constraint : "first-unconstrained";
}

function countedDatabase(database: D1Database, calls: D1Call[], options: ProbeOptions): D1Database {
  const lag = options.lag === true;
  const fake = options.sessionBookmark;
  return {
    prepare: recorded(database, "primary", calls, false),
    batch: (statements) => database.batch(statements),
    exec: (query) => {
      calls.push({ session: "primary", sql: compactSql(query) });
      return database.exec(query);
    },
    withSession: (constraint) => {
      const session = database.withSession(sessionStart(constraint, fake));
      const label = typeof constraint === "string" ? constraint : "bookmark";
      return {
        prepare: recorded(session, label, calls, lag && LAGGING_SESSIONS.includes(label)),
        batch: (statements) => session.batch(statements),
        getBookmark: () => fake ?? session.getBookmark(),
      };
    },
    dump: () => database.dump(),
  };
}

function user(id: string): AuthUser {
  return { id, email: `${id}@example.test`, name: id, avatarUrl: null, analyticsEnabled: null, chatColor: null };
}

async function statusResponse(service: HostedServerService, request: Extract<ProbeRequest, { op: "status" }>) {
  const result = await outcome(service.status(user(request.userId), request.serverId));
  if (result.ok) return Response.json(result.value);
  return Response.json({ code: result.code }, { status: result.status ?? 500 });
}

async function listResponse(service: HostedServerService, request: Extract<ProbeRequest, { op: "list" }>) {
  const result = await outcome(service.list(user(request.userId)));
  if (result.ok) return Response.json(result.value.servers.map((server) => server.serverId));
  return Response.json({ code: result.code }, { status: result.status ?? 500 });
}

async function run(
  request: ProbeRequest,
  env: ProbeEnv,
  database: D1Database,
  counted: D1Database,
  hostDatabase: D1Database | null,
  options: ProbeOptions,
  schedule: (work: Effect.Effect<void>) => void,
) {
  const addBacks = [
    ...(options.listCache === "on" ? ["hosted-list"] : []),
    ...(options.lifecycle ? ["hosted-lifecycle"] : []),
    ...(options.sessionTruth ? ["owner"] : []),
  ];
  const truthBindings = {
    DB: database,
    ...(env.ACCOUNT_LIVE ? { ACCOUNT_LIVE: env.ACCOUNT_LIVE } : {}),
    SESSION_TRUTH_MODE: options.sessionTruth ? "read" : "off",
    SESSION_TRUTH_SOURCE: options.sessionTruth ? "object" : "d1",
    TRUTH_LOCAL_CACHE: options.sessionTruth ? "on" : "off",
  };
  const cache = options.sessionTruth ? new SessionCache(database, "on") : null;
  const truth = options.sessionTruth ? sessionTruth(truthBindings, schedule) : null;
  const hosting = new HostedServerService(
    {
      DB: database,
      HOSTED_SERVER_D1_CUTS: options.cuts,
      TRUTH_ADD_BACK_CUTS: addBacks.length > 0 ? addBacks.join(",") : "off",
    },
    {
      ...(hostDatabase ? { hostTruth: hostDatabase } : {}),
      ...(cache ? { sessionCache: cache } : {}),
      ...(truth ? { sessionTruth: truth } : {}),
      schedule,
    },
  );
  switch (request.op) {
    case "activity": {
      const report =
        request.nextRunAt === undefined
          ? { inUse: request.inUse }
          : { inUse: request.inUse, nextRunAt: request.nextRunAt };
      return outcome(hosting.reportActivity(request.token, request.serverId, report));
    }
    case "revoke-session": {
      const repo = new D1AuthRepository(database, {
        ...(cache ? { sessionCache: cache } : {}),
        ...(truth ? { sessionTruth: truth } : {}),
        ...(hostDatabase ? { hostTruth: hostDatabase } : {}),
      });
      return outcome(repo.revokeSession(request.token, Date.now()));
    }
    case "pool":
      return outcome(hosting.poolAssignment(request.hostId, request.token));
    case "row":
      return {
        ok: true as const,
        value: await (options.ordered && env.HOST_DB ? env.HOST_DB : env.DB)
          .prepare(
            "SELECT desired_state, next_run_at, last_active_at, updated_at FROM hosted_servers WHERE server_id = ?",
          )
          .bind(request.serverId)
          .first(),
      };
    case "route-state":
      return outcome(hosting.routeState(request.hostId));
    case "status": {
      const response = await withD1RequestSession(
        new Request("http://probe.test/v2/hosting/servers/status", { method: "GET" }),
        counted,
        () => statusResponse(hosting, request),
      );
      return { ok: response.ok, status: response.status, value: await response.json() };
    }
    case "register": {
      const plane = new RemoteControlPlane(
        {
          DB: database,
          REMOTE_TICKET_PRIVATE_JWK: env.REMOTE_TICKET_PRIVATE_JWK,
          REMOTE_TICKET_PUBLIC_JWKS: env.REMOTE_TICKET_PUBLIC_JWKS,
          REMOTE_TICKET_KEY_ID: env.REMOTE_TICKET_KEY_ID,
          REMOTE_SIGNAL_URL: env.REMOTE_SIGNAL_URL,
          HOSTED_SERVER_D1_CUTS: options.cuts,
        },
        {
          schedule: () => undefined,
          fetch: async () => new Response("{}", { status: 200 }),
          hostState: null,
          hostCredentials: new HostCredentialCache(),
        },
      );
      const result = await outcome(
        plane.registerHost(user(request.userId), {
          hostId: request.hostId,
          name: request.hostId,
          ownerMembershipId: `${request.hostId}:${request.userId}`,
        }),
      );
      return result.ok ? { ok: true as const } : result;
    }
    case "list": {
      const headers: Record<string, string> = request.bookmark ? { [ACCOUNT_BOOKMARK_HEADER]: request.bookmark } : {};
      const response = await withD1RequestSession(
        new Request("http://probe.test/v2/hosting/servers/", { method: "GET", headers }),
        counted,
        () => listResponse(hosting, request),
      );
      return { ok: response.ok, status: response.status, value: await response.json() };
    }
    case "delete": {
      const response = await withD1RequestSession(
        new Request("http://probe.test/v2/hosting/servers/lifecycle", { method: "POST" }),
        counted,
        async () => {
          const result = await outcome(
            hosting.lifecycle(user(request.userId), request.serverId, {
              serverId: request.serverId,
              action: "delete",
              timing: "now",
              confirmName: request.confirmName,
            }),
          );
          return result.ok
            ? Response.json(null)
            : Response.json({ code: result.code }, { status: result.status ?? 500 });
        },
      );
      return { ok: response.ok, status: response.status, value: await response.json() };
    }
  }
}

export default {
  async fetch(request: Request, env: ProbeEnv): Promise<Response> {
    const body = await request.json<{ options: ProbeOptions; request: ProbeRequest }>();
    const calls: D1Call[] = [];
    const hostCalls: D1Call[] = [];
    const counted = countedDatabase(env.DB, calls, body.options);
    const countedHost =
      body.options.ordered && env.HOST_DB ? observedD1(countedDatabase(env.HOST_DB, hostCalls, body.options)) : null;
    const background: Effect.Effect<void>[] = [];
    const result = await run(body.request, env, observedD1(counted), counted, countedHost, body.options, (work) => {
      background.push(work);
    });
    const { Effect } = await import("effect");
    for (let work = background.shift(); work; work = background.shift()) {
      await Effect.runPromise(work).catch(() => undefined);
    }
    return Response.json({ ...result, d1: calls, hostD1: hostCalls });
  },
};
