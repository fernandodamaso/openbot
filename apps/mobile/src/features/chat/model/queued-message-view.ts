import { isRunningAgentRequest, type QueueDelivery, routineRunsTurn } from "@openbot/contracts/ipc";
import type { MobileTextKey, MobileTranslate } from "@openbot/i18n/mobile";

export function queuedMessagePreview(delivery: QueueDelivery, t: MobileTranslate): string {
  if (delivery.sender.kind === "routine") return t("mobile.chat.queue.routine", { name: delivery.sender.routineName });
  return delivery.text.trim() || delivery.attachments.map((file) => file.name).join(", ");
}

const QUEUE_WAITS = {
  agent: { label: "mobile.chat.queue.waitsForAgent", reason: "mobile.chat.queue.waitsForAgentReason" },
  routine: { label: "mobile.chat.queue.waitsForRoutine", reason: "mobile.chat.queue.waitsForRoutineReason" },
} as const satisfies Record<string, Record<"label" | "reason", MobileTextKey>>;

export function queueWait(
  delivery: QueueDelivery,
  { deliveries, activeTurnId }: { deliveries: readonly QueueDelivery[]; activeTurnId: string | null },
) {
  if (delivery.status !== "queued" || delivery.sender.kind !== "user" || !activeTurnId) return null;
  if (routineRunsTurn(deliveries, activeTurnId)) return QUEUE_WAITS.routine;
  return deliveries.some((item) => item.turnId === activeTurnId && isRunningAgentRequest(item))
    ? QUEUE_WAITS.agent
    : null;
}

interface QueueActionState {
  busy: boolean;
  online: boolean;
  held: QueueDelivery | null;
}

export function queuedMessageLocks(delivery: QueueDelivery, state: QueueActionState) {
  return {
    locked: state.busy || !state.online || Boolean(state.held && state.held.id !== delivery.id),
    editedElsewhere: Boolean(delivery.editing) && state.held?.id !== delivery.id,
    heldForEdit: Boolean(delivery.editing) || state.held?.id === delivery.id,
  };
}
