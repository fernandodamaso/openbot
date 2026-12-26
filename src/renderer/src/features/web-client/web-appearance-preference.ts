import { type AppAppearance, DEFAULT_APP_APPEARANCE, isAppAppearance } from "@openbot/contracts/app-appearance";
import { createEffect, createSignal, onCleanup } from "solid-js";
import { syncColorScheme } from "../../color-scheme";
import { WEB_APPEARANCE_STORAGE_KEY as STORAGE_KEY } from "./web-appearance-boot";

function read(): AppAppearance {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return isAppAppearance(value) ? value : DEFAULT_APP_APPEARANCE;
  } catch {
    return DEFAULT_APP_APPEARANCE;
  }
}

export function showSavedAppearance(): () => void {
  return syncColorScheme(() => read()).stop;
}

export function createWebAppearancePreference() {
  const [appearance, setStoredAppearance] = createSignal<AppAppearance>(read());
  const scheme = syncColorScheme(appearance);
  createEffect(appearance, () => scheme.refresh());
  function listen(event: StorageEvent): void {
    if (event.key === STORAGE_KEY || event.key === null) setStoredAppearance(read());
  }
  window.addEventListener("storage", listen);
  onCleanup(() => {
    window.removeEventListener("storage", listen);
    scheme.stop();
  });

  return {
    appearance,
    setAppearance(value: AppAppearance): void {
      setStoredAppearance(value);
      try {
        window.localStorage.setItem(STORAGE_KEY, value);
      } catch {}
    },
  };
}
