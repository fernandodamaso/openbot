import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { Rectangle, Screen } from "electron";
import type { SelectionAnchor } from "../src/main/selected-text";
import {
  createCachedWindowApi,
  type WindowsUserApi,
  type WindowsWatchChild,
  watchWindowsSelection,
  windowsSelectedText,
} from "../src/main/windows-selected-text";

interface SpawnRecord {
  command: string;
  args: readonly string[];
  options: { windowsHide: true; stdio: ["pipe", "pipe", "ignore"] };
  child: FakeWatchChild;
  checks: number;
  ended: boolean;
  killed: boolean;
}

class FakeWatchChild extends EventEmitter implements WindowsWatchChild {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  exitCode: number | null = null;
  killed = false;
  readonly record: SpawnRecord;
  readonly #onCheck: (record: SpawnRecord) => void;
  readonly #exitOnEof: boolean;
  #buffer = "";

  constructor(
    command: string,
    args: readonly string[],
    options: { windowsHide: true; stdio: ["pipe", "pipe", "ignore"] },
    onCheck: (record: SpawnRecord) => void,
    exitOnEof = true,
  ) {
    super();
    this.#onCheck = onCheck;
    this.#exitOnEof = exitOnEof;
    this.record = { command, args, options, child: this, checks: 0, ended: false, killed: false };
    this.stdin.setEncoding("utf8");
    this.stdin.on("data", (chunk: string) => {
      this.#buffer += chunk;
      while (this.#buffer.includes("\n")) {
        const index = this.#buffer.indexOf("\n");
        const line = this.#buffer.slice(0, index);
        this.#buffer = this.#buffer.slice(index + 1);
        if (line === "check") {
          this.record.checks++;
          this.#onCheck(this.record);
        }
      }
    });
    this.stdin.on("finish", () => {
      this.record.ended = true;
      if (this.#exitOnEof && this.exitCode === null) {
        queueMicrotask(() => this.terminate(0));
      }
    });
  }

  respond(line: string): void {
    if (this.exitCode !== null) return;
    this.stdout.write(`${line}\n`);
  }

  terminate(code: number | null, signal: NodeJS.Signals | null = null): void {
    if (this.exitCode !== null) return;
    this.exitCode = code ?? 1;
    this.stdout.end();
    this.emit("exit", code, signal);
  }

  kill(): boolean {
    if (this.killed) return false;
    this.killed = true;
    this.record.killed = true;
    if (this.exitCode === null) {
      queueMicrotask(() => this.terminate(null, "SIGTERM"));
    }
    return true;
  }
}

const fakeScreen: Pick<Screen, "screenToDipRect"> = {
  screenToDipRect: (_window, rect: Rectangle) => ({
    x: Math.round(rect.x / 2),
    y: Math.round(rect.y / 2),
    width: Math.round(rect.width / 2),
    height: Math.round(rect.height / 2),
  }),
};

async function waitFor(description: string, check: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

function createFakeInputState() {
  let hwnd = 1001;
  let lastInputTime = 100;
  let leftButtonDown = false;
  let inputAvailable = true;
  const api: WindowsUserApi = {
    foreground: () => hwnd,
    input: (buffer: Buffer) => {
      if (!inputAvailable) return 0;
      assert.equal(buffer.readUInt32LE(0), 8, "LASTINPUTINFO cbSize is initialized to 8.");
      buffer.writeUInt32LE(lastInputTime >>> 0, 4);
      return 1;
    },
    button: (key: number) => {
      assert.equal(key, 1, "GetAsyncKeyState queries VK_LBUTTON (1).");
      return leftButtonDown ? -32768 : 0;
    },
  };
  return {
    api,
    setWindow(next: number) {
      hwnd = next;
    },
    bumpInput(delta = 10) {
      lastInputTime += delta;
    },
    setButtonDown(down: boolean) {
      leftButtonDown = down;
    },
    setInputAvailable(available: boolean) {
      inputAvailable = available;
    },
  };
}

function assertPowerShellScriptHardening(script: string, kind: "watch" | "read"): void {
  assert.ok(!script.includes("pscustomobject"), `${kind} script does not allocate pscustomobject.`);
  if (kind === "watch") {
    assert.ok(script.includes("finally {"), "watch script cleans references in finally.");
    assert.ok(script.includes("$focused = $null"), "watch script nulls $focused.");
    assert.ok(script.includes("$pattern = $null"), "watch script nulls $pattern.");
    assert.ok(script.includes("$ranges = $null"), "watch script nulls $ranges.");
    assert.ok(script.includes("$Error.Clear()"), "watch script clears $Error.");
    assert.ok(script.includes("[GC]::Collect()"), "watch script runs periodic GC.");
    assert.ok(script.includes("[GC]::WaitForPendingFinalizers()"), "watch script waits for pending finalizers.");
  }
}

async function testWindowApiCaching(): Promise<void> {
  let loadCalls = 0;
  let shouldFail = true;
  const stub: WindowsUserApi = {
    foreground: () => 42,
    input: () => 1,
    button: () => 0,
  };
  const cached = createCachedWindowApi(() => {
    loadCalls++;
    if (shouldFail) throw new Error("user32 load failed");
    return stub;
  });
  assert.throws(() => cached(), /user32 load failed/u);
  shouldFail = false;
  assert.equal(cached(), stub);
  assert.equal(cached(), stub);
  assert.equal(cached(), stub);
  assert.equal(loadCalls, 2, "windowApi retries after failure and then caches once.");
}

async function testWindowsSelectedText(): Promise<void> {
  const inputState = createFakeInputState();
  const calls: { file: string; args: readonly string[]; anchor: string | undefined }[] = [];
  let apiReads = 0;
  const api = createCachedWindowApi(() => {
    apiReads++;
    return inputState.api;
  });
  const controller = new AbortController();

  const text = await windowsSelectedText(controller.signal, "1001:42.7,10,20,100,20", {
    api,
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    exec: async (file, args, options) => {
      calls.push({ file, args, anchor: options.env.OPENBOT_SELECTION_ANCHOR });
      return { stdout: "selected text" };
    },
  });
  assert.equal(text, "selected text");
  assert.equal(calls.length, 1);
  assert.ok(calls[0]?.args.includes("-MTA"), "windowsSelectedText passes -MTA to powershell.exe.");
  assert.equal(calls[0]?.anchor, "42.7,10,20,100,20");
  assertPowerShellScriptHardening(calls[0]?.args.at(-1) ?? "", "read");

  const wrongWindow = await windowsSelectedText(controller.signal, "9999:42.7,10,20,100,20", {
    api,
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    exec: async () => {
      throw new Error("exec must not run when expected window does not match.");
    },
  });
  assert.equal(wrongWindow, "");

  const focusChanged = await windowsSelectedText(controller.signal, "1001:42.7,10,20,100,20", {
    api,
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    exec: async () => {
      inputState.setWindow(2002);
      return { stdout: "stale text" };
    },
  });
  assert.equal(focusChanged, "");
  assert.equal(apiReads, 1, "windowsSelectedText reuses cached windowApi across calls.");
}

async function testDebounceMouseMovesAndButtonRelease(): Promise<{
  mouseMoveTicks: number;
  checksDuringMoves: number;
  checksAfterSettle: number;
}> {
  const inputState = createFakeInputState();
  const spawns: SpawnRecord[] = [];
  const anchors: (SelectionAnchor | null)[] = [];
  let nextResponse = "";
  const nowMs = 1_000;
  let tickNumber = 0;
  let buttonPolls = 0;

  const stop = watchWindowsSelection(fakeScreen, (anchor) => anchors.push(anchor), {
    api: () => ({
      foreground: () => inputState.api.foreground(),
      input: (buffer) => {
        tickNumber++;
        if (tickNumber <= 50) inputState.bumpInput(20);
        return inputState.api.input(buffer);
      },
      button: (key) => {
        buttonPolls++;
        return inputState.api.button(key);
      },
    }),
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    now: () => nowMs,
    pollIntervalMs: 8,
    activeRecheckTicks: 5,
    spawnWorker: (command, args, options) => {
      const child = new FakeWatchChild(command, args, options, (record) => {
        record.child.respond(nextResponse);
      });
      spawns.push(child.record);
      return child;
    },
  });

  try {
    await waitFor("50 continuous mouse-move ticks", () => tickNumber >= 50);
    const checksDuringMoves = spawns.reduce((sum, item) => sum + item.checks, 0);
    assert.equal(checksDuringMoves, 0, "Continuous mouse movement triggers zero UIA checks.");

    await waitFor("single settled check after movement stops", () => spawns.length === 1 && spawns[0]?.checks === 1);
    const settledRecord = spawns[0];
    assert.ok(settledRecord);
    assert.ok(settledRecord.args.includes("-MTA"), "watchWindowsSelection passes -MTA to powershell.exe.");
    assertPowerShellScriptHardening(settledRecord.args.at(-1) ?? "", "watch");

    const tickAtSettle = tickNumber;
    await waitFor("idle ticks with no active selection", () => tickNumber >= tickAtSettle + 12);
    assert.equal(settledRecord.checks, 1, "No further checks run while idle without an active selection.");

    nextResponse = "42.9,100,200,80,24";
    inputState.setButtonDown(true);
    const pollsWhileDragging = buttonPolls;
    await waitFor("dragging ticks", () => buttonPolls >= pollsWhileDragging + 4);
    assert.equal(settledRecord.checks, 1, "No check runs while left mouse button is held down.");

    inputState.bumpInput(50);
    inputState.setButtonDown(false);
    await waitFor("immediate check on mouse button release", () =>
      anchors.some((item) => item?.key === "1001:42.9,100,200,80,24"),
    );
    const activeAnchor = anchors.at(-1);
    assert.deepEqual(activeAnchor, {
      key: "1001:42.9,100,200,80,24",
      bounds: { x: 50, y: 100, width: 40, height: 12 },
    });

    const checksAfterSelect = settledRecord.checks;
    await waitFor(
      "slow active re-check while selection stays visible",
      () => settledRecord.checks >= checksAfterSelect + 2,
    );
    return {
      mouseMoveTicks: 50,
      checksDuringMoves,
      checksAfterSettle: 1,
    };
  } finally {
    stop();
  }
}

async function testPeriodicRecycleByCheckCountAndLifetime(): Promise<void> {
  const inputState = createFakeInputState();
  const countSpawns: SpawnRecord[] = [];
  const countAnchors: (SelectionAnchor | null)[] = [];
  let nowMs = 10_000;

  const stopCount = watchWindowsSelection(fakeScreen, (anchor) => countAnchors.push(anchor), {
    api: () => inputState.api,
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    now: () => nowMs,
    pollIntervalMs: 8,
    activeRecheckTicks: 1,
    maxWorkerChecks: 3,
    maxWorkerLifetimeMs: 60_000,
    idleTimeoutMs: 60_000,
    spawnWorker: (command, args, options) => {
      const child = new FakeWatchChild(command, args, options, (record) => {
        record.child.respond("7.1,20,40,60,20");
      });
      countSpawns.push(child.record);
      return child;
    },
  });

  try {
    await waitFor(
      "worker #1 recycles after 3 checks and worker #2 spawns",
      () => countSpawns.length >= 2 && (countSpawns[1]?.checks ?? 0) >= 1,
    );
    assert.equal(countSpawns[0]?.checks, 3, "First worker stops after reaching maxWorkerChecks.");
    assert.equal(countSpawns[0]?.ended, true, "First worker closes stdin cleanly on recycle.");
    assert.equal(
      countAnchors.includes(null),
      false,
      "Intentional recycle does not close the watcher or emit a spurious null anchor.",
    );
  } finally {
    stopCount();
  }
  assert.equal(countAnchors.at(-1), null, "Explicit stop emits null.");

  const lifetimeSpawns: SpawnRecord[] = [];
  const lifetimeAnchors: (SelectionAnchor | null)[] = [];
  nowMs = 20_000;

  const stopLifetime = watchWindowsSelection(fakeScreen, (anchor) => lifetimeAnchors.push(anchor), {
    api: () => inputState.api,
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    now: () => nowMs,
    pollIntervalMs: 8,
    activeRecheckTicks: 1,
    maxWorkerChecks: 100,
    maxWorkerLifetimeMs: 60_000,
    idleTimeoutMs: 60_000,
    spawnWorker: (command, args, options) => {
      const child = new FakeWatchChild(command, args, options, (record) => {
        record.child.respond("7.2,20,40,60,20");
      });
      lifetimeSpawns.push(child.record);
      return child;
    },
  });

  try {
    await waitFor(
      "single worker handles multiple checks before lifetime expires",
      () => (lifetimeSpawns[0]?.checks ?? 0) >= 5,
    );
    assert.equal(lifetimeSpawns.length, 1, "Worker stays single while below maxWorkerLifetimeMs and maxWorkerChecks.");

    nowMs += 65_000;
    await waitFor(
      "worker recycles when maxWorkerLifetimeMs elapses",
      () => lifetimeSpawns.length === 2 && (lifetimeSpawns[1]?.checks ?? 0) >= 1,
    );
    assert.equal(lifetimeSpawns[0]?.ended, true, "Expired worker closes stdin cleanly.");
    assert.equal(
      lifetimeAnchors.includes(null),
      false,
      "Lifetime recycle keeps the watcher alive without spurious null.",
    );
  } finally {
    stopLifetime();
  }
}

async function testIdleTeardownLazyRespawnAndGraceKill(): Promise<void> {
  const inputState = createFakeInputState();
  const spawns: SpawnRecord[] = [];
  const anchors: (SelectionAnchor | null)[] = [];
  let nowMs = 50_000;
  let nextResponse = "";
  let ignoreEof = true;

  const stop = watchWindowsSelection(fakeScreen, (anchor) => anchors.push(anchor), {
    api: () => inputState.api,
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    now: () => nowMs,
    pollIntervalMs: 8,
    activeRecheckTicks: 5,
    idleTimeoutMs: 5_000,
    workerStopGraceMs: 25,
    spawnWorker: (command, args, options) => {
      const child = new FakeWatchChild(
        command,
        args,
        options,
        (record) => {
          record.child.respond(nextResponse);
        },
        !ignoreEof,
      );
      spawns.push(child.record);
      return child;
    },
  });

  try {
    await waitFor("initial empty check", () => spawns.length === 1 && spawns[0]?.checks === 1);
    nowMs += 6_000;
    await waitFor("idle worker stops and falls back to kill when EOF is ignored", () => spawns[0]?.killed === true);
    assert.equal(spawns[0]?.ended, true, "Idle teardown ends stdin before force-killing.");

    ignoreEof = false;
    nextResponse = "99.1,10,10,30,14";
    inputState.bumpInput(100);
    await waitFor(
      "lazy respawn after idle teardown",
      () => spawns.length === 2 && anchors.some((item) => item?.key === "1001:99.1,10,10,30,14"),
    );

    const checksBeforeLongActive = spawns[1]?.checks ?? 0;
    nowMs += 20_000;
    await waitFor(
      "active selection keeps worker alive past idleTimeoutMs",
      () => (spawns[1]?.checks ?? 0) > checksBeforeLongActive,
    );
    assert.equal(spawns[1]?.ended, false, "Active selection prevents idle teardown.");
  } finally {
    stop();
  }
}

async function testUnexpectedExitRecoveryAndHungCheckTimeout(): Promise<void> {
  const inputState = createFakeInputState();
  const spawns: SpawnRecord[] = [];
  const anchors: (SelectionAnchor | null)[] = [];
  let nowMs = 100_000;
  let behavior: "crash-mid-check" | "hang" | "healthy" = "crash-mid-check";

  const stop = watchWindowsSelection(fakeScreen, (anchor) => anchors.push(anchor), {
    api: () => inputState.api,
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    now: () => nowMs,
    pollIntervalMs: 8,
    checkTimeoutMs: 1_000,
    crashBackoffBaseMs: 500,
    crashBackoffMaxMs: 4_000,
    maxConsecutiveCrashes: 4,
    spawnWorker: (command, args, options) => {
      const child = new FakeWatchChild(command, args, options, (record) => {
        if (behavior === "crash-mid-check") {
          record.child.terminate(1);
          return;
        }
        if (behavior === "hang") {
          return;
        }
        record.child.respond("5.5,40,60,120,30");
      });
      spawns.push(child.record);
      return child;
    },
  });

  try {
    await waitFor("worker #1 crashes mid-check", () => spawns.length === 1 && spawns[0]?.child.exitCode === 1);

    nowMs += 200;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(spawns.length, 1, "Backoff delays respawn after unexpected exit.");

    behavior = "hang";
    nowMs += 400;
    await waitFor("worker #2 spawns after backoff", () => spawns.length === 2 && spawns[1]?.checks === 1);
    nowMs += 1_500;
    await waitFor("hung worker #2 is terminated by checkTimeoutMs", () => spawns[1]?.killed === true);

    behavior = "healthy";
    nowMs += 1_200;
    await waitFor(
      "worker #3 recovers and reports selection",
      () => spawns.length === 3 && anchors.some((item) => item?.key === "1001:5.5,40,60,120,30"),
    );

    spawns[2]?.child.terminate(1);
    await waitFor("worker #3 unexpected crash clears stale popup", () => anchors.at(-1) === null);

    nowMs += 600;
    await waitFor(
      "worker #4 recovers after crash counter reset",
      () => spawns.length === 4 && anchors.at(-1)?.key === "1001:5.5,40,60,120,30",
    );
  } finally {
    stop();
  }
}

async function testCrashLoopCapAndStopIdempotence(): Promise<void> {
  const inputState = createFakeInputState();
  const spawnTimes: number[] = [];
  const anchors: (SelectionAnchor | null)[] = [];
  let nowMs = 200_000;

  const stop = watchWindowsSelection(fakeScreen, (anchor) => anchors.push(anchor), {
    api: () => inputState.api,
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    now: () => nowMs,
    pollIntervalMs: 8,
    crashBackoffBaseMs: 500,
    crashBackoffMaxMs: 2_000,
    maxConsecutiveCrashes: 3,
    spawnWorker: (command, args, options) => {
      spawnTimes.push(nowMs);
      if (spawnTimes.length === 1) throw new Error("spawn ENOENT");
      const child = new FakeWatchChild(command, args, options, (record) => {
        record.child.terminate(1);
      });
      return child;
    },
  });

  await waitFor("first broken spawn attempt", () => spawnTimes.length === 1);
  nowMs += 500;
  await waitFor("second broken spawn attempt after 500ms backoff", () => spawnTimes.length === 2);
  nowMs += 500;
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(spawnTimes.length, 2, "Exponential backoff requires 1000ms before third attempt.");
  nowMs += 500;
  await waitFor("third broken spawn hits crash cap and closes watcher", () => spawnTimes.length === 3);

  nowMs += 10_000;
  inputState.bumpInput(100);
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(spawnTimes.length, 3, "Crash-loop cap permanently stops spawning broken workers.");
  assert.equal(anchors.filter((item) => item === null).length, 1, "Crash-loop cap closes watcher and emits null once.");

  stop();
  stop();
  assert.equal(anchors.filter((item) => item === null).length, 1, "Repeated stop() is idempotent.");
}

async function testCleanStopKillsActiveWorkerAndIgnoresLateLines(): Promise<void> {
  const inputState = createFakeInputState();
  const spawns: SpawnRecord[] = [];
  const anchors: (SelectionAnchor | null)[] = [];

  const stop = watchWindowsSelection(fakeScreen, (anchor) => anchors.push(anchor), {
    api: () => inputState.api,
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    pollIntervalMs: 8,
    spawnWorker: (command, args, options) => {
      const child = new FakeWatchChild(command, args, options, () => {}, false);
      spawns.push(child.record);
      return child;
    },
  });

  await waitFor("active pending worker", () => spawns.length === 1 && spawns[0]?.checks === 1);
  stop();
  assert.equal(spawns[0]?.child.stdin.writableEnded, true, "stop() ends worker stdin.");
  assert.equal(spawns[0]?.killed, true, "stop() kills worker immediately.");
  const countAfterStop = anchors.length;
  spawns[0]?.child.stdout.write("1.2,10,20,30,40\n");
  await waitFor("worker stdin finish", () => spawns[0]?.ended === true);
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(anchors.length, countAfterStop, "Late stdout lines after stop() are ignored.");
  stop();
  assert.equal(anchors.length, countAfterStop, "Second stop() emits nothing.");
}

async function testWindowSwitchAndContinuousInputDismissal(): Promise<void> {
  const inputState = createFakeInputState();
  const spawns: SpawnRecord[] = [];
  const anchors: (SelectionAnchor | null)[] = [];
  let nextResponse = "33.1,20,30,100,20";
  let keepMoving = false;
  let moveTicks = 0;

  const stop = watchWindowsSelection(fakeScreen, (anchor) => anchors.push(anchor), {
    api: () => ({
      foreground: () => inputState.api.foreground(),
      input: (buffer) => {
        if (keepMoving) {
          moveTicks++;
          inputState.bumpInput(15);
        }
        return inputState.api.input(buffer);
      },
      button: (key) => inputState.api.button(key),
    }),
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    pollIntervalMs: 8,
    activeRecheckTicks: 20,
    activeDirtyMaxTicks: 3,
    spawnWorker: (command, args, options) => {
      const child = new FakeWatchChild(command, args, options, (record) => {
        record.child.respond(nextResponse);
      });
      spawns.push(child.record);
      return child;
    },
  });

  try {
    await waitFor("initial active selection", () => anchors.at(-1)?.key === "1001:33.1,20,30,100,20");
    const checksBeforeSwitch = spawns[0]?.checks ?? 0;

    keepMoving = true;
    inputState.setWindow(2002);
    await waitFor("immediate null on foreground window switch under continuous input", () => anchors.at(-1) === null);
    const ticksAfterSwitch = moveTicks;
    await waitFor("continuous movement ticks in new window", () => moveTicks >= ticksAfterSwitch + 8);
    assert.equal(
      spawns[0]?.checks,
      checksBeforeSwitch,
      "Switching foreground window emits null immediately and sends zero checks while moving in the new window.",
    );

    keepMoving = false;
    nextResponse = "33.2,40,50,120,24";
    await waitFor("active selection in new window", () => anchors.at(-1)?.key === "2002:33.2,40,50,120,24");

    const checksBeforeContinuousDismiss = spawns[0]?.checks ?? 0;
    nextResponse = "";
    moveTicks = 0;
    keepMoving = true;
    await waitFor(
      "bounded dismissal check during continuous input while visible",
      () => anchors.at(-1) === null && (spawns[0]?.checks ?? 0) === checksBeforeContinuousDismiss + 1,
    );

    const ticksAfterDismiss = moveTicks;
    await waitFor("continuous movement after dismissal", () => moveTicks >= ticksAfterDismiss + 10);
    assert.equal(
      spawns[0]?.checks,
      checksBeforeContinuousDismiss + 1,
      "Once dismissed, continuous input resumes full deferral with zero extra checks.",
    );
  } finally {
    stop();
  }
}

async function testMidDragSuppressionStrayLinesChunkingAndStdoutError(): Promise<void> {
  const inputState = createFakeInputState();
  const spawns: SpawnRecord[] = [];
  const anchors: (SelectionAnchor | null)[] = [];
  let nowMs = 300_000;
  const held: { current: SpawnRecord | null } = { current: null };
  let mode: "hold" | "chunked" | "normal" = "normal";
  let nextResponse = "";

  const stop = watchWindowsSelection(fakeScreen, (anchor) => anchors.push(anchor), {
    api: () => inputState.api,
    powershellPath: () => "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    now: () => nowMs,
    pollIntervalMs: 8,
    activeRecheckTicks: 20,
    crashBackoffBaseMs: 200,
    spawnWorker: (command, args, options) => {
      const child = new FakeWatchChild(command, args, options, (record) => {
        if (mode === "hold") {
          held.current = record;
          return;
        }
        if (mode === "chunked") {
          record.child.stdout.write("42.3,100,");
          setTimeout(() => {
            record.child.stdout.write("200,80,24\n");
          }, 12);
          return;
        }
        record.child.respond(nextResponse);
      });
      spawns.push(child.record);
      return child;
    },
  });

  try {
    await waitFor("initial empty check completes", () => spawns.length === 1 && anchors.length === 1);
    assert.equal(anchors[0], null);

    spawns[0]?.child.stdout.write("9.9,1,2,3,4\n");
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(anchors.length, 1, "Unexpected stdout line while idle (!pending) is ignored.");

    mode = "hold";
    inputState.bumpInput(10);
    await waitFor("in-flight check waiting for response", () => held.current !== null);
    inputState.setButtonDown(true);
    held.current?.child.respond("1.1,10,20,30,40");
    held.current = null;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(anchors.length, 1, "In-flight check completing while button is down suppresses mid-drag popup.");

    mode = "chunked";
    inputState.bumpInput(10);
    inputState.setButtonDown(false);
    await waitFor(
      "button release triggers fresh check and reassembles chunked stdout",
      () => anchors.at(-1)?.key === "1001:42.3,100,200,80,24",
    );
    assert.deepEqual(anchors.at(-1), {
      key: "1001:42.3,100,200,80,24",
      bounds: { x: 50, y: 100, width: 40, height: 12 },
    });

    mode = "normal";
    nextResponse = "8.8,12,16,40,20";
    spawns[0]?.child.stdout.emit("error", new Error("read EIO"));
    await waitFor("stdout error clears stale popup", () => anchors.at(-1) === null);
    nowMs += 300;
    await waitFor(
      "watcher recovers after stdout error",
      () => spawns.length === 2 && anchors.at(-1)?.key === "1001:8.8,12,16,40,20",
    );
  } finally {
    stop();
  }
}

await testWindowApiCaching();
await testWindowsSelectedText();
const debounceSummary = await testDebounceMouseMovesAndButtonRelease();
await testPeriodicRecycleByCheckCountAndLifetime();
await testIdleTeardownLazyRespawnAndGraceKill();
await testUnexpectedExitRecoveryAndHungCheckTimeout();
await testCrashLoopCapAndStopIdempotence();
await testCleanStopKillsActiveWorkerAndIgnoresLateLines();
await testWindowSwitchAndContinuousInputDismissal();
await testMidDragSuppressionStrayLinesChunkingAndStdoutError();

process.stdout.write(
  `${JSON.stringify({
    passed: true,
    cases: [
      "window-api-caching",
      "windows-selected-text-mta",
      "debounce-mouse-moves-and-button-release",
      "periodic-recycle-check-count-and-lifetime",
      "idle-teardown-lazy-respawn-and-grace-kill",
      "unexpected-exit-recovery-and-hung-check-timeout",
      "crash-loop-cap-and-stop-idempotence",
      "clean-stop-kills-worker-and-ignores-late-lines",
      "window-switch-and-continuous-input-dismissal",
      "mid-drag-suppression-stray-lines-chunking-and-stdout-error",
    ],
    debounceSummary,
  })}\n`,
);
