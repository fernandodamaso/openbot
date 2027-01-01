import { PLUSH_SHAPES, type PlushShapeId } from "@norbert_bodziony/bloub/plush";
import { IDENTITY_MATRIX, multiplyMatrix, parseSvgTransform, type SvgMatrix, svgTags } from "@openbot/brand/svg-markup";

export interface PlushEyeLayer {
  alpha: number;
  matrix: SvgMatrix;
  pieces: number[][];
  mask: number[][] | null;
}

interface PlushNode {
  matrix: SvgMatrix;
  alpha: number;
  mask: number[][] | null;
  eye: PlushEyeLayer | null;
  viewport: number[] | null;
  inMask: boolean;
}

export function parsePlushEyes(markup: string, pads: string[]): PlushEyeLayer[] {
  const eyes: PlushEyeLayer[] = [];
  const stack: PlushNode[] = [];
  for (const { closing, selfClosing, name: tag, attributes: attrs } of svgTags(markup)) {
    if (closing) {
      stack.pop();
      continue;
    }
    const parent = stack.at(-1);
    const node: PlushNode = {
      matrix: parent ? multiplyMatrix(parent.matrix, parseSvgTransform(attrs.get("transform"))) : IDENTITY_MATRIX,
      alpha: (parent?.alpha ?? 1) * Number(attrs.get("opacity") ?? 1),
      mask: tag === "g" && attrs.has("mask") ? [] : (parent?.mask ?? null),
      eye: parent?.eye ?? null,
      viewport: parent?.viewport ?? null,
      inMask: tag === "mask" || (parent?.inMask ?? false),
    };
    if (tag === "rect" && node.inMask && node.mask) {
      const rect = ["x", "y", "width", "height", "rx"].map((key) => Number(attrs.get(key) ?? 0));
      node.mask.push([...node.matrix, ...rect, Number(attrs.get("fill-opacity") ?? 1)]);
    } else if (tag === "g" && !node.inMask && attrs.get("style")?.includes("isolation")) {
      node.eye = { alpha: node.alpha, matrix: node.matrix, pieces: [], mask: node.mask };
      eyes.push(node.eye);
    } else if (tag === "svg" && node.eye) {
      const box = ["x", "y", "width", "height"].map((key) => Number(attrs.get(key) ?? 0));
      node.viewport = [...box, ...(attrs.get("viewBox") ?? "0 0 1 1").split(/[\s,]+/u).map(Number)];
    } else if (tag === "image" && node.eye && node.viewport) {
      const file = (attrs.get("href") ?? "").split("/").at(-1) ?? "";
      if (!pads.includes(file)) pads.push(file);
      node.eye.pieces.push([pads.indexOf(file), ...node.viewport]);
    }
    if (!selfClosing) stack.push(node);
  }
  return eyes;
}

export function isPlushShape(shape: string): shape is PlushShapeId {
  return PLUSH_SHAPES.some((candidate) => candidate === shape);
}
