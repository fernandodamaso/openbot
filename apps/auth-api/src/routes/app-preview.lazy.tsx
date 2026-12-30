import { DEFAULT_APP_LANGUAGE } from "@openbot/contracts/app-language";
import {
  AUDIENCE_SLUGS,
  type AudienceSlug,
  LANDING_PREVIEW_SCENE_PARAM,
} from "@openbot/contracts/landing-preview-messages";
import { loadLocale, resolveLocale } from "@openbot/i18n";
import { createLazyFileRoute } from "@tanstack/solid-router";
import { createClientOnlyFn } from "@tanstack/solid-start";
import { createSignal, lazy, onSettled, Show } from "solid-js";

const loadPlayground = createClientOnlyFn(() => import("@openbot/renderer-preview"));

const OpenBotPlayground = lazy(() =>
  Promise.all([
    loadPlayground(),
    loadLocale(resolveLocale(DEFAULT_APP_LANGUAGE, navigator.language)).catch(() => undefined),
  ]).then(([module]) => ({ default: module.OpenBotPlayground })),
);

export const Route = createLazyFileRoute("/app-preview")({ component: AppPreviewPage });

function requestedScene(): AudienceSlug | undefined {
  const requested = new URLSearchParams(window.location.search).get(LANDING_PREVIEW_SCENE_PARAM);
  return AUDIENCE_SLUGS.find((slug) => slug === requested);
}

function keepScrollInsidePreview(): () => void {
  const scrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function scrollInsidePreview(alignment) {
    const placement: ScrollIntoViewOptions =
      typeof alignment === "object" ? alignment : { block: alignment === false ? "end" : "start" };
    scrollIntoView.call(this, Object.assign({ container: "nearest" }, placement));
  };
  return () => {
    Element.prototype.scrollIntoView = scrollIntoView;
  };
}

export function AppPreviewPage() {
  const [mounted, setMounted] = createSignal(false);
  onSettled(() => {
    const release = keepScrollInsidePreview();
    setMounted(true);
    return release;
  });

  return (
    <div id="root" class="openbot-playground-root" data-preview-variant="landing">
      <Show
        when={mounted()}
        fallback={<div class="openbot-playground-loading" role="status" aria-label="Loading OpenBot preview" />}
      >
        <OpenBotPlayground variant="landing" scene={requestedScene()} />
      </Show>
    </div>
  );
}
