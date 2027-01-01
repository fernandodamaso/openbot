import {
  type AgentSpeed,
  type AppInfo,
  GLIDE_INPUTS,
  GLIDE_REPLY_COLORS,
  GLIDE_REPLY_SIZES,
  type GlideInput,
  isGlideModel,
} from "@openbot/contracts/ipc";
import { GLIDE_SPEED_CAPABILITY } from "@openbot/contracts/team-protocol/screen-assistant-v1";
import type { AppTextKey } from "@openbot/i18n";
import {
  Button,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  SettingsSection,
  SwitchField,
} from "@openbot/ui";
import { SpeedSelect } from "@openbot/ui/components/SpeedSelect";
import { ShortcutRow } from "@openbot/ui/features/settings/KeyboardShortcutsSettings";
import { TalkKeyRecorder } from "@openbot/ui/features/settings/TalkKeyRecorder";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createMemo, Show } from "solid-js";
import { desktopAnalytics } from "../../analytics";
import { modeShortcut, screenShortcut, selectionShortcut } from "../../global-shortcut-preference";
import { shortcutEnvironment, useShortcutOverrides } from "../../keyboard-shortcut-preference";
import { useAgents } from "../agents/agents-context";
import { setVoiceTalkKey, useVoiceTalkKey, watchDesktopFnKey } from "../conversation/voice-talk-key";
import { changeGlidePreferences, glidePreferences } from "../screen-ask/glide-preference";
import { useServers } from "../servers/servers-context";
import { MacVoicePermissions, SettingsSelect, talkKeyAnalyticsKind } from "./voice-settings-shared";

const AUTOMATIC_COLOR = "automatic";
const COLOR_VALUES = [AUTOMATIC_COLOR, ...GLIDE_REPLY_COLORS] as const;
const SIZE_CHOICES: string[] = GLIDE_REPLY_SIZES.map(String);
const COLOR_CHOICES: string[] = [...COLOR_VALUES];
const AUTOMATIC_MODEL = ":automatic";
const INPUT_CHOICES = [...GLIDE_INPUTS];
const INPUT_LABEL = {
  open: "conversation.voice.talkMode.open",
  push: "conversation.voice.talkMode.push",
  type: "agent.screenAsk.live.type",
  muted: "conversation.voice.phase.muted",
} as const satisfies Record<GlideInput, AppTextKey>;

function glideInput(value: string) {
  return GLIDE_INPUTS.find((input) => input === value) ?? "muted";
}

const SIZE_LABEL = {
  14: "settings.glide.replySize.small",
  18: "settings.glide.replySize.medium",
  24: "settings.glide.replySize.large",
  32: "settings.glide.replySize.huge",
} as const satisfies Record<(typeof GLIDE_REPLY_SIZES)[number], AppTextKey>;

const COLOR_LABEL = {
  [AUTOMATIC_COLOR]: "settings.glide.replyColor.automatic",
  "#FFFFFF": "settings.glide.replyColor.white",
  "#FFD60A": "settings.glide.replyColor.yellow",
  "#64D2FF": "settings.glide.replyColor.blue",
  "#30D158": "settings.glide.replyColor.green",
  "#FF9F0A": "settings.glide.replyColor.orange",
  "#FF6482": "settings.glide.replyColor.pink",
} as const satisfies Record<(typeof COLOR_VALUES)[number], AppTextKey>;

function sizeLabel(value: string): AppTextKey {
  const size = GLIDE_REPLY_SIZES.find((choice) => String(choice) === value);
  return size ? SIZE_LABEL[size] : SIZE_LABEL[18];
}

function colorLabel(value: string): AppTextKey {
  const color = COLOR_VALUES.find((choice) => choice === value);
  return color ? COLOR_LABEL[color] : COLOR_LABEL[AUTOMATIC_COLOR];
}

function GlideModelSettings(props: { selectMount?: HTMLElement | undefined }): JSX.Element {
  const { t } = useText();
  const { modelOptions } = useAgents();
  const { activeServerSupportsCapability } = useServers();
  const preferences = glidePreferences;
  const models = createMemo(() => modelOptions().filter(isGlideModel));
  const modelChoices = createMemo(() => {
    const ids = models().map((option) => option.id);
    const saved = preferences().model;
    if (saved && !ids.includes(saved)) ids.unshift(saved);
    return [AUTOMATIC_MODEL, ...ids];
  });
  const speedAvailable = () =>
    models().some(
      (option) =>
        option.provider === "codex" &&
        option.fastServiceTier &&
        (!preferences().model || option.id === preferences().model),
    );
  const ultrafastAvailable = () =>
    activeServerSupportsCapability(GLIDE_SPEED_CAPABILITY) &&
    models().some(
      (option) =>
        option.provider === "codex" && option.ultrafastServiceTier !== undefined && option.id === preferences().model,
    );
  const savedSpeed = (): AgentSpeed => {
    if (!preferences().fastMode) return "standard";
    return preferences().ultrafast ? "ultrafast" : "fast";
  };
  const speed = (): AgentSpeed => {
    const saved = savedSpeed();
    return saved === "ultrafast" && !ultrafastAvailable() ? "fast" : saved;
  };
  const modelText = (value: string) =>
    value === AUTOMATIC_MODEL
      ? t("settings.glide.model.automatic")
      : (models().find((option) => option.id === value)?.name ?? value);

  return (
    <SettingsSection title={t("settings.glide.choice.title")}>
      <ItemGroup class="settings-modal-card">
        <Item data-settings-row="settings.glide.model.title" class="settings-modal-row">
          <ItemContent>
            <ItemTitle>{t("settings.glide.model.title")}</ItemTitle>
            <ItemDescription>{t("settings.glide.model.description")}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <SettingsSelect
              value={preferences().model ?? AUTOMATIC_MODEL}
              choices={modelChoices()}
              text={modelText}
              label={t("settings.glide.model.title")}
              mount={props.selectMount}
              onChange={(model) => {
                changeGlidePreferences({ model: model === AUTOMATIC_MODEL ? null : model });
                desktopAnalytics.track("glide_settings_action", {
                  setting: "model",
                  model: model === AUTOMATIC_MODEL ? "automatic" : model,
                });
              }}
            />
          </ItemActions>
        </Item>
        <Show when={speedAvailable()}>
          <Item data-settings-row="settings.glide.speed.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.glide.speed.title")}</ItemTitle>
              <ItemDescription>{t("settings.glide.speed.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <SpeedSelect
                class="settings-modal-select"
                speed={speed()}
                savedSpeed={savedSpeed()}
                ultrafast={ultrafastAvailable()}
                mount={props.selectMount}
                onChange={(next) => {
                  const fastMode = next !== "standard";
                  if (fastMode !== preferences().fastMode)
                    desktopAnalytics.track("glide_settings_action", { setting: "fast_mode", on: fastMode });
                  changeGlidePreferences({ fastMode, ultrafast: next === "ultrafast" });
                }}
              />
            </ItemActions>
          </Item>
        </Show>
      </ItemGroup>
    </SettingsSection>
  );
}

export function SettingsGlideTab(props: {
  platform: AppInfo["platform"] | undefined;
  selectMount?: HTMLElement | undefined;
  onOpenVoice: () => void;
}): JSX.Element {
  const { t } = useText();
  const overrides = useShortcutOverrides();
  const environment = shortcutEnvironment();
  const preferences = glidePreferences;
  const color = () => preferences().replyColor ?? AUTOMATIC_COLOR;
  const mac = () => props.platform === "darwin";
  const watchFnKey = () => (mac() ? watchDesktopFnKey : undefined);
  const talkKey = useVoiceTalkKey(() => props.platform, "glide");

  return (
    <>
      <SettingsSection title={t("settings.shortcuts.section")}>
        <ItemGroup class="settings-modal-card">
          <ShortcutRow
            command="screenMode"
            environment={environment}
            overrides={overrides()}
            screenAsk={screenShortcut.settings()}
            screenMode={modeShortcut.settings()}
            readSelection={selectionShortcut.settings()}
            onChange={(key) => {
              modeShortcut.change(key);
              desktopAnalytics.track("glide_settings_action", { setting: "shortcut" });
            }}
          />
          <Item data-settings-row="settings.glide.talkKey.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.glide.talkKey.title")}</ItemTitle>
              <ItemDescription>{t("settings.glide.talkKey.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <TalkKeyRecorder
                binding={talkKey()}
                onChange={(key) => {
                  setVoiceTalkKey(key, talkKey().platform, "glide");
                  desktopAnalytics.track("glide_settings_action", {
                    setting: "talk_key",
                    talk_key_kind: talkKeyAnalyticsKind(key),
                  });
                }}
                watchFnKey={watchFnKey()}
              />
            </ItemActions>
          </Item>
        </ItemGroup>
      </SettingsSection>

      <Show when={mac()}>
        <MacVoicePermissions
          titleKey="settings.glide.permissions.title"
          descriptionKey="settings.glide.permissions.description"
          microphoneTitleKey="settings.glide.microphone.title"
          microphoneDescriptionKey="settings.glide.microphone.description"
          onOpenPermission={(permission) => {
            if (permission === "microphone") {
              desktopAnalytics.track("glide_settings_action", { setting: "microphone_permission" });
            } else {
              desktopAnalytics.track("computer_use_action", { action: "permission_opened", permission });
            }
          }}
        />
      </Show>

      <SettingsSection title={t("settings.glide.start.title")}>
        <ItemGroup class="settings-modal-card">
          <Item data-settings-row="settings.glide.start.input.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.glide.start.input.title")}</ItemTitle>
              <ItemDescription>{t("settings.glide.start.input.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <SettingsSelect
                value={preferences().input}
                choices={INPUT_CHOICES}
                text={(value) => t(INPUT_LABEL[glideInput(value)])}
                label={t("settings.glide.start.input.title")}
                mount={props.selectMount}
                onChange={(value) => {
                  const input = glideInput(value);
                  changeGlidePreferences({ input });
                  desktopAnalytics.track("glide_settings_action", { setting: "input", input_mode: input });
                }}
              />
            </ItemActions>
          </Item>
          <SwitchField
            data-settings-row="settings.glide.start.screen.title"
            checked={preferences().screen}
            onChange={(screen) => {
              changeGlidePreferences({ screen });
              desktopAnalytics.track("glide_settings_action", { setting: "screen", on: screen });
            }}
            label={t("settings.glide.start.screen.title")}
            description={t("settings.glide.start.screen.description")}
          />
          <Item data-settings-row="settings.glide.voice.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.glide.voice.title")}</ItemTitle>
              <ItemDescription>{t("settings.glide.voice.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button type="button" variant="outline" size="sm" onClick={() => props.onOpenVoice()}>
                {t("conversation.voice.openSettings")}
              </Button>
            </ItemActions>
          </Item>
        </ItemGroup>
      </SettingsSection>

      <SettingsSection title={t("settings.glide.reply.title")}>
        <ItemGroup class="settings-modal-card">
          <Item data-settings-row="settings.glide.replySize.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.glide.replySize.title")}</ItemTitle>
              <ItemDescription>{t("settings.glide.replySize.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <SettingsSelect
                value={String(preferences().replySize)}
                choices={SIZE_CHOICES}
                text={(value) => t(sizeLabel(value))}
                label={t("settings.glide.replySize.title")}
                mount={props.selectMount}
                onChange={(value) => {
                  const replySize = Number(value);
                  changeGlidePreferences({ replySize });
                  desktopAnalytics.track("glide_settings_action", { setting: "reply_size", reply_size: replySize });
                }}
              />
            </ItemActions>
          </Item>
          <Item data-settings-row="settings.glide.replyColor.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{t("settings.glide.replyColor.title")}</ItemTitle>
              <ItemDescription>{t("settings.glide.replyColor.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <SettingsSelect
                value={color()}
                choices={COLOR_CHOICES}
                text={(value) => t(colorLabel(value))}
                label={t("settings.glide.replyColor.title")}
                mount={props.selectMount}
                onChange={(value) => {
                  changeGlidePreferences({ replyColor: value === AUTOMATIC_COLOR ? null : value });
                  desktopAnalytics.track("glide_settings_action", { setting: "reply_color" });
                }}
              />
            </ItemActions>
          </Item>
          <SwitchField
            data-settings-row="settings.glide.speakReplies.title"
            checked={preferences().speakReplies === true}
            onChange={(speakReplies) => {
              changeGlidePreferences({ speakReplies });
              desktopAnalytics.track("glide_settings_action", { setting: "speak_replies", on: speakReplies });
            }}
            label={t("settings.glide.speakReplies.title")}
            description={t("settings.glide.speakReplies.description")}
          />
        </ItemGroup>
      </SettingsSection>

      <GlideModelSettings selectMount={props.selectMount} />
    </>
  );
}
