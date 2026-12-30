import { describe, expect, it } from "vitest";
import { APPS_D1_TABLES } from "../src/server/apps-d1-tables";
import { migratedAppsDatabase, migratedDatabase } from "./sqlite-d1";
import { columns, indexes, tracked } from "./sqlite-d1-schema";

describe("studio explore D1 migrations", () => {
  it("applies cleanly on main and apps D1 with matching schema, indexes, and capture/reverse/fence triggers", () => {
    const main = tracked(migratedDatabase());
    const apps = tracked(migratedAppsDatabase());

    for (const tableName of ["studio_explore_apps", "studio_explore_remix_receipts"]) {
      const splitEntry = APPS_D1_TABLES.find((entry) => entry.name === tableName);
      expect(splitEntry).toBeDefined();
      const mainCols = columns(main, tableName);
      expect(columns(apps, tableName), tableName).toEqual(mainCols);
      expect(
        mainCols.map((col) => col.name),
        tableName,
      ).toEqual(splitEntry?.columns);
      expect(indexes(apps, tableName), tableName).toEqual(indexes(main, tableName));
    }

    expect(main.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(main.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    expect(apps.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });

    main.exec("UPDATE apps_d1_capture SET enabled = 1 WHERE id = 1");
    main.exec(`
      INSERT INTO studio_explore_apps(id, owner_user_id, site_id, title, description, created_at, updated_at)
      VALUES ('app-1', 'owner-1', 'site-1', 'Fox', 'Jump', 10, 10);
      INSERT INTO studio_explore_remix_receipts(receipt_id, app_id, user_id, created_at)
      VALUES ('rec-1', 'app-1', 'owner-2', 11);
    `);
    const captured = main
      .prepare("SELECT table_name, row_key FROM apps_d1_changes ORDER BY change_id")
      .all()
      .map((row) => `${String(row.table_name)} ${String(row.row_key)}`);
    expect(captured).toEqual([
      'studio_explore_apps ["app-1"]',
      'apps_user_profiles ["owner-1"]',
      'studio_explore_remix_receipts ["rec-1"]',
    ]);

    main.exec("UPDATE apps_d1_capture SET closed = 1, bypass = 0 WHERE id = 1");
    expect(() => main.exec("UPDATE studio_explore_apps SET title = 'Blocked' WHERE id = 'app-1'")).toThrow(
      /apps_d1_moved/,
    );

    apps.exec("UPDATE apps_d1_state SET reverse = 1, bypass = 0 WHERE id = 1");
    apps.exec(`
      INSERT INTO studio_explore_apps(id, owner_user_id, site_id, title, description, created_at, updated_at)
      VALUES ('app-1', 'owner-1', 'site-1', 'Fox', 'Jump', 10, 10);
      INSERT INTO studio_explore_remix_receipts(receipt_id, app_id, user_id, created_at)
      VALUES ('rec-1', 'app-1', 'owner-2', 11);
    `);
    const reversed = apps
      .prepare("SELECT table_name, row_key FROM apps_d1_reverse_changes ORDER BY change_id")
      .all()
      .map((row) => `${String(row.table_name)} ${String(row.row_key)}`);
    expect(reversed).toEqual(['studio_explore_apps ["app-1"]', 'studio_explore_remix_receipts ["rec-1"]']);

    apps.exec("UPDATE apps_d1_state SET closed = 1, bypass = 0 WHERE id = 1");
    expect(() => apps.exec("UPDATE studio_explore_apps SET title = 'Blocked' WHERE id = 'app-1'")).toThrow(
      /apps_d1_moved/,
    );
  });
});
