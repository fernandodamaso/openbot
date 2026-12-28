import { useEffect, useSyncExternalStore } from "react";
import { createListeners } from "@/shared/lib/listeners";

export interface BrowserSheetControls {
  tabId: string | null;
  unseenTabIds: ReadonlySet<string>;
  canUseTab: boolean;
  openingTab: boolean;
  navigate: (direction: "back" | "forward") => void;
  reload: () => void;
  loadUrl: (url: string) => void;
  openTab: () => void;
  closeTab: (tabId: string) => void;
  chooseTab: (tabId: string) => void;
}

const controls = new Map<string, BrowserSheetControls>();
const { subscribe, notify } = createListeners();

function key(serverId: string, agentId: string) {
  return `${serverId}:${agentId}`;
}

export function useProvideBrowserSheetControls(serverId: string, agentId: string, value: BrowserSheetControls) {
  const id = key(serverId, agentId);
  useEffect(() => {
    const previous = controls.get(id);
    controls.set(id, value);
    if (
      previous?.tabId !== value.tabId ||
      previous.unseenTabIds !== value.unseenTabIds ||
      previous.canUseTab !== value.canUseTab ||
      previous.openingTab !== value.openingTab
    ) {
      notify();
    }
  });
  useEffect(
    () => () => {
      controls.delete(id);
      notify();
    },
    [id],
  );
}

export function useBrowserSheetControls(serverId: string, agentId: string): BrowserSheetControls | null {
  return useSyncExternalStore(subscribe, () => controls.get(key(serverId, agentId)) ?? null);
}

export function latestBrowserSheetControls(serverId: string, agentId: string): BrowserSheetControls | null {
  return controls.get(key(serverId, agentId)) ?? null;
}
