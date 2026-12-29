const GRAPHEME_FALLBACK =
  /\p{Regional_Indicator}{2}|\P{M}[\p{M}\p{Emoji_Modifier}]*(?:‍\P{M}[\p{M}\p{Emoji_Modifier}]*)*/gu;
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/u;
const segmenter = Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

export function graphemes(text: string): string[] {
  if (text.length === 0) return [];
  if (PRINTABLE_ASCII.test(text)) return text.split("");
  if (segmenter) return Array.from(segmenter.segment(text), (part) => part.segment);
  return text.match(GRAPHEME_FALLBACK) ?? [];
}

export function graphemeCount(text: string): number {
  if (text.length === 0) return 0;
  if (PRINTABLE_ASCII.test(text)) return text.length;
  if (segmenter) {
    let count = 0;
    for (const _part of segmenter.segment(text)) count += 1;
    return count;
  }
  return text.match(GRAPHEME_FALLBACK)?.length ?? 0;
}
