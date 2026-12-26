import { z } from "zod";
export type SidebarCollapsedByServer = Record<string, string[]>;

const SIDEBAR_COLLAPSED_STORAGE_KEY = "openbot:sidebar-collapsed:v1";

const collapsedSchema = z.record(
  z.string().trim().min(1),
  z.array(z.string().trim().min(1).nullable().catch(null)).catch([]),
);

export function readSidebarCollapsed(): SidebarCollapsedByServer {
  try {
    const parsed = collapsedSchema.safeParse(
      JSON.parse(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) ?? "{}"),
    );
    if (!parsed.success) return {};
    return Object.fromEntries(
      Object.entries(parsed.data).flatMap(([serverId, values]) => {
        const sectionIds = [...new Set(values.flatMap((value) => (value ? [value] : [])))];
        return sectionIds.length > 0 ? [[serverId, sectionIds]] : [];
      }),
    );
  } catch {
    return {};
  }
}

export function writeSidebarCollapsed(collapsedByServer: SidebarCollapsedByServer): void {
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, JSON.stringify(collapsedByServer));
  } catch {}
}
