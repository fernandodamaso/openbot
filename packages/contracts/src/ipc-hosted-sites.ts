export type HostedSiteFramework = "vanilla" | "astro";
export type HostedSiteStatus = "active" | "deleted" | "expired" | "blocked";

export interface HostedSiteSummary {
  id: string;
  hostname: string;
  url: string;
  title: string;
  description: string;
  framework: HostedSiteFramework;
  status: HostedSiteStatus;
  fileCount: number;
  size: number;
  expiresAt: string | null;
  updatedAt: string;
  serverId: string | null;
  liveCreditCap?: number;
  liveCreditsUsed?: number;
  inExplore?: boolean;
}

export interface HostedSiteList {
  sites: HostedSiteSummary[];
  limit: number;
  used: number;
}

export interface PublishHostedSiteInput {
  sourcePath: string;
  title: string;
  description: string;
  spaFallback?: boolean;
}

export interface ReplaceHostedSiteInput extends PublishHostedSiteInput {
  siteId: string;
}

export interface DeleteHostedSiteInput {
  siteId: string;
}

export interface SetHostedSiteLiveBudgetInput {
  siteId: string;
  liveCreditCap: number;
}

export interface BuyHostedSiteSlotsInput {
  slots: number;
  requestId: string;
}

export interface HostedSiteSlotPurchaseResult {
  addedSlots: number;
  extraSlots: number;
  creditsCharged: number;
}
