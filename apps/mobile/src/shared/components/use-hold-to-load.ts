import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";
import { useScreenReader } from "@/shared/lib/use-screen-reader";

const HOLD_MS = 80;
const OPENS_WITH_POINTER = Platform.OS === "ios" && Platform.isPad;

export function useHoldToLoad(onHeld?: () => void) {
  const [held, setHeld] = useState(false);
  const screenReader = useScreenReader();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = useCallback(() => clearTimeout(timer.current), []);
  useEffect(() => cancel, [cancel]);
  useEffect(() => {
    if (held) onHeld?.();
  }, [held, onHeld]);
  const touchHandlers = useMemo(
    () => ({
      onTouchStart: () => {
        cancel();
        timer.current = setTimeout(() => setHeld(true), HOLD_MS);
      },
      onTouchEnd: cancel,
      onTouchCancel: cancel,
    }),
    [cancel],
  );
  return { loaded: held || screenReader || OPENS_WITH_POINTER, touchHandlers };
}
