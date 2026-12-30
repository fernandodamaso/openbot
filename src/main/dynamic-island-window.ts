import { isDeepStrictEqual } from "node:util";
import type {
  AgentDockInputRect,
  DynamicIslandAction,
  DynamicIslandDisplayPosition,
  DynamicIslandDragPhase,
  DynamicIslandLayout,
  DynamicIslandNotchSize,
  DynamicIslandPreference,
  DynamicIslandPresentation,
} from "@openbot/contracts/ipc";
import {
  DEFAULT_DYNAMIC_ISLAND_LAYOUT,
  DEFAULT_DYNAMIC_ISLAND_PREFERENCE,
  DYNAMIC_ISLAND_POSITIONS_LIMIT,
  dynamicIslandCompactHeight,
  IDLE_DYNAMIC_ISLAND_PRESENTATION,
  IPC_ENDPOINTS,
  sameDynamicIslandDisplayBounds,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Deferred, Effect, Schema, Semaphore } from "effect";
import type { BrowserWindow, Display, Point, Rectangle } from "electron";
import { causeHelpers } from "../backend/effect-boundary";
import type { CriticalAction } from "./dynamic-island-actions";
import {
  cloneDynamicIslandPreference,
  readDynamicIslandPreference,
  writeDynamicIslandPreference,
} from "./dynamic-island-preference-store";
import { showOverlaysOnAllKwinDesktops } from "./linux-kwin-overlay";
import { forceActivateX11Window } from "./linux-x11-activation";
import { invalidateX11InputShape, setX11InputShape } from "./linux-x11-input-shape";
import type { MacNotchReadFailed } from "./mac-notch-geometry";
import { keepPanelStationary } from "./mac-panel-activation";
import { OverlayWindowBoundsGuard } from "./overlay-window-bounds";
import { letPointerThrough, type PointerForwardingGate } from "./pointer-forwarding-gate";
import { sendToRenderer } from "./renderer-ipc";
import type { WindowsTopmostKeeper } from "./windows-topmost-keeper";

const logger = createOpenBotLogger("dynamic-island-window");

const DYNAMIC_ISLAND_WINDOW_SIZE = { width: 614, height: 380 } as const;
const DYNAMIC_ISLAND_COMPACT_WINDOW_HEIGHT = 50;
const DYNAMIC_ISLAND_COMPACT_WINDOW_HOVER_ROOM = 18;
const DYNAMIC_ISLAND_EDGE_MARGIN = 12;
const DYNAMIC_ISLAND_INNER_WIDTH = DYNAMIC_ISLAND_WINDOW_SIZE.width - DYNAMIC_ISLAND_EDGE_MARGIN * 2;
const DYNAMIC_ISLAND_VERTICAL_PAD = 6;
const DYNAMIC_ISLAND_DEFAULT_COMPACT_WIDTH = 212;
const DYNAMIC_ISLAND_SNAP_DISTANCE = 18;
const DYNAMIC_ISLAND_SNAP_ARM_DISTANCE = 32;
const DYNAMIC_ISLAND_COLLAPSE_SETTLE_MS = 700;
const NOTHING_DRAWN_X11_SHAPE: Rectangle[] = [{ x: 0, y: 0, width: 1, height: 1 }];

const MACBOOK_NOTCH_REFERENCE = {
  displayWidth: 1512,
  displayHeight: 982,
  notchWidth: 185,
  notchHeight: 32,
} as const;
const MACBOOK_NOTCH_ASPECT_RATIO_TOLERANCE = 0.01;

export class DynamicIslandFailed extends Schema.TaggedError<DynamicIslandFailed>()("DynamicIslandFailed", {
  cause: Schema.Defect(),
}) {}

export const { rewrap: toDynamicIslandFailed } = causeHelpers(DynamicIslandFailed);

type DynamicIslandWindowKind = "panel" | "tool" | "x11";

export interface DynamicIslandWindowControllerOptions {
  windowKind: DynamicIslandWindowKind | null;
  preferencePath: string;
  defaultPreference?: DynamicIslandPreference;
  createWindow: (bounds: Rectangle) => BrowserWindow;
  loadWindow: (window: BrowserWindow, display: Display, notch: DynamicIslandNotchSize | undefined) => Promise<void>;
  readNotches?: () => Effect.Effect<ReadonlyMap<number, DynamicIslandNotchSize | null>, MacNotchReadFailed>;
  getDisplays: () => Display[];
  getPrimaryDisplay: () => Display;
  getCursorScreenPoint: () => Point;
  getMainWindow: () => BrowserWindow | null;
  getFocusedWindow: () => BrowserWindow | null;
  ensureMainWindow?: () => Promise<BrowserWindow>;
  presentMainWindow: (window: BrowserWindow) => void;
  performHaptic: () => void;
  performCriticalAction: (action: CriticalAction) => Effect.Effect<void, DynamicIslandFailed>;
  showContextMenu?: (window: BrowserWindow, displayId: number) => void;
  desktopIgnoresWindowShape?: boolean;
  pointerForwarding?: PointerForwardingGate | null;
  topmost?: WindowsTopmostKeeper | null;
}

interface DynamicIslandPlacement {
  bounds: Rectangle;
  compactBounds: Rectangle;
  layout: DynamicIslandLayout;
}

interface DynamicIslandDragState {
  rendererId: number;
  displayId: number;
  startCursor: Point;
  startPillCenterX: number;
  startPillTop: number;
  armedForSnap: boolean;
  snapped: boolean;
  position: { x: number; y: number } | null;
  moved: boolean;
  committing: boolean;
}

export class DynamicIslandWindowController {
  readonly #options: DynamicIslandWindowControllerOptions;
  #preference: DynamicIslandPreference;
  #presentation = IDLE_DYNAMIC_ISLAND_PRESENTATION;
  readonly #windows = new Map<number, BrowserWindow>();
  readonly #interactiveDisplays = new Set<number>();
  readonly #criticalActions = new Map<string, Deferred.Deferred<void, DynamicIslandFailed>>();
  readonly #notchSizes = new Map<number, { width: number; height: number }>();
  #measuredNotches: ReadonlyMap<number, DynamicIslandNotchSize | null> = new Map();
  readonly #layouts = new Map<number, DynamicIslandLayout>();
  readonly #collapseTimers = new Map<number, ReturnType<typeof setTimeout>>();
  readonly #inputRegions = new Map<number, AgentDockInputRect[]>();
  readonly #appliedShapes = new WeakMap<BrowserWindow, string>();
  readonly #shapeTimers = new Map<number, ReturnType<typeof setTimeout>>();
  readonly #inputShapeTimers = new Map<number, ReturnType<typeof setTimeout>>();
  readonly #boundsGuards = new WeakMap<BrowserWindow, OverlayWindowBoundsGuard>();
  readonly #lastMovePositions = new WeakMap<BrowserWindow, { x: number; y: number }>();
  readonly #keyboardReturn = new Map<number, BrowserWindow | null>();
  readonly #preferenceMutation = Semaphore.makeUnsafe(1);
  readonly #windowReconciliation = Semaphore.makeUnsafe(1);
  readonly #notchReading = Semaphore.makeUnsafe(1);
  #notchReadingRequest = 0;
  #drag: DynamicIslandDragState | null = null;
  #destroyed = false;

  constructor(options: DynamicIslandWindowControllerOptions) {
    this.#options = options;
    this.#preference = cloneDynamicIslandPreference(options.defaultPreference ?? DEFAULT_DYNAMIC_ISLAND_PREFERENCE);
  }

  readonly initialize = Effect.fn("DynamicIsland.initialize")(function* (this: DynamicIslandWindowController) {
    this.#preference = yield* readDynamicIslandPreference(
      this.#options.preferencePath,
      this.#options.defaultPreference,
    );
  }).bind(this);

  get preference(): DynamicIslandPreference {
    return cloneDynamicIslandPreference(this.#preference);
  }

  get available(): boolean {
    return this.#options.windowKind !== null;
  }

  get presentation(): DynamicIslandPresentation {
    return this.#presentation;
  }

  get builtInDisplayGeometry(): DynamicIslandNotchSize | null {
    const builtIn = this.#options.getDisplays().find((display) => display.internal);
    return (builtIn && this.#notchSize(builtIn)) ?? null;
  }

  get mainRendererIds(): ReadonlySet<number> {
    const window = this.#options.getMainWindow();
    return new Set(window && !window.isDestroyed() ? [window.webContents.id] : []);
  }

  get overlayRendererIds(): ReadonlySet<number> {
    return new Set(
      [...this.#windows.values()].filter((window) => !window.isDestroyed()).map((window) => window.webContents.id),
    );
  }

  setPreference(preference: DynamicIslandPreference): Effect.Effect<DynamicIslandPreference, DynamicIslandFailed> {
    return this.#updatePreference(() => preference);
  }

  #updatePreference(
    change: (current: DynamicIslandPreference) => DynamicIslandPreference,
  ): Effect.Effect<DynamicIslandPreference, DynamicIslandFailed> {
    return this.#preferenceMutation.withPermit(
      Effect.gen({ self: this }, function* () {
        const savedPreference = yield* writeDynamicIslandPreference(
          this.#options.preferencePath,
          change(this.#preference),
        ).pipe(toDynamicIslandFailed);
        this.#preference = savedPreference;
        yield* this.reconcileWindow();
        this.publishPreference();
        return { ...savedPreference };
      }),
    );
  }

  hide(): Effect.Effect<DynamicIslandPreference, DynamicIslandFailed> {
    return this.#updatePreference((current) => ({ ...current, enabled: false })).pipe(
      Effect.tap((saved) =>
        Effect.sync(() => sendToRenderer(this.#options.getMainWindow(), IPC_ENDPOINTS.dynamicIsland.preference, saved)),
      ),
    );
  }

  hasCustomPosition(displayId: number): boolean {
    const display = this.#options.getDisplays().find((candidate) => candidate.id === displayId);
    if (display) return this.#positionFor(display) !== null;
    return this.#preference.positions.some((item) => item.displayId === displayId);
  }

  resetPosition(displayId?: number): Effect.Effect<DynamicIslandPreference, DynamicIslandFailed> {
    return this.#updatePreference((current) => {
      if (displayId === undefined) return { ...current, positions: [] };
      const display = this.#options.getDisplays().find((candidate) => candidate.id === displayId);
      const connected = new Set(this.#options.getDisplays().map((candidate) => candidate.id));
      return {
        ...current,
        positions: current.positions.filter((item) => !matchesDisplayPosition(item, displayId, display, connected)),
      };
    }).pipe(
      Effect.tap((saved) =>
        Effect.sync(() => sendToRenderer(this.#options.getMainWindow(), IPC_ENDPOINTS.dynamicIsland.preference, saved)),
      ),
    );
  }

  getLayout(rendererId: number): DynamicIslandLayout {
    const entry = [...this.#windows].find(
      ([, candidate]) => !candidate.isDestroyed() && candidate.webContents.id === rendererId,
    );
    if (!entry) return { ...DEFAULT_DYNAMIC_ISLAND_LAYOUT };
    const [displayId] = entry;
    const display = this.#options.getDisplays().find((candidate) => candidate.id === displayId);
    return display ? { ...this.#placement(display).layout } : { ...DEFAULT_DYNAMIC_ISLAND_LAYOUT };
  }

  drag(rendererId: number, phase: DynamicIslandDragPhase): Effect.Effect<void, DynamicIslandFailed> {
    const entry = [...this.#windows].find(
      ([, candidate]) => !candidate.isDestroyed() && candidate.webContents.id === rendererId,
    );
    if (!entry) return Effect.void;
    const [displayId, window] = entry;
    const display = this.#options.getDisplays().find((candidate) => candidate.id === displayId);
    const cursor = this.#options.getCursorScreenPoint();
    if (phase === "start") {
      if (!display) return Effect.void;
      const saved = this.#positionFor(display);
      const notchHeight = this.#notchSize(display)?.height;
      const compactHeight = dynamicIslandCompactHeight(undefined, this.#preference.heightPercent);
      const range = dynamicIslandDragRange(display, this.#topMode(), compactHeight, notchHeight);
      const startPillCenterX = saved
        ? range.minCenterX + clamp01(saved.x) * (range.maxCenterX - range.minCenterX)
        : range.defaultCenterX;
      const startPillTop = saved
        ? range.minPillTop + clamp01(saved.y) * (range.maxPillTop - range.minPillTop)
        : range.defaultPillTop;
      this.#drag = {
        rendererId,
        displayId,
        startCursor: { x: cursor.x, y: cursor.y },
        startPillCenterX,
        startPillTop,
        armedForSnap: saved !== null,
        snapped: saved === null,
        position: saved ? { x: saved.x, y: saved.y } : null,
        moved: false,
        committing: false,
      };
      this.#cancelCollapse(displayId);
      return Effect.void;
    }
    const drag = this.#drag;
    if (!drag || drag.committing || drag.rendererId !== rendererId) return Effect.void;
    if (display && (drag.moved || cursor.x !== drag.startCursor.x || cursor.y !== drag.startCursor.y)) {
      const topMode = this.#topMode();
      const notchHeight = this.#notchSize(display)?.height;
      const compactHeight = dynamicIslandCompactHeight(undefined, this.#preference.heightPercent);
      const range = dynamicIslandDragRange(display, topMode, compactHeight, notchHeight);
      const targetCenterX = clamp(
        drag.startPillCenterX + (cursor.x - drag.startCursor.x),
        range.minCenterX,
        range.maxCenterX,
      );
      const targetPillTop = clamp(
        drag.startPillTop + (cursor.y - drag.startCursor.y),
        range.minPillTop,
        range.maxPillTop,
      );
      const distance = Math.hypot(targetCenterX - range.defaultCenterX, targetPillTop - range.defaultPillTop);
      if (!drag.armedForSnap && distance > DYNAMIC_ISLAND_SNAP_ARM_DISTANCE) drag.armedForSnap = true;
      const snapped = drag.armedForSnap && distance <= DYNAMIC_ISLAND_SNAP_DISTANCE;
      if (snapped) {
        if (!drag.snapped) this.performHaptic();
        drag.snapped = true;
        drag.position = null;
      } else {
        drag.snapped = false;
        drag.position = {
          x:
            range.maxCenterX > range.minCenterX
              ? clamp01((targetCenterX - range.minCenterX) / (range.maxCenterX - range.minCenterX))
              : 0.5,
          y:
            range.maxPillTop > range.minPillTop
              ? clamp01((targetPillTop - range.minPillTop) / (range.maxPillTop - range.minPillTop))
              : 0,
        };
      }
      drag.moved = true;
      const placement = this.#placement(display);
      this.#syncLayout(displayId, window, placement.layout);
      this.#placeWindow(window, this.#windowBounds(placement, true));
      if (this.#options.windowKind === "x11") this.#applyShape(displayId, window);
    }
    if (phase !== "end") return Effect.void;
    if (!display || !drag.moved) {
      this.#drag = null;
      return Effect.void;
    }
    drag.committing = true;
    const connected = new Set(this.#options.getDisplays().map((candidate) => candidate.id));
    const nextPosition = drag.position;
    return this.#updatePreference((current) => {
      const kept = current.positions.filter((item) => !matchesDisplayPosition(item, display.id, display, connected));
      const positions = nextPosition
        ? [
            ...kept.slice(-(DYNAMIC_ISLAND_POSITIONS_LIMIT - 1)),
            {
              displayId: display.id,
              x: nextPosition.x,
              y: nextPosition.y,
              bounds: { ...display.bounds },
            },
          ]
        : kept;
      return { ...current, positions };
    }).pipe(
      Effect.tap((saved) =>
        Effect.sync(() => sendToRenderer(this.#options.getMainWindow(), IPC_ENDPOINTS.dynamicIsland.preference, saved)),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (this.#drag === drag) this.#drag = null;
        }),
      ),
      Effect.asVoid,
    );
  }

  performHaptic(): void {
    if (!this.#preference.enabled || !this.#preference.hapticsEnabled) return;
    this.#options.performHaptic();
  }

  publish(presentation: DynamicIslandPresentation): void {
    if (isDeepStrictEqual(this.#presentation, presentation)) return;
    this.#presentation = presentation;
    for (const window of this.#windows.values()) {
      sendToRenderer(window, IPC_ENDPOINTS.dynamicIsland.presentation, presentation);
    }
  }

  setInteractive(rendererId: number, interactive: boolean, keyboard = false): void {
    const entry = [...this.#windows].find(
      ([, candidate]) => !candidate.isDestroyed() && candidate.webContents.id === rendererId,
    );
    if (!entry) return;
    const [displayId, window] = entry;
    if (!interactive && this.#drag?.rendererId === rendererId && !this.#drag.committing) return;
    if (interactive) this.#interactiveDisplays.add(displayId);
    else this.#interactiveDisplays.delete(displayId);
    const display = this.#options.getDisplays().find((candidate) => candidate.id === displayId);
    const placement = display ? this.#placement(display) : undefined;
    this.#cancelCollapse(displayId);
    if (interactive && placement) this.#placeWindow(window, this.#windowBounds(placement, true));
    if (this.#options.windowKind === "x11") this.#applyShape(displayId, window);
    else letPointerThrough(this.#options.pointerForwarding, window, !interactive);
    const wantsKeyboard = interactive && keyboard;
    if (wantsKeyboard && this.#options.windowKind === "panel" && !this.#keyboardReturn.has(displayId)) {
      const focused = this.#options.getFocusedWindow();
      const island = [...this.#windows].find(([, candidate]) => candidate === focused);
      this.#keyboardReturn.set(displayId, island ? (this.#keyboardReturn.get(island[0]) ?? null) : focused);
    }
    const keyboardReturn = interactive ? undefined : this.#keyboardReturn.get(displayId);
    if (!interactive) this.#keyboardReturn.delete(displayId);
    if (window.isFocusable() !== wantsKeyboard) window.setFocusable(wantsKeyboard);
    if (wantsKeyboard && !window.isFocused()) {
      window.focus();
      if (this.#options.windowKind === "x11") forceActivateX11Window(window);
    }
    if (!interactive && placement) this.#scheduleCollapse(displayId, window);
    if (
      keyboardReturn &&
      keyboardReturn !== window &&
      !keyboardReturn.isDestroyed() &&
      keyboardReturn.isVisible() &&
      !keyboardReturn.isMinimized() &&
      window.isFocused()
    ) {
      keyboardReturn.focus();
    }
  }

  #scheduleCollapse(displayId: number, window: BrowserWindow): void {
    this.#collapseTimers.set(
      displayId,
      setTimeout(() => {
        this.#collapseTimers.delete(displayId);
        if (
          this.#interactiveDisplays.has(displayId) ||
          (this.#drag?.displayId === displayId && !this.#drag.committing) ||
          window.isDestroyed()
        )
          return;
        const current = this.#options.getDisplays().find((candidate) => candidate.id === displayId);
        if (!current) return;
        this.#placeWindow(window, this.#windowBounds(this.#placement(current), false));
        if (this.#options.windowKind === "x11") this.#applyShape(displayId, window);
      }, DYNAMIC_ISLAND_COLLAPSE_SETTLE_MS),
    );
  }

  setInputRegion(rendererId: number, rects: AgentDockInputRect[]): void {
    if (this.#options.windowKind !== "x11") return;
    const entry = [...this.#windows].find(
      ([, candidate]) => !candidate.isDestroyed() && candidate.webContents.id === rendererId,
    );
    if (!entry) return;
    const [displayId, window] = entry;
    this.#inputRegions.set(displayId, rects);
    this.#applyShape(displayId, window);
  }

  #boundsGuard(window: BrowserWindow, initialBounds?: Rectangle): OverlayWindowBoundsGuard {
    let guard = this.#boundsGuards.get(window);
    if (!guard) {
      guard = new OverlayWindowBoundsGuard(initialBounds);
      this.#boundsGuards.set(window, guard);
    }
    return guard;
  }

  #placeWindow(window: BrowserWindow, bounds: Rectangle): boolean {
    return this.#boundsGuard(window).place(window, bounds, () => {
      if (this.#options.windowKind === "x11") invalidateX11InputShape(window);
    });
  }

  #applyShapeNow(displayId: number, window: BrowserWindow): void {
    const shapeTimer = this.#shapeTimers.get(displayId);
    if (shapeTimer !== undefined) {
      clearTimeout(shapeTimer);
      this.#shapeTimers.delete(displayId);
    }
    if (this.#options.windowKind !== "x11" || this.#windows.get(displayId) !== window || window.isDestroyed()) return;
    const scaleFactor = this.#options.getDisplays().find((candidate) => candidate.id === displayId)?.scaleFactor;
    this.#setShape(window, this.#inputRegions.get(displayId) ?? [], scaleFactor);
    this.#scheduleInputShape(displayId, window);
  }

  #applyShape(displayId: number, window: BrowserWindow): void {
    if (this.#options.windowKind !== "x11") return;
    if (this.#shapeTimers.has(displayId)) return;
    this.#shapeTimers.set(
      displayId,
      setTimeout(() => {
        this.#shapeTimers.delete(displayId);
        if (this.#windows.get(displayId) !== window || window.isDestroyed()) return;
        const scaleFactor = this.#options.getDisplays().find((candidate) => candidate.id === displayId)?.scaleFactor;
        this.#setShape(window, this.#inputRegions.get(displayId) ?? [], scaleFactor);
        this.#scheduleInputShape(displayId, window);
      }, 0),
    );
  }

  #scheduleInputShape(displayId: number, window: BrowserWindow): void {
    if (this.#options.windowKind !== "x11" || this.#inputShapeTimers.has(displayId)) return;
    this.#inputShapeTimers.set(
      displayId,
      setTimeout(() => {
        this.#inputShapeTimers.delete(displayId);
        if (this.#windows.get(displayId) !== window || window.isDestroyed()) return;
        const display =
          this.#options.getDisplays().find((candidate) => candidate.id === displayId) ??
          this.#options.getPrimaryDisplay();
        setX11InputShape(window, this.#inputRegions.get(displayId) ?? [], display.scaleFactor);
      }, 0),
    );
  }

  #clearShapeTimers(displayId: number): void {
    const shapeTimer = this.#shapeTimers.get(displayId);
    if (shapeTimer !== undefined) {
      clearTimeout(shapeTimer);
      this.#shapeTimers.delete(displayId);
    }
    const inputTimer = this.#inputShapeTimers.get(displayId);
    if (inputTimer !== undefined) {
      clearTimeout(inputTimer);
      this.#inputShapeTimers.delete(displayId);
    }
  }

  #setShape(window: BrowserWindow, shape: Rectangle[], scaleFactor: number | undefined): void {
    if (this.#options.desktopIgnoresWindowShape) return;
    const drawnShape = shape.length > 0 ? shape : NOTHING_DRAWN_X11_SHAPE;
    const key = `${scaleFactor ?? ""}:${shapeKey(drawnShape)}`;
    if (this.#appliedShapes.get(window) === key) return;
    window.setShape(drawnShape);
    this.#appliedShapes.set(window, key);
    if (this.#options.windowKind === "x11") invalidateX11InputShape(window);
  }

  #topMode(): "screen" | "work-area" {
    return this.#options.windowKind === "panel" ? "screen" : "work-area";
  }

  #savedPositionFor(display: Display): DynamicIslandDisplayPosition | null {
    const exact = this.#preference.positions.find((item) => item.displayId === display.id);
    if (exact) return exact;
    const connected = new Set(this.#options.getDisplays().map((candidate) => candidate.id));
    return (
      this.#preference.positions.findLast(
        (item) => !connected.has(item.displayId) && sameDynamicIslandDisplayBounds(item.bounds, display.bounds),
      ) ?? null
    );
  }

  #positionFor(display: Display): { x: number; y: number } | null {
    if (this.#drag?.displayId === display.id) return this.#drag.position;
    const saved = this.#savedPositionFor(display);
    return saved ? { x: saved.x, y: saved.y } : null;
  }

  #placement(display: Display): DynamicIslandPlacement {
    return dynamicIslandPlacement(
      display,
      this.#topMode(),
      this.#positionFor(display),
      this.#notchSize(display)?.height,
      this.#preference.heightPercent,
    );
  }

  #windowBounds(placement: DynamicIslandPlacement, interactive: boolean): Rectangle {
    if (interactive || this.#options.windowKind === "x11") return placement.bounds;
    return placement.compactBounds;
  }

  #syncLayout(displayId: number, window: BrowserWindow, layout: DynamicIslandLayout): void {
    if (!layoutChanged(this.#layouts.get(displayId), layout)) return;
    if (sendToRenderer(window, IPC_ENDPOINTS.dynamicIsland.layout, layout)) {
      this.#layouts.set(displayId, { ...layout });
    }
  }

  #notchSize(display: Pick<Display, "id" | "bounds" | "internal">): DynamicIslandNotchSize | undefined {
    if (this.#options.windowKind !== "panel") return undefined;
    const measured = display.internal ? this.#measuredNotches.get(display.id) : undefined;
    if (measured !== undefined) return measured ?? undefined;
    return dynamicIslandNotchSizeForDisplay(display, "darwin");
  }

  #cancelCollapse(displayId: number): void {
    const timer = this.#collapseTimers.get(displayId);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.#collapseTimers.delete(displayId);
  }

  performAction(action: DynamicIslandAction): Effect.Effect<void, DynamicIslandFailed> {
    return Effect.suspend(() => {
      if (
        action.type === "answer-prompt" ||
        action.type === "respond-approval" ||
        action.type === "send-message" ||
        action.type === "stop-agent"
      ) {
        return this.#performCriticalAction(action);
      }
      return Effect.gen({ self: this }, function* () {
        const window = yield* this.#ensureMainWindow();
        if (action.type !== "dismiss-failure") this.#options.presentMainWindow(window);
        if (action.type !== "open-app" && !sendToRenderer(window, IPC_ENDPOINTS.dynamicIsland.action, action)) {
          return yield* new DynamicIslandFailed({
            cause: new Error(sourceText("error.backend.windowTemporarilyUnavailable")),
          });
        }
      });
    });
  }

  #performCriticalAction(action: CriticalAction): Effect.Effect<void, DynamicIslandFailed> {
    const key = criticalActionKey(action);
    const existing = this.#criticalActions.get(key);
    if (existing) return Deferred.await(existing);
    const done = Deferred.makeUnsafe<void, DynamicIslandFailed>();
    this.#criticalActions.set(key, done);
    return Effect.gen({ self: this }, function* () {
      const window =
        action.type === "answer-prompt" || action.type === "respond-approval" ? yield* this.#ensureMainWindow() : null;
      yield* this.#options.performCriticalAction(action);
      if (window) sendToRenderer(window, IPC_ENDPOINTS.dynamicIsland.action, action);
    }).pipe(
      Effect.onExit((exit) => {
        if (this.#criticalActions.get(key) === done) this.#criticalActions.delete(key);
        return Deferred.done(done, exit);
      }),
    );
  }

  #ensureMainWindow(): Effect.Effect<BrowserWindow, DynamicIslandFailed> {
    return Effect.gen({ self: this }, function* () {
      const current = this.#options.getMainWindow();
      if (current && !current.isDestroyed()) return current;
      const ensureMainWindow = this.#options.ensureMainWindow;
      const created = ensureMainWindow
        ? yield* Effect.tryPromise({
            try: () => ensureMainWindow(),
            catch: (cause) => new DynamicIslandFailed({ cause }),
          })
        : undefined;
      if (!created || created.isDestroyed()) {
        return yield* new DynamicIslandFailed({ cause: new Error(sourceText("error.backend.windowUnavailable")) });
      }
      return created;
    });
  }

  reconcileWindow(): Effect.Effect<void> {
    return this.#windowReconciliation.withPermit(this.#reconcileWindows());
  }

  refreshDisplays(): Effect.Effect<void> {
    return this.reconcileWindow().pipe(Effect.andThen(this.#measureNotches()));
  }

  #measureNotches(): Effect.Effect<void> {
    const readNotches = this.#options.windowKind === "panel" ? this.#options.readNotches : undefined;
    if (!readNotches) return Effect.void;
    return Effect.suspend(() => {
      this.#notchReadingRequest += 1;
      const request = this.#notchReadingRequest;
      return this.#notchReading.withPermit(
        Effect.gen({ self: this }, function* () {
          if (request !== this.#notchReadingRequest) return;
          this.#measuredNotches = yield* readNotches().pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                logger.warn("Unable to read the MacBook notch size:", toLogValue(error.cause));
                return new Map<number, DynamicIslandNotchSize | null>();
              }),
            ),
          );
          yield* this.reconcileWindow();
        }),
      );
    });
  }

  readonly #reconcileWindows = Effect.fn("DynamicIsland.reconcileWindows")(function* (
    this: DynamicIslandWindowController,
  ) {
    if (this.#destroyed || this.#options.windowKind === null || !this.#preference.enabled) {
      this.destroyWindows();
      return;
    }

    const allDisplays = this.#options.getDisplays();
    const builtInDisplays = allDisplays.filter((display) => display.internal);
    const displays = this.#preference.additionalDisplaysEnabled
      ? allDisplays
      : builtInDisplays.length > 0
        ? builtInDisplays
        : [this.#options.getPrimaryDisplay()];
    const displayIds = new Set(displays.map((display) => display.id));
    for (const [displayId, window] of this.#windows) {
      if (displayIds.has(displayId) && !window.isDestroyed()) continue;
      this.#windows.delete(displayId);
      this.#interactiveDisplays.delete(displayId);
      this.#notchSizes.delete(displayId);
      this.#layouts.delete(displayId);
      this.#inputRegions.delete(displayId);
      this.#keyboardReturn.delete(displayId);
      this.#cancelCollapse(displayId);
      this.#clearShapeTimers(displayId);
      this.#boundsGuards.get(window)?.clearRetry();
      if (this.#drag?.displayId === displayId) this.#drag = null;
      if (!window.isDestroyed()) window.destroy();
    }

    for (const display of displays) {
      if (this.#destroyed) return;
      const placement = this.#placement(display);
      const notchSize = this.#notchSize(display);
      const current = this.#windows.get(display.id);
      if (current && !current.isDestroyed()) {
        this.#syncLayout(display.id, current, placement.layout);
        this.#placeWindow(
          current,
          this.#windowBounds(
            placement,
            this.#interactiveDisplays.has(display.id) ||
              this.#collapseTimers.has(display.id) ||
              (this.#drag?.displayId === display.id && !this.#drag.committing),
          ),
        );
        const hidden = !current.isVisible();
        if (this.#options.windowKind === "x11") {
          if (hidden) this.#applyShapeNow(display.id, current);
          else this.#applyShape(display.id, current);
        }
        if (notchSizeChanged(this.#notchSizes.get(display.id), notchSize)) {
          if (sendToRenderer(current, IPC_ENDPOINTS.dynamicIsland.geometry, notchSize ?? null)) {
            this.#rememberNotchSize(display.id, notchSize);
          }
        }
        this.#show(current);
        current.webContents.invalidate();
        continue;
      }
      yield* this.#createDisplayWindow(display, placement).pipe(
        Effect.catch((error) =>
          Effect.sync(() =>
            logger.error(`Unable to load Dynamic Island on display ${display.id}:`, toLogValue(error.cause)),
          ),
        ),
      );
    }
  }).bind(this);

  #show(window: BrowserWindow): void {
    window.showInactive();
    if (this.#options.windowKind !== "x11") return;
    window.setVisibleOnAllWorkspaces(true);
    showOverlaysOnAllKwinDesktops();
  }

  #createDisplayWindow(display: Display, placement: DynamicIslandPlacement): Effect.Effect<void, DynamicIslandFailed> {
    return Effect.try({
      try: () => this.#openDisplayWindow(display, placement),
      catch: (cause) => new DynamicIslandFailed({ cause }),
    }).pipe(Effect.flatten);
  }

  #openDisplayWindow(display: Display, placement: DynamicIslandPlacement): Effect.Effect<void, DynamicIslandFailed> {
    const initialBounds = this.#windowBounds(placement, false);
    const window = this.#options.createWindow(initialBounds);
    const guard = this.#boundsGuard(window, initialBounds);
    this.#windows.set(display.id, window);
    window.setHasShadow(false);
    window.setAlwaysOnTop(true, this.#options.windowKind === "panel" ? "status" : "normal");
    this.#options.topmost?.keep(window);
    if (this.#options.windowKind === "panel") {
      window.excludedFromShownWindowsMenu = true;
      window.setWindowButtonVisibility(false);
      window.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
      window.setHiddenInMissionControl(true);
      keepPanelStationary(window);
    }
    if (this.#options.windowKind === "x11") {
      this.#setShape(window, [], display.scaleFactor);
      const restoreInputShape = () => {
        if (this.#windows.get(display.id) !== window || window.isDestroyed()) return;
        invalidateX11InputShape(window);
        this.#scheduleInputShape(display.id, window);
      };
      window.on("move", () => {
        if (this.#windows.get(display.id) !== window || window.isDestroyed()) return;
        const { x, y } = window.getBounds();
        const previous = this.#lastMovePositions.get(window);
        if (previous?.x === x && previous.y === y) return;
        this.#lastMovePositions.set(window, { x, y });
        restoreInputShape();
      });
      window.on("resize", restoreInputShape);
      window.on("show", restoreInputShape);
      this.#scheduleInputShape(display.id, window);
    } else {
      letPointerThrough(this.#options.pointerForwarding, window, true);
    }
    window.setFocusable(false);
    window.webContents.on("did-finish-load", () => {
      if (this.#windows.get(display.id) !== window || window.isDestroyed()) return;
      const currentDisplay = this.#options.getDisplays().find((candidate) => candidate.id === display.id) ?? display;
      const currentPlacement = this.#placement(currentDisplay);
      sendToRenderer(window, IPC_ENDPOINTS.dynamicIsland.presentation, this.#presentation);
      sendToRenderer(window, IPC_ENDPOINTS.dynamicIsland.preference, this.#preference);
      if (sendToRenderer(window, IPC_ENDPOINTS.dynamicIsland.layout, currentPlacement.layout)) {
        this.#layouts.set(display.id, { ...currentPlacement.layout });
      }
      const notchSize = this.#notchSize(currentDisplay);
      if (sendToRenderer(window, IPC_ENDPOINTS.dynamicIsland.geometry, notchSize ?? null)) {
        this.#rememberNotchSize(display.id, notchSize);
      }
    });
    window.on("hide", () => {
      if (this.#windows.get(display.id) !== window || window.isDestroyed()) return;
      guard.clearRetry();
      this.#clearShapeTimers(display.id);
      this.#appliedShapes.delete(window);
      if (this.#options.windowKind === "x11") invalidateX11InputShape(window);
    });
    window.once("ready-to-show", () => {
      if (this.#windows.get(display.id) !== window || window.isDestroyed()) return;
      if (this.#options.windowKind === "x11") this.#applyShapeNow(display.id, window);
      this.#show(window);
    });
    window.on("blur", () => this.setInteractive(window.webContents.id, false));
    window.webContents.on("context-menu", (_event, params) => {
      if (params.isEditable || this.#windows.get(display.id) !== window || window.isDestroyed()) return;
      this.#options.showContextMenu?.(window, display.id);
    });
    window.on("move", () => {
      const expectedBounds = () => {
        if (this.#windows.get(display.id) !== window || window.isDestroyed()) return null;
        const current = this.#options.getDisplays().find((candidate) => candidate.id === display.id);
        if (!current) return null;
        const interactive =
          this.#interactiveDisplays.has(display.id) ||
          this.#collapseTimers.has(display.id) ||
          (this.#drag?.displayId === display.id && !this.#drag.committing);
        return this.#windowBounds(this.#placement(current), interactive);
      };
      const expected = expectedBounds();
      if (!expected) return;
      guard.correctMove(window, expected, expectedBounds, () => {
        if (this.#options.windowKind === "x11") invalidateX11InputShape(window);
      });
    });
    window.on("closed", () => {
      guard.clearRetry();
      if (this.#windows.get(display.id) === window) {
        this.#windows.delete(display.id);
        this.#interactiveDisplays.delete(display.id);
        this.#notchSizes.delete(display.id);
        this.#layouts.delete(display.id);
        this.#inputRegions.delete(display.id);
        this.#keyboardReturn.delete(display.id);
        this.#cancelCollapse(display.id);
        this.#clearShapeTimers(display.id);
        if (this.#drag?.displayId === display.id) this.#drag = null;
      }
    });
    return Effect.tryPromise({
      try: () => this.#options.loadWindow(window, display, this.#notchSize(display)),
      catch: (cause) => new DynamicIslandFailed({ cause }),
    }).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          guard.clearRetry();
          if (this.#windows.get(display.id) === window) {
            this.#windows.delete(display.id);
            this.#clearShapeTimers(display.id);
            this.#cancelCollapse(display.id);
          }
          this.#notchSizes.delete(display.id);
          this.#layouts.delete(display.id);
          if (this.#drag?.displayId === display.id) this.#drag = null;
          if (!window.isDestroyed()) window.destroy();
        }),
      ),
    );
  }

  destroy(): void {
    this.#destroyed = true;
    this.destroyWindows();
  }

  private publishPreference(): void {
    for (const window of this.#windows.values()) {
      sendToRenderer(window, IPC_ENDPOINTS.dynamicIsland.preference, this.#preference);
    }
  }

  #rememberNotchSize(displayId: number, notchSize: DynamicIslandNotchSize | undefined): void {
    if (notchSize) this.#notchSizes.set(displayId, notchSize);
    else this.#notchSizes.delete(displayId);
  }

  private destroyWindows(): void {
    for (const displayId of [...this.#collapseTimers.keys()]) this.#cancelCollapse(displayId);
    for (const displayId of [...this.#shapeTimers.keys()]) this.#clearShapeTimers(displayId);
    for (const displayId of [...this.#inputShapeTimers.keys()]) this.#clearShapeTimers(displayId);
    const windows = [...this.#windows.values()];
    this.#windows.clear();
    this.#interactiveDisplays.clear();
    this.#notchSizes.clear();
    this.#layouts.clear();
    this.#inputRegions.clear();
    this.#keyboardReturn.clear();
    this.#drag = null;
    for (const window of windows) {
      this.#boundsGuards.get(window)?.clearRetry();
      if (!window.isDestroyed()) window.destroy();
    }
  }
}

function dynamicIslandNotchSizeForDisplay(
  display: Pick<Display, "bounds" | "internal">,
  platform: NodeJS.Platform,
): DynamicIslandNotchSize | undefined {
  if (platform !== "darwin" || !display.internal || !isRecognizedNotchedMacBookDisplay(display)) return undefined;
  return dynamicIslandNotchSize(display);
}

function isRecognizedNotchedMacBookDisplay(display: Pick<Display, "bounds">): boolean {
  const { width, height } = display.bounds;
  if (width <= 0 || height <= 0) return false;
  const referenceAspectRatio = MACBOOK_NOTCH_REFERENCE.displayWidth / MACBOOK_NOTCH_REFERENCE.displayHeight;
  return Math.abs(width / height - referenceAspectRatio) <= MACBOOK_NOTCH_ASPECT_RATIO_TOLERANCE;
}

function notchSizeChanged(
  previous: { width: number; height: number } | undefined,
  next: { width: number; height: number } | undefined,
): boolean {
  return previous?.width !== next?.width || previous?.height !== next?.height;
}

function layoutChanged(previous: DynamicIslandLayout | undefined, next: DynamicIslandLayout): boolean {
  return (
    previous?.detached !== next.detached ||
    previous?.expandDirection !== next.expandDirection ||
    Math.abs((previous?.alignX ?? Number.NaN) - next.alignX) > 0.0005
  );
}

function matchesDisplayPosition(
  item: DynamicIslandDisplayPosition,
  displayId: number,
  display: Pick<Display, "bounds"> | undefined,
  connected: ReadonlySet<number>,
): boolean {
  if (item.displayId === displayId) return true;
  return (
    display !== undefined &&
    !connected.has(item.displayId) &&
    sameDynamicIslandDisplayBounds(item.bounds, display.bounds)
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function dynamicIslandDragRange(
  display: Pick<Display, "bounds" | "workArea">,
  topMode: "screen" | "work-area",
  compactHeight: number,
  notchHeight: number | undefined,
) {
  const clampedPillW = Math.min(
    DYNAMIC_ISLAND_DEFAULT_COMPACT_WIDTH,
    Math.max(1, display.workArea.width - DYNAMIC_ISLAND_EDGE_MARGIN * 2),
    DYNAMIC_ISLAND_INNER_WIDTH,
  );
  const minCenterX = display.workArea.x + DYNAMIC_ISLAND_EDGE_MARGIN + clampedPillW / 2;
  const maxCenterX = Math.max(
    minCenterX,
    display.workArea.x + display.workArea.width - DYNAMIC_ISLAND_EDGE_MARGIN - clampedPillW / 2,
  );
  const topEdge = topMode === "work-area" ? display.workArea.y : display.bounds.y;
  const bottomEdge = display.workArea.y + display.workArea.height;
  const minPillTop = topEdge + DYNAMIC_ISLAND_VERTICAL_PAD;
  const maxPillTop = Math.max(minPillTop, bottomEdge - DYNAMIC_ISLAND_VERTICAL_PAD - compactHeight);
  const defaultCenterX = display.bounds.x + display.bounds.width / 2;
  const defaultPillTop =
    topMode === "work-area"
      ? display.workArea.y + DYNAMIC_ISLAND_VERTICAL_PAD
      : notchHeight !== undefined
        ? display.bounds.y
        : display.bounds.y + DYNAMIC_ISLAND_VERTICAL_PAD;
  return {
    clampedPillW,
    minCenterX,
    maxCenterX,
    topEdge,
    bottomEdge,
    minPillTop,
    maxPillTop,
    defaultCenterX,
    defaultPillTop,
  };
}

function dynamicIslandPlacement(
  display: Pick<Display, "bounds" | "workArea">,
  topMode: "screen" | "work-area",
  position: { x: number; y: number } | null,
  notchHeight: number | undefined,
  heightPercent: number,
): DynamicIslandPlacement {
  if (position === null) {
    const x = Math.round(display.bounds.x + (display.bounds.width - DYNAMIC_ISLAND_WINDOW_SIZE.width) / 2);
    const y = topMode === "work-area" ? display.workArea.y : display.bounds.y;
    const compactH = dynamicIslandCompactHeight(notchHeight, heightPercent);
    const compactWindowH = Math.max(
      DYNAMIC_ISLAND_COMPACT_WINDOW_HEIGHT,
      compactH + DYNAMIC_ISLAND_COMPACT_WINDOW_HOVER_ROOM,
    );
    return {
      bounds: { x, y, ...DYNAMIC_ISLAND_WINDOW_SIZE },
      compactBounds: { x, y, width: DYNAMIC_ISLAND_WINDOW_SIZE.width, height: compactWindowH },
      layout: { ...DEFAULT_DYNAMIC_ISLAND_LAYOUT },
    };
  }
  const compactH = dynamicIslandCompactHeight(undefined, heightPercent);
  const compactWindowH = Math.max(
    DYNAMIC_ISLAND_COMPACT_WINDOW_HEIGHT,
    compactH + DYNAMIC_ISLAND_COMPACT_WINDOW_HOVER_ROOM,
  );
  const range = dynamicIslandDragRange(display, topMode, compactH, notchHeight);
  const pillCenterX = range.minCenterX + clamp01(position.x) * (range.maxCenterX - range.minCenterX);
  const windowX =
    display.workArea.width >= DYNAMIC_ISLAND_WINDOW_SIZE.width
      ? clamp(
          Math.round(pillCenterX - DYNAMIC_ISLAND_WINDOW_SIZE.width / 2),
          display.workArea.x,
          display.workArea.x + display.workArea.width - DYNAMIC_ISLAND_WINDOW_SIZE.width,
        )
      : Math.round(display.workArea.x + (display.workArea.width - DYNAMIC_ISLAND_WINDOW_SIZE.width) / 2);
  const innerRoom = Math.max(0, DYNAMIC_ISLAND_INNER_WIDTH - range.clampedPillW);
  const pillLeftInWindow = pillCenterX - range.clampedPillW / 2 - windowX;
  const alignX = innerRoom > 0 ? clamp01((pillLeftInWindow - DYNAMIC_ISLAND_EDGE_MARGIN) / innerRoom) : 0.5;
  const pillTop = range.minPillTop + clamp01(position.y) * (range.maxPillTop - range.minPillTop);
  const expandDirection =
    pillTop - DYNAMIC_ISLAND_VERTICAL_PAD + DYNAMIC_ISLAND_WINDOW_SIZE.height <= range.bottomEdge ? "down" : "up";
  const expandedY =
    expandDirection === "down"
      ? Math.round(pillTop - DYNAMIC_ISLAND_VERTICAL_PAD)
      : Math.max(
          range.topEdge,
          Math.round(pillTop + compactH + DYNAMIC_ISLAND_VERTICAL_PAD) - DYNAMIC_ISLAND_WINDOW_SIZE.height,
        );
  const compactY =
    expandDirection === "down"
      ? expandedY
      : Math.max(range.topEdge, Math.round(pillTop + compactH + DYNAMIC_ISLAND_VERTICAL_PAD) - compactWindowH);
  return {
    bounds: { x: windowX, y: expandedY, ...DYNAMIC_ISLAND_WINDOW_SIZE },
    compactBounds: { x: windowX, y: compactY, width: DYNAMIC_ISLAND_WINDOW_SIZE.width, height: compactWindowH },
    layout: { detached: true, alignX, expandDirection },
  };
}

function criticalActionKey(action: CriticalAction): string {
  const id =
    action.type === "send-message"
      ? action.clientMessageId
      : action.type === "stop-agent"
        ? action.turnId
        : String(action.requestId);
  return [action.type, action.serverId, action.agentId, id].join("\u0000");
}

function shapeKey(rects: readonly Rectangle[]): string {
  return rects.map((rect) => `${rect.x},${rect.y},${rect.width},${rect.height}`).join(";");
}

function dynamicIslandNotchSize(display: Pick<Display, "bounds">): DynamicIslandNotchSize {
  const displayScale = display.bounds.width / MACBOOK_NOTCH_REFERENCE.displayWidth;
  return {
    width: Math.max(16, Math.round(MACBOOK_NOTCH_REFERENCE.notchWidth * displayScale)),
    height: Math.max(32, Math.round(MACBOOK_NOTCH_REFERENCE.notchHeight * displayScale)),
  };
}

export function requireDynamicIslandSender(actualId: number, expectedIds: ReadonlySet<number>, name: string): void {
  if (!expectedIds.has(actualId)) {
    throw new Error(`Rejected Dynamic Island IPC request outside the ${name}.`);
  }
}
