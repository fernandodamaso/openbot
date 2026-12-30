import type { RoutineCalendarRoutine } from "@openbot/contracts/ipc";
import {
  ROUTINE_CALENDAR_DAY_PARTS,
  type RoutineCalendarDay,
  type RoutineCalendarDayPart,
  type RoutineCalendarOutcome,
} from "@openbot/contracts/team-protocol/routine-calendar-overview-v1";
import { routineRunOutcome } from "@openbot/team-client/routine-calendar";

export interface ScheduleEntry {
  id: string;
  routine: RoutineCalendarRoutine;
  status: RoutineCalendarOutcome;
  at: number | null;
  runs: number;
  failed: number;
}

export type ScheduleDayItem =
  | { kind: "heading"; key: string; part: RoutineCalendarDayPart; next: boolean }
  | { kind: "alert" | "next" | "row"; key: string; entry: ScheduleEntry }
  | { kind: "more"; key: string; part: RoutineCalendarDayPart; left: number };

export interface ScheduleDayPartView {
  open: boolean;
  pages: readonly RoutineCalendarDay[] | undefined;
  hasMore: boolean;
  failed: boolean;
}

export type ScheduleDayParts = Record<RoutineCalendarDayPart, ScheduleDayPartView>;

export function scheduleMoreKey(part: RoutineCalendarDayPart): string {
  return `more:${part}`;
}

function scheduleEntries(pages: readonly RoutineCalendarDay[], asOf = 0): ScheduleEntry[] {
  const entries = new Map<string, ScheduleEntry>();
  for (const page of pages) {
    const routines = new Map(page.routines.map((routine) => [routine.id, routine]));
    for (const run of page.runs) {
      const routine = routines.get(run.routineId);
      const at = Date.parse(run.at);
      if (!routine || entries.has(run.id) || (run.status === "scheduled" && at <= asOf)) continue;
      const status = routineRunOutcome(run.status, routine.active);
      entries.set(run.id, { id: run.id, routine, status, at, runs: 1, failed: 0 });
    }
    for (const { routineId, count, failed, remaining } of page.frequent) {
      const routine = routines.get(routineId);
      if (!routine || entries.has(routineId)) continue;
      const status = failed > 0 ? "failed" : !routine.active ? "paused" : remaining > 0 ? "active" : "completed";
      entries.set(routineId, { id: routineId, routine, status, at: null, runs: count, failed });
    }
  }
  return [...entries.values()];
}

function entryPart({ at, status }: ScheduleEntry): RoutineCalendarDayPart {
  if (status === "failed") return "failed";
  if (at === null) return "frequent";
  return status === "completed" ? "completed" : "planned";
}

export function scheduleDayItems(
  day: RoutineCalendarDay,
  parts: ScheduleDayParts,
  isToday: boolean,
): ScheduleDayItem[] {
  const preview = scheduleEntries([day]);
  const latestPart = new Map(preview.map((entry) => [entry.id, entryPart(entry)]));
  const items: ScheduleDayItem[] = [];
  for (const part of ROUTINE_CALENDAR_DAY_PARTS) {
    const total = day.parts[part];
    if (total === 0) continue;
    const { open, pages, hasMore } = parts[part];
    const first = preview.filter((entry) => entryPart(entry) === part);
    const entries =
      open && pages
        ? scheduleEntries(pages, day.asOf).filter(({ id }) => (latestPart.get(id) ?? part) === part)
        : first;
    const next = part === "planned" && isToday ? first.find(({ status }) => status === "active") : undefined;
    items.push({ kind: "heading", key: `heading:${part}`, part, next: next !== undefined });
    if (next) items.push({ kind: "next", key: `next:${next.id}`, entry: next });
    const rows = entries.filter(({ id }) => id !== next?.id);
    const waits = open ? pages === undefined || hasMore : entries.length < total;
    const kind = part === "failed" ? "alert" : "row";
    for (const entry of rows) items.push({ kind, key: `${part}:${entry.id}`, entry });
    if (waits)
      items.push({ kind: "more", key: scheduleMoreKey(part), part, left: Math.max(1, total - entries.length) });
  }
  return items;
}
