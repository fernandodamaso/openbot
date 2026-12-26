import { APP_LOGO_EYE_POINTS } from "@openbot/brand/app-logo-shape";
import { RIVAL_MARK_SHAPES, type RivalMarkName } from "./src/components/compare/rival-mark-shapes";

export const LOGO_BACKGROUND = "#d6adf2";
export const FONT_FAMILY = '"Inter Variable", Inter, system-ui, sans-serif';

export function appLogoEyes(): number[][] {
  return [APP_LOGO_EYE_POINTS.left, APP_LOGO_EYE_POINTS.right].map((points) => points.split(/\s+/u).map(Number));
}

export function drawRivalMark(
  context: CanvasRenderingContext2D,
  mark: RivalMarkName,
  x: number,
  y: number,
  size: number,
): void {
  const shape = RIVAL_MARK_SHAPES[mark];
  const [minX, minY, boxWidth, boxHeight] = shape.viewBox;
  context.save();
  context.translate(x, y);
  context.scale(size / boxWidth, size / boxHeight);
  context.translate(-minX, -minY);
  context.fillStyle = "#ffffff";
  context.fill(new Path2D(shape.path), shape.fillRule ?? "evenodd");
  context.restore();
}

export function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
}
