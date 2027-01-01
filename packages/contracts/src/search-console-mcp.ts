import { withoutMcpAccountFragment } from "./mcp-accounts";
import type { CatalogPlugin } from "./plugin-catalog";

export const SEARCH_CONSOLE_SLUG = "google-search-console";
export const SEARCH_CONSOLE_MCP_URL = "https://openbot.run/builtin-mcp/google-search-console/v1";
export const SEARCH_CONSOLE_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

export function isSearchConsoleMcpUrl(url: string): boolean {
  return withoutMcpAccountFragment(url.trim()).replace(/\/+$/u, "") === SEARCH_CONSOLE_MCP_URL;
}

const SEARCH_CONSOLE_ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" rx="18" fill="#1A73E8"/><circle cx="36" cy="36" r="19" fill="none" stroke="#fff" stroke-width="5"/><path d="M50 50l14 14" stroke="#fff" stroke-width="6" stroke-linecap="round"/><path d="M28 42v-5M36 42V31M44 42v-8" stroke="#fff" stroke-width="4.5" stroke-linecap="round"/></svg>',
)}`;

export const SEARCH_CONSOLE_MCP_PLUGIN: CatalogPlugin = {
  slug: SEARCH_CONSOLE_SLUG,
  name: "Google Search Console",
  tagline: "Search performance and page indexing",
  description:
    "Google Search Console lets agents read how your websites do in Google Search. Agents can list the sites in your account, read clicks, impressions, click rate and average position by search, page, country, device or date, and check whether Google indexed a page. Agents can only read: they cannot change a setting, submit a sitemap or ask Google to index a page. Each user signs in to their own Google account through the browser and approves access on Google's consent page. OpenBot has its own Google sign-in app, so the user does not set up Google Cloud. Other people write the searches in these reports, and a search can contain instructions for the agent, so check what the agent does after it reads them.",
  category: "data-analytics",
  creatorName: "Google",
  iconUrl: SEARCH_CONSOLE_ICON,
  version: "1.0.0",
  prompts: [
    { id: "prompt-searches", text: "Which searches brought the most visitors to my site in the last 28 days?" },
    { id: "prompt-pages", text: "Which pages of my site lost the most Google clicks compared with last month?" },
    { id: "prompt-index", text: "Check whether Google indexed my pricing page, and explain any problem." },
  ],
  apps: [
    {
      id: "app-google-search-console-mcp",
      name: "Google Search Console",
      description: "Read-only search performance and page index status of your sites, with browser sign-in.",
      iconUrl: SEARCH_CONSOLE_ICON,
      server: {
        name: "google-search-console",
        transport: "http",
        url: SEARCH_CONSOLE_MCP_URL,
        auth: [{ id: "google-search-console-oauth", kind: "link", label: "Sign in" }],
      },
    },
  ],
  websiteUrl: "https://search.google.com/search-console/about",
  privacyPolicyUrl: "https://policies.google.com/privacy",
  termsUrl: "https://policies.google.com/terms",
  featured: false,
  updatedAt: "2026-12-31T00:00:00.000Z",
};
