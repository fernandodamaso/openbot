import {
  type AgentModelId,
  type AgentProviderId,
  type AgentReasoningEffort,
  type BrowserBounds,
  type BrowserTab,
  LOCAL_SERVER_ID,
  type MarketplaceSkillDetail,
  type TurnRetryOffer,
} from "@openbot/contracts/ipc";
import { toast } from "@openbot/ui";
import type { AgentActivityLabel } from "@openbot/ui/features/conversation/AgentActivity";
import type { DraftSelection } from "@openbot/ui/features/conversation/ComposerEditor";
import { currentText } from "@openbot/ui/text";
import type { UserErrorDetails } from "@openbot/user-errors";
import { createEffect, createMemo, createSignal, createStore, onCleanup, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { readSidePanelWidth } from "../../components/side-panel-width";
import { saveLocalStorageToDisk } from "../../local-storage-save";
import { reportUnsavedWork } from "../updates/unsaved-work";
import {
  BROWSER_PIP_STORAGE_KEY,
  BROWSER_WINDOW_STORAGE_KEY,
  readStoredBounds,
  storeBounds,
} from "./browser-bounds-storage";
import type { ChatSearchMatch } from "./chat-search";
import {
  appendDraftText,
  appendSkillCreationRequest,
  appendSkillExample,
  clearStoredQueueEdit,
  clearStoredThreadQueueEdit,
  EMPTY_DRAFT,
  QUEUE_EDIT_STORAGE_KEY,
  type QueueEditBackup,
  readStoredQueueEdit,
  readStoredThreadQueueEdit,
  type StoredQueueEdit,
  type StoredThreadQueueEdit,
  storeThreadQueueEdit,
} from "./composer-draft";
import {
  draftsOfAccount,
  isServerDraftKey,
  type StoredComposerDrafts,
  writeComposerDraftsOnChange,
} from "./composer-draft-storage";
import { composerDraftKey } from "./conversation-keys";
import { conversationPort, previewPageOwner } from "./conversation-port";
import { discardDraft } from "./conversation-runtime";
import type {
  ComposerDraft,
  ConversationProps,
  GptLiveVoiceOffer,
  RightPanelMode,
  SidebarFilePreview,
  VoiceLanguageOffer,
  VoiceLiveTranscript,
} from "./conversation-types";
import { createPromptSubmissions } from "./prompt-submissions";
import type { PromptSuggestion } from "./prompt-suggestions";
import { restoredAttachmentKeys } from "./restored-draft-attachments";
import { readStoredSidePanels, writeSidePanelsOnChange } from "./side-panel-storage";
import type { TurnRuntime } from "./stores/activity-store";
import { createAttachmentUploadStore } from "./stores/attachment-upload-store";
import type { PastePreview } from "./stores/composer-actions";
import type { SidePanelsState } from "./stores/panels-store";
import { createPendingSendStore } from "./stores/pending-send-store";
import type { SideQuestionState } from "./stores/side-question-store";
import type { ThreadImport } from "./stores/thread-composer-actions";
import { createVoiceSessions } from "./stores/voice-session-store";
import type { KeptVoiceRecordings, VoiceCloudStream } from "./stores/voice-store";
import { type VoiceStop, voiceStopText } from "./voice-status";

export interface FeedbackFix {
  number: number;
  before: string;
  request: string;
}

function draftWithoutFix(text: string, fix: FeedbackFix): string {
  if (text.startsWith(fix.before)) return fix.before;
  const start = text.indexOf(fix.request);
  return start === -1 ? text : text.slice(0, start).trimEnd();
}

interface ConversationResources {
  agentActivityLabels: Map<string, { activityId: string; label: AgentActivityLabel }>;
  turnRuntimes: Map<string, TurnRuntime>;
  browserErrors: Map<string, string>;
  browserOpenRequests: Map<
    string,
    {
      promise: Promise<BrowserTab | undefined>;
      serverId: string;
      agentId: string | null;
      url: string;
      existingTabIds: Set<string>;
    }
  >;
  importTargetAgents: Map<string, { agentId: string; serverId: string }>;
  threadImports: Map<string, ThreadImport>;
  threadImportView: object | undefined;
  stopThreadImports: (() => void) | undefined;
  sendingThreadDrafts: Set<string>;
  seenMessageIds: Set<string>;
  draftSelections: Map<string, DraftSelection>;
  typingIdleTimer: ReturnType<typeof setTimeout> | undefined;
  typingAgentId: string | null;
  voiceRecorder: Pick<MediaRecorder, "state" | "stop"> | undefined;
  voiceStream: { getTracks(): Array<Pick<MediaStreamTrack, "stop">> } | undefined;
  voiceRecordingTimer: ReturnType<typeof setTimeout> | undefined;
  voiceElapsedTimer: ReturnType<typeof setInterval> | undefined;
  voiceChunks: Blob[];
  voiceLiveRequest: Promise<void> | undefined;
  keptVoiceRecordings: KeptVoiceRecordings;
  voiceCloudStream: VoiceCloudStream | undefined;
  voiceMeterStop: (() => void) | undefined;
  voiceAgentId: string | undefined;
  voiceServerId: string | undefined;
  voiceThreadSend: boolean;
  voiceSubmitRequest:
    | {
        agentId: string;
        serverId: string;
        draft: ComposerDraft;
        queuedEdit: { deliveryId: string; originalAttachmentIds: string[] } | undefined;
      }
    | undefined;
  voiceDisposed: boolean;
  voiceLanguageDownloading: boolean;
  voiceRequestGeneration: number;
  filePreviewRequestGeneration: number;
  runtimeSettingsSaveTails: Map<string, Promise<boolean>>;
  runtimeSettingsAttempts: Map<
    string,
    {
      generation: number;
      pending: boolean;
      settings: {
        provider: AgentProviderId;
        model: AgentModelId;
        reasoningEffort: AgentReasoningEffort;
      };
    }
  >;
}

const TYPED_PROMPT_ANSWERS_LIMIT = 50;
const SEEN_MESSAGE_IDS_LIMIT = 2_000;
const RESOURCE_MAP_LIMIT = 256;
const LEFT_RECORDING_TOAST_ID = "dictation-left-chat";

class BoundedMap<K, V> extends Map<K, V> {
  readonly #limit: number;

  constructor(limit: number) {
    super();
    this.#limit = limit;
  }

  override set(key: K, value: V): this {
    if (this.has(key)) this.delete(key);
    super.set(key, value);
    while (this.size > this.#limit) {
      const oldest = this.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
    return this;
  }
}

class BoundedSet<T> extends Set<T> {
  readonly #limit: number;

  constructor(limit: number) {
    super();
    this.#limit = limit;
  }

  override add(value: T): this {
    if (this.has(value)) this.delete(value);
    super.add(value);
    while (this.size > this.#limit) {
      const oldest = this.values().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
    return this;
  }
}

function hasDraftContent(draft: Pick<ComposerDraft, "text" | "attachments">): boolean {
  return draft.text.trim() !== "" || draft.attachments.length > 0;
}

export function createStableConversationState(
  props: Pick<ConversationProps, "onTypingChange">,
  persistDrafts = true,
  storedDrafts: StoredComposerDrafts | null = null,
) {
  const restoredEdit = persistDrafts ? readStoredQueueEdit() : null;
  const [drafts, setDrafts] = createSignal<Record<string, ComposerDraft>>({
    ...storedDrafts?.agents,
    ...(restoredEdit ? { [composerDraftKey(restoredEdit)]: restoredEdit.draft } : {}),
  });
  const [channelDrafts, setChannelDrafts] = createSignal<Record<string, ComposerDraft>>(storedDrafts?.channels ?? {});
  const restoredThreadEdit = persistDrafts ? readStoredThreadQueueEdit() : null;
  const [threadDrafts, setThreadDrafts] = createSignal<Record<string, ComposerDraft>>({
    ...storedDrafts?.threads,
    ...(restoredThreadEdit ? { [restoredThreadEdit.draftKey]: restoredThreadEdit.draft } : {}),
  });
  const [threadQueueEdit, setThreadQueueEdit] = createSignal<Omit<StoredThreadQueueEdit, "draft"> | null>(
    restoredThreadEdit,
  );
  const [editingAgentId, setEditingAgentId] = createSignal<string | null>(restoredEdit?.agentId ?? null);
  const [editingServerId, setEditingServerId] = createSignal<string | null>(restoredEdit?.serverId ?? null);
  const [editingEditId, setEditingEditId] = createSignal<string | null>(restoredEdit?.editId ?? null);
  const [editingDeliveryId, setEditingDeliveryId] = createSignal<string | null>(restoredEdit?.deliveryId ?? null);
  const [editingDraftBackup, setEditingDraftBackup] = createSignal<QueueEditBackup | null>(
    restoredEdit?.backup ?? null,
  );
  const [editingOriginalAttachmentIds, setEditingOriginalAttachmentIds] = createSignal<string[]>(
    restoredEdit?.originalAttachmentIds ?? [],
  );
  const [editingOriginalText, setEditingOriginalText] = createSignal<string | undefined>(restoredEdit?.originalText);
  const [editingPendingSave, setEditingPendingSave] = createSignal<StoredQueueEdit["pendingSave"] | null>(
    restoredEdit?.pendingSave ?? null,
  );
  const [composerFocusRequest, setComposerFocusRequest] = createSignal(0);
  const [feedbackFixes, setFeedbackFixes] = createSignal<Record<string, FeedbackFix>>({});
  createEffect(
    () => {
      const current = drafts();
      return Object.keys(feedbackFixes()).filter((key) => !current[key]?.text.trim());
    },
    (ended) => {
      if (ended.length === 0) return;
      setFeedbackFixes((current) =>
        Object.fromEntries(Object.entries(current).filter(([key]) => !ended.includes(key))),
      );
    },
  );
  const pendingSends = createPendingSendStore(persistDrafts ? "restore" : "window");
  const attachmentUploads = createAttachmentUploadStore();
  const promptSubmissions = createPromptSubmissions();
  const [promptSuggestions, setPromptSuggestions] = createStore<Record<string, PromptSuggestion>>({});
  const [typedPromptAnswers, setTypedPromptAnswers] = createStore<Record<string, Record<string, string>>>({});
  const [unsentPromptAnswers, setUnsentPromptAnswers] = createSignal<ReadonlySet<string>>(new Set());
  function settleTypedPromptAnswers(settled: (answersKey: string) => boolean): void {
    setUnsentPromptAnswers((unsent) => {
      const waiting = [...unsent].filter((key) => !settled(key));
      return waiting.length === unsent.size ? unsent : new Set(waiting);
    });
  }
  const restoredAttachmentDraftKeys = restoredAttachmentKeys(storedDrafts?.agents);
  const [conversationErrors, setConversationErrors] = createSignal<Record<string, string>>({});
  const [conversationErrorRuns, setConversationErrorRuns] = createSignal<
    Record<
      string,
      {
        message: string;
        run: string | null;
        link?: string;
        details?: string;
        notice?: true;
        compactionRefusal?: true;
        retry?: { offer: TurnRetryOffer; provider: string | null };
      }
    >
  >({});
  createEffect(
    () => {
      const agentId = editingAgentId();
      const serverId = editingServerId();
      const deliveryId = editingDeliveryId();
      const editId = editingEditId();
      return agentId && serverId && deliveryId && editId
        ? {
            agentId,
            serverId,
            deliveryId,
            editId,
            originalAttachmentIds: editingOriginalAttachmentIds(),
            originalText: editingOriginalText(),
            backup: editingDraftBackup() ?? EMPTY_DRAFT,
            draft: drafts()[composerDraftKey({ agentId, serverId })] ?? EMPTY_DRAFT,
            pendingSave: editingPendingSave() ?? undefined,
          }
        : null;
    },
    (edit) => {
      if (!edit || !persistDrafts) return;
      const persist = () => {
        const agentId = editingAgentId();
        const serverId = editingServerId();
        const deliveryId = editingDeliveryId();
        const editId = editingEditId();
        if (!agentId || !serverId || !deliveryId || !editId || editId !== edit.editId) return;
        const current = {
          agentId,
          serverId,
          deliveryId,
          editId,
          originalAttachmentIds: editingOriginalAttachmentIds(),
          originalText: editingOriginalText(),
          backup: editingDraftBackup() ?? EMPTY_DRAFT,
          draft: drafts()[composerDraftKey({ agentId, serverId })] ?? EMPTY_DRAFT,
          pendingSave: editingPendingSave() ?? undefined,
        };
        try {
          window.localStorage.setItem(QUEUE_EDIT_STORAGE_KEY, JSON.stringify(current));
          saveLocalStorageToDisk();
        } catch {
          setConversationErrors((currentErrors) => ({
            ...currentErrors,
            [composerDraftKey(current)]: currentText().t("composer.error.saveEditLocally"),
          }));
        }
      };
      const timer = setTimeout(persist, 300);
      return () => {
        clearTimeout(timer);
        persist();
      };
    },
  );
  const threadEditDraft = createMemo(() => {
    const edit = threadQueueEdit();
    return edit ? { ...edit, draft: threadDrafts()[edit.draftKey] ?? EMPTY_DRAFT } : null;
  });
  createEffect(threadEditDraft, (edit) => {
    if (!edit || !persistDrafts) return;
    const persist = () => {
      const current = untrack(threadEditDraft);
      if (current?.editId !== edit.editId) return;
      try {
        storeThreadQueueEdit(current);
      } catch {
        actionToast.error(currentText().t("composer.error.saveEditLocally"));
      }
    };
    const timer = setTimeout(persist, 300);
    return () => {
      clearTimeout(timer);
      persist();
    };
  });
  const [draftsAccountId, setDraftsAccountId] = createSignal(storedDrafts?.accountId ?? null);
  if (storedDrafts && persistDrafts)
    writeComposerDraftsOnChange({
      accountId: draftsAccountId,
      drafts,
      channelDrafts,
      threadDrafts,
      editingAgentId,
      editingServerId,
      editingDraftBackup,
      threadQueueEdit,
      unsentDrafts: pendingSends.unsentDrafts,
    });
  const [composerErrors, setComposerErrors] = createSignal<Record<string, string>>({});
  const [composerErrorReferences, setComposerErrorReferences] = createSignal<Record<string, UserErrorDetails>>({});
  const [voicePhase, setVoicePhase] = createSignal<"idle" | "preparing" | "requesting" | "recording" | "transcribing">(
    "idle",
  );
  const [voiceModelProgress, setVoiceModelProgress] = createSignal<number | null>(null);
  const [voiceElapsedSeconds, setVoiceElapsedSeconds] = createSignal(0);
  const [voiceLiveTranscript, setVoiceLiveTranscript] = createSignal<VoiceLiveTranscript | null>(null);
  const [voiceLivePreview, setVoiceLivePreview] = createSignal(true);
  const [voiceThreadKey, setVoiceThreadKey] = createSignal<string | undefined>(undefined);
  const [voiceLevels, setVoiceLevels] = createSignal<number[]>([]);
  const [voiceStopNotice, setVoiceStopNotice] = createSignal<VoiceStop | null>(null);
  const [shownConversations, setShownConversations] = createSignal(0);
  const trackShownConversation = () => {
    setShownConversations((count) => count + 1);
    return () => {
      setShownConversations((count) => count - 1);
    };
  };
  createEffect(
    () => {
      const stop = voiceStopNotice();
      return stop?.reason === "left" && shownConversations() === 0 ? voiceStopText(stop) : null;
    },
    (text) => {
      if (!text) {
        toast.dismiss(LEFT_RECORDING_TOAST_ID);
        return;
      }
      const timer = setTimeout(() =>
        toast.warning(text, {
          id: LEFT_RECORDING_TOAST_ID,
          duration: Number.POSITIVE_INFINITY,
          onDismiss: () => {
            if (untrack(shownConversations) === 0) setVoiceStopNotice(null);
          },
        }),
      );
      return () => clearTimeout(timer);
    },
  );
  const [voiceLanguageChoice, setVoiceLanguageChoice] = createSignal<VoiceLanguageOffer | null>(null);
  const [gptLiveVoiceOffer, setGptLiveVoiceOffer] = createSignal<GptLiveVoiceOffer | null>(null);
  const [browserPipBounds, setBrowserPipBounds] = createSignal<BrowserBounds | null>(
    readStoredBounds(BROWSER_PIP_STORAGE_KEY),
  );
  const [browserWindowOpen, setBrowserWindowOpen] = createSignal(false);
  const [browserWindowBounds, setBrowserWindowBounds] = createSignal<BrowserBounds | null>(
    readStoredBounds(BROWSER_WINDOW_STORAGE_KEY),
  );
  const [sidePanelWidth, setSidePanelWidth] = createSignal(readSidePanelWidth());
  const [keptVoiceRecordingsVersion, setKeptVoiceRecordingsVersion] = createSignal(0);
  const keptVoiceRecordings: KeptVoiceRecordings = {
    entries: new Map(),
    version: keptVoiceRecordingsVersion,
    changed: () => setKeptVoiceRecordingsVersion((version) => version + 1),
  };
  const hasUnsavedDraft = () => {
    const agents = Object.values(drafts());
    const channelsAndThreads = [...Object.values(channelDrafts()), ...Object.values(threadDrafts())];
    const all = [...agents, ...channelsAndThreads];
    return (
      attachmentUploads.any() ||
      Object.values(pendingSends.unsentDrafts())
        .flat()
        .some((unsent) => !persistDrafts || unsent.channel) ||
      channelsAndThreads.some((draft) => draft.attachments.length > 0) ||
      all.some((draft) => hasDraftContent(draft) && (!persistDrafts || draft.replyToMessageId !== null))
    );
  };
  reportUnsavedWork("conversation", () => {
    keptVoiceRecordingsVersion();
    const unsaved = keptVoiceRecordings.entries.size > 0 || unsentPromptAnswers().size > 0 || hasUnsavedDraft();
    return [...(unsaved ? (["draft"] as const) : []), ...(voicePhase() === "idle" ? [] : (["voice"] as const))];
  });
  createEffect(conversationErrors, (errors) => {
    const restored: Record<string, string> = {};
    for (const [key, kept] of keptVoiceRecordings.entries) {
      if (errors[key] === undefined) restored[key] = kept.message;
    }
    if (Object.keys(restored).length > 0) setConversationErrors((current) => ({ ...current, ...restored }));
  });
  function forgetKeptVoiceRecordings(): void {
    if (keptVoiceRecordings.entries.size === 0) return;
    keptVoiceRecordings.entries.clear();
    keptVoiceRecordings.changed();
  }
  const resources: ConversationResources = {
    agentActivityLabels: new BoundedMap(RESOURCE_MAP_LIMIT),
    turnRuntimes: new BoundedMap(RESOURCE_MAP_LIMIT),
    browserErrors: new BoundedMap(RESOURCE_MAP_LIMIT),
    browserOpenRequests: new Map(),
    importTargetAgents: new BoundedMap(RESOURCE_MAP_LIMIT),
    threadImports: new Map<string, ThreadImport>(),
    threadImportView: undefined,
    stopThreadImports: undefined,
    sendingThreadDrafts: new Set<string>(),
    seenMessageIds: new BoundedSet<string>(SEEN_MESSAGE_IDS_LIMIT),
    draftSelections: new BoundedMap(RESOURCE_MAP_LIMIT),
    typingIdleTimer: undefined,
    typingAgentId: null,
    voiceRecorder: undefined,
    voiceStream: undefined,
    voiceRecordingTimer: undefined,
    voiceElapsedTimer: undefined,
    voiceChunks: [],
    voiceLiveRequest: undefined,
    keptVoiceRecordings,
    voiceCloudStream: undefined,
    voiceMeterStop: undefined,
    voiceAgentId: undefined,
    voiceServerId: undefined,
    voiceThreadSend: false,
    voiceSubmitRequest: undefined,
    voiceDisposed: false,
    voiceLanguageDownloading: false,
    voiceRequestGeneration: 0,
    filePreviewRequestGeneration: 0,
    runtimeSettingsSaveTails: new BoundedMap(RESOURCE_MAP_LIMIT),
    runtimeSettingsAttempts: new BoundedMap(RESOURCE_MAP_LIMIT),
  };

  function stopComposerTyping(): void {
    if (resources.typingIdleTimer) clearTimeout(resources.typingIdleTimer);
    resources.typingIdleTimer = undefined;
    if (!resources.typingAgentId) return;
    props.onTypingChange(resources.typingAgentId, false);
    resources.typingAgentId = null;
  }

  onCleanup(() => {
    resources.voiceDisposed = true;
    if (resources.voiceRecordingTimer) clearTimeout(resources.voiceRecordingTimer);
    if (resources.voiceElapsedTimer) clearInterval(resources.voiceElapsedTimer);
    if (resources.voiceRecorder?.state === "recording") resources.voiceRecorder.stop();
    for (const track of resources.voiceStream?.getTracks() ?? []) track.stop();
    resources.voiceMeterStop?.();
    stopComposerTyping();
    resources.agentActivityLabels.clear();
    resources.turnRuntimes.clear();
    resources.browserErrors.clear();
    resources.browserOpenRequests.clear();
    resources.importTargetAgents.clear();
    resources.threadImports.clear();
    resources.sendingThreadDrafts.clear();
    resources.seenMessageIds.clear();
    resources.draftSelections.clear();
    resources.runtimeSettingsSaveTails.clear();
    resources.runtimeSettingsAttempts.clear();
  });

  function closeServerQueueEdits(): void {
    const agentId = editingAgentId();
    const serverId = editingServerId();
    if (agentId && serverId && serverId !== LOCAL_SERVER_ID) {
      const backup = editingDraftBackup() ?? EMPTY_DRAFT;
      setDrafts((current) => ({ ...current, [composerDraftKey({ agentId, serverId })]: backup }));
      setEditingAgentId(null);
      setEditingServerId(null);
      setEditingEditId(null);
      setEditingDeliveryId(null);
      setEditingDraftBackup(null);
      setEditingOriginalAttachmentIds([]);
      setEditingOriginalText(undefined);
      setEditingPendingSave(null);
      if (persistDrafts) clearStoredQueueEdit();
    }
    const threadEdit = threadQueueEdit();
    if (threadEdit && isServerDraftKey(threadEdit.draftKey)) {
      setThreadDrafts((current) => ({ ...current, [threadEdit.draftKey]: threadEdit.backup }));
      setThreadQueueEdit(null);
      if (persistDrafts) clearStoredThreadQueueEdit();
    }
  }

  function openAccountDrafts(accountId: string): void {
    const previous = draftsAccountId();
    if (previous === accountId) return;
    setDraftsAccountId(accountId);
    if (!previous) return;
    closeServerQueueEdits();
    resources.seenMessageIds.clear();
    resources.draftSelections.clear();
    resources.agentActivityLabels.clear();
    resources.turnRuntimes.clear();
    resources.runtimeSettingsSaveTails.clear();
    resources.runtimeSettingsAttempts.clear();
    setDrafts((current) => draftsOfAccount(current, accountId, previous));
    setChannelDrafts((current) => draftsOfAccount(current, accountId, previous));
    setThreadDrafts((current) => draftsOfAccount(current, accountId, previous));
  }

  return {
    openAccountDrafts,
    startSkillCreation(target: { serverId: string; agentId: string }) {
      const key = composerDraftKey(target);
      setDrafts((current) => ({ ...current, [key]: appendSkillCreationRequest(current[key] ?? EMPTY_DRAFT) }));
      setComposerFocusRequest((value) => value + 1);
    },
    appendSkillExample(
      target: { serverId: string; agentId: string },
      skill: Pick<MarketplaceSkillDetail, "id" | "name" | "examplePrompt">,
    ) {
      const key = composerDraftKey(target);
      setDrafts((current) => ({ ...current, [key]: appendSkillExample(current[key] ?? EMPTY_DRAFT, skill) }));
      setComposerFocusRequest((value) => value + 1);
    },
    appendPluginPrompt(target: { serverId: string; agentId: string }, prompt: string) {
      const key = composerDraftKey(target);
      setDrafts((current) => ({ ...current, [key]: appendDraftText(current[key] ?? EMPTY_DRAFT, prompt) }));
      setComposerFocusRequest((value) => value + 1);
    },
    startFeedbackFix(target: { serverId: string; agentId: string }, number: number, prompt: string) {
      const key = composerDraftKey(target);
      const draft = drafts()[key] ?? EMPTY_DRAFT;
      const next = appendDraftText(draft, prompt);
      setDrafts((current) => ({ ...current, [key]: next }));
      setFeedbackFixes((current) => ({
        ...current,
        [key]: { number, before: draft.text, request: prompt.trim() },
      }));
      setComposerFocusRequest((value) => value + 1);
    },
    cancelFeedbackFix(target: { serverId: string; agentId: string }) {
      const key = composerDraftKey(target);
      const fix = feedbackFixes()[key];
      if (!fix) return;
      setDrafts((current) => {
        const draft = current[key] ?? EMPTY_DRAFT;
        return { ...current, [key]: { ...draft, text: draftWithoutFix(draft.text, fix) } };
      });
      setFeedbackFixes(({ [key]: _cancelled, ...rest }) => rest);
      setComposerFocusRequest((value) => value + 1);
    },
    feedbackFixes,
    promptSuggestions,
    showPromptSuggestion(key: string, suggestion: PromptSuggestion) {
      setPromptSuggestions((current) => {
        current[key] = suggestion;
      });
    },
    clearPromptSuggestion(key: string) {
      if (!untrack(() => promptSuggestions[key])) return;
      setPromptSuggestions((current) => {
        delete current[key];
      });
    },
    ...promptSubmissions,
    typedPromptAnswers,
    keepTypedPromptAnswers(key: string, answers: Record<string, string> | undefined) {
      setTypedPromptAnswers((kept) => {
        if (!answers) {
          delete kept[key];
          return;
        }
        kept[key] = answers;
        for (const oldest of Object.keys(kept).slice(0, -TYPED_PROMPT_ANSWERS_LIMIT)) delete kept[oldest];
      });
      setUnsentPromptAnswers((unsent) => {
        if (unsent.has(key) === (answers !== undefined)) return unsent;
        const next = new Set(unsent);
        if (answers) next.add(key);
        else next.delete(key);
        return next;
      });
    },
    settleTypedPromptAnswers,
    clearTypedPromptAnswers() {
      setTypedPromptAnswers((kept) => {
        for (const key of Object.keys(kept)) delete kept[key];
      });
      settleTypedPromptAnswers(() => true);
    },
    appendChannelText(target: { serverId: string; channelId: string }, text: string) {
      const key = composerDraftKey({ serverId: target.serverId, agentId: target.channelId });
      setChannelDrafts((current) => ({ ...current, [key]: appendDraftText(current[key] ?? EMPTY_DRAFT, text) }));
      setComposerFocusRequest((value) => value + 1);
    },
    stopComposerTyping,
    drafts,
    setDrafts,
    channelDrafts,
    setChannelDrafts,
    threadDrafts,
    setThreadDrafts,
    threadQueueEdit,
    setThreadQueueEdit,
    editingAgentId,
    setEditingAgentId,
    editingServerId,
    setEditingServerId,
    editingEditId,
    setEditingEditId,
    editingDeliveryId,
    setEditingDeliveryId,
    editingDraftBackup,
    setEditingDraftBackup,
    editingOriginalAttachmentIds,
    setEditingOriginalAttachmentIds,
    editingOriginalText,
    setEditingOriginalText,
    editingPendingSave,
    setEditingPendingSave,
    persistDrafts,
    composerFocusRequest,
    setComposerFocusRequest,
    pendingSends,
    attachmentUploads,
    restoredAttachmentDraftKeys,
    conversationErrors,
    setConversationErrors,
    forgetKeptVoiceRecordings,
    conversationErrorRuns,
    setConversationErrorRuns,
    composerErrors,
    setComposerErrors,
    composerErrorReferences,
    setComposerErrorReferences,
    voicePhase,
    setVoicePhase,
    voiceModelProgress,
    setVoiceModelProgress,
    voiceElapsedSeconds,
    setVoiceElapsedSeconds,
    voiceLiveTranscript,
    setVoiceLiveTranscript,
    voiceLivePreview,
    setVoiceLivePreview,
    voiceThreadKey,
    setVoiceThreadKey,
    voiceLevels,
    setVoiceLevels,
    trackShownConversation,
    voiceStopNotice,
    setVoiceStopNotice,
    voiceLanguageChoice,
    setVoiceLanguageChoice,
    gptLiveVoiceOffer,
    setGptLiveVoiceOffer,
    browserPipBounds,
    setBrowserPipBounds,
    browserWindowOpen,
    setBrowserWindowOpen,
    browserWindowBounds,
    setBrowserWindowBounds,
    sidePanelWidth,
    setSidePanelWidth,
    resources,
  };
}

type TasksPageDraft = Pick<ComposerDraft, "text" | "attachments"> & { sendingId?: string };

export function createServerConversationState(keepSidePanelFiles = false, desktopServerId?: string) {
  const [tasksPageDrafts, setTasksPageDrafts] = createStore<Record<string, Record<string, TasksPageDraft>>>({});
  onCleanup(() => {
    if (desktopServerId) {
      const unsent = untrack(() =>
        Object.values(tasksPageDrafts)
          .flatMap((drafts) => Object.values(drafts))
          .filter((draft) => !draft.sendingId)
          .flatMap((draft) => draft.attachments.map((file) => file.id)),
      );
      for (const id of unsent) discardDraft(conversationPort().agent, id, desktopServerId);
    }
    setTasksPageDrafts(() => ({}));
  });
  const storedSidePanels = keepSidePanelFiles ? readStoredSidePanels() : { shown: false, side: {} };
  const [showComposerActions, setShowComposerActions] = createSignal(false);
  const [importingDrafts, setImportingDrafts] = createSignal<ReadonlySet<string>>(new Set());
  const [pastePreviews, setPastePreviews] = createSignal<readonly PastePreview[]>([]);
  const [submitting, setSubmitting] = createSignal(false);
  const [markingRead, setMarkingRead] = createSignal(false);
  const [dropActive, setDropActive] = createSignal(false);
  const [rightPanels, setRightPanels] = createSignal<Record<string, RightPanelMode>>({});
  const [browserTakeoverPageRequest, setBrowserTakeoverPageRequest] = createSignal<{
    agentId: string;
    tabId: string;
  } | null>(null);
  const [sidePanels, setSidePanels] = createStore<SidePanelsState>({
    side: storedSidePanels.side,
    splits: {},
    subagents: {},
    threads: {},
    teammates: {},
  });
  const [sidePanelShown, setSidePanelShown] = createSignal(storedSidePanels.shown);
  if (keepSidePanelFiles) writeSidePanelsOnChange(sidePanels, rightPanels);
  const [settingsProvider, setSettingsProvider] = createSignal<AgentProviderId>("codex");
  const [settingsModel, setSettingsModel] = createSignal<AgentModelId>("gpt-6.3-astra");
  const [settingsReasoning, setSettingsReasoning] = createSignal<AgentReasoningEffort>("medium");
  const [browserAddress, setBrowserAddress] = createSignal("https://www.google.com");
  const ownPreviewPage = previewPageOwner();
  onCleanup(() => ownPreviewPage());
  const [sidebarFilePreview, showPreview] = createSignal<SidebarFilePreview | null>(null);
  function setSidebarFilePreview(file: SidebarFilePreview | null): void {
    ownPreviewPage(file?.preview?.pageUrl);
    showPreview(file);
  }
  const [openReactionMessageId, setOpenReactionMessageId] = createSignal<string | null>(null);
  const [expandedEmojiMessageId, setExpandedEmojiMessageId] = createSignal<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = createSignal<string | null>(null);
  const [chatSearchOpen, setChatSearchOpen] = createSignal(false);
  const [chatSearchQuery, setChatSearchQuery] = createSignal("");
  const [chatSearchMatches, setChatSearchMatches] = createSignal<ChatSearchMatch[]>([]);
  const [activeChatSearchIndex, setActiveChatSearchIndex] = createSignal(-1);
  const [chatSearchMessageIds, setChatSearchMessageIds] = createSignal<string[]>([]);
  const [chatSearchTotal, setChatSearchTotal] = createSignal(0);
  const [sideQuestions, setSideQuestions] = createStore<Record<string, SideQuestionState>>({});
  const [chatBrowserWindowBridges, setChatBrowserWindowBridges] = createSignal(0);
  const voiceSessions = createVoiceSessions();
  reportUnsavedWork("voice-sessions", () => (voiceSessions.activeChat() === null ? [] : ["voice"]));
  reportUnsavedWork("tasks-page", () =>
    Object.values(tasksPageDrafts)
      .flatMap((drafts) => Object.values(drafts))
      .some(hasDraftContent)
      ? ["draft"]
      : [],
  );
  reportUnsavedWork("side-questions", () =>
    Object.values(sideQuestions).some((question) => question.draft.trim() !== "") ? ["draft"] : [],
  );

  return {
    tasksPageDrafts,
    setTasksPageDrafts,
    showComposerActions,
    setShowComposerActions,
    importingDrafts,
    setImportingDrafts,
    pastePreviews,
    setPastePreviews,
    submitting,
    setSubmitting,
    markingRead,
    setMarkingRead,
    dropActive,
    setDropActive,
    rightPanels,
    setRightPanels,
    browserTakeoverPageRequest,
    setBrowserTakeoverPageRequest,
    sidePanels,
    setSidePanels,
    sidePanelShown,
    setSidePanelShown,
    settingsProvider,
    setSettingsProvider,
    settingsModel,
    setSettingsModel,
    settingsReasoning,
    setSettingsReasoning,
    browserAddress,
    setBrowserAddress,
    sidebarFilePreview,
    setSidebarFilePreview,
    openReactionMessageId,
    setOpenReactionMessageId,
    expandedEmojiMessageId,
    setExpandedEmojiMessageId,
    copiedMessageId,
    setCopiedMessageId,
    chatSearchOpen,
    setChatSearchOpen,
    chatSearchQuery,
    setChatSearchQuery,
    chatSearchMatches,
    setChatSearchMatches,
    activeChatSearchIndex,
    setActiveChatSearchIndex,
    chatSearchMessageIds,
    setChatSearchMessageIds,
    chatSearchTotal,
    setChatSearchTotal,
    sideQuestions,
    setSideQuestions,
    chatBrowserWindowBridges,
    setChatBrowserWindowBridges,
    voiceSessions,
  };
}

type StableConversationState = ReturnType<typeof createStableConversationState>;

export function followBrowserWindowEvents(
  state: Pick<StableConversationState, "setBrowserWindowOpen" | "setBrowserWindowBounds">,
) {
  onCleanup(
    conversationPort().browser.onWindowEvent((event) => {
      if (event.type === "action") return;
      if (event.type === "bounds-changed") {
        state.setBrowserWindowBounds(event.bounds);
        storeBounds(BROWSER_WINDOW_STORAGE_KEY, event.bounds);
        return;
      }
      state.setBrowserWindowOpen(false);
    }),
  );
}

export function closeBrowserWindowWithServerScope(
  state: Pick<StableConversationState, "browserWindowOpen" | "setBrowserWindowOpen">,
) {
  onCleanup(() => {
    if (!untrack(state.browserWindowOpen)) return;
    state.setBrowserWindowOpen(false);
    void conversationPort().browser.closeWindow();
  });
}

export function createConversationController(props: Pick<ConversationProps, "onTypingChange">, persistDrafts = true) {
  return { ...createStableConversationState(props, persistDrafts), ...createServerConversationState() };
}
