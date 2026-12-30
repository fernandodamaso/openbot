import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Fiber } from "effect";
import { app, type BrowserWindow, type Details, powerMonitor, systemPreferences } from "electron";
import { withTimeout } from "../backend/with-timeout";

const CRASH_LIMIT_SWITCH = "disable-gpu-process-crash-limit";
const DISPLAYS_SLEPT = "NSWorkspaceScreensDidSleepNotification";
const DISPLAYS_WOKE = "NSWorkspaceScreensDidWakeNotification";
const WAKE_SETTLE_MS = 1_500;
const PICTURE_TIMEOUT_MS = 2_000;
const PICTURE_RETRY_MS = 1_000;
const RESULT_CHECK_MS = 5_000;
const PRESENCE_POLL_MS = 2_000;
const PRESENT_IDLE_SECONDS = 60;
const RESTART_SETTLE_MS = 10_000;
const RESTART_LIMIT = 2;
const RESTART_LIMIT_WINDOW_MS = 60 * 60_000;

const logger = createOpenBotLogger("mac-window");

interface MacWindowRepairOptions {
  window: () => BrowserWindow | null;
  platform?: NodeJS.Platform;
  idleState?: () => ReturnType<typeof powerMonitor.getSystemIdleState>;
}

const isShown = (window: BrowserWindow | null): window is BrowserWindow =>
  window !== null &&
  !window.isDestroyed() &&
  window.isVisible() &&
  !window.isMinimized() &&
  !window.webContents.isCrashed();

const givesPicture = (window: BrowserWindow): Effect.Effect<boolean> =>
  withTimeout(
    Effect.tryPromise(() => window.webContents.capturePage({ x: 0, y: 0, width: 1, height: 1 })),
    PICTURE_TIMEOUT_MS,
    "The window gave no picture.",
  ).pipe(Effect.match({ onFailure: () => false, onSuccess: () => true }));

const isOnScreen = Effect.fn("isOnScreen")(function* (window: BrowserWindow | null) {
  if (!isShown(window)) return false;
  return yield* withTimeout(
    Effect.tryPromise(() => window.webContents.executeJavaScript("document.visibilityState")),
    PICTURE_TIMEOUT_MS,
    "The page did not answer.",
  ).pipe(Effect.match({ onFailure: () => false, onSuccess: (state) => state === "visible" }));
});

const stoppedGivingPictures = Effect.fn("stoppedGivingPictures")(function* (window: BrowserWindow) {
  if (yield* givesPicture(window)) return false;
  yield* Effect.sleep(PICTURE_RETRY_MS);
  if (!(yield* isOnScreen(window))) return false;
  return !(yield* givesPicture(window));
});

export class MacWindowRepair {
  readonly #window: () => BrowserWindow | null;
  readonly #supported: boolean;
  readonly #idleState: () => ReturnType<typeof powerMonitor.getSystemIdleState>;
  #subscriptions: number[] = [];
  #displaysAsleep = false;
  #check: Fiber.Fiber<void> | null = null;
  #restarts: number[] = [];

  constructor(options: MacWindowRepairOptions) {
    this.#window = options.window;
    this.#supported = (options.platform ?? process.platform) === "darwin";
    this.#idleState = options.idleState ?? (() => powerMonitor.getSystemIdleState(PRESENT_IDLE_SECONDS));
  }

  start(): void {
    if (process.platform !== "darwin") return;
    this.#subscriptions = [
      systemPreferences.subscribeWorkspaceNotification(DISPLAYS_SLEPT, this.#displaysSlept),
      systemPreferences.subscribeWorkspaceNotification(DISPLAYS_WOKE, this.wake),
    ];
    powerMonitor.on("suspend", this.#cancelCheck);
    powerMonitor.on("resume", this.wake);
    powerMonitor.on("unlock-screen", this.wake);
  }

  dispose(): void {
    for (const id of this.#subscriptions) systemPreferences.unsubscribeWorkspaceNotification(id);
    this.#subscriptions = [];
    powerMonitor.off("suspend", this.#cancelCheck);
    powerMonitor.off("resume", this.wake);
    powerMonitor.off("unlock-screen", this.wake);
    this.#cancelCheck();
  }

  readonly wake = (): void => {
    if (!this.#supported) return;
    this.#displaysAsleep = false;
    this.#cancelCheck();
    this.#startCheck(WAKE_SETTLE_MS);
  };

  readonly stoppedDrawing: Effect.Effect<boolean> = Effect.suspend(() => this.#checkForAgent());

  readonly #checkForAgent = Effect.fn("MacWindowRepair.checkForAgent")(function* (this: MacWindowRepair) {
    const window = this.#window();
    if (!this.#supported || !window || !(yield* isOnScreen(window))) return false;
    const stopped = yield* stoppedGivingPictures(window);
    if (stopped && !this.#check) this.#startCheck(0);
    return stopped;
  });

  readonly #displaysSlept = (): void => {
    this.#displaysAsleep = true;
    this.#cancelCheck();
  };

  readonly #cancelCheck = (): void => {
    if (this.#check) Effect.runFork(Fiber.interrupt(this.#check));
    this.#check = null;
  };

  #startCheck(delayMs: number): void {
    const settleMs = (this.#restarts.at(-1) ?? Number.NEGATIVE_INFINITY) + RESTART_SETTLE_MS - performance.now();
    const check = Effect.runFork(this.#repair(Math.max(delayMs, settleMs)));
    this.#check = check;
    check.addObserver(() => {
      if (this.#check === check) this.#check = null;
    });
  }

  #personPresent(): boolean {
    return !this.#displaysAsleep && this.#idleState() === "active";
  }

  readonly #repair = Effect.fn("MacWindowRepair.repair")(function* (this: MacWindowRepair, delayMs: number) {
    yield* Effect.sleep(delayMs);
    let window = this.#window();
    while (!window || !this.#personPresent() || !(yield* isOnScreen(window))) {
      yield* Effect.sleep(PRESENCE_POLL_MS);
      window = this.#window();
    }
    if (!(yield* stoppedGivingPictures(window))) return;
    if (!isShown(window) || !this.#personPresent() || !this.#restartGpu()) return;
    this.#check = null;
    yield* Effect.sleep(RESULT_CHECK_MS);
    if (!(yield* isOnScreen(window))) return;
    const drawn = yield* givesPicture(window);
    logger.info(`After the restart of the GPU process, the main window ${drawn ? "draws" : "does not draw"}.`);
  });

  #restartGpu(): boolean {
    const now = performance.now();
    this.#restarts = this.#restarts.filter((at) => now - at < RESTART_LIMIT_WINDOW_MS);
    if (this.#restarts.length >= RESTART_LIMIT) {
      logger.warn(`The main window does not draw. The GPU process restarted ${RESTART_LIMIT} times in the last hour.`);
      return false;
    }
    const gpu = app.getAppMetrics().find((metric) => metric.type === "GPU");
    if (!gpu) return false;
    const limitAlreadyOff = app.commandLine.hasSwitch(CRASH_LIMIT_SWITCH);
    const restoreCrashLimit = (_event?: unknown, details?: Details) => {
      if (details && details.type !== "GPU") return;
      app.off("child-process-gone", restoreCrashLimit);
      app.commandLine.removeSwitch(CRASH_LIMIT_SWITCH);
    };
    if (!limitAlreadyOff) {
      app.commandLine.appendSwitch(CRASH_LIMIT_SWITCH);
      app.on("child-process-gone", restoreCrashLimit);
    }
    try {
      process.kill(gpu.pid, "SIGKILL");
    } catch (error) {
      if (!limitAlreadyOff) restoreCrashLimit();
      logger.warn("The GPU process could not be restarted:", toLogValue(error));
      return false;
    }
    this.#restarts.push(now);
    logger.warn("The main window does not draw, so OpenBot restarts the GPU process.");
    return true;
  }
}
