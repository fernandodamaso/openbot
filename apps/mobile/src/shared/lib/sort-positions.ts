import { haptics } from "./haptics";

export type Positions = Record<string, number>;

export function positionsOf(ids: readonly string[]): Positions {
  return Object.fromEntries(ids.map((id, index) => [id, index]));
}

export function orderOf(positions: Positions): string[] {
  "worklet";
  return Object.keys(positions).sort((a, b) => (positions[a] ?? 0) - (positions[b] ?? 0));
}

export function movePosition(positions: Positions, id: string, target: number): Positions {
  "worklet";
  const order = orderOf(positions).filter((candidate) => candidate !== id);
  order.splice(target, 0, id);
  const next: Positions = {};
  for (let index = 0; index < order.length; index += 1) next[order[index] ?? ""] = index;
  return next;
}

export function selectionHaptic(): void {
  void haptics.selection();
}
