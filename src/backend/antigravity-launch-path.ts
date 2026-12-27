import { link } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import type { AgentCliInfo } from "./cli";
import { isSameFile, makePrivateWindowsLink } from "./windows-link-folder";

const logger = createOpenBotLogger("antigravity-launch-path");

const CHARACTER_REFUSED_BY_CLI = "!";

const LINK_FOLDER_PREFIX = "OpenBot-gemini-";

const LINK_NAME = "openbot-gemini-cli.exe";

const launchLinks = new Map<string, string>();

const pendingLinks = new Map<string, Promise<void>>();

export const prepareAntigravityLaunchPath = Effect.fn("AntigravityLaunchPath.prepare")(function* (executable: string) {
  if (process.platform !== "win32" || !isRefusedProgram(executable) || currentLink(executable)) return;
  const pending =
    pendingLinks.get(executable) ?? saveLaunchLink(executable).finally(() => pendingLinks.delete(executable));
  pendingLinks.set(executable, pending);
  yield* Effect.promise(() => pending);
});

export function antigravityLaunchCli(cli: AgentCliInfo): AgentCliInfo {
  const executable = currentLink(cli.executable);
  return executable ? { ...cli, executable } : cli;
}

function isRefusedProgram(executable: string): boolean {
  return extname(executable).toLowerCase() === ".exe" && dirname(executable).includes(CHARACTER_REFUSED_BY_CLI);
}

function currentLink(executable: string): string | null {
  const saved = launchLinks.get(executable);
  return saved && isSameFile(saved, executable) ? saved : null;
}

async function saveLaunchLink(executable: string): Promise<void> {
  try {
    const launchLink = await makePrivateWindowsLink({
      folderPrefix: LINK_FOLDER_PREFIX,
      name: LINK_NAME,
      create: (target) => link(executable, target),
    });
    launchLinks.set(executable, launchLink);
  } catch (error) {
    logger.warn("OpenBot could not link the Gemini CLI to a path without an exclamation mark.", {
      code: error instanceof Error && "code" in error ? String(error.code) : null,
    });
  }
}
