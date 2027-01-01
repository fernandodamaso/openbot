export const APP_LANGUAGES = [
  "system",
  "en",
  "ar",
  "cs",
  "de",
  "es",
  "fr",
  "he",
  "id",
  "it",
  "ja",
  "ko",
  "nl",
  "pl",
  "pt",
  "ru",
  "th",
  "tr",
  "uz",
  "zh",
  "zh-Hant",
] as const;

export type AppLanguage = (typeof APP_LANGUAGES)[number];

export const DEFAULT_APP_LANGUAGE: AppLanguage = "system";

export interface AppLanguagePreference {
  language: AppLanguage;
}

export type SetAppLanguagePreferenceInput = AppLanguagePreference;

export function isAppLanguage(value: unknown): value is AppLanguage {
  return APP_LANGUAGES.some((language) => language === value);
}
