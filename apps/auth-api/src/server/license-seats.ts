import type { LicenseSeatRole, LicenseUser } from "@openbot/contracts/license";
import { Effect } from "effect";
import { organizationNameSql } from "./billing-entitlement";
import { type BillingError, type BillingOperationError, billingCall, OPEN_STATUSES_SQL } from "./billing-errors";

const FREE_SEAT_SQL = `(SELECT MIN(free.seat) FROM (
    SELECT 1 AS seat UNION ALL SELECT seat + 1 FROM license_seats WHERE owner_user_id = ?1
  ) free WHERE free.seat NOT IN (SELECT seat FROM license_seats WHERE owner_user_id = ?1))`;

export const SEAT_BUYER_SQL = `INSERT INTO license_seats(owner_user_id, seat, email, created_at)
  SELECT u.id, ${FREE_SEAT_SQL}, u.email, ?3 FROM users u
   WHERE u.id = ?1 AND u.deleted_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM licenses WHERE stripe_subscription_id = ?2 AND status IN ${OPEN_STATUSES_SQL})
     AND NOT EXISTS (SELECT 1 FROM licenses WHERE user_id = ?1 AND status IN ${OPEN_STATUSES_SQL})
     AND NOT EXISTS (SELECT 1 FROM license_seats WHERE owner_user_id = ?1 AND email = u.email)
     AND (
       ?4 = 1
       OR NOT EXISTS (SELECT 1 FROM license_seats WHERE owner_user_id = ?1)
       OR (SELECT COUNT(*) FROM license_seats WHERE owner_user_id = ?1) > ?4
     )`;

export const TRIM_SURPLUS_SEATS_SQL = `DELETE FROM license_seats
  WHERE owner_user_id = ?1
    AND (
      SELECT COUNT(*) FROM license_seats keep
       WHERE keep.owner_user_id = ?1
         AND (
           keep.email = (SELECT email FROM users WHERE id = ?1)
           OR (
             license_seats.email <> COALESCE((SELECT email FROM users WHERE id = ?1), '')
             AND keep.seat <= license_seats.seat
           )
         )
    ) > ?2
    AND NOT EXISTS (SELECT 1 FROM licenses WHERE stripe_subscription_id = ?3 AND status IN ${OPEN_STATUSES_SQL})
    AND NOT EXISTS (SELECT 1 FROM licenses WHERE user_id = ?1 AND status IN ${OPEN_STATUSES_SQL})
  RETURNING email`;

const ASSIGN_SEAT_SQL = `INSERT INTO license_seats(owner_user_id, seat, email, created_at)
  SELECT ?1, next.seat, ?2, ?3 FROM (SELECT COALESCE(
      (SELECT ?4 WHERE ?4 NOT IN (SELECT seat FROM license_seats WHERE owner_user_id = ?1)),
      ${FREE_SEAT_SQL}
    ) AS seat) next
   WHERE next.seat <= (
     SELECT MAX(users) FROM licenses WHERE user_id = ?1 AND status IN ${OPEN_STATUSES_SQL}
   )
  ON CONFLICT DO NOTHING
  RETURNING seat`;

const MOVE_SEAT_SQL = `UPDATE license_seats SET seat = ${FREE_SEAT_SQL}
  WHERE owner_user_id = ?1 AND seat = (SELECT MAX(seat) FROM license_seats WHERE owner_user_id = ?1)
    AND seat > ?2 AND ${FREE_SEAT_SQL} <= ?2`;

const LICENSE_SEATS_BATCH_SQL = `SELECT s.owner_user_id, s.email, s.seat, s.role, CASE WHEN o.email = s.email THEN o.name END AS name,
         o.email = s.email AS owner
    FROM license_seats s JOIN users o ON o.id = s.owner_user_id
   WHERE s.owner_user_id IN (SELECT value FROM json_each(?1))
   ORDER BY s.owner_user_id, owner DESC, s.seat`;

const LICENSE_COVERAGE_SQL = `SELECT l.user_id AS owner_user_id, o.name AS owner_name, o.email AS owner_email, l.status,
         l.current_period_end, COALESCE(l.tier, 'team') AS tier, l.users, s.role, ${organizationNameSql("l.user_id")} AS organization
    FROM users u
    JOIN license_seats s ON s.email = u.email
    JOIN licenses l ON l.user_id = s.owner_user_id AND s.seat <= l.users AND l.status IN ${OPEN_STATUSES_SQL}
    JOIN users o ON o.id = l.user_id
   WHERE u.id = ? AND u.deleted_at IS NULL
   ORDER BY o.name COLLATE NOCASE, o.email`;

interface LicenseSeatRow {
  email: string;
  seat: number;
  role: string;
  name: string | null;
  owner: number;
}

interface OwnerLicenseSeatRow extends LicenseSeatRow {
  owner_user_id: string;
}

export interface LicenseCoverageRow {
  owner_user_id: string;
  owner_name: string | null;
  owner_email: string;
  status: string;
  current_period_end: number | null;
  tier: string;
  users: number;
  role: string;
  organization: string | null;
}

export function licenseSeats(
  database: D1Database,
  ownerId: string,
): Effect.Effect<LicenseSeatRow[], BillingError | BillingOperationError> {
  return licenseSeatsForOwners(database, [ownerId]).pipe(Effect.map((grouped) => grouped.get(ownerId) ?? []));
}

export function licenseSeatRow(
  database: D1Database,
  ownerId: string,
  email: string,
): Effect.Effect<{ email: string; role: string } | null, BillingError | BillingOperationError> {
  return billingCall(() =>
    database
      .prepare("SELECT email, role FROM license_seats WHERE owner_user_id = ? AND email = ? LIMIT 1")
      .bind(ownerId, email)
      .first<{ email: string; role: string }>(),
  );
}

export const licenseSeatsForOwners = Effect.fn("LicenseSeats.forOwners")(function* (
  database: D1Database,
  ownerIds: readonly string[],
): Effect.fn.Return<Map<string, LicenseSeatRow[]>, BillingError | BillingOperationError> {
  const unique = [...new Set(ownerIds)];
  const grouped = new Map<string, LicenseSeatRow[]>();
  if (unique.length === 0) return grouped;
  const rows = yield* billingCall(() =>
    database.prepare(LICENSE_SEATS_BATCH_SQL).bind(JSON.stringify(unique)).all<OwnerLicenseSeatRow>(),
  );
  for (const row of rows.results) {
    const list = grouped.get(row.owner_user_id) ?? [];
    list.push(row);
    grouped.set(row.owner_user_id, list);
  }
  return grouped;
});

export function seatedAccountIds(
  database: D1Database,
  ownerId: string,
): Effect.Effect<string[], BillingError | BillingOperationError> {
  return billingCall(() =>
    database
      .prepare(
        `SELECT DISTINCT u.id FROM license_seats s JOIN users u ON u.email = s.email
          WHERE s.owner_user_id = ? AND u.deleted_at IS NULL`,
      )
      .bind(ownerId)
      .all<{ id: string }>(),
  ).pipe(Effect.map((rows) => rows.results.map((row) => row.id)));
}

export function licenseCoverage(
  database: D1Database,
  userId: string,
): Effect.Effect<LicenseCoverageRow[], BillingError | BillingOperationError> {
  return billingCall(() => database.prepare(LICENSE_COVERAGE_SQL).bind(userId).all<LicenseCoverageRow>()).pipe(
    Effect.map((rows) => rows.results),
  );
}

export function licenseUser(row: LicenseSeatRow): LicenseUser {
  const owner = row.owner === 1;
  return {
    name: row.name,
    email: row.email,
    servers: [],
    owner,
    ...(!owner && row.role === "admin" ? { role: "admin" as const } : {}),
  };
}

export const moveSeatsBelow = Effect.fn("LicenseSeats.moveSeatsBelow")(function* (
  database: D1Database,
  ownerId: string,
  users: number,
) {
  const surplus = (yield* licenseSeats(database, ownerId)).filter((row) => row.seat > users);
  if (surplus.length === 0) return;
  yield* billingCall(() => database.batch(surplus.map(() => database.prepare(MOVE_SEAT_SQL).bind(ownerId, users))));
});

export interface SeatGrant {
  seat: number;
  userId: string;
}

export function preferredSeat(options: {
  taken: readonly number[];
  users: number;
  grants: readonly SeatGrant[];
  userId: string | null;
}): number | null {
  const taken = new Set(options.taken);
  const free = Array.from({ length: options.users }, (_, index) => index + 1).filter((seat) => !taken.has(seat));
  const granted = new Set(options.grants.map((grant) => grant.seat));
  const own = options.grants.filter((grant) => grant.userId === options.userId).map((grant) => grant.seat);
  if (own.length === 0) return free.find((seat) => !granted.has(seat)) ?? null;
  return free.find((seat) => own.includes(seat)) ?? free.find((seat) => granted.has(seat)) ?? null;
}

export type SeatAssignment = "assigned" | "already_assigned" | "full";

export const assignSeat = Effect.fn("LicenseSeats.assign")(function* (
  database: D1Database,
  ownerId: string,
  email: string,
  now: number,
  preferred: number | null,
): Effect.fn.Return<SeatAssignment, BillingError | BillingOperationError> {
  const inserted = yield* billingCall(() =>
    database.prepare(ASSIGN_SEAT_SQL).bind(ownerId, email, now, preferred).first<{ seat: number }>(),
  );
  if (inserted !== null) return "assigned";
  const seated = yield* licenseSeatRow(database, ownerId, email);
  return seated ? "already_assigned" : "full";
});

export function removeSeat(
  database: D1Database,
  ownerId: string,
  email: string,
): Effect.Effect<boolean, BillingError | BillingOperationError> {
  return billingCall(() =>
    database
      .prepare("DELETE FROM license_seats WHERE owner_user_id = ? AND email = ? RETURNING email")
      .bind(ownerId, email)
      .first<{ email: string }>(),
  ).pipe(Effect.map((row) => row !== null));
}

export function removeMemberSeatByAdmin(
  database: D1Database,
  ownerId: string,
  ownerEmail: string,
  actorEmail: string,
  targetEmail: string,
): Effect.Effect<boolean, BillingError | BillingOperationError> {
  return billingCall(() =>
    database
      .prepare(
        `DELETE FROM license_seats
          WHERE owner_user_id = ?1 AND email = ?2 AND email <> ?3 AND role = 'member'
            AND EXISTS (
              SELECT 1 FROM license_seats
               WHERE owner_user_id = ?1 AND email = ?4 AND role = 'admin'
            )
         RETURNING email`,
      )
      .bind(ownerId, targetEmail, ownerEmail, actorEmail)
      .first<{ email: string }>(),
  ).pipe(Effect.map((row) => row !== null));
}

export function setSeatRole(
  database: D1Database,
  ownerId: string,
  email: string,
  role: LicenseSeatRole,
): Effect.Effect<boolean, BillingError | BillingOperationError> {
  return billingCall(() =>
    database
      .prepare("UPDATE license_seats SET role = ? WHERE owner_user_id = ? AND email = ? RETURNING email")
      .bind(role, ownerId, email)
      .first<{ email: string }>(),
  ).pipe(Effect.map((row) => row !== null));
}

export function setOrganizationName(
  database: D1Database,
  ownerId: string,
  name: string,
  now: number,
): Effect.Effect<void, BillingError | BillingOperationError> {
  return billingCall(() =>
    database
      .prepare(
        `INSERT INTO organizations(owner_user_id, name, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(owner_user_id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
      )
      .bind(ownerId, name, now)
      .run(),
  ).pipe(Effect.asVoid);
}

const SEAT_EMAIL_CLAIMS = {
  assigned: {
    prefix: "openbot_license_assigned:",
    ratePrefix: "openbot_license_rate_assigned:",
    type: "license_email_assigned",
    rateType: "license_email_rate_assigned",
    opposite: "openbot_license_removed:",
  },
  removed: {
    prefix: "openbot_license_removed:",
    ratePrefix: "openbot_license_rate_removed:",
    type: "license_email_removed",
    rateType: "license_email_rate_removed",
    opposite: "openbot_license_assigned:",
  },
} as const;
const SEAT_EMAILS_PER_DAY = 50;
const DAY_MS = 86_400_000;

export const claimSeatEmail = Effect.fn("LicenseSeats.claimEmail")(function* (
  database: D1Database,
  kind: keyof typeof SEAT_EMAIL_CLAIMS,
  license: { stripe_subscription_id: string; users: number },
  email: string,
  now: number,
): Effect.fn.Return<boolean, BillingError | BillingOperationError> {
  const claimSpec = SEAT_EMAIL_CLAIMS[kind];
  const prefix = `${claimSpec.prefix}${license.stripe_subscription_id}:`;
  const ratePrefix = `${claimSpec.ratePrefix}${license.stripe_subscription_id}:`;
  const digest = yield* billingCall(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(email)));
  const emailHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const claim = yield* billingCall(() =>
    database
      .prepare(
        `INSERT INTO billing_webhook_events(event_id, type, received_at)
         SELECT ?1 || ?2, ?6, ?3
          WHERE (SELECT COUNT(*) FROM billing_webhook_events
                  WHERE event_id >= ?7 AND event_id < ?7 || 'z' AND received_at > ?4) < ?5
         ON CONFLICT DO NOTHING
         RETURNING event_id`,
      )
      .bind(
        prefix,
        emailHash,
        now,
        now - DAY_MS,
        Math.max(SEAT_EMAILS_PER_DAY, license.users),
        claimSpec.type,
        ratePrefix,
      )
      .first<{ event_id: string }>(),
  );
  if (claim === null) return false;
  const oppositeClaim = `${claimSpec.opposite}${license.stripe_subscription_id}:${emailHash}`;
  const rateEventId = `${ratePrefix}${now}:${crypto.randomUUID()}`;
  yield* billingCall(() =>
    database.batch([
      database
        .prepare("INSERT INTO billing_webhook_events(event_id, type, received_at) VALUES (?, ?, ?)")
        .bind(rateEventId, claimSpec.rateType, now),
      database.prepare("DELETE FROM billing_webhook_events WHERE event_id = ?").bind(oppositeClaim),
    ]),
  );
  return true;
});

const SWEEP_LICENSES = 20;
const ENDED_LICENSE_SEATS_MS = 28 * DAY_MS;

const DELETE_ENDED_SEATS_SQL = `DELETE FROM license_seats
  WHERE rowid IN (
    SELECT rowid FROM license_seats
     WHERE NOT EXISTS (SELECT 1 FROM licenses l
        WHERE l.user_id = license_seats.owner_user_id
          AND (l.status IN ${OPEN_STATUSES_SQL} OR COALESCE(l.ended_at, l.updated_at) > ?))
     LIMIT 1000
  )`;

const UNASSIGNED_LICENSES_SQL = `SELECT l.stripe_subscription_id, l.user_id, l.users FROM licenses l
   WHERE l.seats_assigned_at IS NULL AND l.status IN ${OPEN_STATUSES_SQL}
   ORDER BY l.stripe_subscription_id LIMIT ?`;

const SERVER_PEOPLE_SQL = `SELECT m.user_id FROM remote_hosts h JOIN remote_memberships m ON m.host_id = h.host_id
   WHERE h.owner_user_id = ?1 AND m.status = 'active' AND m.user_id <> ?1
   GROUP BY m.user_id ORDER BY MIN(m.created_at), m.user_id LIMIT ?2`;

const SEAT_UNSEATED_BUYER_SQL = `INSERT INTO license_seats(owner_user_id, seat, email, created_at)
  SELECT u.id, 1, u.email, ?2 FROM users u
   WHERE u.id = ?1 AND u.deleted_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM license_seats WHERE owner_user_id = ?1)`;

const SEAT_PEOPLE_SQL = `INSERT INTO license_seats(owner_user_id, seat, email, created_at)
  SELECT ?1, person.seat, person.email, ?4 FROM (
    SELECT u.email,
           (SELECT COALESCE(MAX(seat), 0) FROM license_seats WHERE owner_user_id = ?1)
             + ROW_NUMBER() OVER (ORDER BY listed.key) AS seat
      FROM json_each(?2) listed JOIN users u ON u.id = listed.value
     WHERE u.deleted_at IS NULL
       AND u.email NOT IN (SELECT email FROM license_seats WHERE owner_user_id = ?1)
  ) person WHERE person.seat <= ?3
  ON CONFLICT DO NOTHING`;

interface UnassignedLicenseRow {
  stripe_subscription_id: string;
  user_id: string;
  users: number;
}

export const sweepLicenseSeats = Effect.fn("LicenseSeats.sweep")(function* (options: {
  database: D1Database;
  hosts: D1Database;
  now: number;
}): Effect.fn.Return<{ licenses: number; deleted: number }, BillingError | BillingOperationError> {
  const { database, hosts, now } = options;
  const waiting = yield* billingCall(() =>
    database.prepare(UNASSIGNED_LICENSES_SQL).bind(SWEEP_LICENSES).all<UnassignedLicenseRow>(),
  );
  for (const license of waiting.results) {
    const people = yield* billingCall(() =>
      hosts.prepare(SERVER_PEOPLE_SQL).bind(license.user_id, license.users).all<{ user_id: string }>(),
    );
    yield* billingCall(() =>
      database.batch([
        database.prepare(SEAT_UNSEATED_BUYER_SQL).bind(license.user_id, now),
        database
          .prepare(SEAT_PEOPLE_SQL)
          .bind(license.user_id, JSON.stringify(people.results.map((row) => row.user_id)), license.users, now),
        database
          .prepare(
            "UPDATE licenses SET seats_assigned_at = ? WHERE stripe_subscription_id = ? AND seats_assigned_at IS NULL",
          )
          .bind(now, license.stripe_subscription_id),
      ]),
    );
  }
  const ended = yield* billingCall(() =>
    database
      .prepare(DELETE_ENDED_SEATS_SQL)
      .bind(now - ENDED_LICENSE_SEATS_MS)
      .run(),
  );
  return { licenses: waiting.results.length, deleted: ended.meta.changes };
});
