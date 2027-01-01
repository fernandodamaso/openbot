import type { RunnerFileEntry } from "@openbot/contracts/team-protocol/runner-v1";
import type { FolderListing } from "./sync-folder";

type SyncBase = ReadonlyMap<string, string>;

export type SyncStep =
  | {
      readonly kind: "copy";
      readonly to: "home" | "runner";
      readonly file: RunnerFileEntry;
      readonly over: string | null;
    }
  | { readonly kind: "remove"; readonly at: "home" | "runner"; readonly path: string; readonly hash: string }
  | { readonly kind: "conflict"; readonly home: RunnerFileEntry; readonly runner: RunnerFileEntry }
  | { readonly kind: "keep-home"; readonly home: RunnerFileEntry | null; readonly runner: RunnerFileEntry | null };

export type RepositoryDirection = "to-home" | "to-runner" | "keep-home";

export function isRepositoryDirection(value: unknown): value is RepositoryDirection {
  return value === "to-home" || value === "to-runner" || value === "keep-home";
}

interface RepositoryPlan {
  readonly path: string;
  readonly direction: RepositoryDirection;
  readonly resumed: boolean;
  readonly steps: readonly SyncStep[];
}

export interface SyncPlan {
  readonly same: ReadonlyMap<string, string>;
  readonly forgotten: readonly string[];
  readonly steps: readonly SyncStep[];
  readonly repositories: readonly RepositoryPlan[];
  readonly notCopied: readonly RunnerFileEntry[];
  readonly tooLarge: readonly string[];
  readonly incomplete: readonly string[];
  readonly locked: readonly string[];
}

interface SyncPlanInput {
  readonly home: FolderListing;
  readonly runner: FolderListing;
  readonly base: SyncBase;
  readonly unfinished: ReadonlyMap<string, RepositoryDirection>;
  readonly repositories: boolean;
  readonly modes: boolean;
}

const MB = 1024 * 1024;
export const COPIED_FILE_BYTES = 20 * MB;
export const LARGE_FILE_BYTES = 100 * MB;
export const MARKER_SUFFIX = ".not-copied";

const PACK_INDEX = /\/objects\/(?:info\/|pack\/.*\.(?!pack$)[a-z]+$)/u;
const GIT_OBJECT = /\/\.git\/(?:modules\/(?!.*\/(?:logs|refs)\/).+\/)?(?:lfs\/)?objects\//u;

type Files = ReadonlyMap<string, RunnerFileEntry>;

export function fileVersion(file: RunnerFileEntry, modes: boolean): string {
  return modes && file.executable ? `${file.hash}:x` : file.hash;
}

function byPath(files: readonly RunnerFileEntry[]): Files {
  return new Map(files.map((file) => [file.path, file]));
}

function repositoryOf(path: string): string | null {
  const parts = path.split("/");
  const index = parts.indexOf(".git");
  return index === -1 ? null : parts.slice(0, index + 1).join("/");
}

function projectTest(files: readonly RunnerFileEntry[]): (path: string) => boolean {
  const projects = files.flatMap(({ path }) =>
    path.endsWith("/.git/HEAD") ? [path.slice(0, -".git/HEAD".length)] : [],
  );
  return (path) => projects.some((project) => path.startsWith(project));
}

export function filesNotCopied(
  home: readonly RunnerFileEntry[],
  isAtRunner: (path: string) => boolean,
): RunnerFileEntry[] {
  const inProject = projectTest(home);
  return home.filter(
    ({ path, size }) =>
      size > COPIED_FILE_BYTES &&
      !isAtRunner(path) &&
      repositoryOf(path) === null &&
      (size > LARGE_FILE_BYTES || !inProject(path)),
  );
}

function isRepositoryWork(path: string): boolean {
  return !path.endsWith("/index") || /\/(?:refs|logs)\//u.test(path);
}

function skippedTest(skipped: readonly string[]): (path: string) => boolean {
  const places = new Set(skipped);
  return (path) => {
    if (places.size === 0) return false;
    for (let end = path.length; end > 0; end = path.lastIndexOf("/", end - 1))
      if (places.has(path.slice(0, end))) return true;
    return false;
  };
}

function repositoryLocked(home: Files, runner: Files, paths: readonly string[]): boolean {
  return paths.some((path) => path.endsWith(".lock") && (home.has(path) || runner.has(path)));
}

export function planSync(input: SyncPlanInput): SyncPlan {
  const home = byPath(input.home.files);
  const runner = byPath(input.runner.files);
  const base: SyncBase = home.size === 0 || runner.size === 0 ? new Map() : input.base;
  const skippedAtHome = skippedTest(input.home.skipped);
  const skippedAtRunner = skippedTest(input.runner.skipped);
  const same = new Map<string, string>();
  const forgotten: string[] = [];
  const steps: SyncStep[] = [];
  const tooLarge: string[] = [];
  const notCopied = filesNotCopied(input.home.files, (path) => runner.has(path));
  const staysAtHome = new Set(notCopied.map(({ path }) => path));
  const repositories = new Map<string, string[]>();
  const partial = new Set([...input.home.skipped, ...input.runner.skipped].map(repositoryOf));
  const incomplete: string[] = [];
  const locked: string[] = [];
  const version = (file: RunnerFileEntry | undefined) => file && fileVersion(file, input.modes);
  const changed = (files: Files, paths: readonly string[]) =>
    paths.some((path) => version(files.get(path)) !== base.get(path));

  for (const path of new Set([...home.keys(), ...runner.keys(), ...base.keys()])) {
    if (skippedAtHome(path) || skippedAtRunner(path)) continue;
    const repository = repositoryOf(path);
    if (repository !== null) {
      const paths = repositories.get(repository);
      if (paths) paths.push(path);
      else repositories.set(repository, [path]);
      continue;
    }
    planFile(path, home.get(path), runner.get(path), base.get(path));
  }

  const plannedRepositories: RepositoryPlan[] = [];
  if (input.repositories)
    for (const [repository, paths] of repositories) {
      const isLocked = repositoryLocked(home, runner, paths);
      if (isLocked || partial.has(repository)) {
        if (paths.some((path) => version(home.get(path)) !== version(runner.get(path))))
          (isLocked ? locked : incomplete).push(repository);
        continue;
      }
      planRepository(repository, paths);
    }

  function planFile(
    path: string,
    atHome: RunnerFileEntry | undefined,
    atRunner: RunnerFileEntry | undefined,
    before: string | undefined,
  ): void {
    const [homeVersion, runnerVersion] = [version(atHome), version(atRunner)];
    if (homeVersion === runnerVersion) {
      if (homeVersion) same.set(path, homeVersion);
      else forgotten.push(path);
    } else if (atRunner && !atHome && before === undefined && atRunner.size > LARGE_FILE_BYTES) tooLarge.push(path);
    else if (staysAtHome.has(path) && (runnerVersion === before || homeVersion !== before)) forgotten.push(path);
    else if (runnerVersion === before) steps.push(...copyOrRemove(path, "runner", atHome, atRunner));
    else if (homeVersion === before) steps.push(...copyOrRemove(path, "home", atRunner, atHome));
    else if (atHome && atRunner && atHome.hash !== atRunner.hash)
      steps.push({ kind: "conflict", home: atHome, runner: atRunner });
    else if (atHome) steps.push(...copyOrRemove(path, "runner", atHome, atRunner));
    else steps.push(...copyOrRemove(path, "home", atRunner, undefined));
  }

  function copyOrRemove(
    path: string,
    to: "home" | "runner",
    source: RunnerFileEntry | undefined,
    replaced: RunnerFileEntry | undefined,
  ): SyncStep[] {
    if (source) return [{ kind: "copy", to, file: source, over: replaced?.hash ?? null }];
    return replaced ? [{ kind: "remove", at: to, path, hash: replaced.hash }] : [];
  }

  function planRepository(repository: string, paths: readonly string[]): void {
    const different: string[] = [];
    for (const path of paths) {
      const homeVersion = version(home.get(path));
      if (homeVersion !== version(runner.get(path))) different.push(path);
      else if (homeVersion) same.set(path, homeVersion);
      else forgotten.push(path);
    }
    const unfinished = input.unfinished.get(repository);
    if (different.length === 0 && unfinished === undefined) return;
    const references = different.filter((path) => isRepositoryWork(path) && !isGitObject(path));
    const homeMoved = unfinished === "to-home" && changed(home, references);
    const direction = homeMoved ? "keep-home" : (unfinished ?? repositoryDirection(paths, different));
    plannedRepositories.push({
      path: repository,
      direction,
      resumed: unfinished !== undefined,
      steps: repositorySteps(different, (path): SyncStep[] => {
        const atHome = home.get(path);
        const atRunner = runner.get(path);
        if (direction === "keep-home") return [{ kind: "keep-home", home: atHome ?? null, runner: atRunner ?? null }];
        return direction === "to-home"
          ? copyOrRemove(path, "home", atRunner, atHome)
          : copyOrRemove(path, "runner", atHome, atRunner);
      }),
    });
  }

  function repositoryDirection(paths: readonly string[], different: readonly string[]): RepositoryDirection {
    const runnerChanged = changed(runner, different);
    const atHome = paths.some((path) => home.has(path));
    if (runnerChanged && changed(home, different.filter(isRepositoryWork)) && atHome) return "keep-home";
    return runnerChanged ? "to-home" : "to-runner";
  }

  return { same, forgotten, steps, repositories: plannedRepositories, notCopied, tooLarge, incomplete, locked };
}

function pathOf(step: SyncStep): string {
  if (step.kind === "copy") return step.file.path;
  if (step.kind === "remove") return step.path;
  return step.home?.path ?? step.runner?.path ?? "";
}

function onlyRemoves(step: SyncStep): boolean {
  return step.kind === "remove" || (step.kind === "keep-home" && step.home === null);
}

function isGitObject(path: string): boolean {
  return GIT_OBJECT.test(path);
}

export function copiesGitObject(step: SyncStep): boolean {
  const path = pathOf(step);
  return !onlyRemoves(step) && isGitObject(path) && !PACK_INDEX.test(path);
}

function repositoryRank(step: SyncStep) {
  const path = pathOf(step);
  if (copiesGitObject(step)) return 0;
  if (isGitObject(path)) return onlyRemoves(step) ? 6 : 1;
  if (path.endsWith("/packed-refs")) return 2;
  if (path.endsWith("/.git/HEAD") || path.endsWith("/.git/index")) return 5;
  return onlyRemoves(step) ? 3 : 4;
}

function repositorySteps(paths: readonly string[], stepsOf: (path: string) => SyncStep[]): SyncStep[] {
  return [...paths]
    .sort()
    .flatMap(stepsOf)
    .sort((left, right) => repositoryRank(left) - repositoryRank(right));
}

export function repositoryStages(steps: readonly SyncStep[]): SyncStep[][] {
  const stages: SyncStep[][] = [];
  for (const step of steps) {
    const rank = repositoryRank(step);
    stages[rank] = stages[rank] ?? [];
    stages[rank].push(step);
  }
  return stages.filter((stage) => stage !== undefined);
}

export function conflictPath(path: string, machine: string, taken: (path: string) => boolean): string {
  const slash = path.lastIndexOf("/");
  const folder = path.slice(0, slash + 1);
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  const label =
    machine
      .replace(/[\\/:*?"<>|\p{Cc}]/gu, " ")
      .trim()
      .slice(0, 60) || "runner";
  for (let count = 1; ; count += 1) {
    const candidate = `${folder}${stem} (from ${label}${count === 1 ? "" : ` ${count}`})${extension}`;
    if (!taken(candidate)) return candidate;
  }
}
