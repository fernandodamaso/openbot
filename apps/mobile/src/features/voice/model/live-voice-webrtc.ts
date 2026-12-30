import { NativeEventEmitter, NativeModules } from "react-native";
import { keepFilePacketsAsText } from "@/features/workspace/model/file-packets";

export type LiveVoiceWebRtcModule = typeof import("react-native-webrtc");

export const hasWebRtcNativeModule = Boolean(NativeModules.WebRTCModule);

let loaded: LiveVoiceWebRtcModule | null | undefined;
const loadListeners = new Set<() => void>();

export function onLiveVoiceWebRtcLoaded(listener: () => void): () => void {
  if (loaded) {
    listener();
    return () => undefined;
  }
  loadListeners.add(listener);
  return () => {
    loadListeners.delete(listener);
  };
}

export function getLiveVoiceWebRtc(): LiveVoiceWebRtcModule | null {
  if (loaded !== undefined) return loaded;
  if (!NativeModules.WebRTCModule) {
    loaded = null;
    return null;
  }
  new NativeEventEmitter(NativeModules.WebRTCModule).addListener("dataChannelReceiveMessage", keepFilePacketsAsText);
  loaded = require("react-native-webrtc");
  if (loaded) {
    for (const listener of [...loadListeners]) listener();
    loadListeners.clear();
  }
  return loaded ?? null;
}
