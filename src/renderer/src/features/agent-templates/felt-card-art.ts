import { tintRamp } from "@norbert_bodziony/bloub/plush";
import type { BloubAvatarProfile, SupportedAvatarSilhouetteId } from "@openbot/ui/bloub-avatar";
import openBotMark from "../../assets/felt-card/openbot-mark.svg?url";
import { loadImageUrl } from "../../avatar-canvas";
import { CARD_PLACEMENTS, type CardArt, cardShadowColor } from "./card-art";

const WORLDS = import.meta.glob<string>("../../assets/felt-card/world/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
const BODIES = import.meta.glob<string>("../../assets/felt-card/felt/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
const EYES = import.meta.glob<string>("../../assets/felt-card/eyes/*.webp", {
  query: "?url",
  import: "default",
});

export async function loadFeltCardArt(profile: BloubAvatarProfile): Promise<CardArt> {
  const [{ world, mark }, layers] = await Promise.all([loadFeltCardWorld(profile.shape), loadFeltLayers(profile)]);
  return {
    world,
    layers,
    mark,
    placement: CARD_PLACEMENTS[profile.shape],
    shadowColor: cardShadowColor(profile.color),
  };
}

export async function loadFeltCardWorld(shape: SupportedAvatarSilhouetteId): Promise<Pick<CardArt, "world" | "mark">> {
  const worldUrl = WORLDS[`../../assets/felt-card/world/${shape}.webp`];
  if (!worldUrl) throw new Error(`The share card has no felt for ${shape}.`);
  const [world, mark] = await Promise.all([loadImageUrl(worldUrl), loadImageUrl(openBotMark)]);
  return { world, mark };
}

export async function loadFeltLayers(profile: BloubAvatarProfile): Promise<CanvasImageSource[]> {
  const bodyUrl = BODIES[`../../assets/felt-card/felt/${profile.shape}.webp`];
  const loadEyesUrl = EYES[`../../assets/felt-card/eyes/${profile.shape}-${profile.expression}.webp`];
  if (!bodyUrl || !loadEyesUrl) throw new Error(`There is no felt for ${profile.shape}.`);
  const [grey, eyes] = await Promise.all([loadImageUrl(bodyUrl), loadEyesUrl().then(loadImageUrl)]);
  return [tinted(grey, profile.color), eyes];
}

function tinted(grey: HTMLImageElement, color: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = grey.naturalWidth;
  canvas.height = grey.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The share card cannot be drawn.");
  context.drawImage(grey, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const ramp = tintRamp(color);
  const data = pixels.data;
  for (let index = 0; index < data.length; index += 4) {
    const level = (data[index] ?? 0) * 3;
    data[index] = ramp[level] ?? 0;
    data[index + 1] = ramp[level + 1] ?? 0;
    data[index + 2] = ramp[level + 2] ?? 0;
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}
