import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserLiveViewEvent, BrowserLiveViewInput } from "@openbot/contracts/ipc";
import {
  BROWSER_VIEW_FRAME_ACK_QUERY,
  type BrowserViewInput,
  type BrowserViewViewport,
  decodeBrowserViewFrame,
  decodeBrowserViewInputValue,
  encodeBrowserViewInput,
  TEAM_BROWSER_VIEW_CAPABILITY,
  TEAM_BROWSER_VIEW_FRAME_POINT_CAPABILITY,
  TEAM_BROWSER_VIEW_VIEWPORT_CAPABILITY,
} from "@openbot/contracts/team-protocol/browser-view-v1";
import solidPlugin from "@solidjs/vite-plugin";
import { Deferred, Effect } from "effect";
import { build } from "vite";
import type * as Ws from "ws";
import type { BrowserScreencastFrame } from "../src/backend/browser-cdp";
import type { BrowserHost } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { BrowserViewClient } from "../src/main/browser-view-client";
import { BrowserViewGateway } from "../src/main/browser-view-gateway";
import { parseLiveViewStart } from "../src/main/ipc/browser-inputs";

const requireModule = createRequire(import.meta.url);
const webSockets: typeof Ws = requireModule(join(dirname(requireModule.resolve("ws/package.json")), "index.js"));
const { JSDOM }: { JSDOM: new (html: string) => { window: Window & typeof globalThis } } = requireModule("jsdom");

const OUT = resolve(import.meta.dirname, "../.openbot-build/browser-view-sign-in-page-size-e2e");
const REPO_ROOT = resolve(import.meta.dirname, "..");
const SIGN_IN_PAGE = { width: 670, height: 503 };
const SERVER_ID = "joined-server";
const TOKEN = "member-token";

type DispatchedInput = Parameters<BrowserHost["dispatchViewInput"]>[1];

interface ViewRun {
  hostHasViewport: boolean;
  askedPageSize: BrowserViewViewport | null;
  hostPageSize: BrowserViewViewport | null;
}

interface Report {
  passed: boolean;
  signInPage?: ViewRun;
  fullBrowserView?: ViewRun;
  olderHost?: ViewRun;
  refusedPageSizes?: string[];
  gatewayFallbacks?: {
    beforeFirstFrameDispatched: number;
    withoutRememberFramesDispatched: number;
    evictedFrameFallbackDispatched: number;
    queuedOutOfBandPointer: { x: number; y: number };
    inFlightPointerAfterAck: { x: number; y: number };
    paddedAckReleasedSequence: number;
    pointerAdvancedReleasedSequence: number;
  };
  liveViewRecovery?: {
    missingContextFramesAcked: number;
    decodeFailureAcks: number[];
    decodeFailureClick: { x: number; y: number };
    supersededAcks: number[];
    restartedStreamAcks: number[];
    unmountAcksAfterTeardown: number;
    unmountBitmapClosed: boolean;
    stoppedAcksAfterStop: number;
    stoppedBitmapClosed: boolean;
  };
}

function makeFrame(sequence: number, width: number, height: number): BrowserScreencastFrame {
  const image = Buffer.alloc(16);
  image.writeUInt32BE(sequence, 0);
  image.writeUInt32BE(width, 4);
  image.writeUInt32BE(height, 8);
  return { sequence, width, height, image };
}

async function waitUntil(description: string, check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 5));
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

async function waitForValue<T>(description: string, check: () => T | undefined, timeoutMs = 5_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = check();
    if (value !== undefined) return value;
    await new Promise((done) => setTimeout(done, 5));
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

async function flushMicrotasks(turns = 8): Promise<void> {
  for (let index = 0; index < turns; index += 1) {
    await new Promise((done) => setTimeout(done, 0));
  }
}

async function openView(options: { hostHasViewport: boolean; pageSize: BrowserViewViewport | null }): Promise<ViewRun> {
  let started: (size: BrowserViewViewport | null) => void = () => undefined;
  let ended: (reason: string) => void = () => undefined;
  const hostStarted = new Promise<BrowserViewViewport | null>((done, fail) => {
    started = done;
    ended = (reason) => fail(new Error(`The view ended before the host started it: ${reason}`));
  });
  const gateway = new BrowserViewGateway({
    authenticate: (token) => (token === TOKEN ? { id: "member" } : null),
    browser: {
      startView: (_tabId, _onFrame, _onEnded, viewOptions) =>
        Effect.sync(() => {
          started(viewOptions?.viewport ?? null);
          return () => Effect.void;
        }),
      dispatchViewInput: () => Effect.void,
      copyViewSelection: () => Effect.succeed(null),
      answerViewDialog: () => Effect.void,
      answerViewFileChooser: () => Effect.void,
    },
    uploadFiles: () => Effect.void,
    discardFiles: () => Effect.void,
  });
  const server = createServer();
  server.on("upgrade", (request, socket, head) =>
    gateway.handleUpgrade(request, socket, head, new URL(request.url ?? "/", "http://127.0.0.1")),
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address !== null && typeof address === "object", "The test host listens on a port.");
  const capabilities = new Set([
    TEAM_BROWSER_VIEW_CAPABILITY,
    ...(options.hostHasViewport ? [TEAM_BROWSER_VIEW_VIEWPORT_CAPABILITY] : []),
  ]);
  const client = new BrowserViewClient({
    servers: {
      activeServerId: SERVER_ID,
      supportsCapability: (_serverId: string, capability: string) => capabilities.has(capability),
      openBrowserViewStream: (_serverId: string, tabId: string) =>
        Effect.sync(() => {
          const view = gateway.createSession({ memberId: "member", teamSessionId: "team-session", tabId });
          return {
            sessionId: view.id,
            url: `ws://127.0.0.1:${address.port}${view.streamPath}`,
            protocols: [`openbot-token.${TOKEN}`],
          };
        }),
      closeBrowserViewSession: () => Effect.void,
      request: () => Effect.die(new Error("This view sends no request.")),
      finishAttachmentDraft: () => Effect.void,
    },
    uploadFiles: () => Effect.succeed([]),
    onEvent: (event) => {
      if (event.type === "stopped") ended(event.reason);
    },
    writeClipboard: () => undefined,
  });
  const ipcPayload = parseLiveViewStart(
    options.pageSize ? { tabId: "sign-in-tab", viewport: options.pageSize } : { tabId: "sign-in-tab" },
  );
  try {
    await runCauseEffect(client.start(ipcPayload.tabId, 1, ipcPayload.viewport));
    const hostPageSize = await hostStarted;
    return { hostHasViewport: options.hostHasViewport, askedPageSize: options.pageSize, hostPageSize };
  } finally {
    await runCauseEffect(client.stop());
    await Effect.runPromise(gateway.stop());
    await new Promise<void>((done) => server.close(() => done()));
  }
}

interface RawGatewayHarness {
  emitFrame: (frame: BrowserScreencastFrame) => void;
  sendRaw: (payload: string) => void;
  sendInput: (input: BrowserViewInput) => void;
  dispatched: DispatchedInput[];
  receivedFrames: number[];
  closedReasons: string[];
  close: () => Promise<void>;
}

async function openRawGatewaySession(options: {
  frameAck: boolean;
  onDispatch?: (input: DispatchedInput) => Effect.Effect<void>;
}): Promise<RawGatewayHarness> {
  const dispatched: DispatchedInput[] = [];
  const receivedFrames: number[] = [];
  const closedReasons: string[] = [];
  let emitFrameFn: ((frame: BrowserScreencastFrame) => void) | null = null;
  let resolveStarted: () => void = () => undefined;
  const started = new Promise<void>((done) => {
    resolveStarted = done;
  });
  const gateway = new BrowserViewGateway({
    authenticate: (token) => (token === TOKEN ? { id: "member" } : null),
    browser: {
      startView: (_tabId, onFrame) =>
        Effect.sync(() => {
          emitFrameFn = onFrame;
          resolveStarted();
          return () => Effect.void;
        }),
      dispatchViewInput: (_tabId, input) =>
        Effect.gen(function* () {
          dispatched.push(input);
          if (options.onDispatch) yield* options.onDispatch(input);
        }),
      copyViewSelection: () => Effect.succeed(null),
      answerViewDialog: () => Effect.void,
      answerViewFileChooser: () => Effect.void,
    },
    uploadFiles: () => Effect.void,
    discardFiles: () => Effect.void,
  });
  const server = createServer();
  server.on("upgrade", (request, socket, head) =>
    gateway.handleUpgrade(request, socket, head, new URL(request.url ?? "/", "http://127.0.0.1")),
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  const view = gateway.createSession({ memberId: "member", teamSessionId: "team-session", tabId: "tab-1" });
  const url = new URL(`ws://127.0.0.1:${address.port}${view.streamPath}`);
  if (options.frameAck) url.searchParams.set(BROWSER_VIEW_FRAME_ACK_QUERY, "1");
  const socket = new webSockets.WebSocket(url, [`openbot-token.${TOKEN}`]);
  socket.on("message", (data, isBinary) => {
    if (!isBinary) return;
    const raw = Buffer.isBuffer(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(Buffer.concat(Array.isArray(data) ? data : [Buffer.from(data)]));
    receivedFrames.push(decodeBrowserViewFrame(raw).sequence);
  });
  socket.on("close", (_code, reason) => {
    closedReasons.push(reason.toString("utf8"));
  });
  await new Promise<void>((done, fail) => {
    socket.once("open", () => done());
    socket.once("error", (error) => fail(error));
  });
  await started;
  return {
    emitFrame: (frame) => emitFrameFn?.(frame),
    sendRaw: (payload) => socket.send(payload),
    sendInput: (input) => socket.send(encodeBrowserViewInput(input)),
    dispatched,
    receivedFrames,
    closedReasons,
    close: async () => {
      socket.close();
      await Effect.runPromise(gateway.stop());
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

function pointerEvent(
  action: "down" | "up" | "move" | "wheel",
  x: number,
  y: number,
  sequence?: number,
): BrowserViewInput {
  return {
    type: "pointer",
    action,
    x,
    y,
    ...(sequence === undefined ? {} : { sequence }),
    button: "left",
    clickCount: 1,
    deltaX: 0,
    deltaY: action === "wheel" ? 120 : 0,
    modifiers: 0,
  };
}

async function runGatewayFallbackTests(): Promise<NonNullable<Report["gatewayFallbacks"]>> {
  const beforeFrame = await openRawGatewaySession({ frameAck: true });
  try {
    beforeFrame.sendInput(pointerEvent("down", 0.5, 0.5, 1));
    beforeFrame.sendInput(pointerEvent("move", 0.5, 0.5));
    beforeFrame.sendInput(pointerEvent("up", 0.5, 0.5, 1));
    beforeFrame.sendInput(pointerEvent("wheel", 0.5, 0.5, 1));
    beforeFrame.sendInput({ type: "key", action: "down", key: "a", code: "KeyA", text: "", modifiers: 0 });
    await waitUntil("key input after ignored pre-frame pointers", () =>
      beforeFrame.dispatched.some((item) => item.type === "key"),
    );
    const pointerCount = beforeFrame.dispatched.filter((item) => item.type === "pointer").length;
    assert.equal(pointerCount, 0, "Pointers sent before the first frame must not be dispatched.");
  } finally {
    await beforeFrame.close();
  }

  const noRemember = await openRawGatewaySession({ frameAck: false });
  let withoutRememberFramesDispatched = 0;
  try {
    noRemember.emitFrame(makeFrame(1, 1280, 720));
    await waitUntil("frame 1 without frameAck", () => noRemember.receivedFrames.includes(1));
    noRemember.sendInput(pointerEvent("down", 0.5, 0.25, 1));
    noRemember.sendInput(pointerEvent("move", 0.5, 0.25, 1));
    noRemember.sendInput(pointerEvent("up", 0.5, 0.25, 1));
    noRemember.sendInput(pointerEvent("wheel", 0.5, 0.25, 1));
    await waitUntil("4 pointer inputs without rememberFrames", () => noRemember.dispatched.length === 4);
    withoutRememberFramesDispatched = noRemember.dispatched.length;
    for (const item of noRemember.dispatched) {
      assert.equal(item.type, "pointer");
      assert.equal(item.x, 640);
      assert.equal(item.y, 180);
    }
  } finally {
    await noRemember.close();
  }

  const evicted = await openRawGatewaySession({ frameAck: true });
  let evictedFrameFallbackDispatched = 0;
  try {
    for (let sequence = 1; sequence <= 25; sequence += 1) {
      const width = sequence === 1 ? 1280 : 1000;
      const height = sequence === 1 ? 720 : 500;
      evicted.emitFrame(makeFrame(sequence, width, height));
      await waitUntil(`frame ${sequence}`, () => evicted.receivedFrames.includes(sequence));
      evicted.sendInput({ type: "ack", sequence });
    }
    evicted.sendInput(pointerEvent("down", 0.5, 0.5, 1));
    evicted.sendInput(pointerEvent("move", 0.5, 0.5, 1));
    evicted.sendInput(pointerEvent("up", 0.5, 0.5, 1));
    evicted.sendInput(pointerEvent("wheel", 0.5, 0.5, 1));
    await waitUntil("4 pointer inputs after frame eviction", () => evicted.dispatched.length === 4);
    evictedFrameFallbackDispatched = evicted.dispatched.length;
    for (const item of evicted.dispatched) {
      assert.equal(item.type, "pointer");
      assert.equal(item.x, 500);
      assert.equal(item.y, 250);
    }
  } finally {
    await evicted.close();
  }

  const keyGate = Deferred.makeUnsafe<void>();
  let keyStarted = false;
  const raceSession = await openRawGatewaySession({
    frameAck: true,
    onDispatch: (input) =>
      input.type === "key"
        ? Effect.sync(() => {
            keyStarted = true;
          }).pipe(Effect.andThen(Deferred.await(keyGate)))
        : Effect.void,
  });
  let queuedOutOfBandPointer = { x: 0, y: 0 };
  let inFlightPointerAfterAck = { x: 0, y: 0 };
  try {
    raceSession.emitFrame(makeFrame(1, 1280, 720));
    raceSession.emitFrame(makeFrame(2, 800, 600));
    await waitUntil("frames 1 and 2", () => raceSession.receivedFrames.includes(2));
    raceSession.sendInput({ type: "key", action: "down", key: "x", code: "KeyX", text: "", modifiers: 0 });
    await waitUntil("blocking key started", () => keyStarted);
    raceSession.sendInput(pointerEvent("down", 0.5, 0.5, 1));
    await new Promise((done) => setTimeout(done, 20));
    raceSession.sendInput({ type: "ack", sequence: 2 });
    await new Promise((done) => setTimeout(done, 20));
    Effect.runSync(Deferred.succeed(keyGate, undefined));
    const down = await waitForValue("queued pointer down on frame 1", () =>
      raceSession.dispatched.find((item) => item.type === "pointer" && item.action === "down"),
    );
    assert.equal(down.type, "pointer");
    assert.equal(down.x, 640);
    assert.equal(down.y, 360);
    queuedOutOfBandPointer = { x: down.x, y: down.y };

    raceSession.sendInput(pointerEvent("up", 0.5, 0.5, 1));
    const up = await waitForValue("in-flight pointer up on retained frame 1 after ack 2", () =>
      raceSession.dispatched.find((item) => item.type === "pointer" && item.action === "up"),
    );
    assert.equal(up.type, "pointer");
    assert.equal(up.x, 640);
    assert.equal(up.y, 360);
    inFlightPointerAfterAck = { x: up.x, y: up.y };
  } finally {
    await raceSession.close();
  }

  const flowSession = await openRawGatewaySession({ frameAck: true });
  let paddedAckReleasedSequence = 0;
  let pointerAdvancedReleasedSequence = 0;
  try {
    for (let sequence = 1; sequence <= 5; sequence += 1) {
      flowSession.emitFrame(makeFrame(sequence, 900, 600));
    }
    await waitUntil("first 4 in-flight frames", () => flowSession.receivedFrames.length === 4);
    assert.equal(flowSession.receivedFrames.includes(5), false, "Frame 5 should be held while 4 frames are in flight.");
    const paddedAck = `${" ".repeat(140)}${encodeBrowserViewInput({ type: "ack", sequence: 4 })}`;
    assert.ok(Buffer.byteLength(paddedAck) > 128);
    const beforeRelease = performance.now();
    flowSession.sendRaw(paddedAck);
    await waitUntil("frame 5 released by padded ack", () => flowSession.receivedFrames.includes(5));
    assert.ok(performance.now() - beforeRelease < 400, "Padded ack must release held frame without 1s stall.");
    paddedAckReleasedSequence = 5;

    for (let sequence = 6; sequence <= 9; sequence += 1) {
      flowSession.emitFrame(makeFrame(sequence, 900, 600));
    }
    await waitUntil("frames up to 8 in flight", () => flowSession.receivedFrames.includes(8));
    assert.equal(
      flowSession.receivedFrames.includes(9),
      false,
      "Frame 9 should be held while frames 5..8 are in flight.",
    );
    const beforePointerRelease = performance.now();
    flowSession.sendInput(pointerEvent("down", 0.5, 0.5, 8));
    await waitUntil("frame 9 released by pointer advancing drawnSequence", () =>
      flowSession.receivedFrames.includes(9),
    );
    assert.ok(
      performance.now() - beforePointerRelease < 400,
      "Pointer referencing frame 8 must release held frame without 1s stall.",
    );
    pointerAdvancedReleasedSequence = 9;
    const pointerEight = await waitForValue("pointer down for frame 8 dispatched", () =>
      flowSession.dispatched.find((item) => item.type === "pointer" && item.action === "down"),
    );
    assert.equal(pointerEight.type, "pointer");
    assert.equal(pointerEight.x, 450);
    assert.equal(pointerEight.y, 300);
  } finally {
    await flowSession.close();
  }

  return {
    beforeFirstFrameDispatched: 0,
    withoutRememberFramesDispatched,
    evictedFrameFallbackDispatched,
    queuedOutOfBandPointer,
    inFlightPointerAfterAck,
    paddedAckReleasedSequence,
    pointerAdvancedReleasedSequence,
  };
}

interface MountedLiveView {
  dispose: () => void;
  container: HTMLElement;
}

interface LiveViewHarnessModule {
  mountLiveView: (
    container: HTMLElement,
    props: {
      runtime: {
        startLiveView: (input: { tabId: string; viewport?: BrowserViewViewport }) => Promise<void>;
        stopLiveView: () => Promise<void>;
        sendLiveViewInput: (input: BrowserLiveViewInput) => Promise<void>;
        sendLiveViewFiles: () => Promise<void>;
        onLiveViewEvent: (listener: (event: BrowserLiveViewEvent) => void) => () => void;
      };
      tabId: string;
      active: boolean;
      clipboard: boolean;
    },
  ) => MountedLiveView;
}

function isLiveViewHarnessModule(value: unknown): value is LiveViewHarnessModule {
  return (
    typeof value === "object" && value !== null && "mountLiveView" in value && typeof value.mountLiveView === "function"
  );
}

async function buildLiveViewHarness(): Promise<{ module: LiveViewHarnessModule; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "openbot-live-view-harness-"));
  const entry = join(dir, "entry.tsx");
  const outDir = join(dir, "dist");
  const liveViewPath = resolve(REPO_ROOT, "packages/ui/src/features/browser/BrowserLiveView.tsx");
  await writeFile(
    entry,
    [
      'import { render } from "@solidjs/web";',
      `import BrowserLiveView from ${JSON.stringify(liveViewPath)};`,
      "export function mountLiveView(container, props) {",
      "  const dispose = render(() => <BrowserLiveView {...props} />, container);",
      "  return { dispose, container };",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  await build({
    configFile: false,
    logLevel: "error",
    root: REPO_ROOT,
    plugins: [solidPlugin({ performanceTracks: false })],
    resolve: {
      alias: [{ find: "solid-js/web", replacement: "@solidjs/web" }],
      dedupe: ["solid-js", "@solidjs/web"],
    },
    build: {
      outDir,
      emptyOutDir: true,
      reportCompressedSize: false,
      lib: {
        entry,
        formats: ["es"],
        fileName: "harness",
      },
      rolldownOptions: {
        output: { codeSplitting: false },
      },
    },
  });
  const imported = await import(pathToFileURL(join(outDir, "harness.js")).href);
  assert.ok(isLiveViewHarnessModule(imported), "Live view harness must export mountLiveView.");
  return {
    module: imported,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

interface FakeBitmap {
  width: number;
  height: number;
  close: () => void;
}

interface EndToEndLiveViewSession {
  emitFrame: (frame: BrowserScreencastFrame) => void;
  emitClientFrame: (frame: BrowserScreencastFrame) => void;
  endFromHost: (reason: string) => void;
  acks: number[];
  dispatched: DispatchedInput[];
  stoppedEvents: string[];
  container: HTMLElement;
  canvas: HTMLCanvasElement;
  unmount: () => void;
  close: () => Promise<void>;
}

async function openEndToEndLiveView(
  harness: LiveViewHarnessModule,
  dom: { window: Window & typeof globalThis },
  options: {
    getContext: (canvas: HTMLCanvasElement) => unknown;
    createImageBitmap: (source: Blob) => Promise<FakeBitmap>;
  },
): Promise<EndToEndLiveViewSession> {
  const previousBitmapDescriptor = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    writable: true,
    value: options.createImageBitmap,
  });

  const originalDescriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLCanvasElement.prototype, "getContext");
  Object.defineProperty(dom.window.HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    writable: true,
    value(this: HTMLCanvasElement) {
      return options.getContext(this);
    },
  });

  const dispatched: DispatchedInput[] = [];
  const acks: number[] = [];
  const stoppedEvents: string[] = [];
  let emitFrameFn: ((frame: BrowserScreencastFrame) => void) | null = null;
  let endViewFn: ((reason: string) => void) | null = null;
  let hostStarted = false;

  const gateway = new BrowserViewGateway({
    authenticate: (token) => (token === TOKEN ? { id: "member" } : null),
    browser: {
      startView: (_tabId, onFrame, onEnded) =>
        Effect.sync(() => {
          emitFrameFn = onFrame;
          endViewFn = onEnded ?? null;
          hostStarted = true;
          return () => Effect.void;
        }),
      dispatchViewInput: (_tabId, input) =>
        Effect.sync(() => {
          dispatched.push(input);
        }),
      copyViewSelection: () => Effect.succeed(null),
      answerViewDialog: () => Effect.void,
      answerViewFileChooser: () => Effect.void,
    },
    uploadFiles: () => Effect.void,
    discardFiles: () => Effect.void,
  });
  const server = createServer();
  server.on("upgrade", (request, socket, head) =>
    gateway.handleUpgrade(request, socket, head, new URL(request.url ?? "/", "http://127.0.0.1")),
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");

  const listeners = new Set<(event: BrowserLiveViewEvent) => void>();
  const capabilities = new Set([TEAM_BROWSER_VIEW_CAPABILITY, TEAM_BROWSER_VIEW_FRAME_POINT_CAPABILITY]);
  const client = new BrowserViewClient({
    servers: {
      activeServerId: SERVER_ID,
      supportsCapability: (_serverId: string, capability: string) => capabilities.has(capability),
      openBrowserViewStream: (_serverId: string, tabId: string) =>
        Effect.sync(() => {
          const view = gateway.createSession({ memberId: "member", teamSessionId: "team-session", tabId });
          return {
            sessionId: view.id,
            url: `ws://127.0.0.1:${address.port}${view.streamPath}`,
            protocols: [`openbot-token.${TOKEN}`],
          };
        }),
      closeBrowserViewSession: () => Effect.void,
      request: () => Effect.die(new Error("This view sends no request.")),
      finishAttachmentDraft: () => Effect.void,
    },
    uploadFiles: () => Effect.succeed([]),
    onEvent: (event) => {
      if (event.type === "stopped") stoppedEvents.push(event.reason);
      for (const listener of listeners) listener(event);
    },
    writeClipboard: () => undefined,
  });

  const runtime = {
    startLiveView: async (input: { tabId: string; viewport?: BrowserViewViewport }) => {
      await runCauseEffect(client.start(input.tabId, 1, input.viewport));
    },
    stopLiveView: async () => {
      await runCauseEffect(client.stop(1));
    },
    sendLiveViewInput: async (input: BrowserLiveViewInput) => {
      if (input.type === "ack") acks.push(input.sequence);
      client.sendInput(decodeBrowserViewInputValue(input));
    },
    sendLiveViewFiles: async () => undefined,
    onLiveViewEvent: (listener: (event: BrowserLiveViewEvent) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  const container = dom.window.document.createElement("div");
  dom.window.document.body.appendChild(container);
  let mounted: MountedLiveView | null = harness.mountLiveView(container, {
    runtime,
    tabId: "tab-1",
    active: true,
    clipboard: true,
  });
  await waitUntil("host live view started", () => hostStarted);
  const canvas = container.querySelector("canvas");
  assert.ok(canvas !== null, "BrowserLiveView must mount a canvas element.");
  Object.defineProperty(canvas, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      left: 0,
      top: 0,
      right: 1000,
      bottom: 500,
      width: 1000,
      height: 500,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  });

  const unmount = () => {
    mounted?.dispose();
    mounted = null;
  };

  return {
    emitFrame: (frame) => emitFrameFn?.(frame),
    emitClientFrame: (frame) => {
      const event: BrowserLiveViewEvent = {
        type: "frame",
        tabId: "tab-1",
        sequence: frame.sequence,
        width: frame.width,
        height: frame.height,
        image: new Uint8Array(frame.image),
      };
      for (const listener of listeners) listener(event);
    },
    endFromHost: (reason) => endViewFn?.(reason),
    acks,
    dispatched,
    stoppedEvents,
    container,
    canvas,
    unmount,
    close: async () => {
      unmount();
      container.remove();
      await runCauseEffect(client.stop());
      await Effect.runPromise(gateway.stop());
      await new Promise<void>((done) => server.close(() => done()));
      if (originalDescriptor) {
        Object.defineProperty(dom.window.HTMLCanvasElement.prototype, "getContext", originalDescriptor);
      }
      if (previousBitmapDescriptor) {
        Object.defineProperty(globalThis, "createImageBitmap", previousBitmapDescriptor);
      } else {
        Object.defineProperty(globalThis, "createImageBitmap", {
          configurable: true,
          writable: true,
          value: undefined,
        });
      }
    },
  };
}

async function runLiveViewRecoveryTests(): Promise<NonNullable<Report["liveViewRecovery"]>> {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  Object.defineProperty(dom.window.document, "hidden", { configurable: true, get: () => false });
  Object.defineProperty(dom.window.document, "visibilityState", { configurable: true, get: () => "visible" });
  const previousDescriptors = new Map<string, PropertyDescriptor | undefined>();
  const setGlobal = (key: string, value: unknown) => {
    previousDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  setGlobal("navigator", dom.window.navigator);
  setGlobal("Node", dom.window.Node);
  setGlobal("Element", dom.window.Element);
  setGlobal("HTMLElement", dom.window.HTMLElement);
  setGlobal("HTMLCanvasElement", dom.window.HTMLCanvasElement);
  setGlobal("MouseEvent", dom.window.MouseEvent);
  setGlobal("WheelEvent", dom.window.WheelEvent);
  setGlobal("Event", dom.window.Event);
  setGlobal("CustomEvent", dom.window.CustomEvent);
  setGlobal("MutationObserver", dom.window.MutationObserver);
  setGlobal("requestAnimationFrame", (cb: (time: number) => void) => setTimeout(() => cb(performance.now()), 0));
  setGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  const { module: harness, cleanup } = await buildLiveViewHarness();
  try {
    const missingCtx = await openEndToEndLiveView(harness, dom, {
      getContext: () => null,
      createImageBitmap: async () => ({ width: 1000, height: 500, close: () => undefined }),
    });
    const missingContextCount = 130;
    try {
      const startedAt = performance.now();
      for (let sequence = 1; sequence <= missingContextCount; sequence += 1) {
        missingCtx.emitFrame(makeFrame(sequence, 1000, 500));
        await waitUntil(`ack ${sequence} with null 2D context`, () => missingCtx.acks.includes(sequence));
      }
      assert.ok(
        performance.now() - startedAt < 2_500,
        "Missing 2D context must still ack every frame without stalling at 1 fps.",
      );
      assert.equal(missingCtx.stoppedEvents.length, 0, "Host must not disconnect when 2D context is unavailable.");
      assert.equal(missingCtx.acks.length, missingContextCount, "Each frame must be acked exactly once.");
    } finally {
      await missingCtx.close();
    }

    let decodeAttempt = 0;
    const decodeFailureSession = await openEndToEndLiveView(harness, dom, {
      getContext: () => ({ drawImage: () => undefined }),
      createImageBitmap: async () => {
        decodeAttempt += 1;
        if (decodeAttempt >= 2 && decodeAttempt <= 6) {
          throw new Error("Simulated corrupt JPEG frame");
        }
        return { width: 1000, height: 500, close: () => undefined };
      },
    });
    let decodeFailureAcks: number[] = [];
    let decodeFailureClick = { x: 0, y: 0 };
    try {
      for (let sequence = 1; sequence <= 6; sequence += 1) {
        decodeFailureSession.emitFrame(makeFrame(sequence, 1000, 500));
        await waitUntil(`ack ${sequence} during decode failure recovery`, () =>
          decodeFailureSession.acks.includes(sequence),
        );
      }
      decodeFailureSession.canvas.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, clientX: 500, clientY: 250, button: 0, detail: 1 }),
      );
      decodeFailureSession.canvas.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, clientX: 500, clientY: 250, button: 0, detail: 1 }),
      );
      const clickDown = await waitForValue("click down after decode failures", () =>
        decodeFailureSession.dispatched.find((item) => item.type === "pointer" && item.action === "down"),
      );
      await waitForValue("click up after decode failures", () =>
        decodeFailureSession.dispatched.find((item) => item.type === "pointer" && item.action === "up"),
      );
      assert.equal(clickDown.type, "pointer");
      assert.equal(clickDown.x, 500);
      assert.equal(clickDown.y, 250);
      decodeFailureClick = { x: clickDown.x, y: clickDown.y };

      decodeFailureSession.emitFrame(makeFrame(7, 1000, 500));
      await waitUntil("ack 7 after recovery", () => decodeFailureSession.acks.includes(7));
      assert.deepEqual(decodeFailureSession.acks, [1, 2, 3, 4, 5, 6, 7]);
      assert.equal(decodeFailureSession.stoppedEvents.length, 0);
      decodeFailureAcks = [...decodeFailureSession.acks];
    } finally {
      await decodeFailureSession.close();
    }

    const firstDecodeGate = Deferred.makeUnsafe<FakeBitmap>();
    let firstDecodeStarted = false;
    let decodeCallCount = 0;
    const supersededSession = await openEndToEndLiveView(harness, dom, {
      getContext: () => ({ drawImage: () => undefined }),
      createImageBitmap: async () => {
        decodeCallCount += 1;
        if (decodeCallCount === 1) {
          firstDecodeStarted = true;
          return await Effect.runPromise(Deferred.await(firstDecodeGate));
        }
        return { width: 1000, height: 500, close: () => undefined };
      },
    });
    let supersededAcks: number[] = [];
    try {
      supersededSession.emitFrame(makeFrame(1, 1000, 500));
      await waitUntil("first decode started", () => firstDecodeStarted);
      supersededSession.emitFrame(makeFrame(2, 1000, 500));
      supersededSession.emitFrame(makeFrame(3, 1000, 500));
      supersededSession.emitFrame(makeFrame(4, 1000, 500));
      supersededSession.emitFrame(makeFrame(5, 1000, 500));
      await new Promise((done) => setTimeout(done, 40));
      Effect.runSync(Deferred.succeed(firstDecodeGate, { width: 1000, height: 500, close: () => undefined }));
      await waitUntil("queued frame 4 covers superseded frames and releases frame 5", () =>
        supersededSession.acks.includes(5),
      );
      assert.deepEqual(supersededSession.acks, [1, 4, 5]);
      assert.equal(supersededSession.stoppedEvents.length, 0);
      supersededAcks = [...supersededSession.acks];
    } finally {
      await supersededSession.close();
    }

    const restartedStreamSession = await openEndToEndLiveView(harness, dom, {
      getContext: () => ({ drawImage: () => undefined }),
      createImageBitmap: async () => ({ width: 1000, height: 500, close: () => undefined }),
    });
    let restartedStreamAcks: number[] = [];
    try {
      for (let sequence = 1; sequence <= 4; sequence += 1) {
        restartedStreamSession.emitClientFrame(makeFrame(sequence, 1000, 500));
        await waitUntil(
          `trailing stream A frame ${sequence} acked`,
          () => restartedStreamSession.acks.length === sequence,
        );
      }
      for (let sequence = 1; sequence <= 5; sequence += 1) {
        restartedStreamSession.emitFrame(makeFrame(sequence, 1000, 500));
        await waitUntil(`stream B frame ${sequence} acked`, () => restartedStreamSession.acks.length === 4 + sequence);
      }
      assert.deepEqual(restartedStreamSession.acks, [1, 2, 3, 4, 1, 2, 3, 4, 5]);
      assert.equal(restartedStreamSession.stoppedEvents.length, 0);
      restartedStreamAcks = [...restartedStreamSession.acks];
    } finally {
      await restartedStreamSession.close();
    }

    const unmountBitmapGate = Deferred.makeUnsafe<FakeBitmap>();
    let unmountDecodeStarted = false;
    let unmountBitmapClosed = false;
    const unmountSession = await openEndToEndLiveView(harness, dom, {
      getContext: () => ({ drawImage: () => undefined }),
      createImageBitmap: async () => {
        unmountDecodeStarted = true;
        return await Effect.runPromise(Deferred.await(unmountBitmapGate));
      },
    });
    let unmountAcksAfterTeardown = 0;
    try {
      unmountSession.emitFrame(makeFrame(1, 1000, 500));
      await waitUntil("unmount decode started", () => unmountDecodeStarted);
      unmountSession.emitFrame(makeFrame(2, 1000, 500));
      unmountSession.emitFrame(makeFrame(3, 1000, 500));
      await new Promise((done) => setTimeout(done, 25));
      unmountSession.unmount();
      Effect.runSync(
        Deferred.succeed(unmountBitmapGate, {
          width: 1000,
          height: 500,
          close: () => {
            unmountBitmapClosed = true;
          },
        }),
      );
      await flushMicrotasks();
      unmountAcksAfterTeardown = unmountSession.acks.length;
      assert.equal(unmountAcksAfterTeardown, 0, "No ack may be sent after unmount.");
      assert.equal(unmountBitmapClosed, true, "Bitmap decoded after unmount must be closed.");
    } finally {
      await unmountSession.close();
    }

    const stoppedBitmapGate = Deferred.makeUnsafe<FakeBitmap>();
    let stoppedDecodeStarted = false;
    let stoppedBitmapClosed = false;
    const stoppedSession = await openEndToEndLiveView(harness, dom, {
      getContext: () => ({ drawImage: () => undefined }),
      createImageBitmap: async () => {
        stoppedDecodeStarted = true;
        return await Effect.runPromise(Deferred.await(stoppedBitmapGate));
      },
    });
    let stoppedAcksAfterStop = 0;
    try {
      stoppedSession.emitFrame(makeFrame(1, 1000, 500));
      await waitUntil("stopped decode started", () => stoppedDecodeStarted);
      stoppedSession.emitFrame(makeFrame(2, 1000, 500));
      stoppedSession.emitFrame(makeFrame(3, 1000, 500));
      await new Promise((done) => setTimeout(done, 25));
      stoppedSession.endFromHost("Tab closed by host.");
      await waitUntil("stopped event delivered to live view", () => stoppedSession.stoppedEvents.length === 1);
      Effect.runSync(
        Deferred.succeed(stoppedBitmapGate, {
          width: 1000,
          height: 500,
          close: () => {
            stoppedBitmapClosed = true;
          },
        }),
      );
      await flushMicrotasks();
      stoppedAcksAfterStop = stoppedSession.acks.length;
      assert.equal(stoppedAcksAfterStop, 0, "No ack may be sent after host stopped event.");
      assert.equal(stoppedBitmapClosed, true, "Bitmap decoded after host stopped event must be closed.");
    } finally {
      await stoppedSession.close();
    }

    return {
      missingContextFramesAcked: missingContextCount,
      decodeFailureAcks,
      decodeFailureClick,
      supersededAcks,
      restartedStreamAcks,
      unmountAcksAfterTeardown,
      unmountBitmapClosed,
      stoppedAcksAfterStop,
      stoppedBitmapClosed,
    };
  } finally {
    await cleanup();
    for (const [key, descriptor] of previousDescriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: undefined });
    }
  }
}

function refuses(payload: unknown): boolean {
  try {
    parseLiveViewStart(payload);
    return false;
  } catch {
    return true;
  }
}

const report: Report = { passed: false };
try {
  report.signInPage = await openView({ hostHasViewport: true, pageSize: SIGN_IN_PAGE });
  assert.deepEqual(
    report.signInPage.hostPageSize,
    SIGN_IN_PAGE,
    "The host lays out the sign-in page at the size of the sign-in box.",
  );

  report.fullBrowserView = await openView({ hostHasViewport: true, pageSize: null });
  assert.equal(report.fullBrowserView.hostPageSize, null, "A view that asks for no size keeps the host page size.");

  report.olderHost = await openView({ hostHasViewport: false, pageSize: SIGN_IN_PAGE });
  assert.equal(report.olderHost.hostPageSize, null, "A host without the page size feature gets no size request.");

  const refused = {
    "too narrow": { tabId: "tab", viewport: { width: 100, height: 503 } },
    "too tall": { tabId: "tab", viewport: { width: 670, height: 9_000 } },
    "not whole": { tabId: "tab", viewport: { width: 670.5, height: 503 } },
    "not a number": { tabId: "tab", viewport: { width: "670", height: 503 } },
    "no tab": { viewport: SIGN_IN_PAGE },
    "only a tab id": "tab",
  };
  report.refusedPageSizes = Object.entries(refused)
    .filter(([, payload]) => refuses(payload))
    .map(([name]) => name);
  assert.deepEqual(report.refusedPageSizes, Object.keys(refused), "The main process refuses each bad page size.");

  report.gatewayFallbacks = await runGatewayFallbackTests();
  report.liveViewRecovery = await runLiveViewRecoveryTests();

  report.passed = true;
} finally {
  await mkdir(OUT, { recursive: true });
  await writeFile(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
}
process.stdout.write(`browser-view-sign-in-page-size-e2e passed: ${resolve(OUT, "report.json")}\n`);
