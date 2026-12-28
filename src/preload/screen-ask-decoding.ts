import {
  isScreenAskReplies,
  isScreenAskSnapshot,
  isScreenAskTarget,
  type ScreenAskTarget,
} from "@openbot/contracts/ipc";
import { guardedDecoder } from "@openbot/contracts/ipc-decoding";

export const decodeScreenAskSnapshot = guardedDecoder(isScreenAskSnapshot, "screen selection image");

export function decodeScreenAskTarget(value: unknown): ScreenAskTarget | null {
  return value === null ? null : decodeScreenChat(value);
}

export const decodeScreenChat = guardedDecoder(isScreenAskTarget, "screen question target");
export const decodeScreenAskReplies = guardedDecoder(isScreenAskReplies, "screen question replies");
