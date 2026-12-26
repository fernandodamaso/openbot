export const CAPABILITY_SESSION_CAPABILITY = "capability-session-v1";

export const CAPABILITIES_REQUIRED_CODE = "capabilities_required";

const CAPABILITY_LIST_REFUSAL_CODES: ReadonlySet<string> = new Set([
  CAPABILITIES_REQUIRED_CODE,
  "client_update_required",
]);

export function isCapabilityListRefusalCode(code: string): boolean {
  return CAPABILITY_LIST_REFUSAL_CODES.has(code);
}

export function teamCapabilityListKey(capabilities: readonly string[], absent: readonly string[] | undefined): string {
  return JSON.stringify([capabilities, absent ?? []]);
}
