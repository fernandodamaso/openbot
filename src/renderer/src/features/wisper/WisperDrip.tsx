import { createMotion, GooFilter, LIQUID_PAD, SLIDE_END, type SpringConfig, stagedCurve } from "@openbot/ui/liquid";
import { clamp, prefersReducedMotion } from "@openbot/ui/utils";
import { createEffect, createUniqueId, onSettled } from "solid-js";

const ROOT = 8;
const WISPER_OPEN: SpringConfig = { stiffness: 520, damping: 42 };
const WISPER_CLOSE: SpringConfig = { stiffness: 520, damping: 44 };

function placeBottomLiquid(
  element: HTMLElement,
  left: number,
  bottom: number,
  width: number,
  height: number,
  radius: string,
): void {
  element.style.left = `${left}px`;
  element.style.bottom = `${bottom}px`;
  element.style.width = `${width}px`;
  element.style.height = `${height}px`;
  element.style.borderRadius = radius;
}

function placeBottomNeck(
  neck: HTMLElement,
  center: number,
  width: number,
  depth: number,
  rise: number,
  away: number,
): void {
  const stem = Math.min(width, depth) * 0.6 * (1 - away);
  const reach = Math.max(0, (rise + depth / 2) * (1 - away));
  const corner = `${stem / 2}px`;
  placeBottomLiquid(neck, center - stem / 2, LIQUID_PAD - ROOT, stem, ROOT + reach, `${corner} ${corner} 0 0`);
}

export function WisperDrip(props: {
  shown: boolean;
  face: HTMLElement | undefined;
  bottomInset: number;
  closing: number | undefined;
  onClosed: (id: number) => void;
}) {
  let face: HTMLElement | undefined;
  let closing: number | undefined;
  let activeGeneration = 0;
  const filterId = `wisper-drip-goo-${createUniqueId()}`;
  let liquid!: HTMLDivElement;
  let neck!: HTMLDivElement;
  let body!: HTMLDivElement;
  let shape!: HTMLDivElement;
  let depth = 48;
  let gap = 28;
  let length = 256;
  let center = 180;

  const motion = createMotion(render);
  const open = motion.spring(0, WISPER_OPEN);

  function render(): void {
    if (!face) return;

    if (closing !== undefined && open.value <= 0.005) {
      const id = closing;
      const gen = activeGeneration;
      closing = undefined;
      motion.stop();
      open.jump(0);
      liquid.hidden = true;
      shape.style.opacity = "0";
      face.style.opacity = "0";
      face.style.transform = "";
      face.style.background = "";
      face.style.boxShadow = "";
      face = undefined;
      requestAnimationFrame(() => {
        if (gen === activeGeneration) props.onClosed(id);
      });
      return;
    }

    if (closing === undefined && open.value >= 0.998) {
      motion.stop();
      open.jump(1);
      liquid.hidden = true;
      shape.style.opacity = "0";
      face.style.opacity = "";
      face.style.transform = "";
      face.style.background = "";
      face.style.boxShadow = "";
      face = undefined;
      return;
    }

    const progress = clamp(open.value, 0, 1);
    const reduced = prefersReducedMotion();
    if (reduced) {
      liquid.hidden = true;
      shape.style.opacity = "0";
      face.style.opacity = String(progress);
      face.style.transform = "";
      face.style.background = "";
      face.style.boxShadow = "";
      return;
    }

    const away = clamp((progress - SLIDE_END) / (1 - SLIDE_END), 0, 1);
    const rise = stagedCurve(progress, -depth * 0.85, gap * 0.35, gap);
    const width = stagedCurve(progress, depth * 0.55, Math.min(length, depth * 1.65), length);
    const round = `${Math.min(width, depth) / 2}px`;
    const left = center - width / 2;

    placeBottomLiquid(body, left, LIQUID_PAD + rise, width, depth, round);
    placeBottomLiquid(shape, left, rise, width, depth, round);
    placeBottomNeck(neck, center, width, depth, rise, away);

    const scale = width / Math.max(1, length);
    liquid.style.opacity = String(
      (1 - clamp((away - 0.45) / 0.3, 0, 1)) * (closing !== undefined ? clamp(progress / 0.2, 0, 1) : 1),
    );
    shape.style.opacity = String(clamp((away - 0.15) / 0.3, 0, 1));
    face.style.opacity = String(clamp((scale - 0.5) / 0.38, 0, 1));
    face.style.transform = `translateY(${(gap - rise).toFixed(2)}px) scale(${scale.toFixed(4)})`;
  }

  createEffect(
    () => ({ shown: props.shown, face: props.face, closing: props.closing, bottomInset: props.bottomInset }),
    ({ shown, face: element, closing: id, bottomInset }) => {
      activeGeneration += 1;
      if (!element || (!shown && id === undefined)) {
        motion.stop();
        if (element) {
          element.style.opacity = "0";
          element.style.transform = "";
          element.style.background = "";
          element.style.boxShadow = "";
        }
        if (liquid) liquid.hidden = true;
        if (shape) shape.style.opacity = "0";
        face = undefined;
        closing = undefined;
        open.jump(0);
        return;
      }

      if (id === undefined && open.value >= 0.998) {
        closing = undefined;
        face = undefined;
        liquid.hidden = true;
        shape.style.opacity = "0";
        element.style.opacity = "";
        element.style.transform = "";
        element.style.background = "";
        element.style.boxShadow = "";
        return;
      }

      const wasReversing = (closing !== undefined) !== (id !== undefined) && open.value > 0.01 && open.value < 0.998;
      closing = id;
      face = element;
      if (closing === undefined && open.value <= 0.01) {
        face.style.transition = "none";
      }
      face.style.transform = "";
      const viewportWidth = window.innerWidth || 360;
      depth = element.offsetHeight || 48;
      length = element.offsetWidth || 256;
      if (face.style.transition === "none") {
        face.style.transition = "";
      }
      gap = 28 + bottomInset;
      center = viewportWidth / 2;
      liquid.style.height = `${LIQUID_PAD * 2 + gap + depth + 24}px`;

      face.style.background = "transparent";
      face.style.boxShadow = "none";
      liquid.hidden = false;
      if (!wasReversing) open.velocity = 0;
      open.to(closing !== undefined ? 0 : 1, undefined, closing !== undefined ? WISPER_CLOSE : WISPER_OPEN);
      render();
      if (open.value !== open.target) motion.kick();
    },
  );

  onSettled(() => () => motion.stop());

  return (
    <>
      <GooFilter id={filterId} class="wisper-drip-goo" />
      <div
        class="wisper-drip-liquid"
        aria-hidden="true"
        hidden
        ref={liquid}
        style={{
          bottom: `${-LIQUID_PAD}px`,
          height: `${LIQUID_PAD * 4}px`,
          filter: `url(#${filterId})`,
          "clip-path": `inset(0 0 ${LIQUID_PAD}px 0)`,
        }}
      >
        <div class="wisper-drip-edge" style={{ height: `${LIQUID_PAD - 2}px` }} />
        <div ref={neck} />
        <div ref={body} />
      </div>
      <div class="wisper-drip-shape" aria-hidden="true" ref={shape} />
    </>
  );
}
