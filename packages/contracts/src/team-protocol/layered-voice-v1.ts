import { isDynamicRecord, isString } from "../runtime-values";
import { adminRoute, boolean, empty, fields, identifier, list, type OptionalRouteCodec, string } from "./admin-wire";
import { isSpokenLanguages, spokenLanguageCodes } from "./gemini-live-voice-v1";

export const LAYERED_VOICE_CAPABILITY = "layered-voice-v1";

export const LAYERED_VOICE_ROUTES = {
  start: "/v1/layered-voice/start",
  ask: "/v1/layered-voice/ask",
  stop: "/v1/layered-voice/stop",
} as const;

export const LAYERED_VOICE_EVENT = "layered-voice";

export const LAYERED_VOICE_WIRE_LIMITS = {
  text: 20_000,
  unheardCalls: 50,
  reason: 4_000,
} as const;

export interface LayeredVoiceStartRequest {
  agentId: string;
  taskId?: string;
  languages?: string[];
}

export interface LayeredVoiceSessionResponse {
  sessionId: string;
}

export interface LayeredVoiceAskRequest {
  sessionId: string;
  callId: string;
  text: string;
  early?: boolean;
  overReply?: boolean;
  unheard?: string;
  unheardCallIds?: string[];
  silent?: boolean;
  recordingDraftId?: string;
}

const text = string(LAYERED_VOICE_WIRE_LIMITS.text);

export const LAYERED_VOICE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    LAYERED_VOICE_ROUTES.start,
    adminRoute(
      fields({ agentId: identifier }, { taskId: identifier, languages: spokenLanguageCodes }),
      fields({ sessionId: identifier }),
    ),
  ],
  [
    LAYERED_VOICE_ROUTES.ask,
    adminRoute(
      fields(
        { sessionId: identifier, callId: identifier, text },
        {
          early: boolean,
          overReply: boolean,
          unheard: text,
          unheardCallIds: list(identifier, LAYERED_VOICE_WIRE_LIMITS.unheardCalls),
          silent: boolean,
          recordingDraftId: identifier,
        },
      ),
      empty,
    ),
  ],
  [LAYERED_VOICE_ROUTES.stop, adminRoute(fields({ sessionId: identifier }), empty)],
]);

export function decodeLayeredVoiceStart(value: unknown): LayeredVoiceStartRequest {
  if (
    !isDynamicRecord(value) ||
    !isIdentifier(value.agentId) ||
    (value.taskId !== undefined && !isIdentifier(value.taskId)) ||
    (value.languages !== undefined && !isSpokenLanguages(value.languages))
  )
    throw new Error("Invalid layered voice start.");
  return {
    agentId: value.agentId,
    ...(value.taskId ? { taskId: value.taskId } : {}),
    ...(value.languages ? { languages: value.languages } : {}),
  };
}

export function decodeLayeredVoiceSession(value: unknown): LayeredVoiceSessionResponse {
  if (!isDynamicRecord(value) || !isIdentifier(value.sessionId)) throw new Error("Invalid layered voice session.");
  return { sessionId: value.sessionId };
}

export function decodeLayeredVoiceAsk(value: unknown): LayeredVoiceAskRequest {
  if (
    !isDynamicRecord(value) ||
    !isIdentifier(value.sessionId) ||
    !isIdentifier(value.callId) ||
    !isSpokenText(value.text) ||
    !isOptionalFlag(value.early) ||
    !isOptionalFlag(value.overReply) ||
    !isOptionalFlag(value.silent) ||
    (value.unheard !== undefined && !isSpokenText(value.unheard)) ||
    (value.unheardCallIds !== undefined && !isCallIds(value.unheardCallIds)) ||
    (value.recordingDraftId !== undefined && !isIdentifier(value.recordingDraftId))
  )
    throw new Error("Invalid layered voice request.");
  return {
    sessionId: value.sessionId,
    callId: value.callId,
    text: value.text,
    ...(value.early ? { early: true } : {}),
    ...(value.overReply ? { overReply: true } : {}),
    ...(value.silent ? { silent: true } : {}),
    ...(value.unheard ? { unheard: value.unheard } : {}),
    ...(value.unheardCallIds ? { unheardCallIds: value.unheardCallIds } : {}),
    ...(value.recordingDraftId ? { recordingDraftId: value.recordingDraftId } : {}),
  };
}

export function decodeLayeredVoiceStop(value: unknown): string {
  if (!isDynamicRecord(value) || !isIdentifier(value.sessionId)) throw new Error("Invalid layered voice stop.");
  return value.sessionId;
}

export type LayeredVoiceWireEvent =
  | {
      type: typeof LAYERED_VOICE_EVENT;
      kind: "say";
      sessionId: string;
      callId: string;
      text: string;
      last: boolean;
      onlyInSilence?: boolean;
    }
  | { type: typeof LAYERED_VOICE_EVENT; kind: "waiting"; sessionId: string; callId: string; text: string }
  | { type: typeof LAYERED_VOICE_EVENT; kind: "ignored"; sessionId: string; callId: string }
  | { type: typeof LAYERED_VOICE_EVENT; kind: "ended"; sessionId: string; error: string | null };

export function layeredVoiceWireEvent(value: unknown): LayeredVoiceWireEvent | null {
  if (!isDynamicRecord(value) || value.type !== LAYERED_VOICE_EVENT) return null;
  const { kind, sessionId, callId } = value;
  if (!isIdentifier(sessionId)) throw new Error("Invalid layered voice event.");
  if (kind === "ended") {
    const { error } = value;
    if (error !== null && !(isString(error) && error.length <= LAYERED_VOICE_WIRE_LIMITS.reason))
      throw new Error("Invalid layered voice event.");
    return { type: LAYERED_VOICE_EVENT, kind, sessionId, error };
  }
  if (!isIdentifier(callId)) throw new Error("Invalid layered voice event.");
  if (kind === "ignored") return { type: LAYERED_VOICE_EVENT, kind, sessionId, callId };
  if (!isSpokenText(value.text)) throw new Error("Invalid layered voice event.");
  if (kind === "waiting") return { type: LAYERED_VOICE_EVENT, kind, sessionId, callId, text: value.text };
  if (kind !== "say" || typeof value.last !== "boolean" || !isOptionalFlag(value.onlyInSilence))
    throw new Error("Invalid layered voice event.");
  return {
    type: LAYERED_VOICE_EVENT,
    kind,
    sessionId,
    callId,
    text: value.text,
    last: value.last,
    ...(value.onlyInSilence ? { onlyInSilence: true } : {}),
  };
}

function isIdentifier(value: unknown): value is string {
  return isString(value) && value.length > 0 && value.length <= 128;
}

function isSpokenText(value: unknown): value is string {
  return isString(value) && value.length <= LAYERED_VOICE_WIRE_LIMITS.text;
}

function isOptionalFlag(value: unknown): value is boolean | undefined {
  return value === undefined || typeof value === "boolean";
}

function isCallIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= LAYERED_VOICE_WIRE_LIMITS.unheardCalls && value.every(isIdentifier);
}
