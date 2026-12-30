import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { hasWebRtcNativeModule } from "./live-voice-webrtc";
import { speechNative } from "./speech-native";
import { useLiveVoiceMissing, type VoiceCallMode } from "./voice-call";
import { useVoiceSettings } from "./voice-settings";

export function useLiveVoiceMode(serverId: string): Exclude<VoiceCallMode, "phone"> | null {
  const gptChosen = useVoiceSettings((state) => state.gptLive);
  const geminiChosen = useVoiceSettings((state) => state.geminiLive);
  const serverHasGpt = useMobileWorkspaceSelector((current) => current.canUseLiveVoice(serverId));
  const serverHasGemini = useMobileWorkspaceSelector((current) => current.canUseGeminiLive(serverId));
  const missing = useLiveVoiceMissing(serverId);
  if (missing) return null;
  if (gptChosen) return serverHasGpt && hasWebRtcNativeModule ? "gpt" : null;
  return geminiChosen && serverHasGemini && speechNative !== null ? "gemini" : null;
}
