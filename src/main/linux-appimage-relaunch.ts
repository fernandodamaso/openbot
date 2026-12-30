import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import type { App } from "electron";
import { bundledLibraryEnvironment } from "./appimage-runtime-environment";
import { runsFromOwnMount } from "./linux-appimage-crashpad";

const logger = createOpenBotLogger("linux-appimage-relaunch");

const PARENT_EXIT_WAIT_SECONDS = 120;
const TENTHS_PER_SECOND = 10;

const CLOSE_INHERITED_DESCRIPTORS = `if [ -d /proc/self/fd ]; then for fd in /proc/self/fd/*; do fd=\${fd##*/}; case $fd in ""|*[!0-9]*|[012]) ;; *) command eval "exec $fd>&-" 2>/dev/null || : ;; esac; done; fi`;

function startAfterParentExitScript(leaveMountCwd: boolean, waitSeconds: number): string {
  const finiteWaitSeconds = Number.isFinite(waitSeconds) ? waitSeconds : PARENT_EXIT_WAIT_SECONDS;
  const maxSeconds = Math.max(1, Math.floor(finiteWaitSeconds));
  const maxTenths = maxSeconds * TENTHS_PER_SECOND;
  return [
    "trap '' HUP",
    ...(leaveMountCwd ? ["cd / || :"] : []),
    CLOSE_INHERITED_DESCRIPTORS,
    'case $1 in ""|*[!0-9]*) ;; *)',
    "  tenths=0",
    `  while [ "$tenths" -lt ${maxTenths} ]; do`,
    "    if [ -r /proc/self/stat ]; then",
    "      IFS= read -r stat </proc/self/stat 2>/dev/null || break",
    `      rest=\${stat##*) }; rest=\${rest#* }; [ "\${rest%% *}" = "$1" ] || break`,
    "    else",
    '      kill -0 "$1" 2>/dev/null || break',
    "    fi",
    "    if sleep 0.1 2>/dev/null; then",
    "      tenths=$((tenths + 1))",
    "    else",
    "      sleep 1 2>/dev/null || :",
    "      tenths=$((tenths + 10))",
    "    fi",
    "  done",
    ";; esac",
    "trap - HUP",
    'shift; exec -- "$@"',
  ].join("\n");
}

function normalizeDirectory(directory: string): string {
  const trimmed = directory.replace(/\/+$/u, "");
  if (trimmed.length === 0) return directory.startsWith("/") ? "/" : "";
  return trimmed;
}

function isInsideMount(entry: string, mount: string): boolean {
  const normalizedMount = normalizeDirectory(mount);
  if (!normalizedMount || normalizedMount === "/") return false;
  const normalizedEntry = normalizeDirectory(entry);
  return normalizedEntry === normalizedMount || normalizedEntry.startsWith(`${normalizedMount}/`);
}

function withoutMountEntries(environment: NodeJS.ProcessEnv, mount: string): NodeJS.ProcessEnv {
  const cleaned: NodeJS.ProcessEnv = { ...environment };
  for (const [name, value] of Object.entries(environment)) {
    const entries = value?.split(":") ?? [];
    if (!entries.some((entry) => isInsideMount(entry, mount))) continue;
    const kept = entries.filter((entry) => !isInsideMount(entry, mount)).join(":");
    if (kept) cleaned[name] = kept;
    else delete cleaned[name];
  }
  return cleaned;
}

function resolvedDirectory(directory: string): string {
  try {
    return realpathSync(directory);
  } catch {
    return directory;
  }
}

function sameDirectory(left: string, right: string): boolean {
  const normalizedLeft = normalizeDirectory(left);
  const normalizedRight = normalizeDirectory(right);
  if (!normalizedLeft || !normalizedRight) return false;
  if (normalizedLeft === normalizedRight) return true;
  return (
    normalizeDirectory(resolvedDirectory(normalizedLeft)) === normalizeDirectory(resolvedDirectory(normalizedRight))
  );
}

function currentWorkingDirectory(): string | null {
  try {
    return resolvedDirectory(process.cwd());
  } catch {
    return null;
  }
}

function cwdNeedsEscape(mount: string, cwd: string | null): boolean {
  if (cwd === null) return true;
  if (isInsideMount(cwd, mount)) return true;
  const resolvedMount = resolvedDirectory(mount);
  const resolvedCwd = resolvedDirectory(cwd);
  return isInsideMount(resolvedCwd, mount) || isInsideMount(resolvedCwd, resolvedMount);
}

function isLinuxAppImage(
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  return platform === "linux" && Boolean(environment.APPIMAGE?.trim());
}

export interface ResolveAppImageMountOptions {
  readonly platform?: NodeJS.Platform;
  readonly execPath?: string;
  readonly environment?: NodeJS.ProcessEnv;
  readonly isOwnMount?: (directory: string) => boolean;
}

export function resolveOwnAppImageMount(options?: ResolveAppImageMountOptions): string | null {
  const platform = options?.platform ?? process.platform;
  const environment = options?.environment ?? process.env;
  if (!isLinuxAppImage(platform, environment)) return null;
  const mount = dirname(options?.execPath ?? process.execPath);
  if (normalizeDirectory(mount) === "/") return null;
  const checkOwnMount = options?.isOwnMount ?? runsFromOwnMount;
  if (checkOwnMount(mount)) return mount;
  const appDir = environment.APPDIR?.trim();
  if (appDir && sameDirectory(appDir, mount)) return mount;
  return null;
}

function ownAppImageMount(): string | null {
  return resolveOwnAppImageMount();
}

export interface AppImageStart {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv | undefined;
}

export interface AppImageStartOptions {
  readonly mount?: string | null;
  readonly parentPid?: number;
  readonly cwd?: string | null;
  readonly waitSeconds?: number;
}

function buildMountExitStart(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv | undefined,
  mount: string | null,
  options?: AppImageStartOptions,
): AppImageStart {
  const parentPid = options?.parentPid ?? process.pid;
  const cwd = options && "cwd" in options ? (options.cwd ?? null) : currentWorkingDirectory();
  const leaveMountCwd = mount !== null && cwdNeedsEscape(mount, cwd);
  const waitSeconds = options?.waitSeconds ?? PARENT_EXIT_WAIT_SECONDS;
  const script = startAfterParentExitScript(leaveMountCwd, waitSeconds);
  const baseEnv = env ?? process.env;
  return {
    command: "bash",
    args: ["-p", "-c", script, "bash", String(parentPid), command, ...args],
    env: mount === null ? { ...baseEnv } : withoutMountEntries(baseEnv, mount),
  };
}

export function startOutsideOwnMount(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv | undefined,
  options?: AppImageStartOptions,
): AppImageStart {
  const hasExplicitMount = options !== undefined && "mount" in options;
  const mount = hasExplicitMount ? (options.mount ?? null) : ownAppImageMount();
  if (mount === null && (hasExplicitMount || !isLinuxAppImage())) return { command, args, env };
  return buildMountExitStart(command, args, env, mount, options);
}

function relaunchInPlace(app: Pick<App, "relaunch">, args: string[]): void {
  Object.assign(process.env, bundledLibraryEnvironment());
  app.relaunch({ args });
}

export function relaunchApp(app: Pick<App, "relaunch">, args: string[]): void {
  const appImage = process.env.APPIMAGE?.trim();
  const mount = ownAppImageMount();
  if (!appImage || !mount) {
    relaunchInPlace(app, args);
    return;
  }
  try {
    const cwd = currentWorkingDirectory();
    const start = buildMountExitStart(appImage, args, process.env, mount, { cwd });
    const helper = spawn(start.command, start.args, {
      detached: true,
      stdio: "ignore",
      env: start.env,
      ...(cwdNeedsEscape(mount, cwd) ? { cwd: "/" } : {}),
    });
    helper.on("error", (error) => {
      logger.warn("The AppImage relaunch helper did not start.", toLogValue(error));
      relaunchInPlace(app, args);
    });
    helper.unref();
  } catch (error) {
    logger.warn("The AppImage relaunch helper did not start.", toLogValue(error));
    relaunchInPlace(app, args);
  }
}
