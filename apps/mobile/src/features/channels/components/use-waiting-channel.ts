import type { Href } from "expo-router";
import type { MobileAgentActivity } from "@/features/workspace/model/agent-activity";

export function waitingChannelHref(
  channel: { id: string; sideThreadId: string | null },
  serverId: string,
  agentId: string,
  activity: Pick<MobileAgentActivity, "phase" | "reason">,
): Href {
  const question =
    activity.phase === "waiting" && activity.reason === "question" ? { questionAgentId: agentId } : undefined;
  if (channel.sideThreadId)
    return {
      pathname: "/channel-thread/[threadId]",
      params: { threadId: channel.sideThreadId, channelId: channel.id, serverId, ...question },
    };
  return { pathname: "/channel/[channelId]", params: { channelId: channel.id, serverId, ...question } };
}
