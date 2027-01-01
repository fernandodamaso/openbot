export type SvgMatrix = readonly [number, number, number, number, number, number];

export interface SvgTag {
  closing: boolean;
  selfClosing: boolean;
  name: string;
  attributes: ReadonlyMap<string, string>;
}

export const IDENTITY_MATRIX: SvgMatrix = [1, 0, 0, 1, 0, 0];

export function multiplyMatrix(left: SvgMatrix, right: SvgMatrix): SvgMatrix {
  return [
    left[0] * right[0] + left[2] * right[1],
    left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3],
    left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4],
    left[1] * right[4] + left[3] * right[5] + left[5],
  ];
}

function transformOperation(name: string, values: number[]): SvgMatrix {
  const [a = 0, b, c = 0, d = 0, e = 0, f = 0] = values;
  if (name === "translate") return [1, 0, 0, 1, a, b ?? 0];
  if (name === "scale") return [a, 0, 0, b ?? a, 0, 0];
  if (name === "matrix") return [a, b ?? 0, c, d, e, f];
  if (name === "rotate") {
    const angle = (a * Math.PI) / 180;
    const turn: SvgMatrix = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
    return multiplyMatrix(multiplyMatrix([1, 0, 0, 1, b ?? 0, c], turn), [1, 0, 0, 1, -(b ?? 0), -c]);
  }
  return IDENTITY_MATRIX;
}

export function parseSvgTransform(list: string | undefined): SvgMatrix {
  let matrix = IDENTITY_MATRIX;
  for (const [, name = "", args = ""] of (list ?? "").matchAll(/(\w+)\(([^)]*)\)/gu)) {
    matrix = multiplyMatrix(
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

export function* svgTags(markup: string): Generator<SvgTag> {
  for (const [, closing, name = "", source = "", selfClosing] of markup.matchAll(/<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>/gu)) {
    yield {
      closing: Boolean(closing),
      selfClosing: Boolean(selfClosing),
      name,
      attributes: new Map(
        Array.from(source.matchAll(/([\w:-]+)="([^"]*)"/gu), ([, key = "", value = ""]) => [key, value]),
      ),
    };
  }
}
