import type { IngressHomeRequest, IngressTicketRoute } from "@openbot/contracts/remote-control-plane";
import type { IngressRoute } from "@openbot/contracts/signal-protocol/ingress-queue";
import { Effect } from "effect";
import { HostCredentialCache } from "../src/server/host-credential-cache";
import { RemoteControlPlane } from "../src/server/remote-control-plane";
import { countedDatabase, type D1Call, type D1Count } from "./host-state-object-worker";
import { compactSql, outcome } from "./probe-outcome";

export interface ProbeOptions {
  cache: "on" | "off";
  staleSignalHome?: string | null;
}

export type ProbeRequest =
  | { op: "route-target"; route: IngressRoute }
  | { op: "route-target-during-move"; route: IngressRoute; hostId: string; token: string }
  | { op: "ingress-home"; hostId: string }
  | {
      op: "host-ticket";
      hostId: string;
      token: string;
      failedSignalUrl?: string | null;
    }
  | {
      op: "ingress-tickets";
      hostId: string;
      token: string;
      routes: IngressTicketRoute[];
      home: IngressHomeRequest | null;
    }
  | { op: "slack-unlink"; hostId: string; token: string; teamId: string }
  | { op: "slack-uninstall"; appId: string; teamId: string; removedAt: number }
  | { op: "discord-unlink"; hostId: string; token: string; guildId: string }
  | { op: "webhook-register"; hostId: string; token: string; routeId: string }
  | { op: "webhook-unlink"; hostId: string; token: string; routeId: string }
  | { op: "read-host"; hostId: string }
  | { op: "clear-home"; hostId: string };

interface ProbeCall {
  options: ProbeOptions;
  request: ProbeRequest;
}

interface ProbeEnv {
  DB: D1Database;
  REMOTE_TICKET_PRIVATE_JWK: string;
  REMOTE_TICKET_PUBLIC_JWKS: string;
  REMOTE_TICKET_KEY_ID: string;
  REMOTE_SIGNAL_URL: string;
  REMOTE_SIGNAL_HOMES: string;
}

const HOST_ROW_READ = /^SELECT host_id, owner_user_id, .*signal_home.* FROM remote_hosts WHERE host_id = \? LIMIT 1$/u;

const ROUTE_TARGET_READ = /^SELECT .* FROM slack_workspace_routes /u;

type RowHook = () => Promise<{ signal_home?: string | null }>;

class RowHookStatement implements D1PreparedStatement {
  constructor(
    readonly statement: D1PreparedStatement,
    readonly hook: RowHook,
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new RowHookStatement(this.statement.bind(...values), this.hook);
  }

  first<T = unknown>(colName: string): Promise<T | null>;
  first<T>(): Promise<T | null>;
  async first<T>(colName?: string): Promise<T | null> {
    if (colName !== undefined) return this.statement.first<T>(colName);
    const row = await this.statement.first<T>();
    return row === null ? null : { ...row, ...(await this.hook()) };
  }

  run<T>(): Promise<D1Result<T>> {
    return this.statement.run<T>();
  }

  all<T>(): Promise<D1Result<T>> {
    return this.statement.all<T>();
  }

  raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<[string[], ...T[]] | T[]> {
    return options?.columnNames
      ? this.statement.raw<T>({ columnNames: true })
      : this.statement.raw<T>({ columnNames: false });
  }
}

const unwrapped = (statements: D1PreparedStatement[]) =>
  statements.map((statement) => (statement instanceof RowHookStatement ? statement.statement : statement));

function rowHookDatabase(database: D1Database, read: RegExp, hook: RowHook): D1Database {
  const wrap = (prepare: (sql: string) => D1PreparedStatement) => (sql: string) => {
    const statement = prepare(sql);
    return read.test(compactSql(sql)) ? new RowHookStatement(statement, hook) : statement;
  };
  return {
    prepare: wrap((sql) => database.prepare(sql)),
    batch: (statements) => database.batch(unwrapped(statements)),
    exec: (query) => database.exec(query),
    withSession: (constraint) => {
      const session = database.withSession(constraint);
      return {
        prepare: wrap((sql) => session.prepare(sql)),
        batch: (statements) => session.batch(unwrapped(statements)),
        getBookmark: () => session.getBookmark(),
      };
    },
    dump: () => database.dump(),
  };
}

async function run(plane: RemoteControlPlane, request: ProbeRequest, env: ProbeEnv) {
  switch (request.op) {
    case "route-target":
    case "route-target-during-move":
      return outcome(plane.routeTarget(request.route));
    case "ingress-home":
      return outcome(plane.ingressHome(request.hostId));
    case "host-ticket":
      return outcome(
        plane
          .issueHostTicket(request.hostId, request.token, {
            signalHome: true,
            failedSignalUrl: request.failedSignalUrl ?? null,
          })
          .pipe(Effect.map((issued) => issued.signalUrl)),
      );
    case "ingress-tickets":
      return outcome(
        plane
          .issueIngressTickets(request.hostId, request.token, new Set(request.routes), request.home)
          .pipe(Effect.map((issued) => issued.signalUrl)),
      );
    case "slack-unlink":
      return outcome(plane.disconnectSlackWorkspace(request.hostId, request.token, request.teamId));
    case "slack-uninstall":
      return outcome(
        plane.removeSlackWorkspace({ appId: request.appId, teamId: request.teamId, removedAt: request.removedAt }),
      );
    case "discord-unlink":
      return outcome(plane.disconnectDiscordGuild(request.hostId, request.token, request.guildId));
    case "webhook-register":
      return outcome(plane.registerWebhookRoute(request.hostId, request.token, request.routeId));
    case "webhook-unlink":
      return outcome(plane.disconnectWebhookRoute(request.hostId, request.token, request.routeId));
    case "clear-home":
      await env.DB.prepare("UPDATE remote_hosts SET ingress_signal_home = NULL WHERE host_id = ?")
        .bind(request.hostId)
        .run();
      return { ok: true as const, value: null };
    case "read-host":
      return {
        ok: true as const,
        value: await env.DB.prepare("SELECT signal_home, ingress_signal_home FROM remote_hosts WHERE host_id = ?")
          .bind(request.hostId)
          .first(),
      };
  }
}

function planeOf(env: ProbeEnv, database: D1Database, options: ProbeOptions): RemoteControlPlane {
  return new RemoteControlPlane(
    {
      DB: database,
      REMOTE_TICKET_PRIVATE_JWK: env.REMOTE_TICKET_PRIVATE_JWK,
      REMOTE_TICKET_PUBLIC_JWKS: env.REMOTE_TICKET_PUBLIC_JWKS,
      REMOTE_TICKET_KEY_ID: env.REMOTE_TICKET_KEY_ID,
      REMOTE_SIGNAL_URL: env.REMOTE_SIGNAL_URL,
      REMOTE_SIGNAL_HOMES: env.REMOTE_SIGNAL_HOMES,
      SIGNAL_ROUTE_CACHE: options.cache,
    },
    {
      schedule: () => undefined,
      fetch: async () => new Response("{}", { status: 200 }),
      hostState: null,
      hostCredentials: new HostCredentialCache(),
    },
  );
}

function hookedDatabase(env: ProbeEnv, counted: D1Database, { options, request }: ProbeCall): D1Database {
  const { staleSignalHome } = options;
  if (staleSignalHome !== undefined)
    return rowHookDatabase(counted, HOST_ROW_READ, async () => ({ signal_home: staleSignalHome }));
  if (request.op !== "route-target-during-move") return counted;
  const moving = planeOf(env, env.DB, options);
  return rowHookDatabase(counted, ROUTE_TARGET_READ, async () => {
    await Effect.runPromise(moving.issueIngressTickets(request.hostId, request.token, new Set(), "place"));
    return {};
  });
}

export default {
  async fetch(request: Request, env: ProbeEnv): Promise<Response> {
    const body = await request.json<ProbeCall>();
    const calls: D1Call[] = [];
    const count: D1Count = { rowsRead: 0 };
    const counted = countedDatabase(env.DB, calls, count, false);
    const result = await run(planeOf(env, hookedDatabase(env, counted, body), body.options), body.request, env);
    return Response.json({ ...result, d1: calls });
  },
};
