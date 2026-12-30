import { joinTranscriptSegments } from "@openbot/contracts/transcript-text";
import type { MobileTextKey, MobileTranslate } from "@openbot/i18n/mobile";
import type { ExpoSpeechRecognitionErrorCode, ExpoSpeechRecognitionErrorEvent } from "expo-speech-recognition";
import { isIOS } from "@/shared/lib/platform";
import { localeName } from "./language-names";

export type DictationPhase = "idle" | "starting" | "listening" | "stopping";

export type DictationEnd = "complete" | "empty" | "incomplete";

export interface DictationTranscript {
  committed: string[];
  interim: string;
}

export const emptyDictationTranscript: DictationTranscript = { committed: [], interim: "" };

export function applyDictationResult(
  transcript: DictationTranscript,
  result: { isFinal: boolean; text: string },
): DictationTranscript {
  const text = result.text.trim();
  if (!result.isFinal) return { ...transcript, interim: text };
  return { committed: text ? [...transcript.committed, text] : transcript.committed, interim: "" };
}

export function isRepeatedFinal(transcript: DictationTranscript, result: { isFinal: boolean; text: string }): boolean {
  const text = result.text.trim();
  if (!result.isFinal || !text || transcript.interim || transcript.committed.length === 0) return false;
  return text === transcript.committed.at(-1) || text === joinTranscriptSegments(transcript.committed);
}

export function spokenText(transcript: DictationTranscript): string {
  return joinTranscriptSegments([...transcript.committed, transcript.interim]);
}

export function dictationDraft(base: string, spoken: string): string {
  if (!spoken) return base;
  if (!base.trim()) return spoken;
  return /\s$/.test(base) ? `${base}${spoken}` : `${base} ${spoken}`;
}

const normalizeLocale = (locale: string) => locale.replace(/_/g, "-").toLowerCase();

const LEGACY_LANGUAGE_CODES: Readonly<Record<string, string>> = {
  iw: "he",
  nb: "no",
  nn: "no",
  jv: "jw",
  cmn: "zh",
};

export function dictationLanguageCode(locale: string): string {
  const language = normalizeLocale(locale).split("-")[0] ?? "";
  return LEGACY_LANGUAGE_CODES[language] ?? language;
}

function localeKey(locale: string): { language: string; region: string | null } {
  const rest = normalizeLocale(locale).split("-").slice(1);
  const region = rest.find((part) => /^([a-z]{2}|\d{3})$/.test(part)) ?? null;
  return { language: dictationLanguageCode(locale), region };
}

export function recognizerLanguage(
  chosen: string,
  supported: readonly string[],
  phoneLocales: readonly string[],
): string | null {
  if (supported.length === 0) return chosen;
  const { language, region } = localeKey(chosen);
  if (!supported.some((locale) => localeKey(locale).language === language)) return null;
  const regional = region ? [] : phoneLocales.filter((locale) => localeKey(locale).language === language);
  return pickRecognitionLocale([...regional, chosen], supported);
}

export function serviceLanguage(chosen: string, languages: readonly string[]): string {
  const code = dictationLanguageCode(chosen);
  return languages.includes(code) ? code : chosen;
}

const UNSPACED =
  "[\\p{Script_Extensions=Han}\\p{Script_Extensions=Hiragana}\\p{Script_Extensions=Katakana}\\p{Script=Thai}]";
const LETTER = "[\\p{L}\\p{M}\\p{N}]";
const RUN = `(?!${UNSPACED})${LETTER}`;
const WORD = new RegExp(`(?=${LETTER})${UNSPACED}|${RUN}(?:${RUN}|[:.,](?=\\p{N}))*`, "gu");
const NUMBER_MARKS = /[:.,]/gu;
const SENTENCE_END = /^["'”’)\]」』）]*(?:[.!?…](?=\s|$)|[。！？])/u;
const SENTENCE_REST = /^(?:[-‐‑](?=[\p{L}\p{N}])|[\s.,;:!?…。、，！？；：·।%°'"’”\p{Pe}\p{Pf}]+)/u;
const DIGIT = /\p{N}/u;
const NOT_DIGITS = /\P{N}+/gu;
const WORD_TO_NUMBER_CHANGE = 0.5;
const NUMBER_TO_WORD_CHANGE = 1;
const SIMILAR_CHANGE = 0.5;
const SIMILAR_JOINED_CHANGE = 0.25;
const NUMBER_WORD_CHANGE = 0.1;
const SAME_LAST_WORD_BONUS = 0.75;
const SENTENCE_END_BONUS = 0.6;
const JOINED_WORDS = 3;
const JOINED_NUMBER_WORDS = 6;
const LARGEST_SHIFT = 10;
const EXTENDED_WORD_LETTERS = 3;

interface Word {
  spelling: string;
  end: number;
  endsSentence: boolean;
}

function wordsOf(text: string): Word[] {
  return Array.from(text.matchAll(WORD), (match) => {
    const end = match.index + match[0].length;
    return {
      spelling: match[0].toLowerCase().replace(NUMBER_MARKS, ""),
      end,
      endsSentence: SENTENCE_END.test(text.slice(end, end + 8)),
    };
  });
}

const digitsOf = (spelling: string) => spelling.replace(NOT_DIGITS, "");

function letterChanges(left: string, right: string): number {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let line = 0; line < left.length; line += 1) {
    const next = [line + 1];
    for (let index = 1; index <= right.length; index += 1)
      next.push(
        Math.min(
          (row[index] ?? 0) + 1,
          (next[index - 1] ?? 0) + 1,
          (row[index - 1] ?? 0) + (left[line] === right[index - 1] ? 0 : 1),
        ),
      );
    row = next;
  }
  return row[right.length] ?? 0;
}

function rewriteCost(sent: string, heard: string, largest = SIMILAR_CHANGE): number {
  if (sent === heard) return 0;
  const sentNumber = DIGIT.test(sent);
  if (sentNumber !== DIGIT.test(heard)) return sentNumber ? NUMBER_TO_WORD_CHANGE : WORD_TO_NUMBER_CHANGE;
  if (digitsOf(sent) !== digitsOf(heard)) return Number.POSITIVE_INFINITY;
  const change = letterChanges(sent, heard) / Math.max(sent.length, heard.length);
  return change <= largest ? change : Number.POSITIVE_INFINITY;
}

function joinedCost(one: Word, joined: readonly Word[], numberChange: number): number {
  const oneIsNumber = DIGIT.test(one.spelling);
  if (oneIsNumber && joined.every((word) => !DIGIT.test(word.spelling)))
    return numberChange + (joined.length - 1) * NUMBER_WORD_CHANGE;
  const spelling = joined.map((word) => word.spelling).join("");
  if (oneIsNumber !== DIGIT.test(spelling)) return Number.POSITIVE_INFINITY;
  return rewriteCost(one.spelling, spelling, SIMILAR_JOINED_CHANGE);
}

function costsByHeardWords(sent: readonly Word[], heard: readonly Word[]): number[] {
  const rows: number[][] = [];
  const cost = (line: number, index: number) => rows[line]?.[index] ?? Number.POSITIVE_INFINITY;
  for (let line = 0; line <= sent.length; line += 1) {
    const row: number[] = [];
    rows.push(row);
    const first = Math.max(0, line - LARGEST_SHIFT);
    for (let index = first; index <= Math.min(heard.length, line + LARGEST_SHIFT); index += 1) {
      let best = line === 0 && index === 0 ? 0 : Math.min(cost(line - 1, index) + 1, cost(line, index - 1) + 1);
      const sentWord = sent[line - 1];
      const heardWord = heard[index - 1];
      if (sentWord && heardWord) {
        best = Math.min(best, cost(line - 1, index - 1) + rewriteCost(sentWord.spelling, heardWord.spelling));
        const hasNumber = DIGIT.test(sentWord.spelling) || DIGIT.test(heardWord.spelling);
        for (let count = 2; count <= (hasNumber ? JOINED_NUMBER_WORDS : JOINED_WORDS); count += 1) {
          if (index >= count)
            best = Math.min(
              best,
              cost(line - 1, index - count) +
                joinedCost(sentWord, heard.slice(index - count, index), NUMBER_TO_WORD_CHANGE),
            );
          if (line >= count)
            best = Math.min(
              best,
              cost(line - count, index - 1) +
                joinedCost(heardWord, sent.slice(line - count, line), WORD_TO_NUMBER_CHANGE),
            );
        }
      }
      row[index] = best;
    }
  }
  return rows[sent.length] ?? [];
}

function mayBeExtended(sent: Word, heard: Word): boolean {
  if (DIGIT.test(heard.spelling)) return !DIGIT.test(sent.spelling);
  return (
    heard.spelling.startsWith(sent.spelling) && heard.spelling.length >= sent.spelling.length + EXTENDED_WORD_LETTERS
  );
}

function heardSentCount(words: readonly Word[], sentWords: readonly Word[]): number {
  const lastSent = sentWords.at(-1);
  if (!lastSent) return 0;
  const changed = sentWords.findIndex((word, index) => word.spelling !== words[index]?.spelling);
  const same = Math.max(0, (changed < 0 ? sentWords.length : changed) - 1);
  const heard = words.slice(same);
  const costs = costsByHeardWords(sentWords.slice(same), heard);
  let count = same;
  let fewest = costs[0] ?? Number.POSITIVE_INFINITY;
  for (const [index, word] of heard.entries()) {
    const sameWord = word.spelling === lastSent.spelling ? SAME_LAST_WORD_BONUS : 0;
    const bonus = Math.max(sameWord, word.endsSentence && lastSent.endsSentence ? SENTENCE_END_BONUS : 0);
    const cost = (costs[index + 1] ?? Number.POSITIVE_INFINITY) - bonus;
    if (cost >= fewest) continue;
    fewest = cost;
    count = same + index + 1;
  }
  const sentDigits = digitsOf(lastSent.spelling);
  const word = words[count - 1];
  if (sentDigits && !digitsOf(word?.spelling ?? "").endsWith(sentDigits)) {
    const before = heardSentCount(words, sentWords.slice(0, -1));
    const heardDigits = words.slice(before, count).map((word) => digitsOf(word.spelling));
    if (!heardDigits.join("").endsWith(sentDigits)) return before;
  }
  return word && mayBeExtended(lastSent, word) ? count - 1 : count;
}

export function withoutSentText(text: string, sentText: string): string {
  const words = wordsOf(text);
  const last = words[heardSentCount(words, wordsOf(sentText)) - 1];
  return last ? text.slice(last.end).replace(SENTENCE_REST, "") : text;
}

export function pickRecognitionLocale(preferred: readonly string[], supported: readonly string[]): string {
  const listed = supported.map((locale) => ({ locale, ...localeKey(locale) }));
  for (const wanted of preferred.map(localeKey)) {
    const sameLanguage = listed.filter((entry) => entry.language === wanted.language);
    const match =
      sameLanguage.find((entry) => wanted.region !== null && entry.region === wanted.region) ??
      sameLanguage.find((entry) => entry.region === wanted.language) ??
      sameLanguage.find((entry) => entry.language === "en" && entry.region === "us") ??
      sameLanguage[0];
    if (match) return match.locale;
  }
  return preferred[0] ?? "en-US";
}

function recognitionLocaleLabel(locale: string, t: MobileTranslate): string {
  return localeName(locale, t) ?? locale;
}

export function dictationLanguageOptions(
  supported: readonly string[],
  selected: string | null,
  t: MobileTranslate,
): { value: string; label: string }[] {
  const locales = new Map<string, string>();
  for (const locale of [...supported, ...(selected ? [selected] : [])]) {
    if (!locales.has(normalizeLocale(locale))) locales.set(normalizeLocale(locale), locale);
  }
  return [...locales.values()]
    .map((value) => ({ value, label: recognitionLocaleLabel(value, t) }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

export function hasRecognitionLocale(locale: string, locales: readonly string[]): boolean {
  return locales.some((value) => normalizeLocale(value) === normalizeLocale(locale));
}

export interface DictationNotice {
  title: MobileTextKey;
  message: MobileTextKey;
  openSettings?: boolean;
}

export const microphoneOffNotice: DictationNotice = {
  title: "mobile.chat.dictation.microphoneOffTitle",
  message: "mobile.chat.dictation.microphoneOffMessage",
  openSettings: true,
};

export const dictationFailedNotice: DictationNotice = {
  title: "mobile.chat.dictation.stopped",
  message: "mobile.chat.dictation.tryAgain",
};

export const microphoneUnavailableNotice: DictationNotice = {
  title: "mobile.chat.dictation.stopped",
  message: "mobile.chat.dictation.microphoneUnavailable",
};

export const microphoneNotStartedNotice: DictationNotice = {
  title: "mobile.chat.dictation.stopped",
  message: "mobile.chat.dictation.microphoneDidNotStart",
};

export const noWordsNotice: DictationNotice = {
  title: "mobile.chat.dictation.stopped",
  message: "mobile.chat.dictation.noWords",
};

export function dictationNotice(code: ExpoSpeechRecognitionErrorCode): DictationNotice | null {
  switch (code) {
    case "aborted":
    case "interrupted":
    case "no-speech":
    case "speech-timeout":
      return null;
    case "not-allowed":
      return microphoneOffNotice;
    case "language-not-supported":
      return { title: "mobile.chat.dictation.unavailable", message: "mobile.chat.dictation.languageUnsupported" };
    case "service-not-allowed":
      return { title: "mobile.chat.dictation.unavailable", message: "mobile.chat.dictation.serviceUnavailable" };
    case "network":
      return {
        title: "mobile.chat.dictation.stopped",
        message: isIOS ? "mobile.chat.dictation.failed" : "mobile.chat.dictation.networkNeeded",
      };
    case "busy":
      return { title: "mobile.chat.dictation.stopped", message: "mobile.chat.dictation.busy" };
    case "audio-capture":
      return { title: "mobile.chat.dictation.stopped", message: "mobile.chat.dictation.failed" };
    default:
      return dictationFailedNotice;
  }
}

const IOS_LANGUAGE_NOT_ON_DEVICE = "On-device recognition is unavailable for this locale";

export function retriesWithSystemService({
  error,
  message,
}: Pick<ExpoSpeechRecognitionErrorEvent, "error" | "message">): boolean {
  return (
    ["audio-capture", "service-not-allowed", "client", "unknown"].includes(error) ||
    (isIOS && (error === "network" || (error === "not-allowed" && message === IOS_LANGUAGE_NOT_ON_DEVICE)))
  );
}

export interface ComposerControlsInput {
  disabled: boolean;
  hasDraft: boolean;
  busy: boolean;
  canStop: boolean;
  stopping: boolean;
  voiceAvailable: boolean;
}

export interface ComposerAction {
  mode: "send" | "stop" | "dictate";
  pressable: boolean;
  spinner: boolean;
  primed: boolean;
}

export function composerAction(input: ComposerControlsInput): ComposerAction {
  const empty = !input.hasDraft && !input.busy;
  if (empty && input.canStop) {
    return { mode: "stop", pressable: !input.disabled && !input.stopping, spinner: input.stopping, primed: true };
  }
  if (empty && input.voiceAvailable) {
    return { mode: "dictate", pressable: !input.disabled, spinner: false, primed: false };
  }
  return {
    mode: "send",
    pressable: !input.disabled && !input.busy && input.hasDraft,
    spinner: input.busy,
    primed: input.hasDraft || input.busy,
  };
}
