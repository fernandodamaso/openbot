import { mkdir, open, readdir, realpath, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { GODOT_PROJECT_FILE, THREE_GAME_FILE, WEB_GAME_FILE } from "@openbot/contracts/game-studio";
import { HOSTED_SITE_UPLOAD_LIMITS } from "@openbot/contracts/hosted-sites";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { STUDIO_COPY_NAME_LIMIT } from "@openbot/contracts/studio-apps";
import { type Effect, Schema } from "effect";
import type { GameProject } from "../backend/agent/game-build";
import { isGameFile, skipFolder, validName } from "../backend/agent/game-source-files";
import { causeHelpers } from "../backend/effect-boundary";
import { gamePageSource } from "./game-page";
import { editorScript, type GameSource, gameSources } from "./game-sources";
import { isThreeGamePage } from "./three-game-builder";

export const STUDIO_REMIX_FILE = "openbot-remix.json";
const REMIX_VERSION = 1;
const REMIX_FILES = 1_000;
const REMIX_BYTES = HOSTED_SITE_UPLOAD_LIMITS.totalBytes;
const FETCH_TIMEOUT_MS = 60_000;
const CLOSED = new Set([401, 403, 404, 410]);
const MAIN_FILES = new Set([WEB_GAME_FILE, THREE_GAME_FILE, GODOT_PROJECT_FILE]);
const TOOL_FILE =
  /^(?:package|package-lock|npm-shrinkwrap|deno|turbo|nx|lerna|biome|vercel|firebase|wrangler|composer|components|opencode|crush|mcp)\.json$|^(?:tsconfig|jsconfig)(?:\..+)?\.json$|\.config\.[a-z]+$|^(?:gulpfile|gruntfile|jakefile)\.|\.(?:html|cfg|godot)$/iu;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u;

export interface StudioRemix {
  name: string;
  files: GameSource[];
}

export class StudioRemixFailure extends Schema.TaggedError<StudioRemixFailure>()("StudioRemixFailure", {
  cause: Schema.Defect(),
}) {}

const { io } = causeHelpers(StudioRemixFailure);

function isRemixPath(path: string): boolean {
  if (path.length > HOSTED_SITE_UPLOAD_LIMITS.pathLength) return false;
  const segments = path.split("/");
  const name = segments.pop() ?? "";
  if (!validName(name, false) || !segments.every((segment) => validName(segment, true) && !skipFolder(segment)))
    return false;
  return segments.length ? isGameFile(name) : MAIN_FILES.has(name) || (isGameFile(name) && !TOOL_FILE.test(name));
}

export function isGodotRemix({ files }: StudioRemix): boolean {
  return files.some(({ path }) => path === GODOT_PROJECT_FILE);
}

export async function remixSources(project: GameProject, html: string): Promise<GameSource[]> {
  if (!gamePageSource(html) && !isThreeGamePage(html)) return [{ path: WEB_GAME_FILE, bytes: Buffer.from(html) }];
  return (await gameSources(project)).filter(({ path }) => isRemixPath(path));
}

export function remixFile({ name, files }: StudioRemix): string | null {
  if (files.length > REMIX_FILES || editorScript(files)) return null;
  return JSON.stringify({
    version: REMIX_VERSION,
    name: name.slice(0, STUDIO_COPY_NAME_LIMIT),
    files: files.map(({ path, bytes }) => ({ path, data: bytes.toString("base64") })),
  });
}

export function parseRemix(text: string): StudioRemix {
  const value = JSON.parse(text);
  if (
    !isDynamicRecord(value) ||
    value.version !== REMIX_VERSION ||
    !isString(value.name) ||
    !Array.isArray(value.files)
  )
    throw new Error("The shared app has an unknown format.");
  if (value.files.length > REMIX_FILES) throw new Error("The shared app has too many files.");
  const files: GameSource[] = [];
  const known = new Set<string>();
  for (const file of value.files) {
    if (!isDynamicRecord(file) || !isString(file.path) || !isString(file.data) || !BASE64.test(file.data))
      throw new Error("The shared app has an invalid file.");
    const key = file.path.normalize("NFC").toLowerCase();
    if (!isRemixPath(file.path) || known.has(key)) throw new Error("The shared app has a file that is not allowed.");
    known.add(key);
    files.push({ path: file.path, bytes: Buffer.from(file.data, "base64") });
  }
  const main = files.filter(({ path }) => MAIN_FILES.has(path)).map(({ path }) => path);
  if (main.length !== 1 || (main[0] === WEB_GAME_FILE && files.length > 1))
    throw new Error("The shared app has no main file.");
  if (editorScript(files)) throw new Error("The shared app has a script that runs in the game tools.");
  return {
    name: value.name
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .trim()
      .slice(0, STUDIO_COPY_NAME_LIMIT),
    files,
  };
}

export function fetchRemix(link: string): Effect.Effect<StudioRemix | null, StudioRemixFailure> {
  return io(async (signal) => {
    const response = await fetch(new URL(STUDIO_REMIX_FILE, link), {
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
    });
    if (CLOSED.has(response.status)) return null;
    if (!response.ok || !response.body) throw new Error(`The shared app answered ${response.status}.`);
    const pieces: Uint8Array[] = [];
    let size = 0;
    for await (const piece of response.body) {
      size += piece.byteLength;
      if (size > REMIX_BYTES) throw new Error("The shared app is too large.");
      pieces.push(piece);
    }
    return parseRemix(Buffer.concat(pieces).toString("utf8"));
  });
}

export function writeRemix(workspace: string, { files }: StudioRemix): Effect.Effect<void, StudioRemixFailure> {
  return io(async () => {
    const root = await realpath(workspace);
    const written: string[] = [];
    try {
      for (const { path, bytes } of files) {
        const target = join(root, path);
        const folder = dirname(target);
        await mkdir(folder, { recursive: true });
        if ((await realpath(folder)) !== folder) throw new Error("The project folder changed.");
        const file = await open(target, "wx");
        written.push(target);
        try {
          await file.writeFile(bytes);
        } finally {
          await file.close();
        }
      }
    } catch (error) {
      await Promise.allSettled(written.map((path) => rm(path, { force: true })));
      throw error;
    }
  });
}

export function requireEmptyProject(workspace: string): Effect.Effect<void, StudioRemixFailure> {
  return io(async () => {
    if ((await readdir(workspace)).some((name) => MAIN_FILES.has(name)))
      throw new Error("The project has an app already.");
  });
}
