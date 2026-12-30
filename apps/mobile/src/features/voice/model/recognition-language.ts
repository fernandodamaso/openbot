import { TINYASR_LANGUAGES, WHISPER_LANGUAGES } from "@openbot/contracts/ipc";
import { dictationLanguageCode } from "@/features/chat/model/voice-dictation";
import { speechNative } from "./speech-native";

const QWEN3_ASR_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  ar: "Arabic",
  cs: "Czech",
  da: "Danish",
  de: "German",
  el: "Greek",
  en: "English",
  es: "Spanish",
  fa: "Persian",
  fi: "Finnish",
  fil: "Filipino",
  fr: "French",
  hi: "Hindi",
  hu: "Hungarian",
  id: "Indonesian",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
  mk: "Macedonian",
  ms: "Malay",
  nl: "Dutch",
  pl: "Polish",
  pt: "Portuguese",
  ro: "Romanian",
  ru: "Russian",
  sv: "Swedish",
  th: "Thai",
  tr: "Turkish",
  vi: "Vietnamese",
  yue: "Cantonese",
  zh: "Chinese",
};

const MODEL_LANGUAGES = {
  tinyasr: TINYASR_LANGUAGES,
  "whisper-turbo": WHISPER_LANGUAGES,
  "qwen3-asr": Object.keys(QWEN3_ASR_LANGUAGE_NAMES),
} as const satisfies Record<string, readonly string[]>;

export type LanguageModel = keyof typeof MODEL_LANGUAGES;

export const takesModelLanguage = (engine: string): engine is LanguageModel =>
  Object.hasOwn(MODEL_LANGUAGES, engine) && typeof speechNative?.setRecognizerLanguage === "function";

export function modelLanguages(model: LanguageModel): readonly string[] {
  return MODEL_LANGUAGES[model];
}

export function modelLanguage(model: LanguageModel, chosen: string): string | null {
  const code = dictationLanguageCode(chosen);
  return modelLanguages(model).includes(code) ? code : null;
}

export function setRecognizerLanguage(engine: string, chosen: string): void {
  const code = takesModelLanguage(engine) ? modelLanguage(engine, chosen) : null;
  const language = code && engine === "qwen3-asr" ? QWEN3_ASR_LANGUAGE_NAMES[code] : code;
  speechNative?.setRecognizerLanguage?.(language ?? "");
}
