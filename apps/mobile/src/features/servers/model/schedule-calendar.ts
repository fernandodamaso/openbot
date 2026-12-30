import type { RoutineCalendarInput } from "@openbot/contracts/ipc";
import type { RoutineCalendarDayPart } from "@openbot/contracts/team-protocol/routine-calendar-overview-v1";
import {
  addCalendarDays,
  addCalendarMonths,
  type CalendarDay,
  calendarMonthStart,
  calendarWeekStart,
} from "@openbot/team-client/routine-calendar-dates";
import type { QueryClient } from "@tanstack/react-query";
import { type QueryScope, queryKeys } from "@/features/workspace/model/query-keys";
import type { MobileWorkspaceContextValue } from "@/features/workspace/model/workspace-types";
import { hostScheduleFilter, type ScheduleFilter } from "./schedule-view";

const DAY_MS = 86_400_000;
export const WEEK_DAYS = 7;
export const MONTH_RADIUS = 134;
export const PICKER_YEARS = 10;
export const WEEK_RADIUS = 580;
const SCHEDULE_WEEK_STARTS_ON = 1;

type LoadRoutineMonth = MobileWorkspaceContextValue["loadRoutineMonth"];
type LoadRoutineDay = MobileWorkspaceContextValue["loadRoutineDay"];

const TIME_ZONE_TTL_MS = 60_000;
let phoneTimeZoneCache: { timeZone: string; readAt: number } | null = null;

export function phoneTimeZone(now = Date.now()): string {
  if (!phoneTimeZoneCache || now - phoneTimeZoneCache.readAt >= TIME_ZONE_TTL_MS)
    phoneTimeZoneCache = { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, readAt: now };
  return phoneTimeZoneCache.timeZone;
}

export function daysBetween(from: CalendarDay, to: CalendarDay): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

export function monthsBetween(from: CalendarDay, to: CalendarDay): number {
  const months = (day: CalendarDay) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  return months(to) - months(from);
}

export function scheduleWeekStart(day: CalendarDay): CalendarDay {
  return calendarWeekStart(day, SCHEDULE_WEEK_STARTS_ON);
}

export function middleOfWeek(weekStart: CalendarDay): CalendarDay {
  return addCalendarDays(weekStart, 3);
}

export function monthGrid(month: CalendarDay): { start: CalendarDay; weeks: number } {
  const start = scheduleWeekStart(month);
  return { start, weeks: Math.ceil(daysBetween(start, addCalendarMonths(month, 1)) / WEEK_DAYS) };
}

function scheduleRange(start: CalendarDay, days: number): RoutineCalendarInput {
  return {
    from: new Date(`${start}T00:00:00`).toISOString(),
    to: new Date(`${addCalendarDays(start, days)}T00:00:00`).toISOString(),
  };
}

export function scheduleMonthQuery(
  queryScope: QueryScope,
  serverId: string,
  month: CalendarDay,
  filter: ScheduleFilter,
  load: LoadRoutineMonth,
) {
  const { start, weeks } = monthGrid(month);
  const range = scheduleRange(start, weeks * WEEK_DAYS);
  const timeZone = phoneTimeZone();
  const wanted = hostScheduleFilter(filter);
  return {
    queryKey: [...queryKeys.serverRoutines(queryScope, serverId, range.from, range.to), "month", timeZone, wanted],
    queryFn: () => load({ ...range, ...wanted, timeZone }, serverId),
    retry: false,
    staleTime: 60_000,
  };
}

export function scheduleDayQuery(
  queryScope: QueryScope,
  serverId: string,
  day: CalendarDay,
  filter: ScheduleFilter,
  load: LoadRoutineDay,
  part?: RoutineCalendarDayPart,
) {
  const range = scheduleRange(day, 1);
  const wanted = hostScheduleFilter(filter);
  return {
    queryKey: [
      ...queryKeys.serverRoutines(queryScope, serverId, range.from, range.to),
      "day",
      part ?? "first",
      phoneTimeZone(),
      wanted,
    ],
    queryFn: ({ pageParam }: { pageParam: string }) =>
      load({ ...range, ...wanted, ...(part ? { part } : {}), ...(pageParam ? { cursor: pageParam } : {}) }, serverId),
  };
}

export async function prefetchScheduleMonth(
  queryClient: QueryClient,
  queryScope: QueryScope,
  serverId: string,
  today: CalendarDay,
  filter: ScheduleFilter,
  load: LoadRoutineMonth,
): Promise<void> {
  await queryClient.prefetchQuery(scheduleMonthQuery(queryScope, serverId, calendarMonthStart(today), filter, load));
}
