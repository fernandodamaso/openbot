import { AGENT_PICTURE_PIXELS, type AgentPictureFace } from "@openbot/contracts/ipc";
import { avatarStyleForSeed, bloubAvatarProfile, createStaticAvatarSvg } from "@openbot/ui/bloub-avatar";
import { loadSvg } from "../../avatar-canvas";
import { loadFeltLayers } from "../agent-templates/felt-card-art";
import { loadGlowLayers } from "./glow-layers";

const FACE_PIXELS = 512;
const FACE_MARGIN = 8;
const VISIBLE_ALPHA = 24;

export async function drawAgentPicture(face: AgentPictureFace, photo: Blob | null): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AGENT_PICTURE_PIXELS;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  const bitmap = photo && (await createImageBitmap(photo).catch(() => null));
  if (bitmap) drawRoundPhoto(context, bitmap);
  else drawFace(context, await loadFaceLayers(face));
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

function drawRoundPhoto(context: CanvasRenderingContext2D, photo: ImageBitmap): void {
  const half = AGENT_PICTURE_PIXELS / 2;
  const side = Math.min(photo.width, photo.height);
  context.beginPath();
  context.arc(half, half, half, 0, Math.PI * 2);
  context.clip();
  context.drawImage(
    photo,
    (photo.width - side) / 2,
    (photo.height - side) / 2,
    side,
    side,
    0,
    0,
    AGENT_PICTURE_PIXELS,
    AGENT_PICTURE_PIXELS,
  );
  photo.close();
}

function drawFace(context: CanvasRenderingContext2D, layers: readonly CanvasImageSource[]): void {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = FACE_PIXELS;
  const face = canvas.getContext("2d", { willReadFrequently: true });
  if (!face) return;
  for (const layer of layers) face.drawImage(layer, 0, 0, FACE_PIXELS, FACE_PIXELS);
  const { x, y, side } = visibleSquare(face.getImageData(0, 0, FACE_PIXELS, FACE_PIXELS));
  context.drawImage(canvas, x, y, side, side, 0, 0, AGENT_PICTURE_PIXELS, AGENT_PICTURE_PIXELS);
}

function visibleSquare({ data, width, height }: ImageData): { x: number; y: number; side: number } {
  let left = width;
  let top = height;
  let right = 0;
  let bottom = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if ((data[(y * width + x) * 4 + 3] ?? 0) < VISIBLE_ALPHA) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  if (right <= left) return { x: 0, y: 0, side: width };
  const side = Math.max(right - left, bottom - top) + FACE_MARGIN * 2;
  return { x: (left + right - side) / 2, y: (top + bottom - side) / 2, side };
}

async function loadFaceLayers(face: AgentPictureFace): Promise<readonly CanvasImageSource[]> {
  const { avatarSeed, avatarHue, avatarColor } = face;
  const style = avatarStyleForSeed(avatarSeed);
  if (style === "glow") return loadGlowLayers(face, FACE_PIXELS);
  if (style === "flat") return [await loadSvg(createStaticAvatarSvg(avatarSeed, avatarHue, avatarColor), FACE_PIXELS)];
  return loadFeltLayers(bloubAvatarProfile(avatarSeed, avatarHue, avatarColor));
}
