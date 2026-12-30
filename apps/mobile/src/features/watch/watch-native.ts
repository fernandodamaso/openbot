import {
  decodeWatchCommand,
  WATCH_PROTOCOL_VERSION,
  type WatchCommand,
  type WatchResult,
  type WatchSnapshot,
} from "@openbot/contracts/watch-protocol";
import { decodeWatchVoiceRequest, type WatchVoiceRequest, type WatchVoiceUpdate } from "@openbot/contracts/watch-voice";
import { type NativeModule, requireOptionalNativeModule } from "expo";
import { useSyncExternalStore } from "react";
import { AppRegistry } from "react-native";
import { isAndroid } from "@/shared/lib/platform";
import { endWatchWake, startWatchWake } from "./model/watch-awake";
import { revokeWatchSession, type WatchAccountCredential } from "./model/watch-pairing";
import { resetWatchPictures } from "./model/watch-pictures";

type WatchLiveState = "connecting" | "connected" | "failed" | "closed";

interface WatchLinkState {
  supported: boolean;
  paired: boolean;
  installed: boolean;
  reachable: boolean;
}

declare class WatchModule extends NativeModule<{
  onWatchCommand: (event: { id: string; command: string }) => void;
  onWatchState: (event: WatchLinkState) => void;
  onWatchVoice: (event: { message: string }) => void;
  onWatchVoiceClosed: () => void;
  onWatchLiveMessage: (event: { data: string }) => void;
  onWatchLiveState: (event: { state: WatchLiveState }) => void;
}> {
  readonly supported: boolean;
  readonly voiceSupported?: boolean;
  state(): WatchLinkState;
  updateContext(payload: string): void;
  respond(id: string, result: string): void;
  voiceReady?(): void;
  sendVoice(message: string): void;
  closeVoice(): void;
  liveOffer(): Promise<string>;
  liveAnswer(sdp: string): Promise<void>;
  liveMicrophone(enabled: boolean): void;
  liveAudible(enabled: boolean): void;
  liveLevels(): { microphone: number; reply: number };
  liveClose(): void;
}

const native = requireOptionalNativeModule<WatchModule>("OpenBotWatch");

export const watchSupported = native?.supported === true;

export const watchVoiceSupported = watchSupported && native?.voiceSupported === true;

const VOICE_TASK = "OpenBotWatchVoice";

export interface WatchVoiceHandler {
  request: (request: WatchVoiceRequest) => void;
  closed: () => void;
}

let voiceHandler: WatchVoiceHandler | null = null;
const waitingVoice: WatchVoiceRequest[] = [];
const voiceLaunchListeners = new Set<() => void>();
const voiceTaskEnds: (() => void)[] = [];

function finishVoiceTask(): void {
  for (const end of voiceTaskEnds.splice(0)) end();
}

function installWatchVoice(link: WatchModule): void {
  link.addListener("onWatchVoice", ({ message }) => {
    const request = decodeWatchVoiceRequest(message);
    if (!request) return;
    if (voiceHandler) {
      voiceHandler.request(request);
      return;
    }
    waitingVoice.push(request);
    for (const listener of voiceLaunchListeners) listener();
  });
  link.addListener("onWatchVoiceClosed", () => {
    waitingVoice.length = 0;
    voiceHandler?.closed();
    finishVoiceTask();
  });
  if (!isAndroid) return;
  AppRegistry.registerHeadlessTask(VOICE_TASK, () => () => new Promise<void>((resolve) => voiceTaskEnds.push(resolve)));
  link.voiceReady?.();
}

export function onWatchVoiceLaunch(listener: () => void): () => void {
  voiceLaunchListeners.add(listener);
  if (waitingVoice.length > 0) listener();
  return () => {
    voiceLaunchListeners.delete(listener);
  };
}

export function setWatchVoiceHandler(next: WatchVoiceHandler): () => void {
  voiceHandler = next;
  for (const request of waitingVoice.splice(0)) next.request(request);
  return () => {
    if (voiceHandler === next) voiceHandler = null;
  };
}

export function sendWatchVoice(update: WatchVoiceUpdate): void {
  native?.sendVoice(JSON.stringify(update));
}

export function endWatchVoice(): void {
  native?.closeVoice();
  finishVoiceTask();
}

interface WatchLiveListener {
  message: (data: string) => void;
  state: (state: WatchLiveState) => void;
}

function watchLiveOf(link: WatchModule) {
  return {
    listen(listener: WatchLiveListener): () => void {
      const subscriptions = [
        link.addListener("onWatchLiveMessage", ({ data }) => listener.message(data)),
        link.addListener("onWatchLiveState", ({ state }) => listener.state(state)),
      ];
      return () => {
        for (const subscription of subscriptions) subscription.remove();
      };
    },
    offer: () => link.liveOffer(),
    answer: (sdp: string) => link.liveAnswer(sdp),
    setMicrophone: (enabled: boolean) => link.liveMicrophone(enabled),
    setAudible: (enabled: boolean) => link.liveAudible(enabled),
    levels: () => link.liveLevels(),
    close: () => link.liveClose(),
  };
}

export const watchLive = native && watchVoiceSupported ? watchLiveOf(native) : null;

export type WatchCommandHandler = (command: WatchCommand) => Promise<WatchResult>;

const NO_WATCH: WatchLinkState = { supported: false, paired: false, installed: false, reachable: false };
let linkState: WatchLinkState = NO_WATCH;
const stateListeners = new Set<() => void>();
let handler: WatchCommandHandler | null = null;
const waiting: { id: string; command: string }[] = [];
const FAILED: WatchResult = { ok: false, error: "failed", message: "" };
let generation = 0;
let installed = false;

function readState(): WatchLinkState {
  if (!native) return NO_WATCH;
  try {
    return native.state();
  } catch {
    return NO_WATCH;
  }
}

function setLinkState(next: WatchLinkState) {
  if (
    next.supported === linkState.supported &&
    next.paired === linkState.paired &&
    next.installed === linkState.installed &&
    next.reachable === linkState.reachable
  )
    return;
  linkState = next;
  for (const listener of stateListeners) listener();
}

function reply(id: string, result: WatchResult) {
  native?.respond(id, JSON.stringify(result));
}

function run(id: string, text: string) {
  const command = decodeWatchCommand(text);
  if (!command || !handler) {
    reply(id, FAILED);
    return;
  }
  const execute = handler;
  const started = generation;
  startWatchWake();
  execute(command)
    .catch(() => FAILED)
    .then((result) => reply(id, started === generation ? result : FAILED))
    .finally(endWatchWake);
}

export function watchGeneration() {
  return generation;
}

export function installWatch(): void {
  if (installed || !native) return;
  installed = true;
  native.addListener("onWatchCommand", ({ id, command }) => {
    if (handler) run(id, command);
    else waiting.push({ id, command });
  });
  native.addListener("onWatchState", (next) => setLinkState(next));
  setLinkState(readState());
  if (watchVoiceSupported) installWatchVoice(native);
}

export function setWatchCommandHandler(next: WatchCommandHandler): () => void {
  handler = next;
  for (const entry of waiting.splice(0)) run(entry.id, entry.command);
  return () => {
    if (handler === next) handler = null;
  };
}

export function useWatchInstalled(): boolean {
  return useSyncExternalStore(
    (listener) => {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
    () => linkState.paired && linkState.installed,
  );
}

let sent: string | null = null;

export function sendWatchSnapshot(snapshot: WatchSnapshot, started: number): void {
  if (!native || started !== generation) return;
  const { generatedAt: _generatedAt, ...content } = snapshot;
  const key = JSON.stringify(content);
  if (key === sent) return;
  sent = key;
  native.updateContext(JSON.stringify(snapshot));
}

const watchKeys = new Map<string, string>();
const pairedSessions = new Map<string, WatchAccountCredential>();

export function rememberWatchKeys(entries: readonly { serverId: string; watchKey: string }[]): void {
  for (const { serverId, watchKey } of entries) watchKeys.set(serverId, watchKey);
}

export function knownWatchKey(serverId: string): string | undefined {
  return watchKeys.get(serverId);
}

function endWatchSession(credential: WatchAccountCredential, watchSessionId: string) {
  void revokeWatchSession(credential, watchSessionId).catch(() => undefined);
}

export function rememberWatchSession(
  credential: WatchAccountCredential,
  watchSessionId: string,
  started: number,
): void {
  if (started !== generation) {
    endWatchSession(credential, watchSessionId);
    return;
  }
  pairedSessions.set(watchSessionId, { apiUrl: credential.apiUrl, sessionToken: credential.sessionToken });
}

function forgetWatchSessions() {
  watchKeys.clear();
  const paired = [...pairedSessions];
  pairedSessions.clear();
  for (const [watchSessionId, credential] of paired) endWatchSession(credential, watchSessionId);
}

export function resetWatch(): void {
  generation += 1;
  forgetWatchSessions();
  resetWatchPictures();
  if (!native) return;
  handler = null;
  for (const entry of waiting.splice(0)) reply(entry.id, FAILED);
  sent = null;
  native.updateContext(
    JSON.stringify({
      version: WATCH_PROTOCOL_VERSION,
      state: "signedOut",
      generatedAt: Date.now(),
    } satisfies WatchSnapshot),
  );
}
