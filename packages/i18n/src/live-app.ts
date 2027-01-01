import { localeDirection, resolveLocale, type TranslatedLocale } from "./locale";
import { createTranslate, type PartialTranslation } from "./message";
import { messages as ar } from "./messages/ar/liveApp";
import { messages as cs } from "./messages/cs/liveApp";
import { messages as de } from "./messages/de/liveApp";
import { messages as en } from "./messages/en/liveApp";
import { messages as es } from "./messages/es/liveApp";
import { messages as fr } from "./messages/fr/liveApp";
import { messages as he } from "./messages/he/liveApp";
import { messages as id } from "./messages/id/liveApp";
import { messages as it } from "./messages/it/liveApp";
import { messages as ja } from "./messages/ja/liveApp";
import { messages as ko } from "./messages/ko/liveApp";
import { messages as nl } from "./messages/nl/liveApp";
import { messages as pl } from "./messages/pl/liveApp";
import { messages as pt } from "./messages/pt/liveApp";
import { messages as ru } from "./messages/ru/liveApp";
import { messages as th } from "./messages/th/liveApp";
import { messages as tr } from "./messages/tr/liveApp";
import { messages as uz } from "./messages/uz/liveApp";
import { messages as zh } from "./messages/zh/liveApp";
import { messages as zhHant } from "./messages/zh-Hant/liveApp";

const translations: Record<TranslatedLocale, PartialTranslation<typeof en>> = {
  en,
  ar,
  cs,
  de,
  es,
  fr,
  he,
  id,
  it,
  ja,
  ko,
  nl,
  pl,
  pt,
  ru,
  th,
  tr,
  uz,
  zh,
  "zh-Hant": zhHant,
};

export function livePauseText(language: string) {
  const locale = resolveLocale("system", language);
  const t = createTranslate({ source: en, translation: translations[locale], locale });
  return {
    locale,
    direction: localeDirection(locale),
    title: t("liveApp.pause.title"),
    body: t("liveApp.pause.body"),
    opens: t("liveApp.pause.opens"),
    note: t("liveApp.pause.note"),
    close: t("liveApp.pause.close"),
  };
}
