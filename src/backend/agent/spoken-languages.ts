import { TRADITIONAL_CHINESE } from "@openbot/contracts/team-protocol/gemini-live-voice-v1";

const LANGUAGE_NAMES = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

const GOOGLE_LANGUAGE_TAGS = new Map(
  (
    "af-ZA am-ET ar-EG hy-AM as-IN az-AZ be-BY bn-BD bs-BA bg-BG my-MM yue-Hant-HK ca-ES ceb km-KH hr-HR " +
    "cs-CZ da-DK nl-NL en-US et-EE fa-IR fil-PH fi-FI fr-FR gl-ES ka-GE de-DE el-GR gu-IN ha-NG he-IL hi-IN " +
    "hu-HU is-IS id-ID it-IT ja-JP jv-ID kea-CV kn-IN kk-KZ ko-KR ky-KG lv-LV ln-CD lt-LT mk-MK ms-MY ml-IN " +
    "mt-MT cmn-Hans-CN mr-IN mn-MN ne-NP nb-NO or-IN pl-PL pt-BR pa-IN ro-RO ru-RU sr-RS sd-Arab-IN sk-SK " +
    "sl-SI es-419 sw-KE sv-SE tg-TJ te-IN th-TH tr-TR uk-UA uz-UZ vi-VN"
  )
    .split(" ")
    .map((tag) => [tag.split("-")[0], tag]),
).set(TRADITIONAL_CHINESE, TRADITIONAL_CHINESE);
const GOOGLE_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  iw: "he",
  jw: "jv",
  nn: "nb",
  no: "nb",
  tl: "fil",
  zh: "cmn",
};
const GOOGLE_SPEECH_CODES: Readonly<Record<string, string | null>> = {
  cmn: "zh-Hans",
  en: null,
  jv: null,
  kea: null,
  ln: null,
  pt: "pt-BR",
  yue: null,
};

const languageNames = (languages: readonly string[] | undefined) =>
  (languages ?? []).flatMap((language) => LANGUAGE_NAMES.of(language) ?? []);

export function spokenLanguagesInstruction(languages: readonly string[] | undefined): string {
  const names = [...new Set(languageNames(languages))];
  if (names.length === 0) return "";
  return (
    ` The user's languages, most used first: ${names.join(", ")}. ` +
    "Take short or unclear speech as one of these languages. " +
    "If the user clearly speaks a different language, follow it."
  );
}

export function googleLanguageTags(languages: readonly string[] | undefined): string[] {
  const tags = (languages ?? []).map((language) =>
    GOOGLE_LANGUAGE_TAGS.get(GOOGLE_LANGUAGE_NAMES[language] ?? language),
  );
  return tags.includes(undefined) ? [] : [...new Set(tags.flatMap((tag) => tag ?? []))];
}

export function googleSpeechLanguage(languages: readonly string[] | undefined): string | null {
  const first = languages?.[0];
  if (first === undefined || googleLanguageTags(languages).length === 0) return null;
  const language = GOOGLE_LANGUAGE_NAMES[first] ?? first;
  const code = GOOGLE_SPEECH_CODES[language];
  return code === undefined ? language : code;
}
