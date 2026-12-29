import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { SHARED_GAME_DESCRIPTION } from "@openbot/contracts/artifact-links";
import {
  GAME_ENGINE_SCRIPT,
  HOSTED_GAME_ENGINE_FOLDER,
  SHARED_LINK_RENEW_MS,
  type StudioShareInput,
  type StudioShareProblem,
  type StudioShareResult,
  sharedAppLink,
  WEB_GAME_FILE,
} from "@openbot/contracts/game-studio";
import { HOSTED_SITE_UPLOAD_LIMITS } from "@openbot/contracts/hosted-sites";
import type { AgentSummary } from "@openbot/contracts/ipc";
import { LIVE_APP_FILE } from "@openbot/contracts/live-apps";
import { isString } from "@openbot/contracts/runtime-values";
import type { StudioAnswer } from "@openbot/contracts/studio-apps";
import { containsPostSecret, createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Schema, Semaphore } from "effect";
import { gameProject } from "../backend/agent/game-build";
import { readFile } from "../backend/agent/game-source-files";
import type { StudioCopyResult, StudioShareHost } from "../backend/agent/studio-share";
import { causeHelpers } from "../backend/effect-boundary";
import { isMissingFileError } from "../backend/file-errors";
import type { DashboardPageSites } from "./dashboard-page-publisher";
import { gamePageSource, gamePageWithoutPack, htmlText } from "./game-page";
import { type GameSource, gameSources, sourceHash } from "./game-sources";
import type { SharedGame, SharedGamesStore } from "./shared-games-store";
import {
  collectLiveAnswers,
  createLiveKeys,
  deleteLiveData,
  type LiveKeys,
  type LiveLink,
  liveConfig,
  livePage,
  readLiveData,
  resetLiveData,
  usesLiveFeatures,
} from "./studio-live-link";
import {
  fetchRemix,
  isGodotRemix,
  remixFile,
  remixSources,
  requireEmptyProject,
  STUDIO_REMIX_FILE,
  type StudioRemixFailure,
  writeRemix,
} from "./studio-remix";

export const SHARED_GAME_FOLDER = "shared-games";
const TITLE_LIMIT = 120;
const TIMER_MS = 30 * 60_000;
const KEPT_AFTER_END_MS = 7 * 86_400_000;
const COLLECTED_AT_ONCE = 4;
const LAST_COLLECT_TIMEOUT = "10 seconds";
const PAYLOAD_TOO_LARGE = 413;
const TEXT_FILE =
  /^\.(?:cfg|csv|css|gd|gdshader|gdshaderinc|godot|gltf|html|js|json|jsx|mjs|res|scn|svg|tres|ts|tscn|tsx|txt|xml)$/iu;
const EMBEDDED_FILE = /;base64,([A-Za-z0-9+/=]+)/gu;
const GONE = new Set(["site_deleted", "site_expired"]);
const TOO_LARGE = new Set(["site_too_large", "file_too_large"]);
const logger = createOpenBotLogger("studio-game-sharing");

interface StudioGameSharingOptions {
  store: SharedGamesStore;
  agent: (agentId: string) => AgentSummary | undefined;
  sites: DashboardPageSites;
  folder: string;
  localSites: boolean;
  signedIn: () => boolean;
  saveAnswers: (agentId: string, answers: StudioAnswer[]) => Effect.Effect<void, { readonly cause: unknown }>;
}

class StudioShareFailure extends Schema.TaggedError<StudioShareFailure>()("StudioShareFailure", {
  cause: Schema.Defect(),
}) {}

const { io, rewrap } = causeHelpers(StudioShareFailure);

function failureCode(cause: unknown): string | undefined {
  return cause instanceof Error && "code" in cause && isString(cause.code) ? cause.code : undefined;
}

function isGone(cause: unknown, expiresAt: number): boolean {
  const code = failureCode(cause);
  return code === "site_not_found" ? expiresAt <= Date.now() : code !== undefined && GONE.has(code);
}

function pageHoldsSecret(html: string): boolean {
  if (containsPostSecret(html)) return true;
  for (const [, data = ""] of html.matchAll(EMBEDDED_FILE)) {
    const bytes = Buffer.from(data, "base64");
    if (isUtf8(bytes) && containsPostSecret(bytes.toString("utf8"))) return true;
  }
  return false;
}

function holdsSecret(files: GameSource[]): boolean {
  return files.some(({ path, bytes }) => TEXT_FILE.test(extname(path)) && containsPostSecret(bytes.toString("utf8")));
}

function shareProblem(cause: unknown): StudioShareProblem {
  const code = failureCode(cause);
  if (code === "site_limit") return "limit";
  const refusedSize = cause instanceof Error && "status" in cause && cause.status === PAYLOAD_TOO_LARGE;
  return refusedSize || (code && TOO_LARGE.has(code)) ? "large" : "failed";
}

function hostedPage(html: string, title: string): string {
  if (!gamePageSource(html)) return html;
  const name = htmlText(title);
  return html
    .replace(GAME_ENGINE_SCRIPT, `${HOSTED_GAME_ENGINE_FOLDER}boot.js`)
    .replace(
      "<head>",
      () => `<head><title>${name}</title><meta name="viewport" content="width=device-width,initial-scale=1">`,
    );
}

function contentHash(html: string): string {
  return createHash("sha256").update(html).digest("hex");
}

function isSharedVersion(
  version: Pick<SharedGame, "contentHash" | "remixHash">,
  shared: SharedGame | undefined,
): boolean {
  return version.contentHash === shared?.contentHash && version.remixHash === shared.remixHash;
}

export class StudioGameSharing implements StudioShareHost {
  readonly #options: StudioGameSharingOptions;
  readonly #queue = Semaphore.makeUnsafe(1);
  readonly #collecting = new Map<string, Semaphore.Semaphore>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;

  constructor(options: StudioGameSharingOptions) {
    this.#options = options;
  }

  start(): void {
    this.#running = true;
    this.resumeDeletes();
    const run = () => Effect.runFork(this.#collectAll().pipe(Effect.andThen(() => this.renewLinks())));
    this.#timer = setInterval(run, TIMER_MS);
    this.#timer.unref();
    run();
  }

  stop(): Effect.Effect<void> {
    this.#running = false;
    clearInterval(this.#timer);
    return this.#queue.withPermit(
      Effect.suspend(() =>
        Effect.forEach([...this.#collecting.values()], (collecting) => collecting.withPermit(Effect.void), {
          discard: true,
        }),
      ),
    );
  }

  collectAnswers(agentId: string): Effect.Effect<boolean> {
    if (!this.#link(agentId)) return Effect.succeed(true);
    const collecting = this.#collecting.get(agentId) ?? Semaphore.makeUnsafe(1);
    this.#collecting.set(agentId, collecting);
    return collecting.withPermit(
      Effect.suspend(() => {
        const link = this.#link(agentId);
        if (!link) return Effect.succeed(true);
        return collectLiveAnswers(link, (answers) => this.#options.saveAnswers(agentId, answers)).pipe(
          Effect.as(true),
          Effect.catch(({ cause }) =>
            Effect.sync(() => {
              logger.warn("Could not collect the answers of a shared app.", { cause: toLogValue(cause) });
              return false;
            }),
          ),
        );
      }),
    );
  }

  siteDeleted(siteId: string): Effect.Effect<void, StudioShareFailure> {
    return Effect.suspend(() => {
      const { store } = this.#options;
      const [agentId, game] = store.findSite(siteId) ?? [];
      if (!agentId || !game?.live) return store.forgetSite(siteId).pipe(rewrap);
      if (game.stopped) return Effect.void;
      return store.set(agentId, { ...game, stopped: true }).pipe(
        rewrap,
        Effect.andThen(() => Effect.sync(() => this.#finishStoppedLater(agentId, game))),
      );
    });
  }

  #finishStoppedLater(agentId: string, game: SharedGame): void {
    if (this.#running) Effect.runFork(this.#finishStopped(agentId, game).pipe(Effect.ignore));
  }

  #finishStopped(agentId: string, game: SharedGame): Effect.Effect<void, StudioShareFailure> {
    return this.collectAnswers(agentId).pipe(
      Effect.flatMap((collected) =>
        collected
          ? this.#deleteLiveData(game).pipe(
              Effect.andThen(() => this.#options.store.forgetSite(game.siteId).pipe(rewrap)),
            )
          : Effect.void,
      ),
    );
  }

  liveData(agentId: string) {
    const link = this.#link(agentId);
    return link ? readLiveData(link).pipe(rewrap) : Effect.succeed(null);
  }

  resetLiveData(agentId: string, what: "shared" | "scores", key?: string): Effect.Effect<boolean, StudioShareFailure> {
    const link = this.#link(agentId);
    if (!link) return Effect.succeed(false);
    return resetLiveData(link, what, key).pipe(
      rewrap,
      Effect.map((done) => done !== null),
    );
  }

  allowsRemix(agentId: string): boolean {
    return this.#options.store.allowsRemix(agentId);
  }

  allowRemix(agentId: string, allow: boolean): Effect.Effect<void, StudioShareFailure> {
    return this.#options.store.allowRemix(agentId, allow).pipe(rewrap);
  }

  isCopied(agentId: string): boolean {
    return this.#options.store.isCopied(agentId);
  }

  markCopied(agentId: string): Effect.Effect<void, StudioShareFailure> {
    return this.#options.store.markCopied(agentId).pipe(rewrap);
  }

  copy(url: string, agent: AgentSummary, { godot }: { godot: boolean }): Effect.Effect<StudioCopyResult> {
    const { store, localSites } = this.#options;
    const link = sharedAppLink(url, localSites);
    if (!link) return Effect.succeed({ kind: "not-copied", problem: "closed" });
    return Effect.gen(function* (): Effect.fn.Return<StudioCopyResult, StudioRemixFailure | StudioShareFailure> {
      const remix = yield* fetchRemix(link);
      if (!remix) return { kind: "not-copied", problem: "closed" };
      if (isGodotRemix(remix) && !godot) return { kind: "not-copied", problem: "engine" };
      yield* requireEmptyProject(agent.workspacePath);
      yield* store.markCopied(agent.id).pipe(rewrap);
      yield* writeRemix(agent.workspacePath, remix);
      return { kind: "copied", name: remix.name || agent.name };
    }).pipe(
      Effect.catch(({ cause }) =>
        Effect.sync((): StudioCopyResult => {
          logger.warn("Could not copy a shared app.", { cause: toLogValue(cause) });
          return { kind: "not-copied", problem: "failed" };
        }),
      ),
    );
  }

  #link(agentId: string): LiveLink | undefined {
    const game = this.#options.store.get(agentId);
    if (!game?.live || game.expiresAt + KEPT_AFTER_END_MS < Date.now()) return undefined;
    return { url: game.url, live: game.live };
  }

  #collectAll(): Effect.Effect<void> {
    return Effect.forEach(
      this.#options.store.liveGames(),
      ([agentId, game]) =>
        Effect.suspend(() => {
          if (!this.#running) return Effect.void;
          if (!game.stopped) return this.collectAnswers(agentId);
          return this.#finishStopped(agentId, game).pipe(Effect.ignore);
        }),
      { concurrency: COLLECTED_AT_ONCE, discard: true },
    );
  }

  renewLinks(): Effect.Effect<void> {
    return Effect.forEach(
      this.#options.store.endingGames(Date.now() + SHARED_LINK_RENEW_MS),
      (agentId) => Effect.suspend(() => (this.#running ? this.#renewLink(agentId) : Effect.void)),
      { discard: true },
    );
  }

  readonly #renewLink = Effect.fn("StudioGameSharing.renewLink")(function* (this: StudioGameSharing, agentId: string) {
    const agent = this.#options.agent(agentId);
    const siteId = this.#active(agentId)?.siteId;
    if (!agent || !siteId || !this.#options.signedIn()) return;
    const shared = yield* this.#status(agent);
    if (shared.kind === "shared" && shared.current)
      yield* this.#change("share", this.#share(agent, siteId)).pipe(Effect.ignore);
  });

  #deleteLiveData({ url, live, expiresAt }: SharedGame): Effect.Effect<void> {
    if (!live || expiresAt + KEPT_AFTER_END_MS < Date.now()) return Effect.void;
    return deleteLiveData({ url, live }).pipe(
      Effect.asVoid,
      Effect.catch(({ cause }) =>
        Effect.sync(() => logger.warn("Could not delete the data of a shared app.", { cause: toLogValue(cause) })),
      ),
    );
  }

  request(input: StudioShareInput, agent: AgentSummary): Effect.Effect<StudioShareResult, StudioShareFailure> {
    if (input.kind === "status") return this.#status(agent);
    if (!this.#options.signedIn()) return Effect.succeed({ kind: "refused", problem: "signIn" });
    return this.#change(input.kind, input.kind === "share" ? this.#share(agent) : this.#stopSharing(agent.id));
  }

  #change(
    kind: StudioShareInput["kind"],
    operation: Effect.Effect<StudioShareResult, StudioShareFailure>,
  ): Effect.Effect<StudioShareResult> {
    return this.#queue.withPermit(
      operation.pipe(
        Effect.catch(({ cause }) =>
          Effect.sync((): StudioShareResult => {
            logger.warn("Could not change a shared game.", { kind, cause: toLogValue(cause) });
            return { kind: "refused", problem: shareProblem(cause) };
          }),
        ),
        Effect.uninterruptible,
      ),
    );
  }

  removeAgent(agentId: string): Effect.Effect<void, StudioShareFailure> {
    return this.#queue.withPermit(
      Effect.suspend(() => {
        const game = this.#options.store.get(agentId);
        const forget = this.#options.store.forgetAgent(agentId).pipe(rewrap);
        if (!game) return forget;
        return this.#options.store.requestDelete(game).pipe(
          rewrap,
          Effect.andThen(() =>
            game.live && this.#options.signedIn() ? this.#deleteSite(game).pipe(Effect.ignore) : Effect.void,
          ),
          Effect.andThen(() => this.#deleteLiveData(game)),
          Effect.andThen(forget),
        );
      }).pipe(Effect.tap(() => Effect.sync(this.resumeDeletes))),
    );
  }

  forgetShares(): Effect.Effect<void, StudioShareFailure> {
    const { store } = this.#options;
    return this.#queue.withPermit(
      Effect.suspend(() =>
        Effect.forEach(store.liveGames(), ([agentId]) => this.collectAnswers(agentId), {
          concurrency: COLLECTED_AT_ONCE,
          discard: true,
        }),
      ).pipe(
        Effect.timeoutOption(LAST_COLLECT_TIMEOUT),
        Effect.andThen(() => store.forgetAll().pipe(rewrap)),
      ),
    );
  }

  resumeDeletes = (): void => {
    const { store, signedIn } = this.#options;
    if (!this.#running || !signedIn() || !store.pendingDeletes().length) return;
    Effect.runFork(
      this.#queue.withPermit(
        Effect.forEach(
          store.pendingDeletes(),
          (site) =>
            Effect.suspend(() => (this.#running && signedIn() ? this.#deleteSite(site) : Effect.void)).pipe(
              Effect.catch(({ cause }) =>
                Effect.sync(() => logger.warn("Could not delete a shared game.", { cause: toLogValue(cause) })),
              ),
            ),
          { discard: true },
        ),
      ),
    );
  };

  #active(agentId: string): SharedGame | undefined {
    const game = this.#options.store.get(agentId);
    return game && !game.stopped && game.expiresAt > Date.now() ? game : undefined;
  }

  readonly #status = Effect.fn("StudioGameSharing.status")(function* (
    this: StudioGameSharing,
    agent: AgentSummary,
  ): Effect.fn.Return<StudioShareResult> {
    const game = this.#active(agent.id);
    if (!game) return { kind: "private" };
    const html = yield* this.#page(agent).pipe(Effect.orElseSucceed(() => null));
    const current =
      html !== null &&
      contentHash(hostedPage(html, agent.name)) === game.contentHash &&
      (game.remix ?? false) === this.allowsRemix(agent.id) &&
      (!!game.live || !!gamePageSource(html) || !usesLiveFeatures(html));
    return { kind: "shared", url: game.url, expiresAt: game.expiresAt, current };
  });

  readonly #share = Effect.fn("StudioGameSharing.share")(function* (
    this: StudioGameSharing,
    agent: AgentSummary,
    renewedSiteId?: string,
  ): Effect.fn.Return<StudioShareResult, StudioShareFailure> {
    const { store } = this.#options;
    const previous = this.#active(agent.id);
    if (renewedSiteId && previous?.siteId !== renewedSiteId) return { kind: "private" };
    const source = yield* this.#page(agent);
    if (source === null) return { kind: "refused", problem: "empty" };
    const problem = yield* this.#pageProblem(agent, source);
    if (problem) return { kind: "refused", problem };
    const html = hostedPage(source, agent.name);
    const remix = this.allowsRemix(agent.id) ? yield* this.#remix(agent, source) : null;
    if (remix && "problem" in remix) return { kind: "refused", problem: remix.problem };
    const hashes = {
      contentHash: contentHash(html),
      ...(remix ? { remix: true, remixHash: contentHash(remix.text) } : {}),
    };
    if (renewedSiteId && !isSharedVersion(hashes, previous)) return { kind: "private" };
    const files: Record<string, string> = remix ? { [STUDIO_REMIX_FILE]: remix.text } : {};
    if (Buffer.byteLength(html) + Buffer.byteLength(remix?.text ?? "") > HOSTED_SITE_UPLOAD_LIMITS.totalBytes)
      return { kind: "refused", problem: "large" };
    if (!previous) yield* this.#requireCollectedAnswers(agent.id);
    const stopped = previous ? undefined : store.get(agent.id);
    if (stopped?.stopped) yield* this.#deleteLiveData(stopped);
    const live = usesLiveFeatures(source) ? (previous?.live ?? (yield* createLiveKeys().pipe(rewrap))) : undefined;
    if (previous && live && !previous.live)
      yield* store.set(agent.id, { ...previous, live, contentHash: "" }).pipe(rewrap);
    const title = agent.name.slice(0, TITLE_LIMIT);
    const site = yield* this.#publish(agent.id, { html, files }, title, live, previous, !renewedSiteId);
    const expiresAt = Date.parse(site.expiresAt ?? "");
    const game = {
      siteId: site.id,
      url: site.url,
      expiresAt,
      live: live ?? previous?.live,
      ...hashes,
    };
    const saved = Number.isFinite(expiresAt)
      ? store.set(agent.id, game).pipe(rewrap)
      : Effect.fail(new StudioShareFailure({ cause: new Error("The site has no end date.") }));
    yield* saved.pipe(
      Effect.tapError(() => (site.id === previous?.siteId ? Effect.void : this.#deleteSite(game).pipe(Effect.ignore))),
    );
    return { kind: "shared", url: game.url, expiresAt, current: true };
  });

  readonly #requireCollectedAnswers = Effect.fn("StudioGameSharing.requireCollectedAnswers")(function* (
    this: StudioGameSharing,
    agentId: string,
  ): Effect.fn.Return<void, StudioShareFailure> {
    if (!(yield* this.collectAnswers(agentId)))
      return yield* new StudioShareFailure({ cause: new Error("Some answers of the last link are not collected.") });
  });

  #stopSharing(agentId: string): Effect.Effect<StudioShareResult, StudioShareFailure> {
    return Effect.suspend(() => {
      const game = this.#options.store.get(agentId);
      const stopped = game && !game.stopped ? this.#deleteSite(game) : Effect.void;
      return stopped.pipe(Effect.as({ kind: "private" as const }));
    });
  }

  #deleteSite({
    siteId,
    expiresAt,
  }: Pick<SharedGame, "siteId" | "expiresAt">): Effect.Effect<void, StudioShareFailure> {
    const { sites } = this.#options;
    return sites.delete(siteId).pipe(
      Effect.catch((failure) => (isGone(failure.cause, expiresAt) ? Effect.void : Effect.fail(failure))),
      rewrap,
      Effect.andThen(() => this.siteDeleted(siteId)),
    );
  }

  #publish(
    agentId: string,
    { html, files }: { html: string; files: Record<string, string> },
    title: string,
    live: LiveKeys | undefined,
    previous: SharedGame | undefined,
    replaceGone: boolean,
  ) {
    const { sites, folder } = this.#options;
    return Effect.acquireUseRelease(
      io(async () => {
        await mkdir(folder, { recursive: true, mode: 0o700 });
        return mkdtemp(join(folder, "share-"));
      }),
      (directory) => {
        const input = { sourcePath: directory, title, description: SHARED_GAME_DESCRIPTION };
        const publish = sites.publish(input, [folder]);
        const publishAgain = (gone: SharedGame) =>
          this.#requireCollectedAnswers(agentId).pipe(
            Effect.andThen(() => this.#deleteLiveData(gone)),
            Effect.andThen(publish),
          );
        const write = (name: string, text: string) => writeFile(join(directory, name), text, { mode: 0o600 });
        return io(async () => {
          await write(WEB_GAME_FILE, live ? livePage(html, live) : html);
          if (live) await write(LIVE_APP_FILE, JSON.stringify(liveConfig(live)));
          for (const [name, text] of Object.entries(files)) await write(name, text);
        }).pipe(
          Effect.andThen(() =>
            previous === undefined
              ? publish
              : sites
                  .replace({ ...input, siteId: previous.siteId }, [folder])
                  .pipe(
                    Effect.catch((failure) =>
                      replaceGone && isGone(failure.cause, previous.expiresAt)
                        ? publishAgain(previous)
                        : Effect.fail(failure),
                    ),
                  ),
          ),
          rewrap,
        );
      },
      (directory) => io(() => rm(directory, { recursive: true, force: true })).pipe(Effect.ignore),
    );
  }

  #page(agent: AgentSummary): Effect.Effect<string | null, StudioShareFailure> {
    return io(async () => {
      try {
        const path = join(await realpath(agent.workspacePath), WEB_GAME_FILE);
        return (await readFile(path, HOSTED_SITE_UPLOAD_LIMITS.totalBytes * 4))?.toString("utf8") ?? null;
      } catch (error) {
        if (isMissingFileError(error)) return null;
        throw error;
      }
    });
  }

  #remix(
    agent: AgentSummary,
    html: string,
  ): Effect.Effect<{ text: string } | { problem: StudioShareProblem }, StudioShareFailure> {
    return io(async () => {
      const files = await remixSources(gameProject(agent), html);
      if (holdsSecret(files) || containsPostSecret(agent.name)) return { problem: "secret" };
      const text = remixFile({ name: agent.name, files });
      return text === null ? { problem: "failed" } : { text };
    });
  }

  #pageProblem(agent: AgentSummary, html: string): Effect.Effect<StudioShareProblem | undefined, StudioShareFailure> {
    return io(async () => {
      const source = gamePageSource(html);
      if (pageHoldsSecret(source ? gamePageWithoutPack(html) : html)) return "secret";
      if (!source) return undefined;
      const files = await gameSources(gameProject(agent));
      if (holdsSecret(files)) return "secret";
      return source === sourceHash(files) ? undefined : "failed";
    });
  }
}
