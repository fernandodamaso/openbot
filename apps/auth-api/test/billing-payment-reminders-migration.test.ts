import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migratedDatabase, migration } from "./sqlite-d1";

const sql = migration("0118_billing_payment_reminders.sql");
let database: ReturnType<typeof migratedDatabase>;

beforeEach(() => {
  database = migratedDatabase("0117_hosted_server_move_due.sql");
  database.exec(`
    INSERT INTO users(id, identity_key, email, created_at, updated_at)
    VALUES ('owner', 'email:owner@example.test', 'owner@example.test', 1, 1);
    INSERT INTO billing_subscriptions(
      stripe_subscription_id, user_id, stripe_customer_id, server_id, plan, interval, currency, status, updated_at
    ) VALUES ('sub', 'owner', 'customer', 'server', 'pro', 'month', 'usd', 'past_due', 1);
    INSERT INTO licenses(
      stripe_subscription_id, user_id, stripe_customer_id, users, currency, status, updated_at
    ) VALUES ('license', 'owner', 'customer', 2, 'usd', 'past_due', 1);
  `);
});

afterEach(() => database.close());

function billing() {
  return {
    subscription: database.prepare("SELECT * FROM billing_subscriptions").all(),
    license: database.prepare("SELECT * FROM licenses").all(),
    owner: database.prepare("SELECT * FROM users").all(),
  };
}

describe("billing payment reminders migration", () => {
  it("keeps the plans and lets the old Worker update them without a reminder", () => {
    const before = billing();
    database.exec(sql);
    expect(billing()).toEqual(before);
    database.exec("UPDATE billing_subscriptions SET status = 'active', updated_at = 2 WHERE status = 'past_due'");
    database.exec("UPDATE licenses SET status = 'canceled', updated_at = 2");
    expect(billing().subscription[0]?.status).toBe("active");
    expect(billing().license[0]?.status).toBe("canceled");
    expect(database.prepare("SELECT * FROM billing_payment_reminders").all()).toEqual([]);
    expect(database.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(database.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  });

  it("removes the reminders of a closed account and no others", () => {
    database.exec(sql);
    database.exec(`
      INSERT INTO users(id, identity_key, email, created_at, updated_at)
      VALUES ('other', 'email:other@example.test', 'other@example.test', 1, 1);
      INSERT INTO billing_payment_reminders(subscription_id, user_id, invoice_id, product, stage, failed_at, read_at)
      VALUES ('sub', 'owner', 'in_1', 'server', 'first', 1, 1), ('sub_other', 'other', 'in_2', 'license', 'middle', 1, 1);
      UPDATE users SET deleted_at = 5 WHERE id = 'owner';
    `);
    expect(database.prepare("SELECT subscription_id FROM billing_payment_reminders").all()).toEqual([
      { subscription_id: "sub_other" },
    ]);
  });

  it("can roll back and retry a failed migration without losing the plans", () => {
    const before = billing();
    database.exec("BEGIN");
    database.exec("CREATE INDEX billing_payment_reminders_due ON users(updated_at)");
    expect(() => database.exec(sql)).toThrow(/already exists/u);
    database.exec("ROLLBACK");
    expect(billing()).toEqual(before);
    database.exec(sql);
    expect(billing()).toEqual(before);
  });
});
