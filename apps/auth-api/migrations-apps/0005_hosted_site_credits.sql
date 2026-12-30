ALTER TABLE hosted_sites ADD COLUMN live_credit_cap INTEGER NOT NULL DEFAULT 0;

CREATE TABLE account_site_limits (
  user_id TEXT PRIMARY KEY,
  extra_slots INTEGER NOT NULL DEFAULT 0,
  custom_limit INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TRIGGER apps_d1_account_site_limits_fence_insert BEFORE INSERT ON account_site_limits
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_account_site_limits_fence_update BEFORE UPDATE ON account_site_limits
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_account_site_limits_fence_delete BEFORE DELETE ON account_site_limits
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_account_site_limits_changed_insert AFTER INSERT ON account_site_limits
WHEN (SELECT reverse = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'account_site_limits' AND row_key = json_array(NEW.user_id)
    AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'account_site_limits', json_array(NEW.user_id)
    WHERE NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'account_site_limits' AND row_key = json_array(NEW.user_id));
END;

CREATE TRIGGER apps_d1_account_site_limits_changed_update AFTER UPDATE ON account_site_limits
WHEN (SELECT reverse = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'account_site_limits' AND row_key = json_array(NEW.user_id)
    AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'account_site_limits', json_array(NEW.user_id)
    WHERE NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'account_site_limits' AND row_key = json_array(NEW.user_id));
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'account_site_limits' AND row_key = json_array(OLD.user_id)
    AND (OLD.user_id IS NOT NEW.user_id) AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'account_site_limits', json_array(OLD.user_id)
    WHERE (OLD.user_id IS NOT NEW.user_id) AND NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'account_site_limits' AND row_key = json_array(OLD.user_id));
END;

CREATE TRIGGER apps_d1_account_site_limits_changed_delete AFTER DELETE ON account_site_limits
WHEN (SELECT reverse = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'account_site_limits' AND row_key = json_array(OLD.user_id)
    AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'account_site_limits', json_array(OLD.user_id)
    WHERE NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'account_site_limits' AND row_key = json_array(OLD.user_id));
END;
