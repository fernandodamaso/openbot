import type { McpKeyValue, McpServerConfig } from "@openbot/contracts/ipc";
import { MASKED_VALUE } from "@openbot/contracts/masked-text";
import {
  isSecretName,
  type LogValue,
  longestSpacedValue,
  redactPostText,
  redactText,
  registerSecretValue,
  secretHoldBackLength,
  toSecretSafeValue,
  wholeTokenMask,
} from "@openbot/logging";
import { mcpEnvironment } from "./mcp-provider-shapes";

const MASK = MASKED_VALUE;

export function redactMcpSecrets(text: string, config: McpServerConfig): string {
  return redactMcpValues(text, mcpSecretValues([config]));
}

export function redactMcpValues(text: string, values: Iterable<string>, rules = redactText): string {
  return rules(maskWithCompiled(text, compileMask(values)));
}

export function redactMcpRecord(record: unknown, values: Iterable<string>): LogValue {
  const compiled = compileMask(values);
  const safe = toSecretSafeValue(record);
  if (!compiled.pattern) return safe;
  const mask = (value: LogValue): LogValue => {
    if (typeof value === "string") return maskWithCompiled(value, compiled);
    if (typeof value === "number") {
      if (Number.isInteger(value) && value > -100 && value < 1000) return value;
      const text = String(value);
      const masked = maskWithCompiled(text, compiled);
      return masked === text ? value : masked;
    }
    if (Array.isArray(value)) return value.map(mask);
    if (value === null || typeof value !== "object") return value;
    const result: { [key: string]: LogValue } = {};
    for (const [key, entry] of Object.entries(value)) {
      const maskedKey = maskWithCompiled(key, compiled);
      const maskedEntry = mask(entry);
      if (maskedKey === "__proto__") {
        Object.defineProperty(result, maskedKey, {
          value: maskedEntry,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      } else {
        result[maskedKey] = maskedEntry;
      }
    }
    return result;
  };
  return mask(safe);
}

export function redactMcpModelText(text: string, values: Iterable<string>): string {
  const masked = [...values].filter(isMaskedValue);
  return wholeTokenMask(masked, MASK)(redactPostText(text, masked));
}

export interface ModelTextMask {
  mask(text: string): string;
  readonly holdBack: number;
}

export function modelTextMask(values: readonly string[]): ModelTextMask {
  const masked = values.filter(isMaskedValue);
  const maskWholeValues = wholeTokenMask(masked, MASK);
  const longestValue = longestSpacedValue(values);
  return {
    mask: (text) => maskWholeValues(redactPostText(text, masked)),
    get holdBack() {
      return Math.max(secretHoldBackLength(), longestValue);
    },
  };
}

interface CompiledMask {
  readonly length: number;
  readonly values: readonly string[];
  readonly pattern: RegExp | null;
}

const MIN_MASKED_VALUE_LENGTH = 4;
const CONFIG_LITERALS = new Set(["true", "false", "null", "none"]);
const REGEXP_SPECIAL = /[.*+?^${}()|[\]\\]/gu;
const EMPTY_MASK_VALUES: readonly string[] = [];
const compiledMasks = new WeakMap<readonly string[], CompiledMask>();

function isMaskedValue(value: string): boolean {
  const length = value.length;
  if (length < MIN_MASKED_VALUE_LENGTH) return false;
  if (length > 5) return true;
  return !CONFIG_LITERALS.has(value.toLowerCase());
}

function compileMask(values: Iterable<string>): CompiledMask {
  if (Array.isArray(values)) {
    const cached = compiledMasks.get(values);
    if (cached !== undefined && cached.length === values.length) return cached;
    const compiled = buildMask(values, values.length);
    compiledMasks.set(values, compiled);
    return compiled;
  }
  return buildMask(values, 0);
}

function buildMask(values: Iterable<string>, length: number): CompiledMask {
  const filtered: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (!isMaskedValue(value) || seen.has(value)) continue;
    seen.add(value);
    filtered.push(value);
  }
  if (filtered.length === 0) return { length, values: EMPTY_MASK_VALUES, pattern: null };
  const longestFirst = [...filtered].sort((left, right) => right.length - left.length);
  return {
    length,
    values: filtered,
    pattern: new RegExp(longestFirst.map((value) => value.replace(REGEXP_SPECIAL, "\\$&")).join("|")),
  };
}

function maskWithCompiled(text: string, compiled: CompiledMask): string {
  const pattern = compiled.pattern;
  if (!pattern || text.length < MIN_MASKED_VALUE_LENGTH || !pattern.test(text)) return text;
  let result = text;
  for (const value of compiled.values) {
    if (result.includes(value)) result = result.split(value).join(MASK);
  }
  return result;
}

export function registerMcpSecretValues(config: McpServerConfig): void {
  for (const [name, value] of Object.entries(mcpEnvironment(config))) {
    if (isSecretName(name)) registerSecretValue(value);
  }
  for (const pair of config.headers) {
    if (isSecretName(pair.key)) registerSecretValue(pair.value);
  }
}

export function withJsonForms(values: readonly string[]): string[] {
  return values.flatMap((value) => [value, JSON.stringify(value).slice(1, -1)]);
}

export function mcpSecretValues(configs: readonly McpServerConfig[]): string[] {
  const values = new Set<string>();
  for (const config of configs) {
    for (const [name, value] of Object.entries(mcpEnvironment(config))) {
      if (!isInheritedProfileValue(name, value)) values.add(value);
    }
    for (const pair of config.headers) values.add(pair.value);
    for (const value of urlQueryValues(config.url)) values.add(value);
  }
  return [...values].filter((value) => value.length >= 4);
}

export function mcpModelTextValues(configs: readonly McpServerConfig[]): string[] {
  const shown = mcpShownServerOrigins(configs);
  return mcpSecretValues(configs).filter((value) => !shown.has(value));
}

export function mcpShownServerOrigins(configs: readonly McpServerConfig[]): Set<string> {
  const origins = new Set<string>();
  const masked = new Set<string>();
  for (const config of configs) {
    const named: [string, string][] = [
      ...Object.entries(mcpEnvironment(config)),
      ...config.headers.map((pair): [string, string] => [pair.key, pair.value]),
    ];
    for (const [name, value] of named) {
      if (!isSecretName(name) && isServerOrigin(value)) origins.add(value);
      else masked.add(value);
    }
    for (const value of urlQueryValues(config.url)) masked.add(value);
  }
  for (const value of masked) origins.delete(value);
  return origins;
}

function isServerOrigin(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { origin, protocol } = new URL(value);
  return (protocol === "https:" || protocol === "http:") && (value === origin || value === `${origin}/`);
}

const USER_PROFILE_VARIABLES = new Set([
  "HOME",
  "USER",
  "LOGNAME",
  "TMPDIR",
  "PATH",
  "SHELL",
  "USERNAME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "SYSTEMROOT",
  "WINDIR",
]);

function isUserProfileVariable(name: string): boolean {
  return USER_PROFILE_VARIABLES.has(name.toUpperCase());
}

export function isInheritedProfileValue(name: string, value: string): boolean {
  return isUserProfileVariable(name) && process.env[name] === value;
}

export interface WatchedMcpEnvironment {
  readonly names: readonly string[];
  readonly values: readonly (string | undefined)[];
}

const EMPTY_WATCHED_ENVIRONMENT: WatchedMcpEnvironment = { names: [], values: [] };

export function watchedMcpEnvironment(configs: readonly McpServerConfig[]): WatchedMcpEnvironment {
  let seen: Set<string> | null = null;
  let names: string[] | null = null;
  let values: (string | undefined)[] | null = null;
  const watch = (name: string) => {
    if (seen?.has(name)) return;
    if (!seen) {
      seen = new Set();
      names = [];
      values = [];
    }
    seen.add(name);
    names?.push(name);
    values?.push(process.env[name]);
  };
  for (let index = 0; index < configs.length; index += 1) {
    const config = configs[index];
    if (!config) continue;
    for (let i = 0; i < config.envPassthrough.length; i += 1) {
      const name = config.envPassthrough[i];
      if (name !== undefined) watch(name);
    }
    for (let i = 0; i < config.env.length; i += 1) {
      const pair = config.env[i];
      if (pair && isUserProfileVariable(pair.key)) watch(pair.key);
    }
  }
  return names && values ? { names, values } : EMPTY_WATCHED_ENVIRONMENT;
}

export function isCurrentWatchedEnvironment(environment: WatchedMcpEnvironment): boolean {
  const { names, values } = environment;
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index];
    if (name !== undefined && process.env[name] !== values[index]) return false;
  }
  return true;
}

function sameStringList(left: readonly string[], right: readonly string[]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false;
  return true;
}

function sameKeyValueList(left: readonly McpKeyValue[], right: readonly McpKeyValue[]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === b) continue;
    if (!a || !b || a.key !== b.key || a.value !== b.value) return false;
  }
  return true;
}

export function sameMcpServerConfig(left: McpServerConfig | null, right: McpServerConfig | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.id === right.id &&
    left.name === right.name &&
    left.transport === right.transport &&
    left.enabled === right.enabled &&
    left.command === right.command &&
    left.workingDirectory === right.workingDirectory &&
    left.url === right.url &&
    sameStringList(left.args, right.args) &&
    sameStringList(left.envPassthrough, right.envPassthrough) &&
    sameKeyValueList(left.env, right.env) &&
    sameKeyValueList(left.headers, right.headers)
  );
}

export function sameMcpServerConfigList(left: readonly McpServerConfig[], right: readonly McpServerConfig[]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (!sameMcpServerConfig(left[index] ?? null, right[index] ?? null)) return false;
  }
  return true;
}

function urlQueryValues(url: string): string[] {
  if (!url) return [];
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return [];
  }
  if (!parsed.search) return [];
  return [parsed.search.slice(1)];
}
