import { isNotFound } from "@tanstack/solid-router";
import {
  OPENBOT_X_HANDLE,
  openBotNotFoundSocialMeta,
  type PageSocialImage,
  pageSocialImageMeta,
} from "../../lib/site-metadata";
import { type MarketplaceListingCardKind, marketplaceListingImageMeta } from "../../lib/social-cards";
import {
  isMarketplaceMissingData,
  type MarketplaceHeadText,
  type MarketplaceListingHeadText,
} from "./marketplace-page-text";

const NOINDEX = { name: "robots", content: "noindex, nofollow" } as const;

function pageMeta(url: string, text: MarketplaceHeadText) {
  return [
    { title: text.title },
    { name: "description", content: text.description },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "OpenBot" },
    { property: "og:url", content: url },
    { property: "og:title", content: text.title },
    { property: "og:description", content: text.description },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:site", content: OPENBOT_X_HANDLE },
    { name: "twitter:title", content: text.title },
    { name: "twitter:description", content: text.description },
  ];
}

const MARKETPLACE_SOCIAL_IMAGE: PageSocialImage = {
  path: "/social/marketplace.jpg",
  alt: "Your kind of team. Four OpenBot agents in front of a rainbow",
};

export function marketplaceIndexHead(route: string, siteUrl: string, text: MarketplaceHeadText | undefined) {
  const url = new URL(route, siteUrl).toString();
  if (!text) return { links: [{ rel: "canonical", href: url }] };
  const image = pageSocialImageMeta(MARKETPLACE_SOCIAL_IMAGE, siteUrl);
  return {
    meta: [...pageMeta(url, text), ...image.openGraph, ...image.twitter],
    links: [{ rel: "canonical", href: url }],
  };
}

export interface MarketplaceListingHeadInput {
  kind: MarketplaceListingCardKind;
  id: string;
  path: string;
  text: MarketplaceListingHeadText;
  cardUrl: string | null | undefined;
  pending: boolean;
}

export async function marketplaceListingHead(input: MarketplaceListingHeadInput, siteUrl: string) {
  const url = new URL(input.path, siteUrl).toString();
  const { AGENT_TEMPLATE_CARD } = await import("@openbot/contracts/ipc");
  const card = marketplaceListingImageMeta(
    { kind: input.kind, id: input.id, alt: input.text.imageAlt, cardUrl: input.cardUrl },
    siteUrl,
    AGENT_TEMPLATE_CARD,
  );
  return {
    meta: [...pageMeta(url, input.text), ...(input.pending ? [NOINDEX] : []), ...card],
    links: [{ rel: "canonical", href: url }],
  };
}

export function marketplaceMissingHead(error: unknown, siteUrl: string) {
  if (!isNotFound(error)) return {};
  const data = error.data;
  const meta = [NOINDEX, ...openBotNotFoundSocialMeta(siteUrl)];
  if (!isMarketplaceMissingData(data)) return { meta };
  return { meta: [{ title: data.text.title }, ...meta] };
}

export function marketplaceListingHeaders(pending: boolean): Record<string, string> {
  if (!pending) return {};
  return { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "private, no-store" };
}
