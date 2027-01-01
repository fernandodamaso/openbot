import { useAgentOpenThread } from "@/features/agents/components/use-waiting-thread";
import { useActivityOutsideChannels } from "@/features/channels/components/use-channel-requests";
import {
  agentListWaitReason,
  useAgentListUnreadCount,
  useAgentListUnreadThreadCount,
  useAgentRowActivity,
} from "@/features/workspace/components/use-agent-activity";
import type { MobileAgent } from "@/features/workspace/context/mobile-workspace-context";
import { agentActivityMood } from "@/features/workspace/model/agent-activity";

export function useAgentRowState(agent: MobileAgent) {
  const activity = useActivityOutsideChannels(agent, useAgentRowActivity(agent.id));
  const unreadCount = useAgentListUnreadCount(agent.id);
  const unreadThreads = useAgentListUnreadThreadCount(agent.id);
  const { taskId: openThreadTaskId, unreadInThreads } = useAgentOpenThread(agent, activity, unreadCount, unreadThreads);
  return {
    activity,
    waitReason: agentListWaitReason(activity),
    mood: agentActivityMood(activity),
    unreadThreads,
    unreadTotal: unreadCount + unreadThreads,
    openThreadTaskId,
    unreadInThreads,
  };
}
