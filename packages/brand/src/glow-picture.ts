import { type GlowCharacterId, glowColors, glowTable } from "@norbert_bodziony/bloub/glow/appearance";
import type { AvatarColor, AvatarHue } from "@openbot/contracts/ipc";
import { avatarHeadColor, glowCharacterForSeed } from "./bloub-avatar";
import { IDENTITY_MATRIX, multiplyMatrix, parseSvgTransform, type SvgMatrix, svgTags } from "./svg-markup";

export const GLOW_VIEW_SPAN = 316;

export type GlowBox = readonly [x: number, y: number, width: number, height: number];

export interface GlowEye {
  kind: "eye";
  path: string;
  matrix: SvgMatrix;
  alpha: number;
  color: string;
  stroke: number;
}

export interface GlowBall {
  kind: "ball";
  x: number;
  y: number;
  r: number;
  alpha: number;
  colors: string[];
}

export type GlowMark =
  | { kind: "image"; source: string; box: GlowBox; tinted: boolean }
  | { kind: "halo"; source: string; box: GlowBox; color: string }
  | GlowEye
  | GlowBall;

export interface GlowAvatarLook {
  character: GlowCharacterId;
  color?: string;
}

export interface GlowDrawing {
  size: number;
  viewSpan: number;
  images: Readonly<Record<string, string | CanvasImageSource>>;
  ramp: readonly number[];
  frames: readonly (readonly GlowMark[])[];
}

export function glowAvatarLook(
  seed: string,
  hue: AvatarHue | null | undefined,
  color: AvatarColor | null | undefined,
): GlowAvatarLook {
  const character = glowCharacterForSeed(seed);
  return color == null && hue == null ? { character } : { character, color: avatarHeadColor(seed, hue ?? null, color) };
}

export function glowAvatarInk({ character, color }: GlowAvatarLook): string {
  return glowColors(character, color === undefined ? {} : { color }).ink;
}

export function glowAvatarRamp({ character, color }: GlowAvatarLook): number[] {
  return Array.from(glowTable(glowColors(character, color === undefined ? {} : { color }).ramp));
}

export function glowEyeScale(size: number | undefined) {
  if (size === undefined || size > 32) return 1;
  return size <= 20 ? 1.3 : 1.15;
}

export function parseGlowMarks(markup: string, character: GlowCharacterId): GlowMark[] {
  const marks: GlowMark[] = [];
  const stack: { matrix: SvgMatrix; alpha: number; inMask: boolean }[] = [];
  let halo = "";
  for (const { closing, selfClosing, name, attributes } of svgTags(markup)) {
    if (closing) {
      stack.pop();
      continue;
    }
    const parent = stack.at(-1);
    const matrix = parent
      ? multiplyMatrix(parent.matrix, parseSvgTransform(attributes.get("transform")))
      : IDENTITY_MATRIX;
    const alpha = (parent?.alpha ?? 1) * Number(attributes.get("opacity") ?? 1);
    const inMask = name === "mask" || (parent?.inMask ?? false);
    const number = (key: string) => Number(attributes.get(key) ?? 0);
    const box: GlowBox = [
      matrix[0] * number("x") + matrix[4],
      matrix[3] * number("y") + matrix[5],
      matrix[0] * number("width"),
      matrix[3] * number("height"),
    ];
    const fill = attributes.get("fill") ?? "none";
    const eye = (path: string, color: string, stroke: number): GlowEye => ({
      kind: "eye",
      path,
      matrix,
      alpha,
      color,
      stroke,
    });
    if (name === "image" && inMask) {
      halo = attributes.get("href") ?? "";
    } else if (name === "image") {
      const href = attributes.get("href");
      const colors = Array.from((href ?? "").matchAll(/stop-color%3D%22%23([\da-f]{6})/giu), ([, hex]) => `#${hex}`);
      if (colors.length > 0) {
        const r = box[2] * 0.4;
        marks.push({ kind: "ball", x: box[0] + box[2] / 2, y: box[1] + box[3] / 2, r, alpha, colors });
      } else {
        const tinted = href === undefined;
        marks.push({ kind: "image", source: href ?? `glow-gris-${character}.webp`, box, tinted });
      }
    } else if (name === "rect" && attributes.has("mask")) {
      marks.push({ kind: "halo", source: halo, box, color: fill });
    } else if (name === "rect" && !inMask) {
      const [x, y, width, height] = [number("x"), number("y"), number("width"), number("height")];
      const r = Math.min(number("rx"), width / 2, height / 2);
      const arc = `a${r},${r} 0 0 1`;
      const path = `M${x + r},${y}h${width - 2 * r}${arc} ${r},${r}v${height - 2 * r}${arc} ${-r},${r}h${2 * r - width}${arc} ${-r},${-r}v${2 * r - height}${arc} ${r},${-r}Z`;
      marks.push(eye(path, fill, 0));
    } else if (name === "ellipse") {
      const [rx, ry] = [number("rx"), number("ry")];
      marks.push(eye(`M${-rx},0a${rx},${ry} 0 1 1 ${2 * rx},0a${rx},${ry} 0 1 1 ${-2 * rx},0Z`, fill, 0));
    } else if (name === "path") {
      const stroke = attributes.get("stroke");
      marks.push(eye(attributes.get("d") ?? "", stroke ?? fill, stroke ? number("stroke-width") : 0));
    }
    if (!selfClosing) stack.push({ matrix, alpha, inMask });
  }
  return marks;
}

export async function drawGlowPicture(input: GlowDrawing): Promise<string> {
  const { size, viewSpan, ramp, frames } = input;
  const surface = (width: number, height: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing canvas context");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    return { canvas, context };
  };
  const decode = async (source: string | CanvasImageSource) => {
    if (typeof source !== "string") return source;
    const bytes = Uint8Array.from(atob(source), (char) => char.charCodeAt(0));
    return createImageBitmap(new Blob([bytes], { type: "image/webp" }));
  };
  const images = new Map(
    await Promise.all(
      Object.entries(input.images).map(async ([name, source]) => [name, await decode(source)] as const),
    ),
  );
  const image = (name: string) => {
    const found = images.get(name);
    if (!found) throw new Error("Missing glow avatar picture");
    return found;
  };
  const scale = size / viewSpan;
  const edgeFade = 0.05;
  const output = surface(size * frames.length, size);
  const context = output.context;
  for (const [index, marks] of frames.entries()) {
    context.save();
    context.beginPath();
    context.rect(index * size, 0, size, size);
    context.clip();
    context.translate(index * size + size / 2, size / 2);
    context.scale(scale, scale);
    for (const mark of marks) {
      context.save();
      if (mark.kind === "image" || mark.kind === "halo") {
        const [x, y, width, height] = mark.box;
        const layer = surface(width * scale, height * scale);
        layer.context.drawImage(image(mark.source), 0, 0, layer.canvas.width, layer.canvas.height);
        if (mark.kind === "halo") {
          layer.context.globalCompositeOperation = "source-in";
          layer.context.fillStyle = mark.color;
          layer.context.fillRect(0, 0, layer.canvas.width, layer.canvas.height);
          layer.context.globalCompositeOperation = "destination-in";
          for (const [across, down] of [
            [1, 0],
            [0, 1],
          ] as const) {
            const start = (-viewSpan / 2 - (across ? x : y)) * scale;
            const end = start + size;
            const fade = layer.context.createLinearGradient(start * across, start * down, end * across, end * down);
            for (const [stop, color] of [
              [0, "transparent"],
              [edgeFade, "black"],
              [1 - edgeFade, "black"],
              [1, "transparent"],
            ] as const) {
              fade.addColorStop(stop, color);
            }
            layer.context.fillStyle = fade;
            layer.context.fillRect(0, 0, layer.canvas.width, layer.canvas.height);
          }
        } else if (mark.tinted) {
          const pixels = layer.context.getImageData(0, 0, layer.canvas.width, layer.canvas.height);
          const data = pixels.data;
          for (let offset = 0; offset < data.length; offset += 4) {
            const level = (data[offset] ?? 0) * 3;
            for (let channel = 0; channel < 3; channel++) data[offset + channel] = ramp[level + channel] ?? 0;
          }
          layer.context.putImageData(pixels, 0, 0);
        }
        context.drawImage(layer.canvas, x, y, width, height);
      } else if (mark.kind === "eye") {
        context.globalAlpha = mark.alpha;
        context.transform(...mark.matrix);
        const path = new Path2D(mark.path);
        if (mark.stroke > 0) {
          context.lineWidth = mark.stroke;
          context.lineCap = "round";
          context.lineJoin = "round";
          context.strokeStyle = mark.color;
          context.stroke(path);
        } else {
          context.fillStyle = mark.color;
          context.fill(path);
        }
      } else {
        const shade = context.createLinearGradient(0, mark.y - mark.r, 0, mark.y + mark.r);
        for (const [stop, color] of mark.colors.entries()) {
          shade.addColorStop(mark.colors.length > 1 ? stop / (mark.colors.length - 1) : 0, color);
        }
        context.globalAlpha = mark.alpha;
        context.fillStyle = shade;
        context.beginPath();
        context.arc(mark.x, mark.y, mark.r, 0, Math.PI * 2);
        context.fill();
      }
      context.restore();
    }
    context.restore();
  }
  for (const picture of images.values()) if (picture instanceof ImageBitmap) picture.close();
  return output.canvas.toDataURL("image/png");
}
