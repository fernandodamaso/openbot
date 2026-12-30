import { isDynamicRecord, isOneOf, isString } from "./runtime-values";

export const WATCH_VOICE_CAPTION_LIMIT = 400;

export const WATCH_VOICE_PHASES = ["starting", "listening", "thinking", "speaking", "offline"] as const;
export type WatchVoicePhase = (typeof WATCH_VOICE_PHASES)[number];

export const WATCH_VOICE_ENGINES = ["phone", "gpt", "gemini"] as const;
export type WatchVoiceEngine = (typeof WATCH_VOICE_ENGINES)[number];

export type WatchVoiceRequest =
  | { type: "start"; call: string; kind: "agent" | "channel"; serverId: string; id: string }
  | { type: "mute"; call: string; muted: boolean }
  | { type: "interrupt" | "sendNow" | "end"; call: string };

export type WatchVoiceUpdate =
  | {
      type: "state";
      call: string;
      phase: WatchVoicePhase;
      muted: boolean;
      engine: WatchVoiceEngine;
      label: string;
      caption: string;
      error: string | null;
    }
  | { type: "ended"; call: string; error: string | null };

const CALL_ID = /^[A-Za-z0-9-]{8,64}$/u;
const ID_LIMIT = 200;

const isId = (value: unknown): value is string => isString(value) && value.length > 0 && value.length <= ID_LIMIT;

export function decodeWatchVoiceRequest(text: string): WatchVoiceRequest | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isDynamicRecord(value)) return null;
  const { type, call } = value;
  if (!isString(call) || !CALL_ID.test(call)) return null;
  switch (type) {
    case "start": {
      const { kind, serverId, id } = value;
      return isOneOf(["agent", "channel"] as const, kind) && isId(serverId) && isId(id)
        ? { type, call, kind, serverId, id }
        : null;
    }
    case "mute":
      return typeof value.muted === "boolean" ? { type, call, muted: value.muted } : null;
    case "interrupt":
    case "sendNow":
    case "end":
      return { type, call };
    default:
      return null;
  }
}
