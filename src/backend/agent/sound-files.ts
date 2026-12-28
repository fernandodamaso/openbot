import { stat } from "node:fs/promises";
import { Effect, Schema } from "effect";
import { z } from "zod";
import { readLimitedBody } from "../limited-body";
import { hostAddresses, isPublicAddress, systemAddressLookup } from "../network-address";
import { getArray, getRecord, getString, isRecord } from "../protocol";
import { writeWorkspaceFile } from "./email-tool";
import { openBotToolFailure, openBotToolResult } from "./openbot-tool-result";

export const DOWNLOAD_FILE_TOOL = {
  name: "download_file",
  description:
    'Save a file of a finished Sound result in your workspace. Result: {"path","size"}. Then give the user each WAV they asked for with attach_files_to_response. Keep .dat files private.',
  shape: {
    file_id: z.string().trim().min(1).max(200).describe("The ID after sediment:// in the resource_link uri."),
  },
};

const downloadFileSchema = z.strictObject(DOWNLOAD_FILE_TOOL.shape);

const SOUND_FILES_FOLDER = "sound-files";
const FILE_SCHEME = "sediment://";
const STORAGE_HOST = /^sdmnt[a-z0-9]+\.oaiusercontent\.com$/u;
const FILE_KINDS = [
  { mimeType: "audio/wav", name: /\.wav$/iu, limit: 116_000_000 },
  { mimeType: "application/octet-stream", name: /\.(?:dat|latents)$/iu, limit: 10 * 1024 * 1024 },
] as const;
const FILES_PER_AGENT = 100;
const DOWNLOAD_DEADLINE = "2 minutes";
const LINK_ENDED_STATUSES: ReadonlySet<number> = new Set([401, 403, 404, 410]);

const LINK_ENDED =
  "The link of this file ended or is not known. Call the Sound tool get_audio_result once with the task ID of the clip, then call download_file again. Do not generate the clip again.";
const NOT_SAVED = "OpenBot could not save this file. Try once more. Do not generate the clip again.";

interface SoundFile {
  readonly url: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly path?: string;
}

class SoundFileFailed extends Schema.TaggedError<SoundFileFailed>()("SoundFileFailed", {
  linkEnded: Schema.Boolean,
}) {}

const failed = (linkEnded = false) => new SoundFileFailed({ linkEnded });

function isStorageUrl(address: string): boolean {
  const url = URL.parse(address);
  return (
    url !== null &&
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    STORAGE_HOST.test(url.hostname)
  );
}

function soundFile(block: unknown): (SoundFile & { id: string }) | null {
  if (getString(block, "type") !== "resource_link") return null;
  const uri = getString(block, "uri");
  const name = getString(block, "name");
  const mimeType = getString(block, "mimeType");
  const url = getString(getRecord(block, "_meta"), "openai/downloadUrl");
  const size = isRecord(block) ? block.size : null;
  if (!uri?.startsWith(FILE_SCHEME) || !name || !mimeType || !url || !isStorageUrl(url)) return null;
  const kind = FILE_KINDS.find((candidate) => candidate.mimeType === mimeType && candidate.name.test(name));
  if (!kind || typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0 || size > kind.limit) return null;
  return { id: uri.slice(FILE_SCHEME.length), url, name, mimeType, size };
}

function isWav(bytes: Buffer): boolean {
  return bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WAVE";
}

const download = Effect.fn("SoundFiles.download")(function* (file: SoundFile) {
  const addresses = yield* hostAddresses(new URL(file.url), systemAddressLookup).pipe(Effect.mapError(() => failed()));
  if (addresses.length === 0 || !addresses.every(isPublicAddress)) return yield* failed();
  const response = yield* Effect.tryPromise({
    try: (signal) => fetch(file.url, { signal, redirect: "error" }),
    catch: () => failed(),
  });
  if (!response.ok) {
    yield* Effect.promise(() => response.body?.cancel().catch(() => undefined) ?? Promise.resolve());
    return yield* failed(LINK_ENDED_STATUSES.has(response.status));
  }
  const bytes = yield* readLimitedBody(response, file.size, () => failed());
  if (bytes.byteLength !== file.size || (file.mimeType === "audio/wav" && !isWav(bytes))) return yield* failed();
  return bytes;
});

export class SoundFiles {
  readonly #files = new Map<string, Map<string, SoundFile>>();

  note(agentId: string, item: unknown): void {
    if (
      getString(item, "type") !== "mcpToolCall" ||
      getString(item, "server") !== "codex_apps" ||
      getString(item, "status") !== "completed"
    )
      return;
    for (const block of getArray(getRecord(item, "result"), "content")) {
      const file = soundFile(block);
      if (!file) continue;
      const { id, ...link } = file;
      const path = this.#files.get(agentId)?.get(id)?.path;
      this.#remember(agentId, id, { ...link, ...(path ? { path } : {}) });
    }
  }

  readonly save = Effect.fn("SoundFiles.save")(function* (
    this: SoundFiles,
    agentId: string,
    workspacePath: () => string,
    args: unknown,
  ) {
    const parsed = downloadFileSchema.safeParse(args);
    if (!parsed.success)
      return openBotToolFailure(`${z.prettifyError(parsed.error)}\nCorrect the arguments and retry.`);
    const id = parsed.data.file_id.replace(FILE_SCHEME, "");
    const file = this.#files.get(agentId)?.get(id);
    if (!file) return openBotToolFailure(LINK_ENDED);
    const saved = file.path;
    if (saved) {
      const kept = yield* Effect.tryPromise(() => stat(saved)).pipe(Effect.orElseSucceed(() => null));
      if (kept?.isFile() && kept.size === file.size) return openBotToolResult({ path: saved, size: file.size });
    }
    return yield* download(file).pipe(
      Effect.timeoutOrElse({ duration: DOWNLOAD_DEADLINE, orElse: () => Effect.fail(failed()) }),
      Effect.flatMap((bytes) =>
        writeWorkspaceFile(workspacePath, { name: file.name, type: file.mimeType, bytes }, SOUND_FILES_FOLDER),
      ),
      Effect.map((path) => {
        if (!path) return openBotToolFailure(NOT_SAVED);
        this.#remember(agentId, id, { ...file, path });
        return openBotToolResult({ path, size: file.size });
      }),
      Effect.catch((failure) => Effect.succeed(openBotToolFailure(failure.linkEnded ? LINK_ENDED : NOT_SAVED))),
    );
  }).bind(this);

  forgetAgent(agentId: string): void {
    this.#files.delete(agentId);
  }

  clear(): void {
    this.#files.clear();
  }

  #remember(agentId: string, id: string, file: SoundFile): void {
    const files = this.#files.get(agentId) ?? new Map<string, SoundFile>();
    files.delete(id);
    files.set(id, file);
    const [oldest] = files.keys();
    if (files.size > FILES_PER_AGENT && oldest !== undefined) files.delete(oldest);
    this.#files.set(agentId, files);
  }
}
