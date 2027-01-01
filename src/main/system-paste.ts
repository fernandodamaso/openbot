import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import type { WisperPasteResult } from "@openbot/contracts/ipc";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { type Clipboard, ClipboardItem } from "electron";
import type * as Koffi from "koffi";

const logger = createOpenBotLogger("wisper-paste");
const execute = promisify(execFile);
const requireModule = createRequire(import.meta.url);

const APPLICATION_SERVICES_PATH = "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices";
const CORE_FOUNDATION_PATH = "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation";
const MAC_COMBINED_SESSION_STATE = 0;
const MAC_HID_EVENT_TAP = 0;
const MAC_COMMAND_FLAG = 1 << 20;
const MAC_KEY_V = 0x09;
const MAC_KEY_RETURN = 0x24;
const MAC_KEY_HOLD_MS = 20;

const WIN_VK_CONTROL = 0x11;
const WIN_VK_V = 0x56;
const WIN_VK_RETURN = 0x0d;
const WIN_KEYEVENTF_KEYUP = 0x0002;
const WIN_NON_CTRL_MODIFIER_VKS = [0xa4, 0xa5, 0x12, 0xa0, 0xa1, 0x10, 0x5b, 0x5c] as const;
const WIN_ALL_MODIFIER_VKS = [0xa2, 0xa3, 0x11, ...WIN_NON_CTRL_MODIFIER_VKS] as const;
const WIN_MODIFIER_WAIT_MS = 250;
const WIN_MODIFIER_POLL_MS = 15;

const ENTER_DELAY_MS = 35;
const RESTORE_DELAY_MS = 350;

export interface SystemPasteOptions {
  text: string;
  pressEnter: boolean;
  keepInClipboard: boolean;
  clipboard: Pick<Clipboard, "read" | "readText" | "write" | "writeText" | "clear">;
  hasAccessibility: () => boolean;
}

interface MacKeyPoster {
  postKey(keyCode: number, flags: number): Promise<void>;
}

interface WindowsKeyPoster {
  anyModifierDown(): boolean;
  postPaste(): void;
  postEnter(): void;
}

let macPoster: MacKeyPoster | null = null;
let macKeyHeld = false;
let windowsPoster: WindowsKeyPoster | null = null;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isPasteKeyHeld(): boolean {
  return macKeyHeld;
}

function getMacKeyPoster(): MacKeyPoster {
  if (macPoster) return macPoster;
  const koffi: typeof Koffi = requireModule("koffi");
  const appServices = koffi.load(APPLICATION_SERVICES_PATH);
  const coreFoundation = koffi.load(CORE_FOUNDATION_PATH);
  const createSource = appServices.func("void *CGEventSourceCreate(int32_t stateId)");
  const createKeyboardEvent = appServices.func(
    "void *CGEventCreateKeyboardEvent(void *source, uint16_t virtualKey, bool keyDown)",
  );
  const setFlags = appServices.func("void CGEventSetFlags(void *event, uint64_t flags)");
  const postEvent = appServices.func("void CGEventPost(uint32_t tap, void *event)");
  const release = coreFoundation.func("void CFRelease(void *cf)");

  macPoster = {
    async postKey(keyCode: number, flags: number) {
      const source = createSource(MAC_COMBINED_SESSION_STATE);
      const down = createKeyboardEvent(source, keyCode, true);
      const up = createKeyboardEvent(source, keyCode, false);
      try {
        if (down) {
          setFlags(down, flags);
          macKeyHeld = true;
          postEvent(MAC_HID_EVENT_TAP, down);
          await wait(MAC_KEY_HOLD_MS);
        }
        if (up) {
          setFlags(up, flags);
          postEvent(MAC_HID_EVENT_TAP, up);
        }
      } finally {
        macKeyHeld = false;
        if (up) release(up);
        if (down) release(down);
        if (source) release(source);
      }
    },
  };
  return macPoster;
}

function getWindowsKeyPoster(): WindowsKeyPoster {
  if (windowsPoster) return windowsPoster;
  const koffi: typeof Koffi = requireModule("koffi");
  const user32 = koffi.load("user32.dll");
  const keyState = user32.func("int16_t __stdcall GetAsyncKeyState(int key)");
  const keybdEvent = user32.func(
    "void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)",
  );
  const isDown = (vk: number) => Number(keyState(vk)) < 0;
  const releaseModifiers = (vks: readonly number[]) => {
    for (const vk of vks) {
      if (isDown(vk)) keybdEvent(vk, 0, WIN_KEYEVENTF_KEYUP, 0);
    }
  };

  windowsPoster = {
    anyModifierDown() {
      return WIN_ALL_MODIFIER_VKS.some(isDown);
    },
    postPaste() {
      releaseModifiers(WIN_NON_CTRL_MODIFIER_VKS);
      keybdEvent(WIN_VK_CONTROL, 0, 0, 0);
      keybdEvent(WIN_VK_V, 0, 0, 0);
      keybdEvent(WIN_VK_V, 0, WIN_KEYEVENTF_KEYUP, 0);
      keybdEvent(WIN_VK_CONTROL, 0, WIN_KEYEVENTF_KEYUP, 0);
    },
    postEnter() {
      releaseModifiers(WIN_ALL_MODIFIER_VKS);
      keybdEvent(WIN_VK_RETURN, 0, 0, 0);
      keybdEvent(WIN_VK_RETURN, 0, WIN_KEYEVENTF_KEYUP, 0);
    },
  };
  return windowsPoster;
}

async function snapshotClipboard(
  clipboard: SystemPasteOptions["clipboard"],
): Promise<Array<Record<string, Blob>> | null> {
  try {
    const items = await clipboard.read();
    const saved: Array<Record<string, Blob>> = [];
    for (const item of items) {
      const record: Record<string, Blob> = {};
      for (const type of item.types) {
        try {
          const data = await item.getType(type);
          if (data instanceof Blob) record[type] = data;
        } catch {}
      }
      if (Object.keys(record).length > 0) saved.push(record);
    }
    return saved;
  } catch {
    return null;
  }
}

async function restoreClipboard(
  clipboard: SystemPasteOptions["clipboard"],
  expectedText: string,
  snapshot: Array<Record<string, Blob>>,
): Promise<void> {
  try {
    if ((await clipboard.readText()) !== expectedText) return;
    if (snapshot.length > 0) {
      await clipboard.write(snapshot.map((record) => new ClipboardItem(record)));
    } else {
      await clipboard.clear();
    }
  } catch (error) {
    logger.warn("Unable to restore clipboard after Wisper paste:", toLogValue(error));
  }
}

async function sendLinuxPaste(pressEnter: boolean): Promise<void> {
  if (process.env.WAYLAND_DISPLAY) {
    await execute("wtype", ["-M", "ctrl", "-k", "v", "-m", "ctrl"], { timeout: 2_000 });
    if (pressEnter) {
      await wait(ENTER_DELAY_MS);
      await execute("wtype", ["-k", "Return"], { timeout: 2_000 });
    }
    return;
  }
  await execute("xdotool", ["key", "--clearmodifiers", "ctrl+v"], { timeout: 2_000 });
  if (pressEnter) {
    await wait(ENTER_DELAY_MS);
    await execute("xdotool", ["key", "--clearmodifiers", "Return"], { timeout: 2_000 });
  }
}

export async function pasteIntoActiveApp({
  text,
  pressEnter,
  keepInClipboard,
  clipboard,
  hasAccessibility,
}: SystemPasteOptions): Promise<WisperPasteResult> {
  if (!text) return { ok: false, reason: "empty" };
  if (process.platform === "darwin" && !hasAccessibility()) {
    return { ok: false, reason: "permission" };
  }

  const saved = keepInClipboard ? null : await snapshotClipboard(clipboard);

  try {
    await clipboard.writeText(text);
    if (process.platform === "darwin") {
      const poster = getMacKeyPoster();
      await poster.postKey(MAC_KEY_V, MAC_COMMAND_FLAG);
      if (pressEnter) {
        await wait(ENTER_DELAY_MS);
        await poster.postKey(MAC_KEY_RETURN, 0);
      }
    } else if (process.platform === "win32") {
      const poster = getWindowsKeyPoster();
      const deadline = Date.now() + WIN_MODIFIER_WAIT_MS;
      while (poster.anyModifierDown() && Date.now() < deadline) {
        await wait(WIN_MODIFIER_POLL_MS);
      }
      poster.postPaste();
      if (pressEnter) {
        await wait(ENTER_DELAY_MS);
        poster.postEnter();
      }
    } else {
      await sendLinuxPaste(pressEnter);
    }
  } catch (error) {
    logger.warn("Unable to trigger system paste for Wisper:", toLogValue(error));
    if (saved) await restoreClipboard(clipboard, text, saved);
    return { ok: false, reason: "failed" };
  }

  if (saved) {
    setTimeout(() => {
      void restoreClipboard(clipboard, text, saved);
    }, RESTORE_DELAY_MS);
  }
  return { ok: true };
}
