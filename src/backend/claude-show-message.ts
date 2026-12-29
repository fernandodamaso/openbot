import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

export const SHOW_MESSAGE_TOOL = "show_message";
const CLAUDE_SHOW_MESSAGE_TOOL = `mcp__openbot__${SHOW_MESSAGE_TOOL}`;

export const SHOW_MESSAGE_TOOL_DEFINITION = {
  name: SHOW_MESSAGE_TOOL,
  description: [
    "Show the user a Markdown message in the chat now, word for word, and continue.",
    "Text that you write before a tool call can reach the user only as a one-sentence summary.",
    "So before AskUserQuestion, openbot.ask_ui, openbot.request_api_key or another card that waits for the user,",
    "send what the user must read first with this tool: an explanation, a comparison, a recommendation, steps or links.",
    "Call it alone, then open the card. Do not write the same text in your reply too.",
    "Not for progress notes, for a final answer or for subagents.",
  ].join(" "),
  shape: { text: z.string().trim().min(1).describe("The full message, in the user's language.") },
};

const showMessageInput = z.object(SHOW_MESSAGE_TOOL_DEFINITION.shape);

export function isShowMessageCall(name: string): boolean {
  return name === CLAUDE_SHOW_MESSAGE_TOOL;
}

export function shownMessageText(call: { name: string; input: unknown }): string {
  return isShowMessageCall(call.name) ? messageText(call.input) : "";
}

export function showMessageResult(input: unknown): CallToolResult {
  return messageText(input)
    ? { content: [{ type: "text", text: "Shown to the user." }] }
    : {
        content: [
          { type: "text", text: "Nothing was shown. Call it again with only text, a string that is not empty." },
        ],
        isError: true,
      };
}

function messageText(input: unknown): string {
  return showMessageInput.safeParse(input).data?.text ?? "";
}
