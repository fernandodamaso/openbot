import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { app, type Details, powerMonitor } from "electron";
import { isMissingFileError } from "../backend/file-errors";
import { usesX11Windows } from "./linux-wayland-output";
import { countCrashDumps } from "./run-marker";

const GPU_START_FILE = "gpu-start.json";
const GPU_CRASH_FILE = "gpu-crash.json";
const GPU_RESTART_LOOP_FILE = "gpu-restart-loop.json";
const GPU_RECORD_VERSION = 2;
const STARTUP_GRACE_MS = 30_000;
const GPU_EXIT_ON_CONTEXT_LOST = 34 << 8;
const CRASH_LIMIT_OFF = "disable-gpu-process-crash-limit";
export const GPU_CRASH_LIMIT = 6;
export const GPU_CRASH_WINDOW_MS = 10 * 60_000;
export const GPU_RESTART_LOOP_LIMIT = 10;
export const GPU_RESTART_LOOP_WINDOW_MS = 60_000;
export const GPU_FAILURE_TTL_MS = 3 * 24 * 60 * 60 * 1000;

const logger = createOpenBotLogger("linux-gpu");

type GpuFailurePlatform = "wayland" | "x11";

interface GpuFailureRecord {
  chromium: string;
  appVersion: string | undefined;
  retried: boolean;
  platform: GpuFailurePlatform | undefined;
  writtenAt: number;
}

interface UnfinishedStart extends GpuFailureRecord {
  crashed: boolean;
}

type GpuFailureAction = "recover" | "persist-fallback" | "quit-loop";

const accelerationByReason = {
  default: true,
  server: true,
  "not-linux": true,
  "environment-on": true,
  "environment-off": false,
  "unfinished-start": false,
  "unfinished-start-retry": true,
  "gpu-process-crash": false,
  "wayland-gpu-process-crash": true,
  "server-gpu-restart-loop": false,
};

export type LinuxGpuMode = {
  reason: keyof typeof accelerationByReason;
  hardwareAcceleration: boolean;
};

function gpuMode(reason: LinuxGpuMode["reason"]): LinuxGpuMode {
  return { reason, hardwareAcceleration: accelerationByReason[reason] };
}

function activeGpuFailure<T extends GpuFailureRecord>(
  record: T | undefined,
  chromiumMajor: string,
  appVersion: string,
  now: number,
): T | undefined {
  if (!record) return undefined;
  if (record.chromium !== chromiumMajor) return undefined;
  if (record.appVersion !== undefined && appVersion.length > 0 && record.appVersion !== appVersion) return undefined;
  if (Math.abs(now - record.writtenAt) >= GPU_FAILURE_TTL_MS) return undefined;
  return record;
}

export function resolveLinuxGpuMode(input: {
  platform: NodeJS.Platform;
  server: boolean;
  disableGpu: string | undefined;
  chromiumMajor: string;
  appVersion: string;
  now: number;
  windowPlatform: GpuFailurePlatform;
  movedForSoftwareRendering: boolean;
  crash: GpuFailureRecord | undefined;
  unfinishedStart: UnfinishedStart | undefined;
  restartLoop: GpuFailureRecord | undefined;
}): LinuxGpuMode {
  const { platform, server, disableGpu, chromiumMajor, appVersion, now, restartLoop } = input;
  if (platform !== "linux") return gpuMode("not-linux");
  switch (disableGpu) {
    case "1":
      return gpuMode("environment-off");
    case "0":
      if (!server) return gpuMode("environment-on");
  }
  if (server) return gpuMode(restartLoop?.chromium === chromiumMajor ? "server-gpu-restart-loop" : "server");
  const crash = activeGpuFailure(input.crash, chromiumMajor, appVersion, now);
  const unfinishedStart = activeGpuFailure(input.unfinishedStart, chromiumMajor, appVersion, now);
  const crashPlatform = crash?.platform ?? (input.movedForSoftwareRendering ? "wayland" : "x11");
  if (crash && (input.windowPlatform === "wayland" || crashPlatform === "x11")) return gpuMode("gpu-process-crash");
  if (crash && (!unfinishedStart || unfinishedStart.writtenAt <= crash.writtenAt))
    return gpuMode("wayland-gpu-process-crash");
  if (!unfinishedStart) return gpuMode("default");
  return gpuMode(unfinishedStart.crashed || unfinishedStart.retried ? "unfinished-start" : "unfinished-start-retry");
}

function pruneWindow(timestamps: number[], now: number, windowMs: number): void {
  while (timestamps.length > 0 && now - (timestamps[0] ?? now) >= windowMs) timestamps.shift();
}

export function createGpuFailureTracker() {
  const crashExits: number[] = [];
  const loopExits: number[] = [];
  let fallbackPersisted = false;
  let failureSeen = false;

  return {
    record(now: number, countsAsCrash = true): { action: GpuFailureAction; crashCount: number; firstPersist: boolean } {
      pruneWindow(loopExits, now, GPU_RESTART_LOOP_WINDOW_MS);
      loopExits.push(now);
      if (countsAsCrash) {
        failureSeen = true;
        pruneWindow(crashExits, now, GPU_CRASH_WINDOW_MS);
        crashExits.push(now);
      }
      if (loopExits.length >= GPU_RESTART_LOOP_LIMIT) {
        const firstPersist = countsAsCrash && !fallbackPersisted;
        if (countsAsCrash) fallbackPersisted = true;
        return { action: "quit-loop", crashCount: crashExits.length, firstPersist };
      }
      if (countsAsCrash && crashExits.length >= GPU_CRASH_LIMIT) {
        const firstPersist = !fallbackPersisted;
        fallbackPersisted = true;
        return {
          action: "persist-fallback",
          crashCount: crashExits.length,
          firstPersist,
        };
      }
      return { action: "recover", crashCount: crashExits.length, firstPersist: false };
    },
    hasFailures(): boolean {
      return failureSeen;
    },
    hasPersistedFallback(): boolean {
      return fallbackPersisted;
    },
  };
}

export type ConfigureLinuxGpuOptions = {
  server: boolean;
  ownsInstance: boolean;
  userDataPath: string;
  movedForSoftwareRendering: boolean;
};

export function readLinuxGpuMode(
  userDataPath: string,
  server: boolean,
  movedForSoftwareRendering: boolean,
): LinuxGpuMode {
  const linux = process.platform === "linux" && !server;
  return resolveLinuxGpuMode({
    platform: process.platform,
    server,
    disableGpu: process.env.OPENBOT_DISABLE_GPU,
    chromiumMajor: chromiumMajorVersion(),
    appVersion: app.getVersion(),
    now: Date.now(),
    windowPlatform: windowPlatform(),
    movedForSoftwareRendering,
    crash: linux ? readGpuFailure(join(userDataPath, GPU_CRASH_FILE)) : undefined,
    unfinishedStart: linux ? readUnfinishedStart(join(userDataPath, GPU_START_FILE)) : undefined,
    restartLoop:
      process.platform === "linux" && server ? readGpuFailure(join(userDataPath, GPU_RESTART_LOOP_FILE)) : undefined,
  });
}

export function configureLinuxGpu({
  userDataPath,
  server,
  ownsInstance,
  movedForSoftwareRendering,
}: ConfigureLinuxGpuOptions): LinuxGpuMode {
  const mode = readLinuxGpuMode(userDataPath, server, movedForSoftwareRendering);
  if (process.platform !== "linux") return mode;

  if (mode.reason !== "environment-off" && mode.reason !== "server-gpu-restart-loop") {
    app.commandLine.appendSwitch("enable-unsafe-swiftshader");
  }
  if (mode.reason === "server") {
    startGpuProcessOnSwiftShader(ownsInstance, join(userDataPath, GPU_RESTART_LOOP_FILE));
    return mode;
  }
  if (!mode.hardwareAcceleration) {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch(CRASH_LIMIT_OFF);
    if (ownsInstance) {
      quitOnGpuRestartLoop();
      if (mode.reason === "gpu-process-crash" || mode.reason === "unfinished-start") {
        const marker = join(userDataPath, mode.reason === "unfinished-start" ? GPU_START_FILE : GPU_CRASH_FILE);
        logger.warn(
          `Using software rendering (${mode.reason}). Remove ${marker} or set OPENBOT_DISABLE_GPU=0 to retry hardware acceleration.`,
        );
      }
      if (mode.reason === "server-gpu-restart-loop") {
        logger.warn(
          `WebGL is off because the GPU process stopped in a loop. Remove ${join(userDataPath, GPU_RESTART_LOOP_FILE)} to try it again.`,
        );
      }
    }
  } else if (ownsInstance) {
    monitorGpu(userDataPath, mode, movedForSoftwareRendering);
  }
  return mode;
}

export function confirmHealthyGpuStart(input: {
  startPath: string;
  crashPath: string;
  chromiumMajor: string;
  appVersion: string;
  now: number;
  mode: LinuxGpuMode;
  windowPlatform: GpuFailurePlatform;
  movedForSoftwareRendering: boolean;
  hasFailures: boolean;
  hasPersistedFallback: boolean;
}): void {
  if (!input.mode.hardwareAcceleration) return;
  removeFile(input.startPath);
  if (input.hasPersistedFallback) return;
  if (!existsSync(input.crashPath)) return;
  const existing = readGpuFailure(input.crashPath);
  const active = activeGpuFailure(existing, input.chromiumMajor, input.appVersion, input.now);
  if (!active) {
    removeFile(input.crashPath);
    return;
  }
  const crashPlatform = active.platform ?? (input.movedForSoftwareRendering ? "wayland" : "x11");
  if (input.windowPlatform === "x11" && crashPlatform === "wayland") {
    if (input.movedForSoftwareRendering && active.platform === undefined) {
      blameWaylandForOldCrash(input.crashPath, input.chromiumMajor, input.appVersion, input.now);
    }
    return;
  }
  if (!input.hasFailures) {
    removeFile(input.crashPath);
  }
}

function monitorGpu(userDataPath: string, mode: LinuxGpuMode, movedForSoftwareRendering: boolean): void {
  const chromiumMajor = chromiumMajorVersion();
  const appVersion = app.getVersion();
  const crashPath = join(userDataPath, GPU_CRASH_FILE);
  if (mode.reason === "unfinished-start-retry") {
    logger.warn("The previous start stopped before it was confirmed, with no crash dump. The GPU gets one more start.");
  }
  app.commandLine.appendSwitch(CRASH_LIMIT_OFF);
  const startPath = join(userDataPath, GPU_START_FILE);
  writeGpuFailure(startPath, chromiumMajor, {
    appVersion,
    writtenAt: Date.now(),
    retried: mode.reason === "unfinished-start-retry",
  });
  const tracker = createGpuFailureTracker();
  const clearStart = () => removeFile(startPath);
  let stopping = false;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  const confirmStart = () => {
    if (stopping) return;
    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor,
      appVersion,
      now: Date.now(),
      mode,
      windowPlatform: windowPlatform(),
      movedForSoftwareRendering,
      hasFailures: tracker.hasFailures(),
      hasPersistedFallback: tracker.hasPersistedFallback(),
    });
  };
  const stop = () => {
    stopping = true;
    if (startTimer !== undefined) {
      clearTimeout(startTimer);
      startTimer = undefined;
    }
  };
  void app.whenReady().then(() => {
    if (stopping) return;
    startTimer = setTimeout(confirmStart, STARTUP_GRACE_MS);
    powerMonitor.on("shutdown", stop);
  });
  app.once("before-quit", () => {
    stop();
    clearStart();
  });
  app.on("child-process-gone", (_, details) => {
    if (stopping || !isUnexpectedGpuExit(details)) return;
    const countsAsCrash = isGpuFailure(details);
    const result = tracker.record(performance.now(), countsAsCrash);
    const stopped = `GPU failure: ${details.reason} (exit code ${details.exitCode}).`;
    if (result.action === "recover") {
      if (countsAsCrash) {
        logger.warn(
          `${stopped} (${result.crashCount}/${GPU_CRASH_LIMIT} in ${GPU_CRASH_WINDOW_MS / 60_000} min). It starts again.`,
        );
      } else {
        logger.warn(`The GPU process stopped (${details.reason}, exit code ${details.exitCode}). It starts again.`);
      }
      return;
    }
    if (result.firstPersist) {
      recordGpuCrash(crashPath, chromiumMajor, appVersion, Date.now());
    }
    if (result.action === "quit-loop") {
      stopping = true;
      app.commandLine.removeSwitch(CRASH_LIMIT_OFF);
      logger.error(
        `${stopped} The GPU process stopped ${GPU_RESTART_LOOP_LIMIT} times in ${GPU_RESTART_LOOP_WINDOW_MS / 1000} s, so OpenBot quits.`,
      );
      app.quit();
      return;
    }
    if (result.firstPersist) {
      app.commandLine.removeSwitch(CRASH_LIMIT_OFF);
      logger.warn(
        `${stopped} It stopped ${GPU_CRASH_LIMIT} times in ${GPU_CRASH_WINDOW_MS / 60_000} min, so OpenBot falls back to software rendering.`,
      );
    } else {
      logger.warn(`${stopped} Software rendering is already scheduled for the next start.`);
    }
  });
}

export function recordGpuCrash(
  crashPath: string,
  chromiumMajor: string,
  appVersion: string,
  now: number,
  platform: GpuFailurePlatform = windowPlatform(),
): void {
  const previous = activeGpuFailure(readGpuFailure(crashPath), chromiumMajor, appVersion, now);
  if (previous?.platform === "x11" && platform !== "x11") return;
  writeGpuFailure(crashPath, chromiumMajor, { appVersion, platform, writtenAt: now });
}

function blameWaylandForOldCrash(crashPath: string, chromiumMajor: string, appVersion: string, now: number): void {
  const crash = activeGpuFailure(readGpuFailure(crashPath), chromiumMajor, appVersion, now);
  if (!crash || crash.platform !== undefined) return;
  writeGpuFailure(crashPath, chromiumMajor, {
    appVersion,
    platform: "wayland",
    writtenAt: crash.writtenAt,
  });
}

function windowPlatform(): GpuFailurePlatform {
  return usesX11Windows() ? "x11" : "wayland";
}

export function isUnexpectedGpuExit({ type, reason, exitCode }: Details): boolean {
  if (type !== "GPU" || reason === "clean-exit") return false;
  return !(reason === "abnormal-exit" && exitCode === GPU_EXIT_ON_CONTEXT_LOST);
}

export function isGpuFailure({ type, reason, exitCode }: Details): boolean {
  if (type !== "GPU") return false;
  switch (reason) {
    case "abnormal-exit":
      return exitCode !== GPU_EXIT_ON_CONTEXT_LOST;
    case "launch-failed":
    case "crashed":
    case "oom":
      return true;
    default:
      return false;
  }
}

function startGpuProcessOnSwiftShader(ownsInstance: boolean, restartLoopPath: string): void {
  app.commandLine.appendSwitch("disable-gpu-compositing");
  app.commandLine.appendSwitch("use-gl", "angle");
  app.commandLine.appendSwitch("use-angle", "swiftshader-webgl");
  app.commandLine.appendSwitch(CRASH_LIMIT_OFF);
  if (ownsInstance) {
    quitOnGpuRestartLoop(() =>
      writeGpuFailure(restartLoopPath, chromiumMajorVersion(), {
        appVersion: app.getVersion(),
        writtenAt: Date.now(),
      }),
    );
  }
}

function quitOnGpuRestartLoop(recordLoop?: () => void): void {
  const exits: number[] = [];
  let quitting = false;
  app.once("before-quit", () => {
    quitting = true;
  });
  app.on("child-process-gone", (_event, details) => {
    if (quitting || !isUnexpectedGpuExit(details)) return;
    const now = performance.now();
    pruneWindow(exits, now, GPU_RESTART_LOOP_WINDOW_MS);
    exits.push(now);
    if (exits.length < GPU_RESTART_LOOP_LIMIT) {
      logger.warn(`The GPU process stopped (${details.reason}, exit code ${details.exitCode}). It starts again.`);
      return;
    }
    quitting = true;
    logger.error(
      `The GPU process stopped ${GPU_RESTART_LOOP_LIMIT} times in ${GPU_RESTART_LOOP_WINDOW_MS / 1000} s, so OpenBot quits.`,
    );
    recordLoop?.();
    app.quit();
  });
}

function chromiumMajorVersion(): string {
  return process.versions.chrome?.split(".")[0] ?? "";
}

export function readGpuFailure(path: string): GpuFailureRecord | undefined {
  try {
    const value = JSON.parse(readFileSync(path, "utf8"));
    if (isDynamicRecord(value) && value.version === GPU_RECORD_VERSION && isString(value.chromium)) {
      const platform = value.platform === "wayland" || value.platform === "x11" ? value.platform : undefined;
      const appVersion = isString(value.appVersion) && value.appVersion.length > 0 ? value.appVersion : undefined;
      const mtimeMs = statSync(path).mtimeMs;
      const writtenAt =
        typeof value.writtenAt === "number" && Number.isFinite(value.writtenAt)
          ? Math.min(value.writtenAt, mtimeMs)
          : mtimeMs;
      return {
        chromium: value.chromium,
        appVersion,
        retried: value.retried === true,
        platform,
        writtenAt,
      };
    }
  } catch (error) {
    if (!(error instanceof SyntaxError) && !isMissingFileError(error)) {
      logger.warn(`Cannot read GPU record ${path}:`, toLogValue(error));
    }
  }
  return undefined;
}

function readUnfinishedStart(path: string): UnfinishedStart | undefined {
  const record = readGpuFailure(path);
  if (!record) return undefined;
  const crashDumps = countCrashDumps(app.getPath("crashDumps"), record.writtenAt, Number.POSITIVE_INFINITY);
  return { ...record, crashed: crashDumps > 0 };
}

function updateRecord(path: string, operation: "write" | "remove", update: () => void): void {
  try {
    update();
  } catch (error) {
    logger.warn(`Cannot ${operation} GPU record ${path}:`, toLogValue(error));
  }
}

export function writeGpuFailure(
  path: string,
  chromiumMajor: string,
  {
    retried = false,
    platform,
    appVersion,
    writtenAt,
  }: Partial<Pick<GpuFailureRecord, "retried" | "platform" | "appVersion" | "writtenAt">> = {},
): void {
  updateRecord(path, "write", () => {
    mkdirSync(dirname(path), { mode: 0o700, recursive: true });
    writeFileSync(
      path,
      JSON.stringify({
        version: GPU_RECORD_VERSION,
        chromium: chromiumMajor,
        ...(appVersion ? { appVersion } : {}),
        ...(writtenAt !== undefined ? { writtenAt } : {}),
        ...(retried ? { retried } : {}),
        ...(platform ? { platform } : {}),
      }),
    );
  });
}

function removeFile(path: string): void {
  updateRecord(path, "remove", () => rmSync(path, { force: true }));
}
