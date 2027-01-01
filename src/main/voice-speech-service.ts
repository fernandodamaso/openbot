import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  cloudSpeechModel,
  type ElevenLabsSpeechVoice,
  isLocalSpeechModelId,
  LOCAL_SPEECH_MODEL_IDS,
  type LocalSpeechLanguage,
  type LocalSpeechModelId,
  localSpeechModelReads,
  POKKA_MINI_SPEECH_MODEL_ID,
  POKKA_SPEECH_MODEL_ID,
  SPEECH_MODEL_ID,
  SPEECH_VOICES,
  type SpeechAudio,
  type SpeechDefaults,
  type SpeechInput,
  type SpeechKeyProvider,
  type SpeechModelStatus,
  type SpeechSettings,
  type SpeechSpeed,
  type SpeechVoice,
  speechVoiceGender,
  VOICE_KEY_PROVIDER_NAMES,
  type VoiceGender,
  voiceAutoUpdateEnabled,
  type XaiSpeechVoice,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Exit, Scope, Semaphore } from "effect";
import type { SpeechPreferenceStore } from "./speech-preference-store";
import { savedKeyError, type VoiceApiKeyStore } from "./voice-api-key-store";
import { type CloudSpeechRequest, type SpeechFetch, speakInCloud } from "./voice-cloud-speech";
import {
  POKKA_RUNTIME_LIBRARY,
  SPEECH_HOST_THREADS,
  SPEECH_SESSION_CONFIG,
  VOICE_RUNTIME_ADDON,
  VoiceModelService,
  VoiceOperationError,
} from "./voice-model-service";
import type {
  VoiceSpeechEngine,
  VoiceSpeechFailure,
  VoiceSpeechHostProcess,
  VoiceSpeechResponse,
} from "./voice-speech-protocol";

const logger = createOpenBotLogger("voice-speech-service");

const SPEECH_TIMEOUT_MS = 120_000;
const HOST_IDLE_MS = 60_000;
const KEPT_MODEL_RESTORE_MS = 5 * 60_000;
const FREQUENT_USE_IDLE_MS = 10 * 60_000;
const FREQUENT_USE_WINDOW_MS = 10 * 60_000;
const FREQUENT_USE_READINGS = 3;

const ELEVENLABS_VOICES_BY_GENDER = {
  female: ["alice", "jessica", "sarah"],
  male: ["chris", "eric", "george"],
} as const satisfies Record<VoiceGender, readonly ElevenLabsSpeechVoice[]>;

const XAI_VOICES_BY_GENDER = {
  female: ["eve", "ara"],
  male: ["leo", "rex"],
} as const satisfies Record<VoiceGender, readonly XaiSpeechVoice[]>;

const POKKA_VOICES_BY_LANGUAGE: Partial<Record<LocalSpeechLanguage, Record<VoiceGender, readonly string[]>>> = {
  en: {
    female: ["en-us-f", "en-us-f2", "en-gb-f", "en-intl-f"],
    male: ["en-us-m", "en-us-m2", "en-gb-m", "en-gb-m2", "en-au-m"],
  },
  es: { female: ["es"], male: ["es-m"] },
  hi: { female: ["hi"], male: ["hi-m"] },
  ko: { female: ["ko-f"], male: ["ko"] },
  ru: { female: ["ru-f"], male: ["ru"] },
};

function voiceForGender<Voice>(voices: Record<VoiceGender, readonly Voice[]>, voice: SpeechVoice): Voice {
  const choices = voices[speechVoiceGender(voice)];
  const chosen = choices[(Number(voice.slice(1)) - 1) % choices.length];
  if (chosen === undefined) throw new Error("Empty voice list.");
  return chosen;
}

function pokkaVoiceFor(language: LocalSpeechLanguage, voice: SpeechVoice): { voiceId: string; variety?: string } {
  const byGender = POKKA_VOICES_BY_LANGUAGE[language];
  const voiceId = byGender ? voiceForGender(byGender, voice) : language;
  if (language === "en") {
    if (voiceId.startsWith("en-gb-")) return { voiceId, variety: "en-GB" };
    if (voiceId.startsWith("en-au-")) return { voiceId, variety: "en-AU" };
    return { voiceId, variety: "en-US" };
  }
  return { voiceId };
}

function engineFor(modelId: LocalSpeechModelId): VoiceSpeechEngine {
  return modelId === SPEECH_MODEL_ID ? "supertonic" : "pokka";
}

interface VoiceSpeechEvents {
  modelStatus: [status: SpeechModelStatus];
  localModelStatus: [status: SpeechModelStatus];
}

interface VoiceSpeechServiceOptions {
  resourcesRoot: string;
  modelDirectories: Record<LocalSpeechModelId, string>;
  preferences: SpeechPreferenceStore;
  spawnHost: () => VoiceSpeechHostProcess;
  apiKeys: { elevenlabs: VoiceApiKeyStore; xai: VoiceApiKeyStore };
  modelFetch?: SpeechFetch;
  autoInstall?: {
    enabled: () => boolean;
    suppressedPath?: string;
  };
}

class HostFailure extends Error {
  constructor(readonly category: VoiceSpeechFailure | "host-exited") {
    super(category);
  }
}

interface LocalSpeechInput extends SpeechInput {
  language: LocalSpeechLanguage;
  modelId?: LocalSpeechModelId;
  selectionSpeed?: SpeechSpeed;
}

interface PendingRequest {
  id: number;
  settle: (result: Effect.Effect<SpeechAudio, VoiceOperationError>) => void;
}

export class VoiceSpeechService extends EventEmitter<VoiceSpeechEvents> {
  readonly #addonPaths: Record<VoiceSpeechEngine, string>;
  readonly #models: Record<LocalSpeechModelId, VoiceModelService<LocalSpeechModelId>>;
  readonly #preferences: SpeechPreferenceStore;
  readonly #spawnHost: () => VoiceSpeechHostProcess;
  readonly #apiKeys: VoiceSpeechServiceOptions["apiKeys"];
  readonly #autoInstallEnabled: (() => boolean) | undefined;
  readonly #autoInstallSuppressedPath: string | undefined;
  readonly #scope = Scope.makeUnsafe();
  readonly #requests = Semaphore.makeUnsafe(1);
  #host: VoiceSpeechHostProcess | null = null;
  #pending: PendingRequest | null = null;
  readonly #localModelRequests: Record<LocalSpeechModelId, number> = {
    [SPEECH_MODEL_ID]: 0,
    [POKKA_MINI_SPEECH_MODEL_ID]: 0,
    [POKKA_SPEECH_MODEL_ID]: 0,
  };
  #nextRequestId = 1;
  #idleTimer: NodeJS.Timeout | null = null;
  #restoreKeptTimer: NodeJS.Timeout | null = null;
  #keptModelId: LocalSpeechModelId | null = null;
  #callId: string | null = null;
  #autoInstallArmed = false;
  #autoInstallSuppressed = false;
  #shuttingDown = false;
  readonly #modelReady: Record<LocalSpeechModelId, boolean> = {
    [SPEECH_MODEL_ID]: false,
    [POKKA_MINI_SPEECH_MODEL_ID]: false,
    [POKKA_SPEECH_MODEL_ID]: false,
  };
  #recentReadings: number[] = [];

  constructor(options: VoiceSpeechServiceOptions) {
    super();
    this.#addonPaths = {
      supertonic: join(options.resourcesRoot, "runtime", VOICE_RUNTIME_ADDON),
      pokka: join(options.resourcesRoot, "runtime", POKKA_RUNTIME_LIBRARY),
    };
    this.#preferences = options.preferences;
    this.#spawnHost = options.spawnHost;
    this.#apiKeys = options.apiKeys;
    this.#autoInstallEnabled = options.autoInstall?.enabled;
    this.#autoInstallSuppressedPath = options.autoInstall?.suppressedPath;
    this.#autoInstallSuppressed = Boolean(
      this.#autoInstallSuppressedPath && existsSync(this.#autoInstallSuppressedPath),
    );
    const createModel = (modelId: LocalSpeechModelId) => {
      const service = new VoiceModelService<LocalSpeechModelId>({
        modelId,
        directory: options.modelDirectories[modelId],
        fetch: options.modelFetch,
        autoUpdateEnabled: () => voiceAutoUpdateEnabled(this.#preferences.get()),
      });
      service.on("status", (status) => {
        this.emit("localModelStatus", status);
        if (this.#preferences.get().modelId === modelId) this.emit("modelStatus", status);
        const becameReady = status.phase === "ready" && !this.#modelReady[modelId];
        this.#modelReady[modelId] = status.phase === "ready";
        if (becameReady && this.#kept() === modelId) this.#loadIfKept();
      });
      return service;
    };
    this.#models = {
      [SPEECH_MODEL_ID]: createModel(SPEECH_MODEL_ID),
      [POKKA_MINI_SPEECH_MODEL_ID]: createModel(POKKA_MINI_SPEECH_MODEL_ID),
      [POKKA_SPEECH_MODEL_ID]: createModel(POKKA_SPEECH_MODEL_ID),
    };
  }

  noteSelectionReading(): void {
    this.#recentReadings = [...this.#recentReadings, Date.now()].slice(-FREQUENT_USE_READINGS);
  }

  setKeepLoaded(modelId: LocalSpeechModelId | null): void {
    if (this.#keptModelId === modelId) return;
    this.#keptModelId = modelId;
    this.#cancelRestoreKept();
    if (modelId) this.#loadIfKept();
    else if (!this.#pending) this.#scheduleIdleStop();
  }

  callStarted(callId: string): void {
    this.#callId = callId;
    this.#loadIfKept();
  }

  callEnded(callId: string): void {
    if (this.#callId !== callId) return;
    const during = this.#kept();
    this.#callId = null;
    if (this.#kept() && this.#kept() !== during) this.#loadIfKept();
    else if (!this.#pending) this.#scheduleIdleStop();
  }

  getSettings(): SpeechSettings {
    return this.#preferences.get();
  }

  getDefaults(): SpeechDefaults {
    return this.#preferences.defaults();
  }

  readonly setSettings = Effect.fn("VoiceSpeech.setSettings")(function* (
    this: VoiceSpeechService,
    settings: SpeechSettings,
  ) {
    const previous = this.#preferences.get();
    const saved = yield* this.#preferences.set(settings);
    if (saved.modelId !== previous.modelId) {
      if (isLocalSpeechModelId(previous.modelId) && !this.#localModelRequests[previous.modelId])
        yield* this.#models[previous.modelId].cancel();
      yield* this.announceStatus();
      if (this.#callId !== null) this.#loadIfKept();
    }
    if (this.#autoInstallModelId() && !voiceAutoUpdateEnabled(previous) && voiceAutoUpdateEnabled(saved)) {
      yield* this.#clearAutoInstallSuppression();
      if (this.#autoInstallArmed) yield* this.ensureDefaultModel();
    }
    return saved;
  }).bind(this);

  readonly getModelStatus = Effect.fn("VoiceSpeech.getModelStatus")(function* (this: VoiceSpeechService) {
    const cloud = this.#cloudStatus();
    if (cloud) return cloud;
    const modelId = this.#selectedLocalModelId();
    return this.#runtimeMissing(modelId) ?? (yield* this.#models[modelId].getStatus());
  }).bind(this);

  readonly getModelStatuses = Effect.fn("VoiceSpeech.getModelStatuses")(function* (this: VoiceSpeechService) {
    const statuses: SpeechModelStatus[] = [];
    for (const modelId of LOCAL_SPEECH_MODEL_IDS) {
      statuses.push(this.#runtimeMissing(modelId) ?? (yield* this.#models[modelId].getStatus()));
    }
    return statuses;
  }).bind(this);

  readonly announceStatus = Effect.fn("VoiceSpeech.announceStatus")(function* (this: VoiceSpeechService) {
    const status = yield* this.getModelStatus();
    this.emit("modelStatus", status);
    return status;
  }).bind(this);

  readonly setXaiApiKey = Effect.fn("VoiceSpeech.setXaiApiKey")(function* (
    this: VoiceSpeechService,
    key: string | null,
  ) {
    yield* this.#apiKeys.xai
      .set(key)
      .pipe(Effect.mapError(({ cause }) => new VoiceOperationError({ cause: savedKeyError(cause, "xai") })));
    return yield* this.announceStatus();
  }).bind(this);

  readonly prepareLocalModel = Effect.fn("VoiceSpeech.prepareLocalModel")(function* (
    this: VoiceSpeechService,
    onDownload: () => void,
    modelId: LocalSpeechModelId = SPEECH_MODEL_ID,
  ) {
    if (this.#runtimeMissing(modelId)) return "runtime" as const;
    const model = this.#models[modelId];
    const local = yield* model.getStatus();
    if (local.phase === "ready") return "ready" as const;
    onDownload();
    const status = yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        this.#localModelRequests[modelId]++;
      }),
      () => model.prepare(),
      () =>
        Effect.sync(() => {
          this.#localModelRequests[modelId]--;
        }),
    );
    return status.phase === "ready" ? ("ready" as const) : ("model" as const);
  }).bind(this);

  readonly ensureDefaultModel = Effect.fn("VoiceSpeech.ensureDefaultModel")(function* (this: VoiceSpeechService) {
    this.#autoInstallArmed = true;
    const settings = this.#preferences.get();
    const modelId = this.#autoInstallModelId();
    if (
      this.#shuttingDown ||
      !this.#autoInstallEnabled?.() ||
      this.#autoInstallSuppressed ||
      !voiceAutoUpdateEnabled(settings) ||
      !settings.readReplies ||
      modelId === null ||
      this.#runtimeMissing(modelId) !== null
    )
      return;
    yield* this.#models[modelId].prepare({ background: true }).pipe(
      Effect.catch(() => Effect.void),
      Effect.forkIn(this.#scope, { startImmediately: true }),
      Effect.asVoid,
    );
  }).bind(this);

  readonly downloadModel = Effect.fn("VoiceSpeech.downloadModel")(function* (
    this: VoiceSpeechService,
    requestedModelId?: LocalSpeechModelId,
  ) {
    if (!requestedModelId) {
      const cloud = this.#cloudStatus();
      if (cloud) return cloud;
    }
    const modelId = requestedModelId ?? this.#selectedLocalModelId();
    const missing = this.#runtimeMissing(modelId);
    if (missing) return missing;
    if (modelId === this.#autoInstallModelId()) yield* this.#clearAutoInstallSuppression();
    return yield* this.#models[modelId].prepare();
  }).bind(this);

  readonly cancelModelDownload = Effect.fn("VoiceSpeech.cancelModelDownload")(function* (
    this: VoiceSpeechService,
    requestedModelId?: LocalSpeechModelId,
  ) {
    if (!requestedModelId) {
      const cloud = this.#cloudStatus();
      if (cloud) return cloud;
    }
    const modelId = requestedModelId ?? this.#selectedLocalModelId();
    const missing = this.#runtimeMissing(modelId);
    if (missing) return missing;
    if (modelId === this.#autoInstallModelId()) yield* this.#suppressAutoInstall();
    return yield* this.#models[modelId].cancel();
  }).bind(this);

  readonly removeModel = Effect.fn("VoiceSpeech.removeModel")(function* (
    this: VoiceSpeechService,
    requestedModelId?: LocalSpeechModelId,
  ) {
    if (!requestedModelId) {
      const cloud = this.#cloudStatus();
      if (cloud) return cloud;
    }
    const modelId = requestedModelId ?? this.#selectedLocalModelId();
    if (modelId === this.#autoInstallModelId()) yield* this.#suppressAutoInstall();
    const removed = yield* this.#requests.withPermit(
      this.#models[modelId].remove(Effect.suspend(() => this.#endHost())),
    );
    if (this.#kept() && this.#kept() !== modelId) this.#loadIfKept();
    return requestedModelId ? removed : (this.#cloudStatus() ?? removed);
  }).bind(this);

  readonly speak = Effect.fn("VoiceSpeech.speak")(function* (this: VoiceSpeechService, input: SpeechInput) {
    const settings = this.#preferences.get();
    if (input.localOnly && !isLocalSpeechModelId(settings.modelId))
      return yield* new VoiceOperationError({ cause: new Error(sourceText("error.voice.speech.failed")) });
    const cloud = cloudSpeechModel(settings.modelId);
    if (cloud) {
      return yield* this.speakCloud({
        model: cloud,
        text: input.text,
        language: input.language,
        elevenLabsVoice: input.voice
          ? voiceForGender(ELEVENLABS_VOICES_BY_GENDER, input.voice)
          : settings.elevenLabsVoice,
        xaiVoice: input.voice ? voiceForGender(XAI_VOICES_BY_GENDER, input.voice) : settings.xaiVoice,
      });
    }
    const modelId = isLocalSpeechModelId(settings.modelId) ? settings.modelId : SPEECH_MODEL_ID;
    const { language } = input;
    if (language === null || !localSpeechModelReads(modelId, language))
      return yield* new VoiceOperationError({ cause: new Error(sourceText("error.voice.speech.failed")) });
    return yield* this.speakLocal({ ...input, language, modelId });
  }).bind(this);

  savedKeys(): Record<SpeechKeyProvider, boolean> {
    return { elevenlabs: Boolean(this.#apiKeys.elevenlabs.get()), xai: Boolean(this.#apiKeys.xai.get()) };
  }

  readonly speakCloud = Effect.fn("VoiceSpeech.speakCloud")(function* (
    this: VoiceSpeechService,
    input: Omit<CloudSpeechRequest, "key">,
  ) {
    const { provider } = input.model;
    const key = this.#apiKeys[provider].get();
    if (!key)
      return yield* new VoiceOperationError({
        cause: new Error(sourceText("error.voice.cloud.keyRequired", { provider: VOICE_KEY_PROVIDER_NAMES[provider] })),
      });
    const startedAt = Date.now();
    return yield* speakInCloud(fetch, { ...input, key }).pipe(
      Effect.tapError(() =>
        Effect.sync(() =>
          logger.warn(
            `${provider} speech of ${input.text.length} characters failed after ${Date.now() - startedAt}ms.`,
          ),
        ),
      ),
    );
  }).bind(this);

  readonly speakLocal = Effect.fn("VoiceSpeech.speakLocal")(function* (
    this: VoiceSpeechService,
    input: LocalSpeechInput,
  ) {
    const modelId = input.modelId ?? this.#selectedLocalModelId();
    const voice = input.voice ?? this.#preferences.get().voice;
    const speakerId = SPEECH_VOICES.indexOf(voice);
    const startedAt = Date.now();
    const speech = Effect.gen({ self: this }, function* () {
      if (!localSpeechModelReads(modelId, input.language))
        return yield* new VoiceOperationError({ cause: new Error(sourceText("error.voice.speech.failed")) });
      const status = this.#runtimeMissing(modelId) ?? (yield* this.#models[modelId].getStatus());
      if (status.phase !== "ready")
        return yield* new VoiceOperationError({
          cause: new Error(status.message ?? sourceText("error.voice.speech.modelRequired")),
        });
      return yield* this.#request(modelId, input, speakerId, voice).pipe(
        Effect.mapError((error) => {
          logger.error(
            `Speech (${modelId}) of ${input.text.length} characters failed after ${Date.now() - startedAt}ms.`,
            errorCategory(error.cause),
          );
          return new VoiceOperationError({ cause: userFacingError(error.cause) });
        }),
      );
    });
    return yield* this.#requests.withPermit(speech).pipe(
      Effect.tap((audio) =>
        Effect.sync(() =>
          logger.info(
            `Speech (${modelId}) of ${input.text.length} characters (${(audio.pcm.byteLength / 2 / audio.sampleRate).toFixed(1)}s) completed in ${Date.now() - startedAt}ms.`,
          ),
        ),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (this.#kept() && this.#kept() !== modelId) this.#scheduleRestoreKept();
        }),
      ),
    );
  }).bind(this);

  readonly warm = Effect.fn("VoiceSpeech.warm")(function* (this: VoiceSpeechService) {
    const { modelId } = this.#preferences.get();
    if (isLocalSpeechModelId(modelId)) yield* this.#load(modelId);
  }).bind(this);

  readonly #load = Effect.fn("VoiceSpeech.load")(function* (this: VoiceSpeechService, modelId: LocalSpeechModelId) {
    const startedAt = Date.now();
    yield* this.#requests.withPermit(
      Effect.gen({ self: this }, function* () {
        const status = this.#runtimeMissing(modelId) ?? (yield* this.#models[modelId].getStatus());
        if (status.phase !== "ready") return;
        yield* this.#request(modelId, { text: "", language: "en" }, 0, "F1", true).pipe(
          Effect.tap(() =>
            Effect.sync(() => logger.info(`Speech model (${modelId}) loaded in ${Date.now() - startedAt}ms.`)),
          ),
          Effect.catch((error) =>
            Effect.sync(() => logger.warn("Could not load the speech model in advance.", errorCategory(error.cause))),
          ),
        );
      }),
    );
  }).bind(this);

  readonly shutdown = Effect.fn("VoiceSpeech.shutdown")(function* (this: VoiceSpeechService) {
    this.#shuttingDown = true;
    this.#keptModelId = null;
    this.#callId = null;
    this.#cancelRestoreKept();
    this.#stopHost();
    yield* Scope.close(this.#scope, Exit.void);
    for (const modelId of LOCAL_SPEECH_MODEL_IDS) yield* this.#models[modelId].shutdown();
  }, Effect.uninterruptible).bind(this);

  #selectedLocalModelId(): LocalSpeechModelId {
    const { modelId } = this.#preferences.get();
    return isLocalSpeechModelId(modelId) ? modelId : SPEECH_MODEL_ID;
  }

  #autoInstallModelId(): LocalSpeechModelId | null {
    const { modelId } = this.#preferences.get();
    if (!isLocalSpeechModelId(modelId)) return null;
    return modelId === SPEECH_MODEL_ID || modelId === this.#preferences.defaults().modelId ? modelId : null;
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

  #cloudStatus(): SpeechModelStatus | null {
    const { modelId } = this.#preferences.get();
    const cloud = cloudSpeechModel(modelId);
    if (!cloud) return null;
    return this.#apiKeys[cloud.provider].get()
      ? { modelId, phase: "ready", progress: 100, message: null }
      : {
          modelId,
          phase: "missing",
          progress: null,
          message: sourceText("error.voice.cloud.keyRequired", {
            provider: VOICE_KEY_PROVIDER_NAMES[cloud.provider],
          }),
        };
  }

  #runtimeMissing(modelId: LocalSpeechModelId): SpeechModelStatus | null {
    const engine = engineFor(modelId);
    if (existsSync(this.#addonPaths[engine])) return null;
    const status: SpeechModelStatus = {
      modelId,
      phase: "error",
      progress: null,
      message: sourceText("error.voice.speech.runtimeUnavailable"),
    };
    if (this.#preferences.get().modelId === modelId) this.emit("modelStatus", status);
    return status;
  }

  #request(
    modelId: LocalSpeechModelId,
    input: LocalSpeechInput,
    speakerId: number,
    voice: SpeechVoice,
    loadOnly = false,
  ): Effect.Effect<SpeechAudio, VoiceOperationError> {
    const engine = engineFor(modelId);
    const pokkaVoice = engine === "pokka" ? pokkaVoiceFor(input.language, voice) : undefined;
    return Effect.callback<SpeechAudio, VoiceOperationError>((resume) => {
      this.#cancelIdleStop();
      this.#cancelRestoreKept();
      const host = this.#ensureHost();
      const id = this.#nextRequestId++;
      let settled = false;
      this.#pending = {
        id,
        settle: (result) => {
          settled = true;
          resume(result);
        },
      };
      host.send({
        id,
        engine,
        addonPath: this.#addonPaths[engine],
        modelDirectory: this.#models[modelId].directory,
        text: input.text,
        language: input.language,
        startOfVoiceReply: input.startOfVoiceReply === true,
        ...(input.selectionSpeed !== undefined ? { selectionSpeed: input.selectionSpeed } : {}),
        speakerId,
        ...(pokkaVoice ? { voiceId: pokkaVoice.voiceId } : {}),
        ...(pokkaVoice?.variety ? { variety: pokkaVoice.variety } : {}),
        loadOnly,
        numThreads: SPEECH_HOST_THREADS,
        sessionConfig: SPEECH_SESSION_CONFIG,
      });
      return Effect.sync(() => {
        if (this.#pending?.id === id) this.#pending = null;
        if (!settled && input.selectionSpeed === undefined) this.#stopHost();
      });
    }).pipe(
      Effect.timeoutOrElse({
        duration: SPEECH_TIMEOUT_MS,
        orElse: () => {
          this.#stopHost();
          return Effect.fail(new VoiceOperationError({ cause: new Error(sourceText("error.voice.speech.timedOut")) }));
        },
      }),
      Effect.ensuring(
        Effect.sync(() => {
          if (this.#host || loadOnly) this.#scheduleIdleStop();
          else this.#loadIfKept();
        }),
      ),
    );
  }

  #ensureHost(): VoiceSpeechHostProcess {
    if (this.#host) return this.#host;
    const host = this.#spawnHost();
    this.#host = host;
    host.onResponse((response) => {
      if (this.#host !== host) return;
      this.#settle(response.id, responseResult(response));
    });
    host.onExit(() => {
      if (this.#host !== host) return;
      this.#host = null;
      this.#cancelIdleStop();
      const pending = this.#pending;
      if (pending)
        this.#settle(pending.id, Effect.fail(new VoiceOperationError({ cause: new HostFailure("host-exited") })));
    });
    return host;
  }

  #settle(id: number, result: Effect.Effect<SpeechAudio, VoiceOperationError>): void {
    const pending = this.#pending;
    if (pending?.id !== id) return;
    this.#pending = null;
    pending.settle(result);
  }

  #scheduleIdleStop(): void {
    this.#cancelIdleStop();
    if (!this.#host || this.#kept()) return;
    this.#idleTimer = setTimeout(() => this.#stopHost(), this.#usedOften() ? FREQUENT_USE_IDLE_MS : HOST_IDLE_MS);
    this.#idleTimer.unref();
  }

  #usedOften(): boolean {
    const since = Date.now() - FREQUENT_USE_WINDOW_MS;
    return this.#recentReadings.filter((startedAt) => startedAt >= since).length >= FREQUENT_USE_READINGS;
  }

  #scheduleRestoreKept(): void {
    this.#cancelRestoreKept();
    if (!this.#kept()) return;
    this.#restoreKeptTimer = setTimeout(() => {
      this.#restoreKeptTimer = null;
      this.#loadIfKept();
    }, KEPT_MODEL_RESTORE_MS);
    this.#restoreKeptTimer.unref();
  }

  #cancelRestoreKept(): void {
    if (this.#restoreKeptTimer) clearTimeout(this.#restoreKeptTimer);
    this.#restoreKeptTimer = null;
  }

  #loadIfKept(): void {
    this.#cancelRestoreKept();
    const modelId = this.#kept();
    if (modelId) void Effect.runPromise(this.#load(modelId)).catch(() => undefined);
  }

  #kept(): LocalSpeechModelId | null {
    const { modelId } = this.#preferences.get();
    return this.#callId !== null && isLocalSpeechModelId(modelId) ? modelId : this.#keptModelId;
  }

  #cancelIdleStop(): void {
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
  }

  #endHost(): Effect.Effect<void> {
    const host = this.#host;
    if (!host) return Effect.void;
    return Effect.callback<void>((resume) => {
      host.onExit(() => resume(Effect.void));
      this.#stopHost();
    });
  }

  #stopHost(): void {
    this.#cancelIdleStop();
    const host = this.#host;
    this.#host = null;
    host?.kill();
  }
}

function responseResult(response: VoiceSpeechResponse): Effect.Effect<SpeechAudio, VoiceOperationError> {
  if ("error" in response) return Effect.fail(new VoiceOperationError({ cause: new HostFailure(response.error) }));
  return Effect.succeed({ pcm: response.pcm, sampleRate: response.sampleRate });
}

function errorCategory(error: unknown): VoiceSpeechFailure | "host-exited" | "timeout" | "unknown" {
  if (error instanceof HostFailure) return error.category;
  if (error instanceof Error && error.message === sourceText("error.voice.speech.timedOut")) return "timeout";
  return "unknown";
}

function userFacingError(error: unknown): Error {
  if (error instanceof Error && error.message === sourceText("error.voice.speech.timedOut")) return error;
  if (error instanceof HostFailure && error.category === "runtime-unavailable")
    return new Error(sourceText("error.voice.speech.runtimeUnavailable"));
  return new Error(sourceText("error.voice.speech.failed"));
}
