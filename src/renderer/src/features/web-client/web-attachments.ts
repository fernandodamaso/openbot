import { attachmentMimeTypeForName } from "@openbot/contracts/attachment-files";
import { CHAT_VISUAL_PAGE_LIMIT, isChatVisualMimeType } from "@openbot/contracts/chat-visual";
import { type AttachmentSummary, type FilePreview, filePreviewKindForFile } from "@openbot/contracts/ipc";
import type { RemoteDownloadWatch } from "@openbot/team-client/remote-peer";
import { currentText } from "@openbot/ui/text";
import type { WebAttachmentMedia } from "./web-attachment-media";
import { createDownloadLimit, type DownloadLimit } from "./web-download-limit";
import { createWebFileSaver } from "./web-file-download";
import { type WebFile, type WebWorkspaceRuntime, webFileBytes } from "./web-runtime";

const VISUAL_PAGE_CACHE = 8;
const VISUAL_PAGE_READS = 4;
const visualPageReads = new WeakMap<VisualPageRemote, DownloadLimit>();

type VisualPageRemote = Pick<WebWorkspaceRuntime, "download">;

export function createWebAttachmentFiles(
  remote: Pick<WebWorkspaceRuntime, "download" | "sharedFile" | "workspaceFile">,
  hostId: () => string,
  media: Pick<WebAttachmentMedia, "file" | "keep">,
) {
  const save = createWebFileSaver();
  const pages = new Map<string, Promise<string>>();
  const readPage = visualPageQueue(remote);
  return {
    async download(id: string, progress?: RemoteDownloadWatch): Promise<void> {
      const held = await media.file(id);
      if (held) {
        save({ name: held.name, blob: new Blob([held.blob], { type: "application/octet-stream" }) });
        return;
      }
      const file = await remote.download(id, progress);
      const bytes = webFileBytes(file);
      media.keep(downloadedSummary(id, file, bytes.byteLength), bytes);
      save({ name: file.name, blob: new Blob([bytes], { type: "application/octet-stream" }) });
    },
    async preview(attachment: AttachmentSummary): Promise<FilePreview> {
      const held = await media.file(attachment.id);
      if (held) {
        const bytes = new Uint8Array(await held.blob.arrayBuffer());
        return previewOf(attachment.name, attachment.mimeType || held.blob.type, bytes);
      }
      const file = await remote.download(attachment.id);
      const bytes = webFileBytes(file);
      media.keep(attachment, bytes);
      return previewOf(file.name, file.mimeType, bytes);
    },
    async original(attachment: AttachmentSummary): Promise<Blob> {
      const held = await media.file(attachment.id);
      if (held) return held.blob;
      const file = await remote.download(attachment.id);
      const bytes = webFileBytes(file);
      media.keep(attachment, bytes);
      return new Blob([bytes], { type: attachment.mimeType || file.mimeType });
    },
    visualPage(attachment: AttachmentSummary): Promise<string> {
      const key = `${hostId()}:${attachment.id}`;
      const cached = pages.get(key);
      if (cached) {
        pages.delete(key);
        pages.set(key, cached);
        return cached;
      }
      const page = readPage(() => readVisualPage(remote, attachment));
      pages.set(key, page);
      page.catch(() => pages.delete(key));
      for (const old of pages.keys()) {
        if (pages.size <= VISUAL_PAGE_CACHE) break;
        pages.delete(old);
      }
      return page;
    },
    async saveShared(path: string): Promise<void> {
      const file = await remote.sharedFile(path);
      save({ name: file.name, blob: new Blob([webFileBytes(file)], { type: "application/octet-stream" }) });
    },
    async saveWorkspace(agentId: string, path: string): Promise<void> {
      const file = await remote.workspaceFile(agentId, path);
      save({ name: file.name, blob: new Blob([webFileBytes(file)], { type: "application/octet-stream" }) });
    },
    async previewShared(path: string): Promise<FilePreview> {
      const file = await remote.sharedFile(path);
      return filePreview({ ...file, mimeType: attachmentMimeTypeForName(file.name) });
    },
    async previewWorkspace(agentId: string, path: string, options?: { exactPath?: boolean }): Promise<FilePreview> {
      const file = await remote.workspaceFile(agentId, path, options);
      return filePreview({ ...file, mimeType: attachmentMimeTypeForName(file.name) });
    },
  };
}

function visualPageQueue(remote: VisualPageRemote) {
  const shared = visualPageReads.get(remote);
  if (shared) return shared;
  const queue = createDownloadLimit(VISUAL_PAGE_READS);
  visualPageReads.set(remote, queue);
  return queue;
}

async function readVisualPage(
  remote: Pick<WebWorkspaceRuntime, "download">,
  attachment: AttachmentSummary,
): Promise<string> {
  const unavailable = () => new Error(currentText().t("webClient.error.fileTransfer"));
  if (!isChatVisualMimeType(attachment.mimeType) || attachment.size > CHAT_VISUAL_PAGE_LIMIT) throw unavailable();
  const file = filePreview(await remote.download(attachment.id));
  if (!isChatVisualMimeType(file.mimeType) || !file.bytes || file.bytes.byteLength > CHAT_VISUAL_PAGE_LIMIT)
    throw unavailable();
  return new TextDecoder().decode(file.bytes);
}

function downloadedSummary(id: string, file: WebFile, size: number): AttachmentSummary {
  const mimeType = file.mimeType || attachmentMimeTypeForName(file.name);
  const previewKind = filePreviewKindForFile(file.name, mimeType);
  const image = previewKind === "image";
  return {
    id,
    name: file.name,
    size,
    kind: image ? "image" : "file",
    mimeType,
    previewKind: image ? "image" : "none",
    previewUrl: null,
  };
}

function filePreview(file: WebFile): FilePreview {
  return previewOf(file.name, file.mimeType, webFileBytes(file));
}

function previewOf(name: string, mimeType: string, bytes: Uint8Array<ArrayBuffer>): FilePreview {
  return {
    name,
    size: bytes.byteLength,
    mimeType,
    previewKind: filePreviewKindForFile(name, mimeType),
    bytes,
  };
}

export async function openWebLink(value: string): Promise<void> {
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new Error(currentText().t("webClient.error.linkBlocked"));
  window.open(url.href, "_blank", "noopener,noreferrer");
}
