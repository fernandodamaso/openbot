import {
  type AppInfo,
  isLocalVoiceModelId,
  type MacPermissionId,
  type VoiceModelId,
  WISPER_DONE_HOLD_MS,
  WISPER_IDLE_BEHAVIORS,
  WISPER_MODES,
  WISPER_OVERLAY_STYLES,
  type WisperDoneHoldMs,
  type WisperIdleBehavior,
  type WisperMode,
  type WisperOverlayStyle,
} from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import {
  Button,
  ChevronsUpDown,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  SettingsSection,
  SwitchField,
} from "@openbot/ui";
import { shortcutText } from "@openbot/ui/features/settings/keyboard-shortcuts";
import { TalkKeyRecorder } from "@openbot/ui/features/settings/TalkKeyRecorder";
import { useText } from "@openbot/ui/text";
import { prefersReducedMotion } from "@openbot/ui/utils";
import type { JSX } from "@solidjs/web";
import { createSignal, createUniqueId, onSettled, Show } from "solid-js";
import { defaultScopeTalkKey, setVoiceTalkKey, useVoiceTalkKey } from "../conversation/voice-talk-key";
import { wisperShortcutStatus } from "../wisper/WisperHost";
import { type WisperDoneStyle, WisperPill, type WisperPillHandle, type WisperPillPhase } from "../wisper/WisperPill";
import {
  changeWisperPreferences,
  setWisperRecordingTalkKey,
  wisperPreferences,
  wisperRecordingTalkKey,
} from "../wisper/wisper-preference";
import type { SettingsVoiceStore } from "./settings-voice-store";
import { VoiceLanguagesDialog } from "./VoiceLanguagesDialog";
import { VoiceModelSheet } from "./VoiceModelPicker";
import { modelFullName } from "./voice-model-catalog";
import { MacVoicePermissions, SettingsSelect, useListenModelState } from "./voice-settings-shared";

const MODE_CHOICES: string[] = [...WISPER_MODES];
const TOGGLE_ONLY_CHOICES: string[] = ["toggle"];
const STYLE_CHOICES: string[] = [...WISPER_OVERLAY_STYLES];
const IDLE_CHOICES: string[] = [...WISPER_IDLE_BEHAVIORS];
const DONE_HOLD_CHOICES: string[] = WISPER_DONE_HOLD_MS.map(String);
const WISPER_MAC_PERMISSIONS: readonly MacPermissionId[] = ["accessibility"];

const MODE_LABEL = {
  hold: "settings.wisper.mode.hold",
  toggle: "settings.wisper.mode.toggle",
} as const satisfies Record<WisperMode, AppTextKey>;

const STYLE_LABEL = {
  full: "settings.wisper.overlayStyle.full",
  minimal: "settings.wisper.overlayStyle.minimal",
} as const satisfies Record<WisperOverlayStyle, AppTextKey>;

const IDLE_LABEL = {
  ambient: "settings.wisper.idleBehavior.ambient",
  hide: "settings.wisper.idleBehavior.hide",
} as const satisfies Record<WisperIdleBehavior, AppTextKey>;

function wisperMode(value: string): WisperMode {
  return WISPER_MODES.find((candidate) => candidate === value) ?? "hold";
}

function wisperOverlayStyle(value: string): WisperOverlayStyle {
  return WISPER_OVERLAY_STYLES.find((candidate) => candidate === value) ?? "full";
}

function wisperIdleBehavior(value: string): WisperIdleBehavior {
  return WISPER_IDLE_BEHAVIORS.find((candidate) => candidate === value) ?? "hide";
}

function wisperDoneHoldMs(value: string): WisperDoneHoldMs {
  const numeric = Number(value);
  return WISPER_DONE_HOLD_MS.find((candidate) => candidate === numeric) ?? 1500;
}

function WisperOverlayPreview(props: { overlayStyle: WisperOverlayStyle }): JSX.Element {
  const { t } = useText();
  let handle: WisperPillHandle | undefined;
  const [phase, setPhase] = createSignal<WisperPillPhase>("recording");
  const [taps, setTaps] = createSignal(0);
  const [barrelRoll, setBarrelRoll] = createSignal(false);
  const [doneStyle, setDoneStyle] = createSignal<WisperDoneStyle>("normal");

  function cyclePreview(): void {
    const nextTaps = taps() + 1;
    setTaps(nextTaps);
    if (nextTaps >= 5) {
      setTaps(0);
      setPhase("done");
      setDoneStyle("fast");
      setBarrelRoll(false);
      requestAnimationFrame(() => setBarrelRoll(true));
      return;
    }
    setDoneStyle("normal");
    setBarrelRoll(false);
    setPhase((prev) => (prev === "recording" ? "transcribing" : prev === "transcribing" ? "done" : "recording"));
  }

  onSettled(() => {
    if (prefersReducedMotion()) {
      handle?.sample({ level: 0.45 });
      return;
    }
    let frame: number | undefined;
    let time = 0;
    const bands = new Float32Array(9);
    const step = () => {
      frame = requestAnimationFrame(step);
      time += 0.045;
      const speechEnvelope = 0.2 + 0.52 * Math.max(0, Math.sin(time * 1.15) * 0.7 + Math.sin(time * 2.7) * 0.3);
      for (let index = 0; index < bands.length; index += 1) {
        bands[index] = Math.max(
          0.05,
          Math.min(0.9, speechEnvelope * (0.65 + 0.35 * Math.sin(time * 2.4 - index * 0.65))),
        );
      }
      handle?.sample({ level: speechEnvelope, bands });
    };
    frame = requestAnimationFrame(step);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  });

  return (
    <div class="settings-wisper-preview">
      <Button
        variant="ghost"
        class="settings-wisper-preview-trigger"
        aria-label={t("settings.wisper.overlayStyle.title")}
        onClick={cyclePreview}
      >
        <WisperPill
          phase={phase()}
          overlayStyle={props.overlayStyle}
          elapsedSeconds={2.4}
          wpm={doneStyle() === "fast" ? 212 : 142}
          doneStyle={doneStyle()}
          barrelRoll={barrelRoll()}
          preview
          onHandle={(next) => {
            handle = next;
          }}
        />
      </Button>
    </div>
  );
}

function WisperModelSection(props: { store: SettingsVoiceStore }): JSX.Element {
  const { t, format } = useText();
  const modelTitleId = createUniqueId();
  const modelButtonId = createUniqueId();
  const [panel, setPanel] = createSignal<"models" | "languages" | null>(null);

  const { settings, preferredLanguages, chosenLanguages, canBeAutomatic, listenModels, listenState, activeListen } =
    useListenModelState(
      () => props.store,
      () => format.locale,
    );
  const activeModelName = () => {
    const model = activeListen();
    return model ? modelFullName(model) : "";
  };

  return (
    <>
      <SettingsSection title={t("settings.wisper.model.section")}>
        <ItemGroup class="settings-modal-card">
          <Item data-settings-row="settings.wisper.model.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle id={modelTitleId}>{t("settings.wisper.model.title")}</ItemTitle>
              <ItemDescription>{t("settings.wisper.model.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button
                id={modelButtonId}
                class="read-aloud-model-button"
                variant="outline"
                size="sm"
                type="button"
                aria-haspopup="dialog"
                aria-labelledby={`${modelTitleId} ${modelButtonId}`}
                disabled={!settings()}
                onClick={() => setPanel("models")}
              >
                <span class="ui-select-value">{activeModelName()}</span>
                <span class="ui-select-trigger-icon">
                  <ChevronsUpDown aria-hidden="true" />
                </span>
              </Button>
            </ItemActions>
          </Item>
        </ItemGroup>
      </SettingsSection>
      <Show when={panel() === "models"}>
        <VoiceModelSheet<VoiceModelId>
          kind="listen"
          models={listenModels()}
          languages={preferredLanguages()}
          state={listenState}
          onUse={(id) => {
            props.store.useModel(id);
            setPanel(null);
          }}
          onDownload={(id) => {
            if (isLocalVoiceModelId(id)) props.store.download(id);
          }}
          onCancel={(id) => {
            if (isLocalVoiceModelId(id)) props.store.cancel(id);
          }}
          onRemove={(id) => {
            if (isLocalVoiceModelId(id)) props.store.remove(id);
          }}
          onEditLanguages={() => setPanel("languages")}
          onClose={() => setPanel(null)}
        />
      </Show>
      <Show when={panel() === "languages"}>
        <VoiceLanguagesDialog
          chosen={chosenLanguages()}
          canBeAutomatic={canBeAutomatic()}
          onChange={(next) => props.store.setPreferredLanguages(next)}
          onClose={() => setPanel("models")}
        />
      </Show>
    </>
  );
}

export function SettingsWisperTab(props: {
  platform: AppInfo["platform"] | undefined;
  store: SettingsVoiceStore;
  selectMount?: HTMLElement | undefined;
}): JSX.Element {
  const { t, format } = useText();
  const preferences = wisperPreferences;
  const mac = () => props.platform === "darwin";
  const linux = () => props.platform === "linux";
  const talkKey = useVoiceTalkKey(() => props.platform, "wisper");
  const talkKeyError = () => {
    if (!preferences().enabled || wisperRecordingTalkKey() || wisperShortcutStatus() !== "taken") return undefined;
    const binding = talkKey();
    return t("agent.screenAsk.taken", { shortcut: shortcutText(binding.key, binding.platform, t, binding.layout) });
  };

  return (
    <>
      <SettingsSection title={t("settings.tab.wisper.title")}>
        <ItemGroup class="settings-modal-card">
          <SwitchField
            data-settings-row="settings.wisper.enable.title"
            checked={preferences().enabled}
            onChange={(enabled) => changeWisperPreferences({ enabled })}
            label={t("settings.wisper.enable.title")}
            description={t("settings.wisper.enable.description")}
          />
          <Item data-settings-row="settings.wisper.talkKey.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.wisper.talkKey.title")}</ItemTitle>
              <ItemDescription>{t("settings.wisper.talkKey.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <TalkKeyRecorder
                binding={talkKey()}
                defaultKey={defaultScopeTalkKey(talkKey().platform, "wisper")}
                error={talkKeyError()}
                onChange={(key) => setVoiceTalkKey(key, talkKey().platform, "wisper")}
                onRecordingChange={setWisperRecordingTalkKey}
              />
            </ItemActions>
          </Item>
          <Item data-settings-row="settings.wisper.mode.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.wisper.mode.title")}</ItemTitle>
              <ItemDescription>{t("settings.wisper.mode.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <SettingsSelect
                value={linux() ? "toggle" : preferences().mode}
                choices={linux() ? TOGGLE_ONLY_CHOICES : MODE_CHOICES}
                text={(value) => t(MODE_LABEL[wisperMode(value)])}
                label={t("settings.wisper.mode.title")}
                mount={props.selectMount}
                onChange={(value) => changeWisperPreferences({ mode: wisperMode(value) })}
              />
            </ItemActions>
          </Item>
          <SwitchField
            data-settings-row="settings.wisper.keepMicWarm.title"
            checked={preferences().keepMicWarm}
            onChange={(keepMicWarm) => changeWisperPreferences({ keepMicWarm })}
            label={t("settings.wisper.keepMicWarm.title")}
            description={t("settings.wisper.keepMicWarm.description")}
          />
        </ItemGroup>
      </SettingsSection>

      <Show when={mac()}>
        <MacVoicePermissions
          titleKey="settings.wisper.permissions.title"
          descriptionKey="settings.wisper.permissions.description"
          microphoneTitleKey="settings.wisper.microphone.title"
          microphoneDescriptionKey="settings.wisper.microphone.description"
          permissionIds={WISPER_MAC_PERMISSIONS}
        />
      </Show>

      <WisperModelSection store={props.store} />

      <SettingsSection title={t("settings.wisper.overlay.section")}>
        <ItemGroup class="settings-modal-card">
          <WisperOverlayPreview overlayStyle={preferences().overlayStyle} />
          <Item data-settings-row="settings.wisper.overlayStyle.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.wisper.overlayStyle.title")}</ItemTitle>
              <ItemDescription>{t("settings.wisper.overlayStyle.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <SettingsSelect
                value={preferences().overlayStyle}
                choices={STYLE_CHOICES}
                text={(value) => t(STYLE_LABEL[wisperOverlayStyle(value)])}
                label={t("settings.wisper.overlayStyle.title")}
                mount={props.selectMount}
                onChange={(value) => changeWisperPreferences({ overlayStyle: wisperOverlayStyle(value) })}
              />
            </ItemActions>
          </Item>
          <Item data-settings-row="settings.wisper.idleBehavior.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.wisper.idleBehavior.title")}</ItemTitle>
              <ItemDescription>{t("settings.wisper.idleBehavior.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <SettingsSelect
                value={preferences().idleBehavior}
                choices={IDLE_CHOICES}
                text={(value) => t(IDLE_LABEL[wisperIdleBehavior(value)])}
                label={t("settings.wisper.idleBehavior.title")}
                mount={props.selectMount}
                onChange={(value) => changeWisperPreferences({ idleBehavior: wisperIdleBehavior(value) })}
              />
            </ItemActions>
          </Item>
          <Item data-settings-row="settings.wisper.doneHold.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.wisper.doneHold.title")}</ItemTitle>
              <ItemDescription>{t("settings.wisper.doneHold.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <SettingsSelect
                value={String(preferences().doneHoldMs)}
                choices={DONE_HOLD_CHOICES}
                text={(value) =>
                  t("settings.wisper.doneHold.seconds", {
                    seconds: format.number(wisperDoneHoldMs(value) / 1000, { maximumFractionDigits: 1 }),
                  })
                }
                label={t("settings.wisper.doneHold.title")}
                mount={props.selectMount}
                onChange={(value) => changeWisperPreferences({ doneHoldMs: wisperDoneHoldMs(value) })}
              />
            </ItemActions>
          </Item>
          <SwitchField
            data-settings-row="settings.wisper.pressEnter.title"
            checked={preferences().pressEnter}
            onChange={(pressEnter) => changeWisperPreferences({ pressEnter })}
            label={t("settings.wisper.pressEnter.title")}
            description={t("settings.wisper.pressEnter.description")}
          />
          <SwitchField
            data-settings-row="settings.wisper.keepInClipboard.title"
            checked={preferences().keepInClipboard}
            onChange={(keepInClipboard) => changeWisperPreferences({ keepInClipboard })}
            label={t("settings.wisper.keepInClipboard.title")}
            description={t("settings.wisper.keepInClipboard.description")}
          />
        </ItemGroup>
      </SettingsSection>
    </>
  );
}
