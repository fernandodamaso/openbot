import type { AppFormat } from "@openbot/i18n";
import { useText } from "@openbot/ui/text";
import type { ChartCell, ChartX } from "./chart-types";

const COMPACT_FROM = 10_000;
const DAY_MS = 86_400_000;

const FULL_NUMBER = { maximumFractionDigits: 2 } as const;
const COMPACT_NUMBER = { notation: "compact", maximumFractionDigits: 1 } as const;
const WHOLE_PERCENT = { maximumFractionDigits: 0 } as const;
const PRECISE_PERCENT = { maximumFractionDigits: 1 } as const;
const DAY_AND_MONTH = { month: "short", day: "numeric" } as const;
const MONTH_ONLY = { month: "short" } as const;
const MONTH_AND_YEAR = { month: "short", year: "numeric" } as const;
const YEAR_ONLY = { year: "numeric" } as const;
const HOUR_AND_MINUTE = { hour: "numeric", minute: "2-digit" } as const;
const DATE_AND_TIME = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } as const;
const FULL_DATE = { month: "short", day: "numeric", year: "numeric" } as const;

export type ChartFormat = Readonly<{
  formatValue: (value: number) => string;
  formatX: (value: ChartX) => string;
  axisValueFormat: (ticks: readonly number[]) => (value: number) => string;
  timeTickFormat: (spanMs: number) => (value: Date) => string;
  titleFormat: (values: readonly ChartX[]) => (value: ChartX) => string;
  formatShare: (share: number) => string;
  formatPreciseShare: (share: number) => string;
}>;

export function useChartFormat(): ChartFormat {
  return createChartFormat(useText().format);
}

function createChartFormat(format: AppFormat): ChartFormat {
  const formatValue = (value: number) => format.number(value, FULL_NUMBER);
  const formatX = (value: ChartX) => {
    if (value instanceof Date) return format.date(value, FULL_DATE);
    if (typeof value === "number") return formatValue(value);
    return value;
  };
  return {
    formatValue,
    formatX,
    axisValueFormat: (ticks) => {
      const largest = Math.max(0, ...ticks.map((tick) => Math.abs(tick)));
      return largest >= COMPACT_FROM ? (value) => format.number(value, COMPACT_NUMBER) : formatValue;
    },
    timeTickFormat: (spanMs) => {
      if (spanMs <= 2 * DAY_MS)
        return (value) => format.date(value, isMidnight(value) ? DAY_AND_MONTH : HOUR_AND_MINUTE);
      if (spanMs <= 120 * DAY_MS) return (value) => format.date(value, DAY_AND_MONTH);
      if (spanMs <= 730 * DAY_MS) return (value) => format.date(value, monthTickOptions(value));
      return (value) => format.date(value, YEAR_ONLY);
    },
    titleFormat: (values) => {
      const times = values.flatMap((value) => (value instanceof Date ? [value.getTime()] : []));
      if (times.length !== values.length || times.length === 0) return formatX;
      const span = Math.max(...times) - Math.min(...times);
      if (span > 2 * DAY_MS) return formatX;
      return (value) => (value instanceof Date ? format.date(value, DATE_AND_TIME) : formatX(value));
    },
    formatShare: (share) => format.percent(Number.isFinite(share) ? share : 0, WHOLE_PERCENT),
    formatPreciseShare: (share) => format.percent(share, PRECISE_PERCENT),
  };
}

function monthTickOptions(value: Date) {
  if (value.getDate() !== 1) return DAY_AND_MONTH;
  return value.getMonth() === 0 ? MONTH_AND_YEAR : MONTH_ONLY;
}

export function numericCell(cell: ChartCell): number | null {
  return typeof cell === "number" && Number.isFinite(cell) ? cell : null;
}

export function isMidnight(value: Date): boolean {
  return value.getHours() === 0 && value.getMinutes() === 0;
}
