export function startPolling(storage: { setAlarm: (at: number) => void }): void {
  setInterval(() => undefined, 1000); // flag
  globalThis.setInterval(() => undefined, 5000); // flag
  storage.setAlarm(Date.now() + 1000);
}
