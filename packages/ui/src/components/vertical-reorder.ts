export interface DragSlot {
  id: string;
  centerY: number;
}

export interface Reorder {
  ids: string[];
  position: number;
}

export function dragStep(ids: readonly string[], id: string, sourceId: string | null, targetId: string | null): number {
  if (!sourceId || !targetId || sourceId === targetId || id === sourceId) return 0;
  const sourceIndex = ids.indexOf(sourceId);
  const targetIndex = ids.indexOf(targetId);
  const index = ids.indexOf(id);
  if (sourceIndex < 0 || targetIndex < 0 || index < 0) return 0;
  if (sourceIndex < targetIndex && index > sourceIndex && index <= targetIndex) return -1;
  if (sourceIndex > targetIndex && index >= targetIndex && index < sourceIndex) return 1;
  return 0;
}

export function closestSlotId(slots: readonly DragSlot[], clientY: number, scrollDelta: number): string | null {
  let closestId: string | null = null;
  let closestDistance = Number.POSITIVE_INFINITY;
  for (const slot of slots) {
    const distance = Math.abs(clientY - (slot.centerY - scrollDelta));
    if (distance >= closestDistance) continue;
    closestId = slot.id;
    closestDistance = distance;
  }
  return closestId;
}

export function swapNeighbor(ids: readonly string[], id: string, direction: -1 | 1): Reorder | null {
  const index = ids.indexOf(id);
  const target = index + direction;
  const displaced = ids[target];
  if (index < 0 || displaced === undefined) return null;
  const next = [...ids];
  next[index] = displaced;
  next[target] = id;
  return { ids: next, position: target + 1 };
}

export function moveToTarget(ids: readonly string[], sourceId: string | null, targetId: string): Reorder | null {
  if (!sourceId || sourceId === targetId) return null;
  const targetIndex = ids.indexOf(targetId);
  if (targetIndex < 0 || !ids.includes(sourceId)) return null;
  const next = ids.filter((id) => id !== sourceId);
  next.splice(targetIndex, 0, sourceId);
  return { ids: next, position: targetIndex + 1 };
}
