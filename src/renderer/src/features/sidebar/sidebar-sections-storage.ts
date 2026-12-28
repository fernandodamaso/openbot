import { readServerLists, type SidebarServerLists, writeServerLists } from "./sidebar-server-lists";

export type SidebarCollapsedByServer = SidebarServerLists;

const SIDEBAR_COLLAPSED_STORAGE_KEY = "openbot:sidebar-collapsed:v1";

export function readSidebarCollapsed(): SidebarCollapsedByServer {
  return readServerLists(SIDEBAR_COLLAPSED_STORAGE_KEY, { keepEmpty: false });
}

export function writeSidebarCollapsed(collapsedByServer: SidebarCollapsedByServer): void {
  writeServerLists(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsedByServer);
}
