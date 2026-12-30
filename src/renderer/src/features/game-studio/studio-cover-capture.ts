import { clampExploreAspectRatio } from "@openbot/contracts/studio-explore";
import { bytesToBase64 } from "@openbot/team-client/base64";
import type { CaptureStudioCover } from "@openbot/ui/features/game-studio/ShareGameDialog";
import type { StudioProjectPort } from "./studio-project-port";

const COVER_MAX_WIDTH = 960;
const COVER_QUALITY = 0.86;

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

const APP_START_LIMIT_MS = 8_000;
const APP_LOAD_LIMIT_MS = 4_000;
const FIRST_PICTURE_MS = 900;

export interface StudioCoverPreview {
  play: (projectId: string) => void;
  hide: (projectId: string) => void;
  inWindow: (projectId: string) => boolean;
}

const pause = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function startedStage(projectId: string): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const finish = (element: HTMLElement | null) => {
      observer.disconnect();
      clearTimeout(timer);
      resolve(element);
    };
    const observer = new MutationObserver(() => {
      const element = stageElement(projectId);
      if (element) finish(element);
    });
    const timer = setTimeout(() => finish(stageElement(projectId)), APP_START_LIMIT_MS);
    observer.observe(document.body, { childList: true, subtree: true });
    const element = stageElement(projectId);
    if (element) finish(element);
  });
}

async function playForPicture(projectId: string, preview: StudioCoverPreview): Promise<HTMLElement | null> {
  preview.play(projectId);
  const element = await startedStage(projectId);
  if (!element) return null;
  await Promise.race([
    new Promise<void>((resolve) => element.addEventListener("load", () => resolve(), { once: true })),
    pause(APP_LOAD_LIMIT_MS),
  ]);
  await pause(FIRST_PICTURE_MS);
  return stageElement(projectId);
}

function stageElement(projectId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`#${CSS.escape(`studio-preview-${projectId}`)} .game-player-stage iframe`);
}

export function createStudioCoverCapture(
  capture: StudioProjectPort["capture"],
  selectedProjectId: () => string | null,
  preview: StudioCoverPreview,
): CaptureStudioCover | undefined {
  if (!capture) return undefined;
  return async () => {
    const projectId = selectedProjectId();
    if (!projectId) return null;
    const running = stageElement(projectId);
    if (running) return captureStage(capture, running);
    if (preview.inWindow(projectId)) return null;
    try {
      const started = await playForPicture(projectId, preview);
      return started && selectedProjectId() === projectId ? await captureStage(capture, started) : null;
    } finally {
      preview.hide(projectId);
    }
  };
}

async function captureStage(
  capture: NonNullable<StudioProjectPort["capture"]>,
  element: HTMLElement,
): ReturnType<CaptureStudioCover> {
  const rect = element.getBoundingClientRect();
  if (rect.width < 16 || rect.height < 16) return null;

  const overlays = [
    ...document.querySelectorAll<HTMLElement>(
      '[role="dialog"], [role="alertdialog"], .ui-dialog-overlay, [data-kb-backdrop]',
    ),
  ];
  const previousStyles = overlays.map((node) => ({
    opacity: node.style.getPropertyValue("opacity"),
    opacityPriority: node.style.getPropertyPriority("opacity"),
    transition: node.style.getPropertyValue("transition"),
    transitionPriority: node.style.getPropertyPriority("transition"),
  }));
  let rawBytes: Uint8Array;
  try {
    for (const node of overlays) {
      node.style.setProperty("transition", "none", "important");
      node.style.setProperty("opacity", "0", "important");
    }
    await nextFrame();
    await nextFrame();
    rawBytes = await capture({
      x: Math.max(0, Math.round(rect.left)),
      y: Math.max(0, Math.round(rect.top)),
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height)),
    });
  } finally {
    overlays.forEach((node, index) => {
      const previous = previousStyles[index];
      node.style.setProperty("opacity", previous?.opacity ?? "", previous?.opacityPriority);
    });
    await nextFrame();
    overlays.forEach((node, index) => {
      const previous = previousStyles[index];
      node.style.setProperty("transition", previous?.transition ?? "", previous?.transitionPriority);
    });
  }
  if (!rawBytes.length) return null;

  const bitmap = await createImageBitmap(new Blob([new Uint8Array(rawBytes)]));
  let width: number;
  let height: number;
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, COVER_MAX_WIDTH / bitmap.width);
    width = Math.max(1, Math.round(bitmap.width * scale));
    height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, width, height);
  } finally {
    bitmap.close();
  }

  const webpBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.84));
  const blob =
    webpBlob && webpBlob.type === "image/webp"
      ? webpBlob
      : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", COVER_QUALITY));
  if (!blob) return null;
  const mimeType = blob.type === "image/webp" ? "image/webp" : "image/jpeg";
  const encodedBytes = new Uint8Array(await blob.arrayBuffer());
  const base64 = bytesToBase64(encodedBytes);
  return {
    base64,
    mimeType,
    aspectRatio: clampExploreAspectRatio(width / height),
    previewUrl: `data:${mimeType};base64,${base64}`,
  };
}
