import type { AppWindowView } from "@openbot/ui/features/account/window-drawing";
import { createEffect } from "solid-js";
import { nextStartupLook } from "./startup-look";
import {
  avatarSignatures,
  drawWindowPictures,
  missesPictures,
  readAppWindow,
  readRememberedWindow,
  showsPage,
  showsSheet,
  takeDrawnPictures,
  withoutSources,
} from "./startup-window-reader";
import { readSavedWindow, saveWindow, timesForgotten } from "./startup-window-store";

const REMEMBER_AFTER_MS = 5000;
const REMEMBER_IDLE_LIMIT_MS = 4000;
const REMEMBER_AGAIN_MS = 10_000;
const FEWEST_MARKS = 8;
const REMEMBER_ROUNDS = 4;

export function startupWindow(serverId?: string): AppWindowView {
  const saved = readSavedWindow();
  const fits = saved !== null && (serverId === undefined || saved.serverId === serverId);
  return {
    drawing: fits ? saved.drawing : null,
    nextLook: nextStartupLook,
    shows: showsSheet,
    showsPage,
    read: readAppWindow,
    drawPictures: drawWindowPictures,
  };
}

function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback !== "function") {
    const timer = window.setTimeout(run, 0);
    return () => window.clearTimeout(timer);
  }
  const handle = window.requestIdleCallback(run, { timeout: REMEMBER_IDLE_LIMIT_MS });
  return () => window.cancelIdleCallback(handle);
}

function readFinishedWindow() {
  if (document.querySelector(".app-loading") || !showsPage()) return undefined;
  const found = readRememberedWindow();
  const marks = found?.sheets.reduce((count, sheet) => count + sheet.marks.length, 0) ?? 0;
  return marks >= FEWEST_MARKS ? found : undefined;
}

function windowContextKey(): string {
  const root = document.documentElement;
  const frame = document.querySelector<HTMLElement>(".app-frame");
  const activeRow = document.querySelector<HTMLElement>(".sidebar .agent-row-active");
  const title = document.querySelector<HTMLElement>(".conversation-title-heading");
  const selectedTab = document.querySelector<HTMLElement>('.agent-threads-tab[aria-selected="true"]');
  const sidePanel = document.querySelector<HTMLElement>(".side-panel, .settings-panel");
  const sidebarRows = document.querySelectorAll(".sidebar .agent-row").length;
  const threadTabs = document.querySelectorAll(".agent-threads-tab").length;
  return [
    window.innerWidth,
    window.innerHeight,
    window.location.pathname,
    window.location.search,
    window.location.hash,
    root.getAttribute("data-openbot-color-scheme") ?? "",
    root.getAttribute("data-openbot-window-glass") ?? "",
    root.className,
    root.style.cssText,
    frame?.getAttribute("data-narrow-pane") ?? "",
    frame?.getAttribute("data-window-page") ?? "",
    frame?.className ?? "",
    activeRow?.getAttribute("data-agent-id") ?? activeRow?.textContent?.trim() ?? "",
    title?.textContent?.trim() ?? "",
    sidebarRows,
    threadTabs,
    selectedTab?.getAttribute("data-thread-id") ?? "",
    sidePanel ? sidePanel.className : "",
    avatarSignatures(),
  ].join("|");
}

export function createStartupWindowMemory(shownServer: () => string | null): void {
  createEffect(shownServer, (serverId) => {
    if (serverId === null) return;
    let stopped = false;
    let rounds = 0;
    let readAt = Number.NEGATIVE_INFINITY;
    let savedComplete = false;
    let savedKey: string | undefined;
    const forgotten = timesForgotten(serverId);
    let cancelIdle: (() => void) | undefined;
    let timer: number | undefined;

    const mayRemember = () => !stopped && forgotten === timesForgotten(serverId);

    function rememberWhenIdle(): void {
      cancelIdle?.();
      cancelIdle = whenIdle(() => void remember());
    }

    function rememberIn(delay: number): void {
      window.clearTimeout(timer);
      timer = window.setTimeout(rememberWhenIdle, delay);
    }

    function handleBlur(): void {
      if (savedComplete && savedKey === windowContextKey()) return;
      rememberIn(Math.max(0, readAt + REMEMBER_AGAIN_MS - performance.now()));
    }

    async function remember(): Promise<void> {
      readAt = performance.now();
      const keyBefore = windowContextKey();
      const found = readFinishedWindow();
      if (found) await drawWindowPictures(found);
      if (!mayRemember() || serverId === null) return;
      rounds += 1;
      const contextUnchanged = windowContextKey() === keyBefore;
      const complete = Boolean(found && !missesPictures(found));
      if ((!complete || !contextUnchanged) && rounds < REMEMBER_ROUNDS) rememberIn(REMEMBER_AFTER_MS);
      if (!found || !contextUnchanged) {
        if (!contextUnchanged) {
          savedComplete = false;
          savedKey = undefined;
        }
        return;
      }
      saveWindow({
        serverId,
        drawing: { width: found.width, height: found.height, sheets: withoutSources(found) },
      });
      savedComplete = complete;
      savedKey = complete ? keyBefore : undefined;
    }

    function rememberNow(): void {
      const key = windowContextKey();
      const found = mayRemember() ? readFinishedWindow() : undefined;
      if (!found || serverId === null || !takeDrawnPictures(found)) return;
      saveWindow({
        serverId,
        drawing: { width: found.width, height: found.height, sheets: withoutSources(found) },
      });
      const complete = !missesPictures(found);
      savedComplete = complete;
      savedKey = complete ? key : undefined;
    }

    function handleVisibility(): void {
      if (document.visibilityState === "hidden") rememberNow();
    }

    rememberIn(REMEMBER_AFTER_MS);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("pagehide", rememberNow);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      cancelIdle?.();
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("pagehide", rememberNow);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  });
}
