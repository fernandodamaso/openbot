import { useVoiceDictationAvailable } from "@/features/chat/components/use-voice-dictation";
import { replyVoiceReady } from "@/features/voice/model/reply-voice";
import { speechNative } from "@/features/voice/model/speech-native";
import { useSupertonicModel } from "@/features/voice/model/supertonic-model";
import { useVoiceServer } from "@/features/voice/model/voice-server";
import { useVoiceSettings } from "@/features/voice/model/voice-settings";

export function useBackgroundVoiceReady(): boolean | null {
  const phoneListens = useVoiceDictationAvailable() && speechNative !== null;
  const settingsReady = useVoiceSettings((state) => state.ready);
  const engine = useVoiceSettings((state) => state.engine);
  const elevenLabsReady = useVoiceSettings(() => replyVoiceReady("elevenlabs"));
  const supertonicKnown = useSupertonicModel((state) => state.phase !== "unknown");
  const supertonicReady = useSupertonicModel(() => replyVoiceReady("supertonic"));
  const voiceServerKnown = useVoiceServer((state) => state.server !== null);
  const voiceServerReady = useVoiceServer(() => replyVoiceReady("voice-server"));
  if (!settingsReady) return null;
  if (engine === "elevenlabs") return phoneListens && elevenLabsReady;
  if (engine === "voice-server") return voiceServerKnown ? phoneListens && voiceServerReady : null;
  return supertonicKnown ? phoneListens && supertonicReady : null;
}
