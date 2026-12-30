import { zonedCalendarDay, zonedCalendarHour, zonedOffsetMinutes } from "./routine-schedule";

export type CalendarDay = string;

function dayFromUtc(date: Date): CalendarDay {
  return date.toISOString().slice(0, 10);
}

export function calendarDayAt(instantMs: number, timeZone: string): CalendarDay {
  return zonedCalendarDay(instantMs, timeZone);
}

export function calendarDayOf(instant: Date, timeZone: string): CalendarDay {
  return zonedCalendarDay(instant.getTime(), timeZone);
}

export function calendarHourAt(instantMs: number, timeZone: string): number {
  return zonedCalendarHour(instantMs, timeZone);
}

export function calendarHourOf(instant: Date, timeZone: string): number {
  return zonedCalendarHour(instant.getTime(), timeZone);
}

export function calendarDayDate(day: CalendarDay): Date {
  return new Date(`${day}T12:00:00.000Z`);
}

export function addCalendarDays(day: CalendarDay, amount: number): CalendarDay {
  const date = calendarDayDate(day);
  date.setUTCDate(date.getUTCDate() + amount);
  return dayFromUtc(date);
}

export function calendarWeekStart(day: CalendarDay, weekStartsOn: number): CalendarDay {
  const weekday = calendarDayDate(day).getUTCDay();
  return addCalendarDays(day, -((weekday - weekStartsOn + 7) % 7));
}

export function calendarMonthStart(day: CalendarDay): CalendarDay {
  return `${day.slice(0, 8)}01`;
}

export function addCalendarMonths(day: CalendarDay, amount: number): CalendarDay {
  const date = calendarDayDate(calendarMonthStart(day));
  date.setUTCMonth(date.getUTCMonth() + amount);
  return dayFromUtc(date);
}

export function calendarDays(first: CalendarDay, count: number): CalendarDay[] {
  return Array.from({ length: count }, (_, index) => addCalendarDays(first, index));
}

function zoneOffsetMinutes(instant: Date, timeZone: string): number {
  return zonedOffsetMinutes(instant.getTime(), timeZone);
}

export function clockChangeDay(days: readonly CalendarDay[], timeZone: string): CalendarDay | null {
  const offset = (day: CalendarDay) => zoneOffsetMinutes(calendarDayDate(day), timeZone);
  return days.find((day) => offset(addCalendarDays(day, -1)) !== offset(day)) ?? null;
}
