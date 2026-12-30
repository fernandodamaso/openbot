import { HOSTED_SITE_EXTRA_SLOT_CREDITS } from "@openbot/contracts/hosted-sites";
import {
  clampExploreAspectRatio,
  STUDIO_EXPLORE_DEFAULT_ASPECT,
  STUDIO_EXPLORE_DEFAULT_LIMIT,
  type StudioExploreApp,
  type StudioExploreHostInput,
  type StudioExploreHostResult,
  type StudioExploreListInput,
  type StudioExploreListResult,
  type StudioExploreRecordRemixInput,
  type StudioExploreRecordRemixResult,
} from "@openbot/contracts/studio-explore";
import onboardingChecklistCover from "./studio-templates/onboarding-checklist.webp";
import pureCircleCover from "./studio-templates/pure-circle.webp";
import signalLineCover from "./studio-templates/signal-line.webp";

const SAMPLES = [
  {
    slug: "signal-line",
    title: "Signal Line",
    description: "Build a small metro network and keep the trains on time.",
    category: "games",
    coverUrl: signalLineCover,
    coverAspectRatio: 1.45,
  },
  {
    slug: "pure-circle",
    title: "Pure Circle",
    description: "Draw one circle by hand and see how close to perfect it is.",
    category: "creative",
    coverUrl: pureCircleCover,
    coverAspectRatio: 1,
  },
  {
    slug: "onboarding-checklist",
    title: "First-Week Onboarding",
    description: "A checklist for new hires with Day 1, Week 1 and Month 1.",
    category: "tools",
    coverUrl: onboardingChecklistCover,
    coverAspectRatio: 0.78,
  },
] as const;
const PREVIEW_APP_COUNT = 15;

function initialExploreApps(): StudioExploreApp[] {
  const now = Date.now();
  return Array.from({ length: PREVIEW_APP_COUNT }, (_, index) => {
    const { slug, title, ...sample } = SAMPLES[index % SAMPLES.length] ?? SAMPLES[0];
    const edition = Math.floor(index / SAMPLES.length) + 1;
    const publishedAt = new Date(now - (index + 1) * 86_400_000).toISOString();
    return {
      ...sample,
      id: `openbot-explore-${slug}-${edition}`,
      siteId: `openbot-explore-site-${slug}-${edition}`,
      url: `https://${slug}-${edition}.openbot.site/`,
      title: edition === 1 ? title : `${title} ${edition}`,
      allowsRemix: true,
      remixes: 0,
      featured: index < 2,
      spotlightRank: index < 2 ? index + 1 : null,
      creatorName: "OpenBot",
      publishedAt,
      updatedAt: publishedAt,
    };
  });
}

export interface MockSharedSite {
  url: string;
  current: boolean;
  live: boolean;
  liveCreditCap: number;
  liveCreditsUsed: number;
}

export function createMockStudioExplore(options: {
  getAgentName: (agentId: string) => string;
  sites: Map<string, MockSharedSite>;
  siteLimit: number;
  usedSites: () => number;
}) {
  let siteLimit = options.siteLimit;
  const isFull = (agentId: string) => !options.sites.has(agentId) && options.usedSites() >= siteLimit;
  const usage = (agentId: string) => {
    const site = options.sites.get(agentId);
    return {
      live: site?.live ?? false,
      liveCreditCap: site?.liveCreditCap ?? 0,
      liveCreditsUsed: site?.liveCreditsUsed ?? 0,
    };
  };
  const catalog = initialExploreApps();
  const byAgent = new Map<string, string>();
  const remixReceipts = new Set<string>();
  const stopAgent = (agentId: string) => {
    const existingId = byAgent.get(agentId);
    if (!existingId) return;
    byAgent.delete(agentId);
    const index = catalog.findIndex((item) => item.id === existingId);
    if (index >= 0) catalog.splice(index, 1);
  };
  const addSlots = (slots: number) => {
    siteLimit += slots;
    return { addedSlots: slots, extraSlots: slots, creditsCharged: slots * HOSTED_SITE_EXTRA_SLOT_CREDITS };
  };
  const publishedResult = (app: StudioExploreApp, agentId: string): StudioExploreHostResult => ({
    kind: "published",
    appId: app.id,
    url: app.url,
    title: app.title,
    description: app.description,
    category: app.category,
    coverUrl: app.coverUrl,
    coverAspectRatio: app.coverAspectRatio,
    allowsRemix: app.allowsRemix,
    remixes: app.remixes,
    featured: app.featured,
    expiresAt: 0,
    current: options.sites.get(agentId)?.current ?? true,
    updatedAt: app.updatedAt,
    ...usage(agentId),
  });

  return {
    list(input?: StudioExploreListInput): StudioExploreListResult {
      const query = input?.query?.trim().toLowerCase() ?? "";
      const category = input?.category;
      const sort = input?.sort ?? "trending";
      const limit = input?.limit ?? STUDIO_EXPLORE_DEFAULT_LIMIT;
      let items = catalog.filter((app) => {
        if (category && app.category !== category) return false;
        if (
          query &&
          !app.title.toLowerCase().includes(query) &&
          !app.description.toLowerCase().includes(query) &&
          !app.creatorName.toLowerCase().includes(query)
        )
          return false;
        return true;
      });
      if (sort === "remixes") {
        items = [...items].sort((a, b) => b.remixes - a.remixes || b.updatedAt.localeCompare(a.updatedAt));
      } else if (sort === "newest") {
        items = [...items].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
      } else {
        items = [...items].sort(
          (a, b) =>
            Number(b.featured) - Number(a.featured) ||
            (a.spotlightRank ?? 999) - (b.spotlightRank ?? 999) ||
            b.remixes - a.remixes,
        );
      }
      const offset = input?.cursor ? Number.parseInt(input.cursor, 10) || 0 : 0;
      const page = items.slice(offset, offset + limit);
      const nextCursor = offset + limit < items.length ? String(offset + limit) : null;
      return { items: page.map((item) => ({ ...item })), nextCursor, total: items.length };
    },
    recordRemix(input: StudioExploreRecordRemixInput): StudioExploreRecordRemixResult {
      const app = catalog.find((item) => item.id === input.appId);
      if (!app) return { ok: false };
      if (!remixReceipts.has(input.receiptId)) {
        remixReceipts.add(input.receiptId);
        app.remixes += 1;
      }
      return { ok: true, remixes: app.remixes };
    },
    host(input: StudioExploreHostInput): StudioExploreHostResult {
      const existingId = byAgent.get(input.agentId);
      const existing = existingId ? catalog.find((item) => item.id === existingId) : undefined;
      if (input.kind === "statuses") {
        return {
          kind: "statuses",
          items: [...options.sites].map(([agentId, site]) => ({
            agentId,
            url: site.url,
            current: site.current,
            public: byAgent.has(agentId),
            live: site.live,
            liveCreditCap: site.liveCreditCap,
            liveCreditsUsed: site.liveCreditsUsed,
          })),
        };
      }
      if (input.kind === "liveBudget") {
        const site = options.sites.get(input.agentId);
        if (!site) return { kind: "unavailable" };
        site.liveCreditCap = input.liveCreditCap;
        return {
          kind: "liveBudget",
          liveCreditCap: site.liveCreditCap,
          liveCreditsUsed: site.liveCreditsUsed,
        };
      }
      if (input.kind === "buySiteSlot") {
        const added = input.slots ?? 1;
        return { kind: "slotAdded", ...addSlots(added) };
      }
      if (input.kind === "status") {
        if (!existing) return { kind: "unlisted", ...usage(input.agentId) };
        return publishedResult(existing, input.agentId);
      }
      if (input.kind === "unpublish") {
        stopAgent(input.agentId);
        return { kind: "unlisted", ...usage(input.agentId) };
      }
      const description = input.description.trim();
      if (!description) return { kind: "refused", problem: "description" };
      const now = new Date().toISOString();
      const title = input.title?.trim() || options.getAgentName(input.agentId);
      const slug = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, "-")
        .replace(/^-|-$/gu, "")
        .slice(0, 24);
      if (isFull(input.agentId)) return { kind: "refused", problem: "limit" };
      const shared = options.sites.get(input.agentId);
      const url = shared?.url ?? existing?.url ?? `https://${slug || "studio-app"}-4f2a.openbot.site/`;
      const coverUrl =
        input.coverBase64 && input.coverMimeType
          ? `data:${input.coverMimeType};base64,${input.coverBase64}`
          : input.keepCover === false
            ? null
            : (existing?.coverUrl ?? null);
      const aspectRatio =
        input.coverAspectRatio !== undefined
          ? clampExploreAspectRatio(input.coverAspectRatio)
          : (existing?.coverAspectRatio ?? STUDIO_EXPLORE_DEFAULT_ASPECT);
      options.sites.set(input.agentId, {
        url,
        current: true,
        live: shared?.live ?? true,
        liveCreditCap: shared?.liveCreditCap ?? 0,
        liveCreditsUsed: shared?.liveCreditsUsed ?? 0,
      });
      if (existing) {
        existing.title = title;
        existing.description = description;
        existing.category = input.category;
        existing.allowsRemix = input.allowsRemix;
        existing.coverUrl = coverUrl;
        existing.coverAspectRatio = aspectRatio;
        existing.updatedAt = now;
        return publishedResult(existing, input.agentId);
      }
      const created: StudioExploreApp = {
        id: `explore-${input.agentId}`,
        siteId: `site-${input.agentId}`,
        url,
        title,
        description,
        category: input.category,
        coverUrl,
        coverAspectRatio: aspectRatio,
        allowsRemix: input.allowsRemix,
        remixes: 0,
        featured: false,
        spotlightRank: null,
        creatorName: "You",
        publishedAt: now,
        updatedAt: now,
        owned: true,
      };
      catalog.unshift(created);
      byAgent.set(input.agentId, created.id);
      return publishedResult(created, input.agentId);
    },
    isFull,
    stopAgent,
    limit: () => siteLimit,
    addSlots,
  };
}
