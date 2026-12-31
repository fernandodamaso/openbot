import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { type NativeModule, requireOptionalNativeModule } from "expo";
import { type SupportLogLevel, supportLog } from "@/features/support/model/support-log";
import { layoutPreview } from "@/shared/lib/expo-go";
import { pendingNavigation } from "@/shared/lib/pending-navigation";
import { isIOS } from "@/shared/lib/platform";
import { resetShortcutAgent } from "./model/shortcut-agent";
import type { ShortcutOpenTarget } from "./model/shortcut-target";

export type ShortcutSendAnswer = "sent" | "failed" | "unconfirmed" | "declined";
export type ShortcutVoiceAnswer =
  | "started"
  | "declined"
  | "no-voice"
  | "not-ready"
  | "view-only"
  | "not-listening"
  | "stopped"
  | "not-running"
  | "in-call"
  | "no-handler";

const VOICE_HANDLER_WAIT_MS = 4_000;

export interface ShortcutSendRequest {
  serverId: string;
  agentId: string;
  text: string;
  clientMessageId: string;
}

export interface ShortcutVoiceRequest {
  serverId: string;
  agentId: string;
}

export interface ShortcutDictationRequest extends ShortcutVoiceRequest {
  name: string | null;
  finish: boolean;
  background: boolean;
}

type ShortcutRequest =
  | { kind: "send"; send: ShortcutSendRequest }
  | { kind: "voice"; voice: ShortcutVoiceRequest }
  | { kind: "dictation"; dictation: ShortcutDictationRequest };

type ShortcutSendHandler = (request: ShortcutSendRequest) => Promise<ShortcutSendAnswer>;
type ShortcutVoiceHandler = (request: ShortcutVoiceRequest) => Promise<ShortcutVoiceAnswer>;
type ShortcutDictationHandler = (request: ShortcutDictationRequest) => Promise<ShortcutVoiceAnswer>;

declare class ShortcutsModule extends NativeModule<{
  onShortcutOpen: (event: { payload: string }) => void;
  onShortcutSend: (event: { id: string; payload: string }) => void;
}> {
  readonly supported: boolean;
  listenForSends(listening: boolean): void;
  answerSend(id: string, outcome: ShortcutSendAnswer | ShortcutVoiceAnswer): void;
  log(message: string): void;
  releaseMicrophoneHold(): void;
  protectedDataAvailable(): Promise<boolean>;
}

const native = requireOptionalNativeModule<ShortcutsModule>("OpenBotShortcuts");

export const shortcutsSupported = native?.supported === true;
export const shortcutsShown = shortcutsSupported || (layoutPreview && isIOS);

export function logShortcutVoice(message: string, level: SupportLogLevel = "info"): void {
  native?.log(message);
  supportLog.add(level, "app", message);
}

function logVoiceLaunch(payload: string): void {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return;
  }
  if (!isDynamicRecord(value)) return;
  const activity = isString(value.activity) ? value.activity : "unknown";
  const microphone = isString(value.microphone) ? value.microphone : "unknown";
  const level = activity === "started" && microphone === "started" ? "info" : "warn";
  logShortcutVoice(`Shortcut voice launch: Live Activity ${activity}, microphone ${microphone}`, level);
}

export function releaseShortcutMicrophoneHold(): void {
  native?.releaseMicrophoneHold();
}

export function shortcutDataReadable(): Promise<boolean> {
  if (!native) return Promise.resolve(false);
  return native.protectedDataAvailable().catch(() => false);
}

export async function phoneDataLocked(): Promise<boolean> {
  try {
    return (await native?.protectedDataAvailable?.()) === false;
  } catch {
    return false;
  }
}

let voiceRequested = false;
const voiceRequestListeners = new Set<() => void>();

function noteVoiceRequest(): void {
  voiceRequested = true;
  for (const listener of voiceRequestListeners) listener();
}

export function onShortcutVoiceRequest(listener: () => void): () => void {
  voiceRequestListeners.add(listener);
  if (voiceRequested) listener();
  return () => {
    voiceRequestListeners.delete(listener);
  };
}

interface DictationPayload {
  agentId?: unknown;
  serverId?: unknown;
  name?: unknown;
  action?: unknown;
  activity?: unknown;
}

function decodeDictation(value: DictationPayload): ShortcutDictationRequest | null {
  if (!isString(value.agentId) || !isString(value.serverId)) return null;
  return {
    agentId: value.agentId,
    serverId: value.serverId,
    name: isString(value.name) ? value.name : null,
    finish: value.action === "finish",
    background: value.activity === "started",
  };
}

function decodeOpenTarget(payload: string): ShortcutOpenTarget | null {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!isDynamicRecord(value)) return null;
  if (value.screen === "chat" && isString(value.agentId)) {
    const serverId = isString(value.serverId) ? value.serverId : null;
    const draft = serverId !== null && isString(value.text) && value.text ? { serverId, text: value.text } : null;
    return { screen: "chat", agentId: value.agentId, serverId, draft };
  }
  if (value.screen === "voice" && isString(value.agentId) && isString(value.serverId))
    return {
      screen: "voice",
      agentId: value.agentId,
      serverId: value.serverId,
      background: value.activity === "started",
    };
  const dictation = value.screen === "dictation" ? decodeDictation(value) : null;
  if (dictation) return { screen: "dictation", ...dictation };
  return { screen: value.screen === "settings" ? "settings" : "home" };
}

function decodeRequest(payload: string): ShortcutRequest | null {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!isDynamicRecord(value)) return null;
  const { serverId, agentId, text, clientMessageId } = value;
  if (!isString(serverId) || !isString(agentId)) return null;
  if (value.kind === "voice") return { kind: "voice", voice: { serverId, agentId } };
  if (value.kind === "dictation") {
    const dictation = decodeDictation(value);
    return dictation && { kind: "dictation", dictation };
  }
  if (!isString(text) || !isString(clientMessageId)) return null;
  return { kind: "send", send: { serverId, agentId, text, clientMessageId } };
}

function handlerSlot<Handler>() {
  let current: Handler | null = null;
  const waits = new Set<(handler: Handler) => void>();
  return {
    set(handler: Handler): () => void {
      current = handler;
      for (const wait of [...waits]) wait(handler);
      return () => {
        if (current === handler) current = null;
      };
    },
    next(): Promise<Handler | null> {
      if (current) return Promise.resolve(current);
      return new Promise((resolve) => {
        const settle = (handler: Handler | null) => {
          clearTimeout(timer);
          waits.delete(settle);
          resolve(handler);
        };
        const timer = setTimeout(() => settle(null), VOICE_HANDLER_WAIT_MS);
        waits.add(settle);
      });
    },
  };
}

const voiceHandlers = handlerSlot<ShortcutVoiceHandler>();
const dictationHandlers = handlerSlot<ShortcutDictationHandler>();
export const setShortcutVoiceHandler = voiceHandlers.set;
export const setShortcutDictationHandler = dictationHandlers.set;

function answerVoice<Request>(
  request: Request,
  next: () => Promise<((request: Request) => Promise<ShortcutVoiceAnswer>) | null>,
): Promise<ShortcutVoiceAnswer> {
  noteVoiceRequest();
  return next()
    .then((handler): Promise<ShortcutVoiceAnswer> | ShortcutVoiceAnswer => {
      if (handler) return handler(request);
      logShortcutVoice("Shortcut voice answer: no-handler", "warn");
      return "no-handler";
    })
    .catch((): "declined" => "declined");
}

function answerRequest(
  request: ShortcutRequest | null,
  send: ShortcutSendHandler,
): Promise<ShortcutSendAnswer | ShortcutVoiceAnswer> {
  if (!request) return Promise.resolve("declined");
  if (request.kind === "send") return send(request.send).catch((): "unconfirmed" => "unconfirmed");
  if (request.kind === "dictation") return answerVoice(request.dictation, dictationHandlers.next);
  return answerVoice(request.voice, voiceHandlers.next);
}

let listening = false;
const opener = pendingNavigation<ShortcutOpenTarget>();

export function installShortcuts(): void {
  if (listening || !native) return;
  listening = true;
  native.addListener("onShortcutOpen", ({ payload }) => {
    const target = decodeOpenTarget(payload);
    if (target?.screen === "voice" || target?.screen === "dictation") {
      if (target.background) logVoiceLaunch(payload);
      noteVoiceRequest();
    }
    opener.receive(target);
  });
}

export function setShortcutNavigator(open: (target: ShortcutOpenTarget) => void): () => void {
  return opener.setNavigator(open);
}

export function resetShortcuts(): void {
  opener.reset();
  resetShortcutAgent();
}

export function handleShortcutSends(send: ShortcutSendHandler): () => void {
  if (!native) return () => undefined;
  const module = native;
  const subscription = module.addListener("onShortcutSend", ({ id, payload }) => {
    void answerRequest(decodeRequest(payload), send).then((outcome) => module.answerSend(id, outcome));
  });
  module.listenForSends(true);
  return () => {
    module.listenForSends(false);
    subscription.remove();
  };
}
