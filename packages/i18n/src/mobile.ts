import type { TranslatedLocale } from "./locale";
import { createTranslatorCache, type MessageParams, type Translate } from "./message";
import { type AppMobileMessages, enMobile } from "./messages/en/mobile";
import { mobileCatalog } from "./mobile-catalogs";

export { type AppLanguage, DEFAULT_APP_LANGUAGE, isAppLanguage } from "@openbot/contracts/app-language";
export { type AppFormat, createFormat, formatUpdatedAt } from "./format";
export { LANGUAGE_NAMES } from "./language-names";
export { formatLocale, localeDirection, resolveLocale, type TranslatedLocale } from "./locale";
export { mcpLabel } from "./mcp-label";
export { MESSAGING_STATUS_LABELS, messagingNoticeDefaults } from "./messaging-status";
export { localizeSourceText } from "./source-languages";
export { sourceText } from "./source-text";
export type { AppMobileMessages };

export type MobileTranslate = Translate<AppMobileMessages>;

export type MobileTextKey = {
  [Key in keyof AppMobileMessages]: Record<never, never> extends MessageParams<AppMobileMessages[Key]> ? Key : never;
}[keyof AppMobileMessages];

export const mobileTranslateFor: (locale: TranslatedLocale) => MobileTranslate = createTranslatorCache(
  enMobile,
  mobileCatalog,
);
