const CERTAIN_SWITCH_RATIO = 100;
const UNEXPECTED_LANGUAGE_MINIMUM_WORDS = 2;

export interface DetectedSpeechLanguage<Candidate> {
  candidate: Candidate;
  certainty: number;
}

export interface TinyAsrReading<Candidate, Word> {
  candidate: Candidate;
  words: Word[];
}

function saysTheSame(words: readonly { text: string }[], again: readonly { text: string }[]): boolean {
  const plain = (heard: readonly { text: string }[]) =>
    heard
      .map(({ text }) => text)
      .join("")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "");
  return plain(words) === plain(again);
}

export function readInConversationLanguage<Candidate extends { code: string }, Word extends { text: string }>({
  candidates,
  detected,
  expectedCode,
  detect,
  read,
  readAgain,
}: {
  candidates: readonly [Candidate, ...Candidate[]];
  detected: DetectedSpeechLanguage<Candidate> | null;
  expectedCode: string | undefined;
  detect: (candidates: readonly Candidate[]) => DetectedSpeechLanguage<Candidate> | null;
  read: (candidate: Candidate) => Word[];
  readAgain: (candidate: Candidate) => Word[];
}): TinyAsrReading<Candidate, Word> {
  const expected = candidates.find(({ code }) => code === expectedCode);
  const likely = detected?.candidate ?? expected ?? candidates[0];
  const expectedCertainty = expected && detected && likely !== expected ? (detect([expected])?.certainty ?? 0) : 0;
  const detectorTellsCloseLanguagesApart = detected !== null && expectedCertainty >= detected.certainty;
  const keepsLanguage =
    expected !== undefined &&
    (!detected ||
      likely === expected ||
      (!detectorTellsCloseLanguagesApart && detected.certainty < CERTAIN_SWITCH_RATIO * expectedCertainty));
  const first = keepsLanguage ? expected : likely;
  const second = first === likely ? expected : likely;
  const words = read(first);
  if (words.length > 0 && (first === likely || saysTheSame(words, readAgain(first))))
    return { candidate: first, words };
  if (second && second !== first) {
    const secondWords = read(second);
    if (secondWords.length > 0) return { candidate: second, words: secondWords };
  }
  if (words.length > 0) return { candidate: first, words };
  const others = candidates.filter((candidate) => candidate !== first && candidate !== second);
  const other = others.length > 1 ? detect(others)?.candidate : others[0];
  if (other) {
    const otherWords = read(other);
    if (otherWords.length >= UNEXPECTED_LANGUAGE_MINIMUM_WORDS) return { candidate: other, words: otherWords };
  }
  return { candidate: first, words: [] };
}
