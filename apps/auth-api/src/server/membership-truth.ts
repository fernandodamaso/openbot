import { isAccountBookmark } from "@openbot/contracts/account-bookmark";
import type { RemoteMemberRole } from "@openbot/contracts/signal-protocol/ticket";
import { Effect, Option, Schema } from "effect";
import type { HostState } from "./host-state-object";
import type { HostTruthMemberRow, HostTruthMembersAnswer, HostTruthMembershipAnswer } from "./host-truth-object";
import { primaryD1 } from "./observed-d1";
import { locationTruthAnswerCache } from "./truth-answer-cache";
import { countTruthLater, type TruthCounterBindings } from "./truth-counters";

type MembershipTruthMode = "compare" | "read";

interface MembershipTruthBindings extends TruthCounterBindings {
  readonly DB: D1Database;
  readonly HOST_STATE?: DurableObjectNamespace<HostState> | undefined;
  readonly MEMBERSHIP_TRUTH_MODE?: string | undefined;
}

type ActiveMembership = { readonly membership_id: string; readonly role: RemoteMemberRole };

export type HostReadStart = D1SessionBookmark | "first-unconstrained" | null;

type MembershipTruthAnswer =
  | {
      readonly state: "valid";
      readonly membership: ActiveMembership | null;
      readonly hostReadStart: HostReadStart;
      readonly members: readonly HostTruthMemberRow[] | null;
    }
  | { readonly state: "unavailable" };

type MembersAnswer =
  | { readonly state: "valid"; readonly userIds: readonly string[]; readonly bookmark: string | null }
  | { readonly state: "unavailable" };

export type ListedMemberRow = HostTruthMemberRow & { readonly updated_at?: number };

interface ListedMembers {
  readonly copied: readonly HostTruthMemberRow[] | null;
  readonly listed: readonly HostTruthMemberRow[];
  readonly primary: Effect.Effect<readonly ListedMemberRow[] | null>;
}

export interface MembershipTruth {
  readonly mode: MembershipTruthMode;
  readonly compare: (hostId: string, userId: string, expected: ActiveMembership | null, now: number) => void;
  readonly read: (
    hostId: string,
    userId: string,
    now: number,
    fallback: "cache" | "none",
    rows?: "with-members",
  ) => Effect.Effect<MembershipTruthAnswer>;
  readonly compareRows: (hostId: string, userId: string, rows: ListedMembers, now: number) => void;
  readonly countRows: (from: "object" | "d1", now: number) => Effect.Effect<void>;
  readonly members: (hostId: string, now: number) => Effect.Effect<MembersAnswer>;
}

interface MembershipTruthOptions {
  readonly repair: (hostId: string, now: number) => Effect.Effect<void>;
  readonly schedule: ((work: Effect.Effect<void>) => void) | null;
}

type ObjectReply<Answer = HostTruthMembershipAnswer> = Answer | { readonly state: "slow" | "failed" };

type CompareKind =
  | "unsynced"
  | "stale"
  | "slow"
  | "failed"
  | "missing"
  | "missing.lag"
  | "missing.new"
  | "same"
  | "extra"
  | "extra.lag"
  | "extra.new"
  | "diff.id"
  | "diff.role";

interface PrimaryMembership {
  readonly membership_id: string;
  readonly role: RemoteMemberRole;
  readonly status: string;
  readonly updated_at: number;
}

const MEMBERSHIP_ANSWER_MAX_AGE_MS = 60_000;
const NEW_ROW_MS = 60_000;
const OBJECT_CALL_LIMIT = "2 seconds";

const UNAVAILABLE: MembershipTruthAnswer = { state: "unavailable" };

const decodeCached = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      state: Schema.Literal("valid"),
      membership: Schema.NullOr(
        Schema.Struct({ membership_id: Schema.String, role: Schema.Literals(["owner", "admin", "member"]) }),
      ),
    }),
  ),
);

const sharedCache = locationTruthAnswerCache();

function membershipTruthMode(value: string | undefined): MembershipTruthMode | null {
  const mode = value?.trim();
  return mode === "compare" || mode === "read" ? mode : null;
}

function objectCall<Answer>(call: () => Promise<Answer>): Effect.Effect<ObjectReply<Answer>> {
  return Effect.tryPromise(call).pipe(
    Effect.timeoutOrElse({
      duration: OBJECT_CALL_LIMIT,
      orElse: () => Effect.succeed<ObjectReply<Answer>>({ state: "slow" }),
    }),
    Effect.catch(() => Effect.succeed<ObjectReply<Answer>>({ state: "failed" })),
  );
}

function hostReadStart(reply: Extract<HostTruthMembershipAnswer, { state: "valid" }>): HostReadStart {
  if (reply.truth_source === "main") return "first-unconstrained";
  return isAccountBookmark(reply.host_bookmark) ? reply.host_bookmark : null;
}

function compareKind(reply: ObjectReply, expected: ActiveMembership | null): CompareKind {
  if (reply.state !== "valid" && reply.state !== "deleted") return reply.state;
  const found = reply.state === "valid" ? reply.membership : null;
  if (!found) return expected ? "missing" : "same";
  if (!expected) return "extra";
  if (found.membership_id !== expected.membership_id) return "diff.id";
  return found.role === expected.role ? "same" : "diff.role";
}

function primaryMembership(
  database: D1Database,
  hostId: string,
  userId: string,
): Effect.Effect<PrimaryMembership | null | undefined> {
  return Effect.tryPromise(() =>
    primaryD1(database)
      .prepare(
        "SELECT membership_id, role, status, updated_at FROM remote_memberships WHERE host_id = ? AND user_id = ? LIMIT 1",
      )
      .bind(hostId, userId)
      .first<PrimaryMembership>(),
  ).pipe(Effect.orElseSucceed(() => undefined));
}

function extraKind(reply: ObjectReply, row: PrimaryMembership | null | undefined, now: number): CompareKind {
  if (!row) return "extra";
  if (row.status === "active") {
    const kind = compareKind(reply, { membership_id: row.membership_id, role: row.role });
    return kind === "same" ? "extra.lag" : kind;
  }
  return now - row.updated_at < NEW_ROW_MS ? "extra.new" : "extra";
}

function missingKind(row: PrimaryMembership | null | undefined, now: number): CompareKind {
  if (row === undefined) return "missing";
  if (row?.status !== "active") return "missing.lag";
  return now - row.updated_at < NEW_ROW_MS ? "missing.new" : "missing";
}

const ROLE_ORDER: Readonly<Record<RemoteMemberRole, number>> = { owner: 0, admin: 1, member: 2 };

export function sortedMemberRows(rows: readonly HostTruthMemberRow[]): HostTruthMemberRow[] {
  return [...rows].sort(
    (left, right) => ROLE_ORDER[left.role] - ROLE_ORDER[right.role] || left.created_at - right.created_at,
  );
}

const COMPARED_FIELDS = ["user_id", "role", "status", "guest", "created_at"] as const;

function memberRowDifferences<Row extends HostTruthMemberRow>(
  copied: readonly HostTruthMemberRow[],
  listed: readonly Row[],
): { readonly kind: string; readonly row: Row | null }[] {
  const byId = new Map(copied.map((row) => [row.membership_id, row]));
  const differences: { readonly kind: string; readonly row: Row | null }[] = [];
  for (const row of listed) {
    const found = byId.get(row.membership_id);
    byId.delete(row.membership_id);
    if (!found) differences.push({ kind: "missing", row });
    else for (const field of COMPARED_FIELDS) if (found[field] !== row[field]) differences.push({ kind: field, row });
  }
  if (byId.size > 0) differences.push({ kind: "extra", row: null });
  return differences;
}

function confirmedRowKinds(
  copied: readonly HostTruthMemberRow[],
  primary: readonly ListedMemberRow[],
  now: number,
): string[] {
  const differences = memberRowDifferences(copied, primary);
  if (differences.length === 0) return ["lag"];
  const recent = differences.every(({ row }) => row?.updated_at !== undefined && now - row.updated_at < NEW_ROW_MS);
  return recent ? ["new"] : [...new Set(differences.map(({ kind }) => `diff.${kind}`))];
}

export function membershipTruth(
  bindings: MembershipTruthBindings,
  options: MembershipTruthOptions,
): MembershipTruth | null {
  const mode = membershipTruthMode(bindings.MEMBERSHIP_TRUTH_MODE);
  const namespace = bindings.HOST_STATE;
  if (!mode || !namespace) return null;
  const askObject = (hostId: string, userId: string) =>
    objectCall(async () => await namespace.get(namespace.idFromName(hostId)).readTruthMembership(userId));
  const askMemberRows = (hostId: string, userId: string) =>
    objectCall(async () => await namespace.get(namespace.idFromName(hostId)).readTruthMemberRows(userId));
  const askWithMembers = (hostId: string, userId: string) =>
    askMemberRows(hostId, userId).pipe(
      Effect.flatMap((reply) => (reply.state === "failed" ? askObject(hostId, userId) : Effect.succeed(reply))),
    );
  const askMembers = (hostId: string) =>
    objectCall<HostTruthMembersAnswer>(
      async () => await namespace.get(namespace.idFromName(hostId)).readTruthMembers(),
    );
  const later = (work: Effect.Effect<void>): Effect.Effect<void> => {
    if (!options.schedule) return work;
    options.schedule(work);
    return Effect.void;
  };
  const countAll = (kinds: readonly string[], now: number) =>
    later(
      countTruthLater(
        bindings,
        bindings.DB,
        "host",
        now,
        kinds.map((kind) => `membership.${kind}`),
      ),
    );
  const count = (kind: string, now: number) => countAll([kind], now);

  const compare = (hostId: string, userId: string, expected: ActiveMembership | null, now: number) => {
    options.schedule?.(
      askObject(hostId, userId).pipe(
        Effect.flatMap((reply) => {
          const kind = compareKind(reply, expected);
          if (kind !== "extra" && kind !== "missing") return Effect.succeed(kind);
          return primaryMembership(bindings.DB, hostId, userId).pipe(
            Effect.map((row) => (kind === "extra" ? extraKind(reply, row, now) : missingKind(row, now))),
          );
        }),
        Effect.flatMap((kind) => count(`compare.${kind}`, now)),
      ),
    );
  };

  const read = Effect.fn("MembershipTruth.read")(function* (
    hostId: string,
    userId: string,
    now: number,
    fallback: "cache" | "none",
    rows?: "with-members",
  ): Effect.fn.Return<MembershipTruthAnswer> {
    const key = `membership:${hostId}:${userId}`;
    const ask = rows ? askWithMembers(hostId, userId) : askObject(hostId, userId);
    const first = yield* ask;
    const reply =
      first.state === "unsynced" || first.state === "stale"
        ? yield* options.repair(hostId, now).pipe(Effect.andThen(ask))
        : first;
    if (reply.state === "valid" || reply.state === "deleted") {
      const membership = reply.state === "valid" ? reply.membership : null;
      yield* later(sharedCache.put(key, JSON.stringify({ state: "valid", membership }), now));
      yield* count("read.object", now);
      return {
        state: "valid",
        membership,
        hostReadStart: reply.state === "valid" ? hostReadStart(reply) : null,
        members: reply.state === "valid" ? (reply.members ?? null) : null,
      };
    }
    const cached = fallback === "cache" ? yield* sharedCache.get(key, now, MEMBERSHIP_ANSWER_MAX_AGE_MS) : null;
    const found = cached === null ? null : Option.getOrNull(decodeCached(cached));
    yield* count(found ? "read.cache" : "read.unavailable", now);
    return found ? { ...found, hostReadStart: null, members: null } : UNAVAILABLE;
  });

  const compareRows = (hostId: string, userId: string, rows: ListedMembers, now: number) => {
    options.schedule?.(
      Effect.gen(function* () {
        if (!rows.copied) return yield* count("rows.incomplete", now);
        if (memberRowDifferences(rows.copied, rows.listed).length === 0) return yield* count("rows.same", now);
        const primary = yield* rows.primary;
        const again = yield* askMemberRows(hostId, userId);
        const confirmed = again.state === "valid" ? again.members : null;
        if (!primary || !confirmed) return yield* count("rows.unconfirmed", now);
        yield* countAll(
          confirmedRowKinds(confirmed, primary, now).map((kind) => `rows.${kind}`),
          now,
        );
      }),
    );
  };

  const countRows = (from: "object" | "d1", now: number) => count(`rows.${from}`, now);

  const members = Effect.fn("MembershipTruth.members")(function* (
    hostId: string,
    now: number,
  ): Effect.fn.Return<MembersAnswer> {
    const first = yield* askMembers(hostId);
    const reply =
      first.state === "unsynced" || first.state === "stale"
        ? yield* options.repair(hostId, now).pipe(Effect.andThen(askMembers(hostId)))
        : first;
    if (reply.state === "valid") {
      yield* count("members.object", now);
      return { state: "valid", userIds: reply.user_ids, bookmark: reply.bookmark };
    }
    if (reply.state === "deleted") {
      yield* count("members.object", now);
      return { state: "valid", userIds: [], bookmark: null };
    }
    yield* count("members.unavailable", now);
    return { state: "unavailable" };
  });

  return { mode, compare, read, compareRows, countRows, members };
}
