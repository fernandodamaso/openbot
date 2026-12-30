import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migratedDatabase, migration } from "./sqlite-d1";

const sql = migration("0119_license_seats.sql");
const NOTICE = 30 * 24 * 60 * 60 * 1_000;
const FAR = Date.UTC(2099, 0, 1);
let database: ReturnType<typeof migratedDatabase>;

beforeEach(() => {
  database = migratedDatabase("0118_billing_payment_reminders.sql");
  database.exec(`
    INSERT INTO users(id, identity_key, email, created_at, updated_at) VALUES
      ('buyer', 'email:buyer@example.test', 'buyer@example.test', 1, 1),
      ('yearly', 'email:yearly@example.test', 'yearly@example.test', 1, 1),
      ('ended', 'email:ended@example.test', 'ended@example.test', 1, 1),
      ('free', 'email:free@example.test', 'free@example.test', 1, 1);
    INSERT INTO licenses(
      stripe_subscription_id, user_id, stripe_customer_id, users, currency, status, current_period_end, updated_at, tier
    ) VALUES
      ('sub_month', 'buyer', 'cus_1', 3, 'usd', 'active', 5, 1, 'team'),
      ('sub_old', 'buyer', 'cus_1', 2, 'usd', 'canceled', 4, 1, 'team'),
      ('sub_year', 'yearly', 'cus_2', 1, 'usd', 'past_due', ${FAR}, 1, 'starter'),
      ('sub_ended', 'ended', 'cus_3', 2, 'usd', 'canceled', 4, 1, 'team');
  `);
});

afterEach(() => database.close());

const LICENSE_COLUMNS =
  "stripe_subscription_id, user_id, stripe_customer_id, users, currency, status, current_period_end, cancel_at_period_end, updated_at, tier, billing_interval, bundle";

function kept() {
  return {
    licenses: database.prepare(`SELECT ${LICENSE_COLUMNS} FROM licenses ORDER BY stripe_subscription_id`).all(),
    users: database.prepare("SELECT * FROM users ORDER BY id").all(),
  };
}

function seats() {
  return database.prepare("SELECT owner_user_id, seat, email FROM license_seats ORDER BY owner_user_id, seat").all();
}

describe("license seats migration", () => {
  it("keeps each license and gives each buyer with an open license the first seat", () => {
    const before = kept();
    const startedAt = Date.now();
    database.exec(sql);
    expect(kept()).toEqual(before);
    expect(seats()).toEqual([
      { owner_user_id: "buyer", seat: 1, email: "buyer@example.test" },
      { owner_user_id: "yearly", seat: 1, email: "yearly@example.test" },
    ]);
    const licenses = database
      .prepare(
        "SELECT stripe_subscription_id AS id, seats_assigned_at, legacy_benefits_until FROM licenses ORDER BY id",
      )
      .all();
    expect(licenses.map((row) => [row.id, row.seats_assigned_at === null])).toEqual([
      ["sub_ended", false],
      ["sub_month", true],
      ["sub_old", false],
      ["sub_year", true],
    ]);
    const until = new Map(licenses.map((row) => [row.id, row.legacy_benefits_until]));
    expect(until.get("sub_month")).toBeGreaterThanOrEqual(startedAt + NOTICE - 1_000);
    expect(until.get("sub_year")).toBe(FAR);
    expect(until.get("sub_ended")).toBeNull();
    expect(database.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(database.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  });

  it("starts each seat as a member and refuses an unknown role", () => {
    database.exec(sql);
    expect(database.prepare("SELECT DISTINCT role FROM license_seats").all()).toEqual([{ role: "member" }]);
    expect(database.prepare("SELECT * FROM organizations").all()).toEqual([]);
    expect(() => database.exec("UPDATE license_seats SET role = 'owner'")).toThrow(/CHECK/u);
    expect(() =>
      database.exec(
        "INSERT INTO license_seats(owner_user_id, seat, email, created_at) VALUES ('buyer', 2, 'buyer@example.test', 2)",
      ),
    ).toThrow(/UNIQUE/u);
  });

  it("defaults remote_memberships.guest to 0, enforces 0 or 1, and skips closed accounts on backfill", () => {
    database.exec(`
      INSERT INTO users(id, identity_key, email, created_at, updated_at, deleted_at)
      VALUES ('closed', 'email:closed@example.test', 'closed@example.test', 1, 1, 2);
      INSERT INTO licenses(
        stripe_subscription_id, user_id, stripe_customer_id, users, currency, status, current_period_end, updated_at, tier
      ) VALUES ('sub_closed', 'closed', 'cus_closed', 2, 'usd', 'active', ${FAR}, 1, 'team');
      INSERT INTO remote_hosts(host_id, owner_user_id, name, device_public_key, machine_token_hash, created_at, updated_at)
      VALUES ('host_1', 'buyer', 'Server', 'pk_1', 'hash_1', 1, 1);
      INSERT INTO remote_memberships(membership_id, host_id, user_id, role, status, created_at, updated_at)
      VALUES ('mem_1', 'host_1', 'buyer', 'owner', 'active', 1, 1);
    `);
    database.exec(sql);
    expect(database.prepare("SELECT guest FROM remote_memberships WHERE membership_id = 'mem_1'").get()).toEqual({
      guest: 0,
    });
    expect(() => database.exec("UPDATE remote_memberships SET guest = 2 WHERE membership_id = 'mem_1'")).toThrow(
      /CHECK/u,
    );
    expect(database.prepare("SELECT 1 FROM license_seats WHERE owner_user_id = 'closed'").get()).toBeUndefined();
  });

  it("lets the old Worker add and change a license and leaves it for the seat sweep", () => {
    database.exec(sql);
    const write = database.prepare(
      `INSERT INTO licenses(
         stripe_subscription_id, user_id, stripe_customer_id, users, currency, status, current_period_end,
         cancel_at_period_end, updated_at, tier, billing_interval, bundle
       ) VALUES ('sub_new', 'free', 'cus_4', ?, 'usd', 'active', 9, 0, ?, 'team', 'month', 0)
       ON CONFLICT(stripe_subscription_id) DO UPDATE SET users = excluded.users, updated_at = excluded.updated_at
       WHERE excluded.updated_at >= licenses.updated_at`,
    );
    expect(write.run(2, 1).changes).toBe(1);
    expect(write.run(4, 2).changes).toBe(1);
    expect(
      database
        .prepare(
          "SELECT users, seats_assigned_at, legacy_benefits_until, ended_at FROM licenses WHERE stripe_subscription_id = ?",
        )
        .get("sub_new"),
    ).toEqual({ users: 4, seats_assigned_at: null, legacy_benefits_until: null, ended_at: null });
  });

  it("removes the seats and the organization of a closed account and no others", () => {
    database.exec(sql);
    database.exec(`
      INSERT INTO license_seats(owner_user_id, seat, email, created_at) VALUES
        ('buyer', 2, 'yearly@example.test', 1), ('buyer', 3, 'waiting@example.test', 1);
      INSERT INTO organizations(owner_user_id, name, updated_at) VALUES
        ('buyer', 'Acme', 1), ('yearly', 'Other', 1);
      UPDATE users SET deleted_at = 5, email = 'deleted-yearly@deleted.openbot.invalid' WHERE id = 'yearly';
    `);
    expect(seats()).toEqual([
      { owner_user_id: "buyer", seat: 1, email: "buyer@example.test" },
      { owner_user_id: "buyer", seat: 3, email: "waiting@example.test" },
    ]);
    expect(database.prepare("SELECT owner_user_id FROM organizations").all()).toEqual([{ owner_user_id: "buyer" }]);
  });

  it("can roll back and retry a failed migration without losing the licenses", () => {
    const before = kept();
    database.exec("BEGIN");
    database.exec("CREATE INDEX licenses_seats_unassigned ON licenses(users)");
    expect(() => database.exec(sql)).toThrow(/already exists/u);
    database.exec("ROLLBACK");
    expect(kept()).toEqual(before);
    database.exec(sql);
    expect(kept()).toEqual(before);
  });
});
