import type {
  RoutineCalendarOwner,
  RoutineCalendarRoutine,
  RoutineCalendarRun,
  RoutineSchedule,
} from "@openbot/contracts/ipc";
import { isDynamicRecord, isNumber, isOneOf, isString } from "@openbot/contracts/runtime-values";
import {
  type FrequentRoutine,
  ROUTINE_CALENDAR_DAY_PARTS,
  ROUTINE_CALENDAR_OVERVIEW_LIMITS,
  type RoutineCalendarDay,
  type RoutineCalendarDayPart,
  type RoutineCalendarMonth,
  type RoutineCalendarOutcome,
} from "@openbot/contracts/team-protocol/routine-calendar-overview-v1";
import {
  type CalendarRange,
  type CalendarRow,
  calendarOccurrences,
  dayFinder,
  routineRunOutcome,
} from "./routine-calendar";
import type { CalendarDay } from "./routine-calendar-dates";
import { intervalMilliseconds } from "./routine-schedule";

const DAY = 86_400_000;
const MOST_LISTED_RUNS = 3;
const EVERY_MONTH = 12;
const USUAL_CRON = /^\s*\S+\s+\S+\s+\*\s+\*\s+(?:\*|1-5|MON-FRI)\s*$/iu;

export interface CalendarOverviewFilter {
  statuses: ReadonlySet<RoutineCalendarOutcome> | null;
  frequent: boolean;
}

export interface CalendarDayCursor {
  asOf: number;
  part: RoutineCalendarDayPart;
  rank: number;
  at: number;
  name: string;
  routineId: string;
  id: string;
}

function isFrequentSchedule(schedule: RoutineSchedule): boolean {
  if (schedule.kind === "hourly") return true;
  if (schedule.kind === "interval")
    return intervalMilliseconds(schedule.amount, schedule.unit) * MOST_LISTED_RUNS < DAY;
  return (
    schedule.kind === "advanced" &&
    schedule.time.kind === "every" &&
    intervalMilliseconds(schedule.time.amount, schedule.time.unit) * MOST_LISTED_RUNS < DAY
  );
}

export function isUsualSchedule(schedule: RoutineSchedule): boolean {
  switch (schedule.kind) {
    case "hourly":
    case "daily":
    case "weekdays":
      return true;
    case "interval":
      return intervalMilliseconds(schedule.amount, schedule.unit) <= DAY;
    case "advanced":
      return (
        schedule.months.length === EVERY_MONTH &&
        (schedule.days.kind === "every-day" ||
          (schedule.days.kind === "days-of-week" && schedule.days.days.length >= 5))
      );
    case "custom":
      return USUAL_CRON.test(schedule.expression);
    default:
      return false;
  }
}

interface DayMark {
  at: number;
  owner: RoutineCalendarOwner;
}

interface MonthDay {
  day: CalendarDay;
  start: number;
  end: number;
  count: number;
  failed: number;
  usual: boolean;
  marks: DayMark[];
}

export function localCalendarDays(
  { from, to }: CalendarRange,
  timeZone: string,
): { day: CalendarDay; start: number; end: number }[] {
  const dayOf = dayFinder(timeZone);
  const last = to.getTime();
  const days: { day: CalendarDay; start: number; end: number }[] = [];
  for (let start = from.getTime(); start < last; ) {
    const day = dayOf(start);
    let end = last;
    if (dayOf(last - 1) !== day) {
      let low = start;
      while (end - low > 1) {
        const middle = Math.floor((low + end) / 2);
        if (dayOf(middle) === day) low = middle;
        else end = middle;
      }
    }
    days.push({ day, start, end });
    start = end;
  }
  return days;
}

function wants(filter: CalendarOverviewFilter, outcome: RoutineCalendarOutcome): boolean {
  return filter.statuses === null || filter.statuses.has(outcome);
}

export function sameCalendarOwner(left: RoutineCalendarOwner, right: RoutineCalendarOwner): boolean {
  return left.kind === "agent"
    ? right.kind === "agent" && left.agentId === right.agentId
    : right.kind === "channel" && left.channelId === right.channelId;
}

export function routineCalendarMonth(
  range: CalendarRange,
  now: Date,
  timeZone: string,
  filter: CalendarOverviewFilter,
) {
  const days = localCalendarDays(range, timeZone).map(
    (day): MonthDay => ({
      ...day,
      count: 0,
      failed: 0,
      usual: false,
      marks: [],
    }),
  );
  const occurrences = calendarOccurrences(range, now);
  const rangeStart = range.from.getTime();
  const rangeEnd = range.to.getTime();
  const nowMs = now.getTime();
  const all = new Int32Array(days.length);
  const shown = new Int32Array(days.length);
  const failed = new Int32Array(days.length);
  const first = new Float64Array(days.length);
  let total = 0;

  const dayIndex = (at: number) => {
    let low = 0;
    let high = days.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((days[middle]?.start ?? Infinity) <= at) low = middle;
      else high = middle - 1;
    }
    return low;
  };

  const count = (index: number, at: number, runs: number, outcome: RoutineCalendarOutcome) => {
    all[index] = (all[index] ?? 0) + runs;
    if (!wants(filter, outcome)) return;
    const counted = outcome === "paused" ? 1 : runs;
    shown[index] = (shown[index] ?? 0) + counted;
    if (outcome === "failed") failed[index] = (failed[index] ?? 0) + counted;
    first[index] = Math.min(first[index] ?? Infinity, at);
  };

  const add = ({ routine, history }: CalendarRow) => {
    total++;
    const always = isFrequentSchedule(routine.schedule);
    if (always && !filter.frequent) return;
    const usual = always || isUsualSchedule(routine.schedule);
    all.fill(0);
    shown.fill(0);
    failed.fill(0);
    first.fill(Infinity);
    const made: number[] = [];
    for (const run of history) {
      const at = Date.parse(run.scheduledFor);
      if (!(at >= rangeStart && at < rangeEnd)) continue;
      if (at > nowMs) made.push(at);
      count(dayIndex(at), at, 1, routineRunOutcome(run.status, routine.active));
    }
    const times = occurrences(routine);
    let from = 0;
    while (from < times.count) {
      const at = times.at(from);
      const index = dayIndex(at);
      const day = days[index];
      if (!day) break;
      const end = times.lowerBound(day.end);
      let runs = end - from;
      for (const start of made)
        if (start >= day.start && start < day.end && times.at(times.lowerBound(start)) === start) runs--;
      if (runs > 0) count(index, at, runs, routine.active ? "active" : "paused");
      from = end;
    }
    for (let index = 0; index < days.length; index++) {
      const day = days[index];
      const runs = shown[index] ?? 0;
      if (!day || runs === 0) continue;
      const frequent = always || (all[index] ?? 0) > MOST_LISTED_RUNS;
      if (frequent && !filter.frequent) continue;
      day.count += runs;
      day.failed += failed[index] ?? 0;
      if (usual || frequent) {
        day.usual = true;
        continue;
      }
      if (runs === failed[index]) continue;
      mark(day.marks, first[index] ?? Infinity, routine.owner);
    }
  };

  const result = (): RoutineCalendarMonth => ({
    days: days.map(({ day, count, failed, usual, marks }) => ({
      day,
      count,
      failed,
      usual,
      owners: marks.map(({ owner }) => owner),
    })),
    total,
    asOf: nowMs,
  });
  return { add, result };
}

function mark(marks: DayMark[], at: number, owner: RoutineCalendarOwner): void {
  const known = marks.findIndex((item) => sameCalendarOwner(item.owner, owner));
  if (known >= 0) {
    if ((marks[known]?.at ?? 0) <= at) return;
    marks.splice(known, 1);
  }
  const index = marks.findIndex((item) => item.at > at);
  marks.splice(index < 0 ? marks.length : index, 0, { at, owner });
  if (marks.length > ROUTINE_CALENDAR_OVERVIEW_LIMITS.dayOwners) marks.pop();
}

type ListedRun = Pick<RoutineCalendarRun, "id" | "status">;

interface DayItem {
  rank: number;
  at: number;
  name: string;
  id: string;
  routine: RoutineCalendarRoutine;
  run?: RoutineCalendarRun;
  frequent?: FrequentRoutine;
}

const RUN_PLACE: Record<RoutineCalendarOutcome, { part: RoutineCalendarDayPart; rank: number }> = {
  failed: { part: "failed", rank: 0 },
  active: { part: "planned", rank: 0 },
  paused: { part: "planned", rank: 1 },
  completed: { part: "completed", rank: 0 },
};

type DayPlace = Pick<DayItem, "rank" | "at" | "name" | "id"> & { routineId: string };

function dayOrder({ rank, at, name, id, routine }: DayItem, place: DayPlace): number {
  return (
    rank - place.rank ||
    at - place.at ||
    compare(name, place.name) ||
    compare(routine.id, place.routineId) ||
    compare(id, place.id)
  );
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function routineCalendarDay(range: CalendarRange, now: Date, filter: CalendarOverviewFilter) {
  const occurrences = calendarOccurrences(range, now);
  const rangeStart = range.from.getTime();
  const rangeEnd = range.to.getTime();
  const nowMs = now.getTime();
  const parts: Record<RoutineCalendarDayPart, DayItem[]> = { failed: [], planned: [], completed: [], frequent: [] };
  let count = 0;

  const listRun = (routine: RoutineCalendarRoutine, at: number, outcome: RoutineCalendarOutcome, run: ListedRun) => {
    const { part, rank } = RUN_PLACE[outcome];
    const kept = { id: run.id, routineId: routine.id, at: new Date(at).toISOString(), status: run.status };
    parts[part].push({ rank, at: part === "completed" ? -at : at, name: "", id: run.id, routine, run: kept });
  };

  const add = ({ routine, history }: CalendarRow) => {
    const always = isFrequentSchedule(routine.schedule);
    if (always && !filter.frequent) return;
    const past = [];
    const made = new Set<number>();
    for (const run of history) {
      const at = Date.parse(run.scheduledFor);
      if (!(at >= rangeStart && at < rangeEnd)) continue;
      if (at > nowMs) made.add(at);
      past.push({ at, run, outcome: routineRunOutcome(run.status, routine.active) });
    }
    const times = occurrences(routine);
    let upcoming = times.count;
    for (const at of made) if (times.at(times.lowerBound(at)) === at) upcoming--;
    const future: RoutineCalendarOutcome = routine.active ? "active" : "paused";
    const listed = wants(filter, future) ? (routine.active ? upcoming : Math.min(upcoming, 1)) : 0;
    const matching = past.filter(({ outcome }) => wants(filter, outcome));
    if (matching.length + listed === 0) return;
    if (always || past.length + upcoming > MOST_LISTED_RUNS) {
      if (!filter.frequent) return;
      count += matching.length + listed;
      const failed = matching.filter(({ outcome }) => outcome === "failed").length;
      const open = matching.filter(({ outcome }) => outcome === "active").length;
      parts[failed > 0 ? "failed" : "frequent"].push({
        rank: failed > 0 ? 1 : 0,
        at: 0,
        name: routine.name,
        id: "",
        routine,
        frequent: {
          routineId: routine.id,
          count: matching.length + listed,
          failed,
          remaining: open + (routine.active ? listed : 0),
        },
      });
      return;
    }
    count += matching.length + listed;
    for (const { at, run, outcome } of matching) listRun(routine, at, outcome, run);
    for (let index = 0, left = listed; left > 0 && index < times.count; index++) {
      const at = times.at(index);
      if (made.has(at)) continue;
      listRun(routine, at, future, { id: `${routine.id}@${new Date(at).toISOString()}`, status: "scheduled" });
      left--;
    }
  };

  const result = (part: RoutineCalendarDayPart | null, cursor: CalendarDayCursor | null): RoutineCalendarDay => {
    const { dayPage, firstFailed, firstPlanned, firstCompleted, firstFrequent } = ROUTINE_CALENDAR_OVERVIEW_LIMITS;
    const asOf = cursor?.asOf ?? nowMs;
    for (const items of Object.values(parts))
      items.sort((left, right) => dayOrder(left, { ...right, routineId: right.routine.id }));
    let shown = [
      ...parts.failed.slice(0, firstFailed),
      ...parts.planned.slice(0, firstPlanned),
      ...parts.completed.slice(0, firstCompleted),
      ...parts.frequent.slice(0, firstFrequent),
    ];
    let next: CalendarDayCursor | null = null;
    if (part) {
      const items = parts[part];
      const start = cursor ? after(items, (item) => dayOrder(item, cursor)) : 0;
      shown = items.slice(start, start + dayPage);
      const last = shown.at(-1);
      if (last && start + shown.length < items.length)
        next = { asOf, part, rank: last.rank, at: last.at, name: last.name, routineId: last.routine.id, id: last.id };
    }
    return {
      routines: [...new Map(shown.map(({ routine }) => [routine.id, routine])).values()],
      runs: shown.flatMap(({ run }) => run ?? []),
      frequent: shown.flatMap(({ frequent }) => frequent ?? []),
      count,
      parts: {
        failed: parts.failed.length,
        planned: parts.planned.length,
        completed: parts.completed.length,
        frequent: parts.frequent.length,
      },
      next: next && JSON.stringify(next),
      asOf,
    };
  };
  return { add, result };
}

function after<T>(items: readonly T[], order: (item: T) => number): number {
  const index = items.findIndex((item) => order(item) > 0);
  return index < 0 ? items.length : index;
}

export function parseCalendarDayCursor(value: string): CalendarDayCursor {
  const data = JSON.parse(value);
  if (
    !isDynamicRecord(data) ||
    !isNumber(data.asOf) ||
    !Number.isSafeInteger(data.asOf) ||
    data.asOf < 0 ||
    !isOneOf(ROUTINE_CALENDAR_DAY_PARTS, data.part) ||
    !isNumber(data.rank) ||
    !Number.isSafeInteger(data.rank) ||
    !isNumber(data.at) ||
    !Number.isSafeInteger(data.at) ||
    !isString(data.name) ||
    !isString(data.routineId) ||
    !isString(data.id)
  )
    throw new Error("Invalid routine day cursor.");
  return {
    asOf: data.asOf,
    part: data.part,
    rank: data.rank,
    at: data.at,
    name: data.name,
    routineId: data.routineId,
    id: data.id,
  };
}
