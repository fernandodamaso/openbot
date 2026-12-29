import { useUniwind } from "uniwind";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsSwitch } from "@/features/settings/components/settings-controls";
import { SettingsPictureChoice } from "@/features/settings/components/settings-picture-choice";
import { MotionPicture } from "@/features/settings/components/settings-pictures";
import { type MotionPreference, useMotionPreferences } from "@/features/settings/model/motion";
import { saveMotionPreference } from "@/features/settings/model/motion-storage";
import { useReducedMotion } from "@/shared/lib/motion";
import { useSaveFailure } from "@/shared/lib/save-failure";
import { useText } from "@/shared/lib/text";

export function AnimationsSettingsScreen() {
  const dark = useUniwind().theme === "dark";
  const { t } = useText();
  const preferences = useMotionPreferences();
  const reduced = useReducedMotion();
  const reducedByPhone = reduced && preferences.allAnimations;
  const { failure, fail, clear } = useSaveFailure();
  function save(name: MotionPreference, enabled: boolean) {
    clear();
    void saveMotionPreference(name, enabled).catch(fail);
  }
  const animations: { name: Exclude<MotionPreference, "allAnimations" | "composerResize">; label: string }[] = [
    { name: "agentFaces", label: t("mobile.settings.animations.agentFaces") },
    { name: "textReveal", label: t("mobile.settings.animations.textReveal") },
    { name: "searchTransitions", label: t("mobile.settings.animations.searchTransitions") },
  ];
  return (
    <SettingsContent>
      <SettingsSection
        failure={failure}
        footer={reducedByPhone ? t("mobile.settings.animations.motionFooter") : undefined}
      >
        <SettingsPictureChoice<boolean>
          label={t("mobile.settings.animations.title")}
          value={preferences.allAnimations}
          disabled={!preferences.ready}
          options={[
            {
              value: true,
              label: t("mobile.settings.animations.fullMotion"),
              picture: (play) => <MotionPicture full play={play} />,
            },
            {
              value: false,
              label: t("mobile.settings.animations.reduced"),
              picture: (play) => <MotionPicture full={false} play={play} />,
            },
          ]}
          onChange={(enabled) => save("allAnimations", enabled)}
        />
      </SettingsSection>
      <SettingsSection>
        {animations.map(({ name, label }) => (
          <SettingsRow key={name}>
            <SettingsSwitch
              value={preferences[name] && !reduced}
              disabled={!preferences.ready || reduced}
              label={label}
              dark={dark}
              onValueChange={(enabled) => save(name, enabled)}
            />
          </SettingsRow>
        ))}
      </SettingsSection>
    </SettingsContent>
  );
}
