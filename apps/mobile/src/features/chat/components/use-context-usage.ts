import type { AgentContextState } from "@openbot/contracts/ipc";
import { isAgentTaskActive } from "@openbot/team-client/agent-tasks";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import type { ContextCompactionState } from "@/features/chat/model/chat-messages";
import {
  type ContextUsageView,
  compactsAutomatically,
  contextMeterLevel,
  contextUsageView,
  usedShare,
} from "@/features/chat/model/context-usage";
import { selectLiveState } from "@/features/workspace/components/use-live-workspace";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { showsOnline } from "@/features/workspace/model/server-status";
import { useText } from "@/shared/lib/text";
import type { ComposerContextMeter } from "./composer-context-ring";
import { useAgentConversation } from "./use-conversation-message";

export interface ContextChat {
  serverId: string;
  agentId: string;
  task?: { taskId: string; threadId: string | null };
}

function useContextState(chat: ContextChat): AgentContextState | undefined {
  const { serverId, agentId } = chat;
  const threadId = chat.task ? chat.task.threadId : undefined;
  const liveState = useMobileWorkspaceSelector(selectLiveState);
  const online = useMobileWorkspaceSelector((workspace) =>
    showsOnline(workspace.servers.find((server) => server.id === serverId)),
  );
  const select = useCallback((): AgentContextState | undefined => {
    if (!online || threadId === null) return undefined;
    const states = liveState.get().contextByServer[serverId];
    return threadId === undefined ? states?.agents[agentId] : states?.threads[threadId];
  }, [liveState, online, serverId, agentId, threadId]);
  return useSyncExternalStore(liveState.subscribe, select);
}

export function useContextUsage(chat: ContextChat): ContextUsageView | undefined {
  const state = useContextState(chat);
  return useMemo(() => contextUsageView(state), [state]);
}

export function useCompactBusy(
  serverId: string,
  agentId: string,
  taskId: string | undefined,
): "working" | "queued" | undefined {
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const activeTurnId = useAgentConversation(agentId)?.activeTurnId;
  const queue = useQuery({
    queryKey: queryKeys.chatQueue(serverId, agentId),
    enabled: false,
    retry: false,
    queryFn: () => workspace().loadQueue(agentId, serverId),
  });
  const tasks = useQuery({
    queryKey: queryKeys.agentTasks(queryScope, serverId, agentId),
    enabled: false,
    retry: false,
    queryFn: () => workspace().loadAgentTasks(agentId, serverId),
  });
  if (taskId !== undefined) {
    const task = tasks.data?.tasks.find((candidate) => candidate.id === taskId);
    if (task?.activeTurnId) return "working";
    return task && isAgentTaskActive(task) ? "queued" : undefined;
  }
  if (activeTurnId) return "working";
  return queue.data?.deliveries.some(
    ({ status }) => status === "queued" || status === "starting" || status === "running",
  )
    ? "queued"
    : undefined;
}

export function useContextCompaction(chat: ContextChat, threadId: string | null): ContextCompactionState | null {
  const state = useContextState(chat);
  return state && state.threadId === threadId ? state.compaction : null;
}

export function useComposerContextMeter(chat: ContextChat): ComposerContextMeter | undefined {
  const { t, format } = useText();
  const usage = useContextUsage(chat);
  const { serverId, agentId } = chat;
  const taskId = chat.task?.taskId;
  const threadId = chat.task?.threadId;
  const onPress = useCallback(() => {
    router.push({
      pathname: "/context-usage/[agentId]",
      params: { agentId, serverId, ...(taskId && threadId ? { taskId, threadId } : {}) },
    });
  }, [agentId, serverId, taskId, threadId]);
  return useMemo(() => {
    if (!usage) return undefined;
    const share = usedShare(usage);
    const percent = format.percent(share, { maximumFractionDigits: 0 });
    return {
      share,
      level: contextMeterLevel(usage),
      compacting: usage.compacting,
      compactsAutomatically: compactsAutomatically(usage),
      sizeUnknown: usage.sizeUnknown,
      label: usage.compacting
        ? t("mobile.chat.context.labelCompacting")
        : usage.sizeUnknown
          ? t("mobile.chat.context.labelUnknown")
          : t(usage.estimated ? "mobile.chat.context.labelEstimated" : "mobile.chat.context.label", { percent }),
      onPress,
    };
  }, [usage, t, format, onPress]);
}
