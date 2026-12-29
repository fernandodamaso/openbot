import { NO_PLACED_CHAT_PAGES, type PlacedChatPages, placedChatPages } from "@openbot/contracts/chat-page-links";
import { parseFinishedChatMarkdown, parseStreamingChatMarkdown } from "./chat-markdown-parser";
import type { ChatMessage } from "./chat-messages";
import type { TurnStepsSummary } from "./turn-thinking";

export function placedPagesOf(messages: readonly ChatMessage[]): PlacedChatPages {
  if (
    !messages.some(
      (message) => message.kind === "message" && message.author === "agent" && message.visual !== undefined,
    )
  )
    return NO_PLACED_CHAT_PAGES;
  const streamingIds = new Set<string>();
  const sources = messages.flatMap((message) => {
    if (message.kind !== "message" || message.author !== "agent") return [];
    const page = message.visual !== undefined;
    if (message.streaming) streamingIds.add(message.id);
    return [
      {
        id: message.id,
        turnId: message.turnId,
        page,
        replyText: page || message.progress ? null : message.body,
      },
    ];
  });
  return placedChatPages(sources, (text, source) =>
    streamingIds.has(source.id)
      ? parseStreamingChatMarkdown(text, true, true)
      : parseFinishedChatMarkdown(text, true, true),
  );
}

export function summariesOnReplies(
  summaries: ReadonlyMap<string, TurnStepsSummary> | undefined,
  placed: PlacedChatPages,
): ReadonlyMap<string, TurnStepsSummary> | undefined {
  if (!summaries || placed.replyByPage.size === 0) return summaries;
  return new Map([...summaries].map(([rowId, summary]) => [placed.replyByPage.get(rowId) ?? rowId, summary]));
}
