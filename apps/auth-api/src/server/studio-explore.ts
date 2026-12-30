import { hasImageSignature } from "@openbot/contracts/avatar-images";
import { isIdentifier } from "@openbot/contracts/ipc-bounded-values";
import { isDynamicRecord, isNumber, isOneOf, isString } from "@openbot/contracts/runtime-values";
import {
  clampExploreAspectRatio,
  isStudioExploreCategory,
  STUDIO_EXPLORE_COVER_MAX_BYTES,
  STUDIO_EXPLORE_COVER_MIME_TYPES,
  STUDIO_EXPLORE_CURSOR_LIMIT,
  STUDIO_EXPLORE_DEFAULT_LIMIT,
  STUDIO_EXPLORE_DESCRIPTION_LIMIT,
  STUDIO_EXPLORE_QUERY_LIMIT,
  STUDIO_EXPLORE_TITLE_LIMIT,
  type StudioExploreApp,
  type StudioExploreCategory,
  type StudioExploreListInput,
  type StudioExploreListResult,
  type StudioExploreRecordRemixResult,
  type StudioExploreSort,
} from "@openbot/contracts/studio-explore";
import { Effect, Result, Schema } from "effect";
import { decodeBase64Url, encodeBase64Url } from "./crypto";
import { siteUrl } from "./hosted-site-records";
import { cachedCatalogAnswer, listCacheKey, marketplaceCache, purgeCatalog } from "./marketplace-cache";
import { marketplaceCreatorName, marketplaceLikePatterns } from "./marketplace-pagination";
import { MarketplaceStorage } from "./marketplace-storage";
import type { WorkerBindings } from "./types";

export class StudioExploreError extends Schema.TaggedError<StudioExploreError>()("StudioExploreError", {
  status: Schema.Number,
  code: Schema.String,
  message: Schema.String,
}) {
  constructor(status: number, code: string, message: string) {
    super({ status, code, message });
  }
}

class StudioExploreStorageError extends Schema.TaggedError<StudioExploreStorageError>()("StudioExploreStorageError", {
  message: Schema.String,
}) {}

const REMOVE_APPS_PER_RUN = 25;
const COUNTED_APPS_LIMIT = 1_000;
const REMOVE_RECEIPTS_PER_RUN = 1_000;

export interface StudioExplorePublishInput {
  siteId: string;
  title: string;
  description: string;
  category: StudioExploreCategory;
  allowsRemix: boolean;
  coverAspectRatio?: number | undefined;
  keepCover?: boolean | undefined;
  serverId?: string | null | undefined;
}

export interface StudioExploreCoverUpload {
  bytes: Uint8Array;
  mimeType: string;
}

interface StudioExploreCoverObject {
  body: ReadableStream;
  contentType: string;
  etag: string;
}

interface ExploreAppRow {
  id: string;
  owner_user_id: string;
  site_id: string;
  title: string;
  description: string;
  category: string;
  cover_key: string | null;
  cover_aspect_ratio: number;
  allows_remix: number;
  remixes: number;
  featured: number;
  spotlight_rank: number | null;
  created_at: number;
  updated_at: number;
  hostname: string;
  creator_name: string | null;
}

interface SiteOwnershipRow {
  id: string;
  user_id: string;
  server_id: string | null;
  hostname: string;
  status: string;
  expires_at: number | null;
}

interface ExistingAppRow {
  id: string;
  owner_user_id: string;
  cover_key: string | null;
  cover_aspect_ratio: number;
}

type TrendingCursor = {
  sort: "trending";
  featured: number;
  spotlightGroup: number;
  spotlightRank: number;
  remixes: number;
  updatedAt: number;
  id: string;
};

type RemixesCursor = {
  sort: "remixes";
  remixes: number;
  updatedAt: number;
  id: string;
};

type NewestCursor = {
  sort: "newest";
  createdAt: number;
  id: string;
};

type ExploreCursor = TrendingCursor | RemixesCursor | NewestCursor;

const exploreFailure = (error: unknown): StudioExploreError | StudioExploreStorageError =>
  error instanceof StudioExploreError
    ? error
    : new StudioExploreStorageError({
        message: error instanceof Error ? error.message : "Studio explore operation failed.",
      });

const exploreCall = <A>(operation: () => Promise<A>) => Effect.tryPromise({ try: operation, catch: exploreFailure });
const exploreDecode = <A>(operation: () => A) => Effect.try({ try: operation, catch: exploreFailure });

const SELECT_APP_COLUMNS = `a.id, a.owner_user_id, a.site_id, a.title, a.description, a.category,
  a.cover_key, a.cover_aspect_ratio, a.allows_remix, a.remixes,
  a.featured, a.spotlight_rank, a.created_at, a.updated_at,
  hs.hostname, u.name AS creator_name`;

const ORDER_BY_SQL: Readonly<Record<StudioExploreSort, string>> = {
  trending:
    "a.featured DESC, CASE WHEN a.spotlight_rank IS NOT NULL THEN 0 ELSE 1 END ASC, COALESCE(a.spotlight_rank, 999) ASC, a.remixes DESC, a.updated_at DESC, a.id DESC",
  remixes: "a.remixes DESC, a.updated_at DESC, a.id DESC",
  newest: "a.created_at DESC, a.id DESC",
};

interface CachedExploreApp {
  app: StudioExploreApp;
  ownerUserId: string;
}

interface CachedExploreList {
  items: CachedExploreApp[];
  nextCursor: string | null;
  total: number;
}

function projectViewerApp(entry: CachedExploreApp, viewerUserId: string | undefined): StudioExploreApp {
  return {
    ...entry.app,
    owned: viewerUserId !== undefined && entry.ownerUserId === viewerUserId,
  };
}

export class StudioExploreService {
  private readonly cache: ReturnType<typeof marketplaceCache>;
  private readonly catalogBindings: Pick<WorkerBindings, "DB" | "SKILLS" | "CATALOG_CACHE">;
  private readonly localSiteOrigin: string | undefined;

  constructor(
    private readonly bindings: Pick<WorkerBindings, "DB" | "SKILLS" | "CATALOG_CACHE" | "SITE_LOCAL_ORIGIN">,
    catalog: D1Database | null = null,
    private readonly now: () => number = Date.now,
    private readonly copyCreatorProfile: (userId: string) => Effect.Effect<void, unknown> = () => Effect.void,
  ) {
    this.cache = marketplaceCache(bindings);
    this.catalogBindings = catalog ? { ...bindings, DB: catalog } : bindings;
    this.localSiteOrigin = bindings.SITE_LOCAL_ORIGIN;
  }

  list(input: StudioExploreListInput = {}, viewerUserId?: string) {
    const read = Effect.fn("StudioExplore.list")({ self: this }, function* (): Effect.fn.Return<
      CachedExploreList,
      StudioExploreError | StudioExploreStorageError,
      MarketplaceStorage
    > {
      const bindings = yield* MarketplaceStorage;
      const limit = input.limit ?? STUDIO_EXPLORE_DEFAULT_LIMIT;
      const sort: StudioExploreSort = input.sort ?? "trending";
      const queryText = yield* exploreDecode(() => normalizeQuery(input.query));
      const cursor = yield* exploreDecode(() => decodeCursor(input.cursor, sort));
      const now = this.now();

      const filterClauses = [
        "a.unpublished_at IS NULL",
        "hs.status = 'active'",
        "(hs.expires_at IS NULL OR hs.expires_at > ?)",
      ];
      const filterValues: Array<string | number> = [now];

      if (input.category !== undefined) {
        filterClauses.push("a.category = ?");
        filterValues.push(input.category);
      }
      if (queryText) {
        const patterns = marketplaceLikePatterns(queryText);
        const field = "(a.title LIKE ? ESCAPE '\\' OR a.description LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')";
        filterClauses.push(`(${patterns.map(() => field).join(" OR ")})`);
        filterValues.push(...patterns.flatMap((pattern) => [pattern, pattern, pattern]));
      }

      const pageClauses = [...filterClauses];
      const pageValues = [...filterValues];
      if (cursor) {
        const clause = cursorSql(cursor);
        pageClauses.push(clause.sql);
        pageValues.push(...clause.binds);
      }

      const result = yield* exploreCall(() =>
        bindings.DB.prepare(
          `SELECT ${SELECT_APP_COLUMNS}
           FROM studio_explore_apps a
           CROSS JOIN hosted_sites hs ON hs.id = a.site_id
           LEFT JOIN apps_user_profiles u ON u.user_id = a.owner_user_id
           WHERE ${pageClauses.join(" AND ")}
           ORDER BY ${ORDER_BY_SQL[sort]}
           LIMIT ?`,
        )
          .bind(...pageValues, limit + 1)
          .all<ExploreAppRow>(),
      );

      const rows = result.results;
      const hasMore = rows.length > limit;
      const page = rows.slice(0, limit);
      const last = page.at(-1);

      let total = page.length;
      if (hasMore || cursor !== null) {
        const totalRow = yield* exploreCall(() =>
          bindings.DB.prepare(
            `SELECT COUNT(*) AS total FROM (
               SELECT 1
               FROM studio_explore_apps a
               CROSS JOIN hosted_sites hs ON hs.id = a.site_id
               LEFT JOIN apps_user_profiles u ON u.user_id = a.owner_user_id
               WHERE ${filterClauses.join(" AND ")}
               LIMIT ${COUNTED_APPS_LIMIT}
             )`,
          )
            .bind(...filterValues)
            .first<{ total: number }>(),
        );
        total = Number(totalRow?.total ?? 0);
      }

      return {
        items: page.map((row) => ({
          app: mapAppRow(row, this.localSiteOrigin, undefined),
          ownerUserId: row.owner_user_id,
        })),
        nextCursor: hasMore && last ? encodeCursor(sort, last) : null,
        total,
      };
    })().pipe(Effect.provide(MarketplaceStorage.layer(this.catalogBindings)));

    return cachedCatalogAnswer(this.cache, "studioApps", listCacheKey(input), read).pipe(
      Effect.map(
        (cached): StudioExploreListResult => ({
          items: cached.items.map((entry) => projectViewerApp(entry, viewerUserId)),
          nextCursor: cached.nextCursor,
          total: cached.total,
        }),
      ),
    );
  }

  get(appOrSiteId: string, viewerUserId?: string) {
    const read = Effect.fn("StudioExplore.get")({ self: this }, function* (): Effect.fn.Return<
      CachedExploreApp | null,
      StudioExploreError | StudioExploreStorageError,
      MarketplaceStorage
    > {
      if (!isIdentifier(appOrSiteId)) return null;
      const bindings = yield* MarketplaceStorage;
      const row = yield* exploreCall(() =>
        bindings.DB.prepare(
          `SELECT ${SELECT_APP_COLUMNS}
           FROM studio_explore_apps a
           INNER JOIN hosted_sites hs ON hs.id = a.site_id
           LEFT JOIN apps_user_profiles u ON u.user_id = a.owner_user_id
           WHERE (a.id = ?1 OR a.site_id = ?1) AND a.unpublished_at IS NULL AND hs.status = 'active'
             AND (hs.expires_at IS NULL OR hs.expires_at > ?2)`,
        )
          .bind(appOrSiteId, this.now())
          .first<ExploreAppRow>(),
      );
      return row ? { app: mapAppRow(row, this.localSiteOrigin, undefined), ownerUserId: row.owner_user_id } : null;
    })().pipe(Effect.provide(MarketplaceStorage.layer(this.catalogBindings)));

    return cachedCatalogAnswer(this.cache, "studioApps", `get:${appOrSiteId}`, read).pipe(
      Effect.map((entry) => (entry ? projectViewerApp(entry, viewerUserId) : null)),
    );
  }

  getCover(appId: string) {
    return Effect.fn("StudioExplore.getCover")({ self: this }, function* (): Effect.fn.Return<
      StudioExploreCoverObject | null,
      StudioExploreError | StudioExploreStorageError,
      MarketplaceStorage
    > {
      if (!isIdentifier(appId)) return null;
      const bindings = yield* MarketplaceStorage;
      const row = yield* exploreCall(() =>
        bindings.DB.prepare(
          `SELECT a.cover_key
           FROM studio_explore_apps a
           INNER JOIN hosted_sites hs ON hs.id = a.site_id
           WHERE a.id = ? AND a.unpublished_at IS NULL AND hs.status = 'active'
             AND (hs.expires_at IS NULL OR hs.expires_at > ?)`,
        )
          .bind(appId, this.now())
          .first<{ cover_key: string | null }>(),
      );
      if (!row?.cover_key) return null;
      const key = row.cover_key;
      const object = yield* exploreCall(() => bindings.SKILLS.get(key));
      if (!object) return null;
      return {
        body: object.body,
        contentType: object.httpMetadata?.contentType ?? "image/png",
        etag: object.httpEtag,
      };
    })().pipe(Effect.provide(MarketplaceStorage.layer(this.catalogBindings)));
  }

  publish(userId: string, input: StudioExplorePublishInput, cover?: StudioExploreCoverUpload | null) {
    return Effect.fn("StudioExplore.publish")({ self: this }, function* (): Effect.fn.Return<
      StudioExploreApp,
      StudioExploreError | StudioExploreStorageError,
      MarketplaceStorage
    > {
      const bindings = yield* MarketplaceStorage;
      const validated = yield* exploreDecode(() => validatePublishInput(input, cover));
      const now = this.now();

      const site = yield* exploreCall(() =>
        bindings.DB.prepare(
          "SELECT id, user_id, server_id, hostname, status, expires_at FROM hosted_sites WHERE id = ?",
        )
          .bind(validated.siteId)
          .first<SiteOwnershipRow>(),
      );
      if (!site) {
        return yield* new StudioExploreError(404, "site_not_found", "The hosted site was not found.");
      }
      const ownsSite =
        site.user_id === userId || (validated.serverId !== null && site.server_id === validated.serverId);
      if (!ownsSite) {
        return yield* new StudioExploreError(403, "forbidden", "You do not own this hosted site.");
      }
      if (site.status !== "active") {
        return yield* new StudioExploreError(409, "site_not_active", "The hosted site is not active.");
      }
      if (site.expires_at !== null && site.expires_at <= now) {
        return yield* new StudioExploreError(409, "site_expired", "The hosted site has expired.");
      }

      const existing = yield* exploreCall(() =>
        bindings.DB.prepare(
          "SELECT id, owner_user_id, cover_key, cover_aspect_ratio FROM studio_explore_apps WHERE site_id = ?",
        )
          .bind(site.id)
          .first<ExistingAppRow>(),
      );
      if (
        existing &&
        existing.owner_user_id !== userId &&
        !(validated.serverId !== null && site.server_id === validated.serverId)
      ) {
        return yield* new StudioExploreError(403, "forbidden", "You do not own this published app.");
      }

      const appId = existing?.id ?? crypto.randomUUID();
      const ownerUserId = existing?.owner_user_id ?? site.user_id;
      let uploadedCoverKey: string | null = null;
      if (cover) {
        uploadedCoverKey = `studio-explore/${appId}/${crypto.randomUUID()}.cover`;
        const key = uploadedCoverKey;
        yield* exploreCall(() =>
          bindings.SKILLS.put(key, cover.bytes, {
            httpMetadata: { contentType: cover.mimeType },
          }),
        );
      }

      const nextCoverKey = uploadedCoverKey ?? (validated.keepCover ? (existing?.cover_key ?? null) : null);
      const keptAspectRatio =
        existing && nextCoverKey !== null && nextCoverKey === existing.cover_key
          ? existing.cover_aspect_ratio
          : undefined;

      const writeResult = yield* exploreCall(() =>
        bindings.DB.prepare(
          `INSERT INTO studio_explore_apps(
             id, owner_user_id, site_id, title, description, category, cover_key, cover_aspect_ratio,
             allows_remix, remixes, featured, spotlight_rank, unpublished_at,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, ?, ?)
           ON CONFLICT(site_id) DO UPDATE SET
             title = excluded.title,
             description = excluded.description,
             category = excluded.category,
             cover_key = excluded.cover_key,
             cover_aspect_ratio = excluded.cover_aspect_ratio,
             allows_remix = excluded.allows_remix,
             unpublished_at = NULL,
             updated_at = excluded.updated_at
           RETURNING id`,
        )
          .bind(
            appId,
            ownerUserId,
            site.id,
            validated.title,
            validated.description,
            validated.category,
            nextCoverKey,
            clampExploreAspectRatio(validated.coverAspectRatio ?? keptAspectRatio),
            validated.allowsRemix ? 1 : 0,
            now,
            now,
          )
          .first<{ id: string }>(),
      ).pipe(Effect.result);

      if (Result.isFailure(writeResult)) {
        if (uploadedCoverKey) {
          yield* deleteCoverBestEffort(bindings.SKILLS, uploadedCoverKey);
        }
        return yield* Effect.fail(writeResult.failure);
      }

      const writtenId = writeResult.success?.id ?? appId;
      if (existing?.cover_key && existing.cover_key !== nextCoverKey) {
        yield* deleteCoverBestEffort(bindings.SKILLS, existing.cover_key);
      }

      yield* this.copyCreatorProfile(ownerUserId).pipe(Effect.mapError(exploreFailure));

      const row = yield* exploreCall(() =>
        bindings.DB.prepare(
          `SELECT ${SELECT_APP_COLUMNS}
           FROM studio_explore_apps a
           INNER JOIN hosted_sites hs ON hs.id = a.site_id
           LEFT JOIN apps_user_profiles u ON u.user_id = a.owner_user_id
           WHERE a.id = ? AND a.unpublished_at IS NULL`,
        )
          .bind(writtenId)
          .first<ExploreAppRow>(),
      );
      if (!row) {
        return yield* new StudioExploreError(500, "publish_failed", "The published app could not be read.");
      }

      return mapAppRow(row, this.localSiteOrigin, userId);
    })().pipe(
      Effect.provide(MarketplaceStorage.layer(this.bindings)),
      Effect.ensuring(purgeCatalog(this.cache, "studioApps")),
    );
  }

  unpublish(userId: string, appOrSiteId: string, serverId?: string | null) {
    return Effect.fn("StudioExplore.unpublish")({ self: this }, function* (): Effect.fn.Return<
      void,
      StudioExploreError | StudioExploreStorageError,
      MarketplaceStorage
    > {
      if (!isIdentifier(appOrSiteId)) {
        return yield* new StudioExploreError(404, "app_not_found", "The app was not found.");
      }
      const bindings = yield* MarketplaceStorage;
      const row = yield* exploreCall(() =>
        bindings.DB.prepare(
          `SELECT a.id, a.owner_user_id, a.cover_key, hs.server_id
           FROM studio_explore_apps a
           LEFT JOIN hosted_sites hs ON hs.id = a.site_id
           WHERE (a.id = ?1 OR a.site_id = ?1) AND a.unpublished_at IS NULL`,
        )
          .bind(appOrSiteId)
          .first<{ id: string; owner_user_id: string; cover_key: string | null; server_id: string | null }>(),
      );
      if (!row) {
        return yield* new StudioExploreError(404, "app_not_found", "The app was not found.");
      }
      const owns = row.owner_user_id === userId || (serverId != null && row.server_id === serverId);
      if (!owns) {
        return yield* new StudioExploreError(403, "forbidden", "You do not own this app.");
      }
      const now = this.now();
      const updated = yield* exploreCall(() =>
        bindings.DB.prepare(
          `UPDATE studio_explore_apps SET unpublished_at = ?, cover_key = NULL, updated_at = ?
           WHERE id = ? AND unpublished_at IS NULL
           RETURNING id`,
        )
          .bind(now, now, row.id)
          .all(),
      );
      if (updated.results.length !== 1) {
        return yield* new StudioExploreError(404, "app_not_found", "The app was not found.");
      }
      if (row.cover_key) {
        yield* deleteCoverBestEffort(bindings.SKILLS, row.cover_key);
      }
    })().pipe(
      Effect.provide(MarketplaceStorage.layer(this.bindings)),
      Effect.ensuring(purgeCatalog(this.cache, "studioApps")),
    );
  }

  removeCoverOfDeletedSite(siteId: string) {
    return Effect.fn("StudioExplore.removeCoverOfDeletedSite")({ self: this }, function* (): Effect.fn.Return<
      void,
      StudioExploreError | StudioExploreStorageError,
      MarketplaceStorage
    > {
      const bindings = yield* MarketplaceStorage;
      const row = yield* exploreCall(() =>
        bindings.DB.prepare(
          `SELECT id FROM studio_explore_apps
           WHERE site_id = ? AND unpublished_at IS NOT NULL AND cover_key IS NOT NULL`,
        )
          .bind(siteId)
          .first<{ id: string }>(),
      );
      if (!row) return;
      yield* this.deleteCoversEffect(row.id);
      yield* exploreCall(() =>
        bindings.DB.prepare(
          "UPDATE studio_explore_apps SET cover_key = NULL WHERE id = ? AND unpublished_at IS NOT NULL",
        )
          .bind(row.id)
          .run(),
      );
    })().pipe(Effect.provide(MarketplaceStorage.layer(this.bindings)));
  }

  removeAllOf(userId: string) {
    return Effect.fn("StudioExplore.removeAllOf")({ self: this }, function* (): Effect.fn.Return<
      { finished: boolean },
      StudioExploreError | StudioExploreStorageError,
      MarketplaceStorage
    > {
      const bindings = yield* MarketplaceStorage;
      const owned = yield* exploreCall(() =>
        bindings.DB.prepare("SELECT id FROM studio_explore_apps WHERE owner_user_id = ? LIMIT ?")
          .bind(userId, REMOVE_APPS_PER_RUN)
          .all<{ id: string }>(),
      );
      const ids = owned.results.map((row) => row.id);
      for (const id of ids) yield* this.deleteCoversEffect(id);
      const appIds = JSON.stringify(ids);
      const receipts = yield* exploreCall(() =>
        bindings.DB.prepare(
          `DELETE FROM studio_explore_remix_receipts WHERE receipt_id IN (
             SELECT receipt_id FROM studio_explore_remix_receipts
             WHERE user_id = ? OR app_id IN (SELECT value FROM json_each(?)) LIMIT ?)
           RETURNING 1 AS removed`,
        )
          .bind(userId, appIds, REMOVE_RECEIPTS_PER_RUN)
          .all(),
      );
      if (receipts.results.length === REMOVE_RECEIPTS_PER_RUN) return { finished: false };
      if (ids.length === 0) return { finished: true };
      yield* exploreCall(() =>
        bindings.DB.prepare(
          "DELETE FROM studio_explore_apps WHERE owner_user_id = ? AND id IN (SELECT value FROM json_each(?))",
        )
          .bind(userId, appIds)
          .run(),
      );
      return { finished: ids.length < REMOVE_APPS_PER_RUN };
    })().pipe(
      Effect.provide(MarketplaceStorage.layer(this.bindings)),
      Effect.ensuring(purgeCatalog(this.cache, "studioApps")),
    );
  }

  private deleteCoversEffect(
    appId: string,
  ): Effect.Effect<void, StudioExploreError | StudioExploreStorageError, MarketplaceStorage> {
    return Effect.fn("StudioExplore.deleteCovers")(function* () {
      const bindings = yield* MarketplaceStorage;
      const covers = yield* exploreCall(() => bindings.SKILLS.list({ prefix: `studio-explore/${appId}/` }));
      const keys = covers.objects.map((object) => object.key);
      if (keys.length > 0) yield* exploreCall(() => bindings.SKILLS.delete(keys));
      if (covers.truncated) {
        return yield* new StudioExploreStorageError({ message: "The app has more covers to delete." });
      }
    })();
  }

  recordRemix(userId: string, appId: string, receiptId: string) {
    return Effect.fn("StudioExplore.recordRemix")({ self: this }, function* (): Effect.fn.Return<
      StudioExploreRecordRemixResult,
      StudioExploreError | StudioExploreStorageError,
      MarketplaceStorage
    > {
      if (!isIdentifier(appId)) {
        return yield* new StudioExploreError(404, "app_not_found", "The app was not found.");
      }
      if (!isIdentifier(receiptId)) {
        return yield* new StudioExploreError(400, "invalid_receipt", "A valid remix receipt is required.");
      }
      const bindings = yield* MarketplaceStorage;
      const now = this.now();
      const app = yield* exploreCall(() =>
        bindings.DB.prepare(
          `SELECT a.id, a.allows_remix
           FROM studio_explore_apps a
           INNER JOIN hosted_sites hs ON hs.id = a.site_id
           WHERE a.id = ? AND a.unpublished_at IS NULL AND hs.status = 'active'
             AND (hs.expires_at IS NULL OR hs.expires_at > ?)`,
        )
          .bind(appId, now)
          .first<{ id: string; allows_remix: number }>(),
      );
      if (!app) {
        return yield* new StudioExploreError(404, "app_not_found", "The app was not found.");
      }
      if (app.allows_remix !== 1) {
        return yield* new StudioExploreError(403, "remix_disabled", "Remixing is disabled for this app.");
      }
      const results = yield* exploreCall(() =>
        bindings.DB.batch([
          bindings.DB.prepare(
            `UPDATE studio_explore_apps SET remixes = remixes + 1
             WHERE id = ? AND unpublished_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM studio_explore_remix_receipts WHERE receipt_id = ?)
               AND NOT EXISTS (SELECT 1 FROM studio_explore_remix_receipts WHERE app_id = ? AND user_id = ?)`,
          ).bind(appId, receiptId, appId, userId),
          bindings.DB.prepare(
            "INSERT OR IGNORE INTO studio_explore_remix_receipts(receipt_id, app_id, user_id, created_at) VALUES (?, ?, ?, ?)",
          ).bind(receiptId, appId, userId, now),
          bindings.DB.prepare("SELECT remixes FROM studio_explore_apps WHERE id = ?").bind(appId),
        ]),
      );
      const countRow = results[2]?.results?.[0];
      const remixes = isDynamicRecord(countRow) && isNumber(countRow.remixes) ? countRow.remixes : 0;
      return { ok: true, remixes };
    })().pipe(Effect.provide(MarketplaceStorage.layer(this.bindings)));
  }
}

function deleteCoverBestEffort(bucket: R2Bucket, key: string): Effect.Effect<void> {
  return Effect.tryPromise(() => bucket.delete(key)).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        console.warn("studio-explore: could not delete cover", { key, error: String(error) });
      }),
    ),
  );
}

function validatePublishInput(input: StudioExplorePublishInput, cover: StudioExploreCoverUpload | null | undefined) {
  if (!isIdentifier(input.siteId)) {
    throw new StudioExploreError(400, "invalid_site_id", "A valid hosted site ID is required.");
  }
  const title = input.title.trim();
  if (title.length === 0 || title.length > STUDIO_EXPLORE_TITLE_LIMIT) {
    throw new StudioExploreError(
      400,
      "invalid_title",
      `The title must be between 1 and ${STUDIO_EXPLORE_TITLE_LIMIT} characters.`,
    );
  }
  const description = input.description.trim();
  if (description.length === 0 || description.length > STUDIO_EXPLORE_DESCRIPTION_LIMIT) {
    throw new StudioExploreError(
      400,
      "invalid_description",
      `The description must be between 1 and ${STUDIO_EXPLORE_DESCRIPTION_LIMIT} characters.`,
    );
  }
  if (cover) {
    if (
      cover.bytes.byteLength === 0 ||
      cover.bytes.byteLength > STUDIO_EXPLORE_COVER_MAX_BYTES ||
      !isOneOf(STUDIO_EXPLORE_COVER_MIME_TYPES, cover.mimeType) ||
      !hasImageSignature(cover.mimeType, cover.bytes)
    ) {
      throw new StudioExploreError(400, "invalid_cover", "Choose a valid PNG, JPEG, or WebP cover image under 1 MB.");
    }
  }
  return {
    siteId: input.siteId,
    title,
    description,
    category: input.category,
    allowsRemix: input.allowsRemix,
    coverAspectRatio: input.coverAspectRatio,
    keepCover: input.keepCover !== false,
    serverId: input.serverId?.trim() || null,
  };
}

function normalizeQuery(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const query = value.trim();
  if (query.length > STUDIO_EXPLORE_QUERY_LIMIT) {
    throw new StudioExploreError(
      400,
      "invalid_query",
      `The explore query must be ${STUDIO_EXPLORE_QUERY_LIMIT} characters or fewer.`,
    );
  }
  return query || undefined;
}

function encodeCursor(sort: StudioExploreSort, row: ExploreAppRow): string {
  const payload =
    sort === "trending"
      ? {
          v: 1,
          s: sort,
          f: row.featured,
          h: row.spotlight_rank !== null ? 0 : 1,
          r: row.spotlight_rank ?? 999,
          m: row.remixes,
          u: row.updated_at,
          i: row.id,
        }
      : sort === "remixes"
        ? { v: 1, s: sort, m: row.remixes, u: row.updated_at, i: row.id }
        : { v: 1, s: sort, c: row.created_at, i: row.id };
  return encodeBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
}

function decodeCursor(value: string | undefined, sort: StudioExploreSort): ExploreCursor | null {
  if (!value) return null;
  if (value.length > STUDIO_EXPLORE_CURSOR_LIMIT) throw invalidCursor();
  try {
    const parsed = JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
    if (
      !isDynamicRecord(parsed) ||
      parsed.v !== 1 ||
      parsed.s !== sort ||
      !isString(parsed.i) ||
      parsed.i.length === 0 ||
      parsed.i.length > 128
    ) {
      throw invalidCursor();
    }
    if (sort === "trending") {
      if (
        (parsed.f !== 0 && parsed.f !== 1) ||
        (parsed.h !== 0 && parsed.h !== 1) ||
        !isSafeInteger(parsed.r) ||
        !isSafeInteger(parsed.m) ||
        !isSafeInteger(parsed.u)
      ) {
        throw invalidCursor();
      }
      return {
        sort,
        featured: parsed.f,
        spotlightGroup: parsed.h,
        spotlightRank: parsed.r,
        remixes: parsed.m,
        updatedAt: parsed.u,
        id: parsed.i,
      };
    }
    if (sort === "remixes") {
      if (!isSafeInteger(parsed.m) || !isSafeInteger(parsed.u)) throw invalidCursor();
      return { sort, remixes: parsed.m, updatedAt: parsed.u, id: parsed.i };
    }
    if (!isSafeInteger(parsed.c)) throw invalidCursor();
    return { sort, createdAt: parsed.c, id: parsed.i };
  } catch (error) {
    if (error instanceof StudioExploreError) throw error;
    throw invalidCursor();
  }
}

function cursorSql(cursor: ExploreCursor): { sql: string; binds: Array<string | number> } {
  if (cursor.sort === "trending") {
    return {
      sql: `(a.featured < ? OR (a.featured = ? AND ((CASE WHEN a.spotlight_rank IS NOT NULL THEN 0 ELSE 1 END) > ? OR ((CASE WHEN a.spotlight_rank IS NOT NULL THEN 0 ELSE 1 END) = ? AND (COALESCE(a.spotlight_rank, 999) > ? OR (COALESCE(a.spotlight_rank, 999) = ? AND (a.remixes < ? OR (a.remixes = ? AND (a.updated_at < ? OR (a.updated_at = ? AND a.id < ?))))))))))`,
      binds: [
        cursor.featured,
        cursor.featured,
        cursor.spotlightGroup,
        cursor.spotlightGroup,
        cursor.spotlightRank,
        cursor.spotlightRank,
        cursor.remixes,
        cursor.remixes,
        cursor.updatedAt,
        cursor.updatedAt,
        cursor.id,
      ],
    };
  }
  if (cursor.sort === "remixes") {
    return {
      sql: "(a.remixes < ? OR (a.remixes = ? AND (a.updated_at < ? OR (a.updated_at = ? AND a.id < ?))))",
      binds: [cursor.remixes, cursor.remixes, cursor.updatedAt, cursor.updatedAt, cursor.id],
    };
  }
  return {
    sql: "(a.created_at < ? OR (a.created_at = ? AND a.id < ?))",
    binds: [cursor.createdAt, cursor.createdAt, cursor.id],
  };
}

function mapAppRow(row: ExploreAppRow, localSiteOrigin: string | undefined, viewerUserId?: string): StudioExploreApp {
  return {
    id: row.id,
    siteId: row.site_id,
    url: new URL(siteUrl(row.hostname, localSiteOrigin)).toString(),
    title: row.title,
    description: row.description,
    category: isStudioExploreCategory(row.category) ? row.category : "games",
    coverUrl: row.cover_key ? `/v1/studio/explore/apps/${row.id}/cover?v=${row.updated_at}` : null,
    coverAspectRatio: clampExploreAspectRatio(row.cover_aspect_ratio),
    allowsRemix: row.allows_remix === 1,
    remixes: row.remixes,
    featured: row.featured === 1,
    spotlightRank: row.spotlight_rank,
    creatorName: marketplaceCreatorName(row.creator_name),
    publishedAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    owned: viewerUserId !== undefined && row.owner_user_id === viewerUserId,
  };
}

function isSafeInteger(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value);
}

function invalidCursor(): StudioExploreError {
  return new StudioExploreError(400, "invalid_cursor", "The explore cursor is invalid.");
}
