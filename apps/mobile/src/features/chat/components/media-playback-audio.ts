import { useEffect } from "react";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import { useDictation } from "@/features/voice/model/dictation";
import { registerPhoneAudioUse, returnPhoneAudioSoon } from "@/features/voice/model/phone-audio";
import { replyReadingActive } from "@/features/voice/model/reply-voice";
import { useVoiceCall } from "@/features/voice/model/voice-call";
import { isIOS } from "@/shared/lib/platform";
import { speechRecognition } from "@/shared/lib/speech-recognition";
import { voiceDictationRunning } from "./use-voice-dictation";

let mediaPlaying = 0;
registerPhoneAudioUse(() => mediaPlaying > 0);

export function useMediaPhoneAudio(playing: boolean): void {
  useEffect(() => {
    if (!playing) return;
    mediaPlaying += 1;
    return () => {
      mediaPlaying -= 1;
      returnPhoneAudioSoon();
    };
  }, [playing]);
}

function voiceInUse(): boolean {
  return (
    voiceDictationRunning() ||
    replyReadingActive() ||
    useVoiceCall.getState().request !== null ||
    useDictation.getState().request !== null
  );
}

export function restoreMediaPlaybackAudio(): void {
  if (!isIOS || !speechRecognition || voiceInUse()) return;
  try {
    if (speechRecognition.getAudioSessionCategoryAndOptionsIOS().category !== "playAndRecord") return;
    speechRecognition.setCategoryIOS({ category: "playback", categoryOptions: [], mode: "moviePlayback" });
  } catch (error) {
    supportLog.add("warn", "app", `Media audio: playback session not restored (${supportLogValue(error)})`);
  }
}
