import type { ChatPreviewKind } from "@openbot/contracts/chat-preview";
import type { ChatBubbleMessage } from "./chat-messages";
import { createEntryStore } from "./entry-store";
import type { MessageFileActionsOf } from "./message-file-target";

export interface CodePreviewEntry {
  kind: ChatPreviewKind | "chart" | "markdown" | "text" | "pdf" | "spreadsheet";
  source: string;
  language?: string;
  title?: string;
  file?: { uri: string; name: string; mimeType: string };
  remoteContent?: boolean;
  looseTables?: boolean;
  math?: boolean;
  message?: { author: ChatBubbleMessage["author"]; serverId: string; fileActions: MessageFileActionsOf };
}

export const { store: storeCodePreview, entry: codePreview } = createEntryStore<CodePreviewEntry>();
