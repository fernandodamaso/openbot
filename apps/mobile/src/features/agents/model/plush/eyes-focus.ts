import type { SkCanvas } from "@shopify/react-native-skia";
import type { Matrix } from "./plush-felt";

export interface EyeBox {
  matrix: Matrix;
  w: number;
  h: number;
}

const EYES_WIDTH = 0.72;
const EYES_HEIGHT = 0.6;

export function focusEyes(canvas: SkCanvas, eyes: readonly EyeBox[], size: number, unit: number) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { matrix, w, h } of eyes) {
    const [a, b, c, d, x, y] = matrix;
    const halfWidth = (Math.abs(a) * w + Math.abs(c) * h) / 2;
    const halfHeight = (Math.abs(b) * w + Math.abs(d) * h) / 2;
    left = Math.min(left, x - halfWidth);
    right = Math.max(right, x + halfWidth);
    top = Math.min(top, y - halfHeight);
    bottom = Math.max(bottom, y + halfHeight);
  }
  if (right <= left || bottom <= top) return;
  const zoom = Math.min((size * EYES_WIDTH) / ((right - left) * unit), (size * EYES_HEIGHT) / ((bottom - top) * unit));
  canvas.translate(size / 2, size / 2);
  canvas.scale(zoom, zoom);
  canvas.translate(-size / 2 - ((left + right) / 2) * unit, -size / 2 - ((top + bottom) / 2) * unit);
}
