import type { ScreenAskRect } from "@openbot/contracts/ipc";
import { createMotion, LIQUID_PAD, placeLiquid, placeNeck, SLIDE_END, SNAPPY, stagedCurve } from "@openbot/ui/liquid";
import { clamp, mix } from "@openbot/ui/utils";

const DROP = 40;
const OPEN = { stiffness: 150, damping: 17 };
const CLOSE = { stiffness: 210, damping: 21 };

interface ReplyMorphParts {
  box: HTMLElement;
  layer: HTMLElement;
  liquid: HTMLElement;
  neck: HTMLElement;
  body: HTMLElement;
  shape: HTMLElement;
}

interface ReplyAnchor {
  edge: number;
  joined: boolean;
}

export function createReplyMorph({ box, layer, liquid, neck, body, shape }: ReplyMorphParts, onClosed: () => void) {
  let anchor: ReplyAnchor | undefined;
  let rest: ScreenAskRect = { x: 0, y: 0, width: 0, height: 0 };
  let radius = 0;
  let closing = false;
  const motion = createMotion(render);
  const open = motion.spring(0, OPEN);
  const width = motion.spring(0, SNAPPY);
  const height = motion.spring(0, SNAPPY);
  const top = motion.spring(0, SNAPPY);
  const springs = [open, width, height, top];

  function render() {
    if (!anchor) return;
    if (closing && open.value <= 0) {
      closing = false;
      anchor = undefined;
      open.jump(0);
      layer.hidden = true;
      box.style.opacity = "0";
      queueMicrotask(onClosed);
      return;
    }
    if (!closing && open.value >= 1) open.jump(1);
    const { edge } = anchor;
    const progress = clamp(open.value, 0, 1);
    const away = clamp((progress - SLIDE_END) / (1 - SLIDE_END), 0, 1);
    const drop = Math.min(height.value, DROP);
    const gap = top.value - edge;
    const wide = stagedCurve(progress, drop * 0.5, Math.min(width.value, drop * 1.6), width.value);
    const tall = stagedCurve(progress, drop * 0.5, drop, height.value);
    const fall = stagedCurve(progress, -drop * 0.8, gap * 0.3, gap);
    const middle = rest.x + rest.width / 2;
    const left = middle - wide / 2;
    const y = edge + fall;
    const round = mix(Math.min(wide, tall) / 2, Math.min(tall / 2, radius), away);
    placeLiquid(shape, left, y, wide, tall, `${round}px`);
    const forming = progress < 1;
    liquid.hidden = !forming;
    layer.style.clipPath = forming ? `inset(${edge}px 0 0)` : "";
    shape.style.opacity = forming ? `${clamp((away - 0.35) / 0.3, 0, 1)}` : "";
    const settled = springs.every((spring) => spring.value === spring.target);
    const fits = clamp((wide / rest.width - 0.8) / 0.16, 0, 1);
    box.style.opacity = settled && !closing ? "" : `${Math.min(fits, clamp((away - 0.55) / 0.4, 0, 1))}`;
    box.style.clipPath =
      settled && !closing
        ? ""
        : `inset(${y - rest.y}px ${rest.x + rest.width - left - wide}px ${rest.y + rest.height - y - tall}px ${left - rest.x}px round ${round}px)`;
    if (!forming) return;
    liquid.style.top = `${edge - LIQUID_PAD}px`;
    liquid.style.left = `${middle - width.value / 2 - LIQUID_PAD}px`;
    liquid.style.width = `${width.value + LIQUID_PAD * 2}px`;
    liquid.style.height = `${top.value + height.value - edge + LIQUID_PAD * 2}px`;
    liquid.style.opacity = `${(1 - clamp((away - 0.65) / 0.25, 0, 1)) * (closing ? clamp(progress / 0.2, 0, 1) : 1)}`;
    const center = width.value / 2 + LIQUID_PAD;
    placeLiquid(body, center - wide / 2, LIQUID_PAD + fall, wide, tall, `${round}px`);
    placeNeck(neck, center, wide, drop, fall, away);
  }

  function run() {
    render();
    if (springs.some((spring) => spring.value !== spring.target)) motion.kick();
  }

  function detach() {
    motion.stop();
    anchor = undefined;
    closing = false;
    layer.hidden = true;
    box.style.opacity = "";
    box.style.clipPath = "";
    open.jump(1);
  }

  return {
    show(place: ScreenAskRect, next: ReplyAnchor | undefined) {
      box.toggleAttribute("data-attached", next !== undefined);
      if (!next) return detach();
      const fresh = !anchor;
      anchor = next;
      rest = place;
      radius = Number.parseFloat(getComputedStyle(box).borderTopLeftRadius);
      layer.hidden = false;
      for (const [spring, value] of [
        [width, place.width],
        [height, place.height],
        [top, place.y],
      ] as const) {
        if (fresh) spring.jump(value);
        else if (spring.target !== value) spring.to(value);
      }
      closing = false;
      if (!next.joined) open.jump(1);
      else if (open.target !== 1) open.to(1, undefined, OPEN);
      run();
    },
    close() {
      if (closing) return;
      if (!anchor?.joined) {
        detach();
        open.jump(0);
        queueMicrotask(onClosed);
        return;
      }
      closing = true;
      open.velocity = 0;
      open.to(0, undefined, CLOSE);
      run();
    },
    stop: () => motion.stop(),
  };
}
