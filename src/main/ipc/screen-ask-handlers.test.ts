import { EventEmitter } from "node:events";
import {
  DEFAULT_GLIDE_PREFERENCES,
  IPC_ENDPOINTS,
  isScreenAskImage,
  type ScreenAskImage,
  type ScreenAskSnapshot,
  type ScreenAskWorkspace,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { BrowserWindow } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ScreenAskWindowController } from "../screen-ask-window";
import type { AssistantPanel } from "../screen-assistant-bridge";
import { type ScreenAskIpcDependencies, screenAskIpcHandlers } from "./screen-ask-handlers";

const { registrations, microphone } = vi.hoisted(() => ({
  registrations: new Map<string, (event: unknown, payload?: unknown) => unknown>(),
  microphone: { status: () => "granted" as const, request: async () => "granted" as const },
}));

vi.mock("electron", async () => ({
  BrowserWindow: (await import("node:events")).EventEmitter,
  ipcMain: {
    handle(channel: string, listener: (event: unknown, payload?: unknown) => unknown) {
      registrations.set(channel, listener);
    },
  },
}));

const MAIN = 1;
const DOCK = 2;
const PICKER = 3;
const OTHER = 4;
const WAITING = 5;
const CLOSING = 6;
const agent = {
  id: "agent-1",
  name: "Ada",
  title: "Researcher",
  description: "",
  avatarSeed: "agent-1",
  avatarHue: null,
  avatarColor: null,
  avatarUrl: null,
};
const target = { serverId: "local", agentId: agent.id };
const shortcut = { code: "Space", meta: false, alt: true, ctrl: false, shift: false };
const workspace: ScreenAskWorkspace = {
  ...target,
  serverName: "Local",
  agents: [agent],
  shortcut,
  glide: { ...DEFAULT_GLIDE_PREFERENCES, screen: false },
};
const selection = { x: 10, y: 30, width: 120, height: 60 };
const chat = { ...target, messageId: "message-1", selection };
const snapshot: ScreenAskSnapshot = {
  workspace,
  image: { bgra: new Uint8Array(4), width: 1, height: 1 },
  workArea: { x: 0, y: 0, width: 1920, height: 1080 },
  cursor: { x: 20, y: 40 },
};

function frame(id: number, embedded = false, url = "openbot-app://app/helper.html?surface=screen-ask") {
  const mainFrame = { url };
  return { senderFrame: embedded ? { url } : mainFrame, sender: { id, mainFrame } };
}

function register() {
  const controller = {
    rendererId: PICKER,
    glideRendererId: undefined,
    waitingRendererId: WAITING,
    closingRendererId: CLOSING,
    configure: vi.fn(() => ({ askScreen: "on", screenMode: "on" }) as const),
    open: vi.fn(),
    openMode: vi.fn(),
    dismissMode: vi.fn(),
    modeClosed: vi.fn(),
    assistantCommand: vi.fn(),
    takeInk: vi.fn(),
    setIncludeScreen: vi.fn((value: boolean) => Effect.succeed(value)),
    previewShortcut: vi.fn(() => "on" as const),
    takeSnapshot: vi.fn(() => Effect.succeed(snapshot)),
    ready: vi.fn(),
    startSession: vi.fn(() => Effect.succeed(true)),
    captureSession: vi.fn(() => Effect.succeed(snapshot.image)),
    stopControl: vi.fn(() => Effect.void),
    setCompact: vi.fn(),
    rememberDraft: vi.fn(),
    setSending: vi.fn(),
    showChat: vi.fn(),
    openMainChat: vi.fn(),
    openVoiceSettings: vi.fn(),
    publishReplies: vi.fn(),
  };
  return { controller, call: bind(controller) };
}

function bind(controller: ScreenAskIpcDependencies["screenAsk"]) {
  const { screenAsk } = screenAskIpcHandlers({
    screenAsk: controller,
    mainRendererIds: () => new Set([MAIN]),
    dockRendererIds: () => new Set([DOCK]),
    microphone,
  });
  for (const [name, bind] of Object.entries(screenAsk)) bind(name);
  const call = (name: keyof typeof screenAsk, event: ReturnType<typeof frame>, payload?: unknown) => {
    const listener = registrations.get(name);
    if (!listener) throw new Error(`Missing handler for ${name}.`);
    return listener(event, payload);
  };
  return call;
}

function consentWindow(topInset = 0, watchTalkKey?: () => () => boolean) {
  const bounds = { x: 0, y: 0, width: 900, height: 600 };
  const workArea = { ...bounds, y: topInset, height: bounds.height - topInset };
  const display = { id: 2, label: "External monitor", bounds, workArea, scaleFactor: 1 };
  let visible = false;
  let focused = false;
  const picker = Object.assign(new BrowserWindow(), {
    webContents: Object.assign(new EventEmitter(), {
      id: PICKER,
      send: vi.fn(),
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      getURL: () => "openbot-app://app/helper.html?surface=screen-ask",
      mainFrame: { isDestroyed: () => false, detached: false },
    }),
    isDestroyed: () => false,
    isVisible: () => visible,
    isFocused: () => focused,
    blur: () => {
      focused = false;
    },
    showInactive() {
      visible = true;
      queueMicrotask(() => picker.emit("show"));
    },
    show() {
      visible = true;
      focused = true;
      picker.emit("show");
    },
    focus: () => {
      focused = true;
    },
    destroy: vi.fn(),
    setBounds: vi.fn(),
    setIgnoreMouseEvents: vi.fn(),
    setMovable: vi.fn(),
    getBounds: () => ({ ...bounds, x: 500 }),
  });
  const pixels = (): ScreenAskImage => ({
    width: bounds.width,
    height: bounds.height,
    bgra: new Uint8Array(bounds.width * bounds.height * 4).fill(255),
  });
  const requested = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<ScreenAskImage>();
  const capture = vi.fn(() => Effect.succeed(pixels()));
  const confirm = vi.fn(() => Effect.succeed(false));
  const supported = vi.fn(() => true);
  const assistant = {
    prepareOverlay: vi.fn(),
    command: vi.fn(),
    stop: vi.fn(() => Effect.void),
    close: vi.fn(),
    inkRendererId: OTHER,
    takeInk: vi.fn(() => ({
      busy: false,
      title: "",
      model: "",
      error: null,
      confirmation: null,
      reply: null,
      marks: [],
    })),
  };
  const createAssistant = vi.fn((_options: AssistantPanel) => assistant);
  const controller = new ScreenAskWindowController({
    available: true,
    assistantSupported: supported,
    createAssistant,
    screen: { getDisplayNearestPoint: () => display, getCursorScreenPoint: () => ({ x: 2, y: 2 }) },
    hasScreenAccess: () => true,
    shortcuts: { register: vi.fn(), unregister: vi.fn(), isRegistered: vi.fn(() => false) },
    shortcutInUse: () => false,
    watchKeyDown: () => null,
    holdShortcut: () => null,
    ...(watchTalkKey && { watchTalkKey }),
    getMainWindow: () => null,
    presentMainWindow: vi.fn(),
    createWindow: () => picker,
    loadWindow: async () => {},
    confirmSession: confirm,
    captureDisplay: capture,
    reportFailure: vi.fn(),
    showInDock: () => false,
    onShortcutRecording: vi.fn(),
    stopControl: () => Effect.void,
  });
  const call = bind(controller);
  const sender = frame(PICKER);
  return {
    call,
    controller,
    picker,
    sender,
    capture,
    confirm,
    pixels,
    requested,
    pending,
    assistant,
    supported,
    createAssistant,
  };
}

beforeEach(() => registrations.clear());

describe("screen selection access", () => {
  it("only sends the image to the current picker main frame", async () => {
    const { call, controller } = register();
    for (const sender of [
      frame(MAIN),
      frame(DOCK),
      frame(OTHER),
      frame(PICKER, true),
      frame(CLOSING, true),
      frame(WAITING, true),
      frame(WAITING, false, "https://example.com/"),
      frame(PICKER, false, "https://example.com/"),
    ]) {
      expect(() => call("previewShortcut", sender, shortcut)).toThrow();
      expect(() => call("takeSnapshot", sender)).toThrow();
      expect(() => call("ready", sender)).toThrow();
      expect(() => call("dismissMode", sender)).toThrow();
      expect(() => call("modeClosed", sender, 1)).toThrow();
      expect(() => call("rememberDraft", sender, { ...target, text: "question" })).toThrow();
      expect(() => call("startSession", sender, { ...target, area: selection, covers: [] })).toThrow();
      expect(() => call("captureSession", sender)).toThrow();
      expect(() => call("setIncludeScreen", sender, true)).toThrow();
      expect(() => call("assistantCommand", sender, { kind: "say", text: "hello" })).toThrow();
      expect(() => call("stopControl", sender)).toThrow();
      expect(() => call("setCompact", sender, true)).toThrow();
      expect(() => call("setCompact", sender, "typing")).toThrow();
      expect(() => call("setSending", sender, true)).toThrow();
      expect(() => call("openMainChat", sender)).toThrow();
      expect(() => call("openVoiceSettings", sender)).toThrow();
      expect(() => call("showChat", sender, chat)).toThrow();
    }
    expect(() => call("previewShortcut", frame(PICKER), { ...shortcut, alt: false })).toThrow();
    expect(() => call("previewShortcut", frame(PICKER), "Alt+Space")).toThrow();
    expect(controller.previewShortcut).not.toHaveBeenCalled();
    call("previewShortcut", frame(PICKER), null);
    call("previewShortcut", frame(PICKER), shortcut);
    expect(controller.previewShortcut.mock.calls).toEqual([[null], [shortcut]]);
    expect(controller.takeSnapshot).not.toHaveBeenCalled();
    expect(controller.ready).not.toHaveBeenCalled();
    expect(controller.showChat).not.toHaveBeenCalled();
    expect(controller.setSending).not.toHaveBeenCalled();
    expect(controller.openMainChat).not.toHaveBeenCalled();
    expect(controller.openVoiceSettings).not.toHaveBeenCalled();
    expect(await call("takeSnapshot", frame(PICKER))).toEqual(snapshot);
    expect(controller.takeSnapshot).toHaveBeenCalledWith(PICKER);
    await call("takeSnapshot", frame(WAITING));
    expect(controller.takeSnapshot).toHaveBeenCalledWith(WAITING);
    expect(() => call("ready", frame(WAITING))).toThrow();
    expect(() => call("dismissMode", frame(WAITING))).toThrow();
    expect(() => call("modeClosed", frame(WAITING), 1)).toThrow();
    expect(() => call("modeClosed", frame(PICKER), 1)).toThrow();
    expect(() => call("takeSnapshot", frame(CLOSING))).toThrow();
    expect(() => call("setIncludeScreen", frame(CLOSING), true)).toThrow();
    expect(() => call("assistantCommand", frame(CLOSING), { kind: "prepare" })).toThrow();
    expect(() => call("dismissMode", frame(CLOSING))).toThrow();
    for (const id of [0, -1, 0.1, Infinity, "1", null]) expect(() => call("modeClosed", frame(CLOSING), id)).toThrow();
    call("dismissMode", frame(PICKER));
    call("modeClosed", frame(CLOSING), 1);
    expect(controller.dismissMode).toHaveBeenCalledOnce();
    expect(controller.modeClosed).toHaveBeenCalledWith(1);
    expect(() => call("captureSession", frame(WAITING))).toThrow();
    expect(() => call("setIncludeScreen", frame(WAITING), true)).toThrow();
    expect(() => call("assistantCommand", frame(WAITING), { kind: "prepare" })).toThrow();
    call("ready", frame(PICKER));
    expect(() => call("setSending", frame(PICKER), "false")).toThrow();
    call("setSending", frame(PICKER), true);
    expect(controller.setSending).toHaveBeenCalledWith(true);
    call("openMainChat", frame(PICKER));
    expect(controller.openMainChat).toHaveBeenCalledOnce();
    call("openVoiceSettings", frame(PICKER));
    expect(controller.openVoiceSettings).toHaveBeenCalledOnce();
    call("showChat", frame(PICKER), chat);
    expect(controller.showChat).toHaveBeenCalledWith(chat);
    controller.rendererId = OTHER;
    expect(() => call("takeSnapshot", frame(PICKER))).toThrow();
  });

  it("checks the selected area and all covers before it asks for permission", async () => {
    const { call, controller } = register();
    const session = { ...target, area: selection, covers: [selection] };
    for (const patch of [
      { area: { ...selection, width: 0 } },
      { area: { ...selection, x: -1 } },
      { covers: [{ ...selection, height: 1.5 }] },
      { covers: Array(257).fill(selection) },
      { serverId: null },
    ])
      expect(() => call("startSession", frame(PICKER), { ...session, ...patch })).toThrow();
    expect(controller.startSession).not.toHaveBeenCalled();
    expect(await call("startSession", frame(PICKER), session)).toBe(true);
    expect(await call("captureSession", frame(PICKER))).toEqual(snapshot.image);
    expect(() => call("setIncludeScreen", frame(PICKER), "true")).toThrow();
    expect(controller.setIncludeScreen).not.toHaveBeenCalled();
    expect(await call("setIncludeScreen", frame(PICKER), true)).toBe(true);
    expect(await call("setIncludeScreen", frame(PICKER), false)).toBe(false);
    expect(() => call("setCompact", frame(PICKER), "false")).toThrow();
    expect(() => call("setCompact", frame(PICKER), 116)).toThrow();
    expect(() => call("setCompact", frame(PICKER), { height: 116 })).toThrow();
    call("setCompact", frame(PICKER), true);
    expect(controller.setCompact).toHaveBeenCalledWith(true);
    await call("stopControl", frame(PICKER));
    expect(controller.stopControl).toHaveBeenCalledOnce();
  });

  it("requires consent for each window and clears a frame if access ends during capture", async () => {
    const { call, controller, picker, sender, capture, confirm, pixels, requested, pending } = consentWindow();
    const session = { ...target, area: selection, covers: [{ ...selection, width: 1 }] };
    try {
      call("configure", frame(MAIN), { ...workspace, shortcut: null });
      call("open", frame(MAIN), target);
      await call("takeSnapshot", sender);
      expect(await call("startSession", sender, session)).toBe(false);
      picker.show();
      expect(await call("startSession", sender, { ...session, area: { ...selection, x: 899 } })).toBe(false);
      expect(confirm).not.toHaveBeenCalled();
      expect(await call("startSession", sender, session)).toBe(false);
      await expect(call("captureSession", sender)).rejects.toThrow();
      expect(capture).toHaveBeenCalledOnce();
      confirm.mockReturnValue(Effect.succeed(true));
      expect(await call("startSession", sender, session)).toBe(true);
      expect(() => call("setCompact", sender, "typing")).toThrow();
      expect(await call("startSession", sender, { ...session, covers: [] })).toBe(false);
      expect(await call("setIncludeScreen", sender, true)).toBe(false);
      expect(() => call("showChat", sender, { ...chat, selection: null })).toThrow();
      const image = await call("captureSession", sender);
      expect(image).toMatchObject({ width: selection.width, height: selection.height });
      if (!isScreenAskImage(image)) throw new Error("Missing session image.");
      expect([...image.bgra.slice(0, 8)]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
      capture.mockImplementationOnce(() =>
        Effect.promise(() => {
          requested.resolve();
          return pending.promise;
        }),
      );
      const late = call("captureSession", sender);
      await requested.promise;
      await expect(call("captureSession", sender)).rejects.toThrow();
      call("configure", frame(MAIN), null);
      const frameData = pixels();
      pending.resolve(frameData);
      await expect(late).rejects.toThrow();
      expect(frameData.bgra.some(Boolean)).toBe(false);
      expect(() => call("captureSession", sender)).toThrow();
    } finally {
      controller.destroy();
    }
  });

  it("opens Glide without an agent and prepares only the empty drawing window", async () => {
    const { call, controller, picker, sender, assistant, capture, confirm, createAssistant } = consentWindow();
    const glide = { ...DEFAULT_GLIDE_PREFERENCES, input: "push", screen: false };
    const server = { serverId: workspace.serverId, serverName: workspace.serverName, glide };
    const empty = { ...server, agentId: null, agents: [], shortcut: null };
    try {
      call("configure", frame(MAIN), empty);
      call("openMode", frame(MAIN), { serverId: "other" });
      expect(controller.rendererId).toBeUndefined();
      call("openMode", frame(MAIN), { serverId: server.serverId });
      expect(await call("takeSnapshot", sender)).toMatchObject({ mode: "quick", workspace: server });
      call("configure", frame(MAIN), { ...workspace, glide });
      call("configure", frame(MAIN), empty);
      expect(controller.rendererId).toBe(PICKER);
      expect(createAssistant).not.toHaveBeenCalled();
      await call("ready", sender);
      const bounds = { x: 282, y: 0, width: 336 };
      call("setCompact", sender, "typing");
      expect(picker.setBounds).toHaveBeenLastCalledWith({ ...bounds, height: 92 }, false);
      call("setCompact", sender, "typing-expanded");
      expect(picker.setBounds).toHaveBeenLastCalledWith({ ...bounds, height: 276 }, false);
      call("setCompact", sender, true);
      expect(picker.setBounds).toHaveBeenLastCalledWith({ ...bounds, height: 48 }, false);
      expect(assistant.prepareOverlay).toHaveBeenCalledOnce();
      expect(assistant.command).not.toHaveBeenCalled();
      expect(createAssistant.mock.calls[0]?.[0].sharing()).toBe(false);
      expect(capture).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
      await expect(call("captureSession", sender)).rejects.toThrow();
      call("assistantCommand", sender, { kind: "speech", phase: "end", utteranceId: 7 });
      expect(assistant.command).not.toHaveBeenCalled();
      controller.close();
      expect(assistant.close).toHaveBeenCalledOnce();
      expect(() => call("takeInk", frame(OTHER))).toThrow();
    } finally {
      controller.destroy();
    }
  });

  it("keeps the quick panel private until consent and drops late images after revocation", async () => {
    const topInset = process.platform === "darwin" ? 33 : 0;
    const {
      call,
      controller,
      picker,
      sender,
      capture,
      confirm,
      pixels,
      requested,
      pending,
      createAssistant,
      assistant,
    } = consentWindow(topInset);
    const source = { ...workspace, shortcut: null };
    try {
      call("configure", frame(MAIN), source);
      call("openMode", frame(MAIN), { serverId: target.serverId });
      expect(await call("takeSnapshot", sender)).toEqual({
        mode: "quick",
        workspace: { serverId: source.serverId, serverName: source.serverName, glide: source.glide },
        ...(topInset && { topInset }),
      });
      const beforeShow = call("setIncludeScreen", sender, true);
      picker.showInactive();
      expect(await beforeShow).toBe(false);
      expect(await call("setIncludeScreen", sender, true)).toBe(false);
      expect(confirm).not.toHaveBeenCalled();
      picker.focus();
      expect(await call("startSession", sender, { ...target, area: selection, covers: [] })).toBe(false);
      expect(() => call("showChat", sender, chat)).toThrow();
      await expect(call("captureSession", sender)).rejects.toThrow();
      expect(await call("setIncludeScreen", sender, true)).toBe(false);
      expect(confirm).toHaveBeenCalledWith(picker, null, workspace.serverName, { display: "External monitor" });
      await expect(call("captureSession", sender)).rejects.toThrow();
      expect(capture).not.toHaveBeenCalled();
      expect(createAssistant).not.toHaveBeenCalled();
      confirm.mockReturnValue(Effect.succeed(true));
      expect(await call("setIncludeScreen", sender, true)).toBe(true);
      expect(assistant.command).toHaveBeenCalledWith({ kind: "prepare" });
      expect(capture).not.toHaveBeenCalled();
      await expect(call("captureSession", sender)).rejects.toThrow();
      const speechEnd = { kind: "speech", phase: "end", utteranceId: 1 };
      call("assistantCommand", sender, speechEnd);
      expect(assistant.command).toHaveBeenCalledWith(speechEnd);
      const spoken = { kind: "say", voice: true, utteranceId: 1, text: "Circle here." };
      call("assistantCommand", sender, spoken);
      expect(assistant.command).toHaveBeenCalledWith(spoken);
      call("assistantCommand", sender, { kind: "say", text: "Look at the display." });
      const panel = createAssistant.mock.calls[0]?.[0];
      if (!panel) throw new Error("Missing assistant session.");
      const image = await Effect.runPromise(panel.capture());
      if (!isScreenAskImage(image)) throw new Error("Missing display image.");
      expect([image.width, image.height]).toEqual([900, 600]);
      expect([...image.bgra.slice(0, 4)]).toEqual([255, 255, 255, 255]);
      expect([...image.bgra.slice(-4)]).toEqual([0, 0, 0, 255]);
      const mask = panel.panelBounds();
      expect(mask.y).toBe(topInset);
      const start = (mask.y * image.width + mask.x) * 4;
      expect([...image.bgra.slice(start, start + 4)]).toEqual([0, 0, 0, 255]);
      if (topInset) expect(image.bgra[start - image.width * 4]).toBe(255);
      capture.mockImplementationOnce(() =>
        Effect.promise(() => {
          requested.resolve();
          return pending.promise;
        }),
      );
      const late = Effect.runPromise(panel.capture());
      await requested.promise;
      call("setCompact", sender, true);
      expect(await call("setIncludeScreen", sender, false)).toBe(false);
      expect(panel.sharing()).toBe(false);
      expect(assistant.close).toHaveBeenCalledOnce();
      const frameData = pixels();
      pending.resolve(frameData);
      await expect(late).rejects.toThrow();
      expect(frameData.bgra.some(Boolean)).toBe(false);
      await expect(call("captureSession", sender)).rejects.toThrow();
      expect(await call("setIncludeScreen", sender, true)).toBe(true);
      await expect(Effect.runPromise(panel.capture())).rejects.toThrow();
      controller.close();
      call("openMode", frame(MAIN), { serverId: target.serverId });
      await call("takeSnapshot", sender);
      picker.show();
      await expect(call("captureSession", sender)).rejects.toThrow();
      expect(capture).toHaveBeenCalledTimes(2);
    } finally {
      controller.destroy();
    }
  });

  it("limits screen instructions to the visible controller and binds the drawing layer to its own main frame", async () => {
    const { call, controller, picker, sender, assistant, supported, capture } = consentWindow();
    const source = { ...workspace, shortcut: null };
    const request = { kind: "say", text: "Draw a circle." };
    try {
      supported.mockReturnValue(false);
      expect(call("configure", frame(MAIN), source)).toMatchObject({ screenMode: "unavailable" });
      call("openMode", frame(MAIN), { serverId: target.serverId });
      expect(controller.rendererId).toBeUndefined();
      supported.mockReturnValue(true);
      call("configure", frame(MAIN), source);
      call("openMode", frame(MAIN), { serverId: target.serverId });
      expect(() => call("assistantCommand", sender, request)).toThrow();
      await call("takeSnapshot", sender);
      picker.show();
      for (const invalid of [
        null,
        { kind: "key", key: "return" },
        { ...request, text: " " },
        { ...request, text: "x".repeat(4001) },
        { ...request, voice: false },
        { ...request, utteranceId: 1 },
        { ...request, voice: true, utteranceId: 0 },
        { ...request, voice: true, utteranceId: 1, cursor: { x: 1, y: 1 } },
        { kind: "speech", phase: "start" },
        { kind: "speech", phase: "start", utteranceId: -1 },
        { kind: "speech", phase: "end", utteranceId: 2.5 },
        { kind: "speech", phase: "start", utteranceId: Number.MAX_SAFE_INTEGER + 1 },
        { kind: "speech", phase: "approve", utteranceId: 1 },
        { kind: "speech", phase: "end", utteranceId: 1, x: 100 },
        { kind: "speech", phase: "cancel", utteranceId: 1, actions: [] },
        { ...request, actions: [{ kind: "click" }] },
        { kind: "accept", requestId: "" },
        { kind: "dismiss", requestId: "x".repeat(65) },
        { kind: "clear", agentId: agent.id },
        { kind: "clearQueue", agentId: agent.id },
        { kind: "clearQueue", actions: [] },
        { kind: "prepare", actions: [] },
      ])
        expect(() => call("assistantCommand", sender, invalid)).toThrow();
      call("assistantCommand", sender, { kind: "speech", phase: "start", utteranceId: 1 });
      expect(() => call("assistantCommand", sender, { ...request, voice: true, utteranceId: 1 })).toThrow();
      expect(assistant.command).not.toHaveBeenCalled();
      call("assistantCommand", sender, { kind: "prepare" });
      expect(assistant.command).toHaveBeenCalledWith({ kind: "prepare" });
      expect(capture).not.toHaveBeenCalled();
      call("assistantCommand", sender, request);
      expect(assistant.command).toHaveBeenCalledWith(request);
      call("assistantCommand", sender, { kind: "clearQueue" });
      expect(assistant.command).toHaveBeenCalledWith({ kind: "clearQueue" });
      expect(capture).not.toHaveBeenCalled();
      for (const other of [sender, frame(MAIN), frame(DOCK), frame(OTHER, true)])
        expect(() => call("takeInk", other)).toThrow();
      call("takeInk", frame(OTHER));
      expect(assistant.takeInk).toHaveBeenCalledOnce();
      picker.blur();
      expect(() => call("assistantCommand", sender, { kind: "accept", requestId: "a" })).toThrow();
      await call("stopControl", sender);
      expect(assistant.stop).toHaveBeenCalledOnce();
      await call("setIncludeScreen", sender, false);
      expect(assistant.close).toHaveBeenCalledOnce();
      expect(() => call("takeInk", frame(OTHER))).toThrow();
      supported.mockReturnValue(false);
      call("configure", frame(MAIN), source);
      expect(() => call("assistantCommand", sender, request)).toThrow();
    } finally {
      controller.destroy();
    }
  });

  it("only permits the main window and dock to start selection or open the quick panel", () => {
    const { call, controller } = register();
    const glideTarget = { serverId: target.serverId };
    for (const sender of [frame(MAIN, true), frame(DOCK, true), frame(PICKER), frame(OTHER)]) {
      expect(() => call("open", sender, target)).toThrow();
      expect(() => call("openMode", sender, glideTarget)).toThrow();
    }
    expect(() => call("open", frame(MAIN), { serverId: "local" })).toThrow();
    for (const invalid of [{}, { serverId: "" }, target, { serverId: "local", extra: true }])
      expect(() => call("openMode", frame(MAIN), invalid)).toThrow();
    expect(controller.openMode).not.toHaveBeenCalled();
    call("openMode", frame(MAIN), glideTarget);
    call("openMode", frame(DOCK), glideTarget);
    expect(controller.openMode.mock.calls).toEqual([[glideTarget], [glideTarget]]);
    expect(controller.open).not.toHaveBeenCalled();
    call("open", frame(MAIN), target);
    call("open", frame(DOCK), target);
    expect(controller.open.mock.calls).toEqual([[target], [target]]);
  });

  it("closes Glide when the user turns off the saved screen access", async () => {
    const { call, controller, sender, picker, confirm, createAssistant, assistant } = consentWindow(0);
    const glide = { ...DEFAULT_GLIDE_PREFERENCES, screen: true };
    const configure = (next: typeof glide) =>
      call("configure", frame(MAIN), { ...workspace, shortcut: null, glide: next });
    try {
      configure(glide);
      call("openMode", frame(MAIN), { serverId: target.serverId });
      await call("takeSnapshot", sender);
      picker.show();
      expect(await call("setIncludeScreen", sender, true)).toBe(true);
      expect(confirm).not.toHaveBeenCalled();
      const panel = createAssistant.mock.calls[0]?.[0];
      if (!panel) throw new Error("Missing assistant session.");
      configure({ ...glide, replySize: 24 });
      expect(panel.sharing()).toBe(true);
      expect(assistant.close).not.toHaveBeenCalled();
      configure({ ...glide, screen: false });
      expect(panel.sharing()).toBe(false);
      expect(assistant.close).toHaveBeenCalledOnce();
      expect(controller.rendererId).toBeUndefined();
      await expect(Effect.runPromise(panel.capture())).rejects.toThrow();
    } finally {
      controller.destroy();
    }
  });

  it("only accepts workspace and reply data from the main window", () => {
    const { call, controller } = register();
    const update = { ...target, messageId: "message-1", messages: [], state: "working", wait: null };
    for (const sender of [frame(MAIN, true), frame(DOCK), frame(PICKER), frame(OTHER)]) {
      expect(() => call("configure", sender, workspace)).toThrow();
      expect(() => call("configure", sender, null)).toThrow();
      expect(() => call("publishReplies", sender, update)).toThrow();
    }
    expect(() => call("configure", frame(MAIN), { ...workspace, agents: [] })).toThrow();
    expect(() => call("publishReplies", frame(MAIN), { ...update, messages: [{}] })).toThrow();
    expect(controller.configure).not.toHaveBeenCalled();
    expect(controller.publishReplies).not.toHaveBeenCalled();
    call("configure", frame(MAIN), workspace);
    call("publishReplies", frame(MAIN), update);
    call("configure", frame(MAIN), null);
    expect(controller.configure.mock.calls).toEqual([[workspace], [null]]);
    expect(controller.publishReplies).toHaveBeenCalledWith(update);
  });

  it("only accepts valid Glide settings and answers microphone requests for the main window", async () => {
    const { call, controller } = register();
    const glide = {
      input: "push",
      screen: false,
      replySize: 24,
      replyColor: "#FFD60A",
      model: "gpt-6.1-terra",
      fastMode: false,
    };
    for (const invalid of [
      { ...glide, model: "gpt 6" },
      { ...glide, model: "" },
      { ...glide, agent: { serverId: workspace.serverId } },
      { ...glide, input: "other" },
      undefined,
      { ...glide, fastMode: "yes" },
      { ...glide, replySize: 500 },
      { ...glide, replyColor: "red" },
      { ...glide, extra: true },
    ])
      expect(() => call("configure", frame(MAIN), { ...workspace, glide: invalid })).toThrow();
    expect(controller.configure).not.toHaveBeenCalled();
    call("configure", frame(MAIN), { ...workspace, glide });
    expect(controller.configure).toHaveBeenCalledWith({ ...workspace, glide });
    const standalone = { ...workspace, agentId: null, agents: [], shortcut: null, glide };
    call("configure", frame(MAIN), standalone);
    expect(controller.configure).toHaveBeenCalledWith(standalone);
    expect(() => call("configure", frame(MAIN), { ...standalone, agents: [agent] })).toThrow();
    for (const sender of [frame(MAIN, true), frame(DOCK), frame(PICKER), frame(OTHER)]) {
      expect(() => call("microphoneAccess", sender)).toThrow();
      expect(() => call("requestMicrophone", sender)).toThrow();
    }
    expect(call("microphoneAccess", frame(MAIN))).toBe("granted");
    await expect(call("requestMicrophone", frame(MAIN))).resolves.toBe("granted");
    const glideCall = bind(Object.assign(controller, { glideRendererId: PICKER }));
    await expect(glideCall("requestMicrophone", frame(PICKER))).resolves.toBe("granted");
    for (const sender of [frame(PICKER, true), frame(DOCK), frame(OTHER)])
      expect(() => glideCall("requestMicrophone", sender)).toThrow();
    expect(() => glideCall("microphoneAccess", frame(PICKER))).toThrow();
  });

  it("only accepts supported global keys and rejects bare typing or accelerator strings", () => {
    const { call, controller } = register();
    for (const invalid of [
      true,
      "Alt+Space",
      { ...shortcut, code: "KeyA+Space" },
      { ...shortcut, code: "ControlLeft" },
      { ...shortcut, code: "F25" },
      { ...shortcut, code: "constructor" },
      { ...shortcut, meta: 1 },
      { ...shortcut, alt: false },
      { ...shortcut, alt: false, shift: true, code: "KeyA" },
    ]) {
      expect(() => call("configure", frame(MAIN), { ...workspace, shortcut: invalid })).toThrow();
      expect(() => call("configure", frame(MAIN), { ...workspace, modeShortcut: invalid })).toThrow();
    }
    expect(controller.configure).not.toHaveBeenCalled();
    for (const valid of [null, shortcut, { ...shortcut, alt: false, code: "F8" }, { ...shortcut, code: "KeyP" }]) {
      const input = { ...workspace, shortcut: valid };
      call("configure", frame(MAIN), input);
      expect(controller.configure).toHaveBeenLastCalledWith(input);
    }
    expect(() =>
      call("configure", frame(MAIN), {
        ...workspace,
        talkKey: { ctrl: true, alt: false, shift: false, meta: false, code: null },
      }),
    ).toThrow();
    const talkInput = {
      ...workspace,
      talkKey: { ctrl: true, alt: true, shift: false, meta: false, code: null },
    };
    call("configure", frame(MAIN), talkInput);
    expect(controller.configure).toHaveBeenLastCalledWith(talkInput);
  });

  it("triggers push-to-talk from the talk key across focus changes while Glide is open", async () => {
    vi.useFakeTimers();
    let held = false;
    const { call, controller, picker } = consentWindow(0, () => () => held);
    try {
      call("configure", frame(MAIN), {
        ...workspace,
        glide: { ...workspace.glide, input: "push" },
        talkKey: { ctrl: true, alt: true, shift: false, meta: false, code: null },
      });
      call("openMode", frame(MAIN), { serverId: workspace.serverId });
      await call("takeSnapshot", frame(PICKER));
      call("ready", frame(PICKER));
      picker.blur();
      held = true;
      vi.advanceTimersByTime(90);
      expect(picker.webContents.send).toHaveBeenCalledWith(IPC_ENDPOINTS.screenAsk.modeChange.channel, {
        mode: "talk",
        held: true,
      });
      picker.webContents.send.mockClear();
      call("configure", frame(MAIN), {
        ...workspace,
        glide: { ...workspace.glide, input: "push" },
        talkKey: { ctrl: true, alt: true, shift: false, meta: false, code: null },
      });
      expect(picker.webContents.send).not.toHaveBeenCalled();
      held = false;
      vi.advanceTimersByTime(60);
      expect(picker.webContents.send).toHaveBeenLastCalledWith(IPC_ENDPOINTS.screenAsk.modeChange.channel, {
        mode: "talk",
        held: false,
      });
      picker.webContents.send.mockClear();
      picker.focus();
      held = true;
      vi.advanceTimersByTime(90);
      expect(picker.webContents.send).toHaveBeenCalledWith(IPC_ENDPOINTS.screenAsk.modeChange.channel, {
        mode: "talk",
        held: true,
      });
      picker.webContents.send.mockClear();
      picker.blur();
      vi.advanceTimersByTime(90);
      expect(picker.webContents.send).not.toHaveBeenCalled();
      held = false;
      vi.advanceTimersByTime(30);
      expect(picker.webContents.send).toHaveBeenLastCalledWith(IPC_ENDPOINTS.screenAsk.modeChange.channel, {
        mode: "talk",
        held: false,
      });
    } finally {
      controller.destroy();
      vi.useRealTimers();
    }
  });

  it("only keeps bounded text for the selected agent", () => {
    const { call, controller } = register();
    for (const patch of [{ text: 0 }, { text: "a".repeat(100_001) }, { serverId: "" }, { agentId: null }]) {
      expect(() => call("rememberDraft", frame(PICKER), { ...target, text: "question", ...patch })).toThrow();
    }
    expect(controller.rememberDraft).not.toHaveBeenCalled();
    const draft = { ...target, text: "Which room?" };
    call("rememberDraft", frame(PICKER), draft);
    expect(controller.rememberDraft).toHaveBeenCalledWith(draft);
  });

  it("rejects invalid coordinates before changing the window", () => {
    const { call, controller } = register();
    for (const invalid of [{ width: 0 }, { height: Infinity }, { x: -1 }, { y: 1.5 }]) {
      expect(() => call("showChat", frame(PICKER), { ...chat, selection: { ...selection, ...invalid } })).toThrow();
    }
    expect(controller.showChat).not.toHaveBeenCalled();
  });
});
