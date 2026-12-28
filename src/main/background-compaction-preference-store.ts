import { type BackgroundCompactionSetting, DEFAULT_BACKGROUND_COMPACTION } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { createEnabledPreferenceStore, type PreferenceStore } from "./preference-file";

type BackgroundCompactionPreferenceStore = PreferenceStore<BackgroundCompactionSetting>;

export function createBackgroundCompactionPreferenceStore(path: string): BackgroundCompactionPreferenceStore {
  return createEnabledPreferenceStore(path, DEFAULT_BACKGROUND_COMPACTION);
}

export type BackgroundCompactionControl = ReturnType<typeof backgroundCompactionControl>;

export function backgroundCompactionControl(
  store: BackgroundCompactionPreferenceStore,
  changed: (enabled: boolean) => void,
) {
  return {
    get: () => store.get(),
    set: Effect.fn("BackgroundCompaction.set")(function* (enabled: boolean) {
      const saved = yield* store.set({ enabled });
      changed(saved.enabled);
      return saved;
    }),
  };
}
