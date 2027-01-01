export interface FrameBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DottedFrame {
  paint: (box: FrameBox, now: number) => boolean;
  leave: () => void;
}

export function createDottedFrame(
  canvas: HTMLCanvasElement,
  color: string,
  still: boolean,
  leaveMs = 800,
): DottedFrame {
  const ENTER_MS = 900;
  const PAINT_MS = 30;
  const OUTSET = 4;
  const BLEED = 6;
  const EDGE_PITCH = 8;
  const EDGE_DOT = 2;
  const EDGE_SPARK = 1.5;
  const CORNER_DOT = 4;
  const CORNER_PITCH = 6;
  const CORNER_STEPS = 3;
  const CORNER_ROOM = CORNER_PITCH * CORNER_STEPS + EDGE_PITCH / 2;
  const GRID = 5;
  const GRID_DOT = 2;
  const BAND_SHARE = 0.34;
  const BAND_MAX = 44;
  const TINT = 0.03;
  const context = canvas.getContext("2d");
  const colors = [color, `hsl(from ${color} calc(h + 42) s l)`, `hsl(from ${color} calc(h - 38) s l)`];
  let startedAt: number | undefined;
  let leavingAt: number | undefined;
  let leaving = false;
  let paintedAt = 0;

  const within = (value: number) => Math.min(1, Math.max(0, value));
  const smooth = (value: number) => within(value) ** 2 * (3 - 2 * within(value));
  const noise = (x: number, y: number) => {
    const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return value - Math.floor(value);
  };

  const square = (pen: CanvasRenderingContext2D, x: number, y: number, size: number, alpha: number) => {
    pen.globalAlpha = within(alpha);
    pen.fillRect(x - size / 2, y - size / 2, size, size);
  };

  const edgePoint = (distance: number, width: number, height: number) => {
    let rest = distance;
    if (rest < width / 2) return { x: width / 2 + rest, y: 0 };
    rest -= width / 2;
    if (rest < height) return { x: width, y: rest };
    rest -= height;
    if (rest < width) return { x: width - rest, y: height };
    rest -= width;
    if (rest < height) return { x: 0, y: height - rest };
    return { x: rest - height, y: 0 };
  };

  const drawEdge = (pen: CanvasRenderingContext2D, width: number, height: number, shown: number, seconds: number) => {
    const length = 2 * (width + height);
    const count = Math.max(8, Math.round(length / EDGE_PITCH));
    for (let index = 0; index < count; index += 1) {
      const distance = (index / count) * length;
      const reach = Math.min(distance, length - distance) / (length / 2);
      const presence = smooth((shown * 1.3 - reach) * 3.4);
      if (presence === 0) continue;
      const { x, y } = edgePoint(distance, width, height);
      if (Math.min(x, width - x) + Math.min(y, height - y) < CORNER_ROOM) continue;
      const wave = 0.5 + 0.5 * Math.sin(index * 0.3 - seconds * 2 + noise(index, 3) * 2.4);
      const spark = smooth((Math.sin(seconds * 1.5 + noise(index, 7) * 40) - 0.9) * 10);
      square(pen, x, y, EDGE_DOT + EDGE_SPARK * spark, presence * (0.3 + 0.35 * wave + 0.25 * spark));
    }
  };

  const drawHalftone = (
    pen: CanvasRenderingContext2D,
    width: number,
    height: number,
    shown: number,
    seconds: number,
  ) => {
    const band = Math.min(Math.min(width, height) * BAND_SHARE, BAND_MAX);
    const rows = Math.floor((height - GRID) / GRID);
    const columns = Math.floor((width - GRID) / GRID);
    const left = (width - (columns - 0.5) * GRID) / 2;
    const top = (height - (rows - 1) * GRID) / 2;
    colors.forEach((dots, tone) => {
      pen.fillStyle = dots;
      for (let row = 0; row < rows; row += 1) {
        const y = top + row * GRID;
        for (let column = 0; column < columns; column += 1) {
          const x = left + column * GRID + (row % 2) * (GRID / 2);
          const depth = Math.min(x, y, width - x, height - y) / band;
          if (depth >= 1) continue;
          const pick = noise(column, row);
          if ((pick < 0.6 ? 0 : pick < 0.8 ? 1 : 2) !== tone) continue;
          const wave =
            0.5 +
            0.5 * Math.sin(x * 0.021 + seconds * 1.1 + Math.sin(y * 0.05 - seconds * 0.7) * 1.8) +
            0.2 * Math.sin(seconds * 1.6 + pick * 50);
          const alpha = (1 - depth) ** 1.5 * (0.08 + 0.36 * within(wave) ** 2) * shown;
          if (alpha > 0.02) square(pen, x, y, GRID_DOT, alpha);
        }
      }
    });
  };

  const drawCorners = (pen: CanvasRenderingContext2D, width: number, height: number, shown: number) => {
    const reached = [
      { x: 0, y: 0, inX: 1, inY: 1, at: width / 2 },
      { x: width, y: 0, inX: -1, inY: 1, at: width / 2 },
      { x: 0, y: height, inX: 1, inY: -1, at: width / 2 + height },
      { x: width, y: height, inX: -1, inY: -1, at: width / 2 + height },
    ];
    for (const { x, y, inX, inY, at } of reached) {
      const presence = smooth((shown * 1.3 - at / (width + height)) * 3.4);
      if (presence === 0) continue;
      square(pen, x, y, CORNER_DOT, 0.85 * presence);
      for (let step = 1; step <= CORNER_STEPS; step += 1) {
        const fade = step / (CORNER_STEPS + 1);
        const size = CORNER_DOT - (CORNER_DOT - EDGE_DOT) * fade;
        const alpha = (0.85 - 0.4 * fade) * presence;
        square(pen, x + inX * step * CORNER_PITCH, y, size, alpha);
        square(pen, x, y + inY * step * CORNER_PITCH, size, alpha);
      }
    }
  };

  const paint = (box: FrameBox, now: number) => {
    if (leaving && startedAt === undefined) return false;
    startedAt ??= now;
    if (leaving) leavingAt ??= now;
    const left = leavingAt === undefined ? 0 : (now - leavingAt) / leaveMs;
    if (!context || left >= 1 || (still && leaving)) return false;
    const width = box.width + OUTSET * 2;
    const height = box.height + OUTSET * 2;
    const ratio = window.devicePixelRatio || 1;
    const pixelWidth = Math.ceil((width + BLEED * 2) * ratio);
    const pixelHeight = Math.ceil((height + BLEED * 2) * ratio);
    const resized = canvas.width !== pixelWidth || canvas.height !== pixelHeight;
    if (resized) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      canvas.style.width = `${pixelWidth / ratio}px`;
      canvas.style.height = `${pixelHeight / ratio}px`;
    }
    canvas.style.translate = `${box.x - OUTSET - BLEED}px ${box.y - OUTSET - BLEED}px`;
    if (!resized && paintedAt && (still || now - paintedAt < PAINT_MS)) return true;
    paintedAt = now;
    const elapsed = now - startedAt;
    const shown = still ? 1 : smooth(elapsed / ENTER_MS) * (1 - smooth(left));
    const seconds = still ? 0 : elapsed / 1000;
    context.setTransform(ratio, 0, 0, ratio, BLEED * ratio, BLEED * ratio);
    context.clearRect(-BLEED, -BLEED, width + BLEED * 2, height + BLEED * 2);
    context.fillStyle = color;
    context.globalAlpha = TINT * shown;
    context.fillRect(0, 0, width, height);
    drawHalftone(context, width, height, shown ** 2, seconds);
    context.fillStyle = color;
    drawEdge(context, width, height, shown, seconds);
    drawCorners(context, width, height, shown);
    return true;
  };

  return {
    paint,
    leave: () => {
      leaving = true;
    },
  };
}
