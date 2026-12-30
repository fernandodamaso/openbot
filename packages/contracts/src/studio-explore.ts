import { STUDIO_SHARE_PROBLEMS, STUDIO_SHARE_URL_LIMIT, sharedAppLink } from "./game-studio";
import { isGoogleAppsRequestId } from "./google-apps-usage";
import { integerInRange, isBoundedString, isIdentifier } from "./ipc-bounded-values";
import { isLiveCreditCap } from "./live-apps";
import { isBoolean, isDynamicRecord, isNumber, isOneOf } from "./runtime-values";

const STUDIO_EXPLORE_CATALOG_PATH = "/v1/studio/explore/apps";

export const STUDIO_EXPLORE_CATEGORIES = ["games", "tools", "quizzes", "creative"] as const;
export type StudioExploreCategory = (typeof STUDIO_EXPLORE_CATEGORIES)[number];

export const STUDIO_EXPLORE_SORTS = ["trending", "remixes", "newest"] as const;
export type StudioExploreSort = (typeof STUDIO_EXPLORE_SORTS)[number];

export const STUDIO_EXPLORE_COVER_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type StudioExploreCoverMimeType = (typeof STUDIO_EXPLORE_COVER_MIME_TYPES)[number];

export const STUDIO_EXPLORE_TITLE_LIMIT = 80;
export const STUDIO_EXPLORE_DESCRIPTION_LIMIT = 280;
export const STUDIO_EXPLORE_QUERY_LIMIT = 80;
export const STUDIO_EXPLORE_CURSOR_LIMIT = 256;
export const STUDIO_EXPLORE_URL_LIMIT = 512;
export const STUDIO_EXPLORE_PAGE_LIMIT = 48;
export const STUDIO_EXPLORE_DEFAULT_LIMIT = 24;
export const STUDIO_EXPLORE_COVER_MAX_BYTES = 1_048_576;
export const STUDIO_EXPLORE_COVER_BASE64_LIMIT = 1_500_000;
export const STUDIO_EXPLORE_MIN_ASPECT = 0.55;
export const STUDIO_EXPLORE_MAX_ASPECT = 2.0;
export const STUDIO_EXPLORE_DEFAULT_ASPECT = 1.333;

export const STUDIO_EXPLORE_HOST_PROBLEMS = [...STUDIO_SHARE_PROBLEMS, "description", "cover", "credits"] as const;
export type StudioExploreHostProblem = (typeof STUDIO_EXPLORE_HOST_PROBLEMS)[number];

export interface StudioSharedSiteStatus {
  agentId: string;
  url: string;
  current: boolean;
  public: boolean;
  live: boolean;
  liveCreditCap: number;
  liveCreditsUsed?: number | undefined;
}

export interface StudioExploreApp {
  id: string;
  siteId: string;
  url: string;
  title: string;
  description: string;
  category: StudioExploreCategory;
  coverUrl: string | null;
  coverAspectRatio: number;
  allowsRemix: boolean;
  remixes: number;
  featured: boolean;
  spotlightRank: number | null;
  creatorName: string;
  publishedAt: string;
  updatedAt: string;
  owned?: boolean | undefined;
}

export interface StudioExploreListInput {
  query?: string | undefined;
  category?: StudioExploreCategory | undefined;
  sort?: StudioExploreSort | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

export interface StudioExploreListResult {
  items: StudioExploreApp[];
  nextCursor: string | null;
  total: number;
}

export interface StudioExploreRecordRemixInput {
  appId: string;
  receiptId: string;
}

export interface StudioExploreRecordRemixResult {
  ok: boolean;
  remixes?: number | undefined;
}

export type StudioExploreHostInput =
  | { kind: "status"; agentId: string }
  | { kind: "statuses"; agentId: string }
  | { kind: "liveBudget"; agentId: string; liveCreditCap: number }
  | { kind: "buySiteSlot"; agentId: string; requestId: string; slots?: number }
  | {
      kind: "publish";
      agentId: string;
      title?: string;
      description: string;
      category: StudioExploreCategory;
      allowsRemix: boolean;
      coverBase64?: string;
      coverMimeType?: StudioExploreCoverMimeType;
      coverAspectRatio?: number;
      keepCover?: boolean;
    }
  | { kind: "unpublish"; agentId: string };

export type StudioExploreHostResult =
  | {
      kind: "published";
      appId: string;
      url: string;
      title: string;
      description: string;
      category: StudioExploreCategory;
      coverUrl: string | null;
      coverAspectRatio: number;
      allowsRemix: boolean;
      remixes: number;
      featured: boolean;
      expiresAt: number;
      current: boolean;
      updatedAt: string;
      live?: boolean | undefined;
      liveCreditCap?: number | undefined;
      liveCreditsUsed?: number | undefined;
    }
  | {
      kind: "unlisted";
      live?: boolean | undefined;
      liveCreditCap?: number | undefined;
      liveCreditsUsed?: number | undefined;
    }
  | {
      kind: "liveBudget";
      liveCreditCap: number;
      liveCreditsUsed?: number | undefined;
    }
  | {
      kind: "slotAdded";
      addedSlots: number;
      extraSlots: number;
      creditsCharged: number;
    }
  | {
      kind: "statuses";
      items: StudioSharedSiteStatus[];
    }
  | { kind: "refused"; problem: StudioExploreHostProblem }
  | { kind: "unavailable" };

export function isStudioExploreCategory(value: unknown): value is StudioExploreCategory {
  return isOneOf(STUDIO_EXPLORE_CATEGORIES, value);
}

export function isStudioExploreSort(value: unknown): value is StudioExploreSort {
  return isOneOf(STUDIO_EXPLORE_SORTS, value);
}

export function clampExploreAspectRatio(value: unknown): number {
  if (!isNumber(value) || !Number.isFinite(value)) return STUDIO_EXPLORE_DEFAULT_ASPECT;
  return Math.min(STUDIO_EXPLORE_MAX_ASPECT, Math.max(STUDIO_EXPLORE_MIN_ASPECT, Math.round(value * 1000) / 1000));
}

function isAspectRatio(value: unknown): value is number {
  return isNumber(value) && Number.isFinite(value) && value >= 0.4 && value <= 3.0;
}

function isExploreMediaUrl(value: unknown): value is string {
  if (!isBoundedString(value, STUDIO_EXPLORE_URL_LIMIT) || !value.length) return false;
  if (value.startsWith("/v1/")) return true;
  const url = URL.parse(value);
  if (!url) return false;
  if (url.protocol === "https:") return true;
  return (
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname.endsWith(".openbot.localhost"))
  );
}

function isExploreAppUrl(value: unknown): value is string {
  return isBoundedString(value, STUDIO_SHARE_URL_LIMIT) && sharedAppLink(value, true) !== null;
}

export function isStudioExploreApp(value: unknown): value is StudioExploreApp {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isIdentifier(value.siteId) &&
    isExploreAppUrl(value.url) &&
    isBoundedString(value.title, STUDIO_EXPLORE_TITLE_LIMIT) &&
    value.title.length > 0 &&
    isBoundedString(value.description, STUDIO_EXPLORE_DESCRIPTION_LIMIT) &&
    isStudioExploreCategory(value.category) &&
    (value.coverUrl === null || isExploreMediaUrl(value.coverUrl)) &&
    isAspectRatio(value.coverAspectRatio) &&
    isBoolean(value.allowsRemix) &&
    integerInRange(value.remixes, 0, Number.MAX_SAFE_INTEGER) &&
    isBoolean(value.featured) &&
    (value.spotlightRank === null || integerInRange(value.spotlightRank, 0, 100)) &&
    isBoundedString(value.creatorName, 120) &&
    isBoundedString(value.publishedAt, 64) &&
    isBoundedString(value.updatedAt, 64) &&
    (value.owned === undefined || isBoolean(value.owned))
  );
}

export function isStudioExploreListResult(value: unknown): value is StudioExploreListResult {
  return (
    isDynamicRecord(value) &&
    Array.isArray(value.items) &&
    value.items.length <= STUDIO_EXPLORE_PAGE_LIMIT &&
    value.items.every(isStudioExploreApp) &&
    (value.nextCursor === null || isBoundedString(value.nextCursor, STUDIO_EXPLORE_CURSOR_LIMIT)) &&
    integerInRange(value.total, 0, Number.MAX_SAFE_INTEGER)
  );
}

export function readStudioExploreList(value: unknown): StudioExploreListResult | null {
  if (!isDynamicRecord(value) || !Array.isArray(value.items)) return null;
  const list = { ...value, items: value.items.filter(isStudioExploreApp) };
  return isStudioExploreListResult(list) ? list : null;
}

export function parseStudioExploreListInput(value: unknown): StudioExploreListInput {
  if (value === undefined) return {};
  if (!isDynamicRecord(value)) throw new Error("Invalid App Studio explore query.");
  const { query, category, sort, cursor, limit } = value;
  if (query !== undefined && !isBoundedString(query, STUDIO_EXPLORE_QUERY_LIMIT))
    throw new Error("Invalid App Studio explore query.");
  if (category !== undefined && !isStudioExploreCategory(category))
    throw new Error("Invalid App Studio explore category.");
  if (sort !== undefined && !isStudioExploreSort(sort)) throw new Error("Invalid App Studio explore sort.");
  if (cursor !== undefined && !isBoundedString(cursor, STUDIO_EXPLORE_CURSOR_LIMIT))
    throw new Error("Invalid App Studio explore cursor.");
  if (limit !== undefined && !integerInRange(limit, 1, STUDIO_EXPLORE_PAGE_LIMIT))
    throw new Error("Invalid App Studio explore limit.");
  return {
    ...(query !== undefined ? { query } : {}),
    ...(category !== undefined ? { category } : {}),
    ...(sort !== undefined ? { sort } : {}),
    ...(cursor !== undefined ? { cursor } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

export function studioExploreListPath(input: StudioExploreListInput): string {
  const params = new URLSearchParams();
  const query = input.query?.trim();
  if (query) params.set("query", query);
  if (input.category) params.set("category", input.category);
  if (input.sort) params.set("sort", input.sort);
  if (input.cursor) params.set("cursor", input.cursor);
  if (input.limit !== undefined) params.set("limit", String(input.limit));
  const search = params.toString();
  return search ? `${STUDIO_EXPLORE_CATALOG_PATH}?${search}` : STUDIO_EXPLORE_CATALOG_PATH;
}

export function studioExploreRemixPath(appId: string): string {
  return `${STUDIO_EXPLORE_CATALOG_PATH}/${encodeURIComponent(appId)}/remix`;
}

export function parseStudioExploreRecordRemixInput(value: unknown): StudioExploreRecordRemixInput {
  if (isDynamicRecord(value) && isIdentifier(value.appId) && isIdentifier(value.receiptId))
    return { appId: value.appId, receiptId: value.receiptId };
  throw new Error("Invalid App Studio remix receipt.");
}

export function isStudioExploreRecordRemixResult(value: unknown): value is StudioExploreRecordRemixResult {
  return (
    isDynamicRecord(value) &&
    isBoolean(value.ok) &&
    (value.remixes === undefined || integerInRange(value.remixes, 0, Number.MAX_SAFE_INTEGER))
  );
}

export function parseStudioExploreHostInput(value: unknown): StudioExploreHostInput {
  if (!isDynamicRecord(value) || !isIdentifier(value.agentId))
    throw new Error("Invalid App Studio explore host request.");
  const { kind, agentId } = value;
  if (kind === "status" || kind === "statuses" || kind === "unpublish") return { kind, agentId };
  if (kind === "liveBudget" && isLiveCreditCap(value.liveCreditCap)) {
    return { kind, agentId, liveCreditCap: value.liveCreditCap };
  }
  if (kind === "buySiteSlot") {
    const { slots, requestId } = value;
    if (isGoogleAppsRequestId(requestId) && (slots === undefined || integerInRange(slots, 1, 50))) {
      return { kind, agentId, requestId, ...(slots !== undefined ? { slots } : {}) };
    }
  }
  if (kind === "publish") {
    const { title, description, category, allowsRemix, coverBase64, coverMimeType, coverAspectRatio, keepCover } =
      value;
    if (
      (title === undefined || isBoundedString(title, STUDIO_EXPLORE_TITLE_LIMIT)) &&
      isBoundedString(description, STUDIO_EXPLORE_DESCRIPTION_LIMIT) &&
      isStudioExploreCategory(category) &&
      isBoolean(allowsRemix) &&
      (coverBase64 === undefined || isBoundedString(coverBase64, STUDIO_EXPLORE_COVER_BASE64_LIMIT)) &&
      (coverMimeType === undefined || isOneOf(STUDIO_EXPLORE_COVER_MIME_TYPES, coverMimeType)) &&
      (coverAspectRatio === undefined || isAspectRatio(coverAspectRatio)) &&
      (keepCover === undefined || isBoolean(keepCover))
    ) {
      return {
        kind,
        agentId,
        ...(title !== undefined ? { title } : {}),
        description,
        category,
        allowsRemix,
        ...(coverBase64 !== undefined ? { coverBase64 } : {}),
        ...(coverMimeType !== undefined ? { coverMimeType } : {}),
        ...(coverAspectRatio !== undefined ? { coverAspectRatio } : {}),
        ...(keepCover !== undefined ? { keepCover } : {}),
      };
    }
  }
  throw new Error("Invalid App Studio explore host request.");
}

function isOptionalCount(value: unknown): boolean {
  return value === undefined || integerInRange(value, 0, Number.MAX_SAFE_INTEGER);
}

function isStudioSharedSiteStatus(value: unknown): value is StudioSharedSiteStatus {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.agentId) &&
    isExploreAppUrl(value.url) &&
    isBoolean(value.current) &&
    isBoolean(value.public) &&
    isBoolean(value.live) &&
    isLiveCreditCap(value.liveCreditCap) &&
    isOptionalCount(value.liveCreditsUsed)
  );
}

export function isStudioExploreHostResult(value: unknown): value is StudioExploreHostResult {
  if (!isDynamicRecord(value)) return false;
  if (value.kind === "published")
    return (
      isIdentifier(value.appId) &&
      isExploreAppUrl(value.url) &&
      isBoundedString(value.title, STUDIO_EXPLORE_TITLE_LIMIT) &&
      isBoundedString(value.description, STUDIO_EXPLORE_DESCRIPTION_LIMIT) &&
      isStudioExploreCategory(value.category) &&
      (value.coverUrl === null || isExploreMediaUrl(value.coverUrl)) &&
      isAspectRatio(value.coverAspectRatio) &&
      isBoolean(value.allowsRemix) &&
      integerInRange(value.remixes, 0, Number.MAX_SAFE_INTEGER) &&
      isBoolean(value.featured) &&
      integerInRange(value.expiresAt, 0, 8_640_000_000_000_000) &&
      isBoolean(value.current) &&
      isBoundedString(value.updatedAt, 64) &&
      (value.live === undefined || isBoolean(value.live)) &&
      (value.liveCreditCap === undefined || isLiveCreditCap(value.liveCreditCap)) &&
      isOptionalCount(value.liveCreditsUsed)
    );
  if (value.kind === "unlisted")
    return (
      (value.live === undefined || isBoolean(value.live)) &&
      (value.liveCreditCap === undefined || isLiveCreditCap(value.liveCreditCap)) &&
      isOptionalCount(value.liveCreditsUsed)
    );
  if (value.kind === "liveBudget")
    return isLiveCreditCap(value.liveCreditCap) && isOptionalCount(value.liveCreditsUsed);
  if (value.kind === "slotAdded")
    return (
      integerInRange(value.addedSlots, 1, 50) &&
      integerInRange(value.extraSlots, 1, 300) &&
      integerInRange(value.creditsCharged, 1, 10_000)
    );
  if (value.kind === "statuses")
    return Array.isArray(value.items) && value.items.length <= 300 && value.items.every(isStudioSharedSiteStatus);
  if (value.kind === "refused") return isOneOf(STUDIO_EXPLORE_HOST_PROBLEMS, value.problem);
  return value.kind === "unavailable";
}
