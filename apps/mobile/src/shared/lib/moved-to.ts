export function movedTo<T>(items: readonly T[], item: T, index: number): T[] {
  const rest = items.filter((entry) => entry !== item);
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, item);
  return rest;
}
