import {
  type GlobalShortcutStatus,
  IPC_ENDPOINTS,
  isGlobalShortcutKey,
  WISPER_OVERLAY_BOUNDS,
  type WisperConfiguration,
  type WisperDismissInput,
  type WisperIdleBehavior,
  type WisperMode,
  type WisperOverlayStyle,
  type WisperPasteInput,
  type WisperPasteResult,
  type WisperStateEvent,
} from "@openbot/contracts/ipc";
import { withSpaceAfterTranscript } from "@openbot/contracts/transcript-text";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import type { BrowserWindow, Display, Point, Rectangle } from "electron";
import { DesktopShortcut, type DesktopShortcutOptions } from "./desktop-shortcut";
import { type RendererIpcWindow, sendToRenderer } from "./renderer-ipc";
import type { ModifierChordState, ShortcutHold } from "./shortcut-key-state";

const logger = createOpenBotLogger("wisper");

const POLL_INTERVAL_MS = 15;
const DEBOUNCE_TICKS = 1;
const SOLO_MODIFIER_DEBOUNCE_TICKS = 6;
const HOLD_LIMIT_MS = 120_000;
const DISMISS_FALLBACK_MS = 2_000;

type WisperDisplay = Pick<Display, "id" | "bounds" | "workArea">;

interface WisperMainWindow extends RendererIpcWindow {
  once(event: "closed", listener: () => void): unknown;
  webContents: RendererIpcWindow["webContents"] & {
    on(
      event: "did-start-navigation",
      listener: (details: { isMainFrame: boolean; isSameDocument: boolean }) => void,
    ): unknown;
    on(event: "render-process-gone", listener: () => void): unknown;
  };
}

export interface WisperOptions extends DesktopShortcutOptions {
  available: boolean;
  screen: {
    getCursorScreenPoint(): Point;
    getDisplayNearestPoint(point: Point): WisperDisplay;
  };
  watchTalkKey: (talkKey: WisperConfiguration["talkKey"], excludeCode?: string | null) => ShortcutHold | null;
  watchKeyDown: (code: string) => ShortcutHold | null;
  watchModifierChordState: (talkKey: WisperConfiguration["talkKey"]) => ModifierChordState | null;
  isGlideActive: () => boolean;
  isPasteKeyHeld: () => boolean;
  getMainWindow: () => WisperMainWindow | null;
  createWindow: (bounds: Rectangle) => BrowserWindow;
  loadWindow: (window: BrowserWindow) => Promise<void>;
  pasteText: (input: { text: string; pressEnter: boolean; keepInClipboard: boolean }) => Promise<WisperPasteResult>;
}

export const WISPER_SESSION_OUTCOMES = ["pasted", "cancelled", "empty", "permission_denied", "failed"] as const;
export type WisperSessionOutcome = (typeof WISPER_SESSION_OUTCOMES)[number];

export const WISPER_TALK_KEY_KINDS = ["fn", "modifier_chord", "key"] as const;
type WisperTalkKeyKind = (typeof WISPER_TALK_KEY_KINDS)[number];

export interface WisperSessionReport {
  outcome: WisperSessionOutcome;
  mode: WisperMode;
  talkKeyKind: WisperTalkKeyKind;
  overlayStyle: WisperOverlayStyle;
  idleBehavior: WisperIdleBehavior;
  customMicrophone: boolean;
  pressEnter: boolean;
  durationMs: number;
  wordCount?: number;
}

function talkKeyKindOf(talkKey: WisperConfiguration["talkKey"]): WisperTalkKeyKind {
  if (talkKey.code === "Fn" && !talkKey.ctrl && !talkKey.alt && !talkKey.shift && !talkKey.meta) return "fn";
  if (talkKey.code === null) return "modifier_chord";
  return "key";
}

function countWords(text: string): number {
  return text.trim().split(/\s+/u).filter(Boolean).length;
}

function isSoloModifierTalkKey(talkKey: WisperConfiguration["talkKey"]): boolean {
  return (
    talkKey.code === null || (talkKey.code === "Fn" && !talkKey.ctrl && !talkKey.alt && !talkKey.shift && !talkKey.meta)
  );
}

function bottomInsetFor({ bounds, workArea }: WisperDisplay): number {
  return Math.max(0, bounds.y + bounds.height - (workArea.y + workArea.height));
}

function overlayBoundsFor(display: WisperDisplay): Rectangle {
  const { bounds, workArea } = display;
  const inset = bottomInsetFor(display);
  const width = Math.min(WISPER_OVERLAY_BOUNDS.width, workArea.width);
  const height = WISPER_OVERLAY_BOUNDS.height + inset;
  return {
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: bounds.y + bounds.height - height,
    width,
    height,
  };
}

export class WisperController {
  readonly #options: WisperOptions;
  readonly #shortcut: DesktopShortcut;
  readonly #suspended = new Set<"lock" | "sleep">();
  readonly #followed = new WeakSet<WisperMainWindow>();
  #config: WisperConfiguration | null = null;
  #shortcutSuspended = false;
  #window: BrowserWindow | null = null;
  #windowReady = false;
  #pendingStart: WisperStateEvent | null = null;
  #pollTimer: ReturnType<typeof setInterval> | null = null;
  #holdWatcher: ShortcutHold | null = null;
  #escapeWatcher: ShortcutHold | null = null;
  #fnWatcher: ShortcutHold | null | undefined = undefined;
  #modifierChordState: ModifierChordState | null = null;
  #downTicks = 0;
  #keyActive = false;
  #pendingToggle = false;
  #taintedModifiers = false;
  #waitForRelease = false;
  #recording = false;
  #activeId = 0;
  #pasteableId = 0;
  #nextId = 0;
  #sessionStartedAt = 0;
  #sessionReportedId = 0;
  #sessionListeners = new Set<(report: WisperSessionReport) => void>();
  #holdLimitTimer: ReturnType<typeof setTimeout> | null = null;
  #dismissTimer: ReturnType<typeof setTimeout> | null = null;
  #destroyed = false;

  constructor(options: WisperOptions) {
    this.#options = options;
    this.#shortcut = new DesktopShortcut(options, () => this.#onFallbackShortcut());
  }

  get overlayRendererId(): number | undefined {
    return this.#window && !this.#window.isDestroyed() ? this.#window.webContents.id : undefined;
  }

  fnKeyDown(): boolean {
    if (this.#destroyed) return false;
    if (this.#fnWatcher === undefined) this.#fnWatcher = this.#options.watchKeyDown("Fn");
    return this.#fnWatcher?.() === true;
  }

  onSession(listener: (report: WisperSessionReport) => void): () => void {
    this.#sessionListeners.add(listener);
    return () => {
      this.#sessionListeners.delete(listener);
    };
  }

  configure(config: WisperConfiguration | null): GlobalShortcutStatus {
    if (this.#destroyed || !this.#options.available) return "unavailable";
    if (!config) {
      this.#config = null;
      this.#activeId = 0;
      this.#pasteableId = 0;
      this.#stopWatching();
      this.#destroyWindow();
      return "off";
    }

    const mainWindow = this.#options.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return "unavailable";
    this.#followMainWindow(mainWindow);

    const prev = this.#config;
    this.#config = config;
    const status = this.#restartWatching();
    if (status !== "on") {
      this.#destroyWindow();
      return status;
    }
    this.#ensureWindow();

    if (this.#windowReady) {
      this.#syncOverlayConfig(prev?.idleBehavior !== config.idleBehavior);
    }
    return status;
  }

  overlayReady(): void {
    this.#windowReady = true;
    if (this.#config) {
      this.#syncOverlayConfig(true);
    }
    if (this.#pendingStart) {
      const next = this.#pendingStart;
      this.#pendingStart = null;
      this.#sendEvent(next);
    }
  }

  async paste(input: WisperPasteInput): Promise<WisperPasteResult> {
    if (
      this.#destroyed ||
      this.#suspended.size > 0 ||
      this.#pasteableId === 0 ||
      input.id !== this.#pasteableId ||
      !this.#config
    ) {
      return { ok: false, reason: "empty" };
    }
    this.#pasteableId = 0;
    const text = input.text.trim();
    if (!text) {
      this.#emitSession(input.id, "empty");
      return { ok: false, reason: "empty" };
    }
    const { pressEnter, keepInClipboard } = this.#config;
    const result = await this.#options.pasteText({
      text: pressEnter ? text : withSpaceAfterTranscript(text),
      pressEnter,
      keepInClipboard,
    });
    this.#emitSession(
      input.id,
      result.ok
        ? "pasted"
        : result.reason === "permission"
          ? "permission_denied"
          : result.reason === "empty"
            ? "empty"
            : "failed",
      result.ok ? countWords(text) : undefined,
    );
    return result;
  }

  dismissed(input: WisperDismissInput): void {
    const id = typeof input === "number" ? input : input.id;
    const outcome = typeof input === "number" ? "empty" : (input.outcome ?? "empty");
    if (this.#activeId !== 0 && id !== this.#activeId) return;
    if (id > 0 && id === this.#activeId) this.#emitSession(id, outcome);
    this.#clearDismissTimer();
    this.#clearHoldLimitTimer();
    this.#recording = false;
    if (this.#config?.idleBehavior === "ambient" && !this.#suspended.size) return;
    if (this.#window && !this.#window.isDestroyed() && this.#window.isVisible()) {
      this.#window.hide();
    }
  }

  setSuspended(suspended: boolean): void {
    if (this.#destroyed || this.#shortcutSuspended === suspended) return;
    this.#shortcutSuspended = suspended;
    if (suspended && this.#recording) this.#cancelSession();
    this.#restartWatching();
  }

  suspend(reason: "lock" | "sleep"): void {
    this.#suspended.add(reason);
    if (this.#recording) this.#cancelSession();
    this.#clearHoldLimitTimer();
    this.#activeId = 0;
    this.#pasteableId = 0;
    this.#pendingStart = null;
    this.#stopWatching();
    if (this.#windowReady) this.#sendEvent({ kind: "suspend", suspended: true });
    if (this.#window && !this.#window.isDestroyed() && this.#window.isVisible()) {
      this.#window.hide();
    }
  }

  resume(reason: "lock" | "sleep"): void {
    this.#suspended.delete(reason);
    if (!this.#suspended.size && this.#config) {
      const status = this.#restartWatching();
      if (status === "on" && this.#windowReady) {
        this.#sendEvent({ kind: "suspend", suspended: false });
        this.#syncOverlayConfig(true);
      }
    }
  }

  destroy(): void {
    this.#destroyed = true;
    this.#config = null;
    this.#activeId = 0;
    this.#pasteableId = 0;
    this.#stopWatching();
    this.#destroyWindow();
  }

  #syncOverlayConfig(repositionAmbient: boolean): void {
    const config = this.#config;
    const window = this.#window;
    if (!config || !window || window.isDestroyed()) return;
    const display = this.#options.screen.getDisplayNearestPoint(this.#options.screen.getCursorScreenPoint());
    const bottomInset = bottomInsetFor(display);
    if (config.idleBehavior === "ambient" && !this.#suspended.size && repositionAmbient) {
      window.setBounds(overlayBoundsFor(display), false);
      window.setIgnoreMouseEvents(true);
      if (!window.isVisible()) window.showInactive();
    }
    this.#sendEvent({
      kind: "config",
      overlayStyle: config.overlayStyle,
      idleBehavior: config.idleBehavior,
      doneHoldMs: config.doneHoldMs,
      keepMicWarm: config.keepMicWarm,
      microphoneId: config.microphoneId,
      bottomInset,
    });
    if (config.idleBehavior === "hide" && !this.#recording && window.isVisible()) {
      this.#clearDismissTimer();
      const current = this.#activeId;
      this.#dismissTimer = setTimeout(() => {
        if (this.#config?.idleBehavior === "hide" && !this.#recording && this.#activeId === current) {
          if (this.#window && !this.#window.isDestroyed() && this.#window.isVisible()) this.#window.hide();
        }
      }, DISMISS_FALLBACK_MS);
    }
  }

  #followMainWindow(window: WisperMainWindow): void {
    if (this.#followed.has(window)) return;
    this.#followed.add(window);
    const reset = () => {
      const main = this.#options.getMainWindow();
      if (!main || main === window) this.configure(null);
    };
    window.webContents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) reset();
    });
    window.webContents.on("render-process-gone", reset);
    window.once("closed", reset);
  }

  #ensureWindow(): void {
    if (this.#window && !this.#window.isDestroyed()) return;
    const display = this.#options.screen.getDisplayNearestPoint(this.#options.screen.getCursorScreenPoint());
    const bounds = overlayBoundsFor(display);
    const window = this.#options.createWindow(bounds);
    window.setIgnoreMouseEvents(true);
    this.#window = window;
    this.#windowReady = false;
    window.once("closed", () => {
      if (this.#window === window) {
        this.#window = null;
        this.#windowReady = false;
        this.#recording = false;
      }
    });
    window.webContents.once("render-process-gone", () => {
      if (this.#window === window) this.#destroyWindow();
    });
    void this.#options.loadWindow(window).catch((error) => {
      logger.warn("Unable to load Wisper overlay window:", toLogValue(error));
    });
  }

  #destroyWindow(): void {
    this.#clearDismissTimer();
    this.#clearHoldLimitTimer();
    this.#pendingStart = null;
    this.#recording = false;
    this.#windowReady = false;
    const window = this.#window;
    this.#window = null;
    if (window && !window.isDestroyed()) window.destroy();
  }

  #stopWatching(): void {
    if (this.#pollTimer !== null) {
      clearInterval(this.#pollTimer);
      this.#pollTimer = null;
    }
    this.#holdWatcher = null;
    this.#escapeWatcher = null;
    this.#modifierChordState = null;
    this.#downTicks = 0;
    this.#keyActive = false;
    this.#pendingToggle = false;
    this.#taintedModifiers = false;
    this.#waitForRelease = false;
    this.#shortcut.configure(null);
  }

  #restartWatching(): GlobalShortcutStatus {
    this.#stopWatching();
    if (this.#destroyed || !this.#config) return "off";
    if (this.#shortcutSuspended || this.#suspended.size > 0) return "on";

    const watcher = this.#options.watchTalkKey(this.#config.talkKey, null);
    if (watcher) {
      this.#holdWatcher = watcher;
      this.#escapeWatcher = this.#options.watchKeyDown("Escape");
      this.#modifierChordState = isSoloModifierTalkKey(this.#config.talkKey)
        ? this.#options.watchModifierChordState(this.#config.talkKey)
        : null;
      this.#waitForRelease = watcher();
      this.#taintedModifiers = this.#modifierChordState?.anyModifierDown() ?? false;
      this.#pollTimer = setInterval(() => this.#pollKey(), POLL_INTERVAL_MS);
      return "on";
    }

    if (isGlobalShortcutKey(this.#config.talkKey)) {
      return this.#shortcut.configure(this.#config.talkKey);
    }
    return "taken";
  }

  #onFallbackShortcut(): void {
    if (!this.#config || this.#shortcutSuspended || this.#suspended.size > 0 || this.#options.isGlideActive()) return;
    if (this.#recording) this.#stopSession();
    else this.#startSession();
  }

  #pollKey(): void {
    if (this.#options.isPasteKeyHeld()) return;
    const config = this.#config;
    const watcher = this.#holdWatcher;
    if (!config || !watcher) {
      this.#stopWatching();
      return;
    }

    const modifierOnly = isSoloModifierTalkKey(config.talkKey);
    const chord = modifierOnly ? this.#modifierChordState : null;
    const anyMod = chord ? chord.anyModifierDown() : false;
    const hasActiveState =
      this.#recording ||
      this.#keyActive ||
      this.#pendingToggle ||
      this.#taintedModifiers ||
      this.#waitForRelease ||
      this.#downTicks > 0;
    if (modifierOnly && !anyMod && !hasActiveState) return;
    const extraMod = chord && anyMod ? chord.extraModifierDown() : false;
    const otherKey = chord && !(anyMod && extraMod) ? chord.anyNonModifierDown() : false;

    if (this.#recording) {
      if (this.#escapeWatcher?.() || (modifierOnly && config.mode === "hold" && (otherKey || extraMod))) {
        this.#cancelSession();
        this.#waitForRelease = true;
        this.#pendingToggle = false;
        this.#taintedModifiers = modifierOnly;
        return;
      }
    }

    if (this.#options.isGlideActive()) {
      if (this.#recording) this.#cancelSession();
      this.#downTicks = 0;
      this.#keyActive = false;
      this.#pendingToggle = false;
      this.#taintedModifiers = anyMod || otherKey;
      return;
    }

    const down = watcher();

    if (modifierOnly) {
      if (!anyMod && !otherKey) {
        const shouldToggle = this.#pendingToggle && !this.#taintedModifiers;
        this.#pendingToggle = false;
        this.#taintedModifiers = false;
        this.#waitForRelease = false;
        this.#downTicks = 0;
        if (this.#keyActive) {
          this.#keyActive = false;
          if (config.mode === "hold" && this.#recording) this.#stopSession();
        }
        if (shouldToggle) {
          if (this.#recording) this.#stopSession();
          else this.#startSession();
        }
        return;
      }

      if (extraMod || otherKey) {
        this.#taintedModifiers = true;
        this.#pendingToggle = false;
        this.#downTicks = 0;
        if (config.mode === "hold" && this.#keyActive) {
          this.#keyActive = false;
          if (this.#recording) this.#cancelSession();
        }
        return;
      }

      if (this.#taintedModifiers || this.#waitForRelease) {
        this.#downTicks = 0;
        return;
      }

      if (down) {
        if (config.mode === "toggle") {
          this.#pendingToggle = true;
          return;
        }
        if (!this.#keyActive && ++this.#downTicks >= SOLO_MODIFIER_DEBOUNCE_TICKS) {
          this.#keyActive = true;
          this.#startSession();
        }
        return;
      }

      this.#downTicks = 0;
      if (this.#keyActive) {
        this.#keyActive = false;
        if (config.mode === "hold" && this.#recording) this.#stopSession();
      }
      return;
    }

    if (this.#waitForRelease) {
      if (!down) this.#waitForRelease = false;
      this.#downTicks = 0;
      return;
    }

    if (down) {
      if (!this.#keyActive && ++this.#downTicks >= DEBOUNCE_TICKS) {
        this.#keyActive = true;
        if (config.mode === "hold") {
          this.#startSession();
        } else if (this.#recording) {
          this.#stopSession();
        } else {
          this.#startSession();
        }
      }
      return;
    }

    this.#downTicks = 0;
    if (this.#keyActive) {
      this.#keyActive = false;
      if (config.mode === "hold" && this.#recording) {
        this.#stopSession();
      }
    }
  }

  #startSession(): void {
    const config = this.#config;
    if (!config) return;
    this.#ensureWindow();
    const window = this.#window;
    if (!window || window.isDestroyed()) return;

    this.#clearDismissTimer();
    this.#clearHoldLimitTimer();
    const id = ++this.#nextId;
    this.#activeId = id;
    this.#pasteableId = id;
    this.#sessionStartedAt = Date.now();
    this.#recording = true;
    this.#holdLimitTimer = setTimeout(() => {
      if (this.#recording && this.#activeId === id) {
        this.#stopSession();
        this.#waitForRelease = true;
      }
    }, HOLD_LIMIT_MS);

    const display = this.#options.screen.getDisplayNearestPoint(this.#options.screen.getCursorScreenPoint());
    const bottomInset = bottomInsetFor(display);
    window.setBounds(overlayBoundsFor(display), false);
    window.setIgnoreMouseEvents(true);
    if (!window.isVisible()) window.showInactive();

    const event: WisperStateEvent = {
      kind: "start",
      id,
      overlayStyle: config.overlayStyle,
      mode: this.#holdWatcher ? config.mode : "toggle",
      bottomInset,
    };
    if (!this.#windowReady) {
      this.#pendingStart = event;
      return;
    }
    this.#sendEvent(event);
  }

  #stopSession(): void {
    if (!this.#recording) return;
    this.#recording = false;
    this.#clearHoldLimitTimer();
    if (!this.#windowReady) {
      this.#pendingStart = null;
      if (
        this.#config?.idleBehavior !== "ambient" &&
        this.#window &&
        !this.#window.isDestroyed() &&
        this.#window.isVisible()
      ) {
        this.#window.hide();
      }
      return;
    }
    this.#sendEvent({ kind: "stop", id: this.#activeId });
  }

  #cancelSession(): void {
    if (!this.#recording) return;
    this.#recording = false;
    this.#pasteableId = 0;
    this.#clearHoldLimitTimer();
    const id = this.#activeId;
    this.#emitSession(id, "cancelled");
    if (!this.#windowReady) {
      this.#pendingStart = null;
      if (
        this.#config?.idleBehavior !== "ambient" &&
        this.#window &&
        !this.#window.isDestroyed() &&
        this.#window.isVisible()
      ) {
        this.#window.hide();
      }
      return;
    }
    this.#sendEvent({ kind: "cancel", id });
    if (this.#config?.idleBehavior === "hide") {
      this.#clearDismissTimer();
      this.#dismissTimer = setTimeout(() => this.dismissed(id), DISMISS_FALLBACK_MS);
    }
  }

  #clearHoldLimitTimer(): void {
    if (this.#holdLimitTimer !== null) {
      clearTimeout(this.#holdLimitTimer);
      this.#holdLimitTimer = null;
    }
  }

  #clearDismissTimer(): void {
    if (this.#dismissTimer !== null) {
      clearTimeout(this.#dismissTimer);
      this.#dismissTimer = null;
    }
  }

  #emitSession(id: number, outcome: WisperSessionOutcome, wordCount?: number): void {
    const config = this.#config;
    if (!config || id <= 0 || this.#sessionReportedId === id || this.#sessionListeners.size === 0) return;
    this.#sessionReportedId = id;
    const durationMs = this.#sessionStartedAt > 0 ? Math.max(0, Date.now() - this.#sessionStartedAt) : 0;
    const report: WisperSessionReport = {
      outcome,
      mode: this.#holdWatcher ? config.mode : "toggle",
      talkKeyKind: talkKeyKindOf(config.talkKey),
      overlayStyle: config.overlayStyle,
      idleBehavior: config.idleBehavior,
      customMicrophone: config.microphoneId !== null,
      pressEnter: config.pressEnter,
      durationMs,
      ...(wordCount !== undefined ? { wordCount } : {}),
    };
    for (const listener of this.#sessionListeners) {
      try {
        listener(report);
      } catch {}
    }
  }

  #sendEvent(event: WisperStateEvent): void {
    const window = this.#window;
    if (!window || window.isDestroyed()) return;
    sendToRenderer(window, IPC_ENDPOINTS.wisper.state, event);
  }
}
