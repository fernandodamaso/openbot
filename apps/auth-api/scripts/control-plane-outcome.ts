import { Effect } from "effect";
import { remoteControlPlaneErrorResponse } from "../src/server/request-auth";

export async function controlPlaneOutcome<A>(operation: Effect.Effect<A, object>) {
  const result = await Effect.runPromise(Effect.result(operation));
  if (result._tag === "Success") return { ok: true as const, value: result.success };
  const failure = result.failure;
  const response = remoteControlPlaneErrorResponse(failure);
  return {
    ok: false as const,
    code: "code" in failure ? String(failure.code) : failure.constructor.name,
    status: response.status,
    retryAfter: response.headers.get("Retry-After"),
  };
}
