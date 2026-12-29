import type { BugReportArea } from "@openbot/contracts/feedback";
import { type ConversationMessage, isTurnFailureNotice, signInFailureProvider } from "@openbot/contracts/ipc";
import { redactText } from "@openbot/logging";

const OBSERVED_AGE_MS = 3600000;
const FAILURE_REASON_LIMIT = 400;

function isObserved(message: ConversationMessage, now: number): boolean {
  const age = now - Date.parse(message.createdAt);
  return age >= 0 && age <= OBSERVED_AGE_MS;
}

export function shownFailureReason(
  messages: readonly ConversationMessage[],
  now: number,
  latestTurnId: ((deliveryId: string) => string | null) | undefined,
): string | null {
  const observed = messages.filter((message) => isObserved(message, now));
  const failed = observed.findLast((message) => message.author === "user" && message.delivery?.status === "failed");
  const turnId = failed?.delivery && latestTurnId?.(failed.delivery.id);
  if (!turnId) return null;
  const notice = observed.findLast(
    (message) =>
      message.id.startsWith(`${turnId}:`) && (isTurnFailureNotice(message) || signInFailureProvider(message) !== null),
  );
  const reason = Array.from(
    redactText(notice?.text ?? "")
      .replace(/\s+/gu, " ")
      .trim(),
  );
  if (reason.length === 0) return null;
  return reason.length > FAILURE_REASON_LIMIT
    ? `${reason.slice(0, FAILURE_REASON_LIMIT - 1).join("")}…`
    : reason.join("");
}

export function deliveryObservations(messages: readonly ConversationMessage[], now: number, area?: BugReportArea) {
  const counts = new Map<string, number>();
  const record = (category: BugReportArea, symptom: string) => {
    if (!area || area === category) counts.set(symptom, (counts.get(symptom) ?? 0) + 1);
  };
  for (const message of messages.slice(-100)) {
    if (!isObserved(message, now)) continue;
    const age = now - Date.parse(message.createdAt);
    const delivery = message.delivery?.status;
    if (delivery === "failed") {
      if (message.routine) record("Routines and schedules", "Routine delivery failed");
      else if (message.voiceRecording) record("Voice", "Recorded message delivery failed");
      else if (message.author === "user") record("Conversations and messages", "Message delivery failed");
    }
    if (age >= 600000 && (delivery === "starting" || delivery === "queued")) {
      if (message.routine) record("Routines and schedules", "Routine waiting at least 10 minutes");
      else if (message.author === "user") record("Conversations and messages", "Message waiting at least 10 minutes");
    }
    if (message.author === "assistant" && message.status === "failed") record("Agents and providers", "Failed reply");
  }
  return [...counts].flatMap(([symptom, count]) =>
    symptom === "Failed reply" && count < 2 ? [] : [`${symptom} (${count})`],
  );
}
