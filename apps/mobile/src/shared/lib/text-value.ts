import {
  type AppFormat,
  createFormat,
  localizeSourceText,
  type MobileTranslate,
  mobileTranslateFor,
  type TranslatedLocale,
} from "@openbot/i18n/mobile";
import { userErrorMessage } from "@openbot/user-errors";

export interface MobileText {
  locale: TranslatedLocale;
  t: MobileTranslate;
  format: AppFormat;
  errorMessage: (error: unknown, fallback: string) => string;
  sourceText: (text: string) => string;
}

export function textFor(locale: TranslatedLocale, numbers: string = locale): MobileText {
  return {
    locale,
    t: mobileTranslateFor(locale),
    format: createFormat(locale, numbers),
    errorMessage: (error, fallback) => userErrorMessage(error, fallback, locale),
    sourceText: (text) => localizeSourceText(text, locale),
  };
}
