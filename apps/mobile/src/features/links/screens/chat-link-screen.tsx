import type { ChatLink } from "@openbot/contracts/chat-links";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Spinner } from "heroui-native";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { whenUnlocked } from "@/features/app-lock/model/app-lock";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { LoadFailedView, UnavailableView } from "@/shared/components/states/state-views";
import { useText } from "@/shared/lib/text";
import { Link2Off, WifiOff } from "@/shared/ui/icons";
import { forgetIncomingLink, readIncomingLink } from "../model/incoming-links";

const SENDING_COMPUTER_SERVER_ID = "local";

export function ChatLinkScreen() {
  const { request } = useLocalSearchParams<{ request?: string }>();
  return <ChatLinkContent key={request ?? "invalid"} request={request} />;
}

function ChatLinkContent({ request }: { request?: string }) {
  const { t } = useText();
  const insets = useSafeAreaInsets();
  const [incoming] = useState(() => readIncomingLink(request));
  useEffect(() => {
    forgetIncomingLink(request);
  }, [request]);
  return (
    <View
      className="flex-1 justify-center bg-sheet"
      style={{
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      {incoming.kind === "chat" ? (
        <LinkedChat link={incoming.link} />
      ) : (
        <LoadFailedView
          icon={Link2Off}
          title={t("mobile.link.unavailable.title")}
          message={t("mobile.link.unavailable.description")}
        />
      )}
    </View>
  );
}

function LinkedChat({ link }: { link: ChatLink }) {
  const { t, sourceText } = useText();
  const { selectServer, reconnectServer, refreshServers } = useMobileWorkspaceActions();
  const server = useMobileWorkspaceSelector((workspace) => workspace.servers.find((item) => item.id === link.serverId));
  const directoryState = useMobileWorkspaceSelector((workspace) => workspace.serverDirectoryState);
  const directoryError = useMobileWorkspaceSelector((workspace) => workspace.serverDirectoryError);
  const agentListed = useMobileWorkspaceSelector((workspace) =>
    workspace.agents.some((agent) => agent.id === link.agentId && agent.serverId === link.serverId),
  );
  const serverKnown = server !== undefined;
  useEffect(() => {
    if (serverKnown) selectServer(link.serverId);
  }, [serverKnown, link.serverId, selectServer]);
  const ready = serverKnown && (agentListed || server.state === "online");
  useFocusEffect(
    useCallback(() => {
      if (!ready) return;
      let shown = true;
      whenUnlocked(() => {
        if (shown) replaceWithLinkedChat(link);
      });
      return () => {
        shown = false;
      };
    }, [ready, link]),
  );

  if (!server && link.serverId === SENDING_COMPUTER_SERVER_ID)
    return (
      <LoadFailedView
        icon={Link2Off}
        title={t("mobile.link.unavailable.title")}
        message={t("mobile.link.chat.localOnly")}
      />
    );
  if (!server && directoryState === "ready")
    return (
      <LoadFailedView
        icon={Link2Off}
        title={t("mobile.link.unavailable.title")}
        message={t("mobile.link.chat.noServer")}
      />
    );
  if (!server && directoryState === "error")
    return (
      <LoadFailedView
        icon={WifiOff}
        title={t("mobile.agent.home.serversFailed")}
        message={directoryError ? sourceText(directoryError) : t("mobile.agent.home.serversFailedBody")}
        onRetry={() => void refreshServers().catch(() => undefined)}
      />
    );
  if (server && !ready && (server.state === "offline" || server.state === "error"))
    return (
      <UnavailableView
        cause="offline"
        actionLabel={t("common.tryAgain")}
        onAction={() => void reconnectServer(server.id).catch(() => undefined)}
      />
    );
  return (
    <View className="items-center">
      <Spinner size="sm" />
    </View>
  );
}

function replaceWithLinkedChat({ serverId, agentId, threadId }: ChatLink): void {
  if (threadId === null) router.replace({ pathname: "/chat/[agentId]", params: { serverId, agentId } });
  else router.replace({ pathname: "/task/[taskId]", params: { serverId, agentId, taskId: threadId } });
}
