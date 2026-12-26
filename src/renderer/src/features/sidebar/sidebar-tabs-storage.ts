import { z } from "zod";

export type SidebarTabsByServer = Record<string, string[]>;

const SIDEBAR_TABS_STORAGE_KEY = "openbot:sidebar-tabs:v1";

const tabsSchema = z.record(z.string(), z.array(z.string().trim().min(1).nullable().catch(null)).catch([]));

export function readSidebarTabs(): SidebarTabsByServer {
  try {
    const parsed = tabsSchema.safeParse(JSON.parse(window.localStorage.getItem(SIDEBAR_TABS_STORAGE_KEY) ?? "{}"));
    if (!parsed.success) return {};
    return Object.fromEntries(
      Object.entries(parsed.data).flatMap(([serverId, values]) =>
        serverId.trim() ? [[serverId, [...new Set(values.flatMap((value) => (value ? [value] : [])))]]] : [],
      ),
    );
  } catch {
    return {};
  }
}

export function writeSidebarTabs(tabsByServer: SidebarTabsByServer): void {
  try {
    window.localStorage.setItem(SIDEBAR_TABS_STORAGE_KEY, JSON.stringify(tabsByServer));
  } catch {}
}
