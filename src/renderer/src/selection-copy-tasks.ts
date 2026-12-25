const TASK_ITEM = ".message-markdown-task";
const TASK_BOX = ".message-markdown-checkbox input";

export type NodeMarkers = ReadonlyMap<Node, string>;

interface TextMarker {
  readonly text: Text;
  readonly offset: number;
  readonly marker: string;
}

export interface TaskMarkers {
  readonly start: string;
  readonly inTexts: readonly TextMarker[];
  readonly byRange: ReadonlyMap<Range, NodeMarkers>;
}

const NO_MARKERS: TaskMarkers = { start: "", inTexts: [], byRange: new Map() };

export function selectedTaskMarkers(ranges: readonly Range[]): TaskMarkers {
  if (!ranges.some(holdsTaskItem)) return NO_MARKERS;
  const owners = new Set<Element | null>();
  const inTexts: TextMarker[] = [];
  const byRange = new Map<Range, NodeMarkers>();
  let start = "";
  for (const range of ranges) {
    const byNode = new Map<Node, string>();
    let opensRange = true;
    for (const text of selectedTexts(range)) {
      const item = text.parentElement?.closest(TASK_ITEM) ?? null;
      const seen = owners.has(item);
      if (!seen && !isSelectable(text)) continue;
      const continued = !opensRange && item?.contains(range.startContainer) === true;
      opensRange = false;
      if (seen) continue;
      const opensSelection = owners.size === 0;
      owners.add(item);
      const marker = continued ? "" : taskMarker(text, item);
      if (!marker) continue;
      byNode.set(markedNode(text), marker);
      if (opensSelection) start = marker;
      else inTexts.push({ text, offset: firstWordOffset(text, range), marker });
    }
    byRange.set(range, byNode);
  }
  return owners.size > 1 ? { start, inTexts, byRange } : NO_MARKERS;
}

export function markedSelectionText(selection: Selection, markers: TaskMarkers): string {
  for (const { text, offset, marker } of markers.inTexts) text.insertData(offset, marker);
  try {
    return selection.toString();
  } finally {
    for (const { text, offset, marker } of markers.inTexts) text.deleteData(offset, marker.length);
  }
}

export function withStartMarker(text: string, markers: TaskMarkers): string {
  return markers.start ? text.replace(/^\s*/u, (indent) => indent + markers.start) : text;
}

function taskMarker(text: Text, item: Element | null): "" | "[x] " | "[ ] " {
  if (!item || text.parentElement?.closest("li") !== item) return "";
  const box = item.querySelector<HTMLInputElement>(TASK_BOX);
  if (!box) return "";
  return box.checked ? "[x] " : "[ ] ";
}

function firstWordOffset(text: Text, range: Range): number {
  const start = text === range.startContainer ? range.startOffset : 0;
  return start + text.data.slice(start).search(/\S/u);
}

function holdsTaskItem(range: Range): boolean {
  const common = range.commonAncestorContainer;
  const element = common instanceof Element ? common : common.parentElement;
  return element !== null && (element.closest(TASK_ITEM) ?? element.querySelector(TASK_ITEM)) !== null;
}

function* selectedTexts(range: Range): Generator<Text> {
  const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
  for (let node: Node | null = walker.root; node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !range.intersectsNode(node)) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.data.length;
    if (node.data.slice(start, end).trim()) yield node;
  }
}

function isSelectable(text: Text): boolean {
  const owner = text.parentElement;
  if (!owner || owner.closest('[aria-hidden="true"]') || owner.getClientRects().length === 0) return false;
  return getComputedStyle(owner).visibility === "visible" && inheritedUserSelect(owner) !== "none";
}

function inheritedUserSelect(owner: Element): string {
  for (let element: Element | null = owner; element; element = element.parentElement) {
    const { userSelect } = getComputedStyle(element);
    if (userSelect !== "auto") return userSelect;
  }
  return "auto";
}

function markedNode(text: Text): Node {
  const block = text.parentElement?.closest("pre, .katex");
  let node: Node = block ?? text;
  while (node.parentElement && getComputedStyle(node.parentElement).display.startsWith("inline")) {
    node = node.parentElement;
  }
  return node;
}
