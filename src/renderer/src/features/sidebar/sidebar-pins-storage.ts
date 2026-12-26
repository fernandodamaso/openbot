import { normalizeSidebarPinnedItems, type SidebarPinnedItem } from "@openbot/ui/features/sidebar/sidebar-pins";
import { z } from "zod";
export type SidebarPinsByServer = Record<string, SidebarPinnedItem[]>;

const SIDEBAR_PINS_STORAGE_KEY = "openbot:sidebar-pins:v1";
const SIDEBAR_FOLDER_PINS_STORAGE_KEY = "openbot:sidebar-folder-pins:v1";

const sidebarPinnedItemSchema = z.object({
  kind: z.enum(["agent", "channel", "person"]),
  id: z.string().trim().min(1),
});
const sidebarPinsSchema = z.record(
  z.string().trim().min(1),
  z.array(sidebarPinnedItemSchema.nullable().catch(null)).catch([]),
);

export function readSidebarPins(): SidebarPinsByServer {
  return readPinsByServer(SIDEBAR_PINS_STORAGE_KEY);
}

export function readSidebarFolderPins(): SidebarPinsByServer {
  return readPinsByServer(SIDEBAR_FOLDER_PINS_STORAGE_KEY);
}

function readPinsByServer(key: string): SidebarPinsByServer {
  try {
    const parsed = sidebarPinsSchema.safeParse(JSON.parse(window.localStorage.getItem(key) ?? "{}"));
    if (!parsed.success) return {};
    return Object.fromEntries(
      Object.entries(parsed.data).flatMap(([serverId, items]) => {
        const normalized = normalizeSidebarPinnedItems(items.flatMap((item) => (item ? [item] : [])));
        return serverId.trim() && normalized.length > 0 ? [[serverId, normalized]] : [];
      }),
    );
  } catch {
    return {};
  }
}

export function writeSidebarPins(pinsByServer: SidebarPinsByServer): void {
  writePinsByServer(SIDEBAR_PINS_STORAGE_KEY, pinsByServer);
}

export function writeSidebarFolderPins(pinsByServer: SidebarPinsByServer): void {
  writePinsByServer(SIDEBAR_FOLDER_PINS_STORAGE_KEY, pinsByServer);
}

function writePinsByServer(key: string, pinsByServer: SidebarPinsByServer): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(pinsByServer));
  } catch {}
}

const SIDEBAR_PINS_PENDING_STORAGE_KEY = "openbot:sidebar-pins-pending:v1";

const pendingSchema = z.array(z.string().trim().min(1).nullable().catch(null)).catch([]);

export function readPendingSidebarPinScopes(): Set<string> {
  try {
    const parsed = pendingSchema.safeParse(
      JSON.parse(window.localStorage.getItem(SIDEBAR_PINS_PENDING_STORAGE_KEY) ?? "[]"),
    );
    return new Set(parsed.success ? parsed.data.flatMap((scope) => (scope ? [scope] : [])) : []);
  } catch {
    return new Set();
  }
}

export function writePendingSidebarPinScopes(scopes: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(SIDEBAR_PINS_PENDING_STORAGE_KEY, JSON.stringify([...scopes]));
  } catch {}
}
