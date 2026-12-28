import { type CacheExpiryCompactionSetting, DEFAULT_CACHE_EXPIRY_COMPACTION } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { createEnabledPreferenceStore, type PreferenceStore } from "./preference-file";

type CacheExpiryCompactionPreferenceStore = PreferenceStore<CacheExpiryCompactionSetting>;

export function createCacheExpiryCompactionPreferenceStore(path: string): CacheExpiryCompactionPreferenceStore {
  return createEnabledPreferenceStore(path, DEFAULT_CACHE_EXPIRY_COMPACTION);
}

export type CacheExpiryCompactionControl = ReturnType<typeof cacheExpiryCompactionControl>;

export function cacheExpiryCompactionControl(store: CacheExpiryCompactionPreferenceStore) {
  return {
    get: () => store.get(),
    set: Effect.fn("CacheExpiryCompaction.set")(function* (enabled: boolean) {
      return yield* store.set({ enabled });
    }),
  };
}
