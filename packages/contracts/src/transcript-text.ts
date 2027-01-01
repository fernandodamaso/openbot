const NO_SPACE_CHARACTER =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u303f\uff01-\uff60]/u;

const NO_SPACE_ENDING = new RegExp(`${NO_SPACE_CHARACTER.source}[\\P{L}\\p{Lm}]*$`, "u");

export function withSpaceAfterTranscript(text: string): string {
  return NO_SPACE_ENDING.test(text) ? text : `${text} `;
}

export function joinTranscriptText(left: string, right: string): string {
  if (!left || !right) return left || right;
  const noSpace = NO_SPACE_CHARACTER.test(left.at(-1) ?? "") && NO_SPACE_CHARACTER.test(right[0] ?? "");
  return noSpace ? `${left}${right}` : `${left} ${right}`;
}

export function joinTranscriptSegments(segments: readonly string[]): string {
  return segments.reduce((text, segment) => joinTranscriptText(text, segment.trim()), "");
}
