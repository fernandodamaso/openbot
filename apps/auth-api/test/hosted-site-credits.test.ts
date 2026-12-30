import { describe, expect, it } from "vitest";
import { APPS_D1_TABLES } from "../src/server/apps-d1-tables";
import { migratedAppsDatabase, migratedDatabase, migration } from "./sqlite-d1";
import { columns, tracked } from "./sqlite-d1-schema";

describe("hosted site credits and no-expiry hosting", () => {
  it("applies 0121 and 0005 migrations cleanly with matching schema and Apps D1 triggers", () => {
    const main = tracked(migratedDatabase());
    const apps = tracked(migratedAppsDatabase());

    for (const tableName of ["hosted_sites", "account_site_limits"]) {
      const splitEntry = APPS_D1_TABLES.find((entry) => entry.name === tableName);
      expect(splitEntry).toBeDefined();
      const mainCols = columns(main, tableName);
      expect(columns(apps, tableName), tableName).toEqual(mainCols);
      expect(
        mainCols.map((col) => col.name),
        tableName,
      ).toEqual(splitEntry?.columns);
    }

    main.exec("UPDATE apps_d1_capture SET enabled = 1 WHERE id = 1");
    main.exec(`
      INSERT INTO account_site_limits(user_id, extra_slots, custom_limit, updated_at)
      VALUES ('owner-1', 2, NULL, 100);
    `);
    const captured = main
      .prepare("SELECT table_name, row_key FROM apps_d1_changes ORDER BY change_id")
      .all()
      .map((row) => `${String(row.table_name)} ${String(row.row_key)}`);
    expect(captured).toContain('account_site_limits ["owner-1"]');
  });

  it("keeps every site and deployment, and starts each site with no monthly limit", () => {
    const database = tracked(migratedDatabase("0120_studio_explore_apps.sql"));
    database.exec(`
      INSERT INTO users(id, identity_key, email, name, avatar_url, created_at, updated_at)
      VALUES ('user-1', 'email:one@example.test', 'one@example.test', 'One', NULL, 1, 1);
      INSERT INTO hosted_sites(
        id, user_id, hostname, title, description, framework, spa_fallback, status, created_at, updated_at, expires_at
      ) VALUES
        ('site-active', 'user-1', 'site-active.openbot.site', 'Planner', 'A planner.', 'vanilla', 0, 'active', 1, 1, 100),
        ('site-expired', 'user-1', 'site-expired.openbot.site', 'Old', 'An old site.', 'vanilla', 0, 'expired', 1, 1, 2),
        ('site-deleted', 'user-1', 'site-deleted.openbot.site', 'Gone', 'A gone site.', 'vanilla', 0, 'deleted', 1, 1, 3);
      INSERT INTO site_deployments(
        id, site_id, user_id, status, file_count, total_bytes, manifest_json, site_title, site_description,
        site_framework, site_spa_fallback, idempotency_key, request_hash, created_at, upload_expires_at, activated_at
      ) VALUES (
        'deployment-1', 'site-active', 'user-1', 'active', 1, 10, '[]', 'Planner', 'A planner.', 'vanilla', 0,
        'publish-1', 'hash-1', 1, 2, 2
      );
      UPDATE hosted_sites SET current_deployment_id = 'deployment-1' WHERE id = 'site-active';
    `);
    const rows = (table: string) => database.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
    const sites = rows("hosted_sites");
    const deployments = rows("site_deployments");

    database.exec("BEGIN");
    database.exec(migration("0121_hosted_site_credits.sql"));
    database.exec("COMMIT");

    expect(sites).toHaveLength(3);
    expect(rows("hosted_sites")).toEqual(sites.map((site) => ({ ...site, live_credit_cap: 0 })));
    expect(rows("site_deployments")).toEqual(deployments);
    expect(database.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(database.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  });
});
