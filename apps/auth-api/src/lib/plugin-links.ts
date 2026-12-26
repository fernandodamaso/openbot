import { MARKETPLACE_APPS_ROUTE } from "./marketplace-routes";
import { OPENBOT_SITE_URL } from "./site-metadata";

const PLUGIN_INDEX_ROUTE = "/plugins";
export const PLUGIN_DETAIL_ROUTE = "/plugins/$slug";

const PLUGIN_PATH = /^\/plugins\/[a-z0-9][a-z0-9-]{0,62}$/u;

export type PluginPath = `${typeof PLUGIN_INDEX_ROUTE}/${string}`;

export function pluginPath(slug: string): PluginPath {
  return `${PLUGIN_INDEX_ROUTE}/${slug}`;
}

export function isPluginPath(path: string): path is PluginPath {
  return PLUGIN_PATH.test(path);
}

export function pluginSlugFromPath(path: PluginPath): string {
  return path.slice(PLUGIN_INDEX_ROUTE.length + 1);
}

export function pluginIconPath(slug: string, appId?: string): string {
  const path = `${PLUGIN_INDEX_ROUTE}/icon/${encodeURIComponent(slug)}`;
  return appId ? `${path}?app=${encodeURIComponent(appId)}` : path;
}

export function pluginUrl(slug: string, siteUrl: string = OPENBOT_SITE_URL): string {
  return new URL(pluginPath(slug), siteUrl).toString();
}

export function pluginIndexUrl(): string {
  return new URL(MARKETPLACE_APPS_ROUTE, OPENBOT_SITE_URL).toString();
}

export function pluginMonogram(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? "?";
}
