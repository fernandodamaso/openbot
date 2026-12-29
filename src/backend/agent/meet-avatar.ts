import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { BotEngine, dotPulse, EXPRESSION_BY_ID, SHAPE_BY_ID } from "@norbert_bodziony/bloub";
import { PlushBot, tintRamp } from "@norbert_bodziony/bloub/plush";
import { avatarStyleForSeed, bloubAvatarProfile } from "@openbot/brand/bloub-avatar";
import type { AgentSummary } from "@openbot/contracts/ipc";
import { renderToString } from "@solidjs/web";
import { Effect } from "effect";
import type { WebContents } from "electron";
import type { AgentStore } from "../agent-store";
import { browserCall, browserFailure } from "../browser-effects";
import { AVATAR_FPS, type FlatFrame, type MeetAvatar, type PlushEye } from "../meet-avatar-stream";
import { loadAvatarFile } from "./avatar-file";
import { isPlushShape, parsePlushEyes } from "./plush-svg";

const AVATAR_WORLD = 1_022;
const IDLE_START = 0.8;
const IDLE_FRAMES = 12 * AVATAR_FPS;
const THINKING_START = 3;
const THINKING_FRAMES = 3 * AVATAR_FPS;
const FLAT_EYE = "#f9f9f9";
const BALL_X = 0.62;
const BALL_Y = -1.3;
const BALL_SCALE = 0.6;
const BALL_FILL = 0.8;
const BALL_OFFSETS = [-0.557, -0.013, 0.532];
const BALL_RADIUS = 0.165;
const BALL_PEAK = 1.25;

interface Picture {
  source: string;
  size: number;
  round: boolean;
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
  const half = picture.size / 2;
  if (picture.round) {
    context.beginPath();
    context.arc(half, half, half, 0, Math.PI * 2);
    context.clip();
  }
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
  return browserCall(async () => {
    const code = `(${drawPicture})(${JSON.stringify(picture)})`;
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

function circle(x: number, y: number, r: number) {
  const [left, right] = [compact(String(x - r)), compact(String(x + r))];
  const [cy, radius] = [compact(String(y)), compact(String(r))];
  return `M${left} ${cy}A${radius} ${radius} 0 1 0 ${right} ${cy}A${radius} ${radius} 0 1 0 ${left} ${cy}Z`;
}

function parsePlush(markup: string, pads: string[]): PlushEye[] {
  return parsePlushEyes(markup, pads).map((eye) => ({
    alpha: round(eye.alpha),
    pieces: eye.pieces.map(([pad = 0, ...viewport]) => [pad, ...[...eye.matrix, ...viewport].map(round)]),
    mask: eye.mask ? eye.mask.map((band) => band.map(round)) : null,
  }));
}

function flatFrames(engine: BotEngine, start: number, count: number): FlatFrame[] {
  return Array.from({ length: count }, (_, index) => {
    const frame = engine.sample(start + index / AVATAR_FPS);
    return {
      body: compact(frame.bodyPath),
      eyes: frame.eyes.map((eye) => [compact(eye.d), eye.matrix, eye.alpha] as const),
      dots: frame.dots.map((dot) => [circle(dot.x, dot.y, dot.r), dot.opacity] as const),
    };
  });
}

function thinkingBalls() {
  return Array.from({ length: THINKING_FRAMES }, (_, index) =>
    BALL_OFFSETS.map((offset, ball) => {
      const pulse = dotPulse(index / AVATAR_FPS, ball);
      const reach = (BALL_RADIUS * BALL_SCALE * (1 + (BALL_PEAK - 1) * pulse)) / BALL_FILL;
      const x = BALL_X + offset * BALL_SCALE;
      return [(x - reach) * 100, (BALL_Y - reach) * 100, reach * 200, 0.55 + 0.45 * pulse].map(round);
    }),
  );
}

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
        renderPicture(page, { source: Buffer.from(bytes).toString("base64"), size: 632, round: true }),
      ),
      Effect.catch(() => Effect.succeed(null)),
    );
    if (photo) return { ...base, kind: "photo", image: photo } satisfies MeetAvatar;
  }
  const shape = SHAPE_BY_ID.get(face.shape);
  const expression = EXPRESSION_BY_ID.get(face.expression);
  if (!shape || !expression) return yield* browserFailure("Missing avatar face");
  const plushShape = face.shape;
  if (avatarStyleForSeed(agent.avatarSeed) !== "plush" || !isPlushShape(plushShape)) {
    return {
      ...base,
      kind: "flat",
      eye: FLAT_EYE,
      idle: flatFrames(new BotEngine(100, "idle", shape.radii, expression), IDLE_START, IDLE_FRAMES),
      thinking: flatFrames(new BotEngine(100, "thinking", shape.radii, expression), THINKING_START, THINKING_FRAMES),
    } satisfies MeetAvatar;
  }
  const files: string[] = [];
  const idle = yield* browserCall(async () =>
    Array.from({ length: IDLE_FRAMES }, (_, index) =>
      parsePlush(
        renderToString(() =>
          PlushBot({
            size: 316,
            shape: plushShape,
            color: face.color,
            expression,
            frozenAt: IDLE_START + index / AVATAR_FPS,
            assetBase: "",
          }),
        ),
        files,
      ),
    ),
  );
  const assets = join(dirname(createRequire(import.meta.url).resolve("@norbert_bodziony/bloub/plush")), "assets");
  const [body, ball, ...pads] = yield* browserCall(() =>
    Promise.all(
      [`forme-${plushShape}.webp`, "boule.webp", ...files].map((name) => readFile(join(assets, name), "base64")),
    ),
  );
  if (!body || !ball) return yield* browserFailure("Missing avatar picture");
  const ramp = Array.from(tintRamp(face.color));
  const tintedBody = yield* renderPicture(page, { source: body, size: 632, round: false, ramp });
  const tintedBall = yield* renderPicture(page, { source: ball, size: 128, round: false, ramp });
  return {
    ...base,
    kind: "plush",
    body: tintedBody,
    ball: tintedBall,
    pads,
    idle,
    thinking: thinkingBalls(),
  } satisfies MeetAvatar;
});
