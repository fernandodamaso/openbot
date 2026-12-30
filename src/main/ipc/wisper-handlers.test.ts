import { describe, expect, it, vi } from "vitest";
import { wisperIpcHandlers } from "./wisper-handlers";

const { registrations } = vi.hoisted(() => ({
  registrations: new Map<string, (event: unknown, payload: unknown) => unknown>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle(channel: string, listener: (event: unknown, payload: unknown) => unknown) {
      registrations.set(channel, listener);
    },
  },
}));

function register() {
  const controller = {
    overlayRendererId: 2,
    configure: vi.fn((config) => (config ? ("on" as const) : ("off" as const))),
    overlayReady: vi.fn(),
    paste: vi.fn(async () => ({ ok: true as const })),
    dismissed: vi.fn(),
  };
  const { wisper } = wisperIpcHandlers({
    wisper: controller,
    mainRendererIds: () => new Set([1]),
  });
  for (const [name, bind] of Object.entries(wisper)) bind(name);
  const call = (name: keyof typeof wisper, event: unknown, payload: unknown) => {
    const listener = registrations.get(name);
    if (!listener) throw new Error("Missing handler.");
    return listener(event, payload);
  };
  return { controller, call };
}

const mainFrame = { url: "openbot-app://app/index.html" };
const main = { senderFrame: mainFrame, sender: { id: 1, mainFrame } };
const overlayFrame = { url: "openbot-app://app/helper.html?surface=wisper" };
const overlay = { senderFrame: overlayFrame, sender: { id: 2, mainFrame: overlayFrame } };
const validConfig = {
  talkKey: { ctrl: false, alt: true, shift: true, meta: false, code: null },
  mode: "hold" as const,
  overlayStyle: "full" as const,
  idleBehavior: "hide" as const,
  doneHoldMs: 2000 as const,
  keepMicWarm: true,
  pressEnter: false,
  keepInClipboard: false,
};

describe("wisper IPC", () => {
  it("only lets the main window configure wisper", () => {
    const { call, controller } = register();
    for (const event of [
      overlay,
      { ...main, senderFrame: { ...mainFrame } },
      { ...main, senderFrame: null },
      { ...main, senderFrame: { url: "https://example.com" } },
    ]) {
      expect(() => call("configure", event, validConfig)).toThrow();
    }
    expect(controller.configure).not.toHaveBeenCalled();
    expect(call("configure", main, validConfig)).toBe("on");
    expect(call("configure", main, null)).toBe("off");
    expect(controller.configure.mock.calls).toEqual([[validConfig], [null]]);
  });

  it("only lets the overlay window invoke paste, overlayReady, and dismissed", async () => {
    const { call, controller } = register();
    for (const event of [main, { ...overlay, senderFrame: { ...overlayFrame } }, { ...overlay, senderFrame: null }]) {
      expect(() => call("overlayReady", event, undefined)).toThrow();
      expect(() => call("paste", event, { id: 1, text: "hello" })).toThrow();
      expect(() => call("dismissed", event, 1)).toThrow();
    }
    expect(controller.paste).not.toHaveBeenCalled();
    call("overlayReady", overlay, undefined);
    await expect(call("paste", overlay, { id: 1, text: "hello" })).resolves.toEqual({ ok: true });
    call("dismissed", overlay, 1);
    expect(controller.overlayReady).toHaveBeenCalledTimes(1);
    expect(controller.paste).toHaveBeenCalledWith({ id: 1, text: "hello" });
    expect(controller.dismissed).toHaveBeenCalledWith(1);
  });

  it("rejects malformed payloads", () => {
    const { call } = register();
    expect(() => call("configure", main, { invalid: true })).toThrow();
    expect(() => call("paste", overlay, { id: 0, text: "hello" })).toThrow();
    expect(() => call("dismissed", overlay, -1)).toThrow();
  });
});
