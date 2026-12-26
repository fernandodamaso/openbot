import { Effect, Exit } from "effect";

export async function runOperation<A, E>(operation: Effect.Effect<A, E>): Promise<A> {
  const exit = await Effect.runPromiseExit(operation);
  if (Exit.isSuccess(exit)) return exit.value;
  throw new Error(`Operation failed: ${JSON.stringify(exit.cause)}`);
}
