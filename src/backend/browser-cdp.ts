import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import type {
  BrowserActionHistoryEntry,
  BrowserDiagnosticEntry,
  BrowserFocus,
  BrowserJsonValue,
  BrowserLocation,
  BrowserSnapshot,
  BrowserTarget,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isBoolean, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import {
  BROWSER_VIEW_FILE_CHOOSER_ACCEPT_MAX,
  BROWSER_VIEW_MAX_CLIPBOARD_TEXT,
  type BrowserViewFileChooser,
} from "@openbot/contracts/team-protocol/browser-view-v1";
import { sourceText } from "@openbot/i18n/source";
import { redactText } from "@openbot/logging";
import { Deferred, Effect, Exit, Fiber, Option, Result, Schedule, Scope, Semaphore } from "effect";
import type { NativeImage, WebContents } from "electron";
import { type CaptchaArea, findCaptchaArea, sameCaptchaArea } from "./browser-captcha-area";
import {
  BROWSER_CARD_FIELDS,
  type BrowserCardField,
  type BrowserCardFieldDescription,
  type BrowserCardFillResult,
  type BrowserCardTargets,
  CARD_FIELD_CHECK_FUNCTION,
  CARD_FIELD_DESCRIPTION_FUNCTION,
  CARD_FIELD_FINGERPRINT_FUNCTION,
  CARD_FIELD_SELECT_FUNCTION,
  CARD_SELECT_OPTION_FUNCTION,
  cardFieldAccepts,
  cardFieldText,
  LOADED_FROM_NETWORK,
  parseCardFieldDescription,
} from "./browser-card-fill";
import {
  CARD_MASK_HOLDS_SELECTION,
  type CardMask,
  HIDE_CARD_FIELD_FUNCTION,
  WATCH_CARD_FUNCTION,
} from "./browser-card-mask";
import {
  buttonMask,
  dispatchComposition,
  dispatchKeyedText,
  dispatchMouseClick,
  dispatchPointerMove,
  dispatchShortcut,
  dispatchText,
  dispatchTextKey,
  focusedTextPieces,
  modifierMask,
  namedKey,
  type PointerPoint,
  pressesMouse,
  printableKeyCode,
  releasesInput,
  SHIFT_MODIFIER,
  startsInput,
} from "./browser-cdp-input";
import {
  boundSerializedSnapshot,
  CardValueScrub,
  collectBoundedSnapshot,
  collectFocus,
  collectionElements,
  controlIdentity,
  cssObjectMatch,
  describeTargetCandidates,
  domControlIdentityScript,
  ELEMENT_TEXT_EXPRESSION,
  elementRules,
  fallbackRole,
  type HiddenInputUse,
  hiddenInputUse,
  MAX_SNAPSHOT_SCANNED_NODES,
  MAX_TARGET_CANDIDATES,
  pageContainsText,
  readNestedFrame,
  type SemanticMatch,
  SNAPSHOT_ELEMENTS_INCOMPLETE_NOTE,
  SNAPSHOT_EMPTY_PAGE_NOTE,
  SNAPSHOT_OVERLAY_KEPT_NOTE,
  type SnapshotTarget,
  semanticAxMatches,
  type TargetCandidateText,
  type TargetRecord,
  visibleTextObjectMatches,
  withNestedFrames,
} from "./browser-cdp-snapshot";
import {
  assertBeforeDeadline,
  automationContextId,
  axValue,
  type CdpResult,
  clamp,
  exceptionDescription,
  frameAutomationContextId,
  frameIds,
  isFiniteNumber,
  isSessionGone,
  numberValue,
  recordValue,
  type SendCommand,
  skipGoneFrame,
  stringValue,
} from "./browser-cdp-values";
import { type DetectedChallenge, detectChallenge, PICTURE_VENDOR } from "./browser-challenge";
import {
  type ChoiceOption,
  formatIsoDate,
  rankChoices,
  rankDatePartChoices,
  readBackMatches,
} from "./browser-choice-match";
import { CODE_FIELD_WORDS_SCRIPT } from "./browser-code-field-words";
import {
  BrowserInputHold,
  type BrowserOperationError,
  browserCall,
  browserFailure,
  browserSync,
  keptValueFailure,
  SUBMIT_BUTTON_NOT_READY,
  secureInputFailure,
} from "./browser-effects";
import {
  type BrowserFieldInput,
  type BrowserFillFieldsProgress,
  type BrowserPreparedField,
  fillDocumentId,
  fillFieldsFailure,
  fillPreparedFields,
  inspectFillField,
  requireFillTime,
} from "./browser-fill-fields";
import {
  describeBrowserTarget,
  isCommittedNavigationTimeout,
  stopLoadingAndWait,
  waitForLoading,
} from "./browser-navigation";
import { BrowserPageRequests } from "./browser-page-requests";
import {
  dateBeforeKeys,
  ENTER_PICKER_VALUE_FUNCTION,
  MAX_PICKER_TABS,
  partsBetweenKeys,
  pickerValueEntered,
} from "./browser-picker-fields";
import { guardedPress } from "./browser-press-guard";
import { createScreencastAckPacer } from "./browser-screencast-pacing";
import {
  PAGE_SCRIPTS_DISABLED,
  probeSettle,
  SETTLE_BUSY_WAIT_MS,
  SETTLE_RESERVE_MS,
  waitForFirstDraw,
  waitForSettle,
} from "./browser-settle";
import { elementBody } from "./browser-snapshot-delivery";
import type { BrowserTabEnvironment } from "./browser-state";
import { CLICK_READ_TIMEOUT_MS, readClickTarget } from "./browser-user-click";
import { BROWSER_VALUE_TOO_LARGE } from "./model-text-limit";
import type { VaultCardSecret } from "./vault-items";

export const SNAPSHOT_NAVIGATED_MESSAGE = "Page navigated during the browser snapshot. Take a fresh snapshot.";

const ACTION_TIMEOUT_MS = 10_000;
export const SECURE_ENTRY_TIMEOUT_MS = 10_000;
export const SUBMIT_BUTTON_WAIT_MS = 7_000;
const SUBMIT_BUTTON_MIN_WAIT_MS = 2_000;
const SUBMIT_CLICK_RESERVE_MS = 1_000;

function submitButtonWaitMs(entryElapsedMs: number, entersCode: boolean): number {
  if (entersCode) return SUBMIT_BUTTON_MIN_WAIT_MS;
  const remaining = SECURE_ENTRY_TIMEOUT_MS - SUBMIT_CLICK_RESERVE_MS - entryElapsedMs;
  return Math.max(SUBMIT_BUTTON_MIN_WAIT_MS, Math.min(SUBMIT_BUTTON_WAIT_MS, remaining));
}

const UNSAVED_CHANGES_ADVICE =
  "Do not repeat it. Save the changes on the page, or open the address in a new tab. close_tab closes the page with no question and loses text that was not saved: if the user typed it, ask the user first.";
export const LEAVE_REFUSED_NOTE = `The page warns about unsaved changes, so it stayed open: the link, download or form that this action started did not open. ${UNSAVED_CHANGES_ADVICE}`;
export const NAVIGATION_REFUSED = `The page warns about unsaved changes, so it stayed open and the navigation did not start. ${UNSAVED_CHANGES_ADVICE}`;
const SELECT_RELOAD_UNCONFIRMED = "The page reloaded after the select changed. Take a snapshot to check the selection.";
const SELECT_RELOAD_UNKNOWN =
  "The page reloaded before select_option reached the requested option, so the page can now be for another option. Take a snapshot to check the page before you continue.";
const SELECT_RELOAD_OUT_OF_REACH =
  "The page reloads after each change of this select, so select_option could not reach the requested selection. The select now shows another selection. Use evaluate to select the options and send one change event.";
const FIND_REQUESTED_OPTION = `(select, requested) => {
  const options = Array.from(select.options);
  const samePlace = options.length === requested.optionCount ? options[requested.index] : undefined;
  const matches = options.filter(option => option.value === requested.value &&
    (requested.uniqueValue || (option.label || option.text) === requested.label));
  if (matches.length === 0 || matches.includes(samePlace)) return samePlace;
  return matches.find(option => option.selected) ?? matches[0];
}`;
const FIND_EXACT_REQUESTED_OPTION = `(select, requested) => {
  const option = (${FIND_REQUESTED_OPTION})(select, requested);
  const exact = option?.value === requested.value &&
    (requested.uniqueValue || (option.label || option.text) === requested.label);
  return exact ? option : undefined;
}`;
const SELECT_KEY_CORRECTION_MS = 2_000;
const WATCH_SELECT_KEY = `function(requested) {
  const startIndex = this.selectedIndex;
  const armedAt = performance.now();
  const view = this.ownerDocument.defaultView;
  const watch = { changed: false };
  const land = event => {
    const fromKey = event.isTrusted && performance.now() - armedAt < ${SELECT_KEY_CORRECTION_MS};
    if (watch.changed || (event.currentTarget !== this && (!fromKey || this.selectedIndex === startIndex))) return;
    watch.changed = true;
    const option = (${FIND_EXACT_REQUESTED_OPTION})(this, requested);
    if (fromKey && option && !option.selected && !option.matches(':disabled')) option.selected = true;
  };
  const targets = [view, this];
  for (const target of targets) for (const type of ['input', 'change']) target.addEventListener(type, land, true);
  watch.stop = () => {
    for (const target of targets) for (const type of ['input', 'change']) target.removeEventListener(type, land, true);
  };
  globalThis.openbotSelectWatch = watch;
  return startIndex;
}`;
const READ_SELECT_KEY = `function() {
  const watch = globalThis.openbotSelectWatch;
  globalThis.openbotSelectWatch = undefined;
  watch.stop();
  return watch.changed;
}`;
const SET_REQUESTED_OPTION = `function(requested) {
  const option = (${FIND_EXACT_REQUESTED_OPTION})(this, requested);
  if (!option) throw new Error('Requested select option is no longer available.');
  if (this.matches(':disabled') || option.matches(':disabled')) throw new Error('A requested option is disabled.');
  if (option.selected) return;
  option.selected = true;
  this.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  this.dispatchEvent(new Event('change', { bubbles: true }));
}`;
const WAIT_TIMEOUT_MS = 30_000;
const BROWSER_LOCATION_DEFAULT_ACCURACY = 50;
const PAGE_ANSWER_WAIT_MS = 2_000;
const PAGE_ANSWER_RETRY_MS = 100;
const SNAPSHOT_CONTROL_RESERVE_MS = 2_500;
const MAX_CONTROL_LABELS = 4;
const INTERACTIVE_CONTENT_SELECTOR =
  'a[href], area[href], button, details, embed, iframe, input:not([type="hidden"]), select, textarea, summary, audio[controls], video[controls], [contenteditable=""], [contenteditable="true" i], [tabindex]:not([tabindex^="-"]), [role="link" i], [role="button" i], [role="checkbox" i], [role="radio" i], [role="switch" i], [role="menuitem" i], [role="tab" i], [role="option" i], [role="combobox" i], [role="textbox" i]';
const MAX_RESULT_BYTES = 64 * 1024;
const DOCUMENT_ID_PROPERTY = "__openbot_browser_document_id__";
const MAX_SNAPSHOT_FRAMES = 12;
const FRAME_ATTACH = {
  autoAttach: true,
  waitForDebuggerOnStart: false,
  flatten: true,
  filter: [{ type: "iframe", exclude: false }],
};
const DOM_QUIET_MS = 150;
const REQUEST_QUIET_MS = 100;
const REQUEST_BUSY_MS = 800;
const REQUEST_POLL_MS = 25;
const SNAPSHOT_REDIRECTS = 2;
const SNAPSHOT_REDIRECT_WAIT_MS = 5_000;
const CHOOSER_WAIT_MS = 5_000;
const CHOOSER_ARM_WAIT_MS = 250;
const CHOOSER_CLOSED_ERROR = "The page no longer waits for files.";
const DROP_FRAME_WAIT_MS = 1_500;
const SCALE_PROBE_SIZE = 100;
const RECORDED_PAGE_MAX_SCALE = 2;
const UNDRAWN_VIEW_ERROR = "UnknownVizError";
const UNDRAWN_VIEW_RETRY_MS = 50;
const UNDRAWN_VIEW_WAIT_MS = 3_000;
const NEXT_FRAME_SCRIPT =
  "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))))";
const NEXT_FRAME_WAIT_MS = 500;
const DROP_FRAME_SCRIPT = "new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))";
const NEW_PAGE_MS = 1_500;
const NEW_PAGE_FRAME_SCRIPT = `performance.now() - (performance.getEntriesByType("navigation")[0]?.responseStart ?? 0) < ${NEW_PAGE_MS} && ${DROP_FRAME_SCRIPT}`;
const FIELD_NAME_SCRIPT = `const words = (text) => text.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').normalize('NFC').replace(/[^\\p{L}\\p{M}\\p{N}]+/gu, ' ');
  const labelledBy = (this.getAttribute('aria-labelledby') ?? '').split(/\\s+/).map((id) => (id && this.getRootNode().getElementById?.(id)?.textContent) || '');
  const named = words([this.id, this.name, this.getAttribute('aria-label') ?? '', this.getAttribute('placeholder') ?? '', this.title, ...[...(this.labels ?? [])].map((label) => label.textContent ?? ''), ...labelledBy].join(' '));`;
const NEW_PASSWORD_FIELD = `function() {
  const autocomplete = (this.getAttribute('autocomplete') ?? '').toLowerCase().split(/\\s+/);
  if (autocomplete.includes('current-password')) return false;
  if (autocomplete.includes('new-password')) return true;
  ${FIELD_NAME_SCRIPT}
  return /\\b(?:new|confirm|create|repeat|retype|re ?enter|choose)(?: [a-z]+)? ?pass ?word\\b|\\bpass ?word ?(?:again|confirm|confirmation|repeat)\\b/.test(named);
}`;

const waitForFrame = Effect.fn("Browser.waitForFrame")(function* (
  send: SendCommand,
  sessionId: string | undefined,
  deadline: number | undefined,
  expression = DROP_FRAME_SCRIPT,
) {
  const frameWaitMs =
    deadline === undefined
      ? DROP_FRAME_WAIT_MS
      : Math.min(DROP_FRAME_WAIT_MS, deadline - Date.now() - SETTLE_RESERVE_MS);
  if (frameWaitMs <= 0) return;
  yield* Effect.gen(function* () {
    const contextId = yield* automationContextId(send, sessionId);
    yield* send("Runtime.evaluate", { expression, contextId, awaitPromise: true }, sessionId);
  }).pipe(Effect.timeoutOrElse({ duration: frameWaitMs, orElse: () => Effect.void }), Effect.ignore);
});

type ActionDispatch = () => void;

interface FocusLink {
  backendNodeId: number;
  sessionId: string | undefined;
  contextId: number;
}

interface FocusedField {
  backendNodeId: number;
  sessionId: string | undefined;
  chain: readonly FocusLink[];
}

export interface SnapshotReadResult {
  snapshot: BrowserSnapshot;
  recommendImage: boolean;
  imageReason: string;
  challenge: DetectedChallenge | null;
}

export interface BrowserPageStatus {
  title: string;
  url: string;
  loading: boolean;
  focus: BrowserFocus | null;
}

export interface BrowserUploadAssignment {
  inputId: string;
  documentId: string;
}

export type BrowserFileChooserReport = (chooser: BrowserViewFileChooser | null) => void;

interface PersonFileChooser {
  id: string;
  backendNodeId: number;
  sessionId: string | undefined;
  multiple: boolean;
  report: BrowserFileChooserReport;
  heldInput: string | undefined;
}

export interface SnapshotContext {
  tabId: string;
  revision: number;
  environment: BrowserTabEnvironment;
  diagnostics: BrowserDiagnosticEntry[];
  actions: BrowserActionHistoryEntry[];
  deadline: number;
}

export interface BrowserScreencastOptions {
  quality: number;
  maxWidth: number;
  maxHeight: number;
  tallPageMaxHeight: number;
  viewport?: { width: number; height: number };
  onPageCopy?: (text: string) => void;
  watchDialogs?: boolean;
}

export interface BrowserScreencastFrame {
  sequence: number;
  width: number;
  height: number;
  image: Uint8Array;
}

interface ScreencastPicture {
  image: Uint8Array;
  width: number;
  height: number;
}

interface ScreencastView {
  readonly options: BrowserScreencastOptions;
  readonly show: (picture: ScreencastPicture) => void;
  rejoin: () => void;
  refit: () => void;
}

type ScreencastLimits = Pick<BrowserScreencastOptions, "quality" | "maxWidth" | "maxHeight">;

const TALL_PAGE_MAX_PIXELS = 1_600_000;

function limitsForEveryView(
  views: ReadonlySet<ScreencastView>,
  page: { width: number; height: number } | null,
): ScreencastLimits | undefined {
  if (views.size === 0) return undefined;
  const options = [...views].map((view) => view.options);
  const quality = Math.min(...options.map((option) => option.quality));
  const maxWidth = Math.min(...options.map((option) => option.maxWidth));
  const maxHeight = Math.min(...options.map((option) => option.maxHeight));
  if (!page || page.height <= page.width) return { quality, maxWidth, maxHeight };
  const pixels = Math.min(TALL_PAGE_MAX_PIXELS, maxWidth * maxHeight);
  const tallest = Math.min(...options.map((option) => option.tallPageMaxHeight));
  const samePixels = Math.floor(Math.sqrt((pixels * page.height) / page.width));
  const tallHeight = Math.max(maxHeight, Math.min(tallest, samePixels));
  const tallWidth = Math.min(maxWidth, Math.ceil((tallHeight * page.width) / page.height));
  return { quality, maxWidth: tallWidth, maxHeight: tallHeight };
}

function sameLimits(left: ScreencastLimits, right: ScreencastLimits): boolean {
  return left.quality === right.quality && left.maxWidth === right.maxWidth && left.maxHeight === right.maxHeight;
}

export type BrowserViewportInput =
  | {
      type: "pointer";
      action: "move" | "down" | "up" | "wheel";
      x: number;
      y: number;
      button: "left" | "middle" | "right";
      clickCount: number;
      deltaX: number;
      deltaY: number;
      modifiers: number;
    }
  | { type: "key"; action: "down" | "up" | "char"; key: string; code: string; text: string; modifiers: number }
  | { type: "paste"; text: string }
  | { type: "cut"; text: string };

const FOCUSED_SELECTION = `
  let doc = document;
  let active = doc.activeElement;
  for (;;) {
    if (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    else if (active?.tagName === "IFRAME" && active.contentDocument?.activeElement) {
      doc = active.contentDocument;
      active = doc.activeElement;
    } else break;
  }
  const isField = active?.tagName === "TEXTAREA" || active?.tagName === "INPUT";
  const selected = () => {
    if (active?.tagName === "INPUT" && active.type === "password") return "";
    if (isField) {
      const start = active.selectionStart;
      const end = active.selectionEnd;
      return typeof start === "number" && typeof end === "number" ? active.value.slice(start, end) : "";
    }
    const root = active?.getRootNode() ?? doc;
    const selection = typeof root.getSelection === "function" ? root.getSelection() : doc.getSelection();
    return selection?.toString() ?? "";
  };`;

const FOCUSED_FRAME_SCRIPT = `(() => {${FOCUSED_SELECTION}
  return active?.tagName === "IFRAME" || active?.tagName === "FRAME" ? active : null;
})()`;

const MAX_FOCUSED_FRAME_DEPTH = 8;
const CLICK_PRESS_ATTEMPTS = 3;

const COUNT_TYPED_KEYS = `
  globalThis.openbotTypedKeys?.view.removeEventListener('keydown', globalThis.openbotTypedKeys.listener, true);
  const typedKeys = {
    view: this.ownerDocument.defaultView, count: 0, text: 'value' in this ? String(this.value) : this.textContent,
    listener: () => { typedKeys.count += 1; },
  };
  typedKeys.view.addEventListener('keydown', typedKeys.listener, true);
  globalThis.openbotTypedKeys = typedKeys;`;
const FIELD_KEEPS_VALUE = `const keepsValue = (value, text) => value === text || (value.length === text.length && /^(?:\\*+|•+|●+)$/.test(value));`;
const TYPED_KEY_ARRIVED_FUNCTION = `function(expected) {
  const typedKeys = globalThis.openbotTypedKeys;
  if (!typedKeys) return true;
  typedKeys.view.removeEventListener('keydown', typedKeys.listener, true);
  globalThis.openbotTypedKeys = undefined;
  const text = 'value' in this ? String(this.value) : this.textContent;
  return typedKeys.count >= expected || text !== typedKeys.text;
}`;
const SAVE_TYPED_TEXT_FUNCTION = `function() {
  if (globalThis.openbotTypedKeys) globalThis.openbotTypedKeys.text = 'value' in this ? String(this.value) : this.textContent;
}`;
const PASTE_APPLY_WAIT_MS = 1000;
const PASTE_HANDLER_WAIT_MS = 50;
const COMPOSITION_APPLY_WAIT_MS = 50;
const PASTE_TEXT_FUNCTION = `function(text) {
  if ('value' in this || !this.isContentEditable) return false;
  let host = this;
  while (host.parentElement?.isContentEditable) host = host.parentElement;
  const root = host.getRootNode();
  const selection = () => typeof root.getSelection === 'function' ? root.getSelection() : host.ownerDocument.getSelection();
  const state = () => JSON.stringify([host.textContent, selection()?.toString() ?? '']);
  const before = state();
  const focused = root.activeElement;
  const range = selection()?.rangeCount ? selection().getRangeAt(0).cloneRange() : null;
  const notTaken = () => {
    if (host.contains(root.activeElement) && host.contains(selection()?.anchorNode ?? null)) return false;
    focused?.focus({ preventScroll: true });
    if (range) { selection()?.removeAllRanges(); selection()?.addRange(range); }
    return false;
  };
  let elsewhere = false;
  const taken = (records) => {
    elsewhere ||= records.some((record) => !host.contains(record.target) && [...record.addedNodes].some((node) => node.nodeType === 1));
    return elsewhere || state() !== before;
  };
  let finish = () => {};
  const observer = new MutationObserver((records) => { if (taken(records)) finish(); });
  observer.observe(host, { childList: true, subtree: true, characterData: true });
  const form = host.closest('form');
  if (form) observer.observe(form, { childList: true, subtree: true });
  const data = new DataTransfer();
  data.setData('text/plain', text);
  const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true, composed: true });
  const stopped = !this.dispatchEvent(event);
  if (!stopped) {
    observer.disconnect();
    return new Promise((resolve) => setTimeout(() => resolve(notTaken()), ${PASTE_HANDLER_WAIT_MS}));
  }
  if (taken(observer.takeRecords())) { observer.disconnect(); return true; }
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(), ${PASTE_APPLY_WAIT_MS});
    finish = () => { observer.disconnect(); clearTimeout(timer); resolve(taken(observer.takeRecords()) || notTaken()); };
  });
}`;

const HOLDS_FOCUS_FUNCTION = `function() {
  if (!this.isConnected) return false;
  let scope = this.getRootNode();
  if (scope.activeElement !== this) return false;
  while (scope.nodeType !== Node.DOCUMENT_NODE) {
    const host = scope.host;
    if (!host) return false;
    scope = host.getRootNode();
    if (scope.activeElement !== host) return false;
  }
  return true;
}`;

const FOCUSED_TEXT_FIELD_SCRIPT = `(() => {${FOCUSED_SELECTION}
  if (active?.isContentEditable) return active;
  if (!isField || active.readOnly || active.disabled) return null;
  const types = ["text", "search", "tel", "url", "email", "password", "number"];
  return active.tagName === "TEXTAREA" || types.includes(active.type) ? active : null;
})()`;

const FOCUS_IS_RICH_TEXT_SCRIPT = `(() => {${FOCUSED_SELECTION}
  return active?.isContentEditable === true;
})()`;

const MIN_VISIBLE_FIELD_SIZE = 8;
const IN_VIEW_OF_USER_FUNCTION = `function() {
  const box = this.getBoundingClientRect();
  if (box.width < ${MIN_VISIBLE_FIELD_SIZE} || box.height < ${MIN_VISIBLE_FIELD_SIZE}) return false;
  if (!this.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  let { right, bottom } = box;
  const parentOf = (node) => node.parentElement ?? node.getRootNode().host;
  for (let node = parentOf(this); node; node = parentOf(node)) {
    right += Math.max(0, node.scrollLeft);
    bottom += Math.max(0, node.scrollTop);
  }
  return right > 0 && bottom > 0;
}`;

const TARGET_HIDDEN_FUNCTION = `function() {
  return this.isConnected && typeof this.checkVisibility === 'function' && !this.checkVisibility({ visibilityProperty: true });
}`;

const isNotFocusable = (failure: BrowserOperationError) =>
  failure.cause instanceof Error && failure.cause.message.includes("Element is not focusable");

const noSemanticMatch = (target: BrowserTarget) =>
  sourceText("error.backend.browserTargetNoMatch", { target: describeBrowserTarget(target) });

const SELECTION_TEXT_SCRIPT = `(max) => {${FOCUSED_SELECTION}
  if (${CARD_MASK_HOLDS_SELECTION}) return "";
  const text = selected();
  return text.length > max ? null : text;
}`;

const CUT_SCRIPT = `(expected) => {${FOCUSED_SELECTION}
  if (${CARD_MASK_HOLDS_SELECTION}) return false;
  const editable = isField ? !active.readOnly && !active.disabled : active?.isContentEditable === true;
  if (!editable || selected() !== expected) return false;
  return doc.execCommand("delete");
}`;

const PASTE_EVENT_SCRIPT = `(text) => {${FOCUSED_SELECTION}
  const data = new DataTransfer();
  data.setData("text/plain", text);
  const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true, composed: true });
  return (active ?? doc.body).dispatchEvent(event);
}`;

const MIN_MASKED_CARD_DIGITS = 12;
const CARD_MASK_TIMEOUT_MS = 5_000;
const CARD_MASK_RETRY_MS = 50;
const PAGE_COPY_RETRY_MS = 500;
const PAGE_COPY_SCRIPT = `(() => {
  const key = Symbol.for("openbot.pageCopy");
  let state = globalThis[key];
  if (!state) {
    state = { waits: [] };
    Object.defineProperty(globalThis, key, { value: state });
    const active = () => navigator.userActivation?.isActive === true;
    const report = (text) => {
      if (typeof text !== "string" || text.length === 0 || text.length > ${BROWSER_VIEW_MAX_CLIPBOARD_TEXT}) return;
      const waits = state.waits;
      state.waits = [];
      for (const wake of waits) wake(text);
    };
    const proto = globalThis.Clipboard?.prototype;
    const writeText = proto?.writeText;
    if (writeText) proto.writeText = { writeText(text) { if (active()) report(String(text)); return writeText.apply(this, arguments); } }.writeText;
    const write = proto?.write;
    if (write) proto.write = { write(items) {
      if (active()) Promise.resolve().then(async () => {
        for (const item of items) if (item.types.includes("text/plain")) return report(await (await item.getType("text/plain")).text());
      }).catch(() => {});
      return write.apply(this, arguments);
    } }.write;
    addEventListener("copy", (event) => {
      if (!event.isTrusted || !active()) return;
      const selection = String(getSelection() ?? "");
      const data = event.clipboardData;
      let set = null;
      if (data) {
        const setData = data.setData;
        data.setData = function (type, value) {
          const kind = String(type).toLowerCase();
          if (kind === "text" || kind === "text/plain") set = String(value);
          return setData.apply(this, arguments);
        };
      }
      setTimeout(() => report(event.defaultPrevented ? set : selection));
    }, true);
  }
  return new Promise((resolve) => { state.waits.push(resolve); });
})()`;

function sameShape(size: { width: number; height: number }, cssSize: { width: number; height: number }): boolean {
  return (
    Math.abs(size.width * cssSize.height - size.height * cssSize.width) <=
    Math.max(size.width, size.height, cssSize.width, cssSize.height)
  );
}

function fitsInside(
  size: { width: number; height: number },
  cssSize: { width: number; height: number },
  roundingSlack = 0,
): boolean {
  return size.width <= cssSize.width + roundingSlack && size.height <= cssSize.height + roundingSlack;
}

function fitWithin(size: { width: number; height: number }, cssSize: { width: number; height: number }) {
  if (sameShape(size, cssSize)) return cssSize;
  const scale = Math.min(cssSize.width / size.width, cssSize.height / size.height);
  return { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) };
}

function pageCopies(send: SendCommand, onPageCopy: (text: string) => void): Effect.Effect<never> {
  return Effect.forever(
    send("Runtime.evaluate", { expression: PAGE_COPY_SCRIPT, awaitPromise: true, returnByValue: true }).pipe(
      Effect.flatMap((answer) => {
        const text = answer.exceptionDetails === undefined ? recordValue(answer.result)?.value : undefined;
        if (!isString(text)) return Effect.sleep(PAGE_COPY_RETRY_MS);
        return Effect.sync(() => onPageCopy(text));
      }),
      Effect.catch(() => Effect.sleep(PAGE_COPY_RETRY_MS)),
    ),
  );
}

function shortcutLetter(key: string, code: string): string {
  if (/^[a-z]$/iu.test(key)) return key.toLowerCase();
  return /^Key[A-Z]$/u.test(code) ? code.slice(3).toLowerCase() : "";
}

const COMMAND_MODIFIERS = 2 | 4;

type BrowserDialogType = "alert" | "confirm";

export interface BrowserDialog {
  id: string;
  type: BrowserDialogType;
  message: string;
  agent: boolean;
}

export interface BrowserDialogOwner {
  threadId: string;
  turnId: string;
}

interface SignInDialogWait {
  readonly stillBlocked: () => boolean;
  readonly closed: (dialog: BrowserDialog) => void;
}

interface DialogWatch {
  owner: BrowserDialogOwner;
  opened: Deferred.Deferred<BrowserDialog>;
}

const DIALOG_MESSAGE_LIMIT = 2_000;
const PERSON_ACTIVATION_MS = 5_000;
const SIGN_IN_DIALOG_ANSWER_MS = 5_000;
const CANCEL_DIALOGS_EVENT = "-cancel-dialogs";
const RUN_DIALOG_EVENT = "-run-dialog";
const DIALOG_CLOSED_ERROR = "This dialog is closed. A person answered it, or the page closed it. Read the tab again.";
const DIALOG_FOR_PERSON_ERROR = "Only a person can answer this dialog in the tab. Ask the user to answer it.";

const TYPEAHEAD_LETTERS = new Intl.Collator("en", { sensitivity: "base", usage: "search" });
const LEADING_INVISIBLE_MARK = /^\s*\p{Cf}/u;

function firstVisibleLetter(label: string): string {
  return Array.from(label.replace(/^[\s\p{Cf}]+/u, ""))[0] ?? "";
}

function oneLetterReaches(labels: string[], enabledIndices: number[], startIndex: number, desiredIndex: number) {
  const desiredLabel = labels[desiredIndex] ?? "";
  const letter = firstVisibleLetter(desiredLabel);
  if (letter === "" || startIndex < 0 || LEADING_INVISIBLE_MARK.test(desiredLabel)) return null;
  const cycle = enabledIndices.filter(
    (index) => TYPEAHEAD_LETTERS.compare(firstVisibleLetter(labels[index] ?? ""), letter) === 0,
  );
  const first = cycle.find((index) => index > startIndex) ?? cycle[0];
  return first === desiredIndex ? letter : null;
}

interface RequestedOption {
  index: number;
  value: string;
  label: string;
  uniqueValue: boolean;
  optionCount: number;
}

function requestedOption(index: number, values: string[], labels: string[]): RequestedOption {
  const value = values[index] ?? "";
  return {
    index,
    value,
    label: labels[index] ?? "",
    uniqueValue: values.filter((candidate) => candidate === value).length === 1,
    optionCount: values.length,
  };
}

function opensFileChooser(input: BrowserViewportInput): boolean {
  if (input.type === "key") return input.action === "down";
  return input.type === "pointer" && (input.action === "down" || input.action === "up");
}

function scaledPart(image: NativeImage, scale: number): NativeImage {
  if (scale === 1) return image;
  const { width, height } = image.getSize();
  return image.crop({ x: 0, y: 0, width: Math.round(width * scale), height: Math.round(height * scale) });
}

const retryUndrawnView = <A>(capture: Effect.Effect<A, BrowserOperationError>) =>
  Effect.suspend(() => {
    const drawnBy = Date.now() + UNDRAWN_VIEW_WAIT_MS;
    return capture.pipe(
      Effect.retry({
        schedule: Schedule.spaced(UNDRAWN_VIEW_RETRY_MS),
        while: ({ cause }) => cause instanceof Error && cause.message === UNDRAWN_VIEW_ERROR && Date.now() < drawnBy,
      }),
    );
  });

export class BrowserCdpEngine {
  readonly #contents: WebContents;
  #viewButton: "left" | "middle" | "right" | null = null;
  #pointer: { point: PointerPoint; sessionId: string | undefined } | null = null;
  #viewPress: PointerPoint | null = null;
  #targets = new Map<string, TargetRecord>();
  #lastSnapshot: BrowserSnapshot | null = null;
  #referenceFloor = 0;
  #environment: BrowserTabEnvironment | null = null;
  #location: BrowserLocation | null = null;
  #locationApplied = false;
  #appliedFocusEmulation: boolean | null = null;
  #focusEmulationGeneration = 0;
  #appliedDeviceMetrics: string | null = null;
  #deviceMetricsGeneration = 0;
  #appliedEmulatedMedia: string | null = null;
  #emulatedMediaGeneration = 0;
  readonly #viewViewports: Array<{ width: number; height: number }> = [];
  #userPanel: { width: number; height: number } | null = null;
  #liveViews = 0;
  readonly #screencastViews = new Set<ScreencastView>();
  readonly #screencastChange = Semaphore.makeUnsafe(1);
  #screencastLimits: ScreencastLimits | undefined;
  readonly #screencastAckPacer = createScreencastAckPacer();
  #screencastPage: { width: number; height: number } | null = null;
  #sentScale = 1;
  #sentScaleDrawn = true;
  #navigationGeneration = 0;
  #documentGeneration = 0;
  #readyDocument = -1;
  #committedDocument = 0;
  #frameDocumentGeneration = 0;
  #actionNote: string | undefined;
  #leaveRefused = false;
  #settleTimedOutDocument = -1;
  #readyWaitTimedOutDocument = -1;
  #emptyWaitedDocument = -1;
  readonly #cardScrub: CardValueScrub;
  readonly #pageRequests: BrowserPageRequests;
  #tabRecording = false;

  setTabRecording(recording: boolean): void {
    this.#tabRecording = recording;
  }

  readonly prepareSecret = Effect.fn("BrowserCdp.prepareSecret")(function* (
    this: BrowserCdpEngine,
    targets: BrowserTarget[],
    submission: "on_input" | "enter" | "click",
    submitTarget: BrowserTarget | undefined,
    singlePassword: boolean,
    codeFields: number,
  ): Effect.fn.Return<
    {
      enter: (
        values: readonly string[],
        vault: boolean,
        entersCode: boolean,
        onValuesTyped: () => void,
      ) => Effect.Effect<void, BrowserOperationError>;
      clear: (
        secrets: readonly string[],
        keepPassword: boolean,
        anyCase: boolean,
      ) => Effect.Effect<boolean, BrowserOperationError>;
      hide: (secret: string, shown: boolean, anyCase: boolean) => void;
      fieldsGone: () => Effect.Effect<boolean, BrowserOperationError>;
      kinds: Array<{ password: boolean; oneTimeCode: boolean }>;
      newPassword: boolean;
      hiddenPasswordFill: boolean;
      keepsPassword: boolean;
      servedByWorker: boolean;
      origin: string;
    },
    BrowserOperationError
  > {
    const generation = this.#documentGeneration;
    const fingerprintFields = `[this.localName, this.type, this.id, this.name, this.getAttribute('autocomplete'), this.getAttribute('aria-label'), this.form?.action, this.form?.method, [...(this.form?.elements ?? [])].some((element) => element.hasAttribute('formmethod') && element.getAttribute('formmethod').trim().toLowerCase() !== 'post')]`;
    const fingerprint = `function() { return JSON.stringify(${fingerprintFields}); }`;
    const nodes = yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const labels = [
          ...targets.map((_, index) => (targets.length === 1 ? "The field target" : `Field target ${index + 1}`)),
          ...(submitTarget ? ["submitTarget"] : []),
        ];
        const nodes = [];
        for (const [index, target] of [...targets, ...(submitTarget ? [submitTarget] : [])].entries())
          nodes.push(
            yield* this.#resolveElementEffect(
              send,
              target,
              Date.now() + 10_000,
              index < targets.length ? "secret" : undefined,
            ).pipe(
              Effect.mapError((error) =>
                browserFailure(
                  new Error(
                    `${labels[index]}: ${error.cause instanceof Error ? error.cause.message : String(error.cause)}`,
                  ),
                ),
              ),
            ),
          );
        const located: Array<{ backendNodeId: number; sessionId: string | undefined; contextId: number }> = [];
        let fieldOrigin = "";
        for (const [index, node] of nodes.entries()) {
          const input = index < targets.length;
          const contextId = yield* this.#nodeFrameContextId(send, node.backendNodeId, node.sessionId).pipe(
            Effect.catch(() => Effect.succeed(undefined)),
          );
          const valid =
            contextId === undefined
              ? false
              : yield* this.#callOnNode(
                  send,
                  node.backendNodeId,
                  `function(input) { return this.isConnected && this.ownerDocument === document && (location.protocol === 'https:' || location.protocol === 'http:') && (!input || (this.localName === 'input' && !this.disabled && !this.readOnly && ['password','text','tel','number'].includes(this.type))) ? location.origin : false; }`,
                  [input],
                  node.sessionId,
                  contextId,
                );
          if (contextId === undefined || !isString(valid))
            return yield* browserFailure(
              new Error(
                input
                  ? `${labels[index]} is not an enabled, editable password, text, tel, or number input of this page. Target the input itself, not its label or container.`
                  : `${labels[index]} is not on this page. Take a fresh snapshot and target the page's submit button.`,
              ),
            );
          const first = located[0];
          if (first && (first.sessionId !== node.sessionId || first.contextId !== contextId || fieldOrigin !== valid))
            return yield* browserFailure(
              new Error(`${labels[index]} is in another frame than the first field target. Target one form.`),
            );
          fieldOrigin = valid;
          located.push({ backendNodeId: node.backendNodeId, sessionId: node.sessionId, contextId });
        }
        const inputs = located.slice(0, targets.length);
        const button = submitTarget ? located[targets.length] : undefined;
        if (new Set(inputs.map((node) => node.backendNodeId)).size !== inputs.length)
          return yield* browserFailure(new Error("Authentication fields must be distinct."));
        const fingerprints: string[] = [];
        for (const [index, node] of located.entries()) {
          const value = yield* this.#callOnNode(
            send,
            node.backendNodeId,
            fingerprint,
            [],
            node.sessionId,
            node.contextId,
          );
          if (!isString(value))
            return yield* browserFailure(new Error(`${labels[index]} is no longer available. Take a fresh snapshot.`));
          fingerprints.push(value);
        }
        const kinds: Array<{ password: boolean; oneTimeCode: boolean }> = [];
        const hiddenPasswords: boolean[] = [];
        const typedPasswords: boolean[] = [];
        let newPassword = false;
        let servedByWorker = false;
        for (const [index, node] of inputs.entries()) {
          const kind = yield* this.#callOnNode(
            send,
            node.backendNodeId,
            `function(boxIndex, boxCount) {
              ${FIELD_NAME_SCRIPT}
              ${CODE_FIELD_WORDS_SCRIPT}
              const codeWord = /totp|\\b(?:otp|2fa|twofa|mfa)+(?:code|token|pin)?\\b|\\bauthenticator\\b|\\bauthentication ?(?:app|code)\\b|\\bone ?time ?(?:code|password|passcode|pin)\\b|\\bverification ?code\\b|\\btwo ?(?:factor|step)\\b|\\bmulti ?factor\\b/;
              const visibleInputs = (node) => [...node.querySelectorAll('input:not([type="hidden"], [type="checkbox"], [type="radio"], [type="submit"], [type="button"], [type="image"], [type="reset"])')].filter((element) => element.checkVisibility({ visibilityProperty: true }));
              const otherInput = (node) => visibleInputs(node).some((element) => element !== this);
              const authenticatorText = () => { for (let node = this.form ?? this.parentElement; node && node !== this.ownerDocument.body && node !== this.ownerDocument.documentElement; node = node.parentElement) { if (node !== this.form && otherInput(node)) return false; const text = words(node.innerText ?? ''); if (/\\be ?mail(?:ed)?\\b|\\bsms\\b|\\btext (?:message|messaged)\\b|\\btexted\\b/.test(text) || translated.message.test(text)) return false; if (/\\bauthenticator\\b|\\bauthentication ?app\\b|\\btotp\\b/.test(text) || translated.authenticatorApp.test(text)) return true; if (node.matches('dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]') || node.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]')) return false; } return false; };
              const isDialog = (node) => node.matches('dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]');
              const textOutside = (node, skipped) => { const texts = []; const walker = this.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT); while (walker.nextNode()) { const parent = walker.currentNode.parentElement; if (parent.checkVisibility({ visibilityProperty: true }) && !parent.closest(skipped)) texts.push(walker.currentNode.data); } return words(texts.join(' ')); };
              const notSelected = ':not([role="tab"], [aria-selected], [aria-current])';
              const textOutsideLinks = (node) => textOutside(node, 'a[href]' + notSelected);
              const textOutsideControls = (node) => textOutside(node, [...['a[href]', 'button', '[role="button"]'].map((control) => control + notSelected), '[aria-selected="false"]'].join());
              const codeSent = (text) => /\\be ?mailed\\b|\\binbox\\b|\\bsms\\b|\\bwhats ?app\\b|\\btext (?:messages?|messaged|you|me)\\b|\\btexted\\b|\\bsent\\b/.test(text) || translated.message.test(text);
              const otherCode = (text) => /\\be ?mail\\b|\\b(?:re)?send\\b|\\bphone\\b|\\bcall(?:ed|ing)?\\b|\\bpin\\b|\\bcaptcha\\b/.test(text);
              const backupCode = (text) => /\\bback ?up\\b|\\brecovery\\b/.test(text);
              const englishFactor = (text) => /\\b(?:second|2nd|multi) ?factor\\b|\\b(?:two|2) ?(?:factor|step)\\b|\\bauthentication ?app\\b/.test(text);
              const otherFactor = (text) => (/\\bauthenticator\\b|\\btotp\\b|\\b(?:2fa|mfa)\\b/.test(text) || translated.authenticatorApp.test(text)) && !translated.otherField.test(text);
              const secondFactorText = () => { let found = false; for (let node = this.form ?? this.parentElement; node && node !== this.ownerDocument.documentElement; node = node.parentElement) { const text = words(node.innerText ?? ''); if (codeSent(text)) return false; if (!found) { if (node === this.ownerDocument.body || otherInput(node)) return false; const ownText = textOutsideLinks(node); if (otherCode(text) || backupCode(ownText)) return false; found = englishFactor(ownText) || otherFactor(ownText); if (!found && node.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]')) return false; } if (isDialog(node)) return found; } return found; };
              const namesApp = (text) => /\\bauthenticator\\b|\\bauthentication ?app\\b|\\btotp\\b/.test(text) || translated.authenticatorApp.test(text);
              const phoneCode = (text) => /\\bphone\\b|\\bcall(?:ed|ing)?\\b|\\bvoice\\b/.test(text.replace(/\\b(?:app|authenticator)(?: [a-z]+)? (?:on|in|from) (?:your|the)(?: [a-z]+)? phone\\b|\\bphone (?:s|open (?:your|the|an)) (?:authenticator|authentication)\\b/g, ' '));
              const calledUser = (text) => /\\bcalled\\b|\\bcalling you|\\b(?:phone|voice) call\\b/.test(text);
              const codeResent = (text) => /\\bre ?send\\b|\\bsend (?:it |(?:the |a )?(?:new )?code )?again\\b/.test(text);
              const newCodeControl = (node) => [...node.querySelectorAll('a[href], button, [role="button"]')].some((control) => control.checkVisibility({ visibilityProperty: true }) && /\\bnew code\\b/.test(words(control.innerText ?? '')));
              const digitBoxText = () => {
                let node = this.parentElement;
                while (node && visibleInputs(node).length < boxCount) node = node.parentElement;
                if (!node || visibleInputs(node).length !== boxCount || visibleInputs(node)[boxIndex] !== this) return false;
                let app = false;
                let factor = false;
                for (; node && node !== this.ownerDocument.documentElement; node = node.parentElement) {
                  const text = words(node.innerText ?? '');
                  const ownText = textOutsideControls(node);
                  const searching = !app && !factor;
                  app ||= namesApp(ownText);
                  if (codeSent(app ? ownText : text) || codeResent(text) || newCodeControl(node) || calledUser(ownText)) return false;
                  if (backupCode(ownText) || /\\bpin\\b|\\bcaptcha\\b/.test(ownText)) return false;
                  if (searching) {
                    if (node === this.ownerDocument.body || visibleInputs(node).length !== boxCount) return false;
                    if (phoneCode(ownText) || translated.recovery.test(ownText) || (!app && otherCode(text))) return false;
                    factor = englishFactor(ownText) || otherFactor(ownText);
                    if (!app && !factor && node.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]')) return false;
                  }
                  if (isDialog(node)) break;
                }
                return app || factor;
              };
              const autocomplete = (this.getAttribute('autocomplete') ?? '').toLowerCase().split(/\\s+/);
              const passwordNamed = /pass(?!code)|pwd/.test(named.replace(/\\bone ?time ?password\\b/g, ' ')) || autocomplete.some((token) => token === 'current-password' || token === 'new-password');
              const codeNamed = this.type === 'password' ? codeWord.test(named) && !passwordNamed : ['text', 'tel', 'number'].includes(this.type) && (codeWord.test(named) || ((/\\b(?:pass)?code\\b/.test(named) || translated.code.test(named)) && !translated.message.test(named) && !translated.otherField.test(named) && (translated.authenticatorApp.test(named) || authenticatorText())));
              const unnamedField = () => this.getRootNode() === this.ownerDocument && ['text', 'tel', 'number'].includes(this.type) && !passwordNamed && !/captcha|\\bpin|pin\\b|answer/.test(named) && !translated.message.test(named) && !translated.otherField.test(named);
              const secondFactorField = () => this.maxLength >= 6 && this.maxLength <= 8 && unnamedField() && secondFactorText();
              const digitBox = () => boxCount >= 4 && this.maxLength !== 0 && this.maxLength <= boxCount && unnamedField() && digitBoxText();
              const oneTimeCode = autocomplete.includes('one-time-code') || ((codeNamed || secondFactorField() || digitBox()) && !/backup|recovery|mail|phone|sms|name|label|promo|coupon|voucher|discount|gift|invite|referral|zip|postal|country|card|cvc|cvv|csc/.test(named.replace(/\\bfloating ?label/g, ' ')));
              const shown = (element) => element.checkVisibility({ visibilityProperty: true });
              const formInputs = [...(this.form?.elements ?? [])].filter((element) => element.localName === 'input' && element !== this);
              const hiddenPassword = this.type === 'password' && !shown(this) && formInputs.some((element) => ['text', 'email', 'tel'].includes(element.type) && !element.disabled && !element.readOnly && shown(element)) && !formInputs.some((element) => element.type === 'password' && shown(element));
              return { password: this.type === 'password' || (this.type === 'text' && !['', 'none'].includes(getComputedStyle(this).getPropertyValue('-webkit-text-security'))), oneTimeCode, hiddenPassword, typedPassword: this.type === 'password', network: ${LOADED_FROM_NETWORK} };
            }`,
            [index - (inputs.length - codeFields), codeFields],
            node.sessionId,
            node.contextId,
          );
          kinds.push({
            password: isDynamicRecord(kind) && kind.password === true,
            oneTimeCode: isDynamicRecord(kind) && kind.oneTimeCode === true,
          });
          hiddenPasswords.push(isDynamicRecord(kind) && kind.hiddenPassword === true);
          typedPasswords.push(isDynamicRecord(kind) && kind.typedPassword === true);
          servedByWorker ||= !isDynamicRecord(kind) || kind.network !== true;
          if (kinds.at(-1)?.password)
            newPassword ||=
              (yield* this.#callOnNode(
                send,
                node.backendNodeId,
                NEW_PASSWORD_FIELD,
                [],
                node.sessionId,
                node.contextId,
              )) === true;
        }
        const firstInput = inputs[0];
        const companion =
          singlePassword && firstInput && !kinds[0]?.password
            ? yield* this.#hiddenPasswordOf(send, firstInput)
            : undefined;
        const companionFingerprint = companion
          ? yield* this.#callOnNode(
              send,
              companion.backendNodeId,
              fingerprint,
              [],
              companion.sessionId,
              companion.contextId,
            )
          : undefined;
        if (companion)
          newPassword ||=
            (yield* this.#callOnNode(
              send,
              companion.backendNodeId,
              NEW_PASSWORD_FIELD,
              [],
              companion.sessionId,
              companion.contextId,
            )) === true;
        if (submission === "enter" && hiddenPasswords.at(-1))
          return yield* browserFailure(
            new Error(
              "The password field is hidden, so Enter cannot be pressed in it. Use submission=click with the page's sign-in button as submitTarget.",
            ),
          );
        return {
          inputs,
          button,
          fingerprints,
          kinds,
          newPassword,
          hiddenPasswords,
          typedPasswords,
          companion:
            companion && isString(companionFingerprint)
              ? { ...companion, fingerprint: companionFingerprint }
              : undefined,
          servedByWorker,
          origin: fieldOrigin,
        };
      }),
    );
    if (generation !== this.#documentGeneration)
      return yield* browserFailure(new Error("Authentication page changed."));
    const writeHidden = (
      send: SendCommand,
      node: { backendNodeId: number; sessionId: string | undefined; contextId: number },
      text: string,
    ) =>
      this.#callOnNode(
        send,
        node.backendNodeId,
        `function(origin, text) {
                ${FIELD_KEEPS_VALUE}
                if (!this.isConnected || this.ownerDocument !== document || location.origin !== origin || this.disabled || this.readOnly || this.type !== 'password') throw new Error('Authentication target changed.');
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(this, text);
                this.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText' }));
                if (!keepsValue(this.value, text)) throw new Error('Authentication field did not keep the value.');
              }`,
        [nodes.origin, text],
        node.sessionId,
        node.contextId,
      );
    const enter = (values: readonly string[], vault: boolean, entersCode: boolean, onValuesTyped: () => void) => {
      const startedAt = Date.now();
      return this.#leaseEffect((send) =>
        Effect.gen({ self: this }, function* () {
          if (generation !== this.#documentGeneration)
            return yield* browserFailure(new Error("Authentication page changed."));
          for (const [index, node] of [...nodes.inputs, ...(nodes.button ? [nodes.button] : [])].entries()) {
            if (
              (yield* this.#callOnNode(send, node.backendNodeId, fingerprint, [], node.sessionId, node.contextId)) !==
              nodes.fingerprints[index]
            )
              return yield* browserFailure(new Error("Authentication target changed."));
            const valid = yield* this.#callOnNode(
              send,
              node.backendNodeId,
              `function(origin, input) { return this.isConnected && this.ownerDocument === document && location.origin === origin && (!input || (!this.disabled && !this.readOnly)); }`,
              [nodes.origin, nodes.inputs.includes(node)],
              node.sessionId,
              node.contextId,
            );
            if (valid !== true) return yield* browserFailure(new Error("Authentication target changed."));
          }
          const { companion } = nodes;
          if (vault && companion) {
            if (
              (yield* this.#callOnNode(
                send,
                companion.backendNodeId,
                fingerprint,
                [],
                companion.sessionId,
                companion.contextId,
              )) !== companion.fingerprint
            )
              return yield* browserFailure(new Error("Authentication target changed."));
            const text = values[0];
            if (text === undefined || values.length !== 1)
              return yield* browserFailure(new Error("Authentication target changed."));
            yield* writeHidden(send, companion, text);
          }
          for (const [index, node] of nodes.inputs.entries()) {
            if (vault && companion) break;
            if (generation !== this.#documentGeneration)
              return yield* browserFailure(new Error("Authentication page changed."));
            if (nodes.hiddenPasswords[index]) {
              const text = values[index];
              if (text === undefined) return yield* browserFailure(new Error("Authentication target changed."));
              yield* writeHidden(send, node, text);
              continue;
            }
            const kind = nodes.kinds[index];
            const keyed = kind?.password === true && !kind.oneTimeCode;
            yield* send("DOM.focus", { backendNodeId: node.backendNodeId }, node.sessionId);
            yield* this.#callOnNode(
              send,
              node.backendNodeId,
              `function(origin, keyed) {
                if (!this.isConnected || this.ownerDocument !== document || location.origin !== origin || this.disabled || this.readOnly) throw new Error('Authentication target changed.');
                this.select();
                if (keyed) {${COUNT_TYPED_KEYS}}
              }`,
              [nodes.origin, keyed],
              node.sessionId,
              node.contextId,
            );
            if (generation !== this.#documentGeneration)
              return yield* browserFailure(new Error("Authentication page changed."));
            const text = values[index];
            if (text === undefined) return yield* browserFailure(new Error("Authentication target changed."));
            if (!keyed) {
              yield* send("Input.insertText", { text }, node.sessionId);
              continue;
            }
            const chain = yield* this.#focusChain(send, node.backendNodeId, node.sessionId);
            const holdsFocus = Effect.gen({ self: this }, function* () {
              if (generation !== this.#documentGeneration)
                return yield* browserFailure(new Error("Authentication page changed."));
              yield* this.#requireFocus(send, chain, "Authentication target changed.");
            });
            yield* holdsFocus;
            yield* Effect.gen({ self: this }, function* () {
              yield* dispatchKeyedText(send, text, node.sessionId, {
                ...this.#typedKeyChecks(send, node.backendNodeId, 1, node.sessionId, node.contextId),
                beforeNext: () => holdsFocus,
              });
              if (index === nodes.inputs.length - 1) onValuesTyped();
              const kept = yield* this.#callOnNode(
                send,
                node.backendNodeId,
                `function(text) { ${FIELD_KEEPS_VALUE} return keepsValue(this.value, text) || { kept: this.value.length, maxLength: this.maxLength }; }`,
                [text],
                node.sessionId,
                node.contextId,
              );
              if (kept !== true)
                return yield* browserFailure(
                  new Error(
                    vault && isDynamicRecord(kept)
                      ? keptValueFailure(kept.kept, kept.maxLength, text.length)
                      : keptValueFailure(undefined, undefined, text.length),
                  ),
                );
            }).pipe(
              Effect.tapError(() =>
                this.#callOnNode(
                  send,
                  node.backendNodeId,
                  `function() { this.value = ''; }`,
                  [],
                  node.sessionId,
                  node.contextId,
                ).pipe(Effect.ignore),
              ),
            );
          }
          onValuesTyped();
          if (submission === "on_input" || generation !== this.#documentGeneration) return;
          const { button } = nodes;
          if (submission === "click" && button) {
            yield* this.#callOnNode(
              send,
              button.backendNodeId,
              `function(origin, expected, waitMs) {
                return new Promise((resolve, reject) => {
                  const finish = (error) => { observer.disconnect(); clearTimeout(timer); error ? reject(new Error(error)) : resolve(); };
                  const check = () => {
                    if (!this.isConnected || this.ownerDocument !== document || location.origin !== origin || JSON.stringify(${fingerprintFields}) !== expected) return finish('Authentication target changed.');
                    if (!this.disabled && this.getAttribute('aria-disabled') !== 'true') finish();
                  };
                  const observer = new MutationObserver(check);
                  const timer = setTimeout(() => finish(${JSON.stringify(SUBMIT_BUTTON_NOT_READY)}), waitMs);
                  observer.observe(this, { attributes: true });
                  observer.observe(this.getRootNode(), { childList: true, subtree: true });
                  check();
                });
              }`,
              [nodes.origin, nodes.fingerprints.at(-1), submitButtonWaitMs(Date.now() - startedAt, entersCode)],
              button.sessionId,
              button.contextId,
            );
            const { sessionId, ...point } = yield* this.#elementPointEffect(
              send,
              button.backendNodeId,
              true,
              button.sessionId,
            );
            if (generation !== this.#documentGeneration)
              return yield* browserFailure(new Error("Authentication page changed."));
            yield* dispatchMouseClick(send, point, "left", 1, 0, sessionId);
          } else if (submission === "enter") {
            const last = nodes.inputs.at(-1);
            if (!last) return yield* browserFailure(new Error("Authentication target changed."));
            if (
              (yield* this.#callOnNode(send, last.backendNodeId, fingerprint, [], last.sessionId, last.contextId)) !==
              nodes.fingerprints[nodes.inputs.length - 1]
            )
              return yield* browserFailure(new Error("Authentication target changed."));
            yield* send("DOM.focus", { backendNodeId: last.backendNodeId }, last.sessionId);
            yield* dispatchShortcut(send, "Enter", last.sessionId);
          }
        }),
      ).pipe(
        Effect.catch((error) => {
          const reason = secureInputFailure(error)?.reason;
          return Effect.fail(
            browserFailure(
              new Error(
                `Secure authentication could not be completed.${reason ? ` ${reason}` : ""} Take over to check the page.`,
              ),
            ),
          );
        }),
      );
    };
    const keptPasswordNodes = () => [
      ...nodes.inputs.filter((_, index) => nodes.typedPasswords[index] && !nodes.kinds[index]?.oneTimeCode),
      ...(nodes.companion ? [nodes.companion] : []),
    ];
    const clear = (secrets: readonly string[], keepPassword: boolean, anyCase: boolean) =>
      this.#leaseEffect((send) =>
        Effect.gen({ self: this }, function* () {
          const kept = keepPassword ? keptPasswordNodes() : [];
          for (const node of [...nodes.inputs, ...(nodes.companion ? [nodes.companion] : [])]) {
            const cleared = yield* this.#callOnNode(
              send,
              node.backendNodeId,
              `function(keep) { const kept = keep && this.type === 'password'; if (!kept) this.value = ''; this.defaultValue = ''; return kept || this.value === ''; }`,
              [kept.includes(node)],
              node.sessionId,
              node.contextId,
            ).pipe(Effect.catch(() => Effect.succeed(false)));
            if (cleared !== true) return false;
          }
          const field = nodes.inputs[0];
          const documents = [
            { executionContextId: yield* automationContextId(send), sessionId: undefined },
            ...(field ? [{ executionContextId: field.contextId, sessionId: field.sessionId }] : []),
          ];
          for (const { executionContextId, sessionId } of documents)
            for (const [index, secret] of secrets.entries()) {
              const scan = yield* send(
                "Runtime.callFunctionOn",
                {
                  executionContextId,
                  functionDeclaration: SECRET_SCAN_FUNCTION,
                  arguments: [{ value: secret }, { value: index === 0 && kept.length > 0 }, { value: anyCase }],
                  returnByValue: true,
                },
                sessionId,
              );
              if (recordValue(scan.exceptionDetails) || recordValue(scan.result)?.value !== false) return false;
            }
          return true;
        }),
      ).pipe(Effect.catch(() => Effect.succeed(false)));
    const hide = (secret: string, shown: boolean, anyCase: boolean) =>
      this.#cardScrub.addDocumentSecret(secret, shown, anyCase);
    const fieldsGone = () =>
      this.#leaseEffect((send) =>
        Effect.gen({ self: this }, function* () {
          for (const [index, node] of nodes.inputs.entries()) {
            const present = yield* this.#callOnNode(
              send,
              node.backendNodeId,
              `function(startedHidden) { return this.isConnected && (startedHidden || this.checkVisibility({ visibilityProperty: true })); }`,
              [nodes.hiddenPasswords[index] === true],
              node.sessionId,
              node.contextId,
            ).pipe(Effect.catch(() => Effect.succeed(false)));
            if (present !== false) return false;
          }
          return true;
        }),
      );
    return {
      enter,
      clear,
      hide,
      fieldsGone,
      kinds: nodes.kinds,
      newPassword: nodes.newPassword,
      hiddenPasswordFill: nodes.companion !== undefined,
      keepsPassword: keptPasswordNodes().length > 0,
      servedByWorker: nodes.servedByWorker,
      origin: nodes.origin,
    };
  });

  readonly fillCard = Effect.fn("BrowserCdp.fillCard")(function* (
    this: BrowserCdpEngine,
    targets: BrowserCardTargets,
    card: VaultCardSecret,
    policy: {
      checkOrigin: (origin: string, servedByWorker: boolean) => void;
      allowFill: (numberField: string) => Effect.Effect<boolean, BrowserOperationError>;
      onFill: () => void;
      onMasked: () => void;
    },
    deadline: number,
  ): Effect.fn.Return<BrowserCardFillResult, BrowserOperationError> {
    const generation = this.#navigationGeneration;
    const unavailable = (field: BrowserCardField, reason: string) =>
      browserFailure(new Error(`The ${field} target ${reason}`));
    return yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const fields: Array<{
          field: BrowserCardField;
          backendNodeId: number;
          sessionId?: string | undefined;
          contextId: number;
          description: BrowserCardFieldDescription;
          text: string;
          fingerprint: string;
        }> = [];
        const seen = new Set<string>();
        let numberField = "";
        for (const field of BROWSER_CARD_FIELDS) {
          const target = targets[field];
          if (!target) continue;
          const node = yield* this.#resolveElementEffect(send, target, deadline);
          const key = `${node.sessionId ?? "main"}:${node.backendNodeId}`;
          if (seen.has(key)) return yield* browserFailure(new Error("Each card field needs its own target."));
          seen.add(key);
          if (field === "number") numberField = key;
          const contextId = yield* this.#nodeFrameContextId(send, node.backendNodeId, node.sessionId);
          if (contextId === undefined)
            return yield* unavailable(field, "is unavailable here. Take a fresh snapshot, or use request_takeover.");
          const description = parseCardFieldDescription(
            yield* this.#callOnNode(
              send,
              node.backendNodeId,
              CARD_FIELD_DESCRIPTION_FUNCTION,
              [],
              node.sessionId,
              contextId,
            ),
          );
          if (!description?.connected)
            return yield* unavailable(field, "is unavailable here. Take a fresh snapshot, or use request_takeover.");
          if (!description.secure) return yield* unavailable(field, "is not in an HTTPS page. Use request_takeover.");
          yield* browserSync(() => policy.checkOrigin(description.origin, !description.network));
          if (description.disabled || !cardFieldAccepts(field, description))
            return yield* unavailable(field, "is not an enabled field that takes this value.");
          if (description.sendsGet && (field === "number" || field === "securityCode"))
            return yield* unavailable(
              field,
              "is in a form that sends its fields in the page address. Use request_takeover.",
            );
          const text = cardFieldText(field, card, description);
          if (text === null)
            return yield* unavailable(
              field,
              "has no saved value on this card. Leave it to the user with request_takeover.",
            );
          const fingerprint = yield* this.#callOnNode(
            send,
            node.backendNodeId,
            CARD_FIELD_FINGERPRINT_FUNCTION,
            [],
            node.sessionId,
            contextId,
          );
          if (!isString(fingerprint)) return yield* unavailable(field, "is unavailable. Take a fresh snapshot.");
          fields.push({ field, ...node, contextId, description, text, fingerprint });
        }
        if (!(yield* policy.allowFill(numberField))) return { filled: [], unconfirmed: [] };
        yield* browserSync(() => assertBeforeDeadline(deadline));
        if (generation !== this.#navigationGeneration)
          return yield* browserFailure(new Error("The card page changed. Take a fresh snapshot."));
        this.#cardScrub.add(card.number, card.securityCode);
        policy.onFill();
        const masked = yield* this.#hideCardFields(send, fields, card);
        const confirmMask = Effect.gen({ self: this }, function* () {
          if (masked && (yield* this.#watchCardFrames(send))) policy.onMasked();
        });
        const filled: BrowserCardField[] = [];
        const unconfirmed: BrowserCardField[] = [];
        yield* Effect.gen({ self: this }, function* () {
          for (const entry of fields) {
            yield* browserSync(() => assertBeforeDeadline(deadline));
            if (generation !== this.#navigationGeneration)
              return yield* browserFailure(new Error("The card page changed."));
            if (entry.description.tag === "select") {
              yield* this.#callOnNode(
                send,
                entry.backendNodeId,
                CARD_SELECT_OPTION_FUNCTION,
                [entry.field === "expYear" ? "year" : "month", card.expMonth, card.expYear, entry.fingerprint],
                entry.sessionId,
                entry.contextId,
              );
              filled.push(entry.field);
              continue;
            }
            yield* send("DOM.focus", { backendNodeId: entry.backendNodeId }, entry.sessionId);
            yield* this.#callOnNode(
              send,
              entry.backendNodeId,
              CARD_FIELD_SELECT_FUNCTION,
              [entry.fingerprint],
              entry.sessionId,
              entry.contextId,
            );
            yield* send("Input.insertText", { text: entry.text }, entry.sessionId);
            filled.push(entry.field);
            const holds = yield* this.#callOnNode(
              send,
              entry.backendNodeId,
              CARD_FIELD_CHECK_FUNCTION,
              [entry.text, entry.field !== "nameOnCard"],
              entry.sessionId,
              entry.contextId,
            ).pipe(Effect.catch(() => Effect.succeed(false)));
            if (holds !== true) unconfirmed.push(entry.field);
          }
        }).pipe(
          Effect.catch((failure) =>
            browserFailure(
              new Error(
                `Card fill stopped. Filled fields: ${filled.join(", ") || "none"}. Read the page before you continue. ${failure.cause instanceof Error ? this.#cardScrub.text(failure.cause.message) : ""}`.trim(),
              ),
            ),
          ),
          Effect.tapError(() => confirmMask),
        );
        yield* confirmMask;
        return { filled, unconfirmed };
      }),
    );
  });

  readonly #hideCardFields = Effect.fn("BrowserCdp.hideCardFields")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    fields: ReadonlyArray<{
      field: BrowserCardField;
      backendNodeId: number;
      sessionId?: string | undefined;
      contextId: number;
    }>,
    card: VaultCardSecret,
  ) {
    const number = card.number.replace(/[^0-9]/gu, "");
    const failedBefore = this.#cardMaskFailed;
    const previous = this.#cardMask;
    this.#cardMaskFailed = true;
    this.#cardMask = undefined;
    const frameOrigins = yield* Effect.forEach(fields, (entry) =>
      this.#callOnNode(send, entry.backendNodeId, HIDE_CARD_FIELD_FUNCTION, [], entry.sessionId, entry.contextId),
    ).pipe(Effect.catch(() => Effect.succeed(null)));
    if (!frameOrigins) return false;
    const secretOrigins = frameOrigins
      .filter((_, index) => fields[index]?.field === "number" || fields[index]?.field === "securityCode")
      .filter(isString);
    if (failedBefore || secretOrigins.length === 0 || secretOrigins.includes("null")) return false;
    if (number.length < MIN_MASKED_CARD_DIGITS) return false;
    this.#cardMaskFailed = false;
    this.#cardMask = {
      origins: new Set([...(previous?.origins ?? []), ...secretOrigins]),
      cards: [
        ...(previous?.cards ?? []).filter(
          (entry) => entry.number !== number || entry.securityCode !== card.securityCode,
        ),
        { number, securityCode: card.securityCode },
      ],
    };
    return yield* this.#watchCardFrames(send);
  });

  readonly #watchCardFrames = Effect.fn("BrowserCdp.watchCardFrames")(
    function* (this: BrowserCdpEngine, send: SendCommand) {
      const deadline = Date.now() + CARD_MASK_TIMEOUT_MS;
      while (Date.now() < deadline) {
        const mask = this.#cardMask;
        if (!mask) return false;
        const watched = yield* this.#watchCardFramesOnce(send, mask).pipe(Effect.catch(() => Effect.succeed(false)));
        if (watched) return this.#cardMask === mask;
        yield* Effect.sleep(CARD_MASK_RETRY_MS);
      }
      return false;
    },
    Effect.timeoutOrElse({ duration: CARD_MASK_TIMEOUT_MS, orElse: () => Effect.succeed(false) }),
  );

  readonly #watchCardFramesOnce = Effect.fn("BrowserCdp.watchCardFramesOnce")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    mask: CardMask,
  ) {
    const open = yield* browserSync(() =>
      this.#contents.mainFrame.framesInSubtree.map(({ origin }) => origin).filter((origin) => mask.origins.has(origin)),
    );
    const watched = new Map<string, string>();
    const sessions = [undefined, ...[...this.#targetSessions.values()].map(({ sessionId }) => sessionId)];
    for (const sessionId of sessions) {
      const frames = yield* send("Page.getFrameTree", {}, sessionId).pipe(
        Effect.map(frameIds),
        Effect.catch(() => Effect.succeed([])),
      );
      for (const frameId of frames) {
        if (watched.has(frameId)) continue;
        const origin = yield* this.#watchCardFrame(send, mask, frameId, sessionId).pipe(
          Effect.catch(() => Effect.succeed(null)),
        );
        if (origin !== null) watched.set(frameId, origin);
      }
    }
    const count = (origins: Iterable<string>, wanted: string) =>
      [...origins].filter((origin) => origin === wanted).length;
    return open.every((origin) => count(watched.values(), origin) >= count(open, origin));
  });

  readonly #watchCardFrame = Effect.fn("BrowserCdp.watchCardFrame")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    mask: CardMask,
    frameId: string,
    sessionId: string | undefined,
  ) {
    const executionContextId = yield* frameAutomationContextId(send, frameId, sessionId);
    const origin = yield* send(
      "Runtime.evaluate",
      { expression: "self.origin", contextId: executionContextId, returnByValue: true },
      sessionId,
    );
    if (!mask.origins.has(stringValue(recordValue(origin.result)?.value))) return null;
    const result = yield* send(
      "Runtime.callFunctionOn",
      {
        executionContextId,
        functionDeclaration: WATCH_CARD_FUNCTION,
        arguments: [{ value: mask.cards }],
        returnByValue: true,
      },
      sessionId,
    );
    const watched = recordValue(result.exceptionDetails) ? undefined : recordValue(result.result)?.value;
    return isString(watched) ? watched : null;
  });

  readonly watchCardFrames = Effect.fn("BrowserCdp.watchCardFramesAgain")(function* (this: BrowserCdpEngine) {
    if (!this.#cardMask) return false;
    return yield* this.#leaseEffect((send) => this.#watchCardFrames(send)).pipe(
      Effect.catch(() => Effect.succeed(false)),
    );
  });

  masksCardIn(origin: string): boolean {
    return this.#cardMask?.origins.has(origin) === true;
  }

  #cardMask: CardMask | undefined;
  #cardMaskFailed = false;
  #retainDebugger = false;
  #ownsDebugger = false;
  #cancellations = 0;
  #idleDetach: NodeJS.Immediate | undefined;
  #idleFocusOff = false;
  #frozen = false;
  #closing = false;
  #disposed = false;
  readonly #scope = Scope.makeUnsafe();
  #activeLeases = 0;
  readonly #sentMousePresses = new Set<symbol>();
  readonly #sentKeyPresses = new Set<symbol>();
  readonly #dialogWatches = new Set<DialogWatch>();
  #dialog: (BrowserDialog & { owner: BrowserDialogOwner | undefined }) | undefined;
  #dialogChanged = Deferred.makeUnsafe<void>();
  readonly #dialogListeners = new Set<() => void>();
  #viewDialogWatches = 0;
  #pageEnabled = false;
  #dialogBoxPending = false;
  #cancelDialogBox = false;
  #dialogsReleased = false;
  #acceptsPageAlert: ((message: string) => boolean) | undefined;
  #signInDialogWait: SignInDialogWait | undefined;
  #personInputAt = Number.NEGATIVE_INFINITY;
  #highlightSessionId: string | undefined;
  readonly #uploadDocumentIds = new Set<string>();
  readonly #chooserSessions = new Set<string | undefined>();
  #chooserReport: BrowserFileChooserReport | undefined;
  #chooserArmedUntil = 0;
  #chooserDisarm: ReturnType<typeof setTimeout> | undefined;
  #agentChoosers = 0;
  #chooser: PersonFileChooser | undefined;
  readonly #targetSessions = new Map<string, { sessionId: string; url: string; parentSessionId: string }>();

  constructor(contents: WebContents, cardScrub = new CardValueScrub(), pageRequests = new BrowserPageRequests()) {
    this.#contents = contents;
    this.#cardScrub = cardScrub;
    this.#pageRequests = pageRequests;
    const contentsId = contents.id;
    contents.once("destroyed", () => pageRequests.forget(contentsId));
    contents.on("did-navigate", () => {
      this.#committedDocument = this.#documentGeneration;
      this.#clearEmulationState();
    });
    contents.on("render-process-gone", () => {
      this.#clearEmulationState();
    });
    contents.on("dom-ready", () => {
      if (this.#committedDocument === this.#documentGeneration) this.#readyDocument = this.#documentGeneration;
    });
    contents.once("close", () => {
      this.#closing = true;
    });
    const internalEvents: NodeJS.EventEmitter = contents;
    internalEvents.on(RUN_DIALOG_EVENT, (info: unknown, reply: unknown) => {
      this.#dialogBoxPending = false;
      if (this.#cancelDialogBox) {
        this.#cancelDialogBox = false;
        contents.emit(CANCEL_DIALOGS_EVENT);
        return;
      }
      if (this.#acceptedPageAlert(info, reply)) contents.emit(CANCEL_DIALOGS_EVENT);
    });
    contents.on("before-mouse-event", (_event, input) => {
      if (input.type === "mouseDown") this.#notePersonInput();
    });
    contents.on("before-input-event", (_event, input) => {
      if (input.type === "keyDown") this.#notePersonInput();
    });
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame) this.#navigationGeneration += 1;
      if (details.isMainFrame && !details.isSameDocument) {
        this.#documentGeneration += 1;
        this.#dropFileChooser();
      }
      if (!details.isSameDocument) this.#frameDocumentGeneration += 1;
      if (details.isMainFrame) {
        this.#targets.clear();
        this.#lastSnapshot = null;
        return;
      }
      if (details.isSameDocument) return;
      for (const [ref, record] of this.#targets) {
        if (record.targetId !== undefined) this.#targets.delete(ref);
      }
    });
    contents.on("did-navigate", () => {
      this.#cardScrub.endDocument();
      this.#cardMask = undefined;
      this.#cardMaskFailed = false;
    });
    contents.debugger.on("message", (_event, method, params, sessionId) => {
      if (method === "Target.attachedToTarget" && isDynamicRecord(params)) {
        const attachedSessionId = stringValue(params.sessionId) || sessionId || "";
        const targetInfo = recordValue(params.targetInfo);
        const targetId = stringValue(targetInfo?.targetId);
        if (attachedSessionId && targetId && targetInfo?.type === "iframe") {
          this.#targetSessions.set(targetId, {
            sessionId: attachedSessionId,
            url: stringValue(targetInfo?.url),
            parentSessionId: sessionId,
          });
          void contents.debugger.sendCommand("Target.setAutoAttach", FRAME_ATTACH, attachedSessionId).catch(() => {});
        }
      }
      if (method === "Page.javascriptDialogOpening" && !sessionId && isDynamicRecord(params))
        this.#dialogOpened(params);
      if (method === "Page.javascriptDialogClosed" && !sessionId) this.#dialogClosed();
      if (method === "Page.fileChooserOpened" && isDynamicRecord(params)) this.#fileChooserOpened(params, sessionId);
      if (method === "Target.detachedFromTarget" && isDynamicRecord(params)) {
        this.#forgetTargetSession(stringValue(params.sessionId));
      }
    });
    contents.debugger.on("detach", () => {
      this.#clearDebuggerSessions();
      this.#restoreEmulation();
    });
  }

  #restoreEmulation(): void {
    if (!this.#location && !this.#environment) return;
    if (this.#disposed || this.#closing || this.#contents.isDestroyed()) return;
    Effect.runFork(this.#leaseEffect(() => Effect.void, false).pipe(Effect.ignore));
  }

  #forgetTargetSession(sessionId: string): void {
    this.#chooserSessions.delete(sessionId);
    if (this.#chooser?.sessionId === sessionId) this.#dropFileChooser();
    for (const [targetId, target] of this.#targetSessions) {
      if (target.sessionId === sessionId) this.#targetSessions.delete(targetId);
    }
  }

  readonly snapshot = Effect.fn("BrowserCdp.snapshot")(function* (
    this: BrowserCdpEngine,
    context: SnapshotContext,
  ): Effect.fn.Return<SnapshotReadResult, BrowserOperationError> {
    for (let redirect = 0; redirect < SNAPSHOT_REDIRECTS; redirect += 1) {
      const started = this.#documentGeneration;
      const committed = this.#committedDocument;
      const read = yield* Effect.result(this.#readSnapshot(context, true));
      if (Result.isSuccess(read)) return read.success;
      if (started === this.#documentGeneration && committed === this.#committedDocument)
        return yield* Effect.fail(read.failure);
      const waitMs = Math.min(SNAPSHOT_REDIRECT_WAIT_MS, context.deadline - Date.now() - 2 * SETTLE_RESERVE_MS);
      const arrived = waitMs > 0 && (yield* waitForDocumentSignal(this.#contents, waitMs, () => this.#documentReady()));
      if (!arrived) return yield* Effect.fail(read.failure);
    }
    return yield* this.#readSnapshot(context, false);
  });

  #findChallenge(send: SendCommand, mainContextId?: number) {
    return detectChallenge(
      this.#contents,
      send,
      this.#pageFrames().map((frame) => frame.targetId),
      mainContextId,
    );
  }

  readonly hasPictureAnswer = Effect.fn("BrowserCdp.hasPictureAnswer")(function* (this: BrowserCdpEngine) {
    const challenge = yield* this.#leaseEffect((send) => this.#findChallenge(send)).pipe(
      Effect.catch(() => Effect.succeed(null)),
    );
    return challenge?.answered === true;
  });

  readonly #readSnapshot = Effect.fn("BrowserCdp.readSnapshot")(function* (
    this: BrowserCdpEngine,
    context: SnapshotContext,
    waitsForDraw: boolean,
  ): Effect.fn.Return<SnapshotReadResult, BrowserOperationError> {
    return yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        let navigationGeneration = this.#navigationGeneration;
        const documentGeneration = this.#documentGeneration;
        const controlDeadline =
          context.deadline - Math.min(SNAPSHOT_CONTROL_RESERVE_MS, (context.deadline - Date.now()) / 4);
        const mainContextId = yield* automationContextId(send).pipe(Effect.catch(() => Effect.succeed(undefined)));
        const collect = (contextId?: number) =>
          Effect.all(
            [
              collectBoundedSnapshot(
                send,
                this.#pageTargets(),
                context.revision,
                true,
                undefined,
                controlDeadline,
                this.#cardScrub.documentSecretShown,
                contextId,
              ),
              collectFocus(send, undefined, contextId).pipe(Effect.catch(() => Effect.succeed(null))),
            ],
            { concurrency: "unbounded" },
          );
        const findChallenge = (contextId?: number) => this.#findChallenge(send, contextId);
        let [metrics, [parsed, focus], challenge, settle] = yield* Effect.all(
          [
            send("Page.getLayoutMetrics"),
            collect(mainContextId),
            findChallenge(mainContextId),
            probeSettle(send, mainContextId),
          ],
          { concurrency: "unbounded" },
        );
        const isBlank = (page: typeof parsed) =>
          page.pageElementCount === 0 &&
          !page.text &&
          page.hasRoot &&
          !page.hasVisualSurface &&
          !page.controlsIncomplete &&
          /^https?:/u.test(this.#contents.getURL());
        const blank = waitsForDraw && isBlank(parsed);
        const loadsContent = () =>
          settle !== null && this.#pageRequests.loadsContent(this.#contents.id, settle.document);
        const drawWait =
          blank &&
          challenge === null &&
          settle !== null &&
          !settle.busy &&
          settle.document !== this.#emptyWaitedDocument &&
          (settle.emptyWaitMs > 0 || loadsContent());
        const drawBudget = context.deadline - Date.now() - SETTLE_RESERVE_MS;
        if (drawWait && drawBudget > 0 && navigationGeneration === this.#navigationGeneration) {
          this.#emptyWaitedDocument = settle.document;
          const drawn = yield* waitForFirstDraw(send, settle, drawBudget, {
            read: collect,
            isBlank: ([page]) => isBlank(page),
            loadsContent,
            wasReplaced: () => documentGeneration !== this.#documentGeneration,
          });
          if (documentGeneration !== this.#documentGeneration)
            return yield* browserFailure(new Error(SNAPSHOT_NAVIGATED_MESSAGE));
          navigationGeneration = this.#navigationGeneration;
          if (drawn) [parsed, focus] = drawn;
          challenge = yield* findChallenge();
        }
        const busyWait = settle?.busy === true && this.#settleTimedOutDocument !== documentGeneration;
        const emptyWait =
          !blank &&
          settle !== null &&
          !settle.busy &&
          (parsed.pageElementCount === 0 || parsed.fallback) &&
          settle.emptyWaitMs > 0 &&
          settle.document !== this.#emptyWaitedDocument;
        const settleBudget = Math.min(
          busyWait ? SETTLE_BUSY_WAIT_MS : (settle?.emptyWaitMs ?? 0),
          context.deadline - Date.now() - SETTLE_RESERVE_MS,
        );
        if (
          (challenge === null || challenge.vendor === PICTURE_VENDOR) &&
          !parsed.controlsIncomplete &&
          (busyWait || emptyWait) &&
          settleBudget > 0 &&
          navigationGeneration === this.#navigationGeneration
        ) {
          if (emptyWait && settle !== null) this.#emptyWaitedDocument = settle.document;
          const settled = yield* waitForSettle(send, emptyWait, settleBudget);
          if (!settled && busyWait) this.#settleTimedOutDocument = documentGeneration;
          if (documentGeneration === this.#documentGeneration) navigationGeneration = this.#navigationGeneration;
          if (navigationGeneration === this.#navigationGeneration) {
            const [settledParsed, settledFocus] = yield* collect();
            if (!settledParsed.controlsIncomplete) [parsed, focus] = [settledParsed, settledFocus];
            challenge = yield* findChallenge();
          }
        }
        if (navigationGeneration !== this.#navigationGeneration) {
          return yield* browserFailure(new Error(SNAPSHOT_NAVIGATED_MESSAGE));
        }
        const viewport = readViewport(metrics, context.environment);
        const loading = this.#contents.isLoading();
        const nestedReads = yield* Effect.forEach(
          this.#nestedTargets(),
          (frame) =>
            readNestedFrame(
              collectBoundedSnapshot(
                send,
                [frame],
                context.revision,
                true,
                undefined,
                undefined,
                this.#cardScrub.documentSecretShown,
              ),
            ),
          { concurrency: "unbounded" },
        );
        const read = withNestedFrames(parsed, nestedReads.flatMap(Option.toArray));
        if (navigationGeneration !== this.#navigationGeneration) {
          return yield* browserFailure(new Error(SNAPSHOT_NAVIGATED_MESSAGE));
        }
        const emptyPage = !loading && isBlank(parsed) && read.elements.length === parsed.elements.length && !read.text;
        const snapshot: BrowserSnapshot = {
          tabId: context.tabId,
          revision: context.revision,
          title: this.#contents.getTitle().slice(0, 500),
          url: this.#contents.getURL(),
          loading,
          viewport,
          text: read.text,
          elements: read.elements,
          truncated: read.truncated,
          ...(parsed.controlsIncomplete
            ? { elementsNote: SNAPSHOT_ELEMENTS_INCOMPLETE_NOTE }
            : parsed.overlayCut
              ? { elementsNote: SNAPSHOT_OVERLAY_KEPT_NOTE }
              : {}),
          ...(emptyPage && challenge === null ? { emptyPageNote: SNAPSHOT_EMPTY_PAGE_NOTE } : {}),
          focus,
          diagnostics: context.diagnostics,
          actions: context.actions,
        };
        boundSerializedSnapshot(snapshot, read.keep);
        const retainedRefs = new Set(snapshot.elements.map((element) => element.ref));
        const previousTargets = this.#targets;
        const previousRevision = this.#lastSnapshot?.revision;
        this.#targets = new Map(
          [...read.targets]
            .filter(([ref]) => retainedRefs.has(ref))
            .map(([ref, record]) => [
              ref,
              {
                ...record,
                unchangedSince: unchangedSince(record, previousTargets, previousRevision, ref, context.revision),
              },
            ]),
        );
        if (!this.#lastSnapshot) this.#referenceFloor = context.revision;
        this.#lastSnapshot = snapshot;
        const lowCoverage =
          !parsed.controlsIncomplete && ((parsed.pageElementCount < 3 && parsed.text.length > 200) || emptyPage);
        const recommendImage = parsed.hasVisualSurface || parsed.hasFrame || lowCoverage;
        const imageReason = parsed.hasVisualSurface
          ? "canvas-or-video"
          : parsed.hasFrame
            ? "iframe"
            : "low-semantic-coverage";
        return { snapshot: this.#cardScrub.snapshot(snapshot, read.keep), recommendImage, imageReason, challenge };
      }),
    );
  });

  readonly pageStatus = Effect.fn("BrowserCdp.pageStatus")(function* (
    this: BrowserCdpEngine,
  ): Effect.fn.Return<BrowserPageStatus, BrowserOperationError> {
    const focus = yield* this.#leaseEffect((send) => collectFocus(send)).pipe(Effect.catch(() => Effect.succeed(null)));
    if (this.#closing || this.#contents.isDestroyed())
      return yield* browserFailure(new Error("Browser tab was closed."));
    return {
      title: this.#cardScrub.text(this.#contents.getTitle().slice(0, 500)),
      url: this.#cardScrub.text(this.#contents.getURL()),
      loading: this.#contents.isLoading(),
      focus: focus && { ...focus, name: this.#cardScrub.text(focus.name) },
    };
  });

  readonly click = Effect.fn("BrowserCdp.click")(function* (
    this: BrowserCdpEngine,
    target: BrowserTarget,
    options: {
      button?: "left" | "middle" | "right" | undefined;
      clickCount?: number | undefined;
      modifiers?: string[] | undefined;
    } = {},
    deadline?: number,
    onDispatch?: ActionDispatch,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const resolved = yield* this.#resolveTargetEffect(send, target, deadline, false, true, true);
        const element = resolved.backendNodeId;
        const button = options.button ?? "left";
        const totalClicks = options.clickCount ?? 1;
        const modifiers = modifierMask(options.modifiers ?? []);
        const contextId = element
          ? yield* this.#nodeFrameContextId(send, element, resolved.sessionId).pipe(
              Effect.catch(() => Effect.succeed(undefined)),
            )
          : undefined;
        for (let attempt = 1; ; attempt += 1) {
          yield* browserSync(() => assertBeforeDeadline(deadline));
          const point = element
            ? yield* this.#elementPointEffect(send, element, true, resolved.sessionId, true, button === "left")
            : { x: resolved.x, y: resolved.y };
          const { sessionId, ...coordinates } = point;
          yield* browserSync(() => assertBeforeDeadline(deadline));
          if (attempt === 1) onDispatch?.();
          const from = this.#pointerIn(sessionId);
          this.#pointer = { point: coordinates, sessionId };
          const press = dispatchMouseClick(send, coordinates, button, totalClicks, modifiers, sessionId, from);
          if (!element) return yield* press;
          const missed = yield* guardedPress(send, element, contextId, sessionId, press);
          if (missed === undefined) return;
          if (attempt >= CLICK_PRESS_ATTEMPTS)
            return yield* browserFailure(new Error(sourceText("error.backend.browserClickMoved", { element: missed })));
        }
      }),
    );
  });

  readonly hover = Effect.fn("BrowserCdp.hover")(function* (
    this: BrowserCdpEngine,
    target: BrowserTarget,
    deadline?: number,
    onDispatch?: ActionDispatch,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const point = yield* this.#targetPointEffect(send, target, true, deadline);
        const { sessionId, ...coordinates } = point;
        yield* browserSync(() => assertBeforeDeadline(deadline));
        onDispatch?.();
        const from = this.#pointerIn(sessionId);
        this.#pointer = { point: coordinates, sessionId };
        yield* dispatchPointerMove(send, from, coordinates, 0, sessionId);
      }),
    );
  });

  readonly type = Effect.fn("BrowserCdp.type")(function* (
    this: BrowserCdpEngine,
    target: BrowserTarget | undefined,
    text: string,
    options: { mode?: "replace" | "append" | undefined; submit?: boolean } = {},
    deadline?: number,
    onDispatch?: ActionDispatch,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const mode = options.mode ?? "replace";
    if (!target) return yield* this.#typeFocusedEffect(text, options.submit === true, deadline, onDispatch);
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const resolved = yield* this.#resolveTargetEffect(send, target, deadline);
        if (!resolved.backendNodeId) return yield* browserFailure(new Error("Typing requires an element target."));
        const targetNodeId = resolved.backendNodeId;
        const chain = yield* this.#focusChain(send, resolved.backendNodeId, resolved.sessionId);
        const checkFocus = (
          key:
            | "error.backend.browserTypingFocusMoved"
            | "error.backend.browserTypingFocusMovedWhileTyping"
            | "error.backend.browserTypingSubmitSkipped",
        ) => this.#requireFocus(send, chain, sourceText(key));
        yield* browserSync(() => assertBeforeDeadline(deadline));
        onDispatch?.();
        yield* send("DOM.focus", { backendNodeId: resolved.backendNodeId }, resolved.sessionId).pipe(
          Effect.catchIf(isNotFocusable, () =>
            Effect.gen({ self: this }, function* () {
              const hidden = yield* this.#callOnNode(
                send,
                targetNodeId,
                TARGET_HIDDEN_FUNCTION,
                [],
                resolved.sessionId,
              ).pipe(Effect.catch(() => Effect.succeed(false)));
              return yield* browserFailure(
                new Error(
                  hidden === true
                    ? sourceText("error.backend.browserTypingTargetHidden")
                    : sourceText("error.backend.browserTypingTargetNotFocusable"),
                ),
              );
            }),
          ),
        );
        const submit = Effect.gen(function* () {
          if (options.submit !== true) return;
          yield* checkFocus("error.backend.browserTypingSubmitSkipped");
          const total = [...text].length;
          yield* browserSync(() => assertTypingProgressBeforeDeadline(deadline, total, total));
          yield* dispatchShortcut(send, "Enter", resolved.sessionId);
        });
        if (mode === "replace" || text !== "") {
          yield* browserSync(() => assertBeforeDeadline(deadline));
          const outcome = yield* this.#callOnNode(
            send,
            targetNodeId,
            ENTER_PICKER_VALUE_FUNCTION,
            [text],
            resolved.sessionId,
          );
          if (yield* pickerValueEntered(outcome)) return yield* submit;
        }
        const entry = yield* this.#callOnNode(
          send,
          resolved.backendNodeId,
          `function(mode) {
          if (!('value' in this) && !this.isContentEditable) throw new Error('Target does not accept text.');
          ${COUNT_TYPED_KEYS}
          if (mode === 'replace') {
            if ('select' in this && typeof this.select === 'function') this.select();
            else {
              const selection = this.ownerDocument.getSelection(); const range = this.ownerDocument.createRange();
              range.selectNodeContents(this); selection.removeAllRanges(); selection.addRange(range);
            }
          } else if ('value' in this && typeof this.setSelectionRange === 'function') {
            const tag = this.localName;
            const selectable = tag === 'textarea' ||
              (tag === 'input' && ['text', 'search', 'tel', 'url', 'password'].includes(this.type));
            if (!selectable) return 'end key';
            const end = String(this.value).length; this.setSelectionRange(end, end);
          } else if (this.isContentEditable) {
            const selection = this.ownerDocument.getSelection(); const range = this.ownerDocument.createRange();
            range.selectNodeContents(this); range.collapse(false); selection.removeAllRanges(); selection.addRange(range);
          }
          return 'value' in this ? 'field' : 'rich text';
        }`,
          [mode],
          resolved.sessionId,
        );
        const useEndKey = entry === "end key";
        if (useEndKey) {
          yield* checkFocus("error.backend.browserTypingFocusMoved");
          yield* dispatchShortcut(send, "End", resolved.sessionId);
        }
        yield* checkFocus("error.backend.browserTypingFocusMoved");
        yield* browserSync(() => assertBeforeDeadline(deadline));
        const keyChecks = this.#typedKeyChecks(send, resolved.backendNodeId, useEndKey ? 2 : 1, resolved.sessionId);
        const multiline = /[\n\r]/.test(text);
        const pasted =
          multiline &&
          (yield* this.#callOnNode(send, resolved.backendNodeId, PASTE_TEXT_FUNCTION, [text], resolved.sessionId)) ===
            true;
        if (multiline && !pasted) {
          yield* checkFocus("error.backend.browserTypingFocusMoved");
          yield* browserSync(() => assertBeforeDeadline(deadline));
        }
        if (!pasted)
          yield* dispatchText(send, text, resolved.sessionId, {
            ...keyChecks,
            richText: entry === "rich text",
            beforeNext: (typed, total) =>
              browserSync(() => assertTypingProgressBeforeDeadline(deadline, typed, total)).pipe(
                Effect.andThen(checkFocus("error.backend.browserTypingFocusMovedWhileTyping")),
              ),
          });
        yield* submit;
      }),
    );
  });

  readonly fillFields = Effect.fn("BrowserCdp.fillFields")(function* (
    this: BrowserCdpEngine,
    revision: number,
    fields: readonly BrowserFieldInput[],
    deadline: number,
    progress: BrowserFillFieldsProgress,
    policy: Effect.Effect<void, BrowserOperationError>,
  ): Effect.fn.Return<void, BrowserOperationError> {
    if (!this.#inReferenceChain(revision)) return yield* fillFieldsFailure("stale_snapshot");
    const page = yield* browserSync(() => ({
      generation: this.#navigationGeneration,
      origin: new URL(this.#contents.getURL()).origin,
    }));
    const samePage = Effect.suspend(() =>
      this.#navigationGeneration === page.generation ? Effect.void : Effect.fail(fillFieldsFailure("document_changed")),
    );
    const withinTime = requireFillTime(progress, deadline);
    const batch = (send: SendCommand) =>
      Effect.gen({ self: this }, function* () {
        const root = yield* fillDocumentId(send);
        const contextId = yield* automationContextId(send);
        const checkPage = Effect.gen(function* () {
          yield* withinTime;
          yield* samePage;
          yield* policy;
          if ((yield* fillDocumentId(send)) !== root) return yield* fillFieldsFailure("document_changed");
        });
        const prepare = (field: BrowserFieldInput, index: number) =>
          Effect.gen({ self: this }, function* () {
            progress.failedIndex = index;
            yield* checkPage;
            const record = this.#referenceTarget(field.ref, "main");
            if (!record) return yield* fillFieldsFailure("invalid_target");
            const resolved = yield* this.#resolveElementEffect(
              send,
              { kind: "ref", ref: field.ref, revision },
              deadline,
            ).pipe(
              Effect.catch(() =>
                Effect.fail(fillFieldsFailure(Date.now() >= deadline ? "deadline" : "invalid_target")),
              ),
            );
            const { backendNodeId } = resolved;
            const object = yield* Effect.acquireRelease(
              this.#resolveObject(send, backendNodeId, undefined, contextId),
              (objectId) => (objectId ? send("Runtime.releaseObject", { objectId }).pipe(Effect.ignore) : Effect.void),
              { interruptible: true },
            );
            if (!object) return yield* fillFieldsFailure("invalid_target");
            const fingerprint = yield* inspectFillField(send, object, page.origin, null).pipe(
              Effect.mapError(() => fillFieldsFailure("invalid_target")),
            );
            const preflightEmpty = JSON.parse(fingerprint)[1] === "";
            const examine = (options?: { select?: boolean; active?: boolean; written?: string }) =>
              inspectFillField(send, object, page.origin, fingerprint, options);
            const verify = () =>
              Effect.gen({ self: this }, function* () {
                yield* checkPage;
                const current = yield* this.#targetFingerprint(
                  send,
                  resolved.backendNodeId,
                  undefined,
                  record.drawnOnly,
                  contextId,
                  record.domOnly,
                ).pipe(
                  Effect.catch(() =>
                    Effect.fail(fillFieldsFailure(Date.now() >= deadline ? "deadline" : "target_changed")),
                  ),
                );
                const { role, name, tag } = record.element;
                const matches = current.role === role && current.name === name && current.tag === tag;
                if (!matches || current.visibleText !== record.visibleText || !current.visible)
                  return yield* fillFieldsFailure("target_changed");
                yield* examine();
              });
            const replace: BrowserPreparedField["replace"] = () =>
              Effect.gen(function* () {
                yield* send("DOM.focus", { backendNodeId });
                yield* examine({ select: true });
                yield* verify();
                yield* examine({ active: true });
                yield* samePage;
                yield* withinTime;
                yield* policy;
                yield* Effect.uninterruptible(
                  Effect.gen(function* () {
                    progress.uncertainIndex = index;
                    if (field.text.length > 0) yield* send("Input.insertText", { text: field.text });
                    else if (!preflightEmpty) yield* dispatchShortcut(send, "Backspace");
                    yield* policy;
                    yield* samePage;
                    yield* examine({ written: field.text });
                    yield* samePage;
                  }),
                );
              });
            return { verify, replace };
          });
        const prepared = yield* Effect.forEach(fields, prepare, { concurrency: 1 });
        progress.failedIndex = null;
        yield* fillPreparedFields(prepared, progress, deadline, policy);
      }).pipe(Effect.scoped);
    yield* this.#leaseEffect(batch, false);
  });

  readonly #typeFocusedEffect = Effect.fn("BrowserCdp.typeFocused")(function* (
    this: BrowserCdpEngine,
    text: string,
    submit: boolean,
    deadline?: number,
    onDispatch?: ActionDispatch,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const typed = text.replace(/\r\n?/g, "\n");
    const characters = [...typed];
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        yield* browserSync(() => assertBeforeDeadline(deadline));
        const field =
          typed.includes("\n") && !typed.includes("\t") ? yield* this.#visibleFocusedField(send) : undefined;
        if (field) return yield* this.#insertAtFocus(send, field, typed, submit, deadline, onDispatch);
        onDispatch?.();
        let sent = 0;
        for (const part of partsBetweenKeys(typed)) {
          yield* browserSync(() => assertTypingProgressBeforeDeadline(deadline, sent, characters.length));
          const date = dateBeforeKeys(part);
          const entered = date === undefined ? 0 : yield* this.#enterPickerValueAtFocus(send, date, part);
          sent += [...part.slice(0, entered)].length;
          const pieces = focusedTextPieces(part.slice(entered));
          for (const [index, piece] of pieces.entries()) {
            const richText = piece.combining ? yield* this.#focusedRichText(send) : undefined;
            if (richText) {
              yield* browserSync(() => assertTypingProgressBeforeDeadline(deadline, sent, characters.length));
              yield* dispatchComposition(send, piece.text, richText.sessionId);
              if (/^(?:[\n\t]|$)/.test(pieces[index + 1]?.text ?? "")) yield* this.#compositionApplied(send, richText);
              sent += [...piece.text].length;
              continue;
            }
            for (const character of piece.text) {
              yield* browserSync(() => assertTypingProgressBeforeDeadline(deadline, sent, characters.length));
              if (character === "\n") yield* dispatchShortcut(send, "Enter");
              else if (character === "\t") yield* dispatchShortcut(send, "Tab");
              else yield* dispatchTextKey(send, character);
              sent += 1;
            }
          }
        }
        if (submit) {
          yield* browserSync(() => assertTypingProgressBeforeDeadline(deadline, sent, characters.length));
          yield* dispatchShortcut(send, "Enter");
        }
      }),
    );
  });

  readonly #enterPickerValueAtFocus = Effect.fn("BrowserCdp.enterPickerValueAtFocus")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    date: string,
    part: string,
  ) {
    const { contextId, sessionId } = yield* this.#focusedWorld(send);
    const atFocus = (body: string) =>
      send(
        "Runtime.evaluate",
        { expression: `(() => {${FOCUSED_SELECTION}${body}})()`, contextId, returnByValue: true },
        sessionId,
      ).pipe(Effect.map((answer) => recordValue(answer.result)?.value));
    const outcome = yield* atFocus(`
      globalThis.openbotPicker = active;
      return active ? (${ENTER_PICKER_VALUE_FUNCTION}).call(active, ${JSON.stringify(date)}) : null;`);
    if (!(yield* pickerValueEntered(outcome))) return 0;
    if (part[date.length] !== "\t") return date.length;
    for (let presses = 0; presses < MAX_PICKER_TABS; presses += 1) {
      yield* dispatchShortcut(send, "Tab");
      if ((yield* atFocus("return active === globalThis.openbotPicker;")) !== true) break;
    }
    return date.length + 1;
  });

  readonly #focusedRichText = Effect.fn("BrowserCdp.focusedRichText")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
  ) {
    const { contextId, sessionId } = yield* this.#focusedWorld(send);
    const probe = yield* send(
      "Runtime.evaluate",
      { expression: FOCUS_IS_RICH_TEXT_SCRIPT, contextId, returnByValue: true },
      sessionId,
    );
    return recordValue(probe.result)?.value === true ? { contextId, sessionId } : undefined;
  });

  readonly #compositionApplied = Effect.fn("BrowserCdp.compositionApplied")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    { contextId, sessionId }: { contextId: number; sessionId: string | undefined },
  ) {
    yield* send(
      "Runtime.evaluate",
      {
        expression: `new Promise((resolve) => setTimeout(resolve, ${COMPOSITION_APPLY_WAIT_MS}))`,
        contextId,
        awaitPromise: true,
      },
      sessionId,
    ).pipe(Effect.ignore);
  });

  readonly #visibleFocusedField = Effect.fn("BrowserCdp.visibleFocusedField")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
  ) {
    const { contextId, sessionId } = yield* this.#focusedWorld(send);
    const probe = yield* send(
      "Runtime.evaluate",
      { expression: FOCUSED_TEXT_FIELD_SCRIPT, contextId, returnByValue: false },
      sessionId,
    );
    const objectId = stringValue(recordValue(probe.result)?.objectId);
    if (!objectId) return undefined;
    const described = yield* send("DOM.describeNode", { objectId }, sessionId).pipe(
      Effect.ensuring(send("Runtime.releaseObject", { objectId }, sessionId).pipe(Effect.ignore)),
    );
    const backendNodeId = numberValue(recordValue(described.node)?.backendNodeId);
    if (!backendNodeId) return yield* browserFailure(new Error(sourceText("error.backend.browserTypingFocusMoved")));
    const chain = yield* this.#focusChain(send, backendNodeId, sessionId);
    for (const link of chain) {
      const inView = yield* this.#callOnNode(
        send,
        link.backendNodeId,
        IN_VIEW_OF_USER_FUNCTION,
        [],
        link.sessionId,
        link.contextId,
      );
      if (inView !== true) return undefined;
    }
    return { backendNodeId, sessionId, chain };
  });

  readonly #insertAtFocus = Effect.fn("BrowserCdp.insertAtFocus")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    { backendNodeId, sessionId, chain }: FocusedField,
    text: string,
    submit: boolean,
    deadline?: number,
    onDispatch?: ActionDispatch,
  ) {
    yield* this.#requireFocus(send, chain, sourceText("error.backend.browserTypingFocusMoved"));
    yield* browserSync(() => assertBeforeDeadline(deadline));
    onDispatch?.();
    const pasted = yield* this.#callOnNode(send, backendNodeId, PASTE_TEXT_FUNCTION, [text], sessionId);
    if (pasted !== true) {
      yield* this.#requireFocus(send, chain, sourceText("error.backend.browserTypingFocusMoved"));
      yield* browserSync(() => assertBeforeDeadline(deadline));
      yield* dispatchText(send, text, sessionId);
    }
    if (!submit) return;
    yield* this.#requireFocus(send, chain, sourceText("error.backend.browserTypingSubmitSkipped"));
    const total = [...text].length;
    yield* browserSync(() => assertTypingProgressBeforeDeadline(deadline, total, total));
    yield* dispatchShortcut(send, "Enter", sessionId);
  });

  readonly press = Effect.fn("BrowserCdp.press")(function* (
    this: BrowserCdpEngine,
    key: string,
    target?: BrowserTarget,
    deadline?: number,
    onDispatch?: ActionDispatch,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        let sessionId: string | undefined;
        if (target) {
          if (target.kind === "point")
            return yield* browserFailure(new Error("Press requires an element target, not coordinates."));
          const resolved = yield* this.#resolveTargetEffect(send, target, deadline);
          sessionId = resolved.sessionId;
          if (resolved.backendNodeId) {
            yield* browserSync(() => assertBeforeDeadline(deadline));
            onDispatch?.();
            yield* send("DOM.focus", { backendNodeId: resolved.backendNodeId }, sessionId);
          }
        }
        yield* waitForFrame(send, sessionId, deadline, NEW_PAGE_FRAME_SCRIPT);
        yield* browserSync(() => assertBeforeDeadline(deadline));
        onDispatch?.();
        yield* dispatchShortcut(send, key, sessionId);
      }),
    );
  });

  readonly scroll = Effect.fn("BrowserCdp.scroll")(function* (
    this: BrowserCdpEngine,
    target: BrowserTarget | undefined,
    deltaX: number,
    deltaY: number,
    deadline?: number,
    onDispatch?: ActionDispatch,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        if (!target) {
          yield* browserSync(() => assertBeforeDeadline(deadline));
          onDispatch?.();
          yield* send("Input.dispatchMouseEvent", {
            type: "mouseWheel",
            x: 1,
            y: 1,
            deltaX: clamp(deltaX, -100_000, 100_000),
            deltaY: clamp(deltaY, -100_000, 100_000),
          });
          return;
        }
        const resolved = yield* this.#resolveTargetEffect(send, target, deadline);
        if (!resolved.backendNodeId) {
          yield* browserSync(() => assertBeforeDeadline(deadline));
          onDispatch?.();
          yield* send(
            "Input.dispatchMouseEvent",
            {
              type: "mouseWheel",
              x: resolved.x,
              y: resolved.y,
              deltaX,
              deltaY,
            },
            resolved.sessionId,
          );
          return;
        }
        yield* browserSync(() => assertBeforeDeadline(deadline));
        onDispatch?.();
        yield* this.#callOnNode(
          send,
          resolved.backendNodeId,
          "function(x, y) { this.scrollBy({ left: x, top: y, behavior: 'instant' }); }",
          [deltaX, deltaY],
          resolved.sessionId,
        );
      }),
    );
  });

  readonly selectOption = Effect.fn("BrowserCdp.selectOption")(function* (
    this: BrowserCdpEngine,
    target: BrowserTarget,
    values: string[],
    deadline?: number,
    onDispatch?: ActionDispatch,
    keepPageLoading?: () => void,
    datePart?: { readonly iso: string; readonly format: string },
  ): Effect.fn.Return<void, BrowserOperationError> {
    let reachedRequested = false;
    let reload:
      | {
          navigated: () => boolean;
          committed: Effect.Effect<boolean>;
          follow: () => Effect.Effect<void, BrowserOperationError>;
        }
      | undefined;
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const resolved = yield* this.#resolveElementEffect(send, target, deadline);
        const inspected = yield* this.#callOnNode(
          send,
          resolved.backendNodeId,
          `function() {
          const popup = this.getAttribute('aria-haspopup');
          const role = this.getAttribute('role');
          if (this.localName === 'select') {
            const box = this.getBoundingClientRect();
            return {
              kind: 'select',
              multiple: this.multiple,
              selectedIndex: this.selectedIndex,
              options: Array.from(this.options, (option, index) => ({
                index,
                label: option.label || option.text || '',
                text: option.text || '',
                value: option.value || '',
                disabled: option.disabled || option.parentElement?.disabled === true,
              })),
              id: this.id,
              name: this.name,
              topFrame: this.ownerDocument.defaultView === window.top,
              center: { x: box.left + box.width / 2, y: box.top + box.height / 2 },
            };
          }
          if (role === 'combobox' || popup === 'listbox' || popup === 'menu' || popup === 'true') {
            const editable =
              (this.localName === 'input' && /^(|text|search|email|url|tel|number)$/i.test(this.type || '') && !this.readOnly && !this.disabled) ||
              (this.localName === 'textarea' && !this.readOnly && !this.disabled);
            return {
              kind: 'combobox',
              expanded: this.getAttribute('aria-expanded') === 'true',
              editable,
            };
          }
          throw new Error('Target is not a select element.');
        }`,
          [],
          resolved.sessionId,
        );
        if (!isDynamicRecord(inspected) || !isString(inspected.kind)) {
          return yield* browserFailure(new Error("Select target returned an invalid option plan."));
        }
        if (inspected.kind === "combobox") {
          if (!datePart && values.length > 1) {
            return yield* browserFailure(new Error("A single-select accepts only one requested value."));
          }
          yield* this.#selectAriaComboboxEffect(
            send,
            resolved.backendNodeId,
            resolved.sessionId,
            values,
            inspected.expanded === true,
            inspected.editable === true,
            deadline,
            onDispatch,
            datePart,
          );
          return;
        }
        if (!isBoolean(inspected.multiple) || !Array.isArray(inspected.options)) {
          return yield* browserFailure(new Error("Select target returned an invalid option plan."));
        }
        if (!inspected.multiple && !datePart && values.length > 1) {
          return yield* browserFailure(new Error("A single-select accepts only one requested value."));
        }
        const options: ChoiceOption[] = [];
        const enabledIndices: number[] = [];
        for (const raw of inspected.options) {
          if (!isDynamicRecord(raw) || !isNumber(raw.index) || !isString(raw.label) || !isString(raw.value)) continue;
          const disabled = raw.disabled === true;
          options.push({
            index: raw.index,
            label: raw.label,
            ...(isString(raw.text) ? { text: raw.text } : {}),
            value: raw.value,
            disabled,
          });
          if (!disabled) enabledIndices.push(raw.index);
        }
        const matchedIndices: number[] = [];
        const matches = datePart
          ? [rankDatePartChoices(options, datePart.iso, datePart.format)]
          : values.map((value) => rankChoices(options, [value]));
        for (const picked of matches) {
          if (picked.status === "missing") {
            return yield* browserFailure(new Error("One or more requested options do not exist."));
          }
          if (picked.status === "ambiguous") {
            return yield* browserFailure(new Error("A requested option is ambiguous. Use a unique option value."));
          }
          if (picked.status === "disabled") {
            return yield* browserFailure(new Error("A requested option is disabled."));
          }
          matchedIndices.push(picked.option.index);
        }
        const uniqueDesiredIndices = [...new Set(matchedIndices)];
        const desiredIndices = inspected.multiple
          ? uniqueDesiredIndices.sort((left, right) => left - right)
          : uniqueDesiredIndices.slice(0, 1);
        const [firstDesiredIndex] = desiredIndices;
        if (firstDesiredIndex === undefined || desiredIndices.some((index) => !enabledIndices.includes(index))) {
          return yield* browserFailure(new Error("Select target returned an invalid option plan."));
        }
        const plan = {
          multiple: inspected.multiple,
          selectedIndex: inspected.selectedIndex,
          id: inspected.id,
          name: inspected.name,
          topFrame: inspected.topFrame,
          center: inspected.center,
        };
        yield* browserSync(() => assertBeforeDeadline(deadline));
        onDispatch?.();
        const documentGeneration = this.#documentGeneration;
        const frameDocumentGeneration = this.#frameDocumentGeneration;
        const optionValues = options.map((option) => option.value);
        const labels = options.map((option) => option.label);
        const requestedOptions = desiredIndices.map((index) => requestedOption(index, optionValues, labels));
        const inTopFrame = plan.topFrame === true && resolved.sessionId === undefined;
        let selectNodeId = resolved.backendNodeId;
        const selectGone = Effect.suspend(() =>
          this.#callOnNode(send, selectNodeId, "function() { return this.isConnected; }", [], resolved.sessionId),
        ).pipe(
          Effect.map((connected) => connected !== true),
          Effect.catch(() => Effect.succeed(true)),
        );
        const navigated = () =>
          inTopFrame
            ? this.#documentGeneration !== documentGeneration
            : this.#frameDocumentGeneration !== frameDocumentGeneration;
        const committed = Effect.suspend(() => (navigated() ? selectGone : Effect.succeed(false)));
        const reloadedSelect = {
          id: isString(plan.id) ? plan.id : "",
          name: isString(plan.name) ? plan.name : "",
          multiple: plan.multiple,
          inTopFrame,
        };
        reload = {
          navigated,
          committed,
          follow: () =>
            this.#confirmReloadedSelectEffect(
              send,
              reloadedSelect,
              {
                values: desiredIndices.map((index) => optionValues[index] ?? ""),
                reached: reachedRequested || (plan.multiple && desiredIndices.length === 1),
              },
              selectGone,
              deadline,
            ),
        };
        yield* send("DOM.focus", { backendNodeId: resolved.backendNodeId }, resolved.sessionId);
        if (!plan.multiple) {
          if (!isNumber(plan.selectedIndex)) {
            return yield* browserFailure(new Error("Select target returned an invalid keyboard navigation plan."));
          }
          if (firstDesiredIndex !== plan.selectedIndex) {
            const center = recordValue(plan.center);
            const followReplacedSelect = Effect.gen({ self: this }, function* () {
              const connected = yield* this.#callOnNode(
                send,
                selectNodeId,
                "function() { return this.isConnected; }",
                [],
                resolved.sessionId,
              );
              if (connected === true) return;
              const replacement = yield* this.#replacementSelectEffect(
                send,
                labels,
                numberValue(center?.x),
                numberValue(center?.y),
                resolved.sessionId,
              );
              if (replacement === null) return;
              selectNodeId = replacement;
              yield* send("DOM.focus", { backendNodeId: selectNodeId }, resolved.sessionId);
            });
            const letter = oneLetterReaches(labels, enabledIndices, plan.selectedIndex, firstDesiredIndex);
            const changedByKey =
              letter !== null &&
              (yield* this.#pressSelectLetterEffect(
                send,
                selectNodeId,
                {
                  letter,
                  requested: requestedOptions[0],
                  startIndex: plan.selectedIndex,
                  onPress: () => (reachedRequested = true),
                },
                resolved.sessionId,
                deadline,
              ));
            if (!changedByKey) {
              yield* followReplacedSelect;
              yield* browserSync(() => assertBeforeDeadline(deadline));
              yield* this.#callOnNode(
                send,
                selectNodeId,
                SET_REQUESTED_OPTION,
                [requestedOptions[0]],
                resolved.sessionId,
              );
              reachedRequested = true;
            }
            yield* followReplacedSelect;
          }
        } else {
          const additiveModifiers = process.platform === "darwin" ? ["Meta"] : ["Control"];
          for (const [index, requested] of requestedOptions.entries()) {
            const optionNodeId = yield* this.#optionBackendNodeIdEffect(
              send,
              resolved.backendNodeId,
              requested,
              resolved.sessionId,
            );
            const point = yield* this.#elementPointEffect(send, optionNodeId, false, resolved.sessionId);
            const { sessionId, ...coordinates } = point;
            const modifiers = index === 0 ? 0 : modifierMask(additiveModifiers);
            yield* send(
              "Input.dispatchMouseEvent",
              { type: "mousePressed", ...coordinates, button: "left", clickCount: 1, modifiers },
              sessionId,
            );
            yield* send(
              "Input.dispatchMouseEvent",
              { type: "mouseReleased", ...coordinates, button: "left", clickCount: 1, modifiers },
              sessionId,
            );
          }
        }
        const selection = recordValue(
          yield* this.#callOnNode(
            send,
            selectNodeId,
            `function(requestedOptions) {
            const find = ${FIND_REQUESTED_OPTION};
            return {
              selected: Array.from(this.options, (option, index) => option.selected ? index : -1).filter(index => index >= 0),
              requested: requestedOptions.map(requested => find(this, requested)?.index ?? -1),
            };
          }`,
            [requestedOptions],
            resolved.sessionId,
          ),
        );
        const selectedIndices = Array.isArray(selection?.selected) ? selection.selected.filter(isNumber) : [];
        const requestedIndices = Array.isArray(selection?.requested) ? selection.requested.filter(isNumber) : [];
        if (
          selectedIndices.length !== desiredIndices.length ||
          requestedIndices.length !== desiredIndices.length ||
          requestedIndices.some((index) => !selectedIndices.includes(index))
        ) {
          const expectedIndices = desiredIndices.map((index, position) => {
            const current = requestedIndices[position];
            return current === undefined || current < 0 ? index : current;
          });
          return yield* browserFailure(
            new Error(
              `Native select interaction did not produce the requested selection (expected ${expectedIndices.join(",")}, got ${selectedIndices.join(",")}).`,
            ),
          );
        }
        reachedRequested = true;
        return desiredIndices.length > 1 && inTopFrame && navigated() ? ("reloaded" as const) : undefined;
      }).pipe(
        Effect.catch((failure) =>
          (reload?.committed ?? Effect.succeed(false)).pipe(
            Effect.flatMap((committed) => (committed ? Effect.succeed("reloaded" as const) : Effect.fail(failure))),
          ),
        ),
        Effect.flatMap((outcome) => (outcome === "reloaded" && reload ? reload.follow() : Effect.void)),
        Effect.tapError(() => Effect.sync(() => (reload?.navigated() ? keepPageLoading?.() : undefined))),
      ),
    );
  });

  readonly #selectAriaComboboxEffect = Effect.fn("BrowserCdp.selectAriaCombobox")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    backendNodeId: number,
    sessionId: string | undefined,
    values: string[],
    expanded: boolean,
    editable: boolean,
    deadline?: number,
    onDispatch?: ActionDispatch,
    datePart?: { readonly iso: string; readonly format: string },
  ): Effect.fn.Return<void, BrowserOperationError> {
    const matchOptions = (options: readonly ChoiceOption[]) =>
      datePart ? rankDatePartChoices(options, datePart.iso, datePart.format) : rankChoices(options, values);

    const readListbox = (expected?: { readonly index: number; readonly label: string; readonly value: string }) =>
      this.#callOnNode(
        send,
        backendNodeId,
        `function(expected, hasOwnSession) {
          const root = this.getRootNode();
          const isVisible = (el) => {
            if (!el || !el.isConnected || el.hidden) return false;
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
            const box = el.getBoundingClientRect();
            return box.width > 0 && box.height > 0;
          };
          const readOption = (node) => ({
            label: (node.getAttribute('aria-label') || node.innerText || node.textContent || '').trim(),
            value: node.getAttribute('data-value') ?? node.getAttribute('value') ?? '',
            disabled: node.getAttribute('aria-disabled') === 'true' || node.hasAttribute('disabled'),
          });
          const findListbox = () => {
            const byId = (id) => (typeof root?.getElementById === 'function' ? root.getElementById(id) : null) ?? document.getElementById(id);
            const ids = [this.getAttribute('aria-controls'), this.getAttribute('aria-owns')]
              .filter(Boolean)
              .flatMap((v) => v.split(/\\s+/).filter(Boolean));
            for (const id of ids) {
              const owned = byId(id);
              if (!owned || !isVisible(owned)) continue;
              if (owned.getAttribute('role') === 'listbox') return owned;
              const inner = owned.querySelector('[role="listbox"]');
              if (inner && isVisible(inner)) return inner;
              return owned;
            }
            if (ids.length === 0) {
              const scope = typeof root?.querySelectorAll === 'function' ? root : document;
              const visible = Array.from(scope.querySelectorAll('[role="listbox"]')).filter(isVisible);
              if (visible.length === 1) return visible[0];
            }
            return null;
          };
          const listbox = findListbox();
          if (!listbox) return { open: false, options: [] };
          const nodes = Array.from(listbox.querySelectorAll('[role="option"], [role="menuitem"]')).filter(isVisible);
          if (expected) {
            const matchesExpected = (node) => {
              const info = readOption(node);
              return info.label === expected.label && info.value === expected.value && !info.disabled;
            };
            let target = nodes[expected.index];
            if (!target || !matchesExpected(target)) {
              const matching = nodes.filter(matchesExpected);
              if (matching.length !== 1) return { open: true, options: [], reason: 'changed' };
              target = matching[0];
            }
            const hitPoint = (block) => {
              target.scrollIntoView({ block, inline: 'nearest' });
              const box = target.getBoundingClientRect();
              const cx = box.left + box.width / 2;
              const cy = box.top + box.height / 2;
              const hit =
                (typeof root?.elementFromPoint === 'function' ? root.elementFromPoint(cx, cy) : null) ??
                target.ownerDocument.elementFromPoint(cx, cy);
              const ok = hit !== null && (hit === target || target.contains(hit));
              return { ok, cx, cy };
            };
            let hit = hitPoint('nearest');
            if (!hit.ok) hit = hitPoint('center');
            if (!hit.ok) return { open: true, options: [], reason: 'occluded' };
            let offsetX = 0;
            let offsetY = 0;
            if (!hasOwnSession) {
              let win = target.ownerDocument.defaultView;
              while (win && win !== window.top) {
                const frame = win.frameElement;
                if (!frame) break;
                const frameBox = frame.getBoundingClientRect();
                offsetX += frameBox.left;
                offsetY += frameBox.top;
                win = win.parent;
              }
            }
            return {
              open: true,
              options: [],
              role: target.getAttribute('role') || '',
              listboxId: listbox.id || '',
              point: { x: offsetX + hit.cx, y: offsetY + hit.cy },
            };
          }
          return {
            open: true,
            options: nodes.map((node, index) => ({ index, ...readOption(node) })),
          };
        }`,
        [expected ?? null, sessionId !== undefined],
        sessionId,
      );

    const readSelectionState = (expected: {
      readonly label: string;
      readonly value: string;
      readonly listboxId: string;
    }) =>
      this.#callOnNode(
        send,
        backendNodeId,
        `function(expected) {
          const root = this.getRootNode();
          const isVisible = (el) => {
            if (!el || !el.isConnected || el.hidden) return false;
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
            const box = el.getBoundingClientRect();
            return box.width > 0 && box.height > 0;
          };
          const byId = (id) => (typeof root?.getElementById === 'function' ? root.getElementById(id) : null) ?? document.getElementById(id);
          const ids = [this.getAttribute('aria-controls'), this.getAttribute('aria-owns'), expected.listboxId]
            .filter(Boolean)
            .flatMap((v) => v.split(/\\s+/).filter(Boolean));
          const visibleFallback =
            ids.length > 0
              ? []
              : Array.from(
                  (typeof root?.querySelectorAll === 'function' ? root : document).querySelectorAll('[role="listbox"]'),
                ).filter(isVisible);
          const containers =
            ids.length > 0 ? ids.map(byId).filter(Boolean) : visibleFallback.length === 1 ? visibleFallback : [];
          let open = false;
          let selectedInList = false;
          let wrongSelected = false;
          for (const owned of containers) {
            if (isVisible(owned)) open = true;
            for (const node of owned.querySelectorAll('[role="option"], [role="menuitem"]')) {
              const label = (node.getAttribute('aria-label') || node.innerText || node.textContent || '').trim();
              const value = node.getAttribute('data-value') ?? node.getAttribute('value') ?? '';
              const chosen = node.getAttribute('aria-selected') === 'true' || node.getAttribute('aria-checked') === 'true';
              if (!chosen) continue;
              if (label === expected.label && value === expected.value) selectedInList = true;
              else wrongSelected = true;
            }
          }
          const inputValue = typeof this.value === 'string' ? this.value.trim() : null;
          const texts = [
            inputValue ?? '',
            this.getAttribute('aria-label') || '',
            this.innerText || '',
            this.textContent || '',
          ].map((item) => item.trim()).filter(Boolean);
          return { open, selectedInList, wrongSelected, inputEmpty: inputValue === '', texts };
        }`,
        [expected],
        sessionId,
      );

    const parseOptions = (raw: unknown): { open: boolean; options: ChoiceOption[] } => {
      const rec = recordValue(raw);
      const list = Array.isArray(rec?.options) ? rec.options : [];
      const options: ChoiceOption[] = [];
      for (const item of list) {
        if (!isDynamicRecord(item) || !isNumber(item.index) || !isString(item.label) || !isString(item.value)) continue;
        options.push({ index: item.index, label: item.label, value: item.value, disabled: item.disabled === true });
      }
      return { open: rec?.open === true, options };
    };

    if (!expanded) {
      const point = yield* this.#elementPointEffect(send, backendNodeId, true, sessionId);
      yield* browserSync(() => assertBeforeDeadline(deadline));
      const prior = this.#pointer;
      const from = prior && prior.sessionId === point.sessionId ? prior.point : undefined;
      yield* dispatchMouseClick(send, { x: point.x, y: point.y }, "left", 1, 0, point.sessionId, from);
      this.#pointer = { point: { x: point.x, y: point.y }, sessionId: point.sessionId };
    }

    let state = parseOptions(yield* readListbox());
    let picked = matchOptions(state.options);

    if (editable && picked.status === "missing") {
      const filterText = datePart ? formatIsoDate(datePart.iso, datePart.format) : (values[0] ?? "");
      yield* send("DOM.focus", { backendNodeId }, sessionId);
      yield* this.#callOnNode(
        send,
        backendNodeId,
        "function() { if (typeof this.select === 'function') this.select(); }",
        [],
        sessionId,
      );
      yield* dispatchShortcut(send, "Backspace", sessionId);
      yield* dispatchText(send, filterText, sessionId);
      const waitUntil = Math.min(deadline ?? Date.now() + 2_000, Date.now() + 1_500);
      while (Date.now() < waitUntil) {
        yield* Effect.sleep(50);
        state = parseOptions(yield* readListbox());
        picked = matchOptions(state.options);
        if (picked.status !== "missing") break;
      }
    } else if (!state.open || (state.options.length === 0 && picked.status === "missing")) {
      const waitUntil = Math.min(deadline ?? Date.now() + 1_000, Date.now() + 500);
      while (Date.now() < waitUntil) {
        yield* Effect.sleep(50);
        state = parseOptions(yield* readListbox());
        picked = matchOptions(state.options);
        if (picked.status !== "missing") break;
      }
    }

    if (picked.status === "missing") {
      return yield* browserFailure(new Error("One or more requested options do not exist."));
    }
    if (picked.status === "ambiguous") {
      return yield* browserFailure(new Error("A requested option is ambiguous. Use a unique option value."));
    }
    if (picked.status === "disabled") {
      return yield* browserFailure(new Error("A requested option is disabled."));
    }

    const located = recordValue(
      yield* readListbox({ index: picked.option.index, label: picked.option.label, value: picked.option.value }),
    );
    if (located?.reason === "occluded") {
      return yield* browserFailure(new Error("Matched combobox option is covered by another element."));
    }
    const point = recordValue(located?.point);
    const x = numberValue(point?.x);
    const y = numberValue(point?.y);
    if (x === undefined || y === undefined) {
      return yield* browserFailure(new Error("Matched combobox option changed or disappeared before click."));
    }
    yield* browserSync(() => assertBeforeDeadline(deadline));
    onDispatch?.();
    const prior = this.#pointer;
    const from = prior && prior.sessionId === sessionId ? prior.point : undefined;
    yield* dispatchMouseClick(send, { x, y }, "left", 1, 0, sessionId, from);
    this.#pointer = { point: { x, y }, sessionId };

    if (located?.role === "menuitem") return;
    const clickedListboxId = isString(located?.listboxId) ? located.listboxId : "";
    const verifySelection = (raw: unknown): boolean => {
      const rec = recordValue(raw);
      const texts = Array.isArray(rec?.texts) ? rec.texts.filter(isString) : [];
      const matchedText = texts.some(
        (text) =>
          (picked.option.label !== "" && readBackMatches(text, picked.option.label)) ||
          (picked.option.value !== "" && readBackMatches(text, picked.option.value)),
      );
      if (rec?.selectedInList === true || (!editable && matchedText)) return true;
      if (rec?.wrongSelected === true) return false;
      return matchedText || rec?.open !== true || (editable && rec?.inputEmpty === true);
    };
    const verifyUntil = Math.min(deadline ?? Date.now() + 400, Date.now() + 300);
    let confirmed = verifySelection(
      yield* readSelectionState({
        label: picked.option.label,
        value: picked.option.value,
        listboxId: clickedListboxId,
      }),
    );
    while (!confirmed && Date.now() < verifyUntil) {
      yield* Effect.sleep(50);
      confirmed = verifySelection(
        yield* readSelectionState({
          label: picked.option.label,
          value: picked.option.value,
          listboxId: clickedListboxId,
        }),
      );
    }
    if (!confirmed) {
      return yield* browserFailure(new Error("Combobox option selection could not be verified after click."));
    }
  });

  readonly fillDate = Effect.fn("BrowserCdp.fillDate")(function* (
    this: BrowserCdpEngine,
    target: BrowserTarget,
    isoDate: string,
    format?: string,
    options: { commit?: "none" | "keyboard"; blur?: "none" | "tab" | "blur" } = {},
    deadline?: number,
    onDispatch?: ActionDispatch,
    keepPageLoading?: () => void,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const effectiveFormat = format ?? "YYYY-MM-DD";
    const formatted = yield* browserSync(() => formatIsoDate(isoDate, effectiveFormat));
    const fixedWidthNumeric = /^(?:YYYY|MM|DD)(?:[^A-Za-z0-9]*(?:YYYY|MM|DD))*$/u.test(effectiveFormat);
    const shape = yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const resolved = yield* this.#resolveElementEffect(send, target, deadline);
        const result = yield* this.#callOnNode(
          send,
          resolved.backendNodeId,
          `function() {
            const role = this.getAttribute('role');
            const popup = this.getAttribute('aria-haspopup');
            if (this.localName === 'select') return 'select';
            if (role === 'combobox' || popup === 'listbox' || popup === 'menu' || popup === 'true') return 'combobox';
            if (this.localName === 'input' && this.type === 'date') return 'date';
            if (
              (this.localName === 'input' && /^(|text|search|tel|number)$/i.test(this.type || '') && !this.readOnly && !this.disabled) ||
              (this.localName === 'textarea' && !this.readOnly && !this.disabled)
            ) return 'text';
            return 'other';
          }`,
          [],
          resolved.sessionId,
        );
        return isString(result) ? result : "other";
      }),
    );

    if (shape === "date") {
      yield* this.type(target, isoDate.trim(), { mode: "replace", submit: false }, deadline, onDispatch);
    } else if (shape === "select" || shape === "combobox") {
      const partFormat = format ?? "YYYY";
      const primary = yield* browserSync(() => formatIsoDate(isoDate, partFormat));
      yield* this.selectOption(target, [primary], deadline, onDispatch, keepPageLoading, {
        iso: isoDate,
        format: partFormat,
      });
    } else if (shape === "text") {
      yield* this.type(target, formatted, { mode: "replace", submit: false }, deadline, onDispatch);
      const matched = yield* this.#leaseEffect((send) =>
        Effect.gen({ self: this }, function* () {
          const resolved = yield* this.#resolveElementEffect(send, target, deadline);
          const readVal = () =>
            this.#callOnNode(
              send,
              resolved.backendNodeId,
              "function() { return String(this.value ?? ''); }",
              [],
              resolved.sessionId,
            );
          const same = (actual: string) => {
            if (actual.trim() === formatted || readBackMatches(actual, formatted)) return true;
            if (!/[A-Za-z]/u.test(formatted)) {
              const expectedParts = formatted.match(/\d+/gu) ?? [];
              const actualParts = actual.match(/\d+/gu) ?? [];
              if (
                expectedParts.length > 0 &&
                actualParts.length === expectedParts.length &&
                expectedParts.every((part, index) => Number(part) === Number(actualParts[index]))
              ) {
                return true;
              }
            }
            return (
              fixedWidthNumeric &&
              /^\d+$/u.test(actual.trim()) &&
              formatted.replace(/\D/gu, "").length >= 4 &&
              actual.trim() === formatted.replace(/\D/gu, "")
            );
          };
          const first = yield* readVal();
          if (isString(first) && same(first)) return true;
          yield* send("DOM.focus", { backendNodeId: resolved.backendNodeId }, resolved.sessionId);
          yield* this.#callOnNode(
            send,
            resolved.backendNodeId,
            "function() { if (typeof this.select === 'function') this.select(); }",
            [],
            resolved.sessionId,
          );
          yield* dispatchShortcut(send, "Backspace", resolved.sessionId);
          yield* dispatchKeyedText(send, formatted.replace(/\D/gu, "") || formatted, resolved.sessionId);
          const second = yield* readVal();
          return isString(second) && same(second);
        }),
      );
      if (!matched) {
        return yield* browserFailure(new Error("Date value was not accepted by the field."));
      }
    } else {
      return yield* browserFailure(new Error("Target is not a supported date control."));
    }

    if (options.commit === "keyboard") {
      yield* this.press("Enter", undefined, deadline);
    }
    if (options.blur === "tab") {
      yield* this.press("Tab", undefined, deadline);
    } else if (options.blur === "blur") {
      yield* this.#leaseEffect((send) =>
        Effect.gen({ self: this }, function* () {
          const resolved = yield* this.#resolveElementEffect(send, target, deadline);
          yield* this.#callOnNode(
            send,
            resolved.backendNodeId,
            "function() { if (typeof this.blur === 'function') this.blur(); }",
            [],
            resolved.sessionId,
          );
        }),
      );
    }
  });

  readonly setChecked = Effect.fn("BrowserCdp.setChecked")(function* (
    this: BrowserCdpEngine,
    target: BrowserTarget,
    checked: boolean,
    deadline?: number,
    onDispatch?: ActionDispatch,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const resolved = yield* this.#resolveElementEffect(send, target, deadline);
        const state = yield* this.#callOnNode(
          send,
          resolved.backendNodeId,
          `function() {
          if (this.localName !== 'input' || (this.type !== 'checkbox' && this.type !== 'radio')) {
            throw new Error('Target is not checkable.');
          }
          return {
            checked: Boolean(this.checked),
            radio: this.localName === 'input' && this.type === 'radio',
          };
        }`,
          [],
          resolved.sessionId,
        );
        if (!isDynamicRecord(state) || !isBoolean(state.checked) || !isBoolean(state.radio)) {
          return yield* browserFailure(new Error("Target returned an invalid checked state."));
        }
        if (state.radio && state.checked && !checked) {
          return yield* browserFailure(
            new Error("A selected radio button cannot be cleared directly. Select another radio option instead."),
          );
        }
        if (state.checked !== checked) {
          yield* browserSync(() => assertBeforeDeadline(deadline));
          onDispatch?.();
          const point = yield* this.#elementPointEffect(
            send,
            resolved.backendNodeId,
            true,
            resolved.sessionId,
            true,
            true,
          );
          const { sessionId, ...coordinates } = point;
          yield* send(
            "Input.dispatchMouseEvent",
            { type: "mousePressed", ...coordinates, button: "left", clickCount: 1 },
            sessionId,
          );
          yield* send(
            "Input.dispatchMouseEvent",
            { type: "mouseReleased", ...coordinates, button: "left", clickCount: 1 },
            sessionId,
          );
        }
        const updated = yield* this.#callOnNode(
          send,
          resolved.backendNodeId,
          "function() { return Boolean(this.checked); }",
          [],
          resolved.sessionId,
        );
        if (updated !== checked)
          return yield* browserFailure(new Error("Target did not reach the requested checked state."));
      }),
    );
  });

  readonly drag = Effect.fn("BrowserCdp.drag")(function* (
    this: BrowserCdpEngine,
    source: BrowserTarget,
    target: BrowserTarget,
    deadline?: number,
    onDispatch?: ActionDispatch,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const initialFrom = yield* this.#targetPointEffect(send, source, true, deadline);
        const initialTo = yield* this.#targetPointEffect(send, target, true, deadline);
        if (initialFrom.sessionId !== initialTo.sessionId)
          return yield* browserFailure(new Error("Cross-frame drag is not supported."));
        const from = yield* this.#targetPointEffect(send, source, false, deadline);
        const to = yield* this.#targetPointEffect(send, target, false, deadline);
        const sessionId = from.sessionId;
        const interceptedDragData = Deferred.makeUnsafe<CdpResult | null>();
        const stopWaitingForIntercept = yield* browserSync(() => {
          let stopWaitingForIntercept = () => undefined;
          const debuggerClient = this.#contents.debugger;
          const listener = (_event: Electron.Event, method: string, params: unknown, messageSessionId?: string) => {
            if (method !== "Input.dragIntercepted" || (sessionId !== undefined && messageSessionId !== sessionId)) {
              return;
            }
            stopWaitingForIntercept();
            Deferred.doneUnsafe(
              interceptedDragData,
              Effect.succeed(isDynamicRecord(params) ? (recordValue(params.data) ?? null) : null),
            );
          };
          const timeout = setTimeout(() => {
            stopWaitingForIntercept();
            Deferred.doneUnsafe(interceptedDragData, Effect.succeed(null));
          }, 2_000);
          stopWaitingForIntercept = () => {
            clearTimeout(timeout);
            debuggerClient.removeListener("message", listener);
          };
          debuggerClient.on("message", listener);
          return stopWaitingForIntercept;
        });
        let pressSent = false;
        yield* Effect.gen({ self: this }, function* () {
          yield* browserSync(() => assertBeforeDeadline(deadline));
          onDispatch?.();
          yield* send("Input.setInterceptDrags", { enabled: true }, sessionId);
          yield* send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x, y: from.y }, sessionId);
          pressSent = true;
          yield* send(
            "Input.dispatchMouseEvent",
            { type: "mousePressed", x: from.x, y: from.y, button: "left", clickCount: 1 },
            sessionId,
          );
        }).pipe(
          Effect.onInterrupt(() =>
            Effect.gen(function* () {
              stopWaitingForIntercept();
              yield* send("Input.setInterceptDrags", { enabled: false }, sessionId).pipe(Effect.ignore);
              if (pressSent)
                yield* send(
                  "Input.dispatchMouseEvent",
                  {
                    type: "mouseReleased",
                    x: from.x,
                    y: from.y,
                    button: "left",
                    clickCount: 1,
                  },
                  sessionId,
                ).pipe(Effect.ignore);
            }),
          ),
          Effect.catch((operationFailure) =>
            Effect.gen({ self: this }, function* () {
              const error = operationFailure.cause;
              stopWaitingForIntercept();
              yield* send("Input.setInterceptDrags", { enabled: false }, sessionId).pipe(Effect.ignore);
              if (pressSent) {
                yield* send(
                  "Input.dispatchMouseEvent",
                  { type: "mouseReleased", x: from.x, y: from.y, button: "left", clickCount: 1 },
                  sessionId,
                ).pipe(Effect.ignore);
              }
              return yield* browserFailure(error);
            }),
          ),
        );
        let released = false;
        yield* Effect.gen({ self: this }, function* () {
          const activationX = from.x + Math.sign(to.x - from.x) * 4;
          const activationY = from.y + Math.sign(to.y - from.y) * 4;
          yield* send(
            "Input.dispatchMouseEvent",
            {
              type: "mouseMoved",
              x: activationX,
              y: activationY,
              button: "left",
              buttons: 1,
            },
            sessionId,
          );
          for (let step = 1; step <= 8; step++) {
            yield* send(
              "Input.dispatchMouseEvent",
              {
                type: "mouseMoved",
                x: activationX + ((to.x - activationX) * step) / 8,
                y: activationY + ((to.y - activationY) * step) / 8,
                button: "left",
                buttons: 1,
              },
              sessionId,
            );
          }
          const dragData = yield* Deferred.await(interceptedDragData);
          if (dragData) {
            yield* send("Input.dispatchDragEvent", { type: "dragEnter", x: to.x, y: to.y, data: dragData }, sessionId);
            yield* send("Input.dispatchDragEvent", { type: "dragOver", x: to.x, y: to.y, data: dragData }, sessionId);
            yield* waitForFrame(send, sessionId, deadline);
            yield* send("Input.dispatchDragEvent", { type: "drop", x: to.x, y: to.y, data: dragData }, sessionId);
          }
          yield* send(
            "Input.dispatchMouseEvent",
            { type: "mouseReleased", x: to.x, y: to.y, button: "left", clickCount: 1 },
            sessionId,
          );
          released = true;
        }).pipe(
          Effect.ensuring(
            Effect.gen({ self: this }, function* () {
              stopWaitingForIntercept();
              yield* send("Input.setInterceptDrags", { enabled: false }, sessionId).pipe(Effect.ignore);
              if (!released) {
                yield* send(
                  "Input.dispatchMouseEvent",
                  { type: "mouseReleased", x: to.x, y: to.y, button: "left", clickCount: 1 },
                  sessionId,
                ).pipe(Effect.ignore);
              }
            }),
          ),
        );
      }),
    );
  });

  readonly resolveUploadTarget = Effect.fn("BrowserCdp.resolveUploadTarget")(function* (
    this: BrowserCdpEngine,
    target: BrowserTarget,
  ): Effect.fn.Return<BrowserUploadAssignment, BrowserOperationError> {
    return yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        if (target.kind === "point") {
          yield* this.#resolveTargetEffect(send, target);
          return yield* this.#identifyPointUploadEffect(send);
        }
        const resolved = yield* this.#resolveElementEffect(send, target);
        return yield* this.#identifyUploadTargetEffect(send, resolved);
      }),
    );
  });

  readonly uploadFiles = Effect.fn("BrowserCdp.uploadFiles")(function* (
    this: BrowserCdpEngine,
    target: BrowserTarget,
    paths: string[],
    onTargetResolved?: (assignment: BrowserUploadAssignment) => void,
    deadline?: number,
    onDispatch?: ActionDispatch,
  ): Effect.fn.Return<BrowserUploadAssignment, BrowserOperationError> {
    if (paths.length === 0 || paths.length > 10)
      return yield* browserFailure(new Error("Upload requires between 1 and 10 files."));
    if (Buffer.byteLength(JSON.stringify(paths)) > MAX_RESULT_BYTES)
      return yield* browserFailure(new Error("Upload path arguments exceed 64 KB."));
    for (const path of paths) {
      const info = yield* browserCall(() => stat(path).catch(() => null));
      if (!info?.isFile())
        return yield* browserFailure(new Error(`Upload file does not exist or is not a regular file: ${path}`));
    }
    return yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        if (target.kind === "point") {
          const { x, y } = yield* this.#resolveTargetEffect(send, target, deadline);
          const assignment = yield* this.#identifyPointUploadEffect(send);
          onTargetResolved?.(assignment);
          const frameSessionIds = this.#pageFrames().map((frame) => frame.sessionId);
          yield* this.#uploadThroughChooserEffect(send, { x, y }, frameSessionIds, paths, deadline, onDispatch);
          return assignment;
        }
        const resolved = yield* this.#resolveElementEffect(send, target, deadline, "upload");
        const assignment = yield* this.#identifyUploadTargetEffect(send, resolved);
        onTargetResolved?.(assignment);
        const isFileInput = yield* this.#callOnNode(
          send,
          resolved.backendNodeId,
          "function() { return this.localName === 'input' && this.type === 'file'; }",
          [],
          resolved.sessionId,
        );
        yield* browserSync(() => assertBeforeDeadline(deadline));
        if (isFileInput !== true) {
          const click = yield* this.#elementPointEffect(send, resolved.backendNodeId, true, resolved.sessionId);
          yield* this.#uploadThroughChooserEffect(send, click, [], paths, deadline, onDispatch);
          return assignment;
        }
        onDispatch?.();
        yield* this.#clearFileInputEffect(send, resolved.backendNodeId, resolved.sessionId);
        yield* send(
          "DOM.setFileInputFiles",
          { backendNodeId: resolved.backendNodeId, files: paths },
          resolved.sessionId,
        );
        return assignment;
      }),
    );
  });

  readonly #uploadThroughChooserEffect = Effect.fn("BrowserCdp.uploadThroughChooser")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    { sessionId, ...point }: { x: number; y: number; sessionId?: string | undefined },
    frameSessionIds: string[],
    paths: string[],
    deadline?: number,
    onDispatch?: ActionDispatch,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const attachOwnSession = Effect.gen(function* () {
      if (sessionId !== undefined) return undefined;
      const info = yield* send("Target.getTargetInfo");
      const targetId = stringValue(recordValue(info.targetInfo)?.targetId);
      const attached = yield* send("Target.attachToTarget", { targetId, flatten: true });
      const ownSessionId = stringValue(attached.sessionId);
      if (!ownSessionId) return yield* browserFailure(new Error("Unable to intercept the file chooser."));
      return ownSessionId;
    });
    this.#agentChoosers += 1;
    yield* Effect.acquireUseRelease(
      attachOwnSession,
      (ownSessionId) =>
        Effect.gen({ self: this }, function* () {
          const clickSessionId = ownSessionId ?? sessionId;
          const chooser = Deferred.makeUnsafe<{ params: DynamicRecord; sessionId: string | undefined } | null>();
          const stopWaitingForChooser = yield* browserSync(() => {
            let stopWaitingForChooser = () => undefined;
            const debuggerClient = this.#contents.debugger;
            const listener = (_event: Electron.Event, method: string, params: unknown, messageSessionId?: string) => {
              if (method !== "Page.fileChooserOpened") return;
              if (messageSessionId !== clickSessionId && !frameSessionIds.includes(messageSessionId ?? "")) return;
              stopWaitingForChooser();
              Deferred.doneUnsafe(
                chooser,
                Effect.succeed({ params: recordValue(params) ?? {}, sessionId: messageSessionId }),
              );
            };
            const timeout = setTimeout(
              () => {
                stopWaitingForChooser();
                Deferred.doneUnsafe(chooser, Effect.succeed(null));
              },
              Math.min(CHOOSER_WAIT_MS, deadline === undefined ? CHOOSER_WAIT_MS : Math.max(0, deadline - Date.now())),
            );
            stopWaitingForChooser = () => {
              clearTimeout(timeout);
              debuggerClient.removeListener("message", listener);
            };
            debuggerClient.on("message", listener);
            return stopWaitingForChooser;
          });
          yield* Effect.gen({ self: this }, function* () {
            yield* send("Page.enable", {}, clickSessionId);
            yield* send("Page.setInterceptFileChooserDialog", { enabled: true }, clickSessionId);
            yield* interceptFileChoosers(send, frameSessionIds);
            yield* browserSync(() => assertBeforeDeadline(deadline));
            onDispatch?.();
            yield* dispatchMouseClick(send, point, "left", 1, 0, sessionId);
            const opened = yield* Deferred.await(chooser);
            if (!opened) {
              return yield* browserFailure(
                new Error("The target was clicked but did not open a file chooser. Take a fresh snapshot."),
              );
            }
            const backendNodeId = numberValue(opened.params.backendNodeId);
            if (!backendNodeId) return yield* browserFailure(new Error("The file chooser has no file input."));
            if (opened.params.mode === "selectSingle" && paths.length > 1)
              return yield* browserFailure(new Error("The file chooser accepts only one file."));
            yield* this.#clearFileInputEffect(send, backendNodeId, opened.sessionId);
            yield* send("DOM.setFileInputFiles", { backendNodeId, files: paths }, opened.sessionId);
          }).pipe(
            Effect.ensuring(
              Effect.gen({ self: this }, function* () {
                stopWaitingForChooser();
                this.#releaseFileChoosers(frameSessionIds.filter((id) => !this.#chooserSessions.has(id)));
                if (ownSessionId) return;
                yield* send("Page.setInterceptFileChooserDialog", { enabled: false }, clickSessionId).pipe(
                  Effect.ignore,
                );
                yield* send("Page.disable", {}, clickSessionId).pipe(Effect.ignore);
              }),
            ),
          );
        }),
      (ownSessionId) =>
        ownSessionId ? send("Target.detachFromTarget", { sessionId: ownSessionId }).pipe(Effect.ignore) : Effect.void,
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.#agentChoosers -= 1;
          if (sessionId !== undefined) this.#chooserSessions.delete(sessionId);
        }),
      ),
    );
  });

  readonly #armFileChooser = Effect.fn("BrowserCdp.armFileChooser")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    report: BrowserFileChooserReport,
  ): Effect.fn.Return<void> {
    this.#chooserReport = report;
    this.#chooserArmedUntil = Date.now() + PERSON_ACTIVATION_MS;
    this.#chooserDisarm ??= setTimeout(() => this.#disarmFileChooser(), PERSON_ACTIVATION_MS);
    const sessionIds = this.#pageTargets(Number.POSITIVE_INFINITY)
      .map((target) => target.sessionId)
      .filter((sessionId) => !this.#chooserSessions.has(sessionId));
    if (sessionIds.length === 0) return;
    for (const sessionId of sessionIds) this.#chooserSessions.add(sessionId);
    if (sessionIds.includes(undefined)) this.#pageEnabled = true;
    yield* interceptFileChoosers(send, sessionIds);
  });

  #disarmFileChooser(): void {
    this.#chooserDisarm = undefined;
    const remaining = this.#agentChoosers > 0 ? CHOOSER_WAIT_MS : this.#chooserArmedUntil - Date.now();
    if (remaining > 0 && !this.#tabClosed()) {
      this.#chooserDisarm = setTimeout(() => this.#disarmFileChooser(), remaining);
      return;
    }
    this.#chooserReport = undefined;
    const sessionIds = [...this.#chooserSessions];
    this.#chooserSessions.clear();
    this.#releaseFileChoosers(sessionIds);
  }

  #releaseFileChoosers(sessionIds: readonly (string | undefined)[]): void {
    if (this.#tabClosed() || !this.#contents.debugger.isAttached()) return;
    for (const sessionId of sessionIds) {
      void this.#contents.debugger
        .sendCommand("Page.setInterceptFileChooserDialog", { enabled: false }, sessionId)
        .catch(() => undefined);
    }
  }

  #fileChooserOpened(params: DynamicRecord, session: string | undefined): void {
    const report = this.#chooserReport;
    const sessionId = session || undefined;
    const backendNodeId = numberValue(params.backendNodeId);
    if (!report || !backendNodeId || this.#agentChoosers > 0 || !this.#chooserSessions.has(sessionId)) return;
    this.#dropFileChooser();
    const id = randomUUID();
    const multiple = params.mode === "selectMultiple";
    const chooser: PersonFileChooser = { id, backendNodeId, sessionId, multiple, report, heldInput: undefined };
    this.#chooser = chooser;
    Effect.runFork(
      this.#leaseEffect(
        (send) =>
          Effect.gen({ self: this }, function* () {
            yield* this.#holdChooserInput(send, chooser);
            return yield* this.#callOnNode(send, backendNodeId, "function() { return this.accept; }", [], sessionId);
          }),
        false,
      ).pipe(
        Effect.catch(() => Effect.succeed("")),
        Effect.flatMap((accept) =>
          Effect.sync(() => {
            if (this.#chooser?.id !== id) return;
            report({
              id,
              multiple,
              accept: isString(accept) && accept.length <= BROWSER_VIEW_FILE_CHOOSER_ACCEPT_MAX ? accept : "",
            });
          }),
        ),
      ),
    );
  }

  readonly #holdChooserInput = Effect.fn("BrowserCdp.holdChooserInput")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    chooser: PersonFileChooser,
  ): Effect.fn.Return<void, BrowserOperationError> {
    chooser.heldInput = yield* this.#resolveObject(send, chooser.backendNodeId, chooser.sessionId, undefined);
    if (this.#chooser !== chooser) this.#releaseChooserInput(chooser);
  });

  #releaseChooserInput(chooser: PersonFileChooser): void {
    const objectId = chooser.heldInput;
    chooser.heldInput = undefined;
    if (!objectId || this.#tabClosed() || !this.#contents.debugger.isAttached()) return;
    void this.#contents.debugger
      .sendCommand("Runtime.releaseObject", { objectId }, chooser.sessionId)
      .catch(() => undefined);
  }

  #dropFileChooser(): void {
    const chooser = this.#chooser;
    if (!chooser) return;
    this.#chooser = undefined;
    this.#releaseChooserInput(chooser);
    chooser.report(null);
  }

  readonly answerFileChooser = Effect.fn("BrowserCdp.answerFileChooser")(function* (
    this: BrowserCdpEngine,
    id: string,
    paths: readonly string[],
  ): Effect.fn.Return<void, BrowserOperationError> {
    const chooser = this.#chooser;
    if (chooser?.id !== id) return yield* browserFailure(new Error(CHOOSER_CLOSED_ERROR));
    this.#chooser = undefined;
    const { backendNodeId, sessionId, multiple } = chooser;
    const assign = this.#leaseEffect(
      (send) =>
        Effect.gen({ self: this }, function* () {
          if (paths.length === 0) {
            yield* this.#callOnNode(
              send,
              backendNodeId,
              "function() { this.dispatchEvent(new Event('cancel', { bubbles: true })); }",
              [],
              sessionId,
            );
            return;
          }
          yield* this.#clearFileInputEffect(send, backendNodeId, sessionId);
          yield* send("DOM.setFileInputFiles", { backendNodeId, files: [...paths] }, sessionId);
        }),
      false,
    );
    const tooMany = browserFailure(new Error("The file chooser accepts only one file."));
    yield* (!multiple && paths.length > 1 ? tooMany : assign).pipe(
      Effect.ensuring(Effect.sync(() => this.#releaseChooserInput(chooser))),
    );
  });

  readonly #clearFileInputEffect = Effect.fn("BrowserCdp.clearFileInput")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    backendNodeId: number,
    sessionId?: string,
  ): Effect.fn.Return<void> {
    yield* this.#callOnNode(
      send,
      backendNodeId,
      "function() { this.files = new DataTransfer().files; }",
      [],
      sessionId,
    ).pipe(Effect.ignore);
  });

  readonly #identifyUploadTargetEffect = Effect.fn("BrowserCdp.identifyUploadTarget")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    resolved: { backendNodeId: number; sessionId?: string | undefined },
  ): Effect.fn.Return<BrowserUploadAssignment, BrowserOperationError> {
    const documentId = yield* this.#callOnNode(
      send,
      resolved.backendNodeId,
      documentIdFunctionDeclaration(),
      [],
      resolved.sessionId,
    );
    if (!isString(documentId)) return yield* browserFailure(new Error("Unable to identify the upload document."));
    this.#uploadDocumentIds.add(documentId);
    return {
      inputId: `${documentId}:${resolved.backendNodeId}`,
      documentId,
    };
  });

  readonly #identifyPointUploadEffect = Effect.fn("BrowserCdp.identifyPointUpload")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
  ): Effect.fn.Return<BrowserUploadAssignment, BrowserOperationError> {
    const contextId = yield* automationContextId(send);
    const result = yield* send("Runtime.evaluate", {
      expression: `(${documentIdFunctionDeclaration()}).call(document)`,
      contextId,
      returnByValue: true,
    });
    const documentId = recordValue(result.result)?.value;
    if (!isString(documentId)) return yield* browserFailure(new Error("Unable to identify the upload document."));
    this.#uploadDocumentIds.add(documentId);
    return { inputId: `${documentId}:point`, documentId };
  });

  readonly documentIds = Effect.fn("BrowserCdp.documentIds")(function* (
    this: BrowserCdpEngine,
  ): Effect.fn.Return<Set<string>, BrowserOperationError> {
    return yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const ids = new Set<string>();
        let complete = true;
        const scanWorld = Effect.fn(function* (capture: SnapshotTarget, uploadIds: string[], contextId: number) {
          const result = yield* send(
            "Runtime.evaluate",
            {
              expression: documentIdsExpression(uploadIds),
              contextId,
              returnByValue: true,
            },
            capture.sessionId,
          );
          const exception = recordValue(result.exceptionDetails);
          if (exception) return yield* browserFailure(new Error(exceptionDescription(exception)));
          const payload = recordValue(recordValue(result.result)?.value);
          const values = payload?.ids;
          if (!Array.isArray(values) || !isBoolean(payload?.complete))
            return yield* browserFailure(new Error("Browser documents returned invalid identities."));
          if (!payload.complete) complete = false;
          for (const value of values) {
            if (isString(value)) ids.add(value);
          }
        });
        const scan = Effect.fn(function* (capture: SnapshotTarget, uploadIds: string[]) {
          yield* scanWorld(capture, uploadIds, yield* automationContextId(send, capture.sessionId));
          if (ids.size === uploadIds.length) return;
          for (const frameId of yield* childFrameIds(send, capture.sessionId)) {
            yield* frameAutomationContextId(send, frameId, capture.sessionId).pipe(
              Effect.flatMap((contextId) => scanWorld(capture, uploadIds, contextId)),
              Effect.catch(() =>
                Effect.sync(() => {
                  complete = false;
                }),
              ),
            );
          }
        });
        const uploadIds = [...this.#uploadDocumentIds];
        for (const capture of this.#pageTargets(Number.POSITIVE_INFINITY)) {
          if (ids.size === uploadIds.length) break;
          yield* scan(capture, uploadIds);
        }
        if (ids.size < uploadIds.length) {
          const scans = yield* Effect.forEach(
            this.#nestedFrames(),
            (frame) => readNestedFrame(scan(frame, uploadIds)),
            { concurrency: "unbounded" },
          );
          if (scans.some(Option.isNone)) complete = false;
        }
        if (!complete) return new Set(this.#uploadDocumentIds);
        for (const documentId of this.#uploadDocumentIds) {
          if (!ids.has(documentId)) this.#uploadDocumentIds.delete(documentId);
        }
        return ids;
      }),
    );
  });

  hasUploadDocuments(): boolean {
    return this.#uploadDocumentIds.size > 0;
  }

  get referenceFloor(): number | null {
    return this.#lastSnapshot ? this.#referenceFloor : null;
  }

  #inReferenceChain(revision: number): boolean {
    const last = this.#lastSnapshot;
    return last !== null && revision >= this.#referenceFloor && revision <= last.revision;
  }

  #referenceTarget(ref: string, scope: "any" | "main" = "any"): TargetRecord | undefined {
    const separator = ref.indexOf(":");
    const last = this.#lastSnapshot;
    const revision = Number(ref.slice(0, separator));
    if (separator < 0 || !last || !this.#inReferenceChain(revision)) return undefined;
    const record = this.#targets.get(`${last.revision}${ref.slice(separator)}`);
    if (!record || revision < (record.unchangedSince ?? last.revision)) return undefined;
    if (scope === "main" && record.targetId) return undefined;
    return record;
  }

  isCurrentReference(ref: string): boolean {
    return this.#referenceTarget(ref) !== undefined;
  }

  invalidateReferences(): void {
    this.#targets.clear();
    this.#lastSnapshot = null;
  }

  scrubText(value: string): string {
    return this.#cardScrub.text(value);
  }

  fileNameHoldsSecret(name: string): boolean {
    return this.#cardScrub.fileNameHoldsSecret(name);
  }

  forContents(contents: WebContents): BrowserCdpEngine {
    return new BrowserCdpEngine(contents, this.#cardScrub, this.#pageRequests);
  }

  #namesCardValue(...values: Array<string | undefined>): boolean {
    return values.some((value) => value !== undefined && this.#cardScrub.reveals(value));
  }

  watchDialogs(owner: BrowserDialogOwner): { opened: Effect.Effect<BrowserDialog>; end: () => void } {
    const watch: DialogWatch = { owner, opened: Deferred.makeUnsafe<BrowserDialog>() };
    this.#dialogWatches.add(watch);
    return {
      opened: Deferred.await(watch.opened),
      end: () => {
        if (!this.#dialogWatches.delete(watch)) return;
        this.#signalDialogChange();
        this.#releaseIdleDebugger();
      },
    };
  }

  readonly observeDialogs = Effect.fn("BrowserCdp.observeDialogs")(function* (this: BrowserCdpEngine) {
    yield* this.#leaseEffect(() => Effect.void, false);
  });

  get dialog(): BrowserDialog | undefined {
    if (!this.#dialog) return undefined;
    const { owner: _owner, ...dialog } = this.#dialog;
    return dialog;
  }

  dialogOwnedBy(owner: BrowserDialogOwner): boolean {
    const dialog = this.#dialog;
    return dialog?.agent === true && dialog.owner?.threadId === owner.threadId && dialog.owner.turnId === owner.turnId;
  }

  readonly nextDialog = Effect.fn("BrowserCdp.nextDialog")(function* (
    this: BrowserCdpEngine,
  ): Effect.fn.Return<BrowserDialog | undefined> {
    while (true) {
      const dialog = this.dialog;
      if (dialog || this.#dialogWatches.size === 0) return dialog;
      yield* Deferred.await(this.#dialogChanged);
    }
  });

  readonly answerDialog = Effect.fn("BrowserCdp.answerDialog")(function* (
    this: BrowserCdpEngine,
    id: string,
    accept: boolean,
    owner: BrowserDialogOwner,
  ): Effect.fn.Return<void, BrowserOperationError> {
    if (this.#dialog?.id !== id) return yield* browserFailure(new Error(DIALOG_CLOSED_ERROR));
    if (!this.dialogOwnedBy(owner)) return yield* browserFailure(new Error(DIALOG_FOR_PERSON_ERROR));
    yield* this.#sendDialogAnswer(id, accept);
  });

  readonly answerPersonDialog = Effect.fn("BrowserCdp.answerPersonDialog")(function* (
    this: BrowserCdpEngine,
    id: string,
    accept: boolean,
  ): Effect.fn.Return<void, BrowserOperationError> {
    if (this.#dialog?.id !== id) return yield* browserFailure(new Error(DIALOG_CLOSED_ERROR));
    yield* this.#sendDialogAnswer(id, accept);
  });

  onDialogChange(listener: () => void): () => void {
    this.#dialogListeners.add(listener);
    return () => this.#dialogListeners.delete(listener);
  }

  readonly #sendDialogAnswer = Effect.fn("BrowserCdp.sendDialogAnswer")(function* (
    this: BrowserCdpEngine,
    id: string,
    accept: boolean,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const answered = yield* browserCall(() =>
      this.#contents.debugger.sendCommand("Page.handleJavaScriptDialog", { accept }).then(() => {
        this.#contents.emit(CANCEL_DIALOGS_EVENT);
      }),
    ).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    );
    if (this.#dialog?.id === id) {
      this.#dialog = undefined;
      this.#signalDialogChange();
    }
    if (!answered) return yield* browserFailure(new Error(DIALOG_CLOSED_ERROR));
  });

  handOffDialogs(threadId?: string, turnId?: string): void {
    const matches = (owner: BrowserDialogOwner) =>
      (threadId === undefined || owner.threadId === threadId) && (turnId === undefined || owner.turnId === turnId);
    let changed = false;
    for (const watch of this.#dialogWatches)
      if (matches(watch.owner)) changed = this.#dialogWatches.delete(watch) || changed;
    if (this.#dialog?.owner && matches(this.#dialog.owner)) {
      this.#dialog = { ...this.#dialog, agent: false, owner: undefined };
      changed = true;
    }
    if (!changed) return;
    this.#signalDialogChange();
    this.#releaseIdleDebugger();
  }

  acceptPageAlerts(accepts: (message: string) => boolean): void {
    this.#acceptsPageAlert = accepts;
  }

  closeUnansweredSignInDialogs(wait: SignInDialogWait): () => void {
    this.#signInDialogWait = wait;
    return () => {
      if (this.#signInDialogWait !== wait) return;
      this.#signInDialogWait = undefined;
      this.#releaseIdleDebugger();
    };
  }

  readonly #closeUnansweredSignInDialog = Effect.fn("BrowserCdp.closeUnansweredSignInDialog")(function* (
    this: BrowserCdpEngine,
    dialog: BrowserDialog,
    wait: SignInDialogWait,
  ) {
    yield* Effect.sleep(SIGN_IN_DIALOG_ANSWER_MS);
    if (this.#dialog?.id !== dialog.id || !wait.stillBlocked()) return;
    yield* this.#sendDialogAnswer(dialog.id, dialog.type === "alert");
    wait.closed(dialog);
  });

  #dialogMessage(text: unknown): string {
    return redactText(this.#cardScrub.text(stringValue(text))).slice(0, DIALOG_MESSAGE_LIMIT);
  }

  #notePersonInput(): void {
    if (this.#activeLeases === 0) this.#personInputAt = Date.now();
  }

  takeSentMousePress(): boolean {
    const [press] = this.#sentMousePresses;
    return press !== undefined && this.#sentMousePresses.delete(press);
  }

  takeSentKeyPress(): boolean {
    const [press] = this.#sentKeyPresses;
    return press !== undefined && this.#sentKeyPresses.delete(press);
  }

  notePersonViewInput(): void {
    this.#personInputAt = Date.now();
  }

  #acceptedPageAlert(info: unknown, reply: unknown): boolean {
    if (!this.#acceptsPageAlert || this.#dialogsReleased || this.#dialogWatches.size > 0 || this.#dialog?.agent)
      return false;
    if (Date.now() - this.#personInputAt < PERSON_ACTIVATION_MS) return false;
    if (!isDynamicRecord(info) || info.dialogType !== "alert" || typeof reply !== "function") return false;
    if (!this.#acceptsPageAlert(this.#dialogMessage(info.messageText))) return false;
    reply(true, "");
    return true;
  }

  releaseDialogs(): void {
    this.#dialogsReleased = true;
    this.#dialogWatches.clear();
    this.#signalDialogChange();
    if (this.#dialog) this.#detachOwnedDebugger();
  }

  #dialogOpened(params: DynamicRecord): void {
    const type = stringValue(params.type);
    if (type !== "alert" && type !== "confirm") return;
    if (this.#dialogsReleased) {
      this.#dialogBoxPending = true;
      this.#detachOwnedDebugger();
      return;
    }
    const watch = [...this.#dialogWatches].at(-1);
    const agent = watch !== undefined && this.#ownsDebugger && this.#contents.listenerCount(CANCEL_DIALOGS_EVENT) > 0;
    const dialog: BrowserDialog = {
      id: randomUUID(),
      type,
      message: this.#dialogMessage(params.message),
      agent,
    };
    this.#dialog = { ...dialog, owner: agent ? watch.owner : undefined };
    this.#dialogBoxPending = true;
    for (const current of this.#dialogWatches) Deferred.doneUnsafe(current.opened, Effect.succeed(dialog));
    this.#signalDialogChange();
    if (this.#signInDialogWait)
      Effect.runFork(
        this.#closeUnansweredSignInDialog(dialog, this.#signInDialogWait).pipe(
          Effect.ignore,
          Effect.forkIn(this.#scope),
        ),
      );
  }

  #dialogClosed(): void {
    if (!this.#dialog) return;
    this.#dialog = undefined;
    this.#signalDialogChange();
    this.#releaseIdleDebugger();
  }

  #releaseIdleDebugger(): void {
    if (!this.#debuggerIdle() || this.#idleDetach) return;
    this.#idleDetach = setImmediate(() => {
      this.#idleDetach = undefined;
      if (this.#debuggerIdle()) this.#detachOwnedDebugger();
    });
  }

  #debuggerIdle(): boolean {
    return (
      this.#activeLeases === 0 &&
      !this.#retainDebugger &&
      !this.#location &&
      !this.#dialog &&
      this.#dialogWatches.size === 0 &&
      !this.#signInDialogWait
    );
  }

  #signalDialogChange(): void {
    const changed = this.#dialogChanged;
    this.#dialogChanged = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(changed, Effect.void);
    for (const listener of [...this.#dialogListeners]) listener();
  }

  cancelPendingCommands(): boolean {
    if (!this.#ownsDebugger || this.#dialog) return false;
    this.#cancellations += 1;
    this.#detachOwnedDebugger();
    return true;
  }

  readonly pageAnswers = Effect.fn("BrowserCdp.pageAnswers")(function* (
    this: BrowserCdpEngine,
  ): Effect.fn.Return<boolean, BrowserOperationError> {
    if (this.#disposed || this.#closing || this.#frozen || this.#dialog) return true;
    if (this.#contents.isDestroyed() || this.#contents.isCrashed()) return true;
    const pageDebugger = this.#contents.debugger;
    this.#activeLeases += 1;
    return yield* Effect.gen({ self: this }, function* () {
      while (!this.#contents.isDestroyed()) {
        if (!pageDebugger.isAttached()) {
          yield* browserSync(() => pageDebugger.attach("1.3"));
          this.#ownsDebugger = true;
          this.#clearEmulationState();
        }
        const reply = yield* Effect.exit(
          browserCall(() => pageDebugger.sendCommand("Runtime.evaluate", { expression: "0" })),
        );
        if (Exit.isSuccess(reply)) return;
        yield* Effect.sleep(PAGE_ANSWER_RETRY_MS);
      }
    }).pipe(
      Effect.timeoutOption(PAGE_ANSWER_WAIT_MS),
      Effect.map(Option.isSome),
      Effect.ensuring(
        Effect.sync(() => {
          this.#activeLeases -= 1;
          this.#releaseIdleDebugger();
        }),
      ),
    );
  });

  readonly setIdleFocus = Effect.fn("BrowserCdp.setIdleFocus")(function* (
    this: BrowserCdpEngine,
    enabled: boolean,
  ): Effect.fn.Return<void, BrowserOperationError> {
    this.#idleFocusOff = !enabled;
    if (!this.#mayEmulateIdleFocus() || this.#appliedFocusEmulation === enabled) return;
    const generation = ++this.#focusEmulationGeneration;
    this.#appliedFocusEmulation = null;
    yield* browserCall(() => this.#contents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled }));
    if (this.#focusEmulationGeneration === generation) this.#appliedFocusEmulation = enabled;
  });

  get hasActiveScreencast(): boolean {
    return this.#screencastViews.size > 0;
  }

  get frozen(): boolean {
    return this.#frozen;
  }

  readonly setFrozen = Effect.fn("BrowserCdp.setFrozen")(function* (
    this: BrowserCdpEngine,
    frozen: boolean,
  ): Effect.fn.Return<void, BrowserOperationError> {
    if ((!frozen && !this.#frozen) || this.#disposed || this.#closing || this.#contents.isDestroyed()) return;
    this.#frozen = frozen;
    if (!this.#contents.debugger.isAttached()) {
      yield* browserSync(() => this.#contents.debugger.attach("1.3"));
      this.#ownsDebugger = true;
      this.#clearEmulationState();
    }
    yield* browserCall(() =>
      this.#contents.debugger.sendCommand("Page.setWebLifecycleState", { state: frozen ? "frozen" : "active" }),
    ).pipe(Effect.ensuring(Effect.sync(() => this.#releaseIdleDebugger())));
  });

  readonly setLocation = Effect.fn("BrowserCdp.setLocation")(function* (
    this: BrowserCdpEngine,
    location: BrowserLocation | null,
  ): Effect.fn.Return<void, BrowserOperationError> {
    if (location) {
      const previous = this.#location;
      this.#location = location;
      this.#locationApplied = false;
      yield* this.#leaseEffect(() => Effect.void, false).pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            this.#location = previous;
            this.#locationApplied = false;
          }),
        ),
      );
      return;
    }
    if (!this.#location) return;
    this.#location = null;
    this.#locationApplied = false;
    if (!this.#disposed && !this.#closing && !this.#contents.isDestroyed() && this.#contents.debugger.isAttached())
      yield* browserCall(() => this.#contents.debugger.sendCommand("Emulation.clearGeolocationOverride")).pipe(
        Effect.ignore,
      );
    this.#releaseIdleDebugger();
  });

  readonly setEnvironment = Effect.fn("BrowserCdp.setEnvironment")(function* (
    this: BrowserCdpEngine,
    environment: BrowserTabEnvironment,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const previousEnvironment = this.#environment;
    const previousRetainDebugger = this.#retainDebugger;
    this.#retainDebugger = true;
    yield* Effect.gen({ self: this }, function* () {
      yield* this.#leaseEffect(
        (send) =>
          Effect.gen({ self: this }, function* () {
            yield* this.#applyEnvironmentEffect(send, this.#appliedEnvironment(environment) ?? environment).pipe(
              Effect.tapError(() =>
                Effect.gen({ self: this }, function* () {
                  const previous = this.#appliedEnvironment(previousEnvironment);
                  if (previous) yield* this.#applyEnvironmentEffect(send, previous);
                  else yield* this.#clearEnvironmentEffect(send);
                }),
              ),
            );
          }),
        false,
      );
      this.#environment = environment;
    }).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          this.#retainDebugger = previousRetainDebugger;
          this.#releaseIdleDebugger();
        }),
      ),
    );
  });

  readonly screenshot = Effect.fn("BrowserCdp.screenshot")(function* (
    this: BrowserCdpEngine,
    target?: BrowserTarget,
    deadline?: number,
    cssPixels = false,
  ): Effect.fn.Return<NativeImage, BrowserOperationError> {
    return yield* this.#leaseEffect((send) =>
      retryUndrawnView(
        Effect.gen({ self: this }, function* () {
          const clip = target ? yield* this.#elementClipEffect(send, target, deadline) : undefined;
          return yield* this.#captureEffect(send, clip, cssPixels);
        }),
      ),
    );
  });

  readonly captchaScreenshot = Effect.fn("BrowserCdp.captchaScreenshot")(function* (
    this: BrowserCdpEngine,
    secrets: readonly string[],
  ): Effect.fn.Return<{ image: NativeImage; area: CaptchaArea } | null, BrowserOperationError> {
    return yield* this.#leaseEffect((send) =>
      retryUndrawnView(
        Effect.gen({ self: this }, function* () {
          const area = yield* findCaptchaArea(send, secrets);
          if (!area) return null;
          const zoom = this.#contents.getZoomFactor();
          const clip = {
            x: Math.ceil(area.x * zoom),
            y: Math.ceil(area.y * zoom),
            width: Math.floor(area.width * zoom),
            height: Math.floor(area.height * zoom),
          };
          const image = yield* this.#captureEffect(send, clip, true);
          return sameCaptchaArea(area, yield* findCaptchaArea(send, secrets)) ? { image, area } : null;
        }),
      ),
    );
  });

  readonly #captureEffect = Effect.fn("BrowserCdp.capture")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    clip: Electron.Rectangle | undefined,
    cssPixels: boolean,
  ): Effect.fn.Return<NativeImage, BrowserOperationError> {
    const environment = this.#appliedEnvironment(this.#environment);
    const fill = !environment || environment.viewport.mode === "fill";
    let cssSize: { width: number; height: number } | undefined;
    if (fill || (cssPixels && !clip)) {
      const contextId = yield* automationContextId(send);
      const result = yield* send("Runtime.evaluate", {
        expression: "({ width: innerWidth, height: innerHeight, scale: devicePixelRatio })",
        contextId,
        returnByValue: true,
      });
      const viewport = recordValue(recordValue(result.result)?.value);
      cssSize = { width: numberValue(viewport?.width), height: numberValue(viewport?.height) };
      if (fill) {
        this.#deviceMetricsGeneration += 1;
        this.#appliedDeviceMetrics = null;
        yield* send("Emulation.setDeviceMetricsOverride", {
          ...cssSize,
          deviceScaleFactor: numberValue(viewport?.scale),
          mobile: false,
        });
      }
    }
    if (clip) {
      const zoom = this.#contents.getZoomFactor();
      cssSize = { width: Math.round(clip.width / zoom), height: Math.round(clip.height / zoom) };
    }
    return yield* Effect.gen({ self: this }, function* () {
      yield* this.#waitForPageScale(send);
      let image = this.#tabRecording
        ? yield* this.#recordingCaptureEffect(send, clip)
        : yield* browserCall(() => this.#contents.capturePage(clip ?? this.#fittedArea()));
      if (!cssPixels || !cssSize || cssSize.width < 1 || cssSize.height < 1) return image;
      const viewport = cssSize;
      if (environment && !fill && !clip && !this.#tabRecording && !sameShape(image.getSize(), viewport)) {
        const probe = yield* browserCall(() =>
          this.#contents.capturePage({ x: 0, y: 0, width: SCALE_PROBE_SIZE, height: SCALE_PROBE_SIZE }),
        );
        const pixelsPerCss =
          (Math.max(SCALE_PROBE_SIZE, probe.getSize().width) / SCALE_PROBE_SIZE) * this.#contents.getZoomFactor();
        const inCss = (capture: NativeImage) => ({
          width: Math.round(capture.getSize().width / pixelsPerCss),
          height: Math.round(capture.getSize().height / pixelsPerCss),
        });
        if (!fitsInside(inCss(image), viewport, 1)) {
          this.#deviceMetricsGeneration += 1;
          this.#appliedDeviceMetrics = null;
          this.#emulatedMediaGeneration += 1;
          this.#appliedEmulatedMedia = null;
          const current = this.#appliedEnvironment(this.#environment);
          yield* current ? this.#applyEnvironmentEffect(send, current) : this.#clearEnvironmentEffect(send);
          image = yield* browserCall(() => this.#contents.capturePage());
        }
        if (!sameShape(image.getSize(), viewport)) {
          const cut = inCss(image);
          if (!fitsInside(cut, viewport, 1)) {
            return yield* browserFailure(new Error(sourceText("error.backend.browserScreenshotViewportCut")));
          }
          return cut.width === image.getSize().width ? image : image.resize({ ...cut, quality: "good" });
        }
      }
      const size = image.getSize();
      if (size.width < 1 || size.height < 1 || fitsInside(size, viewport)) return image;
      return image.resize({ ...fitWithin(size, viewport), quality: "good" });
    }).pipe(
      Effect.ensuring(
        Effect.gen({ self: this }, function* () {
          if (fill) {
            const generation = ++this.#deviceMetricsGeneration;
            this.#appliedDeviceMetrics = null;
            yield* send("Emulation.clearDeviceMetricsOverride");
            if (this.#deviceMetricsGeneration === generation) this.#appliedDeviceMetrics = "clear";
          }
        }).pipe(Effect.orDie),
      ),
    );
  });

  readonly #recordingCaptureEffect = Effect.fn("BrowserCdp.recordingCapture")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    clip: Electron.Rectangle | undefined,
  ): Effect.fn.Return<NativeImage, BrowserOperationError> {
    const contextId = yield* automationContextId(send);
    const result = yield* send("Runtime.evaluate", {
      expression: "({ width: innerWidth, height: innerHeight })",
      contextId,
      returnByValue: true,
    });
    const viewport = recordValue(recordValue(result.result)?.value);
    const cssWidth = numberValue(viewport?.width);
    const maxScale = this.#contents.getZoomFactor() * RECORDED_PAGE_MAX_SCALE;
    const surface = yield* browserCall(() =>
      this.#contents.capturePage({
        x: 0,
        y: 0,
        width: Math.ceil(cssWidth * maxScale),
        height: Math.ceil(numberValue(viewport?.height) * maxScale),
      }),
    );
    const image = scaledPart(surface, this.pageScale);
    if (!clip) return image;
    const size = image.getSize();
    if (cssWidth < 1 || size.width < 1 || size.height < 1) return image;
    const scale = size.width / cssWidth / this.#contents.getZoomFactor();
    const x = Math.min(size.width - 1, Math.max(0, Math.floor(clip.x * scale)));
    const y = Math.min(size.height - 1, Math.max(0, Math.floor(clip.y * scale)));
    return image.crop({
      x,
      y,
      width: Math.max(1, Math.min(size.width - x, Math.ceil(clip.width * scale))),
      height: Math.max(1, Math.min(size.height - y, Math.ceil(clip.height * scale))),
    });
  });

  readonly #showScreencastFrame = (
    _event: unknown,
    method: string,
    params?: DynamicRecord | unknown,
    sessionId?: string,
  ): void => {
    if (method !== "Page.screencastFrame" || !isDynamicRecord(params)) return;
    const metadata = recordValue(params.metadata);
    const data = stringValue(params.data);
    const frameSessionId = numberValue(params.sessionId);
    const ack = () => {
      if (this.#contents.isDestroyed() || this.#screencastViews.size === 0) return;
      void this.#contents.debugger
        .sendCommand("Page.screencastFrameAck", { sessionId: frameSessionId }, sessionId || undefined)
        .catch(() => undefined);
    };
    this.#screencastAckPacer.schedule(ack);
    if (!data) return;
    const picture: ScreencastPicture = {
      image: Buffer.from(data, "base64"),
      width: Math.max(1, Math.round(numberValue(metadata?.deviceWidth))),
      height: Math.max(1, Math.round(numberValue(metadata?.deviceHeight))),
    };
    for (const view of [...this.#screencastViews]) view.show(picture);
    this.#screencastPage = { width: picture.width, height: picture.height };
    this.#refitToPage();
  };

  #refitToPage(): void {
    const limits = limitsForEveryView(this.#screencastViews, this.#screencastPage);
    if (!limits || !this.#screencastLimits || sameLimits(limits, this.#screencastLimits)) return;
    const [view] = this.#screencastViews;
    view?.refit();
  }

  #clearScreencastAcks(): void {
    this.#screencastAckPacer.clear();
  }

  #addScreencastView(view: ScreencastView): void {
    if (this.#screencastViews.size === 0) this.#contents.debugger.on("message", this.#showScreencastFrame);
    this.#screencastViews.add(view);
  }

  #removeScreencastView(view: ScreencastView): void {
    this.#screencastViews.delete(view);
    if (this.#screencastViews.size === 0) {
      this.#contents.debugger.off("message", this.#showScreencastFrame);
      this.#clearScreencastAcks();
      this.#screencastPage = null;
    }
  }

  readonly #restartScreencast = Effect.fn("BrowserCdp.restartScreencast")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
  ): Effect.fn.Return<void, BrowserOperationError> {
    this.#screencastLimits = undefined;
    this.#clearScreencastAcks();
    yield* send("Page.stopScreencast");
    const limits = limitsForEveryView(this.#screencastViews, this.#screencastPage);
    if (!limits) return;
    yield* send("Page.startScreencast", { format: "jpeg", ...limits, everyNthFrame: 1 });
    this.#screencastLimits = limits;
    this.#refitToPage();
  });

  #joinScreencast(send: SendCommand): Effect.Effect<void, BrowserOperationError> {
    const viewport = this.#appliedEnvironment(this.#environment)?.viewport;
    if (viewport?.mode === "custom") this.#screencastPage ??= { width: viewport.width, height: viewport.height };
    return this.#screencastChange.withPermits(1)(this.#restartScreencast(send));
  }

  #refitScreencast(send: SendCommand): Effect.Effect<void> {
    return this.#screencastChange
      .withPermits(1)(
        Effect.suspend(() => {
          const limits = limitsForEveryView(this.#screencastViews, this.#screencastPage);
          const keeps = limits && this.#screencastLimits && sameLimits(limits, this.#screencastLimits);
          return keeps ? Effect.void : this.#restartScreencast(send);
        }),
      )
      .pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            for (const view of [...this.#screencastViews]) view.rejoin();
          }),
        ),
      );
  }

  readonly startScreencast = Effect.fn("BrowserCdp.startScreencast")(function* (
    this: BrowserCdpEngine,
    options: BrowserScreencastOptions,
    onFrame: (frame: BrowserScreencastFrame) => void,
    onEnded?: (error: unknown) => void,
  ): Effect.fn.Return<() => Effect.Effect<void>, BrowserOperationError> {
    let live = false;
    let stopRequested = false;
    const stopped = Deferred.makeUnsafe<void>();
    const stop = () => {
      stopRequested = true;
      Deferred.doneUnsafe(stopped, Effect.void);
    };
    const ready = Deferred.makeUnsafe<void, BrowserOperationError>();
    const started = () => Deferred.doneUnsafe(ready, Effect.void);
    const viewport = options.viewport ? { ...options.viewport } : null;
    if (viewport) this.#viewViewports.push(viewport);
    let viewportHeld = viewport !== null;
    const releaseViewport = () => {
      if (!viewportHeld || !viewport) return false;
      viewportHeld = false;
      this.#viewViewports.splice(this.#viewViewports.indexOf(viewport), 1);
      return true;
    };
    this.#liveViews += 1;
    let countsAsLiveView = true;
    const releaseLiveView = () => {
      if (!countsAsLiveView) return false;
      countsAsLiveView = false;
      this.#liveViews -= 1;
      return this.pageScale !== 1;
    };
    let watchesDialogs = options.watchDialogs === true;
    if (watchesDialogs) this.#viewDialogWatches += 1;
    const releaseDialogWatch = () => {
      if (!watchesDialogs) return;
      watchesDialogs = false;
      this.#viewDialogWatches -= 1;
    };
    let sequence = 0;
    const view: ScreencastView = {
      options,
      show: ({ image, width, height }) => {
        sequence += 1;
        onFrame({ image, width, height, sequence });
      },
      rejoin: () => {},
      refit: () => {},
    };
    const running = yield* Effect.forkIn(
      Effect.gen({ self: this }, function* () {
        while (!stopRequested) {
          const detached = Deferred.makeUnsafe<void>();
          const onDetach = () => {
            Deferred.doneUnsafe(detached, Effect.void);
          };
          view.rejoin = onDetach;
          let joined = false;
          const cancellationsAtStart = this.#cancellations;
          const cancelledByAction = () =>
            live && !stopRequested && !this.#tabClosed() && this.#cancellations !== cancellationsAtStart;
          yield* this.#leaseEffect(
            (send) =>
              Effect.gen({ self: this }, function* () {
                this.#contents.debugger.on("detach", onDetach);
                view.refit = () => {
                  Effect.runFork(this.#refitScreencast(send).pipe(Effect.forkIn(this.#scope)));
                };
                this.#addScreencastView(view);
                yield* Effect.gen({ self: this }, function* () {
                  yield* this.#joinScreencast(send);
                  joined = true;
                  live = true;
                  started();
                  const ended = Effect.raceFirst(Deferred.await(stopped), Deferred.await(detached));
                  const onPageCopy = options.onPageCopy;
                  yield* onPageCopy ? Effect.raceFirst(ended, pageCopies(send, onPageCopy)) : ended;
                }).pipe(
                  Effect.ensuring(
                    Effect.gen({ self: this }, function* () {
                      this.#contents.debugger.off("detach", onDetach);
                      this.#removeScreencastView(view);
                      if (joined && !stopRequested) return;
                      yield* this.#refitScreencast(send);
                      if (!stopRequested) return;
                      const viewportReleased = releaseViewport();
                      if (!releaseLiveView() && !viewportReleased) return;
                      const environment = this.#appliedEnvironment(this.#environment);
                      yield* (
                        environment
                          ? this.#applyEnvironmentEffect(send, environment)
                          : this.#clearEnvironmentEffect(send)
                      ).pipe(Effect.ignore);
                    }),
                  ),
                );
              }),
            false,
          ).pipe(Effect.catch((error) => (cancelledByAction() ? Effect.void : Effect.fail(error))));
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            releaseViewport();
            releaseLiveView();
            releaseDialogWatch();
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!live) Deferred.doneUnsafe(ready, Effect.fail(error));
            else if (!stopRequested) onEnded?.(error.cause);
          }),
        ),
      ),
      this.#scope,
      { startImmediately: true },
    );
    running.addObserver(() => {
      if (!live) Deferred.doneUnsafe(ready, Effect.fail(browserFailure(new Error("Browser tab was closed."))));
    });

    yield* Deferred.await(ready).pipe(
      Effect.onInterrupt(() =>
        Effect.gen(function* () {
          stop();
          yield* Fiber.interrupt(running);
        }),
      ),
    );
    return () =>
      Effect.gen(function* () {
        stop();
        yield* Fiber.await(running);
      });
  });

  readonly dispatchViewportInput = Effect.fn("BrowserCdp.dispatchViewportInput")(function* (
    this: BrowserCdpEngine,
    input: BrowserViewportInput,
    onFileChooser?: BrowserFileChooserReport,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const chooserReport = opensFileChooser(input) ? onFileChooser : undefined;
    yield* this.#leaseEffect(
      (send) =>
        Effect.gen({ self: this }, function* () {
          if (chooserReport) yield* this.#armFileChooser(send, chooserReport);
          if (input.type === "paste") {
            const world = yield* this.#focusedWorld(send);
            const result = yield* send(
              "Runtime.evaluate",
              {
                expression: `(${PASTE_EVENT_SCRIPT})(${JSON.stringify(input.text)})`,
                contextId: world.contextId,
                returnByValue: true,
              },
              world.sessionId,
            );
            if (recordValue(result.result)?.value !== false) yield* send("Input.insertText", { text: input.text });
            return;
          }
          if (input.type === "cut") {
            const world = yield* this.#focusedWorld(send);
            yield* send(
              "Runtime.evaluate",
              {
                expression: `(${CUT_SCRIPT})(${JSON.stringify(input.text)})`,
                contextId: world.contextId,
                returnByValue: true,
              },
              world.sessionId,
            );
            return;
          }
          if (input.type === "key") {
            if (input.action === "char") {
              yield* send("Input.dispatchKeyEvent", {
                type: "char",
                modifiers: input.modifiers,
                key: input.key,
                code: input.code,
                text: input.text,
              });
              return;
            }
            const { text, ...keyCodes } = namedKey(input.key);
            const unmodified = (input.modifiers & ~SHIFT_MODIFIER) === 0;
            const character = input.action === "down" && unmodified ? text : undefined;
            const printableCode =
              (unmodified || input.action === "up") && keyCodes.windowsVirtualKeyCode === undefined
                ? printableKeyCode(input.key, input.code)
                : undefined;
            const selectAll =
              input.action === "down" &&
              shortcutLetter(input.key, input.code) === "a" &&
              (input.modifiers & COMMAND_MODIFIERS) !== 0 &&
              (input.modifiers & ~COMMAND_MODIFIERS) === 0;
            yield* send("Input.dispatchKeyEvent", {
              type: input.action === "up" ? "keyUp" : character === undefined ? "rawKeyDown" : "keyDown",
              modifiers: input.modifiers,
              key: input.key,
              code: input.code,
              ...keyCodes,
              ...(printableCode === undefined ? {} : { windowsVirtualKeyCode: printableCode }),
              ...(character === undefined ? {} : { text: character, unmodifiedText: character }),
              ...(selectAll ? { commands: ["selectAll"] } : {}),
            });
            return;
          }
          if (input.action === "wheel") {
            yield* send("Input.dispatchMouseEvent", {
              type: "mouseWheel",
              x: input.x,
              y: input.y,
              deltaX: input.deltaX,
              deltaY: input.deltaY,
              modifiers: input.modifiers,
            });
            return;
          }
          const held = this.#viewButton;
          this.#pointer = { point: { x: input.x, y: input.y }, sessionId: undefined };
          if (input.action === "down") this.#viewButton = input.button;
          if (input.action === "up") this.#viewButton = null;
          if (input.action === "down") this.#viewPress = { x: input.x, y: input.y };
          yield* send("Input.dispatchMouseEvent", {
            type: input.action === "move" ? "mouseMoved" : input.action === "down" ? "mousePressed" : "mouseReleased",
            x: input.x,
            y: input.y,
            button: input.action === "move" ? (held ?? "none") : input.button,
            buttons:
              input.action === "down"
                ? buttonMask(input.button)
                : input.action === "move" && held
                  ? buttonMask(held)
                  : 0,
            clickCount: input.action === "move" ? 0 : input.clickCount,
            modifiers: input.modifiers,
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                this.#viewPress = null;
              }),
            ),
          );
        }),
      input.type === "paste" || input.type === "cut" || chooserReport !== undefined,
    );
  });

  viewPress(): PointerPoint | null {
    return this.#viewPress;
  }

  readonly viewportSelectionText = Effect.fn("BrowserCdp.viewportSelectionText")(function* (
    this: BrowserCdpEngine,
    max: number,
  ): Effect.fn.Return<string | null, BrowserOperationError> {
    return yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const world = yield* this.#focusedWorld(send);
        const result = yield* send(
          "Runtime.evaluate",
          { expression: `(${SELECTION_TEXT_SCRIPT})(${max})`, contextId: world.contextId, returnByValue: true },
          world.sessionId,
        );
        const value = recordValue(result.result)?.value;
        return value === null ? null : stringValue(value);
      }),
    );
  });

  readonly clickTargetAt = Effect.fn("BrowserCdp.clickTargetAt")(function* (
    this: BrowserCdpEngine,
    x: number,
    y: number,
    inPage: boolean,
  ) {
    const read = this.#leaseEffect((send) =>
      readClickTarget(send, (frameId) => this.#targetSessions.get(frameId)?.sessionId, x, y, inPage),
    );
    const target = yield* read.pipe(
      Effect.timeoutOption(CLICK_READ_TIMEOUT_MS),
      Effect.catch(() => Effect.succeed(Option.none())),
    );
    return Option.getOrNull(target);
  });

  readonly #focusedWorld = Effect.fn("BrowserCdp.focusedWorld")(function* (this: BrowserCdpEngine, send: SendCommand) {
    let sessionId: string | undefined;
    let contextId = yield* automationContextId(send);
    for (let depth = 0; depth < MAX_FOCUSED_FRAME_DEPTH; depth += 1) {
      const probe = yield* send(
        "Runtime.evaluate",
        { expression: FOCUSED_FRAME_SCRIPT, contextId, returnByValue: false },
        sessionId,
      );
      const objectId = stringValue(recordValue(probe.result)?.objectId);
      if (!objectId) break;
      const described = yield* send("DOM.describeNode", { objectId }, sessionId);
      yield* send("Runtime.releaseObject", { objectId }, sessionId).pipe(Effect.ignore);
      const frameId = stringValue(recordValue(described.node)?.frameId);
      if (!frameId) break;
      const target = this.#targetSessions.get(frameId);
      if (target) {
        sessionId = target.sessionId;
        contextId = yield* automationContextId(send, sessionId);
      } else {
        contextId = yield* frameAutomationContextId(send, frameId, sessionId);
      }
    }
    return { contextId, sessionId };
  });

  readonly #nodeFrameWorld = Effect.fn("BrowserCdp.nodeFrameWorld")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    backendNodeId: number,
    sessionId: string | undefined,
    frames: string[],
  ) {
    for (const frameId of frames) {
      const contextId = yield* frameAutomationContextId(send, frameId, sessionId).pipe(
        Effect.catch(() => Effect.succeed(undefined)),
      );
      if (contextId === undefined) continue;
      const own = yield* this.#callOnNode(
        send,
        backendNodeId,
        "function() { return this.ownerDocument === document; }",
        [],
        sessionId,
        contextId,
      ).pipe(Effect.catch(() => Effect.succeed(false)));
      if (own === true) return { frameId, contextId };
    }
    return undefined;
  });

  readonly #hiddenPasswordOf = Effect.fn("BrowserCdp.hiddenPasswordOf")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    node: { backendNodeId: number; sessionId: string | undefined; contextId: number },
  ) {
    const objectId = yield* this.#resolveObject(send, node.backendNodeId, node.sessionId, node.contextId);
    if (!objectId) return undefined;
    return yield* Effect.gen(function* () {
      const result = yield* send(
        "Runtime.callFunctionOn",
        {
          objectId,
          functionDeclaration: `function() {
            const shown = (element) => element.checkVisibility({ visibilityProperty: true });
            if (this.localName !== 'input' || this.type !== 'text' || !shown(this)) return null;
            const passwords = [...(this.form?.elements ?? [])].filter((element) => element.localName === 'input' && element.type === 'password');
            const [password] = passwords;
            return passwords.length === 1 && !shown(password) && !password.disabled && !password.readOnly ? password : null;
          }`,
          returnByValue: false,
        },
        node.sessionId,
      );
      const found = stringValue(recordValue(result.result)?.objectId);
      if (recordValue(result.exceptionDetails) || !found) return undefined;
      const described = yield* send("DOM.describeNode", { objectId: found }, node.sessionId).pipe(
        Effect.ensuring(send("Runtime.releaseObject", { objectId: found }, node.sessionId).pipe(Effect.ignore)),
      );
      const backendNodeId = numberValue(recordValue(described.node)?.backendNodeId);
      return backendNodeId ? { backendNodeId, sessionId: node.sessionId, contextId: node.contextId } : undefined;
    }).pipe(Effect.ensuring(send("Runtime.releaseObject", { objectId }, node.sessionId).pipe(Effect.ignore)));
  });

  readonly #nodeFrameContextId = Effect.fn("BrowserCdp.nodeFrameContextId")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    backendNodeId: number,
    sessionId: string | undefined,
  ) {
    const frames = frameIds(yield* send("Page.getFrameTree", {}, sessionId));
    return (yield* this.#nodeFrameWorld(send, backendNodeId, sessionId, frames))?.contextId;
  });

  readonly #focusChain = Effect.fn("BrowserCdp.focusChain")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    backendNodeId: number,
    sessionId: string | undefined,
  ) {
    const chain: Array<{ backendNodeId: number; sessionId: string | undefined; contextId: number }> = [];
    let node = { backendNodeId, sessionId };
    for (let depth = 0; depth <= MAX_FOCUSED_FRAME_DEPTH; depth += 1) {
      const frames = frameIds(yield* send("Page.getFrameTree", {}, node.sessionId));
      const world = yield* this.#nodeFrameWorld(send, node.backendNodeId, node.sessionId, frames);
      if (!world) break;
      const { frameId } = world;
      chain.push({ ...node, contextId: world.contextId });
      if (frameId === frames[0] && node.sessionId === undefined) return chain;
      const ownerSessionId =
        frameId === frames[0] ? this.#targetSessions.get(frameId)?.parentSessionId || undefined : node.sessionId;
      const owner = yield* send("DOM.getFrameOwner", { frameId }, ownerSessionId).pipe(Effect.option);
      const ownerNodeId = numberValue(Option.getOrUndefined(owner)?.backendNodeId);
      if (!ownerNodeId) break;
      node = { backendNodeId: ownerNodeId, sessionId: ownerSessionId };
    }
    return yield* browserFailure(new Error(sourceText("error.backend.browserTypingFocusMoved")));
  });

  readonly #requireFocus = Effect.fn("BrowserCdp.requireFocus")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    chain: ReadonlyArray<{ backendNodeId: number; sessionId: string | undefined; contextId: number }>,
    message: string,
  ) {
    for (const link of chain) {
      const focused = yield* this.#callOnNode(
        send,
        link.backendNodeId,
        HOLDS_FOCUS_FUNCTION,
        [],
        link.sessionId,
        link.contextId,
      ).pipe(Effect.catch(() => Effect.succeed(false)));
      if (focused !== true) return yield* browserFailure(new Error(message));
    }
  });

  #typedKeyChecks(
    send: SendCommand,
    backendNodeId: number,
    expectedKeys: number,
    sessionId: string | undefined,
    contextId?: number,
  ) {
    return {
      keyArrived: this.#callOnNode(
        send,
        backendNodeId,
        TYPED_KEY_ARRIVED_FUNCTION,
        [expectedKeys],
        sessionId,
        contextId,
      ).pipe(
        Effect.map((arrived) => arrived !== false),
        Effect.catch(() => Effect.succeed(true)),
      ),
      saveText: this.#callOnNode(send, backendNodeId, SAVE_TYPED_TEXT_FUNCTION, [], sessionId, contextId).pipe(
        Effect.asVoid,
      ),
    };
  }

  releaseViewButton(): void {
    this.#viewButton = null;
  }

  #pointerIn(sessionId: string | undefined): PointerPoint | undefined {
    const pointer = this.#pointer;
    return pointer && pointer.sessionId === sessionId ? pointer.point : undefined;
  }

  readonly navigate = Effect.fn("BrowserCdp.navigate")(function* (
    this: BrowserCdpEngine,
    url: string,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#leaseEffect(
      (send) =>
        Effect.gen({ self: this }, function* () {
          yield* send("Network.enable");
          yield* send("Network.setCacheDisabled", { cacheDisabled: true });
          yield* Effect.gen({ self: this }, function* () {
            const result = yield* send("Page.navigate", { url });
            const errorText = stringValue(result.errorText);
            if (errorText) return yield* browserFailure(new Error(`Navigation failed: ${errorText}`));
            yield* this.#waitForLoadingKeepingCommittedDocument(WAIT_TIMEOUT_MS);
          }).pipe(
            Effect.ensuring(
              Effect.gen({ self: this }, function* () {
                yield* send("Network.setCacheDisabled", { cacheDisabled: false }).pipe(Effect.ignore);
                yield* send("Network.disable").pipe(Effect.ignore);
              }),
            ),
          );
        }),
      false,
    );
  });

  readonly destroy = Effect.fn("BrowserCdp.destroy")(function* (this: BrowserCdpEngine) {
    this.#disposed = true;
    yield* Scope.close(this.#scope, Exit.void);
    this.#retainDebugger = false;
    this.#location = null;
    this.#locationApplied = false;
    clearImmediate(this.#idleDetach);
    this.#idleDetach = undefined;
    this.#detachOwnedDebugger();
    if (this.#dialogBoxPending) this.#cancelDialogBox = true;
    this.#contents.emit(CANCEL_DIALOGS_EVENT);
    this.#targetSessions.clear();
    this.#targets.clear();
    this.#lastSnapshot = null;
    this.#highlightSessionId = undefined;
    this.#uploadDocumentIds.clear();
  });

  readonly waitFor = Effect.fn("BrowserCdp.waitFor")(function* (
    this: BrowserCdpEngine,
    condition: {
      target?: BrowserTarget | undefined;
      text?: string | undefined;
      url?: string | undefined;
      state?: string | undefined;
    },
    timeoutMs = WAIT_TIMEOUT_MS,
  ): Effect.fn.Return<void, BrowserOperationError> {
    if (this.#namesCardValue(condition.text, condition.url))
      return yield* browserFailure(new Error("A wait cannot name a filled card value."));
    if (this.#cardScrub.documentSecretShown && (condition.text || condition.url))
      return yield* browserFailure(
        new Error(
          "A wait cannot check page text or the address while the page can show a password or code that OpenBot typed. Use snapshots until it navigates.",
        ),
      );
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const deadline = Date.now() + clamp(timeoutMs, 1, WAIT_TIMEOUT_MS);
        const matches = () =>
          Effect.gen({ self: this }, function* () {
            if (this.#tabClosed()) return yield* browserFailure(new Error("Browser tab was closed."));
            let matched = true;
            if (condition.url) matched &&= this.#contents.getURL().includes(condition.url);
            const text = condition.text;
            if (text) {
              matched &&=
                (yield* pageContainsText(send, this.#pageTargets(), text, deadline)) ||
                (yield* this.#nestedFramesContainText(send, text, deadline));
            }
            const target =
              condition.target &&
              (condition.target.kind === "css" || condition.target.kind === "role" || condition.target.kind === "text")
                ? { ...condition.target, nth: condition.target.nth ?? 0 }
                : condition.target;
            if (target) {
              yield* this.#resolveTargetEffect(send, target, deadline, true, false).pipe(
                Effect.catch(() =>
                  Effect.sync(() => {
                    matched = false;
                  }),
                ),
              );
            }
            if (condition.state === "load") {
              if (this.#tabClosed()) return yield* browserFailure(new Error("Browser tab was closed."));
              matched &&= !this.#contents.isLoading();
            }
            if (condition.state === "domcontentloaded") {
              const contextId = yield* automationContextId(send);
              const result = yield* send("Runtime.evaluate", {
                expression: "document.readyState !== 'loading'",
                contextId,
                returnByValue: true,
              });
              matched &&= recordValue(result.result)?.value === true;
            }
            return matched;
          });
        while (true) {
          if (yield* matches()) {
            if (condition.state !== "dom-quiet") return;
            yield* waitForDomQuietAcrossTargets(send, this.#pageTargets(), deadline - Date.now()).pipe(
              Effect.catch((failure) =>
                browserSync(() => {
                  const error = failure.cause;
                  if (error instanceof Error && error.message === "DOM did not become quiet.") {
                    throw new Error("Browser wait condition timed out.");
                  }
                  throw error;
                }),
              ),
            );
            if (yield* matches()) return;
          }
          const remaining = deadline - Date.now();
          if (remaining <= 0) return yield* browserFailure(new Error("Browser wait condition timed out."));
          yield* waitForPageSignal(this.#contents, Math.min(remaining, 500));
        }
      }),
    );
  });

  readonly evaluate = Effect.fn("BrowserCdp.evaluate")(function* (
    this: BrowserCdpEngine,
    expression: string,
    awaitPromise = true,
    timeoutMs = ACTION_TIMEOUT_MS,
    undefinedAsNull = false,
    maxBytes = MAX_RESULT_BYTES,
  ): Effect.fn.Return<BrowserJsonValue, BrowserOperationError> {
    return yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const result = yield* send("Runtime.evaluate", {
          expression,
          awaitPromise,
          returnByValue: true,
          userGesture: true,
          timeout: clamp(timeoutMs, 1, WAIT_TIMEOUT_MS),
          disableBreaks: true,
        });
        const exception = recordValue(result.exceptionDetails);
        if (exception)
          return yield* browserFailure(new Error(`Browser evaluation failed: ${exceptionDescription(exception)}`));
        const remoteObject = recordValue(result.result);
        if (undefinedAsNull && remoteObject?.type === "undefined") return null;
        if (!remoteObject || !("value" in remoteObject) || "unserializableValue" in remoteObject) {
          return yield* browserFailure(new Error("Browser evaluation result is not JSON-serializable."));
        }
        const value = remoteObject.value;
        let serialized: string | undefined;
        try {
          serialized = JSON.stringify(value);
        } catch {
          return yield* browserFailure(new Error("Browser evaluation result is not JSON-serializable."));
        }
        if (serialized === undefined)
          return yield* browserFailure(new Error("Browser evaluation result is not JSON-serializable."));
        const bytes = Buffer.byteLength(serialized, "utf8");
        if (bytes > maxBytes) {
          return yield* browserFailure(
            new Error(
              `Browser evaluation result exceeds ${Math.round(maxBytes / 1024)} KB (${bytes} bytes). ${BROWSER_VALUE_TOO_LARGE}`,
            ),
          );
        }
        const jsonValue: BrowserJsonValue = yield* browserSync(() => JSON.parse(serialized));
        return jsonValue;
      }),
    );
  });

  readonly settle = Effect.fn("BrowserCdp.settle")(function* (
    this: BrowserCdpEngine,
    timeoutMs = ACTION_TIMEOUT_MS,
    since = Date.now(),
  ): Effect.fn.Return<void, BrowserOperationError> {
    const deadline = Date.now() + timeoutMs;
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        while (true) {
          const navigationGeneration = this.#navigationGeneration;
          if (this.#contents.isLoading()) yield* this.#waitForDocumentReady(deadline);
          const [contexts] = yield* Effect.all(
            [
              watchDomAcrossTargets(send, this.#pageTargets(), Math.min(deadline - Date.now(), 1_500)),
              this.#waitForQuietRequests(since, deadline),
            ],
            { concurrency: "unbounded" },
          );
          const quiet = yield* waitForDomQuietAcrossTargets(
            send,
            this.#pageTargets(),
            Math.min(deadline - Date.now(), 1_500),
            {
              contexts,
              floorMs: this.#requestQuietFloorMs(since),
              replaced: () => navigationGeneration !== this.#navigationGeneration || !this.#documentReady(),
            },
          ).pipe(
            Effect.as(true),
            Effect.catch((failure) =>
              browserSync(() => {
                const error = failure.cause;
                if (error instanceof Error && error.message === "DOM did not become quiet.") return true;
                if (navigationGeneration !== this.#navigationGeneration || !this.#documentReady()) return false;
                throw error;
              }),
            ),
          );
          const navigating = yield* browserSync(
            () => navigationGeneration !== this.#navigationGeneration && !this.#documentReady(),
          );
          if (Date.now() >= deadline || (quiet && !navigating)) return;
        }
      }),
    );
  });

  get documentArrived(): boolean {
    return this.#committedDocument === this.#documentGeneration;
  }

  get documentLoading(): boolean {
    return !this.#contents.isDestroyed() && !this.#documentReady();
  }

  get documentGeneration(): number {
    return this.#documentGeneration;
  }

  #documentReady(): boolean {
    return this.#readyDocument === this.#documentGeneration || !this.#contents.isLoading();
  }

  #waitForDocumentReady(deadline: number): Effect.Effect<void, BrowserOperationError> {
    return Effect.gen({ self: this }, function* () {
      if (this.#documentReady() || this.#readyWaitTimedOutDocument === this.#documentGeneration) return;
      const documentGeneration = this.#documentGeneration;
      const ready = yield* waitForDocumentSignal(this.#contents, Math.max(1, deadline - Date.now()), () =>
        this.#documentReady(),
      );
      if (ready) return;
      this.#readyWaitTimedOutDocument = documentGeneration;
      yield* this.#waitForLoadingKeepingCommittedDocument(1);
    });
  }

  #waitForLoadingKeepingCommittedDocument(timeoutMs: number): Effect.Effect<void, BrowserOperationError> {
    return waitForLoading(this.#contents, timeoutMs, () => this.#committedDocument === this.#documentGeneration).pipe(
      Effect.catchIf(isCommittedNavigationTimeout, () => Effect.void),
    );
  }

  #waitForQuietRequests(since: number, deadline: number): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const busyUntil = Math.min(deadline, Date.now() + REQUEST_BUSY_MS);
      while (!this.#requestsQuiet(since, busyUntil)) yield* Effect.sleep(REQUEST_POLL_MS);
    });
  }

  #requestQuietFloorMs(since: number): number {
    if (this.#contents.isDestroyed()) return 0;
    const { changedAt } = this.#pageRequests.state(this.#contents.id, since);
    return DOM_QUIET_MS - (Date.now() - changedAt);
  }

  #requestsQuiet(since: number, busyUntil: number): boolean {
    const now = Date.now();
    if (now >= busyUntil || this.#dialog || this.#contents.isDestroyed()) return true;
    const state = this.#pageRequests.state(this.#contents.id, since);
    return state.pending === 0 && now - state.changedAt >= REQUEST_QUIET_MS;
  }

  readonly stopLoading = Effect.fn("BrowserCdp.stopLoading")(function* (
    this: BrowserCdpEngine,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* stopLoadingAndWait(this.#contents);
  });

  readonly highlight = Effect.fn("BrowserCdp.highlight")(function* (
    this: BrowserCdpEngine,
    target: BrowserTarget,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#leaseEffect((send) =>
      Effect.gen({ self: this }, function* () {
        const resolved = yield* this.#resolveElementEffect(send, target);
        yield* send("Overlay.enable", {}, resolved.sessionId);
        yield* send(
          "Overlay.highlightNode",
          {
            backendNodeId: resolved.backendNodeId,
            highlightConfig: {
              showInfo: false,
              contentColor: { r: 59, g: 130, b: 246, a: 0.12 },
              borderColor: { r: 59, g: 130, b: 246, a: 0.95 },
            },
          },
          resolved.sessionId,
        );
        this.#highlightSessionId = resolved.sessionId;
      }),
    );
  });

  readonly hideHighlight = Effect.fn("BrowserCdp.hideHighlight")(function* (
    this: BrowserCdpEngine,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const sessionId = this.#highlightSessionId;
    this.#highlightSessionId = undefined;
    yield* this.#leaseEffect((send) => send("Overlay.hideHighlight", {}, sessionId).pipe(Effect.asVoid));
  });

  readonly #resolveElementEffect = Effect.fn("BrowserCdp.resolveElement")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    target: BrowserTarget,
    deadline?: number,
    allowedHiddenInput?: HiddenInputUse,
  ): Effect.fn.Return<{ backendNodeId: number; sessionId?: string | undefined }, BrowserOperationError> {
    const resolved = yield* this.#resolveTargetEffect(send, target, deadline, false, true, false, allowedHiddenInput);
    if (!resolved.backendNodeId)
      return yield* browserFailure(new Error("This operation requires an element target, not coordinates."));
    return {
      backendNodeId: resolved.backendNodeId,
      ...(resolved.sessionId === undefined ? {} : { sessionId: resolved.sessionId }),
    };
  });

  readonly #resolveTargetEffect = Effect.fn("BrowserCdp.resolveTarget")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    target: BrowserTarget,
    deadline?: number,
    allowNonActionableRole = false,
    describeAmbiguity = true,
    plainTextFallback = false,
    allowedHiddenInput?: HiddenInputUse,
  ): Effect.fn.Return<
    { backendNodeId?: number; sessionId?: string | undefined; x: number; y: number },
    BrowserOperationError
  > {
    if (
      this.#namesCardValue(
        target.kind === "role" ? target.name : undefined,
        target.kind === "text" ? target.text : undefined,
        target.kind === "css" ? target.selector : undefined,
      )
    )
      return yield* browserFailure(new Error("A target cannot name a filled card value."));
    if (
      this.#cardScrub.documentSecretShown &&
      (target.kind === "text" || target.kind === "css" || (target.kind === "role" && target.name !== undefined))
    )
      return yield* browserFailure(
        new Error(
          "While the page can show a password or code that OpenBot typed, use a ref from a fresh snapshot as the target until it navigates.",
        ),
      );
    if (target.kind === "point") {
      const metrics = yield* send("Page.getLayoutMetrics");
      const viewport = recordValue(metrics.cssLayoutViewport);
      const width = numberValue(viewport?.clientWidth);
      const height = numberValue(viewport?.clientHeight);
      if (target.x < 0 || target.y < 0 || target.x >= width || target.y >= height) {
        return yield* browserFailure(new Error(`Point target is outside the current viewport (${width}x${height}).`));
      }
      return { x: target.x, y: target.y };
    }
    if (target.kind === "ref") {
      if (!this.#inReferenceChain(target.revision)) {
        return yield* browserFailure(new Error("Stale browser reference. Take a fresh snapshot before acting."));
      }
      const record = this.#referenceTarget(target.ref);
      const sessionId = record?.targetId ? this.#targetSessions.get(record.targetId)?.sessionId : undefined;
      if (!record || (record.targetId && sessionId === undefined))
        return yield* browserFailure(new Error("Element reference is no longer available. Take a fresh snapshot."));
      if (deadline !== undefined) {
        yield* browserSync(() => assertBeforeDeadline(deadline));
        const contextId = record.ownFrame
          ? yield* this.#nodeFrameContextId(send, record.backendNodeId, sessionId).pipe(
              Effect.catch(() => Effect.succeed(undefined)),
            )
          : undefined;
        const current =
          record.ownFrame && contextId === undefined
            ? null
            : yield* this.#targetFingerprint(
                send,
                record.backendNodeId,
                sessionId,
                record.drawnOnly,
                contextId,
                record.domOnly,
              ).pipe(Effect.catch(() => Effect.succeed(null)));
        yield* browserSync(() => assertBeforeDeadline(deadline));
        const concealedLater = current?.hiddenInput === "secret" && !record.hiddenSecretField;
        if (concealedLater || (!current?.visible && !current?.hiddenInput))
          return yield* browserFailure(new Error("Element reference is no longer visible."));
        if (current.hiddenInput && current.hiddenInput !== allowedHiddenInput)
          return yield* browserFailure(
            new Error(
              current.hiddenInput === "upload"
                ? "This ref is a hidden file input. Use upload_files with it."
                : "This ref is a hidden input. Use it only as a target of submit_secret.",
            ),
          );
        if (
          current.role !== record.element.role ||
          current.name !== record.element.name ||
          current.tag !== record.element.tag ||
          current.visibleText !== record.visibleText
        ) {
          return yield* browserFailure(new Error("Stale browser reference. The target changed after the snapshot."));
        }
      }
      return {
        backendNodeId: record.backendNodeId,
        ...(sessionId === undefined ? {} : { sessionId }),
        x: 0,
        y: 0,
      };
    }
    const limit = target.nth === undefined ? MAX_TARGET_CANDIDATES : target.nth + 1;
    if (target.kind === "css") {
      const matches: Array<{ objectId: string; sessionId?: string | undefined; targetId?: string | undefined }> = [];
      const releaseMatches = () =>
        Effect.all(
          matches.map((match) =>
            Effect.exit(send("Runtime.releaseObject", { objectId: match.objectId }, match.sessionId)),
          ),
          { concurrency: "unbounded" },
        );
      const collectMatches = Effect.fn(function* (captures: SnapshotTarget[]) {
        for (const capture of captures) {
          const found = yield* cssObjectMatch(send, target.selector, capture.sessionId, limit).pipe(
            skipGoneFrame(capture.sessionId, []),
          );
          for (const objectId of found) {
            matches.push({
              objectId,
              ...(capture.sessionId === undefined ? {} : { sessionId: capture.sessionId }),
              ...(capture.targetId === undefined ? {} : { targetId: capture.targetId }),
            });
          }
          if (matches.length >= limit) break;
        }
      });
      yield* Effect.gen({ self: this }, function* () {
        yield* collectMatches(this.#pageTargets(Number.POSITIVE_INFINITY));
        if (matches.length > 0) return;
        for (const frame of this.#nestedTargets()) yield* readNestedFrame(collectMatches([frame]));
      }).pipe(Effect.tapError(releaseMatches));
      if (target.nth !== undefined) {
        const chosen = matches[target.nth];
        const others = matches.filter((match) => match !== chosen);
        yield* Effect.all(
          others.map((match) =>
            Effect.exit(send("Runtime.releaseObject", { objectId: match.objectId }, match.sessionId)),
          ),
          { concurrency: "unbounded" },
        );
        matches.splice(0, matches.length, ...(chosen ? [chosen] : []));
        if (!chosen && others.length) return yield* browserFailure(new Error(nthMissing(target, others.length)));
      }
      if (matches.length > 1) {
        const summary = `CSS selector is ambiguous (at least ${Math.min(matches.length, MAX_TARGET_CANDIDATES)} matches): ${target.selector}`;
        if (!describeAmbiguity) {
          yield* releaseMatches();
          return yield* browserFailure(new Error(summary));
        }
        const described = yield* Effect.forEach(matches.slice(0, MAX_TARGET_CANDIDATES), (match) =>
          describedMatch(send, match.objectId, match, "").pipe(Effect.catch(() => Effect.succeed(undefined))),
        ).pipe(Effect.ensuring(releaseMatches()));
        const kept = described.flatMap((candidate, index) => (candidate ? [{ candidate, index }] : []));
        return yield* this.#ambiguousTarget(
          send,
          summary,
          kept.map(({ candidate }) => candidate),
          deadline,
          kept.map(({ index }) => index),
        );
      }
      const match = matches[0];
      if (!match) return yield* browserFailure(new Error(`No element matches CSS selector: ${target.selector}`));
      return yield* Effect.gen({ self: this }, function* () {
        const described = yield* send("DOM.describeNode", { objectId: match.objectId, depth: 0 }, match.sessionId);
        const describedNode = recordValue(described.node);
        const backendNodeId = numberValue(describedNode?.backendNodeId);
        if (!backendNodeId)
          return yield* browserFailure(new Error(`Unable to resolve CSS selector: ${target.selector}`));
        return {
          backendNodeId,
          ...(match.sessionId === undefined ? {} : { sessionId: match.sessionId }),
          x: 0,
          y: 0,
        };
      }).pipe(
        Effect.ensuring(
          send("Runtime.releaseObject", { objectId: match.objectId }, match.sessionId).pipe(Effect.ignore),
        ),
      );
    }
    const navigationGeneration = this.#navigationGeneration;
    const candidates: SemanticMatch[] = [];
    const seen = new Set<string>();
    const collectTextMatches = (
      capture: SnapshotTarget,
      textTarget: Extract<BrowserTarget, { kind: "text" }>,
      plainText: boolean,
    ) =>
      Effect.gen(function* () {
        const objectIds = yield* visibleTextObjectMatches(send, capture, textTarget, deadline, limit, plainText).pipe(
          skipGoneFrame(capture.sessionId, []),
        );
        yield* Effect.gen(function* () {
          for (const objectId of objectIds) {
            const candidate = yield* describedMatch(send, objectId, capture, textTarget.text).pipe(
              skipGoneFrame(capture.sessionId, undefined),
            );
            if (!candidate) continue;
            const key = `${capture.targetId ?? "main"}:${candidate.backendNodeId}`;
            if (seen.has(key)) continue;
            seen.add(key);
            candidates.push(candidate);
            if (candidates.length >= limit) break;
          }
        }).pipe(
          Effect.ensuring(
            Effect.all(
              objectIds.map((objectId) =>
                send("Runtime.releaseObject", { objectId }, capture.sessionId).pipe(Effect.ignore),
              ),
              { concurrency: "unbounded" },
            ),
          ),
        );
      });
    const collectControls = Effect.fn(function* (captures: SnapshotTarget[]) {
      for (const capture of captures) {
        for (const candidate of yield* semanticAxMatches(
          send,
          capture,
          target,
          allowNonActionableRole,
          deadline,
          limit,
        ).pipe(skipGoneFrame(capture.sessionId, []))) {
          const key = `${capture.targetId ?? "main"}:${candidate.backendNodeId}`;
          if (seen.has(key)) continue;
          seen.add(key);
          candidates.push(candidate);
          if (candidates.length >= limit) break;
        }
        if (candidates.length >= limit) break;
        if (target.kind === "text") yield* collectTextMatches(capture, target, false);
        if (candidates.length >= limit) break;
      }
    });
    const collectPlainText = Effect.fn(function* (captures: SnapshotTarget[]) {
      if (target.kind !== "text") return;
      for (const capture of captures) {
        yield* collectTextMatches(capture, target, true);
        if (candidates.length >= limit) break;
      }
    });
    const inNestedFrames = (collect: typeof collectPlainText) =>
      Effect.forEach(
        this.#nestedTargets(),
        (frame) => (candidates.length >= limit ? Effect.void : readNestedFrame(collect([frame]))),
        { discard: true },
      );
    const needsPlainText = () => plainTextFallback && target.kind === "text" && candidates.length === 0;
    yield* collectControls(this.#pageTargets(Number.POSITIVE_INFINITY));
    let plainTextMatched = needsPlainText();
    if (plainTextMatched) yield* collectPlainText(this.#pageTargets(Number.POSITIVE_INFINITY));
    if (candidates.length === 0) {
      yield* inNestedFrames(collectControls);
      plainTextMatched = needsPlainText();
      if (plainTextMatched) yield* inNestedFrames(collectPlainText);
    }
    if (navigationGeneration !== this.#navigationGeneration) {
      return yield* browserFailure(
        new Error("Page navigated during semantic target collection. Take a fresh snapshot."),
      );
    }
    if (target.nth !== undefined) {
      const chosen = candidates[target.nth];
      if (!chosen) {
        return yield* browserFailure(
          new Error(candidates.length ? nthMissing(target, candidates.length) : noSemanticMatch(target)),
        );
      }
      candidates.splice(0, candidates.length, chosen);
    }
    const [found] = candidates;
    if (!found) return yield* browserFailure(new Error(noSemanticMatch(target)));
    if (candidates.length > 1) {
      const summary = `Target is ambiguous (at least ${candidates.length} matches): ${describeBrowserTarget(target)}`;
      if (!describeAmbiguity) return yield* browserFailure(new Error(summary));
      return yield* this.#ambiguousTarget(send, summary, candidates, deadline, undefined, !plainTextMatched);
    }
    return {
      backendNodeId: found.backendNodeId,
      ...(found.sessionId === undefined ? {} : { sessionId: found.sessionId }),
      x: 0,
      y: 0,
    };
  });

  readonly #ambiguousTarget = Effect.fn("BrowserCdp.ambiguousTarget")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    summary: string,
    candidates: readonly SemanticMatch[],
    deadline?: number,
    positions?: readonly number[],
    refHint = true,
  ): Effect.fn.Return<never, BrowserOperationError> {
    const key = (candidate: SemanticMatch) => `${candidate.targetId ?? "main"}:${candidate.backendNodeId}`;
    const texts = new Map<string, TargetCandidateText>();
    for (const sessionId of new Set(candidates.map((candidate) => candidate.sessionId))) {
      if (deadline !== undefined && Date.now() >= deadline) break;
      const own = candidates.filter((candidate) => candidate.sessionId === sessionId);
      const described = yield* describeTargetCandidates(
        send,
        sessionId,
        own.map((candidate) => candidate.backendNodeId),
      ).pipe(Effect.catch(() => Effect.succeed([])));
      own.forEach((candidate, index) => {
        const text = described[index];
        if (text) texts.set(key(candidate), text);
      });
    }
    const labels = candidates.map((candidate) => candidate.name.slice(0, 120) || texts.get(key(candidate))?.text || "");
    const revision = this.#lastSnapshot?.revision;
    let missingRef = false;
    const lines = candidates.map((candidate, index) => {
      const text = texts.get(key(candidate));
      const label = labels[index] ?? "";
      const ref = revision === undefined ? undefined : `${revision}:${key(candidate)}`;
      const tokens = [`${(positions?.[index] ?? index) + 1}.`];
      if (ref !== undefined && this.#targets.has(ref)) tokens.push(`ref=${ref}`);
      else missingRef = true;
      if (candidate.role) tokens.push(candidate.role);
      else if (text?.tag) tokens.push(`<${text.tag}>`);
      tokens.push(JSON.stringify(label));
      const shared = !label || labels.filter((other) => other === label).length > 1;
      if (shared && text?.item && text.item !== label) tokens.push(`in ${JSON.stringify(text.item)}`);
      return tokens.join(" ");
    });
    const message = [
      `${summary}. No input was sent. Candidates:`,
      ...lines,
      (refHint
        ? "Act on the ref of the intended item, add nth (0 for candidate 1) to the target, or use a target that matches only that item."
        : "Add nth (0 for candidate 1) to the target, or use a target that matches only that item.") +
        (missingRef && refHint ? " Take a fresh snapshot to get a ref for a candidate that has none." : "") +
        " If the task does not say which item, ask the user.",
    ].join("\n");
    return yield* browserFailure(new Error(this.#cardScrub.text(message)));
  });

  readonly #targetFingerprint = Effect.fn("BrowserCdp.targetFingerprint")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    backendNodeId: number,
    sessionId?: string,
    drawnOnly = false,
    contextId?: number,
    domOnly = false,
  ): Effect.fn.Return<
    {
      role: string;
      name: string;
      tag: string;
      visibleText: string;
      visible: boolean;
      hiddenInput: HiddenInputUse | null;
    },
    BrowserOperationError
  > {
    if (domOnly) {
      const [description, pageState] = yield* Effect.all(
        [
          send("DOM.describeNode", { backendNodeId, depth: 0 }, sessionId),
          this.#callOnNode(send, backendNodeId, domControlIdentityScript(!drawnOnly), [], sessionId, contextId),
        ],
        { concurrency: "unbounded" },
      );
      const node = recordValue(description.node);
      const state = recordValue(pageState);
      const visibleText = stringValue(state?.visibleText);
      const hiddenInput = hiddenInputUse(state?.hiddenInput);
      return {
        role: stringValue(state?.role) || fallbackRole(node ?? {}),
        name: stringValue(state?.name).slice(0, 500),
        tag: (stringValue(node?.localName) || stringValue(node?.nodeName)).toLowerCase(),
        visibleText,
        visible: state !== undefined && !hiddenInput,
        hiddenInput,
      };
    }
    yield* send("Accessibility.enable", {}, sessionId);
    const [description, partialAxTree, pageState] = yield* Effect.all(
      [
        send("DOM.describeNode", { backendNodeId, depth: 0 }, sessionId),
        send("Accessibility.getPartialAXTree", { backendNodeId, fetchRelatives: false }, sessionId),
        this.#callOnNode(
          send,
          backendNodeId,
          `function() {
          if (this.nodeType !== 1 || !this.isConnected) return null;
          ${elementRules(!drawnOnly)}
          if (hiddenInputUse(this) === 'secret') return { visibleText: ${ELEMENT_TEXT_EXPRESSION}, hiddenInput: 'secret' };
          if (!ancestorsShown(this)) return null;
          const visible = this.getClientRects().length > 0 && !hides(this);
          if (!visible && (outsideModal(this) || parentVeiled(this) || this.localName !== 'input' || this.type !== 'file' || this.disabled)) return null;
          return { visibleText: ${ELEMENT_TEXT_EXPRESSION}, hiddenInput: visible ? null : 'upload' };
        }`,
          [],
          sessionId,
          contextId,
        ),
      ],
      { concurrency: "unbounded" },
    );
    const node = recordValue(description.node);
    const axNodes = Array.isArray(partialAxTree.nodes) ? partialAxTree.nodes.filter(isDynamicRecord) : [];
    const ax = axNodes.find((candidate) => numberValue(candidate.backendDOMNodeId) === backendNodeId) ?? axNodes[0];
    const state = recordValue(pageState);
    const visibleText = stringValue(state?.visibleText);
    const hiddenInput = hiddenInputUse(state?.hiddenInput);
    const identity =
      drawnOnly || hiddenInput
        ? controlIdentity(node ?? {}, ax, visibleText)
        : {
            role: ax ? axValue(ax.role).toLowerCase() || fallbackRole(node ?? {}) : fallbackRole(node ?? {}),
            name: ax ? axValue(ax.name).slice(0, 500) : "",
          };
    return {
      ...identity,
      tag: (stringValue(node?.localName) || stringValue(node?.nodeName)).toLowerCase(),
      visibleText,
      visible: state !== undefined && !hiddenInput,
      hiddenInput,
    };
  });

  readonly #targetPointEffect = Effect.fn("BrowserCdp.targetPoint")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    target: BrowserTarget,
    scrollIntoView = true,
    deadline?: number,
  ): Effect.fn.Return<{ x: number; y: number; sessionId?: string | undefined }, BrowserOperationError> {
    const resolved = yield* this.#resolveTargetEffect(send, target, deadline);
    yield* browserSync(() => assertBeforeDeadline(deadline));
    if (!resolved.backendNodeId) return { x: resolved.x, y: resolved.y };
    return yield* this.#elementPointEffect(send, resolved.backendNodeId, true, resolved.sessionId, scrollIntoView);
  });

  readonly #elementPointEffect = Effect.fn("BrowserCdp.elementPoint")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    backendNodeId: number,
    hitTest: boolean,
    sessionId?: string,
    scrollIntoView = true,
    viaLabels = false,
    labelFor?: number,
  ): Effect.fn.Return<{ x: number; y: number; sessionId?: string | undefined }, BrowserOperationError> {
    if (viaLabels) {
      return yield* this.#elementPointEffect(send, backendNodeId, hitTest, sessionId, scrollIntoView).pipe(
        Effect.catch((error) =>
          this.#labelPointEffect(send, backendNodeId, sessionId).pipe(
            Effect.flatMap((point) => (point ? Effect.succeed(point) : Effect.fail(error))),
          ),
        ),
      );
    }
    if (scrollIntoView) yield* send("DOM.scrollIntoViewIfNeeded", { backendNodeId }, sessionId);
    const box = yield* send("DOM.getBoxModel", { backendNodeId }, sessionId);
    const model = recordValue(box.model);
    const quad = Array.isArray(model?.content) ? model.content.filter(isFiniteNumber) : [];
    if (quad.length < 8) return yield* browserFailure(new Error("Element has no visible clickable bounds."));
    const metrics = yield* send("Page.getLayoutMetrics", {}, sessionId);
    const viewport = recordValue(metrics.cssLayoutViewport);
    const viewportWidth = numberValue(viewport?.clientWidth);
    const viewportHeight = numberValue(viewport?.clientHeight);
    const corners = quad.slice(0, 8);
    const xs = corners.filter((_, index) => index % 2 === 0);
    const ys = corners.filter((_, index) => index % 2 === 1);
    const left = Math.max(0, Math.min(...xs));
    const right = Math.min(viewportWidth - 1, Math.max(...xs));
    const top = Math.max(0, Math.min(...ys));
    const bottom = Math.min(viewportHeight - 1, Math.max(...ys));
    if (viewportWidth <= 0 || viewportHeight <= 0 || right < left || bottom < top) {
      return yield* browserFailure(new Error("Element has no visible clickable bounds."));
    }
    const insetX = Math.min(4, Math.max(0, (right - left) / 4));
    const insetY = Math.min(4, Math.max(0, (bottom - top) / 4));
    const center = { x: (left + right) / 2, y: (top + bottom) / 2 };
    const session = sessionId === undefined ? {} : { sessionId };
    if (!hitTest) return { ...center, ...session };
    const points = uniquePoints([
      center,
      { x: left + insetX, y: top + insetY },
      { x: right - insetX, y: top + insetY },
      { x: left + insetX, y: bottom - insetY },
      { x: right - insetX, y: bottom - insetY },
    ]);
    let blockerId = 0;
    for (const point of points) {
      const hit = yield* send(
        "DOM.getNodeForLocation",
        {
          x: Math.round(point.x + numberValue(viewport?.pageX)),
          y: Math.round(point.y + numberValue(viewport?.pageY)),
          includeUserAgentShadowDOM: true,
        },
        sessionId,
      );
      const hitId = numberValue(hit.backendNodeId);
      if (
        hitId &&
        (yield* hitActivatesTarget(send, hitId, labelFor ?? backendNodeId, sessionId, labelFor !== undefined))
      ) {
        return { ...point, ...session };
      }
      blockerId ||= hitId;
    }
    if (!blockerId) return yield* browserFailure(new Error("Element has no visible clickable point."));
    const blocker = yield* send("DOM.describeNode", { backendNodeId: blockerId, depth: 0 }, sessionId);
    const node = recordValue(blocker.node);
    const name = stringValue(node?.nodeName).toLowerCase() || "element";
    return yield* browserFailure(
      new Error(
        `Target is covered by ${name} (backendNodeId ${blockerId}). Dismiss the covering layer or choose a visible point.`,
      ),
    );
  });

  readonly #labelPointEffect = Effect.fn("BrowserCdp.labelPoint")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    backendNodeId: number,
    sessionId?: string,
  ): Effect.fn.Return<{ x: number; y: number; sessionId?: string | undefined } | undefined, BrowserOperationError> {
    const labelIds = yield* this.#controlLabelIdsEffect(send, backendNodeId, sessionId).pipe(
      Effect.catch(() => Effect.succeed([])),
    );
    for (const labelId of labelIds) {
      const labelPoint = yield* this.#elementPointEffect(
        send,
        labelId,
        true,
        sessionId,
        true,
        false,
        backendNodeId,
      ).pipe(Effect.catch(() => Effect.succeed(undefined)));
      if (labelPoint) return labelPoint;
    }
    return undefined;
  });

  readonly #controlLabelIdsEffect = Effect.fn("BrowserCdp.controlLabelIds")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    backendNodeId: number,
    sessionId?: string,
  ): Effect.fn.Return<number[], BrowserOperationError> {
    const objectId = yield* this.#resolveObject(send, backendNodeId, sessionId, undefined);
    if (!objectId) return [];
    return yield* Effect.gen(function* () {
      const collection = yield* send(
        "Runtime.callFunctionOn",
        {
          objectId,
          functionDeclaration: `function(limit) {
            const checkable = this.localName === 'input' && (this.type === 'checkbox' || this.type === 'radio');
            return checkable && !this.matches(':disabled') ? Array.from(this.labels ?? []).slice(0, limit) : [];
          }`,
          arguments: [{ value: MAX_CONTROL_LABELS }],
          returnByValue: false,
        },
        sessionId,
      );
      const labels = yield* collectionElements(
        send,
        stringValue(recordValue(collection.result)?.objectId),
        sessionId,
        MAX_CONTROL_LABELS,
      );
      const ids = yield* Effect.forEach(labels, (label) =>
        send("DOM.describeNode", { objectId: label, depth: 0 }, sessionId).pipe(
          Effect.map((described) => numberValue(recordValue(described.node)?.backendNodeId)),
        ),
      ).pipe(
        Effect.ensuring(
          Effect.forEach(
            labels,
            (label) => send("Runtime.releaseObject", { objectId: label }, sessionId).pipe(Effect.ignore),
            { discard: true },
          ),
        ),
      );
      return ids.filter((id) => id > 0);
    }).pipe(Effect.ensuring(send("Runtime.releaseObject", { objectId }, sessionId).pipe(Effect.ignore)));
  });

  readonly #elementClipEffect = Effect.fn("BrowserCdp.elementClip")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    target: BrowserTarget,
    deadline?: number,
  ): Effect.fn.Return<Electron.Rectangle, BrowserOperationError> {
    const resolved = yield* this.#resolveElementEffect(send, target, deadline);
    if (resolved.sessionId !== undefined)
      return yield* browserFailure(
        new Error("This element is in a frame that the image cannot clip. Call screenshot without a target."),
      );
    const { backendNodeId } = resolved;
    yield* send("DOM.scrollIntoViewIfNeeded", { backendNodeId });
    const box = yield* send("DOM.getBoxModel", { backendNodeId });
    const quad = recordValue(box.model)?.border;
    const corners = Array.isArray(quad) ? quad.filter(isFiniteNumber).slice(0, 8) : [];
    const metrics = yield* send("Page.getLayoutMetrics", {});
    const viewport = recordValue(metrics.cssLayoutViewport);
    const xs = corners.filter((_, index) => index % 2 === 0);
    const ys = corners.filter((_, index) => index % 2 === 1);
    const margin = 8;
    const left = Math.max(0, Math.min(...xs) - margin);
    const top = Math.max(0, Math.min(...ys) - margin);
    const right = Math.min(numberValue(viewport?.clientWidth), Math.max(...xs) + margin);
    const bottom = Math.min(numberValue(viewport?.clientHeight), Math.max(...ys) + margin);
    if (corners.length < 8 || right - left < 1 || bottom - top < 1)
      return yield* browserFailure(new Error("Element has no visible bounds."));
    const zoom = this.#contents.getZoomFactor();
    return {
      x: Math.floor(left * zoom),
      y: Math.floor(top * zoom),
      width: Math.ceil((right - left) * zoom),
      height: Math.ceil((bottom - top) * zoom),
    };
  });

  readonly #resolveObject = Effect.fn("BrowserCdp.resolveObject")(function* (
    send: SendCommand,
    backendNodeId: number,
    sessionId: string | undefined,
    world: number | undefined,
  ) {
    const node =
      world === undefined
        ? yield* resolveInOwnFrame(send, backendNodeId, sessionId)
        : yield* resolveInWorld(send, backendNodeId, sessionId, world);
    return node.objectId;
  });

  readonly #callOnNode = Effect.fn("BrowserCdp.callOnNode")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    backendNodeId: number,
    declaration: string,
    args: unknown[],
    sessionId?: string,
    world?: number,
  ): Effect.fn.Return<unknown, BrowserOperationError> {
    const objectId = yield* this.#resolveObject(send, backendNodeId, sessionId, world);
    if (!objectId) return yield* browserFailure(new Error("Element is no longer attached to the document."));
    return yield* Effect.gen({ self: this }, function* () {
      const result = yield* send(
        "Runtime.callFunctionOn",
        {
          objectId,
          functionDeclaration: declaration,
          arguments: args.map((value) => ({ value })),
          awaitPromise: true,
          returnByValue: true,
          userGesture: true,
        },
        sessionId,
      );
      const exception = recordValue(result.exceptionDetails);
      if (exception) return yield* browserFailure(new Error(exceptionDescription(exception)));
      return recordValue(result.result)?.value;
    }).pipe(Effect.ensuring(send("Runtime.releaseObject", { objectId }, sessionId).pipe(Effect.ignore)));
  });

  readonly #pressSelectLetterEffect = Effect.fn("BrowserCdp.pressSelectLetter")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    backendNodeId: number,
    key: { letter: string; requested: RequestedOption | undefined; startIndex: number; onPress: () => void },
    sessionId: string | undefined,
    deadline: number | undefined,
  ): Effect.fn.Return<boolean, BrowserOperationError> {
    yield* this.#callOnNode(send, backendNodeId, "function() { this.blur(); }", [], sessionId);
    yield* send("DOM.focus", { backendNodeId }, sessionId);
    yield* browserSync(() => assertBeforeDeadline(deadline));
    const selectedIndex = yield* this.#callOnNode(send, backendNodeId, WATCH_SELECT_KEY, [key.requested], sessionId);
    if (selectedIndex === key.startIndex) {
      key.onPress();
      yield* dispatchTextKey(send, key.letter, sessionId);
    }
    return (yield* this.#callOnNode(send, backendNodeId, READ_SELECT_KEY, [], sessionId)) === true;
  });

  readonly #replacementSelectEffect = Effect.fn("BrowserCdp.replacementSelect")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    labels: string[],
    x: number,
    y: number,
    sessionId?: string,
  ): Effect.fn.Return<number | null, BrowserOperationError> {
    const executionContextId = yield* automationContextId(send, sessionId);
    const found = yield* send(
      "Runtime.callFunctionOn",
      {
        executionContextId,
        functionDeclaration: `function(labels, x, y) {
          const candidates = Array.from(document.querySelectorAll('select')).filter(select =>
            !select.multiple && select.options.length === labels.length &&
            Array.from(select.options).every((option, index) => (option.label || option.text) === labels[index]));
          return candidates.find(select => {
            const box = select.getBoundingClientRect();
            return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
          }) ?? null;
        }`,
        arguments: [{ value: labels }, { value: x }, { value: y }],
        returnByValue: false,
      },
      sessionId,
    );
    const objectId = stringValue(recordValue(found.result)?.objectId);
    if (!objectId) return null;
    return yield* Effect.gen(function* () {
      const described = yield* send("DOM.describeNode", { objectId, depth: 0 }, sessionId);
      return numberValue(recordValue(described.node)?.backendNodeId) || null;
    }).pipe(Effect.ensuring(send("Runtime.releaseObject", { objectId }, sessionId).pipe(Effect.ignore)));
  });

  readonly #confirmReloadedSelectEffect = Effect.fn("BrowserCdp.confirmReloadedSelect")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    select: { id: string; name: string; multiple: boolean; inTopFrame: boolean },
    requested: { values: string[]; reached: boolean },
    selectGone: Effect.Effect<boolean>,
    deadline: number | undefined,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#waitForDocumentReady(deadline ?? Date.now() + ACTION_TIMEOUT_MS).pipe(Effect.ignore);
    if (this.#contents.isDestroyed() || !(yield* selectGone)) return;
    const selectedValues =
      !select.inTopFrame || !this.#documentReady() || (select.id === "" && select.name === "")
        ? null
        : yield* Effect.gen(function* () {
            const executionContextId = yield* automationContextId(send);
            const found = yield* send("Runtime.callFunctionOn", {
              executionContextId,
              functionDeclaration: `function(id, name, multiple) {
                const matches = Array.from(document.querySelectorAll('select')).filter(select =>
                  select.multiple === multiple && (id !== '' ? select.id === id : select.name === name));
                return matches.length === 1 ? Array.from(matches[0].selectedOptions, option => option.value) : null;
              }`,
              arguments: [{ value: select.id }, { value: select.name }, { value: select.multiple }],
              returnByValue: true,
            });
            const value = recordValue(found.result)?.value;
            return Array.isArray(value) ? value.filter(isString) : null;
          }).pipe(Effect.catch(() => Effect.succeed(null)));
    if (
      selectedValues !== null &&
      selectedValues.length === requested.values.length &&
      selectedValues.every((value, position) => value === requested.values[position])
    )
      return;
    const postedOnTheWay =
      select.multiple &&
      selectedValues !== null &&
      selectedValues.length > 0 &&
      selectedValues.every((value) => requested.values.includes(value));
    if (postedOnTheWay) return yield* browserFailure(new Error(SELECT_RELOAD_OUT_OF_REACH));
    if (!requested.reached) return yield* browserFailure(new Error(SELECT_RELOAD_UNKNOWN));
    this.#actionNote = SELECT_RELOAD_UNCONFIRMED;
  });

  get actionNote(): string | undefined {
    if (!this.#leaveRefused) return this.#actionNote;
    return this.#actionNote ? `${this.#actionNote} ${LEAVE_REFUSED_NOTE}` : LEAVE_REFUSED_NOTE;
  }

  get leaveRefused(): boolean {
    return this.#leaveRefused;
  }

  watchLeaveRefusal(): () => void {
    this.#leaveRefused = false;
    const refused = () => {
      this.#leaveRefused = true;
    };
    const left = () => {
      this.#leaveRefused = false;
    };
    this.#contents.on("will-prevent-unload", refused);
    this.#contents.on("did-navigate", left);
    return () => {
      this.#contents.off("will-prevent-unload", refused);
      this.#contents.off("did-navigate", left);
    };
  }

  clearActionNote(): void {
    this.#actionNote = undefined;
  }

  readonly #optionBackendNodeIdEffect = Effect.fn("BrowserCdp.optionBackendNodeId")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    selectBackendNodeId: number,
    requested: RequestedOption,
    sessionId?: string,
  ): Effect.fn.Return<number, BrowserOperationError> {
    const selectObjectId = yield* this.#resolveObject(send, selectBackendNodeId, sessionId, undefined);
    if (!selectObjectId)
      return yield* browserFailure(new Error("Select element is no longer attached to the document."));
    let optionObjectId = "";
    return yield* Effect.gen({ self: this }, function* () {
      const option = yield* send(
        "Runtime.callFunctionOn",
        {
          objectId: selectObjectId,
          functionDeclaration: `function(requested) { return (${FIND_REQUESTED_OPTION})(this, requested); }`,
          arguments: [{ value: requested }],
          returnByValue: false,
        },
        sessionId,
      );
      optionObjectId = stringValue(recordValue(option.result)?.objectId);
      if (!optionObjectId) return yield* browserFailure(new Error("Requested select option is no longer available."));
      const described = yield* send("DOM.describeNode", { objectId: optionObjectId, depth: 0 }, sessionId);
      const backendNodeId = numberValue(recordValue(described.node)?.backendNodeId);
      if (!backendNodeId)
        return yield* browserFailure(new Error("Requested select option is no longer attached to the document."));
      return backendNodeId;
    }).pipe(
      Effect.ensuring(
        Effect.gen({ self: this }, function* () {
          yield* Effect.all(
            [
              optionObjectId ? send("Runtime.releaseObject", { objectId: optionObjectId }, sessionId) : Effect.void,
              send("Runtime.releaseObject", { objectId: selectObjectId }, sessionId),
            ].map((operation) => Effect.exit(operation)),
            { concurrency: "unbounded" },
          );
        }),
      ),
    );
  });

  #pageFrames() {
    return this.#attachedFrames().filter((frame) => !frame.parentSessionId);
  }

  #attachedFrames() {
    return [...this.#targetSessions].map(([targetId, target]) => ({ ...target, targetId }));
  }

  #pageTargets(limit = MAX_SNAPSHOT_FRAMES): SnapshotTarget[] {
    return [{}, ...this.#pageFrames()].slice(0, limit);
  }

  #nestedFrames() {
    return this.#attachedFrames().filter((frame) => frame.parentSessionId);
  }

  #nestedTargets(): SnapshotTarget[] {
    return this.#nestedFrames().slice(0, MAX_SNAPSHOT_FRAMES - this.#pageTargets().length);
  }

  readonly #nestedFramesContainText = Effect.fn("BrowserCdp.nestedFramesContainText")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    text: string,
    deadline: number,
  ) {
    const found = yield* Effect.forEach(
      this.#nestedTargets(),
      (frame) => readNestedFrame(pageContainsText(send, [frame], text, deadline)),
      { concurrency: "unbounded" },
    );
    return found.some((result) => Option.getOrElse(result, () => false));
  });

  #tabClosed(): boolean {
    return this.#disposed || this.#closing || this.#contents.isDestroyed();
  }

  readonly #leaseEffect = Effect.fn("BrowserCdp.lease")(function* <T>(
    this: BrowserCdpEngine,
    operation: (send: SendCommand) => Effect.Effect<T, BrowserOperationError>,
    attachFrames = true,
  ): Effect.fn.Return<T, BrowserOperationError> {
    if (this.#tabClosed()) return yield* browserFailure(new Error("Browser tab was closed."));
    if (this.#contents.isCrashed())
      return yield* browserFailure(new Error("The page of this browser tab stopped. Load it again with navigate."));
    if (!this.#contents.debugger.isAttached()) {
      yield* browserSync(() => this.#contents.debugger.attach("1.3"));
      this.#ownsDebugger = true;
      this.#clearEmulationState();
    }
    this.#activeLeases += 1;
    const inputHold = yield* BrowserInputHold;
    const cancellationsAtStart = this.#cancellations;
    const send: SendCommand = (method, params = {}, sessionId) =>
      Effect.gen({ self: this }, function* () {
        if (this.#cancellations !== cancellationsAtStart) {
          if (releasesInput(method, params) && this.#contents.debugger.isAttached())
            void this.#contents.debugger.sendCommand(method, params, sessionId).catch(() => {});
          return yield* browserFailure(new Error("Browser command was cancelled."));
        }
        const held = startsInput(method, params) ? inputHold() : null;
        if (held) return yield* browserFailure(held);
        const press = pressesMouse(method, params) ? Symbol("press") : null;
        if (press) this.#sentMousePresses.add(press);
        const keyPress =
          method === "Input.dispatchKeyEvent" && (params.type === "rawKeyDown" || params.type === "keyDown")
            ? Symbol("key-press")
            : null;
        if (keyPress) this.#sentKeyPresses.add(keyPress);
        const result = yield* browserCall(() => this.#contents.debugger.sendCommand(method, params, sessionId)).pipe(
          Effect.tapError((failure) =>
            Effect.sync(() => {
              if (sessionId !== undefined && isSessionGone(failure)) this.#forgetTargetSession(sessionId);
            }),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              if (press) this.#sentMousePresses.delete(press);
              if (keyPress) this.#sentKeyPresses.delete(keyPress);
            }),
          ),
        );
        if (!isDynamicRecord(result))
          return yield* browserFailure(new Error(`CDP ${method} returned an invalid result.`));
        return result;
      });
    return yield* Effect.gen({ self: this }, function* () {
      const watchesDialogs =
        this.#dialogWatches.size > 0 || this.#viewDialogWatches > 0 || this.#signInDialogWait !== undefined;
      if (watchesDialogs && this.#ownsDebugger && !this.#pageEnabled) {
        yield* send("Page.enable");
        this.#pageEnabled = true;
      }
      if (this.#appliedFocusEmulation !== true) {
        const generation = ++this.#focusEmulationGeneration;
        this.#appliedFocusEmulation = null;
        yield* send("Emulation.setFocusEmulationEnabled", { enabled: true });
        if (this.#focusEmulationGeneration === generation) this.#appliedFocusEmulation = true;
      }
      if (attachFrames) {
        yield* send("Target.setAutoAttach", FRAME_ATTACH).pipe(Effect.ignore);
      }
      const environment = this.#appliedEnvironment(this.#environment);
      if (environment) yield* this.#applyEnvironmentEffect(send, environment);
      if (this.#location && !this.#locationApplied) {
        yield* send("Emulation.setGeolocationOverride", {
          latitude: this.#location.latitude,
          longitude: this.#location.longitude,
          accuracy: this.#location.accuracyMeters ?? BROWSER_LOCATION_DEFAULT_ACCURACY,
        });
        this.#locationApplied = true;
      }
      return yield* operation(send);
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.#activeLeases -= 1;
          this.#releaseIdleDebugger();
          this.#restoreIdleFocus();
        }),
      ),
    );
  });

  #restoreIdleFocus(): void {
    if (!this.#idleFocusOff || this.#activeLeases > 0) return;
    setImmediate(() => {
      if (!this.#idleFocusOff || !this.#mayEmulateIdleFocus() || this.#appliedFocusEmulation === false) return;
      const generation = ++this.#focusEmulationGeneration;
      this.#appliedFocusEmulation = null;
      void this.#contents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: false }).then(
        () => {
          if (this.#focusEmulationGeneration === generation) this.#appliedFocusEmulation = false;
        },
        () => undefined,
      );
    });
  }

  #mayEmulateIdleFocus(): boolean {
    if (!this.#ownsDebugger || this.#activeLeases > 0 || this.#disposed || this.#closing) return false;
    return !this.#contents.isDestroyed() && this.#contents.debugger.isAttached();
  }

  #detachOwnedDebugger(): void {
    if (!this.#ownsDebugger) return;
    this.#ownsDebugger = false;
    this.#clearDebuggerSessions();
    if (this.#closing || this.#contents.isDestroyed() || !this.#contents.debugger.isAttached()) return;
    this.#contents.debugger.detach();
  }

  #clearEmulationState(): void {
    this.#focusEmulationGeneration += 1;
    this.#appliedFocusEmulation = null;
    this.#deviceMetricsGeneration += 1;
    this.#appliedDeviceMetrics = null;
    this.#emulatedMediaGeneration += 1;
    this.#appliedEmulatedMedia = null;
  }

  #clearDebuggerSessions(): void {
    this.#locationApplied = false;
    this.#clearEmulationState();
    this.#targetSessions.clear();
    this.#highlightSessionId = undefined;
    this.#pageEnabled = false;
    this.#chooserSessions.clear();
    this.#dropFileChooser();
    if (this.#dialog) {
      this.#dialog = undefined;
      this.#signalDialogChange();
    }
  }

  readonly #applyEnvironmentEffect = Effect.fn("BrowserCdp.applyEnvironment")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
    environment: BrowserTabEnvironment,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const scale = this.#panelScale(environment);
    if (scale !== this.#sentScale) {
      this.#sentScale = scale;
      this.#sentScaleDrawn = false;
    }
    const metricsKey =
      environment.viewport.mode === "fill"
        ? "clear"
        : `${environment.viewport.width}:${environment.viewport.height}:${environment.viewport.deviceScaleFactor}:${scale}`;
    if (this.#appliedDeviceMetrics !== metricsKey) {
      const generation = ++this.#deviceMetricsGeneration;
      this.#appliedDeviceMetrics = null;
      if (environment.viewport.mode === "fill") {
        yield* send("Emulation.clearDeviceMetricsOverride");
      } else {
        yield* send("Emulation.setDeviceMetricsOverride", {
          width: environment.viewport.width,
          height: environment.viewport.height,
          deviceScaleFactor: environment.viewport.deviceScaleFactor,
          mobile: false,
          screenWidth: environment.viewport.width,
          screenHeight: environment.viewport.height,
          scale,
        });
      }
      if (this.#deviceMetricsGeneration === generation) this.#appliedDeviceMetrics = metricsKey;
    }
    const mediaKey = `${environment.colorScheme}:${environment.reducedMotion}`;
    if (this.#appliedEmulatedMedia !== mediaKey) {
      const generation = ++this.#emulatedMediaGeneration;
      this.#appliedEmulatedMedia = null;
      const features: Array<{ name: string; value: string }> = [];
      if (environment.colorScheme !== "system") {
        features.push({ name: "prefers-color-scheme", value: environment.colorScheme });
      }
      if (environment.reducedMotion !== "system") {
        features.push({ name: "prefers-reduced-motion", value: environment.reducedMotion });
      }
      yield* send("Emulation.setEmulatedMedia", { features });
      if (this.#emulatedMediaGeneration === generation) this.#appliedEmulatedMedia = mediaKey;
    }
  });

  readonly #clearEnvironmentEffect = Effect.fn("BrowserCdp.clearEnvironment")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
  ): Effect.fn.Return<void, BrowserOperationError> {
    if (this.#appliedDeviceMetrics !== "clear") {
      const generation = ++this.#deviceMetricsGeneration;
      this.#appliedDeviceMetrics = null;
      yield* send("Emulation.clearDeviceMetricsOverride");
      if (this.#deviceMetricsGeneration === generation) this.#appliedDeviceMetrics = "clear";
    }
    if (this.#appliedEmulatedMedia !== "system:system") {
      const generation = ++this.#emulatedMediaGeneration;
      this.#appliedEmulatedMedia = null;
      yield* send("Emulation.setEmulatedMedia", { features: [] });
      if (this.#emulatedMediaGeneration === generation) this.#appliedEmulatedMedia = "system:system";
    }
  });

  setUserPanel(panel: { width: number; height: number } | null): boolean {
    const before = this.pageScale;
    this.#userPanel = panel;
    return this.pageScale !== before;
  }

  readonly refreshEnvironment = Effect.fn("BrowserCdp.refreshEnvironment")(function* (this: BrowserCdpEngine) {
    yield* this.#leaseEffect(() => Effect.void, false);
  });

  readonly #waitForPageScale = Effect.fn("BrowserCdp.waitForPageScale")(function* (
    this: BrowserCdpEngine,
    send: SendCommand,
  ) {
    if (this.#sentScaleDrawn) return;
    yield* automationContextId(send).pipe(
      Effect.flatMap((contextId) =>
        send("Runtime.evaluate", { expression: NEXT_FRAME_SCRIPT, contextId, awaitPromise: true }),
      ),
      Effect.timeoutOption(NEXT_FRAME_WAIT_MS),
      Effect.ignore,
    );
    this.#sentScaleDrawn = true;
  });

  #fittedArea(): Electron.Rectangle | undefined {
    const scale = this.pageScale;
    const viewport = this.#appliedEnvironment(this.#environment)?.viewport;
    if (scale === 1 || !viewport) return undefined;
    return { x: 0, y: 0, width: Math.floor(viewport.width * scale), height: Math.floor(viewport.height * scale) };
  }

  get pageScale(): number {
    const environment = this.#appliedEnvironment(this.#environment);
    return environment ? this.#panelScale(environment) : 1;
  }

  #panelScale({ viewport }: Pick<BrowserTabEnvironment, "viewport">): number {
    const panel = this.#userPanel;
    if (!panel || this.#liveViews > 0 || viewport.mode === "fill") return 1;
    return Math.min(1, panel.width / viewport.width, panel.height / viewport.height);
  }

  #appliedEnvironment(environment: BrowserTabEnvironment | null): BrowserTabEnvironment | null {
    const viewport = this.#viewViewports.at(-1);
    if (!viewport || environment?.viewport.mode === "custom") return environment;
    return {
      colorScheme: environment?.colorScheme ?? "system",
      reducedMotion: environment?.reducedMotion ?? "system",
      viewport: { mode: "custom", width: viewport.width, height: viewport.height, deviceScaleFactor: 0, preset: null },
    };
  }
}

function nthMissing(target: BrowserTarget, matches: number): string {
  return `${describeBrowserTarget(target)} has no match at that index: it matches ${matches} element${matches === 1 ? "" : "s"}, and nth counts from 0.`;
}

function assertTypingProgressBeforeDeadline(deadline: number | undefined, sent: number, total: number): void {
  if (deadline === undefined || Date.now() < deadline) return;
  throw new Error(
    `Browser typing timed out after ${sent} of ${total} characters reached the page. The page kept them. Read the page before sending the rest, or the repeated part is entered twice.`,
  );
}

function readViewport(metrics: CdpResult, environment: BrowserTabEnvironment): BrowserTabEnvironment["viewport"] {
  const viewport = recordValue(metrics.cssLayoutViewport);
  return {
    ...environment.viewport,
    width: Math.round(numberValue(viewport?.clientWidth) || environment.viewport.width),
    height: Math.round(numberValue(viewport?.clientHeight) || environment.viewport.height),
  };
}

function uniquePoints(points: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  const seen = new Set<string>();
  return points.filter((point) => {
    const key = `${Math.round(point.x)}:${Math.round(point.y)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const describedMatch = Effect.fn("Browser.describedMatch")(function* (
  send: SendCommand,
  objectId: string,
  location: { sessionId?: string | undefined; targetId?: string | undefined },
  name: string,
) {
  const described = yield* send("DOM.describeNode", { objectId, depth: 0 }, location.sessionId);
  const node = recordValue(described.node);
  const backendNodeId = numberValue(node?.backendNodeId);
  if (!backendNodeId) return undefined;
  return {
    backendNodeId,
    ...(location.sessionId === undefined ? {} : { sessionId: location.sessionId }),
    ...(location.targetId === undefined ? {} : { targetId: location.targetId }),
    role: fallbackRole(node ?? {}),
    name,
  } satisfies SemanticMatch;
});

const resolveInWorld = Effect.fn("Browser.resolveInWorld")(function* (
  send: SendCommand,
  backendNodeId: number,
  sessionId: string | undefined,
  contextId: number,
) {
  const node = yield* send("DOM.resolveNode", { backendNodeId, executionContextId: contextId }, sessionId);
  return { objectId: stringValue(recordValue(node.object)?.objectId), contextId };
});

const childFrameIds = Effect.fn("Browser.childFrameIds")(function* (send: SendCommand, sessionId: string | undefined) {
  return frameIds(yield* send("Page.getFrameTree", {}, sessionId)).slice(1);
});

const resolveInOwnFrame = Effect.fn("Browser.resolveInOwnFrame")(function* (
  send: SendCommand,
  backendNodeId: number,
  sessionId: string | undefined,
) {
  const top = yield* resolveInWorld(send, backendNodeId, sessionId, yield* automationContextId(send, sessionId));
  if (top.objectId) return top;
  for (const frameId of yield* childFrameIds(send, sessionId)) {
    const own = yield* frameAutomationContextId(send, frameId, sessionId).pipe(
      Effect.flatMap((contextId) => resolveInWorld(send, backendNodeId, sessionId, contextId)),
      Effect.catch(() => Effect.succeed(top)),
    );
    if (own.objectId) return own;
  }
  return top;
});

const hitActivatesTarget = Effect.fn("Browser.hitActivatesTarget")(function* (
  send: SendCommand,
  candidate: number,
  target: number,
  sessionId?: string,
  viaOwnLabel = false,
) {
  if (candidate === target) return true;
  const own = yield* resolveInOwnFrame(send, target, sessionId);
  if (!own.objectId) return false;
  const objectIds = [own.objectId];
  return yield* Effect.gen(function* () {
    const hit = yield* resolveInWorld(send, candidate, sessionId, own.contextId);
    if (!hit.objectId) return false;
    objectIds.push(hit.objectId);
    const result = yield* send(
      "Runtime.callFunctionOn",
      {
        objectId: objectIds[0],
        functionDeclaration: `function(candidate, viaOwnLabel, interactive) {
          const start = candidate instanceof CSSPseudoElement ? candidate.element : candidate;
          for (let node = start; node; node = node.assignedSlot || node.parentNode || node.host) {
            if (node === this) return true;
            if (node.localName === 'label' && node.control === this) return true;
            if (viaOwnLabel && (node.localName === 'label' || (node.nodeType === Node.ELEMENT_NODE && node.matches(interactive)))) return false;
          }
          return false;
        }`,
        arguments: [{ objectId: objectIds[1] }, { value: viaOwnLabel }, { value: INTERACTIVE_CONTENT_SELECTOR }],
        returnByValue: true,
      },
      sessionId,
    );
    return recordValue(result.result)?.value === true;
  }).pipe(
    Effect.ensuring(
      Effect.gen(function* () {
        yield* Effect.all(
          objectIds.map((objectId) => send("Runtime.releaseObject", { objectId }, sessionId).pipe(Effect.ignore)),
          { concurrency: "unbounded" },
        );
      }),
    ),
  );
});

type DomQuietMode = "watch" | "wait" | "fresh";

interface DomWatch {
  readonly contexts: ReadonlyMap<string | undefined, number>;
  readonly floorMs: number;
  readonly replaced: () => boolean;
}

const DOM_WATCH_KEY = "openbot.domQuietWatch";
const DOM_WATCH_LIFETIME_MS = 30_000;

function domQuietScript(mode: DomQuietMode, deadlineMs: number, floorMs: number): string {
  return `(() => {
  const key = Symbol.for(${JSON.stringify(DOM_WATCH_KEY)});
  let watch = globalThis[key];
  if (!watch) {
    const created = { last: performance.now(), observers: [], roots: new Set(), expiry: undefined };
    const discover = () => {
      const pending = [document];
      let scanned = 0;
      while (pending.length && scanned < ${MAX_SNAPSHOT_SCANNED_NODES}) {
        const root = pending.shift();
        if (!root) continue;
        if (!created.roots.has(root)) {
          const observer = new MutationObserver(changed);
          observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
          created.roots.add(root);
          created.observers.push(observer);
          created.last = performance.now();
        }
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        let node;
        while ((node = walker.nextNode()) && scanned < ${MAX_SNAPSHOT_SCANNED_NODES}) {
          scanned++;
          if (node.shadowRoot) pending.push(node.shadowRoot);
          if (node.localName === 'iframe' || node.localName === 'frame') {
            try { if (node.contentDocument) pending.push(node.contentDocument); } catch {}
          }
        }
      }
    };
    const changed = () => {
      created.last = performance.now();
      discover();
    };
    created.stop = () => {
      clearTimeout(created.expiry);
      for (const observer of created.observers) observer.disconnect();
      if (globalThis[key] === created) delete globalThis[key];
    };
    discover();
    globalThis[key] = created;
    watch = created;
  }
  const timersRun = !${PAGE_SCRIPTS_DISABLED};
  clearTimeout(watch.expiry);
  if (timersRun) watch.expiry = setTimeout(watch.stop, ${DOM_WATCH_LIFETIME_MS});
  if (${JSON.stringify(mode)} === 'watch') return true;
  if (${JSON.stringify(mode)} === 'fresh') watch.last = performance.now();
  const started = performance.now();
  if (!timersRun) {
    const left = Math.max(${DOM_QUIET_MS} - (started - watch.last), ${floorMs});
    if (left > 0 && left <= ${deadlineMs}) return left;
    watch.stop();
    return left <= 0;
  }
  return new Promise(resolve => {
    let quietTimer;
    let deadlineTimer;
    const done = value => {
      clearTimeout(quietTimer);
      clearTimeout(deadlineTimer);
      watch.stop();
      resolve(value);
    };
    const check = () => {
      const now = performance.now();
      const left = Math.max(${DOM_QUIET_MS} - (now - watch.last), ${floorMs} - (now - started));
      if (left <= 0) done(true);
      else quietTimer = setTimeout(check, Math.ceil(left));
    };
    deadlineTimer = setTimeout(() => done(false), ${deadlineMs});
    check();
  });
})()`;
}

const evaluateDomQuiet = Effect.fn("Browser.evaluateDomQuiet")(function* (
  send: SendCommand,
  sessionId: string | undefined,
  contextId: number,
  mode: DomQuietMode,
  deadlineMs: number,
  floorMs = 0,
) {
  const started = Date.now();
  let nextMode = mode;
  while (true) {
    const elapsedMs = Date.now() - started;
    const result = yield* send(
      "Runtime.evaluate",
      {
        expression: domQuietScript(nextMode, deadlineMs - elapsedMs, Math.max(0, Math.round(floorMs - elapsedMs))),
        contextId,
        awaitPromise: nextMode !== "watch",
        returnByValue: true,
      },
      sessionId,
    );
    const waitMs = recordValue(result.result)?.value;
    if (!isNumber(waitMs)) return result;
    yield* Effect.sleep(Math.ceil(waitMs));
    nextMode = "wait";
  }
});

const watchDomAcrossTargets = Effect.fn("Browser.watchDomAcrossTargets")(function* (
  send: SendCommand,
  captures: SnapshotTarget[],
  timeoutMs: number,
) {
  if (timeoutMs <= 0) return new Map<string | undefined, number>();
  const started = yield* Effect.all(
    captures.map((capture) =>
      Effect.gen(function* () {
        const contextId = yield* automationContextId(send, capture.sessionId);
        yield* evaluateDomQuiet(send, capture.sessionId, contextId, "watch", timeoutMs);
        const entry: [string | undefined, number] = [capture.sessionId, contextId];
        return [entry];
      }).pipe(
        Effect.timeoutOrElse({ duration: Math.floor(timeoutMs), orElse: () => Effect.succeed([]) }),
        Effect.catch(() => Effect.succeed([])),
      ),
    ),
    { concurrency: "unbounded" },
  );
  return new Map(started.flat());
});

const waitForDomQuietAcrossTargets = Effect.fn("Browser.waitForDomQuietAcrossTargets")(function* (
  send: SendCommand,
  captures: SnapshotTarget[],
  timeoutMs: number,
  watch?: DomWatch,
) {
  if (timeoutMs <= 0) return yield* browserFailure(new Error("DOM did not become quiet."));
  const deadlineMs = Math.max(1, Math.floor(timeoutMs));
  const results = yield* Effect.all(
    captures.map((capture) => {
      const fresh = Effect.gen(function* () {
        const contextId = yield* automationContextId(send, capture.sessionId);
        return yield* evaluateDomQuiet(send, capture.sessionId, contextId, "fresh", deadlineMs);
      });
      const watchedContext = watch?.contexts.get(capture.sessionId);
      const read =
        watch === undefined || watchedContext === undefined
          ? fresh
          : evaluateDomQuiet(send, capture.sessionId, watchedContext, "wait", deadlineMs, watch.floorMs).pipe(
              Effect.catch((failure) => (watch.replaced() ? Effect.fail(failure) : fresh)),
            );
      return read.pipe(
        skipGoneFrame(capture.sessionId, { result: { type: "boolean", value: true } }),
        Effect.timeoutOrElse({
          duration: deadlineMs,
          orElse: () => Effect.succeed({ result: { type: "boolean", value: false } }),
        }),
      );
    }),
    { concurrency: "unbounded" },
  );
  if (results.some((result) => recordValue(result.result)?.value !== true)) {
    return yield* browserFailure(new Error("DOM did not become quiet."));
  }
});

const SECRET_SCAN_FUNCTION = `function(secret, maskedPasswordValues, anyCase) {
  const form = (value) => anyCase ? value.toLowerCase() : value;
  const found = (value) => typeof value === 'string' && form(value).includes(form(secret));
  if (found(document.title) || found(location.href)) return true;
  const walk = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.currentNode; node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (found(node.data)) return true;
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const masked = maskedPasswordValues && node.localName === 'input' && node.type === 'password';
      if ('value' in node && !masked && found(String(node.value))) return true;
      for (const attribute of node.attributes) if (found(attribute.value)) return true;
      if (node.shadowRoot && walk(node.shadowRoot)) return true;
    }
    return false;
  };
  return walk(document);
}`;

const interceptFileChoosers = Effect.fn("Browser.interceptFileChoosers")(function* (
  send: SendCommand,
  sessionIds: readonly (string | undefined)[],
) {
  yield* Effect.forEach(
    sessionIds.flatMap((sessionId) => [
      send("Page.enable", {}, sessionId),
      send("Page.setInterceptFileChooserDialog", { enabled: true }, sessionId),
    ]),
    (command) => command.pipe(Effect.ignore),
    { concurrency: "unbounded", discard: true },
  ).pipe(Effect.timeoutOption(CHOOSER_ARM_WAIT_MS), Effect.asVoid);
});

function documentIdFunctionDeclaration(): string {
  return `function() {
    const documentNode = this.nodeType === Node.DOCUMENT_NODE ? this : this.ownerDocument;
    if (!documentNode) return null;
    const key = ${JSON.stringify(DOCUMENT_ID_PROPERTY)};
    if (typeof documentNode[key] !== 'string') {
      const values = crypto.getRandomValues(new Uint32Array(4));
      const value = Array.from(values, number => number.toString(16).padStart(8, '0')).join('');
      Object.defineProperty(documentNode, key, { value });
    }
    return documentNode[key];
  }`;
}

function documentIdsExpression(documentIds: string[]): string {
  return `(() => {
    const key = ${JSON.stringify(DOCUMENT_ID_PROPERTY)};
    const wanted = new Set(${JSON.stringify(documentIds)});
    const pending = [document];
    const seen = new Set();
    const ids = [];
    let scanned = 0;
    while (pending.length && scanned < ${MAX_SNAPSHOT_SCANNED_NODES} && wanted.size > 0) {
      const root = pending.shift();
      if (!root || seen.has(root)) continue;
      seen.add(root);
      const documentNode = root.nodeType === Node.DOCUMENT_NODE ? root : root.ownerDocument;
      if (documentNode && typeof documentNode[key] === 'string' && wanted.has(documentNode[key])) {
        ids.push(documentNode[key]);
        wanted.delete(documentNode[key]);
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let node;
      while ((node = walker.nextNode()) && scanned < ${MAX_SNAPSHOT_SCANNED_NODES}) {
        scanned++;
        if (node.shadowRoot) pending.push(node.shadowRoot);
        if (node.localName === 'iframe' || node.localName === 'frame') {
          try { if (node.contentDocument) pending.push(node.contentDocument); } catch {}
        }
      }
    }
    return { ids, complete: wanted.size === 0 || scanned < ${MAX_SNAPSHOT_SCANNED_NODES} };
  })()`;
}
const waitForDocumentSignal = Effect.fn("Browser.waitForDocumentSignal")(
  (contents: WebContents, timeoutMs: number, ready: () => boolean) =>
    Effect.callback<boolean>((resume) => {
      let timer: NodeJS.Timeout | undefined;
      const cleanup = () => {
        clearTimeout(timer);
        contents.off("dom-ready", check);
        contents.off("did-stop-loading", check);
        contents.off("destroyed", closed);
      };
      const finish = (value: boolean) => {
        cleanup();
        resume(Effect.succeed(value));
      };
      const closed = () => finish(true);
      const check = () => {
        if (contents.isDestroyed() || ready()) finish(true);
      };
      timer = setTimeout(() => finish(false), timeoutMs);
      contents.on("dom-ready", check);
      contents.on("did-stop-loading", check);
      contents.once("destroyed", closed);
      check();
      return Effect.sync(cleanup);
    }),
);

const waitForPageSignal = Effect.fn("Browser.waitForPageSignal")((contents: WebContents, timeoutMs: number) =>
  Effect.callback<void>((resume) => {
    let timer: NodeJS.Timeout;
    const cleanup = () => {
      clearTimeout(timer);
      contents.off("did-stop-loading", signal);
      contents.off("did-navigate-in-page", signal);
    };
    const signal = () => {
      cleanup();
      resume(Effect.void);
    };
    timer = setTimeout(signal, timeoutMs);
    contents.once("did-stop-loading", signal);
    contents.once("did-navigate-in-page", signal);
    return Effect.sync(cleanup);
  }),
);

function unchangedSince(
  record: TargetRecord,
  previousTargets: ReadonlyMap<string, TargetRecord>,
  previousRevision: number | undefined,
  ref: string,
  revision: number,
): number {
  if (previousRevision === undefined) return revision;
  const previous = previousTargets.get(`${previousRevision}${ref.slice(ref.indexOf(":"))}`);
  if (!previous || elementBody(previous.element) !== elementBody(record.element)) return revision;
  return previous.unchangedSince ?? previousRevision;
}
