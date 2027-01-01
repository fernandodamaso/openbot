import {
  AGENT_WELCOME_ITEM_TYPE,
  type AgentRuntimeSnapshot,
  CHANNEL_RESUME_ITEM_TYPE,
  CONVERSATION_SNAPSHOT_MESSAGE_LIMIT,
  type ConversationMessage,
  type ConversationPage,
  type ConversationPageInfo,
  type ConversationReadState,
  type ConversationSnapshot,
  keepsEarlierMessages,
  openExchangesOutside,
} from "@openbot/contracts/ipc";
import { THREAD_MESSAGE_SEARCH_PAGE_LIMIT } from "@openbot/contracts/team-protocol/thread-message-search-v1";
import {
  appendCleanAgentMessageDelta,
  cleanAgentMessageText,
  hasAgentMessageCitationMarker,
} from "@openbot/team-client/agent-message-text";
import { createVisibleMessageSearch, isNextStepContinuationNotice } from "@openbot/team-client/conversation-visibility";
import type { AgentMessage, ComposerThreadMessageMatch } from "@openbot/ui/data";
import { currentText } from "@openbot/ui/text";
import { createEffect, createMemo, createStore, onCleanup, untrack } from "solid-js";
import { noteAgentRequest } from "../../agent-requests";
import { desktopAnalytics } from "../../analytics";
import {
  agentMessagesEqual,
  collectThreadMessageMatches,
  formatMessageTime,
  retainThinkingMessages,
  toAgentMessage,
  toAgentMessages,
} from "../../app-message-projection";
import { createStoredMessage, updateStored } from "../../app-stored-values";
import { joinConsecutiveDeltas, onNextFrame } from "../../delta-frame";
import { rendererPerfCount } from "../../perf-count";
import { usePlatform } from "../../platform";
import { createScopeGuard } from "../../scope-lifetime";
import { createSimpleContext } from "../../simple-context";
import { useTurns } from "../../turns";
import { isConnectionDrop, useUiErrors } from "../../ui-errors";
import { useAuth } from "../account/account-context";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { useAgentReadTracking } from "../agents/agent-read-tracking";
import { attentionKey } from "../agents/agent-runtime-snapshot";
import { useAgents } from "../agents/agents-context";
import { useChannels } from "../channels/channels-context";
import { useServers } from "../servers/servers-context";
import { noteLicenseReminderSend } from "../settings/license-reminder";
import { noteSidebarPromoMessageSent } from "../sidebar/sidebar-promo-schedule";
import { notifyTeamTyping } from "../team/team-typing";
import { useWindowPage } from "../window/window-page-context";
import { takeAttachmentKinds } from "./attachment-analytics";
import {
  agentConversationKey,
  agentMessageKey,
  deleteAgentMessageBodies,
  messagePromptRequestKey,
  promptRequestKey,
} from "./conversation-keys";
import { mergeConversationPage, mergeReplyOriginals, windowedSnapshotMessages } from "./conversation-merge";
import { conversationPort } from "./conversation-port";
import {
  decideAgentAutoRead,
  heldUnreadState,
  isIncomingAgentMessage,
  latestIncomingConversationMessage,
  latestVisibleAgentMessageId,
  markedReadState,
  markedUnreadState,
  preserveKnownAgentUnread,
  readStateForMessages,
  retainedAutoReadState,
  sameReadState,
  withUnreadMessages,
} from "./conversation-read-state";
import type { AgentSendMessageResult, ConversationMessagePins } from "./conversation-types";
import { useDirectMessages } from "./direct-messages-context";
import { noteAgentMessageSent } from "./github-star-prompt";
import {
  appendCoalescedDeltaEntry,
  type CoalescedDelta,
  type ConversationDeltaEvent,
  createLiveText,
  sliceCoalescedDeltaAfter,
  trimCoalescedDeltaThrough,
  withLiveText,
} from "./live-text";
import { noteSocialFollowMessageSent } from "./social-follow-prompt";
import { absentSentMessageIds, deliveryUncertain } from "./stores/pending-send-store";

const LATEST_PAGE_SIZE = 50;
const IDLE_PAGE_SIZE = 24;
const REMOTE_RETURN_REFRESH_INTERVAL_MS = 30_000;
const MAX_IDLE_CHAT_PAGES = 20;
const MAX_RETAINED_LOADED_CONVERSATIONS = 12;
const OPEN_CHAT_HARD_MESSAGE_CAP = LATEST_PAGE_SIZE * 6;
const DEFERRED_BACKGROUND_MESSAGE_LIMIT = LATEST_PAGE_SIZE * 2;

interface IdleChatPlan {
  account: string;
  serverId: string;
  current: string;
  agents: string[];
}
const INACTIVE_SNAPSHOT_TAIL = LATEST_PAGE_SIZE * 4;
const OPEN_CHAT_RETAINED_MESSAGES = LATEST_PAGE_SIZE * 3;
const RUNTIME_REPLY_READ_ATTEMPTS = 2;

type MissingMessageReads = Map<
  string,
  { messageId: string; attempts: number; reading: Promise<readonly string[]> | null }
>;

function selectInactiveLatestTail(
  messages: readonly ConversationMessage[],
  keepCount: number,
): { tail: readonly ConversationMessage[]; extraReferences: ConversationMessage[]; trimmed: boolean } {
  if (messages.length <= keepCount) return { tail: messages, extraReferences: [], trimmed: false };
  const commentaryKeys = new Set<string>();
  let projectedCount = 0;
  let startIndex = messages.length;
  let trimmed = false;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    if ((message.delivery?.status === "queued" || message.delivery?.status === "cancelled") && !message.routine) {
      continue;
    }
    if (message.itemType === AGENT_WELCOME_ITEM_TYPE || message.itemType === CHANNEL_RESUME_ITEM_TYPE) continue;
    if (isNextStepContinuationNotice(message)) continue;
    if (message.author === "assistant" && message.itemType === "commentary") {
      const key = message.turnId ?? message.id;
      if (!commentaryKeys.has(key)) {
        if (projectedCount >= keepCount) {
          trimmed = true;
          break;
        }
        commentaryKeys.add(key);
        projectedCount += 1;
      }
      startIndex = index;
      continue;
    }
    if (projectedCount >= keepCount) {
      trimmed = true;
      break;
    }
    projectedCount += 1;
    startIndex = index;
  }
  if (!trimmed || startIndex === 0) return { tail: messages, extraReferences: [], trimmed: false };
  if (commentaryKeys.size > 0) {
    for (let index = startIndex - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message?.author !== "assistant" || message.itemType !== "commentary") continue;
      if (commentaryKeys.has(message.turnId ?? message.id)) {
        return { tail: messages, extraReferences: [], trimmed: false };
      }
    }
  }
  const tail = messages.slice(startIndex);
  const tailIds = new Set(tail.map((message) => message.id));
  const neededReferences = new Set<string>();
  for (const message of tail) {
    if (message.replyToMessageId && !tailIds.has(message.replyToMessageId)) {
      neededReferences.add(message.replyToMessageId);
    }
  }
  const extraReferences: ConversationMessage[] = [];
  if (neededReferences.size > 0) {
    for (let index = 0; index < startIndex; index += 1) {
      const message = messages[index];
      if (message && neededReferences.has(message.id)) extraReferences.push(message);
    }
  }
  return { tail, extraReferences, trimmed: true };
}

function trimConversationToLimit(conversation: ConversationState, limit: number): boolean {
  if (conversation.messages.length <= limit) return false;
  const kept = conversation.messages.slice(-limit);
  const removedById = new Map(conversation.messages.slice(0, -limit).map((message) => [message.id, message]));
  const references: Record<string, AgentMessage> = {};
  const missingReferences: Record<string, true> = {};
  let hasMissingReferences = false;
  for (const message of kept) {
    const originalId = message.replyToMessageId;
    if (!originalId) continue;
    const original = removedById.get(originalId) ?? conversation.references?.[originalId];
    if (original) references[originalId] = original;
    if (conversation.missingReferences?.[originalId]) {
      missingReferences[originalId] = true;
      hasMissingReferences = true;
    }
  }
  conversation.messages = kept;
  conversation.references = references;
  if (hasMissingReferences) conversation.missingReferences = missingReferences;
  else delete conversation.missingReferences;
  conversation.page = { hasOlder: true, olderCursor: null };
  return true;
}

function trimToLatestPage(conversation: ConversationState): boolean {
  return trimConversationToLimit(conversation, LATEST_PAGE_SIZE);
}

function lacksOlderCursor(page: ConversationPageInfo | undefined): boolean {
  return !page || (page.hasOlder && !page.olderCursor);
}

function pageReferences(page: ConversationPage): Record<string, AgentMessage> {
  return Object.fromEntries(
    Object.entries(page.references).map(([id, message]) => [id, toAgentMessage(message, page.agentId)]),
  );
}

interface ConversationState {
  messages: AgentMessage[];
  loaded?: boolean;
  loading?: boolean;
  loadError?: string | null;
  revision?: number;
  page?: ConversationPageInfo;
  windowMode?: "latest" | "around";
  references?: Record<string, AgentMessage>;
  missingReferences?: Record<string, true>;
  olderLoading?: boolean;
  olderError?: string | null;
  read?: ConversationReadState | undefined;
  recentReply?: boolean;
}

const Conversation = createSimpleContext({
  name: "Conversation",
  init: () => {
    const windowPage = useWindowPage();
    const { appFocused, chatWindow, landingPreview } = usePlatform();
    const { activeServerId, activeServer } = useServers();
    const { agentChatsToMarkRead, agentChatsToRetryRead, autoReadAgentMessages } = useAgentReadTracking();
    const scopeIsCurrent = createScopeGuard();
    const agentTasks = useAgentTasks();
    const { activeDirectMemberId } = useDirectMessages();
    const channels = useChannels();
    const {
      activeAgent,
      activeAgentId,
      agentList,
      agentStatus,
      agentChatOpenRevision,
      setAgentChatOpenRevision,
      appendUiError,
      analyticsAgentProperties,
      agentSetupPage,
      explicitlyOpenedAgentChatId,
      uiErrors,
      setUiErrors,
    } = useAgents();
    const {
      activeTurns,
      completedTurnByAgent,
      pendingPrompts,
      setPendingPrompts,
      presentedPromptResolutions,
      setPresentedPromptResolutions,
      submittedPromptRequests,
      setSubmittedPromptRequests,
      setActiveTurns,
      setTurnProgress,
    } = useTurns();
    const { clearUiErrors } = useUiErrors();
    const { centralAuth } = useAuth();
    const idlePages = new Map<string, ConversationPage>();

    function consumeIdlePage(id: string): void {
      const candidate = idlePages.get(id);
      if (!candidate) return;
      idlePages.delete(id);
      if (untrack(() => prefetchedPageIsCurrent(candidate))) applyConversationPage(candidate, "replace", "latest");
    }
    const signedInAccount = createMemo(() => {
      const auth = centralAuth();
      return auth.status === "signed_in" ? auth.user.id : null;
    });
    createEffect(
      () => ({ account: signedInAccount(), readError: currentText().t("chat.errorStatus.readState") }),
      ({ account, readError }, previous) => {
        if (!previous || account === previous.account) return;
        idlePages.clear();
        if (account) clearUiErrors(readError);
      },
    );

    const [conversations, writeConversations] = createStore<Record<string, ConversationState>>({});
    const rawAgentMessageBodies = new Map<string, string>();
    const rawAgentMessageHasMarkers = new Map<string, boolean>();
    const projectedSourceByStored = new WeakMap<AgentMessage, AgentMessage>();
    const deferredBackgroundDeltas = new Map<string, CoalescedDelta[]>();
    const notedDeferredMessages = new Map<string, true>();
    const trimmedDeferredAgents = new Set<string>();
    const trimmedWhileHiddenAgents = new Set<string>();
    const recentLoadedAgents = new Set<string>();
    const watchedAgentCounts = new Map<string, number>();

    function isWatchedAgent(agentId: string): boolean {
      return (watchedAgentCounts.get(agentId) ?? 0) > 0;
    }

    function watchConversation(agentId: string): () => void {
      watchedAgentCounts.set(agentId, (watchedAgentCounts.get(agentId) ?? 0) + 1);
      if (deferredBackgroundDeltas.has(agentId)) flushConversationDeltas(agentId);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        const next = (watchedAgentCounts.get(agentId) ?? 0) - 1;
        if (next > 0) watchedAgentCounts.set(agentId, next);
        else watchedAgentCounts.delete(agentId);
      };
    }
    const liveText = createLiveText();
    const pageRevisions = new Map<string, number>();
    let queuedDeltas: ConversationDeltaEvent[] = [];
    let cancelDeltaFrame: (() => void) | undefined;

    function pruneRawAgentMessageBodies(agentId: string, messages: readonly AgentMessage[]): void {
      const prefix = `${agentId}\0`;
      const streamingIds = new Set<string>();
      for (const message of messages) {
        if (!message.streaming) continue;
        streamingIds.add(message.id);
        if (message.itemIds) {
          for (let index = 0; index < message.itemIds.length; index += 1) {
            if (message.itemStreaming?.[index]) {
              const itemId = message.itemIds[index];
              if (itemId) streamingIds.add(itemId);
            }
          }
        }
      }
      for (const map of [rawAgentMessageBodies, rawAgentMessageHasMarkers]) {
        for (const key of map.keys()) {
          if (!key.startsWith(prefix)) continue;
          const messageId = key.slice(prefix.length);
          if (!streamingIds.has(messageId)) map.delete(key);
        }
      }
    }

    function trimAgentConversationToLatestPage(agentId: string, conversation: ConversationState): void {
      if (trimToLatestPage(conversation)) pruneRawAgentMessageBodies(agentId, conversation.messages);
    }

    function trimOpenChatIfHidden(agentId: string, conversation: ConversationState): void {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") return;
      if (conversation.windowMode === "around" || (conversation.read?.unreadCount ?? 0) > 0) return;
      if (heldUnreadAgentChats.has(agentConversationKey(activeServerId(), agentId))) return;
      if (trimConversationToLimit(conversation, OPEN_CHAT_HARD_MESSAGE_CAP)) {
        trimmedWhileHiddenAgents.add(agentId);
        pruneRawAgentMessageBodies(agentId, conversation.messages);
      }
    }

    function touchLoadedConversation(agentId: string): void {
      recentLoadedAgents.delete(agentId);
      recentLoadedAgents.add(agentId);
      evictStaleConversations();
    }

    function evictStaleConversations(): void {
      if (recentLoadedAgents.size <= MAX_RETAINED_LOADED_CONVERSATIONS) return;
      const activeId = untrack(activeAgentId);
      const turns = untrack(activeTurns);
      const evicted: string[] = [];
      for (const candidateId of recentLoadedAgents) {
        if (recentLoadedAgents.size - evicted.length <= MAX_RETAINED_LOADED_CONVERSATIONS) break;
        if (
          candidateId === activeId ||
          isWatchedAgent(candidateId) ||
          turns[candidateId] ||
          pendingConversationSnapshots.has(candidateId) ||
          deferredBackgroundDeltas.has(candidateId)
        ) {
          continue;
        }
        const state = untrack(() => conversations[candidateId]);
        if (state?.loading || state?.olderLoading || (state?.read?.unreadCount ?? 0) > 0) continue;
        evicted.push(candidateId);
      }
      if (evicted.length === 0) return;
      for (const id of evicted) {
        recentLoadedAgents.delete(id);
        deleteAgentMessageBodies(rawAgentMessageBodies, id);
        deleteAgentMessageBodies(rawAgentMessageHasMarkers, id);
        deleteAgentMessageBodies(notedDeferredMessages, id);
        liveText.forget(id);
        pageRevisions.delete(id);
        pendingConversationSnapshots.delete(id);
        deferredBackgroundDeltas.delete(id);
        trimmedDeferredAgents.delete(id);
        trimmedWhileHiddenAgents.delete(id);
        idlePages.delete(id);
        runtimeReplyReads.delete(id);
        sentMessageReads.delete(id);
      }
      writeConversations((current) => {
        for (const id of evicted) {
          const existing = current[id];
          if (!existing) continue;
          if (existing.read === undefined && existing.recentReply !== true) {
            delete current[id];
            continue;
          }
          existing.messages = [];
          existing.loaded = false;
          delete existing.references;
          delete existing.missingReferences;
          delete existing.page;
          delete existing.windowMode;
          delete existing.revision;
          delete existing.loadError;
          delete existing.olderError;
        }
      });
    }

    createEffect(activeTurns, (current, previous) => {
      if (!previous) return;
      for (const [agentId, previousTurnId] of Object.entries(previous)) {
        if (previousTurnId && !current[agentId] && !deferredBackgroundDeltas.has(agentId)) {
          deleteAgentMessageBodies(rawAgentMessageBodies, agentId);
          deleteAgentMessageBodies(rawAgentMessageHasMarkers, agentId);
        }
      }
    });

    function keepStreamingBodies(read: ConversationSnapshot | ConversationPage): void {
      if (read.activeTurnId === null) {
        deleteAgentMessageBodies(rawAgentMessageBodies, read.agentId);
        deleteAgentMessageBodies(rawAgentMessageHasMarkers, read.agentId);
      }
      for (const message of read.messages) {
        const key = agentMessageKey(read.agentId, message.id);
        if (message.author !== "user" && message.status === "streaming") {
          rawAgentMessageBodies.set(key, message.text);
          rawAgentMessageHasMarkers.set(key, hasAgentMessageCitationMarker(message.text));
        } else {
          rawAgentMessageBodies.delete(key);
          rawAgentMessageHasMarkers.delete(key);
        }
      }
    }

    function setConversations(update: (current: Record<string, ConversationState>) => void): void {
      flushConversationDeltas();
      writeConversations(update);
    }

    function updateConversation(agentId: string, update: (conversation: ConversationState) => void): void {
      setConversations((current) => {
        current[agentId] ??= { messages: [] };
        update(current[agentId]);
      });
    }

    function latestPageSize(agentId: string, remote: boolean) {
      return remote && agentId !== activeAgentId() ? IDLE_PAGE_SIZE : LATEST_PAGE_SIZE;
    }

    function latestPageRevision(agentId: string): number {
      return pageRevisions.get(agentId) ?? -1;
    }

    const unreadReplies = createMemo(() =>
      Object.fromEntries(
        Object.entries(conversations).map(([id, conversation]) => [id, conversation.read?.unreadCount ?? 0]),
      ),
    );
    const agentUnreadReplies = createMemo(() => {
      const counts = { ...unreadReplies() };
      for (const [id, count] of Object.entries(agentTasks.unreadTotals())) counts[id] = (counts[id] ?? 0) + count;
      return counts;
    });
    const recentReplies = createMemo(() =>
      Object.fromEntries(
        Object.entries(conversations).map(([id, conversation]) => [id, conversation.recentReply === true]),
      ),
    );

    const pendingConversationSnapshots = new Map<string, ConversationSnapshot>();
    const agentChatsRetriedOnOpen = new Set<string>();
    const agentChatsReadOnReturn = new Set<string>();
    const conversationPageRequests = new Map<string, number>();
    const conversationReadOperations = new Map<string, Promise<void>>();
    const heldUnreadAgentChats = new Set<string>();

    const runtimeReplyReads: MissingMessageReads = new Map();
    const sentMessageReads: MissingMessageReads = new Map();
    let runtimeRepliesToCheck: AgentRuntimeSnapshot["latestMessages"] = [];
    let cancelConversationFrame: (() => void) | undefined;
    let cancelRuntimeReplyFrame: (() => void) | undefined;

    function ownChatAttentionKey(agentId: string): string {
      const agent = agentList().find((candidate) => candidate.id === agentId);
      return attentionKey(agentId, agent?.threadId ?? null);
    }

    const activeMessages = createMemo(() => {
      const agent = activeAgent();
      if (!agent) return [];
      const prompt = pendingPrompts()[attentionKey(agent.id, agent.threadId)];
      const requestKey = prompt?.type === "prompt" ? promptRequestKey(prompt.turnId, prompt.requestId) : null;
      const messages = (conversations[agent.id]?.messages ?? []).filter(
        (message) =>
          message.questionPrompt?.resolution !== null &&
          (!requestKey || messagePromptRequestKey(message) !== requestKey),
      );
      return [...messages, ...(uiErrors()[agentConversationKey(activeServerId(), agent.id)] ?? [])];
    });

    const lastRemoteReturnRefreshAt = new Map<string, number>();

    function refreshOpenRemoteChatOnReturn(): void {
      const server = activeServer();
      const agentId = activeAgentId();
      if (server?.kind !== "remote" || server.state !== "online" || !agentId || !isAgentChatOpen(agentId)) return;
      if (document.visibilityState !== "visible" || conversations[agentId]?.loaded !== true) return;
      const serverId = activeServerId();
      const trackingKey = agentConversationKey(serverId, agentId);
      const now = Date.now();
      if (now - (lastRemoteReturnRefreshAt.get(trackingKey) ?? 0) < REMOTE_RETURN_REFRESH_INTERVAL_MS) return;
      lastRemoteReturnRefreshAt.set(trackingKey, now);
      const pageRequest = conversationPageRequests.get(agentId) ?? 0;
      const readAtStart = conversations[agentId]?.read;
      const limit = latestPageSize(agentId, true);
      void conversationPort()
        .agent.readConversationPage({ agentId, anchor: { type: "latest" }, limit }, serverId)
        .then((page) => {
          if (!scopeIsCurrent() || conversationPageRequests.get(agentId) !== pageRequest) return;
          const { readState, ...pageWithoutReadState } = page;
          const readUnchanged = conversations[agentId]?.read === readAtStart;
          if (!applyConversationPage(readState && readUnchanged ? page : pageWithoutReadState, "latest", "latest"))
            return;
          updateConversation(agentId, (conversation) => {
            conversation.loadError = null;
          });
        })
        .catch(() => undefined);
    }

    function refreshOpenRemoteChatWhenVisible(): void {
      if (document.visibilityState === "visible") refreshOpenRemoteChatOnReturn();
    }

    createEffect(appFocused, (focused, previous) => {
      if (focused && previous === false) untrack(refreshOpenRemoteChatOnReturn);
    });

    createEffect(
      () => ({
        agentId: activeAgentId(),
        agentPhase: agentStatus().phase,
        openRevision: agentChatOpenRevision(),
        serverState: activeServer()?.state,
        sequence: activeServer()?.connectionSequence,
      }),
      (next, previous) => {
        if (
          previous &&
          next.agentId === previous.agentId &&
          next.agentPhase === previous.agentPhase &&
          next.openRevision === previous.openRevision &&
          next.serverState === previous.serverState &&
          next.sequence === previous.sequence
        ) {
          return;
        }
        const { agentId } = next;
        if (!agentId) return;
        const serverId = untrack(activeServerId);
        const trackingKey = agentConversationKey(serverId, agentId);
        const returned =
          agentChatsReadOnReturn.delete(trackingKey) &&
          previous?.agentId === agentId &&
          previous.serverState === next.serverState &&
          previous.sequence === next.sequence;
        const pageRequest = (conversationPageRequests.get(agentId) ?? 0) + 1;
        conversationPageRequests.set(agentId, pageRequest);
        const server = untrack(activeServer);
        if (server?.kind === "remote" && server.state !== "online") return;
        consumeIdlePage(agentId);
        flushDeferredBackgroundDeltas(agentId);
        touchLoadedConversation(agentId);
        updateConversation(agentId, (conversation) => {
          conversation.loading = true;
          conversation.loadError = null;
        });
        const opening =
          explicitlyOpenedAgentChatId() === agentId &&
          document.visibilityState === "visible" &&
          previous?.openRevision !== next.openRevision;
        const limit = untrack(() => latestPageSize(agentId, server?.kind === "remote"));
        const latest = { agentId, anchor: { type: "latest" as const }, limit };
        const input = opening ? { ...latest, openingChat: true as const } : latest;
        void conversationPort()
          .agent.readConversationPage(input, serverId)
          .then((page) => {
            if (!scopeIsCurrent() || conversationPageRequests.get(agentId) !== pageRequest) return;
            updateConversation(agentId, (conversation) => {
              conversation.loading = false;
            });
            const keepsLoaded = returned && conversations[agentId]?.windowMode !== "around";
            const pageApplied = applyConversationPage(page, keepsLoaded ? "latest" : "replace", "latest");
            if (!pageApplied) {
              if (agentChatsToMarkRead.has(trackingKey)) {
                if (!agentChatsRetriedOnOpen.has(agentId)) {
                  agentChatsRetriedOnOpen.add(agentId);
                  if (returned) agentChatsReadOnReturn.add(trackingKey);
                  setAgentChatOpenRevision((current) => current + 1);
                } else {
                  agentChatsToMarkRead.delete(trackingKey);
                  markLatestVisibleAgentMessageRead(agentId, serverId);
                }
              }
              return;
            }
            agentChatsRetriedOnOpen.delete(agentId);
            const markReadOnOpen = agentChatsToMarkRead.delete(trackingKey);
            if (markReadOnOpen && (page.readState?.unreadCount ?? 0) > 0) {
              void markAgentMessagesRead(agentId, page.messages.at(-1)?.id ?? null, serverId).catch((error) =>
                reportAutomaticReadFailure(agentId, error, serverId),
              );
            } else if (
              agentChatsToRetryRead.has(trackingKey) &&
              (page.readState?.unreadCount ?? 0) > 0 &&
              isAgentChatReadable(agentId)
            ) {
              const latestIncomingMessage = latestIncomingConversationMessage(page.messages);
              if (latestIncomingMessage) autoMarkAgentMessageRead(agentId, latestIncomingMessage.id);
            }
          })
          .catch(() => {
            if (!scopeIsCurrent() || conversationPageRequests.get(agentId) !== pageRequest) return;
            updateConversation(agentId, (conversation) => {
              conversation.loading = false;
              conversation.loadError = currentText().t("server.connection.conversationFailed");
            });
            if (agentChatsToMarkRead.delete(trackingKey)) markLatestVisibleAgentMessageRead(agentId, serverId);
          });
      },
    );

    function prefetchedPageIsCurrent(page: ConversationPage): boolean {
      const conversation = conversations[page.agentId];
      if (conversation?.loaded) return false;
      const pageMessageIds = new Set(page.messages.map((message) => message.id));
      if (conversation?.messages.some((message) => !pageMessageIds.has(message.id))) return false;
      const pageTurnId = completedTurnByAgent.get(page.agentId) === page.activeTurnId ? null : page.activeTurnId;
      if ((activeTurns()[page.agentId] ?? null) !== pageTurnId) return false;
      const read = conversation?.read;
      return (
        !read ||
        !page.readState ||
        (read.unreadCount === page.readState.unreadCount &&
          read.firstUnreadMessageId === page.readState.firstUnreadMessageId)
      );
    }

    const idleChatPlan = createMemo<IdleChatPlan | null>((previous) => {
      const remote = activeServer();
      const account = signedInAccount();
      const current = activeAgentId();
      if (
        remote?.kind !== "remote" ||
        remote.state !== "online" ||
        !account ||
        !current ||
        !conversations[current]?.loaded
      )
        return null;
      const agents = agentList().map(({ id }) => id);
      if (
        previous &&
        previous.account === account &&
        previous.current === current &&
        previous.serverId === remote.id &&
        previous.agents.length === agents.length &&
        agents.every((id, i) => previous.agents[i] === id)
      )
        return previous;
      return { serverId: remote.id, account, current, agents };
    });

    createEffect(idleChatPlan, (plan) => {
      if (!plan?.agents.length || typeof window.requestIdleCallback !== "function") return;
      const { serverId, agents, current } = plan;
      const loaded = (id: string) => untrack(() => conversations[id]?.loaded);
      const available = new Set(agents);
      for (const id of idlePages.keys()) {
        if (loaded(id) || !available.has(id)) idlePages.delete(id);
      }
      const queue: string[] = [];
      for (const id of available) {
        if (queue.length + idlePages.size >= MAX_IDLE_CHAT_PAGES) break;
        if (current !== id && !idlePages.has(id) && !loaded(id)) queue.push(id);
      }
      const pending = queue.values();
      let timer: number | null = null;
      let startTimer: ReturnType<typeof setTimeout> | undefined;
      let active = true;
      function schedulePage(): void {
        if (!active) return;
        const agent = pending.next();
        if (agent.done) return;
        timer = window.requestIdleCallback(() => {
          timer = null;
          if (active) void loadPage(agent.value);
        });
      }
      async function loadPage(agentId: string): Promise<void> {
        const generation = conversationPageRequests.get(agentId);
        try {
          const page = await conversationPort().agent.readConversationPage(
            {
              agentId,
              anchor: { type: "latest" },
              limit: IDLE_PAGE_SIZE,
            },
            serverId,
          );
          if (!active || !scopeIsCurrent() || generation !== conversationPageRequests.get(agentId) || loaded(agentId))
            return;
          idlePages.set(agentId, page);
        } catch {
          return;
        } finally {
          schedulePage();
        }
      }
      startTimer = setTimeout(() => {
        startTimer = undefined;
        schedulePage();
      }, 1500);
      return () => {
        active = false;
        clearTimeout(startTimer);
        if (timer !== null) window.cancelIdleCallback(timer);
      };
    });

    function initializeConversation(agentId: string): void {
      updateConversation(agentId, (conversation) => {
        conversation.loaded = true;
      });
    }

    function removeConversation(agentId: string): void {
      setConversations((current) => {
        delete current[agentId];
      });
      recentLoadedAgents.delete(agentId);
      deferredBackgroundDeltas.delete(agentId);
      deleteAgentMessageBodies(notedDeferredMessages, agentId);
      trimmedDeferredAgents.delete(agentId);
      trimmedWhileHiddenAgents.delete(agentId);
      deleteAgentMessageBodies(rawAgentMessageBodies, agentId);
      deleteAgentMessageBodies(rawAgentMessageHasMarkers, agentId);
      liveText.forget(agentId);
      pageRevisions.delete(agentId);
      pendingConversationSnapshots.delete(agentId);
      conversationPageRequests.delete(agentId);
      idlePages.delete(agentId);
      agentChatsRetriedOnOpen.delete(agentId);
      runtimeReplyReads.delete(agentId);
      sentMessageReads.delete(agentId);
    }

    function applyRuntimeMessages(messages: AgentRuntimeSnapshot["latestMessages"]): void {
      runtimeRepliesToCheck = messages;
      cancelRuntimeReplyFrame ??= onNextFrame(readMissingRuntimeReplies);
    }

    function readMissingRuntimeReplies(): void {
      cancelRuntimeReplyFrame = undefined;
      applyPendingConversations();
      const replies = runtimeRepliesToCheck;
      runtimeRepliesToCheck = [];
      for (const reply of replies) void readMissingMessages(reply.agentId, [reply.id], runtimeReplyReads);
    }

    function readMissingSentMessages(
      agentId: string,
      messageIds: readonly string[],
      sentSince: number,
    ): Promise<readonly string[]> {
      return readMissingMessages(agentId, messageIds, sentMessageReads, sentSince);
    }

    function readMissingMessages(
      agentId: string,
      messageIds: readonly string[],
      reads: MissingMessageReads,
      sentSince?: number,
    ): Promise<readonly string[]> {
      const conversation = conversations[agentId];
      if (conversation?.loaded !== true || conversation.windowMode === "around") return Promise.resolve([]);
      const loadedIds = new Set(conversation.messages.map((message) => message.id));
      const missing = messageIds.filter((messageId) => !loadedIds.has(messageId));
      if (missing.length === 0) return Promise.resolve([]);
      const key = missing.join("\n");
      const tried = reads.get(agentId);
      const attempts = tried?.messageId === key ? tried.attempts : 0;
      if (tried?.reading) return tried.reading;
      if (attempts >= RUNTIME_REPLY_READ_ATTEMPTS) return Promise.resolve([]);
      return readLatestPageFor(agentId, missing, attempts, reads, sentSince);
    }

    function readLatestPageFor(
      agentId: string,
      messageIds: readonly string[],
      attempts: number,
      reads: MissingMessageReads,
      sentSince: number | undefined,
    ): Promise<readonly string[]> {
      const messageId = messageIds.join("\n");
      const server = activeServer();
      if (server?.kind === "remote" && server.state !== "online") return Promise.resolve([]);
      const serverId = activeServerId();
      const request = conversationPageRequests.get(agentId) ?? 0;
      const finish = (failed: boolean) => {
        if (reads.get(agentId)?.messageId !== messageId) return;
        reads.set(agentId, { messageId, attempts: failed ? attempts + 1 : attempts, reading: null });
      };
      const reading = conversationPort()
        .agent.readConversationPage(
          { agentId, anchor: { type: "latest" }, limit: latestPageSize(agentId, server?.kind === "remote") },
          serverId,
        )
        .then((page) => {
          if (!scopeIsCurrent() || conversationPageRequests.get(agentId) !== request) {
            finish(false);
            return [];
          }
          const pageIds = new Set(page.messages.map((message) => message.id));
          const applied = messageIds.some((id) => pageIds.has(id)) && applyConversationPage(page, "latest", "latest");
          if (applied && agentId !== activeAgentId()) pruneInactiveAgentHistory(agentId);
          finish(!applied);
          return sentSince === undefined ? [] : absentSentMessageIds(page, messageIds, sentSince);
        })
        .catch(() => {
          finish(true);
          return [];
        });
      reads.set(agentId, { messageId, attempts, reading });
      return reading;
    }

    function applyConversationReads(reads: Record<string, ConversationReadState>): void {
      setConversations((current) => {
        for (const [agentId, conversation] of Object.entries(current)) {
          const read = reads[agentId];
          if (read === undefined) delete conversation.read;
          else conversation.read = read;
        }
        for (const [agentId, read] of Object.entries(reads)) {
          current[agentId] ??= { messages: [] };
          current[agentId].read = read;
        }
      });
    }

    function applyConversationReadState(agentId: string, state: ConversationReadState): void {
      updateConversation(agentId, (conversation) => {
        conversation.read = state;
      });
    }

    function requestConversationRead(agentId: string, explicit = false): void {
      const trackingKey = agentConversationKey(activeServerId(), agentId);
      if (explicit) heldUnreadAgentChats.delete(trackingKey);
      else if (heldUnreadAgentChats.has(trackingKey)) return;
      if (explicit) autoReadAgentMessages.delete(trackingKey);
      if (explicit) agentChatsReadOnReturn.delete(trackingKey);
      else agentChatsReadOnReturn.add(trackingKey);
      agentChatsToMarkRead.add(trackingKey);
      agentChatsRetriedOnOpen.delete(agentId);
      setAgentChatOpenRevision((current) => current + 1);
    }

    function clearRecentReplies(): void {
      setConversations((current) => {
        for (const conversation of Object.values(current)) conversation.recentReply = false;
      });
    }

    function scheduleConversation(snapshot: ConversationSnapshot) {
      flushConversationDeltas();
      const agentId = snapshot.agentId;
      const appliedRevision = conversations[agentId]?.revision ?? -1;
      const pending = pendingConversationSnapshots.get(agentId);
      const pendingRevision = pending?.revision ?? -1;
      if (snapshot.revision < Math.max(appliedRevision, pendingRevision)) return;
      discardStaleDeferredDeltas(agentId, snapshot.revision);
      keepStreamingBodies(snapshot);
      pendingConversationSnapshots.set(agentId, snapshot);
      cancelConversationFrame ??= onNextFrame(applyPendingConversations);
    }

    function applyPendingConversations(): void {
      cancelConversationFrame?.();
      cancelConversationFrame = undefined;
      flushConversationDeltas();
      const snapshots = [...pendingConversationSnapshots.values()];
      pendingConversationSnapshots.clear();
      for (const pendingSnapshot of snapshots) {
        applyConversation(pendingSnapshot, isAgentChatReadable(pendingSnapshot.agentId));
      }
    }

    function isAgentChatOpen(agentId: string): boolean {
      return (
        !agentSetupPage() &&
        !activeDirectMemberId() &&
        !channels.state.selectedId &&
        !windowPage.conversationCovered() &&
        activeAgent()?.id === agentId
      );
    }

    function isAgentChatReadable(agentId: string): boolean {
      return (
        appFocused() &&
        isAgentChatOpen(agentId) &&
        !heldUnreadAgentChats.has(agentConversationKey(activeServerId(), agentId))
      );
    }

    function markLatestVisibleAgentMessageRead(agentId: string, serverId: string): void {
      flushConversationDeltas(agentId);
      const latestMessageId = latestVisibleAgentMessageId(conversations[agentId]?.messages);
      if (!latestMessageId) return;
      if (autoReadAgentMessages.get(agentConversationKey(serverId, agentId))?.messageId === latestMessageId) return;
      void markAgentMessagesRead(agentId, latestMessageId, serverId).catch((error) =>
        reportAutomaticReadFailure(agentId, error, serverId),
      );
    }

    function reportAutomaticReadFailure(agentId: string, error: unknown, serverId: string): void {
      if (isConnectionDrop(error)) {
        agentChatsToRetryRead.add(agentConversationKey(serverId, agentId));
        return;
      }
      appendUiError(agentId, error, currentText().t("chat.errorStatus.readState"), serverId);
    }

    function refreshAgentReadStateAfterFailure(
      agentId: string,
      messageId: string,
      serverId: string,
      minimumRevision: number,
      fallbackState: ConversationReadState | null,
    ): void {
      flushConversationDeltas();
      const trackingKey = agentConversationKey(serverId, agentId);
      const conversationAtStart = conversations[agentId];
      const applyFallback = () => {
        if (!scopeIsCurrent() || autoReadAgentMessages.has(trackingKey) || !fallbackState) return;
        const latest = conversations[agentId]?.read;
        if (latest?.unreadCount === 0 && latest.throughMessageId === messageId) {
          applyConversationReadState(agentId, fallbackState);
        }
      };
      void conversationPort()
        .agent.readConversationPage({ agentId, anchor: { type: "latest" }, limit: 1 }, serverId)
        .then((page) => {
          if (
            !scopeIsCurrent() ||
            conversations[agentId] !== conversationAtStart ||
            autoReadAgentMessages.has(trackingKey) ||
            page.revision < minimumRevision ||
            !page.readState
          ) {
            applyFallback();
            return;
          }
          applyConversationReadState(agentId, page.readState);
        })
        .catch(applyFallback);
    }

    function autoMarkAgentMessageRead(agentId: string, messageId: string, optimisticallyClearUnread = false): void {
      flushConversationDeltas();
      const serverId = activeServerId();
      const trackingKey = agentConversationKey(serverId, agentId);
      if (heldUnreadAgentChats.has(trackingKey)) return;
      const trackedMessageId = autoReadAgentMessages.get(trackingKey)?.messageId;
      if (
        trackedMessageId &&
        liveText.keepsMessage(agentId, trackedMessageId) &&
        !liveText.keepsMessage(agentId, messageId)
      )
        return;
      const decision = decideAgentAutoRead({
        messageId,
        current: conversations[agentId]?.read,
        tracked: autoReadAgentMessages.get(trackingKey),
        optimisticallyClearUnread,
        explicitlyOpened: explicitlyOpenedAgentChatId() === agentId,
        retryingRead: agentChatsToRetryRead.has(trackingKey),
      });
      if (decision.kind === "deferred") return;
      if (decision.kind === "retained") {
        if (decision.state) applyConversationReadState(agentId, decision.state);
        return;
      }
      agentChatsToRetryRead.delete(trackingKey);
      const optimisticState = decision.optimisticState;
      autoReadAgentMessages.set(trackingKey, { messageId, status: "pending", optimisticState });
      if (optimisticState) applyConversationReadState(agentId, optimisticState);
      void markAgentMessagesRead(agentId, messageId, serverId, (state) => {
        if (autoReadAgentMessages.get(trackingKey)?.messageId !== messageId) return;
        autoReadAgentMessages.set(trackingKey, { messageId, status: "succeeded", state });
      }).catch((error) => {
        if (autoReadAgentMessages.get(trackingKey)?.messageId !== messageId) return;
        autoReadAgentMessages.delete(trackingKey);
        agentChatsToRetryRead.add(trackingKey);
        if (!scopeIsCurrent()) return;
        refreshAgentReadStateAfterFailure(
          agentId,
          messageId,
          serverId,
          conversations[agentId]?.revision ?? -1,
          decision.rollbackState,
        );
        reportAutomaticReadFailure(agentId, error, serverId);
      });
    }

    function hasDeferredBackgroundMessage(agentId: string, messageId: string): boolean {
      const deferred = deferredBackgroundDeltas.get(agentId);
      return deferred?.some((entry) => entry.event.messageId === messageId) === true;
    }

    function hasStoredMessage(agentId: string, messageId: string): boolean {
      const messages = conversations[agentId]?.messages;
      return (
        messages?.some((message) => message.id === messageId || message.itemIds?.includes(messageId) === true) === true
      );
    }

    function discardStaleDeferredDeltas(agentId: string, throughRevision: number): void {
      const deferred = deferredBackgroundDeltas.get(agentId);
      if (!deferred) return;
      const remaining: CoalescedDelta[] = [];
      for (const entry of deferred) {
        const trimmed = trimCoalescedDeltaThrough(entry, throughRevision);
        if (trimmed.kept) remaining.push(trimmed.kept);
        else notedDeferredMessages.delete(agentMessageKey(agentId, entry.event.messageId));
      }
      if (remaining.length === 0) {
        deferredBackgroundDeltas.delete(agentId);
        trimmedDeferredAgents.delete(agentId);
        deleteAgentMessageBodies(notedDeferredMessages, agentId);
      } else {
        deferredBackgroundDeltas.set(agentId, remaining);
      }
    }

    function flushDeferredBackgroundDeltas(agentId: string): void {
      const deferred = deferredBackgroundDeltas.get(agentId);
      const overflowed = trimmedDeferredAgents.delete(agentId);
      if (!deferred || deferred.length === 0) return;
      deferredBackgroundDeltas.delete(agentId);
      const floorRevision = Math.max(
        conversations[agentId]?.revision ?? -1,
        pendingConversationSnapshots.get(agentId)?.revision ?? -1,
      );
      const sliced: ConversationDeltaEvent[] = [];
      for (const entry of deferred) {
        const next = sliceCoalescedDeltaAfter(entry, floorRevision);
        if (next) sliced.push(next);
        else notedDeferredMessages.delete(agentMessageKey(agentId, entry.event.messageId));
      }
      const merged = joinConsecutiveDeltas(
        sliced,
        deltaApplies,
        (event) => event.agentId,
        (previous, event) => previous.agentId === event.agentId && previous.messageId === event.messageId,
      );
      for (const event of merged) applyDeltaNow(event);
      deleteAgentMessageBodies(notedDeferredMessages, agentId);
      if (overflowed) {
        updateConversation(agentId, (conversation) => {
          conversation.page = { hasOlder: true, olderCursor: null };
        });
      }
    }

    function applyConversationDelta(event: ConversationDeltaEvent) {
      const inactive = event.agentId !== activeAgentId();
      const deferBackground =
        inactive &&
        !isWatchedAgent(event.agentId) &&
        ((typeof document !== "undefined" && document.visibilityState === "hidden") ||
          conversations[event.agentId]?.loaded !== true);
      const firstDelta =
        !liveText.keepsMessage(event.agentId, event.messageId) &&
        !hasDeferredBackgroundMessage(event.agentId, event.messageId);
      if (!liveText.keep(event, { inactive })) return;
      if (deferBackground) {
        if (firstDelta && event.itemType !== "commentary" && !hasStoredMessage(event.agentId, event.messageId)) {
          noteAgentMessageArrived(event.agentId, event.messageId);
          notedDeferredMessages.set(agentMessageKey(event.agentId, event.messageId), true);
        }
        let deferred = deferredBackgroundDeltas.get(event.agentId);
        if (!deferred) {
          deferred = [];
          deferredBackgroundDeltas.set(event.agentId, deferred);
        }
        appendCoalescedDeltaEntry(deferred, event);
        if (deferred.length > DEFERRED_BACKGROUND_MESSAGE_LIMIT) {
          for (const dropped of deferred.splice(0, deferred.length - LATEST_PAGE_SIZE)) {
            notedDeferredMessages.delete(agentMessageKey(event.agentId, dropped.event.messageId));
          }
          trimmedDeferredAgents.add(event.agentId);
        }
        return;
      }
      if (firstDelta && event.itemType !== "commentary" && isOutsideWindow(event))
        noteAgentMessageArrived(event.agentId, event.messageId);
      if (deferredBackgroundDeltas.has(event.agentId)) flushConversationDeltas(event.agentId);
      queuedDeltas.push(event);
      cancelDeltaFrame ??= onNextFrame(() => flushConversationDeltas());
    }

    function isOutsideWindow(event: ConversationDeltaEvent): boolean {
      const conversation = conversations[event.agentId];
      return (
        conversation?.windowMode === "around" &&
        !conversation.messages.some(
          (message) => message.id === event.messageId || message.itemIds?.includes(event.messageId),
        )
      );
    }

    function noteAgentMessageArrived(agentId: string, messageId: string): void {
      const readState = conversations[agentId]?.read;
      if (isAgentChatReadable(agentId)) {
        autoMarkAgentMessageRead(agentId, messageId);
      } else if (readState) {
        applyConversationReadState(agentId, withUnreadMessages(readState, [messageId]));
      }
    }

    function deltaApplies(event: ConversationDeltaEvent): boolean {
      if (event.revision <= (conversations[event.agentId]?.revision ?? -1)) return false;
      const pendingSnapshot = pendingConversationSnapshots.get(event.agentId);
      return !pendingSnapshot || event.revision > pendingSnapshot.revision;
    }

    function flushConversationDeltas(agentId?: string): void {
      cancelDeltaFrame?.();
      cancelDeltaFrame = undefined;
      if (queuedDeltas.length > 0) {
        const events = queuedDeltas;
        queuedDeltas = [];
        const merged = joinConsecutiveDeltas(
          events,
          deltaApplies,
          (event) => event.agentId,
          (previous, event) => previous.agentId === event.agentId && previous.messageId === event.messageId,
        );
        for (const event of merged) applyDeltaNow(event);
      }
      if (typeof agentId === "string") flushDeferredBackgroundDeltas(agentId);
    }

    function applyDeltaNow(event: ConversationDeltaEvent) {
      rendererPerfCount("conversation.applyDelta");
      if (event.revision <= (conversations[event.agentId]?.revision ?? -1)) return;
      const pendingSnapshot = pendingConversationSnapshots.get(event.agentId);
      if (pendingSnapshot) {
        if (event.revision <= pendingSnapshot.revision) return;
        pendingConversationSnapshots.delete(event.agentId);
        applyConversation(pendingSnapshot, isAgentChatReadable(event.agentId));
      }
      if (isOutsideWindow(event)) return;
      const messageKey = agentMessageKey(event.agentId, event.messageId);
      const animate = conversations[event.agentId]?.loaded === true;
      let appended = false;
      updateConversation(event.agentId, (conversation) => {
        conversation.revision = event.revision;
        if (conversation.loaded !== true) conversation.loaded = true;
        const messages = conversation.messages;
        const existing = messages.findLast((message) => message.id === event.messageId);
        const thinking = existing
          ? undefined
          : messages.find((message) => message.kind === "thinking" && message.itemIds?.includes(event.messageId));
        const thinkingItemIndex = thinking?.itemIds?.indexOf(event.messageId) ?? -1;
        const storedBody =
          existing?.body ?? (thinkingItemIndex >= 0 ? thinking?.items?.[thinkingItemIndex] : undefined);
        const storedRaw = rawAgentMessageBodies.get(messageKey);
        const previousRaw = storedRaw ?? storedBody ?? "";
        const previousCleaned = storedBody ?? (storedRaw === undefined ? "" : cleanAgentMessageText(storedRaw));
        const previousHadMarker =
          rawAgentMessageHasMarkers.get(messageKey) ?? hasAgentMessageCitationMarker(previousRaw);
        const cleanedResult = appendCleanAgentMessageDelta(
          previousRaw,
          previousCleaned,
          event.delta,
          previousHadMarker,
        );
        rawAgentMessageBodies.set(messageKey, cleanedResult.raw);
        rawAgentMessageHasMarkers.set(messageKey, cleanedResult.hasMarker);
        const cleanedBody = cleanedResult.cleaned;
        rendererPerfCount(
          "conversation.cleanTextChars",
          cleanedResult.hasMarker ? cleanedResult.raw.length : event.delta.length,
        );
        const foldCommentary = (baseMessages: typeof messages, replaceMessages: boolean) => {
          const turnThinking = baseMessages.findLast(
            (candidate) => candidate.kind === "thinking" && candidate.turnId === event.turnId,
          );
          if (turnThinking) {
            const existingItems = turnThinking.items ?? [];
            projectedSourceByStored.delete(turnThinking);
            updateStored(turnThinking, {
              ...turnThinking,
              streaming: true,
              items: [...existingItems, cleanedBody],
              itemIds: [...(turnThinking.itemIds ?? []), event.messageId],
              itemCreatedAt: [...(turnThinking.itemCreatedAt ?? []), event.createdAt],
              itemStreaming: [...existingItems.map((_, index) => turnThinking.itemStreaming?.[index] ?? false), true],
            });
            if (replaceMessages) conversation.messages = baseMessages;
          } else {
            const thinkingMessage = createStoredMessage({
              id: `thinking:${event.turnId}`,
              turnId: event.turnId,
              author: "agent",
              body: "",
              time: formatMessageTime(event.createdAt),
              createdAt: event.createdAt,
              streaming: true,
              itemType: "commentary",
              kind: "thinking",
              items: [cleanedBody],
              itemIds: [event.messageId],
              itemCreatedAt: [event.createdAt],
              itemStreaming: [true],
              animate,
            });
            conversation.messages = [...baseMessages, thinkingMessage];
          }
          if (event.agentId !== activeAgentId()) trimAgentConversationToLatestPage(event.agentId, conversation);
          else trimOpenChatIfHidden(event.agentId, conversation);
        };
        if (existing) {
          if (event.itemType === "commentary") {
            foldCommentary(
              messages.filter((message) => message !== existing),
              true,
            );
            return;
          }
          projectedSourceByStored.delete(existing);
          updateStored(existing, {
            ...existing,
            body: cleanedBody,
            streaming: true,
            ...(event.itemType !== undefined && existing.itemType === undefined ? { itemType: event.itemType } : {}),
          });
          return;
        }
        if (thinking && thinkingItemIndex >= 0) {
          const items = [...(thinking.items ?? [])];
          items[thinkingItemIndex] = cleanedBody;
          const itemStreaming = items.map((_, index) =>
            index === thinkingItemIndex ? true : (thinking.itemStreaming?.[index] ?? false),
          );
          projectedSourceByStored.delete(thinking);
          updateStored(thinking, { ...thinking, items, itemStreaming, streaming: true });
          return;
        }
        if (event.itemType === "commentary") {
          foldCommentary(messages, false);
          return;
        }
        const message = createStoredMessage({
          id: event.messageId,
          turnId: event.turnId,
          author: "agent",
          body: cleanedBody,
          time: formatMessageTime(event.createdAt),
          createdAt: event.createdAt,
          streaming: true,
          ...(event.itemType === undefined ? {} : { itemType: event.itemType }),
          animate,
          kind: "text",
        });
        appended = true;
        conversation.messages = [...messages, message];
        if (event.agentId !== activeAgentId()) trimAgentConversationToLatestPage(event.agentId, conversation);
      });
      if (appended) {
        const alreadyNoted = notedDeferredMessages.delete(messageKey);
        if (!alreadyNoted) noteAgentMessageArrived(event.agentId, event.messageId);
        else if (isAgentChatReadable(event.agentId)) autoMarkAgentMessageRead(event.agentId, event.messageId);
      }
    }

    function applyConversation(snapshot: ConversationSnapshot, markNewMessagesRead = false) {
      const agentId = snapshot.agentId;
      if (snapshot.revision < (conversations[agentId]?.revision ?? -1)) return;
      discardStaleDeferredDeltas(agentId, snapshot.revision);
      pageRevisions.set(agentId, Math.max(latestPageRevision(agentId), snapshot.revision));
      liveText.releaseThrough(agentId, snapshot.revision);
      const initialLoad = conversations[agentId]?.loaded !== true;
      const inactive = agentId !== activeAgentId();
      const windowMode = conversations[agentId]?.windowMode ?? "latest";
      const cappedSourceMessages =
        inactive && windowMode === "latest" && snapshot.messages.length > INACTIVE_SNAPSHOT_TAIL
          ? snapshot.messages.slice(-INACTIVE_SNAPSHOT_TAIL)
          : snapshot.messages;
      const inactiveSelection =
        inactive && windowMode === "latest"
          ? selectInactiveLatestTail(cappedSourceMessages, LATEST_PAGE_SIZE)
          : { tail: cappedSourceMessages, extraReferences: [], trimmed: false };
      const sourceMessages = inactiveSelection.tail;
      const activeTurnId = completedTurnByAgent.get(agentId) === snapshot.activeTurnId ? null : snapshot.activeTurnId;
      updateConversation(agentId, (conversation) => {
        conversation.revision = snapshot.revision;
        conversation.loaded = true;
        const previous = conversation.messages;
        const previousById = new Map(previous.map((message) => [message.id, message]));
        const allMappedMessages = toAgentMessages(sourceMessages, snapshot.agentId);
        const mappedMessages = retainThinkingMessages(
          previous,
          windowedSnapshotMessages(previous, allMappedMessages, {
            mode: windowMode,
            capped:
              snapshot.messages.length >= CONVERSATION_SNAPSHOT_MESSAGE_LIMIT || conversation.page?.hasOlder === true,
          }),
          activeTurnId,
        );
        const next = mappedMessages.map((mapped) => {
          const existing = previousById.get(mapped.id);
          if (!existing) {
            const stored = createStoredMessage({ ...mapped, animate: !initialLoad });
            projectedSourceByStored.set(stored, mapped);
            return stored;
          }
          if (projectedSourceByStored.get(existing) === mapped) return existing;
          if (!agentMessagesEqual(existing, mapped))
            updateStored(existing, existing.animate === undefined ? mapped : { ...mapped, animate: existing.animate });
          projectedSourceByStored.set(existing, mapped);
          return existing;
        });
        if (previous.length === next.length && previous.every((message, index) => message === next[index])) {
          if (!inactive) trimOpenChatIfHidden(agentId, conversation);
          return;
        }
        conversation.messages = next;
        if (!inactive) {
          trimOpenChatIfHidden(agentId, conversation);
          return;
        }
        if (inactiveSelection.trimmed) {
          const extraById = new Map(
            inactiveSelection.extraReferences.map((original) => [
              original.id,
              toAgentMessage(original, snapshot.agentId),
            ]),
          );
          const references: Record<string, AgentMessage> = {};
          for (const message of conversation.messages) {
            const originalId = message.replyToMessageId;
            const original = originalId
              ? (extraById.get(originalId) ?? conversation.references?.[originalId])
              : undefined;
            if (originalId && original) references[originalId] = original;
          }
          conversation.references = references;
        }
        trimAgentConversationToLatestPage(agentId, conversation);
        if (cappedSourceMessages !== snapshot.messages || inactiveSelection.trimmed) {
          conversation.page = { hasOlder: true, olderCursor: null };
        }
      });
      touchLoadedConversation(agentId);
      const presentedRequestKey = presentedPromptResolutions()[agentId];
      const promptKey = ownChatAttentionKey(agentId);
      const pendingPrompt = pendingPrompts()[promptKey];
      const pendingRequestKey =
        pendingPrompt?.type === "prompt" ? promptRequestKey(pendingPrompt.turnId, pendingPrompt.requestId) : null;
      const submittedRequestKey = submittedPromptRequests()[agentId];
      const resolvedPendingPrompt =
        pendingRequestKey !== null &&
        snapshot.messages.some(
          (message) =>
            messagePromptRequestKey(message) === pendingRequestKey && message.questionPrompt?.resolution !== null,
        );
      if (
        presentedRequestKey &&
        snapshot.messages.some(
          (message) =>
            messagePromptRequestKey(message) === presentedRequestKey && message.questionPrompt?.resolution !== null,
        )
      ) {
        setPendingPrompts((current) => ({ ...current, [promptKey]: undefined }));
        setPresentedPromptResolutions((current) => ({ ...current, [agentId]: undefined }));
        setSubmittedPromptRequests((current) => ({ ...current, [agentId]: undefined }));
      } else if (
        resolvedPendingPrompt &&
        (activeAgent()?.id !== agentId || !submittedRequestKey || submittedRequestKey !== pendingRequestKey)
      ) {
        setPendingPrompts((current) => ({ ...current, [promptKey]: undefined }));
        setPresentedPromptResolutions((current) => ({ ...current, [agentId]: undefined }));
        setSubmittedPromptRequests((current) => ({ ...current, [agentId]: undefined }));
      }
      setActiveTurns((current) =>
        current[agentId] === activeTurnId ? current : { ...current, [agentId]: activeTurnId },
      );
      setTurnProgress((current) => {
        const progress = current[agentId];
        if (progress && progress.turnId !== snapshot.activeTurnId) delete current[agentId];
      });
      const readState = conversations[agentId]?.read;
      const latestIncomingMessage = markNewMessagesRead
        ? latestIncomingConversationMessage(snapshot.messages)
        : undefined;
      if (latestIncomingMessage) {
        autoMarkAgentMessageRead(agentId, latestIncomingMessage.id);
      } else if (readState) {
        applyConversationReadState(agentId, readStateForMessages(readState, snapshot.messages));
      }
    }

    function keepOlderHistoryPlace(page: ConversationPage): void {
      const conversation = conversations[page.agentId];
      if (!conversation || !lacksOlderCursor(conversation.page)) return;
      const mapped = toAgentMessages(page.messages, page.agentId);
      const first = conversation.messages[0];
      const start = first ? mapped.findIndex((message) => message.id === first.id) : -1;
      if (start === -1 && !conversation.messages.some((message) => message.id === mapped[0]?.id)) return;
      const older = mapped
        .slice(0, Math.max(start, 0))
        .map((message) => createStoredMessage({ ...message, animate: false }));
      updateConversation(page.agentId, (current) => {
        current.messages = mergeConversationPage(current.messages, older, "older");
        const replies = mergeReplyOriginals(page, pageReferences(page), current);
        current.references = replies.references;
        current.missingReferences = replies.missingReferences;
        current.page = page.pageInfo;
      });
    }

    function applyConversationPage(
      page: ConversationPage,
      merge: "replace" | "older" | "latest",
      windowMode?: "latest" | "around",
    ): boolean {
      flushConversationDeltas();
      const leavesOldMessages =
        merge === "replace" && windowMode === "latest" && conversations[page.agentId]?.windowMode === "around";
      const readsLatest = merge !== "older" && windowMode !== "around";
      const covered = !readsLatest || liveText.covers(page);
      const outdated = page.revision < latestPageRevision(page.agentId) || !covered;
      if (merge !== "older" && !leavesOldMessages && outdated) {
        keepOlderHistoryPlace(page);
        return false;
      }
      const newerDeltas = merge === "older" || !covered ? [] : liveText.newerThan(page);
      showConversationPage(page, withLiveText(page, newerDeltas, readsLatest ? "latest" : "around"), merge, windowMode);
      return true;
    }

    function showConversationPage(
      confirmed: ConversationPage,
      page: ConversationPage,
      merge: "replace" | "older" | "latest",
      windowMode: "latest" | "around" | undefined,
    ): void {
      if (merge !== "older") {
        discardStaleDeferredDeltas(page.agentId, page.revision);
        keepStreamingBodies(page);
        pageRevisions.set(page.agentId, confirmed.revision);
        if (windowMode !== "around") liveText.releaseThrough(page.agentId, confirmed.revision);
      }
      const mapped = toAgentMessages(page.messages, page.agentId);
      updateConversation(page.agentId, (conversation) => {
        const currentMessages = conversation.messages;
        const currentById = new Map(currentMessages.map((message) => [message.id, message]));
        const pageMessages = mapped.map((message) => {
          const stored = currentById.get(message.id);
          if (!stored) {
            const created = createStoredMessage({ ...message, animate: false });
            projectedSourceByStored.set(created, message);
            return created;
          }
          if (projectedSourceByStored.get(stored) === message) return stored;
          if (!agentMessagesEqual(stored, message))
            updateStored(stored, stored.animate === undefined ? message : { ...message, animate: stored.animate });
          projectedSourceByStored.set(stored, message);
          return stored;
        });
        const pageItemIds = new Set(page.messages.map((message) => message.id));
        const mappedIds = new Set(pageMessages.map((message) => message.id));
        const trimmed = lacksOlderCursor(conversation.page);
        const tail = merge === "latest" && page.pageInfo.hasOlder && !trimmed;
        const keepsWindow = tail && conversation.windowMode === "around";
        const keepsOlder =
          tail &&
          (keepsWindow || keepsEarlierMessages(currentMessages, conversation.page, pageMessages[0], page.pageInfo));
        const replace = merge === "replace" || (merge === "latest" && !keepsOlder);
        const kept = currentMessages.filter((message) => mappedIds.has(message.id) || !pageItemIds.has(message.id));
        conversation.messages = keepsWindow
          ? windowedSnapshotMessages(currentMessages, pageMessages, { mode: "around", capped: true }).filter(
              (message) => mappedIds.has(message.id) || !pageItemIds.has(message.id),
            )
          : mergeConversationPage(kept, pageMessages, replace ? "replace" : merge);
        const replies = mergeReplyOriginals(page, pageReferences(page), replace ? undefined : conversation);
        conversation.references = replies.references;
        conversation.missingReferences = replies.missingReferences;
        if (!keepsOlder) conversation.page = page.pageInfo;
        if (windowMode && !keepsWindow) conversation.windowMode = windowMode;
        if (merge !== "older") conversation.revision = page.revision;
        conversation.loaded = true;
        if (page.agentId === activeAgentId()) trimOpenChatIfHidden(page.agentId, conversation);
      });
      touchLoadedConversation(page.agentId);
      if (merge === "latest")
        for (const messageId of openExchangesOutside(conversations[page.agentId]?.messages ?? [], page.messages))
          refreshOpenExchange(page.agentId, messageId);
      if (merge === "older") return;
      const pageActiveTurnId = completedTurnByAgent.get(page.agentId) === page.activeTurnId ? null : page.activeTurnId;
      setActiveTurns((current) =>
        current[page.agentId] === pageActiveTurnId ? current : { ...current, [page.agentId]: pageActiveTurnId },
      );
      if (page.readState) {
        const trackedAutoRead = autoReadAgentMessages.get(agentConversationKey(activeServerId(), page.agentId));
        const latestIncomingMessage = latestIncomingConversationMessage(page.messages);
        const retainedState =
          trackedAutoRead && trackedAutoRead.messageId === latestIncomingMessage?.id
            ? retainedAutoReadState(trackedAutoRead)
            : null;
        const liveMessages = isAgentChatReadable(page.agentId) ? [] : page.messages.slice(confirmed.messages.length);
        const unreadIds = liveMessages.filter(({ itemType }) => itemType !== "commentary").map(({ id }) => id);
        applyConversationReadState(page.agentId, retainedState ?? withUnreadMessages(page.readState, unreadIds));
      }
    }

    const openExchangeReads = new Map<string, { again: boolean }>();

    function refreshOpenExchange(agentId: string, messageId: string): void {
      const key = agentMessageKey(agentId, messageId);
      const running = openExchangeReads.get(key);
      if (running) {
        running.again = true;
        return;
      }
      const read = { again: true };
      openExchangeReads.set(key, read);
      void (async () => {
        try {
          while (read.again && scopeIsCurrent()) {
            read.again = false;
            const page = await conversationPort().agent.readConversationPage({
              agentId,
              anchor: { type: "around", messageId },
              limit: 1,
            });
            const message = page.messages.find((candidate) => candidate.id === messageId);
            if (!scopeIsCurrent() || !message) return;
            const fresh = toAgentMessage(message, agentId);
            updateConversation(agentId, (conversation) => {
              const stored = conversation.messages.find((candidate) => candidate.id === messageId);
              if (stored && page.revision >= latestPageRevision(agentId) && !agentMessagesEqual(stored, fresh)) {
                updateStored(stored, stored.animate === undefined ? fresh : { ...fresh, animate: stored.animate });
                projectedSourceByStored.set(stored, fresh);
              }
            });
          }
        } finally {
          openExchangeReads.delete(key);
        }
      })().catch(() => undefined);
    }

    async function loadOlderAgentMessages(): Promise<void> {
      const agentId = activeAgent()?.id;
      if (!agentId || conversations[agentId]?.olderLoading) return;
      const pageInfo = conversations[agentId]?.page;
      if (!pageInfo?.hasOlder || !pageInfo.olderCursor) return;
      const cursor = pageInfo.olderCursor;
      const conversationAtStart = conversations[agentId];
      const requestVersion = conversationPageRequests.get(agentId);
      const requestIsCurrent = () =>
        scopeIsCurrent() &&
        conversationPageRequests.get(agentId) === requestVersion &&
        conversations[agentId] !== undefined;
      updateConversation(agentId, (conversation) => {
        conversation.olderLoading = true;
        conversation.olderError = null;
      });
      try {
        const page = await conversationPort().agent.readConversationPage({
          agentId,
          anchor: { type: "before", cursor },
          limit: 50,
        });
        if (!requestIsCurrent()) return;
        if (conversations[agentId]?.page?.olderCursor !== cursor) return;
        applyConversationPage(page, "older");
      } catch (error) {
        if (!requestIsCurrent()) return;
        updateConversation(agentId, (conversation) => {
          const text = currentText();
          conversation.olderError = text.errorMessage(error, text.t("chat.history.olderFailed"));
        });
      } finally {
        if (scopeIsCurrent() && conversations[agentId] === conversationAtStart) {
          updateConversation(agentId, (conversation) => {
            conversation.olderLoading = false;
          });
        }
      }
    }

    const searchVisibleAgentMessages = createVisibleMessageSearch();
    async function searchAgentMessages(
      agentId: string,
      query: string,
    ): Promise<{ messageIds: string[]; total: number }> {
      const analytics = desktopAnalytics.scope();
      try {
        const page = await searchVisibleAgentMessages((cursor) =>
          conversationPort().agent.searchConversationMessages({
            query,
            agentId,
            limit: 100,
            ...(cursor ? { cursor } : {}),
          }),
        );
        analytics.track("search_action", { scope: "agent", result: "succeeded", result_count: page.total });
        return { messageIds: page.results.map((result) => result.message.id), total: page.total };
      } catch (error) {
        analytics.track("search_action", { scope: "agent", result: "failed", failure_code: "search_failed" });
        throw error;
      }
    }

    function searchAgentThreadMessages(agentId: string, query: string): Promise<ComposerThreadMessageMatch[]> {
      return collectThreadMessageMatches((cursor) =>
        conversationPort().agent.searchConversationMessages({
          query,
          agentId,
          ...(cursor ? { cursor } : {}),
          limit: THREAD_MESSAGE_SEARCH_PAGE_LIMIT,
          includeSideThreads: true,
        }),
      );
    }

    function pruneInactiveAgentHistory(agentId: string): void {
      flushConversationDeltas();
      const messages = conversations[agentId]?.messages;
      if (!messages || messages.length <= LATEST_PAGE_SIZE) return;
      updateConversation(agentId, (conversation) => trimAgentConversationToLatestPage(agentId, conversation));
    }

    function releasesOlderMessages(agentId: string): boolean {
      const conversation = conversations[agentId];
      if (!conversation?.loaded || conversation.loading || conversation.olderLoading || activeTurns()[agentId]) {
        return false;
      }
      if (conversation.windowMode === "around" || (conversation.read?.unreadCount ?? 0) > 0) return false;
      return conversation.messages.length > OPEN_CHAT_RETAINED_MESSAGES;
    }

    async function releaseOlderAgentMessages(stillAtLatest: () => boolean, oldestMessageInView: string): Promise<void> {
      const agentId = activeAgent()?.id;
      if (!agentId || !releasesOlderMessages(agentId)) return;
      const request = conversationPageRequests.get(agentId);
      const page = await conversationPort()
        .agent.readConversationPage({
          agentId,
          anchor: { type: "latest" },
          limit: latestPageSize(agentId, activeServer()?.kind === "remote"),
        })
        .catch(() => null);
      if (!page || !scopeIsCurrent() || conversationPageRequests.get(agentId) !== request) return;
      if (!stillAtLatest() || activeAgent()?.id !== agentId || !releasesOlderMessages(agentId)) return;
      if (!page.messages.some((message) => message.id === oldestMessageInView)) return;
      applyConversationPage(page, "replace", "latest");
    }

    async function loadLatestAgentMessages(agentId: string): Promise<void> {
      const request = (conversationPageRequests.get(agentId) ?? 0) + 1;
      conversationPageRequests.set(agentId, request);
      const page = await conversationPort().agent.readConversationPage({
        agentId,
        anchor: { type: "latest" },
        limit: LATEST_PAGE_SIZE,
      });
      if (!scopeIsCurrent() || conversationPageRequests.get(agentId) !== request) return;
      applyConversationPage(page, "replace", "latest");
    }

    async function loadAgentMessagePage(agentId: string, messageId: string): Promise<ConversationPage | null> {
      const request = (conversationPageRequests.get(agentId) ?? 0) + 1;
      conversationPageRequests.set(agentId, request);
      const isCurrent = () => conversationPageRequests.get(agentId) === request && scopeIsCurrent();
      try {
        const page = await conversationPort().agent.readConversationPage({
          agentId,
          anchor: { type: "around", messageId },
          limit: 50,
        });
        if (!isCurrent()) return null;
        if (!page.messages.some((message) => message.id === messageId)) {
          throw new Error(currentText().t("chat.messageUnavailable"));
        }
        applyConversationPage(page, "replace", "around");
        updateConversation(agentId, (conversation) => {
          conversation.loading = false;
        });
        return page;
      } catch (error) {
        if (isCurrent() && activeAgentId() === agentId && conversations[agentId]?.loading) {
          setAgentChatOpenRevision((current) => current + 1);
        }
        throw error;
      }
    }

    function markReplyCompleted(agentId: string) {
      clearRecentReply(agentId);
      if (appFocused()) return;
      updateConversation(agentId, (conversation) => {
        conversation.recentReply = true;
      });
    }

    function clearRecentReply(agentId: string) {
      if (!conversations[agentId]?.recentReply) return;
      updateConversation(agentId, (conversation) => {
        conversation.recentReply = false;
      });
    }

    async function sendMessage(
      body: string,
      attachmentDraftIds: string[],
      replyToMessageId: string | null,
      target?: { agentId: string; serverId: string },
      clientMessageId?: string,
      voiceRecordingDraftId?: string,
      spoken?: boolean,
    ): Promise<AgentSendMessageResult> {
      const agentId = target?.agentId ?? activeAgent()?.id;
      const serverId = target?.serverId ?? activeServerId();
      if (!agentId || (!body.trim() && attachmentDraftIds.length === 0 && !voiceRecordingDraftId))
        return { error: currentText().t("chat.errorStatus.send") };
      const result = await sendMessageToAgent(
        agentId,
        body,
        attachmentDraftIds,
        replyToMessageId,
        serverId,
        clientMessageId,
        voiceRecordingDraftId,
        spoken,
      );
      markReadThroughSent(agentId, result, serverId);
      return result;
    }

    async function deliverHeldMessage(
      ...message: Parameters<typeof sendMessageToAgent>
    ): Promise<AgentSendMessageResult> {
      const [agentId, , , , serverId = activeServerId()] = message;
      const result = await sendMessageToAgent(...message);
      if (serverId === activeServerId() && isAgentChatReadable(agentId)) markReadThroughSent(agentId, result, serverId);
      return result;
    }

    function markReadThroughSent(agentId: string, result: AgentSendMessageResult, serverId: string): void {
      if (!("messageId" in result)) return;
      markAgentMessagesRead(agentId, result.messageId, serverId).catch((error: unknown) => {
        reportAutomaticReadFailure(agentId, error, serverId);
      });
    }

    async function sendMessageToAgent(
      agentId: string,
      body: string,
      attachmentDraftIds: string[],
      replyToMessageId: string | null = null,
      serverId = activeServerId(),
      clientMessageId?: string,
      voiceRecordingDraftId?: string,
      spoken?: boolean,
    ): Promise<AgentSendMessageResult> {
      const analytics = desktopAnalytics.scope();
      const properties = analyticsAgentProperties(agentId);
      const attachmentKinds = takeAttachmentKinds(attachmentDraftIds);
      try {
        const input = {
          agentId,
          text: body.trim(),
          attachmentDraftIds,
          ...(replyToMessageId ? { replyToMessageId } : {}),
          ...(clientMessageId ? { clientMessageId } : {}),
          ...(voiceRecordingDraftId ? { voiceRecordingDraftId } : {}),
          ...(spoken ? { spoken } : {}),
        };
        noteAgentRequest(serverId, agentId);
        const sender = signedInAccount();
        const receipt = await conversationPort().agent.sendMessage(input, serverId);
        if (!landingPreview) noteLicenseReminderSend(sender, serverId);
        const errorKey = agentConversationKey(serverId, agentId);
        setUiErrors((current) => ({ ...current, [errorKey]: [] }));
        analytics.track("message_send", {
          ...(properties ?? {}),
          channel: "agent",
          attachment_count: attachmentDraftIds.length,
          attachment_kinds: attachmentKinds,
          is_reply: replyToMessageId !== null,
          result: "succeeded",
          delivery_count: receipt.deliveries.length,
        });
        noteAgentMessageSent();
        noteSocialFollowMessageSent();
        if (!landingPreview) noteSidebarPromoMessageSent();
        return { messageId: receipt.deliveries[0]?.id ?? receipt.messageId };
      } catch (error) {
        analytics.track("message_send", {
          ...(properties ?? {}),
          channel: "agent",
          attachment_count: attachmentDraftIds.length,
          attachment_kinds: attachmentKinds,
          is_reply: replyToMessageId !== null,
          result: "failed",
          failure_code: "send_failed",
        });
        const { t, errorMessage } = currentText();
        const message = errorMessage(error, t("chat.errorStatus.send"));
        return isConnectionDrop(error)
          ? { error: message, connectionDrop: true }
          : { error: message, deliveryUncertain: deliveryUncertain(error) };
      }
    }

    async function markAgentMessagesRead(
      agentId = activeAgent()?.id,
      throughMessageId?: string | null,
      serverId = activeServerId(),
      onSuccess?: (state: ConversationReadState) => void,
    ): Promise<void> {
      if (!agentId || !scopeIsCurrent()) return;
      flushConversationDeltas(agentId);
      const requestKey = agentConversationKey(serverId, agentId);
      heldUnreadAgentChats.delete(requestKey);
      const conversationAtStart = conversations[agentId];
      const visibleMessageIdAtStart = latestVisibleAgentMessageId(conversations[agentId]?.messages);
      const boundary =
        throughMessageId ??
        visibleMessageIdAtStart ??
        conversations[agentId]?.messages
          ?.filter((message) => !message.id.startsWith("thinking:") && !message.id.startsWith("ui-"))
          .at(-1)?.id ??
        null;
      const previousOperation = conversationReadOperations.get(requestKey) ?? Promise.resolve();
      const operation: Promise<void> = previousOperation
        .catch(() => undefined)
        .then(async () => {
          const state: ConversationReadState = await conversationPort().agent.markConversationRead(
            {
              agentId,
              throughMessageId: boundary,
            },
            serverId,
          );
          agentChatsToRetryRead.delete(requestKey);
          clearUiErrors(currentText().t("chat.errorStatus.readState"), requestKey);
          flushConversationDeltas();
          const nextState = isAgentChatReadable(agentId)
            ? state
            : preserveKnownAgentUnread(state, boundary, conversations[agentId]?.messages ?? []);
          onSuccess?.(nextState);
          const trackedAutoRead = autoReadAgentMessages.get(requestKey);
          const supersededByAutoRead = Boolean(trackedAutoRead && trackedAutoRead.messageId !== boundary);
          if (scopeIsCurrent() && conversations[agentId] === conversationAtStart && !supersededByAutoRead) {
            applyConversationReadState(agentId, nextState);
            if (nextState.unreadCount === 0) clearRecentReply(agentId);
          }
          const latestMessageId = latestVisibleAgentMessageId(conversations[agentId]?.messages);
          if (
            conversationReadOperations.get(requestKey) === operation &&
            scopeIsCurrent() &&
            isAgentChatReadable(agentId) &&
            latestMessageId &&
            latestMessageId !== boundary &&
            latestMessageId !== visibleMessageIdAtStart
          ) {
            queueMicrotask(() => {
              flushConversationDeltas();
              const latestVisibleMessageId = latestVisibleAgentMessageId(conversations[agentId]?.messages);
              if (
                scopeIsCurrent() &&
                isAgentChatReadable(agentId) &&
                latestVisibleMessageId &&
                latestVisibleMessageId !== boundary &&
                latestVisibleMessageId !== visibleMessageIdAtStart
              ) {
                void markAgentMessagesRead(agentId, latestVisibleMessageId, serverId).catch((error) =>
                  reportAutomaticReadFailure(agentId, error, serverId),
                );
              }
            });
          }
        });
      conversationReadOperations.set(requestKey, operation);
      try {
        await operation;
      } finally {
        if (conversationReadOperations.get(requestKey) === operation) conversationReadOperations.delete(requestKey);
      }
    }

    function holdReadState(agentId: string, serverId: string, optimistic: ConversationReadState): () => void {
      if (!scopeIsCurrent() || serverId !== activeServerId()) return () => undefined;
      let restore: ConversationReadState | undefined;
      updateConversation(agentId, (conversation) => {
        restore = conversation.read ? { ...conversation.read } : undefined;
        conversation.read = optimistic;
      });
      return () => {
        if (!scopeIsCurrent() || serverId !== activeServerId()) return;
        updateConversation(agentId, (conversation) => {
          if (sameReadState(conversation.read, optimistic)) conversation.read = restore;
        });
      };
    }

    function loadedLatestMessages(agentId: string): AgentMessage[] | undefined {
      flushConversationDeltas(agentId);
      const conversation = conversations[agentId];
      if (!conversation || conversation.loading || conversation.windowMode === "around") return undefined;
      const messages = conversation.messages.filter(
        (message) =>
          !message.streaming &&
          !message.id.startsWith("thinking:") &&
          !message.id.startsWith("ui-") &&
          !message.id.startsWith("pending:"),
      );
      return messages.length > 0 ? messages : undefined;
    }

    async function markAgentMessagesUnread(agentId: string, fromMessageId: string): Promise<void> {
      await markUnreadFromMessage(agentId, fromMessageId, activeServerId());
    }

    async function markUnreadFromMessage(agentId: string, fromMessageId: string, serverId: string): Promise<boolean> {
      flushConversationDeltas(agentId);
      const requestKey = agentConversationKey(serverId, agentId);
      heldUnreadAgentChats.add(requestKey);
      const conversation = conversations[agentId];
      const rollback = holdReadState(
        agentId,
        serverId,
        markedUnreadState(conversation?.messages ?? [], fromMessageId, isIncomingAgentMessage, conversation?.read),
      );
      const operation: Promise<void> = (conversationReadOperations.get(requestKey) ?? Promise.resolve())
        .catch(() => undefined)
        .then(async () => {
          const state = await conversationPort().agent.markConversationUnread({ agentId, fromMessageId }, serverId);
          autoReadAgentMessages.delete(requestKey);
          if (scopeIsCurrent()) applyConversationReadState(agentId, state);
        });
      conversationReadOperations.set(requestKey, operation);
      try {
        await operation;
        return true;
      } catch (error) {
        heldUnreadAgentChats.delete(requestKey);
        rollback();
        appendUiError(agentId, error, currentText().t("chat.errorStatus.readState"), serverId);
        return false;
      } finally {
        if (conversationReadOperations.get(requestKey) === operation) conversationReadOperations.delete(requestKey);
      }
    }

    const messagePins = createMemo<ConversationMessagePins>(() => {
      const serverId = activeServerId();
      return {
        list: (agentId) => conversationPort().agent.listPinnedMessages(agentId, serverId),
        set: (input) => conversationPort().agent.setMessagePinned(input, serverId),
        subscribe: (agentId, changed) =>
          conversationPort().agent.onScopedEvent((scoped) => {
            if (
              scoped.serverId === serverId &&
              scoped.event.type === "message-pins-changed" &&
              scoped.event.agentId === agentId
            )
              changed();
          }),
      };
    });

    async function deleteAgentMessage(agentId: string, messageId: string): Promise<void> {
      await conversationPort().agent.deleteConversationMessage({ agentId, messageId }, activeServerId());
      if (!scopeIsCurrent() || !conversations[agentId]) return;
      flushConversationDeltas(agentId);
      rawAgentMessageBodies.delete(agentMessageKey(agentId, messageId));
      rawAgentMessageHasMarkers.delete(agentMessageKey(agentId, messageId));
      updateConversation(agentId, (conversation) => {
        conversation.messages = conversation.messages.filter((message) => message.id !== messageId);
        conversation.references = Object.fromEntries(
          Object.entries(conversation.references ?? {}).filter(([id]) => id !== messageId),
        );
        conversation.missingReferences = { ...conversation.missingReferences, [messageId]: true };
      });
    }

    async function markAgentChatRead(agentId: string, serverId = activeServerId()): Promise<void> {
      const reportFailure = (error: unknown) =>
        appendUiError(agentId, error, currentText().t("chat.errorStatus.readState"), serverId);
      const readOwnChat = async () => {
        const loadedMessageId = serverId === activeServerId() ? loadedLatestMessages(agentId)?.at(-1)?.id : undefined;
        const rollback = holdReadState(
          agentId,
          serverId,
          markedReadState(loadedMessageId ?? conversations[agentId]?.read?.throughMessageId ?? null),
        );
        try {
          const latestMessageId =
            loadedMessageId ??
            (
              await conversationPort().agent.readConversationPage(
                { agentId, anchor: { type: "latest" }, limit: 1 },
                serverId,
              )
            ).messages.at(-1)?.id;
          if (latestMessageId) await markAgentMessagesRead(agentId, latestMessageId, serverId);
          else rollback();
        } catch (error) {
          rollback();
          throw error;
        }
      };
      await Promise.all([
        (unreadReplies()[agentId] ?? 0) > 0 ? readOwnChat().catch(reportFailure) : undefined,
        (agentTasks.unreadTotals()[agentId] ?? 0) > 0
          ? agentTasks.markAllTasksRead(agentId).catch(reportFailure)
          : undefined,
      ]);
    }

    async function markAllAgentMessagesRead(): Promise<void> {
      const serverId = activeServerId();
      await Promise.all(agentList().map((agent) => markAgentChatRead(agent.id, serverId)));
    }

    async function markAgentChatUnread(agentId: string): Promise<void> {
      const serverId = activeServerId();
      const loadedReply = loadedLatestMessages(agentId)?.findLast(isIncomingAgentMessage);
      if (loadedReply) {
        await markUnreadFromMessage(agentId, loadedReply.id, serverId);
        return;
      }
      const rollback = holdReadState(agentId, serverId, heldUnreadState(conversations[agentId]?.read));
      try {
        const page = await conversationPort().agent.readConversationPage(
          { agentId, anchor: { type: "latest" }, limit: LATEST_PAGE_SIZE },
          serverId,
        );
        const latestReply = latestIncomingConversationMessage(page.messages);
        if (!latestReply || !(await markUnreadFromMessage(agentId, latestReply.id, serverId))) rollback();
      } catch (error) {
        rollback();
        appendUiError(agentId, error, currentText().t("chat.errorStatus.readState"), serverId);
      }
    }

    function presentPromptResolution(agentId: string, turnId: string, requestId: string | number): void {
      const requestKey = promptRequestKey(turnId, requestId);
      if (!requestKey) return;
      const promptKey = ownChatAttentionKey(agentId);
      const currentPrompt = pendingPrompts()[promptKey];
      if (
        currentPrompt?.type !== "prompt" ||
        promptRequestKey(currentPrompt.turnId, currentPrompt.requestId) !== requestKey
      ) {
        return;
      }
      flushConversationDeltas(agentId);
      const persisted = (conversations[agentId]?.messages ?? []).some(
        (message) => messagePromptRequestKey(message) === requestKey && message.questionPrompt?.resolution !== null,
      );
      if (persisted) {
        setPendingPrompts((current) => ({ ...current, [promptKey]: undefined }));
        setPresentedPromptResolutions((current) => ({ ...current, [agentId]: undefined }));
        setSubmittedPromptRequests((current) => ({ ...current, [agentId]: undefined }));
        return;
      }
      setPresentedPromptResolutions((current) => ({ ...current, [agentId]: requestKey }));
    }

    function flushPendingWhenVisible(): void {
      if (document.visibilityState !== "visible") return;
      applyPendingConversations();
      flushConversationDeltas();
      for (const id of [...deferredBackgroundDeltas.keys()]) {
        if (conversations[id]?.loaded === true) flushDeferredBackgroundDeltas(id);
      }
      const currentAgentId = activeAgentId();
      if (
        currentAgentId &&
        trimmedWhileHiddenAgents.delete(currentAgentId) &&
        conversations[currentAgentId]?.windowMode !== "around" &&
        (conversations[currentAgentId]?.read?.unreadCount ?? 0) === 0 &&
        !heldUnreadAgentChats.has(agentConversationKey(activeServerId(), currentAgentId))
      ) {
        void loadLatestAgentMessages(currentAgentId).catch(() => undefined);
      }
      refreshOpenRemoteChatWhenVisible();
    }

    document.addEventListener("visibilitychange", flushPendingWhenVisible);
    onCleanup(() => {
      document.removeEventListener("visibilitychange", flushPendingWhenVisible);
      cancelConversationFrame?.();
      cancelDeltaFrame?.();
      cancelRuntimeReplyFrame?.();
      deferredBackgroundDeltas.clear();
      notedDeferredMessages.clear();
      trimmedDeferredAgents.clear();
      trimmedWhileHiddenAgents.clear();
      recentLoadedAgents.clear();
      watchedAgentCounts.clear();
      rawAgentMessageBodies.clear();
      rawAgentMessageHasMarkers.clear();
      liveText.clear();
    });

    return {
      conversations,
      retryConversation: () => setAgentChatOpenRevision((current) => current + 1),
      unreadReplies,
      agentUnreadReplies,
      recentReplies,
      activeMessages,
      agentChatsToRetryRead,
      initializeConversation,
      removeConversation,
      applyRuntimeMessages,
      readMissingSentMessages,
      requestConversationRead,
      clearRecentReplies,
      applyConversationReads,
      scheduleConversation,
      isAgentChatOpen,
      isAgentChatReadable,
      autoMarkAgentMessageRead,
      applyConversationDelta,
      flushConversationDeltas,
      applyConversationPage,
      loadOlderAgentMessages,
      loadLatestAgentMessages,
      releaseOlderAgentMessages,
      loadAgentMessagePage,
      pruneInactiveAgentHistory,
      markReplyCompleted,
      clearRecentReply,
      searchAgentMessages,
      searchAgentThreadMessages,
      sendMessage,
      deliverHeldMessage,
      markAgentMessagesRead,
      markAgentMessagesUnread,
      deleteAgentMessage,
      messagePins,
      markAgentChatRead,
      markAgentChatUnread,
      markAllAgentMessagesRead,
      presentPromptResolution,
      watchConversation,
      setTeamTyping: chatWindow ? () => undefined : notifyTeamTyping,
    };
  },
});

export const ConversationProvider = Conversation.provider;
export const useConversation = Conversation.use;
