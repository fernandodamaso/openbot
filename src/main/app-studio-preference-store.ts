import { type AppStudioSetting, DEFAULT_APP_STUDIO } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { createEnabledPreferenceStore, type PreferenceStore } from "./preference-file";

type AppStudioPreferenceStore = PreferenceStore<AppStudioSetting>;

export function createAppStudioPreferenceStore(path: string): AppStudioPreferenceStore {
  return createEnabledPreferenceStore(path, DEFAULT_APP_STUDIO);
}

export type AppStudioControl = ReturnType<typeof appStudioControl>;

export function appStudioControl(store: AppStudioPreferenceStore) {
  return {
    get: () => store.get(),
    set: Effect.fn("AppStudio.set")(function* (enabled: boolean) {
      return yield* store.set({ enabled });
    }),
  };
}
