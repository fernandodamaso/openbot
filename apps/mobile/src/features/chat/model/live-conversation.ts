import type { ConversationMessage, QueueDelivery } from "@openbot/contracts/ipc";
import { speechTextFromMarkdown } from "@openbot/contracts/speech-text";
import { sharedLength } from "@openbot/contracts/team-protocol/spoken-reply-v1";

export type LiveConversationPhase = "starting" | "listening" | "sending" | "thinking" | "speaking" | "offline";

const PART_LENGTHS = [25, 60, 110, 160] as const;
const OPENING_LENGTH = 12;
const OPENING_LIMIT = 60;
const OPENING_CUT = 48;
const SENTENCE = /[^\s].*?(?:[.!?…]+["'”’)\]]*(?=\s|$)|[。！？]+["'”’」』）]*|$)/gu;
const CLAUSE_END = /[.!?…,;:]["'”’)\]]*(?=\s)|[—–](?=\s)|[。！？，、；：]/gu;
const FINISHED = /[.!?。！？]["'”’)\]」』）]*$/u;
const UNFINISHED = /(?:\.{2,}|…)["'”’)\]]*$/u;
const NUMBERED_END = /\d\.$/u;
const SHORT_WORD_END = /(?:^|\s)\p{L}{1,2}\.$/u;
const LETTER = /[\p{L}\p{N}]/u;
const SHORT_PAUSE_SHARE = 0.2;
export const SETTLED_TURN_PAUSE_MS = 300;
export const STREAMED_TURN_PAUSE_MS = 500;
export const RECOGNIZER_TURN_PAUSE_MS = 700;

export function soundsFinished(text: string): boolean {
  const said = text.trim();
  return FINISHED.test(said) && !UNFINISHED.test(said);
}

export function finishedTurnPause(pauseMs: number, minimumMs: number): number {
  return Math.min(pauseMs, Math.max(minimumMs, Math.round(pauseMs * SHORT_PAUSE_SHARE)));
}

function hasOpenMarkdown(markdown: string): boolean {
  const line = markdown.slice(markdown.lastIndexOf("\n") + 1);
  const count = (mark: string) => line.split(mark).length - 1;
  return (
    count("`") % 2 === 1 ||
    count("*") % 2 === 1 ||
    count("~~") % 2 === 1 ||
    count("[") !== count("]") ||
    line.lastIndexOf("(") > line.lastIndexOf(")") ||
    line.lastIndexOf("<") > line.lastIndexOf(">")
  );
}

function endsWithSentence(markdown: string): boolean {
  const text = markdown.trimEnd();
  return soundsFinished(text) && !NUMBERED_END.test(text) && !SHORT_WORD_END.test(text) && !hasOpenMarkdown(text);
}

function partLength(index: number): number {
  return PART_LENGTHS[Math.min(index, PART_LENGTHS.length - 1)] ?? 160;
}

export function liveReplyTurn(
  messages: readonly ConversationMessage[],
  deliveries: readonly Pick<QueueDelivery, "messageId" | "turnId">[],
  messageId: string,
): string | null {
  const index = messages.findIndex((message) => message.id === messageId);
  const own = messages[index]?.turnId;
  if (own) return own;
  const delivery = deliveries.find((item) => item.messageId === messageId);
  if (delivery) return delivery.turnId;
  if (index < 0) return null;
  return messages.slice(index + 1).find((message) => message.author === "assistant" && message.turnId)?.turnId ?? null;
}

function openingLength(text: string, wholeSentence: boolean): number {
  let clause = 0;
  for (const match of text.matchAll(CLAUSE_END)) {
    clause = match.index + match[0].length;
    if (clause >= OPENING_LENGTH) break;
  }
  if (clause >= OPENING_LENGTH && clause <= OPENING_LIMIT) return clause;
  const space = text.length > OPENING_LIMIT ? text.lastIndexOf(" ", OPENING_CUT) : -1;
  if (space >= OPENING_LENGTH) return space;
  if (clause >= OPENING_LENGTH) return clause;
  return wholeSentence && text.length >= OPENING_LENGTH ? text.length : 0;
}

function readLength(read: string, text: string): number {
  if (text.startsWith(read)) return read.length;
  const same = sharedLength(read, text);
  const insideWord = LETTER.test(text.charAt(same - 1)) && LETTER.test(text.charAt(same));
  return insideWord ? text.lastIndexOf(" ", same) + 1 : same;
}

export interface SpeechFeed {
  readonly parts: readonly string[];
  update(markdown: string, finished: boolean): void;
}

export function createSpeechFeed(maximumLength: number, opensEarly: boolean): SpeechFeed {
  const parts: string[] = [];
  let read = "";
  let partsBeforePause = 0;
  return {
    parts,
    update(markdown, finished) {
      const text = speechTextFromMarkdown(markdown);
      if (parts.length > 0 && read.startsWith(text)) {
        if (finished && read === text) partsBeforePause = parts.length;
        return;
      }
      const wholeSentence = finished || endsWithSentence(markdown);
      let start = readLength(read, text);
      const add = (end: number) => {
        const part = text.slice(start, end).trim();
        if (part) parts.push(...splitAt(part, maximumLength));
        start = end;
      };
      if (opensEarly && parts.length === 0) {
        const opening = finished || !hasOpenMarkdown(markdown) ? openingLength(text, wholeSentence) : 0;
        if (opening === 0 && !finished) return;
        add(opening);
      }
      const ends = Array.from(text.slice(start).matchAll(SENTENCE), (match) => start + match.index + match[0].length);
      for (const end of wholeSentence ? ends : ends.slice(0, -1))
        if (text.slice(start, end).trim().length >= partLength(parts.length - partsBeforePause)) add(end);
      if (finished) {
        add(text.length);
        partsBeforePause = parts.length;
      }
      read = text.slice(0, start);
    },
  };
}

function splitAt(text: string, limit: number): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const space = rest.lastIndexOf(" ", limit);
    const cut = space > limit / 2 ? space : limit;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}
