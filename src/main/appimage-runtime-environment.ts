import { dirname, join, resolve } from "node:path";

const APPIMAGE_LAUNCH_VARIABLES = ["ARGV0", "OWD"] as const;

let removedLibraryDirectory: string | null = null;

function removeBundledLibraryDirectory(environment: NodeJS.ProcessEnv): void {
  const entries = environment.LD_LIBRARY_PATH?.split(":");
  if (!entries) return;
  const bundled = [dirname(process.execPath), environment.APPDIR]
    .filter((directory) => directory !== undefined)
    .map((directory) => resolve(join(directory, "usr", "lib")));
  const removed = entries.find((entry) => bundled.includes(resolve(entry)));
  if (removed === undefined) return;
  removedLibraryDirectory = removed;
  const kept = entries.filter((entry) => !bundled.includes(resolve(entry)));
  if (kept.length > 0) environment.LD_LIBRARY_PATH = kept.join(":");
  else delete environment.LD_LIBRARY_PATH;
}

export function removeAppImageLaunchEnvironment(environment: NodeJS.ProcessEnv, platform: NodeJS.Platform): void {
  if (platform !== "linux") return;
  removeBundledLibraryDirectory(environment);
  if (environment.APPIMAGE === undefined && environment.APPDIR === undefined) return;
  for (const name of APPIMAGE_LAUNCH_VARIABLES) delete environment[name];
}

export function bundledLibraryEnvironment(): { LD_LIBRARY_PATH?: string } {
  if (removedLibraryDirectory === null) return {};
  const own = process.env.LD_LIBRARY_PATH;
  return { LD_LIBRARY_PATH: own ? `${removedLibraryDirectory}:${own}` : removedLibraryDirectory };
}
