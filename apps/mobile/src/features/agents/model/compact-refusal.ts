import { matchingSourceKeys } from "@openbot/i18n/source";

const COMPACT_REFUSALS: ReadonlySet<string> = new Set([
  "error.agent.waitBeforeCompactContext",
  "error.agent.stopBeforeCompactContext",
  "error.agent.endpointReloadWaits",
  "error.agent.compactProviderUnavailable",
  "error.agent.compactContextUnavailable",
]);

export function compactRefused(error: unknown): boolean {
  return error instanceof Error && matchingSourceKeys(error.message).some((key) => COMPACT_REFUSALS.has(key));
}
