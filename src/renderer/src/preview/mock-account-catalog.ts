import { isSkillCategory, type MarketplaceSkillQuery } from "@openbot/contracts/ipc";
import { isOneOf } from "@openbot/contracts/runtime-values";
import {
  isStudioExploreCategory,
  isStudioExploreSort,
  parseStudioExploreRecordRemixInput,
  type StudioExploreListInput,
  studioExploreListPath,
} from "@openbot/contracts/studio-explore";
import {
  STORY_MARKETPLACE_AGENTS,
  STORY_MARKETPLACE_SKILLS,
} from "@openbot/ui/features/marketplace/marketplace-story-fixtures";
import { STORY_AGENT_TEMPLATE_DETAIL } from "./agent-template-fixtures";
import { STORY_MARKETPLACE_AGENT_DETAILS, STORY_MARKETPLACE_SKILL_DETAILS } from "./fixtures";
import { mockSkillPage } from "./mock-skills";
import { createMockStudioExplore } from "./mock-studio-explore";
import { matchesQuery } from "./mock-support";

function page<
  T extends { category?: string | undefined; featured?: boolean | undefined; verified?: boolean | undefined },
>(items: readonly T[], params: URLSearchParams, text: (item: T) => string) {
  const matches = items.filter(
    (item) =>
      matchesQuery(text(item), params.get("query") ?? undefined) &&
      (!params.has("category") || (item.category ?? "other") === params.get("category")) &&
      (params.get("featured") !== "true" || item.featured) &&
      (!params.has("verified") || (item.verified === true) === (params.get("verified") === "true")),
  );
  const start = Number(params.get("cursor") ?? 0);
  const end = start + Number(params.get("limit") ?? 50);
  return { items: matches.slice(start, end), nextCursor: end < matches.length ? String(end) : null };
}

function skillQuery(params: URLSearchParams): MarketplaceSkillQuery {
  const category = params.get("category");
  const verified = params.get("verified");
  const sort = params.get("sort");
  const limit = Number(params.get("limit"));
  return {
    query: params.get("query") ?? undefined,
    ...(isSkillCategory(category) ? { category } : {}),
    ...(params.get("featured") === "true" ? { featured: true } : {}),
    verified: verified === "true" ? true : verified === "false" ? false : undefined,
    sort: isOneOf(["installs", "updated", "name"] as const, sort) ? sort : undefined,
    cursor: params.get("cursor") ?? undefined,
    ...(limit > 0 ? { limit } : {}),
  };
}

function catalogResponse(path: string, params: URLSearchParams): Response {
  if (path === "/v1/skills/") return Response.json(mockSkillPage(STORY_MARKETPLACE_SKILLS, skillQuery(params)));
  if (path === "/v1/marketplace/agents/") {
    const { items, nextCursor } = page(
      STORY_MARKETPLACE_AGENTS,
      params,
      (agent) => `${agent.name} ${agent.title} ${agent.description} ${agent.creatorName}`,
    );
    return Response.json({ agents: items, nextCursor });
  }
  const listing = linkedListing(path);
  if (listing !== null)
    return listing ? Response.json(listing) : Response.json({ error: "not_found" }, { status: 404 });
  const [, collection, id] = /^\/v1\/(skills|marketplace\/agents|agent-templates)\/([^/]+)$/.exec(path) ?? [];
  const key = id ? decodeURIComponent(id) : "";
  const body =
    collection === "skills"
      ? STORY_MARKETPLACE_SKILL_DETAILS[key]
      : collection === "marketplace/agents"
        ? STORY_MARKETPLACE_AGENT_DETAILS[key]
        : key === STORY_AGENT_TEMPLATE_DETAIL.id
          ? STORY_AGENT_TEMPLATE_DETAIL
          : undefined;
  return body ? Response.json(body) : Response.json({ error: "not_found" }, { status: 404 });
}

function linkedListing(path: string) {
  const agentId = /^\/v1\/marketplace\/agents\/([^/]+)\/listing$/.exec(path)?.[1];
  if (agentId) return STORY_MARKETPLACE_AGENT_DETAILS[decodeURIComponent(agentId)];
  const slug = /^\/v1\/skills\/slug\/([^/]+)$/.exec(path)?.[1];
  if (slug)
    return Object.values(STORY_MARKETPLACE_SKILL_DETAILS).find((skill) => skill.slug === decodeURIComponent(slug));
  return null;
}

const EXPLORE_PATH = studioExploreListPath({});
const EXPLORE_REMIX_PATH = /^\/api\/browser\/v1\/studio\/explore\/apps\/([^/]+)\/remix$/u;

function exploreQuery(params: URLSearchParams): StudioExploreListInput {
  const category = params.get("category");
  const sort = params.get("sort");
  const limit = Number(params.get("limit"));
  return {
    query: params.get("query") ?? undefined,
    ...(isStudioExploreCategory(category) ? { category } : {}),
    ...(isStudioExploreSort(sort) ? { sort } : {}),
    cursor: params.get("cursor") ?? undefined,
    ...(limit > 0 ? { limit } : {}),
  };
}

export function mockAccountCatalogFetch(): typeof fetch {
  const explore = createMockStudioExplore({
    getAgentName: () => "Studio App",
    sites: new Map(),
    siteLimit: 5,
    usedSites: () => 0,
  });
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
    if (url.pathname === EXPLORE_PATH) {
      const list = explore.list(exploreQuery(url.searchParams));
      const items = list.items.map((app) => ({
        ...app,
        coverUrl: app.coverUrl && new URL(app.coverUrl, window.location.origin).href,
      }));
      return Response.json({ ...list, items });
    }
    const appId = EXPLORE_REMIX_PATH.exec(url.pathname)?.[1];
    if (appId) {
      const { receiptId } = await new Request(url, init).json();
      return Response.json(
        explore.recordRemix(parseStudioExploreRecordRemixInput({ appId: decodeURIComponent(appId), receiptId })),
      );
    }
    if (!url.pathname.startsWith("/v1/")) return fetch(input, init);
    return catalogResponse(url.pathname, url.searchParams);
  };
}
