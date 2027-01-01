import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import type { AnchoredEndSpaceConfig, LegendListRef } from "@legendapp/list/react-native";
import { avatarHeadColor } from "@openbot/brand/bloub-avatar";
import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import { expandAttachmentReferences } from "@openbot/contracts/attachment-references";
import { keptPlacedChatPages, type PlacedChatPages, withChatPageTitles } from "@openbot/contracts/chat-page-links";
import { expandChatTagReferences } from "@openbot/contracts/chat-tag-references";
import {
  type AgentModelChoice,
  type AgentRuntimeSilentTurn,
  type AttachmentSummary,
  agentProviderName,
  type BrowserTakeoverRequest,
  promptQuestionText,
  type TurnRetryOffer,
} from "@openbot/contracts/ipc";
import { markdownCopyText, markdownInlinePlainText, markdownPlainText } from "@openbot/contracts/markdown-preview-text";
import { type MeetAction, meetLine } from "@openbot/team-client/meet-transcript";
import * as Crypto from "expo-crypto";
import { router, useIsFocused } from "expo-router";
import { Button, Spinner, Typography } from "heroui-native";
import {
  type ComponentProps,
  createContext,
  memo,
  type PropsWithChildren,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  AccessibilityInfo,
  Dimensions,
  type GestureResponderEvent,
  Keyboard,
  Pressable,
  type ScaledSize,
  type StyleProp,
  StyleSheet,
  View,
  type ViewInstance,
  type ViewStyle,
} from "react-native";
import { GestureDetector, type PanGesture } from "react-native-gesture-handler";
import { KeyboardEvents } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  FadeInDown,
  interpolate,
  Keyframe,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable, useUniwind } from "uniwind";
import { BloubAvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { ChatActivityGroup } from "@/features/chat/components/chat-activity-group";
import { ChatActivityRow, type ChatActivitySpec } from "@/features/chat/components/chat-activity-row";
import { ChatAppSuggestion, ChatMcpSignIn } from "@/features/chat/components/chat-app-suggestion";
import {
  type ApprovalDecision,
  type ApprovalScope,
  ChatApprovalCard,
} from "@/features/chat/components/chat-approval-card";
import {
  type ChatEventActions,
  ChatEventActionsContext,
  CompactionRow,
  NoticeRow,
  SiteEventRow,
  SkillEventRow,
} from "@/features/chat/components/chat-event-rows";
import { ChatExchangeGroup, ChatExchangeMarker } from "@/features/chat/components/chat-exchange-marker";
import { FoldToggleContext } from "@/features/chat/components/chat-fold";
import { ChatListStage } from "@/features/chat/components/chat-list-stage";
import { ChatMarkdown, chatMarkdownHasTable, openMessageLink } from "@/features/chat/components/chat-markdown";
import { ChatMemoryChanges } from "@/features/chat/components/chat-memory-changes";
import { ChatPlan } from "@/features/chat/components/chat-plan";
import { ChatQuestionPrompt } from "@/features/chat/components/chat-question-prompt";
import { ChatReplyReference } from "@/features/chat/components/chat-reply-reference";
import {
  RoutineGroupsContext,
  type RoutineGroupsState,
  RoutineMarkerRow,
  RoutineOpenContext,
  RoutineRunGroupRow,
  routineGroupKind,
} from "@/features/chat/components/chat-routine-marker";
import {
  ChatSkillSuggestion,
  type SkillSuggestionReply,
  SkillSuggestionReplyContext,
} from "@/features/chat/components/chat-skill-suggestion";
import { ChatSubagents } from "@/features/chat/components/chat-subagents";
import { ChatTurnStepsRow } from "@/features/chat/components/chat-turn-steps-row";
import { useActivityPresence, useHeldActivitySpace } from "@/features/chat/components/use-activity-presence";
import { CHAT_ROW_GAP, type ChatMotion, FOCUS_GAP } from "@/features/chat/components/use-chat-motion";
import { useFoldScrollAnchor } from "@/features/chat/components/use-fold-scroll-anchor";
import { useListPlacement } from "@/features/chat/components/use-list-placement";
import {
  ArrivalEntrancesContext,
  useArrivalEntrance,
  useMessageArrivals,
} from "@/features/chat/components/use-message-arrivals";
import type { QuestionPromptController } from "@/features/chat/components/use-question-prompt";
import { type ReplyJumpState, useReplyJump } from "@/features/chat/components/use-reply-jump";
import { approvalTitle } from "@/features/chat/model/approval-text";
import { chatListView } from "@/features/chat/model/chat-list-view";
import {
  answersAbovePlacedFiles,
  type ChatBubbleMessage,
  type ChatMarkerGroup,
  type ChatMessage,
  chatRowHolding,
  chatRowIndex,
  firstChatRowOf,
  indexChatMessages,
  stoppedReplyFailed,
} from "@/features/chat/model/chat-messages";
import { decodeHtmlEntities } from "@/features/chat/model/html-entities";
import type { TurnStepsSummary } from "@/features/chat/model/turn-thinking";
import { ChatCustomWidgetCard } from "@/features/custom-widgets/components/chat-custom-widget-card";
import { readableOn } from "@/features/onboarding/model/onboarding-colors";
import { MeetModelMenu } from "@/features/servers/components/meet-model-menu";
import { useRemoteChatContent } from "@/features/servers/model/use-remote-chat-content";
import { useAgentAccessLevels } from "@/features/servers/model/use-server-roles";
import { useChatBackdrop } from "@/features/settings/model/chat-backdrop";
import { useChatRowShown, useThinkingDisplayPreference } from "@/features/settings/model/chat-details";
import {
  MEMBER_BUBBLE_SHARE,
  PLAIN_BUBBLE_SHARE,
  tintedMessageColor,
  useCustomMessageColor,
  useMessageColor,
} from "@/features/settings/model/message-color";
import { useRoutineCollapsePreference } from "@/features/settings/model/routine-collapse";
import { stopReadAloud } from "@/features/voice/model/message-reading";
import { useSilentTurn } from "@/features/workspace/components/use-agent-activity";
import { useConnectionAppearance } from "@/features/workspace/components/use-connection-appearance";
import { type MobileAgent, useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { agentActivityMood, type MobileAgentActivity } from "@/features/workspace/model/agent-activity";
import type { PendingApproval } from "@/features/workspace/model/pending-approvals";
import type { AroundLoad } from "@/features/workspace/model/workspace-types";
import { useColumnWidth } from "@/shared/components/adaptive-split";
import { MenuView } from "@/shared/components/menu-view";
import { LoadFailedView, RetryLine } from "@/shared/components/states/state-views";
import { useSystemFontScale } from "@/shared/lib/font-scale";
import { haptics } from "@/shared/lib/haptics";
import { mixColor } from "@/shared/lib/mix-color";
import { useLoopingMotionPreference, useReducedMotion } from "@/shared/lib/motion";
import { EASE_OUT } from "@/shared/lib/motion-values";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { END_X } from "@/shared/lib/text-direction";
import { useScreenReader } from "@/shared/lib/use-screen-reader";
import { CirclePause, CircleX, Clock, GitFork, MessageCircleX, TriangleAlert } from "@/shared/ui/icons";
import { attachmentGroups, isStackImage } from "../model/attachment-groups";
import { type BubbleTone, bubbleTone } from "../model/bubble-tone";
import { parseFinishedChatMarkdown, preloadChatMarkdown } from "../model/chat-markdown-parser";
import { mentionDraft } from "../model/chat-mentions";
import type { ChatTarget } from "../model/chat-target";
import { type CodePreviewEntry, storeCodePreview } from "../model/code-preview-store";
import {
  type MessageFileActionsOf,
  type MessageFileTarget,
  messageChipFileNames,
  messageFileDirectory,
  messageFileTarget,
  messageLinkFileTargets,
  messageTargetFileName,
} from "../model/message-file-target";
import { messageTime } from "../model/message-time";
import { isOutboxRowId } from "../model/outbox";
import { placedPagesOf, summariesOnReplies } from "../model/placed-pages";
import { isReplyInProgress, isStreamingReply, savedChatWorks } from "../model/reply-reveal";
import { readsAsMarkdown, shownMessageText } from "../model/shown-message-text";
import { uploadProgressAt } from "../model/upload-progress";
import { ChatActivityLine } from "./chat-activity-line";
import { ChatAgentNotice } from "./chat-agent-notice";
import { type AttachmentTint, ChatAttachmentView } from "./chat-attachment";
import { useBackdropReplyFill, useChatBackdropBase } from "./chat-backdrop-layer";
import { ChatSolidSurfaceProvider } from "./chat-bubble-fill";
import { DashboardPageLinkContext, useDashboardPageOpener } from "./chat-dashboard-links";
import { ChatDashboardPageCard } from "./chat-dashboard-page-card";
import { ChatFileActionsContext, useMessageFileOpener } from "./chat-file-actions";
import { ChatFileStack } from "./chat-file-stack";
import { ChatImageGallery } from "./chat-image-gallery";
import { ChatImageGeneration, imageGenerationStatus } from "./chat-image-generation";
import { ChatImageViewerProvider, isViewableImage } from "./chat-image-viewer";
import { ChatMessageActionsButton, ChatMessageReactions, useMessageActions } from "./chat-message-actions";
import { ChatMessageGesture } from "./chat-message-gesture";
import { ChatOutboxStatus, OutboxMessageMenu, type OutboxRowStatus } from "./chat-outbox-status";
import { ChatSelectableText } from "./chat-selectable-text";
import {
  type ChatSwipeGesture,
  ChatSwipeGestureContext,
  type ChatTimeReveal,
  ChatTimeRevealContext,
  ChatTimesMountedContext,
  MESSAGE_TIME_MAX_FONT_SCALE,
  useMessageTimeWidth,
} from "./chat-swipe-gesture";
import { ChatTagActionsContext, useTaggedTabOpener } from "./chat-tag-actions";
import { CHAT_TEXT_STYLES } from "./chat-text-styles";
import { ChatUsageReadingCard } from "./chat-usage-reading-card";
import { ChatVideoGeneration } from "./chat-video-generation";
import { HistoryShownContext } from "./use-history-shown";
import { KeptOpenContext } from "./use-kept-open";
import { PreviewListContext } from "./use-list-settled";
import { turnUpdateKey, useProviderSilentMinutes } from "./use-provider-silence";
import { useReplyHaptics } from "./use-reply-haptics";

const TAP_SLOP = 10;
const TAP_DURATION_MS = 400;
const HANDLE_MARGIN = 24;

type ThinkingRow = Extract<ChatMessage, { kind: "thinking" }>;
type MessageRowMessage = Exclude<ChatMessage, ThinkingRow> | ChatMarkerGroup;
type VisibleMessage = MessageRowMessage | ThinkingRow;
const ROW_STYLE = { paddingBottom: CHAT_ROW_GAP };
const LIST_PADDING = 16;
const ANCHOR_SHOWN_SHARE = 0.25;
const USER_BUBBLE_WIDTH = 0.92;
const AGENT_CHART_WIDTH = 0.92;
const ACTIVITY_LINE_CHARACTERS = 400;

function activityLine(text: string): string {
  const characters = Array.from(
    text
      .slice(0, ACTIVITY_LINE_CHARACTERS * 4)
      .replace(/\s+/gu, " ")
      .trim(),
  );
  const cut = characters.length > ACTIVITY_LINE_CHARACTERS || text.length > ACTIVITY_LINE_CHARACTERS * 4;
  if (!cut) return characters.join("");
  const kept = characters.slice(0, ACTIVITY_LINE_CHARACTERS);
  if (/^[\uD800-\uDBFF]$/u.test(kept.at(-1) ?? "")) kept.pop();
  return `${kept.join("").trimEnd()}…`;
}

function rowKey(message: VisibleMessage): string {
  return message.id;
}
function rowType(message: VisibleMessage, routineGroups: RoutineGroupsState): string {
  if (message.kind === "message") return message.author;
  if (message.kind === "routine-run-group") return routineGroupKind(routineGroups, message);
  return message.kind;
}
const ESTIMATED_ROW_SIZE = 150;

function estimatedRowSize(rows: VisibleMessage[], width: number, height: number) {
  const recent = rows.slice(-8);
  const { fontSize, lineHeight } = CHAT_TEXT_STYLES.body;
  const charactersPerLine = Math.max(1, Math.floor((width - 2 * LIST_PADDING - 32) / (fontSize / 2)));
  let total = 0;
  for (const row of recent) {
    total +=
      row.kind === "message"
        ? Math.min(height * 2, CHAT_ROW_GAP + 24 + lineHeight * Math.ceil(row.body.length / charactersPerLine))
        : ESTIMATED_ROW_SIZE;
  }
  return recent.length
    ? Math.max(ESTIMATED_ROW_SIZE, Math.min(height / 2, Math.round(total / recent.length)))
    : ESTIMATED_ROW_SIZE;
}

const DRAW_SCREENS = 1;
const NEWEST_REPLY_ROWS = 12;
const PRELOAD_ROWS = 16;
const PRELOAD_CHARACTERS = 6000;

function useNearbyMarkdown(
  rows: VisibleMessage[],
  listRows: VisibleMessage[],
  enabled: boolean,
  listRef: ChatMotion["listRef"],
) {
  const latestRows = useLatest(rows);
  useEffect(() => {
    if (!enabled) return;
    const list = listRef.current;
    if (!list) return;
    let idle: number | undefined;
    const prepare = () => {
      if (idle !== undefined) cancelIdleCallback(idle);
      const { start, end } = list.getState();
      let step = 0;
      const next = () => {
        while (step < PRELOAD_ROWS * 2) {
          const distance = Math.floor(step / 2) + 1;
          const index = step % 2 === 0 ? start - distance : end + distance;
          const row = latestRows.current[index];
          step += 1;
          if (
            row?.kind !== "message" ||
            row.id !== listRows[index]?.id ||
            row.status !== "completed" ||
            row.body.length > PRELOAD_CHARACTERS
          )
            continue;
          if (!preloadChatMarkdown(row.body, row.author === "agent")) continue;
          idle = requestIdleCallback(next);
          return;
        }
        idle = undefined;
      };
      idle = requestIdleCallback(next);
    };
    if (Math.abs(list.getState().scrollVelocity) < ADAPTIVE_RENDER.enterVelocity) prepare();
    const stop = list.getState().listen("adaptiveRender", (mode) => {
      if (mode === "light") {
        if (idle !== undefined) cancelIdleCallback(idle);
        idle = undefined;
      } else prepare();
    });
    return () => {
      stop();
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [latestRows, listRows, enabled, listRef]);
}

const OPENING_DRAW_SCREENS = 0.1;
const ARRIVAL_SCREENS = 0.7;
const ADAPTIVE_RENDER = { enterVelocity: 1.5, exitVelocity: 0.5 };
const FOLLOW_END = { animated: false, on: { dataChange: true, itemLayout: true, footerLayout: true, layout: true } };

const USER_MESSAGE_ENTRANCE = FadeInDown.duration(240)
  .easing(EASE_OUT)
  .withInitialValues({ opacity: 0, transform: [{ translateY: 12 }] })
  .reduceMotion(ReduceMotion.System);
const PROGRESS_UPDATE_ENTRANCE = FadeIn.duration(220).easing(EASE_OUT).reduceMotion(ReduceMotion.System);
const REPLY_APPEAR = { duration: 220, easing: EASE_OUT, reduceMotion: ReduceMotion.Never };
const BUBBLE_CORNER = { borderCurve: "circular", borderRadius: 22 } as const;

const stableViewportHeightListeners = new Set<() => void>();
let stableViewportHeightSubscriptions: { remove: () => void }[] = [];
let stableViewportKeyboardVisible = false;
let stableViewportHeightState = {
  height: Dimensions.get("window").height,
  width: Dimensions.get("window").width,
  screenHeight: Dimensions.get("screen").height,
};

function syncStableViewportHeight(window: { width: number; height: number }, screen: { height: number }): boolean {
  const layoutChanged =
    window.width !== stableViewportHeightState.width || screen.height !== stableViewportHeightState.screenHeight;
  const keyboardHolding = isAndroid && (stableViewportKeyboardVisible || Keyboard.isVisible());
  const nextHeight =
    !layoutChanged && keyboardHolding ? Math.max(stableViewportHeightState.height, window.height) : window.height;
  if (
    nextHeight === stableViewportHeightState.height &&
    window.width === stableViewportHeightState.width &&
    screen.height === stableViewportHeightState.screenHeight
  )
    return false;
  const heightChanged = nextHeight !== stableViewportHeightState.height;
  stableViewportHeightState = { height: nextHeight, width: window.width, screenHeight: screen.height };
  return heightChanged;
}

function notifyStableViewportHeight(window: { width: number; height: number }, screen: { height: number }): void {
  if (!syncStableViewportHeight(window, screen)) return;
  for (const notify of stableViewportHeightListeners) notify();
}

function subscribeStableViewportHeight(listener: () => void): () => void {
  if (stableViewportHeightListeners.size === 0) {
    stableViewportKeyboardVisible = Keyboard.isVisible();
    syncStableViewportHeight(Dimensions.get("window"), Dimensions.get("screen"));
    const subscriptions: { remove: () => void }[] = [
      Dimensions.addEventListener("change", ({ window, screen }: { window: ScaledSize; screen: ScaledSize }) => {
        notifyStableViewportHeight(window, screen);
      }),
    ];
    if (isAndroid) {
      subscriptions.push(
        KeyboardEvents.addListener("keyboardWillShow", () => {
          stableViewportKeyboardVisible = true;
        }),
        KeyboardEvents.addListener("keyboardDidShow", () => {
          stableViewportKeyboardVisible = true;
        }),
        KeyboardEvents.addListener("keyboardDidHide", () => {
          stableViewportKeyboardVisible = false;
          notifyStableViewportHeight(Dimensions.get("window"), Dimensions.get("screen"));
        }),
      );
    }
    stableViewportHeightSubscriptions = subscriptions;
  }
  stableViewportHeightListeners.add(listener);
  return () => {
    stableViewportHeightListeners.delete(listener);
    if (stableViewportHeightListeners.size === 0) {
      for (const subscription of stableViewportHeightSubscriptions) subscription.remove();
      stableViewportHeightSubscriptions = [];
      stableViewportKeyboardVisible = false;
    }
  };
}

function getStableViewportHeight(): number {
  if (stableViewportHeightListeners.size === 0) {
    stableViewportKeyboardVisible = Keyboard.isVisible();
    syncStableViewportHeight(Dimensions.get("window"), Dimensions.get("screen"));
  }
  return stableViewportHeightState.height;
}

function useStableViewportHeight(): number {
  return useSyncExternalStore(subscribeStableViewportHeight, getStableViewportHeight, getStableViewportHeight);
}

interface ChatBubbleProps {
  agent: boolean;
  fill: string | undefined;
  collapsed?: boolean;
  className: string;
  style: StyleProp<ViewStyle>;
  animatedStyle?: ComponentProps<typeof Animated.View>["style"];
}

function AnimatedChatBubble({
  children,
  fill,
  collapsed = false,
  className,
  style,
}: PropsWithChildren<ChatBubbleProps>) {
  const shown = useSharedValue(collapsed ? 0 : 1);
  useLayoutEffect(() => {
    shown.set(collapsed ? 0 : withTiming(1, REPLY_APPEAR));
  }, [collapsed, shown]);
  const background = useAnimatedStyle(() => ({ opacity: shown.get() }));
  return (
    <Animated.View className={className} style={[style, BUBBLE_CORNER]}>
      <Animated.View
        pointerEvents="none"
        className={fill ? undefined : "bg-control/60"}
        style={[BUBBLE_CORNER, StyleSheet.absoluteFill, fill ? { backgroundColor: fill } : null, background]}
      />
      {children}
    </Animated.View>
  );
}

function StaticChatBubble({
  children,
  agent,
  fill,
  className,
  style,
  animatedStyle,
}: PropsWithChildren<ChatBubbleProps>) {
  if (animatedStyle) {
    return (
      <Animated.View className={className} style={[style, animatedStyle, BUBBLE_CORNER]}>
        {children}
      </Animated.View>
    );
  }
  return (
    <View
      className={agent && !fill ? `${className} bg-control/60` : className}
      style={[style, BUBBLE_CORNER, agent && fill ? { backgroundColor: fill } : null]}
    >
      {children}
    </View>
  );
}

function ChatBubble(props: PropsWithChildren<ChatBubbleProps>) {
  const { agent, collapsed = false } = props;
  const wasCollapsed = useRef(collapsed);
  if (collapsed) wasCollapsed.current = true;
  if (agent && wasCollapsed.current) return <AnimatedChatBubble {...props} />;
  return <StaticChatBubble {...props} />;
}

interface ChatMessageListProps {
  target: ChatTarget;
  bubbleSurface: string;
  swipeGesture?: ChatSwipeGesture;
  pullShift?: SharedValue<number>;
  pullGesture?: PanGesture;
  setTouchedPress?: (press: (() => void) | null) => void;
  accessibilityHidden?: boolean;
  activity?: MobileAgentActivity;
  activities?: MobileAgentActivity[];
  waitsForBackgroundWork?: boolean;
  agents: MobileAgent[];
  motion: ChatMotion;
  sending: boolean;
  awaitingTurn: boolean;
  startingProvider?: string | undefined;
  keyboardOffset: number;
  canSend: boolean;
  online: boolean;
  appActive: boolean;
  activeTurnId: string | null;
  outsideMainChat?: boolean;
  turnSummaries?: ReadonlyMap<string, TurnStepsSummary>;
  onOpenTurn?: (turnId: string) => void;
  onOpenNextTurn?: (agentId: string | undefined) => void;
  onOpenSubagents?: (messageId: string) => void;
  onOpenMemoryChanges?: (messageId: string) => void;
  onKeepWorking?: () => void;
  onSendCardReply?: (text: string, replyToMessageId: string) => boolean;
  questionForm?: QuestionPromptController;
  onSelectQuestion?: (messageId: string) => void;
  selectableQuestionIds?: ReadonlySet<string>;
  activityAccessory?: ReactNode;
  approvals?: readonly PendingApproval[];
  browserRequests?: readonly BrowserTakeoverRequest[];
  serverName?: string;
  onRespondApproval?: (approval: PendingApproval, decision: ApprovalDecision, scope?: ApprovalScope) => Promise<void>;
  allowsApprovalForRequest?: boolean;
  readsWholeApprovals?: boolean;
  onLoadWholeApproval?: (approval: PendingApproval) => Promise<void>;
  foreground: ViewStyle["backgroundColor"];
  historyState: "ready" | "connecting" | "waiting" | "loading" | "error";
  catchingUp?: boolean;
  messages: ChatMessage[];
  messageAliases: ReadonlyMap<string, string>;
  referenceMessages: ChatMessage[];
  hasOlder: boolean;
  expectsOlder?: boolean;
  olderCursor: string | number | null;
  olderLoading: boolean;
  olderError: boolean;
  onLoadOlder: () => void;
  onLoadNewer?: () => void;
  muted: ViewStyle["backgroundColor"];
  showStarter: boolean;
  topInset: number;
  onRetryHistory: () => void;
  onLoadPrompt?: ((byUser: boolean) => Promise<void>) | undefined;
  onLoadMessage?: ((messageId: string, stillWanted: () => boolean) => Promise<AroundLoad>) | undefined;
  onLoadedMessageHidden?: () => void;
  onReply?: (message: ChatBubbleMessage) => void;
  onBranch?: (message: ChatBubbleMessage) => void;
  onDeleteMessage?: (message: ChatBubbleMessage) => Promise<void>;
  deletesAnyMessage?: boolean;
  onMarkUnread?: (message: ChatBubbleMessage) => void;
  markUnreadMessageIds?: ReadonlySet<string>;
  onTogglePin?: (message: ChatBubbleMessage, pinned: boolean) => Promise<void>;
  pinnedMessageIds?: ReadonlySet<string>;
  stillWorkingMessageIds?: ReadonlySet<string>;
  unreadLineMessageIds?: ReadonlySet<string> | null;
  sendChannels?: readonly { id: string; name: string }[];
  onSendToChannel?: (message: ChatBubbleMessage, channelId: string) => void;
  branchPoints?: ReadonlySet<string>;
  branchDivider?: { afterId: string; label: string | null } | null;
  onOpenBranchSource?: () => void;
  onReact?: (message: ChatBubbleMessage, emoji: string | null) => Promise<void>;
  selectingMessageId?: string | null;
  onSelectText?: (message: ChatBubbleMessage, shown: string) => void;
  onSelectionChange?: (selected: string) => void;
  onDismissSelection?: () => void;
  upload?: {
    messageId: string;
    completed: number;
    current: number;
    cancelling: boolean;
    cancel: () => void;
  } | null;
  outboxStatuses?: ReadonlyMap<string, OutboxRowStatus>;
  focusMessageId?: string | null;
  focusUnread?: boolean;
  focusPending?: boolean;
  detached?: boolean;
  onFocusPlaced?: () => void;
}

type ChatUpload = NonNullable<ChatMessageListProps["upload"]>;

interface MessageRowShared {
  agents: MobileAgent[];
  agentsById: ReadonlyMap<string, MobileAgent>;
  serverId: string;
  remoteContent: boolean;
  muted: ViewStyle["backgroundColor"];
  themeMuted: string;
  foreground: ViewStyle["backgroundColor"];
  userForeground: string;
  userBubbleStyle: ComponentProps<typeof Animated.View>["style"] | undefined;
  attachmentTint: AttachmentTint | undefined;
  bubbleTone: BubbleTone | undefined;
  plainBubbleFill: string | undefined;
  replyBubbleFill: string | undefined;
  solidBubbleSurface: string | undefined;
  firstMessageStyle: ComponentProps<typeof Animated.View>["style"];
  screenReaderEnabled: boolean;
  replySession: { progress: Map<string, number>; revealed: Set<string> };
  markRevealed: (id: string) => void;
  replyHaptics: ReturnType<typeof useReplyHaptics>;
  canReply: boolean;
  loadsReplySource: boolean;
  canReact: boolean;
  canDelete: boolean;
  deletesAny: boolean;
  canMarkUnread: boolean;
  canPin: boolean;
  sendChannels: readonly { id: string; name: string }[];
  canSelectText: boolean;
  canSelectQuestion: boolean;
  selectableQuestionIds: ReadonlySet<string> | undefined;
  listWidth: number;
  fileAgentId: string | undefined;
  turnAttachments: (turnId: string, speakerId: string | undefined) => AttachmentSummary[];
  chatAttachments: () => AttachmentSummary[];
  placedPages: PlacedChatPages;
  placedPageMessages: ReadonlyMap<string, ChatBubbleMessage>;
  openSubagents: ((messageId: string) => void) | undefined;
  openMemoryChanges: ((messageId: string) => void) | undefined;
  loadPrompt: ((byUser: boolean) => Promise<void>) | undefined;
  keepWorking: (() => void) | undefined;
  openFile: (
    file: MessageFileTarget,
    written: MessageFileTarget | null,
    attachment: AttachmentSummary | undefined,
    missingFileAttachment: AttachmentSummary | undefined,
  ) => Promise<void>;
  actions: {
    reply: (message: ChatBubbleMessage) => void;
    openReplySource: (message: ChatBubbleMessage) => void;
    branch: (message: ChatBubbleMessage) => void;
    selectQuestion: (messageId: string) => void;
    react: (message: ChatBubbleMessage, emoji: string | null) => Promise<void>;
    delete: (message: ChatBubbleMessage) => Promise<void>;
    markUnread: (message: ChatBubbleMessage) => void;
    togglePin: (message: ChatBubbleMessage, pinned: boolean) => Promise<void>;
    marksUnread: (message: ChatBubbleMessage) => boolean;
    sendToChannel: (message: ChatBubbleMessage, channelId: string) => void;
    selectText: (message: ChatBubbleMessage, shown: string) => void;
    selectionChange: (selected: string) => void;
    selectionArea: (view: ViewInstance | null) => void;
  };
}

function ContextResetMarkerRow({ muted }: { muted: ViewStyle["backgroundColor"] }) {
  const { t } = useText();
  return (
    <View accessible className="flex-row items-center gap-3 py-2">
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
      <Typography.Paragraph type="body-sm" style={{ color: muted }}>
        {t("mobile.chat.contextReset")}
      </Typography.Paragraph>
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
    </View>
  );
}

const UNREAD_BADGE_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.9 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: EASE_OUT },
})
  .duration(200)
  .reduceMotion(ReduceMotion.System);
const UNREAD_LINE_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scaleX: 0 }] },
  100: { opacity: 1, transform: [{ scaleX: 1 }], easing: EASE_OUT },
})
  .duration(340)
  .delay(60)
  .reduceMotion(ReduceMotion.System);
const LINE_BEFORE_ORIGIN = END_X === 1 ? "100% 50%" : "0% 50%";
const LINE_AFTER_ORIGIN = END_X === 1 ? "0% 50%" : "100% 50%";

function UnreadLineRow({
  rowId,
  color,
  animated,
}: {
  rowId: string;
  color: string | undefined;
  animated: Set<string>;
}) {
  const { t } = useText();
  const [arrives] = useState(() => !animated.has(rowId));
  useEffect(() => {
    animated.add(rowId);
  }, [animated, rowId]);
  const line = color ? { backgroundColor: color } : undefined;
  return (
    <View
      accessible
      accessibilityLabel={t("mobile.chat.unread.lineLabel")}
      className="flex-row items-center gap-2 pt-1 pb-3"
    >
      <Animated.View
        entering={arrives ? UNREAD_LINE_IN : undefined}
        className="h-px flex-1 bg-accent"
        style={[{ transformOrigin: LINE_BEFORE_ORIGIN }, line]}
      />
      <Animated.View entering={arrives ? UNREAD_BADGE_IN : undefined}>
        <Typography.Paragraph
          type="body-xs"
          className="font-semibold text-accent"
          style={color ? { color } : undefined}
        >
          {t("mobile.chat.unread.line")}
        </Typography.Paragraph>
      </Animated.View>
      <Animated.View
        entering={arrives ? UNREAD_LINE_IN : undefined}
        className="h-px flex-1 bg-accent"
        style={[{ transformOrigin: LINE_AFTER_ORIGIN }, line]}
      />
    </View>
  );
}

function BranchDividerRow({
  label,
  onOpen,
  muted,
}: {
  label: string | null;
  onOpen: (() => void) | undefined;
  muted: ViewStyle["backgroundColor"];
}) {
  const { t } = useText();
  const text =
    label === null
      ? t("mobile.chat.threads.branchedFromDeleted")
      : t("mobile.chat.threads.branchedFrom", { title: label });
  const content = (
    <>
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
      <GitFork size={14} color={String(muted)} />
      <Typography.Paragraph type="body-sm" numberOfLines={1} className="shrink" style={{ color: muted }}>
        {text}
      </Typography.Paragraph>
      <View className="h-px flex-1" style={{ backgroundColor: muted, opacity: 0.35 }} />
    </>
  );
  if (label === null || !onOpen)
    return (
      <View accessible accessibilityLabel={text} className="flex-row items-center gap-2 pt-4 pb-2">
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={text}
      onPress={() => {
        void haptics.selection();
        onOpen();
      }}
      className="flex-row items-center gap-2 pt-4 pb-2"
      style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
    >
      {content}
    </Pressable>
  );
}

function playbackEligible(message: VisibleMessage) {
  return (
    message.kind === "message" &&
    message.author === "agent" &&
    (message.streaming || message.status === "completed") &&
    !message.superseded &&
    !message.progress &&
    (!message.speaker || message.speaker.kind === "agent")
  );
}

function isBareReply(message: VisibleMessage): boolean {
  return (
    message.kind === "message" &&
    message.author === "agent" &&
    !message.speaker &&
    !message.sender &&
    !message.replyToMessageId &&
    !message.attachments?.length &&
    !message.imageGeneration &&
    !message.videoGeneration
  );
}

function awaitingFirstWord(
  message: VisibleMessage,
  playing: boolean,
  revealed: boolean,
  progress: ReadonlyMap<string, number>,
) {
  return (
    playing &&
    !revealed &&
    message.kind === "message" &&
    playbackEligible(message) &&
    (progress.get(message.id) ?? 0) === 0 &&
    message.body.trim().length > 0
  );
}

function ProactivitySetting({ serverId }: { serverId: string }) {
  const { t } = useText();
  const supported = useMobileWorkspaceSelector((workspace) => workspace.canUseFollowUps(serverId));
  if (!supported) return null;
  return (
    <Button size="sm" variant="secondary" className="self-start" onPress={() => router.push("/settings/proactivity")}>
      <Button.Label>{t("followUps.title")}</Button.Label>
    </Button>
  );
}

const MessageRow = memo(function MessageRow({
  message,
  isFirstUser,
  source,
  replyJump,
  questionForm,
  upload,
  outbox,
  selecting,
  arriving,
  animate,
  playing,
  playbackResumes,
  playbackPaused,
  revealed,
  pinned,
  stillWorking,
  branchable,
  canAnswer,
  shared,
}: {
  message: MessageRowMessage;
  isFirstUser: boolean;
  arriving: boolean;
  animate: boolean;
  playing: boolean;
  playbackResumes: boolean;
  playbackPaused: boolean;
  revealed: boolean;
  pinned: boolean;
  stillWorking: boolean;
  branchable: boolean;
  canAnswer: boolean;
  source?: ChatMessage;
  replyJump?: ReplyJumpState;
  questionForm?: QuestionPromptController;
  upload?: ChatUpload;
  outbox?: OutboxRowStatus;
  selecting: boolean;
  shared: MessageRowShared;
}) {
  const { t } = useText();
  const [selectionHeight, setSelectionHeight] = useState(0);
  const pageIds = shared.placedPages.pagesByReply.get(message.id);
  const fileBody = message.kind !== "message" ? "" : pageIds ? message.body : shownMessageText(message);
  const cut = message.kind === "message" && fileBody.length < message.body.length;
  const waiting = awaitingFirstWord(message, playing, revealed, shared.replySession.progress);
  const entrance = useArrivalEntrance(message.id, arriving);
  const bubble = message.kind === "message" && !outbox && !message.streaming && !waiting ? message : null;
  const selectable = Boolean(bubble?.body.trim()) && shared.canSelectText;
  const messageActions = useMessageActions(
    bubble?.progress
      ? {
          messageId: bubble.id,
          copyText: () => messageCopyText(bubble),
          sourceText: () => messageSourceText(bubble).trim(),
          createdAt: bubble.createdAt,
          onSelectText: selectable ? () => shared.actions.selectText(bubble, fileBody) : undefined,
          readAloudId: bubble.id,
        }
      : bubble
        ? {
            messageId: bubble.id,
            copyText: () => messageCopyText(bubble),
            sourceText: () => messageSourceText(bubble).trim(),
            createdAt: bubble.createdAt,
            reactions: bubble.reactions,
            onReact: shared.canReact ? (emoji) => shared.actions.react(bubble, emoji) : undefined,
            onReply: shared.canReply ? () => shared.actions.reply(bubble) : undefined,
            onBranch: branchable ? () => shared.actions.branch(bubble) : undefined,
            onSelectText: selectable ? () => shared.actions.selectText(bubble, fileBody) : undefined,
            onDelete:
              shared.canDelete && (shared.deletesAny || bubble.mine) ? () => shared.actions.delete(bubble) : undefined,
            onMarkUnread:
              shared.canMarkUnread && bubble.author === "agent" && shared.actions.marksUnread(bubble)
                ? () => shared.actions.markUnread(bubble)
                : undefined,
            pinned,
            onTogglePin: shared.canPin ? () => shared.actions.togglePin(bubble, !pinned) : undefined,
            sendToChannel:
              shared.sendChannels.length > 0 && bubble.body.trim()
                ? {
                    channels: shared.sendChannels,
                    onSend: (channelId) => shared.actions.sendToChannel(bubble, channelId),
                  }
                : undefined,
            readAloudId: bubble.author === "agent" ? bubble.id : undefined,
            files: bubble.attachments?.length
              ? { serverId: shared.serverId, attachments: bubble.attachments }
              : undefined,
          }
        : null,
  );
  const {
    agents,
    agentsById,
    serverId,
    muted,
    themeMuted,
    foreground,
    userForeground,
    userBubbleStyle,
    plainBubbleFill,
    replyBubbleFill,
    solidBubbleSurface,
    firstMessageStyle,
    replySession,
    markRevealed,
    replyHaptics,
    actions,
  } = shared;
  const eligible = playbackEligible(message);
  const enabled = eligible && playing;
  const complete = message.kind === "message" && message.status === "completed";
  const playback = useMemo(
    () =>
      eligible
        ? {
            id: message.id,
            complete,
            progress: replySession.progress,
            enabled,
            active: playbackResumes,
            paused: playbackPaused,
            revealed,
            onWord: (word: string, index: number) => {
              markRevealed(message.id);
              replyHaptics.onWord(word, index);
            },
            onFlush: () => {
              markRevealed(message.id);
              replyHaptics.onFlush();
            },
            onComplete: replyHaptics.onComplete,
          }
        : undefined,
    [
      eligible,
      message.id,
      complete,
      replySession.progress,
      enabled,
      playbackResumes,
      playbackPaused,
      revealed,
      markRevealed,
      replyHaptics,
    ],
  );
  const speaker = message.kind === "message" && message.speaker ? agentsById.get(message.speaker.id) : undefined;
  const fileAgentId = message.kind !== "message" ? undefined : message.speaker ? speaker?.id : shared.fileAgentId;
  const finishedBody = message.kind !== "message" || !isStreamingReply(message);
  const looseTables = message.kind === "message";
  const agentReply = message.kind === "message" && message.author === "agent";
  const tableOutside = useMemo(
    () => chatMarkdownHasTable(fileBody, finishedBody, looseTables, agentReply),
    [fileBody, finishedBody, looseTables, agentReply],
  );
  const placedPageMessages = shared.placedPageMessages;
  const drawPage = useCallback(
    (messageId: string) => {
      const page = placedPageMessages.get(messageId);
      const attachment = page?.attachments?.[0];
      return page && attachment ? (
        <ChatAttachmentView attachment={attachment} serverId={serverId} alignment="left" visual={page.visual} />
      ) : null;
    },
    [placedPageMessages, serverId],
  );
  const openFile = shared.openFile;
  const turnAttachments = shared.turnAttachments;
  const chatAttachments = shared.chatAttachments;
  const agentMessage = message.kind === "message" && message.author === "agent" ? message : undefined;
  const fileAttachments = agentMessage?.attachments;
  const fileTurnId = agentMessage?.turnId;
  const fileSpeakerId = agentMessage?.speaker?.id;
  const fullBody = message.kind === "message" ? message.body : "";
  const bodyDirectory = useMemo(() => messageFileDirectory(fullBody), [fullBody]);
  const directoryPath = bodyDirectory?.path;
  const directoryKind = bodyDirectory?.kind;
  const fileActions = useCallback<MessageFileActionsOf>(
    (openFile) => {
      const directory = directoryPath && directoryKind ? { path: directoryPath, kind: directoryKind } : null;
      const turnAttachmentNamed = (name: string) =>
        fileTurnId ? onlyAttachmentNamed(turnAttachments(fileTurnId, fileSpeakerId), name) : undefined;
      const attachmentOf = (file: MessageFileTarget) => {
        const name = messageTargetFileName(file);
        return fileAttachments?.find((attachment) => attachment.name === name) ?? turnAttachmentNamed(name);
      };
      const chatAttachmentOf = (file: MessageFileTarget) =>
        onlyAttachmentNamed(chatAttachments(), messageTargetFileName(file));
      const shownInMessage = (file: MessageFileTarget | null) =>
        file !== null &&
        fileAttachments?.some((attachment) => attachment.name === messageTargetFileName(file)) === true;
      const link = (href: string) => {
        const target = messageLinkFileTargets(href, fileAgentId);
        if (!target) return null;
        return () =>
          void openFile(
            target.file,
            target.written,
            (target.written && attachmentOf(target.written)) || attachmentOf(target.file),
            (target.written && chatAttachmentOf(target.written)) || chatAttachmentOf(target.file),
          );
      };
      return {
        code: (text) => {
          const target = messageFileTarget(text, directory, fileAgentId);
          return target
            ? () => void openFile(target.file, target.written, attachmentOf(target.file), chatAttachmentOf(target.file))
            : null;
        },
        link,
        image: (href) => {
          const target = messageLinkFileTargets(href, fileAgentId);
          if (!target || shownInMessage(target.file) || shownInMessage(target.written)) return null;
          return link(href);
        },
      };
    },
    [
      directoryPath,
      directoryKind,
      fileAgentId,
      fileAttachments,
      fileTurnId,
      fileSpeakerId,
      turnAttachments,
      chatAttachments,
    ],
  );
  const openMessageFile = useMemo(() => fileActions(openFile), [fileActions, openFile]);
  const memberColor =
    message.kind === "message" && message.sender ? avatarHeadColor(message.sender.id, null) : undefined;
  const tone =
    message.kind === "message" && message.author === "user" && userBubbleStyle && !memberColor
      ? shared.bubbleTone
      : undefined;
  const textColor = tone ? userForeground : foreground;
  const chipFiles = useMemo(
    () =>
      message.kind === "message" && message.author === "agent" && finishedBody && message.attachments?.length
        ? messageChipFileNames(fileBody, fileAgentId)
        : null,
    [message, finishedBody, fileBody, fileAgentId],
  );
  const files =
    message.kind === "message"
      ? (
          (message.imageGeneration || message.videoGeneration ? message.attachments?.slice(1) : message.attachments) ??
          []
        ).filter((attachment) => !chipFiles?.has(attachment.name))
      : [];
  const {
    images: gallery,
    documents: fileStack,
    single: singleFiles,
  } = attachmentGroups(files, message.kind === "message" && message.visual !== undefined);
  const fileUpload = (attachment: AttachmentSummary) =>
    upload ? uploadProgressAt(files.indexOf(attachment), upload.completed, upload.current) : undefined;
  const showFullColor = tone?.muted;
  const footer = useMemo(() => {
    if (!cut || selecting || message.kind !== "message") return undefined;
    const label = t("mobile.chat.message.showFull");
    return (
      <View className="-ml-1 pt-2">
        <ChatActivityLine
          icon={null}
          label={label}
          accessibilityLabel={label}
          color={showFullColor}
          onPress={() =>
            openFullMessage(message, t("mobile.chat.message.text"), shared.remoteContent, {
              author: message.author,
              serverId,
              fileActions,
            })
          }
        />
      </View>
    );
  }, [cut, selecting, message, t, showFullColor, shared.remoteContent, serverId, fileActions]);
  const markdownProps = {
    agents,
    footer,
    body: fileBody,
    finished: finishedBody,
    selectable: message.kind === "message" && message.author === "user" && !bubble,
    color: textColor,
    tone,
    playback,
    animationEnabled: animate,
    align: message.kind === "message" && message.author === "user" ? ("end" as const) : ("start" as const),
    literalWordStars: message.kind === "message" && message.author === "user",
    looseTables,
    agentReply,
    remoteContent: shared.remoteContent,
  };
  const messageKind = message.kind;
  const messageAuthor = message.kind === "message" ? message.author : null;
  const hasAttachments = message.kind === "message" && Boolean(message.attachments?.length);
  const bubbleFor = useCallback(
    (children: ReactNode, key?: string) =>
      messageKind === "message" ? (
        <ChatBubble
          key={key}
          agent={messageAuthor === "agent"}
          fill={replyBubbleFill}
          collapsed={waiting}
          className={
            messageAuthor === "user"
              ? `max-w-full self-end px-4 py-3 ${userBubbleStyle || memberColor || plainBubbleFill ? "" : "bg-control/60"}`
              : `max-w-full self-start ${waiting ? "" : "px-4 py-3"}`
          }
          style={[
            { overflow: "hidden" },
            messageAuthor === "user" && hasAttachments ? { maxWidth: shared.listWidth * USER_BUBBLE_WIDTH } : undefined,
            messageAuthor === "user"
              ? memberColor
                ? {
                    backgroundColor:
                      (solidBubbleSurface && mixColor(solidBubbleSurface, memberColor, MEMBER_BUBBLE_SHARE)) ||
                      `${memberColor}38`,
                  }
                : plainBubbleFill && !userBubbleStyle
                  ? { backgroundColor: plainBubbleFill }
                  : undefined
              : undefined,
          ]}
          animatedStyle={messageAuthor === "user" && !memberColor ? userBubbleStyle : undefined}
        >
          {children}
        </ChatBubble>
      ) : null,
    [
      messageKind,
      messageAuthor,
      hasAttachments,
      waiting,
      shared.listWidth,
      userBubbleStyle,
      memberColor,
      plainBubbleFill,
      replyBubbleFill,
      solidBubbleSurface,
    ],
  );
  const sentTable = useCallback(
    (table: ReactNode, key: string) => (
      <View key={key} className="self-end" style={{ width: shared.listWidth * USER_BUBBLE_WIDTH }}>
        {table}
      </View>
    ),
    [shared.listWidth],
  );
  const tableOnColor = useCallback(
    (card: ReactNode) => (
      <Animated.View style={[{ borderRadius: 16, borderCurve: "continuous", overflow: "hidden" }, userBubbleStyle]}>
        {card}
      </Animated.View>
    ),
    [userBubbleStyle],
  );
  const rendered =
    message.kind === "routine" ? (
      <RoutineMarkerRow key={message.id} message={message} />
    ) : message.kind === "routine-run-group" ? (
      <RoutineRunGroupRow key={message.id} group={message} />
    ) : message.kind === "context-reset" ? (
      <ContextResetMarkerRow key={message.id} muted={muted} />
    ) : message.kind === "meet" ? (
      <MeetCallRow key={message.id} call={message.call} agentId={shared.fileAgentId} serverId={serverId} />
    ) : message.kind === "no-answer" ? (
      <NoAnswerNotice key={message.id} text={message.text} />
    ) : message.kind === "plan-stopped" ? (
      <PlanStoppedNotice
        key={message.id}
        text={message.text}
        onKeepWorking={canAnswer ? shared.keepWorking : undefined}
      />
    ) : message.kind === "app-suggestion" ? (
      <ChatAppSuggestion key={message.id} serverId={serverId} messageId={message.id} appId={message.appId} />
    ) : message.kind === "proactivity-setting" ? (
      <ProactivitySetting key={message.id} serverId={serverId} />
    ) : message.kind === "usage-reading" ? (
      <ChatUsageReadingCard key={message.id} serverId={serverId} usage={message.usage} />
    ) : message.kind === "mcp-sign-in" ? (
      <ChatMcpSignIn key={message.id} serverId={serverId} messageId={message.id} mcpServerId={message.mcpServerId} />
    ) : message.kind === "skill-suggestion" ? (
      <ChatSkillSuggestion
        key={message.id}
        serverId={serverId}
        messageId={message.id}
        suggestion={message.suggestion}
        saved={message.saved}
      />
    ) : message.kind === "custom-widget" ? (
      <ChatCustomWidgetCard
        key={message.id}
        serverId={serverId}
        widgetId={message.widgetId}
        action={message.action}
        name={message.name}
      />
    ) : message.kind === "dashboard-page" ? (
      <ChatDashboardPageCard key={message.id} action={message.action} pageId={message.pageId} title={message.title} />
    ) : message.kind === "skill" ? (
      <SkillEventRow key={message.id} message={message} />
    ) : message.kind === "site" ? (
      <SiteEventRow key={message.id} message={message} />
    ) : message.kind === "notice" ? (
      <NoticeRow key={message.id} message={message} />
    ) : message.kind === "compaction" ? (
      <CompactionRow key={message.id} message={message} />
    ) : message.kind === "activity-group" ? (
      <ChatActivityGroup key={message.id} group={message} agents={agents} agentsById={agentsById} />
    ) : message.kind === "exchange-group" ? (
      <ChatExchangeGroup key={message.id} group={message} agents={agents} agentsById={agentsById} />
    ) : message.kind === "exchange" || message.kind === "channel-routing" ? (
      <ChatExchangeMarker key={message.id} message={message} agents={agents} agentsById={agentsById} />
    ) : message.kind === "plan" ? (
      <ChatPlan key={message.id} message={message} />
    ) : message.kind === "subagents" ? (
      <ChatSubagents key={message.id} message={message} onOpen={shared.openSubagents} />
    ) : message.kind === "memory-changes" ? (
      <ChatMemoryChanges key={message.id} message={message} onOpen={shared.openMemoryChanges} />
    ) : message.kind === "question" ? (
      <ChatQuestionPrompt
        key={message.id}
        serverId={serverId}
        prompt={message.prompt}
        uiBlock={message.uiBlock}
        agentId={shared.fileAgentId}
        routineId={message.routineId}
        controller={questionForm}
        canSend={canAnswer}
        onLoadPrompt={shared.loadPrompt}
        onActivate={
          shared.canSelectQuestion && (shared.selectableQuestionIds?.has(message.id) ?? true)
            ? () => actions.selectQuestion(message.id)
            : undefined
        }
      />
    ) : (
      <Animated.View
        key={message.id}
        entering={
          entrance && !isFirstUser
            ? message.author === "user"
              ? USER_MESSAGE_ENTRANCE
              : message.progress && playing
                ? PROGRESS_UPDATE_ENTRANCE
                : undefined
            : undefined
        }
        className={
          message.author === "user" ? "max-w-full items-end self-end gap-2" : "max-w-full items-start self-start gap-2"
        }
        style={isFirstUser ? firstMessageStyle : undefined}
      >
        {memberColor && message.sender ? (
          <Typography.Paragraph type="body-xs" className="shrink px-1" numberOfLines={1} style={{ color: memberColor }}>
            {message.sender.name.trim() || t("mobile.chat.speaker.memberFallback")}
          </Typography.Paragraph>
        ) : null}
        {message.speaker && message.author !== "user" ? (
          <View className="flex-row items-center gap-1 px-1">
            {message.speaker.kind === "agent" ? (
              <BloubAvatarThumbnail
                agentId={speaker?.id}
                serverId={speaker?.serverId}
                seed={speaker?.avatarSeed ?? message.speaker.id}
                hue={speaker?.avatarHue ?? null}
                color={speaker?.avatarColor ?? null}
                size={20}
              />
            ) : null}
            <Typography.Paragraph type="body-xs" className="shrink text-muted" numberOfLines={1}>
              {message.superseded
                ? t("mobile.chat.speaker.superseded", { name: message.speaker.name })
                : message.speaker.name}
            </Typography.Paragraph>
          </View>
        ) : null}
        {message.imageGeneration ? (
          <ChatImageGeneration
            generation={message.imageGeneration}
            status={imageGenerationStatus(message.streaming, message.status)}
            attachment={message.attachments?.[0]}
            serverId={serverId}
          />
        ) : null}
        {message.videoGeneration ? (
          <ChatVideoGeneration
            generation={message.videoGeneration}
            status={imageGenerationStatus(message.streaming, message.status)}
            attachment={message.attachments?.[0]}
            serverId={serverId}
          />
        ) : null}
        {gallery.length > 1 ? (
          <ChatImageGallery
            attachments={gallery}
            uploads={upload ? gallery.map(fileUpload) : undefined}
            serverId={serverId}
            alignment={message.author === "user" ? "right" : "left"}
          />
        ) : null}
        {fileStack.length > 1 ? (
          <ChatFileStack
            attachments={fileStack}
            uploads={upload ? fileStack.map(fileUpload) : undefined}
            serverId={serverId}
            alignment={message.author === "user" ? "right" : "left"}
          />
        ) : null}
        {singleFiles.map((attachment) => (
          <ChatAttachmentView
            key={attachment.id}
            attachment={attachment}
            serverId={serverId}
            alignment={message.author === "user" ? "right" : "left"}
            upload={fileUpload(attachment)}
            tint={shared.attachmentTint}
            visual={message.visual}
          />
        ))}
        {upload && upload.completed < (message.attachments?.length ?? 0) ? (
          <Button variant="ghost" size="sm" className="self-end" isDisabled={upload.cancelling} onPress={upload.cancel}>
            <Button.Label>
              {upload.cancelling
                ? t("mobile.chat.upload.cancelling")
                : t("mobile.chat.upload.cancel", {
                    completed: upload.completed,
                    total: message.attachments?.length ?? 0,
                  })}
            </Button.Label>
          </Button>
        ) : null}
        {message.body.trim() ? (
          (tableOutside || pageIds) && !selecting ? (
            <ChatFileActionsContext value={openMessageFile}>
              <ChatMarkdown
                {...markdownProps}
                renderText={bubbleFor}
                pageIds={pageIds}
                renderPage={drawPage}
                renderTable={message.author === "user" ? sentTable : undefined}
                tableFrame={tone ? tableOnColor : undefined}
                chartWidth={message.author === "user" ? undefined : shared.listWidth * AGENT_CHART_WIDTH}
              />
            </ChatFileActionsContext>
          ) : (
            bubbleFor(
              <View style={selecting ? { minHeight: selectionHeight } : undefined}>
                <View
                  style={selecting ? { opacity: 0 } : undefined}
                  accessibilityElementsHidden={selecting}
                  importantForAccessibility={selecting ? "no-hide-descendants" : "auto"}
                >
                  <ChatFileActionsContext value={openMessageFile}>
                    <ChatMarkdown {...markdownProps} />
                  </ChatFileActionsContext>
                </View>
                {selecting ? (
                  <ChatSelectableText
                    text={markdownPlainText(fileBody)}
                    color={textColor}
                    onHeight={setSelectionHeight}
                    onSelectionChange={actions.selectionChange}
                  />
                ) : null}
              </View>,
            )
          )
        ) : null}
      </Animated.View>
    );
  if (message.kind !== "message") return rendered;
  const withReactions =
    messageActions.open && messageActions.shown.length > 0 ? (
      <View className="mb-5">
        {rendered}
        <ChatMessageReactions
          align={message.author === "user" ? "end" : "start"}
          reactions={messageActions.shown}
          addingReaction={messageActions.addingReaction}
          agentsById={agentsById}
          onReact={messageActions.react}
        />
      </View>
    ) : (
      rendered
    );
  const replyPreview =
    replyJump === "unavailable"
      ? t("mobile.chat.reply.unavailable")
      : source?.kind === "message"
        ? mentionDraft(source.body).text || t("mobile.chat.reply.attachment")
        : source?.kind === "routine" && source.card
          ? source.routineName
          : source?.kind === "skill-suggestion"
            ? source.suggestion.question
            : t("mobile.chat.reply.unavailable");
  return (
    <View
      key={message.id}
      ref={selecting ? actions.selectionArea : undefined}
      className={
        message.author === "agent"
          ? "max-w-full self-start gap-1"
          : message.attachments?.length
            ? "max-w-full self-end gap-1"
            : "max-w-[92%] self-end gap-1"
      }
    >
      {message.replyToMessageId ? (
        <ChatReplyReference
          preview={replyPreview}
          align={message.author === "user" ? "end" : "start"}
          loading={replyJump === "loading"}
          muted={themeMuted}
          onOpen={
            replyJump !== "unavailable" && (source || shared.loadsReplySource)
              ? () => actions.openReplySource(message)
              : undefined
          }
        />
      ) : null}
      {message.author === "agent" ? (
        <ChatMessageGesture
          selecting={selecting}
          onReply={shared.canReply && !message.progress ? () => actions.reply(message) : undefined}
          onHold={messageActions.open}
        >
          {withReactions}
        </ChatMessageGesture>
      ) : outbox ? (
        <OutboxMessageMenu
          status={outbox}
          maxWidth={message.attachments?.length ? shared.listWidth : shared.listWidth * USER_BUBBLE_WIDTH}
        >
          {rendered}
        </OutboxMessageMenu>
      ) : (
        <ChatMessageGesture
          align="end"
          selecting={selecting}
          onReply={shared.canReply ? () => actions.reply(message) : undefined}
          onHold={messageActions.open}
        >
          {withReactions}
        </ChatMessageGesture>
      )}
      {message.author === "user" && message.status === "failed" && !message.failureOnReply ? (
        <TurnFailure
          reason={message.failureReason}
          link={message.failureLink}
          retry={message.failureRetry}
          serverId={shared.serverId}
          agentId={shared.fileAgentId}
        />
      ) : null}
      {message.author === "agent" && replyStopped(message) ? (
        <ReplyStoppedNotice reason={message.failureReason} onKeepWorking={canAnswer ? shared.keepWorking : undefined} />
      ) : null}
      {stillWorking ? <ChatAgentNotice icon={Clock} tone="muted" text={t("mobile.chat.reply.stillWorking")} /> : null}
      {outbox ? <ChatOutboxStatus status={outbox} /> : null}
      {messageActions.open && shared.screenReaderEnabled ? (
        <ChatMessageActionsButton align={message.author === "user" ? "end" : "start"} onOpen={messageActions.open} />
      ) : null}
    </View>
  );
});

interface MessageLookup {
  get(id: string): ChatMessage | undefined;
}

interface MessageIndexState {
  messages: readonly ChatMessage[];
  aliases: ReadonlyMap<string, string>;
  references: readonly ChatMessage[];
  base: Map<string, ChatMessage>;
  aliasedLocalIds: ReadonlySet<string>;
  single: ChatMessage | null;
  overrides: ReadonlyMap<string, ChatMessage> | null;
  lookup: MessageLookup;
  changedIds: ReadonlySet<string> | null;
}

function nextMessageIndex(
  previous: MessageIndexState | null,
  messages: readonly ChatMessage[],
  aliases: ReadonlyMap<string, string>,
  references: readonly ChatMessage[],
): MessageIndexState {
  if (
    previous &&
    previous.messages === messages &&
    previous.aliases === aliases &&
    previous.references === references
  ) {
    return previous;
  }
  if (
    previous &&
    previous.aliases === aliases &&
    previous.references === references &&
    previous.messages.length === messages.length
  ) {
    const changed: ChatMessage[] = [];
    let incremental = true;
    for (let index = 0; index < messages.length; index += 1) {
      const before = previous.messages[index];
      const after = messages[index];
      if (before === after) continue;
      if (!before || !after || before.id !== after.id || previous.aliasedLocalIds.has(after.id)) {
        incremental = false;
        break;
      }
      changed.push(after);
    }
    if (incremental) {
      if (changed.length === 0) return { ...previous, messages, changedIds: NO_IDS };
      const tail = changed.length === 1 ? changed[0] : undefined;
      if (tail && previous.overrides === null && (previous.single === null || previous.single.id === tail.id)) {
        const base = previous.base;
        return {
          ...previous,
          messages,
          single: tail,
          lookup: { get: (id) => (id === tail.id ? tail : base.get(id)) },
          changedIds: new Set([tail.id]),
        };
      }
      const nextOverrides = new Map(previous.overrides ?? undefined);
      if (previous.single) nextOverrides.set(previous.single.id, previous.single);
      const changedIds = new Set<string>();
      for (const message of changed) {
        nextOverrides.set(message.id, message);
        changedIds.add(message.id);
      }
      if (nextOverrides.size <= 8) {
        const base = previous.base;
        return {
          ...previous,
          messages,
          single: null,
          overrides: nextOverrides,
          lookup: { get: (id) => nextOverrides.get(id) ?? base.get(id) },
          changedIds,
        };
      }
    }
  }
  const base = indexChatMessages(messages, aliases, references);
  return {
    messages,
    aliases,
    references,
    base,
    aliasedLocalIds: aliases.size > 0 ? new Set(aliases.values()) : NO_IDS,
    single: null,
    overrides: null,
    lookup: base,
    changedIds: null,
  };
}

interface RowContextValue {
  shared: MessageRowShared;
  rows: readonly VisibleMessage[];
  canSend: boolean;
  keepWorkingRowId: string | null;
  pinnedIds: ReadonlySet<string>;
  stillWorkingIds: ReadonlySet<string>;
  branchPoints: ReadonlySet<string>;
  animationActive: boolean;
  playbackActive: boolean;
  playbackResumes: boolean;
  playbackPaused: boolean;
  arrivals: ReadonlySet<string>;
  revealedIds: ReadonlySet<string>;
  responseIds: ReadonlySet<string>;
  responseVisible: boolean;
  responseStyle: ComponentProps<typeof Animated.View>["style"];
  firstUserId: string | null;
  messagesById: MessageLookup;
  replyJumpOf: (replyId: string) => ReplyJumpState | undefined;
  promptController: QuestionPromptController | undefined;
  upload: ChatUpload | null | undefined;
  outboxStatuses: ReadonlyMap<string, OutboxRowStatus> | undefined;
  selectingMessageId: string | null;
  turnSummaries: ReadonlyMap<string, TurnStepsSummary> | undefined;
  onOpenTurn: ((turnId: string) => void) | undefined;
  dayLabels: ReadonlyMap<string, string>;
  branchDivider: { rowId: string; label: string | null; onOpen: (() => void) | undefined } | null;
  unreadLineRowId: string | null;
  unreadLine: { color: string | undefined; animated: Set<string> };
  highlightedRowId: string | null;
  highlight: RowHighlight;
}

interface RowHighlight {
  color: string;
  run: number;
  shown: Set<number>;
}

const FOCUS_HIGHLIGHT_OPACITY = 0.16;
const FOCUS_HIGHLIGHT_IN_MS = 180;
const FOCUS_HIGHLIGHT_HOLD_MS = 900;
const FOCUS_HIGHLIGHT_OUT_MS = 700;
const FOCUS_HIGHLIGHT_IN = {
  duration: FOCUS_HIGHLIGHT_IN_MS,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.Never,
};
const FOCUS_HIGHLIGHT_OUT = {
  duration: FOCUS_HIGHLIGHT_OUT_MS,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.Never,
};

function FocusHighlight({ color, run, shown }: RowHighlight) {
  const opacity = useSharedValue(0);
  const [first] = useState(() => !shown.has(run));
  useEffect(() => {
    if (!first) return;
    shown.add(run);
    opacity.set(
      withSequence(
        withTiming(FOCUS_HIGHLIGHT_OPACITY, FOCUS_HIGHLIGHT_IN),
        withDelay(FOCUS_HIGHLIGHT_HOLD_MS, withTiming(0, FOCUS_HIGHLIGHT_OUT)),
      ),
    );
  }, [first, run, shown, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  if (!first) return null;
  return (
    <Animated.View
      pointerEvents="none"
      className="absolute -inset-x-2 -top-1 rounded-2xl"
      style={[{ backgroundColor: color, bottom: CHAT_ROW_GAP - 4, borderCurve: "continuous" }, style]}
    />
  );
}

interface RowStore {
  get: () => RowContextValue;
  stage: (next: RowContextValue) => void;
  subscribe: (id: string, listener: () => void) => () => void;
  publish: (next: RowContextValue, changedMessageIds: ReadonlySet<string> | null) => void;
}

function sameGlobalRowContext(previous: RowContextValue, next: RowContextValue): boolean {
  return (
    previous.shared === next.shared &&
    previous.canSend === next.canSend &&
    previous.keepWorkingRowId === next.keepWorkingRowId &&
    previous.pinnedIds === next.pinnedIds &&
    previous.stillWorkingIds === next.stillWorkingIds &&
    previous.branchPoints === next.branchPoints &&
    previous.animationActive === next.animationActive &&
    previous.playbackActive === next.playbackActive &&
    previous.playbackResumes === next.playbackResumes &&
    previous.playbackPaused === next.playbackPaused &&
    previous.arrivals === next.arrivals &&
    previous.revealedIds === next.revealedIds &&
    previous.responseIds === next.responseIds &&
    previous.responseVisible === next.responseVisible &&
    previous.responseStyle === next.responseStyle &&
    previous.firstUserId === next.firstUserId &&
    previous.replyJumpOf === next.replyJumpOf &&
    previous.promptController === next.promptController &&
    previous.upload === next.upload &&
    previous.outboxStatuses === next.outboxStatuses &&
    previous.selectingMessageId === next.selectingMessageId &&
    previous.turnSummaries === next.turnSummaries &&
    previous.onOpenTurn === next.onOpenTurn &&
    previous.dayLabels === next.dayLabels &&
    previous.branchDivider === next.branchDivider &&
    previous.unreadLineRowId === next.unreadLineRowId &&
    previous.unreadLine === next.unreadLine &&
    previous.highlightedRowId === next.highlightedRowId &&
    previous.highlight === next.highlight
  );
}

function createRowStore(initial: RowContextValue): RowStore {
  let committed = initial;
  let latest = initial;
  const listenersById = new Map<string, Set<() => void>>();
  const notifyIds = (ids: Iterable<string>) => {
    for (const id of ids) {
      const listeners = listenersById.get(id);
      if (listeners) for (const listener of [...listeners]) listener();
    }
  };
  return {
    get: () => latest,
    stage: (next) => {
      latest = next;
    },
    subscribe: (id, listener) => {
      let listeners = listenersById.get(id);
      if (!listeners) {
        listeners = new Set();
        listenersById.set(id, listeners);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && listenersById.get(id) === listeners) listenersById.delete(id);
      };
    },
    publish: (next, changedMessageIds) => {
      const previous = committed;
      latest = next;
      if (previous === next) return;
      committed = next;
      if (
        changedMessageIds !== null &&
        sameGlobalRowContext(previous, next) &&
        previous.rows.length === next.rows.length
      ) {
        const dirtyIds = new Set<string>();
        let sameRowIds = true;
        for (let index = 0; index < next.rows.length; index += 1) {
          const before = previous.rows[index];
          const after = next.rows[index];
          if (before === after) continue;
          if (!before || !after || before.id !== after.id) {
            sameRowIds = false;
            break;
          }
          dirtyIds.add(after.id);
        }
        if (sameRowIds) {
          if (changedMessageIds.size > 0) {
            for (const row of next.rows) {
              if (row.kind === "message" && row.replyToMessageId && changedMessageIds.has(row.replyToMessageId)) {
                dirtyIds.add(row.id);
              }
            }
          }
          notifyIds(dirtyIds);
          return;
        }
      }
      for (const listeners of [...listenersById.values()]) {
        for (const listener of [...listeners]) listener();
      }
    },
  };
}

const RowStoreContext = createContext<RowStore | null>(null);

interface TimeRevealStyles {
  shift: ComponentProps<typeof Animated.View>["style"];
  label: ComponentProps<typeof Animated.View>["style"];
}

const TimeRevealStylesContext = createContext<TimeRevealStyles | null>(null);

const MESSAGE_TIME = { hour: "numeric", minute: "2-digit" } as const;

function MessageTimeLabel({
  createdAt,
  width,
  animatedStyle,
}: {
  createdAt: string;
  width: number;
  animatedStyle: ComponentProps<typeof Animated.View>["style"];
}) {
  const { format } = useText();
  const label = useMemo(() => {
    const at = messageTime(createdAt);
    return Number.isNaN(at) ? null : format.date(new Date(at), MESSAGE_TIME);
  }, [createdAt, format]);
  if (!label) return null;
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute top-0 bottom-0 items-end justify-center"
      style={[{ end: -(LIST_PADDING - 12), width }, animatedStyle]}
    >
      <Typography.Paragraph
        type="body-xs"
        numberOfLines={1}
        maxFontSizeMultiplier={MESSAGE_TIME_MAX_FONT_SCALE}
        className="text-muted"
      >
        {label}
      </Typography.Paragraph>
    </Animated.View>
  );
}

function MessageWithTime({
  createdAt,
  reveal,
  children,
}: PropsWithChildren<{ createdAt: string | undefined; reveal: ChatTimeReveal }>) {
  const mounted = useContext(ChatTimesMountedContext);
  const timeStyles = useContext(TimeRevealStylesContext);
  return (
    <View>
      <Animated.View style={mounted ? timeStyles?.shift : undefined}>{children}</Animated.View>
      {mounted && createdAt && timeStyles ? (
        <MessageTimeLabel createdAt={createdAt} width={reveal.width} animatedStyle={timeStyles.label} />
      ) : null}
    </View>
  );
}

interface ChatRowBodyProps {
  message: VisibleMessage;
  hidden: boolean;
  responseStyle: RowContextValue["responseStyle"] | undefined;
  highlight: RowHighlight | null;
  day: string | undefined;
  unreadLine: { color: string | undefined; animated: Set<string> } | null;
  turn: TurnStepsSummary | undefined;
  onOpenTurn: ((turnId: string) => void) | undefined;
  branchDivider: RowContextValue["branchDivider"];
  isFirstUser: boolean;
  source: ChatMessage | undefined;
  replyJump: ReplyJumpState | undefined;
  questionForm: QuestionPromptController | undefined;
  upload: ChatUpload | undefined;
  outbox: OutboxRowStatus | undefined;
  selecting: boolean;
  arriving: boolean;
  animate: boolean;
  playing: boolean;
  playbackResumes: boolean;
  playbackPaused: boolean;
  revealed: boolean;
  pinned: boolean;
  stillWorking: boolean;
  branchable: boolean;
  canAnswer: boolean;
  shared: MessageRowShared;
}

const ChatRowBody = memo(function ChatRowBody({
  message,
  hidden,
  responseStyle,
  highlight,
  day,
  unreadLine,
  turn,
  onOpenTurn,
  branchDivider,
  isFirstUser,
  source,
  replyJump,
  questionForm,
  upload,
  outbox,
  selecting,
  arriving,
  animate,
  playing,
  playbackResumes,
  playbackPaused,
  revealed,
  pinned,
  stillWorking,
  branchable,
  canAnswer,
  shared,
}: ChatRowBodyProps) {
  const timeReveal = useContext(ChatTimeRevealContext);
  const turnId = turn?.turnId;
  const openTurn = useMemo(() => (onOpenTurn && turnId ? () => onOpenTurn(turnId) : undefined), [onOpenTurn, turnId]);
  const messageRow =
    message.kind === "thinking" ? null : (
      <MessageRow
        message={message}
        isFirstUser={isFirstUser}
        source={source}
        replyJump={replyJump}
        questionForm={questionForm}
        upload={upload}
        outbox={outbox}
        selecting={selecting}
        arriving={arriving}
        animate={animate}
        playing={playing}
        playbackResumes={playbackResumes}
        playbackPaused={playbackPaused}
        revealed={revealed}
        pinned={pinned}
        stillWorking={stillWorking}
        branchable={branchable}
        canAnswer={canAnswer}
        shared={shared}
      />
    );
  return (
    <Animated.View
      style={[ROW_STYLE, responseStyle]}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
    >
      {highlight ? <FocusHighlight key={highlight.run} {...highlight} /> : null}
      {day ? (
        <Typography.Paragraph type="body-xs" align="center" className="pb-3 pt-1 text-muted">
          {day}
        </Typography.Paragraph>
      ) : null}
      {unreadLine ? <UnreadLineRow rowId={message.id} color={unreadLine.color} animated={unreadLine.animated} /> : null}
      {turn ? <ChatTurnStepsRow summary={turn} muted={shared.themeMuted} onPress={openTurn} /> : null}
      {message.kind === "message" && timeReveal ? (
        <MessageWithTime createdAt={message.createdAt} reveal={timeReveal}>
          {messageRow}
        </MessageWithTime>
      ) : (
        messageRow
      )}
      {branchDivider ? (
        <BranchDividerRow label={branchDivider.label} onOpen={branchDivider.onOpen} muted={shared.muted} />
      ) : null}
    </Animated.View>
  );
});

function buildRowProps(row: RowContextValue, item: VisibleMessage, index: number): ChatRowBodyProps {
  const latest = row.rows[index];
  const message = latest?.id === item.id ? latest : item;
  const response = row.responseIds.has(message.id);
  const arriving = row.arrivals.has(message.id);
  const revealed = row.revealedIds.has(message.id);
  return {
    message,
    hidden: response && !row.responseVisible,
    responseStyle: response ? row.responseStyle : undefined,
    highlight: message.id === row.highlightedRowId ? row.highlight : null,
    day: row.dayLabels.get(message.id),
    unreadLine: message.id === row.unreadLineRowId ? row.unreadLine : null,
    turn: row.turnSummaries?.get(message.id),
    onOpenTurn: row.onOpenTurn,
    branchDivider: row.branchDivider?.rowId === message.id ? row.branchDivider : null,
    isFirstUser: message.id === row.firstUserId,
    source:
      message.kind === "message" && message.replyToMessageId
        ? row.messagesById.get(message.replyToMessageId)
        : undefined,
    replyJump: row.replyJumpOf(message.id),
    questionForm: message.id === row.promptController?.messageId ? row.promptController : undefined,
    upload: row.upload?.messageId === message.id ? row.upload : undefined,
    outbox: row.outboxStatuses?.get(message.id),
    selecting: message.id === row.selectingMessageId,
    arriving,
    animate: row.animationActive && (arriving || revealed),
    playing: arriving && row.playbackActive,
    playbackResumes: revealed && row.playbackResumes,
    playbackPaused: revealed && row.playbackPaused,
    revealed,
    pinned: row.pinnedIds.has(message.id),
    stillWorking: row.stillWorkingIds.has(message.id),
    branchable: row.branchPoints.has(message.id),
    canAnswer: (message.kind === "question" && row.canSend) || message.id === row.keepWorkingRowId,
    shared: row.shared,
  };
}

function sameRowProps(previous: ChatRowBodyProps, next: ChatRowBodyProps): boolean {
  return (
    previous.message === next.message &&
    previous.hidden === next.hidden &&
    previous.responseStyle === next.responseStyle &&
    previous.highlight === next.highlight &&
    previous.day === next.day &&
    previous.unreadLine === next.unreadLine &&
    previous.turn === next.turn &&
    previous.onOpenTurn === next.onOpenTurn &&
    previous.branchDivider === next.branchDivider &&
    previous.isFirstUser === next.isFirstUser &&
    previous.source === next.source &&
    previous.replyJump === next.replyJump &&
    previous.questionForm === next.questionForm &&
    previous.upload === next.upload &&
    previous.outbox === next.outbox &&
    previous.selecting === next.selecting &&
    previous.arriving === next.arriving &&
    previous.animate === next.animate &&
    previous.playing === next.playing &&
    previous.playbackResumes === next.playbackResumes &&
    previous.playbackPaused === next.playbackPaused &&
    previous.revealed === next.revealed &&
    previous.pinned === next.pinned &&
    previous.stillWorking === next.stillWorking &&
    previous.branchable === next.branchable &&
    previous.canAnswer === next.canAnswer &&
    previous.shared === next.shared
  );
}

const ChatRow = memo(function ChatRow({ item, index }: { item: VisibleMessage; index: number }) {
  const store = useContext(RowStoreContext);
  const subscribe = useCallback(
    (listener: () => void) => (store ? store.subscribe(item.id, listener) : () => undefined),
    [store, item.id],
  );
  const kept = useRef<ChatRowBodyProps | null>(null);
  const getSnapshot = useCallback(() => {
    if (!store) return null;
    const next = buildRowProps(store.get(), item, index);
    const previous = kept.current;
    if (previous && sameRowProps(previous, next)) return previous;
    kept.current = next;
    return next;
  }, [store, item, index]);
  const props = useSyncExternalStore(subscribe, getSnapshot);
  return props ? <ChatRowBody {...props} /> : null;
});

function renderRow({ item, index }: { item: VisibleMessage; index: number }) {
  return <ChatRow item={item} index={index} />;
}

function sameRowStructure(
  previous: readonly VisibleMessage[],
  next: readonly VisibleMessage[],
  type: (message: VisibleMessage) => string,
): boolean {
  if (previous.length !== next.length) return false;
  for (let index = 0; index < next.length; index += 1) {
    const before = previous[index];
    const after = next[index];
    if (before === after) continue;
    if (!before || !after || before.id !== after.id || type(before) !== type(after)) return false;
  }
  return true;
}

function useKeptValue<T>(value: T, same: (kept: T, next: T) => boolean): T {
  const [kept, setKept] = useState(value);
  if (kept === value || same(kept, value)) return kept;
  setKept(value);
  return value;
}

function sameIdSet(kept: ReadonlySet<string>, next: ReadonlySet<string>): boolean {
  if (kept.size !== next.size) return false;
  for (const id of next) if (!kept.has(id)) return false;
  return true;
}

function samePlacedPages(kept: PlacedChatPages, next: PlacedChatPages): boolean {
  return keptPlacedChatPages(kept, next) === kept;
}

function usePlacedPages(messages: ChatMessage[]): PlacedChatPages {
  const placed = useMemo(() => placedPagesOf(messages), [messages]);
  return useKeptValue(placed, samePlacedPages);
}

function samePageMessages(
  kept: ReadonlyMap<string, ChatBubbleMessage>,
  next: ReadonlyMap<string, ChatBubbleMessage>,
): boolean {
  return kept.size === next.size && [...next].every(([id, message]) => kept.get(id) === message);
}

function usePlacedPageMessages(messages: ChatMessage[], placed: PlacedChatPages) {
  const pages = useMemo(
    () =>
      new Map(
        placed.replyByPage.size
          ? messages.flatMap((row) =>
              row.kind === "message" && placed.replyByPage.has(row.id) ? [[row.id, row] as const] : [],
            )
          : [],
      ),
    [messages, placed],
  );
  return useKeptValue<ReadonlyMap<string, ChatBubbleMessage>>(pages, samePageMessages);
}

function onlyAttachmentNamed(attachments: readonly AttachmentSummary[], name: string) {
  const matches = new Map(
    attachments
      .filter((attachment) => attachment.name === name)
      .map((attachment) => [attachment.id, attachment] as const),
  );
  return matches.size === 1 ? matches.values().next().value : undefined;
}

function useLatest<T>(value: T) {
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  });
  return latest;
}

function useListRows(rows: VisibleMessage[], type: (message: VisibleMessage) => string): VisibleMessage[] {
  return useKeptValue(rows, (kept, next) => sameRowStructure(kept, next, type));
}

function sameRowAgents(kept: readonly MobileAgent[], next: readonly MobileAgent[]): boolean {
  return (
    kept.length === next.length &&
    next.every((agent, index) => {
      const before = kept[index];
      return (
        before !== undefined &&
        before.id === agent.id &&
        before.serverId === agent.serverId &&
        before.name === agent.name &&
        before.avatarSeed === agent.avatarSeed &&
        before.avatarHue === agent.avatarHue &&
        before.avatarColor === agent.avatarColor
      );
    })
  );
}

interface ActivityEntry {
  spec: ChatActivitySpec;
  pressKey: string | null;
  handler: unknown;
}

function sameActivityAgent(left: ChatActivitySpec["agent"], right: ChatActivitySpec["agent"]): boolean {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.id === right.id &&
      left.serverId === right.serverId &&
      left.avatarHue === right.avatarHue &&
      left.avatarSeed === right.avatarSeed &&
      left.avatarColor === right.avatarColor)
  );
}

function sameActivityEntries(kept: readonly ActivityEntry[], next: readonly ActivityEntry[]): boolean {
  return (
    kept.length === next.length &&
    next.every((entry, index) => {
      const before = kept[index];
      return (
        before !== undefined &&
        before.pressKey === entry.pressKey &&
        before.handler === entry.handler &&
        before.spec.key === entry.spec.key &&
        before.spec.label === entry.spec.label &&
        before.spec.accessibilityLabel === entry.spec.accessibilityLabel &&
        before.spec.mood === entry.spec.mood &&
        before.spec.online === entry.spec.online &&
        before.spec.animateAvatar === entry.spec.animateAvatar &&
        before.spec.shimmer === entry.spec.shimmer &&
        sameActivityAgent(before.spec.agent, entry.spec.agent)
      );
    })
  );
}

const ListHeaderContext = createContext<ReactNode>(null);
const ListFooterContext = createContext<ReactNode>(null);

function ChatListHeader() {
  return useContext(ListHeaderContext);
}

function ChatListFooter() {
  const content = useContext(ListFooterContext);
  const listRef = useContext(PreviewListContext);
  const view = useRef<ViewInstance>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (mounted.current) view.current?.measure((_x, _y, _width, height) => listRef?.current?.reportFooterSize(height));
    mounted.current = true;
  });
  return (
    <View ref={view} collapsable={false}>
      {content}
    </View>
  );
}

const LIST_HEADER = <ChatListHeader />;
const LIST_FOOTER = <ChatListFooter />;
const LIST_STYLE = { flex: 1 } as const;
const CONCEALED = { opacity: 0 } as const;

function messageSourceText(message: ChatBubbleMessage): string {
  if (!message.body.includes("](")) return message.body;
  const attachmentNames = new Map((message.attachments ?? []).map((attachment) => [attachment.id, attachment.name]));
  return expandAttachmentReferences(expandChatTagReferences(withChatPageTitles(message.body)), (reference) =>
    attachmentNames.get(reference.attachmentId),
  );
}

function openFullMessage(
  message: ChatBubbleMessage,
  title: string,
  remoteContent: boolean,
  origin: CodePreviewEntry["message"],
): void {
  const previewId = storeCodePreview({
    kind: readsAsMarkdown(message.body) ? "markdown" : "text",
    source: messageSourceText(message).trim(),
    title,
    remoteContent,
    looseTables: true,
    message: origin,
  });
  router.push({ pathname: "/code-preview/[previewId]", params: { previewId } });
}

function messageCopyText(message: ChatBubbleMessage): string {
  return markdownCopyText(
    messageSourceText(message),
    (body) => parseFinishedChatMarkdown(body, true, message.author === "agent"),
    decodeHtmlEntities,
  ).trim();
}

function replyStopped(message: ChatBubbleMessage): boolean {
  return message.status === "interrupted" || stoppedReplyFailed(message);
}

function offersKeepWorking(message: ChatMessage): boolean {
  if (message.kind === "plan-stopped") return true;
  return message.kind === "message" && message.author === "agent" && replyStopped(message);
}

function TurnFailure({
  reason,
  link,
  retry,
  serverId,
  agentId,
}: {
  reason: string | undefined;
  link: string | undefined;
  retry: TurnRetryOffer | undefined;
  serverId: string;
  agentId: string | undefined;
}) {
  const { t, errorMessage } = useText();
  const text = errorMessage(reason, t("mobile.chat.failure.fallback"));
  const notice = (
    <ChatAgentNotice
      icon={CircleX}
      tone="danger"
      text={text}
      accessibilityLabel={`${t("mobile.chat.failure.title")}. ${text}`}
      alert
      action={link ? { label: t("mobile.chat.failure.verifyAccount"), onPress: () => openMessageLink(link) } : null}
    />
  );
  if (!retry || !agentId) return notice;
  return (
    <View className="items-end gap-2 self-end">
      {notice}
      <TurnRetryActions offer={retry} serverId={serverId} agentId={agentId} />
    </View>
  );
}

function MeetCallRow({
  call,
  agentId,
  serverId,
}: {
  call: Extract<ChatMessage, { kind: "meet" }>["call"];
  agentId: string | undefined;
  serverId: string;
}) {
  const { t, sourceText, errorMessage, format } = useText();
  const canControl = useMobileWorkspaceSelector((workspace) => workspace.canControlMeet(serverId));
  const canRetry = useMobileWorkspaceSelector((workspace) => workspace.canRetryMeet(serverId));
  const canRead = useMobileWorkspaceSelector((workspace) => workspace.canReadThreads(serverId));
  const send = useMobileWorkspaceSelector((workspace) => workspace.sendMessage);
  const [pending, setPending] = useState<MeetAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [visible, setVisible] = useState(0);
  const phase = call.phase;
  const labels = {
    partial: "mobile.chat.meet.partial",
    joining: "mobile.chat.meet.joining",
    live: "mobile.chat.meet.live",
    leaving: "mobile.chat.meet.leaving",
    ended: call.lines.length ? "mobile.chat.meet.saved" : "mobile.chat.meet.ended",
    failed: "mobile.chat.meet.failed",
  } as const;
  const notice = call.progress ?? (phase === "failed" ? call.notice : undefined);
  const tone =
    phase === "live"
      ? "text-success-text"
      : phase === "failed"
        ? "text-warning-text"
        : phase === "ended" && call.lines.length
          ? "text-accent"
          : "text-muted";
  const control = (action: MeetAction) => {
    if (!canControl || pending || !call.id || !agentId || phase === "partial") return;
    setPending(action);
    setError(null);
    send(agentId, `/meet ${action}`, [], call.id, serverId, Crypto.randomUUID())
      .catch((cause: unknown) => setError(errorMessage(cause, t("mobile.chat.meet.controlFailed"))))
      .finally(() => setPending(null));
  };
  return (
    <View className="gap-2 py-2">
      <View className="flex-row flex-wrap items-center gap-2">
        <Typography.Paragraph type="body-sm" weight="semibold">
          {t("mobile.chat.meet.transcript")}
        </Typography.Paragraph>
        <Typography.Paragraph type="body-xs" className={tone}>
          {t(labels[phase])}
        </Typography.Paragraph>
      </View>
      {notice ? (
        <Typography.Paragraph type="body-sm" className="text-muted">
          {sourceText(notice)}
        </Typography.Paragraph>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        {call.lines.length ? (
          <Button size="sm" variant="tertiary" onPress={() => setVisible(visible ? 0 : 20)}>
            <Button.Label>
              {visible ? t("mobile.chat.meet.hide") : t("mobile.chat.meet.lines", { count: call.lines.length })}
            </Button.Label>
          </Button>
        ) : null}
        {agentId && call.taskId && canRead ? (
          <Button
            size="sm"
            variant="tertiary"
            onPress={() => {
              if (call.taskId)
                router.push({ pathname: "/task/[taskId]", params: { taskId: call.taskId, agentId, serverId } });
            }}
          >
            <Button.Label>{t("mobile.chat.meet.thread")}</Button.Label>
          </Button>
        ) : null}
        {agentId && call.id && canControl && phase !== "leaving" && phase !== "partial" ? (
          <>
            {phase !== "joining" ? (
              <Button size="sm" variant="tertiary" isDisabled={!!pending} onPress={() => control("reconnect")}>
                {pending === "reconnect" ? <Spinner size="sm" /> : null}
                <Button.Label>{t("mobile.chat.meet.reconnect")}</Button.Label>
              </Button>
            ) : null}
            {phase === "joining" || phase === "live" ? (
              <Button size="sm" variant="danger-soft" isDisabled={!!pending} onPress={() => control("leave")}>
                {pending === "leave" ? <Spinner size="sm" /> : null}
                <Button.Label>{phase === "joining" ? t("common.cancel") : t("mobile.chat.meet.leave")}</Button.Label>
              </Button>
            ) : null}
          </>
        ) : null}
      </View>
      {error ? (
        <Typography.Paragraph type="body-xs" accessibilityRole="alert" className="text-danger-text">
          {error}
        </Typography.Paragraph>
      ) : null}
      {agentId && call.id && canControl && phase === "live" ? (
        <MeetModelMenu key={call.id} serverId={serverId} callId={call.id} modelId={call.modelId} disabled={!!pending} />
      ) : null}
      {phase === "live" && call.modelFallback ? (
        <Typography.Paragraph type="body-xs" className="text-muted">
          {t("status.agent.meetModelFallback")}
        </Typography.Paragraph>
      ) : null}
      {canControl && canRetry && agentId && call.id && phase === "live"
        ? call.interrupted?.map((item) => (
            <View key={item.id} className="gap-1">
              <Typography.Paragraph type="body-sm">
                {t("mobile.chat.meet.interruptedRequest", { text: item.text })}
              </Typography.Paragraph>
              <Button size="sm" variant="secondary" isDisabled={!!pending} onPress={() => control(`retry ${item.id}`)}>
                <Button.Label>{t("common.retry")}</Button.Label>
              </Button>
            </View>
          ))
        : null}
      {visible > 0 && call.lines.length > visible ? (
        <Button size="sm" variant="ghost" onPress={() => setVisible((count) => count + 20)}>
          <Button.Label>{t("mobile.chat.meet.earlier")}</Button.Label>
        </Button>
      ) : null}
      {visible > 0
        ? call.lines.slice(-visible).map((line) => {
            const entry = meetLine(line.itemType, line.text, call.guest);
            const speaker =
              entry.speaker ??
              (line.itemType === "call-status" ? t("mobile.chat.meet.openbot") : t("mobile.chat.meet.unknownSpeaker"));
            const at = messageTime(line.createdAt);
            return (
              <View key={line.id} className="gap-1">
                <View className="flex-row flex-wrap items-baseline gap-2">
                  <Typography.Paragraph type="body-xs" weight="semibold">
                    {speaker}
                  </Typography.Paragraph>
                  {Number.isNaN(at) ? null : (
                    <Typography.Paragraph type="body-xs" className="text-muted">
                      {format.date(new Date(at), { ...MESSAGE_TIME, second: "2-digit" })}
                    </Typography.Paragraph>
                  )}
                </View>
                <Typography.Paragraph type="body-sm" selectable>
                  {entry.notice ? sourceText(entry.text) : entry.text}
                </Typography.Paragraph>
              </View>
            );
          })
        : null}
    </View>
  );
}

function TurnRetryActions({ offer, serverId, agentId }: { offer: TurnRetryOffer; serverId: string; agentId: string }) {
  const { t, errorMessage } = useText();
  const { theme } = useUniwind();
  const canRetry = useMobileWorkspaceSelector((workspace) => workspace.canRetryTurn(serverId));
  const picksModel = useMobileWorkspaceSelector((workspace) => workspace.canRetryTurnOnModel(serverId));
  const retryTurn = useMobileWorkspaceSelector((workspace) => workspace.retryTurn);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  if (!canRetry) return null;
  const models = picksModel ? offer.models : [];
  const modelName = (choice: AgentModelChoice) =>
    t("mobile.agent.backupModels.withProvider", { model: choice.model, provider: agentProviderName(choice.provider) });
  const start = (model?: AgentModelChoice) => {
    if (retrying) return;
    void haptics.selection();
    setRetrying(true);
    setRetryError(null);
    retryTurn(serverId, { agentId, turnId: offer.turnId, ...(model ? { model } : {}) })
      .catch((error: unknown) => {
        void haptics.notification("error");
        setRetryError(errorMessage(error, t("mobile.chat.failure.retryFailed")));
      })
      .finally(() => setRetrying(false));
  };
  return (
    <View className="items-end gap-1.5">
      <View className="flex-row items-center gap-2">
        {models.length > 0 ? (
          <MenuView
            colorScheme={theme === "dark" ? "dark" : "light"}
            actions={models.map((model, index) => ({ id: String(index), title: modelName(model) }))}
            onPressAction={({ nativeEvent }) => {
              const model = models[Number(nativeEvent.event)];
              if (model) start(model);
            }}
          >
            <View
              accessible
              accessibilityRole="button"
              accessibilityState={{ disabled: retrying }}
              className="min-h-9 justify-center rounded-full bg-default px-3.5"
            >
              <Typography.Paragraph type="body-sm" weight="semibold" className="text-default-foreground">
                {t("mobile.chat.failure.retryOn")}
              </Typography.Paragraph>
            </View>
          </MenuView>
        ) : null}
        <Button size="sm" variant="tertiary" className="rounded-full" isDisabled={retrying} onPress={() => start()}>
          {retrying ? <Spinner size="sm" /> : null}
          <Button.Label className="font-sans font-semibold">{t("common.retry")}</Button.Label>
        </Button>
      </View>
      {retryError ? (
        <Typography.Paragraph
          type="body-xs"
          accessibilityRole="alert"
          numberOfLines={4}
          className="px-1 text-danger-text"
        >
          {retryError}
        </Typography.Paragraph>
      ) : null}
    </View>
  );
}

function PlanStoppedNotice({ text, onKeepWorking }: { text: string; onKeepWorking: (() => void) | undefined }) {
  const { t, sourceText } = useText();
  return (
    <ChatAgentNotice
      icon={CirclePause}
      tone="muted"
      text={sourceText(text)}
      action={onKeepWorking ? { label: t("mobile.chat.keepWorking"), onPress: onKeepWorking } : null}
    />
  );
}

function ReplyStoppedNotice({
  reason,
  onKeepWorking,
}: {
  reason: string | undefined;
  onKeepWorking: (() => void) | undefined;
}) {
  const { t, errorMessage } = useText();
  const action = onKeepWorking ? { label: t("mobile.chat.keepWorking"), onPress: onKeepWorking } : null;
  if (reason === undefined)
    return <ChatAgentNotice icon={CirclePause} tone="muted" text={t("mobile.chat.replyStopped")} action={action} />;
  const text = errorMessage(reason, t("mobile.chat.replyStopped"));
  return (
    <ChatAgentNotice
      icon={CircleX}
      tone="danger"
      text={text}
      accessibilityLabel={`${t("mobile.chat.failure.title")}. ${text}`}
      alert
      action={action}
    />
  );
}

function ProviderSilenceNotice({ provider, minutes }: { provider: string; minutes: number }) {
  const { t } = useText();
  return (
    <View className="pb-3">
      <ChatAgentNotice
        icon={TriangleAlert}
        tone="warning"
        text={t("mobile.chat.providerSilent", { provider, count: minutes })}
      />
    </View>
  );
}

function SilentTurnNotice({
  provider,
  turn,
  serverId,
  canSend,
}: {
  provider: string;
  turn: AgentRuntimeSilentTurn;
  serverId: string;
  canSend: boolean;
}) {
  const { t, errorMessage } = useText();
  const canRetry = useMobileWorkspaceSelector((workspace) => workspace.canRetryTurn(serverId)) && turn.retry;
  const retryTurn = useMobileWorkspaceSelector((workspace) => workspace.retryTurn);
  const interruptTurn = useMobileWorkspaceSelector((workspace) => workspace.interruptTurn);
  const [running, setRunning] = useState<"retry" | "stop" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const start = (action: "retry" | "stop") => {
    if (running) return;
    void haptics.selection();
    setRunning(action);
    setFailure(null);
    const request =
      action === "retry"
        ? retryTurn(serverId, { agentId: turn.agentId, turnId: turn.turnId })
        : interruptTurn(turn.agentId, turn.turnId, serverId);
    request
      .catch((error: unknown) => {
        void haptics.notification("error");
        setFailure(
          errorMessage(
            error,
            t(action === "retry" ? "mobile.chat.failure.retryFailed" : "mobile.chat.composer.stopFailed"),
          ),
        );
      })
      .finally(() => setRunning(null));
  };
  if (!canSend)
    return (
      <View className="items-end gap-1.5 pb-3">
        <ChatAgentNotice icon={Clock} tone="muted" text={t("mobile.chat.noAnswerTitle")} />
      </View>
    );
  const detail = canRetry
    ? t("mobile.chat.noAnswerRetry", { provider })
    : t("mobile.chat.noAnswerWorked", { provider });
  return (
    <View className="items-end gap-1.5 pb-3">
      <ChatAgentNotice icon={Clock} tone="muted" text={`${t("mobile.chat.noAnswerTitle")}. ${detail}`} />
      <View className="flex-row items-center gap-2">
        {canRetry ? (
          <Button
            size="sm"
            variant="tertiary"
            className="rounded-full"
            isDisabled={running !== null}
            onPress={() => start("retry")}
          >
            {running === "retry" ? <Spinner size="sm" /> : null}
            <Button.Label className="font-sans font-semibold">{t("common.retry")}</Button.Label>
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="tertiary"
          className="rounded-full"
          isDisabled={running !== null}
          onPress={() => start("stop")}
        >
          {running === "stop" ? <Spinner size="sm" /> : null}
          <Button.Label className="font-sans font-semibold">{t("mobile.chat.noAnswerStop")}</Button.Label>
        </Button>
      </View>
      {failure ? (
        <Typography.Paragraph
          type="body-xs"
          accessibilityRole="alert"
          numberOfLines={4}
          className="px-1 text-danger-text"
        >
          {failure}
        </Typography.Paragraph>
      ) : null}
    </View>
  );
}

function NoAnswerNotice({ text }: { text: string }) {
  const { sourceText } = useText();
  return <ChatAgentNotice icon={MessageCircleX} tone="muted" text={sourceText(text)} />;
}

const SCREEN_MOTION = new Set(["atLatest", "atBottom", "userScrolled"]);

function sameValues<T extends Omit<ChatMessageListProps, "motion"> | ChatMotion>(
  a: T,
  b: T,
  ignored?: ReadonlySet<string>,
): boolean {
  const before = new Map<string, unknown>(Object.entries(a));
  const after = Object.entries(b);
  return (
    after.length === before.size &&
    after.every(([key, value]) => ignored?.has(key) || (before.has(key) && Object.is(before.get(key), value)))
  );
}

function sameListProps(previous: ChatMessageListProps, next: ChatMessageListProps): boolean {
  const { motion: previousMotion, ...previousRest } = previous;
  const { motion: nextMotion, ...nextRest } = next;
  return sameValues(previousRest, nextRest) && sameValues(previousMotion, nextMotion, SCREEN_MOTION);
}

const NEWER_PAGE_SCREENS = 2;
const NO_APPROVALS: readonly PendingApproval[] = [];
const NO_BROWSER_REQUESTS: readonly BrowserTakeoverRequest[] = [];
const NO_IDS: ReadonlySet<string> = new Set();
const NO_CHANNELS: readonly { id: string; name: string }[] = [];

export const ChatMessageList = memo(function ChatMessageList({
  bubbleSurface,
  upload,
  outboxStatuses,
  target,
  accessibilityHidden = false,
  activity,
  activities,
  waitsForBackgroundWork = false,
  agents,
  motion,
  sending,
  awaitingTurn,
  startingProvider,
  keyboardOffset,
  canSend,
  online,
  appActive,
  activeTurnId,
  turnSummaries: givenTurnSummaries,
  onOpenTurn,
  onOpenNextTurn,
  onOpenSubagents,
  onOpenMemoryChanges,
  onKeepWorking,
  onSendCardReply,
  questionForm,
  onSelectQuestion,
  selectableQuestionIds,
  activityAccessory,
  approvals = NO_APPROVALS,
  browserRequests = NO_BROWSER_REQUESTS,
  serverName = "",
  onRespondApproval,
  readsWholeApprovals = false,
  allowsApprovalForRequest = false,
  onLoadWholeApproval,
  foreground,
  historyState,
  catchingUp = false,
  messages,
  messageAliases,
  referenceMessages,
  hasOlder,
  expectsOlder = hasOlder,
  olderCursor,
  olderLoading,
  olderError,
  onLoadOlder,
  onLoadNewer,
  muted,
  showStarter,
  outsideMainChat = false,
  topInset,
  onRetryHistory,
  onLoadPrompt,
  onLoadMessage,
  onLoadedMessageHidden,
  onReply,
  onBranch,
  onDeleteMessage,
  deletesAnyMessage = false,
  onMarkUnread,
  markUnreadMessageIds,
  onTogglePin,
  pinnedMessageIds = NO_IDS,
  stillWorkingMessageIds = NO_IDS,
  unreadLineMessageIds = null,
  sendChannels = NO_CHANNELS,
  onSendToChannel,
  branchPoints = NO_IDS,
  branchDivider = null,
  onOpenBranchSource,
  onReact,
  selectingMessageId = null,
  onSelectText,
  onSelectionChange,
  onDismissSelection,
  focusMessageId: requestedFocusId = null,
  focusUnread = false,
  focusPending = false,
  detached = false,
  onFocusPlaced,
  swipeGesture,
  pullShift,
  pullGesture,
  setTouchedPress,
}: ChatMessageListProps) {
  const { t, format, sourceText, errorMessage } = useText();
  const updateAgentRoutine = useMobileWorkspaceSelector((workspace) => workspace.updateAgentRoutine);
  const isFocused = useIsFocused();
  const timeOffset = useSharedValue(0);
  const timeWidth = useMessageTimeWidth();
  const [timesMounted, setTimesMounted] = useState(false);
  const timeShiftStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -timeOffset.get() * END_X }] }));
  const timeLabelStyle = useAnimatedStyle(() => {
    const distance = timeOffset.get();
    return {
      opacity: interpolate(distance, [timeWidth * 0.25, timeWidth], [0, 1], Extrapolation.CLAMP),
      transform: [{ translateX: Math.max(0, timeWidth - distance) * END_X }],
    };
  }, [timeWidth]);
  const timeRevealStyles = useMemo<TimeRevealStyles | null>(
    () => (timesMounted ? { shift: timeShiftStyle, label: timeLabelStyle } : null),
    [timesMounted, timeShiftStyle, timeLabelStyle],
  );
  const timeReveal = useMemo<ChatTimeReveal>(
    () => ({ offset: timeOffset, width: timeWidth, mount: () => setTimesMounted(true) }),
    [timeOffset, timeWidth],
  );
  const agentsById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);
  const rowAgents = useKeptValue(agents, sameRowAgents);
  const rowAgentsById = useMemo(() => new Map(rowAgents.map((agent) => [agent.id, agent])), [rowAgents]);
  const messageIndexRef = useRef<MessageIndexState | null>(null);
  const messageIndex = useMemo(
    () => nextMessageIndex(messageIndexRef.current, messages, messageAliases, referenceMessages),
    [messages, messageAliases, referenceMessages],
  );
  const messagesById = messageIndex.lookup;
  const screenReaderEnabled = useScreenReader();
  useEffect(() => stopReadAloud, []);
  const announcedPromptId = useRef<string | null>(null);
  useEffect(() => {
    const promptId = questionForm?.messageId ?? null;
    if (!questionForm?.question || !promptId || announcedPromptId.current === promptId) return;
    announcedPromptId.current = promptId;
    AccessibilityInfo.announceForAccessibility(
      t("mobile.chat.question.inputRequired", {
        question: markdownInlinePlainText(promptQuestionText(questionForm.question, sourceText)),
      }),
    );
  }, [questionForm?.messageId, questionForm?.question, sourceText, t]);
  const announcedApprovals = useRef(new Set<string>());
  useEffect(() => {
    for (const approval of approvals) {
      const key = String(approval.requestId);
      if (announcedApprovals.current.has(key)) continue;
      announcedApprovals.current.add(key);
      AccessibilityInfo.announceForAccessibility(
        t("mobile.chat.approval.inputRequired", {
          name: agentsById.get(approval.agentId)?.name ?? target.name,
          title: approvalTitle(approval, t),
        }),
      );
    }
  }, [approvals, agentsById, target.name, t]);
  const [themeForegroundColor, themeMutedColor] = useCSSVariable(["--openbot-text-primary", "--openbot-text-muted"]);
  const themeForeground = String(themeForegroundColor);
  const themeMuted = String(themeMutedColor);
  const reducedMotion = useReducedMotion();
  const textReveal = useLoopingMotionPreference("textReveal");
  const animateActivity = isFocused && online;
  const animateMessages = animateActivity && appActive;
  const watchesArrivals = animateMessages && historyState === "ready" && !catchingUp && !detached;
  const replyHaptics = useReplyHaptics(watchesArrivals && motion.responseVisible);
  const conversationKey = JSON.stringify([target.serverId, target.kind, target.id]);
  const replySession = useMemo(
    () => ({
      key: conversationKey,
      progress: new Map<string, number>(),
      revealed: new Set<string>(),
      keptOpen: new Map<string, boolean>(),
    }),
    [conversationKey],
  );
  const [revealedState, setRevealedState] = useState<{ session: typeof replySession; ids: ReadonlySet<string> }>({
    session: replySession,
    ids: NO_IDS,
  });
  const revealedIds = revealedState.session === replySession ? revealedState.ids : NO_IDS;
  const markRevealed = useCallback(
    (id: string) => {
      if (replySession.revealed.has(id)) return;
      replySession.revealed.add(id);
      setRevealedState({ session: replySession, ids: new Set(replySession.revealed) });
    },
    [replySession],
  );
  const { arriving: arrivals, entrances } = useMessageArrivals(replySession.key, messages, watchesArrivals);
  const messageColorMode = useMessageColor((state) => state.mode);
  const customMessageColor = useCustomMessageColor();
  const messageColorStyle = useMessageColor((state) => state.style);
  const backdropBubbleColor = useChatBackdrop((state) =>
    state.choice === "agent" ? state.agentPage?.bubbles?.yours : undefined,
  );
  const [themeSurface, controlFill] = useCSSVariable(["--openbot-bg-surface", "--openbot-bg-control"]);
  const seeThroughSetting = useMessageColor((state) => state.seeThrough);
  const backdropShown = useChatBackdropBase() !== null;
  const seeThrough = seeThroughSetting && backdropShown;
  const solidBubbleSurface = seeThrough ? undefined : bubbleSurface;
  const plainBubbleFill = seeThrough
    ? undefined
    : (mixColor(bubbleSurface, String(controlFill), PLAIN_BUBBLE_SHARE) ?? String(controlFill));
  const replyBubbleFill = useBackdropReplyFill() ?? plainBubbleFill;
  const dark = useUniwind().theme === "dark";
  const solidBubbleColor =
    backdropBubbleColor ??
    (messageColorMode === "custom"
      ? customMessageColor
      : avatarHeadColor(
          target.kind === "agent" ? target.avatarSeed : target.id,
          target.kind === "agent" ? target.avatarHue : null,
          target.kind === "agent" ? target.avatarColor : null,
        ));
  const userBubbleColor =
    messageColorStyle === "tint" ? tintedMessageColor(solidBubbleColor, String(themeSurface), dark) : solidBubbleColor;
  const coloredMessages = messageColorMode === "custom" || (messageColorMode === "agent" && target.kind === "agent");
  const userForeground = readableOn(userBubbleColor);
  const appearance = useConnectionAppearance(!canSend);
  const red = Number.parseInt(userBubbleColor.slice(1, 3), 16);
  const green = Number.parseInt(userBubbleColor.slice(3, 5), 16);
  const blue = Number.parseInt(userBubbleColor.slice(5, 7), 16);
  const gray = red * 0.213 + green * 0.715 + blue * 0.072;
  const userBubbleStyle = useAnimatedStyle(() => {
    const { saturation } = appearance.get();
    const r = Math.round(gray + (red - gray) * saturation);
    const g = Math.round(gray + (green - gray) * saturation);
    const b = Math.round(gray + (blue - gray) * saturation);
    return { backgroundColor: `rgb(${r}, ${g}, ${b})` };
  });

  const placedPages = usePlacedPages(messages);
  const listedMessages = useMemo(
    () =>
      placedPages.replyByPage.size ? messages.filter((message) => !placedPages.replyByPage.has(message.id)) : messages,
    [messages, placedPages],
  );
  const focusMessageId = requestedFocusId && (placedPages.replyByPage.get(requestedFocusId) ?? requestedFocusId);
  const turnSummaries = useMemo(
    () => summariesOnReplies(givenTurnSummaries, placedPages),
    [givenTurnSummaries, placedPages],
  );
  const placedPageMessages = usePlacedPageMessages(messages, placedPages);
  const rowShown = useChatRowShown(turnSummaries);
  const listView = useMemo(
    () =>
      chatListView({
        messages: listedMessages,
        shown: rowShown,
        focusMessageId,
        focusUnread,
        unreadMessageIds: unreadLineMessageIds,
        branchRowId: branchDivider?.afterId,
        text: { t, format },
        hasOlder,
        viewableImage: isViewableImage,
      }),
    [
      listedMessages,
      rowShown,
      unreadLineMessageIds,
      focusMessageId,
      focusUnread,
      branchDivider?.afterId,
      t,
      format,
      hasOlder,
    ],
  );
  const columnWidth = useColumnWidth();
  const rows: VisibleMessage[] = listView.rows;
  const { dayLabels, images } = listView;
  const tailIndex = rows.findLastIndex((message) => message.kind === "message" && message.author === "user");
  const focusIndex = !focusMessageId
    ? -1
    : focusUnread
      ? unreadLineMessageIds
        ? firstChatRowOf(rows, unreadLineMessageIds)
        : -1
      : chatRowIndex(rows, focusMessageId);
  const canLoadOlder = online && hasOlder && !olderLoading;
  useFoldScrollAnchor(motion.listRef);
  const focusId = historyState === "ready" && focusIndex >= 0 ? (rows[focusIndex]?.id ?? null) : null;
  const [highlighted, setHighlighted] = useState<{ rowId: string; run: number } | null>(null);
  const highlightedRowId = highlighted?.rowId ?? null;
  const highlightRow = useCallback(
    (rowId: string) => setHighlighted((previous) => ({ rowId, run: (previous?.run ?? 0) + 1 })),
    [],
  );
  const jumpEnd = useRef<() => void>(() => undefined);
  const onJumpEnd = useCallback(() => jumpEnd.current(), []);
  const replyJump = useReplyJump({
    conversationKey,
    rows,
    rowIdOf: (messageId) => {
      const rowId = messageAliases.get(messageId) ?? messageId;
      return placedPages.replyByPage.get(rowId) ?? rowId;
    },
    online,
    loadMessage: onLoadMessage,
    onLoadedHidden: onLoadedMessageHidden,
    hasOlder,
    expectsOlder,
    olderLoading,
    olderError,
    loadOlder: onLoadOlder,
    jumpToRow: motion.jumpToRow,
    onLanded: highlightRow,
    onJumpEnd,
  });
  const soughtRowId = replyJump.foundRowId;
  const { placement, arrival } = useListPlacement({
    conversationKey,
    rows,
    requested: motion.latestGeneration,
    focusId: focusId ?? soughtRowId,
    focusUnread,
    focusGlides: focusId === null && soughtRowId !== null,
    focusIndex: focusId === null && soughtRowId ? chatRowIndex(rows, soughtRowId) : focusIndex,
    readerMoved: motion.readerMoved,
    showsArrivals: motion.historyVisible && (watchesArrivals || catchingUp),
    detached,
  });
  const { startPlacement, settleFocus, endOpeningFollow, arriveAtRow } = motion;
  const [placedKey, setPlacedKey] = useState<string | null>(null);
  const listPlaced = placedKey === placement.key;
  const focusHandlers = useLatest({ settleFocus, onFocusPlaced });
  const [highlightShown] = useState(() => new Set<number>());
  const highlightColor = String(useCSSVariable("--openbot-accent"));
  const opensAtFocus = placement.index !== null;
  useLayoutEffect(() => startPlacement(placement.index === null), [placement, startPlacement]);
  const handledFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId || !listPlaced || handledFocus.current === focusId) return;
    handledFocus.current = focusId;
    if (opensAtFocus) focusHandlers.current.settleFocus(focusUnread);
    if (!focusUnread) highlightRow(focusId);
    focusHandlers.current.onFocusPlaced?.();
  }, [focusId, focusUnread, listPlaced, opensAtFocus, focusHandlers, highlightRow]);
  const soughtRowPlaced = opensAtFocus && soughtRowId !== null && placement.focusId === soughtRowId;
  const { endSeek, glideTo } = replyJump;
  useEffect(() => {
    if (!soughtRowId || (soughtRowPlaced && !listPlaced)) return;
    endSeek();
    if (!soughtRowPlaced) {
      void glideTo(soughtRowId, "load");
      return;
    }
    void arriveAtRow(soughtRowId).then((arrived) => {
      if (arrived) highlightRow(soughtRowId);
      onJumpEnd();
    });
  }, [soughtRowId, soughtRowPlaced, listPlaced, endSeek, glideTo, arriveAtRow, highlightRow, onJumpEnd]);
  const { onReaderMoveOn } = motion;
  useLayoutEffect(() => {
    onReaderMoveOn.current = endSeek;
    return () => {
      if (onReaderMoveOn.current === endSeek) onReaderMoveOn.current = null;
    };
  }, [onReaderMoveOn, endSeek]);
  const unreadRowMissing =
    focusUnread && !focusPending && Boolean(focusMessageId) && historyState === "ready" && focusIndex < 0;
  const shownWithoutUnread = focusUnread && !focusId && motion.historyVisible && (!online || motion.readerMoved);
  useEffect(() => {
    if (unreadRowMissing || shownWithoutUnread) focusHandlers.current.onFocusPlaced?.();
  }, [unreadRowMissing, shownWithoutUnread, focusHandlers]);
  const header = topInset + 84;
  const screenHeight = useStableViewportHeight();
  const systemFontScale = useSystemFontScale();
  const tailRow = rows[tailIndex];
  const tailAttachments = tailRow?.kind === "message" ? (tailRow.attachments ?? []) : [];
  const tailHasStack =
    tailAttachments.some(isStackImage) || attachmentGroups(tailAttachments, false).documents.length > 0;
  const anchorMaxSize = tailHasStack ? undefined : Math.round(screenHeight * ANCHOR_SHOWN_SHARE);
  const { onAnchorReady, onEndSpaceChange } = motion;
  const anchored = tailIndex >= 0;
  const anchoredEndSpace = useMemo<AnchoredEndSpaceConfig | undefined>(
    () =>
      anchored
        ? {
            anchorIndex: tailIndex,
            anchorOffset: header,
            anchorMaxSize,
            onReady: (info) => onAnchorReady(info, anchorMaxSize),
            onSizeChanged: onEndSpaceChange,
          }
        : undefined,
    [anchored, tailIndex, header, anchorMaxSize, onAnchorReady, onEndSpaceChange],
  );
  useEffect(() => {
    if (!anchored) onEndSpaceChange(0);
  }, [anchored, onEndSpaceChange]);
  const sharedValues = useMemo(
    () => ({ scrollOffset: motion.scrollOffset, isAtEnd: motion.atEnd }),
    [motion.scrollOffset, motion.atEnd],
  );
  const insets = useSafeAreaInsets();
  const estimatedListSize = useMemo(() => ({ width: columnWidth, height: screenHeight }), [columnWidth, screenHeight]);
  const onListReady = motion.onListReady;
  const hasRows = rows.length > 0;
  const placedFrame = useRef<number | null>(null);
  const onReady = useCallback(() => {
    onListReady(hasRows);
    if (placedFrame.current !== null) cancelAnimationFrame(placedFrame.current);
    placedFrame.current = requestAnimationFrame(() => {
      placedFrame.current = null;
      setPlacedKey(placement.key);
    });
  }, [onListReady, hasRows, placement.key]);
  useEffect(
    () => () => {
      if (placedFrame.current !== null) cancelAnimationFrame(placedFrame.current);
    },
    [],
  );
  const selectionArea = useRef<ViewInstance | null>(null);
  const actionHandlers = useLatest({
    onReply,
    openReplySource: replyJump.open,
    onBranch,
    onReact,
    onDeleteMessage,
    onMarkUnread,
    markUnreadMessageIds,
    onTogglePin,
    onSendToChannel,
    onSelectText,
    onSelectionChange,
    onSelectQuestion,
  });
  const actions = useMemo<MessageRowShared["actions"]>(
    () => ({
      reply: (message) => actionHandlers.current.onReply?.(message),
      openReplySource: (message) => actionHandlers.current.openReplySource(message),
      branch: (message) => actionHandlers.current.onBranch?.(message),
      selectQuestion: (messageId) => actionHandlers.current.onSelectQuestion?.(messageId),
      react: async (message, emoji) => actionHandlers.current.onReact?.(message, emoji),
      delete: async (message) => actionHandlers.current.onDeleteMessage?.(message),
      markUnread: (message) => actionHandlers.current.onMarkUnread?.(message),
      togglePin: async (message, pinned) => actionHandlers.current.onTogglePin?.(message, pinned),
      marksUnread: (message) => actionHandlers.current.markUnreadMessageIds?.has(message.id) ?? true,
      sendToChannel: (message, channelId) => actionHandlers.current.onSendToChannel?.(message, channelId),
      selectText: (message, shown) => actionHandlers.current.onSelectText?.(message, shown),
      selectionChange: (selected) => actionHandlers.current.onSelectionChange?.(selected),
      selectionArea: (view) => {
        selectionArea.current = view;
      },
    }),
    [actionHandlers],
  );
  const touchStart = useRef<{ x: number; y: number; time: number } | null>(null);
  const dismissSelection = useLatest(onDismissSelection);
  const onTouchStart = ({ nativeEvent }: GestureResponderEvent) => {
    touchStart.current = { x: nativeEvent.pageX, y: nativeEvent.pageY, time: nativeEvent.timestamp };
  };
  const { stopJump } = motion;
  const onTouchStartCapture = useCallback(() => {
    stopJump();
    setTouchedPress?.(null);
  }, [stopJump, setTouchedPress]);
  const onTouchEnd = ({ nativeEvent }: GestureResponderEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    const area = selectionArea.current;
    if (!start || !area || !dismissSelection.current) return;
    const moved = Math.hypot(nativeEvent.pageX - start.x, nativeEvent.pageY - start.y);
    if (moved > TAP_SLOP || nativeEvent.timestamp - start.time > TAP_DURATION_MS) return;
    const { pageX, pageY } = nativeEvent;
    area.measureInWindow((x, y, width, height) => {
      const inside =
        pageX >= x - HANDLE_MARGIN &&
        pageX <= x + width + HANDLE_MARGIN &&
        pageY >= y - HANDLE_MARGIN &&
        pageY <= y + height + HANDLE_MARGIN;
      if (!inside) dismissSelection.current?.();
    });
  };
  const animationActive = animateMessages && motion.responseVisible;
  const playbackShown = isFocused && appActive && motion.responseVisible;
  const canReply = Boolean(onReply);
  const loadsReplySource = Boolean(onLoadMessage) || hasOlder;
  const canReact = Boolean(onReact);
  const canDelete = Boolean(onDeleteMessage);
  const canMarkUnread = Boolean(onMarkUnread);
  const canPin = Boolean(onTogglePin);
  const shownPinnedIds = onTogglePin ? pinnedMessageIds : NO_IDS;
  const shownSendChannels = onSendToChannel ? sendChannels : NO_CHANNELS;
  const canSelectText = Boolean(onSelectText);
  const canSelectQuestion = Boolean(onSelectQuestion);
  const shownBranchPoints = onBranch ? branchPoints : NO_IDS;
  const listWidth = columnWidth - insets.left - insets.right - LIST_PADDING * 2;
  const messageFiles = useMessageFileOpener(target.serverId);
  const latestMessages = useLatest(messages);
  const turnAttachments = useCallback(
    (turnId: string, speakerId: string | undefined) =>
      latestMessages.current.flatMap((row) =>
        row.kind === "message" && row.author === "agent" && row.turnId === turnId && row.speaker?.id === speakerId
          ? (row.attachments ?? [])
          : [],
      ),
    [latestMessages],
  );
  const chatAttachments = useCallback(
    () =>
      latestMessages.current.flatMap((row) =>
        row.kind === "message" && !isOutboxRowId(row.id) ? (row.attachments ?? []) : [],
      ),
    [latestMessages],
  );
  const remoteContent = useRemoteChatContent(target.serverId);
  const playbackActive = animationActive && textReveal && !screenReaderEnabled;
  const playbackResumes = playbackShown && textReveal && !screenReaderEnabled;
  const playbackPaused = !playbackShown && textReveal && !screenReaderEnabled;
  const shared = useMemo<MessageRowShared>(
    () => ({
      agents: rowAgents,
      agentsById: rowAgentsById,
      serverId: target.serverId,
      remoteContent,
      muted,
      themeMuted,
      foreground,
      userForeground,
      userBubbleStyle: coloredMessages ? userBubbleStyle : undefined,
      plainBubbleFill,
      replyBubbleFill,
      solidBubbleSurface,
      attachmentTint: coloredMessages ? { color: userBubbleColor, foreground: userForeground } : undefined,
      bubbleTone: coloredMessages ? bubbleTone(userForeground) : undefined,
      firstMessageStyle: motion.firstMessageStyle,
      screenReaderEnabled,
      replySession,
      markRevealed,
      replyHaptics,
      canReply,
      loadsReplySource,
      canReact,
      canDelete,
      deletesAny: deletesAnyMessage,
      canMarkUnread,
      canPin,
      sendChannels: shownSendChannels,
      canSelectText,
      canSelectQuestion,
      selectableQuestionIds,
      listWidth,
      fileAgentId: target.kind === "agent" ? target.id : undefined,
      turnAttachments,
      chatAttachments,
      placedPages,
      placedPageMessages,
      openSubagents: onOpenSubagents,
      openMemoryChanges: onOpenMemoryChanges,
      loadPrompt: onLoadPrompt,
      keepWorking: onKeepWorking,
      openFile: messageFiles.open,
      actions,
    }),
    [
      rowAgents,
      rowAgentsById,
      target.kind,
      target.serverId,
      remoteContent,
      muted,
      themeMuted,
      foreground,
      userForeground,
      userBubbleStyle,
      userBubbleColor,
      coloredMessages,
      plainBubbleFill,
      replyBubbleFill,
      solidBubbleSurface,
      motion.firstMessageStyle,
      screenReaderEnabled,
      replySession,
      markRevealed,
      replyHaptics,
      canReply,
      loadsReplySource,
      canReact,
      canDelete,
      deletesAnyMessage,
      canMarkUnread,
      canPin,
      shownSendChannels,
      canSelectText,
      canSelectQuestion,
      selectableQuestionIds,
      listWidth,
      target.id,
      turnAttachments,
      chatAttachments,
      placedPages,
      placedPageMessages,
      onOpenSubagents,
      onOpenMemoryChanges,
      onLoadPrompt,
      onKeepWorking,
      messageFiles.open,
      actions,
    ],
  );
  const pendingReveal =
    playbackActive &&
    rows.some((message) =>
      awaitingFirstWord(message, arrivals.has(message.id), revealedIds.has(message.id), replySession.progress),
    );
  const { responseStyle, responseVisible } = motion;
  const promptController = questionForm?.messageId ? questionForm : undefined;
  const responseIds = useKeptValue(
    useMemo(() => new Set(rows.slice(tailIndex + 1).map((row) => row.id)), [rows, tailIndex]),
    sameIdSet,
  );
  const firstUserId = tailIndex === 0 && !hasOlder ? (rows[0]?.id ?? null) : null;
  const openBranchSource = useLatest(onOpenBranchSource);
  const canOpenBranchSource = Boolean(onOpenBranchSource);
  const dividerRowId = useMemo(() => {
    const afterId = branchDivider?.afterId;
    if (!afterId) return null;
    return rows[chatRowHolding(rows, afterId)]?.id ?? null;
  }, [branchDivider?.afterId, rows]);
  const unreadLineColor = coloredMessages ? userBubbleColor : undefined;
  const [unreadLineAnimated] = useState(() => new Set<string>());
  const unreadLineRowId = useMemo(() => {
    if (!unreadLineMessageIds) return null;
    return rows[firstChatRowOf(rows, unreadLineMessageIds)]?.id ?? null;
  }, [unreadLineMessageIds, rows]);
  const rowBranchDivider = useMemo<RowContextValue["branchDivider"]>(
    () =>
      dividerRowId && branchDivider
        ? {
            rowId: dividerRowId,
            label: branchDivider.label,
            onOpen: canOpenBranchSource ? () => openBranchSource.current?.() : undefined,
          }
        : null,
    [dividerRowId, branchDivider, canOpenBranchSource, openBranchSource],
  );
  const [routineGroupsState] = useState<RoutineGroupsState>(() => ({
    collapse: useRoutineCollapsePreference.getState().enabled,
    toggled: new Map(),
  }));
  const managesRoutines = useMobileWorkspaceSelector((current) => current.canManageEvents(target.serverId));
  const access = useAgentAccessLevels(target.serverId);
  const level = target.kind === "agent" ? access.level(target.id) : null;
  const cardsAvailable = useMobileWorkspaceSelector(
    (workspace) =>
      workspace.canUseRoutineCards(target.serverId) &&
      workspace.servers.some((server) => server.id === target.serverId && server.state === "online"),
  );
  const canControlRuns = cardsAvailable && (!access.limited || level === "chat" || level === "manage");
  const routineChat = useMemo(
    () =>
      target.kind === "agent"
        ? {
            agentId: target.id,
            serverId: target.serverId,
            canReadRuns: canControlRuns || (cardsAvailable && level === "view"),
            canControlRuns,
            openRoutine: managesRoutines
              ? (routineId: string) =>
                  router.push({
                    pathname: "/agent-info/[agentId]/routine",
                    params: { agentId: target.id, serverId: target.serverId, recordId: routineId },
                  })
              : undefined,
          }
        : null,
    [target.kind, target.id, target.serverId, managesRoutines, cardsAvailable, level, canControlRuns],
  );
  const canManageInstructions = useMobileWorkspaceSelector((current) =>
    current.canManageAgentInstructions(target.serverId),
  );
  const canManageProviders = useMobileWorkspaceSelector((current) => current.canManageProviders(target.serverId));
  const skillSuggestionTurnActive = Boolean(activeTurnId) || sending || awaitingTurn;
  const skillSuggestionReply = useMemo<SkillSuggestionReply>(
    () => ({
      agentId: target.kind === "agent" ? target.id : null,
      focused: isFocused,
      turnActive: skillSuggestionTurnActive,
      sendReply: target.kind === "agent" && canSend ? (onSendCardReply ?? null) : null,
    }),
    [target.kind, target.id, isFocused, skillSuggestionTurnActive, canSend, onSendCardReply],
  );
  const eventActions = useMemo<ChatEventActions>(() => {
    const openProvider = canManageProviders
      ? (provider: AgentProviderId) =>
          router.push({ pathname: "/server-settings/provider", params: { serverId: target.serverId, provider } })
      : null;
    if (target.kind !== "agent")
      return { openSkills: null, openInstructions: null, openProvider, openRoutine: null, resumeRoutine: null };
    const params = { agentId: target.id, serverId: target.serverId };
    const openRoutine = routineChat?.openRoutine ?? null;
    return {
      openSkills: () => router.push({ pathname: "/agent-info/[agentId]/skills", params }),
      openInstructions: canManageInstructions
        ? () => router.push({ pathname: "/agent-info/[agentId]/instructions", params })
        : null,
      openProvider,
      openRoutine,
      resumeRoutine:
        openRoutine &&
        ((routineId) => {
          updateAgentRoutine({ agentId: target.id, routineId, active: true }, target.serverId)
            .then(() => {
              void haptics.notification("success");
              openRoutine(routineId);
            })
            .catch((cause: unknown) =>
              showFailureAlert(
                cause,
                "routine",
                t("mobile.agent.record.changeFailedTitle"),
                errorMessage(cause, t("mobile.agent.record.saveFailed")),
              ),
            );
        }),
    };
  }, [
    target.kind,
    target.id,
    target.serverId,
    canManageInstructions,
    canManageProviders,
    routineChat,
    updateAgentRoutine,
    t,
    errorMessage,
  ]);
  const routineRowType = useCallback(
    (message: VisibleMessage) => rowType(message, routineGroupsState),
    [routineGroupsState],
  );
  const listRows = useListRows(rows, routineRowType);
  const emptyReplyKey = playbackActive
    ? rows
        .slice(Math.max(0, Math.min(tailIndex + 1, rows.length - NEWEST_REPLY_ROWS)))
        .filter(
          (row) =>
            isBareReply(row) &&
            awaitingFirstWord(row, arrivals.has(row.id), revealedIds.has(row.id), replySession.progress) &&
            !dayLabels.has(row.id) &&
            !turnSummaries?.has(row.id) &&
            row.id !== unreadLineRowId &&
            row.id !== rowBranchDivider?.rowId &&
            row.id !== highlightedRowId,
        )
        .map((row) => row.id)
        .join("\n")
    : "";
  const emptyReplySize = useMemo(() => {
    const ids = new Set(emptyReplyKey ? emptyReplyKey.split("\n") : []);
    return (row: VisibleMessage) => (ids.has(row.id) ? CHAT_ROW_GAP : undefined);
  }, [emptyReplyKey]);
  const unreadLine = useMemo(
    () => ({ color: unreadLineColor, animated: unreadLineAnimated }),
    [unreadLineColor, unreadLineAnimated],
  );
  const highlightRun = highlighted?.run ?? 0;
  const highlight = useMemo(
    () => ({ color: highlightColor, run: highlightRun, shown: highlightShown }),
    [highlightColor, highlightRun, highlightShown],
  );
  const canOfferKeepWorking = Boolean(onKeepWorking && canSend && !activeTurnId && !sending && !awaitingTurn);
  const keepWorkingRowId = useMemo(() => {
    if (!canOfferKeepWorking) return null;
    const placedFiles = answersAbovePlacedFiles(messages);
    const lastMessage = messages.findLast(
      (message) =>
        !placedFiles.has(message.id) &&
        message.kind !== "skill" &&
        message.kind !== "skill-suggestion" &&
        message.kind !== "site" &&
        message.kind !== "notice" &&
        message.kind !== "compaction",
    );
    return lastMessage && offersKeepWorking(lastMessage) ? lastMessage.id : null;
  }, [canOfferKeepWorking, messages]);
  const replyJumpOf = replyJump.stateOf;
  const rowContext = useMemo<RowContextValue>(
    () => ({
      shared,
      rows,
      canSend,
      keepWorkingRowId,
      pinnedIds: shownPinnedIds,
      stillWorkingIds: stillWorkingMessageIds,
      branchPoints: shownBranchPoints,
      animationActive,
      playbackActive,
      playbackResumes,
      playbackPaused,
      arrivals,
      revealedIds,
      responseIds,
      responseVisible,
      responseStyle,
      firstUserId,
      messagesById,
      replyJumpOf,
      promptController,
      upload,
      outboxStatuses,
      selectingMessageId,
      turnSummaries,
      onOpenTurn,
      dayLabels,
      branchDivider: rowBranchDivider,
      unreadLineRowId,
      unreadLine,
      highlightedRowId,
      highlight,
    }),
    [
      shared,
      rows,
      canSend,
      keepWorkingRowId,
      shownPinnedIds,
      stillWorkingMessageIds,
      shownBranchPoints,
      animationActive,
      playbackActive,
      playbackResumes,
      playbackPaused,
      arrivals,
      revealedIds,
      responseIds,
      responseVisible,
      responseStyle,
      firstUserId,
      messagesById,
      replyJumpOf,
      promptController,
      upload,
      outboxStatuses,
      selectingMessageId,
      turnSummaries,
      onOpenTurn,
      dayLabels,
      rowBranchDivider,
      unreadLineRowId,
      unreadLine,
      highlightedRowId,
      highlight,
    ],
  );
  const [rowStore] = useState(() => createRowStore(rowContext));
  rowStore.stage(rowContext);
  useLayoutEffect(() => {
    messageIndexRef.current = messageIndex;
    rowStore.publish(rowContext, messageIndex.changedIds);
  }, [rowStore, rowContext, messageIndex]);
  const showThinking = useThinkingDisplayPreference((state) => state.enabled);
  const silenceProvider = target.kind === "agent" ? agentsById.get(target.id)?.provider : undefined;
  const silenceTurnId = activity?.turnId ?? activeTurnId;
  const mainChatSilentTurn = useSilentTurn(target.serverId, silenceTurnId);
  const hostSilentTurn = outsideMainChat ? undefined : mainChatSilentTurn;
  const silentTurn = online && silenceProvider !== undefined ? hostSilentTurn : null;
  const watchesProvider =
    hostSilentTurn === undefined &&
    silenceProvider !== undefined &&
    silenceTurnId !== null &&
    online &&
    appActive &&
    historyState === "ready" &&
    activity?.phase !== "waiting" &&
    !activity?.running &&
    approvals.length === 0 &&
    browserRequests.length === 0 &&
    !messages.some((message) => message.kind === "compaction" && message.status === "running");
  const providerSilentMinutes = useProviderSilentMinutes(
    watchesProvider && silenceTurnId !== null
      ? turnUpdateKey(messages, silenceTurnId, [activity?.phase, activity?.detail])
      : null,
  );
  const silentProviderName =
    (providerSilentMinutes !== null || silentTurn) && silenceProvider ? agentProviderName(silenceProvider) : null;
  const activityEntry = (activity?: MobileAgentActivity): ActivityEntry | null => {
    const latestThinking = messages.findLast(
      (message) => message.kind === "thinking" && message.turnId === (activity?.turnId ?? activeTurnId),
    );
    const replying = messages.some(
      (message) =>
        isReplyInProgress(message) &&
        message.kind === "message" &&
        message.body.trim() &&
        (!activity?.agentId || !message.speaker || message.speaker.id === activity.agentId),
    );
    const latestStep =
      showThinking && !replying && latestThinking?.kind === "thinking" ? latestThinking.steps.at(-1) : undefined;
    const thinkingDetail = latestStep && !latestStep.progress ? activityLine(latestStep.text) : null;
    const silentLabel =
      silentProviderName && (activity?.agentId ?? target.id) === target.id
        ? t("mobile.chat.activity.waitingForProvider", { provider: silentProviderName })
        : null;
    const activityLabel =
      sending && !activity
        ? t("common.sending")
        : activity?.phase === "waiting"
          ? activity.reason === "question" ||
            messages.some(
              (message) =>
                message.kind === "question" &&
                !message.prompt.resolution &&
                message.turnId === (activity.turnId ?? activeTurnId),
            )
            ? t("mobile.chat.activity.waitingForAnswer")
            : activity.reason === "approval" ||
                approvals.some((approval) => approval.agentId === (activity.agentId ?? target.id))
              ? t("mobile.chat.activity.waitingForApproval")
              : activity.reason === "takeover" ||
                  browserRequests.some((request) => request.agentId === (activity.agentId ?? target.id))
                ? t("mobile.chat.activity.waitingForBrowser")
                : t("mobile.chat.activity.waitingOnDesktop")
          : silentLabel
            ? silentLabel
            : startingProvider
              ? t("mobile.chat.activity.starting", { provider: startingProvider })
              : thinkingDetail
                ? thinkingDetail
                : activity?.phase === "responding"
                  ? t("mobile.chat.activity.responding")
                  : activity?.detail
                    ? activityLine(sourceText(activity.detail))
                    : replying
                      ? t("mobile.chat.activity.responding")
                      : t("mobile.chat.activity.thinking");
    const activityAgent = activity?.agentId
      ? rowAgentsById.get(activity.agentId)
      : target.kind === "agent"
        ? target
        : undefined;
    const turnId = activity?.turnId ?? activeTurnId;
    const replyExpected = activity ? activity.phase !== "waiting" : awaitingTurn && !sending;
    const working =
      activity ||
      sending ||
      awaitingTurn ||
      startingProvider ||
      savedChatWorks(messages, activeTurnId) ||
      pendingReveal;
    if (!working && !(waitsForBackgroundWork && online)) return null;
    const label = working ? activityLabel : t("mobile.chat.activity.backgroundWork");
    const mood = working ? agentActivityMood(activity) : "waiting";
    const pressTarget = turnId
      ? onOpenTurn
        ? { key: `turn:${turnId}`, handler: onOpenTurn, onPress: () => onOpenTurn(turnId) }
        : null
      : replyExpected && onOpenNextTurn
        ? {
            key: activity?.agentId === undefined ? "next:none" : `next:id:${activity.agentId}`,
            handler: onOpenNextTurn,
            onPress: () => onOpenNextTurn(activity?.agentId),
          }
        : null;
    return {
      pressKey: pressTarget?.key ?? null,
      handler: pressTarget?.handler ?? null,
      spec: {
        key: activity?.agentId ?? activityAgent?.id ?? target.id,
        label,
        accessibilityLabel: `${activityAgent?.name ?? target.name}: ${label}`,
        agent: activityAgent,
        mood: animateActivity ? mood : "idle",
        online,
        animateAvatar: animateActivity,
        onPress: pressTarget?.onPress,
        shimmer:
          animateActivity &&
          motion.historyVisible &&
          motion.responseVisible &&
          !reducedMotion &&
          mood !== "waiting" &&
          !silentLabel,
      },
    };
  };
  const openTaggedTab = useTaggedTabOpener(target.serverId);
  const openDashboardPage = useDashboardPageOpener(target.serverId);
  const activityEntries = useKeptValue(
    (activities?.length ? activities : [activity]).flatMap((entry) => activityEntry(entry) ?? []),
    sameActivityEntries,
  );
  const { rows: activityRows, concealed: activityConcealed } = useActivityPresence(
    activityEntries,
    motion.sendSettling,
  );
  const activitySpace = useHeldActivitySpace(activityRows.length > 0, tailRow?.id ?? null);

  const historyVisible = motion.historyVisible;
  const startReached = useLatest(() => {
    if (historyVisible && canLoadOlder && !olderError && !motion.isJumping()) onLoadOlder();
  });
  const onStartReached = useCallback(() => startReached.current(), [startReached]);
  const { listRef: startListRef } = motion;
  useLayoutEffect(() => {
    jumpEnd.current = () => {
      if (startListRef.current?.getState().isNearStart) startReached.current();
    };
  }, [startListRef, startReached]);
  useEffect(() => {
    if (historyVisible && online && startListRef.current?.getState().isNearStart) startReached.current();
  }, [historyVisible, online, startListRef, startReached]);
  const loadsNewer = historyVisible && online && detached;
  const endReached = useLatest(() => {
    if (loadsNewer && !motion.isJumping()) onLoadNewer?.();
  });
  const onEndReached = useCallback(() => endReached.current(), [endReached]);
  useEffect(() => {
    if (!loadsNewer || listRows.length === 0) return;
    const frame = requestAnimationFrame(() => {
      const left = startListRef.current?.getState().distanceFromEnd;
      if (left !== undefined && left < screenHeight * NEWER_PAGE_SCREENS) endReached.current();
    });
    return () => cancelAnimationFrame(frame);
  }, [loadsNewer, listRows, screenHeight, startListRef, endReached]);
  useNearbyMarkdown(rows, listRows, historyVisible && isFocused && appActive, startListRef);
  const olderPageFrom = useRef<string | number | null>(null);
  useEffect(() => {
    if (olderLoading) {
      olderPageFrom.current ??= olderCursor;
      return;
    }
    const from = olderPageFrom.current;
    if (from === null || from === olderCursor) return;
    const frame = requestAnimationFrame(() => {
      olderPageFrom.current = null;
      if (startListRef.current?.getState().isNearStart) startReached.current();
    });
    return () => cancelAnimationFrame(frame);
  }, [olderLoading, olderCursor, startListRef, startReached]);
  const sizedFontScale = useRef(systemFontScale);
  useLayoutEffect(() => {
    if (sizedFontScale.current === systemFontScale) return;
    sizedFontScale.current = systemFontScale;
    startListRef.current?.clearCaches({ mode: "sizes" });
  }, [systemFontScale, startListRef]);
  const contentContainerStyle = useMemo(
    () => ({
      paddingLeft: insets.left + LIST_PADDING,
      paddingRight: insets.right + LIST_PADDING,
      paddingTop: header,
    }),
    [insets.left, insets.right, header],
  );
  const estimatedItemSize = useMemo(
    () => estimatedRowSize(listRows, columnWidth, screenHeight),
    [listRows, columnWidth, screenHeight],
  );
  const drawDistance = Math.round(
    screenHeight * (listPlaced || placement.glides ? DRAW_SCREENS : OPENING_DRAW_SCREENS),
  );
  const {
    listRef,
    getOpeningEndInset,
    composerHeight,
    keyboardFreeze,
    keyboardLiftBehavior,
    onContentSizeChange,
    onViewportLayout,
    onScrollBeginDrag,
    onScrollEndDrag,
    onMomentumScrollEnd,
    attachScrollView,
    keptRows,
  } = motion;
  const followArrival = motion.followArrival;
  const firstRowId = useLatest(listRows[0]?.id);
  const keepPosition = useMemo(
    () => ({
      data: true,
      size: true,
      shouldRestorePosition: () => {
        const first = firstRowId.current;
        const state = listRef.current?.getState();
        return !state || !first || state.start > 0 || state.indexByKey(first) !== undefined;
      },
    }),
    [firstRowId, listRef],
  );
  const { followsOpening } = motion;
  const followsEnd = motion.followsEnd && !(arrival && followsOpening);
  useLayoutEffect(() => {
    if (!arrival || followsEnd) return;
    if (followsOpening) endOpeningFollow();
    followArrival(arrival.id, arrival.afterOwnMessage);
  }, [arrival, followsEnd, followsOpening, endOpeningFollow, followArrival]);
  const arrivalDistance = placement.glides && !reducedMotion ? Math.round(screenHeight * ARRIVAL_SCREENS) : 0;
  const initialScrollIndex = useMemo(
    () =>
      placement.index === null
        ? undefined
        : { index: placement.index, viewOffset: header + FOCUS_GAP - arrivalDistance },
    [placement.index, header, arrivalDistance],
  );
  const [attachedLists] = useState(() => new WeakMap<typeof placement, LegendListRef>());
  const attachList = useCallback(
    (attached: LegendListRef | null) => {
      if (attached) {
        attachedLists.set(placement, attached);
        listRef.current = attached;
      } else if (listRef.current === attachedLists.get(placement)) listRef.current = null;
    },
    [attachedLists, placement, listRef],
  );
  const list = useMemo(
    () => (
      <KeyboardAwareLegendList
        ref={attachList}
        refScrollView={attachScrollView}
        alwaysRender={keptRows}
        data={listRows}
        dataKey={placement.key}
        keyExtractor={rowKey}
        getItemType={routineRowType}
        getFixedItemSize={emptyReplySize}
        renderItem={renderRow}
        recycleItems={false}
        estimatedItemSize={estimatedItemSize}
        estimatedListSize={estimatedListSize}
        drawDistance={drawDistance}
        experimental_adaptiveRender={ADAPTIVE_RENDER}
        experimental_hideItemsUntilMeasured
        initialScrollAtEnd={!listPlaced && !initialScrollIndex}
        {...(listPlaced || !initialScrollIndex ? {} : { initialScrollIndex })}
        getOpeningEndInset={getOpeningEndInset}
        anchoredEndSpace={anchoredEndSpace}
        maintainVisibleContentPosition={keepPosition}
        maintainScrollAtEnd={followsEnd ? FOLLOW_END : false}
        sharedValues={sharedValues}
        contentInsetEndAdjustment={composerHeight}
        keyboardOffset={keyboardOffset}
        freeze={keyboardFreeze}
        keyboardLiftBehavior={keyboardLiftBehavior}
        applyWorkaroundForContentInsetHitTestBug
        automaticallyAdjustKeyboardInsets={false}
        onReady={onReady}
        onStartReached={onStartReached}
        onStartReachedThreshold={0.5}
        onEndReached={onEndReached}
        onEndReachedThreshold={NEWER_PAGE_SCREENS}
        style={LIST_STYLE}
        contentContainerStyle={contentContainerStyle}
        contentInsetAdjustmentBehavior="never"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        alwaysBounceVertical
        onContentSizeChange={onContentSizeChange}
        onLayout={onViewportLayout}
        onScrollBeginDrag={onScrollBeginDrag}
        onScrollEndDrag={onScrollEndDrag}
        onMomentumScrollEnd={onMomentumScrollEnd}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={LIST_HEADER}
        ListFooterComponent={LIST_FOOTER}
      />
    ),
    [
      attachList,
      attachScrollView,
      keptRows,
      listRows,
      keepPosition,
      placement.key,
      routineRowType,
      emptyReplySize,
      estimatedListSize,
      estimatedItemSize,
      drawDistance,
      listPlaced,
      initialScrollIndex,
      getOpeningEndInset,
      anchoredEndSpace,
      followsEnd,
      sharedValues,
      composerHeight,
      keyboardOffset,
      keyboardFreeze,
      keyboardLiftBehavior,
      onReady,
      onStartReached,
      onEndReached,
      contentContainerStyle,
      onContentSizeChange,
      onViewportLayout,
      onScrollBeginDrag,
      onScrollEndDrag,
      onMomentumScrollEnd,
    ],
  );
  const [olderSpaceIn, setOlderSpaceIn] = useState<string | null>(null);
  if (expectsOlder && olderSpaceIn !== conversationKey) setOlderSpaceIn(conversationKey);
  const keepsOlderSpace = hasRows && (expectsOlder || olderSpaceIn === conversationKey);
  const listHeader = useMemo(
    () => (
      <>
        {keepsOlderSpace ? (
          <View className="h-13 items-center justify-center">
            {olderLoading ? (
              <View
                accessible
                accessibilityLabel={t("mobile.chat.history.loadingOlder")}
                accessibilityState={{ busy: true }}
              >
                <Spinner size="sm" color={themeMuted} />
              </View>
            ) : olderError ? (
              <View className="self-stretch px-4">
                <RetryLine
                  message={t("mobile.chat.history.olderLoadFailed")}
                  onRetry={onLoadOlder}
                  retrying={!canLoadOlder}
                />
              </View>
            ) : null}
          </View>
        ) : null}
        {historyState === "connecting" || historyState === "loading" ? (
          <View
            className="h-13 items-center justify-center"
            accessible
            accessibilityLabel={
              historyState === "connecting" ? t("mobile.chat.history.connecting") : t("mobile.chat.history.loading")
            }
            accessibilityState={{ busy: true }}
          >
            <Spinner size="sm" color={themeMuted} />
          </View>
        ) : historyState === "error" ? (
          <LoadFailedView title={t("mobile.chat.history.loadFailed")} onRetry={onRetryHistory} />
        ) : null}
      </>
    ),
    [keepsOlderSpace, olderLoading, olderError, themeMuted, onLoadOlder, canLoadOlder, historyState, onRetryHistory, t],
  );
  const listFooter = useMemo(
    () => (
      <>
        <Animated.View
          style={[responseStyle, activitySpace.minHeight ? { minHeight: activitySpace.minHeight } : null]}
          onLayout={activitySpace.onLayout}
        >
          <View style={activityConcealed ? CONCEALED : undefined}>
            {activityRows.map(({ spec }) => (
              <ChatActivityRow
                key={spec.key}
                spec={spec}
                foreground={foreground ?? themeForeground}
                muted={muted ?? themeMuted}
                setTouchedPress={setTouchedPress}
              />
            ))}
          </View>
        </Animated.View>
        {silentTurn && silenceProvider ? (
          <SilentTurnNotice
            key={silentTurn.turnId}
            provider={agentProviderName(silenceProvider)}
            turn={silentTurn}
            serverId={target.serverId}
            canSend={canSend}
          />
        ) : null}
        {silentProviderName && providerSilentMinutes !== null ? (
          <ProviderSilenceNotice provider={silentProviderName} minutes={providerSilentMinutes} />
        ) : null}
        {activityAccessory}
        {onRespondApproval && approvals.length ? (
          <View className="gap-3 pb-3">
            {approvals.map((approval) => (
              <ChatApprovalCard
                key={String(approval.requestId)}
                approval={approval}
                agentName={rowAgentsById.get(approval.agentId)?.name ?? target.name}
                showAgentName={target.kind === "channel"}
                serverName={serverName}
                canAnswer={canSend}
                respond={(decision, scope) => onRespondApproval(approval, decision, scope)}
                allowsForRequest={allowsApprovalForRequest}
                readsWhole={readsWholeApprovals && onLoadWholeApproval !== undefined}
                loadWhole={() => onLoadWholeApproval?.(approval) ?? Promise.resolve()}
              />
            ))}
          </View>
        ) : null}
        {showStarter ? (
          <View className="gap-1 px-1 py-4">
            <Typography.Heading type="h4">{t("mobile.chat.starter.title")}</Typography.Heading>
            <Typography.Paragraph className="text-text-secondary">{t("mobile.chat.starter.body")}</Typography.Paragraph>
          </View>
        ) : null}
      </>
    ),
    [
      responseStyle,
      activitySpace.minHeight,
      activitySpace.onLayout,
      activityConcealed,
      activityRows,
      foreground,
      themeForeground,
      muted,
      themeMuted,
      setTouchedPress,
      silentTurn,
      silenceProvider,
      target.serverId,
      silentProviderName,
      providerSilentMinutes,
      activityAccessory,
      onRespondApproval,
      approvals,
      rowAgentsById,
      target.name,
      target.kind,
      serverName,
      canSend,
      allowsApprovalForRequest,
      readsWholeApprovals,
      onLoadWholeApproval,
      showStarter,
      t,
    ],
  );

  const pullStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -(pullShift?.get() ?? 0) }] }));
  const body = (
    <Animated.View
      onTouchStartCapture={onTouchStartCapture}
      onTouchStart={selectingMessageId ? onTouchStart : undefined}
      onTouchEnd={selectingMessageId ? onTouchEnd : undefined}
      style={[{ flex: 1 }, pullStyle]}
      accessibilityElementsHidden={accessibilityHidden || (historyState === "ready" && !motion.historyVisible)}
      importantForAccessibility={
        !accessibilityHidden && (historyState !== "ready" || motion.historyVisible) ? "auto" : "no-hide-descendants"
      }
    >
      <ChatListStage placementKey={placement.key} filled={hasRows} placed={listPlaced}>
        <ChatSolidSurfaceProvider surface={solidBubbleSurface}>
          <ChatImageViewerProvider serverId={target.serverId} images={images}>
            <ChatTagActionsContext value={openTaggedTab}>
              <DashboardPageLinkContext value={openDashboardPage}>
                <HistoryShownContext value={historyState !== "ready" || motion.historyVisible}>
                  <RoutineGroupsContext value={routineGroupsState}>
                    <KeptOpenContext value={replySession.keptOpen}>
                      <FoldToggleContext value={motion.holdPosition}>
                        <ArrivalEntrancesContext value={entrances}>
                          <RowStoreContext value={rowStore}>
                            <ChatSwipeGestureContext value={swipeGesture ?? null}>
                              <ChatTimeRevealContext value={timeReveal}>
                                <ChatTimesMountedContext value={timesMounted}>
                                  <TimeRevealStylesContext value={timeRevealStyles}>
                                    <ListHeaderContext value={listHeader}>
                                      <ListFooterContext value={listFooter}>
                                        <RoutineOpenContext value={routineChat}>
                                          <ChatEventActionsContext value={eventActions}>
                                            <SkillSuggestionReplyContext value={skillSuggestionReply}>
                                              <PreviewListContext value={listRef}>{list}</PreviewListContext>
                                            </SkillSuggestionReplyContext>
                                          </ChatEventActionsContext>
                                        </RoutineOpenContext>
                                      </ListFooterContext>
                                    </ListHeaderContext>
                                  </TimeRevealStylesContext>
                                </ChatTimesMountedContext>
                              </ChatTimeRevealContext>
                            </ChatSwipeGestureContext>
                          </RowStoreContext>
                        </ArrivalEntrancesContext>
                      </FoldToggleContext>
                    </KeptOpenContext>
                  </RoutineGroupsContext>
                </HistoryShownContext>
              </DashboardPageLinkContext>
            </ChatTagActionsContext>
          </ChatImageViewerProvider>
        </ChatSolidSurfaceProvider>
      </ChatListStage>
      {messageFiles.viewer}
    </Animated.View>
  );
  const pulled = pullGesture ? <GestureDetector gesture={pullGesture}>{body}</GestureDetector> : body;
  return swipeGesture ? (
    <GestureDetector gesture={swipeGesture}>
      <View style={{ flex: 1 }}>{pulled}</View>
    </GestureDetector>
  ) : (
    pulled
  );
}, sameListProps);
