import { existsSync } from "node:fs";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  browserGamePage,
  hasStudioGame,
  type SaveGameAppResult,
  THREE_GAME_FILE,
  WEB_GAME_FILE,
} from "@openbot/contracts/game-studio";
import { Effect, Result } from "effect";
import { GameBuildFailed, type GameProject } from "../backend/agent/game-build";
import { isFullDisk } from "./game-engine";

export function fileName(name: string): string {
  const safe = name
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/^\.+|[. ]+$/gu, "")
    .slice(0, 60)
    .trim();
  return safe && !/^(?:con|prn|aux|nul|com\d|lpt\d)$/iu.test(safe) ? safe : "Game";
}

export async function freePath(folder: string, name: string, extension: string): Promise<string> {
  for (let number = 1; ; number += 1) {
    const path = join(folder, `${name}${number > 1 ? ` ${number}` : ""}${extension}`);
    if (!existsSync(path)) return path;
  }
}

export async function writeWebExport(folder: string, title: string, html: string): Promise<string> {
  const name = fileName(title);
  for (let number = 1; ; number += 1) {
    const path = join(folder, `${name}${number > 1 ? ` ${number}` : ""}.html`);
    try {
      await writeFile(path, html, { encoding: "utf8", flag: "wx" });
      return path;
    } catch (error) {
      if (error !== null && typeof error === "object" && "code" in error && error.code === "EEXIST") continue;
      await rm(path, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}

export function exportGameWeb(
  build: (project: GameProject) => Effect.Effect<string[], GameBuildFailed>,
  project: GameProject,
  title: string,
  folder: string,
): Effect.Effect<{ result: SaveGameAppResult; path?: string }> {
  return Effect.gen(function* () {
    const files = yield* Effect.tryPromise(() => readdir(project.workspace)).pipe(
      Effect.orElseSucceed((): string[] => []),
    );
    if (!hasStudioGame(files) && !files.includes(THREE_GAME_FILE)) return { result: { kind: "empty" as const } };
    const built = yield* build(project).pipe(Effect.result);
    if (Result.isFailure(built)) return { result: { kind: "failed" as const, problem: built.failure.problem } };
    const saved = yield* Effect.tryPromise({
      try: async () =>
        writeWebExport(folder, title, browserGamePage(await readFile(join(project.workspace, WEB_GAME_FILE), "utf8"))),
      catch: (cause) =>
        new GameBuildFailed({
          reason: "The web game was not exported.",
          problem: isFullDisk(cause) ? "space" : "broken",
        }),
    }).pipe(Effect.result);
    if (Result.isFailure(saved)) return { result: { kind: "failed" as const, problem: saved.failure.problem } };
    return { result: { kind: "saved" as const, name: basename(saved.success) }, path: saved.success };
  });
}
