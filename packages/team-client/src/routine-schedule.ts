import {
  isRoutineSchedule,
  ROUTINE_MINIMUM_INTERVAL_MINUTES,
  type RoutineIntervalUnit,
  type RoutineSchedule,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MINIMUM_INTERVAL_MS = ROUTINE_MINIMUM_INTERVAL_MINUTES * MINUTE_MS;
const MAX_SEARCH_DAYS = 366 * 5;
const formatterCache = new Map<string, Intl.DateTimeFormat>();
const OFFSET_SPAN_MS = 7 * DAY_MS;
const OFFSET_SPAN_CACHE_LIMIT = 512;
const TIMEZONE_CACHE_LIMIT = 128;
const CRON_SPEC_CACHE_LIMIT = 512;
const DAY_STRING_CACHE_LIMIT = 4_096;
const offsetSpanCache = new Map<string, Map<number, OffsetSpan>>();
const cronSpecCache = new Map<string, CronSpec>();
const dayStringCache = new Map<number, string>();
const OCCURRENCE_SPACING_CACHE_LIMIT = 512;
const occurrenceSpacingCache = new Map<string, boolean>();
const MINUTE_BUCKET_EPOCH_MS = 100_000_000_000;
const MAX_FAST_EPOCH_MS = 8_640_000_000_000_000 - OFFSET_SPAN_MS;
const FAST_FORWARD_INITIAL_WINDOW_MS = 30 * MINUTE_MS;

type OffsetSpan =
  | { readonly kind: "constant"; readonly offsetMs: number }
  | {
      readonly kind: "transition";
      readonly transitionMs: number;
      readonly beforeOffsetMs: number;
      readonly afterOffsetMs: number;
    }
  | { readonly kind: "fallback" };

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
  monthMask: number;
  dayMask: number;
  weekdayMask: number;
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

function fieldMask(values: readonly number[]): number {
  let mask = 0;
  for (const value of values) mask |= 1 << value;
  return mask;
}

function cronSpec(minute: CronField, hour: CronField, day: CronField, month: CronField, weekday: CronField): CronSpec {
  return {
    minute,
    hour,
    day,
    month,
    weekday,
    monthMask: fieldMask(month.values),
    dayMask: fieldMask(day.values),
    weekdayMask: fieldMask(weekday.values),
  };
}

function cronMatchesDate(spec: CronSpec, month: number, day: number, weekday: number): boolean {
  if ((spec.monthMask & (1 << month)) === 0) return false;
  if (spec.day.wildcard && spec.weekday.wildcard) return true;
  if (spec.day.wildcard) return (spec.weekdayMask & (1 << weekday)) !== 0;
  if (spec.weekday.wildcard) return (spec.dayMask & (1 << day)) !== 0;
  return (spec.dayMask & (1 << day)) !== 0 || (spec.weekdayMask & (1 << weekday)) !== 0;
}

function civilFromDays(days: number): { year: number; month: number; day: number; weekday: number } {
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1_460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  const year = y + (month <= 2 ? 1 : 0);
  const weekday = (((days + 4) % 7) + 7) % 7;
  return { year, month, day, weekday };
}

function partsFromLocalMinuteMs(localMinuteMs: number): CalendarParts {
  const totalMinutes = Math.floor(localMinuteMs / MINUTE_MS);
  const days = Math.floor(totalMinutes / 1_440);
  const minuteOfDay = totalMinutes - days * 1_440;
  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay - hour * 60;
  const { year, month, day, weekday } = civilFromDays(days);
  return { year, month, day, weekday, hour, minute };
}

function dayStringFromDays(days: number): string {
  const cached = dayStringCache.get(days);
  if (cached !== undefined) return cached;
  const { year, month, day } = civilFromDays(days);
  const text = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (dayStringCache.size >= DAY_STRING_CACHE_LIMIT) dayStringCache.clear();
  dayStringCache.set(days, text);
  return text;
}

function exactOffsetMsAt(minuteMs: number, timezone: string): number {
  const local = formattedZonedParts(new Date(minuteMs), timezone);
  return Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - minuteMs;
}

function resolveOffsetSpan(spanIndex: number, timezone: string): OffsetSpan {
  const startMs = spanIndex * OFFSET_SPAN_MS;
  const endMs = startMs + OFFSET_SPAN_MS;
  const startOffset = exactOffsetMsAt(startMs, timezone);
  const endOffset = exactOffsetMsAt(endMs, timezone);
  if (startOffset % MINUTE_MS !== 0 || endOffset % MINUTE_MS !== 0) {
    return { kind: "fallback" };
  }
  if (startOffset === endOffset) {
    return { kind: "constant", offsetMs: startOffset };
  }
  let low = 0;
  let high = OFFSET_SPAN_MS / MINUTE_MS;
  while (low + 1 < high) {
    const mid = (low + high) >> 1;
    const midOffset = exactOffsetMsAt(startMs + mid * MINUTE_MS, timezone);
    if (midOffset === startOffset) low = mid;
    else if (midOffset === endOffset) high = mid;
    else return { kind: "fallback" };
  }
  return {
    kind: "transition",
    transitionMs: startMs + high * MINUTE_MS,
    beforeOffsetMs: startOffset,
    afterOffsetMs: endOffset,
  };
}

function offsetSpanAt(minuteMs: number, timezone: string): OffsetSpan {
  const existing = offsetSpanCache.get(timezone);
  const spanIndex = Math.floor(minuteMs / OFFSET_SPAN_MS);
  const cached = existing?.get(spanIndex);
  if (cached) return cached;
  const span = resolveOffsetSpan(spanIndex, timezone);
  let spans = existing;
  if (!spans) {
    if (offsetSpanCache.size >= TIMEZONE_CACHE_LIMIT) offsetSpanCache.clear();
    spans = new Map();
    offsetSpanCache.set(timezone, spans);
  } else if (spans.size >= OFFSET_SPAN_CACHE_LIMIT) {
    spans.clear();
  }
  spans.set(spanIndex, span);
  return span;
}

function cachedOffsetMsAt(minuteMs: number, timezone: string): number | null {
  if (!Number.isFinite(minuteMs) || minuteMs < MINUTE_BUCKET_EPOCH_MS || minuteMs > MAX_FAST_EPOCH_MS) return null;
  const span = offsetSpanAt(minuteMs, timezone);
  if (span.kind === "constant") return span.offsetMs;
  if (span.kind === "transition") {
    return minuteMs < span.transitionMs ? span.beforeOffsetMs : span.afterOffsetMs;
  }
  return null;
}

function constantOffsetForRange(fromMs: number, toMs: number, timezone: string): number | null {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs < MINUTE_BUCKET_EPOCH_MS || toMs > MAX_FAST_EPOCH_MS)
    return null;
  const firstSpan = Math.floor(fromMs / OFFSET_SPAN_MS);
  const lastSpan = Math.floor(toMs / OFFSET_SPAN_MS);
  let resolved: number | null = null;
  for (let spanIndex = firstSpan; spanIndex <= lastSpan; spanIndex += 1) {
    const span = offsetSpanAt(spanIndex * OFFSET_SPAN_MS, timezone);
    let spanOffset: number;
    if (span.kind === "constant") {
      spanOffset = span.offsetMs;
    } else if (span.kind === "transition") {
      if (toMs < span.transitionMs) spanOffset = span.beforeOffsetMs;
      else if (fromMs >= span.transitionMs) spanOffset = span.afterOffsetMs;
      else return null;
    } else {
      return null;
    }
    if (resolved === null) resolved = spanOffset;
    else if (resolved !== spanOffset) return null;
  }
  return resolved;
}

export function collectRoutineOccurrences(
  schedule: RoutineSchedule,
  timezone: string,
  afterMs: number,
  endMs: number,
  maxRuns: number,
): number[] {
  if (!Number.isFinite(afterMs) || !Number.isFinite(endMs) || maxRuns <= 0 || afterMs >= endMs) return [];
  if (schedule.kind === "once") {
    const due = routineOnceInstant(schedule, timezone).getTime();
    return afterMs < due && due < endMs ? [due] : [];
  }
  if (schedule.kind === "interval") {
    const duration = intervalMilliseconds(schedule.amount, schedule.unit);
    const anchor = Date.parse(schedule.anchorAt);
    if (!Number.isFinite(anchor)) throw new RoutineInputError(sourceText("error.backend.routineAnchorInvalid"));
    const first = afterMs < anchor ? anchor : anchor + (Math.floor((afterMs - anchor) / duration) + 1) * duration;
    if (first >= endMs) return [];
    const count = Math.min(maxRuns, Math.ceil((endMs - first) / duration));
    const results = new Array<number>(count);
    for (let index = 0; index < count; index += 1) results[index] = first + index * duration;
    return results;
  }
  const spec = scheduleCronSpec(schedule);
  const start = zonedPartsAt(afterMs, timezone);
  const startDayIndex = Math.floor(Date.UTC(start.year, start.month - 1, start.day) / DAY_MS);
  const results: number[] = [];
  let dstBuffer: number[] | null = null;
  const flushDstBuffer = (): boolean => {
    if (!dstBuffer) return false;
    dstBuffer.sort((left, right) => left - right);
    for (const instant of dstBuffer) {
      results.push(instant);
      if (results.length >= maxRuns) {
        dstBuffer = null;
        return true;
      }
    }
    dstBuffer = null;
    return false;
  };
  for (let offset = 0; offset <= MAX_SEARCH_DAYS; offset += 1) {
    const dayIndex = startDayIndex + offset;
    const dayStartUtc = dayIndex * DAY_MS;
    if (dayStartUtc - 18 * HOUR_MS >= endMs) break;
    const { year, month, day, weekday } = civilFromDays(dayIndex);
    if (!cronMatchesDate(spec, month, day, weekday)) continue;
    const constantOffset = constantOffsetForRange(dayStartUtc - 18 * HOUR_MS, dayStartUtc + 42 * HOUR_MS, timezone);
    if (constantOffset !== null) {
      if (flushDstBuffer()) return results;
      const dayBase = dayStartUtc - constantOffset;
      if (dayBase >= endMs) break;
      if (dayBase + DAY_MS <= afterMs) continue;
      for (const hour of spec.hour.values) {
        const hourBase = dayBase + hour * HOUR_MS;
        if (hourBase + 59 * MINUTE_MS <= afterMs) continue;
        if (hourBase >= endMs) break;
        for (const minute of spec.minute.values) {
          const instant = hourBase + minute * MINUTE_MS;
          if (instant <= afterMs) continue;
          if (instant >= endMs) return results;
          results.push(instant);
          if (results.length >= maxRuns) return results;
        }
      }
    } else {
      dstBuffer ??= [];
      for (const hour of spec.hour.values) {
        for (const minute of spec.minute.values) {
          for (const candidate of zonedDateTimeCandidates({ year, month, day, weekday, hour, minute }, timezone)) {
            const instant = candidate.getTime();
            if (instant > afterMs && instant < endMs) dstBuffer.push(instant);
          }
        }
      }
    }
  }
  flushDstBuffer();
  return results;
}

function nextCronOccurrence(spec: CronSpec, timezone: string, after: Date): Date {
  const afterMs = after.getTime();
  const start = zonedPartsAt(afterMs, timezone);
  const startDayIndex = Math.floor(Date.UTC(start.year, start.month - 1, start.day) / DAY_MS);
  const nonAmbiguous = constantOffsetForRange(afterMs - DAY_MS, afterMs + DAY_MS, timezone) !== null;
  const lowerBound =
    nonAmbiguous || zonedDateTimeCandidates(start, timezone).length <= 1 ? start.hour * 60 + start.minute : 0;
  for (let offset = 0; offset <= MAX_SEARCH_DAYS; offset += 1) {
    const dayIndex = startDayIndex + offset;
    const { year, month, day, weekday } = civilFromDays(dayIndex);
    if (!cronMatchesDate(spec, month, day, weekday)) continue;
    const dayStartUtc = dayIndex * DAY_MS;
    const constantOffset = constantOffsetForRange(dayStartUtc - 18 * HOUR_MS, dayStartUtc + 42 * HOUR_MS, timezone);
    const first =
      constantOffset !== null
        ? occurrenceOnConstantDay(spec, dayStartUtc - constantOffset, offset ? 0 : lowerBound, afterMs)
        : occurrenceOnDay(spec, timezone, { year, month, day, weekday }, offset ? 0 : lowerBound, afterMs);
    if (first) return first;
  }
  throw new RoutineInputError(sourceText("error.backend.routineNoOccurrence"));
}

function occurrenceOnConstantDay(
  spec: CronSpec,
  dayBaseMs: number,
  startMinute: number,
  afterMs: number,
): Date | undefined {
  for (const hour of spec.hour.values) {
    if (hour * 60 + 59 < startMinute) continue;
    const hourBase = dayBaseMs + hour * HOUR_MS;
    if (hourBase + 59 * MINUTE_MS <= afterMs) continue;
    for (const minute of spec.minute.values) {
      if (hour * 60 + minute < startMinute) continue;
      const instant = hourBase + minute * MINUTE_MS;
      if (instant > afterMs) return new Date(instant);
    }
  }
  return undefined;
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
  if (Number.isFinite(instant) && instant >= MINUTE_BUCKET_EPOCH_MS) {
    const minuteMs = Math.floor(instant / MINUTE_MS) * MINUTE_MS;
    const offsetMs = cachedOffsetMsAt(minuteMs, timezone);
    if (offsetMs !== null) return offsetMs + (minuteMs - instant);
  }
  const local = zonedPartsAt(instant, timezone);
  return Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - instant;
}

function zonedDateTimeCandidates(parts: CalendarParts, timezone: string): Date[] {
  const approximate = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  const constantOffset = constantOffsetForRange(approximate - 18 * HOUR_MS, approximate + 18 * HOUR_MS, timezone);
  if (constantOffset !== null) return [new Date(approximate - constantOffset)];
  const offset0 = utcOffsetAt(approximate - 18 * HOUR_MS, timezone);
  const offset1 = utcOffsetAt(approximate, timezone);
  const offset2 = utcOffsetAt(approximate + 18 * HOUR_MS, timezone);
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

export function zonedCalendarDay(instant: number, timezone: string): string {
  if (!Number.isFinite(instant) || instant < MINUTE_BUCKET_EPOCH_MS) {
    const clock = formattedZonedParts(new Date(instant), timezone);
    return new Date(Date.UTC(clock.year, clock.month - 1, clock.day)).toISOString().slice(0, 10);
  }
  const minuteMs = Math.floor(instant / MINUTE_MS) * MINUTE_MS;
  const offsetMs = cachedOffsetMsAt(minuteMs, timezone);
  if (offsetMs === null) {
    const clock = formattedZonedParts(new Date(minuteMs), timezone);
    return new Date(Date.UTC(clock.year, clock.month - 1, clock.day)).toISOString().slice(0, 10);
  }
  return dayStringFromDays(Math.floor((minuteMs + offsetMs) / DAY_MS));
}

export function zonedCalendarHour(instant: number, timezone: string): number {
  if (!Number.isFinite(instant) || instant < MINUTE_BUCKET_EPOCH_MS) {
    return formattedZonedParts(new Date(instant), timezone).hour;
  }
  const minuteMs = Math.floor(instant / MINUTE_MS) * MINUTE_MS;
  const offsetMs = cachedOffsetMsAt(minuteMs, timezone);
  if (offsetMs === null) return formattedZonedParts(new Date(minuteMs), timezone).hour;
  const totalMinutes = Math.floor((minuteMs + offsetMs) / MINUTE_MS);
  const minuteOfDay = ((totalMinutes % 1_440) + 1_440) % 1_440;
  return Math.floor(minuteOfDay / 60);
}

export function zonedOffsetMinutes(instant: number, timezone: string): number {
  const minuteMs = Math.floor(instant / MINUTE_MS) * MINUTE_MS;
  const offsetMs = cachedOffsetMsAt(minuteMs, timezone);
  if (offsetMs !== null) return Math.round((offsetMs + minuteMs - instant) / MINUTE_MS);
  const clock = formattedZonedParts(new Date(instant), timezone);
  const asUtc = Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute);
  return Math.round((asUtc - instant) / MINUTE_MS);
}

function zonedPartsAt(instant: number, timezone: string): Readonly<CalendarParts> {
  if (!Number.isFinite(instant) || instant < MINUTE_BUCKET_EPOCH_MS) {
    return formattedZonedParts(new Date(instant), timezone);
  }
  const minuteMs = Math.floor(instant / MINUTE_MS) * MINUTE_MS;
  const offsetMs = cachedOffsetMsAt(minuteMs, timezone);
  if (offsetMs === null) return formattedZonedParts(new Date(minuteMs), timezone);
  return partsFromLocalMinuteMs(minuteMs + offsetMs);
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
  const trimmed = expression.trim();
  const cached = cronSpecCache.get(trimmed);
  if (cached) return cached;
  const values = trimmed.split(/\s+/);
  if (!hasFiveFields(values)) throw new RoutineInputError(sourceText("error.backend.routineCronFields"));
  const spec = cronSpec(
    parseCronField(values[0], 0, 59, "minute"),
    parseCronField(values[1], 0, 23, "hour"),
    parseCronField(values[2], 1, 31, "day"),
    parseCronField(values[3], 1, 12, "month"),
    parseCronField(values[4], 0, 6, "weekday", true),
  );
  if (cronSpecCache.size >= CRON_SPEC_CACHE_LIMIT) cronSpecCache.clear();
  cronSpecCache.set(trimmed, spec);
  return spec;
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
