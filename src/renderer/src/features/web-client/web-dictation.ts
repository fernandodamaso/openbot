import {
  DEFAULT_VOICE_MODEL_ID,
  DEFAULT_VOICE_SETTINGS,
  VOICE_AUDIO_LIMITS,
  type VoiceModelStatus,
  type VoiceServerSettings,
  type VoiceSettingsState,
  type VoiceTranscriptionInput,
  type VoiceTranscriptionResult,
} from "@openbot/contracts/ipc";
import {
  decodeVoiceTranscription,
  voiceTranscriptionPath,
} from "@openbot/contracts/team-protocol/voice-transcription-v1";
import { tinyAsrPackForLanguage } from "@openbot/contracts/tinyasr-models";
import { sourceText } from "@openbot/i18n/source";
import { bytesToBase64 } from "@openbot/team-client/base64";
import type { TeamApiRequest } from "@openbot/team-client/team-api-requests";
import { currentText } from "@openbot/ui/text";
import { createWebTinyAsrClient, webTinyAsrSupported } from "./web-tinyasr";

const HOST_DICTATES: VoiceServerSettings = {
  address: "",
  hasApiKey: false,
  routes: { dictation: true, speech: false, transcriptionModel: null, speechModel: null, voice: null },
};

const WEB_SETTINGS: VoiceSettingsState = { ...DEFAULT_VOICE_SETTINGS, saved: true };

const READY_STATUS: VoiceModelStatus = {
  modelId: DEFAULT_VOICE_MODEL_ID,
  phase: "ready",
  progress: 100,
  message: null,
};

function sentByHost(error: unknown, key: "error.voice.host.notSetUp" | "error.voice.notUnderstood"): boolean {
  return error instanceof Error && error.message === sourceText(key);
}

function browserLanguages(): string[] {
  const raw = ["en", currentText().format.locale, ...(typeof navigator !== "undefined" ? navigator.languages : [])];
  return [...new Set(raw.map((entry) => entry.trim()).filter(Boolean))];
}

function localCoversLanguages(languages: readonly string[]): boolean {
  return languages.every((language) => Boolean(tinyAsrPackForLanguage(language)));
}

function localizedLocalFailure(error: unknown, kind: "download" | "transcribe"): string {
  const { t } = currentText();
  if (kind === "transcribe") return t("error.voice.transcriptionFailed");
  const message = error instanceof Error ? error.message : "";
  if (message.includes("integrity") || message.includes("exceeded") || message.includes("incomplete"))
    return t("error.voice.downloadDamaged");
  return t("error.voice.downloadFailed");
}

export function webDictationPort(hostRequest?: () => TeamApiRequest | undefined) {
  const localClient = webTinyAsrSupported() ? createWebTinyAsrClient() : null;
  let localFailed = false;
  const listeners = new Set<(status: VoiceModelStatus) => void>();

  function emitStatus(status: VoiceModelStatus): void {
    for (const listener of listeners) listener(status);
  }

  function shouldUseLocal(languages: readonly string[]): boolean {
    if (localFailed || !localClient) return false;
    if (hostRequest?.() && !localCoversLanguages(languages)) return false;
    return true;
  }

  async function transcribeOnHost({ audio }: VoiceTranscriptionInput): Promise<VoiceTranscriptionResult> {
    const request = hostRequest?.();
    if (!request) throw new Error(currentText().t("webClient.voice.notSetUp"));
    const upload = {
      name: "dictation.wav",
      mimeType: "audio/wav",
      base64: bytesToBase64(audio),
      maxBytes: VOICE_AUDIO_LIMITS.maximumWavBytes,
    };
    const path = voiceTranscriptionPath(browserLanguages());
    try {
      return await request("POST", path, decodeVoiceTranscription, {}, upload);
    } catch (error) {
      if (sentByHost(error, "error.voice.host.notSetUp")) throw new Error(currentText().t("webClient.voice.notSetUp"));
      if (sentByHost(error, "error.voice.notUnderstood"))
        throw new Error(currentText().t("webClient.voice.notUnderstood"));
      throw error;
    }
  }

  return {
    getSettings: async () => WEB_SETTINGS,
    getServer: async () => (shouldUseLocal(browserLanguages()) ? null : HOST_DICTATES),
    onModelStatus(listener: (status: VoiceModelStatus) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async prepareModel(): Promise<VoiceModelStatus> {
      localFailed = false;
      const languages = browserLanguages();
      if (!shouldUseLocal(languages) || !localClient) return READY_STATUS;
      try {
        await localClient.prepare(languages, (progress) =>
          emitStatus({
            modelId: DEFAULT_VOICE_MODEL_ID,
            phase: progress >= 100 ? "ready" : "downloading",
            progress,
            message: null,
          }),
        );
        emitStatus(READY_STATUS);
        return READY_STATUS;
      } catch (error) {
        if (hostRequest?.()) {
          localFailed = true;
          return READY_STATUS;
        }
        const failed: VoiceModelStatus = {
          modelId: DEFAULT_VOICE_MODEL_ID,
          phase: "error",
          progress: null,
          message: localizedLocalFailure(error, "download"),
        };
        emitStatus(failed);
        return failed;
      }
    },
    async transcribe(input: VoiceTranscriptionInput): Promise<VoiceTranscriptionResult> {
      const languages = browserLanguages();
      if (shouldUseLocal(languages) && localClient) {
        try {
          const text = await localClient.transcribe(input.audio, languages, input.context);
          return { text };
        } catch (error) {
          if (!hostRequest?.()) throw new Error(localizedLocalFailure(error, "transcribe"));
          localFailed = true;
        }
      }
      return transcribeOnHost(input);
    },
    dispose() {
      localClient?.dispose();
    },
  };
}
