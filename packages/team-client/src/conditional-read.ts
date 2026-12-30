import {
  CONDITIONAL_READ_NOT_MODIFIED,
  isConditionalReadRevision,
  isConditionalReadRoute,
} from "@openbot/contracts/team-protocol/conditional-read-v1";
import type { TeamProtocolV2Json } from "@openbot/contracts/team-protocol/v2";

const CONDITIONAL_READ_CACHE_ENTRIES = 128;
const CONDITIONAL_READ_CACHE_BYTES = 16 * 1024 * 1024;

export interface ConditionalReadEntry {
  readonly revision: string;
  readonly body: TeamProtocolV2Json;
}

interface StoredConditionalReadEntry {
  readonly entry: ConditionalReadEntry;
  readonly bytes: number;
}

export class ConditionalReadCache {
  readonly #entries = new Map<string, StoredConditionalReadEntry>();
  #totalBytes = 0;

  held(key: string): ConditionalReadEntry | undefined {
    const stored = this.#entries.get(key);
    if (!stored) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, stored);
    return stored.entry;
  }

  store(key: string, revision: string, body: TeamProtocolV2Json): void {
    this.forget(key);
    const bytes = estimateJsonBytes(body);
    if (bytes > CONDITIONAL_READ_CACHE_BYTES) return;
    const entry: ConditionalReadEntry = { revision, body: cloneTeamJson(body) };
    this.#entries.set(key, { entry, bytes });
    this.#totalBytes += bytes;
    while (this.#entries.size > CONDITIONAL_READ_CACHE_ENTRIES || this.#totalBytes > CONDITIONAL_READ_CACHE_BYTES) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) return;
      this.forget(oldest);
    }
  }

  forget(key: string): void {
    const existing = this.#entries.get(key);
    if (!existing) return;
    this.#totalBytes -= existing.bytes;
    this.#entries.delete(key);
  }
}

interface ConditionalReadCacheStore<Owner> {
  get(owner: Owner): ConditionalReadCache | undefined;
  set(owner: Owner, cache: ConditionalReadCache): unknown;
}

export function conditionalReadCacheFor<Owner>(
  caches: ConditionalReadCacheStore<Owner>,
  owner: Owner,
): ConditionalReadCache {
  const known = caches.get(owner);
  if (known) return known;
  const cache = new ConditionalReadCache();
  caches.set(owner, cache);
  return cache;
}

export function conditionalReadBody(entry: ConditionalReadEntry): TeamProtocolV2Json {
  return cloneTeamJson(entry.body);
}

function cloneTeamJson(value: TeamProtocolV2Json): TeamProtocolV2Json {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const copy = new Array<TeamProtocolV2Json>(value.length);
    for (let index = 0; index < value.length; index += 1) {
      const item = value[index];
      if (item !== undefined) copy[index] = cloneTeamJson(item);
    }
    return copy;
  }
  const copy: { [key: string]: TeamProtocolV2Json } = {};
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    const nested = value[key];
    if (nested === undefined) continue;
    if (key === "__proto__") {
      Object.defineProperty(copy, key, {
        value: cloneTeamJson(nested),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else {
      copy[key] = cloneTeamJson(nested);
    }
  }
  return copy;
}

function estimateJsonBytes(value: TeamProtocolV2Json): number {
  if (value === null || typeof value === "boolean" || typeof value === "number") return 8;
  if (typeof value === "string") return 16 + value.length * 2;
  if (Array.isArray(value)) {
    let bytes = 32;
    for (const item of value) bytes += estimateJsonBytes(item);
    return bytes;
  }
  let bytes = 48;
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    const nested = value[key];
    if (nested !== undefined) bytes += 16 + key.length * 2 + estimateJsonBytes(nested);
  }
  return bytes;
}

export function conditionalReadKey(method: string, path: string, body: string): string {
  return `${method.toUpperCase()} ${path} ${body}`;
}

export interface ConditionalRead {
  readonly cache: ConditionalReadCache;
  readonly key: string;
  readonly held: ConditionalReadEntry | undefined;
}

export function startConditionalRead(
  cache: ConditionalReadCache | undefined,
  method: string,
  path: string,
  body: string,
): ConditionalRead | null {
  if (!cache || !isConditionalReadRoute(method, path)) return null;
  const key = conditionalReadKey(method, path, body);
  return { cache, key, held: cache.held(key) };
}

function rememberConditionalRead(
  conditional: ConditionalRead | null,
  revision: unknown,
  body: TeamProtocolV2Json,
): void {
  if (!conditional) return;
  if (isConditionalReadRevision(revision)) conditional.cache.store(conditional.key, revision, body);
  else conditional.cache.forget(conditional.key);
}

export function conditionalWire(
  conditional: ConditionalRead | null,
  status: number,
  body: TeamProtocolV2Json,
  revision: unknown,
): { status: number; body: TeamProtocolV2Json } | null {
  if (status === CONDITIONAL_READ_NOT_MODIFIED) {
    return conditional?.held === undefined ? null : { status: 200, body: conditionalReadBody(conditional.held) };
  }
  if (status === 200) rememberConditionalRead(conditional, revision, body);
  return { status, body };
}
