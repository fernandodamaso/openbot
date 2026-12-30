import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";

export function useDebouncedFlush<T>(
  value: T | null,
  delayMs: number,
  write: (value: T) => void,
  enabled = true,
): void {
  const writeRef = useRef(write);
  writeRef.current = write;
  const pending = useRef<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    pending.current = null;
  }, []);

  const flush = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const next = pending.current;
    if (next === null) return;
    pending.current = null;
    writeRef.current(next);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") flush();
    });
    return () => {
      subscription.remove();
      clear();
    };
  }, [enabled, flush, clear]);

  useEffect(() => {
    if (!enabled) return;
    if (value === null) {
      clear();
      return;
    }
    pending.current = value;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(flush, delayMs);
  }, [enabled, value, delayMs, clear, flush]);
}
