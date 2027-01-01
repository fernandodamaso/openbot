import { isFixedSourceText, matchingSourceKeys, type SourceMessages, sourceText } from "@openbot/i18n/source";
import type { GlideRequestFailure } from "./glide-analytics";
import { StepRefusal } from "./screen-assistant-desktop";
import { DriverRefusal } from "./screen-assistant-refusal";

export class UnreadableAnswer extends Error {}

const FAILURE_KEYS = {
  "error.computerUse.protectedApp": "protected_app",
  "error.computerUse.permissionRequest": "permission_prompt",
  "error.computerUse.promptInTheWay": "prompt_in_the_way",
  "error.computerUse.enable": "control_off",
  "error.computerUse.changed": "window_changed",
  "error.computerUse.noAnswer": "no_answer",
  "error.computerUse.signedOut": "signed_out",
  "error.computerUse.screenModel": "no_model",
  "error.computerUse.offline": "offline",
  "error.computerUse.busy": "busy",
  "error.computerUse.overloaded": "overloaded",
  "error.provider.usageLimitReached": "usage_limit",
  "error.computerUse.limit": "step_limit",
  "error.computerUse.backgroundDrag": "drag",
  "error.computerUse.stoppedByUser": "stopped",
  "error.computerUse.assistantFailed": "assistant_failed",
} as const satisfies Partial<Record<keyof SourceMessages, GlideRequestFailure>>;
const FAILURE_REASONS: ReadonlyMap<string, GlideRequestFailure> = new Map(Object.entries(FAILURE_KEYS));

export function publicFailure({ cause }: { readonly cause: unknown }): Error {
  return cause instanceof Error && isFixedSourceText(cause.message)
    ? cause
    : new Error(sourceText("error.computerUse.assistantFailed"));
}

export function glideFailureReason({ cause }: { readonly cause: unknown }): GlideRequestFailure {
  if (!(cause instanceof Error)) return "other";
  if (cause instanceof DriverRefusal) return "driver_refused";
  if (cause instanceof UnreadableAnswer) return "unreadable_answer";
  const key = matchingSourceKeys(cause.message).find((item) => FAILURE_REASONS.has(item));
  const reason = (key === undefined ? undefined : FAILURE_REASONS.get(key)) ?? "other";
  return cause instanceof StepRefusal && reason === "assistant_failed" ? "step_refused" : reason;
}
