import type { ScreenAskRect, ScreenAssistantView, ScreenInkMark, ScreenReplySide } from "@openbot/contracts/ipc";
import { clamp } from "@openbot/ui/utils";

type Size = Pick<ScreenAskRect, "width" | "height">;
type Point = Pick<ScreenAskRect, "x" | "y">;

export type ReplyScene = Pick<ScreenAssistantView, "marks" | "replyLayout"> & {
  reply: NonNullable<ScreenAssistantView["reply"]>;
};

const margin = 14;
const gap = 12;
const right = (area: ScreenAskRect) => area.x + area.width;
const bottom = (area: ScreenAskRect) => area.y + area.height;
const center = (area: ScreenAskRect) => ({ x: area.x + area.width / 2, y: area.y + area.height / 2 });

function around({ x, y }: Point, radius: number) {
  return { x: x - radius, y: y - radius, width: radius * 2, height: radius * 2 };
}

function pixels(point: Point, screen: Size) {
  return { x: (point.x * screen.width) / 1000, y: (point.y * screen.height) / 1000 };
}

function markArea(mark: ScreenInkMark, screen: Size): ScreenAskRect {
  const start = pixels(mark, screen);
  const { x, y } = start;
  if (mark.kind === "point" || mark.kind === "ring")
    return around(start, (mark.size ?? (mark.kind === "ring" ? 54 : 13)) / 2 + (mark.stroke ?? 3));
  if (mark.kind === "pointer") {
    const width = Math.min(180, 34 + (mark.text?.length ?? 0) * 9);
    return { x: x + width > screen.width ? x - width : x, y: y + 48 > screen.height ? y - 48 : y, width, height: 48 };
  }
  const end = pixels({ x: mark.x2 ?? mark.x, y: mark.y2 ?? mark.y }, screen);
  if (mark.kind === "label" || mark.kind === "check") {
    const size = mark.size ?? 19;
    const width = Math.min(screen.width, Math.max(end.x - x, size * (2 + (mark.text?.length ?? 0) * 0.6)));
    const height = Math.max(end.y - y, size * 2);
    return { x: Math.min(x, screen.width - width), y: Math.min(y, screen.height - height), width, height };
  }
  let left = Math.min(x, end.x);
  let top = Math.min(y, end.y);
  let far = Math.max(x, end.x);
  let low = Math.max(y, end.y);
  for (const [px, py] of mark.points ?? []) {
    const point = pixels({ x: px ?? 0, y: py ?? 0 }, screen);
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    far = Math.max(far, point.x);
    low = Math.max(low, point.y);
  }
  return { x: left, y: top, width: far - left, height: low - top };
}

function subject(scene: ReplyScene, screen: Size) {
  const position = scene.reply.position;
  if (!position || position.kind === "at") return null;
  if (position.kind === "mark") {
    const mark = scene.marks.find((item) => item.id === position.id);
    if (!mark) return null;
    if (mark.kind === "arrow" && mark.x2 !== undefined && mark.y2 !== undefined)
      return around(pixels({ x: mark.x2, y: mark.y2 }, screen), 16);
    if (mark.kind === "pointer") return around(pixels(mark, screen), 16);
    return markArea(mark, screen);
  }
  const start = pixels(position, screen);
  if (position.x2 === undefined || position.y2 === undefined) return around(start, 24);
  const end = pixels({ x: position.x2, y: position.y2 }, screen);
  return { ...start, width: end.x - start.x, height: end.y - start.y };
}

function overlap(box: ScreenAskRect, item: ScreenAskRect, padding = gap) {
  const width = Math.min(right(box), right(item) + padding) - Math.max(box.x, item.x - padding);
  if (width <= 0) return 0;
  const height = Math.min(bottom(box), bottom(item) + padding) - Math.max(box.y, item.y - padding);
  return width * Math.max(0, height);
}

export function replySpace(scene: ReplyScene, screen: Size) {
  const work = scene.replyLayout?.workArea ?? { x: 0, y: 0, ...screen };
  const panel = scene.replyLayout?.panel ?? { x: 0, y: 0, width: screen.width, height: 94 };
  const area = {
    x: work.x + margin,
    y: work.y + margin,
    width: Math.max(1, Math.min(work.width, screen.width - work.x) - margin * 2),
    height: Math.max(1, Math.min(work.height, screen.height - work.y) - margin * 2),
  };
  const target = subject(scene, screen);
  const position = scene.reply.position;
  const preferred = position?.kind === "at" ? pixels(position, screen) : null;
  const side = position && position.kind !== "at" ? position.side : undefined;
  const maxHeight = Math.max(1, bottom(area) - Math.max(area.y, bottom(panel) + gap));
  const corner =
    position?.kind === "at" && (position.x === 0 || position.x === 1000) && (position.y === 0 || position.y === 1000);
  const avoid = target || corner ? (scene.reply.avoid ?? []) : [];
  return {
    area,
    panel,
    target,
    preferred,
    side,
    maxHeight,
    ink: scene.marks.map((mark) => markArea(mark, screen)),
    avoid,
  };
}

type Space = ReturnType<typeof replySpace>;

export function roomBesideTarget({ area, target, maxHeight }: Space, size: number): Size | undefined {
  if (!target) return;
  const width = Math.min(area.width, size * 54);
  const beside = Math.floor(Math.min(width, Math.max(target.x - area.x, right(area) - right(target)) - gap));
  const above = target.y - (bottom(area) - maxHeight);
  const below = bottom(area) - bottom(target);
  const height = Math.floor(Math.max(above, below) - gap);
  if (beside < 100 && height < 36) return;
  if (beside >= 100 && (height < 36 || beside * maxHeight > width * height))
    return { width: beside, height: maxHeight };
  return { width, height };
}

export function replyPlacement({ area, panel, target, preferred, side, ink, avoid }: Space, { width, height }: Size) {
  const aim = preferred ?? (target ? center(target) : { x: center(panel).x, y: bottom(panel) + gap + height / 2 });
  const x = aim.x - width / 2;
  const y = aim.y - height / 2;
  const options: { x: number; y: number; panel: number; subject: number; ink: number; distance: number }[] = [];
  const tryAt = (left: number, top: number, direction?: ScreenReplySide) => {
    const box = {
      x: clamp(left, area.x, right(area) - width),
      y: clamp(top, area.y, bottom(area) - height),
      width,
      height,
    };
    const covered = avoid.reduce((sum, item) => sum + overlap(box, item, 4), 0);
    options.push({
      x: box.x,
      y: box.y,
      panel: overlap(box, panel),
      subject: target ? overlap(box, target) : 0,
      ink: ink.reduce((sum, mark) => sum + overlap(box, mark), 0),
      distance:
        Math.hypot(box.x - x, box.y - y) +
        (side && side !== direction ? width + height : 0) +
        Math.min(240, 4 * Math.sqrt(covered)),
    });
  };
  const beside = (item: ScreenAskRect) => {
    tryAt(x, bottom(item) + gap, "below");
    tryAt(x, item.y - gap - height, "above");
    tryAt(right(item) + gap, y, "right");
    tryAt(item.x - gap - width, y, "left");
  };
  if (target) {
    beside(target);
    if (avoid.length) {
      for (const rect of [...avoid, ...ink]) {
        if (Math.abs(rect.y - bottom(target)) < 120) tryAt(x, bottom(rect) + gap, "below");
        if (Math.abs(bottom(rect) - target.y) < 120) tryAt(x, rect.y - gap - height, "above");
        if (Math.abs(rect.x - right(target)) < 120) tryAt(right(rect) + gap, y, "right");
        if (Math.abs(right(rect) - target.x) < 120) tryAt(rect.x - gap - width, y, "left");
      }
    }
  } else {
    tryAt(x, y);
    for (const rect of avoid) beside(rect);
  }
  if (!options.some((box) => !box.panel && !box.subject && !box.ink)) {
    beside(panel);
    for (const mark of ink) beside(mark);
    for (const left of [area.x, right(area) - width]) {
      tryAt(left, area.y);
      tryAt(left, bottom(area) - height);
      tryAt(left, y);
    }
    tryAt(x, area.y);
    tryAt(x, bottom(area) - height);
  }
  const [best] = options.sort(
    (a, b) => a.panel - b.panel || a.subject - b.subject || a.ink - b.ink || a.distance - b.distance,
  );
  return {
    x: Math.round(best?.x ?? area.x),
    y: Math.round(best?.y ?? area.y),
    coversTarget: Boolean(best?.subject),
    underPanel: !target && !preferred && Boolean(best && !best.ink && best.distance < 1),
  };
}
