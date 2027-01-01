import { Duration, Effect, Exit, Schedule, Scope } from "effect";
import { type HostMemory, lowMemoryWaitText } from "../host-memory";
import type { ProviderClientOperationError } from "../provider-client-effects";

export interface MemoryHoldHooks {
  scheduleAll(): void;
  retryWaiting(): void;
  releaseIdleThreads(): Effect.Effect<void, ProviderClientOperationError>;
  releaseExtraIdleThreads(): Effect.Effect<void, ProviderClientOperationError>;
  releaseQuietBackgroundThreads(): Effect.Effect<void, ProviderClientOperationError>;
  releaseIdleBrowserTabs(): Effect.Effect<void>;
  emitError(code: string, error: unknown, agentId?: string): void;
}

export interface MemoryHoldOptions {
  memory: HostMemory | null;
  chosenTurnLimit?: () => number | "unlimited" | null;
  hooks: MemoryHoldHooks;
}

const SLOT_RETRY_INTERVAL = Duration.seconds(5);
const COMPUTER_STARTS_PER_READING = 4;

export class MemoryHold {
  readonly #memory: HostMemory | null;
  readonly #chosenTurnLimit: () => number | "unlimited" | null;
  readonly #hooks: MemoryHoldHooks;
  #scope = Scope.makeUnsafe();
  readonly #held = new Set<string>();
  readonly #warned = new Set<string>();
  #releaseFailed = false;
  #releasing = false;
  #criticalReleased = false;
  #startsSinceReading = 0;
  #unsubscribe: (() => void) | null = null;

  constructor(options: MemoryHoldOptions) {
    this.#memory = options.memory;
    this.#chosenTurnLimit = options.chosenTurnLimit ?? (() => null);
    this.#hooks = options.hooks;
  }

  start(): void {
    if (this.#unsubscribe) return;
    if (!this.#memory) {
      const retry = Effect.sync(() => {
        if (typeof this.#chosenTurnLimit() === "number") this.#hooks.retryWaiting();
      }).pipe(
        Effect.repeat(Schedule.spaced(SLOT_RETRY_INTERVAL)),
        Effect.forkIn(this.#scope, { startImmediately: true }),
      );
      Effect.runFork(retry);
      this.#unsubscribe = () => {};
      return;
    }
    this.#unsubscribe = this.#memory.subscribe(() =>
      Effect.runFork(this.#sampled().pipe(Effect.forkIn(this.#scope, { startImmediately: true }))),
    );
  }

  readonly dispose = Effect.fn("MemoryHold.dispose")(function* (this: MemoryHold) {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    yield* Scope.close(this.#scope, Exit.void);
    this.#scope = Scope.makeUnsafe();
  }).bind(this);

  mayDrain(): boolean {
    return (this.#memory?.level() ?? "ok") === "ok";
  }

  held(agentId: string, warns: boolean): void {
    this.#held.add(agentId);
    if (!warns || this.#warned.has(agentId)) return;
    this.#warned.add(agentId);
    this.#hooks.emitError("host_memory_low", new Error(lowMemoryWaitText(this.#memory)), agentId);
  }

  turnStarting(): void {
    this.#startsSinceReading += 1;
  }

  startsWaitForReading(): boolean {
    return this.#memory?.host === "computer" && this.#startsSinceReading >= COMPUTER_STARTS_PER_READING;
  }

  turnStarted(agentId: string): void {
    this.#warned.delete(agentId);
  }

  reserveTurn(turnEnded: () => boolean): () => void {
    return this.#memory?.reserveTurn(turnEnded) ?? (() => {});
  }

  turnLimitChosen(): boolean {
    return typeof this.#chosenTurnLimit() === "number";
  }

  limitsOwnTurnsOnly(): boolean {
    return this.#memory?.host === "computer" && this.#chosenTurnLimit() === null;
  }

  turnLimit(): number | null {
    const chosen = this.#chosenTurnLimit();
    if (chosen === "unlimited") return null;
    return chosen ?? this.#memory?.turnLimit() ?? null;
  }

  readonly #sampled = Effect.fn("MemoryHold.sampled")(function* (this: MemoryHold) {
    this.#startsSinceReading = 0;
    this.#hooks.retryWaiting();
    const level = this.#memory?.level() ?? "ok";
    if (level !== "critical") this.#criticalReleased = false;
    const critical = level === "critical" && !this.#criticalReleased;
    if (!this.#releasing && level !== "ok") {
      this.#releasing = true;
      const releases = [this.#hooks.releaseQuietBackgroundThreads()];
      if (critical || this.#held.size > 0) {
        releases.push(this.#hooks.releaseIdleThreads(), this.#hooks.releaseIdleBrowserTabs());
      } else releases.push(this.#hooks.releaseExtraIdleThreads());
      if (critical) this.#criticalReleased = true;
      yield* Effect.forEach(
        releases,
        (release) =>
          release.pipe(
            Effect.catch((failure) =>
              Effect.sync(() => {
                if (this.#releaseFailed && !critical) return;
                this.#releaseFailed = true;
                this.#hooks.emitError("idle_thread_release_failed", failure.cause);
              }),
            ),
          ),
        { discard: true },
      ).pipe(Effect.ensuring(Effect.sync(() => (this.#releasing = false))));
    }
    if (level === "ok") this.#releaseFailed = false;
    if (level === "ok" && this.#held.size > 0) {
      this.#held.clear();
      this.#warned.clear();
      this.#hooks.scheduleAll();
    }
  });
}
