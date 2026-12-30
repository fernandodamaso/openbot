import { router } from "expo-router";
import { Alert } from "react-native";
import { currentText } from "@/shared/lib/text";
import { useVoiceSettings } from "./voice-settings";

function openReplyVoices(): void {
  router.push({ pathname: "/settings/voice-models", params: { kind: "speak" } });
}

export function replyVoiceMissingText(): string {
  const modelMissing = useVoiceSettings.getState().engine === "supertonic";
  return currentText().t(
    modelMissing ? "mobile.chat.liveVoice.voiceModelMissing" : "mobile.chat.liveVoice.voiceNotReady",
  );
}

export function showReplyVoiceMissing(): void {
  const { t } = currentText();
  Alert.alert(
    t("mobile.chat.liveVoice.voiceMissingTitle"),
    replyVoiceMissingText(),
    [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("mobile.chat.composer.voiceSettings"), onPress: openReplyVoices },
    ],
    { cancelable: true },
  );
}
