import {
  DEFAULT_VOICE_MODEL_ID,
  type LocalVoiceModelId,
  VOICE_AUDIO_LIMITS,
  VOICE_MODELS,
  VOICE_STREAM_LIMITS,
  type VoiceModelId,
  type VoiceModelStatus,
  type VoiceServerSettings,
  type VoiceSettingsState,
  type VoiceTranscriptionContext,
  voiceModelForSpokenLanguage,
  type WhisperLanguage,
} from "@openbot/contracts/ipc";
import { joinTranscriptText } from "@openbot/contracts/transcript-text";
import { VOICE_LIMIT_WARNING_SECONDS } from "@openbot/ui/features/conversation/VoiceRecordingMorph";
import { currentText } from "@openbot/ui/text";
import {
  appendVoiceTranscript,
  encodePcm16,
  recordingToSamples,
  samplesAreSilent,
  samplesToWav,
  startVoiceMeter as startLevelMeter,
} from "@openbot/ui/voice-recording";
import { keepsHeardWords, liveSegmentEnd, steadyLiveText } from "@openbot/ui/voice-segments";
import { onCleanup } from "solid-js";
import { desktopAnalytics } from "../../../analytics";
import { unlockCompletionSound } from "../../../completion-sound";
import { playVoiceLimitWarning, playVoiceStop } from "../../../voice-limit-sound";
import { maybeShowVoiceModelUpgradeToast } from "../../settings/voice-model-nudge";
import { forgetDictatedMessage, noteDictatedMessage, stopSpokenReply } from "../../speech/speech-replies";
import { closeVoiceKeyNotice, showDictationKeyNotice, voiceKeyMissing } from "../../speech/voice-key-notice";
import { EMPTY_DRAFT } from "../composer-draft";
import { composerDraftKey } from "../conversation-keys";
import { type ConversationRuntime, conversationRuntime } from "../conversation-runtime";
import type { ComposerDraft, ConversationProps, ConversationTarget, VoiceLiveTranscript } from "../conversation-types";
import { openDictationMicrophone } from "../microphone-start";
import { voiceLanguageNoticeShown } from "../voice-language-notice";
import {
  microphoneName,
  noSpeechText,
  recordingNotUnderstoodError,
  silentMicrophoneText,
  type VoiceStop,
  type VoiceStopReason,
  voiceCaptureError,
  voiceStopText,
  voiceTranscriptionError,
} from "../voice-status";
import workletUrl from "../voice-tap-worklet.js?url&no-inline";
import { conversationOwnerId } from "./composer-store";

const LIVE_TRANSCRIPT_INTERVAL_MS = 1_000;
const LIVE_TRANSCRIPT_REST_FACTOR = 3;
const STREAM_INTERVAL_MS = 250;
const SHORT_TRANSCRIPT_CHECK_SECONDS = 60;
const MINIMUM_TRANSCRIPT_LETTERS_PER_MINUTE = 5;
const SERVER_CACHE_MS = 10_000;
const SERVER_REFRESH_AFTER_PREPARE_MS = 500;
const PCM_CAPTURE_READY_TIMEOUT_MS = 200;
const WAV_HEADER_BYTES = 44;
const DIGITAL_SILENCE_INT16_PEAK = Math.floor(10 ** (-90 / 20) * 32_768);

interface PcmCapture {
  ready: Promise<boolean>;
  length: () => number;
  slice: (start?: number, end?: number) => Float32Array;
  clear: () => void;
  flush: () => Promise<void>;
  dispose: () => void;
}

const PCM_CAPTURE_FLUSH_TIMEOUT_MS = 150;

function createPcmCapture(stream: MediaStream): PcmCapture | undefined {
  if (typeof AudioContext === "undefined" || typeof AudioWorkletNode === "undefined") return undefined;
  let context: AudioContext | undefined;
  try {
    context = new AudioContext({ sampleRate: VOICE_AUDIO_LIMITS.sampleRate });
  } catch {
    return undefined;
  }
  if (context.sampleRate !== VOICE_AUDIO_LIMITS.sampleRate || !context.audioWorklet) {
    void context.close().catch(() => undefined);
    return undefined;
  }
  const openContext = context;
  const source = openContext.createMediaStreamSource(stream);
  const sink = openContext.createGain();
  sink.gain.value = 0;
  const maxSamples = VOICE_AUDIO_LIMITS.sampleRate * VOICE_AUDIO_LIMITS.maximumSeconds;
  const chunks: Float32Array[] = [];
  let totalSamples = 0;
  let processor: AudioWorkletNode | undefined;
  let inputStopped = false;
  let disposed = false;
  let flushResolve: (() => void) | undefined;

  const ready = Promise.race([
    openContext.audioWorklet
      .addModule(workletUrl)
      .then(() => {
        if (inputStopped || disposed) return false;
        processor = new AudioWorkletNode(openContext, "openbot-voice-tap", {
          channelCount: 1,
          channelCountMode: "explicit",
        });
        processor.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => {
          if (data === null) {
            const done = flushResolve;
            flushResolve = undefined;
            stopInput();
            done?.();
            return;
          }
          if (inputStopped || disposed || totalSamples >= maxSamples || data.length === 0) return;
          const remaining = maxSamples - totalSamples;
          const kept = data.length <= remaining ? data : data.subarray(0, remaining);
          chunks.push(kept);
          totalSamples += kept.length;
        };
        source.connect(processor);
        processor.connect(sink);
        sink.connect(openContext.destination);
        return true;
      })
      .catch(() => false),
    new Promise<boolean>((resolve) => {
      setTimeout(() => resolve(false), PCM_CAPTURE_READY_TIMEOUT_MS);
    }),
  ]);

  function slice(start = 0, end = totalSamples): Float32Array {
    const clampedStart = Math.max(0, Math.min(start, totalSamples));
    const clampedEnd = Math.max(clampedStart, Math.min(end, totalSamples));
    const output = new Float32Array(clampedEnd - clampedStart);
    let offset = 0;
    let written = 0;
    for (const chunk of chunks) {
      const chunkEnd = offset + chunk.length;
      if (chunkEnd > clampedStart && offset < clampedEnd) {
        const from = Math.max(0, clampedStart - offset);
        const to = Math.min(chunk.length, clampedEnd - offset);
        output.set(chunk.subarray(from, to), written);
        written += to - from;
        if (written >= output.length) break;
      }
      offset = chunkEnd;
    }
    return output;
  }

  function clear(): void {
    for (const chunk of chunks) chunk.fill(0);
    chunks.length = 0;
    totalSamples = 0;
  }

  function stopInput(): void {
    if (inputStopped) return;
    inputStopped = true;
    const done = flushResolve;
    flushResolve = undefined;
    if (processor) {
      processor.port.onmessage = null;
      try {
        source.disconnect(processor);
        processor.disconnect();
        sink.disconnect();
      } catch {}
    }
    void openContext.close().catch(() => undefined);
    done?.();
  }

  async function flush(): Promise<void> {
    if (inputStopped || disposed || !processor) {
      stopInput();
      return;
    }
    const activeProcessor = processor;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (flushResolve === finish) flushResolve = undefined;
        stopInput();
        resolve();
      }, PCM_CAPTURE_FLUSH_TIMEOUT_MS);
      const finish = () => {
        clearTimeout(timer);
        resolve();
      };
      flushResolve = finish;
      try {
        activeProcessor.port.postMessage("flush");
      } catch {
        clearTimeout(timer);
        flushResolve = undefined;
        stopInput();
        resolve();
      }
    });
  }

  function dispose(): void {
    stopInput();
    if (disposed) return;
    disposed = true;
    clear();
  }

  return {
    ready,
    length: () => totalSamples,
    slice,
    clear,
    flush,
    dispose,
  };
}

function tailIsDigitallySilent(segmentSamples: Float32Array, coveredLength: number): boolean {
  if (coveredLength <= 0 || coveredLength > segmentSamples.length) return false;
  const unheard = segmentSamples.subarray(coveredLength);
  return unheard.length === 0 || samplesAreSilent(unheard);
}

function wavIsDigitallySilent(wav: Uint8Array): boolean {
  if (wav.byteLength <= WAV_HEADER_BYTES + 1) return false;
  const pcmBytes = wav.byteLength - WAV_HEADER_BYTES;
  const view = new DataView(wav.buffer, wav.byteOffset + WAV_HEADER_BYTES, pcmBytes);
  const count = pcmBytes >> 1;
  for (let index = 0; index < count; index += 1) {
    if (Math.abs(view.getInt16(index * 2, true)) > DIGITAL_SILENCE_INT16_PEAK) return false;
  }
  return true;
}

function transcriptTooShortForRecording(text: string, recordingSeconds: number): boolean {
  if (recordingSeconds < SHORT_TRANSCRIPT_CHECK_SECONDS) return false;
  const letters = [...text.replace(/[\s\p{P}\p{S}]/gu, "")].length;
  return letters * 60 < recordingSeconds * MINIMUM_TRANSCRIPT_LETTERS_PER_MINUTE;
}

interface LiveSegments {
  samples: number;
  text: string;
  heardText: string;
  shownText: string;
  onePassSamples: number;
  heardSamples: number;
  heardTailText: string;
}

function noLiveSegments(onePassSamples = 0): LiveSegments {
  return {
    samples: 0,
    text: "",
    heardText: "",
    shownText: "",
    onePassSamples,
    heardSamples: 0,
    heardTailText: "",
  };
}

async function onePassText(
  voice: ConversationRuntime["voice"],
  samples: Float32Array,
  segments: LiveSegments,
  joinedText: string,
  restText: string,
  context?: VoiceTranscriptionContext,
): Promise<string> {
  if (!joinedText || !segments.text || !restText || segments.samples === 0 || samples.length > segments.onePassSamples)
    return joinedText;
  const whole = await voice
    .transcribe({ audio: samplesToWav(samples), ...(context ? { context } : {}) })
    .catch(() => ({ text: "" }));
  const wholeText = whole.text.trim();
  return wholeText && keepsHeardWords(joinedText, wholeText) ? wholeText : joinedText;
}

export function usesUnsavedDefaultModel(settings: VoiceSettingsState, server: VoiceServerSettings | null): boolean {
  return server?.routes.dictation !== true && !settings.saved && settings.modelId === DEFAULT_VOICE_MODEL_ID;
}

export interface VoiceCloudStream {
  streamId: string;
  sentSamples: number;
  stopTranscript: () => void;
}

interface VoiceSubmitHooks {
  saveEdit: (
    draftOverride?: ComposerDraft,
    target?: ConversationTarget & { deliveryId: string; originalAttachmentIds: string[] },
    submittedSnapshot?: ComposerDraft,
  ) => Promise<boolean>;
  submit: (
    draftOverride?: ComposerDraft,
    targetOverride?: ConversationTarget,
    submittedSnapshot?: ComposerDraft,
  ) => Promise<boolean>;
  restoreTranscript: (target: ConversationTarget, transcript: string) => void;
}

type MaybeAccessor<Value> = Value | (() => Value);

function readText(value: MaybeAccessor<string | undefined> | undefined): string {
  const resolved = typeof value === "function" ? value() : value;
  return typeof resolved === "string" ? resolved.trim() : "";
}

type VoiceStoreProps = Pick<ConversationProps, "runtime"> & {
  agent:
    | (Pick<NonNullable<ConversationProps["agent"]>, "id"> & {
        name?: MaybeAccessor<string | undefined> | undefined;
        description?: MaybeAccessor<string | undefined> | undefined;
        workspacePath?: MaybeAccessor<string | undefined> | undefined;
      })
    | undefined;
  channel?:
    | (Pick<NonNullable<ConversationProps["channel"]>, "id"> & {
        name?: MaybeAccessor<string | undefined> | undefined;
        description?: MaybeAccessor<string | undefined> | undefined;
      })
    | undefined;
  server:
    | (Pick<NonNullable<ConversationProps["server"]>, "id"> & { name?: MaybeAccessor<string | undefined> | undefined })
    | undefined;
};

function transcriptionContextFor(props: VoiceStoreProps): VoiceTranscriptionContext | undefined {
  const title = readText(props.channel?.name) || readText(props.agent?.name);
  const workspaceName = readText(props.agent?.workspacePath).split(/[/\\]/u).filter(Boolean).at(-1);
  const descriptionParts = [
    readText(props.channel?.description),
    readText(props.agent?.description),
    workspaceName,
    readText(props.server?.name),
  ].filter((part): part is string => Boolean(part));
  const description = descriptionParts.join(" ");
  if (!title && !description) return undefined;
  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
  };
}

export interface VoiceStoreDeps {
  props: VoiceStoreProps;
  resources: {
    voiceSubmitRequest:
      | undefined
      | {
          agentId: string;
          serverId: string;
          draft: ComposerDraft;
          queuedEdit: { deliveryId: string; originalAttachmentIds: string[] } | undefined;
        };
    voiceDisposed: boolean;
    voiceRequestGeneration: number;
    voiceRecorder: Pick<MediaRecorder, "state" | "stop"> | undefined;
    voiceStream: { getTracks(): Array<Pick<MediaStreamTrack, "stop">> } | undefined;
    voiceRecordingTimer: ReturnType<typeof setTimeout> | undefined;
    voiceElapsedTimer: ReturnType<typeof setInterval> | undefined;
    voiceChunks: Blob[];
    voiceLiveRequest: Promise<void> | undefined;
    keptVoiceRecordings?: KeptVoiceRecordings;
    voiceCloudStream: VoiceCloudStream | undefined;
    voiceMeterStop: (() => void) | undefined;
    voiceAgentId: string | undefined;
    voiceServerId: string | undefined;
    voiceThreadSend: boolean;
  };
  voicePhase: () => "idle" | "preparing" | "requesting" | "recording" | "transcribing";
  setVoicePhase: (phase: "idle" | "preparing" | "requesting" | "recording" | "transcribing") => void;
  setVoiceModelProgress: (progress: number | null) => void;
  voiceElapsedSeconds: () => number;
  setVoiceElapsedSeconds: (seconds: number) => void;
  setVoiceLiveTranscript: (transcript: VoiceLiveTranscript | null) => void;
  setVoiceLivePreview?: (livePreview: boolean) => void;
  voiceThreadKey: () => string | undefined;
  setVoiceThreadKey: (key: string | undefined) => void;
  setVoiceLevels: (levels: number[]) => void;
  drafts: () => Record<string, ComposerDraft>;
  setDrafts: (update: (current: Record<string, ComposerDraft>) => Record<string, ComposerDraft>) => void;
  setConversationErrors: (update: (current: Record<string, string>) => Record<string, string>) => void;
  setComposerError: (error: string | null, targetOverride?: ConversationTarget) => void;
  setComposerFocusRequest: (update: (current: number) => number) => void;
  clearConversationError: (target: ConversationTarget) => void;
  replaceConversationError: (target: ConversationTarget, shown: string | null, next: string | null) => void;
  setConversationError: (target: ConversationTarget, message: string) => void;
  viewIsMounted: () => boolean;
  setVoiceStopNotice?: (stop: VoiceStop | null) => void;
  offerVoiceLanguageChoice?: (target: ConversationTarget) => void;
  hooks: VoiceSubmitHooks;
  thread?: VoiceThreadHooks;
}

interface VoiceThreadHooks {
  openDraftKey: () => string | undefined;
  besideDraftShown?: (key: string) => boolean;
  appendTranscript: (key: string, text: string) => void;
  send: (key: string) => Promise<void>;
  reportError: (message: string, options?: { retry?: () => void; lasting?: boolean }) => void;
}

type OtherLanguageStep =
  | { phase: "offered" }
  | { phase: "downloading"; modelId: LocalVoiceModelId; progress: number | null }
  | { phase: "failed"; modelId: LocalVoiceModelId };

export interface KeptVoiceRecording {
  target: ConversationTarget;
  threadKey: string | undefined;
  voice: ReturnType<typeof conversationRuntime>["voice"];
  audio: Uint8Array;
  earlierText: string;
  message: string;
  otherLanguage?: OtherLanguageStep | undefined;
}

export interface KeptVoiceRecordings {
  entries: Map<string, KeptVoiceRecording>;
  version: () => number;
  changed: () => void;
}

export function createVoiceStore(deps: VoiceStoreDeps) {
  const { resources } = deps;
  const keptRecordings = resources.keptVoiceRecordings;
  let preparingModelId: VoiceModelId | null = null;
  let unrequestedStop: VoiceStop | null = null;
  let cloudStreamLost = false;
  let usesDefaultParakeet = false;
  let liveSegments = noLiveSegments();
  let downloadEventGeneration = 0;
  let pcmCapture: PcmCapture | undefined;
  let serverCache:
    | { voice: ConversationRuntime["voice"]; value: VoiceServerSettings | null; fetchedAt: number }
    | undefined;

  async function getVoiceServer(
    voice: ConversationRuntime["voice"],
    force = false,
  ): Promise<VoiceServerSettings | null> {
    const now = performance.now();
    if (!force && serverCache && serverCache.voice === voice && now - serverCache.fetchedAt < SERVER_CACHE_MS) {
      return serverCache.value;
    }
    const value = await voice.getServer().catch(() => null);
    serverCache = { voice, value, fetchedAt: performance.now() };
    return value;
  }

  async function startVoiceRecording(threadKey?: string): Promise<void> {
    const agentId = conversationOwnerId(deps.props);
    const serverId = deps.props.server?.id ?? "local";
    if (!agentId || deps.voicePhase() !== "idle") return;
    deps.setVoiceThreadKey(threadKey);
    stopSpokenReply();
    unlockCompletionSound();
    const target = { agentId, serverId };
    const destination = { ...target, threadKey };
    const fail = (message: string) =>
      threadKey === undefined ? deps.setConversationError(target, message) : deps.thread?.reportError(message);
    const stillOpen = () =>
      deps.viewIsMounted() &&
      conversationOwnerId(deps.props) === agentId &&
      (deps.props.server?.id ?? "local") === serverId &&
      (deps.thread?.openDraftKey() === threadKey ||
        (threadKey !== undefined && deps.thread?.besideDraftShown?.(threadKey) === true));
    deps.setVoiceStopNotice?.(null);
    if (threadKey === undefined) {
      forgetKeptRecording(target);
      deps.clearConversationError(target);
      deps.setComposerError(null);
    }
    resources.voiceSubmitRequest = undefined;
    const generation = ++resources.voiceRequestGeneration;
    deps.setVoicePhase("preparing");
    deps.setVoiceModelProgress(null);
    let releaseMicrophone: (() => void) | undefined;
    let cloud: VoiceCloudStream | undefined;
    try {
      const voice = conversationRuntime(deps.props).voice;
      let settings: VoiceSettingsState | undefined;
      let livePreview = true;
      let onePassSamples = 0;
      let streamed = false;
      const applyVoiceRoute = (loadedSettings: VoiceSettingsState, server: VoiceServerSettings | null) => {
        const model = VOICE_MODELS.find((candidate) => candidate.id === loadedSettings.modelId);
        const own = server?.routes.dictation === true;
        livePreview = !own && (model?.livePreview ?? true);
        onePassSamples = own ? 0 : (model?.onePassSeconds ?? 0) * VOICE_AUDIO_LIMITS.sampleRate;
        usesDefaultParakeet = usesUnsavedDefaultModel(loadedSettings, server);
        streamed = !own && model?.kind === "cloud" && model.provider === "elevenlabs";
        return { model, own };
      };
      const prepare = voice.prepareModel();
      const prepareStartedAt = performance.now();
      const [, modelStatus] = await Promise.all([
        Promise.all([voice.getSettings(), getVoiceServer(voice, true)]).then(([loadedSettings, server]) => {
          settings = loadedSettings;
          preparingModelId = loadedSettings.modelId;
          const { model, own } = applyVoiceRoute(loadedSettings, server);
          if (!own && model?.kind === "local") showRunningDownload(voice, generation);
        }),
        prepare,
      ]);
      if (resources.voiceDisposed || resources.voiceRequestGeneration !== generation) return;
      const currentServer = await getVoiceServer(
        voice,
        performance.now() - prepareStartedAt >= SERVER_REFRESH_AFTER_PREPARE_MS,
      );
      if (resources.voiceDisposed || resources.voiceRequestGeneration !== generation) return;
      if (settings) applyVoiceRoute(settings, currentServer);
      deps.setVoiceLivePreview?.(livePreview);
      if (modelStatus.phase !== "ready") {
        deps.setVoicePhase("idle");
        deps.setVoiceModelProgress(null);
        if (threadKey !== undefined && voiceKeyMissing(modelStatus.message)) showDictationKeyNotice(modelStatus);
        else fail(currentText().errorMessage(modelStatus.message, currentText().t("composer.voice.prepareFailed")));
        return;
      }
      closeVoiceKeyNotice("voice.dictation");
      if (!stillOpen()) {
        deps.setVoicePhase("idle");
        deps.setVoiceModelProgress(null);
        return;
      }
      deps.setVoicePhase("requesting");
      deps.setVoiceModelProgress(null);
      const stream = await openDictationMicrophone(conversationRuntime(deps.props).microphoneAllowed);
      releaseMicrophone = () => {
        for (const track of stream.getTracks()) track.stop();
        if (resources.voiceStream !== stream) return;
        resources.voiceStream = undefined;
        resources.voiceRecorder = undefined;
      };
      if (resources.voiceDisposed || !stillOpen() || resources.voiceRequestGeneration !== generation) {
        releaseMicrophone();
        if (!resources.voiceDisposed && resources.voiceRequestGeneration === generation) deps.setVoicePhase("idle");
        return;
      }
      cloud = streamed ? await openCloudStream(destination, fail, stillOpen, generation) : undefined;
      if (streamed && !cloud) {
        releaseMicrophone();
        return;
      }
      const capture = createPcmCapture(stream);
      if (capture) {
        const ready = await capture.ready;
        if (resources.voiceDisposed || !stillOpen() || resources.voiceRequestGeneration !== generation) {
          capture.dispose();
          if (cloud && resources.voiceCloudStream === cloud) cancelCloudStream();
          releaseMicrophone();
          if (!resources.voiceDisposed && resources.voiceRequestGeneration === generation) deps.setVoicePhase("idle");
          return;
        }
        if (!ready) {
          capture.dispose();
        } else {
          capture.clear();
          pcmCapture?.dispose();
          pcmCapture = capture;
        }
      }
      const recorder = new MediaRecorder(stream);
      resources.voiceStream = stream;
      resources.voiceRecorder = recorder;
      resources.voiceAgentId = agentId;
      resources.voiceServerId = serverId;
      resources.voiceThreadSend = false;
      resources.voiceChunks = [];
      const segments = noLiveSegments(onePassSamples);
      liveSegments = segments;
      let nextLiveTranscriptAt = 0;
      deps.setVoiceLiveTranscript(null);
      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size === 0 || resources.voiceRecorder !== recorder) return;
        resources.voiceChunks.push(event.data);
        const startedAt = performance.now();
        const rested = cloud !== undefined || startedAt >= nextLiveTranscriptAt;
        if (livePreview && rested && recorder.state === "recording" && !resources.voiceLiveRequest) {
          const request = cloud
            ? streamNewAudio(recorder, cloud)
            : refreshLiveTranscript(recorder, destination, segments).then((outcome) => {
                if (outcome === "stop-preview") {
                  livePreview = false;
                  segments.onePassSamples = 0;
                  deps.setVoiceLivePreview?.(false);
                  return;
                }
                if (outcome === "more-audio") return;
                const finishedAt = performance.now();
                nextLiveTranscriptAt = finishedAt + (finishedAt - startedAt) * LIVE_TRANSCRIPT_REST_FACTOR;
              });
          resources.voiceLiveRequest = request.finally(() => {
            resources.voiceLiveRequest = undefined;
          });
        }
      });
      recorder.addEventListener("stop", () => {
        if (resources.voiceRecorder !== recorder) return;
        if (deps.voicePhase() === "recording" && !resources.voiceDisposed) {
          announceStop("microphone");
          deps.setVoicePhase("transcribing");
        }
        void finishVoiceRecording(recorder);
      });
      pcmCapture?.clear();
      recorder.start(cloud ? STREAM_INTERVAL_MS : LIVE_TRANSCRIPT_INTERVAL_MS);
      startVoiceMeter(stream, target, threadKey);
      startVoiceElapsedTimer();
      deps.setVoicePhase("recording");
      resources.voiceRecordingTimer = setTimeout(
        () => stopUnrequested("limit"),
        VOICE_AUDIO_LIMITS.maximumSeconds * 1_000,
      );
    } catch (error) {
      pcmCapture?.dispose();
      pcmCapture = undefined;
      releaseMicrophone?.();
      if (cloud && resources.voiceCloudStream === cloud) cancelCloudStream();
      if (resources.voiceDisposed || resources.voiceRequestGeneration !== generation) return;
      deps.setVoicePhase("idle");
      fail(voiceCaptureError(error));
    }
  }

  function showRunningDownload(voice: ConversationRuntime["voice"], generation: number): void {
    void voice
      .getModelStatus()
      .then((status) => {
        if (downloadEventGeneration !== generation) showDownloadProgress(status, generation);
      })
      .catch(() => {});
  }

  function showDownloadProgress(status: VoiceModelStatus, generation: number): void {
    if (
      deps.voicePhase() !== "preparing" ||
      resources.voiceRequestGeneration !== generation ||
      status.phase !== "downloading"
    )
      return;
    deps.setVoiceModelProgress(status.progress ?? 0);
  }

  function dropVoiceStart(): void {
    if (deps.voicePhase() !== "preparing") return;
    resources.voiceRequestGeneration += 1;
    deps.setVoicePhase("idle");
    deps.setVoiceModelProgress(null);
  }

  async function openCloudStream(
    destination: Omit<VoiceLiveTranscript, "text">,
    fail: (message: string) => void,
    stillOpen: () => boolean,
    generation: number,
  ): Promise<VoiceCloudStream | undefined> {
    const voice = conversationRuntime(deps.props).voice;
    let streamId: string;
    try {
      ({ streamId } = await voice.startStream());
    } catch (error) {
      if (resources.voiceRequestGeneration === generation) deps.setVoicePhase("idle");
      fail(voiceTranscriptionError(error));
      return undefined;
    }
    if (resources.voiceDisposed || !stillOpen() || resources.voiceRequestGeneration !== generation) {
      void voice.cancelStream({ streamId }).catch(() => {});
      if (!resources.voiceDisposed && resources.voiceRequestGeneration === generation) deps.setVoicePhase("idle");
      return undefined;
    }
    const stopTranscript = voice.onStreamTranscript((event) => {
      if (event.streamId === streamId && !resources.voiceDisposed)
        deps.setVoiceLiveTranscript({ ...destination, text: event.text.trim() });
    });
    const cloud = { streamId, sentSamples: 0, stopTranscript };
    resources.voiceCloudStream = cloud;
    return cloud;
  }

  async function sendCloudSamples(cloud: VoiceCloudStream, samples: Float32Array): Promise<void> {
    if (samples.length === 0) return;
    const pcm = encodePcm16(samples);
    cloud.sentSamples += samples.length;
    const voice = conversationRuntime(deps.props).voice;
    for (let offset = 0; offset < pcm.byteLength; offset += VOICE_STREAM_LIMITS.maximumChunkBytes)
      await voice.appendStream({
        streamId: cloud.streamId,
        pcm: pcm.slice(offset, offset + VOICE_STREAM_LIMITS.maximumChunkBytes),
      });
  }

  async function sendCloudAudio(cloud: VoiceCloudStream, samples: Float32Array): Promise<void> {
    const fresh = samples.subarray(cloud.sentSamples);
    await sendCloudSamples(cloud, fresh);
  }

  async function streamNewAudio(recorder: MediaRecorder, cloud: VoiceCloudStream): Promise<void> {
    const activeCapture = pcmCapture;
    if (activeCapture) {
      if (activeCapture.length() <= cloud.sentSamples) return;
      const fresh = activeCapture.slice(cloud.sentSamples);
      try {
        await sendCloudSamples(cloud, fresh);
      } catch {
        if (resources.voiceRecorder !== recorder || deps.voicePhase() !== "recording") return;
        playVoiceStop();
        cloudStreamLost = true;
        stopVoiceRecording();
      }
      return;
    }
    let samples: Float32Array;
    try {
      samples = await recordingToSamples(new Blob(resources.voiceChunks, { type: recorder.mimeType }));
    } catch {
      return;
    }
    try {
      await sendCloudAudio(cloud, samples);
    } catch {
      if (resources.voiceRecorder !== recorder || deps.voicePhase() !== "recording") return;
      playVoiceStop();
      cloudStreamLost = true;
      stopVoiceRecording();
    }
  }

  function cancelCloudStream(): void {
    const cloud = resources.voiceCloudStream;
    if (!cloud) return;
    resources.voiceCloudStream = undefined;
    cloud.stopTranscript();
    void conversationRuntime(deps.props)
      .voice.cancelStream({ streamId: cloud.streamId })
      .catch(() => {});
  }

  const removeVoiceModelListener = conversationRuntime(deps.props).voice.onModelStatus((status) => {
    if (status.modelId !== preparingModelId) return;
    downloadEventGeneration = resources.voiceRequestGeneration;
    showDownloadProgress(status, resources.voiceRequestGeneration);
  });
  onCleanup(removeVoiceModelListener);

  function stopVoiceRecording(): void {
    if (deps.voicePhase() !== "recording" || !resources.voiceRecorder) return;
    deps.setVoicePhase("transcribing");
    stopVoiceElapsedTimer();
    if (resources.voiceRecordingTimer) clearTimeout(resources.voiceRecordingTimer);
    resources.voiceRecordingTimer = undefined;
    resources.voiceRecorder.stop();
    stopVoiceStream();
  }

  function stopVoiceRecordingAndSend(): void {
    if (deps.voicePhase() !== "recording" || deps.voiceThreadKey() === undefined) return;
    resources.voiceThreadSend = true;
    stopVoiceRecording();
  }

  function announceStop(reason: VoiceStopReason): void {
    playVoiceStop();
    if (!resources.voiceAgentId || !resources.voiceServerId) return;
    unrequestedStop = {
      target: { agentId: resources.voiceAgentId, serverId: resources.voiceServerId },
      threadKey: deps.voiceThreadKey(),
      reason,
      saved: false,
    };
    deps.setVoiceStopNotice?.(unrequestedStop);
  }

  function stopUnrequested(reason: VoiceStopReason): void {
    if (deps.voicePhase() !== "recording" || !resources.voiceRecorder) return;
    announceStop(reason);
    stopVoiceRecording();
  }

  function cancelVoiceRecording(): void {
    if (deps.voicePhase() === "preparing") {
      dropVoiceStart();
      return;
    }
    const recorder = resources.voiceRecorder;
    if (deps.voicePhase() !== "recording" || !recorder) return;
    stopVoiceElapsedTimer();
    if (resources.voiceRecordingTimer) clearTimeout(resources.voiceRecordingTimer);
    resources.voiceRecordingTimer = undefined;
    resources.voiceRecorder = undefined;
    resources.voiceAgentId = undefined;
    resources.voiceServerId = undefined;
    resources.voiceThreadSend = false;
    resources.voiceChunks = [];
    resources.voiceSubmitRequest = undefined;
    pcmCapture?.dispose();
    pcmCapture = undefined;
    recorder.stop();
    stopVoiceStream();
    cancelCloudStream();
    deps.setVoiceLiveTranscript(null);
    deps.setVoicePhase("idle");
  }

  function startVoiceMeter(stream: MediaStream, target: ConversationTarget, threadKey: string | undefined): void {
    resources.voiceMeterStop?.();
    const notice = silentMicrophoneText(microphoneName(stream));
    const showNotice = () =>
      threadKey === undefined ? deps.replaceConversationError(target, null, notice) : deps.thread?.reportError(notice);
    const clearNotice = () => deps.replaceConversationError(target, notice, null);
    const stop = startLevelMeter(stream, deps.setVoiceLevels, (silent) => (silent ? showNotice() : clearNotice()));
    if (!stop) return;
    resources.voiceMeterStop = () => {
      stop();
      if (!resources.voiceDisposed) clearNotice();
      resources.voiceMeterStop = undefined;
    };
  }

  async function refreshLiveTranscript(
    recorder: MediaRecorder,
    destination: Omit<VoiceLiveTranscript, "text">,
    segments: LiveSegments,
  ): Promise<"more-audio" | "rest" | "stop-preview"> {
    const voice = conversationRuntime(deps.props).voice;
    try {
      if (resources.voiceRecorder !== recorder || deps.voicePhase() !== "recording") return "rest";
      const activeCapture = pcmCapture;
      let segmentSamples: Float32Array;
      let totalSamples: number;
      if (activeCapture) {
        totalSamples = activeCapture.length();
        if (totalSamples <= segments.samples) return "rest";
        segmentSamples = activeCapture.slice(segments.samples, totalSamples);
      } else {
        const samples = await recordingToSamples(new Blob(resources.voiceChunks, { type: recorder.mimeType }));
        totalSamples = samples.length;
        segmentSamples = samples.subarray(segments.samples);
      }
      if (resources.voiceRecorder !== recorder || deps.voicePhase() !== "recording") return "rest";
      const relativeEnd = liveSegmentEnd(segmentSamples, 0);
      const end = relativeEnd === null ? null : segments.samples + relativeEnd;
      const audio = samplesToWav(relativeEnd === null ? segmentSamples : segmentSamples.subarray(0, relativeEnd));
      const context = transcriptionContextFor(deps.props);
      const result = await voice.transcribe({
        audio,
        ...(context ? { context } : {}),
      });
      const trimmed = result.text.trim();
      const text = joinTranscriptText(segments.text, trimmed);
      if (end !== null) {
        segments.samples = end;
        segments.text = text;
        segments.heardSamples = end;
        segments.heardTailText = "";
      } else {
        segments.heardSamples = totalSamples;
        segments.heardTailText = trimmed;
      }
      const steadyText = steadyLiveText(segments.shownText, segments.heardText, text);
      segments.heardText = text;
      if (end === null || steadyText.length > segments.shownText.length) segments.shownText = steadyText;
      if (resources.voiceRecorder === recorder && !resources.voiceDisposed)
        deps.setVoiceLiveTranscript({ ...destination, text: segments.shownText });
      const server = await getVoiceServer(voice);
      if (server?.routes.dictation === true) return "stop-preview";
      return end !== null ? "more-audio" : "rest";
    } catch {
      const server = await getVoiceServer(voice, true);
      return server?.routes.dictation === true ? "stop-preview" : "rest";
    }
  }

  async function finishVoiceRecording(recorder: Pick<MediaRecorder, "mimeType" | "stream">): Promise<void> {
    const mimeType = recorder.mimeType;
    const targetAgentId = resources.voiceAgentId;
    const targetServerId = resources.voiceServerId;
    const threadKey = deps.voiceThreadKey();
    const sendThread = resources.voiceThreadSend;
    const chunks = resources.voiceChunks;
    const submitRequest = resources.voiceSubmitRequest;
    const stop = unrequestedStop;
    unrequestedStop = null;
    const lasting = stop !== null || cloudStreamLost;
    cloudStreamLost = false;
    const offerLanguageChoice = usesDefaultParakeet;
    usesDefaultParakeet = false;
    const cloud = resources.voiceCloudStream;
    const segments = liveSegments;
    liveSegments = noLiveSegments();
    const capture = pcmCapture;
    pcmCapture = undefined;
    resources.voiceCloudStream = undefined;
    resources.voiceRecorder = undefined;
    resources.voiceAgentId = undefined;
    resources.voiceServerId = undefined;
    resources.voiceThreadSend = false;
    resources.voiceChunks = [];
    resources.voiceSubmitRequest = undefined;
    stopVoiceElapsedTimer();
    if (resources.voiceRecordingTimer) clearTimeout(resources.voiceRecordingTimer);
    resources.voiceRecordingTimer = undefined;
    stopVoiceStream();
    if (!targetAgentId || !targetServerId || resources.voiceDisposed) {
      capture?.dispose();
      if (cloud) {
        cloud.stopTranscript();
        void conversationRuntime(deps.props)
          .voice.cancelStream({ streamId: cloud.streamId })
          .catch(() => {});
      }
      return;
    }
    const analytics = desktopAnalytics.scope();
    const audioDurationSeconds = deps.voiceElapsedSeconds();
    const startedAt = performance.now();
    let retryable: Omit<KeptVoiceRecording, "message"> | undefined;
    try {
      await capture?.flush();
      await resources.voiceLiveRequest;
      const voice = conversationRuntime(deps.props).voice;
      let result: { text: string };
      let allSilent: boolean | undefined;
      if (cloud) {
        let cloudSamples: Float32Array | undefined;
        const usedCapture = Boolean(capture && (capture.length() > 0 || cloud.sentSamples > 0));
        try {
          if (usedCapture && capture) {
            if (capture.length() > cloud.sentSamples) await sendCloudSamples(cloud, capture.slice(cloud.sentSamples));
          } else if (chunks.length > 0) {
            cloudSamples = await recordingToSamples(new Blob(chunks, { type: mimeType }));
            await sendCloudAudio(cloud, cloudSamples);
          }
        } catch (error) {
          void voice.cancelStream({ streamId: cloud.streamId }).catch(() => {});
          throw error;
        }
        result = await voice.finishStream({ streamId: cloud.streamId });
        if (!result.text.trim()) {
          if (usedCapture && capture) allSilent = samplesAreSilent(capture.slice(0));
          else if (cloudSamples) allSilent = samplesAreSilent(cloudSamples);
        }
      } else {
        if (chunks.length === 0 && (!capture || capture.length() === 0))
          throw new Error(currentText().t("composer.voice.noSpeechRecorded"));
        const useCapture =
          capture !== undefined && (capture.length() > 0 || segments.samples > 0 || segments.heardSamples > 0);
        let fullSamples: Float32Array | undefined;
        const loadFullSamples = async (): Promise<Float32Array> => {
          if (!fullSamples) {
            fullSamples = useCapture
              ? capture.slice(0)
              : await recordingToSamples(new Blob(chunks, { type: mimeType }));
          }
          return fullSamples;
        };
        const totalSamples = useCapture ? capture.length() : (await loadFullSamples()).length;
        const segmentSamples = useCapture
          ? capture.slice(segments.samples, totalSamples)
          : (await loadFullSamples()).subarray(segments.samples);
        const coveredLength = segments.heardSamples - segments.samples;
        const coveredByLive =
          Boolean(segments.text || segments.heardTailText) && tailIsDigitallySilent(segmentSamples, coveredLength);
        const audio = samplesToWav(segmentSamples);
        const wholeRecordingUnheard = segments.samples > 0 && !segments.text;
        retryable = {
          target: { agentId: targetAgentId, serverId: targetServerId },
          threadKey,
          voice,
          audio: wholeRecordingUnheard ? samplesToWav(await loadFullSamples()) : audio,
          earlierText: segments.text,
        };
        const context = transcriptionContextFor(deps.props);
        const restText = coveredByLive
          ? segments.heardTailText
          : (await voice.transcribe({ audio, ...(context ? { context } : {}) })).text.trim();
        const joinedText = joinTranscriptText(segments.text, restText);
        const server = await getVoiceServer(voice);
        const needsOnePass =
          server?.routes.dictation !== true &&
          Boolean(joinedText) &&
          Boolean(segments.text) &&
          Boolean(restText) &&
          segments.samples > 0 &&
          totalSamples <= segments.onePassSamples;
        result = {
          text: needsOnePass
            ? await onePassText(voice, await loadFullSamples(), segments, joinedText, restText, context)
            : joinedText,
        };
        if (!result.text.trim()) {
          allSilent = samplesAreSilent(await loadFullSamples());
        }
      }
      if (!result.text.trim()) {
        if (retryable) retryable = { ...retryable, otherLanguage: await otherLanguageOffer(retryable, allSilent) };
        throw new Error(
          await noSpeechText(allSilent ?? new Blob(chunks, { type: mimeType }), microphoneName(recorder.stream)),
        );
      }
      if (retryable && keptRecordings && transcriptTooShortForRecording(result.text, audioDurationSeconds))
        throw new Error(currentText().t("composer.voice.transcriptTooShort"));
      retryable = undefined;
      analytics.track("voice_transcription", {
        result: "succeeded",
        audio_duration_seconds: audioDurationSeconds,
        duration_ms: Math.max(0, Math.round(performance.now() - startedAt)),
      });
      if (resources.voiceDisposed) return;
      if (threadKey !== undefined) {
        deps.thread?.appendTranscript(threadKey, result.text);
        if (stop) deps.setVoiceStopNotice?.({ ...stop, saved: true });
        if (sendThread) await deps.thread?.send(threadKey);
        return;
      }
      const recordingTarget = { agentId: targetAgentId, serverId: targetServerId };
      deps.clearConversationError(recordingTarget);
      const draft = submitRequest?.draft ?? deps.drafts()[composerDraftKey(recordingTarget)] ?? EMPTY_DRAFT;
      const transcribedDraft = { ...draft, text: appendVoiceTranscript(draft.text, result.text) };
      const spokenReply = !deps.props.runtime;
      const inChannel = (agentId: string) => ({ channel: deps.props.channel?.id === agentId });
      if (submitRequest) {
        const target = { agentId: submitRequest.agentId, serverId: submitRequest.serverId };
        if (spokenReply) noteDictatedMessage(target, result.text, inChannel(target.agentId));
        let delivered: boolean;
        if (submitRequest.queuedEdit) {
          delivered = await deps.hooks.saveEdit(
            transcribedDraft,
            {
              ...target,
              ...submitRequest.queuedEdit,
            },
            submitRequest.draft,
          );
        } else {
          delivered = await deps.hooks.submit(transcribedDraft, target, submitRequest.draft);
        }
        if (!delivered) {
          if (spokenReply) forgetDictatedMessage(target);
          deps.hooks.restoreTranscript(target, result.text);
        }
      } else {
        if (spokenReply) noteDictatedMessage(recordingTarget, result.text, inChannel(targetAgentId));
        const key = composerDraftKey(recordingTarget);
        deps.setDrafts((current) => ({ ...current, [key]: transcribedDraft }));
        if (stop) deps.setVoiceStopNotice?.({ ...stop, saved: true });
        if (
          conversationOwnerId(deps.props) === targetAgentId &&
          (deps.props.server?.id ?? "local") === targetServerId
        ) {
          deps.setComposerFocusRequest((current) => current + 1);
        }
      }
      if (offerLanguageChoice) deps.offerVoiceLanguageChoice?.(recordingTarget);
      if (
        !deps.props.runtime &&
        window.openbot?.voice &&
        result.text.trim() &&
        (!offerLanguageChoice || voiceLanguageNoticeShown())
      )
        void maybeShowVoiceModelUpgradeToast(window.openbot.voice);
    } catch (error) {
      analytics.track("voice_transcription", {
        result: "failed",
        audio_duration_seconds: audioDurationSeconds,
        duration_ms: Math.max(0, Math.round(performance.now() - startedAt)),
        failure_code: "transcription_failed",
      });
      const stoppedHere = stop && stop.reason !== "left" ? stop : null;
      if (stoppedHere && !resources.voiceDisposed) deps.setVoiceStopNotice?.(null);
      const message = stoppedHere
        ? `${voiceStopText(stoppedHere)} ${voiceTranscriptionError(error)}`
        : voiceTranscriptionError(error);
      if (retryable) reportFailure(withoutHeardText(retryable, error), message, lasting);
      else if (!resources.voiceDisposed && threadKey !== undefined) deps.thread?.reportError(message, { lasting });
      else if (!resources.voiceDisposed) {
        const target = { agentId: targetAgentId, serverId: targetServerId };
        deps.setConversationErrors((current) => ({
          ...current,
          [composerDraftKey(target)]: message,
        }));
      }
    } finally {
      capture?.dispose();
      cloud?.stopTranscript();
      if (!resources.voiceDisposed) {
        deps.setVoiceLiveTranscript(null);
        deps.setVoicePhase("idle");
      }
    }
  }

  function withoutHeardText<Recording extends Omit<KeptVoiceRecording, "message">>(
    recording: Recording,
    error: unknown,
  ): Recording {
    if (!recording.earlierText || !recordingNotUnderstoodError(error) || resources.voiceDisposed) return recording;
    insertTranscript(recording, recording.earlierText);
    return { ...recording, earlierText: "" };
  }

  function insertTranscript(
    { target, threadKey }: Pick<KeptVoiceRecording, "target" | "threadKey">,
    text: string,
  ): void {
    if (threadKey !== undefined) {
      deps.thread?.appendTranscript(threadKey, text);
      return;
    }
    if (!deps.props.runtime) noteDictatedMessage(target, text, { channel: deps.props.channel?.id === target.agentId });
    const key = composerDraftKey(target);
    deps.setDrafts((current) => {
      const draft = current[key] ?? EMPTY_DRAFT;
      return { ...current, [key]: { ...draft, text: appendVoiceTranscript(draft.text, text) } };
    });
    if (conversationOwnerId(deps.props) === target.agentId && (deps.props.server?.id ?? "local") === target.serverId)
      deps.setComposerFocusRequest((current) => current + 1);
  }

  function reportFailure(recording: Omit<KeptVoiceRecording, "message">, message: string, lasting = false): void {
    if (resources.voiceDisposed) return;
    const kept = { ...recording, message };
    if (recording.threadKey !== undefined) {
      deps.thread?.reportError(message, { retry: () => void retryKeptRecording(kept), lasting });
      return;
    }
    if (keptRecordings) {
      keptRecordings.entries.set(composerDraftKey(recording.target), kept);
      keptRecordings.changed();
    }
    deps.setConversationErrors((current) => ({ ...current, [composerDraftKey(recording.target)]: message }));
  }

  async function otherLanguageOffer(
    recording: Pick<KeptVoiceRecording, "threadKey" | "voice" | "audio">,
    alreadySilent?: boolean,
  ): Promise<OtherLanguageStep | undefined> {
    if (!keptRecordings || recording.threadKey !== undefined) return undefined;
    if (alreadySilent ?? wavIsDigitallySilent(recording.audio)) return undefined;
    try {
      const [settings, server] = await Promise.all([
        recording.voice.getSettings(),
        getVoiceServer(recording.voice, true),
      ]);
      return usesUnsavedDefaultModel(settings, server) ? { phase: "offered" } : undefined;
    } catch {
      return undefined;
    }
  }

  function changeKeptRecording(
    recording: KeptVoiceRecording,
    changes: Partial<Pick<KeptVoiceRecording, "message" | "otherLanguage">>,
  ): void {
    const key = composerDraftKey(recording.target);
    const kept = keptRecordings?.entries.get(key);
    if (!keptRecordings || resources.voiceDisposed || kept?.audio !== recording.audio) return;
    const changed = { ...kept, ...changes };
    keptRecordings.entries.set(key, changed);
    keptRecordings.changed();
    if (changed.message === kept.message) return;
    deps.setConversationErrors((current) =>
      current[key] === kept.message ? { ...current, [key]: changed.message } : current,
    );
  }

  async function chooseOtherLanguage(kept: KeptVoiceRecording, language: WhisperLanguage): Promise<void> {
    if (kept.otherLanguage?.phase !== "offered") return;
    const modelId = voiceModelForSpokenLanguage(language);
    changeKeptRecording(kept, { otherLanguage: { phase: "downloading", modelId, progress: null } });
    try {
      const { preferredLanguages, autoUpdateModel } = await kept.voice.getSettings();
      await kept.voice.setSettings({
        modelId,
        language,
        preferredLanguages,
        ...(autoUpdateModel === false ? { autoUpdateModel: false } : {}),
      });
    } catch (error) {
      const { t, errorMessage } = currentText();
      changeKeptRecording(kept, {
        message: errorMessage(error, t("settings.voice.saveFailed")),
        otherLanguage: { phase: "offered" },
      });
      return;
    }
    await downloadOtherLanguageModel(kept, modelId);
  }

  async function stillUsesModel(voice: ConversationRuntime["voice"], modelId: LocalVoiceModelId): Promise<boolean> {
    try {
      const [settings, server] = await Promise.all([voice.getSettings(), voice.getServer()]);
      return server?.routes.dictation !== true && settings.modelId === modelId;
    } catch {
      return true;
    }
  }

  async function downloadOtherLanguageModel(kept: KeptVoiceRecording, modelId: LocalVoiceModelId): Promise<void> {
    const { t, errorMessage } = currentText();
    changeKeptRecording(kept, {
      message: t("composer.voice.noSpeechDetected"),
      otherLanguage: { phase: "downloading", modelId, progress: null },
    });
    const stopProgress = kept.voice.onModelStatus((status) => {
      if (status.modelId === modelId && status.phase === "downloading")
        changeKeptRecording(kept, {
          otherLanguage: { phase: "downloading", modelId, progress: status.progress ?? 0 },
        });
    });
    const failure = await kept.voice
      .downloadModel({ modelId })
      .then(
        (status) =>
          status.phase === "ready" ? null : errorMessage(status.message, t("settings.voice.downloadFailed")),
        (error: unknown) => errorMessage(error, t("settings.voice.downloadFailed")),
      )
      .finally(stopProgress);
    changeKeptRecording(
      kept,
      failure === null
        ? { otherLanguage: undefined }
        : { message: failure, otherLanguage: { phase: "failed", modelId } },
    );
  }

  function keptRecordingFor(target: ConversationTarget): KeptVoiceRecording | null {
    keptRecordings?.version();
    return keptRecordings?.entries.get(composerDraftKey(target)) ?? null;
  }

  function keepsErrorFor(target: ConversationTarget, shownError: string | undefined): boolean {
    const kept = keptRecordings?.entries.get(composerDraftKey(target));
    return kept !== undefined && kept.message === shownError;
  }

  function forgetKeptRecording(target: ConversationTarget, recording?: KeptVoiceRecording): void {
    const key = composerDraftKey(target);
    const kept = keptRecordings?.entries.get(key);
    if (!keptRecordings || !kept || (recording && kept !== recording)) return;
    keptRecordings.entries.delete(key);
    keptRecordings.changed();
  }

  async function retryKeptRecording(kept: KeptVoiceRecording): Promise<void> {
    if (kept.otherLanguage?.phase === "downloading") return;
    if (kept.otherLanguage?.phase === "failed" && (await stillUsesModel(kept.voice, kept.otherLanguage.modelId))) {
      await downloadOtherLanguageModel(kept, kept.otherLanguage.modelId);
      return;
    }
    if (deps.voicePhase() !== "idle") {
      if (kept.threadKey !== undefined)
        deps.thread?.reportError(kept.message, { retry: () => void retryKeptRecording(kept) });
      return;
    }
    const { target, threadKey } = kept;
    forgetKeptRecording(target, kept);
    if (threadKey === undefined) deps.clearConversationError(target);
    deps.setVoiceThreadKey(threadKey);
    deps.setVoicePhase("transcribing");
    try {
      const context = transcriptionContextFor(deps.props);
      const rest = await kept.voice
        .transcribe({ audio: kept.audio, ...(context ? { context } : {}) })
        .catch((error: unknown) => {
          reportFailure({ ...withoutHeardText(kept, error), otherLanguage: undefined }, voiceTranscriptionError(error));
          return null;
        });
      if (!rest || resources.voiceDisposed) return;
      const text = joinTranscriptText(kept.earlierText, rest.text.trim());
      if (!text.trim()) {
        const otherLanguage = await otherLanguageOffer(kept);
        reportFailure({ ...kept, otherLanguage }, currentText().t("composer.voice.noSpeechDetected"));
        return;
      }
      insertTranscript(kept, text);
    } finally {
      if (!resources.voiceDisposed) deps.setVoicePhase("idle");
    }
  }

  function stopVoiceStream(): void {
    for (const track of resources.voiceStream?.getTracks() ?? []) track.stop();
    resources.voiceStream = undefined;
    resources.voiceMeterStop?.();
  }

  function startVoiceElapsedTimer(): void {
    stopVoiceElapsedTimer();
    const startedAt = Date.now();
    let warned = false;
    deps.setVoiceElapsedSeconds(0);
    resources.voiceElapsedTimer = setInterval(() => {
      const elapsed = Math.min(VOICE_AUDIO_LIMITS.maximumSeconds, Math.floor((Date.now() - startedAt) / 1_000));
      deps.setVoiceElapsedSeconds(elapsed);
      if (!warned && elapsed >= VOICE_AUDIO_LIMITS.maximumSeconds - VOICE_LIMIT_WARNING_SECONDS) {
        warned = true;
        playVoiceLimitWarning();
      }
    }, 250);
  }

  function stopVoiceElapsedTimer(): void {
    if (resources.voiceElapsedTimer) clearInterval(resources.voiceElapsedTimer);
    resources.voiceElapsedTimer = undefined;
  }

  return {
    keptRecordingFor,
    keepsErrorFor,
    retryKeptRecording,
    chooseOtherLanguage,
    forgetKeptRecording,
    startVoiceRecording,
    stopVoiceRecording,
    stopVoiceRecordingAndSend,
    stopRecordingOfLeftChat: () => stopUnrequested("left"),
    cancelVoiceRecording,
    dropVoiceStart,
    cancelCloudStream,
  };
}
