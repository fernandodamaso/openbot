import { DurableObject } from "cloudflare:workers";
import {
  LIVE_CREDIT_BLOCK_BULK,
  LIVE_CREDIT_BLOCK_FIRST,
  LIVE_CREDITS_INTERNAL_PATH,
  LIVE_FREE_MONTHLY_MICRODOLLARS,
  LIVE_MICRODOLLARS_PER_CREDIT,
} from "@openbot/contracts/live-apps";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { LiveEnv } from "./live-objects";
import type { LivePause } from "./live-route";

const DOLLAR = 1_000_000;
const SMALLEST_LEASE = 100;
const LARGEST_LEASE = 20_000;
const SPENT_PART_PER_LEASE = 1 / 50;
const FIRST_DRAW = 10;
const LARGEST_DRAW = 1_000;
const LOW_PURSE = 50;
const ASK_AGAIN_MS = 5 * 60_000;
const RETRY_MS = 5_000;
const CREDITS_TIMEOUT_MS = 10_000;
const LARGEST_DEBT = 20_000;
const WARN_AT = 0.8;
const EVERYONE = "all";
const DEFAULT_ACCOUNT_FREE_DOLLARS = LIVE_FREE_MONTHLY_MICRODOLLARS / DOLLAR;

export const LIVE_COST = {
  answer: 5,
  score: 7,
  shared: 3,
  read: 2,
  watch: 3,
  join: 20,
  refused: 1,
  owner: 3,
  report: 6,
  check: 3,
  roomSecond: 2.6,
  playerSecond: 0.3,
} as const;

interface Limit {
  day: number;
  month: number;
}

type Spending = Limit;

export interface LiveLease {
  granted: number;
  opensAt: number;
}

export interface LiveLeaseTarget {
  app: string;
  account: string | null;
  siteId?: string | null;
  creditCap: number;
}

function limitOf(setting: string | undefined, fallback: Limit): Limit {
  const [day, month] = (setting ?? "").split("/").map(Number);
  const given = [day, month].every((amount) => amount !== undefined && Number.isFinite(amount) && amount >= 0);
  return given && setting?.includes("/")
    ? { day: (day ?? 0) * DOLLAR, month: (month ?? 0) * DOLLAR }
    : { day: fallback.day * DOLLAR, month: fallback.month * DOLLAR };
}

interface CreditPurchase {
  month: string;
  requestId: string;
  credits: number;
}

type CreditPurchaseOutcome =
  | { kind: "granted"; credits: number }
  | { kind: "exhausted" }
  | { kind: "refused" }
  | { kind: "unanswered" };

export class LiveBudget extends DurableObject<LiveEnv> {
  readonly #sql: SqlStorage;
  readonly #buying = new Map<string, Promise<LiveLease>>();

  constructor(ctx: DurableObjectState, env: LiveEnv) {
    super(ctx, env);
    this.#sql = ctx.storage.sql;
    this.#sql.exec(
      "CREATE TABLE IF NOT EXISTS spending (holder TEXT PRIMARY KEY, day TEXT NOT NULL, day_cost REAL NOT NULL, month TEXT NOT NULL, month_cost REAL NOT NULL) WITHOUT ROWID",
    );
    this.#sql.exec(
      "CREATE TABLE IF NOT EXISTS paid_credits (site_id TEXT NOT NULL, month TEXT NOT NULL, credits INTEGER NOT NULL, PRIMARY KEY (site_id, month)) WITHOUT ROWID",
    );
    this.#sql.exec(
      "CREATE TABLE IF NOT EXISTS open_purchases (site_id TEXT PRIMARY KEY, month TEXT NOT NULL, request_id TEXT NOT NULL, credits INTEGER NOT NULL) WITHOUT ROWID",
    );
  }

  async lease(app: string, account: string | null, siteId?: string | null, creditCap = 0): Promise<LiveLease> {
    const now = Date.now();
    const today = dayOf(now);
    const allLimit = this.#allLimit();
    const allSpent = this.#spent(EVERYONE, today);
    const allRoom = Math.min(allLimit.day - allSpent.day, allLimit.month - allSpent.month);
    if (allRoom < SMALLEST_LEASE) {
      const opensAt = allLimit.month - allSpent.month < SMALLEST_LEASE ? nextMonth(now) : nextDay(now);
      return { granted: 0, opensAt };
    }

    const freeHolder = account ? `account:${account}` : `app:${app}`;
    const freeLimit = limitOf(this.env.LIVE_BUDGET_ACCOUNT, {
      day: DEFAULT_ACCOUNT_FREE_DOLLARS,
      month: DEFAULT_ACCOUNT_FREE_DOLLARS,
    });
    const freeSpent = this.#spent(freeHolder, today);
    const freeRoom = Math.min(freeLimit.day - freeSpent.day, freeLimit.month - freeSpent.month);
    const wanted = Math.min(LARGEST_LEASE, Math.max(SMALLEST_LEASE, freeSpent.day * SPENT_PART_PER_LEASE));
    const freeGranted = Math.min(wanted, allRoom, freeRoom);

    if (freeGranted >= SMALLEST_LEASE) {
      this.#recordSpend(EVERYONE, today, allSpent, freeGranted, allLimit);
      this.#recordSpend(freeHolder, today, freeSpent, freeGranted, freeLimit);
      return { granted: freeGranted, opensAt: 0 };
    }

    const opensAt = freeLimit.month - freeSpent.month < SMALLEST_LEASE ? nextMonth(now) : nextDay(now);
    const closed: LiveLease = { granted: 0, opensAt };
    if (!siteId) return closed;
    return await this.#inSiteOrder(siteId, () => this.#paidLease(siteId, creditCap, closed));
  }

  #inSiteOrder(siteId: string, run: () => Promise<LiveLease>): Promise<LiveLease> {
    const previous = this.#buying.get(siteId);
    const next = previous ? previous.then(run, run) : run();
    this.#buying.set(siteId, next);
    return next.finally(() => {
      if (this.#buying.get(siteId) === next) this.#buying.delete(siteId);
    });
  }

  async #paidLease(siteId: string, cap: number, closed: LiveLease): Promise<LiveLease> {
    const open = this.#openPurchase(siteId);
    if (open) {
      const lease = this.#leaseOf(await this.#buy(siteId, open));
      if (lease) return lease;
    }
    if (cap <= 0) return closed;

    const now = Date.now();
    const month = dayOf(now).slice(0, 7);
    const alreadyPaid = this.#paidCredits(siteId, month);
    if (alreadyPaid >= cap) return { granted: 0, opensAt: nextMonth(now) };

    const allLimit = this.#allLimit();
    const allSpent = this.#spent(EVERYONE, dayOf(now));
    const allRoom = Math.min(allLimit.day - allSpent.day, allLimit.month - allSpent.month);
    const creditsByAllRoom = Math.floor(allRoom / LIVE_MICRODOLLARS_PER_CREDIT);
    if (creditsByAllRoom < 1) {
      const monthIsFull = allLimit.month - allSpent.month < LIVE_MICRODOLLARS_PER_CREDIT;
      return { granted: 0, opensAt: monthIsFull ? nextMonth(now) : nextDay(now) };
    }

    const wanted = Math.min(
      alreadyPaid === 0 ? LIVE_CREDIT_BLOCK_FIRST : LIVE_CREDIT_BLOCK_BULK,
      cap - alreadyPaid,
      creditsByAllRoom,
    );
    for (const credits of new Set([wanted, 1])) {
      const lease = this.#leaseOf(await this.#buy(siteId, { month, requestId: crypto.randomUUID(), credits }));
      if (lease) return lease;
    }
    return { granted: 0, opensAt: nextMonth(now) };
  }

  #leaseOf(purchase: CreditPurchaseOutcome): LiveLease | undefined {
    if (purchase.kind === "exhausted") return undefined;
    if (purchase.kind !== "granted") return { granted: 0, opensAt: 0 };
    return { granted: purchase.credits * LIVE_MICRODOLLARS_PER_CREDIT, opensAt: 0 };
  }

  async #buy(siteId: string, purchase: CreditPurchase): Promise<CreditPurchaseOutcome> {
    this.#sql.exec(
      "INSERT INTO open_purchases (site_id, month, request_id, credits) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (site_id) DO UPDATE SET month = ?2, request_id = ?3, credits = ?4",
      siteId,
      purchase.month,
      purchase.requestId,
      purchase.credits,
    );
    const outcome = await this.#askForCredits(siteId, purchase);
    if (outcome.kind === "unanswered") return outcome;
    this.#sql.exec("DELETE FROM open_purchases WHERE site_id = ?", siteId);
    if (outcome.kind === "granted") {
      const today = dayOf(Date.now());
      const paid = this.#paidCredits(siteId, purchase.month);
      this.#recordPaidCredits(siteId, purchase.month, paid + outcome.credits);
      this.#recordSpend(
        EVERYONE,
        today,
        this.#spent(EVERYONE, today),
        outcome.credits * LIVE_MICRODOLLARS_PER_CREDIT,
        this.#allLimit(),
      );
    }
    return outcome;
  }

  #openPurchase(siteId: string): CreditPurchase | undefined {
    const row = this.#sql
      .exec<{ month: string; request_id: string; credits: number }>(
        "SELECT month, request_id, credits FROM open_purchases WHERE site_id = ?",
        siteId,
      )
      .toArray()[0];
    return row && { month: row.month, requestId: row.request_id, credits: row.credits };
  }

  #allLimit(): Limit {
    return limitOf(this.env.LIVE_BUDGET_ALL, { day: 20, month: 200 });
  }

  #recordSpend(holder: string, today: string, spent: Spending, granted: number, limit: Limit): void {
    this.#sql.exec(
      "INSERT INTO spending (holder, day, day_cost, month, month_cost) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (holder) DO UPDATE SET day = ?2, day_cost = ?3, month = ?4, month_cost = ?5",
      holder,
      today,
      spent.day + granted,
      today.slice(0, 7),
      spent.month + granted,
    );
    warn(holder, "day", spent.day, granted, limit.day);
    warn(holder, "month", spent.month, granted, limit.month);
  }

  #spent(holder: string, today: string): Spending {
    const row = this.#sql
      .exec<{ day: string; day_cost: number; month: string; month_cost: number }>(
        "SELECT day, day_cost, month, month_cost FROM spending WHERE holder = ?",
        holder,
      )
      .toArray()[0];
    const month = today.slice(0, 7);
    if (row && holder === EVERYONE && row.month !== month) {
      this.#sql.exec("DELETE FROM spending WHERE month < ?", month);
      this.#sql.exec("DELETE FROM paid_credits WHERE month < ?", month);
    }
    return {
      day: row?.day === today ? row.day_cost : 0,
      month: row?.month === month ? row.month_cost : 0,
    };
  }

  #paidCredits(siteId: string, month: string): number {
    const row = this.#sql
      .exec<{ credits: number }>("SELECT credits FROM paid_credits WHERE site_id = ? AND month = ?", siteId, month)
      .toArray()[0];
    return row?.credits ?? 0;
  }

  #recordPaidCredits(siteId: string, month: string, credits: number): void {
    this.#sql.exec(
      "INSERT INTO paid_credits (site_id, month, credits) VALUES (?1, ?2, ?3) ON CONFLICT (site_id, month) DO UPDATE SET credits = ?3",
      siteId,
      month,
      credits,
    );
  }

  async #askForCredits(siteId: string, purchase: CreditPurchase): Promise<CreditPurchaseOutcome> {
    const secret = this.env.LIVE_CREDITS_SECRET?.trim();
    if (!secret) return { kind: "exhausted" };
    const request = {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ siteId, ...purchase }),
      signal: AbortSignal.timeout(CREDITS_TIMEOUT_MS),
    };
    try {
      if (!this.env.ACCOUNT_ORIGIN) return { kind: "exhausted" };
      const response = await fetch(new URL(LIVE_CREDITS_INTERNAL_PATH, this.env.ACCOUNT_ORIGIN), request);
      if ([400, 402, 403, 404].includes(response.status)) return { kind: "exhausted" };
      if (response.status === 409) {
        const payload = await response.json().catch(() => null);
        const failure = isDynamicRecord(payload) ? payload.error : undefined;
        return isDynamicRecord(failure) && failure.code === "credits_spend_not_enough"
          ? { kind: "exhausted" }
          : { kind: "refused" };
      }
      if (!response.ok) return { kind: "unanswered" };
      const payload = await response.json();
      const rawCredits = isDynamicRecord(payload) ? payload.grantedCredits : undefined;
      const granted =
        typeof rawCredits === "number" && Number.isFinite(rawCredits) ? Math.max(0, Math.trunc(rawCredits)) : 0;
      return granted > 0 ? { kind: "granted", credits: granted } : { kind: "exhausted" };
    } catch (error) {
      console.error(JSON.stringify({ event: "live_credits_error", message: String(error).slice(0, 300) }));
      return { kind: "unanswered" };
    }
  }
}

function warn(holder: string, period: string, before: number, granted: number, limit: number): void {
  const after = before + granted;
  const level = [1, WARN_AT].find((part) => before < limit * part && after >= limit * part - SMALLEST_LEASE);
  if (!level) return;
  console.error(
    JSON.stringify({ event: "live_budget", holder, period, level, dollars: after / DOLLAR, limit: limit / DOLLAR }),
  );
}

function dayOf(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function nextDay(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
}

export function nextMonth(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

export class LivePurse {
  readonly #ctx: DurableObjectState;
  readonly #env: LiveEnv;
  #ready = 0;
  #draw = FIRST_DRAW;
  #leasing: Promise<boolean> | undefined;
  #pause: LivePause = { askAgainAt: 0, opensAt: 0 };
  #pausedCap = 0;

  constructor(ctx: DurableObjectState, env: LiveEnv) {
    this.#ctx = ctx;
    this.#env = env;
  }

  get pause(): LivePause | undefined {
    return this.#pause.askAgainAt > Date.now() ? this.#pause : undefined;
  }

  begin(): void {
    this.#ready = 0;
    this.#ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS purse (id INTEGER PRIMARY KEY CHECK (id = 1), remaining REAL NOT NULL)",
    );
  }

  async pay(cost: number, target: LiveLeaseTarget): Promise<boolean> {
    const cap = target.creditCap;
    if (cap > this.#pausedCap && this.#pause.askAgainAt > 0) {
      this.#pause = { askAgainAt: 0, opensAt: 0 };
    }
    while (this.#ready < cost) {
      if (this.pause) return false;
      const saved = this.#saved();
      if (saved > 0) this.#take(saved, cost);
      else if (!(await this.#lease(target))) return false;
    }
    this.#ready -= cost;
    if (this.#ready < cost && !this.#leasing && this.#saved() < LOW_PURSE) this.#ctx.waitUntil(this.#lease(target));
    return true;
  }

  async payOrOwe(cost: number, target: LiveLeaseTarget): Promise<boolean> {
    if (await this.pay(cost, target)) return true;
    const owed = this.#saved() - cost;
    if (this.#pause.opensAt || owed < -LARGEST_DEBT) return false;
    this.#save(owed);
    return true;
  }

  #saved(): number {
    const rows = this.#ctx.storage.sql.exec<{ remaining: number }>("SELECT remaining FROM purse").toArray();
    return rows[0]?.remaining ?? 0;
  }

  #save(remaining: number): void {
    this.#ctx.storage.sql.exec(
      "INSERT INTO purse (id, remaining) VALUES (1, ?1) ON CONFLICT (id) DO UPDATE SET remaining = ?1",
      remaining,
    );
  }

  #take(saved: number, cost: number): void {
    const taken = Math.min(saved, Math.max(this.#draw, cost - this.#ready));
    this.#draw = Math.min(LARGEST_DRAW, this.#draw * 2);
    this.#save(saved - taken);
    this.#ready += taken;
  }

  #lease(target: LiveLeaseTarget): Promise<boolean> {
    this.#leasing ??= this.#askForLease(target).finally(() => {
      this.#leasing = undefined;
    });
    return this.#leasing;
  }

  async #askForLease(target: LiveLeaseTarget): Promise<boolean> {
    const { LIVE_BUDGET: budget } = this.#env;
    const cap = target.creditCap;
    try {
      const { granted, opensAt } = await budget
        .get(budget.idFromName(EVERYONE))
        .lease(target.app, target.account, target.siteId, cap);
      if (granted > 0) {
        this.#save(this.#saved() + granted);
      } else if (opensAt > 0) {
        this.#pauseAt(cap, Math.min(opensAt, Date.now() + ASK_AGAIN_MS), opensAt);
      } else {
        this.#pauseAt(cap, Date.now() + RETRY_MS, 0);
      }
      return granted > 0;
    } catch (error) {
      console.error(JSON.stringify({ event: "live_budget_error", message: String(error).slice(0, 300) }));
      this.#pauseAt(cap, Date.now() + RETRY_MS, 0);
      return false;
    }
  }

  #pauseAt(cap: number, askAgainAt: number, opensAt: number): void {
    this.#pausedCap = cap;
    this.#pause = { askAgainAt, opensAt };
  }
}
