import { Effect } from "effect";

export function runTeamEffect<A, E>(operation: Effect.Effect<A, E>, signal?: AbortSignal): Promise<A> {
  return Effect.runPromise(operation, { signal });
}

export function runTeamRequest<A>(operation: Effect.Effect<A, { readonly cause: unknown }>): Promise<A> {
  return runTeamEffect(operation.pipe(Effect.mapError((error) => error.cause)));
}
