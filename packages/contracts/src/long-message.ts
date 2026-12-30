export const LONG_MESSAGE_CHARACTERS = 20_000;
const MESSAGE_PREVIEW_CHARACTERS = 3_000;
const STREAMED_LINE_END_CHARACTERS = 2_000;

function textStart(text: string, end: number): string {
  const last = text.charCodeAt(end - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end).trimEnd();
}

export function longMessagePreview(text: string): string {
  const lineEnd = text.lastIndexOf("\n", MESSAGE_PREVIEW_CHARACTERS);
  return textStart(text, lineEnd > MESSAGE_PREVIEW_CHARACTERS / 2 ? lineEnd : MESSAGE_PREVIEW_CHARACTERS);
}

export function streamedMessageStart(text: string): string {
  const latestEnd = LONG_MESSAGE_CHARACTERS + STREAMED_LINE_END_CHARACTERS;
  const lineEnd = text.slice(0, latestEnd).indexOf("\n", LONG_MESSAGE_CHARACTERS);
  if (lineEnd < 0 && text.length <= latestEnd) return text;
  const start = textStart(text, lineEnd < 0 ? latestEnd : lineEnd);
  return start.length < text.trimEnd().length ? start : text;
}
