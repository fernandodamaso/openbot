type PageWindow = Window & typeof globalThis;

const INLINE_TAGS = new Set(["a", "b", "code", "del", "em", "i", "s", "strong", "sub", "sup", "u"]);
const BLOCK_TAGS = new Set([
  "blockquote",
  "caption",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "li",
  "ol",
  "p",
  "pre",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);
const SKIPPED_TAGS =
  "audio, canvas, iframe, input, noscript, object, script, select, style, svg, template, textarea, video";
const TAGS_WITHOUT_TEXT = new Set(["hr", "td", "th"]);
const WRAPPED_BLOCKS = "h1, h2, h3, h4, h5, h6, ol, pre, table, ul";
const CLOSED_DETAILS = "details:not([open])";
const BOLD_TAGS = "b, strong, th, h1, h2, h3, h4, h5, h6";
const KEPT_ATTRIBUTES = ["colspan", "rowspan", "start"];
const PICTURE_ATTRIBUTES = ["src", "alt", "width", "height"];
const SAFE_LINK = /^(https?|mailto):/iu;
const PICTURE_DATA = /^data:image\//iu;

export function copyPreviewStructure(page: Document): void {
  page.addEventListener("copy", (event) => writeSelection(event, page));
  page.addEventListener("cut", (event) => writeSelection(event, page));
}

function writeSelection(event: ClipboardEvent, page: Document): void {
  const view = page.defaultView;
  const selection = page.getSelection();
  if (!view || !event.clipboardData || !selection || selection.isCollapsed) return;
  if (page.activeElement?.closest("input, textarea, select")) return;
  const editable = page.activeElement?.closest('[contenteditable]:not([contenteditable="false"])');
  if (event.type === "cut" && !editable) return;
  const text = selection.toString();
  if (!text.trim()) return;
  const copy = page.createElement("div");
  for (let index = 0; index < selection.rangeCount; index += 1) {
    copy.append(copyRange(selection.getRangeAt(index), page, view));
  }
  if (!copy.textContent?.trim()) return;
  event.clipboardData.setData("text/plain", text);
  event.clipboardData.setData("text/html", copy.innerHTML);
  event.preventDefault();
  if (event.type === "cut") page.execCommand("delete");
}

function copyRange(range: Range, page: Document, view: PageWindow): Node {
  const common = range.commonAncestorContainer;
  const root = common instanceof view.Element ? common : common.parentElement;
  let copy: Node = page.createDocumentFragment();
  if (!root) return copy;
  if (common instanceof view.Text) copyText(common, copy, range, view);
  else copyChildren(root, copy, range, view);
  const wrapped = wrappedBlock(root, range);
  let insideBlock = false;
  let bold = isBold(view.getComputedStyle(root)) ? root.closest(BOLD_TAGS) : null;
  for (let element: Element | null = root; element && element !== page.body; element = element.parentElement) {
    const tag = element.localName;
    const inline = INLINE_TAGS.has(tag);
    if (inline ? !insideBlock || wrapped?.contains(element) : BLOCK_TAGS.has(tag) && wrapped?.contains(element)) {
      const shell = keptElement(element, page);
      shell.append(copy);
      copy = shell;
      if (element === bold) bold = null;
    }
    if (!inline && view.getComputedStyle(element).display !== "inline") insideBlock = true;
  }
  if (!bold) return copy;
  const shell = page.createElement("b");
  shell.append(copy);
  return shell;
}

function wrappedBlock(root: Element, range: Range): Element | null {
  const block = root.closest(`p, div, blockquote, caption, li, td, th, tr, tbody, thead, tfoot, ${WRAPPED_BLOCKS}`);
  if (!block) return null;
  if (block.matches("tr, tbody, thead, tfoot")) return block.closest("table");
  if (block.matches("li")) return isWhole(block, range) ? block.closest("ol, ul") : null;
  return block.matches(WRAPPED_BLOCKS) ? block : null;
}

function isWhole(element: Element, range: Range): boolean {
  return range.toString().trim() === element.textContent?.trim();
}

function copyChildren(parent: Element, into: Node, range: Range, view: PageWindow): void {
  for (const child of parent.childNodes) {
    if (!range.intersectsNode(child)) continue;
    if (child instanceof view.Text) copyText(child, into, range, view);
    else if (child instanceof view.Element) copyElement(child, into, range, view);
  }
}

function copyElement(element: Element, into: Node, range: Range, view: PageWindow): void {
  const style = view.getComputedStyle(element);
  if (element.matches(SKIPPED_TAGS) || style.display === "none") return;
  if (element.matches(`${CLOSED_DETAILS} > :not(summary)`)) return;
  const tag = element.localName;
  const page = element.ownerDocument;
  if (tag === "br") {
    into.appendChild(page.createElement("br"));
    return;
  }
  if (tag === "img") {
    if (PICTURE_DATA.test(element.getAttribute("src") ?? "")) into.appendChild(keptElement(element, page));
    return;
  }
  const ownLine = !/^(inline|contents)/u.test(style.display);
  const kept = INLINE_TAGS.has(tag) || BLOCK_TAGS.has(tag);
  const line = ownLine && !BLOCK_TAGS.has(tag) ? page.createElement("div") : null;
  const copy = kept ? keptElement(element, page) : line;
  copyChildren(element, copy ?? into, range, view);
  if (!copy || !(TAGS_WITHOUT_TEXT.has(tag) || hasContent(copy))) return;
  if (line && line !== copy) line.append(copy);
  into.appendChild(line ?? copy);
}

function copyText(node: Text, into: Node, range: Range, view: PageWindow): void {
  const owner = node.parentElement;
  if (!owner || owner.matches(CLOSED_DETAILS)) return;
  const style = view.getComputedStyle(owner);
  if (style.userSelect === "none" || style.visibility !== "visible") return;
  const start = node === range.startContainer ? range.startOffset : 0;
  const end = node === range.endContainer ? range.endOffset : node.data.length;
  const value = node.data.slice(start, end);
  if (!value) return;
  const page = node.ownerDocument;
  let target = into;
  if (isBold(style) && !owner.closest(BOLD_TAGS)) {
    target = target.appendChild(page.createElement("b"));
  }
  if (style.fontStyle === "italic" && !owner.closest("i, em")) target = target.appendChild(page.createElement("i"));
  const preformatted = !owner.closest("pre") && /^(pre|break-spaces)/u.test(style.whiteSpace);
  const lines = preformatted ? value.split("\n") : [value];
  const keepsSpaces = preformatted && style.whiteSpace !== "pre-line";
  lines.forEach((line, index) => {
    if (index > 0) target.appendChild(page.createElement("br"));
    target.appendChild(page.createTextNode(keepsSpaces ? fixedSpaces(line) : line));
  });
}

function isBold(style: CSSStyleDeclaration): boolean {
  return Number(style.fontWeight) >= 600;
}

function fixedSpaces(line: string): string {
  return line.replace(/\t/gu, "\u00a0".repeat(4)).replace(/^ +| (?= )/gu, (spaces) => "\u00a0".repeat(spaces.length));
}

function keptElement(source: Element, page: Document): HTMLElement {
  const copy = page.createElement(source.localName);
  for (const name of source.localName === "img" ? PICTURE_ATTRIBUTES : KEPT_ATTRIBUTES) {
    const value = source.getAttribute(name);
    if (value) copy.setAttribute(name, value);
  }
  const link = source.localName === "a" ? source.getAttribute("href") : null;
  if (link && SAFE_LINK.test(link)) copy.setAttribute("href", link);
  return copy;
}

function hasContent(copy: Element): boolean {
  return Boolean(copy.textContent) || copy.querySelector("img, hr, br") !== null;
}
