import type { AttachmentSummary } from "@openbot/contracts/ipc";
import { createEffect } from "solid-js";
import type { AttachmentMediaSource } from "./AttachmentCards";

export const REMOTE_PREVIEW_URL = /^openbot-remote-attachment:/;

function remotePosterUrl(previewUrl: string): string | undefined {
  if (!REMOTE_PREVIEW_URL.test(previewUrl)) return undefined;
  const url = URL.parse(previewUrl);
  url?.searchParams.set("poster", "1");
  return url?.toString();
}

export function createVideoPoster(
  video: () => AttachmentSummary | undefined,
  mediaSource: () => AttachmentMediaSource | undefined,
): () => string | undefined {
  createEffect(
    () => {
      const attachment = video();
      const source = mediaSource();
      if (!attachment || attachment.previewUrl || source?.url(attachment.id)) return;
      return { attachment, source };
    },
    (missing) => {
      if (missing) void missing.source?.loadPoster?.(missing.attachment);
    },
  );
  return () => {
    const attachment = video();
    if (!attachment) return undefined;
    return attachment.previewUrl ? remotePosterUrl(attachment.previewUrl) : mediaSource()?.posterUrl?.(attachment.id);
  };
}
