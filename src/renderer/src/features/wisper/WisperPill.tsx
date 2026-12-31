import type { WisperOverlayStyle } from "@openbot/contracts/ipc";
import { documentDrawsOnCpu } from "@openbot/ui/document-rendering";
import { useText } from "@openbot/ui/text";
import { clamp, prefersReducedMotion } from "@openbot/ui/utils";
import { createEffect, onSettled } from "solid-js";

export type WisperPillPhase = "idle" | "recording" | "transcribing" | "done" | "error";
export type WisperDoneStyle = "normal" | "fast" | "heartbeat" | "matrix";

const WISPER_BAR_COUNT = 21;

const HISTORY_COUNT = WISPER_BAR_COUNT + 1;
const PUSH_INTERVAL_S = 0.06;
const IDLE_FRAME_MS = 33;
const COLOR_REFRESH_MS = 500;
const COLOR_TRANSITION_MS = 350;

function seedRecordingHistory(target: Float32Array): void {
  for (let index = 0; index < target.length; index += 1) {
    target[index] = 0.14 + 0.06 * Math.sin(index * 0.55);
  }
}

export interface WisperBarSampler {
  level: number;
  bands?: Float32Array | undefined;
}

export interface WisperPillHandle {
  sample: (sampler: WisperBarSampler) => void;
  setActive: (active: boolean) => void;
}

function peakBand(bands: Float32Array | undefined, fallback: number): number {
  if (!bands || bands.length === 0) return fallback;
  let peak = 0;
  let sum = 0;
  for (let index = 0; index < bands.length; index += 1) {
    const value = bands[index] ?? 0;
    if (value > peak) peak = value;
    sum += value;
  }
  return peak * 0.65 + (sum / bands.length) * 0.35;
}

export function WisperPill(props: {
  phase: WisperPillPhase;
  overlayStyle: WisperOverlayStyle;
  elapsedSeconds: number;
  wpm: number;
  doneStyle?: WisperDoneStyle | undefined;
  barrelRoll?: boolean | undefined;
  errorText?: string | undefined;
  preview?: boolean | undefined;
  ref?: ((element: HTMLDivElement) => void) | undefined;
  onHandle?: ((handle: WisperPillHandle) => void) | undefined;
}) {
  const { t, format } = useText();
  let canvas: HTMLCanvasElement | undefined;
  const history = new Float32Array(HISTORY_COUNT);
  const displayed = new Float32Array(HISTORY_COUNT);
  let liveEnergy = 0;
  let runningPeak = 0.55;
  let peakSincePush = 0;
  let sincePush = 0;
  let wavePhase = 0;
  let transcribingTime = 0;
  let doneTime = 0;
  let currentLevel = 0;
  let currentBands: Float32Array | undefined;
  let activePhase: WisperPillPhase = "idle";
  let activeDoneStyle: WisperDoneStyle = "normal";
  let waveFrame: number | undefined;
  let lastWaveTime = 0;
  let lastIdleDraw = 0;
  let cachedColor = "";
  let colorReadAt = 0;
  let colorTransitionUntil = 0;
  let cachedCtx: CanvasRenderingContext2D | null = null;
  let cachedCanvas: HTMLCanvasElement | undefined;

  createEffect(
    () => ({ phase: props.phase, doneStyle: props.doneStyle ?? "normal" }),
    ({ phase: next, doneStyle }) => {
      activeDoneStyle = doneStyle;
      const prev = activePhase;
      activePhase = next;
      cachedColor = "";
      colorTransitionUntil = performance.now() + COLOR_TRANSITION_MS;
      if (next === "recording" && prev !== "recording") {
        seedRecordingHistory(history);
        displayed.set(history);
        liveEnergy = 0;
        runningPeak = 0.55;
        peakSincePush = 0;
        sincePush = 0;
      } else if (next === "transcribing" && prev !== "transcribing") {
        transcribingTime = 0;
      } else if (next === "done" && prev !== "done") {
        doneTime = 0;
      }
    },
  );

  const timerValue = () => format.number(props.elapsedSeconds, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const wpmValue = () => format.number(Math.round(props.wpm));
  const statusText = () => {
    if (props.phase === "error") return props.errorText ?? "";
    if (props.phase === "transcribing") return t("composer.voice.transcribing");
    if (props.phase === "recording") return t("composer.voice.recording");
    return "";
  };

  function drawBars(dt: number): void {
    const element = canvas;
    if (!element) return;
    const cssWidth = element.clientWidth;
    const cssHeight = element.clientHeight;
    if (cssWidth <= 0 || cssHeight <= 0) return;

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const pixelWidth = Math.max(1, Math.round(cssWidth * dpr));
    const pixelHeight = Math.max(1, Math.round(cssHeight * dpr));
    if (element.width !== pixelWidth || element.height !== pixelHeight) {
      element.width = pixelWidth;
      element.height = pixelHeight;
    }

    if (cachedCanvas !== element) {
      cachedCanvas = element;
      cachedCtx = element.getContext("2d");
      cachedColor = "";
    }
    const ctx = cachedCtx;
    if (!ctx) return;

    const reduced = prefersReducedMotion();
    wavePhase += dt * (activePhase === "idle" ? 2.1 : activePhase === "done" ? 4.2 : 6.4);

    if (activePhase === "recording") {
      const rawEnergy = clamp(currentLevel * 0.62 + peakBand(currentBands, currentLevel) * 0.38, 0, 1);
      const peakRise = 1 - Math.exp(-dt * 8);
      const peakFall = 1 - Math.exp(-dt * 0.45);
      const peakTarget = clamp(rawEnergy * 1.15, 0.38, 1);
      runningPeak += (peakTarget - runningPeak) * (peakTarget > runningPeak ? peakRise : peakFall);
      const normalized = rawEnergy / Math.max(0.38, runningPeak);
      const shaped = clamp((normalized / (1 + 0.55 * normalized)) * 1.25, 0, 1);
      const attack = 1 - Math.exp(-dt * 28);
      const release = 1 - Math.exp(-dt * 12);
      liveEnergy += (shaped - liveEnergy) * (shaped > liveEnergy ? attack : release);
      if (liveEnergy > peakSincePush) peakSincePush = liveEnergy;

      if (!reduced) {
        sincePush += dt;
        while (sincePush >= PUSH_INTERVAL_S) {
          sincePush -= PUSH_INTERVAL_S;
          history.copyWithin(0, 1);
          const breath = 0.14 + 0.07 * Math.sin(wavePhase * 0.9);
          history[HISTORY_COUNT - 1] = clamp(breath + peakSincePush * 0.84, 0, 0.96);
          peakSincePush = liveEnergy * 0.65;
        }
      } else {
        history.fill(clamp(0.12 + liveEnergy * 0.68, 0, 0.9));
      }
    } else if (activePhase === "transcribing") {
      transcribingTime += dt;
    } else if (activePhase === "done") {
      transcribingTime += dt;
      doneTime += dt;
    }

    ctx.clearRect(0, 0, pixelWidth, pixelHeight);
    const now = performance.now();
    if (!cachedColor || now < colorTransitionUntil || now - colorReadAt >= COLOR_REFRESH_MS) {
      cachedColor = getComputedStyle(element).color;
      colorReadAt = now;
    }
    const barColor = cachedColor;
    ctx.fillStyle = barColor;
    const drawShadow = !documentDrawsOnCpu();

    const barWidth = Math.max(2, Math.round((activePhase === "idle" ? 2.75 : 2.5) * dpr));
    const radius = barWidth / 2;
    const minHeight = barWidth;
    const maxHeight = Math.max(minHeight, pixelHeight - Math.round(2 * dpr));
    const padX = Math.round(barWidth / 2);
    const usableW = Math.max(1, pixelWidth - barWidth - padX * 2);
    const stepX = usableW / Math.max(1, WISPER_BAR_COUNT - 1);
    const scrollFrac = !reduced ? clamp(sincePush / PUSH_INTERVAL_S, 0, 1) : 0;
    const shiftX = activePhase === "idle" ? 0 : scrollFrac * stepX;
    const sweepPos = (transcribingTime * 1.45) % 1.28;
    const smoothRate = 1 - Math.exp(-dt * 14);
    const doneStyle = activeDoneStyle;

    const endIndex = activePhase === "idle" ? WISPER_BAR_COUNT : HISTORY_COUNT;
    for (let i = 0; i < endIndex; i += 1) {
      const xPos = padX + i * stepX - shiftX;
      if (xPos < padX - barWidth || xPos > padX + usableW + barWidth) continue;
      const u = clamp((xPos - padX) / usableW, 0, 1);
      const leftEdge = clamp((xPos - (padX - stepX * 0.35)) / (usableW * 0.24), 0, 1);
      const rightEdge =
        activePhase === "recording" ? clamp((padX + usableW + stepX * 0.35 - xPos) / (stepX * 0.9), 0, 1) : 1;

      let target = 0;
      let alpha = 0.45;

      if (activePhase === "idle") {
        const crest = reduced ? 0.58 : 0.5 + 0.5 * Math.sin(wavePhase - u * 5.8);
        const ripple = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(wavePhase * 1.4 + u * 2.6);
        const curve = crest * 0.78 + ripple * 0.22;
        const envelope = 0.42 + 0.58 * Math.sin(u * Math.PI);
        target = clamp((0.18 + 0.82 * curve ** 1.35) * envelope, 0.16, 0.96);
        alpha = clamp(0.45 + Math.sin(u * Math.PI) * 0.25 + target * 0.32, 0.42, 0.96);
      } else if (activePhase === "recording") {
        const isLeading = i === HISTORY_COUNT - 1;
        const sample = isLeading ? Math.max(liveEnergy, history[i] ?? 0) : (history[i] ?? 0);
        target = clamp(sample, 0, 0.96);
        alpha = clamp((0.18 + 0.82 * leftEdge) * rightEdge * (0.48 + target * 0.52), 0, 1);
      } else if (activePhase === "transcribing") {
        const captured = history[i] ?? 0.14;
        const beam = reduced ? 0.55 : Math.exp(-(((u - sweepPos) / 0.17) ** 2));
        target = clamp(captured * 0.28 + beam * 0.76, 0.08, 0.96);
        alpha = clamp((0.28 + beam * 0.72) * (0.28 + 0.72 * leftEdge), 0.22, 1);
      } else if (activePhase === "done") {
        const arch = 0.55 + 0.45 * Math.sin(u * Math.PI);
        if (doneStyle === "heartbeat" && !reduced) {
          const cycle = doneTime % 0.86;
          const lub = Math.exp(-(((cycle - 0.14) / 0.06) ** 2));
          const dub = 0.72 * Math.exp(-(((cycle - 0.3) / 0.055) ** 2));
          const beat = lub + dub;
          const pulseShape = Math.exp(-(((u - 0.5) / 0.28) ** 2));
          target = clamp(0.08 + beat * 0.82 * pulseShape, 0.06, 0.92);
          alpha = clamp(0.36 + beat * 0.64 * (0.35 + 0.65 * pulseShape), 0.28, 1);
        } else if (doneStyle === "matrix" && !reduced) {
          const seed = Math.sin(i * 12.9898) * 43758.5453;
          const offset = seed - Math.floor(seed);
          const drop = (doneTime * (1.2 + offset * 1.1) + offset) % 1;
          const trail = (1 - drop) ** 2.2;
          target = clamp(0.08 + trail * 0.78, 0.06, 0.9);
          alpha = clamp(0.28 + trail * 0.72, 0.22, 1);
        } else if (doneStyle === "fast" && !reduced) {
          const lead = Math.exp(-(((u - ((doneTime * 2.2) % 1.35)) / 0.13) ** 2));
          const twin = Math.exp(-(((u - ((doneTime * 2.2 - 0.26 + 1.35) % 1.35)) / 0.13) ** 2));
          const pair = Math.max(lead, twin * 0.82);
          target = clamp((0.12 + pair * 0.74) * arch, 0.08, 0.92);
          alpha = clamp((0.36 + pair * 0.64) * (0.35 + 0.65 * leftEdge), 0.28, 1);
        } else {
          const captured = history[i] ?? 0.14;
          const beam = reduced ? 0.55 : Math.exp(-(((u - sweepPos) / 0.17) ** 2));
          target = clamp(captured * 0.28 + beam * 0.76, 0.08, 0.96);
          alpha = clamp((0.28 + beam * 0.72) * (0.28 + 0.72 * leftEdge), 0.22, 1);
        }
      } else {
        target = 0;
        alpha = 0.2;
      }

      const prev = displayed[i] ?? 0;
      const value = activePhase === "recording" ? target : prev + (target - prev) * smoothRate;
      displayed[i] = value;

      const barHeight = Math.max(minHeight, Math.round(minHeight + (maxHeight - minHeight) * value));
      const x = Math.round(xPos);
      const y = Math.round((pixelHeight - barHeight) / 2);
      const edgeSoft =
        activePhase === "recording" || activePhase === "transcribing" || activePhase === "done"
          ? 1 - Math.min(1, u / 0.2) * Math.min(1, (1 - u) / 0.2)
          : 0;

      ctx.globalAlpha = alpha;
      if (drawShadow && edgeSoft > 0.04) {
        ctx.shadowColor = barColor;
        ctx.shadowBlur = Math.round(edgeSoft * 4.5 * dpr);
      } else {
        ctx.shadowBlur = 0;
      }
      ctx.beginPath();
      ctx.roundRect(x, y, barWidth, barHeight, radius);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  function startWave(): void {
    if (waveFrame !== undefined) return;
    if (activePhase === "recording") {
      seedRecordingHistory(history);
      displayed.set(history);
    } else {
      history.fill(0);
      displayed.fill(0.45);
    }
    liveEnergy = 0;
    runningPeak = 0.55;
    peakSincePush = 0;
    sincePush = 0;
    transcribingTime = 0;
    doneTime = 0;
    drawBars(1 / 60);
    lastWaveTime = performance.now();
    lastIdleDraw = lastWaveTime;
    const step = (now: number) => {
      waveFrame = requestAnimationFrame(step);
      if (activePhase === "idle" && now - lastIdleDraw < IDLE_FRAME_MS) return;
      const dt = Math.min(1 / 10, Math.max(1 / 240, (now - lastWaveTime) / 1000));
      lastWaveTime = now;
      if (activePhase === "idle") lastIdleDraw = now;
      drawBars(dt);
    };
    waveFrame = requestAnimationFrame(step);
  }

  function stopWave(): void {
    if (waveFrame !== undefined) {
      cancelAnimationFrame(waveFrame);
      waveFrame = undefined;
    }
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  onSettled(() => {
    props.onHandle?.({
      sample(sampler) {
        currentLevel = sampler.level;
        currentBands = sampler.bands;
      },
      setActive(active) {
        if (active) {
          startWave();
        } else {
          currentLevel = 0;
          currentBands = undefined;
          stopWave();
        }
      },
    });
    if (props.preview) startWave();
    return stopWave;
  });

  const minimal = () => props.overlayStyle === "minimal";
  const isError = () => props.phase === "error";

  return (
    <div
      ref={props.ref}
      class="wisper-pill"
      data-phase={props.phase}
      data-minimal={minimal() ? "" : undefined}
      data-preview={props.preview ? "" : undefined}
      data-barrel-roll={props.barrelRoll ? "" : undefined}
      role="status"
      aria-live="polite"
    >
      <div class="wisper-pill-body">
        <canvas
          ref={(element) => {
            canvas = element;
          }}
          class="wisper-pill-wave"
        />
        <div class="wisper-pill-stat-slot" aria-hidden="true">
          <div class="wisper-pill-stat-stack">
            <div class="wisper-pill-stat wisper-pill-stat-timer">
              <span class="wisper-pill-stat-value">{timerValue()}</span>
              <span class="wisper-pill-stat-label">{t("settings.wisper.pill.sec")}</span>
            </div>
            <div class="wisper-pill-stat wisper-pill-stat-wpm">
              <span class="wisper-pill-stat-value">{wpmValue()}</span>
              <span class="wisper-pill-stat-label">{t("settings.wisper.pill.wpm")}</span>
            </div>
          </div>
        </div>
      </div>
      <span class="wisper-pill-error" aria-hidden={isError() ? undefined : "true"}>
        {props.errorText ?? ""}
      </span>
      <span class="sr-only">{statusText()}</span>
    </div>
  );
}
