import { DEFAULT_WISPER_PREFERENCES, isWisperPreferences, type WisperPreferences } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { createSignal } from "solid-js";

const STORAGE_KEY = "openbot:wisper-preferences";
const WISPER_KEYS = [
  "enabled",
  "mode",
  "overlayStyle",
  "idleBehavior",
  "doneHoldMs",
  "keepMicWarm",
  "microphoneId",
  "pressEnter",
  "keepInClipboard",
] as const satisfies readonly (keyof WisperPreferences)[];

function copyChoice<K extends keyof WisperPreferences>(
  choices: Partial<WisperPreferences>,
  preferences: WisperPreferences,
  key: K,
): void {
  choices[key] = preferences[key];
}

function choicesFrom(saved: unknown): Partial<WisperPreferences> {
  if (!isDynamicRecord(saved)) return {};
  const choices: Partial<WisperPreferences> = {};
  for (const key of WISPER_KEYS) {
    if (!Object.hasOwn(saved, key)) continue;
    const candidate = { ...DEFAULT_WISPER_PREFERENCES, [key]: saved[key] };
    if (isWisperPreferences(candidate)) copyChoice(choices, candidate, key);
  }
  return choices;
}

function readChoices(): Partial<WisperPreferences> {
  try {
    return choicesFrom(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

let choices = readChoices();
const [preferences, setPreferences] = createSignal<WisperPreferences>({ ...DEFAULT_WISPER_PREFERENCES, ...choices });

const [recordingTalkKey, setRecordingTalkKey] = createSignal(false);

export const wisperPreferences = preferences;
export const wisperRecordingTalkKey = recordingTalkKey;

export function setWisperRecordingTalkKey(recording: boolean): void {
  setRecordingTalkKey(recording);
}

if (typeof window !== "undefined") {
  const refresh = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    choices = readChoices();
    setPreferences({ ...DEFAULT_WISPER_PREFERENCES, ...choices });
  };
  window.addEventListener("storage", refresh);
  import.meta.hot?.dispose(() => window.removeEventListener("storage", refresh));
}

export function changeWisperPreferences(patch: Partial<WisperPreferences>): void {
  choices = { ...choices, ...patch };
  setPreferences({ ...DEFAULT_WISPER_PREFERENCES, ...choices });
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(choices));
  } catch {}
}
