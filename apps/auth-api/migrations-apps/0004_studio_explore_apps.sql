CREATE TABLE studio_explore_apps (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  site_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'games',
  cover_key TEXT,
  cover_aspect_ratio REAL NOT NULL DEFAULT 1.333,
  allows_remix INTEGER NOT NULL DEFAULT 1 CHECK(allows_remix IN (0, 1)),
  remixes INTEGER NOT NULL DEFAULT 0,
  featured INTEGER NOT NULL DEFAULT 0 CHECK(featured IN (0, 1)),
  spotlight_rank INTEGER,
  unpublished_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX studio_explore_apps_owner ON studio_explore_apps(owner_user_id, updated_at DESC);

CREATE INDEX studio_explore_apps_catalog_trending
ON studio_explore_apps(
  featured DESC,
  (CASE WHEN spotlight_rank IS NOT NULL THEN 0 ELSE 1 END) ASC,
  COALESCE(spotlight_rank, 999) ASC,
  remixes DESC,
  updated_at DESC,
  id DESC
)
WHERE unpublished_at IS NULL;

CREATE INDEX studio_explore_apps_catalog_remixes
ON studio_explore_apps(remixes DESC, updated_at DESC, id DESC)
WHERE unpublished_at IS NULL;

CREATE INDEX studio_explore_apps_catalog_newest
ON studio_explore_apps(created_at DESC, id DESC)
WHERE unpublished_at IS NULL;

CREATE INDEX studio_explore_apps_catalog_category
ON studio_explore_apps(
  category,
  featured DESC,
  (CASE WHEN spotlight_rank IS NOT NULL THEN 0 ELSE 1 END) ASC,
  COALESCE(spotlight_rank, 999) ASC,
  remixes DESC,
  updated_at DESC,
  id DESC
)
WHERE unpublished_at IS NULL;

CREATE TABLE studio_explore_remix_receipts (
  receipt_id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX studio_explore_remix_receipts_app ON studio_explore_remix_receipts(app_id, user_id);

CREATE INDEX studio_explore_remix_receipts_user ON studio_explore_remix_receipts(user_id);

CREATE TRIGGER apps_d1_studio_explore_apps_fence_insert BEFORE INSERT ON studio_explore_apps
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_studio_explore_apps_fence_update BEFORE UPDATE ON studio_explore_apps
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_studio_explore_apps_fence_delete BEFORE DELETE ON studio_explore_apps
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_fence_insert BEFORE INSERT ON studio_explore_remix_receipts
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_fence_update BEFORE UPDATE ON studio_explore_remix_receipts
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_fence_delete BEFORE DELETE ON studio_explore_remix_receipts
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_studio_explore_apps_changed_insert AFTER INSERT ON studio_explore_apps
WHEN (SELECT reverse = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_apps' AND row_key = json_array(NEW.id)
    AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'studio_explore_apps', json_array(NEW.id)
    WHERE NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_apps' AND row_key = json_array(NEW.id));
END;

CREATE TRIGGER apps_d1_studio_explore_apps_changed_update AFTER UPDATE ON studio_explore_apps
WHEN (SELECT reverse = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_apps' AND row_key = json_array(NEW.id)
    AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'studio_explore_apps', json_array(NEW.id)
    WHERE NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_apps' AND row_key = json_array(NEW.id));
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_apps' AND row_key = json_array(OLD.id)
    AND (OLD.id IS NOT NEW.id) AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'studio_explore_apps', json_array(OLD.id)
    WHERE (OLD.id IS NOT NEW.id) AND NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_apps' AND row_key = json_array(OLD.id));
END;

CREATE TRIGGER apps_d1_studio_explore_apps_changed_delete AFTER DELETE ON studio_explore_apps
WHEN (SELECT reverse = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_apps' AND row_key = json_array(OLD.id)
    AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'studio_explore_apps', json_array(OLD.id)
    WHERE NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_apps' AND row_key = json_array(OLD.id));
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_changed_insert AFTER INSERT ON studio_explore_remix_receipts
WHEN (SELECT reverse = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_remix_receipts' AND row_key = json_array(NEW.receipt_id)
    AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'studio_explore_remix_receipts', json_array(NEW.receipt_id)
    WHERE NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_remix_receipts' AND row_key = json_array(NEW.receipt_id));
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_changed_update AFTER UPDATE ON studio_explore_remix_receipts
WHEN (SELECT reverse = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_remix_receipts' AND row_key = json_array(NEW.receipt_id)
    AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'studio_explore_remix_receipts', json_array(NEW.receipt_id)
    WHERE NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_remix_receipts' AND row_key = json_array(NEW.receipt_id));
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_remix_receipts' AND row_key = json_array(OLD.receipt_id)
    AND (OLD.receipt_id IS NOT NEW.receipt_id) AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'studio_explore_remix_receipts', json_array(OLD.receipt_id)
    WHERE (OLD.receipt_id IS NOT NEW.receipt_id) AND NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_remix_receipts' AND row_key = json_array(OLD.receipt_id));
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_changed_delete AFTER DELETE ON studio_explore_remix_receipts
WHEN (SELECT reverse = 1 AND bypass = 0 FROM apps_d1_state WHERE id = 1)
BEGIN
  DELETE FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_remix_receipts' AND row_key = json_array(OLD.receipt_id)
    AND (SELECT lease_owner IS NOT NULL FROM apps_d1_state WHERE id = 1);
  INSERT INTO apps_d1_reverse_changes (table_name, row_key) SELECT 'studio_explore_remix_receipts', json_array(OLD.receipt_id)
    WHERE NOT EXISTS (SELECT 1 FROM apps_d1_reverse_changes WHERE table_name = 'studio_explore_remix_receipts' AND row_key = json_array(OLD.receipt_id));
END;
