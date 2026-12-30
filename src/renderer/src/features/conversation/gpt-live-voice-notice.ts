const STORAGE_KEY = "openbot:gpt-live-voice-notice";

export function claimGptLiveVoiceNotice(): boolean {
  try {
    if (window.localStorage.getItem(STORAGE_KEY) !== null) return false;
    window.localStorage.setItem(STORAGE_KEY, "shown");
    return true;
  } catch {
    return false;
  }
}
