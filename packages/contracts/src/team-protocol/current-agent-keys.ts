import { copyJsonValue } from "../json-value";
import { isBoolean, isDynamicRecord, isNumber, isString } from "../runtime-values";
import { teamRoutePathname } from "./route-pathname";
import type { TeamProtocolV1JsonObject, TeamProtocolV1JsonValue } from "./v1";

const WIRE_TO_CURRENT_KEYS: Readonly<Record<string, string>> = {
  bot: "agent",
  botId: "agentId",
  bots: "agents",
  ownerBotId: "ownerAgentId",
  recipientBotId: "recipientAgentId",
  recipientBotIds: "recipientAgentIds",
  senderBotId: "senderAgentId",
  typingBotId: "typingAgentId",
};

const CURRENT_TO_WIRE_KEYS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(WIRE_TO_CURRENT_KEYS).map(([wire, current]) => [current, wire]),
);

const WIRE_TO_CURRENT_VALUES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  kind: { bot: "agent" },
  origin: { bot: "agent" },
  type: { "bots-changed": "agents-changed" },
};

const CURRENT_TO_WIRE_VALUES: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.fromEntries(
  Object.entries(WIRE_TO_CURRENT_VALUES).map(([key, mapping]) => [
    key,
    Object.fromEntries(Object.entries(mapping).map(([wire, current]) => [current, wire])),
  ]),
);

const MARKETPLACE_SOURCE_KEY = "marketplaceSource";
const WIRE_TO_CURRENT_MARKETPLACE_KEYS: Readonly<Record<string, string>> = { agentId: "listingId" };
const CURRENT_TO_WIRE_MARKETPLACE_KEYS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(WIRE_TO_CURRENT_MARKETPLACE_KEYS).map(([wire, current]) => [current, wire]),
);

const OPAQUE_KEYS: ReadonlySet<string> = new Set(["layout"]);

const DYNAMIC_MAP_KEYS: ReadonlySet<string> = new Set(["responses", "references", "answers"]);

function isUntranslatedPath(path: string): boolean {
  const pathname = teamRoutePathname(path);
  return pathname.startsWith("/v1/sidebar-layout") || pathname === "/v1/agents/conversation-reads";
}

type Direction = "toWire" | "toCurrent";

function walk(value: TeamProtocolV1JsonValue, direction: Direction, key: string): TeamProtocolV1JsonValue {
  if (value === null || isBoolean(value) || isNumber(value)) return value;
  if (isString(value)) {
    const mapping = (direction === "toWire" ? CURRENT_TO_WIRE_VALUES : WIRE_TO_CURRENT_VALUES)[key];
    return mapping?.[value] ?? value;
  }
  if (Array.isArray(value)) return value.map((item) => walk(item, direction, key));
  return walkObject(value, direction, key);
}

function walkObject(value: TeamProtocolV1JsonObject, direction: Direction, key: string): TeamProtocolV1JsonObject {
  const keys =
    key === MARKETPLACE_SOURCE_KEY
      ? direction === "toWire"
        ? CURRENT_TO_WIRE_MARKETPLACE_KEYS
        : WIRE_TO_CURRENT_MARKETPLACE_KEYS
      : direction === "toWire"
        ? CURRENT_TO_WIRE_KEYS
        : WIRE_TO_CURRENT_KEYS;
  const result: TeamProtocolV1JsonObject = {};
  const dynamic = DYNAMIC_MAP_KEYS.has(key);
  for (const [entryKey, entryValue] of Object.entries(value)) {
    if (dynamic) {
      result[entryKey] = walk(entryValue, direction, "");
      continue;
    }
    result[keys[entryKey] ?? entryKey] = OPAQUE_KEYS.has(entryKey) ? entryValue : walk(entryValue, direction, entryKey);
  }
  return result;
}

export function toWireAgentKeys(value: TeamProtocolV1JsonValue): TeamProtocolV1JsonValue {
  return walk(value, "toWire", "");
}

export function toCurrentAgentKeys(value: TeamProtocolV1JsonValue): TeamProtocolV1JsonValue {
  return walk(value, "toCurrent", "");
}

export function toCurrentAgentKeysObjectForPath(
  path: string,
  value: TeamProtocolV1JsonObject,
): TeamProtocolV1JsonObject {
  return isUntranslatedPath(path) ? value : walkObject(value, "toCurrent", "");
}

export function toWireAgentKeysObjectForPath(path: string, value: TeamProtocolV1JsonObject): TeamProtocolV1JsonObject {
  return isUntranslatedPath(path) ? value : walkObject(value, "toWire", "");
}

const OMIT_JSON = Symbol("omit");

interface WithToJson {
  readonly toJSON: (key: string) => unknown;
}

function isWithToJson(value: unknown): value is WithToJson {
  return typeof value === "object" && value !== null && "toJSON" in value && typeof value.toJSON === "function";
}

function normalizeJsonNumber(value: number): number | null {
  return Number.isFinite(value) ? (value === 0 ? 0 : value) : null;
}

function assignWireProperty(target: TeamProtocolV1JsonObject, key: string, value: TeamProtocolV1JsonValue): void {
  if (key === "__proto__") {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
    return;
  }
  target[key] = value;
}

function wireStringValue(value: string, key: string, translate: boolean): string {
  if (!translate) return value;
  const mapping = CURRENT_TO_WIRE_VALUES[key];
  return mapping?.[value] ?? value;
}

function cloneWireValue(
  value: unknown,
  jsonKey: string,
  wireKey: string,
  translate: boolean,
  ancestors: unknown[],
): TeamProtocolV1JsonValue | typeof OMIT_JSON {
  if (value === null) return null;
  if (typeof value === "string") return wireStringValue(value, wireKey, translate);
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return normalizeJsonNumber(value);
  if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol") return OMIT_JSON;
  if (typeof value === "bigint") {
    const boxed = Object(value);
    if (isWithToJson(boxed)) return cloneNormalizedWireValue(boxed.toJSON(jsonKey), wireKey, translate, ancestors);
    throw new TypeError("Do not know how to serialize a BigInt");
  }
  if (typeof value !== "object") return OMIT_JSON;
  if (isWithToJson(value)) return cloneNormalizedWireValue(value.toJSON(jsonKey), wireKey, translate, ancestors);
  return cloneNormalizedWireValue(value, wireKey, translate, ancestors);
}

function cloneNormalizedWireValue(
  value: unknown,
  wireKey: string,
  translate: boolean,
  ancestors: unknown[],
): TeamProtocolV1JsonValue | typeof OMIT_JSON {
  if (value === null) return null;
  if (typeof value === "string") return wireStringValue(value, wireKey, translate);
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return normalizeJsonNumber(value);
  if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol") return OMIT_JSON;
  if (typeof value === "bigint") throw new TypeError("Do not know how to serialize a BigInt");
  if (typeof value !== "object") return OMIT_JSON;
  if (value instanceof Number) return normalizeJsonNumber(Number(value));
  if (value instanceof String) return wireStringValue(String(value), wireKey, translate);
  if (value instanceof Boolean) return value.valueOf();
  if (ancestors.includes(value)) throw new TypeError("Converting circular structure to JSON");
  ancestors.push(value);
  try {
    if (Array.isArray(value)) {
      const length = value.length;
      const result = new Array<TeamProtocolV1JsonValue>(length);
      for (let index = 0; index < length; index += 1) {
        const element = value[index];
        if (element === null || typeof element === "boolean") {
          result[index] = element;
        } else if (typeof element === "string") {
          result[index] = wireStringValue(element, wireKey, translate);
        } else if (typeof element === "number") {
          result[index] = normalizeJsonNumber(element);
        } else {
          const cloned = cloneWireValue(element, String(index), wireKey, translate, ancestors);
          result[index] = cloned === OMIT_JSON ? null : cloned;
        }
      }
      return result;
    }
    const result: TeamProtocolV1JsonObject = {};
    if (isDynamicRecord(value)) {
      const dynamic = translate && DYNAMIC_MAP_KEYS.has(wireKey);
      const keys = !translate
        ? null
        : wireKey === MARKETPLACE_SOURCE_KEY
          ? CURRENT_TO_WIRE_MARKETPLACE_KEYS
          : CURRENT_TO_WIRE_KEYS;
      for (const propertyKey in value) {
        if (!Object.hasOwn(value, propertyKey)) continue;
        const propertyValue = value[propertyKey];
        const targetKey = dynamic || !keys ? propertyKey : (keys[propertyKey] ?? propertyKey);
        const childTranslate = translate && (dynamic || !OPAQUE_KEYS.has(propertyKey));
        const childWireKey = dynamic ? "" : propertyKey;
        if (propertyValue === null || typeof propertyValue === "boolean") {
          assignWireProperty(result, targetKey, propertyValue);
        } else if (typeof propertyValue === "string") {
          assignWireProperty(result, targetKey, wireStringValue(propertyValue, childWireKey, childTranslate));
        } else if (typeof propertyValue === "number") {
          assignWireProperty(result, targetKey, normalizeJsonNumber(propertyValue));
        } else if (
          propertyValue !== undefined &&
          typeof propertyValue !== "function" &&
          typeof propertyValue !== "symbol"
        ) {
          const cloned = cloneWireValue(propertyValue, propertyKey, childWireKey, childTranslate, ancestors);
          if (cloned !== OMIT_JSON) assignWireProperty(result, targetKey, cloned);
        }
      }
    }
    return result;
  } finally {
    ancestors.pop();
  }
}

export function copyToWireAgentKeys(value: unknown): TeamProtocolV1JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return normalizeJsonNumber(value);
  const copy = cloneWireValue(value, "", "", true, []);
  if (copy === OMIT_JSON) throw new SyntaxError("Value is not valid JSON.");
  return copy;
}

export function copyToWireAgentKeysForPath(path: string, value: unknown): TeamProtocolV1JsonValue {
  return isUntranslatedPath(path) ? copyJsonValue(value) : copyToWireAgentKeys(value);
}
