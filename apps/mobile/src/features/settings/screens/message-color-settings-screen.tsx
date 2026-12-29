import { CHAT_COLOR_PRESETS } from "@openbot/brand/chat-colors";
import type { AvatarColor } from "@openbot/contracts/ipc";
import { Typography } from "heroui-native";
import { View } from "react-native";
import { useCSSVariable, useUniwind } from "uniwind";
import { useMobileSession } from "@/features/auth/context/mobile-session-context";
import { AppearancePreview, SAMPLE_AGENT_COLOR } from "@/features/settings/components/appearance-preview";
import { ColorSwatches } from "@/features/settings/components/color-swatches";
import { MessageColorPicker } from "@/features/settings/components/message-color-picker";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPicker } from "@/features/settings/components/settings-controls";
import {
  MESSAGE_COLOR_MODE_KEYS,
  type MessageColorMode,
  type MessageColorStyle,
  type MessageColorValue,
  saveCustomMessageColor,
  saveMessageColor,
  useCustomMessageColor,
  useMessageColor,
} from "@/features/settings/model/message-color";
import { CHAT_COLOR_NAMES } from "@/shared/lib/chat-color-names";
import { haptics } from "@/shared/lib/haptics";
import { useSaveFailure } from "@/shared/lib/save-failure";
import { useText } from "@/shared/lib/text";
import { Check } from "@/shared/ui/icons";

const MODES = ["none", "agent", "custom"] as const satisfies readonly MessageColorMode[];

export function MessageColorSettingsScreen() {
  const { t } = useText();
  const dark = useUniwind().theme === "dark";
  const messageColor = useMessageColor();
  const customColor = useCustomMessageColor();
  const { session, updateProfile } = useMobileSession();
  const { failure, fail, clear } = useSaveFailure();
  const changeMessageColor = (change: Partial<MessageColorValue>, { haptic = true } = {}) => {
    clear();
    if (haptic) void haptics.selection();
    void saveMessageColor(change).catch(fail);
  };
  const changeCustomColor = (color: AvatarColor) => {
    clear();
    void haptics.selection();
    void saveCustomMessageColor(color, session ? (chatColor) => updateProfile({ chatColor }) : null).catch(fail);
  };
  const accent = String(useCSSVariable("--openbot-accent"));
  const plain = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const dots = { none: plain, agent: SAMPLE_AGENT_COLOR, custom: customColor };
  return (
    <SettingsContent>
      <SettingsSection failure={failure}>
        <AppearancePreview />
        {MODES.map((mode) => {
          const checked = messageColor.mode === mode;
          return (
            <SettingsRow
              key={mode}
              checked={checked}
              disabled={!messageColor.ready}
              disclosure={false}
              leading={<View className="size-5 rounded-full" style={{ backgroundColor: dots[mode] }} />}
              trailing={checked ? <Check size={18} color={accent} /> : null}
              onPress={() => {
                if (!checked) changeMessageColor({ mode }, { haptic: false });
              }}
            >
              <Typography.Paragraph>{t(MESSAGE_COLOR_MODE_KEYS[mode])}</Typography.Paragraph>
            </SettingsRow>
          );
        })}
      </SettingsSection>
      {messageColor.mode === "custom" ? (
        <SettingsSection footer={t("mobile.settings.appearance.messageColorFooter")}>
          <ColorSwatches<AvatarColor>
            label={t("mobile.settings.appearance.messageColorCustom")}
            swatches={CHAT_COLOR_PRESETS.map(({ id, value }) => ({
              id,
              label: t(CHAT_COLOR_NAMES[id]),
              value,
              color: value,
            }))}
            value={customColor}
            disabled={!messageColor.ready}
            onChange={changeCustomColor}
          />
          <MessageColorPicker
            value={customColor}
            disabled={!messageColor.ready}
            dark={dark}
            onChange={changeCustomColor}
          />
        </SettingsSection>
      ) : null}
      {messageColor.mode === "none" ? null : (
        <SettingsSection>
          <SettingsRow
            trailing={
              <SettingsPicker<MessageColorStyle>
                value={messageColor.style}
                options={[
                  { value: "solid", label: t("mobile.settings.appearance.bubbleStyleSolid") },
                  { value: "tint", label: t("mobile.settings.appearance.bubbleStyleTint") },
                ]}
                enabled={messageColor.ready}
                dark={dark}
                label={t("mobile.settings.appearance.bubbleStyle")}
                onChange={(style) => {
                  if (style !== messageColor.style) changeMessageColor({ style });
                }}
              />
            }
          >
            <Typography.Paragraph>{t("mobile.settings.appearance.bubbleStyle")}</Typography.Paragraph>
          </SettingsRow>
        </SettingsSection>
      )}
    </SettingsContent>
  );
}
