import { prefersReducedMotion } from "@openbot/ui/utils";
import { createEffect } from "solid-js";

const CENTER = 12;
const REST_RADIUS = 8.6;
const EDGE_RADIUS = 10.4;
const SEGMENTS = 24;
const STEP = (Math.PI * 2) / SEGMENTS;

interface Shape {
  lobes: number;
  depth: number;
  lean: number;
  leanAngle: number;
}

const between = (low: number, high: number) => low + Math.random() * (high - low);

function outline({ lobes, depth, lean, leanAngle }: Shape): string {
  const scale = Math.min(REST_RADIUS, EDGE_RADIUS / (1 + depth + lean));
  const at = (angle: number) => {
    const radius = scale * (1 + depth * Math.cos(lobes * angle) + lean * Math.cos(angle - leanAngle));
    const slope = -scale * (depth * lobes * Math.sin(lobes * angle) + lean * Math.sin(angle - leanAngle));
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    return {
      x: CENTER + radius * cos,
      y: CENTER + radius * sin,
      dx: ((slope * cos - radius * sin) * STEP) / 3,
      dy: ((slope * sin + radius * cos) * STEP) / 3,
    };
  };
  const text = (value: number) => value.toFixed(2);
  let from = at(0);
  let path = `M${text(from.x)} ${text(from.y)}`;
  for (let i = 1; i <= SEGMENTS; i++) {
    const to = at(i * STEP);
    path += `C${[from.x + from.dx, from.y + from.dy, to.x - to.dx, to.y - to.dy, to.x, to.y].map(text).join(" ")}`;
    from = to;
  }
  return `${path}Z`;
}

function randomShape(previous: number): Shape {
  const round = previous > 1 && Math.random() < 0.2;
  const lobes = round ? 1 : 2 + ((previous - 1 + Math.floor(between(0, 4))) % 5);
  return {
    lobes,
    depth: round ? 0 : between(0.12, 0.32) * (lobes > 4 ? 0.7 : 1),
    lean: between(0, 0.12),
    leanAngle: between(0, Math.PI * 2),
  };
}

export const RESTING_SHAPE = outline({ lobes: 1, depth: 0, lean: 0, leanAngle: 0 });

export function createRandomShape(active: () => boolean, glyph: () => SVGSVGElement | undefined) {
  createEffect(active, (running) => {
    const svg = glyph();
    const path = svg?.querySelector("path");
    if (!running || !svg || !path || prefersReducedMotion()) return;
    let lobes = 1;
    let angle = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const change = () => {
      const shape = randomShape(lobes);
      lobes = shape.lobes;
      angle += between(40, 200) * (Math.random() < 0.3 ? -1 : 1);
      const duration = between(520, 1500);
      svg.style.setProperty("--glide-beat", `${Math.round(duration)}ms`);
      svg.style.rotate = `${angle.toFixed(1)}deg`;
      svg.style.scale = between(0.84, 1).toFixed(3);
      path.style.setProperty("d", `path("${outline(shape)}")`);
      timer = setTimeout(change, duration * between(0.7, 1.1));
    };
    change();
    return () => {
      clearTimeout(timer);
      for (const name of ["--glide-beat", "rotate", "scale"]) svg.style.removeProperty(name);
      path.style.removeProperty("d");
    };
  });
}
