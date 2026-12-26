export interface DynamicRecord {
  readonly [key: string]: unknown;
}

export function isString(value: unknown): value is string {
  return typeof value === "string";
}

export function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

export function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

export function isFunction(value: unknown): value is (...args: never[]) => unknown {
  return value instanceof Function;
}

export function isValueArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export function isDynamicRecord(value: unknown): value is DynamicRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isHttpsUrl(value: unknown): value is string {
  if (!isString(value)) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function isOneOf<T extends string | number>(values: readonly T[], value: unknown): value is T {
  return values.some((candidate) => candidate === value);
}
