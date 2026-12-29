import type { ChatVisualPick } from "@openbot/ui/features/conversation/ChatVisual";
import type { StudioProjectPort } from "./studio-project-port";

export const POINTED_PICTURE = "pointing.jpg";
const PICTURE_WIDTH = 1_280;

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

export async function pointedPicture(
  capture: StudioProjectPort["capture"],
  pick: ChatVisualPick,
): Promise<File | undefined> {
  if (!capture) return undefined;
  const { x, y, frame } = pick;
  await nextFrame();
  await nextFrame();
  const bytes = await capture({ x: frame.x, y: frame.y, width: frame.width, height: frame.height });
  if (!bytes.length) return undefined;
  const picture = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
  const scale = Math.min(1, PICTURE_WIDTH / picture.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const markX = ((x - frame.x) / frame.width) * canvas.width;
  const markY = ((y - frame.y) / frame.height) * canvas.height;
  const radius = Math.max(14, canvas.width / 40);
  for (const [color, width] of [
    ["#ffffff", 7],
    ["#e5202b", 4],
  ] as const) {
    context.strokeStyle = color;
    context.lineWidth = width;
    context.beginPath();
    context.arc(markX, markY, radius, 0, Math.PI * 2);
    context.stroke();
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  return blob ? new File([blob], POINTED_PICTURE, { type: "image/jpeg" }) : undefined;
}
