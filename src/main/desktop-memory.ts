import { execFile } from "node:child_process";
import { freemem, totalmem } from "node:os";
import { HOST_TURN_LIMIT_MAX } from "@openbot/contracts/ipc";
import { Effect, Fiber } from "effect";
import type { HostMemory, HostMemoryLevel } from "../backend/host-memory";
import { readLinuxMemory } from "./server-memory";

const SAMPLE_INTERVAL_MS = 5_000;
const SYSCTL_TIMEOUT_MS = 2_000;
const CRITICAL_RECOVERY_MS = 30_000;
const SHORTAGE_WINDOW_MS = 60_000;
const SYSCTL = "/usr/sbin/sysctl";
const PRESSURE_LEVEL = "kern.memorystatus_vm_pressure_level";
const PRESSURE_NORMAL = 1;
const PRESSURE_WARNING = 2;
const PRESSURE_CRITICAL = 4;
const MIB = 1024 * 1024;
const FREE_CRITICAL_BYTES = 400 * MIB;
const FREE_NORMAL_BYTES = 1000 * MIB;
const BYTES_PER_TURN = 1024 * MIB;
const TURN_LIMIT_MIN = 4;

interface DesktopMemoryOptions {
  onError: (message: string, error: unknown) => void;
  readPressure?: Effect.Effect<number, Error>;
  totalBytes?: number;
  now?: () => number;
}

export class DesktopMemory implements HostMemory {
  readonly host = "computer";
  readonly #options: DesktopMemoryOptions;
  readonly #readPressure: Effect.Effect<number, Error>;
  readonly #turnLimit: number;
  readonly #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #pending: Fiber.Fiber<void> | null = null;
  #level: HostMemoryLevel = "ok";
  #shortAt: number | null = null;
  #readErrorLogged = false;

  constructor(options: DesktopMemoryOptions) {
    this.#options = options;
    this.#readPressure = options.readPressure ?? platformPressure(process.platform);
    this.#turnLimit = desktopTurnLimit(
      options.totalBytes ?? Math.min(totalmem(), process.constrainedMemory() || Number.POSITIVE_INFINITY),
    );
  }

  start(): void {
    if (this.#timer) return;
    this.#sample();
    this.#timer = setInterval(() => this.#sample(), SAMPLE_INTERVAL_MS);
    this.#timer.unref();
  }

  stop(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#timer) clearInterval(this.#timer);
      this.#timer = null;
      return this.#pending ? Fiber.interrupt(this.#pending) : Effect.void;
    });
  }

  level(): HostMemoryLevel {
    return this.#level;
  }

  recentShortage(): boolean {
    return this.#shortAt !== null && this.#now() - this.#shortAt <= SHORTAGE_WINDOW_MS;
  }

  turnLimit(): number {
    return this.#turnLimit;
  }

  reserveTurn(): () => void {
    return () => {};
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #sample(): void {
    if (this.#pending) return;
    const fiber = Effect.runFork(this.tick());
    this.#pending = fiber;
    fiber.addObserver(() => {
      if (this.#pending === fiber) this.#pending = null;
    });
  }

  readonly tick = Effect.fn("DesktopMemory.tick")(function* (this: DesktopMemory) {
    const pressure = yield* Effect.result(this.#readPressure);
    this.#level = this.#nextLevel(pressure._tag === "Success" ? pressure.success : PRESSURE_WARNING);
    if (pressure._tag === "Failure" && !this.#readErrorLogged) {
      this.#readErrorLogged = true;
      this.#options.onError("This computer could not read its memory pressure.", pressure.failure);
    }
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (error) {
        this.#options.onError("A computer memory listener failed.", error);
      }
    }
  }).bind(this);

  #nextLevel(pressure: number): HostMemoryLevel {
    const now = this.#now();
    if (pressure >= PRESSURE_CRITICAL) {
      this.#shortAt = now;
      return "critical";
    }
    const recovers =
      pressure >= PRESSURE_WARNING &&
      this.#level === "critical" &&
      this.#shortAt !== null &&
      now - this.#shortAt < CRITICAL_RECOVERY_MS;
    return recovers ? "critical" : "ok";
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }
}

function desktopTurnLimit(totalBytes: number): number {
  return Math.min(HOST_TURN_LIMIT_MAX, Math.max(TURN_LIMIT_MIN, Math.round(totalBytes / BYTES_PER_TURN)));
}

export function freeMemoryPressure(freeBytes: number): 1 | 2 | 4 {
  if (freeBytes >= FREE_NORMAL_BYTES) return PRESSURE_NORMAL;
  return freeBytes < FREE_CRITICAL_BYTES ? PRESSURE_CRITICAL : PRESSURE_WARNING;
}

function platformPressure(platform: NodeJS.Platform): Effect.Effect<number, Error> {
  if (platform === "win32") return readWindowsPressure;
  return platform === "linux" ? readLinuxPressure : readPressureLevel;
}

const readWindowsPressure = Effect.sync(() => {
  const freeBytes = freemem();
  return freeBytes > 0 ? freeMemoryPressure(freeBytes) : PRESSURE_NORMAL;
});

const readLinuxPressure = readLinuxMemory().pipe(Effect.map(({ sample }) => freeMemoryPressure(sample.available)));

const readPressureLevel = Effect.callback<number, Error>((resume) => {
  const child = execFile(
    SYSCTL,
    ["-n", PRESSURE_LEVEL],
    { encoding: "utf8", timeout: SYSCTL_TIMEOUT_MS },
    (error, stdout) => {
      const level = Number(stdout.trim());
      if (error) resume(Effect.fail(error));
      else if (Number.isInteger(level) && level > 0) resume(Effect.succeed(level));
      else resume(Effect.fail(new Error(`${PRESSURE_LEVEL} gave an unknown value.`)));
    },
  );
  return Effect.sync(() => {
    child.kill();
  });
});
