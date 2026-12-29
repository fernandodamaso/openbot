import { AppState } from "react-native";

const SHARE_PREPARE_LIMIT_MS = 90_000;
const SHARE_MESSAGE_LIMIT_MS = 30_000;
const SHARE_CLOSE_MARGIN_MS = 5_000;
const RECONNECT_HOLD_LIMIT_MS = SHARE_PREPARE_LIMIT_MS + SHARE_MESSAGE_LIMIT_MS + SHARE_CLOSE_MARGIN_MS;

interface ReconnectHold {
  held(): boolean;
  startWhileInactive(): void;
  end(): void;
  cancel(): void;
}

export function createReconnectHold(onEnd: () => void, limitMs = RECONNECT_HOLD_LIMIT_MS): ReconnectHold {
  let release: (() => void) | null = null;

  function cancel() {
    release?.();
    release = null;
  }

  function end() {
    if (!release) return;
    cancel();
    onEnd();
  }

  return {
    held: () => release !== null,
    startWhileInactive() {
      if (release || AppState.currentState !== "inactive") return;
      const timer = setTimeout(end, limitMs);
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") end();
      });
      release = () => {
        clearTimeout(timer);
        subscription.remove();
      };
    },
    end,
    cancel,
  };
}
