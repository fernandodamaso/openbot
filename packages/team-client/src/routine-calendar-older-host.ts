import type { RoutineCalendarInput, RoutineCalendarOwner } from "@openbot/contracts/ipc";
import {
  ROUTINE_CALENDAR_OVERVIEW_LIMITS,
  type RoutineCalendarDay,
  type RoutineCalendarDayPart,
  type RoutineCalendarMonth,
  type RoutineCalendarMonthDay,
} from "@openbot/contracts/team-protocol/routine-calendar-overview-v1";
import type { RoutineCalendarPage } from "@openbot/contracts/team-protocol/routine-calendar-pages-v1";
import {
  type CalendarRange,
  type CalendarRow,
  calendarRunHistory,
  dayFinder,
  routineRunOutcome,
} from "./routine-calendar";
import {
  type CalendarDayCursor,
  type CalendarOverviewFilter,
  isUsualSchedule,
  localCalendarDays,
  routineCalendarDay,
  routineCalendarMonth,
  sameCalendarOwner,
} from "./routine-calendar-overview";

const WEEK_DAYS = 7;
const RUNS_KEPT_BY_ROUTINE = 100;
const MOST_HISTORY_RUNS = 4_000;
const MOST_HISTORY_ROUTINES = 2_000;

export class HostUpdateNeededError extends Error {
  override readonly name = "HostUpdateNeededError";
}

export type OlderHostRead = (
  kind: "week" | "day" | "records",
  input: RoutineCalendarInput,
) => Promise<RoutineCalendarPage>;

export interface OlderHostFilter extends CalendarOverviewFilter {
  keeps: ((owner: RoutineCalendarOwner) => boolean) | null;
}

function inputOf(from: number, to: number): RoutineCalendarInput {
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

export function calendarWeeks(range: CalendarRange, timeZone: string): RoutineCalendarInput[] {
  const days = localCalendarDays(range, timeZone);
  const weeks: RoutineCalendarInput[] = [];
  for (let index = 0; index < days.length; index += WEEK_DAYS) {
    const first = days[index];
    const last = days[Math.min(index + WEEK_DAYS, days.length) - 1];
    if (first && last) weeks.push(inputOf(first.start, last.end));
  }
  return weeks;
}

function isFiltered({ keeps, statuses, frequent }: OlderHostFilter): boolean {
  return keeps !== null || statuses !== null || !frequent;
}

function rowsOf({ routines, runs }: RoutineCalendarPage): CalendarRow[] {
  const history = calendarRunHistory(runs);
  return routines.map((routine) => ({ routine, history: history.get(routine.id) ?? [] }));
}

async function historyRows(
  read: OlderHostRead,
  range: CalendarRange,
  routines: number,
  runs: number,
): Promise<CalendarRow[] | null> {
  if (routines > MOST_HISTORY_ROUTINES || Math.min(runs, routines * RUNS_KEPT_BY_ROUTINE) > MOST_HISTORY_RUNS)
    return null;
  const page = await read("records", inputOf(range.from.getTime(), range.to.getTime()));
  return page.next === null ? rowsOf(page) : null;
}

function addRows(rows: readonly CalendarRow[], { keeps }: OlderHostFilter, add: (row: CalendarRow) => void): void {
  for (const row of rows) if (!keeps || keeps(row.routine.owner)) add(row);
}

function monthOfWeeks(pages: readonly RoutineCalendarPage[], timeZone: string): RoutineCalendarMonth {
  const dayOf = dayFinder(timeZone);
  const days = new Map<string, RoutineCalendarMonthDay>();
  for (const page of pages) {
    for (const { day, count } of page.days) days.set(day, { day, count, failed: 0, usual: false, owners: [] });
    const routines = new Map(page.routines.map((routine) => [routine.id, routine]));
    for (const run of page.runs) {
      const routine = routines.get(run.routineId);
      const day = days.get(dayOf(Date.parse(run.at)));
      if (!routine || !day) continue;
      const failed = routineRunOutcome(run.status, routine.active) === "failed";
      if (failed) day.failed++;
      if (isUsualSchedule(routine.schedule)) day.usual = true;
      else if (
        !failed &&
        day.owners.length < ROUTINE_CALENDAR_OVERVIEW_LIMITS.dayOwners &&
        !day.owners.some((owner) => sameCalendarOwner(owner, routine.owner))
      )
        day.owners.push(routine.owner);
    }
  }
  return {
    days: [...days.values()],
    total: Math.max(0, ...pages.map((page) => page.total)),
    asOf: pages[0]?.asOf ?? Date.now(),
  };
}

export async function olderHostMonth(
  read: OlderHostRead,
  range: CalendarRange,
  timeZone: string,
  filter: OlderHostFilter,
  firstWeek: RoutineCalendarPage,
): Promise<RoutineCalendarMonth> {
  const [, ...otherWeeks] = calendarWeeks(range, timeZone);
  const pages = [firstWeek, ...(await Promise.all(otherWeeks.map((week) => read("week", week))))];
  const summary = monthOfWeeks(pages, timeZone);
  if (!isFiltered(filter)) return summary;
  const now = new Date(firstWeek.asOf);
  const today = dayFinder(timeZone)(now.getTime());
  const runs = summary.days.reduce((sum, { day, count }) => (day <= today ? sum + count : sum), 0);
  const rows = await historyRows(read, range, summary.total, runs);
  if (!rows) throw new HostUpdateNeededError();
  const month = routineCalendarMonth(range, now, timeZone, filter);
  addRows(rows, filter, month.add);
  return month.result();
}

export async function olderHostDay(
  read: OlderHostRead,
  range: CalendarRange,
  filter: OlderHostFilter,
  part: RoutineCalendarDayPart | null,
  cursor: CalendarDayCursor | null,
  firstPage: RoutineCalendarPage,
): Promise<RoutineCalendarDay & { partial?: true }> {
  const now = new Date(cursor?.asOf ?? firstPage.asOf);
  const day = routineCalendarDay(range, now, filter);
  const runs = firstPage.days.reduce((sum, { count }) => sum + count, 0);
  const whole = firstPage.next === null ? rowsOf(firstPage) : await historyRows(read, range, firstPage.total, runs);
  if (whole) {
    addRows(whole, filter, day.add);
    return day.result(part, cursor);
  }
  if (isFiltered(filter)) throw new HostUpdateNeededError();
  const rows = new Map(rowsOf(firstPage).map((row) => [row.routine.id, row]));
  if (now > range.from && now < range.to)
    for (const row of rowsOf(await read("day", inputOf(now.getTime(), range.to.getTime()))))
      if (!rows.has(row.routine.id)) rows.set(row.routine.id, row);
  addRows([...rows.values()], filter, day.add);
  return { ...day.result(part, cursor), partial: true };
}
