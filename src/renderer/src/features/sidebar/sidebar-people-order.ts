import { readServerLists, type SidebarServerLists, writeServerLists } from "./sidebar-server-lists";

export type SidebarPeopleOrderByServer = SidebarServerLists;

const SIDEBAR_PEOPLE_ORDER_STORAGE_KEY = "openbot:sidebar-people-order:v1";

export function normalizeSidebarPeopleOrder(value: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const rawId of value) {
    const id = rawId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function readSidebarPeopleOrder(): SidebarPeopleOrderByServer {
  return readServerLists(SIDEBAR_PEOPLE_ORDER_STORAGE_KEY, { keepEmpty: false });
}

export function writeSidebarPeopleOrder(orderByServer: SidebarPeopleOrderByServer): void {
  writeServerLists(SIDEBAR_PEOPLE_ORDER_STORAGE_KEY, orderByServer);
}
