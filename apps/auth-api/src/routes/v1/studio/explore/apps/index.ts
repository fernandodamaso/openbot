import { integerInRange } from "@openbot/contracts/ipc-bounded-values";
import { type DynamicRecord, isBoolean, isNumber, isString } from "@openbot/contracts/runtime-values";
import {
  isStudioExploreCategory,
  isStudioExploreSort,
  STUDIO_EXPLORE_COVER_BASE64_LIMIT,
  STUDIO_EXPLORE_COVER_MAX_BYTES,
  STUDIO_EXPLORE_DEFAULT_LIMIT,
  STUDIO_EXPLORE_PAGE_LIMIT,
} from "@openbot/contracts/studio-explore";
import { createFileRoute } from "@tanstack/solid-router";
import { Effect } from "effect";
import { runApiResponse } from "../../../../../server/effect-runtime";
import { readJsonObject } from "../../../../../server/json-body";
import {
  apiError,
  enforceMarketplaceMutationRateLimit,
  json,
  publicMarketplaceJson,
  requestOptionalHostId,
  requestStudioExplore,
  requestUser,
  studioExploreErrorResponse,
} from "../../../../../server/request-auth";
import {
  type StudioExploreCoverUpload,
  StudioExploreError,
  type StudioExplorePublishInput,
} from "../../../../../server/studio-explore";

const PUBLISH_BODY_LIMIT = 2 * 1024 * 1024;

export const Route = createFileRoute("/v1/studio/explore/apps/")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runApiResponse(
          Effect.gen(function* () {
            const url = new URL(request.url);
            const category = url.searchParams.get("category") ?? undefined;
            if (category !== undefined && !isStudioExploreCategory(category)) {
              return apiError(400, "invalid_category", "Unknown explore category.");
            }
            const sort = url.searchParams.get("sort") ?? undefined;
            if (sort !== undefined && !isStudioExploreSort(sort)) {
              return apiError(400, "invalid_sort", "Unknown explore sort order.");
            }
            const limitParam = url.searchParams.get("limit");
            let limit = STUDIO_EXPLORE_DEFAULT_LIMIT;
            if (limitParam !== null) {
              const parsed = Number(limitParam);
              if (!integerInRange(parsed, 1, STUDIO_EXPLORE_PAGE_LIMIT)) {
                return apiError(
                  400,
                  "invalid_limit",
                  `The page limit must be an integer from 1 to ${STUDIO_EXPLORE_PAGE_LIMIT}.`,
                );
              }
              limit = parsed;
            }
            const user = yield* requestUser(request);
            const result = yield* requestStudioExplore().list(
              {
                ...(url.searchParams.get("query") !== null
                  ? { query: url.searchParams.get("query") ?? undefined }
                  : {}),
                ...(category !== undefined ? { category } : {}),
                ...(sort !== undefined ? { sort } : {}),
                ...(url.searchParams.get("cursor") !== null
                  ? { cursor: url.searchParams.get("cursor") ?? undefined }
                  : {}),
                limit,
              },
              user?.id,
            );
            return user ? json(result) : publicMarketplaceJson(result);
          }),
          studioExploreErrorResponse,
        ),
      POST: ({ request }) =>
        runApiResponse(
          Effect.gen(function* () {
            const user = yield* requestUser(request);
            if (!user) return apiError(401, "unauthorized", "Sign in is required.");
            const serverId = yield* requestOptionalHostId(request);
            yield* enforceMarketplaceMutationRateLimit("upload", user.id);

            const body = yield* readJsonObject(request, PUBLISH_BODY_LIMIT);
            const cover =
              body.coverBase64 === undefined ? null : decodeCoverBase64(body.coverBase64, body.coverMimeType);
            const input = parsePublishMetadata(body, serverId);
            const published = yield* requestStudioExplore().publish(user.id, input, cover);
            return json(published, 201);
          }),
          studioExploreErrorResponse,
        ),
    },
  },
});

function parsePublishMetadata(raw: DynamicRecord, serverId: string | undefined): StudioExplorePublishInput {
  if (!isString(raw.siteId)) {
    throw new StudioExploreError(400, "invalid_site_id", "A hosted site ID is required.");
  }
  if (!isString(raw.title)) {
    throw new StudioExploreError(400, "invalid_title", "A title is required.");
  }
  if (!isString(raw.description)) {
    throw new StudioExploreError(400, "invalid_description", "A description is required.");
  }
  if (!isStudioExploreCategory(raw.category)) {
    throw new StudioExploreError(400, "invalid_category", "Unknown explore category.");
  }
  if (!isBoolean(raw.allowsRemix)) {
    throw new StudioExploreError(400, "invalid_allows_remix", "Choose whether remixing is allowed.");
  }
  if (raw.coverAspectRatio !== undefined && !isNumber(raw.coverAspectRatio)) {
    throw new StudioExploreError(400, "invalid_aspect_ratio", "Invalid cover aspect ratio.");
  }
  if (raw.keepCover !== undefined && !isBoolean(raw.keepCover)) {
    throw new StudioExploreError(400, "invalid_keep_cover", "Invalid keepCover value.");
  }
  return {
    siteId: raw.siteId,
    title: raw.title,
    description: raw.description,
    category: raw.category,
    allowsRemix: raw.allowsRemix,
    ...(raw.coverAspectRatio !== undefined ? { coverAspectRatio: raw.coverAspectRatio } : {}),
    ...(raw.keepCover !== undefined ? { keepCover: raw.keepCover } : {}),
    ...(serverId !== undefined ? { serverId } : {}),
  };
}

function decodeCoverBase64(base64Value: unknown, mimeTypeValue: unknown): StudioExploreCoverUpload {
  if (!isString(base64Value) || base64Value.length === 0 || base64Value.length > STUDIO_EXPLORE_COVER_BASE64_LIMIT) {
    throw new StudioExploreError(400, "invalid_cover", "The cover image is invalid.");
  }
  if (!isString(mimeTypeValue)) {
    throw new StudioExploreError(400, "invalid_cover", "A cover MIME type is required.");
  }
  let binary: string;
  try {
    binary = atob(base64Value);
  } catch {
    throw new StudioExploreError(400, "invalid_cover", "The cover image encoding is invalid.");
  }
  if (binary.length === 0 || binary.length > STUDIO_EXPLORE_COVER_MAX_BYTES) {
    throw new StudioExploreError(400, "invalid_cover", "Choose a valid cover image under 1 MB.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return { bytes, mimeType: mimeTypeValue };
}
