import type { ChatPreviewKind } from "@openbot/contracts/chat-preview";
import { createEntryStore } from "./entry-store";

export interface CodePreviewEntry {
  kind: ChatPreviewKind | "chart" | "markdown" | "text" | "pdf" | "spreadsheet";
  source: string;
  language?: string;
  title?: string;
  file?: { uri: string; name: string; mimeType: string };
  remoteContent?: boolean;
  looseTables?: boolean;
  math?: boolean;
}

export const { store: storeCodePreview, entry: codePreview } = createEntryStore<CodePreviewEntry>();
