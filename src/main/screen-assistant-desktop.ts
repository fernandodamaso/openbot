import { randomUUID } from "node:crypto";
import type { ChatWindowTarget } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { containsSecret, createOpenBotLogger, redactSecrets } from "@openbot/logging";
import { Effect, Fiber, Option, Result } from "effect";
import type { Point, Rectangle } from "electron";
import { ClientComputerFailed } from "../backend/agent/client-computer-tools";
import { type RemoteComputerUse, type RemoteComputerUseAgent, remoteComputerUseId } from "./client-computer-use";
import { type DriverWindow, readWindows } from "./computer-use-target-window";
import { type AppMenus, macAppMenus } from "./mac-app-menu";
import { installedMacApps } from "./mac-installed-apps";
import { isFrontmostMacApp } from "./mac-panel-activation";
import { macWheelReversed } from "./mac-scroll-direction";
import { matchingButton, type ScreenButton, screenButtons, windowWithoutTextField } from "./screen-assistant-buttons";
import { navigationKey } from "./screen-assistant-local";
import { type AssistantAction, type AssistantBrowserContext, plainClick } from "./screen-assistant-plan";
import { DriverRefusal, driverRefusal } from "./screen-assistant-refusal";
import { gridToDesktop, holdsPoint, rectangleCenter, rectanglesOverlap, sameRectangle } from "./screen-geometry";

export interface AssistantDesktopOptions {
  driver: Pick<
    RemoteComputerUse,
    | "available"
    | "stopped"
    | "windowWidth"
    | "windowElements"
    | "call"
    | "launchApp"
    | "stop"
    | "releaseSession"
    | "finishActions"
  > &
    Partial<Pick<RemoteComputerUse, "browserState" | "browserCdp" | "pidWindows">>;
  nativeButtons?: () => boolean;
  frontmostApp?: (pid: number) => boolean;
  wheelReversed?: (pid: number) => Effect.Effect<boolean>;
  installedApps?: () => Effect.Effect<readonly string[]>;
  menus?: AppMenus;
  windows: () => Effect.Effect<unknown, unknown>;
  toDesktop: (rect: Rectangle) => Rectangle;
  fromDesktop: (rect: Rectangle) => Rectangle;
  coveringWindows: () => ReadonlySet<number>;
  display: Rectangle;
  target: ChatWindowTarget;
  agentName: string;
  permitted: () => boolean;
  openPage?: (url: string) => Effect.Effect<void, unknown>;
  linkBrowser?: () => string;
}

export type AssistantTarget = Pick<DriverWindow, "pid" | "windowId" | "appName" | "bounds" | "title"> & {
  topmost?: boolean;
  pidKeyWindow?: boolean;
};

export interface PreparedClick {
  target: AssistantTarget;
  width: number;
}

function consecutiveInput(action: AssistantAction): boolean {
  if (action.kind === "click") return plainClick(action);
  return action.kind === "type" || navigationKey(action);
}

export function inputFollowsInOrder(action: AssistantAction, next: AssistantAction): boolean {
  if (opensInput(action)) return false;
  if (next.kind === "type" || next.kind === "key") return action.kind === "key" || consecutiveInput(action);
  return consecutiveInput(action) && consecutiveInput(next);
}

const DRAG_MS = 240;
const DRAG_STEPS = 20;
const INPUT_SHORTCUTS = new Set(["l", "t", "n", "f"]);

function opensInput(action: AssistantAction): boolean {
  if (action.kind !== "key" || action.modifiers?.length !== 1) return false;
  const [modifier] = action.modifiers;
  return (modifier === "cmd" || modifier === "ctrl") && INPUT_SHORTCUTS.has(action.name);
}

type KeyboardFollow = "window" | "app";

export function keyboardFollow(previous: AssistantAction | undefined, action: AssistantAction): KeyboardFollow | null {
  if (!previous || (action.kind !== "key" && action.kind !== "type")) return null;
  if (opensInput(previous)) return "app";
  return previous.kind === "type" ? "window" : null;
}

function attachedPopover(window: AssistantTarget | undefined, parent: AssistantTarget | undefined): boolean {
  if (!window || !parent || window.title || !parent.title || window.pid !== parent.pid) return false;
  return rectanglesOverlap(window.bounds, parent.bounds);
}

export function needsSystemPointer(action: AssistantAction): boolean {
  return process.platform === "darwin" && action.kind === "click" && Boolean(action.modifier);
}

const logger = createOpenBotLogger("screen-assistant");
const opposite = { up: "down", down: "up", left: "right", right: "left" } as const;
const sensitiveApp =
  /(?:securityagent|terminal|iterm|\b(?:u?xterm|u?rxvt|mintty|terminator|tilix|guake|yakuake|tilda|sakura|foot)\b|powershell|^pwsh|command prompt|^cmd(?:\.exe)?$|script editor|automator|keychain access|passwords|1password|bitwarden|authenticator|lastpass|dashlane|keepass|proton pass|nordpass|enpass|console|konsole|warp|wezterm|tabby|alacritty|kitty|ghostty|hyper|system settings|system preferences|systemsettings|^(?:control|mmc)(?:\.exe)?$|credentialuibroker|^consent(?:\.exe)?$|activity monitor|disk utility|task manager|taskmgr|regedit|registry editor|systemeinstellungen|ustawienia systemowe|réglages système|ajustes del sistema|ajustes do sistema|definições do sistema|impostazioni di sistema|systeeminstellingen|sistem ayarları|pengaturan sistem|системные настройки|إعدادات النظام|הגדרות המערכת|システム設定|시스템 설정|系统设置|系統設定|การตั้งค่าระบบ)/iu;
const settingsApp =
  /^(?:settings|einstellungen|ustawienia|paramètres|configuración|configurações|definições|impostazioni|instellingen|ayarlar|setelan|pengaturan|параметры|الإعدادات|הגדרות|設定|설정|设置|การตั้งค่า)$/iu;
const chromiumBrowser =
  /^(?:google chrome(?: (?:beta|dev|canary|for testing))?|chrome|chromium|arc|dia|comet|brave|brave browser|microsoft edge(?: (?:beta|dev|canary))?|msedge|opera|vivaldi)$/iu;
const otherBrowser = /^(?:safari|safari technology preview|zen|zen browser|firefox|mozilla firefox|orion|browser)$/iu;
const appAliases = new Map([
  ["chrome", "google chrome"],
  ["edge", "microsoft edge"],
  ["msedge", "microsoft edge"],
  ["brave", "brave browser"],
  ["vs code", "visual studio code"],
  ["vscode", "visual studio code"],
  ["code", "visual studio code"],
  ["word", "microsoft word"],
  ["winword", "microsoft word"],
  ["excel", "microsoft excel"],
  ["powerpoint", "microsoft powerpoint"],
  ["powerpnt", "microsoft powerpoint"],
  ["outlook", "microsoft outlook"],
  ["olk", "microsoft outlook"],
  ["teams", "microsoft teams"],
  ["ms-teams", "microsoft teams"],
  ["zoom", "zoom.us"],
]);
const isSensitiveApp = (name: string) => sensitiveApp.test(name) || settingsApp.test(name);
const refusesName = (name: string) => isSensitiveApp(name) || /openbot/iu.test(name);
const offLimits = ({ pid, appName }: AssistantTarget) => pid === process.pid || isSensitiveApp(appName);
const systemDialogApp = "UserNotificationCenter";
const WINDOW_RETURN_MS = 3_000;
const WINDOW_RETURN_POLL_MS = 100;
const WINDOW_RAISE_MS = 1_000;
const WINDOW_INPUT_RETURN_MS = 700;
const WINDOW_EDGE = 8;
const PAGE_OPEN_MS = 3_000;
const PAGE_BEHIND_MS = 800;
const PAGE_SAME_TITLE_MS = 1_500;
const PAGE_WINDOW_MS = 600;

export interface WindowRaise {
  used: boolean;
}
const changed = () => new Error(sourceText("error.computerUse.changed"));
const unavailable = () => new Error(sourceText("error.computerUse.enable"));

export class StepRefusal extends Error {
  constructor(
    message: string,
    readonly advice: string,
  ) {
    super(message);
  }
}

const refused = (advice: string) => new StepRefusal(sourceText("error.computerUse.assistantFailed"), advice);
const protectedApp = () =>
  new StepRefusal(
    sourceText("error.computerUse.protectedApp"),
    "Glide cannot control OpenBot, password managers, terminals, or system settings and tools. Send no input to them. If the request is about a different app, focus or launch that app. Otherwise tell the user the exact step to do and mark the visible control, with no actions.",
  );
const PAGE_FAILED = "The page did not open. Use the browser that is open, or tell the user the address.";
const KEY_NOT_ALLOWED =
  "Glide cannot press that system shortcut. Use a visible control or a menu, or tell the user the exact keys to press.";
const TEXT_NOT_ALLOWED =
  "Glide does not type passwords, keys, tokens, or script and file addresses. Ask the user to type this text, and mark the field.";
const TAB_NOT_REACHABLE = "Glide cannot reach that browser tab by its number. Click the visible tab, or tell the user.";
const FRAME_TOO_SMALL = "That window frame is too small. Use a larger frame.";
const permissionRequest = () => new Error(sourceText("error.computerUse.permissionRequest"));
export const promptInTheWay = () => new Error(sourceText("error.computerUse.promptInTheWay"));
const KEPT_WIDTH_MS = 30_000;
const BROWSER_CONTEXT_MS = 2_000;
const BROWSER_BINDING_MS = 60_000;
const BROWSER_MISS_MS = 30_000;
const MAX_BROWSER_TABS = 12;

function safeBrowserUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !URL.canParse(raw)) return undefined;
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
  parsed.username = "";
  parsed.password = "";
  if (parsed.search.length > 80) parsed.search = "";
  if (parsed.hash.length > 80) parsed.hash = "";
  return redactSecrets(parsed.toString()).slice(0, 240);
}

interface BrowserTargetBinding {
  targetId: string;
  activeTabId: string | null;
  tabs: Map<number, string>;
  positions: Map<number, number>;
}

const READ_PAGE_EXPRESSION =
  "(document.body && typeof document.body.innerText === 'string' ? document.body.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, 4000)";

function parseBrowserContext(raw: unknown): {
  context: AssistantBrowserContext;
  binding: BrowserTargetBinding | null;
} | null {
  if (!isDynamicRecord(raw) || !Array.isArray(raw.tabs)) return null;
  const tabs: Array<{ id: number; title: string; active: boolean }> = [];
  const bindingTabs = new Map<number, string>();
  const positions = new Map<number, number>();
  const targetId = typeof raw.target_id === "string" && raw.target_id.trim() ? raw.target_id : null;
  let activeUrl: string | undefined;
  let activeTitle: string | undefined;
  let activeTabId: string | null = null;
  let position = 0;
  for (const entry of raw.tabs) {
    if (!isDynamicRecord(entry)) continue;
    position += 1;
    const title = typeof entry.title === "string" ? redactSecrets(entry.title.trim()).slice(0, 100) : "";
    const active = entry.active === true;
    const rawTabId = typeof entry.tab_id === "string" && entry.tab_id.trim() ? entry.tab_id : null;
    if (active) {
      activeUrl = safeBrowserUrl(entry.url);
      if (title) activeTitle = title;
      if (rawTabId && activeUrl) activeTabId = rawTabId;
    }
    if (title && tabs.length < MAX_BROWSER_TABS) {
      const id = tabs.length + 1;
      tabs.push({ id, title, active });
      if (rawTabId) bindingTabs.set(id, rawTabId);
      positions.set(id, position);
    }
  }
  if (!activeUrl && !tabs.length) return null;
  return {
    context: {
      ...(activeUrl ? { url: activeUrl } : {}),
      ...(activeTitle ? { title: activeTitle } : {}),
      ...(tabs.length ? { tabs } : {}),
    },
    binding: targetId ? { targetId, activeTabId, tabs: bindingTabs, positions } : null,
  };
}

function extractCdpString(raw: unknown): string | null {
  if (!isDynamicRecord(raw)) return null;
  const outer = isDynamicRecord(raw.result) ? raw.result : raw;
  const inner = isDynamicRecord(outer.result) ? outer.result : outer;
  if (typeof inner.value === "string") return inner.value;
  if (typeof raw.value === "string") return raw.value;
  return null;
}
function missingScreenshot({ message }: { message: string }) {
  return message.includes("get_window_state(") && /screenshot/iu.test(message);
}
function staleElement({ message }: { message: string }) {
  return /\bstale\b/iu.test(message);
}

const OCCLUDED_POPUP = /^target_occluded:\s*popup window (\d+) of the same app lies over the point\b/iu;

function occludedPopupId({ message }: { message: string }): number | null {
  const match = OCCLUDED_POPUP.exec(message);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function actionWait(waitForChange: boolean | undefined) {
  return process.platform !== "darwin" || waitForChange ? {} : { post_action_wait: "none" };
}

export class TextFieldLeft extends Error {}

const driverFailure =
  (tool: string) =>
  ({ message }: { message: string }) => {
    if (message.startsWith("That window is a system security or consent prompt")) return permissionRequest();
    if (
      message.startsWith("Background drag is unavailable") ||
      (message.startsWith("background_unavailable:") && /\bdrag\b/iu.test(message))
    )
      return new Error(sourceText("error.computerUse.backgroundDrag"));
    const refusal = driverRefusal(tool, message, sourceText("error.computerUse.assistantFailed"));
    logger.warn("The driver refused a Glide action.", {
      tool,
      input: refusal.input,
      reason: redactSecrets(message).slice(0, 300),
    });
    return refusal;
  };

const untilWindowReturns = Effect.fn("ScreenAssistant.untilWindowReturns")(function* <A>(
  check: Effect.Effect<A, Error>,
  waitMs = WINDOW_RETURN_MS,
) {
  const deadline = performance.now() + waitMs;
  for (;;) {
    const result = yield* Effect.result(check);
    if (Result.isSuccess(result)) return result.success;
    if (result.failure.message !== changed().message || performance.now() >= deadline)
      return yield* Effect.fail(result.failure);
    yield* Effect.sleep(WINDOW_RETURN_POLL_MS);
  }
});

export function sameAssistantWindow(a: AssistantTarget, b: AssistantTarget): boolean {
  return a.title === b.title && retitledWindow(a, b);
}

export function retitledWindow(a: AssistantTarget, b: AssistantTarget): boolean {
  return a.pid === b.pid && a.windowId === b.windowId && a.appName === b.appName && sameRectangle(a.bounds, b.bounds);
}

function shownAppName({ appName, title }: DriverWindow): string {
  if (!/^applicationframehost(?:\.exe)?$/iu.test(appName)) return appName;
  return title.split(" - ").at(-1)?.trim() || appName;
}

function programName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\.(?:app|exe)$/u, "");
}

function productName(name: string): string {
  const program = programName(name);
  return appAliases.get(program) ?? program;
}

function matchesApp(target: AssistantTarget, name: string): boolean {
  return productName(target.appName) === productName(name);
}

export function isBrowserWindow({ appName }: AssistantTarget): boolean {
  const program = programName(appName);
  return chromiumBrowser.test(program) || otherBrowser.test(program);
}

function pointInWindow(display: Rectangle, target: Rectangle, width: number, at: Point) {
  if (at.x >= 1000 || at.y >= 1000) return null;
  const spot = gridToDesktop(display, at);
  if (!holdsPoint(target, spot)) return null;
  const scale = width / target.width;
  return {
    x: Math.min(width - 1, Math.round((spot.x - target.x) * scale)),
    y: Math.min(Math.ceil(target.height * scale) - 1, Math.round((spot.y - target.y) * scale)),
  };
}

export function pointsOf(action: AssistantAction): Point[] {
  if (action.kind === "drag") return [action, { x: action.x2, y: action.y2 }];
  return action.kind === "click" || action.kind === "scroll" ? [action] : [];
}

export class ScreenAssistantDesktop {
  readonly #options: AssistantDesktopOptions;
  #display: Rectangle;
  #agent: RemoteComputerUseAgent;
  #scrollSize: (PreparedClick & { expires: number; reversed: boolean }) | null = null;
  #browserCache: {
    key: string;
    value: AssistantBrowserContext | null;
    binding: BrowserTargetBinding | null;
    expires: number;
    bindingExpires: number;
  } | null = null;
  #keptWidth: (PreparedClick & { expires: number }) | null = null;
  #passedPopover: number | null = null;
  #coveredAreas: Rectangle[] = [];
  #systemPrompts: Rectangle[] = [];
  #pageOnOtherDisplay = false;
  #appOnOtherDisplay: { appName: string; bounds: Rectangle } | null = null;
  #openApps: string[] = [];

  constructor(options: AssistantDesktopOptions) {
    this.#options = options;
    this.#display = options.display;
    this.#agent = {
      serverId: `screen-${randomUUID()}`,
      agentId: options.target.agentId,
      agentName: options.agentName,
      agentColor: null,
    };
  }

  setDisplay(display: Rectangle): void {
    this.#display = display;
    this.#forgetWindows();
    this.#coveredAreas = [];
    this.#systemPrompts = [];
    this.#pageOnOtherDisplay = false;
  }

  #forgetWindows(): void {
    this.#scrollSize = null;
    this.#browserCache = null;
    this.#keptWidth = null;
    this.#passedPopover = null;
    this.#appOnOtherDisplay = null;
  }

  get cursorAgentId() {
    return remoteComputerUseId(this.#agent.serverId, this.#agent.agentId);
  }

  get pageOnOtherDisplay(): boolean {
    return this.#pageOnOtherDisplay;
  }

  takeAppOnOtherDisplay(): { appName: string; bounds: Rectangle } | null {
    const match = this.#appOnOtherDisplay;
    this.#appOnOtherDisplay = null;
    return match;
  }

  openApps(): readonly string[] {
    return this.#openApps;
  }

  isProtected(target: AssistantTarget): boolean {
    return offLimits(target);
  }

  available(): boolean {
    return this.#options.permitted() && this.#options.driver.available() && !this.stopped();
  }

  stopped(): boolean {
    return this.#options.driver.stopped(this.#agent.serverId, this.#agent.agentId);
  }

  finish(): void {
    this.#options.driver.finishActions(this.cursorAgentId);
  }

  stop(): Effect.Effect<void> {
    this.#forgetWindows();
    this.#openApps = [];
    const agent = this.#agent;
    return this.#options.driver.stop(this.cursorAgentId).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.#options.driver.releaseSession(agent.serverId, agent.agentId);
          if (this.#agent === agent) this.#agent = { ...agent, serverId: `screen-${randomUUID()}` };
        }),
      ),
      Effect.asVoid,
    );
  }

  #onDisplay({ bounds }: AssistantTarget): boolean {
    return holdsPoint(this.#display, rectangleCenter(bounds));
  }

  #windows(): Effect.Effect<AssistantTarget[], Error> {
    return this.#windowsOnAllDisplays().pipe(
      Effect.map((windows) => windows.filter((window) => this.#onDisplay(window))),
    );
  }

  #windowsOnAllDisplays(): Effect.Effect<AssistantTarget[], Error> {
    const display = this.#display;
    const { toDesktop } = this.#options;
    return Effect.suspend(() => {
      if (!this.available()) return Effect.fail(unavailable());
      return this.#options.windows().pipe(
        Effect.mapError(unavailable),
        Effect.map((payload) => {
          const covers = this.#options.coveringWindows();
          const windows = readWindows(payload);
          this.#systemPrompts = windows
            .filter((window) => window.appName === systemDialogApp && window.onScreen && window.onCurrentSpace)
            .map((window) => toDesktop(window.bounds));
          const visible: AssistantTarget[] = windows
            .filter((window) => window.appName !== systemDialogApp)
            .filter((window) => window.pid !== process.pid || covers.has(window.windowId))
            .filter(
              (window) =>
                window.onScreen &&
                window.onCurrentSpace &&
                window.appName !== "cua-driver" &&
                window.bounds.width > 40 &&
                window.bounds.height > 32,
            )
            .sort((a, b) => b.zIndex - a.zIndex)
            .map((window, index) => ({
              pid: window.pid,
              windowId: window.windowId,
              appName: shownAppName(window),
              title: window.title,
              bounds: toDesktop(window.bounds),
              topmost: index === 0,
            }));
          for (const [index, window] of visible.entries()) {
            window.pidKeyWindow = !visible
              .slice(0, index)
              .some((above) => above.pid === window.pid && !attachedPopover(above, window));
          }
          const apps: string[] = [];
          for (const window of visible) {
            if (offLimits(window) || refusesName(window.appName)) continue;
            const appName = redactSecrets(window.appName).slice(0, 64);
            if (appName && !apps.includes(appName)) apps.push(appName);
            if (apps.length >= 12) break;
          }
          this.#openApps = apps;
          const front = visible.findIndex((window) => this.#onDisplay(window));
          const fromOtherDisplay = visible
            .slice(0, Math.max(front, 0))
            .flatMap(({ bounds }) => (rectanglesOverlap(bounds, display) ? bounds : []));
          this.#coveredAreas = [...this.#systemPrompts, ...fromOtherDisplay];
          return visible;
        }),
      );
    });
  }

  #reachable() {
    return this.#windows().pipe(
      Effect.map((windows) =>
        windows[0]?.windowId === this.#passedPopover && attachedPopover(windows[0], windows[1])
          ? windows.slice(1)
          : windows,
      ),
    );
  }

  readonly besidePopover = Effect.fn("ScreenAssistant.besidePopover")(function* (
    this: ScreenAssistantDesktop,
    actions: readonly AssistantAction[],
    target: AssistantTarget,
  ) {
    const [popover, parent] = yield* this.#windows();
    if (!popover || !parent || !attachedPopover(popover, parent)) return null;
    const other = target.windowId === popover.windowId ? parent : popover;
    if (target.windowId !== popover.windowId && target.windowId !== parent.windowId) return null;
    if (!this.containsPoints(actions, other)) return null;
    this.#passedPopover = other === parent ? popover.windowId : null;
    return other;
  }).bind(this);

  front(): Effect.Effect<AssistantTarget | null, Error> {
    return this.#reachable().pipe(
      Effect.flatMap(([window]) =>
        window?.appName === "SecurityAgent" ? Effect.fail(permissionRequest()) : Effect.succeed(window ?? null),
      ),
    );
  }

  #readWidth(target: AssistantTarget) {
    return this.#options.driver.windowWidth(this.#agent, target.pid, target.windowId).pipe(
      Effect.mapError(driverFailure("get_window_state")),
      Effect.tap((width) =>
        Effect.sync(() => {
          this.#keptWidth = { target, width, expires: performance.now() + KEPT_WIDTH_MS };
        }),
      ),
    );
  }

  #kept(target: AssistantTarget) {
    const kept = this.#keptWidth;
    return kept && kept.expires > performance.now() && sameAssistantWindow(kept.target, target) ? kept.width : null;
  }

  readonly #pointAgain = Effect.fn("ScreenAssistant.pointAgain")(function* (
    this: ScreenAssistantDesktop,
    target: AssistantTarget,
    x: number,
    y: number,
  ) {
    this.#keptWidth = null;
    const width = yield* this.#readWidth(target);
    yield* this.#reconfirm(target);
    const point = this.#pointIn(target.bounds, width, { x, y });
    if (!point) return yield* Effect.fail(this.#unreachable({ x, y }));
    return point;
  });

  readonly #clickPopup = Effect.fn("ScreenAssistant.clickPopup")(function* (
    this: ScreenAssistantDesktop,
    current: AssistantTarget,
    popupId: number,
    action: Extract<AssistantAction, { kind: "click" }>,
    modifier: DynamicRecord,
    waitForChange: boolean | undefined,
  ) {
    const display = this.#display;
    if (display.x !== 0 || display.y !== 0) return yield* Effect.fail(changed());
    const windows = yield* this.#reachable();
    if (windows[0]?.appName === "SecurityAgent") return yield* Effect.fail(permissionRequest());
    const index = windows.findIndex((window) => sameAssistantWindow(window, current));
    if (index < 0 || windows.slice(0, index).some((window) => window.pid !== current.pid))
      return yield* Effect.fail(changed());
    if (offLimits(current)) return yield* Effect.fail(protectedApp());
    const payload = this.#options.driver.pidWindows
      ? yield* this.#options.driver
          .pidWindows(this.#agent, current.pid)
          .pipe(Effect.mapError(driverFailure("list_windows")))
      : yield* this.#options.windows().pipe(Effect.mapError(unavailable));
    const popup = readWindows(payload).find(
      (window) => window.windowId === popupId && window.pid === current.pid && window.onScreen,
    );
    if (!popup) return yield* Effect.fail(changed());
    const spot = gridToDesktop(display, action);
    const popupBounds = this.#options.toDesktop(popup.bounds);
    if (!holdsPoint(popupBounds, spot) || this.#coveredAreas.some((area) => holdsPoint(area, spot)))
      return yield* Effect.fail(this.#unreachable(action));
    yield* this.#call("get_desktop_state", { max_image_dimension: 320, screenshot_format: "jpeg" });
    return yield* this.#call("click", {
      scope: "desktop",
      x: Math.round(spot.x),
      y: Math.round(spot.y),
      coordinate_space: { width: display.width, height: display.height },
      ...modifier,
      delivery_mode: "foreground",
      count: action.count ?? 1,
      button: action.button ?? "left",
      ...actionWait(waitForChange),
    });
  });

  #call(tool: string, args: DynamicRecord) {
    return this.#rawCall(tool, args).pipe(Effect.mapError(driverFailure(tool)));
  }

  #rawCall(tool: string, args: DynamicRecord) {
    return Effect.suspend(() => {
      if (!this.available()) return Effect.fail(unavailable());
      return this.#options.driver.call(this.#agent, tool, args).pipe(Effect.asVoid);
    });
  }

  readonly #ensurePidKeyWindow = Effect.fn("ScreenAssistant.ensurePidKeyWindow")(function* (
    this: ScreenAssistantDesktop,
    current: AssistantTarget,
  ) {
    if (process.platform !== "darwin" || current.pidKeyWindow !== false) return;
    yield* this.#call("bring_to_front", { pid: current.pid, window_id: current.windowId });
    const deadline = performance.now() + 300;
    while (performance.now() < deadline) {
      yield* Effect.sleep(40);
      const all = yield* Effect.option(this.#windowsOnAllDisplays());
      if (Option.isSome(all)) {
        const top = all.value.find((window) => window.pid === current.pid);
        if (top?.windowId === current.windowId) return;
      }
    }
  });

  readonly #activate = Effect.fn("ScreenAssistant.activate")(function* (
    this: ScreenAssistantDesktop,
    name: string,
    launch: boolean,
  ) {
    if (refusesName(name)) return yield* Effect.fail(protectedApp());
    this.#appOnOtherDisplay = null;
    const launchedPid = launch
      ? yield* this.#options.driver.launchApp(this.#agent, name).pipe(Effect.mapError(driverFailure("launch_app")))
      : null;
    for (let attempt = 0; attempt < (launch ? 20 : 1); attempt++) {
      const all = yield* this.#windowsOnAllDisplays();
      const matches = (window: AssistantTarget) =>
        !offLimits(window) && (launchedPid ? window.pid === launchedPid : matchesApp(window, name));
      const here = all.find((window) => this.#onDisplay(window) && matches(window));
      const match = here ?? all.find(matches);
      if (match) {
        yield* this.#call("bring_to_front", { pid: match.pid, window_id: match.windowId }).pipe(
          Effect.mapError((error) =>
            launch && error instanceof DriverRefusal
              ? new DriverRefusal(error.message, "possible", error.advice)
              : error,
          ),
        );
        if (!here) this.#appOnOtherDisplay = { appName: match.appName, bounds: match.bounds };
        return;
      }
      if (launch) yield* Effect.sleep(150);
    }
    return yield* Effect.fail(changed());
  });

  readonly #raisePage = Effect.fn("ScreenAssistant.raisePage")(function* (
    this: ScreenAssistantDesktop,
    { pid, windowId }: AssistantTarget,
  ) {
    return yield* this.#call("bring_to_front", { pid, window_id: windowId }).pipe(
      Effect.as(true),
      Effect.catch((error) => (error instanceof DriverRefusal ? Effect.succeed(false) : Effect.fail(error))),
    );
  });

  readonly #choosePageWindow = Effect.fn("ScreenAssistant.choosePageWindow")(function* (
    this: ScreenAssistantDesktop,
    windows: readonly AssistantTarget[],
  ) {
    const browser = this.#options.linkBrowser?.();
    if (!browser) return;
    const latest = windows.find((window) => matchesApp(window, browser));
    const here = windows.filter((window) => this.#onDisplay(window));
    const wanted = here.find((window) => matchesApp(window, browser));
    if (!latest || !wanted || !here[0] || latest.windowId === wanted.windowId || isSensitiveApp(here[0].appName))
      return;
    if (!(yield* this.#raisePage(wanted))) return;
    const deadline = performance.now() + PAGE_WINDOW_MS;
    while (performance.now() < deadline) {
      const first = (yield* this.#windowsOnAllDisplays()).find((window) => matchesApp(window, browser));
      if (first?.windowId === wanted.windowId) {
        logger.info("Glide chose the browser window on its display for a page.", { app: wanted.appName });
        return;
      }
      yield* Effect.sleep(WINDOW_RETURN_POLL_MS);
    }
    logger.warn("The browser window on the display of Glide did not come to the front.", { app: wanted.appName });
  });

  readonly #showPage = Effect.fn("ScreenAssistant.showPage")(function* (
    this: ScreenAssistantDesktop,
    before: readonly AssistantTarget[],
  ) {
    const browser = this.#options.linkBrowser?.();
    if (!browser) return;
    const opened = (window: AssistantTarget) =>
      (matchesApp(window, browser) || isBrowserWindow(window)) &&
      !before.some((earlier) => earlier.windowId === window.windowId && earlier.title === window.title);
    const began = performance.now();
    let raised = false;
    while (performance.now() - began < PAGE_OPEN_MS) {
      const all = yield* this.#windowsOnAllDisplays();
      const windows = all.filter((window) => this.#onDisplay(window));
      const [front] = windows;
      const elapsed = performance.now() - began;
      const latest = all.find((window) => matchesApp(window, browser));
      if (latest && !this.#onDisplay(latest) && opened(latest)) {
        this.#pageOnOtherDisplay = true;
        logger.info("Glide opened a page on another display.", { app: latest.appName });
        return;
      }
      if (front && (opened(front) || (elapsed >= PAGE_SAME_TITLE_MS && matchesApp(front, browser)))) return;
      const behind =
        windows.find((window) => matchesApp(window, browser) && opened(window)) ??
        windows.find((window) => matchesApp(window, browser));
      if (
        !raised &&
        front &&
        behind &&
        latest?.windowId === behind.windowId &&
        front.pid !== behind.pid &&
        !isSensitiveApp(front.appName) &&
        elapsed >= PAGE_BEHIND_MS
      ) {
        raised = true;
        if (yield* this.#raisePage(behind))
          logger.info("Glide asked for the browser in front after it opened a page.", { app: behind.appName });
        continue;
      }
      yield* Effect.sleep(WINDOW_RETURN_POLL_MS);
    }
    logger.warn("The page that Glide opened did not come to the front.", { app: browser });
  });

  readonly appAction = Effect.fn("ScreenAssistant.appAction")(function* (
    this: ScreenAssistantDesktop,
    name: string,
    launch: boolean,
  ) {
    const names = [name, appAliases.get(name)].flatMap((item) => item ?? []);
    if (names.some(refusesName)) return null;
    const all = yield* this.#windowsOnAllDisplays();
    const matches = (item: AssistantTarget) => !offLimits(item) && matchesApp(item, name);
    const window = all.find((item) => this.#onDisplay(item) && matches(item)) ?? all.find(matches);
    if (window) return { kind: "focus" as const, app: window.appName };
    if (!launch) return null;
    const installed = yield* (this.#options.installedApps ?? installedMacApps)();
    const app = installed.find((item) => names.includes(item.toLowerCase()));
    return app && !isSensitiveApp(app) ? { kind: "launch" as const, app } : null;
  }).bind(this);

  readonly #verify = Effect.fn("ScreenAssistant.verify")(function* (
    this: ScreenAssistantDesktop,
    expected: AssistantTarget | null,
  ) {
    const current = yield* this.front();
    if (!current || !expected || !sameAssistantWindow(current, expected)) return yield* Effect.fail(changed());
    if (offLimits(current)) return yield* Effect.fail(protectedApp());
    return current;
  });

  readonly visibleUncovered = Effect.fn("ScreenAssistant.visibleUncovered")(function* (
    this: ScreenAssistantDesktop,
    expected: AssistantTarget | null,
  ) {
    const windows = yield* this.#reachable();
    if (windows[0]?.appName === "SecurityAgent") return yield* Effect.fail(permissionRequest());
    if (!expected) return yield* Effect.fail(changed());
    const found = windows.find((window) => sameAssistantWindow(window, expected));
    if (!found || (found !== windows[0] && !this.#uncovered(found, windows))) return yield* Effect.fail(changed());
    if (offLimits(found)) return yield* Effect.fail(protectedApp());
    return found;
  }).bind(this);

  #reconfirm(target: AssistantTarget) {
    return process.platform === "darwin" ? this.visibleUncovered(target) : this.#verify(target);
  }

  readonly #followed = Effect.fn("ScreenAssistant.followed")(function* (
    this: ScreenAssistantDesktop,
    expected: AssistantTarget | null,
    follow: KeyboardFollow,
  ) {
    const windows = yield* this.#reachable();
    const [current] = windows;
    if (current?.appName === "SecurityAgent") return yield* Effect.fail(permissionRequest());
    if (!current || !expected || current.pid !== expected.pid || current.appName !== expected.appName)
      return yield* Effect.fail(changed());
    if (offLimits(current)) return yield* Effect.fail(protectedApp());
    const parent = windows.find((window) => window.pid === expected.pid && window.windowId === expected.windowId);
    if (
      current.windowId === expected.windowId &&
      (follow === "app" || sameAssistantWindow(current, { ...expected, title: current.title }))
    )
      return current;
    if (parent && !current.title && holdsPoint(parent.bounds, current.bounds)) return parent;
    if (follow === "app") return current;
    return yield* Effect.fail(changed());
  });

  readonly focusAt = Effect.fn("ScreenAssistant.focusAt")(function* (
    this: ScreenAssistantDesktop,
    x: number,
    y: number,
  ) {
    const windows = yield* this.#windows();
    const shown = windows.find((window) => this.#pointIn(window.bounds, window.bounds.width, { x, y }));
    if (!shown || shown.topmost || offLimits(shown)) return null;
    return yield* this.#call("bring_to_front", { pid: shown.pid, window_id: shown.windowId }).pipe(
      Effect.as({ window: shown, uncovered: this.#uncovered(shown, windows) }),
      Effect.catch((error) => (error instanceof DriverRefusal ? Effect.succeed(null) : Effect.fail(error))),
    );
  }).bind(this);

  #uncovered(window: AssistantTarget, windows: readonly AssistantTarget[]): boolean {
    const { x, y, width, height } = window.bounds;
    const inside = {
      x: x + WINDOW_EDGE,
      y: y + WINDOW_EDGE,
      width: width - 2 * WINDOW_EDGE,
      height: height - 2 * WINDOW_EDGE,
    };
    const above = windows.slice(0, windows.indexOf(window)).map(({ bounds }) => bounds);
    return ![...above, ...this.#coveredAreas].some((area) => rectanglesOverlap(area, inside));
  }

  readonly #coveredByOtherApp = Effect.fn("ScreenAssistant.coveredByOtherApp")(function* (
    this: ScreenAssistantDesktop,
    expected: AssistantTarget | null,
  ) {
    if (!expected) return false;
    const windows = yield* this.#windows();
    const [front] = windows;
    return (
      !!front &&
      front.pid !== expected.pid &&
      !isSensitiveApp(front.appName) &&
      windows.some((window) => sameAssistantWindow(window, expected))
    );
  });

  readonly inputWindow = Effect.fn("ScreenAssistant.inputWindow")(function* (
    this: ScreenAssistantDesktop,
    check: Effect.Effect<AssistantTarget | null, Error>,
    expected: AssistantTarget | null,
    raise: WindowRaise,
  ) {
    const now = yield* Effect.result(check);
    if (Result.isSuccess(now)) return now.success;
    if (now.failure.message !== changed().message || !(yield* this.#coveredByOtherApp(expected)))
      return yield* Effect.fail(now.failure);
    return yield* this.returnToWindow(check, expected, raise, WINDOW_INPUT_RETURN_MS);
  }).bind(this);

  readonly returnToWindow = Effect.fn("ScreenAssistant.returnToWindow")(function* (
    this: ScreenAssistantDesktop,
    check: Effect.Effect<AssistantTarget | null, Error>,
    expected: AssistantTarget | null,
    raise: WindowRaise,
    waitMs = WINDOW_RETURN_MS,
  ) {
    const waited = yield* Effect.result(untilWindowReturns(check, waitMs));
    if (Result.isSuccess(waited)) return waited.success;
    if (!expected || raise.used || waited.failure.message !== changed().message)
      return yield* Effect.fail(waited.failure);
    const windows = yield* this.#windows();
    const [front] = windows;
    const behind = windows.some((window) => sameAssistantWindow(window, expected));
    if (!front || !behind || isSensitiveApp(front.appName)) return yield* Effect.fail(waited.failure);
    raise.used = true;
    yield* this.#call("bring_to_front", { pid: expected.pid, window_id: expected.windowId }).pipe(
      Effect.catch((error) => Effect.fail(error instanceof DriverRefusal ? waited.failure : error)),
    );
    logger.info("Glide brought the window of a task back to the front.", { app: front.appName });
    return yield* untilWindowReturns(check, WINDOW_RAISE_MS);
  }).bind(this);

  #pointIn(window: Rectangle, width: number, at: Point) {
    const display = this.#display;
    const spot = gridToDesktop(display, at);
    return this.#coveredAreas.some((area) => holdsPoint(area, spot)) ? null : pointInWindow(display, window, width, at);
  }

  containsPoints(actions: readonly AssistantAction[], target: AssistantTarget | null): boolean {
    return actions.flatMap(pointsOf).every((at) => !!target && !!this.#pointIn(target.bounds, target.bounds.width, at));
  }

  promptCovers(actions: readonly AssistantAction[]): boolean {
    return actions.flatMap(pointsOf).some((at) => this.#underPrompt(at));
  }

  #underPrompt(at: Point) {
    const spot = gridToDesktop(this.#display, at);
    return this.#systemPrompts.some((area) => holdsPoint(area, spot));
  }

  #unreachable(at: Point) {
    return this.#underPrompt(at) ? promptInTheWay() : changed();
  }

  readonly #elements = Effect.fn("ScreenAssistant.elements")(function* (
    this: ScreenAssistantDesktop,
    target: AssistantTarget,
  ) {
    if (!(this.#options.nativeButtons?.() ?? true) || offLimits(target)) return null;
    if (!this.available()) return yield* Effect.fail(unavailable());
    this.#scrollSize = null;
    const result = yield* this.#options.driver
      .windowElements(this.#agent, target.pid, target.windowId)
      .pipe(
        Effect.catch((error) =>
          error.message.startsWith("That window is a system security or consent prompt")
            ? Effect.fail(permissionRequest())
            : Effect.succeed(null),
        ),
      );
    if (!this.available()) return yield* Effect.fail(unavailable());
    return result;
  });

  readonly buttons = Effect.fn("ScreenAssistant.buttons")(function* (
    this: ScreenAssistantDesktop,
    target: AssistantTarget,
  ) {
    return screenButtons(yield* this.#elements(target), target, this.#display, this.#options.toDesktop);
  }).bind(this);

  #browserKey(target: AssistantTarget): string {
    return `${target.pid}:${target.windowId}:${target.title}`;
  }

  #freshBrowserBinding(target: AssistantTarget): BrowserTargetBinding | null {
    const cached = this.#browserCache;
    if (!cached || cached.key !== this.#browserKey(target) || cached.bindingExpires <= performance.now()) return null;
    return cached.binding;
  }

  readonly browserContext = Effect.fn("ScreenAssistant.browserContext")(function* (
    this: ScreenAssistantDesktop,
    target: AssistantTarget,
  ) {
    if (!this.#options.driver.browserState || !chromiumBrowser.test(programName(target.appName)) || !this.available())
      return null;
    const key = this.#browserKey(target);
    if (this.#browserCache && this.#browserCache.key === key && this.#browserCache.expires > performance.now())
      return this.#browserCache.value;
    const raw = yield* this.#options.driver.browserState(target.pid, target.windowId);
    const parsed = parseBrowserContext(raw);
    const value = parsed?.context ?? null;
    const now = performance.now();
    this.#browserCache = {
      key,
      value,
      binding: parsed?.binding ?? null,
      expires: now + (value ? BROWSER_CONTEXT_MS : BROWSER_MISS_MS),
      bindingExpires: now + (parsed?.binding ? BROWSER_BINDING_MS : BROWSER_MISS_MS),
    };
    return value;
  }).bind(this);

  readonly readBrowserPage = Effect.fn("ScreenAssistant.readBrowserPage")(function* (
    this: ScreenAssistantDesktop,
    target: AssistantTarget,
  ) {
    if (!this.#options.driver.browserCdp || !chromiumBrowser.test(programName(target.appName)) || !this.available())
      return null;
    const verified = yield* this.#verify(target).pipe(Effect.orElseSucceed(() => null));
    if (!verified) return null;
    yield* this.browserContext(verified);
    const binding = this.#freshBrowserBinding(verified);
    if (!binding?.activeTabId) return null;
    const raw = yield* this.#options.driver.browserCdp(
      this.#agent,
      binding.targetId,
      binding.activeTabId,
      "Runtime.evaluate",
      { expression: READ_PAGE_EXPRESSION, returnByValue: true },
    );
    const text = extractCdpString(raw);
    return text ? redactSecrets(text).slice(0, 4000) : null;
  }).bind(this);

  readonly navigationWithoutField = Effect.fn("ScreenAssistant.navigationWithoutField")(function* (
    this: ScreenAssistantDesktop,
    target: AssistantTarget,
  ) {
    if (
      process.platform !== "darwin" ||
      !target.topmost ||
      !(this.#options.frontmostApp ?? isFrontmostMacApp)(target.pid)
    )
      return false;
    return windowWithoutTextField(yield* this.#elements(target), target);
  }).bind(this);

  readonly checkButton = Effect.fn("ScreenAssistant.checkButton")(function* (
    this: ScreenAssistantDesktop,
    target: AssistantTarget,
    button: ScreenButton,
  ) {
    const current = matchingButton(yield* this.buttons(target), button);
    if (!current) return yield* Effect.fail(changed());
    yield* this.#reconfirm(target);
    return current;
  }).bind(this);

  readonly prepareClick = Effect.fn("ScreenAssistant.prepareClick")(function* (
    this: ScreenAssistantDesktop,
    target: AssistantTarget,
  ) {
    this.#scrollSize = null;
    const current = yield* this.#reconfirm(target);
    const width = yield* this.#readWidth(current);
    return { target, width };
  }).bind(this);

  readonly perform = Effect.fn("ScreenAssistant.perform")(function* (
    this: ScreenAssistantDesktop,
    action: AssistantAction,
    expected: AssistantTarget | null,
    {
      waitForChange,
      shortcut,
      activeKeys,
      prepared,
      button,
      follow,
      windowReturns,
      inputReturns,
      textField,
    }: {
      windowReturns?: WindowRaise | null;
      inputReturns?: WindowRaise | null;
      textField?: boolean;
      follow?: KeyboardFollow | null;
      waitForChange?: boolean;
      shortcut?: boolean;
      activeKeys?: boolean;
      prepared?: PreparedClick | undefined;
      button?: ScreenButton;
    } = {},
  ) {
    if (!this.available()) return yield* Effect.fail(unavailable());
    const scrollSize = shortcut && action.kind === "scroll" ? this.#scrollSize : null;
    this.#scrollSize = null;
    if (action.kind === "wait") return yield* Effect.sleep(action.ms);
    if (action.kind === "inspect" || action.kind === "readPage" || action.kind === "display") return;
    if (action.kind === "launch" || action.kind === "focus")
      return yield* this.#activate(action.app, action.kind === "launch");
    if (action.kind === "open") {
      const { openPage } = this.#options;
      if (!openPage) return yield* Effect.fail(refused(PAGE_FAILED));
      this.#pageOnOtherDisplay = false;
      const before = yield* Effect.option(this.#windowsOnAllDisplays());
      if (Option.isSome(before)) yield* Effect.ignore(this.#choosePageWindow(before.value));
      if (!this.available()) return yield* Effect.fail(unavailable());
      yield* openPage(action.url).pipe(Effect.mapError(() => refused(PAGE_FAILED)));
      if (Option.isSome(before)) yield* Effect.ignore(this.#showPage(before.value));
      return;
    }
    const keyboard = action.kind === "key" || action.kind === "type";
    const inBackground =
      process.platform === "darwin" &&
      ((action.kind === "click" && !action.modifier) ||
        action.kind === "drag" ||
        action.kind === "scroll" ||
        (Boolean(shortcut) && keyboard));
    const backgroundAction = inBackground && !follow && !textField;
    const check = follow
      ? this.#followed(expected, follow)
      : backgroundAction
        ? this.visibleUncovered(expected)
        : this.#verify(expected);
    const current = yield* textField
      ? check.pipe(
          Effect.mapError((error) => (error.message === changed().message ? new TextFieldLeft(error.message) : error)),
        )
      : windowReturns
        ? this.returnToWindow(check, expected, windowReturns)
        : inputReturns
          ? this.inputWindow(check, expected, inputReturns)
          : check;
    if (!current) return yield* Effect.fail(changed());
    const { pid, windowId, bounds } = current;
    const target = { pid, window_id: windowId };
    if (button && action.kind === "click" && plainClick(action)) {
      const press = this.checkButton(current, button).pipe(
        Effect.flatMap((verified) =>
          this.#rawCall("click", {
            ...target,
            element_token: verified.token,
            ui_tree_revision: verified.revision,
            action: "press",
            delivery_mode: process.platform === "darwin" ? "background" : "foreground",
            ...actionWait(waitForChange),
          }),
        ),
      );
      return yield* press.pipe(
        Effect.retry({ times: 1, while: staleElement }),
        Effect.mapError((error) => (error instanceof ClientComputerFailed ? driverFailure("click")(error) : error)),
      );
    }
    const activeNavigation =
      process.platform === "darwin" &&
      shortcut &&
      activeKeys &&
      current.topmost &&
      navigationKey(action) &&
      (this.#options.frontmostApp ?? isFrontmostMacApp)(pid);
    const direct = inBackground && !(keyboard && activeNavigation);
    const input = {
      ...target,
      delivery_mode: direct ? "background" : "foreground",
      ...actionWait(waitForChange),
    };
    if (action.kind === "key") {
      const { name: key, modifiers } = action;
      if (
        modifiers?.includes("win") ||
        (key === "space" && modifiers?.includes("cmd")) ||
        (key === "r" && modifiers?.includes("ctrl") && modifiers.includes("shift")) ||
        (key === "q" && modifiers?.includes("cmd") && (modifiers.includes("shift") || modifiers.includes("ctrl")))
      )
        return yield* Effect.fail(refused(KEY_NOT_ALLOWED));
      if (direct && current.pidKeyWindow === false) yield* this.#ensurePidKeyWindow(current);
      yield* this.#call("press_key", { ...input, key, ...(modifiers ? { modifiers: [...modifiers] } : {}) });
      return current;
    }
    if (action.kind === "type") {
      if (
        containsSecret(action.text) ||
        /(?:javascript:|data:text\/html|file:\/\/|shell:|powershell\.exe)/iu.test(action.text)
      )
        return yield* Effect.fail(refused(TEXT_NOT_ALLOWED));
      if (direct && current.pidKeyWindow === false) yield* this.#ensurePidKeyWindow(current);
      yield* this.#call("type_text", { ...input, text: action.text, literal: true });
      return current;
    }
    if (action.kind === "tab") {
      if (!isBrowserWindow(current)) return yield* Effect.fail(refused(TAB_NOT_REACHABLE));
      const binding = this.#freshBrowserBinding(current);
      const tabId = binding?.tabs.get(action.id);
      if (binding && tabId && this.#options.driver.browserCdp) {
        const result = yield* this.#options.driver.browserCdp(
          this.#agent,
          binding.targetId,
          tabId,
          "Page.bringToFront",
          {},
        );
        if (result !== null) {
          this.#browserCache = null;
          return current;
        }
      }
      const realPosition = binding ? binding.positions.get(action.id) : action.id;
      if (realPosition !== undefined && realPosition <= 8) {
        const modifier = process.platform === "darwin" ? "cmd" : "ctrl";
        yield* this.#call("press_key", { ...input, key: String(realPosition), modifiers: [modifier] });
        this.#browserCache = null;
        return current;
      }
      return yield* Effect.fail(refused(TAB_NOT_REACHABLE));
    }
    if (action.kind === "menu") {
      if (shortcut && (yield* (this.#options.menus ?? macAppMenus).press(pid, action.path))) return current;
      return yield* this.#call("invoke_menu", { ...target, path: [...action.path] });
    }
    const display = this.#display;
    const { fromDesktop } = this.#options;
    if (action.kind === "frame") {
      const origin = gridToDesktop(display, action);
      const width = Math.floor((display.width * (action.x2 - action.x)) / 1000);
      const height = Math.floor((display.height * (action.y2 - action.y)) / 1000);
      if (width < 120 || height < 80) return yield* Effect.fail(refused(FRAME_TOO_SMALL));
      const frame = fromDesktop({ x: Math.round(origin.x), y: Math.round(origin.y), width, height });
      return yield* this.#call("set_window_frame", {
        ...target,
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
      });
    }
    const previous =
      scrollSize && scrollSize.expires > performance.now() && sameAssistantWindow(scrollSize.target, current)
        ? scrollSize
        : null;
    const ready = prepared && prepared.target === expected ? prepared : previous;
    const wheel =
      action.kind === "scroll" && !previous
        ? yield* Effect.forkChild((this.#options.wheelReversed ?? macWheelReversed)(pid))
        : null;
    const kept = !ready && action.kind === "click" ? this.#kept(current) : null;
    const width = ready ? ready.width : (kept ?? (yield* this.#readWidth(current)));
    const reversed = wheel ? yield* Fiber.join(wheel) : (previous?.reversed ?? false);
    if (button) yield* this.checkButton(current, button);
    else if ((!ready && kept === null) || wheel)
      yield* backgroundAction ? this.visibleUncovered(current) : this.#verify(current);
    const point = this.#pointIn(bounds, width, action);
    if (!point) return yield* Effect.fail(this.#unreachable(action));
    if (action.kind === "scroll") {
      const scrollArgs = {
        ...input,
        ...point,
        delivery_mode: reversed ? "foreground" : input.delivery_mode,
        direction: reversed ? opposite[action.direction] : action.direction,
        amount: action.amount,
      };
      yield* this.#rawCall("scroll", scrollArgs).pipe(
        Effect.catch((error) => {
          if (
            scrollArgs.delivery_mode === "background" &&
            error instanceof ClientComputerFailed &&
            error.message.startsWith("background_unavailable:") &&
            !current.topmost
          ) {
            return this.#call("bring_to_front", target).pipe(
              Effect.andThen(Effect.sleep(120)),
              Effect.andThen(this.#call("scroll", scrollArgs)),
            );
          }
          return Effect.fail(driverFailure("scroll")(error));
        }),
      );
      if (shortcut && this.available())
        this.#scrollSize = previous ?? { target: current, width, reversed, expires: performance.now() + 1_000 };
      return;
    }
    const modifier = action.modifier ? { modifier: [action.modifier] } : {};
    if (action.kind === "click") {
      const click = (at: { x: number; y: number }, mode = input.delivery_mode) => ({
        ...input,
        ...at,
        ...modifier,
        delivery_mode: mode,
        count: action.count ?? 1,
        button: action.button ?? "left",
      });
      const sendClick = (at: { x: number; y: number }) =>
        this.#rawCall("click", click(at)).pipe(
          Effect.catch((error) => {
            if (error instanceof ClientComputerFailed) {
              if (input.delivery_mode === "background" && error.message.startsWith("background_unavailable:")) {
                return this.#verify(current).pipe(Effect.flatMap(() => this.#call("click", click(at, "foreground"))));
              }
              const popupId = occludedPopupId(error);
              if (popupId !== null) {
                return this.#clickPopup(current, popupId, action, modifier, waitForChange);
              }
            }
            return Effect.fail(error);
          }),
        );
      const mapFailure = (error: Error | ClientComputerFailed) =>
        error instanceof ClientComputerFailed ? driverFailure("click")(error) : error;
      if (kept === null) return yield* sendClick(point).pipe(Effect.mapError(mapFailure));
      return yield* sendClick(point).pipe(
        Effect.catch((error) =>
          error instanceof ClientComputerFailed && missingScreenshot(error)
            ? this.#pointAgain(current, action.x, action.y).pipe(
                Effect.flatMap((again) => sendClick(again).pipe(Effect.mapError(mapFailure))),
              )
            : Effect.fail(mapFailure(error)),
        ),
      );
    }
    const end = { x: action.x2, y: action.y2 };
    const to = this.#pointIn(bounds, width, end);
    if (!to) return yield* Effect.fail(this.#unreachable(end));
    const duration = action.ms ?? DRAG_MS;
    return yield* this.#call("drag", {
      ...input,
      ...modifier,
      from_x: point.x,
      from_y: point.y,
      to_x: to.x,
      to_y: to.y,
      duration_ms: duration,
      steps: Math.min(DRAG_STEPS, Math.max(4, Math.round((duration * DRAG_STEPS) / DRAG_MS))),
    });
  }).bind(this);
}
