import { createSignal, onCleanup } from "solid-js";

export function createCopied(write: () => Promise<void>, resetMs = 1_600) {
  const [copied, setCopied] = createSignal(false);
  let reset: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(reset));
  const copy = async () => {
    try {
      await write();
    } catch {
      return;
    }
    setCopied(true);
    clearTimeout(reset);
    reset = setTimeout(() => setCopied(false), resetMs);
  };
  return { copied, copy };
}
