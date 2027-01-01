import {
  type ConversationMessage,
  DEFAULT_SPEECH_SETTINGS,
  GLIDE_USAGE_ID,
  isLocalSpeechModelId,
  LOCAL_SERVER_ID,
  localSpeechModel,
  SCREEN_ASSISTANT_QUEUE_LIMIT,
  type SpeechModelStatus,
  VOICE_AUDIO_LIMITS,
  VOICE_MODELS,
  type VoiceModelId,
  type VoiceModelStatus,
} from "@openbot/contracts/ipc";
import { GOODBYE_LIMIT_MS, type VoiceCallEnding, voiceCallEnding } from "@openbot/contracts/voice-call-ending";
import type { VoicePhase } from "@openbot/ui/features/conversation/VoicePill";
import { currentText } from "@openbot/ui/text";
import {
  createLoudnessTracker,
  isDigitallySilent,
  recordingToSamples,
  recordingToWav,
  samplesAreSilent,
  samplesToWav,
  withoutOuterSilence,
} from "@openbot/ui/voice-recording";
import { createEffect, createStore, onCleanup } from "solid-js";
import { desktopAnalytics } from "../../../analytics";
import { duckSpeech, holdSpeech, releaseSpeech, type SpeechAgent, speechReading } from "../../speech/speech-playback";
import { speechPort, type VoiceCapturePort } from "../../speech/speech-port";
import {
  type DictatedReplyEnd,
  dropDictatedReply,
  forgetDictatedMessage,
  forgetVoiceTurns,
  noteDictatedMessage,
  onDictatedReplyEnd,
  onDictatedReplyStart,
  sayGoodbye,
} from "../../speech/speech-replies";
import { EMPTY_DRAFT } from "../composer-draft";
import type { ConversationRuntime } from "../conversation-runtime";
import type { ComposerDraft, ConversationTarget } from "../conversation-types";
import { createSmartTurn, SMART_TURN_MINIMUM_PAUSE_MS } from "../smart-turn";
import { createSpeechCheck, SPEECH_CHECK_WINDOW_MS } from "../speech-check";
import { createInterruptionCheck, type InterruptionCheck, normalizeInto } from "../voice-interruption-check";
import { createSpeechLevel, type SpeechLevel } from "../voice-speech-level";
import {
  microphoneName,
  notUnderstoodError,
  silentMicrophoneText,
  voiceCaptureError,
  voiceTranscriptionError,
} from "../voice-status";
import { createTalkControl } from "../voice-talk-mode";
import { createVoiceTap, screenCommandWav, type VoiceTap } from "../voice-tap";
import type { VoiceSend } from "./composer-actions";
import { announceGlideListening } from "./glide-listening";
import { createLayeredVoiceCall } from "./layered-voice-call";
import { LEVEL_INTERVAL_MS, quietLevels } from "./live-voice-levels";
import { usesUnsavedDefaultModel } from "./voice-store";

const SPEECH_LOUDNESS = 0.3;
const EARLIER_VOICE_MAXIMUM_DB = 36;
const MODEL_CHECK_MS = 80;
const SPEECH_START_MS = 240;
const SCREEN_COMMAND_START_MS = 160;
const SOUND_GAP_MS = 400;
const EARLY_TRANSCRIPTION_MS = 320;
const EARLY_ASK_MS = 240;
const REPLY_SPEECH_LOUDNESS = 0.5;
const REPLY_SPEECH_START_MS = 400;
const FAST_REPLY_SPEECH_START_MS = 320;
const DUCK_START_MS = 160;
const DUCK_GAP_MS = 480;
const LISTENING_SOUND =
  /^(?:m+|h+m+|m+h+m*|(?:u+h+|a+h+|m+)[\s-]*h+[mua]+h*|a+ha+)(?:[\s,.-]+(?:m+|h+m+|m+h+m*|u+h+|h+u+h+))*[\s.,!…]*$/iu;
const HOLD_WORDS_MS = 2_000;
const WORD = /[\p{L}\p{N}]/u;
const SILENT_RECORDING_MS = 4_000;
const TURN_MAXIMUM_SECONDS = 120;
const RESTART_QUIET_MS = 600;
const AUDIBLE_REPLY_LEVEL = 0.3;
const QUIET_MICROPHONE_LOUDNESS = 0.05;
const UNHEARD_REPLY_MS = 800;
const LEAD_IN_MS = 1_000;
const VOICE_HEARD_MS = 160;
const QUIET_SPEECH_MAXIMUM_MS = 30_000;
const RECORDING_SLICE_MS = 1_200;
const SILENT_MICROPHONE_MS = 8_000;
const SILENT_HOLD_MICROPHONE_MS = 1_500;
const RECORDING_TYPE = "audio/webm;codecs=opus";
const RECORDING_BITS_PER_SECOND = 32_000;

function atSpeechLevel(tap: VoiceTap): Pick<VoiceTap, "latest"> {
  return {
    latest(milliseconds) {
      const samples = tap.latest(milliseconds);
      return normalizeInto(samples, samples);
    },
  };
}

function createRecorder(stream: MediaStream): MediaRecorder {
  return MediaRecorder.isTypeSupported(RECORDING_TYPE)
    ? new MediaRecorder(stream, { mimeType: RECORDING_TYPE, audioBitsPerSecond: RECORDING_BITS_PER_SECOND })
    : new MediaRecorder(stream);
}

function currentRecording(turn: Turn): Recording {
  return {
    recorder: turn.recorder,
    chunks: turn.chunks,
    startedAt: turn.startedAt,
    interrupted: turn.interrupted,
    heldCheck: turn.heldCheck,
    openMicrophone: turn.openMicrophone,
    voiceDb: turn.level.turnLoudestDb(),
  };
}

type VoiceConversationStep = "starting" | "listening" | "transcribing" | "waiting";

interface VoiceConversationState {
  phase: VoiceConversationStep;
  muted: boolean;
  offline: boolean;
  heard: string;
  error: string | null;
  settingsHelpError: string | null;
  unheard: boolean;
  levels: number[];
  speaking: boolean;
  downloadProgress: number | null;
}

interface VoiceCaptureDeps {
  serverId: string;
  voice: VoiceCapturePort;
  serverOnline: () => boolean;
}

interface ScreenVoiceDeps extends VoiceCaptureDeps {
  agentId?: string;
  taskId?: never;
  startMuted?: never;
  screenCommand: (text: string, utteranceId?: number) => Promise<boolean>;
  screenUtterance?: (phase: "start" | "end" | "cancel", utteranceId: number) => void;
  quick?: boolean;
}

interface VoiceConversationDeps extends VoiceCaptureDeps {
  agentId: string;
  taskId: string | null;
  startMuted: boolean;
  screenCommand?: never;
  agent: Pick<ConversationRuntime["agent"], "importAttachmentData" | "discardDraftAttachment">;
  hearsAudio: () => boolean;
  submit: (
    draft: ComposerDraft,
    target: ConversationTarget,
    submittedSnapshot: ComposerDraft,
    voice: VoiceSend,
  ) => Promise<boolean>;
  progressUpdate: (message: ConversationMessage) => boolean;
  layered: boolean;
  keepsRecording: boolean;
  inChannel: boolean;
  agentName: () => string | undefined;
  end: () => void;
  keepWords: (words: string) => void;
  showFailure: (message: string) => void;
  offerLanguageChoice: ((target: ConversationTarget) => void) | undefined;
}

interface Recording {
  recorder: MediaRecorder;
  chunks: Blob[];
  startedAt: number;
  interrupted: boolean;
  heldCheck: Promise<void> | undefined;
  openMicrophone: boolean;
  voiceDb?: number;
  utterance?: { id: number; ended: boolean };
}

interface SpokenCommand {
  recording: Recording;
  spoken: Promise<string> | undefined;
  stopped: Promise<void>;
  durationMs: number;
}

interface LostRecording {
  recording: Recording;
  inHold: boolean;
  stopped: Promise<void>;
}

interface Turn extends Recording {
  own: number;
  stream: MediaStream;
  context: AudioContext | undefined;
  tap?: VoiceTap;
  smartTurn?: ReturnType<typeof createSmartTurn>;
  speechCheck?: ReturnType<typeof createSpeechCheck>;
  sound?: { at: number; enough: boolean };
  early?: Promise<string>;
  asking?: Promise<string>;
  interruption: InterruptionCheck | undefined;
  timers: Array<ReturnType<typeof setInterval>>;
  spoke: boolean;
  quietSpeechAt: number;
  roomNoise: boolean;
  heardOverReplyAt: number;
  voiceHeard: boolean;
  level: SpeechLevel;
}

export function createVoiceConversation(deps: VoiceConversationDeps | ScreenVoiceDeps) {
  const commands: SpokenCommand[] = [];
  const target = {
    agentId: deps.agentId ?? GLIDE_USAGE_ID,
    serverId: deps.serverId,
    taskId: deps.taskId ?? undefined,
  };
  const isTarget = (agent: SpeechAgent) =>
    agent.serverId === target.serverId && agent.agentId === target.agentId && agent.taskId === target.taskId;
  const quick = Boolean(deps.screenCommand && deps.quick);
  const notifyUtterance = deps.screenCommand && deps.quick ? deps.screenUtterance : undefined;
  let nextUtteranceId = 0;
  const layered =
    !deps.screenCommand && deps.layered ? createLayeredVoiceCall(target, userTalks, deps.keepWords) : undefined;
  const answersFast = quick || layered !== undefined;
  let missedSpeech = false;
  const replySpeechStartMs = layered ? FAST_REPLY_SPEECH_START_MS : REPLY_SPEECH_START_MS;
  const speechStartMs = quick ? SCREEN_COMMAND_START_MS : SPEECH_START_MS;
  let step: VoiceConversationStep = quick ? "listening" : "starting";
  let muted = quick || deps.startMuted === true;
  const [state, setState] = createStore<VoiceConversationState>({
    phase: step,
    muted,
    offline: false,
    heard: "",
    error: null,
    settingsHelpError: null,
    unheard: false,
    levels: quietLevels(),
    speaking: false,
    downloadProgress: null,
  });
  let generation = 0;
  let captureRequest = 0;
  let disposed = false;
  let endedGeneration: number | undefined;
  let finishing: Promise<void> = Promise.resolve();
  let keptAfterEnd = false;
  let turn: Turn | undefined;
  let preparation: "idle" | "loading" | "ready" = "idle";
  let releaseWhenListening = false;
  let cloud = false;
  let smartTurnEnabled = false;
  let turnEndSilenceMs: number = DEFAULT_SPEECH_SETTINGS.turnPauseMs;
  let online = true;
  let held = false;
  let heldAt: number | undefined;
  let heldReplyEnded = false;
  let silentMicrophoneNotice: string | null = null;
  let lostRecordings: LostRecording[] = [];
  let reopenedAfterEnd = false;
  let reopenedAfterSilence = false;
  let followingReplies = 0;
  let sentHeard = "";
  let waitingSend = 0;
  let sending = 0;
  const startedAt = performance.now();
  let sentTurns = 0;
  let leaving = false;
  const serverKind = deps.serverId === LOCAL_SERVER_ID ? "local" : "remote";
  let ownServer = false;
  let usesDefaultParakeet = false;
  const downloadListeners: Array<() => void> = [];
  const downloads: Array<{ modelId: string; bytes: number; share: number }> = [];
  const transcription = () => {
    if (ownServer) return "server";
    return cloud ? "cloud" : "local";
  };
  const elapsedMs = (since: number) => Math.max(0, Math.round(performance.now() - since));
  const acceptingSpeech = () => step === "listening" || (quick && step === "transcribing");

  const glideListening = deps.screenCommand ? announceGlideListening() : undefined;
  glideListening?.set(!muted);

  const setUnheard = (unheard: boolean) =>
    setState((draft) => {
      draft.unheard = unheard;
    });
  const stale = (own: number) =>
    disposed ? Boolean(deps.screenCommand) || own !== endedGeneration : own !== generation;
  const speaking = (current: Turn) => current.spoke || releaseWhenListening || talk.holding();

  const talk = createTalkControl({
    muted: () => muted,
    applyMute,
    toggleMute,
    modeChanged() {
      forgetRelease();
      setUnheard(false);
      settleHeldRecordings(true);
      if (step === "listening") finishLostRecording();
    },
    pressed() {
      forgetRelease();
      if (leaving) return;
      setUnheard(false);
      if (step === "waiting" && sending === 0) holdReply();
      if (muted) applyMute(false);
    },
    released(cancelled, durationMs) {
      const minimumHoldMs = 300;
      const submit = !cancelled && durationMs >= minimumHoldMs;
      settleHeldRecordings(submit);
      if (cancelled) releaseWhenListening = false;
      if (muted) {
        if (step === "listening" && !finishLostRecording() && held) void resumeReply();
        return;
      }
      if (quick) {
        releaseTalk(submit);
        return;
      }
      if (cancelled) {
        applyMute(true);
        return;
      }
      if (submit && lostRecordings.length > 0) {
        if (turn) keepLostRecording(turn);
        setMuted(true);
        releaseMicrophone();
        if (step === "listening") finishLostRecording();
      } else if (submit && turn?.spoke && (step === "transcribing" || step === "waiting")) {
        releaseWhenListening = true;
      } else {
        releaseTalk(submit);
      }
    },
  });

  function userTalks(): boolean {
    return turn?.spoke === true || lostRecordings.length > 0 || talk.holding() || step === "transcribing";
  }

  function forgetRelease(): void {
    releaseWhenListening = false;
    if (turn) turn.interrupted = false;
  }

  function interruptTalking(): void {
    if (talk.holding()) {
      if (turn) turn.interrupted = true;
      for (const { recording, inHold } of lostRecordings) if (inHold) recording.interrupted = true;
    }
    talk.actions.stopTalking();
  }

  function setStep(next: VoiceConversationStep): void {
    step = next;
    if (next === "listening" && releaseWhenListening) {
      releaseWhenListening = false;
      queueMicrotask(() => {
        if (talk.push() && !talk.holding() && !disposed) releaseTalk();
      });
    }
    setState((draft) => {
      draft.phase = next;
    });
  }

  function setMuted(next: boolean): void {
    muted = next;
    glideListening?.set(!next);
    setState((draft) => {
      draft.muted = next;
    });
  }

  function showSilentMicrophone(stream: MediaStream): void {
    if (state.error !== null) return;
    const notice = silentMicrophoneText(microphoneName(stream));
    silentMicrophoneNotice = notice;
    setState((draft) => {
      draft.error = notice;
    });
  }

  function clearSilentMicrophone(): void {
    const notice = silentMicrophoneNotice;
    if (notice === null) return;
    silentMicrophoneNotice = null;
    if (state.error === notice)
      setState((draft) => {
        draft.error = null;
      });
  }

  function showNoSpeechAfterHold(): void {
    if (disposed || !online || !talk.push() || talk.holding() || state.error !== null) return;
    setState((draft) => {
      draft.error = currentText().t("composer.voice.noSpeechDetected");
    });
  }

  function replyStarted(agent: SpeechAgent): void {
    if (!isTarget(agent)) return;
    if (held) {
      if (heldReplyEnded) heldReplyEnded = false;
      else followingReplies += 1;
      return;
    }
    if (userTalks()) {
      held = true;
      heldAt = performance.now();
      heldReplyEnded = false;
      holdSpeech(target);
      return;
    }
    if (step !== "listening" || sending > 0) {
      followingReplies += 1;
      return;
    }
    setStep("waiting");
    setState((draft) => {
      draft.heard = sentHeard;
      draft.levels = quietLevels();
    });
  }

  function replyEnded(agent: SpeechAgent, end: DictatedReplyEnd): void {
    if (!isTarget(agent)) return;
    if (followingReplies > 0) followingReplies -= 1;
    else if (held) heldReplyEnded = true;
    else if (step === "waiting")
      resumeListening(userSpeaksOverReplyEnd() || (layered !== undefined && turn?.sound !== undefined));
    if (end === "failed" && online)
      setState((draft) => {
        draft.error = currentText().t("conversation.voice.replyFailed");
      });
  }

  const stopReplyStart = deps.screenCommand ? undefined : onDictatedReplyStart(replyStarted);
  const stopReplyEnd = deps.screenCommand ? undefined : onDictatedReplyEnd(replyEnded);

  createEffect(deps.serverOnline, (next) => {
    if (next === online) return;
    online = next;
    if (!next) {
      generation += 1;
      lostRecordings = [];
      releaseTurn();
      dropReply();
      setStep("listening");
      setState((draft) => {
        draft.offline = true;
        draft.heard = "";
        draft.levels = quietLevels();
        draft.error = currentText().t("conversation.voice.offline");
      });
      return;
    }
    setState((draft) => {
      draft.offline = false;
      draft.error = null;
    });
    if (preparation === "ready" && step === "listening") void listen();
  });

  function showDownload(status: VoiceModelStatus | SpeechModelStatus): void {
    const index = downloads.findIndex((download) => download.modelId === status.modelId);
    if (index < 0 || status.phase !== "downloading" || disposed) return;
    if (preparation === "ready" && step !== "starting") waitForDownload();
    downloads.forEach((download, position) => {
      if (position < index) download.share = 1;
    });
    const current = downloads[index];
    if (current) current.share = (status.progress ?? 0) / 100;
    const total = downloads.reduce((sum, download) => sum + download.bytes, 0);
    const received = downloads.reduce((sum, download) => sum + download.share * download.bytes, 0);
    setState((draft) => {
      draft.downloadProgress = Math.min(100, Math.floor((received / total) * 100));
    });
  }

  function planDownloads(
    speechModel: SpeechModelStatus | null,
    dictationModelId: VoiceModelId | null,
    dictationStatuses: VoiceModelStatus[] | null,
  ): void {
    downloads.length = 0;
    const localSpeech = speechModel ? localSpeechModel(speechModel.modelId) : undefined;
    if (speechModel && localSpeech && speechModel.phase !== "ready")
      downloads.push({ modelId: localSpeech.id, bytes: localSpeech.bytes, share: 0 });
    const dictation = VOICE_MODELS.find((candidate) => candidate.id === dictationModelId);
    const dictationStatus = dictationStatuses?.find((status) => status.modelId === dictationModelId);
    if (dictation?.kind === "local" && dictationStatus?.phase !== "ready")
      downloads.push({ modelId: dictation.id, bytes: dictation.bytes, share: 0 });
  }

  function removeDownloadListeners(): void {
    for (const stop of downloadListeners.splice(0)) stop();
  }

  function stopDownloadProgress(): void {
    removeDownloadListeners();
    setState((draft) => {
      draft.downloadProgress = null;
    });
  }

  function waitForDownload(): void {
    generation += 1;
    releaseTurn();
    setStep("starting");
  }

  function requireReady(model: VoiceModelStatus): void {
    if (model.phase !== "ready")
      throw new Error(currentText().errorMessage(model.message, currentText().t("composer.voice.prepareFailed")));
  }

  function showStartFailure(error: unknown): void {
    setStep("listening");
    setMuted(true);
    setState((draft) => {
      draft.error = currentText().errorMessage(error, currentText().t("conversation.voice.error"));
    });
  }

  async function resultUnlessChecking(preparing: Promise<VoiceModelStatus>): Promise<VoiceModelStatus | null> {
    const checking = new Promise<null>((resolve) => setTimeout(resolve, MODEL_CHECK_MS, null));
    const result = await Promise.race([preparing, checking]);
    return result ?? (state.downloadProgress === null ? null : preparing);
  }

  async function finishModelCheck(preparing: Promise<VoiceModelStatus>): Promise<void> {
    try {
      requireReady(await preparing);
      if (!disposed && step === "starting") void listen();
    } catch (error) {
      if (disposed) return;
      generation += 1;
      releaseTurn();
      preparation = "idle";
      showStartFailure(error);
    } finally {
      stopDownloadProgress();
    }
  }

  async function start(): Promise<void> {
    const own = generation;
    const analytics = desktopAnalytics.scope();
    const startingAt = performance.now();
    preparation = "loading";
    let checking = false;
    try {
      const speech = speechPort().voice;
      downloadListeners.push(speech.onSpeechModelStatus(showDownload), deps.voice.onModelStatus(showDownload));
      const [server, speechSettings, plannedSettings] = await Promise.all([
        speech.getServer(),
        speech.getSpeechSettings().catch(() => DEFAULT_SPEECH_SETTINGS),
        deps.voice.getSettings(),
      ]);
      turnEndSilenceMs = answersFast
        ? Math.min(speechSettings.smartTurn ? 650 : 500, speechSettings.turnPauseMs)
        : speechSettings.turnPauseMs;
      smartTurnEnabled = speechSettings.smartTurn && turnEndSilenceMs > SMART_TURN_MINIMUM_PAUSE_MS;
      const speechModel = deps.screenCommand || server?.routes.speech ? null : await speech.getSpeechModelStatus();
      const dictationStatuses =
        speechModel && speechModel.phase !== "ready" ? await speech.getModelStatuses().catch(() => null) : null;
      planDownloads(speechModel, server?.routes.dictation ? null : plannedSettings.modelId, dictationStatuses);
      if (speechModel && speechModel.phase !== "ready") {
        const downloadAt = performance.now();
        const status = await speech.downloadSpeechModel().catch((error: unknown) => {
          analytics.track("speech_model_action", {
            action: "download",
            entry_point: "voice_conversation",
            result: "failed",
            duration_ms: elapsedMs(downloadAt),
            failure_code: "download_failed",
          });
          throw error;
        });
        analytics.track("speech_model_action", {
          action: "download",
          entry_point: "voice_conversation",
          result: status.phase === "ready" ? "succeeded" : "failed",
          duration_ms: elapsedMs(downloadAt),
          ...(status.phase === "ready"
            ? {}
            : { failure_code: status.phase === "missing" ? "cancelled" : "download_failed" }),
        });
        if (status.phase !== "ready") throw new Error(status.message ?? currentText().t("conversation.voice.error"));
      }
      if (own !== generation || disposed) return;
      if (speechModel && isLocalSpeechModelId(speechModel.modelId)) void speech.warmSpeech().catch(() => undefined);
      const preparing = deps.voice.prepareModel();
      const [settings, model] = await Promise.all([
        speechModel ? deps.voice.getSettings() : plannedSettings,
        deps.screenCommand ? resultUnlessChecking(preparing) : preparing,
      ]);
      if (own !== generation || disposed) return;
      if (model) requireReady(model);
      await layered?.start();
      if (own !== generation || disposed) return;
      if (!deps.screenCommand && !layered && !deps.inChannel && deps.taskId === null)
        void speech.prepareAgent(deps.agentId, deps.serverId).catch(() => undefined);
      const selected = VOICE_MODELS.find((candidate) => candidate.id === settings.modelId);
      ownServer = server?.routes.dictation === true;
      usesDefaultParakeet = usesUnsavedDefaultModel(settings, server);
      cloud = !ownServer && selected?.kind === "cloud";
      preparation = "ready";
      if (!model) {
        checking = true;
        void finishModelCheck(preparing);
      }
      analytics.track("voice_conversation_action", {
        action: "start",
        server_kind: serverKind,
        result: "succeeded",
        transcription: transcription(),
        duration_ms: elapsedMs(startingAt),
      });
      await listen();
    } catch (error) {
      if (own !== generation || disposed) return;
      analytics.track("voice_conversation_action", {
        action: "start",
        server_kind: serverKind,
        result: "failed",
        duration_ms: elapsedMs(startingAt),
        failure_code: "load_failed",
      });
      showStartFailure(error);
    } finally {
      if (preparation === "loading") preparation = "idle";
      if (!checking) stopDownloadProgress();
    }
  }

  async function listen(): Promise<void> {
    releaseTurn();
    const own = ++generation;
    setStep("listening");
    setState((draft) => {
      draft.heard = "";
      draft.levels = quietLevels();
    });
    await openTurn(own);
  }

  function settleHeldRecordings(submit: boolean): void {
    if (submit) for (const lost of lostRecordings) lost.inHold = false;
    else lostRecordings = lostRecordings.filter((lost) => !lost.inHold);
  }

  function keepLostRecording(current: Turn): void {
    const { recorder } = current;
    const stopped =
      recorder.state === "inactive"
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            recorder.addEventListener("stop", () => resolve(), { once: true });
          });
    lostRecordings.push({ recording: currentRecording(current), stopped, inHold: talk.holding() });
  }

  function finishLostRecording(): boolean {
    const [lost] = lostRecordings;
    if (!lost || lost.inHold) return false;
    lostRecordings.shift();
    generation += 1;
    const own = generation;
    setStep("transcribing");
    setState((draft) => {
      draft.levels = quietLevels();
    });
    finishing = lost.stopped.then(() => finishTurn(lost.recording, own));
    if (turn) turn.own = own;
    else void openTurn(own);
    return true;
  }

  function userSpeaksOverReplyEnd(): boolean {
    return turn !== undefined && !talk.push() && performance.now() - turn.heardOverReplyAt < RESTART_QUIET_MS;
  }

  function resumeListening(keepRecording = false): void {
    if (leaving || finishLostRecording()) return;
    if (!turn) {
      void listen();
      return;
    }
    turn.own = ++generation;
    if (!speaking(turn)) {
      forgetSound(turn);
      if (keepRecording) turn.quietSpeechAt = performance.now();
      else {
        turn.tap?.clear();
        restartRecording(turn);
      }
    }
    setStep("listening");
    setState((draft) => {
      draft.heard = "";
    });
  }

  function dropReply(unwanted = false): void {
    held = false;
    followingReplies = 0;
    layered?.forgetLines(unwanted);
    if (!deps.screenCommand) dropDictatedReply(target);
  }

  function holdReply(): void {
    if (!held) heldReplyEnded = false;
    held = true;
    heldAt = performance.now();
    holdSpeech(target);
    resumeListening();
  }

  function trackVoiceInterrupt(): void {
    if (!heldReplyEnded)
      desktopAnalytics.track("voice_conversation_action", {
        action: "interrupt",
        server_kind: serverKind,
        result: "succeeded",
        trigger: "voice",
      });
  }

  function interruptByVoice(): void {
    trackVoiceInterrupt();
    dropReply();
  }

  function replyAnswered(): void {
    trackVoiceInterrupt();
    held = false;
    followingReplies = 0;
    dropDictatedReply(target);
    if (!userTalks()) return;
    held = true;
    heldAt = performance.now();
    heldReplyEnded = false;
    holdSpeech(target);
  }

  function replyGoesOn(earlierHeard: string): void {
    sentHeard = earlierHeard;
    if (held && !userTalks()) void resumeReply();
  }

  function onlyListens(text: string): boolean {
    return layered !== undefined && LISTENING_SOUND.test(text) && !layered.asksUser();
  }

  async function resumeReply(): Promise<void> {
    held = false;
    releaseSpeech(target, true);
    if (heldReplyEnded) {
      resumeListening();
      return;
    }
    setStep("waiting");
    setState((draft) => {
      draft.heard = sentHeard;
      draft.levels = quietLevels();
    });
    await listenWhileWaiting(generation);
  }

  async function listenWhileWaiting(own: number): Promise<void> {
    if (lostRecordings.length > 0 || (turn && speaking(turn))) holdReply();
    else if (!turn) await openTurn(own);
  }

  async function openTurn(own: number): Promise<void> {
    if (muted || disposed || !online || leaving) return;
    const request = ++captureRequest;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } catch (error) {
      if (request !== captureRequest || own !== generation || disposed) return;
      desktopAnalytics.track("voice_turn", {
        server_kind: serverKind,
        transcription: transcription(),
        result: "failed",
        audio_duration_seconds: 0,
        failure_code: "microphone_failed",
      });
      setMuted(true);
      setState((draft) => {
        draft.error = voiceCaptureError(error);
      });
      return;
    }
    if (request !== captureRequest || own !== generation || disposed || muted || !online || turn) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    if (stream.getAudioTracks().some((track) => track.readyState === "ended")) {
      if (mayReopenAfterEnd()) void openTurn(own);
      return;
    }
    const current: Turn = {
      own,
      stream,
      recorder: createRecorder(stream),
      chunks: [],
      context: undefined,
      interruption: deps.screenCommand
        ? undefined
        : createInterruptionCheck(stream, (pcm) => speechPort().voice.hasSpeech({ pcm })),
      timers: [],
      startedAt: performance.now(),
      interrupted: false,
      spoke: false,
      quietSpeechAt: Number.NEGATIVE_INFINITY,
      roomNoise: false,
      heardOverReplyAt: Number.NEGATIVE_INFINITY,
      voiceHeard: false,
      level: createSpeechLevel(),
      heldCheck: undefined,
      openMicrophone: !talk.push(),
    };
    turn = current;
    for (const track of stream.getAudioTracks())
      track.addEventListener("ended", () => {
        if (turn === current && current.recorder.state !== "inactive") microphoneEnded(current);
      });
    record(current, current.recorder);
    startMeter(current);
    if (turn !== current) return;
    current.timers.push(
      setInterval(() => {
        if (turn !== current || performance.now() - current.startedAt < (turnMaximumSeconds() - 2) * 1_000) return;
        if (current.spoke || talk.holding()) endTurn(current);
        else restartRecording(current);
      }, 1_000),
    );
  }

  function reopenMicrophone(): void {
    releaseMicrophone();
    void openTurn(generation);
  }

  function mayReopenAfterEnd(): boolean {
    if (!quick && !reopenedAfterEnd) {
      reopenedAfterEnd = true;
      return true;
    }
    applyMute(true);
    setState((draft) => {
      draft.error = currentText().t("composer.voice.microphoneUnavailable");
    });
    return false;
  }

  function microphoneEnded(current: Turn): void {
    if (!mayReopenAfterEnd()) return;
    if (speaking(current) || held || keepsQuietSpeech(current)) keepLostRecording(current);
    if (releaseWhenListening) {
      releaseWhenListening = false;
      setMuted(true);
    }
    releaseMicrophone();
    if (step !== "listening" || !finishLostRecording()) void openTurn(generation);
  }

  function turnMaximumSeconds() {
    return talk.holding() ? VOICE_AUDIO_LIMITS.maximumSeconds : TURN_MAXIMUM_SECONDS;
  }

  function record(current: Turn, recorder: MediaRecorder): void {
    const chunks: Blob[] = [];
    current.smartTurn?.resume();
    current.recorder = recorder;
    current.chunks = chunks;
    current.startedAt = performance.now();
    current.openMicrophone = !talk.push();
    current.quietSpeechAt = Number.NEGATIVE_INFINITY;
    current.heardOverReplyAt = Number.NEGATIVE_INFINITY;
    current.voiceHeard = false;
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    recorder.addEventListener("stop", () => {
      if (turn === current && current.recorder === recorder) microphoneEnded(current);
    });
    recorder.start(RECORDING_SLICE_MS);
  }

  function forgetSound(current: Turn): void {
    current.speechCheck?.reset();
    delete current.sound;
    delete current.early;
    delete current.asking;
  }

  function restartRecording(current: Turn): void {
    const previous = current.recorder;
    record(current, createRecorder(current.stream));
    if (previous.state !== "inactive") previous.stop();
  }

  function endUtterance(recording: Recording): void {
    const utterance = recording.utterance;
    if (!utterance || utterance.ended) return;
    utterance.ended = true;
    notifyUtterance?.("end", utterance.id);
  }

  function cancelUtterance(recording: Recording): void {
    const utterance = recording.utterance;
    if (!utterance) return;
    delete recording.utterance;
    notifyUtterance?.("cancel", utterance.id);
  }

  function startMeter(current: Turn): void {
    let analyser: AnalyserNode;
    try {
      if (!talk.push()) {
        try {
          current.context = new AudioContext({ sampleRate: VOICE_AUDIO_LIMITS.sampleRate });
        } catch {
          smartTurnEnabled = false;
        }
      }
      current.context ??= new AudioContext();
      analyser = current.context.createAnalyser();
      analyser.fftSize = quick ? 1_024 : 512;
      const source = current.context.createMediaStreamSource(current.stream);
      source.connect(analyser);
      if (!talk.push() && current.context.sampleRate === VOICE_AUDIO_LIMITS.sampleRate) {
        try {
          current.tap = createVoiceTap(current.context, source);
          if (smartTurnEnabled) current.smartTurn = createSmartTurn(current.tap, speechPort().voice.predictTurnEnd);
          current.speechCheck = createSpeechCheck(
            quick ? current.tap : atSpeechLevel(current.tap),
            speechPort().voice.detectSpeech,
          );
        } catch {
          smartTurnEnabled = false;
        }
      }
    } catch (error) {
      if (quick) applyMute(true);
      setState((draft) => {
        draft.error = voiceCaptureError(error);
      });
      return;
    }
    const measure = createLoudnessTracker(analyser);
    const { level } = current;
    let turnLevelStarted = false;
    let replyUnheard = false;
    let replyUnheardFor = 0;
    let voicedFor = 0;
    let loudFor = 0;
    let quietFor = 0;
    let silentFor = 0;
    let digitalSilenceFor = 0;
    let duckedAt = Number.NEGATIVE_INFINITY;
    current.timers.push(
      setInterval(() => {
        const { audible, db, noiseDb, loudness, loudnessAgainst, shown } = measure(current.roomNoise);
        if (audible) {
          if (current.roomNoise) {
            current.roomNoise = false;
            loudFor = 0;
          }
          clearSilentMicrophone();
          reopenedAfterEnd = false;
          reopenedAfterSilence = false;
        }
        digitalSilenceFor =
          audible || current.spoke || talk.push() || !acceptingSpeech() ? 0 : digitalSilenceFor + LEVEL_INTERVAL_MS;
        if (digitalSilenceFor >= SILENT_MICROPHONE_MS) {
          showSilentMicrophone(current.stream);
          if (!reopenedAfterSilence) {
            reopenedAfterSilence = true;
            reopenMicrophone();
            showSilentMicrophone(current.stream);
            return;
          }
        }
        setState((draft) => {
          draft.levels = [...draft.levels.slice(1), shown];
          draft.speaking = current.spoke;
        });
        if ((step === "listening" || step === "transcribing") && !current.spoke && loudFor === 0) {
          level.startTurn(0);
          turnLevelStarted = true;
        } else if (current.spoke && !turnLevelStarted) {
          level.startTurn(loudFor / LEVEL_INTERVAL_MS);
          turnLevelStarted = true;
        } else if (step === "waiting" && !current.spoke) turnLevelStarted = false;
        level.hear(db);
        const earlierVoiceDb = quick
          ? level.earlierVoiceDb()
          : Math.min(level.earlierVoiceDb(), noiseDb + EARLIER_VOICE_MAXIMUM_DB);
        const loudestDb = current.spoke ? level.turnLoudestDb() : Math.max(level.turnLoudestDb(), earlierVoiceDb);
        const speechLoudness = loudnessAgainst(loudestDb);
        silentFor = speechLoudness >= SPEECH_LOUDNESS ? 0 : silentFor + LEVEL_INTERVAL_MS;
        const restartWhenQuiet = () => {
          if (
            !current.spoke &&
            !talk.holding() &&
            !current.interruption?.checking() &&
            silentFor >= RESTART_QUIET_MS &&
            performance.now() - current.startedAt >= SILENT_RECORDING_MS &&
            !keepsQuietSpeech(current)
          )
            restartRecording(current);
        };
        if (current.interruption && canHoldQuietSpeech(current)) {
          const { recorder } = current;
          current.interruption.checkQuietSpeech(current.startedAt, (speech) => {
            if (turn !== current || current.recorder !== recorder || !canHoldQuietSpeech(current)) return;
            if (speech) current.quietSpeechAt = performance.now();
            restartWhenQuiet();
          });
        } else restartWhenQuiet();
        const reply = step === "waiting" ? reading() : null;
        const replying = reply !== null;
        const replyAudible = reply !== null && !reply.paused && (reply.levels.at(-1) ?? 0) >= AUDIBLE_REPLY_LEVEL;
        if (step !== "waiting") {
          replyUnheardFor = 0;
          replyUnheard = false;
        } else if (loudness >= QUIET_MICROPHONE_LOUDNESS) replyUnheardFor = 0;
        else if (replyAudible) replyUnheardFor += LEVEL_INTERVAL_MS;
        const foundUnheard = !replyUnheard && replyUnheardFor >= UNHEARD_REPLY_MS;
        if (foundUnheard) replyUnheard = true;
        const leadInOver =
          replyUnheard &&
          !current.voiceHeard &&
          loudness < QUIET_MICROPHONE_LOUDNESS &&
          silentFor >= RESTART_QUIET_MS &&
          performance.now() - current.startedAt >= LEAD_IN_MS;
        if ((foundUnheard || leadInOver) && !current.spoke && !talk.holding() && !current.interruption?.checking())
          restartRecording(current);
        voicedFor = silentFor === 0 ? voicedFor + LEVEL_INTERVAL_MS : 0;
        if (voicedFor >= VOICE_HEARD_MS) current.voiceHeard = true;
        if (voicedFor > 0 && replyUnheard && replying) current.heardOverReplyAt = performance.now();
        const interruption = replying && !talk.push() ? current.interruption : undefined;
        const speechCheck = talk.push() || !(quick || current.spoke) ? undefined : current.speechCheck;
        const noSpeechFor = quick ? 0 : (speechCheck?.noSpeechFor() ?? 0);
        const loud = replying ? loudness >= REPLY_SPEECH_LOUDNESS : speechLoudness >= SPEECH_LOUDNESS;
        const noise = loud && current.spoke && (quick ? speechCheck?.noise() === true : noSpeechFor > 0);
        if (loud) {
          current.sound ??= { at: performance.now() - LEVEL_INTERVAL_MS, enough: false };
          speechCheck?.ask();
        } else if (!current.spoke && current.sound) {
          if (quietFor >= SOUND_GAP_MS) {
            delete current.sound;
            speechCheck?.reset();
          } else speechCheck?.ask();
        } else if (!quick) speechCheck?.ask();
        if (loud && !noise) {
          current.smartTurn?.resume();
          delete current.early;
          delete current.asking;
          loudFor += LEVEL_INTERVAL_MS;
          quietFor = 0;
          if (current.utterance?.ended && loudFor >= speechStartMs) current.utterance.ended = false;
        } else {
          loudFor = 0;
          if (noise && !quick) quietFor = noSpeechFor;
          else quietFor = Math.max(quietFor + LEVEL_INTERVAL_MS, noise ? SPEECH_CHECK_WINDOW_MS : 0);
          interruption?.keepWarm();
          if (quick && current.spoke && !noise && speechCheck?.continuesSoftly(quietFor)) {
            current.smartTurn?.resume();
            delete current.early;
            delete current.asking;
            quietFor = 0;
          }
        }
        if (layered) {
          const now = performance.now();
          if (replying && !talk.push() && loudFor >= DUCK_START_MS) duckedAt = now;
          duckSpeech(replying && now - duckedAt < DUCK_GAP_MS);
        }
        if (!current.spoke) {
          if (current.sound && loudFor >= (replying ? replySpeechStartMs : speechStartMs)) current.sound.enough = true;
          const enough = current.sound?.enough === true;
          if (speechCheck ? speechCheck.speech() || (enough && speechCheck.unavailable()) : enough) {
            if (!interruption) startSpeech(current);
            else if (loudFor > 0)
              interruption.check(() => {
                if (turn === current && !current.spoke && step === "waiting" && reading() !== null)
                  startSpeech(current);
              });
          }
        } else if (quietFor > 0 && !talk.push()) {
          endUtterance(current);
          if (noise && !speechCheck?.heard()) dropNoise(current);
          else {
            if (quietFor >= EARLY_TRANSCRIPTION_MS) transcribeEarly(current);
            else if (quietFor >= EARLY_ASK_MS) askInPause(current);
            if (quietFor >= turnEndSilenceMs || current.smartTurn?.check(quietFor, elapsedMs(current.startedAt)))
              endTurn(current);
          }
        }
        if (
          held &&
          !talk.push() &&
          heldAt !== undefined &&
          current.spoke &&
          performance.now() - heldAt >= HOLD_WORDS_MS
        )
          checkHeldWords(current);
      }, LEVEL_INTERVAL_MS),
    );
  }

  function canHoldQuietSpeech(current: Turn): boolean {
    return step === "listening" && !talk.push() && !current.spoke;
  }

  function keepsQuietSpeech(current: Turn): boolean {
    const now = performance.now();
    return (
      canHoldQuietSpeech(current) &&
      now - current.startedAt < QUIET_SPEECH_MAXIMUM_MS &&
      now - current.quietSpeechAt < Math.max(SILENT_RECORDING_MS, turnEndSilenceMs)
    );
  }

  function startSpeech(current: Turn): void {
    current.spoke = true;
    if (!cloud && !ownServer) void deps.voice.prepareModel().catch(() => undefined);
    if (notifyUtterance) {
      current.utterance = { id: ++nextUtteranceId, ended: false };
      notifyUtterance("start", current.utterance.id);
    }
    if (step === "waiting" && sending === 0) holdReply();
    setState((draft) => {
      draft.error = null;
    });
  }

  function dropNoise(current: Turn): void {
    cancelUtterance(current);
    current.spoke = false;
    forgetSound(current);
    restartRecording(current);
  }

  function spokenAudio(current: Turn): Uint8Array | undefined {
    if (talk.push()) return undefined;
    if (deps.screenCommand) {
      return localCommand() && current.sound ? current.tap?.command(performance.now() - current.sound.at) : undefined;
    }
    if (current.heldCheck) return undefined;
    return current.tap?.command(elapsedMs(current.startedAt));
  }

  function transcribeEarly(current: Turn): void {
    if (current.early || !answersFast) return;
    const early = transcribeSpoken(current)?.text;
    if (!early) return;
    current.early = early;
    void early.then(
      (text) => {
        if (current.early === early) askEarly(current, text);
      },
      () => undefined,
    );
  }

  function askInPause(current: Turn): void {
    if (!layered || current.asking || cloud || ownServer) return;
    const asking = transcribeSpoken(current)?.text;
    if (!asking) return;
    current.asking = asking;
    void asking.then(
      (text) => {
        if (current.asking === asking) askEarly(current, text);
      },
      () => undefined,
    );
  }

  function askEarly(current: Turn, text: string): void {
    if (deps.screenCommand || !layered || disposed || turn !== current || current.interrupted) return;
    if (!WORD.test(text) || voiceCallEnding(text, deps.agentName())) return;
    layered.askEarly(text, held);
  }

  function transcribeSpoken(current: Turn): { text: Promise<string>; heard: Promise<string | undefined> } | undefined {
    const audio = spokenAudio(current);
    if (!audio) return undefined;
    const heard = needsHeardRecording() ? heardRecordingWav(audio.slice()) : Promise.resolve(undefined);
    const text = wordsIn(audio, current.openMicrophone).finally(() => audio.fill(0));
    text.catch(() => undefined);
    return { text, heard };
  }

  function checkHeldWords(current: Turn): void {
    if (step !== "listening" || current.heldCheck || current.chunks.length === 0) return;
    heldAt = undefined;
    if (WORD.test(state.heard)) return;
    const recorder = current.recorder;
    const check = transcribe(new Blob(current.chunks, { type: recorder.mimeType }), current.openMicrophone)
      .then((text) => {
        if (!held || turn !== current || current.recorder !== recorder || !current.spoke || step !== "listening")
          return;
        if (WORD.test(text)) {
          setState((draft) => {
            draft.heard = text;
          });
          return;
        }
        current.spoke = false;
        forgetSound(current);
        current.roomNoise = true;
        void resumeReply();
      })
      .catch(() => {})
      .finally(() => {
        if (current.heldCheck === check) current.heldCheck = undefined;
      });
    current.heldCheck = check;
  }

  const localCommand = () => Boolean(deps.screenCommand && !cloud && !ownServer);

  function endTurn(current: Turn, keepRecording = true): void {
    if (!acceptingSpeech() || current.recorder.state !== "recording") return;
    const ended = currentRecording(current);
    if (current.utterance) {
      endUtterance(current);
      ended.utterance = current.utterance;
      delete current.utterance;
    }
    const durationMs = elapsedMs(ended.startedAt);
    const earlySpoken = current.early
      ? { text: current.early, heard: Promise.resolve(undefined) }
      : transcribeSpoken(current);
    const spoken = earlySpoken?.text;
    const earlyHeard = earlySpoken?.heard;
    current.spoke = false;
    forgetSound(current);
    current.heldCheck = undefined;
    if (keepRecording) record(current, createRecorder(current.stream));
    setStep("transcribing");
    if (quick) {
      if (commands.length > SCREEN_ASSISTANT_QUEUE_LIMIT) {
        cancelUtterance(ended);
        ended.recorder.stop();
        setState((draft) => {
          draft.error = currentText().t("error.computerUse.queueFull");
        });
        return;
      }
      const stopped = new Promise<void>((resolve) => {
        ended.recorder.addEventListener("stop", () => resolve(), { once: true });
      });
      commands.push({ recording: ended, spoken, stopped, durationMs });
      ended.recorder.stop();
      if (commands.length === 1) void deliverCommands(current.own);
      return;
    }
    setState((draft) => {
      draft.levels = quietLevels();
    });
    const own = current.own;
    finishing = new Promise((resolve) => {
      ended.recorder.addEventListener("stop", () => resolve(finishTurn(ended, own, spoken, durationMs, earlyHeard)), {
        once: true,
      });
    });
    ended.recorder.stop();
  }

  async function deliverCommands(own: number) {
    while (commands.length && generation === own && !disposed) {
      const command = commands[0];
      if (!command) break;
      await command.stopped;
      if (generation !== own || disposed) return;
      try {
        await finishTurn(command.recording, own, command.spoken, command.durationMs);
      } finally {
        cancelUtterance(command.recording);
      }
      if (generation !== own || disposed) return;
      commands.shift();
    }
    if (generation === own && !disposed) setStep("listening");
  }

  function discardCommands() {
    for (const command of commands) {
      cancelUtterance(command.recording);
      command.recording.chunks.length = 0;
    }
    commands.length = 0;
  }

  async function finishTurn(
    current: Recording,
    own: number,
    spoken?: Promise<string>,
    durationMs = elapsedMs(current.startedAt),
    earlyHeard?: Promise<string | undefined>,
  ): Promise<void> {
    let commandAudio: Uint8Array | undefined;
    let decodedSamples: Float32Array | undefined;
    let wavAudio: Uint8Array | undefined;
    const fromHold = talk.push();
    const mimeType = current.recorder.mimeType;
    const analytics = desktopAnalytics.scope();
    const turnProperties = {
      server_kind: serverKind,
      transcription: transcription(),
      audio_duration_seconds: durationMs / 1_000,
    } as const;
    const transcribingAt = performance.now();
    let text: string;
    let recording: Blob;
    let heardId: string | undefined;
    let transcriptionFailed = false;
    let samplesSilent: boolean | undefined;
    let heard: Promise<string | undefined> = current.interrupted
      ? Promise.resolve(undefined)
      : (earlyHeard ?? Promise.resolve(undefined));
    const discardPendingRecording = (pending: Promise<string | undefined>, resolved?: string) => {
      if (resolved) discardRecording(resolved);
      else void pending.then((id) => discardRecording(id));
    };
    try {
      await current.heldCheck;
      if (deps.screenCommand && (own !== generation || disposed)) return;
      if (!spoken && current.chunks.length === 0) throw new Error(currentText().t("composer.voice.noSpeechRecorded"));
      recording = new Blob(current.chunks, { type: mimeType });
      try {
        if (spoken) {
          text = await spoken;
        } else {
          decodedSamples = await recordingToSamples(recording);
          samplesSilent = samplesAreSilent(decodedSamples);
          if (localCommand()) {
            if (own !== generation || disposed) return;
            commandAudio = screenCommandWav(decodedSamples);
            decodedSamples.fill(0);
            decodedSamples = undefined;
            text = (await deps.voice.transcribe({ audio: commandAudio })).text.trim();
          } else {
            wavAudio = samplesToWav(decodedSamples);
            decodedSamples.fill(0);
            decodedSamples = undefined;
            if (!current.interrupted && needsHeardRecording() && !earlyHeard)
              heard = heardRecordingWav(wavAudio.slice());
            if (deps.screenCommand && (own !== generation || disposed)) return;
            text = await wordsIn(wavAudio, current.openMicrophone);
          }
        }
      } catch (error) {
        heardId = await heard;
        if (!heardId) throw error;
        text = "";
        transcriptionFailed = true;
      }
    } catch (error) {
      discardPendingRecording(heard, heardId);
      if (stale(own)) return;
      analytics.track("voice_turn", {
        ...turnProperties,
        result: "failed",
        duration_ms: elapsedMs(transcribingAt),
        failure_code: "transcription_failed",
      });
      if (disposed) {
        if (!deps.screenCommand && current.chunks.length > 0) deps.showFailure(voiceTranscriptionError(error));
        return;
      }
      if (held) await resumeReply();
      else if (!quick) resumeListening();
      setState((draft) => {
        draft.error = voiceTranscriptionError(error);
        draft.settingsHelpError = notUnderstoodError(error) ? draft.error : null;
      });
      return;
    } finally {
      decodedSamples?.fill(0);
      commandAudio?.fill(0);
      wavAudio?.fill(0);
    }
    if (stale(own)) {
      discardPendingRecording(heard, heardId);
      return;
    }
    const transcribedMs = elapsedMs(transcribingAt);
    if (!transcriptionFailed && !WORD.test(text)) {
      discardPendingRecording(heard, heardId);
      cancelUtterance(current);
      analytics.track("voice_turn", {
        ...turnProperties,
        result: "failed",
        duration_ms: transcribedMs,
        failure_code: "no_speech",
      });
      if (disposed) return;
      const silent = durationMs >= SILENT_HOLD_MICROPHONE_MS && (samplesSilent ?? (await isDigitallySilent(recording)));
      if (own !== generation || disposed) return;
      const askToRepeat = missedSpeech && !held && !silent;
      if (silent) showSilentMicrophone(current.recorder.stream);
      else if (quick && talk.push() && !talk.holding()) setUnheard(true);
      const nextHoldWaits = releaseWhenListening;
      if (held) await resumeReply();
      else if (!quick) resumeListening();
      if (askToRepeat) {
        setState((draft) => {
          draft.error = currentText().t("composer.voice.notUnderstood");
        });
        layered?.missedSpeech();
      } else if (!quick && fromHold && !silent && !nextHoldWaits) showNoSpeechAfterHold();
      return;
    }
    if (current.voiceDb !== undefined) turn?.level.keepVoice(current.voiceDb);
    if (deps.screenCommand) {
      const sent = await (current.utterance
        ? deps.screenCommand(text, current.utterance.id)
        : deps.screenCommand(text)
      ).catch(() => false);
      if (sent) {
        delete current.utterance;
        sentTurns += 1;
      }
      if (!quick && !disposed && own === generation) resumeListening();
      return;
    }
    const ending = voiceCallEnding(text, deps.agentName());
    if (current.interrupted && !ending) {
      deps.keepWords(text);
      if (disposed) keptAfterEnd = true;
      else if (held) await resumeReply();
      else resumeListening();
      return;
    }
    if (held && !ending && onlyListens(text)) {
      discardPendingRecording(heard, heardId);
      await resumeReply();
      return;
    }
    const overReply = held && layered !== undefined && !ending;
    if (held && !overReply) interruptByVoice();
    if (ending) {
      discardPendingRecording(heard, heardId);
      analytics.track("voice_turn", {
        ...turnProperties,
        result: "succeeded",
        duration_ms: transcribedMs,
        recording_kept: false,
      });
      if (!disposed) await leave(text, ending, deps.end);
      return;
    }
    setStep("waiting");
    waitingSend = own;
    const earlierHeard = sentHeard;
    sentHeard = text;
    setState((draft) => {
      draft.heard = text;
      draft.error = null;
    });
    const notSent = () => {
      if (disposed || own !== waitingSend || step !== "waiting") return;
      forgetDictatedMessage(target);
      resumeListening();
      setState((draft) => {
        draft.heard = text;
        draft.error = currentText().t("conversation.voice.notSent");
      });
    };
    sending += 1;
    let recordingId: string | undefined = heardId;
    let delivered: boolean;
    const spokenRecording = layered ? keepSpokenWav(recording) : undefined;
    try {
      recordingId ??= await heard;
      if (!layered) recordingId ??= await keepRecording(recording);
      if (stale(own)) {
        discardRecording(recordingId);
        void spokenRecording?.then(discardRecording);
        return;
      }
      if (!disposed && !layered)
        noteDictatedMessage(target, text, {
          always: true,
          progressUpdate: deps.progressUpdate,
          channel: deps.inChannel,
        });
      delivered = layered
        ? await layered.ask(
            text,
            spokenRecording ?? Promise.resolve(undefined),
            overReply ? { answered: replyAnswered, ignored: () => replyGoesOn(earlierHeard) } : undefined,
          )
        : await deps.submit({ ...EMPTY_DRAFT, text }, target, EMPTY_DRAFT, {
            recordingDraftId: recordingId,
            onFailed: notSent,
          });
      recordingId ??= await spokenRecording;
    } finally {
      sending -= 1;
    }
    analytics.track("voice_turn", {
      ...turnProperties,
      result: delivered ? "succeeded" : "failed",
      duration_ms: transcribedMs,
      recording_kept: recordingId !== undefined,
      ...(delivered ? {} : { failure_code: "send_failed" }),
    });
    if (delivered) {
      sentTurns += 1;
      if (!transcriptionFailed) offerLanguageChoice();
      if (step === "waiting") await listenWhileWaiting(own);
      return;
    }
    discardRecording(recordingId);
    if (!disposed) {
      notSent();
      return;
    }
    keptAfterEnd = true;
    if (WORD.test(text)) deps.keepWords(text);
    else deps.showFailure(currentText().t("conversation.voice.notSent"));
  }

  async function keepOpenTurn(current: Recording): Promise<void> {
    if (deps.screenCommand) return;
    try {
      await current.heldCheck;
      if (current.chunks.length === 0) return;
      const text = await transcribe(
        new Blob(current.chunks, { type: current.recorder.mimeType }),
        current.openMicrophone,
      );
      if (WORD.test(text) && !voiceCallEnding(text, deps.agentName())) deps.keepWords(text);
    } catch (error) {
      deps.showFailure(voiceTranscriptionError(error));
    }
  }

  function finishOpenTurn(): void {
    if (deps.screenCommand) return;
    for (const { recording, stopped } of lostRecordings.splice(0)) {
      const keep = () => stopped.then(() => keepOpenTurn(recording));
      finishing = finishing.then(keep, keep);
    }
    const current = turn;
    const released = releaseWhenListening;
    if (current?.recorder.state !== "recording" || !speaking(current)) return;
    releaseWhenListening = false;
    const open = currentRecording(current);
    const own = current.own;
    const before = finishing;
    const finish = () => (released && !keptAfterEnd ? finishTurn(open, own) : keepOpenTurn(open));
    open.recorder.addEventListener(
      "stop",
      () => {
        finishing = before.then(finish, finish);
      },
      { once: true },
    );
  }

  async function leave(text: string, ending: VoiceCallEnding, end: () => void): Promise<void> {
    leaving = true;
    generation += 1;
    lostRecordings = [];
    releaseTurn();
    dropReply();
    setStep("waiting");
    setState((draft) => {
      draft.heard = text;
      draft.error = null;
      draft.levels = quietLevels();
    });
    let limit: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      sayGoodbye(target, ending),
      new Promise<void>((resolve) => {
        limit = setTimeout(resolve, GOODBYE_LIMIT_MS);
      }),
    ]);
    clearTimeout(limit);
    if (!disposed) end();
  }

  function offerLanguageChoice(): void {
    if (deps.screenCommand || !usesDefaultParakeet) return;
    const { offerLanguageChoice: offer } = deps;
    usesDefaultParakeet = false;
    void deps.voice
      .getSettings()
      .then((settings) => {
        if (!disposed && !settings.saved) offer?.(target);
      })
      .catch(() => undefined);
  }

  function needsHeardRecording(): boolean {
    return !deps.screenCommand && !layered && deps.keepsRecording && deps.hearsAudio();
  }

  async function heardRecordingWav(audio: Uint8Array): Promise<string | undefined> {
    return needsHeardRecording() ? importWav(audio) : undefined;
  }

  async function keepSpokenWav(recording: Blob): Promise<string | undefined> {
    if (deps.screenCommand || !deps.keepsRecording) return undefined;
    try {
      return await importWav(samplesToWav(withoutOuterSilence(await recordingToSamples(recording))));
    } catch {
      return undefined;
    }
  }

  async function importWav(audio: Uint8Array): Promise<string | undefined> {
    try {
      if (deps.screenCommand || audio.byteLength > VOICE_AUDIO_LIMITS.maximumVoiceMessageWavBytes) return undefined;
      const [draft] = await deps.agent.importAttachmentData(
        [{ name: "voice.wav", mimeType: "audio/wav", bytes: audio }],
        deps.serverId,
      );
      return draft?.id;
    } catch {
      return undefined;
    } finally {
      audio.fill(0);
    }
  }

  async function keepRecording(recording: Blob): Promise<string | undefined> {
    if (
      deps.screenCommand ||
      !deps.keepsRecording ||
      (deps.serverId !== LOCAL_SERVER_ID && !deps.inChannel) ||
      !recording.type.startsWith("audio/webm")
    )
      return undefined;
    if (deps.serverId !== LOCAL_SERVER_ID) return keepSpokenWav(recording);
    if (recording.size > VOICE_AUDIO_LIMITS.maximumRecordingBytes) return undefined;
    try {
      return (await speechPort().voice.keepRecording({ audio: new Uint8Array(await recording.arrayBuffer()) })).id;
    } catch {
      return undefined;
    }
  }

  function discardRecording(id: string | undefined): void {
    if (id && !deps.screenCommand) void deps.agent.discardDraftAttachment(id, deps.serverId).catch(() => {});
  }

  function speechOptions(openMicrophone: boolean): { clearSpeechOnly?: true; reportMissedSpeech?: true } {
    if (layered) return { reportMissedSpeech: true };
    return openMicrophone && !deps.screenCommand ? { clearSpeechOnly: true } : {};
  }

  async function wordsIn(audio: Uint8Array, openMicrophone: boolean): Promise<string> {
    const heard = await deps.voice.transcribe({ audio, ...speechOptions(openMicrophone) });
    missedSpeech = heard.missedSpeech === true;
    return heard.text.trim();
  }

  async function transcribe(recording: Blob, openMicrophone: boolean, own = generation): Promise<string> {
    const audio = await recordingToWav(recording);
    try {
      if (deps.screenCommand && (own !== generation || disposed)) return "";
      return await wordsIn(audio, openMicrophone);
    } finally {
      audio.fill(0);
    }
  }

  function stopCapture(current: Turn): void {
    for (const timer of current.timers) clearInterval(timer);
    current.timers = [];
    current.tap?.dispose();
    void current.context?.close();
    current.context = undefined;
    if (layered) duckSpeech(false);
    current.interruption?.close();
    current.interruption = undefined;
    for (const track of current.stream.getTracks()) track.stop();
  }

  function releaseTurn(): void {
    discardCommands();
    releaseMicrophone();
  }

  function releaseMicrophone(): void {
    captureRequest++;
    const current = turn;
    if (!current) return;
    turn = undefined;
    cancelUtterance(current);
    clearSilentMicrophone();
    setState((draft) => {
      draft.levels = quietLevels();
    });
    stopCapture(current);
    if (current.recorder.state !== "inactive") current.recorder.stop();
  }

  function toggleMute(): void {
    const next = !muted;
    desktopAnalytics.track("voice_conversation_action", {
      action: next ? "mute" : "unmute",
      server_kind: serverKind,
      result: "succeeded",
    });
    if (next) settleHeldRecordings(false);
    applyMute(next);
  }

  function releaseTalk(submit = true): void {
    if (quick) {
      if (submit && turn) endTurn(turn, false);
      setMuted(true);
      releaseMicrophone();
      setState((draft) => {
        draft.levels = quietLevels();
      });
      return;
    }
    if (submit && step === "listening" && turn?.recorder.state === "recording") {
      endTurn(turn);
      setMuted(true);
      releaseTurn();
    } else {
      if (held) {
        desktopAnalytics.track("voice_conversation_action", {
          action: "interrupt",
          server_kind: serverKind,
          result: "succeeded",
          trigger: "button",
        });
        dropReply(true);
      }
      applyMute(true);
    }
  }

  function applyMute(disableInput: boolean): void {
    if (disposed) return;
    setMuted(disableInput);
    if (!disableInput) {
      reopenedAfterEnd = false;
      reopenedAfterSilence = false;
      setState((draft) => {
        draft.error = null;
      });
      if (preparation === "idle") {
        setStep("starting");
        void start();
        return;
      }
    }
    if (deps.screenCommand && muted && step === "transcribing") {
      generation++;
      lostRecordings = [];
      releaseTurn();
      setStep("listening");
      return;
    }
    if (step === "waiting" || step === "transcribing") {
      if (muted) releaseTurn();
      else void openTurn(generation);
      return;
    }
    if (step !== "listening") return;
    if (muted) {
      generation += 1;
      releaseTurn();
      if (held) {
        void resumeReply();
        return;
      }
      setState((draft) => {
        draft.heard = "";
        draft.levels = quietLevels();
      });
    } else void listen();
  }

  function interrupt(): void {
    if (quick && turn && (step === "listening" || step === "transcribing")) {
      discardCommands();
      cancelUtterance(turn);
      turn.spoke = false;
      turn.heldCheck = undefined;
      resumeListening();
      return;
    }
    if (step !== "waiting" && step !== "transcribing") return;
    desktopAnalytics.track("voice_conversation_action", {
      action: "interrupt",
      server_kind: serverKind,
      result: "succeeded",
      trigger: "button",
    });
    resumeListening();
    dropReply(true);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    desktopAnalytics.track("voice_conversation_action", {
      action: "end",
      server_kind: serverKind,
      result: "succeeded",
      ...(preparation === "ready" ? { transcription: transcription() } : {}),
      duration_ms: elapsedMs(startedAt),
      turn_count: sentTurns,
    });
    glideListening?.close();
    endedGeneration = generation;
    generation += 1;
    stopReplyStart?.();
    stopReplyEnd?.();
    removeDownloadListeners();
    finishOpenTurn();
    releaseTurn();
    dropReply();
    layered?.dispose();
    forgetVoiceTurns(target);
  }
  onCleanup(dispose);

  const reading = () => {
    const current = speechReading();
    return current?.serverId === deps.serverId && current.agentId === deps.agentId ? current : null;
  };
  function phase(): VoicePhase {
    if (state.offline) return "offline";
    if (state.phase === "starting" || state.phase === "listening") return state.phase;
    if (state.phase === "waiting" && reading()) return "speaking";
    return "thinking";
  }

  if (!quick) void start();

  return {
    phase,
    muted: () => state.muted,
    ...talk.actions,
    interruptTalking,
    error: () => state.error,
    settingsHelp: () => state.error !== null && state.error === state.settingsHelpError,
    unheard: () => state.unheard,
    downloadProgress: () => state.downloadProgress,
    levels: () => (phase() === "speaking" ? (reading()?.levels ?? state.levels) : state.levels),
    speaking: () => state.speaking && !state.muted,
    interrupt,
    dispose,
  };
}
