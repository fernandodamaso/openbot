import { creditsFromTenths } from "@openbot/contracts/credits";
import { googleAppsMonth, isGoogleAppsMonth, isGoogleAppsRequestId } from "@openbot/contracts/google-apps-usage";
import { HOSTED_SITE_EXTRA_SLOT_CREDITS, HOSTED_SITE_EXTRA_SLOT_MODEL_ID } from "@openbot/contracts/hosted-sites";
import type { BuyHostedSiteSlotsInput } from "@openbot/contracts/ipc";
import { LIVE_CREDIT_BLOCK_BULK, LIVE_CREDIT_MODEL_ID } from "@openbot/contracts/live-apps";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { BillingError, type BillingOperationError, billingCall } from "./billing-errors";
import { type CreditHold, type CreditHoldInput, CreditSpending } from "./credit-spending";
import { HostedSiteInputError } from "./hosted-site-contract";
import { type HostedSiteFailure, siteCall } from "./hosted-site-effects";
import type { HostedSiteScope } from "./hosted-site-server";
import type { HostedSiteService } from "./hosted-site-service";

type Failure = BillingError | BillingOperationError | HostedSiteFailure;

export interface LiveAppCreditsChargeRequest {
  siteId: string;
  month: string;
  requestId: string;
  credits: number;
}

export interface LiveAppCreditsChargeResult {
  siteId: string;
  month: string;
  grantedCredits: number;
  paidCredits: number;
  liveCreditCap: number;
}

export interface BuySiteSlotsResult {
  addedSlots: number;
  extraSlots: number;
  creditsCharged: number;
}

export interface LiveAppCreditsOptions {
  database: D1Database;
  hosts?: D1Database;
  billing: D1Database;
  apps: D1Database;
  sites: HostedSiteService;
  now: () => number;
}

const PAID_SQL = `SELECT COALESCE(SUM(charged_tenths), 0) AS tenths FROM credit_holds
  WHERE job_id >= ?1 AND job_id < ?2 AND status = 'charged'`;
const CLAIMED_SQL = `SELECT COALESCE(SUM(COALESCE(charged_tenths, credits_tenths)), 0) AS tenths FROM credit_holds
  WHERE job_id >= ?1 AND job_id < ?2 AND status IN ('charged', 'held')`;

function liveJobPrefix(siteId: string, month: string): string {
  return `live-apps:${siteId}:${month}:`;
}

function slotJobPrefix(userId: string): string {
  return `site-slots:${userId}:`;
}

function jobRange(from: string): { from: string; to: string } {
  const last = from.charCodeAt(from.length - 1);
  return { from, to: `${from.slice(0, -1)}${String.fromCharCode(last + 1)}` };
}

function openMonths(now: number): readonly string[] {
  const today = new Date(now);
  const previous = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0));
  return [googleAppsMonth(today), googleAppsMonth(previous)];
}

export function parseLiveAppCreditsChargeRequest(value: unknown): LiveAppCreditsChargeRequest | null {
  if (!isDynamicRecord(value)) return null;
  const { siteId, month, requestId, credits } = value;
  if (!isString(siteId) || siteId.length === 0 || siteId.length > 128) return null;
  if (!isGoogleAppsMonth(month)) return null;
  if (!isGoogleAppsRequestId(requestId)) return null;
  if (
    typeof credits !== "number" ||
    !Number.isSafeInteger(credits) ||
    credits < 1 ||
    credits > LIVE_CREDIT_BLOCK_BULK
  ) {
    return null;
  }
  return { siteId, month, requestId, credits };
}

export class LiveAppCreditsService {
  readonly #apps: D1Database;
  readonly #billing: D1Database;
  readonly #sites: HostedSiteService;
  readonly #spending: CreditSpending;
  readonly #now: () => number;

  constructor(options: LiveAppCreditsOptions) {
    this.#apps = options.apps;
    this.#billing = options.billing;
    this.#sites = options.sites;
    this.#now = options.now;
    this.#spending = new CreditSpending({
      database: options.database,
      ...(options.hosts ? { hosts: options.hosts } : {}),
      billing: options.billing,
      now: options.now,
    });
  }

  #creditsOf(sql: string, prefix: string): Effect.Effect<number, BillingError | BillingOperationError> {
    const range = jobRange(prefix);
    return billingCall(() => this.#billing.prepare(sql).bind(range.from, range.to).first<{ tenths: number }>()).pipe(
      Effect.map((row) => creditsFromTenths(row?.tenths ?? 0)),
    );
  }

  #paidCredits(siteId: string, month: string): Effect.Effect<number, BillingError | BillingOperationError> {
    return this.#creditsOf(PAID_SQL, liveJobPrefix(siteId, month)).pipe(Effect.map(Math.floor));
  }

  readonly #chargeWithin = Effect.fn("LiveAppCredits.chargeWithin")(function* (
    this: LiveAppCreditsService,
    input: CreditHoldInput,
    limit: { prefix: string; credits: number; error: BillingError | HostedSiteInputError },
  ): Effect.fn.Return<CreditHold | null, Failure> {
    const held = yield* this.#spending.hold(input);
    if (held.status !== "held") return held;
    if ((yield* this.#creditsOf(CLAIMED_SQL, limit.prefix)) > limit.credits) {
      yield* this.#spending.settle(input.jobId, { outcome: "canceled" });
      return yield* limit.error;
    }
    return yield* this.#spending.settle(input.jobId, { outcome: "completed" });
  }).bind(this);

  readonly #openJobId = Effect.fn("LiveAppCredits.openJobId")(function* (
    this: LiveAppCreditsService,
    base: string,
  ): Effect.fn.Return<string, Failure> {
    let jobId = base;
    for (let attempt = 1; (yield* this.#spending.find(jobId))?.status === "released"; attempt += 1) {
      jobId = `${base}.${attempt}`;
    }
    return jobId;
  }).bind(this);

  readonly paidCreditsForSites = Effect.fn("LiveAppCredits.paidCreditsForSites")(function* (
    this: LiveAppCreditsService,
    siteIds: readonly string[],
  ): Effect.fn.Return<ReadonlyMap<string, number>, BillingError | BillingOperationError> {
    const month = googleAppsMonth(new Date(this.#now()));
    const result = new Map<string, number>();
    if (siteIds.length === 0) return result;
    const unique = [...new Set(siteIds)];
    const entries = yield* Effect.all(
      unique.map((siteId) =>
        this.#paidCredits(siteId, month).pipe(Effect.map((credits) => [siteId, credits] as const)),
      ),
      { concurrency: 8 },
    );
    for (const [siteId, credits] of entries) result.set(siteId, credits);
    return result;
  }).bind(this);

  readonly charge = Effect.fn("LiveAppCredits.charge")(function* (
    this: LiveAppCreditsService,
    request: LiveAppCreditsChargeRequest,
  ): Effect.fn.Return<LiveAppCreditsChargeResult, Failure> {
    const now = this.#now();
    if (!openMonths(now).includes(request.month)) {
      return yield* new BillingError(400, "live_month_invalid", "The billing month is invalid.");
    }
    const site = yield* siteCall(() =>
      this.#apps
        .prepare("SELECT id, user_id, status, expires_at, live_credit_cap FROM hosted_sites WHERE id = ?")
        .bind(request.siteId)
        .first<{
          id: string;
          user_id: string;
          status: string;
          expires_at: number | null;
          live_credit_cap: number;
        }>(),
    );
    if (site?.status !== "active" || (site.expires_at !== null && site.expires_at <= now)) {
      return yield* new HostedSiteInputError(404, "site_not_active", "The hosted site is not active.");
    }
    const liveCreditCap = Math.max(0, site.live_credit_cap ?? 0);
    const prefix = liveJobPrefix(site.id, request.month);
    const jobId = `${prefix}${request.requestId}`;
    const known = yield* this.#spending.find(jobId);
    let settled = known;
    if (known?.status !== "charged") {
      if (liveCreditCap <= 0) {
        return yield* new BillingError(402, "live_credit_cap_off", "Live credits are not enabled for this site.");
      }
      const remainingCap = Math.max(0, liveCreditCap - (yield* this.#paidCredits(site.id, request.month)));
      if (remainingCap <= 0) {
        return yield* new BillingError(402, "live_credit_cap_reached", "The monthly live credit cap was reached.");
      }
      settled = yield* this.#chargeWithin(
        {
          jobId,
          wallet: { userId: site.user_id },
          actorUserId: site.user_id,
          modelId: LIVE_CREDIT_MODEL_ID,
          credits: known?.credits ?? Math.min(request.credits, remainingCap),
          welcome: true,
        },
        {
          prefix,
          credits: liveCreditCap,
          error: new BillingError(409, "live_credits_busy", "Another live credit charge is in progress."),
        },
      );
    }
    if (settled?.status !== "charged") {
      return yield* new BillingError(409, "live_credits_released", "The live credit charge did not complete.");
    }
    const paidCredits = yield* this.#paidCredits(site.id, request.month);
    return {
      siteId: site.id,
      month: request.month,
      grantedCredits: settled.charged ?? settled.credits,
      paidCredits,
      liveCreditCap,
    };
  }).bind(this);

  readonly buySiteSlots = Effect.fn("LiveAppCredits.buySiteSlots")(function* (
    this: LiveAppCreditsService,
    scope: HostedSiteScope,
    request: BuyHostedSiteSlotsInput,
  ): Effect.fn.Return<BuySiteSlotsResult, Failure> {
    const { userId } = scope;
    const creditsCharged = request.slots * HOSTED_SITE_EXTRA_SLOT_CREDITS;
    const prefix = slotJobPrefix(userId);
    const jobId = yield* this.#openJobId(`${prefix}${request.requestId}`);
    const settled = yield* this.#chargeWithin(
      {
        jobId,
        wallet: { userId },
        actorUserId: userId,
        modelId: HOSTED_SITE_EXTRA_SLOT_MODEL_ID,
        credits: creditsCharged,
        welcome: true,
      },
      {
        prefix,
        credits: (yield* this.#sites.paidSiteSlotCapacity(scope)) * HOSTED_SITE_EXTRA_SLOT_CREDITS,
        error: new HostedSiteInputError(409, "site_limit_max", "The account reached the maximum site limit."),
      },
    );
    if (settled?.status !== "charged") {
      return yield* new BillingError(409, "site_slots_released", "The site slot purchase did not complete.");
    }
    const paidSlots = Math.floor((yield* this.#creditsOf(PAID_SQL, prefix)) / HOSTED_SITE_EXTRA_SLOT_CREDITS);
    const updated = yield* this.#sites.setPaidSiteSlots(userId, paidSlots);
    return {
      addedSlots: request.slots,
      extraSlots: updated.extraSlots,
      creditsCharged,
    };
  }).bind(this);
}
