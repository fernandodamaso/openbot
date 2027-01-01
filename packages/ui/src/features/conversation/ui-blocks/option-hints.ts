import { createEffect, createSignal } from "solid-js";

function hintWraps(text: HTMLElement): boolean {
  const label = text.querySelector<HTMLElement>(".ui-block-option-label");
  const hint = text.querySelector<HTMLElement>(".ui-block-option-meta");
  if (!label || !hint) return false;
  return hint.offsetTop > label.offsetTop + label.offsetHeight / 2;
}

function placeHints(list: HTMLElement): void {
  if (!list.clientWidth) return;
  list.removeAttribute("data-hints-below");
  const below = [...list.querySelectorAll<HTMLElement>(".ui-block-option-text")].some(hintWraps);
  list.toggleAttribute("data-hints-below", below);
}

export function createOptionHints(options: () => unknown): (list: HTMLElement) => void {
  const [list, setList] = createSignal<HTMLElement>();
  createEffect(
    () => ({ list: list(), options: options() }),
    ({ list: element }) => {
      if (!element || typeof ResizeObserver === "undefined") return;
      const frame = element.closest(".ui-block-card, .question-prompt-bubble")?.parentElement;
      const readWidths = () => `${element.clientWidth} ${frame?.clientWidth}`;
      let widths = readWidths();
      let observing = true;
      placeHints(element);
      if (document.fonts?.status === "loading") {
        void document.fonts.ready.then(() => {
          if (observing) placeHints(element);
        });
      }
      const observer = new ResizeObserver(() => {
        if (readWidths() === widths) return;
        widths = readWidths();
        placeHints(element);
      });
      observer.observe(element);
      if (frame) observer.observe(frame);
      return () => {
        observing = false;
        observer.disconnect();
      };
    },
  );
  return setList;
}
