import { readFile, realpath } from "node:fs/promises";
import { dirname } from "node:path";
import { attachmentMimeTypeForName } from "@openbot/contracts/attachment-files";
import { isChatVisualMimeType } from "@openbot/contracts/chat-visual";
import { ATTACHMENT_LIMITS, PAGE_FILE_LIMIT } from "@openbot/contracts/input-limits";
import { type FilePreview, filePreviewKindForFile } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { attachmentCall } from "../backend/attachment-effects";
import { filePreviewPages, type RemotePageFiles } from "./file-preview-pages";

function previewKindForSize(name: string, mimeType: string, size: number): FilePreview["previewKind"] {
  if (isChatVisualMimeType(mimeType) && size > PAGE_FILE_LIMIT) return "none";
  return filePreviewKindForFile(name, mimeType);
}

function registerPreview(
  preview: FilePreview & { bytes: Uint8Array },
  generation: number,
  folder?: string,
  remoteFiles?: RemotePageFiles,
): FilePreview {
  const { mimeType, bytes, name } = preview;
  const pageUrl = filePreviewPages.add(mimeType, bytes, generation, folder, name, remoteFiles);
  if (pageUrl) return { ...preview, pageUrl };
  return isChatVisualMimeType(mimeType) ? { ...preview, previewKind: "none" } : preview;
}

export function filePreviewFromBytes(
  name: string,
  bytes: Uint8Array,
  generation: number,
  remoteFiles?: RemotePageFiles,
): FilePreview {
  if (bytes.byteLength > ATTACHMENT_LIMITS.fileBytes) throw new Error(sourceText("error.attachment.previewTooLarge"));
  const mimeType = attachmentMimeTypeForName(name);
  const kind = previewKindForSize(name, mimeType, bytes.byteLength);
  if (kind === "none") return { name, size: bytes.byteLength, mimeType, previewKind: kind, bytes: null };
  return registerPreview(
    { name, size: bytes.byteLength, mimeType, previewKind: kind, bytes },
    generation,
    undefined,
    remoteFiles,
  );
}

export const localFilePreview = Effect.fn("FilePreview.local")(function* (
  path: string,
  name: string,
  size: number,
  generation: number,
  maxBytes: number = ATTACHMENT_LIMITS.fileBytes,
) {
  const mimeType = attachmentMimeTypeForName(name);
  const limit = Math.min(maxBytes, ATTACHMENT_LIMITS.fileBytes);
  const previewKind = size > limit ? "none" : previewKindForSize(name, mimeType, size);
  const preview: FilePreview = { name, size, mimeType, previewKind, bytes: null };
  if (previewKind === "none") return preview;

  const bytes = new Uint8Array(yield* attachmentCall(() => readFile(path)));
  const folder = isChatVisualMimeType(mimeType)
    ? yield* attachmentCall(() => realpath(dirname(path))).pipe(Effect.orElseSucceed(() => undefined))
    : undefined;
  return registerPreview({ ...preview, bytes }, generation, folder);
});
