import { createRequire } from "node:module";
import type { GlideTalkKey, GlobalShortcutKey } from "@openbot/contracts/ipc";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import type * as Koffi from "koffi";
import { LAYOUT_INDEPENDENT_KEY_CODES } from "./mac-hotkey-probe";

const logger = createOpenBotLogger("shortcut-key-state");
const requireModule = createRequire(import.meta.url);

const APPLICATION_SERVICES_PATH = "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices";
const HID_SYSTEM_STATE = 1;
const EVENT_FLAGS = { shift: 1 << 17, ctrl: 1 << 18, alt: 1 << 19, meta: 1 << 20 } as const;
const WINDOWS_MODIFIER_KEYS = { shift: [0x10], ctrl: [0x11], alt: [0x12], meta: [0x5b, 0x5c] } as const;
const MAC_ANSI_KEY_CODES: ReadonlyMap<string, number> = new Map([
  ["KeyA", 0x00],
  ["KeyS", 0x01],
  ["KeyD", 0x02],
  ["KeyF", 0x03],
  ["KeyH", 0x04],
  ["KeyG", 0x05],
  ["KeyZ", 0x06],
  ["KeyX", 0x07],
  ["KeyC", 0x08],
  ["KeyV", 0x09],
  ["KeyB", 0x0b],
  ["KeyQ", 0x0c],
  ["KeyW", 0x0d],
  ["KeyE", 0x0e],
  ["KeyR", 0x0f],
  ["KeyY", 0x10],
  ["KeyT", 0x11],
  ["Digit1", 0x12],
  ["Digit2", 0x13],
  ["Digit3", 0x14],
  ["Digit4", 0x15],
  ["Digit6", 0x16],
  ["Digit5", 0x17],
  ["Equal", 0x18],
  ["Digit9", 0x19],
  ["Digit7", 0x1a],
  ["Minus", 0x1b],
  ["Digit8", 0x1c],
  ["Digit0", 0x1d],
  ["BracketRight", 0x1e],
  ["KeyO", 0x1f],
  ["KeyU", 0x20],
  ["BracketLeft", 0x21],
  ["KeyI", 0x22],
  ["KeyP", 0x23],
  ["KeyL", 0x25],
  ["KeyJ", 0x26],
  ["Quote", 0x27],
  ["KeyK", 0x28],
  ["Enter", 0x24],
  ["Semicolon", 0x29],
  ["Backslash", 0x2a],
  ["Comma", 0x2b],
  ["Slash", 0x2c],
  ["KeyN", 0x2d],
  ["KeyM", 0x2e],
  ["Period", 0x2f],
  ["Backquote", 0x32],
  ["IntlBackslash", 0x0a],
  ["Fn", 0x3f],
]);
const WINDOWS_KEYS: ReadonlyMap<string, number> = new Map([
  ["Tab", 0x09],
  ["Enter", 0x0d],
  ["Escape", 0x1b],
  ["Space", 0x20],
  ["ArrowLeft", 0x25],
  ["ArrowUp", 0x26],
  ["ArrowRight", 0x27],
  ["ArrowDown", 0x28],
  ["Semicolon", 0xba],
  ["Equal", 0xbb],
  ["Comma", 0xbc],
  ["Minus", 0xbd],
  ["Period", 0xbe],
  ["Slash", 0xbf],
  ["Backquote", 0xc0],
  ["BracketLeft", 0xdb],
  ["Backslash", 0xdc],
  ["BracketRight", 0xdd],
  ["Quote", 0xde],
  ["IntlBackslash", 0xe2],
]);
const WINDOWS_F1 = 0x70;
const MAC_MODIFIER_KEY_CODES = new Set([0x36, 0x37, 0x38, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f]);
const MAC_NON_MODIFIER_KEY_CODES = Array.from({ length: 128 }, (_, code) => code).filter(
  (code) => !MAC_MODIFIER_KEY_CODES.has(code),
);
const WINDOWS_MODIFIER_OR_LOCK_VKS = new Set([
  0x10, 0x11, 0x12, 0x14, 0x5b, 0x5c, 0x90, 0x91, 0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5,
]);
const WINDOWS_NON_MODIFIER_VKS = Array.from({ length: 0xff - 0x08 }, (_, index) => 0x08 + index).filter(
  (vk) => !WINDOWS_MODIFIER_OR_LOCK_VKS.has(vk),
);
const MODIFIERS = ["shift", "ctrl", "alt", "meta"] as const;

type Modifier = (typeof MODIFIERS)[number];

interface KeyStates {
  modifierDown: (modifier: Modifier) => boolean;
  keyDown: (code: string) => boolean;
  anyNonModifierDown: () => boolean;
}

export type ShortcutHold = () => boolean;

let keyStates: KeyStates | null = null;

function macKeyStates(): KeyStates {
  const koffi: typeof Koffi = requireModule("koffi");
  const library = koffi.load(APPLICATION_SERVICES_PATH);
  const keyState = library.func("bool CGEventSourceKeyState(int32_t state, uint16_t key)");
  const flagsState = library.func("uint64_t CGEventSourceFlagsState(int32_t state)");
  return {
    modifierDown: (modifier) => (Number(flagsState(HID_SYSTEM_STATE)) & EVENT_FLAGS[modifier]) !== 0,
    keyDown(code) {
      const key = LAYOUT_INDEPENDENT_KEY_CODES.get(code) ?? MAC_ANSI_KEY_CODES.get(code);
      return key !== undefined && Boolean(keyState(HID_SYSTEM_STATE, key));
    },
    anyNonModifierDown() {
      for (const key of MAC_NON_MODIFIER_KEY_CODES) {
        if (keyState(HID_SYSTEM_STATE, key)) return true;
      }
      return false;
    },
  };
}

function windowsKey(code: string): number | undefined {
  const functionKey = /^F(\d+)$/.exec(code);
  if (functionKey) return WINDOWS_F1 + Number(functionKey[1]) - 1;
  const character = /^(?:Key|Digit)([A-Z0-9])$/.exec(code);
  return character?.[1]?.charCodeAt(0) ?? WINDOWS_KEYS.get(code);
}

function windowsKeyStates(): KeyStates {
  const koffi: typeof Koffi = requireModule("koffi");
  const keyState = koffi.load("user32.dll").func("int16_t __stdcall GetAsyncKeyState(int key)");
  const down = (key: number) => Number(keyState(key)) < 0;
  return {
    modifierDown: (modifier) => WINDOWS_MODIFIER_KEYS[modifier].some(down),
    keyDown(code) {
      const key = windowsKey(code);
      return key !== undefined && down(key);
    },
    anyNonModifierDown() {
      for (const vk of WINDOWS_NON_MODIFIER_VKS) {
        if (down(vk)) return true;
      }
      return false;
    },
  };
}

function readKeyStates(): KeyStates | null {
  if (process.platform === "darwin") keyStates ??= macKeyStates();
  else if (process.platform === "win32") keyStates ??= windowsKeyStates();
  return keyStates;
}

export function holdShortcut(shortcut: GlobalShortcutKey): ShortcutHold | null {
  try {
    const states = readKeyStates();
    if (!states) return null;
    const modifiers = MODIFIERS.filter((modifier) => shortcut[modifier]);
    const readsKey = states.keyDown(shortcut.code);
    if (!readsKey && modifiers.length === 0) return null;
    const held = () => modifiers.every(states.modifierDown) && (!readsKey || states.keyDown(shortcut.code));
    return held() ? held : null;
  } catch (error) {
    logger.warn("Unable to read whether the Glide shortcut is held:", toLogValue(error));
    return null;
  }
}

export function watchKeyDown(code: string): ShortcutHold | null {
  try {
    const states = readKeyStates();
    if (!states) return null;
    return () => states.keyDown(code);
  } catch (error) {
    logger.warn("Unable to read whether a key is held:", toLogValue(error));
    return null;
  }
}

export interface ModifierChordState {
  anyModifierDown: () => boolean;
  extraModifierDown: () => boolean;
  anyNonModifierDown: () => boolean;
}

export function watchModifierChordState(talkKey: GlideTalkKey): ModifierChordState | null {
  try {
    const states = readKeyStates();
    if (!states) return null;
    const includesFn = talkKey.code === "Fn";
    const extraModifiers = MODIFIERS.filter((modifier) => !talkKey[modifier]);
    return {
      anyModifierDown: () => MODIFIERS.some(states.modifierDown) || (includesFn && states.keyDown("Fn")),
      extraModifierDown: () => extraModifiers.some(states.modifierDown),
      anyNonModifierDown: () => states.anyNonModifierDown(),
    };
  } catch (error) {
    logger.warn("Unable to read modifier chord state:", toLogValue(error));
    return null;
  }
}

export function watchTalkKey(talkKey: GlideTalkKey, excludeCode: string | null = null): ShortcutHold | null {
  try {
    const states = readKeyStates();
    if (!states) return null;
    const targetCode = talkKey.code;
    const excluded = excludeCode && excludeCode !== targetCode ? excludeCode : null;
    return () =>
      MODIFIERS.every((modifier) => states.modifierDown(modifier) === talkKey[modifier]) &&
      (targetCode === null || states.keyDown(targetCode)) &&
      (excluded === null || !states.keyDown(excluded));
  } catch (error) {
    logger.warn("Unable to read whether the Glide talk key is held:", toLogValue(error));
    return null;
  }
}
