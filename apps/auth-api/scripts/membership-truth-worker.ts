import type { RemoteMemberRole } from "@openbot/contracts/signal-protocol/ticket";
import { Effect } from "effect";
import { HostCredentialCache } from "../src/server/host-credential-cache";
import type {
  HostTruthHost,
  HostTruthMembership,
  HostTruthMembershipAnswer,
  HostTruthSnapshot,
} from "../src/server/host-truth-object";
import { type ListedMemberRow, membershipTruth } from "../src/server/membership-truth";
import { RemoteControlPlane, type RemoteFailure } from "../src/server/remote-control-plane";
import { flushTruthCounts } from "../src/server/truth-counters";
import type { AuthUser } from "../src/server/types";
import { controlPlaneOutcome } from "./control-plane-outcome";
import { countedDatabase, type D1Call, type D1Count, MeasuredHostState } from "./host-state-object-worker";

export interface ProbeObjectState {
  rowsWritten: number;
  membershipReads: number;
}

const OLD_MEMBERSHIP_TABLE = `CREATE TABLE truth_membership (membership_id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
  role TEXT NOT NULL, status TEXT NOT NULL, bookmark TEXT NOT NULL) WITHOUT ROWID`;

export class MembershipHostState extends MeasuredHostState {
  #membershipReads = 0;

  override readTruthMembership(userId: string): HostTruthMembershipAnswer {
    this.#membershipReads += 1;
    return super.readTruthMembership(userId);
  }

  override readTruthMemberRows(userId: string): HostTruthMembershipAnswer {
    this.#membershipReads += 1;
    return super.readTruthMemberRows(userId);
  }

  probeSync(snapshot: HostTruthSnapshot, oldTable: boolean): number {
    if (oldTable) this.ctx.storage.sql.exec(OLD_MEMBERSHIP_TABLE);
    const before = this.rowsWritten();
    this.syncTruth(snapshot);
    return this.rowsWritten() - before;
  }

  probeState(): ProbeObjectState {
    return {
      rowsWritten: this.rowsWritten(),
      membershipReads: this.#membershipReads,
    };
  }
}

export class OldMembershipHostState extends MembershipHostState {
  override readTruthMemberRows(): never {
    throw new TypeError("The RPC receiver does not implement the method.");
  }
}

export class DownMembershipHostState extends MembershipHostState {
  override readTruthMembership(): never {
    throw new Error("host state unavailable");
  }

  override readTruthMemberRows(): never {
    throw new Error("host state unavailable");
  }

  override syncTruth(): never {
    throw new Error("host state unavailable");
  }

  override markTruthStale(): never {
    throw new Error("host state unavailable");
  }
}

interface ProbeEnv {
  DB: D1Database;
  HOST_STATE: DurableObjectNamespace<MembershipHostState>;
  DOWN_HOST_STATE: DurableObjectNamespace<DownMembershipHostState>;
  OLD_HOST_STATE: DurableObjectNamespace<OldMembershipHostState>;
  REMOTE_TICKET_PRIVATE_JWK: string;
  REMOTE_TICKET_PUBLIC_JWKS: string;
  REMOTE_TICKET_KEY_ID: string;
}

export interface ProbeOptions {
  mode: "off" | "compare" | "read";
  object: "object" | "down" | "old";
  cuts?: "member-rows" | "member-rows-compare";
  clockOffsetMs?: number;
}

export type ProbeRequest = ProbeOperation & { copiedFor?: { hostId: string; userId: string } };

type ProbeOperation =
  | { op: "list-members"; userId: string; hostId: string }
  | { op: "list-invites"; userId: string; hostId: string }
  | { op: "assert-owner"; userId: string; hostId: string }
  | { op: "change"; actor: string; hostId: string; membershipId: string; role?: "admin" | "member"; revoke?: boolean }
  | { op: "invite"; userId: string; hostId: string }
  | { op: "accept"; userId: string; token: string }
  | { op: "delete-host"; userId: string; hostId: string }
  | { op: "set-role-d1"; membershipId: string; role: RemoteMemberRole }
  | { op: "revoke-d1"; membershipId: string; revokedAt: number }
  | { op: "add-d1"; hostId: string; userId: string; updatedAt: number }
  | { op: "object"; hostId: string }
  | { op: "sync"; hostId: string; dates: boolean; oldTable?: boolean }
  | { op: "listed"; hostId: string; members: number }
  | { op: "compare-rows"; hostId: string; userId: string; primary: "rows" | "failed" }
  | { op: "flush-counts" };

function user(id: string): AuthUser {
  return { id, email: `${id}@example.test`, name: id, avatarUrl: null, analyticsEnabled: null, chatColor: null };
}

async function done<A>(operation: Effect.Effect<A, RemoteFailure | object>) {
  const result = await controlPlaneOutcome(operation);
  return result.ok ? { ok: true } : result;
}

function namespace(env: ProbeEnv, options: ProbeOptions): DurableObjectNamespace<MembershipHostState> {
  if (options.object === "old") return env.OLD_HOST_STATE;
  return options.object === "down" ? env.DOWN_HOST_STATE : env.HOST_STATE;
}

async function snapshotOf(env: ProbeEnv, hostId: string, dates: boolean): Promise<HostTruthSnapshot> {
  const session = env.DB.withSession("first-primary");
  const host = await session
    .prepare(
      "SELECT owner_user_id, auth_epoch, machine_token_hash, device_public_key, signal_home FROM remote_hosts WHERE host_id = ?",
    )
    .bind(hostId)
    .first<HostTruthHost>();
  const { results } = await session
    .prepare(
      `SELECT membership_id, user_id, role, status${dates ? ", created_at, guest" : ""} FROM remote_memberships WHERE host_id = ?`,
    )
    .bind(hostId)
    .all<HostTruthMembership>();
  return { bookmark: session.getBookmark() ?? "", host, memberships: results, sessions: [] };
}

const manyMembers = (hostId: string, count: number): HostTruthMembership[] =>
  Array.from({ length: count }, (_, index) => ({
    membership_id: `${hostId}:${index}`,
    user_id: `user-${index}`,
    role: index === 0 ? "owner" : "member",
    status: "active",
    created_at: index + 1,
    guest: 0,
  }));

async function run(
  plane: RemoteControlPlane,
  request: ProbeRequest,
  env: ProbeEnv,
  now: number,
  schedule: (effect: Effect.Effect<void, RemoteFailure>) => void,
) {
  switch (request.op) {
    case "list-members": {
      const result = await controlPlaneOutcome(plane.listMembers(request.userId, request.hostId));
      return result.ok ? { ok: true, members: result.value } : result;
    }
    case "list-invites":
      return done(plane.listInvites(request.userId, request.hostId));
    case "assert-owner":
      return done(plane.assertHostOwner(request.userId, request.hostId));
    case "change":
      return done(
        plane.changeMembership(request.actor, {
          hostId: request.hostId,
          membershipId: request.membershipId,
          ...(request.role ? { role: request.role } : {}),
          ...(request.revoke ? { revoke: true } : {}),
        }),
      );
    case "invite": {
      const result = await controlPlaneOutcome(
        plane.createInvite(user(request.userId), { hostId: request.hostId, role: "member" }),
      );
      return result.ok ? { ok: true, token: result.value.token } : result;
    }
    case "accept":
      return done(plane.acceptInvite(user(request.userId), request.token));
    case "delete-host":
      return done(plane.deleteHost(request.userId, request.hostId));
    case "set-role-d1":
      await env.DB.prepare("UPDATE remote_memberships SET role = ? WHERE membership_id = ?")
        .bind(request.role, request.membershipId)
        .run();
      return { ok: true };
    case "revoke-d1":
      await env.DB.prepare(
        "UPDATE remote_memberships SET status = 'revoked', removed_at = ?1, updated_at = ?1 WHERE membership_id = ?2",
      )
        .bind(request.revokedAt, request.membershipId)
        .run();
      return { ok: true };
    case "add-d1":
      await env.DB.prepare(
        "INSERT INTO remote_memberships(membership_id, host_id, user_id, role, status, created_at, updated_at) VALUES (?1, ?2, ?3, 'member', 'active', ?4, ?4) ON CONFLICT(membership_id) DO UPDATE SET status = 'active', removed_at = NULL, updated_at = excluded.updated_at",
      )
        .bind(`${request.hostId}:${request.userId}`, request.hostId, request.userId, request.updatedAt)
        .run();
      return { ok: true };
    case "object":
      return {
        ok: true,
        object: await env.HOST_STATE.get(env.HOST_STATE.idFromName(request.hostId)).probeState(),
      };
    case "sync": {
      const snapshot = await snapshotOf(env, request.hostId, request.dates);
      const stub = env.HOST_STATE.get(env.HOST_STATE.idFromName(request.hostId));
      return { ok: true, rowsWritten: await stub.probeSync(snapshot, request.oldTable ?? false) };
    }
    case "listed": {
      const snapshot = await snapshotOf(env, "h-read", true);
      const stub = env.HOST_STATE.get(env.HOST_STATE.idFromName(request.hostId));
      const memberships = manyMembers(request.hostId, request.members);
      const rowsWritten = await stub.probeSync({ ...snapshot, memberships }, false);
      const answer = await stub.readTruthMemberRows("user-0");
      return { ok: true, rowsWritten, listed: answer.state === "valid" ? (answer.members?.length ?? null) : null };
    }
    case "compare-rows": {
      const truth = membershipTruth(
        { DB: env.DB, HOST_STATE: env.HOST_STATE, MEMBERSHIP_TRUTH_MODE: "read" },
        { schedule, repair: () => Effect.void },
      );
      const { results } = await env.DB.prepare(
        "SELECT membership_id, user_id, role, status, guest, created_at, updated_at FROM remote_memberships WHERE host_id = ?",
      )
        .bind(request.hostId)
        .all<ListedMemberRow>();
      truth?.compareRows(
        request.hostId,
        request.userId,
        { copied: results, listed: [], primary: Effect.succeed(request.primary === "rows" ? results : null) },
        now,
      );
      return { ok: truth !== null };
    }
    case "flush-counts": {
      await Effect.runPromise(flushTruthCounts({}, env.DB, now));
      const rows = await env.DB.prepare(
        "SELECT kind, sum(count) AS count FROM host_truth_differences WHERE kind LIKE 'membership.%' GROUP BY kind",
      ).all<{ kind: string; count: number }>();
      return { ok: true, counts: Object.fromEntries(rows.results.map((row) => [row.kind, row.count])) };
    }
  }
}

export default {
  async fetch(request: Request, env: ProbeEnv): Promise<Response> {
    const body = await request.json<{ options: ProbeOptions; request: ProbeRequest }>();
    const calls: D1Call[] = [];
    const count: D1Count = { rowsRead: 0 };
    const database = countedDatabase(env.DB, calls, count, false);
    const scheduled: Effect.Effect<void, RemoteFailure>[] = [];
    const offset = body.options.clockOffsetMs ?? 0;
    const now = () => Date.now() + offset;
    const plane = new RemoteControlPlane(
      {
        DB: database,
        REMOTE_TICKET_PRIVATE_JWK: env.REMOTE_TICKET_PRIVATE_JWK,
        REMOTE_TICKET_PUBLIC_JWKS: env.REMOTE_TICKET_PUBLIC_JWKS,
        REMOTE_TICKET_KEY_ID: env.REMOTE_TICKET_KEY_ID,
        REMOTE_SIGNAL_URL: "wss://signal.probe.test",
        HOST_STATE: namespace(env, body.options),
        HOST_STATE_MODE: "off",
        HOST_TRUTH_MODE: "compare",
        HOST_TRUTH_SOURCE: "d1",
        TICKET_TRUTH_MODE: "off",
        SESSION_TRUTH_MODE: "off",
        MEMBERSHIP_TRUTH_MODE: body.options.mode,
        TRUTH_ADD_BACK_CUTS: body.options.cuts ?? "off",
      },
      {
        now,
        schedule: (effect) => {
          scheduled.push(effect);
        },
        fetch: async () => new Response(null, { status: 200 }),
        hostState: null,
        hostCredentials: new HostCredentialCache(),
      },
    );
    const result = await run(plane, body.request, env, now(), (effect) => {
      scheduled.push(effect);
    });
    const foreground = calls.splice(0);
    const copiedFor = body.request.copiedFor;
    const copied = copiedFor
      ? await env.HOST_STATE.get(env.HOST_STATE.idFromName(copiedFor.hostId)).readTruthMembership(copiedFor.userId)
      : undefined;
    for (let effect = scheduled.shift(); effect; effect = scheduled.shift()) {
      await Effect.runPromise(Effect.exit(effect));
    }
    return Response.json({ ...result, copied, d1: foreground, background: calls });
  },
};
