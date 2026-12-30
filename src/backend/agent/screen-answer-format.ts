import type { AgentSummary } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { SCREEN_ASSISTANT_OUTPUT } from "./screen-assistant-model";

const logger = createOpenBotLogger("screen-answer");

function matchesType(type: unknown, value: unknown): boolean {
  if (Array.isArray(type)) return type.some((choice) => matchesType(choice, value));
  if (type === "null") return value === null;
  if (type === "array") return Array.isArray(value);
  if (type === "object") return isDynamicRecord(value);
  if (type === "integer") return Number.isSafeInteger(value);
  return type === undefined || typeof value === type;
}

function matchesFormat(format: unknown, value: unknown): boolean {
  if (!isDynamicRecord(format)) return false;
  const { type, enum: names, anyOf, items, properties, required } = format;
  if (Array.isArray(anyOf)) return anyOf.some((choice) => matchesFormat(choice, value));
  if (!matchesType(type, value) || (Array.isArray(names) && !names.includes(value))) return false;
  if (Array.isArray(value)) return items === undefined || value.every((item) => matchesFormat(items, item));
  if (!isDynamicRecord(value)) return true;
  if (Array.isArray(required) && required.some((name) => value[name] === undefined)) return false;
  if (
    format.additionalProperties === false &&
    isDynamicRecord(properties) &&
    Object.keys(value).some((name) => !Object.hasOwn(properties, name))
  )
    return false;
  return (
    !isDynamicRecord(properties) ||
    Object.entries(properties).every(([name, field]) => value[name] === undefined || matchesFormat(field, value[name]))
  );
}

function answerObject(answer: string): string | null {
  const text = answer
    .trim()
    .replace(/^```(?:json)?\s*/iu, "")
    .replace(/\s*```$/u, "");
  try {
    return matchesFormat(SCREEN_ASSISTANT_OUTPUT, JSON.parse(text)) ? text : null;
  } catch {
    return null;
  }
}

export const formattedScreenAnswer = Effect.fn("ScreenAnswer.formatted")(function* <E, R>(
  provider: AgentSummary["provider"],
  ask: (outputSchema: DynamicRecord | null) => Effect.Effect<string, E, R>,
  canRetry?: () => boolean,
) {
  const answer = yield* ask(null);
  if (provider !== "claude" || canRetry?.() === false) return answer;
  const object = answerObject(answer);
  if (object !== null) return object;
  logger.warn("The model answer had a wrong format. Glide asks again with the schema.", { chars: answer.length });
  return yield* ask(SCREEN_ASSISTANT_OUTPUT);
});
