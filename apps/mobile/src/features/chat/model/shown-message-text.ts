import { LONG_MESSAGE_CHARACTERS, longMessagePreview, streamedMessageStart } from "@openbot/contracts/long-message";
import type { ChatBubbleMessage } from "./chat-messages";
import { fenceAfterLine } from "./markdown-preview-parts";

const MAX_STREAMED_MESSAGES = 500;
const streamedMessages = new Set<string>();

function rememberStreamed(id: string): void {
  if (streamedMessages.has(id)) return;
  streamedMessages.add(id);
  if (streamedMessages.size <= MAX_STREAMED_MESSAGES) return;
  const oldest = streamedMessages.values().next();
  if (!oldest.done) streamedMessages.delete(oldest.value);
}

export function shownMessageText({ id, body, streaming }: Pick<ChatBubbleMessage, "id" | "body" | "streaming">) {
  if (streaming) rememberStreamed(id);
  if (body.length <= LONG_MESSAGE_CHARACTERS) return body;
  return streamedMessages.has(id) ? streamedMessageStart(body) : longMessagePreview(body);
}

const MARKDOWN_BLOCK_LINES = 500;
const MARKDOWN_LINES = 3_000;
const LIST_LINE = /^\s*(?:[-*+]|\d{1,9}[.)])\s|^(?: {2}|\t)/u;

export function readsAsMarkdown(text: string): boolean {
  let lines = 0;
  let blockLines = 0;
  let blockStart = 0;
  let afterBlank = false;
  let fence: string | null = null;
  for (let index = 0; index < text.length; ) {
    const newline = text.indexOf("\n", index);
    const end = newline === -1 ? text.length : newline;
    const line = text.slice(index, end);
    const inFence = fence !== null;
    fence = fenceAfterLine(line, fence);
    if (inFence || fence) {
      blockStart = end;
      blockLines = 0;
    } else if (!line.trim()) afterBlank = true;
    else {
      if (afterBlank && !LIST_LINE.test(line)) {
        blockStart = index;
        blockLines = 0;
      }
      afterBlank = false;
      lines += 1;
      blockLines += 1;
      if (lines > MARKDOWN_LINES || blockLines > MARKDOWN_BLOCK_LINES || end - blockStart > LONG_MESSAGE_CHARACTERS)
        return false;
    }
    index = end + 1;
  }
  return true;
}
