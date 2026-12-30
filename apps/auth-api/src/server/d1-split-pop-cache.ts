const POP_CACHE_ORIGIN = "https://openbot.run";

export interface CachedSplitTruth<Truth extends string> {
  readonly truth: Truth;
  readonly at: number;
  readonly ttl: number;
}

export interface SplitPopTruthCacheOptions<Split extends string> {
  readonly cacheName: string;
  readonly path: string;
  readonly splitTruth: Split;
  readonly maxTtlMs: number;
}

export interface SplitPopTruthCache<Truth extends string> {
  read(sharedKey: string): Promise<CachedSplitTruth<Truth> | null>;
  write(sharedKey: string, entry: CachedSplitTruth<Truth>): Promise<void>;
  delete(sharedKey: string): Promise<void>;
}

export function splitPopTruthCache<Split extends string>(
  options: SplitPopTruthCacheOptions<Split>,
): SplitPopTruthCache<"main" | Split> {
  type Truth = "main" | Split;
  const requestFor = (sharedKey: string) =>
    new Request(`${POP_CACHE_ORIGIN}${options.path}${encodeURIComponent(sharedKey)}`);

  const parse = (value: unknown): CachedSplitTruth<Truth> | null => {
    if (!value || typeof value !== "object") return null;
    if (!("truth" in value) || !("at" in value) || !("ttl" in value)) return null;
    const { truth, at, ttl } = value;
    const parsedTruth = truth === "main" ? "main" : truth === options.splitTruth ? options.splitTruth : null;
    if (parsedTruth === null) return null;
    if (typeof at !== "number" || !Number.isFinite(at)) return null;
    if (typeof ttl !== "number" || !Number.isFinite(ttl) || ttl <= 0 || ttl > options.maxTtlMs) return null;
    return { truth: parsedTruth, at, ttl };
  };

  const open = async (): Promise<Cache | null> => {
    if (typeof caches === "undefined") return null;
    try {
      return await caches.open(options.cacheName);
    } catch {
      return null;
    }
  };

  return {
    read: async (sharedKey) => {
      const cache = await open();
      if (!cache) return null;
      try {
        const response = await cache.match(requestFor(sharedKey));
        if (!response) return null;
        const parsed = parse(await response.json());
        if (!parsed) return null;
        const age = Date.now() - parsed.at;
        return age >= 0 && age < parsed.ttl ? parsed : null;
      } catch {
        return null;
      }
    },
    write: async (sharedKey, entry) => {
      const cache = await open();
      if (!cache) return;
      const remainingMs = entry.ttl - Math.max(0, Date.now() - entry.at);
      if (remainingMs <= 0) return;
      const maxAge = Math.max(1, Math.ceil(remainingMs / 1000));
      try {
        await cache.put(
          requestFor(sharedKey),
          new Response(JSON.stringify(entry), {
            headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${maxAge}` },
          }),
        );
      } catch {
        return;
      }
    },
    delete: async (sharedKey) => {
      const cache = await open();
      if (!cache) return;
      try {
        await cache.delete(requestFor(sharedKey));
      } catch {
        return;
      }
    },
  };
}
