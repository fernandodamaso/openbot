import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  BILLING_CURRENCIES,
  BILLING_INTERVALS,
  BILLING_PLANS,
  type BillingInterval,
  billingListPrices,
  billingLookupKey,
} from "@openbot/contracts/billing";
import { parseHostedServerCatalog } from "@openbot/contracts/hosted-servers";
import {
  LICENSE_METADATA,
  LICENSE_METADATA_KIND,
  LICENSE_PLANS,
  licenseLookupKey,
  licensePlanPrice,
  parseLicenseState,
} from "@openbot/contracts/license";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { plugin } from "bun";
import { Effect } from "effect";
import { BillingSales } from "../src/server/billing-sales";
import { defaultCheckoutInterval, parseCheckoutIntervalMode } from "../src/server/checkout-interval";
import { SalesAnalyticsDelivery } from "../src/server/sales-analytics-delivery";
import { requireWorkerBindings } from "../src/server/types";
import { createChecks, reportChecks } from "./e2e-checks";
import { createFileRoute, shimRouteHandler } from "./file-route-shim";
import { sqliteD1 } from "./sqlite-d1";

interface TrackedAction {
  accountId: string;
  action: string;
  interval: string;
  defaultInterval: string;
}

const app = resolve(import.meta.dirname, "..");
const out = resolve(app, "../../.openbot-build/checkout-interval");
const origin = "https://account.openbot.test";
const now = Date.now();
const { checks, check } = createChecks();
const pending: Promise<unknown>[] = [];
const tracked: TrackedAction[] = [];
const sessions: URLSearchParams[] = [];
const unexpected: string[] = [];
const originalFetch = globalThis.fetch;
let stripeWorks = true;

const priceAmounts = (amount: (currency: (typeof BILLING_CURRENCIES)[number]) => number) => ({
  currency: "eur",
  unit_amount: amount("eur"),
  currency_options: Object.fromEntries(
    BILLING_CURRENCIES.map((currency) => [currency, { unit_amount: amount(currency) }]),
  ),
});
const prices = [
  ...BILLING_PLANS.flatMap((plan) =>
    BILLING_INTERVALS.map((interval) => ({
      id: `price_server_${plan.id}_${interval}`,
      lookup_key: billingLookupKey(plan.id, interval),
      metadata: {},
      ...priceAmounts((currency) => billingListPrices(plan.id, interval)[currency]),
    })),
  ),
  ...LICENSE_PLANS.map((plan) => ({
    id: `price_license_${plan.tier}_${plan.bundle ? "bundle_" : ""}${plan.interval}`,
    lookup_key: licenseLookupKey(plan),
    metadata: {
      [LICENSE_METADATA.kind]: LICENSE_METADATA_KIND,
      [LICENSE_METADATA.tier]: plan.tier,
      [LICENSE_METADATA.interval]: plan.interval,
      [LICENSE_METADATA.bundle]: String(plan.bundle),
    },
    ...priceAmounts((currency) => licensePlanPrice(plan, currency).base),
  })),
];

async function fakeFetch(input: string | URL | Request, init?: RequestInit) {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  if (url.pathname.endsWith("/track")) {
    const body = JSON.parse(String(init?.body));
    if (isDynamicRecord(body) && isDynamicRecord(body.payload) && isDynamicRecord(body.payload.properties)) {
      const { action, interval, default_interval: defaultInterval } = body.payload.properties;
      tracked.push({
        accountId: String(body.payload.profileId),
        action: String(action),
        interval: String(interval),
        defaultInterval: String(defaultInterval),
      });
    }
    return Response.json({});
  }
  if (url.origin !== "https://api.stripe.com") {
    unexpected.push(`${method} ${url.origin}${url.pathname}`);
    return Response.json({}, { status: 404 });
  }
  if (!stripeWorks) return Response.json({ error: { type: "api_error" } }, { status: 500 });
  if (method === "GET" && url.pathname === "/v1/prices") {
    const keys = new Set(url.searchParams.getAll("lookup_keys[]"));
    return Response.json({ data: prices.filter((price) => keys.has(price.lookup_key)) });
  }
  if (method === "POST" && url.pathname === "/v1/customers") return Response.json({ id: `cus_${randomUUID()}` });
  if (method === "GET" && url.pathname.startsWith("/v1/customers/"))
    return Response.json({ id: url.pathname.slice(14), metadata: {}, tax_ids: { data: [] } });
  if (method === "POST" && url.pathname === "/v1/checkout/sessions") {
    sessions.push(new URLSearchParams(String(init?.body)));
    const id = `cs_${sessions.length}`;
    return Response.json({ id, url: `https://checkout.stripe.com/c/pay/${id}`, status: "open", metadata: {} });
  }
  if (method === "GET") return Response.json({ data: [], has_more: false });
  unexpected.push(`${method} ${url.pathname}`);
  return Response.json({ error: { type: "api_error" } }, { status: 500 });
}

const database = new DatabaseSync(":memory:");
database.exec("PRAGMA foreign_keys = ON");
const migrations = join(app, "migrations");
for (const name of readdirSync(migrations).sort()) database.exec(readFileSync(join(migrations, name), "utf8"));

function addAccount(id: string) {
  database
    .prepare("INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, `email:${id}`, `${id}@example.test`, id, now, now);
  const token = randomBytes(32).toString("base64url");
  database
    .prepare(
      "INSERT INTO auth_sessions(id, user_id, token_hash, expires_at, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(`session-${id}`, id, createHash("sha256").update(token).digest("base64url"), now + 86_400_000, now, now);
  return { id, token };
}

const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const bucket = { get: async () => null, put: async () => null, delete: async () => undefined };
const limiter = { limit: async () => ({ success: true }) };
const env = {
  DB: sqliteD1(database),
  AVATARS: bucket,
  SKILLS: bucket,
  SITES: bucket,
  MARKETPLACE_INGRESS_RATE_LIMITER: limiter,
  MARKETPLACE_MUTATION_RATE_LIMITER: limiter,
  MARKETPLACE_UPLOAD_RATE_LIMITER: limiter,
  SITE_REPORT_RATE_LIMITER: limiter,
  GITHUB_TOKEN_RATE_LIMITER: limiter,
  AUTH_EXPOSE_DEVELOPMENT_CODE: "true",
  REMOTE_TICKET_KEY_ID: "ticket",
  REMOTE_TICKET_PRIVATE_JWK: JSON.stringify({
    ...(await crypto.subtle.exportKey("jwk", keys.privateKey)),
    kid: "ticket",
  }),
  REMOTE_TICKET_PUBLIC_JWKS: JSON.stringify({
    keys: [{ ...(await crypto.subtle.exportKey("jwk", keys.publicKey)), kid: "ticket" }],
  }),
  STRIPE_SECRET_KEY: "test-stripe-key",
  HOSTED_SERVERS_ENABLED: "true",
  HOSTED_SERVERS_ALLOWED_USER_IDS: "*",
  BOAT_API_KEY: "test-boat-key",
  BOAT_WEBHOOK_SECRET: randomBytes(32).toString("base64url"),
  HOSTED_SERVER_TEMPLATE: "test-template",
  OPENPANEL_CLIENT_ID: "test-client",
  OPENPANEL_CLIENT_SECRET: "test-client-secret",
};
plugin({
  name: "checkout-interval-worker",
  setup(build) {
    build.module("cloudflare:workers", () => ({
      exports: { env, waitUntil: (promise: Promise<unknown>) => pending.push(promise) },
      loader: "object",
    }));
    build.module("@tanstack/solid-router", () => ({ exports: { createFileRoute }, loader: "object" }));
  },
});
globalThis.fetch = Object.assign(fakeFetch, { preconnect: originalFetch.preconnect });

await import(join(app, "src/routes/api/browser/$.ts"));
const { createWorkerHandler } = await import(join(app, "src/server/worker-handler.ts"));
const { siteData }: typeof import("../src/server/site-data") = await import(join(app, "src/server/site-data.ts"));
const worker = createWorkerHandler((request: Request) => {
  const handler = shimRouteHandler("ANY", "/api/browser/$");
  if (!handler) throw new Error("Missing test route.");
  return handler({ request, params: {} });
});

const bindings = requireWorkerBindings(env);

interface Account {
  id: string;
  token: string;
}

async function settle() {
  while (pending.length) await Promise.all(pending.splice(0));
}

async function api(account: Account, path: string, body?: unknown) {
  const response: Response = await worker.fetch(
    new Request(new URL(`/api/browser/${path}`, origin), {
      headers: {
        "content-type": "application/json",
        origin,
        Cookie: `__Host-openbot-web=${account.token}`,
        "X-OpenBot-Browser": "1",
        "Idempotency-Key": randomUUID(),
      },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    }),
    env,
  );
  await settle();
  const value = await response.json();
  return { status: response.status, value };
}

const pricingPage = (token: string | null, visitorKey = "203.0.113.7 Test browser") =>
  siteData.pricing(false, { sessionToken: token, visitorKey });

async function shownDefaults(account: Account) {
  const catalog = parseHostedServerCatalog((await api(account, "v2/hosting/plans")).value);
  const license = parseLicenseState((await api(account, "v1/me/license")).value);
  const page = await pricingPage(account.token);
  return { catalog: catalog?.defaultInterval, license: license?.defaultInterval, page: page.defaultInterval };
}

const allAre = (value: BillingInterval, shown: Awaited<ReturnType<typeof shownDefaults>>) =>
  Object.values(shown).every((entry) => entry === value);

async function deliveredCheckouts(accountId: string) {
  const sales = {
    database: sqliteD1(database),
    clientId: "test-client",
    clientSecret: "test-client-secret",
    fetch: fakeFetch,
  };
  await Effect.runPromise(new BillingSales(sales).processPending());
  await Effect.runPromise(new SalesAnalyticsDelivery(sales).drain());
  return tracked.filter((event) => event.accountId === accountId && event.action === "checkout_started");
}

function accountOf(interval: BillingInterval, name: string): Account {
  for (let index = 0; ; index += 1) {
    const id = `${name}-${index}`;
    if (defaultCheckoutInterval("split", id) === interval) return addAccount(id);
  }
}

const other = (interval: BillingInterval): BillingInterval => (interval === "month" ? "year" : "month");

try {
  const ids = Array.from({ length: 4_000 }, () => randomUUID());
  const monthly = ids.filter((id) => defaultCheckoutInterval("split", id) === "month");
  const share = monthly.length / ids.length;
  check("The split is near 50/50 over 4,000 accounts", share > 0.46 && share < 0.54, { share });
  const fixedAccounts = Array.from({ length: 8 }, (_, index) =>
    defaultCheckoutInterval("split", `account-${index + 1}`),
  );
  check(
    "A later release gives the same default to the same account",
    fixedAccounts.join(" ") === "month month year month month month month month",
    { fixedAccounts },
  );
  check(
    "The switch accepts month and year, and every other value splits",
    parseCheckoutIntervalMode("month") === "month" &&
      parseCheckoutIntervalMode(" year ") === "year" &&
      [undefined, "", "split", "weekly"].every((value) => parseCheckoutIntervalMode(value) === "split"),
  );

  for (const interval of BILLING_INTERVALS) {
    const account = accountOf(interval, `arm-${interval}`);
    const first = await shownDefaults(account);
    const second = await shownDefaults(account);
    check(
      `The server plans, the license and the pricing page agree on ${interval} for one account`,
      allAre(interval, first) && allAre(interval, second),
      { first, second },
    );

    for (const chosen of [interval, other(interval)]) {
      const buyer = accountOf(interval, `server-${interval}-${chosen}`);
      const before = sessions.length;
      const created = await api(buyer, "v2/hosting/servers", {
        name: "Test server",
        plan: "standard",
        interval: chosen,
        currency: "eur",
        entryPoint: "pricing_page",
      });
      const events = await deliveredCheckouts(buyer.id);
      const price = sessions[before]?.get("line_items[0][price]");
      check(
        `A server order that names ${chosen} keeps it when the default is ${interval}`,
        created.status === 201 &&
          price === `price_server_standard_${chosen}` &&
          events.length === 1 &&
          events[0]?.interval === chosen &&
          events[0]?.defaultInterval === interval,
        { status: created.status, price, events },
      );

      const licensee = accountOf(interval, `license-${interval}-${chosen}`);
      const licenseBefore = sessions.length;
      const checkout = await api(licensee, "v1/me/license/checkout", {
        users: 1,
        tier: "starter",
        currency: "eur",
        interval: chosen,
      });
      const licenseEvents = await deliveredCheckouts(licensee.id);
      const licensePrice = sessions[licenseBefore]?.get("line_items[0][price]");
      check(
        `A license order that names ${chosen} keeps it when the default is ${interval}`,
        checkout.status === 200 &&
          licensePrice === `price_license_starter_${chosen}` &&
          licenseEvents.length === 1 &&
          licenseEvents[0]?.interval === chosen &&
          licenseEvents[0]?.defaultInterval === interval,
        { status: checkout.status, licensePrice, licenseEvents },
      );
    }
  }

  const visitors = await Promise.all(
    Array.from({ length: 200 }, async (_, index) => {
      const key = `198.51.100.${index} Test browser`;
      return {
        first: (await pricingPage(null, key)).defaultInterval,
        again: (await pricingPage(null, key)).defaultInterval,
      };
    }),
  );
  check(
    "A signed-out visitor keeps one default, and both defaults occur",
    visitors.every((visitor) => visitor.first !== undefined && visitor.first === visitor.again) &&
      new Set(visitors.map((visitor) => visitor.first)).size === 2,
  );
  const signedOut = await pricingPage(null);
  const expired = await pricingPage("A".repeat(43));
  check(
    "An unknown session gets the default of the signed-out visitor",
    expired.defaultInterval !== undefined && expired.defaultInterval === signedOut.defaultInterval,
  );

  const oldSite = await siteData.pricing(false);
  check("A site version that sends no visitor gets no default", oldSite.defaultInterval === undefined);

  for (const interval of BILLING_INTERVALS) {
    bindings.CHECKOUT_DEFAULT_INTERVAL = interval;
    const opposite = accountOf(other(interval), `switch-${interval}`);
    const shown = await shownDefaults(opposite);
    const visitor = await pricingPage(null);
    check(
      `CHECKOUT_DEFAULT_INTERVAL=${interval} gives ${interval} to every account and visitor`,
      allAre(interval, shown) && visitor.defaultInterval === interval,
      { shown },
    );
  }
  delete bindings.CHECKOUT_DEFAULT_INTERVAL;

  const unlucky = accountOf("month", "stripe-down");
  stripeWorks = false;
  bindings.STRIPE_SECRET_KEY = "test-stripe-key-with-no-saved-prices";
  const failedPage = await pricingPage(unlucky.token);
  const failedPlans = await api(unlucky, "v2/hosting/plans");
  stripeWorks = true;
  check(
    "When Stripe fails, the pricing page has list prices and the same default",
    failedPage.plans.length > 0 && failedPage.defaultInterval === "month",
    { status: failedPlans.status },
  );
  check(
    "When Stripe fails, the server plans give an error and no default",
    failedPlans.status >= 500 && parseHostedServerCatalog(failedPlans.value) === null,
  );

  delete bindings.STRIPE_SECRET_KEY;
  const noBilling = await pricingPage(unlucky.token);
  bindings.STRIPE_SECRET_KEY = env.STRIPE_SECRET_KEY;
  check("A service without billing sends no default", noBilling.defaultInterval === undefined);

  const catalog = (await api(unlucky, "v2/hosting/plans")).value;
  const license = (await api(unlucky, "v1/me/license")).value;
  if (!isDynamicRecord(catalog) || !isDynamicRecord(license)) throw new Error("Invalid account response.");
  const without = { ...catalog, defaultInterval: undefined };
  check(
    "A client ignores an unknown default and accepts an old service",
    [{ ...catalog, defaultInterval: "week" }, without].every((value) => {
      const parsed = parseHostedServerCatalog(value);
      return parsed !== null && parsed.defaultInterval === undefined;
    }) && parseLicenseState({ ...license, defaultInterval: "week" })?.defaultInterval === undefined,
  );
  check("No request went to an unexpected address", unexpected.length === 0, { unexpected });
} finally {
  globalThis.fetch = originalFetch;
}

if (!(await reportChecks(out, checks))) process.exit(1);
