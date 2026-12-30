import { createSignal } from "solid-js";
import { REDUCED_MOTION_QUERY } from "./utils";

export const NO_BLUR_ATTRIBUTE = "data-openbot-no-blur";

export const STILL_FACES_ATTRIBUTE = "data-openbot-still-faces";

export const STILL_ICONS_ATTRIBUTE = "data-openbot-still-icons";

export const DRAWS_ON_CPU_ATTRIBUTE = "data-openbot-draws-on-cpu";

const RENDERING_ATTRIBUTES = [STILL_FACES_ATTRIBUTE, STILL_ICONS_ATTRIBUTE, DRAWS_ON_CPU_ATTRIBUTE] as const;

export function stillFacesEnabled(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute(STILL_FACES_ATTRIBUTE);
}

function rootHasAttribute(attribute: string): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute(attribute);
}

let renderingSignals:
  | {
      stillFaces: () => boolean;
      stillIcons: () => boolean;
      drawsOnCpu: () => boolean;
    }
  | undefined;

function ensureRenderingSignals() {
  if (!renderingSignals) {
    const [stillFaces, setStillFaces] = createSignal(rootHasAttribute(STILL_FACES_ATTRIBUTE));
    const [stillIcons, setStillIcons] = createSignal(rootHasAttribute(STILL_ICONS_ATTRIBUTE));
    const [drawsOnCpu, setDrawsOnCpu] = createSignal(rootHasAttribute(DRAWS_ON_CPU_ATTRIBUTE));
    new MutationObserver(() => {
      setStillFaces(rootHasAttribute(STILL_FACES_ATTRIBUTE));
      setStillIcons(rootHasAttribute(STILL_ICONS_ATTRIBUTE));
      setDrawsOnCpu(rootHasAttribute(DRAWS_ON_CPU_ATTRIBUTE));
    }).observe(document.documentElement, {
      attributeFilter: [...RENDERING_ATTRIBUTES],
    });
    renderingSignals = { stillFaces, stillIcons, drawsOnCpu };
  }
  return renderingSignals;
}

export function documentStillFaces(): boolean {
  if (typeof document === "undefined") return false;
  return ensureRenderingSignals().stillFaces();
}

export function documentStillIcons(): boolean {
  if (typeof document === "undefined") return false;
  return ensureRenderingSignals().stillIcons();
}

export function documentDrawsOnCpu(): boolean {
  if (typeof document === "undefined") return false;
  return ensureRenderingSignals().drawsOnCpu();
}

let reducedMotion: (() => boolean) | undefined;

export function documentReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  if (!reducedMotion) {
    const media = window.matchMedia?.(REDUCED_MOTION_QUERY);
    const [current, setCurrent] = createSignal(media?.matches ?? false);
    media?.addEventListener?.("change", () => setCurrent(media.matches));
    reducedMotion = current;
  }
  return reducedMotion();
}
