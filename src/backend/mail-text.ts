import { decodeEntities, escapeHtml, replaceTags, withoutComments, withoutElements } from "./html-text";

const BLOCK_TAGS =
  /<\s*(?:\/\s*)?(?:p|div|br|tr|li|ul|ol|table|h[1-6]|blockquote|section|article|header|footer|hr|pre)\b[^>]*>/giu;

export function closingTag(name: string): string {
  return `[\\s\\S]*?<\\s*/\\s*${name}\\s*>`;
}

export function htmlToText(html: string): string {
  const visible = withoutElements(
    withoutComments(html),
    /<\s*(script|style|head|title|template)\b/giu,
    closingTag,
  ).replace(/<\s*(?:script|style|head)\b[\s\S]*$/iu, "");
  const stripped = replaceTags(replaceTags(visible, BLOCK_TAGS, "\n"), /<[^>]*>/gu, "");
  return collapseBlankLines(
    decodeEntities(stripped)
      .split("\n")
      .map((line) => line.replace(/[ \t\f\v ]+/gu, " ").trim())
      .join("\n"),
  );
}

export function plainAsHtml(text: string): string {
  return `<div>${escapeHtml(text).replace(/\r?\n/gu, "<br>")}</div>`;
}

const XML_DECLARATION = /^<\?xml\b[^>]*>\s*/iu;
const PAGE_START = /^<(?:!doctype\s+html|html|head|body)(?=[\s>])[^>]*>\s*<\/?[a-z]/iu;
const MAX_PAGES = 20;
const TAG_NAME = /<(!doctype|\/?[a-z][^\s/>]*)/iuy;
const QUOTE_OR_TAG_END = /=\s*["']|>/gu;
const PAGE_CLOSING = /<\/(?:html|body)\s*>/iu;
const WRITTEN_ADDRESS = /@|^(?:https?|mailto):/u;
const HIDES_ITS_TEXT =
  /^(?:script|style|title|textarea|noscript|iframe|xmp|noembed|noframes|template|select|plaintext)$/u;
const HIDES_ITS_CONTENT =
  /^(?:button|object|applet|video|audio|dialog|details|portal|frameset|noscript|template|select|svg|math)$/u;
const DRAWING = /^(?:svg|math)$/u;
const HAS_NO_CONTENT = /^(?:area|base|br|col|embed|frame|hr|img|input|link|meta|param|source|track|wbr)$/u;
const END_MARK = "\uE000";
const TEXT_AFTER_PAGE = `<div>${END_MARK}</div></script></style></head></title></template>`;

function pageSource(text: string): string {
  const start = text.trimStart().replace(XML_DECLARATION, "");
  return start.startsWith("<") ? withoutComments(start).trimStart() : "";
}

export function startsAsHtmlPage(text: string): boolean {
  return PAGE_START.test(pageSource(text));
}

function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

function tagEnd(text: string, from: number): number | null {
  for (let at = from; ; ) {
    const stop = matchAt(QUOTE_OR_TAG_END, text, at);
    if (!stop) return null;
    const next = stop.index + stop[0].length;
    if (stop[0] === ">") return next;
    const close = text.indexOf(stop[0].slice(-1), next);
    if (close === -1) return null;
    at = close + 1;
  }
}

interface PageTag {
  name: string;
  end: number;
}

function readTag(text: string, at: number, [opening, written = ""]: RegExpExecArray): PageTag | null {
  const name = written.toLowerCase();
  const end = tagEnd(text, at + opening.length);
  if (end === null || !HIDES_ITS_TEXT.test(name)) return end === null ? null : { name, end };
  const close = matchAt(new RegExp(`</${name}\\s*>`, "giu"), text, end);
  return close && { name, end: close.index + close[0].length };
}

function pageLength(text: string): number | null {
  let bodyEnd: number | null = null;
  let previous = "";
  let at = text.indexOf("<");
  while (at !== -1) {
    let end = at + 1;
    const tag = matchAt(TAG_NAME, text, at);
    if (text.startsWith("<!--", at)) {
      const close = text.indexOf("-->", at + 4);
      if (close === -1) return bodyEnd;
      end = close + 3;
    } else if (tag) {
      const read = readTag(text, at, tag);
      if (!read) return bodyEnd;
      const { name } = read;
      end = read.end;
      const opensAgain =
        (name === "!doctype" && previous !== "") || (name === "html" && previous !== "" && previous !== "!doctype");
      if (opensAgain || WRITTEN_ADDRESS.test(name)) return bodyEnd;
      previous = name;
    }
    if (PAGE_CLOSING.test(text.slice(at + 1, end))) return bodyEnd;
    if (previous === "/html") return end;
    if (previous === "/body") bodyEnd ??= end;
    at = text.indexOf("<", end);
  }
  return bodyEnd;
}

function leavesContentOpen(page: string): boolean {
  const text = withoutComments(page);
  const open: string[] = [];
  let drawings = 0;
  for (let at = text.indexOf("<"); at !== -1; ) {
    const tag = matchAt(TAG_NAME, text, at);
    const name = (tag?.[1] ?? "").toLowerCase();
    const hides = HIDES_ITS_CONTENT.test(name);
    const tagStop = tag && (hides || drawings ? tagEnd(text, at + 1) : readTag(text, at, tag)?.end);
    if (tag && !tagStop) return true;
    const end = tagStop ?? at + 1;
    const isEmpty = drawings
      ? text.startsWith("/>", end - 2)
      : HAS_NO_CONTENT.test(name.replace("/", "")) || HIDES_ITS_TEXT.test(name);
    if (hides || (open.length > 0 && name && !isEmpty)) {
      const closed = name.startsWith("/") ? name.slice(1) : null;
      if (closed === null) open.push(name);
      else if (open.pop() !== closed) return true;
      if (DRAWING.test(closed ?? name)) drawings += closed === null ? 1 : -1;
    }
    at = text.indexOf("<", end);
  }
  return open.length > 0;
}

function hidesTextAfter(page: string): boolean {
  return leavesContentOpen(page) || !htmlToText(`${page}\n${TEXT_AFTER_PAGE}`).endsWith(END_MARK);
}

function firstPage(text: string): string | null {
  const length = startsAsHtmlPage(text) ? pageLength(text) : null;
  if (length === null) return null;
  const page = text.slice(0, length);
  if (text.slice(length).trim() && hidesTextAfter(page)) return null;
  return htmlToText(page) ? page : null;
}

export function htmlOfPlainPage(text: string): string | null {
  const pages: string[] = [];
  let rest = text;
  for (let page = firstPage(rest); page !== null && pages.length < MAX_PAGES; page = firstPage(rest)) {
    pages.push(page);
    rest = rest.slice(page.length).trim();
  }
  if (pages.length === 0) return null;
  return [...pages, ...(rest ? [plainAsHtml(rest)] : [])].join("\n");
}

export function collapseBlankLines(text: string): string {
  return text
    .replace(/\r\n?/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

const LEADING_MIME_HEADERS = /^(?:(?:content-[a-z-]+|mime-version)[ \t]*:[^\n]*\n(?:[ \t][^\n]*\n)*)+[ \t]*\n/iu;
const TEXT_PART_TYPE = /^content-type[ \t]*:[ \t]*text\/(?:plain|html)\b/imu;

export function withoutLeadingMimeHeaders(text: string): string {
  const block = LEADING_MIME_HEADERS.exec(`${text}\n\n`)?.[0];
  return block && TEXT_PART_TYPE.test(block) ? text.slice(block.length).trimStart() : text;
}

const INVISIBLE_FILLER = /\u00AD|\u034F|\u200B|\u2060|\uFEFF/gu;
const LONE_JOINERS = /(?<!\S)(?:\u200C|\u200D)+|(?<!\u200C|\u200D)(?:\u200C|\u200D)+(?!\S)/gu;

function withoutFiller(text: string): string {
  const visible = text.replace(INVISIBLE_FILLER, "").replace(LONE_JOINERS, "");
  return collapseBlankLines(
    visible
      .split("\n")
      .map((line) => line.replace(/\s+/gu, " ").trim())
      .join("\n"),
  );
}

const WEB_ADDRESS = /\b(?:https?:\/\/|www\.)[^\s<>"]+/giu;
const STUB_TEXT_CHARS = 500;
const RICHER_HTML_FACTOR = 3;

function comparableText(text: string): string {
  return text.replace(WEB_ADDRESS, " ").replace(/\s+/gu, " ").trim().toLowerCase();
}

function saysMuchMore(htmlText: string, plain: string): boolean {
  const longHtml = comparableText(htmlText);
  const shortPlain = comparableText(plain);
  if (shortPlain === "") return longHtml !== "";
  if (longHtml.length < shortPlain.length * RICHER_HTML_FACTOR) return false;
  return shortPlain.length <= STUB_TEXT_CHARS || longHtml.includes(shortPlain);
}

export function richerHtmlText(plain: string, html: string, readable: (text: string) => string): string | null {
  if (html.length < comparableText(plain).length * RICHER_HTML_FACTOR) return null;
  const whole = withoutFiller(htmlToText(html));
  if (!saysMuchMore(whole, plain)) return null;
  const shown = readable(whole);
  return saysMuchMore(shown, readable(plain)) ? shown : null;
}
