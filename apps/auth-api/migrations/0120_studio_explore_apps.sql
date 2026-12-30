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

CREATE TRIGGER apps_d1_studio_explore_apps_insert AFTER INSERT ON studio_explore_apps
WHEN (SELECT enabled FROM apps_d1_capture WHERE id = 1) = 1
BEGIN
  INSERT INTO apps_d1_changes (table_name, row_key) VALUES ('studio_explore_apps', json_array(NEW.id));
  INSERT INTO apps_d1_changes (table_name, row_key) VALUES ('apps_user_profiles', json_array(NEW.owner_user_id));
END;

CREATE TRIGGER apps_d1_studio_explore_apps_update AFTER UPDATE ON studio_explore_apps
WHEN (SELECT enabled FROM apps_d1_capture WHERE id = 1) = 1
BEGIN
  INSERT INTO apps_d1_changes (table_name, row_key) VALUES ('studio_explore_apps', json_array(NEW.id));
  INSERT INTO apps_d1_changes (table_name, row_key) SELECT 'studio_explore_apps', json_array(OLD.id) WHERE OLD.id IS NOT NEW.id;
  INSERT INTO apps_d1_changes (table_name, row_key) VALUES ('apps_user_profiles', json_array(NEW.owner_user_id));
END;

CREATE TRIGGER apps_d1_studio_explore_apps_delete AFTER DELETE ON studio_explore_apps
WHEN (SELECT enabled FROM apps_d1_capture WHERE id = 1) = 1
BEGIN
  INSERT INTO apps_d1_changes (table_name, row_key) VALUES ('studio_explore_apps', json_array(OLD.id));
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_insert AFTER INSERT ON studio_explore_remix_receipts
WHEN (SELECT enabled FROM apps_d1_capture WHERE id = 1) = 1
BEGIN
  INSERT INTO apps_d1_changes (table_name, row_key) VALUES ('studio_explore_remix_receipts', json_array(NEW.receipt_id));
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_update AFTER UPDATE ON studio_explore_remix_receipts
WHEN (SELECT enabled FROM apps_d1_capture WHERE id = 1) = 1
BEGIN
  INSERT INTO apps_d1_changes (table_name, row_key) VALUES ('studio_explore_remix_receipts', json_array(NEW.receipt_id));
  INSERT INTO apps_d1_changes (table_name, row_key) SELECT 'studio_explore_remix_receipts', json_array(OLD.receipt_id) WHERE OLD.receipt_id IS NOT NEW.receipt_id;
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_delete AFTER DELETE ON studio_explore_remix_receipts
WHEN (SELECT enabled FROM apps_d1_capture WHERE id = 1) = 1
BEGIN
  INSERT INTO apps_d1_changes (table_name, row_key) VALUES ('studio_explore_remix_receipts', json_array(OLD.receipt_id));
END;

CREATE TRIGGER apps_d1_studio_explore_apps_fence_insert BEFORE INSERT ON studio_explore_apps
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_capture WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_studio_explore_apps_fence_update BEFORE UPDATE ON studio_explore_apps
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_capture WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_studio_explore_apps_fence_delete BEFORE DELETE ON studio_explore_apps
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_capture WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_fence_insert BEFORE INSERT ON studio_explore_remix_receipts
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_capture WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_fence_update BEFORE UPDATE ON studio_explore_remix_receipts
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_capture WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;

CREATE TRIGGER apps_d1_studio_explore_remix_receipts_fence_delete BEFORE DELETE ON studio_explore_remix_receipts
WHEN (SELECT closed = 1 AND bypass = 0 FROM apps_d1_capture WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'apps_d1_moved');
END;
