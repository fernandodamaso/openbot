import { blobDataUrl } from "@openbot/ui/blob-data-url";
import {
  type DrawingBox,
  type DrawingSheet,
  type FoundSheet,
  type FoundWindow,
  SHEET_NAMES,
  type SheetName,
} from "@openbot/ui/features/account/window-drawing";

interface ReadSheet extends FoundSheet {
  area: DOMRect;
}

const APP_WINDOW = ".app-window";
const SPLASH = ".app-loading";
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const AGENT_LIST_PANE = '.app-frame[data-narrow-pane="workspace"]';
const PAGE_LOADING = "[data-page-loading], .server-connection-workspace > .app-loading";
const NARROW_WINDOW = "(max-width: 720px)";
const SMALLEST_PLACE = 20;
const SMALLEST_AVATAR = 12;
const MARK_LIMIT = 400;
const PICTURE_SIZE = 96;
const PROBE_SIZE = 16;
const PICTURE_TRIES = 10;
const PICTURE_RETRY_MS = 30;
const FEWEST_PAINTED = 0.2;
const INLINED_LIMIT = 64;
const RENDERED_PICTURES_LIMIT = 128;
const HOST_PICTURE = /^openbot-(?:remote-)?(?:avatar|server-logo):/;
const CARD_LIFT = 46;

const PAGE = ":is(main, .conversation-panel)";

const TARGETS: Record<SheetName, string> = {
  window: APP_WINDOW,
  rail: "nav.window-rail, aside.server-rail",
  sidebar: "aside.sidebar",
  chat: PAGE,
  agent: ".sidebar .agent-row",
  asked: ".message-bubble-colored .ui-bubble-content",
  answer: ".ui-bubble-variant-muted .ui-bubble-content",
  composer: ".composer",
  card: `${PAGE} :is(.message-attachment, .awaiting-replies, .first-agent-suggestion-card, .ui-input, .ui-textarea)`,
};

const MOST: Record<SheetName, number> = {
  window: 1,
  rail: 2,
  sidebar: 1,
  chat: 1,
  agent: 14,
  asked: 4,
  answer: 6,
  composer: 1,
  card: 10,
};

const PICTURES = ".agent-avatar, .server-rail img, .window-rail img";
const SKIPPED_ELEMENTS = `${PICTURES}, ${SPLASH}, [hidden], .conversation-covered`;

const HEIGHTS: Record<SheetName, (nth: number) => number> = {
  window: () => 0,
  rail: (nth) => 110 + nth * 44,
  sidebar: () => 200,
  chat: () => 90,
  agent: (nth) => Math.max(236, 330 - nth * 24),
  asked: () => 290,
  answer: (nth) => Math.max(150, 210 - nth * 24),
  composer: () => 250,
  card: () => 0,
};

interface DrawnEntry {
  signature: string | undefined;
  picture: string | undefined;
}

const inlined = new Map<string, Promise<string>>();
const renderedPictures = new Map<string, string>();
const drawn = new WeakMap<Element, DrawnEntry>();

function lruGet<T>(cache: Map<string, T>, key: string): T | undefined {
  const value = cache.get(key);
  if (value === undefined) return undefined;
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function lruSet<T>(cache: Map<string, T>, key: string, value: T, limit: number): void {
  if (cache.has(key)) cache.delete(key);
  while (cache.size >= limit) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  cache.set(key, value);
}

function overlap(one: DOMRect, two: DOMRect): DOMRect {
  const x = Math.max(one.x, two.x);
  const y = Math.max(one.y, two.y);
  return new DOMRect(
    x,
    y,
    Math.max(0, Math.min(one.right, two.right) - x),
    Math.max(0, Math.min(one.bottom, two.bottom) - y),
  );
}

function within(outer: DOMRect, inner: DOMRect): DrawingBox {
  return {
    x: Math.round(inner.x - outer.x),
    y: Math.round(inner.y - outer.y),
    width: Math.round(inner.width),
    height: Math.round(inner.height),
  };
}

function createLayoutReader(app: HTMLElement): {
  visibleArea: (element: Element) => DOMRect;
  styleOf: (element: Element) => CSSStyleDeclaration;
} {
  const appRect = app.getBoundingClientRect();
  const emptyRect = new DOMRect(0, 0, 0, 0);
  const known = new Map<Element, DOMRect>([[app, appRect]]);
  const styles = new Map<Element, CSSStyleDeclaration>();
  function styleOf(element: Element): CSSStyleDeclaration {
    const cached = styles.get(element);
    if (cached) return cached;
    const computed = getComputedStyle(element);
    styles.set(element, computed);
    return computed;
  }
  function visibleArea(element: Element): DOMRect {
    const cached = known.get(element);
    if (cached) return cached;
    const style = styleOf(element);
    if (style.display === "none" || style.opacity === "0") {
      known.set(element, emptyRect);
      return emptyRect;
    }
    const parent = element.parentElement;
    const inherited = parent ? visibleArea(parent) : appRect;
    if (!inherited.width || !inherited.height) {
      known.set(element, emptyRect);
      return emptyRect;
    }
    const clips = style.overflow !== "visible";
    const area = clips ? overlap(inherited, element.getBoundingClientRect()) : inherited;
    known.set(element, area);
    return area;
  }
  return { visibleArea, styleOf };
}

function lineBox(text: DOMRect): DOMRect {
  const height = Math.min(8, text.height * 0.5);
  return new DOMRect(text.x, text.y + (text.height - height) / 2, text.width, height);
}

function ownerSheet(sheets: Map<Element, ReadSheet>, element: Element): ReadSheet | undefined {
  let owner: Element | null = element;
  while (owner && !sheets.has(owner)) owner = owner.parentElement;
  return owner && !owner.matches(TARGETS.window) ? sheets.get(owner) : undefined;
}

function pictureCorner(image: HTMLImageElement, avatar: Element): string {
  const own = getComputedStyle(image).borderRadius;
  return own === "0px" ? getComputedStyle(avatar).borderRadius : own;
}

function readAvatars(
  app: HTMLElement,
  sheets: Map<Element, ReadSheet>,
  visibleArea: (element: Element) => DOMRect,
): void {
  [...app.querySelectorAll(PICTURES)].forEach((avatar, index) => {
    const source = avatar.matches("img") ? avatar : (avatar.querySelector("svg, img") ?? avatar);
    const sheet = avatar.closest(SPLASH) ? undefined : ownerSheet(sheets, avatar);
    const full = source.getBoundingClientRect();
    const seen = overlap(full, visibleArea(avatar));
    if (!sheet || seen.width < SMALLEST_AVATAR || seen.height < SMALLEST_AVATAR) return;
    sheet.marks.push({
      name: "avatar",
      box: within(sheet.area, full),
      bare: within(sheet.area, avatar.getBoundingClientRect()),
      tint: index % 3,
      corner: source instanceof HTMLImageElement ? pictureCorner(source, avatar) : undefined,
      source,
    });
  });
}

function readMarks(
  app: HTMLElement,
  sheets: Map<Element, ReadSheet>,
  visibleArea: (element: Element) => DOMRect,
  styleOf: (element: Element) => CSSStyleDeclaration,
): void {
  const hasOffsetParent =
    app.offsetParent !== null ||
    (app.firstElementChild instanceof HTMLElement && app.firstElementChild.offsetParent !== null);
  const checkedVisible = new Map<Element, boolean>();
  const range = document.createRange();

  function isVisible(element: Element): boolean {
    const cached = checkedVisible.get(element);
    if (cached !== undefined) return cached;
    if (hasOffsetParent && element instanceof HTMLElement && element.offsetParent === null) {
      const style = styleOf(element);
      if (style.position !== "fixed" && style.display !== "contents") {
        checkedVisible.set(element, false);
        return false;
      }
    }
    const visible =
      typeof element.checkVisibility === "function"
        ? element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        : true;
    checkedVisible.set(element, visible);
    return visible;
  }

  const walker = document.createTreeWalker(app, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) => {
    if (!(node instanceof Element)) return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    if (node.namespaceURI === SVG_NAMESPACE && !(node instanceof SVGSVGElement)) return NodeFilter.FILTER_REJECT;
    if (node.matches(SKIPPED_ELEMENTS)) return NodeFilter.FILTER_REJECT;
    if (node instanceof HTMLElement && node.style.display === "none") return NodeFilter.FILTER_REJECT;
    const area = visibleArea(node);
    return area.width && area.height ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
  });
  let count = 0;
  while (count < MARK_LIMIT && walker.nextNode()) {
    const node = walker.currentNode;
    const isIcon = node instanceof SVGSVGElement;
    const element = node instanceof Element ? node : node.parentElement;
    if (!element || (!isIcon && node instanceof Element)) continue;
    const sheet = ownerSheet(sheets, element);
    if (!sheet) continue;
    if (!isVisible(element)) continue;
    const found = isIcon
      ? [element.getBoundingClientRect()]
      : (() => {
          range.selectNodeContents(node);
          return [...range.getClientRects()].map(lineBox);
        })();
    for (const rect of found) {
      const seen = overlap(rect, visibleArea(element));
      if (seen.width < 4 || seen.height < 3) continue;
      sheet.marks.push({ name: isIcon ? "icon" : "line", box: within(sheet.area, seen) });
      count += 1;
    }
  }
}

function findPlaces(app: HTMLElement, name: SheetName): Element[] {
  return [app, ...app.querySelectorAll(TARGETS[name])].filter(
    (element) =>
      element.matches(TARGETS[name]) &&
      !element.closest(SPLASH) &&
      element.checkVisibility({ visibilityProperty: true }),
  );
}

function findApp(): HTMLElement | null {
  return document.querySelector<HTMLElement>(APP_WINDOW);
}

export function showsSheet(name: SheetName): boolean {
  const app = findApp();
  if (!app) return false;
  return findPlaces(app, name).some((element) => {
    const area = element.getBoundingClientRect();
    return area.width >= SMALLEST_PLACE && area.height >= SMALLEST_PLACE;
  });
}

export function showsPage(): boolean {
  if (window.matchMedia(NARROW_WINDOW).matches && document.querySelector(AGENT_LIST_PANE)) return showsSheet("sidebar");
  return !document.querySelector(PAGE_LOADING) && showsSheet("chat");
}

function withoutArea({ area: _area, ...sheet }: ReadSheet): FoundSheet {
  return sheet;
}

export function readAppWindow(most: (name: SheetName) => number): FoundWindow | undefined {
  const app = findApp();
  if (!app) return undefined;
  const origin = app.getBoundingClientRect();
  const { visibleArea, styleOf } = createLayoutReader(app);
  const known = new Map<Element, ReadSheet>();
  for (const name of SHEET_NAMES) {
    let nth = 0;
    for (const element of findPlaces(app, name)) {
      if (nth >= most(name)) break;
      if (known.has(element)) continue;
      const area = overlap(element.getBoundingClientRect(), visibleArea(element));
      if (area.width < SMALLEST_PLACE || area.height < SMALLEST_PLACE) continue;
      const under = ownerSheet(known, element);
      known.set(element, {
        name,
        area,
        box: within(origin, area),
        corner: styleOf(element).borderRadius,
        height: name === "card" ? (under?.height ?? 0) + CARD_LIFT : HEIGHTS[name](nth),
        above: under && [...known.values()].indexOf(under),
        marks: [],
      });
      nth += 1;
    }
  }
  readAvatars(app, known, visibleArea);
  readMarks(app, known, visibleArea, styleOf);
  return {
    left: origin.left,
    top: origin.top,
    width: Math.round(origin.width),
    height: Math.round(origin.height),
    sheets: [...known.values()].map(withoutArea),
  };
}

function hashText(text: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b1;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ (code + index), 0x85ebca6b);
  }
  return `${text.length}:${(first >>> 0).toString(36)}:${(second >>> 0).toString(36)}`;
}

function sourceSignature(source: Element): string | undefined {
  if (source instanceof HTMLImageElement) return source.currentSrc ? `img:${source.currentSrc}` : undefined;
  if (!(source instanceof SVGSVGElement)) return undefined;
  return `svg:${hashText(source.outerHTML)}`;
}

function inlineAddress(address: string): Promise<string> {
  const known = lruGet(inlined, address);
  if (known) return known;
  const loaded = fetch(address)
    .then((response) => {
      if (!response.ok) throw new Error("The picture did not load.");
      return response.blob();
    })
    .then(blobDataUrl)
    .catch((error: unknown) => {
      if (inlined.get(address) === loaded) inlined.delete(address);
      throw error;
    });
  lruSet(inlined, address, loaded, INLINED_LIMIT);
  return loaded;
}

async function inlineImages(copy: SVGSVGElement, signal?: AbortSignal): Promise<void> {
  await Promise.all(
    [...copy.querySelectorAll("image")].map(async (image) => {
      if (signal?.aborted) return;
      const address = image.getAttribute("href");
      if (address && !address.startsWith("data:")) {
        const data = await inlineAddress(address);
        if (!signal?.aborted) image.setAttribute("href", data);
      }
    }),
  );
}

function paintedShare(paper: CanvasRenderingContext2D): number {
  const { data } = paper.getImageData(0, 0, PROBE_SIZE, PROBE_SIZE);
  let painted = 0;
  for (let index = 3; index < data.length; index += 4) if ((data[index] ?? 0) > 127) painted += 1;
  return painted / (PROBE_SIZE * PROBE_SIZE);
}

function waitRetry(duration: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = window.setTimeout(done, duration);
    signal?.addEventListener("abort", done, { once: true });
  });
}

async function paintWhole(image: HTMLImageElement, signal?: AbortSignal): Promise<string | undefined> {
  if (signal?.aborted) return undefined;
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  if (side <= 0) return undefined;
  const probe = document.createElement("canvas");
  probe.width = PROBE_SIZE;
  probe.height = PROBE_SIZE;
  const probePaper = probe.getContext("2d", { willReadFrequently: true });
  if (!probePaper) return undefined;
  const left = (image.naturalWidth - side) / 2;
  const top = (image.naturalHeight - side) / 2;
  for (let nth = 0; nth < PICTURE_TRIES; nth += 1) {
    if (signal?.aborted) return undefined;
    probePaper.clearRect(0, 0, PROBE_SIZE, PROBE_SIZE);
    probePaper.drawImage(image, left, top, side, side, 0, 0, PROBE_SIZE, PROBE_SIZE);
    if (paintedShare(probePaper) >= FEWEST_PAINTED) {
      const canvas = document.createElement("canvas");
      canvas.width = PICTURE_SIZE;
      canvas.height = PICTURE_SIZE;
      const paper = canvas.getContext("2d");
      if (!paper) return undefined;
      paper.drawImage(image, left, top, side, side, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
      return canvas.toDataURL("image/webp", 0.8);
    }
    if (nth + 1 < PICTURE_TRIES) await waitRetry(PICTURE_RETRY_MS, signal);
  }
  return undefined;
}

async function pictureAddress(source: Element, signal?: AbortSignal): Promise<string | undefined> {
  if (signal?.aborted) return undefined;
  if (source instanceof HTMLImageElement) return source.currentSrc;
  const copy = source.cloneNode(true);
  if (!(copy instanceof SVGSVGElement)) return undefined;
  copy.removeAttribute("style");
  await inlineImages(copy, signal);
  if (signal?.aborted) return undefined;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
}

function hostPicture(source: Element): string | undefined {
  return source instanceof HTMLImageElement && HOST_PICTURE.test(source.currentSrc) ? source.currentSrc : undefined;
}

async function drawPicture(source: Element, signal?: AbortSignal): Promise<string | undefined> {
  try {
    const address = await pictureAddress(source, signal);
    if (!address || signal?.aborted) return undefined;
    const image = new Image();
    image.src = address;
    await image.decode();
    if (signal?.aborted) return undefined;
    return await paintWhole(image, signal);
  } catch {
    return undefined;
  }
}

export async function drawWindowPictures(found: FoundWindow, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  await Promise.all(
    found.sheets
      .flatMap((sheet) => sheet.marks)
      .map(async (mark) => {
        const source = mark.source;
        if (!source || signal?.aborted) return;
        const host = hostPicture(source);
        if (host) {
          mark.picture = host;
          drawn.set(source, { signature: host, picture: host });
          return;
        }
        const signature = sourceSignature(source);
        const entry = drawn.get(source);
        if (entry && entry.picture !== undefined && entry.signature === signature) {
          mark.picture = entry.picture;
          return;
        }
        if (signature !== undefined) {
          const cached = lruGet(renderedPictures, signature);
          if (cached !== undefined) {
            mark.picture = cached;
            drawn.set(source, { signature, picture: cached });
            return;
          }
        }
        const picture = await drawPicture(source, signal);
        if (signal?.aborted) return;
        mark.picture = picture;
        drawn.set(source, { signature, picture });
        if (picture !== undefined && signature !== undefined) {
          lruSet(renderedPictures, signature, picture, RENDERED_PICTURES_LIMIT);
        }
      }),
  );
}

export function missesPictures(found: FoundWindow): boolean {
  return found.sheets.some((sheet) => sheet.marks.some((mark) => mark.source && !mark.picture));
}

export function takeDrawnPictures(found: FoundWindow): boolean {
  const marks = found.sheets.flatMap((sheet) => sheet.marks).filter((mark) => mark.source);
  for (const mark of marks) {
    const source = mark.source;
    if (!source) continue;
    const host = hostPicture(source);
    if (host) {
      mark.picture = host;
      continue;
    }
    const entry = drawn.get(source);
    if (entry) {
      mark.picture = entry.picture;
      continue;
    }
    const signature = sourceSignature(source);
    if (signature !== undefined) {
      const cached = lruGet(renderedPictures, signature);
      if (cached !== undefined) {
        mark.picture = cached;
        drawn.set(source, { signature, picture: cached });
      }
    }
  }
  return marks.every((mark) => Boolean(mark.picture) || Boolean(mark.source && drawn.has(mark.source)));
}

export function readRememberedWindow(): FoundWindow | undefined {
  return readAppWindow((name) => MOST[name]);
}

export function withoutSources(found: FoundWindow): DrawingSheet[] {
  return found.sheets.map((sheet) => ({
    ...sheet,
    marks: sheet.marks.map(({ source: _source, bare, ...mark }) =>
      bare && !mark.picture ? { ...mark, box: bare } : mark,
    ),
  }));
}
