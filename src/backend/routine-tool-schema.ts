import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  ROUTINE_CHECK_SCRIPT_NAME_LIMIT,
  ROUTINE_LIMIT_POLICIES,
  ROUTINE_MISSED_POLICIES,
  ROUTINE_RUN_PLACES,
} from "@openbot/contracts/ipc";
import { z } from "zod";
import { WEBHOOK_EVENT_TYPE_MAX_LENGTH, WEBHOOK_FILTERS_LIMIT } from "./webhook-trigger";

const ROUTINE_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const routineTimeSchema = z.string().regex(ROUTINE_TIME_PATTERN);
const routineDaySelectionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("every-day") }).strict(),
  z.object({ kind: z.literal("days-of-week"), days: z.array(z.number().int().min(0).max(6)).min(1) }).strict(),
  z.object({ kind: z.literal("days-of-month"), days: z.array(z.number().int().min(1).max(31)).min(1) }).strict(),
]);
const routineTimeSelectionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("at-time"), time: routineTimeSchema }).strict(),
  z
    .object({
      kind: z.literal("every"),
      amount: z.number().int().min(1).max(100_000),
      unit: z.enum(["minutes", "hours"]),
    })
    .strict(),
]);

export const routineScheduleZodSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("hourly"), minute: z.number().int().min(0).max(59) }).strict(),
    z.object({ kind: z.literal("daily"), time: routineTimeSchema }).strict(),
    z.object({ kind: z.literal("weekdays"), time: routineTimeSchema }).strict(),
    z.object({ kind: z.literal("weekly"), weekday: z.number().int().min(0).max(6), time: routineTimeSchema }).strict(),
    z.object({ kind: z.literal("monthly"), day: z.number().int().min(1).max(31), time: routineTimeSchema }).strict(),
    z
      .object({
        kind: z.literal("interval"),
        amount: z.number().int().min(1).max(100_000),
        unit: z.enum(["minutes", "hours", "days"]),
        anchorAt: z.string().describe("ISO 8601 anchor."),
      })
      .strict(),
    z
      .object({
        kind: z.literal("advanced"),
        months: z.array(z.number().int().min(1).max(12)).min(1),
        days: routineDaySelectionSchema,
        time: routineTimeSelectionSchema,
      })
      .strict(),
    z.object({ kind: z.literal("custom"), expression: z.string().min(1).max(INPUT_LIMITS.routineCron) }).strict(),
    z
      .object({
        kind: z.literal("once"),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe("YYYY-MM-DD"),
        time: routineTimeSchema,
      })
      .strict(),
  ])
  .describe("HH:mm local; weekday 0=Sun..6=Sat; >=3 min.");

export const ROUTINE_INSTRUCTION_RULE =
  "Self-contained (no chat history): name tools, tabs, accounts, steps, report target, and when silent. Runs cannot create routines.";

export const routineInstructionZodSchema = z
  .string()
  .min(1)
  .max(INPUT_LIMITS.routineInstruction)
  .describe(ROUTINE_INSTRUCTION_RULE);

export const routineLimitPolicyZodSchema = z
  .enum(ROUTINE_LIMIT_POLICIES)
  .describe("At quota limit: wait (default, always for once) or skip.");

const ROUTINE_MISSED_POLICY_MEANING = "Offline missed runs: skip or run-once (newest).";

export const routineMissedPolicyZodSchema = z
  .enum(ROUTINE_MISSED_POLICIES)
  .describe("Offline missed runs: skip (default) or run-once (default for once).");

export const routineMissedPolicyUpdateZodSchema = z
  .enum(ROUTINE_MISSED_POLICIES)
  .describe(ROUTINE_MISSED_POLICY_MEANING);

export const routineRunPlaceZodSchema = z.enum(ROUTINE_RUN_PLACES).describe("chat (default) or thread.");

const ROUTINE_CHECK_SCRIPT_RULE =
  'Executable file name in workspace scripts/ (Windows: .exe .cmd .bat .ps1); last line {"wakeAgent":false} skips the run. Own routines only.';

const routineCheckScriptNameZodSchema = z
  .string()
  .min(1)
  .max(ROUTINE_CHECK_SCRIPT_NAME_LIMIT)
  .regex(/^[A-Za-z0-9_][A-Za-z0-9._-]*$/u);

export const routineCheckScriptZodSchema = routineCheckScriptNameZodSchema.describe(ROUTINE_CHECK_SCRIPT_RULE);

export const routineCheckScriptUpdateZodSchema = routineCheckScriptNameZodSchema
  .or(z.literal(""))
  .nullable()
  .describe("Executable file name in workspace scripts/; null removes.");

export const webhookEventTypeZodSchema = z
  .string()
  .min(1)
  .max(WEBHOOK_EVENT_TYPE_MAX_LENGTH)
  .nullable()
  .describe('Match body "type"; null/omit accepts all.');

export const webhookFiltersZodSchema = z
  .array(
    z
      .object({
        pointer: z.string().max(2048).describe('JSON Pointer into "data" ("" = all).'),
        value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
      })
      .strict(),
  )
  .max(WEBHOOK_FILTERS_LIMIT)
  .describe("All filters must match.");
