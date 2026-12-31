import { PREFERRED_VOICE_LANGUAGES_LIMIT, WHISPER_LANGUAGES, type WhisperLanguage } from "@openbot/contracts/ipc";
import { TINYASR_DEFAULT_PACK_ID, tinyAsrPackForLanguage } from "@openbot/contracts/tinyasr-models";
import { LANGUAGE_NAMES } from "@openbot/i18n";
import {
  Button,
  Dialog,
  Download,
  Heading,
  IconButton,
  Input,
  ItemGroup,
  Search,
  Switch,
  Text,
  Trash2,
  X,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createMemo, createSignal, For, Show } from "solid-js";
import { languageFlag } from "./VoiceLanguageRow";

interface VoiceLanguagesTinyAsrControls {
  downloadedPacks: readonly string[];
  downloading: boolean;
  onDownloadLanguage: (language: WhisperLanguage) => void;
  onRemoveLanguage: (language: WhisperLanguage) => void;
}

interface VoiceLanguagesDialogProps {
  chosen: readonly WhisperLanguage[];
  canBeAutomatic: boolean;
  tinyAsr?: VoiceLanguagesTinyAsrControls | undefined;
  onChange: (languages: WhisperLanguage[]) => void;
  onClose: () => void;
}

export function VoiceLanguagesDialog(props: VoiceLanguagesDialogProps) {
  const { t, format } = useText();
  const [search, setSearch] = createSignal("");
  const name = (language: WhisperLanguage) => t(LANGUAGE_NAMES[language]);
  const sorted = createMemo(() => {
    const collator = new Intl.Collator(format.locale);
    return [...WHISPER_LANGUAGES].sort((left, right) => collator.compare(name(left), name(right)));
  });
  const matching = createMemo(() => {
    const query = search().trim().toLocaleLowerCase();
    return query ? sorted().filter((language) => name(language).toLocaleLowerCase().includes(query)) : sorted();
  });
  const chosen = createMemo(() => matching().filter((language) => props.chosen.includes(language)));
  const rest = createMemo(() => {
    const languages = matching().filter((language) => !props.chosen.includes(language));
    if (search().trim() || props.chosen.length > 0 || !languages.includes("en")) return languages;
    return ["en" as const, ...languages.filter((language) => language !== "en")];
  });
  const lastLanguageLocked = () => props.chosen.length === 1 && !props.canBeAutomatic;
  const full = () => props.chosen.length >= PREFERRED_VOICE_LANGUAGES_LIMIT;
  const countLabel = () => `${format.number(props.chosen.length)} / ${format.number(PREFERRED_VOICE_LANGUAGES_LIMIT)}`;
  const toggle = (language: WhisperLanguage, on: boolean) => {
    if (on) {
      if (!props.chosen.includes(language) && !full()) props.onChange([...props.chosen, language]);
      return;
    }
    if (!lastLanguageLocked()) props.onChange(props.chosen.filter((entry) => entry !== language));
  };

  const row = (language: WhisperLanguage) => {
    const on = () => props.chosen.includes(language);
    const locked = () => (on() ? lastLanguageLocked() : full());
    const id = `voice-language-${language}`;
    const pack = tinyAsrPackForLanguage(language);
    const usesPack = () => Boolean(props.tinyAsr && pack);
    const downloaded = () => Boolean(pack && props.tinyAsr?.downloadedPacks.includes(pack.id));
    const needsDownload = () => usesPack() && !downloaded();
    const isDownloading = () => needsDownload() && Boolean(props.tinyAsr?.downloading) && on();
    const canDelete = () =>
      usesPack() && downloaded() && Boolean(pack && pack.id !== TINYASR_DEFAULT_PACK_ID) && !props.tinyAsr?.downloading;
    const downloadDisabled = () => (!on() && full()) || Boolean(props.tinyAsr?.downloading);
    const downloadLabel = () => t("settings.voice.model.downloadLabel", { name: name(language) });
    const removeLabel = () => t("server.settings.voiceModel.removeLabel", { name: name(language) });

    const hasSwitch = () => !needsDownload() || on();
    const missingPack = () => (needsDownload() ? pack : undefined);

    return (
      <div class={["voice-language-row", { "voice-language-row-locked": locked() && hasSwitch() }]}>
        <Show
          when={hasSwitch()}
          fallback={
            <div class="voice-language-row-copy">
              <span class="voice-language-flag" aria-hidden="true">
                {languageFlag(language)}
              </span>
              <span class="voice-language-name">{name(language)}</span>
              <Show when={pack}>
                {(entry) => (
                  <Text variant="caption" tone="secondary" class="voice-language-size">
                    {format.fileSize(entry().bytes)}
                  </Text>
                )}
              </Show>
            </div>
          }
        >
          <label class="voice-language-row-label" for={id} onPointerDown={(event) => event.preventDefault()}>
            <span class="voice-language-flag" aria-hidden="true">
              {languageFlag(language)}
            </span>
            <span class="voice-language-name">{name(language)}</span>
            <Show when={missingPack()}>
              {(entry) => (
                <Text variant="caption" tone="secondary" class="voice-language-size">
                  {format.fileSize(entry().bytes)}
                </Text>
              )}
            </Show>
          </label>
        </Show>
        <div class="voice-language-row-actions">
          <Show when={needsDownload()}>
            <Button
              type="button"
              variant="outline"
              size="xs"
              loading={isDownloading()}
              loadingLabel={t("settings.voice.model.downloadingShort")}
              disabled={downloadDisabled()}
              aria-label={downloadLabel()}
              onClick={() => props.tinyAsr?.onDownloadLanguage(language)}
            >
              <Download aria-hidden="true" />
              {t("common.download")}
            </Button>
          </Show>
          <Show when={canDelete()}>
            <IconButton
              variant="ghost"
              size="icon-sm"
              class="voice-language-delete"
              label={removeLabel()}
              tooltip={t("common.delete")}
              onClick={() => props.tinyAsr?.onRemoveLanguage(language)}
            >
              <Trash2 />
            </IconButton>
          </Show>
          <Show when={hasSwitch()}>
            <Switch id={id} checked={on()} disabled={locked()} onChange={(checked) => toggle(language, checked)} />
          </Show>
        </div>
      </div>
    );
  };

  return (
    <Dialog.Root open onOpenChange={(next) => !next && props.onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay class="custom-provider-backdrop">
          <Dialog.Content
            as="section"
            class="custom-provider-dialog voice-languages-dialog"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              if (event.currentTarget instanceof HTMLElement)
                event.currentTarget.querySelector<HTMLElement>("input")?.focus({ preventScroll: true });
            }}
          >
            <Dialog.Title class="sr-only">{t("settings.voice.languages.title")}</Dialog.Title>
            <header class="voice-languages-header">
              <div class="voice-languages-heading">
                <Heading as="h2" size="md">
                  {t("settings.voice.languages.title")}
                </Heading>
                <Text as="p" tone="secondary" variant="caption">
                  {t("settings.voice.languages.dialogDescription")}
                </Text>
              </div>
              <IconButton
                class="voice-languages-close"
                label={t("common.close")}
                variant="ghost"
                onClick={props.onClose}
              >
                <X />
              </IconButton>
            </header>
            <div class="voice-languages-toolbar">
              <span class="voice-languages-search">
                <Search aria-hidden="true" />
                <Input
                  type="search"
                  size="lg"
                  class="voice-languages-search-input"
                  value={search()}
                  placeholder={t("settings.voice.languages.search")}
                  aria-label={t("settings.voice.languages.search")}
                  autocomplete="off"
                  spellcheck={false}
                  onValueChange={setSearch}
                />
              </span>
            </div>
            <div class="voice-language-list">
              <Show when={chosen().length > 0}>
                <div class="voice-language-section">
                  <Text variant="caption" tone="secondary" class="voice-language-group">
                    {t("settings.voice.languages.chosen")}
                  </Text>
                  <ItemGroup class="settings-modal-card voice-language-card">
                    <For each={chosen()}>{(language) => row(language)}</For>
                  </ItemGroup>
                </div>
              </Show>
              <Show
                when={rest().length > 0}
                fallback={
                  <Show when={chosen().length === 0}>
                    <Text as="p" variant="body-sm" tone="secondary" class="voice-model-sheet-empty">
                      {t("settings.voice.languages.noMatches")}
                    </Text>
                  </Show>
                }
              >
                <div class="voice-language-section">
                  <Text variant="caption" tone="secondary" class="voice-language-group">
                    {t("settings.voice.languages.all")}
                  </Text>
                  <ItemGroup class="settings-modal-card voice-language-card">
                    <For each={rest()}>{(language) => row(language)}</For>
                  </ItemGroup>
                </div>
              </Show>
            </div>
            <footer class="voice-languages-footer">
              <Text as="p" variant="caption" tone="secondary" class="voice-languages-footer-note" aria-live="polite">
                <Show when={full()} fallback={countLabel()}>
                  {t("settings.voice.languages.limit", { limit: format.number(PREFERRED_VOICE_LANGUAGES_LIMIT) })}
                </Show>
              </Text>
              <Button type="button" size="default" onClick={props.onClose}>
                {t("common.done")}
              </Button>
            </footer>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
