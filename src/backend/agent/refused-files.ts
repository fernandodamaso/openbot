import { type DynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { redactText } from "@openbot/logging";
import { getRecord, getString } from "../protocol";

const REFUSED_FILE_LIMIT = 5;

export function readFilePaths(item: DynamicRecord, filePaths: readonly unknown[]): string[] {
  if (item.type !== "toolCall" || item.toolKind !== "read") return [];
  const reported = filePaths.filter(isString);
  if (reported.length > 0) return reported;
  const path = getString(getRecord(item, "arguments"), "Path");
  return path ? [path] : [];
}

export function newestFiles(earlier: readonly string[], added: readonly string[]): string[] {
  const fresh = new Set(added);
  return [...earlier.filter((path) => !fresh.has(path)), ...fresh].slice(-REFUSED_FILE_LIMIT);
}

export const REFUSED_SOUND_NOTE = [
  "The model service refused an earlier request in this chat because it could not read a sound. It did not say which one. It can be any sound that you loaded, also a clip that you made.",
  "Do not load the same sounds again in the same form: the same refusal would stop your work. For each sound that you still need, first check that the file has audio in it, then load a new, shorter copy in a common format such as WAV. If that is not possible, finish the other parts of the task without that sound.",
  "In your answer, say which sounds you could not check.",
].join("\n");

export function refusedFilesNote(files: readonly string[]): string {
  return [
    "The model service refused an earlier request in this chat because it could not read a file. You opened these files just before the refusal, so one of them is the possible cause:",
    ...files.map((path) => `- ${JSON.stringify(redactText(path))}`),
    "Do not open these files with your file reading tool again: the same refusal would stop your work. If you need one of them, get its content another way, for example extract its text with a script. If that is not possible, tell the user which file you could not read.",
  ].join("\n");
}
