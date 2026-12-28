import { z } from "zod";
import { writeStored } from "../../stored-value";

export type SidebarServerLists = Record<string, string[]>;

const serverListsSchema = z.record(z.string(), z.array(z.string().trim().min(1).nullable().catch(null)).catch([]));

export function readServerLists(storageKey: string, options: { keepEmpty: boolean }): SidebarServerLists {
  try {
    const parsed = serverListsSchema.safeParse(JSON.parse(window.localStorage.getItem(storageKey) ?? "{}"));
    if (!parsed.success) return {};
    return Object.fromEntries(
      Object.entries(parsed.data).flatMap(([serverId, values]) => {
        const ids = [...new Set(values.flatMap((value) => (value ? [value] : [])))];
        return serverId.trim() && (options.keepEmpty || ids.length > 0) ? [[serverId, ids]] : [];
      }),
    );
  } catch {
    return {};
  }
}

export function writeServerLists(storageKey: string, lists: SidebarServerLists): void {
  writeStored(storageKey, JSON.stringify(lists));
}
