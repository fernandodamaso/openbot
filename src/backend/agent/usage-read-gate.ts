import { Effect, Semaphore } from "effect";
import { type ModelAccountUsage, usageWindowResetSince } from "./account-usage";

export const USAGE_READ_INTERVAL_MS = 4 * 60_000;
export const USAGE_ASKED_READ_INTERVAL_MS = 60_000;
const USAGE_RETRY_MS = 5 * 60_000;
const USAGE_RETRY_MAX_MS = 60 * 60_000;
const USAGE_SOON_RETRY_MS = 60_000;
const USAGE_SOON_RETRY_MAX_MS = USAGE_READ_INTERVAL_MS;

export class UsageReadGate {
  #nextReadAt = 0;
  #readAt = 0;
  #completedReads = 0;
  #observedAt = 0;
  #askedAt = 0;
  #failures = 0;
  #generation = 0;
  #failureGeneration = 0;
  readonly #lock = Semaphore.makeUnsafe(1);

  get readAt(): number {
    return this.#readAt;
  }

  get waitsAfterFailure(): boolean {
    return this.#failures > 0 && Date.now() < this.#nextReadAt;
  }

  isDue(options?: { stale?: (readAt: number) => boolean; asked?: boolean }): boolean {
    return (
      Date.now() >= this.#nextReadAt ||
      (this.#failures === 0 &&
        (options?.stale?.(this.#readAt) === true || (options?.asked === true && this.#askedReadIsDue())))
    );
  }

  recordReading(): void {
    this.#observedAt = Date.now();
  }

  hasRecentReading(): boolean {
    const age = Date.now() - this.#observedAt;
    return this.#observedAt > 0 && age >= 0 && age <= 10 * 60_000;
  }

  run<A, E, R>(options: {
    read: Effect.Effect<A, E, R>;
    kept: () => A;
    stale?: (readAt: number) => boolean;
    shouldRecord?: () => boolean;
    retriesSoon?: (error: E) => boolean;
    startsNoWait?: (error: E) => boolean;
    asked?: boolean;
    force?: boolean;
    outerGate?: UsageReadGate;
  }): Effect.Effect<A, E, R> {
    return Effect.suspend(() => {
      const requestedAt = Date.now();
      const completedBefore = this.#completedReads;
      return this.#lock.withPermit(
        Effect.suspend(() => {
          if (options.outerGate?.waitsAfterFailure) return Effect.succeed(options.kept());
          const forceDue =
            options.force === true && (this.#completedReads === completedBefore || this.#readAt < requestedAt);
          const due = forceDue || this.isDue(options);
          if (!due) return Effect.succeed(options.kept());
          if (options.asked) this.#askedAt = Date.now();
          const generation = this.#generation;
          const failureGeneration = this.#failureGeneration;
          const startedAt = Date.now();
          const liveRead = options.outerGate
            ? options.outerGate.unlessWaiting({
                read: options.read,
                waiting: options.kept,
                ...(options.retriesSoon ? { retriesSoon: options.retriesSoon } : {}),
                ...(options.startsNoWait ? { startsNoWait: options.startsNoWait } : {}),
              })
            : options.read;
          return liveRead.pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                if (generation === this.#generation && options.shouldRecord?.() !== false) this.succeeded(startedAt);
              }),
            ),
            Effect.tapError((error) =>
              Effect.sync(() => {
                if (options.startsNoWait?.(error)) {
                  if (this.#failures === 0) this.#nextReadAt = 0;
                  return;
                }
                this.#failed(generation, failureGeneration, options.retriesSoon?.(error) === true);
              }),
            ),
          );
        }),
      );
    });
  }

  unlessWaiting<A, E, R>(options: {
    read: Effect.Effect<A, E, R>;
    waiting: () => A;
    retriesSoon?: (error: E) => boolean;
    startsNoWait?: (error: E) => boolean;
  }): Effect.Effect<A, E, R> {
    return Effect.suspend(() => {
      if (this.#failures > 0 && Date.now() < this.#nextReadAt) return Effect.succeed(options.waiting());
      const generation = this.#generation;
      const failureGeneration = this.#failureGeneration;
      return options.read.pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            if (generation === this.#generation) this.#failures = 0;
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (options.startsNoWait?.(error)) return;
            this.#failed(generation, failureGeneration, options.retriesSoon?.(error) === true);
          }),
        ),
      );
    });
  }

  endFailureWait(): void {
    this.#failureGeneration += 1;
    if (this.#failures === 0) return;
    this.#failures = 0;
    this.#nextReadAt = 0;
  }

  #askedReadIsDue(): boolean {
    return Date.now() - Math.max(this.#observedAt, this.#askedAt) >= USAGE_ASKED_READ_INTERVAL_MS;
  }

  #failed(generation: number, failureGeneration: number, soon: boolean): void {
    if (generation !== this.#generation || failureGeneration !== this.#failureGeneration) return;
    this.#failures += 1;
    const [first, max] = soon ? [USAGE_SOON_RETRY_MS, USAGE_SOON_RETRY_MAX_MS] : [USAGE_RETRY_MS, USAGE_RETRY_MAX_MS];
    this.#nextReadAt = Date.now() + Math.min(first * 2 ** (this.#failures - 1), max);
  }

  succeeded(startedAt = Date.now()): void {
    this.#failures = 0;
    this.#completedReads += 1;
    this.#readAt = startedAt;
    this.#nextReadAt = Date.now() + USAGE_READ_INTERVAL_MS;
  }

  reset(): void {
    this.#generation += 1;
    this.#failures = 0;
    this.#readAt = 0;
    this.#observedAt = 0;
    this.#askedAt = 0;
    this.#nextReadAt = 0;
  }
}

export class PacedUsageReads {
  readonly #reads = new Map<string, { gate: UsageReadGate; usage: ModelAccountUsage }>();

  run<E, R>(
    key: string,
    read: Effect.Effect<ModelAccountUsage, E, R>,
    options?: {
      retriesSoon?: (error: E) => boolean;
      startsNoWait?: (error: E) => boolean;
      outerGate?: UsageReadGate;
      fresh?: boolean;
    },
  ): Effect.Effect<ModelAccountUsage, E, R> {
    return Effect.suspend(() => {
      if (options?.outerGate?.waitsAfterFailure) return Effect.succeed({ limits: [] });
      const paced = this.#reads.get(key) ?? { gate: new UsageReadGate(), usage: { limits: [] } };
      this.#reads.set(key, paced);
      return paced.gate.run({
        read: read.pipe(
          Effect.tap((usage) =>
            Effect.sync(() => {
              paced.usage = usage;
            }),
          ),
          Effect.tapError(() =>
            Effect.sync(() => {
              paced.usage = { limits: [] };
            }),
          ),
        ),
        kept: () => (options?.outerGate?.waitsAfterFailure ? { limits: [] } : structuredClone(paced.usage)),
        stale: (readAt) => paced.usage.limits.some((limit) => usageWindowResetSince(limit, readAt)),
        ...(options?.fresh ? { force: true } : {}),
        ...(options?.outerGate ? { outerGate: options.outerGate } : {}),
        ...(options?.retriesSoon ? { retriesSoon: options.retriesSoon } : {}),
        ...(options?.startsNoWait ? { startsNoWait: options.startsNoWait } : {}),
      });
    });
  }

  forget(prefix: string): void {
    for (const key of [...this.#reads.keys()]) if (key.startsWith(prefix)) this.#reads.delete(key);
  }

  endFailureWaits(prefix: string): void {
    for (const [key, paced] of this.#reads) if (key.startsWith(prefix)) paced.gate.endFailureWait();
  }
}
