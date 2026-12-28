import { useNavigation } from "expo-router";
import { StackActions } from "expo-router/react-navigation";
import { useMemo, useState } from "react";
import { useMobileSession } from "@/features/auth/context/mobile-session-context";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { type ShareTarget, saveLastShareTarget, useLastShareTarget } from "../model/last-share-target";
import { serverAgentMaps, shareChoice } from "../model/share-choice";
import { useShareChannels } from "./use-share-channels";

const CHAT_ROUTE = "chat/[agentId]";
const CHANNEL_ROUTE = "channel/[channelId]";

export function useShareTargets() {
  const { session } = useMobileSession();
  const { agents, servers, channelStore } = useMobileWorkspace();
  const sheetStack = useNavigation().getParent();
  const [chosen, setChosen] = useState<ShareTarget | null>(null);
  const apiUrl = session?.apiUrl;
  const userId = session?.user.id;
  const lastTarget = useLastShareTarget(apiUrl, userId);
  const channels = useShareChannels(
    channelStore,
    servers.map((server) => server.id),
  );
  const members = useMemo(() => serverAgentMaps(agents), [agents]);
  const lastUsed = shareChoice(lastTarget, agents, channels);

  function openTarget(target: ShareTarget): void {
    if (apiUrl && userId) void saveLastShareTarget(apiUrl, userId, target);
    sheetStack?.dispatch(
      "agentId" in target
        ? StackActions.replace(CHAT_ROUTE, { agentId: target.agentId })
        : StackActions.replace(CHANNEL_ROUTE, { channelId: target.channelId, serverId: target.serverId }),
    );
  }

  return {
    agents,
    servers,
    channels,
    members,
    lastUsed,
    selected: chosen ? shareChoice(chosen, agents, channels) : lastUsed,
    selectedKey: chosen ?? lastTarget,
    choose: setChosen,
    openTarget: sheetStack ? openTarget : null,
  };
}
