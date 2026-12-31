import type { SharedValue } from "react-native-reanimated";
import { create } from "zustand";
import { outboxChatKey } from "@/features/chat/model/outbox";
import type { DictationEnd, DictationPhase } from "@/features/chat/model/voice-dictation";
import { registerPhoneAudioUse, returnPhoneAudioSoon } from "./phone-audio";
import { useVoiceCall, type VoiceCallDisplay, type VoiceCallTarget, voiceCallRunsInBackground } from "./voice-call";

export type DictationSource = "composer" | "shortcut";
export type DictationStage = "recording" | "finishing" | "sending" | "sent" | "waiting" | "failed" | "kept" | "empty";
export type DictationStart = "listening" | "unavailable" | "view-only" | "not-ready" | "stopped";

export interface DictationRequest {
  id: string;
  key: string;
  target: VoiceCallTarget;
  source: DictationSource;
  name: string | null;
  startedAt: number;
  onStart: ((result: DictationStart) => void) | null;
}

export interface RunningDictation {
  stage: DictationStage;
  phase: DictationPhase;
  muted: boolean;
  level: SharedValue<number>;
  toggleMute: () => void;
  cancel: () => void;
  send: () => void;
  keep: () => Promise<DictationEnd>;
  finishDraft: () => Promise<string | null>;
}

interface DictationState {
  request: DictationRequest | null;
  queued: DictationRequest | null;
  live: RunningDictation | null;
  display: VoiceCallDisplay | null;
  sendWanted: boolean;
}

const IDLE: DictationState = { request: null, queued: null, live: null, display: null, sendWanted: false };

export const useDictation = create<DictationState>(() => IDLE);
registerPhoneAudioUse(() => useDictation.getState().request !== null);

let sequence = 0;

export function dictationRecords({ request, live }: Pick<DictationState, "request" | "live">): boolean {
  return request !== null && (live === null || live.stage === "recording" || live.stage === "finishing");
}

export function beginDictation(
  target: VoiceCallTarget,
  source: DictationSource,
  options: { name?: string | null; onStart?: (result: DictationStart) => void } = {},
): boolean {
  if (useVoiceCall.getState().request) return false;
  sequence += 1;
  const startedAt = Date.now();
  const request: DictationRequest = {
    id: `${startedAt.toString(36)}-${sequence}`,
    key: outboxChatKey(target),
    target: { kind: target.kind, serverId: target.serverId, id: target.id },
    source,
    name: options.name ?? null,
    startedAt,
    onStart: options.onStart ?? null,
  };
  const current = useDictation.getState();
  if (!current.request) {
    useDictation.setState({ ...IDLE, request });
    return true;
  }
  current.queued?.onStart?.("stopped");
  if (dictationRecords(current)) {
    useDictation.setState({ queued: request });
  } else {
    useDictation.setState({ ...IDLE, request });
  }
  return true;
}

export function sendDictation(): boolean {
  if (!dictationRecords(useDictation.getState())) return false;
  useDictation.setState({ sendWanted: true });
  return true;
}

export function publishDictation(id: string, live: RunningDictation): void {
  if (useDictation.getState().request?.id === id) useDictation.setState({ live });
}

export function publishDictationDisplay(id: string, display: VoiceCallDisplay): void {
  if (useDictation.getState().request?.id === id) useDictation.setState({ display });
}

export function closeDictation(id?: string): void {
  const { request, queued } = useDictation.getState();
  if (!request || (id !== undefined && request.id !== id)) return;
  const next = id !== undefined && !useVoiceCall.getState().request ? queued : null;
  if (!next) queued?.onStart?.("stopped");
  useDictation.setState({ ...IDLE, request: next });
  if (!next) returnPhoneAudioSoon();
}

export type ComposerSendAnswer = "sending" | "blocked" | "absent";

const composerSenders = new Map<string, () => ComposerSendAnswer>();

export function registerDictationSender(key: string, send: () => ComposerSendAnswer): () => void {
  composerSenders.set(key, send);
  return () => {
    if (composerSenders.get(key) === send) composerSenders.delete(key);
  };
}

export function sendFromComposer(key: string): ComposerSendAnswer {
  return composerSenders.get(key)?.() ?? "absent";
}

export function useBackgroundDictationServerId(): string | null {
  return useDictation((state) => (voiceCallRunsInBackground ? (state.request?.target.serverId ?? null) : null));
}
