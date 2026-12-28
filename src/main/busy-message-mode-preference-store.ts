import { type BusyMessageModePreference, DEFAULT_BUSY_MESSAGE_MODE, isBusyMessageMode } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { PreferenceStore } from "./preference-file";

export type BusyMessageModePreferenceStore = PreferenceStore<BusyMessageModePreference>;

export function createBusyMessageModePreferenceStore(path: string): BusyMessageModePreferenceStore {
  return new PreferenceStore({
    path,
    defaultValue: { mode: DEFAULT_BUSY_MESSAGE_MODE },
    decode: (parsed) =>
      isDynamicRecord(parsed) && parsed.version === 1 && isBusyMessageMode(parsed.mode) ? { mode: parsed.mode } : null,
  });
}
