import type { AttachmentSummary } from "@openbot/contracts/ipc";

export function sampleImage(id: string, width: number, height: number, hue: number): AttachmentSummary {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='hsl(${hue} 70% 58%)'/><stop offset='1' stop-color='hsl(${hue + 50} 65% 32%)'/></linearGradient></defs><rect width='100%' height='100%' fill='url(#g)'/></svg>`;
  return {
    id,
    name: `${id}.png`,
    size: 240_000,
    kind: "image",
    mimeType: "image/png",
    previewKind: "image",
    previewUrl: `data:image/svg+xml,${encodeURIComponent(svg)}`,
  };
}
