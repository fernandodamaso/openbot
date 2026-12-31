import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { TRANSLATED_LOCALES, type TranslatedLocale } from "@openbot/i18n";
import { type AppMobileMessages, mobileTranslateFor } from "@openbot/i18n/mobile";

type KeyOfEnglishText = {
  readonly [Key in keyof AppMobileMessages as AppMobileMessages[Key] & string]?: Key;
};

export const NATIVE_NAMES = {
  "Needs you": "mobile.widget.needsYou.title",
  "See the agents that wait for your approval or answer.": "mobile.widget.gallery.needsYou",
  Agents: "mobile.widget.agents.title",
  "Open the chat of a pinned agent and see its state.": "mobile.widget.gallery.agents",
  Agent: "mobile.settings.shortcuts.agent",
  "Choose the agent that the small widget shows.": "mobile.widget.gallery.agentChoice",
  "First pinned agent": "mobile.widget.agents.first",
  "Recent chats": "mobile.widget.chats.title",
  "Read the newest replies of your agents.": "mobile.widget.gallery.chats",
  Routines: "mobile.widget.routines.title",
  "See the next routine runs and the last run that failed.": "mobile.widget.gallery.routines",
  "Custom widget": "mobile.widget.gallery.custom",
  "Show a widget that an agent made for you. Ask an agent in a chat to make one.": "mobile.widget.gallery.customDetail",
  Widget: "mobile.widget.custom.settings.detailTitle",
  "Choose the widget to show.": "mobile.widget.gallery.customChoice",
  "Newest widget": "mobile.widget.custom.newest",
  "Ask your agent": "mobile.widget.gallery.ask",
  "Ask the agent that you chose in Settings > Shortcuts, add a photo, dictate or start a voice conversation.":
    "mobile.widget.gallery.askDetail",
  "List Agents": "mobile.settings.shortcuts.list.title",
  "Shows your OpenBot agents. A tap on an agent opens its chat. The message button sends a message, and the app does not open.":
    "mobile.settings.shortcuts.list.description",
  "Send Message": "mobile.settings.shortcuts.message.title",
  "Sends a message to the agent that you chose in OpenBot Settings > Shortcuts. The app does not open.":
    "mobile.settings.shortcuts.message.description",
  Message: "mobile.settings.shortcuts.message.parameter",
  "What should it say?": "mobile.settings.shortcuts.message.question",
  "Send {message} to my agent": "mobile.settings.shortcuts.message.summary",
  "Open Agent": "mobile.settings.shortcuts.open.title",
  "Opens the chat of the agent that you chose in OpenBot Settings > Shortcuts.":
    "mobile.settings.shortcuts.open.description",
  "Talk to Agent": "mobile.settings.shortcuts.talk.title",
  "Starts a voice conversation with the agent that you chose in OpenBot Settings > Shortcuts.":
    "mobile.settings.shortcuts.talk.description",
  "Dictate to Agent": "mobile.settings.shortcuts.dictate.title",
  "Records a message for the agent that you chose in OpenBot Settings > Shortcuts. Run it again to stop and send.":
    "mobile.settings.shortcuts.dictate.description",
} as const satisfies KeyOfEnglishText;

export const NATIVE_NAMES_FILE = "apps/mobile/plugins/native-names.json";

const PATH = resolve(import.meta.dirname, "..", NATIVE_NAMES_FILE);

export const iosLanguageTag = (locale: TranslatedLocale): string => (locale === "zh" ? "zh-Hans" : locale);

const iosPlaceholder = (name: string): string => ["$", "{", name, "}"].join("");

export function nativeNames(locale: TranslatedLocale): ReadonlyMap<string, string> {
  const translate = mobileTranslateFor(locale);
  const message = iosPlaceholder("message");
  return new Map(
    Object.entries(NATIVE_NAMES).map(([english, key]) => [
      english.replace("{message}", message),
      key === "mobile.settings.shortcuts.message.summary" ? translate(key, { message }) : translate(key),
    ]),
  );
}

function expectedNames(): string {
  const locales = TRANSLATED_LOCALES.map((locale) => [
    iosLanguageTag(locale),
    { ios: { "Localizable.strings": Object.fromEntries(nativeNames(locale)) } },
  ]);
  return `${JSON.stringify(Object.fromEntries(locales), null, 2)}\n`;
}

const WEAR_TEXT = {
  watch_offline_title: "mobile.watch.android.offline.title",
  watch_offline_unlock: "mobile.watch.android.offline.unlock",
  watch_sign_in: "mobile.watch.android.signIn",
  watch_retry: "mobile.watch.action.retry",
} as const;

export const WEAR_TEXT_FOLDER = "apps/mobile/wear/src/main/res";

const ANDROID_FOLDERS: Partial<Record<TranslatedLocale, string>> = {
  en: "values",
  he: "values-iw",
  id: "values-in",
  "zh-Hant": "values-b+zh+Hant",
};

const androidString = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/[\\'"]/g, "\\$&");

function wearText(locale: TranslatedLocale): string {
  const translate = mobileTranslateFor(locale);
  const strings = Object.entries(WEAR_TEXT).map(
    ([name, key]) => `  <string name="${name}">${androidString(translate(key))}</string>`,
  );
  return `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${strings.join("\n")}\n</resources>\n`;
}

function expectedFiles(): ReadonlyMap<string, string> {
  const english = wearText("en");
  const files = new Map([[PATH, expectedNames()]]);
  for (const locale of TRANSLATED_LOCALES) {
    const text = wearText(locale);
    if (locale !== "en" && text === english) continue;
    const folder = ANDROID_FOLDERS[locale] ?? `values-${locale}`;
    files.set(resolve(import.meta.dirname, "..", WEAR_TEXT_FOLDER, folder, "watch_text.xml"), text);
  }
  return files;
}

const isStale = (path: string, text: string): boolean => !existsSync(path) || readFileSync(path, "utf8") !== text;

export function nativeNamesStale(): boolean {
  return [...expectedFiles()].some(([path, text]) => isStale(path, text));
}

export function writeNativeNames(): void {
  for (const [path, text] of expectedFiles()) {
    if (!isStale(path, text)) continue;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
}
