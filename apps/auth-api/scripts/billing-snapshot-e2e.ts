import { join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { LICENSE_METADATA, LICENSE_METADATA_KIND, licenseLookupKey } from "@openbot/contracts/license";
import { Effect, Exit, Schema } from "effect";
import { captureBillingSnapshot } from "../src/server/billing-snapshots";
import { migratedDatabase } from "../test/sqlite-d1";
import { createChecks, reportChecks } from "./e2e-checks";
import { sqliteD1 } from "./sqlite-d1";

const ROOT = resolve(import.meta.dirname, "../../..");
const OUT = join(ROOT, ".openbot-build", "billing-snapshot-e2e");
const NOW = Date.UTC(2026, 9, 16, 12);
const DAY = "2026-10-16";
const EUR_USD = 1.1;
const BINDINGS = { STRIPE_SECRET_KEY: "sk_test_e2e", OPENPANEL_CLIENT_ID: "client", OPENPANEL_CLIENT_SECRET: "secret" };

const { checks, check } = createChecks();

type StoredRow = { id: string; status: string; serverId?: string; licenseUsers?: number };

function databaseWith(rows: readonly StoredRow[]): DatabaseSync {
  const database = migratedDatabase();
  database
    .prepare("INSERT INTO billing_fx_rates(day, currency, source_day, usd_rate) VALUES (?, 'eur', ?, ?)")
    .run(DAY, DAY, EUR_USD);
  for (const [index, row] of rows.entries()) {
    const userId = `user-${index}`;
    database
      .prepare("INSERT INTO users(id, identity_key, email, created_at, updated_at) VALUES (?, ?, ?, 1, 1)")
      .run(userId, `email:${userId}@example.test`, `${userId}@example.test`);
    if (row.licenseUsers !== undefined) {
      database
        .prepare(
          `INSERT INTO licenses(
             stripe_subscription_id, user_id, stripe_customer_id, users, currency, status, current_period_end,
             cancel_at_period_end, updated_at
           ) VALUES (?, ?, ?, ?, 'eur', ?, NULL, 0, 1)`,
        )
        .run(row.id, userId, `cus_${index}`, row.licenseUsers, row.status);
      continue;
    }
    database
      .prepare(
        `INSERT INTO billing_subscriptions(
           stripe_subscription_id, user_id, stripe_customer_id, server_id, plan, interval, currency, amount,
           status, current_period_end, cancel_at_period_end, updated_at
         ) VALUES (?, ?, ?, ?, 'standard', 'month', 'eur', 1000, ?, NULL, 0, 1)`,
      )
      .run(row.id, userId, `cus_${index}`, row.serverId ?? null, row.status);
  }
  return database;
}

function stripeSubscription(
  id: string,
  status: string,
  currency: string,
  amount: number,
  interval: string,
  cancelAtPeriodEnd = false,
) {
  return {
    id,
    status,
    currency,
    cancel_at_period_end: cancelAtPeriodEnd,
    items: { data: [{ price: { currency, unit_amount: amount, recurring: { interval } }, quantity: 1 }] },
    discounts: [],
  };
}

function stripeLicenseSubscription(
  id: string,
  currency: string,
  users: number,
  status = "active",
  cancelAtPeriodEnd = false,
) {
  const plan = { tier: "team", interval: "month", bundle: false } as const;
  return {
    id,
    status,
    currency,
    cancel_at_period_end: cancelAtPeriodEnd,
    items: {
      data: [
        {
          price: {
            lookup_key: licenseLookupKey(plan),
            metadata: {
              [LICENSE_METADATA.kind]: LICENSE_METADATA_KIND,
              [LICENSE_METADATA.tier]: plan.tier,
              [LICENSE_METADATA.interval]: plan.interval,
            },
            currency,
            unit_amount: null,
            billing_scheme: "tiered",
            recurring: { interval: plan.interval },
          },
          quantity: users,
        },
      ],
    },
    discounts: [],
  };
}

type StripeAnswer = object | number | (() => object | number);

function stripeFetch(subscriptions: Record<string, StripeAnswer>, calls: string[]) {
  return async (input: string) => {
    calls.push(input);
    const url = new URL(input);
    if (url.origin !== "https://api.stripe.com") throw new Error(`Unexpected request: ${url.origin}`);
    const id = decodeURIComponent(url.pathname.replace("/v1/subscriptions/", ""));
    const stored = subscriptions[id];
    if (stored === undefined) throw new Error(`Unexpected Stripe subscription: ${id}`);
    const answer = typeof stored === "function" ? stored() : stored;
    return typeof answer === "number" ? new Response("{}", { status: answer }) : Response.json(answer);
  };
}

const SnapshotMetrics = Schema.Struct({
  snapshot_date: Schema.String,
  mrr: Schema.Int,
  arr: Schema.Int,
  renewing_mrr: Schema.Int,
  cancel_scheduled_mrr: Schema.Int,
  overdue_mrr: Schema.Int,
  trial_mrr: Schema.Int,
  paying_accounts: Schema.Int,
  paid_servers: Schema.Int,
  cancellations_scheduled: Schema.Int,
  license_mrr: Schema.Int,
  license_renewing_mrr: Schema.Int,
  license_cancel_scheduled_mrr: Schema.Int,
  license_overdue_mrr: Schema.Int,
  license_trial_mrr: Schema.Int,
  license_accounts: Schema.Int,
  licensed_users: Schema.Int,
  total_mrr: Schema.Int,
  total_arr: Schema.Int,
  skipped_subscriptions: Schema.Int,
});

function progressRows(database: DatabaseSync): number {
  return Number(database.prepare("SELECT COUNT(*) AS count FROM billing_snapshot_rows").get()?.count);
}

function readIds(calls: readonly string[]): string[] {
  return calls.map((url) => decodeURIComponent(new URL(url).pathname.replace("/v1/subscriptions/", "")));
}

function storedEvents(database: DatabaseSync): (typeof SnapshotMetrics.Type)[] {
  return database
    .prepare("SELECT properties_json FROM billing_analytics_events WHERE event_name = 'billing_snapshot'")
    .all()
    .map((row) => Schema.decodeUnknownSync(SnapshotMetrics)(JSON.parse(String(row.properties_json))));
}

async function snapshotSkipsTerminalAndBadRows() {
  const database = databaseWith([
    { id: "sub_canceled", status: "canceled" },
    { id: "sub_expired", status: "incomplete_expired" },
    { id: "sub_eur_1", status: "active", serverId: "server-1" },
    { id: "sub_eur_2", status: "active" },
    { id: "sub_usd_year", status: "past_due" },
    { id: "sub_trial", status: "trialing" },
    { id: "sub_missing", status: "active" },
    { id: "sub_weekly", status: "active" },
    { id: "sub_license", status: "active", licenseUsers: 7 },
    { id: "sub_license_canceled", status: "canceled", licenseUsers: 2 },
  ]);
  const queries: string[] = [];
  const calls: string[] = [];
  const fetcher = stripeFetch(
    {
      sub_eur_1: stripeSubscription("sub_eur_1", "active", "eur", 1_000, "month"),
      sub_eur_2: stripeSubscription("sub_eur_2", "active", "eur", 2_000, "month"),
      sub_usd_year: stripeSubscription("sub_usd_year", "past_due", "usd", 12_000, "year"),
      sub_trial: stripeSubscription("sub_trial", "trialing", "eur", 1_000, "month"),
      sub_missing: 404,
      sub_weekly: stripeSubscription("sub_weekly", "active", "eur", 1_000, "week"),
      sub_license: stripeLicenseSubscription("sub_license", "eur", 7),
    },
    calls,
  );
  const recordQuery = async (query: string) => {
    queries.push(query);
  };
  const bindings = { ...BINDINGS, DB: sqliteD1(database, recordQuery) };
  const exit = await Effect.runPromiseExit(captureBillingSnapshot(bindings, NOW, fetcher));
  check("the snapshot succeeds with bad rows", Exit.isSuccess(exit), exit);
  const read = calls.map((url) => new URL(url).pathname.replace("/v1/subscriptions/", "")).sort();
  check(
    "Stripe is read only for subscriptions that are not canceled or expired",
    JSON.stringify(read) ===
      JSON.stringify(
        ["sub_eur_1", "sub_eur_2", "sub_missing", "sub_trial", "sub_usd_year", "sub_weekly", "sub_license"].sort(),
      ),
    read,
  );
  const fxReads = queries.filter((query) => query.includes("FROM billing_fx_rates")).length;
  check("the EUR rate is read once", fxReads === 1, { fxReads });
  const [event] = storedEvents(database);
  const expected = {
    snapshot_date: DAY,
    mrr: 1_100 + 2_200 + 1_000,
    arr: (1_100 + 2_200 + 1_000) * 12,
    renewing_mrr: 1_100 + 2_200,
    cancel_scheduled_mrr: 0,
    overdue_mrr: 1_000,
    trial_mrr: 1_100,
    paying_accounts: 3,
    paid_servers: 1,
    cancellations_scheduled: 0,
    license_mrr: 11_000,
    license_renewing_mrr: 11_000,
    license_cancel_scheduled_mrr: 0,
    license_overdue_mrr: 0,
    license_trial_mrr: 0,
    license_accounts: 1,
    licensed_users: 7,
    total_mrr: 1_100 + 2_200 + 1_000 + 11_000,
    total_arr: (1_100 + 2_200 + 1_000 + 11_000) * 12,
    skipped_subscriptions: 2,
  };
  check("the event has the expected metrics", JSON.stringify(event) === JSON.stringify(expected), {
    expected,
    actual: event ?? null,
  });

  calls.length = 0;
  const again = await Effect.runPromiseExit(captureBillingSnapshot(bindings, NOW + 5 * 60_000, fetcher));
  check("a second run on the same day makes no Stripe call", Exit.isSuccess(again) && calls.length === 0, {
    calls,
  });
  check("a finished snapshot keeps no progress rows", progressRows(database) === 0, progressRows(database));
}

async function snapshotSplitsMrrByRenewalStatus() {
  const database = databaseWith([
    { id: "sub_renews", status: "active" },
    { id: "sub_cancels", status: "active" },
    { id: "sub_late", status: "past_due" },
    { id: "sub_late_cancels", status: "past_due" },
    { id: "sub_trial", status: "trialing" },
    { id: "sub_trial_cancels", status: "trialing" },
    { id: "sub_recovers", status: "active" },
    { id: "lic_renews", status: "active", licenseUsers: 7 },
    { id: "lic_cancels", status: "active", licenseUsers: 7 },
    { id: "lic_late", status: "past_due", licenseUsers: 7 },
    { id: "lic_trial", status: "trialing", licenseUsers: 7 },
    { id: "lic_trial_cancels", status: "trialing", licenseUsers: 7 },
  ]);
  let recoveryCalls = 0;
  const calls: string[] = [];
  const fetcher = stripeFetch(
    {
      sub_renews: stripeSubscription("sub_renews", "active", "usd", 1_000, "month"),
      sub_cancels: stripeSubscription("sub_cancels", "active", "usd", 200, "month", true),
      sub_late: stripeSubscription("sub_late", "past_due", "usd", 30, "month"),
      sub_late_cancels: stripeSubscription("sub_late_cancels", "past_due", "usd", 4, "month", true),
      sub_trial: stripeSubscription("sub_trial", "trialing", "usd", 60_000, "year"),
      sub_trial_cancels: stripeSubscription("sub_trial_cancels", "trialing", "usd", 700, "month", true),
      sub_recovers: () => {
        recoveryCalls += 1;
        return recoveryCalls === 1 ? 503 : stripeSubscription("sub_recovers", "active", "usd", 10_000, "month");
      },
      lic_renews: stripeLicenseSubscription("lic_renews", "eur", 7),
      lic_cancels: stripeLicenseSubscription("lic_cancels", "eur", 7, "active", true),
      lic_late: stripeLicenseSubscription("lic_late", "eur", 7, "past_due"),
      lic_trial: stripeLicenseSubscription("lic_trial", "eur", 7, "trialing"),
      lic_trial_cancels: stripeLicenseSubscription("lic_trial_cancels", "eur", 7, "trialing", true),
    },
    calls,
  );
  const bindings = { ...BINDINGS, DB: sqliteD1(database) };
  const first = await Effect.runPromiseExit(captureBillingSnapshot(bindings, NOW, fetcher));
  const waiting = storedEvents(database).length === 0 && progressRows(database) === 12;
  calls.length = 0;
  const second = await Effect.runPromiseExit(captureBillingSnapshot(bindings, NOW + 5 * 60_000, fetcher));
  check(
    "the next tick takes the trials from the saved progress",
    Exit.isSuccess(first) && waiting && Exit.isSuccess(second) && JSON.stringify(readIds(calls)) === '["sub_recovers"]',
    { waiting, calls: readIds(calls) },
  );
  const [event] = storedEvents(database);
  const expected = {
    snapshot_date: DAY,
    mrr: 11_234,
    arr: 11_234 * 12,
    renewing_mrr: 11_000,
    cancel_scheduled_mrr: 200,
    overdue_mrr: 34,
    trial_mrr: 5_000,
    paying_accounts: 5,
    paid_servers: 0,
    cancellations_scheduled: 2,
    license_mrr: 33_000,
    license_renewing_mrr: 11_000,
    license_cancel_scheduled_mrr: 11_000,
    license_overdue_mrr: 11_000,
    license_trial_mrr: 11_000,
    license_accounts: 3,
    licensed_users: 21,
    total_mrr: 44_234,
    total_arr: 44_234 * 12,
    skipped_subscriptions: 0,
  };
  check(
    "MRR is split by renewal status, and trials stay outside MRR",
    JSON.stringify(event) === JSON.stringify(expected),
    {
      expected,
      actual: event ?? null,
    },
  );
}

async function transientStripeFailureIsRetriedThenSkipped() {
  const database = databaseWith([
    { id: "sub_ok", status: "active" },
    { id: "sub_recovers", status: "active" },
    { id: "sub_unavailable", status: "active" },
  ]);
  let recoveryCalls = 0;
  const calls: string[] = [];
  const fetcher = stripeFetch(
    {
      sub_ok: stripeSubscription("sub_ok", "active", "eur", 1_000, "month"),
      sub_recovers: () => {
        recoveryCalls += 1;
        if (recoveryCalls === 1) throw new Error("Too many subrequests.");
        return stripeSubscription("sub_recovers", "active", "eur", 2_000, "month");
      },
      sub_unavailable: 503,
    },
    calls,
  );
  const bindings = { ...BINDINGS, DB: sqliteD1(database) };
  const ticks: { exit: string; calls: string[]; events: number }[] = [];
  for (let tick = 0; tick < 4; tick += 1) {
    calls.length = 0;
    const exit = await Effect.runPromiseExit(captureBillingSnapshot(bindings, NOW + tick * 5 * 60_000, fetcher));
    ticks.push({
      exit: Exit.isSuccess(exit) ? "success" : JSON.stringify(exit.cause),
      calls: readIds(calls).sort(),
      events: storedEvents(database).length,
    });
  }
  check(
    "a transient error does not fail a tick",
    ticks.every((tick) => tick.exit === "success"),
    ticks,
  );
  check(
    "only the failed rows are read again, and the day finishes after three attempts",
    JSON.stringify(ticks.map((tick) => [tick.calls, tick.events])) ===
      JSON.stringify([
        [["sub_ok", "sub_recovers", "sub_unavailable"], 0],
        [["sub_recovers", "sub_unavailable"], 0],
        [["sub_unavailable"], 1],
        [[], 1],
      ]),
    ticks,
  );
  const [event] = storedEvents(database);
  check(
    "the row that recovers is counted and the row that does not is skipped",
    event?.mrr === 1_100 + 2_200 && event.paying_accounts === 2 && event.skipped_subscriptions === 1,
    event ?? null,
  );
}

async function stripeReadsAreBoundedPerTick() {
  const total = 400;
  const database = databaseWith(
    Array.from({ length: total }, (_, index) => ({ id: `sub_${String(index).padStart(4, "0")}`, status: "active" })),
  );
  const subscriptions: Record<string, StripeAnswer> = {};
  for (let index = 0; index < total; index += 1) {
    const id = `sub_${String(index).padStart(4, "0")}`;
    subscriptions[id] = stripeSubscription(id, "active", "eur", 1_000, "month");
  }
  const calls: string[] = [];
  const fetcher = stripeFetch(subscriptions, calls);
  const bindings = { ...BINDINGS, DB: sqliteD1(database) };
  const perTick: { calls: number; events: number }[] = [];
  const allReads: string[] = [];
  for (let tick = 0; tick < 4; tick += 1) {
    calls.length = 0;
    const exit = await Effect.runPromiseExit(captureBillingSnapshot(bindings, NOW + tick * 5 * 60_000, fetcher));
    if (Exit.isFailure(exit)) throw new Error(`Tick ${tick} failed: ${JSON.stringify(exit.cause)}`);
    allReads.push(...readIds(calls));
    perTick.push({ calls: calls.length, events: storedEvents(database).length });
  }
  check(
    "each tick reads at most 150 subscriptions, and the day finishes in three ticks",
    JSON.stringify(perTick) ===
      JSON.stringify([
        { calls: 150, events: 0 },
        { calls: 150, events: 0 },
        { calls: 100, events: 1 },
        { calls: 0, events: 1 },
      ]),
    perTick,
  );
  check("each subscription is read once", new Set(allReads).size === total && allReads.length === total, {
    reads: allReads.length,
    distinct: new Set(allReads).size,
  });
  const [event] = storedEvents(database);
  check(
    "the bounded snapshot has the metrics of every subscription",
    event?.mrr === total * 1_100 && event.paying_accounts === total && event.skipped_subscriptions === 0,
    event ?? null,
  );
}

async function persistentStripeOutageStopsRetrying() {
  const total = 20;
  const rows = Array.from({ length: total }, (_, index) => ({ id: `sub_down_${index}`, status: "active" }));
  const database = databaseWith(rows);
  const calls: string[] = [];
  const fetcher = stripeFetch(Object.fromEntries(rows.map((row) => [row.id, 503])), calls);
  const bindings = { ...BINDINGS, DB: sqliteD1(database) };
  const perTick: number[] = [];
  let lastExit = "";
  for (let tick = 0; tick < 20; tick += 1) {
    calls.length = 0;
    const exit = await Effect.runPromiseExit(captureBillingSnapshot(bindings, NOW + tick * 5 * 60_000, fetcher));
    lastExit = Exit.isSuccess(exit) ? "success" : JSON.stringify(exit.cause);
    perTick.push(calls.length);
  }
  check(
    "a tick stops after five transient errors",
    perTick.every((count) => count <= 5),
    perTick,
  );
  check(
    "each subscription gets at most three Stripe reads in a day",
    perTick.reduce((sum, count) => sum + count, 0) === total * 3 && perTick.slice(-4).every((count) => count === 0),
    perTick,
  );
  check(
    "a day with every row failed stores no event and reports the Stripe error",
    storedEvents(database).length === 0 && lastExit.includes('"stripe"'),
    lastExit,
  );
}

async function allRowsBadFailsTheRun() {
  const database = databaseWith([
    { id: "sub_other_1", status: "active" },
    { id: "sub_other_2", status: "past_due" },
    { id: "sub_closed", status: "canceled" },
  ]);
  const fetcher = stripeFetch({ sub_other_1: 404, sub_other_2: 404 }, []);
  const exit = await Effect.runPromiseExit(
    captureBillingSnapshot({ ...BINDINGS, DB: sqliteD1(database) }, NOW, fetcher),
  );
  const code = Exit.isFailure(exit) ? JSON.stringify(exit.cause) : null;
  check(
    "a 404 for every open subscription fails the run",
    Exit.isFailure(exit) && code?.includes('"missing_subscription"') === true,
    code,
  );
  check("a run with every row bad stores no event", storedEvents(database).length === 0);
}

let completed = false;
let passed = false;
try {
  await snapshotSkipsTerminalAndBadRows();
  await snapshotSplitsMrrByRenewalStatus();
  await transientStripeFailureIsRetriedThenSkipped();
  await stripeReadsAreBoundedPerTick();
  await persistentStripeOutageStopsRetrying();
  await allRowsBadFailsTheRun();
  completed = true;
} finally {
  passed = await reportChecks(OUT, checks, { completed });
}
if (!passed) process.exit(1);
