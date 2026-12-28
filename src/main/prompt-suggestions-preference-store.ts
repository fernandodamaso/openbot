import { DEFAULT_PROMPT_SUGGESTIONS, type PromptSuggestionsSetting } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { createEnabledPreferenceStore, type PreferenceStore } from "./preference-file";

type PromptSuggestionsPreferenceStore = PreferenceStore<PromptSuggestionsSetting>;

export function createPromptSuggestionsPreferenceStore(path: string): PromptSuggestionsPreferenceStore {
  return createEnabledPreferenceStore(path, DEFAULT_PROMPT_SUGGESTIONS);
}

export type PromptSuggestionsControl = ReturnType<typeof promptSuggestionsControl>;

export function promptSuggestionsControl(store: PromptSuggestionsPreferenceStore) {
  return {
    get: () => store.get(),
    set: Effect.fn("PromptSuggestions.set")(function* (enabled: boolean) {
      return yield* store.set({ enabled });
    }),
  };
}
