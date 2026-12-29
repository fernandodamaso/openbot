import * as SecureStore from "expo-secure-store";
import { z } from "zod";
import { create } from "zustand";

const VALUE_LIMIT = 2048;

const allowedSchema = z.array(z.string().min(1));

function serverOf(entry: string): string {
  return entry.slice(0, entry.indexOf("\n"));
}

function sameKeys(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function createAlwaysAllowedStore(storageKey: string, droppedFirst: (entry: string) => boolean = () => false) {
  function withinStoreLimit(keys: readonly string[]): string[] {
    const kept = [...keys];
    while (kept.length > 0 && JSON.stringify(kept).length > VALUE_LIMIT)
      kept.splice(Math.max(kept.findIndex(droppedFirst), 0), 1);
    return kept;
  }

  function decode(raw: string | null): string[] {
    try {
      const parsed = allowedSchema.safeParse(JSON.parse(raw ?? "[]"));
      return parsed.success ? withinStoreLimit(parsed.data) : [];
    } catch {
      return [];
    }
  }

  const useStore = create<{ keys: readonly string[] }>(() => ({ keys: [] }));
  let hydrated = false;
  let generation = 0;
  let writeQueue: Promise<void> = Promise.resolve();
  let pendingAddition = false;
  const pendingOps: ((keys: string[]) => string[])[] = [];

  function enqueueWrite(work: () => Promise<void>): void {
    writeQueue = writeQueue.then(work, work).catch(() => undefined);
  }

  function finishHydration(saved: string[], expected: number, readFailed: boolean): void {
    if (generation !== expected) return;
    hydrated = true;
    let next = saved;
    const hadPending = pendingOps.length > 0;
    const hasAddition = pendingAddition;
    pendingAddition = false;
    for (const apply of pendingOps.splice(0)) next = withinStoreLimit(apply(next));
    useStore.setState({ keys: next });
    if (hadPending && (readFailed ? hasAddition : !sameKeys(saved, next))) {
      const serialized = JSON.stringify(next);
      enqueueWrite(async () => {
        if (generation !== expected) return;
        await SecureStore.setItemAsync(storageKey, serialized);
      });
    }
  }

  const started = generation;
  void SecureStore.getItemAsync(storageKey).then(
    (raw) => finishHydration(decode(raw), started, false),
    () => finishHydration([], started, true),
  );

  function update(transform: (keys: string[]) => string[], addsItem = false): void {
    const current = useStore.getState().keys;
    const kept = withinStoreLimit(transform([...current]));
    if (!hydrated) {
      if (addsItem) pendingAddition = true;
      pendingOps.push(transform);
      if (!sameKeys(current, kept)) useStore.setState({ keys: kept });
      return;
    }
    if (sameKeys(current, kept)) return;
    useStore.setState({ keys: kept });
    const expected = generation;
    const serialized = JSON.stringify(kept);
    enqueueWrite(async () => {
      if (generation !== expected) return;
      await SecureStore.setItemAsync(storageKey, serialized);
    });
  }

  return {
    useAllowed: (entry: string | undefined): boolean =>
      useStore((state) => (entry ? state.keys.includes(entry) : false)),
    set: (entry: string, allowed: boolean): void => {
      update((keys) => {
        const rest = keys.filter((candidate) => candidate !== entry);
        return allowed ? [...rest, entry] : rest;
      }, allowed);
    },
    forget: (serverIds: ReadonlySet<string>): void => {
      update((keys) => keys.filter((entry) => !serverIds.has(serverOf(entry))));
    },
    retain: (serverIds: readonly string[]): void => {
      update((keys) => keys.filter((entry) => serverIds.includes(serverOf(entry))));
    },
    clear: (): void => {
      generation += 1;
      hydrated = true;
      pendingAddition = false;
      pendingOps.length = 0;
      useStore.setState({ keys: [] });
      enqueueWrite(() => SecureStore.deleteItemAsync(storageKey));
    },
  };
}
