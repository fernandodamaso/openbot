import { STUDIO_SHARE_URL_LIMIT } from "../game-studio";
import {
  STUDIO_EXPLORE_CATEGORIES,
  STUDIO_EXPLORE_COVER_BASE64_LIMIT,
  STUDIO_EXPLORE_COVER_MIME_TYPES,
  STUDIO_EXPLORE_DESCRIPTION_LIMIT,
  STUDIO_EXPLORE_HOST_PROBLEMS,
  STUDIO_EXPLORE_TITLE_LIMIT,
  STUDIO_EXPLORE_URL_LIMIT,
} from "../studio-explore";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  count,
  fields,
  identifier,
  list,
  nullable,
  oneOf,
  string,
  variant,
} from "./admin-wire";

export const STUDIO_EXPLORE_CAPABILITY = "studio-explore-v1";
export const STUDIO_EXPLORE_ROUTE = "/v1/studio-explore";

const aspectRatio: AdminDecoder = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0.4 || value > 3.0)
    throw new Error("Invalid aspect ratio.");
  return value;
};

export const STUDIO_EXPLORE_CODEC = adminRoute(
  variant({
    status: fields({ kind: oneOf("status"), agentId: identifier }),
    statuses: fields({ kind: oneOf("statuses"), agentId: identifier }),
    unpublish: fields({ kind: oneOf("unpublish"), agentId: identifier }),
    liveBudget: fields({ kind: oneOf("liveBudget"), agentId: identifier, liveCreditCap: count }),
    buySiteSlot: fields({ kind: oneOf("buySiteSlot"), agentId: identifier, requestId: identifier }, { slots: count }),
    publish: fields(
      {
        kind: oneOf("publish"),
        agentId: identifier,
        description: string(STUDIO_EXPLORE_DESCRIPTION_LIMIT),
        category: oneOf(...STUDIO_EXPLORE_CATEGORIES),
        allowsRemix: boolean,
      },
      {
        title: string(STUDIO_EXPLORE_TITLE_LIMIT),
        coverBase64: string(STUDIO_EXPLORE_COVER_BASE64_LIMIT),
        coverMimeType: oneOf(...STUDIO_EXPLORE_COVER_MIME_TYPES),
        coverAspectRatio: aspectRatio,
        keepCover: boolean,
      },
    ),
  }),
  variant({
    published: fields(
      {
        kind: oneOf("published"),
        appId: identifier,
        url: string(STUDIO_SHARE_URL_LIMIT),
        title: string(STUDIO_EXPLORE_TITLE_LIMIT),
        description: string(STUDIO_EXPLORE_DESCRIPTION_LIMIT),
        category: oneOf(...STUDIO_EXPLORE_CATEGORIES),
        coverUrl: nullable(string(STUDIO_EXPLORE_URL_LIMIT)),
        coverAspectRatio: aspectRatio,
        allowsRemix: boolean,
        remixes: count,
        featured: boolean,
        expiresAt: count,
        current: boolean,
        updatedAt: string(64),
      },
      {
        live: boolean,
        liveCreditCap: count,
        liveCreditsUsed: count,
      },
    ),
    unlisted: fields({ kind: oneOf("unlisted") }, { live: boolean, liveCreditCap: count, liveCreditsUsed: count }),
    liveBudget: fields({ kind: oneOf("liveBudget"), liveCreditCap: count }, { liveCreditsUsed: count }),
    slotAdded: fields({ kind: oneOf("slotAdded"), addedSlots: count, extraSlots: count, creditsCharged: count }),
    statuses: fields({
      kind: oneOf("statuses"),
      items: list(
        fields(
          {
            agentId: identifier,
            url: string(STUDIO_SHARE_URL_LIMIT),
            current: boolean,
            public: boolean,
            live: boolean,
            liveCreditCap: count,
          },
          { liveCreditsUsed: count },
        ),
        300,
      ),
    }),
    refused: fields({ kind: oneOf("refused"), problem: oneOf(...STUDIO_EXPLORE_HOST_PROBLEMS) }),
    unavailable: fields({ kind: oneOf("unavailable") }),
  }),
);
