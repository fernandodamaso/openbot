import { tintRamp } from "@norbert_bodziony/bloub/plush";
import { automaticColor, type ServerPlushColor, serverPlushHex } from "@openbot/brand/bloub-avatar";
import type { ServerAppearance, ServerAppearanceShape } from "@openbot/contracts/team-protocol/host-appearance-v1";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import ambre from "./assets/plush/server/ambre.webp";
import bleu from "./assets/plush/server/bleu.webp";
import orange from "./assets/plush/server/orange.webp";
import rose from "./assets/plush/server/rose.webp";
import rouge from "./assets/plush/server/rouge.webp";
import capsule from "./assets/plush/server/shape/capsule.webp";
import carre from "./assets/plush/server/shape/carre.webp";
import cercle from "./assets/plush/server/shape/cercle.webp";
import galet from "./assets/plush/server/shape/galet.webp";
import hexagone from "./assets/plush/server/shape/hexagone.webp";
import losange from "./assets/plush/server/shape/losange.webp";
import nuage from "./assets/plush/server/shape/nuage.webp";
import pentagone from "./assets/plush/server/shape/pentagone.webp";
import squircle from "./assets/plush/server/shape/squircle.webp";
import triangle from "./assets/plush/server/shape/triangle.webp";
import turquoise from "./assets/plush/server/turquoise.webp";
import vert from "./assets/plush/server/vert.webp";
import violet from "./assets/plush/server/violet.webp";
import { cx } from "./utils";

const PICTURES: Readonly<Record<ServerPlushColor, string>> = {
  rouge,
  orange,
  ambre,
  vert,
  turquoise,
  bleu,
  violet,
  rose,
};

const GREY_BODIES: Readonly<Record<ServerAppearanceShape, string>> = {
  squircle,
  cercle,
  galet,
  capsule,
  carre,
  losange,
  triangle,
  pentagone,
  hexagone,
  nuage,
};

const TINTED_BODIES_LIMIT = 64;
const BASE_DISPLAY_SIZE = 48;
const MIN_TINT_SIZE = 96;
const MAX_TINT_SIZE = 192;
const tintedBodies = new Map<string, Promise<string>>();
let sharedTintCanvas: HTMLCanvasElement | undefined;
let sharedTintContext: CanvasRenderingContext2D | null | undefined;

function targetCanvasSize(): number {
  const dpr = typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
  return Math.min(MAX_TINT_SIZE, Math.max(MIN_TINT_SIZE, Math.ceil((BASE_DISPLAY_SIZE * Math.max(2, dpr)) / 16) * 16));
}

function resetTintSurface(): void {
  sharedTintCanvas = undefined;
  sharedTintContext = undefined;
}

function tintSurface(width: number, height: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  if (sharedTintCanvas?.ownerDocument !== document || !sharedTintContext) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("No 2D canvas.");
    sharedTintCanvas = canvas;
    sharedTintContext = context;
  }
  if (sharedTintCanvas.width !== width) sharedTintCanvas.width = width;
  if (sharedTintCanvas.height !== height) sharedTintCanvas.height = height;
  sharedTintContext.clearRect(0, 0, width, height);
  return { canvas: sharedTintCanvas, context: sharedTintContext };
}

function tintedBody(shape: ServerAppearanceShape, hex: string, targetSize: number): Promise<string> {
  const key = `${shape}|${hex}|${targetSize}`;
  const cached = tintedBodies.get(key);
  if (cached) {
    tintedBodies.delete(key);
    tintedBodies.set(key, cached);
    return cached;
  }
  const result = drawTintedBody(GREY_BODIES[shape], hex, targetSize);
  while (tintedBodies.size >= TINTED_BODIES_LIMIT) {
    const oldest = tintedBodies.keys().next().value;
    if (oldest === undefined) break;
    tintedBodies.delete(oldest);
  }
  tintedBodies.set(key, result);
  result.catch(() => {
    if (tintedBodies.get(key) === result) tintedBodies.delete(key);
  });
  return result;
}

async function drawTintedBody(url: string, hex: string, targetSize: number): Promise<string> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const maxNatural = Math.max(image.naturalWidth, image.naturalHeight);
  const scale = maxNatural > targetSize ? targetSize / maxNatural : 1;
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const { canvas, context } = tintSurface(width, height);
  context.drawImage(image, 0, 0, width, height);
  try {
    const pixels = context.getImageData(0, 0, width, height);
    const ramp = tintRamp(hex);
    const data = pixels.data;
    for (let index = 0; index < data.length; index += 4) {
      const grey = (data[index] ?? 0) * 3;
      data[index] = ramp[grey] ?? 0;
      data[index + 1] = ramp[grey + 1] ?? 0;
      data[index + 2] = ramp[grey + 2] ?? 0;
    }
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/webp", 0.9);
  } catch (error) {
    resetTintSurface();
    throw error;
  }
}

function isAutomatic(appearance: ServerAppearance | null | undefined): appearance is null | undefined {
  return !appearance || (appearance.shape === "squircle" && appearance.color === null);
}

export interface ServerPlushLogoProps {
  seed: string;
  appearance?: ServerAppearance | null | undefined;
  class?: JSX.HTMLAttributes<HTMLImageElement>["class"];
}

export function ServerPlushLogo(props: ServerPlushLogoProps): JSX.Element {
  const [tinted, setTinted] = createSignal<{ key: string; url: string | null } | null>(null);
  const chosen = () => {
    const appearance = props.appearance;
    if (isAutomatic(appearance)) return null;
    const hex = serverPlushHex(props.seed, appearance.color);
    return { shape: appearance.shape, hex, key: `${appearance.shape}|${hex}` };
  };
  createEffect(chosen, (current) => {
    if (!current) return;
    let live = true;
    tintedBody(current.shape, current.hex, targetCanvasSize()).then(
      (url) => {
        if (live) setTinted({ key: current.key, url });
      },
      () => {
        if (live) setTinted({ key: current.key, url: null });
      },
    );
    return () => {
      live = false;
    };
  });
  const readySource = () => {
    const current = chosen();
    if (!current) return PICTURES[automaticColor(props.seed)];
    const drawn = tinted();
    if (drawn?.key !== current.key) return undefined;
    return drawn.url ?? PICTURES[automaticColor(props.seed)];
  };
  const shownSource = createMemo<string | undefined>((lastShown) => readySource() ?? lastShown);
  return (
    <Show when={shownSource()} fallback={<span class={cx("ui-server-plush-logo", props.class)} aria-hidden="true" />}>
      {(source) => (
        <img
          class={cx("ui-server-plush-logo", props.class)}
          src={source()}
          alt=""
          draggable={false}
          aria-hidden="true"
        />
      )}
    </Show>
  );
}
