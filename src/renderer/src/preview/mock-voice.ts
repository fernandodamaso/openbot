import {
  AUTOMATIC_VOICE_LANGUAGE,
  cloudSpeechModel,
  DEFAULT_SPEECH_SETTINGS,
  DEFAULT_VOICE_SETTINGS,
  type DictationKeyProvider,
  ELEVENLABS_VOICE_MODEL_ID,
  isLocalSpeechModelId,
  isLocalVoiceModelId,
  LOCAL_SPEECH_MODEL_IDS,
  type LocalSpeechModelId,
  type OpenBotDesktopApi,
  POKKA_MINI_SPEECH_MODEL_ID,
  type SpeechDefaults,
  type SpeechKeyProvider,
  type SpeechModelStatus,
  type SpeechSettings,
  VOICE_MODEL_IDS,
  VOICE_MODELS,
  type VoiceLiveEvent,
  type VoiceModelId,
  type VoiceModelStatus,
  type VoiceServerModels,
  type VoiceServerProbe,
  type VoiceServerSettings,
  type VoiceSettings,
  type VoiceStreamTranscript,
} from "@openbot/contracts/ipc";
import { TINYASR_DEFAULT_PACK_ID, tinyAsrPacksForLanguages } from "@openbot/contracts/tinyasr-models";
import { sourceText } from "@openbot/i18n/source";
import { clone, type Listener, type MockRuntime } from "./mock-support";

export interface MockVoiceOptions {
  voiceModelsReady?: readonly VoiceModelId[];
  voiceSettings?: VoiceSettings;
  speechModelReady?: boolean;
  speechSettings?: SpeechSettings;
}

const MOCK_SERVER_MODELS: VoiceServerModels = {
  transcription: ["Systran/faster-whisper-large-v3", "Systran/faster-distil-whisper-small.en"],
  speech: ["speaches-ai/Kokoro-82M-v1.0-ONNX"],
  other: [],
  voices: ["af_heart", "af_sky", "am_adam", "bm_george"],
};

const MOCK_SPEECH_ONLY_MODELS: VoiceServerModels = {
  transcription: [],
  speech: ["kokoro"],
  other: [],
  voices: ["af_heart", "af_bella", "am_michael", "bf_emma"],
};

function probeMockServer(address: string, apiKey: string | null): VoiceServerProbe {
  const url = new URL(address);
  if (url.hostname.includes("offline"))
    return { ok: false, field: "address", message: `OpenBot could not connect to ${url.host}.` };
  if (apiKey === "wrong") return { ok: false, field: "apiKey", message: `${url.host} refused the API key.` };
  return { ok: true, models: clone(url.port === "8880" ? MOCK_SPEECH_ONLY_MODELS : MOCK_SERVER_MODELS) };
}

const MOCK_SPEECH_SAMPLE_RATE = 44_100;

export function createMockVoice(options: MockVoiceOptions, { emit, schedule }: MockRuntime) {
  const ready = new Set(options.voiceModelsReady ?? ["tinyasr", "parakeet-ultra", "parakeet-tdt-0.6b-v3"]);
  let settings: VoiceSettings = clone(options.voiceSettings ?? DEFAULT_VOICE_SETTINGS);
  let saved = options.voiceSettings !== undefined;
  const requiredTinyAsrPackIds = () => {
    const languages = [
      "en",
      ...(settings.preferredLanguages ?? []),
      ...(settings.language !== AUTOMATIC_VOICE_LANGUAGE ? [settings.language] : []),
    ];
    return tinyAsrPacksForLanguages(languages).map((pack) => pack.id);
  };
  const tinyAsrPacks = new Set<string>(ready.has("tinyasr") ? requiredTinyAsrPackIds() : []);
  const syncTinyAsrPacks = () => {
    for (const packId of requiredTinyAsrPackIds()) tinyAsrPacks.add(packId);
  };
  const statuses = new Map<VoiceModelId, VoiceModelStatus>(
    VOICE_MODEL_IDS.map((modelId) => [
      modelId,
      ready.has(modelId)
        ? { modelId, phase: "ready", progress: 100, message: null }
        : { modelId, phase: "missing", progress: null, message: null },
    ]),
  );
  const listeners = new Set<Listener<VoiceModelStatus>>();
  const transcriptListeners = new Set<Listener<VoiceStreamTranscript>>();
  const transfers = new Map<VoiceModelId, { settle: (status: VoiceModelStatus) => void }>();
  const speechDefaults: SpeechDefaults = {
    modelId: POKKA_MINI_SPEECH_MODEL_ID,
    recommendedModelId: POKKA_MINI_SPEECH_MODEL_ID,
  };
  let speechSettings: SpeechSettings = clone(
    options.speechSettings ?? { ...DEFAULT_SPEECH_SETTINGS, modelId: speechDefaults.modelId },
  );
  const localSpeechStatuses = new Map<LocalSpeechModelId, SpeechModelStatus>(
    LOCAL_SPEECH_MODEL_IDS.map((modelId) => [
      modelId,
      options.speechModelReady && modelId === speechSettings.modelId
        ? { modelId, phase: "ready", progress: 100, message: null }
        : { modelId, phase: "missing", progress: null, message: null },
    ]),
  );
  const speechListeners = new Set<Listener<SpeechModelStatus>>();
  const localSpeechListeners = new Set<Listener<SpeechModelStatus>>();
  const speechTransfers = new Map<LocalSpeechModelId, { settle: (status: SpeechModelStatus) => void }>();
  let server: VoiceServerSettings | null = null;
  const serverListeners = new Set<Listener<VoiceServerSettings | null>>();
  const liveListeners = new Set<Listener<VoiceLiveEvent>>();
  const liveAnswerers = new Map<string, RTCPeerConnection>();
  let geminiKeySaved = false;
  let xaiKeySaved = false;
  const keySaved = (provider: SpeechKeyProvider) =>
    provider === "xai" ? xaiKeySaved : ready.has(ELEVENLABS_VOICE_MODEL_ID);
  const speechStatus = (): SpeechModelStatus => {
    const { modelId } = speechSettings;
    const cloud = cloudSpeechModel(modelId);
    if (!cloud) {
      const localId = isLocalSpeechModelId(modelId) ? modelId : LOCAL_SPEECH_MODEL_IDS[0];
      return clone(
        localSpeechStatuses.get(localId) ?? { modelId: localId, phase: "missing", progress: null, message: null },
      );
    }
    return keySaved(cloud.provider)
      ? { modelId, phase: "ready", progress: 100, message: null }
      : { modelId, phase: "missing", progress: null, message: null };
  };
  const announceSpeech = () => {
    emit(speechListeners, speechStatus());
    return speechStatus();
  };
  const setSpeechStatus = (next: SpeechModelStatus) => {
    if (isLocalSpeechModelId(next.modelId)) {
      localSpeechStatuses.set(next.modelId, next);
      emit(localSpeechListeners, clone(next));
    }
    if (speechSettings.modelId === next.modelId) emit(speechListeners, clone(next));
  };
  const localSpeechStatus = (modelId: LocalSpeechModelId): SpeechModelStatus =>
    clone(localSpeechStatuses.get(modelId) ?? { modelId, phase: "missing", progress: null, message: null });
  const downloadSpeech = (request?: { modelId: LocalSpeechModelId }) =>
    new Promise<SpeechModelStatus>((resolve) => {
      const requested = request?.modelId;
      if (!requested && !isLocalSpeechModelId(speechSettings.modelId)) return resolve(speechStatus());
      const modelId =
        requested ??
        (isLocalSpeechModelId(speechSettings.modelId) ? speechSettings.modelId : LOCAL_SPEECH_MODEL_IDS[0]);
      const current = localSpeechStatus(modelId);
      if (current.phase === "ready") return resolve(current);
      const transfer = { settle: resolve };
      speechTransfers.set(modelId, transfer);
      const advance = (progress: number) => {
        if (speechTransfers.get(modelId) !== transfer) return;
        if (progress >= 100) {
          speechTransfers.delete(modelId);
          setSpeechStatus({ modelId, phase: "ready", progress: 100, message: null });
          return resolve(localSpeechStatus(modelId));
        }
        setSpeechStatus({ modelId, phase: "downloading", progress, message: null });
        schedule(() => advance(progress + 10), 200);
      };
      advance(0);
    });
  const status = (modelId: VoiceModelId): VoiceModelStatus =>
    clone(statuses.get(modelId) ?? { modelId, phase: "missing", progress: null, message: null });
  const setStatus = (next: VoiceModelStatus) => {
    statuses.set(next.modelId, next);
    emit(listeners, next);
  };

  const download = (modelId: VoiceModelId) =>
    new Promise<VoiceModelStatus>((resolve) => {
      const current = status(modelId);
      const missingTinyAsrPack =
        modelId === "tinyasr" && requiredTinyAsrPackIds().some((packId) => !tinyAsrPacks.has(packId));
      if ((current.phase === "ready" && !missingTinyAsrPack) || !isLocalVoiceModelId(modelId)) return resolve(current);
      const transfer = { settle: resolve };
      transfers.set(modelId, transfer);
      setStatus({ modelId, phase: "downloading", progress: 0, message: null });
      const advance = (progress: number) => {
        if (transfers.get(modelId) !== transfer) return;
        if (progress >= 100) {
          transfers.delete(modelId);
          if (modelId === "tinyasr") syncTinyAsrPacks();
          setStatus({ modelId, phase: "ready", progress: 100, message: null });
          return resolve(status(modelId));
        }
        setStatus({ modelId, phase: "downloading", progress, message: null });
        schedule(() => advance(progress + 5), 200);
      };
      schedule(() => advance(5), 200);
    });

  const setDictationKey = (provider: DictationKeyProvider, key: string | null) => {
    for (const model of VOICE_MODELS) {
      if (model.kind !== "cloud" || model.provider !== provider) continue;
      if (key === null) ready.delete(model.id);
      else ready.add(model.id);
      setStatus({
        modelId: model.id,
        phase: key === null ? "missing" : "ready",
        progress: key === null ? null : 100,
        message: null,
      });
    }
  };

  const voice: OpenBotDesktopApi["voice"] = {
    getModelStatus: async () => status(settings.modelId),
    getModelStatuses: async () => VOICE_MODEL_IDS.map(status),
    prepareModel: () => download(settings.modelId),
    ensureDefaultModel: async () => {
      if (settings.modelId === "tinyasr") void download("tinyasr");
    },
    downloadModel: ({ modelId }) => download(modelId),
    cancelModelDownload: async ({ modelId }) => {
      const transfer = transfers.get(modelId);
      if (!transfer) return status(modelId);
      transfers.delete(modelId);
      setStatus({ modelId, phase: "missing", progress: null, message: null });
      transfer.settle(status(modelId));
      return status(modelId);
    },
    removeModel: async ({ modelId }) => {
      if (!isLocalVoiceModelId(modelId)) throw new Error("A cloud model has no files to remove.");
      transfers.get(modelId)?.settle({ modelId, phase: "missing", progress: null, message: null });
      transfers.delete(modelId);
      if (modelId === "tinyasr") tinyAsrPacks.clear();
      setStatus({ modelId, phase: "missing", progress: null, message: null });
      return status(modelId);
    },
    getTinyAsrPacks: async () => [...tinyAsrPacks],
    removeTinyAsrPack: async ({ packId }) => {
      if (packId !== TINYASR_DEFAULT_PACK_ID) tinyAsrPacks.delete(packId);
      return [...tinyAsrPacks];
    },
    getSettings: async () => ({ ...clone(settings), saved }),
    setSettings: async (next) => {
      settings = {
        modelId: next.modelId,
        language: next.language,
        preferredLanguages: next.preferredLanguages,
        ...(next.autoUpdateModel === false ? { autoUpdateModel: false } : {}),
      };
      saved = true;
      return clone(settings);
    },
    predictTurnEnd: async () => 0.95,
    detectSpeech: async () => true,
    transcribe: async () => ({ text: "Mock voice transcript" }),
    hasSpeech: async () => true,
    setApiKey: async ({ provider, key }) => {
      setDictationKey(provider, key);
      announceSpeech();
      const inUse = VOICE_MODELS.find((model) => model.id === settings.modelId);
      if (inUse?.kind === "cloud" && inUse.provider === provider) return status(inUse.id);
      const first = VOICE_MODELS.find((model) => model.kind === "cloud" && model.provider === provider);
      return status(first?.id ?? ELEVENLABS_VOICE_MODEL_ID);
    },
    startStream: async () => ({ streamId: crypto.randomUUID() }),
    appendStream: async ({ streamId }) => emit(transcriptListeners, { streamId, text: "Mock voice transcript" }),
    finishStream: async () => ({ text: "Mock voice transcript" }),
    cancelStream: async () => {},
    onModelStatus: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onStreamTranscript: (listener) => {
      transcriptListeners.add(listener);
      return () => transcriptListeners.delete(listener);
    },
    getSpeechSettings: async () => clone(speechSettings),
    setSpeechSettings: async (next) => {
      const changed = next.modelId !== speechSettings.modelId;
      if (changed && isLocalSpeechModelId(speechSettings.modelId)) {
        const previousId = speechSettings.modelId;
        const transfer = speechTransfers.get(previousId);
        if (transfer) {
          speechTransfers.delete(previousId);
          const cancelled: SpeechModelStatus = {
            modelId: previousId,
            phase: "missing",
            progress: null,
            message: null,
          };
          localSpeechStatuses.set(previousId, cancelled);
          emit(localSpeechListeners, clone(cancelled));
          transfer.settle(clone(cancelled));
        }
      }
      speechSettings = clone(next);
      if (changed) announceSpeech();
      return clone(speechSettings);
    },
    getSpeechDefaults: async () => clone(speechDefaults),
    getSpeechModelStatus: async () => speechStatus(),
    getSpeechModelStatuses: async () => LOCAL_SPEECH_MODEL_IDS.map(localSpeechStatus),
    setSpeechApiKey: async ({ provider, key }) => {
      if (provider === "xai") xaiKeySaved = key !== null;
      else setDictationKey("elevenlabs", key);
      return announceSpeech();
    },
    downloadSpeechModel: downloadSpeech,
    cancelSpeechModelDownload: async (request) => {
      const modelId =
        request?.modelId ?? (isLocalSpeechModelId(speechSettings.modelId) ? speechSettings.modelId : null);
      if (!modelId) return speechStatus();
      const transfer = speechTransfers.get(modelId);
      if (!transfer) return request?.modelId ? localSpeechStatus(modelId) : speechStatus();
      speechTransfers.delete(modelId);
      setSpeechStatus({ modelId, phase: "missing", progress: null, message: null });
      const next = localSpeechStatus(modelId);
      transfer.settle(next);
      return request?.modelId ? next : speechStatus();
    },
    removeSpeechModel: async (request) => {
      const modelId =
        request?.modelId ?? (isLocalSpeechModelId(speechSettings.modelId) ? speechSettings.modelId : null);
      if (!modelId) return speechStatus();
      const transfer = speechTransfers.get(modelId);
      if (transfer) {
        speechTransfers.delete(modelId);
        transfer.settle({ modelId, phase: "missing", progress: null, message: null });
      }
      setSpeechStatus({ modelId, phase: "missing", progress: null, message: null });
      return request?.modelId ? localSpeechStatus(modelId) : speechStatus();
    },
    speak: async ({ text }) => ({
      pcm: new Uint8Array(Math.min(10, Math.max(0.5, text.length / 15)) * MOCK_SPEECH_SAMPLE_RATE * 2),
      sampleRate: MOCK_SPEECH_SAMPLE_RATE,
    }),
    warmSpeech: async () => undefined,
    prepareAgent: async () => undefined,
    keepRecording: async ({ audio }) => ({
      id: `mock-voice-recording-${audio.byteLength}`,
      name: "voice.webm",
      size: audio.byteLength,
      kind: "file",
      mimeType: "audio/webm",
      previewKind: "none",
      previewUrl: null,
    }),
    onSpeechModelStatus: (listener) => {
      speechListeners.add(listener);
      return () => speechListeners.delete(listener);
    },
    onLocalSpeechModelStatus: (listener) => {
      localSpeechListeners.add(listener);
      return () => localSpeechListeners.delete(listener);
    },
    getServer: async () => clone(server),
    probeServer: ({ address, apiKey }) =>
      new Promise((resolve) => schedule(() => resolve(probeMockServer(address, apiKey)), 600)),
    setServer: async ({ server: next }) => {
      server = next && {
        address: next.address,
        hasApiKey: next.apiKey !== null || (server?.hasApiKey ?? false),
        routes: clone(next.routes),
      };
      emit(serverListeners, clone(server));
      return clone(server);
    },
    onServerSettings: (listener) => {
      serverListeners.add(listener);
      return () => serverListeners.delete(listener);
    },
    startLive: async ({ sdp }) => {
      const answerer = new RTCPeerConnection();
      await answerer.setRemoteDescription({ type: "offer", sdp });
      const answer = await answerer.createAnswer();
      await answerer.setLocalDescription(answer);
      const sessionId = crypto.randomUUID();
      liveAnswerers.set(sessionId, answerer);
      schedule(() => {
        if (!liveAnswerers.has(sessionId)) return;
        emit(liveListeners, { type: "transcript", sessionId, role: "user", text: "Mock live question", final: true });
        emit(liveListeners, {
          type: "transcript",
          sessionId,
          role: "assistant",
          text: "Mock live answer",
          final: true,
        });
      }, 1_000);
      return { sessionId, sdp: answer.sdp ?? "" };
    },
    stopLive: async ({ sessionId }) => {
      liveAnswerers.get(sessionId)?.close();
      liveAnswerers.delete(sessionId);
      return undefined;
    },
    onLiveEvent: (listener) => {
      liveListeners.add(listener);
      return () => liveListeners.delete(listener);
    },
    getGeminiLiveStatus: async () => ({ available: geminiKeySaved }),
    setGeminiLiveKey: async ({ key }) => {
      geminiKeySaved = key !== null;
      return { available: geminiKeySaved };
    },
    startGeminiLive: async () => {
      throw new Error(sourceText("error.voice.speech.providerUnreachable", { provider: "Google" }));
    },
    askGeminiLive: async () => undefined,
    stopGeminiLive: async () => undefined,
    onGeminiLiveEvent: () => () => undefined,
    startLayeredVoice: async () => {
      throw new Error(sourceText("error.voice.layered.noModel"));
    },
    askLayeredVoice: async () => undefined,
    stopLayeredVoice: async () => undefined,
    onLayeredVoiceEvent: () => () => undefined,
    onSpokenReplyEvent: () => () => undefined,
  };
  return { voice };
}
