import { prefersReducedMotion } from "@openbot/ui/utils";
import { createEffect, onCleanup } from "solid-js";

export interface ObserveContentHeightOptions {
  observeMutations?: boolean;
}

export function observeContentHeight(
  element: HTMLElement,
  measure: (height: number) => void,
  options?: ObserveContentHeightOptions,
): () => void {
  let frame = 0;
  let pendingHeight: number | undefined;
  const schedule = (measuredHeight?: number) => {
    pendingHeight = measuredHeight;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const nextHeight = pendingHeight;
      pendingHeight = undefined;
      if (element.isConnected) measure(nextHeight ?? element.getBoundingClientRect().height);
    });
  };
  const sizes = new ResizeObserver((entries) => {
    const borderBox = entries.at(-1)?.borderBoxSize?.[0];
    const height = borderBox?.blockSize;
    schedule(typeof height === "number" && Number.isFinite(height) ? height : undefined);
  });
  sizes.observe(element);
  let changes: MutationObserver | undefined;
  if (options?.observeMutations !== false) {
    changes = new MutationObserver(() => schedule(undefined));
    changes.observe(element, {
      childList: true,
      characterData: true,
      subtree: true,
      attributeFilter: ["style", "data-selected"],
    });
  }
  schedule(undefined);
  return () => {
    sizes.disconnect();
    changes?.disconnect();
    cancelAnimationFrame(frame);
  };
}

interface SmoothHeightResizeOptions {
  container: () => HTMLElement | undefined;
  content: () => HTMLElement | undefined;
  enabled?: () => boolean;
  skip?: () => boolean;
  holdMeasuredHeight?: boolean;
  observeMutations?: boolean;
}

export function createSmoothHeightResize(options: SmoothHeightResizeOptions): void {
  let animation: Animation | undefined;

  const finishAnimation = (current?: Animation) => {
    if (current && animation !== current) return;
    animation = undefined;
    options.container()?.removeAttribute("data-resizing");
  };

  const cancelAnimation = () => {
    animation?.cancel();
    finishAnimation();
  };

  createEffect(
    () => options.enabled?.() !== false,
    (enabled) => {
      if (!enabled) return;
      const container = options.container();
      const content = options.content();
      if (!container || !content) return;
      let previousHeight: number | undefined;
      let duration: number | undefined;
      let easing: string | undefined;
      const releaseHeight = () => {
        if (options.holdMeasuredHeight) container.style.removeProperty("height");
      };
      const stop = observeContentHeight(
        content,
        (nextHeight) => {
          const previous = previousHeight;
          previousHeight = nextHeight;
          if (prefersReducedMotion() || options.skip?.()) {
            releaseHeight();
            cancelAnimation();
            return;
          }
          const animatedHeight =
            animation && previous !== undefined && previous !== nextHeight
              ? Number.parseFloat(getComputedStyle(container).height)
              : Number.NaN;
          if (options.holdMeasuredHeight) container.style.height = `${nextHeight}px`;
          if (previous === undefined || previous === nextHeight) return;
          const startHeight = animation && Number.isFinite(animatedHeight) ? animatedHeight : previous;
          animation?.cancel();
          container.setAttribute("data-resizing", "true");
          duration ??= resizeDuration();
          easing ??= resizeEasing();
          const current = container.animate([{ height: `${startHeight}px` }, { height: `${nextHeight}px` }], {
            duration,
            easing,
          });
          animation = current;
          void current.finished.then(() => finishAnimation(current)).catch(() => undefined);
        },
        options.observeMutations === undefined ? undefined : { observeMutations: options.observeMutations },
      );
      return () => {
        stop();
        releaseHeight();
      };
    },
  );

  onCleanup(cancelAnimation);
}

function resizeDuration(): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue("--openbot-duration-overlay").trim();
  if (value.endsWith("ms")) return Number.parseFloat(value) || 240;
  if (value.endsWith("s")) return (Number.parseFloat(value) || 0.24) * 1_000;
  return 240;
}

function resizeEasing(): string {
  return (
    getComputedStyle(document.documentElement).getPropertyValue("--openbot-ease-out").trim() ||
    "cubic-bezier(0.23, 1, 0.32, 1)"
  );
}
