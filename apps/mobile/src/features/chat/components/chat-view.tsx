import { avatarHeadColor } from "@openbot/brand/bloub-avatar";
import { providerDisplayName } from "@openbot/contracts/agent-providers";
import { type ConversationMessage, latestTurnAnswer } from "@openbot/contracts/ipc";
import { markdownPlainText } from "@openbot/contracts/markdown-preview-text";
import { serializeSelectionInstruction } from "@openbot/contracts/selection-instruction";
import { useQueryClient } from "@tanstack/react-query";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import { router, useIsFocused } from "expo-router";
import { Spinner, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { type ReactNode, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Pressable, useColorScheme, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardGestureArea } from "react-native-keyboard-controller";
import Animated, { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { MobileConversationAnalytics } from "@/features/analytics/conversation";
import { showFailureAlertWithContext } from "@/features/analytics/failure-reports";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import { useBrowserFeature } from "@/features/browser/components/use-browser-feature";
import { channelRecipient } from "@/features/channels/model/channel-draft";
import type { ApprovalDecision, ApprovalScope } from "@/features/chat/components/chat-approval-card";
import type { MentionReference } from "@/features/chat/components/chat-composer";
import { ChatEndPullRing, useChatEndPull } from "@/features/chat/components/chat-end-pull";
import { ChatGlassIconButton } from "@/features/chat/components/chat-glass-icon-button";
import { ChatHeader } from "@/features/chat/components/chat-header";
import { ChatMessageList } from "@/features/chat/components/chat-message-list";
import { ChatSyncStatus } from "@/features/chat/components/chat-sync-status";
import type { ChatThreadActions, ChatThreadMenu } from "@/features/chat/components/chat-thread-menu";
import type { ComposerContextMeter } from "@/features/chat/components/composer-context-ring";
import { DraftedChatComposer } from "@/features/chat/components/drafted-chat-composer";
import { useChatAttachments } from "@/features/chat/components/use-chat-attachments";
import { useChatMotion } from "@/features/chat/components/use-chat-motion";
import type { QuestionPromptController } from "@/features/chat/components/use-question-prompt";
import { VoiceAgentAvatar } from "@/features/chat/components/voice-call-bar";
import { useOutbox } from "@/features/chat/context/outbox-context";
import { usePublishedQueuedChat } from "@/features/chat/context/queued-messages-context";
import {
  type ChatBubbleMessage,
  type ChatMessage,
  type PendingChatMessage,
  presentChatMessages,
  progressUpdateIds,
} from "@/features/chat/model/chat-messages";
import type { MentionSkill } from "@/features/chat/model/mention-skills";
import { answerlessTurnSummaries, summarizeTurns, type TurnStepsSummary } from "@/features/chat/model/turn-thinking";
import { useProgressUpdates } from "@/features/chat/model/use-progress-updates";
import { useChatRowShown, useThinkingDisplayPreference } from "@/features/settings/model/chat-details";
import { useLiveVoiceMode } from "@/features/voice/model/live-voice-mode";
import { replyVoiceReady } from "@/features/voice/model/reply-voice";
import { showReplyVoiceMissing } from "@/features/voice/model/reply-voice-missing";
import { speechNative } from "@/features/voice/model/speech-native";
import {
  beginVoiceCall,
  clearLiveVoiceMissing,
  showVoiceCallChat,
  useVoiceCallFor,
  useVoiceCallModeFor,
} from "@/features/voice/model/voice-call";
import { ConnectionStatus } from "@/features/workspace/components/connection-status";
import { useTurnStepLinesOf, useWaitsForBackgroundWork } from "@/features/workspace/components/use-agent-activity";
import {
  useBrowserRequests,
  useOwnedBrowserPermissionRequests,
} from "@/features/workspace/components/use-live-workspace";
import type { MobileAgent } from "@/features/workspace/context/mobile-workspace-context";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import type { MobileAgentActivity } from "@/features/workspace/model/agent-activity";
import type { PendingApproval } from "@/features/workspace/model/pending-approvals";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { showsOnline } from "@/features/workspace/model/server-status";
import type { AroundLoad } from "@/features/workspace/model/workspace-types";
import { composerBottomGap, composerKeyboardOffset } from "@/shared/lib/composer-metrics";
import { haptics } from "@/shared/lib/haptics";
import { isIOS } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { END_X, MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { useAppActive } from "@/shared/lib/use-app-active";
import { useAppForeground } from "@/shared/lib/use-app-foreground";
import { useReducedTransparency } from "@/shared/lib/use-reduced-transparency";
import { ArrowDown, ChevronRight } from "@/shared/ui/icons";
import { mentionDraft } from "../model/chat-mentions";
import type { ChatTarget } from "../model/chat-target";
import { getComposerDraft, useComposerDraftSetter } from "../model/composer-drafts";
import {
  deleteComposerFiles,
  takeComposerAction,
  takeComposerFocus,
  takeComposerRequest,
  useComposerRequest,
} from "../model/composer-requests";
import {
  type OutboxMessage,
  outboxChatKey,
  outboxChatMessage,
  outboxHostCopyOverdue,
  outboxHostCopyWaitLeft,
  outboxRowId,
  outboxTargetKey,
} from "../model/outbox";
import type { OutboxDraft, OutboxStore } from "../model/outbox-store";
import { queueReceiptMessages, queueRowsWithHeldEdit } from "../model/queue-edit-draft";
import {
  chatStartsAfterMessage,
  keptOutOfChat,
  queueStep,
  removedFromQueue,
  sentDelivery,
  sentMessagePlace,
  sentMessageRow,
} from "../model/sent-messages";
import { retainConfirmedAttachments } from "../model/upload-chat-attachments";
import { voiceAccent, voicePalette } from "../model/voice-palette";
import { rememberImageDimensions } from "./attachment-preview";
import {
  asksForSecret,
  BrowserLocationCard,
  BrowserSecretComposer,
  BrowserTakeoverCard,
  QuestionSecretComposer,
} from "./browser-secret-card";
import { ChatAttachmentPanel } from "./chat-attachment-panel";
import { ChatBackdropLayer, useChatScreenBackground } from "./chat-backdrop-layer";
import { ChatBackdropUndo } from "./chat-backdrop-undo";
import type { OutboxRowStatus } from "./chat-outbox-status";
import { ChatQueueButton } from "./chat-queue-button";
import { ChatSelectionBar } from "./chat-selection-bar";
import { addPastedFiles, ChatDropTarget } from "./composer-paste-target";
import { type ComposerVoice, liveVoice } from "./composer-voice";
import { useChatDictation } from "./use-chat-dictation";
import type { ChatQueueController } from "./use-chat-queue";
import {
  openDictationSettings,
  useComposerDictation,
  useComposerDictationWithSettings,
} from "./use-composer-dictation";
import type { LiveChannel, LiveConversation } from "./use-live-conversation";
import { modelCaptureAvailable } from "./use-model-dictation";
import { useVoiceDictationAvailable } from "./use-voice-dictation";

export interface ChatViewProps {
  target: ChatTarget;
  queue?: ChatQueueController;
  agents: MobileAgent[];
  mentionAgents: MobileAgent[];
  mentionSkills?: readonly MentionSkill[];
  mentionReferences?: readonly MentionReference[];
  projectedMessages: ChatMessage[];
  referenceMessages: ChatMessage[];
  ready: boolean;
  historyLoadFailed: boolean;
  canSend: boolean;
  notice?: string | null;
  statusNotes?: readonly string[];
  statusSummary?: { label: string; open: () => void } | null;
  readOnly?: boolean;
  activity?: MobileAgentActivity;
  activities?: MobileAgentActivity[];
  activeTurnId: string | null;
  conversation?: { messages: readonly ConversationMessage[]; activeTurnId: string | null } | null;
  liveChannel?: LiveChannel | null;
  stopTurn?: (turnId: string) => Promise<void>;
  stopWork?: { stop: () => void; stopping: boolean } | null;
  branchPoints?: ReadonlySet<string>;
  onBranch?: (messageId: string) => Promise<void>;
  deleteMessage?: (messageId: string) => Promise<void>;
  deletesAnyMessage?: boolean;
  markUnread?: (messageId: string) => void;
  markUnreadMessageIds?: ReadonlySet<string>;
  togglePin?: (messageId: string, pinned: boolean) => Promise<void>;
  pinnedMessageIds?: ReadonlySet<string>;
  stillWorkingMessageIds?: ReadonlySet<string>;
  unreadLineMessageIds?: ReadonlySet<string> | null;
  sendToChannel?: {
    channels: readonly { id: string; name: string }[];
    onSend: (channelId: string, text: string) => void;
  };
  questionForm?: QuestionPromptController;
  onSelectQuestion?: (messageId: string) => void;
  selectableQuestionIds?: ReadonlySet<string>;
  needsAction?: boolean;
  channelLeadAgentId?: string | null;
  channelTurnSummaries?: ReadonlyMap<string, TurnStepsSummary>;
  activityAccessory?: ReactNode;
  threadMenu?: ChatThreadMenu;
  threadActions?: ChatThreadActions;
  threadTitle?: string;
  starter?: boolean;
  contextMeter?: ComposerContextMeter;
  promptSuggestion?: string | null;
  onPromptSuggestionUsed?: () => void;
  threadId?: string | null;
  channelThreadIds?: ReadonlySet<string> | null;
  approvals?: readonly PendingApproval[];
  readBoundary: string | null;
  markRead: () => void;
  fetchHistory: () => void;
  hasOlder: boolean;
  olderCursor: string | number | null;
  olderLoading: boolean;
  olderError: boolean;
  loadOlder: () => void;
  loadNewer?: () => void;
  focusMessageId?: string | null;
  focusUnread?: boolean;
  focusPending?: boolean;
  catchingUp?: boolean;
  onFocusPlaced?: () => void;
  detached?: boolean;
  showLatestMessages?: () => Promise<void>;
  loadPrompt?: (byUser: boolean) => Promise<void>;
  loadMessage?: (messageId: string, stillWanted: () => boolean) => Promise<AroundLoad>;
  onLeave: () => void;
  onSwipeForward?: (() => void) | null;
  onPullPastEnd?: (() => void) | null;
}

const CHAT_BACK_EDGE_WIDTH = 24;
const BACKDROP_UNDO_TOP = 64;
const SWIPE_FORWARD_DISTANCE = 72;
const SWIPE_FORWARD_FLICK_DISTANCE = 32;
const SWIPE_FORWARD_FLICK_VELOCITY = 650;
const AWAIT_TURN_MS = 10_000;
const SLOW_START_MS = 2_000;
const noCallAction = () => undefined;
const IDLE_CALL = {
  open: false,
  phase: "starting",
  muted: false,
  caption: "",
  error: null,
  exit: null,
  speakerId: null,
  spoke: false,
  micOpen: false,
  toggleMute: noCallAction,
  interrupt: noCallAction,
  end: noCallAction,
} as const satisfies Partial<LiveConversation>;

const outboxRows = new WeakMap<OutboxMessage, ChatBubbleMessage>();

function outboxRow(outbox: OutboxStore, message: OutboxMessage): ChatBubbleMessage {
  let row = outboxRows.get(message);
  if (!row) {
    for (const file of message.files) if (file.dimensions) rememberImageDimensions(file.id, file.dimensions);
    row = outboxChatMessage(message, (file) => outbox.previewUri(message, file));
    outboxRows.set(message, row);
  }
  return row;
}

export const NO_TURN_IDS: readonly string[] = [];

export function turnIdsOf(messages: readonly ConversationMessage[]): string[] {
  const ids = new Set<string>();
  for (const message of messages) if (message.turnId) ids.add(message.turnId);
  return [...ids];
}

export function keptTurnIds(next: readonly string[], previous: readonly string[]): readonly string[] {
  if (next.length === 0) return NO_TURN_IDS;
  return next.length === previous.length && next.every((id, index) => id === previous[index]) ? previous : next;
}

export function ChatView({
  target,
  queue,
  agents: serverAgents,
  mentionAgents,
  mentionSkills,
  mentionReferences,
  projectedMessages,
  referenceMessages,
  ready,
  historyLoadFailed,
  canSend,
  notice = null,
  statusNotes,
  statusSummary = null,
  readOnly = false,
  activity,
  activities,
  activeTurnId,
  conversation = null,
  liveChannel = null,
  stopTurn,
  stopWork = null,
  branchPoints,
  onBranch,
  deleteMessage,
  deletesAnyMessage = false,
  markUnread,
  markUnreadMessageIds,
  togglePin,
  pinnedMessageIds,
  stillWorkingMessageIds,
  unreadLineMessageIds = null,
  sendToChannel,
  questionForm,
  onSelectQuestion,
  selectableQuestionIds,
  needsAction = false,
  channelLeadAgentId = null,
  channelTurnSummaries,
  activityAccessory,
  threadMenu,
  threadActions,
  threadTitle,
  starter = true,
  contextMeter,
  promptSuggestion = null,
  onPromptSuggestionUsed,
  threadId = null,
  channelThreadIds = null,
  approvals,
  readBoundary,
  markRead,
  fetchHistory,
  hasOlder,
  olderCursor,
  olderLoading,
  olderError,
  loadOlder,
  loadNewer,
  focusMessageId = null,
  focusUnread = false,
  focusPending = false,
  catchingUp = false,
  onFocusPlaced,
  detached = false,
  showLatestMessages,
  loadPrompt,
  loadMessage,
  onLeave: leaveConversation,
  onSwipeForward = null,
  onPullPastEnd = null,
}: ChatViewProps) {
  const { t, errorMessage } = useText();
  const workspace = useMobileWorkspaceReader();
  const browserViewAvailable = useMobileWorkspaceSelector(
    (current) => current.browserViewSupport(target.serverId).view,
  );
  const browserRequests = useBrowserRequests(target.serverId);
  const chatBrowserRequests = useMemo(
    () =>
      browserRequests.filter((request) =>
        target.kind === "agent"
          ? request.agentId === target.id && (threadId === null || request.threadId === threadId)
          : channelThreadIds?.size
            ? channelThreadIds.has(request.threadId)
            : target.members.some((member) => member.id === request.agentId),
      ),
    [browserRequests, target, threadId, channelThreadIds],
  );
  const browserAllowed = useBrowserFeature();
  const chatAgentIds = useMemo(
    () => (target.kind === "agent" ? [target.id] : target.members.map((member) => member.id)),
    [target],
  );
  const locationRequests = useOwnedBrowserPermissionRequests(target.serverId, chatAgentIds);
  const channelBrowser = useMemo(() => {
    if (target.kind !== "channel") return null;
    const memberIds = target.members.map((member) => member.id);
    const request = chatBrowserRequests.find((item) => memberIds.includes(item.agentId));
    const agentId =
      request?.agentId ??
      (channelLeadAgentId && memberIds.includes(channelLeadAgentId) ? channelLeadAgentId : memberIds[0]);
    if (!agentId) return null;
    return { agentId, agentIds: memberIds, ...(request ? { tabId: request.tabId } : {}) };
  }, [target, chatBrowserRequests, channelLeadAgentId]);
  const isFocused = useIsFocused();
  const shownHere = useRef({ focused: isFocused, targetId: target.id });
  shownHere.current = { focused: isFocused, targetId: target.id };
  const stillShown = useCallback(
    (targetId: string) => shownHere.current.focused && shownHere.current.targetId === targetId,
    [],
  );
  const foregroundVisit = useAppForeground();
  const [conversationAnalytics] = useState(() => new MobileConversationAnalytics(mobileAnalytics));
  const appActive = useAppActive();
  const reducedTransparency = useReducedTransparency();
  const server = useMobileWorkspaceSelector((current) => current.servers.find((item) => item.id === target.serverId));
  const insets = useSafeAreaInsets();
  const keyboardOffset = composerKeyboardOffset(insets.bottom);
  const [foreground, muted, fieldBackground, raised, action, actionForeground] = useThemeColor([
    "foreground",
    "muted",
    "default",
    "surface-tertiary",
    "accent",
    "accent-foreground",
  ]);
  const [replyTarget, setReplyTarget] = useState<ChatBubbleMessage | null>(null);
  const [selection, setSelection] = useState<{ message: ChatBubbleMessage; shown: string; selected: string } | null>(
    null,
  );
  const selectionQuote = selection ? selection.selected.trim() || markdownPlainText(selection.shown) : "";
  const [replyFocusVersion, setReplyFocusVersion] = useState(0);
  const draftChat = useMemo(
    () => ({ kind: target.kind, serverId: target.serverId, id: target.id }),
    [target.kind, target.serverId, target.id],
  );
  const setSharedDraft = useComposerDraftSetter(draftChat);
  const editedMessages = useRef(new Set<string>());
  const [editDraft, setEditDraft] = useState<string | null>(null);
  const draftBeforeEdit = useRef("");
  const setDraft = useCallback(
    (value: SetStateAction<string>) => {
      if (!editedMessages.current.size) return setSharedDraft(value);
      setEditDraft((current) => (typeof value === "function" ? value(current ?? "") : value));
    },
    [setSharedDraft],
  );
  const failureAgent = target.kind === "agent" ? serverAgents.find((agent) => agent.id === target.id) : undefined;
  const failureContext = useMemo(
    () => (failureAgent ? { provider: failureAgent.provider, model: failureAgent.model } : {}),
    [failureAgent],
  );
  const [sendRetryVersion, setSendRetryVersion] = useState(0);
  const queryClient = useQueryClient();
  const [skillPickerVersion, setSkillPickerVersion] = useState(0);
  const attachments = useChatAttachments(
    [],
    undefined,
    () => workspace().attachmentSupport(target.serverId),
    () => workspace().attachmentLimit(target.serverId),
    { chat: draftChat, focused: isFocused, editing: () => editedMessages.current.size > 0 },
  );
  const [messageAliases, setMessageAliases] = useState<ReadonlyMap<string, string>>(new Map());
  const hostMessageIds = useMemo(
    () => new Map([...messageAliases].map(([hostId, rowId]) => [rowId, hostId])),
    [messageAliases],
  );
  const hostMessageId = (id: string) => hostMessageIds.get(id) ?? id;
  const [showStarter, setShowStarter] = useState(true);
  const { store: outbox, snapshot: outboxSnapshot } = useOutbox();
  const outboxKey = outboxChatKey(target);
  const outboxMessages = useMemo(
    () =>
      outboxSnapshot.messages.filter(
        (message) =>
          outboxTargetKey(message.target) === outboxKey && !outboxSnapshot.editing.has(message.clientMessageId),
      ),
    [outboxSnapshot.messages, outboxSnapshot.editing, outboxKey],
  );
  const sendingMessage = outboxMessages.find((message) => message.state === "sending") ?? null;
  const sendingUpload = sendingMessage ? outboxSnapshot.uploads.get(sendingMessage.clientMessageId) : undefined;
  const sendsToQueue = Boolean(queue && (activeTurnId || queue.queued.length || queue.replies.length));
  const queueSends = useRef(new Set<string>());
  const routedSends = useRef(new Set<string>());
  if (sendingMessage && !routedSends.current.has(sendingMessage.clientMessageId)) {
    routedSends.current.add(sendingMessage.clientMessageId);
    if (sendsToQueue) queueSends.current.add(sendingMessage.clientMessageId);
  } else if (sendingMessage && !sendsToQueue) queueSends.current.delete(sendingMessage.clientMessageId);
  const sendingToQueue = Boolean(sendingMessage && queueSends.current.has(sendingMessage.clientMessageId));
  const queueDeliveries = queue?.deliveries;
  const queueLoaded = queue?.loaded ?? false;
  const queueChanging = queue?.busy ?? false;
  const sentQueue = useMemo(
    () => ({ deliveries: queueDeliveries, loaded: queueLoaded, changing: queueChanging }),
    [queueDeliveries, queueLoaded, queueChanging],
  );
  const sentToQueue =
    outboxMessages.find(
      (message) =>
        message.state === "sent" &&
        sentMessagePlace(message, sentQueue, queueSends.current.has(message.clientMessageId)) === "pending-card",
    ) ?? null;
  const queuePending = useMemo(() => {
    if (sendingToQueue && sendingMessage)
      return {
        message: outboxRow(outbox, sendingMessage),
        progress: sendingUpload?.completed ?? 0,
        total: sendingMessage.files.length,
        cancel: () => outbox.cancelUpload(sendingMessage.clientMessageId),
      };
    return sentToQueue ? { message: outboxRow(outbox, sentToQueue), progress: 0, total: 0, cancel: () => {} } : null;
  }, [sentToQueue, sendingToQueue, sendingMessage, sendingUpload?.completed, outbox]);
  const queued = queue?.queued;
  const steering = queue?.steering;
  const heldQueueEdit = queue?.edit?.delivery ?? null;
  const queueRows = useMemo(
    () => (queued && steering ? queueRowsWithHeldEdit(queued, heldQueueEdit, steering) : []),
    [queued, heldQueueEdit, steering],
  );
  const queueCount = queueRows.length + (queuePending ? 1 : 0);
  usePublishedQueuedChat(queue?.chatId ?? `${target.serverId}:${target.id}`, queue ?? null, queuePending);
  const conversationMessages = conversation?.messages;
  const pageTurnId = conversation?.activeTurnId ?? null;
  const liveTurnId = activity?.turnId ?? null;
  const [runningTurnSeen, setRunningTurnSeen] = useState<string | null>(null);
  useEffect(() => {
    if (liveTurnId) setRunningTurnSeen(liveTurnId);
  }, [liveTurnId]);
  const turnEndedBeforePage =
    pageTurnId !== null &&
    runningTurnSeen === pageTurnId &&
    !activity &&
    showsOnline(server) &&
    latestTurnAnswer(conversationMessages ?? [], pageTurnId) !== undefined;
  const conversationTurnId = turnEndedBeforePage ? null : pageTurnId;
  const lastTurnIds = useRef<readonly string[]>(NO_TURN_IDS);
  const turnIds = useMemo(() => {
    lastTurnIds.current =
      conversationMessages && target.kind === "agent"
        ? keptTurnIds(turnIdsOf(conversationMessages), lastTurnIds.current)
        : NO_TURN_IDS;
    return lastTurnIds.current;
  }, [conversationMessages, target.kind]);
  const turnLines = useTurnStepLinesOf(target.serverId, turnIds);
  const lastTurnSummaries = useRef<ReadonlyMap<string, TurnStepsSummary> | undefined>(undefined);
  const progressUpdates = useProgressUpdates(target.serverId, serverAgents, target.id);
  const bubbleIds = useMemo(
    () => progressUpdateIds(target.kind === "agent" ? (conversationMessages ?? []) : [], progressUpdates),
    [conversationMessages, progressUpdates, target.kind],
  );
  const agentTurnSummaries = useMemo(() => {
    lastTurnSummaries.current =
      conversationMessages && target.kind === "agent"
        ? summarizeTurns(
            conversationMessages,
            conversationTurnId,
            true,
            turnLines,
            bubbleIds,
            lastTurnSummaries.current,
          )
        : undefined;
    return lastTurnSummaries.current;
  }, [conversationMessages, conversationTurnId, turnLines, bubbleIds, target.kind]);
  const showThinking = useThinkingDisplayPreference((state) => state.enabled);
  const agentAnswerlessSummaries = useMemo(() => answerlessTurnSummaries(agentTurnSummaries), [agentTurnSummaries]);
  const turnSummaries = showThinking
    ? (agentTurnSummaries ?? channelTurnSummaries)
    : (agentAnswerlessSummaries ?? channelTurnSummaries);
  const rowShown = useChatRowShown(turnSummaries);
  const thinkingAgentId = target.kind === "agent" ? target.id : null;
  const thinkingChannelId = target.kind === "channel" ? target.id : null;
  const openTurn = useCallback(
    (turnId: string) => {
      if (thinkingAgentId) router.push({ pathname: "/turn-thinking", params: { agentId: thinkingAgentId, turnId } });
      else if (thinkingChannelId)
        router.push({
          pathname: "/turn-thinking",
          params: { channelId: thinkingChannelId, serverId: target.serverId, turnId },
        });
    },
    [thinkingAgentId, thinkingChannelId, target.serverId],
  );
  const openNextTurn = useCallback(
    (memberAgentId: string | undefined) => {
      if (thinkingAgentId) router.push({ pathname: "/turn-thinking", params: { agentId: thinkingAgentId } });
      else if (thinkingChannelId && memberAgentId)
        router.push({
          pathname: "/turn-thinking",
          params: { channelId: thinkingChannelId, serverId: target.serverId, agentId: memberAgentId },
        });
    },
    [thinkingAgentId, thinkingChannelId, target.serverId],
  );
  const openMemoryChanges = useCallback(
    (messageId: string) => {
      if (thinkingAgentId)
        router.push({ pathname: "/memory-changes", params: { agentId: thinkingAgentId, messageId } });
    },
    [thinkingAgentId],
  );
  const openSubagents = useCallback(
    (messageId: string) => {
      if (thinkingAgentId)
        router.push({
          pathname: "/subagent",
          params: { agentId: thinkingAgentId, serverId: target.serverId, messageId },
        });
    },
    [thinkingAgentId, target.serverId],
  );
  const queuedMessageIds = useMemo(
    () => new Set(queueDeliveries?.filter(keptOutOfChat).map((item) => item.id) ?? []),
    [queueDeliveries],
  );
  const sendBaselines = useRef(new Map<string, ReadonlySet<string>>());
  if (
    sendingMessage &&
    outboxSnapshot.storing.has(sendingMessage.clientMessageId) &&
    !sendBaselines.current.has(sendingMessage.clientMessageId)
  )
    sendBaselines.current.set(sendingMessage.clientMessageId, new Set(projectedMessages.map((message) => message.id)));
  const queueExits = useRef(new Set<string>());
  for (const message of outboxMessages) {
    const id = message.clientMessageId;
    if (message.state !== "sent" || (message.queue === undefined && !queueSends.current.has(id))) continue;
    if (sentMessagePlace(message, sentQueue, true) !== "chat") {
      queueExits.current.delete(id);
      continue;
    }
    if (queueExits.current.has(id) || message.queue === "left") continue;
    queueExits.current.add(id);
    sendBaselines.current.set(id, new Set(projectedMessages.map((item) => item.id)));
  }
  const pendingMessages = useMemo(
    () =>
      outboxMessages.flatMap((message): PendingChatMessage[] =>
        (message.state === "sending" && sendingToQueue) ||
        (message.state === "sent" &&
          sentMessagePlace(message, sentQueue, queueSends.current.has(message.clientMessageId)) !== "chat")
          ? []
          : [
              {
                message: sentMessageRow(outboxRow(outbox, message), message, sentDelivery(message, sentQueue)),
                baseline:
                  message.messageId !== null || outboxSnapshot.storing.has(message.clientMessageId)
                    ? (sendBaselines.current.get(message.clientMessageId) ?? null)
                    : null,
                serverId: message.messageId,
              },
            ],
      ),
    [outboxMessages, outboxSnapshot.storing, sendingToQueue, sentQueue, outbox],
  );
  const messages = useMemo(
    () =>
      presentChatMessages(
        queuedMessageIds.size ? projectedMessages.filter((item) => !queuedMessageIds.has(item.id)) : projectedMessages,
        pendingMessages,
        messageAliases,
      ),
    [projectedMessages, pendingMessages, messageAliases, queuedMessageIds],
  );
  const chatSettled = ready && showsOnline(server) && server?.resuming !== true && !catchingUp && !detached;
  const hostCaughtUp = chatSettled && activeTurnId === null && !activity;
  useEffect(() => {
    const projectedIds = sendBaselines.current.size ? new Set(projectedMessages.map((message) => message.id)) : null;
    for (const id of sendBaselines.current.keys()) {
      const hostId = outboxMessages.find((message) => message.clientMessageId === id)?.messageId ?? null;
      const awaitsHostCopy = hostId !== null && !projectedIds?.has(hostId);
      if (!outboxSnapshot.storing.has(id) && !awaitsHostCopy) sendBaselines.current.delete(id);
    }
    for (const id of routedSends.current) {
      const message = outboxMessages.find((item) => item.clientMessageId === id);
      if (message?.state === "sending" || message?.state === "sent") continue;
      routedSends.current.delete(id);
      queueSends.current.delete(id);
    }
    for (const id of queueExits.current)
      if (!outboxMessages.some((item) => item.clientMessageId === id)) queueExits.current.delete(id);
    const received = outboxMessages.filter((message) => message.messageId !== null);
    const receivedAliases = new Map(
      received.flatMap((message) => (message.messageId ? [[message.messageId, outboxRowId(message)] as const] : [])),
    );
    if ([...receivedAliases].some(([id, rowId]) => messageAliases.get(id) !== rowId))
      setMessageAliases((current) => new Map([...current, ...receivedAliases]));
    if (!received.length) return;
    const retainFiles = (message: OutboxMessage, rows: ChatMessage[]) =>
      message.messageId !== null &&
      retainConfirmedAttachments(
        rows,
        message.messageId,
        [...outbox.filesInMemory(message.clientMessageId)],
        (id, file) => {
          queryClient.setQueryData(queryKeys.chatAttachment(target.serverId, id), file);
        },
      );
    const settled = received.filter((message) => {
      if (message.messageId === null || messageAliases.get(message.messageId) !== outboxRowId(message)) return false;
      if (removedFromQueue(message, sentQueue)) return true;
      const delivery = sentDelivery(message, sentQueue);
      if (delivery && keptOutOfChat(delivery)) return false;
      if (
        message.queue === undefined
          ? retainFiles(message, projectedMessages)
          : projectedMessages.some((row) => row.id === message.messageId)
      )
        return true;
      return Boolean(delivery && chatSettled && chatStartsAfterMessage(conversationMessages ?? [], delivery));
    });
    for (const message of received) {
      const step = queueStep(message, sentQueue);
      if (!step || step === message.queue || settled.includes(message)) continue;
      const delivery = sentDelivery(message, sentQueue);
      if (step === "waiting" && delivery) retainFiles(message, queueReceiptMessages([delivery]));
      outbox.noteQueueStep(message.clientMessageId, step);
    }
    if (settled.length) outbox.settle(settled.map((message) => message.clientMessageId));
  }, [
    outboxMessages,
    outboxSnapshot.storing,
    messageAliases,
    projectedMessages,
    conversationMessages,
    chatSettled,
    sentQueue,
    outbox,
    queryClient,
    target.serverId,
  ]);
  useEffect(() => {
    if (!hostCaughtUp) return;
    const now = Date.now();
    const waits = outboxMessages.flatMap((message) => {
      const left = message.queue === "waiting" ? null : outboxHostCopyWaitLeft(message, now);
      return left === null ? [] : [Math.max(0, left)];
    });
    if (!waits.length) return;
    const timer = setTimeout(
      () => {
        const at = Date.now();
        const overdue = outboxMessages.filter(
          (message) => message.queue !== "waiting" && outboxHostCopyOverdue(message, at),
        );
        if (overdue.length) outbox.settle(overdue.map((message) => message.clientMessageId));
      },
      Math.min(...waits),
    );
    return () => clearTimeout(timer);
  }, [hostCaughtUp, outboxMessages, outbox]);
  const answersQuestion = Boolean(
    questionForm?.question && !questionForm.question.isSecret && questionForm.replyInChat,
  );
  const opensAnswerKeyboard = answersQuestion && !questionForm?.replyRestored;
  const [answerFocusVersion, setAnswerFocusVersion] = useState(0);
  useEffect(() => {
    if (opensAnswerKeyboard) setAnswerFocusVersion((version) => version + 1);
  }, [opensAnswerKeyboard]);
  const composerRequest = useComposerRequest((state) => state.request);
  useEffect(() => {
    if (!isFocused || !composerRequest) return;
    const request = takeComposerRequest({ kind: target.kind, serverId: target.serverId, id: target.id });
    if (!request) return;
    const files = request.files ?? [];
    void attachments
      .addShared(request.text, files, (text) => setDraft((current) => (current ? `${current}\n${text}` : text)))
      .finally(() => deleteComposerFiles(files));
  }, [isFocused, composerRequest, target.kind, target.serverId, target.id, attachments.addShared, setDraft]);
  const composerFocus = useComposerRequest((state) => state.focus);
  const [handoffFocusVersion, setHandoffFocusVersion] = useState(0);
  useEffect(() => {
    if (!isFocused || !composerFocus) return;
    if (takeComposerFocus({ kind: target.kind, serverId: target.serverId, id: target.id }))
      setHandoffFocusVersion((version) => version + 1);
  }, [isFocused, composerFocus, target.kind, target.serverId, target.id]);
  const lastUserId =
    messages.findLast((message) => message.kind === "message" && message.author === "user")?.id ?? null;
  const waitsForBackgroundWork = useWaitsForBackgroundWork(target.serverId, target.id, null);
  const [awaitingTurn, setAwaitingTurn] = useState(false);
  const startingDeliveryId =
    target.kind === "agent" && activeTurnId === null
      ? (queueDeliveries?.find((item) => item.status === "starting")?.id ?? null)
      : null;
  const [slowStartDeliveryId, setSlowStartDeliveryId] = useState<string | null>(null);
  useEffect(() => {
    if (!startingDeliveryId) return;
    const timer = setTimeout(() => setSlowStartDeliveryId(startingDeliveryId), SLOW_START_MS);
    return () => clearTimeout(timer);
  }, [startingDeliveryId]);
  const startingProvider =
    startingDeliveryId !== null && slowStartDeliveryId === startingDeliveryId && failureAgent?.provider
      ? providerDisplayName(failureAgent.provider)
      : undefined;
  const tailUserIndex = messages.findLastIndex((message) => message.kind === "message" && message.author === "user");
  const tailUser = messages[tailUserIndex];
  const turnShown =
    Boolean(activity || activeTurnId) ||
    tailUserIndex < messages.length - 1 ||
    (tailUser?.kind === "message" && tailUser.status === "failed");
  useEffect(() => {
    if (awaitingTurn && turnShown) setAwaitingTurn(false);
  }, [awaitingTurn, turnShown]);
  useEffect(() => {
    if (!awaitingTurn) return;
    const timer = setTimeout(() => setAwaitingTurn(false), AWAIT_TURN_MS);
    return () => clearTimeout(timer);
  }, [awaitingTurn]);
  const awaitedReceipts = useRef(new Set<string>());
  useEffect(() => {
    if (target.kind !== "agent") return;
    for (const message of outboxMessages)
      if (
        message.messageId !== null &&
        message.queue === undefined &&
        !queueSends.current.has(message.clientMessageId) &&
        !awaitedReceipts.current.has(message.clientMessageId)
      ) {
        awaitedReceipts.current.add(message.clientMessageId);
        setAwaitingTurn(true);
      }
  }, [outboxMessages, target.kind]);
  const motion = useChatMotion(
    insets.top + 84,
    keyboardOffset,
    ready,
    messages.some(rowShown),
    lastUserId,
    questionForm?.question ? (questionForm.messageId ?? null) : null,
    catchingUp,
  );
  const atLatest = motion.atLatest;
  const [loadingLatest, setLoadingLatest] = useState(false);
  const showLatest = (pin: boolean) => {
    if (!detached || !showLatestMessages) {
      if (pin) motion.pinToLatest();
      else motion.scrollToLatest();
      return;
    }
    if (loadingLatest) return;
    motion.expectLatest();
    setLoadingLatest(true);
    void showLatestMessages()
      .then(
        () => motion.returnToLatest(pin),
        (error: unknown) => {
          if (pin && stillShown(target.id))
            showFailureAlertWithContext(
              error,
              "other",
              failureContext,
              t("mobile.chat.history.loadFailed"),
              errorMessage(error, t("mobile.chat.tryAgain")),
            );
        },
      )
      .finally(() => setLoadingLatest(false));
  };
  const latestDetachedReturn = useRef(() => {});
  latestDetachedReturn.current = () => {
    if (detached) showLatest(false);
  };
  const leaveHiddenMessage = useCallback(() => latestDetachedReturn.current(), []);
  const liquidGlassAvailable = isLiquidGlassAvailable() && !reducedTransparency;
  const serverOnline = showsOnline(server);
  const sharedDictation = useChatDictation({
    target: draftChat,
    focused: isFocused,
    enabled: isFocused && canSend && !readOnly && !notice,
  });
  const editDictation = useComposerDictation({
    enabled: isFocused && serverOnline && canSend && !readOnly && !notice,
    focused: isFocused,
    readDraft: () => editDraft ?? getComposerDraft(draftChat),
    onDraft: setDraft,
  });
  const dictation =
    !sharedDictation.busy && (editDraft !== null || editDictation.busy) ? editDictation : sharedDictation;
  const writable = canSend && !readOnly && !notice;
  const voiceMissing = !speechNative;
  const composerDictation = useComposerDictationWithSettings(dictation);
  const composerAction = useComposerRequest((state) => state.action);
  const { openCamera, choosePhotos } = attachments;
  useEffect(() => {
    if (!isFocused || !writable || !composerAction) return;
    if (composerAction.action === "dictate" && !(serverOnline && composerDictation.available)) return;
    const action = takeComposerAction({ kind: target.kind, serverId: target.serverId, id: target.id });
    if (action === "camera") openCamera();
    else if (action === "photos") void choosePhotos();
    else if (action === "dictate") composerDictation.start();
  }, [
    isFocused,
    writable,
    serverOnline,
    composerAction,
    composerDictation,
    openCamera,
    choosePhotos,
    target.kind,
    target.serverId,
    target.id,
  ]);
  const serverLiveMode = useLiveVoiceMode(target.serverId);
  useEffect(() => {
    if (!isFocused) clearLiveVoiceMissing(target.serverId);
  }, [isFocused, target.serverId]);
  const liveMode = target.kind === "agent" ? serverLiveMode : null;
  const voiceDictationAvailable = useVoiceDictationAvailable();
  const phoneLiveAvailable =
    voiceDictationAvailable && Boolean(speechNative) && (conversation !== null || liveChannel !== null);
  const call = useVoiceCallFor(outboxKey);
  const callMode = useVoiceCallModeFor(outboxKey);
  useEffect(() => (isFocused ? showVoiceCallChat(outboxKey) : undefined), [isFocused, outboxKey]);
  const idleLevel = useSharedValue(0);
  const idlePresence = useSharedValue(0);
  const nextMode = callMode ?? liveMode ?? "phone";
  const startCall = useCallback(() => {
    if (!isFocused || !writable) return;
    beginVoiceCall({ kind: target.kind, serverId: target.serverId, id: target.id }, nextMode);
  }, [isFocused, writable, target.kind, target.serverId, target.id, nextMode]);
  const live = useMemo(
    (): LiveConversation =>
      call ?? {
        ...IDLE_CALL,
        available: liveMode !== null || phoneLiveAvailable,
        level: idleLevel,
        presence: idlePresence,
        start: startCall,
      },
    [call, liveMode, phoneLiveAvailable, idleLevel, idlePresence, startCall],
  );
  const voiceAgent =
    target.kind === "agent"
      ? target
      : (target.members.find((member) => member.id === (live.speakerId ?? channelLeadAgentId)) ?? null);
  const showBrowserRequests = serverOnline && foregroundVisit && isFocused && !readOnly;
  const voiceName = voiceAgent?.name ?? target.name;
  const liveVoiceSetup =
    (voiceMissing || (!voiceDictationAvailable && modelCaptureAvailable())) &&
    (conversation !== null || liveChannel !== null);
  const composerVoice = useMemo((): ComposerVoice | undefined => {
    if (!live.available && !live.open && !liveVoiceSetup) return undefined;
    if (!live.available && !live.open)
      return { ...liveVoice(live, voiceName, t), available: true, start: openDictationSettings };
    return {
      ...liveVoice(live, voiceName, t),
      start: () => (nextMode !== "phone" || replyVoiceReady() ? live.start() : showReplyVoiceMissing()),
    };
  }, [live, voiceName, nextMode, liveVoiceSetup, t]);
  const voiceAgentId = voiceAgent?.id;
  const voiceAvatarSeed = voiceAgent?.avatarSeed;
  const voiceAvatarHue = voiceAgent?.avatarHue;
  const voiceAvatarColor = voiceAgent?.avatarColor;
  const voiceAvatar = useMemo(
    () =>
      voiceAgentId !== undefined && voiceAvatarSeed !== undefined ? (
        <VoiceAgentAvatar
          agentId={voiceAgentId}
          serverId={target.serverId}
          seed={voiceAvatarSeed}
          hue={voiceAvatarHue ?? null}
          color={voiceAvatarColor ?? null}
        />
      ) : undefined,
    [voiceAgentId, target.serverId, voiceAvatarSeed, voiceAvatarHue, voiceAvatarColor],
  );
  const voiceOpen = live.open;
  const dictating = dictation.active;
  const secretRequest =
    showBrowserRequests && !dictating && !attachments.menuOpen ? chatBrowserRequests.find(asksForSecret) : undefined;
  const secretQuestion =
    !secretRequest &&
    !dictating &&
    !attachments.menuOpen &&
    questionForm?.question?.isSecret &&
    !questionForm.buttonsOnly
      ? questionForm
      : undefined;
  const dark = useColorScheme() === "dark";
  const chatBackground = useChatScreenBackground();
  const voiceColors = useMemo(
    () =>
      voiceAgent
        ? [avatarHeadColor(voiceAgent.avatarSeed, voiceAgent.avatarHue, voiceAgent.avatarColor)]
        : target.kind === "channel"
          ? target.members
              .slice(0, 4)
              .map((member) => avatarHeadColor(member.avatarSeed, member.avatarHue, member.avatarColor))
          : [],
    [voiceAgent, target],
  );
  const palette = useMemo(() => voicePalette(voiceColors, dark), [voiceColors, dark]);
  const accent = useMemo(() => voiceAccent(palette), [palette]);
  useEffect(() => {
    conversationAnalytics.update(
      isFocused && foregroundVisit,
      ready,
      historyLoadFailed || (!serverOnline && server?.initialConnectionPending === false),
    );
  }, [
    conversationAnalytics,
    isFocused,
    foregroundVisit,
    ready,
    historyLoadFailed,
    serverOnline,
    server?.initialConnectionPending,
  ]);

  const seesLatest = !detached && (atLatest || (motion.historyVisible && !motion.userScrolled));
  useEffect(() => {
    if (!sendingMessage && isFocused && appActive && seesLatest && serverOnline && readBoundary) markRead();
  }, [sendingMessage, isFocused, appActive, seesLatest, serverOnline, readBoundary, markRead]);

  const menuOpenValue = useSharedValue(false);
  const menuProgress = useSharedValue(0);
  useEffect(() => {
    menuOpenValue.set(attachments.menuOpen);
  }, [attachments.menuOpen, menuOpenValue]);
  const voiceOpenValue = useSharedValue(false);
  useEffect(() => {
    voiceOpenValue.set(voiceOpen || dictating);
  }, [voiceOpen, dictating, voiceOpenValue]);
  const voiceBack = useRef(live.end);
  useEffect(() => {
    voiceBack.current = live.open ? live.end : dictation.finish;
  });
  const leaveVoiceMode = useCallback(() => voiceBack.current(), []);
  const edgeBackGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!isIOS)
        .hitSlop(END_X === 1 ? { left: 0, width: CHAT_BACK_EDGE_WIDTH } : { right: 0, width: CHAT_BACK_EDGE_WIDTH })
        .activeOffsetX(12 * END_X)
        .failOffsetX(-8 * END_X)
        .failOffsetY([-16, 16])
        .onEnd((event) => {
          if (menuOpenValue.get()) return;
          if (event.translationX * END_X < 48 && event.velocityX * END_X < 650) return;
          scheduleOnRN(voiceOpenValue.get() ? leaveVoiceMode : leaveConversation);
        }),
    [menuOpenValue, voiceOpenValue, leaveVoiceMode, leaveConversation],
  );

  const swipeForwardOn = useSharedValue(onSwipeForward !== null && !selection);
  const swipeForwardAction = useRef(onSwipeForward);
  const selecting = Boolean(selection);
  useEffect(() => {
    swipeForwardAction.current = onSwipeForward;
    swipeForwardOn.set(onSwipeForward !== null && !selecting);
  }, [onSwipeForward, selecting, swipeForwardOn]);
  const swipeForward = useCallback(() => {
    const action = swipeForwardAction.current;
    if (!action) return;
    void haptics.impact("soft");
    action();
  }, []);
  const swipeForwardGesture = useMemo(
    () =>
      Gesture.Pan()
        .onTouchesDown((_event, manager) => {
          if (!swipeForwardOn.get() || menuOpenValue.get() || voiceOpenValue.get()) manager.fail();
        })
        .activeOffsetX(-24 * END_X)
        .failOffsetX(8 * END_X)
        .failOffsetY([-12, 12])
        .onEnd((event) => {
          const distance = -event.translationX * END_X;
          const velocity = -event.velocityX * END_X;
          if (
            distance >= SWIPE_FORWARD_DISTANCE ||
            (distance >= SWIPE_FORWARD_FLICK_DISTANCE && velocity >= SWIPE_FORWARD_FLICK_VELOCITY)
          )
            scheduleOnRN(swipeForward);
        }),
    [swipeForwardOn, menuOpenValue, voiceOpenValue, swipeForward],
  );

  const pullPastEnd = useRef(onPullPastEnd);
  pullPastEnd.current = onPullPastEnd;
  const openPastEnd = useCallback(() => pullPastEnd.current?.(), []);
  const endPull = useChatEndPull({
    motion,
    enabled: onPullPastEnd !== null && !detached && !selecting && !attachments.menuOpen && !voiceOpen && !dictating,
    onOpen: openPastEnd,
  });

  const [stoppingTurnId, setStoppingTurnId] = useState<string | null>(null);
  const stopping = stoppingTurnId !== null && stoppingTurnId === activeTurnId;

  const requestStop = useMemo(() => {
    if (!stopTurn || !activeTurnId) return undefined;
    const turnId = activeTurnId;
    const targetId = target.id;
    return () => {
      setStoppingTurnId(turnId);
      void haptics.impact();
      stopTurn(turnId).catch((error: unknown) => {
        setStoppingTurnId((current) => (current === turnId ? null : current));
        if (!stillShown(targetId)) return;
        showFailureAlertWithContext(
          error,
          "turn",
          failureContext,
          t("mobile.chat.composer.stopFailed"),
          errorMessage(error, t("mobile.chat.tryAgain")),
        );
      });
    };
  }, [stopTurn, activeTurnId, target.id, errorMessage, t, failureContext, stillShown]);

  function sendMessage(value: string, keepFocus: boolean): boolean | Promise<boolean> {
    if (!canSend) return false;
    const body = value.trim();
    const files = attachments.items;
    if (!body && files.length === 0) return false;
    const limit = workspace().attachmentLimit(target.serverId);
    if (files.length > limit) {
      const message = t("mobile.chat.attachment.limit", { limit });
      showFailureAlertWithContext(
        new Error(message),
        "turn",
        failureContext,
        t("mobile.chat.attachment.addFailed"),
        message,
      );
      return false;
    }
    if (answersQuestion && questionForm && files.length === 0) {
      if (!body || questionForm.disabled) return false;
      Keyboard.dismiss();
      void haptics.impact();
      setDraft("");
      const submitted = questionForm.answerText(mentionDraft(body).text);
      for (const id of takeEditedMessages()) void outbox.cancel(id);
      attachments.clear();
      return submitted;
    }

    setDraft("");
    const submittedReply = replyTarget;
    setReplyTarget(null);
    const replaces = takeEditedMessages();
    if (selection && body) {
      deliver(
        serializeSelectionInstruction(body, selectionQuote),
        hostMessageId(selection.message.id),
        files,
        replaces,
        keepFocus,
      );
    } else {
      deliver(body, submittedReply ? hostMessageId(submittedReply.id) : null, files, replaces, keepFocus);
    }
    attachments.clear();
    return true;
  }

  function takeEditedMessages(): string[] {
    const ids = [...editedMessages.current];
    if (!ids.length) return ids;
    editedMessages.current.clear();
    setEditDraft(null);
    const before = draftBeforeEdit.current;
    setSharedDraft((current) => (current === before ? "" : current));
    return ids;
  }

  function deliver(
    text: string,
    replyToMessageId: string | null,
    files: typeof attachments.items,
    replaces: readonly string[] = [],
    keepFocus = false,
  ): OutboxMessage {
    setSelection(null);
    if (detached) showLatest(false);
    if (!sendsToQueue && ready) {
      if (keepFocus) motion.beginSend();
      else motion.beginSendClosingKeyboard();
    }
    if (!keepFocus) Keyboard.dismiss();
    void haptics.impact();
    setShowStarter(false);
    return outbox.add(
      target.kind === "agent"
        ? { kind: "agent", serverId: target.serverId, agentId: target.id }
        : {
            kind: "channel",
            serverId: target.serverId,
            channelId: target.id,
            recipientAgentId: channelRecipient(
              text,
              target.members.map((member) => ({ agentId: member.id })),
            ),
          },
      { text, replyToMessageId, files },
      replaces,
    );
  }

  function sendSelectionAction(instruction: string): void {
    if (!canSend || !selection) return;
    deliver(serializeSelectionInstruction(instruction, selectionQuote), hostMessageId(selection.message.id), []);
  }

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const edited = editedMessages.current;
    return () => {
      mounted.current = false;
      outbox.stopEditing(edited);
      edited.clear();
    };
  }, [outbox]);
  const editOutboxMessage = useRef<(clientMessageId: string) => Promise<void>>(async () => {});
  editOutboxMessage.current = async (clientMessageId) => {
    if (sharedDictation.active) await sharedDictation.finish();
    let restored: OutboxDraft | null;
    const targetId = target.id;
    try {
      restored = await outbox.edit(clientMessageId);
    } catch (error) {
      if (!stillShown(targetId)) return;
      showFailureAlertWithContext(
        error,
        "turn",
        failureContext,
        t("mobile.chat.outbox.editFailed"),
        errorMessage(error, t("mobile.chat.tryAgain")),
      );
      return;
    }
    if (!restored) return;
    if (!mounted.current) {
      outbox.stopEditing([clientMessageId]);
      return;
    }
    const { text: body, replyToMessageId, files } = restored;
    if (!editedMessages.current.size) draftBeforeEdit.current = getComposerDraft(draftChat);
    editedMessages.current.add(clientMessageId);
    setEditDraft((current) => {
      const base = current ?? draftBeforeEdit.current;
      return body ? (base ? `${body}\n${base}` : body) : base;
    });
    const reply = projectedMessages.find(
      (message): message is ChatBubbleMessage => message.kind === "message" && message.id === replyToMessageId,
    );
    if (reply) setReplyTarget((current) => current ?? reply);
    if (files.length) attachments.restore(files);
    setSendRetryVersion((version) => version + 1);
  };
  const cancelSend = useRef(motion.cancelSend);
  useEffect(() => {
    cancelSend.current = motion.cancelSend;
  });
  useEffect(() => {
    if (!isFocused) return;
    const returned = outboxMessages.filter((message) => message.returned);
    if (!returned.length) return;
    cancelSend.current();
    for (const message of returned) void editOutboxMessage.current(message.clientMessageId);
  }, [outboxMessages, isFocused]);
  const outboxStatuses = useMemo(() => {
    const statuses = new Map<string, OutboxRowStatus>();
    const lastWaiting = outboxMessages.findLast((message) => message.state === "waiting");
    const firstUnsent = outboxMessages.find((message) => message.state !== "sent");
    const heldByFailed = firstUnsent?.state === "failed";
    const heldBy = heldByFailed && target.kind === "agent" ? firstUnsent : null;
    for (const message of outboxMessages)
      if (message.state === "waiting" || message.state === "failed")
        statuses.set(outboxRowId(message), {
          message,
          online: serverOnline,
          heldByFailed,
          heldBy: message === lastWaiting ? heldBy : null,
          showStatus: heldByFailed || message.state === "failed" || message === lastWaiting,
          retry: () => outbox.retry(message.clientMessageId),
          retryHeld: () => {
            if (heldBy) outbox.retry(heldBy.clientMessageId);
          },
          edit: () => void editOutboxMessage.current(message.clientMessageId),
          cancel: () => void outbox.cancel(message.clientMessageId),
        });
    return statuses;
  }, [outboxMessages, serverOnline, outbox, target.kind]);

  const replyToMessage = useCallback((message: ChatBubbleMessage) => {
    setReplyTarget(message);
    setReplyFocusVersion((version) => version + 1);
  }, []);
  const latestSend = useRef(sendMessage);
  latestSend.current = sendMessage;
  const send = useCallback((value: string, keepFocus: boolean) => latestSend.current(value, keepFocus), []);
  const latestKeepWorking = useRef(() => {});
  latestKeepWorking.current = () => {
    if (writable) deliver(t("mobile.chat.keepWorkingMessage"), null, []);
  };
  const keepWorking = useCallback(() => latestKeepWorking.current(), []);
  const latestCardReply = useRef<(text: string, replyToMessageId: string) => boolean>(() => false);
  latestCardReply.current = (text, replyToMessageId) => {
    const pending = sendsToQueue || awaitingTurn || outboxMessages.some((message) => message.state !== "sent");
    if (!writable || pending || !mounted.current || !stillShown(target.id)) return false;
    deliver(text, replyToMessageId, []);
    return true;
  };
  const sendCardReply = useCallback(
    (text: string, replyToMessageId: string) => latestCardReply.current(text, replyToMessageId),
    [],
  );
  const cancelReply = useCallback(() => setReplyTarget(null), []);
  const respondToApproval = useCallback(
    (approval: PendingApproval, decision: ApprovalDecision, scope?: ApprovalScope) =>
      workspace().respondToApproval(target.serverId, {
        requestId: approval.requestId,
        decision,
        ...(scope ? { scope } : {}),
      }),
    [workspace, target.serverId],
  );
  const loadWholeApproval = useCallback(
    (approval: PendingApproval) => workspace().readWholeApproval(target.serverId, approval),
    [workspace, target.serverId],
  );
  const react = useCallback(
    (message: ChatBubbleMessage, emoji: string | null) =>
      workspace().setMessageReaction(target.id, target.serverId, hostMessageIds.get(message.id) ?? message.id, emoji),
    [workspace, target.id, target.serverId, hostMessageIds],
  );
  const canReact = target.kind === "agent";
  const branchMessage = useCallback(
    (message: ChatBubbleMessage) => void onBranch?.(hostMessageIds.get(message.id) ?? message.id),
    [onBranch, hostMessageIds],
  );
  const onSendToChannel = sendToChannel?.onSend;
  const sendMessageToChannel = useCallback(
    (message: ChatBubbleMessage, channelId: string) => onSendToChannel?.(channelId, message.body),
    [onSendToChannel],
  );
  const deleteListMessage = useCallback(
    async (message: ChatBubbleMessage) => deleteMessage?.(hostMessageIds.get(message.id) ?? message.id),
    [deleteMessage, hostMessageIds],
  );
  const markListMessageUnread = useCallback(
    (message: ChatBubbleMessage) => markUnread?.(hostMessageIds.get(message.id) ?? message.id),
    [markUnread, hostMessageIds],
  );
  const togglePinListMessage = useCallback(
    async (message: ChatBubbleMessage, pinned: boolean) =>
      togglePin?.(hostMessageIds.get(message.id) ?? message.id, pinned),
    [togglePin, hostMessageIds],
  );
  const pinnedRowIds = useMemo(
    () => (pinnedMessageIds ? new Set([...pinnedMessageIds].map((id) => messageAliases.get(id) ?? id)) : undefined),
    [pinnedMessageIds, messageAliases],
  );
  const stillWorkingRowIds = useMemo(
    () =>
      stillWorkingMessageIds
        ? new Set([...stillWorkingMessageIds].map((id) => messageAliases.get(id) ?? id))
        : undefined,
    [stillWorkingMessageIds, messageAliases],
  );
  const selectText = useCallback((message: ChatBubbleMessage, shown: string) => {
    Keyboard.dismiss();
    setSelection((current) => (current?.message.id === message.id ? null : { message, shown, selected: "" }));
  }, []);
  const changeSelection = useCallback(
    (selected: string) =>
      setSelection((current) => (current && current.selected !== selected ? { ...current, selected } : current)),
    [],
  );
  const dismissSelection = useCallback(() => setSelection(null), []);
  const listUpload = useMemo(
    () =>
      sendingMessage && sendingUpload && !sendingToQueue
        ? {
            messageId: outboxRowId(sendingMessage),
            ...sendingUpload,
            cancel: () => outbox.cancelUpload(sendingMessage.clientMessageId),
          }
        : null,
    [sendingMessage, sendingUpload, sendingToQueue, outbox],
  );

  return (
    <GestureDetector gesture={edgeBackGesture}>
      <View className="flex-1" style={{ backgroundColor: chatBackground }}>
        <ChatBackdropLayer variant="chat" active={isFocused} />
        <ChatDropTarget
          enabled={isFocused && writable && !secretRequest && !secretQuestion && !voiceOpen && !dictating}
          onDropFiles={(dropped) => addPastedFiles(attachments, dropped)}
        >
          <View className="flex-1" importantForAccessibility={attachments.menuOpen ? "no-hide-descendants" : "auto"}>
            <View className="flex-1" collapsable={false}>
              <ChatHeader
                target={target}
                needsAction={needsAction && !readOnly}
                channelBrowser={readOnly ? null : channelBrowser}
                fallbackBackground={fieldBackground}
                foreground={foreground}
                liquidGlassAvailable={liquidGlassAvailable}
                topInset={insets.top}
                chatBackground={chatBackground}
                onBack={leaveConversation}
                threadMenu={threadMenu}
                threadActions={threadActions}
                title={threadTitle}
              />
              {target.kind === "agent" ? (
                <ChatBackdropUndo
                  serverId={target.serverId}
                  agentId={target.id}
                  agentName={target.name}
                  top={insets.top + BACKDROP_UNDO_TOP}
                  liquidGlass={liquidGlassAvailable}
                  fallbackBackground={fieldBackground}
                  foreground={String(foreground)}
                />
              ) : null}
              <KeyboardGestureArea style={{ flex: 1 }} interpolator="ios" enableSwipeToDismiss>
                <ChatMessageList
                  bubbleSurface={chatBackground}
                  swipeGesture={target.kind === "agent" ? swipeForwardGesture : undefined}
                  pullGesture={endPull.gesture}
                  pullShift={endPull.shift}
                  setTouchedPress={endPull.setTouchedPress}
                  agents={serverAgents}
                  target={target}
                  motion={motion}
                  sending={Boolean(sendingMessage)}
                  awaitingTurn={awaitingTurn}
                  startingProvider={startingProvider}
                  keyboardOffset={keyboardOffset}
                  canSend={serverOnline && canSend}
                  online={serverOnline}
                  activity={activity}
                  activities={activities}
                  waitsForBackgroundWork={waitsForBackgroundWork}
                  historyState={
                    ready
                      ? "ready"
                      : server?.initialConnectionPending
                        ? "connecting"
                        : !serverOnline
                          ? "waiting"
                          : historyLoadFailed
                            ? "error"
                            : "loading"
                  }
                  catchingUp={catchingUp}
                  appActive={appActive}
                  activeTurnId={activeTurnId}
                  turnSummaries={turnSummaries}
                  onOpenTurn={openTurn}
                  onOpenNextTurn={openNextTurn}
                  onOpenSubagents={thinkingAgentId ? openSubagents : undefined}
                  onOpenMemoryChanges={thinkingAgentId ? openMemoryChanges : undefined}
                  onKeepWorking={target.kind === "agent" && writable ? keepWorking : undefined}
                  onSendCardReply={target.kind === "agent" && writable ? sendCardReply : undefined}
                  questionForm={questionForm?.messageId ? questionForm : undefined}
                  onSelectQuestion={readOnly ? undefined : onSelectQuestion}
                  selectableQuestionIds={selectableQuestionIds}
                  activityAccessory={activityAccessory}
                  approvals={readOnly ? undefined : approvals}
                  browserRequests={chatBrowserRequests}
                  serverName={server?.name ?? ""}
                  onRespondApproval={respondToApproval}
                  readsWholeApprovals={workspace().readsWholeApprovals(target.serverId)}
                  allowsApprovalForRequest={workspace().allowsApprovalForRequest(target.serverId)}
                  onLoadWholeApproval={loadWholeApproval}
                  foreground={foreground}
                  messages={messages}
                  messageAliases={messageAliases}
                  referenceMessages={referenceMessages}
                  hasOlder={hasOlder}
                  olderCursor={olderCursor}
                  olderLoading={olderLoading}
                  olderError={olderError}
                  onLoadOlder={loadOlder}
                  onLoadNewer={loadNewer}
                  onReply={readOnly ? undefined : replyToMessage}
                  onBranch={onBranch && !readOnly ? branchMessage : undefined}
                  branchPoints={branchPoints}
                  onReact={canReact && !readOnly ? react : undefined}
                  onDeleteMessage={deleteMessage && !readOnly ? deleteListMessage : undefined}
                  deletesAnyMessage={deletesAnyMessage}
                  onMarkUnread={markUnread ? markListMessageUnread : undefined}
                  markUnreadMessageIds={markUnreadMessageIds}
                  onTogglePin={togglePin ? togglePinListMessage : undefined}
                  pinnedMessageIds={pinnedRowIds}
                  stillWorkingMessageIds={stillWorkingRowIds}
                  unreadLineMessageIds={unreadLineMessageIds}
                  sendChannels={sendToChannel?.channels}
                  onSendToChannel={sendToChannel && !readOnly ? sendMessageToChannel : undefined}
                  selectingMessageId={selection?.message.id ?? null}
                  onSelectText={selectText}
                  onSelectionChange={changeSelection}
                  onDismissSelection={dismissSelection}
                  muted={muted}
                  showStarter={
                    starter &&
                    showStarter &&
                    serverOnline &&
                    canSend &&
                    ready &&
                    !activity &&
                    projectedMessages.length === 0
                  }
                  topInset={insets.top}
                  onRetryHistory={fetchHistory}
                  onLoadPrompt={loadPrompt}
                  onLoadMessage={loadMessage}
                  onLoadedMessageHidden={leaveHiddenMessage}
                  focusMessageId={focusMessageId}
                  focusUnread={focusUnread}
                  focusPending={focusPending}
                  detached={detached}
                  onFocusPlaced={onFocusPlaced}
                  upload={listUpload}
                  outboxStatuses={outboxStatuses}
                />
              </KeyboardGestureArea>
              <Animated.View
                ref={motion.composerRef}
                style={[{ position: "absolute", left: 0, right: 0, bottom: 0 }, motion.composerStyle]}
                pointerEvents="box-none"
                onLayout={motion.onComposerLayout}
              >
                {onPullPastEnd !== null ? (
                  <ChatEndPullRing pull={endPull} target={target} leadAgentId={channelLeadAgentId} />
                ) : null}
                {!voiceOpen && motion.historyVisible && messages.length > 0 ? (
                  <View className="absolute -top-14 self-center" pointerEvents="box-none">
                    <ChatGlassIconButton
                      accessibilityLabel={t("mobile.chat.scrollToLatest")}
                      fallbackBackground={fieldBackground}
                      hidden={!detached && motion.atBottom}
                      liquidGlassAvailable={liquidGlassAvailable}
                      onPress={() => showLatest(true)}
                    >
                      {loadingLatest ? (
                        <Spinner size="sm" color={String(foreground)} />
                      ) : (
                        <ArrowDown color={String(foreground)} size={22} />
                      )}
                    </ChatGlassIconButton>
                  </View>
                ) : null}
                <View style={{ paddingLeft: insets.left, paddingRight: insets.right }}>
                  <ConnectionStatus
                    server={server}
                    note={
                      !ready && !server?.initialConnectionPending && !serverOnline
                        ? t("mobile.chat.history.waiting")
                        : null
                    }
                  />
                  <ChatSyncStatus syncing={ready && serverOnline && (server?.resuming === true || catchingUp)} />
                </View>
                {showBrowserRequests
                  ? chatBrowserRequests
                      .filter((request) => !asksForSecret(request))
                      .map((request) => (
                        <BrowserTakeoverCard
                          key={`${target.serverId}:${request.requestId}`}
                          request={request}
                          respondToTakeover={(decision) =>
                            workspace().respondToBrowserTakeover(target.serverId, {
                              requestId: request.requestId,
                              decision,
                            })
                          }
                          openBrowser={
                            browserAllowed && browserViewAvailable
                              ? () =>
                                  router.push({
                                    pathname: "/browser/[agentId]",
                                    params: {
                                      agentId: request.agentId,
                                      serverId: target.serverId,
                                      tabId: request.tabId,
                                    },
                                  })
                              : undefined
                          }
                        />
                      ))
                  : null}
                {showBrowserRequests && browserAllowed
                  ? locationRequests.map((request) => (
                      <BrowserLocationCard
                        key={`${target.serverId}:location:${request.id}`}
                        request={request}
                        answer={(answer) => workspace().answerBrowserPermission(target.serverId, answer)}
                      />
                    ))
                  : null}
                {outboxSnapshot.storageFailed && outboxMessages.length ? (
                  <Typography.Paragraph
                    accessibilityRole="alert"
                    className="py-2 text-danger-text"
                    style={{
                      backgroundColor: chatBackground,
                      paddingLeft: insets.left + 16,
                      paddingRight: insets.right + 16,
                    }}
                  >
                    {t("mobile.chat.outbox.saveFailed")}
                  </Typography.Paragraph>
                ) : null}
                {notice
                  ? null
                  : statusNotes?.map((note) => (
                      <Typography.Paragraph
                        key={note}
                        type="body-xs"
                        numberOfLines={2}
                        accessibilityLiveRegion="polite"
                        className="py-1.5 text-text-secondary"
                        style={{
                          backgroundColor: chatBackground,
                          paddingLeft: insets.left + 16,
                          paddingRight: insets.right + 16,
                        }}
                      >
                        {note}
                      </Typography.Paragraph>
                    ))}
                {statusSummary && !notice ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLiveRegion="polite"
                    accessibilityLabel={statusSummary.label}
                    className="flex-row items-center gap-1 py-1.5"
                    style={({ pressed }) => ({
                      opacity: pressed ? 0.55 : 1,
                      backgroundColor: chatBackground,
                      paddingLeft: insets.left + 16,
                      paddingRight: insets.right + 16,
                    })}
                    onPress={statusSummary.open}
                  >
                    <Typography.Paragraph
                      type="body-xs"
                      numberOfLines={1}
                      className="min-w-0 flex-1 text-text-secondary"
                    >
                      {statusSummary.label}
                    </Typography.Paragraph>
                    <ChevronRight size={14} color={muted} style={MIRROR_IN_RTL} />
                  </Pressable>
                ) : null}
                {queue && !notice ? (
                  <ChatQueueButton
                    queue={queue}
                    count={queueCount}
                    rows={queueRows}
                    pending={queuePending}
                    liquidGlassAvailable={liquidGlassAvailable}
                    fallbackBackground={fieldBackground}
                  />
                ) : null}
                <ChatSelectionBar
                  visible={Boolean(selection) && !voiceOpen}
                  canSend={canSend}
                  liquidGlassAvailable={liquidGlassAvailable}
                  fallbackBackground={fieldBackground}
                  onAction={sendSelectionAction}
                />
                {notice ? (
                  <Typography.Paragraph
                    type="body-xs"
                    align="center"
                    className="pt-2 text-text-secondary"
                    style={{
                      backgroundColor: chatBackground,
                      paddingLeft: insets.left + 24,
                      paddingRight: insets.right + 24,
                      paddingBottom: composerBottomGap(insets.bottom) + 6,
                    }}
                  >
                    {notice}
                  </Typography.Paragraph>
                ) : secretRequest ? (
                  <BrowserSecretComposer
                    key={`${target.serverId}:${secretRequest.requestId}`}
                    request={secretRequest}
                    respond={(input) => workspace().respondToBrowserSecret(target.serverId, input)}
                    bottomInset={insets.bottom}
                    liquidGlassAvailable={liquidGlassAvailable}
                    fallbackBackground={fieldBackground}
                    foreground={foreground}
                    muted={muted}
                    action={action}
                    actionForeground={actionForeground}
                  />
                ) : secretQuestion ? (
                  <QuestionSecretComposer
                    key={`${target.serverId}:${secretQuestion.messageId}:${secretQuestion.question?.id}`}
                    controller={secretQuestion}
                    bottomInset={insets.bottom}
                    liquidGlassAvailable={liquidGlassAvailable}
                    fallbackBackground={fieldBackground}
                    foreground={foreground}
                    muted={muted}
                    action={action}
                    actionForeground={actionForeground}
                  />
                ) : (
                  <DraftedChatComposer
                    draftChat={draftChat}
                    editDraft={editDraft}
                    sendRetryVersion={sendRetryVersion}
                    replyTarget={replyTarget}
                    replyFocusVersion={replyFocusVersion}
                    focusVersion={answerFocusVersion}
                    handoffFocusVersion={handoffFocusVersion}
                    onCancelReply={cancelReply}
                    mentionAgents={mentionAgents}
                    mentionEveryone={target.kind === "channel" && mentionAgents.length > 1}
                    mentionSkills={mentionSkills}
                    mentionReferences={mentionReferences}
                    skillPickerVersion={skillPickerVersion}
                    key={target.id}
                    action={action}
                    actionForeground={actionForeground}
                    agentName={target.name}
                    placeholder={
                      answersQuestion
                        ? t("mobile.chat.question.answerPlaceholder")
                        : selection
                          ? t("mobile.chat.selection.describe")
                          : undefined
                    }
                    bottomInset={insets.bottom}
                    disabled={!canSend}
                    attachments={attachments}
                    fallbackBackground={fieldBackground}
                    foreground={foreground}
                    liquidGlassAvailable={liquidGlassAvailable}
                    muted={muted}
                    raised={raised}
                    onChangeDraft={setDraft}
                    onSend={send}
                    closesAfterSend={answersQuestion}
                    onStop={stopWork ? stopWork.stop : requestStop}
                    keyboardProgress={motion.keyboardProgress}
                    menuOpen={attachments.menuOpen}
                    menuProgress={menuProgress}
                    stopping={stopWork ? stopWork.stopping : stopping}
                    voice={composerVoice}
                    dictation={composerDictation}
                    voiceAccent={target.kind === "agent" ? accent : undefined}
                    voicePalette={palette}
                    voiceAvatar={voiceAvatar}
                    contextMeter={contextMeter}
                    promptSuggestion={answersQuestion || selection ? null : promptSuggestion}
                    onPromptSuggestionUsed={onPromptSuggestionUsed}
                  />
                )}
              </Animated.View>
            </View>
          </View>
        </ChatDropTarget>
        {attachments.menuAnchor && isFocused ? (
          <ChatAttachmentPanel
            anchor={attachments.menuAnchor}
            appActive={appActive}
            attachments={attachments}
            context={contextMeter}
            fallbackBackground={fieldBackground}
            foreground={foreground}
            keyboardHeight={motion.keyboardHeight}
            keyboardOffset={keyboardOffset}
            liquidGlassAvailable={liquidGlassAvailable}
            onClose={attachments.closeMenu}
            onUseSkill={mentionSkills?.length ? () => setSkillPickerVersion((version) => version + 1) : undefined}
            progress={menuProgress}
          />
        ) : null}
      </View>
    </GestureDetector>
  );
}
