const CONVERSATION_LANGUAGE_MINIMUM_WORDS = 2;

export function setsConversationLanguage(text: string): boolean {
  let words = 0;
  for (const { isWordLike } of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)) {
    if (isWordLike) words += 1;
    if (words >= CONVERSATION_LANGUAGE_MINIMUM_WORDS) return true;
  }
  return false;
}
