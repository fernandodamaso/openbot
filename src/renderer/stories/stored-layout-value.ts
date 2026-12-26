import { onCleanup } from "solid-js";

export function useStoredLayoutValue(key: string, value: string | null): void {
  const previous = window.localStorage.getItem(key);
  if (value === null) window.localStorage.removeItem(key);
  else window.localStorage.setItem(key, value);
  onCleanup(() => {
    if (previous === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, previous);
  });
}
