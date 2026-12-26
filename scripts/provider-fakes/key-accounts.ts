import assert from "node:assert/strict";
import type { ProviderAccountStatus } from "@openbot/contracts/ipc";
import { Cause, Effect, Exit } from "effect";
import type { ProviderRuntime } from "../../src/backend/agent/provider-runtime";

export async function failureOf(effect: Effect.Effect<unknown, { readonly cause: unknown }>): Promise<string | null> {
  const exit = await Effect.runPromiseExit(effect);
  if (Exit.isSuccess(exit)) return null;
  const error = Cause.squash(exit.cause);
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return cause instanceof Error ? cause.message : String(cause);
}

export const accountRows = (runtime: ProviderRuntime, provider: string): ProviderAccountStatus[] | undefined =>
  runtime.status().providers?.find((row) => row.id === provider)?.accounts;

export async function accountInState(
  runtime: ProviderRuntime,
  provider: string,
  accountId: string,
  state: string,
): Promise<ProviderAccountStatus> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const row = accountRows(runtime, provider)?.find((candidate) => candidate.id === accountId);
    if (row?.state === state) return row;
    assert.ok(Date.now() < deadline, `the account did not get the state ${state}: ${JSON.stringify(row)}`);
    await new Promise((later) => setImmediate(later));
  }
}
