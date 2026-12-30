import { ACCOUNT_BOOKMARK_HEADER } from "@openbot/contracts/account-bookmark";
import type { AccountLiveTopic } from "@openbot/contracts/account-live";
import {
  AUTH_EVENT_STORE_HEADER,
  AUTH_EVENT_STORE_VERSION,
  AUTH_EVENT_STORED_HEADER,
} from "@openbot/contracts/signal-protocol/auth-events";
import { Effect } from "effect";
import { decodeJwt } from "jose";
import { NO_ACCOUNT_ANALYTICS } from "../src/server/account-analytics";
import { withAccountLiveCredits } from "../src/server/account-live";
import { ACTIVITY_COPY_GAP_MS, type ActivityRow } from "../src/server/activity-truth";
import { REMOTE_AUTH_EVENT_DELIVERED } from "../src/server/auth-event-push";
import { billingD1 } from "../src/server/billing-d1";
import { ownerLicenseForHost } from "../src/server/billing-entitlement";
import { CreditGrants } from "../src/server/credit-grants";
import { CreditMediaService } from "../src/server/credit-media-service";
import { D1AuthRepository } from "../src/server/d1-auth-repository";
import { withD1RequestSession } from "../src/server/d1-request-session";
import { forgetD1SplitTruth } from "../src/server/d1-split-route";
import { HostCopySink } from "../src/server/host-copy-sink-object";
import { hostCopySinkName } from "../src/server/host-copy-sink-shard";
import { HostCredentialCache } from "../src/server/host-credential-cache";
import { type HostTruthBindings, hostTruthOwnerReader, hostTruthReachableReader } from "../src/server/host-truth";
import type {
  HostTruthAnswer,
  HostTruthHostSessionsAnswer,
  HostTruthMembersAnswer,
  HostTruthOutboxRow,
  HostTruthPending,
  HostTruthSessionAnswer,
} from "../src/server/host-truth-object";
import { flushHostTruthOutbox, type HostTruthSource, type OutboxFlush } from "../src/server/host-truth-outbox";
import type { HostTruthSourceBindings } from "../src/server/host-truth-source";
import { RemoteControlPlane, type RemoteFailure, type RemoteResumeClaims } from "../src/server/remote-control-plane";
import { forgetIsolateSessionTokenOwners } from "../src/server/session-directory";
import { type SessionTruthBindings, sessionTruth, syncSessionTruthUsers } from "../src/server/session-truth";
import { type TruthAddBackCutBindings, truthAddBackCuts } from "../src/server/truth-add-back-cuts";
import type { WorkerBindings } from "../src/server/types";
import { controlPlaneOutcome } from "./control-plane-outcome";
import { countedNamespace } from "./counted-bindings";
import { countedDatabase, type D1Call, type D1Count, MeasuredHostState } from "./host-state-object-worker";
import { MeasuredAccountLive } from "./measured-account-live";

const SOURCE_KEY = "probe:truth-source";
const FAST_OUTBOX_GAP_MS = 1_000;
const PROBE_COPY_WINDOW_MS = 500;
const PROBE_WEBHOOK_URL = "https://signal.probe.test/v1/auth-events";
const PROBE_SIGNAL_HOMES = "probe-home=wss://home.signal.probe.test";
const PROBE_MULTI_SIGNAL_HOMES = "probe-home=wss://home.signal.probe.test,probe-other=wss://other.signal.probe.test";
const ELSEWHERE_EXPIRES_AT = 4_102_444_800_000;
const TRUTH_READS_KEY = "probe:truth-reads";

export interface ProbeObjectState {
  pending: HostTruthPending;
  alarmAt: number | null;
  rowsWritten: number;
  staleAt: number | null;
  sessions: string[];
  truthReads: number;
}

type BatchTarget = Pick<D1Database, "batch">;

function databaseWithBatch(
  database: D1Database,
  batch: <T>(target: BatchTarget, statements: D1PreparedStatement[]) => Promise<D1Result<T>[]>,
): D1Database {
  return {
    prepare: (sql) => database.prepare(sql),
    batch: (statements) => batch(database, statements),
    exec: (sql) => database.exec(sql),
    withSession: (constraint) => {
      const session = database.withSession(constraint);
      return {
        prepare: (sql) => session.prepare(sql),
        batch: (statements) => batch(session, statements),
        getBookmark: () => session.getBookmark(),
      };
    },
    dump: () => database.dump(),
  };
}

function batchCountingDatabase(database: D1Database, batches: number[], failBatch: number | null): D1Database {
  return databaseWithBatch(database, (target, statements) => {
    batches.push(statements.length);
    if (failBatch !== null && batches.length === failBatch) return Promise.reject(new Error("probe batch failed"));
    return target.batch(statements);
  });
}

function racingDatabase(database: D1Database, race: readonly ProbeRaceStep[]): D1Database {
  let pending = race.length > 0;
  return databaseWithBatch(database, async (target, statements) => {
    if (pending) {
      pending = false;
      await database.batch(race.map((step) => database.prepare(step.sql).bind(...step.binds)));
    }
    return target.batch(statements);
  });
}

export interface ProbeFlush {
  pending: HostTruthPending;
  batches: number[];
  rowsWritten: number;
}

export class SourceHostState extends MeasuredHostState {
  readonly #batches: number[];
  #alarmCopy = false;

  constructor(ctx: DurableObjectState, env: ConstructorParameters<typeof MeasuredHostState>[1]) {
    const batches: number[] = [];
    super(ctx, { ...env, DB: batchCountingDatabase(env.DB, batches, null) });
    this.#batches = batches;
  }

  protected override outboxGapMs(): number {
    return this.#alarmCopy ? 0 : super.outboxGapMs();
  }

  #truthReads(): number {
    return this.ctx.storage.kv.get<number>(TRUTH_READS_KEY) ?? 0;
  }

  override async readTruth(): Promise<HostTruthAnswer> {
    this.ctx.storage.kv.put(TRUTH_READS_KEY, this.#truthReads() + 1);
    return super.readTruth();
  }

  async probeAlarmCopy(): Promise<ProbeFlush> {
    this.#batches.splice(0);
    const before = this.rowsWritten();
    this.#alarmCopy = true;
    try {
      await this.alarm();
    } finally {
      this.#alarmCopy = false;
    }
    return { pending: this.pendingTruth(), batches: this.#batches.splice(0), rowsWritten: this.rowsWritten() - before };
  }

  async probeFlush(): Promise<ProbeFlush> {
    this.#batches.splice(0);
    const before = this.rowsWritten();
    const pending = await this.flushTruth();
    return { pending, batches: this.#batches.splice(0), rowsWritten: this.rowsWritten() - before };
  }

  async probeState(): Promise<ProbeObjectState> {
    const truth = this.truthCopy();
    return {
      pending: this.pendingTruth(),
      alarmAt: await this.ctx.storage.getAlarm(),
      rowsWritten: this.rowsWritten(),
      staleAt: truth.stale_at,
      sessions: truth.sessions.map((session) => session.session_id),
      truthReads: this.#truthReads(),
    };
  }
}

export class FastOutboxHostState extends SourceHostState {
  protected override outboxGapMs(): number {
    return FAST_OUTBOX_GAP_MS;
  }
}

export class SwitchHostState extends SourceHostState {
  protected override truthSource(): HostTruthSource {
    const source = this.ctx.storage.kv.get<HostTruthSource>(SOURCE_KEY);
    return source ?? "object";
  }

  useSource(source: HostTruthSource): void {
    this.ctx.storage.kv.put(SOURCE_KEY, source);
  }
}

export class DownHostState extends SourceHostState {
  override async readTruth(): Promise<HostTruthAnswer> {
    throw new Error("host state unavailable");
  }

  override async readTruthSession(): Promise<HostTruthSessionAnswer> {
    throw new Error("host state unavailable");
  }

  override async readTruthHostSessions(): Promise<HostTruthHostSessionsAnswer> {
    throw new Error("host state unavailable");
  }

  override syncTruth(): never {
    throw new Error("host state unavailable");
  }

  override readTruthMembers(): HostTruthMembersAnswer {
    throw new Error("host state unavailable");
  }
}

export class OldHostState extends SourceHostState {}
Object.defineProperty(OldHostState.prototype, "readTruthHostSessions", { value: undefined });

const MISSING_JOINED_READ = {
  name: "readTruthHostSessions",
  error: 'The RPC receiver does not implement the method "readTruthHostSessions".',
};
const objectCalls: string[] = [];
const accountCalls: string[] = [];
const countedNamespaces = new Map<string, DurableObjectNamespace<SourceHostState>>();

function rememberedNamespace(
  key: string,
  namespace: DurableObjectNamespace<SourceHostState>,
  hidden: boolean,
): DurableObjectNamespace<SourceHostState> {
  const known = countedNamespaces.get(key);
  if (known) return known;
  const counted = countedNamespace(
    namespace,
    (method) => objectCalls.push(method),
    hidden ? MISSING_JOINED_READ : undefined,
  );
  countedNamespaces.set(key, counted);
  return counted;
}

export class ProbeHostCopySink extends HostCopySink {
  readonly #batches: number[];
  #lateByMs = 0;
  #lateCopy: Promise<boolean> | null = null;

  constructor(ctx: DurableObjectState, env: WorkerBindings) {
    const batches: number[] = [];
    super(ctx, { ...env, DB: batchCountingDatabase(env.DB, batches, null) });
    this.#batches = batches;
  }

  protected override windowMs(): number {
    return PROBE_COPY_WINDOW_MS;
  }

  override activity(rows: readonly ActivityRow[]): Promise<boolean> {
    if (this.#lateByMs === 0) return super.activity(rows);
    const wait = this.#lateByMs;
    this.#lateByMs = 0;
    this.#lateCopy = new Promise((resolve) => setTimeout(resolve, wait)).then(() => super.activity(rows));
    return this.#lateCopy;
  }

  probeLateActivity(lateByMs: number): void {
    this.#lateByMs = lateByMs;
  }

  async probeLateCopy(): Promise<boolean | null> {
    return await this.#lateCopy;
  }

  probeBatches(): number[] {
    return this.#batches.splice(0);
  }
}

export interface ProbeActivityCopy {
  batches: number[];
  queued: number;
  alarmAt: number | null;
}

export class ProbeAccountLive extends MeasuredAccountLive {
  readonly #batches: number[];
  readonly #changes: ProbeAccountChange[] = [];

  constructor(ctx: DurableObjectState, env: WorkerBindings) {
    const batches: number[] = [];
    super(ctx, { ...env, DB: batchCountingDatabase(env.DB, batches, null) });
    this.#batches = batches;
  }

  #queuedActivity(): number {
    const sql = this.ctx.storage.sql;
    const table = sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'truth_activity'").toArray();
    if (table.length === 0) return 0;
    return sql.exec<{ queued: number }>("SELECT COUNT(*) AS queued FROM truth_activity").one().queued;
  }

  override changed(topics: readonly AccountLiveTopic[], bookmark: string | null): number {
    this.#changes.push({ topics: [...topics], bookmark });
    return super.changed(topics, bookmark);
  }

  probeChanges(): ProbeAccountChange[] {
    return this.#changes.splice(0);
  }

  async probeCopyActivity(): Promise<ProbeActivityCopy> {
    this.#batches.splice(0);
    if (this.#queuedActivity() > 0) {
      this.ctx.storage.sql.exec("UPDATE truth_activity SET queued_at = queued_at - ?", ACTIVITY_COPY_GAP_MS + 60_000);
      await this.alarm();
    }
    return {
      batches: this.#batches.splice(0),
      queued: this.#queuedActivity(),
      alarmAt: await this.ctx.storage.getAlarm(),
    };
  }
}

type ProbeObject = "object" | "fast" | "switch" | "down" | "old";

interface ProbeEnv {
  DB: D1Database;
  BILLING_DB?: D1Database;
  HOST_STATE: DurableObjectNamespace<SourceHostState>;
  FAST_HOST_STATE: DurableObjectNamespace<FastOutboxHostState>;
  SWITCH_HOST_STATE: DurableObjectNamespace<SwitchHostState>;
  DOWN_HOST_STATE: DurableObjectNamespace<DownHostState>;
  OLD_HOST_STATE: DurableObjectNamespace<OldHostState>;
  ACCOUNT_LIVE: DurableObjectNamespace<ProbeAccountLive>;
  HOST_COPY_SINK: DurableObjectNamespace<ProbeHostCopySink>;
  REMOTE_TICKET_PRIVATE_JWK: string;
  REMOTE_TICKET_PUBLIC_JWKS: string;
  REMOTE_TICKET_KEY_ID: string;
  TRUTH_ADD_BACK_CUTS?: string;
}

export type ProbeRequest =
  | { op: "start"; userId: string; hostId: string; authSessionHash: string }
  | { op: "start-elsewhere"; userId: string; hostId: string; authSessionHash: string }
  | { op: "ticket"; sessionId: string; authSessionHash: string }
  | { op: "end"; userId: string; sessionId: string; authSessionHash: string }
  | { op: "host"; hostId: string; token: string }
  | { op: "credential"; hostId: string; token: string }
  | { op: "host-ticket"; hostId: string; token: string }
  | { op: "peer-ticket"; hostId: string; token: string; targetHostId: string; bookmark: boolean }
  | { op: "revoke-host"; hostId: string; token: string }
  | { op: "object"; hostId: string }
  | { op: "flush"; hostId: string }
  | { op: "flush-counted"; hostId: string }
  | { op: "flush-retry"; rows: HostTruthOutboxRow[]; now: number }
  | { op: "use-source"; hostId: string; source: HostTruthSource }
  | { op: "d1-sessions"; hostId: string }
  | { op: "revoke-sign-in"; userId: string }
  | { op: "expire-sign-in"; userId: string; expiresAt: number }
  | { op: "remove-member"; hostId: string; membershipId: string }
  | { op: "delete-host"; hostId: string }
  | { op: "d1-events"; hostId: string }
  | { op: "alarm-copy"; hostIds: string[] }
  | { op: "activity-copy"; userIds: string[]; usedAt: number }
  | { op: "late-activity-sink"; userId: string; lateByMs: number }
  | { op: "late-activity-copy"; userId: string }
  | { op: "d1"; sql: string; binds: (string | number)[] }
  | { op: "forget-owners" }
  | { op: "revoke-account-session"; userId: string }
  | { op: "hide-host"; userId: string; hostId: string; hidden: boolean }
  | { op: "d1-notices"; userId: string }
  | {
      op: "register";
      hostId: string;
      name: string;
      userId?: string;
      rotate?: boolean;
      race?: ProbeRaceStep[];
    }
  | { op: "plan-changed"; hostId: string }
  | { op: "sink-names"; keys: string[] }
  | { op: "credit-change"; userId: string; billing: ProbeBillingTruth }
  | { op: "account-changes"; userId: string }
  | { op: "ingress-tickets"; hostId: string; token: string; bookmark: boolean }
  | {
      op: "host-session";
      hostId: string;
      token: string;
      sessionId: string;
      path: "joined" | "split";
      revokeBetween?: string;
    }
  | { op: "validate-batch"; hostIds: string[]; sessions: ProbeClaimSession[] }
  | { op: "mobile-devices"; userId: string; hostId: string }
  | { op: "homed-elsewhere"; signalId: string; hostIds: string[] }
  | { op: "host-ticket-signal"; hostId: string; token: string }
  | { op: "owner-license"; hostId: string }
  | { op: "credit-media-balance"; serverId: string }
  | { op: "credit-grants-expire" };

export interface ProbeClaimSession {
  hostId: string;
  sessionId: string;
}

export type ProbeBillingTruth = "main" | "settled" | "held";

export interface ProbeRaceStep {
  sql: string;
  binds: (string | number)[];
}

export interface ProbeAccountChange {
  topics: AccountLiveTopic[];
  bookmark: string | null;
}

export interface ProbeOptions {
  source: string;
  object: ProbeObject;
  clockOffsetMs?: number;
  sessions?: "object";
  signal?: "stored" | "down";
  authEventPush?: "on";
  memberships?: "read";
  hostListCopy?: "on";
  signalHomes?: "on" | "multi";
  laggingReplica?: "on";
  joined?: "hidden";
  localCache?: "on";
  absenceCache?: "on";
  cuts?: string;
}

export interface ProbeIngress {
  signalUrl: string;
  webhookRoutes: string[];
}

export interface ProbeAlarmCopy {
  hosts: ProbeFlush[];
  sink: number[];
}

export interface ProbeActivity {
  touches: string[];
  objects: ProbeActivityCopy[];
  sink: number[];
}

export interface ProbeNotice {
  attempts: number;
  retry: boolean;
}

export interface SignalCall {
  type: string;
  userId: string | null;
  store: boolean;
}

const ENDED_EVENTS = `SELECT json_extract(payload, '$.sessionId') AS session_id FROM remote_auth_events
  WHERE json_extract(payload, '$.type') = 'remote-session-ended' AND json_extract(payload, '$.hostId') = ?
  ORDER BY created_at, event_id`;

async function endedEvents(database: D1Database, hostId: string): Promise<string[]> {
  const rows = await database.prepare(ENDED_EVENTS).bind(hostId).all<{ session_id: string }>();
  return rows.results.map((row) => row.session_id);
}

export interface D1Session {
  session_id: string;
  ended_at: number | null;
}

function binding(env: ProbeEnv, object: ProbeObject): DurableObjectNamespace<SourceHostState> {
  if (object === "fast") return env.FAST_HOST_STATE;
  if (object === "switch") return env.SWITCH_HOST_STATE;
  if (object === "down") return env.DOWN_HOST_STATE;
  if (object === "old") return env.OLD_HOST_STATE;
  return env.HOST_STATE;
}

interface ProbeContext {
  bindings: SessionTruthBindings & HostTruthBindings & HostTruthSourceBindings & TruthAddBackCutBindings;
  schedule: (effect: Effect.Effect<void>) => void;
  now: () => number;
}

function activitySink(env: ProbeEnv, userId: string): DurableObjectStub<ProbeHostCopySink> {
  return env.HOST_COPY_SINK.get(env.HOST_COPY_SINK.idFromName(hostCopySinkName(`auth-${userId}`)));
}

async function sinkBatches(env: ProbeEnv, keys: readonly string[]): Promise<number[]> {
  const names = [...new Set(keys.map(hostCopySinkName))];
  const batches = await Promise.all(
    names.map((name) => env.HOST_COPY_SINK.get(env.HOST_COPY_SINK.idFromName(name)).probeBatches()),
  );
  return batches.flat();
}

async function setBillingTruth(billing: D1Database, truth: ProbeBillingTruth): Promise<void> {
  await billing
    .prepare(
      "UPDATE billing_d1_state SET truth = ?, closed = 0, reverse = 1, hold = ?, updated_at = 1, synced_at = 1 WHERE id = 1",
    )
    .bind(truth === "main" ? "main" : "billing", truth === "held" ? "probe-hold" : null)
    .run();
  forgetD1SplitTruth(billing);
}

async function creditChange(
  request: Extract<ProbeRequest, { op: "credit-change" }>,
  env: ProbeEnv,
  context: ProbeContext,
) {
  const billing = env.BILLING_DB;
  if (!billing) throw new Error("billing database unavailable");
  await setBillingTruth(billing, request.billing);
  const database = context.bindings.DB;
  await billingD1({ DB: database, BILLING_DB: billing, BILLING_D1_MODE: "write" })
    .prepare("SELECT COUNT(*) AS rows FROM credit_ledger WHERE user_id = ?")
    .bind(request.userId)
    .first();
  const credits = withAccountLiveCredits(
    NO_ACCOUNT_ANALYTICS,
    {
      DB: database,
      BILLING_DB: billing,
      ACCOUNT_LIVE: env.ACCOUNT_LIVE,
      ...(env.TRUTH_ADD_BACK_CUTS === undefined ? {} : { TRUTH_ADD_BACK_CUTS: env.TRUTH_ADD_BACK_CUTS }),
    },
    context.schedule,
  );
  credits.track(request.userId, { name: "credit_action", action: "purchased", wallet: "personal", credits: 100 });
  return { ok: true as const };
}

async function accountChanges(env: ProbeEnv, userId: string): Promise<ProbeAccountChange[]> {
  return env.ACCOUNT_LIVE.get(env.ACCOUNT_LIVE.idFromName(userId)).probeChanges();
}

const NOTICES = `SELECT attempts, next_attempt_at FROM remote_auth_events
  WHERE json_extract(payload, '$.type') = 'account-servers-changed' AND json_extract(payload, '$.userId') = ?
  ORDER BY created_at, event_id`;

async function probeBookmark(env: ProbeEnv): Promise<string | null> {
  const session = env.DB.withSession("first-primary");
  await session.prepare("SELECT 1").first();
  return session.getBookmark();
}

function probeUser(userId: string) {
  return {
    id: userId,
    email: `${userId}@example.test`,
    name: userId,
    avatarUrl: null,
    analyticsEnabled: null,
    chatColor: null,
  };
}

async function issueWebhookTicket(plane: RemoteControlPlane, hostId: string, token: string) {
  const issued = await controlPlaneOutcome(
    plane.issueIngressTickets(hostId, token, new Set(["webhook"] as const), "place"),
  );
  if (!issued.ok) return issued;
  const ingress: ProbeIngress = {
    signalUrl: issued.value.signalUrl,
    webhookRoutes: issued.value.routes.webhook?.routes ?? [],
  };
  return { ok: true as const, ingress };
}

const CLAIM_EXPIRES_AT_S = Math.floor(ELSEWHERE_EXPIRES_AT / 1_000);

function hostClaims(hostId: string): RemoteResumeClaims {
  return {
    sessionId: `host-${hostId}`,
    hostId,
    userId: "owner",
    membershipId: `${hostId}:host`,
    role: "host",
    authEpoch: 1,
    sessionExpiresAt: CLAIM_EXPIRES_AT_S,
  };
}

async function sessionClaims(
  namespace: DurableObjectNamespace<SourceHostState>,
  claim: ProbeClaimSession,
  now: number,
): Promise<RemoteResumeClaims> {
  const answer = await namespace.get(namespace.idFromName(claim.hostId)).readTruthSession(claim.sessionId, now);
  const session = answer.state === "valid" ? answer.session : null;
  return {
    sessionId: claim.sessionId,
    hostId: claim.hostId,
    userId: session?.user_id ?? "a",
    membershipId: session?.membership_id ?? `${claim.hostId}:a`,
    role: session?.role ?? "member",
    authEpoch: session?.auth_epoch ?? 1,
    sessionExpiresAt: session ? Math.floor(session.expires_at / 1_000) : CLAIM_EXPIRES_AT_S,
  };
}

async function revokeAccountSession(context: ProbeContext, userId: string): Promise<boolean> {
  const truth = sessionTruth(context.bindings, context.schedule, context.now);
  const repository = new D1AuthRepository(context.bindings.DB, { sessionTruth: truth });
  const revoked = await Effect.runPromise(
    Effect.result(repository.revokeAccountSession(userId, `auth-${userId}`, context.now())),
  );
  return revoked._tag === "Success" && revoked.success;
}

async function hostSession(
  plane: RemoteControlPlane,
  request: Extract<ProbeRequest, { op: "host-session" }>,
  context: ProbeContext,
) {
  const checked = await controlPlaneOutcome(
    request.path === "split"
      ? plane
          .assertHostCredential(request.hostId, request.token)
          .pipe(Effect.as(plane.sessionOpen(request.hostId, request.sessionId)))
      : plane.checkHostSession(request.hostId, request.token, request.sessionId),
  );
  if (!checked.ok) return checked;
  const revoked = request.revokeBetween ? await revokeAccountSession(context, request.revokeBetween) : null;
  const open = await controlPlaneOutcome(checked.value);
  return open.ok ? { ok: true, open: open.value, revoked } : open;
}

async function run(
  plane: RemoteControlPlane,
  request: ProbeRequest,
  env: ProbeEnv,
  options: ProbeOptions,
  context: ProbeContext,
) {
  const namespace = binding(env, options.object);
  const stub = (hostId: string) => namespace.get(namespace.idFromName(hostId));
  switch (request.op) {
    case "start": {
      const result = await controlPlaneOutcome(
        plane.startSession(request.userId, request.hostId, request.authSessionHash),
      );
      return result.ok ? { ok: true, sessionId: result.value.sessionId } : result;
    }
    case "start-elsewhere": {
      const started = await stub(request.hostId).startTruthSession({
        host_id: request.hostId,
        session_id: crypto.randomUUID(),
        user_id: request.userId,
        auth_session_hash: request.authSessionHash,
        expires_at: ELSEWHERE_EXPIRES_AT,
        roles: ["owner", "admin", "member"],
        now: Date.now(),
      });
      return started.state === "valid"
        ? { ok: true, sessionId: started.session_id }
        : { ok: false, code: started.state };
    }
    case "ticket": {
      const signedIn = await controlPlaneOutcome(
        plane.findSignedInSession({
          authSessionHash: request.authSessionHash,
          sessionId: request.sessionId,
          boundToAuthSession: false,
        }),
      );
      if (!signedIn.ok) return signedIn;
      if (!signedIn.value) return { ok: false, code: "unauthorized" };
      const issued = await controlPlaneOutcome(
        plane.issueSignedInSessionTicket(signedIn.value, "probe-client-public-key"),
      );
      return issued.ok ? { ok: true } : issued;
    }
    case "end": {
      const result = await controlPlaneOutcome(
        plane.endSession(request.userId, request.sessionId, request.authSessionHash),
      );
      return result.ok ? { ok: true } : result;
    }
    case "host": {
      const result = await controlPlaneOutcome(plane.authenticateHost(request.hostId, request.token));
      return result.ok ? { ok: true } : result;
    }
    case "credential": {
      const result = await controlPlaneOutcome(plane.assertHostCredential(request.hostId, request.token));
      return result.ok ? { ok: true } : result;
    }
    case "host-ticket": {
      const result = await controlPlaneOutcome(plane.issueHostTicket(request.hostId, request.token));
      return result.ok ? { ok: true } : result;
    }
    case "peer-ticket": {
      const bookmark = request.bookmark ? await probeBookmark(env) : null;
      const peerRequest = new Request("http://probe.test/peer-ticket", {
        method: bookmark ? "GET" : "POST",
        headers: bookmark ? { [ACCOUNT_BOOKMARK_HEADER]: bookmark } : {},
      });
      const response = await withD1RequestSession(peerRequest, context.bindings.DB, async () => {
        const result = await controlPlaneOutcome(
          plane.issuePeerTicket(request.hostId, request.token, {
            targetHostId: request.targetHostId,
            clientPublicKey: "probe-client-public-key",
          }),
        );
        if (!result.ok) return Response.json(result);
        const ticket = result.value.sessionTicket?.ticket;
        return Response.json({ ok: true, ...(ticket ? { authEpoch: Number(decodeJwt(ticket).authEpoch) } : {}) });
      });
      return await response.json<Awaited<ReturnType<typeof controlPlaneOutcome>> & { authEpoch?: number }>();
    }
    case "revoke-host": {
      const result = await controlPlaneOutcome(
        plane.revokeHostCredential(probeUser("owner"), { hostId: request.hostId, machineToken: request.token }),
      );
      return result.ok ? { ok: true } : result;
    }
    case "object":
      return { ok: true, object: await stub(request.hostId).probeState() };
    case "flush":
      return { ok: true, pending: await stub(request.hostId).flushTruth() };
    case "flush-counted":
      return { ok: true, flush: await stub(request.hostId).probeFlush() };
    case "flush-retry": {
      const lean = truthAddBackCuts(env).has("flush");
      const failedBatches: number[] = [];
      const failing = batchCountingDatabase(env.DB, failedBatches, 2);
      const first: OutboxFlush = await flushHostTruthOutbox(failing, request.rows, request.now, lean);
      const retryBatches: number[] = [];
      const retry: OutboxFlush = await flushHostTruthOutbox(
        batchCountingDatabase(env.DB, retryBatches, null),
        request.rows,
        request.now + 1_000,
        lean,
      );
      const replay: OutboxFlush = await flushHostTruthOutbox(env.DB, request.rows, request.now + 2_000, lean);
      const hostIds = [...new Set(request.rows.map((row) => row.host_id))];
      const ended = (await Promise.all(hostIds.map((hostId) => endedEvents(env.DB, hostId)))).flat();
      return {
        ok: true,
        retry: {
          first: first.copied,
          retry: retry.copied,
          replay: replay.copied,
          failedBatches,
          retryBatches,
          endedSessions: ended,
        },
      };
    }
    case "use-source":
      await env.SWITCH_HOST_STATE.get(env.SWITCH_HOST_STATE.idFromName(request.hostId)).useSource(request.source);
      return { ok: true };
    case "d1-sessions": {
      const rows = await env.DB.prepare(
        "SELECT session_id, ended_at FROM remote_sessions WHERE host_id = ? ORDER BY started_at, session_id",
      )
        .bind(request.hostId)
        .all<D1Session>();
      return { ok: true, sessions: rows.results };
    }
    case "revoke-sign-in":
      await env.DB.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ?")
        .bind(Date.now(), request.userId)
        .run();
      return { ok: true };
    case "expire-sign-in":
      await env.DB.prepare("UPDATE auth_sessions SET expires_at = ? WHERE user_id = ?")
        .bind(request.expiresAt, request.userId)
        .run();
      await Effect.runPromise(syncSessionTruthUsers(context.bindings, [request.userId]));
      return { ok: true };
    case "remove-member": {
      const result = await controlPlaneOutcome(
        plane.changeMembership("owner", { hostId: request.hostId, membershipId: request.membershipId, revoke: true }),
      );
      return result.ok ? { ok: true, endedSessions: await endedEvents(env.DB, request.hostId) } : result;
    }
    case "delete-host": {
      const result = await controlPlaneOutcome(plane.deleteHost("owner", request.hostId));
      return result.ok ? { ok: true, endedSessions: await endedEvents(env.DB, request.hostId) } : result;
    }
    case "d1-events":
      return { ok: true, endedSessions: await endedEvents(env.DB, request.hostId) };
    case "alarm-copy": {
      await sinkBatches(env, request.hostIds);
      const hosts = await Promise.all(
        request.hostIds.map((hostId) => env.HOST_STATE.get(env.HOST_STATE.idFromName(hostId)).probeAlarmCopy()),
      );
      const alarm: ProbeAlarmCopy = { hosts, sink: await sinkBatches(env, request.hostIds) };
      return { ok: true, alarm };
    }
    case "activity-copy": {
      const live = (userId: string) => env.ACCOUNT_LIVE.get(env.ACCOUNT_LIVE.idFromName(userId));
      const sessionIds = request.userIds.map((userId) => `auth-${userId}`);
      await Effect.runPromise(syncSessionTruthUsers(context.bindings, request.userIds));
      const touches = await Promise.all(
        request.userIds.map((userId) => live(userId).sessionTruthUse("auth", `auth-${userId}`, request.usedAt)),
      );
      await sinkBatches(env, sessionIds);
      const objects = await Promise.all(request.userIds.map((userId) => live(userId).probeCopyActivity()));
      const activity: ProbeActivity = { touches, objects, sink: await sinkBatches(env, sessionIds) };
      return { ok: true, activity };
    }
    case "late-activity-sink": {
      await activitySink(env, request.userId).probeLateActivity(request.lateByMs);
      return { ok: true };
    }
    case "late-activity-copy":
      return { ok: true, lateCopied: await activitySink(env, request.userId).probeLateCopy() };
    case "ingress-tickets": {
      const bookmark = request.bookmark ? await probeBookmark(env) : null;
      const ingress = new Request("http://probe.test/ingress-tickets", {
        method: "POST",
        headers: bookmark ? { [ACCOUNT_BOOKMARK_HEADER]: bookmark } : {},
      });
      const response = await withD1RequestSession(ingress, context.bindings.DB, async () =>
        Response.json(await issueWebhookTicket(plane, request.hostId, request.token)),
      );
      return await response.json<Awaited<ReturnType<typeof issueWebhookTicket>>>();
    }
    case "d1": {
      const rows = await env.DB.prepare(request.sql)
        .bind(...request.binds)
        .all<Record<string, string | number | null>>();
      return { ok: true, rows: rows.results };
    }
    case "forget-owners":
      forgetIsolateSessionTokenOwners();
      return { ok: true };
    case "revoke-account-session":
      return { ok: await revokeAccountSession(context, request.userId) };
    case "host-session":
      return hostSession(plane, request, context);
    case "validate-batch": {
      const claims = [
        ...request.hostIds.map(hostClaims),
        ...(await Promise.all(request.sessions.map((claim) => sessionClaims(namespace, claim, context.now())))),
      ];
      const result = await controlPlaneOutcome(plane.validateResumeClaimsBatch(claims));
      return result.ok ? { ok: true, valid: result.value } : result;
    }
    case "hide-host": {
      const result = await controlPlaneOutcome(plane.setHostHidden(request.userId, request.hostId, request.hidden));
      return result.ok ? { ok: true } : result;
    }
    case "register": {
      const userId = request.userId ?? "owner";
      const result = await controlPlaneOutcome(
        plane.registerHost(probeUser(userId), {
          hostId: request.hostId,
          name: request.name,
          ownerMembershipId: `${request.hostId}:${userId}`,
          devicePublicKey: `key-${request.hostId}`,
          rotateCredential: request.rotate === true,
          machineToken: `token-${request.hostId}`,
        }),
      );
      return result.ok ? { ok: true } : result;
    }
    case "plan-changed": {
      const result = await controlPlaneOutcome(plane.planChanged(request.hostId));
      return result.ok ? { ok: true } : result;
    }
    case "sink-names":
      return { ok: true, names: request.keys.map(hostCopySinkName) };
    case "credit-change":
      return creditChange(request, env, context);
    case "account-changes":
      return { ok: true, changes: await accountChanges(env, request.userId) };
    case "d1-notices": {
      const rows = await env.DB.prepare(NOTICES)
        .bind(request.userId)
        .all<{ attempts: number; next_attempt_at: number }>();
      const notices: ProbeNotice[] = rows.results.map((row) => ({
        attempts: row.attempts,
        retry: row.next_attempt_at !== REMOTE_AUTH_EVENT_DELIVERED,
      }));
      return { ok: true, notices };
    }
    case "mobile-devices": {
      const repo = new D1AuthRepository(context.bindings.DB, {
        hostReachable: hostTruthReachableReader(context.bindings, context.schedule),
      });
      const devices = await Effect.runPromise(
        repo.listMobileAuthDevices(request.userId, context.now(), request.hostId),
      );
      return { ok: true, deviceCount: devices.length };
    }
    case "homed-elsewhere": {
      const result = await controlPlaneOutcome(plane.signalHostsHomedElsewhere(request.signalId, request.hostIds));
      return result.ok ? { ok: true, hostIds: result.value } : result;
    }
    case "host-ticket-signal": {
      const result = await controlPlaneOutcome(
        plane.issueHostTicket(request.hostId, request.token, { signalHome: true, failedSignalUrl: null }),
      );
      return result.ok ? { ok: true } : result;
    }
    case "owner-license": {
      const license = await Effect.runPromise(
        ownerLicenseForHost(
          {
            database: context.bindings.DB,
            hosts: context.bindings.DB,
          },
          request.hostId,
          context.now(),
        ),
      );
      return { ok: true, ownerLicense: license };
    }
    case "credit-media-balance": {
      const service = new CreditMediaService({
        database: context.bindings.DB,
        hosts: context.bindings.DB,
        billing: context.bindings.DB,
        gateway: null,
        now: context.now,
        replicaOwnerReads: true,
        hostOwner: hostTruthOwnerReader(context.bindings, context.schedule),
      });
      const balance = await Effect.runPromise(service.balance({ wallet: "server", serverId: request.serverId }));
      return { ok: true, creditBalance: balance };
    }
    case "credit-grants-expire": {
      const tracked: (string | null)[] = [];
      const grants = new CreditGrants({
        database: context.bindings.DB,
        hosts: context.bindings.DB,
        billing: context.bindings.DB,
        now: context.now,
        analytics: {
          track: (userId) => {
            tracked.push(userId);
          },
        },
        hostOwner: hostTruthOwnerReader(context.bindings, context.schedule),
      });
      const expired = await Effect.runPromise(grants.expire());
      return { ok: true, expiredGrants: expired, trackedAccounts: tracked };
    }
  }
}

function signalCall(init: RequestInit | undefined): SignalCall {
  const headers = new Headers(init?.headers);
  const body = typeof init?.body === "string" ? init.body : "";
  let type = "unknown";
  let userId: string | null = null;
  try {
    const payload = JSON.parse(body);
    if (typeof payload?.type === "string") type = payload.type;
    if (typeof payload?.userId === "string") userId = payload.userId;
  } catch {
    type = "unreadable";
  }
  return { type, userId, store: headers.get(AUTH_EVENT_STORE_HEADER) === AUTH_EVENT_STORE_VERSION };
}

function probeFetch(signal: ProbeOptions["signal"], calls: SignalCall[]) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== PROBE_WEBHOOK_URL) return new Response(null, { status: 200 });
    const call = signalCall(init);
    calls.push(call);
    if (signal === "down") return new Response(null, { status: 500 });
    return new Response(null, {
      status: 204,
      headers: call.store ? { [AUTH_EVENT_STORED_HEADER]: AUTH_EVENT_STORE_VERSION } : {},
    });
  };
}

export default {
  async fetch(request: Request, env: ProbeEnv): Promise<Response> {
    const body = await request.json<{ options: ProbeOptions; request: ProbeRequest }>();
    objectCalls.splice(0);
    accountCalls.splice(0);
    const calls: D1Call[] = [];
    const count: D1Count = { rowsRead: 0 };
    const race = body.request.op === "register" ? (body.request.race ?? []) : [];
    const database = countedDatabase(racingDatabase(env.DB, race), calls, count, body.options.laggingReplica === "on");
    const scheduled: Effect.Effect<void, RemoteFailure>[] = [];
    const schedule = (effect: Effect.Effect<void, RemoteFailure>) => {
      scheduled.push(effect);
    };
    const offset = body.options.clockOffsetMs ?? 0;
    const now = () => Date.now() + offset;
    const signalCalls: SignalCall[] = [];
    const webhook = body.options.signal
      ? { REMOTE_AUTH_WEBHOOK_URL: PROBE_WEBHOOK_URL, REMOTE_AUTH_WEBHOOK_SECRET: "probe-webhook-secret" }
      : {};
    const bindings = {
      DB: database,
      REMOTE_TICKET_PRIVATE_JWK: env.REMOTE_TICKET_PRIVATE_JWK,
      REMOTE_TICKET_PUBLIC_JWKS: env.REMOTE_TICKET_PUBLIC_JWKS,
      REMOTE_TICKET_KEY_ID: env.REMOTE_TICKET_KEY_ID,
      REMOTE_SIGNAL_URL: "wss://signal.probe.test",
      ...(body.options.signalHomes
        ? {
            REMOTE_SIGNAL_HOMES: body.options.signalHomes === "multi" ? PROBE_MULTI_SIGNAL_HOMES : PROBE_SIGNAL_HOMES,
          }
        : {}),
      HOST_STATE: rememberedNamespace(
        `${body.options.object}:${body.options.joined ?? "on"}`,
        binding(env, body.options.object),
        body.options.joined === "hidden",
      ),
      HOST_STATE_MODE: "off",
      HOST_TRUTH_MODE: "read",
      HOST_TRUTH_SOURCE: body.options.source,
      HOST_TRUTH_SAMPLE: "1000000",
      ACCOUNT_LIVE: countedNamespace(env.ACCOUNT_LIVE, (method) => accountCalls.push(method)),
      SESSION_TRUTH_MODE: "read",
      SESSION_TRUTH_COMPARE_SAMPLE: "1000000",
      TICKET_TRUTH_MODE: "read",
      TICKET_TRUTH_SAMPLE: "1000000",
      TICKET_TRUTH_READ_WAIT_MS: "2000",
      ...(env.HOST_COPY_SINK === undefined ? {} : { HOST_COPY_SINK: env.HOST_COPY_SINK }),
      ...(env.TRUTH_ADD_BACK_CUTS === undefined ? {} : { TRUTH_ADD_BACK_CUTS: env.TRUTH_ADD_BACK_CUTS }),
      ...(body.options.cuts === undefined ? {} : { TRUTH_ADD_BACK_CUTS: body.options.cuts }),
      ...(body.options.sessions ? { SESSION_TRUTH_SOURCE: body.options.sessions } : {}),
      ...(body.options.authEventPush ? { AUTH_EVENT_PUSH: body.options.authEventPush } : {}),
      ...(body.options.memberships ? { MEMBERSHIP_TRUTH_MODE: body.options.memberships } : {}),
      ...(body.options.hostListCopy ? { HOST_LIST_COPY_MODE: body.options.hostListCopy } : {}),
      ...(body.options.localCache ? { TRUTH_LOCAL_CACHE: body.options.localCache } : {}),
      ...(body.options.absenceCache ? { HOSTED_SERVER_D1_CUTS: body.options.absenceCache } : {}),
      ...webhook,
    };
    const plane = new RemoteControlPlane(bindings, {
      now,
      schedule,
      fetch: probeFetch(body.options.signal, signalCalls),
      hostState: null,
      hostCredentials: new HostCredentialCache(),
    });
    const result = await run(plane, body.request, env, body.options, {
      bindings,
      schedule,
      now,
    });
    const foreground = calls.splice(0);
    for (let effect = scheduled.shift(); effect; effect = scheduled.shift()) {
      await Effect.runPromise(Effect.exit(effect));
    }
    return Response.json({
      ...result,
      d1: foreground,
      backgroundD1: calls,
      signal: signalCalls,
      objectCalls: objectCalls.splice(0),
      accountCalls: accountCalls.splice(0),
    });
  },
};
