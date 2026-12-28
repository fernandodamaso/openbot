import { MOBILE_ATTACHMENT_BYTES } from "@openbot/team-client/remote-peer";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import { useUniwind } from "uniwind";
import { fileLimitText, MOBILE_LARGE_FILE_BYTES } from "@/features/chat/model/large-files";
import { PreferenceSwitchSection } from "@/features/settings/components/preference-switch-section";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPictureChoice } from "@/features/settings/components/settings-picture-choice";
import { ComposerPicture } from "@/features/settings/components/settings-pictures";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { saveLargeFilePreference, useLargeFilePreference } from "@/features/settings/model/large-files";
import { useMotionPreferences } from "@/features/settings/model/motion";
import { saveMotionPreference } from "@/features/settings/model/motion-storage";
import { savePhotoQualityPreference, usePhotoQualityPreference } from "@/features/settings/model/photo-quality";
import { useReducedMotion } from "@/shared/lib/motion";
import { useSaveFailure } from "@/shared/lib/save-failure";
import { useText } from "@/shared/lib/text";
import { EyeOff, Hand } from "@/shared/ui/icons";

export function ConversationsSettingsScreen() {
  const text = useText();
  const { t } = text;
  const { theme } = useUniwind();
  const dark = theme === "dark";
  const { failure, fail, clear } = useSaveFailure();
  const motion = useMotionPreferences();
  const reduced = useReducedMotion();
  const largeFiles = useLargeFilePreference();
  const photoQuality = usePhotoQualityPreference();

  return (
    <SettingsContent>
      <SettingsSection>
        <SettingsRow leading={<RowIcon icon={Hand} />} onPress={() => router.push("/settings/gestures")}>
          <Typography.Paragraph>{t("mobile.settings.gestures.title")}</Typography.Paragraph>
        </SettingsRow>
        <SettingsRow leading={<RowIcon icon={EyeOff} />} onPress={() => router.push("/settings/hidden-chats")}>
          <Typography.Paragraph>{t("mobile.settings.conversations.hiddenChats")}</Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection
        title={t("mobile.settings.conversations.messageField")}
        failure={failure}
        footer={
          reduced
            ? t("mobile.settings.conversations.compactComposerReduced")
            : t("mobile.settings.conversations.compactFooter")
        }
      >
        <SettingsPictureChoice<boolean>
          label={t("mobile.settings.conversations.messageField")}
          value={motion.composerResize && !reduced}
          disabled={!motion.ready || reduced}
          options={[
            {
              value: true,
              label: t("mobile.settings.conversations.compact"),
              picture: (play) => <ComposerPicture compact play={play} />,
            },
            {
              value: false,
              label: t("mobile.settings.conversations.fullSize"),
              picture: (play) => <ComposerPicture compact={false} play={play} />,
            },
          ]}
          onChange={(compact) => {
            clear();
            void saveMotionPreference("composerResize", compact).catch(fail);
          }}
        />
      </SettingsSection>
      <PreferenceSwitchSection
        title={t("mobile.settings.conversations.media")}
        label={t("mobile.settings.conversations.largeFiles")}
        footer={t("mobile.settings.conversations.largeFilesFooter", {
          small: fileLimitText(text, MOBILE_ATTACHMENT_BYTES),
          large: fileLimitText(text, MOBILE_LARGE_FILE_BYTES),
        })}
        preference={largeFiles}
        save={saveLargeFilePreference}
        dark={dark}
      />
      <PreferenceSwitchSection
        label={t("mobile.settings.conversations.fullQualityPhotos")}
        footer={t("mobile.settings.conversations.fullQualityPhotosFooter")}
        preference={photoQuality}
        save={savePhotoQualityPreference}
        dark={dark}
      />
    </SettingsContent>
  );
}
