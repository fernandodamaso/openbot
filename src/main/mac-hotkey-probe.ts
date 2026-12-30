import { createRequire } from "node:module";
import type { GlobalShortcutKey } from "@openbot/contracts/ipc";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import type * as Koffi from "koffi";

const logger = createOpenBotLogger("mac-hotkey-probe");
const requireModule = createRequire(import.meta.url);

const CARBON_PATH = "/System/Library/Frameworks/Carbon.framework/Carbon";
const CORE_FOUNDATION_PATH = "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation";
const CF_STRING_UTF8 = 0x08000100;
const CF_NUMBER_INT = 9;
const EVENT_HOT_KEY_EXCLUSIVE = 1;
const EVENT_HOT_KEY_EXISTS = -9878;
const PROBE_SIGNATURE = 0x4f425354;

const CARBON_MODIFIERS = { meta: 1 << 8, shift: 1 << 9, alt: 1 << 11, ctrl: 1 << 12 } as const;

export const LAYOUT_INDEPENDENT_KEY_CODES: ReadonlyMap<string, number> = new Map([
  ["Space", 49],
  ["Escape", 53],
  ["Tab", 48],
  ["ArrowUp", 126],
  ["ArrowDown", 125],
  ["ArrowLeft", 123],
  ["ArrowRight", 124],
  ["F1", 122],
  ["F2", 120],
  ["F3", 99],
  ["F4", 118],
  ["F5", 96],
  ["F6", 97],
  ["F7", 98],
  ["F8", 100],
  ["F9", 101],
  ["F10", 109],
  ["F11", 103],
  ["F12", 111],
  ["F13", 105],
  ["F14", 107],
  ["F15", 113],
  ["F16", 106],
  ["F17", 64],
  ["F18", 79],
  ["F19", 80],
  ["F20", 90],
]);

interface CarbonHotKeys {
  register: (
    keyCode: number,
    modifiers: number,
    id: { signature: number; id: number },
    target: unknown,
    options: number,
    reference: [unknown],
  ) => number;
  unregister: (reference: unknown) => number;
  applicationTarget: () => unknown;
}

interface SystemShortcut {
  keyCode: number;
  modifiers: number;
}

interface MacSystemKeyboard {
  enabledShortcuts: () => SystemShortcut[];
  keyboardInputSources: () => number;
}

let carbon: CarbonHotKeys | null = null;
let systemKeyboard: MacSystemKeyboard | null = null;

function macSystemKeyboard(): MacSystemKeyboard {
  if (systemKeyboard) return systemKeyboard;
  const koffi: typeof Koffi = requireModule("koffi");
  const carbonLibrary = koffi.load(CARBON_PATH);
  const foundation = koffi.load(CORE_FOUNDATION_PATH);
  const copyShortcuts = carbonLibrary.func("int32_t CopySymbolicHotKeys(_Out_ void **shortcuts)");
  const copyInputSources = carbonLibrary.func("void *TISCreateInputSourceList(void *properties, bool includeAll)");
  const inputSourceProperty = carbonLibrary.func("void *TISGetInputSourceProperty(void *source, void *key)");
  const arrayCount = foundation.func("long CFArrayGetCount(void *array)");
  const arrayValue = foundation.func("void *CFArrayGetValueAtIndex(void *array, long index)");
  const dictionaryValue = foundation.func("void *CFDictionaryGetValue(void *dictionary, void *key)");
  const numberValue = foundation.func("bool CFNumberGetValue(void *number, long type, _Out_ int *value)");
  const booleanValue = foundation.func("bool CFBooleanGetValue(void *boolean)");
  const equal = foundation.func("bool CFEqual(void *left, void *right)");
  const release = foundation.func("void CFRelease(void *object)");
  const createString = foundation.func(
    "void *CFStringCreateWithCString(void *allocator, const char *text, uint32_t encoding)",
  );
  const string = (text: string) => createString(null, text, CF_STRING_UTF8);
  const keyCodeKey = string("kHISymbolicHotKeyCode");
  const modifiersKey = string("kHISymbolicHotKeyModifiers");
  const enabledKey = string("kHISymbolicHotKeyEnabled");
  const categoryKey = string("TISPropertyInputSourceCategory");
  const selectableKey = string("TISPropertyInputSourceIsSelectCapable");
  const keyboardCategory = string("TISCategoryKeyboardInputSource");
  const items = (array: unknown): unknown[] =>
    Array.from({ length: Number(arrayCount(array)) }, (_, index) => arrayValue(array, index));
  const isTrue = (value: unknown): boolean => Boolean(value && booleanValue(value));
  const integer = (value: unknown): number | null => {
    const result: [number] = [0];
    return value && numberValue(value, CF_NUMBER_INT, result) ? result[0] : null;
  };
  systemKeyboard = {
    enabledShortcuts() {
      const reference: [unknown] = [null];
      if (copyShortcuts(reference) !== 0 || !reference[0]) return [];
      try {
        return items(reference[0]).flatMap((item) => {
          const keyCode = integer(dictionaryValue(item, keyCodeKey));
          const modifiers = integer(dictionaryValue(item, modifiersKey));
          const enabled = isTrue(dictionaryValue(item, enabledKey));
          return enabled && keyCode !== null && modifiers !== null ? [{ keyCode, modifiers }] : [];
        });
      } finally {
        release(reference[0]);
      }
    },
    keyboardInputSources() {
      const sources = copyInputSources(null, false);
      if (!sources) return 0;
      try {
        return items(sources).filter((source) => {
          const category = inputSourceProperty(source, categoryKey);
          return category && equal(category, keyboardCategory) && isTrue(inputSourceProperty(source, selectableKey));
        }).length;
      } finally {
        release(sources);
      }
    },
  };
  return systemKeyboard;
}

function carbonHotKeys(): CarbonHotKeys {
  if (carbon) return carbon;
  const koffi: typeof Koffi = requireModule("koffi");
  const library = koffi.load(CARBON_PATH);
  koffi.struct("OpenBotEventHotKeyID", { signature: "uint32_t", id: "uint32_t" });
  carbon = {
    register: library.func(
      "int32_t RegisterEventHotKey(uint32_t keyCode, uint32_t modifiers, OpenBotEventHotKeyID id, void *target, uint32_t options, _Out_ void **reference)",
    ),
    unregister: library.func("int32_t UnregisterEventHotKey(void *reference)"),
    applicationTarget: library.func("void *GetApplicationEventTarget()"),
  };
  return carbon;
}

function carbonModifiers(shortcut: GlobalShortcutKey): number {
  let modifiers = 0;
  if (shortcut.ctrl) modifiers |= CARBON_MODIFIERS.ctrl;
  if (shortcut.alt) modifiers |= CARBON_MODIFIERS.alt;
  if (shortcut.shift) modifiers |= CARBON_MODIFIERS.shift;
  if (shortcut.meta) modifiers |= CARBON_MODIFIERS.meta;
  return modifiers;
}

const INPUT_SOURCE_SHORTCUT_MODIFIERS: ReadonlySet<number> = new Set([
  CARBON_MODIFIERS.ctrl,
  CARBON_MODIFIERS.ctrl | CARBON_MODIFIERS.alt,
]);

function usedByMacOs(keyCode: number, modifiers: number): boolean {
  const keyboard = macSystemKeyboard();
  const enabled = keyboard
    .enabledShortcuts()
    .some((shortcut) => shortcut.keyCode === keyCode && shortcut.modifiers === modifiers);
  const changesInputSource =
    keyCode === LAYOUT_INDEPENDENT_KEY_CODES.get("Space") && INPUT_SOURCE_SHORTCUT_MODIFIERS.has(modifiers);
  return enabled && (!changesInputSource || keyboard.keyboardInputSources() > 1);
}

export function macHotkeyInUse(shortcut: GlobalShortcutKey): boolean {
  if (process.platform !== "darwin") return false;
  const keyCode = LAYOUT_INDEPENDENT_KEY_CODES.get(shortcut.code);
  if (keyCode === undefined) return false;
  try {
    if (usedByMacOs(keyCode, carbonModifiers(shortcut))) return true;
    const api = carbonHotKeys();
    const reference: [unknown] = [null];
    const status = api.register(
      keyCode,
      carbonModifiers(shortcut),
      { signature: PROBE_SIGNATURE, id: 1 },
      api.applicationTarget(),
      EVENT_HOT_KEY_EXCLUSIVE,
      reference,
    );
    if (reference[0]) api.unregister(reference[0]);
    return status === EVENT_HOT_KEY_EXISTS;
  } catch (error) {
    logger.warn("Unable to check whether macOS or another app uses the shortcut:", toLogValue(error));
    return false;
  }
}
