import { matchingSourceKeys } from "@openbot/i18n/source";

const PROVIDER_MISSING_KEYS: ReadonlySet<string> = new Set([
  "error.provider.codexMissing",
  "error.provider.claudeMissing",
  "error.provider.grokMissing",
  "error.provider.opencodeMissing",
  "error.provider.antigravityMissing",
  "error.provider.cursorMissing",
  "error.provider.clineMissing",
  "error.provider.kimiMissing",
  "error.provider.hermesMissing",
  "error.provider.nativeMissing",
]);

export function saysProviderMissing(message: string | null): boolean {
  return message !== null && matchingSourceKeys(message).some((key) => PROVIDER_MISSING_KEYS.has(key));
}
