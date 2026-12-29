interface FrameDeltaEvent {
  revision: number;
  delta: string;
  itemType?: string | undefined;
}

export function onNextFrame(run: () => void): () => void {
  if (
    (typeof document !== "undefined" && document.visibilityState === "hidden") ||
    typeof requestAnimationFrame !== "function"
  ) {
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
