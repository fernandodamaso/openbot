import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { type AgentProviderId, isAgentProvider } from "@openbot/contracts/ipc";
import { isString } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { writeJsonFileAtomically } from "./atomic-json-file";
import { isMissingFileError } from "./file-errors";
import { isRecord } from "./protocol";
import { StoredStateFailure, storedIO } from "./stored-state-effects";

export const LEFT_AGENT_FOLDERS = "agent-folder-removals";
const FILE_SUFFIX = ".json";
const FILE_NAME = /^[a-z0-9][a-z0-9-]{0,63}\.json$/u;

export interface LeftAgentFolder {
  agentId: string;
  workspacePath: string | null;
  providers: AgentProviderId[];
  noticeShown: boolean;
}

function decodeLeftFolder(agentId: string, contents: string): LeftAgentFolder {
  let stored: unknown = null;
  try {
    stored = JSON.parse(contents);
  } catch {}
  const fields = isRecord(stored) ? stored : {};
  return {
    agentId,
    workspacePath: isString(fields.workspacePath) ? fields.workspacePath : null,
    providers: Array.isArray(fields.providers) ? fields.providers.filter(isAgentProvider) : [],
    noticeShown: fields.noticeShown === true,
  };
}

export class LeftAgentFolders {
  readonly #root: string;

  constructor(root: string) {
    this.#root = root;
  }

  has(agentId: string): boolean {
    return existsSync(this.#path(agentId));
  }

  save({ agentId, ...folder }: LeftAgentFolder): Effect.Effect<void, StoredStateFailure> {
    return storedIO(() => mkdir(this.#root, { recursive: true, mode: 0o700 })).pipe(
      Effect.andThen(
        writeJsonFileAtomically(this.#path(agentId), { version: 1, ...folder }).pipe(
          Effect.mapError(({ cause }) => new StoredStateFailure({ cause })),
        ),
      ),
    );
  }

  forget(agentId: string): Effect.Effect<void, StoredStateFailure> {
    return storedIO(() => rm(this.#path(agentId), { force: true }));
  }

  list(): Effect.Effect<LeftAgentFolder[], StoredStateFailure> {
    return storedIO(async () => {
      const names = await readdir(this.#root).catch((error: unknown) => {
        if (isMissingFileError(error)) return [];
        throw error;
      });
      return Promise.all(
        names
          .filter((name) => FILE_NAME.test(name))
          .map(async (name) =>
            decodeLeftFolder(
              name.slice(0, -FILE_SUFFIX.length),
              await readFile(join(this.#root, name), "utf8").catch(() => ""),
            ),
          ),
      );
    });
  }

  #path(agentId: string): string {
    return join(this.#root, `${agentId}${FILE_SUFFIX}`);
  }
}
