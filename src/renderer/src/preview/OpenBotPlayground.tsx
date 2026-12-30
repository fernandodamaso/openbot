import {
  type AudienceSlug,
  LANDING_PREVIEW_READY_MESSAGE,
  LANDING_PREVIEW_START_MESSAGE,
} from "@openbot/contracts/landing-preview-messages";
import { prefersReducedMotion } from "@openbot/ui/utils";
import type { JSX } from "@solidjs/web";
import { lazy, onCleanup, onSettled } from "solid-js";
import { App } from "../App";
import { syncColorScheme } from "../color-scheme";
import { syncLogoColor } from "../logo-color";
import type { LandingDemoStory } from "./landing-demo-scripts";
import { createLandingPreviewOptions } from "./landing-fixtures";
import { createMockOpenBot, type MockOpenBotControls, type MockOpenBotOptions } from "./mock-openbot";

const LANDING_PREVIEW_READY_RETRY_MS = 250;

export interface OpenBotPlaygroundDependencies {
  createMock: (options?: MockOpenBotOptions) => MockOpenBotControls;
  renderApp: () => JSX.Element;
}

export interface OpenBotPlaygroundProps {
  dependencies?: OpenBotPlaygroundDependencies;
  options?: MockOpenBotOptions | undefined;
  variant?: "default" | "landing";
  scene?: AudienceSlug | undefined;
}

interface LandingDemo {
  options: MockOpenBotOptions;
  story?: LandingDemoStory;
}

const AudiencePlayground = lazy(() =>
  import("./audience-demo-scenes").then(({ createAudienceDemo }) => ({
    default: (props: { scene: AudienceSlug }) => (
      <Playground variant="landing" demo={createAudienceDemo(props.scene, new Date())} />
    ),
  })),
);

export function OpenBotPlayground(props: OpenBotPlaygroundProps) {
  const scene = props.variant === "landing" ? props.scene : undefined;
  if (scene) return <AudiencePlayground scene={scene} />;
  return <Playground {...props} />;
}

function Playground(props: Omit<OpenBotPlaygroundProps, "scene"> & { demo?: LandingDemo }) {
  const landingPreview = props.variant === "landing";
  const dependencies = props.dependencies ?? {
    createMock: createMockOpenBot,
    renderApp: () => <App landingPreview={landingPreview} />,
  };
  const previousApi = window.openbot;
  const demo: LandingDemo | undefined = landingPreview
    ? (props.demo ?? { options: createLandingPreviewOptions(new Date()) })
    : undefined;
  const mock = dependencies.createMock(demo?.options ?? props.options);
  window.openbot = mock.api;
  let landingController: { activate: () => void; dispose: () => void } | null = null;
  let disposed = false;

  function activateLandingController(): void {
    if (!landingPreview || disposed) return;
    void import("./landing-demo").then((module) => {
      if (disposed) return;
      landingController = module.createLandingDemoController(mock, {
        agents: demo?.options.agents ?? [],
        reducedMotion: prefersReducedMotion(),
        story: demo?.story,
      });
      landingController.activate();
    });
  }

  onSettled(() => syncLogoColor());

  onSettled(() => {
    if (!landingPreview) return;
    const scheme = syncColorScheme(() => "dark");
    return () => scheme.stop();
  });

  onSettled(() => {
    if (!landingPreview || window.parent === window) return;
    const parent = window.parent;
    const origin = window.location.origin;
    let firstPaintFrame: number | undefined;
    let stablePaintFrame: number | undefined;
    let readyTimer: ReturnType<typeof setInterval> | undefined;
    let started = false;
    const reportReady = () => {
      parent.postMessage({ type: LANDING_PREVIEW_READY_MESSAGE }, origin);
    };
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== parent) return;
      if (event.data?.type !== LANDING_PREVIEW_START_MESSAGE) return;
      if (started) return;
      started = true;
      if (readyTimer) clearInterval(readyTimer);
      activateLandingController();
    };
    window.addEventListener("message", handleMessage);
    firstPaintFrame = window.requestAnimationFrame(() => {
      stablePaintFrame = window.requestAnimationFrame(() => {
        reportReady();
        readyTimer = setInterval(reportReady, LANDING_PREVIEW_READY_RETRY_MS);
      });
    });
    return () => {
      if (firstPaintFrame !== undefined) window.cancelAnimationFrame(firstPaintFrame);
      if (stablePaintFrame !== undefined) window.cancelAnimationFrame(stablePaintFrame);
      if (readyTimer) clearInterval(readyTimer);
      window.removeEventListener("message", handleMessage);
    };
  });

  onCleanup(() => {
    disposed = true;
    landingController?.dispose();
    mock.dispose();
    if (window.openbot === mock.api) window.openbot = previousApi;
  });

  return dependencies.renderApp();
}
