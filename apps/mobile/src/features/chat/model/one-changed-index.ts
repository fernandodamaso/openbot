export const NO_CHANGED_INDEX = -1;

export function oneChangedIndex<T>(before: readonly T[], after: readonly T[]): number | null {
  if (before.length !== after.length) return null;
  let changed = NO_CHANGED_INDEX;
  for (let index = 0; index < after.length; index += 1) {
    if (before[index] === after[index]) continue;
    if (changed !== NO_CHANGED_INDEX) return null;
    changed = index;
  }
  return changed;
}
