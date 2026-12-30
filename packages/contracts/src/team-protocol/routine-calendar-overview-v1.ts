import {
  isRoutineCalendar,
  isRoutineCalendarOwner,
  type RoutineCalendarOwner,
  type RoutineCalendarRoutine,
  type RoutineCalendarRun,
} from "../ipc-routines";
import { isBoolean, isDynamicRecord, isNumber, isString } from "../runtime-values";
import {
  type AdminDecoder,
  boolean,
  count,
  fields,
  identifier,
  list,
  nullable,
  oneOf,
  string,
  variant,
} from "./admin-wire";
import { calendarOwner, calendarRoutine, calendarRun } from "./routine-calendar-v1";

export const ROUTINE_CALENDAR_OUTCOMES = ["active", "completed", "failed", "paused"] as const;
export type RoutineCalendarOutcome = (typeof ROUTINE_CALENDAR_OUTCOMES)[number];

export const ROUTINE_CALENDAR_DAY_PARTS = ["failed", "planned", "completed", "frequent"] as const;
export type RoutineCalendarDayPart = (typeof ROUTINE_CALENDAR_DAY_PARTS)[number];

export const ROUTINE_CALENDAR_OVERVIEW_LIMITS = {
  monthDays: 44,
  dayOwners: 3,
  dayPage: 80,
  firstFailed: 5,
  firstPlanned: 20,
  firstCompleted: 5,
  firstFrequent: 5,
  filterAgents: 2_000,
  agents: 20_000,
  cursor: 2_048,
} as const;

export interface RoutineCalendarFilter {
  agentIds?: string[];
  statuses?: RoutineCalendarOutcome[];
  frequent?: boolean;
}

export interface RoutineCalendarMonthDay {
  day: string;
  count: number;
  failed: number;
  usual: boolean;
  owners: RoutineCalendarOwner[];
}

export interface RoutineCalendarMonth {
  days: RoutineCalendarMonthDay[];
  total: number;
  asOf: number;
}

export interface FrequentRoutine {
  routineId: string;
  count: number;
  failed: number;
  remaining: number;
}

export interface RoutineCalendarDay {
  routines: RoutineCalendarRoutine[];
  runs: RoutineCalendarRun[];
  frequent: FrequentRoutine[];
  count: number;
  parts: Record<RoutineCalendarDayPart, number>;
  next: string | null;
  asOf: number;
}

export interface RoutineCalendarAgentCount {
  agentId: string;
  count: number;
}

export type RoutineCalendarOverviewKind = "month" | "day" | "agents";

export interface RoutineCalendarOverviewRequest extends RoutineCalendarFilter {
  kind: RoutineCalendarOverviewKind;
  from: string;
  to: string;
  part?: RoutineCalendarDayPart;
  cursor?: string;
}

export type RoutineCalendarOverview =
  | ({ kind: "month" } & RoutineCalendarMonth)
  | ({ kind: "day" } & RoutineCalendarDay)
  | { kind: "agents"; agents: RoutineCalendarAgentCount[] };

export const calendarOverviewRequest = fields(
  { kind: oneOf("month", "day", "agents"), from: string(40), to: string(40) },
  {
    agentIds: list(identifier, ROUTINE_CALENDAR_OVERVIEW_LIMITS.filterAgents),
    statuses: list(oneOf(...ROUTINE_CALENDAR_OUTCOMES), ROUTINE_CALENDAR_OUTCOMES.length),
    frequent: boolean,
    part: oneOf(...ROUTINE_CALENDAR_DAY_PARTS),
    cursor: string(ROUTINE_CALENDAR_OVERVIEW_LIMITS.cursor),
  },
);

const day: AdminDecoder = (value) => {
  if (!isCalendarDay(value)) throw new Error("Invalid calendar day.");
  return value;
};

export const calendarOverviewResponse = variant({
  month: fields({
    kind: oneOf("month"),
    days: list(
      fields({
        day,
        count,
        failed: count,
        usual: boolean,
        owners: list(calendarOwner, ROUTINE_CALENDAR_OVERVIEW_LIMITS.dayOwners),
      }),
      ROUTINE_CALENDAR_OVERVIEW_LIMITS.monthDays + 1,
    ),
    total: count,
    asOf: count,
  }),
  day: fields({
    kind: oneOf("day"),
    routines: list(calendarRoutine, ROUTINE_CALENDAR_OVERVIEW_LIMITS.dayPage),
    runs: list(calendarRun, ROUTINE_CALENDAR_OVERVIEW_LIMITS.dayPage),
    frequent: list(
      fields({ routineId: identifier, count, failed: count, remaining: count }),
      ROUTINE_CALENDAR_OVERVIEW_LIMITS.dayPage,
    ),
    count,
    parts: fields({ failed: count, planned: count, completed: count, frequent: count }),
    next: nullable(string(ROUTINE_CALENDAR_OVERVIEW_LIMITS.cursor)),
    asOf: count,
  }),
  agents: fields({
    kind: oneOf("agents"),
    agents: list(fields({ agentId: identifier, count }), ROUTINE_CALENDAR_OVERVIEW_LIMITS.agents),
  }),
});

function isCalendarDay(value: unknown): value is string {
  return isString(value) && /^\d{4}-\d{2}-\d{2}$/u.test(value);
}

function isCount(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}

function isMonthDay(value: unknown): value is RoutineCalendarMonthDay {
  return (
    isDynamicRecord(value) &&
    isCalendarDay(value.day) &&
    isCount(value.count) &&
    isCount(value.failed) &&
    isBoolean(value.usual) &&
    Array.isArray(value.owners) &&
    value.owners.length <= ROUTINE_CALENDAR_OVERVIEW_LIMITS.dayOwners &&
    value.owners.every(isRoutineCalendarOwner)
  );
}

function isMonth(value: unknown): value is RoutineCalendarMonth {
  return (
    isDynamicRecord(value) &&
    isCount(value.total) &&
    isCount(value.asOf) &&
    Array.isArray(value.days) &&
    value.days.length <= ROUTINE_CALENDAR_OVERVIEW_LIMITS.monthDays + 1 &&
    value.days.every(isMonthDay)
  );
}

function isFrequentRoutine(value: unknown): value is FrequentRoutine {
  return (
    isDynamicRecord(value) &&
    isString(value.routineId) &&
    isCount(value.count) &&
    isCount(value.failed) &&
    isCount(value.remaining)
  );
}

function isParts(value: unknown): value is RoutineCalendarDay["parts"] {
  return isDynamicRecord(value) && ROUTINE_CALENDAR_DAY_PARTS.every((part) => isCount(value[part]));
}

function isDay(value: unknown): value is RoutineCalendarDay {
  return (
    isDynamicRecord(value) &&
    isCount(value.count) &&
    isCount(value.asOf) &&
    (value.next === null ||
      (isString(value.next) &&
        value.next.length > 0 &&
        value.next.length <= ROUTINE_CALENDAR_OVERVIEW_LIMITS.cursor)) &&
    isParts(value.parts) &&
    Array.isArray(value.frequent) &&
    value.frequent.every(isFrequentRoutine) &&
    isRoutineCalendar(value) &&
    value.runs.length + value.frequent.length <= ROUTINE_CALENDAR_OVERVIEW_LIMITS.dayPage
  );
}

function isAgentCount(value: unknown): value is RoutineCalendarAgentCount {
  return isDynamicRecord(value) && isString(value.agentId) && isCount(value.count);
}

export function isRoutineCalendarOverview(value: unknown): value is RoutineCalendarOverview {
  if (!isDynamicRecord(value)) return false;
  if (value.kind === "month") return isMonth(value);
  if (value.kind === "day") return isDay(value);
  return value.kind === "agents" && Array.isArray(value.agents) && value.agents.every(isAgentCount);
}
