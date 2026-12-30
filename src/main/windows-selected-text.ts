import { execFile, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { win32 } from "node:path";
import { performance } from "node:perf_hooks";
import { createInterface, type Interface } from "node:readline";
import { promisify } from "node:util";
import { SELECTION_SPEECH_LIMIT } from "@openbot/contracts/ipc";
import type { Screen } from "electron";
import type * as Koffi from "koffi";
import type { SelectionAnchor } from "./selected-text";

const execute = promisify(execFile);
const requireModule = createRequire(import.meta.url);
const ANCHOR_LINE = /^[.\d-]+(?:,-?\d+){4}$/u;
const POLL_INTERVAL_MS = 200;
const ACTIVE_RECHECK_TICKS = 10;
const ACTIVE_DIRTY_MAX_TICKS = 3;
const MAX_WORKER_CHECKS = 200;
const MAX_WORKER_LIFETIME_MS = 10 * 60_000;
const WORKER_IDLE_TIMEOUT_MS = 60_000;
const WORKER_STOP_GRACE_MS = 2_000;
const CHECK_TIMEOUT_MS = 10_000;
const CRASH_BACKOFF_BASE_MS = 1_000;
const CRASH_BACKOFF_MAX_MS = 30_000;
const MAX_CONSECUTIVE_CRASHES = 5;
const PS_GC_INTERVAL = 50;

const UI_AUTOMATION = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$textPattern = [System.Windows.Automation.TextPattern]::Pattern
$rangeStart = [System.Windows.Automation.Text.TextPatternRangeEndpoint]::Start
$rangeEnd = [System.Windows.Automation.Text.TextPatternRangeEndpoint]::End
function Get-Anchor($element, $ranges) {
  foreach ($range in $ranges) {
    if ($range.CompareEndpoints($rangeStart, $range, $rangeEnd) -eq 0) { continue }
    $identity = $element.GetRuntimeId() -join '.'
    $rects = $range.GetBoundingRectangles()
    if (!$rects -or !$rects.Count) { return "$identity,0,0,0,0" }
    $rect = $rects[-1]
    return ($identity, [int]$rect.X, [int]$rect.Y, [int]$rect.Width, [int]$rect.Height) -join ','
  }
  return ''
}
`;

const WATCH_SELECTION = `${UI_AUTOMATION}
$checks = 0
while ($null -ne [Console]::ReadLine()) {
  $key = ''
  $focused = $null
  $pattern = $null
  $ranges = $null
  try {
    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($focused -and !$focused.Current.IsPassword) {
      if ($focused.TryGetCurrentPattern($textPattern, [ref]$pattern) -and $pattern) {
        $ranges = $pattern.GetSelection()
        if ($ranges) { $key = Get-Anchor $focused $ranges }
      }
    }
  } catch {
    $key = ''
  } finally {
    $focused = $null
    $pattern = $null
    $ranges = $null
    $Error.Clear()
    $checks++
    if (($checks % ${PS_GC_INTERVAL}) -eq 0) {
      [GC]::Collect()
      [GC]::WaitForPendingFinalizers()
    }
  }
  [Console]::WriteLine([string]$key)
}
`;

const READ_SELECTION = `${UI_AUTOMATION}
$focused = [System.Windows.Automation.AutomationElement]::FocusedElement
if (!$focused -or $focused.Current.IsPassword) { exit 0 }
$pattern = $null
if (!$focused.TryGetCurrentPattern($textPattern, [ref]$pattern) -or !$pattern) { exit 0 }
$ranges = $pattern.GetSelection()
if (!$ranges) { exit 0 }
if ($env:OPENBOT_SELECTION_ANCHOR -and (Get-Anchor $focused $ranges) -ne $env:OPENBOT_SELECTION_ANCHOR) { exit 0 }
$remaining = ${SELECTION_SPEECH_LIMIT + 1}
$separator = ''
foreach ($range in $ranges) {
  $text = $range.GetText($remaining)
  if (!$text) { continue }
  [Console]::Write($separator + $text)
  $remaining -= $text.Length + $separator.Length
  $separator = [string][char]10
  if ($remaining -le 0) { break }
}
`;

export interface WindowsUserApi {
  foreground: () => number | bigint;
  input: (buffer: Buffer) => number;
  button: (key: number) => number;
}

export interface WindowsWatchChild {
  stdin: NodeJS.WritableStream & { destroyed?: boolean };
  stdout: NodeJS.ReadableStream;
  exitCode: number | null;
  killed: boolean;
  kill: () => boolean;
  once(event: "error", listener: (error: Error) => void): this;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
}

export interface WindowsSelectionReadRuntime {
  api?: () => WindowsUserApi;
  powershellPath?: () => string;
  exec?: (
    file: string,
    args: readonly string[],
    options: {
      signal: AbortSignal;
      windowsHide: boolean;
      encoding: "utf8";
      env: NodeJS.ProcessEnv;
      maxBuffer: number;
    },
  ) => Promise<{ stdout: string }>;
}

export interface WindowsSelectionWatchRuntime {
  api?: () => WindowsUserApi;
  powershellPath?: () => string;
  spawnWorker?: (
    command: string,
    args: readonly string[],
    options: { windowsHide: true; stdio: ["pipe", "pipe", "ignore"] },
  ) => WindowsWatchChild;
  now?: () => number;
  pollIntervalMs?: number;
  activeRecheckTicks?: number;
  activeDirtyMaxTicks?: number;
  maxWorkerChecks?: number;
  maxWorkerLifetimeMs?: number;
  idleTimeoutMs?: number;
  workerStopGraceMs?: number;
  checkTimeoutMs?: number;
  crashBackoffBaseMs?: number;
  crashBackoffMaxMs?: number;
  maxConsecutiveCrashes?: number;
}

interface WorkerInstance {
  process: WindowsWatchChild;
  lines: Interface;
  startedAt: number;
  checks: number;
  intentionalStop: boolean;
  handledFailure: boolean;
  killTimer: ReturnType<typeof setTimeout> | null;
}

function powershell(): string {
  const root = process.env.SystemRoot || process.env.windir;
  if (!root || !/^[a-zA-Z]:[\\/]/u.test(root)) throw new Error("Windows system directory unavailable.");
  return win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

function powershellArgs(command: string): string[] {
  return ["-NoProfile", "-NonInteractive", "-MTA", "-Command", command];
}

export function createCachedWindowApi(load: () => WindowsUserApi): () => WindowsUserApi {
  let cached: WindowsUserApi | undefined;
  return () => {
    cached ??= load();
    return cached;
  };
}

function loadWindowApi(): WindowsUserApi {
  const koffi: typeof Koffi = requireModule("koffi");
  const user = koffi.load("user32.dll");
  const foreground = user.func("intptr_t __stdcall GetForegroundWindow()");
  const input = user.func("int __stdcall GetLastInputInfo(void *)");
  const button = user.func("int16_t __stdcall GetAsyncKeyState(int)");
  return {
    foreground: () => foreground(),
    input: (buffer) => input(buffer),
    button: (key) => button(key),
  };
}

const windowApi = createCachedWindowApi(loadWindowApi);

export async function windowsSelectedText(
  signal: AbortSignal,
  expected?: string,
  runtime?: WindowsSelectionReadRuntime,
): Promise<string> {
  const { foreground } = (runtime?.api ?? windowApi)();
  const window = foreground();
  if (!window || (expected && !expected.startsWith(`${window}:`))) return "";
  const exec = runtime?.exec ?? execute;
  const resolvePowershell = runtime?.powershellPath ?? powershell;
  const { stdout } = await exec(resolvePowershell(), powershellArgs(READ_SELECTION), {
    signal,
    windowsHide: true,
    encoding: "utf8",
    env: { ...process.env, OPENBOT_SELECTION_ANCHOR: expected?.split(":")[1] ?? "" },
    maxBuffer: 4 * (SELECTION_SPEECH_LIMIT + 1),
  });
  return foreground() === window ? stdout : "";
}

export function watchWindowsSelection(
  screen: Pick<Screen, "screenToDipRect">,
  changed: (anchor: SelectionAnchor | null) => void,
  runtime?: WindowsSelectionWatchRuntime,
): () => void {
  const { foreground, input, button } = (runtime?.api ?? windowApi)();
  const executable = (runtime?.powershellPath ?? powershell)();
  const spawnProcess: NonNullable<WindowsSelectionWatchRuntime["spawnWorker"]> =
    runtime?.spawnWorker ?? ((command, args, options) => spawn(command, args, options));
  const now = runtime?.now ?? (() => performance.now());
  const pollIntervalMs = runtime?.pollIntervalMs ?? POLL_INTERVAL_MS;
  const activeRecheckTicks = runtime?.activeRecheckTicks ?? ACTIVE_RECHECK_TICKS;
  const activeDirtyMaxTicks = runtime?.activeDirtyMaxTicks ?? ACTIVE_DIRTY_MAX_TICKS;
  const maxWorkerChecks = runtime?.maxWorkerChecks ?? MAX_WORKER_CHECKS;
  const maxWorkerLifetimeMs = runtime?.maxWorkerLifetimeMs ?? MAX_WORKER_LIFETIME_MS;
  const idleTimeoutMs = runtime?.idleTimeoutMs ?? WORKER_IDLE_TIMEOUT_MS;
  const workerStopGraceMs = runtime?.workerStopGraceMs ?? WORKER_STOP_GRACE_MS;
  const checkTimeoutMs = runtime?.checkTimeoutMs ?? CHECK_TIMEOUT_MS;
  const crashBackoffBaseMs = runtime?.crashBackoffBaseMs ?? CRASH_BACKOFF_BASE_MS;
  const crashBackoffMaxMs = runtime?.crashBackoffMaxMs ?? CRASH_BACKOFF_MAX_MS;
  const maxConsecutiveCrashes = runtime?.maxConsecutiveCrashes ?? MAX_CONSECUTIVE_CRASHES;

  const lastInput = Buffer.alloc(8);
  lastInput.writeUInt32LE(8, 0);
  const retiring = new Set<WorkerInstance>();
  let worker: WorkerInstance | null = null;
  let pending = false;
  let pendingSince = 0;
  let closed = false;
  let visible = false;
  let target = "";
  let checkTarget = "";
  let stamp = -1;
  let dragging = false;
  let dirty = false;
  let settled = 0;
  let activeDirtyTicks = 0;
  let lastCheckAt = 0;
  let consecutiveCrashes = 0;
  let nextSpawnAllowedAt = 0;

  function clearKillTimer(instance: WorkerInstance): void {
    if (instance.killTimer !== null) {
      clearTimeout(instance.killTimer);
      instance.killTimer = null;
    }
  }

  function retireWorker(instance: WorkerInstance, immediateKill = false): void {
    if (instance.intentionalStop) {
      if (immediateKill) {
        clearKillTimer(instance);
        retiring.delete(instance);
        if (instance.process.exitCode === null && !instance.process.killed) instance.process.kill();
      }
      return;
    }
    instance.intentionalStop = true;
    if (worker === instance) {
      worker = null;
      pending = false;
    }
    instance.lines.close();
    if (!instance.process.stdin.destroyed) instance.process.stdin.end();
    if (instance.process.exitCode !== null || instance.process.killed) {
      clearKillTimer(instance);
      retiring.delete(instance);
      return;
    }
    if (immediateKill) {
      clearKillTimer(instance);
      retiring.delete(instance);
      instance.process.kill();
      return;
    }
    retiring.add(instance);
    instance.killTimer = setTimeout(() => {
      instance.killTimer = null;
      retiring.delete(instance);
      if (instance.process.exitCode === null && !instance.process.killed) instance.process.kill();
    }, workerStopGraceMs);
    instance.killTimer.unref?.();
  }

  function recordCrash(retryAfterBackoff: boolean): void {
    if (closed) return;
    consecutiveCrashes++;
    if (consecutiveCrashes >= maxConsecutiveCrashes) {
      close();
      return;
    }
    if (visible) {
      visible = false;
      changed(null);
    }
    const delay = Math.min(crashBackoffBaseMs * 2 ** (consecutiveCrashes - 1), crashBackoffMaxMs);
    nextSpawnAllowedAt = now() + delay;
    if (retryAfterBackoff) dirty = true;
  }

  function handleWorkerFailure(instance: WorkerInstance): void {
    clearKillTimer(instance);
    retiring.delete(instance);
    if (instance.intentionalStop || instance.handledFailure) return;
    instance.handledFailure = true;
    const wasActive = worker === instance;
    const wasPending = wasActive && pending;
    if (wasActive) {
      worker = null;
      pending = false;
    }
    instance.lines.close();
    if (!instance.process.stdin.destroyed) instance.process.stdin.end();
    if (instance.process.exitCode === null && !instance.process.killed) instance.process.kill();
    if (wasActive) recordCrash(wasPending || visible);
  }

  function spawnWorkerInstance(): WorkerInstance | null {
    if (closed || now() < nextSpawnAllowedAt) return null;
    let child: WindowsWatchChild;
    try {
      child = spawnProcess(executable, powershellArgs(WATCH_SELECTION), {
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
      });
    } catch {
      recordCrash(true);
      return null;
    }
    const lines = createInterface({ input: child.stdout });
    const instance: WorkerInstance = {
      process: child,
      lines,
      startedAt: now(),
      checks: 0,
      intentionalStop: false,
      handledFailure: false,
      killTimer: null,
    };
    lines.on("line", (line) => {
      if (closed || worker !== instance || instance.intentionalStop || !pending) return;
      pending = false;
      instance.checks++;
      lastCheckAt = now();
      consecutiveCrashes = 0;
      if (dragging || button(1) < 0) {
        dragging = true;
        dirty = true;
        settled = 0;
        activeDirtyTicks = 0;
      } else if (String(foreground()) !== checkTarget || !ANCHOR_LINE.test(line)) {
        visible = false;
        activeDirtyTicks = 0;
        changed(null);
      } else {
        const [, x, y, width, height] = line.split(",").map(Number);
        const bounds =
          width && height && x !== undefined && y !== undefined
            ? screen.screenToDipRect(null, { x, y, width, height })
            : null;
        visible = true;
        activeDirtyTicks = 0;
        changed({ key: `${checkTarget}:${line}`, bounds });
      }
      if (
        !closed &&
        worker === instance &&
        (instance.checks >= maxWorkerChecks || now() - instance.startedAt >= maxWorkerLifetimeMs)
      ) {
        retireWorker(instance);
      }
    });
    lines.on("error", () => handleWorkerFailure(instance));
    child.once("error", () => handleWorkerFailure(instance));
    child.once("exit", () => handleWorkerFailure(instance));
    child.stdin.on("error", () => handleWorkerFailure(instance));
    child.stdout.on("error", () => handleWorkerFailure(instance));
    worker = instance;
    return instance;
  }

  function sendCheck(window: string): boolean {
    if (closed) return false;
    if (worker && (worker.checks >= maxWorkerChecks || now() - worker.startedAt >= maxWorkerLifetimeMs)) {
      retireWorker(worker);
    }
    const active = worker ?? spawnWorkerInstance();
    if (!active) return false;
    checkTarget = window;
    pending = true;
    pendingSince = now();
    lastCheckAt = pendingSince;
    try {
      active.process.stdin.write("check\n");
    } catch {
      handleWorkerFailure(active);
      return false;
    }
    return !active.handledFailure;
  }

  function tick(): void {
    if (closed) return;
    const currentTime = now();
    if (pending) {
      if (worker && currentTime - pendingSince >= checkTimeoutMs) {
        handleWorkerFailure(worker);
      } else if (button(1) < 0) {
        dragging = true;
        dirty = true;
        settled = 0;
        activeDirtyTicks = 0;
      }
      return;
    }
    if (worker && !visible && currentTime - lastCheckAt >= idleTimeoutMs) {
      retireWorker(worker);
    }
    if (button(1) < 0) {
      dragging = true;
      dirty = true;
      settled = 0;
      activeDirtyTicks = 0;
      return;
    }
    if (!input(lastInput)) return;
    const window = String(foreground());
    const time = lastInput.readUInt32LE(4);
    if (visible && target !== window) {
      visible = false;
      activeDirtyTicks = 0;
      changed(null);
    }
    const inputChanged = stamp !== time || target !== window;
    if (dragging) {
      dragging = false;
      stamp = time;
      target = window;
      settled = 1;
      activeDirtyTicks = 0;
      dirty = !sendCheck(window);
      return;
    }
    if (inputChanged) {
      stamp = time;
      target = window;
      settled = 0;
      dirty = true;
      if (visible) {
        activeDirtyTicks++;
        if (activeDirtyTicks >= activeDirtyMaxTicks) {
          activeDirtyTicks = 0;
          dirty = !sendCheck(window);
        }
      } else {
        activeDirtyTicks = 0;
      }
      return;
    }
    settled++;
    activeDirtyTicks = 0;
    if (dirty) {
      if (sendCheck(window)) dirty = false;
      return;
    }
    if (visible && settled % activeRecheckTicks === 0) {
      sendCheck(window);
    }
  }

  function close(): void {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    if (worker) retireWorker(worker, true);
    for (const old of [...retiring]) retireWorker(old, true);
    visible = false;
    changed(null);
  }

  const timer = setInterval(tick, pollIntervalMs);
  return close;
}
