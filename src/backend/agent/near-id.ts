const NEAR_ID_EDITS = 2;

export function isNearId(id: string, known: string): boolean {
  return withinEdits(id, known, NEAR_ID_EDITS);
}

function withinEdits(from: string, to: string, limit: number): boolean {
  if (Math.abs(from.length - to.length) > limit) return false;
  const over = limit + 1;
  let previous = Array.from({ length: to.length + 1 }, (_, index) => index);
  for (let row = 1; row <= from.length; row++) {
    const current = [row];
    for (let column = 1; column <= to.length; column++) {
      const change = from[row - 1] === to[column - 1] ? 0 : 1;
      current.push(
        Math.min(
          (previous[column] ?? over) + 1,
          (current[column - 1] ?? over) + 1,
          (previous[column - 1] ?? over) + change,
        ),
      );
    }
    if (Math.min(...current) > limit) return false;
    previous = current;
  }
  return (previous[to.length] ?? over) <= limit;
}
