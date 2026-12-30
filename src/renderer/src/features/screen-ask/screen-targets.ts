import type { ScreenAskRect } from "@openbot/contracts/ipc";

const MIN_AREA_WIDTH = 28;
const MIN_AREA_HEIGHT = 13;

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface ScreenTargetPixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export function selectionBetween(start: ScreenPoint, end: ScreenPoint): ScreenAskRect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

function solidBounds(pixels: Uint32Array, stride: number, area: ScreenAskRect): ScreenAskRect {
  if (pixels.length === area.width * area.height) return area;
  const insetX = Math.floor(area.width / 10);
  const insetY = Math.floor(area.height / 10);
  const minX = area.x + insetX;
  const maxX = area.x + area.width - insetX;
  const minY = area.y + insetY;
  const maxY = area.y + area.height - insetY;
  let left = area.x + area.width;
  let top = area.y + area.height;
  let right = area.x;
  let bottom = area.y;
  for (let i = 0; i < pixels.length; i += 1) {
    const pixel = pixels[i] ?? 0;
    const y = (pixel / stride) | 0;
    const x = pixel - y * stride;
    if (x >= minX && x < maxX) {
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
    if (y >= minY && y < maxY) {
      if (x < left) left = x;
      if (x > right) right = x;
    }
  }
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

function solidAreas({ width, height, data }: ScreenTargetPixels): ScreenAskRect[] {
  const size = width * height;
  const seen = new Uint8Array(size);
  const pixels = new Uint32Array(size);
  const areas: ScreenAskRect[] = [];
  const maxAreaWidth = width * 0.94;
  const maxAreaHeight = Math.min(320, height * 0.5);
  const maxAreaPixels = size * 0.17;
  for (let first = 0; first < size; first += 1) {
    if (seen[first]) continue;
    const firstOffset = first * 4;
    const c0 = data[firstOffset] ?? 0;
    const c1 = data[firstOffset + 1] ?? 0;
    const c2 = data[firstOffset + 2] ?? 0;
    const top = (first / width) | 0;
    let left = first - top * width;
    let right = left;
    let bottom = top;
    let count = 1;
    seen[first] = 1;
    pixels[0] = first;
    for (let i = 0; i < count; i += 1) {
      const current = pixels[i] ?? 0;
      const y = (current / width) | 0;
      const x = current - y * width;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y > bottom) bottom = y;
      if (x > 0) {
        const next = current - 1;
        if (!seen[next]) {
          const offset = next * 4;
          if (
            Math.abs((data[offset] ?? 0) - c0) +
              Math.abs((data[offset + 1] ?? 0) - c1) +
              Math.abs((data[offset + 2] ?? 0) - c2) <=
            12
          ) {
            seen[next] = 1;
            pixels[count++] = next;
          }
        }
      }
      if (x + 1 < width) {
        const next = current + 1;
        if (!seen[next]) {
          const offset = next * 4;
          if (
            Math.abs((data[offset] ?? 0) - c0) +
              Math.abs((data[offset + 1] ?? 0) - c1) +
              Math.abs((data[offset + 2] ?? 0) - c2) <=
            12
          ) {
            seen[next] = 1;
            pixels[count++] = next;
          }
        }
      }
      if (y > top) {
        const next = current - width;
        if (!seen[next]) {
          const offset = next * 4;
          if (
            Math.abs((data[offset] ?? 0) - c0) +
              Math.abs((data[offset + 1] ?? 0) - c1) +
              Math.abs((data[offset + 2] ?? 0) - c2) <=
            12
          ) {
            seen[next] = 1;
            pixels[count++] = next;
          }
        }
      }
      if (y + 1 < height) {
        const next = current + width;
        if (!seen[next]) {
          const offset = next * 4;
          if (
            Math.abs((data[offset] ?? 0) - c0) +
              Math.abs((data[offset + 1] ?? 0) - c1) +
              Math.abs((data[offset + 2] ?? 0) - c2) <=
            12
          ) {
            seen[next] = 1;
            pixels[count++] = next;
          }
        }
      }
    }
    const w = right - left + 1;
    const h = bottom - top + 1;
    if (w < MIN_AREA_WIDTH || h < MIN_AREA_HEIGHT || w > maxAreaWidth || h > maxAreaHeight) continue;
    if (count < w * h * 0.52 || w * h > maxAreaPixels) continue;
    const bounds = solidBounds(pixels.subarray(0, count), width, { x: left, y: top, width: w, height: h });
    if (bounds.width >= MIN_AREA_WIDTH && bounds.height >= MIN_AREA_HEIGHT) areas.push(bounds);
  }
  return areas.sort((a, b) => a.width * a.height - b.width * b.height);
}

function textLine({ width, height, data }: ScreenTargetPixels, point: ScreenPoint): ScreenAskRect | null {
  const edge = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    return (
      Math.abs((data[offset] ?? 0) - (data[offset + 4] ?? 0)) +
        Math.abs((data[offset + 1] ?? 0) - (data[offset + 5] ?? 0)) +
        Math.abs((data[offset + 2] ?? 0) - (data[offset + 6] ?? 0)) >
      104
    );
  };
  const row = (y: number) => {
    let count = 0;
    const end = Math.min(width - 1, point.x + 26);
    for (let x = Math.max(0, point.x - 26); x < end; x += 1) {
      if (edge(x, y) && ++count >= 4) return true;
    }
    return false;
  };
  let line = -1;
  for (let d = 0; d <= 12; d += 1) {
    if (point.y + d < height && row(point.y + d)) line = point.y + d;
    else if (point.y >= d && row(point.y - d)) line = point.y - d;
    if (line >= 0) break;
  }
  if (line < 0) return null;
  let top = line;
  let bottom = line;
  while (top > 0 && line - top < 36 && row(top - 1)) top -= 1;
  while (bottom + 1 < height && bottom - line < 36 && row(bottom + 1)) bottom += 1;
  if (bottom - top < 3 || bottom - top > 40) return null;
  const column = (x: number) => {
    for (let y = top; y <= bottom; y += 1) if (edge(x, y)) return true;
    return false;
  };
  const limit = (step: number) => {
    let last = point.x;
    for (let x = point.x; x >= 0 && x < width - 1 && Math.abs(last - x) <= 23; x += step) {
      if (column(x)) last = x;
    }
    return last;
  };
  const left = limit(-1);
  const right = limit(1);
  if (right - left < 16 || right - left > width * 0.93) return null;
  const pad = Math.max(5, Math.round((bottom - top) / 2));
  return selectionBetween(
    { x: Math.max(0, left - pad), y: Math.max(0, top - pad) },
    { x: Math.min(width, right + pad + 2), y: Math.min(height, bottom + pad + 1) },
  );
}

export function screenTargets(image: ScreenTargetPixels, view: { width: number; height: number }) {
  const scaleX = image.width / view.width;
  const scaleY = image.height / view.height;
  const areas = solidAreas(image);
  return (point: ScreenPoint): ScreenAskRect | null => {
    const x = Math.min(image.width - 1, Math.floor(point.x * scaleX));
    const y = Math.min(image.height - 1, Math.floor(point.y * scaleY));
    const area = areas.find(
      (rect) => rect.x <= x && x < rect.x + rect.width && rect.y <= y && y < rect.y + rect.height,
    );
    const target = area ?? textLine(image, { x, y });
    if (!target) return null;
    return selectionBetween(
      { x: Math.floor(target.x / scaleX), y: Math.floor(target.y / scaleY) },
      {
        x: Math.min(view.width, Math.ceil((target.x + target.width) / scaleX)),
        y: Math.min(view.height, Math.ceil((target.y + target.height) / scaleY)),
      },
    );
  };
}
