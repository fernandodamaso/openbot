import type { AgentTask } from "@openbot/contracts/ipc";
import type { MobileTranslate } from "@openbot/i18n/mobile";
import { memo } from "react";
import { AGENT_WAIT_STATE } from "@/features/agents/components/agent-wait-badge";
import { useContextCompaction } from "@/features/chat/components/use-context-usage";
import { ThreadAgentAvatar } from "@/features/servers/components/thread-agent-avatar";
import { sameMenuActions, ThreadRowFrame } from "@/features/servers/components/thread-row-frame";
import { agentTaskHoldText, agentTaskStatus } from "@/features/servers/model/agent-task-text";
import { type ThreadLiveState, threadLiveState } from "@/features/servers/model/thread-list";
import type { MobileAgentWaitReason } from "@/features/workspace/model/agent-activity";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import type { MenuAction } from "@/shared/components/menu-view";
import { useText } from "@/shared/lib/text";

const ARCHIVED_AVATAR = 22;

interface ThreadRowMenu {
  actions: MenuAction[];
  onAction: (task: AgentTask, id: string) => void;
}

interface ThreadListRowProps {
  serverId: string;
  task: AgentTask;
  unread: number;
  wait: MobileAgentWaitReason | null;
  placement: "grouped" | "plain" | "archived";
  agent?: MobileAgent;
  onPress: (task: AgentTask) => void;
  menu?: ThreadRowMenu;
  slotWidth?: number;
}

export const ThreadListRow = memo(
  ThreadListRowContent,
  (previous, next) =>
    previous.serverId === next.serverId &&
    previous.task === next.task &&
    previous.unread === next.unread &&
    previous.wait === next.wait &&
    previous.placement === next.placement &&
    previous.agent === next.agent &&
    previous.onPress === next.onPress &&
    previous.slotWidth === next.slotWidth &&
    sameMenu(previous.menu, next.menu),
);

function threadStatusText(
  task: AgentTask,
  state: ThreadLiveState,
  unread: number,
  wait: MobileAgentWaitReason | null,
  compacting: boolean,
  t: MobileTranslate,
  errorMessage: (error: unknown, fallback: string) => string,
): string {
  if (state === "needsYou" && wait) return t(AGENT_WAIT_STATE[wait]);
  if (state === "working") return task.progress?.trim() || t("mobile.server.threads.state.running");
  if (state === "unread") return t("mobile.server.threads.newReplies", { count: unread });
  if (state === "problem")
    return task.error?.trim() ? errorMessage(task.error, agentTaskStatus(task, t)) : agentTaskStatus(task, t);
  if (state === "waiting" && task.hold === "agent-busy" && compacting) return t("mobile.chat.compaction.running");
  if (state === "waiting")
    return (task.hold && task.hold !== "task-limit" ? agentTaskHoldText(task, 0, t) : null) ?? agentTaskStatus(task, t);
  return task.outcome === "completed" ? t("mobile.server.threads.state.done") : agentTaskStatus(task, t);
}

function ThreadListRowContent({
  serverId,
  task,
  unread,
  wait,
  placement,
  agent,
  onPress,
  menu,
  slotWidth,
}: ThreadListRowProps) {
  const { t, errorMessage } = useText();
  const state = threadLiveState(task, unread, wait);
  const compaction = useContextCompaction(
    { serverId, agentId: task.agentId, task: { taskId: task.id, threadId: task.threadId } },
    task.threadId,
  );
  return (
    <ThreadRowFrame
      title={task.title}
      naming={task.naming === true}
      grouped={placement === "grouped"}
      archived={task.state === "closed"}
      unread={unread}
      state={state}
      status={threadStatusText(task, state, unread, wait, compaction?.status === "running", t, errorMessage)}
      at={task.closedAt ?? task.updatedAt}
      leading={placement === "archived" && agent ? <ThreadAgentAvatar agent={agent} size={ARCHIVED_AVATAR} /> : null}
      onPress={() => onPress(task)}
      actions={menu?.actions}
      onAction={(id) => menu?.onAction(task, id)}
      slotWidth={slotWidth}
    />
  );
}

function sameMenu(previous: ThreadRowMenu | undefined, next: ThreadRowMenu | undefined): boolean {
  if (!previous || !next) return previous === next;
  return previous.onAction === next.onAction && sameMenuActions(previous.actions, next.actions);
}
