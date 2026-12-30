import {
  createMotion,
  GooFilter,
  LIQUID_OPEN,
  LIQUID_PAD,
  placeLiquid,
  placeNeck,
  SLIDE_END,
  SNAPPY,
  stagedCurve,
} from "@openbot/ui/liquid";
import { clamp, mix } from "@openbot/ui/utils";
import { createEffect, createUniqueId, onSettled } from "solid-js";

export function ScreenAssistantDrip<Close extends number | true>(props: {
  shown: boolean;
  face: HTMLElement | undefined;
  anchor?: HTMLButtonElement | undefined;
  closing: Close | undefined;
  onClosed: (id: Close) => void;
}) {
  let face: HTMLElement | undefined;
  let panel: HTMLElement | undefined;
  let closing: Close | undefined;
  const filterId = `screen-assistant-goo-${createUniqueId()}`;
  let liquid!: HTMLDivElement;
  let neck!: HTMLDivElement;
  let body!: HTMLDivElement;
  let shape!: HTMLDivElement;
  let depth = 0;
  let extra = 0;
  let gap = 0;
  let length = 0;
  let center = 0;
  let anchorX: number | undefined;
  let radius = 0;
  const motion = createMotion(render);
  const open = motion.spring(0, LIQUID_OPEN);

  function render() {
    if (!face) return;
    if (closing && open.value <= 0) {
      const id = closing;
      open.jump(0);
      liquid.hidden = true;
      shape.style.opacity = "0";
      face.style.opacity = "0";
      face.style.padding = "";
      face = undefined;
      queueMicrotask(() => props.onClosed(id));
      return;
    }
    if (!closing && open.value >= 1) {
      open.jump(1);
      liquid.hidden = true;
      shape.style.opacity = "0";
      face.style.opacity = "";
      face.style.transform = "";
      face.style.boxShadow = "";
      face.style.padding = "";
      panel?.style.removeProperty("--glide-attachment");
      panel?.style.removeProperty("--glide-content-opacity");
      face = undefined;
      return;
    }
    const progress = clamp(open.value, 0, 1);
    const away = clamp((progress - SLIDE_END) / (1 - SLIDE_END), 0, 1);
    const attached = anchorX !== undefined;
    const height = attached ? stagedCurve(progress, depth * 0.5, depth * 0.75, depth) : depth;
    const top = attached
      ? stagedCurve(progress, -height, -height * 0.25, gap)
      : stagedCurve(progress, -depth * 0.8, gap * 0.3, gap);
    const width = stagedCurve(progress, depth * 0.5, Math.min(length, depth * (attached ? 2 : 1.6)), length);
    const round = `${mix(Math.min(width, height) / 2, radius, away)}px`;
    const origin = anchorX ?? center;
    const x = mix(origin, center, (width - depth * 0.5) / Math.max(1, length - depth * 0.5));
    const left = x - width / 2;
    placeLiquid(body, left, LIQUID_PAD + top, width, height, round);
    placeLiquid(shape, left, top, width, height + extra * away ** 3, round);
    placeNeck(neck, origin, width, height, top, away);
    const scale = width / length;
    liquid.style.opacity = `${(1 - clamp((away - 0.45) / 0.3, 0, 1)) * (closing ? clamp(progress / 0.2, 0, 1) : 1)}`;
    shape.style.opacity = `${clamp((away - 0.15) / 0.3, 0, 1)}`;
    if (attached) {
      const opacity = clamp((scale - 0.64) / 0.36, 0, 1);
      if (opacity > 0) {
        const insetLeft = left - (center - length / 2);
        face.style.padding = `0 ${length - width - insetLeft}px 0 ${insetLeft}px`;
      }
      face.style.opacity = String(opacity);
      face.style.transform = `translateY(${top - gap + (height - depth) / 2}px)`;
    } else {
      const bottom = top - gap + extra * (away ** 3 - 1);
      panel?.style.setProperty("--glide-attachment", `translateY(${bottom}px) scale(${scale})`);
      panel?.style.setProperty("--glide-content-opacity", String(clamp((scale - 0.78) / 0.22, 0, 1)));
      face.style.transform = `translateY(${top - gap + (depth * (1 - scale)) / 2}px) scale(${scale})`;
    }
  }

  createEffect(
    () => ({ shown: props.shown, face: props.face, closing: props.closing, anchor: props.anchor }),
    ({ shown, face: element, closing: id, anchor }) => {
      if (!element || (!shown && !id)) {
        motion.stop();
        return;
      }
      closing = id;
      face = element;
      depth = element.firstElementChild?.clientHeight || element.offsetHeight;
      extra = element.offsetHeight - depth;
      panel = anchor ? undefined : (element.parentElement ?? undefined);
      const frame = panel ?? element;
      gap = frame.offsetTop;
      length = element.offsetWidth;
      center = frame.offsetLeft + frame.offsetWidth / 2;
      anchorX = anchor ? frame.offsetLeft + anchor.offsetLeft + anchor.offsetWidth / 2 : undefined;
      liquid.style.setProperty("--glide-origin", `${anchorX ?? center}px`);
      radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius);
      face.style.boxShadow = "none";
      liquid.hidden = false;
      open.velocity = 0;
      open.to(closing ? 0 : 1, undefined, closing || anchor ? SNAPPY : LIQUID_OPEN);
      render();
      if (open.value !== open.target) motion.kick();
    },
  );

  onSettled(() => () => motion.stop());

  return (
    <>
      <GooFilter id={filterId} class="screen-assistant-goo" />
      <div
        class="screen-assistant-liquid"
        aria-hidden="true"
        hidden
        ref={liquid}
        style={{
          top: `${-LIQUID_PAD}px`,
          height: `${LIQUID_PAD * 4}px`,
          filter: `url(#${filterId})`,
          "clip-path": `inset(${LIQUID_PAD}px 0 0)`,
        }}
      >
        <div class="screen-assistant-edge" style={{ height: `${LIQUID_PAD - 2}px` }} />
        <div ref={neck} />
        <div ref={body} />
      </div>
      <div class="screen-assistant-shape" aria-hidden="true" ref={shape} />
    </>
  );
}
