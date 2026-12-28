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

export function htmlToText(html: string): string {
  const visible = withoutElements(html, /<(style|script)/giu, (name) => `[^>]*>[\\s\\S]*?</${name}>`).replace(
    /<br\s*\/?>|<\/(p|div|li|tr|h[1-6])>/giu,
    "\n",
  );
  return decodeEntities(replaceTags(visible, /<[^>]+>/gu, ""))
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
