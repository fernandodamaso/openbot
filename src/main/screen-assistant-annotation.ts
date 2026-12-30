import type { Point, Rectangle } from "electron";
import type { AssistantTarget } from "./screen-assistant-desktop";
import type { ScreenRegion } from "./screen-assistant-frames";
import { overlayCue } from "./screen-assistant-plan";
import { desktopToGrid, gridToDesktop, holdsPoint, rectanglesOverlap } from "./screen-geometry";

export interface AnnotationSurface {
  display: Rectangle;
  panel: () => Rectangle | null;
  cursor: () => Point;
}

export function visiblePoint({ display, panel }: AnnotationSurface, point: Point) {
  const spot = gridToDesktop(display, point);
  const mask = panel();
  return holdsPoint(display, spot) && !(mask && holdsPoint(mask, spot));
}

export function visibleRegion(
  { display, panel }: AnnotationSurface,
  { bounds }: Pick<AssistantTarget, "bounds">,
  region: ScreenRegion,
) {
  const start = gridToDesktop(display, region);
  const end = gridToDesktop(display, { x: region.x2, y: region.y2 });
  if (start.x < bounds.x || start.y < bounds.y || end.x > bounds.x + bounds.width || end.y > bounds.y + bounds.height)
    return false;
  const mask = panel();
  return !mask || !rectanglesOverlap(mask, { ...start, width: end.x - start.x, height: end.y - start.y });
}

export function pointerSpot(surface: AnnotationSurface, cursor: Point): Point | null {
  const spot = desktopToGrid(surface.display, cursor);
  return visiblePoint(surface, spot) ? spot : null;
}

export function refersToPointer(request: string) {
  const cue = overlayCue(request);
  const pointerClick =
    /^click (?:on )?(?:it|there|that|this|that one|this one|where you pointed|the marked button|your pointer)(?: again| once)?$/u;
  return (
    /\b(?:this|that|these|those|here|there)\b/iu.test(request) &&
    (!pointerClick.test(cue) || /^click (?:on )?this(?: one)?(?: again| once)?$/u.test(cue))
  );
}

function annotationCue(text: string) {
  return text
    .toLowerCase()
    .trim()
    .replace(/\s+/gu, " ")
    .replace(
      /^(?:(?:please|hey|okay|ok|actually|instead|correction|scratch that|no|wait|stop|can you|could you|would you)[,.!]? )+/u,
      "",
    )
    .replace(/[.!?]+$/u, "")
    .replace(/[,!.]? (?:please|without clicking(?: it)?|(?:don['’]t|do not) click(?: it)?)$/u, "");
}

export function drawingOnly(text: string) {
  const cue = annotationCue(text).replace(/^on (?:the |my )?(?:screen|overlay),? /u, "");
  return (
    (/\b(?:on (?:the |my )?(?:overlay|screen)|without clicking|don['’]t click|do not click)\b/iu.test(text) &&
      /^(?:draw|put|place|mark|highlight|add|show|point|circle|sketch|annotate)\b/u.test(cue)) ||
    /^(?:circle|point (?:at|to|out)|draw (?:arrows|dots|circles|rings) (?:around|pointing|at|over)|show me where)\b/u.test(
      cue,
    )
  );
}
