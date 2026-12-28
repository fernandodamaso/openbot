import type { WebContents, WebFrameMain } from "electron";

export function liveFrames(contents: WebContents): WebFrameMain[] {
  if (contents.isDestroyed() || contents.mainFrame.isDestroyed()) return [];
  const frames: (WebFrameMain | null)[] = contents.mainFrame.framesInSubtree;
  return frames.flatMap((frame) => (frame === null || frame.isDestroyed() ? [] : [frame]));
}
