import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import { isIOS } from "@/shared/lib/platform";
import { speechRecognition } from "@/shared/lib/speech-recognition";
import { speechNative } from "./speech-native";

const RETURN_DELAY_MS = 1_000;

const uses = new Set<() => boolean>();
let returnTimer: ReturnType<typeof setTimeout> | null = null;

export function registerPhoneAudioUse(inUse: () => boolean): void {
  uses.add(inUse);
}

function phoneAudioInUse(): boolean {
  return returnTimer !== null || [...uses].some((inUse) => inUse());
}

async function returnPhoneAudio(): Promise<void> {
  if (phoneAudioInUse()) return;
  try {
    await speechNative?.stopIdlePlayback?.();
    if (phoneAudioInUse()) return;
    speechRecognition?.setAudioSessionActiveIOS(false, { notifyOthersOnDeactivation: true });
  } catch (error) {
    supportLog.add("warn", "app", `Phone audio: not returned to other apps (${supportLogValue(error)})`);
  }
}

export function returnPhoneAudioSoon(): void {
  if (!isIOS || !speechRecognition) return;
  if (returnTimer) clearTimeout(returnTimer);
  returnTimer = setTimeout(() => {
    returnTimer = null;
    void returnPhoneAudio();
  }, RETURN_DELAY_MS);
}
