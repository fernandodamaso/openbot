import type { RemoteWorkspacePreferences } from "@openbot/team-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import type { MobileAgent, MobileServer } from "@/features/workspace/model/workspace-types";
import * as LockedKeychain from "@/shared/lib/locked-keychain";
import { useText } from "@/shared/lib/text";
import { loadQuickActionChoice, useQuickActionChoice } from "./model/quick-action-choice";
import { currentRecentAgents, quickActionItems, type RecentAgent, withOpenedAgent } from "./model/quick-action-items";
import { decodeRecentAgents, recentAgentsKey, useOpenedChat } from "./model/recent-agents";
import { publishQuickActions } from "./quick-actions-native";

const NO_IDS: readonly string[] = [];

interface QuickActionsSyncProps {
  apiUrl: string;
  userId: string;
  servers: readonly MobileServer[];
  serversReady: boolean;
  activeServerId: string | null;
  agents: readonly MobileAgent[];
  preferences: Readonly<Record<string, RemoteWorkspacePreferences>>;
}

export function QuickActionsSync({
  apiUrl,
  userId,
  servers,
  serversReady,
  activeServerId,
  agents,
  preferences,
}: QuickActionsSyncProps): null {
  const { t } = useText();
  const key = recentAgentsKey(apiUrl, userId);
  const [recents, setRecents] = useState<RecentAgent[] | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const saved = useRef<string | null>(null);
  const openedAgentId = useOpenedChat((state) => state.agentId);
  const kinds = useQuickActionChoice((state) => state.kinds);
  const hiddenIds = useCallback((serverId: string) => preferences[serverId]?.hidden ?? NO_IDS, [preferences]);

  useEffect(() => {
    let cancelled = false;
    setHydrated(false);
    setRecents(null);
    saved.current = null;
    void readRecentAgents(key).then((loaded) => {
      if (cancelled) return;
      saved.current = loaded === null ? null : JSON.stringify(loaded);
      setRecents(loaded);
      setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  useEffect(() => {
    if (!hydrated) return;
    const opened = openedAgentId === null ? undefined : agents.find((agent) => agent.id === openedAgentId);
    if (!opened) return;
    useOpenedChat.setState({ agentId: null });
    if (hiddenIds(opened.serverId).includes(opened.id)) return;
    setRecents((current) => current && withOpenedAgent(current, opened));
  }, [hydrated, openedAgentId, agents, hiddenIds]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") loadQuickActionChoice();
    });
    return () => subscription.remove();
  }, []);

  const current = useMemo(
    () => (recents && serversReady ? currentRecentAgents(recents, { servers, agents, hiddenIds }) : null),
    [recents, serversReady, servers, agents, hiddenIds],
  );

  useEffect(() => {
    if (!current) return;
    const value = JSON.stringify(current);
    if (value !== saved.current) {
      saved.current = value;
      LockedKeychain.setItemAsync(key, value).catch((error: unknown) => {
        supportLog.add("warn", "app", `Recent agents not saved: ${supportLogValue(error)}`);
      });
    }
    if (!kinds) loadQuickActionChoice();
    else void publishQuickActions(quickActionItems({ kinds, recents: current, servers, activeServerId, t }));
  }, [current, key, kinds, servers, activeServerId, t]);

  return null;
}

async function readRecentAgents(key: string): Promise<RecentAgent[] | null> {
  try {
    return decodeRecentAgents(await LockedKeychain.getItemAsync(key));
  } catch {
    return null;
  }
}
