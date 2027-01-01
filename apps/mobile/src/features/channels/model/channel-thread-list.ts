import type { ChannelSideThread } from "@openbot/contracts/ipc";
import type { ThreadLiveState } from "@/features/servers/model/thread-list";
import type { MobileAgentWaitReason } from "@/features/workspace/model/agent-activity";
import { inHeldOrder } from "@/features/workspace/model/held-order";
import type { MobileThreadWait } from "@/features/workspace/model/thread-waits";

const ARCHIVED_SHOWN = 5;

const RANK: Record<Exclude<ThreadLiveState, null> | "done", number> = {
  needsYou: 0,
  working: 1,
  unread: 2,
  problem: 3,
  waiting: 4,
  done: 5,
};

export type ChannelThreadWaits = ReadonlyMap<string, MobileAgentWaitReason>;

export type ChannelThreadItem =
  | { kind: "thread"; key: string; thread: ChannelSideThread; wait: MobileAgentWaitReason | null }
  | { kind: "archived"; key: string; count: number }
  | { kind: "showAll"; key: string; count: number };

const threadId = (thread: ChannelSideThread) => thread.id;

export function channelThreadWaits(
  threads: readonly ChannelSideThread[],
  waits: readonly MobileThreadWait[],
): ChannelThreadWaits {
  if (waits.length === 0) return new Map();
  const byContext = new Map(waits.map((wait) => [wait.threadId, wait.reason]));
  return new Map(
    threads.flatMap((thread) => {
      const context = thread.threads.find((item) => byContext.has(item.threadId));
      const reason = context && byContext.get(context.threadId);
      return reason ? [[thread.id, reason] as const] : [];
    }),
  );
}

export function channelThreadState(thread: ChannelSideThread, wait: MobileAgentWaitReason | null): ThreadLiveState {
  if (thread.archived) return null;
  if (wait) return "needsYou";
  if (thread.activeTasks > 0) return "working";
  if (thread.unreadCount > 0) return "unread";
  if (thread.failedWork?.length || thread.stoppedWork?.length) return "problem";
  return thread.openTasks > 0 ? "waiting" : null;
}

export function sortedOpenThreads(
  threads: readonly ChannelSideThread[],
  waits: ChannelThreadWaits,
  held: readonly string[] | null,
): ChannelSideThread[] {
  const rank = (thread: ChannelSideThread) => RANK[channelThreadState(thread, waits.get(thread.id) ?? null) ?? "done"];
  const open = threads
    .filter((thread) => !thread.archived)
    .sort((left, right) => rank(left) - rank(right) || (left.updatedAt < right.updatedAt ? 1 : -1));
  return held ? inHeldOrder(open, held, threadId) : open;
}

export function channelThreadItems(
  threads: readonly ChannelSideThread[],
  waits: ChannelThreadWaits,
  held: readonly string[] | null,
  showAllArchived: boolean,
): ChannelThreadItem[] {
  const item = (thread: ChannelSideThread): ChannelThreadItem => ({
    kind: "thread",
    key: thread.id,
    thread,
    wait: waits.get(thread.id) ?? null,
  });
  const archived = threads.filter((thread) => thread.archived);
  const shown = showAllArchived ? archived : archived.slice(0, ARCHIVED_SHOWN);
  return [
    ...sortedOpenThreads(threads, waits, held).map(item),
    ...(archived.length ? [{ kind: "archived", key: "archived", count: archived.length } as const] : []),
    ...shown.map(item),
    ...(shown.length < archived.length ? [{ kind: "showAll", key: "show-all", count: archived.length } as const] : []),
  ];
}
