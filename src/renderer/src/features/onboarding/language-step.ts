import { createSignal } from "solid-js";

export const LANGUAGE_STEP_STORAGE_KEY = "openbot:language-step-done";

function read(): boolean {
  try {
    return window.localStorage.getItem(LANGUAGE_STEP_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function createLanguageStep() {
  const [done, setDone] = createSignal(read());
  const [reopened, setReopened] = createSignal(false);
  return {
    done,
    reopened,
    reopen(): void {
      setReopened(true);
      setDone(false);
    },
    complete(): void {
      setReopened(false);
      setDone(true);
      try {
        window.localStorage.setItem(LANGUAGE_STEP_STORAGE_KEY, "true");
      } catch {}
    },
  };
}
