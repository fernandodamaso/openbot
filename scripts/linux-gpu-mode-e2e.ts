import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, utimesSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Details } from "electron";
import { electronPath } from "./desktop-probe";
import { withoutElectronRuntimeFlags } from "./electron-spawn-env";

if (!process.versions.electron) {
  const stage = await mkdtemp(join(tmpdir(), "openbot-linux-gpu-mode-bundle-"));
  let status = 1;
  try {
    const bundle = join(stage, "linux-gpu-mode-e2e.mjs");
    const build = spawnSync(process.execPath, [
      "build",
      import.meta.filename,
      "--external=electron",
      "--target=node",
      "--format=esm",
      `--outfile=${bundle}`,
    ]);
    if (build.error) throw build.error;
    assert.equal(build.status, 0, `bun build failed: ${build.stderr.toString()}`);
    const run = spawnSync(electronPath(), [bundle], {
      env: withoutElectronRuntimeFlags(process.env),
      stdio: "inherit",
    });
    if (run.error) throw run.error;
    status = run.status ?? 1;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  process.exit(status);
}

const { app } = await import("electron");
const {
  confirmHealthyGpuStart,
  createGpuFailureTracker,
  GPU_CRASH_LIMIT,
  GPU_CRASH_WINDOW_MS,
  GPU_FAILURE_TTL_MS,
  GPU_RESTART_LOOP_LIMIT,
  GPU_RESTART_LOOP_WINDOW_MS,
  isGpuFailure,
  isUnexpectedGpuExit,
  readGpuFailure,
  recordGpuCrash,
  resolveLinuxGpuMode,
  writeGpuFailure,
} = await import("../src/main/linux-gpu-mode");
const {
  inWaylandSessionEnvironment,
  isCrostiniSommelierSession,
  resolveLinuxWindowPlatform,
  shouldRestartOnXWaylandForSoftwareRendering,
} = await import("../src/main/linux-wayland-output");

type GpuFailureRecord = NonNullable<ReturnType<typeof readGpuFailure>>;

const CHROMIUM = "156";
const APP_VERSION = "0.95.0";
const NEXT_APP_VERSION = "0.95.1";
const GPU_CRASH_FILE = "gpu-crash.json";
const GPU_START_FILE = "gpu-start.json";

function gpuDetails(overrides: Partial<Pick<Details, "type" | "reason" | "exitCode">> = {}): Details {
  return {
    type: overrides.type ?? "GPU",
    reason: overrides.reason ?? "crashed",
    exitCode: overrides.exitCode ?? 11,
  };
}

function makeUnfinishedStart(record: GpuFailureRecord | undefined, crashed: boolean) {
  return record ? { ...record, crashed } : undefined;
}

const root = await mkdtemp(join(tmpdir(), "openbot-linux-gpu-mode-e2e-"));
let exitCode = 0;

try {
  const now = Date.now();
  const checks: string[] = [];

  {
    const tracker = createGpuFailureTracker();
    const crashPath = join(root, "transient", GPU_CRASH_FILE);
    for (let index = 0; index < GPU_CRASH_LIMIT - 1; index += 1) {
      const outcome = tracker.record(index * 5_000);
      assert.equal(outcome.action, "recover");
      assert.equal(outcome.crashCount, index + 1);
      assert.equal(outcome.firstPersist, false);
    }
    assert.equal(tracker.hasFailures(), true);
    assert.equal(tracker.hasPersistedFallback(), false);
    assert.equal(existsSync(crashPath), false);

    const afterWindow = tracker.record((GPU_CRASH_LIMIT - 1) * 5_000 + GPU_CRASH_WINDOW_MS + 1_000);
    assert.equal(afterWindow.action, "recover");
    assert.equal(afterWindow.crashCount, 1);
    assert.equal(afterWindow.firstPersist, false);

    const mode = resolveLinuxGpuMode({
      platform: "linux",
      server: false,
      disableGpu: undefined,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now,
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      crash: readGpuFailure(crashPath),
      unfinishedStart: undefined,
      restartLoop: undefined,
    });
    assert.deepEqual(mode, { reason: "default", hardwareAcceleration: true });
    checks.push("transient crashes below threshold or outside window stay on GPU");
  }

  {
    const tracker = createGpuFailureTracker();
    const crashPath = join(root, "threshold-x11", GPU_CRASH_FILE);
    for (let index = 0; index < GPU_CRASH_LIMIT - 1; index += 1) {
      assert.equal(tracker.record(index * 1_000).action, "recover");
    }
    const trip = tracker.record(GPU_CRASH_LIMIT * 1_000);
    assert.equal(trip.action, "persist-fallback");
    assert.equal(trip.crashCount, GPU_CRASH_LIMIT);
    assert.equal(trip.firstPersist, true);
    assert.equal(tracker.hasPersistedFallback(), true);
    recordGpuCrash(crashPath, CHROMIUM, APP_VERSION, now, "x11");

    const parsed = readGpuFailure(crashPath);
    assert.ok(parsed);
    assert.equal(parsed.chromium, CHROMIUM);
    assert.equal(parsed.appVersion, APP_VERSION);
    assert.equal(parsed.platform, "x11");

    const afterTrip = tracker.record((GPU_CRASH_LIMIT + 1) * 1_000);
    assert.equal(afterTrip.action, "persist-fallback");
    assert.equal(afterTrip.firstPersist, false);

    const nextStart = resolveLinuxGpuMode({
      platform: "linux",
      server: false,
      disableGpu: undefined,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: now + 10_000,
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      crash: parsed,
      unfinishedStart: undefined,
      restartLoop: undefined,
    });
    assert.deepEqual(nextStart, { reason: "gpu-process-crash", hardwareAcceleration: false });

    const waylandCrashPath = join(root, "threshold-wayland", GPU_CRASH_FILE);
    recordGpuCrash(waylandCrashPath, CHROMIUM, APP_VERSION, now, "wayland");
    const waylandCrash = readGpuFailure(waylandCrashPath);
    assert.equal(waylandCrash?.platform, "wayland");
    assert.deepEqual(
      resolveLinuxGpuMode({
        platform: "linux",
        server: false,
        disableGpu: undefined,
        chromiumMajor: CHROMIUM,
        appVersion: APP_VERSION,
        now: now + 5_000,
        windowPlatform: "wayland",
        movedForSoftwareRendering: false,
        crash: waylandCrash,
        unfinishedStart: undefined,
        restartLoop: undefined,
      }),
      { reason: "gpu-process-crash", hardwareAcceleration: false },
    );
    assert.deepEqual(
      resolveLinuxGpuMode({
        platform: "linux",
        server: false,
        disableGpu: undefined,
        chromiumMajor: CHROMIUM,
        appVersion: APP_VERSION,
        now: now + 5_000,
        windowPlatform: "x11",
        movedForSoftwareRendering: true,
        crash: waylandCrash,
        unfinishedStart: undefined,
        restartLoop: undefined,
      }),
      { reason: "wayland-gpu-process-crash", hardwareAcceleration: true },
    );
    recordGpuCrash(waylandCrashPath, CHROMIUM, APP_VERSION, now + 10_000, "x11");
    assert.equal(readGpuFailure(waylandCrashPath)?.platform, "x11");
    assert.deepEqual(
      resolveLinuxGpuMode({
        platform: "linux",
        server: false,
        disableGpu: undefined,
        chromiumMajor: CHROMIUM,
        appVersion: APP_VERSION,
        now: now + 15_000,
        windowPlatform: "x11",
        movedForSoftwareRendering: true,
        crash: readGpuFailure(waylandCrashPath),
        unfinishedStart: undefined,
        restartLoop: undefined,
      }),
      { reason: "gpu-process-crash", hardwareAcceleration: false },
    );
    checks.push("repeated crashes in window trip and persist software fallback (X11 and Wayland -> XWayland rescue)");
  }

  {
    const tracker = createGpuFailureTracker();
    let lastAction = "recover";
    for (let index = 0; index < GPU_RESTART_LOOP_LIMIT; index += 1) {
      lastAction = tracker.record(index * 1_000).action;
    }
    assert.equal(lastAction, "quit-loop");

    const spreadTracker = createGpuFailureTracker();
    for (let index = 0; index < GPU_RESTART_LOOP_LIMIT - 1; index += 1) {
      spreadTracker.record(index * 1_000);
    }
    const afterLoopWindow = spreadTracker.record(GPU_RESTART_LOOP_WINDOW_MS + 10_000);
    assert.notEqual(afterLoopWindow.action, "quit-loop");

    const killedTracker = createGpuFailureTracker();
    const killedDetails = gpuDetails({ type: "GPU", reason: "killed", exitCode: 9 });
    assert.equal(isUnexpectedGpuExit(killedDetails), true);
    assert.equal(isGpuFailure(killedDetails), false);
    let killedLastAction = "recover";
    let killedFirstPersist = false;
    for (let index = 0; index < GPU_RESTART_LOOP_LIMIT; index += 1) {
      const outcome = killedTracker.record(index * 1_000, isGpuFailure(killedDetails));
      killedLastAction = outcome.action;
      killedFirstPersist ||= outcome.firstPersist;
    }
    assert.equal(killedLastAction, "quit-loop");
    assert.equal(killedFirstPersist, false);
    assert.equal(killedTracker.hasPersistedFallback(), false);
    checks.push("tight restart loop trips quit-loop guard including repeated killed exits");
  }
  assert.equal(isGpuFailure(gpuDetails({ type: "GPU", reason: "crashed", exitCode: 11 })), true);
  assert.equal(isGpuFailure(gpuDetails({ type: "GPU", reason: "launch-failed", exitCode: 1 })), true);
  assert.equal(isGpuFailure(gpuDetails({ type: "GPU", reason: "oom", exitCode: 137 })), true);
  assert.equal(isGpuFailure(gpuDetails({ type: "GPU", reason: "abnormal-exit", exitCode: 1 })), true);
  assert.equal(isGpuFailure(gpuDetails({ type: "GPU", reason: "abnormal-exit", exitCode: 34 << 8 })), false);
  assert.equal(isGpuFailure(gpuDetails({ type: "GPU", reason: "clean-exit", exitCode: 0 })), false);
  assert.equal(isGpuFailure(gpuDetails({ type: "GPU", reason: "killed", exitCode: 15 })), false);
  assert.equal(isGpuFailure(gpuDetails({ type: "Utility", reason: "crashed", exitCode: 11 })), false);
  assert.equal(isUnexpectedGpuExit(gpuDetails({ type: "GPU", reason: "killed", exitCode: 9 })), true);
  assert.equal(isUnexpectedGpuExit(gpuDetails({ type: "GPU", reason: "abnormal-exit", exitCode: 34 << 8 })), false);
  assert.equal(isUnexpectedGpuExit(gpuDetails({ type: "GPU", reason: "clean-exit", exitCode: 0 })), false);
  assert.equal(isUnexpectedGpuExit(gpuDetails({ type: "Utility", reason: "killed", exitCode: 9 })), false);
  checks.push("GPU failure and unexpected-exit classification ignore context loss and clean exits");

  {
    const dir = join(root, "ttl-and-version");
    const crashPath = join(dir, GPU_CRASH_FILE);
    const startPath = join(dir, GPU_START_FILE);
    const oldWrittenAt = now - GPU_FAILURE_TTL_MS - 1_000;
    recordGpuCrash(crashPath, CHROMIUM, APP_VERSION, oldWrittenAt, "x11");
    writeGpuFailure(startPath, CHROMIUM, { appVersion: APP_VERSION, writtenAt: oldWrittenAt, retried: true });

    const expiredByJsonTime = resolveLinuxGpuMode({
      platform: "linux",
      server: false,
      disableGpu: undefined,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now,
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      crash: readGpuFailure(crashPath),
      unfinishedStart: makeUnfinishedStart(readGpuFailure(startPath), true),
      restartLoop: undefined,
    });
    assert.deepEqual(expiredByJsonTime, { reason: "default", hardwareAcceleration: true });

    recordGpuCrash(crashPath, CHROMIUM, APP_VERSION, now, "x11");
    const oldSec = Math.floor((now - GPU_FAILURE_TTL_MS - 60_000) / 1_000);
    utimesSync(crashPath, oldSec, oldSec);
    const expiredByMtime = resolveLinuxGpuMode({
      platform: "linux",
      server: false,
      disableGpu: undefined,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now,
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      crash: readGpuFailure(crashPath),
      unfinishedStart: undefined,
      restartLoop: undefined,
    });
    assert.deepEqual(expiredByMtime, { reason: "default", hardwareAcceleration: true });

    const futureSec = Math.floor((now + GPU_FAILURE_TTL_MS + 60_000) / 1_000);
    writeGpuFailure(crashPath, CHROMIUM, {
      appVersion: APP_VERSION,
      platform: "x11",
      writtenAt: now + GPU_FAILURE_TTL_MS + 60_000,
    });
    utimesSync(crashPath, futureSec, futureSec);
    const expiredByFutureClockSkew = resolveLinuxGpuMode({
      platform: "linux",
      server: false,
      disableGpu: undefined,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now,
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      crash: readGpuFailure(crashPath),
      unfinishedStart: undefined,
      restartLoop: undefined,
    });
    assert.deepEqual(expiredByFutureClockSkew, { reason: "default", hardwareAcceleration: true });

    recordGpuCrash(crashPath, CHROMIUM, APP_VERSION, now, "x11");
    const expiredByAppVersion = resolveLinuxGpuMode({
      platform: "linux",
      server: false,
      disableGpu: undefined,
      chromiumMajor: CHROMIUM,
      appVersion: NEXT_APP_VERSION,
      now: now + 1_000,
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      crash: readGpuFailure(crashPath),
      unfinishedStart: undefined,
      restartLoop: undefined,
    });
    assert.deepEqual(expiredByAppVersion, { reason: "default", hardwareAcceleration: true });

    recordGpuCrash(crashPath, CHROMIUM, NEXT_APP_VERSION, now + 2_000, "wayland");
    assert.equal(readGpuFailure(crashPath)?.platform, "wayland");
    assert.equal(readGpuFailure(crashPath)?.appVersion, NEXT_APP_VERSION);
    checks.push("TTL (JSON timestamp, mtime, future clock skew) and app version changes expire fallback");
  }

  {
    const dir = join(root, "healthy-start");
    const crashPath = join(dir, GPU_CRASH_FILE);
    const startPath = join(dir, GPU_START_FILE);
    recordGpuCrash(crashPath, CHROMIUM, APP_VERSION, now, "x11");
    writeGpuFailure(startPath, CHROMIUM, { appVersion: APP_VERSION, writtenAt: now });

    const envOnMode = resolveLinuxGpuMode({
      platform: "linux",
      server: false,
      disableGpu: "0",
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: now + 1_000,
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      crash: readGpuFailure(crashPath),
      unfinishedStart: undefined,
      restartLoop: undefined,
    });
    assert.deepEqual(envOnMode, { reason: "environment-on", hardwareAcceleration: true });

    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: now + 31_000,
      mode: envOnMode,
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      hasFailures: false,
      hasPersistedFallback: false,
    });
    assert.equal(existsSync(startPath), false);
    assert.equal(existsSync(crashPath), false);

    recordGpuCrash(crashPath, CHROMIUM, APP_VERSION, now, "x11");
    writeGpuFailure(startPath, CHROMIUM, { appVersion: APP_VERSION, writtenAt: now });
    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: now + 31_000,
      mode: { reason: "default", hardwareAcceleration: true },
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      hasFailures: true,
      hasPersistedFallback: true,
    });
    assert.equal(existsSync(startPath), false);
    assert.equal(existsSync(crashPath), true);

    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: now + 31_000,
      mode: envOnMode,
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      hasFailures: true,
      hasPersistedFallback: false,
    });
    assert.equal(existsSync(crashPath), true);

    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor: CHROMIUM,
      appVersion: NEXT_APP_VERSION,
      now: now + 31_000,
      mode: { reason: "default", hardwareAcceleration: true },
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      hasFailures: true,
      hasPersistedFallback: false,
    });
    assert.equal(existsSync(crashPath), false);

    recordGpuCrash(crashPath, CHROMIUM, APP_VERSION, now, "x11");
    writeGpuFailure(startPath, CHROMIUM, { appVersion: APP_VERSION, writtenAt: now });
    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: now + 31_000,
      mode: { reason: "gpu-process-crash", hardwareAcceleration: false },
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      hasFailures: false,
      hasPersistedFallback: false,
    });
    assert.equal(existsSync(startPath), true);
    assert.equal(existsSync(crashPath), true);

    writeGpuFailure(crashPath, CHROMIUM, { appVersion: APP_VERSION, platform: "wayland", writtenAt: now });
    writeGpuFailure(startPath, CHROMIUM, { appVersion: APP_VERSION, writtenAt: now + 1_000, retried: true });
    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: now + 31_000,
      mode: { reason: "unfinished-start-retry", hardwareAcceleration: true },
      windowPlatform: "x11",
      movedForSoftwareRendering: true,
      hasFailures: false,
      hasPersistedFallback: false,
    });
    assert.equal(existsSync(startPath), false);
    assert.equal(existsSync(crashPath), true);

    writeGpuFailure(startPath, CHROMIUM, { appVersion: APP_VERSION, writtenAt: now + 2_000 });
    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: now + 32_000,
      mode: envOnMode,
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      hasFailures: false,
      hasPersistedFallback: false,
    });
    assert.equal(existsSync(crashPath), true);

    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: now + 33_000,
      mode: envOnMode,
      windowPlatform: "wayland",
      movedForSoftwareRendering: false,
      hasFailures: false,
      hasPersistedFallback: false,
    });
    assert.equal(existsSync(crashPath), false);

    writeGpuFailure(crashPath, CHROMIUM, { appVersion: APP_VERSION, platform: "x11", writtenAt: now });
    writeGpuFailure(startPath, CHROMIUM, { appVersion: APP_VERSION, writtenAt: now + 3_000 });
    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: now + 34_000,
      mode: envOnMode,
      windowPlatform: "wayland",
      movedForSoftwareRendering: false,
      hasFailures: false,
      hasPersistedFallback: false,
    });
    assert.equal(existsSync(startPath), false);
    assert.equal(existsSync(crashPath), false);

    writeGpuFailure(crashPath, CHROMIUM);
    writeGpuFailure(startPath, CHROMIUM, { appVersion: APP_VERSION, writtenAt: now + 4_000 });
    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: now + 35_000,
      mode: envOnMode,
      windowPlatform: "wayland",
      movedForSoftwareRendering: false,
      hasFailures: false,
      hasPersistedFallback: false,
    });
    assert.equal(existsSync(startPath), false);
    assert.equal(existsSync(crashPath), false);
    checks.push(
      "confirmed healthy GPU start clears gpu-crash.json on Wayland and matching X11 while guarding XWayland rescue and software mode",
    );
  }

  {
    const dir = join(root, "legacy");
    const crashPath = join(dir, GPU_CRASH_FILE);
    const startPath = join(dir, GPU_START_FILE);
    writeGpuFailure(crashPath, CHROMIUM);
    const legacyRecord = readGpuFailure(crashPath);
    assert.ok(legacyRecord);
    assert.equal(legacyRecord.platform, undefined);
    assert.equal(legacyRecord.appVersion, undefined);

    const legacyX11 = resolveLinuxGpuMode({
      platform: "linux",
      server: false,
      disableGpu: undefined,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: Date.now(),
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      crash: legacyRecord,
      unfinishedStart: undefined,
      restartLoop: undefined,
    });
    assert.deepEqual(legacyX11, { reason: "gpu-process-crash", hardwareAcceleration: false });

    const legacyWaylandRescue = resolveLinuxGpuMode({
      platform: "linux",
      server: false,
      disableGpu: undefined,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: Date.now(),
      windowPlatform: "x11",
      movedForSoftwareRendering: true,
      crash: legacyRecord,
      unfinishedStart: undefined,
      restartLoop: undefined,
    });
    assert.deepEqual(legacyWaylandRescue, { reason: "wayland-gpu-process-crash", hardwareAcceleration: true });

    const originalWrittenAt = legacyRecord.writtenAt;
    writeGpuFailure(startPath, CHROMIUM, { appVersion: APP_VERSION, writtenAt: Date.now() });
    confirmHealthyGpuStart({
      startPath,
      crashPath,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: Date.now(),
      mode: legacyWaylandRescue,
      windowPlatform: "x11",
      movedForSoftwareRendering: true,
      hasFailures: false,
      hasPersistedFallback: false,
    });
    assert.equal(existsSync(crashPath), true);
    const upgraded = readGpuFailure(crashPath);
    assert.ok(upgraded);
    assert.equal(upgraded.platform, "wayland");
    assert.equal(upgraded.appVersion, APP_VERSION);
    assert.equal(upgraded.writtenAt, originalWrittenAt);

    const staleLegacyPath = join(dir, "legacy-stale.json");
    writeFileSync(staleLegacyPath, JSON.stringify({ version: 2, chromium: CHROMIUM }));
    const fourDaysAgo = Math.floor((Date.now() - GPU_FAILURE_TTL_MS - 24 * 60 * 60 * 1_000) / 1_000);
    utimesSync(staleLegacyPath, fourDaysAgo, fourDaysAgo);
    const staleLegacyMode = resolveLinuxGpuMode({
      platform: "linux",
      server: false,
      disableGpu: undefined,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: Date.now(),
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      crash: readGpuFailure(staleLegacyPath),
      unfinishedStart: undefined,
      restartLoop: undefined,
    });
    assert.deepEqual(staleLegacyMode, { reason: "default", hardwareAcceleration: true });

    const v1Path = join(dir, "v1.json");
    writeFileSync(v1Path, JSON.stringify({ version: 1, chromium: CHROMIUM }));
    assert.equal(readGpuFailure(v1Path), undefined);

    const corruptPath = join(dir, "corrupt.json");
    writeFileSync(corruptPath, "{not-valid-json");
    assert.equal(readGpuFailure(corruptPath), undefined);

    const oddFieldsPath = join(dir, "odd-fields.json");
    writeFileSync(
      oddFieldsPath,
      JSON.stringify({ version: 2, chromium: CHROMIUM, appVersion: 123, writtenAt: "bad", platform: "other" }),
    );
    const oddParsed = readGpuFailure(oddFieldsPath);
    assert.ok(oddParsed);
    assert.equal(oddParsed.appVersion, undefined);
    assert.equal(oddParsed.platform, undefined);
    assert.equal(Number.isFinite(oddParsed.writtenAt), true);

    const serverMode = resolveLinuxGpuMode({
      platform: "linux",
      server: true,
      disableGpu: undefined,
      chromiumMajor: CHROMIUM,
      appVersion: APP_VERSION,
      now: Date.now(),
      windowPlatform: "x11",
      movedForSoftwareRendering: false,
      crash: legacyRecord,
      unfinishedStart: undefined,
      restartLoop: readGpuFailure(staleLegacyPath),
    });
    assert.deepEqual(serverMode, { reason: "server-gpu-restart-loop", hardwareAcceleration: false });
    checks.push("legacy v1/v2/corrupt gpu-crash.json records remain backward compatible");
  }
  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "darwin",
      ozonePlatform: "",
      environment: { WAYLAND_DISPLAY: "wayland-0" },
    }),
    null,
  );
  assert.equal(resolveLinuxWindowPlatform({ platform: "win32", ozonePlatform: "", environment: {} }), null);
  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "linux",
      ozonePlatform: "wayland",
      environment: { DISPLAY: ":0", XDG_SESSION_TYPE: "x11" },
    }),
    "wayland",
  );
  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "linux",
      ozonePlatform: "x11",
      environment: { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", XDG_SESSION_TYPE: "wayland" },
    }),
    "x11",
  );
  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "linux",
      ozonePlatform: "",
      environment: { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", XDG_SESSION_TYPE: "wayland" },
    }),
    "wayland",
  );
  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "linux",
      ozonePlatform: "",
      environment: { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0" },
    }),
    "wayland",
  );
  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "linux",
      ozonePlatform: "",
      environment: { WAYLAND_SOCKET: "3" },
    }),
    "wayland",
  );
  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "linux",
      ozonePlatform: "",
      environment: {
        DISPLAY: ":0",
        WAYLAND_DISPLAY: "wayland-0",
        XDG_SESSION_TYPE: "wayland",
        ELECTRON_OZONE_PLATFORM_HINT: "x11",
      },
    }),
    "wayland",
  );
  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "linux",
      ozonePlatform: "",
      environment: { DISPLAY: ":0", XDG_SESSION_TYPE: "x11" },
    }),
    "x11",
  );
  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "linux",
      ozonePlatform: "",
      environment: { DISPLAY: ":0", XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: "wayland-0" },
    }),
    "x11",
  );
  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "linux",
      ozonePlatform: "",
      environment: {
        DISPLAY: ":0",
        XDG_SESSION_TYPE: "x11",
        ELECTRON_OZONE_PLATFORM_HINT: "wayland",
      },
    }),
    "x11",
  );
  assert.equal(inWaylandSessionEnvironment({ WAYLAND_DISPLAY: "wayland-0" }), true);
  assert.equal(inWaylandSessionEnvironment({ WAYLAND_SOCKET: "4" }), true);
  assert.equal(inWaylandSessionEnvironment({ XDG_SESSION_TYPE: "wayland" }), true);
  assert.equal(inWaylandSessionEnvironment({ DISPLAY: ":0", XDG_SESSION_TYPE: "x11" }), false);

  assert.equal(isCrostiniSommelierSession({ SOMMELIER_VERSION: "0.20" }), true);
  assert.equal(isCrostiniSommelierSession({ SOMMELIER_DRM_DEVICE: "/dev/dri/renderD128" }), true);
  assert.equal(isCrostiniSommelierSession({ SOMMELIER_GLAMOR: "1" }), true);
  assert.equal(isCrostiniSommelierSession({ WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" }), false);

  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "linux",
      ozonePlatform: "",
      environment: { SOMMELIER_VERSION: "0.20", WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" },
    }),
    "wayland",
  );
  assert.equal(
    resolveLinuxWindowPlatform({
      platform: "linux",
      ozonePlatform: "",
      environment: { SOMMELIER_VERSION: "0.20", DISPLAY: ":0" },
    }),
    "x11",
  );

  assert.equal(
    shouldRestartOnXWaylandForSoftwareRendering({
      platform: "linux",
      softwareRendering: true,
      ozonePlatform: "",
      argv: ["openbot"],
      environment: { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" },
    }),
    true,
  );
  assert.equal(
    shouldRestartOnXWaylandForSoftwareRendering({
      platform: "linux",
      softwareRendering: true,
      ozonePlatform: "wayland",
      argv: ["openbot", "--ozone-platform=wayland"],
      environment: { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0", XDG_SESSION_TYPE: "wayland" },
    }),
    false,
  );
  assert.equal(
    shouldRestartOnXWaylandForSoftwareRendering({
      platform: "linux",
      softwareRendering: true,
      ozonePlatform: "x11",
      argv: ["openbot"],
      environment: { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0", XDG_SESSION_TYPE: "wayland" },
    }),
    false,
  );
  assert.equal(
    shouldRestartOnXWaylandForSoftwareRendering({
      platform: "linux",
      softwareRendering: true,
      ozonePlatform: "",
      argv: ["openbot"],
      environment: { WAYLAND_DISPLAY: "wayland-0", XDG_SESSION_TYPE: "wayland" },
    }),
    false,
  );
  assert.equal(
    shouldRestartOnXWaylandForSoftwareRendering({
      platform: "linux",
      softwareRendering: true,
      ozonePlatform: "",
      argv: ["openbot"],
      environment: { SOMMELIER_VERSION: "0.20", WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" },
    }),
    false,
  );
  assert.equal(
    shouldRestartOnXWaylandForSoftwareRendering({
      platform: "linux",
      softwareRendering: false,
      ozonePlatform: "",
      argv: ["openbot"],
      environment: { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0", XDG_SESSION_TYPE: "wayland" },
    }),
    false,
  );
  checks.push("Wayland, X11, XWayland, and Crostini/Sommelier detection cases verified");

  process.stdout.write(`PASS (${checks.length} checks):\n${checks.map((line) => `- ${line}`).join("\n")}\n`);
} catch (error) {
  exitCode = 1;
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
} finally {
  await rm(root, { recursive: true, force: true });
  app.exit(exitCode);
}
