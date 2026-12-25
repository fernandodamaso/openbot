import { existsSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import type { RequestPermissionRequest } from "@agentclientprotocol/sdk";
import { getString, isRecord } from "./protocol";

const UNTRUSTED_PATHS_TITLE = "Access paths outside trusted directories";
const PATH_SEPARATOR = ", ";
const UNCLEAR_PATH = /^$|^\s|\s$|^[~-]|[\\$*?[\]{}'"`\n]|(?:^|\/)\.\.(?:\/|$)/u;
const FOLDER_STEP = /^\s*cd[ \t]+(?:"([^"$`\\\n]+)"|'([^'\n]+)'|([\p{L}\p{N}_./@%+,:-]+))[ \t]*(?:&&|[;\n])/u;
const FOLDER_CHANGE = /(?<![\p{L}\p{N}_./-])(?:cd|pushd|popd|eval)(?![\p{L}\p{N}_./-])/u;
const MAX_LISTED_PATHS = 16;
const MAX_RESOLVED_PATHS = 64;

export function copilotReadPaths(
  toolCall: RequestPermissionRequest["toolCall"],
  cwd: string,
  command: string | null,
): string[] {
  const list = isRecord(toolCall.rawInput) ? getString(toolCall.rawInput, "path") : null;
  if (toolCall.title !== UNTRUSTED_PATHS_TITLE || list === null) return [];
  const listed = list.split(PATH_SEPARATOR);
  const steps = command === null && listed.every(isAbsolute) ? [] : folderSteps(command);
  if (steps === null || listed.length > MAX_LISTED_PATHS) return [];
  const entries = [...listed, ...steps];
  if (entries.some((path) => UNCLEAR_PATH.test(path))) return [];
  const reached = reachedPaths(entries, cwd);
  return reached === null || separatorIsInName(listed, reached.folders) ? [] : reached.paths;
}

function folderSteps(command: string | null): string[] | null {
  if (command === null) return null;
  const folders: string[] = [];
  let rest = command;
  for (let step = FOLDER_STEP.exec(rest); step; step = FOLDER_STEP.exec(rest)) {
    folders.push(step[1] ?? step[2] ?? step[3] ?? "");
    rest = rest.slice(step[0].length);
  }
  return FOLDER_CHANGE.test(rest) ? null : folders;
}

function reachedPaths(entries: readonly string[], cwd: string): { paths: string[]; folders: string[] } | null {
  const paths = new Set<string>();
  const folders = [cwd];
  for (const folder of folders) {
    for (const entry of entries) {
      const path = resolve(folder, entry);
      if (paths.has(path)) continue;
      if (paths.size === MAX_RESOLVED_PATHS) return null;
      paths.add(path);
      if (path !== cwd && isFolder(path)) folders.push(path);
    }
  }
  return { paths: [...paths], folders };
}

function separatorIsInName(listed: readonly string[], folders: readonly string[]): boolean {
  return listed.some((_, start) =>
    listed.slice(start + 1).some((last, offset) => {
      const [nameEnd = ""] = last.split("/", 1);
      const name = [...listed.slice(start, start + 1 + offset), nameEnd].join(PATH_SEPARATOR);
      return folders.some((folder) => existsSync(resolve(folder, name)));
    }),
  );
}

function isFolder(path: string): boolean {
  return existsSync(`${path}/.`);
}
