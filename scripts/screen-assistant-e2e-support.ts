import { type EventEmitter, once } from "node:events";
import type { Rectangle } from "electron";

export async function untilEvent(events: EventEmitter, event: string, ready: () => boolean, waitMs: number) {
  const signal = AbortSignal.timeout(waitMs);
  while (!ready()) await once(events, event, { signal });
}

const treeSnapshot = (revision: number) => `s${revision.toString(16).padStart(8, "0")}`;

export function buttonTree(window: {
  pid: number;
  windowId: number;
  title: string;
  bounds: Rectangle;
  revision: number;
  buttons: {
    title: string;
    enabled: boolean;
    role?: string;
    frame: { x: number; y: number; w: number; h: number };
  }[];
}) {
  const snapshot = treeSnapshot(window.revision);
  const elements = window.buttons.map((button, index) => ({
    role: "AXButton",
    ...button,
    actions: ["AXPress"],
    element_index: index + 1,
    element_token: `${snapshot}:${index + 1}`,
  }));
  return {
    structuredContent: {
      pid: window.pid,
      window_id: window.windowId,
      window_title: window.title,
      window_bounds: window.bounds,
      snapshot_id: snapshot,
      ui_tree_revision: window.revision,
      truncated: false,
      elements,
      returned_element_count: elements.length,
      total_element_count: elements.length,
    },
  };
}
