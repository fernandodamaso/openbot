import type { RetentionPolicy, RetentionPreview } from "@openbot/contracts/ipc";
import { createEffect, createSignal, createStore, untrack } from "solid-js";
import type { FilesPort } from "./files-port";

export interface ServerRetentionTarget {
  serverId: string;
  shown: boolean;
}

export type RetentionDraft = ReturnType<typeof createRetentionDraft>;

export function createRetentionDraft() {
  const [held, setHeld] = createSignal<{ serverId: string; policy: RetentionPolicy } | null>(null);
  return {
    held: () => held() !== null,
    read(serverId: string): RetentionPolicy | null {
      const current = held();
      return current?.serverId === serverId ? current.policy : null;
    },
    write(serverId: string, policy: RetentionPolicy | null): void {
      setHeld((current) => {
        if (policy) return { serverId, policy };
        return current?.serverId === serverId ? null : current;
      });
    },
    clear: () => setHeld(null),
  };
}

export function createServerRetention(
  target: () => ServerRetentionTarget,
  calls: () => FilesPort,
  draft: RetentionDraft,
) {
  const [state, setState] = createStore<{ policy: RetentionPolicy | null; loadFailed: boolean }>({
    policy: null,
    loadFailed: false,
  });
  let generation = 0;
  const show = (policy: RetentionPolicy | null) =>
    setState((draft) => {
      draft.policy = policy;
      draft.loadFailed = false;
    });

  createEffect(
    () => {
      const { serverId, shown } = target();
      return shown ? serverId : undefined;
    },
    (serverId) => {
      const current = ++generation;
      show(null);
      if (serverId === undefined) return;
      untrack(calls)
        .retention?.getRetention(serverId)
        .then((policy) => {
          if (current === generation) show(policy);
        })
        .catch(() => {
          if (current !== generation) return;
          setState((draft) => {
            draft.loadFailed = true;
          });
        });
    },
  );

  return {
    state,
    async preview(policy: RetentionPolicy): Promise<RetentionPreview | null> {
      return (await calls().retention?.previewRetention(policy, target().serverId)) ?? null;
    },
    async save(policy: RetentionPolicy): Promise<void> {
      const current = ++generation;
      const { serverId } = target();
      const saved = await calls().retention?.setRetention(policy, serverId);
      if (!saved || current !== generation) return;
      show(saved);
      draft.write(serverId, null);
    },
  };
}
