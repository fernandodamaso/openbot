import { type ChartFormat, numericCell } from "./chart-format";
import { seriesColor } from "./chart-parts";
import type { ChartCell } from "./chart-types";

export function cellLabel(cell: ChartCell, formatX: ChartFormat["formatX"]): string {
  return cell === null || cell === undefined ? "" : formatX(cell);
}

export function cellAmount(cell: ChartCell): number {
  return Math.max(0, numericCell(cell) ?? 0);
}

export function entityColor(label: string, index: number): string {
  return seriesColor({ key: label, label }, index);
}
