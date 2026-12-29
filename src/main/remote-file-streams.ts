import { createHash } from "node:crypto";
import { attachmentMimeTypeForName, playableMediaKind } from "@openbot/contracts/attachment-files";
import type { AttachmentByteRange } from "@openbot/contracts/team-protocol/attachment-ranges-v1";
import {
  type HostFileInfo,
  type HostFileTarget,
  hostFileRangePath,
} from "@openbot/contracts/team-protocol/file-ranges-v1";

const STREAM_LIMIT = 64;

interface RemoteFileStream {
  serverId: string;
  file: HostFileTarget;
  info: HostFileInfo;
}

export function isPlayableFileName(name: string): boolean {
  return playableMediaKind(attachmentMimeTypeForName(name)) !== null;
}

export class RemoteFileStreams {
  readonly #streams = new Map<string, RemoteFileStream>();

  add(stream: RemoteFileStream): string {
    const { serverId, file, info } = stream;
    const agentId = file.kind === "workspace" ? file.agentId : null;
    const id = `file-${createHash("sha256")
      .update(JSON.stringify([serverId, agentId, file.path, info.version]))
      .digest("hex")}`;
    this.#streams.delete(id);
    this.#streams.set(id, stream);
    for (const oldest of this.#streams.keys()) {
      if (this.#streams.size <= STREAM_LIMIT) break;
      this.#streams.delete(oldest);
    }
    return id;
  }

  piece(serverId: string, id: string, range: AttachmentByteRange): { path: string; mimeType: string } | null {
    const stream = this.#streams.get(id);
    if (stream?.serverId !== serverId) return null;
    return {
      path: hostFileRangePath(stream.file, stream.info.version, range),
      mimeType: attachmentMimeTypeForName(stream.info.name),
    };
  }

  forget(serverId: string): void {
    for (const [id, stream] of this.#streams) if (stream.serverId === serverId) this.#streams.delete(id);
  }

  clear(): void {
    this.#streams.clear();
  }
}
