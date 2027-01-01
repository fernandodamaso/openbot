import { numericCell } from "./chart-format";
import { lerp } from "./chart-motion";
import type { ShownSeries } from "./chart-series";
import type { ChartRow } from "./chart-types";

const BAR_RADIUS = 8;
const GROUP_GAP = 4;
const GROUPED_BAR_MAX = 28;
export const SINGLE_BAR_MAX = 40;

type Span = Readonly<{ from: number; to: number }>;

export type Segment = Readonly<{
  band: number;
  slot: number;
  series: ShownSeries;
  from: number;
  to: number;
  outer: boolean;
  inner: boolean;
}>;

export type BarGeometry = Readonly<{
  id: string;
  band: number;
  key: string;
  color: string;
  crossStart: number;
  thickness: number;
  from: number;
  to: number;
  growth: number;
  outer: boolean;
}>;

export type BarShape = Readonly<{ bars: readonly BarGeometry[] }>;

export function barGroup(
  bandwidth: number,
  count: number,
): Readonly<{ thickness: number; gap: number; width: number }> {
  if (count <= 1) {
    const thickness = Math.min(bandwidth, SINGLE_BAR_MAX);
    return { thickness, gap: 0, width: thickness };
  }
  const equalShare = bandwidth / (count * 2 - 1);
  const gap = Math.min(GROUP_GAP, equalShare);
  const thickness = Math.min((bandwidth - gap * (count - 1)) / count, GROUPED_BAR_MAX);
  return { thickness, gap, width: thickness * count + gap * (count - 1) };
}

export function bandTotal(row: ChartRow | undefined, series: readonly ShownSeries[]): number | null {
  let total = 0;
  let found = false;
  for (const entry of series) {
    const value = numericCell(row?.[entry.key]);
    if (value === null) continue;
    total += value;
    found = true;
  }
  return found ? total : null;
}

export function stackTotals(rows: readonly ChartRow[], series: readonly ShownSeries[]): number[] {
  return rows.flatMap((row) => {
    let positive = 0;
    let negative = 0;
    for (const entry of series) {
      const value = numericCell(row[entry.key]) ?? 0;
      if (value >= 0) positive += value;
      else negative += value;
    }
    return [positive, negative];
  });
}

export function groupSegments(rows: readonly ChartRow[], series: readonly ShownSeries[]): Segment[] {
  return rows.flatMap((row, band) =>
    series.flatMap((entry, slot) => {
      const value = numericCell(row[entry.key]);
      if (value === null) return [];
      return [{ band, slot, series: entry, from: 0, to: value, outer: true, inner: false }];
    }),
  );
}

export function stackSegments(rows: readonly ChartRow[], series: readonly ShownSeries[]): Segment[] {
  return rows.flatMap((row, band) => {
    const cells = series.map((entry, slot) => ({ entry, slot, value: numericCell(row[entry.key]) ?? 0 }));
    const lastPositive = cells.findLast((cell) => cell.value > 0)?.slot;
    const lastNegative = cells.findLast((cell) => cell.value < 0)?.slot;
    let positive = 0;
    let negative = 0;
    return cells.flatMap((cell) => {
      if (cell.value === 0) return [];
      const isPositive = cell.value > 0;
      const from = isPositive ? positive : negative;
      const to = from + cell.value;
      if (isPositive) positive = to;
      else negative = to;
      const outer = cell.slot === (isPositive ? lastPositive : lastNegative);
      return [{ band, slot: cell.slot, series: cell.entry, from, to, outer, inner: from !== 0 }];
    });
  });
}

export function mixBars(from: BarShape, to: BarShape, progress: number): BarShape {
  return {
    bars: to.bars.map((target) => {
      const source = from.bars.find((bar) => bar.id === target.id);
      const start = source ?? { ...target, to: target.from };
      return {
        ...target,
        crossStart: lerp(start.crossStart, target.crossStart, progress),
        thickness: lerp(start.thickness, target.thickness, progress),
        from: lerp(start.from, target.from, progress),
        to: lerp(start.to, target.to, progress),
        growth: lerp(start.growth, target.growth, progress),
      };
    }),
  };
}

export function stackSpans(bars: readonly BarGeometry[]): Span[] {
  const stackOf = (bar: BarGeometry) => `${bar.band}:${Math.sign(bar.growth)}`;
  const edges = new Map<string, { low: number; high: number }>();
  for (const bar of bars) {
    const { low, high } = edges.get(stackOf(bar)) ?? { low: bar.from, high: bar.from };
    edges.set(stackOf(bar), { low: Math.min(low, bar.from, bar.to), high: Math.max(high, bar.from, bar.to) });
  }
  return bars.map((bar) => {
    const { low, high } = edges.get(stackOf(bar)) ?? { low: bar.from, high: bar.to };
    return bar.growth > 0 ? { from: low, to: high } : { from: high, to: low };
  });
}

export function barPath(horizontal: boolean, crossStart: number, thickness: number, bar: Span, stack: Span): string {
  const radius = Math.min(BAR_RADIUS, thickness / 2, Math.abs(stack.to - stack.from));
  const outward = Math.sign(stack.to - stack.from);
  const distances = [Math.abs(stack.to - bar.from), Math.abs(stack.to - bar.to)];
  const near = Math.max(...distances);
  const far = Math.min(...distances);
  const bend = Math.min(near, Math.max(far, radius));
  const crossEnd = crossStart + thickness;
  const sweep = horizontal === outward > 0 ? 1 : 0;
  const inset = (distance: number) => radius - Math.sqrt(radius ** 2 - Math.max(0, radius - distance) ** 2);
  const point = (distance: number, cross: number) => {
    const along = stack.to - outward * distance;
    return horizontal ? `${along},${cross}` : `${cross},${along}`;
  };
  return [
    `M${point(near, crossStart + inset(near))}`,
    `L${point(bend, crossStart + inset(bend))}`,
    `A${radius},${radius} 0 0 ${sweep} ${point(far, crossStart + inset(far))}`,
    `L${point(far, crossEnd - inset(far))}`,
    `A${radius},${radius} 0 0 ${sweep} ${point(bend, crossEnd - inset(bend))}`,
    `L${point(near, crossEnd - inset(near))}`,
    "Z",
  ].join("");
}
