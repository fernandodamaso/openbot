import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { AGENT_WELCOME_ITEM_TYPE, type RoutineSchedule } from "@openbot/contracts/ipc";
import { nextRoutineOccurrence } from "@openbot/team-client/routine-schedule";
import type { AgentMessage } from "@openbot/ui/data";

export type FirstMorningGroup = "treatment" | "control";

const FIRST_MORNING_TEST: "test" | "everyone" | "off" = "test";
const ASSIGNMENT_SALT = "first-morning-1";

export const FIRST_MORNING_DAYS = 5;
export const FIRST_MORNING_WEEKS = 4;

const MORNING_HOUR = 9;
const NIGHT_ENDS_HOUR = 5;
const MIN_TASK_WORDS = 3;
const MAX_TASK_LENGTH = INPUT_LIMITS.routineInstruction - 2_000;
const MAX_QUESTION_LENGTH = 400;
const MAX_SHOWN_RUNS = 200;

export function firstMorningGroup(accountId: string): FirstMorningGroup | undefined {
  switch (FIRST_MORNING_TEST) {
    case "test":
      return assignedGroup(accountId);
    case "everyone":
      return "treatment";
    default:
      return undefined;
  }
}

function assignedGroup(accountId: string): FirstMorningGroup {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(`${ASSIGNMENT_SALT}:${accountId}`))
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return ((hash >>> 16) & 1) === 1 ? "treatment" : "control";
}

export interface FirstMorningPlan {
  schedule: RoutineSchedule;
  timezone: string;
  firstRunAt: string;
  endsAt: string;
}

function zonedClock(at: Date, timezone: string): { hour: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    hour: Number(value("hour")),
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(value("weekday")),
  };
}

function planned(schedule: RoutineSchedule, timezone: string, after: Date, runs: number): FirstMorningPlan {
  const occurrences: Date[] = [];
  let previous = after;
  while (occurrences.length <= runs) {
    previous = nextRoutineOccurrence(schedule, timezone, previous);
    occurrences.push(previous);
  }
  const at = (index: number) => (occurrences[index] ?? previous).toISOString();
  return { schedule, timezone, firstRunAt: at(0), endsAt: at(runs) };
}

function morningTime(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

export function firstMorningPlan(now: Date, timezone: string): FirstMorningPlan {
  const { hour } = zonedClock(now, timezone);
  const start = hour >= NIGHT_ENDS_HOUR && hour < MORNING_HOUR ? hour : MORNING_HOUR;
  return planned({ kind: "daily", time: morningTime(start) }, timezone, now, FIRST_MORNING_DAYS);
}

export function nextMorning(schedule: RoutineSchedule, timezone: string, now: Date): Date | undefined {
  try {
    return nextRoutineOccurrence(schedule, timezone, now);
  } catch {
    return undefined;
  }
}

export function lastMorning(
  schedule: RoutineSchedule,
  timezone: string,
  now: Date,
  endsAt: string | null | undefined,
): Date | undefined {
  if (!endsAt) return undefined;
  const end = Date.parse(endsAt);
  let last: Date | undefined;
  for (let run = 0; run < MAX_SHOWN_RUNS; run += 1) {
    const next = nextMorning(schedule, timezone, last ?? now);
    if (!next) return undefined;
    if (next.getTime() >= end) return last;
    last = next;
  }
  return undefined;
}

export function weeklyMorningPlan(schedule: RoutineSchedule, timezone: string, now: Date): FirstMorningPlan {
  const time = "time" in schedule && typeof schedule.time === "string" ? schedule.time : morningTime(MORNING_HOUR);
  const first = nextRoutineOccurrence({ kind: "daily", time }, timezone, now);
  const { weekday } = zonedClock(first, timezone);
  return planned({ kind: "weekly", weekday, time }, timezone, now, FIRST_MORNING_WEEKS);
}

function wordCount(text: string) {
  let words = 0;
  for (const segment of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)) {
    if (segment.isWordLike) words += 1;
    if (words === MIN_TASK_WORDS) break;
  }
  return words;
}

function sentFromSetup(text: string, setupTask: string): boolean {
  return text === setupTask || text.startsWith(`${setupTask}\n\n`);
}

function asksBack(text: string): boolean {
  return text.length <= MAX_QUESTION_LENGTH && /[?？؟][\s"”»)]*$/u.test(text);
}

function usefulReply(message: AgentMessage): boolean {
  if (message.author !== "agent" || (message.kind ?? "text") !== "text" || message.streaming) return false;
  if (message.status || message.exchange) return false;
  if (message.itemType === "commentary" || message.itemType === AGENT_WELCOME_ITEM_TYPE) return false;
  const body = message.body.trim();
  return body !== "" && !asksBack(body);
}

export interface FirstMorningTask {
  task: string;
  title: string;
}

export interface FirstMorningTaskSource {
  messages: readonly AgentMessage[];
  setupTask?: string | undefined;
  ignored: readonly string[];
  isOwnSender: (senderId: string) => boolean;
}

export function firstMorningTask({
  messages,
  setupTask,
  ignored,
  isOwnSender,
}: FirstMorningTaskSource): FirstMorningTask | undefined {
  const asked: string[] = [];
  let hasRequest = false;
  for (const message of messages) {
    if (usefulReply(message)) {
      if (hasRequest) return exchangeTask(asked);
      asked.length = 0;
      continue;
    }
    if (message.author !== "you" || message.routine) continue;
    if (message.senderMember && !isOwnSender(message.senderMember.id)) continue;
    const text = message.body.trim();
    if (setupTask && sentFromSetup(text, setupTask)) {
      asked.splice(0, asked.length, setupTask);
      hasRequest = wordCount(setupTask) >= MIN_TASK_WORDS;
    } else if (text !== "" && !ignored.includes(text) && (hasRequest || wordCount(text) >= MIN_TASK_WORDS)) {
      asked.push(text);
      hasRequest = true;
    }
  }
  return undefined;
}

function exchangeTask(asked: readonly string[]): FirstMorningTask | undefined {
  const task = asked.join("\n\n");
  if (task.length > MAX_TASK_LENGTH) return undefined;
  return { task, title: asked.reduce((longest, text) => (text.length > longest.length ? text : longest)) };
}
