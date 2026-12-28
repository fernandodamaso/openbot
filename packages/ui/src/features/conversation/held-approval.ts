import { createEffect, createSignal, untrack } from "solid-js";

export function createHeldApproval<Approval extends object>(scope: () => string) {
  const [held, setHeld] = createSignal<Approval | null>(null);
  createEffect(scope, () => {
    setHeld(null);
  });
  return {
    held,
    hold: (approval: Approval) => (on: boolean) => {
      if (on) setHeld(() => approval);
      else if (untrack(held) === approval) setHeld(null);
    },
  };
}
