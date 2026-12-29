import {
  isRoutineSchedule,
  ROUTINE_MINIMUM_INTERVAL_MINUTES,
  type RoutineIntervalUnit,
  type RoutineSchedule,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";

const MINIMUM_INTERVAL_MS = ROUTINE_MINIMUM_INTERVAL_MINUTES * 60_000;
const MAX_SEARCH_DAYS = 366 * 5;
const formatterCache = new Map<string, Intl.DateTimeFormat>();
const ZONED_PARTS_LIMIT = 20_000;
const zonedPartsCache = new Map<string, Map<number, Readonly<CalendarParts>>>();
const OCCURRENCE_SPACING_CACHE_LIMIT = 512;
const occurrenceSpacingCache = new Map<string, boolean>();
const MINUTE_BUCKET_EPOCH_MS = 100_000_000_000;
const FAST_FORWARD_INITIAL_WINDOW_MS = 30 * 60_000;

interface CalendarParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
}

interface CronField {
  values: number[];
  wildcard: boolean;
}

interface CronSpec {
  minute: CronField;
  hour: CronField;
  day: CronField;
  month: CronField;
  weekday: CronField;
}

export class RoutineInputError extends Error {}

export function validateStoredRoutineSchedule(schedule: RoutineSchedule, timezone: string): void {
  if (!isRoutineSchedule(schedule)) throw new RoutineInputError(sourceText("error.backend.routineScheduleInvalid"));
  validateTimezone(timezone);
  if (schedule.kind === "interval") {
    if (intervalMilliseconds(schedule.amount, schedule.unit) < MINIMUM_INTERVAL_MS) {
      throw new RoutineInputError(
        sourceText("error.backend.routineIntervalTooShort", { minutes: ROUTINE_MINIMUM_INTERVAL_MINUTES }),
      );
    }
    return;
  }
  if (schedule.kind === "advanced" && schedule.time.kind === "every") {
    if (intervalMilliseconds(schedule.time.amount, schedule.time.unit) < MINIMUM_INTERVAL_MS) {
      throw new RoutineInputError(
        sourceText("error.backend.routineIntervalTooShortFixed", { minutes: ROUTINE_MINIMUM_INTERVAL_MINUTES }),
      );
    }
  }
  if (schedule.kind === "custom") {
    checkOccurrenceSpacing(parseCron(schedule.expression), timezone, "error.backend.routineCronTooOften");
  }
}

function cronSpacingKey(spec: CronSpec, timezone: string): string {
  const day = spec.day.wildcard ? "*" : spec.day.values.join(",");
  const weekday = spec.weekday.wildcard ? "*" : spec.weekday.values.join(",");
  return `${spec.minute.values.join(",")}|${spec.hour.values.join(",")}|${day}|${spec.month.values.join(",")}|${weekday}\0${timezone}`;
}

function checkOccurrenceSpacing(
  spec: CronSpec,
  timezone: string,
  reason: "error.backend.routineCronTooOften" | "error.backend.routineIntervalTooShortFixed",
) {
  const key = cronSpacingKey(spec, timezone);
  const cached = occurrenceSpacingCache.get(key);
  if (cached === true) return;
  if (cached === false) {
    throw new RoutineInputError(sourceText(reason, { minutes: ROUTINE_MINIMUM_INTERVAL_MINUTES }));
  }
  let valid = true;
  let occurrence = nextCronOccurrence(spec, timezone, new Date("2026-01-01T00:00:00.000Z"));
  for (let remaining = 200; remaining > 0; remaining--) {
    const earliest = occurrence.getTime() + MINIMUM_INTERVAL_MS;
    occurrence = nextCronOccurrence(spec, timezone, occurrence);
    if (occurrence.getTime() < earliest) {
      valid = false;
      break;
    }
  }
  if (occurrenceSpacingCache.size >= OCCURRENCE_SPACING_CACHE_LIMIT) occurrenceSpacingCache.clear();
  occurrenceSpacingCache.set(key, valid);
  if (!valid) {
    throw new RoutineInputError(sourceText(reason, { minutes: ROUTINE_MINIMUM_INTERVAL_MINUTES }));
  }
}

export function validateRoutineSchedule(schedule: RoutineSchedule, timezone: string): void {
  validateStoredRoutineSchedule(schedule, timezone);
  switch (schedule.kind) {
    case "custom":
      validateCronSaveSyntax(schedule.expression);
      break;
    case "advanced":
      if (schedule.time.kind === "every") {
        checkOccurrenceSpacing(scheduleCronSpec(schedule), timezone, "error.backend.routineIntervalTooShortFixed");
      }
      break;
  }
}

export function nextRoutineOccurrence(schedule: RoutineSchedule, timezone: string, after: Date): Date {
  validateStoredRoutineSchedule(schedule, timezone);
  return nextValidRoutineOccurrence(schedule, timezone, after);
}

export function nextValidRoutineOccurrence(schedule: RoutineSchedule, timezone: string, after: Date): Date {
  if (schedule.kind === "once") {
    const due = routineOnceInstant(schedule, timezone);
    if (after.getTime() < due.getTime()) return due;
    throw new RoutineInputError(sourceText("error.backend.routineOncePassed"));
  }
  if (schedule.kind === "interval") {
    const duration = intervalMilliseconds(schedule.amount, schedule.unit);
    const anchor = Date.parse(schedule.anchorAt);
    if (!Number.isFinite(anchor)) throw new RoutineInputError(sourceText("error.backend.routineAnchorInvalid"));
    if (after.getTime() < anchor) return new Date(anchor);
    const elapsed = after.getTime() - anchor;
    return new Date(anchor + (Math.floor(elapsed / duration) + 1) * duration);
  }
  return nextCronOccurrence(scheduleCronSpec(schedule), timezone, after);
}

export function routineOnceInstant(schedule: Extract<RoutineSchedule, { kind: "once" }>, timezone: string): Date {
  const [year = Number.NaN, month = Number.NaN, day = Number.NaN] = schedule.date.split("-").map(Number);
  const [hour, minute] = parseTime(schedule.time);
  const start = Date.UTC(year, month - 1, day, hour, minute);
  for (let step = 0; step <= MAX_GAP_MINUTES; step += 1) {
    const local = new Date(start + step * 60_000);
    const [candidate] = zonedDateTimeCandidates(
      {
        year: local.getUTCFullYear(),
        month: local.getUTCMonth() + 1,
        day: local.getUTCDate(),
        weekday: local.getUTCDay(),
        hour: local.getUTCHours(),
        minute: local.getUTCMinutes(),
      },
      timezone,
    );
    if (candidate) return candidate;
  }
  throw new RoutineInputError(sourceText("error.backend.routineNoOccurrence"));
}

export function routineOnceCompleted(routine: {
  active: boolean;
  timezone: string;
  schedule: RoutineSchedule;
  updatedAt: string;
}): boolean {
  if (routine.active || routine.schedule.kind !== "once") return false;
  return Date.parse(routine.updatedAt) >= routineOnceInstant(routine.schedule, routine.timezone).getTime();
}

const MAX_GAP_MINUTES = 3 * 60;

export function normalizeRoutineSchedule(schedule: RoutineSchedule, now = new Date()): RoutineSchedule {
  if (schedule.kind !== "interval") return structuredClone(schedule);
  const anchor = Number.isNaN(Date.parse(schedule.anchorAt)) ? now.toISOString() : schedule.anchorAt;
  return { ...schedule, anchorAt: anchor };
}

function scheduleCronSpec(schedule: Exclude<RoutineSchedule, { kind: "interval" | "once" }>): CronSpec {
  switch (schedule.kind) {
    case "hourly":
      return cronSpec(
        field([schedule.minute]),
        wildcardField(0, 23),
        wildcardField(1, 31),
        wildcardField(1, 12),
        wildcardField(0, 6),
      );
    case "daily": {
      const [hour, minute] = parseTime(schedule.time);
      return cronSpec(field([minute]), field([hour]), wildcardField(1, 31), wildcardField(1, 12), wildcardField(0, 6));
    }
    case "weekdays": {
      const [hour, minute] = parseTime(schedule.time);
      return cronSpec(
        field([minute]),
        field([hour]),
        wildcardField(1, 31),
        wildcardField(1, 12),
        field([1, 2, 3, 4, 5]),
      );
    }
    case "weekly": {
      const [hour, minute] = parseTime(schedule.time);
      return cronSpec(
        field([minute]),
        field([hour]),
        wildcardField(1, 31),
        wildcardField(1, 12),
        field([schedule.weekday]),
      );
    }
    case "monthly": {
      const [hour, minute] = parseTime(schedule.time);
      return cronSpec(field([minute]), field([hour]), field([schedule.day]), wildcardField(1, 12), wildcardField(0, 6));
    }
    case "advanced": {
      const day = schedule.days.kind === "days-of-month" ? field(schedule.days.days) : wildcardField(1, 31);
      const weekday = schedule.days.kind === "days-of-week" ? field(schedule.days.days) : wildcardField(0, 6);
      if (schedule.time.kind === "every") {
        const minutes = schedule.time.unit === "minutes" ? steppedValues(0, 59, schedule.time.amount) : [0];
        const hours =
          schedule.time.unit === "hours" ? steppedValues(0, 23, schedule.time.amount) : steppedValues(0, 23, 1);
        return cronSpec(field(minutes), field(hours), day, field(schedule.months), weekday);
      }
      const [hour, minute] = parseTime(schedule.time.time);
      return cronSpec(field([minute]), field([hour]), day, field(schedule.months), weekday);
    }
    case "custom":
      return parseCron(schedule.expression);
  }
}

function cronSpec(minute: CronField, hour: CronField, day: CronField, month: CronField, weekday: CronField): CronSpec {
  return { minute, hour, day, month, weekday };
}

function nextCronOccurrence(spec: CronSpec, timezone: string, after: Date): Date {
  const start = zonedParts(after, timezone);
  const calendar = new Date(Date.UTC(start.year, start.month - 1, start.day));
  const lowerBound = zonedDateTimeCandidates(start, timezone).length > 1 ? 0 : start.hour * 60 + start.minute;
  for (let offset = 0; offset <= MAX_SEARCH_DAYS; offset += 1) {
    const current = new Date(calendar.getTime() + offset * 86_400_000);
    const year = current.getUTCFullYear();
    const month = current.getUTCMonth() + 1;
    const day = current.getUTCDate();
    const weekday = current.getUTCDay();
    if (!spec.month.values.includes(month)) continue;
    const dayMatches = spec.day.values.includes(day);
    const weekdayMatches = spec.weekday.values.includes(weekday);
    const calendarMatches =
      spec.day.wildcard && spec.weekday.wildcard
        ? true
        : spec.day.wildcard
          ? weekdayMatches
          : spec.weekday.wildcard
            ? dayMatches
            : dayMatches || weekdayMatches;
    if (!calendarMatches) continue;

    const first = occurrenceOnDay(
      spec,
      timezone,
      { year, month, day, weekday },
      offset ? 0 : lowerBound,
      after.getTime(),
    );
    if (first) return first;
  }
  throw new RoutineInputError(sourceText("error.backend.routineNoOccurrence"));
}

function occurrenceOnDay(
  spec: CronSpec,
  timezone: string,
  date: Omit<CalendarParts, "hour" | "minute">,
  startMinute: number,
  after: number,
): Date | undefined {
  let secondPass = Number.POSITIVE_INFINITY;
  for (const hour of spec.hour.values) {
    if (hour * 60 + 59 < startMinute) continue;
    for (const minute of spec.minute.values) {
      if (hour * 60 + minute < startMinute) continue;
      const [first, ...repeated] = zonedDateTimeCandidates({ ...date, hour, minute }, timezone);
      if (first && first.getTime() > after) return new Date(Math.min(first.getTime(), secondPass));
      for (const instant of repeated) {
        const time = instant.getTime();
        if (time > after) secondPass = Math.min(secondPass, time);
      }
    }
  }
  return Number.isFinite(secondPass) ? new Date(secondPass) : undefined;
}

function utcOffsetAt(instant: number, timezone: string): number {
  const local = zonedPartsAt(instant, timezone);
  return Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - instant;
}

function zonedDateTimeCandidates(parts: CalendarParts, timezone: string): Date[] {
  const approximate = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  const offset0 = utcOffsetAt(approximate - 18 * 3_600_000, timezone);
  const offset1 = utcOffsetAt(approximate, timezone);
  const offset2 = utcOffsetAt(approximate + 18 * 3_600_000, timezone);
  const result: Date[] = [];
  const tryOffset = (offset: number) => {
    const candidateInstant = approximate - offset;
    const value = zonedPartsAt(candidateInstant, timezone);
    if (
      value.year === parts.year &&
      value.month === parts.month &&
      value.day === parts.day &&
      value.hour === parts.hour &&
      value.minute === parts.minute
    ) {
      result.push(new Date(candidateInstant));
    }
  };
  tryOffset(offset0);
  if (offset1 !== offset0) tryOffset(offset1);
  if (offset2 !== offset0 && offset2 !== offset1) tryOffset(offset2);
  return result.length > 1 ? result.sort((left, right) => left.getTime() - right.getTime()) : result;
}

function zonedParts(date: Date, timezone: string): Readonly<CalendarParts> {
  return zonedPartsAt(date.getTime(), timezone);
}

function zonedPartsAt(instant: number, timezone: string): Readonly<CalendarParts> {
  if (!Number.isFinite(instant) || instant < MINUTE_BUCKET_EPOCH_MS) {
    return formattedZonedParts(new Date(instant), timezone);
  }
  const bucket = Math.floor(instant / 60_000);
  let known = zonedPartsCache.get(timezone);
  const cached = known?.get(bucket);
  if (cached) return cached;
  const parts = formattedZonedParts(new Date(bucket * 60_000), timezone);
  if (!known || known.size >= ZONED_PARTS_LIMIT) {
    known = new Map();
    zonedPartsCache.set(timezone, known);
  }
  known.set(bucket, parts);
  return parts;
}

export function formattedZonedParts(date: Date, timezone: string): CalendarParts {
  let formatter = formatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set(timezone, formatter);
  }
  let year = Number.NaN;
  let month = Number.NaN;
  let day = Number.NaN;
  let weekday = 0;
  let hour = Number.NaN;
  let minute = Number.NaN;
  for (const part of formatter.formatToParts(date)) {
    switch (part.type) {
      case "year":
        year = Number(part.value);
        break;
      case "month":
        month = Number(part.value);
        break;
      case "day":
        day = Number(part.value);
        break;
      case "weekday":
        weekday = WEEKDAY_INDEX[part.value] ?? 0;
        break;
      case "hour":
        hour = Number(part.value);
        break;
      case "minute":
        minute = Number(part.value);
        break;
    }
  }
  return { year, month, day, weekday, hour, minute };
}

const DAY_MS = 86_400_000;
const DAYS_OF_A_YEAR = Array.from({ length: 366 }, (_, day) => day);
const sameClockCache = new Map<string, boolean>();

export function sameZoneClock(left: string, right: string): boolean {
  if (left === right) return true;
  const pair = `${left} ${right}`;
  const known = sameClockCache.get(pair);
  if (known !== undefined) return known;
  const same = sameClockForAYear(left, right);
  sameClockCache.set(pair, same);
  return same;
}

function sameClockForAYear(left: string, right: string): boolean {
  try {
    const now = Date.now();
    const leftClock = zoneClock(left);
    const rightClock = zoneClock(right);
    return DAYS_OF_A_YEAR.every((day) => {
      const instant = now + day * DAY_MS;
      return leftClock.format(instant) === rightClock.format(instant);
    });
  } catch {
    return false;
  }
}

function zoneClock(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", { timeZone, day: "numeric", hour: "numeric", minute: "numeric" });
}

const validTimezones = new Set<string>();

function validateTimezone(timezone: string): void {
  if (validTimezones.has(timezone)) return;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
    if (validTimezones.size >= 512) validTimezones.clear();
    validTimezones.add(timezone);
  } catch {
    throw new RoutineInputError(sourceText("error.backend.routineTimezoneInvalid"));
  }
}

function parseCron(expression: string): CronSpec {
  const values = expression.trim().split(/\s+/);
  if (!hasFiveFields(values)) throw new RoutineInputError(sourceText("error.backend.routineCronFields"));
  return cronSpec(
    parseCronField(values[0], 0, 59, "minute"),
    parseCronField(values[1], 0, 23, "hour"),
    parseCronField(values[2], 1, 31, "day"),
    parseCronField(values[3], 1, 12, "month"),
    parseCronField(values[4], 0, 6, "weekday", true),
  );
}

const CRON_COLUMNS = ["minute", "hour", "day", "month", "weekday"];
const CRON_SEGMENT = /^(?:\*|[0-9]+(?:-[0-9]+)?)(?:\/[0-9]+)?$/u;

function validateCronSaveSyntax(expression: string): void {
  const columns = expression.trim().split(/\s+/u);
  if (!hasFiveFields(columns)) throw new RoutineInputError(sourceText("error.backend.routineCronFields"));
  for (const [index, field] of CRON_COLUMNS.entries()) {
    if (columns[index]?.split(",").every((part) => CRON_SEGMENT.test(part))) continue;
    throw new RoutineInputError(sourceText("error.backend.routineCronValueInvalid", { field }));
  }
}

function hasFiveFields(values: string[]): values is [string, string, string, string, string] {
  return values.length === 5;
}

function parseCronField(
  source: string,
  minimum: number,
  maximum: number,
  label: string,
  sundayAlias = false,
): CronField {
  const wildcard = source === "*";
  const result = new Set<number>();
  for (const segment of source.split(",")) {
    const [rangeSource, stepSource] = segment.split("/");
    if (rangeSource === undefined)
      throw new RoutineInputError(sourceText("error.backend.routineCronValueInvalid", { field: label }));
    const step = stepSource === undefined ? 1 : Number(stepSource);
    if (!Number.isInteger(step) || step < 1)
      throw new RoutineInputError(sourceText("error.backend.routineCronValueInvalid", { field: label }));
    let start: number;
    let end: number;
    if (rangeSource === "*") {
      start = minimum;
      end = maximum;
    } else if (rangeSource.includes("-")) {
      const [rangeStart, rangeEnd, ...extra] = rangeSource.split("-").map(Number);
      if (rangeStart === undefined || rangeEnd === undefined || extra.length > 0)
        throw new RoutineInputError(sourceText("error.backend.routineCronValueInvalid", { field: label }));
      start = rangeStart;
      end = rangeEnd;
    } else {
      start = Number(rangeSource);
      end = start;
    }
    const allowedMaximum = sundayAlias ? 7 : maximum;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < minimum || end > allowedMaximum || end < start) {
      throw new RoutineInputError(sourceText("error.backend.routineCronValueInvalid", { field: label }));
    }
    for (let value = start; value <= end; value += step) result.add(sundayAlias && value === 7 ? 0 : value);
  }
  if (result.size === 0)
    throw new RoutineInputError(sourceText("error.backend.routineCronFieldEmpty", { field: label }));
  return { values: [...result].sort((left, right) => left - right), wildcard };
}

function parseTime(value: string): [number, number] {
  const [hour = Number.NaN, minute = Number.NaN] = value.split(":").map(Number);
  return [hour, minute];
}

function field(values: number[]): CronField {
  return { values: [...new Set(values)].sort((left, right) => left - right), wildcard: false };
}

function wildcardField(minimum: number, maximum: number): CronField {
  return { values: steppedValues(minimum, maximum, 1), wildcard: true };
}

function steppedValues(minimum: number, maximum: number, step: number): number[] {
  const result: number[] = [];
  for (let value = minimum; value <= maximum; value += step) result.push(value);
  return result;
}

export function intervalMilliseconds(amount: number, unit: RoutineIntervalUnit): number {
  const unitMs = unit === "minutes" ? 60_000 : unit === "hours" ? 3_600_000 : 86_400_000;
  return amount * unitMs;
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function collapseMissedOccurrences(
  schedule: RoutineSchedule,
  timezone: string,
  from: Date,
  now: Date,
): { scheduledFor: Date; nextRunAt: Date } {
  validateStoredRoutineSchedule(schedule, timezone);
  const nowTime = now.getTime();
  if (schedule.kind === "once") {
    let scheduledFor = from;
    let nextRunAt = nextValidRoutineOccurrence(schedule, timezone, scheduledFor);
    while (nextRunAt.getTime() <= nowTime) {
      scheduledFor = nextRunAt;
      nextRunAt = nextValidRoutineOccurrence(schedule, timezone, scheduledFor);
    }
    return { scheduledFor, nextRunAt };
  }
  if (schedule.kind === "interval") {
    const first = nextValidRoutineOccurrence(schedule, timezone, from);
    if (first.getTime() > nowTime) return { scheduledFor: from, nextRunAt: first };
    const duration = intervalMilliseconds(schedule.amount, schedule.unit);
    const steps = Math.floor((nowTime - first.getTime()) / duration);
    const scheduledTime = first.getTime() + steps * duration;
    return { scheduledFor: new Date(scheduledTime), nextRunAt: new Date(scheduledTime + duration) };
  }
  const spec = scheduleCronSpec(schedule);
  let scheduledFor = from;
  let nextRunAt = nextCronOccurrence(spec, timezone, scheduledFor);
  if (nextRunAt.getTime() > nowTime) return { scheduledFor, nextRunAt };
  if (nowTime - nextRunAt.getTime() > FAST_FORWARD_INITIAL_WINDOW_MS) {
    let windowMs = FAST_FORWARD_INITIAL_WINDOW_MS;
    while (nowTime - windowMs > nextRunAt.getTime()) {
      const candidate = nextCronOccurrence(spec, timezone, new Date(nowTime - windowMs));
      if (candidate.getTime() <= nowTime) {
        scheduledFor = candidate;
        nextRunAt = nextCronOccurrence(spec, timezone, scheduledFor);
        break;
      }
      windowMs *= 2;
    }
  }
  while (nextRunAt.getTime() <= nowTime) {
    scheduledFor = nextRunAt;
    nextRunAt = nextCronOccurrence(spec, timezone, scheduledFor);
  }
  return { scheduledFor, nextRunAt };
}
