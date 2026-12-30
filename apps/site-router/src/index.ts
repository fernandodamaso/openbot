import {
  type HostedGameEngineEncoding,
  type HostedGameEngineFile,
  hostedGameEngineRequest,
} from "@openbot/contracts/game-studio";
import {
  decodeHostedSiteRouteManifest,
  type HostedSiteRouteFile,
  type HostedSiteRouteManifest,
  hostedSiteBlockKey,
  hostedSiteRouteKey,
} from "@openbot/contracts/hosted-sites";
import { LIVE_APP_FILE } from "@openbot/contracts/live-apps";
import { Context, Effect, Layer, Schema } from "effect";
import {
  isLiveOwnerPath,
  isLivePath,
  isWithinRate,
  knownLiveConfig,
  type LiveBindings,
  liveRefusal,
  liveResponse,
  type RateLimiter,
  rememberLiveConfig,
  visitorAddress,
} from "./live-route";

const SITE_METADATA_CACHE_TTL_SECONDS = 20;
const RECENT_ROUTE_MS = 3_000;
const SITE_METADATA_CACHE_TTL_MS = SITE_METADATA_CACHE_TTL_SECONDS * 1_000;
const SITE_BLOCK_MEMORY_LIMIT = 1_000;
const SITE_ROUTE_MEMORY_LIMIT = 256;

interface SiteBucket {
  get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | R2Object | null>;
}

export interface SiteRouterEnv extends LiveBindings {
  SITES: SiteBucket;
  SITE_SERVE_ENABLED?: string;
  ACCOUNT_ORIGIN?: string;
  SITE_VISITOR_RATE?: RateLimiter;
}

interface SiteRouterRuntime {
  assetCache: Pick<Cache, "match" | "put">;
  schedule(work: Effect.Effect<void>): void;
}

export default {
  async fetch(request: Request, env: SiteRouterEnv, ctx: ExecutionContext): Promise<Response> {
    try {
      return await Effect.runPromise(
        Effect.gen(function* () {
          const assetCache = yield* openAssetCache();
          return yield* routeRequest(
            request,
            env,
            Date.now(),
            assetCache ? { assetCache, schedule: (work) => ctx.waitUntil(Effect.runPromise(work)) } : undefined,
          );
        }),
      );
    } catch (error) {
      console.error(JSON.stringify({ event: "site_router_error", message: errorMessage(error) }));
      return errorResponse(request, env, "siteFailed");
    }
  },
} satisfies ExportedHandler<SiteRouterEnv>;

class SiteStorageError extends Schema.TaggedError<SiteStorageError>()("SiteStorageError", {
  message: Schema.String,
}) {}

const storageCall = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({
    try: operation,
    catch: (error) => new SiteStorageError({ message: errorMessage(error) }),
  });

class SiteStorage extends Context.Service<
  SiteStorage,
  {
    get(key: string, options?: R2GetOptions): Effect.Effect<R2ObjectBody | R2Object | null, SiteStorageError>;
  }
>()("@openbot/site-router/SiteStorage") {
  static layer(bucket: SiteBucket) {
    return Layer.succeed(
      SiteStorage,
      SiteStorage.of({
        get: Effect.fn("SiteStorage.get")((key: string, options?: R2GetOptions) =>
          storageCall(() => bucket.get(key, options)),
        ),
      }),
    );
  }
}

const openedAssetCaches = new WeakMap<CacheStorage, Cache>();

const openAssetCache = Effect.fn("SiteRouter.openAssetCache")(() => {
  const storage = typeof caches === "object" && caches !== null ? caches : undefined;
  const existing = storage ? openedAssetCaches.get(storage) : undefined;
  if (existing) return Effect.succeed(existing);
  return storageCall(() => caches.open("openbot-site-assets-v1")).pipe(
    Effect.tap((cache) =>
      Effect.sync(() => {
        if (storage) openedAssetCaches.set(storage, cache);
      }),
    ),
    Effect.catch((error) => {
      console.error(JSON.stringify({ event: "site_asset_cache_open_error", message: error.message }));
      return Effect.succeed(undefined);
    }),
  );
});

export const routeRequest = Effect.fn("SiteRouter.routeRequest")(
  function* (request: Request, env: SiteRouterEnv, now: number, runtime?: SiteRouterRuntime) {
    const storage = yield* SiteStorage;
    const url = new URL(request.url);
    const live = isLivePath(url.pathname);
    if (!live && request.method !== "GET" && request.method !== "HEAD") {
      const response = errorResponse(request, env, "methodNotAllowed");
      response.headers.set("Allow", "GET, HEAD");
      return response;
    }
    const hostname = url.hostname.toLowerCase();
    if (hostname === HOSTED_SITE_APEX) return apexRedirect(request, env);
    if (env.SITE_SERVE_ENABLED !== "true") return errorResponse(request, env, "hostingDisabled");
    if (!isHostedSiteHostname(hostname)) return errorResponse(request, env, "siteNotFound");
    if (url.pathname === "/_openbot/report" || url.pathname === "/_openbot/report/") {
      const report = accountUrl(env, "/report-site");
      if (!report) return errorResponse(request, env, "reportUnavailable");
      report.searchParams.set("hostname", hostname);
      return new Response(null, {
        status: 302,
        headers: secureHeaders({ Location: report.toString(), "Cache-Control": "no-store" }),
      });
    }
    if (!(yield* storageCall(() => isWithinRate(env.SITE_VISITOR_RATE, visitorAddress(request)))))
      return errorResponse(request, env, "tooManyRequests");
    const engine = hostedGameEngineRequest(url.pathname);
    if (engine === "unknown") return errorResponse(request, env, "pageNotFound");
    if (engine) return yield* gameEngineResponse(request, env, engine, runtime);
    for (let attempt = 0; attempt < 2; attempt++) {
      const bypassCache = attempt > 0;
      const [blocked, routeRead] = yield* Effect.all(
        [
          readBlockStatus(hostname, now, storage, runtime, bypassCache),
          Effect.result(readRouteLookup(hostname, now, storage, runtime, bypassCache)),
        ],
        { concurrency: 2 },
      );
      if (blocked) return errorResponse(request, env, "siteBlocked");

      const routeLookup = yield* Effect.fromResult(routeRead);
      if (routeLookup.kind === "missing") return errorResponse(request, env, "siteNotFound");
      if (routeLookup.kind === "invalid") return errorResponse(request, env, "siteFailed");
      const route = routeLookup.route;
      if (live && isLiveOwnerPath(url.pathname)) {
        const file = Object.hasOwn(route.files, LIVE_APP_FILE) ? route.files[LIVE_APP_FILE] : undefined;
        const config = file ? yield* readLiveConfig(file.key) : null;
        return yield* storageCall(() => liveResponse(request, env, url, config));
      }
      if (route.status === "deleted" || route.status === "expired") return errorResponse(request, env, "siteGone");
      if (route.status === "blocked") return errorResponse(request, env, "siteBlocked");
      if (route.expiresAt !== null && route.expiresAt <= now) return errorResponse(request, env, "siteGone");

      if (live) {
        const file = Object.hasOwn(route.files, LIVE_APP_FILE) ? route.files[LIVE_APP_FILE] : undefined;
        if (!file && routeLookup.stale) continue;
        const config = file ? yield* readLiveConfig(file.key) : null;
        return yield* storageCall(() =>
          liveResponse(request, env, url, config, {
            account: route.accountKey,
            siteId: route.siteId,
            liveCreditCap: route.liveCreditCap,
          }),
        );
      }

      const path = requestPath(url.pathname);
      if (path === null) return errorResponse(request, env, "pageNotFound");
      const file = resolveFile(route, path);
      if (file === "directory") {
        return new Response(null, {
          status: 308,
          headers: secureHeaders({
            Location: `/${url.pathname.replace(/^\/+/, "")}/${url.search}`,
            "Cache-Control": "no-store",
          }),
        });
      }
      if (!file) {
        if (routeLookup.stale) continue;
        return errorResponse(request, env, "pageNotFound");
      }
      if (runtime) {
        const cached = yield* readCachedAsset(request, file, runtime.assetCache);
        if (cached) return assetResponse(request, file, cached.body, cached.headers.get("ETag"));
      }
      const revalidation = assetRevalidationHeaders(request, file.mimeType);
      const object = yield* storage.get(file.key, revalidation ? { onlyIf: revalidation } : undefined);
      if (!object || object.size !== file.size) {
        if (routeLookup.stale) continue;
        return errorResponse(request, env, "pageNotFound");
      }

      if (!hasBody(object)) return assetResponse(request, file, null, object.httpEtag, 304);
      if (request.method === "HEAD" || !runtime) {
        return assetResponse(request, file, object.body, object.httpEtag);
      }

      const cacheResponse = keepInCache(runtime, assetCacheRequest(request, file.key), object);
      return assetResponse(request, file, cacheResponse.body, object.httpEtag);
    }
    return live ? liveRefusal(404, "missing") : errorResponse(request, env, "pageNotFound");
  },
  (operation, _request, env, _now, _runtime?: SiteRouterRuntime) =>
    operation.pipe(Effect.provide(SiteStorage.layer(env.SITES))),
);

const readLiveConfig = Effect.fn("SiteRouter.readLiveConfig")(function* (key: string) {
  const known = knownLiveConfig(key);
  if (known) return known;
  const storage = yield* SiteStorage;
  const object = yield* storage.get(key);
  if (!object || !hasBody(object) || object.size > 4_096) return null;
  const value = yield* storageCall(() => object.json());
  return rememberLiveConfig(key, value);
});

const gameEngineResponse = Effect.fn("SiteRouter.gameEngineResponse")(function* (
  request: Request,
  env: SiteRouterEnv,
  engine: HostedGameEngineFile,
  runtime?: SiteRouterRuntime,
) {
  const found =
    (acceptsBrotli(request) ? yield* readEngineFile(request, engine.keys.br, "br", runtime) : null) ??
    (yield* readEngineFile(request, engine.keys.gzip, "gzip", runtime));
  if (!found) return errorResponse(request, env, "pageNotFound");
  const headers = secureHeaders({
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=31536000, immutable",
    "Content-Encoding": found.encoding,
    "Content-Type": engine.type,
    "Cross-Origin-Resource-Policy": "cross-origin",
  });
  return new Response(request.method === "HEAD" ? null : found.body, { headers, encodeBody: "manual" });
});

function acceptsBrotli(request: Request): boolean {
  const accepted = request.cf?.clientAcceptEncoding;
  return /\bbr\b/u.test(typeof accepted === "string" ? accepted : (request.headers.get("Accept-Encoding") ?? ""));
}

const readEngineFile = Effect.fn("SiteRouter.readEngineFile")(function* (
  request: Request,
  key: string,
  encoding: HostedGameEngineEncoding,
  runtime?: SiteRouterRuntime,
) {
  const cacheRequest = assetCacheRequest(request, key);
  if (runtime) {
    const cached = yield* readCachedResponse(cacheRequest, runtime.assetCache);
    if (cached?.body) return { encoding, body: cached.body };
  }
  const storage = yield* SiteStorage;
  const object = yield* storage.get(key);
  if (!object || !hasBody(object)) return null;
  if (!runtime || request.method === "HEAD") return { encoding, body: object.body };
  return { encoding, body: keepInCache(runtime, cacheRequest, object).body };
});

function keepInCache(runtime: SiteRouterRuntime, cacheRequest: Request, object: R2ObjectBody): Response {
  const response = new Response(object.body, {
    headers: {
      "Cache-Control": "public, max-age=2764800, immutable",
      "Content-Length": String(object.size),
      ETag: object.httpEtag,
    },
  });
  putCached(runtime, cacheRequest, response.clone(), "site_asset_cache_write_error");
  return response;
}

type RouteLookup =
  | { readonly kind: "ok"; readonly route: HostedSiteRouteManifest; readonly stale: boolean }
  | { readonly kind: "missing" }
  | { readonly kind: "invalid" };

interface CachedBlockEntry {
  readonly blocked: boolean;
  readonly cachedAt: number;
}

type CachedRouteEntry =
  | { readonly kind: "ok"; readonly route: HostedSiteRouteManifest; readonly cachedAt: number }
  | { readonly kind: "missing"; readonly cachedAt: number };

interface SiteMetadataMemoryCache {
  readonly blocks: Map<string, CachedBlockEntry>;
  readonly routes: Map<string, CachedRouteEntry>;
}

const metadataMemoryCaches = new WeakMap<Pick<Cache, "match" | "put">, SiteMetadataMemoryCache>();

function metadataMemoryCacheFor(cache: Pick<Cache, "match" | "put">): SiteMetadataMemoryCache {
  let entry = metadataMemoryCaches.get(cache);
  if (!entry) {
    entry = { blocks: new Map(), routes: new Map() };
    metadataMemoryCaches.set(cache, entry);
  }
  return entry;
}

function rememberBounded<Value>(map: Map<string, Value>, key: string, value: Value, limit: number): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= limit) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function isFreshCachedAt(cachedAt: number, now: number): boolean {
  return Number.isFinite(cachedAt) && now - cachedAt < SITE_METADATA_CACHE_TTL_MS;
}

function toRouteLookup(entry: CachedRouteEntry, now: number): RouteLookup {
  if (entry.kind === "missing") return { kind: "missing" };
  return { kind: "ok", route: entry.route, stale: now - entry.cachedAt > RECENT_ROUTE_MS };
}

function blockCacheRequest(hostname: string): Request {
  return new Request(`https://${hostname}/_openbot/meta-cache/block/${encodeURIComponent(hostname)}`);
}

function routeCacheRequest(hostname: string): Request {
  return new Request(`https://${hostname}/_openbot/meta-cache/route/${encodeURIComponent(hostname)}`);
}

function freshMetadataCachedAt(response: Response, now: number): number | undefined {
  if (response.status !== 200) return undefined;
  const cachedAt = Number(response.headers.get("X-OpenBot-Cached-At"));
  return isFreshCachedAt(cachedAt, now) ? cachedAt : undefined;
}

const readCachedBlockStatus = Effect.fn("SiteRouter.readCachedBlockStatus")(
  (hostname: string, now: number, cache: Pick<Cache, "match">) =>
    storageCall(() => cache.match(blockCacheRequest(hostname))).pipe(
      Effect.map((cached): CachedBlockEntry | undefined => {
        if (!cached) return undefined;
        const cachedAt = freshMetadataCachedAt(cached, now);
        if (cachedAt === undefined) return undefined;
        const marker = cached.headers.get("X-OpenBot-Block");
        if (marker === "blocked") return { blocked: true, cachedAt };
        if (marker === "clear") return { blocked: false, cachedAt };
        return undefined;
      }),
      Effect.catch((error) => {
        console.error(JSON.stringify({ event: "site_block_cache_read_error", message: error.message }));
        return Effect.succeed(undefined);
      }),
    ),
);

function putCached(runtime: SiteRouterRuntime, request: Request, response: Response, event: string): void {
  runtime.schedule(
    storageCall(() => runtime.assetCache.put(request, response)).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          console.error(JSON.stringify({ event, message: error.message }));
        }),
      ),
    ),
  );
}

const readBlockStatus = Effect.fn("SiteRouter.readBlockStatus")(function* (
  hostname: string,
  now: number,
  storage: {
    get(key: string, options?: R2GetOptions): Effect.Effect<R2ObjectBody | R2Object | null, SiteStorageError>;
  },
  runtime?: SiteRouterRuntime,
  bypassCache = false,
) {
  const memory = runtime ? metadataMemoryCacheFor(runtime.assetCache).blocks : undefined;
  if (runtime && memory && !bypassCache) {
    const inMemory = memory.get(hostname);
    if (inMemory) {
      if (isFreshCachedAt(inMemory.cachedAt, now)) return inMemory.blocked;
      memory.delete(hostname);
    }
    const cached = yield* readCachedBlockStatus(hostname, now, runtime.assetCache);
    if (cached !== undefined) {
      rememberBounded(memory, hostname, cached, SITE_BLOCK_MEMORY_LIMIT);
      return cached.blocked;
    }
  }
  const blockMarker = yield* storage.get(hostedSiteBlockKey(hostname));
  const blocked = blockMarker !== null;
  if (runtime && memory) {
    rememberBounded(memory, hostname, { blocked, cachedAt: now }, SITE_BLOCK_MEMORY_LIMIT);
    const response = new Response(null, {
      status: 200,
      headers: {
        "Cache-Control": `public, max-age=${SITE_METADATA_CACHE_TTL_SECONDS}`,
        "X-OpenBot-Block": blocked ? "blocked" : "clear",
        "X-OpenBot-Cached-At": String(now),
      },
    });
    putCached(runtime, blockCacheRequest(hostname), response, "site_block_cache_write_error");
  }
  return blocked;
});

const readCachedRoute = Effect.fn("SiteRouter.readCachedRoute")(
  (hostname: string, now: number, cache: Pick<Cache, "match">) =>
    storageCall(() => cache.match(routeCacheRequest(hostname))).pipe(
      Effect.flatMap((cached): Effect.Effect<CachedRouteEntry | undefined, SiteStorageError> => {
        if (!cached) return Effect.succeed(undefined);
        const cachedAt = freshMetadataCachedAt(cached, now);
        if (cachedAt === undefined) return Effect.succeed(undefined);
        const state = cached.headers.get("X-OpenBot-Route");
        if (state === "missing") return Effect.succeed({ kind: "missing", cachedAt });
        if (state !== "ok") return Effect.succeed(undefined);
        return storageCall(() => cached.json()).pipe(
          Effect.map((value): CachedRouteEntry | undefined => {
            const route = decodeHostedSiteRouteManifest(value);
            return route ? { kind: "ok", route, cachedAt } : undefined;
          }),
        );
      }),
      Effect.catch((error) => {
        console.error(JSON.stringify({ event: "site_route_cache_read_error", message: error.message }));
        return Effect.succeed(undefined);
      }),
    ),
);

const readRouteLookup = Effect.fn("SiteRouter.readRouteLookup")(function* (
  hostname: string,
  now: number,
  storage: {
    get(key: string, options?: R2GetOptions): Effect.Effect<R2ObjectBody | R2Object | null, SiteStorageError>;
  },
  runtime?: SiteRouterRuntime,
  bypassCache = false,
): Effect.fn.Return<RouteLookup, SiteStorageError> {
  const memory = runtime ? metadataMemoryCacheFor(runtime.assetCache).routes : undefined;
  if (runtime && memory && !bypassCache) {
    const inMemory = memory.get(hostname);
    if (inMemory) {
      if (isFreshCachedAt(inMemory.cachedAt, now)) return toRouteLookup(inMemory, now);
      memory.delete(hostname);
    }
    const cached = yield* readCachedRoute(hostname, now, runtime.assetCache);
    if (cached !== undefined) {
      rememberBounded(memory, hostname, cached, SITE_ROUTE_MEMORY_LIMIT);
      return toRouteLookup(cached, now);
    }
  }
  const routeObject = yield* storage.get(hostedSiteRouteKey(hostname));
  if (!routeObject) {
    if (runtime && memory) {
      rememberBounded(memory, hostname, { kind: "missing", cachedAt: now }, SITE_ROUTE_MEMORY_LIMIT);
      const response = new Response(null, {
        status: 200,
        headers: {
          "Cache-Control": `public, max-age=${SITE_METADATA_CACHE_TTL_SECONDS}`,
          "X-OpenBot-Route": "missing",
          "X-OpenBot-Cached-At": String(now),
        },
      });
      putCached(runtime, routeCacheRequest(hostname), response, "site_route_cache_write_error");
    }
    return { kind: "missing" };
  }
  if (!hasBody(routeObject)) {
    memory?.delete(hostname);
    return { kind: "invalid" };
  }
  const route = yield* readRouteManifest(routeObject);
  if (!route) {
    memory?.delete(hostname);
    return { kind: "invalid" };
  }
  if (runtime && memory) {
    rememberBounded(memory, hostname, { kind: "ok", route, cachedAt: now }, SITE_ROUTE_MEMORY_LIMIT);
    const response = new Response(JSON.stringify(route), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": `public, max-age=${SITE_METADATA_CACHE_TTL_SECONDS}`,
        "X-OpenBot-Route": "ok",
        "X-OpenBot-Cached-At": String(now),
      },
    });
    putCached(runtime, routeCacheRequest(hostname), response, "site_route_cache_write_error");
  }
  return { kind: "ok", route, stale: false };
});

const readCachedResponse = Effect.fn("SiteRouter.readCachedResponse")((request: Request, cache: Pick<Cache, "match">) =>
  storageCall(() => cache.match(request)).pipe(
    Effect.map((cached) => (cached?.status === 200 ? cached : undefined)),
    Effect.catch((error) => {
      console.error(JSON.stringify({ event: "site_asset_cache_read_error", message: error.message }));
      return Effect.succeed(undefined);
    }),
  ),
);

const readCachedAsset = Effect.fn("SiteRouter.readCachedAsset")(
  (request: Request, file: HostedSiteRouteFile, cache: Pick<Cache, "match">) =>
    readCachedResponse(assetCacheRequest(request, file.key), cache).pipe(
      Effect.map((cached) =>
        cached?.headers.get("Content-Length") === String(file.size) && cached.headers.has("ETag") ? cached : undefined,
      ),
    ),
);

function assetCacheRequest(request: Request, key: string): Request {
  const url = new URL(request.url);
  url.pathname = `/_openbot/asset-cache/${encodeURIComponent(key)}`;
  url.search = "";
  return new Request(url);
}

function assetResponse(
  request: Request,
  file: HostedSiteRouteFile,
  body: ReadableStream | null,
  etag: string | null,
  status = 200,
): Response {
  const headers = secureHeaders({
    "Content-Type": file.mimeType,
    "Cache-Control": file.mimeType === "text/html" ? "no-store" : "public, no-cache",
  });
  if (file.mimeType !== "text/html" && etag) headers.set("ETag", etag);
  if (status === 304 || (file.mimeType !== "text/html" && etag && requestEtagMatches(request, etag))) {
    return new Response(null, { status: 304, headers });
  }
  headers.set("Content-Length", String(file.size));
  return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
}

function requestEtagMatches(request: Request, etag: string): boolean {
  const ifNoneMatch = request.headers.get("If-None-Match");
  if (!ifNoneMatch) return false;
  const normalizedEtag = etag.replace(/^W\//u, "");
  return ifNoneMatch.split(",").some((candidate) => {
    const normalizedCandidate = candidate.trim();
    return normalizedCandidate === "*" || normalizedCandidate.replace(/^W\//u, "") === normalizedEtag;
  });
}

function assetRevalidationHeaders(request: Request, mimeType: string): Headers | null {
  if (mimeType === "text/html") return null;
  const ifNoneMatch = request.headers.get("If-None-Match");
  if (!ifNoneMatch) return null;
  return new Headers({ "If-None-Match": ifNoneMatch });
}

function hasBody(object: R2Object | R2ObjectBody): object is R2ObjectBody {
  return "body" in object;
}

const HOSTED_SITE_APEX = "openbot.site";

function apexRedirect(request: Request, env: SiteRouterEnv): Response {
  const home = accountUrl(env, "/");
  if (!home) return errorResponse(request, env, "siteNotFound");
  return new Response(null, {
    status: 302,
    headers: secureHeaders({ Location: home.toString(), "Cache-Control": "no-store" }),
  });
}

function isHostedSiteHostname(hostname: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.openbot\.site$/u.test(hostname);
}

function requestPath(pathname: string): string | null {
  try {
    const decoded = pathname
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/")
      .replace(/^\/+/, "");
    if (decoded.includes("\\") || decoded.split("/").some((segment) => segment === "." || segment === "..")) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function resolveFile(route: HostedSiteRouteManifest, path: string): HostedSiteRouteFile | "directory" | null {
  const fileAt = (key: string) => (Object.hasOwn(route.files, key) ? route.files[key] : undefined);
  if (!path) return fileAt("index.html") ?? null;
  const file = fileAt(path) ?? (path.endsWith("/") ? fileAt(`${path}index.html`) : undefined);
  if (file) return file;
  if (!path.endsWith("/") && fileAt(`${path}/index.html`)) return "directory";
  return route.spaFallback ? (fileAt("index.html") ?? null) : null;
}

const readRouteManifest = Effect.fn("SiteRouter.readRouteManifest")(function* (object: R2ObjectBody) {
  if (object.size > 64 * 1024) return null;
  return yield* storageCall(() => object.json()).pipe(
    Effect.flatMap((value) =>
      Effect.try({
        try: () => decodeHostedSiteRouteManifest(value),
        catch: () => new SiteStorageError({ message: "Invalid route manifest" }),
      }),
    ),
    Effect.catch(() => Effect.succeed(null)),
  );
});

const siteErrors = {
  tooManyRequests: {
    status: 429,
    text: "Too many requests",
    title: "Too many requests",
    detail: "This network opened too many pages. Try again in one minute.",
  },
  methodNotAllowed: {
    status: 405,
    text: "Method not allowed",
    title: "Action not allowed",
    detail: "This site only accepts page visits. Go back and open the page again.",
  },
  hostingDisabled: {
    status: 503,
    text: "Site hosting is temporarily unavailable",
    title: "Site hosting is paused",
    detail: "OpenBot sites are temporarily unavailable. Try again later.",
  },
  siteNotFound: {
    status: 404,
    text: "Site not found",
    title: "Site not found",
    detail: "No OpenBot site uses this address. Make sure that the address is correct.",
  },
  siteBlocked: {
    status: 451,
    text: "Site unavailable",
    title: "Site unavailable",
    detail: "OpenBot blocked this site. You cannot open it.",
  },
  siteFailed: {
    status: 500,
    text: "Site unavailable",
    title: "Site unavailable",
    detail: "OpenBot could not load this site. Try again in a few minutes.",
  },
  siteGone: {
    status: 410,
    text: "Site no longer available",
    title: "Site no longer available",
    detail: "The owner deleted this site, or it expired. Ask the owner for the new address.",
  },
  pageNotFound: {
    status: 404,
    text: "Page not found",
    title: "Page not found",
    detail: "This site has no page at this address. Open the home page of the site.",
  },
  reportUnavailable: {
    status: 503,
    text: "Site reports are unavailable",
    title: "Reports are unavailable",
    detail: "You cannot report this site from here now. Try again later.",
  },
} as const satisfies Record<string, { status: number; text: string; title: string; detail: string }>;

type SiteError = keyof typeof siteErrors;

function errorResponse(request: Request, env: SiteRouterEnv, error: SiteError): Response {
  const { status, text } = siteErrors[error];
  const headers = secureHeaders({
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
    Vary: "Accept",
  });
  if (!acceptsHtml(request)) return new Response(text, { status, headers });

  const nonce = crypto.randomUUID().replaceAll("-", "");
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set(
    "Content-Security-Policy",
    `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; worker-src 'none'`,
  );
  return new Response(errorPage(request, env, error, nonce), { status, headers });
}

function acceptsHtml(request: Request): boolean {
  const accept = request.headers.get("Accept");
  if (!accept) return false;
  return accept.split(",").some((range) => {
    const [type, ...params] = range.split(";").map((part) => part.trim().toLowerCase());
    if (type !== "text/html") return false;
    const quality = params.find((param) => param.startsWith("q="));
    return quality === undefined || Number(quality.slice(2)) > 0;
  });
}

const errorPageStyle = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#1a1a1a;color:#fff;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
main{width:100%;max-width:440px;padding:32px;border:1px solid rgba(255,255,255,.07);border-radius:18px;background:#212121}
.brand{margin:0 0 24px;color:#d6adf2;font-weight:600;letter-spacing:-.01em}
.meta{margin:0 0 8px;color:#979797;font-size:13px;overflow-wrap:anywhere}
h1{margin:0 0 8px;font-size:24px;line-height:1.25;letter-spacing:-.02em}
p{margin:0;color:#dcdcdc}
nav{display:flex;flex-wrap:wrap;gap:16px;margin-top:24px}
a{color:#42a0ff;text-decoration:none;font-weight:500}
a:hover,a:focus-visible{text-decoration:underline}
`;

function errorPage(request: Request, env: SiteRouterEnv, error: SiteError, nonce: string): string {
  const { status, title, detail } = siteErrors[error];
  const hostname = new URL(request.url).hostname;
  const home = accountUrl(env, "/");
  const links = [
    error === "pageNotFound" ? `<a href="/">Open the site home page</a>` : "",
    home ? `<a href="${escapeHtml(home.toString())}">Go to OpenBot</a>` : "",
  ].join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)} - OpenBot</title>
<style nonce="${nonce}">${errorPageStyle}</style>
</head>
<body>
<main>
<p class="brand">OpenBot</p>
<p class="meta">Error ${status} - ${escapeHtml(hostname)}</p>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(detail)}</p>
${links ? `<nav>${links}</nav>` : ""}
</main>
</body>
</html>
`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => `&#${character.charCodeAt(0)};`);
}

function accountUrl(env: SiteRouterEnv, path: string): URL | null {
  if (!env.ACCOUNT_ORIGIN) return null;
  try {
    const origin = new URL(env.ACCOUNT_ORIGIN);
    if (origin.protocol !== "https:" && origin.protocol !== "http:") return null;
    return new URL(path, origin.origin);
  } catch {
    return null;
  }
}

function secureHeaders(input: HeadersInit): Headers {
  const headers = new Headers(input);
  headers.set("Content-Security-Policy", "worker-src 'none'");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  return headers;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500);
}
