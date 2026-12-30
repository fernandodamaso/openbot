import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";

const SETTLE_MS = 400;

export interface DigitRollOptions {
  settleMs?: number;
  animate?: () => boolean;
}

export function createDigitRoll(value: () => number, options: DigitRollOptions = {}) {
  const settleMs = options.settleMs ?? SETTLE_MS;
  let group: HTMLElement | undefined;
  let displayed: () => number;

  if (settleMs <= 0) {
    displayed = createMemo(value);
  } else {
    const [settled, setSettled] = createSignal(untrack(value));
    let latest = untrack(value);
    let timer: ReturnType<typeof setTimeout> | undefined;

    createEffect(value, (next) => {
      latest = next;
      if (timer !== undefined || next === untrack(settled)) return;
      timer = setTimeout(() => {
        timer = undefined;
        setSettled(latest);
      }, settleMs);
    });
    onCleanup(() => clearTimeout(timer));
    displayed = settled;
  }

  createEffect(
    displayed,
    () => {
      if (!group || options.animate?.() === false) return;
      group.classList.remove("is-animating");
      void group.offsetHeight;
      group.classList.add("is-animating");
    },
    { defer: true },
  );

  return {
    displayed,
    ref: (element: HTMLElement) => {
      group = element;
    },
  };
}
