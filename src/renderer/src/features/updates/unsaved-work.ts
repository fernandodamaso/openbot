import { UNSAVED_WORK_KINDS, type UnsavedWorkKind } from "@openbot/contracts/ipc";
import { type Accessor, createEffect, createUniqueId, onCleanup } from "solid-js";
import { updatesPort } from "./updates-port";

const RECHECK_MS = 5_000;
const NOT_LOST_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "search",
  "submit",
]);
const NOT_LOST_ROLES = new Set(["combobox", "searchbox"]);

const sources = new Map<string, readonly UnsavedWorkKind[]>();
let reported: string | null = null;

function report(): void {
  if (!("openbot" in window)) return;
  const active = new Set([...sources.values()].flat());
  const kinds = UNSAVED_WORK_KINDS.filter((kind) => active.has(kind));
  const next = kinds.join();
  if (next === reported) return;
  reported = next;
  updatesPort()
    .update.setUnsavedWork(kinds)
    .catch(() => {
      if (reported === next) reported = null;
    });
}

function setUnsavedWork(source: string, kinds: readonly UnsavedWorkKind[]): void {
  if (kinds.length === 0) sources.delete(source);
  else sources.set(source, kinds);
  report();
}

export function reportUnsavedWork(source: string, kinds: Accessor<readonly UnsavedWorkKind[]>): void {
  createEffect(kinds, (active) => setUnsavedWork(source, active));
  onCleanup(() => setUnsavedWork(source, []));
}

export function reportUnsavedEdits(edited: Accessor<boolean>): void {
  reportUnsavedWork(`edits:${createUniqueId()}`, () => (edited() ? ["edit"] : []));
}

export function reportUnsavedVoice(recording: Accessor<boolean>): void {
  reportUnsavedWork(`voice:${createUniqueId()}`, () => (recording() ? ["voice"] : []));
}

type EditedField = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

function editedField(event: Event): EditedField | null {
  const target = event.composedPath()[0];
  if (!(target instanceof HTMLElement)) return null;
  const field =
    target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
      ? target
      : target.closest<HTMLElement>("[contenteditable='true'], [contenteditable='plaintext-only']");
  if (!field || field.closest("[data-draft-saved]")) return null;
  if (NOT_LOST_ROLES.has(field.getAttribute("role") ?? "")) return null;
  return field instanceof HTMLInputElement && NOT_LOST_INPUT_TYPES.has(field.type) ? null : field;
}

function savedItself(field: EditedField): boolean {
  return field.closest<HTMLElement>("[data-own-save]")?.dataset.ownSave === "done" && document.activeElement !== field;
}

function fieldText(field: EditedField): string {
  return field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
    ? field.value
    : (field.textContent ?? "").trim();
}

export function trackUnsavedEdits(): void {
  const textBefore = new WeakMap<EditedField, string>();
  const edited = new Set<EditedField>();
  let timer: ReturnType<typeof setInterval> | undefined;

  function evaluate(): void {
    for (const field of edited) {
      const before = field.isContentEditable ? "" : (textBefore.get(field) ?? "");
      if (!field.isConnected || fieldText(field) === before || savedItself(field)) edited.delete(field);
    }
    setUnsavedWork("edits", edited.size > 0 ? ["edit"] : []);
    if (edited.size > 0) timer ??= setInterval(evaluate, RECHECK_MS);
    else {
      clearInterval(timer);
      timer = undefined;
    }
  }

  function onFocus(event: Event): void {
    const field = editedField(event);
    if (field && !edited.has(field)) textBefore.set(field, fieldText(field));
  }

  function onInput(event: Event): void {
    const field = editedField(event);
    if (!field) return;
    edited.add(field);
    evaluate();
  }

  document.addEventListener("focusin", onFocus, true);
  document.addEventListener("input", onInput, true);
  onCleanup(() => {
    document.removeEventListener("focusin", onFocus, true);
    document.removeEventListener("input", onInput, true);
    clearInterval(timer);
    setUnsavedWork("edits", []);
  });
}
