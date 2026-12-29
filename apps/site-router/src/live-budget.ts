import { DurableObject } from "cloudflare:workers";
import type { LiveEnv } from "./live-objects";
import type { LivePause } from "./live-route";

const DOLLAR = 1_000_000;
const SMALLEST_LEASE = 100;
const FIRST_LEASE = 1_000;
const LARGEST_LEASE = 20_000;
const FIRST_DRAW = 10;
const LARGEST_DRAW = 1_000;
const LOW_PURSE = 200;
const ASK_AGAIN_MS = 5 * 60_000;
const RETRY_MS = 5_000;
const LARGEST_DEBT = 20_000;
const WARN_AT = 0.8;
const EVERYONE = "all";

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

function limitOf(setting: string | undefined, fallback: Limit): Limit {
  const [day, month] = (setting ?? "").split("/").map(Number);
  const given = [day, month].every((amount) => amount !== undefined && Number.isFinite(amount) && amount >= 0);
  return given && setting?.includes("/")
    ? { day: (day ?? 0) * DOLLAR, month: (month ?? 0) * DOLLAR }
    : { day: fallback.day * DOLLAR, month: fallback.month * DOLLAR };
}

export class LiveBudget extends DurableObject<LiveEnv> {
  readonly #sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: LiveEnv) {
    super(ctx, env);
    this.#sql = ctx.storage.sql;
    this.#sql.exec(
      "CREATE TABLE IF NOT EXISTS spending (holder TEXT PRIMARY KEY, day TEXT NOT NULL, day_cost REAL NOT NULL, month TEXT NOT NULL, month_cost REAL NOT NULL) WITHOUT ROWID",
    );
  }

  lease(app: string, account: string | null): LiveLease {
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const limits: [holder: string, limit: Limit][] = [
      [EVERYONE, limitOf(this.env.LIVE_BUDGET_ALL, { day: 20, month: 200 })],
      [`app:${app}`, limitOf(this.env.LIVE_BUDGET_APP, { day: 1, month: 5 })],
    ];
    if (account) limits.push([`account:${account}`, limitOf(this.env.LIVE_BUDGET_ACCOUNT, { day: 2, month: 10 })]);
    const holders = limits.map(([holder, limit]) => ({ holder, limit, spent: this.#spent(holder, today) }));
    const appDay = holders[1]?.spent.day ?? 0;
    const granted = Math.min(
      Math.max(FIRST_LEASE, Math.min(LARGEST_LEASE, appDay / 10)),
      ...holders.map(({ limit, spent }) => Math.min(limit.day - spent.day, limit.month - spent.month)),
    );
    if (granted < SMALLEST_LEASE) {
      const opensAt = Math.max(
        ...holders.map(({ limit, spent }) => {
          if (limit.month - spent.month < SMALLEST_LEASE) return nextMonth(now);
          return limit.day - spent.day < SMALLEST_LEASE ? nextDay(now) : 0;
        }),
      );
      return { granted: 0, opensAt };
    }
    for (const { holder, limit, spent } of holders) {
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
    return { granted, opensAt: 0 };
  }

  #spent(holder: string, today: string): Spending {
    const row = this.#sql
      .exec<{ day: string; day_cost: number; month: string; month_cost: number }>(
        "SELECT day, day_cost, month, month_cost FROM spending WHERE holder = ?",
        holder,
      )
      .toArray()[0];
    const month = today.slice(0, 7);
    if (row && holder === EVERYONE && row.month !== month)
      this.#sql.exec("DELETE FROM spending WHERE month < ?", month);
    return {
      day: row?.day === today ? row.day_cost : 0,
      month: row?.month === month ? row.month_cost : 0,
    };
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

  async pay(cost: number, app: string, account: string | null): Promise<boolean> {
    while (this.#ready < cost) {
      if (this.pause) return false;
      const saved = this.#saved();
      if (saved > 0) this.#take(saved, cost);
      else if (!(await this.#lease(app, account))) return false;
    }
    this.#ready -= cost;
    if (this.#ready < cost && !this.#leasing && this.#saved() < LOW_PURSE)
      this.#ctx.waitUntil(this.#lease(app, account));
    return true;
  }

  async payOrOwe(cost: number, app: string, account: string | null): Promise<boolean> {
    if (await this.pay(cost, app, account)) return true;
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

  #lease(app: string, account: string | null): Promise<boolean> {
    this.#leasing ??= this.#askForLease(app, account).finally(() => {
      this.#leasing = undefined;
    });
    return this.#leasing;
  }

  async #askForLease(app: string, account: string | null): Promise<boolean> {
    const { LIVE_BUDGET: budget } = this.#env;
    try {
      const { granted, opensAt } = await budget.get(budget.idFromName(EVERYONE)).lease(app, account);
      if (granted > 0) this.#save(this.#saved() + granted);
      else this.#pause = { askAgainAt: Math.min(opensAt, Date.now() + ASK_AGAIN_MS), opensAt };
      return granted > 0;
    } catch (error) {
      console.error(JSON.stringify({ event: "live_budget_error", message: String(error).slice(0, 300) }));
      this.#pause = { askAgainAt: Date.now() + RETRY_MS, opensAt: 0 };
      return false;
    }
  }
}
