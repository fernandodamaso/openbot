import { createWebAppAgentTemplatePath } from "@openbot/contracts/agent-template-links";
import { WEB_APP_BILLING_PARAM, WEB_APP_BILLING_PAYMENT } from "@openbot/contracts/billing";
import { createWebAppEmailUrl, type EmailLink } from "@openbot/contracts/email-links";
import { createWebAppInvitePath } from "@openbot/contracts/invite-links";
import { createWebAppMarketplacePath, type MarketplaceListingLink } from "@openbot/contracts/marketplace-links";
import { createWebAppMcpInstallPath, type McpInstallRequest } from "@openbot/contracts/mcp-install-links";
import { createWebAppPluginPath } from "@openbot/contracts/plugin-links";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { createWebAppStartPath, type WebAppStart } from "./web-billing";

const STORAGE_KEY = "openbot.web.pending-links";
const LINK_LIFE_MS = 10 * 60_000;

export interface PendingWebLinks {
  agentTemplateId: string | null;
  inviteUrl: string | null;
  pluginSlug: string | null;
  marketplaceListing: MarketplaceListingLink | null;
  mcpInstallRequest: McpInstallRequest | null;
  emailLink: EmailLink | null;
  start: WebAppStart | null;
  paymentLink: boolean;
}

function pendingLinkAddresses(links: PendingWebLinks): string[] {
  const {
    agentTemplateId,
    inviteUrl,
    pluginSlug,
    marketplaceListing,
    mcpInstallRequest,
    emailLink,
    start,
    paymentLink,
  } = links;
  return [
    ...(agentTemplateId ? [createWebAppAgentTemplatePath(agentTemplateId)] : []),
    ...(inviteUrl ? [createWebAppInvitePath(inviteUrl, { allowLocalDevelopmentApiUrl: import.meta.env.DEV })] : []),
    ...(pluginSlug ? [createWebAppPluginPath(pluginSlug)] : []),
    ...(marketplaceListing ? [createWebAppMarketplacePath(marketplaceListing)] : []),
    ...(mcpInstallRequest?.status === "ready" ? [createWebAppMcpInstallPath(mcpInstallRequest.server)] : []),
    ...(emailLink ? [createWebAppEmailUrl(emailLink)] : []),
    ...(start ? [createWebAppStartPath(start)] : []),
    ...(paymentLink ? [`?${WEB_APP_BILLING_PARAM}=${WEB_APP_BILLING_PAYMENT}`] : []),
  ];
}

export function savePendingLinksForSignIn(links: PendingWebLinks): void {
  try {
    const addresses = pendingLinkAddresses(links);
    if (addresses.length === 0) return;
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ addresses, until: Date.now() + LINK_LIFE_MS }));
  } catch {}
}

function takeSavedAddresses(): string[] {
  try {
    const saved = window.sessionStorage.getItem(STORAGE_KEY);
    if (!saved) return [];
    window.sessionStorage.removeItem(STORAGE_KEY);
    const value = JSON.parse(saved);
    if (!isDynamicRecord(value) || typeof value.until !== "number" || value.until <= Date.now()) return [];
    return Array.isArray(value.addresses) ? value.addresses.filter(isString) : [];
  } catch {
    return [];
  }
}

export function restorePendingLinks(): void {
  const url = new URL(window.location.href);
  const inAddress = new Set(url.searchParams.keys());
  for (const address of takeSavedAddresses()) {
    const params = [...new URL(address, url.origin).searchParams];
    if (params.some(([name]) => inAddress.has(name))) continue;
    for (const [name, value] of params) url.searchParams.append(name, value);
  }
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
}
