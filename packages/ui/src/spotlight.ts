import { createDottedFrame, type FrameBox } from "./dotted-frame";
import { prefersReducedMotion } from "./utils";

export interface SpotlightOptions {
  color?: string | undefined;
  parts?: ((target: HTMLElement) => HTMLElement[]) | undefined;
}

const FOLLOW_MS = 3500;
const GONE_MS = 1000;
const EDGE_ROOM = 10;
const OPEN_MENU = '[aria-haspopup][aria-expanded="true"]';

let endCurrent: (() => void) | undefined;

function scrollParent(target: HTMLElement): HTMLElement | null {
  for (let element = target.parentElement; element; element = element.parentElement) {
    if (/auto|scroll/u.test(getComputedStyle(element).overflowY)) return element;
  }
  return null;
}

function placeIn(target: HTMLElement | null, scroller: HTMLElement | null): number {
  if (!target || !scroller) return 0;
  return target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
}

function visibleArea(scroller: HTMLElement | null): FrameBox {
  const view = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  if (!scroller) return view;
  const rect = scroller.getBoundingClientRect();
  const x = Math.max(0, rect.left - EDGE_ROOM);
  const y = Math.max(0, rect.top - EDGE_ROOM);
  return {
    x,
    y,
    width: Math.max(0, Math.min(view.width, rect.right + EDGE_ROOM) - x),
    height: Math.max(0, Math.min(view.height, rect.bottom + EDGE_ROOM) - y),
  };
}

function boxAround(parts: HTMLElement[]): DOMRect {
  const rects = parts.map((part) => part.getBoundingClientRect()).filter((rect) => rect.width > 0 && rect.height > 0);
  if (rects.length === 0) return new DOMRect();
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  const right = Math.max(...rects.map((rect) => rect.right));
  const bottom = Math.max(...rects.map((rect) => rect.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}

function covered(target: HTMLElement, rect: DOMRect, area: FrameBox): boolean {
  if (target.matches(OPEN_MENU) || target.querySelector(OPEN_MENU)) return true;
  const middle = (Math.max(rect.top, area.y) + Math.min(rect.bottom, area.y + area.height)) / 2;
  const hits = [0.1, 0.5, 0.9]
    .map((share) => document.elementFromPoint(rect.left + rect.width * share, middle))
    .filter((hit) => hit !== null);
  return hits.length > 0 && !hits.some((hit) => target.contains(hit) || hit.contains(target));
}

export function spotlight(find: HTMLElement | (() => HTMLElement | null), options: SpotlightOptions = {}): () => void {
  endCurrent?.();
  const root = document.createElement("div");
  root.className = "ui-spotlight";
  root.setAttribute("aria-hidden", "true");
  if (options.color) root.style.setProperty("--ui-spotlight-color", options.color);
  const canvas = document.createElement("canvas");
  root.append(canvas);
  document.body.append(root);

  const context = canvas.getContext("2d");
  let target = typeof find === "function" ? find() : find;
  let scroller = target && scrollParent(target);
  let offset = placeIn(target, scroller);
  let following = true;
  let color = "#000000";
  if (context) {
    context.fillStyle = getComputedStyle(root).color;
    if (typeof context.fillStyle === "string" && context.fillStyle.startsWith("#")) color = context.fillStyle;
  }
  const dots = createDottedFrame(canvas, color, prefersReducedMotion());
  const events = new AbortController();
  let frame = 0;
  let startedAt: number | undefined;
  let goneAt: number | undefined;

  const partsOf = (element: HTMLElement) => options.parts?.(element) ?? [element];

  const end = () => {
    cancelAnimationFrame(frame);
    events.abort();
    root.remove();
    if (endCurrent === end) endCurrent = undefined;
  };

  const draw = (now: number) => {
    startedAt ??= now;
    const elapsed = now - startedAt;
    if (!target?.isConnected) {
      if (typeof find !== "function") {
        end();
        return;
      }
      target = find();
      scroller = target && scrollParent(target);
    }
    const rect = target && boxAround(partsOf(target));
    if (!target || !rect || rect.width === 0 || rect.height === 0) {
      goneAt ??= now;
      if (now - goneAt > GONE_MS) {
        end();
        return;
      }
      root.toggleAttribute("data-empty", true);
      frame = requestAnimationFrame(draw);
      return;
    }
    goneAt = undefined;
    frame = requestAnimationFrame(draw);
    if (scroller && following && elapsed < FOLLOW_MS) {
      const place = placeIn(target, scroller);
      const moved = Math.abs(place - offset) > 1;
      offset = place;
      if (moved) {
        target.scrollIntoView({ block: "center" });
        return;
      }
    }
    const area = visibleArea(scroller);
    root.style.left = `${area.x}px`;
    root.style.top = `${area.y}px`;
    root.style.width = `${area.width}px`;
    root.style.height = `${area.height}px`;
    root.toggleAttribute("data-empty", covered(target, rect, area));
    const box = { x: rect.left - area.x, y: rect.top - area.y, width: rect.width, height: rect.height };
    if (!dots.paint(box, now)) end();
  };

  const stopFollowing = () => {
    following = false;
  };
  const leaveOnOutsidePress = (event: PointerEvent) => {
    stopFollowing();
    const pressed = event.target;
    const inside = target && pressed instanceof Node && partsOf(target).some((part) => part.contains(pressed));
    if (!inside) dots.leave();
  };
  const leaveOnEscape = (event: KeyboardEvent) => {
    stopFollowing();
    if (event.key === "Escape") dots.leave();
  };
  window.addEventListener("wheel", stopFollowing, { capture: true, passive: true, signal: events.signal });
  window.addEventListener("touchmove", stopFollowing, { capture: true, passive: true, signal: events.signal });
  window.addEventListener("pointerdown", leaveOnOutsidePress, { capture: true, signal: events.signal });
  window.addEventListener("keydown", leaveOnEscape, { capture: true, signal: events.signal });
  endCurrent = end;
  frame = requestAnimationFrame(draw);
  return end;
}
