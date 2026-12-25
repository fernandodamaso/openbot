import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";

const MAX_WINDOWS = 256;
const TREE_ROW = /^( *)- (\[\d+\] .*|[a-z][a-z ]* = .*)$/gmu;
const NAMED_ROW = /^(?:\[\d+\] )?([a-z][a-z ]*?) (?:= )?"(.*?)"(?=$| \[| \(| value="| @)/u;
const CONTAINER_ROLES = new Set(["frame", "window", "dialog", "alert", "file chooser", "panel", "internal frame"]);

const CONTROL_FIELDS = new Set([
  "tree_markdown",
  "tree_markdown_bounds",
  "tree_diff",
  "diff_counts",
  "since",
  "since_status",
  "elements",
  "observations",
  "element_count",
  "total_element_count",
  "returned_element_count",
  "bounds_complete",
  "snapshot_id",
]);

const UNPROVEN_WINDOW = "accessibility_window_identity_unproven";

const NO_CONTROLS =
  "The app gives no controls for this window. The driver returned the controls of another window of the app, so OpenBot removed them. Do not use element tokens, element indexes, names or queries for this window, and do not say that the window is missing.";
const USE_THIS_PICTURE = "Use the picture in this answer.";
const TAKE_A_PICTURE =
  "Call get_window_state with the same pid and window_id, include_accessibility_tree false and include_screenshot true, and use that picture.";
const ACT_FROM_PICTURE =
  "To act, call click with the x,y of the control in the picture and the same pid and window_id, or type_text, press_key or hotkey with the same pid and window_id and no element.";

interface KnownWindow {
  pid: number;
  title: string;
  earlierTitle: string | null;
}

interface TreeRow {
  depth: number;
  role: string;
  name: string;
}

export class WindowControls {
  readonly #windows = new Map<number, KnownWindow>();
  readonly #withoutControls = new Set<number>();

  correct(answer: DynamicRecord): DynamicRecord | null {
    const result = answer.ok === true && isDynamicRecord(answer.result) ? answer.result : null;
    const structured = result && isDynamicRecord(result.structuredContent) ? result.structuredContent : null;
    if (!result || !structured) return null;
    this.#learnListed(structured.windows, null);
    const { observation } = structured;
    const observed = isDynamicRecord(observation) && isDynamicRecord(observation.state) ? observation.state : null;
    const state = observed ?? structured;
    const { pid, window_id: windowId, window_title: title } = state;
    if (typeof pid !== "number" || typeof windowId !== "number" || typeof title !== "string") return null;
    this.#learn(windowId, pid, title);
    this.#learnListed(state.dialogs, pid);
    if (!this.#showsAnotherWindow(state, windowId)) return null;
    const note = `${NO_CONTROLS} ${hasPicture(state) ? USE_THIS_PICTURE : TAKE_A_PICTURE} ${ACT_FROM_PICTURE}`;
    const corrected = withoutControls(state, note);
    return {
      ...answer,
      result: {
        ...result,
        ...(Array.isArray(result.content)
          ? { content: withNote(result.content, `window_id=${windowId} pid=${pid} elements=`, note) }
          : {}),
        structuredContent:
          observed && isDynamicRecord(observation)
            ? { ...structured, observation: { ...observation, state: corrected } }
            : corrected,
      },
    };
  }

  #learnListed(windows: unknown, ownerPid: number | null): void {
    if (!Array.isArray(windows)) return;
    for (const window of windows) {
      if (!isDynamicRecord(window)) continue;
      const pid = window.pid ?? window.owning_pid ?? ownerPid;
      if (typeof window.window_id === "number" && typeof pid === "number" && typeof window.title === "string")
        this.#learn(window.window_id, pid, window.title);
    }
  }

  #learn(windowId: number, pid: number, title: string): void {
    const known = this.#windows.get(windowId);
    const sameWindow = known?.pid === pid ? known : null;
    const renamed = sameWindow?.title !== title;
    if (renamed) this.#withoutControls.delete(windowId);
    this.#windows.delete(windowId);
    this.#windows.set(windowId, {
      pid,
      title,
      earlierTitle: (renamed ? sameWindow?.title : sameWindow?.earlierTitle) || null,
    });
    const oldest = this.#windows.keys().next();
    if (this.#windows.size <= MAX_WINDOWS || oldest.done) return;
    this.#windows.delete(oldest.value);
    this.#withoutControls.delete(oldest.value);
  }

  #showsAnotherWindow(state: DynamicRecord, windowId: number): boolean {
    const window = this.#windows.get(windowId);
    if (!window?.title || state.popup === true) return false;
    const rows = treeRows(state);
    const roots = rows.filter((row) => row.depth === 0);
    if (roots.length === 0) return hasControls(state) && this.#withoutControls.has(windowId);
    const otherTitles = this.#otherTitles(windowId, window.pid);
    if (!rows.some((row) => isWindowRow(row, window)) && roots.every((root) => otherTitles.has(root.name))) {
      this.#withoutControls.add(windowId);
      return true;
    }
    if (state.degraded !== true) this.#withoutControls.delete(windowId);
    return false;
  }

  #otherTitles(windowId: number, pid: number): Set<string> {
    const others = [...this.#windows].filter(([id, other]) => id !== windowId && other.pid === pid && other.title);
    return new Set(others.map(([, other]) => other.title));
  }
}

function isWindowRow(row: TreeRow, window: KnownWindow): boolean {
  const names = row.name === window.title || row.name === window.earlierTitle;
  return names && (row.depth === 0 || CONTAINER_ROLES.has(row.role));
}

function treeRows(state: DynamicRecord): TreeRow[] {
  if (typeof state.tree_markdown === "string") {
    const rows = state.tree_markdown.matchAll(TREE_ROW);
    return Array.from(rows, ([, indent = "", text = ""]) => {
      const [, role = "", name = ""] = NAMED_ROW.exec(text) ?? [];
      return { depth: indent.length / 2, role, name };
    });
  }
  const rows = [state.elements, state.observations].flatMap((list) => (Array.isArray(list) ? list : []));
  return rows.flatMap((row: unknown) =>
    isDynamicRecord(row) && typeof row.depth === "number"
      ? [{ depth: row.depth, role: textIn(row.role), name: textIn(row.label) }]
      : [],
  );
}

function textIn(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function hasControls(state: DynamicRecord): boolean {
  return Object.keys(state).some((key) => CONTROL_FIELDS.has(key));
}

function hasPicture(state: DynamicRecord): boolean {
  return typeof state.screenshot_width === "number" && typeof state.screenshot_file_path !== "string";
}

function withoutControls(state: DynamicRecord, note: string): DynamicRecord {
  const kept = Object.fromEntries(Object.entries(state).filter(([key]) => !CONTROL_FIELDS.has(key)));
  return { message: note, ...kept, elements_complete: false, degraded: true, degraded_reason: UNPROVEN_WINDOW };
}

function withNote(content: readonly unknown[], readHeader: string, note: string): readonly unknown[] {
  const isRead = (item: unknown) =>
    isDynamicRecord(item) && typeof item.text === "string" && item.text.startsWith(readHeader);
  const item = { type: "text", text: note };
  return content.some(isRead) ? content.map((entry) => (isRead(entry) ? item : entry)) : [item, ...content];
}
