import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import {
  type ChannelSummary,
  SIDEBAR_CHAT_ORDERS,
  type SidebarChatOrder,
  sidebarChatOrderSortsSections,
} from "@openbot/contracts/ipc";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { GlassView } from "expo-glass-effect";
import { type Href, router, Stack, useIsFocused } from "expo-router";
import { Button, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  type GestureResponderEvent,
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewInstance,
  type ViewStyle,
} from "react-native";
import Animated, {
  cancelAnimation,
  FadeOut,
  ReduceMotion,
  useAnimatedReaction,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { CROWD_TOP } from "@/features/agents/components/agent-crowd";
import {
  type AgentListRevealState,
  AgentListRowReveal,
  useAgentListReveal,
} from "@/features/agents/components/agent-list-reveal";
import { AgentListRow } from "@/features/agents/components/agent-list-row";
import { chatRowSlideIn, chatRowSlideOut, usePinMotion } from "@/features/agents/components/agent-pin-motion";
import { AgentGroupHeader } from "@/features/agents/components/agent-wait-badge";
import {
  AgentThreadReplies,
  AttentionQueueSection,
  attentionQueueEntries,
  entryChannel,
  type QueueEntry,
  splitAttentionQueue,
} from "@/features/agents/components/attention-queue-section";
import {
  ChatDragProvider,
  type ChatDragScreen,
  sectionDragKey,
  useChatDropTarget,
} from "@/features/agents/components/chat-drag";
import { ChatListRail } from "@/features/agents/components/chat-list-rail";
import { CHAT_ROW_LEFT_INSET, CHAT_ROW_RIGHT_INSET } from "@/features/agents/components/chat-row";
import { ChatRowActivationContext, createChatRowActivation } from "@/features/agents/components/chat-row-activation";
import { EmptyAgentsScene, type WelcomeHandOff } from "@/features/agents/components/empty-agents-scene";
import {
  HOME_CARD_RADIUS,
  HomeCardBackdrop,
  HomeCardRow,
  HomeCardTop,
  useHomeCard,
} from "@/features/agents/components/home-backdrop-card";
import { PinnedAgentsGrid } from "@/features/agents/components/pinned-agents-grid";
import {
  listLayoutMotion,
  markSectionToggle,
  SectionRow,
  useSectionScrollSpace,
  useShownRows,
} from "@/features/agents/components/section-motion";
import { SidebarSectionHeader } from "@/features/agents/components/sidebar-section-header";
import { type ListDrag, useListOrderHold } from "@/features/agents/components/use-list-order-hold";
import {
  type ChatListRow as ChatListRowOf,
  channelAgentLookup,
  chatListRows,
  chatListSectionIds,
  sameChannelFace,
} from "@/features/agents/model/chat-list-rows";
import { useAttentionQueue } from "@/features/agents/model/use-attention-queue";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { serverOpenShown } from "@/features/analytics/server-open";
import {
  AppUpdateBlock,
  AppUpdateSpacer,
  useAppUpdateHeader,
} from "@/features/app-update/components/app-update-header";
import {
  OtaUpdateBlock,
  OtaUpdateSpacer,
  useOtaUpdateBanner,
} from "@/features/app-update/components/ota-update-banner";
import { useAppUpdate } from "@/features/app-update/model/app-update";
import { ChannelListRow } from "@/features/channels/components/channel-list";
import { useChannelRequests } from "@/features/channels/components/use-channel-requests";
import { useChannels } from "@/features/channels/components/use-channels";
import { useApplyThreadRead } from "@/features/chat/components/use-agent-thread-reads";
import { LowPowerBlock, LowPowerSpacer, useLowPowerBanner } from "@/features/low-power/components/low-power-banner";
import { OnboardingFlow } from "@/features/onboarding/components/onboarding-flow";
import { useHomeOnboarding } from "@/features/onboarding/context/home-onboarding-context";
import { useRatingAskGate } from "@/features/rating-ask/model/use-rating-ask-gate";
import { drawerPerfProbe } from "@/features/screen-metrics/drawer-perf-probe";
import { perfMarks } from "@/features/screen-metrics/perf-marks";
import { workloadProbe } from "@/features/screen-metrics/workload-probe";
import {
  HOME_SEARCH_HEIGHT,
  HomeSearchBar,
  HomeSearchList,
  HomeSearchResults,
  useHomeSearch,
} from "@/features/search/components/home-search";
import { setHomeSearchUnavailable } from "@/features/search/model/home-search-request";
import { useAppDrawer, useServerSwitching } from "@/features/servers/components/app-drawer-shell";
import { PlanLimitsHeaderButton } from "@/features/servers/components/plan-limits-header-button";
import { usePlanLimits } from "@/features/servers/model/plan-limits";
import { saveChatOrderPreference, useChatOrderPreference } from "@/features/settings/model/chat-order";
import { useMutedAgentIds } from "@/features/settings/model/notification-levels";
import { ConnectionHeaderStatus } from "@/features/workspace/components/connection-header-status";
import { useWaitingChatIds } from "@/features/workspace/components/use-agent-activity";
import { useHomeThreadState } from "@/features/workspace/components/use-home-thread-state";
import { useUnreadAgentIds, useUnreadCounts } from "@/features/workspace/components/use-live-workspace";
import {
  type MobileAgent,
  type MobileWorkspaceActions,
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { canAddChatPin } from "@/features/workspace/model/agent-pins";
import type { DropChange } from "@/features/workspace/model/chat-drag";
import { sameAgentsApartFromMessage, sameAgentsApartFromPreview } from "@/features/workspace/model/directory-agents";
import { showsOnline } from "@/features/workspace/model/server-status";
import {
  type MobileSidebarItem,
  mobileSidebarItems,
  mobileUnreadItems,
  mobileWaitingItems,
} from "@/features/workspace/model/sidebar-layout";
import { SplitPaneLayers, useColumnWidth, useSplitLayout } from "@/shared/components/adaptive-split";
import { AndroidBlurTarget } from "@/shared/components/android-header-blur";
import { useAppLoadingOverlay, useScreenLoadingLabel } from "@/shared/components/app-loading-overlay";
import { CornerSafeArea } from "@/shared/components/corner-safe-area";
import { ElementSlot, useElementSlot } from "@/shared/components/element-slot";
import { LargeTitleBar, useLargeTitleScroll } from "@/shared/components/large-title";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import { LoadFailedView, RetryLine } from "@/shared/components/states/state-views";
import { useChromeGlass } from "@/shared/lib/chrome-glass";
import { haptics } from "@/shared/lib/haptics";
import { EASE_OUT } from "@/shared/lib/motion-values";
import { BAR_BUTTON_SIZE, NATIVE_BAR_HEIGHT, useBarTop } from "@/shared/lib/native-bar";
import { isAndroid, isIOS } from "@/shared/lib/platform";
import { currentText, useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { useLiquidGlass } from "@/shared/lib/use-liquid-glass";
import { Ellipsis, EllipsisVertical, Layers as Layers3, MessagesSquare, PanelLeft, WifiOff } from "@/shared/ui/icons";

const ONBOARDING_EXIT = FadeOut.duration(220).easing(EASE_OUT);
const CARD_MOVE = { duration: 240, easing: EASE_OUT, reduceMotion: ReduceMotion.Never };
const LIST_DRAW_DISTANCE = 800;
const LIST_DRAG_DRAW_DISTANCE = 4000;
const LIST_SWITCH_DRAW_DISTANCE = 50;
const LIST_DRAW_DISTANCE_STEP = 250;
const LIST_DRAW_DISTANCE_STEP_MS = 50;
const LIST_ROW_SIZE = 68;

interface ChatRowTarget {
  agent?: MobileAgent;
  channel?: ChannelSummary;
  serverId?: string;
  channelAgents?: ReadonlyMap<string, MobileAgent>;
}

const TransitioningChatRow = memo(function TransitioningChatRow({
  agent,
  channel,
  serverId,
  channelAgents,
  reveal,
  replies,
}: ChatRowTarget & {
  reveal: AgentListRevealState;
  replies?: readonly QueueEntry[] | undefined;
}) {
  const motion = usePinMotion(agent?.id ?? channel?.id ?? "");
  return (
    <Animated.View
      collapsable={false}
      entering={motion === "unpin" && !reveal.reducedMotion ? chatRowSlideIn : undefined}
      exiting={motion === "pin" ? chatRowSlideOut : undefined}
    >
      <AgentListRowReveal reveal={reveal} skip={motion === "unpin"}>
        {agent ? (
          <>
            <AgentListRow agent={agent} />
            {replies && serverId ? <AgentThreadReplies serverId={serverId} entries={replies} /> : null}
          </>
        ) : channel && serverId && channelAgents ? (
          <ChannelListRow
            channel={channel}
            serverId={serverId}
            agents={channelAgents}
            leftInset={CHAT_ROW_LEFT_INSET}
            rightInset={CHAT_ROW_RIGHT_INSET}
          />
        ) : null}
      </AgentListRowReveal>
    </Animated.View>
  );
});

function SectionDropTarget({ sectionId, children }: { sectionId: string; children: ReactNode }) {
  const ref = useChatDropTarget(sectionDragKey(sectionId));
  return (
    <View ref={ref} collapsable={false}>
      {children}
    </View>
  );
}

function applyChatDrop(workspace: MobileWorkspaceActions, serverId: string, change: DropChange) {
  if (change.pins && !workspace.setChatPins(serverId, change.pins)) return;
  if (!change.move) return;
  workspace.moveSidebarChat(serverId, change.move).catch((error: unknown) => {
    const text = currentText();
    showFailureAlert(
      error,
      "agent",
      text.t("mobile.agent.section.moveFailed"),
      text.errorMessage(error, text.t("mobile.agent.section.tryAgain")),
    );
  });
}

const CHAT_ORDER_LABEL = {
  manual: "mobile.agent.home.sort.manual",
  recent: "mobile.agent.home.sort.recent",
  "unread-group": "mobile.agent.home.sort.unreadGroup",
  "unread-first": "mobile.agent.home.sort.unreadFirst",
} as const satisfies Record<SidebarChatOrder, MobileTextKey>;

function changeChatOrder(order: SidebarChatOrder): void {
  if (order === useChatOrderPreference.getState().order) return;
  void haptics.selection();
  void saveChatOrderPreference(order).catch(() => undefined);
}

type ChatListRow = ChatListRowOf<MobileSidebarItem>;

const NO_CHAT_IDS: ReadonlySet<string> = new Set();
const NO_ROWS: readonly ChatListRow[] = [];
const NO_SECTION_IDS: readonly string[] = [];
const NO_REPLY_ENTRIES: ReadonlyMap<string, readonly QueueEntry[]> = new Map();

function sameReplyEntries(
  previous: ReadonlyMap<string, readonly QueueEntry[]>,
  next: ReadonlyMap<string, readonly QueueEntry[]>,
): boolean {
  if (previous === next) return true;
  if (previous.size !== next.size) return false;
  for (const [agentId, entries] of next) {
    const kept = previous.get(agentId);
    if (
      !kept ||
      kept.length !== entries.length ||
      entries.some(
        (entry, index) =>
          entry.item !== kept[index]?.item ||
          entry.kind !== kept[index]?.kind ||
          !sameChannelFace(kept[index]?.agent, entry.agent),
      )
    )
      return false;
  }
  return true;
}

function listRowKey(row: ChatListRow) {
  return row.key;
}

const HEADER_RIPPLE = { borderless: true, radius: 20 } as const;
const PANE_BAR_HEIGHT = NATIVE_BAR_HEIGHT;

function HeaderGlass({
  glass,
  capsule = false,
  children,
}: {
  glass: ViewStyle;
  capsule?: boolean;
  children: ReactNode;
}) {
  const liquidGlass = useLiquidGlass();
  if (isAndroid) {
    return (
      <View className="size-10 items-center justify-center overflow-hidden rounded-full" style={glass}>
        {children}
      </View>
    );
  }
  return (
    <GlassView
      glassEffectStyle={liquidGlass ? "regular" : "none"}
      style={{
        alignItems: "center",
        backgroundColor: liquidGlass ? "transparent" : glass.backgroundColor,
        borderCurve: "continuous",
        borderRadius: BAR_BUTTON_SIZE / 2,
        height: BAR_BUTTON_SIZE,
        justifyContent: "center",
        minWidth: BAR_BUTTON_SIZE,
        overflow: "hidden",
        paddingHorizontal: capsule ? 4 : 0,
      }}
    >
      {children}
    </GlassView>
  );
}

function HeaderIconButton({
  accessibilityLabel,
  glass,
  children,
  onPress,
}: {
  accessibilityLabel: string;
  glass: ViewStyle;
  children: React.ReactNode;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      android_ripple={HEADER_RIPPLE}
      className="size-12 items-center justify-center rounded-full"
      style={({ pressed }) => (isIOS && pressed ? { opacity: 0.6 } : undefined)}
      onPress={onPress}
    >
      <HeaderGlass glass={glass}>{children}</HeaderGlass>
    </Pressable>
  );
}

function openFromMenu(href: Href): void {
  void haptics.impact("soft");
  router.push(href);
}

export function ConnectedScreen({ variant = "screen" }: { variant?: "screen" | "pane" }) {
  const pane = variant === "pane";
  const { t, sourceText } = useText();
  const { isLoaderPresent } = useAppLoadingOverlay();
  const { openDrawer, serverListShown } = useAppDrawer();
  const serverSwitching = useServerSwitching();
  const workspace = useMobileWorkspaceReader();
  const chatOrder = useChatOrderPreference((state) => state.order);
  const sameListedAgents = chatOrder === "manual" ? sameAgentsApartFromMessage : sameAgentsApartFromPreview;
  const agentRecords = useMobileWorkspaceSelector((current) => current.agentRecords);
  const subscribeAgentTimestamps = useCallback(
    (listener: () => void) => (chatOrder === "manual" ? () => undefined : agentRecords.subscribeUpdatedAt(listener)),
    [chatOrder, agentRecords],
  );
  const updatedAtRevision = useSyncExternalStore(subscribeAgentTimestamps, () =>
    chatOrder === "manual" ? 0 : agentRecords.updatedAtRevision(),
  );
  const sidebarByServer = useMobileWorkspaceSelector((current) => current.sidebarByServer);
  const agents = useMobileWorkspaceSelector((current) => current.agents, sameListedAgents);
  const listedActiveAgents = useMobileWorkspaceSelector((current) => current.activeAgents, sameListedAgents);
  const activeAgents = useMemo(() => {
    if (chatOrder === "manual" || updatedAtRevision === 0) return listedActiveAgents;
    return listedActiveAgents.map((agent) => agentRecords.get(agent.serverId, agent.id) ?? agent);
  }, [chatOrder, updatedAtRevision, listedActiveAgents, agentRecords]);
  const activeServer = useMobileWorkspaceSelector((current) => current.activeServer);
  const hiddenAgents = useMobileWorkspaceSelector((current) => current.hiddenAgents, sameListedAgents);
  const markAllRead = useMobileWorkspaceSelector((current) => current.markAllRead);
  const applyThreadRead = useApplyThreadRead();
  const pinnedAgentIds = useMobileWorkspaceSelector((current) => current.pinnedAgentIds);
  const pinnedChannelIds = useMobileWorkspaceSelector((current) => current.pinnedChannelIds);
  const folderPins = useMobileWorkspaceSelector((current) => current.folderPinsByServer[current.activeServer.id]);
  const hiddenChannelIds = useMobileWorkspaceSelector((current) => current.hiddenChannelIds);
  const serverDirectoryError = useMobileWorkspaceSelector((current) => current.serverDirectoryError);
  const serverDirectoryState = useMobileWorkspaceSelector((current) => current.serverDirectoryState);
  const servers = useMobileWorkspaceSelector((current) => current.servers);
  const collapsedSectionIds = useMobileWorkspaceSelector((current) => current.collapsedSectionIds);
  const channels = useChannels(activeServer.id);
  const keptChannelAgents = useRef<ReadonlyMap<string, MobileAgent> | null>(null);
  const channelAgents = useMemo(() => {
    keptChannelAgents.current = channelAgentLookup(keptChannelAgents.current, agents, activeServer.id);
    return keptChannelAgents.current;
  }, [agents, activeServer.id]);
  const [foreground, muted] = useThemeColor(["foreground", "muted"]);
  const buttonGlass = useChromeGlass({ shadow: isIOS });
  const barBlurTarget = useRef<ViewInstance>(null);
  const iconColor = String(foreground);
  const mutedColor = String(muted);
  const hasSelectedServer = servers.some((server) => server.id === activeServer.id);
  const planLimits = usePlanLimits(activeServer.id);
  const showsPlanLimits = hasSelectedServer && planLimits.rows.length > 0;
  const showLoader =
    (serverDirectoryState === "loading" && servers.length === 0) ||
    (hasSelectedServer && activeServer.initialConnectionPending && channelAgents.size === 0);
  const chatOrderReady = useChatOrderPreference((state) => state.ready);
  const listReady = !showLoader && !isLoaderPresent && chatOrderReady;
  const onboarding = useHomeOnboarding();
  const onboardingReady = onboarding.active && !isLoaderPresent;
  const [welcomeHandOff, setWelcomeHandOff] = useState<WelcomeHandOff | null>(null);
  useEffect(() => {
    if (welcomeHandOff) setWelcomeHandOff(null);
  }, [welcomeHandOff]);
  const headerActions = listReady && !onboarding.active;
  useScreenLoadingLabel(
    "/connected",
    showLoader && !onboarding.active
      ? t(hasSelectedServer ? "mobile.agent.home.connecting" : "mobile.agent.home.loadingServers")
      : null,
  );
  const pinnedAgents = useMemo(() => {
    const byId = new Map(activeAgents.map((agent) => [agent.id, agent]));
    return pinnedAgentIds.flatMap((agentId) => byId.get(agentId) ?? []);
  }, [activeAgents, pinnedAgentIds]);
  const openChannels = useMemo(
    () => channels.channels.filter((channel) => !channel.archived && !hiddenChannelIds.includes(channel.id)),
    [channels.channels, hiddenChannelIds],
  );
  const pinnedChannels = useMemo(() => {
    const byId = new Map(openChannels.map((channel) => [channel.id, channel]));
    return pinnedChannelIds.flatMap((channelId) => byId.get(channelId) ?? []);
  }, [openChannels, pinnedChannelIds]);
  const hasHiddenChats =
    hiddenAgents.length > 0 ||
    channels.channels.some((channel) => !channel.archived && hiddenChannelIds.includes(channel.id));
  const hasPins = pinnedAgents.length + pinnedChannels.length > 0;
  const hasDeletedChannels = channels.supported && channels.channels.some((channel) => channel.archived);
  const unreadAgentIds = useUnreadAgentIds();
  const hasUnread = useMemo(() => {
    const unread = new Set(unreadAgentIds);
    return (
      channels.channels.some((channel) => channel.unreadCount > 0) ||
      agents.some((agent) => agent.serverId === activeServer.id && unread.has(agent.id))
    );
  }, [agents, activeServer.id, unreadAgentIds, channels.channels]);
  const mutedAgentIds = useMutedAgentIds(activeServer.id);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const activeServerOnline = showsOnline(activeServer);
  const showsPublishHint =
    activeServer.role === "owner" &&
    activeServer.hosted === false &&
    !activeServer.initialConnectionPending &&
    (activeServer.state === "offline" || activeServer.state === "connecting");
  const unpinnedAgents = useMemo(() => {
    const pinned = new Set(pinnedAgentIds);
    return activeAgents.filter((agent) => !pinned.has(agent.id));
  }, [activeAgents, pinnedAgentIds]);
  const sidebar = sidebarByServer[activeServer.id];
  const attentionQueue = useAttentionQueue(activeServer.id);
  const channelRequests = useChannelRequests(activeServer.id);
  const channelsById = useMemo(
    () => new Map(channels.channels.filter((channel) => !channel.archived).map((channel) => [channel.id, channel])),
    [channels.channels],
  );
  const { needs: queueEntries, replies: allReplyEntries } = useMemo(() => {
    const listed = new Set(activeAgents.map((agent) => agent.id));
    const serverAgents = agents.filter((agent) => agent.serverId === activeServer.id);
    return splitAttentionQueue(
      attentionQueueEntries(attentionQueue.data, serverAgents).filter(
        (entry) => listed.has(entry.agent.id) || entryChannel(entry, channelRequests.known, channelsById) !== null,
      ),
    );
  }, [attentionQueue.data, activeAgents, agents, activeServer.id, channelRequests, channelsById]);
  const keptReplyEntries = useRef<ReadonlyMap<string, readonly QueueEntry[]>>(NO_REPLY_ENTRIES);
  const replyEntries = useMemo<ReadonlyMap<string, readonly QueueEntry[]>>(() => {
    const next =
      mutedAgentIds.size === 0
        ? allReplyEntries
        : new Map([...allReplyEntries].filter(([agentId]) => !mutedAgentIds.has(agentId)));
    keptReplyEntries.current = sameReplyEntries(keptReplyEntries.current, next) ? keptReplyEntries.current : next;
    return keptReplyEntries.current;
  }, [allReplyEntries, mutedAgentIds]);
  const listedUnreadAgentIds = useMemo(() => {
    const unread = replyEntries.size === 0 ? unreadAgentIds : [...new Set([...unreadAgentIds, ...replyEntries.keys()])];
    return mutedAgentIds.size === 0 ? unread : unread.filter((agentId) => !mutedAgentIds.has(agentId));
  }, [unreadAgentIds, replyEntries, mutedAgentIds]);
  const canMarkAllRead = (hasUnread || replyEntries.size > 0) && !markingAllRead && activeServerOnline;
  const markAllChatsRead = useCallback(() => {
    if (!canMarkAllRead) return;
    void haptics.impact("soft");
    setMarkingAllRead(true);
    const threadReads = [...replyEntries.values()].flat().flatMap(({ item }) =>
      item.taskId && item.messageId
        ? [
            workspace()
              .markAgentThreadRead(
                { agentId: item.agentId, taskId: item.taskId, throughMessageId: item.messageId },
                activeServer.id,
              )
              .then((state) => applyThreadRead(activeServer.id, item.agentId, state)),
          ]
        : [],
    );
    void Promise.all([markAllRead(), ...threadReads])
      .catch((error: unknown) =>
        showFailureAlert(
          error,
          "settings",
          currentText().t("mobile.workspace.alert.markAllReadTitle"),
          currentText().t("mobile.workspace.alert.markAllReadBody"),
        ),
      )
      .finally(() => setMarkingAllRead(false));
  }, [canMarkAllRead, replyEntries, workspace, activeServer.id, applyThreadRead, markAllRead]);
  const queueChatIds = useMemo<ReadonlySet<string>>(
    () =>
      queueEntries.length > 0
        ? new Set(
            queueEntries.map(
              (entry) => entryChannel(entry, channelRequests.known, channelsById)?.channel.id ?? entry.agent.id,
            ),
          )
        : NO_CHAT_IDS,
    [queueEntries, channelRequests, channelsById],
  );
  const listedWaitingChatIds = useWaitingChatIds(activeServer.id, channelRequests.live);
  const queueShown =
    attentionQueue.supported &&
    !attentionQueue.isPending &&
    (attentionQueue.online || attentionQueue.data !== undefined);
  const waitingChatIds = queueShown ? NO_CHAT_IDS : listedWaitingChatIds;
  const chatIdsOutOfList = queueShown ? queueChatIds : listedWaitingChatIds;
  const unreadChatIds = useMemo(
    () =>
      chatOrder === "manual" || chatOrder === "recent"
        ? NO_CHAT_IDS
        : new Set<string>([
            ...listedUnreadAgentIds,
            ...openChannels.filter((channel) => channel.unreadCount > 0).map((channel) => channel.id),
          ]),
    [chatOrder, listedUnreadAgentIds, openChannels],
  );
  const [dragging, setDragging] = useState(false);
  const sortedItems = useMemo(() => {
    const layout = sidebar?.layout ?? null;
    const listedAgents = unpinnedAgents.filter((agent) => !chatIdsOutOfList.has(agent.id));
    const listedChannels = openChannels.filter(
      (channel) => !pinnedChannelIds.includes(channel.id) && !chatIdsOutOfList.has(channel.id),
    );
    const aside = chatOrder === "unread-group" ? unreadChatIds : null;
    return [
      ...mobileWaitingItems(
        layout,
        unpinnedAgents.filter((agent) => waitingChatIds.has(agent.id)),
        [...channelsById.values()].filter(
          (channel) => waitingChatIds.has(channel.id) && !pinnedChannelIds.includes(channel.id),
        ),
      ),
      ...(aside
        ? mobileUnreadItems(
            layout,
            listedAgents.filter((agent) => aside.has(agent.id)),
            listedChannels.filter((channel) => aside.has(channel.id)),
          )
        : []),
      ...mobileSidebarItems(layout, listedAgents, listedChannels, t, {
        recent: chatOrder === "recent",
        unreadFirst: chatOrder === "unread-first" ? unreadChatIds : null,
        aside,
        folderPins,
      }),
    ];
  }, [
    sidebar?.layout,
    unpinnedAgents,
    waitingChatIds,
    chatIdsOutOfList,
    openChannels,
    channelsById,
    pinnedChannelIds,
    folderPins,
    chatOrder,
    unreadChatIds,
    t,
  ]);
  const listDrag: ListDrag = dragging ? (chatOrder === "manual" ? "live" : "frozen") : null;
  const { hold: orderHold, items } = useListOrderHold(sortedItems, listDrag);
  const insets = useSafeAreaInsets();
  const barTop = useBarTop();
  const focused = useIsFocused();
  const homeCard = useHomeCard();
  const cardBackground = String(useThemeColor("background"));
  const [stageHeight, setStageHeight] = useState(0);
  const cardEdge = useSharedValue(-1);
  const cardServer = useSharedValue("");
  const scroll = useLargeTitleScroll(pane ? { headerHeight: barTop + PANE_BAR_HEIGHT } : undefined);
  const { headerHeight } = scroll;
  const search = useHomeSearch();
  const searchBarOffset = Math.max(0, headerHeight - insets.top);
  const serverId = activeServer.id;
  useEffect(() => {
    if (serverId) scroll.scrolled.set(0);
  }, [serverId, scroll.scrolled]);
  useEffect(() => {
    if (listReady && hasSelectedServer) serverOpenShown(serverId, activeServerOnline ? "live" : "saved");
  }, [listReady, hasSelectedServer, serverId, activeServerOnline]);
  const showAgentsScene =
    hasSelectedServer &&
    activeServerOnline &&
    activeAgents.length === 0 &&
    items.length === 0 &&
    !hasPins &&
    !sidebar?.error;
  const showsEmptyMessage = items.length === 0 && (!hasSelectedServer || activeAgents.length === 0);
  const addAgent = useCallback(() => {
    void haptics.impact("soft");
    router.push("/add-agent");
  }, []);
  const sceneShows = listReady && showAgentsScene;
  const searchShows = listReady && hasSelectedServer && !onboarding.active && !sceneShows;
  const appUpdate = useAppUpdate();
  const lowPowerBanner = useLowPowerBanner(searchShows);
  const updateShows = searchShows && !lowPowerBanner.notice;
  const updateHeader = useAppUpdateHeader(updateShows && appUpdate?.kind === "store" ? appUpdate : null);
  const otaBanner = useOtaUpdateBanner(updateShows && appUpdate?.kind === "ready" ? appUpdate : null);
  useRatingAskGate(
    !pane && searchShows && !search.open && !updateHeader.shown && !otaBanner.update && !lowPowerBanner.notice,
  );
  const { open: searchOpen, closeSearch } = search;
  useEffect(() => {
    if (!searchShows && searchOpen) closeSearch();
  }, [searchShows, searchOpen, closeSearch]);
  const updateExpanded = updateHeader.expanded;
  useEffect(() => {
    setHomeSearchUnavailable(listReady && (!searchShows || updateExpanded));
    return () => setHomeSearchUnavailable(false);
  }, [listReady, searchShows, updateExpanded]);
  const finishGate = onboarding.finish;
  const finishOnboarding = useCallback(
    (welcome?: WelcomeHandOff) => {
      setWelcomeHandOff(welcome ?? null);
      finishGate();
    },
    [finishGate],
  );
  const listReveal = useAgentListReveal(listReady, activeServer.id);
  const cardMotionOff = listReveal.reducedMotion || listReveal.finished;
  const listMissing = !listReady || sceneShows || onboarding.active;
  useEffect(() => {
    if (serverId && listMissing) serverListShown(serverId);
  }, [serverId, listMissing, serverListShown]);
  useEffect(() => {
    if (serverId) drawerPerfProbe?.mark("selected");
  }, [serverId]);
  useEffect(() => {
    if (serverId && listReveal.finished) drawerPerfProbe?.mark("shown");
  }, [serverId, listReveal.finished]);
  const layoutStage = useCallback(
    (height: number) => {
      const edge = height - HOME_CARD_RADIUS;
      if (cardServer.get() === serverId || cardEdge.get() < 0 || cardMotionOff) {
        cancelAnimation(cardEdge);
        cardEdge.set(edge);
        cardServer.set(serverId);
        setStageHeight(height);
        return;
      }
      setStageHeight((current) => Math.max(current, height));
      cardEdge.set(
        withTiming(edge, CARD_MOVE, (finished) => {
          if (!finished) return;
          cardServer.set(serverId);
          scheduleOnRN(setStageHeight, height);
        }),
      );
    },
    [serverId, cardEdge, cardMotionOff, cardServer],
  );
  const unreadCounts = useUnreadCounts();
  const activeAgentIds = useMemo(() => activeAgents.map((agent) => agent.id), [activeAgents]);
  useHomeThreadState(activeServer.id, activeAgentIds);
  const keptRows = useRef<{ serverId: string; rows: readonly ChatListRow[] }>({ serverId: "", rows: NO_ROWS });
  const rows = useMemo(() => {
    const previous = keptRows.current.serverId === serverId ? keptRows.current.rows : NO_ROWS;
    const next = chatListRows(
      { items, collapsedSectionIds, unreadAgentIds: listedUnreadAgentIds, unreadCounts },
      previous,
    );
    keptRows.current = { serverId, rows: next };
    return next;
  }, [items, collapsedSectionIds, listedUnreadAgentIds, unreadCounts, serverId]);
  const shownRows = useShownRows(rows);
  const [activation, setActivation] = useState(() => ({ serverId, rows: createChatRowActivation() }));
  if (activation.serverId !== serverId)
    setActivation({ serverId, rows: createChatRowActivation({ asleep: serverSwitching }) });
  const rowActivation = activation.rows;
  useEffect(() => {
    if (!serverSwitching) rowActivation.wake();
  }, [rowActivation, serverSwitching]);
  useEffect(() => {
    if (!serverId) return;
    orderHold.cancel();
  }, [orderHold, serverId]);
  useEffect(() => {
    rowActivation.setKeys(shownRows.map(listRowKey));
  }, [rowActivation, shownRows]);
  const startListTouch = useCallback(() => {
    rowActivation.onTouchStart();
    orderHold.onTouchStart();
  }, [rowActivation, orderHold]);
  const endListTouch = useCallback(
    (event: GestureResponderEvent) => {
      rowActivation.onTouchEnd(event);
      orderHold.onTouchEnd(event);
    },
    [rowActivation, orderHold],
  );
  const keptSectionIds = useRef<readonly string[]>(NO_SECTION_IDS);
  const visibleSectionIds = useMemo(() => {
    keptSectionIds.current = chatListSectionIds(rows, keptSectionIds.current);
    return keptSectionIds.current;
  }, [rows]);
  const sidebarLayout = sidebar?.layout ?? null;
  const toggleSection = useCallback(
    (sectionId: string) => {
      markSectionToggle();
      workspace().toggleSectionCollapsed(serverId, sectionId, sidebarLayout?.order ?? []);
    },
    [serverId, sidebarLayout, workspace],
  );
  const renderRow = useCallback(
    ({ item: row }: { item: ChatListRow }) => {
      const { item } = row;
      return item.kind === "waiting" ? (
        <AgentListRowReveal reveal={listReveal}>
          <AgentGroupHeader kind="waiting" count={item.count} />
        </AgentListRowReveal>
      ) : item.kind === "unread" ? (
        <AgentListRowReveal reveal={listReveal}>
          <AgentGroupHeader kind="unread" count={item.count} />
        </AgentListRowReveal>
      ) : item.kind === "section" ? (
        <AgentListRowReveal reveal={listReveal}>
          <SectionDropTarget sectionId={item.id}>
            <SidebarSectionHeader
              key={`${serverId}:${item.id}`}
              id={item.id}
              name={item.name}
              title={item.title}
              parentName={item.parentName}
              custom={item.custom}
              empty={item.empty}
              unread={row.unread}
              visibleSectionIds={visibleSectionIds}
              collapsed={row.folderCollapsed}
              first={row.first}
              onToggle={toggleSection}
            />
          </SectionDropTarget>
        </AgentListRowReveal>
      ) : item.kind === "channel" ? (
        <TransitioningChatRow
          channel={item.channel}
          serverId={serverId}
          channelAgents={channelAgents}
          reveal={listReveal}
        />
      ) : (
        <TransitioningChatRow
          agent={item.agent}
          serverId={serverId}
          replies={replyEntries.get(item.agent.id)}
          reveal={listReveal}
        />
      );
    },
    [serverId, channelAgents, listReveal, toggleSection, visibleSectionIds, replyEntries],
  );
  const renderItem = useCallback(
    (info: { item: ChatListRow; index: number }) => (
      <SectionRow hidden={info.item.hidden} reducedMotion={listReveal.reducedMotion}>
        <HomeCardRow
          card={homeCard}
          background={cardBackground}
          serverId={serverId}
          cardServer={cardServer}
          settled={listReveal.finished}
        >
          {renderRow(info)}
        </HomeCardRow>
      </SectionRow>
    ),
    [renderRow, homeCard, cardBackground, serverId, cardServer, listReveal.finished, listReveal.reducedMotion],
  );
  const listRef = useRef<LegendListRef>(null);
  const listOffset = useSharedValue(Number.NaN);
  const listSharedValues = useMemo(() => ({ scrollOffset: listOffset }), [listOffset]);
  const [quietDrawDistance, setQuietDrawDistance] = useState(LIST_DRAW_DISTANCE);
  if (serverSwitching && quietDrawDistance !== LIST_SWITCH_DRAW_DISTANCE)
    setQuietDrawDistance(LIST_SWITCH_DRAW_DISTANCE);
  useEffect(() => {
    if (serverSwitching || quietDrawDistance >= LIST_DRAW_DISTANCE) return;
    const timer = setTimeout(
      () => setQuietDrawDistance((current) => Math.min(LIST_DRAW_DISTANCE, current + LIST_DRAW_DISTANCE_STEP)),
      LIST_DRAW_DISTANCE_STEP_MS,
    );
    return () => clearTimeout(timer);
  }, [serverSwitching, quietDrawDistance]);
  const drawDistance = dragging ? LIST_DRAG_DRAW_DISTANCE : quietDrawDistance;
  const columnWidth = useColumnWidth();
  const windowSize = useWindowDimensions();
  const estimatedListSize = useMemo(
    () => ({ width: columnWidth, height: windowSize.height }),
    [columnWidth, windowSize.height],
  );
  const scrolledValue = scroll.scrolled;
  const offsetRest = scroll.ownsInset ? 0 : -headerHeight;
  useAnimatedReaction(
    () => listOffset.get(),
    (offset, previous) => {
      if (previous === null || Number.isNaN(previous)) return;
      const listResetWithoutInset = offset === 0 && previous < 0;
      if (listResetWithoutInset) return;
      scrolledValue.set(offset - offsetRest);
    },
    [offsetRest],
  );
  const dragScroll = useRef({ offset: 0, content: 0, viewport: 0 });
  const contentInsetEnd = scroll.ownsInset ? 0 : insets.bottom;
  const readScrollEnd = useCallback(
    () => Math.max(offsetRest, dragScroll.current.content - dragScroll.current.viewport + contentInsetEnd),
    [offsetRest, contentInsetEnd],
  );
  const sectionScrollSpace = useSectionScrollSpace({
    shownRows,
    listRef,
    rowSize: LIST_ROW_SIZE,
    readScroll: () => ({ offset: scroll.scrolled.get() + offsetRest, end: readScrollEnd(), rest: offsetRest }),
    reducedMotion: listReveal.reducedMotion,
  });
  const pinCount = pinnedAgentIds.length + pinnedChannelIds.length;
  const editableLayout = activeServerOnline ? sidebarLayout : null;
  const dragScreen = useMemo<ChatDragScreen>(
    () => ({
      items,
      folderPins,
      naturalOrder: () => [...openChannels.map((channel) => channel.id), ...activeAgentIds],
      pins: [
        ...pinnedAgents.map((agent) => ({ kind: "agent" as const, id: agent.id })),
        ...pinnedChannels.map((channel) => ({ kind: "channel" as const, id: channel.id })),
      ],
      collapsedSectionIds,
      drops: editableLayout === null ? "none" : sidebarChatOrderSortsSections(chatOrder) ? "folders" : "positions",
      canPin: canAddChatPin(pinCount),
      scrollInsets: { top: headerHeight, bottom: insets.bottom + HOME_SEARCH_HEIGHT },
      beginScroll: () => {
        dragScroll.current.offset = scroll.scrolled.get() + offsetRest;
      },
      scrollBy: (delta) => {
        const state = dragScroll.current;
        const offset = Math.min(readScrollEnd(), Math.max(offsetRest, state.offset + delta));
        if (Math.abs(offset - state.offset) < 0.5) return false;
        state.offset = offset;
        void listRef.current?.scrollToOffset({ offset, animated: false });
        return true;
      },
      onDraggingChange: setDragging,
      onDrop: (_dragged, _target, change) => applyChatDrop(workspace(), serverId, change),
      readPins: () => workspace().readChatPins(serverId),
      layout: () => editableLayout,
    }),
    [
      items,
      pinnedAgents,
      pinnedChannels,
      collapsedSectionIds,
      editableLayout,
      chatOrder,
      folderPins,
      openChannels,
      activeAgentIds,
      pinCount,
      headerHeight,
      insets.bottom,
      scroll.scrolled,
      offsetRest,
      serverId,
      workspace,
      readScrollEnd,
    ],
  );
  const optionsActions = useMemo<MenuAction[]>(() => {
    const chatActions: MenuAction[] = [
      ...(hasSelectedServer
        ? [
            {
              id: "sort",
              title: t("mobile.agent.home.sort.title"),
              image: "arrow.up.arrow.down",
              subactions: SIDEBAR_CHAT_ORDERS.map(
                (order): MenuAction => ({
                  id: `sort:${order}`,
                  title: t(CHAT_ORDER_LABEL[order]),
                  state: order === chatOrder ? "on" : "off",
                }),
              ),
            } satisfies MenuAction,
            {
              id: "mark-all-read",
              title: t("mobile.agent.home.markAllRead"),
              image: "envelope.open",
              attributes: { disabled: !canMarkAllRead },
            } satisfies MenuAction,
          ]
        : []),
      ...(hasHiddenChats
        ? [{ id: "hidden-chats", title: t("mobile.agent.hidden.title"), image: "eye.slash" } satisfies MenuAction]
        : []),
      ...(hasDeletedChannels
        ? [{ id: "deleted-chats", title: t("mobile.app.route.deletedChannels"), image: "trash" } satisfies MenuAction]
        : []),
    ];
    return [
      {
        id: "add",
        title: "",
        displayInline: true,
        subactions: [
          { id: "add-agent", title: t("mobile.agent.home.addAgent"), image: "plus.circle" } satisfies MenuAction,
          ...(sidebar?.layout
            ? [
                {
                  id: "add-section",
                  title: t("mobile.agent.sectionForm.newTitle"),
                  image: "folder.badge.plus",
                } satisfies MenuAction,
              ]
            : []),
          ...(channels.supported
            ? [{ id: "add-channel", title: t("mobile.agent.home.newChannel"), image: "number" } satisfies MenuAction]
            : []),
        ],
      },
      ...(chatActions.length > 0 ? [{ id: "chats", title: "", displayInline: true, subactions: chatActions }] : []),
    ];
  }, [
    hasHiddenChats,
    hasDeletedChannels,
    hasSelectedServer,
    canMarkAllRead,
    channels.supported,
    sidebar?.layout,
    chatOrder,
    t,
  ]);

  const onPressOption = useCallback(
    (event: string) => {
      if (event === "add-section") router.push({ pathname: "/section-form", params: { serverId: activeServer.id } });
      if (event === "add-agent") router.push("/add-agent");
      if (event === "add-channel") router.push({ pathname: "/add-channel", params: { serverId: activeServer.id } });
      if (event === "hidden-chats") router.push("/hidden-chats");
      if (event === "deleted-chats") router.push({ pathname: "/deleted-chats", params: { serverId: activeServer.id } });
      if (event === "mark-all-read") markAllChatsRead();
      const order = SIDEBAR_CHAT_ORDERS.find((candidate) => event === `sort:${candidate}`);
      if (order) changeChatOrder(order);
    },
    [activeServer.id, markAllChatsRead],
  );
  const openServersButton = (
    <HeaderIconButton accessibilityLabel={t("mobile.agent.home.openServers")} glass={buttonGlass} onPress={openDrawer}>
      <PanelLeft color={iconColor} size={22} style={MIRROR_IN_RTL} />
    </HeaderIconButton>
  );
  const headerLeading = (
    <View className={pane ? "min-w-0 flex-1 flex-row items-center gap-2" : "flex-row items-center gap-2"}>
      {openServersButton}
      <ConnectionHeaderStatus server={hasSelectedServer ? activeServer : undefined} fill={pane} />
    </View>
  );
  const planLimitsButton = (
    <PlanLimitsHeaderButton
      serverId={activeServer.id}
      rows={planLimits.rows}
      accounts={planLimits.accounts}
      disabled={!planLimits.online}
      androidGlass={buttonGlass}
    />
  );
  const headerTrailing = (
    <View className="shrink-0 flex-row items-center gap-1">
      {showsPlanLimits ? (
        isAndroid ? (
          planLimitsButton
        ) : (
          <HeaderGlass glass={buttonGlass} capsule>
            {planLimitsButton}
          </HeaderGlass>
        )
      ) : null}
      <MenuView
        actions={optionsActions}
        onPressAction={(event) => onPressOption(event.nativeEvent.event)}
        style={{ height: 48, width: 48 }}
      >
        <View
          accessibilityLabel={t("mobile.agent.home.chatOptions")}
          accessibilityRole="button"
          accessible
          className="size-12 items-center justify-center"
        >
          <HeaderGlass glass={buttonGlass}>
            {isAndroid ? <EllipsisVertical color={iconColor} size={22} /> : <Ellipsis color={iconColor} size={22} />}
          </HeaderGlass>
        </View>
      </MenuView>
    </View>
  );

  const leadingSlot = useElementSlot(headerLeading);
  const trailingSlot = useElementSlot(headerTrailing);
  const renderHeaderLeading = useCallback(() => <ElementSlot slot={leadingSlot} />, [leadingSlot]);
  const renderHeaderTrailing = useCallback(() => <ElementSlot slot={trailingSlot} />, [trailingSlot]);
  const headerActionsShown = isAndroid && headerActions && !search.open;
  const onboardingShown = onboarding.active;
  const screenOptions = useMemo(
    () => ({
      headerShown: !onboardingShown,
      headerLeft: headerActionsShown ? renderHeaderLeading : undefined,
      headerRight: headerActionsShown ? renderHeaderTrailing : undefined,
      headerTintColor: foreground,
      headerTransparent: true,
      scrollEdgeEffects: { top: "hidden" as const },
      title: "",
    }),
    [onboardingShown, headerActionsShown, renderHeaderLeading, renderHeaderTrailing, foreground],
  );

  const railTree = pane ? (
    <ChatListRail
      header={openServersButton}
      pinnedAgents={pinnedAgents}
      pinnedChannels={pinnedChannels}
      items={items}
      serverId={activeServer.id}
      channelAgents={channelAgents}
      headerHeight={PANE_BAR_HEIGHT}
    />
  ) : null;

  const hasRows = rows.length > 0;
  const onListLoad = useCallback(() => {
    drawerPerfProbe?.mark("list");
    listOffset.set(offsetRest);
    serverListShown(serverId);
  }, [listOffset, offsetRest, serverId, serverListShown]);
  const onListLayout = useCallback(
    (event: LayoutChangeEvent) => {
      dragScroll.current.viewport = event.nativeEvent.layout.height;
      listReveal.onLayout();
    },
    [listReveal],
  );
  const onListContentSizeChange = useCallback(
    (_width: number, height: number) => {
      dragScroll.current.content = height;
      if (hasRows) {
        workloadProbe?.listShown();
        perfMarks.cacheStage("list");
      }
    },
    [hasRows],
  );
  const onStageLayout = useCallback(
    (event: LayoutChangeEvent) => {
      layoutStage(event.nativeEvent.layout.height);
    },
    [layoutStage],
  );
  const retrySidebar = useCallback(() => {
    void workspace()
      .refreshServer(activeServer.id)
      .catch(() => undefined);
  }, [workspace, activeServer.id]);
  const retryChannels = useCallback(() => {
    void channels.store.refresh(activeServer.id);
  }, [channels.store, activeServer.id]);
  const retryServers = useCallback(() => {
    void workspace()
      .refreshServers()
      .catch(() => undefined);
  }, [workspace]);
  const listItemLayoutAnimation = useMemo(
    () => listLayoutMotion(listReveal.finished && !serverSwitching, listReveal.reducedMotion),
    [listReveal.finished, listReveal.reducedMotion, serverSwitching],
  );
  const listStyle = useMemo(
    () => ({ marginLeft: insets.left, marginRight: insets.right }),
    [insets.left, insets.right],
  );
  const listContentContainerStyle = useMemo(
    () => ({
      paddingTop: scroll.ownsInset ? headerHeight : 0,
      paddingBottom: insets.bottom + HOME_SEARCH_HEIGHT + 24,
      ...(showsEmptyMessage ? { flexGrow: 1 } : null),
    }),
    [scroll.ownsInset, headerHeight, insets.bottom, showsEmptyMessage],
  );
  const listHeader = useMemo(
    () => (
      <View>
        <View onLayout={onStageLayout}>
          <AgentListRowReveal reveal={listReveal}>
            {hasSelectedServer ? <AppUpdateSpacer header={updateHeader} headerHeight={headerHeight} /> : null}
            {hasSelectedServer ? <OtaUpdateSpacer banner={otaBanner} /> : null}
            {hasSelectedServer ? <LowPowerSpacer banner={lowPowerBanner} /> : null}
            {sidebar?.error ? (
              <View className="px-4">
                <RetryLine message={sourceText(sidebar.error)} onRetry={retrySidebar} />
              </View>
            ) : null}
            {channels.supported && channels.error && !channels.listed ? (
              <View className="px-4">
                <RetryLine
                  message={t("mobile.channel.list.loadFailed")}
                  retrying={channels.loading}
                  onRetry={retryChannels}
                />
              </View>
            ) : null}
          </AgentListRowReveal>
          <PinnedAgentsGrid
            agents={pinnedAgents}
            animateLayout={!updateHeader.moving && !otaBanner.moving && !lowPowerBanner.moving}
            dropZone={dragging && !hasPins}
            reveal={listReveal}
          >
            {pinnedChannels.length > 0
              ? pinnedChannels.map((channel) => (
                  <ChannelListRow
                    key={channel.id}
                    channel={channel}
                    serverId={activeServer.id}
                    agents={channelAgents}
                    pinned
                  />
                ))
              : null}
          </PinnedAgentsGrid>
          <HomeCardTop
            card={homeCard}
            background={cardBackground}
            serverId={activeServer.id}
            cardServer={cardServer}
            settled={listReveal.finished}
          />
        </View>
        {queueShown ? (
          <HomeCardRow
            card={homeCard}
            background={cardBackground}
            serverId={activeServer.id}
            cardServer={cardServer}
            settled={listReveal.finished}
          >
            <AttentionQueueSection
              serverId={activeServer.id}
              queue={attentionQueue}
              entries={queueEntries}
              replies={replyEntries}
              requests={channelRequests.known}
              channels={channelsById}
              channelAgents={channelAgents}
            />
          </HomeCardRow>
        ) : null}
      </View>
    ),
    [
      onStageLayout,
      listReveal,
      hasSelectedServer,
      updateHeader,
      headerHeight,
      otaBanner,
      lowPowerBanner,
      sidebar?.error,
      sourceText,
      retrySidebar,
      channels.supported,
      channels.error,
      channels.listed,
      channels.loading,
      t,
      retryChannels,
      pinnedAgents,
      dragging,
      hasPins,
      pinnedChannels,
      activeServer.id,
      channelAgents,
      queueShown,
      attentionQueue,
      queueEntries,
      replyEntries,
      channelRequests,
      channelsById,
      homeCard,
      cardBackground,
      cardServer,
    ],
  );
  const listEmpty = useMemo(
    () =>
      serverDirectoryState === "error" && servers.length === 0 ? (
        <LoadFailedView
          icon={WifiOff}
          title={t("mobile.agent.home.serversFailed")}
          message={serverDirectoryError ? sourceText(serverDirectoryError) : t("mobile.agent.home.serversFailedBody")}
          onRetry={retryServers}
        />
      ) : servers.length === 0 ? (
        <View className="flex-1 items-center justify-center gap-5 px-8 py-16">
          <View className="size-16 items-center justify-center rounded-3xl bg-control">
            <Layers3 color={mutedColor} size={28} />
          </View>
          <View className="items-center gap-1.5">
            <Typography.Heading type="h4">{t("mobile.agent.home.noServers")}</Typography.Heading>
            <Typography.Paragraph align="center" className="text-text-secondary">
              {t("mobile.agent.home.noServersBody")}
            </Typography.Paragraph>
          </View>
          <Button size="md" onPress={onboarding.setUpComputer}>
            <Button.Label>{t("mobile.onboarding.computer.title")}</Button.Label>
          </Button>
          <Button size="md" variant="secondary" onPress={openDrawer}>
            <Button.Label>{t("mobile.agent.home.openServers")}</Button.Label>
          </Button>
        </View>
      ) : !hasSelectedServer ? (
        <View className="flex-1 items-center justify-center gap-5 px-8 py-16">
          <Typography.Heading type="h4">{t("mobile.agent.home.chooseServer")}</Typography.Heading>
          <Button size="md" variant="secondary" onPress={openDrawer}>
            <Button.Label>{t("mobile.agent.home.openServers")}</Button.Label>
          </Button>
        </View>
      ) : activeAgents.length === 0 && !activeServerOnline ? (
        <View className="flex-1 items-center justify-center gap-5 px-8 py-16">
          <WifiOff color={mutedColor} size={28} />
          <View className="items-center gap-1.5">
            <Typography.Heading type="h4">{t("mobile.agent.home.waiting")}</Typography.Heading>
            <Typography.Paragraph align="center" className="text-text-secondary">
              {showsPublishHint
                ? t("mobile.agent.home.waitingOwnerBody", { name: activeServer.name })
                : t("mobile.agent.home.waitingBody")}
            </Typography.Paragraph>
          </View>
        </View>
      ) : activeAgents.length === 0 ? (
        <EmptyAgentsScene onAddAgent={addAgent} />
      ) : undefined,
    [
      serverDirectoryState,
      servers.length,
      t,
      serverDirectoryError,
      sourceText,
      retryServers,
      mutedColor,
      onboarding.setUpComputer,
      openDrawer,
      hasSelectedServer,
      activeAgents.length,
      activeServerOnline,
      showsPublishHint,
      activeServer.name,
      addAgent,
    ],
  );

  const listTree = (
    <View className="flex-1 bg-background">
      <AndroidBlurTarget target={barBlurTarget} surface="canvas">
        {homeCard && !onboarding.active && !sceneShows ? (
          <HomeCardBackdrop
            height={headerHeight + stageHeight}
            top={headerHeight}
            edge={cardEdge}
            scrolled={scroll.scrolled}
            background={cardBackground}
            active={focused}
          />
        ) : null}
        <HomeSearchList search={search} barHeight={searchBarOffset}>
          {onboarding.active ? null : sceneShows ? (
            <EmptyAgentsScene
              onAddAgent={addAgent}
              style={{ paddingTop: insets.top + CROWD_TOP, paddingBottom: insets.bottom + 12 }}
              afterWelcome={welcomeHandOff}
            />
          ) : listReady ? (
            <ChatDragProvider screen={dragScreen}>
              <ChatRowActivationContext value={rowActivation}>
                <AnimatedLegendList
                  key={activeServer.id}
                  ref={listRef}
                  scrollEnabled={!dragging}
                  onLoad={onListLoad}
                  onLayout={onListLayout}
                  onContentSizeChange={onListContentSizeChange}
                  itemLayoutAnimation={listItemLayoutAnimation}
                  className={homeCard ? "flex-1" : "flex-1 bg-background"}
                  style={listStyle}
                  alwaysBounceVertical={false}
                  contentContainerStyle={listContentContainerStyle}
                  sharedValues={listSharedValues}
                  contentInsetAdjustmentBehavior={scroll.ownsInset ? "never" : "always"}
                  data={shownRows}
                  keyExtractor={listRowKey}
                  renderItem={renderItem}
                  extraData={renderItem}
                  recycleItems={false}
                  estimatedItemSize={LIST_ROW_SIZE}
                  estimatedListSize={estimatedListSize}
                  drawDistance={drawDistance}
                  onViewableItemsChanged={rowActivation.showVisible}
                  onTouchStart={startListTouch}
                  onTouchEnd={endListTouch}
                  onTouchCancel={endListTouch}
                  onScrollBeginDrag={orderHold.onScrollBeginDrag}
                  onScrollEndDrag={orderHold.onScrollEndDrag}
                  onMomentumScrollBegin={orderHold.onMomentumScrollBegin}
                  onMomentumScrollEnd={orderHold.onMomentumScrollEnd}
                  ListHeaderComponent={listHeader}
                  ListFooterComponent={sectionScrollSpace}
                  ListEmptyComponent={listEmpty}
                />
              </ChatRowActivationContext>
            </ChatDragProvider>
          ) : null}
        </HomeSearchList>
      </AndroidBlurTarget>

      {onboarding.active ? null : (
        <LargeTitleBar scroll={scroll} blurTarget={barBlurTarget} androidSurfaceOnScroll={homeCard}>
          <AppUpdateBlock header={updateHeader} scroll={scroll} hidden={search.open} />
          <OtaUpdateBlock banner={otaBanner} scroll={scroll} hidden={search.open} />
          <LowPowerBlock banner={lowPowerBanner} scroll={scroll} hidden={search.open} onScreen={focused} />
        </LargeTitleBar>
      )}

      {searchShows ? <HomeSearchResults search={search} barHeight={searchBarOffset} /> : null}

      {searchShows && !updateHeader.expanded ? <HomeSearchBar search={search} /> : null}

      {onboardingReady ? (
        <Animated.View exiting={ONBOARDING_EXIT} style={StyleSheet.absoluteFill}>
          <OnboardingFlow onFinish={finishOnboarding} />
        </Animated.View>
      ) : null}

      {pane ? (
        headerActions && !search.open ? (
          <CornerSafeArea
            cornerAdaptation="horizontal"
            style={{ position: "absolute", top: barTop, left: 0, right: 0, height: PANE_BAR_HEIGHT }}
          >
            {(barInsets) => (
              <View
                className="flex-1 flex-row items-center justify-between gap-2"
                pointerEvents="box-none"
                style={{
                  paddingLeft: barInsets.left + (isIOS ? 16 : 4),
                  paddingRight: barInsets.right + (isIOS ? 16 : 4),
                }}
              >
                {headerLeading}
                {headerTrailing}
              </View>
            )}
          </CornerSafeArea>
        ) : null
      ) : null}

      {pane ? null : <Stack.Screen options={screenOptions} />}

      {isIOS && headerActions && !pane ? (
        <>
          <Stack.Toolbar placement="left">
            <Stack.Toolbar.Button icon="sidebar.leading" hidden={search.open} onPress={openDrawer} />
            <Stack.Toolbar.View hidesSharedBackground hidden={search.open}>
              <ConnectionHeaderStatus server={hasSelectedServer ? activeServer : undefined} />
            </Stack.Toolbar.View>
          </Stack.Toolbar>
          <Stack.Toolbar placement="right">
            <Stack.Toolbar.View hidden={search.open || !showsPlanLimits}>{planLimitsButton}</Stack.Toolbar.View>
            <Stack.Toolbar.Menu
              icon="ellipsis"
              accessibilityLabel={t("mobile.agent.home.chatOptions")}
              separateBackground
              hidden={search.open}
            >
              <Stack.Toolbar.Menu inline>
                <Stack.Toolbar.MenuAction icon="plus.circle" onPress={() => openFromMenu("/add-agent")}>
                  {t("mobile.agent.home.addAgent")}
                </Stack.Toolbar.MenuAction>
                {sidebar?.layout ? (
                  <Stack.Toolbar.MenuAction
                    icon="folder.badge.plus"
                    onPress={() => openFromMenu({ pathname: "/section-form", params: { serverId: activeServer.id } })}
                  >
                    {t("mobile.agent.sectionForm.newTitle")}
                  </Stack.Toolbar.MenuAction>
                ) : null}
                {channels.supported ? (
                  <Stack.Toolbar.MenuAction
                    icon="number"
                    onPress={() => openFromMenu({ pathname: "/add-channel", params: { serverId: activeServer.id } })}
                  >
                    {t("mobile.agent.home.newChannel")}
                  </Stack.Toolbar.MenuAction>
                ) : null}
              </Stack.Toolbar.Menu>
              {hasSelectedServer || hasHiddenChats || hasDeletedChannels ? (
                <Stack.Toolbar.Menu inline>
                  {hasSelectedServer ? (
                    <Stack.Toolbar.Menu icon="arrow.up.arrow.down" title={t("mobile.agent.home.sort.title")}>
                      {SIDEBAR_CHAT_ORDERS.map((order) => (
                        <Stack.Toolbar.MenuAction
                          key={order}
                          isOn={order === chatOrder}
                          onPress={() => changeChatOrder(order)}
                        >
                          {t(CHAT_ORDER_LABEL[order])}
                        </Stack.Toolbar.MenuAction>
                      ))}
                    </Stack.Toolbar.Menu>
                  ) : null}
                  {hasSelectedServer ? (
                    <Stack.Toolbar.MenuAction
                      icon="envelope.open"
                      disabled={!canMarkAllRead}
                      onPress={markAllChatsRead}
                    >
                      {t("mobile.agent.home.markAllRead")}
                    </Stack.Toolbar.MenuAction>
                  ) : null}
                  {hasHiddenChats ? (
                    <Stack.Toolbar.MenuAction icon="eye.slash" onPress={() => openFromMenu("/hidden-chats")}>
                      {t("mobile.agent.hidden.title")}
                    </Stack.Toolbar.MenuAction>
                  ) : null}
                  {hasDeletedChannels ? (
                    <Stack.Toolbar.MenuAction
                      icon="trash"
                      onPress={() =>
                        openFromMenu({ pathname: "/deleted-chats", params: { serverId: activeServer.id } })
                      }
                    >
                      {t("mobile.app.route.deletedChannels")}
                    </Stack.Toolbar.MenuAction>
                  ) : null}
                </Stack.Toolbar.Menu>
              ) : null}
            </Stack.Toolbar.Menu>
          </Stack.Toolbar>
        </>
      ) : null}
    </View>
  );
  return pane ? <SplitPaneLayers list={listTree} rail={railTree} /> : listTree;
}

function NoChatOpen() {
  const { t } = useText();
  const muted = useThemeColor("muted");
  return (
    <View className="flex-1 items-center justify-center gap-5 bg-background px-8">
      <Stack.Screen options={{ headerShown: false, title: "" }} />
      <View className="size-16 items-center justify-center rounded-3xl bg-control">
        <MessagesSquare color={String(muted)} size={28} />
      </View>
      <View className="items-center gap-1.5">
        <Typography.Heading type="h4">{t("mobile.agent.home.noChatOpen")}</Typography.Heading>
        <Typography.Paragraph align="center" className="text-text-secondary">
          {t("mobile.agent.home.noChatOpenBody")}
        </Typography.Paragraph>
      </View>
    </View>
  );
}

export function ConnectedRoute() {
  return useSplitLayout() ? <NoChatOpen /> : <ConnectedScreen />;
}
