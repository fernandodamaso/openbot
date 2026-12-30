import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import { createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Exit } from "effect";
import { chromium, type Page } from "playwright-core";
import type * as Ws from "ws";
import { z } from "zod";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { RemoteDesktopRuntimePaths } from "../src/main/remote-desktop-runtime-artifact";
import { type RemoteScreenAuditEvent, RemoteScreenGateway } from "../src/main/remote-screen-gateway";
import { SunshineMoonlightRuntime } from "../src/main/sunshine-moonlight-runtime";
import { listenOnLoopback } from "./electron-fixture";

declare global {
  interface Window {
    openbotNoPictureE2eReport?: (data: unknown) => void;
    openbotE2eFailPeer?: () => void;
    openbotE2ePeer?: RTCPeerConnection;
    openbotE2ePeerConfig?: RTCConfiguration;
    openbotE2eReceived?: string[];
    openbotE2eSettings?: unknown;
  }
}

const logger = createOpenBotLogger("remote-desktop-no-picture-e2e");
const requireModule = createRequire(import.meta.url);
const webSockets: typeof Ws = requireModule(join(dirname(requireModule.resolve("ws/package.json")), "index.js"));
const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build/remote-desktop-no-picture-e2e");
const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const browserExecutable = option("browser-executable");
const MARKER = "sunshine-software-encoder";
const STARTUP_FALLBACK_DIAGNOSTIC =
  "OpenBot: Sunshine did not start with the hardware encoder. Sunshine uses the software encoder for 7 days.\n";
const STARTUP_READINESS_TIMEOUT_MS = 500;
const SIX_DAYS_MS = 6 * 24 * 60 * 60 * 1000;
const EIGHT_DAYS_MS = 8 * 24 * 60 * 60 * 1000;
const PORT_SEARCH_ATTEMPTS = 50;
const NO_PICTURE_TEXT = sourceText("error.remote.noPictureSwitchEncoder");
const TOO_SLOW_TEXT = sourceText("error.remote.streamTooSlowLowerQuality");
const NO_KEY_FRAME_TEXT = "ConnectionTerminated with code -101";
const PEER_FAILED_TEXT = "Changing Peer State to failed";
const UNUSED_PATHS: RemoteDesktopRuntimePaths = {
  sunshine: "/nonexistent/sunshine",
  moonlightWebServer: "/nonexistent/web-server",
  moonlightStreamer: "/nonexistent/streamer",
};
const DISPLAY = { id: "1", label: "Primary display", width: 1920, height: 1080, primary: true };
interface StreamFiles {
  page: string;
  script: string;
}
const VIEWER_SCRIPT = '<script type="module" src="stream.js"></script>';
const streamPage = (stats: string, afterLoad = ""): StreamFiles => ({
  page: `<!doctype html><html><head><meta charset="utf-8"><script>
window.RTCPeerConnection = class extends EventTarget {
  connectionState = "connected";
  constructor() {
    super();
    queueMicrotask(() => this.dispatchEvent(new Event("track")));
  }
  async getStats() { return new Map(${stats}); }
  close() { this.connectionState = "closed"; }
};
const reportMoonlightError = (message) => {
  const sessionId = /\\/sessions\\/([A-Za-z0-9-]+)\\/moonlight/.exec(location.pathname)[1];
  const payload = { source: "openbot-moonlight", type: "viewer-state", sessionId, state: "error", message };
  window.parent.postMessage(payload, "*");
  void fetch("/v1/remote-screen/sessions/" + sessionId + "/viewer-state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
};
window.openbotE2eFailPeer = () => {
  if (window.openbotE2ePeer.connectionState !== "closed") reportMoonlightError(${JSON.stringify(PEER_FAILED_TEXT)});
};
</script>${VIEWER_SCRIPT}</head><body></body></html>`,
  script: `window.openbotE2ePeer = new RTCPeerConnection();
${afterLoad}`,
});
const STREAM_WITHOUT_FRAMES = streamPage('[["video", { type: "inbound-rtp", kind: "video", framesDecoded: 0 }]]');
const STREAM_WITHOUT_VIDEO = streamPage("[]");
const STREAM_ENDED_WITHOUT_KEY_FRAME = streamPage("[]", `reportMoonlightError(${JSON.stringify(NO_KEY_FRAME_TEXT)});`);

const TCP_RELAYS = ["turn:relay.test:3478?transport=tcp", "turns:relay.test:443?transport=tcp"];
const UDP_RELAYS = ["turn:relay.test:3478?transport=udp"];
const relayPage = (
  relays: string[],
  udpVideo: string,
  tcpVideo: string,
  tcpError = "",
  addsVideo = true,
): StreamFiles => ({
  page: `<!doctype html><html><head><script>
window.RTCPeerConnection = class extends EventTarget {
  connectionState = "connected";
  constructor(config) {
    super();
    if (${addsVideo}) queueMicrotask(() => this.dispatchEvent(new Event("track")));
    window.openbotE2ePeerConfig = config;
    if (${JSON.stringify(tcpError)} && config.iceTransportPolicy === "relay") this.connectionState = "new";
  }
  async getStats() {
    const video = window.openbotE2ePeerConfig.iceTransportPolicy === "relay" ? ${tcpVideo} : ${udpVideo};
    return new Map(video ? [["video", { type: "inbound-rtp", kind: "video", ...video }]] : []);
  }
  close() { this.connectionState = "closed"; }
};
</script>${VIEWER_SCRIPT}</head><body></body></html>`,
  script: `{
  window.openbotE2eSettings = JSON.parse(localStorage.getItem("mlSettings") || "{}");
  new RTCPeerConnection({ iceServers: [{ urls: "stun:relay.test:3478" }, { urls: ${JSON.stringify(relays)}, username: "u", credential: "c" }], iceTransportPolicy: "all" });
  const sessionId = /\\/sessions\\/([A-Za-z0-9-]+)\\/moonlight/.exec(location.pathname)[1];
  const failed = ${JSON.stringify(tcpError)} && window.openbotE2ePeerConfig.iceTransportPolicy === "relay";
  const payload = { source: "openbot-moonlight", type: "viewer-state", sessionId, ...(failed ? { state: "error", message: ${JSON.stringify(tcpError)} } : { state: "connected", transport: "p2p" }) };
  window.parent.postMessage(payload, "*");
  void fetch("/v1/remote-screen/sessions/" + sessionId + "/viewer-state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
}`,
});
const ALL_RELAYS = [...UDP_RELAYS, ...TCP_RELAYS];
const NOT_CONNECTED_TEXT = "Failed to establish the required WebRTC connection.";
const NOT_PAIRED_TEXT = "Host is not paired";
const PICTURE = "{ framesDecoded: 40, packetsReceived: 400, packetsLost: 0 }";
const LOST_VIDEO = "{ framesDecoded: 3, packetsReceived: 210, packetsLost: 3600 }";
const SLOW_VIDEO = "{ framesDecoded: 0, packetsReceived: 500, packetsLost: 5 }";

const viewerReportSchema = z.object({
  source: z.literal("openbot-moonlight"),
  type: z.literal("viewer-state"),
  state: z.string(),
  transport: z.string().optional(),
  message: z.string().optional(),
  noPicture: z.boolean().optional(),
});
type ViewerReport = z.infer<typeof viewerReportSchema>;

function createRuntime(platform: "win32" | "linux", stateDirectory: string) {
  return new SunshineMoonlightRuntime({
    paths: UNUSED_PATHS,
    stateDirectory,
    platform,
    credentials: { username: "openbot-e2e", password: "openbot-local-e2e-only" },
    getDisplays: () => [DISPLAY],
    getIceServers: () => Effect.succeed([]),
    allocateSunshineBasePort: () => Effect.succeed(47_990),
    allocateMoonlightPort: () => Effect.succeed(48_990),
    allocateWebRtcPortRange: () => Effect.succeed({ min: 49_000, max: 49_010 }),
    spawnProcess: () => {
      throw new Error("The E2E test does not start Sunshine.");
    },
  });
}

async function startHost(
  platform: "win32" | "linux",
  sessionCount: number,
  stream = STREAM_WITHOUT_FRAMES,
  startReplies: unknown[] = [],
) {
  const moonlight = createServer((request, response) => {
    if ((request.url ?? "").startsWith("/stream.html")) {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(stream.page);
      return;
    }
    if (request.url === "/stream.js") {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      response.end(stream.script);
      return;
    }
    response.writeHead(404);
    response.end();
  });
  const moonlightMessages: string[] = [];
  const socketEvents: string[] = [];
  const moonlightEvents = new EventEmitter();
  let socketCount = 0;
  const moonlightSockets = new webSockets.WebSocketServer({ server: moonlight, path: "/api/host/stream" });
  moonlightSockets.on("connection", (socket) => {
    socketCount += 1;
    const socketNumber = socketCount;
    socket.on("close", () => {
      socketEvents.push(`${socketNumber} closed`);
      moonlightEvents.emit("message");
    });
    socket.send(JSON.stringify({ Setup: { ice_servers: [] } }));
    socket.on("message", (data) => {
      moonlightMessages.push(data.toString());
      socketEvents.push(`${socketNumber} ${Object.keys(JSON.parse(data.toString()))[0]}`);
      if (data.toString().includes("StartStream")) for (const reply of startReplies) socket.send(JSON.stringify(reply));
      moonlightEvents.emit("message");
    });
  });
  const moonlightPort = await listenOnLoopback(moonlight);
  const stateDirectory = await mkdtemp(join(tmpdir(), `openbot-no-picture-e2e-${platform}-`));
  const runtime = createRuntime(platform, stateDirectory);
  const audits: RemoteScreenAuditEvent[] = [];
  const diagnostics: string[] = [];
  const gateway = new RemoteScreenGateway({
    platform,
    unattended: false,
    sessionEnvironment: { DISPLAY: ":0" },
    runtimePaths: UNUSED_PATHS,
    runtimeStateDirectory: stateDirectory,
    getRuntimeCredentials: () => Effect.succeed({ username: "openbot-e2e", password: "openbot-local-e2e-only" }),
    getDisplays: () => [DISPLAY],
    getIceServers: () => Effect.succeed([]),
    audit: (event) => audits.push(event),
    onDiagnostic: (_source, message) => diagnostics.push(message),
    createRuntime: () => ({
      start: () =>
        Effect.succeed({
          authHeader: "x-openbot-e2e",
          baseUrl: `http://127.0.0.1:${moonlightPort}`,
          hostId: 1,
          hostIds: [1, 2, 3, 4],
          desktopAppId: 1,
          displays: [DISPLAY],
          selectedDisplayId: DISPLAY.id,
        }),
      selectDisplay: () => Effect.void,
      stop: () => Effect.void,
      canSwitchToSoftwareEncoder: () => runtime.canSwitchToSoftwareEncoder(),
      noPictureReceived: runtime.noPictureReceived,
    }),
  });
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (!gateway.handlesHttp(url)) {
      response.writeHead(404);
      response.end();
      return;
    }
    void runCauseEffect(gateway.handleHttp(request, response, url));
  });
  server.on("upgrade", (request, socket, head) =>
    gateway.handleUpgrade(request, socket, head, new URL(request.url ?? "/", "http://127.0.0.1")),
  );
  const origin = `http://127.0.0.1:${await listenOnLoopback(server)}`;
  const viewerUrls: string[] = [];
  for (let index = 0; index < sessionCount; index += 1) {
    const session = await runCauseEffect(
      gateway.createSession({
        serverId: `no-picture-e2e-${platform}`,
        memberId: `no-picture-e2e-member-${index + 1}`,
        teamSessionId: `no-picture-e2e-team-session-${index + 1}`,
        teamSessionExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        publicHttpBaseUrl: origin,
      }),
    );
    viewerUrls.push(`${session.viewerUrl}#${session.viewerGrant}`);
  }
  const close = async () => {
    await runCauseEffect(gateway.stop());
    server.close();
    moonlightSockets.close();
    moonlight.close();
  };
  const recorded = () => ({
    errors: audits.filter(({ event }) => event === "error").map(({ reason }) => reason),
    refusals: diagnostics.flatMap((line) => /Moonlight rejected remote session \S+: (.*)\n$/u.exec(line)?.[1] ?? []),
  });
  return { runtime, stateDirectory, viewerUrls, moonlightMessages, socketEvents, moonlightEvents, recorded, close };
}

async function markerUntil(stateDirectory: string): Promise<number | null> {
  return readFile(join(stateDirectory, MARKER), "utf8").then(Number, () => null);
}

async function sunshineEncoderLines(runtime: SunshineMoonlightRuntime, stateDirectory: string): Promise<string[]> {
  await Effect.runPromise(Effect.exit(runtime.start()));
  await Effect.runPromise(Effect.exit(runtime.stop()));
  const config = await readFile(join(stateDirectory, "sunshine.conf"), "utf8");
  return config.split("\n").filter((line) => line.startsWith("encoder"));
}

const browser = await chromium.launch(
  browserExecutable ? { executablePath: browserExecutable } : { channel: "chrome" },
);

const isError = (report: ViewerReport | undefined) => report?.state === "error";
const isNoPicture = (report: ViewerReport | undefined) => isError(report) && report?.noPicture === true;

async function forwardReports(page: Page, onReport: (report: ViewerReport) => void): Promise<void> {
  await page.exposeBinding("openbotNoPictureE2eReport", (_source, data: unknown) => {
    const report = viewerReportSchema.safeParse(data);
    if (report.success) onReport(report.data);
  });
  await page.addInitScript(() => {
    addEventListener("message", (event) => window.openbotNoPictureE2eReport?.(event.data));
  });
}

async function watchUntilError(
  viewerUrl: string,
  accept = isError,
  elapsedMs = 61_000,
  afterReport?: (page: Page, reports: ViewerReport[], reported: EventEmitter) => Promise<void>,
): Promise<ViewerReport> {
  const page = await browser.newPage();
  try {
    await page.clock.install();
    const errorReport = Promise.withResolvers<ViewerReport>();
    const reports: ViewerReport[] = [];
    const reported = new EventEmitter();
    await forwardReports(page, (report) => {
      reports.push(report);
      reported.emit("report");
      if (accept(report)) errorReport.resolve(report);
    });
    const hostHandledError = page.waitForResponse(
      (response) =>
        response.url().endsWith("/viewer-state") &&
        response.request().method() === "POST" &&
        accept(viewerReportSchema.safeParse(response.request().postDataJSON()).data),
      { timeout: 120_000 },
    );
    await page.goto(viewerUrl);
    await page.waitForURL(/\/moonlight\/stream\.html/);
    await page.waitForFunction(() => window.openbotE2ePeer !== undefined);
    await page.clock.fastForward(elapsedMs);
    const [report, response] = await Promise.all([errorReport.promise, hostHandledError]);
    assert.equal(response.status(), 204);
    await afterReport?.(page, reports, reported);
    return report;
  } finally {
    await page.close();
  }
}

async function keepsNoPictureAfterPeerFails(page: Page, reports: ViewerReport[], reported: EventEmitter) {
  await page.evaluate(() => {
    window.openbotE2eFailPeer?.();
    window.postMessage({ source: "openbot-moonlight", type: "viewer-state", state: "connecting" }, "*");
  });
  const lastErrorIsNoPicture = () =>
    reports.some((report) => report.state === "connecting") && isNoPicture(reports.filter(isError).at(-1));
  while (!lastErrorIsNoPicture()) await once(reported, "report", { signal: AbortSignal.timeout(20_000) });
}

async function checkRefusedPage(pageUrl: URL, status: number) {
  const page = await browser.newPage();
  try {
    const reported = Promise.withResolvers<ViewerReport>();
    await forwardReports(page, reported.resolve);
    assert.equal((await page.goto(pageUrl.toString()))?.status(), status);
    const viewerReport = await reported.promise;
    assert.equal(viewerReport.state, "error", "A refused viewer page tells the app at once.");
    return { status, viewerReport };
  } finally {
    await page.close();
  }
}

async function checkRefusedViewer(viewerUrl: string) {
  const endedViewer = new URL("/v1/remote-screen/sessions/ended-session/viewer", viewerUrl);
  const [unauthorized, endedPage, endedStream, file] = await Promise.all([
    checkRefusedPage(new URL("moonlight/stream.html", viewerUrl), 401),
    checkRefusedPage(endedViewer, 404),
    checkRefusedPage(new URL("moonlight/stream.html", endedViewer), 404),
    fetch(new URL("moonlight/stream.js", viewerUrl)),
  ]);
  assert.equal(file.status, 401);
  assert.equal(await file.text(), "Remote viewer is not authorized.");
  return { unauthorized, endedPage, endedStream };
}

const answeringPage = (answers: number): StreamFiles => ({
  page: `<!doctype html><html><head>${VIEWER_SCRIPT}</head><body></body></html>`,
  script: `const socket = window.openbotViewerStart.socket;
const received = window.openbotViewerStart.takeEvents().filter((event) => event.type === "message").map((event) => event.data);
socket.addEventListener("message", (event) => received.push(event.data));
window.openbotE2eReceived = received;
const send = () => {
  for (const message of [{ Init: { host_id: 1 } }, { SetTransport: "WebRTC" }, { StartStream: { settings: { fps: 1 } } }, ...Array(${answers}).fill({ WebRtc: { Description: { ty: "answer", sdp: "" } } })])
    socket.send(JSON.stringify(message));
};
if (socket.readyState === WebSocket.OPEN) send();
else socket.addEventListener("open", send);
socket.addEventListener("close", () => received.push("closed"));`,
});
const START_PAGE = answeringPage(1);
const STREAM_STARTS = [{ ConnectionComplete: {} }];
const START_FAILED = JSON.stringify({
  DebugLog: { message: sourceText("error.remote.sunshineStartFailed"), ty: "fatalDescription" },
});

async function openStartPage(answers: number, startReplies: unknown[]) {
  const host = await startHost("linux", 1, answeringPage(answers), startReplies);
  const page = await browser.newPage();
  await page.addInitScript(() => {
    RTCRtpReceiver.getCapabilities = () => ({
      codecs: [{ mimeType: "video/H264", clockRate: 90_000, sdpFmtpLine: "profile-level-id=42e01f" }],
      headerExtensions: [],
    });
  });
  await page.goto(host.viewerUrls[0] ?? "");
  await page.waitForFunction(() => window.openbotE2eReceived !== undefined);
  return {
    recorded: host.recorded,
    received: () => page.evaluate(() => window.openbotE2eReceived ?? []),
    untilReceived: (message: string) =>
      page.waitForFunction((expected) => window.openbotE2eReceived?.includes(expected), message, { timeout: 30_000 }),
    close: async () => {
      await page.close();
      await host.close();
      await rm(host.stateDirectory, { force: true, recursive: true });
    },
  };
}

async function checkStartLimit() {
  const healthy = await openStartPage(2, STREAM_STARTS);
  const opened = [healthy];
  try {
    const hostHangs = await openStartPage(1, []);
    opened.push(hostHangs);
    const viewerHangs = await openStartPage(1, STREAM_STARTS);
    opened.push(viewerHangs);
    await Promise.all([hostHangs.untilReceived(START_FAILED), viewerHangs.untilReceived(START_FAILED)]);
    const [healthyMessages, hostMessages, viewerMessages] = await Promise.all(opened.map((run) => run.received()));
    assert.ok(!healthyMessages?.includes(START_FAILED), "A start with video gets no error after the limit.");
    for (const messages of [healthyMessages, hostMessages, viewerMessages])
      assert.ok(!messages?.includes("closed"), "The control socket stays open, so the session can still end or retry.");
    assert.deepEqual(healthy.recorded(), { errors: [], refusals: [] });
    for (const run of [hostHangs, viewerHangs])
      assert.deepEqual(
        run.recorded(),
        { errors: ["stream_start_timeout"], refusals: [] },
        "The host's own start limit is not a refusal by Moonlight.",
      );
    return { healthyMessages, hostMessages, viewerMessages };
  } finally {
    await Promise.all(opened.map((run) => run.close()));
  }
}

async function checkRefusals() {
  const refusals = [
    { DebugLog: { message: "Failed to start stream because the host is not paired", ty: "fatalDescription" } },
    { DebugLog: { message: "Failed Stage: RTSP handshake with error code 111", ty: "fatal" } },
  ];
  const run = await openStartPage(1, [
    { DebugLog: { message: "Launching streamer", ty: null } },
    { DebugLog: { message: 'The setting "ty":"fatal" is not a type', ty: "informError" } },
    ...refusals,
  ]);
  try {
    const messages = refusals.map((refusal) => JSON.stringify(refusal));
    await Promise.all(messages.map((message) => run.untilReceived(message)));
    const recorded = run.recorded();
    assert.deepEqual(
      recorded,
      { errors: ["moonlight_stream_rejected", "moonlight_stream_rejected"], refusals: messages },
      "The host records each refusal by Moonlight, and no other message.",
    );
    return recorded;
  } finally {
    await run.close();
  }
}

async function checkStreamStart() {
  const host = await startHost("linux", 1, START_PAGE);
  const page = await browser.newPage();
  const names = () => host.moonlightMessages.map((message) => Object.keys(JSON.parse(message))[0]);
  const untilMessages = async (count: number) => {
    while (names().length < count) await once(host.moonlightEvents, "message", { signal: AbortSignal.timeout(20_000) });
  };
  try {
    const viewerUrl = host.viewerUrls[0] ?? "";
    await untilMessages(2);
    const wrongGrant = await fetch(new URL("authorize", viewerUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant: "wrong",
        stream: {
          bitrate_kbps: 10_000,
          fps: 60,
          width: 1920,
          height: 1080,
          play_audio_local: false,
          supported_codecs: 1,
          hdr: false,
        },
      }),
    });
    assert.equal(wrongGrant.status, 401);
    assert.deepEqual(names(), ["Init", "SetTransport"], "Only the preparation reaches Moonlight before the grant.");
    await page.addInitScript(() => {
      localStorage.setItem("mlSettings", JSON.stringify({ videoSizeCustom: { width: 1280, height: 720 } }));
      RTCRtpReceiver.getCapabilities = () => ({
        codecs: [{ mimeType: "video/H264", clockRate: 90_000, sdpFmtpLine: "profile-level-id=42e01f" }],
        headerExtensions: [],
      });
    });
    await page.goto(viewerUrl);
    await untilMessages(4);
    assert.deepEqual(
      names(),
      ["Init", "SetTransport", "StartStream", "WebRtc"],
      "Each message reaches Moonlight once.",
    );
    const { settings } = z
      .object({ StartStream: z.object({ settings: z.record(z.string(), z.unknown()) }) })
      .parse(JSON.parse(host.moonlightMessages[2] ?? "")).StartStream;
    assert.equal(settings.width, 1_280, "The host starts the stream with the settings of the viewer page.");
    assert.equal(settings.fps, 60);
    const received = await page.evaluate(() => window.openbotE2eReceived);
    assert.deepEqual(received, [JSON.stringify({ Setup: { ice_servers: [] } })], "The viewer gets the early messages.");
    assert.equal(new URL(page.url()).hash, "", "The grant leaves the address.");
    return { messages: names(), settings };
  } finally {
    await page.close();
    await host.close();
    await rm(host.stateDirectory, { force: true, recursive: true });
  }
}

async function checkNextViewerEndsStream() {
  const host = await startHost("linux", 1, START_PAGE);
  const page = await browser.newPage();
  const untilEvent = async (event: string) => {
    const signal = AbortSignal.timeout(20_000);
    while (!host.socketEvents.includes(event)) await once(host.moonlightEvents, "message", { signal });
  };
  try {
    await page.goto(host.viewerUrls[0] ?? "");
    await untilEvent("1 WebRtc");
    await page.reload();
    await untilEvent("2 StartStream");
    const events = [...host.socketEvents];
    const closed = events.indexOf("1 closed");
    assert.ok(
      closed >= 0 && closed < events.indexOf("2 StartStream"),
      "The stream of the page before ends before the next stream starts.",
    );
    assert.equal(
      events.slice(0, closed).findLast((event) => event.startsWith("1 ")),
      "1 SetTransport",
      "Moonlight gets a request that it answers on the closed socket, which ends its streamer.",
    );
    return events;
  } finally {
    await page.close();
    await host.close();
    await rm(host.stateDirectory, { force: true, recursive: true });
  }
}

async function checkPhoneWithoutWebRtc() {
  const host = await startHost("linux", 1, START_PAGE);
  const page = await browser.newPage();
  try {
    await page.addInitScript(() => {
      Object.assign(window, { __openbotRemote: {}, RTCPeerConnection: undefined });
    });
    const [report] = await Promise.all([
      page.waitForRequest((request) => request.url().endsWith("/moonlight/openbot-phone-network")),
      page.goto(host.viewerUrls[0] ?? ""),
    ]);
    const { state, peer } = z.object({ state: z.string(), peer: z.number() }).parse(report.postDataJSON());
    assert.deepEqual({ state, peer }, { state: "unavailable", peer: 0 });
    return { state };
  } finally {
    await page.close();
    await host.close();
    await rm(host.stateDirectory, { force: true, recursive: true });
  }
}

interface RelayRun {
  loads: number;
  config: RTCConfiguration | undefined;
  reports: ViewerReport[];
  quality: StreamQuality;
  nextSessionQuality: StreamQuality | null;
}

const streamQualitySchema = z.object({ bitrate: z.number().optional(), fps: z.number().optional() });
type StreamQuality = z.infer<typeof streamQualitySchema>;
const PHONE_QUALITY = { bitrate: 10_000, fps: 60 };
const LOWERED_QUALITY = { bitrate: 3_000, fps: 30 };
const TCP_RELAY_QUALITY = { bitrate: 1_000, fps: 30 };

interface RelayStep {
  forwardMs: number;
  reportCount: number;
}

async function watchRelay(
  stream: StreamFiles,
  steps: RelayStep[],
  platform: "win32" | "linux" = "linux",
  preparePage?: (page: Page) => Promise<void>,
): Promise<RelayRun> {
  const host = await startHost(platform, platform === "linux" ? 2 : 1, stream);
  const page = await browser.newPage();
  try {
    await page.clock.install();
    const reports: ViewerReport[] = [];
    let loads = 0;
    page.on("load", () => {
      if (page.url().includes("/moonlight/stream.html")) loads += 1;
    });
    await forwardReports(page, (report) => reports.push(report));
    await preparePage?.(page);
    const settled = async (count: number) => {
      const deadline = AbortSignal.timeout(20_000);
      while (reports.length < count) {
        deadline.throwIfAborted();
        await page.evaluate(() => new Promise((resolveFrame) => requestAnimationFrame(resolveFrame))).catch(() => null);
      }
    };
    await page.goto(host.viewerUrls[0] ?? "");
    await page.waitForURL(/\/moonlight\/stream\.html/);
    await settled(2);
    for (const { forwardMs, reportCount } of steps) {
      await page.clock.fastForward(forwardMs);
      await settled(reportCount);
    }
    await page.waitForLoadState("load");
    const pageQuality = async () => {
      await page.waitForFunction(() => window.openbotE2eSettings !== undefined);
      return streamQualitySchema.parse(await page.evaluate(() => window.openbotE2eSettings));
    };
    const run = {
      loads,
      reports: [...reports],
      config: await page.evaluate(() => window.openbotE2ePeerConfig),
      quality: await pageQuality(),
    };
    const nextViewerUrl = host.viewerUrls[1];
    if (!nextViewerUrl) return { ...run, nextSessionQuality: null };
    await page.goto(nextViewerUrl);
    await page.waitForURL(/\/moonlight\/stream\.html/);
    return { ...run, nextSessionQuality: await pageQuality() };
  } finally {
    await page.close();
    await host.close();
    await rm(host.stateDirectory, { force: true, recursive: true });
  }
}

async function asPhone(page: Page): Promise<void> {
  await page.addInitScript((quality) => {
    Object.assign(window, { __openbotRemote: {} });
    localStorage.setItem("mlSettings", JSON.stringify(quality));
  }, PHONE_QUALITY);
}

async function withLoweredQuality(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("openbot-remote-quality:no-picture-e2e-linux", String(Date.now() + 86_400_000));
  });
}

const states = (run: RelayRun) => run.reports.map((report) => report.state);

async function checkRelayRoutes() {
  const [
    switched,
    noVideo,
    tcpFails,
    slow,
    noTcpRelay,
    windows,
    lateSwitch,
    tcpUnreachable,
    notPaired,
    windowsRelayFails,
    windowsLossy,
    slowStart,
    switchedPhone,
    switchedLowered,
  ] = await Promise.all([
    watchRelay(relayPage(ALL_RELAYS, LOST_VIDEO, PICTURE), [{ forwardMs: 13_000, reportCount: 6 }]),
    watchRelay(relayPage(ALL_RELAYS, "null", PICTURE), [{ forwardMs: 13_000, reportCount: 5 }]),
    watchRelay(relayPage(ALL_RELAYS, "null", "null"), [
      { forwardMs: 13_000, reportCount: 4 },
      { forwardMs: 45_000, reportCount: 5 },
    ]),
    watchRelay(relayPage(ALL_RELAYS, SLOW_VIDEO, PICTURE), [{ forwardMs: 51_000, reportCount: 3 }]),
    watchRelay(relayPage(UDP_RELAYS, SLOW_VIDEO, PICTURE), [{ forwardMs: 51_000, reportCount: 3 }]),
    watchRelay(
      relayPage(ALL_RELAYS, "null", "null"),
      [
        { forwardMs: 13_000, reportCount: 4 },
        { forwardMs: 29_000, reportCount: 5 },
      ],
      "win32",
    ),
    watchRelay(
      relayPage(ALL_RELAYS, "null", "null"),
      [
        { forwardMs: 60_000, reportCount: 4 },
        { forwardMs: 20_000, reportCount: 4 },
      ],
      "win32",
    ),
    watchRelay(relayPage(ALL_RELAYS, "null", "null", NOT_CONNECTED_TEXT), [{ forwardMs: 13_000, reportCount: 4 }]),
    watchRelay(relayPage(ALL_RELAYS, "null", "null", NOT_PAIRED_TEXT), [
      { forwardMs: 13_000, reportCount: 3 },
      { forwardMs: 5_000, reportCount: 3 },
    ]),
    watchRelay(
      relayPage(ALL_RELAYS, "null", "null", NOT_CONNECTED_TEXT),
      [{ forwardMs: 13_000, reportCount: 4 }],
      "win32",
    ),
    watchRelay(
      relayPage(ALL_RELAYS, LOST_VIDEO, "null", NOT_CONNECTED_TEXT),
      [{ forwardMs: 13_000, reportCount: 5 }],
      "win32",
    ),
    watchRelay(relayPage(ALL_RELAYS, "null", PICTURE, "", false), [
      { forwardMs: 13_000, reportCount: 2 },
      { forwardMs: 30_000, reportCount: 2 },
    ]),
    watchRelay(relayPage(ALL_RELAYS, LOST_VIDEO, PICTURE), [{ forwardMs: 13_000, reportCount: 6 }], "linux", asPhone),
    watchRelay(
      relayPage(ALL_RELAYS, LOST_VIDEO, PICTURE),
      [{ forwardMs: 13_000, reportCount: 6 }],
      "linux",
      withLoweredQuality,
    ),
  ]);
  for (const [run, usualQuality] of [
    [switched, {}],
    [noVideo, {}],
    [switchedPhone, PHONE_QUALITY],
    [switchedLowered, LOWERED_QUALITY],
  ] as const) {
    assert.equal(run.loads, 2);
    assert.deepEqual(run.quality, TCP_RELAY_QUALITY, "The TCP relay carries a low quality.");
    assert.deepEqual(run.nextSessionQuality, usualQuality, "The next session starts with its usual quality.");
  }
  assert.deepEqual(slowStart.quality, {}, "A connection that keeps its route keeps its quality.");
  assert.equal(slowStart.loads, 1, "A connection that has no video yet keeps its route while the stream starts.");
  assert.ok(!states(slowStart).includes("error"));
  for (const run of [switched, noVideo]) {
    assert.equal(run.loads, 2, "The viewer connects again one time.");
    assert.equal(run.config?.iceTransportPolicy, "relay");
    assert.deepEqual(run.config?.iceServers, [{ urls: TCP_RELAYS, username: "u", credential: "c" }]);
    assert.equal(run.reports.at(-1)?.state, "connected");
    assert.equal(run.reports.at(-1)?.transport, "p2p");
  }
  assert.deepEqual(states(noVideo), ["connected", "connecting", "connected", "connecting", "connected"]);
  assert.equal(tcpFails.loads, 2);
  assert.deepEqual(states(tcpFails), ["connected", "connecting", "connected", "connecting", "error"]);
  assert.equal(tcpFails.reports.at(-1)?.message, TOO_SLOW_TEXT);
  for (const run of [slow, noTcpRelay]) {
    assert.equal(run.loads, 1);
    assert.equal(run.config?.iceTransportPolicy, "all");
    assert.deepEqual(states(run), ["connected", "connecting", "error"]);
    assert.equal(run.reports.at(-1)?.message, TOO_SLOW_TEXT);
  }
  assert.equal(windows.loads, 2);
  assert.equal(windows.reports.at(-1)?.noPicture, true);
  assert.equal(windows.reports.at(-1)?.message, NO_PICTURE_TEXT);
  assert.equal(lateSwitch.loads, 2);
  assert.equal(lateSwitch.reports.at(-1)?.state, "connecting", "A late change gives the TCP relay time to connect.");
  assert.equal(tcpUnreachable.reports.at(-1)?.message, TOO_SLOW_TEXT);
  assert.equal(notPaired.reports.at(-1)?.message, NOT_PAIRED_TEXT, "Another error keeps its own text.");
  assert.equal(windowsRelayFails.reports.at(-1)?.noPicture, true, "The next connection uses the software encoder.");
  assert.equal(windowsRelayFails.reports.at(-1)?.message, NO_PICTURE_TEXT);
  assert.equal(windowsLossy.reports.at(-1)?.noPicture, undefined, "An encoder that sent a frame stays in use.");
  assert.equal(windowsLossy.reports.at(-1)?.message, TOO_SLOW_TEXT);
  return {
    windowsRelayFails,
    windowsLossy,
    switched,
    switchedPhone,
    switchedLowered,
    noVideo,
    tcpFails,
    slow,
    noTcpRelay,
    windows,
    lateSwitch,
    tcpUnreachable,
    notPaired,
  };
}

function listenOnce(port: number): Promise<number | null> {
  return new Promise((resolvePort) => {
    const server = createTcpServer();
    server.once("error", () => resolvePort(null));
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const bound = typeof address === "object" && address !== null ? address.port : null;
      server.close(() => resolvePort(bound));
    });
  });
}

async function freePortPair(excluded: number[]): Promise<number> {
  for (let attempt = 0; attempt < PORT_SEARCH_ATTEMPTS; attempt += 1) {
    const port = await listenOnce(0);
    if (port === null || port >= 65_535 || excluded.some((taken) => Math.abs(taken - port) <= 1)) continue;
    if ((await listenOnce(port + 1)) !== null) return port;
  }
  throw new Error("The E2E test found no two free local ports next to each other.");
}

function makeSelfSignedCertificate(directory: string): { cert: Buffer; key: Buffer } {
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=OpenBot no-picture startup fallback e2e",
      "-keyout",
      join(directory, "fake-sunshine.key"),
      "-out",
      join(directory, "fake-sunshine.pem"),
    ],
    { stdio: "ignore" },
  );
  return {
    cert: readFileSync(join(directory, "fake-sunshine.pem")),
    key: readFileSync(join(directory, "fake-sunshine.key")),
  };
}

function fakeRuntimeChild(close: () => void, script = "setInterval(() => {}, 60_000)"): ChildProcess {
  const child = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "pipe"] });
  child.once("exit", close);
  return child;
}

type StartupBehavior =
  | "hang-hardware-recover-software"
  | "crash-after-probe-recover-software"
  | "fail-both"
  | "hardware-succeeds";

class FakeStartupHost {
  readonly #stateDirectory: string;
  readonly #certificate: { cert: Buffer; key: Buffer };
  readonly #moonlightPort: number;
  readonly #behavior: StartupBehavior;
  readonly sunshineAttempts: string[][] = [];
  #sunshineBasePort = 0;

  constructor(
    stateDirectory: string,
    certificate: { cert: Buffer; key: Buffer },
    moonlightPort: number,
    behavior: StartupBehavior,
  ) {
    this.#stateDirectory = stateDirectory;
    this.#certificate = certificate;
    this.#moonlightPort = moonlightPort;
    this.#behavior = behavior;
  }

  spawn(executable: string, args: string[]): ChildProcess {
    return executable.endsWith("sunshine") ? this.#startSunshine(args[0] ?? "") : this.#startMoonlight();
  }

  #startSunshine(configPath: string): ChildProcess {
    const config = readFileSync(configPath, "utf8");
    const encoderLines = config.split("\n").filter((line) => line.startsWith("encoder"));
    this.sunshineAttempts.push(encoderLines);
    const software = encoderLines.includes("encoder = software");
    if (this.#behavior === "fail-both") {
      const probe = software ? "Info: Creating encoder [libx264]\n" : "Info: Creating encoder [h264_amf]\n";
      return fakeRuntimeChild(
        () => {},
        `process.stdout.write(${JSON.stringify(probe)}); setInterval(() => {}, 60_000);`,
      );
    }
    if (!software && this.#behavior === "hang-hardware-recover-software") {
      return fakeRuntimeChild(
        () => {},
        `process.stdout.write(${JSON.stringify("Info: Creating encoder [h264_amf]\nInfo: AMF via D3D11\n")}); setInterval(() => {}, 60_000);`,
      );
    }
    if (!software && this.#behavior === "crash-after-probe-recover-software") {
      return fakeRuntimeChild(
        () => {},
        `process.stdout.write(${JSON.stringify("Info: Trying encoder [amdvce]\n")}); setTimeout(() => process.exit(1), 50);`,
      );
    }
    return fakeRuntimeChild(this.#listenAsSunshine(config));
  }

  #listenAsSunshine(config: string): () => void {
    const basePort = Number(/^port = (\d+)$/m.exec(config)?.[1]);
    this.#sunshineBasePort = basePort;
    writeFileSync(join(this.#stateDirectory, "sunshine-cert.pem"), this.#certificate.cert);
    const http = createTcpServer((socket) => socket.end()).listen(basePort, "127.0.0.1");
    const api = https
      .createServer(this.#certificate, (request, response) => {
        if ((request.url ?? "/") === "/api/openbot/displays") {
          response.end(JSON.stringify({ displays: [{ id: DISPLAY.id, name: DISPLAY.label }] }));
          return;
        }
        response.end("ok");
      })
      .listen(basePort + 1, "127.0.0.1");
    return () => {
      http.close();
      api.close();
    };
  }

  #startMoonlight(): ChildProcess {
    const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const json = (value: unknown) => response.end(`${JSON.stringify(value)}\n`);
      if (url.pathname === "/api/authenticate") return void response.end("ok");
      if (url.pathname === "/api/hosts") return void json({ hosts: [] });
      if (url.pathname === "/api/host" && request.method === "GET") {
        return void json({ host: { host_id: 1, paired: "Paired", http_port: this.#sunshineBasePort } });
      }
      if (url.pathname === "/api/host" && request.method === "POST") {
        request.resume();
        return void json({ host: { host_id: 1, paired: "Paired" } });
      }
      if (url.pathname === "/api/host" && request.method === "DELETE") return void response.end();
      if (url.pathname === "/api/role") {
        return void json({
          role: { permissions: { allow_transport_webrtc: true, allow_transport_websockets: false } },
        });
      }
      if (url.pathname === "/api/apps") return void json({ apps: [{ app_id: 1, title: "Desktop" }] });
      response.writeHead(404);
      response.end();
    }).listen(this.#moonlightPort, "127.0.0.1");
    return fakeRuntimeChild(() => server.close());
  }
}

function createStartupRuntime(
  host: FakeStartupHost,
  stateDirectory: string,
  sunshineBasePort: number,
  moonlightPort: number,
  diagnostics: string[],
  readinessTimeoutMs = STARTUP_READINESS_TIMEOUT_MS,
): SunshineMoonlightRuntime {
  return new SunshineMoonlightRuntime({
    paths: UNUSED_PATHS,
    stateDirectory,
    platform: "win32",
    credentials: { username: "openbot-e2e", password: "openbot-local-e2e-only" },
    getDisplays: () => [DISPLAY],
    getIceServers: () => Effect.succeed([]),
    allocateSunshineBasePort: () => Effect.succeed(sunshineBasePort),
    allocateMoonlightPort: () => Effect.succeed(moonlightPort),
    allocateWebRtcPortRange: () => Effect.succeed({ min: 53_000, max: 53_010 }),
    spawnProcess: (executable, args) => host.spawn(executable, args),
    onDiagnostic: (source, message) => {
      if (source === "sunshine") diagnostics.push(message);
    },
    readinessTimeoutMs,
  });
}

async function checkStartupSoftwareEncoderFallback() {
  const sunshinePort = await freePortPair([]);
  const moonlightPort = await freePortPair([sunshinePort]);

  const hangingDirectory = await mkdtemp(join(tmpdir(), "openbot-startup-fallback-hang-"));
  let hangingResult: {
    attempts: string[][];
    secondStartAttempts: string[][];
    softwareEncoderUntil: number;
  };
  try {
    const certificate = makeSelfSignedCertificate(hangingDirectory);
    const host = new FakeStartupHost(hangingDirectory, certificate, moonlightPort, "hang-hardware-recover-software");
    const diagnostics: string[] = [];
    const runtime = createStartupRuntime(host, hangingDirectory, sunshinePort, moonlightPort, diagnostics);
    try {
      const started = await Effect.runPromise(Effect.exit(runtime.start()));
      assert.equal(Exit.isSuccess(started), true, "Hanging hardware Sunshine falls back to software and starts.");
      assert.deepEqual(host.sunshineAttempts, [[], ["encoder = software"]]);
      assert.equal(diagnostics.includes(STARTUP_FALLBACK_DIAGNOSTIC), true);
      const until = await markerUntil(hangingDirectory);
      assert.ok(
        until !== null && until > Date.now() + SIX_DAYS_MS && until < Date.now() + EIGHT_DAYS_MS,
        "Successful software fallback writes the 7-day marker.",
      );
      assert.equal(runtime.canSwitchToSoftwareEncoder(), false);
      const switchedDisplay = await Effect.runPromise(Effect.exit(runtime.selectDisplay(DISPLAY.id)));
      assert.equal(Exit.isSuccess(switchedDisplay), true);
      assert.deepEqual(host.sunshineAttempts, [[], ["encoder = software"], ["encoder = software"]]);
      await Effect.runPromise(Effect.exit(runtime.stop()));

      const secondHost = new FakeStartupHost(
        hangingDirectory,
        certificate,
        moonlightPort,
        "hang-hardware-recover-software",
      );
      const secondDiagnostics: string[] = [];
      const secondRuntime = createStartupRuntime(
        secondHost,
        hangingDirectory,
        sunshinePort,
        moonlightPort,
        secondDiagnostics,
      );
      try {
        const secondStarted = await Effect.runPromise(Effect.exit(secondRuntime.start()));
        assert.equal(Exit.isSuccess(secondStarted), true);
        assert.deepEqual(secondHost.sunshineAttempts, [["encoder = software"]]);
        assert.equal(secondDiagnostics.includes(STARTUP_FALLBACK_DIAGNOSTIC), false);
        assert.equal(await markerUntil(hangingDirectory), until);
      } finally {
        await Effect.runPromise(Effect.exit(secondRuntime.stop()));
      }
      hangingResult = {
        attempts: host.sunshineAttempts,
        secondStartAttempts: secondHost.sunshineAttempts,
        softwareEncoderUntil: until,
      };
    } finally {
      await Effect.runPromise(Effect.exit(runtime.stop()));
    }
  } finally {
    await rm(hangingDirectory, { force: true, recursive: true });
  }

  const probeCrashDirectory = await mkdtemp(join(tmpdir(), "openbot-startup-fallback-probe-"));
  let probeCrashAttempts: string[][];
  try {
    const certificate = makeSelfSignedCertificate(probeCrashDirectory);
    const host = new FakeStartupHost(
      probeCrashDirectory,
      certificate,
      moonlightPort,
      "crash-after-probe-recover-software",
    );
    const diagnostics: string[] = [];
    const runtime = createStartupRuntime(host, probeCrashDirectory, sunshinePort, moonlightPort, diagnostics, 2_000);
    try {
      const started = await Effect.runPromise(Effect.exit(runtime.start()));
      assert.equal(Exit.isSuccess(started), true);
      assert.deepEqual(host.sunshineAttempts, [[], ["encoder = software"]]);
      assert.equal(diagnostics.includes(STARTUP_FALLBACK_DIAGNOSTIC), true);
      assert.ok(((await markerUntil(probeCrashDirectory)) ?? 0) > Date.now() + SIX_DAYS_MS);
      probeCrashAttempts = host.sunshineAttempts;
    } finally {
      await Effect.runPromise(Effect.exit(runtime.stop()));
    }
  } finally {
    await rm(probeCrashDirectory, { force: true, recursive: true });
  }

  const bothFailDirectory = await mkdtemp(join(tmpdir(), "openbot-startup-fallback-fail-"));
  let bothFailAttempts: string[][];
  try {
    const certificate = makeSelfSignedCertificate(bothFailDirectory);
    const host = new FakeStartupHost(bothFailDirectory, certificate, moonlightPort, "fail-both");
    const diagnostics: string[] = [];
    const runtime = createStartupRuntime(host, bothFailDirectory, sunshinePort, moonlightPort, diagnostics);
    try {
      const started = await Effect.runPromise(Effect.exit(runtime.start()));
      assert.equal(Exit.isFailure(started), true);
      assert.deepEqual(host.sunshineAttempts, [[], ["encoder = software"], ["encoder = software"]]);
      assert.equal(await markerUntil(bothFailDirectory), null, "Failed software retry does not write the marker.");
      assert.equal(diagnostics.includes(STARTUP_FALLBACK_DIAGNOSTIC), false);
      assert.equal(runtime.canSwitchToSoftwareEncoder(), true);
      bothFailAttempts = host.sunshineAttempts;
    } finally {
      await Effect.runPromise(Effect.exit(runtime.stop()));
    }
  } finally {
    await rm(bothFailDirectory, { force: true, recursive: true });
  }

  const expiredDirectory = await mkdtemp(join(tmpdir(), "openbot-startup-fallback-expired-"));
  let expiredAttempts: string[][];
  try {
    const certificate = makeSelfSignedCertificate(expiredDirectory);
    await writeFile(join(expiredDirectory, MARKER), String(Date.now() - 1));
    const host = new FakeStartupHost(expiredDirectory, certificate, moonlightPort, "hardware-succeeds");
    const diagnostics: string[] = [];
    const runtime = createStartupRuntime(host, expiredDirectory, sunshinePort, moonlightPort, diagnostics);
    try {
      const started = await Effect.runPromise(Effect.exit(runtime.start()));
      assert.equal(Exit.isSuccess(started), true);
      assert.deepEqual(host.sunshineAttempts, [[]]);
      assert.equal(await markerUntil(expiredDirectory), null, "Expired marker is deleted and hardware is retried.");
      assert.equal(diagnostics.includes(STARTUP_FALLBACK_DIAGNOSTIC), false);
      assert.equal(runtime.canSwitchToSoftwareEncoder(), true);
      expiredAttempts = host.sunshineAttempts;
    } finally {
      await Effect.runPromise(Effect.exit(runtime.stop()));
    }
  } finally {
    await rm(expiredDirectory, { force: true, recursive: true });
  }

  const invalidTimeoutDirectory = await mkdtemp(join(tmpdir(), "openbot-startup-fallback-timeout-"));
  let invalidTimeoutAttempts: string[][];
  try {
    const certificate = makeSelfSignedCertificate(invalidTimeoutDirectory);
    const host = new FakeStartupHost(invalidTimeoutDirectory, certificate, moonlightPort, "hardware-succeeds");
    const diagnostics: string[] = [];
    const runtime = createStartupRuntime(host, invalidTimeoutDirectory, sunshinePort, moonlightPort, diagnostics, 0);
    try {
      const started = await Effect.runPromise(Effect.exit(runtime.start()));
      assert.equal(Exit.isSuccess(started), true, "Zero readinessTimeoutMs normalizes to default instead of skipping.");
      assert.deepEqual(host.sunshineAttempts, [[]]);
      assert.equal(await markerUntil(invalidTimeoutDirectory), null);
      invalidTimeoutAttempts = host.sunshineAttempts;
    } finally {
      await Effect.runPromise(Effect.exit(runtime.stop()));
    }
  } finally {
    await rm(invalidTimeoutDirectory, { force: true, recursive: true });
  }

  return {
    hangingHardware: hangingResult,
    probeCrashHardware: { attempts: probeCrashAttempts },
    bothFail: { attempts: bothFailAttempts },
    expiredMarker: { attempts: expiredAttempts },
    invalidTimeout: { attempts: invalidTimeoutAttempts },
  };
}

await mkdir(OUT, { recursive: true });
const [windowsHost, linuxHost, sharedWindowsHost, noVideoHost, noKeyFrameHost, linuxNoKeyFrameHost] = await Promise.all(
  [
    startHost("win32", 1),
    startHost("linux", 1),
    startHost("win32", 2),
    startHost("win32", 1, STREAM_WITHOUT_VIDEO),
    startHost("win32", 1, STREAM_ENDED_WITHOUT_KEY_FRAME),
    startHost("linux", 1, STREAM_ENDED_WITHOUT_KEY_FRAME),
  ],
);
const hosts = [windowsHost, linuxHost, sharedWindowsHost, noVideoHost, noKeyFrameHost, linuxNoKeyFrameHost];
try {
  const refusedViewer = await checkRefusedViewer(windowsHost.viewerUrls[0] ?? "");
  const [windowsReport, linuxReport, noVideoReport, noKeyFrameReport, linuxNoKeyFrameReport, ...sharedReports] =
    await Promise.all([
      watchUntilError(windowsHost.viewerUrls[0] ?? ""),
      watchUntilError(linuxHost.viewerUrls[0] ?? ""),
      watchUntilError(noVideoHost.viewerUrls[0] ?? "", isError, 45_000, keepsNoPictureAfterPeerFails),
      watchUntilError(noKeyFrameHost.viewerUrls[0] ?? "", isNoPicture, 0, keepsNoPictureAfterPeerFails),
      watchUntilError(linuxNoKeyFrameHost.viewerUrls[0] ?? ""),
      ...sharedWindowsHost.viewerUrls.map((viewerUrl) => watchUntilError(viewerUrl)),
    ]);

  assert.equal(windowsReport.noPicture, true);
  assert.equal(windowsReport.message, NO_PICTURE_TEXT);
  const windowsUntil = await markerUntil(windowsHost.stateDirectory);
  assert.ok(windowsUntil !== null && windowsUntil > Date.now(), "The Windows host saves the software encoder choice.");
  const windowsEncoder = await sunshineEncoderLines(windowsHost.runtime, windowsHost.stateDirectory);
  assert.deepEqual(windowsEncoder, ["encoder = software"]);
  assert.equal(windowsHost.runtime.canSwitchToSoftwareEncoder(), false);

  await writeFile(join(windowsHost.stateDirectory, MARKER), String(Date.now() - 1));
  const expiredEncoder = await sunshineEncoderLines(windowsHost.runtime, windowsHost.stateDirectory);
  assert.deepEqual(expiredEncoder, []);
  assert.equal(await markerUntil(windowsHost.stateDirectory), null);

  assert.equal(linuxReport.message, TOO_SLOW_TEXT);
  assert.equal(linuxReport.noPicture, undefined);
  assert.equal(await markerUntil(linuxHost.stateDirectory), null);

  assert.equal(sharedReports.length, 2);
  for (const sharedReport of sharedReports) {
    assert.equal(sharedReport.message, TOO_SLOW_TEXT);
    assert.equal(sharedReport.noPicture, undefined);
  }
  assert.equal(await markerUntil(sharedWindowsHost.stateDirectory), null);

  assert.equal(noVideoReport.noPicture, true);
  assert.equal(noVideoReport.message, NO_PICTURE_TEXT);
  assert.ok(((await markerUntil(noVideoHost.stateDirectory)) ?? 0) > Date.now());

  assert.equal(noKeyFrameReport.message, NO_PICTURE_TEXT);
  const noKeyFrameUntil = await markerUntil(noKeyFrameHost.stateDirectory);
  assert.ok(
    noKeyFrameUntil !== null && noKeyFrameUntil > Date.now(),
    "The marker is saved before the viewer shows the text.",
  );

  assert.equal(linuxNoKeyFrameReport.message, NO_KEY_FRAME_TEXT);
  assert.equal(linuxNoKeyFrameReport.noPicture, undefined);
  assert.equal(await markerUntil(linuxNoKeyFrameHost.stateDirectory), null);

  const [relayRoutes, streamStart, nextViewer, phoneWithoutWebRtc, startLimit, refusals, startupSoftwareFallback] =
    await Promise.all([
      checkRelayRoutes(),
      checkStreamStart(),
      checkNextViewerEndsStream(),
      checkPhoneWithoutWebRtc(),
      checkStartLimit(),
      checkRefusals(),
      checkStartupSoftwareEncoderFallback(),
    ]);

  const report = {
    refusedViewer,
    relayRoutes,
    streamStart,
    nextViewer,
    phoneWithoutWebRtc,
    startLimit,
    refusals,
    startupSoftwareFallback,
    windows: { viewerReport: windowsReport, softwareEncoderUntil: windowsUntil, sunshineEncoder: windowsEncoder },
    windowsAfterExpiry: { sunshineEncoder: expiredEncoder },
    linux: { viewerReport: linuxReport },
    windowsWithTwoSessions: { viewerReports: sharedReports },
    windowsWithoutVideo: { viewerReport: noVideoReport },
    windowsEndedWithoutKeyFrame: { viewerReport: noKeyFrameReport, softwareEncoderUntil: noKeyFrameUntil },
    linuxEndedWithoutKeyFrame: { viewerReport: linuxNoKeyFrameReport },
  };
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  logger.info("Remote desktop no-picture E2E passed.", { report: join(OUT, "report.json") });
} finally {
  await browser.close();
  for (const host of hosts) {
    await host.close();
    await rm(host.stateDirectory, { force: true, recursive: true });
  }
}
