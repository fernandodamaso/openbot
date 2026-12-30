import { agentProviderName } from "@openbot/contracts/agent-providers";
import { isFixedSourceText, matchingSourceKeys, sourceText, sourceTextValues } from "@openbot/i18n/source";
import { redactText } from "@openbot/logging";
import { type CauseCode, classifyFailure } from "@openbot/telemetry";
import { shownFailureDetail } from "../acp-flavor";
import type { AgentProvider } from "../agent-client";
import { ProviderReportedError } from "./profile-generation";
import { isSpentBalanceDiagnostic } from "./provider-diagnostics";

const PROVIDER_REASON_LIMIT = 300;

export function workflowGenerationError(
  cause: unknown,
  provider: AgentProvider,
  redact: (text: string) => string = redactText,
): string {
  const failure = cause instanceof Error ? cause : null;
  if (
    failure?.message === sourceText("error.workflow.modelImageUnsupported") ||
    failure?.message === sourceText("error.workflow.modelImageType")
  )
    return failure.message;
  const providerError = workflowProviderError(failure, provider, sourceText("error.workflow.modelTimedOut"));
  if (providerError) return providerError;
  if (failure?.message === sourceText("error.agent.profileToolUse")) return sourceText("error.workflow.modelToolUse");
  if (failure?.message === sourceText("error.agent.profileDisconnected"))
    return providerRefusal(failure, null) ?? sourceText("error.workflow.modelStopped");
  const turnFailed = failure?.message === sourceText("error.agent.profileFailed");
  const reported = turnFailed ? failure?.cause : failure;
  const said = reported instanceof Error ? providerText(reported, redact) : "";
  const ownText = isFixedSourceText(said);
  const reason = turnFailed && !ownText ? shortReason(said) : null;
  const refusal = providerRefusal(failure, reason);
  if (refusal) return refusal;
  const chatText = turnFailed ? stepTextOfChatText(said) : null;
  if (chatText) return chatText;
  if (reason) return sourceText("error.workflow.providerRefused", { reason });
  if (!ownText) return sourceText("error.workflow.modelFailed");
  const causeCode = reported instanceof ProviderReportedError ? reported.causeCode : null;
  return stepCauseText(causeCode) ?? (isProviderText(said) ? said : sourceText("error.workflow.modelFailed"));
}

function stepTextOfChatText(said: string): string | null {
  const keys = matchingSourceKeys(said);
  if (keys.length !== 1) return null;
  switch (keys[0]) {
    case "error.provider.acpProcessStopped":
    case "error.provider.piThreadStopped":
    case "error.provider.lowMemoryStoppedComputer":
    case "error.provider.hermesConnectionLost":
      return sourceText("error.workflow.modelStopped");
    case "error.provider.acpNoAnswer":
      return sourceText("error.workflow.modelNoAnswer");
    case "error.provider.opencodeContextFull":
      return sourceText("error.workflow.inputTooLong");
    case "error.provider.customEndpointContextOverflow":
      return said;
  }
  return null;
}

function stepCauseText(causeCode: CauseCode | null): string | null {
  switch (causeCode) {
    case "model_not_found":
      return sourceText("error.workflow.modelUnavailable");
    case "content_blocked":
      return sourceText("error.workflow.contentBlocked");
    case "context_too_long":
      return sourceText("error.workflow.inputTooLong");
    case "empty_answer":
      return sourceText("error.workflow.modelNoAnswer");
  }
  return null;
}

function isProviderText(text: string): boolean {
  return matchingSourceKeys(text).some((key) => key.startsWith("error.provider."));
}

export function workflowMediaError(cause: unknown, provider: AgentProvider): string {
  const failed = sourceText("error.workflow.mediaFailed");
  const failure = cause instanceof Error ? cause : null;
  if (failure?.message === sourceText("error.agent.profileTimedOut")) return failed;
  return workflowProviderError(failure, provider, failed) ?? failed;
}

export function workflowMediaStoreError(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : "";
  return matchingSourceKeys(text).some((key) => MEDIA_STORE_TEXTS.has(key))
    ? text
    : sourceText("error.workflow.mediaFailed");
}

const MEDIA_STORE_TEXTS: ReadonlySet<string> = new Set([
  "error.attachment.namedFileTooLarge",
  "error.backend.generatedImageTooLarge",
  "error.backend.generatedVideoTooLarge",
]);

const MEDIA_ANSWER_LENGTH = 500;

export function workflowMediaAnswerError(answer: string): string {
  const text = shownFailureDetail(redactText(answer).replace(/\s+/gu, " ").trim(), MEDIA_ANSWER_LENGTH);
  return text ? sourceText("error.workflow.mediaNotMade", { answer: text }) : sourceText("error.workflow.mediaFailed");
}

function workflowProviderError(failure: Error | null, provider: AgentProvider, timedOut: string): string | null {
  const providerCause = failure?.cause instanceof Error ? classifyFailure(failure.cause) : "unknown";
  switch (providerCause === "unknown" ? classifyFailure(failure) : providerCause) {
    case "authentication":
      return sourceText("error.provider.signInExpired", { provider: agentProviderName(provider) });
    case "model_not_found":
      return sourceText("error.workflow.modelUnavailable");
    case "rate_limit":
    case "provider_unavailable":
      return sourceText("error.workflow.providerBusy");
    case "network":
      return sourceText("error.workflow.providerOffline");
    case "timeout":
      return timedOut;
  }
  return null;
}

function providerRefusal(failure: Error | null, reason: string | null): string | null {
  const said = failure?.cause instanceof Error ? failure.cause : null;
  if (!said) return null;
  const found: CauseCode = classifyFailure(said);
  switch (found) {
    case "billing":
      return sourceText("error.workflow.providerBilling");
    case "usage_limit":
      return isSpentBalanceDiagnostic(said.message)
        ? sourceText("error.workflow.providerBilling")
        : sourceText("error.provider.usageLimitReached");
    case "permission":
      return reason
        ? sourceText("error.workflow.modelRefusedReason", { reason })
        : sourceText("error.workflow.modelRefused");
    case "content_blocked":
      return sourceText("error.workflow.contentBlocked");
    case "context_too_long":
      return sourceText("error.workflow.inputTooLong");
    case "invalid_request":
      return reason
        ? sourceText("error.workflow.requestRefusedReason", { reason })
        : sourceText("error.workflow.requestRefused");
    case "authentication":
    case "model_not_found":
    case "rate_limit":
    case "provider_unavailable":
    case "network":
    case "timeout":
    case "invalid_upload_request":
    case "stalled":
    case "storage":
    case "not_found":
    case "conflict":
    case "turn_limit":
    case "empty_answer":
    case "provider_internal_error":
    case "provider_exited":
    case "attachment_type_unsupported":
    case "attachment_too_large":
    case "attachment_upload_failed":
    case "cancelled":
    case "unknown":
      return null;
    default:
      return unhandledCause(found);
  }
}

function providerText(reported: Error, redact: (text: string) => string): string {
  const text = redact(reported.message);
  const refusal = sourceTextValues(text, "error.provider.opencodeModelNeedsOtherApi")?.detail;
  return (refusal ?? text)
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/^(?:[A-Za-z]*Error:\s*)+/u, "");
}

function shortReason(text: string): string | null {
  return text ? shownFailureDetail(text, PROVIDER_REASON_LIMIT) : null;
}

function unhandledCause(_cause: never): null {
  return null;
}
