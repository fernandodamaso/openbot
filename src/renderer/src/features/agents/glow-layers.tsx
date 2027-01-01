import { GlowBot } from "@norbert_bodziony/bloub/glow";
import { drawGlowPicture, GLOW_VIEW_SPAN, glowAvatarLook, parseGlowMarks } from "@openbot/brand/glow-picture";
import type { AgentPictureFace } from "@openbot/contracts/ipc";
import { bloubAvatarProfile } from "@openbot/ui/bloub-avatar";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { loadImageUrl } from "../../avatar-canvas";

const TINT_TIMEOUT_MS = 10_000;

export async function loadGlowLayers(face: AgentPictureFace, size: number): Promise<CanvasImageSource[]> {
  const { avatarSeed, avatarHue, avatarColor } = face;
  const look = glowAvatarLook(avatarSeed, avatarHue, avatarColor);
  const { expression } = bloubAvatarProfile(avatarSeed, avatarHue, avatarColor);
  const host = document.createElement("span");
  const dispose = render(
    () => <GlowBot {...look} size={size} expression={expression} frozenAt={0} ariaLabel="" glowFit />,
    host,
  );
  try {
    flush();
    await bodyIsReady(host);
    const marks = parseGlowMarks(host.innerHTML, look.character);
    const sources = new Set(marks.flatMap((mark) => ("source" in mark ? [mark.source] : [])));
    const images = await Promise.all(Array.from(sources, async (url) => [url, await loadImageUrl(url)] as const));
    const picture = await drawGlowPicture({
      size,
      viewSpan: GLOW_VIEW_SPAN,
      images: Object.fromEntries(images),
      ramp: [],
      frames: [marks],
    });
    return [await loadImageUrl(picture)];
  } finally {
    dispose();
  }
}

function bodyIsReady(host: HTMLElement): Promise<void> {
  const ready = () => host.querySelector('g[visibility="hidden"]') === null;
  if (ready()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (ready()) finish(resolve);
    });
    const timer = setTimeout(() => finish(() => reject(new Error("The face cannot be drawn."))), TINT_TIMEOUT_MS);
    const finish = (settle: () => void) => {
      observer.disconnect();
      clearTimeout(timer);
      settle();
    };
    observer.observe(host, { attributes: true, childList: true, subtree: true });
  });
}
