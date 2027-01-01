import type { ChannelSideThread } from "@openbot/contracts/ipc";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useNavigationState, useRoute } from "expo-router/react-navigation";
import { Separator, Typography } from "heroui-native";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { LinearTransition, ReduceMotion } from "react-native-reanimated";
import { ServerUnavailableView } from "@/features/servers/components/server-unavailable-view";
import { THREAD_ROW_EDGE } from "@/features/servers/components/thread-row-frame";
import { useHeldOrder, useOrderVisit } from "@/features/workspace/components/use-held-order";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { showsOnline } from "@/features/workspace/model/server-status";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { LargeTitleScrollView } from "@/shared/components/large-title";
import { RetryLine } from "@/shared/components/states/state-views";
import { haptics } from "@/shared/lib/haptics";
import { EASE_OUT } from "@/shared/lib/motion-values";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { Plus } from "@/shared/ui/icons";
import { ChannelAvatar } from "../components/channel-avatar";
import { ChannelThreadRow } from "../components/channel-thread-row";
import { useChannelThreadActions } from "../components/use-channel-thread-actions";
import { newChannelThreadId, useChannelThreads, useChannelThreadWaits } from "../components/use-channel-threads";
import { useChannels } from "../components/use-channels";
import { type ChannelThreadItem, channelThreadItems, sortedOpenThreads } from "../model/channel-thread-list";

const INITIAL_ROWS = 16;
const TITLE_AVATAR = 40;
const LIST_REFLOW = LinearTransition.duration(240).easing(EASE_OUT).reduceMotion(ReduceMotion.System);

const itemKey = (item: ChannelThreadItem) => item.key;

export function ChannelThreadsScreen() {
  const { t, format } = useText();
  const { serverId, channelId } = useLocalSearchParams<{ serverId: string; channelId: string }>();
  const { store, channels, canUseThreads, threadsListed, listed, error, loading } = useChannels(serverId);
  const channel = channels.find((item) => item.id === channelId);
  const online = useMobileWorkspaceSelector((workspace) =>
    workspace.servers.some((server) => server.id === serverId && showsOnline(server)),
  );
  const agents = useMobileWorkspaceSelector((workspace) => workspace.agents);
  const agentsById = useMemo(
    () => new Map(agents.filter((agent) => agent.serverId === serverId).map((agent) => [agent.id, agent])),
    [agents, serverId],
  );
  const threads = useChannelThreads(serverId, channelId);
  const waits = useChannelThreadWaits(serverId, threads);
  const threadActions = useChannelThreadActions(serverId);
  const [showAllArchived, setShowAllArchived] = useState(false);
  const [listWidth, setListWidth] = useState<number>();
  const canStart = online && canUseThreads && channel !== undefined && !channel.archived;

  const route = useRoute();
  const below = useNavigationState((state) => {
    const index = state.routes.findIndex((candidate) => candidate.key === route.key);
    return state.routes[index - 1]?.name;
  });
  const show = (threadId: string) => {
    const href = { pathname: "/channel-thread/[threadId]", params: { serverId, channelId, threadId } } as const;
    if (below === "channel-thread/[threadId]") router.dismissTo(href);
    else if (below === "channel/[channelId]") router.replace(href);
    else router.push(href);
  };
  const startThread = () => {
    void haptics.impact("soft");
    show(newChannelThreadId(store, serverId, channelId));
  };
  const latest = useRef({ show, run: threadActions.run });
  useLayoutEffect(() => {
    latest.current = { show, run: threadActions.run };
  });
  const openThread = useCallback((thread: ChannelSideThread) => latest.current.show(thread.id), []);
  const runAction = useCallback((thread: ChannelSideThread, id: string) => latest.current.run(thread, id), []);

  const extendOrder = useCallback(
    (held: readonly string[] | null) => sortedOpenThreads(threads, waits, held).map((thread) => thread.id),
    [threads, waits],
  );
  const order = useHeldOrder(useOrderVisit(serverId, channelId), threadsListed, extendOrder);
  const items = useMemo(
    () => channelThreadItems(threads, waits, order, showAllArchived),
    [threads, waits, order, showAllArchived],
  );
  const unavailable =
    items.length > 0 || (listed && canUseThreads && online) ? null : !online ? "offline" : listed ? "update" : null;
  const note = unavailable
    ? t(unavailable === "update" ? "mobile.server.threads.unsupported" : "mobile.server.threads.offline")
    : listed && !channel
      ? t("mobile.channel.form.gone")
      : items.length === 0 && !threadsListed
        ? t("mobile.server.threads.loading")
        : items.length === 0
          ? t(canStart ? "mobile.channel.threads.empty" : "mobile.server.threads.emptyList")
          : null;
  const loadFailed = online && error !== null && !loading && !threadsListed;

  const renderItem = ({ item, index }: { item: ChannelThreadItem; index: number }) => {
    if (item.kind === "thread")
      return (
        <>
          {items[index - 1]?.kind === "thread" ? <Separator className="mx-5 bg-grouped-border" /> : null}
          <ChannelThreadRow
            thread={item.thread}
            wait={item.wait}
            onPress={openThread}
            actions={threadActions.menu(item.thread)}
            onAction={runAction}
            slotWidth={listWidth}
          />
        </>
      );
    if (item.kind === "archived")
      return (
        <View className="flex-row items-center gap-1.5 px-5 pt-6 pb-1.5">
          <Typography.Paragraph
            accessibilityRole="header"
            className="font-semibold text-text-secondary"
            style={typeScale.rowTitle}
          >
            {t("mobile.server.threads.section.closed")}
          </Typography.Paragraph>
          <Typography.Paragraph className="text-muted" style={typeScale.caption}>
            {format.number(item.count)}
          </Typography.Paragraph>
        </View>
      );
    return (
      <Pressable
        accessibilityRole="button"
        className="min-h-11 justify-center self-start"
        style={({ pressed }) => ({ paddingHorizontal: THREAD_ROW_EDGE, opacity: pressed ? 0.6 : 1 })}
        onPress={() => {
          void haptics.selection();
          setShowAllArchived(true);
        }}
      >
        <Typography.Paragraph className="font-medium text-accent-text" style={typeScale.preview}>
          {t("mobile.server.threads.showAll", { count: item.count })}
        </Typography.Paragraph>
      </Pressable>
    );
  };

  return (
    <>
      {isAndroid ? (
        <AndroidHeaderButton
          placement="right"
          glass
          icon={Plus}
          accessibilityLabel={t("mobile.server.threads.new")}
          hidden={!canStart}
          onPress={startThread}
        />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="plus"
            accessibilityLabel={t("mobile.server.threads.new")}
            hidden={!canStart}
            onPress={startThread}
          />
        </Stack.Toolbar>
      )}
      <LargeTitleScrollView
        title={channel ? t("mobile.server.threads.agentTitle", { name: channel.name }) : t("mobile.app.route.threads")}
        leading={
          channel ? (
            <ChannelAvatar channel={channel} agents={agentsById} size={TITLE_AVATAR} serverId={serverId} />
          ) : undefined
        }
        renderScroll={(scrollProps, largeTitle) => (
          <Animated.FlatList
            {...scrollProps}
            removeClippedSubviews={false}
            onLayout={(event) => setListWidth(event.nativeEvent.layout.width)}
            data={items}
            keyExtractor={itemKey}
            renderItem={renderItem}
            initialNumToRender={INITIAL_ROWS}
            itemLayoutAnimation={LIST_REFLOW}
            ListHeaderComponent={
              <>
                {largeTitle}
                <View className="pt-1">
                  {unavailable ? (
                    <ServerUnavailableView serverId={serverId} cause={unavailable} message={note ?? undefined} />
                  ) : loadFailed ? (
                    <View className="px-5 py-2">
                      <RetryLine
                        message={t("mobile.channel.threads.loadFailed")}
                        onRetry={() => void store.refresh(serverId)}
                      />
                    </View>
                  ) : note ? (
                    <Typography.Paragraph className="px-5 py-4 text-muted" style={typeScale.preview}>
                      {note}
                    </Typography.Paragraph>
                  ) : null}
                </View>
              </>
            }
          />
        )}
      />
    </>
  );
}
