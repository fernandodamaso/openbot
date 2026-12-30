import { TERMINAL_INPUT_LIMIT, type TerminalOutput, type TerminalSnapshot } from "@openbot/contracts/ipc";
import {
  Alert,
  AlertActions,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Button,
  RotateCcw,
  TriangleAlert,
  X,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import "./terminal.css";
import { type ITheme, Terminal } from "@xterm/xterm";
import { createSignal, onSettled, Show } from "solid-js";
import { terminalPort } from "./terminal-port";

export interface AgentTerminalPaneProps {
  agentId: string;
  onClosePanel: () => void;
  resizer?: JSX.Element | undefined;
}

const SEE_THROUGH = "rgba(0, 0, 0, 0)";
const TERMINAL_THEME_ATTRIBUTES = [
  "data-openbot-color-scheme",
  "data-openbot-window-glass",
  "data-openbot-custom-code-font",
  "style",
];
const RGB_COLOR =
  /^rgba?\(\s*(\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(\d+(?:\.\d+)?)(?:\s*(?:,|\/)\s*(\d*(?:\.\d+)?)(%?))?\s*\)$/u;

interface Rgba {
  red: number;
  green: number;
  blue: number;
  alpha: number;
}

let sharedPixelContext: CanvasRenderingContext2D | null | undefined;
let sharedPixelDocument: Document | undefined;

function inputParts(data: string): string[] {
  const parts: string[] = [];
  let start = 0;
  while (start < data.length) {
    let end = Math.min(data.length, start + TERMINAL_INPUT_LIMIT);
    const last = data.charCodeAt(end - 1);
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    parts.push(data.slice(start, end));
    start = end;
  }
  return parts;
}

function rgbaText({ red, green, blue, alpha }: Rgba): string {
  return `rgba(${red}, ${green}, ${blue}, ${alpha.toFixed(3)})`;
}

function parseRgbColor(color: string): Rgba | null {
  const trimmed = color.trim();
  if (trimmed === "transparent") return { red: 0, green: 0, blue: 0, alpha: 0 };
  const match = RGB_COLOR.exec(trimmed);
  if (!match) return null;
  const red = Math.min(255, Math.max(0, Math.round(Number(match[1]))));
  const green = Math.min(255, Math.max(0, Math.round(Number(match[2]))));
  const blue = Math.min(255, Math.max(0, Math.round(Number(match[3]))));
  const rawAlpha = match[4];
  let alpha = 1;
  if (rawAlpha !== undefined) {
    const numeric = Number(rawAlpha);
    if (!Number.isFinite(numeric)) return null;
    alpha = Math.min(1, Math.max(0, match[5] === "%" ? numeric / 100 : numeric));
  }
  return { red, green, blue, alpha };
}

function pixelContext(): CanvasRenderingContext2D | null {
  if (sharedPixelContext !== undefined && sharedPixelDocument === document) {
    return sharedPixelContext;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  sharedPixelDocument = document;
  sharedPixelContext = canvas.getContext("2d", { willReadFrequently: true });
  return sharedPixelContext;
}

function resolveColor(color: string): Rgba {
  const trimmed = color.trim();
  if (!trimmed) return { red: 0, green: 0, blue: 0, alpha: 0 };
  const parsed = parseRgbColor(trimmed);
  if (parsed) return parsed;
  const context = pixelContext();
  if (!context) return { red: 0, green: 0, blue: 0, alpha: 0 };
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = SEE_THROUGH;
  context.fillStyle = trimmed;
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data;
  return { red, green, blue, alpha: alpha / 255 };
}

function surfaceColor(element: HTMLElement): string {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor;
    if (color && color !== "transparent" && !/rgba\([^)]*,\s*0\)$/u.test(color)) return color;
  }
  return getComputedStyle(document.body).backgroundColor;
}

function backgroundReport(element: HTMLElement): string {
  const { red, green, blue } = resolveColor(surfaceColor(element));
  const channel = (value: number) => (value * 257).toString(16).padStart(4, "0");
  return `\u001b]11;rgb:${channel(red)}/${channel(green)}/${channel(blue)}\u001b\\`;
}

function paletteTheme(element: HTMLElement): ITheme {
  const probe = document.createElement("span");
  probe.hidden = true;
  element.append(probe);
  const token = (name: string) => {
    probe.style.color = `var(${name})`;
    return resolveColor(getComputedStyle(probe).color);
  };
  const withOpacity = (value: Rgba, opacity = 1) => rgbaText({ ...value, alpha: value.alpha * opacity });
  const color = (name: string) => withOpacity(token(name));
  const surface = rgbaText({ ...resolveColor(surfaceColor(element)), alpha: 1 });
  const foreground = color("--openbot-text-primary");
  const mutedValue = token("--openbot-text-muted");
  const muted = withOpacity(mutedValue);
  const danger = color("--openbot-danger-text");
  const success = color("--openbot-success-text");
  const accent = color("--openbot-accent-text");
  const warning = color("--openbot-warning-text");
  const selection = color("--openbot-bg-control-active");
  const slider = withOpacity(mutedValue, 0.25);
  const sliderHover = withOpacity(mutedValue, 0.4);
  const sliderActive = withOpacity(mutedValue, 0.5);
  probe.remove();
  return {
    background: SEE_THROUGH,
    foreground,
    cursor: foreground,
    cursorAccent: surface,
    selectionBackground: selection,
    scrollbarSliderBackground: slider,
    scrollbarSliderHoverBackground: sliderHover,
    scrollbarSliderActiveBackground: sliderActive,
    black: muted,
    brightBlack: muted,
    red: danger,
    brightRed: danger,
    green: success,
    brightGreen: success,
    yellow: warning,
    brightYellow: warning,
    blue: accent,
    brightBlue: accent,
    magenta: accent,
    brightMagenta: accent,
    cyan: accent,
    brightCyan: accent,
    white: foreground,
    brightWhite: foreground,
  };
}

function sameTheme(left: ITheme, right: ITheme): boolean {
  const leftEntries = Object.entries(left);
  const rightValues = new Map(Object.entries(right));
  if (leftEntries.length !== rightValues.size) return false;
  return leftEntries.every(([key, value]) => rightValues.get(key) === value);
}

export default function AgentTerminalPane(props: AgentTerminalPaneProps) {
  const { t, errorMessage } = useText();
  const [cwd, setCwd] = createSignal("");
  const [exitCode, setExitCode] = createSignal<number | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);
  let pane: HTMLElement | undefined;
  let host: HTMLDivElement | undefined;
  let terminal: Terminal | undefined;
  let fit: FitAddon | undefined;
  let seq = 0;
  let synced = false;
  let replaying = false;

  const fitScreen = () => {
    if (terminal?.element?.clientWidth) fit?.fit();
  };

  const show = (snapshot: TerminalSnapshot) => {
    setCwd(snapshot.cwd);
    const screen = terminal;
    if (!screen) return;
    synced = true;
    if (snapshot.seq === seq) return;
    seq = snapshot.seq;
    screen.reset();
    replaying = true;
    screen.write(snapshot.data, () => {
      if (terminal === screen) replaying = false;
    });
  };

  const open = () => {
    const screen = terminal;
    if (!screen) return;
    setFailure(null);
    synced = false;
    terminalPort()
      .terminal.open({ agentId: props.agentId, cols: screen.cols, rows: screen.rows })
      .then((snapshot) => {
        if (snapshot.running) setExitCode(null);
        show(snapshot);
        screen.focus();
      })
      .catch((error: unknown) => setFailure(errorMessage(error, t("error.agent.terminalFailed"))));
  };

  const restart = () => {
    terminal?.reset();
    open();
  };

  onSettled(() => {
    if (!pane || !host) return;
    const element = host;
    const panel = pane;
    const monoFont = () => getComputedStyle(panel).getPropertyValue("--openbot-font-mono").trim() || "monospace";
    let currentTheme = paletteTheme(element);
    const screen = new Terminal({
      allowProposedApi: false,
      allowTransparency: true,
      convertEol: false,
      cursorBlink: true,
      cursorInactiveStyle: "outline",
      fontFamily: monoFont(),
      fontSize: 12,
      lineHeight: 1.2,
      scrollback: 5_000,
      theme: currentTheme,
    });
    const addon = new FitAddon();
    screen.loadAddon(addon);
    screen.open(element);
    screen.element?.querySelector<HTMLElement>(".xterm-viewport")?.style.setProperty("background-color", SEE_THROUGH);
    terminal = screen;
    fit = addon;
    fitScreen();

    const port = terminalPort().terminal;
    const input = screen.onData((data) => {
      if (replaying || exitCode() !== null) return;
      for (const part of inputParts(data)) {
        void port.write({ agentId: props.agentId, data: part }).catch(() => undefined);
      }
    });
    const backgroundQuery = screen.parser.registerOscHandler(11, (data) => {
      if (data !== "?") return false;
      if (!replaying && exitCode() === null) {
        void port.write({ agentId: props.agentId, data: backgroundReport(element) }).catch(() => undefined);
      }
      return true;
    });
    const resize = screen.onResize(({ cols, rows }) => {
      if (exitCode() === null) void port.resize({ agentId: props.agentId, cols, rows }).catch(() => undefined);
    });
    const stopOutput = port.onOutput((output: TerminalOutput) => {
      if (!synced || output.agentId !== props.agentId || output.seq <= seq) return;
      seq = output.seq;
      screen.write(output.data);
    });
    const stopExit = port.onExit((exit) => {
      if (exit.agentId === props.agentId) setExitCode(exit.exitCode);
    });

    const observer = new ResizeObserver(() => fitScreen());
    observer.observe(element);

    const retheme = () => {
      const nextTheme = paletteTheme(element);
      if (!sameTheme(currentTheme, nextTheme)) {
        currentTheme = nextTheme;
        screen.options.theme = nextTheme;
      }
      const font = monoFont();
      if (screen.options.fontFamily === font) return;
      screen.options.fontFamily = font;
      fitScreen();
    };
    const scheme = new MutationObserver(retheme);
    scheme.observe(document.documentElement, { attributes: true, attributeFilter: TERMINAL_THEME_ATTRIBUTES });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", retheme);

    open();

    return () => {
      media.removeEventListener("change", retheme);
      scheme.disconnect();
      observer.disconnect();
      stopOutput();
      stopExit();
      input.dispose();
      backgroundQuery.dispose();
      resize.dispose();
      screen.dispose();
      terminal = undefined;
      fit = undefined;
    };
  });

  return (
    <aside
      ref={pane}
      id="agent-terminal-panel"
      class="browser-panel agent-terminal-pane"
      aria-label={t("conversation.sidePanel.pane.terminal")}
    >
      {props.resizer}
      <header class="file-preview-header side-panel-pane-header">
        <span class="agent-terminal-cwd" title={cwd()}>
          {cwd()}
        </span>
        <Button
          type="button"
          variant="ghost"
          class="browser-toolbar-button side-panel-pane-close"
          aria-label={t("conversation.sidePanel.closePanel")}
          onClick={() => props.onClosePanel()}
        >
          <X class="browser-toolbar-icon" />
        </Button>
      </header>
      <Show when={failure()}>
        {(message) => (
          <Alert tone="danger" role="alert" class="agent-terminal-alert" report={false}>
            <AlertIcon>
              <TriangleAlert aria-hidden="true" />
            </AlertIcon>
            <AlertContent>
              <AlertDescription>{message()}</AlertDescription>
            </AlertContent>
            <AlertActions>
              <Button type="button" variant="secondary" size="sm" onClick={() => open()}>
                <RotateCcw aria-hidden="true" />
                {t("conversation.terminal.restart")}
              </Button>
            </AlertActions>
          </Alert>
        )}
      </Show>
      <div ref={host} class="agent-terminal-host" />
      <Show when={exitCode() !== null}>
        <div class="agent-terminal-exit" role="status">
          <span>{t("conversation.terminal.exited", { code: String(exitCode() ?? 0) })}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => restart()}>
            <RotateCcw aria-hidden="true" />
            {t("conversation.terminal.restart")}
          </Button>
        </div>
      </Show>
    </aside>
  );
}
