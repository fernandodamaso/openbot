import { CHAT_BACKGROUND_PRESETS } from "@openbot/brand/chat-colors";
import { APP_INTERFACE_SIZES, type AppInterfaceSize } from "@openbot/contracts/ipc";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useUniwind } from "uniwind";
import { AppIconRow } from "@/features/settings/components/app-icon-row";
import { chatBackdropLabel } from "@/features/settings/components/chat-backdrop-section";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPictureChoice } from "@/features/settings/components/settings-picture-choice";
import { ThemePicture } from "@/features/settings/components/settings-pictures";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { loadAppIcon, useAppIcon } from "@/features/settings/model/app-icon";
import { type Appearance, saveAppearance, useAppearance } from "@/features/settings/model/appearance";
import { useChatBackdrop } from "@/features/settings/model/chat-backdrop";
import { useChatBackground } from "@/features/settings/model/chat-background";
import { MESSAGE_COLOR_MODE_KEYS, useMessageColor } from "@/features/settings/model/message-color";
import { saveTextSize } from "@/features/settings/model/text-size";
import { useTextSize } from "@/features/settings/model/text-size-store";
import { PauseSlider } from "@/features/voice/components/pause-slider";
import { CHAT_COLOR_NAMES } from "@/shared/lib/chat-color-names";
import { haptics } from "@/shared/lib/haptics";
import { useReducedMotion } from "@/shared/lib/motion";
import { useSaveFailure } from "@/shared/lib/save-failure";
import { useText } from "@/shared/lib/text";
import { Image as ImageIcon, MessageCircle, WandSparkles } from "@/shared/ui/icons";

export function AppearanceSettingsScreen() {
  const { t } = useText();
  const messageColorMode = useMessageColor((state) => state.mode);
  const reducedMotion = useReducedMotion();
  const appIcon = useAppIcon((state) => (state.ready ? state.value : null));
  const chatBackground = useChatBackgroundName();
  useEffect(() => {
    void loadAppIcon().catch(() => undefined);
  }, []);
  return (
    <SettingsContent>
      <ThemeSection />
      <TextSizeSection />
      <SettingsSection>
        <SettingsRow
          leading={<RowIcon icon={MessageCircle} />}
          value={t(MESSAGE_COLOR_MODE_KEYS[messageColorMode])}
          onPress={() => router.push("/settings/message-color")}
        >
          <Typography.Paragraph>{t("mobile.settings.appearance.messageColor")}</Typography.Paragraph>
        </SettingsRow>
        <SettingsRow
          leading={<RowIcon icon={ImageIcon} />}
          value={chatBackground}
          onPress={() => router.push("/settings/chat-background")}
        >
          <Typography.Paragraph>{t("mobile.settings.appearance.chatBackground")}</Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection>
        <SettingsRow
          leading={<RowIcon icon={WandSparkles} />}
          value={t(reducedMotion ? "mobile.settings.animations.reduced" : "mobile.settings.animations.fullMotion")}
          onPress={() => router.push("/settings/animations")}
        >
          <Typography.Paragraph>{t("mobile.settings.animations.title")}</Typography.Paragraph>
        </SettingsRow>
        {appIcon ? <AppIconRow value={appIcon} /> : null}
      </SettingsSection>
    </SettingsContent>
  );
}

function useChatBackgroundName(): string {
  const { t } = useText();
  const scheme = useUniwind().theme === "dark" ? "dark" : "light";
  const backdrop = useChatBackdrop((state) => state.choice);
  const agentPageName = useChatBackdrop((state) => state.agentPage?.name);
  const color = useChatBackground((state) => state[scheme]);
  if (backdrop !== "none") return chatBackdropLabel(backdrop, agentPageName, t);
  if (color === null) return t("mobile.settings.appearance.chatBackgroundDefault");
  const preset = CHAT_BACKGROUND_PRESETS[scheme].find((candidate) => candidate.value === color);
  return t(preset ? CHAT_COLOR_NAMES[preset.id] : "mobile.settings.appearance.messageColorCustom");
}

function ThemeSection() {
  const { t } = useText();
  const { value, ready } = useAppearance();
  const { failure, fail, clear } = useSaveFailure();
  return (
    <SettingsSection title={t("mobile.settings.appearance.theme")} failure={failure}>
      <SettingsPictureChoice<Appearance>
        label={t("mobile.settings.appearance.theme")}
        value={value}
        disabled={!ready}
        options={(
          [
            ["light", t("mobile.settings.appearance.light")],
            ["dark", t("mobile.settings.appearance.dark")],
            ["system", t("mobile.settings.appearance.system")],
          ] as const
        ).map(([mode, label]) => ({
          value: mode,
          label,
          picture: (play: number) => <ThemePicture mode={mode} play={play} />,
        }))}
        onChange={(next) => {
          clear();
          void saveAppearance(next).catch((cause: unknown) => fail(cause, t("mobile.settings.appearance.saveFailed")));
        }}
      />
    </SettingsSection>
  );
}

function TextSizeSection() {
  const { t, format } = useText();
  const ready = useTextSize((state) => state.ready);
  const saved = useTextSize((state) => state.percent);
  const { failure, fail, clear } = useSaveFailure();
  const [dragged, setDragged] = useState<AppInterfaceSize | null>(null);
  const shown = dragged ?? saved;
  const lastStep = useRef(shown);
  const step = (index: number) =>
    APP_INTERFACE_SIZES[Math.min(APP_INTERFACE_SIZES.length - 1, Math.max(0, Math.round(index)))] ?? saved;
  const label = t("mobile.settings.appearance.textSize");
  return (
    <SettingsSection failure={failure}>
      <View className="gap-3 px-4 py-3">
        <View className="flex-row items-center justify-between">
          <Typography.Paragraph>{label}</Typography.Paragraph>
          <Typography.Paragraph className="text-grouped-secondary">{format.percent(shown / 100)}</Typography.Paragraph>
        </View>
        <PauseSlider
          value={APP_INTERFACE_SIZES.indexOf(shown)}
          minimum={0}
          maximum={APP_INTERFACE_SIZES.length - 1}
          step={1}
          disabled={!ready}
          label={label}
          onChange={(index) => {
            const next = step(index);
            if (next === lastStep.current) return;
            lastStep.current = next;
            void haptics.selection();
            setDragged(next);
          }}
          onChangeEnd={(index) => {
            const next = step(index);
            lastStep.current = next;
            setDragged(null);
            if (next === saved) return;
            clear();
            void saveTextSize(next).catch(fail);
          }}
        />
      </View>
    </SettingsSection>
  );
}
