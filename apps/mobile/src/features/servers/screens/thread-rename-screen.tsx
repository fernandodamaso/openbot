import type { AgentTasksSnapshot } from "@openbot/contracts/ipc";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { ThreadRenameForm } from "@/features/servers/components/thread-rename-form";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { showsOnline } from "@/features/workspace/model/server-status";

const TITLE_LIMIT = 120;

export function ThreadRenameScreen() {
  const { serverId, agentId, taskId } = useLocalSearchParams<{ serverId: string; agentId: string; taskId: string }>();
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  const { servers, canEditThreads, loadAgentTasks, renameAgentThread } = useMobileWorkspace();
  const online = servers.some((server) => server.id === serverId && showsOnline(server));
  const list = useQuery({
    queryKey: queryKeys.agentTasks(queryScope, serverId, agentId),
    enabled: online,
    retry: false,
    queryFn: () => loadAgentTasks(agentId, serverId),
  });
  const task = list.data?.tasks.find((item) => item.id === taskId);
  const rename = async (title: string) => {
    await renameAgentThread({ agentId, taskId, title }, serverId);
    queryClient.setQueryData<AgentTasksSnapshot>(queryKeys.agentTasks(queryScope, serverId, agentId), (stored) =>
      stored
        ? { ...stored, tasks: stored.tasks.map((entry) => (entry.id === taskId ? { ...entry, title } : entry)) }
        : stored,
    );
  };
  return (
    <ThreadRenameForm
      loadedTitle={task?.title}
      limit={TITLE_LIMIT}
      available={online && canEditThreads(serverId) && Boolean(task)}
      loading={list.isPending}
      rename={rename}
    />
  );
}
