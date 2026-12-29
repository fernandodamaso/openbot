import { type Accessor, createEffect, createSignal } from "solid-js";

export interface SaveLock {
  locked: Accessor<boolean>;
  hold: (save: Promise<unknown>) => void;
}

export function createSaveLock(scope: () => unknown): SaveLock {
  const [locked, setLocked] = createSignal(false);
  let latest = 0;
  createEffect(scope, () => {
    latest += 1;
    setLocked(false);
  });
  return {
    locked,
    hold(save) {
      const held = ++latest;
      setLocked(true);
      void save.finally(() => {
        if (held === latest) setLocked(false);
      });
    },
  };
}
