import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";

const appFolders = [
  "/Applications",
  "/Applications/Utilities",
  "/System/Applications",
  "/System/Applications/Utilities",
  join(homedir(), "Applications"),
];

const appsIn = (folder: string) =>
  Effect.tryPromise(() => readdir(folder)).pipe(
    Effect.map((names) => names.filter((name) => name.endsWith(".app")).map((name) => name.slice(0, -4).trim())),
    Effect.catch(() => Effect.succeed<string[]>([])),
  );

export const installedMacApps = Effect.fn("ScreenAssistant.installedMacApps")(function* () {
  if (process.platform !== "darwin") return [];
  const folders = yield* Effect.all(appFolders.map(appsIn), { concurrency: "unbounded" });
  return ["Finder", ...folders.flat()];
});
