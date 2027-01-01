import type { ChannelPage, ChannelSideThread, ChannelSummary } from "@openbot/contracts/ipc";
import { sideThreadSummary } from "@openbot/team-client/channel-notifications";
import { replaceEqualDeep } from "@tanstack/react-query";

export const NO_CHANNEL_THREADS: readonly ChannelSideThread[] = [];

type ThreadGroups = ReadonlyMap<string, readonly ChannelSideThread[]>;

interface Folded {
  channel: ChannelSummary;
  group: readonly ChannelSideThread[];
  value: ChannelSummary;
}

interface ThreadSummary {
  parent: ChannelSummary;
  thread: ChannelSideThread;
  value: ChannelSummary;
}

function sameItems<Item>(left: readonly Item[], right: readonly Item[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function byId(left: ChannelSideThread, right: ChannelSideThread): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function newestFirst(left: ChannelSideThread, right: ChannelSideThread): number {
  if (left.updatedAt !== right.updatedAt) return left.updatedAt < right.updatedAt ? 1 : -1;
  return byId(left, right);
}

function foldedChannel(channel: ChannelSummary, group: readonly ChannelSideThread[]): ChannelSummary {
  const open = group.filter((thread) => !thread.archived);
  if (open.length === 0) return channel;
  let { unreadCount, activeTasks } = channel;
  const contexts = [...(channel.threads ?? [])];
  for (const thread of open) {
    unreadCount += thread.unreadCount;
    activeTasks += thread.activeTasks;
    contexts.push(...thread.threads);
  }
  return { ...channel, unreadCount, activeTasks, threads: contexts };
}

export class ChannelThreadIndex {
  list: readonly ChannelSideThread[] = NO_CHANNEL_THREADS;
  private byId: ReadonlyMap<string, ChannelSideThread> = new Map();
  private groups: ThreadGroups = new Map();
  private folded = new Map<string, Folded>();
  private summaries = new Map<string, ThreadSummary>();

  get(threadId: string): ChannelSideThread | undefined {
    return this.byId.get(threadId);
  }

  of(channelId: string): readonly ChannelSideThread[] {
    return this.groups.get(channelId) ?? NO_CHANNEL_THREADS;
  }

  set(rows: readonly ChannelSideThread[]): boolean {
    const next = rows
      .map((row) => {
        const known = this.byId.get(row.id);
        return known === undefined || known === row ? row : replaceEqualDeep(known, row);
      })
      .sort(byId);
    if (sameItems(next, this.list)) return false;
    this.list = next;
    this.byId = new Map(next.map((thread) => [thread.id, thread]));
    const groups = new Map<string, ChannelSideThread[]>();
    for (const thread of next) {
      const group = groups.get(thread.parentChannelId);
      if (group) group.push(thread);
      else groups.set(thread.parentChannelId, [thread]);
    }
    const stable = new Map<string, readonly ChannelSideThread[]>();
    for (const [channelId, group] of groups) {
      group.sort(newestFirst);
      const known = this.groups.get(channelId);
      stable.set(channelId, known && sameItems(known, group) ? known : group);
    }
    this.groups = stable;
    for (const id of this.summaries.keys()) if (!this.byId.has(id)) this.summaries.delete(id);
    return true;
  }

  change(threadId: string, patch: Partial<ChannelSideThread>): boolean {
    const known = this.byId.get(threadId);
    return known !== undefined && this.set(this.list.map((row) => (row === known ? { ...row, ...patch } : row)));
  }

  add(thread: ChannelSideThread): boolean {
    return !this.byId.has(thread.id) && this.set([...this.list, thread]);
  }

  remove(threadId: string): boolean {
    return this.byId.has(threadId) && this.set(this.list.filter((thread) => thread.id !== threadId));
  }

  fold(channels: readonly ChannelSummary[], previous: ChannelSummary[]): ChannelSummary[] {
    const kept = new Map<string, Folded>();
    const next = channels.map((channel) => {
      const group = this.of(channel.id);
      if (group.length === 0) return channel;
      const known = this.folded.get(channel.id);
      const entry =
        known?.channel === channel && known.group === group
          ? known
          : { channel, group, value: foldedChannel(channel, group) };
      kept.set(channel.id, entry);
      return entry.value;
    });
    this.folded = kept;
    return sameItems(next, previous) ? previous : next;
  }

  summary(threadId: string, channels: readonly ChannelSummary[]): ChannelSummary | undefined {
    const thread = this.byId.get(threadId);
    const parent = thread && channels.find((channel) => channel.id === thread.parentChannelId);
    if (!thread || !parent) return undefined;
    const known = this.summaries.get(threadId);
    if (known?.thread === thread && known.parent === parent) return known.value;
    const value = sideThreadSummary(parent, thread);
    this.summaries.set(threadId, { parent, thread, value });
    return value;
  }
}

export function draftThreadSummary(parent: ChannelSummary, threadId: string, title: string): ChannelSummary {
  return {
    ...parent,
    id: threadId,
    name: title,
    parentChannelId: parent.id,
    revision: 0,
    unreadCount: 0,
    activeTasks: 0,
    openTasks: 0,
    stoppedWork: undefined,
    failedWork: undefined,
    lastMessage: null,
    threads: [],
  };
}

export function emptyThreadPage(channel: ChannelSummary): ChannelPage {
  return { channel, messages: [], tasks: [], olderCursor: null, throughSequence: 0 };
}

export function newChannelThread(threadId: string, parentChannelId: string, title: string): ChannelSideThread {
  const now = new Date().toISOString();
  return {
    id: threadId,
    parentChannelId,
    title,
    archived: false,
    createdAt: now,
    updatedAt: now,
    unreadCount: 0,
    activeTasks: 0,
    openTasks: 0,
    lastMessage: null,
    threads: [],
  };
}
