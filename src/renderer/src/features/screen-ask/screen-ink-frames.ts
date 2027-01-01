import type { ScreenInkMark } from "@openbot/contracts/ipc";
import { createDottedFrame, type FrameBox } from "@openbot/ui/dotted-frame";
import { prefersReducedMotion } from "@openbot/ui/utils";

const FRAME_LIMIT = 6;
const RING_SIZE = 54;
const SMALLEST_FRAME = 28;
const SCREEN_ROOM = 7;
const LEAVE_MS = 320;

type Drawing = readonly ScreenInkMark[];

const isPlace = (mark: ScreenInkMark) =>
  (mark.kind === "ring" || mark.kind === "box") && !mark.fill && !mark.text && !mark.stroke;

const goesWithPlace = (mark: ScreenInkMark) =>
  mark.kind === "label" || mark.kind === "arrow" || mark.kind === "point" || mark.kind === "pointer";

export function splitPlaces(marks: Drawing): { places: Drawing; drawn: Drawing } {
  const places = marks.filter(isPlace);
  if (places.length > FRAME_LIMIT || !marks.every((mark) => isPlace(mark) || goesWithPlace(mark)))
    return { places: [], drawn: marks };
  return { places, drawn: marks.filter((mark) => !isPlace(mark)) };
}

function keepOnScreen(box: FrameBox): FrameBox {
  const x = Math.max(SCREEN_ROOM, box.x);
  const y = Math.max(SCREEN_ROOM, box.y);
  const width = Math.min(window.innerWidth - SCREEN_ROOM, box.x + box.width) - x;
  const height = Math.min(window.innerHeight - SCREEN_ROOM, box.y + box.height) - y;
  return width < SMALLEST_FRAME || height < SMALLEST_FRAME ? box : { x, y, width, height };
}

function placeBox(mark: ScreenInkMark): FrameBox {
  const x = (mark.x * window.innerWidth) / 1000;
  const y = (mark.y * window.innerHeight) / 1000;
  if (mark.kind === "ring") {
    const size = Math.max(SMALLEST_FRAME, mark.size ?? RING_SIZE);
    return { x: x - size / 2, y: y - size / 2, width: size, height: size };
  }
  const x2 = ((mark.x2 ?? mark.x) * window.innerWidth) / 1000;
  const y2 = ((mark.y2 ?? mark.y) * window.innerHeight) / 1000;
  const width = Math.max(SMALLEST_FRAME, Math.abs(x2 - x));
  const height = Math.max(SMALLEST_FRAME, Math.abs(y2 - y));
  return { x: (x + x2 - width) / 2, y: (y + y2 - height) / 2, width, height };
}

export function createPlaceFrames(host: HTMLElement, accent: () => string) {
  const shown = new Map<string, { mark: ScreenInkMark; leave: () => void }>();

  const add = (mark: ScreenInkMark) => {
    const canvas = document.createElement("canvas");
    host.append(canvas);
    const dots = createDottedFrame(canvas, mark.color ?? accent(), prefersReducedMotion(), LEAVE_MS);
    const entry = { mark, leave: dots.leave };
    const draw = (now: number) => {
      if (canvas.isConnected && dots.paint(keepOnScreen(placeBox(entry.mark)), now)) requestAnimationFrame(draw);
      else canvas.remove();
    };
    requestAnimationFrame(draw);
    shown.set(mark.id, entry);
  };

  return (places: Drawing) => {
    const next = new Map(places.map((mark) => [mark.id, mark]));
    for (const [id, entry] of shown) {
      const mark = next.get(id);
      if (mark && mark.color === entry.mark.color) {
        entry.mark = mark;
        continue;
      }
      entry.leave();
      shown.delete(id);
    }
    for (const mark of next.values()) if (!shown.has(mark.id)) add(mark);
  };
}
