import { joinDottedTokens } from "@openbot/contracts/speech-text";

const FIRST_PART_MINIMUM = 40;
const FIRST_PART_LENGTH = 80;
const PART_GROWTH = 3;
const PART_LENGTH = 400;
const SELECTION_PART_LENGTH = 200;
const SYNTHESIS_SHARE = 0.8;
const DOTTED_TOKEN = /\p{N}+(?:\.\p{N}+)+|[เ-ไ]?(?:\p{L}\p{M}*\.){2,}/gu;

const LINE_PREFIX = /^\s*(?:>\s*)*(?:(?:#{1,6}|[-*+•◦▪‣⁃]|\d+[.)])\s+)?/u;
const CODE_FENCE = /```|~~~/gu;

export function finishedLength(markdown: string): number {
  let finished = 0;
  let at = 0;
  let fence: string | undefined;
  for (const [line] of markdown.matchAll(/[^\n]*\n/gu)) {
    for (const [mark] of line.matchAll(CODE_FENCE)) {
      if (fence === undefined) fence = mark;
      else if (fence === mark) fence = undefined;
    }
    at += line.length;
    if (fence === undefined) finished = at;
  }
  if (fence !== undefined) return finished;
  return at + finishedSentences(markdown.slice(at));
}

function finishedSentences(line: string): number {
  if (/^\s*\||```|~~~/u.test(line)) return 0;
  const prefix = LINE_PREFIX.exec(line)?.[0].length ?? 0;
  const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
  let end = prefix;
  let finished = 0;
  for (const sentence of sentencesOf(line.slice(prefix), segmenter).slice(0, -1)) {
    end += sentence.length;
    if (marksClosed(line.slice(prefix, end))) finished = end;
  }
  return finished;
}

function marksClosed(text: string): boolean {
  const single = text.replaceAll("**", "").replaceAll("__", "");
  const count = (mark: string, within = text) => within.split(mark).length - 1;
  return (
    count("`") % 2 === 0 &&
    count("**") % 2 === 0 &&
    count("__") % 2 === 0 &&
    count("*", single) % 2 === 0 &&
    count("_", single) % 2 === 0 &&
    count("~~") % 2 === 0 &&
    count("[") <= count("]") &&
    count("(") <= count(")") &&
    text.lastIndexOf("<") <= text.lastIndexOf(">")
  );
}

export class SpeechParts {
  readonly #segmenter: Intl.Segmenter;
  readonly #sentences: string[] = [];
  readonly #growth: number;
  #last: string | undefined;

  constructor(text: string, locale: string | undefined, speed = 1) {
    this.#segmenter = new Intl.Segmenter(locale, { granularity: "sentence" });
    this.#growth = PART_GROWTH / Math.max(1, speed);
    this.append(text);
  }

  append(text: string): void {
    for (const sentence of sentencesOf(text, this.#segmenter)) {
      const words = sentence.trim();
      if (words) this.#sentences.push(words);
    }
  }

  next(budget = Number.POSITIVE_INFINITY): string | undefined {
    const last = this.#last;
    const first = last === undefined;
    const length = first
      ? FIRST_PART_LENGTH
      : Math.min(PART_LENGTH, Math.max(FIRST_PART_LENGTH, Math.floor(last.length * this.#growth)));
    const limit = Math.min(length, Math.max(budget, FIRST_PART_LENGTH));
    let part = "";
    for (let sentence = this.#sentences[0]; sentence !== undefined; sentence = this.#sentences[0]) {
      let piece = sentence.length > length ? firstPiece(sentence, length) : sentence;
      if (part && part.length + piece.length + 1 > limit) {
        if (!first) break;
        piece = firstPiece(sentence, limit - part.length - 1);
        if (!endsBetweenWords(sentence, piece)) break;
      }
      part = part ? `${part} ${piece}` : piece;
      const rest = sentence.slice(piece.length).trim();
      if (rest) {
        this.#sentences[0] = rest;
        break;
      }
      this.#sentences.shift();
      if (part.length >= limit || (first && part.length >= FIRST_PART_MINIMUM)) break;
    }
    if (!part) return undefined;
    this.#last = part;
    return part;
  }
}

export class SelectionSpeechParts {
  readonly #sentences: Intl.Segmenter;
  readonly #graphemes: Intl.Segmenter;
  #remaining: string;
  #lastLength = 0;

  constructor(text: string, locale: string | undefined) {
    this.#remaining = text.trim();
    this.#sentences = new Intl.Segmenter(locale, { granularity: "sentence" });
    this.#graphemes = new Intl.Segmenter(locale, { granularity: "grapheme" });
  }

  next(budget = Number.POSITIVE_INFINITY, speed = 1): string | undefined {
    if (!this.#remaining) return undefined;
    const growth = Math.floor((this.#lastLength * PART_GROWTH) / Math.max(1, speed));
    const limit = Math.max(FIRST_PART_LENGTH, Math.min(SELECTION_PART_LENGTH, growth, budget));
    const sample = this.#remaining.slice(0, limit + FIRST_PART_MINIMUM);
    let end = 0;
    let start = 0;
    for (const sentence of sentencesOf(sample, this.#sentences)) {
      const length = sentence.trimEnd().length;
      if (start + length > limit) break;
      if (length) end = start + length;
      start += sentence.length;
      if (end >= FIRST_PART_MINIMUM) break;
    }
    if (!end) end = firstPiece(sample, limit, this.#graphemes).length;
    const part = this.#remaining.slice(0, end);
    this.#remaining = this.#remaining.slice(end).trimStart();
    this.#lastLength = end;
    return part;
  }
}

export function partBudget(part: string, seconds: number, synthesisMs: number, speed: number): number {
  if (!part || synthesisMs <= 0) return Number.POSITIVE_INFINITY;
  const playMs = (seconds * 1000) / Math.max(speed, Number.EPSILON);
  return Math.floor((playMs * SYNTHESIS_SHARE * part.length) / synthesisMs);
}

function sentencesOf(text: string, segmenter: Intl.Segmenter): string[] {
  return joinDottedTokens(Array.from(segmenter.segment(text), ({ segment }) => segment));
}

function endOutsideDottedToken(sentence: string, limit: number): number {
  for (const { 0: token, index } of sentence.slice(0, limit * 2).matchAll(DOTTED_TOKEN)) {
    if (index >= limit) break;
    if (index > 0 && index + token.length > limit) return index;
  }
  return limit;
}

function endsBetweenWords(sentence: string, piece: string): boolean {
  return piece.endsWith("、") || /^\s/u.test(sentence.slice(piece.length));
}

function firstPiece(sentence: string, limit: number, graphemes?: Intl.Segmenter): string {
  const window = sentence.slice(0, limit);
  const comma = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "), window.lastIndexOf("、"));
  if (comma > limit / 2) return window.slice(0, comma + 1).trimEnd();
  if (graphemes) {
    if (/\s/u.test(sentence.charAt(limit))) return window.trimEnd();
    const space = /\s+\S*$/u.exec(window)?.index;
    if (space) return window.slice(0, space);
    const boundary = graphemes.segment(sentence).containing(endOutsideDottedToken(sentence, limit))?.index;
    if (boundary) return window.slice(0, boundary);
  }
  const space = window.lastIndexOf(" ");
  if (space > limit / 2) return window.slice(0, space).trimEnd();
  const piece = window.slice(0, endOutsideDottedToken(sentence, limit));
  return /[\uD800-\uDBFF]$/u.test(piece) ? piece.slice(0, -1) : piece;
}
