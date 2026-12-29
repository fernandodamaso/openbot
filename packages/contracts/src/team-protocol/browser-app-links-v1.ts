import { isDynamicRecord, isString } from "../runtime-values";
import { adminRoute, empty, fields, identifier, list, type OptionalRouteCodec } from "./admin-wire";

export const BROWSER_APP_LINKS_CAPABILITY = "browser-app-links";
export const BROWSER_APP_LINKS_ROUTES = { state: "/v1/browser/app-links" } as const;

const notices = list(fields({ tabId: identifier, id: identifier }), 1000);

export const BROWSER_APP_LINKS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [BROWSER_APP_LINKS_ROUTES.state, adminRoute(empty, fields({ tabs: notices }))],
]);

export type BrowserAppLinkNotice = { tabId: string; id: string };
export type BrowserAppLinksSnapshot = { tabs: BrowserAppLinkNotice[] };
export type BrowserAppLinksEvent = { type: "browser-app-links-changed"; tabs: BrowserAppLinkNotice[] };

function appLinkNotices(input: unknown): BrowserAppLinkNotice[] {
  const decoded = notices(input);
  if (!Array.isArray(decoded)) throw new Error("Invalid browser app link list.");
  return decoded.map((entry) => {
    if (!isDynamicRecord(entry) || !isString(entry.tabId) || !isString(entry.id))
      throw new Error("Invalid browser app link notice.");
    return { tabId: entry.tabId, id: entry.id };
  });
}

export function decodeBrowserAppLinksSnapshot(input: unknown): BrowserAppLinksSnapshot {
  return { tabs: appLinkNotices(isDynamicRecord(input) ? input.tabs : undefined) };
}

export function browserAppLinksEvent(input: unknown): BrowserAppLinksEvent | null {
  if (!isDynamicRecord(input) || input.type !== "browser-app-links-changed") return null;
  return { type: "browser-app-links-changed", tabs: appLinkNotices(input.tabs) };
}
