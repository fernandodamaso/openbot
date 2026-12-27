import { symlink } from "node:fs/promises";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { isSameFile, makePrivateWindowsLink, windowsProgramData } from "../backend/windows-link-folder";
import { isAscii, windowsShortPath } from "./windows-short-path";

const logger = createOpenBotLogger("windows-ascii-folder");

const folderLinks = new Map<string, string>();

export const windowsAsciiFolder = Effect.fn("WindowsAsciiFolder.find")(function* (folder: string) {
  const shortPath = windowsShortPath(folder);
  if (process.platform !== "win32" || isAscii(shortPath)) return shortPath;
  return yield* Effect.promise(() => linkedFolder(folder));
});

async function linkedFolder(folder: string): Promise<string> {
  try {
    const saved = folderLinks.get(folder);
    if (saved && isSameFile(saved, folder)) return saved;
    if (!isAscii(windowsProgramData())) throw new Error("The ProgramData path is not ASCII.");
    const link = await makePrivateWindowsLink({
      folderPrefix: "OpenBot-remote-desktop-",
      name: "state",
      create: (target) => symlink(folder, target, "junction"),
    });
    folderLinks.set(folder, link);
    return link;
  } catch (error) {
    logger.warn("OpenBot could not link the remote desktop folder to an ASCII path, so Sunshine may not start.", {
      code: error instanceof Error && "code" in error ? String(error.code) : null,
    });
    return folder;
  }
}
