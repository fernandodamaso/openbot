import {
  chatChartFenceType,
  chatChartHeading,
  parseChatChart,
  parseStreamingChatChart,
} from "@openbot/contracts/chat-chart";
import {
  CHAT_HTML_PREVIEW_TEXT_PROPERTIES,
  chatHtmlPreviewDocument,
  mermaidMayLoadRemoteContent,
} from "@openbot/contracts/chat-preview";
import { copyPreviewStructure } from "@openbot/contracts/chat-preview-copy";
import { CHAT_VISUAL_MAX_HEIGHT } from "@openbot/contracts/chat-visual";
import { Button, Dialog, Maximize2, SlidingTabs } from "@openbot/ui";
import { prefersReducedMotion } from "@openbot/ui/utils";
import { Dynamic, type JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, Errored, Match, onSettled, Show, Switch } from "solid-js";
import { ScrollEdges } from "../../components/ScrollEdges";
import { documentColorScheme } from "../../document-color-scheme";
import { useText } from "../../text";
import { ChartSpecTable } from "./ChartSpecTable";
import { CodeBlock, type MessageCodeBlock } from "./CodeBlock";
import { CloseIcon } from "./ConversationIcons";
import { type CodePreviewKind, useChatChartView } from "./chat-chart-view";
import { createSmoothHeightResize } from "./createSmoothHeightResize";
import { DiagramCanvas } from "./DiagramCanvas";
import { BACKDROP_IN, BACKDROP_OUT, IMAGE_FADE_IN, ZOOM_IN, ZOOM_OUT, ZOOM_OUT_DURATION } from "./lightbox-motion";
import { type MermaidDiagram, mermaidDiagram } from "./mermaid-diagram";
import { safeBrowserUrl } from "./RichMessageText";

type DiagramState = { status: "drawing" } | MermaidDiagram;
type PreviewView = "preview" | "table" | "code";

function completedLines(text: string): string {
  if (text.endsWith("\n")) return text;
  const lastBreak = text.lastIndexOf("\n");
  return lastBreak < 0 ? "" : text.slice(0, lastBreak + 1);
}

export function CodePreview(props: {
  block: MessageCodeBlock;
  copyText?: (() => string) | undefined;
  document?: boolean | undefined;
  kind: CodePreviewKind;
  streaming?: boolean;
  takeArrival?: (() => boolean) | undefined;
  syncId?: string | undefined;
  onQuote?: ((text: string) => void) | undefined;
  onOpenLink: (url: string) => void;
  remoteContent?: boolean | undefined;
}) {
  const { t } = useText();
  const chartView = useChatChartView();
  const [hidden, setHidden] = createSignal(typeof document !== "undefined" && document.hidden);
  const [view, setView] = createSignal<PreviewView>("preview");
  const [expanded, setExpanded] = createSignal(false);
  const [diagram, setDiagram] = createSignal<DiagramState>({ status: "drawing" });
  const [diagramAttempt, setDiagramAttempt] = createSignal(0);
  createEffect(
    () => props.streaming === true || (props.kind === "mermaid" && diagram().status === "drawing") || hidden(),
    (watching) => {
      if (!watching || typeof document === "undefined") return;
      const sync = () => setHidden(document.hidden);
      sync();
      document.addEventListener("visibilitychange", sync);
      return () => {
        document.removeEventListener("visibilitychange", sync);
      };
    },
  );
  const chartSource = createMemo(() => {
    if (props.kind !== "chart") return "";
    return props.streaming ? completedLines(props.block.code) : props.block.code;
  });
  const chart = createMemo<ReturnType<typeof parseChatChart>>((previous) => {
    if (props.kind !== "chart") return null;
    if (props.streaming && hidden()) return previous ?? null;
    const source = chartSource();
    if (!source) return null;
    return props.streaming
      ? parseStreamingChatChart(source, props.block.language)
      : parseChatChart(source, props.block.language);
  });
  const chartFailed = () =>
    props.kind === "chart" &&
    !props.streaming &&
    chart() === null &&
    chatChartFenceType(props.block.language) === undefined;
  const [remoteAllowed, setRemoteAllowed] = createSignal(false);
  const remoteBlocked = () =>
    props.kind === "mermaid" &&
    props.remoteContent !== true &&
    !remoteAllowed() &&
    mermaidMayLoadRemoteContent(props.block.code);
  let diagramRun = 0;
  let lastRendered: { key: string; result: MermaidDiagram } | undefined;
  let card: HTMLElement | undefined;
  let expandButton: HTMLButtonElement | undefined;
  let resize: HTMLDivElement | undefined;
  let views: HTMLDivElement | undefined;

  const diagramRequest = createMemo(
    () => {
      const attempt = diagramAttempt();
      return props.kind === "mermaid" && !props.streaming && !remoteBlocked()
        ? { source: props.block.code, scheme: documentColorScheme(), attempt }
        : null;
    },
    {
      equals: (previous, next) =>
        previous?.source === next?.source && previous?.scheme === next?.scheme && previous?.attempt === next?.attempt,
    },
  );
  createEffect(
    () => {
      const drawn = diagramRequest();
      if (drawn === null) return null;
      const key = `${drawn.scheme}\0${drawn.attempt}\0${drawn.source}`;
      if (hidden() && lastRendered?.key !== key) return null;
      return { drawn, key };
    },
    (next) => {
      const run = ++diagramRun;
      if (next === null) return;
      if (lastRendered?.key === next.key) {
        setDiagram(lastRendered.result);
        return;
      }
      setDiagram({ status: "drawing" });
      void mermaidDiagram(next.drawn.source, next.drawn.scheme).then((result) => {
        if (run !== diagramRun) return;
        lastRendered = { key: next.key, result };
        setDiagram(result);
      });
    },
  );
  onSettled(() => () => {
    diagramRun += 1;
  });
  createSmoothHeightResize({ container: () => resize, content: () => views });

  const diagramFailure = () => {
    const state = diagram();
    return props.kind === "mermaid" &&
      !props.streaming &&
      (state.status === "invalid" || state.status === "unavailable")
      ? state
      : undefined;
  };
  const invalidDiagramMessage = () => {
    const failure = diagramFailure();
    return failure?.status === "invalid" ? failure.message : "";
  };
  const previewable = () => {
    if (props.kind === "chart") return chart() !== null;
    return !props.streaming && !diagramFailure();
  };
  const showTableTab = () => props.kind === "chart" && !props.streaming && chart() !== null;
  const chartHeading = createMemo(() => {
    const spec = chart();
    return spec ? chatChartHeading(spec, t("chat.preview.chartTitle")) : "";
  });
  const title = () => {
    if (props.kind === "html") return t("chat.preview.htmlTitle");
    if (props.kind === "chart") return chartHeading() || t("chat.preview.chartTitle");
    return t("chat.preview.mermaidTitle");
  };
  const content = (fill: boolean) => (
    <Switch>
      <Match when={props.kind === "chart" && chartView}>
        {(view) => (
          <Show when={chart()}>
            {(spec) => (
              <Errored
                fallback={
                  <p class="message-preview-status" role="status">
                    {t("chat.preview.chartInvalid")}
                  </p>
                }
              >
                <Dynamic
                  component={view()}
                  spec={spec()}
                  title={title()}
                  syncId={props.syncId}
                  streaming={props.streaming}
                  onSelectPoint={props.onQuote}
                  takeArrival={fill ? undefined : props.takeArrival}
                />
              </Errored>
            )}
          </Show>
        )}
      </Match>
      <Match when={props.kind === "html"}>
        <HtmlPreviewFrame html={props.block.code} title={title()} fill={fill} onOpenLink={props.onOpenLink} />
      </Match>
      <Match when={remoteBlocked()}>
        <div class="message-preview-remote">
          <p class="message-preview-status">{t("chat.remoteContent.diagramNotDrawn")}</p>
          <Button variant="outline" size="sm" type="button" onClick={() => setRemoteAllowed(true)}>
            {t("chat.remoteContent.loadDiagram")}
          </Button>
        </div>
      </Match>
      <Match when={diagram().status === "drawing"}>
        <p class="message-preview-status" role="status">
          {t("chat.preview.drawing")}
        </p>
      </Match>
      <Match when={diagramUrl(diagram())}>
        {(url) =>
          fill ? (
            <DiagramCanvas url={url()} title={title()} />
          ) : (
            <img class="message-preview-diagram" src={url()} alt={title()} />
          )
        }
      </Match>
    </Switch>
  );
  const previewViews = (code: JSX.Element) => (
    <div class="message-preview-resize" ref={(element) => (resize = element)}>
      <SlidingTabs.ContentSlot class="message-preview-views" ref={(element) => (views = element)}>
        <SlidingTabs.Content value="preview" class="message-preview-view">
          <Switch
            fallback={
              <div class="message-preview-body" data-preview-kind={props.kind}>
                {content(false)}
              </div>
            }
          >
            <Match when={props.kind === "mermaid"}>
              <ScrollEdges
                axis="y"
                label={title()}
                class="message-preview-scroll"
                viewClass="message-preview-body message-preview-diagram-view"
              >
                {content(false)}
              </ScrollEdges>
            </Match>
            <Match when={props.kind === "html"}>
              <ScrollEdges axis="y" label={title()} class="message-preview-scroll" viewClass="message-preview-body">
                {content(false)}
              </ScrollEdges>
            </Match>
          </Switch>
        </SlidingTabs.Content>
        <Show when={showTableTab()}>
          <SlidingTabs.Content value="table" class="message-preview-view">
            <Show when={chart()}>{(spec) => <ChartSpecTable spec={spec()} />}</Show>
          </SlidingTabs.Content>
        </Show>
        <SlidingTabs.Content value="code" class="message-preview-view">
          {code}
        </SlidingTabs.Content>
      </SlidingTabs.ContentSlot>
    </div>
  );

  const failedDiagram = (code: JSX.Element) => (
    <>
      <div class="message-preview-failure" role="status">
        <Show
          when={diagramFailure()?.status === "unavailable"}
          fallback={
            <>
              <span>{props.kind === "chart" ? t("chat.preview.chartInvalid") : t("chat.preview.diagramInvalid")}</span>
              <Show when={invalidDiagramMessage()}>
                {(message) => (
                  <pre class="message-preview-failure-detail" dir="ltr">
                    {message()}
                  </pre>
                )}
              </Show>
            </>
          }
        >
          <span>{t("chat.preview.diagramUnavailable")}</span>
          <Button type="button" variant="ghost" size="xs" onClick={() => setDiagramAttempt((attempt) => attempt + 1)}>
            {t("common.retry")}
          </Button>
        </Show>
      </div>
      {code}
    </>
  );

  return (
    <SlidingTabs.Root
      ref={card}
      class="message-preview"
      data-preview-kind={props.kind}
      value={view() === "table" && !showTableTab() ? "preview" : view()}
      onChange={(value: string) => setView(value === "code" ? "code" : value === "table" ? "table" : "preview")}
    >
      <CodeBlock
        block={props.block}
        copyText={props.copyText}
        document={props.document}
        streaming={props.streaming}
        canWrap={!previewable() || view() === "code"}
        previewTitle={view() !== "code" ? chartHeading() : undefined}
        actions={
          <Show when={previewable()}>
            <SlidingTabs.List class="message-preview-switch" aria-label={t("chat.preview.switchLabel")}>
              <SlidingTabs.Trigger value="preview">{t("chat.preview.preview")}</SlidingTabs.Trigger>
              <Show when={showTableTab()}>
                <SlidingTabs.Trigger value="table">{t("chat.preview.table")}</SlidingTabs.Trigger>
              </Show>
              <SlidingTabs.Trigger value="code">{t("chat.preview.code")}</SlidingTabs.Trigger>
            </SlidingTabs.List>
          </Show>
        }
        trailingActions={
          <Show when={previewable()}>
            <Button
              ref={expandButton}
              type="button"
              variant="ghost"
              size="xs"
              class="message-code-copy message-preview-expand"
              data-cuelume-open=""
              onClick={() => setExpanded(true)}
            >
              <Maximize2 aria-hidden="true" />
              <span>{t("chat.preview.expandLabel")}</span>
            </Button>
          </Show>
        }
        body={previewable() ? previewViews : diagramFailure() || chartFailed() ? failedDiagram : undefined}
      />
      <Show when={expanded() && previewable()}>
        <PreviewDialog
          title={title()}
          kind={props.kind}
          origin={() => card}
          onClosed={() => {
            setExpanded(false);
            if (expandButton?.isConnected) expandButton.focus({ preventScroll: true });
          }}
        >
          {content(true)}
        </PreviewDialog>
      </Show>
    </SlidingTabs.Root>
  );
}

function diagramUrl(state: DiagramState): string | undefined {
  return state.status === "ready" ? state.url : undefined;
}

const CONTENT_FADE_IN: KeyframeAnimationOptions = { ...IMAGE_FADE_IN, delay: 90, fill: "backwards" };
const CONTENT_FADE_OUT: KeyframeAnimationOptions = { duration: 120, easing: "linear", fill: "forwards" };

function PreviewDialog(props: {
  title: string;
  kind: CodePreviewKind;
  origin: () => HTMLElement | undefined;
  onClosed: () => void;
  children: JSX.Element;
}) {
  const { t } = useText();
  let backdrop: HTMLElement | undefined;
  let surface: HTMLElement | undefined;
  let body: HTMLDivElement | undefined;
  let frame: number | undefined;
  let closing = false;
  const animations: Animation[] = [];

  const cancelAnimations = () => {
    for (const animation of animations) animation.cancel();
    animations.length = 0;
  };

  const originTransform = (): string | undefined => {
    const origin = props.origin();
    if (!surface || !origin?.isConnected || prefersReducedMotion()) return undefined;
    const from = origin.getBoundingClientRect();
    const to = surface.getBoundingClientRect();
    if (!from.width || !from.height || !to.width || !to.height) return undefined;
    const x = from.left - to.left;
    const y = from.top - to.top;
    return `translate(${x}px, ${y}px) scale(${from.width / to.width}, ${from.height / to.height})`;
  };

  const open = () => {
    frame = undefined;
    if (closing) return;
    if (!surface?.isConnected || !backdrop) {
      frame = requestAnimationFrame(open);
      return;
    }
    const from = originTransform();
    surface.dataset.shown = "";
    animations.push(backdrop.animate([{ opacity: 0 }, { opacity: 1 }], BACKDROP_IN));
    if (from) {
      animations.push(surface.animate([{ transform: from }, { transform: "none" }], ZOOM_IN));
      if (body) animations.push(body.animate([{ opacity: 0 }, { opacity: 1 }], CONTENT_FADE_IN));
    } else {
      animations.push(surface.animate([{ opacity: 0 }, { opacity: 1 }], IMAGE_FADE_IN));
    }
  };

  const close = () => {
    if (closing) return;
    closing = true;
    if (!surface?.isConnected || !backdrop || animations.length === 0) {
      props.onClosed();
      return;
    }
    const { transform, opacity } = getComputedStyle(surface);
    const backdropOpacity = getComputedStyle(backdrop).opacity;
    const bodyOpacity = body && getComputedStyle(body).opacity;
    cancelAnimations();
    const to = originTransform();
    animations.push(backdrop.animate([{ opacity: backdropOpacity }, { opacity: 0 }], BACKDROP_OUT));
    if (to) {
      animations.push(
        surface.animate([{ transform }, { transform: to }], ZOOM_OUT),
        surface.animate([{ opacity }, { opacity, offset: 0.6 }, { opacity: 0 }], {
          duration: ZOOM_OUT_DURATION,
          fill: "forwards",
        }),
      );
    } else {
      animations.push(
        surface.animate(
          [
            { transform, opacity },
            { transform, opacity: 0 },
          ],
          CONTENT_FADE_OUT,
        ),
      );
    }
    if (body && bodyOpacity)
      animations.push(body.animate([{ opacity: bodyOpacity }, { opacity: 0 }], CONTENT_FADE_OUT));
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (surface?.isConnected) props.onClosed();
    });
  };

  onSettled(() => {
    open();
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      cancelAnimations();
    };
  });

  return (
    <Dialog.Root open onOpenChange={(isOpen) => !isOpen && close()}>
      <Dialog.Portal>
        <Dialog.Overlay ref={backdrop} class="message-preview-backdrop">
          <Dialog.Content ref={surface} class="message-preview-dialog" as="section">
            <header class="message-preview-dialog-header">
              <Dialog.Title class="message-preview-dialog-title">{props.title}</Dialog.Title>
              <Button
                variant="ghost"
                size="icon-sm"
                type="button"
                aria-label={t("common.close")}
                title={t("common.close")}
                data-cuelume-tap="close"
                onClick={close}
              >
                <CloseIcon />
              </Button>
            </header>
            <div ref={(element) => (body = element)} class="message-preview-dialog-body" data-preview-kind={props.kind}>
              {props.children}
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function HtmlPreviewFrame(props: { html: string; title: string; fill: boolean; onOpenLink: (url: string) => void }) {
  const [height, setHeight] = createSignal<number>();
  const [viewportSized, setViewportSized] = createSignal(false);
  let frame: HTMLIFrameElement | undefined;
  let pageBeforeFrameGrew: number | undefined;
  let observedPage: HTMLElement | undefined;
  let resize: ResizeObserver | undefined;
  const measure = () => {
    const root = frame?.contentDocument?.documentElement;
    const view = frame?.contentWindow;
    if (!root || !view) return;
    const scrollbar = Math.max(0, view.innerHeight - root.clientHeight);
    const page = root.getBoundingClientRect().height;
    if (pageBeforeFrameGrew !== undefined && page > pageBeforeFrameGrew + 0.5) setViewportSized(true);
    const next = Math.min(Math.ceil(page + scrollbar), CHAT_VISUAL_MAX_HEIGHT);
    const current = height();
    pageBeforeFrameGrew = next > (current ?? view.innerHeight) ? page : undefined;
    if (current !== undefined && next < current && current - next <= 1) return;
    setHeight(next);
  };
  const applyChatText = () => {
    const root = frame?.contentDocument?.documentElement;
    if (!frame || !root) return;
    const text = getComputedStyle(frame);
    const lineHeight = Number.parseFloat(text.lineHeight) / Number.parseFloat(text.fontSize);
    root.style.setProperty(CHAT_HTML_PREVIEW_TEXT_PROPERTIES.fontFamily, text.fontFamily);
    root.style.setProperty(CHAT_HTML_PREVIEW_TEXT_PROPERTIES.fontSize, text.fontSize);
    root.style.setProperty(
      CHAT_HTML_PREVIEW_TEXT_PROPERTIES.lineHeight,
      Number.isFinite(lineHeight) ? String(lineHeight) : "normal",
    );
    measure();
  };
  const openLink = (event: MouseEvent) => {
    const page = frame?.contentDocument;
    if (!page) return;
    const path = event.composedPath();
    const link = [...page.querySelectorAll("a, area")].find((anchor) => path.includes(anchor));
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      page.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView();
      return;
    }
    const url = safeBrowserUrl(href);
    if (url) props.onOpenLink(url);
  };
  const passDragToChat = (event: DragEvent) => {
    frame?.dispatchEvent(new DragEvent("dragenter", { bubbles: true, dataTransfer: event.dataTransfer }));
  };
  const observePage = () => {
    const root = frame?.contentDocument?.documentElement;
    if (!resize || !root || root === observedPage) return;
    if (observedPage) resize.unobserve(observedPage);
    observedPage = root;
    resize.observe(root);
  };
  onSettled(() => {
    const pageResize = new ResizeObserver(measure);
    const textStyle = new MutationObserver(applyChatText);
    resize = pageResize;
    if (frame) {
      pageResize.observe(frame);
      textStyle.observe(frame.ownerDocument.documentElement, { attributes: true });
    }
    observePage();
    return () => {
      resize = undefined;
      observedPage = undefined;
      pageResize.disconnect();
      textStyle.disconnect();
    };
  });
  return (
    <iframe
      ref={(element) => (frame = element)}
      class="message-preview-frame"
      title={props.title}
      sandbox="allow-same-origin"
      referrerpolicy="no-referrer"
      srcdoc={chatHtmlPreviewDocument(props.html, { chatText: true })}
      style={props.fill || height() === undefined ? undefined : `--message-preview-height: ${height()}px`}
      data-viewport-sized={!props.fill && viewportSized() ? "" : undefined}
      onLoad={() => {
        pageBeforeFrameGrew = undefined;
        setViewportSized(false);
        observePage();
        applyChatText();
        const page = frame?.contentDocument;
        page?.addEventListener("click", openLink);
        page?.addEventListener("dragover", passDragToChat);
        if (page) copyPreviewStructure(page);
      }}
    />
  );
}
