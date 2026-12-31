import { type AgentApproval, type AvatarColor, LOCAL_SERVER_ID } from "@openbot/contracts/ipc";
import { currentText } from "@openbot/ui/text";
import { appendVoiceTranscript, VOICE_LEVEL_COUNT } from "@openbot/ui/voice-recording";
import { createEffect, createSignal, onCleanup } from "solid-js";
import { actionToast } from "../../action-toast";
import { appPort } from "../../app-port";
import { useNavigation } from "../../navigation";
import { usePlatform } from "../../platform";
import { deviceSendShortcut } from "../../send-shortcut-preference";
import { useTurns } from "../../turns";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { useAgentThreads } from "../agent-threads/agent-threads-context";
import { agentErrorForServer } from "../agents/agent-error-text";
import { attentionKey } from "../agents/agent-runtime-snapshot";
import { useAgents } from "../agents/agents-context";
import { createAttachmentDownloads } from "../conversation/attachment-downloads";
import { serverAttachmentLimit } from "../conversation/attachment-limit";
import { useCardPaymentApproval } from "../conversation/card-payment-approval";
import { EMPTY_DRAFT } from "../conversation/composer-draft";
import { composerDraftKey } from "../conversation/conversation-keys";
import type { ComposerDraft } from "../conversation/conversation-types";
import { useDesktopMediaApproval } from "../conversation/desktop-media-approval";
import { nearWalletApi, useNearPaymentApproval } from "../conversation/near-payment-approval";
import { createVoiceStore, type VoiceStoreDeps } from "../conversation/stores/voice-store";
import { announceLostRecording, type VoiceStop, voiceStopText } from "../conversation/voice-status";
import { createServerResponseStyle } from "../servers/server-personality";
import { useServers } from "../servers/servers-context";
import { reportUnsavedVoice } from "../updates/unsaved-work";
import { TasksView, type TasksVoiceAdapter, type TasksVoiceControls } from "./TasksView";
import { desktopTasksSource } from "./tasks-port";

const VOICE_TARGET_AGENT_ID = "tasks";

interface TasksPanelProps {
  serverId: string;
  hostName: string;
  ownChatColor?: AvatarColor | undefined;
  onBack?: (() => void) | undefined;
}

export function TasksPanel(props: TasksPanelProps) {
  const { agentList, allProfiles } = useAgents();
  const { approvals, pendingPrompts, respondToApprovalRequest, threadContextStates, turnStepLines, wholeApproval } =
    useTurns();
  const threads = useAgentTasks();
  const mediaApproval = useDesktopMediaApproval();
  const { servers } = useServers();
  const server = () => servers().find((candidate) => candidate.id === props.serverId);
  const { card: nearPaymentCard } = useNearPaymentApproval(() => nearWalletApi(server(), undefined));
  const { card: cardPaymentCard } = useCardPaymentApproval(server, () => undefined);
  const tabs = useAgentThreads();
  const { selectAgent } = useNavigation();
  const platform = usePlatform();
  const responseStyle = createServerResponseStyle(
    () => servers().find((server) => server.id === props.serverId),
    window.openbot.hostAdmin,
  );

  const attachmentFiles = createAttachmentDownloads({
    serverId: () => props.serverId,
    calls: () => ({
      open: (input) => window.openbot.agent.openAttachment(input, props.serverId),
      stop: (attachmentId) => window.openbot.agent.stopAttachmentDownload(attachmentId, props.serverId),
      subscribe: window.openbot.agent.onAttachmentDownload,
    }),
    target: () => undefined,
    onError: (error) => {
      const { t, errorMessage } = currentText();
      actionToast.error(errorMessage(error, t("attachment.error.open")));
    },
  });

  const respondApproval = (approval: AgentApproval, decision: "accept" | "decline") =>
    respondToApprovalRequest(approval.agentId, approval.requestId, decision, {
      onError: (error) => {
        const { t, errorMessage } = currentText();
        actionToast.error(errorMessage(error, t("app.errorStatus.approval")));
      },
    });

  return (
    <TasksView
      {...props}
      source={desktopTasksSource()}
      failureText={(text) => (props.serverId === LOCAL_SERVER_ID ? text : agentErrorForServer(text, server()))}
      agents={agentList()}
      namedAgents={allProfiles()}
      mediaApproval={mediaApproval}
      wholeApproval={wholeApproval}
      voice={createTasksVoice}
      onOpenLink={(url) => void appPort().openUrl(url)}
      onAttachmentAction={attachmentFiles.open}
      downloads={attachmentFiles.downloads}
      files={{
        accepted: threads.filesAccepted,
        limit: () => serverAttachmentLimit(server()),
        import: (data, serverId) => window.openbot.agent.importAttachmentData(data, serverId),
        discard: (id, serverId) => window.openbot.agent.discardDraftAttachment(id, serverId),
      }}
      approvals={approvals()}
      waitsForAnswer={(task) => pendingPrompts()[attentionKey(task.agentId, task.threadId)] !== undefined}
      compactingThread={(threadId) => threadContextStates()[threadId]?.compaction?.status === "running"}
      onOpenInChat={(task) => {
        tabs.open(task.agentId, task.id);
        selectAgent(task.agentId);
      }}
      sendShortcut={deviceSendShortcut(platform.appInfo()?.platform)}
      responseStyle={responseStyle()}
      turnStepLines={turnStepLines()}
      taskReadHandler={threads.taskReadHandler}
      onRespondApproval={respondApproval}
      approvalCard={(approval) => {
        const accept = () => respondApproval(approval, "accept");
        const decline = () => respondApproval(approval, "decline");
        return nearPaymentCard(approval, accept, decline) ?? cardPaymentCard(approval, accept, decline);
      }}
    />
  );
}

function createTasksVoice(controls: TasksVoiceControls): TasksVoiceAdapter {
  const [phase, setPhase] = createSignal<ReturnType<VoiceStoreDeps["voicePhase"]>>("idle");
  const [taskId, setTaskId] = createSignal<string | undefined>();
  const [levels, setLevels] = createSignal<number[]>(Array.from({ length: VOICE_LEVEL_COUNT }, () => 0));
  const [elapsedSeconds, setElapsedSeconds] = createSignal(0);
  const [liveText, setLiveText] = createSignal("");
  const [modelProgress, setModelProgress] = createSignal<number | null>(null);
  const [stopNotice, setStopNotice] = createSignal<VoiceStop | null>(null);
  reportUnsavedVoice(() => phase() !== "idle");
  let mounted = true;
  const target = () => ({ agentId: VOICE_TARGET_AGENT_ID, serverId: controls.serverId() });
  const key = () => composerDraftKey(target());
  const draft = (): ComposerDraft => ({ ...EMPTY_DRAFT, text: controls.draft() });
  const resources: VoiceStoreDeps["resources"] = {
    voiceSubmitRequest: undefined,
    voiceDisposed: false,
    voiceRequestGeneration: 0,
    voiceRecorder: undefined,
    voiceStream: undefined,
    voiceRecordingTimer: undefined,
    voiceElapsedTimer: undefined,
    voiceChunks: [],
    voiceLiveRequest: undefined,
    voiceCloudStream: undefined,
    voiceMeterStop: undefined,
    voiceAgentId: undefined,
    voiceServerId: undefined,
    voiceThreadSend: false,
  };
  const showError = (message: string | null) => {
    if (message) controls.showError(message);
  };
  const store = createVoiceStore({
    props: {
      agent: { id: VOICE_TARGET_AGENT_ID },
      get server() {
        return { id: controls.serverId() };
      },
    },
    resources,
    voicePhase: phase,
    setVoicePhase: setPhase,
    setVoiceModelProgress: setModelProgress,
    voiceElapsedSeconds: elapsedSeconds,
    setVoiceElapsedSeconds: setElapsedSeconds,
    setVoiceLiveTranscript: (transcript) => setLiveText(transcript?.text ?? ""),
    voiceThreadKey: taskId,
    setVoiceThreadKey: setTaskId,
    setVoiceLevels: setLevels,
    drafts: () => ({ [key()]: draft() }),
    setDrafts: (update) => controls.setDraft(update({ [key()]: draft() })[key()]?.text ?? ""),
    setConversationErrors: (update) => showError(update({})[key()] ?? null),
    setComposerError: showError,
    setComposerFocusRequest: () => controls.focus(),
    clearConversationError: () => controls.clearError(),
    replaceConversationError: (_target, shown, next) => controls.replaceError(shown, next),
    setConversationError: (_target, message) => showError(message),
    viewIsMounted: () => mounted,
    setVoiceStopNotice: (stop) => setStopNotice((current) => (stop?.saved && !current ? null : stop)),
    hooks: {
      saveEdit: async () => false,
      submit: async (override) => controls.start(override?.text ?? controls.draft()),
      restoreTranscript: (_target, transcript) =>
        controls.setDraft(appendVoiceTranscript(controls.draft(), transcript)),
    },
    thread: {
      openDraftKey: () => (taskId() === undefined ? undefined : (controls.openTaskId() ?? undefined)),
      appendTranscript: controls.appendTaskTranscript,
      send: controls.sendTask,
      reportError: (message, options) =>
        actionToast.error(message, options?.lasting ? { duration: Number.POSITIVE_INFINITY } : undefined),
    },
  });
  createEffect(
    () => ({ open: controls.openTaskId(), owner: taskId(), recording: phase() === "recording" }),
    ({ open, owner, recording }) => {
      if (recording && owner !== undefined && owner !== open) store.stopRecordingOfLeftChat();
    },
  );
  createEffect(
    () => {
      const stop = stopNotice();
      if (!stop?.saved) return false;
      return !(stop.threadKey === undefined ? controls.draft() : controls.taskDraft(stop.threadKey)).trim();
    },
    (emptied) => {
      if (emptied) setStopNotice(null);
    },
  );

  onCleanup(() => {
    mounted = false;
    if (phase() === "recording") announceLostRecording();
    resources.voiceDisposed = true;
    if (resources.voiceRecordingTimer) clearTimeout(resources.voiceRecordingTimer);
    if (resources.voiceElapsedTimer) clearInterval(resources.voiceElapsedTimer);
    if (resources.voiceRecorder?.state === "recording") resources.voiceRecorder.stop();
    for (const track of resources.voiceStream?.getTracks() ?? []) track.stop();
    resources.voiceMeterStop?.();
    store.cancelCloudStream();
  });

  return {
    get phase() {
      return phase();
    },
    get levels() {
      return levels();
    },
    get elapsedSeconds() {
      return elapsedSeconds();
    },
    get liveText() {
      return liveText();
    },
    get modelProgress() {
      return modelProgress();
    },
    get taskId() {
      return taskId();
    },
    stopNoticeFor: (shownTaskId) => {
      const stop = stopNotice();
      const place = stop?.reason === "left" ? (controls.openTaskId() ?? undefined) : stop?.threadKey;
      return stop && place === shownTaskId ? voiceStopText(stop) : null;
    },
    onDismissStopNotice: () => {
      setStopNotice(null);
    },
    onStart: () => void store.startVoiceRecording(),
    startTask: (id) => void store.startVoiceRecording(id),
    sendTask: store.stopVoiceRecordingAndSend,
    onCancel: store.cancelVoiceRecording,
    onFinish: store.stopVoiceRecording,
    submit() {
      if (phase() !== "recording") return;
      resources.voiceSubmitRequest = { ...target(), draft: draft(), queuedEdit: undefined };
      store.stopVoiceRecording();
    },
  };
}
