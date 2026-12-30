import { integerInRange, isBoundedString } from "./ipc-bounded-values";
import { isDynamicRecord, isOneOf, isValueArray } from "./runtime-values";

export const SCREEN_INK_LIMIT = 64;
export const SCREEN_INK_KINDS = [
  "label",
  "box",
  "ellipse",
  "arrow",
  "line",
  "path",
  "check",
  "clock",
  "pointer",
  "point",
  "ring",
] as const;

export type ScreenReplySide = "above" | "below" | "left" | "right";

export type ScreenReplyPosition =
  | { kind: "mark"; id: string; side?: ScreenReplySide }
  | { kind: "at"; x: number; y: number }
  | { kind: "near"; x: number; y: number; x2?: number; y2?: number; side?: ScreenReplySide };

export function isScreenReplyPosition(value: unknown): value is ScreenReplyPosition {
  if (!isDynamicRecord(value)) return false;
  const hasSide = Object.hasOwn(value, "side");
  if (hasSide && (value.kind === "at" || !isOneOf(["above", "below", "left", "right"], value.side))) return false;
  const count = Object.keys(value).length - Number(hasSide);
  if (value.kind === "mark") return count === 2 && isBoundedString(value.id, 48) && value.id.trim().length > 0;
  if (!screenCoordinate(value.x) || !screenCoordinate(value.y)) return false;
  if (count === 3) return value.kind === "at" || value.kind === "near";
  return (
    count === 5 &&
    value.kind === "near" &&
    screenCoordinate(value.x2) &&
    screenCoordinate(value.y2) &&
    value.x2 >= value.x &&
    value.y2 >= value.y
  );
}

export interface ScreenInkMark {
  id: string;
  kind: (typeof SCREEN_INK_KINDS)[number];
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  text?: string;
  color?: string;
  fill?: string;
  size?: number;
  stroke?: number;
  checked?: boolean;
  points?: number[][];
}

export function screenInkColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value);
}

export function screenCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1000;
}

const markFields = new Set([
  "id",
  "kind",
  "x",
  "y",
  "x2",
  "y2",
  "text",
  "color",
  "fill",
  "size",
  "stroke",
  "checked",
  "points",
]);

export function isScreenInkMark(value: unknown): value is ScreenInkMark {
  return (
    isDynamicRecord(value) &&
    Object.keys(value).every((field) => markFields.has(field)) &&
    isBoundedString(value.id, 48) &&
    value.id.trim().length > 0 &&
    isOneOf(SCREEN_INK_KINDS, value.kind) &&
    screenCoordinate(value.x) &&
    screenCoordinate(value.y) &&
    (!["box", "ellipse", "arrow", "line", "clock"].includes(value.kind) ||
      (screenCoordinate(value.x2) && screenCoordinate(value.y2))) &&
    (value.kind !== "label" || (typeof value.text === "string" && value.text.length > 0)) &&
    (value.kind !== "path" || (isValueArray(value.points) && value.points.length > 0)) &&
    (value.x2 === undefined || screenCoordinate(value.x2)) &&
    (value.y2 === undefined || screenCoordinate(value.y2)) &&
    (value.text === undefined || isBoundedString(value.text, 360)) &&
    (value.color === undefined || screenInkColor(value.color)) &&
    (value.fill === undefined || screenInkColor(value.fill)) &&
    (value.size === undefined || integerInRange(value.size, 10, 128)) &&
    (value.stroke === undefined || integerInRange(value.stroke, 0, 24)) &&
    (value.checked === undefined || typeof value.checked === "boolean") &&
    (value.points === undefined ||
      (isValueArray(value.points) &&
        value.points.length <= 96 &&
        value.points.every((pair) => isValueArray(pair) && pair.length === 2 && pair.every(screenCoordinate))))
  );
}
