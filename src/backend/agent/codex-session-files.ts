import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Effect } from "effect";

const SESSION_FILE =
  /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:_[0-9a-f-]{36})?\.jsonl(?:\.zst)?$/u;
const DATE_FOLDERS = [/^\d{4}$/u, /^\d{2}$/u, /^\d{2}$/u];

export interface CodexSessionFiles {
  sessionIds: ReadonlySet<string>;
  complete: boolean;
}

export function readCodexSessionFiles(home: string): Effect.Effect<CodexSessionFiles> {
  return Effect.promise(async () => {
    const sessionIds = new Set<string>();
    let complete = true;
    const visit = async (folder: string, [dateFolder, ...deeper]: readonly RegExp[]): Promise<void> => {
      let names: string[];
      try {
        names = await readdir(folder);
      } catch (error) {
        if (!isMissingFolder(error)) complete = false;
        return;
      }
      for (const name of names) {
        const id = SESSION_FILE.exec(name)?.[1];
        if (id) sessionIds.add(id);
        else if (dateFolder?.test(name)) await visit(join(folder, name), deeper);
      }
    };
    await visit(join(home, "sessions"), DATE_FOLDERS);
    await visit(join(home, "archived_sessions"), []);
    return { sessionIds, complete };
  });
}

function isMissingFolder(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
}
