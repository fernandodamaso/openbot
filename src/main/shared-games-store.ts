import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { isIdentifier } from "@openbot/contracts/ipc-bounded-values";
import { type DynamicRecord, isBoolean, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { isStudioExploreCategory, type StudioExploreCategory } from "@openbot/contracts/studio-explore";
import { Effect, Semaphore } from "effect";
import { writeFileAtomically } from "../backend/atomic-json-file";
import { type StoredStateFailure, storedIO, toStoredStateFailure } from "../backend/stored-state-effects";
import { readVersionedJsonFile, type VersionedJsonFormat } from "../backend/versioned-json-store";
import { isLiveKeys, type LiveKeys } from "./studio-live-link";

export const SHARED_GAMES_FILE = "openbot-shared-games-v1.json";
const STORED_VERSION = 1;

export interface SharedGameExplore {
  appId: string;
  title: string;
  description: string;
  category: StudioExploreCategory;
  coverUrl: string | null;
  coverAspectRatio: number;
  allowsRemix: boolean;
  remixes: number;
  featured: boolean;
  updatedAt: string;
}

export interface SharedGame {
  siteId: string;
  url: string;
  expiresAt: number;
  contentHash: string;
  live?: LiveKeys | undefined;
  liveCreditCap?: number | undefined;
  remix?: boolean | undefined;
  remixHash?: string | undefined;
  stopped?: boolean | undefined;
  explore?: SharedGameExplore | undefined;
}

interface SharedGames {
  games: ReadonlyMap<string, SharedGame>;
  deletes: ReadonlyMap<string, number>;
  remixable: ReadonlySet<string>;
  copied: ReadonlySet<string>;
}

function isSharedGameExplore(value: unknown): value is SharedGameExplore {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.appId) &&
    isString(value.title) &&
    isString(value.description) &&
    isStudioExploreCategory(value.category) &&
    (value.coverUrl === null || isString(value.coverUrl)) &&
    isNumber(value.coverAspectRatio) &&
    Number.isFinite(value.coverAspectRatio) &&
    isBoolean(value.allowsRemix) &&
    isNumber(value.remixes) &&
    Number.isInteger(value.remixes) &&
    value.remixes >= 0 &&
    isBoolean(value.featured) &&
    isString(value.updatedAt)
  );
}

function isSharedGame(value: unknown): value is SharedGame {
  return (
    isDynamicRecord(value) &&
    isString(value.siteId) &&
    isString(value.url) &&
    isNumber(value.expiresAt) &&
    isString(value.contentHash) &&
    (value.live === undefined || isLiveKeys(value.live)) &&
    (value.liveCreditCap === undefined ||
      (isNumber(value.liveCreditCap) && Number.isSafeInteger(value.liveCreditCap) && value.liveCreditCap >= 0)) &&
    (value.remix === undefined || isBoolean(value.remix)) &&
    (value.remixHash === undefined || isString(value.remixHash)) &&
    (value.stopped === undefined || isBoolean(value.stopped)) &&
    (value.explore === undefined || isSharedGameExplore(value.explore))
  );
}

function decodeAgentIds(value: unknown): ReadonlySet<string> {
  return new Set(Array.isArray(value) ? value.filter((id): id is string => isIdentifier(id)) : []);
}

function decodeSharedGames({ games, deletes, remixable, copied }: DynamicRecord): SharedGames {
  if (!isDynamicRecord(games) || !isDynamicRecord(deletes)) throw new Error("Invalid shared games file.");
  const decoded = new Map<string, SharedGame>();
  for (const [agentId, game] of Object.entries(games))
    if (isIdentifier(agentId) && isSharedGame(game)) decoded.set(agentId, game);
  const pending = new Map<string, number>();
  for (const [siteId, expiresAt] of Object.entries(deletes)) if (isNumber(expiresAt)) pending.set(siteId, expiresAt);
  return {
    games: decoded,
    deletes: pending,
    remixable: decodeAgentIds(remixable),
    copied: decodeAgentIds(copied),
  };
}

const FORMAT: VersionedJsonFormat<SharedGames> = {
  current: STORED_VERSION,
  releases: { 1: decodeSharedGames },
};

export class SharedGamesStore {
  readonly #path: string;
  readonly #writes = Semaphore.makeUnsafe(1);
  #writePath: string;
  #state: SharedGames = { games: new Map(), deletes: new Map(), remixable: new Set(), copied: new Set() };

  constructor(path: string) {
    this.#path = path;
    this.#writePath = path;
  }

  readonly initialize = Effect.fn("SharedGames.initialize")(function* (this: SharedGamesStore) {
    yield* storedIO(() => mkdir(dirname(this.#path), { recursive: true, mode: 0o700 }));
    const loaded = yield* readVersionedJsonFile(this.#path, FORMAT);
    this.#writePath = loaded.writePath;
    if (loaded.value) this.#state = loaded.value;
  }).bind(this);

  get(agentId: string): SharedGame | undefined {
    return this.#state.games.get(agentId);
  }

  liveGames(): [agentId: string, game: SharedGame][] {
    return [...this.#state.games].filter(([, game]) => game.live);
  }

  allGames(): [agentId: string, game: SharedGame][] {
    return [...this.#state.games];
  }

  endingSites(before: number): string[] {
    return [...this.#state.games.values()]
      .filter(({ expiresAt, stopped }) => !stopped && expiresAt > 0 && expiresAt < before)
      .map(({ siteId }) => siteId);
  }

  clearEndDates(siteIds: readonly string[]) {
    return this.#change((state) => ({
      ...state,
      games: new Map(
        [...state.games].map(([agentId, game]) => [
          agentId,
          siteIds.includes(game.siteId) ? { ...game, expiresAt: 0 } : game,
        ]),
      ),
    }));
  }

  pendingDeletes(): Pick<SharedGame, "siteId" | "expiresAt">[] {
    return [...this.#state.deletes].map(([siteId, expiresAt]) => ({ siteId, expiresAt }));
  }

  set(agentId: string, game: SharedGame) {
    return this.#change((state) => ({ ...state, games: new Map(state.games).set(agentId, game) }));
  }

  allowsRemix(agentId: string): boolean {
    return this.#state.remixable.has(agentId);
  }

  allowRemix(agentId: string, allow: boolean) {
    return this.#change((state) => {
      const remixable = new Set(state.remixable);
      if (allow) remixable.add(agentId);
      else remixable.delete(agentId);
      return { ...state, remixable };
    });
  }

  isCopied(agentId: string): boolean {
    return this.#state.copied.has(agentId);
  }

  markCopied(agentId: string) {
    return this.#change((state) => ({ ...state, copied: new Set(state.copied).add(agentId) }));
  }

  forgetAgent(agentId: string) {
    const { remixable, copied } = this.#state;
    if (!remixable.has(agentId) && !copied.has(agentId)) return Effect.void;
    const without = (ids: ReadonlySet<string>) => new Set([...ids].filter((id) => id !== agentId));
    return this.#change((state) => ({
      ...state,
      remixable: without(state.remixable),
      copied: without(state.copied),
    }));
  }

  requestDelete({ siteId, expiresAt }: SharedGame) {
    return this.#change((state) => ({
      ...withoutSite(state, siteId),
      deletes: new Map(state.deletes).set(siteId, expiresAt),
    }));
  }

  findSite(siteId: string): [agentId: string, game: SharedGame] | undefined {
    return [...this.#state.games].find(([, game]) => game.siteId === siteId);
  }

  forgetSite(siteId: string) {
    return this.#change((state) => {
      const deletes = new Map(state.deletes);
      deletes.delete(siteId);
      return { ...withoutSite(state, siteId), deletes };
    });
  }

  forgetAll() {
    return this.#change((state) => ({ ...state, games: new Map(), deletes: new Map() }));
  }

  #change(change: (state: SharedGames) => SharedGames): Effect.Effect<void, StoredStateFailure> {
    return this.#writes.withPermit(
      Effect.suspend(() => {
        const next = change(this.#state);
        const file = {
          version: STORED_VERSION,
          games: Object.fromEntries(next.games),
          deletes: Object.fromEntries(next.deletes),
          remixable: [...next.remixable],
          copied: [...next.copied],
        };
        return writeFileAtomically(this.#writePath, `${JSON.stringify(file)}\n`).pipe(
          toStoredStateFailure,
          Effect.andThen(() =>
            Effect.sync(() => {
              this.#state = next;
            }),
          ),
        );
      }).pipe(Effect.uninterruptible),
    );
  }
}

function withoutSite(state: SharedGames, siteId: string): SharedGames {
  return { ...state, games: new Map([...state.games].filter(([, game]) => game.siteId !== siteId)) };
}
