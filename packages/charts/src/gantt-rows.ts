import type { ChartX } from "./chart-types";
import { type GanttRange, ganttDate, ganttDayValue, ganttIsDateOnly } from "./gantt-time";

export type GanttTask = Readonly<{
  id: string;
  name: string;
  description?: string;
  start?: ChartX;
  end?: ChartX;
  group?: string;
}>;

export type GanttSegment = Readonly<{
  key: string;
  row: number;
  from: number;
  to: number;
  start: Date;
  end: Date;
  timed: boolean;
  group: string | undefined;
}>;

export type GanttRow = Readonly<{
  id: string;
  index: number;
  name: string;
  description: string | undefined;
  group: string | undefined;
  segments: readonly GanttSegment[];
  from: number | null;
  to: number | null;
}>;

const MIN_TIMED_DAYS = 1 / 288;

function endValue(today: Date, start: number, startInput: ChartX, endInput: ChartX | undefined): number {
  const timed = !ganttIsDateOnly(startInput);
  if (endInput === undefined) return start + (timed ? MIN_TIMED_DAYS : 1);
  const end = ganttDate(endInput);
  if (!end) return start + (timed ? MIN_TIMED_DAYS : 1);
  const value = ganttIsDateOnly(endInput) ? ganttDayValue(today, end) + 1 : ganttDayValue(today, end);
  return Math.max(value, start + MIN_TIMED_DAYS);
}

function dayToDate(today: Date, value: number): Date {
  const day = Math.floor(value);
  const seconds = Math.round((value - day) * 86_400);
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() + day, 0, 0, seconds);
}

function toSegments(task: GanttTask, row: number, today: Date): GanttSegment[] {
  if (task.start === undefined) return [];
  const start = ganttDate(task.start);
  if (!start) return [];
  const from = ganttDayValue(today, start);
  const to = endValue(today, from, task.start, task.end);
  const timed = !ganttIsDateOnly(task.start);
  const end = timed ? dayToDate(today, to) : (ganttDate(task.end) ?? start);
  return [{ key: task.id, row, from, to, start, end, timed, group: task.group }];
}

export function ganttRows(tasks: readonly GanttTask[], today: Date): GanttRow[] {
  return tasks.map((task, index) => {
    const segments = toSegments(task, index, today);
    return {
      id: task.id,
      index,
      name: task.name,
      description: task.description,
      group: task.group,
      segments,
      from: segments[0]?.from ?? null,
      to: segments[0]?.to ?? null,
    };
  });
}

export function ganttExtent(rows: readonly GanttRow[], extra: readonly number[]): GanttRange | null {
  const values = [...rows.flatMap((row) => (row.from === null || row.to === null ? [] : [row.from, row.to])), ...extra];
  if (values.length === 0) return null;
  return { start: Math.min(...values), end: Math.max(...values) };
}
