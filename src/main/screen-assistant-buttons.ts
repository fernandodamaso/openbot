import { isDynamicRecord, isValueArray } from "@openbot/contracts/runtime-values";
import type { Point, Rectangle } from "electron";
import { elementFrames } from "./cua-driver-element-cursor";
import type { AssistantTarget } from "./screen-assistant-desktop";
import type { AssistantAction } from "./screen-assistant-plan";
import { desktopToGrid, gridToDesktop, holdsPoint, rectangleCenter } from "./screen-geometry";

export interface ScreenButton {
  name: string;
  token: string;
  revision: number;
  bounds: Rectangle;
  center: Point;
  enabled: boolean;
  unique: boolean;
}

function buttonName(label: string): string {
  return label.trim().replace(/\s+/gu, " ").toLowerCase();
}

function sameFrame(a: Rectangle, b: Rectangle) {
  return (
    Math.abs(a.x - b.x) <= 1 &&
    Math.abs(a.y - b.y) <= 1 &&
    Math.abs(a.width - b.width) <= 1 &&
    Math.abs(a.height - b.height) <= 1
  );
}

function screenElements(result: unknown, target: AssistantTarget) {
  const state = isDynamicRecord(result) ? result.structuredContent : null;
  if (
    !isDynamicRecord(state) ||
    state.pid !== target.pid ||
    state.window_id !== target.windowId ||
    state.window_title !== target.title ||
    state.truncated !== false ||
    state.degraded ||
    !isValueArray(state.elements) ||
    !state.elements.length ||
    state.elements.length > 400 ||
    state.returned_element_count !== state.elements.length ||
    state.total_element_count !== state.elements.length ||
    typeof state.snapshot_id !== "string" ||
    !/^s[0-9a-f]{8}$/u.test(state.snapshot_id) ||
    typeof state.ui_tree_revision !== "number" ||
    !Number.isSafeInteger(state.ui_tree_revision) ||
    state.ui_tree_revision < 0
  )
    return null;
  return { state, elements: state.elements, revision: state.ui_tree_revision };
}

const BUTTON_ROLES = new Set(["AXButton", "Button", "push-button", "button"]);
const PRESS_ACTIONS = new Set(["AXPress", "Invoke", "click", "press"]);
const TEXT_FIELD_ROLES = new Set([
  "AXTextField",
  "AXTextArea",
  "AXComboBox",
  "AXSecureTextField",
  "Edit",
  "ComboBox",
  "text",
  "entry",
  "password-text",
]);

export function windowWithoutTextField(result: unknown, target: AssistantTarget) {
  const tree = screenElements(result, target);
  return (
    !!tree &&
    tree.elements.every(
      (item) => isDynamicRecord(item) && typeof item.role === "string" && !TEXT_FIELD_ROLES.has(item.role),
    )
  );
}

export function screenButtons(
  result: unknown,
  target: AssistantTarget,
  display: Rectangle,
  toDesktop: (rect: Rectangle) => Rectangle = (rect) => rect,
): ScreenButton[] {
  const tree = screenElements(result, target);
  if (!tree) return [];
  const { state, elements, revision } = tree;
  const frames = elementFrames(state);
  if (!frames) return [];
  const buttons: Omit<ScreenButton, "unique">[] = [];
  for (const entry of elements) {
    if (!isDynamicRecord(entry) || typeof entry.role !== "string" || !BUTTON_ROLES.has(entry.role)) continue;
    const label = entry.title || entry.label;
    if (typeof label !== "string" || !label.trim() || label.length > 180) continue;
    const index = entry.element_index;
    if (
      typeof index !== "number" ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      entry.element_token !== `${state.snapshot_id}:${index}`
    )
      return [];
    const location = frames.get(index);
    if (!location) return [];
    const windowBounds = toDesktop(location.window);
    if (!sameFrame(windowBounds, target.bounds)) return [];
    const frameBounds = toDesktop(location.frame);
    const middle = rectangleCenter(frameBounds);
    const name = buttonName(label);
    const enabled =
      entry.enabled === true &&
      !entry.hidden &&
      isValueArray(entry.actions) &&
      entry.actions.some((action) => typeof action === "string" && PRESS_ACTIONS.has(action)) &&
      (!entry.label || (typeof entry.label === "string" && buttonName(entry.label) === name)) &&
      holdsPoint(target.bounds, middle);
    if (buttons.some((seen) => seen.name === name && seen.enabled === enabled && sameFrame(seen.bounds, frameBounds)))
      continue;
    buttons.push({
      name,
      center: desktopToGrid(display, middle),
      bounds: frameBounds,
      token: entry.element_token,
      revision,
      enabled,
    });
  }
  const names = new Map<string, number>();
  for (const { name } of buttons) names.set(name, (names.get(name) ?? 0) + 1);
  return buttons.map((button) => ({ ...button, unique: names.get(button.name) === 1 }));
}

export function namedButton(buttons: readonly ScreenButton[], name: string) {
  const matches = buttons.filter((button) => button.name === name);
  const candidate = matches.length === 1 ? matches[0] : null;
  if (!candidate?.enabled) return null;
  return buttonAtPosition(buttons, rectangleCenter(candidate.bounds)) === candidate ? candidate : null;
}

function buttonAtPosition(buttons: readonly ScreenButton[], point: Point) {
  const found = buttons.filter(({ bounds }) => holdsPoint(bounds, point));
  return found.length > 1 ? null : found[0];
}

export function bindButtons(
  buttons: readonly ScreenButton[],
  actions: readonly AssistantAction[],
  display: Rectangle,
  allowOverlap = false,
) {
  const bound: (ScreenButton | undefined)[] = [];
  for (const [index, action] of actions.entries()) {
    if (action.kind !== "click") continue;
    const point = gridToDesktop(display, action);
    const found = buttons.filter(({ bounds }) => holdsPoint(bounds, point));
    if (found.length === 1) {
      if (!found[0]?.enabled) return null;
      bound[index] = found[0];
      continue;
    }
    if (found.length > 1) {
      if (!allowOverlap || found.every((button) => !button.enabled)) return null;
    }
  }
  return bound;
}

export function overlappingButtons(
  buttons: readonly ScreenButton[],
  actions: readonly AssistantAction[],
  display: Rectangle,
): ScreenButton[] {
  const overlapped: ScreenButton[] = [];
  for (const action of actions) {
    if (action.kind !== "click") continue;
    const found = buttons.filter(({ bounds }) => holdsPoint(bounds, gridToDesktop(display, action)));
    if (found.length > 1) overlapped.push(...found);
  }
  return overlapped;
}

export function matchingButton(buttons: readonly ScreenButton[], previous: ScreenButton) {
  const next = buttonAtPosition(buttons, rectangleCenter(previous.bounds));
  return previous.enabled &&
    next?.enabled &&
    next.name === previous.name &&
    (next.unique || !previous.unique) &&
    sameFrame(previous.bounds, next.bounds)
    ? next
    : null;
}
