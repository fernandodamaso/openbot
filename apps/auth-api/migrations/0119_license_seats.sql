CREATE TABLE license_seats (
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seat INTEGER NOT NULL CHECK (seat >= 1),
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner_user_id, seat),
  UNIQUE (owner_user_id, email)
);

CREATE INDEX license_seats_email ON license_seats(email);

CREATE TABLE organizations (
  owner_user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

ALTER TABLE remote_memberships ADD COLUMN guest INTEGER NOT NULL DEFAULT 0 CHECK (guest IN (0, 1));
CREATE INDEX remote_memberships_active_guests ON remote_memberships(membership_id) WHERE guest = 1 AND status = 'active';

ALTER TABLE licenses ADD COLUMN seats_assigned_at INTEGER;
ALTER TABLE licenses ADD COLUMN legacy_benefits_until INTEGER;
ALTER TABLE licenses ADD COLUMN ended_at INTEGER;

UPDATE licenses
   SET legacy_benefits_until = MAX(COALESCE(current_period_end, 0), (unixepoch() + 2592000) * 1000)
 WHERE status IN ('active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete');

UPDATE licenses
   SET seats_assigned_at = unixepoch() * 1000
 WHERE status NOT IN ('active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete');

INSERT INTO license_seats(owner_user_id, seat, email, created_at)
SELECT u.id, 1, u.email, unixepoch() * 1000
  FROM users u
 WHERE u.deleted_at IS NULL
   AND EXISTS (SELECT 1 FROM licenses l WHERE l.user_id = u.id AND l.seats_assigned_at IS NULL);

CREATE INDEX licenses_seats_unassigned ON licenses(stripe_subscription_id) WHERE seats_assigned_at IS NULL;

CREATE TRIGGER clear_closed_account_license_seats
AFTER UPDATE OF deleted_at ON users
WHEN NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL
BEGIN
  DELETE FROM license_seats WHERE owner_user_id = NEW.id;
  DELETE FROM license_seats WHERE email = OLD.email;
  DELETE FROM organizations WHERE owner_user_id = NEW.id;
END;
