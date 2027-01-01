import { DEFAULT_GLIDE_PREFERENCES, type GlidePreferences, isGlidePreferences } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { createSignal } from "solid-js";

const STORAGE_KEY = "openbot:glide-preferences";
const WELCOME_KEY = "openbot:glide-welcome";
const GLIDE_KEYS = [
  "input",
  "screen",
  "replySize",
  "replyColor",
  "model",
  "fastMode",
  "ultrafast",
  "speakReplies",
] as const satisfies readonly (keyof GlidePreferences)[];

function copyChoice<K extends keyof GlidePreferences>(
  choices: Partial<GlidePreferences>,
  preferences: GlidePreferences,
  key: K,
): void {
  choices[key] = preferences[key];
}

function choicesFrom(saved: unknown): Partial<GlidePreferences> {
  if (!isDynamicRecord(saved)) return {};
  const choices: Partial<GlidePreferences> = {};
  for (const key of GLIDE_KEYS) {
    if (!Object.hasOwn(saved, key)) continue;
    const candidate = { ...DEFAULT_GLIDE_PREFERENCES, [key]: saved[key] };
    if (isGlidePreferences(candidate)) copyChoice(choices, candidate, key);
  }
  if (!choices.input && Object.hasOwn(saved, "input")) choices.input = "muted";
  if (choices.screen === undefined && Object.hasOwn(saved, "screen")) choices.screen = false;
  return choices;
}

function readChoices(): Partial<GlidePreferences> {
  try {
    return choicesFrom(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

let choices = readChoices();
const [preferences, setPreferences] = createSignal<GlidePreferences>({ ...DEFAULT_GLIDE_PREFERENCES, ...choices });

export const glidePreferences = preferences;

if (typeof window !== "undefined") {
  const refresh = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    choices = readChoices();
    setPreferences({ ...DEFAULT_GLIDE_PREFERENCES, ...choices });
  };
  window.addEventListener("storage", refresh);
  import.meta.hot?.dispose(() => window.removeEventListener("storage", refresh));
}

export function changeGlidePreferences(patch: Partial<GlidePreferences>): void {
  choices = { ...choices, ...patch };
  setPreferences({ ...DEFAULT_GLIDE_PREFERENCES, ...choices });
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(choices));
  } catch {}
}

export function needsGlideWelcome(): boolean {
  try {
    return window.localStorage.getItem(WELCOME_KEY) !== "seen";
  } catch {
    return true;
  }
}

export function markGlideWelcomeSeen(): void {
  try {
    window.localStorage.setItem(WELCOME_KEY, "seen");
  } catch {}
}
