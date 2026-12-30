import type { ScreenAskImage } from "@openbot/contracts/ipc";
import type { Point } from "electron";
import { type ScreenTiles, screenTiles, visualCheck } from "./screen-assistant-frames";
import type { AssistantAction, AssistantImageSize, CanvasEdit, CanvasTools } from "./screen-assistant-plan";
import { gridToView, type InspectRegion } from "./screen-geometry";

const SHORTEST_DRAWN_LINE_PX = 22;
const DRAWN_LINE_MS = 60;
const SHAPES = ["rectangle", "diamond", "ellipse"] as const;
const ELLIPSE_SEGMENTS = [16, 14, 12, 10, 8, 6] as const;
const SMALLEST_ELLIPSE_SEGMENTS = 4;

function ellipse({ x, y }: Point, horizontal: number, vertical: number, size: AssistantImageSize): Point[] {
  const outline = (segments: number) =>
    Array.from({ length: segments + 1 }, (_, i) => {
      const angle = (2 * Math.PI * (i % segments)) / segments;
      return { x: x + horizontal * Math.cos(angle), y: y + vertical * Math.sin(angle) };
    });
  const drawable = (points: readonly Point[]) =>
    points.every((point, index) => {
      const last = points[index - 1];
      if (!last) return true;
      const width = ((point.x - last.x) * size.width) / 1000;
      const height = ((point.y - last.y) * size.height) / 1000;
      return Math.hypot(width, height) >= SHORTEST_DRAWN_LINE_PX;
    });
  return ELLIPSE_SEGMENTS.map(outline).find(drawable) ?? outline(SMALLEST_ELLIPSE_SEGMENTS);
}

function vertices(edit: Exclude<CanvasEdit, { kind: "label" }>, size: AssistantImageSize): Point[] {
  if (edit.kind === "path") return edit.points.map(([x, y]) => ({ x, y }));
  const { kind, x, y, x2, y2 } = edit;
  const cx = (x + x2) / 2;
  const cy = (y + y2) / 2;
  if (kind === "ellipse") return ellipse({ x: cx, y: cy }, x2 - cx, y2 - cy, size);
  if (kind === "rectangle")
    return [
      { x, y },
      { x: x2, y },
      { x: x2, y: y2 },
      { x, y: y2 },
      { x, y },
    ];
  if (kind === "diamond")
    return [
      { x: cx, y },
      { x: x2, y: cy },
      { x: cx, y: y2 },
      { x, y: cy },
      { x: cx, y },
    ];
  if (kind === "line" && x < x2) {
    return [
      { x: x2, y: y2 },
      { x, y },
    ];
  }
  return [
    { x, y },
    { x: x2, y: y2 },
  ];
}

export function canvasActions(
  edits: readonly CanvasEdit[],
  tools: CanvasTools,
  size: AssistantImageSize,
): AssistantAction[] | null {
  const shortcuts = Object.values(tools);
  if (new Set(shortcuts).size !== shortcuts.length) return null;
  const escapeKey = { kind: "key", name: "escape" } as const;
  const actions: AssistantAction[] = [escapeKey];
  for (const edit of edits) {
    const shape = SHAPES.find((kind) => kind === edit.kind);
    const shapeTool = shape && tools[shape];
    const tool = shapeTool ?? (edit.kind === "label" ? tools.text : edit.kind === "arrow" ? tools.arrow : tools.line);
    if (!tool) return null;
    actions.push({ kind: "key", name: tool });
    if (edit.kind === "label") {
      actions.push({ kind: "click", x: edit.x, y: edit.y });
      if (/^[A-Za-z]$/u.test(edit.text)) {
        const name = edit.text.toLowerCase();
        actions.push(name === edit.text ? { kind: "key", name } : { kind: "key", name, modifiers: ["shift"] });
      } else {
        actions.push({ kind: "type", text: edit.text });
      }
      actions.push(escapeKey);
    } else {
      if (
        edit.kind !== "path" &&
        edit.kind !== "line" &&
        edit.kind !== "arrow" &&
        Math.min(Math.abs(edit.x2 - edit.x), Math.abs(edit.y2 - edit.y)) < 6
      )
        return null;
      const points =
        shapeTool && edit.kind !== "path"
          ? [
              { x: Math.max(edit.x, edit.x2), y: Math.max(edit.y, edit.y2) },
              { x: Math.min(edit.x, edit.x2), y: Math.min(edit.y, edit.y2) },
            ]
          : vertices(edit, size);
      if (points.length > 12 && (points[0]?.x !== points.at(-1)?.x || points[0]?.y !== points.at(-1)?.y)) return null;
      for (const [index, point] of points.entries()) {
        const last = points[index - 1];
        if (!last) continue;
        if (Math.hypot(point.x - last.x, point.y - last.y) < 3) return null;
        if (index > 1) actions.push({ kind: "key", name: tool });
        actions.push({ kind: "drag", x: last.x, y: last.y, x2: point.x, y2: point.y, ms: DRAWN_LINE_MS });
      }
    }
    actions.push(escapeKey);
  }
  return actions;
}

export function missingEdits(
  actions: readonly AssistantAction[],
  tools: CanvasTools,
  sent: number,
  size: AssistantImageSize,
  region?: InspectRegion,
): string {
  const toImage = (point: Point) => gridToView(point, size, region);
  const lines: number[][] = [];
  const shapes: (string | number)[][] = [];
  const labels: string[] = [];
  for (const [index, action] of actions.entries()) {
    if (index < sent) continue;
    if (action.kind === "drag") {
      const start = toImage(action);
      const end = toImage({ x: action.x2, y: action.y2 });
      const pressed = actions[index - 1];
      const shape = SHAPES.find((kind) => pressed?.kind === "key" && tools[kind] === pressed.name);
      if (shape) shapes.push([shape, end.x, end.y, start.x, start.y]);
      else lines.push([start.x, start.y, end.x, end.y]);
    } else if (action.kind === "type") labels.push(action.text);
    else if (action.kind === "key" && actions[index - 1]?.kind === "click")
      labels.push(action.modifiers ? action.name.toUpperCase() : action.name);
  }
  if (!lines.length && !shapes.length && !labels.length) return "";
  return ` Glide sent ${sent} of ${actions.length} inputs of your drawing. Not drawn yet, in pixels of the earlier picture: lines [x,y,x2,y2] ${JSON.stringify(lines)}, shapes [kind,x,y,x2,y2] ${JSON.stringify(shapes)}, labels ${JSON.stringify(labels)}. Draw these missing parts now if this picture does not show them. Do not say that the drawing is complete before that.`;
}

export function undrawnEdits(
  edits: readonly CanvasEdit[],
  size: AssistantImageSize,
  initial: ScreenTiles,
  frame: ScreenAskImage,
): CanvasEdit[] {
  const current = screenTiles(frame);
  return edits.filter((edit) => !visualCheck(initial, editSamples([edit], size))(current, true));
}

export function editPlaces(edits: readonly CanvasEdit[], size: AssistantImageSize, region?: InspectRegion): string {
  const toImage = (point: Point) => gridToView(point, size, region);
  return JSON.stringify(
    edits.map((edit) => {
      if (edit.kind === "path") {
        const points = edit.points.map(([x, y]) => toImage({ x, y })).map(({ x, y }) => [x, y]);
        return { kind: edit.kind, points };
      }
      const start = { kind: edit.kind, ...toImage(edit) };
      if (edit.kind === "label") return { ...start, text: edit.text };
      const { x: x2, y: y2 } = toImage({ x: edit.x2, y: edit.y2 });
      return { ...start, x2, y2 };
    }),
  );
}

export function editSamples(edits: readonly CanvasEdit[], size: AssistantImageSize): Point[][] {
  const groups: Point[][] = [];
  for (const edit of edits) {
    if (edit.kind === "label") {
      groups.push([{ x: edit.x, y: edit.y }]);
      continue;
    }
    const points = vertices(edit, size);
    for (const [index, end] of points.entries()) {
      const start = points[index - 1];
      if (!start) continue;
      groups.push(
        Array.from({ length: 9 }, (_, i) => {
          const t = i / 8;
          return { x: start.x + t * (end.x - start.x), y: start.y + t * (end.y - start.y) };
        }),
      );
    }
  }
  return groups;
}
