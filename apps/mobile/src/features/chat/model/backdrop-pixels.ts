import type { ChatBackdropCells } from "@openbot/brand/chat-backdrop-scenes";

export interface BackdropPixels extends ChatBackdropCells {
  readonly bytes: Uint8Array;
}

const OPAQUE = 256;
const colors = new Map<string, number>();

function colorValue(color: string): number {
  let value = colors.get(color);
  if (value === undefined) {
    const [red = 0, green = 0, blue = 0] = color.startsWith("#")
      ? [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16))
      : (color.match(/\d+/gu) ?? []).map(Number);
    value = (red << 16) | (green << 8) | blue;
    colors.set(color, value);
  }
  return value;
}

export function createBackdropPixels(width: number, height: number): BackdropPixels {
  const bytes = new Uint8Array(width * height * 4).fill(255);

  const blend = (index: number, channel: number, cover: number) => {
    const current = bytes[index] ?? 0;
    bytes[index] = current + (((channel - current) * cover + OPAQUE / 2) >> 8);
  };

  return {
    bytes,
    fill(x, y, cellsWide, cellsHigh, color, alpha) {
      const cover = Math.round(Math.min(1, Math.max(0, alpha)) * OPAQUE);
      if (cover === 0) return;
      const value = colorValue(color);
      const red = (value >> 16) & 255;
      const green = (value >> 8) & 255;
      const blue = value & 255;
      const left = Math.max(0, x);
      const right = Math.min(width, x + cellsWide);
      const bottom = Math.min(height, y + cellsHigh);
      for (let row = Math.max(0, y); row < bottom; row += 1) {
        const end = (row * width + right) * 4;
        for (let index = (row * width + left) * 4; index < end; index += 4) {
          if (cover === OPAQUE) {
            bytes[index] = red;
            bytes[index + 1] = green;
            bytes[index + 2] = blue;
          } else {
            blend(index, red, cover);
            blend(index + 1, green, cover);
            blend(index + 2, blue, cover);
          }
        }
      }
    },
  };
}
