export const AVATAR_FPS = 30;

export interface FlatEye {
  path: string;
  matrix: number[];
  alpha: number;
}

export interface PlushEye {
  alpha: number;
  pieces: number[][];
  mask: number[][] | null;
}

interface GlowStreamEye {
  path: string;
  matrix: number[];
  alpha: number;
  color: string;
  stroke: number;
}

interface AvatarFace<Eye> {
  center: number[];
  frames: Eye[][];
}

export interface AvatarFaces<Eye> {
  quiet: AvatarFace<Eye>;
  attentive: AvatarFace<Eye>;
  happy: AvatarFace<Eye>;
}

interface AvatarBase {
  fps: number;
  color: string;
}

export type MeetAvatar =
  | (AvatarBase & { kind: "photo"; image: string })
  | (AvatarBase & { kind: "flat"; eye: string; faces: AvatarFaces<FlatEye> })
  | (AvatarBase & { kind: "plush"; body: string; pads: string[]; faces: AvatarFaces<PlushEye> })
  | (AvatarBase & { kind: "glow"; body: string; faces: AvatarFaces<GlowStreamEye> });

export interface AvatarSignal {
  level: number;
  thinking: boolean;
  answeredAt: number;
}

export async function createAvatarStream(avatar: MeetAvatar, signal: AvatarSignal) {
  const width = 640;
  const height = 360;
  const answerMs = 4000;
  const tick = 1000 / avatar.fps;
  const canvas = (across = width, down = height) => {
    const element = document.createElement("canvas");
    element.width = across;
    element.height = down;
    const context = element.getContext("2d");
    if (!context) throw new DOMException("Device unavailable", "NotAllowedError");
    return { element, context };
  };
  const display = canvas();
  const eyeLayer = canvas();
  const maskLayer = canvas();
  const padDetail = 4;
  const padLayer = canvas(256 * padDetail, 256 * padDetail);
  const paint = display.context;
  const bitmaps: ImageBitmap[] = [];
  const bitmap = async (source: string, type = "image/png") => {
    const bytes = Uint8Array.from(atob(source), (char) => char.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type }));
    bitmaps.push(image);
    return image;
  };
  const picture =
    avatar.kind === "photo" ? await bitmap(avatar.image) : avatar.kind === "flat" ? null : await bitmap(avatar.body);
  const pads = avatar.kind === "plush" ? await Promise.all(avatar.pads.map((pad) => bitmap(pad, "image/webp"))) : [];
  const inside = picture && avatar.kind !== "photo" ? innerArea(picture) : null;
  const view = { scale: 1, x: 0, y: 0 };
  let level = 0;
  let transition = 0;
  let time = 0;
  let last = performance.now();
  let face: keyof AvatarFaces<unknown> = "quiet";
  let hearing = false;
  let lid = 0;

  function innerArea(image: ImageBitmap) {
    const side = 96;
    const { context } = canvas();
    context.drawImage(image, 0, 0, side, side);
    const { data } = context.getImageData(0, 0, side, side);
    const solid = (x: number, y: number) => (data[(Math.round(y) * side + Math.round(x)) * 4 + 3] ?? 0) > 250;
    let best = { x: side / 2, y: side / 2, width: 0 };
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        while (best.width < side) {
          const reach = best.width / 2 + 1;
          const rise = (reach * height) / width;
          const fits = [-1, -0.5, 0, 0.5, 1].every((step) =>
            [
              [x + step * reach, y - rise],
              [x + step * reach, y + rise],
              [x - reach, y + step * rise],
              [x + reach, y + step * rise],
            ].every(([atX = -1, atY = -1]) => atX >= 0 && atY >= 0 && atX < side && atY < side && solid(atX, atY)),
          );
          if (!fits) break;
          best = { x, y, width: best.width + 1 };
        }
      }
    }
    const scale = image.width / side;
    return { x: best.x * scale, y: best.y * scale, width: Math.max(1, best.width * 0.86) * scale };
  }

  function clear(target: CanvasRenderingContext2D) {
    target.globalCompositeOperation = "source-over";
    target.globalAlpha = 1;
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.clearRect(0, 0, width, height);
  }

  function place(target: CanvasRenderingContext2D, values: number[], offset: number, middle: number) {
    const open = 1 - lid * 0.94;
    target.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    target.transform(1, 0, 0, open, 0, middle * (1 - open));
    target.transform(
      values[offset] ?? 1,
      values[offset + 1] ?? 0,
      values[offset + 2] ?? 0,
      values[offset + 3] ?? 1,
      values[offset + 4] ?? 0,
      values[offset + 5] ?? 0,
    );
  }

  function fill(zoom: number) {
    if (!picture || !inside) return;
    const across = inside.width / zoom;
    const down = (across * height) / width;
    paint.drawImage(picture, inside.x - across / 2, inside.y - down / 2, across, down, 0, 0, width, height);
  }

  function frameOf<Eye>(faces: AvatarFaces<Eye>) {
    const { center, frames } = faces[face];
    view.x -= (center[0] ?? 0) * view.scale;
    view.y -= (center[1] ?? 0) * view.scale;
    const span = Math.max(1, frames.length * 2 - 2);
    const bounce = Math.round(time / tick) % span;
    return frames[bounce < frames.length ? bounce : span - bounce] ?? [];
  }

  function plushEye(eye: PlushEye) {
    const target = eyeLayer.context;
    const [first] = eye.pieces;
    if (!first) return;
    const middle = first[6] ?? 0;
    const edge = padLayer.element.width;
    const snap = (value: number) => Math.round(value * padDetail) + edge / 2;
    padLayer.context.clearRect(0, 0, edge, edge);
    for (const piece of eye.pieces) {
      const pad = pads[piece[0] ?? 0];
      if (!pad) continue;
      const [x = 0, y = 0, w = 0, h = 0, sx = 0, sy = 0, sw = 1, sh = 1] = piece.slice(7);
      const left = snap(x);
      const top = snap(y);
      padLayer.context.drawImage(
        pad,
        sx * pad.width,
        sy * pad.height,
        sw * pad.width,
        sh * pad.height,
        left,
        top,
        snap(x + w) - left,
        snap(y + h) - top,
      );
    }
    clear(target);
    place(target, first, 1, middle);
    const reach = edge / padDetail;
    target.drawImage(padLayer.element, -reach / 2, -reach / 2, reach, reach);
    if (eye.mask) {
      const mask = maskLayer.context;
      clear(mask);
      mask.fillStyle = "#fff";
      for (const band of eye.mask) {
        const [x = 0, y = 0, w = 0, h = 0, r = 0, alpha = 1] = band.slice(6);
        place(mask, band, 0, middle);
        mask.globalAlpha = alpha;
        mask.beginPath();
        mask.roundRect(x, y, w, h, { x: Math.min(r, w / 2), y: Math.min(r, h / 2) });
        mask.fill();
      }
      target.globalCompositeOperation = "destination-in";
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.drawImage(maskLayer.element, 0, 0);
    }
    paint.setTransform(1, 0, 0, 1, 0, 0);
    paint.globalAlpha = eye.alpha;
    paint.drawImage(eyeLayer.element, 0, 0);
  }

  function pathEye(eye: FlatEye, color: string, stroke: number) {
    place(paint, eye.matrix, 0, eye.matrix[5] ?? 0);
    paint.globalAlpha = eye.alpha;
    if (stroke > 0) {
      paint.lineCap = "round";
      paint.lineJoin = "round";
      paint.lineWidth = stroke;
      paint.strokeStyle = color;
      paint.stroke(new Path2D(eye.path));
    } else {
      paint.fillStyle = color;
      paint.fill(new Path2D(eye.path));
    }
  }

  function thinkingDots(mood: number) {
    if (mood <= 0) return;
    paint.save();
    paint.setTransform(1, 0, 0, 1, 0, 0);
    paint.fillStyle = "#f6efe2";
    paint.shadowColor = "rgb(0 0 0 / 0.35)";
    paint.shadowBlur = 10;
    for (const index of [0, 1, 2]) {
      const phase = (((time - index * 160) / 1200) % 1) * Math.PI * 2;
      paint.globalAlpha = mood;
      paint.beginPath();
      paint.arc(width / 2 + (index - 1) * 44, 314 - 7 * (1 - Math.cos(phase)), 13 * mood, 0, Math.PI * 2);
      paint.fill();
    }
    paint.restore();
  }

  function draw(now: number) {
    const elapsed = Math.max(0, Math.min(2 * tick, now - last));
    last = now;
    time += elapsed;
    const response = signal.level > level ? 280 : 720;
    level += (signal.level - level) * (1 - Math.exp(-elapsed / response));
    signal.level = 0;
    hearing = level > (hearing ? 0.05 : 0.15);
    transition = Math.max(0, Math.min(1, transition + ((signal.thinking ? 1 : -1) * elapsed) / 400));
    const mood = transition * transition * (3 - 2 * transition);
    const answering = !signal.thinking && now - signal.answeredAt < answerMs;
    const wanted = answering ? "happy" : signal.thinking || hearing ? "attentive" : "quiet";
    if (wanted === face) lid = Math.max(0, lid - elapsed / 130);
    else {
      lid = Math.min(1, lid + elapsed / 90);
      if (lid === 1) face = wanted;
    }

    const swell = 1 + 0.07 * level;
    view.scale = 3.6 * swell * (1 - 0.14 * mood);
    view.x = width / 2 + 24 * mood;
    view.y = 176 - 42 * mood;

    paint.setTransform(1, 0, 0, 1, 0, 0);
    paint.globalAlpha = 1;
    paint.fillStyle = avatar.color;
    paint.fillRect(0, 0, width, height);
    if (avatar.kind === "photo") {
      const size = width * swell;
      if (picture) paint.drawImage(picture, (width - size) / 2, (height - size) / 2, size, size);
    } else if (avatar.kind === "flat") {
      for (const eye of frameOf(avatar.faces)) pathEye(eye, avatar.eye, 0);
    } else if (avatar.kind === "plush") {
      fill(swell * (1.12 - 0.12 * mood));
      for (const eye of frameOf(avatar.faces)) plushEye(eye);
    } else {
      fill(swell * (1.12 - 0.12 * mood));
      for (const eye of frameOf(avatar.faces)) pathEye(eye, eye.color, eye.stroke);
    }
    thinkingDots(mood);
  }

  draw(last);
  const stream = display.element.captureStream();
  let next = last + tick;
  let timer = window.setTimeout(render, tick);
  function render() {
    const now = performance.now();
    draw(now);
    next += tick;
    if (next <= now) next = now + tick;
    timer = window.setTimeout(render, next - performance.now());
  }
  return {
    stream,
    stop: () => {
      window.clearTimeout(timer);
      for (const track of stream.getTracks()) track.stop();
      for (const image of bitmaps) image.close();
    },
  };
}
