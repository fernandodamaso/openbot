import { createContext, use, useState, useSyncExternalStore } from "react";
import type { GestureResponderEvent } from "react-native";

interface VisibleRow {
  index: number | null | undefined;
}

const NEAR_ROWS = 6;
const WAKE_ROWS = 2;
const WAKE_STEP_MS = 32;

export interface ChatRowActivation {
  subscribe: (listener: () => void) => () => void;
  isActive: (key: string) => boolean;
  isAsleep: () => boolean;
  wake: () => void;
  setKeys: (keys: readonly string[]) => void;
  showVisible: (info: { viewableItems: readonly VisibleRow[] }) => void;
  onTouchStart: () => void;
  onTouchEnd: (event: GestureResponderEvent) => void;
}

export function createChatRowActivation({ asleep = false } = {}): ChatRowActivation {
  let known = asleep;
  let awakeRows = asleep ? 0 : Number.POSITIVE_INFINITY;
  let active = new Set<string>();
  let keys: readonly string[] = [];
  let first = -1;
  let last = -1;
  let touching = false;
  let pending: Set<string> | null = null;
  const listeners = new Set<() => void>();
  const apply = (next: Set<string>) => {
    if (known && next.size === active.size && [...next].every((key) => active.has(key))) return;
    known = true;
    active = next;
    for (const listener of [...listeners]) listener();
  };
  const update = () => {
    if (first < 0 || awakeRows === 0) return;
    const near = [...keys.slice(first, last + NEAR_ROWS + 1), ...keys.slice(Math.max(0, first - NEAR_ROWS), first)];
    const next = new Set(near.slice(0, awakeRows));
    if (awakeRows >= near.length) awakeRows = Number.POSITIVE_INFINITY;
    if (touching) pending = next;
    else apply(next);
  };
  const wakeMore = () => {
    awakeRows += WAKE_ROWS;
    update();
    if (Number.isFinite(awakeRows)) setTimeout(wakeMore, WAKE_STEP_MS);
  };
  return {
    isAsleep: () => awakeRows === 0,
    wake() {
      if (awakeRows > 0) return;
      if (first >= 0) {
        wakeMore();
        return;
      }
      awakeRows = Number.POSITIVE_INFINITY;
      known = false;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isActive: (key) => !known || active.has(key),
    setKeys(next) {
      keys = next;
      update();
    },
    showVisible({ viewableItems }) {
      const indexes = viewableItems.flatMap((token) => (typeof token.index === "number" ? [token.index] : []));
      if (indexes.length === 0) return;
      first = Math.min(...indexes);
      last = Math.max(...indexes);
      update();
    },
    onTouchStart() {
      touching = true;
    },
    onTouchEnd(event) {
      if (event.nativeEvent.touches.length > 0) return;
      touching = false;
      const next = pending;
      pending = null;
      if (next) apply(next);
    },
  };
}

export const ChatRowActivationContext = createContext<ChatRowActivation | null>(null);

const subscribeNever = () => () => {};

export function useChatRowDormant(key: string | null): boolean {
  const activation = use(ChatRowActivationContext);
  return useSyncExternalStore(
    activation?.subscribe ?? subscribeNever,
    () => activation !== null && key !== null && !activation.isActive(key),
  );
}

export function useChatRowLight(dormant: boolean): boolean {
  const activation = use(ChatRowActivationContext);
  const [light, setLight] = useState(() => dormant && activation?.isAsleep() === true);
  if (light && !dormant) setLight(false);
  return light && dormant;
}

export function useChatRowsAsleep(): boolean {
  const activation = use(ChatRowActivationContext);
  return useSyncExternalStore(activation?.subscribe ?? subscribeNever, () => activation?.isAsleep() === true);
}
