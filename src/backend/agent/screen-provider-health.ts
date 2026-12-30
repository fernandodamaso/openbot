import { isFixedSourceText, sourceText } from "@openbot/i18n/source";
import { type CauseCode, classifyFailure } from "@openbot/telemetry";
import { AgentProcessExitError, type AgentProvider } from "../agent-client";
import { GenerationUsageLimitError, ProviderReportedError } from "./profile-generation";
import { isNoScreenAnswer } from "./screen-answer-limit";
import { isProfileBusy } from "./warm-generations";

const SHORT_REST_MS = 60_000;
const LONG_REST_MS = 5 * 60_000;
const USAGE_LIMIT_REST_MS = 30 * 60_000;
const RECENT_USE_MS = 5 * 60_000;

export interface ScreenFailure {
  readonly text: string;
  readonly restMs: number;
  readonly otherProvider: boolean;
}

interface Failed {
  readonly cause: unknown;
}

function reportedCause(error: unknown): CauseCode {
  if (error instanceof AgentProcessExitError) return "provider_exited";
  if (!(error instanceof ProviderReportedError)) return classifyFailure(error);
  const reported = classifyFailure({ code: error.reported });
  return reported === "unknown" ? classifyFailure(error) : reported;
}

function screenFailureCause({ cause }: Failed): CauseCode {
  const inner = cause instanceof Error && cause.cause !== undefined ? reportedCause(cause.cause) : "unknown";
  return inner === "unknown" ? reportedCause(cause) : inner;
}

export function isLostProvider(failure: Failed): boolean {
  const { cause } = failure;
  return (
    screenFailureCause(failure) === "provider_exited" ||
    (cause instanceof Error && cause.message === sourceText("error.agent.profileDisconnected"))
  );
}

function usageLimitRest(resetsAt: number | null): number {
  const left = resetsAt === null ? 0 : resetsAt * 1_000 - Date.now();
  return left > 0 ? Math.min(left, USAGE_LIMIT_REST_MS) : LONG_REST_MS;
}

export function screenFailure(failure: Failed): ScreenFailure {
  const usageLimit = sourceText("error.provider.usageLimitReached");
  if (failure instanceof GenerationUsageLimitError)
    return { text: usageLimit, restMs: usageLimitRest(failure.resetsAt), otherProvider: true };
  const noAnswer = sourceText("error.computerUse.noAnswer");
  if (isNoScreenAnswer(failure)) return { text: noAnswer, restMs: SHORT_REST_MS, otherProvider: false };
  if (isProfileBusy(failure)) return { text: sourceText("error.computerUse.busy"), restMs: 0, otherProvider: false };
  if (isLostProvider(failure)) return { text: noAnswer, restMs: SHORT_REST_MS, otherProvider: true };
  const assistantFailed = sourceText("error.computerUse.assistantFailed");
  switch (screenFailureCause(failure)) {
    case "authentication":
      return { text: sourceText("error.computerUse.signedOut"), restMs: LONG_REST_MS, otherProvider: true };
    case "usage_limit":
    case "billing":
      return { text: usageLimit, restMs: LONG_REST_MS, otherProvider: true };
    case "rate_limit":
    case "provider_unavailable":
      return { text: sourceText("error.computerUse.overloaded"), restMs: SHORT_REST_MS, otherProvider: true };
    case "model_not_found":
      return { text: assistantFailed, restMs: LONG_REST_MS, otherProvider: true };
    case "network":
      return { text: sourceText("error.computerUse.offline"), restMs: 0, otherProvider: false };
    case "timeout":
    case "stalled":
      return { text: noAnswer, restMs: SHORT_REST_MS, otherProvider: false };
    case "content_blocked":
    case "context_too_long":
    case "invalid_request":
    case "cancelled":
      return { text: assistantFailed, restMs: 0, otherProvider: false };
    default:
      return { text: assistantFailed, restMs: 0, otherProvider: true };
  }
}

export function screenStartFailure(failure: Failed): ScreenFailure {
  const { cause } = failure;
  const known = screenFailure(failure);
  const text = cause instanceof Error && isFixedSourceText(cause.message) ? cause.message : known.text;
  return { text, restMs: known.restMs || SHORT_REST_MS, otherProvider: true };
}

export class ScreenProviderHealth {
  readonly #restsUntil = new Map<AgentProvider, number>();
  readonly #usedAt = new Map<AgentProvider, number>();

  used(provider: AgentProvider): void {
    this.#usedAt.set(provider, Date.now());
  }

  recentlyUsed(provider: AgentProvider): boolean {
    const usedAt = this.#usedAt.get(provider);
    return usedAt !== undefined && Date.now() - usedAt < RECENT_USE_MS;
  }

  answered(provider: AgentProvider): void {
    this.#restsUntil.delete(provider);
  }

  failed(provider: AgentProvider, { restMs }: ScreenFailure): void {
    if (restMs > 0) this.#restsUntil.set(provider, Date.now() + restMs);
  }

  resting(provider: AgentProvider): boolean {
    const until = this.#restsUntil.get(provider);
    if (until === undefined) return false;
    if (until > Date.now()) return true;
    this.#restsUntil.delete(provider);
    return false;
  }
}
