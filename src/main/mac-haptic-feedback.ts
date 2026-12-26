import { type ChildProcess, spawn } from "node:child_process";

const HAPTIC_THROTTLE_MS = 300;
const HAPTIC_SCRIPT = `
ObjC.import("AppKit");
ObjC.import("Foundation");

const input = $.NSFileHandle.fileHandleWithStandardInput;
const performer = $.NSHapticFeedbackManager.defaultPerformer;
let pending = "";

while (true) {
  const data = input.availableData;
  if (Number(data.length) === 0) break;
  pending += ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
  const commands = pending.split(String.fromCharCode(10));
  pending = commands.pop();
  for (const command of commands) {
    if (command !== "alignment") continue;
    performer.performFeedbackPatternPerformanceTime(
      $.NSHapticFeedbackPatternAlignment,
      $.NSHapticFeedbackPerformanceTimeNow,
    );
    $.NSThread.sleepForTimeInterval(0.04);
    performer.performFeedbackPatternPerformanceTime(
      $.NSHapticFeedbackPatternAlignment,
      $.NSHapticFeedbackPerformanceTimeNow,
    );
  }
}
`;

export class MacHapticFeedback {
  #process: ReturnType<typeof spawnHapticProcess> | null = null;
  #lastHapticAt = Number.NEGATIVE_INFINITY;

  performAlignment(): void {
    if (process.platform !== "darwin") return;
    const now = performance.now();
    if (now - this.#lastHapticAt < HAPTIC_THROTTLE_MS) return;
    const child = this.#process ?? this.#start();
    if (!child?.stdin.writable || child.stdin.destroyed) return;
    try {
      if (child.stdin.write("alignment\n")) this.#lastHapticAt = now;
    } catch {
      this.#clear(child);
    }
  }

  destroy(): void {
    const child = this.#process;
    this.#process = null;
    if (!child) return;
    child.stdin.end();
    if (child.exitCode === null) child.kill("SIGTERM");
  }

  #start() {
    try {
      const child = spawnHapticProcess();
      this.#process = child;
      child.once("error", () => this.#clear(child));
      child.once("exit", () => this.#clear(child));
      return child;
    } catch {
      return null;
    }
  }

  #clear(child: ChildProcess): void {
    if (this.#process === child) this.#process = null;
  }
}

function spawnHapticProcess() {
  return spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", HAPTIC_SCRIPT], {
    stdio: ["pipe", "ignore", "ignore"],
  });
}
