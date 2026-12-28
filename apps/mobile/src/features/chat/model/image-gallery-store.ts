import type { AttachmentSummary } from "@openbot/contracts/ipc";
import { createEntryStore } from "./entry-store";

export interface ImageGalleryEntry {
  serverId: string;
  kind: "images" | "files";
  images: readonly AttachmentSummary[];
}

export const { store: storeImageGallery, entry: imageGallery } = createEntryStore<ImageGalleryEntry>();
