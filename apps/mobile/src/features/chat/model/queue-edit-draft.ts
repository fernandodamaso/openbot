import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { isQueueSnapshot, type QueueDelivery, type QueueSnapshot } from "@openbot/contracts/ipc";
import { isBoolean, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { decodeQueueEditRequest, type QueueEditRequest } from "@openbot/contracts/team-protocol/queue-edit-v1";
import type { ChatMessage } from "./chat-messages";

export interface StoredQueueAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  fileName: string;
}

function isStoredQueueAttachment(value: unknown): value is StoredQueueAttachment {
  return (
    isDynamicRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isString(value.mimeType) &&
    typeof value.size === "number" &&
    Number.isFinite(value.size) &&
    value.size >= 0 &&
    isString(value.fileName) &&
    /^[a-zA-Z0-9][a-zA-Z0-9.-]*$/u.test(value.fileName) &&
    !value.fileName.includes("..")
  );
}

export interface QueueEditDraft {
  editId: string;
  initialized: boolean;
  delivery: QueueDelivery;
  text: string;
  keepAttachmentIds: string[];
  addedAttachments: StoredQueueAttachment[];
  pendingSave?: Extract<QueueEditRequest, { action: "save" }>;
}

export class QueueEditDraftError extends Error {
  constructor(
    readonly part: "edit" | "attachments" | "pendingSave",
    message: string,
  ) {
    super(message);
  }
}

export function decodeQueueEditDraft(raw: string | null): QueueEditDraft | null {
  if (!raw) return null;
  return parseQueueEditDraft(JSON.parse(raw));
}

function parseQueueEditDraft(value: unknown): QueueEditDraft {
  if (
    !isDynamicRecord(value) ||
    !isString(value.editId) ||
    !isBoolean(value.initialized) ||
    !isString(value.text) ||
    !Array.isArray(value.keepAttachmentIds) ||
    !value.keepAttachmentIds.every(isString) ||
    !isDynamicRecord(value.delivery)
  )
    throw new QueueEditDraftError("edit", "Could not read the saved queue edit.");
  const addedAttachments = value.addedAttachments ?? [];
  if (
    !Array.isArray(addedAttachments) ||
    addedAttachments.length > INPUT_LIMITS.messageAttachments ||
    !addedAttachments.every(isStoredQueueAttachment)
  )
    throw new QueueEditDraftError("attachments", "Could not read the saved edit attachments.");
  const snapshot = { agentId: value.delivery.recipientAgentId, deliveries: [value.delivery] };
  if (!isQueueSnapshot(snapshot)) throw new QueueEditDraftError("edit", "Could not read the saved queue edit.");
  const [delivery] = snapshot.deliveries;
  if (!delivery) throw new QueueEditDraftError("edit", "Could not read the saved queue edit.");
  const pendingSave = value.pendingSave === undefined ? undefined : decodeQueueEditRequest(value.pendingSave);
  if (
    pendingSave &&
    (pendingSave.action !== "save" || pendingSave.editId !== value.editId || pendingSave.deliveryId !== delivery.id)
  )
    throw new QueueEditDraftError("pendingSave", "Could not read the pending queue save.");
  return {
    editId: value.editId,
    initialized: value.initialized,
    delivery,
    text: value.text,
    keepAttachmentIds: value.keepAttachmentIds,
    addedAttachments,
    ...(pendingSave?.action === "save" ? { pendingSave } : {}),
  };
}

export function orderedQueue(deliveries: QueueDelivery[]): QueueDelivery[] {
  return deliveries
    .filter((item) => item.status === "queued")
    .sort(
      (a, b) =>
        (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) ||
        a.createdAt.localeCompare(b.createdAt),
    );
}

export function awaitsSteerAnswer(delivery: QueueDelivery): boolean {
  return delivery.status === "starting" && delivery.turnId !== null && delivery.sender.kind === "user";
}

export function leftQueue(deliveryId: string, { deliveries }: QueueSnapshot): boolean {
  return !deliveries.some((item) => item.id === deliveryId && item.status === "queued");
}

export function queueEditEnded(
  { delivery, pendingSave }: Pick<QueueEditDraft, "delivery" | "pendingSave">,
  snapshot: QueueSnapshot | undefined,
): boolean {
  if (snapshot?.agentId !== delivery.recipientAgentId || !leftQueue(delivery.id, snapshot)) return false;
  return !pendingSave || snapshot.deliveries.some((item) => item.id === delivery.id && item.status === "cancelled");
}

export function unsentEditText(
  { delivery, text }: Pick<QueueEditDraft, "delivery" | "text">,
  snapshot: QueueSnapshot | undefined,
): string | null {
  const hostText = snapshot?.deliveries.find((item) => item.id === delivery.id)?.text;
  return text.trim() && text !== delivery.text && text !== hostText ? text : null;
}

export function queueRowsWithHeldEdit(
  queued: QueueDelivery[],
  held: QueueDelivery | null,
  steering: QueueDelivery[],
): QueueDelivery[] {
  if (!held) return steering.length > 0 ? [...steering, ...queued] : queued;
  return [
    ...steering.filter((item) => item.id !== held.id),
    ...orderedQueue([held, ...queued.filter((item) => item.id !== held.id)]),
  ];
}

export function queueReceiptMessages(deliveries: QueueDelivery[]): ChatMessage[] {
  return [...deliveries]
    .sort(
      (a, b) =>
        (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) ||
        a.createdAt.localeCompare(b.createdAt),
    )
    .map((delivery) => ({
      kind: "message",
      id: delivery.id,
      author: delivery.sender.kind === "user" ? "user" : "agent",
      body: delivery.text,
      streaming: false,
      attachments: delivery.attachments,
    }));
}
