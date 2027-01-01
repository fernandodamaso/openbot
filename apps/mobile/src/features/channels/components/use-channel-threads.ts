import type { ChannelSideThread, ChannelSummary } from "@openbot/contracts/ipc";
import { router } from "expo-router";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { draftThreadId, forgetDraftThread } from "@/features/chat/model/composer-drafts";
import { useThreadWaits } from "@/features/workspace/components/use-live-workspace";
import type { MobileChannelStore } from "../model/channel-store";
import { type ChannelThreadWaits, channelThreadWaits } from "../model/channel-thread-list";
import { useChannelSubscription } from "./use-channels";

export function useChannelThreads(serverId: string, channelId: string): readonly ChannelSideThread[] {
  const { channelStore, subscribe } = useChannelSubscription(serverId);
  const snapshot = useCallback(() => channelStore.threadsOf(serverId, channelId), [channelStore, serverId, channelId]);
  return useSyncExternalStore(subscribe, snapshot);
}

export function useThreadParentId(serverId: string, id: string): string | null {
  const { channelStore, subscribe } = useChannelSubscription(serverId);
  return useSyncExternalStore(subscribe, () => channelStore.channelView(serverId, id).parent?.id ?? null);
}

export function useChannelThreadSupport(serverId: string): { supported: boolean; listed: boolean } {
  const { channelStore, subscribe } = useChannelSubscription(serverId);
  const supported = useSyncExternalStore(subscribe, () => channelStore.get(serverId).canUseThreads);
  const listed = useSyncExternalStore(subscribe, () => channelStore.get(serverId).threadsListed);
  return { supported, listed };
}

export function useChannelThreadWaits(serverId: string, threads: readonly ChannelSideThread[]): ChannelThreadWaits {
  const waits = useThreadWaits(serverId);
  return useMemo(() => channelThreadWaits(threads, waits), [threads, waits]);
}

export function useUnreadChannelThreads(
  serverId: string,
  channel: ChannelSummary,
): { count: number; newest: ChannelSideThread } | null {
  const threads = useChannelThreads(serverId, channel.id);
  return useMemo(() => {
    const unread = threads.filter((thread) => !thread.archived && thread.unreadCount > 0);
    const [newest] = unread;
    const total = unread.reduce((sum, thread) => sum + thread.unreadCount, 0);
    return newest && channel.unreadCount === total ? { count: unread.length, newest } : null;
  }, [threads, channel.unreadCount]);
}

export function newChannelThreadId(store: MobileChannelStore, serverId: string, channelId: string): string {
  const id = draftThreadId(serverId, channelId);
  if (!store.threadsOf(serverId, channelId).some((thread) => thread.id === id)) return id;
  forgetDraftThread(serverId, channelId);
  return draftThreadId(serverId, channelId);
}

export function openChannelThread(serverId: string, channelId: string, threadId: string, inThread = false): void {
  if (inThread) router.setParams<"/channel-thread/[threadId]">({ threadId });
  else router.push({ pathname: "/channel-thread/[threadId]", params: { serverId, channelId, threadId } });
}
