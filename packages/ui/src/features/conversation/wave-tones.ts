import type { Palette, PaletteName, RGB } from "../../distortion-wave";

export type WaveTone = "accent" | "success" | "danger" | "muted";

interface ToneSource {
  base: string;
  partner: string;
  fallback: PaletteName;
}

const TONES: Record<WaveTone, ToneSource> = {
  accent: { base: "--openbot-accent", partner: "--openbot-accent-text", fallback: "ocean" },
  success: { base: "--openbot-success", partner: "--openbot-accent", fallback: "green" },
  danger: { base: "--openbot-danger", partner: "--openbot-warning", fallback: "sunset" },
  muted: { base: "--openbot-text-muted", partner: "--openbot-text-primary", fallback: "mono" },
};

const WHITE: RGB = [255, 255, 255];
const BLACK: RGB = [0, 0, 0];

function blend(from: RGB, to: RGB, amount: number): RGB {
  return [
    from[0] + (to[0] - from[0]) * amount,
    from[1] + (to[1] - from[1]) * amount,
    from[2] + (to[2] - from[2]) * amount,
  ];
}

function tonePalette(base: RGB, partner: RGB): Palette {
  return {
    colors: [
      base,
      blend(base, WHITE, 0.3),
      blend(base, partner, 0.4),
      blend(base, BLACK, 0.12),
      blend(base, partner, 0.7),
      blend(base, WHITE, 0.15),
      base,
    ],
    ahead: blend(base, WHITE, 0.5),
    behind: blend(blend(base, partner, 0.5), BLACK, 0.2),
  };
}

const RGB_COLOR =
  /^rgba?\(\s*(\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(\d+(?:\.\d+)?)(?:\s*(?:,|\/)\s*(\d*(?:\.\d+)?)(%?))?\s*\)$/u;

let probe: CanvasRenderingContext2D | null | undefined;

function parseRgb(color: string): RGB | null | undefined {
  const trimmed = color.trim();
  if (trimmed === "transparent") return null;
  const match = RGB_COLOR.exec(trimmed);
  if (!match) return undefined;
  const rawAlpha = match[4];
  if (rawAlpha !== undefined) {
    const numeric = Number(rawAlpha);
    if (!Number.isFinite(numeric)) return undefined;
    const alpha = match[5] === "%" ? numeric / 100 : numeric;
    if (alpha <= 0) return null;
  }
  return [
    Math.min(255, Math.max(0, Math.round(Number(match[1])))),
    Math.min(255, Math.max(0, Math.round(Number(match[2])))),
    Math.min(255, Math.max(0, Math.round(Number(match[3])))),
  ];
}

function pixelProbe(): CanvasRenderingContext2D | null {
  if (probe !== undefined && probe?.canvas.ownerDocument === document) return probe;
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  probe = canvas.getContext("2d", { willReadFrequently: true });
  return probe;
}

function tokenColor(element: HTMLElement, token: string): RGB | null {
  const swatch = document.createElement("span");
  swatch.style.color = `var(${token})`;
  swatch.style.display = "none";
  element.append(swatch);
  const color = getComputedStyle(swatch).color;
  swatch.remove();
  if (!color) return null;
  const parsed = parseRgb(color);
  if (parsed !== undefined) return parsed;
  const context = pixelProbe();
  if (!context) return null;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = "#000";
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data;
  if (alpha === 0) return null;
  return [red, green, blue];
}

export function wavePalette(element: HTMLElement, tone: WaveTone): Palette | PaletteName {
  const source = TONES[tone];
  const base = tokenColor(element, source.base);
  const partner = tokenColor(element, source.partner);
  if (!base || !partner) return source.fallback;
  return tonePalette(base, partner);
}
