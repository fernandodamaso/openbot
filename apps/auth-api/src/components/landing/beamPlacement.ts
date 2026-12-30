const BEAM_POSITION = 0.78;
const BEAM_PREVIEW_EDGE_INSET = 24;

export function beamPositionInside(preview: HTMLElement | undefined): number {
  if (!preview) return BEAM_POSITION;
  const lastPosition = 0.5 + (preview.offsetWidth / 2 - BEAM_PREVIEW_EDGE_INSET) / window.innerWidth;
  return Math.min(BEAM_POSITION, lastPosition);
}

export function latch(): { open: () => void; opened: Promise<void> } {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}
