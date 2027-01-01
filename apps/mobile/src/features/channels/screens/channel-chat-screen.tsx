import { ownChannelTurns, type RespondToPromptInput } from "@openbot/contracts/ipc";
import * as Crypto from "expo-crypto";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DRAFT_THREAD_ID, MAIN_THREAD_ID } from "@/features/chat/components/chat-thread-menu";
import { ChatView, keptTurnIds, NO_TURN_IDS, turnIdsOf } from "@/features/chat/components/chat-view";
import { useLeaveChat } from "@/features/chat/components/use-leave-chat";
import { useMessageDelete } from "@/features/chat/components/use-message-delete";
import { useQuestionPrompt } from "@/features/chat/components/use-question-prompt";
import { channelProgressUpdateIds, keptIdSet, projectChannelMessages } from "@/features/chat/model/chat-messages";
import { appendComposerDraft } from "@/features/chat/model/composer-drafts";
import { channelTurnSummaries, type TurnStepsSummary } from "@/features/chat/model/turn-thinking";
import { useProgressUpdates } from "@/features/chat/model/use-progress-updates";
import { useAgentAccessLevels } from "@/features/servers/model/use-server-roles";
import { useThinkingDisplayPreference } from "@/features/settings/model/chat-details";
import { useChatPullPreference } from "@/features/settings/model/chat-swipe";
import { useChannelTurns, useTurnStepLinesOf } from "@/features/workspace/components/use-agent-activity";
import {
  useApprovalRequests,
  useBrowserRequests,
  useThreadWaits,
} from "@/features/workspace/components/use-live-workspace";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import type { MobileAgentActivity, MobileAgentWaitReason } from "@/features/workspace/model/agent-activity";
import { sameAgentsApartFromMessage } from "@/features/workspace/model/directory-agents";
import { showsOnline } from "@/features/workspace/model/server-status";
import { questionPromptMessageId } from "@/features/workspace/model/thread-waits";
import { useText } from "@/shared/lib/text";
import { ChannelStoppedTaskCards } from "../components/channel-stopped-task-cards";
import { useChannelTaskCommand } from "../components/use-channel-task-command";
import { useChannelThreadActions } from "../components/use-channel-thread-actions";
import { useChannelThreadMenu } from "../components/use-channel-thread-menu";
import { useThreadParentId } from "../components/use-channel-threads";
import { useChannelWaitSummary, useChannelWaits } from "../components/use-channel-waits";
import { useChannel } from "../components/use-channels";
import { withoutReplacedNoteCopies } from "../model/channel-notes";
import {
  channelActiveRuns,
  channelStoppedRuns,
  channelTaskActivities,
  channelTasksNeedingAction,
} from "../model/channel-task-actions";
import { firstUnreadChannelMessageId } from "../model/channel-unread";

const MESSAGE_SEARCH_PAGES = 40;
const MESSAGE_SEARCH_WAIT_MS = 5_000;

export function ChannelChatScreen() {
  const { channelId, serverId, questionAgentId, messageId, focusAt } = useLocalSearchParams<{
    channelId: string;
    serverId: string;
    questionAgentId?: string;
    messageId?: string;
    focusAt?: string;
  }>();
  const parentId = useThreadParentId(serverId, channelId);
  if (parentId)
    return (
      <Redirect
        href={{
          pathname: "/channel-thread/[threadId]",
          params: {
            threadId: channelId,
            channelId: parentId,
            serverId,
            ...(questionAgentId ? { questionAgentId } : {}),
            ...(messageId ? { messageId } : {}),
            ...(focusAt ? { focusAt } : {}),
          },
        }}
      />
    );
  return (
    <ChannelChat
      key={`${serverId}:${channelId}:${focusAt ?? ""}`}
      channelId={channelId}
      serverId={serverId}
      questionAgentId={questionAgentId || null}
      messageId={messageId || null}
    />
  );
}

export function ChannelThreadScreen() {
  const { threadId, serverId, questionAgentId, messageId, focusAt } = useLocalSearchParams<{
    threadId: string;
    serverId: string;
    questionAgentId?: string;
    messageId?: string;
    focusAt?: string;
  }>();
  return (
    <ChannelChat
      key={`${serverId}:${threadId}:${focusAt ?? ""}`}
      channelId={threadId}
      serverId={serverId}
      questionAgentId={questionAgentId || null}
      messageId={messageId || null}
    />
  );
}

function ChannelChat({
  channelId,
  serverId,
  questionAgentId,
  messageId,
}: {
  channelId: string;
  serverId: string;
  questionAgentId: string | null;
  messageId: string | null;
}) {
  const { t, sourceText } = useText();
  const leaveChat = useLeaveChat();
  const agents = useMobileWorkspaceSelector((current) => current.agents, sameAgentsApartFromMessage);
  const server = useMobileWorkspaceSelector((current) => current.servers.find((item) => item.id === serverId));
  const state = useChannel(serverId, channelId);
  const page = state.page;
  const summary = state.summary;
  const channel = summary ?? page?.channel;
  const { parent, thread, draft } = state;
  const parentId = parent?.id ?? channelId;
  const threadMenu = useChannelThreadMenu({
    store: state.store,
    serverId,
    channelId: parentId,
    activeId: draft ? DRAFT_THREAD_ID : parent ? channelId : MAIN_THREAD_ID,
    closed: Boolean((parent ?? channel)?.archived),
  });
  const threadCommands = useChannelThreadActions(serverId, leaveChat);
  const threadActions = useMemo(
    () =>
      thread && !parent?.archived
        ? {
            actions: threadCommands.menu(thread),
            onPressAction: (id: string) => threadCommands.run(thread, id),
          }
        : undefined,
    [thread, parent?.archived, threadCommands],
  );
  const online = server?.state === "online";
  const archived = Boolean(channel?.archived);
  const serverAgents = useMemo(() => agents.filter((agent) => agent.serverId === serverId), [agents, serverId]);
  const members = useMemo(
    () => serverAgents.filter((agent) => channel?.members.some((member) => member.agentId === agent.id)),
    [serverAgents, channel?.members],
  );
  const stoppedRuns = useMemo(() => (archived ? [] : channelStoppedRuns(page?.tasks ?? [])), [archived, page?.tasks]);
  const activeRuns = useMemo(() => (archived ? [] : channelActiveRuns(page?.tasks ?? [])), [archived, page?.tasks]);
  const channelTurns = useChannelTurns(serverId);
  const ownTurns = useMemo(
    () => (page && channel ? ownChannelTurns({ channel, tasks: page.tasks }, channelTurns) : []),
    [channel, page, channelTurns],
  );
  const access = useAgentAccessLevels(serverId);
  const chatRefused = (agentId: string) => {
    const level = access.limited ? access.level(agentId) : null;
    return level === "none" || level === "view";
  };
  const stoppableTurns = ownTurns.filter((turn) => !chatRefused(turn.agentId));
  const {
    pending: taskPending,
    historyPending,
    command: commandTask,
    refreshHistory,
  } = useChannelTaskCommand({
    store: state.store,
    serverId,
    channelId,
    online,
    archived: channel?.archived,
    tasks: stoppedRuns,
  });
  const stopWork =
    online && !historyPending && activeRuns.length + stoppableTurns.length > 0
      ? { stopping: taskPending, stop: () => void commandTask(activeRuns, "stop", null, stoppableTurns) }
      : null;
  const canCancelTasks = state.canCancelTasks;
  const memberAgentIds = useMemo(() => channel?.members.map((member) => member.agentId) ?? [], [channel?.members]);
  const stoppedTaskCards = useMemo(
    () => (
      <ChannelStoppedTaskCards
        tasks={stoppedRuns}
        agents={serverAgents}
        members={members}
        memberAgentIds={memberAgentIds}
        disabled={!online || taskPending}
        canCancel={canCancelTasks}
        historyPending={historyPending}
        onCommand={(...args) => {
          void commandTask(...args);
        }}
        onRefreshHistory={() => {
          void refreshHistory();
        }}
      />
    ),
    [
      stoppedRuns,
      serverAgents,
      members,
      memberAgentIds,
      online,
      taskPending,
      canCancelTasks,
      historyPending,
      commandTask,
      refreshHistory,
    ],
  );
  const progressUpdates = useProgressUpdates(serverId, serverAgents);
  const threadIds = useMemo(
    () => (summary?.threads?.length ? new Set(summary.threads.map((thread) => thread.threadId)) : null),
    [summary?.threads],
  );
  const threadWaits = useThreadWaits(serverId);
  const liveQuestions = useMemo(() => {
    if (!online || archived || !threadIds || !page) return [];
    const key = (agentId: string, turnId: string | undefined, requestId: string | number) =>
      `${agentId}\n${turnId ?? ""}\n${String(requestId)}`;
    const saved = new Set(
      page.messages.flatMap((entry) =>
        entry.message.questionPrompt
          ? [key(entry.author.id, entry.message.turnId, entry.message.questionPrompt.requestId)]
          : [],
      ),
    );
    return threadWaits.flatMap(({ reason, questions, agentId, requestId, threadId, turnId }) =>
      reason === "question" && questions && threadIds.has(threadId) && !saved.has(key(agentId, turnId, requestId))
        ? [
            {
              agentId,
              message: {
                id: questionPromptMessageId(turnId, requestId),
                kind: "question" as const,
                turnId,
                prompt: { requestId, questions, resolution: null },
              },
            },
          ]
        : [],
    );
  }, [online, archived, threadIds, page, threadWaits]);
  const shownEntries = useMemo(() => withoutReplacedNoteCopies(page?.messages ?? []), [page?.messages]);
  const messages = useMemo(
    () =>
      projectChannelMessages(
        shownEntries,
        page?.tasks ?? [],
        server?.membershipId ?? null,
        sourceText,
        progressUpdates,
        new Set(liveQuestions.flatMap(({ message }) => (message.turnId ? [message.turnId] : []))),
      ),
    [shownEntries, page?.tasks, server?.membershipId, sourceText, progressUpdates, liveQuestions],
  );
  const shownMessages = useMemo(
    () => (liveQuestions.length > 0 ? [...messages, ...liveQuestions.map((question) => question.message)] : messages),
    [messages, liveQuestions],
  );
  const serverApprovals = useApprovalRequests(serverId);
  const approvals = useMemo(() => {
    if (archived) return [];
    if (threadIds) return serverApprovals.filter((approval) => threadIds.has(approval.threadId));
    const workers = new Set(
      (page?.tasks ?? []).flatMap((task) => (task.state === "running" && task.ownerAgentId ? [task.ownerAgentId] : [])),
    );
    return serverApprovals.filter((approval) => workers.has(approval.agentId));
  }, [serverApprovals, archived, threadIds, page?.tasks]);
  const serverBrowserRequests = useBrowserRequests(serverId);
  const memberWork = useMemo(() => {
    if (archived) return [];
    const working = channelTaskActivities(
      page?.tasks ?? [],
      page?.messages ?? [],
      channel?.leadAgentId ?? null,
      page?.startingTaskIds,
      ownTurns,
    );
    const waits = new Map<string, MobileAgentWaitReason>();
    for (const approval of approvals) waits.set(approval.agentId, "approval");
    for (const request of serverBrowserRequests)
      if (threadIds?.has(request.threadId)) waits.set(request.agentId, "takeover");
    for (const entry of page?.messages ?? [])
      if (
        entry.author.kind === "agent" &&
        !entry.superseded &&
        entry.message.questionPrompt &&
        !entry.message.questionPrompt.resolution
      )
        waits.set(entry.author.id, "question");
    for (const question of liveQuestions) waits.set(question.agentId, "question");
    if (waits.size === 0) return working;
    const waiting = (activity: MobileAgentActivity, reason: MobileAgentWaitReason): MobileAgentActivity => ({
      ...activity,
      phase: "waiting",
      detail: null,
      reason,
    });
    const next = working.map((activity) => {
      const reason = activity.agentId ? waits.get(activity.agentId) : undefined;
      return reason ? waiting(activity, reason) : activity;
    });
    for (const [agentId, reason] of waits)
      if (!next.some((activity) => activity.agentId === agentId))
        next.push(waiting({ agentId, turnId: null, phase: "working", detail: null }, reason));
    return next;
  }, [
    archived,
    channel?.leadAgentId,
    page?.tasks,
    page?.messages,
    page?.startingTaskIds,
    ownTurns,
    approvals,
    serverBrowserRequests,
    threadIds,
    liveQuestions,
  ]);
  const activities = useMemo(() => (online ? memberWork : []), [online, memberWork]);
  const channelWaits = useChannelWaits(serverId, channelId);
  const waitSummaryLabel = useChannelWaitSummary(channelWaits);
  const statusNotes = useMemo(
    () => channelWaits.rows.filter((row) => !waitSummaryLabel || row.silentService).map((row) => row.sentence),
    [waitSummaryLabel, channelWaits.rows],
  );
  const statusSummary = useMemo(
    () =>
      waitSummaryLabel
        ? {
            label: waitSummaryLabel,
            open: () => router.push({ pathname: "/channel-waits", params: { channelId, serverId } }),
          }
        : null,
    [waitSummaryLabel, channelId, serverId],
  );
  const showThinking = useThinkingDisplayPreference((state) => state.enabled);
  const lastTurnIds = useRef<readonly string[]>(NO_TURN_IDS);
  const turnIds = useMemo(() => {
    lastTurnIds.current = keptTurnIds(
      turnIdsOf((page?.messages ?? []).map((entry) => entry.message)),
      lastTurnIds.current,
    );
    return lastTurnIds.current;
  }, [page?.messages]);
  const turnLines = useTurnStepLinesOf(serverId, turnIds);
  const bubbleIds = useMemo(
    () => channelProgressUpdateIds(shownEntries, progressUpdates),
    [shownEntries, progressUpdates],
  );
  const lastTurnSummaries = useRef<ReadonlyMap<string, TurnStepsSummary> | undefined>(undefined);
  const turnSummaries = useMemo(() => {
    const latestTurns = new Map<string, string>();
    for (const entry of shownEntries)
      if (entry.author.kind === "agent" && entry.message.turnId) latestTurns.set(entry.author.id, entry.message.turnId);
    lastTurnSummaries.current = channelTurnSummaries(
      shownEntries,
      (turnId, agentId) =>
        memberWork.some(
          (activity) => activity.agentId === agentId && (activity.turnId ?? latestTurns.get(agentId)) === turnId,
        ),
      showThinking,
      turnLines,
      bubbleIds,
      lastTurnSummaries.current,
    );
    return lastTurnSummaries.current;
  }, [shownEntries, memberWork, showThinking, turnLines, bubbleIds]);
  const [unreadLine, setUnreadLine] = useState<{ messageId: string | null } | null>(null);
  const [freshPage, setFreshPage] = useState<"waiting" | "loaded" | "failed">("waiting");
  const hasUnread = (summary?.unreadCount ?? 0) > 0;
  const store = state.store;
  const readsPage = online && hasUnread && unreadLine === null;
  useEffect(() => {
    if (!readsPage) return;
    let active = true;
    void store.refreshHistory(serverId, channelId).then(
      () => active && setFreshPage("loaded"),
      () => active && setFreshPage("failed"),
    );
    return () => {
      active = false;
    };
  }, [readsPage, store, serverId, channelId]);
  if (
    unreadLine === null &&
    (state.listed || state.error) &&
    page &&
    summary &&
    (!hasUnread || freshPage !== "waiting")
  )
    setUnreadLine({
      messageId:
        freshPage === "failed"
          ? null
          : firstUnreadChannelMessageId(page.messages, summary.unreadCount, server?.membershipId ?? null),
    });
  const unreadLineMessageId = unreadLine?.messageId ?? null;
  const lastUnreadLineIds = useRef<ReadonlySet<string> | null>(null);
  const unreadLineMessageIds = useMemo(() => {
    const entries = page?.messages ?? [];
    const start = unreadLineMessageId ? entries.findIndex((entry) => entry.id === unreadLineMessageId) : -1;
    lastUnreadLineIds.current =
      start < 0
        ? null
        : keptIdSet(
            lastUnreadLineIds.current,
            entries.slice(start).map((entry) => entry.id),
          );
    return lastUnreadLineIds.current;
  }, [unreadLineMessageId, page?.messages]);
  const [opening, setOpening] = useState<"pending" | "done">("pending");
  const placeOpening = useCallback(() => setOpening("done"), []);
  const opensAtUnread = opening === "pending" && online && (readsPage || unreadLineMessageIds !== null);
  const [olderLoading, setOlderLoading] = useState(false);
  const [olderError, setOlderError] = useState(false);
  const [soughtMessageId, setSoughtMessageId] = useState(messageId);
  const searchedPages = useRef(0);
  const soughtMessageFound = Boolean(
    soughtMessageId && page?.messages.some((message) => message.id === soughtMessageId),
  );
  const seeksMessage = online && soughtMessageId !== null && !soughtMessageFound;
  const pageLoaded = Boolean(page);
  const searchCursor = page?.olderCursor ?? null;
  useEffect(() => {
    if (!seeksMessage || !pageLoaded) return;
    if (searchCursor === null || searchedPages.current >= MESSAGE_SEARCH_PAGES) {
      setSoughtMessageId(null);
      return;
    }
    searchedPages.current += 1;
    const timer = setTimeout(() => setSoughtMessageId(null), MESSAGE_SEARCH_WAIT_MS);
    void store.older(serverId, channelId).catch(() => setSoughtMessageId(null));
    return () => clearTimeout(timer);
  }, [seeksMessage, pageLoaded, searchCursor, store, serverId, channelId]);
  const placeSought = useCallback(() => {
    setSoughtMessageId(null);
    setOpening("done");
  }, []);
  const readThrough = useRef(0);
  const throughSequence = page?.throughSequence ?? 0;
  const markRead = useCallback(() => {
    if (throughSequence <= readThrough.current) return;
    readThrough.current = throughSequence;
    void store
      .command(serverId, { type: "read", operationId: Crypto.randomUUID(), channelId, throughSequence })
      .catch(() => {
        readThrough.current = 0;
      });
  }, [store, serverId, channelId, throughSequence]);
  const fetchHistory = useCallback(() => {
    void store.refresh(serverId);
  }, [store, serverId]);
  const loadPrompt = useCallback(() => store.refreshHistory(serverId, channelId), [store, serverId, channelId]);
  const loadOlder = useCallback(() => {
    if (olderLoading) return;
    setOlderLoading(true);
    setOlderError(false);
    void store
      .older(serverId, channelId)
      .catch(() => setOlderError(true))
      .finally(() => setOlderLoading(false));
  }, [store, serverId, channelId, olderLoading]);
  const canSend = Boolean(channel) && !archived;
  const messageDelete = useMessageDelete(serverId, { kind: "channel", channelId });
  const [selectedPromptId, selectPrompt] = useState<string | null>(null);
  const pendingPrompts = shownMessages.filter((message) => message.kind === "question" && !message.prompt.resolution);
  const activePrompt = pendingPrompts.find((message) => message.id === selectedPromptId) ?? pendingPrompts[0];
  const promptAgentOf = (messageId: string | undefined) => {
    const savedAuthor = page?.messages.find((message) => message.id === messageId)?.author;
    if (savedAuthor) return savedAuthor.kind === "agent" ? savedAuthor.id : "";
    return liveQuestions.find((question) => question.message.id === messageId)?.agentId ?? "";
  };
  const promptAgentId = promptAgentOf(activePrompt?.id);
  const [questionMessageId, setQuestionMessageId] = useState<string | null | undefined>(
    questionAgentId ? undefined : null,
  );
  const waitingQuestionId =
    questionMessageId === undefined
      ? (pendingPrompts.findLast((message) => promptAgentOf(message.id) === questionAgentId)?.id ?? null)
      : null;
  if (questionMessageId === undefined && unreadLine !== null) {
    setQuestionMessageId(waitingQuestionId);
    if (waitingQuestionId) selectPrompt(waitingQuestionId);
  }
  const opensAtQuestion =
    opening === "pending" &&
    online &&
    (questionMessageId === undefined
      ? waitingQuestionId !== null
      : questionMessageId !== null && shownMessages.some((message) => message.id === questionMessageId));
  const respondToPrompt = useCallback(
    (agentId: string, input: RespondToPromptInput) => store.respondToPrompt(serverId, channelId, agentId, input),
    [store, serverId, channelId],
  );
  const returnUnsentPreview = useCallback(
    (text: string) => appendComposerDraft({ kind: "channel", serverId, id: channelId }, text),
    [serverId, channelId],
  );
  const questionForm = useQuestionPrompt(
    serverId,
    promptAgentId,
    activePrompt?.kind === "question" ? activePrompt : undefined,
    showsOnline(server) && canSend,
    respondToPrompt,
    returnUnsentPreview,
  );
  const liveChannel = useMemo(
    () => ({ messages: page?.messages ?? [], tasks: page?.tasks ?? [], leadAgentId: channel?.leadAgentId ?? null }),
    [page?.messages, page?.tasks, channel?.leadAgentId],
  );
  const name = (parent ?? channel)?.name ?? t("mobile.channel.chat.fallbackName");
  const target = useMemo(
    () => ({
      kind: "channel" as const,
      id: channelId,
      parentId,
      serverId,
      name,
      members,
      icon: channel?.icon,
      imageUrl: channel?.imageUrl,
    }),
    [channelId, parentId, serverId, name, members, channel?.icon, channel?.imageUrl],
  );
  const pullOn = useChatPullPreference((state) => state.enabled);
  const openInfo = useCallback(
    () => router.push({ pathname: "/channel-info/[channelId]", params: { channelId: parentId, serverId } }),
    [parentId, serverId],
  );
  const accessory = useMemo(
    () =>
      draft ? (
        <Typography.Paragraph type="body-xs" align="center" className="px-6 pb-3 text-text-secondary">
          {t("mobile.channel.threads.draftNote", { name })}
        </Typography.Paragraph>
      ) : (
        stoppedTaskCards
      ),
    [draft, name, stoppedTaskCards, t],
  );
  const archivedNotice = archived
    ? t(thread && !parent?.archived ? "mobile.channel.threads.archivedNotice" : "mobile.channel.chat.deletedNotice")
    : null;
  return (
    <ChatView
      target={target}
      agents={serverAgents}
      mentionAgents={members}
      projectedMessages={shownMessages}
      referenceMessages={messages}
      ready={Boolean(page) && !seeksMessage}
      historyLoadFailed={(!draft && Boolean(state.error)) || (!state.loading && !channel)}
      canSend={canSend}
      readOnly={archived}
      deleteMessage={messageDelete.deleteMessage}
      deletesAnyMessage={messageDelete.deletesAny}
      notice={archivedNotice}
      statusNotes={statusNotes}
      statusSummary={statusSummary}
      activities={activities}
      activeTurnId={null}
      stopWork={stopWork}
      liveChannel={liveChannel}
      questionForm={questionForm}
      onSelectQuestion={selectPrompt}
      approvals={approvals}
      channelThreadIds={threadIds}
      unreadLineMessageIds={unreadLineMessageIds}
      focusMessageId={
        soughtMessageFound
          ? soughtMessageId
          : opensAtQuestion
            ? (questionMessageId ?? waitingQuestionId)
            : opensAtUnread && unreadLineMessageIds
              ? unreadLineMessageId
              : null
      }
      focusUnread={!soughtMessageFound && !opensAtQuestion}
      onFocusPlaced={soughtMessageFound ? placeSought : placeOpening}
      readBoundary={throughSequence ? String(throughSequence) : null}
      markRead={markRead}
      fetchHistory={fetchHistory}
      loadPrompt={loadPrompt}
      hasOlder={page?.olderCursor != null}
      olderCursor={page?.olderCursor ?? null}
      olderLoading={olderLoading}
      olderError={olderError}
      loadOlder={loadOlder}
      needsAction={channelTasksNeedingAction(page?.tasks ?? [], state.canRetryTasks).length > 0}
      activityAccessory={accessory}
      threadMenu={threadMenu}
      threadActions={threadActions}
      threadTitle={parent ? channel?.name : undefined}
      starter={!draft}
      channelLeadAgentId={channel?.leadAgentId ?? null}
      channelTurnSummaries={turnSummaries}
      onLeave={leaveChat}
      onPullPastEnd={pullOn ? openInfo : null}
    />
  );
}
