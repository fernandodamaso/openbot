import { CREDIT_WELCOME, type CreditExpiring, creditsFromTenths, creditTenths } from "@openbot/contracts/credits";
import { LICENSE_SEAT_MONTHLY_CREDITS } from "@openbot/contracts/license";
import { Effect } from "effect";
import { type AccountAnalytics, NO_ACCOUNT_ANALYTICS } from "./account-analytics";
import { billingWalletChanged } from "./billing-copy-notice";
import { type BillingError, BillingOperationError, billingCall } from "./billing-errors";
import { ledgerTenthsSql } from "./credit-balance-snapshots";
import type { SeatGrant } from "./license-seats";
import { d1Wrote } from "./observed-d1";
import { replicaFirstRow } from "./token-owner-reads";

function welcomeEmailStatement(database: D1Database, userId: string): D1PreparedStatement {
  return database.prepare("SELECT lower(email) AS email FROM users WHERE id = ?1").bind(userId);
}

export function serverOwnerStatement(database: D1Database, serverId: string): D1PreparedStatement {
  return database.prepare("SELECT owner_user_id FROM remote_hosts WHERE host_id = ?1").bind(serverId);
}

export function welcomeGrantId(userId: string): string {
  return `${WELCOME_SOURCE}:${userId}`;
}

export function welcomeTenthsSql(column: WalletColumn, idParam: string): string {
  return `MAX(0, (SELECT COALESCE(SUM(remaining_tenths), 0) FROM credit_grants
      WHERE ${column} = ${idParam} AND scope = 'welcome' AND status = 'active')
    - (SELECT COALESCE(SUM(credits_tenths), 0) FROM credit_holds
      WHERE ${column} = ${idParam} AND status = 'held' AND funding = 'welcome'))`;
}

type Failure = BillingError | BillingOperationError;
export type WalletColumn = "user_id" | "server_id";

const ISSUE_BATCH = 100;
const LICENSE_PAGE = 2_000;
const VALUES_PAGE = 1_500;
const EXPIRE_BATCH = 50;
const WELCOME_TENTHS = creditTenths(CREDIT_WELCOME);
const WELCOME_SOURCE = "welcome";
const WELCOME_ENDS_AT = Date.UTC(9999, 11, 31);
const WELCOME_KNOWN_LIMIT = 5_000;
const welcomeGrantedUsers = new WeakMap<D1Database, Set<string>>();

function welcomeGranted(database: D1Database, userId: string): boolean {
  return welcomeGrantedUsers.get(database)?.has(userId) ?? false;
}

function rememberWelcomeGranted(database: D1Database, userId: string): void {
  let users = welcomeGrantedUsers.get(database);
  if (!users) {
    users = new Set();
    welcomeGrantedUsers.set(database, users);
  }
  if (users.size >= WELCOME_KNOWN_LIMIT) users.clear();
  users.add(userId);
}

function gmailInboxSql(email: string): string {
  const plus = `CASE WHEN instr(${email}, '+') BETWEEN 1 AND instr(${email}, '@') THEN instr(${email}, '+') ELSE instr(${email}, '@') END`;
  return `CASE WHEN substr(${email}, instr(${email}, '@') + 1) IN ('gmail.com', 'googlemail.com')
    THEN replace(substr(${email}, 1, ${plus} - 1), '.', '') || '@gmail.com' END`;
}

function welcomeInboxTakenSql(userParam: string, emailParam: string): string {
  return `EXISTS (
    SELECT 1 FROM credit_welcome_inboxes WHERE inbox = ${gmailInboxSql(emailParam)} AND user_id <> ${userParam}
  )`;
}

export interface CreditGrantsOptions {
  database: D1Database;
  hosts?: D1Database;
  billing: D1Database;
  now: () => number;
  analytics?: AccountAnalytics;
  replicaOwnerReads?: boolean;
  hostOwner?: ((serverId: string, now: number) => Effect.Effect<string | null>) | undefined;
}

interface ExpiredGrantRow {
  account_id: string | null;
  server_id: string | null;
  tenths: number;
}

export interface CreditGrantSweepResult {
  issued: number;
  expired: number;
}

export interface CreditGrantSlot {
  startsAt: number;
  expiresAt: number;
}

interface LicenseRow {
  stripe_subscription_id: string;
  user_id: string;
  users: number;
  tier: string | null;
  billing_interval: string | null;
  current_period_end: number;
  legacy_benefits_until: number | null;
}

interface SeatRow {
  owner_user_id: string;
  seat: number;
  user_id: string;
}

interface DueGrant {
  subscriptionId: string;
  userId: string;
  source: string;
  tenths: number;
  slot: CreditGrantSlot;
}

interface DueGrantRow {
  grant_id: string;
  user_id: string | null;
}

interface WelcomeUser {
  userId: string;
  email: string;
}

function addUtcMonths(at: number, months: number): number {
  const date = new Date(at);
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return Date.UTC(
    first.getUTCFullYear(),
    first.getUTCMonth(),
    Math.min(date.getUTCDate(), lastDay),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  );
}

export function licenseCreditSlot(periodEnd: number, interval: string | null, now: number): CreditGrantSlot | null {
  const months = interval === "year" ? 12 : 1;
  for (let slot = 0; slot < months; slot += 1) {
    const startsAt = addUtcMonths(periodEnd, slot - months);
    const expiresAt = slot === months - 1 ? periodEnd : addUtcMonths(periodEnd, slot + 1 - months);
    if (startsAt <= now && now < expiresAt) return { startsAt, expiresAt };
  }
  return null;
}

const LEGACY_STARTER_CREDITS = 50;
const LEGACY_TEAM_CREDITS = 100;
const LEGACY_TEAM_EXTRA_USER_CREDITS = 50;

function legacyGrantTenths(row: LicenseRow): number {
  return creditTenths(
    row.tier === "starter"
      ? LEGACY_STARTER_CREDITS
      : LEGACY_TEAM_CREDITS + Math.max(0, row.users - 1) * LEGACY_TEAM_EXTRA_USER_CREDITS,
  );
}

const FULL_SEAT_GRANT_MS = 3 * 24 * 60 * 60 * 1_000;

export function seatGrantTenths(slot: CreditGrantSlot, now: number): number {
  const full = creditTenths(LICENSE_SEAT_MONTHLY_CREDITS);
  if (now - slot.startsAt <= FULL_SEAT_GRANT_MS) return full;
  return Math.max(1, Math.ceil((full * (slot.expiresAt - now)) / (slot.expiresAt - slot.startsAt)));
}

function valuePages(values: readonly string[]): string[] {
  const unique = [...new Set(values)];
  return Array.from({ length: Math.ceil(unique.length / VALUES_PAGE) }, (_, index) =>
    JSON.stringify(unique.slice(index * VALUES_PAGE, (index + 1) * VALUES_PAGE)),
  );
}

export const LICENSE_GRANT_PREFIX = "license:";

function licenseSource(subscriptionId: string): string {
  return `${LICENSE_GRANT_PREFIX}${subscriptionId}`;
}

function seatSource(subscriptionId: string, seat: number): string {
  return `${licenseSource(subscriptionId)}:seat:${seat}`;
}

function orderedGrantsSql(spent: string): string {
  return `WITH spent AS (${spent}),
  ordered AS (
    SELECT g.grant_id, g.remaining_tenths AS remaining, g.starts_at, g.expires_at, spent.tenths AS amount,
           COALESCE(SUM(g.remaining_tenths) OVER (
             ORDER BY g.expires_at, g.grant_id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ), 0) AS before
      FROM credit_grants g, spent
     WHERE g.status = 'active' AND g.remaining_tenths > 0 AND spent.tenths > 0
       AND g.expires_at > spent.created_at
       AND g.scope = CASE WHEN spent.funding = 'welcome' THEN 'welcome' ELSE 'all' END
       AND g.grant_id IN (
         SELECT grant_id FROM credit_grants WHERE status = 'active' AND user_id = spent.user_id
         UNION ALL
         SELECT grant_id FROM credit_grants WHERE status = 'active' AND server_id = spent.server_id
       )
  )`;
}

export function consumeGrantsSql(spent: string): string {
  return `${orderedGrantsSql(spent)}
  UPDATE credit_grants
     SET remaining_tenths = credit_grants.remaining_tenths - MIN(ordered.remaining, ordered.amount - ordered.before)
    FROM ordered
   WHERE credit_grants.grant_id = ordered.grant_id AND ordered.before < ordered.amount`;
}

export function moveGrantsSql(
  spent: string,
  target: { user: string; server: string; transfer: string; now: string },
): string {
  return `${orderedGrantsSql(spent)}
  INSERT INTO credit_grants(
    grant_id, user_id, server_id, credits_tenths, remaining_tenths, source, starts_at, expires_at, created_at
  )
  SELECT grant_id || ':' || ${target.transfer}, ${target.user}, ${target.server},
         MIN(remaining, amount - before), MIN(remaining, amount - before), grant_id, starts_at, expires_at, ${target.now}
    FROM ordered
   WHERE before < amount
  ON CONFLICT(grant_id) DO NOTHING`;
}

export function expiringGrantsSql(column: WalletColumn, idParam: string, nowParam: string): string {
  const live = `${column} = ${idParam} AND status = 'active' AND scope = 'all' AND remaining_tenths > 0`;
  const firstExpiry = `(SELECT MIN(expires_at) FROM credit_grants WHERE ${live} AND expires_at > ${nowParam})`;
  return `(SELECT COALESCE(SUM(remaining_tenths), 0) FROM credit_grants WHERE ${live} AND expires_at = ${firstExpiry}) AS expiring_tenths,
    ${firstExpiry} AS expiring_at`;
}

export function creditExpiring(
  row: { expiring_tenths: number; expiring_at: number | null },
  balanceTenths: number,
): CreditExpiring | null {
  const tenths = Math.min(row.expiring_tenths, balanceTenths);
  return row.expiring_at === null || tenths <= 0
    ? null
    : { credits: creditsFromTenths(tenths), expiresAt: row.expiring_at };
}

export class CreditGrants {
  readonly #database: D1Database;
  readonly #hosts: D1Database;
  readonly #billing: D1Database;
  readonly #now: () => number;
  readonly #analytics: AccountAnalytics;
  readonly #replicaOwnerReads: boolean;
  readonly #hostOwner: ((serverId: string, now: number) => Effect.Effect<string | null>) | null;

  constructor(options: CreditGrantsOptions) {
    this.#database = options.database;
    this.#hosts = options.hosts ?? options.database;
    this.#billing = options.billing;
    this.#now = options.now;
    this.#analytics = options.analytics ?? NO_ACCOUNT_ANALYTICS;
    this.#replicaOwnerReads = options.replicaOwnerReads === true;
    this.#hostOwner = options.hostOwner ?? null;
  }

  readonly liveSeats = Effect.fn("CreditGrants.liveSeats")(function* (
    this: CreditGrants,
    subscriptionId: string,
  ): Effect.fn.Return<SeatGrant[], Failure> {
    const prefix = `${licenseSource(subscriptionId)}:seat:`;
    const grants = yield* billingCall(() =>
      this.#billing
        .prepare(
          `SELECT user_id, source FROM credit_grants
            WHERE source > ?1 AND source < ?2 AND expires_at > ?3 AND user_id IS NOT NULL
              AND grant_id = source || ':' || starts_at`,
        )
        .bind(prefix, `${licenseSource(subscriptionId)}:seat;`, this.#now())
        .all<{ user_id: string; source: string }>(),
    );
    return grants.results.map((row) => ({ seat: Number(row.source.slice(prefix.length)), userId: row.user_id }));
  });

  readonly issue = Effect.fn("CreditGrants.issue")(function* (
    this: CreditGrants,
    subscriptionId: string | null,
  ): Effect.fn.Return<number, Failure> {
    const now = this.#now();
    const due = yield* this.#dueGrants(subscriptionId, now);
    let issued = 0;
    for (const { subscriptionId: licenseId, userId, source, tenths, slot } of due) {
      const license = licenseSource(licenseId);
      const grantId = `${source}:${slot.startsAt}`;
      const [inserted] = yield* billingCall(() =>
        this.#billing.batch([
          this.#billing
            .prepare(
              `INSERT INTO credit_grants(
                 grant_id, user_id, server_id, credits_tenths, remaining_tenths, source, starts_at, expires_at,
                 created_at
               )
               SELECT ?1, ?2, NULL, ?3, ?3, ?4, ?5, ?6, ?7
                WHERE NOT EXISTS (SELECT 1 FROM credit_grants WHERE source IN (?4, ?8) AND expires_at > ?7)
                  AND NOT EXISTS (
                    SELECT 1 FROM credit_grants
                     WHERE user_id = ?2 AND status = 'active' AND expires_at > ?7
                       AND source > ?8 || ':seat:' AND source < ?8 || ':seat;' AND grant_id = source || ':' || starts_at
                  )
               ON CONFLICT(grant_id) DO NOTHING`,
            )
            .bind(grantId, userId, tenths, source, slot.startsAt, slot.expiresAt, now, license),
          this.#billing
            .prepare(
              `INSERT INTO credit_ledger(
                 entry_id, user_id, server_id, amount_tenths, kind, actor_user_id, reference, created_at
               )
               SELECT 'grant:' || grant_id, user_id, NULL, credits_tenths, 'grant', NULL, grant_id, created_at
                 FROM credit_grants WHERE grant_id = ?1
               ON CONFLICT(entry_id) DO NOTHING`,
            )
            .bind(grantId),
        ]),
      );
      if (!d1Wrote(inserted)) continue;
      issued += 1;
      billingWalletChanged(userId);
      this.#analytics.track(userId, {
        name: "credit_action",
        action: "granted",
        wallet: "personal",
        credits: creditsFromTenths(tenths),
      });
    }
    return issued;
  }).bind(this);

  readonly #dueGrants = Effect.fn("CreditGrants.dueGrants")(function* (
    this: CreditGrants,
    subscriptionId: string | null,
    now: number,
  ): Effect.fn.Return<DueGrant[], Failure> {
    const due: DueGrant[] = [];
    let after = "";
    while (due.length < ISSUE_BATCH) {
      const { results: page } = yield* billingCall(() =>
        this.#database
          .prepare(
            `SELECT l.stripe_subscription_id, l.user_id, l.users, l.tier, l.billing_interval, l.current_period_end,
                    l.legacy_benefits_until
               FROM licenses l
              WHERE l.stripe_subscription_id ${subscriptionId === null ? ">" : "="} ?2
                AND l.status = 'active' AND l.current_period_end > ?1
              ORDER BY l.stripe_subscription_id LIMIT ?3`,
          )
          .bind(now, subscriptionId ?? after, LICENSE_PAGE)
          .all<LicenseRow>(),
      );
      const last = page.at(-1);
      if (!last) break;
      due.push(...(yield* this.#ungranted(yield* this.#licenseGrants(page, now), now)));
      if (subscriptionId !== null || page.length < LICENSE_PAGE) break;
      after = last.stripe_subscription_id;
    }
    return due.slice(0, ISSUE_BATCH);
  }).bind(this);

  readonly #licenseGrants = Effect.fn("CreditGrants.licenseGrants")(function* (
    this: CreditGrants,
    licenses: readonly LicenseRow[],
    now: number,
  ): Effect.fn.Return<DueGrant[], Failure> {
    const seats = yield* billingCall(() =>
      this.#database
        .prepare(
          `SELECT s.owner_user_id, s.seat, u.id AS user_id
             FROM license_seats s JOIN users u ON u.email = s.email
            WHERE s.owner_user_id IN (SELECT value FROM json_each(?1)) AND u.deleted_at IS NULL
            ORDER BY s.owner_user_id, s.seat`,
        )
        .bind(JSON.stringify([...new Set(licenses.map((license) => license.user_id))]))
        .all<SeatRow>(),
    );
    const seatsByOwner = Map.groupBy(seats.results, (seat) => seat.owner_user_id);
    return licenses.flatMap((license): DueGrant[] => {
      const slot = licenseCreditSlot(license.current_period_end, license.billing_interval, now);
      if (!slot) return [];
      const subscriptionId = license.stripe_subscription_id;
      if ((license.legacy_benefits_until ?? 0) > slot.startsAt) {
        const source = licenseSource(subscriptionId);
        return [{ subscriptionId, userId: license.user_id, source, tenths: legacyGrantTenths(license), slot }];
      }
      return (seatsByOwner.get(license.user_id) ?? [])
        .filter((seat) => seat.seat <= license.users)
        .map((seat) => ({
          subscriptionId,
          userId: seat.user_id,
          source: seatSource(subscriptionId, seat.seat),
          tenths: seatGrantTenths(slot, now),
          slot,
        }));
    });
  }).bind(this);

  readonly #ungranted = Effect.fn("CreditGrants.ungranted")(function* (
    this: CreditGrants,
    grants: readonly DueGrant[],
    now: number,
  ): Effect.fn.Return<DueGrant[], Failure> {
    if (grants.length === 0) return [];
    const sources = grants.flatMap((grant) => [grant.source, licenseSource(grant.subscriptionId)]);
    const live = yield* Effect.forEach(valuePages(sources), (page) =>
      billingCall(() =>
        this.#billing
          .prepare(
            `SELECT DISTINCT source FROM credit_grants
              WHERE source IN (SELECT value FROM json_each(?1)) AND expires_at > ?2`,
          )
          .bind(page, now)
          .all<{ source: string }>(),
      ),
    );
    const liveSources = new Set(live.flatMap(({ results }) => results.map((row) => row.source)));
    const ungranted = grants.filter(
      (grant) => !liveSources.has(grant.source) && !liveSources.has(licenseSource(grant.subscriptionId)),
    );
    if (ungranted.length === 0) return [];
    const userPages = valuePages(ungranted.map((grant) => grant.userId));
    const users = yield* Effect.forEach(userPages, (page) =>
      billingCall(() =>
        this.#database
          .prepare("SELECT id FROM users WHERE id IN (SELECT value FROM json_each(?1))")
          .bind(page)
          .all<{ id: string }>(),
      ),
    );
    const seated = yield* Effect.forEach(userPages, (page) =>
      billingCall(() =>
        this.#billing
          .prepare(
            `SELECT user_id, source FROM credit_grants
              WHERE user_id IN (SELECT value FROM json_each(?1)) AND status = 'active' AND expires_at > ?2
                AND source GLOB 'license:*:seat:*' AND grant_id = source || ':' || starts_at`,
          )
          .bind(page, now)
          .all<{ user_id: string; source: string }>(),
      ),
    );
    const userIds = new Set(users.flatMap(({ results }) => results.map((row) => row.id)));
    const seatedPeople = new Set(
      seated.flatMap(({ results }) =>
        results.map((row) => `${row.user_id} ${row.source.slice(0, row.source.lastIndexOf(":seat:"))}`),
      ),
    );
    return ungranted.filter(
      (grant) =>
        userIds.has(grant.userId) && !seatedPeople.has(`${grant.userId} ${licenseSource(grant.subscriptionId)}`),
    );
  }).bind(this);

  readonly welcome = Effect.fn("CreditGrants.welcome")(function* (
    this: CreditGrants,
    userId: string,
  ): Effect.fn.Return<boolean, Failure> {
    if (welcomeGranted(this.#database, userId)) return false;
    const user = this.#replicaOwnerReads ? yield* this.#replicaWelcomeUser(userId) : yield* this.#welcomeUser(userId);
    if (!user) return false;
    const known = yield* billingCall(() =>
      this.#billing
        .prepare(
          `SELECT CASE WHEN EXISTS (SELECT 1 FROM credit_grants WHERE grant_id = ?1) THEN 2
                       WHEN ${welcomeInboxTakenSql("?2", "?3")} THEN 1
                       ELSE 0 END AS closed`,
        )
        .bind(welcomeGrantId(userId), userId, user.email)
        .first<{ closed: number }>(),
    );
    if (known?.closed === 2) rememberWelcomeGranted(this.#database, userId);
    if (known?.closed) return false;
    return this.#replicaOwnerReads ? yield* this.issueWelcome(userId) : yield* this.#issueWelcome(user);
  }).bind(this);

  #welcomeUser(userId: string): Effect.Effect<WelcomeUser | null, Failure> {
    return billingCall(() => welcomeEmailStatement(this.#database, userId).first<{ email: string }>()).pipe(
      Effect.map((row) => (row ? { userId, email: row.email } : null)),
    );
  }

  #replicaWelcomeUser(userId: string): Effect.Effect<WelcomeUser | null, Failure> {
    return replicaFirstRow<{ email: string }>(this.#database, (database) =>
      welcomeEmailStatement(database, userId),
    ).pipe(
      Effect.mapError(() => new BillingOperationError({})),
      Effect.map((row) => (row ? { userId, email: row.email } : null)),
    );
  }

  readonly issueWelcome = Effect.fn("CreditGrants.issueWelcome")(function* (
    this: CreditGrants,
    userId: string,
  ): Effect.fn.Return<boolean, Failure> {
    const user = yield* this.#welcomeUser(userId);
    return user ? yield* this.#issueWelcome(user) : false;
  }).bind(this);

  readonly #issueWelcome = Effect.fn("CreditGrants.issueWelcomeTo")(function* (
    this: CreditGrants,
    { userId, email }: WelcomeUser,
  ): Effect.fn.Return<boolean, Failure> {
    const grantId = welcomeGrantId(userId);
    const now = this.#now();
    const [inserted] = yield* billingCall(() =>
      this.#billing.batch([
        this.#billing
          .prepare(
            `INSERT INTO credit_grants(
               grant_id, user_id, server_id, credits_tenths, remaining_tenths, source, scope, starts_at, expires_at,
               created_at
             )
             SELECT ?1, ?2, NULL, ?3, ?3, ?4, 'welcome', ?5, ?6, ?5
              WHERE NOT ${welcomeInboxTakenSql("?2", "?7")}
             ON CONFLICT(grant_id) DO NOTHING
             RETURNING grant_id`,
          )
          .bind(grantId, userId, WELCOME_TENTHS, WELCOME_SOURCE, now, WELCOME_ENDS_AT, email),
        this.#billing
          .prepare(
            `INSERT OR IGNORE INTO credit_welcome_inboxes(inbox, user_id, created_at)
             SELECT inbox, ?2, ?3 FROM (SELECT ${gmailInboxSql("?4")} AS inbox)
              WHERE inbox IS NOT NULL
                AND EXISTS (SELECT 1 FROM credit_grants WHERE grant_id = ?1 AND source = 'welcome' AND created_at = ?3)`,
          )
          .bind(grantId, userId, now, email),
        this.#billing
          .prepare(
            `INSERT INTO credit_ledger(
               entry_id, user_id, server_id, amount_tenths, kind, actor_user_id, reference, created_at
             )
             SELECT 'grant:' || grant_id, user_id, NULL, credits_tenths, 'grant', NULL, grant_id, created_at
               FROM credit_grants WHERE grant_id = ?1
             ON CONFLICT(entry_id) DO NOTHING`,
          )
          .bind(grantId),
      ]),
    );
    if (!inserted?.results.length) return false;
    rememberWelcomeGranted(this.#database, userId);
    billingWalletChanged(userId);
    this.#analytics.track(userId, {
      name: "credit_action",
      action: "granted",
      wallet: "personal",
      credits: creditsFromTenths(WELCOME_TENTHS),
    });
    return true;
  }).bind(this);

  readonly expire = Effect.fn("CreditGrants.expire")(function* (this: CreditGrants): Effect.fn.Return<number, Failure> {
    const now = this.#now();
    const due = yield* billingCall(() =>
      this.#billing
        .prepare(
          `SELECT g.grant_id, g.user_id FROM credit_grants g
            WHERE g.status = 'active' AND g.expires_at <= ?1
              AND NOT EXISTS (
                SELECT 1 FROM credit_holds h
                 WHERE h.status = 'held' AND h.user_id = g.user_id AND h.created_at < g.expires_at
              )
              AND NOT EXISTS (
                SELECT 1 FROM credit_holds h
                 WHERE h.status = 'held' AND h.server_id = g.server_id AND h.created_at < g.expires_at
              )
            ORDER BY g.expires_at LIMIT ?2`,
        )
        .bind(now, EXPIRE_BATCH)
        .all<DueGrantRow>(),
    );
    let expired = 0;
    const changed: string[] = [];
    for (const row of due.results) {
      const [lost, closed] = yield* billingCall(() =>
        this.#billing.batch<ExpiredGrantRow>([
          this.#billing
            .prepare(
              `WITH wallet AS (
                 SELECT g.grant_id, g.user_id, g.server_id, g.remaining_tenths AS remaining,
                        ${ledgerTenthsSql("user_id", "g.user_id")} + ${ledgerTenthsSql("server_id", "g.server_id")}
                          AS ledger,
                        COALESCE((
                          SELECT SUM(credits_tenths) FROM credit_holds WHERE status = 'held' AND user_id = g.user_id
                        ), 0)
                          + COALESCE((
                            SELECT SUM(credits_tenths) FROM credit_holds WHERE status = 'held' AND server_id = g.server_id
                          ), 0)
                          AS held,
                        ${welcomeTenthsSql("user_id", "g.user_id")} AS welcome
                   FROM credit_grants g
                  WHERE g.grant_id = ?1 AND g.status = 'active'
               ),
               lost AS (
                 SELECT grant_id, user_id, server_id,
                        MIN(remaining, MAX(0, ledger - held - welcome)) AS tenths
                   FROM wallet
               )
               INSERT INTO credit_ledger(
                 entry_id, user_id, server_id, amount_tenths, kind, actor_user_id, reference, created_at
               )
               SELECT 'expiry:' || grant_id, user_id, server_id, -tenths, 'expiry', NULL, grant_id, ?2
                 FROM lost WHERE tenths > 0
               ON CONFLICT(entry_id) DO NOTHING
               RETURNING server_id, -amount_tenths AS tenths, user_id AS account_id`,
            )
            .bind(row.grant_id, now),
          this.#billing
            .prepare("UPDATE credit_grants SET status = 'expired' WHERE grant_id = ?1 AND status = 'active'")
            .bind(row.grant_id),
        ]),
      );
      if (!d1Wrote(closed)) continue;
      expired += 1;
      if (row.user_id !== null) changed.push(row.user_id);
      for (const entry of lost?.results ?? []) this.#trackExpired(yield* this.#withAccount(entry));
    }
    billingWalletChanged(...changed);
    return expired;
  }).bind(this);

  #withAccount(entry: ExpiredGrantRow): Effect.Effect<ExpiredGrantRow> {
    const serverId = entry.server_id;
    if (entry.account_id !== null || serverId === null || this.#analytics === NO_ACCOUNT_ANALYTICS)
      return Effect.succeed(entry);
    const readFromD1 = () =>
      (this.#replicaOwnerReads
        ? replicaFirstRow<{ owner_user_id: string }>(this.#hosts, (database) =>
            serverOwnerStatement(database, serverId),
          ).pipe(Effect.mapError(() => new BillingOperationError({})))
        : billingCall(() => serverOwnerStatement(this.#hosts, serverId).first<{ owner_user_id: string }>())
      ).pipe(Effect.map((row) => row?.owner_user_id ?? null));
    const owner = this.#hostOwner
      ? this.#hostOwner(serverId, this.#now()).pipe(
          Effect.flatMap((ownerId) => (ownerId !== null ? Effect.succeed<string | null>(ownerId) : readFromD1())),
        )
      : readFromD1();
    return owner.pipe(
      Effect.map((accountId) => ({ ...entry, account_id: accountId })),
      Effect.orElseSucceed(() => entry),
    );
  }

  #trackExpired(entry: ExpiredGrantRow): void {
    this.#analytics.track(entry.account_id, {
      name: "credit_action",
      action: "grant_expired",
      wallet: entry.server_id === null ? "personal" : "server",
      credits: creditsFromTenths(entry.tenths),
    });
  }

  readonly sweep = Effect.fn("CreditGrants.sweep")(function* (
    this: CreditGrants,
  ): Effect.fn.Return<CreditGrantSweepResult, Failure> {
    const expired = yield* this.expire();
    const issued = yield* this.issue(null);
    return { issued, expired };
  }).bind(this);
}
