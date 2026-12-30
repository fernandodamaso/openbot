import type { BrowserWindow, Rectangle } from "electron";

export const OVERLAY_BOUNDS_TOLERANCE_DIP = 2;
const MOVE_LOOP_WINDOW_MS = 1_000;
const MOVE_LOOP_MAX_CORRECTIONS = 3;
const MOVE_LOOP_BACKOFF_INITIAL_MS = 2_000;
const MOVE_LOOP_BACKOFF_MAX_MS = 30_000;

export function sameBounds(a: Rectangle, b: Rectangle): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function positionWithinTolerance(a: Rectangle, b: Rectangle, tolerance: number): boolean {
  return Math.abs(a.x - b.x) <= tolerance && Math.abs(a.y - b.y) <= tolerance;
}

export function boundsWithinTolerance(a: Rectangle, b: Rectangle, tolerance: number): boolean {
  return (
    positionWithinTolerance(a, b, tolerance) &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  );
}

export class OverlayWindowBoundsGuard {
  #placing = false;
  #lastRequested: Rectangle | null;
  #moveCorrections = 0;
  #moveCorrectionWindowStart = 0;
  #moveBackoffUntil = 0;
  #moveBackoffMs = MOVE_LOOP_BACKOFF_INITIAL_MS;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(initialBounds?: Rectangle) {
    this.#lastRequested = initialBounds ? { ...initialBounds } : null;
  }

  clearRetry(): void {
    if (this.#retryTimer !== undefined) clearTimeout(this.#retryTimer);
    this.#retryTimer = undefined;
  }

  place(window: BrowserWindow, bounds: Rectangle, onApplied?: () => void): boolean {
    const current = window.getBounds();
    if (sameBounds(current, bounds)) return false;
    if (
      this.#lastRequested !== null &&
      sameBounds(this.#lastRequested, bounds) &&
      boundsWithinTolerance(current, bounds, OVERLAY_BOUNDS_TOLERANCE_DIP)
    ) {
      return false;
    }
    if (this.#lastRequested === null || !sameBounds(this.#lastRequested, bounds)) {
      this.#resetBackoff();
    }
    this.#apply(window, bounds, onApplied);
    return true;
  }

  correctMove(
    window: BrowserWindow,
    expected: Rectangle,
    retryExpected: () => Rectangle | null,
    onApplied?: () => void,
  ): boolean {
    if (this.#placing) return false;
    const current = window.getBounds();
    if (positionWithinTolerance(current, expected, OVERLAY_BOUNDS_TOLERANCE_DIP)) {
      this.clearRetry();
      return false;
    }
    const now = Date.now();
    const sameTarget = this.#lastRequested !== null && sameBounds(this.#lastRequested, expected);
    if (sameTarget && now < this.#moveBackoffUntil) {
      this.#scheduleRetry(window, this.#moveBackoffUntil - now, retryExpected, onApplied);
      return false;
    }
    if (!sameTarget || now - this.#moveCorrectionWindowStart > MOVE_LOOP_WINDOW_MS) {
      this.#moveCorrectionWindowStart = now;
      this.#moveCorrections = 0;
      if (!sameTarget || now >= this.#moveBackoffUntil) this.#resetBackoff();
    }
    if (this.#moveCorrections >= MOVE_LOOP_MAX_CORRECTIONS) {
      const delayMs = this.#moveBackoffMs;
      this.#moveBackoffUntil = now + delayMs;
      this.#moveBackoffMs = Math.min(MOVE_LOOP_BACKOFF_MAX_MS, delayMs * 2);
      this.#scheduleRetry(window, delayMs, retryExpected, onApplied);
      return false;
    }
    this.clearRetry();
    this.#moveCorrections += 1;
    this.#apply(window, expected, onApplied);
    return true;
  }

  #resetBackoff(): void {
    this.clearRetry();
    this.#moveCorrections = 0;
    this.#moveBackoffUntil = 0;
    this.#moveBackoffMs = MOVE_LOOP_BACKOFF_INITIAL_MS;
  }

  #scheduleRetry(
    window: BrowserWindow,
    delayMs: number,
    retryExpected: () => Rectangle | null,
    onApplied?: () => void,
  ): void {
    if (this.#retryTimer !== undefined) return;
    this.#retryTimer = setTimeout(
      () => {
        this.#retryTimer = undefined;
        if (window.isDestroyed() || !window.isVisible()) return;
        const expected = retryExpected();
        if (!expected) return;
        const current = window.getBounds();
        if (positionWithinTolerance(current, expected, OVERLAY_BOUNDS_TOLERANCE_DIP)) return;
        this.#moveCorrectionWindowStart = Date.now();
        this.#moveCorrections = MOVE_LOOP_MAX_CORRECTIONS;
        this.#apply(window, expected, onApplied);
      },
      Math.max(1, delayMs),
    );
  }

  #apply(window: BrowserWindow, bounds: Rectangle, onApplied?: () => void): void {
    this.#lastRequested = { ...bounds };
    this.#placing = true;
    try {
      window.setBounds(bounds, false);
    } finally {
      this.#placing = false;
    }
    onApplied?.();
  }
}
