import {
  type AgentDockPresentation,
  isAgentDockAction,
  isAgentDockDisplayInfoList,
  isAgentDockOffset,
  isAgentDockPresentation,
} from "@openbot/contracts/ipc";
import { guardedDecoder } from "@openbot/contracts/ipc-decoding";

export function decodeAgentDockPresentation(value: unknown): AgentDockPresentation | null {
  if (value === null) return null;
  if (!isAgentDockPresentation(value)) throw new Error("Invalid agent dock presentation.");
  return value;
}

export const decodeAgentDockAction = guardedDecoder(isAgentDockAction, "agent dock action");
export const decodeAgentDockOffset = guardedDecoder(isAgentDockOffset, "agent dock position");
export const decodeAgentDockDisplays = guardedDecoder(isAgentDockDisplayInfoList, "agent dock display list");
