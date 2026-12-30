import {
  TINYASR_LID_FILE,
  TINYASR_PARA_FILE,
  TINYASR_VAD_FILE,
  type TinyAsrGzFile,
  tinyAsrCodeForLanguage,
  tinyAsrFilesForLanguages,
  tinyAsrPackForLanguage,
} from "@openbot/contracts/tinyasr-models";
import { AUTOMATIC_DICTATION_LANGUAGE, useDictationLanguage } from "@/features/settings/model/dictation-language";
import { phoneLanguageCodes } from "@/shared/lib/phone-languages";
import { useVoiceSettings } from "./voice-settings";

const PHONE_LANGUAGES_LIMIT = 3;

function chosenLanguage(): string | null {
  const chosen = useDictationLanguage.getState().value;
  return chosen !== AUTOMATIC_DICTATION_LANGUAGE && tinyAsrPackForLanguage(chosen) ? chosen : null;
}

function targetLanguages(): string[] {
  const chosen = chosenLanguage();
  const preferred =
    useVoiceSettings.getState().preferredLanguages ??
    phoneLanguageCodes()
      .filter((code) => tinyAsrPackForLanguage(code))
      .slice(0, PHONE_LANGUAGES_LIMIT);
  return ["en", ...(chosen ? [chosen] : []), ...preferred];
}

export function tinyAsrFiles(): TinyAsrGzFile[] {
  return [TINYASR_VAD_FILE, ...tinyAsrFilesForLanguages(targetLanguages(), { explicitLanguage: chosenLanguage() })];
}

export function tinyAsrRecognizerFiles(isStored: (name: string) => boolean) {
  if (!isStored(TINYASR_VAD_FILE.unpackedName) || !isStored(TINYASR_PARA_FILE.unpackedName)) return null;
  const chosen = chosenLanguage();
  const packs = new Map<string, string>();
  for (const language of chosen ? [chosen] : targetLanguages()) {
    const code = tinyAsrCodeForLanguage(language);
    const pack = tinyAsrPackForLanguage(language);
    if (code && pack && isStored(pack.unpackedName)) packs.set(code, pack.unpackedName);
  }
  if (packs.size === 0) return null;
  const detects = isStored(TINYASR_LID_FILE.unpackedName);
  const usable = detects ? [...packs] : [...packs].slice(0, 1);
  return {
    codes: usable.map(([code]) => code),
    packs: usable.map(([, pack]) => pack),
    paragraphs: TINYASR_PARA_FILE.unpackedName,
    languageDetector: TINYASR_LID_FILE.unpackedName,
    speechDetector: TINYASR_VAD_FILE.unpackedName,
  };
}
