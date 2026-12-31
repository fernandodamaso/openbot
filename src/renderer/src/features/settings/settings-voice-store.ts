import {
  AUTOMATIC_VOICE_LANGUAGE,
  type CodexLiveModel,
  type CodexLiveVoice,
  type DictationKeyProvider,
  ELEVENLABS_VOICE_MODEL_ID,
  type ElevenLabsSpeechVoice,
  isSpeechLanguage,
  LOCAL_SERVER_ID,
  PREFERRED_VOICE_LANGUAGES_LIMIT,
  SPEECH_MODEL_ID,
  type SpeechKeyProvider,
  type SpeechModelId,
  type SpeechModelStatus,
  type SpeechSettings,
  type SpeechVoice,
  type VoiceLanguage,
  type VoiceModelId,
  type VoiceModelStatus,
  type VoiceServerConnection,
  type VoiceServerInput,
  type VoiceServerSettings,
  type VoiceSettings,
  type VoiceTurnPause,
  type WhisperLanguage,
  type XaiSpeechVoice,
} from "@openbot/contracts/ipc";
import { TINYASR_DEFAULT_PACK_ID, tinyAsrPackForLanguage } from "@openbot/contracts/tinyasr-models";
import { toast } from "@openbot/ui";
import { currentText } from "@openbot/ui/text";
import { createEffect, createStore } from "solid-js";
import { desktopAnalytics } from "../../analytics";
import { automaticWithoutPreferredLanguages, tinyAsrInstalled } from "../conversation/voice-languages";
import { readAloud, stopSpeech } from "../speech/speech-playback";
import { changeSpeechSpeed, speechSpeed, updateSpeechSettings } from "../speech/speech-speed";
import { voicePort } from "./voice-port";
import { onVoiceSettingsAnnounced } from "./voice-settings-channel";

interface SettingsVoiceState {
  statuses: Record<VoiceModelId, VoiceModelStatus | null>;
  tinyAsrPacks: string[];
  settings: VoiceSettings | null;
  speech: { status: SpeechModelStatus | null; settings: SpeechSettings | null; listening: boolean };
  server: VoiceServerSettings | null;
  geminiLiveKey: boolean | null;
}

const EMPTY_STATUSES: SettingsVoiceState["statuses"] = {
  tinyasr: null,
  "parakeet-tdt-0.6b-v3": null,
  "parakeet-unified-en-0.6b": null,
  "bark-3.0-plus": null,
  "whisper-turbo": null,
  "cohere-transcribe-03-2026": null,
  "parakeet-ultra": null,
  "qwen3-asr-0.6b": null,
  "sense-voice-small": null,
  "zipformer-thai": null,
  "lomasub-open": null,
  [ELEVENLABS_VOICE_MODEL_ID]: null,
  "groq-whisper-large-v3-turbo": null,
  "groq-whisper-large-v3": null,
};

type FailureKey =
  | "settings.voice.loadFailed"
  | "settings.voice.saveFailed"
  | "settings.voice.downloadFailed"
  | "settings.voice.cancelFailed"
  | "settings.voice.removeFailed"
  | "settings.voice.apiKey.saveFailed"
  | "settings.voice.apiKey.removeFailed"
  | "settings.voice.speech.listenFailed"
  | "settings.voice.server.saveFailed"
  | "settings.voice.server.removeFailed";

export function createSettingsVoiceStore(active: () => boolean, hasLocalServer: () => boolean) {
  const [state, setState] = createStore<SettingsVoiceState>({
    statuses: { ...EMPTY_STATUSES },
    tinyAsrPacks: [],
    settings: null,
    speech: { status: null, settings: null, listening: false },
    server: null,
    geminiLiveKey: null,
  });
  let serverRevision = 0;
  let settingsRevision = 0;
  const setServer = (server: VoiceServerSettings | null) => {
    serverRevision += 1;
    setState((draft) => {
      draft.server = server;
    });
  };
  const setTinyAsrPacks = (packs: string[]) =>
    setState((draft) => {
      draft.tinyAsrPacks = packs;
    });
  const refreshTinyAsrPacks = () => {
    void voicePort()
      .voice.getTinyAsrPacks()
      .then(setTinyAsrPacks, () => undefined);
  };
  const setStatus = (status: VoiceModelStatus) => {
    setState((draft) => {
      draft.statuses[status.modelId] = status;
    });
    if (status.modelId === "tinyasr" && status.phase !== "downloading") refreshTinyAsrPacks();
  };

  const setSpeechStatus = (status: SpeechModelStatus) => {
    const chosen = state.speech.settings?.modelId;
    if (chosen && status.modelId !== chosen) return;
    setState((draft) => {
      draft.speech.status = status;
    });
  };

  createEffect(active, (isActive) => {
    if (!isActive) return;
    const voice = voicePort().voice;
    const revision = serverRevision;
    const loadedRevision = settingsRevision;
    let closed = false;
    const stopModel = voice.onModelStatus(setStatus);
    const stopSpeechModel = voice.onSpeechModelStatus(setSpeechStatus);
    const stopServer = voice.onServerSettings(setServer);
    const stopSettings = onVoiceSettingsAnnounced(() => {
      const generation = ++settingsRevision;
      void voice
        .getSettings()
        .then((settings) => {
          if (closed || generation !== settingsRevision) return;
          setState((draft) => {
            draft.settings = settings;
          });
        })
        .catch((error: unknown) => {
          if (!closed) fail(error, "settings.voice.loadFailed");
        });
    });
    void Promise.all([
      voice.getModelStatuses(),
      voice.getTinyAsrPacks(),
      voice.getSettings(),
      voice.getSpeechModelStatus(),
      voice.getSpeechSettings(),
      voice.getServer(),
    ])
      .then(([statuses, tinyAsrPacks, settings, speechStatus, speechSettings, server]) => {
        if (closed) return;
        for (const status of statuses) setStatus(status);
        setState((draft) => {
          draft.tinyAsrPacks = tinyAsrPacks;
          if (loadedRevision === settingsRevision) draft.settings = settings;
          draft.speech.status = speechStatus;
          draft.speech.settings = speechSettings;
          if (revision === serverRevision) draft.server = server;
        });
      })
      .catch((error: unknown) => {
        if (!closed) fail(error, "settings.voice.loadFailed");
      });
    return () => {
      closed = true;
      stopModel();
      stopSpeechModel();
      stopServer();
      stopSettings();
    };
  });

  createEffect(
    () => active() && hasLocalServer(),
    (load) => {
      setState((draft) => {
        draft.geminiLiveKey = null;
      });
      if (!load) return;
      let closed = false;
      voicePort()
        .voice.getGeminiLiveStatus(LOCAL_SERVER_ID)
        .then(
          (status) => {
            if (closed) return;
            setState((draft) => {
              draft.geminiLiveKey = status.available;
            });
          },
          () => undefined,
        );
      return () => {
        closed = true;
      };
    },
  );

  function fail(error: unknown, fallback: FailureKey): void {
    const { t, errorMessage } = currentText();
    toast.error(errorMessage(error, t(fallback)), {
      report: { operation: "settings", source: "system", cause_code: "unknown" },
    });
  }

  function download(modelId: VoiceModelId): void {
    void voicePort()
      .voice.downloadModel({ modelId })
      .then(setStatus)
      .catch((error: unknown) => fail(error, "settings.voice.downloadFailed"));
  }

  function cancel(modelId: VoiceModelId): void {
    void voicePort()
      .voice.cancelModelDownload({ modelId })
      .then(setStatus)
      .catch((error: unknown) => fail(error, "settings.voice.cancelFailed"));
  }

  function remove(modelId: VoiceModelId): void {
    void voicePort()
      .voice.removeModel({ modelId })
      .then(setStatus)
      .catch((error: unknown) => fail(error, "settings.voice.removeFailed"));
  }

  let saveGeneration = 0;

  function canBeAutomatic(): boolean {
    const saved = state.settings;
    return saved !== null && automaticWithoutPreferredLanguages(saved, state.server?.routes.dictation === true);
  }

  function save(patch: Partial<VoiceSettings>): void {
    const current = state.settings;
    if (!current) return;
    const keepTinyAsrReady = tinyAsrInstalled(
      current,
      state.statuses.tinyasr?.phase,
      state.server?.routes.dictation === true,
    );
    const merged = { ...current, ...patch };
    const next: VoiceSettings = {
      modelId: merged.modelId,
      language: merged.language,
      preferredLanguages: merged.preferredLanguages ? [...merged.preferredLanguages] : null,
    };
    settingsRevision += 1;
    const generation = ++saveGeneration;
    setState((draft) => {
      draft.settings = next;
    });
    void voicePort()
      .voice.setSettings(next)
      .then((saved) => {
        if (generation !== saveGeneration) return;
        setState((draft) => {
          draft.settings = saved;
        });
        if (
          keepTinyAsrReady &&
          saved.modelId === "tinyasr" &&
          (patch.preferredLanguages !== undefined || patch.language !== undefined)
        ) {
          void voicePort()
            .voice.getModelStatus()
            .then((status) => {
              setStatus(status);
              if (generation === saveGeneration && status.modelId === "tinyasr" && status.phase === "missing")
                download("tinyasr");
            })
            .catch(() => undefined);
        }
      })
      .catch((error: unknown) => {
        if (generation === saveGeneration)
          setState((draft) => {
            draft.settings = current;
          });
        fail(error, "settings.voice.saveFailed");
      });
  }

  function downloadTinyAsrLanguage(language: WhisperLanguage, chosen: readonly WhisperLanguage[]): void {
    const current = state.settings;
    if (!current) return;
    const pack = tinyAsrPackForLanguage(language);
    const nextLanguages = chosen.includes(language)
      ? [...chosen]
      : [...chosen, language].slice(0, PREFERRED_VOICE_LANGUAGES_LIMIT);
    const next: VoiceSettings = {
      modelId: current.modelId,
      language: current.language,
      preferredLanguages: nextLanguages.length > 0 ? nextLanguages : null,
    };
    settingsRevision += 1;
    const generation = ++saveGeneration;
    setState((draft) => {
      draft.settings = next;
    });
    void voicePort()
      .voice.setSettings(next)
      .then((saved) => {
        if (generation !== saveGeneration) return;
        setState((draft) => {
          draft.settings = saved;
        });
        return voicePort()
          .voice.downloadModel({ modelId: "tinyasr" })
          .then((status) => {
            setStatus(status);
            if (pack) {
              desktopAnalytics.track("voice_pack_action", {
                action: "download",
                pack_id: pack.id,
                result: status.phase === "ready" ? "succeeded" : "failed",
                language_count: nextLanguages.length,
              });
            }
          })
          .catch((error: unknown) => {
            if (pack) {
              desktopAnalytics.track("voice_pack_action", {
                action: "download",
                pack_id: pack.id,
                result: "failed",
                language_count: nextLanguages.length,
              });
            }
            fail(error, "settings.voice.downloadFailed");
          });
      })
      .catch((error: unknown) => {
        if (pack) {
          desktopAnalytics.track("voice_pack_action", {
            action: "download",
            pack_id: pack.id,
            result: "failed",
            language_count: nextLanguages.length,
          });
        }
        if (generation === saveGeneration)
          setState((draft) => {
            draft.settings = current;
          });
        fail(error, "settings.voice.saveFailed");
      });
  }

  function removeTinyAsrLanguage(language: WhisperLanguage, chosen: readonly WhisperLanguage[]): void {
    const current = state.settings;
    const pack = tinyAsrPackForLanguage(language);
    if (!current || !pack || pack.id === TINYASR_DEFAULT_PACK_ID) return;
    const remaining = chosen.filter((entry) => !pack.languages.includes(entry));
    const nextLanguages: WhisperLanguage[] = remaining.length === 0 && !canBeAutomatic() ? ["en"] : remaining;
    const nextLanguage =
      current.language !== AUTOMATIC_VOICE_LANGUAGE && pack.languages.includes(current.language)
        ? AUTOMATIC_VOICE_LANGUAGE
        : current.language;
    const next: VoiceSettings = {
      modelId: current.modelId,
      language: nextLanguage,
      preferredLanguages: nextLanguages.length > 0 ? nextLanguages : null,
    };
    settingsRevision += 1;
    const generation = ++saveGeneration;
    setState((draft) => {
      draft.settings = next;
    });
    void voicePort()
      .voice.removeTinyAsrPack({ packId: pack.id })
      .then((packs) => {
        setTinyAsrPacks(packs);
        if (generation !== saveGeneration) return voicePort().voice.getModelStatus().then(setStatus);
        return voicePort()
          .voice.setSettings(next)
          .then((saved) => {
            if (generation === saveGeneration) {
              setState((draft) => {
                draft.settings = saved;
              });
            }
            desktopAnalytics.track("voice_pack_action", {
              action: "remove",
              pack_id: pack.id,
              result: "succeeded",
              language_count: nextLanguages.length,
            });
            return voicePort().voice.getModelStatus().then(setStatus);
          });
      })
      .catch((error: unknown) => {
        desktopAnalytics.track("voice_pack_action", {
          action: "remove",
          pack_id: pack.id,
          result: "failed",
          language_count: nextLanguages.length,
        });
        if (generation === saveGeneration)
          setState((draft) => {
            draft.settings = current;
          });
        fail(error, "settings.voice.removeFailed");
      });
  }

  function downloadSpeech(): void {
    const analytics = desktopAnalytics.scope();
    const startedAt = performance.now();
    const track = (phase: SpeechModelStatus["phase"]) =>
      analytics.track("speech_model_action", {
        action: "download",
        entry_point: "settings",
        result: phase === "ready" ? "succeeded" : "failed",
        duration_ms: Math.max(0, Math.round(performance.now() - startedAt)),
        ...(phase === "ready" ? {} : { failure_code: phase === "missing" ? "cancelled" : "download_failed" }),
      });
    void voicePort()
      .voice.downloadSpeechModel()
      .then((status) => {
        track(status.phase);
        setSpeechStatus(status);
      })
      .catch((error: unknown) => {
        track("error");
        fail(error, "settings.voice.downloadFailed");
      });
  }

  function cancelSpeech(): void {
    void voicePort()
      .voice.cancelSpeechModelDownload()
      .then(setSpeechStatus)
      .catch((error: unknown) => fail(error, "settings.voice.cancelFailed"));
  }

  function removeSpeech(): void {
    void voicePort()
      .voice.removeSpeechModel()
      .then(setSpeechStatus)
      .catch((error: unknown) => fail(error, "settings.voice.removeFailed"));
  }

  function saveSpeech(patch: Partial<SpeechSettings>): Promise<boolean> {
    const current = state.speech.settings;
    if (!current) return Promise.resolve(false);
    const next = { ...current, ...patch };
    setState((draft) => {
      draft.speech.settings = next;
    });
    return updateSpeechSettings(voicePort().voice, patch)
      .then((saved) => {
        setState((draft) => {
          draft.speech.settings = saved;
        });
        return true;
      })
      .catch((error: unknown) => {
        setState((draft) => {
          draft.speech.settings = current;
        });
        fail(error, "settings.voice.saveFailed");
        return false;
      });
  }

  function saveServer(input: VoiceServerInput | null): Promise<boolean> {
    const spoke = state.server?.routes.speech === true;
    return voicePort()
      .voice.setServer({ server: input })
      .then((server) => {
        setServer(server);
        if (!spoke && server?.routes.speech && state.speech.settings?.readReplies === false) setReadReplies(true);
        if (spoke && !server?.routes.speech && state.speech.settings?.readReplies && supertonicMissing())
          downloadSpeech();
        return true;
      })
      .catch((error: unknown) => {
        fail(error, input ? "settings.voice.server.saveFailed" : "settings.voice.server.removeFailed");
        return false;
      });
  }

  function useModel(modelId: VoiceModelId): void {
    save({ modelId });
    const server = state.server;
    if (server?.routes.dictation)
      void saveServer({ address: server.address, apiKey: null, routes: { ...server.routes, dictation: false } });
  }

  function setCodexLive(codexLive: boolean): void {
    void saveSpeech(codexLive ? { codexLive, geminiLive: false } : { codexLive });
  }

  function setGeminiLive(geminiLive: boolean): void {
    void saveSpeech(geminiLive ? { geminiLive, codexLive: false } : { geminiLive });
  }

  function saveApiKey<Status>(
    key: string | null,
    request: Promise<Status>,
    apply: (status: Status) => void,
  ): Promise<boolean> {
    return request
      .then((status) => {
        apply(status);
        return true;
      })
      .catch((error: unknown) => {
        fail(error, key === null ? "settings.voice.apiKey.removeFailed" : "settings.voice.apiKey.saveFailed");
        return false;
      });
  }

  function setGeminiLiveKey(key: string | null): Promise<boolean> {
    return saveApiKey(key, voicePort().voice.setGeminiLiveKey({ key }, LOCAL_SERVER_ID), (status) => {
      setState((draft) => {
        draft.geminiLiveKey = status.available;
      });
    });
  }

  function setCodexLiveVoice(codexLiveVoice: CodexLiveVoice | null): void {
    void saveSpeech({ codexLiveVoice });
  }

  function setCodexLiveModel(codexLiveModel: CodexLiveModel | null): void {
    void saveSpeech({ codexLiveModel });
  }

  function setTurnPause(turnPauseMs: VoiceTurnPause): void {
    void saveSpeech({ turnPauseMs });
  }

  function supertonicMissing(): boolean {
    const phase = state.speech.status?.phase;
    return state.speech.settings?.modelId === SPEECH_MODEL_ID && (phase === "missing" || phase === "error");
  }

  function setSpeechModel(modelId: SpeechModelId): void {
    void saveSpeech({ modelId }).then((saved) => {
      if (!saved) return;
      void voicePort()
        .voice.getSpeechModelStatus()
        .then((status) => {
          setSpeechStatus(status);
          if (state.speech.settings?.readReplies && !state.server?.routes.speech && supertonicMissing())
            downloadSpeech();
        })
        .catch((error: unknown) => fail(error, "settings.voice.loadFailed"));
    });
  }

  function setSpeechApiKey(provider: SpeechKeyProvider, key: string | null): Promise<boolean> {
    return saveApiKey(key, voicePort().voice.setSpeechApiKey({ provider, key }), setSpeechStatus);
  }

  function setDictationApiKey(provider: DictationKeyProvider, key: string | null): Promise<boolean> {
    return saveApiKey(key, voicePort().voice.setApiKey({ provider, key }), setStatus);
  }

  function setReadReplies(readReplies: boolean): void {
    void saveSpeech({ readReplies }).then((saved) => {
      desktopAnalytics.track("speech_settings_action", {
        action: readReplies ? "read_replies_on" : "read_replies_off",
        result: saved ? "succeeded" : "failed",
        ...(saved ? {} : { failure_code: "update_failed" }),
      });
      if (state.server?.routes.speech) return;
      if (saved && readReplies && supertonicMissing()) downloadSpeech();
    });
  }

  async function listen(sample: string): Promise<void> {
    if (state.speech.listening) {
      stopSpeech();
      return;
    }
    const locale = currentText().locale();
    setState((draft) => {
      draft.speech.listening = true;
    });
    try {
      await readAloud(sample, isSpeechLanguage(locale) ? locale : "en");
    } catch (error) {
      fail(error, "settings.voice.speech.listenFailed");
    } finally {
      setState((draft) => {
        draft.speech.listening = false;
      });
    }
  }

  return {
    state,
    download,
    cancel,
    remove,
    useModel,
    setLanguage: (language: VoiceLanguage) => save({ language }),
    useModelForLanguage: (modelId: VoiceModelId, language: VoiceLanguage) => save({ modelId, language }),
    canBeAutomatic,
    languagesAreAutomatic: () => canBeAutomatic() && !state.settings?.preferredLanguages,
    setPreferredLanguages: (languages: WhisperLanguage[]) =>
      save({ preferredLanguages: languages.length > 0 ? languages : null }),
    downloadTinyAsrLanguage,
    removeTinyAsrLanguage,
    downloadSpeech,
    cancelSpeech,
    removeSpeech,
    setSpeechModel,
    saveSpeechApiKey: (provider: SpeechKeyProvider, key: string) => setSpeechApiKey(provider, key),
    removeSpeechApiKey: (provider: SpeechKeyProvider) => setSpeechApiKey(provider, null),
    saveDictationApiKey: (provider: DictationKeyProvider, key: string) => setDictationApiKey(provider, key),
    removeDictationApiKey: (provider: DictationKeyProvider) => setDictationApiKey(provider, null),
    setElevenLabsVoice: (elevenLabsVoice: ElevenLabsSpeechVoice) => void saveSpeech({ elevenLabsVoice }),
    setXaiVoice: (xaiVoice: XaiSpeechVoice) => void saveSpeech({ xaiVoice }),
    setReadReplies,
    setCodexLive,
    setCodexLiveVoice,
    setCodexLiveModel,
    setGeminiLive,
    saveGeminiLiveKey: (key: string) => setGeminiLiveKey(key),
    removeGeminiLiveKey: () => setGeminiLiveKey(null),
    setSmartTurn: (smartTurn: boolean) => void saveSpeech({ smartTurn }),
    setTurnPause,
    setSpeechVoice: (voice: SpeechVoice) =>
      void saveSpeech({ voice }).then((saved) =>
        desktopAnalytics.track("speech_settings_action", {
          action: "voice_changed",
          result: saved ? "succeeded" : "failed",
          voice,
          ...(saved ? {} : { failure_code: "update_failed" }),
        }),
      ),
    speechSpeed,
    setSpeechSpeed: changeSpeechSpeed,
    listen,
    probeServer: (connection: VoiceServerConnection) => voicePort().voice.probeServer(connection),
    saveServer,
  };
}

export type SettingsVoiceStore = ReturnType<typeof createSettingsVoiceStore>;
