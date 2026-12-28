import { readServerLists, type SidebarServerLists, writeServerLists } from "./sidebar-server-lists";

export type SidebarTabsByServer = SidebarServerLists;

const SIDEBAR_TABS_STORAGE_KEY = "openbot:sidebar-tabs:v1";

export function readSidebarTabs(): SidebarTabsByServer {
  return readServerLists(SIDEBAR_TABS_STORAGE_KEY, { keepEmpty: true });
}

export function writeSidebarTabs(tabsByServer: SidebarTabsByServer): void {
  writeServerLists(SIDEBAR_TABS_STORAGE_KEY, tabsByServer);
}
