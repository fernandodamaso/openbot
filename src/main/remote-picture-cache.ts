import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AVATAR_MIME_TYPES,
  avatarFileExtension,
  isAvatarMimeType,
  isValidAvatarImage,
} from "@openbot/contracts/avatar-images";
import { Effect, Semaphore } from "effect";

const REMOTE_PICTURES_PER_SERVER = 400;
const MAX_MEMORY_PICTURES = 128;
const MAX_MEMORY_BYTES = 16 * 1024 * 1024;
const MAX_HASH_CACHE_ENTRIES = 512;

export interface RemotePicture {
  bytes: Uint8Array;
  mimeType: string;
}

interface RemotePictureKey {
  account: string;
  serverId: string;
  kind: "agent" | "channel";
  id: string;
  version: string;
}

interface MemoryEntry {
  account: string;
  serverId: string;
  pictureSlot: string;
  picture: RemotePicture;
  bytes: number;
}

interface ServerDirectoryIndex {
  accountHash: string;
  serverId: string;
  entries: Map<string, number>;
  byPicture: Map<string, Set<string>>;
  statLoaded: boolean;
  dirExists: boolean;
}

interface PendingIndexLoad {
  accountHash: string;
  serverId: string;
  promise: Promise<ServerDirectoryIndex>;
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function isMissingPathError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

export class RemotePictureCache {
  readonly #root: string;
  readonly #changes = Semaphore.makeUnsafe(1);
  readonly #generations = new Map<string, number>();
  readonly #pendingForgets = new Map<string, number>();
  readonly #memory = new Map<string, MemoryEntry>();
  readonly #memoryByPicture = new Map<string, string>();
  readonly #indexes = new Map<string, ServerDirectoryIndex>();
  readonly #indexLoads = new Map<string, PendingIndexLoad>();
  readonly #hashCache = new Map<string, string>();
  #memoryBytes = 0;
  #pendingClears = 0;
  #epoch = 0;
  #account: string | null = null;
  #accountName: string | null = null;
  #diskAccount: string | null = null;

  constructor(root: string) {
    this.#root = root;
  }

  token(serverId: string): string {
    return `${this.#epoch}:${this.#generations.get(serverId) ?? 0}`;
  }

  readonly read = Effect.fn("RemotePictures.read")(function* (this: RemotePictureCache, key: RemotePictureKey) {
    const accountHash = this.#hashCached(key.account);
    const switched = this.#switchAccount(accountHash, key.account);
    if (this.#isDeleting(key.serverId)) return null;
    if (switched || this.#diskAccount !== accountHash) {
      yield* this.#changes.withPermit(
        Effect.tryPromise(async () => {
          if (this.#account !== accountHash || this.#isDeleting(key.serverId)) return;
          await this.#pruneOtherAccounts(accountHash);
        }).pipe(Effect.ignore),
      );
      if (this.#account !== accountHash || this.#isDeleting(key.serverId)) return null;
    }
    const cached = this.#readMemory(key);
    if (cached) return cached;
    const token = this.token(key.serverId);
    const directory = this.#serverDirectory(accountHash, key.serverId);
    const index = yield* Effect.tryPromise(() => this.#ensureIndex(directory, accountHash, key.serverId, token)).pipe(
      Effect.catch(() => Effect.succeed(null)),
    );
    if (!index || this.#account !== accountHash || this.#isDeleting(key.serverId) || this.token(key.serverId) !== token)
      return null;
    const stem = `${pictureHash(key)}.${hash(key.version)}`;
    for (const mimeType of AVATAR_MIME_TYPES) {
      const name = `${stem}.${avatarFileExtension(mimeType)}`;
      if (!index.entries.has(name)) continue;
      const bytes = yield* Effect.tryPromise(() => readFile(join(directory, name))).pipe(
        Effect.catch(() => Effect.succeed(null)),
      );
      if (this.#account !== accountHash || this.#isDeleting(key.serverId) || this.token(key.serverId) !== token)
        return null;
      if (bytes && isValidAvatarImage(mimeType, bytes)) {
        const picture: RemotePicture = { bytes: new Uint8Array(bytes), mimeType };
        this.#rememberMemory(key, picture);
        return picture;
      }
      removeIndexEntry(index, name);
    }
    return null;
  });

  readonly write = Effect.fn("RemotePictures.write")(function* (
    this: RemotePictureCache,
    key: RemotePictureKey,
    picture: RemotePicture,
    token: string,
  ) {
    const { mimeType, bytes } = picture;
    if (!isAvatarMimeType(mimeType) || !isValidAvatarImage(mimeType, bytes)) return;
    if (this.token(key.serverId) !== token) return;
    const accountHash = this.#hashCached(key.account);
    const switched = this.#switchAccount(accountHash, key.account);
    const effectiveToken = switched ? this.token(key.serverId) : token;
    if (!this.#isDeleting(key.serverId)) this.#rememberMemory(key, picture);
    yield* this.#changes.withPermit(
      Effect.tryPromise(async () => {
        if (
          this.#account !== accountHash ||
          this.#isDeleting(key.serverId) ||
          this.token(key.serverId) !== effectiveToken
        )
          return;
        await this.#pruneOtherAccounts(accountHash);
        const directory = this.#serverDirectory(accountHash, key.serverId);
        const index = await this.#ensureIndex(directory, accountHash, key.serverId, effectiveToken);
        if (
          this.#account !== accountHash ||
          this.#isDeleting(key.serverId) ||
          this.token(key.serverId) !== effectiveToken
        )
          return;
        if (!index.dirExists) {
          await mkdir(directory, { recursive: true });
          index.dirExists = true;
        }
        const picHash = pictureHash(key);
        const name = `${picHash}.${hash(key.version)}.${avatarFileExtension(mimeType)}`;
        const temporary = join(directory, `${randomUUID()}.tmp`);
        try {
          try {
            await writeFile(temporary, bytes);
          } catch (error) {
            if (isMissingPathError(error)) {
              index.dirExists = false;
              await mkdir(directory, { recursive: true });
              index.dirExists = true;
              await writeFile(temporary, bytes);
            } else {
              throw error;
            }
          }
          await rename(temporary, join(directory, name));
        } finally {
          await rm(temporary, { force: true });
        }
        if (
          this.#account !== accountHash ||
          this.#isDeleting(key.serverId) ||
          this.token(key.serverId) !== effectiveToken
        ) {
          await rm(join(directory, name), { force: true });
          return;
        }
        this.#rememberMemory(key, picture);
        const toDelete: string[] = [];
        const existingGroup = index.byPicture.get(picHash);
        if (existingGroup) {
          for (const entry of existingGroup) {
            if (entry !== name) toDelete.push(entry);
          }
          for (const entry of toDelete) removeIndexEntry(index, entry);
        }
        addIndexEntry(index, name, picHash, Date.now());
        if (index.entries.size > REMOTE_PICTURES_PER_SERVER) {
          if (!index.statLoaded) await hydrateIndexMtimes(directory, index);
          for (const candidate of index.entries.keys()) {
            if (index.entries.size <= REMOTE_PICTURES_PER_SERVER) break;
            if (candidate === name) continue;
            removeIndexEntry(index, candidate);
            toDelete.push(candidate);
          }
        }
        for (const entry of toDelete) await rm(join(directory, entry), { force: true });
      }).pipe(Effect.ignore),
    );
  });

  forget(serverId: string): Effect.Effect<void> {
    this.#generations.set(serverId, (this.#generations.get(serverId) ?? 0) + 1);
    this.#evictMemoryForServer(serverId);
    this.#evictIndexesForServer(serverId);
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        this.#pendingForgets.set(serverId, (this.#pendingForgets.get(serverId) ?? 0) + 1);
        this.#evictMemoryForServer(serverId);
        this.#evictIndexesForServer(serverId);
      }),
      () =>
        this.#changes.withPermit(
          Effect.tryPromise(async () => {
            for (const account of await readdir(this.#root).catch(() => []))
              await rm(this.#serverDirectory(account, serverId), { recursive: true, force: true });
          }).pipe(Effect.ignore),
        ),
      () =>
        Effect.sync(() => {
          this.#evictMemoryForServer(serverId);
          this.#evictIndexesForServer(serverId);
          const remaining = (this.#pendingForgets.get(serverId) ?? 1) - 1;
          if (remaining <= 0) this.#pendingForgets.delete(serverId);
          else this.#pendingForgets.set(serverId, remaining);
        }),
    );
  }

  clear(): Effect.Effect<void> {
    this.#epoch += 1;
    this.#account = null;
    this.#accountName = null;
    this.#diskAccount = null;
    this.#clearInMemoryState();
    this.#hashCache.clear();
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        this.#pendingClears += 1;
        this.#clearInMemoryState();
      }),
      () =>
        this.#changes.withPermit(
          Effect.tryPromise(() => rm(this.#root, { recursive: true, force: true })).pipe(Effect.ignore),
        ),
      () =>
        Effect.sync(() => {
          this.#clearInMemoryState();
          this.#diskAccount = null;
          this.#pendingClears = Math.max(0, this.#pendingClears - 1);
        }),
    );
  }

  #isDeleting(serverId: string): boolean {
    return this.#pendingClears > 0 || (this.#pendingForgets.get(serverId) ?? 0) > 0;
  }

  #clearInMemoryState(): void {
    this.#memory.clear();
    this.#memoryByPicture.clear();
    this.#memoryBytes = 0;
    this.#indexes.clear();
    this.#indexLoads.clear();
  }

  #switchAccount(accountHash: string, accountName: string): boolean {
    if (this.#account === accountHash) return false;
    const hadPrevious = this.#account !== null;
    this.#account = accountHash;
    this.#accountName = accountName;
    if (hadPrevious) {
      this.#epoch += 1;
      this.#evictMemoryExceptAccount(accountName);
      this.#evictIndexesExceptAccount(accountHash);
    }
    return hadPrevious;
  }

  #hashCached(value: string): string {
    const cached = this.#hashCache.get(value);
    if (cached !== undefined) return cached;
    const computed = hash(value);
    if (this.#hashCache.size >= MAX_HASH_CACHE_ENTRIES) this.#hashCache.clear();
    this.#hashCache.set(value, computed);
    return computed;
  }

  #serverDirectory(accountHash: string, serverId: string): string {
    return join(this.#root, accountHash, this.#hashCached(serverId));
  }

  #readMemory(key: RemotePictureKey): RemotePicture | null {
    const memKey = memoryKey(key);
    const entry = this.#memory.get(memKey);
    if (!entry) return null;
    this.#memory.delete(memKey);
    this.#memory.set(memKey, entry);
    return entry.picture;
  }

  #rememberMemory(key: RemotePictureKey, picture: RemotePicture): void {
    const size = picture.bytes.byteLength;
    if (size > MAX_MEMORY_BYTES) return;
    if (this.#accountName !== null && this.#accountName !== key.account) return;
    const memKey = memoryKey(key);
    const slot = pictureSlot(key);
    const previousKey = this.#memoryByPicture.get(slot);
    if (previousKey !== undefined && previousKey !== memKey) this.#deleteMemoryKey(previousKey);
    const existing = this.#memory.get(memKey);
    if (existing) {
      this.#memoryBytes -= existing.bytes;
      this.#memory.delete(memKey);
    }
    this.#memory.set(memKey, { account: key.account, serverId: key.serverId, pictureSlot: slot, picture, bytes: size });
    this.#memoryByPicture.set(slot, memKey);
    this.#memoryBytes += size;
    while (this.#memory.size > MAX_MEMORY_PICTURES || this.#memoryBytes > MAX_MEMORY_BYTES) {
      const oldest = this.#memory.keys().next().value;
      if (oldest === undefined) break;
      this.#deleteMemoryKey(oldest);
    }
  }

  #deleteMemoryKey(memKey: string): void {
    const entry = this.#memory.get(memKey);
    if (!entry) return;
    this.#memory.delete(memKey);
    this.#memoryBytes -= entry.bytes;
    if (this.#memoryByPicture.get(entry.pictureSlot) === memKey) this.#memoryByPicture.delete(entry.pictureSlot);
  }

  #evictMemoryForServer(serverId: string): void {
    for (const [memKey, entry] of this.#memory) {
      if (entry.serverId === serverId) this.#deleteMemoryKey(memKey);
    }
  }

  #evictMemoryExceptAccount(account: string): void {
    for (const [memKey, entry] of this.#memory) {
      if (entry.account !== account) this.#deleteMemoryKey(memKey);
    }
  }

  #evictIndexesForServer(serverId: string): void {
    for (const [directory, index] of this.#indexes) {
      if (index.serverId === serverId) this.#indexes.delete(directory);
    }
    for (const [directory, pending] of this.#indexLoads) {
      if (pending.serverId === serverId) this.#indexLoads.delete(directory);
    }
  }

  #evictIndexesExceptAccount(accountHash: string): void {
    for (const [directory, index] of this.#indexes) {
      if (index.accountHash !== accountHash) this.#indexes.delete(directory);
    }
    for (const [directory, pending] of this.#indexLoads) {
      if (pending.accountHash !== accountHash) this.#indexLoads.delete(directory);
    }
  }

  async #ensureIndex(
    directory: string,
    accountHash: string,
    serverId: string,
    token: string,
  ): Promise<ServerDirectoryIndex> {
    const existing = this.#indexes.get(directory);
    if (existing) return existing;
    const inflight = this.#indexLoads.get(directory);
    if (inflight) return inflight.promise;
    const promise = (async () => {
      let dirExists = true;
      const rawNames: string[] = await readdir(directory).catch(() => {
        dirExists = false;
        return [];
      });
      const entries = new Map<string, number>();
      const byPicture = new Map<string, Set<string>>();
      for (const name of rawNames) {
        if (name.endsWith(".tmp")) continue;
        entries.set(name, 0);
        const prefix = picturePrefixOf(name);
        if (prefix) addPictureGroup(byPicture, prefix, name);
      }
      const index: ServerDirectoryIndex = {
        accountHash,
        serverId,
        entries,
        byPicture,
        statLoaded: entries.size === 0,
        dirExists,
      };
      if (this.#account === accountHash && !this.#isDeleting(serverId) && this.token(serverId) === token) {
        this.#indexes.set(directory, index);
      }
      return index;
    })().finally(() => {
      if (this.#indexLoads.get(directory)?.promise === promise) this.#indexLoads.delete(directory);
    });
    this.#indexLoads.set(directory, { accountHash, serverId, promise });
    return promise;
  }

  async #pruneOtherAccounts(accountHash: string): Promise<void> {
    if (this.#diskAccount === accountHash) return;
    const entries = await readdir(this.#root).catch(() => []);
    for (const entry of entries)
      if (entry !== accountHash) await rm(join(this.#root, entry), { recursive: true, force: true });
    this.#diskAccount = accountHash;
  }
}

function memoryKey(key: RemotePictureKey): string {
  return `${key.account}\0${key.serverId}\0${key.kind}\0${key.id}\0${key.version}`;
}

function pictureSlot(key: RemotePictureKey): string {
  return `${key.account}\0${key.serverId}\0${key.kind}\0${key.id}`;
}

function pictureHash(key: RemotePictureKey): string {
  return hash(JSON.stringify([key.kind, key.id]));
}

function picturePrefixOf(name: string): string | null {
  const dot = name.indexOf(".");
  return dot > 0 ? name.slice(0, dot) : null;
}

function addPictureGroup(byPicture: Map<string, Set<string>>, picHash: string, name: string): void {
  let group = byPicture.get(picHash);
  if (!group) {
    group = new Set();
    byPicture.set(picHash, group);
  }
  group.add(name);
}

function addIndexEntry(index: ServerDirectoryIndex, name: string, picHash: string, mtimeMs: number): void {
  index.entries.delete(name);
  index.entries.set(name, mtimeMs);
  addPictureGroup(index.byPicture, picHash, name);
}

function removeIndexEntry(index: ServerDirectoryIndex, name: string): void {
  index.entries.delete(name);
  const picHash = picturePrefixOf(name);
  if (!picHash) return;
  const group = index.byPicture.get(picHash);
  if (!group) return;
  group.delete(name);
  if (group.size === 0) index.byPicture.delete(picHash);
}

async function hydrateIndexMtimes(directory: string, index: ServerDirectoryIndex): Promise<void> {
  const aged = await Promise.all(
    [...index.entries].map(async ([name, knownTime]) => ({
      name,
      time:
        knownTime > 0
          ? knownTime
          : await stat(join(directory, name)).then(
              (file) => file.mtimeMs,
              () => 0,
            ),
    })),
  );
  aged.sort((left, right) => left.time - right.time);
  index.entries.clear();
  for (const { name, time } of aged) index.entries.set(name, time);
  index.statLoaded = true;
}
