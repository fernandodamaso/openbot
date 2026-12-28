import { useAgentOpenThread } from "@/features/agents/components/use-waiting-thread";
import {
  agentListWaitReason,
  useAgentListUnreadCount,
  useAgentListUnreadThreadCount,
  useAgentRowActivity,
} from "@/features/workspace/components/use-agent-activity";
import type { MobileAgent } from "@/features/workspace/context/mobile-workspace-context";
import { agentActivityMood } from "@/features/workspace/model/agent-activity";

export function useAgentRowState(agent: MobileAgent) {
  const activity = useAgentRowActivity(agent.id);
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
