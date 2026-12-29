import { type DynamicRecord, isDynamicRecord } from "./runtime-values";

interface JsonObject {
  [key: string]: JsonValue;
}

type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;

export const parseJsonValue: (text: string) => JsonValue = JSON.parse;

export function parseJsonObject(text: string): JsonObject {
  const value = parseJsonValue(text);
  if (!isDynamicRecord(value)) throw new Error("Invalid JSON object.");
  return value;
}

export function parseRecord(text: string): DynamicRecord | null {
  try {
    const value = parseJsonValue(text);
    return isDynamicRecord(value) ? value : null;
  } catch {
    return null;
  }
}

const OMIT = Symbol("omit");

function assignJsonProperty(target: JsonObject, key: string, value: JsonValue): void {
  if (key === "__proto__") {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
    return;
  }
  target[key] = value;
}

function normalizeJsonNumber(value: number): number | null {
  return Number.isFinite(value) ? (value === 0 ? 0 : value) : null;
}

interface WithToJson {
  readonly toJSON: (key: string) => unknown;
}

function isWithToJson(value: unknown): value is WithToJson {
  return typeof value === "object" && value !== null && "toJSON" in value && typeof value.toJSON === "function";
}

function cloneJsonValue(value: unknown, key: string, ancestors: unknown[]): JsonValue | typeof OMIT {
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return normalizeJsonNumber(value);
  if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol") return OMIT;
  if (typeof value === "bigint") {
    const boxed = Object(value);
    if (isWithToJson(boxed)) return cloneNormalizedJsonValue(boxed.toJSON(key), ancestors);
    throw new TypeError("Do not know how to serialize a BigInt");
  }
  if (typeof value !== "object") return OMIT;
  if (isWithToJson(value)) return cloneNormalizedJsonValue(value.toJSON(key), ancestors);
  return cloneNormalizedJsonValue(value, ancestors);
}

function cloneNormalizedJsonValue(value: unknown, ancestors: unknown[]): JsonValue | typeof OMIT {
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return normalizeJsonNumber(value);
  if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol") return OMIT;
  if (typeof value === "bigint") throw new TypeError("Do not know how to serialize a BigInt");
  if (typeof value !== "object") return OMIT;
  if (value instanceof Number) return normalizeJsonNumber(Number(value));
  if (value instanceof String) return String(value);
  if (value instanceof Boolean) return value.valueOf();
  if (ancestors.includes(value)) throw new TypeError("Converting circular structure to JSON");
  ancestors.push(value);
  try {
    if (Array.isArray(value)) {
      const length = value.length;
      const result = new Array<JsonValue>(length);
      for (let index = 0; index < length; index += 1) {
        const element = value[index];
        if (element === null || typeof element === "string" || typeof element === "boolean") {
          result[index] = element;
        } else if (typeof element === "number") {
          result[index] = normalizeJsonNumber(element);
        } else {
          const cloned = cloneJsonValue(element, String(index), ancestors);
          result[index] = cloned === OMIT ? null : cloned;
        }
      }
      return result;
    }
    const result: JsonObject = {};
    if (isDynamicRecord(value)) {
      for (const propertyKey in value) {
        if (!Object.hasOwn(value, propertyKey)) continue;
        const propertyValue = value[propertyKey];
        if (propertyValue === null || typeof propertyValue === "string" || typeof propertyValue === "boolean") {
          assignJsonProperty(result, propertyKey, propertyValue);
        } else if (typeof propertyValue === "number") {
          assignJsonProperty(result, propertyKey, normalizeJsonNumber(propertyValue));
        } else if (
          propertyValue !== undefined &&
          typeof propertyValue !== "function" &&
          typeof propertyValue !== "symbol"
        ) {
          const cloned = cloneJsonValue(propertyValue, propertyKey, ancestors);
          if (cloned !== OMIT) assignJsonProperty(result, propertyKey, cloned);
        }
      }
    }
    return result;
  } finally {
    ancestors.pop();
  }
}

export function copyJsonValue(value: unknown): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return normalizeJsonNumber(value);
  const copy = cloneJsonValue(value, "", []);
  if (copy === OMIT) throw new SyntaxError("Value is not valid JSON.");
  return copy;
}

export function copyJsonArray(value: readonly unknown[]): JsonValue[] {
  const copy = copyJsonValue(value);
  if (!Array.isArray(copy)) throw new Error("Invalid JSON array.");
  return copy;
}
