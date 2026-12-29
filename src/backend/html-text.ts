export function withoutComments(html: string): string {
  let kept = "";
  let at = 0;
  for (;;) {
    const start = html.indexOf("<!--", at);
    const end = start === -1 ? -1 : html.indexOf("-->", start + 4);
    if (end === -1) return kept + html.slice(at);
    kept += html.slice(at, start);
    at = end + 3;
  }
}

export function withoutElements(html: string, opening: RegExp, restPattern: (name: string) => string): string {
  const rests = new Map<string, RegExp | null>();
  let kept = "";
  let at = 0;
  for (const match of html.matchAll(opening)) {
    if (match.index < at) continue;
    const name = (match[1] ?? "").toLowerCase();
    const known = rests.get(name);
    if (known === null) continue;
    const rest = known ?? new RegExp(restPattern(name), "iuy");
    rest.lastIndex = match.index + match[0].length;
    const closed = rest.test(html);
    rests.set(name, closed ? rest : null);
    if (!closed) continue;
    kept += html.slice(at, match.index);
    at = rest.lastIndex;
  }
  return kept + html.slice(at);
}

export function replaceTags(html: string, tag: RegExp, replacement: string): string {
  const end = html.lastIndexOf(">") + 1;
  return html.slice(0, end).replace(tag, replacement) + html.slice(end);
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  copy: "©",
  reg: "®",
  trade: "™",
  euro: "€",
  bull: "•",
  middot: "·",
  zwnj: "",
  zwj: "",
  shy: "",
};

function codePointText(value: number): string {
  return Number.isInteger(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : "";
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/giu, (entity, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) return codePointText(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return codePointText(Number.parseInt(body.slice(1), 10));
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

const ANY_TAG = /<[^>]+>/gu;
const LINK_OR_ANY_TAG = /<a\s[^<>"']*(?:(?:"[^"<]*"|'[^'<]*')[^<>"']*)*>|<[^>]+>/giu;

function withLineBreaks(html: string): string {
  return withoutElements(html, /<(style|script)/giu, (name) => `[^>]*>[\\s\\S]*?</${name}>`).replace(
    /<br\s*\/?>|<\/(p|div|li|tr|h[1-6])>/giu,
    "\n",
  );
}

export function htmlToText(html: string): string {
  return decodeEntities(replaceTags(withLineBreaks(html), ANY_TAG, ""))
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

export interface TextLink {
  at: number;
  address: string;
  hasText: boolean;
}

function linkAddress(tag: string): string | null {
  for (const [, name, value = ""] of tag.matchAll(/([^\s=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]*))?/gu)) {
    if (name?.toLowerCase() !== "href") continue;
    const address = decodeEntities(value.replace(/^(["'])(.*)\1$/su, "$2")).trim();
    return /^(?:https?:\/\/|mailto:)/iu.test(address) && URL.canParse(address) ? new URL(address).href : null;
  }
  return null;
}

function saysAddress(label: string, address: string): boolean {
  return `mailto:${label}` === address || (URL.canParse(label) && new URL(label).href === address);
}

export function htmlToTextWithLinks(html: string): { text: string; links: TextLink[] } {
  const visible = withLineBreaks(withoutComments(html));
  const parts: string[] = [];
  const links: TextLink[] = [];
  let length = 0;
  let lastTwo = "";
  const append = (piece: string) => {
    let part = piece.replace(/\n{3,}/gu, "\n\n");
    if (length === 0) part = part.trimStart();
    else if (lastTwo === "\n\n") part = part.replace(/^\n+/u, "");
    else if (lastTwo.endsWith("\n")) part = part.replace(/^\n{2,}/u, "\n");
    parts.push(part);
    length += part.length;
    lastTwo = (lastTwo + part).slice(-2);
  };
  let address: string | null = null;
  let pending: string[] = [];
  const closeLink = () => {
    const label = pending.join("");
    const shown = label.trimEnd();
    append(shown);
    const words = shown.trim();
    if (address && !saysAddress(words, address)) links.push({ at: length, address, hasText: words !== "" });
    append(label.slice(shown.length));
    pending = [];
    address = null;
  };
  let at = 0;
  for (const match of visible.slice(0, visible.lastIndexOf(">") + 1).matchAll(LINK_OR_ANY_TAG)) {
    pending.push(decodeEntities(visible.slice(at, match.index)));
    at = match.index + match[0].length;
    if (!/^<\/?a[\s>]/iu.test(match[0])) continue;
    closeLink();
    address = linkAddress(match[0]);
  }
  pending.push(decodeEntities(visible.slice(at)));
  closeLink();
  const text = parts.join("").trimEnd();
  return { text, links: links.map((link) => ({ ...link, at: Math.min(link.at, text.length) })) };
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
