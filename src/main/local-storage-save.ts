import { session } from "electron";

const SAVE_DELAY_MS = 1_000;

let saveScheduled = false;

export function saveLocalStorageSoon(): void {
  if (saveScheduled) return;
  saveScheduled = true;
  setTimeout(() => {
    saveScheduled = false;
    session.defaultSession.flushStorageData();
  }, SAVE_DELAY_MS);
}
