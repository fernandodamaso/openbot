import { router } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { Alert, AppState } from "react-native";
import { currentText } from "@/shared/lib/text";

const key = "openbot.mobile.live-voice-language-notice.v1";

function alreadyShown(): boolean {
  try {
    return SecureStore.getItem(key) !== null;
  } catch {
    return true;
  }
}

export function offerLiveVoiceLanguage(): void {
  if (AppState.currentState !== "active" || alreadyShown()) return;
  SecureStore.setItemAsync(key, "shown").catch(() => undefined);
  const { t } = currentText();
  Alert.alert(t("mobile.chat.liveVoice.languageTitle"), t("mobile.chat.liveVoice.languageBody"), [
    { text: t("common.close"), style: "cancel" },
    { text: t("mobile.chat.liveVoice.languageAction"), onPress: () => router.push("/settings/voice-languages") },
  ]);
}
