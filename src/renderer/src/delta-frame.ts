interface FrameDeltaEvent {
  revision: number;
  delta: string;
  itemType?: string | undefined;
}

const HIDDEN_FRAME_COALESCE_MS = 500;

interface HiddenFrameEntry {
  run: () => void;
  cancelled: boolean;
}

const pendingWhenHidden = new Set<HiddenFrameEntry>();
let listeningForVisibility = false;
let hiddenFlushTimer: ReturnType<typeof setTimeout> | undefined;

function clearHiddenFlushSchedule(): void {
  if (hiddenFlushTimer !== undefined) {
    clearTimeout(hiddenFlushTimer);
    hiddenFlushTimer = undefined;
  }
  if (listeningForVisibility && typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", flushWhenVisible);
    listeningForVisibility = false;
  }
}

function drainHiddenCallbacks(): void {
  clearHiddenFlushSchedule();
  const entries = [...pendingWhenHidden];
  pendingWhenHidden.clear();
  let firstError: unknown;
  let hasError = false;
  for (const entry of entries) {
    if (entry.cancelled) continue;
    entry.cancelled = true;
    try {
      entry.run();
    } catch (error) {
      if (!hasError) {
        firstError = error;
        hasError = true;
      }
    }
  }
  if (hasError) throw firstError;
}

function flushWhenVisible(): void {
  if (typeof document === "undefined" || document.visibilityState === "hidden") return;
  drainHiddenCallbacks();
}

export function onNextFrame(run: () => void): () => void {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    const entry: HiddenFrameEntry = { run, cancelled: false };
    pendingWhenHidden.add(entry);
    if (!listeningForVisibility && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", flushWhenVisible);
      listeningForVisibility = true;
    }
    hiddenFlushTimer ??= setTimeout(drainHiddenCallbacks, HIDDEN_FRAME_COALESCE_MS);
    return () => {
      entry.cancelled = true;
      pendingWhenHidden.delete(entry);
      if (pendingWhenHidden.size === 0) clearHiddenFlushSchedule();
    };
  }
  if (typeof requestAnimationFrame !== "function") {
    const timer = setTimeout(run);
    return () => clearTimeout(timer);
  }
  const frame = requestAnimationFrame(run);
  return () => cancelAnimationFrame(frame);
}

export function joinConsecutiveDeltas<T extends FrameDeltaEvent>(
  events: readonly T[],
  applies: (event: T) => boolean,
  conversationKey: (event: T) => string,
  sameMessage: (previous: T, next: T) => boolean,
): T[] {
  const merged: T[] = [];
  const highestRevisions = new Map<string, number>();
  const lastIndexByConversation = new Map<string, number>();
  for (const event of events) {
    if (!applies(event)) continue;
    const conversation = conversationKey(event);
    const highest = highestRevisions.get(conversation);
    if (highest !== undefined && event.revision <= highest) continue;
    highestRevisions.set(conversation, event.revision);
    const lastIndex = lastIndexByConversation.get(conversation);
    const previous = lastIndex !== undefined ? merged[lastIndex] : undefined;
    if (previous && lastIndex !== undefined && sameMessage(previous, event)) {
      merged[lastIndex] = {
        ...previous,
        revision: event.revision,
        delta: previous.delta + event.delta,
        ...(event.itemType === undefined ? {} : { itemType: event.itemType }),
      };
      continue;
    }
    lastIndexByConversation.set(conversation, merged.length);
    merged.push(event);
  }
  return merged;
}
