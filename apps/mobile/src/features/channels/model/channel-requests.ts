import { openRequestId } from "@openbot/contracts/ipc";
import { type MobileAgentWaitReason, WAIT_RANK } from "@/features/workspace/model/agent-activity";
import type { MobileThreadWait } from "@/features/workspace/model/thread-waits";
import type { ChannelState } from "./channel-store";

type ChannelLists = Pick<ChannelState, "channels" | "threads">;

export interface ChannelRequest {
  id: string;
  agentId: string;
  reason: MobileAgentWaitReason;
  channelId: string;
  sideThreadId: string | null;
  sideThreadTitle: string | null;
}

function channelOf({ channels }: ChannelLists, threadId: string) {
  return channels.find(
    (channel) => !channel.archived && channel.threads?.some((context) => context.threadId === threadId),
  );
}

export function channelRequests(lists: ChannelLists, waits: readonly MobileThreadWait[]): ChannelRequest[] {
  return waits.flatMap((wait) => {
    const channel = channelOf(lists, wait.threadId);
    if (!channel) return [];
    const side = lists.threads.find(
      (thread) => !thread.archived && thread.threads.some((context) => context.threadId === wait.threadId),
    );
    return [
      {
        id: openRequestId(wait.reason, wait.agentId, wait.requestId),
        agentId: wait.agentId,
        reason: wait.reason,
        channelId: channel.id,
        sideThreadId: side?.id ?? null,
        sideThreadTitle: side?.title ?? null,
      },
    ];
  });
}

export function heaviestRequest(requests: readonly ChannelRequest[]): ChannelRequest | undefined {
  return requests.reduce<ChannelRequest | undefined>(
    (shown, request) => (shown && WAIT_RANK[shown.reason] >= WAIT_RANK[request.reason] ? shown : request),
    undefined,
  );
}

export function waitOutsideChannels(
  lists: ChannelLists,
  waits: readonly MobileThreadWait[],
  agentId: string,
  threadId: string,
): string {
  if (!channelOf(lists, threadId)) return "own";
  const [first] = waits
    .filter((wait) => wait.agentId === agentId && !channelOf(lists, wait.threadId))
    .sort((left, right) => WAIT_RANK[right.reason] - WAIT_RANK[left.reason]);
  return first ? JSON.stringify({ threadId: first.threadId, reason: first.reason }) : "none";
}
