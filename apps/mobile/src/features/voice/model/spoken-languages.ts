import { liveVoiceLanguages } from "@openbot/contracts/team-protocol/live-voice-v1";
import { dictationLanguageCode } from "@/features/chat/model/voice-dictation";
import { AUTOMATIC_DICTATION_LANGUAGE, useDictationLanguage } from "@/features/settings/model/dictation-language";
import { phoneLanguages } from "@/shared/lib/phone-languages";
import { useVoiceSettings } from "./voice-settings";

const chosenDictationLanguage = (usesDictationLanguage: boolean, chosen: string) =>
  usesDictationLanguage && chosen !== AUTOMATIC_DICTATION_LANGUAGE ? dictationLanguageCode(chosen) : null;

export function useCanBeAutomatic(usesDictationLanguage: boolean): boolean {
  const chosen = useDictationLanguage((state) => state.value);
  return (
    liveVoiceLanguages(chosenDictationLanguage(usesDictationLanguage, chosen), null, phoneLanguages()).length === 0
  );
}

export function spokenLanguages(usesDictationLanguage: boolean): string[] {
  return liveVoiceLanguages(
    chosenDictationLanguage(usesDictationLanguage, useDictationLanguage.getState().value),
    useVoiceSettings.getState().preferredLanguages,
    phoneLanguages(),
  );
}
