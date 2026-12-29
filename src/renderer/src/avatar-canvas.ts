import { blobDataUrl } from "@openbot/ui/blob-data-url";

export function loadSvg(svg: SVGSVGElement, size: number): Promise<HTMLImageElement> {
  svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  return loadImage(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
}

export async function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return loadImageUrl(await blobDataUrl(blob));
}

export function loadImageUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The image cannot be loaded."));
    image.src = url;
  });
}
