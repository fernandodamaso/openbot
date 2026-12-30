import { createStore } from "solid-js";

const EDGE_EPSILON = 2;

export function createScrollFades(options: { stuck?: string } = {}) {
  const [fades, setFades] = createStore({ bottom: false, stuckHeight: 0, top: false });
  let currentTop = false;
  let currentBottom = false;
  let currentStuckHeight = 0;
  let element: Element | undefined;
  let resizeObserver: ResizeObserver | undefined;
  let contentObserver: ResizeObserver | undefined;
  let frame: number | undefined;
  let scrollerInset: number | undefined;
  let styleVersion = 0;
  const stickyTopCache = new WeakMap<HTMLElement, { version: number; stickyLevel: string | undefined; top: number }>();

  function invalidateStyleCache(): void {
    scrollerInset = undefined;
    styleVersion += 1;
  }

  function itemStickyTop(item: HTMLElement): number {
    const stickyLevel = item.parentElement?.dataset.stickyLevel;
    const cached = stickyTopCache.get(item);
    if (cached && cached.version === styleVersion && cached.stickyLevel === stickyLevel) return cached.top;
    const style = getComputedStyle(item);
    const top = style.position === "sticky" ? Number.parseFloat(style.top) : Number.NaN;
    stickyTopCache.set(item, { version: styleVersion, stickyLevel, top });
    return top;
  }

  function measureStuck(scroller: Element, selector: string): number {
    const scrollerRect = scroller.getBoundingClientRect();
    const top = scrollerRect.top;
    const scrollerBottom = scrollerRect.bottom;
    scrollerInset ??= scroller.clientTop + (Number.parseFloat(getComputedStyle(scroller).paddingTop) || 0);
    const inset = scrollerInset;
    let bottom = 0;
    for (const item of scroller.querySelectorAll<HTMLElement>(selector)) {
      if (item.closest("[inert]")) continue;
      const rect = item.getBoundingClientRect();
      if (rect.height === 0 || rect.bottom <= top || rect.top >= scrollerBottom) continue;
      const stickyTop = itemStickyTop(item);
      if (!Number.isNaN(stickyTop) && rect.top - top <= inset + stickyTop + 1) {
        bottom = Math.max(bottom, rect.bottom - top);
      }
    }
    return Math.round(bottom * 100) / 100;
  }

  function measure(): void {
    if (!element) return;
    const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;
    const top = element.scrollTop > EDGE_EPSILON;
    const bottom = remaining > EDGE_EPSILON;
    const stuckHeight = top && options.stuck ? measureStuck(element, options.stuck) : 0;
    if (currentTop === top && currentBottom === bottom && currentStuckHeight === stuckHeight) return;
    currentTop = top;
    currentBottom = bottom;
    currentStuckHeight = stuckHeight;
    setFades((state) => {
      state.top = top;
      state.bottom = bottom;
      state.stuckHeight = stuckHeight;
    });
  }

  function remeasure(): void {
    frame ??= window.requestAnimationFrame(() => {
      frame = undefined;
      measure();
    });
  }

  function adopt(next: Element): void {
    if (element !== next) invalidateStyleCache();
    element = next;
  }

  function bind(next: Element): void {
    adopt(next);
    resizeObserver?.disconnect();
    resizeObserver = new ResizeObserver(() => {
      invalidateStyleCache();
      measure();
    });
    resizeObserver.observe(next);
    remeasure();
  }

  function watch(content: Element): void {
    contentObserver ??= new ResizeObserver(() => {
      invalidateStyleCache();
      measure();
    });
    contentObserver.observe(content);
  }

  function classes(): Record<string, boolean> {
    return { "scroll-fade-top": fades.top, "scroll-fade-bottom": fades.bottom };
  }

  function stop(): void {
    resizeObserver?.disconnect();
    resizeObserver = undefined;
    contentObserver?.disconnect();
    contentObserver = undefined;
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
  }

  function stuckHeight(): number {
    return fades.stuckHeight;
  }

  return { adopt, bind, classes, measure, remeasure, stop, stuckHeight, watch };
}
