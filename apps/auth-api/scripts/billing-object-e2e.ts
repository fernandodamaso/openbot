import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Option, Schema } from "effect";
import { applyLocalD1Migrations } from "../../../scripts/local-worker-storage.ts";
import { createChecks, reportChecks } from "./e2e-checks";
import { objectProbeSource } from "./probe-sources";
import { request, requestEmailCode, verifyEmailCode } from "./truth-probe-client";
import {
  buildWorker,
  type DevWorker,
  offlineWorkerVars,
  run,
  startDevWorker,
  stopDevWorker,
} from "./wrangler-dev-harness";

const ROOT = resolve(import.meta.dirname, "../../..");
const OUT = join(ROOT, ".openbot-build", "billing-object");
const PROBE_MODULE = "billing-object-probe.js";
const PROBE_PREFIX = "/__billing-object";
const HOST_ID = "billing-object-host";
const MINUTE_CRON = "*/1 * * * *";
const SEED_TENTHS = 5000;
const STATE_WAIT_MS = 10_000;
const QUIET_ENV = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };

const PROBE_SOURCE = `import worker, { AccountLive } from "./index.js";
export * from "./index.js";

const emptyCounts = () => ({ d1Reads: 0, d1Writes: 0, walletReads: 0, objectCalls: {}, objectErrors: [] });
let counts = emptyCounts();
${objectProbeSource({ methods: "billingCopy", tables: "billing_copy", settlePauseMs: 20 })}
function countObjectCall(property) {
  counts.objectCalls[property] = (counts.objectCalls[property] ?? 0) + 1;
}

function countStatement(statement) {
  const sql = statements.get(statement) ?? "";
  if (/AS welcome_issued/i.test(sql)) counts.walletReads += 1;
  if (/^\\s*(select|with|pragma)\\b/i.test(sql) && !/\\b(insert|update|delete|replace)\\b/i.test(sql)) counts.d1Reads += 1;
  else counts.d1Writes += 1;
}

export class ProbeAccountLive extends MeasuredAccountLive {
  billingCopySync(snapshot) {
    this.probeStopped();
    return super.billingCopySync(snapshot);
  }

  billingCopyRead(input) {
    this.probeStopped();
    return super.billingCopyRead(input);
  }

  billingCopyStale(at) {
    this.probeStopped();
    return super.billingCopyStale(at);
  }

  probeState() {
    const exists = this.probeExec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'billing_copy'").toArray().length > 0;
    const copy = exists
      ? (this.probeExec(
          "SELECT balance_tenths, welcome_tenths, expiring_tenths, expiring_at, welcome_issued, read_at, stale_at FROM billing_copy WHERE slot = 1",
        ).toArray()[0] ?? null)
      : null;
    return { copy, rowsWritten: this.probeRowsWritten() };
  }
}

const ANSWER_CACHE = "truth-answers";
const ANSWER_URL = "https://openbot.run/__openbot/truth-answers/v1/";

async function answerRequest(key) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("openbot-truth-answer:v1:" + key));
  let text = "";
  for (const byte of new Uint8Array(digest)) text += String.fromCharCode(byte);
  return new Request(ANSWER_URL + btoa(text).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, ""));
}

async function ageAnswer(key, ms) {
  const cache = await caches.open(ANSWER_CACHE);
  const request = await answerRequest(key);
  const response = await cache.match(request);
  if (!response) return false;
  const entry = await response.json();
  entry.storedAt -= ms;
  await cache.put(
    request,
    new Response(JSON.stringify(entry), {
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" },
    }),
  );
  return true;
}


export default {
  ...worker,
  async fetch(request, env, ctx) {
    patch(env);
    const url = new URL(request.url);
    if (url.pathname === "${PROBE_PREFIX}/settle") {
      await settle();
      const result = counts;
      counts = emptyCounts();
      return Response.json(result);
    }
    if (url.pathname === "${PROBE_PREFIX}/age") {
      const body = await request.json();
      return Response.json({ found: await ageAnswer(body.key, body.ms) });
    }
    if (url.pathname === "${PROBE_PREFIX}/scheduled") {
      const waits = [];
      try {
        await worker.scheduled(
          { cron: "${MINUTE_CRON}", scheduledTime: Date.now(), noRetry() {} },
          env,
          { waitUntil: (promise) => waits.push(track(promise)), passThroughOnException() {}, props: ctx.props },
        );
      } catch (error) {
        return Response.json({ error: String(error && error.message) }, { status: 500 });
      }
      await Promise.allSettled(waits);
      await settle();
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "${PROBE_PREFIX}/object") {
      const body = await request.json();
      const object = objectOf(env, body.userId);
      if (body.op === "down") await object.probeDown(body.on);
      if (body.op === "inject") await object.probeInject(body.query, body.values);
      return Response.json(await object.probeState());
    }
    return worker.fetch(request, env, ctx);
  },
};
`;

type Stage = "off" | "compare" | "read";

function stageVars(stage: Stage): Record<string, string> {
  return { BILLING_D1_MODE: "off", BILLING_OBJECT_MODE: stage, BILLING_OBJECT_COMPARE_SAMPLE: "1" };
}

interface Worker extends DevWorker {
  config: string;
  state: string;
  app: string;
  stage: Stage;
}

type Json = Schema.Json;

const SettleSchema = Schema.Struct({
  d1Reads: Schema.Number,
  d1Writes: Schema.Number,
  walletReads: Schema.Number,
  objectCalls: Schema.Record(Schema.String, Schema.Number),
  objectErrors: Schema.Array(Schema.String),
});
type Settle = typeof SettleSchema.Type;
const CopySchema = Schema.Struct({
  balance_tenths: Schema.Number,
  welcome_tenths: Schema.Number,
  expiring_tenths: Schema.Number,
  expiring_at: Schema.NullOr(Schema.Number),
  welcome_issued: Schema.Number,
  read_at: Schema.Number,
  stale_at: Schema.NullOr(Schema.Number),
});
const ObjectStateSchema = Schema.Struct({ copy: Schema.NullOr(CopySchema), rowsWritten: Schema.Number });
type ObjectState = typeof ObjectStateSchema.Type;
const decodeSettle = Schema.decodeUnknownSync(Schema.fromJsonString(SettleSchema));
const decodeObjectState = Schema.decodeUnknownSync(Schema.fromJsonString(ObjectStateSchema));
const decodeFound = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ found: Schema.Boolean })));
const decodeCredits = Schema.decodeUnknownOption(Schema.Struct({ balance: Schema.Number }));
const decodeErrorCode = Schema.decodeUnknownOption(Schema.Struct({ error: Schema.Struct({ code: Schema.String }) }));
const decodeRows = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ results: Schema.Array(Schema.Record(Schema.String, Schema.Json)) })),
  ),
);
const decodeCounters = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ kind: Schema.String, count: Schema.Number })),
);
const decodeTenths = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ tenths: Schema.Number })));

async function testVars(): Promise<Record<string, string>> {
  return {
    ...(await offlineWorkerVars("billing-object-1", "billing_object")),
    SESSION_TRUTH_COMPARE_SAMPLE: "0",
    SESSION_TRUTH_SWEEP_USERS: "0",
    TRUTH_COUNTER_SINK: "",
  };
}

async function prepareConfig(app: string, directory: string, stage: Stage, vars: Record<string, string>) {
  const server = join(app, "dist", "server");
  const built = JSON.parse(await readFile(join(server, "wrangler.json"), "utf8"));
  if (built.main !== "index.js") throw new Error(`Unexpected Worker entry: ${built.main}`);
  const config = join(directory, `worker-${stage}.json`);
  const allVars = { ...vars, ...stageVars(stage) };
  const required: string[] = built.secrets?.required ?? [];
  await writeFile(
    config,
    JSON.stringify({
      ...built,
      main: join(server, PROBE_MODULE),
      assets: { ...built.assets, directory: resolve(server, built.assets.directory) },
      d1_databases: built.d1_databases.map((database: { migrations_dir: string }) => ({
        ...database,
        migrations_dir: resolve(server, database.migrations_dir),
      })),
      durable_objects: { bindings: [{ name: "ACCOUNT_LIVE", class_name: "ProbeAccountLive" }] },
      migrations: [{ tag: "billing-object-probe-v1", new_sqlite_classes: ["ProbeAccountLive"] }],
      vars: { ...built.vars, ...allVars },
      secrets: { ...built.secrets, required: required.filter((name) => !(name in allVars)) },
    }),
  );
  return config;
}

async function stopWorker(worker: Worker, label: string): Promise<void> {
  await writeFile(join(OUT, `worker-${label}.log`), worker.output());
  await stopDevWorker(worker);
}

function jsonArrayIn(output: string): string {
  const start = output.search(/^\[/m);
  const end = output.lastIndexOf("\n]");
  return start === -1 || end < start ? output : output.slice(start, end + 2);
}

function decodedText<T>(source: string, text: string, decode: (text: string) => T): T {
  try {
    return decode(text);
  } catch (error) {
    throw new Error(`${source} gave text that is not the expected JSON: ${String(error)}\n${text.slice(0, 2_000)}`);
  }
}

const D1_BUSY_TRIES = 5;

async function d1(worker: Worker, sql: string): Promise<readonly Record<string, Json>[]> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await d1Once(worker, sql);
    } catch (error) {
      if (attempt >= D1_BUSY_TRIES || !String(error).includes("SQLITE_BUSY")) throw error;
      await new Promise((done) => setTimeout(done, 100 * attempt));
    }
  }
}

async function d1Once(worker: Worker, sql: string): Promise<readonly Record<string, Json>[]> {
  const output = await run(
    "bunx",
    [
      "wrangler",
      "d1",
      "execute",
      "DB",
      "--local",
      "--persist-to",
      worker.state,
      "--config",
      worker.config,
      "--json",
      "--command",
      sql,
    ],
    worker.app,
    QUIET_ENV,
  );
  return decodedText("wrangler d1 execute", jsonArrayIn(output), decodeRows).flatMap((entry) => entry.results);
}

async function probe(worker: Worker, path: string, body?: Json): Promise<string> {
  const response = await fetch(`${worker.origin}${PROBE_PREFIX}${path}`, {
    method: body === undefined ? "GET" : "POST",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (response.status >= 400) throw new Error(`The probe ${path} answered ${response.status}: ${text.slice(0, 500)}`);
  return text;
}

async function settle(worker: Worker): Promise<Settle> {
  return decodedText("settle probe", await probe(worker, "/settle"), decodeSettle);
}

async function objectState(
  worker: Worker,
  userId: string,
  extra: { op?: "inject" | "down"; on?: boolean; query?: string; values?: Json[] } = {},
): Promise<ObjectState> {
  return decodedText("object probe", await probe(worker, "/object", { userId, ...extra }), decodeObjectState);
}

async function inject(worker: Worker, userId: string, query: string): Promise<ObjectState> {
  return await objectState(worker, userId, { op: "inject", query, values: [] });
}

async function setDown(worker: Worker, userId: string, on: boolean): Promise<void> {
  await objectState(worker, userId, { op: "down", on });
}

async function ageAnswer(worker: Worker, userId: string, ms: number): Promise<boolean> {
  return decodedText("age probe", await probe(worker, "/age", { key: `billing-wallet:${userId}`, ms }), decodeFound)
    .found;
}

async function flushCounts(worker: Worker): Promise<void> {
  await probe(worker, "/scheduled");
}

async function counters(worker: Worker): Promise<Record<string, number>> {
  const rows = decodeCounters(
    await d1(
      worker,
      "SELECT kind, sum(count) AS count FROM session_truth_counters WHERE kind LIKE 'billing.%' GROUP BY kind",
    ),
  );
  return Object.fromEntries(rows.map((row) => [row.kind, row.count]));
}

async function waitForCount(
  worker: Worker,
  before: Record<string, number>,
  kind: string,
): Promise<Record<string, number>> {
  const deadline = Date.now() + STATE_WAIT_MS;
  let added: Record<string, number> = {};
  while ((added[kind] ?? 0) === 0 && Date.now() < deadline) {
    await settle(worker);
    await flushCounts(worker);
    added = grown(before, await counters(worker));
  }
  return added;
}

function grown(before: Record<string, number>, after: Record<string, number>): Record<string, number> {
  const delta: Record<string, number> = {};
  for (const [kind, count] of Object.entries(after)) {
    const added = count - (before[kind] ?? 0);
    if (added > 0) delta[kind] = added;
  }
  return delta;
}

async function startEmail(worker: Worker, email: string) {
  await d1(worker, "UPDATE email_login_challenges SET created_at = created_at - 120000; DELETE FROM auth_rate_limits");
  return await requestEmailCode(worker, email);
}

async function signIn(worker: Worker, email: string): Promise<{ token: string; userId: string }> {
  return await verifyEmailCode(worker, await startEmail(worker, email));
}

interface Action {
  stage: Stage;
  action: string;
  d1Reads: number;
  d1Writes: number;
  walletReads: number;
  objectRowsWritten: number;
  objectCalls: Record<string, number>;
  objectErrors: readonly string[];
}

const { checks, check } = createChecks();
const actions: Action[] = [];

async function measure<A>(
  worker: Worker,
  action: string,
  userIds: readonly string[],
  work: () => Promise<A>,
): Promise<{ value: A; action: Action }> {
  await settle(worker);
  const before = await Promise.all(userIds.map((userId) => objectState(worker, userId)));
  const value = await work();
  const counts = await settle(worker);
  const after = await Promise.all(userIds.map((userId) => objectState(worker, userId)));
  const objectRowsWritten = after.reduce(
    (sum, state, index) => sum + state.rowsWritten - (before[index]?.rowsWritten ?? 0),
    0,
  );
  const entry: Action = { stage: worker.stage, action, objectRowsWritten, ...counts };
  actions.push(entry);
  return { value, action: entry };
}

function calls(action: Action, prefix = "billingCopy"): number {
  return Object.entries(action.objectCalls)
    .filter(([name]) => name.startsWith(prefix))
    .reduce((sum, [, count]) => sum + count, 0);
}

function balanceOf(response: { status: number; body: Json }): number | null {
  if (response.status !== 200) return null;
  const decoded = Option.getOrNull(decodeCredits(response.body));
  return decoded === null ? null : Math.round(decoded.balance * 10);
}

function errorCodeOf(response: { status: number; body: Json }): string | null {
  return Option.getOrNull(decodeErrorCode(response.body))?.error.code ?? null;
}

async function credits(worker: Worker, token: string) {
  return await request(worker, "/v1/me/credits", { token });
}

async function ledgerTenths(worker: Worker, userId: string): Promise<number> {
  const [row] = decodeTenths(
    await d1(
      worker,
      `SELECT total(amount_tenths) AS tenths FROM credit_ledger WHERE user_id = '${userId}' AND server_id IS NULL`,
    ),
  );
  return row?.tenths ?? 0;
}

async function waitForCopy(
  worker: Worker,
  userId: string,
  matches: (state: ObjectState) => boolean,
): Promise<ObjectState> {
  const deadline = Date.now() + STATE_WAIT_MS;
  let state = await objectState(worker, userId);
  while (!matches(state) && Date.now() < deadline) {
    await settle(worker);
    state = await objectState(worker, userId);
  }
  return state;
}

function copyJson(state: ObjectState): Json {
  return state.copy ? { ...state.copy } : null;
}

interface Owner {
  token: string;
  userId: string;
}

async function phaseOff(worker: Worker): Promise<Owner> {
  const owner = await signIn(worker, "billing-object-owner@example.test");
  const registered = await request(worker, "/v2/remote/hosts/register", {
    method: "POST",
    token: owner.token,
    json: { hostId: HOST_ID, name: "Billing object host", ownerMembershipId: "billing-object-owner" },
  });
  if (registered.status !== 201) throw new Error(`Host registration answered ${registered.status}.`);
  const old = Date.now() - 24 * 60 * 60_000;
  await d1(
    worker,
    `INSERT INTO credit_ledger(entry_id, user_id, server_id, amount_tenths, kind, actor_user_id, reference, created_at)
     VALUES ('billing-object:seed:1', '${owner.userId}', NULL, ${SEED_TENTHS}, 'grant', NULL, 'seed', ${old})`,
  );
  const before = await counters(worker);
  const read = await measure(worker, "off: 2 credit reads", [owner.userId], async () => [
    await credits(worker, owner.token),
    await credits(worker, owner.token),
  ]);
  await flushCounts(worker);
  const added = grown(before, await counters(worker));
  const state = await objectState(worker, owner.userId);
  check(
    "off: credit reads answer 200 from D1 with no object call, no copy and no billing counter",
    read.value.every((answer) => answer.status === 200) &&
      calls(read.action) === 0 &&
      read.action.walletReads >= 2 &&
      state.copy === null &&
      Object.keys(added).length === 0,
    { statuses: read.value.map((answer) => answer.status), action: { ...read.action }, added },
  );
  return owner;
}

async function phaseCompare(worker: Worker, owner: Owner): Promise<number> {
  const before = await counters(worker);
  const first = await measure(worker, "compare: first read fills the copy", [owner.userId], async () =>
    credits(worker, owner.token),
  );
  const filled = await waitForCopy(worker, owner.userId, (state) => state.copy !== null);
  const truth = balanceOf(first.value);
  check(
    "compare: the answer comes from D1, and the compare fills the missing copy with the truth",
    truth !== null &&
      first.action.walletReads >= 2 &&
      filled.copy !== null &&
      filled.copy.balance_tenths === truth &&
      filled.copy.stale_at === null,
    { balance: truth, action: { ...first.action }, copy: copyJson(filled) },
  );
  const same = await measure(worker, "compare: read with a copy that agrees", [owner.userId], async () =>
    credits(worker, owner.token),
  );
  check(
    "compare: a read with a copy that agrees answers the same value and writes 0 object rows",
    balanceOf(same.value) === truth && same.action.objectRowsWritten === 0,
    { balance: balanceOf(same.value), action: { ...same.action } },
  );
  await inject(worker, owner.userId, "UPDATE billing_copy SET balance_tenths = balance_tenths + 70 WHERE slot = 1");
  const atOnce = await counters(worker);
  const differs = await measure(worker, "compare: read with a copy that differs", [owner.userId], async () =>
    credits(worker, owner.token),
  );
  const repaired = await waitForCopy(
    worker,
    owner.userId,
    (state) => state.copy !== null && truth !== null && state.copy.balance_tenths === truth,
  );
  const direct = grown(atOnce, await counters(worker));
  check(
    "compare: a copy that differs does not change the answer, counts the difference with its direction and copy age after the recheck, and the sync repairs it",
    balanceOf(differs.value) === truth &&
      (direct["billing.compare.different"] ?? 0) >= 1 &&
      (direct["billing.diff.balance_tenths"] ?? 0) >= 1 &&
      (direct["billing.diff.truth_balance.lower"] ?? 0) >= 1 &&
      (direct["billing.diff.truth_balance.higher"] ?? 0) === 0 &&
      (direct["billing.diff.truth_expiry.equal"] ?? 0) >= 1 &&
      (direct["billing.diff.copy_age.under_5s"] ?? 0) + (direct["billing.diff.copy_age.under_30s"] ?? 0) >= 1 &&
      repaired.copy !== null &&
      truth !== null &&
      repaired.copy.balance_tenths === truth,
    { balance: balanceOf(differs.value), counted: direct, copy: copyJson(repaired) },
  );
  await inject(worker, owner.userId, "UPDATE billing_copy SET balance_tenths = balance_tenths + 70 WHERE slot = 1");
  const beforeRace = await counters(worker);
  const racing = await measure(
    worker,
    "compare: read with a copy that differs while a write is in flight",
    [owner.userId],
    async () => credits(worker, owner.token),
  );
  await inject(worker, owner.userId, `UPDATE billing_copy SET stale_at = ${Date.now()} WHERE slot = 1`);
  const race = await waitForCount(worker, beforeRace, "billing.compare.different.race");
  const healed = await credits(worker, owner.token);
  const fresh = await waitForCopy(
    worker,
    owner.userId,
    (state) => state.copy !== null && state.copy.stale_at === null && state.copy.balance_tenths === truth,
  );
  check(
    "compare: a difference that a later write marks within the recheck counts as different.race, not different",
    balanceOf(racing.value) === truth &&
      balanceOf(healed) === truth &&
      (race["billing.compare.different.race"] ?? 0) >= 1 &&
      (race["billing.compare.different"] ?? 0) === 0 &&
      fresh.copy !== null &&
      fresh.copy.stale_at === null,
    { counted: race, copy: copyJson(fresh) },
  );
  if (truth === null) throw new Error("The compare stage has no balance.");
  const unnoticed = Date.now();
  const unnoticedExpiry = unnoticed + 30 * 24 * 60 * 60_000;
  await d1(
    worker,
    `INSERT INTO credit_grants(grant_id, user_id, server_id, credits_tenths, remaining_tenths, source, starts_at, expires_at, created_at)
     VALUES ('code:billing-object:unnoticed', '${owner.userId}', NULL, 40, 40, 'code:billing-object', ${unnoticed}, ${unnoticedExpiry}, ${unnoticed});
     INSERT INTO credit_ledger(entry_id, user_id, server_id, amount_tenths, kind, actor_user_id, reference, created_at)
     VALUES ('grant:code:billing-object:unnoticed', '${owner.userId}', NULL, 40, 'grant', NULL, 'code:billing-object:unnoticed', ${unnoticed})`,
  );
  const beforeUnnoticed = await counters(worker);
  await credits(worker, owner.token);
  const missed = await waitForCount(worker, beforeUnnoticed, "billing.compare.different");
  const grantedTruth = truth + 40;
  const caught = await waitForCopy(
    worker,
    owner.userId,
    (state) => state.copy !== null && state.copy.balance_tenths === grantedTruth,
  );
  check(
    "compare: a grant written with no writer notice counts as different, with the source of the new expiry and the ledger kind after the copy",
    (missed["billing.compare.different"] ?? 0) >= 1 &&
      (missed["billing.diff.truth_balance.higher"] ?? 0) >= 1 &&
      (missed["billing.diff.truth_expiry.appeared"] ?? 0) >= 1 &&
      (missed["billing.diff.ledger_after_copy.grant"] ?? 0) >= 1 &&
      (missed["billing.diff.grant.code"] ?? 0) >= 1 &&
      (missed["billing.diff.grant_made.after_copy"] ?? 0) >= 1 &&
      (missed["billing.diff.facts_failed"] ?? 0) === 0 &&
      caught.copy !== null &&
      caught.copy.expiring_at === unnoticedExpiry,
    { counted: missed, copy: copyJson(caught) },
  );
  await flushCounts(worker);
  const added = grown(before, await counters(worker));
  check(
    "compare: the minute cron writes the compare and sync counts",
    (added["billing.compare.missing"] ?? 0) >= 1 &&
      (added["billing.compare.same"] ?? 0) >= 1 &&
      (added["billing.sync.written"] ?? 0) >= 1,
    added,
  );
  return grantedTruth;
}

async function phaseRead(worker: Worker, owner: Owner, truth: number): Promise<number> {
  const before = await counters(worker);
  await credits(worker, owner.token);
  await waitForCopy(worker, owner.userId, (state) => state.copy !== null && state.copy.stale_at === null);
  const steady = await measure(worker, "read: 3 reads from a valid copy", [owner.userId], async () => [
    await credits(worker, owner.token),
    await credits(worker, owner.token),
    await credits(worker, owner.token),
  ]);
  check(
    "read: reads answer the truth from the object, with 0 wallet reads on D1 and 0 object rows written",
    steady.value.every((answer) => balanceOf(answer) === truth) &&
      steady.action.walletReads === 0 &&
      (steady.action.objectCalls.billingCopyRead ?? 0) === 3 &&
      steady.action.objectRowsWritten === 0,
    { balances: steady.value.map(balanceOf), action: { ...steady.action } },
  );

  const ledgerBefore = await ledgerTenths(worker, owner.userId);
  await inject(worker, owner.userId, "UPDATE billing_copy SET balance_tenths = balance_tenths + 100000 WHERE slot = 1");
  const high = await credits(worker, owner.token);
  const over = await request(worker, "/v1/me/credits/transfer", {
    method: "POST",
    token: owner.token,
    json: { serverId: HOST_ID, direction: "to_server", credits: Math.ceil(truth / 10) + 5 },
  });
  const ledgerAfterRefused = await ledgerTenths(worker, owner.userId);
  check(
    "read: a copy above the truth shows in the read, but a spend over the truth balance gets 409 and the ledger does not change",
    balanceOf(high) === truth + 100_000 &&
      over.status === 409 &&
      errorCodeOf(over) === "credits_not_enough" &&
      ledgerAfterRefused === ledgerBefore,
    { shown: balanceOf(high), transfer: over, ledgerBefore, ledgerAfterRefused },
  );

  await inject(worker, owner.userId, "UPDATE billing_copy SET balance_tenths = 0 WHERE slot = 1");
  const low = await credits(worker, owner.token);
  const spend = await measure(worker, "read: transfer of 3 credits with a copy below the truth", [owner.userId], () =>
    request(worker, "/v1/me/credits/transfer", {
      method: "POST",
      token: owner.token,
      json: { serverId: HOST_ID, direction: "to_server", credits: 3 },
    }),
  );
  const ledgerAfterSpend = await ledgerTenths(worker, owner.userId);
  const afterSpend = balanceOf(spend.value);
  check(
    "read: a copy below the truth does not stop a valid spend; the debit uses the truth",
    balanceOf(low) === 0 &&
      spend.value.status === 200 &&
      afterSpend === truth - 30 &&
      ledgerAfterSpend === ledgerBefore - 30,
    { shown: balanceOf(low), status: spend.value.status, afterSpend, ledgerBefore, ledgerAfterSpend },
  );
  const copied = await waitForCopy(
    worker,
    owner.userId,
    (state) => state.copy !== null && state.copy.balance_tenths === afterSpend,
  );
  check(
    "read: after the debit commits, the writer notice marks the copy stale first (1 row), then brings it to the truth (1 row)",
    copied.copy !== null &&
      copied.copy.balance_tenths === afterSpend &&
      copied.copy.stale_at === null &&
      spend.action.objectCalls.billingCopyStale === 1 &&
      spend.action.objectCalls.billingCopySync === 1 &&
      spend.action.objectRowsWritten === 2,
    { copy: copyJson(copied), spend: { ...spend.action } },
  );
  const afterDebit = await measure(worker, "read: 2 reads after the debit", [owner.userId], async () => [
    await credits(worker, owner.token),
    await credits(worker, owner.token),
  ]);
  check(
    "read: reads after the debit answer the new truth, and the copy answers again with at most 1 D1 wallet read",
    afterDebit.value.every((answer) => balanceOf(answer) === afterSpend) && afterDebit.action.walletReads <= 1,
    { balances: afterDebit.value.map(balanceOf), action: { ...afterDebit.action } },
  );

  await inject(worker, owner.userId, "UPDATE billing_copy SET stale_at = read_at, balance_tenths = 7 WHERE slot = 1");
  const stale = await measure(worker, "read: read with a stale copy", [owner.userId], async () =>
    credits(worker, owner.token),
  );
  const refilled = await waitForCopy(worker, owner.userId, (state) => state.copy?.stale_at === null);
  check(
    "read: a stale copy falls back to 1 D1 wallet read, answers the truth, and the sync refills the copy",
    balanceOf(stale.value) === afterSpend &&
      stale.action.walletReads === 1 &&
      refilled.copy !== null &&
      refilled.copy.balance_tenths === afterSpend &&
      refilled.copy.stale_at === null,
    { balance: balanceOf(stale.value), action: { ...stale.action }, copy: copyJson(refilled) },
  );
  await flushCounts(worker);
  const added = grown(before, await counters(worker));
  check(
    "read: the minute cron writes the read counts",
    (added["billing.read.object"] ?? 0) >= 3 && (added["billing.read.stale"] ?? 0) >= 1,
    added,
  );
  if (afterSpend === null) throw new Error("The read stage has no balance after the spend.");
  return afterSpend;
}

async function phaseReadRestart(worker: Worker, owner: Owner, truth: number): Promise<void> {
  const before = await counters(worker);
  await inject(worker, owner.userId, "UPDATE billing_copy SET read_at = read_at - 200000 WHERE slot = 1");
  const aged = await measure(worker, "read restart: read with a copy 200 s old", [owner.userId], async () =>
    credits(worker, owner.token),
  );
  check(
    "read restart: a copy 200 s old answers from the object with 0 D1 wallet reads",
    balanceOf(aged.value) === truth && aged.action.walletReads === 0,
    { balance: balanceOf(aged.value), action: { ...aged.action } },
  );
  await inject(
    worker,
    owner.userId,
    "UPDATE billing_copy SET read_at = read_at - 700000, balance_tenths = 9 WHERE slot = 1",
  );
  const old = await measure(worker, "read restart: read with a copy older than 10 min", [owner.userId], async () =>
    credits(worker, owner.token),
  );
  const refilled = await waitForCopy(
    worker,
    owner.userId,
    (state) => state.copy !== null && state.copy.balance_tenths === truth,
  );
  check(
    "read restart: a copy older than 10 min falls back to 1 D1 wallet read and the sync refills it",
    balanceOf(old.value) === truth && old.action.walletReads === 1 && refilled.copy !== null,
    { balance: balanceOf(old.value), action: { ...old.action }, copy: copyJson(refilled) },
  );

  const other = await signIn(worker, "billing-object-other@example.test");
  await setDown(worker, owner.userId, true);
  await setDown(worker, other.userId, true);
  const atOnce = await counters(worker);
  const outage = await measure(worker, "read restart: reads while the object is down", [], async () => ({
    cached: await credits(worker, owner.token),
    uncached: await credits(worker, other.token),
  }));
  const direct = grown(atOnce, await counters(worker));
  check(
    "read restart: with the object down, a cached answer at most 60 s old answers 200 with no D1 wallet read",
    balanceOf(outage.value.cached) === truth && outage.action.walletReads === 0,
    { cached: outage.value.cached, action: { ...outage.action } },
  );
  check(
    "read restart: with the object down and no cached answer, the read gets 503 credits_unavailable and no D1 wallet read",
    outage.value.uncached.status === 503 &&
      errorCodeOf(outage.value.uncached) === "credits_unavailable" &&
      (direct["billing.read.unavailable"] ?? 0) >= 1,
    { uncached: outage.value.uncached, counted: direct },
  );
  await setDown(worker, other.userId, false);
  await flushCounts(worker);
  const added = grown(before, await counters(worker));
  check(
    "read restart: the minute cron writes the old, object_failed and cached counts",
    (added["billing.read.old"] ?? 0) >= 1 &&
      (added["billing.read.object_failed"] ?? 0) >= 2 &&
      (added["billing.read.cached"] ?? 0) >= 1,
    added,
  );
}

async function phaseAgedAnswer(worker: Worker, owner: Owner): Promise<void> {
  const aged = await ageAnswer(worker, owner.userId, 61_000);
  const answer = await measure(worker, "aged answer: read while the object is down", [], async () =>
    credits(worker, owner.token),
  );
  await setDown(worker, owner.userId, false);
  check(
    "aged answer: with the object down and a cached answer older than 60 s, the read gets 503 and no D1 wallet read",
    aged &&
      answer.value.status === 503 &&
      errorCodeOf(answer.value) === "credits_unavailable" &&
      answer.action.walletReads === 0,
    { aged, answer: answer.value, action: { ...answer.action } },
  );
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const app = join(ROOT, "apps", "auth-api");
  await buildWorker(app, QUIET_ENV);
  const probeFile = join(app, "dist", "server", PROBE_MODULE);
  await writeFile(probeFile, PROBE_SOURCE);
  const directory = await mkdtemp(join(OUT, "run-"));
  const state = join(directory, "state");
  const vars = await testVars();
  let current: Worker | null = null;
  let currentLabel = "";
  let migrated = false;
  const start = async (stage: Stage, label: string, keepCache = false) => {
    if (current) await stopWorker(current, currentLabel);
    if (!keepCache) await rm(join(state, "v3", "cache"), { recursive: true, force: true });
    const config = await prepareConfig(app, directory, stage, vars);
    if (!migrated) {
      await applyLocalD1Migrations({ config, persistTo: state });
      migrated = true;
    }
    current = { ...(await startDevWorker(app, [config], state)), config, state, app, stage };
    currentLabel = label;
    return current;
  };
  let failure: string | null = null;
  try {
    const owner = await phaseOff(await start("off", "off"));
    const truth = await phaseCompare(await start("compare", "compare"), owner);
    const afterSpend = await phaseRead(await start("read", "read"), owner, truth);
    await phaseReadRestart(await start("read", "read-restart", true), owner, afterSpend);
    const aged = await start("read", "aged-answer", true);
    await setDown(aged, owner.userId, true);
    await phaseAgedAnswer(aged, owner);
  } catch (error) {
    failure =
      error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ""}` : `thrown: ${String(error)}`;
  } finally {
    if (current) await stopWorker(current, currentLabel);
    await rm(probeFile, { force: true });
    await rm(directory, { recursive: true, force: true });
  }
  if (failure !== null) check("the scenario ran to the end", false, failure);
  const passed = await reportChecks(OUT, checks, { fields: { generatedAt: new Date().toISOString(), actions } });
  console.table(
    actions.map(({ objectCalls, objectErrors, ...entry }) => ({
      ...entry,
      objectCalls: Object.values(objectCalls).reduce((sum, count) => sum + count, 0),
      objectErrors: objectErrors.length,
    })),
  );
  if (!passed) process.exitCode = 1;
}

await main();
