export function saveLocalStorageToDisk(): void {
  void window.openbot?.saveLocalStorage().catch(() => undefined);
}
