import { EMAIL_CID_ATTRIBUTE } from "@openbot/brand/email-html";

const FALLBACK_ATTR = "data-openbot-image-fallback";
const INLINE_FALLBACK_ATTR = "data-openbot-inline-fallback";
const PROBE_ATTR = "data-openbot-probe-images";
const ICON_MAX_PX = 32;
const TRANSPARENT_PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export const BLOCKED_IMAGE_STYLE = [
  "<style>",
  `:root:root:not([${PROBE_ATTR}]) img:not([src]){display:none!important}`,
  `:root:root [${FALLBACK_ATTR}]{margin-inline-end:.5em;font-size:max(1em,13px)!important;line-height:1.4!important;white-space:normal!important;overflow-wrap:normal!important;word-break:normal!important}`,
  `:root:root [${FALLBACK_ATTR}=link]{color:#64748b!important;font-weight:600!important;text-decoration:underline!important}`,
  "@keyframes openbot-inline-fallback{from{visibility:hidden}}",
  `:root:root [${INLINE_FALLBACK_ATTR}]{animation:openbot-inline-fallback 1s step-end}`,
  `:root:root img[src]+[${INLINE_FALLBACK_ATTR}]{display:none!important}`,
  "</style>",
].join("");

function parsePx(value: string): number | null {
  if (!value.endsWith("px")) return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parsePercent(value: string): number | null {
  if (!value.endsWith("%")) return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseDimensionAttribute(value: string | null): number | null {
  const trimmed = value?.trim() ?? "";
  if (!/^\d+(?:\.\d+)?(?:px)?$/iu.test(trimmed)) return null;
  return Number.parseFloat(trimmed);
}

function containingBlockWidth(image: HTMLImageElement, view: Window): number {
  let node = image.parentElement;
  while (node && view.getComputedStyle(node).display === "inline") {
    node = node.parentElement;
  }
  if (!node) return 0;
  const style = view.getComputedStyle(node);
  const chrome =
    (parsePx(style.paddingLeft) ?? 0) +
    (parsePx(style.paddingRight) ?? 0) +
    (parsePx(style.borderLeftWidth) ?? 0) +
    (parsePx(style.borderRightWidth) ?? 0);
  return Math.max(0, node.getBoundingClientRect().width - chrome);
}

function isHiddenInTree(image: HTMLImageElement, view: Window): boolean {
  let node: Element | null = image;
  while (node) {
    if (view.getComputedStyle(node).display === "none") return true;
    node = node.parentElement;
  }
  return false;
}

function isSmallImage(image: HTMLImageElement, view: Window): boolean {
  const style = view.getComputedStyle(image);
  const cssWidth = parsePx(style.width);
  const cssMaxWidth = parsePx(style.maxWidth);
  const attrWidth = parseDimensionAttribute(image.getAttribute("width"));
  const pct = parsePercent(style.width);
  let width: number | null;
  if (cssWidth !== null) {
    width = cssWidth;
  } else if (pct !== null) {
    const containerWidth = containingBlockWidth(image, view);
    width = containerWidth > 0 ? containerWidth * (pct / 100) : attrWidth;
  } else {
    width = attrWidth;
  }
  const effective = width !== null && cssMaxWidth !== null ? Math.min(width, cssMaxWidth) : (width ?? cssMaxWidth);
  return effective !== null && effective <= ICON_MAX_PX;
}

export function prepareBlockedImages(page: Document, view: Window): void {
  const images = [...page.querySelectorAll<HTMLImageElement>("img:not([src])")];
  if (images.length === 0) return;

  const savedDisplays = images.map((element) => ({
    element,
    value: element.style.getPropertyValue("display"),
    priority: element.style.getPropertyPriority("display"),
  }));
  for (const { element } of savedDisplays) {
    element.style.setProperty("display", "none", "important");
  }

  const candidates = savedDisplays.map((entry) => ({
    ...entry,
    small: isSmallImage(entry.element, view),
  }));

  const root = page.documentElement;
  root.setAttribute(PROBE_ATTR, "");
  for (const { element, value, priority } of candidates) {
    if (value) element.style.setProperty("display", value, priority);
    else element.style.removeProperty("display");
  }
  const visible = candidates
    .filter(({ element }) => !isHiddenInTree(element, view))
    .map((item) => ({
      ...item,
      display: view.getComputedStyle(item.element).display,
      alt: item.element.alt.trim(),
      link: item.element.closest("a[href]"),
    }));
  root.removeAttribute(PROBE_ATTR);

  const emptyLinks = new Set<Element>();
  const linksWithPrimaryAlt = new Set<Element>();
  for (const item of visible) {
    if (!item.link) continue;
    if (item.link.textContent?.trim() === "") emptyLinks.add(item.link);
    if (!item.small && item.alt) linksWithPrimaryAlt.add(item.link);
  }

  for (const { element, small, display, value, priority, alt, link } of visible) {
    const imageOnlyLink = link !== null && emptyLinks.has(link);
    const needsLinkLabel = Boolean(alt) && imageOnlyLink && !linksWithPrimaryAlt.has(link);
    const inline = element.hasAttribute(EMAIL_CID_ATTRIBUTE);
    if (small && !needsLinkLabel) {
      element.src = TRANSPARENT_PIXEL;
      if (!inline) element.alt = "";
      continue;
    }
    if (inline && priority === "important" && value) {
      element.style.setProperty("display", value);
    }
    if (alt) {
      const span = page.createElement("span");
      span.setAttribute(FALLBACK_ATTR, imageOnlyLink ? "link" : "");
      if (inline) span.setAttribute(INLINE_FALLBACK_ATTR, "");
      if (display === "block") span.style.display = "block";
      span.textContent = alt;
      element.after(span);
    }
    if (!inline) element.remove();
  }
}
