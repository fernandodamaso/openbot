import type { AppFormat, AppTextKey, AppTranslate, TranslatedLocale } from "@openbot/i18n";
import { localeDirection } from "@openbot/i18n";
import ballLilac from "@openbot/ui/assets/plush/ball-lilac.webp?inline";
import ballMint from "@openbot/ui/assets/plush/ball-mint.webp?inline";
import ballPink from "@openbot/ui/assets/plush/ball-pink.webp?inline";
import bodyLilac from "@openbot/ui/assets/plush/body-lilac.webp?inline";
import eyeLeft from "@openbot/ui/assets/plush/eye-left.webp?inline";
import eyeRight from "@openbot/ui/assets/plush/eye-right.webp?inline";
import { Effect } from "effect";
import { BrowserWindow, nativeTheme } from "electron";
import type { DatabaseReadProgress } from "../backend/agent-data/agent-database-protocol";
import { escapeHtml } from "../backend/html-text";
import { lockedDataPagePreferences } from "./locked-data-page";

const PARTITION = "openbot-database-check";
const SHOW_DELAY_MS = 1_000;
const PAINT_DEADLINE_MS = 250;
const OPEN_DEADLINE_MS = 2_000;

const STEP_LABELS = {
  reading: "startup.databaseReading",
  updating: "startup.databaseUpdating",
  checking: "startup.databaseChecking",
} as const satisfies Record<string, AppTextKey>;

export type DatabaseStartStep = keyof typeof STEP_LABELS;

export interface DatabaseStartWindowOptions {
  locale: TranslatedLocale;
  translate: AppTranslate;
  format: AppFormat;
  iconPath: string;
  showWithoutFocus: boolean;
}

export interface DatabaseStartWindow {
  showStep(step: DatabaseStartStep): Effect.Effect<void>;
  showStepNow(step: DatabaseStartStep): Effect.Effect<void>;
  showReadProgress(progress: DatabaseReadProgress): void;
  close(): void;
}

interface PageState {
  status: string;
  amount: string;
  percent: number | null;
}

export function createDatabaseStartWindow(options: DatabaseStartWindowOptions): DatabaseStartWindow {
  let window: BrowserWindow | null = null;
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let state = pageState(options, "reading", null);

  const cancelShow = () => {
    clearTimeout(showTimer);
    showTimer = undefined;
  };
  const showLater = () => {
    if (window || showTimer) return;
    showTimer = setTimeout(() => {
      window = createWindow(options, state);
    }, SHOW_DELAY_MS);
  };
  const push = async (next: PageState): Promise<void> => {
    state = next;
    if (!window || window.isDestroyed()) return;
    await window.webContents.executeJavaScript(applyStateScript(next)).catch(() => undefined);
  };

  return {
    showStep: (step) =>
      Effect.suspend(() => {
        if (step === "updating") cancelShow();
        else showLater();
        const painted = push(pageState(options, step, null));
        return Effect.promise(() => Promise.race([painted, wait(PAINT_DEADLINE_MS)]));
      }),
    showStepNow: (step) =>
      Effect.suspend(() => {
        cancelShow();
        window ??= createWindow(options, pageState(options, step, null));
        const opening = !window.isDestroyed() && !window.isVisible();
        const shown = opening ? untilShown(window) : Promise.resolve();
        const painted = Promise.all([shown, push(pageState(options, step, null))]);
        return Effect.promise(() => Promise.race([painted, wait(opening ? OPEN_DEADLINE_MS : PAINT_DEADLINE_MS)]));
      }),
    showReadProgress: (progress) => {
      void push(pageState(options, "reading", progress));
    },
    close: () => {
      cancelShow();
      if (window && !window.isDestroyed()) window.destroy();
    },
  };
}

function untilShown(window: BrowserWindow): Promise<void> {
  return new Promise((done) => window.once("show", () => done()));
}

function wait(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

function pageState(
  { translate, format }: DatabaseStartWindowOptions,
  step: DatabaseStartStep,
  progress: DatabaseReadProgress | null,
): PageState {
  const status = translate(STEP_LABELS[step]);
  if (!progress || progress.totalBytes === 0) return { status, amount: "", percent: null };
  const { readBytes, totalBytes } = progress;
  return {
    status,
    amount: translate("startup.databaseReadAmount", {
      read: format.fileSizeAmount(readBytes, totalBytes),
      total: format.fileSize(totalBytes),
    }),
    percent: Math.floor((readBytes / totalBytes) * 100),
  };
}

function applyStateScript(state: PageState): string {
  return `(({ status, amount, percent }) => {
  const bar = document.querySelector(".bar");
  document.querySelector(".status").textContent = status;
  document.querySelector(".amount").textContent = amount;
  bar.setAttribute("aria-label", status);
  bar.classList.toggle("moving", percent === null);
  if (percent === null) bar.removeAttribute("aria-valuenow");
  else bar.setAttribute("aria-valuenow", String(percent));
  bar.firstElementChild.style.width = percent === null ? "" : percent + "%";
  return new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(() => painted(true))));
})(${JSON.stringify(state)})`;
}

function createWindow(options: DatabaseStartWindowOptions, state: PageState): BrowserWindow {
  const window = new BrowserWindow({
    width: 440,
    height: 340,
    useContentSize: true,
    resizable: false,
    minimizable: true,
    maximizable: false,
    fullscreenable: false,
    show: false,
    center: true,
    title: options.translate("startup.databaseTitle"),
    icon: options.iconPath,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#141414" : "#f5f5f6",
    autoHideMenuBar: true,
    webPreferences: lockedDataPagePreferences(PARTITION),
  });
  window.setMenuBarVisibility(false);
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.on("will-navigate", (event) => event.preventDefault());
  window.once("ready-to-show", () => {
    if (window.isDestroyed()) return;
    if (options.showWithoutFocus) window.showInactive();
    else window.show();
  });
  void window
    .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(databaseStartPage(options, state))}`)
    .catch(() => undefined);
  return window;
}

function databaseStartPage({ locale, translate }: DatabaseStartWindowOptions, state: PageState): string {
  const title = escapeHtml(translate("startup.databaseTitle"));
  const body = escapeHtml(translate("startup.databaseBody"));
  const status = escapeHtml(state.status);
  const value = state.percent === null ? "" : ` aria-valuenow="${state.percent}"`;
  const width = state.percent === null ? "" : ` style="width: ${state.percent}%"`;
  return `<!doctype html>
<html lang="${escapeHtml(locale)}" dir="${localeDirection(locale)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>${title}</title>
<style>
:root { color-scheme: light dark; --text: #141414; --muted: #6b6b70; --surface: #f5f5f6; --track: rgba(20, 20, 20, 0.1); --fill: #3a3a3c; }
@media (prefers-color-scheme: dark) { :root { --text: #ffffff; --muted: #979797; --surface: #141414; --track: rgba(255, 255, 255, 0.08); --fill: #dcdcdc; } }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body { background: var(--surface); color: var(--text); font: 14px/20px system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-user-select: none; user-select: none; cursor: default; }
main { display: flex; height: 100%; flex-direction: column; align-items: center; justify-content: space-between; padding: 32px; text-align: center; }
h1 { font-size: 16px; line-height: 22px; margin: 0 0 4px; font-weight: 600; }
p { margin: 0; color: var(--muted); }
img { display: block; width: 100%; -webkit-user-drag: none; }
.plush { display: flex; flex-direction: column; align-items: center; gap: 25px; }
.mascot { position: relative; width: 84px; transform-origin: 50% 100%; }
.eyes, .eyes img { position: absolute; inset: 0; }
.eyes img { transform-origin: 35.6% 48.1%; }
.eyes img + img { transform-origin: 64.4% 48.1%; }
.balls { display: flex; gap: 7px; }
.balls img { width: 17px; transform-origin: 50% 100%; }
.progress { width: 100%; }
.bar { height: 3px; overflow: hidden; border-radius: 999px; background: var(--track); }
.fill { height: 100%; border-radius: inherit; background: var(--fill); transition: width 160ms cubic-bezier(0.23, 1, 0.32, 1); }
.moving .fill { transition: none; animation: pulse 2.4s ease-in-out infinite; }
.line { display: flex; justify-content: space-between; gap: 12px; margin-top: 8px; color: var(--muted); font-size: 13px; line-height: 18px; text-align: start; }
.amount { font-variant-numeric: tabular-nums; white-space: nowrap; }
@media (prefers-reduced-motion: no-preference) {
.mascot { animation: breathe 3.2s ease-in-out infinite; }
.eyes { animation: follow 1.2s ease-in-out 700ms infinite; }
.eyes img { animation: blink 5.2s ease-in-out 1.8s infinite; }
.balls img { animation: bounce 1.2s ease-in-out 700ms infinite; }
.balls img:nth-child(2) { animation-delay: 850ms; }
.balls img:nth-child(3) { animation-delay: 1s; }
.moving .fill { width: 35%; animation: travel 1.4s cubic-bezier(0.77, 0, 0.175, 1) infinite; }
.moving .fill:dir(rtl) { animation-name: travel-rtl; }
}
@keyframes breathe { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.012, 0.978); } }
@keyframes blink { 0%, 93%, 100% { transform: scaleY(1); } 96% { transform: scaleY(0.1); } }
@keyframes pulse { 0%, 100% { opacity: 0.2; } 50% { opacity: 0.6; } }
@keyframes travel { from { transform: translateX(-100%); } to { transform: translateX(286%); } }
@keyframes travel-rtl { from { transform: translateX(100%); } to { transform: translateX(-286%); } }
@keyframes follow { 0%, 18%, 100% { transform: translate(-2.6px, 1.8px); } 32% { transform: translate(0, 1.8px); } 46%, 70% { transform: translate(2.6px, 1.8px); } }
@keyframes bounce { 0%, 50%, 60%, 100% { transform: none; } 22% { transform: translateY(-110%) scale(0.95, 1.06); } 42% { transform: scale(1.14, 0.84); } }
</style>
</head>
<body>
<main>
<div class="plush" aria-hidden="true">
<div class="mascot"><img src="${bodyLilac}" alt=""><div class="eyes"><img src="${eyeLeft}" alt=""><img src="${eyeRight}" alt=""></div></div>
<div class="balls"><img src="${ballLilac}" alt=""><img src="${ballMint}" alt=""><img src="${ballPink}" alt=""></div>
</div>
<div><h1>${title}</h1><p>${body}</p></div>
<div class="progress">
<div class="bar${state.percent === null ? " moving" : ""}" role="progressbar" aria-label="${status}" aria-valuemin="0" aria-valuemax="100"${value}><div class="fill"${width}></div></div>
<div class="line"><span class="status" aria-live="polite">${status}</span><span class="amount">${escapeHtml(state.amount)}</span></div>
</div>
</main>
</body>
</html>`;
}
