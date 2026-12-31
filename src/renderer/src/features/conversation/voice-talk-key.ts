import {
  defaultTalkKey,
  type KeyLayout,
  parseTalkKey,
  sameTalkKey,
  serializeTalkKey,
  type TalkKey,
  type TalkKeyBinding,
  type TalkKeyPlatform,
} from "@openbot/ui/features/conversation/talk-key";
import { createSignal } from "solid-js";
import { createShortcutPreference, currentDevicePlatform } from "../../send-shortcut-preference";

function talkPreference(key: string) {
  return createShortcutPreference(
    key,
    parseTalkKey,
    (key) => (key === null ? null : serializeTalkKey(key)),
    import.meta.hot,
  );
}
const preferences = {
  voice: talkPreference("openbot:voice-talk-key"),
  glide: talkPreference("openbot:glide-talk-key"),
  wisper: talkPreference("openbot:wisper-talk-key"),
};

export function defaultScopeTalkKey(platform: TalkKeyPlatform, scope: keyof typeof preferences): TalkKey {
  if (scope === "wisper") {
    if (platform === "darwin") return { ctrl: false, alt: true, shift: true, meta: false, code: null };
    if (platform === "linux") return { ctrl: true, alt: true, shift: false, meta: false, code: "Space" };
    return { ctrl: true, alt: true, shift: false, meta: false, code: null };
  }
  return defaultTalkKey(platform);
}
const [keyLayout, setKeyLayout] = createSignal<KeyLayout | undefined>(undefined);
let layoutAsked = false;

function askKeyLayout(): void {
  if (layoutAsked || !("keyboard" in navigator)) return;
  layoutAsked = true;
  const keyboard = navigator.keyboard;
  if (typeof keyboard !== "object" || keyboard === null || !("getLayoutMap" in keyboard)) return;
  const getLayoutMap = keyboard.getLayoutMap;
  if (typeof getLayoutMap !== "function") return;
  Promise.resolve(getLayoutMap.call(keyboard))
    .then((map: unknown) => {
      if (typeof map !== "object" || map === null || !("get" in map)) return;
      const get = map.get;
      if (typeof get !== "function") return;
      setKeyLayout(() => (code: string) => {
        const character = get.call(map, code);
        return typeof character === "string" && character.length > 0 ? character : undefined;
      });
    })
    .catch(() => undefined);
}

export function useVoiceTalkKey(
  appPlatform?: () => TalkKeyPlatform | undefined,
  scope: keyof typeof preferences = "voice",
): () => TalkKeyBinding {
  askKeyLayout();
  return () => {
    const platform = appPlatform?.() ?? currentDevicePlatform();
    return { key: preferences[scope].mode() ?? defaultScopeTalkKey(platform, scope), platform, layout: keyLayout() };
  };
}

export function setVoiceTalkKey(
  key: TalkKey | null,
  platform: TalkKeyPlatform,
  scope: keyof typeof preferences = "voice",
): void {
  const saved = key && !sameTalkKey(key, defaultScopeTalkKey(platform, scope)) ? key : null;
  preferences[scope].save(saved);
}

const FN_KEY_POLL_MS = 25;

export function watchDesktopFnKey(onChange: (down: boolean) => void): () => void {
  const readFnKey = window.openbot?.wisper?.fnKeyDown;
  if (!readFnKey) return () => undefined;
  let active = true;
  let inFlight = false;
  let wasDown = false;
  const poll = () => {
    if (!active || inFlight) return;
    inFlight = true;
    void readFnKey()
      .then((down) => {
        if (!active || down === wasDown) return;
        wasDown = down;
        onChange(down);
      })
      .catch(() => undefined)
      .finally(() => {
        inFlight = false;
      });
  };
  poll();
  const timer = setInterval(poll, FN_KEY_POLL_MS);
  return () => {
    active = false;
    clearInterval(timer);
  };
}
