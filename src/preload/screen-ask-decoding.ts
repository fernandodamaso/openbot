import {
  isGlideWorkspace,
  isMicrophoneAccess,
  isScreenAskImage,
  isScreenAskReplies,
  isScreenAskSnapshot,
  isScreenAskTarget,
  isScreenAssistantView,
  type ScreenAskLaunch,
  type ScreenAskModeChange,
  type ScreenAskQuickLaunch,
  type ScreenAskTarget,
  type ScreenShortcutStatuses,
} from "@openbot/contracts/ipc";
import { guardedDecoder } from "@openbot/contracts/ipc-decoding";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { decodeGlobalShortcutStatus } from "./shortcut-decoding";

export function decodeScreenShortcuts(value: unknown): ScreenShortcutStatuses {
  if (!isDynamicRecord(value)) throw new Error("Invalid screen shortcut settings.");
  return {
    askScreen: decodeGlobalShortcutStatus(value.askScreen),
    screenMode: decodeGlobalShortcutStatus(value.screenMode),
  };
}

export const decodeMicrophoneAccess = guardedDecoder(isMicrophoneAccess, "microphone access");

export function decodeScreenSessionStarted(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  throw new Error("Invalid screen session state.");
}

export const decodeScreenAssistantView = guardedDecoder(isScreenAssistantView, "screen assistant view");

export const decodeScreenAskImage = guardedDecoder(isScreenAskImage, "screen area image");

function decodeQuickLaunch(value: unknown): ScreenAskQuickLaunch {
  if (isDynamicRecord(value) && value.mode === "quick" && isGlideWorkspace(value.workspace) && !("image" in value)) {
    const { topInset, workspace } = value;
    if (topInset === undefined) return { mode: "quick", workspace };
    if (typeof topInset === "number" && Number.isSafeInteger(topInset) && topInset >= 0)
      return { mode: "quick", workspace, topInset };
  }
  throw new Error("Invalid screen selection image.");
}

export function decodeScreenAskLaunch(value: unknown): ScreenAskLaunch {
  if (isScreenAskSnapshot(value) && !("mode" in value)) return value;
  return decodeQuickLaunch(value);
}

export function decodeScreenAskModeChange(value: unknown): ScreenAskModeChange {
  if (
    isDynamicRecord(value) &&
    value.mode === "closing" &&
    typeof value.id === "number" &&
    Number.isSafeInteger(value.id) &&
    value.id > 0
  )
    return { mode: "closing", id: value.id };
  if (isDynamicRecord(value) && value.mode === "talk" && typeof value.held === "boolean")
    return { mode: "talk", held: value.held };
  return decodeQuickLaunch(value);
}

export function decodeScreenAskTarget(value: unknown): ScreenAskTarget | null {
  return value === null ? null : decodeScreenChat(value);
}

export const decodeScreenChat = guardedDecoder(isScreenAskTarget, "screen question target");
export const decodeScreenAskReplies = guardedDecoder(isScreenAskReplies, "screen question replies");
