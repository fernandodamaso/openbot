import {
  DEFAULT_MEMORY_REVIEW_INTERVAL,
  isMemoryReviewInterval,
  type MemoryReviewPreference,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { PreferenceStore } from "./preference-file";

export type MemoryReviewPreferenceStore = PreferenceStore<MemoryReviewPreference>;

export function createMemoryReviewPreferenceStore(path: string): MemoryReviewPreferenceStore {
  return new PreferenceStore({
    path,
    defaultValue: { interval: DEFAULT_MEMORY_REVIEW_INTERVAL },
    decode: (parsed) =>
      isDynamicRecord(parsed) && parsed.version === 1 && isMemoryReviewInterval(parsed.interval)
        ? { interval: parsed.interval }
        : null,
  });
}
