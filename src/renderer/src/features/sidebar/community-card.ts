import { createSignal } from "solid-js";
import { readStored, writeStored } from "../../stored-value";

export function createCardVisibility(storageKey: string) {
  const [dismissed, setDismissed] = createSignal(readStored(storageKey) === "true");
  return {
    dismissed,
    dismiss: () => {
      setDismissed(true);
      writeStored(storageKey, "true");
    },
  };
}

export const createCommunityCardVisibility = () => createCardVisibility("openbot:community-card-dismissed");
