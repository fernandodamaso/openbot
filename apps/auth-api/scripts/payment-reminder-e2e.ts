import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BILLING_METADATA } from "@openbot/contracts/billing";
import { CUSTOM_SERVER_METADATA_KIND } from "@openbot/contracts/custom-server-plans";
import { LICENSE_METADATA } from "@openbot/contracts/license";
import { Effect, Schema } from "effect";
import { createHostedBilling } from "../src/server/hosted-billing";
import { mailAddressHasher } from "../src/server/mail-guard";
import { DUE_REMINDERS_SQL, deliverPaymentReminders, PAYMENT_DUE_SQL } from "../src/server/payment-reminders";
import { SIGNAL_ENTRY_CRON } from "../src/server/signal-entry-failover";
import { createWorkerHandler } from "../src/server/worker-handler";
import { createChecks, reportChecks } from "./e2e-checks";
import { sqliteD1 } from "./sqlite-d1";

const ROOT = resolve(import.meta.dirname, "../../..");
const OUT = join(ROOT, ".openbot-build", "payment-reminder-e2e");
const MIGRATIONS = join(ROOT, "apps", "auth-api", "migrations");
const WEBHOOK_SECRET = "whsec_test";
const HASH_SECRET = "local-email-secret";
const DAY = 24 * 60 * 60_000;
const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 1, 12);
const OWNER = { id: "owner", email: "owner@example.test" };
const MEMBER = { id: "member", email: "member@example.test" };
const SERVER_ID = "0b0f6f0e-6f0f-4a55-9a51-2f5a4e7b8c01";
const CONFIGURATION = "LON-01.24.500.usd";
const PAYMENT_LINK = "https://openbot.run/app?billing=payment";

type SubscriptionId = "sub_server" | "sub_storage" | "sub_configured" | "sub_custom" | "sub_license";

interface FakeInvoice {
  id: string;
  status: string;
  billing_reason: string;
  amount_due: number;
  next_payment_attempt: number | null;
}

interface FakeSubscription {
  id: string;
  status: string;
  cancel_at_period_end: boolean;
  cancel_at?: number;
  latest_invoice: FakeInvoice;
  metadata: Record<string, string>;
  [key: string]: unknown;
}

interface WebhookObject extends Partial<FakeInvoice> {
  id: string;
  subscription?: string;
  attempt_count?: number;
  currency?: string;
}

const mail = Schema.Struct({
  message: Schema.Struct({
    email: Schema.String,
    content: Schema.Struct({ subject: Schema.String, text: Schema.String, html: Schema.String }),
  }),
});
type Mail = (typeof mail.Type)["message"];

const { checks, check } = createChecks();

function migratedDatabase(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  for (const name of readdirSync(MIGRATIONS).sort()) database.exec(readFileSync(join(MIGRATIONS, name), "utf8"));
  for (const user of [OWNER, MEMBER])
    database
      .prepare("INSERT INTO users(id, identity_key, email, created_at, updated_at) VALUES (?, ?, ?, 1, 1)")
      .run(user.id, `email:${user.email}`, user.email);
  return database;
}

function addServer(database: DatabaseSync, configuration: string | null) {
  database
    .prepare(
      `INSERT INTO hosted_servers(server_id, owner_user_id, name, size, plan, billing_interval, currency, configuration,
         desired_state, observed_state, idempotency_key, created_at, updated_at)
       VALUES (?, ?, 'Studio <server>', 'default', 'standard', 'month', 'usd', ?, 'running', 'running', 'key', 1, 1)`,
    )
    .run(SERVER_ID, OWNER.id, configuration);
}

function addOffer(database: DatabaseSync) {
  database
    .prepare(
      `INSERT INTO custom_server_offers(host_id, plan_name, amount, currency, billing_interval, vcpu, memory_gb,
         storage_gb, personalized_support, created_at, updated_at)
       VALUES (?, 'Studio Max', 90000, 'usd', 'month', 24, 120, 1100, 1, 1, 1)`,
    )
    .run(SERVER_ID);
}

function price(id: string, lookupKey: string | null, amount: number) {
  return {
    id,
    lookup_key: lookupKey,
    metadata: {},
    currency: "usd",
    unit_amount: amount,
    recurring: { interval: "month" },
  };
}

function subscription(id: SubscriptionId): FakeSubscription {
  const periodEnd = Math.floor(START / 1000) + 30 * 24 * 3600;
  const item = (name: string, value: ReturnType<typeof price>, quantity = 1) => ({
    id: name,
    current_period_end: periodEnd,
    quantity,
    price: value,
  });
  const server = { [BILLING_METADATA.userId]: OWNER.id, [BILLING_METADATA.serverId]: SERVER_ID };
  const standard = item("si_plan", price("price_standard", "openbot_standard_month", 3500));
  const variants: Record<SubscriptionId, { metadata: Record<string, string>; items: ReturnType<typeof item>[] }> = {
    sub_server: { metadata: server, items: [standard] },
    sub_storage: {
      metadata: server,
      items: [standard, item("si_storage", price("price_storage", "openbot_storage_standard_1_month", 1000))],
    },
    sub_configured: {
      metadata: { ...server, openbot_configuration: CONFIGURATION },
      items: [item("si_plan", price("price_inline", null, 85_500))],
    },
    sub_custom: {
      metadata: { ...server, [LICENSE_METADATA.kind]: CUSTOM_SERVER_METADATA_KIND },
      items: [item("si_plan", price("price_offer", null, 90_000))],
    },
    sub_license: {
      metadata: { [BILLING_METADATA.userId]: OWNER.id },
      items: [item("si_license", price("price_license", "openbot_license_month", 1000), 7)],
    },
  };
  const variant = variants[id];
  return {
    id,
    customer: "cus_owner",
    status: "active",
    currency: "usd",
    cancel_at_period_end: false,
    metadata: variant.metadata,
    items: { data: variant.items },
    latest_invoice: {
      id: "in_first",
      status: "paid",
      billing_reason: "subscription_create",
      amount_due: 3500,
      next_payment_attempt: null,
    },
  };
}

function start(id: SubscriptionId) {
  const database = migratedDatabase();
  if (id === "sub_custom") addOffer(database);
  else if (id !== "sub_license") addServer(database, id === "sub_configured" ? CONFIGURATION : null);
  const clock = { now: START };
  const live: { value: FakeSubscription; failure: number; reads: number; slowRead: Promise<void> | null } = {
    value: subscription(id),
    failure: 0,
    reads: 0,
    slowRead: null,
  };
  const messages: Mail[] = [];
  const relay: { failure: string | null; calls: number } = { failure: null, calls: 0 };
  const work: Promise<void>[] = [];
  const d1 = sqliteD1(database);
  const stripe = async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input);
    if (pathname === "/v1/invoice_payments") return Response.json({ data: [], has_more: false });
    if (pathname !== `/v1/subscriptions/${id}` || (init?.method ?? "GET") !== "GET")
      return Response.json({ error: { type: "api_error" } }, { status: 500 });
    live.reads += 1;
    if (live.failure) return Response.json({ error: { type: "api_error" } }, { status: live.failure });
    const { value, slowRead } = live;
    live.slowRead = null;
    if (slowRead) await slowRead;
    return Response.json(value);
  };
  const bindings = {
    DB: d1,
    STRIPE_SECRET_KEY: "sk_test_none",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    SITE_REPORT_HASH_SECRET: HASH_SECRET,
    EMAIL_SMTP_HOST: "smtp.example.test",
    EMAIL_SMTP_PORT: "465",
    EMAIL_SMTP_USERNAME: "mail@example.test",
    EMAIL_SMTP_PASSWORD: "local-password",
    EMAIL_FROM: "mail@example.test",
    EMAIL_RELAY: {
      async fetch(input: RequestInfo | URL, init?: RequestInit) {
        const { message } = Schema.decodeUnknownSync(mail)(await new Request(input, init).json());
        if (!/payment failed/iu.test(message.content.subject)) return new Response(null, { status: 204 });
        relay.calls += 1;
        if (relay.failure) return Response.json({ error: relay.failure }, { status: 502 });
        messages.push(message);
        return new Response(null, { status: 204 });
      },
      connect: () => {
        throw new Error("The local mail relay must not open a socket.");
      },
    },
  };
  globalThis.fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) =>
      stripe(input instanceof Request ? input.url : String(input), init),
    { preconnect: () => {} },
  );
  const { billing } = createHostedBilling(bindings, {
    removeHost: () => Effect.void,
    planChanged: () => Effect.void,
    licenseChanged: () => Effect.void,
    seatChanged: () => Effect.void,
    schedule: (effect) => work.push(Effect.runPromise(effect)),
    now: () => clock.now,
    fetch: stripe,
  });
  if (!billing) throw new Error("Billing is off.");
  let sent = 0;
  const deliver = async (type: string, object: WebhookObject, eventId?: string) => {
    sent += 1;
    const created = Math.floor(clock.now / 1000);
    const payload = JSON.stringify({ id: eventId ?? `evt_${sent}`, type, created, data: { object } });
    const signature = createHmac("sha256", WEBHOOK_SECRET).update(`${created}.${payload}`).digest("hex");
    await Effect.runPromise(billing.handleWebhook(payload, `t=${created},v1=${signature}`));
    await Promise.all(work.splice(0));
  };
  const change = (patch: Partial<FakeSubscription>) => {
    live.value = { ...live.value, ...patch };
  };
  const synced = () => deliver("customer.subscription.updated", { id });
  const tick = () => Effect.runPromise(deliverPaymentReminders(bindings, { track: () => {} }, clock.now));
  const tickAt = async (now: number) => {
    clock.now = now;
    await tick();
  };
  const dailyTicksUntil = async (days: number) => {
    for (let now = clock.now + DAY / 2; now <= START + days * DAY; now += DAY / 2) await tickAt(now);
  };
  const failureEvent = (invoiceId: string, attempt: number, eventId?: string) =>
    deliver(
      "invoice.payment_failed",
      { ...live.value.latest_invoice, id: invoiceId, subscription: id, attempt_count: attempt, currency: "usd" },
      eventId,
    );
  const failRenewal = async (invoiceId = "in_renewal", eventId = "evt_failed") => {
    change({
      status: "past_due",
      latest_invoice: {
        id: invoiceId,
        status: "open",
        billing_reason: "subscription_cycle",
        amount_due: 4500,
        next_payment_attempt: Math.floor((clock.now + 3 * DAY) / 1000),
      },
    });
    await failureEvent(invoiceId, 1, eventId);
  };
  const pay = async () => {
    change({ status: "active", latest_invoice: { ...live.value.latest_invoice, status: "paid" } });
    await deliver("invoice.paid", { id: live.value.latest_invoice.id, subscription: id, currency: "usd" });
  };
  const due = async (userId: string) => (await Effect.runPromise(billing.getPaymentDue(userId))).products.join();
  const subjects = () => messages.map((message) => message.content.subject);
  const row = () =>
    database.prepare("SELECT stage, open, attempts, next_attempt_at FROM billing_payment_reminders").get();
  return {
    database,
    bindings,
    clock,
    live,
    relay,
    messages,
    subjects,
    row,
    due,
    change,
    deliver,
    failureEvent,
    failRenewal,
    synced,
    pay,
    tick,
    tickAt,
    dailyTicksUntil,
  };
}

const PRODUCTS: { id: SubscriptionId; name: string; banner: string; details: string[] }[] = [
  {
    id: "sub_server",
    name: "Standard server plan",
    banner: "server",
    details: ["Plan: Standard", "Server: Studio <server>", "$45"],
  },
  {
    id: "sub_storage",
    name: "Standard server plan",
    banner: "server",
    details: ["Plan: Standard", "Storage: ", "$45"],
  },
  { id: "sub_configured", name: "custom server", banner: "server", details: ["Plan: Custom", "Storage: ", "$45"] },
  { id: "sub_custom", name: "server plan Studio Max", banner: "server", details: ["Plan: Studio Max", "$45"] },
  { id: "sub_license", name: "Team license", banner: "license", details: ["License: Team license", "Seats: 7", "$45"] },
];

async function eachProductGetsThreeEmails() {
  for (const { id, name, banner, details } of PRODUCTS) {
    const flow = start(id);
    await flow.synced();
    check(`${id}: a paid plan shows no banner`, (await flow.due(OWNER.id)) === "");
    await flow.failRenewal();
    await flow.tick();
    const [first] = flow.messages;
    check(
      `${id}: a failed renewal sends one email at once to the owner with the product name`,
      flow.messages.length === 1 &&
        first?.email === OWNER.email &&
        first.content.subject.includes(id === "sub_license" ? "license" : name),
      flow.subjects(),
    );
    check(
      `${id}: the email has the plan, the amount, the next try and one link to fix the payment`,
      [...details, "Next try: ", PAYMENT_LINK].every((text) => first?.content.text.includes(text)) &&
        !first?.content.html.includes("Studio <server>"),
      first?.content.text,
    );
    check(
      `${id}: the owner sees the past-due state and another member does not`,
      (await flow.due(OWNER.id)) === banner && (await flow.due(MEMBER.id)) === "",
      { owner: await flow.due(OWNER.id), member: await flow.due(MEMBER.id) },
    );
    await flow.failRenewal();
    await flow.failureEvent("in_renewal", 1);
    await flow.failureEvent("in_renewal", 2);
    await flow.synced();
    await flow.tick();
    check(
      `${id}: a repeated webhook and a second failed try send no email`,
      flow.messages.length === 1,
      flow.subjects(),
    );
    await flow.dailyTicksUntil(4);
    check(`${id}: no reminder goes out before the middle`, flow.messages.length === 1, flow.subjects());
    await flow.dailyTicksUntil(30);
    check(
      `${id}: one reminder goes out in the middle and one last reminder, and then no more`,
      flow.messages.length === 3 &&
        flow.subjects()[1] === `Reminder: payment failed for your OpenBot ${name}` &&
        flow.subjects()[2] === `Last reminder: payment failed for your OpenBot ${name}` &&
        Boolean(flow.messages[2]?.content.text.includes("This is our last reminder.")) &&
        flow.messages.slice(1).every((message) => message.content.text.includes(PAYMENT_LINK)),
      flow.subjects(),
    );
    await flow.pay();
    check(`${id}: the banner goes away when the payment succeeds`, (await flow.due(OWNER.id)) === "");
  }
}

async function nothingAfterTheEnd() {
  const endings: { name: string; end: (flow: ReturnType<typeof start>) => Promise<void> }[] = [
    { name: "a success", end: (flow) => flow.pay() },
    {
      name: "a success with no webhook",
      end: async (flow) =>
        flow.change({ status: "active", latest_invoice: { ...flow.live.value.latest_invoice, status: "paid" } }),
    },
    {
      name: "a cancel at the period end",
      end: async (flow) => {
        flow.change({ cancel_at_period_end: true });
        await flow.synced();
      },
    },
    {
      name: "the end of the subscription",
      end: async (flow) => {
        flow.database.exec("UPDATE hosted_servers SET desired_state = 'stopped', observed_state = 'stopped'");
        flow.change({ status: "canceled" });
        await flow.deliver("customer.subscription.deleted", { id: flow.live.value.id });
      },
    },
    {
      name: "a deleted subscription in Stripe",
      end: async (flow) => {
        flow.live.failure = 404;
      },
    },
    {
      name: "a closed account",
      end: async (flow) => {
        flow.database.prepare("UPDATE users SET deleted_at = 1 WHERE id = ?").run(OWNER.id);
      },
    },
  ];
  for (const id of ["sub_server", "sub_license"] as const)
    for (const { name, end } of endings) {
      const flow = start(id);
      await flow.synced();
      await flow.failRenewal();
      await flow.tick();
      await flow.tickAt(START + 2 * DAY);
      await end(flow);
      await flow.dailyTicksUntil(30);
      check(`${id}: no reminder goes out after ${name}`, flow.messages.length === 1, flow.subjects());
    }
}

async function successBeforeTheFirstTick() {
  const flow = start("sub_server");
  await flow.synced();
  await flow.failRenewal();
  await flow.pay();
  await flow.dailyTicksUntil(30);
  check("a payment that succeeds before the first check sends no email", flow.messages.length === 0, flow.subjects());
}

async function lateFailureEvent() {
  const flow = start("sub_server");
  await flow.synced();
  await flow.failRenewal();
  await flow.tick();
  await flow.pay();
  await flow.failureEvent("in_renewal", 1);
  await flow.dailyTicksUntil(30);
  check(
    "a failure event that arrives after the payment sends no email",
    flow.messages.length === 1 && (await flow.due(OWNER.id)) === "",
    flow.subjects(),
  );
}

async function readsInTheWrongOrder() {
  for (const id of ["sub_server", "sub_custom"] as const) {
    const flow = start(id);
    const during = async (slow: () => Promise<void>, meanwhile: () => Promise<void>) => {
      const read = Promise.withResolvers<void>();
      const reads = flow.live.reads;
      flow.live.slowRead = read.promise;
      const waiting = slow();
      while (flow.live.reads === reads) await new Promise((resolve) => setImmediate(resolve));
      flow.clock.now += MINUTE;
      await meanwhile();
      read.resolve();
      await waiting;
    };
    await flow.synced();
    await during(flow.synced, () => flow.failRenewal());
    await flow.tick();
    check(
      `${id}: an old read of a paid plan does not hide a newer failure`,
      flow.row()?.open === 1 && flow.messages.length === 1 && (await flow.due(OWNER.id)) === "server",
      flow.row(),
    );
    await flow.pay();
    flow.clock.now += 30 * DAY;
    await during(() => flow.failRenewal("in_next", "evt_next"), flow.pay);
    check(
      `${id}: an old read of a failure does not open a newer paid plan`,
      flow.row()?.open === 0 && (await flow.due(OWNER.id)) === "",
      flow.row(),
    );
  }
}

async function unpaidCustomServer() {
  const flow = start("sub_custom");
  await flow.synced();
  await flow.failRenewal();
  await flow.tick();
  flow.change({ status: "unpaid" });
  await flow.synced();
  await flow.dailyTicksUntil(40);
  check(
    "a custom server that stays unpaid keeps the banner and gets no more emails",
    (await flow.due(OWNER.id)) === "server" && flow.messages.length === 1,
    { row: flow.row(), subjects: flow.subjects() },
  );
  await flow.pay();
  check("the banner of an unpaid custom server goes away after the payment", (await flow.due(OWNER.id)) === "");
}

async function firstPaymentFails() {
  for (const id of ["sub_server", "sub_license"] as const) {
    const flow = start(id);
    flow.database.exec("UPDATE hosted_servers SET observed_state = 'awaiting_payment'");
    flow.change({
      status: "incomplete",
      latest_invoice: { ...flow.live.value.latest_invoice, status: "open" },
    });
    await flow.deliver("customer.subscription.created", { id });
    await flow.failureEvent("in_first", 1);
    flow.database.exec("UPDATE hosted_servers SET observed_state = 'running'");
    flow.change({ status: "past_due" });
    await flow.failureEvent("in_first", 2);
    await flow.dailyTicksUntil(30);
    check(
      `${id}: a first payment that fails sends no email`,
      flow.messages.length === 0 && flow.row() === undefined,
      flow.subjects(),
    );
  }
}

async function cancelUndoAndNextRenewal() {
  const flow = start("sub_server");
  await flow.synced();
  await flow.failRenewal();
  await flow.tick();
  flow.change({ cancel_at_period_end: true });
  await flow.synced();
  check("the banner goes away after a cancel", (await flow.due(OWNER.id)) === "");
  flow.change({ cancel_at_period_end: false });
  flow.clock.now = START + DAY;
  await flow.synced();
  await flow.tick();
  check("an undone cancel does not send the first email again", flow.messages.length === 1, flow.subjects());
  await flow.dailyTicksUntil(30);
  check("an undone cancel keeps the two reminders", flow.messages.length === 3, flow.subjects());
  await flow.pay();
  await flow.failRenewal("in_next", "evt_next");
  await flow.tick();
  check(
    "a failure of the next renewal starts with a first email again",
    flow.messages.length === 4 && flow.subjects()[3] === "Payment failed for your OpenBot Standard server plan",
    flow.subjects(),
  );
}

async function twoWorkers() {
  const flow = start("sub_server");
  await flow.synced();
  await flow.failRenewal();
  await Promise.all([flow.tick(), flow.tick(), flow.tick()]);
  check("three checks at the same time send one email", flow.messages.length === 1, flow.subjects());
  flow.clock.now = START + 5 * DAY;
  await Promise.all([flow.tick(), flow.tick()]);
  check("two checks at the same time send one reminder", flow.messages.length === 2, flow.subjects());
}

async function longPauseOfTheWorker() {
  const flow = start("sub_server");
  await flow.synced();
  await flow.failRenewal();
  await flow.tick();
  await flow.tickAt(START + 12 * DAY);
  await flow.tickAt(START + 12 * DAY + MINUTE);
  check(
    "a check that was off for a long time does not send two reminders together",
    flow.messages.length === 2,
    flow.subjects(),
  );
}

async function deliveryFailures() {
  const retried = start("sub_server");
  await retried.synced();
  await retried.failRenewal();
  retried.relay.failure = "smtp_connection_failed";
  await retried.tick();
  check(
    "a send that failed waits for the next check",
    retried.messages.length === 0 && retried.row()?.stage === "first",
  );
  retried.relay.failure = null;
  await retried.tick();
  await retried.tickAt(START + 2 * MINUTE);
  await retried.tickAt(START + 3 * MINUTE);
  check("a send that failed goes out one time after a retry", retried.messages.length === 1, retried.subjects());

  const limited = start("sub_server");
  await limited.synced();
  await limited.failRenewal();
  limited.relay.failure = "smtp_connection_failed";
  for (let minute = 0; minute < 60; minute += 1) await limited.tickAt(START + minute * MINUTE);
  check("one email gets at most three tries", limited.relay.calls === 3, limited.relay.calls);

  const uncertain = start("sub_server");
  await uncertain.synced();
  await uncertain.failRenewal();
  uncertain.relay.failure = "smtp_delivery_unknown";
  for (let minute = 0; minute < 60; minute += 1) await uncertain.tickAt(START + minute * MINUTE);
  check("an email that maybe went out is not sent again", uncertain.relay.calls === 1, uncertain.relay.calls);

  const offline = start("sub_server");
  await offline.synced();
  await offline.failRenewal();
  offline.live.failure = 500;
  await offline.tick();
  offline.live.failure = 0;
  await offline.tickAt(START + 20 * MINUTE);
  check(
    "a Stripe error sends nothing and the next check sends the email",
    offline.messages.length === 1,
    offline.subjects(),
  );
}

async function suppressedAddress() {
  const flow = start("sub_server");
  await flow.synced();
  await flow.failRenewal();
  const address = await Effect.runPromise(mailAddressHasher(HASH_SECRET)(OWNER.email));
  flow.database.prepare("INSERT INTO mail_suppressions VALUES (?, 'complaint', ?, ?)").run(address, START, START);
  await flow.dailyTicksUntil(30);
  check("a suppressed address gets no email", flow.messages.length === 0 && flow.relay.calls === 0, flow.subjects());
}

async function workerSchedule() {
  const flow = start("sub_server");
  await flow.synced();
  await flow.failRenewal();
  const worker = createWorkerHandler(async () => new Response("ok"));
  await worker.scheduled({ scheduledTime: START, cron: SIGNAL_ENTRY_CRON }, flow.bindings);
  await worker.scheduled({ scheduledTime: START + MINUTE, cron: SIGNAL_ENTRY_CRON }, flow.bindings);
  check("the scheduled work of the Worker sends the email one time", flow.messages.length === 1, flow.subjects());
}

function queryPlans() {
  const { database } = start("sub_server");
  const queries: Record<string, { sql: string; values: (string | number)[] }> = {
    due: { sql: DUE_REMINDERS_SQL, values: [1] },
    paymentDue: { sql: PAYMENT_DUE_SQL, values: ["owner"] },
    offers: { sql: "SELECT plan_name FROM custom_server_offers WHERE stripe_subscription_id = ?", values: ["sub"] },
  };
  const plans = Object.entries(queries).map(([name, { sql, values }]) => ({
    name,
    plan: database
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...values)
      .map((step) => String(step.detail)),
  }));
  check(
    "each new query uses an index",
    plans.every(
      ({ plan }) => plan.some((step) => step.startsWith("SEARCH")) && plan.every((step) => !step.startsWith("SCAN")),
    ),
    plans,
  );
}

let failure: unknown;
try {
  await eachProductGetsThreeEmails();
  await nothingAfterTheEnd();
  await successBeforeTheFirstTick();
  await lateFailureEvent();
  await readsInTheWrongOrder();
  await unpaidCustomServer();
  await firstPaymentFails();
  await cancelUndoAndNextRenewal();
  await twoWorkers();
  await longPauseOfTheWorker();
  await deliveryFailures();
  await suppressedAddress();
  await workerSchedule();
  queryPlans();
} catch (error) {
  failure = error;
}
if (!(await reportChecks(OUT, checks, { failure }))) process.exit(1);
