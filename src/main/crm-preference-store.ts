import { type CrmSettings, DEFAULT_CRM_SETTINGS } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { CrmError, type CrmSettingsStore } from "../backend/crm/crm-handle";
import { createEnabledPreferenceStore, type PreferenceStore } from "./preference-file";

export function createCrmPreferenceStore(path: string): PreferenceStore<CrmSettings> {
  return createEnabledPreferenceStore(path, DEFAULT_CRM_SETTINGS);
}

export function crmSettingsStore(store: PreferenceStore<CrmSettings>): CrmSettingsStore {
  return {
    get: () => store.get(),
    set: (settings) =>
      store
        .set({ enabled: settings.enabled })
        .pipe(
          Effect.mapError(() => new CrmError({ code: "refused", message: sourceText("error.crm.settingsSaveFailed") })),
        ),
  };
}
