import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Schema } from "effect";
import { buildDesktopProbe, reportDesktopProbe, startDesktopProbe, until } from "./desktop-probe";
import { type LinuxProcess, linuxProcessTree, readLinuxProcess } from "./linux-process-tree";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "windows-gpu-recovery-e2e");
const SOFTWARE_SESSION_ARGUMENT = "--openbot-software-rendering-session";

if (process.platform !== "linux") {
  process.stdout.write("SKIP: the script finds GPU processes through /proc\n");
  process.exit(0);
}

const ReadyLine = Schema.Struct({
  pid: Schema.Number,
  softwareSession: Schema.Boolean,
  softwareMarkerLeft: Schema.Boolean,
  hardwareAccelerationEnabled: Schema.Boolean,
  useGpuAtStart: Schema.Boolean,
  crashLimitOff: Schema.Boolean,
  webglRenderer: Schema.NullOr(Schema.String),
});
type ReadyLine = typeof ReadyLine.Type;
const decodeReady = Schema.decodeUnknownSync(ReadyLine);
type Probe = ReturnType<typeof startDesktopProbe>;

interface Launch {
  child: ChildProcess;
  ready: ReadyLine;
  exited: Promise<number | null>;
  restartFile: string;
  restartNowFile: string;
  sessionEndFile: string;
}

interface Step {
  step: string;
  ready: ReadyLine;
  gpuProcessExits: number;
  exitCode?: number | null;
  relaunchArguments?: string[];
}

await mkdir(OUT, { recursive: true });
const root = await mkdtemp(join(tmpdir(), "openbot-windows-gpu-"));
const bundle = join(root, "windows-gpu-recovery-electron.mjs");
const steps: Step[] = [];
const active = new Set<Probe>();
let launchCount = 0;
let passed = false;
let error: string | undefined;

try {
  buildDesktopProbe("windows-gpu-recovery", bundle);

  let launch = await start(["--without-recovery"]);
  assert.equal(launch.ready.crashLimitOff, false);
  const control = await stopGpuUntilExit(launch, 40);
  assert.notEqual(control.exitCode, 0, "without the guard, Chromium ends the app after repeated GPU process exits");
  steps.push({ step: "without the guard", ready: launch.ready, ...control });

  launch = await start();
  assert.equal(launch.ready.crashLimitOff, true);
  assert.equal(launch.ready.softwareSession, false);
  assert.equal(launch.ready.useGpuAtStart, true);
  let gpuProcess = await until(() => findGpu(launch), "a GPU process");
  for (let exit = 0; exit < 5; exit += 1) gpuProcess = await stopGpuProcess(launch, gpuProcess);
  assert.equal(existsSync(launch.restartFile), false, "5 GPU process exits do not ask for a restart");
  gpuProcess = await stopGpuProcess(launch, gpuProcess);
  const restart = JSON.parse(
    readFileSync(await until(() => existsSync(launch.restartFile) && launch.restartFile, "a restart request"), "utf8"),
  );
  assert.deepEqual(restart.relaunchArguments, [SOFTWARE_SESSION_ARGUMENT]);
  for (let exit = 0; exit < 8; exit += 1) gpuProcess = await stopGpuProcess(launch, gpuProcess);
  assert.equal(existsSync(launch.restartNowFile), false, "the restart waits for idle while the loop is short");
  steps.push({
    step: "GPU process exits on the GPU ask for a restart when idle",
    ready: launch.ready,
    gpuProcessExits: 14,
    relaunchArguments: restart.relaunchArguments,
  });
  const continued = await stopGpuUntilExit(launch, 40);
  assert.equal(continued.exitCode, 0, "a loop that continues after the request restarts through a clean quit");
  const restartNow = JSON.parse(readFileSync(launch.restartNowFile, "utf8"));
  assert.deepEqual(restartNow.relaunchArguments, [SOFTWARE_SESSION_ARGUMENT]);
  steps.push({
    step: "a GPU process loop that continues restarts on the CPU at once",
    ready: launch.ready,
    ...continued,
    relaunchArguments: restartNow.relaunchArguments,
  });

  launch = await start();
  launch.child.stdin?.write("session-end\n");
  await until(() => existsSync(launch.sessionEndFile), "the session end reaches the app");
  gpuProcess = await until(() => findGpu(launch), "a GPU process");
  for (let exit = 0; exit < 12; exit += 1) gpuProcess = await stopGpuProcess(launch, gpuProcess);
  assert.equal(existsSync(launch.restartFile), false, "GPU process exits during a session end do not count");
  assert.equal(existsSync(launch.restartNowFile), false, "GPU process exits during a session end do not count");
  steps.push({ step: "GPU process exits during a Windows session end", ready: launch.ready, gpuProcessExits: 12 });
  await quit(launch);

  launch = await start([SOFTWARE_SESSION_ARGUMENT]);
  assert.equal(launch.ready.softwareSession, true);
  assert.equal(launch.ready.useGpuAtStart, true, "a CPU run after GPU failures keeps the saved choice");
  assert.equal(launch.ready.softwareMarkerLeft, false, "the marker does not stay for a later relaunch");
  assert.equal(launch.ready.hardwareAccelerationEnabled, false);
  assert.notEqual(launch.ready.webglRenderer, null, "the agents' browser keeps WebGL on the CPU");
  const loop = await stopGpuUntilExit(launch, 40);
  assert.equal(loop.exitCode, 0, "a GPU process restart loop on the CPU ends with a clean quit");
  assert.equal(existsSync(launch.restartFile), false, "a CPU session does not ask for another restart");
  steps.push({ step: "GPU process restart loop on the CPU", ready: launch.ready, ...loop });

  launch = await start([], false);
  assert.equal(launch.ready.softwareSession, false);
  assert.equal(launch.ready.useGpuAtStart, false, "the switch in Settings turns the GPU off");
  assert.equal(launch.ready.hardwareAccelerationEnabled, false);
  assert.notEqual(launch.ready.webglRenderer, null, "the agents' browser keeps WebGL on the CPU");
  const settingsLoop = await stopGpuUntilExit(launch, 40);
  assert.equal(settingsLoop.exitCode, 0, "a GPU process restart loop with the GPU off ends with a clean quit");
  assert.equal(existsSync(launch.restartFile), false, "a run with the GPU off does not ask for a restart");
  steps.push({ step: "the GPU is turned off in Settings", ready: launch.ready, ...settingsLoop });

  launch = await start([], true);
  assert.equal(launch.ready.useGpuAtStart, true, "the switch on keeps the GPU");
  steps.push({ step: "the GPU is on in Settings", ready: launch.ready, gpuProcessExits: 0 });
  await quit(launch);
  passed = true;
} catch (cause) {
  error = cause instanceof Error ? cause.message : String(cause);
} finally {
  for (const probe of active) await stopProbe(probe);
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await reportDesktopProbe(OUT, { passed, steps, error });
}

async function start(extraArguments: string[] = [], savedUseGpu?: boolean): Promise<Launch> {
  launchCount += 1;
  const userData = join(root, `user-data-${launchCount}`);
  if (savedUseGpu !== undefined) {
    await mkdir(userData, { recursive: true });
    await writeFile(
      join(userData, "openbot-app-behavior-preference-v1.json"),
      JSON.stringify({ version: 1, useGpu: savedUseGpu }),
    );
  }
  const readyFile = join(root, `ready-${launchCount}.json`);
  const restartFile = join(root, `restart-${launchCount}.json`);
  const restartNowFile = join(root, `restart-now-${launchCount}.json`);
  const sessionEndFile = join(root, `session-end-${launchCount}`);
  const probe = startDesktopProbe({
    bundle,
    userData,
    readyFile,
    log: join(OUT, `electron-${launchCount}.log`),
    switches: [
      `--restart-file=${restartFile}`,
      `--restart-now-file=${restartNowFile}`,
      `--session-end-file=${sessionEndFile}`,
      ...extraArguments,
    ],
  });
  active.add(probe);
  const exited = probe.exited.then(({ code }) => {
    active.delete(probe);
    return code;
  });
  const ready = await probe.ready(decodeReady);
  assert.equal(ready.pid, probe.child.pid, "the ready file identifies the Electron process");
  return { child: probe.child, ready, exited, restartFile, restartNowFile, sessionEndFile };
}

async function stopGpuUntilExit(
  launch: Launch,
  maximum: number,
): Promise<{ gpuProcessExits: number; exitCode: number | null }> {
  let running = true;
  void launch.exited.then(() => {
    running = false;
  });
  let gpuProcess = await until(() => findGpu(launch), "a GPU process");
  let exits = 0;
  while (running) {
    assert.ok(exits < maximum, `the app still runs after ${maximum} GPU process exits`);
    stopGpu(launch, gpuProcess);
    exits += 1;
    const previous = gpuProcess;
    const next = await until(() => !running || findGpu(launch, previous), "a new GPU process or the exit");
    if (next !== true) gpuProcess = next;
  }
  return { gpuProcessExits: exits, exitCode: await launch.exited };
}

async function stopGpuProcess(launch: Launch, gpuProcess: LinuxProcess): Promise<LinuxProcess> {
  stopGpu(launch, gpuProcess);
  const next = await until(() => findGpu(launch, gpuProcess), "a new GPU process");
  assert.equal(launch.child.exitCode ?? launch.child.signalCode, null, "the app runs after a GPU process exit");
  return next;
}

function findGpu(launch: Launch, previous?: LinuxProcess): LinuxProcess | undefined {
  if (launch.child.exitCode !== null || launch.child.signalCode !== null) return;
  for (const task of linuxProcessTree(launch.ready.pid)) {
    if (task.pid === launch.ready.pid || task.pid === previous?.pid) continue;
    try {
      const command = readFileSync(`/proc/${task.pid}/cmdline`, "utf8");
      if (/(?:^|[\0 ])--type=gpu-process(?:[\0 ]|$)/u.test(command)) return task;
    } catch {}
  }
  return;
}

function stopGpu(launch: Launch, gpu: LinuxProcess): void {
  assert.equal(launch.child.exitCode ?? launch.child.signalCode, null, "Electron is still running");
  const current = readLinuxProcess(gpu.pid);
  assert.ok(
    current && current.started === gpu.started && current.parent === gpu.parent,
    "the GPU process is still the same",
  );
  process.kill(gpu.pid, "SIGKILL");
}

async function stopProbe({ child, exited }: Probe): Promise<void> {
  const pid = child.pid;
  if (!pid || child.exitCode !== null || child.signalCode !== null) return;
  const tasks = linuxProcessTree(pid);
  child.kill("SIGKILL");
  await exited;
  for (const task of tasks.reverse()) {
    if (task.pid === pid || readLinuxProcess(task.pid)?.started !== task.started) continue;
    try {
      process.kill(task.pid, "SIGKILL");
    } catch {}
  }
}

async function quit({ child, exited }: Launch): Promise<void> {
  assert.ok(child.stdin);
  child.stdin.end("quit\n");
  const code = await exited;
  assert.equal(code, 0, "Electron quits cleanly");
}
