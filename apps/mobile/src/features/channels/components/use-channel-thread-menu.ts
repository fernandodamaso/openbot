import type { ChannelSideThread } from "@openbot/contracts/ipc";
import { router } from "expo-router";
import { useCallback, useMemo } from "react";
import { useCSSVariable } from "uniwind";
import {
  type ChatThreadMenu,
  DRAFT_THREAD_ID,
  MAIN_THREAD_ID,
  menuTitle,
} from "@/features/chat/components/chat-thread-menu";
import { useHeldOrder, useOrderVisit } from "@/features/workspace/components/use-held-order";
import type { MenuAction } from "@/shared/components/menu-view";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import type { MobileChannelStore } from "../model/channel-store";
import { sortedOpenThreads } from "../model/channel-thread-list";
import {
  newChannelThreadId,
  openChannelThread,
  useChannelThreadSupport,
  useChannelThreads,
  useChannelThreadWaits,
} from "./use-channel-threads";

const THREAD_PREFIX = "thread:";
const THREADS_IN_MENU = 12;

export function useChannelThreadMenu({
  store,
  serverId,
  channelId,
  activeId,
  closed,
}: {
  store: MobileChannelStore;
  serverId: string;
  channelId: string;
  activeId: string;
  closed: boolean;
}): ChatThreadMenu | undefined {
  const { t } = useText();
  const { supported, listed } = useChannelThreadSupport(serverId);
  const threads = useChannelThreads(serverId, channelId);
  const waits = useChannelThreadWaits(serverId, threads);
  const warning = String(useCSSVariable("--openbot-warning-text"));
  const accent = String(useCSSVariable("--openbot-accent-text"));
  const extendOrder = useCallback(
    (held: readonly string[] | null) => sortedOpenThreads(threads, waits, held).map((thread) => thread.id),
    [threads, waits],
  );
  const order = useHeldOrder(useOrderVisit(serverId, `${channelId}:${activeId}`), listed, extendOrder);
  return useMemo(() => {
    if (!supported) return undefined;
    const open = sortedOpenThreads(threads, waits, order);
    const inThread = activeId !== MAIN_THREAD_ID;
    const needsYou = (thread: ChannelSideThread) => thread.id !== activeId && waits.has(thread.id);
    const calls = (thread: ChannelSideThread) => thread.id !== activeId && (needsYou(thread) || thread.unreadCount > 0);
    const active = open.find((thread) => thread.id === activeId);
    const first = open.slice(0, THREADS_IN_MENU);
    const shown = active && !first.includes(active) ? [active, ...first.slice(0, -1)] : first;
    const actions: MenuAction[] = [
      {
        id: "more",
        title: "",
        displayInline: true,
        subactions: [
          {
            id: DRAFT_THREAD_ID,
            title: t("mobile.chat.threads.new"),
            image: "plus",
            attributes: { disabled: closed || activeId === DRAFT_THREAD_ID },
          },
          { id: "all", title: t("mobile.chat.threads.all"), image: "list.bullet" },
          { id: "info", title: t("mobile.chat.pullInfo.channel"), image: "info.circle" },
        ],
      },
      {
        id: "threads",
        title: "",
        displayInline: true,
        subactions: [
          {
            id: MAIN_THREAD_ID,
            title: t("mobile.chat.threads.main"),
            image: "bubble.left.and.bubble.right",
            state: inThread ? "off" : "on",
          },
          ...shown.map(
            (thread): MenuAction => ({
              id: `${THREAD_PREFIX}${thread.id}`,
              title: menuTitle(thread.title),
              ...(calls(thread)
                ? { image: "circle.fill", imageColor: needsYou(thread) ? warning : accent }
                : { image: "link" }),
              state: thread.id === activeId ? "on" : "off",
            }),
          ),
        ],
      },
    ];
    const onPressAction = (id: string) => {
      void haptics.selection();
      if (id === MAIN_THREAD_ID) {
        if (inThread) router.dismissTo({ pathname: "/channel/[channelId]", params: { channelId, serverId } });
      } else if (id === DRAFT_THREAD_ID)
        openChannelThread(serverId, channelId, newChannelThreadId(store, serverId, channelId), inThread);
      else if (id === "all") router.push({ pathname: "/channel-threads", params: { serverId, channelId } });
      else if (id === "info") router.push({ pathname: "/channel-info/[channelId]", params: { channelId, serverId } });
      else if (id.startsWith(THREAD_PREFIX)) {
        const threadId = id.slice(THREAD_PREFIX.length);
        if (threadId !== activeId) openChannelThread(serverId, channelId, threadId, inThread);
      }
    };
    const calling = open.filter(calls);
    return {
      actions,
      onPressAction,
      attention: calling.length,
      color: calling.some(needsYou) ? warning : accent,
      inThread,
      threadCount: open.length,
    };
  }, [supported, threads, waits, order, activeId, closed, channelId, serverId, store, warning, accent, t]);
}
