import type { appTranslation } from "@openbot/i18n/app-catalogs";
import type { LayoutDirection, TranslatedLocale } from "@openbot/i18n/locale";
import { WEB_LANGUAGE_STORAGE_KEY } from "./web-language-storage-key";

const PATTERN_OLD_BROWSERS_REFUSE = "(?<=a)b";

interface NoticeText {
  readonly title: string;
  readonly body: string;
  readonly direction: LayoutDirection;
}

function showNoticeInOldBrowser(
  pattern: string,
  languageKey: string,
  texts: Readonly<Record<string, NoticeText>>,
): void {
  try {
    new RegExp(pattern);
    return;
  } catch {}

  function savedLanguage(): string {
    try {
      return localStorage.getItem(languageKey) || "";
    } catch {
      return "";
    }
  }

  function systemLanguage(): string {
    const tag = navigator.language.toLowerCase();
    if (/^(zh|yue)\b/.test(tag)) {
      return !/hans/.test(tag) && /^yue|[-_](hant|tw|hk|mo)\b/.test(tag) ? "zh-Hant" : "zh";
    }
    const language = tag.split(/[-_]/)[0] || "";
    return language === "in" ? "id" : language;
  }

  const locale = [savedLanguage(), systemLanguage(), "en"].filter((language) => texts[language])[0];
  const text = locale && texts[locale];
  if (!text) return;

  const title = document.createElement("h1");
  title.textContent = text.title;
  title.style.cssText = "margin:0 0 8px;font-size:20px;font-weight:600;line-height:1.3";
  const body = document.createElement("p");
  body.textContent = text.body;
  body.style.cssText = "margin:0;font-size:16px;line-height:1.5;color:var(--openbot-text-secondary,#c7c7cc)";
  const content = document.createElement("div");
  content.style.cssText = "max-width:360px;margin:auto";
  content.appendChild(title);
  content.appendChild(body);
  const notice = document.createElement("main");
  notice.lang = locale;
  notice.dir = text.direction;
  notice.setAttribute("role", "alert");
  notice.style.cssText =
    "position:fixed;top:0;right:0;bottom:0;left:0;display:flex;padding:24px;overflow:auto;text-align:center;font-family:-apple-system,system-ui,sans-serif;background:var(--openbot-bg-canvas,#1a1a1a);color:var(--openbot-text-primary,#ffffff)";
  notice.appendChild(content);
  document.body.appendChild(notice);
  window.stop();
}

export function oldBrowserScript(
  locales: readonly TranslatedLocale[],
  translation: typeof appTranslation,
  direction: (locale: TranslatedLocale) => LayoutDirection,
): string {
  const texts: Record<string, NoticeText> = {};
  for (const locale of locales) {
    const messages = translation(locale);
    const title = messages?.["webClient.oldBrowser.title"];
    const body = messages?.["webClient.oldBrowser.body"];
    if (title && body) texts[locale] = { title, body, direction: direction(locale) };
  }
  const input = [PATTERN_OLD_BROWSERS_REFUSE, WEB_LANGUAGE_STORAGE_KEY, texts]
    .map((value) => JSON.stringify(value).replaceAll("<", "\\u003c"))
    .join(",");
  return `(${showNoticeInOldBrowser.toString()})(${input})`;
}
