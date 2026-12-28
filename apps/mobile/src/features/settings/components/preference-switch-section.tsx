import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsSwitch } from "@/features/settings/components/settings-controls";
import type { SwitchPreference } from "@/features/settings/model/secure-preference";
import { useSaveFailure } from "@/shared/lib/save-failure";

export function PreferenceSwitchSection({
  title,
  label,
  footer,
  preference,
  save,
  dark,
}: {
  title?: string;
  label: string;
  footer: string;
  preference: SwitchPreference;
  save: (enabled: boolean) => Promise<void>;
  dark: boolean;
}) {
  const { failure, fail, clear } = useSaveFailure();
  return (
    <SettingsSection title={title} failure={failure} footer={footer}>
      <SettingsRow>
        <SettingsSwitch
          value={preference.enabled}
          disabled={!preference.ready || preference.saving}
          label={label}
          dark={dark}
          onValueChange={(enabled) => {
            clear();
            void save(enabled).catch(fail);
          }}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
