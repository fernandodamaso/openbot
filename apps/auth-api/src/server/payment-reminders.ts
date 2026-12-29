import {
  BILLING_METADATA,
  type BillingPaymentDue,
  type BillingPaymentDueProduct,
  isBillingAmount,
  storageTierGb,
} from "@openbot/contracts/billing";
import { parseConfiguredServer } from "@openbot/contracts/configured-server";
import { licensePlanFromPrice } from "@openbot/contracts/license";
import { Effect, Result, Schema } from "effect";
import type { AccountAnalytics } from "./account-analytics";
import { stripeRequest } from "./billing-errors";
import { createPaymentFailedEmailDelivery, type EmailDeliveryBindings } from "./email-delivery";
import type { PaymentFailedEmailInput, PaymentFailedProduct } from "./email-templates";
import { type HostD1ModeBindings, hostD1Rows } from "./host-d1";
import { activeMailSuppression, mailAddressHasherFor } from "./mail-guard";
import { AMBIGUOUS_DELIVERY_ERRORS } from "./smtp-email-delivery";
import {
  type FailedRenewal,
  isBillingCurrency,
  planLookupKey,
  StripeClient,
  StripeRequestError,
  type StripeSubscription,
  subscriptionFailedRenewal,
  subscriptionLicenseItem,
  subscriptionServerItem,
  subscriptionStorageTier,
  subscriptionUnpaid,
} from "./stripe-client";
import type { WorkerBindings } from "./types";

export type PaymentReminderBindings = EmailDeliveryBindings &
  HostD1ModeBindings &
  Pick<WorkerBindings, "DB" | "SITE_REPORT_HASH_SECRET"> &
  Partial<Pick<WorkerBindings, "STRIPE_SECRET_KEY">>;

type ReminderProduct = "server" | "license" | "custom_server";
type ReminderStage = "first" | "middle" | "last";

interface PaymentReminder {
  subscriptionId: string;
  userId: string | null;
  product: ReminderProduct;
  invoiceId: string | null;
  readAt: number;
}

interface DueReminder {
  subscription_id: string;
  invoice_id: string;
  product: ReminderProduct;
  stage: ReminderStage;
  failed_at: number;
  next_attempt_at: number;
  attempts: number;
  email: string | null;
}

class PaymentReminderError extends Schema.TaggedError<PaymentReminderError>()("PaymentReminderError", {}) {}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MIDDLE_AFTER_MS = 5 * DAY;
const LAST_AFTER_MS = 11 * DAY;
const MIN_GAP_MS = 2 * DAY;
const MAX_ATTEMPTS = 3;
const STRIPE_RETRY_MS = 15 * MINUTE;

export const NO_PAYMENT_DUE: BillingPaymentDue = { products: [] };

const OPEN_REMINDER_SQL = `INSERT INTO billing_payment_reminders(
    subscription_id, user_id, invoice_id, product, stage, failed_at, next_attempt_at, read_at
  ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
  ON CONFLICT(subscription_id) DO UPDATE SET
    user_id = excluded.user_id,
    product = excluded.product,
    invoice_id = excluded.invoice_id,
    stage = CASE WHEN billing_payment_reminders.invoice_id = excluded.invoice_id
      THEN billing_payment_reminders.stage ELSE excluded.stage END,
    failed_at = CASE WHEN billing_payment_reminders.invoice_id = excluded.invoice_id
      THEN billing_payment_reminders.failed_at ELSE excluded.failed_at END,
    next_attempt_at = CASE
      WHEN billing_payment_reminders.invoice_id <> excluded.invoice_id THEN excluded.next_attempt_at
      WHEN billing_payment_reminders.open = 1 THEN billing_payment_reminders.next_attempt_at
      WHEN billing_payment_reminders.stage = 'done' THEN NULL
      WHEN billing_payment_reminders.stage = 'middle'
        THEN max(excluded.failed_at, billing_payment_reminders.failed_at + ${MIDDLE_AFTER_MS})
      WHEN billing_payment_reminders.stage = 'last'
        THEN max(excluded.failed_at, billing_payment_reminders.failed_at + ${LAST_AFTER_MS})
      ELSE excluded.failed_at END,
    attempts = CASE
      WHEN billing_payment_reminders.open = 1 AND billing_payment_reminders.invoice_id = excluded.invoice_id
        THEN billing_payment_reminders.attempts ELSE 0 END,
    open = 1,
    read_at = excluded.read_at
  WHERE excluded.read_at >= billing_payment_reminders.read_at`;

const CLOSE_REMINDER_SQL = `UPDATE billing_payment_reminders SET open = 0, next_attempt_at = NULL, read_at = ?2
  WHERE subscription_id = ?1 AND read_at <= ?2`;

export const PAYMENT_DUE_SQL = `SELECT 'server' AS product FROM billing_subscriptions
    WHERE user_id = ?1 AND status IN ('past_due', 'unpaid') AND cancel_at_period_end = 0
  UNION SELECT 'license' FROM licenses
    WHERE user_id = ?1 AND status IN ('past_due', 'unpaid') AND cancel_at_period_end = 0
  UNION SELECT 'server' FROM billing_payment_reminders
    WHERE user_id = ?1 AND product = 'custom_server' AND open = 1`;

export const DUE_REMINDERS_SQL = `SELECT r.subscription_id, r.invoice_id, r.product, r.stage, r.failed_at, r.next_attempt_at, r.attempts,
    (SELECT u.email FROM users u WHERE u.id = r.user_id AND u.deleted_at IS NULL) AS email
  FROM billing_payment_reminders r WHERE r.next_attempt_at <= ? ORDER BY r.next_attempt_at LIMIT 10`;

export function trackPaymentReminder(database: D1Database, now: number, reminder: PaymentReminder) {
  if (!reminder.invoiceId || !reminder.userId)
    return database.prepare(CLOSE_REMINDER_SQL).bind(reminder.subscriptionId, reminder.readAt).run();
  const license = reminder.product === "license";
  return database
    .prepare(OPEN_REMINDER_SQL)
    .bind(
      reminder.subscriptionId,
      reminder.userId,
      reminder.invoiceId,
      reminder.product,
      license ? "middle" : "first",
      now,
      license ? now + MIDDLE_AFTER_MS : now,
      reminder.readAt,
    )
    .run();
}

export async function readPaymentDue(database: D1Database, userId: string): Promise<BillingPaymentDue> {
  const { results } = await database.prepare(PAYMENT_DUE_SQL).bind(userId).all<{ product: BillingPaymentDueProduct }>();
  return { products: results.map(({ product }) => product).sort() };
}

export const deliverPaymentReminders = Effect.fn("PaymentReminders.tick")(function* (
  bindings: PaymentReminderBindings,
  analytics: AccountAnalytics,
  now: number,
) {
  const secretKey = bindings.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) return;
  const send = yield* Effect.try({
    try: () => createPaymentFailedEmailDelivery(bindings, analytics),
    catch: () => new PaymentReminderError({}),
  });
  if (!send) return;
  const due = yield* query(() => bindings.DB.prepare(DUE_REMINDERS_SQL).bind(now).all<DueReminder>());
  if (due.results.length === 0) return;
  const stripe = new StripeClient(secretKey, (input, init) => fetch(input, init));
  yield* Effect.forEach(
    due.results,
    (reminder) =>
      deliver(bindings, stripe, send, reminder, now).pipe(
        Effect.catch(() => Effect.sync(() => console.warn("Could not process a payment reminder."))),
      ),
    { concurrency: 2, discard: true },
  );
});

const deliver = Effect.fn("PaymentReminders.deliver")(function* (
  bindings: PaymentReminderBindings,
  stripe: StripeClient,
  send: NonNullable<ReturnType<typeof createPaymentFailedEmailDelivery>>,
  reminder: DueReminder,
  now: number,
) {
  const database = bindings.DB;
  const close = query(() => database.prepare(CLOSE_REMINDER_SQL).bind(reminder.subscription_id, now).run());
  const { email } = reminder;
  if (!email) return yield* close;
  const live = yield* Effect.result(stripeRequest(() => stripe.getSubscription(reminder.subscription_id)));
  if (Result.isFailure(live)) {
    if (live.failure instanceof StripeRequestError && live.failure.status === 404) return yield* close;
    return yield* moveReminder(database, reminder, reminder.stage, now + STRIPE_RETRY_MS);
  }
  const subscription = live.success;
  const renewal = subscriptionFailedRenewal(subscription);
  if (!renewal && reminder.product === "custom_server" && subscriptionUnpaid(subscription))
    return yield* moveReminder(database, reminder, "done", null);
  if (renewal?.invoiceId !== reminder.invoice_id) return yield* close;
  const product = yield* query(() => failedProduct(bindings, reminder.product, subscription));
  if (!product) return yield* close;
  const hashAddress = mailAddressHasherFor(bindings);
  if (!hashAddress) return yield* new PaymentReminderError({});
  const suppressed = yield* activeMailSuppression(database, yield* hashAddress(email), now);
  const next = nextReminder(reminder, now);
  const claimed = yield* moveReminder(database, reminder, next.stage, next.at);
  if (!claimed || suppressed) return;
  const result = yield* Effect.result(send(email, emailInput(product, reminder.stage, renewal, subscription, now)));
  const failure = Result.isFailure(result) ? result.failure.message : null;
  if (!failure) return;
  if (AMBIGUOUS_DELIVERY_ERRORS.has(failure)) return console.warn("Payment reminder delivery is uncertain.");
  if (
    failure.startsWith("smtp_invalid_") ||
    failure === "smtp_recipient_failed" ||
    reminder.attempts + 1 >= MAX_ATTEMPTS
  )
    return console.warn("Payment reminder delivery failed.");
  yield* query(() =>
    database
      .prepare(
        `UPDATE billing_payment_reminders SET stage = ?1, next_attempt_at = ?2, attempts = ?3
         WHERE subscription_id = ?4 AND invoice_id = ?5 AND stage = ?6 AND next_attempt_at IS ?7 AND open = 1`,
      )
      .bind(
        reminder.stage,
        now + MINUTE * 2 ** reminder.attempts,
        reminder.attempts + 1,
        reminder.subscription_id,
        reminder.invoice_id,
        next.stage,
        next.at,
      )
      .run(),
  );
});

function moveReminder(
  database: D1Database,
  reminder: DueReminder,
  stage: ReminderStage | "done",
  nextAttemptAt: number | null,
) {
  return query(() =>
    database
      .prepare(
        `UPDATE billing_payment_reminders SET stage = ?1, next_attempt_at = ?2,
           attempts = CASE WHEN stage = ?1 THEN attempts ELSE 0 END
         WHERE subscription_id = ?3 AND invoice_id = ?4 AND next_attempt_at = ?5 AND open = 1
         RETURNING subscription_id`,
      )
      .bind(stage, nextAttemptAt, reminder.subscription_id, reminder.invoice_id, reminder.next_attempt_at)
      .first<{ subscription_id: string }>(),
  );
}

function nextReminder(reminder: DueReminder, now: number): { stage: ReminderStage | "done"; at: number | null } {
  if (reminder.stage === "last") return { stage: "done", at: null };
  const [stage, after] =
    reminder.stage === "first" ? (["middle", MIDDLE_AFTER_MS] as const) : (["last", LAST_AFTER_MS] as const);
  return { stage, at: Math.max(reminder.failed_at + after, now + MIN_GAP_MS) };
}

async function failedProduct(
  bindings: PaymentReminderBindings,
  product: ReminderProduct,
  subscription: StripeSubscription,
): Promise<PaymentFailedProduct | null> {
  if (product === "license") {
    const item = subscriptionLicenseItem(subscription);
    return item ? { kind: "license", plan: licensePlanFromPrice(item.price), users: item.quantity ?? 1 } : null;
  }
  const hosts = hostD1Rows(bindings);
  const serverId = subscription.metadata[BILLING_METADATA.serverId] ?? "";
  if (product === "custom_server") {
    const offer = await hosts
      .prepare(
        `SELECT o.plan_name, r.name FROM custom_server_offers o LEFT JOIN remote_hosts r ON r.host_id = o.host_id
         WHERE o.stripe_subscription_id = ?`,
      )
      .bind(subscription.id)
      .first<{ plan_name: string; name: string | null }>();
    return offer && { kind: "custom_server", planName: offer.plan_name, serverName: offer.name };
  }
  const server = await hosts
    .prepare(
      `SELECT coalesce(r.name, h.name) AS name FROM hosted_servers h LEFT JOIN remote_hosts r ON r.host_id = h.server_id
       WHERE h.server_id = ?`,
    )
    .bind(serverId)
    .first<{ name: string }>();
  const serverName = server?.name ?? null;
  const configured = parseConfiguredServer(subscription.metadata.openbot_configuration);
  if (configured) return { kind: "configured_server", serverName, storageGb: configured.storageGb };
  const price = subscriptionServerItem(subscription)?.price;
  const plan = price ? planLookupKey(price)?.plan : undefined;
  if (!plan) return null;
  const tier = subscriptionStorageTier(subscription);
  return { kind: "server", plan, serverName, storageGb: tier > 0 ? storageTierGb(plan, tier) : null };
}

function emailInput(
  product: PaymentFailedProduct,
  notice: ReminderStage,
  renewal: FailedRenewal,
  subscription: StripeSubscription,
  now: number,
): PaymentFailedEmailInput {
  const currency = subscription.currency.toLowerCase();
  const { amountDue, nextAttemptAt } = renewal;
  return {
    product,
    notice,
    amount: isBillingAmount(amountDue) && isBillingCurrency(currency) ? { value: amountDue, currency } : null,
    nextAttemptAt: nextAttemptAt !== null && nextAttemptAt > now ? nextAttemptAt : null,
  };
}

function query<A>(run: () => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: () => new PaymentReminderError({}) });
}
