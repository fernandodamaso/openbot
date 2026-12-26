export interface RoutineWakeOptions {
  routines: { suspendRoutines(): void; resumeRoutines(): void };
  isOnline: () => boolean;
}

const LOST_RESUME_MS = 10 * 60_000;
const ONLINE_POLL_MS = 2_000;
const ONLINE_READS = 2;
const MAX_ONLINE_WAIT_MS = 120_000;

export class RoutineWake {
  readonly #routines: RoutineWakeOptions["routines"];
  readonly #isOnline: () => boolean;
  #timer: NodeJS.Timeout | undefined;

  constructor(options: RoutineWakeOptions) {
    this.#routines = options.routines;
    this.#isOnline = options.isOnline;
  }

  suspend(): void {
    this.dispose();
    this.#routines.suspendRoutines();
    this.#schedule(LOST_RESUME_MS, () => this.#resumeWhenOnline(this.#lostResumeWaitMs()));
  }

  resume(): void {
    this.#resumeWhenOnline(MAX_ONLINE_WAIT_MS);
  }

  #lostResumeWaitMs(): number {
    return process.platform === "darwin" ? Number.POSITIVE_INFINITY : MAX_ONLINE_WAIT_MS;
  }

  #resumeWhenOnline(maxWaitMs: number): void {
    this.dispose();
    const deadline = performance.now() + maxWaitMs;
    let reads = 0;
    const check = () => {
      reads = this.#isOnline() ? reads + 1 : 0;
      if (reads >= ONLINE_READS || performance.now() >= deadline) {
        this.#timer = undefined;
        this.#routines.resumeRoutines();
        return;
      }
      this.#schedule(ONLINE_POLL_MS, check);
    };
    check();
  }

  #schedule(delay: number, callback: () => void): void {
    this.#timer = setTimeout(callback, delay);
    this.#timer.unref?.();
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
