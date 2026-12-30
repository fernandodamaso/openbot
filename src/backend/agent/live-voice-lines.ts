const PROMPT_CALL_LIMIT = 16_000;
const OMITTED_SPEECH = "…";
const SCRIPT_WITHOUT_SPACES =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

export interface LiveVoiceLine {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export type LiveVoiceRepeat = "sent-part" | "late-words" | null;

export const requestWords = (text: string) =>
  text
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

export function includesWords(text: string, words: string): boolean {
  const known = requestWords(text);
  const wanted = requestWords(words);
  return SCRIPT_WITHOUT_SPACES.test(wanted) ? known.includes(wanted) : ` ${known} `.includes(` ${wanted} `);
}

function newWordShare(text: string, known: string): number {
  const knownWords = requestWords(known);
  const words = requestWords(text).split(" ");
  const added = words.filter((word) => !includesWords(knownWords, word));
  return added.length / words.length;
}

export const hasNewWords = (text: string, known: string) => newWordShare(text, known) > 0;
export const hasMostlyNewWords = (text: string, known: string) => newWordShare(text, known) > 0.5;

export const userWords = (heard: readonly LiveVoiceLine[]) =>
  heard.flatMap((line) => (line.role === "user" ? [line.text] : [])).join("\n");

export function canLeaveOutEarlierTask(request: string, heard: readonly LiveVoiceLine[]): boolean {
  const [first, ...later] = heard.filter((line) => line.role === "user");
  if (!first) return false;
  return later.length > 0 || (heard.at(-1)?.role === "assistant" && hasNewWords(request, first.text));
}

function newestSpeech(text: string, limit: number): string {
  if (text.length <= limit) return text;
  if (limit <= OMITTED_SPEECH.length) return "";
  return `${OMITTED_SPEECH}${text.slice(OMITTED_SPEECH.length - limit).replace(/^[\uDC00-\uDFFF]/, "")}`;
}

export function promptCall(heard: readonly LiveVoiceLine[]): { lines: string[]; completeLines: number } {
  const lines: string[] = [];
  let room = PROMPT_CALL_LIMIT;
  for (const { role, text } of heard.toReversed()) {
    const speaker = role === "user" ? "User: " : "Voice assistant: ";
    const kept = newestSpeech(text, room - speaker.length);
    lines.unshift(kept ? `${speaker}${kept}` : OMITTED_SPEECH);
    if (kept !== text) return { lines, completeLines: lines.length - 1 };
    room -= speaker.length + text.length + 1;
  }
  return { lines, completeLines: lines.length };
}
