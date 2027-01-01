import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { BotEngine, dotPulse, EXPRESSION_BY_ID, type ExpressionId, POSES, SHAPE_BY_ID } from "@norbert_bodziony/bloub";
import { GlowBot } from "@norbert_bodziony/bloub/glow";
import { PlushBot, type PlushState } from "@norbert_bodziony/bloub/plush";
import { BODY_EDGE_ALPHA, bodyTintRamp, tintRamp } from "@norbert_bodziony/bloub/plush/appearance";
import { avatarStyleForSeed, bloubAvatarProfile, plushAvatarExpression } from "@openbot/brand/bloub-avatar";
import {
  drawGlowPicture,
  GLOW_VIEW_SPAN,
  type GlowMark,
  glowAvatarLook,
  glowAvatarRamp,
  glowEyeScale,
  parseGlowMarks,
} from "@openbot/brand/glow-picture";
import type { AvatarMimeType } from "@openbot/contracts/avatar-images";
import { createOpenBotLogger } from "@openbot/logging";
import { renderToString } from "@solidjs/web";
import { Effect, Semaphore } from "effect";
import { BrowserWindow, session as electronSession, type Session } from "electron";
import { isPlushShape, type PlushEyeLayer, parsePlushEyes } from "../backend/agent/plush-svg";
import {
  type AgentAvatarIdentity,
  type AgentAvatarRenderOptions,
  type AgentAvatarState,
  AVATAR_LOOP_SECONDS,
  agentAvatarVersion,
} from "./agent-avatar-version";

const logger = createOpenBotLogger("avatar-png");

const RENDER_PARTITION = "openbot-avatar-png";
const AVATAR_PNG_WORLD = 1_023;
const RENDER_TIMEOUT_MS = 15_000;
const IDLE_CLOSE_MS = 60_000;
const CACHE_LIMIT = 64;
const VIEW_SPAN = 248;
const PLUSH_BODY_SPAN = 316;
const FLAT_EYE_COLOR = "#f9f9f9";
const NOTIFY_DOT_COLOR = "#2496e8";
const PNG_DATA_URL_PREFIX = "data:image/png;base64,";
const THINKING_DOT_X = 62;
const THINKING_DOT_Y = -106;
const THINKING_DOT_SPACING = 52;
const THINKING_DOT_OFFSETS = [-0.557, -0.013, 0.532];
const THINKING_DOT_RADIUS = 9.5;
const THINKING_DOT_PEAK = 1.25;
const PLUSH_BALL_FILL = 0.8;
const NOTIFY_DOT_X = 85.4;
const NOTIFY_DOT_Y = -76.5;
const NOTIFY_DOT_RADIUS = 15;

interface ResolvedAvatarFile {
  path: string;
  mimeType: AvatarMimeType;
  version: string;
}

interface DotSpec {
  x: number;
  y: number;
  r: number;
  alpha: number;
  notify?: boolean;
}

interface PhotoFrameSpec {
  scale: number;
  notifyDot: { r: number; alpha: number } | null;
}

interface PhotoRenderInput {
  source: string;
  mimeType: AvatarMimeType;
  size: number;
  notifyColor: string;
  frames: PhotoFrameSpec[];
}

interface PlushFrameSpec {
  eyes: PlushEyeLayer[];
  scale: number;
  dots: DotSpec[];
}

interface PlushRenderInput {
  body: string;
  ball: string | null;
  pads: string[];
  ramp: number[];
  ballRamp: number[] | null;
  notifyRamp: number[] | null;
  edgeAlpha: number;
  size: number;
  viewSpan: number;
  bodySpan: number;
  ballFill: number;
  frames: PlushFrameSpec[];
}

interface FlatFrameSpec {
  bodyPath: string;
  eyes: (readonly [path: string, matrix: string, alpha: number])[];
  scale: number;
  dots: DotSpec[];
}

interface FlatRenderInput {
  color: string;
  eyeColor: string;
  notifyColor: string;
  size: number;
  viewSpan: number;
  frames: FlatFrameSpec[];
}

async function drawPhotoAvatar(input: PhotoRenderInput): Promise<string> {
  const bytes = Uint8Array.from(atob(input.source), (char) => char.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: input.mimeType }));
  try {
    const size = input.size;
    const count = input.frames.length;
    const canvas = document.createElement("canvas");
    canvas.width = size * count;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing canvas context");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    const side = Math.min(bitmap.width, bitmap.height);
    const sx = (bitmap.width - side) / 2;
    const sy = (bitmap.height - side) / 2;
    for (let index = 0; index < count; index++) {
      const frame = input.frames[index];
      if (!frame) continue;
      const offsetX = index * size;
      context.save();
      context.beginPath();
      context.rect(offsetX, 0, size, size);
      context.clip();
      const drawSize = size * frame.scale;
      const inset = (size - drawSize) / 2;
      context.drawImage(bitmap, sx, sy, side, side, offsetX + inset, inset, drawSize, drawSize);
      if (frame.notifyDot) {
        context.globalAlpha = frame.notifyDot.alpha;
        context.fillStyle = input.notifyColor;
        context.beginPath();
        context.arc(offsetX + size * 0.84, size * 0.16, size * frame.notifyDot.r, 0, Math.PI * 2);
        context.fill();
      }
      context.restore();
    }
    return canvas.toDataURL("image/png");
  } finally {
    bitmap.close();
  }
}

async function drawFlatAvatar(input: FlatRenderInput): Promise<string> {
  const size = input.size;
  const count = input.frames.length;
  const canvas = document.createElement("canvas");
  canvas.width = size * count;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Missing canvas context");
  const baseScale = size / input.viewSpan;
  const half = size / 2;
  for (let index = 0; index < count; index++) {
    const frame = input.frames[index];
    if (!frame) continue;
    const offsetX = index * size;
    context.save();
    context.beginPath();
    context.rect(offsetX, 0, size, size);
    context.clip();
    const scale = baseScale * frame.scale;
    context.setTransform(scale, 0, 0, scale, offsetX + half, half);
    const body = new Path2D(frame.bodyPath);
    context.fillStyle = input.color;
    context.fill(body);
    context.save();
    context.clip(body);
    context.fillStyle = input.eyeColor;
    for (const [path, matrixText, alpha] of frame.eyes) {
      const matrix = new DOMMatrix(matrixText);
      context.save();
      context.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
      context.globalAlpha = alpha;
      context.fill(new Path2D(path));
      context.restore();
    }
    context.restore();
    context.setTransform(baseScale, 0, 0, baseScale, offsetX + half, half);
    for (const dot of frame.dots) {
      context.globalAlpha = dot.alpha;
      context.fillStyle = dot.notify ? input.notifyColor : input.color;
      context.beginPath();
      context.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }
  return canvas.toDataURL("image/png");
}

async function drawPlushAvatar(input: PlushRenderInput): Promise<string> {
  const decode = (source: string) =>
    createImageBitmap(new Blob([Uint8Array.from(atob(source), (char) => char.charCodeAt(0))], { type: "image/webp" }));
  const tintBitmap = (bitmap: ImageBitmap, ramp: number[], edgeAlpha: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing canvas context");
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const data = pixels.data;
    for (let index = 0; index < data.length; index += 4) {
      const offset = (data[index] ?? 0) * 3;
      data[index] = ramp[offset] ?? 0;
      data[index + 1] = ramp[offset + 1] ?? 0;
      data[index + 2] = ramp[offset + 2] ?? 0;
      const alpha = data[index + 3] ?? 0;
      if (edgeAlpha > 0 && alpha < edgeAlpha) data[index + 3] = Math.max(0, 2 * alpha - edgeAlpha);
    }
    context.putImageData(pixels, 0, 0);
    return canvas;
  };
  const bodyBitmap = await decode(input.body);
  const ballBitmap = input.ball ? await decode(input.ball) : null;
  const padBitmaps = await Promise.all(input.pads.map(decode));
  try {
    const tintedBody = tintBitmap(bodyBitmap, input.ramp, input.edgeAlpha);
    const tintedBall = ballBitmap && input.ballRamp ? tintBitmap(ballBitmap, input.ballRamp, 0) : null;
    const tintedNotifyBall = ballBitmap && input.notifyRamp ? tintBitmap(ballBitmap, input.notifyRamp, 0) : null;

    const size = input.size;
    const count = input.frames.length;
    const baseScale = size / input.viewSpan;
    const half = size / 2;
    const output = document.createElement("canvas");
    output.width = size * count;
    output.height = size;
    const context = output.getContext("2d");
    if (!context) throw new Error("Missing canvas context");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";

    const eyeLayer = document.createElement("canvas");
    eyeLayer.width = eyeLayer.height = size;
    const eyeContext = eyeLayer.getContext("2d");
    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = maskCanvas.height = size;
    const maskContext = maskCanvas.getContext("2d");
    if (!eyeContext || !maskContext) throw new Error("Missing canvas context");
    eyeContext.imageSmoothingEnabled = true;
    eyeContext.imageSmoothingQuality = "high";
    const eyeResolution = 4;

    for (let frameIndex = 0; frameIndex < count; frameIndex++) {
      const frame = input.frames[frameIndex];
      if (!frame) continue;
      const offsetX = frameIndex * size;
      const scale = baseScale * frame.scale;
      context.save();
      context.beginPath();
      context.rect(offsetX, 0, size, size);
      context.clip();
      const bodyDrawSize = input.bodySpan * scale;
      context.globalAlpha = 1;
      context.drawImage(
        tintedBody,
        offsetX + half - bodyDrawSize / 2,
        half - bodyDrawSize / 2,
        bodyDrawSize,
        bodyDrawSize,
      );

      for (const eye of frame.eyes) {
        if (eye.pieces.length === 0) continue;
        let minX = Number.POSITIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (const piece of eye.pieces) {
          const x = piece[1] ?? 0;
          const y = piece[2] ?? 0;
          const width = piece[3] ?? 0;
          const height = piece[4] ?? 0;
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x + width);
          maxY = Math.max(maxY, y + height);
        }
        const pad = 2;
        const originX = Math.floor(minX - pad);
        const originY = Math.floor(minY - pad);
        const localWidth = Math.ceil(maxX + pad) - originX;
        const localHeight = Math.ceil(maxY + pad) - originY;
        const local = document.createElement("canvas");
        local.width = Math.max(1, Math.round(localWidth * eyeResolution));
        local.height = Math.max(1, Math.round(localHeight * eyeResolution));
        const localContext = local.getContext("2d");
        if (!localContext) throw new Error("Missing canvas context");
        localContext.imageSmoothingEnabled = true;
        localContext.imageSmoothingQuality = "high";
        for (const piece of eye.pieces) {
          const bitmap = padBitmaps[piece[0] ?? 0];
          if (!bitmap) continue;
          const x = piece[1] ?? 0;
          const y = piece[2] ?? 0;
          const width = piece[3] ?? 0;
          const height = piece[4] ?? 0;
          const sx = piece[5] ?? 0;
          const sy = piece[6] ?? 0;
          const sw = piece[7] ?? 1;
          const sh = piece[8] ?? 1;
          const dx0 = Math.round((x - originX) * eyeResolution);
          const dy0 = Math.round((y - originY) * eyeResolution);
          const dx1 = Math.round((x + width - originX) * eyeResolution);
          const dy1 = Math.round((y + height - originY) * eyeResolution);
          localContext.drawImage(
            bitmap,
            sx * bitmap.width,
            sy * bitmap.height,
            sw * bitmap.width,
            sh * bitmap.height,
            dx0,
            dy0,
            Math.max(1, dx1 - dx0),
            Math.max(1, dy1 - dy0),
          );
        }

        eyeContext.globalCompositeOperation = "source-over";
        eyeContext.globalAlpha = 1;
        eyeContext.setTransform(1, 0, 0, 1, 0, 0);
        eyeContext.clearRect(0, 0, size, size);
        eyeContext.setTransform(scale, 0, 0, scale, half, half);
        eyeContext.transform(eye.matrix[0], eye.matrix[1], eye.matrix[2], eye.matrix[3], eye.matrix[4], eye.matrix[5]);
        eyeContext.drawImage(local, originX, originY, localWidth, localHeight);

        if (eye.mask && eye.mask.length > 0) {
          maskContext.globalCompositeOperation = "source-over";
          maskContext.globalAlpha = 1;
          maskContext.setTransform(1, 0, 0, 1, 0, 0);
          maskContext.clearRect(0, 0, size, size);
          maskContext.fillStyle = "#fff";
          for (const band of eye.mask) {
            const x = band[6] ?? 0;
            const y = band[7] ?? 0;
            const width = band[8] ?? 0;
            const height = band[9] ?? 0;
            const radius = band[10] ?? 0;
            const alpha = band[11] ?? 1;
            maskContext.setTransform(scale, 0, 0, scale, half, half);
            maskContext.transform(band[0] ?? 1, band[1] ?? 0, band[2] ?? 0, band[3] ?? 1, band[4] ?? 0, band[5] ?? 0);
            maskContext.globalAlpha = alpha;
            maskContext.beginPath();
            maskContext.roundRect(x, y, width, height, {
              x: Math.min(radius, width / 2),
              y: Math.min(radius, height / 2),
            });
            maskContext.fill();
          }
          eyeContext.globalCompositeOperation = "destination-in";
          eyeContext.setTransform(1, 0, 0, 1, 0, 0);
          eyeContext.drawImage(maskCanvas, 0, 0);
        }

        context.setTransform(1, 0, 0, 1, 0, 0);
        context.globalAlpha = eye.alpha;
        context.drawImage(eyeLayer, offsetX, 0);
      }

      for (const dot of frame.dots) {
        const sprite = dot.notify ? tintedNotifyBall : tintedBall;
        if (!sprite) continue;
        const reach = (dot.r / input.ballFill) * baseScale;
        const cx = offsetX + half + dot.x * baseScale;
        const cy = half + dot.y * baseScale;
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.globalAlpha = dot.alpha;
        context.drawImage(sprite, cx - reach, cy - reach, reach * 2, reach * 2);
      }
      context.restore();
    }
    return output.toDataURL("image/png");
  } finally {
    bodyBitmap.close();
    ballBitmap?.close();
    for (const bitmap of padBitmaps) bitmap.close();
  }
}

function framePhases(frames: number): number[] {
  if (frames <= 1) return [0];
  return Array.from({ length: frames }, (_, index) => (index / frames) * Math.PI * 2);
}

function samplePoseTime(state: AgentAvatarState, frameIndex: number, frames: number): number {
  const base = state === "needs-person" ? POSES.notify : POSES.idle;
  if (frames <= 1) return base;
  const phase = (frameIndex / frames) * Math.PI * 2;
  const swing = state === "idle" ? 0.55 : 0.25;
  return base + swing * Math.sin(phase);
}

function stateDots(state: AgentAvatarState, frameIndex: number, frames: number): DotSpec[] {
  if (state === "working") {
    const time = frames <= 1 ? 0.25 : (frameIndex / frames) * AVATAR_LOOP_SECONDS.working;
    return THINKING_DOT_OFFSETS.map((offset, dotIndex) => {
      const pulse = dotPulse(time, dotIndex);
      return {
        x: THINKING_DOT_X + offset * THINKING_DOT_SPACING,
        y: THINKING_DOT_Y,
        r: THINKING_DOT_RADIUS * (1 + (THINKING_DOT_PEAK - 1) * pulse),
        alpha: 0.55 + 0.45 * pulse,
      };
    });
  }
  if (state === "needs-person") {
    const pulse = frames <= 1 ? 0.5 : 0.5 + 0.5 * Math.sin((frameIndex / frames) * Math.PI * 2);
    return [
      {
        x: NOTIFY_DOT_X,
        y: NOTIFY_DOT_Y,
        r: NOTIFY_DOT_RADIUS * (0.9 + 0.16 * pulse),
        alpha: 0.85 + 0.15 * pulse,
        notify: true,
      },
    ];
  }
  return [];
}

function frameBreatheScale(state: AgentAvatarState, phase: number, frames: number): number {
  if (frames <= 1) return 1;
  const amount = state === "working" ? 0.03 : state === "idle" ? 0.015 : 0.01;
  return 1 + amount * Math.sin(phase);
}

function plushStateFor(state: AgentAvatarState): PlushState {
  if (state === "working") return "thinking";
  return state === "needs-person" ? "notify" : "idle";
}

function glowFrame(
  look: ReturnType<typeof glowAvatarLook>,
  expression: ExpressionId,
  options: AgentAvatarRenderOptions,
  index: number,
): GlowMark[] {
  const marksAt = (frozenAt: number) =>
    parseGlowMarks(
      renderToString(() =>
        GlowBot({
          ...look,
          size: options.size,
          expression,
          state: plushStateFor(options.state),
          frozenAt,
          eyeScale: glowEyeScale(options.size),
          assetBase: "",
          glowFit: true,
        }),
      ),
      look.character,
    ).map((mark) => ("source" in mark ? { ...mark, source: basename(mark.source) } : mark));
  const [dot] = stateDots(options.state, index, options.frames);
  const marks = marksAt(samplePoseTime(options.state, index, options.frames));
  if (options.state !== "working") {
    return marks.map((mark) =>
      mark.kind === "ball" && dot ? { ...mark, r: (mark.r * dot.r) / NOTIFY_DOT_RADIUS, alpha: dot.alpha } : mark,
    );
  }
  const loop = AVATAR_LOOP_SECONDS.working;
  const time = options.frames <= 1 ? 0.25 : (index / options.frames) * loop;
  return [
    ...marks.filter((mark) => mark.kind !== "ball"),
    ...marksAt(loop + time).filter((mark) => mark.kind === "ball"),
  ];
}

function decodePngDataUrl(value: unknown): Buffer {
  if (typeof value !== "string" || !value.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new Error("OpenBot could not render the agent avatar.");
  }
  return Buffer.from(value.slice(PNG_DATA_URL_PREFIX.length), "base64");
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Avatar rendering timed out.")), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export interface AgentAvatarPngRendererOptions {
  resolveAvatar: (agentId: string) => ResolvedAvatarFile | null;
}

interface RenderedAgentAvatar {
  bytes: Buffer;
  fallback: boolean;
}

export class AgentAvatarPngRenderer {
  readonly #resolveAvatar: AgentAvatarPngRendererOptions["resolveAvatar"];
  readonly #lock = Semaphore.makeUnsafe(1);
  readonly #cache = new Map<string, Buffer>();
  readonly #inFlight = new Map<string, Promise<RenderedAgentAvatar>>();
  readonly #assets = new Map<string, Promise<string>>();
  #assetsDirectory: string | null = null;
  #session: Session | null = null;
  #window: BrowserWindow | null = null;
  #idleTimer: ReturnType<typeof setTimeout> | null = null;
  #closed = false;

  constructor(options: AgentAvatarPngRendererOptions) {
    this.#resolveAvatar = options.resolveAvatar;
  }

  render(agent: AgentAvatarIdentity, options: AgentAvatarRenderOptions): Promise<RenderedAgentAvatar> {
    if (this.#closed) return Promise.reject(new Error("Avatar renderer is closed."));
    const key = `${agentAvatarVersion(agent)}:${options.size}:${options.state}:${options.frames}`;
    const cached = this.#cache.get(key);
    if (cached) {
      this.#cache.delete(key);
      this.#cache.set(key, cached);
      return Promise.resolve({ bytes: cached, fallback: false });
    }
    const existing = this.#inFlight.get(key);
    if (existing) return existing;
    const task = this.#renderUncached(agent, options, key).finally(() => {
      if (this.#inFlight.get(key) === task) this.#inFlight.delete(key);
    });
    this.#inFlight.set(key, task);
    return task;
  }

  close(): void {
    this.#closed = true;
    this.#clearIdleTimer();
    this.#destroyWindow();
    this.#cache.clear();
  }

  async #renderUncached(
    agent: AgentAvatarIdentity,
    options: AgentAvatarRenderOptions,
    key: string,
  ): Promise<RenderedAgentAvatar> {
    let fallback = false;
    const file = this.#resolveAvatar(agent.id);
    if (file) {
      try {
        const bytes = await readFile(file.path);
        const phases = framePhases(options.frames);
        const frames: PhotoFrameSpec[] = phases.map((phase) => {
          const pulse = options.frames <= 1 ? 0.5 : 0.5 + 0.5 * Math.sin(phase);
          return {
            scale: options.state === "working" && options.frames > 1 ? 1 + 0.03 * Math.sin(phase) : 1,
            notifyDot:
              options.state === "needs-person" ? { r: 0.075 * (0.9 + 0.16 * pulse), alpha: 0.85 + 0.15 * pulse } : null,
          };
        });
        const png = await this.#runInWindow(drawPhotoAvatar, {
          source: bytes.toString("base64"),
          mimeType: file.mimeType,
          size: options.size,
          notifyColor: NOTIFY_DOT_COLOR,
          frames,
        });
        this.#storeCache(key, png);
        return { bytes: png, fallback: false };
      } catch (error) {
        if (this.#closed) throw error;
        fallback = true;
        logger.warn(`Failed to render custom avatar for agent ${agent.id}; using generated avatar.`, error);
      }
    }
    const png = await this.#renderGenerated(agent, options);
    if (!fallback) this.#storeCache(key, png);
    return { bytes: png, fallback };
  }

  async #renderGenerated(agent: AgentAvatarIdentity, options: AgentAvatarRenderOptions): Promise<Buffer> {
    const face = bloubAvatarProfile(agent.avatarSeed, agent.avatarHue, agent.avatarColor);
    const shape = SHAPE_BY_ID.get(face.shape);
    const expressionId =
      options.state === "working" ? "attentif" : options.state === "needs-person" ? "curieux" : face.expression;
    const expression = EXPRESSION_BY_ID.get(expressionId);
    if (!shape || !expression) throw new Error("Missing avatar face.");
    const phases = framePhases(options.frames);
    const style = avatarStyleForSeed(agent.avatarSeed);
    if (style === "glow") {
      const look = glowAvatarLook(agent.avatarSeed, agent.avatarHue, agent.avatarColor);
      const frames = phases.map((_, index) => glowFrame(look, expressionId, options, index));
      const names = new Set(frames.flat().flatMap((mark) => ("source" in mark ? [mark.source] : [])));
      const images = await Promise.all(Array.from(names, async (name) => [name, await this.#loadAsset(name)] as const));
      return this.#runInWindow(drawGlowPicture, {
        size: options.size,
        viewSpan: GLOW_VIEW_SPAN,
        images: Object.fromEntries(images),
        ramp: glowAvatarRamp(look),
        frames,
      });
    }
    if (style === "flat" || !isPlushShape(face.shape)) {
      const botState = options.state === "needs-person" ? "notify" : "idle";
      const engine = new BotEngine(100, botState, shape.radii, expression);
      const frames: FlatFrameSpec[] = phases.map((phase, index) => {
        const sample = engine.sample(samplePoseTime(options.state, index, options.frames));
        return {
          bodyPath: sample.bodyPath,
          eyes: sample.eyes.map((eye) => [eye.d, eye.matrix, eye.alpha] as const),
          scale: frameBreatheScale(options.state, phase, options.frames),
          dots: stateDots(options.state, index, options.frames),
        };
      });
      return this.#runInWindow(drawFlatAvatar, {
        color: face.color,
        eyeColor: FLAT_EYE_COLOR,
        notifyColor: NOTIFY_DOT_COLOR,
        size: options.size,
        viewSpan: VIEW_SPAN,
        frames,
      });
    }
    const plushShape = face.shape;
    const plushState = plushStateFor(options.state);
    const plushExpr = plushAvatarExpression(expressionId, options.size);
    const padNames: string[] = [];
    const frames: PlushFrameSpec[] = phases.map((phase, index) => {
      const frozenAt = samplePoseTime(options.state, index, options.frames);
      const markup = renderToString(() =>
        PlushBot({
          size: options.size,
          shape: plushShape,
          color: face.color,
          expression: plushExpr,
          state: plushState,
          frozenAt,
          assetBase: "",
        }),
      );
      return {
        eyes: parsePlushEyes(markup, padNames),
        scale: frameBreatheScale(options.state, phase, options.frames),
        dots: stateDots(options.state, index, options.frames),
      };
    });
    const needsBall = options.state !== "idle";
    const [body, ball, ...pads] = await Promise.all([
      this.#loadAsset(`forme-${plushShape}.webp`),
      needsBall ? this.#loadAsset("boule.webp") : Promise.resolve(null),
      ...padNames.map((name) => this.#loadAsset(name)),
    ]);
    if (!body) throw new Error("Missing plush avatar body.");
    return this.#runInWindow(drawPlushAvatar, {
      body,
      ball,
      pads,
      ramp: Array.from(bodyTintRamp(face.color)),
      ballRamp: options.state === "working" ? Array.from(tintRamp(face.color)) : null,
      notifyRamp: options.state === "needs-person" ? Array.from(tintRamp(NOTIFY_DOT_COLOR)) : null,
      edgeAlpha: BODY_EDGE_ALPHA,
      size: options.size,
      viewSpan: VIEW_SPAN,
      bodySpan: PLUSH_BODY_SPAN,
      ballFill: PLUSH_BALL_FILL,
      frames,
    });
  }

  #loadAsset(fileName: string): Promise<string> {
    const cached = this.#assets.get(fileName);
    if (cached) return cached;
    this.#assetsDirectory ??= join(
      dirname(createRequire(import.meta.url).resolve("@norbert_bodziony/bloub/plush")),
      "assets",
    );
    const path = join(this.#assetsDirectory, fileName);
    const load = readFile(path, "base64").catch((error) => {
      this.#assets.delete(fileName);
      throw error;
    });
    this.#assets.set(fileName, load);
    return load;
  }

  #runInWindow<Input>(fn: (input: Input) => Promise<string>, input: Input): Promise<Buffer> {
    return Effect.runPromise(
      this.#lock.withPermit(
        Effect.tryPromise({
          try: async () => {
            if (this.#closed) throw new Error("Avatar renderer is closed.");
            this.#clearIdleTimer();
            const window = await this.#ensureWindow();
            try {
              const code = `(${fn})(${JSON.stringify(input)})`;
              const result = await withTimeout(
                window.webContents.executeJavaScriptInIsolatedWorld(AVATAR_PNG_WORLD, [{ code }]),
                RENDER_TIMEOUT_MS,
              );
              return decodePngDataUrl(result);
            } catch (error) {
              this.#destroyWindow();
              throw error;
            } finally {
              this.#scheduleIdleClose();
            }
          },
          catch: (error) => (error instanceof Error ? error : new Error("Avatar rendering failed.")),
        }),
      ),
    );
  }

  async #ensureWindow(): Promise<BrowserWindow> {
    if (this.#window && !this.#window.isDestroyed()) return this.#window;
    this.#renderSession();
    const window = new BrowserWindow({
      show: false,
      width: 1,
      height: 1,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        offscreen: true,
        partition: RENDER_PARTITION,
      },
    });
    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.on("will-redirect", (event) => event.preventDefault());
    contents.on("render-process-gone", () => {
      if (this.#window === window) this.#destroyWindow();
    });
    this.#window = window;
    try {
      await withTimeout(contents.loadURL("about:blank"), RENDER_TIMEOUT_MS);
    } catch (error) {
      if (this.#window === window) this.#window = null;
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    if (this.#closed || window.isDestroyed()) {
      if (this.#window === window) this.#window = null;
      if (!window.isDestroyed()) window.destroy();
      throw new Error("Avatar renderer is closed.");
    }
    return window;
  }

  #renderSession(): Session {
    if (this.#session) return this.#session;
    const session = electronSession.fromPartition(RENDER_PARTITION);
    session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: details.url !== "about:blank" }));
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    session.on("will-download", (event) => event.preventDefault());
    this.#session = session;
    return session;
  }

  #storeCache(key: string, bytes: Buffer): void {
    if (this.#closed) return;
    this.#cache.delete(key);
    this.#cache.set(key, bytes);
    while (this.#cache.size > CACHE_LIMIT) {
      const oldest = this.#cache.keys().next().value;
      if (oldest === undefined) break;
      this.#cache.delete(oldest);
    }
  }

  #scheduleIdleClose(): void {
    if (this.#closed || !this.#window) return;
    this.#clearIdleTimer();
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = null;
      this.#destroyWindow();
    }, IDLE_CLOSE_MS);
    this.#idleTimer.unref?.();
  }

  #clearIdleTimer(): void {
    if (!this.#idleTimer) return;
    clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
  }

  #destroyWindow(): void {
    const window = this.#window;
    this.#window = null;
    if (window && !window.isDestroyed()) window.destroy();
  }
}
