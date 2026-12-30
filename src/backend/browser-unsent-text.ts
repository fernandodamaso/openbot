import type { WebContents } from "electron";
import { liveFrames } from "./browser-live-frames";

const USER_EDITS_WORLD = 1_020;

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

const WATCH_EDITS_SCRIPT = `(() => {
  if (globalThis.openbotUserEdits) return;
  const edited = new Set();
  globalThis.openbotUserEdits = edited;
  const recordEdit = (event) => {
    let field = event.composedPath()[0];
    if (!(field instanceof HTMLElement)) return;
    while (field !== document.body && field.parentElement?.isContentEditable && field.isContentEditable)
      field = field.parentElement;
    edited.add(field);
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
    for (const element of edited) if (event.target.contains(element)) edited.delete(element);
  }, true);
})()`;

const EDITED_TEXT_SCRIPT = `(() => {
  const heldText = ${HELD_TEXT_FUNCTION};
  const edited = globalThis.openbotUserEdits;
  if (!edited) return false;
  for (const element of edited) {
    if (!element.isConnected) {
      edited.delete(element);
      continue;
    }
    if (heldText(element)) return true;
  }
  return false;
})()`;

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
