import { loadDictationLanguage } from "@/features/settings/model/dictation-language";
import { checkRecognitionModels } from "./recognition-models";
import { supertonicModel } from "./supertonic-model";
import { loadVoiceServer } from "./voice-server";
import { loadVoiceSettings } from "./voice-settings";

let loading = false;

export function loadVoice(): void {
  if (!loading) {
    loading = true;
    void loadDictationLanguage().catch(() => undefined);
    void loadVoiceSettings().catch(() => undefined);
    void loadVoiceServer().catch(() => undefined);
  }
  supertonicModel.check();
  checkRecognitionModels();
}
