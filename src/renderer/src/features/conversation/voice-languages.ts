import {
  AUTOMATIC_VOICE_LANGUAGE,
  multilingualVoiceModelId,
  type OpenBotDesktopApi,
  PREFERRED_VOICE_LANGUAGES_LIMIT,
  type VoiceModelStatus,
  type VoiceSettings,
  voiceAutoUpdateEnabled,
  type WhisperLanguage,
} from "@openbot/contracts/ipc";
import { liveVoiceLanguages } from "@openbot/contracts/team-protocol/live-voice-v1";
import { geminiLiveLanguages as geminiLiveLanguagesFor } from "@openbot/team-client/gemini-live-languages";
import { toast } from "@openbot/ui";
import { currentText } from "@openbot/ui/text";
import { shownVoiceLanguage } from "../settings/voice-model-catalog";
import { announceVoiceSettings } from "../settings/voice-settings-channel";

export const systemLocales = (): string[] => [currentText().format.locale, ...navigator.languages];

export const geminiLiveLanguages = (languages: readonly string[]): string[] =>
  geminiLiveLanguagesFor(languages, systemLocales());

function chosenDictationLanguage(settings: VoiceSettings, serverDictates: boolean) {
  const shown = shownVoiceLanguage(settings, serverDictates);
  const englishOnlyModel = shown === "en" && settings.language !== "en";
  const languageSelectedModel =
    settings.language !== AUTOMATIC_VOICE_LANGUAGE &&
    settings.modelId === multilingualVoiceModelId([settings.language]);
  const modelLanguage = shown === AUTOMATIC_VOICE_LANGUAGE || englishOnlyModel ? null : shown;
  return languageSelectedModel ? settings.language : modelLanguage;
}

export const automaticWithoutPreferredLanguages = (settings: VoiceSettings, serverDictates: boolean): boolean =>
  liveVoiceLanguages(chosenDictationLanguage(settings, serverDictates), null, systemLocales()).length === 0;

export async function savedVoiceLanguages(
  voice: Pick<OpenBotDesktopApi["voice"], "getSettings" | "getServer">,
): Promise<string[]> {
  try {
    const [settings, server] = await Promise.all([voice.getSettings(), voice.getServer()]);
    const spoken = chosenDictationLanguage(settings, server?.routes.dictation === true);
    return liveVoiceLanguages(spoken, settings.preferredLanguages, systemLocales());
  } catch {
    return [];
  }
}

export function withSpokenLanguage(
  language: WhisperLanguage,
  known: readonly WhisperLanguage[] | null,
): WhisperLanguage[] {
  return [...new Set<WhisperLanguage>([language, ...(known ?? ["en"])])].slice(0, PREFERRED_VOICE_LANGUAGES_LIMIT);
}

export function tinyAsrInstalled(
  settings: VoiceSettings,
  phase: VoiceModelStatus["phase"] | undefined,
  serverDictates: boolean,
): boolean {
  return settings.modelId === "tinyasr" && !serverDictates && (phase === "ready" || phase === "downloading");
}

export async function saveSpokenLanguage(
  voice: Pick<
    OpenBotDesktopApi["voice"],
    "getSettings" | "setSettings" | "getServer" | "getModelStatus" | "downloadModel"
  >,
  spoken: WhisperLanguage,
): Promise<void> {
  const [settings, server, before] = await Promise.all([
    voice.getSettings(),
    voice.getServer(),
    voice.getModelStatus(),
  ]);
  const { modelId, language, preferredLanguages, autoUpdateModel } = settings;
  await voice.setSettings({
    modelId,
    language,
    preferredLanguages: withSpokenLanguage(spoken, preferredLanguages),
    ...(autoUpdateModel === false ? { autoUpdateModel: false } : {}),
  });
  announceVoiceSettings();
  if (!voiceAutoUpdateEnabled(settings) || !tinyAsrInstalled(settings, before.phase, server?.routes.dictation === true))
    return;
  const { t, errorMessage } = currentText();
  const downloadFailed = (error: unknown) => toast.error(errorMessage(error, t("settings.voice.downloadFailed")));
  try {
    const status = await voice.getModelStatus();
    if (status.modelId !== "tinyasr" || status.phase !== "missing") return;
    const downloaded = await voice.downloadModel({ modelId: "tinyasr" });
    if (downloaded.phase === "error") downloadFailed(downloaded.message);
  } catch (error) {
    downloadFailed(error);
  }
}
