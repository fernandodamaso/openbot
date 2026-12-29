import { isDynamicRecord, isString } from "../runtime-values";

export const SPOKEN_REPLY_EVENT = "spoken-reply";
const TEXT_LIMIT = 100_000;

export interface SpokenReplyEvent {
  type: typeof SPOKEN_REPLY_EVENT;
  agentId: string;
  threadId: string;
  turnId: string;
  part: number;
  offset: number;
  text: string;
  ended: boolean;
}

const isIdentifier = (value: unknown): value is string => isString(value) && value.length > 0 && value.length <= 256;
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export function sharedLength(left: string, right: string): number {
  const length = Math.min(left.length, right.length);
  let index = 0;
  while (index < length && left[index] === right[index]) index += 1;
  return index;
}

export function spokenReplyEvent(value: unknown): SpokenReplyEvent | null {
  if (!isDynamicRecord(value) || value.type !== SPOKEN_REPLY_EVENT) return null;
  const { agentId, threadId, turnId, part, offset, text, ended } = value;
  if (
    !isIdentifier(agentId) ||
    !isIdentifier(threadId) ||
    !isIdentifier(turnId) ||
    !isCount(part) ||
    !isCount(offset) ||
    !isString(text) ||
    text.length > TEXT_LIMIT ||
    typeof ended !== "boolean"
  )
    throw new Error("Invalid spoken reply event.");
  return { type: SPOKEN_REPLY_EVENT, agentId, threadId, turnId, part, offset, text, ended };
}
