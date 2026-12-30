import type { ScreenAskImage } from "@openbot/contracts/ipc";

function hashTiles({ width, height, bgra }: ScreenAskImage, fullRes: boolean) {
  const side = Math.max(1, Math.round(Math.max(width, height) / 160));
  const columns = Math.ceil(width / side);
  const pixels = new Uint32Array(bgra.buffer, bgra.byteOffset, width * height);
  const hashes = new Uint32Array(columns * Math.ceil(height / side));
  for (let y = 0; y < height; y++) {
    let index = Math.floor(y / side) * columns;
    for (let left = 0; left < width; left += side) {
      let hash = hashes[index] ?? 0;
      const end = y * width + Math.min(width, left + side);
      for (let pixel = y * width + left; pixel < end; pixel++) hash = Math.imul(hash ^ (pixels[pixel] ?? 0), 16777619);
      hashes[index++] = hash;
    }
  }
  return { width, height, side, columns, hashes, fullRes };
}

export type ScreenTiles = ReturnType<typeof hashTiles>;

const frameTiles = new WeakMap<ScreenAskImage, ScreenTiles>();

export function screenTiles(frame: ScreenAskImage, fullRes = false): ScreenTiles {
  const known = frameTiles.get(frame);
  if (known) return known;
  const tiles = hashTiles(frame, fullRes);
  frameTiles.set(frame, tiles);
  return tiles;
}

export interface ScreenRegion {
  x: number;
  y: number;
  x2: number;
  y2: number;
}

function tileBounds({ width, height, columns, side }: ScreenTiles, { x, y, x2, y2 }: ScreenRegion) {
  return {
    left: Math.max(0, Math.floor((x * width) / 1000 / side)),
    top: Math.max(0, Math.floor((y * height) / 1000 / side)),
    right: Math.min(columns, Math.ceil((x2 * width) / 1000 / side)),
    bottom: Math.min(Math.ceil(height / side), Math.ceil((y2 * height) / 1000 / side)),
  };
}

export function changedShare(
  before: ScreenTiles,
  after: ScreenTiles,
  region: ScreenRegion,
  hidden: readonly ScreenRegion[],
): number {
  if (before.width !== after.width || before.height !== after.height) return 1;
  const { left, top, right, bottom } = tileBounds(before, region);
  const covers = hidden.map((area) => tileBounds(before, area));
  let seen = 0;
  let changed = 0;
  for (let row = top; row < bottom; row++) {
    for (let col = left; col < right; col++) {
      if (covers.some((area) => row >= area.top && row < area.bottom && col >= area.left && col < area.right)) continue;
      const index = row * before.columns + col;
      seen++;
      if (before.hashes[index] !== after.hashes[index]) changed++;
    }
  }
  return changed / Math.max(1, seen);
}

function regionChanged(before: ScreenTiles, after: ScreenTiles, region: ScreenRegion) {
  const { columns, hashes } = before;
  const { left, top, right, bottom } = tileBounds(before, region);
  for (let row = top; row < bottom; row++) {
    for (let col = left; col < right; col++) {
      const index = row * columns + col;
      if (hashes[index] !== after.hashes[index]) return true;
    }
  }
  return false;
}

export function sameRegion(before: ScreenTiles, after: ScreenTiles, region: ScreenRegion): boolean {
  return before.width === after.width && before.height === after.height && !regionChanged(before, after, region);
}

export function visualCheck(
  initial: ScreenTiles,
  samples: readonly { x: number; y: number }[][],
  region?: ScreenRegion,
) {
  const groups = region
    ? [[region]]
    : samples.map((points) => {
        const radius = initial.side * (points.length === 1 ? 2 : 0.7);
        const dx = (radius * 1000) / initial.width;
        const dy = (radius * 1000) / initial.height;
        return points.map(({ x, y }) => ({ x: x - dx, y: y - dy, x2: x + dx, y2: y + dy }));
      });
  return (frame: ScreenAskImage | ScreenTiles, expectChange: boolean) => {
    if (frame.width !== initial.width || frame.height !== initial.height) return false;
    const next = "hashes" in frame ? frame : screenTiles(frame);
    return (
      groups.length > 0 &&
      groups.every((group) => {
        const changed = group.filter((area) => regionChanged(initial, next, area)).length;
        return expectChange ? changed > group.length / 2 : changed === 0;
      })
    );
  };
}
