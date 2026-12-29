import { createSignal, flush } from "solid-js";

let focused: (() => boolean) | undefined;

function readDocumentFocused(): boolean {
  return document.hasFocus() && document.visibilityState !== "hidden";
}

export function documentFocused(): boolean {
  if (typeof window === "undefined") return false;
  if (!focused) {
    const [current, setCurrent] = createSignal(readDocumentFocused());
    const sync = () => flush(() => setCurrent(readDocumentFocused()));
    window.addEventListener("focus", sync);
    window.addEventListener("blur", () => flush(() => setCurrent(false)));
    document.addEventListener("visibilitychange", sync);
    focused = current;
  }
  return focused();
}
