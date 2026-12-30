import { createMotion } from "@openbot/ui/liquid";
import { createEffect, createSignal, onCleanup } from "solid-js";

const FOLD_DELAY = 240;
const UNFOLD_DELAY = 120;
const TITLE_CONTROLS = 87;
const WAVE_WIDTH = 176;
const SLOW_START = 700;
const HOVER_DELAY = 150;
const FOLD = { stiffness: 420, damping: 40 };

export type PillFit = "full" | "title" | "wave" | "controls";

export function createSlowStart(starting: () => boolean) {
  const [slow, setSlow] = createSignal(false);
  createEffect(starting, (active) => {
    if (!active) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), SLOW_START);
    return () => clearTimeout(timer);
  });
  return slow;
}

export function createSettledWork(work: () => boolean) {
  const [settled, setSettled] = createSignal(false);
  createEffect(work, (active) => {
    const timer = setTimeout(() => setSettled(active), active ? FOLD_DELAY : UNFOLD_DELAY);
    return () => clearTimeout(timer);
  });
  return settled;
}

export function createPillFocus() {
  const [hovered, setHovered] = createSignal(false);
  const [focused, setFocused] = createSignal(false);
  let dwell: ReturnType<typeof setTimeout> | undefined;
  const leave = () => {
    clearTimeout(dwell);
    setHovered(false);
  };
  onCleanup(() => clearTimeout(dwell));
  return {
    near: () => hovered() || focused(),
    enter() {
      clearTimeout(dwell);
      dwell = setTimeout(() => setHovered(true), HOVER_DELAY);
    },
    leave,
    focusIn(event: FocusEvent) {
      if (event.target instanceof Element && event.target.matches(":focus-visible")) setFocused(true);
    },
    focusOut(event: FocusEvent & { currentTarget: Element }) {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
        setFocused(false);
    },
  };
}

export function createPillWidth(
  state: () => { fit: PillFit; title: string | undefined; shown: boolean },
  parts: () => { bar: HTMLElement | undefined; title: HTMLElement | undefined; tools: HTMLElement | undefined },
) {
  let bar: HTMLElement | undefined;
  let fit: PillFit = "full";
  const motion = createMotion(render);
  const width = motion.spring(0, FOLD);

  function render() {
    if (!bar) return;
    bar.style.width = fit !== "full" || width.value !== width.target ? `${width.value}px` : "";
  }

  createEffect(state, (next) => {
    const { bar: element, title, tools } = parts();
    if (!element || (next.fit === "full" && fit === "full") || (next.fit === "title" && next.title === undefined))
      return;
    bar = element;
    if (!bar.style.width) width.jump(bar.offsetWidth);
    fit = next.fit;
    const full = bar.parentElement?.clientWidth ?? bar.offsetWidth;
    const natural = (title?.scrollWidth ?? 0) + TITLE_CONTROLS;
    bar.toggleAttribute("data-cut", fit === "title" && natural > full);
    const controls = WAVE_WIDTH + (tools?.scrollWidth ?? 0);
    const target = Math.min({ full, title: natural, wave: WAVE_WIDTH, controls }[fit], full);
    if (next.shown) width.to(target);
    else width.jump(target);
    render();
    motion.kick();
  });
  onCleanup(() => motion.stop());
}
