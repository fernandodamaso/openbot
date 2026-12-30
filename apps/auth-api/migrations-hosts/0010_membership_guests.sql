ALTER TABLE remote_memberships ADD COLUMN guest INTEGER NOT NULL DEFAULT 0 CHECK (guest IN (0, 1));
CREATE INDEX remote_memberships_active_guests ON remote_memberships(membership_id) WHERE guest = 1 AND status = 'active';
