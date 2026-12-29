import { Effect, Exit } from "effect";

export class PermitGate {
  readonly #limit: number;
  readonly #newestFirst: boolean;
  #taken = 0;
  readonly #high: Array<() => void> = [];
  readonly #normal: Array<() => void> = [];

  constructor(limit: number, newestFirst = false) {
    this.#limit = limit;
    this.#newestFirst = newestFirst;
  }

  withPermit<A, E, R>(effect: Effect.Effect<A, E, R>, highPriority = false): Effect.Effect<A, E, R> {
    return Effect.uninterruptibleMask((restore) =>
      Effect.suspend(() => {
        if (this.#taken < this.#limit) {
          this.#taken += 1;
          return restore(effect).pipe(Effect.ensuring(Effect.sync(() => this.#release())));
        }
        let acquired = false;
        const queue = highPriority ? this.#high : this.#normal;
        return restore(
          Effect.callback<void>((resume) => {
            const grant = () => {
              acquired = true;
              resume(Effect.void);
            };
            queue.push(grant);
            return Effect.sync(() => {
              const index = queue.indexOf(grant);
              if (index !== -1) queue.splice(index, 1);
            });
          }),
        ).pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (Exit.isFailure(exit) && acquired) {
                acquired = false;
                this.#release();
              }
            }),
          ),
          Effect.andThen(restore(effect).pipe(Effect.ensuring(Effect.sync(() => this.#release())))),
        );
      }),
    );
  }

  #release(): void {
    const next = this.#take(this.#high) ?? this.#take(this.#normal);
    if (next) {
      next();
      return;
    }
    this.#taken -= 1;
  }

  #take(queue: Array<() => void>): (() => void) | undefined {
    return this.#newestFirst ? queue.pop() : queue.shift();
  }
}
