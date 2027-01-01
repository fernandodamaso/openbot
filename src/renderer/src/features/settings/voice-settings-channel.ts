const CHANNEL = "openbot:voice-settings";
const DICTATION_CHANNEL = "openbot:voice-dictation-completed";

export function announceVoiceSettings(): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(null);
  channel.close();
}

export function onVoiceSettingsAnnounced(listener: () => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener("message", listener);
  return () => channel.close();
}

export function announceDictationCompleted(): void {
  const channel = new BroadcastChannel(DICTATION_CHANNEL);
  channel.postMessage(null);
  channel.close();
}

export function onDictationCompleted(listener: () => void): () => void {
  const channel = new BroadcastChannel(DICTATION_CHANNEL);
  channel.addEventListener("message", listener);
  return () => channel.close();
}
