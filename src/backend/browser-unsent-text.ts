import type { WebContents } from "electron";
import { liveFrames } from "./browser-live-frames";
import type { SentBody } from "./browser-page-requests";

const USER_EDITS_WORLD = 1_020;
const PRESS_TO_SEND_MS = 5_000;
const MIN_SENT_TEXT_LENGTH = 6;

const HELD_TEXT_FUNCTION = `(element) => {
  const role = element.getAttribute("role") ?? "";
  if (role === "searchbox" || role === "combobox" || element.closest("[role=search], search")) return false;
  const text = element.isContentEditable
    ? element.textContent
    : element.localName === "textarea" || (element.localName === "input" && /^(?:text|email|url|tel|number)$/.test(element.type))
      ? element.value
      : "";
  return typeof text === "string" && text.replace(/[\\s\\u200b\\ufeff]/g, "") !== "";
}`;

const FIELD_TEXT_FUNCTION = `(element) =>
  String((element.isContentEditable ? element.textContent : element.value) ?? "").trim()`;

const WATCH_EDITS_SCRIPT = `(() => {
  if (globalThis.openbotUserEdits) return;
  const edited = new Map();
  const edits = { edited, pressedAt: 0 };
  globalThis.openbotUserEdits = edits;
  const recordEdit = (event) => {
    let field = event.composedPath()[0];
    if (!(field instanceof HTMLElement)) return;
    while (field !== document.body && field.parentElement?.isContentEditable && field.isContentEditable)
      field = field.parentElement;
    edited.set(field, { editedAt: Date.now() });
  };
  const recordTrustedEdit = (event) => {
    if (event.isTrusted) recordEdit(event);
  };
  addEventListener("input", recordTrustedEdit, true);
  addEventListener("drop", recordTrustedEdit, true);
  addEventListener("paste", recordEdit, true);
  addEventListener("beforeinput", (event) => {
    if (event.composedPath()[0].isContentEditable) recordTrustedEdit(event);
  }, true);
  addEventListener("keydown", (event) => {
    const target = event.composedPath()[0];
    if (event.isTrusted && event.key === "Enter" && target?.localName === "input") edited.delete(target);
  }, true);
  addEventListener("submit", (event) => {
    for (const element of edited.keys()) if (event.target.contains(element)) edited.delete(element);
  }, true);
  addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    const button = event.composedPath().find((node) =>
      node instanceof Element && node.matches("button, a, [role=button], [role=menuitem], input[type=button], input[type=submit], input[type=image]"));
    if (!button || button.isContentEditable || button.closest("[role=toolbar], [role=tab], [aria-pressed]")) return;
    edits.pressedAt = Date.now();
  }, true);
})()`;

const EDITED_TEXT_SCRIPT = `(() => {
  const heldText = ${HELD_TEXT_FUNCTION};
  const fieldText = ${FIELD_TEXT_FUNCTION};
  const edited = globalThis.openbotUserEdits?.edited;
  if (!edited) return false;
  for (const [element, { sentText }] of edited) {
    if (!element.isConnected) {
      edited.delete(element);
      continue;
    }
    if (heldText(element) && fieldText(element) !== sentText) return true;
  }
  return false;
})()`;

const SENT_TEXT_FUNCTION = `(body, startedAt) => {
  const fieldText = ${FIELD_TEXT_FUNCTION};
  const edits = globalThis.openbotUserEdits;
  if (!edits || startedAt < edits.pressedAt || startedAt - edits.pressedAt > ${PRESS_TO_SEND_MS}) return;
  const sources = [body];
  try {
    sources.push(decodeURIComponent(body.replaceAll("+", " ")));
  } catch {}
  const sent = sources.map((source) => source.replace(/\\r\\n?/g, "\\n"));
  const escaped = (text) => JSON.stringify(text).slice(1, -1);
  for (const [element, edit] of edits.edited) {
    if (edit.editedAt > edits.pressedAt) continue;
    const text = fieldText(element);
    if (text.length < ${MIN_SENT_TEXT_LENGTH}) continue;
    const forms = [text, escaped(text), escaped(escaped(text))];
    if (sent.some((source) => forms.some((form) => source.includes(form)))) edit.sentText = text;
  }
}`;

const FRAME_TEXT_SCRIPT = `(() => {
  const heldText = ${HELD_TEXT_FUNCTION};
  for (const element of document.querySelectorAll("input, textarea")) {
    if (element.value !== element.defaultValue && heldText(element)) return true;
  }
  return document.body !== null && (document.designMode === "on" || document.body.isContentEditable) && heldText(document.body);
})()`;

export function watchUserEdits(contents: WebContents): void {
  if (contents.isDestroyed()) return;
  void contents
    .executeJavaScriptInIsolatedWorld(USER_EDITS_WORLD, [{ code: WATCH_EDITS_SCRIPT }])
    .catch(() => undefined);
}

export function releaseSentText(contents: WebContents, { text, startedAt }: SentBody): void {
  if (contents.isDestroyed()) return;
  const code = `(${SENT_TEXT_FUNCTION})(${JSON.stringify(text)}, ${startedAt})`;
  void contents.executeJavaScriptInIsolatedWorld(USER_EDITS_WORLD, [{ code }]).catch(() => undefined);
}

export async function pageHoldsUnsentText(contents: WebContents): Promise<boolean> {
  if (contents.isDestroyed() || contents.mainFrame.isDestroyed()) return false;
  const mainFrame = contents.mainFrame;
  const childFrames = liveFrames(contents).filter((frame) => frame !== mainFrame);
  return Promise.any([
    requireHeldText(contents.executeJavaScriptInIsolatedWorld(USER_EDITS_WORLD, [{ code: EDITED_TEXT_SCRIPT }])),
    ...childFrames.map((frame) => requireHeldText(frame.executeJavaScript(FRAME_TEXT_SCRIPT))),
  ]).then(
    () => true,
    () => false,
  );
}

async function requireHeldText(answer: Promise<unknown>): Promise<void> {
  if ((await answer) !== true) throw new Error("The frame holds no unsent text.");
}
