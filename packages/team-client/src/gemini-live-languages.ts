import { TRADITIONAL_CHINESE } from "@openbot/contracts/team-protocol/gemini-live-voice-v1";
import { LIVE_VOICE_LANGUAGES_LIMIT } from "@openbot/contracts/team-protocol/live-voice-v1";
import { localeSubtags, resolveLocale } from "@openbot/i18n/locale";

const TRADITIONAL_CHINESE_REGIONS: ReadonlySet<string> = new Set(["tw", "hk", "mo"]);

const isTraditionalChinese = (locale: string) => resolveLocale("system", locale) === TRADITIONAL_CHINESE;

export function geminiLiveLanguages(languages: readonly string[], locales: readonly string[]): string[] {
  const chineseLocales = locales.filter((locale) => localeSubtags(locale)[0] === "zh");
  if (!chineseLocales[0] || !isTraditionalChinese(chineseLocales[0])) return [...languages];
  const region = chineseLocales
    .filter(isTraditionalChinese)
    .flatMap(localeSubtags)
    .find((subtag) => TRADITIONAL_CHINESE_REGIONS.has(subtag));
  const cantonese = region === "hk" || region === "mo";
  const chinese = cantonese ? ["yue", TRADITIONAL_CHINESE] : [TRADITIONAL_CHINESE];
  const codes = languages.flatMap((language) => (language === "zh" ? chinese : language));
  return [...new Set(codes)].slice(0, LIVE_VOICE_LANGUAGES_LIMIT);
}
