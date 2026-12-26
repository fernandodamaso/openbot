import type { ChartRow } from "../src/chart-types";

export const tokensByAgent: readonly ChartRow[] = [
  { agent: "Research agent", tokens: 1_284_000 },
  { agent: "Support triage", tokens: 862_400 },
  { agent: "Release notes", tokens: 431_900 },
  { agent: "Inbox digest", tokens: 297_300 },
  { agent: "Code review", tokens: 188_600 },
];

export const creditBudgets: readonly ChartRow[] = [
  { agent: "Research agent", used: 418, budget: 600 },
  { agent: "Support triage", used: 362, budget: 400 },
  { agent: "Release notes", used: 96, budget: 250 },
  { agent: "Inbox digest", used: 71, budget: 100 },
];

const hourlyFailures = [0, 0, 1, 0, 0, 0, 1, 2, 3, 2, 4, 3, 2, 5, 3, 2, 4, 3, 1, 2, 1, 0, 1, 0];
const hourlySuccesses = [4, 3, 2, 2, 3, 6, 14, 26, 41, 52, 58, 61, 49, 55, 62, 57, 48, 39, 27, 21, 15, 11, 8, 6];

export const runsByHour: readonly ChartRow[] = hourlySuccesses.map((succeeded, hour) => ({
  hour: `${String(hour).padStart(2, "0")}:00`,
  succeeded,
  failed: hourlyFailures[hour] ?? 0,
}));

export const runsByWeekday: readonly ChartRow[] = [
  { day: "Mon", chats: 182, routines: 96, channels: 41 },
  { day: "Tue", chats: 205, routines: 102, channels: 58 },
  { day: "Wed", chats: 231, routines: 99, channels: 63 },
  { day: "Thu", chats: 214, routines: 108, channels: 52 },
  { day: "Fri", chats: 176, routines: 91, channels: 47 },
  { day: "Sat", chats: 64, routines: 38, channels: 12 },
  { day: "Sun", chats: 51, routines: 36, channels: 9 },
];
