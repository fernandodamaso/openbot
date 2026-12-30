import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SHARED_GAME_DESCRIPTION } from "@openbot/contracts/artifact-links";
import { WEB_GAME_FILE } from "@openbot/contracts/game-studio";
import { hostedSiteDeploymentPrefix, hostedSiteRouteKey } from "@openbot/contracts/hosted-sites";
import { Schema } from "effect";
import { STUDIO_REMIX_FILE } from "../src/main/studio-remix";
import { APPS_D1_DATABASE, APPS_D1_TRUTH_SQL, readAppsD1Truth } from "./apps-d1-truth";
import { sqlStatements, withLocalWorkerStorage } from "./local-worker-storage";
import {
  authApiRoot,
  catalogOwnerProfileSql,
  catalogOwnerSql,
  productionCatalogOwner,
  runWrangler,
  sql,
  wrangler,
} from "./production-catalog";
import { loadStudioTemplates, STUDIO_TEMPLATES_COMMIT, type StudioTemplate } from "./studio-templates";

const productionDatabase = "openbot-auth";
const productionSkillsBucket = "openbot-skills";
const productionSitesBucket = "openbot-sites";
const localSkillsBucket = "openbot-skills-test";
const localSitesBucket = "openbot-sites-test";

interface SeedEntry extends Omit<StudioTemplate, "html" | "cover" | "slug"> {
  id: string;
  siteId: string;
  deploymentId: string;
  hostname: string;
}

interface BuiltSeedAsset {
  entry: SeedEntry;
  htmlBytes: Buffer;
  remixBytes: Buffer;
  coverBytes: Buffer;
  coverKey: string;
  routeManifestJson: string;
  siteManifestJson: string;
  totalBytes: number;
  requestHash: string;
}

function hostedSiteAssetKey(siteId: string, deploymentId: string, path: string): string {
  return `${hostedSiteDeploymentPrefix(siteId, deploymentId)}${path}`;
}

function sha256Hex(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

const decodeBlockedSites = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ results: Schema.Array(Schema.Struct({ id: Schema.String })) }))),
);

function buildSeedAssets(templates: readonly StudioTemplate[]): BuiltSeedAsset[] {
  const accountKey = sha256Hex(productionCatalogOwner.id).slice(0, 16);
  const assets: BuiltSeedAsset[] = [];

  for (const { slug, html: htmlBytes, cover: coverBytes, ...template } of templates) {
    const remixJson = JSON.stringify({
      version: 1,
      name: template.title,
      files: [{ path: WEB_GAME_FILE, data: htmlBytes.toString("base64") }],
    });
    const remixBytes = Buffer.from(remixJson, "utf8");
    const entry: SeedEntry = {
      ...template,
      id: `openbot-explore-${slug}`,
      siteId: `openbot-explore-site-${slug}`,
      deploymentId: `openbot-explore-dep-${slug}-${sha256Hex(remixBytes).slice(0, 12)}`,
      hostname: `${slug}.openbot.site`,
    };
    const htmlKey = hostedSiteAssetKey(entry.siteId, entry.deploymentId, WEB_GAME_FILE);
    const remixKey = hostedSiteAssetKey(entry.siteId, entry.deploymentId, STUDIO_REMIX_FILE);
    const coverKey = `studio-explore/${entry.id}/seed-${sha256Hex(coverBytes).slice(0, 12)}.cover`;

    const siteManifest = [
      { path: WEB_GAME_FILE, size: htmlBytes.byteLength, mimeType: "text/html; charset=utf-8" },
      { path: STUDIO_REMIX_FILE, size: remixBytes.byteLength, mimeType: "application/json; charset=utf-8" },
    ];
    const routeManifest = {
      version: 1,
      accountKey,
      status: "active",
      siteId: entry.siteId,
      deploymentId: entry.deploymentId,
      expiresAt: null,
      spaFallback: false,
      files: {
        [WEB_GAME_FILE]: { key: htmlKey, size: htmlBytes.byteLength, mimeType: "text/html; charset=utf-8" },
        [STUDIO_REMIX_FILE]: {
          key: remixKey,
          size: remixBytes.byteLength,
          mimeType: "application/json; charset=utf-8",
        },
      },
    };
    const siteManifestJson = JSON.stringify(siteManifest);
    assets.push({
      entry,
      htmlBytes,
      remixBytes,
      coverBytes,
      coverKey,
      routeManifestJson: JSON.stringify(routeManifest),
      siteManifestJson,
      totalBytes: htmlBytes.byteLength + remixBytes.byteLength,
      requestHash: sha256Hex(`${entry.siteId}:${entry.deploymentId}:${siteManifestJson}`),
    });
  }

  return assets;
}

function exploreStatements(assets: readonly BuiltSeedAsset[], now: number): string[] {
  const statements: string[] = [];
  const activeIds = assets.map((asset) => sql(asset.entry.id)).join(", ");
  if (activeIds) {
    statements.push(
      `UPDATE studio_explore_apps SET unpublished_at = ${now}, updated_at = ${now} WHERE owner_user_id = ${sql(productionCatalogOwner.id)} AND id LIKE 'openbot-explore-%' AND id NOT IN (${activeIds}) AND unpublished_at IS NULL;`,
    );
  }

  for (const asset of assets) {
    const { entry } = asset;
    const createdAt = now - entry.daysAgo * 86_400_000;
    const updatedAt = createdAt + 3_600_000;

    statements.push(
      `INSERT INTO hosted_sites(id, user_id, server_id, hostname, title, description, framework, spa_fallback, status, current_deployment_id, created_at, updated_at, expires_at, deleted_at, blocked_at, route_synced_at) VALUES (${sql(entry.siteId)}, ${sql(productionCatalogOwner.id)}, NULL, ${sql(entry.hostname)}, ${sql(entry.title)}, ${sql(SHARED_GAME_DESCRIPTION)}, 'vanilla', 0, 'active', ${sql(entry.deploymentId)}, ${createdAt}, ${updatedAt}, NULL, NULL, NULL, ${now}) ON CONFLICT(id) DO UPDATE SET hostname = excluded.hostname, title = excluded.title, description = excluded.description, status = CASE WHEN hosted_sites.status = 'blocked' THEN 'blocked' ELSE 'active' END, current_deployment_id = excluded.current_deployment_id, expires_at = excluded.expires_at, deleted_at = NULL, blocked_at = CASE WHEN hosted_sites.status = 'blocked' THEN hosted_sites.blocked_at END, route_synced_at = excluded.route_synced_at, updated_at = excluded.updated_at;`,
      `INSERT INTO site_deployments(id, site_id, user_id, status, base_deployment_id, file_count, total_bytes, manifest_json, site_title, site_description, site_framework, site_spa_fallback, idempotency_key, request_hash, created_at, upload_expires_at, activated_at) VALUES (${sql(entry.deploymentId)}, ${sql(entry.siteId)}, ${sql(productionCatalogOwner.id)}, 'active', NULL, 2, ${asset.totalBytes}, ${sql(asset.siteManifestJson)}, ${sql(entry.title)}, ${sql(SHARED_GAME_DESCRIPTION)}, 'vanilla', 0, ${sql(`seed:${entry.deploymentId}`)}, ${sql(asset.requestHash)}, ${createdAt}, ${createdAt + 3_600_000}, ${updatedAt}) ON CONFLICT(id) DO UPDATE SET status = 'active', file_count = excluded.file_count, total_bytes = excluded.total_bytes, manifest_json = excluded.manifest_json, site_title = excluded.site_title, activated_at = excluded.activated_at, objects_deleted_at = NULL;`,
      `UPDATE site_deployments SET status = 'superseded' WHERE site_id = ${sql(entry.siteId)} AND id <> ${sql(entry.deploymentId)} AND status = 'active';`,
      `INSERT INTO studio_explore_apps(id, owner_user_id, site_id, title, description, category, cover_key, cover_aspect_ratio, allows_remix, remixes, featured, spotlight_rank, unpublished_at, created_at, updated_at) VALUES (${sql(entry.id)}, ${sql(productionCatalogOwner.id)}, ${sql(entry.siteId)}, ${sql(entry.title)}, ${sql(entry.description)}, ${sql(entry.category)}, ${sql(asset.coverKey)}, ${entry.coverAspectRatio}, 1, 0, ${entry.featured ? 1 : 0}, ${entry.spotlightRank}, (SELECT ${now} FROM hosted_sites WHERE id = ${sql(entry.siteId)} AND status = 'blocked'), ${createdAt}, ${updatedAt}) ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description, category = excluded.category, cover_key = excluded.cover_key, cover_aspect_ratio = excluded.cover_aspect_ratio, allows_remix = 1, featured = excluded.featured, spotlight_rank = excluded.spotlight_rank, unpublished_at = CASE WHEN excluded.unpublished_at IS NULL THEN NULL ELSE COALESCE(studio_explore_apps.unpublished_at, excluded.unpublished_at) END, updated_at = excluded.updated_at;`,
    );
  }

  return statements;
}

function createSingleDbSql(assets: readonly BuiltSeedAsset[], now: number): string {
  return `${["PRAGMA foreign_keys = ON;", catalogOwnerSql(now), ...exploreStatements(assets, now)].join("\n")}\n`;
}

function createSplitDbSql(assets: readonly BuiltSeedAsset[], now: number): { main: string; apps: string } {
  return {
    main: `${["PRAGMA foreign_keys = ON;", catalogOwnerSql(now)].join("\n")}\n`,
    apps: `${[catalogOwnerProfileSql(), ...exploreStatements(assets, now)].join("\n")}\n`,
  };
}

async function publishLocal(assets: readonly BuiltSeedAsset[], now: number): Promise<void> {
  const location = {
    config: join(authApiRoot, "wrangler.jsonc"),
    persistTo: join(authApiRoot, ".wrangler", "state"),
    buckets: [localSkillsBucket, localSitesBucket],
  };

  await withLocalWorkerStorage(location, async (storage) => {
    const main = await storage.database(productionDatabase);
    const apps = await storage.database(APPS_D1_DATABASE);
    const truth = await apps.prepare(APPS_D1_TRUTH_SQL).first<string>("truth");
    const { results } = await (truth === "apps" ? apps : main).prepare(blockedSitesSql(assets)).all<{ id: string }>();
    const blocked = new Set(results.map((row) => row.id));
    const skillsBucket = await storage.bucket(localSkillsBucket);
    const sitesBucket = await storage.bucket(localSitesBucket);

    for (const asset of assets) {
      const { entry } = asset;
      await sitesBucket.put(hostedSiteAssetKey(entry.siteId, entry.deploymentId, WEB_GAME_FILE), asset.htmlBytes, {
        httpMetadata: { contentType: "text/html; charset=utf-8" },
      });
      await sitesBucket.put(hostedSiteAssetKey(entry.siteId, entry.deploymentId, STUDIO_REMIX_FILE), asset.remixBytes, {
        httpMetadata: { contentType: "application/json; charset=utf-8" },
      });
      if (!blocked.has(entry.siteId)) {
        await sitesBucket.put(hostedSiteRouteKey(entry.hostname), asset.routeManifestJson, {
          httpMetadata: { contentType: "application/json" },
        });
      }
      await skillsBucket.put(asset.coverKey, asset.coverBytes, {
        httpMetadata: { contentType: "image/webp" },
      });
    }

    if (truth === "apps") {
      const split = createSplitDbSql(assets, now);
      await main.batch(sqlStatements(main, split.main));
      await apps.batch(sqlStatements(apps, split.apps));
    } else {
      await main.batch(sqlStatements(main, createSingleDbSql(assets, now)));
    }
  });
}

function blockedSitesSql(assets: readonly BuiltSeedAsset[]): string {
  const ids = assets.map((asset) => sql(asset.entry.siteId)).join(", ");
  return `SELECT id FROM hosted_sites WHERE id IN (${ids}) AND status = 'blocked'`;
}

function readBlockedProductionSites(assets: readonly BuiltSeedAsset[], database: string): Set<string> {
  const result = spawnSync(
    wrangler,
    ["d1", "execute", database, "--remote", "--json", "--command", blockedSitesSql(assets)],
    { cwd: authApiRoot, encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(`The blocked sites could not be read from ${database}.`);
  return new Set(decodeBlockedSites(result.stdout).flatMap((page) => page.results.map((row) => row.id)));
}

async function publishProduction(assets: readonly BuiltSeedAsset[], now: number): Promise<void> {
  const truth = readAppsD1Truth({ wrangler, cwd: authApiRoot, location: "--remote" });
  const blocked = readBlockedProductionSites(assets, truth === "apps" ? APPS_D1_DATABASE : productionDatabase);
  const temporaryRoot = await mkdtemp(join(tmpdir(), "openbot-studio-explore-publish-"));
  try {
    for (const asset of assets) {
      const { entry } = asset;
      const htmlPath = join(temporaryRoot, `${entry.id}.html`);
      const coverPath = join(temporaryRoot, `${entry.id}.webp`);
      const remixPath = join(temporaryRoot, `${entry.id}-remix.json`);
      const routePath = join(temporaryRoot, `${entry.id}-route.json`);
      await writeFile(htmlPath, asset.htmlBytes);
      await writeFile(coverPath, asset.coverBytes);
      await writeFile(remixPath, asset.remixBytes);
      await writeFile(routePath, asset.routeManifestJson);

      await runWrangler([
        "r2",
        "object",
        "put",
        `${productionSitesBucket}/${hostedSiteAssetKey(entry.siteId, entry.deploymentId, WEB_GAME_FILE)}`,
        "--remote",
        "--file",
        htmlPath,
        "--content-type",
        "text/html; charset=utf-8",
        "--force",
      ]);
      await runWrangler([
        "r2",
        "object",
        "put",
        `${productionSitesBucket}/${hostedSiteAssetKey(entry.siteId, entry.deploymentId, STUDIO_REMIX_FILE)}`,
        "--remote",
        "--file",
        remixPath,
        "--content-type",
        "application/json; charset=utf-8",
        "--force",
      ]);
      if (!blocked.has(entry.siteId)) {
        await runWrangler([
          "r2",
          "object",
          "put",
          `${productionSitesBucket}/${hostedSiteRouteKey(entry.hostname)}`,
          "--remote",
          "--file",
          routePath,
          "--content-type",
          "application/json",
          "--force",
        ]);
      }
      await runWrangler([
        "r2",
        "object",
        "put",
        `${productionSkillsBucket}/${asset.coverKey}`,
        "--remote",
        "--file",
        coverPath,
        "--content-type",
        "image/webp",
        "--force",
      ]);
    }

    const sqlPath = join(temporaryRoot, "publish-explore.sql");
    if (truth === "apps") {
      const split = createSplitDbSql(assets, now);
      const appsSqlPath = join(temporaryRoot, "publish-explore-apps.sql");
      await writeFile(sqlPath, split.main);
      await writeFile(appsSqlPath, split.apps);
      await runWrangler(["d1", "execute", productionDatabase, "--remote", "--file", sqlPath, "--yes"]);
      await runWrangler(["d1", "execute", APPS_D1_DATABASE, "--remote", "--file", appsSqlPath, "--yes"]);
    } else {
      await writeFile(sqlPath, createSingleDbSql(assets, now));
      await runWrangler(["d1", "execute", productionDatabase, "--remote", "--file", sqlPath, "--yes"]);
    }
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const local = args.has("--local");
  const apply = args.has("--apply");
  const confirmProduction = args.has("--confirm-production");
  if (!local && apply && !confirmProduction) {
    throw new Error("Production publication requires --apply --confirm-production.");
  }

  const templatesFlag = "--templates=";
  const directory = process.argv.find((argument) => argument.startsWith(templatesFlag))?.slice(templatesFlag.length);
  if (directory !== undefined && !local) throw new Error("Use --templates only with --local.");

  const now = Date.now();
  const assets = buildSeedAssets(await loadStudioTemplates(directory));
  const source = directory ?? `studio-templates ${STUDIO_TEMPLATES_COMMIT.slice(0, 12)}`;
  if (!apply) {
    process.stdout.write(
      `Dry run: ${assets.length} App Studio Explore apps of ${source} are ready for ${local ? "local" : "production"} under owner ${productionCatalogOwner.name}.\n`,
    );
    return;
  }

  if (local) await publishLocal(assets, now);
  else await publishProduction(assets, now);

  process.stdout.write(
    `Published ${assets.length} App Studio Explore apps of ${source} to ${local ? "local" : "production"} under owner ${productionCatalogOwner.name}.\n`,
  );
}

await main();
