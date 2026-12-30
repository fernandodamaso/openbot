import { onSettled } from "solid-js";

const WATCHED_ATTRIBUTES = [
  "aria-selected",
  "data-selected",
  "data-fold",
  "data-mode",
  "data-model-fit",
  "data-dragged",
  "style",
  "hidden",
];

const FIT_ATTRIBUTES = new Set(["data-fold", "data-mode", "data-model-fit"]);

const TRAILING_EDGE_DELAY = "70ms";

function slideTime(element: HTMLElement) {
  const style = getComputedStyle(element);
  const durations = style.transitionDuration.split(",").map((value) => Number.parseFloat(value) * 1000);
  const delays = style.transitionDelay.split(",").map((value) => Number.parseFloat(value) * 1000);
  return Math.max(0, ...durations.map((duration, index) => duration + (delays[index % delays.length] ?? 0)));
}

export function TabShape(props: { selected: string; sized: string; scroller?: string | undefined }) {
  let shape: HTMLSpanElement | undefined;
  onSettled(() => {
    const element = shape;
    const row = element?.parentElement;
    if (!element || !row) return;
    const { selected, sized, scroller } = props;
    let frame = 0;
    let lastTab: Element | null = null;
    let lastLeft: number | null = null;
    let lastRight = 0;
    let lastWrittenLeft: number | null = null;
    let lastWrittenRight: number | null = null;
    let lastWrittenTop: number | null = null;
    let lastWrittenHeight: number | null = null;
    let lastShown = false;
    let sizedDirty = true;
    let slideEnd = 0;
    let list: HTMLElement | null = null;
    let lastModelFit = row.getAttribute("data-model-fit");
    const schedule = () => {
      if (frame === 0)
        frame = requestAnimationFrame(() => {
          frame = 0;
          place();
        });
    };
    const isRelevantElement = (node: Node): boolean => {
      if (!(node instanceof Element)) return false;
      if (node === row || node === list) return true;
      if (node.classList.contains("ui-sliding-tabs-pill")) return false;
      if (node.matches(sized) || node.matches(selected)) return true;
      return lastTab !== null && node.contains(lastTab);
    };
    const hasRelevantNodes = (nodes: NodeList): boolean => {
      for (const node of nodes) {
        if (!(node instanceof Element)) continue;
        if (
          node.matches(sized) ||
          node.matches(selected) ||
          (scroller !== undefined && node.matches(scroller)) ||
          node.querySelector(sized) !== null
        ) {
          return true;
        }
      }
      return false;
    };
    const changed = (records: MutationRecord[]) => {
      let fitChanged = false;
      let layoutChanged = false;
      for (const record of records) {
        const { target, type, attributeName } = record;
        if (target === element) continue;
        if (type === "attributes") {
          if (attributeName === "data-model-fit" && target === row) {
            const currentModelFit = row.getAttribute("data-model-fit");
            if (currentModelFit !== lastModelFit) {
              lastModelFit = currentModelFit;
              fitChanged = true;
              break;
            }
            continue;
          }
          if (attributeName !== null && FIT_ATTRIBUTES.has(attributeName)) {
            fitChanged = true;
            break;
          }
          if (isRelevantElement(target)) layoutChanged = true;
          continue;
        }
        if (type === "childList") {
          if (
            isRelevantElement(target) ||
            hasRelevantNodes(record.addedNodes) ||
            hasRelevantNodes(record.removedNodes)
          ) {
            sizedDirty = true;
            layoutChanged = true;
          }
        }
      }
      if (fitChanged) {
        sizedDirty = true;
        place();
        return;
      }
      if (layoutChanged) schedule();
    };
    const watchList = () => {
      const next = scroller ? row.querySelector<HTMLElement>(scroller) : null;
      if (next === list) return;
      list?.removeEventListener("scroll", schedule);
      list = next;
      list?.addEventListener("scroll", schedule, { passive: true });
      lastLeft = null;
      lastWrittenLeft = null;
    };
    const hide = () => {
      if (lastShown || element.dataset.hidden === undefined) element.dataset.hidden = "";
      lastShown = false;
      lastTab = null;
      lastLeft = null;
      lastWrittenLeft = null;
      lastWrittenRight = null;
      lastWrittenTop = null;
      lastWrittenHeight = null;
    };
    const syncObservedSized = () => {
      if (!sizedDirty) return;
      sizedDirty = false;
      for (const part of observed) {
        if (!part.isConnected) {
          sizes.unobserve(part);
          observed.delete(part);
        }
      }
      for (const part of row.querySelectorAll(sized)) {
        if (observed.has(part)) continue;
        sizes.observe(part);
        observed.add(part);
      }
    };
    const place = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      lastModelFit = row.getAttribute("data-model-fit");
      const parent = element.offsetParent;
      if (!(parent instanceof HTMLElement)) {
        hide();
        return;
      }
      watchList();
      syncObservedSized();
      const tab = row.querySelector<HTMLElement>(selected);
      if (!tab || tab.offsetParent === null || getComputedStyle(tab).visibility !== "visible") {
        hide();
        return;
      }
      const area = parent.getBoundingClientRect();
      const scale = parent.offsetWidth > 0 ? area.width / parent.offsetWidth : 1;
      const box = tab.getBoundingClientRect();
      let start = box.left;
      let end = box.right;
      if (list?.contains(tab)) {
        const view = list.getBoundingClientRect();
        start = Math.max(start, view.left);
        end = Math.min(end, view.right);
      }
      if (end - start < 1 || box.height < 1) {
        hide();
        return;
      }
      const left = (start - area.left) / scale - parent.clientLeft;
      const width = (end - start) / scale;
      const top = (box.top - area.top) / scale - parent.clientTop;
      const rowRect = parent === row ? area : row.getBoundingClientRect();
      const bottom = (rowRect.bottom - area.top) / scale - parent.clientTop;
      const right = parent.clientWidth - left - width;
      const height = Math.max(0, bottom - top);
      const shown = lastShown && lastLeft !== null && element.dataset.hidden === undefined;
      const towardEnd = lastLeft !== null && left > lastLeft;
      const now = performance.now();
      if (tab !== lastTab) {
        const moved =
          shown &&
          lastTab !== null &&
          lastLeft !== null &&
          (row.contains(lastTab) ? !lastTab.matches(selected) : left >= lastRight || left + width <= lastLeft);
        element.style.setProperty("--tab-shape-start-delay", towardEnd ? TRAILING_EDGE_DELAY : "0ms");
        element.style.setProperty("--tab-shape-end-delay", towardEnd ? "0ms" : TRAILING_EDGE_DELAY);
        slideEnd = moved ? now + slideTime(element) : 0;
      }
      lastTab = tab;
      if (
        shown &&
        left === lastWrittenLeft &&
        right === lastWrittenRight &&
        top === lastWrittenTop &&
        height === lastWrittenHeight
      ) {
        lastLeft = left;
        lastRight = left + width;
        return;
      }
      const instant = !shown || now >= slideEnd;
      if (instant) element.dataset.instant = "";
      delete element.dataset.hidden;
      element.style.setProperty("--tab-shape-left", `${left}px`);
      element.style.setProperty("--tab-shape-right", `${right}px`);
      element.style.setProperty("--tab-shape-top", `${top}px`);
      element.style.setProperty("--tab-shape-height", `${height}px`);
      if (instant) {
        element.getBoundingClientRect();
        delete element.dataset.instant;
      }
      lastShown = true;
      lastWrittenLeft = left;
      lastWrittenRight = right;
      lastWrittenTop = top;
      lastWrittenHeight = height;
      lastLeft = left;
      lastRight = left + width;
    };
    const sizes = new ResizeObserver(place);
    const observed = new Set<Element>();
    const changes = new MutationObserver(changed);
    changes.observe(row, { subtree: true, childList: true, attributes: true, attributeFilter: WATCHED_ATTRIBUTES });
    const appearance = new MutationObserver(schedule);
    appearance.observe(document.documentElement, { attributes: true, attributeFilter: ["data-openbot-window-glass"] });
    sizes.observe(row);
    row.addEventListener("transitionend", schedule);
    row.addEventListener("animationend", schedule);
    place();
    return () => {
      cancelAnimationFrame(frame);
      changes.disconnect();
      appearance.disconnect();
      sizes.disconnect();
      list?.removeEventListener("scroll", schedule);
      row.removeEventListener("transitionend", schedule);
      row.removeEventListener("animationend", schedule);
    };
  });
  return <span ref={shape} class="tab-shape" aria-hidden="true" data-hidden="" />;
}
