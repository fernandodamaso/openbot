const FEWEST_COPIES = 3;
const LONGEST_PHRASE_LETTERS = 200;
const EXTRA_COPIES_LENGTH = 100;
const EXTRA_REPEATED_LETTERS = 10;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const LETTER = /\p{L}/u;
const WORD_GAP = /[\s、，。！？\p{Ps}\p{Pe}]/u;
const COMBINING_MARK = /\p{M}/u;
const OPENING_MARKS = /(?:(?<=^|\s)[^\s\p{L}\p{N}]+|[\p{Ps}\p{Pi}¡¿]+)$/u;
const SEPARATE_MARK = /\s[^\s.,:;!?…。！？]+\s+$/u;
const DANGLING_END = /[\s\p{Pd}]+$/u;
const SENTENCE_GAP = /[.!?…。！？]/u;

interface Letter {
  key: string;
  start: number;
  gap: string;
}

interface Run {
  first: number;
  after: number;
  period: number;
}

export function withoutRepeatLoop(text: string): string {
  let rest = text;
  for (;;) {
    const shorter = withoutExtraCopies(rest);
    if (shorter.length >= rest.length) return rest;
    rest = shorter;
  }
}

function withoutExtraCopies(text: string): string {
  const letters = lettersOf(text);
  const run = longestRun(letters);
  if (!run) return text;
  const { first, after, period } = run;
  const last = letters[after];
  const lacksOnlyMarks = after === letters.length - 1 && letters[after - period]?.key.startsWith(last?.key ?? "");
  const reachesEnd = !last || lacksOnlyMarks;
  if (first === 0 && reachesEnd) return "";
  const from = first === 0 ? 0 : endOfFirstCopy(letters, first + period, period);
  if (reachesEnd) return endingWithFirstCopy(text, letters[from - period], letters[from]);
  const extraCopies = Math.floor((after - from) / period) - 1;
  const next = letters[from + extraCopies * period];
  const cutsInsideWord = from > 0 && !WORD_GAP.test(letters[from]?.gap ?? "") && WORD_GAP.test(next?.gap ?? "");
  const afterCut = text.slice(cutsInsideWord && next ? next.start - next.gap.length : copyStart(text, next));
  return text.slice(0, copyStart(text, letters[from])) + afterCut;
}

function endingWithFirstCopy(text: string, copy: Letter | undefined, next: Letter | undefined): string {
  if (!next) return text;
  const separateMark = SEPARATE_MARK.exec(next.gap)?.[0];
  const startsCopy = separateMark !== undefined && copy?.gap.endsWith(separateMark);
  const end = startsCopy ? next.start - separateMark.length : copyStart(text, next);
  return text.slice(0, end).replace(DANGLING_END, "");
}

function copyStart(text: string, letter: Letter | undefined): number {
  if (!letter) return 0;
  return letter.start - (OPENING_MARKS.exec(text.slice(0, letter.start))?.[0].length ?? 0);
}

function lettersOf(text: string): Letter[] {
  const letters: Letter[] = [];
  let start = 0;
  let gap = "";
  for (const character of text) {
    const previous = letters.at(-1);
    if (previous && !gap && COMBINING_MARK.test(character)) previous.key += character;
    else if (LETTER_OR_DIGIT.test(character)) {
      letters.push({ key: character.toLowerCase(), start, gap });
      gap = "";
    } else gap += character;
    start += character.length;
  }
  return letters;
}

function longestRun(letters: readonly Letter[]): Run | null {
  let longest: Run | null = null;
  const longestPeriod = Math.min(LONGEST_PHRASE_LETTERS, Math.floor(letters.length / FEWEST_COPIES));
  for (let period = 1; period <= longestPeriod; period += 1) {
    let first = 0;
    for (let after = period; after <= letters.length; after += 1) {
      if (after < letters.length && letters[after]?.key === letters[after - period]?.key) continue;
      const run = { first, after, period };
      if (isLoop(letters, run) && (!longest || after - first > longest.after - longest.first)) longest = run;
      first = after - period + 1;
    }
  }
  return longest;
}

function isLoop(letters: readonly Letter[], { first, after, period }: Run): boolean {
  if (after - first < period * FEWEST_COPIES) return false;
  if (period === 1 && after - first > EXTRA_REPEATED_LETTERS && LETTER.test(letters[first]?.key ?? "")) return true;
  return (letters[after - 1]?.start ?? 0) - (letters[first + period]?.start ?? 0) >= EXTRA_COPIES_LENGTH;
}

function endOfFirstCopy(letters: readonly Letter[], earliest: number, period: number): number {
  let wordStart: number | null = null;
  for (let index = earliest + period - 1; index >= earliest; index -= 1) {
    const gap = letters[index]?.gap ?? "";
    if (SENTENCE_GAP.test(gap) && WORD_GAP.test(gap)) return index;
    if (WORD_GAP.test(gap) || WORD_GAP.test(letters[index - period]?.gap ?? "")) wordStart ??= index;
  }
  return wordStart ?? earliest;
}
