import { providerDisplayName } from "@openbot/contracts/agent-providers";
import {
  AGENT_TASKS_SYNC_NAME,
  type AgentEvent,
  type AgentRuntimeSnapshot,
  type AttachmentSummary,
  type ConversationMessage,
  LOCAL_SERVER_ID,
} from "@openbot/contracts/ipc";
import {
  AGENTS_SYNC_COLLECTION,
  CONVERSATION_READS_SYNC_COLLECTION,
  HIDDEN_AGENTS_SYNC_COLLECTION,
  NOTIFICATION_LEVELS_SYNC_COLLECTION,
  ROUTINES_SYNC_COLLECTION,
  SIDEBAR_LAYOUT_SYNC_COLLECTION,
  SIDEBAR_PINS_SYNC_COLLECTION,
} from "@openbot/contracts/team-protocol/sync-collections";
import { parseSyncName } from "@openbot/contracts/team-protocol/sync-v1";
import { cleanAgentMessageText } from "@openbot/team-client/agent-message-text";
import { agentNotificationLevel } from "@openbot/team-client/agent-notifications";
import {
  mainChatWork,
  reconcileQueuesWithRuntimeWork,
  workOutsideMainChat,
} from "@openbot/team-client/dynamic-island-coordinator";
import { routinePausedAlert } from "@openbot/team-client/routine-failure-text";
import { approvalIsCut } from "@openbot/team-client/runtime-attention";
import { shownTurnProgress } from "@openbot/team-client/turn-progress";
import { classifyFailure, type NotificationMetadata } from "@openbot/telemetry";
import { toast } from "@openbot/ui";
import { currentText } from "@openbot/ui/text";
import { classifyUserError } from "@openbot/user-errors";
import { createEffect, flush, onSettled } from "solid-js";
import { agentBackdropPages, showNewAgentBackdrop } from "../../agent-backdrops";
import { withoutAgent } from "../../app-message-projection";
import { playCompletionSoundForAgentEvent } from "../../completion-sound";
import { onNextFrame } from "../../delta-frame";
import { rendererPerfCount } from "../../perf-count";
import { usePlatform } from "../../platform";
import { useProviders } from "../../providers";
import { queueAfterTurnCompleted } from "../../queue-reconciliation";
import { useTurns } from "../../turns";
import { useUiErrors } from "../../ui-errors";
import { useAuth } from "../account/account-context";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { useBrowserTabs } from "../browser/browser-context";
import { useChannels } from "../channels/channels-context";
import { backgroundWorkKey } from "../conversation/background-work-key";
import { useConversation } from "../conversation/conversation-context";
import { useConversationController } from "../conversation/conversation-controller-context";
import {
  agentConversationKey,
  composerDraftKey,
  promptRequestKey,
  typedPromptAnswersRequest,
} from "../conversation/conversation-keys";
import { latestIncomingConversationMessage } from "../conversation/conversation-read-state";
import { createPromptSuggestionTracker } from "../conversation/prompt-suggestions";
import { noteSocialFollowReplyCompleted } from "../conversation/social-follow-prompt";
import { appendTurnStepLine, withRunningTurnSteps } from "../conversation/turn-step-lines";
import { serverCanManageMcp } from "../servers/server-capabilities";
import { useServers } from "../servers/servers-context";
import { appSettingLinkTarget } from "../settings/setting-link-targets";
import { useSettings } from "../settings/settings-context";
import { useSidebar } from "../sidebar/sidebar-context";
import { speechPort } from "../speech/speech-port";
import { readAnswerDelta, readDictatedReplies, readSpokenReply, setAgentSpeechVoices } from "../speech/speech-replies";
import { setVoiceSettingOpener } from "../speech/voice-key-notice";
import { isReaderAuthor } from "../team/reader-identity";
import { usePresence } from "../team/team-context";
import {
  agentErrorDetails,
  claimErrorToast,
  createTurnErrorBanners,
  desktopAgentError,
  isCompactionRefusal,
  isWarningNotice,
  mcpFailureFixableInMarketplace,
  providerErrorTitle,
  readableAgentError,
  runningThreadTurns,
} from "./agent-error-text";
import { createAgentEventSounds } from "./agent-event-sounds";
import {
  attentionAgentId,
  attentionEventKey,
  channelTurnsByAgent,
  keepEqualList,
  keepEqualRecord,
  reconcileAttentionApprovals,
  reconcileAttentionPrompts,
  sameData,
  silentTurnsById,
  withListedPrompts,
  withoutAttention,
} from "./agent-runtime-snapshot";
import { useAgents } from "./agents-context";
import { agentsPort } from "./agents-port";
import { showMcpStartFailureToast } from "./mcp-start-failure-toast";
import { showModelSwitchErrorToast } from "./model-switch-error-toast";

const UNFOCUSED_TURN_PROGRESS_MS = 250;
const QUEUED_PROGRESS_STEPS_LIMIT = 2_000;

const DEFERRED_FLUSH_EVENTS: ReadonlySet<AgentEvent["type"]> = new Set([
  "conversation-delta",
  "agent-task-conversation-delta",
  "turn-progress",
  "agent-task-step",
  "running-turn-steps",
]);

const agentBackdropPage = {
  title: (message: ConversationMessage) => message.text,
  bytes: async (attachment: AttachmentSummary) => {
    if (!attachment.previewUrl) throw new Error("The page has no address.");
    const response = await fetch(attachment.previewUrl);
    if (!response.ok) throw new Error("The page cannot be read.");
    return new Uint8Array(await response.arrayBuffer());
  },
};

export function AgentEventBridge() {
  const channels = useChannels();
  const platform = usePlatform();
  const { activeServer, activeServerId, hostStatus } = useServers();
  const { openAppSettingRow, setSkillsMarketplaceOpen } = useSettings();
  const { applyAccountUsage, accountUsageTargetKey, refreshAccountUsage, centralAuth } = useAuth();
  const { readerMemberId } = usePresence();
  const isReader = (senderId: string) => {
    const state = centralAuth();
    return isReaderAuthor(senderId, {
      memberId: readerMemberId(),
      formerMemberIds: hostStatus().formerMemberIds,
      accountUserId: state.status === "signed_in" ? state.user.id : null,
      onOwnComputer: activeServer()?.kind === "local",
    });
  };
  const backdropPage = { ...agentBackdropPage, isReader };
  const { applyAgentStatus, refreshAgentProviders } = useProviders();
  const {
    agentList,
    studioProjects,
    setModelOptions,
    explicitlyOpenedAgentChatId,
    applyStoredAgents,
    applyUserHiddenAgents,
    ownAgentLevels,
    applyOwnAgentLevels,
    hostAccountsChanged,
  } = useAgents();
  const conversationController = useConversationController();
  const { conversationErrors, setConversationErrors, setConversationErrorRuns } = conversationController;
  const trackPromptSuggestion = createPromptSuggestionTracker(conversationController);
  const { setUiErrors } = useUiErrors();
  const agentTasks = useAgentTasks();
  const {
    applyRuntimeMessages,
    conversations,
    applyConversationReads,
    agentChatsToRetryRead,
    scheduleConversation,
    isAgentChatReadable,
    isAgentChatOpen,
    autoMarkAgentMessageRead,
    applyConversationDelta,
    flushConversationDeltas,
    applyConversationPage,
    markReplyCompleted,
    clearRecentReply,
  } = useConversation();
  const {
    setActiveTurns,
    setTurnProgress,
    setTurnStepLines,
    setFailedTurns,
    setUsageLimits,
    setSilentTurns,
    setSubagentTurns,
    setChannelTurns,
    setBackgroundWork,
    setUsageLimitedModels,
    setFailedModels,
    setAgentFailedModels,
    setAgentsWithPoolRoom,
    setAgentsWaitingForBackup,
    setWorkingAgentIds,
    setWorkElsewhere,
    setWaitedUsageLimits,
    setContextStates,
    setThreadContextStates,
    setQueues,
    pendingPrompts,
    setPendingPrompts,
    setPresentedPromptResolutions,
    submittedPromptRequests,
    setSubmittedPromptRequests,
    setApprovals,
    setApprovalsComplete,
    forgetApproval,
    completedTurnByAgent,
    queueSnapshotRequests,
    setWaits,
    waitSnapshotRequests,
    refreshRoutineIds,
  } = useTurns();
  const { setBrowserControlState, applyBrowserChange } = useBrowserTabs();
  const { setSidebarLayout, receiveServerPins } = useSidebar();
  const soundLevel = (agentId: string | null) => {
    const server = activeServer();
    if (!server) return "all";
    if (server.notificationsMuted) return "nothing";
    if (agentId === null) return server.notificationLevel;
    return agentNotificationLevel(server.notificationLevel, ownAgentLevels(), agentId);
  };
  const soundAgents = () => [...agentList(), ...studioProjects()];
  const playAgentEventSound = createAgentEventSounds(
    (agentId) =>
      soundLevel(agentId) !== "nothing" && soundAgents().some((agent) => agent.id === agentId && agent.notifications),
  );
  const errorBanners = createTurnErrorBanners();
  const bannerKeyOf = (agentId: string) => composerDraftKey({ agentId, serverId: activeServerId() });
  const isMainThread = (agentId: string, threadId: string) =>
    agentList().some((agent) => agent.id === agentId && agent.threadId === threadId);
  const ownsSuggestion = (agentId: string, threadId: string) =>
    isMainThread(agentId, threadId) ||
    studioProjects().some((project) => project.id === agentId && project.threadId === threadId);
  let readRefresh = 0;
  let snapshotReceived = false;
  let promptListRead: "idle" | "reading" | "again" = "idle";
  let promptListScope = 0;
  const endedDuringPromptListRead = new Set<string>();
  const askedDuringPromptListRead = new Set<string>();
  let modelRead: "idle" | "reading" | "again" = "idle";

  const queuedSteps: (Extract<AgentEvent, { type: "agent-task-step" }> & { at: number })[] = [];
  let stopStepFrame: (() => void) | undefined;
  type TurnProgressEvent = Extract<AgentEvent, { type: "turn-progress" }>;
  const queuedTurnProgress = new Map<string, TurnProgressEvent>();
  const queuedProgressSteps: {
    turnId: string;
    detail: string;
    error: string | undefined;
    at: number;
    callId: string | undefined;
  }[] = [];
  let stopProgressFrame: (() => void) | undefined;
  let progressTimer: ReturnType<typeof setTimeout> | undefined;

  function cancelProgressFlush(): void {
    stopProgressFrame?.();
    stopProgressFrame = undefined;
    if (progressTimer !== undefined) {
      clearTimeout(progressTimer);
      progressTimer = undefined;
    }
  }

  function applyTurnProgressBatch(events: readonly TurnProgressEvent[]): void {
    if (events.length === 0) return;
    setTurnProgress((current) => {
      for (const event of events) {
        const shown = shownTurnProgress(event);
        const detail = cleanAgentMessageText(shown.detail);
        const progress = current[event.agentId];
        if (
          progress?.turnId === event.turnId &&
          progress.detail === detail &&
          progress.running === (event.running ? true : undefined) &&
          progress.activity === (shown.activity || undefined) &&
          progress.openCount === shown.openCount &&
          sameData(progress.retry, event.retry)
        ) {
          continue;
        }
        current[event.agentId] = {
          turnId: event.turnId,
          detail,
          ...(event.running ? { running: true } : {}),
          ...(shown.activity ? { activity: shown.activity } : {}),
          ...(shown.openCount ? { openCount: shown.openCount } : {}),
          ...(event.retry ? { retry: event.retry } : {}),
        };
      }
    });
  }

  function applyQueuedTurnProgress(): void {
    cancelProgressFlush();
    const progressEvents = [...queuedTurnProgress.values()];
    queuedTurnProgress.clear();
    const steps = queuedProgressSteps.splice(0);
    applyTurnProgressBatch(progressEvents);
    if (steps.length > 0) {
      setTurnStepLines((current) =>
        steps.reduce(
          (lines, { turnId, detail, error, at, callId }) =>
            appendTurnStepLine(lines, turnId, detail, error, at, undefined, callId),
          current,
        ),
      );
    }
  }

  function scheduleQueuedTurnProgress(): void {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      if (progressTimer !== undefined) {
        clearTimeout(progressTimer);
        progressTimer = undefined;
      }
      stopProgressFrame ??= onNextFrame(applyQueuedTurnProgress);
      return;
    }
    if (stopProgressFrame || progressTimer !== undefined) return;
    progressTimer = setTimeout(applyQueuedTurnProgress, UNFOCUSED_TURN_PROGRESS_MS);
  }

  createEffect(platform.appFocused, (focused) => {
    if (focused && (queuedTurnProgress.size > 0 || queuedProgressSteps.length > 0)) {
      applyQueuedTurnProgress();
    }
  });

  function applyQueuedSteps(): void {
    stopStepFrame?.();
    stopStepFrame = undefined;
    const steps = queuedSteps.splice(0);
    if (steps.length === 0) return;
    setTurnStepLines((current) =>
      steps.reduce(
        (lines, { turnId, detail, error, at, step, callId }) =>
          appendTurnStepLine(lines, turnId, detail, error, at, step, callId),
        current,
      ),
    );
  }

  function handleAgentEvent(event: AgentEvent) {
    if (event.type === "turn-started" || event.type === "turn-completed") {
      flushConversationDeltas(event.agentId);
    } else if (
      event.type === "conversation" ||
      event.type === "conversation-page" ||
      event.type === "conversation-invalidated"
    ) {
      flushConversationDeltas();
    }
    trackPromptSuggestion(event, activeServerId(), ownsSuggestion);
    switch (event.type) {
      case "status":
        applyAgentStatus(event.status);
        if (event.status.phase === "ready" || event.status.phase === "blocked") readModelOptions();
        return;
      case "usage-changed":
        applyAccountUsage(event.usage);
        return;
      case "usage-credits-changed": {
        const target = accountUsageTargetKey();
        if (target) void refreshAccountUsage(target).catch(() => undefined);
        return;
      }
      case "agents-changed":
        applyStoredAgents(event.agents);
        return;
      case "provider-accounts-changed":
        hostAccountsChanged(event.parts);
        return;
      case "sidebar-layout-changed":
        setSidebarLayout(event.layout);
        return;
      case "sidebar-pins-changed":
        receiveServerPins(activeServerId(), {
          items: event.items,
          ...(event.folderItems ? { folderItems: event.folderItems } : {}),
          updatedAt: event.updatedAt,
        });
        return;
      case "hidden-agents-changed":
        applyUserHiddenAgents(event.agents);
        return;
      case "agent-notification-levels-changed":
        applyOwnAgentLevels(event);
        return;
      case "conversation":
        showNewAgentBackdrop(
          event.snapshot.agentId,
          agentBackdropPages<AttachmentSummary, ConversationMessage>(event.snapshot.messages),
          backdropPage,
        );
        scheduleConversation(event.snapshot);
        return;
      case "conversation-page":
        {
          const existingUnreadCount = conversations[event.page.agentId]?.read?.unreadCount ?? 0;
          const trackingKey = agentConversationKey(activeServerId(), event.page.agentId);
          const markNewMessagesRead =
            isAgentChatReadable(event.page.agentId) &&
            (event.page.readState === undefined || event.page.readState.unreadCount > 0) &&
            (existingUnreadCount === 0 ||
              explicitlyOpenedAgentChatId() === event.page.agentId ||
              agentChatsToRetryRead.has(trackingKey));
          showNewAgentBackdrop(
            event.page.agentId,
            agentBackdropPages<AttachmentSummary, ConversationMessage>(event.page.messages),
            backdropPage,
          );
          const pageApplied = applyConversationPage(event.page, "latest", "latest");
          const latestIncomingMessage = markNewMessagesRead
            ? latestIncomingConversationMessage(event.page.messages)
            : undefined;
          if (pageApplied && latestIncomingMessage) {
            autoMarkAgentMessageRead(event.page.agentId, latestIncomingMessage.id, existingUnreadCount === 0);
          }
        }
        return;
      case "conversation-invalidated":
        void reloadSyncedCollection(activeServerId(), CONVERSATION_READS_SYNC_COLLECTION.name);
        return;
      case "conversation-delta":
        applyConversationDelta(event);
        if (isMainThread(event.agentId, event.threadId))
          errorBanners.clearAfterOutput(
            composerDraftKey({ agentId: event.agentId, serverId: activeServerId() }),
            setConversationErrors,
            setConversationErrorRuns,
          );
        return;
      case "turn-progress": {
        const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
        if (hidden || !platform.appFocused()) {
          queuedTurnProgress.set(event.agentId, event);
          queuedProgressSteps.push({
            turnId: event.turnId,
            detail: cleanAgentMessageText(event.detail),
            error: event.error,
            at: Date.now(),
            callId: event.callId,
          });
          if (queuedProgressSteps.length > QUEUED_PROGRESS_STEPS_LIMIT) {
            queuedProgressSteps.splice(0, queuedProgressSteps.length - QUEUED_PROGRESS_STEPS_LIMIT);
          }
          scheduleQueuedTurnProgress();
          return;
        }
        if (queuedTurnProgress.size > 0 || queuedProgressSteps.length > 0) applyQueuedTurnProgress();
        applyTurnProgressBatch([event]);
        setTurnStepLines((current) =>
          appendTurnStepLine(
            current,
            event.turnId,
            cleanAgentMessageText(event.detail),
            event.error,
            undefined,
            undefined,
            event.callId,
          ),
        );
        return;
      }
      case "queue-changed":
        queueSnapshotRequests.set(event.snapshot.agentId, (queueSnapshotRequests.get(event.snapshot.agentId) ?? 0) + 1);
        setQueues((current) =>
          sameData(current[event.snapshot.agentId], event.snapshot)
            ? current
            : { ...current, [event.snapshot.agentId]: event.snapshot },
        );
        return;
      case "waits-changed":
        waitSnapshotRequests.set(event.snapshot.agentId, (waitSnapshotRequests.get(event.snapshot.agentId) ?? 0) + 1);
        setWaits((current) =>
          sameData(current[event.snapshot.agentId], event.snapshot)
            ? current
            : { ...current, [event.snapshot.agentId]: event.snapshot },
        );
        return;
      case "agent-task-step": {
        queuedSteps.push({ ...event, detail: cleanAgentMessageText(event.detail), at: Date.now() });
        stopStepFrame ??= onNextFrame(applyQueuedSteps);
        return;
      }
      case "running-turn-steps":
        applyQueuedSteps();
        applyQueuedTurnProgress();
        setTurnStepLines((current) => withRunningTurnSteps(current, event));
        return;
      case "agent-tasks-changed":
        errorBanners.clearAtNewTurn(
          runningThreadTurns(event.snapshot),
          bannerKeyOf,
          setConversationErrors,
          setConversationErrorRuns,
        );
        agentTasks.applyEvent(event);
        return;
      case "agent-task-conversation":
      case "agent-task-conversation-delta":
      case "agent-thread-reads-changed":
      case "agent-thread-requests-changed":
        agentTasks.applyEvent(event);
        return;
      case "routines-changed":
        refreshRoutineIds(event.agentId, activeServerId());
        return;
      case "browser-changed":
        if (platform.landingPreview) return;
        applyBrowserChange(event.tabs, event.activeTabId);
        return;
      case "browser-control-changed":
        if (platform.landingPreview) return;
        setBrowserControlState(event.state);
        return;
      case "turn-started": {
        completedTurnByAgent.delete(event.agentId);
        queuedTurnProgress.delete(event.agentId);
        const bannerKey = bannerKeyOf(event.agentId);
        errorBanners.clearAtNewTurn([event], bannerKeyOf, setConversationErrors, setConversationErrorRuns);
        if (isMainThread(event.agentId, event.threadId)) errorBanners.noteTurnStarted(bannerKey);
        setTurnProgress((current) => {
          delete current[event.agentId];
        });
        clearRecentReply(event.agentId);
        setFailedTurns((current) => withoutAgent(current, event.agentId));
        setActiveTurns((current) =>
          current[event.agentId] === event.turnId ? current : { ...current, [event.agentId]: event.turnId },
        );
        return;
      }
      case "turn-completed": {
        completedTurnByAgent.set(event.agentId, event.turnId);
        if (queuedTurnProgress.get(event.agentId)?.turnId === event.turnId) queuedTurnProgress.delete(event.agentId);
        if (queuedProgressSteps.length > 0) {
          const remaining: typeof queuedProgressSteps = [];
          const completedSteps: typeof queuedProgressSteps = [];
          for (const step of queuedProgressSteps) {
            if (step.turnId === event.turnId) completedSteps.push(step);
            else remaining.push(step);
          }
          if (completedSteps.length > 0) {
            queuedProgressSteps.splice(0, queuedProgressSteps.length, ...remaining);
            setTurnStepLines((current) =>
              completedSteps.reduce(
                (lines, { turnId, detail, error, at, callId }) =>
                  appendTurnStepLine(lines, turnId, detail, error, at, undefined, callId),
                current,
              ),
            );
          }
        }
        const bannerKey = composerDraftKey({ agentId: event.agentId, serverId: activeServerId() });
        errorBanners.clearAtTurnEnd(
          bannerKey,
          event.status === "completed" && !event.quiet && isMainThread(event.agentId, event.threadId),
          setConversationErrors,
          setConversationErrorRuns,
        );
        setTurnProgress((current) => {
          if (current[event.agentId]?.turnId === event.turnId) delete current[event.agentId];
        });
        setFailedTurns((current) =>
          event.status === "failed"
            ? { ...current, [event.agentId]: event.turnId }
            : withoutAgent(current, event.agentId),
        );
        setActiveTurns((current) =>
          current[event.agentId] === null ? current : { ...current, [event.agentId]: null },
        );
        setUiErrors((current) => {
          const key = agentConversationKey(activeServerId(), event.agentId);
          const steerStatus = currentText().t("app.errorStatus.steer");
          const errors = current[key];
          if (!errors?.some((error) => error.status === steerStatus)) return current;
          return { ...current, [key]: errors.filter((error) => error.status !== steerStatus) };
        });
        setQueues((current) => {
          const snapshot = current[event.agentId];
          if (!snapshot) return current;
          const next = queueAfterTurnCompleted(snapshot, event.turnId);
          return next === snapshot ? current : { ...current, [event.agentId]: next };
        });
        setApprovals((current) =>
          current.filter(
            (approval) =>
              approval.agentId !== event.agentId ||
              approval.threadId !== event.threadId ||
              approval.turnId !== event.turnId,
          ),
        );
        if (event.status === "completed") {
          if (!event.quiet) markReplyCompleted(event.agentId);
          if (soundLevel(event.agentId) === "all" && !platform.secondaryWindow)
            playCompletionSoundForAgentEvent(event, soundAgents());
          if (!platform.secondaryWindow && !event.quiet && !event.continues) noteSocialFollowReplyCompleted();
        }
        return;
      }
      case "thread-turn-completed":
        if (event.routine && soundLevel(event.turn.agentId) === "all" && !platform.secondaryWindow)
          playCompletionSoundForAgentEvent(event.turn, agentList());
        return;
      case "prompt":
        if (promptListRead !== "idle") askedDuringPromptListRead.add(String(event.requestId));
        setPendingPrompts((current) => ({ ...current, [attentionEventKey(event)]: event }));
        if (agentList().some((agent) => agent.id === event.agentId && agent.threadId === event.threadId)) {
          setPresentedPromptResolutions((current) => ({ ...current, [event.agentId]: undefined }));
          setSubmittedPromptRequests((current) => ({ ...current, [event.agentId]: undefined }));
        } else {
          const mark = attentionEventKey(event);
          setSubmittedPromptRequests((current) =>
            current[mark] === undefined ? current : { ...current, [mark]: undefined },
          );
        }
        return;
      case "agent-input-resolved":
        if (event.kind === "prompt") {
          if (promptListRead !== "idle") endedDuringPromptListRead.add(String(event.requestId));
          settleTypedAnswers((request) => request.requestId === String(event.requestId));
          setPendingPrompts((current) =>
            withoutAttention(
              current,
              (prompt) =>
                prompt.type === "prompt" &&
                prompt.agentId === event.agentId &&
                String(prompt.requestId) === String(event.requestId),
            ),
          );
        } else {
          forgetApproval(event.agentId, event.requestId);
        }
        return;
      case "approval":
        setApprovals((current) => [
          ...current.filter(
            (approval) =>
              approval.agentId !== event.approval.agentId ||
              String(approval.requestId) !== String(event.approval.requestId),
          ),
          event.approval,
        ]);
        return;
      case "subagent-failed": {
        const agent = agentList().find((candidate) => candidate.id === event.agentId);
        if (!agent?.notifications || soundLevel(event.agentId) !== "all" || platform.secondaryWindow) return;
        if (!platform.appFocused() || isAgentChatOpen(event.agentId)) return;
        const { t } = currentText();
        toast.error(agent.name, {
          description: event.title
            ? t("notification.subagentFailedFor", { task: event.title })
            : t("notification.subagentFailed"),
        });
        return;
      }
      case "routine-paused": {
        const agent = agentList().find((candidate) => candidate.id === event.agentId);
        if (!agent?.notifications || soundLevel(event.agentId) === "nothing" || platform.secondaryWindow) return;
        if (!platform.appFocused() || isAgentChatOpen(event.agentId)) return;
        toast.error(agent.name, { description: routinePausedAlert(currentText().t, event.name, event.reason) });
        return;
      }
      case "model-switch-error": {
        const agent = agentList().find((candidate) => candidate.id === event.agentId);
        if (!agent || platform.secondaryWindow) return;
        showModelSwitchErrorToast({
          key: `${activeServerId()}:${event.agentId}`,
          agentName: agent.name,
          model: event.model,
          reason: desktopAgentError(event.reason, activeServer()),
          returnsInMinutes: event.returnsInMinutes,
        });
        return;
      }
      case "runtime-snapshot":
        if (activeServerId() !== LOCAL_SERVER_ID || !snapshotReceived) void channels.resync();
        applyAgentRuntimeSnapshot(event.snapshot);
        return;
      case "browser-takeover-requested":
        setPendingPrompts((current) => ({ ...current, [attentionEventKey(event)]: event }));
        return;
      case "browser-takeover-resolved":
        setPendingPrompts((current) =>
          withoutAttention(
            current,
            (pending) =>
              pending.type === "browser-takeover-requested" &&
              attentionAgentId(pending) === event.agentId &&
              pending.request.requestId === event.requestId,
          ),
        );
        return;
      case "error": {
        const shownError = desktopAgentError(event.message, activeServer());
        const authFailure = classifyUserError(event.message) === "auth";
        if (authFailure) void refreshAgentProviders({ automatic: true }).catch(() => undefined);
        const agentId = event.agentId;
        if (agentId) {
          const key = composerDraftKey({ agentId, serverId: activeServerId() });
          const message = readableAgentError(shownError);
          const closed = errorBanners.userClosedReroute(key, event.message, message, conversationErrors()[key]);
          errorBanners.noteError(key, event.message, message, event.code);
          if (closed) return;
          setConversationErrors((current) => ({ ...current, [key]: message }));
          const provider = event.provider ? providerDisplayName(event.provider) : null;
          const run =
            provider && event.model ? currentText().t("agent.error.run", { provider, model: event.model }) : provider;
          const link = event.link;
          const details = agentErrorDetails(event.message, message);
          const notice = isWarningNotice(event.message);
          const compactionRefusal = isCompactionRefusal(event.message);
          const retry = event.retry;
          setConversationErrorRuns((current) => {
            if (run || link || details || notice || compactionRefusal || retry)
              return {
                ...current,
                [key]: {
                  message,
                  run,
                  ...(link ? { link } : {}),
                  ...(details ? { details } : {}),
                  ...(notice ? { notice } : {}),
                  ...(compactionRefusal ? { compactionRefusal } : {}),
                  ...(retry ? { retry: { offer: retry, provider } } : {}),
                },
              };
            if (!(key in current)) return current;
            const { [key]: _replaced, ...next } = current;
            return next;
          });
          return;
        }
        const toastKey = readableAgentError(shownError);
        if (!claimErrorToast(toastKey)) return;
        const report: NotificationMetadata = {
          operation: "provider",
          source: "provider",
          cause_code: classifyFailure(event.message),
        };
        if (event.code === "mcp_server_not_started") {
          showMcpStartFailureToast(activeServerId(), toastKey, {
            message: event.message,
            ...(serverCanManageMcp(activeServer()) && mcpFailureFixableInMarketplace(event.message)
              ? {
                  action: {
                    label: currentText().t("agent.error.openMarketplace"),
                    onClick: () => setSkillsMarketplaceOpen(true),
                  },
                }
              : {}),
            report,
          });
          return;
        }
        toast.error(providerErrorTitle(event.code), { description: toastKey, report });
      }
    }
  }

  function readModelOptions(): void {
    if (modelRead !== "idle") {
      modelRead = "again";
      return;
    }
    modelRead = "reading";
    void agentsPort()
      .agent.listModels()
      .then((models) => {
        if (modelRead === "reading") setModelOptions(models);
      })
      .catch(() => undefined)
      .finally(() => {
        const again = modelRead === "again";
        modelRead = "idle";
        if (again) readModelOptions();
      });
  }

  function settleTypedAnswers(settled: (request: { promptKey: string; requestId: string }) => boolean): void {
    const serverId = activeServerId();
    conversationController.settleTypedPromptAnswers((key) => {
      const request = typedPromptAnswersRequest(key);
      return request?.serverId === serverId && settled(request);
    });
  }

  function settleAnswersNotIn(open: readonly { turnId: string; requestId: string | number }[]): void {
    const openKeys = new Set(open.map((prompt) => promptRequestKey(prompt.turnId, prompt.requestId)));
    settleTypedAnswers((request) => !openKeys.has(request.promptKey));
  }

  function readListedPrompts(): void {
    if (promptListRead !== "idle") {
      promptListRead = "again";
      return;
    }
    promptListRead = "reading";
    endedDuringPromptListRead.clear();
    askedDuringPromptListRead.clear();
    const scope = promptListScope;
    const serverId = activeServerId();
    void agentsPort()
      .agent.listPendingPrompts(serverId)
      .then((prompts) => {
        if (scope !== promptListScope || serverId !== activeServerId()) return;
        const open = prompts.filter((prompt) => !endedDuringPromptListRead.has(String(prompt.requestId)));
        flush(() =>
          setPendingPrompts((pending) =>
            withListedPrompts(pending, open, submittedPromptRequests(), askedDuringPromptListRead),
          ),
        );
        settleAnswersNotIn([
          ...open,
          ...Object.values(pendingPrompts()).flatMap((pending) => (pending?.type === "prompt" ? [pending] : [])),
        ]);
      })
      .catch(() => undefined)
      .finally(() => {
        const again = promptListRead === "again";
        promptListRead = "idle";
        if (again && scope === promptListScope) readListedPrompts();
      });
  }

  function applyAgentRuntimeSnapshot(snapshot: AgentRuntimeSnapshot): void {
    const runtimeTurns = new Map(snapshot.activeTurns.map((turn) => [turn.agentId, turn.turnId]));
    setActiveTurns((current) => keepEqualRecord(current, Object.fromEntries(runtimeTurns)));
    for (const [agentId, progress] of queuedTurnProgress) {
      if (progress.turnId !== runtimeTurns.get(agentId)) queuedTurnProgress.delete(agentId);
    }
    setTurnProgress((current) => {
      for (const agentId of Object.keys(current)) {
        if (current[agentId]?.turnId !== runtimeTurns.get(agentId)) delete current[agentId];
      }
    });
    setFailedTurns((current) =>
      keepEqualRecord(current, Object.fromEntries(snapshot.failedTurns.map((turn) => [turn.agentId, turn.turnId]))),
    );
    setContextStates((current) =>
      keepEqualRecord(
        current,
        Object.fromEntries((snapshot.contextStates ?? []).map((state) => [state.agentId, state])),
      ),
    );
    setThreadContextStates((current) =>
      keepEqualRecord(
        current,
        Object.fromEntries((snapshot.threadContextStates ?? []).map((state) => [state.threadId, state])),
      ),
    );
    errorBanners.clearAfterCompaction(snapshot, bannerKeyOf, setConversationErrors, setConversationErrorRuns);
    errorBanners.clearAtNewTurn(
      snapshot.channelTurns ?? [],
      bannerKeyOf,
      setConversationErrors,
      setConversationErrorRuns,
    );
    const usageLimits = Object.fromEntries(
      (snapshot.usageLimits ?? []).map((limit) => [limit.agentId, limit.resetsAt]),
    );
    setUsageLimits((current) => keepEqualRecord(current, usageLimits));
    setWaitedUsageLimits((current) =>
      Object.keys(current).every((agentId) => agentId in usageLimits)
        ? current
        : Object.fromEntries(Object.entries(current).filter(([agentId]) => agentId in usageLimits)),
    );
    setUsageLimitedModels((current) => keepEqualList(current, [...(snapshot.usageLimitedModels ?? [])]));
    setFailedModels((current) => keepEqualList(current, [...(snapshot.failedModels ?? [])]));
    setAgentFailedModels((current) => keepEqualList(current, [...(snapshot.agentFailedModels ?? [])]));
    setAgentsWithPoolRoom((current) => keepEqualList(current, [...(snapshot.agentsWithPoolRoom ?? [])]));
    const silentTurns = snapshot.silentTurns && silentTurnsById(snapshot.silentTurns);
    setSilentTurns((current) => (current && silentTurns ? keepEqualRecord(current, silentTurns) : silentTurns));
    setAgentsWaitingForBackup((current) => keepEqualList(current, [...(snapshot.agentsWaitingForBackup ?? [])]));
    setSubagentTurns((current) =>
      keepEqualRecord(
        current,
        Object.fromEntries((snapshot.subagentTurns ?? []).map((turn) => [turn.agentId, turn.turnId])),
      ),
    );
    setChannelTurns((current) => keepEqualRecord(current, channelTurnsByAgent(snapshot.channelTurns)));
    setBackgroundWork((current) =>
      keepEqualRecord(
        current,
        Object.fromEntries(
          (snapshot.backgroundWork ?? []).map((work) => [backgroundWorkKey(work.agentId, work.taskId), work.since]),
        ),
      ),
    );
    setWorkingAgentIds((current) =>
      keepEqualList(
        current,
        (snapshot.workingAgents ?? []).map(({ agentId }) => agentId),
      ),
    );
    setWorkElsewhere((current) => keepEqualList(current, workOutsideMainChat(snapshot, runtimeTurns)));
    setQueues((current) =>
      keepEqualRecord(
        current,
        reconcileQueuesWithRuntimeWork(current, mainChatWork(snapshot, current, runtimeTurns), runtimeTurns),
      ),
    );
    setPendingPrompts((current) => reconcileAttentionPrompts(current, snapshot, submittedPromptRequests()));
    if (snapshot.attentionComplete) settleAnswersNotIn(snapshot.pendingPrompts);
    else readListedPrompts();
    setApprovalsComplete(snapshot.attentionComplete);
    setApprovals((current) => {
      const next = reconcileAttentionApprovals(current, snapshot);
      return next.some(approvalIsCut) ? next : keepEqualList(current, next);
    });
    applyRuntimeMessages(snapshot.latestMessages);
  }

  function applySynced<Value>(serverId: string, read: Promise<Value>, apply: (value: Value) => void): Promise<void> {
    return read
      .then((value) => {
        if (serverId === activeServerId()) flush(() => apply(value));
      })
      .catch(() => undefined);
  }

  function reloadSyncedCollection(serverId: string, name: string): Promise<void> {
    const agent = agentsPort().agent;
    const synced = parseSyncName(name);
    if (synced?.base === ROUTINES_SYNC_COLLECTION.name && synced.param !== null)
      refreshRoutineIds(synced.param, serverId);
    else if (name === AGENT_TASKS_SYNC_NAME) agentTasks.reload();
    else if (name === AGENTS_SYNC_COLLECTION.name)
      return applySynced(serverId, agent.listAgents(serverId), applyStoredAgents);
    else if (name === CONVERSATION_READS_SYNC_COLLECTION.name) {
      const request = ++readRefresh;
      return applySynced(serverId, agent.listConversationReads(serverId), (reads) => {
        if (request === readRefresh) applyConversationReads(reads);
      });
    } else if (name === SIDEBAR_LAYOUT_SYNC_COLLECTION.name)
      return applySynced(serverId, agent.getSidebarLayout(serverId), setSidebarLayout);
    else if (name === SIDEBAR_PINS_SYNC_COLLECTION.name)
      return applySynced(serverId, agent.getSidebarPins(serverId), (pins) => receiveServerPins(serverId, pins));
    else if (name === HIDDEN_AGENTS_SYNC_COLLECTION.name)
      return applySynced(serverId, agent.listHiddenAgents(serverId), (hidden) => applyUserHiddenAgents(hidden.agents));
    else if (name === NOTIFICATION_LEVELS_SYNC_COLLECTION.name)
      return applySynced(serverId, agent.listAgentNotificationLevels(serverId), applyOwnAgentLevels);
    return Promise.resolve();
  }

  const syncedReloads = new Map<string, boolean>();

  function queueSyncedReload(serverId: string, name: string): void {
    const key = `${serverId}\n${name}`;
    if (syncedReloads.has(key)) {
      syncedReloads.set(key, true);
      return;
    }
    syncedReloads.set(key, false);
    void reloadSyncedCollection(serverId, name).finally(() => {
      const again = syncedReloads.get(key) === true;
      syncedReloads.delete(key);
      if (again) queueSyncedReload(serverId, name);
    });
  }

  onSettled(() => {
    setAgentSpeechVoices((serverId, agentId) =>
      serverId === activeServerId() ? agentList().find((agent) => agent.id === agentId)?.spokenVoice : undefined,
    );
    setVoiceSettingOpener((setting) => {
      const { tab, row } = appSettingLinkTarget(setting, undefined);
      openAppSettingRow(tab, row);
    });
    const unsubscribe = agentsPort().agent.onEvent((event) => {
      rendererPerfCount(`agent.event ${event.type}`);
      if (event.type === "channels-changed") {
        void channels.changed(event.channelId);
        return;
      }
      if (DEFERRED_FLUSH_EVENTS.has(event.type)) {
        handleAgentEvent(event);
        if (event.type === "conversation-delta") readAnswerDelta(event, activeServerId());
        return;
      }
      flush(() => handleAgentEvent(event));
      if (event.type === "runtime-snapshot") snapshotReceived = true;
      readDictatedReplies(event, activeServerId(), isMainThread);
      if (platform.secondaryWindow) return;
      playAgentEventSound(event);
    });
    const stopSpokenReplies = speechPort().voice.onSpokenReplyEvent(({ serverId, event }) =>
      readSpokenReply(serverId, event),
    );
    const stopSync = agentsPort().agent.onSyncChanged((change) => {
      if (change.serverId === activeServerId()) queueSyncedReload(change.serverId, change.name);
    });
    void agentsPort()
      .agent.getRuntimeSnapshot()
      .then((snapshot) => {
        if (snapshot) flush(() => handleAgentEvent({ type: "runtime-snapshot", snapshot }));
      })
      .catch(() => undefined);
    return () => {
      readRefresh += 1;
      promptListScope += 1;
      unsubscribe();
      stopSpokenReplies();
      stopSync();
      stopStepFrame?.();
      queuedSteps.length = 0;
      cancelProgressFlush();
      queuedTurnProgress.clear();
      queuedProgressSteps.length = 0;
      syncedReloads.clear();
      setAgentSpeechVoices(undefined);
      setVoiceSettingOpener(undefined);
      completedTurnByAgent.clear();
    };
  });

  return null;
}
