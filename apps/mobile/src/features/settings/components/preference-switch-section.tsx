import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsSwitch } from "@/features/settings/components/settings-controls";
import type { SwitchPreference } from "@/features/settings/model/secure-preference";
import { useSaveFailure } from "@/shared/lib/save-failure";

export interface PreferenceSwitch {
  label: string;
  description?: string;
  preference: Pick<SwitchPreference, "enabled" | "ready"> & Partial<Pick<SwitchPreference, "saving">>;
  save: (enabled: boolean) => Promise<void>;
}

export function PreferenceSwitchSection({
  title,
  switches,
  dark,
}: {
  title?: string;
  switches: readonly PreferenceSwitch[];
  dark: boolean;
}) {
  const { failure, fail, clear } = useSaveFailure();
  return (
    <SettingsSection title={title} failure={failure}>
      {switches.map(({ label, description, preference, save }) => (
        <SettingsRow key={label} description={description}>
          <SettingsSwitch
            value={preference.enabled}
            disabled={!preference.ready || preference.saving === true}
            label={label}
            dark={dark}
            onValueChange={(enabled) => {
              clear();
              void save(enabled).catch(fail);
            }}
          />
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}
