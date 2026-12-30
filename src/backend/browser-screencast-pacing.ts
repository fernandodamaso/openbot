const SCREENCAST_MINIMUM_FRAME_INTERVAL_MS = 33;

export interface ScreencastAckPacer {
  schedule: (ack: () => void) => void;
  clear: () => void;
}

export function createScreencastAckPacer(): ScreencastAckPacer {
  let nextAckAt = 0;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  return {
    schedule(ack) {
      const now = Date.now();
      const delay = Math.max(0, nextAckAt - now);
      nextAckAt = now + delay + SCREENCAST_MINIMUM_FRAME_INTERVAL_MS;
      if (delay === 0) {
        ack();
        return;
      }
      const timer = setTimeout(() => {
        timers.delete(timer);
        ack();
      }, delay);
      timers.add(timer);
    },
    clear() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      nextAckAt = 0;
    },
  };
}
