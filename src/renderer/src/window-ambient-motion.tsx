import { AMBIENT_MOTION_PAUSED_ATTRIBUTE, AmbientMotion } from "@openbot/ui/ambient-motion";
import { createRecentInput, type RecentInputEvent } from "@openbot/ui/recent-input";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, onSettled } from "solid-js";
import { usePlatform } from "./platform";

const WINDOW_REST_MS = 60_000;
const WINDOW_INPUT_EVENTS: readonly RecentInputEvent[] = ["pointermove", "pointerdown", "keydown", "wheel"];

export function WindowAmbientMotion(props: { children: JSX.Element }): JSX.Element {
  const platform = usePlatform();
  if (platform.landingPreview) return props.children;
  const [visible, setVisible] = createSignal(typeof document === "undefined" ? true : !document.hidden);
  const [pointerOn, setPointerOn] = createSignal(false);
  const inUse = createRecentInput({
    area: () => document.documentElement,
    events: WINDOW_INPUT_EVENTS,
    inUseAtStart: typeof document === "undefined" ? true : !document.hidden,
    inputOutsideAreaStops: false,
    restMs: WINDOW_REST_MS,
    windowFocusStarts: true,
  });
  const allowed = createMemo(() => visible() && inUse() && (platform.appFocused() || pointerOn()));

  onSettled(() => {
    const move = () => setPointerOn(true);
    const leaveWindow = (event: PointerEvent) => {
      if (event.relatedTarget === null) setPointerOn(false);
    };
    const forget = () => setPointerOn(false);
    const syncVisibility = () => {
      const shown = !document.hidden;
      setVisible(shown);
      if (!shown) forget();
    };
    syncVisibility();
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerout", leaveWindow);
    document.addEventListener("visibilitychange", syncVisibility);
    window.addEventListener("blur", forget);
    return () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerout", leaveWindow);
      document.removeEventListener("visibilitychange", syncVisibility);
      window.removeEventListener("blur", forget);
    };
  });

  createEffect(allowed, (on) => {
    document.documentElement.toggleAttribute(AMBIENT_MOTION_PAUSED_ATTRIBUTE, !on);
    return () => document.documentElement.removeAttribute(AMBIENT_MOTION_PAUSED_ATTRIBUTE);
  });

  return <AmbientMotion when={allowed()}>{props.children}</AmbientMotion>;
}
