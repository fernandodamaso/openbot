import type { ScreenAskImage, ScreenAskRect } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { paintMarks, type ScreenMark } from "./screen-markup";
import { type ScreenPoint, type ScreenTargetPixels, screenTargets } from "./screen-targets";

function context(canvas: HTMLCanvasElement) {
  const drawing = canvas.getContext("2d", { alpha: false });
  if (!drawing) throw new Error(sourceText("error.agent.screenCaptureFailed"));
  return drawing;
}

function drawFrame(canvas: HTMLCanvasElement, { bgra, width, height }: ScreenAskImage) {
  const frame = new VideoFrame(bgra, { format: "BGRA", codedWidth: width, codedHeight: height, timestamp: 0 });
  try {
    canvas.width = width;
    canvas.height = height;
    context(canvas).drawImage(frame, 0, 0);
  } finally {
    frame.close();
  }
}

function downsampleBgra(image: ScreenAskImage, targetWidth: number, targetHeight: number): ScreenTargetPixels {
  const { bgra, width, height } = image;
  if (width === targetWidth && height === targetHeight) {
    return { width, height, data: bgra };
  }
  const data = new Uint8Array(targetWidth * targetHeight * 4);
  const scaleX = width / targetWidth;
  const scaleY = height / targetHeight;
  const box = scaleX >= 1.5 && scaleY >= 1.5;
  const maxSrcX = width - 1;
  const maxSrcY = height - 1;
  const srcStride = width * 4;
  let dst = 0;
  for (let y = 0; y < targetHeight; y += 1) {
    const sy = Math.min(maxSrcY, Math.floor(y * scaleY));
    const row0 = sy * srcStride;
    if (box) {
      const row1 = Math.min(maxSrcY, sy + 1) * srcStride;
      for (let x = 0; x < targetWidth; x += 1) {
        const sx = Math.min(maxSrcX, Math.floor(x * scaleX));
        const sx1 = Math.min(maxSrcX, sx + 1);
        const o00 = row0 + sx * 4;
        const o01 = row0 + sx1 * 4;
        const o10 = row1 + sx * 4;
        const o11 = row1 + sx1 * 4;
        data[dst] = ((bgra[o00] ?? 0) + (bgra[o01] ?? 0) + (bgra[o10] ?? 0) + (bgra[o11] ?? 0)) >> 2;
        data[dst + 1] =
          ((bgra[o00 + 1] ?? 0) + (bgra[o01 + 1] ?? 0) + (bgra[o10 + 1] ?? 0) + (bgra[o11 + 1] ?? 0)) >> 2;
        data[dst + 2] =
          ((bgra[o00 + 2] ?? 0) + (bgra[o01 + 2] ?? 0) + (bgra[o10 + 2] ?? 0) + (bgra[o11 + 2] ?? 0)) >> 2;
        data[dst + 3] = 255;
        dst += 4;
      }
    } else {
      for (let x = 0; x < targetWidth; x += 1) {
        const sx = Math.min(maxSrcX, Math.floor(x * scaleX));
        const src = row0 + sx * 4;
        data[dst] = bgra[src] ?? 0;
        data[dst + 1] = bgra[src + 1] ?? 0;
        data[dst + 2] = bgra[src + 2] ?? 0;
        data[dst + 3] = 255;
        dst += 4;
      }
    }
  }
  return { width: targetWidth, height: targetHeight, data };
}

export function showScreenImage(canvas: HTMLCanvasElement, image: ScreenAskImage) {
  drawFrame(canvas, image);
  const view = { width: window.innerWidth, height: window.innerHeight };
  let pending: ScreenAskImage | null = image;
  let lookup: ((point: ScreenPoint) => ScreenAskRect | null) | null = null;
  function warmTargets() {
    if (lookup) return lookup;
    const source = pending;
    pending = null;
    if (!source) {
      lookup = () => null;
      return lookup;
    }
    const scale = Math.min(1, Math.sqrt(1_600_000 / Math.max(1, view.width * view.height)));
    const sampleWidth = Math.max(1, Math.round(view.width * scale));
    const sampleHeight = Math.max(1, Math.round(view.height * scale));
    lookup = screenTargets(downsampleBgra(source, sampleWidth, sampleHeight), view);
    return lookup;
  }
  const targets = (point: ScreenPoint): ScreenAskRect | null => warmTargets()(point);
  return { targets, view, warmTargets };
}

export function selectionPixels(
  canvas: HTMLCanvasElement,
  rect: ScreenAskRect,
  view: { width: number; height: number },
): ScreenAskRect {
  const scaleX = canvas.width / view.width;
  const scaleY = canvas.height / view.height;
  const x = Math.ceil(rect.x * scaleX);
  const y = Math.ceil(rect.y * scaleY);
  return {
    x,
    y,
    width: Math.max(1, Math.floor((rect.x + rect.width) * scaleX) - x),
    height: Math.max(1, Math.floor((rect.y + rect.height) * scaleY) - y),
  };
}

export function drawSelection(
  canvas: HTMLCanvasElement,
  crop: HTMLCanvasElement,
  area: ScreenAskRect,
  marks: readonly ScreenMark[],
): void {
  const { x, y, width, height } = area;
  if (crop.width !== width) crop.width = width;
  if (crop.height !== height) crop.height = height;
  const drawing = context(crop);
  drawing.drawImage(canvas, x, y, width, height, 0, 0, width, height);
  paintMarks(drawing, area, marks);
}

export async function selectedImage(
  canvas: HTMLCanvasElement,
  rect: ScreenAskRect,
  view: { width: number; height: number },
  marks: readonly ScreenMark[],
): Promise<{ blob: Blob; thumbnail: string }> {
  const crop = document.createElement("canvas");
  drawSelection(canvas, crop, selectionPixels(canvas, rect, view), marks);
  return encodeSelection(crop);
}

export function sessionImage(image: ScreenAskImage, area: ScreenAskRect, marks: readonly ScreenMark[]) {
  const crop = document.createElement("canvas");
  try {
    if (image.width !== area.width || image.height !== area.height)
      throw new Error(sourceText("error.agent.screenCaptureFailed"));
    drawFrame(crop, image);
    paintMarks(context(crop), area, marks);
    return encodeSelection(crop);
  } finally {
    image.bgra.fill(0);
  }
}

function encodeSelection(crop: HTMLCanvasElement): Promise<{ blob: Blob; thumbnail: string }> {
  const blobPromise = new Promise<Blob>((resolve, reject) => {
    crop.toBlob((blob) => {
      crop.width = 0;
      if (blob) resolve(blob);
      else reject(new Error(sourceText("error.agent.screenCaptureFailed")));
    }, "image/png");
  });
  const preview = document.createElement("canvas");
  const scale = Math.min(1, 352 / crop.width, 192 / crop.height);
  preview.width = Math.max(1, Math.round(crop.width * scale));
  preview.height = Math.max(1, Math.round(crop.height * scale));
  context(preview).drawImage(crop, 0, 0, preview.width, preview.height);
  const thumbnail = preview.toDataURL("image/jpeg", 0.85);
  preview.width = 0;
  return blobPromise.then((blob) => ({ blob, thumbnail }));
}
