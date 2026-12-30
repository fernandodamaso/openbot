import type { Rectangle } from "electron";

interface Point {
  x: number;
  y: number;
}

interface Size {
  width: number;
  height: number;
}

const GRID = 1_000;

export function holdsPoint(bounds: Rectangle, { x, y }: Point): boolean {
  return x >= bounds.x && y >= bounds.y && x < bounds.x + bounds.width && y < bounds.y + bounds.height;
}

export function rectangleCenter({ x, y, width, height }: Rectangle): Point {
  return { x: x + width / 2, y: y + height / 2 };
}

export function rectanglesOverlap(a: Rectangle, b: Rectangle): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

export function sameRectangle(a: Rectangle | null, b: Rectangle | null): boolean {
  return a?.x === b?.x && a?.y === b?.y && a?.width === b?.width && a?.height === b?.height;
}

export function gridToDesktop(display: Rectangle, { x, y }: Point): Point {
  return { x: display.x + (display.width * x) / GRID, y: display.y + (display.height * y) / GRID };
}

export function desktopToGrid(display: Rectangle, { x, y }: Point): Point {
  return { x: (GRID * (x - display.x)) / display.width, y: (GRID * (y - display.y)) / display.height };
}

export interface InspectRegion {
  x: number;
  y: number;
  x2: number;
  y2: number;
}

export function gridToImage({ width, height }: Size, { x, y }: Point): Point {
  return { x: Math.round((x * width) / GRID), y: Math.round((y * height) / GRID) };
}

export function gridToRegionImage(point: Point, size: Size, region: InspectRegion): Point | undefined {
  if (point.x < region.x || point.x > region.x2 || point.y < region.y || point.y > region.y2) return undefined;
  const spanX = region.x2 - region.x;
  const spanY = region.y2 - region.y;
  if (spanX <= 0 || spanY <= 0) return undefined;
  return {
    x: Math.round(((point.x - region.x) / spanX) * size.width),
    y: Math.round(((point.y - region.y) / spanY) * size.height),
  };
}

export function gridToView(point: Point, size: Size, region?: InspectRegion): Point {
  return (region && gridToRegionImage(point, size, region)) ?? gridToImage(size, point);
}
