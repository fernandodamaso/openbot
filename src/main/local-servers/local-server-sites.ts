import {
  HOSTED_SITE_HOST_ID_HEADER,
  HOSTED_SITE_HOST_TOKEN_HEADER,
  HOSTED_SITE_OPEN_END_HEADER,
  HOSTED_SITE_RELEASE_ON_FAILURE_HEADER,
  HOSTED_SITE_UPLOAD_LIMITS,
  parseBuyHostedSiteSlots,
} from "@openbot/contracts/hosted-sites";
import { isIdentifier } from "@openbot/contracts/ipc-bounded-values";
import { isLiveCreditCap } from "@openbot/contracts/live-apps";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import {
  STUDIO_EXPLORE_CATEGORIES,
  STUDIO_EXPLORE_COVER_BASE64_LIMIT,
  STUDIO_EXPLORE_COVER_MIME_TYPES,
  STUDIO_EXPLORE_DESCRIPTION_LIMIT,
  STUDIO_EXPLORE_TITLE_LIMIT,
} from "@openbot/contracts/studio-explore";
import { Schema } from "effect";
import { HOSTED_SITE_ACTIVATE_TIMEOUT_MS, HOSTED_SITE_FILE_TIMEOUT_MS } from "../hosted-site-service";
import { type LocalServerMarketplaceRequest, pickHeaders } from "../local-server-child";

const SITES_PATH = "/v1/sites/";
const SITE_PATH = /^\/v1\/sites\/[A-Za-z0-9_-]+$/u;
const LIVE_BUDGET_PATH = /^\/v1\/sites\/[A-Za-z0-9_-]+\/live-budget$/u;
const SITE_SLOTS_PATH = "/v1/sites/slots";
const UPLOAD_PATH = /^\/v1\/sites\/uploads\/([A-Za-z0-9_-]+)\/(file|activate)$/u;
const EXPLORE_APPS_PATH = "/v1/studio/explore/apps";
const EXPLORE_APP_PATH = /^\/v1\/studio\/explore\/apps\/[A-Za-z0-9_-]+$/u;
const FILE_BASE64_LENGTH = Math.ceil(HOSTED_SITE_UPLOAD_LIMITS.fileBytes / 3) * 4;

const decodeSiteUpload = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      title: Schema.String,
      description: Schema.String,
      framework: Schema.Literals(["vanilla", "astro"]),
      spaFallback: Schema.optional(Schema.Boolean),
      siteId: Schema.NullOr(Schema.String),
      files: Schema.Array(Schema.Struct({ path: Schema.String, size: Schema.Number, mimeType: Schema.String })),
    }),
  ),
);

const decodeExplorePublish = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      siteId: Schema.String,
      title: Schema.String,
      description: Schema.String,
      category: Schema.Literals(STUDIO_EXPLORE_CATEGORIES),
      allowsRemix: Schema.Boolean,
      coverBase64: Schema.optional(Schema.String),
      coverMimeType: Schema.optional(Schema.Literals(STUDIO_EXPLORE_COVER_MIME_TYPES)),
      coverAspectRatio: Schema.optional(Schema.Number),
      keepCover: Schema.optional(Schema.Boolean),
    }),
  ),
);

const decodeLiveBudget = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ liveCreditCap: Schema.Number })),
);

export interface LocalServerSiteRequest {
  path: string;
  init: RequestInit;
  timeoutMs?: number;
  startsUpload: boolean;
}

export function isLocalServerSiteUrl(url: URL): boolean {
  return (
    url.pathname.startsWith(SITES_PATH) ||
    url.pathname === EXPLORE_APPS_PATH ||
    url.pathname.startsWith(`${EXPLORE_APPS_PATH}/`)
  );
}

export function startedSiteUpload(value: unknown): string | null {
  return isDynamicRecord(value) && isString(value.uploadId) ? value.uploadId : null;
}

function siteRequest(
  request: LocalServerMarketplaceRequest,
  url: URL,
  server: { hostId: string; machineToken: string },
  uploads: ReadonlySet<string>,
): LocalServerSiteRequest | null {
  if (request.download) return null;
  const { method, body, bytes } = request;
  const serverHeaders = {
    [HOSTED_SITE_HOST_ID_HEADER]: server.hostId,
    [HOSTED_SITE_HOST_TOKEN_HEADER]: server.machineToken,
  };
  const upload = UPLOAD_PATH.exec(url.pathname);
  if (upload?.[1]) {
    if (!uploads.has(upload[1]) || body !== undefined) return null;
    if (upload[2] === "activate")
      return method === "POST" && url.search === "" && bytes === undefined
        ? {
            path: url.pathname,
            init: {
              method,
              headers: pickHeaders(request.headers, [
                "Idempotency-Key",
                HOSTED_SITE_OPEN_END_HEADER,
                HOSTED_SITE_RELEASE_ON_FAILURE_HEADER,
              ]),
            },
            timeoutMs: HOSTED_SITE_ACTIVATE_TIMEOUT_MS,
            startsUpload: false,
          }
        : null;
    const path = url.searchParams.get("path");
    if (method !== "PUT" || !path || url.searchParams.size !== 1) return null;
    if (bytes === undefined || bytes.length > FILE_BASE64_LENGTH) return null;
    const file = new Uint8Array(Buffer.from(bytes, "base64"));
    if (file.byteLength > HOSTED_SITE_UPLOAD_LIMITS.fileBytes) return null;
    return {
      path: `${url.pathname}?path=${encodeURIComponent(path)}`,
      init: {
        method,
        headers: pickHeaders(request.headers, ["Content-Type", HOSTED_SITE_RELEASE_ON_FAILURE_HEADER]),
        body: file,
      },
      timeoutMs: HOSTED_SITE_FILE_TIMEOUT_MS,
      startsUpload: false,
    };
  }
  if (url.search !== "" || bytes !== undefined) return null;
  if (url.pathname === SITES_PATH && method === "POST")
    return {
      path: SITES_PATH,
      init: {
        method,
        headers: {
          "Content-Type": "application/json",
          ...pickHeaders(request.headers, ["Idempotency-Key"]),
          ...serverHeaders,
        },
        body: JSON.stringify(decodeSiteUpload(body)),
      },
      startsUpload: true,
    };
  if (url.pathname === EXPLORE_APPS_PATH && method === "POST") {
    const parsed = decodeExplorePublish(body);
    if (
      !isIdentifier(parsed.siteId) ||
      parsed.title.length > STUDIO_EXPLORE_TITLE_LIMIT ||
      parsed.description.length > STUDIO_EXPLORE_DESCRIPTION_LIMIT ||
      (parsed.coverBase64 !== undefined && parsed.coverBase64.length > STUDIO_EXPLORE_COVER_BASE64_LIMIT) ||
      (parsed.coverAspectRatio !== undefined &&
        (!Number.isFinite(parsed.coverAspectRatio) || parsed.coverAspectRatio < 0.4 || parsed.coverAspectRatio > 3.0))
    )
      return null;
    return {
      path: EXPLORE_APPS_PATH,
      init: {
        method,
        headers: {
          "Content-Type": "application/json",
          ...serverHeaders,
        },
        body: JSON.stringify(parsed),
      },
      timeoutMs: HOSTED_SITE_ACTIVATE_TIMEOUT_MS,
      startsUpload: false,
    };
  }
  if (LIVE_BUDGET_PATH.test(url.pathname) && method === "PATCH") {
    const parsed = decodeLiveBudget(body);
    if (!isLiveCreditCap(parsed.liveCreditCap)) return null;
    return {
      path: url.pathname,
      init: {
        method,
        headers: { "Content-Type": "application/json", ...serverHeaders },
        body: JSON.stringify(parsed),
      },
      startsUpload: false,
    };
  }
  if (url.pathname === SITE_SLOTS_PATH && method === "POST") {
    const purchase = parseBuyHostedSiteSlots(JSON.parse(body ?? ""));
    return {
      path: SITE_SLOTS_PATH,
      init: {
        method,
        headers: { "Content-Type": "application/json", ...serverHeaders },
        body: JSON.stringify(purchase),
      },
      startsUpload: false,
    };
  }
  if (body !== undefined) return null;
  if (url.pathname === SITES_PATH && method === "GET")
    return { path: SITES_PATH, init: { method, headers: serverHeaders }, startsUpload: false };
  if (method === "GET" && EXPLORE_APP_PATH.test(url.pathname))
    return { path: url.pathname, init: { method, headers: serverHeaders }, startsUpload: false };
  if (method === "DELETE" && (SITE_PATH.test(url.pathname) || EXPLORE_APP_PATH.test(url.pathname)))
    return {
      path: url.pathname,
      init: { method, headers: { ...pickHeaders(request.headers, ["Idempotency-Key"]), ...serverHeaders } },
      startsUpload: false,
    };
  return null;
}

export function allowedSiteRequest(
  request: LocalServerMarketplaceRequest,
  url: URL,
  server: { hostId: string; machineToken: string },
  uploads: ReadonlySet<string>,
): LocalServerSiteRequest | null {
  try {
    return siteRequest(request, url, server, uploads);
  } catch {
    return null;
  }
}
