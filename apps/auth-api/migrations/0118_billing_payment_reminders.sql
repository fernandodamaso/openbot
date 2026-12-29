CREATE TABLE billing_payment_reminders (
  subscription_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL,
  product TEXT NOT NULL CHECK (product IN ('server', 'license', 'custom_server')),
  stage TEXT NOT NULL CHECK (stage IN ('first', 'middle', 'last', 'done')),
  failed_at INTEGER NOT NULL,
  read_at INTEGER NOT NULL,
  next_attempt_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  open INTEGER NOT NULL DEFAULT 1 CHECK (open IN (0, 1))
);

CREATE INDEX billing_payment_reminders_due ON billing_payment_reminders(next_attempt_at)
  WHERE next_attempt_at IS NOT NULL;

CREATE INDEX billing_payment_reminders_user ON billing_payment_reminders(user_id);

CREATE TRIGGER clear_closed_account_billing_payment_reminders
AFTER UPDATE OF deleted_at ON users
WHEN NEW.deleted_at IS NOT NULL
BEGIN
  DELETE FROM billing_payment_reminders WHERE user_id = NEW.id;
END;
