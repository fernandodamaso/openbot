import { type WebContents, webContents } from "electron";
import type { DynamicToolCallParams } from "../src/backend/protocol";
import { waitForPresentedFrame } from "./browser-smoke-frames";

export const secretCall = (
  tool: string,
  callId: string,
  args: DynamicToolCallParams["arguments"],
): DynamicToolCallParams => ({
  namespace: "openbot_browser",
  tool,
  threadId: "secret-thread",
  ownerAgentId: "secret-agent",
  turnId: "secret-turn",
  callId,
  arguments: args,
});

export function contentsAt(url: string): WebContents {
  const contents = webContents.getAllWebContents().find((item) => item.getURL() === url);
  if (!contents) throw new Error(`Missing fixture page ${url}.`);
  return contents;
}

export async function presentedContentsAt(url: string): Promise<WebContents> {
  const contents = contentsAt(url);
  await waitForPresentedFrame(contents);
  return contents;
}
