import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  isRoutineCheckScriptName,
  isRoutineSchedule,
  ROUTINE_LIMIT_POLICIES,
  ROUTINE_MINIMUM_INTERVAL_MINUTES,
  ROUTINE_MISSED_POLICIES,
  ROUTINE_RUN_PLACES,
  type RoutineLimitPolicy,
  type RoutineMissedPolicy,
  type RoutineResultDestination,
  type RoutineRunPlace,
  type RoutineSchedule,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isBoolean, isOneOf, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { RoutineInputError } from "@openbot/team-client/routine-schedule";
import { isRecord } from "../protocol";
import { routineScheduleZodSchema } from "../routine-tool-schema";
import { ROUTINE_CHECK_SCRIPT_FOLDER } from "./routine-check-script";

export function routineToolArguments(value: unknown, allowedKeys: readonly string[]): DynamicRecord {
  if (!isRecord(value)) throw new RoutineInputError("Routine tool arguments are required.");
  const allowed = new Set(allowedKeys);
  const unexpected = Object.keys(value).find((key) => !allowed.has(key));
  if (unexpected) throw new RoutineInputError(`Unexpected routine argument: ${unexpected}.`);
  return value;
}

export function routineToolAgentId(args: DynamicRecord, senderAgentId: string): string {
  if (args.agentId === undefined) return senderAgentId;
  return routineToolString(args.agentId, "agentId", INPUT_LIMITS.identifier, "agentId is required.");
}

export function routineToolString(value: unknown, field: string, limit: number, requiredMessage: string): string {
  if (!isString(value) || !value.trim()) throw new RoutineInputError(requiredMessage);
  if (value.length > limit) throw new RoutineInputError(`${field} is too long.`);
  return value;
}

export function routineToolId(args: DynamicRecord): string {
  return routineToolString(args.routineId, "routineId", INPUT_LIMITS.identifier, "routineId is required.");
}

export function routineToolName(args: DynamicRecord): string {
  return routineToolString(args.name, "name", INPUT_LIMITS.routineName, "A routine name is required.");
}

export function routineToolInstruction(args: DynamicRecord): string {
  return routineToolString(
    args.instruction,
    "instruction",
    INPUT_LIMITS.routineInstruction,
    "A routine instruction is required.",
  );
}

export function routineToolActive(value: unknown): boolean {
  if (!isBoolean(value)) throw new RoutineInputError("active must be a boolean.");
  return value;
}

export function routineToolPolicies(args: DynamicRecord): {
  limitPolicy?: RoutineLimitPolicy;
  missedPolicy?: RoutineMissedPolicy;
} {
  const { limitPolicy, missedPolicy } = args;
  if (limitPolicy !== undefined && !isOneOf(ROUTINE_LIMIT_POLICIES, limitPolicy)) {
    throw new RoutineInputError(`limitPolicy must be one of: ${ROUTINE_LIMIT_POLICIES.join(", ")}.`);
  }
  if (missedPolicy !== undefined && !isOneOf(ROUTINE_MISSED_POLICIES, missedPolicy)) {
    throw new RoutineInputError(`missedPolicy must be one of: ${ROUTINE_MISSED_POLICIES.join(", ")}.`);
  }
  return {
    ...(limitPolicy === undefined ? {} : { limitPolicy }),
    ...(missedPolicy === undefined ? {} : { missedPolicy }),
  };
}

const ONE_TIME_LIMIT_POLICY_NOTE =
  'limitPolicy "skip" was not saved. A one-time routine always uses "wait", so a usage limit does not skip it. Tell the user.';

const ONE_TIME_END_TIME_NOTE =
  "endsAt was not saved. A one-time routine runs one time and then pauses, so it has no end time. If it starts late, it can still run after that time. Tell the user.";

export function routineSavedByTool<Saved extends { trigger: { schedule: RoutineSchedule } }>(
  routine: Saved,
  args: DynamicRecord,
): Saved & { limitPolicyNote?: string; endsAtNote?: string } {
  if (routine.trigger.schedule.kind !== "once") return routine;
  return {
    ...routine,
    ...(args.limitPolicy === "skip" ? { limitPolicyNote: ONE_TIME_LIMIT_POLICY_NOTE } : {}),
    ...(args.endsAt ? { endsAtNote: ONE_TIME_END_TIME_NOTE } : {}),
  };
}

const ANSWERS_STAY_NOTE =
  "answersSentTo null: the answers of the routine stay in OpenBot. OpenBot does not send them to WhatsApp or another chat app, also when the request came from there. Do not say that they arrive there. When you create the routine, or the user expects its answers in a chat app, tell the user where they stay, and that the user can select a chat in the Send answers to field of the routine settings in OpenBot; use the name of the field in the user's language. You cannot set it. Only when the instruction itself posts with openbot.messaging_post, the post arrives without that field: then do not tell the user to select a chat, or each result arrives two times.";

const ANSWERS_PLACE_OFF_NOTE =
  "answersSentTo with (off): the connection of that chat is off or no longer works, so the answers do not arrive there. They stay in OpenBot until the user turns the connection on, connects it again, or selects another chat in Send answers to. Tell the user.";

export type RoutineAnswerPlace =
  | (Pick<RoutineResultDestination, "connectionName" | "placeName"> & { app: string; off: boolean })
  | "openbot";

interface RoutineAnswers {
  answersSentTo?: string | null;
}

export function routineAnswersSentTo(place: RoutineAnswerPlace | null): RoutineAnswers {
  if (!place) return {};
  if (place === "openbot") return { answersSentTo: null };
  return { answersSentTo: `${place.app}: ${place.connectionName} · ${place.placeName}${place.off ? " (off)" : ""}` };
}

export function routineAnswersNote(places: readonly (RoutineAnswerPlace | null)[]): { answersSentToNote?: string } {
  const notes = [
    ...(places.includes("openbot") ? [ANSWERS_STAY_NOTE] : []),
    ...(places.some((place) => place !== null && place !== "openbot" && place.off) ? [ANSWERS_PLACE_OFF_NOTE] : []),
  ];
  return notes.length > 0 ? { answersSentToNote: notes.join(" ") } : {};
}

export function routineToolRunPlace(args: DynamicRecord): { runIn?: RoutineRunPlace } {
  const { runIn } = args;
  if (runIn === undefined) return {};
  if (!isOneOf(ROUTINE_RUN_PLACES, runIn)) {
    throw new RoutineInputError(`runIn must be one of: ${ROUTINE_RUN_PLACES.join(", ")}.`);
  }
  return { runIn };
}

function checkScriptName(value: unknown): string {
  if (!isRoutineCheckScriptName(value)) {
    throw new RoutineInputError(
      `checkScript must be the file name of a script in the agent's ${ROUTINE_CHECK_SCRIPT_FOLDER} folder, with no folder part.`,
    );
  }
  return value;
}

export function routineToolCreatedCheckScript(args: DynamicRecord): { checkScript?: string } {
  return args.checkScript === undefined ? {} : { checkScript: checkScriptName(args.checkScript) };
}

export function routineToolCheckScript(args: DynamicRecord): { checkScript?: string | null } {
  const { checkScript } = args;
  if (checkScript === undefined) return {};
  if (checkScript === null || checkScript === "") return { checkScript: null };
  return { checkScript: checkScriptName(checkScript) };
}

export const COMPLETE_ROUTINE_TOOL = "complete_routine";

const ROUTINE_END_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function endTimeValue(value: unknown): string {
  if (!isString(value) || !ROUTINE_END_TIME_PATTERN.test(value) || Number.isNaN(Date.parse(value))) {
    throw new RoutineInputError(
      "endsAt must be an ISO 8601 date and time with an offset, for example 2026-12-24T18:00:00+01:00.",
    );
  }
  return value;
}

export function routineToolCreatedEndTime(args: DynamicRecord): { endsAt?: string } {
  return args.endsAt === undefined || args.endsAt === null || args.endsAt === ""
    ? {}
    : { endsAt: endTimeValue(args.endsAt) };
}

export function routineToolEndTime(args: DynamicRecord): { endsAt?: string | null } {
  const { endsAt } = args;
  if (endsAt === undefined) return {};
  if (endsAt === null || endsAt === "") return { endsAt: null };
  return { endsAt: endTimeValue(endsAt) };
}

export function siteToolString(value: unknown, field: string, limit: number): string {
  if (!isString(value) || !value.trim()) throw new Error(`${field} is required.`);
  if (value.length > limit) throw new Error(`${field} is too long.`);
  return value.trim();
}

export type RoutineToolTimezonePlace = "beside-schedule" | "saved-on-routine";

type RoutineScheduleParse = ReturnType<typeof routineScheduleZodSchema.safeParse>;

const MISPLACED_TIMEZONE_HINT: Record<RoutineToolTimezonePlace, string> = {
  "beside-schedule": "Give timezone as its own argument next to schedule, not inside schedule.",
  "saved-on-routine":
    "This tool has no timezone argument: the routine keeps its saved timezone, so give the time in that timezone.",
};

export function routineToolSchedule(value: unknown, timezonePlace: RoutineToolTimezonePlace): RoutineSchedule {
  const parsed = routineScheduleZodSchema.safeParse(value);
  if (!isRoutineSchedule(value) || hasUnknownScheduleKeys(parsed)) {
    const detail = routineScheduleProblem(parsed, timezonePlace);
    if (detail === null) throw new RoutineInputError(sourceText("error.backend.routineScheduleInvalid"));
    throw new RoutineInputError(sourceText("error.agent.routineScheduleArgumentsInvalid", { detail }));
  }
  if (value.kind === "interval" && intervalMinutes(value.amount, value.unit) < ROUTINE_MINIMUM_INTERVAL_MINUTES) {
    throw new RoutineInputError(
      `Routine intervals must be at least ${ROUTINE_MINIMUM_INTERVAL_MINUTES} minutes. Use ${ROUTINE_MINIMUM_INTERVAL_MINUTES} minutes or more, or a daily, weekly, or cron schedule.`,
    );
  }
  if (
    value.kind === "advanced" &&
    value.time.kind === "every" &&
    intervalMinutes(value.time.amount, value.time.unit) < ROUTINE_MINIMUM_INTERVAL_MINUTES
  ) {
    throw new RoutineInputError(
      `Routine intervals must be at least ${ROUTINE_MINIMUM_INTERVAL_MINUTES} minutes. Use ${ROUTINE_MINIMUM_INTERVAL_MINUTES} minutes or more, or a fixed time.`,
    );
  }
  return structuredClone(value);
}

function hasUnknownScheduleKeys(parsed: RoutineScheduleParse): boolean {
  return !parsed.success && parsed.error.issues.some((issue) => issue.code === "unrecognized_keys");
}

function hasTimezoneInsideSchedule(parsed: RoutineScheduleParse): boolean {
  return (
    !parsed.success &&
    parsed.error.issues.some(
      (issue) => issue.code === "unrecognized_keys" && issue.path.length === 0 && issue.keys.includes("timezone"),
    )
  );
}

function routineScheduleProblem(parsed: RoutineScheduleParse, timezonePlace: RoutineToolTimezonePlace): string | null {
  const problems = parsed.success
    ? parsed.data.kind === "interval"
      ? ["schedule.anchorAt: Invalid date-time"]
      : parsed.data.kind === "once"
        ? ["schedule.date: Not a calendar date"]
        : []
    : parsed.error.issues.map((issue) => `${["schedule", ...issue.path.map(String)].join(".")}: ${issue.message}`);
  if (problems.length === 0) return null;
  const detail = `${problems.join("; ")}.`;
  const shortDetail = detail.length > 600 ? `${detail.slice(0, 597)}...` : detail;
  return hasTimezoneInsideSchedule(parsed) ? `${shortDetail} ${MISPLACED_TIMEZONE_HINT[timezonePlace]}` : shortDetail;
}

function intervalMinutes(amount: number, unit: "minutes" | "hours" | "days"): number {
  return unit === "minutes" ? amount : unit === "hours" ? amount * 60 : amount * 1440;
}

export function localTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

const ROUTINE_LIST_INSTRUCTION_LIMIT = 1_000;

export const ROUTINE_LIST_OMITTED_NOTE =
  "A routine with instructionLength and no instruction has a long instruction. To read or change it, call list_routines with its routineId: instruction in update_routine replaces the full saved text.";

export function routineListInstruction(instruction: string) {
  return instruction.length <= ROUTINE_LIST_INSTRUCTION_LIMIT
    ? { instruction }
    : { instructionLength: instruction.length };
}
