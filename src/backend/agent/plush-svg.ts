import { PLUSH_SHAPES, type PlushShapeId } from "@norbert_bodziony/bloub/plush";

type Matrix = readonly [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export interface PlushEyeLayer {
  alpha: number;
  matrix: Matrix;
  pieces: number[][];
  mask: number[][] | null;
}

interface PlushNode {
  matrix: Matrix;
  alpha: number;
  mask: number[][] | null;
  eye: PlushEyeLayer | null;
  viewport: number[] | null;
  inMask: boolean;
}

function multiply(left: Matrix, right: Matrix): Matrix {
  return [
    left[0] * right[0] + left[2] * right[1],
    left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3],
    left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4],
    left[1] * right[4] + left[3] * right[5] + left[5],
  ];
}

function transformOperation(name: string, values: number[]): Matrix {
  const [a = 0, b, c = 0, d = 0, e = 0, f = 0] = values;
  if (name === "translate") return [1, 0, 0, 1, a, b ?? 0];
  if (name === "scale") return [a, 0, 0, b ?? a, 0, 0];
  if (name === "matrix") return [a, b ?? 0, c, d, e, f];
  if (name === "rotate") {
    const angle = (a * Math.PI) / 180;
    const turn: Matrix = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
    return multiply(multiply([1, 0, 0, 1, b ?? 0, c], turn), [1, 0, 0, 1, -(b ?? 0), -c]);
  }
  return IDENTITY;
}

function parseTransform(list: string | undefined): Matrix {
  let matrix = IDENTITY;
  for (const [, name = "", args = ""] of (list ?? "").matchAll(/(\w+)\(([^)]*)\)/gu)) {
    matrix = multiply(
      matrix,
      transformOperation(
        name,
        args
          .split(/[\s,]+/u)
          .filter(Boolean)
          .map(Number),
      ),
    );
  }
  return matrix;
}

function parseAttributes(source: string): Map<string, string> {
  return new Map(Array.from(source.matchAll(/([\w:-]+)="([^"]*)"/gu), ([, key = "", value = ""]) => [key, value]));
}

export function parsePlushEyes(markup: string, pads: string[]): PlushEyeLayer[] {
  const eyes: PlushEyeLayer[] = [];
  const stack: PlushNode[] = [];
  for (const [, closing, tag = "", source = "", selfClosing] of markup.matchAll(/<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>/gu)) {
    if (closing) {
      stack.pop();
      continue;
    }
    const parent = stack.at(-1);
    const attrs = parseAttributes(source);
    const node: PlushNode = {
      matrix: parent ? multiply(parent.matrix, parseTransform(attrs.get("transform"))) : IDENTITY,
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
