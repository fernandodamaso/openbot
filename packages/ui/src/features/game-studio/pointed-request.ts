const LONGEST_QUOTE = 2_000;
const POINTED_REQUEST = /^([\s\S]*)\n\n[^\n]*\n> ([^\n]*\d+% from the left, \d+% from the top[^\n]*)$/u;

export function quotedAppText(text: string): string {
  return text
    .slice(0, LONGEST_QUOTE)
    .split(/\r\n|\r|\n/u)
    .map((line) => `> ${line}`)
    .join("\n");
}

export function parsePointedRequest(request: string): { text: string; place: string } | null {
  const [, text, place] = POINTED_REQUEST.exec(request) ?? [];
  return text && place ? { text, place } : null;
}
