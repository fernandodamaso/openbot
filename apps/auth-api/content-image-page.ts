import { articleGradient, articleGradientUniforms } from "@openbot/brand/article-gradient";
import { getShaderColorFromString, meshGradientFragmentShader, ShaderMount } from "@paper-design/shaders";
import { drawFeltBackground, drawFeltLockup, drawFeltMarkRow } from "./content-image-felt";
import { drawHeadline, drawIllustration } from "./content-image-headline";
import { FONT_FAMILY } from "./content-image-marks";
import type { ContentImageJob, ContentImageRenderJob } from "./content-images";

declare global {
  interface Window {
    openBotContentImage?: { render: (job: ContentImageRenderJob) => Promise<string> };
  }
}

const SCRIM_COLOR = "26, 26, 26";
const TITLE_MAX_LINES = 3;

window.openBotContentImage = { render: renderContentImage };

const WEBP_QUALITY = 0.9;

async function renderContentImage(job: ContentImageRenderJob): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = job.width;
  canvas.height = job.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Paper shaders: a 2D canvas context is not available.");

  await drawBackground(context, job);
  if (job.title && job.withTitle) drawForeground(context, job);

  return job.fileName.endsWith(".webp") ? canvas.toDataURL("image/webp", WEBP_QUALITY) : canvas.toDataURL("image/png");
}

async function drawBackground(context: CanvasRenderingContext2D, job: ContentImageRenderJob): Promise<void> {
  if (!job.backgroundUrl) await drawGradient(context, job);
  else if (job.layout === "headline") await drawIllustration(context, job, job.backgroundUrl);
  else await drawFeltBackground(context, job, job.backgroundUrl);
}

function drawForeground(context: CanvasRenderingContext2D, job: ContentImageJob): void {
  if (job.layout === "centered") drawCentredMarks(context, job);
  else if (job.layout === "headline" && job.headline) drawHeadline(context, job, job.headline);
  else drawTitledCard(context, job);
}

async function drawGradient(context: CanvasRenderingContext2D, job: ContentImageJob): Promise<void> {
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:0;top:0;width:${job.width}px;height:${job.height}px;`;
  document.body.append(host);
  const gradient = articleGradient(job.title);
  const mount = new ShaderMount(
    host,
    meshGradientFragmentShader,
    articleGradientUniforms(gradient, getShaderColorFromString),
    { preserveDrawingBuffer: true },
    0,
    gradient.frame,
  );
  try {
    await waitForCanvas(mount.canvasElement);
    mount.setFrame(gradient.frame);
    context.drawImage(mount.canvasElement, 0, 0, job.width, job.height);
  } finally {
    mount.dispose();
    host.remove();
  }
}

function drawCentredMarks(context: CanvasRenderingContext2D, job: ContentImageJob): void {
  if (job.lockup) drawFeltLockup(context, job, job.lockup.left?.mark ?? "openbot", job.lockup.rivalMark);
  else if (job.markRow) drawFeltMarkRow(context, job, job.markRow);
}

function drawTitledCard(context: CanvasRenderingContext2D, job: ContentImageJob): void {
  drawScrim(context, job);
  drawTitle(context, job);
}

const CANVAS_TIMEOUT_MS = 10_000;

async function waitForCanvas(canvas: HTMLCanvasElement): Promise<void> {
  const deadline = Date.now() + CANVAS_TIMEOUT_MS;
  while (canvas.width === 0 || canvas.height === 0) {
    if (Date.now() > deadline) {
      throw new Error("Paper shaders: the canvas was never sized. The page produced no frames.");
    }
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
}

function drawScrim(context: CanvasRenderingContext2D, job: ContentImageJob): void {
  const scrim = context.createLinearGradient(0, job.height * 0.3, 0, job.height);
  scrim.addColorStop(0, `rgba(${SCRIM_COLOR}, 0)`);
  scrim.addColorStop(1, `rgba(${SCRIM_COLOR}, 0.88)`);
  context.fillStyle = scrim;
  context.fillRect(0, 0, job.width, job.height);
}

function drawTitle(context: CanvasRenderingContext2D, job: ContentImageJob): void {
  const { width, height } = job;
  const padding = Math.round(width * 0.06);
  const titleSize = Math.round(width * 0.052);
  const lineHeight = Math.round(titleSize * 1.14);

  context.textBaseline = "alphabetic";
  context.font = `600 ${titleSize}px ${FONT_FAMILY}`;
  const lines = wrapText(context, job.title, width - padding * 2, TITLE_MAX_LINES);

  const lastBaseline = height - padding;
  const firstBaseline = lastBaseline - (lines.length - 1) * lineHeight;

  context.fillStyle = "#ffffff";
  lines.forEach((line, index) => {
    context.fillText(line, padding, firstBaseline + index * lineHeight);
  });

  const eyebrowSize = Math.round(width * 0.017);
  context.font = `600 ${eyebrowSize}px ${FONT_FAMILY}`;
  context.fillStyle = "rgba(255, 255, 255, 0.62)";
  context.fillText(job.eyebrow, padding, firstBaseline - lineHeight);
}

function wrapText(context: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/u).filter(Boolean);
  const lines: string[] = [];
  let line = "";

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && context.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines - 1) break;
    } else {
      line = candidate;
    }
  }

  const consumed = lines.join(" ");
  const remainder = consumed ? text.slice(consumed.length).trim() : text;
  lines.push(ellipsize(context, remainder, maxWidth));
  return lines;
}

function ellipsize(context: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (context.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && context.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut.trimEnd()}…`;
}
