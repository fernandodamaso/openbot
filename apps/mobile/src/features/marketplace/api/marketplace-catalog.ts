import type {
  MarketplaceAgentDetail,
  MarketplaceAgentPage,
  MarketplaceAgentQuery,
  MarketplaceSkillDetail,
  MarketplaceSkillPage,
  MarketplaceSkillQuery,
} from "@openbot/contracts/ipc";
import type { PluginCatalog } from "@openbot/contracts/plugin-catalog";
import { runTeamEffect } from "@openbot/team-client";
import { createMarketplaceCatalog, type MarketplaceCatalog } from "@openbot/team-client/marketplace-catalog";
import { fetch } from "@/features/support/model/logged-fetch";
import { withRequestTimeout } from "@/shared/lib/request-timeout";

export const MARKETPLACE_PAGE_SIZE = 50;

function catalogFor(apiUrl: string): MarketplaceCatalog {
  return createMarketplaceCatalog((input, init) =>
    withRequestTimeout(
      (signal) => fetch(new URL(String(input), apiUrl).toString(), { headers: { accept: "application/json" }, signal }),
      init?.signal,
    ),
  );
}

export function catalogImageUrl(apiUrl: string, url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const resolved = new URL(url, apiUrl);
    return resolved.protocol === "https:" || resolved.origin === new URL(apiUrl).origin ? resolved.toString() : null;
  } catch {
    return null;
  }
}

export function pluginIconUrl(apiUrl: string, slug: string, appId: string): string {
  const url = new URL(`/plugins/icon/${encodeURIComponent(slug)}`, apiUrl);
  url.searchParams.set("app", appId);
  return url.toString();
}

export function listMarketplaceAgents(
  apiUrl: string,
  query: MarketplaceAgentQuery,
  signal?: AbortSignal,
): Promise<MarketplaceAgentPage> {
  return runTeamEffect(catalogFor(apiUrl).agents.list(query), signal);
}

export function listMarketplaceSkills(
  apiUrl: string,
  query: MarketplaceSkillQuery,
  signal?: AbortSignal,
): Promise<MarketplaceSkillPage> {
  return runTeamEffect(catalogFor(apiUrl).skills.list(query), signal);
}

export function loadMarketplaceAgent(
  apiUrl: string,
  listingId: string,
  signal?: AbortSignal,
): Promise<MarketplaceAgentDetail> {
  return runTeamEffect(catalogFor(apiUrl).agents.get(listingId), signal);
}

export function loadMarketplaceSkill(
  apiUrl: string,
  skillId: string,
  signal?: AbortSignal,
): Promise<MarketplaceSkillDetail> {
  return runTeamEffect(catalogFor(apiUrl).skills.get(skillId), signal);
}

export function loadPluginCatalog(apiUrl: string, signal?: AbortSignal): Promise<PluginCatalog> {
  return runTeamEffect(catalogFor(apiUrl).plugins.catalog(), signal);
}
