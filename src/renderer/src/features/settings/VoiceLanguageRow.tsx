import {
  AUTOMATIC_VOICE_LANGUAGE,
  type VoiceLanguage,
  WHISPER_LANGUAGES,
  type WhisperLanguage,
} from "@openbot/contracts/ipc";
import { LANGUAGE_NAMES } from "@openbot/i18n";
import {
  Button,
  ChevronRight,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createMemo, createUniqueId, For, Show } from "solid-js";

interface VoiceLanguageRowProps {
  value: VoiceLanguage | null;
  languages: readonly WhisperLanguage[] | undefined;
  allowAutomatic?: boolean | undefined;
  description: string;
  disabled: boolean;
  mount: HTMLElement | undefined;
  onChoose: (language: VoiceLanguage) => void;
}

export function languageFlag(language: VoiceLanguage): string {
  if (language === AUTOMATIC_VOICE_LANGUAGE) return "🌐";
  const region = new Intl.Locale(language === "jw" ? "jv" : language).maximize().region;
  if (region && /^[A-Z]{2}$/u.test(region))
    return String.fromCodePoint(...[...region].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65));
  return "🌐";
}

interface PreferredLanguagesRowProps {
  languages: readonly WhisperLanguage[];
  description: string;
  disabled: boolean;
  onEdit: () => void;
}

export function PreferredLanguagesRow(props: PreferredLanguagesRowProps) {
  const { t, format } = useText();
  const titleId = createUniqueId();
  const buttonId = createUniqueId();
  const flags = () =>
    props.languages.length > 0
      ? props.languages.slice(0, 3).map(languageFlag)
      : [languageFlag(AUTOMATIC_VOICE_LANGUAGE)];
  const summary = () => {
    const list = props.languages;
    if (list.length === 0) return t("settings.voice.language.automatic");
    const names = list.slice(0, 2).map((language) => t(LANGUAGE_NAMES[language]));
    const head = names.join(", ");
    return list.length > 2 ? `${head} +${format.number(list.length - 2)}` : head;
  };

  return (
    <Item data-settings-row="settings.voice.languages.title" class="settings-modal-row">
      <ItemContent>
        <ItemTitle id={titleId}>{t("settings.voice.languages.title")}</ItemTitle>
        <ItemDescription>{props.description}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button
          id={buttonId}
          class="voice-languages-trigger"
          variant="outline"
          size="sm"
          type="button"
          title={t("settings.voice.languages.edit")}
          aria-haspopup="dialog"
          aria-labelledby={`${titleId} ${buttonId}`}
          disabled={props.disabled}
          onClick={() => props.onEdit()}
        >
          <span class="voice-languages-flags" aria-hidden="true">
            <For each={flags()}>{(flag) => <span class="voice-languages-flag">{flag}</span>}</For>
          </span>
          <span class="ui-select-value">{summary()}</span>
          <span class="ui-select-trigger-icon">
            <ChevronRight aria-hidden="true" />
          </span>
        </Button>
      </ItemActions>
    </Item>
  );
}

export function VoiceLanguageRow(props: VoiceLanguageRowProps) {
  const { t, format } = useText();
  const languageName = (language: VoiceLanguage) =>
    language === AUTOMATIC_VOICE_LANGUAGE ? t("settings.voice.language.automatic") : t(LANGUAGE_NAMES[language]);
  const languageOptions = createMemo((): VoiceLanguage[] => {
    const collator = new Intl.Collator(format.locale);
    const own = props.languages;
    const languages = own ?? WHISPER_LANGUAGES;
    const names = new Map(languages.map((language) => [language, languageName(language)]));
    const sorted = [...languages].sort((left, right) =>
      collator.compare(names.get(left) ?? left, names.get(right) ?? right),
    );
    return own && !props.allowAutomatic ? sorted : [AUTOMATIC_VOICE_LANGUAGE, ...sorted];
  });
  const LanguageLabel = (labelProps: { language: VoiceLanguage | undefined }) => (
    <Show when={labelProps.language}>
      {(language) => (
        <>
          <span aria-hidden="true">{languageFlag(language())}</span> {languageName(language())}
        </>
      )}
    </Show>
  );

  return (
    <Item data-settings-row="settings.voice.language.section" class="settings-modal-row">
      <ItemContent>
        <ItemTitle>{t("settings.voice.language.section")}</ItemTitle>
        <ItemDescription>{props.description}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Select<VoiceLanguage>
          class="settings-modal-select"
          options={languageOptions()}
          value={props.value}
          onChange={(next) => next && next !== props.value && props.onChoose(next)}
          disabled={props.disabled}
          placement="bottom-end"
          itemComponent={(selectProps) => (
            <SelectItem item={selectProps.item}>
              <LanguageLabel language={selectProps.item.rawValue} />
            </SelectItem>
          )}
        >
          <SelectTrigger size="sm" aria-label={t("settings.voice.language.section")}>
            <SelectValue<VoiceLanguage>>{(state) => <LanguageLabel language={state.selectedOption()} />}</SelectValue>
          </SelectTrigger>
          <SelectContent mount={props.mount} />
        </Select>
      </ItemActions>
    </Item>
  );
}
