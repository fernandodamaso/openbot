import type { ConversationMessage, QueueDelivery } from "@openbot/contracts/ipc";
import { speechTextFromMarkdown } from "@openbot/contracts/speech-text";
import { sharedLength } from "@openbot/contracts/team-protocol/spoken-reply-v1";

export type LiveConversationPhase = "starting" | "listening" | "sending" | "thinking" | "speaking" | "offline";

const PART_MINIMUM = 25;
const PART_COMFORT = 110;
const PART_LIMIT = 240;
const CLAUSE_MINIMUM = 20;
const CLAUSE_REST = 15;
const OPENING_ROOM = 48;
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

function clauseEnds(text: string): number[] {
  return Array.from(text.matchAll(CLAUSE_END), (match) => match.index + match[0].length);
}

function wordEnd(text: string, limit: number): number {
  const space = text.lastIndexOf(" ", limit);
  return space > limit / 2 ? space : limit;
}

function openingEnd(text: string, minimum: number, wholeSentence: boolean): number {
  const limit = minimum + OPENING_ROOM;
  const clause = clauseEnds(text).find((end) => end >= minimum);
  if (clause !== undefined && clause <= limit) return clause;
  if (text.length > limit) return wordEnd(text, limit);
  return wholeSentence && text.length >= minimum ? text.length : 0;
}

function readLength(read: string, text: string): number {
  if (text.startsWith(read)) return read.length;
  const same = sharedLength(read, text);
  const insideWord = LETTER.test(text.charAt(same - 1)) && LETTER.test(text.charAt(same));
  return insideWord ? text.lastIndexOf(" ", same) + 1 : same;
}

export interface SpeechFeed {
  readonly opened: boolean;
  readonly available: boolean;
  update(markdown: string, finished: boolean): void;
  next(length: number, hurried: boolean): string | null;
}

export function createSpeechFeed(maximumLength: number, opensEarly: boolean): SpeechFeed {
  const limit = Math.min(PART_LIMIT, maximumLength);
  let text = "";
  let start = 0;
  let opened = false;
  let finished = false;
  let wholeSentence = false;
  let openMarkdown = false;

  function sentenceEnds(rest: string): number[] {
    const ends = Array.from(rest.matchAll(SENTENCE), (match) => match.index + match[0].length);
    return (wholeSentence ? ends : ends.slice(0, -1)).filter((end) => end >= PART_MINIMUM);
  }

  function clauseEnd(rest: string, sentenceEnd: number | undefined, length: number): number | undefined {
    if (openMarkdown && !finished) return undefined;
    const last = sentenceEnd ?? rest.length;
    const ends = clauseEnds(rest).filter(
      (end) => end >= CLAUSE_MINIMUM && end < last && (sentenceEnd === undefined || last - end >= CLAUSE_REST),
    );
    return ends.findLast((end) => end <= length) ?? ends[0];
  }

  function partEnd(rest: string, length: number, hurried: boolean): number {
    if (finished && rest.length <= length) return rest.length;
    const ends = sentenceEnds(rest);
    const whole = ends.findLast((end) => end <= length);
    const next = ends.find((end) => end > length);
    if (whole !== undefined) {
      const enough = finished || hurried || next !== undefined || whole >= Math.min(length, PART_COMFORT);
      return enough ? whole : 0;
    }
    if (next === undefined && !finished && !hurried) return 0;
    return clauseEnd(rest, next, length) ?? next ?? (finished ? rest.length : 0);
  }

  function end(length: number, hurried: boolean): number {
    const rest = text.slice(start);
    if (!rest.trim()) return 0;
    if (opensEarly && !opened) {
      const opening = finished || !openMarkdown ? openingEnd(rest, length, wholeSentence) : 0;
      return opening > 0 ? opening : finished ? rest.length : 0;
    }
    const found = partEnd(rest, length, hurried);
    if (found > limit) return wordEnd(rest, limit);
    return found === 0 && rest.length > 2 * limit ? wordEnd(rest, limit) : found;
  }

  return {
    get opened() {
      return opened;
    },
    get available() {
      return end(0, true) > 0;
    },
    update(markdown, isFinished) {
      const next = speechTextFromMarkdown(markdown);
      const read = text.slice(0, start);
      if (start > 0 && read.startsWith(next)) {
        if (read === next) {
          text = next;
          finished = isFinished;
        }
        return;
      }
      start = readLength(read, next);
      text = next;
      finished = isFinished;
      wholeSentence = isFinished || endsWithSentence(markdown);
      openMarkdown = hasOpenMarkdown(markdown);
    },
    next(length, hurried) {
      const size = end(length, hurried);
      if (size === 0) return null;
      const part = text.slice(start, start + size).trim();
      start += size;
      opened = true;
      return part;
    },
  };
}
