import { type QueueDelivery, type QueueWaitCause, queueWaitCause } from "@openbot/contracts/ipc";
import type { MobileTextKey, MobileTranslate } from "@openbot/i18n/mobile";
import { awaitsSteerAnswer } from "./queue-edit-draft";

export function queuedMessagePreview(delivery: QueueDelivery, t: MobileTranslate): string {
  if (delivery.sender.kind === "routine") return t("mobile.chat.queue.routine", { name: delivery.sender.routineName });
  return delivery.text.trim() || delivery.attachments.map((file) => file.name).join(", ");
}

const QUEUE_WAITS = {
  agent: { label: "mobile.chat.queue.waitsForAgent", reason: "mobile.chat.queue.waitsForAgentReason" },
  report: { label: "mobile.chat.queue.waitsForReport", reason: "mobile.chat.queue.waitsForReportReason" },
  routine: { label: "mobile.chat.queue.waitsForRoutine", reason: "mobile.chat.queue.waitsForRoutineReason" },
} as const satisfies Record<QueueWaitCause, Record<"label" | "reason", MobileTextKey>>;

export function queueWait(
  delivery: QueueDelivery,
  { deliveries, activeTurnId }: { deliveries: readonly QueueDelivery[]; activeTurnId: string | null },
) {
  if (delivery.status !== "queued" || delivery.sender.kind !== "user") return null;
  const cause = queueWaitCause(deliveries, activeTurnId);
  return cause && QUEUE_WAITS[cause];
}

interface QueueActionState {
  busy: boolean;
  online: boolean;
  held: QueueDelivery | null;
}

export function queuedMessageLocks(delivery: QueueDelivery, state: QueueActionState) {
  const steering = awaitsSteerAnswer(delivery);
  return {
    steering,
    locked: steering || state.busy || !state.online || Boolean(state.held && state.held.id !== delivery.id),
    editedElsewhere: Boolean(delivery.editing) && state.held?.id !== delivery.id,
    heldForEdit: Boolean(delivery.editing) || state.held?.id === delivery.id,
  };
}
