import { matchingSourceKeys } from "@openbot/i18n/source";
import { ConnectionUnavailableError, isConnectionStop } from "../../workspace/model/connection-waits";
import { saysProviderMissing } from "./provider-missing";

export const NEW_AGENT_REFUSALS = [
  "provider_signed_out",
  "provider_missing",
  "provider_off",
  "no_model",
  "agent_limit",
  "not_connected",
  "host_error",
  "other",
] as const;

export type NewAgentRefusal = (typeof NEW_AGENT_REFUSALS)[number];

const REFUSAL_KEYS: ReadonlyMap<string, NewAgentRefusal> = new Map<string, NewAgentRefusal>([
  ["error.provider.off", "provider_off"],
  ["error.agent.providerNotConnected", "provider_signed_out"],
  ["error.provider.grokSignIn", "provider_signed_out"],
  ["error.provider.antigravitySignIn", "provider_signed_out"],
  ["error.provider.geminiKeyRefused", "provider_signed_out"],
  ["error.provider.cursorSignIn", "provider_signed_out"],
  ["error.provider.cursorSignInUnusable", "provider_signed_out"],
  ["error.provider.clineSignIn", "provider_signed_out"],
  ["error.provider.kimiSignIn", "provider_signed_out"],
  ["error.provider.devinSignIn", "provider_signed_out"],
  ["error.provider.copilotSignIn", "provider_signed_out"],
  ["error.provider.copilotAccountRefused", "provider_signed_out"],
  ["error.provider.mistralSignIn", "provider_signed_out"],
  ["error.provider.hermesSignIn", "provider_signed_out"],
  ["error.provider.piSetup", "provider_signed_out"],
  ["error.provider.piSignIn", "provider_signed_out"],
  ["error.provider.museSignIn", "provider_signed_out"],
  ["error.provider.museAuthUnverified", "provider_signed_out"],
  ["error.provider.inceptionSignIn", "provider_signed_out"],
  ["error.provider.deepseekSignIn", "provider_signed_out"],
  ["error.provider.openrouterSignIn", "provider_signed_out"],
  ["error.provider.customAgentSignIn", "provider_signed_out"],
  ["error.agent.noStartingModelInSettings", "no_model"],
  ["error.agent.noStartingModel", "no_model"],
  ["error.agent.hostLimit", "agent_limit"],
  ["error.team.requestFailed", "host_error"],
]);

const PROVIDER_REFUSALS: ReadonlySet<NewAgentRefusal> = new Set([
  "provider_signed_out",
  "provider_missing",
  "provider_off",
  "no_model",
]);

export function newAgentRefusal(error: unknown): NewAgentRefusal {
  if (!(error instanceof Error)) return "other";
  if (error instanceof ConnectionUnavailableError || isConnectionStop(error)) return "not_connected";
  if (saysProviderMissing(error.message)) return "provider_missing";
  for (const key of matchingSourceKeys(error.message)) {
    const refusal = REFUSAL_KEYS.get(key);
    if (refusal) return refusal;
  }
  return "other";
}

export function needsProviderSetup(error: unknown): boolean {
  return PROVIDER_REFUSALS.has(newAgentRefusal(error));
}
