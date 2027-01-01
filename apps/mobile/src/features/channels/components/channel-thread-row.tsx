import type { ChannelSideThread } from "@openbot/contracts/ipc";
import type { MobileTranslate } from "@openbot/i18n/mobile";
import { memo } from "react";
import { AGENT_WAIT_STATE } from "@/features/agents/components/agent-wait-badge";
import { sameMenuActions, ThreadRowFrame } from "@/features/servers/components/thread-row-frame";
import type { ThreadLiveState } from "@/features/servers/model/thread-list";
import type { MobileAgentWaitReason } from "@/features/workspace/model/agent-activity";
import type { MenuAction } from "@/shared/components/menu-view";
import { useText } from "@/shared/lib/text";
import { channelThreadState } from "../model/channel-thread-list";

interface ChannelThreadRowProps {
  thread: ChannelSideThread;
  wait: MobileAgentWaitReason | null;
  onPress: (thread: ChannelSideThread) => void;
  actions: MenuAction[];
  onAction: (thread: ChannelSideThread, id: string) => void;
  slotWidth?: number;
}

function statusText(
  thread: ChannelSideThread,
  state: ThreadLiveState,
  wait: MobileAgentWaitReason | null,
  t: MobileTranslate,
): string {
  if (state === "needsYou" && wait) return t(AGENT_WAIT_STATE[wait]);
  if (state === "working") return t("mobile.server.threads.state.running");
  if (state === "unread") return t("mobile.server.threads.newReplies", { count: thread.unreadCount });
  if (state === "problem")
    return t(
      thread.failedWork?.length ? "mobile.server.threads.state.failed" : "mobile.server.threads.state.interrupted",
    );
  if (state === "waiting") return t("mobile.server.threads.state.queued");
  return t(thread.lastMessage ? "mobile.server.threads.state.done" : "mobile.server.threads.state.new");
}

export const ChannelThreadRow = memo(
  function ChannelThreadRow({ thread, wait, onPress, actions, onAction, slotWidth }: ChannelThreadRowProps) {
    const { t } = useText();
    const state = channelThreadState(thread, wait);
    return (
      <ThreadRowFrame
        title={thread.title}
        archived={thread.archived}
        unread={thread.archived ? 0 : thread.unreadCount}
        state={state}
        status={statusText(thread, state, wait, t)}
        at={thread.updatedAt}
        onPress={() => onPress(thread)}
        actions={actions}
        onAction={(id) => onAction(thread, id)}
        slotWidth={slotWidth}
      />
    );
  },
  (previous, next) =>
    previous.thread === next.thread &&
    previous.wait === next.wait &&
    previous.onPress === next.onPress &&
    previous.onAction === next.onAction &&
    previous.slotWidth === next.slotWidth &&
    sameMenuActions(previous.actions, next.actions),
);
