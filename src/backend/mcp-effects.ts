import { Effect, Result, Schema } from "effect";
import { causeHelpers } from "./effect-boundary";

export class McpOperationError extends Schema.TaggedError<McpOperationError>()("McpOperationError", {
  cause: Schema.Defect(),
}) {}

export const { rewrap: toMcpOperationError } = causeHelpers(McpOperationError);

export function mcpFailure(cause: unknown): McpOperationError {
  return cause instanceof McpOperationError ? cause : new McpOperationError({ cause });
}

const failedRequestHosts = new WeakMap<Error, string>();

export function recordFailedRequest(error: unknown, url: string | URL): void {
  if (error instanceof Error) failedRequestHosts.set(error, new URL(url).hostname);
}

export function failedRequestHost(error: Error): string | null {
  const recorded = failedRequestHosts.get(error);
  if (recorded) return recorded;
  return "hostname" in error && typeof error.hostname === "string" ? error.hostname : null;
}

export function mcpCall<A>(operation: () => A | Promise<A>): Effect.Effect<A, McpOperationError> {
  return Effect.tryPromise({ try: () => Promise.resolve(operation()), catch: mcpFailure });
}
export const mcpSync = <A>(operation: () => A) => Effect.try({ try: operation, catch: mcpFailure });

export function mcpResult<A>(result: Result.Result<A, McpOperationError>): A {
  if (Result.isFailure(result)) throw result.failure.cause;
  return result.success;
}
