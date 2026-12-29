import { CHAT_BACKGROUND_PRESETS } from "@openbot/brand/chat-colors";
import { type AvatarColor, isAvatarColor } from "@openbot/contracts/ipc";
import { useThemeColor } from "heroui-native/hooks";
import { useUniwind } from "uniwind";
import { ChatBackdropSection } from "@/features/settings/components/chat-backdrop-section";
import { type ColorSwatch, ColorSwatches } from "@/features/settings/components/color-swatches";
import { MessageColorPicker } from "@/features/settings/components/message-color-picker";
import { SettingsContent, SettingsSection } from "@/features/settings/components/settings-content";
import { useChatBackdrop } from "@/features/settings/model/chat-backdrop";
import { saveChatBackground, useChatBackground } from "@/features/settings/model/chat-background";
import { CHAT_COLOR_NAMES } from "@/shared/lib/chat-color-names";
import { haptics } from "@/shared/lib/haptics";
import { useSaveFailure } from "@/shared/lib/save-failure";
import { useText } from "@/shared/lib/text";

export function ChatBackgroundSettingsScreen() {
  const dark = useUniwind().theme === "dark";
  return (
    <SettingsContent>
      <ChatBackdropSection dark={dark} />
      <BackgroundColorSection dark={dark} />
    </SettingsContent>
  );
}

function BackgroundColorSection({ dark }: { dark: boolean }) {
  const { t } = useText();
  const scheme = dark ? "dark" : "light";
  const saved = useChatBackground((state) => state[scheme]);
  const backdropShown = useChatBackdrop((state) => state.ready && state.choice !== "none");
  const ready = useChatBackground((state) => state.ready) && !backdropShown;
  const themeBackground = String(useThemeColor("background"));
  const { failure, fail, clear } = useSaveFailure();
  const change = (color: AvatarColor | null) => {
    clear();
    void haptics.selection();
    void saveChatBackground(scheme, color).catch(fail);
  };
  const swatches: ColorSwatch<AvatarColor | null>[] = [
    {
      id: "default",
      label: t("mobile.settings.appearance.chatBackgroundDefault"),
      value: null,
      color: themeBackground,
    },
    ...CHAT_BACKGROUND_PRESETS[scheme].map((preset) => ({
      id: preset.id,
      label: t(CHAT_COLOR_NAMES[preset.id]),
      value: preset.value,
      color: preset.value,
    })),
  ];
  return (
    <SettingsSection
      title={t("mobile.settings.appearance.messageColorPick")}
      failure={failure}
      footer={backdropShown ? t("mobile.settings.appearance.chatBackgroundBackdropFooter") : undefined}
    >
      <ColorSwatches
        label={t("mobile.settings.appearance.chatBackground")}
        swatches={swatches}
        value={saved}
        disabled={!ready}
        onChange={change}
      />
      <MessageColorPicker
        value={saved ?? (isAvatarColor(themeBackground) ? themeBackground : CHAT_BACKGROUND_PRESETS[scheme][0].value)}
        disabled={!ready}
        dark={dark}
        onChange={change}
      />
    </SettingsSection>
  );
}
