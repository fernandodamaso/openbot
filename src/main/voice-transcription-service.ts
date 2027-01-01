import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setsConversationLanguage } from "@openbot/contracts/conversation-language";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  AUTOMATIC_VOICE_LANGUAGE,
  type CloudVoiceModelId,
  type CloudVoiceModelInfo,
  DEFAULT_MEET_MODEL_ID,
  type DictationKeyProvider,
  ELEVENLABS_VOICE_MODEL_ID,
  type GroqVoiceModelId,
  isGroqVoiceModelId,
  isLocalVoiceModelId,
  LOCAL_VOICE_MODEL_IDS,
  type LocalVoiceModelId,
  modelLanguage,
  VOICE_AUDIO_LIMITS,
  VOICE_KEY_PROVIDER_NAMES,
  VOICE_MODEL_IDS,
  VOICE_MODELS,
  type VoiceModelId,
  type VoiceModelStatus,
  type VoiceSettings,
  type VoiceSettingsState,
  type VoiceStream,
  type VoiceStreamAudio,
  type VoiceStreamTranscript,
  type VoiceTranscriptionContext,
  type VoiceTranscriptionResult,
  voiceAutoUpdateEnabled,
} from "@openbot/contracts/ipc";
import {
  TINYASR_LID_FILE,
  TINYASR_PARA_FILE,
  tinyAsrCodeForLanguage,
  tinyAsrLibraryName,
  tinyAsrPackForLanguage,
} from "@openbot/contracts/tinyasr-models";
import { encodeVoiceServerWav } from "@openbot/contracts/voice-server";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Exit, Fiber, Option, Scope, Semaphore } from "effect";
import { TinyAsrModelService } from "./tinyasr-model-service";
import { savedKeyError, type VoiceApiKeyStore } from "./voice-api-key-store";
import {
  type OpenVoiceStreamSocket,
  ScribeRealtimeSession,
  scribeRealtimeUrl,
  transcribeScribeRecording,
  VoiceStreamFailure,
} from "./voice-cloud-stream";
import {
  TRANSCRIPTION_SESSION_CONFIGS,
  transcriptionHostThreads,
  VOICE_RUNTIME_ADDON,
  VOICE_SPEECH_DETECTOR,
  VoiceModelService,
  VoiceOperationError,
} from "./voice-model-service";
import type { VoicePreferenceStore } from "./voice-preference-store";
import { transcribeRecording } from "./voice-server-service";
import type {
  HeardTranscript,
  TinyAsrCandidate,
  VoiceSpeechCheckRequest,
  VoiceTranscriptionEngine,
  VoiceTranscriptionFailure,
  VoiceTranscriptionHostProcess,
  VoiceTranscriptionRequest,
  VoiceTranscriptionResponse,
} from "./voice-transcription-protocol";

const logger = createOpenBotLogger("voice-transcription-service");

const TRANSCRIPTION_TIMEOUT_MS = 180_000;
const TRANSCRIPTION_TIMEOUT_PER_AUDIO_SECOND_MS = 1_500;
const SPEECH_CHECK_TIMEOUT_MS = 30_000;
const SPEECH_CHECK_TIMEOUT_PER_AUDIO_SECOND_MS = 100;
const GROQ_API_ADDRESS = "https://api.groq.com/openai/v1";
const GROQ_MODELS: Record<GroqVoiceModelId, string> = {
  "groq-whisper-large-v3-turbo": "whisper-large-v3-turbo",
  "groq-whisper-large-v3": "whisper-large-v3",
};
const CLOUD_MODELS = VOICE_MODELS.filter((model): model is CloudVoiceModelInfo => model.kind === "cloud");
export const MODEL_ENGINES: Record<LocalVoiceModelId, VoiceTranscriptionEngine> = {
  tinyasr: "tinyasr",
  "parakeet-tdt-0.6b-v3": "nemo-transducer",
  "parakeet-unified-en-0.6b": "nemo-transducer",
  "bark-3.0-plus": "nemo-transducer",
  "whisper-turbo": "whisper",
  "cohere-transcribe-03-2026": "cohere-transcribe",
  "parakeet-ultra": "nemo-transducer",
  "qwen3-asr-0.6b": "qwen3-asr",
  "sense-voice-small": "sense-voice",
  "zipformer-thai": "zipformer-transducer",
  "lomasub-open": "whisper",
  "cohere-transcribe-2-nano": "cohere-transcribe",
};
const MULTILINGUAL_MODELS: readonly LocalVoiceModelId[] = ["tinyasr", "parakeet-tdt-0.6b-v3", "whisper-turbo"];
const LANGUAGE_ENGINES: readonly VoiceTranscriptionEngine[] = ["tinyasr", "whisper", "cohere-transcribe"];
const LEADING_SILENCE_SAMPLES: Record<LocalVoiceModelId, number> = {
  tinyasr: 16_000,
  "parakeet-tdt-0.6b-v3": 0,
  "parakeet-unified-en-0.6b": 0,
  "bark-3.0-plus": 4_000,
  "whisper-turbo": 0,
  "cohere-transcribe-03-2026": 0,
  "parakeet-ultra": 0,
  "qwen3-asr-0.6b": 0,
  "sense-voice-small": 0,
  "zipformer-thai": 0,
  "lomasub-open": 0,
  "cohere-transcribe-2-nano": 0,
};
const TRAILING_SILENCE_SAMPLES: Partial<Record<LocalVoiceModelId, number>> = {
  tinyasr: 8_000,
  "parakeet-unified-en-0.6b": 8_000,
};

const MODEL_LANGUAGES: Partial<Record<LocalVoiceModelId, string>> = { "lomasub-open": "th" };

function hostLanguage(modelId: LocalVoiceModelId, language: VoiceSettings["language"]): string {
  const fixed = MODEL_LANGUAGES[modelId];
  if (fixed) return fixed;
  if (!LANGUAGE_ENGINES.includes(MODEL_ENGINES[modelId])) return "";
  const model = VOICE_MODELS.find((candidate) => candidate.id === modelId);
  const used = model ? modelLanguage(model, language) : language;
  return used === AUTOMATIC_VOICE_LANGUAGE ? "" : used;
}

const RECOGNIZER_IDLE_MS = 300_000;
const TINYASR_IDLE_MS = 1_800_000;
const SPEECH_CHECK_IDLE_MS = 60_000;
const SPOKEN_LANGUAGES_WAIT_MS = 30_000;
const HOST_THREADS = transcriptionHostThreads();
const WAV_HEADER_BYTES = 44;
const MISSED_SPEECH_MINIMUM_SECONDS = 1.2;
const BYTES_PER_SECOND = 32_000;
const MAXIMUM_STREAM_BYTES = VOICE_AUDIO_LIMITS.maximumSeconds * BYTES_PER_SECOND;

interface VoiceTranscriptionEvents {
  modelStatus: [status: VoiceModelStatus];
  streamTranscript: [transcript: VoiceStreamTranscript];
  settings: [settings: VoiceSettings];
}

interface ActiveStream {
  id: string;
  session: ScribeRealtimeSession;
  bytes: number;
}

const RUNTIME_UNAVAILABLE_MESSAGE = sourceText("error.voice.runtimeUnavailable");

interface ManagedVoiceModel {
  readonly directory: string;
  getStatus(explicitLanguage?: string | null): Effect.Effect<VoiceModelStatus, VoiceOperationError>;
  prepare(): Effect.Effect<VoiceModelStatus, VoiceOperationError>;
  cancel(): Effect.Effect<VoiceModelStatus, VoiceOperationError>;
  remove(endHost: Effect.Effect<void>): Effect.Effect<VoiceModelStatus, VoiceOperationError>;
  removeRetiredFiles(): Effect.Effect<void, VoiceOperationError>;
  shutdown(): Effect.Effect<void>;
}

interface VoiceTranscriptionServiceOptions {
  resourcesRoot: string;
  modelDirectories: Record<LocalVoiceModelId, string>;
  preferences: VoicePreferenceStore;
  apiKeys: Record<DictationKeyProvider, VoiceApiKeyStore>;
  spawnHost: () => VoiceTranscriptionHostProcess;
  openStreamSocket: OpenVoiceStreamSocket;
  defaultLanguages?: () => readonly string[];
  autoInstall?: {
    enabled: () => boolean;
    suppressedPath: string;
    beforeStart?: () => Effect.Effect<void>;
  };
  fetch?: typeof fetch;
  modelFetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

class HostFailure extends Error {
  constructor(readonly category: VoiceTranscriptionFailure | "host-exited") {
    super(category);
  }
}

type HostAnswer = Exclude<VoiceTranscriptionResponse, { error: VoiceTranscriptionFailure }>;

type HostQuestion = Omit<VoiceTranscriptionRequest, "id"> | Omit<VoiceSpeechCheckRequest, "id">;

interface PendingRequest {
  id: number;
  settle: (result: Effect.Effect<HostAnswer, VoiceOperationError>) => void;
}

interface WaitingLiveCheck {
  wake: () => void;
  supersede: () => void;
  fail: (error: Effect.Effect<never, VoiceOperationError>) => void;
}

export class VoiceTranscriptionService extends EventEmitter<VoiceTranscriptionEvents> {
  readonly #scope = Scope.makeUnsafe();
  readonly #addonPath: string;
  readonly #tinyAsrLibraryPath: string;
  readonly #speechDetector: string;
  readonly #defaultLanguages: () => readonly string[];
  readonly #tinyAsr: TinyAsrModelService;
  readonly #autoInstallEnabled: (() => boolean) | null;
  readonly #autoInstallSuppressedPath: string | null;
  readonly #autoInstallBeforeStart: (() => Effect.Effect<void>) | null;
  readonly #models: Record<LocalVoiceModelId, ManagedVoiceModel>;
  readonly #preferences: VoicePreferenceStore;
  readonly #apiKeys: Record<DictationKeyProvider, VoiceApiKeyStore>;
  readonly #fetch: typeof fetch;
  readonly #transcription: VoiceHostSlot;
  readonly #liveCheck: VoiceHostSlot;
  #callId: string | null = null;
  readonly #openStreamSocket: OpenVoiceStreamSocket;
  #stream: ActiveStream | null = null;
  #busy = false;
  #conversationLanguage: string | undefined;
  #autoInstallArmed = false;
  #autoInstallSuppressed: boolean;
  #liveCheckActive = false;
  #waitingLiveCheck: WaitingLiveCheck | null = null;
  readonly #queue = Semaphore.makeUnsafe(1);
  readonly #checkQueue = Semaphore.makeUnsafe(1);

  constructor(options: VoiceTranscriptionServiceOptions) {
    super();
    this.#addonPath = join(options.resourcesRoot, "runtime", VOICE_RUNTIME_ADDON);
    this.#tinyAsrLibraryPath = join(options.resourcesRoot, "runtime", tinyAsrLibraryName(process.platform));
    this.#speechDetector = join(options.resourcesRoot, "runtime", VOICE_SPEECH_DETECTOR);
    this.#defaultLanguages = options.defaultLanguages ?? (() => ["en"]);
    this.#autoInstallEnabled = options.autoInstall?.enabled ?? null;
    this.#autoInstallSuppressedPath = options.autoInstall?.suppressedPath ?? null;
    this.#autoInstallSuppressed =
      this.#autoInstallSuppressedPath !== null && existsSync(this.#autoInstallSuppressedPath);
    this.#autoInstallBeforeStart = options.autoInstall?.beforeStart ?? null;
    let requestId = 1;
    const nextId = () => requestId++;
    this.#transcription = new VoiceHostSlot(options.spawnHost, nextId);
    this.#liveCheck = new VoiceHostSlot(options.spawnHost, nextId, () => this.#shuttingDown);
    this.#openStreamSocket = options.openStreamSocket;
    this.#preferences = options.preferences;
    this.#apiKeys = options.apiKeys;
    this.#fetch = options.fetch ?? fetch;
    const modelFetch = options.modelFetch ?? options.fetch;
    const model = <Id extends Exclude<LocalVoiceModelId, "tinyasr">>(modelId: Id) => {
      const service = new VoiceModelService<Id>({
        modelId,
        directory: options.modelDirectories[modelId],
        autoUpdateEnabled: () => voiceAutoUpdateEnabled(this.#preferences.get()),
        ...(modelFetch === undefined ? {} : { fetch: modelFetch }),
      });
      service.on("status", (status) => this.emit("modelStatus", status));
      return service;
    };
    const tinyAsr = new TinyAsrModelService({
      directory: options.modelDirectories.tinyasr,
      targetLanguages: () => this.#tinyAsrTargetLanguages(),
      explicitLanguage: () => this.#preferences.get().language,
      ...(modelFetch === undefined ? {} : { fetch: modelFetch }),
    });
    tinyAsr.on("status", (status) => this.emit("modelStatus", status));
    this.#tinyAsr = tinyAsr;
    this.#models = {
      tinyasr: tinyAsr,
      "parakeet-tdt-0.6b-v3": model("parakeet-tdt-0.6b-v3"),
      "parakeet-unified-en-0.6b": model("parakeet-unified-en-0.6b"),
      "bark-3.0-plus": model("bark-3.0-plus"),
      "whisper-turbo": model("whisper-turbo"),
      "cohere-transcribe-03-2026": model("cohere-transcribe-03-2026"),
      "parakeet-ultra": model("parakeet-ultra"),
      "qwen3-asr-0.6b": model("qwen3-asr-0.6b"),
      "sense-voice-small": model("sense-voice-small"),
      "zipformer-thai": model("zipformer-thai"),
      "lomasub-open": model("lomasub-open"),
      "cohere-transcribe-2-nano": model("cohere-transcribe-2-nano"),
    };
  }

  readonly getModelStatus = Effect.fn("VoiceTranscription.getModelStatus")(function* (this: VoiceTranscriptionService) {
    return yield* this.#status(this.#preferences.get().modelId);
  }).bind(this);

  readonly getRecordingModelStatus = Effect.fn("VoiceTranscription.getRecordingModelStatus")(function* (
    this: VoiceTranscriptionService,
  ) {
    const { modelId } = this.#preferences.get();
    const selected = yield* this.#status(modelId);
    if (modelId !== "tinyasr" || selected.phase === "ready") return selected;
    const whisper = yield* this.#status("whisper-turbo");
    if (whisper.phase === "ready") return whisper;
    const parakeet = yield* this.#status("parakeet-tdt-0.6b-v3");
    return parakeet.phase === "ready" ? parakeet : selected;
  }).bind(this);

  readonly getModelStatuses = Effect.fn("VoiceTranscription.getModelStatuses")(function* (
    this: VoiceTranscriptionService,
  ) {
    const statuses: VoiceModelStatus[] = [];
    for (const modelId of VOICE_MODEL_IDS) statuses.push(yield* this.#status(modelId));
    return statuses;
  }).bind(this);

  readonly prepareModel = Effect.fn("VoiceTranscription.prepareModel")(function* (this: VoiceTranscriptionService) {
    const { modelId } = this.#preferences.get();
    const status = yield* this.downloadModel(modelId);
    if (status.phase === "ready" && isLocalVoiceModelId(modelId)) yield* this.#loadInAdvance(modelId);
    return status;
  }).bind(this);

  readonly ensureDefaultModel = Effect.fn("VoiceTranscription.ensureDefaultModel")(function* (
    this: VoiceTranscriptionService,
  ) {
    if (this.#autoInstallBeforeStart) yield* this.#autoInstallBeforeStart();
    this.#autoInstallArmed = true;
    if (
      this.#shuttingDown ||
      !this.#autoInstallEnabled?.() ||
      this.#autoInstallSuppressed ||
      !voiceAutoUpdateEnabled(this.#preferences.get()) ||
      this.#preferences.get().modelId !== "tinyasr" ||
      !this.#hasRuntimeFor("tinyasr")
    )
      return;
    yield* this.#tinyAsr.prepare(undefined, { background: true }).pipe(
      Effect.catch(() => Effect.void),
      Effect.forkIn(this.#scope, { startImmediately: true }),
      Effect.asVoid,
    );
  }).bind(this);

  readonly addSpokenLanguages = Effect.fn("VoiceTranscription.addSpokenLanguages")(function* (
    this: VoiceTranscriptionService,
    languages: readonly string[],
  ) {
    const { modelId, language } = this.#preferences.get();
    if (this.#shuttingDown || modelId !== "tinyasr" || language !== AUTOMATIC_VOICE_LANGUAGE || !languages.length)
      return true;
    const fiber = yield* this.#tinyAsr
      .addLanguages(languages)
      .pipe(Effect.ignore, Effect.forkIn(this.#scope, { startImmediately: true }));
    return yield* Fiber.join(fiber).pipe(
      Effect.as(true),
      Effect.timeoutOrElse({ duration: SPOKEN_LANGUAGES_WAIT_MS, orElse: () => Effect.succeed(false) }),
    );
  }).bind(this);

  readonly downloadModel = Effect.fn("VoiceTranscription.downloadModel")(function* (
    this: VoiceTranscriptionService,
    modelId: VoiceModelId,
    explicitLanguage?: string | null,
  ) {
    if (!isLocalVoiceModelId(modelId)) return this.#cloudStatus(modelId);
    const missing = this.#runtimeMissing(modelId);
    if (missing) return missing;
    if (modelId === "tinyasr") {
      yield* this.#clearAutoInstallSuppression();
      return yield* this.#tinyAsr.prepare(explicitLanguage);
    }
    return yield* this.#models[modelId].prepare();
  }).bind(this);

  readonly cancelModelDownload = Effect.fn("VoiceTranscription.cancelModelDownload")(function* (
    this: VoiceTranscriptionService,
    modelId: VoiceModelId,
  ) {
    if (!isLocalVoiceModelId(modelId)) return this.#cloudStatus(modelId);
    const missing = this.#runtimeMissing(modelId);
    if (missing) return missing;
    if (modelId === "tinyasr") yield* this.#suppressAutoInstall();
    return yield* this.#models[modelId].cancel();
  }).bind(this);

  readonly getTinyAsrPacks = Effect.fn("VoiceTranscription.getTinyAsrPacks")(function* (
    this: VoiceTranscriptionService,
  ) {
    return yield* this.#tinyAsr.downloadedPackIds();
  }).bind(this);

  readonly removeTinyAsrPack = Effect.fn("VoiceTranscription.removeTinyAsrPack")(function* (
    this: VoiceTranscriptionService,
    packId: string,
  ) {
    if (this.#busy) return yield* new VoiceOperationError({ cause: new Error(sourceText("error.voice.removeBusy")) });
    return yield* this.#tinyAsr.removePack(
      packId,
      Effect.suspend(() => this.#transcription.endModel("tinyasr")),
    );
  }).bind(this);

  readonly removeModel = Effect.fn("VoiceTranscription.removeModel")(function* (
    this: VoiceTranscriptionService,
    modelId: VoiceModelId,
  ) {
    if (!isLocalVoiceModelId(modelId))
      return yield* new VoiceOperationError({ cause: new Error("A cloud model has no files to remove.") });
    if (this.#busy) return yield* new VoiceOperationError({ cause: new Error(sourceText("error.voice.removeBusy")) });
    if (modelId === "tinyasr") yield* this.#suppressAutoInstall();
    return yield* this.#models[modelId].remove(Effect.suspend(() => this.#transcription.endModel(modelId)));
  }).bind(this);

  #shuttingDown = false;

  getSettings(): VoiceSettingsState {
    return this.#preferences.get();
  }

  readonly setSettings = Effect.fn("VoiceTranscription.setSettings")(function* (
    this: VoiceTranscriptionService,
    settings: VoiceSettings,
  ) {
    const previous = this.#preferences.get();
    const saved = yield* this.#preferences.set(settings);
    this.emit("settings", saved);
    if (saved.modelId === "tinyasr") {
      if (!voiceAutoUpdateEnabled(previous) && voiceAutoUpdateEnabled(saved)) {
        yield* this.#clearAutoInstallSuppression();
        if (this.#autoInstallArmed) yield* this.ensureDefaultModel();
      }
      yield* this.refreshDefaultModelStatus();
    }
    return saved;
  }).bind(this);

  readonly refreshDefaultModelStatus = Effect.fn("VoiceTranscription.refreshDefaultModelStatus")(function* (
    this: VoiceTranscriptionService,
    options?: { autoInstall?: boolean | undefined },
  ) {
    if (this.#preferences.get().modelId !== "tinyasr") return;
    const status = yield* this.#status("tinyasr").pipe(Effect.orElseSucceed(() => null));
    if (status) this.emit("modelStatus", status);
    if (options?.autoInstall && this.#autoInstallArmed && status?.phase === "missing") yield* this.ensureDefaultModel();
  }).bind(this);

  readonly predictTurnEnd = Effect.fn("VoiceTranscription.predictTurnEnd")(function* (
    this: VoiceTranscriptionService,
    pcm: Uint8Array,
  ) {
    if (this.#shuttingDown || !existsSync(this.#addonPath)) return null;
    const answer = yield* this.#checkWhenFree({ smartTurn: true, pcm });
    return answer && "probability" in answer ? answer.probability : null;
  }).bind(this);

  readonly detectSpeech = Effect.fn("VoiceTranscription.detectSpeech")(function* (
    this: VoiceTranscriptionService,
    pcm: Uint8Array,
  ) {
    if (this.#shuttingDown || !existsSync(this.#addonPath) || !existsSync(this.#speechDetector)) return null;
    const answer = yield* this.#checkWhenFree({ strict: true, pcm });
    return answer && "speech" in answer ? answer.speech : null;
  }).bind(this);

  readonly transcribe = Effect.fn("VoiceTranscription.transcribe")(
    (
      audio: Uint8Array,
      meetModel?: VoiceModelId,
      context?: VoiceTranscriptionContext,
      recordingModel?: VoiceModelId,
      spokenLanguages?: readonly string[],
    ): Effect.Effect<HeardTranscript, VoiceOperationError> =>
      this.#whileBusy(() =>
        Effect.gen({ self: this }, function* () {
          const settings = this.#preferences.get();
          const modelId = meetModel ?? recordingModel ?? settings.modelId;
          const language = meetModel ? AUTOMATIC_VOICE_LANGUAGE : settings.language;
          if (isGroqVoiceModelId(modelId)) {
            const recording = meetModel ? encodeVoiceServerWav(audio, VOICE_AUDIO_LIMITS.sampleRate) : audio;
            return yield* this.#transcribeAtGroq(recording, modelId, language);
          }
          if (meetModel === ELEVENLABS_VOICE_MODEL_ID) return yield* this.#transcribeMeetAtScribe(audio);
          if (modelId === ELEVENLABS_VOICE_MODEL_ID) return yield* this.#transcribeAtElevenLabs(audio, language);
          if (!isLocalVoiceModelId(modelId))
            return yield* new VoiceOperationError({
              cause: new Error(sourceText("error.voice.transcriptionFailed")),
            });
          const modelStatus = yield* meetModel && modelId !== DEFAULT_MEET_MODEL_ID
            ? this.#status(modelId)
            : this.downloadModel(modelId, language);
          if (modelStatus.phase !== "ready")
            return yield* new VoiceOperationError({
              cause: new Error(modelStatus.message ?? sourceText("error.voice.modelUnavailable")),
            });
          const startedAt = Date.now();
          const pcm = meetModel ? audio : audio.slice(WAV_HEADER_BYTES);
          const audioSeconds = (pcm.byteLength / BYTES_PER_SECOND).toFixed(1);
          return yield* Effect.gen({ self: this }, function* () {
            const ownMicrophone = !meetModel && !recordingModel && !spokenLanguages;
            const { language: heardLanguage, ...heard } = yield* this.#request(pcm, modelId, language, {
              context,
              spokenLanguages,
              ...(ownMicrophone ? { expectedLanguage: this.#conversationLanguage } : {}),
            });
            if (ownMicrophone && heardLanguage && setsConversationLanguage(heard.text))
              this.#conversationLanguage = heardLanguage;
            if (heard.text.length > INPUT_LIMITS.messageText)
              return yield* new VoiceOperationError({ cause: new Error("The voice transcript is too long.") });
            logger.info(`Voice transcription of ${audioSeconds}s completed in ${Date.now() - startedAt}ms.`);
            return heard;
          }).pipe(
            Effect.catch((error) => {
              const category = errorCategory(error.cause);
              if (category === "not-understood") {
                logger.info(`Voice transcription of ${audioSeconds}s gave only a repeat loop.`);
                if (meetModel) return Effect.succeed({ text: "" });
              } else
                logger.error(
                  `Voice transcription of ${audioSeconds}s failed after ${Date.now() - startedAt}ms.`,
                  category,
                );
              return Effect.fail(new VoiceOperationError({ cause: userFacingError(error.cause) }));
            }),
          );
        }),
      ).pipe(
        Effect.forkIn(this.#scope, { startImmediately: true }),
        Effect.flatMap((fiber) =>
          meetModel ? Fiber.join(fiber).pipe(Effect.onInterrupt(() => Fiber.interrupt(fiber))) : Fiber.join(fiber),
        ),
      ),
  );

  readonly installedModel = Effect.fn("VoiceTranscription.installedModel")(function* (this: VoiceTranscriptionService) {
    const { modelId: preferred } = yield* this.getRecordingModelStatus();
    for (const modelId of new Set([preferred, ...MULTILINGUAL_MODELS])) {
      if (isLocalVoiceModelId(modelId) && (yield* this.#status(modelId)).phase === "ready") return modelId;
    }
    return null;
  }).bind(this);

  readonly transcribeWithInstalledModel = Effect.fn("VoiceTranscription.transcribeWithInstalledModel")(
    (pcm: Uint8Array, modelId: LocalVoiceModelId): Effect.Effect<HeardTranscript, VoiceOperationError> =>
      this.#whileBusy(() =>
        Effect.suspend(() => this.#request(pcm, modelId, this.#preferences.get().language)).pipe(
          Effect.mapError((error) => {
            const category = errorCategory(error.cause);
            if (category !== "not-understood") logger.error("A recording was not transcribed.", category);
            return new VoiceOperationError({ cause: userFacingError(error.cause) });
          }),
        ),
      ),
  );

  hasSpeech(pcm: Uint8Array): Effect.Effect<boolean> {
    return this.#hasSpeech(pcm);
  }

  hasClearSpeech(audio: Uint8Array): Effect.Effect<boolean> {
    return this.#hasSpeech(audio.slice(WAV_HEADER_BYTES), true);
  }

  hasAnySpeech(audio: Uint8Array): Effect.Effect<boolean> {
    return this.#hasSpeech(audio.slice(WAV_HEADER_BYTES));
  }

  missedClearSpeech(audio: Uint8Array): Effect.Effect<boolean> {
    const seconds = (audio.byteLength - WAV_HEADER_BYTES) / BYTES_PER_SECOND;
    if (seconds < MISSED_SPEECH_MINIMUM_SECONDS) return Effect.succeed(false);
    return this.hasClearSpeech(audio).pipe(
      Effect.tap((clear) =>
        Effect.sync(() => {
          if (clear) logger.warn(`Voice transcription of ${seconds.toFixed(1)}s of clear speech gave no words.`);
        }),
      ),
    );
  }

  readonly checkSpeech = Effect.fn("VoiceTranscription.checkSpeech")(function* (
    this: VoiceTranscriptionService,
    pcm: Uint8Array,
  ) {
    if (!existsSync(this.#addonPath) || !existsSync(this.#speechDetector)) return true;
    if (this.#shuttingDown) return yield* hostExited();
    const fiber = yield* this.#runLiveSpeechCheck(pcm).pipe(Effect.forkIn(this.#scope, { startImmediately: true }));
    return yield* Fiber.join(fiber).pipe(Effect.onInterrupt(() => Fiber.interrupt(fiber)));
  }).bind(this);

  readonly setApiKey = Effect.fn("VoiceTranscription.setApiKey")(function* (
    this: VoiceTranscriptionService,
    provider: DictationKeyProvider,
    key: string | null,
  ) {
    yield* this.#apiKeys[provider]
      .set(key)
      .pipe(Effect.mapError(({ cause }) => new VoiceOperationError({ cause: savedKeyError(cause, provider) })));
    if (key === null && provider === "elevenlabs") this.#endStream();
    const statuses = CLOUD_MODELS.filter((model) => model.provider === provider).map((model) =>
      this.#cloudStatus(model.id),
    );
    for (const status of statuses) this.emit("modelStatus", status);
    const inUse = this.#preferences.get().modelId;
    return (
      statuses.find((status) => status.modelId === inUse) ?? statuses[0] ?? this.#cloudStatus(ELEVENLABS_VOICE_MODEL_ID)
    );
  }).bind(this);

  readonly startStream = Effect.fn("VoiceTranscription.startStream")(function* (this: VoiceTranscriptionService) {
    this.#endStream();
    const { modelId, language } = this.#preferences.get();
    const apiKey = this.#apiKeys.elevenlabs.get();
    if (modelId !== ELEVENLABS_VOICE_MODEL_ID || !apiKey)
      return yield* new VoiceOperationError({
        cause: new Error(
          sourceText("error.voice.cloud.keyRequired", { provider: VOICE_KEY_PROVIDER_NAMES.elevenlabs }),
        ),
      });
    const id = randomUUID();
    const session = new ScribeRealtimeSession({
      url: scribeRealtimeUrl(language),
      apiKey,
      open: this.#openStreamSocket,
      onText: (text) => {
        if (this.#stream?.id === id) this.emit("streamTranscript", { streamId: id, text });
      },
    });
    this.#stream = { id, session, bytes: 0 };
    yield* Effect.tryPromise({ try: () => session.ready, catch: streamError }).pipe(
      Effect.tapError(() => Effect.sync(() => this.#endStream(id))),
      Effect.onInterrupt(() => Effect.sync(() => this.#endStream(id))),
    );
    return { streamId: id } satisfies VoiceStream;
  }).bind(this);

  readonly appendStream = Effect.fn("VoiceTranscription.appendStream")(function* (
    this: VoiceTranscriptionService,
    { streamId, pcm }: VoiceStreamAudio,
  ) {
    const stream = yield* this.#activeStream(streamId);
    stream.bytes += pcm.byteLength;
    if (stream.bytes > MAXIMUM_STREAM_BYTES) {
      this.#endStream(streamId);
      return yield* new VoiceOperationError({ cause: new Error(sourceText("error.voice.cloud.tooLong")) });
    }
    yield* Effect.try({ try: () => stream.session.append(pcm), catch: streamError });
  }).bind(this);

  readonly finishStream = Effect.fn("VoiceTranscription.finishStream")(function* (
    this: VoiceTranscriptionService,
    { streamId }: VoiceStream,
  ) {
    const stream = yield* this.#activeStream(streamId);
    const text = yield* Effect.tryPromise({ try: () => stream.session.finish(), catch: streamError }).pipe(
      Effect.ensuring(Effect.sync(() => this.#endStream(streamId))),
    );
    if (text.length > INPUT_LIMITS.messageText)
      return yield* new VoiceOperationError({ cause: new Error("The voice transcript is too long.") });
    return { text } satisfies VoiceTranscriptionResult;
  }).bind(this);

  cancelStream({ streamId }: VoiceStream): void {
    this.#endStream(streamId);
  }

  readonly removeRetiredModelFiles = Effect.fn("VoiceTranscription.removeRetiredModelFiles")(function* (
    this: VoiceTranscriptionService,
  ) {
    for (const modelId of LOCAL_VOICE_MODEL_IDS) yield* this.#models[modelId].removeRetiredFiles();
  }).bind(this);

  readonly shutdown = Effect.fn("VoiceTranscription.shutdown")(function* (this: VoiceTranscriptionService) {
    this.#shuttingDown = true;
    this.#endStream();
    const waiting = this.#waitingLiveCheck;
    this.#waitingLiveCheck = null;
    waiting?.fail(hostExited());
    this.#transcription.stop();
    this.#liveCheck.stop();
    for (const modelId of LOCAL_VOICE_MODEL_IDS) yield* this.#models[modelId].shutdown();
    yield* Scope.close(this.#scope, Exit.void);
  }, Effect.uninterruptible).bind(this);

  #status(modelId: VoiceModelId): Effect.Effect<VoiceModelStatus, VoiceOperationError> {
    if (!isLocalVoiceModelId(modelId)) return Effect.succeed(this.#cloudStatus(modelId));
    const missing = this.#runtimeMissing(modelId);
    return missing ? Effect.succeed(missing) : this.#models[modelId].getStatus();
  }

  #cloudStatus(modelId: CloudVoiceModelId): VoiceModelStatus {
    const provider = cloudProvider(modelId);
    return this.#apiKeys[provider].get()
      ? { modelId, phase: "ready", progress: null, message: null }
      : {
          modelId,
          phase: "missing",
          progress: null,
          message: sourceText("error.voice.cloud.keyRequired", { provider: VOICE_KEY_PROVIDER_NAMES[provider] }),
        };
  }

  readonly #transcribeMeetAtScribe = Effect.fn("VoiceTranscription.transcribeMeetAtScribe")(function* (
    this: VoiceTranscriptionService,
    pcm: Uint8Array,
  ) {
    const apiKey = this.#apiKeys.elevenlabs.get();
    if (!apiKey)
      return yield* new VoiceOperationError({
        cause: new Error(
          sourceText("error.voice.cloud.keyRequired", { provider: VOICE_KEY_PROVIDER_NAMES.elevenlabs }),
        ),
      });
    if (!(yield* this.#hasSpeech(pcm))) return { text: "" };
    if (this.#apiKeys.elevenlabs.get() !== apiKey) return yield* streamError(new Error("Speech provider changed."));
    const text = yield* Effect.acquireUseRelease(
      Effect.try({
        try: () =>
          new ScribeRealtimeSession({
            url: scribeRealtimeUrl(AUTOMATIC_VOICE_LANGUAGE),
            apiKey,
            open: this.#openStreamSocket,
            onText: () => undefined,
          }),
        catch: streamError,
      }),
      (session) =>
        Effect.tryPromise({
          try: async () => {
            await session.ready;
            for (let offset = 0; offset < pcm.byteLength; offset += BYTES_PER_SECOND)
              session.append(pcm.subarray(offset, offset + BYTES_PER_SECOND));
            return session.finish();
          },
          catch: streamError,
        }),
      (session) => Effect.sync(() => session.cancel()),
    );
    if (text.length > INPUT_LIMITS.messageText)
      return yield* new VoiceOperationError({ cause: new Error("The voice transcript is too long.") });
    return { text };
  });

  #transcribeAtGroq(
    audio: Uint8Array,
    modelId: GroqVoiceModelId,
    language: VoiceSettings["language"],
  ): Effect.Effect<VoiceTranscriptionResult, VoiceOperationError> {
    const apiKey = this.#apiKeys.groq.get();
    if (!apiKey)
      return Effect.fail(
        new VoiceOperationError({
          cause: new Error(sourceText("error.voice.cloud.keyRequired", { provider: VOICE_KEY_PROVIDER_NAMES.groq })),
        }),
      );
    const startedAt = Date.now();
    const audioSeconds = (Math.max(0, audio.byteLength - WAV_HEADER_BYTES) / BYTES_PER_SECOND).toFixed(1);
    const upload = transcribeRecording(
      this.#fetch,
      { address: GROQ_API_ADDRESS, apiKey },
      GROQ_MODELS[modelId],
      audio,
      language,
      { label: "Groq", refused: groqRefusal },
    ).pipe(
      Effect.flatMap((result) =>
        result.text.length > INPUT_LIMITS.messageText
          ? Effect.fail(new VoiceOperationError({ cause: new Error("The voice transcript is too long.") }))
          : Effect.succeed(result),
      ),
      Effect.tap(() =>
        Effect.sync(() =>
          logger.info(`Groq transcription of ${audioSeconds}s completed in ${Date.now() - startedAt}ms.`),
        ),
      ),
    );
    return this.#hasSpeech(audio.slice(WAV_HEADER_BYTES)).pipe(
      Effect.flatMap((speech) => {
        if (!speech) return Effect.succeed({ text: "" });
        if (this.#apiKeys.groq.get() !== apiKey)
          return Effect.fail(
            new VoiceOperationError({ cause: new Error(sourceText("error.voice.transcriptionFailed")) }),
          );
        return upload;
      }),
    );
  }

  #transcribeAtElevenLabs(
    audio: Uint8Array,
    language: VoiceSettings["language"],
  ): Effect.Effect<VoiceTranscriptionResult, VoiceOperationError> {
    const apiKey = this.#apiKeys.elevenlabs.get();
    if (!apiKey)
      return Effect.fail(
        new VoiceOperationError({
          cause: new Error(
            sourceText("error.voice.cloud.keyRequired", { provider: VOICE_KEY_PROVIDER_NAMES.elevenlabs }),
          ),
        }),
      );
    const startedAt = Date.now();
    const seconds = Math.max(0, audio.byteLength - WAV_HEADER_BYTES) / BYTES_PER_SECOND;
    const upload = Effect.tryPromise({
      try: (signal) => transcribeScribeRecording(this.#fetch, apiKey, audio, language, signal),
      catch: streamError,
    }).pipe(
      Effect.timeoutOrElse({
        duration: Math.max(TRANSCRIPTION_TIMEOUT_MS, seconds * TRANSCRIPTION_TIMEOUT_PER_AUDIO_SECOND_MS),
        orElse: () =>
          Effect.fail(new VoiceOperationError({ cause: new Error(sourceText("error.voice.transcriptionTimedOut")) })),
      }),
      Effect.flatMap((text) =>
        text.length > INPUT_LIMITS.messageText
          ? Effect.fail(new VoiceOperationError({ cause: new Error("The voice transcript is too long.") }))
          : Effect.succeed({ text } satisfies VoiceTranscriptionResult),
      ),
      Effect.tap(() =>
        Effect.sync(() =>
          logger.info(`ElevenLabs transcription of ${seconds.toFixed(1)}s completed in ${Date.now() - startedAt}ms.`),
        ),
      ),
    );
    return this.#hasSpeech(audio.slice(WAV_HEADER_BYTES)).pipe(
      Effect.flatMap((speech) => {
        if (!speech) return Effect.succeed({ text: "" });
        if (this.#apiKeys.elevenlabs.get() !== apiKey)
          return Effect.fail(streamError(new Error("Speech provider changed.")));
        return upload;
      }),
    );
  }

  callStarted(callId: string): Effect.Effect<void> {
    return Effect.suspend(() => {
      this.#callId = callId;
      this.#transcription.hold(true);
      this.#liveCheck.hold(true);
      const { modelId } = this.#preferences.get();
      return isLocalVoiceModelId(modelId) ? this.#loadInAdvance(modelId) : Effect.void;
    });
  }

  callEnded(callId: string): void {
    if (this.#callId !== callId) return;
    this.#callId = null;
    this.#transcription.hold(false);
    this.#liveCheck.hold(false);
  }

  #loadInAdvance(modelId: LocalVoiceModelId): Effect.Effect<void> {
    if (this.#transcription.isLoaded(modelId)) return Effect.void;
    const startedAt = Date.now();
    return this.#whileBusy(() =>
      Effect.suspend(() => {
        const { modelId: selected, language } = this.#preferences.get();
        if (selected !== modelId || this.#transcription.isLoaded(modelId)) return Effect.void;
        return this.#request(new Uint8Array(0), modelId, language).pipe(
          Effect.tap(() =>
            Effect.sync(() => logger.info(`Dictation model loaded in advance in ${Date.now() - startedAt}ms.`)),
          ),
          Effect.catch((error) =>
            Effect.sync(() =>
              logger.warn("Could not load the dictation model in advance.", errorCategory(error.cause)),
            ),
          ),
        );
      }),
    ).pipe(Effect.forkIn(this.#scope, { startImmediately: true }), Effect.asVoid);
  }

  #whileBusy<A, E>(work: () => Effect.Effect<A, E>): Effect.Effect<A, E> {
    return this.#queue.withPermit(
      Effect.acquireUseRelease(
        Effect.sync(() => {
          this.#busy = true;
        }),
        work,
        () =>
          Effect.sync(() => {
            this.#busy = false;
          }),
      ),
    );
  }

  #activeStream(streamId: string): Effect.Effect<ActiveStream, VoiceOperationError> {
    const stream = this.#stream;
    if (stream?.id === streamId) return Effect.succeed(stream);
    return Effect.fail(new VoiceOperationError({ cause: new Error(sourceText("error.voice.cloud.streamEnded")) }));
  }

  #endStream(streamId?: string): void {
    const stream = this.#stream;
    if (!stream || (streamId !== undefined && stream.id !== streamId)) return;
    this.#stream = null;
    stream.session.cancel();
  }

  hasLocalRuntime(): boolean {
    return existsSync(this.#addonPath) || existsSync(this.#tinyAsrLibraryPath);
  }

  #hasRuntimeFor(modelId: LocalVoiceModelId): boolean {
    return modelId === "tinyasr" ? existsSync(this.#tinyAsrLibraryPath) : existsSync(this.#addonPath);
  }

  #suppressAutoInstall(): Effect.Effect<void> {
    this.#autoInstallSuppressed = true;
    const path = this.#autoInstallSuppressedPath;
    if (!path) return Effect.void;
    return Effect.promise(() =>
      mkdir(dirname(path), { recursive: true, mode: 0o700 })
        .then(() => writeFile(path, "1\n", { mode: 0o600 }))
        .catch(() => undefined),
    );
  }

  #clearAutoInstallSuppression(): Effect.Effect<void> {
    this.#autoInstallSuppressed = false;
    const path = this.#autoInstallSuppressedPath;
    if (!path) return Effect.void;
    return Effect.promise(() => rm(path, { force: true }).catch(() => undefined));
  }

  #tinyAsrTargetLanguages(): readonly string[] {
    const { language, preferredLanguages } = this.#preferences.get();
    const selected: string[] = ["en"];
    if (language !== AUTOMATIC_VOICE_LANGUAGE) selected.push(language);
    if (preferredLanguages && preferredLanguages.length > 0) selected.push(...preferredLanguages);
    else selected.push(...this.#defaultLanguages());
    return [...new Set(selected.filter(Boolean))];
  }

  #tinyAsrCandidates(
    language: VoiceSettings["language"],
    spokenLanguages: readonly string[],
  ): readonly TinyAsrCandidate[] {
    const requested =
      language !== AUTOMATIC_VOICE_LANGUAGE ? [language] : [...this.#tinyAsrTargetLanguages(), ...spokenLanguages];
    const candidates: TinyAsrCandidate[] = [];
    const seen = new Set<string>();
    for (const entry of requested) {
      const pack = tinyAsrPackForLanguage(entry);
      const code = tinyAsrCodeForLanguage(entry);
      if (!pack || !code || seen.has(code)) continue;
      seen.add(code);
      candidates.push({ code, packFile: pack.unpackedName });
    }
    if (candidates.length === 0) {
      const fallbackPack = tinyAsrPackForLanguage("en");
      if (fallbackPack) candidates.push({ code: "en", packFile: fallbackPack.unpackedName });
    }
    return candidates;
  }

  #runtimeMissing(modelId: LocalVoiceModelId): VoiceModelStatus | null {
    if (this.#hasRuntimeFor(modelId)) return null;
    const status: VoiceModelStatus = { modelId, phase: "error", progress: null, message: RUNTIME_UNAVAILABLE_MESSAGE };
    this.emit("modelStatus", status);
    return status;
  }

  #request(
    pcm: Uint8Array,
    modelId: LocalVoiceModelId,
    language: VoiceSettings["language"],
    options?: {
      context?: VoiceTranscriptionContext | undefined;
      spokenLanguages?: readonly string[] | undefined;
      expectedLanguage?: string | undefined;
    },
  ): Effect.Effect<HeardTranscript, VoiceOperationError> {
    const tinyAsrFields =
      modelId === "tinyasr"
        ? {
            tinyAsrLibraryPath: this.#tinyAsrLibraryPath,
            tinyAsrCandidates: this.#tinyAsrCandidates(language, options?.spokenLanguages ?? []),
            ...(options?.expectedLanguage ? { tinyAsrExpectedLanguage: options.expectedLanguage } : {}),
            tinyAsrLidFile: TINYASR_LID_FILE.unpackedName,
            tinyAsrParaFile: TINYASR_PARA_FILE.unpackedName,
          }
        : {};
    return this.#transcription
      .ask(
        {
          addonPath: this.#addonPath,
          ...tinyAsrFields,
          modelDirectory: this.#models[modelId].directory,
          engine: MODEL_ENGINES[modelId],
          language: hostLanguage(modelId, language),
          ...(options?.context ? { context: options.context } : {}),
          leadingSilenceSamples: LEADING_SILENCE_SAMPLES[modelId],
          trailingSilenceSamples: TRAILING_SILENCE_SAMPLES[modelId] ?? 0,
          numThreads: HOST_THREADS,
          sessionConfig: TRANSCRIPTION_SESSION_CONFIGS[modelId],
          speechDetector: this.#speechDetector,
          pcm,
        },
        modelId,
        Math.max(
          TRANSCRIPTION_TIMEOUT_MS,
          (pcm.byteLength / BYTES_PER_SECOND) * TRANSCRIPTION_TIMEOUT_PER_AUDIO_SECOND_MS,
        ),
      )
      .pipe(
        Effect.flatMap((answer) =>
          "text" in answer
            ? Effect.succeed(heardTranscript(answer))
            : Effect.fail(new VoiceOperationError({ cause: new HostFailure("inference-failed") })),
        ),
      );
  }

  #checkWhenFree(
    check: Pick<VoiceSpeechCheckRequest, "pcm" | "smartTurn" | "strict">,
  ): Effect.Effect<HostAnswer | null> {
    return Effect.gen({ self: this }, function* () {
      if (this.#shuttingDown) return null;
      const asked = this.#liveCheck
        .ask(
          { addonPath: this.#addonPath, speechDetector: this.#speechDetector, ...check },
          null,
          SPEECH_CHECK_TIMEOUT_MS,
        )
        .pipe(Effect.orElseSucceed(() => null));
      const answered = check.smartTurn
        ? this.#checkQueue.withPermit(asked)
        : this.#checkQueue.withPermitsIfAvailable(1)(asked).pipe(Effect.map(Option.getOrNull));
      const fiber = yield* answered.pipe(Effect.forkIn(this.#scope, { startImmediately: true }));
      return yield* Fiber.join(fiber).pipe(
        Effect.onInterrupt(() => Fiber.interrupt(fiber)),
        Effect.orElseSucceed(() => null),
      );
    });
  }

  #hasSpeech(pcm: Uint8Array, clear = false): Effect.Effect<boolean> {
    if (!existsSync(this.#addonPath) || !existsSync(this.#speechDetector)) return Effect.succeed(true);
    return speechUnlessRefused(this.#checkQueue.withPermit(this.#askSpeech(pcm, clear)));
  }

  #runLiveSpeechCheck(pcm: Uint8Array): Effect.Effect<boolean, VoiceOperationError> {
    return Effect.suspend(() => {
      if (this.#shuttingDown) return hostExited();
      if (!this.#liveCheckActive) {
        this.#liveCheckActive = true;
        return this.#checkQueue.withPermit(this.#askSpeech(pcm)).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              const next = this.#waitingLiveCheck;
              this.#waitingLiveCheck = null;
              this.#liveCheckActive = false;
              next?.wake();
            }),
          ),
        );
      }
      return Effect.callback<"wake" | "superseded", VoiceOperationError>((resume) => {
        if (this.#shuttingDown) {
          resume(hostExited());
          return;
        }
        const superseded = this.#waitingLiveCheck;
        const waiter: WaitingLiveCheck = {
          wake: () => resume(Effect.succeed("wake")),
          supersede: () => resume(Effect.succeed("superseded")),
          fail: (error) => resume(error),
        };
        this.#waitingLiveCheck = waiter;
        superseded?.supersede();
        return Effect.sync(() => {
          if (this.#waitingLiveCheck === waiter) this.#waitingLiveCheck = null;
        });
      }).pipe(
        Effect.flatMap((outcome) => (outcome === "superseded" ? Effect.succeed(false) : this.#runLiveSpeechCheck(pcm))),
      );
    });
  }

  #askSpeech(pcm: Uint8Array, clear = false): Effect.Effect<boolean, VoiceOperationError> {
    if (!existsSync(this.#addonPath) || !existsSync(this.#speechDetector)) return Effect.succeed(true);
    return this.#liveCheck
      .ask(
        { addonPath: this.#addonPath, speechDetector: this.#speechDetector, clear, pcm },
        null,
        Math.max(
          SPEECH_CHECK_TIMEOUT_MS,
          (pcm.byteLength / BYTES_PER_SECOND) * SPEECH_CHECK_TIMEOUT_PER_AUDIO_SECOND_MS,
        ),
      )
      .pipe(Effect.map((answer) => !("speech" in answer) || answer.speech));
  }
}

class VoiceHostSlot {
  #host: VoiceTranscriptionHostProcess | null = null;
  #hostModelId: LocalVoiceModelId | null = null;
  readonly #pending = new Map<number, PendingRequest>();
  readonly #orphaned = new Map<number, NodeJS.Timeout>();
  #idleTimer: NodeJS.Timeout | null = null;
  #held = false;

  constructor(
    private readonly spawnHost: () => VoiceTranscriptionHostProcess,
    private readonly nextId: () => number,
    private readonly liveCheckShuttingDown?: () => boolean,
  ) {}

  isLoaded(modelId: LocalVoiceModelId): boolean {
    return this.#host !== null && this.#hostModelId === modelId;
  }

  ask(
    question: HostQuestion,
    modelId: LocalVoiceModelId | null,
    timeoutMs: number,
  ): Effect.Effect<HostAnswer, VoiceOperationError> {
    let hostRef: VoiceTranscriptionHostProcess | null = null;
    let settled = false;
    return Effect.callback<HostAnswer, VoiceOperationError>((resume) => {
      if (this.liveCheckShuttingDown?.()) {
        resume(hostExited());
        return;
      }
      this.#cancelIdleStop();
      if (modelId !== null && this.#hostModelId !== null && this.#hostModelId !== modelId) this.stop();
      const host = this.liveCheckShuttingDown ? null : this.#ensureHost();
      if (modelId !== null) this.#hostModelId = modelId;
      const id = this.nextId();
      const startedAt = Date.now();
      this.#pending.set(id, {
        id,
        settle: (result) => {
          settled = true;
          resume(result);
        },
      });
      try {
        hostRef = host ?? this.#ensureHost();
        hostRef.send({ ...question, id });
      } catch (cause) {
        this.#settle(id, Effect.fail(new VoiceOperationError({ cause })));
        this.stop();
      }
      return Effect.sync(() => {
        this.#pending.delete(id);
        if (!settled && hostRef !== null && this.#host === hostRef) {
          const remainingMs = Math.max(1_000, timeoutMs - (Date.now() - startedAt));
          const orphanedHost = hostRef;
          const timer = setTimeout(() => {
            this.#orphaned.delete(id);
            if (this.#host === orphanedHost) this.stop();
          }, remainingMs);
          timer.unref();
          this.#orphaned.set(id, timer);
        }
      });
    }).pipe(
      Effect.timeoutOrElse({
        duration: timeoutMs,
        orElse: () => {
          if (!settled && hostRef !== null && this.#host === hostRef) this.stop();
          return Effect.fail(
            new VoiceOperationError({ cause: new Error(sourceText("error.voice.transcriptionTimedOut")) }),
          );
        },
      }),
      Effect.ensuring(Effect.sync(() => this.#scheduleIdleStop())),
    );
  }

  #ensureHost(): VoiceTranscriptionHostProcess {
    if (this.#host) return this.#host;
    const host = this.spawnHost();
    this.#host = host;
    host.onResponse((response) => {
      if (this.#host !== host) return;
      if ("detail" in response) logger.warn("The voice host could not load the voice runtime.", response.detail);
      const orphanTimer = this.#orphaned.get(response.id);
      if (orphanTimer !== undefined) {
        clearTimeout(orphanTimer);
        this.#orphaned.delete(response.id);
        this.#scheduleIdleStop();
        return;
      }
      this.#settle(response.id, responseResult(response));
    });
    host.onExit(() => {
      if (this.#host === host) this.#reset();
    });
    return host;
  }

  #settle(id: number, result: Effect.Effect<HostAnswer, VoiceOperationError>): void {
    const pending = this.#pending.get(id);
    if (!pending) return;
    this.#pending.delete(id);
    pending.settle(result);
  }

  hold(held: boolean): void {
    this.#held = held;
    this.#scheduleIdleStop();
  }

  #scheduleIdleStop(): void {
    this.#cancelIdleStop();
    if (this.#held) return;
    if (this.liveCheckShuttingDown?.() || !this.#host || this.#pending.size > 0 || this.#orphaned.size > 0) return;
    const idleMs =
      this.#hostModelId === null
        ? SPEECH_CHECK_IDLE_MS
        : this.#hostModelId === "tinyasr"
          ? TINYASR_IDLE_MS
          : RECOGNIZER_IDLE_MS;
    this.#idleTimer = setTimeout(() => this.stop(), idleMs);
    this.#idleTimer.unref();
  }

  #cancelIdleStop(): void {
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
  }

  endModel(modelId: LocalVoiceModelId): Effect.Effect<void> {
    const host = this.#host;
    if (!host || this.#hostModelId !== modelId) return Effect.void;
    return Effect.callback<void>((resume) => {
      host.onExit(() => resume(Effect.void));
      this.stop();
    });
  }

  stop(): void {
    const host = this.#host;
    this.#reset();
    host?.kill();
  }

  #reset(): void {
    this.#cancelIdleStop();
    this.#host = null;
    this.#hostModelId = null;
    for (const timer of this.#orphaned.values()) clearTimeout(timer);
    this.#orphaned.clear();
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    for (const entry of pending) entry.settle(hostExited());
  }
}

function hostExited() {
  return Effect.fail(new VoiceOperationError({ cause: new HostFailure("host-exited") }));
}

function speechUnlessRefused(check: Effect.Effect<boolean, VoiceOperationError>): Effect.Effect<boolean> {
  return check.pipe(
    Effect.tapError((error) =>
      Effect.sync(() =>
        logger.warn("The speech check failed, so the recording counts as speech.", errorCategory(error.cause)),
      ),
    ),
    Effect.orElseSucceed(() => true),
  );
}

function groqRefusal(status: number): string | null {
  const provider = VOICE_KEY_PROVIDER_NAMES.groq;
  if (status === 401 || status === 403) return sourceText("error.voice.cloud.keyRejected", { provider });
  if (status === 429) return sourceText("error.voice.cloud.rateLimited", { provider });
  return null;
}

function cloudProvider(modelId: CloudVoiceModelId): DictationKeyProvider {
  return CLOUD_MODELS.find((model) => model.id === modelId)?.provider ?? "elevenlabs";
}

function heardTranscript({ text, language, skippedRepeatLoop }: HeardTranscript): HeardTranscript {
  return { text, ...(language ? { language } : {}), ...(skippedRepeatLoop ? { skippedRepeatLoop } : {}) };
}

function responseResult(response: VoiceTranscriptionResponse): Effect.Effect<HostAnswer, VoiceOperationError> {
  if ("error" in response) return Effect.fail(new VoiceOperationError({ cause: new HostFailure(response.error) }));
  return Effect.succeed(response);
}

function streamError(cause: unknown): VoiceOperationError {
  return new VoiceOperationError({
    cause:
      cause instanceof VoiceStreamFailure
        ? new Error(cause.message)
        : new Error(sourceText("error.voice.transcriptionFailed")),
  });
}

function errorCategory(error: unknown): "unknown" | "timeout" | VoiceTranscriptionFailure | "host-exited" {
  if (error instanceof HostFailure) return error.category;
  if (!(error instanceof Error)) return "unknown";
  if (error.message === sourceText("error.voice.transcriptionTimedOut")) return "timeout";
  return "inference-failed";
}

function userFacingError(error: unknown): Error {
  if (error instanceof Error && error.message === sourceText("error.voice.transcriptionTimedOut")) return error;
  if (error instanceof HostFailure && error.category === "runtime-unavailable") {
    return new Error(sourceText("error.voice.runtimeLoadFailed"));
  }
  if (error instanceof HostFailure && error.category === "not-understood")
    return new Error(sourceText("error.voice.notUnderstood"));
  return new Error(sourceText("error.voice.transcriptionFailed"));
}
