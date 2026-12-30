import { Effect, Schema } from "effect";

class BillingEntitlementError extends Schema.TaggedError<BillingEntitlementError>()("BillingEntitlementError", {}) {}

import {
  BILLING_PLANS,
  type BillingPlanId,
  type BillingSubscriptionStatus,
  LEGACY_MEMBER_LIMITS,
  memberLimitForPlan,
} from "@openbot/contracts/billing";
import { isOneOf, isString } from "@openbot/contracts/runtime-values";
import { OPEN_STATUSES_SQL } from "./billing-errors";

const ENTITLED_STATUSES: readonly BillingSubscriptionStatus[] = ["active", "trialing", "past_due"];
const ENTITLED_STATUSES_SQL = `(${ENTITLED_STATUSES.map((status) => `'${status}'`).join(", ")})`;

export interface BillingEntitlement {
  plan: BillingPlanId;
  storageGb: number;
  memberLimit: number;
  status: BillingSubscriptionStatus;
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  hosted: boolean;
}

export function subscriptionPaysForOwnerSql(subscription: string, owner: string): string {
  return `(${subscription}.user_id = ${owner} OR EXISTS(SELECT 1 FROM remote_owner_transfers paid_transfer
    WHERE paid_transfer.host_id = ${subscription}.server_id AND paid_transfer.from_user_id = ${subscription}.user_id
      AND paid_transfer.status = 'accepted'))`;
}

export interface ServerEntitlementRow {
  plan: string;
  status: BillingSubscriptionStatus;
  current_period_end: number | null;
  cancel_at_period_end: number;
  legacy_member_limits: number | null;
  hosted: number;
}

export interface ServerEntitlementJsonRow extends ServerEntitlementRow {
  updated_at: number;
}

export interface EntitlementDatabases {
  readonly database: D1Database;
  readonly hosts: D1Database;
}

export interface ServerPayersColumns {
  payer_owner_user_id: string | null;
  payer_transfer_from_user_ids: string;
  payer_hosted_owner_user_id: string | null;
  payer_legacy_member_limits: number | null;
}

function serverPayersColumnsSql(server: string): string {
  return `(SELECT ph.owner_user_id FROM remote_hosts ph WHERE ph.host_id = ${server}) AS payer_owner_user_id,
    (SELECT json_group_array(pt.from_user_id) FROM remote_owner_transfers pt
      WHERE pt.host_id = ${server} AND pt.status = 'accepted') AS payer_transfer_from_user_ids,
    (SELECT phs.owner_user_id FROM hosted_servers phs WHERE phs.server_id = ${server}) AS payer_hosted_owner_user_id,
    (SELECT phs.legacy_member_limits FROM hosted_servers phs WHERE phs.server_id = ${server}) AS payer_legacy_member_limits`;
}

export function joinedServerPayersColumnsSql(hostAlias: string, hostedAlias: string): string {
  return `${hostAlias}.owner_user_id AS payer_owner_user_id,
    (SELECT json_group_array(pt.from_user_id) FROM remote_owner_transfers pt
      WHERE pt.host_id = ${hostAlias}.host_id AND pt.status = 'accepted') AS payer_transfer_from_user_ids,
    ${hostedAlias}.owner_user_id AS payer_hosted_owner_user_id,
    ${hostedAlias}.legacy_member_limits AS payer_legacy_member_limits`;
}

const SERVER_PAYERS_SQL = `SELECT ${serverPayersColumnsSql("?1")}`;

export function organizationNameSql(owner: string): string {
  return `(SELECT COALESCE(org.name, org_owner.name, org_owner.email) FROM users org_owner
    LEFT JOIN organizations org ON org.owner_user_id = org_owner.id WHERE org_owner.id = ${owner})`;
}

export interface ServerPaymentRow {
  kind: "license" | "subscription";
  key_id: string;
  user_id: string;
  plan: string | null;
  users: number | null;
  status: string;
  current_period_end: number | null;
  cancel_at_period_end: number;
  updated_at: number;
  organization?: string | null;
}

export const SERVER_PAYMENTS_SQL = `SELECT 'license' AS kind, l.user_id AS key_id, l.user_id, COALESCE(l.tier, 'team') AS plan, l.users, l.status,
         l.current_period_end, l.cancel_at_period_end, l.updated_at, ${organizationNameSql("l.user_id")} AS organization
    FROM licenses l
   WHERE l.user_id IN (SELECT value FROM json_each(?1)) AND l.status IN ${OPEN_STATUSES_SQL}
  UNION ALL
  SELECT 'subscription' AS kind, s.server_id AS key_id, s.user_id, s.plan, NULL AS users, s.status,
         s.current_period_end, s.cancel_at_period_end, s.updated_at, NULL AS organization
    FROM billing_subscriptions s
   WHERE s.server_id IN (SELECT value FROM json_each(?2)) AND s.status IN ${ENTITLED_STATUSES_SQL}`;

export function serverPaymentsBinds(ownerIds: readonly string[], serverIds: readonly string[]): [string, string] {
  return [JSON.stringify([...new Set(ownerIds)]), JSON.stringify([...new Set(serverIds)])];
}

function transferFromUserIds(value: string): Set<string> {
  const ids = JSON.parse(value);
  return new Set(Array.isArray(ids) ? ids.filter(isString) : []);
}

export function serverEntitlementRows(
  serverId: string,
  payers: ServerPayersColumns,
  payments: readonly ServerPaymentRow[],
): ServerEntitlementJsonRow[] {
  const transferFroms = transferFromUserIds(payers.payer_transfer_from_user_ids);
  return payments.flatMap((payment) => {
    if (payment.kind !== "subscription" || payment.key_id !== serverId || payment.plan === null) return [];
    if (!isOneOf(ENTITLED_STATUSES, payment.status)) return [];
    const paysOwner =
      payers.payer_owner_user_id !== null &&
      (payment.user_id === payers.payer_owner_user_id || transferFroms.has(payment.user_id));
    const hosted = payers.payer_hosted_owner_user_id === payment.user_id;
    if (!paysOwner && !hosted) return [];
    return [
      {
        plan: payment.plan,
        status: payment.status,
        current_period_end: payment.current_period_end,
        cancel_at_period_end: payment.cancel_at_period_end,
        legacy_member_limits: hosted ? payers.payer_legacy_member_limits : null,
        hosted: hosted ? 1 : 0,
        updated_at: payment.updated_at,
      },
    ];
  });
}

export function ownerLicenseRows(ownerId: string, payments: readonly ServerPaymentRow[]): OwnerLicenseJsonRow[] {
  return payments.flatMap((payment) =>
    payment.kind === "license" && payment.key_id === ownerId && payment.users !== null
      ? [
          {
            owner_id: payment.user_id,
            users: payment.users,
            tier: payment.plan,
            organization: payment.organization ?? null,
            status: payment.status,
            current_period_end: payment.current_period_end,
            updated_at: payment.updated_at,
          },
        ]
      : [],
  );
}

function updatedFirst<Row extends { updated_at: number }>(rows: Row[]): Row[] {
  return rows.sort((left, right) => right.updated_at - left.updated_at);
}

export function serverEntitlementFromRows(
  rows: readonly ServerEntitlementRow[],
  now: number,
): BillingEntitlement | null {
  for (const row of rows) {
    const plan = BILLING_PLANS.find((candidate) => candidate.id === row.plan);
    if (!plan) continue;
    if (!entitled(row, now)) continue;
    return {
      plan: plan.id,
      storageGb: plan.storageGb,
      memberLimit: memberLimit(plan.id, row.legacy_member_limits),
      status: row.status,
      currentPeriodEnd: row.current_period_end,
      cancelAtPeriodEnd: row.cancel_at_period_end === 1,
      hosted: row.hosted === 1,
    };
  }
  return null;
}

const entitlementRead = <Row>(read: () => Promise<Row>) =>
  Effect.tryPromise({ try: read, catch: () => new BillingEntitlementError({}) });

export const getServerEntitlement = Effect.fn("Billing.getServerEntitlement")(function* (
  databases: EntitlementDatabases,
  serverId: string,
  now = Date.now(),
): Effect.fn.Return<BillingEntitlement | null, BillingEntitlementError> {
  const [payers, payments] = yield* Effect.all(
    [
      entitlementRead(() => databases.hosts.prepare(SERVER_PAYERS_SQL).bind(serverId).first<ServerPayersColumns>()),
      entitlementRead(() =>
        databases.database
          .prepare(SERVER_PAYMENTS_SQL)
          .bind(...serverPaymentsBinds([], [serverId]))
          .all<ServerPaymentRow>(),
      ),
    ],
    { concurrency: "unbounded" },
  );
  if (!payers) return null;
  return serverEntitlementFromRows(updatedFirst(serverEntitlementRows(serverId, payers, payments.results)), now);
});

const ACCOUNT_HOSTED_SERVERS_SQL = "SELECT server_id FROM hosted_servers WHERE owner_user_id = ?";

const ACCOUNT_SUBSCRIPTIONS_SQL = `SELECT server_id, status, current_period_end FROM billing_subscriptions
  WHERE user_id = ? AND status IN ${ENTITLED_STATUSES_SQL}`;

export const accountHasServerPlan = Effect.fn("Billing.accountHasServerPlan")(function* (
  databases: EntitlementDatabases,
  userId: string,
  now = Date.now(),
): Effect.fn.Return<boolean, BillingEntitlementError> {
  const [hosted, subscriptions] = yield* Effect.all(
    [
      entitlementRead(() =>
        databases.hosts.prepare(ACCOUNT_HOSTED_SERVERS_SQL).bind(userId).all<{ server_id: string }>(),
      ),
      entitlementRead(() =>
        databases.database
          .prepare(ACCOUNT_SUBSCRIPTIONS_SQL)
          .bind(userId)
          .all<{ server_id: string; status: BillingSubscriptionStatus; current_period_end: number | null }>(),
      ),
    ],
    { concurrency: "unbounded" },
  );
  const servers = new Set(hosted.results.map((row) => row.server_id));
  return subscriptions.results.some((row) => servers.has(row.server_id) && entitled(row, now));
});

export interface OwnerLicense {
  ownerId: string;
  users: number;
  entitled: boolean;
  organization: string | null;
}

export interface OwnerLicenseRow {
  owner_id: string;
  users: number;
  tier?: string | null;
  organization?: string | null;
  status: string;
  current_period_end: number | null;
}

const HOST_OWNER_SQL = "SELECT owner_user_id FROM remote_hosts WHERE host_id = ?";

const OWNER_LICENSES_BATCH_SQL = `SELECT user_id AS owner_id, users, COALESCE(tier, 'team') AS tier, status, current_period_end,
         ${organizationNameSql("licenses.user_id")} AS organization
    FROM licenses
  WHERE user_id IN (SELECT value FROM json_each(?1)) AND status IN ${OPEN_STATUSES_SQL} ORDER BY updated_at DESC`;

export interface OwnerLicenseJsonRow extends OwnerLicenseRow {
  updated_at: number;
}

export function ownerLicenseFromRows(rows: readonly OwnerLicenseRow[], now: number): OwnerLicense | null {
  const row = rows.find((license) => licenseEntitled(license, now)) ?? rows[0];
  if (!row) return null;
  const entitled = licenseEntitled(row, now);
  return {
    ownerId: row.owner_id,
    users: row.users,
    entitled,
    organization: entitled && row.tier === "team" ? (row.organization ?? null) : null,
  };
}

export const ownerLicensesForUsers = Effect.fn("Billing.ownerLicensesForUsers")(function* (
  database: D1Database,
  ownerIds: readonly string[],
  now = Date.now(),
): Effect.fn.Return<Map<string, OwnerLicense>, BillingEntitlementError> {
  const requested = [...new Set(ownerIds)];
  const result = new Map<string, OwnerLicense>();
  if (requested.length === 0) return result;
  const rows = yield* entitlementRead(() =>
    database.prepare(OWNER_LICENSES_BATCH_SQL).bind(JSON.stringify(requested)).all<OwnerLicenseRow>(),
  );
  const grouped = new Map<string, OwnerLicenseRow[]>();
  for (const row of rows.results) {
    const list = grouped.get(row.owner_id) ?? [];
    list.push(row);
    grouped.set(row.owner_id, list);
  }
  for (const [ownerId, ownerRows] of grouped) {
    const license = ownerLicenseFromRows(ownerRows, now);
    if (license) result.set(ownerId, license);
  }
  return result;
});

export const ownerLicenseForHost = Effect.fn("Billing.ownerLicenseForHost")(function* (
  databases: EntitlementDatabases,
  hostId: string,
  now = Date.now(),
): Effect.fn.Return<OwnerLicense | null, BillingEntitlementError> {
  const host = yield* entitlementRead(() =>
    databases.hosts.prepare(HOST_OWNER_SQL).bind(hostId).first<{ owner_user_id: string }>(),
  );
  if (!host) return null;
  const licenses = yield* ownerLicensesForUsers(databases.database, [host.owner_user_id], now);
  return licenses.get(host.owner_user_id) ?? null;
});

const LICENSED_USERS_SQL = `SELECT u.id AS user_id, s.owner_user_id, s.role, COALESCE(l.tier, 'team') AS tier, l.status, l.current_period_end
  FROM json_each(?1) requested
  JOIN users u ON u.id = requested.value
  JOIN license_seats s ON s.email = u.email
  JOIN licenses l ON l.user_id = s.owner_user_id AND s.seat <= l.users
 WHERE u.deleted_at IS NULL AND l.status IN ${ENTITLED_STATUSES_SQL}`;

const LICENSED_EMAIL_SQL = `SELECT s.email AS user_id, s.owner_user_id, s.role, COALESCE(l.tier, 'team') AS tier, l.status, l.current_period_end
  FROM license_seats s
  JOIN licenses l ON l.user_id = s.owner_user_id AND s.seat <= l.users
 WHERE s.email = ?1 AND l.status IN ${ENTITLED_STATUSES_SQL}`;

interface LicensedUserRow {
  user_id: string;
  owner_user_id: string;
  role: string;
  tier: string;
  status: string;
  current_period_end: number | null;
}

export class LicenseHolders {
  readonly #owners = new Map<string, Map<string, { role: string; tier: string }>>();

  constructor(rows: readonly LicensedUserRow[], now: number) {
    for (const row of rows) {
      if (!licenseEntitled(row, now)) continue;
      const owners = this.#owners.get(row.user_id) ?? new Map<string, { role: string; tier: string }>();
      owners.set(row.owner_user_id, { role: row.role, tier: row.tier });
      this.#owners.set(row.user_id, owners);
    }
  }

  licensed(person: string): boolean {
    return this.#owners.has(person);
  }

  memberOf(person: string, ownerId: string): boolean {
    return this.#owners.get(person)?.has(ownerId) ?? false;
  }

  adminOf(person: string, ownerId: string): boolean {
    return this.#owners.get(person)?.get(ownerId)?.role === "admin";
  }

  guestOf(person: string, ownerId: string): boolean {
    if (person === ownerId || this.memberOf(person, ownerId)) return false;
    const owners = this.#owners.get(person);
    if (!owners) return false;
    for (const [seatOwnerId, seat] of owners) {
      if (seatOwnerId !== ownerId && seat.tier === "team") return true;
    }
    return false;
  }
}

export const licenseHolders = Effect.fn("Billing.licenseHolders")(function* (
  database: D1Database,
  userIds: readonly string[],
  now = Date.now(),
): Effect.fn.Return<LicenseHolders, BillingEntitlementError> {
  const requested = [...new Set(userIds)];
  if (requested.length === 0) return new LicenseHolders([], now);
  const rows = yield* entitlementRead(() =>
    database.prepare(LICENSED_USERS_SQL).bind(JSON.stringify(requested)).all<LicensedUserRow>(),
  );
  return new LicenseHolders(rows.results, now);
});

export const licenseHoldersOfEmail = Effect.fn("Billing.licenseHoldersOfEmail")(function* (
  database: D1Database,
  email: string,
  now = Date.now(),
): Effect.fn.Return<LicenseHolders, BillingEntitlementError> {
  const rows = yield* entitlementRead(() => database.prepare(LICENSED_EMAIL_SQL).bind(email).all<LicensedUserRow>());
  return new LicenseHolders(rows.results, now);
});

const LICENSED_PEOPLE_SQL = `SELECT 1 AS people, l.status, l.current_period_end
  FROM users u
  JOIN license_seats s ON s.email = u.email
  JOIN licenses l ON l.user_id = s.owner_user_id AND s.seat <= l.users
 WHERE u.id = ?1 AND u.deleted_at IS NULL AND l.status IN ${ENTITLED_STATUSES_SQL}
UNION ALL
SELECT l.users AS people, l.status, l.current_period_end
  FROM licenses l
 WHERE l.user_id = ?1 AND l.legacy_benefits_until > ?2 AND l.status IN ${ENTITLED_STATUSES_SQL}`;

export const accountLicensedPeople = Effect.fn("Billing.accountLicensedPeople")(function* (
  database: D1Database,
  userId: string,
  now = Date.now(),
): Effect.fn.Return<number, BillingEntitlementError> {
  const rows = yield* entitlementRead(() =>
    database
      .prepare(LICENSED_PEOPLE_SQL)
      .bind(userId, now)
      .all<{ people: number; status: string; current_period_end: number | null }>(),
  );
  return Math.max(0, ...rows.results.filter((row) => licenseEntitled(row, now)).map((row) => row.people));
});

const ENTITLED_PLANS_SQL = `(${BILLING_PLANS.map((plan) => `'${plan.id}'`).join(", ")})`;

const ENTITLED_SERVER_SUBSCRIPTIONS_SQL = `SELECT server_id, user_id FROM billing_subscriptions
  WHERE server_id IN (SELECT value FROM json_each(?1)) AND plan IN ${ENTITLED_PLANS_SQL}
    AND (status IN ('active', 'trialing') OR (status = 'past_due' AND current_period_end > ?2))`;

const ACCEPTED_TRANSFERS_SQL = `SELECT host_id, from_user_id FROM remote_owner_transfers
  WHERE host_id IN (SELECT value FROM json_each(?)) AND status = 'accepted'`;

function payerKey(serverId: string, userId: string): string {
  return JSON.stringify([serverId, userId]);
}

export const entitledServerIds = Effect.fn("Billing.entitledServerIds")(function* (
  databases: EntitlementDatabases,
  serverIds: readonly string[],
  ownerId: string,
  now: number,
): Effect.fn.Return<string[], BillingEntitlementError> {
  if (serverIds.length === 0) return [];
  const subscriptions = yield* entitlementRead(() =>
    databases.database
      .prepare(ENTITLED_SERVER_SUBSCRIPTIONS_SQL)
      .bind(JSON.stringify(serverIds), now)
      .all<{ server_id: string; user_id: string }>(),
  );
  const transferred = [
    ...new Set(subscriptions.results.filter((row) => row.user_id !== ownerId).map((row) => row.server_id)),
  ];
  const transfers =
    transferred.length === 0
      ? []
      : (yield* entitlementRead(() =>
          databases.hosts
            .prepare(ACCEPTED_TRANSFERS_SQL)
            .bind(JSON.stringify(transferred))
            .all<{ host_id: string; from_user_id: string }>(),
        )).results;
  const accepted = new Set(transfers.map((row) => payerKey(row.host_id, row.from_user_id)));
  const entitledIds = new Set(
    subscriptions.results
      .filter((row) => row.user_id === ownerId || accepted.has(payerKey(row.server_id, row.user_id)))
      .map((row) => row.server_id),
  );
  return serverIds.filter((serverId) => entitledIds.has(serverId));
});

export function licenseEntitled(license: { status: string; current_period_end: number | null }, now: number): boolean {
  const status = license.status;
  return (
    isOneOf(ENTITLED_STATUSES, status) && entitled({ status, current_period_end: license.current_period_end }, now)
  );
}

function entitled(row: { status: BillingSubscriptionStatus; current_period_end: number | null }, now: number): boolean {
  return row.status !== "past_due" || (row.current_period_end !== null && row.current_period_end > now);
}

function memberLimit(plan: BillingPlanId, legacyMemberLimits: number | null): number {
  return legacyMemberLimits === 0 ? memberLimitForPlan(plan) : LEGACY_MEMBER_LIMITS[plan];
}

function serverMemberLimitSql(server: string): string {
  return `SELECT l.member_limit FROM server_member_limits l
  LEFT JOIN remote_hosts lh ON lh.host_id = l.server_id AND lh.owner_user_id = l.owner_user_id
  LEFT JOIN hosted_servers lhs ON lhs.server_id = l.server_id AND lhs.owner_user_id = l.owner_user_id
 WHERE l.server_id = ${server} AND (lh.host_id IS NOT NULL OR lhs.server_id IS NOT NULL)`;
}

export const SERVER_MEMBER_LIMIT_SQL = serverMemberLimitSql("?");
