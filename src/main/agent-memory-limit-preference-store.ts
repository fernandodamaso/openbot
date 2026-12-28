import {
  type AgentMemoryLimitPreference,
  DEFAULT_AGENT_MEMORY_LIMIT,
  isAgentMemoryLimit,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { type PreferenceFileFailure, PreferenceStore } from "./preference-file";

type AgentMemoryLimitPreferenceStore = PreferenceStore<AgentMemoryLimitPreference>;

export function createAgentMemoryLimitPreferenceStore(path: string): AgentMemoryLimitPreferenceStore {
  return new PreferenceStore({
    path,
    defaultValue: { limit: DEFAULT_AGENT_MEMORY_LIMIT },
    decode: (parsed) =>
      isDynamicRecord(parsed) && parsed.version === 1 && isAgentMemoryLimit(parsed.limit)
        ? { limit: parsed.limit }
        : null,
  });
}

export interface AgentMemoryLimitSetting {
  get(): AgentMemoryLimitPreference;
  set(preference: AgentMemoryLimitPreference): Effect.Effect<AgentMemoryLimitPreference, PreferenceFileFailure>;
  subscribe(listener: (preference: AgentMemoryLimitPreference) => void): () => void;
}

export function reloadingAgentMemoryLimit(
  store: AgentMemoryLimitPreferenceStore,
  agents: { memoryLimitChanged(): void },
): AgentMemoryLimitSetting {
  const listeners = new Set<(preference: AgentMemoryLimitPreference) => void>();
  return {
    get: () => store.get(),
    set: (preference) =>
      store.set(preference).pipe(
        Effect.tap((saved) =>
          Effect.sync(() => {
            agents.memoryLimitChanged();
            for (const listener of listeners) listener(saved);
          }),
        ),
      ),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
