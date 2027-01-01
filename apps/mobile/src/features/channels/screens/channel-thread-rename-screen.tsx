import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import * as Crypto from "expo-crypto";
import { useLocalSearchParams } from "expo-router";
import { ThreadRenameForm } from "@/features/servers/components/thread-rename-form";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { showsOnline } from "@/features/workspace/model/server-status";
import { useChannels } from "../components/use-channels";

export function ChannelThreadRenameScreen() {
  const { serverId, threadId } = useLocalSearchParams<{ serverId: string; threadId: string }>();
  const { store, threads, threadsListed } = useChannels(serverId);
  const thread = threads.find((item) => item.id === threadId);
  const online = useMobileWorkspaceSelector((workspace) =>
    workspace.servers.some((server) => server.id === serverId && showsOnline(server)),
  );
  return (
    <ThreadRenameForm
      loadedTitle={thread?.title}
      limit={INPUT_LIMITS.agentName}
      available={online && Boolean(thread)}
      loading={online && !threadsListed}
      rename={(title) =>
        store.threadCommand(serverId, { type: "rename", operationId: Crypto.randomUUID(), threadId, title })
      }
    />
  );
}
