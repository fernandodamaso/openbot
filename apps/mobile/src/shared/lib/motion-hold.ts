type Listener = () => void;

const HOLD_LIMIT_MS = 1_200;

let held = false;
let limit: ReturnType<typeof setTimeout> | undefined;
let waiting = new Set<Listener>();

export function updatesHeld(): boolean {
  return held;
}

export function releaseUpdates(): void {
  clearTimeout(limit);
  if (!held) return;
  held = false;
  const due = waiting;
  waiting = new Set();
  for (const listener of due) listener();
}

export function holdUpdates(): void {
  held = true;
  clearTimeout(limit);
  limit = setTimeout(releaseUpdates, HOLD_LIMIT_MS);
}

export function forgetWaitingListener(listener: Listener): void {
  waiting.delete(listener);
}

export function notifyAfterMotion(listener: Listener): void {
  if (held) waiting.add(listener);
  else listener();
}
