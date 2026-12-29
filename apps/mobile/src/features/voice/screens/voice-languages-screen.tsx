import type { MobileTranslate } from "@openbot/i18n/mobile";
import { Stack } from "expo-router";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { useState } from "react";
import { takesDictationLanguage, useActiveRecognition } from "@/features/chat/components/use-voice-dictation";
import { localeName } from "@/features/chat/model/language-names";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { SaveError } from "@/shared/components/save-error";
import { ScreenSearchField } from "@/shared/components/screen-search-field";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { Check } from "@/shared/ui/icons";
import { useCanBeAutomatic } from "../model/spoken-languages";
import { PREFERENCE_LANGUAGES, useChosenLanguages } from "../model/voice-models";
import { saveVoiceSettings } from "../model/voice-settings";

export function languageListText(codes: readonly string[], t: MobileTranslate): string {
  if (codes.length === 0) return t("mobile.settings.dictation.automatic");
  const names = codes.map((code) => localeName(code, t) ?? code);
  const [first = "", second] = names;
  if (second === undefined) return first;
  if (names.length === 2) return t("mobile.settings.voice.languages.two", { first, second });
  return t("mobile.settings.voice.languages.more", { first, second, count: names.length - 2 });
}

export function VoiceLanguagesScreen() {
  const { t } = useText();
  const ink = String(useThemeColor("foreground"));
  const canBeAutomatic = useCanBeAutomatic(takesDictationLanguage(useActiveRecognition()));
  const languages = useChosenLanguages(canBeAutomatic);
  const lastLanguageLocked = languages.length === 1 && !canBeAutomatic;
  const [search, setSearch] = useState("");
  const [error, setError] = useState<{ text: string; cause: unknown } | null>(null);
  const words = search.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const named = PREFERENCE_LANGUAGES.flatMap((code) => {
    const name = localeName(code, t);
    return name ? [{ code, name }] : [];
  }).sort((left, right) => left.name.localeCompare(right.name));
  const matches = named.filter((language) =>
    words.every((word) => `${language.name} ${language.code}`.toLocaleLowerCase().includes(word)),
  );
  const chosen = languages.flatMap((code) => matches.filter((language) => language.code === code));
  const others = matches.filter((language) => !languages.includes(language.code));
  const rest =
    languages.length > 0
      ? others
      : [...others].sort((left, right) => Number(right.code === "en") - Number(left.code === "en"));
  const toggle = (code: string) => {
    const next = languages.includes(code) ? languages.filter((language) => language !== code) : [...languages, code];
    if (next.length === 0 && !canBeAutomatic) return;
    void haptics.selection();
    setError(null);
    void saveVoiceSettings({ preferredLanguages: next.length > 0 ? next : null }).catch((cause: unknown) => {
      setError({ text: t("mobile.settings.saveFailed"), cause });
      void haptics.notification("error");
    });
  };
  const row = ({ code, name }: { code: string; name: string }) => {
    const checked = languages.includes(code);
    return (
      <SettingsRow
        key={code}
        checked={checked}
        multiple
        disclosure={false}
        disabled={checked && lastLanguageLocked}
        trailing={checked ? <Check size={18} color={ink} /> : null}
        onPress={() => toggle(code)}
      >
        <Typography.Paragraph>{name}</Typography.Paragraph>
      </SettingsRow>
    );
  };
  const placeholder = t("mobile.settings.voice.languages.search");
  return (
    <SettingsContent>
      <Stack.Screen options={{ title: t("mobile.settings.voice.languages.title") }} />
      <ScreenSearchField placeholder={placeholder} value={search} onChange={setSearch} />
      <SaveError error={error?.text ?? null} cause={error?.cause} className="px-4" />
      {languages.length === 0 ? <SettingsNote>{t("mobile.settings.voice.languages.footer")}</SettingsNote> : null}
      {chosen.length > 0 ? (
        <SettingsSection
          title={t("mobile.settings.voice.languages.chosen")}
          footer={t("mobile.settings.voice.languages.footer")}
        >
          {chosen.map(row)}
        </SettingsSection>
      ) : null}
      {rest.length > 0 ? (
        <SettingsSection title={t("mobile.settings.voice.languages.all")}>{rest.map(row)}</SettingsSection>
      ) : null}
      {matches.length === 0 ? <SettingsNote>{t("mobile.settings.voice.languages.noMatches")}</SettingsNote> : null}
    </SettingsContent>
  );
}
