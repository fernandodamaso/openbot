import { isBoolean, isDynamicRecord, isString } from "./runtime-values";
import { ATTENTION_QUEUE_ITEM_ID_LIMIT, type AttentionQueueItem } from "./team-protocol/attention-queue-v1";

const REQUEST_KINDS = { question: "prompt", approval: "approval", takeover: "takeover" } as const;

export type OpenRequestKind = keyof typeof REQUEST_KINDS;

export interface OpenRequestTime {
  id: string;
  askedAt: string;
  chatOnly?: boolean;
}

export function openRequestId(kind: OpenRequestKind, agentId: string, requestId: string | number): string {
  return `${REQUEST_KINDS[kind]}:${agentId}:${requestId}`;
}

export function openRequestTimes(
  items: readonly Pick<AttentionQueueItem, "id" | "kind" | "updatedAt" | "askedAt" | "chatOnly">[],
): OpenRequestTime[] {
  return items.flatMap(({ id, kind, updatedAt, askedAt, chatOnly }) => {
    const time = askedAt ?? updatedAt;
    if (!Object.hasOwn(REQUEST_KINDS, kind) || time === null) return [];
    const needsChat = kind === "question" && (chatOnly === true || askedAt === undefined);
    return [{ id, askedAt: time, ...(needsChat ? { chatOnly: true } : {}) }];
  });
}

function isOpenRequestTime(value: unknown): value is OpenRequestTime {
  return (
    isDynamicRecord(value) &&
    isString(value.id) &&
    value.id.length > 0 &&
    value.id.length <= ATTENTION_QUEUE_ITEM_ID_LIMIT &&
    isString(value.askedAt) &&
    !Number.isNaN(Date.parse(value.askedAt)) &&
    (value.chatOnly === undefined || isBoolean(value.chatOnly))
  );
}

export function decodeOpenRequestTimes(value: unknown): OpenRequestTime[] {
  if (!Array.isArray(value)) throw new Error("Invalid open request times.");
  return value.filter(isOpenRequestTime);
}
