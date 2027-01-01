import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { BotEngine, EXPRESSION_BY_ID, type ExpressionId, SHAPE_BY_ID } from "@norbert_bodziony/bloub";
import { GlowBot } from "@norbert_bodziony/bloub/glow";
import { PlushBot, tintRamp } from "@norbert_bodziony/bloub/plush";
import { avatarStyleForSeed, bloubAvatarProfile } from "@openbot/brand/bloub-avatar";
import {
  drawGlowPicture,
  GLOW_VIEW_SPAN,
  type GlowDrawing,
  glowAvatarInk,
  glowAvatarLook,
  glowAvatarRamp,
  parseGlowMarks,
} from "@openbot/brand/glow-picture";
import type { AgentSummary } from "@openbot/contracts/ipc";
import { renderToString } from "@solidjs/web";
import { Effect } from "effect";
import type { WebContents } from "electron";
import type { AgentStore } from "../agent-store";
import { browserCall, browserFailure } from "../browser-effects";
import { AVATAR_FPS, type AvatarFaces, type MeetAvatar, type PlushEye } from "../meet-avatar-stream";
import { loadAvatarFile } from "./avatar-file";
import { isPlushShape, parsePlushEyes } from "./plush-svg";

const AVATAR_WORLD = 1_022;
const IDLE_START = 0.8;
const IDLE_FRAMES = 12 * AVATAR_FPS;
const FACE_FRAMES = 4 * AVATAR_FPS;
const PHOTO_SIZE = 640;
const PLUSH_SIZE = 768;
const GLOW_SIZE = 1024;
const FLAT_EYE = "#f9f9f9";

interface Picture {
  source: string;
  size: number;
  ramp?: number[];
}

async function drawPicture(picture: Picture) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = picture.size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Missing canvas context");
  const bytes = Uint8Array.from(atob(picture.source), (char) => char.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes]));
  const side = Math.min(image.width, image.height);
  context.drawImage(
    image,
    (image.width - side) / 2,
    (image.height - side) / 2,
    side,
    side,
    0,
    0,
    picture.size,
    picture.size,
  );
  image.close();
  if (picture.ramp) {
    const pixels = context.getImageData(0, 0, picture.size, picture.size);
    const data = pixels.data;
    for (let i = 0; i < data.length; i += 4) {
      const offset = (data[i] ?? 0) * 3;
      for (let channel = 0; channel < 3; channel++) data[i + channel] = picture.ramp[offset + channel] ?? 0;
    }
    context.putImageData(pixels, 0, 0);
  }
  return canvas.toDataURL();
}

function renderPicture(page: WebContents, picture: Picture) {
  return runDrawing(page, `(${drawPicture})(${JSON.stringify(picture)})`);
}

function renderGlowPicture(page: WebContents, drawing: GlowDrawing) {
  return runDrawing(page, `(${drawGlowPicture})(${JSON.stringify(drawing)})`);
}

function runDrawing(page: WebContents, code: string) {
  return browserCall(async () => {
    const image = await page.executeJavaScriptInIsolatedWorld(AVATAR_WORLD, [{ code }]);
    if (typeof image !== "string" || !image.startsWith("data:image/png;base64,")) throw new Error("Invalid avatar");
    return image.slice("data:image/png;base64,".length);
  }).pipe(Effect.timeout(5000), Effect.mapError(browserFailure));
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}

function compact(path: string) {
  return path.replace(/-?\d+\.\d+/gu, (value) => String(Math.round(Number(value) * 10) / 10));
}

function makeFaces<Eye>(
  expression: ExpressionId,
  sample: (expression: ExpressionId, at: number) => Eye[],
  point: (eye: Eye) => readonly [number, number],
) {
  const face = (id: ExpressionId, count: number) => {
    const frames = Array.from({ length: count }, (_, index) => sample(id, IDLE_START + index / AVATAR_FPS));
    const points = frames.flatMap((eyes) => eyes.map(point));
    const middle = (axis: 0 | 1) => round(points.reduce((sum, at) => sum + at[axis], 0) / Math.max(1, points.length));
    return { center: [middle(0), middle(1)], frames };
  };
  return {
    quiet: face(expression, IDLE_FRAMES),
    attentive: face("attentif", FACE_FRAMES),
    happy: face("heureux", FACE_FRAMES),
  } satisfies AvatarFaces<Eye>;
}

function matrixPoint({ matrix }: { matrix: number[] }) {
  return [matrix[4] ?? 0, matrix[5] ?? 0] as const;
}

function parsePlush(markup: string, pads: string[]): PlushEye[] {
  return parsePlushEyes(markup, pads).map((eye) => ({
    alpha: round(eye.alpha),
    pieces: eye.pieces.map(([pad = 0, ...viewport]) => [pad, ...[...eye.matrix, ...viewport].map(round)]),
    mask: eye.mask ? eye.mask.map((band) => band.map(round)) : null,
  }));
}

function readAvatarAssets(names: readonly string[]) {
  const assets = join(dirname(createRequire(import.meta.url).resolve("@norbert_bodziony/bloub/plush")), "assets");
  return browserCall(() => Promise.all(names.map((name) => readFile(join(assets, name), "base64"))));
}

const glowMeetAvatar = Effect.fn("Meet.glowAvatar")(function* (page: WebContents, agent: AgentSummary) {
  const look = glowAvatarLook(agent.avatarSeed, agent.avatarHue, agent.avatarColor);
  const { expression } = bloubAvatarProfile(agent.avatarSeed, agent.avatarHue, agent.avatarColor);
  const marksAt = (face: ExpressionId, frozenAt: number) =>
    parseGlowMarks(
      renderToString(() =>
        GlowBot({ ...look, size: 316, expression: face, state: "idle", frozenAt, assetBase: "", glowFit: true }),
      ),
      look.character,
    ).map((mark) => ("source" in mark ? { ...mark, source: basename(mark.source) } : mark));
  const { still, faces } = yield* browserCall(async () => ({
    still: marksAt(expression, IDLE_START),
    faces: makeFaces(
      expression,
      (face, at) =>
        marksAt(face, at).flatMap((mark) =>
          mark.kind === "eye" ? [{ ...mark, alpha: round(mark.alpha), matrix: mark.matrix.map(round) }] : [],
        ),
      matrixPoint,
    ),
  }));
  const body = still.slice(
    0,
    still.findIndex((mark) => mark.kind === "eye"),
  );
  const names = Array.from(new Set(body.flatMap((mark) => ("source" in mark ? [mark.source] : []))));
  const sources = yield* readAvatarAssets(names);
  const images = Object.fromEntries(names.map((name, index) => [name, sources[index] ?? ""]));
  return {
    fps: AVATAR_FPS,
    color: glowAvatarInk(look),
    kind: "glow",
    body: yield* renderGlowPicture(page, {
      size: GLOW_SIZE,
      viewSpan: GLOW_VIEW_SPAN,
      images,
      ramp: glowAvatarRamp(look),
      frames: [body],
    }),
    faces,
  } satisfies MeetAvatar;
});

export const meetAvatar = Effect.fn("Meet.avatar")(function* (
  page: WebContents,
  agent: AgentSummary,
  file: ReturnType<AgentStore["resolveAvatar"]>,
) {
  const face = bloubAvatarProfile(agent.avatarSeed, agent.avatarHue, agent.avatarColor);
  const base = { fps: AVATAR_FPS, color: face.color };
  if (file) {
    const photo = yield* loadAvatarFile(file.path, "", null).pipe(
      Effect.flatMap(({ bytes }) =>
        renderPicture(page, { source: Buffer.from(bytes).toString("base64"), size: PHOTO_SIZE }),
      ),
      Effect.catch(() => Effect.succeed(null)),
    );
    if (photo) return { ...base, kind: "photo", image: photo } satisfies MeetAvatar;
  }
  const style = avatarStyleForSeed(agent.avatarSeed);
  if (style === "glow") return yield* glowMeetAvatar(page, agent);
  const shape = SHAPE_BY_ID.get(face.shape);
  if (!shape || !EXPRESSION_BY_ID.has(face.expression)) return yield* browserFailure("Missing avatar face");
  const plushShape = face.shape;
  if (style === "flat" || !isPlushShape(plushShape)) {
    const faces = makeFaces(
      face.expression,
      (id, at) => {
        const expression = EXPRESSION_BY_ID.get(id);
        if (!expression) return [];
        return new BotEngine(100, "idle", shape.radii, expression).sample(at).eyes.map((eye) => ({
          path: compact(eye.d),
          matrix: (eye.matrix.match(/-?[\d.]+(?:e-?\d+)?/gu) ?? []).map(Number),
          alpha: round(eye.alpha),
        }));
      },
      matrixPoint,
    );
    return {
      ...base,
      kind: "flat",
      eye: FLAT_EYE,
      faces,
    } satisfies MeetAvatar;
  }
  const files: string[] = [];
  const faces = yield* browserCall(async () =>
    makeFaces(
      face.expression,
      (expression, at) =>
        parsePlush(
          renderToString(() =>
            PlushBot({ size: 316, shape: plushShape, color: face.color, expression, frozenAt: at, assetBase: "" }),
          ),
          files,
        ),
      ({ pieces: [piece] }) => [piece?.[5] ?? 0, piece?.[6] ?? 0],
    ),
  );
  const [body, ...pads] = yield* readAvatarAssets([`forme-${plushShape}.webp`, ...files]);
  if (!body) return yield* browserFailure("Missing avatar picture");
  const ramp = Array.from(tintRamp(face.color));
  const tintedBody = yield* renderPicture(page, { source: body, size: PLUSH_SIZE, ramp });
  return {
    ...base,
    kind: "plush",
    body: tintedBody,
    pads,
    faces,
  } satisfies MeetAvatar;
});
