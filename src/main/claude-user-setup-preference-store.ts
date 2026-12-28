import { type ClaudeUserSetupSetting, DEFAULT_CLAUDE_USER_SETUP } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { createEnabledPreferenceStore, type PreferenceStore } from "./preference-file";

export type ClaudeUserSetupPreferenceStore = PreferenceStore<ClaudeUserSetupSetting>;

export function createClaudeUserSetupPreferenceStore(path: string): ClaudeUserSetupPreferenceStore {
  return createEnabledPreferenceStore(path, DEFAULT_CLAUDE_USER_SETUP);
}

export type ClaudeUserSetupControl = ReturnType<typeof claudeUserSetupControl>;

export function claudeUserSetupControl(store: ClaudeUserSetupPreferenceStore, changed: () => void) {
  return {
    get: () => store.get(),
    set: Effect.fn("ClaudeUserSetup.set")(function* (enabled: boolean) {
      const before = store.get().enabled;
      const next = yield* store.set({ enabled });
      if (before !== enabled) changed();
      return next;
    }),
  };
}
