import type { ScreenAskImage, ScreenAskRect, ScreenAskSession } from "@openbot/contracts/ipc";

type Size = Pick<ScreenAskImage, "width" | "height">;

export function insideScreen(rect: ScreenAskRect, size: Size): boolean {
  return rect.x + rect.width <= size.width && rect.y + rect.height <= size.height;
}

export function selectionBounds(area: ScreenAskRect, image: Size, display: ScreenAskRect): ScreenAskRect {
  return {
    x: Math.floor((area.x * display.width) / image.width),
    y: Math.floor((area.y * display.height) / image.height),
    width: Math.ceil((area.width * display.width) / image.width),
    height: Math.ceil((area.height * display.height) / image.height),
  };
}

function panelPixels(panel: ScreenAskRect, display: ScreenAskRect, image: Size): ScreenAskRect {
  const scaleX = image.width / display.width;
  const scaleY = image.height / display.height;
  const left = (panel.x - display.x) * scaleX;
  const top = (panel.y - display.y) * scaleY;
  const x = Math.floor(left);
  const y = Math.floor(top);
  return {
    x,
    y,
    width: Math.ceil(left + panel.width * scaleX) - x,
    height: Math.ceil(top + panel.height * scaleY) - y,
  };
}

export function screenSessionImage(
  image: ScreenAskImage,
  { area, covers }: Pick<ScreenAskSession, "area" | "covers">,
  display: ScreenAskRect,
  panel: ScreenAskRect,
): ScreenAskImage {
  const { x, y, width, height } = area;
  const bgra = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * image.width + x) * 4;
    bgra.set(image.bgra.subarray(start, start + width * 4), row * width * 4);
  }
  const pixels = new Uint32Array(bgra.buffer);
  for (const rect of [...covers, panelPixels(panel, display, image)]) {
    const left = Math.max(0, rect.x - x);
    const right = Math.min(width, rect.x + rect.width - x);
    if (right <= left) continue;
    const bottom = Math.min(height, rect.y + rect.height - y);
    for (let row = Math.max(0, rect.y - y); row < bottom; row++)
      pixels.fill(0xff000000, row * width + left, row * width + right);
  }
  return { bgra, width, height };
}
