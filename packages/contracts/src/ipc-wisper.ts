import { type GlideTalkKey, isGlideTalkKey } from "./ipc-screen-ask";
import { type DynamicRecord, isBoolean, isDynamicRecord, isOneOf } from "./runtime-values";

export const WISPER_MODES = ["hold", "toggle"] as const;
export type WisperMode = (typeof WISPER_MODES)[number];

export const WISPER_OVERLAY_STYLES = ["full", "minimal"] as const;
export type WisperOverlayStyle = (typeof WISPER_OVERLAY_STYLES)[number];

export const WISPER_IDLE_BEHAVIORS = ["hide", "ambient"] as const;
export type WisperIdleBehavior = (typeof WISPER_IDLE_BEHAVIORS)[number];

export const WISPER_DONE_HOLD_MS = [500, 1500, 2000, 3500] as const;
export type WisperDoneHoldMs = (typeof WISPER_DONE_HOLD_MS)[number];

export const WISPER_PASTE_ERRORS = ["permission", "empty", "failed"] as const;
export type WisperPasteError = (typeof WISPER_PASTE_ERRORS)[number];

export const WISPER_TEXT_LIMIT = 100_000;
export const WISPER_MICROPHONE_ID_LIMIT = 512;

export const WISPER_OVERLAY_BOUNDS = {
  width: 360,
  height: 120,
  bottomMargin: 0,
} as const;

export interface WisperPreferences {
  enabled: boolean;
  mode: WisperMode;
  overlayStyle: WisperOverlayStyle;
  idleBehavior: WisperIdleBehavior;
  doneHoldMs: WisperDoneHoldMs;
  keepMicWarm: boolean;
  microphoneId: string | null;
  pressEnter: boolean;
  keepInClipboard: boolean;
}

export const DEFAULT_WISPER_PREFERENCES: WisperPreferences = {
  enabled: false,
  mode: "hold",
  overlayStyle: "full",
  idleBehavior: "hide",
  doneHoldMs: 1500,
  keepMicWarm: true,
  microphoneId: null,
  pressEnter: false,
  keepInClipboard: false,
};

function isWisperMicrophoneId(value: unknown): value is string | null {
  return (
    value === null || (typeof value === "string" && value.length > 0 && value.length <= WISPER_MICROPHONE_ID_LIMIT)
  );
}

function hasCommonWisperOptions(value: DynamicRecord): boolean {
  return (
    isOneOf(WISPER_MODES, value.mode) &&
    isOneOf(WISPER_OVERLAY_STYLES, value.overlayStyle) &&
    isOneOf(WISPER_IDLE_BEHAVIORS, value.idleBehavior) &&
    isOneOf(WISPER_DONE_HOLD_MS, value.doneHoldMs) &&
    isBoolean(value.keepMicWarm) &&
    isWisperMicrophoneId(value.microphoneId) &&
    isBoolean(value.pressEnter) &&
    isBoolean(value.keepInClipboard)
  );
}

export function isWisperPreferences(value: unknown): value is WisperPreferences {
  return (
    isDynamicRecord(value) &&
    Object.keys(value).length === 9 &&
    isBoolean(value.enabled) &&
    hasCommonWisperOptions(value)
  );
}

export type WisperConfiguration = Omit<WisperPreferences, "enabled"> & {
  talkKey: GlideTalkKey;
};

export function isWisperConfiguration(value: unknown): value is WisperConfiguration {
  return (
    isDynamicRecord(value) &&
    Object.keys(value).length === 9 &&
    isGlideTalkKey(value.talkKey) &&
    hasCommonWisperOptions(value)
  );
}

export function isWisperSessionId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export const WISPER_DISMISS_OUTCOMES = ["empty", "failed"] as const;
export type WisperDismissOutcome = (typeof WISPER_DISMISS_OUTCOMES)[number];

export type WisperDismissInput = number | { readonly id: number; readonly outcome?: WisperDismissOutcome };

export function isWisperDismissInput(value: unknown): value is WisperDismissInput {
  if (isWisperSessionId(value)) return true;
  if (!isDynamicRecord(value) || !isWisperSessionId(value.id)) return false;
  const keys = Object.keys(value);
  if (keys.length === 1) return true;
  return keys.length === 2 && isOneOf(WISPER_DISMISS_OUTCOMES, value.outcome);
}

export type WisperStateEvent =
  | {
      kind: "config";
      overlayStyle: WisperOverlayStyle;
      idleBehavior: WisperIdleBehavior;
      doneHoldMs: WisperDoneHoldMs;
      keepMicWarm: boolean;
      microphoneId: string | null;
      bottomInset?: number;
    }
  | { kind: "start"; id: number; overlayStyle: WisperOverlayStyle; mode: WisperMode; bottomInset?: number }
  | { kind: "stop"; id: number }
  | { kind: "cancel"; id: number }
  | { kind: "suspend"; suspended: boolean };

function hasValidOptionalInset(value: DynamicRecord, baseKeys: number): boolean {
  const hasInset = Object.hasOwn(value, "bottomInset");
  if (Object.keys(value).length !== (hasInset ? baseKeys + 1 : baseKeys)) return false;
  if (!hasInset) return true;
  return typeof value.bottomInset === "number" && Number.isSafeInteger(value.bottomInset) && value.bottomInset >= 0;
}

export function isWisperStateEvent(value: unknown): value is WisperStateEvent {
  if (!isDynamicRecord(value) || typeof value.kind !== "string") return false;
  if (value.kind === "config") {
    return (
      hasValidOptionalInset(value, 6) &&
      isOneOf(WISPER_OVERLAY_STYLES, value.overlayStyle) &&
      isOneOf(WISPER_IDLE_BEHAVIORS, value.idleBehavior) &&
      isOneOf(WISPER_DONE_HOLD_MS, value.doneHoldMs) &&
      isBoolean(value.keepMicWarm) &&
      isWisperMicrophoneId(value.microphoneId)
    );
  }
  if (value.kind === "start") {
    return (
      hasValidOptionalInset(value, 4) &&
      isWisperSessionId(value.id) &&
      isOneOf(WISPER_OVERLAY_STYLES, value.overlayStyle) &&
      isOneOf(WISPER_MODES, value.mode)
    );
  }
  if (value.kind === "stop" || value.kind === "cancel") {
    return Object.keys(value).length === 2 && isWisperSessionId(value.id);
  }
  if (value.kind === "suspend") {
    return Object.keys(value).length === 2 && isBoolean(value.suspended);
  }
  return false;
}

export interface WisperPasteInput {
  id: number;
  text: string;
}

export function isWisperPasteInput(value: unknown): value is WisperPasteInput {
  return (
    isDynamicRecord(value) &&
    Object.keys(value).length === 2 &&
    isWisperSessionId(value.id) &&
    typeof value.text === "string" &&
    value.text.length <= WISPER_TEXT_LIMIT
  );
}

export type WisperPasteResult = { ok: true } | { ok: false; reason: WisperPasteError };

export function isWisperPasteResult(value: unknown): value is WisperPasteResult {
  if (!isDynamicRecord(value) || !isBoolean(value.ok)) return false;
  if (value.ok) return Object.keys(value).length === 1;
  return Object.keys(value).length === 2 && isOneOf(WISPER_PASTE_ERRORS, value.reason);
}
