const UNSPACED =
  "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}";
const UNSPACED_WORD = new RegExp(`[${UNSPACED}]`, "u");
const WORD = new RegExp(`[${UNSPACED}]|[^\\s.,!?;:…"'“”‘’()、。，！？：；${UNSPACED}]+`, "gu");
const SENTENCE = /[^.!?。！？\n]*(?:[.!?](?!\s|$)[^.!?。！？\n]*)*[.!?。！？\n]*\s*/gu;
const UNSPACED_WEIGHT = 0.4;
const MIN_ECHO_WORDS = 5;

const wordsOf = (text: string): string[] => text.toLocaleLowerCase().match(WORD) ?? [];

export function startsReply(text: string, reply: string): boolean {
  const said = wordsOf(text);
  const spoken = wordsOf(reply);
  return said.length > 0 && said.every((word, at) => word === spoken[at]);
}

export function withoutReplyEcho(text: string, reply: string): string {
  const sentences = text.match(SENTENCE) ?? [];
  const spoken = wordsOf(reply);
  let heard = "";
  let echo = "";
  let count = 0;
  let at = 0;
  for (const sentence of sentences) {
    for (const word of wordsOf(sentence)) {
      if (word !== spoken[at]) return text.slice(echo.length);
      at += 1;
      count += UNSPACED_WORD.test(word) ? UNSPACED_WEIGHT : 1;
    }
    heard += sentence;
    if (count >= MIN_ECHO_WORDS) echo = heard;
  }
  return text.slice(echo.length);
}
