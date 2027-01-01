import type { BrowserPreview } from "@openbot/contracts/ipc";

const RETRY_DELAYS_MS = [500, 1_500, 3_000];

export function captureBrowserPreview(
  capture: () => Promise<BrowserPreview>,
  settled: (preview: BrowserPreview | null) => void,
): () => void {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function attempt(failures: number): void {
    void Promise.resolve()
      .then(capture)
      .then(
        (preview) => {
          if (active) settled(preview);
        },
        () => {
          if (!active) return;
          const delay = RETRY_DELAYS_MS[failures];
          if (delay === undefined) settled(null);
          else timer = setTimeout(() => attempt(failures + 1), delay);
        },
      );
  }
  attempt(0);
  return () => {
    active = false;
    clearTimeout(timer);
  };
}
