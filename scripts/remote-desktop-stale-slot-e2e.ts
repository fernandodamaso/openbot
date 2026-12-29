import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import https from "node:https";
import { connect, createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Exit } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { RemoteScreenGateway } from "../src/main/remote-screen-gateway";
import { SunshineMoonlightRuntime } from "../src/main/sunshine-moonlight-runtime";

const logger = createOpenBotLogger("remote-desktop-stale-slot-e2e");
const OUT = resolve(import.meta.dirname, "../.openbot-build/remote-desktop-stale-slot-e2e");
const PORT_SEARCH_ATTEMPTS = 50;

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

const CURRENT_PORT = await freePortPair([]);
const FALLBACK_PORT = await freePortPair([CURRENT_PORT]);
const MOONLIGHT_PORT = await freePortPair([CURRENT_PORT, FALLBACK_PORT]);
const SLOT_USER_PREFIX = "openbot-remote-slot-";
const CAPTURE_DENIED_LINE = "Error: DuplicateOutput() test failed [0x80070005]\n";
const NO_OUTPUT_LINE = "Error: Failed to locate an output device\n";
const DISPLAY_WAKE_MS = 500;
const FAST_REFUSAL_MS = 10_000;

type WindowsScreen = "off" | "locked";

type PairStatus = "Paired" | "NotPaired";
interface FakeHost {
  host_id: number;
  http_port: number;
  paired: PairStatus;
}
interface FakeMoonlightData {
  nextId: number;
  users: Record<string, FakeHost[]>;
}
interface RunResult {
  label: string;
  basePort: number;
  started: boolean;
  endpoint: string | null;
  hosts: Record<string, string>;
  hostIds: Record<string, string>;
}

function makeCertificate(directory: string): { cert: Buffer; key: Buffer } {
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
      "/CN=OpenBot stale slot e2e",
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

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolveBody) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => resolveBody(text));
  });
}

function portAccepts(port: number): Promise<boolean> {
  return new Promise((resolvePort) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolvePort(true);
    });
    socket.once("error", () => resolvePort(false));
  });
}

function printAfter(delayMs: number, text: string): string {
  return `setTimeout(() => process.stdout.write(${JSON.stringify(text)}), ${delayMs});`;
}

function fakeChild(close: () => void, output = ""): ChildProcess {
  const child = spawn(process.execPath, ["-e", `${output}setInterval(() => {}, 60_000)`], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.once("exit", close);
  return child;
}

class FakeRemoteDesktopHost {
  readonly #stateDirectory: string;
  readonly #dataPath: string;
  readonly #certificate: { cert: Buffer; key: Buffer };
  failSlotPairing: string | null = null;
  windowsScreen: WindowsScreen | null = null;
  windowsMonitors = 1;
  sunshineStarts = 0;
  #pendingPairing: (() => void) | null = null;
  #pairingName = "";

  constructor(stateDirectory: string, certificate: { cert: Buffer; key: Buffer }) {
    this.#stateDirectory = stateDirectory;
    this.#dataPath = join(stateDirectory, "fake-moonlight-data.json");
    this.#certificate = certificate;
  }

  load(): FakeMoonlightData {
    return existsSync(this.#dataPath) ? JSON.parse(readFileSync(this.#dataPath, "utf8")) : { nextId: 1, users: {} };
  }

  #save(data: FakeMoonlightData): void {
    writeFileSync(this.#dataPath, JSON.stringify(data, null, 2));
  }

  spawn(executable: string, args: string[]): ChildProcess {
    return executable.endsWith("sunshine") ? this.#startSunshine(args[0] ?? "") : this.#startMoonlight();
  }

  #startSunshine(configPath: string): ChildProcess {
    this.sunshineStarts += 1;
    if (!this.windowsScreen) return this.#serveSunshine(configPath);
    const denied = CAPTURE_DENIED_LINE.repeat(this.windowsMonitors);
    if (this.windowsScreen === "locked")
      return fakeChild(() => {}, printAfter(0, denied) + printAfter(DISPLAY_WAKE_MS, `${denied}${NO_OUTPUT_LINE}`));
    let closeServers = () => {};
    const child = fakeChild(
      () => {
        clearTimeout(displayWake);
        closeServers();
      },
      printAfter(0, denied),
    );
    const displayWake = setTimeout(() => {
      closeServers = this.#listenAsSunshine(configPath);
    }, DISPLAY_WAKE_MS * 2);
    return child;
  }

  #serveSunshine(configPath: string): ChildProcess {
    return fakeChild(this.#listenAsSunshine(configPath));
  }

  #listenAsSunshine(configPath: string): () => void {
    const basePort = Number(/^port = (\d+)$/m.exec(readFileSync(configPath, "utf8"))?.[1]);
    writeFileSync(join(this.#stateDirectory, "sunshine-cert.pem"), this.#certificate.cert);
    const http = createTcpServer((socket) => socket.end()).listen(basePort, "127.0.0.1");
    const api = https
      .createServer(this.#certificate, async (request, response) => {
        const path = request.url ?? "/";
        if (path === "/api/openbot/displays") {
          response.end(JSON.stringify({ displays: [{ id: "1", name: "Display" }] }));
        } else if (path === "/api/pin" && request.method === "GET") {
          const pairings = this.#pendingPairing
            ? [{ id: "a".repeat(32), name: this.#pairingName, address: "127.0.0.1" }]
            : [];
          response.end(JSON.stringify({ pairings }));
        } else if (path === "/api/pin") {
          await readBody(request);
          this.#pendingPairing?.();
          this.#pendingPairing = null;
          response.end("{}");
        } else {
          response.end("ok");
        }
      })
      .listen(basePort + 1, "127.0.0.1");
    return () => {
      http.close();
      api.close();
    };
  }

  #startMoonlight(): ChildProcess {
    const config = JSON.parse(readFileSync(join(this.#stateDirectory, "moonlight-config.json"), "utf8"));
    this.#pairingName = config.moonlight.pair_device_name;
    const server: Server = createServer((request, response) => {
      void this.#handleMoonlight(request, response);
    }).listen(MOONLIGHT_PORT, "127.0.0.1");
    return fakeChild(() => server.close());
  }

  async #handleMoonlight(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const user =
      Object.values(request.headers)
        .map(String)
        .find((value) => value.startsWith(SLOT_USER_PREFIX)) ?? "";
    const data = this.load();
    data.users[user] ??= [];
    const hosts = data.users[user];
    const json = (value: unknown): void => {
      response.end(`${JSON.stringify(value)}\n`);
    };
    const summary = (host: FakeHost) => ({ host_id: host.host_id, paired: host.paired });
    if (url.pathname === "/api/authenticate") return void response.end("ok");
    if (url.pathname === "/api/hosts") return json({ hosts: hosts.map(summary) });
    if (url.pathname === "/api/host" && request.method === "GET") {
      const host = hosts.find((candidate) => candidate.host_id === Number(url.searchParams.get("host_id")));
      if (!host) {
        response.writeHead(404);
        return void response.end();
      }
      if (!(await portAccepts(host.http_port))) {
        response.writeHead(500);
        return void response.end();
      }
      return json({ host: { ...summary(host), http_port: host.http_port } });
    }
    if (url.pathname === "/api/host" && request.method === "DELETE") {
      data.users[user] = hosts.filter((host) => host.host_id !== Number(url.searchParams.get("host_id")));
      this.#save(data);
      return void response.end();
    }
    if (url.pathname === "/api/host" && request.method === "POST") {
      const input = JSON.parse(await readBody(request));
      const host: FakeHost = { host_id: data.nextId++, http_port: input.http_port, paired: "NotPaired" };
      hosts.push(host);
      this.#save(data);
      return json({ host: summary(host) });
    }
    if (url.pathname === "/api/pair") {
      const input = JSON.parse(await readBody(request));
      const host = hosts.find((candidate) => candidate.host_id === input.host_id);
      response.writeHead(200);
      if (!host || !(await portAccepts(host.http_port)) || this.failSlotPairing === user) {
        if (this.failSlotPairing === user) this.failSlotPairing = null;
        return void response.end('"PairError"\n');
      }
      response.write(`${JSON.stringify({ Pin: "1234" })}\n`);
      await new Promise<void>((resolvePairing) => {
        this.#pendingPairing = resolvePairing;
      });
      const saved = this.load();
      const pairedHost = saved.users[user]?.find((candidate) => candidate.host_id === input.host_id);
      if (pairedHost) pairedHost.paired = "Paired";
      this.#save(saved);
      return json({ Paired: { host_id: input.host_id } });
    }
    if (url.pathname === "/api/role") {
      return json({ role: { permissions: { allow_transport_webrtc: true, allow_transport_websockets: false } } });
    }
    if (url.pathname === "/api/apps") return json({ apps: [{ app_id: 1, title: "Desktop" }] });
    response.writeHead(404);
    response.end();
  }
}

function createRuntime(
  host: FakeRemoteDesktopHost,
  stateDirectory: string,
  basePort: number,
  platform: "linux" | "win32",
): SunshineMoonlightRuntime {
  return new SunshineMoonlightRuntime({
    paths: { sunshine: "/fake/sunshine", moonlightWebServer: "/fake/web-server", moonlightStreamer: "/fake/streamer" },
    stateDirectory,
    platform,
    credentials: { username: "openbot-e2e", password: "openbot-local-e2e-only" },
    getDisplays: () => [{ id: "1", label: "Display", width: 1920, height: 1080, primary: true }],
    getIceServers: () => Effect.succeed([]),
    allocateSunshineBasePort: () => Effect.succeed(basePort),
    allocateMoonlightPort: () => Effect.succeed(MOONLIGHT_PORT),
    allocateWebRtcPortRange: () => Effect.succeed({ min: 52_000, max: 52_010 }),
    spawnProcess: (executable, args) => host.spawn(executable, args),
  });
}

async function startOnce(
  host: FakeRemoteDesktopHost,
  stateDirectory: string,
  label: string,
  basePort: number,
): Promise<RunResult> {
  const runtime = createRuntime(host, stateDirectory, basePort, "linux");
  const exit = await Effect.runPromise(Effect.exit(runtime.start()));
  await Effect.runPromise(Effect.exit(runtime.stop()));
  const endpointPath = join(stateDirectory, "moonlight-endpoint.json");
  const result: RunResult = {
    label,
    basePort,
    started: Exit.isSuccess(exit),
    endpoint: existsSync(endpointPath) ? readFileSync(endpointPath, "utf8") : null,
    hosts: Object.fromEntries(
      Object.entries(host.load().users).map(([user, hosts]) => [
        user,
        hosts.map((saved) => `${saved.http_port}/${saved.paired}`).join(","),
      ]),
    ),
    hostIds: Object.fromEntries(
      Object.entries(host.load().users).map(([user, hosts]) => [user, hosts.map((saved) => saved.host_id).join(",")]),
    ),
  };
  logger.info(`${label}: ${JSON.stringify(result)}`);
  return result;
}

const allSlotsOnCurrentPort = {
  "openbot-remote-slot-1": `${CURRENT_PORT}/Paired`,
  "openbot-remote-slot-2": `${CURRENT_PORT}/Paired`,
  "openbot-remote-slot-3": `${CURRENT_PORT}/Paired`,
  "openbot-remote-slot-4": `${CURRENT_PORT}/Paired`,
};

async function scenario(name: string, failedSlot: string): Promise<RunResult[]> {
  const stateDirectory = await mkdtemp(join(tmpdir(), `openbot-stale-slot-${name}-`));
  try {
    const host = new FakeRemoteDesktopHost(stateDirectory, makeCertificate(stateDirectory));
    const first = await startOnce(host, stateDirectory, `${name}: first start`, CURRENT_PORT);
    assert.equal(first.started, true);
    assert.deepEqual(first.hosts, allSlotsOnCurrentPort);
    const restarted = await startOnce(host, stateDirectory, `${name}: restart keeps paired hosts`, CURRENT_PORT);
    assert.equal(restarted.started, true);
    assert.deepEqual(restarted.hostIds, first.hostIds);
    host.failSlotPairing = failedSlot;
    const interrupted = await startOnce(host, stateDirectory, `${name}: fallback port, pairing fails`, FALLBACK_PORT);
    assert.equal(interrupted.started, false);
    assert.equal(interrupted.endpoint, JSON.stringify({ port: CURRENT_PORT }));
    assert.match(Object.values(interrupted.hosts).join(","), new RegExp(String(FALLBACK_PORT)));
    const recovered = await startOnce(host, stateDirectory, `${name}: current port again`, CURRENT_PORT);
    assert.equal(recovered.started, true);
    assert.deepEqual(recovered.hosts, allSlotsOnCurrentPort);
    return [first, restarted, interrupted, recovered];
  } finally {
    await rm(stateDirectory, { recursive: true, force: true });
  }
}

async function startOnWindows(screen: WindowsScreen, monitors: number) {
  const stateDirectory = await mkdtemp(join(tmpdir(), `openbot-windows-screen-${screen}-`));
  try {
    const host = new FakeRemoteDesktopHost(stateDirectory, makeCertificate(stateDirectory));
    host.windowsScreen = screen;
    host.windowsMonitors = monitors;
    const runtime = createRuntime(host, stateDirectory, CURRENT_PORT, "win32");
    const startedAt = Date.now();
    const exit = await Effect.runPromise(Effect.exit(runtime.start()));
    const result = {
      screen,
      monitors,
      started: Exit.isSuccess(exit),
      captureDenied: runtime.windowsCaptureDenied(),
      sunshineStarts: host.sunshineStarts,
      durationMs: Date.now() - startedAt,
    };
    await Effect.runPromise(Effect.exit(runtime.stop()));
    logger.info(`Windows screen ${screen}: ${JSON.stringify(result)}`);
    assert.equal(result.started, screen === "off");
    assert.equal(result.captureDenied, screen === "locked");
    assert.equal(result.sunshineStarts, 1);
    assert.ok(result.durationMs < FAST_REFUSAL_MS);
    return result;
  } finally {
    await rm(stateDirectory, { recursive: true, force: true });
  }
}

async function openOnMac(screen: "asleep" | "locked") {
  const stateDirectory = await mkdtemp(join(tmpdir(), `openbot-mac-screen-${screen}-`));
  const events: string[] = [];
  const display = { id: "1", label: "Display", width: 1920, height: 1080, primary: true };
  const gateway = new RemoteScreenGateway({
    platform: "darwin",
    unattended: false,
    runtimePaths: { sunshine: "/fake/sunshine", moonlightWebServer: "/fake/web", moonlightStreamer: "/fake/streamer" },
    runtimeStateDirectory: stateDirectory,
    getRuntimeCredentials: () => Effect.succeed({ username: "openbot-e2e", password: "openbot-local-e2e-only" }),
    getDisplays: () => [display],
    getIceServers: () => Effect.succeed([]),
    screenLocked: () => screen === "locked",
    wakeScreen: () => void events.push("wake"),
    holdDisplayAwake: () => {
      events.push("hold");
      return () => void events.push("release");
    },
    createRuntime: () => ({
      start: () =>
        Effect.sync(() => {
          events.push("start");
          return {
            authHeader: "x-openbot-e2e",
            baseUrl: `http://127.0.0.1:${MOONLIGHT_PORT}`,
            hostId: 1,
            hostIds: [1, 2, 3, 4],
            desktopAppId: 1,
            displays: [display],
            selectedDisplayId: display.id,
          };
        }),
      selectDisplay: () => Effect.void,
      stop: () => Effect.void,
    }),
  });
  const open = (member: string) =>
    runCauseEffect(
      gateway.createSession({
        serverId: "mac-screen-e2e",
        memberId: member,
        teamSessionId: member,
        teamSessionExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        publicHttpBaseUrl: "http://127.0.0.1",
      }),
    );
  try {
    if (screen === "locked") {
      await assert.rejects(open("first"), { message: sourceText("error.remote.macScreenLocked") });
      assert.deepEqual(events, ["hold", "wake", "release"]);
    } else {
      const first = await open("first");
      const second = await open("second");
      await runCauseEffect(gateway.closeSession(first.id));
      assert.deepEqual(events, ["hold", "wake", "start", "wake"]);
      await runCauseEffect(gateway.closeSession(second.id));
      assert.deepEqual(events, ["hold", "wake", "start", "wake", "release"]);
    }
    logger.info(`Mac screen ${screen}: ${events.join(", ")}`);
    return { screen, events };
  } finally {
    await runCauseEffect(gateway.stop());
    await rm(stateDirectory, { recursive: true, force: true });
  }
}

async function refuseOnLinux(session: "x11" | "wayland", runtimeInstalled: boolean) {
  const gateway = new RemoteScreenGateway({
    platform: "linux",
    sessionEnvironment:
      session === "x11"
        ? { XDG_SESSION_TYPE: "x11", DISPLAY: ":0" }
        : { XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" },
    unattended: false,
    runtimePaths: runtimeInstalled
      ? { sunshine: "/fake/sunshine", moonlightWebServer: "/fake/web", moonlightStreamer: "/fake/streamer" }
      : null,
    runtimeStateDirectory: join(tmpdir(), "openbot-linux-refusal-unused"),
    getRuntimeCredentials: () => Effect.succeed({ username: "openbot-e2e", password: "openbot-local-e2e-only" }),
    getIceServers: () => Effect.succeed([]),
  });
  try {
    const reason = sourceText(runtimeInstalled ? "error.remote.linuxNeedsX11" : "error.remote.runtimeMissing");
    await assert.rejects(
      runCauseEffect(
        gateway.createSession({
          serverId: "linux-refusal-e2e",
          memberId: "first",
          teamSessionId: "first",
          teamSessionExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          publicHttpBaseUrl: "http://127.0.0.1",
        }),
      ),
      { message: reason },
    );
    assert.equal(gateway.capabilities().ready, false);
    assert.equal(gateway.needsX11Session(), runtimeInstalled);
    logger.info(`Linux ${session}, runtime installed ${runtimeInstalled}: ${reason}`);
    return { session, runtimeInstalled, reason };
  } finally {
    await runCauseEffect(gateway.stop());
  }
}

await mkdir(OUT, { recursive: true });
const report = {
  unpairedSlotOnOldPort: await scenario("unpaired", "openbot-remote-slot-1"),
  pairedSlotOnOldPort: await scenario("paired", "openbot-remote-slot-2"),
  windowsScreenOff: await startOnWindows("off", 1),
  windowsScreenOffTwoMonitors: await startOnWindows("off", 2),
  windowsScreenLocked: await startOnWindows("locked", 1),
  windowsScreenLockedTwoMonitors: await startOnWindows("locked", 2),
  macScreenAsleep: await openOnMac("asleep"),
  macScreenLocked: await openOnMac("locked"),
  linuxWaylandWithoutRuntime: await refuseOnLinux("wayland", false),
  linuxX11WithoutRuntime: await refuseOnLinux("x11", false),
  linuxWaylandWithRuntime: await refuseOnLinux("wayland", true),
};
await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
logger.info(`Remote desktop start E2E passed. Report: ${join(OUT, "report.json")}`);
process.exit(0);
