import { type AppLanguage, DEFAULT_APP_LANGUAGE, isAppLanguage } from "@openbot/contracts/app-language";
import { loadLocale, resolveLocale } from "@openbot/i18n";
import { createSignal, onCleanup } from "solid-js";
import { WEB_LANGUAGE_STORAGE_KEY as STORAGE_KEY } from "./web-language-storage-key";

function read(): AppLanguage {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return isAppLanguage(value) ? value : DEFAULT_APP_LANGUAGE;
  } catch {
    return DEFAULT_APP_LANGUAGE;
  }
}

export function loadSavedLanguage(): Promise<void> {
  return loadLocale(resolveLocale(read(), navigator.language));
}

export function createWebLanguagePreference() {
  const [language, setStoredLanguage] = createSignal<AppLanguage>(read());
  function listen(event: StorageEvent): void {
    if (event.key === STORAGE_KEY) setStoredLanguage(read());
  }
  window.addEventListener("storage", listen);
  onCleanup(() => window.removeEventListener("storage", listen));

  return {
    language,
    setLanguage(value: AppLanguage): void {
      setStoredLanguage(value);
      try {
        window.localStorage.setItem(STORAGE_KEY, value);
      } catch {}
    },
  };
}
