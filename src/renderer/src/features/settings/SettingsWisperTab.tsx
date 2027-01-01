import {
  type AppInfo,
  isLocalVoiceModelId,
  isVoiceModelId,
  type MacPermissionId,
  VOICE_MODELS,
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
  Download,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  RefreshCw,
  SettingsSection,
  SwitchField,
} from "@openbot/ui";
import { shortcutText } from "@openbot/ui/features/settings/keyboard-shortcuts";
import { TalkKeyRecorder } from "@openbot/ui/features/settings/TalkKeyRecorder";
import { useText } from "@openbot/ui/text";
import { prefersReducedMotion } from "@openbot/ui/utils";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, onSettled, Show } from "solid-js";
import { desktopAnalytics } from "../../analytics";
import {
  defaultScopeTalkKey,
  setVoiceTalkKey,
  useVoiceTalkKey,
  watchDesktopFnKey,
} from "../conversation/voice-talk-key";
import { wisperShortcutStatus } from "../wisper/WisperHost";
import { type WisperDoneStyle, WisperPill, type WisperPillHandle, type WisperPillPhase } from "../wisper/WisperPill";
import {
  changeWisperPreferences,
  setWisperRecordingTalkKey,
  wisperPreferences,
  wisperRecordingTalkKey,
} from "../wisper/wisper-preference";
import type { SettingsVoiceStore } from "./settings-voice-store";
import { PreferredLanguagesRow, VoiceLanguageRow } from "./VoiceLanguageRow";
import { VoiceLanguagesDialog } from "./VoiceLanguagesDialog";
import { VoiceModelSheet } from "./VoiceModelPicker";
import { type ModelDownload, ModelDownloadToasts } from "./VoiceModelRow";
import { modelFullName } from "./voice-model-catalog";
import {
  MacVoicePermissions,
  SettingsSelect,
  talkKeyAnalyticsKind,
  useVoiceLanguageState,
  VoiceModelUpgradeBanner,
} from "./voice-settings-shared";

const MODE_CHOICES: string[] = [...WISPER_MODES];
const TOGGLE_ONLY_CHOICES: string[] = ["toggle"];
const STYLE_CHOICES: string[] = [...WISPER_OVERLAY_STYLES];
const IDLE_CHOICES: string[] = [...WISPER_IDLE_BEHAVIORS];
const DONE_HOLD_CHOICES: string[] = WISPER_DONE_HOLD_MS.map(String);
const WISPER_MAC_PERMISSIONS: readonly MacPermissionId[] = ["accessibility"];
const SYSTEM_DEFAULT_MICROPHONE = "default";

interface AudioInputDevice {
  id: string;
  label: string;
}

function listAudioInputs(devices: readonly MediaDeviceInfo[]): AudioInputDevice[] {
  const seen = new Set<string>();
  const inputs: AudioInputDevice[] = [];
  for (const device of devices) {
    if (device.kind !== "audioinput") continue;
    const id = device.deviceId;
    const label = device.label.trim();
    if (!id || id === "default" || id === "communications" || !label || seen.has(id)) continue;
    seen.add(id);
    inputs.push({ id, label });
  }
  return inputs;
}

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

function WisperModelSection(props: { store: SettingsVoiceStore; selectMount?: HTMLElement | undefined }): JSX.Element {
  const { t, format, errorMessage } = useText();
  const modelTitleId = createUniqueId();
  const modelButtonId = createUniqueId();
  const [panel, setPanel] = createSignal<"models" | "languages" | "sheet-languages" | null>(null);

  const {
    settings,
    activeModel,
    serverDictates,
    preferredLanguages,
    chosenLanguages,
    canBeAutomatic,
    listenModels,
    listenState,
    activeListen,
    shownLanguage,
    modelLanguages,
    allowAutomaticLanguage,
    languageDescription,
    languageLocked,
    chooseLanguage,
    tinyAsrControls,
    suggestedUpgrade,
    suggestedUpgradeReady,
    applySuggestedUpgrade,
    dismissSuggestedUpgrade,
    autoUpdateEnabled,
  } = useVoiceLanguageState(() => props.store);
  const activeModelName = () => {
    const model = activeListen();
    return model ? modelFullName(model) : "";
  };
  const localModelId = () => {
    if (serverDictates()) return null;
    const model = activeModel();
    return model?.kind === "local" ? model.id : null;
  };
  const localStatus = () => {
    const id = localModelId();
    return id ? (props.store.state.statuses[id] ?? null) : null;
  };
  const localPhase = () => localStatus()?.phase ?? null;
  const missingModelId = () => (localPhase() === "missing" ? localModelId() : null);
  const errorModelId = () => (localPhase() === "error" ? localModelId() : null);
  const downloadingModelId = () => (localPhase() === "downloading" ? localModelId() : null);
  const readyModelId = () => (localPhase() === "ready" ? localModelId() : null);
  const languagesOpen = () => panel() === "languages" || panel() === "sheet-languages";
  const localStatusText = () => {
    const status = localStatus();
    if (!status) return null;
    if (status.phase === "downloading") return t("settings.voice.model.downloadingShort");
    if (status.phase === "error") return errorMessage(status.message, t("settings.voice.model.failed"));
    if (status.phase === "missing") {
      const bytes = activeListen()?.bytes;
      return typeof bytes === "number" ? t("settings.voice.model.size", { size: format.fileSize(bytes) }) : null;
    }
    return null;
  };
  const languagesDescription = () =>
    t(
      !serverDictates() && settings()?.modelId === "tinyasr"
        ? "settings.voice.languages.tinyasrDescription"
        : "settings.voice.languages.description",
    );
  const downloads = createMemo((): ModelDownload[] =>
    VOICE_MODELS.flatMap((model) => {
      const status = props.store.state.statuses[model.id];
      return model.kind === "local" && status
        ? [{ id: model.id, name: model.name, progress: status.progress ?? 0, ready: status.phase === "ready" }]
        : [];
    }),
  );
  const running = createMemo(() =>
    VOICE_MODELS.filter((model) => props.store.state.statuses[model.id]?.phase === "downloading").map(
      (model): string => model.id,
    ),
  );
  const cancelDownload = (id: string) => {
    if (isVoiceModelId(id)) props.store.cancel(id);
  };

  return (
    <>
      <SettingsSection title={t("settings.wisper.model.section")}>
        <Show when={suggestedUpgrade()}>
          {(upgrade) => (
            <VoiceModelUpgradeBanner
              upgrade={upgrade()}
              ready={suggestedUpgradeReady()}
              disabled={!settings()}
              onSwitch={() => {
                applySuggestedUpgrade(upgrade());
                desktopAnalytics.track("wisper_settings_action", { setting: "model" });
              }}
              onDismiss={() => dismissSuggestedUpgrade(upgrade())}
            />
          )}
        </Show>
        <ItemGroup class="settings-modal-card">
          <Item data-settings-row="settings.wisper.model.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle id={modelTitleId}>{t("settings.wisper.model.title")}</ItemTitle>
              <ItemDescription>{t("settings.wisper.model.description")}</ItemDescription>
              <Show when={localStatusText()}>
                {(text) => <ItemDescription aria-live="polite">{text()}</ItemDescription>}
              </Show>
            </ItemContent>
            <ItemActions>
              <div class="settings-voice-model-actions">
                <Show when={missingModelId()}>
                  {(id) => (
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      aria-label={t("settings.voice.model.downloadLabel", { name: activeModelName() })}
                      onClick={() => props.store.download(id())}
                    >
                      <Download aria-hidden="true" />
                      {t("common.download")}
                    </Button>
                  )}
                </Show>
                <Show when={errorModelId()}>
                  {(id) => (
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      aria-label={t("settings.voice.model.retryLabel", { name: activeModelName() })}
                      onClick={() => props.store.download(id())}
                    >
                      <RefreshCw aria-hidden="true" />
                      {t("common.tryAgain")}
                    </Button>
                  )}
                </Show>
                <Show when={downloadingModelId()}>
                  {(id) => (
                    <Button variant="ghost" size="sm" type="button" onClick={() => props.store.cancel(id())}>
                      {t("common.cancel")}
                    </Button>
                  )}
                </Show>
                <Show when={readyModelId()}>
                  {(id) => (
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      aria-label={t("server.settings.voiceModel.removeLabel", { name: activeModelName() })}
                      onClick={() => props.store.remove(id())}
                    >
                      {t("common.remove")}
                    </Button>
                  )}
                </Show>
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
              </div>
            </ItemActions>
          </Item>
          <PreferredLanguagesRow
            languages={chosenLanguages()}
            description={languagesDescription()}
            disabled={!settings()}
            onEdit={() => setPanel("languages")}
          />
          <VoiceLanguageRow
            value={shownLanguage()}
            languages={modelLanguages()}
            allowAutomatic={allowAutomaticLanguage()}
            description={languageDescription()}
            disabled={languageLocked()}
            mount={props.selectMount}
            onChoose={(language) => {
              chooseLanguage(language);
              desktopAnalytics.track("wisper_settings_action", { setting: "language" });
            }}
          />
          <Show when={!serverDictates()}>
            <SwitchField
              data-settings-row="settings.voice.autoUpdate.title"
              checked={autoUpdateEnabled()}
              disabled={!settings()}
              onChange={(checked) => {
                props.store.setAutoUpdateModel(checked);
                desktopAnalytics.track("wisper_settings_action", { setting: "model" });
              }}
              label={t("settings.voice.autoUpdate.title")}
              description={t("settings.voice.autoUpdate.description")}
            />
          </Show>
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
            desktopAnalytics.track("wisper_settings_action", { setting: "model" });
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
          onEditLanguages={() => setPanel("sheet-languages")}
          onClose={() => setPanel(null)}
        />
      </Show>
      <Show when={languagesOpen()}>
        <VoiceLanguagesDialog
          chosen={chosenLanguages()}
          canBeAutomatic={canBeAutomatic()}
          tinyAsr={tinyAsrControls()}
          onChange={(next) => {
            props.store.setPreferredLanguages(next);
            desktopAnalytics.track("wisper_settings_action", {
              setting: "preferred_languages",
              language_count: next.length,
            });
          }}
          onClose={() => setPanel(panel() === "sheet-languages" ? "models" : null)}
        />
      </Show>
      <ModelDownloadToasts downloads={downloads()} running={running()} onCancel={cancelDownload} />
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
  const watchFnKey = () => (mac() ? watchDesktopFnKey : undefined);
  const linux = () => props.platform === "linux";
  const talkKey = useVoiceTalkKey(() => props.platform, "wisper");
  const [microphones, setMicrophones] = createSignal<readonly AudioInputDevice[]>([]);
  let disposed = false;

  function loadMicrophones(): void {
    const devicesApi = navigator.mediaDevices;
    if (!devicesApi?.enumerateDevices) return;
    void devicesApi
      .enumerateDevices()
      .then((devices) => {
        if (!disposed) setMicrophones(listAudioInputs(devices));
      })
      .catch(() => undefined);
  }

  onSettled(() => {
    loadMicrophones();
    const devicesApi = navigator.mediaDevices;
    devicesApi?.addEventListener("devicechange", loadMicrophones);
    window.addEventListener("focus", loadMicrophones);
    return () => {
      disposed = true;
      devicesApi?.removeEventListener("devicechange", loadMicrophones);
      window.removeEventListener("focus", loadMicrophones);
    };
  });

  const modeValue = () => (linux() ? "toggle" : preferences().mode);
  const modeChoices = () => (linux() ? TOGGLE_ONLY_CHOICES : MODE_CHOICES);
  const microphoneValue = () => preferences().microphoneId ?? SYSTEM_DEFAULT_MICROPHONE;
  const microphoneChoices = createMemo(() => {
    const ids = microphones().map((device) => device.id);
    const saved = preferences().microphoneId;
    if (saved && !ids.includes(saved)) ids.push(saved);
    return [SYSTEM_DEFAULT_MICROPHONE, ...ids];
  });
  const microphoneText = (value: string) => {
    if (value === SYSTEM_DEFAULT_MICROPHONE) return t("settings.wisper.inputDevice.systemDefault");
    return microphones().find((device) => device.id === value)?.label ?? t("settings.wisper.inputDevice.unavailable");
  };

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
            onChange={(enabled) => {
              changeWisperPreferences({ enabled });
              desktopAnalytics.track("wisper_settings_action", { setting: "enabled", on: enabled });
            }}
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
                onChange={(key) => {
                  setVoiceTalkKey(key, talkKey().platform, "wisper");
                  desktopAnalytics.track("wisper_settings_action", {
                    setting: "talk_key",
                    talk_key_kind: talkKeyAnalyticsKind(key),
                  });
                }}
                onRecordingChange={setWisperRecordingTalkKey}
                watchFnKey={watchFnKey()}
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
                value={modeValue()}
                choices={modeChoices()}
                text={(value) => t(MODE_LABEL[wisperMode(value)])}
                label={t("settings.wisper.mode.title")}
                mount={props.selectMount}
                onChange={(value) => {
                  const mode = wisperMode(value);
                  changeWisperPreferences({ mode });
                  desktopAnalytics.track("wisper_settings_action", { setting: "mode", mode });
                }}
              />
            </ItemActions>
          </Item>
          <Item data-settings-row="settings.wisper.inputDevice.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.wisper.inputDevice.title")}</ItemTitle>
              <ItemDescription>{t("settings.wisper.inputDevice.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <SettingsSelect
                value={microphoneValue()}
                choices={microphoneChoices()}
                text={microphoneText}
                label={t("settings.wisper.inputDevice.title")}
                mount={props.selectMount}
                onChange={(value) => {
                  const microphoneId = value === SYSTEM_DEFAULT_MICROPHONE ? null : value;
                  changeWisperPreferences({ microphoneId });
                  desktopAnalytics.track("wisper_settings_action", {
                    setting: "microphone",
                    custom_microphone: microphoneId !== null,
                  });
                }}
              />
            </ItemActions>
          </Item>
          <SwitchField
            data-settings-row="settings.wisper.keepMicWarm.title"
            checked={preferences().keepMicWarm}
            onChange={(keepMicWarm) => {
              changeWisperPreferences({ keepMicWarm });
              desktopAnalytics.track("wisper_settings_action", { setting: "keep_mic_warm", on: keepMicWarm });
            }}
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
          onOpenPermission={(permission) => {
            if (permission === "microphone") {
              desktopAnalytics.track("wisper_settings_action", { setting: "microphone_permission" });
            } else {
              desktopAnalytics.track("computer_use_action", { action: "permission_opened", permission });
            }
          }}
          onMicrophoneAccess={(access) => {
            if (access === "granted") loadMicrophones();
          }}
        />
      </Show>

      <WisperModelSection store={props.store} selectMount={props.selectMount} />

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
                onChange={(value) => {
                  const overlayStyle = wisperOverlayStyle(value);
                  changeWisperPreferences({ overlayStyle });
                  desktopAnalytics.track("wisper_settings_action", {
                    setting: "overlay_style",
                    overlay_style: overlayStyle,
                  });
                }}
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
                onChange={(value) => {
                  const idleBehavior = wisperIdleBehavior(value);
                  changeWisperPreferences({ idleBehavior });
                  desktopAnalytics.track("wisper_settings_action", {
                    setting: "idle_behavior",
                    idle_behavior: idleBehavior,
                  });
                }}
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
                onChange={(value) => {
                  const doneHoldMs = wisperDoneHoldMs(value);
                  changeWisperPreferences({ doneHoldMs });
                  desktopAnalytics.track("wisper_settings_action", {
                    setting: "done_hold_ms",
                    done_hold_ms: doneHoldMs,
                  });
                }}
              />
            </ItemActions>
          </Item>
          <SwitchField
            data-settings-row="settings.wisper.pressEnter.title"
            checked={preferences().pressEnter}
            onChange={(pressEnter) => {
              changeWisperPreferences({ pressEnter });
              desktopAnalytics.track("wisper_settings_action", { setting: "press_enter", on: pressEnter });
            }}
            label={t("settings.wisper.pressEnter.title")}
            description={t("settings.wisper.pressEnter.description")}
          />
          <SwitchField
            data-settings-row="settings.wisper.keepInClipboard.title"
            checked={preferences().keepInClipboard}
            onChange={(keepInClipboard) => {
              changeWisperPreferences({ keepInClipboard });
              desktopAnalytics.track("wisper_settings_action", { setting: "keep_in_clipboard", on: keepInClipboard });
            }}
            label={t("settings.wisper.keepInClipboard.title")}
            description={t("settings.wisper.keepInClipboard.description")}
          />
        </ItemGroup>
      </SettingsSection>
    </>
  );
}
