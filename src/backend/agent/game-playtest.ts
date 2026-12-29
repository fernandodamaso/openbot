import { existsSync } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  GODOT_PROJECT_FILE,
  isGameStudioProfile,
  STUDIO_IDEAS_FILE,
  THREE_GAME_FILE,
  WEB_GAME_FILE,
} from "@openbot/contracts/game-studio";
import { PAGE_FILE_LIMIT } from "@openbot/contracts/input-limits";
import type { AgentSummary } from "@openbot/contracts/ipc";
import { redactText } from "@openbot/logging";
import { Deferred, Effect, Option, Result, Schema, type Scope } from "effect";
import { z } from "zod";
import type { DynamicToolResult } from "../protocol";
import { type GameBuildHost, gameProject } from "./game-build";
import { isGameFile, readFile, skipFolder, validName } from "./game-source-files";
import { openBotToolFailure, openBotToolResult } from "./openbot-tool-result";

const key = z.string().regex(/^(?:[a-zA-Z0-9]|Arrow(?:Left|Right|Up|Down)|Space|Enter|Escape|Shift)$/u);
const position = z.number().int().nonnegative();
const duration = z.number().int().min(1).max(3000);
const player = z.literal([1, 2]).optional();
const step = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("press"), key, withKey: key.optional(), ms: duration.optional(), player }),
  z.strictObject({ action: z.literal("click"), x: position, y: position, ms: duration.optional(), player }),
  z.strictObject({ action: z.literal("move"), x: position, y: position, player }),
  z.strictObject({
    action: z.literal("drag"),
    x: position,
    y: position,
    toX: position,
    toY: position,
    ms: duration,
    player,
  }),
  z.strictObject({ action: z.literal("wait"), ms: duration }),
]);

const playtestSchema = z.strictObject({
  width: z.number().int().min(240).max(1280).optional(),
  height: z.number().int().min(150).max(900).optional(),
  players: z
    .literal([1, 2])
    .optional()
    .describe(
      "2 opens the app side by side for two people on one shared link. width (default 480) and height are for each. player in a step is 1 (left, default) or 2; x and y start at that person's top left.",
    ),
  steps: z
    .array(step)
    .max(20)
    .optional()
    .describe(
      "press: a letter, digit, Arrow key, Space, Enter, Escape or Shift; withKey holds a second key. click, move, drag: x and y in screenshot pixels from the top left. drag also needs toX, toY and ms. ms is 1 to 3000, 8000 in total.",
    ),
});

export const PLAYTEST_GAME_TOOL = {
  name: "playtest_game",
  description:
    "Build and test the current App Studio app in a fresh, isolated copy, 800 by 450 by default. Returns before and after screenshots, visible text and printed lines after each step, and errors.",
  shape: playtestSchema.shape,
};

export type GameInput = z.infer<typeof step>;
export interface WebPlaytest {
  html: string;
  width: number;
  height: number;
  players: 1 | 2;
  steps: GameInput[];
}

export interface GameScreen {
  text: string;
  canvases: string[];
  output: string[];
}

export interface GameObservation extends GameScreen {
  second?: GameScreen | undefined;
}

export interface WebPlaytestResult {
  frames: string[];
  observations: GameObservation[];
  issues: string[];
}

export class GamePlaytestFailed extends Schema.TaggedError<GamePlaytestFailed>()("GamePlaytestFailed", {
  reason: Schema.String,
}) {}

export const NO_GODOT_ON_THIS_HOST =
  "This computer cannot build or test Godot games, so the game was not checked. The internet connection is not the cause. Do not change the project files. Tell the person that they can change this game in App Studio on the computer where they made it, and offer to make a new browser game here.";

export type GamePlaytestHost = (test: WebPlaytest) => Effect.Effect<WebPlaytestResult, GamePlaytestFailed>;

const readGame = (workspace: string) =>
  Effect.tryPromise(async () => {
    const page = await readFile(join(await realpath(workspace), WEB_GAME_FILE), PAGE_FILE_LIMIT);
    return page?.toString("utf8") ?? null;
  }).pipe(Effect.orElseSucceed(() => null));

export const playtestGame = Effect.fn("GameStudio.playtest")(function* (
  { play, build }: { play?: GamePlaytestHost | undefined; build?: GameBuildHost | undefined },
  agent: Pick<AgentSummary, "id" | "description" | "workspacePath" | "excludedFolders">,
  input: unknown,
  redact: (text: string) => string,
): Effect.fn.Return<DynamicToolResult> {
  if (!isGameStudioProfile(agent.description))
    return openBotToolFailure("Use this tool only in an App Studio project.");
  if (!play) return openBotToolFailure("This host has no game test service.");
  const parsed = playtestSchema.safeParse(input);
  if (!parsed.success)
    return openBotToolFailure("Invalid game test. Check the step names, keys, sizes and durations with tool_describe.");
  const args = parsed.data;
  const clean = (text: string) => redact(redactText(text)).slice(0, 600);
  const { players = 1, width = players === 2 ? 480 : 800, height = 450, steps = [] } = args;
  let ms = 0;
  for (const action of steps) {
    if (
      ("x" in action && (action.x >= width || action.y >= height)) ||
      (action.action === "drag" && (action.toX >= width || action.toY >= height))
    )
      return openBotToolFailure("Keep each pointer position inside the test window.");
    if (players === 1 && "player" in action && action.player === 2)
      return openBotToolFailure("Set players to 2 to test with a second player.");
    if (action.action !== "move") ms += action.ms ?? 80;
  }
  if (ms > 8000) return openBotToolFailure("Use at most 8000 ms of input in one game test.");
  const built = yield* (build?.build(gameProject(agent)) ?? Effect.succeed([])).pipe(Effect.result);
  if (Result.isFailure(built)) return openBotToolFailure(clean(built.failure.reason));
  const html = yield* readGame(agent.workspacePath);
  if (!html)
    return openBotToolFailure(
      build?.godot === false && existsSync(join(agent.workspacePath, GODOT_PROJECT_FILE))
        ? NO_GODOT_ON_THIS_HOST
        : "No app to test. Save the complete app at the workspace root first, as your instructions describe.",
    );
  const screen = ({ text, canvases, output }: GameScreen) => ({
    text: clean(text),
    canvases: canvases.map(clean),
    ...(output.length ? { printed: output.map(clean) } : {}),
  });
  return yield* play({ html, width, height, players, steps }).pipe(
    Effect.map(
      ({ frames, observations, issues }): DynamicToolResult => ({
        success: true,
        contentItems: [
          {
            type: "inputText",
            text: JSON.stringify({
              width,
              height,
              ...(players === 2 ? { players } : {}),
              screenshots: steps.length ? ["before", "after"] : ["start"],
              states: observations.map(({ second, ...first }, afterStep) => ({
                afterStep,
                ...screen(first),
                ...(second ? { player2: screen(second) } : {}),
              })),
              issues: [...built.success, ...issues].map(clean),
            }),
          },
          ...frames.map((imageUrl) => ({ type: "inputImage" as const, imageUrl })),
        ],
      }),
    ),
    Effect.catchTag("GamePlaytestFailed", (failure) =>
      Effect.succeed(openBotToolFailure(redact(redactText(failure.reason)))),
    ),
  );
});

const FINISHED_TEST_KEPT = "5 minutes";
const CALL_AGAIN_LIMIT_MS = 10 * 60_000;

type PlaytestAgent = Parameters<typeof playtestGame>[1];

interface RunningTest {
  startedAt: number;
  result: Deferred.Deferred<DynamicToolResult>;
}

export interface GamePlaytestsOptions {
  play?: GamePlaytestHost | undefined;
  build?: GameBuildHost | undefined;
  scope: () => Scope.Scope;
}

const projectVersion = (workspace: string) =>
  Effect.tryPromise(async () => {
    const root = await realpath(workspace);
    const names = await readdir(root);
    const buildsPage = names.includes(GODOT_PROJECT_FILE) || names.includes(THREE_GAME_FILE);
    const notSources = buildsPage ? [STUDIO_IDEAS_FILE, WEB_GAME_FILE] : [STUDIO_IDEAS_FILE];
    const version: string[] = [];
    const visit = async (folder: string) => {
      for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
        const path = folder + entry.name;
        if (!validName(entry.name, entry.isDirectory()) || notSources.includes(path)) continue;
        if (entry.isDirectory() && !skipFolder(path)) await visit(`${path}/`);
        if (!entry.isFile() || !isGameFile(path)) continue;
        const { size, mtimeMs } = await stat(join(root, path));
        version.push(`${path}:${size}:${mtimeMs}`);
      }
    };
    await visit("");
    return version.sort().join("\n");
  }).pipe(Effect.orElseSucceed(() => ""));

function stillTesting(startedAt: number): DynamicToolResult {
  const waitedMs = Date.now() - startedAt;
  const reason =
    "OpenBot is still getting the app ready and testing it. This does not mean that the app is broken. The first test of a Godot game can take some minutes, because OpenBot downloads the game engine one time.";
  return openBotToolResult({
    status: "waiting",
    waitedSeconds: Math.round(waitedMs / 1000),
    next:
      waitedMs < CALL_AGAIN_LIMIT_MS
        ? `${reason} Run openbot.playtest_game again now with the same arguments to wait for the result. That call does not start a second test. Do not change the project files before you have the result.`
        : `${reason} Do not wait longer in this turn. Tell the person that the app is not tested yet, that OpenBot continues to get the game tools, and that they can ask you to test it again later.`,
  });
}

export class GamePlaytests {
  readonly #running = new Map<string, RunningTest>();

  constructor(private readonly options: GamePlaytestsOptions) {}

  readonly run = Effect.fn("GamePlaytests.run")(function* (
    this: GamePlaytests,
    agent: PlaytestAgent,
    input: unknown,
    redact: (text: string) => string,
    answerBeforeMs?: number,
  ): Effect.fn.Return<DynamicToolResult> {
    const test = playtestGame(this.options, agent, input, redact);
    if (answerBeforeMs === undefined) return yield* test;
    const answerAt = Date.now() + answerBeforeMs;
    const key = JSON.stringify([agent.id, input, yield* projectVersion(agent.workspacePath)]);
    const running = this.#running.get(key) ?? (yield* this.#start(key, test));
    const result = yield* Deferred.await(running.result).pipe(Effect.timeoutOption(Math.max(0, answerAt - Date.now())));
    if (Option.isNone(result)) return stillTesting(running.startedAt);
    this.#forget(key, running);
    return result.value;
  }).bind(this);

  readonly #start = Effect.fn("GamePlaytests.start")(function* (
    this: GamePlaytests,
    key: string,
    test: Effect.Effect<DynamicToolResult>,
  ) {
    const running: RunningTest = { startedAt: Date.now(), result: Deferred.makeUnsafe() };
    this.#running.set(key, running);
    yield* test.pipe(
      Deferred.into(running.result),
      Effect.andThen(Effect.sleep(FINISHED_TEST_KEPT)),
      Effect.ensuring(Effect.sync(() => this.#forget(key, running))),
      Effect.forkIn(this.options.scope()),
    );
    return running;
  });

  #forget(key: string, running: RunningTest): void {
    if (this.#running.get(key) === running) this.#running.delete(key);
  }
}
