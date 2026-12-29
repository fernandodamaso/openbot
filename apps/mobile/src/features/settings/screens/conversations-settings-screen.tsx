import { MOBILE_ATTACHMENT_BYTES } from "@openbot/team-client/remote-peer";
import { useUniwind } from "uniwind";
import { fileLimitText, MOBILE_LARGE_FILE_BYTES } from "@/features/chat/model/large-files";
import { PreferenceSwitchSection } from "@/features/settings/components/preference-switch-section";
import { SettingsContent, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPictureChoice } from "@/features/settings/components/settings-picture-choice";
import { ComposerPicture } from "@/features/settings/components/settings-pictures";
import {
  saveAcpNotesDisplayPreference,
  saveMemoryChangesDisplayPreference,
  saveSubagentsDisplayPreference,
  saveThinkingDisplayPreference,
  useAcpNotesDisplayPreference,
  useMemoryChangesDisplayPreference,
  useSubagentsDisplayPreference,
  useThinkingDisplayPreference,
} from "@/features/settings/model/chat-details";
import { saveLargeFilePreference, useLargeFilePreference } from "@/features/settings/model/large-files";
import { useMotionPreferences } from "@/features/settings/model/motion";
import { saveMotionPreference } from "@/features/settings/model/motion-storage";
import { savePhotoQualityPreference, usePhotoQualityPreference } from "@/features/settings/model/photo-quality";
import {
  saveRoutineCollapsePreference,
  useRoutineCollapsePreference,
} from "@/features/settings/model/routine-collapse";
import { saveFullVisualPreference, useFullVisualPreference } from "@/features/settings/model/visual-preview";
import { useReducedMotion } from "@/shared/lib/motion";
import { useSaveFailure } from "@/shared/lib/save-failure";
import { useText } from "@/shared/lib/text";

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
      <SettingsSection
        title={t("mobile.settings.conversations.messageField")}
        failure={failure}
        footer={reduced ? t("mobile.settings.conversations.compactComposerReduced") : undefined}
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
      <ReplyDetailsSection dark={dark} />
      <PreferenceSwitchSection
        title={t("mobile.settings.conversations.media")}
        switches={[
          {
            label: t("mobile.settings.conversations.largeFiles"),
            description: t("mobile.settings.conversations.largeFilesFooter", {
              small: fileLimitText(text, MOBILE_ATTACHMENT_BYTES),
              large: fileLimitText(text, MOBILE_LARGE_FILE_BYTES),
            }),
            preference: largeFiles,
            save: saveLargeFilePreference,
          },
          {
            label: t("mobile.settings.conversations.fullQualityPhotos"),
            preference: photoQuality,
            save: savePhotoQualityPreference,
          },
        ]}
        dark={dark}
      />
    </SettingsContent>
  );
}

function ReplyDetailsSection({ dark }: { dark: boolean }) {
  const { t } = useText();
  const thinking = useThinkingDisplayPreference();
  const subagents = useSubagentsDisplayPreference();
  const memoryChanges = useMemoryChangesDisplayPreference();
  const acpNotes = useAcpNotesDisplayPreference();
  const routineCollapse = useRoutineCollapsePreference();
  const fullVisual = useFullVisualPreference();
  return (
    <PreferenceSwitchSection
      title={t("mobile.settings.appearance.replyDetails")}
      switches={[
        {
          label: t("mobile.settings.appearance.showThinking"),
          preference: thinking,
          save: saveThinkingDisplayPreference,
        },
        {
          label: t("mobile.settings.appearance.showSubagents"),
          preference: subagents,
          save: saveSubagentsDisplayPreference,
        },
        {
          label: t("mobile.settings.appearance.showMemoryChanges"),
          preference: memoryChanges,
          save: saveMemoryChangesDisplayPreference,
        },
        {
          label: t("mobile.settings.appearance.showAcpNotes"),
          description: t("mobile.settings.appearance.showAcpNotesFooter"),
          preference: acpNotes,
          save: saveAcpNotesDisplayPreference,
        },
        {
          label: t("mobile.settings.appearance.fullVisuals"),
          preference: fullVisual,
          save: saveFullVisualPreference,
        },
        {
          label: t("mobile.settings.appearance.collapseRoutines"),
          preference: routineCollapse,
          save: saveRoutineCollapsePreference,
        },
      ]}
      dark={dark}
    />
  );
}
