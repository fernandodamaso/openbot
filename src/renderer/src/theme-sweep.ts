import { prefersReducedMotion } from "@openbot/ui/utils";

const SWEEP_TYPE = "theme-sweep";
const HELD_TYPE = "theme-sweep-held";
const RIPPLE_TYPE = "theme-sweep-ripple";
const SWEEP_MS = 1200;
const LONGEST_STEP_MS = 32;
const LONGEST_SWEEP = 2;
const CALM_FRAME_MS = 40;
const CALM_FRAMES = 3;
const AHEAD = 0.14;
const BEHIND = 0.32;
const REVEAL_LAG = 0.1;
const REVEAL_SOFTNESS = 0.07;
const END_RADIUS = (1 + BEHIND * 2) / 0.86;
const RIPPLE_ID = "theme-sweep-ripple";
const CREST = 0.09;
const PUSH = 22;
const PULL = 8;
const EDGE_GAIN = 2.2;
const CHANNEL_SPREAD = 0.08;
const ARCH_DROP = 1 - Math.sqrt(0.75);
const SWEEP_IMAGE_SIZE = 96;
const SWEEP_AHEAD_UNITS = 2.4;
const SWEEP_BEHIND_UNITS = 5.4;
const SWEEP_ARCH_FRACTION = 0.12;
const SWEEP_BAND_HEIGHT = (SWEEP_AHEAD_UNITS + SWEEP_BEHIND_UNITS) * CREST + SWEEP_ARCH_FRACTION;
const CSS_BAND_HALF_VH = 32;
const TIER0_DURATION_SCALE = 0.78;
const CLIP_STEPS = 24;
const OLD_CLIP_SEGMENTS = 16;
const BAND_IDLE_MS = 45_000;
const WARMUP_FRAMES = 1;
const SLOW_FRAME_MS = 38;
const SPIKE_FRAME_MS = 65;
const SEVERE_FRAME_MS = 130;
const RIPPLE_FADE_MS = 90;
const TIER_STORAGE_KEY = "openbot.themeSweepTier";
const TIER_STORAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type QualityTier = 0 | 1 | 2;
type RippleMode = "none" | "single" | "chromatic";

const TIER_MAX_SIDE: Record<QualityTier, number> = {
  0: 288,
  1: 384,
  2: 512,
};

let sessionTier: QualityTier | undefined;
let hardwareWebglVerified = false;

function readDeviceMemory(): number | undefined {
  if (!("deviceMemory" in navigator)) return undefined;
  return typeof navigator.deviceMemory === "number" ? navigator.deviceMemory : undefined;
}

function readStoredTier(): QualityTier | undefined {
  try {
    const raw = window.localStorage.getItem(TIER_STORAGE_KEY);
    if (!raw) return undefined;
    const [tierText, coresText, savedAtText] = raw.split(":");
    const cores = String(navigator.hardwareConcurrency || 4);
    if (coresText !== cores) return undefined;
    const savedAt = Number(savedAtText);
    if (!Number.isFinite(savedAt) || Date.now() - savedAt > TIER_STORAGE_TTL_MS) {
      window.localStorage.removeItem(TIER_STORAGE_KEY);
      return undefined;
    }
    if (tierText === "0") return 0;
    if (tierText === "1") return 1;
    if (tierText === "2") return 2;
  } catch {}
  return undefined;
}

function writeStoredTier(tier: QualityTier): void {
  try {
    const cores = navigator.hardwareConcurrency || 4;
    window.localStorage.setItem(TIER_STORAGE_KEY, `${tier}:${cores}:${Date.now()}`);
  } catch {}
}

function readInitialTier(): QualityTier {
  if (sessionTier !== undefined) return sessionTier;
  const stored = readStoredTier();
  if (stored !== undefined) {
    sessionTier = stored;
    return stored;
  }
  const cores = navigator.hardwareConcurrency || 4;
  const memory = readDeviceMemory();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pixels = window.innerWidth * window.innerHeight * dpr * dpr;
  if (cores <= 2 || (memory !== undefined && memory <= 2)) return 0;
  if (cores <= 4 || (memory !== undefined && memory <= 4) || pixels > 9_000_000) return 1;
  return 2;
}

function recordTier(tier: QualityTier): void {
  sessionTier = tier;
  writeStoredTier(tier);
}

function rippleModeFor(tier: QualityTier): RippleMode {
  if (tier === 0) return "none";
  return tier === 1 ? "single" : "chromatic";
}

function createFrameGovernor(initialTier: QualityTier) {
  let frameIndex = 0;
  let slowFrames = 0;
  let spikeFrames = 0;
  let downgraded = false;
  return (rawDelta: number): boolean => {
    frameIndex++;
    if (downgraded || frameIndex <= WARMUP_FRAMES) return false;
    if (rawDelta > SPIKE_FRAME_MS) {
      spikeFrames++;
      slowFrames++;
    } else if (rawDelta > SLOW_FRAME_MS) {
      slowFrames++;
      spikeFrames = 0;
    } else {
      slowFrames = 0;
      spikeFrames = 0;
    }
    if (spikeFrames >= 2 || slowFrames >= 3) {
      downgraded = true;
      const nextTier: QualityTier = initialTier === 2 ? 1 : 0;
      recordTier(nextTier);
      return true;
    }
    return false;
  };
}

function rippleMove(u: number): number {
  const crest = Math.exp(-u * u);
  const trough = Math.exp(-(((u + 2.6) / 1.4) ** 2));
  return 0.5 + (0.5 * (crest * PUSH - trough * PULL)) / PUSH;
}

function smoothstep(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function easeInOut(t: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * t);
}

function sweepAlpha(progress: number): number {
  return 0.8 * smoothstep(0, 0.12, progress);
}

const sweepImageCache = new Map<boolean, string>();

function sweepImage(down: boolean): string {
  const cached = sweepImageCache.get(down);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = SWEEP_IMAGE_SIZE;
  canvas.height = SWEEP_IMAGE_SIZE;
  const context = canvas.getContext("2d");
  if (!context) return "";
  const image = context.createImageData(SWEEP_IMAGE_SIZE, SWEEP_IMAGE_SIZE);
  const data = image.data;
  const span = SWEEP_BAND_HEIGHT;
  const aheadSpan = SWEEP_AHEAD_UNITS * CREST;
  for (let row = 0; row < SWEEP_IMAGE_SIZE; row++) {
    const v = (row + 0.5) / SWEEP_IMAGE_SIZE;
    const edgeFade = smoothstep(0, 0.05, v) * smoothstep(1, 0.95, v);
    const localY = v * span;
    for (let column = 0; column < SWEEP_IMAGE_SIZE; column++) {
      const xNorm = (column + 0.5) / SWEEP_IMAGE_SIZE;
      const across = xNorm - 0.5;
      const archFrac = (1 - Math.sqrt(1 - across * across)) / ARCH_DROP;
      const edgeFactor = (1 + (EDGE_GAIN - 1) * (2 * across) ** 2) / EDGE_GAIN;
      const frontY = down
        ? span - aheadSpan - SWEEP_ARCH_FRACTION * archFrac
        : aheadSpan + SWEEP_ARCH_FRACTION * archFrac;
      const u = (down ? localY - frontY : frontY - localY) / CREST;
      const move = (rippleMove(u) - 0.5) * edgeFactor * edgeFade;
      const pixel = (row * SWEEP_IMAGE_SIZE + column) * 4;
      data[pixel] = 128;
      data[pixel + 1] = Math.max(0, Math.min(255, Math.round(128 + move * 255)));
      data[pixel + 2] = 128;
      data[pixel + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const url = canvas.toDataURL("image/png");
  sweepImageCache.set(down, url);
  return url;
}

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
uniform vec2 u_resolution;
uniform float u_radius;
uniform float u_progress;
uniform float u_time;
uniform float u_down;
uniform float u_circle;
uniform vec2 u_origin;
uniform float u_spread;
uniform float u_alpha;
const float AHEAD = ${AHEAD.toFixed(3)};
const float BEHIND = ${BEHIND.toFixed(3)};

vec3 washColor(float t) {
  const float gain = 0.5 + 0.5 * cos(6.28318 * 0.18);
  return vec3(0.74, 0.72, 0.76) + gain * vec3(0.5, 0.52, 0.48) * cos(6.28318 * (t + vec3(0.92, 0.25, 0.58)));
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float t = u_time;
  float s;
  float around = 0.0;
  float cover = 0.0;
  if (u_circle > 0.5) {
    vec2 p = (gl_FragCoord.xy - u_origin) / u_resolution.y;
    float distanceFromOrigin = length(p);
    if (distanceFromOrigin > 1.14 * u_radius + 2.5 * AHEAD * u_spread ||
        distanceFromOrigin < 0.86 * u_radius - 2.5 * BEHIND * u_spread) {
      gl_FragColor = vec4(0.0);
      return;
    }
    float angle = atan(p.y, p.x);
    float ring = u_radius * (1.0 + 0.08 * sin(angle * 5.0 - t * 3.2) + 0.04 * sin(angle * 11.0 + t * 4.1)
      + 0.02 * sin(angle * 23.0 - t * 5.3));
    s = distanceFromOrigin - ring;
    around = 0.3 * smoothstep(0.05, 0.4, u_radius) * sin(angle * 3.0 + t * 1.5);
  } else {
    if (u_down > 0.5) uv.y = 1.0 - uv.y;
    float across = uv.x - 0.5;
    float edge = (u_radius - ${REVEAL_LAG.toFixed(3)}) * sqrt(1.0 - across * across);
    cover = 1.0 - smoothstep(0.0, ${REVEAL_SOFTNESS.toFixed(3)}, abs(uv.y - edge));
    float x = across + 0.05 * sin(uv.y * 6.0 + t * 2.5) + 0.02 * sin(uv.y * 13.0 - t * 3.6);
    float radius = u_radius * (1.0 + 0.08 * sin(uv.x * 7.0 - t * 3.2) + 0.04 * sin(uv.x * 15.0 + t * 4.1)
      + 0.02 * sin(uv.x * 29.0 - t * 5.3));
    float k = length(vec2(x, uv.y / max(radius, 0.001)));
    s = (k - 1.0) * u_radius;
    if (cover < 0.002 && (s > 2.6 * AHEAD * u_spread || s < -2.6 * BEHIND * u_spread)) {
      gl_FragColor = vec4(0.0);
      return;
    }
  }
  float reach = (s > 0.0 ? AHEAD : BEHIND) * u_spread;
  float alpha = mix(exp(-(s * s) / (reach * reach)) * u_alpha, 1.0, cover);
  if (alpha < 0.002) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec2 warp = uv + 0.08 * vec2(sin(uv.y * 5.0 + t * 1.7), sin(uv.x * 6.0 - t * 2.1));
  float hue = u_progress * 0.75 + s * 0.9 + around + 0.1 * sin(warp.x * 7.0 + warp.y * 4.0 + t * 2.0);
  vec3 color = clamp(washColor(hue), 0.0, 1.0);
  gl_FragColor = vec4(color * alpha, alpha);
}
`;

interface Band {
  canvas: HTMLCanvasElement;
  isLost(): boolean;
  configure(className: string, maxSide: number): void;
  setDown(down: boolean): void;
  setCircle(x: number, y: number, spread: number): void;
  clear(): void;
  draw(radius: number, progress: number, seconds: number, alpha: number): void;
  release(): void;
  destroy(): void;
}

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

function createBand(className: string, maxSide: number, onRelease: (band: Band) => void): Band | null {
  const canvas = document.createElement("canvas");
  canvas.className = className;
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) {
    hardwareWebglVerified = false;
    return null;
  }
  const fail = () => {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return null;
  };
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return fail();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return fail();
  hardwareWebglVerified = true;
  gl.useProgram(program);

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "a_position");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  const resolutionUniform = gl.getUniformLocation(program, "u_resolution");
  const radiusUniform = gl.getUniformLocation(program, "u_radius");
  const progressUniform = gl.getUniformLocation(program, "u_progress");
  const timeUniform = gl.getUniformLocation(program, "u_time");
  const downUniform = gl.getUniformLocation(program, "u_down");
  const circleUniform = gl.getUniformLocation(program, "u_circle");
  const originUniform = gl.getUniformLocation(program, "u_origin");
  const spreadUniform = gl.getUniformLocation(program, "u_spread");
  const alphaUniform = gl.getUniformLocation(program, "u_alpha");

  let ratio = 1;
  let circleMode = false;
  let downMode = false;
  let originX = 0;
  let originY = 0;
  let spreadValue = 1;

  const resize = (limit: number) => {
    const viewW = Math.max(1, window.innerWidth);
    const viewH = Math.max(1, window.innerHeight);
    ratio = Math.min(window.devicePixelRatio || 1, 1, limit / Math.max(viewW, viewH));
    const width = Math.max(1, Math.round(viewW * ratio));
    const height = Math.max(1, Math.round(viewH * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
      gl.uniform2f(resolutionUniform, width, height);
    }
  };

  gl.uniform1f(spreadUniform, 1);
  gl.clearColor(0, 0, 0, 0);
  resize(maxSide);

  const band: Band = {
    canvas,
    isLost: () => gl.isContextLost(),
    configure(nextClass, nextMaxSide) {
      canvas.className = nextClass;
      canvas.style.backdropFilter = "";
      circleMode = false;
      downMode = false;
      spreadValue = 1;
      gl.uniform1f(circleUniform, 0);
      gl.uniform1f(downUniform, 0);
      gl.uniform1f(spreadUniform, 1);
      resize(nextMaxSide);
    },
    setDown(down) {
      circleMode = false;
      downMode = down;
      gl.uniform1f(circleUniform, 0);
      gl.uniform1f(downUniform, down ? 1 : 0);
      gl.uniform1f(spreadUniform, 1);
      spreadValue = 1;
    },
    setCircle(x, y, spread) {
      circleMode = true;
      spreadValue = spread;
      originX = x * ratio;
      originY = (window.innerHeight - y) * ratio;
      gl.uniform1f(circleUniform, 1);
      gl.uniform2f(originUniform, originX, originY);
      gl.uniform1f(spreadUniform, spread);
    },
    clear() {
      gl.disable(gl.SCISSOR_TEST);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    draw(radius, progress, seconds, alpha) {
      gl.disable(gl.SCISSOR_TEST);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (alpha <= 0.001 && circleMode) return;
      const width = canvas.width;
      const height = canvas.height;
      let sx = 0;
      let sy = 0;
      let sw = width;
      let sh = height;
      if (circleMode) {
        const outer = (1.14 * radius + 2.6 * AHEAD * spreadValue) * height + 2;
        sx = Math.max(0, Math.floor(originX - outer));
        sy = Math.max(0, Math.floor(originY - outer));
        const sr = Math.min(width, Math.ceil(originX + outer));
        const st = Math.min(height, Math.ceil(originY + outer));
        sw = Math.max(0, sr - sx);
        sh = Math.max(0, st - sy);
      } else {
        const safeR = Math.max(radius, 0.001);
        const kMin = 1 - (2.65 * BEHIND) / safeR;
        const glowMin = kMin > 0.58 ? 0.86 * radius * Math.sqrt(kMin * kMin - 0.58 * 0.58) : 0;
        const coverMin = Math.max(0, (radius - REVEAL_LAG) * 0.86 - REVEAL_SOFTNESS);
        const wyMin = Math.max(0, Math.min(glowMin, coverMin));
        const coverMax = Math.max(0, radius - REVEAL_LAG + REVEAL_SOFTNESS);
        const wyMax = Math.min(1, Math.max(coverMax, 1.14 * radius + 2.65 * AHEAD * 1.14));
        const yLow = downMode ? 1 - wyMax : wyMin;
        const yHigh = downMode ? 1 - wyMin : wyMax;
        sy = Math.max(0, Math.floor(yLow * height) - 1);
        const st = Math.min(height, Math.ceil(yHigh * height) + 1);
        sh = Math.max(0, st - sy);
      }
      if (sw === 0 || sh === 0) return;
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(sx, sy, sw, sh);
      gl.uniform1f(radiusUniform, radius);
      gl.uniform1f(alphaUniform, alpha);
      gl.uniform1f(progressUniform, progress);
      gl.uniform1f(timeUniform, seconds);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.SCISSOR_TEST);
    },
    release() {
      canvas.remove();
      canvas.style.backdropFilter = "";
      onRelease(band);
    },
    destroy() {
      canvas.remove();
      canvas.style.backdropFilter = "";
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
  return band;
}

let pooledBand: Band | null = null;
let pooledBandInUse = false;
let pooledBandIdleTimer = 0;

function clearPoolIdleTimer(): void {
  if (pooledBandIdleTimer) {
    window.clearTimeout(pooledBandIdleTimer);
    pooledBandIdleTimer = 0;
  }
}

function schedulePoolCleanup(): void {
  clearPoolIdleTimer();
  pooledBandIdleTimer = window.setTimeout(() => {
    pooledBandIdleTimer = 0;
    if (!pooledBandInUse && pooledBand) {
      pooledBand.destroy();
      pooledBand = null;
    }
  }, BAND_IDLE_MS);
}

function releaseBand(band: Band): void {
  if (band === pooledBand) {
    pooledBandInUse = false;
    if (band.isLost()) {
      pooledBand = null;
      hardwareWebglVerified = false;
      clearPoolIdleTimer();
    } else {
      band.clear();
      schedulePoolCleanup();
    }
    return;
  }
  band.destroy();
}

function acquireBand(className: string, maxSide: number): Band | null {
  clearPoolIdleTimer();
  if (pooledBand && !pooledBandInUse) {
    if (!pooledBand.isLost()) {
      pooledBandInUse = true;
      pooledBand.configure(className, maxSide);
      return pooledBand;
    }
    pooledBand = null;
    hardwareWebglVerified = false;
  }
  if (!pooledBand) {
    const fresh = createBand(className, maxSide, releaseBand);
    if (!fresh) return null;
    pooledBand = fresh;
    pooledBandInUse = true;
    return fresh;
  }
  return createBand(className, maxSide, releaseBand);
}

function canUseHardwareGpu(): boolean {
  if (pooledBand && !pooledBand.isLost()) return true;
  if (hardwareWebglVerified) return true;
  const probe = document.createElement("canvas");
  probe.width = 1;
  probe.height = 1;
  const gl = probe.getContext("webgl", {
    alpha: false,
    depth: false,
    stencil: false,
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return false;
  hardwareWebglVerified = true;
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return true;
}

function warmBand(maxSide: number): void {
  if (pooledBand && !pooledBand.isLost()) {
    if (!pooledBandInUse) schedulePoolCleanup();
    return;
  }
  if (pooledBandInUse) return;
  const fresh = createBand("theme-sweep-beam", maxSide, releaseBand);
  if (!fresh) return;
  fresh.setCircle(0, 0, BEAM_SPREAD);
  fresh.draw(0.001, 0, 0, 0);
  pooledBand = fresh;
  schedulePoolCleanup();
}

function sweepNewCurvedClip(radius: number, down: boolean): Keyframe {
  const edge = Math.max(0, radius - REVEAL_LAG);
  return { clipPath: `ellipse(100% ${(edge * 100).toFixed(2)}% at 50% ${down ? "0%" : "100%"})` };
}

function sweepOldCurvedClip(radius: number, down: boolean): Keyframe {
  const edge = Math.max(0, radius - REVEAL_LAG);
  const points: string[] = [];
  if (down) {
    for (let i = 0; i <= OLD_CLIP_SEGMENTS; i++) {
      const x = i / OLD_CLIP_SEGMENTS;
      const across = x - 0.5;
      const y = Math.min(100, Math.max(0, edge * Math.sqrt(1 - across * across) * 100));
      points.push(`${(x * 100).toFixed(2)}% ${y.toFixed(2)}%`);
    }
    points.push("100% 100%", "0% 100%");
  } else {
    points.push("0% 0%", "100% 0%");
    for (let i = OLD_CLIP_SEGMENTS; i >= 0; i--) {
      const x = i / OLD_CLIP_SEGMENTS;
      const across = x - 0.5;
      const y = Math.min(100, Math.max(0, (1 - edge * Math.sqrt(1 - across * across)) * 100));
      points.push(`${(x * 100).toFixed(2)}% ${y.toFixed(2)}%`);
    }
  }
  return { clipPath: `polygon(${points.join(",")})` };
}

function buildCurvedClipKeyframes(down: boolean, previous: boolean): Keyframe[] {
  const frames: Keyframe[] = [];
  for (let i = 0; i <= CLIP_STEPS; i++) {
    const progress = i / CLIP_STEPS;
    const radius = Math.max(0.001, END_RADIUS * easeInOut(progress));
    const frame = previous ? sweepOldCurvedClip(radius, down) : sweepNewCurvedClip(radius, down);
    frames.push({ ...frame, offset: progress });
  }
  return frames;
}

function tier0CenterVh(progress: number, down: boolean): number {
  const eased = easeInOut(progress);
  const travel = 100 + 2 * CSS_BAND_HALF_VH;
  return down ? -CSS_BAND_HALF_VH + travel * eased : 100 + CSS_BAND_HALF_VH - travel * eased;
}

function buildTier0ClipKeyframes(down: boolean, previous: boolean): Keyframe[] {
  const frames: Keyframe[] = [];
  for (let i = 0; i <= CLIP_STEPS; i++) {
    const progress = i / CLIP_STEPS;
    const centerVh = tier0CenterVh(progress, down);
    const revealedPct = Math.min(100, Math.max(0, down ? centerVh : 100 - centerVh));
    const remainPct = Math.max(0, 100 - revealedPct);
    const clipPath = down
      ? previous
        ? `inset(${revealedPct.toFixed(2)}% 0% 0% 0%)`
        : `inset(0% 0% ${remainPct.toFixed(2)}% 0%)`
      : previous
        ? `inset(0% 0% ${revealedPct.toFixed(2)}% 0%)`
        : `inset(${remainPct.toFixed(2)}% 0% 0% 0%)`;
    frames.push({ clipPath, offset: progress });
  }
  return frames;
}

function buildTier0BandKeyframes(down: boolean): Keyframe[] {
  const frames: Keyframe[] = [];
  for (let i = 0; i <= CLIP_STEPS; i++) {
    const progress = i / CLIP_STEPS;
    const topVh = tier0CenterVh(progress, down) - CSS_BAND_HALF_VH;
    const opacity = smoothstep(0, 0.08, progress) * (1 - smoothstep(0.92, 1, progress));
    frames.push({
      transform: `translate3d(0, ${topVh.toFixed(2)}vh, 0)`,
      opacity: opacity.toFixed(3),
      offset: progress,
    });
  }
  return frames;
}

interface Ripple {
  element: SVGSVGElement;
  setDown(down: boolean): void;
  draw(radius: number, progress: number, gain: number): void;
}

function svgElement<K extends keyof SVGElementTagNameMap>(name: K, attributes: Record<string, string>) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function colorMatrix(input: string, values: string, result: string) {
  return svgElement("feColorMatrix", { in: input, type: "matrix", values, result });
}

function splitChannels(red: string, green: string, blue: string, result: string, mask = "SourceGraphic") {
  const sum = (input: string, other: string, sumResult: string) =>
    svgElement("feComposite", { in: input, in2: other, operator: "arithmetic", k2: "1", k3: "1", result: sumResult });
  return [
    colorMatrix(red, "1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1", `${result}Red`),
    colorMatrix(green, "0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 1", `${result}Green`),
    colorMatrix(blue, "0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 0 1", `${result}Blue`),
    sum(`${result}Red`, `${result}Green`, `${result}RedGreen`),
    sum(`${result}RedGreen`, `${result}Blue`, `${result}Opaque`),
    svgElement("feComposite", { in: `${result}Opaque`, in2: mask, operator: "in", result }),
  ];
}

function channelHalves(move: number): [number, number, number] {
  return [Math.round(move * (1 + CHANNEL_SPREAD)), Math.round(move), Math.round(move * (1 - CHANNEL_SPREAD))];
}

function createRipple(mode: Exclude<RippleMode, "none">): Ripple {
  const element = svgElement("svg", { class: "theme-sweep-ripple", "aria-hidden": "true", width: "0", height: "0" });
  const filter = svgElement("filter", {
    id: RIPPLE_ID,
    x: "0",
    y: "0",
    width: "100%",
    height: "100%",
    "color-interpolation-filters": "sRGB",
  });
  const neutral = svgElement("feFlood", { "flood-color": "rgb(128, 128, 128)", result: "neutral" });
  const map = svgElement("feImage", {
    preserveAspectRatio: "none",
    x: "0",
    y: "0",
    width: String(window.innerWidth),
    height: String(Math.round(SWEEP_BAND_HEIGHT * window.innerHeight)),
    result: "band",
  });
  const field = svgElement("feMerge", { result: "map" });
  field.append(svgElement("feMergeNode", { in: "neutral" }), svgElement("feMergeNode", { in: "band" }));
  let ahead = -1;
  let lastWidth = window.innerWidth;
  let lastHeight = window.innerHeight;

  const moves: SVGElement[] = [];
  if (mode === "chromatic") {
    for (const result of ["red", "green", "blue"]) {
      moves.push(
        svgElement("feDisplacementMap", {
          in: "SourceGraphic",
          in2: "map",
          xChannelSelector: "R",
          yChannelSelector: "G",
          scale: "0",
          result,
        }),
      );
    }
    const split = splitChannels("red", "green", "blue", "split", "red");
    const page = svgElement("feComposite", { in: "split", in2: "SourceGraphic", operator: "atop" });
    filter.append(neutral, map, field, ...moves, ...split, page);
  } else {
    const moved = svgElement("feDisplacementMap", {
      in: "SourceGraphic",
      in2: "map",
      xChannelSelector: "R",
      yChannelSelector: "G",
      scale: "0",
      result: "moved",
    });
    moves.push(moved);
    const page = svgElement("feComposite", { in: "moved", in2: "SourceGraphic", operator: "atop" });
    filter.append(neutral, map, field, moved, page);
  }
  element.append(filter);

  return {
    element,
    setDown(down) {
      ahead = down ? 1 : -1;
      map.setAttribute("href", sweepImage(down));
    },
    draw(radius, progress, gain) {
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (width !== lastWidth || height !== lastHeight) {
        lastWidth = width;
        lastHeight = height;
        map.setAttribute("width", String(width));
        map.setAttribute("height", String(Math.round(SWEEP_BAND_HEIGHT * height)));
      }
      const strength = Math.sin(Math.PI * Math.min(1, progress)) * gain;
      const front = ahead > 0 ? height * radius : height * (1 - radius);
      const bandHeight = SWEEP_BAND_HEIGHT * height;
      const aheadPx = SWEEP_AHEAD_UNITS * CREST * height;
      const mapTop = ahead > 0 ? front - (bandHeight - aheadPx) : front - aheadPx;
      map.setAttribute("y", mapTop.toFixed(1));

      if (mode === "chromatic") {
        const halves = channelHalves(-ahead * PUSH * EDGE_GAIN * strength);
        for (const [index, move] of moves.entries()) {
          move.setAttribute("scale", String(2 * (halves[index] ?? 0)));
        }
      } else {
        const scale = Math.round(-ahead * 2 * PUSH * EDGE_GAIN * strength);
        moves[0]?.setAttribute("scale", String(scale));
      }
    },
  };
}

function canAnimate(): boolean {
  return document.visibilityState === "visible" && !prefersReducedMotion();
}

let stopCurrent: (() => void) | undefined;

export type SweepPhase = "held" | "wave";

interface SweepHold {
  type: string;
  ready: () => boolean;
  limitMs: number;
  onPhase: (phase: SweepPhase | null) => void;
}

export function sweepTheme(apply: () => void, durationMs = SWEEP_MS, hold?: SweepHold): () => void {
  stopCurrent?.();
  if (typeof document.startViewTransition !== "function" || !canAnimate()) {
    apply();
    return () => undefined;
  }
  const tier = readInitialTier();
  let band: Band | null = null;
  let cssBand: HTMLDivElement | null = null;
  if (tier === 0) {
    if (!canUseHardwareGpu()) {
      apply();
      return () => undefined;
    }
    cssBand = document.createElement("div");
    cssBand.className = "theme-sweep-band";
    cssBand.setAttribute("aria-hidden", "true");
  } else {
    band = acquireBand("theme-sweep-canvas", TIER_MAX_SIDE[tier]);
    if (!band) {
      apply();
      return () => undefined;
    }
  }
  const mode = rippleModeFor(tier);
  const ripple = mode === "none" ? null : createRipple(mode);

  const root = document.documentElement;
  let frame = 0;
  let stopped = false;
  let transition: ViewTransition | undefined;
  const clips: Animation[] = [];
  const before = root.dataset.openbotColorScheme;
  let down = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    transition?.skipTransition();
    cancelAnimationFrame(frame);
    for (const clip of clips) clip.cancel();
    band?.release();
    cssBand?.remove();
    ripple?.element.remove();
    if (stopCurrent === stop) stopCurrent = undefined;
    hold?.onPhase(null);
  };
  stopCurrent = stop;
  hold?.onPhase("held");
  const radiusAt = (progress: number) => Math.max(0.001, END_RADIUS * easeInOut(progress));
  const waveDurationMs = cssBand ? Math.round(durationMs * TIER0_DURATION_SCALE) : durationMs;

  const initialTypes = hold ? [SWEEP_TYPE, HELD_TYPE, hold.type] : [SWEEP_TYPE];
  transition = document.startViewTransition({
    types: initialTypes,
    update: () => {
      apply();
      if (stopped) return;
      down = before === "dark" && root.dataset.openbotColorScheme === "light";
      band?.setDown(down);
      ripple?.setDown(down);
      band?.clear();
      if (ripple) document.body.append(ripple.element);
      if (band) document.body.append(band.canvas);
      else if (cssBand) document.body.append(cssBand);
    },
  });
  void transition.ready
    .then(() => {
      if (stopped) return;
      const createClip = (previous: boolean) => {
        const keyframes = cssBand ? buildTier0ClipKeyframes(down, previous) : buildCurvedClipKeyframes(down, previous);
        const animation = root.animate(keyframes, {
          duration: waveDurationMs,
          fill: "forwards",
          pseudoElement: previous ? "::view-transition-old(root)" : "::view-transition-new(root)",
        });
        animation.pause();
        animation.currentTime = 0;
        clips.push(animation);
        return animation;
      };
      createClip(false);
      if (root.hasAttribute("data-openbot-window-glass")) createClip(true);

      if (cssBand) {
        const bandAnimation = root.animate(buildTier0BandKeyframes(down), {
          duration: waveDurationMs,
          fill: "forwards",
          pseudoElement: "::view-transition-group(theme-sweep)",
        });
        bandAnimation.pause();
        bandAnimation.currentTime = 0;
        clips.push(bandAnimation);
      }

      let elapsed = 0;
      let lastFrame = performance.now();
      let startedAt = lastFrame;
      let rippleActive = ripple !== null;
      let rippleFadeStart: number | null = null;
      const checkPerformance = createFrameGovernor(tier);

      const enableRipple = () => {
        if (rippleActive) transition?.types?.add(RIPPLE_TYPE);
      };

      const disableRipple = () => {
        if (!rippleActive) return;
        rippleActive = false;
        transition?.types?.delete(RIPPLE_TYPE);
      };

      const sweep = (now: number) => {
        if (stopped) return;
        const rawDelta = Math.max(0, now - lastFrame);
        elapsed += Math.min(LONGEST_STEP_MS, rawDelta);
        lastFrame = now;
        const late = now - startedAt > waveDurationMs * LONGEST_SWEEP;
        const progress = late ? 1 : Math.min(1, elapsed / waveDurationMs);
        const radius = radiusAt(progress);

        if (rippleActive && rippleFadeStart === null && checkPerformance(rawDelta)) {
          if (rawDelta > SEVERE_FRAME_MS) disableRipple();
          else rippleFadeStart = now;
        }

        const timeMs = progress * waveDurationMs;
        for (const clip of clips) clip.currentTime = timeMs;
        band?.draw(radius, progress, elapsed / 1000, sweepAlpha(progress));
        if (rippleActive && ripple) {
          let gain = 1;
          if (rippleFadeStart !== null) {
            gain = Math.max(0, 1 - (now - rippleFadeStart) / RIPPLE_FADE_MS);
            if (gain <= 0.01) disableRipple();
          }
          if (rippleActive) ripple.draw(radius, progress, gain);
        }
        if (progress < 1) {
          frame = requestAnimationFrame(sweep);
          return;
        }
        disableRipple();
        for (const clip of clips) clip.finish();
      };

      const launchWave = (now: number) => {
        startedAt = now;
        lastFrame = now;
        if (cssBand) {
          for (const clip of clips) {
            clip.currentTime = 0;
            clip.play();
          }
          return;
        }
        enableRipple();
        sweep(now);
      };

      if (!hold) {
        launchWave(lastFrame);
        return;
      }
      let calmFrames = 0;
      const wait = (now: number) => {
        if (stopped) return;
        calmFrames = hold.ready() && now - lastFrame < CALM_FRAME_MS ? calmFrames + 1 : 0;
        lastFrame = now;
        if (calmFrames < CALM_FRAMES && now - startedAt < hold.limitMs) {
          frame = requestAnimationFrame(wait);
          return;
        }
        transition?.types?.delete(HELD_TYPE);
        hold.onPhase("wave");
        launchWave(now);
      };
      frame = requestAnimationFrame(wait);
    })
    .catch(stop);
  void transition.finished.finally(stop);
  return stop;
}

const RING_RIPPLE_ID = "theme-sweep-ring-ripple";
const RING_CREST = 0.12;
const RING_PUSH = 44;
const RING_IMAGE = 128;
const RING_AHEAD = 2.5;
const RING_BEHIND = 5.75;
const RING_FADE_START = 0.03;

type RingDirection = "in" | "out";

function ringReach(direction: RingDirection): number {
  return 1 + (direction === "out" ? RING_AHEAD : RING_BEHIND) * RING_CREST;
}

const ringImageCache = new Map<RingDirection, string>();

function ringImage(direction: RingDirection): string {
  const cached = ringImageCache.get(direction);
  if (cached) return cached;
  const reach = ringReach(direction);
  const canvas = document.createElement("canvas");
  canvas.width = RING_IMAGE;
  canvas.height = RING_IMAGE;
  const context = canvas.getContext("2d");
  if (!context) return "";
  const half = RING_IMAGE / 2;
  const image = context.createImageData(RING_IMAGE, RING_IMAGE);
  const data = image.data;
  for (let row = 0; row < RING_IMAGE; row++) {
    for (let column = 0; column < RING_IMAGE; column++) {
      const dx = (column + 0.5 - half) / half;
      const dy = (row + 0.5 - half) / half;
      const radius = Math.hypot(dx, dy) * reach;
      const u = (direction === "out" ? radius - 1 : 1 - radius) / RING_CREST;
      const move = radius > reach ? 0 : rippleMove(u) - 0.5;
      const pixel = (row * RING_IMAGE + column) * 4;
      data[pixel] = Math.round((0.5 + move * dx) * 255);
      data[pixel + 1] = Math.round((0.5 + move * dy) * 255);
      data[pixel + 2] = 128;
      data[pixel + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const url = canvas.toDataURL("image/png");
  ringImageCache.set(direction, url);
  return url;
}

interface RingRipple {
  element: SVGSVGElement;
  draw(radius: number, progress: number, gain: number): void;
}

function createRingRipple(
  direction: RingDirection,
  x: number,
  y: number,
  mode: Exclude<RippleMode, "none">,
): RingRipple {
  const element = svgElement("svg", { class: "theme-sweep-ripple", "aria-hidden": "true", width: "0", height: "0" });
  const filter = svgElement("filter", {
    id: RING_RIPPLE_ID,
    x: "0",
    y: "0",
    width: "100%",
    height: "100%",
    "color-interpolation-filters": "sRGB",
  });
  const neutral = svgElement("feFlood", { "flood-color": "rgb(128, 128, 128)", result: "neutral" });
  const map = svgElement("feImage", { href: ringImage(direction), preserveAspectRatio: "none", result: "ring" });
  const field = svgElement("feMerge", { result: "map" });
  field.append(svgElement("feMergeNode", { in: "neutral" }), svgElement("feMergeNode", { in: "ring" }));
  const moves: SVGElement[] = [];
  if (mode === "chromatic") {
    for (const result of ["red", "green", "blue"]) {
      moves.push(
        svgElement("feDisplacementMap", {
          in: "SourceGraphic",
          in2: "map",
          xChannelSelector: "R",
          yChannelSelector: "G",
          scale: "0",
          result,
        }),
      );
    }
    const split = splitChannels("red", "green", "blue", "split", "red");
    const page = svgElement("feComposite", { in: "split", in2: "SourceGraphic", operator: "atop" });
    filter.append(neutral, map, field, ...moves, ...split, page);
  } else {
    const moved = svgElement("feDisplacementMap", {
      in: "SourceGraphic",
      in2: "map",
      xChannelSelector: "R",
      yChannelSelector: "G",
      scale: "0",
      result: "moved",
    });
    moves.push(moved);
    const page = svgElement("feComposite", { in: "moved", in2: "SourceGraphic", operator: "atop" });
    filter.append(neutral, map, field, moved, page);
  }
  element.append(filter);
  const sign = direction === "out" ? -1 : 1;
  const reach = ringReach(direction);
  return {
    element,
    draw(radius, progress, gain) {
      const strength = Math.sin(Math.PI * progress) * smoothstep(RING_FADE_START, 0.09, radius) * gain;
      const box = Math.max(1, radius * window.innerHeight * reach);
      map.setAttribute("x", (x - box).toFixed(1));
      map.setAttribute("y", (y - box).toFixed(1));
      map.setAttribute("width", (2 * box).toFixed(1));
      map.setAttribute("height", (2 * box).toFixed(1));
      if (mode === "chromatic") {
        const halves = channelHalves(sign * RING_PUSH * reach * strength);
        for (const [index, move] of moves.entries()) {
          move.setAttribute("scale", String(2 * (halves[index] ?? 0)));
        }
      } else {
        const scale = Math.round(sign * 2 * RING_PUSH * reach * strength);
        moves[0]?.setAttribute("scale", String(scale));
      }
    },
  };
}

const BEAM_MS = 1400;
const BEAM_DEADLINE_MS = BEAM_MS * 2;
const BEAM_SPREAD = 0.55;
const BEAM_ALPHA = 0.7;

export function prepareBeam(button: HTMLButtonElement, direction: RingDirection) {
  const prepare = () => {
    if (!canAnimate()) return;
    const tier = readInitialTier();
    if (tier > 0) ringImage(direction);
    warmBand(TIER_MAX_SIDE[tier]);
  };
  const idle = window.requestIdleCallback?.(() => {
    if (!canAnimate()) return;
    const tier = readInitialTier();
    if (tier > 0) ringImage(direction);
    else canUseHardwareGpu();
    if (button.matches(":hover, :focus")) warmBand(TIER_MAX_SIDE[tier]);
  });
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  button.addEventListener("pointerenter", prepare, options);
  button.addEventListener("focus", prepare, options);
  return () => {
    if (idle !== undefined) window.cancelIdleCallback(idle);
    listeners.abort();
  };
}

let stopBeam: (() => void) | undefined;

export function beam(element: Element, direction: RingDirection): Promise<void> | null {
  stopBeam?.();
  if (!canAnimate()) return null;
  const tier = readInitialTier();
  const band = acquireBand("theme-sweep-beam", TIER_MAX_SIDE[tier]);
  if (!band) return null;
  const rect = element.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const corner = Math.max(
    Math.hypot(x, y),
    Math.hypot(width - x, y),
    Math.hypot(x, height - y),
    Math.hypot(width - x, height - y),
  );
  const endRadius = (corner / height + 2 * BEHIND * BEAM_SPREAD) / 0.86;
  band.setCircle(x, y, BEAM_SPREAD);
  const mode = rippleModeFor(tier);
  const ripple = mode === "none" ? null : createRingRipple(direction, x, y, mode);
  const glass = document.documentElement.hasAttribute("data-openbot-window-glass");
  const body = document.body.style;
  const previousFilter = [body.getPropertyValue("filter"), body.getPropertyPriority("filter")] as const;
  let rippleAttached = ripple !== null;
  let rippleFadeStart: number | null = null;
  const checkPerformance = createFrameGovernor(tier);

  const detachRipple = () => {
    if (!rippleAttached) return;
    rippleAttached = false;
    if (glass) body.setProperty("filter", ...previousFilter);
    else band.canvas.style.backdropFilter = "";
    ripple?.element.remove();
  };

  let frame = 0;
  let end = () => {};
  const ended = new Promise<void>((resolve) => {
    end = resolve;
  });
  let deadline = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(deadline);
    detachRipple();
    band.release();
    if (stopBeam === stop) stopBeam = undefined;
    end();
  };
  stopBeam = stop;
  let start: number | undefined;
  let lastFrame = performance.now();
  const tick = (now: number) => {
    start ??= now;
    const rawDelta = Math.max(0, now - lastFrame);
    lastFrame = now;
    if (rippleAttached && rippleFadeStart === null && checkPerformance(rawDelta)) {
      if (rawDelta > SEVERE_FRAME_MS) detachRipple();
      else rippleFadeStart = now;
    }

    const elapsed = Math.max(0, now - start);
    const progress = Math.min(1, elapsed / BEAM_MS);
    const forward = direction === "out" ? progress : 1 - progress;
    const reach = easeInOut(forward);
    const radius = Math.max(0.001, endRadius * reach);
    const alpha = BEAM_ALPHA * smoothstep(RING_FADE_START, 0.18, radius) * (1 - smoothstep(0.75, 1, forward));
    band.draw(radius, progress, elapsed / 1000, alpha);
    if (rippleAttached && ripple) {
      let gain = 1;
      if (rippleFadeStart !== null) {
        gain = Math.max(0, 1 - (now - rippleFadeStart) / RIPPLE_FADE_MS);
        if (gain <= 0.01) detachRipple();
      }
      if (rippleAttached) ripple.draw(radius, progress, gain);
    }
    if (progress < 1) frame = requestAnimationFrame(tick);
    else stop();
  };
  if (ripple) {
    const filter = `url("#${RING_RIPPLE_ID}")`;
    if (glass) body.setProperty("filter", filter);
    else band.canvas.style.backdropFilter = filter;
    document.documentElement.append(ripple.element, band.canvas);
  } else {
    document.documentElement.append(band.canvas);
  }
  frame = requestAnimationFrame(tick);
  deadline = window.setTimeout(stop, BEAM_DEADLINE_MS);
  return ended;
}
