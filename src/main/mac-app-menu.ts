import { createRequire } from "node:module";
import { Effect } from "effect";
import type * as Koffi from "koffi";

export interface AppMenus {
  press: (pid: number, path: readonly string[]) => Effect.Effect<boolean>;
}

type AsyncStatus = (error: unknown, status: number) => void;

const requireModule = createRequire(import.meta.url);
const UTF8 = 0x08000100;
const MESSAGE_SECONDS = 0.15;
const READ_MS = 300;
const MAX_TITLE = 200;
const ABSENT = new Set([-25205, -25212]);
const SENT = new Set([0, -25204]);

class MenuReadStopped extends Error {}

function menuLibrary() {
  const koffi: typeof Koffi = requireModule("koffi");
  const ax = koffi.load("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices");
  const cf = koffi.load("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation");
  const trusted = ax.func("bool AXIsProcessTrusted()");
  const application = ax.func("void *AXUIElementCreateApplication(int32_t)");
  const setMessagingTimeout = ax.func("int32_t AXUIElementSetMessagingTimeout(void *, float)");
  const copy = ax.func("int32_t AXUIElementCopyAttributeValue(void *, void *, _Out_ void **)");
  const perform = ax.func("int32_t AXUIElementPerformAction(void *, void *)");
  const type = cf.func("unsigned long CFGetTypeID(void *)");
  const stringType = cf.func("unsigned long CFStringGetTypeID()");
  const arrayType = cf.func("unsigned long CFArrayGetTypeID()");
  const booleanType = cf.func("unsigned long CFBooleanGetTypeID()");
  const makeString = cf.func("void *CFStringCreateWithCString(void *, const char *, uint32_t)");
  const stringLength = cf.func("long CFStringGetLength(void *)");
  const getString = cf.func("bool CFStringGetCString(void *, char *, long, uint32_t)");
  const arrayLength = cf.func("long CFArrayGetCount(void *)");
  const arrayValue = cf.func("void *CFArrayGetValueAtIndex(void *, long)");
  const booleanValue = cf.func("bool CFBooleanGetValue(void *)");
  const release = cf.func("void CFRelease(void *)");

  function text(value: unknown): string {
    if (!value || type(value) !== stringType()) return "";
    const length = Number(stringLength(value));
    if (length > MAX_TITLE) return "";
    const buffer = Buffer.alloc(length * 3 + 1);
    return getString(value, buffer, buffer.length, UTF8) ? buffer.toString("utf8", 0, buffer.indexOf(0)) : "";
  }

  return async function withMenus<T>(
    pid: number,
    signal: AbortSignal,
    use: (menus: ReturnType<typeof reader>, app: unknown) => Promise<T>,
  ): Promise<T | null> {
    if (pid <= 0 || pid === process.pid || !trusted()) return null;
    const owned: unknown[] = [];
    try {
      const app = application(pid);
      if (!app) return null;
      owned.push(app);
      return await use(reader(owned, AbortSignal.any([signal, AbortSignal.timeout(READ_MS)])), app);
    } finally {
      for (const pointer of owned.reverse()) release(pointer);
    }
  };

  function reader(owned: unknown[], signal: AbortSignal) {
    const names = new Map<string, unknown>();
    const cfName = (name: string) => {
      const known = names.get(name);
      if (known) return known;
      const made = makeString(null, name, UTF8);
      if (!made) throw new MenuReadStopped();
      owned.push(made);
      names.set(name, made);
      return made;
    };
    const message = (element: unknown, send: (done: AsyncStatus) => void) => {
      signal.throwIfAborted();
      setMessagingTimeout(element, MESSAGE_SECONDS);
      return new Promise<number>((resolve, reject) => {
        send((error, status) => (error ? reject(error) : resolve(status)));
      });
    };
    const attribute = async (element: unknown, name: string) => {
      const output: [unknown] = [null];
      const status = await message(element, (done) => copy.async(element, cfName(name), output, done));
      if (ABSENT.has(status)) return null;
      if (status !== 0) throw new MenuReadStopped();
      if (output[0]) owned.push(output[0]);
      return output[0];
    };
    const title = async (element: unknown) => text(await attribute(element, "AXTitle"));
    const children = async (element: unknown): Promise<unknown[]> => {
      const list = await attribute(element, "AXChildren");
      if (!list || type(list) !== arrayType()) return [];
      return Array.from({ length: Number(arrayLength(list)) }, (_, index) => arrayValue(list, index));
    };
    return {
      title,
      topMenus: async (app: unknown) => {
        const bar = await attribute(app, "AXMenuBar");
        return bar ? (await children(bar)).slice(1) : [];
      },
      commands: async (top: unknown) => {
        const [menu] = await children(top);
        return menu ? children(menu) : [];
      },
      ready: async (item: unknown) => {
        const enabled = await attribute(item, "AXEnabled");
        return (
          !!enabled &&
          type(enabled) === booleanType() &&
          Boolean(booleanValue(enabled)) &&
          (await children(item)).length === 0
        );
      },
      press: async (item: unknown) =>
        SENT.has(await message(item, (done) => perform.async(item, cfName("AXPress"), done))),
    };
  }
}

let library: ReturnType<typeof menuLibrary> | undefined;

const native = <T>(run: (withMenus: ReturnType<typeof menuLibrary>, signal: AbortSignal) => Promise<T | null>) =>
  Effect.tryPromise((signal) => {
    library ??= menuLibrary();
    return run(library, signal);
  }).pipe(Effect.catch(() => Effect.succeed(null)));

export const macAppMenus: AppMenus = {
  press: Effect.fn("ScreenAssistant.pressMenuCommand")(function* (pid, [menu, command]) {
    if (process.platform !== "darwin") return false;
    const pressed = yield* native((withMenus, signal) =>
      withMenus(pid, signal, async (menus, app) => {
        for (const top of await menus.topMenus(app)) {
          if ((await menus.title(top)) !== menu) continue;
          for (const item of await menus.commands(top))
            if ((await menus.title(item)) === command) return (await menus.ready(item)) && menus.press(item);
        }
        return false;
      }),
    );
    return pressed ?? false;
  }),
};
