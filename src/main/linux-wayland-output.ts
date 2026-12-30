import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { endianness } from "node:os";
import { isAbsolute, join } from "node:path";
import type { AboveAppsSupport } from "@openbot/contracts/ipc";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Option, Schema } from "effect";
import { app } from "electron";
import { bundledLibraryEnvironment } from "./appimage-runtime-environment";
import { relaunchApp } from "./linux-appimage-relaunch";
import { readLargestHyprlandXWaylandScale } from "./linux-hyprland-overlay";
import { onDesktopWithoutAboveApps } from "./linux-tiling-desktop";
import { x11CompositorRunning } from "./linux-x11-activation";

const logger = createOpenBotLogger("main");

const RESTART_MARKER = "OPENBOT_XWAYLAND_RESTART";
const LAUNCHER_PLATFORM_MARKER = "OPENBOT_XWAYLAND_LAUNCHER_PLATFORM";
const SCALE_MARKER = "OPENBOT_XWAYLAND_SCALE";
const ABOVE_APPS_OVER_LAUNCHER_FILE = "above-apps-xwayland-over-launcher";
export type XWaylandRestartReason = "monitor" | "above-apps" | "software-rendering";
type LinuxWindowPlatform = "wayland" | "x11";
export interface XWaylandRestart {
  readonly reason: XWaylandRestartReason;
  readonly scale: string | null;
}
export type AboveAppsFeature = "agent-dock" | "dynamic-island";
const ABOVE_APPS_XWAYLAND_FILES: Record<AboveAppsFeature, string> = {
  "agent-dock": "agent-dock-xwayland",
  "dynamic-island": "dynamic-island-xwayland",
};
const PROBE_TIMEOUT = "2 seconds";

const DISPLAY_ID = 1;
const REGISTRY_ID = 2;
const CALLBACK_ID = 3;
const HEADER_BYTES = 8;
const PLATFORM_PREFIX = "--ozone-platform=";
const SCALE_SWITCH = "force-device-scale-factor";
const X11_ARGUMENT = `${PLATFORM_PREFIX}x11`;

const littleEndian = endianness() === "LE";
const readUInt32 = littleEndian ? Buffer.prototype.readUInt32LE : Buffer.prototype.readUInt32BE;
const writeUInt32 = littleEndian ? Buffer.prototype.writeUInt32LE : Buffer.prototype.writeUInt32BE;

class WaylandProbeFailure extends Schema.TaggedError<WaylandProbeFailure>()("WaylandProbeFailure", {
  cause: Schema.Defect(),
}) {}

class AboveAppsXWaylandFailure extends Schema.TaggedError<AboveAppsXWaylandFailure>()("AboveAppsXWaylandFailure", {
  cause: Schema.Defect(),
}) {}

function waylandSocketPath(environment: NodeJS.ProcessEnv): string | null {
  if (environment.WAYLAND_SOCKET) return null;
  const display =
    environment.WAYLAND_DISPLAY?.trim() ||
    (environment.XDG_SESSION_TYPE?.trim().toLowerCase() === "wayland" ? "wayland-0" : "");
  if (!display) return null;
  if (isAbsolute(display)) return display;
  const runtimeDirectory = environment.XDG_RUNTIME_DIR?.trim() ?? "";
  return isAbsolute(runtimeDirectory) ? join(runtimeDirectory, display) : null;
}

function launcherPlatform(argv: readonly string[]): string | null {
  const argument = argv.findLast((value) => value.startsWith(PLATFORM_PREFIX));
  return argument === undefined ? null : argument.slice(PLATFORM_PREFIX.length);
}

function scaleArgument(scale: string): string {
  return `--${SCALE_SWITCH}=${scale}`;
}

export function isCrostiniSommelierSession(environment: NodeJS.ProcessEnv): boolean {
  return Boolean(
    environment.SOMMELIER_VERSION?.trim() ||
      environment.SOMMELIER_DRM_DEVICE?.trim() ||
      environment.SOMMELIER_GLAMOR?.trim() ||
      environment.SOMMELIER_ACCELERATORS?.trim(),
  );
}

export function inWaylandSessionEnvironment(environment: NodeJS.ProcessEnv): boolean {
  return Boolean(
    environment.WAYLAND_DISPLAY?.trim() ||
      environment.WAYLAND_SOCKET?.trim() ||
      environment.XDG_SESSION_TYPE?.trim().toLowerCase() === "wayland",
  );
}

export function resolveLinuxWindowPlatform(input: {
  platform: NodeJS.Platform;
  ozonePlatform: string;
  environment: NodeJS.ProcessEnv;
}): LinuxWindowPlatform | null {
  if (input.platform !== "linux") return null;
  const explicit = input.ozonePlatform.trim().toLowerCase();
  if (explicit === "wayland") return "wayland";
  if (explicit.length > 0) return "x11";
  const sessionType = input.environment.XDG_SESSION_TYPE?.trim().toLowerCase() ?? "";
  if (sessionType === "x11") return "x11";
  if (sessionType === "wayland") return "wayland";
  if (inWaylandSessionEnvironment(input.environment)) return "wayland";
  return "x11";
}

function currentWindowPlatform(environment: NodeJS.ProcessEnv = process.env): LinuxWindowPlatform | null {
  return resolveLinuxWindowPlatform({
    platform: process.platform,
    ozonePlatform: app.commandLine.getSwitchValue("ozone-platform"),
    environment,
  });
}

function runsOnWayland(environment: NodeJS.ProcessEnv = process.env): boolean {
  return currentWindowPlatform(environment) === "wayland";
}

function chromiumChoosesWayland(
  environment: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv,
): boolean {
  return launcherPlatform(argv) === null && runsOnWayland(environment);
}

function message(id: number, opcode: number, newId: number): Buffer {
  const bytes = Buffer.alloc(12);
  writeUInt32.call(bytes, id, 0);
  writeUInt32.call(bytes, (12 << 16) | opcode, 4);
  writeUInt32.call(bytes, newId, 8);
  return bytes;
}

function listWaylandGlobals(socketPath: string): Effect.Effect<ReadonlySet<string>, WaylandProbeFailure> {
  return Effect.callback<ReadonlySet<string>, WaylandProbeFailure>((resume) => {
    const interfaces = new Set<string>();
    let pending = Buffer.alloc(0);
    let finished = false;
    const finish = (result: Effect.Effect<ReadonlySet<string>, WaylandProbeFailure>) => {
      if (finished) return;
      finished = true;
      socket.destroy();
      resume(result);
    };
    const fail = (cause: unknown) => finish(Effect.fail(new WaylandProbeFailure({ cause })));
    const socket = createConnection(socketPath, () => {
      socket.write(Buffer.concat([message(DISPLAY_ID, 1, REGISTRY_ID), message(DISPLAY_ID, 0, CALLBACK_ID)]));
    });
    socket.on("error", fail);
    socket.on("close", () => fail(new Error("The Wayland compositor closed the connection.")));
    socket.on("data", (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= HEADER_BYTES) {
        const id = readUInt32.call(pending, 0);
        const word = readUInt32.call(pending, 4);
        const size = word >>> 16;
        const opcode = word & 0xffff;
        if (size < HEADER_BYTES) return fail(new Error(`A Wayland message has the size ${size}.`));
        if (pending.length < size) return;
        const body = pending.subarray(HEADER_BYTES, size);
        pending = pending.subarray(size);
        if (id === REGISTRY_ID && opcode === 0 && body.length >= 8) {
          const length = readUInt32.call(body, 4);
          if (length > 0 && body.length >= 8 + length)
            interfaces.add(body.subarray(8, 8 + length - 1).toString("utf8"));
        } else if (id === CALLBACK_ID && opcode === 0) {
          return finish(Effect.succeed(interfaces));
        } else if (id === DISPLAY_ID && opcode === 0) {
          return fail(new Error("The Wayland compositor sent an error."));
        }
      }
    });
    return Effect.sync(() => {
      finished = true;
      socket.destroy();
    });
  });
}

function sessionScale(environment: NodeJS.ProcessEnv): number {
  const scale = Number.parseInt(environment.GDK_SCALE ?? "", 10);
  return scale > 0 ? scale : 1;
}

const smallerMonitorScale = Effect.fn("smallerMonitorScale")(function* (environment: NodeJS.ProcessEnv) {
  const session = sessionScale(environment);
  if (session === 1 || app.commandLine.hasSwitch(SCALE_SWITCH)) return null;
  const largest = yield* readLargestHyprlandXWaylandScale(environment);
  if (largest === null || largest >= session) return null;
  return String(Math.max(1, largest));
});

const startOnX11 = Effect.fn("startOnX11")(function* (
  environment: NodeJS.ProcessEnv,
  reason: XWaylandRestartReason,
  warning: string,
) {
  const scale = yield* smallerMonitorScale(environment);
  return yield* Effect.callback<void, WaylandProbeFailure>((resume) => {
    const executable = environment.APPIMAGE || process.execPath;
    const launcher = launcherPlatform(process.argv);
    const argumentsWithoutPlatform = process.argv.slice(1).filter((argument) => !argument.startsWith(PLATFORM_PREFIX));
    const scaleArguments = scale === null ? [] : [scaleArgument(scale)];
    const child = spawn(executable, [...argumentsWithoutPlatform, X11_ARGUMENT, ...scaleArguments], {
      detached: true,
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        ...environment,
        ...(environment.APPIMAGE ? {} : bundledLibraryEnvironment()),
        [RESTART_MARKER]: reason,
        ...(launcher === null ? {} : { [LAUNCHER_PLATFORM_MARKER]: launcher }),
        ...(scale === null ? {} : { [SCALE_MARKER]: scale }),
      },
    });
    child.once("error", (cause) => resume(Effect.fail(new WaylandProbeFailure({ cause }))));
    child.once("spawn", () => {
      child.unref();
      resume(Effect.void);
    });
  }).pipe(
    Effect.as(true),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn(warning, toLogValue(error.cause));
        return false;
      }),
    ),
  );
});

function removeLastArgument(argv: string[], argument: string): void {
  const index = argv.lastIndexOf(argument);
  if (index > 0) argv.splice(index, 1);
}

export function takeXWaylandRestartMarker(environment: NodeJS.ProcessEnv, argv: string[]): XWaylandRestart | null {
  const marker = environment[RESTART_MARKER];
  const launcher = environment[LAUNCHER_PLATFORM_MARKER];
  const scale = environment[SCALE_MARKER] ?? null;
  delete environment[RESTART_MARKER];
  delete environment[SCALE_MARKER];
  delete environment[LAUNCHER_PLATFORM_MARKER];
  if (marker === undefined) return null;
  removeLastArgument(argv, X11_ARGUMENT);
  if (scale !== null) removeLastArgument(argv, scaleArgument(scale));
  if (launcher) argv.push(`${PLATFORM_PREFIX}${launcher}`);
  const reason = marker === "above-apps" || marker === "software-rendering" ? marker : "monitor";
  return { reason, scale };
}

export function ozonePlatformArguments(): string[] {
  if (process.platform !== "linux") return [];
  const platform = app.commandLine.getSwitchValue("ozone-platform");
  return platform ? [`--ozone-platform=${platform}`] : [];
}

export function usesX11Windows(): boolean {
  return currentWindowPlatform(process.env) === "x11";
}

export function x11OverlaysShow(): boolean {
  return usesX11Windows() && !onDesktopWithoutAboveApps(process.env) && !isCrostiniSommelierSession(process.env);
}

export function aboveAppsWindowKind(server: boolean): "panel" | "tool" | "x11" | null {
  if (server) return null;
  if (process.platform === "darwin") return "panel";
  if (process.platform === "win32") return "tool";
  return x11OverlaysShow() ? "x11" : null;
}

export function aboveAppsScreenSupport(): AboveAppsSupport | undefined {
  if (process.platform !== "linux") return undefined;
  if (onDesktopWithoutAboveApps(process.env) || isCrostiniSommelierSession(process.env)) return "unsupported";
  if (usesX11Windows()) return onXWayland() || x11CompositorRunning() ? undefined : "no-compositor";
  return app.isPackaged && process.env.DISPLAY && runsOnWayland() ? "restart" : "unsupported";
}

export function inWaylandSession(): boolean {
  return inWaylandSessionEnvironment(process.env);
}

function onXWayland(): boolean {
  return usesX11Windows() && inWaylandSession();
}

function aboveAppsXWaylandChosen(userDataPath: string): boolean {
  return Object.values(ABOVE_APPS_XWAYLAND_FILES).some((file) => existsSync(join(userDataPath, file)));
}

export const keepAboveAppsXWayland = Effect.fn("keepAboveAppsXWayland")(function* (
  userDataPath: string,
  feature: AboveAppsFeature,
) {
  if (
    process.platform !== "linux" ||
    !onXWayland() ||
    onDesktopWithoutAboveApps(process.env) ||
    isCrostiniSommelierSession(process.env)
  )
    return;
  yield* Effect.tryPromise({
    try: async () => {
      await writeFile(join(userDataPath, ABOVE_APPS_XWAYLAND_FILES[feature]), "");
      if (launcherPlatform(process.argv) === "wayland")
        await writeFile(join(userDataPath, ABOVE_APPS_OVER_LAUNCHER_FILE), "");
    },
    catch: (cause) => new AboveAppsXWaylandFailure({ cause }),
  });
});

export const setAboveAppsXWayland = Effect.fn("setAboveAppsXWayland")(function* (
  userDataPath: string,
  feature: AboveAppsFeature,
  enabled: boolean,
) {
  if (process.platform !== "linux") return;
  const file = join(userDataPath, ABOVE_APPS_XWAYLAND_FILES[feature]);
  if (!enabled) {
    yield* Effect.tryPromise({
      try: async () => {
        await rm(file, { force: true });
        if (!aboveAppsXWaylandChosen(userDataPath))
          await rm(join(userDataPath, ABOVE_APPS_OVER_LAUNCHER_FILE), { force: true });
      },
      catch: (cause) => new AboveAppsXWaylandFailure({ cause }),
    });
    return;
  }
  if (aboveAppsScreenSupport() !== "restart") return yield* keepAboveAppsXWayland(userDataPath, feature);
  yield* Effect.tryPromise({
    try: async () => {
      await writeFile(file, "");
      if (launcherPlatform(process.argv) !== null)
        await writeFile(join(userDataPath, ABOVE_APPS_OVER_LAUNCHER_FILE), "");
    },
    catch: (cause) => new AboveAppsXWaylandFailure({ cause }),
  });
  logger.info(`The ${feature} shows above other apps, so OpenBot starts again on XWayland.`);
  relaunchApp(app, process.argv.slice(1));
  app.quit();
});

export const restartOnXWaylandForAboveApps = Effect.fn("restartOnXWaylandForAboveApps")(function* (
  environment: NodeJS.ProcessEnv,
  userDataPath: string,
) {
  if (
    process.platform !== "linux" ||
    !runsOnWayland(environment) ||
    !environment.DISPLAY ||
    onDesktopWithoutAboveApps(environment) ||
    isCrostiniSommelierSession(environment)
  )
    return false;
  if (!aboveAppsXWaylandChosen(userDataPath)) return false;
  if (launcherPlatform(process.argv) !== null && !existsSync(join(userDataPath, ABOVE_APPS_OVER_LAUNCHER_FILE)))
    return false;
  return yield* startOnX11(
    environment,
    "above-apps",
    "Could not start OpenBot on XWayland for the windows above other apps:",
  );
});

export function shouldRestartOnXWaylandForSoftwareRendering(input: {
  platform: NodeJS.Platform;
  softwareRendering: boolean;
  ozonePlatform: string;
  argv: readonly string[];
  environment: NodeJS.ProcessEnv;
}): boolean {
  if (input.platform !== "linux" || !input.softwareRendering) return false;
  if (!input.environment.DISPLAY?.trim()) return false;
  if (isCrostiniSommelierSession(input.environment)) return false;
  if (launcherPlatform(input.argv) !== null) return false;
  return (
    resolveLinuxWindowPlatform({
      platform: input.platform,
      ozonePlatform: input.ozonePlatform,
      environment: input.environment,
    }) === "wayland"
  );
}

export const restartOnXWaylandForSoftwareRendering = Effect.fn("restartOnXWaylandForSoftwareRendering")(function* (
  environment: NodeJS.ProcessEnv,
  softwareRendering: boolean,
) {
  if (
    !shouldRestartOnXWaylandForSoftwareRendering({
      platform: process.platform,
      softwareRendering,
      ozonePlatform: app.commandLine.getSwitchValue("ozone-platform"),
      argv: process.argv,
      environment,
    })
  )
    return false;
  return yield* startOnX11(
    environment,
    "software-rendering",
    "Could not start OpenBot on XWayland for software rendering:",
  );
});

function readWaylandGlobals(socketPath: string, warning: string): Effect.Effect<Option.Option<ReadonlySet<string>>> {
  return listWaylandGlobals(socketPath).pipe(
    Effect.timeoutOption(PROBE_TIMEOUT),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn(warning, toLogValue(error.cause));
        return Option.none<ReadonlySet<string>>();
      }),
    ),
  );
}

export const waylandLayerShellAvailable = Effect.fn("waylandLayerShellAvailable")(function* (
  environment: NodeJS.ProcessEnv,
) {
  const socketPath = waylandSocketPath(environment);
  if (process.platform !== "linux" || !socketPath) return false;
  const globals = yield* readWaylandGlobals(socketPath, "Could not read the Wayland compositor features:");
  return Option.isSome(globals) && globals.value.has("zwlr_layer_shell_v1");
});

export const restartOnXWaylandWithoutMonitor = Effect.fn("restartOnXWaylandWithoutMonitor")(function* (
  environment: NodeJS.ProcessEnv,
) {
  if (process.platform !== "linux" || !chromiumChoosesWayland(environment) || isCrostiniSommelierSession(environment))
    return false;
  const socketPath = waylandSocketPath(environment);
  if (!socketPath) return false;
  const globals = yield* readWaylandGlobals(socketPath, "Could not read the Wayland displays:");
  if (Option.isNone(globals) || globals.value.has("wl_output")) return false;
  if (!environment.DISPLAY) {
    logger.warn("The Wayland session has no monitor and no XWayland. OpenBot starts when a monitor is on.");
    return false;
  }
  return yield* startOnX11(environment, "monitor", "Could not start OpenBot on XWayland:");
});
