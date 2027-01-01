import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { isIP } from "node:net";
import { basename, extname, join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type {
  AgentBrowserProfile,
  BrowserBounds,
  BrowserControlState,
  BrowserElementNote,
  BrowserElementNotesChange,
  BrowserHttpSignInInput,
  BrowserImageMode,
  BrowserJsonValue,
  BrowserLocation,
  BrowserNavigationDirection,
  BrowserPermissionAnswer,
  BrowserPreview,
  BrowserProxyFailure,
  BrowserSecretRequest,
  BrowserSiteMemory,
  BrowserSnapshot,
  BrowserTab,
  BrowserTarget,
  BrowserTeachStep,
  BrowserViewTarget,
  BrowserVisibilityInput,
} from "@openbot/contracts/ipc";
import { isHttpSignInOrigin } from "@openbot/contracts/local-network-host";
import { decodeURIComponentSafely, isNumber, isString } from "@openbot/contracts/runtime-values";
import type { BrowserSignInStorage } from "@openbot/contracts/team-protocol/browser-sign-in-storage-v1";
import {
  type BrowserSignInCookie,
  browserSignInCookieFitsHost,
} from "@openbot/contracts/team-protocol/browser-sign-in-v1";
import {
  BROWSER_VIEW_CONTEXT_MENU_URL_MAX_LENGTH,
  type BrowserViewContextMenu,
  type BrowserViewCursor,
  type BrowserViewDialog,
  type BrowserViewViewport,
} from "@openbot/contracts/team-protocol/browser-view-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, redactText, toLogValue } from "@openbot/logging";
import { Deferred, Effect, Exit, Fiber, Option, Result, Scope, Semaphore } from "effect";
import {
  type AuthenticationResponseDetails,
  type AuthInfo,
  app,
  BaseWindow,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  clipboard,
  type Event as ElectronEvent,
  screen as electronScreen,
  type Input,
  Menu,
  type NativeImage,
  nativeImage,
  type OnCompletedListenerDetails,
  type OnHeadersReceivedListenerDetails,
  type Rectangle,
  type Session,
  session,
  type WebContents,
  WebContentsView,
  type WebContentsWillRedirectEventParams,
  webContents,
  webFrameMain,
} from "electron";
import { getDomain } from "tldts";
import { writeJsonFileAtomically } from "./atomic-json-file";
import type { BrowserCardFillResult } from "./browser-card-fill";
import {
  BrowserCdpEngine,
  type BrowserFileChooserReport,
  type BrowserScreencastFrame,
  type BrowserScreencastOptions,
  type BrowserUploadAssignment,
  type BrowserViewportInput,
  LEAVE_REFUSED_NOTE,
  NAVIGATION_REFUSED,
  SECURE_ENTRY_TIMEOUT_MS,
  SNAPSHOT_NAVIGATED_MESSAGE,
  type SnapshotReadResult,
  SUBMIT_BUTTON_WAIT_MS,
} from "./browser-cdp";
import { CardValueScrub } from "./browser-cdp-snapshot";
import type { BrowserConnection } from "./browser-challenge";
import { refuseCookieBanners, stopCookieBanners } from "./browser-consent";
import { BrowserControlSessions } from "./browser-control-sessions";
import { browserViewCursor } from "./browser-cursor";
import { BrowserDiagnostics } from "./browser-diagnostics";
import {
  type BrowserOperationError,
  browserCall,
  browserFailure,
  browserSync,
  pageLoadFailure,
  SIGN_IN_QUESTION_CANCELLED,
  SUBMIT_BUTTON_NOT_READY,
  secureInputFailure,
} from "./browser-effects";
import { BrowserElementNotePicker } from "./browser-element-notes";
import {
  type BrowserHostTab,
  type BrowserPreviewPage,
  currentPageWithoutQuery,
  currentTabUrl,
  hasHistoryEntry,
  type KeepQueueBlocked,
  restoreFocusTakenByPage,
  restoreWebContentsFocus,
  type ScriptedCache,
  settleHeldSignIn,
  toPublicTab,
} from "./browser-host-tab";
import { BrowserHintRequests, sessionBrowserUserAgent } from "./browser-identity";
import { liveFrames } from "./browser-live-frames";
import { alwaysLocationKey, BrowserLocationRequests, EVERY_LOCATION_OWNER, locationOwner } from "./browser-location";
import {
  closeAfterPageLeaves,
  describeBrowserTarget,
  isCommittedNavigationTimeout,
  isPageKeptOpen,
  isSlowShownPage,
  isTabClosedDuringNavigation,
  isUncommittedNavigationTimeout,
  NAVIGATION_TIMEOUT_MS,
  type NavigationEnd,
  navigateAndWait,
  navigationTimeoutBeforeCommit,
  opensNewDocument,
  waitForLoading,
  waitForPageLoad,
} from "./browser-navigation";
import { BrowserPageRequests, type PageRequestDetails } from "./browser-page-requests";
import {
  appLinkScheme,
  browserLoadOptions,
  browserRequestHeaders,
  browserSignInCookieFitsSite,
  diagnosticUrl,
  isAllowedBrowserPermission,
  isAllowedMainUrl,
  logUrlHost,
  normalizeBrowserUrl,
  preferredBrowserLanguageCodes,
  withoutFragment,
} from "./browser-policy";
import {
  type BrowserProxyRelay,
  openBrowserProxyRelay,
  type RelayExit,
  type RelayExitFailure,
  type RelaySiteRefusal,
  serverFallbackExit,
  socksExit,
} from "./browser-profiles/browser-proxy-relay";
import type { BrowserProxyConnection } from "./browser-profiles/browser-proxy-store";
import { BrowserRecorder, recordingFrameSize } from "./browser-recorder";
import { endRenderer } from "./browser-renderer-exit";
import {
  BROWSER_PAGE_CRASH_KEPT,
  BROWSER_PAGE_CRASH_RELOADED,
  BROWSER_SCRIPT_USER_CONTROL_ERROR,
  type BrowserScriptResult,
  type BrowserStepOutcome,
  runBrowserScript,
} from "./browser-script";
import { headersKeepingSessionCookies, keptSessionCookieExpiration } from "./browser-session-cookies";
import {
  type BrowserContextMenuItem,
  browserContextMenuItems,
  EDITABLE_FOCUS_SCRIPT,
  isBrowserViewShortcut,
  isCloseBrowserTabShortcut,
  isCollapseBrowserShortcut,
  isGlobalSearchShortcut,
  isToggleDevToolsShortcut,
} from "./browser-shortcuts";
import { type DeliveredSnapshotPayload, deliverSnapshot, fullSnapshotPayload } from "./browser-snapshot-delivery";
import {
  agentBrowserSessionKey,
  type BrowserTabEnvironment,
  type BrowserTabOwner,
  type BrowserTabSession,
  browserTabPartition,
  defaultBrowserEnvironment,
  isPersistableBrowserUrl,
  persistentBrowserUrl,
  publicBrowserEnvironment,
  readBrowserState,
  reownStoredBrowserTab,
  resolveEnvironment,
  SCRIPTED_SITE_LIMIT,
  type StoredBrowserEnvironment,
  type StoredBrowserStateV2,
  type StoredScriptedSites,
  storedBrowserEnvironment,
  storedSessionFields,
  storedTabSession,
} from "./browser-state";
import {
  type ActionResultReader,
  BrowserDialogTurn,
  type BrowserFillFieldsResult,
  BrowserSiteMemories,
  BrowserTabConnection,
  BrowserToolHold,
  BrowserToolQueueWait,
  BrowserUserControlHeld,
  boundEngineOperation,
  type DialogTabResult,
  dialogTabResult,
  enqueueTabOperation,
  hasCurrentImage,
  isTimeoutError,
  markImageTaken,
  OwnerApprovalWait,
  passImageOn,
  readActionSnapshot,
  readActionStatus,
  readTabSnapshot,
  remainingTime,
  runTabAction,
  runTabEvaluation,
  runTabFillFields,
  skipActionResult,
} from "./browser-tab-operations";
import {
  type BrowserCardFill,
  type BrowserCardVault,
  type BrowserDynamicToolHooks,
  type BrowserInputCall,
  type BrowserToolTurn,
  type BrowserUserControlWait,
  browserInputAction,
  browserToolTimeout,
  cardFillKey,
} from "./browser-tool-actions";
import { repairBrowserToolInput } from "./browser-tool-input";
import {
  BROWSER_SCRIPT_DEFAULT_TIMEOUT_MS,
  BROWSER_SCRIPT_EVALUATE_MAX_BYTES,
  BROWSER_SCRIPT_MAX_STEPS,
  type BrowserStep,
  type BrowserToolArguments,
  type BrowserToolCall,
  parseBrowserToolArguments,
  parseBrowserToolCall,
} from "./browser-tools";
import { pageHoldsUnsentText, releaseSentText, watchUserEdits } from "./browser-unsent-text";
import { coalescedPasses } from "./coalesced-passes";
import { downloadFileName, uniqueDownloadPath } from "./download-path";
import { runCauseEffect } from "./effect-boundary";
import type { HostMemoryKind, HostProcessLimit } from "./host-memory";
import {
  BROWSER_VALUE_MORE,
  BROWSER_VALUE_TEXT_LIMIT,
  boundedScriptValue,
  cutModelText,
  cutStringValue,
} from "./model-text-limit";
import { isWebProtocol, websiteMatchesOrigin } from "./password-vault";
import { allowPinchZoom, blockPinchZoom } from "./pinch-zoom";
import { openSessionPages, PrivateSessionPool } from "./private-session-pool";
import type { DynamicToolCallParams, DynamicToolResult } from "./protocol";
import { isRecord, TEXT_ONLY_MODEL_IMAGE_NOTE } from "./protocol";
import { stepPlace, stepText, type UserBrowsingStep } from "./user-browsing-log";
import type { VaultCardSecret } from "./vault-items";

interface BrowserHostEvents {
  changed: [tabs: BrowserTab[], activeTabId: string | null];
  controlChanged: [state: BrowserControlState];
  documentChanged: [tabId: string, documentIds: ReadonlySet<string>];
  siteVisited: [visit: BrowserSiteVisit];
}

export interface BrowserSiteVisit {
  tabId: string;
  hostname: string;
  actor: "agent" | "user";
  agentId: string | null;
}

type CaptureFormat = "compact" | "png";

const RECENT_PRESS_MS = 60_000;
const CARD_COVER_WAIT_MS = 10_000;
const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"]);
const MAX_ENCODED_CAPTURE_PIXELS = 4_194_304;
const MIN_CAPTURE_SIDE = 64;
const PHOTO_CAPTURE_JPEG_QUALITY = 85;
const PHOTO_CAPTURE_MIN_PNG_TO_JPEG_BYTES = 3;
const DOCUMENT_ENUMERATION_TIMEOUT_MS = 10_000;
const PREVIEW_STALE_AFTER_MS = 1_000;
const PAGE_CHANGE_INTERVAL_MS = 250;
const PERSIST_STATE_DEBOUNCE_MS = 1_000;
const PERSIST_STATE_MAX_WAIT_MS = 5_000;
const VIEW_FRAME_QUALITY = 85;
const VIEW_FRAME_MAX_WIDTH = 1_280;
const VIEW_FRAME_MAX_HEIGHT = 800;
const VIEW_FRAME_LIMIT = 2_048;
const VIEW_FRAME_MAX_PIXELS = 2_048 * 1_080;

function viewFrameBox(
  asked: BrowserViewViewport | undefined,
): Pick<BrowserScreencastOptions, "maxWidth" | "maxHeight" | "tallPageMaxHeight"> {
  if (!asked)
    return {
      maxWidth: VIEW_FRAME_MAX_WIDTH,
      maxHeight: VIEW_FRAME_MAX_HEIGHT,
      tallPageMaxHeight: VIEW_FRAME_LIMIT,
    };
  const maxWidth = Math.min(VIEW_FRAME_LIMIT, Math.max(VIEW_FRAME_MAX_WIDTH, Math.round(asked.width)));
  const tallest = Math.max(VIEW_FRAME_MAX_HEIGHT, Math.floor(VIEW_FRAME_MAX_PIXELS / maxWidth));
  return {
    maxWidth,
    maxHeight: Math.min(VIEW_FRAME_LIMIT, tallest, Math.max(VIEW_FRAME_MAX_HEIGHT, Math.round(asked.height))),
    tallPageMaxHeight: Math.min(VIEW_FRAME_LIMIT, Math.round(asked.height)),
  };
}
const TAB_SET_TOOLS: ReadonlySet<string> = new Set(["open", "list_tabs", "status"]);
const VIEW_CONTEXT_MENU_MS = 1_500;
const DIALOG_ACTION_WAIT_MS = 10_000;
const OPEN_REDIRECT_WAIT_MS = 5_000;
const AGENT_OPEN_LOAD_TIMEOUT_MS = 30_000;
const PROFILE_PROXY_TIMEOUT_MS = 30_000;
const AGENT_OPEN_SETTLE_MS = 5_000;
const HELD_SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const HELD_SIGN_IN_RESULT_WAIT_MS = 3_000;
const MAX_HELD_SIGN_IN_REQUESTS = 4;
const SIGN_IN_STORAGE_WRITE_TIMEOUT_MS = 5_000;
const SIGN_IN_STORAGE_WORLD = 1_021;
const SERVICE_WORKER_CLEAR_WAIT_MS = 10_000;
const SITE_CLEAR_HOLD_MS = 5_000;
const UNKNOWN_WORKER = "unknown";
const SHARED_BROWSER_PARTITION = "openbot-browser";
const SITE_DATA_STORAGES = [
  "cookies",
  "filesystem",
  "indexdb",
  "localstorage",
  "serviceworkers",
  "cachestorage",
] satisfies NonNullable<Parameters<Session["clearStorageData"]>[0]>["storages"];
const OPEN_REDIRECT_READS = 2;
const TOOL_QUEUE_WAIT_MS = 120_000;
const USER_CONTROL_WAIT_MS = 10 * 60_000;
const CLOSE_QUEUE_WAIT_MS = 10_000;
const CLOSED_PAGE_DRAIN_MS = 2_000;
const FORWARDED_KEY_CODES: Partial<Record<string, string>> = { ArrowLeft: "Left", ArrowRight: "Right" };
const MAX_ACTIVE_DOWNLOADS = 4;
const MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024;
const DOWNLOAD_TOO_LARGE =
  "Download stopped: the file is larger than 2 GiB, the download limit of this browser. No file was saved. The user can download it in their own web browser.";
const DOWNLOAD_STALL_MS = 5 * 60_000;
const DOWNLOAD_STALLED =
  "Download stopped: the site sent no data for several minutes. No file was saved. Try again. When it stops again, the user can download it in their own web browser.";
const MAX_DOWNLOAD_NOTES = 20;

interface BrowserDownloadNote {
  tab: Pick<BrowserHostTab, "id" | "ownerThreadId" | "ownerAgentId" | "sharedThreadIds">;
  threadId: string | null;
  text: string;
}

export interface BrowserViewOptions {
  onCursor?: (cursor: BrowserViewCursor) => void;
  viewport?: BrowserViewViewport;
  frameSize?: BrowserViewViewport;
  onPageCopy?: (text: string) => void;
  onDialog?: (dialog: BrowserViewDialog | null) => void;
}

function menuAddress(value: string): string | undefined {
  if (!value || value.length > BROWSER_VIEW_CONTEXT_MENU_URL_MAX_LENGTH) return undefined;
  return /^https?:\/\//iu.test(value) ? value : undefined;
}

function viewContextMenu(
  items: readonly BrowserContextMenuItem[],
  linkUrl: string,
  srcUrl: string,
): BrowserViewContextMenu {
  const link = menuAddress(linkUrl);
  const image = menuAddress(srcUrl);
  return {
    items: items.filter(
      (item): item is BrowserViewContextMenu["items"][number] =>
        item !== "separator" &&
        (item !== "copy-link" || link !== undefined) &&
        (item !== "copy-image-address" || image !== undefined),
    ),
    ...(link === undefined ? {} : { link }),
    ...(image === undefined ? {} : { image }),
  };
}
const IDLE_TAB_SLEEP_MS = 15 * 60_000;
const LOW_MEMORY_TAB_SLEEP_MS = 5 * 60_000;
const IDLE_TAB_SWEEP_MS = 60_000;
const MAX_IDLE_AWAKE_TABS = 3;
const AWAKE_TAB_GRACE_MS = 2 * 60_000;
const IDLE_TAB_FREEZE_MS = 2 * 60_000;
const TURN_END_TAB_FREEZE_MS = 15_000;
const IDLE_TAB_CLOSE_MS = 60 * 60_000;
const ROOM_TAB_IDLE_MS = 2 * 60_000;
const GLOBAL_BROWSER_TAB_LIMIT = INPUT_LIMITS.browserTabs * 2;
const UNSENT_TEXT_CHECK_MS = 2_000;
const IDLE_UNLOAD_NOTE =
  "Note: this tab was not used for some time, so its page was unloaded to free memory and loaded again from its address. Scripts that you injected, page variables, form input and the tab history from before are gone. Set them up again if you need them. An idle tab unloads sooner when several other tabs are open: close the tabs that you no longer need.";
const READING_STEPS: ReadonlySet<BrowserStep["action"]> = new Set(["evaluate", "sleep", "snapshot", "wait_for"]);
const EVALUATION_LOADING_NOTE =
  "Note: the page was still loading when an evaluation returned, so its value shows the page as it was then. If the content that you need is not there yet, wait for its text or element with wait_for, then evaluate again.";
const PAGE_CLOSED_TAB_ERROR = (tabId: string) =>
  `Browser tab ${tabId} is closed: the page in it closed its own tab (a script of the site called window.close()). The browser did not fail. Open the address again if you need the page. A site that closes its tab each time does not let an automated browser use it.`;
const IDLE_CLOSED_TAB_ERROR = (tabId: string) =>
  `Browser tab ${tabId} is closed: OpenBot closed it because no one used it for some time, to free memory. The browser did not fail. Open the address again if you still need the page.`;
const ROOM_CLOSED_TAB_ERROR = (tabId: string) =>
  `Browser tab ${tabId} is closed: OpenBot closed it to make room for a new tab, because the browser reached its tab limit and this tab was the one used least recently. The browser did not fail. Open the address again if you still need the page.`;
const PERSON_CLOSED_TAB_ERROR = (tabId: string) =>
  `Browser tab ${tabId} is closed: a person closed it in the OpenBot browser. The browser did not fail. Open the address again if you still need the page.`;
const SETTINGS_CLOSED_TAB_ERROR = (tabId: string) =>
  `Browser tab ${tabId} is closed: a change to the browser profile, proxy or site data in OpenBot settings closed it, together with the other open tabs of that profile. The browser did not fail. Open the address again if you still need the page.`;
const OPENER_CLOSED_TAB_ERROR = (tabId: string) =>
  `Browser tab ${tabId} is closed: it was a pop-up, and the tab that opened it closed, so it closed too. The browser did not fail. Open the address again if you still need the page.`;
const CLOSED_TAB_ERRORS = {
  page: PAGE_CLOSED_TAB_ERROR,
  idle: IDLE_CLOSED_TAB_ERROR,
  room: ROOM_CLOSED_TAB_ERROR,
  person: PERSON_CLOSED_TAB_ERROR,
  settings: SETTINGS_CLOSED_TAB_ERROR,
  opener: OPENER_CLOSED_TAB_ERROR,
} as const;
type ClosedTabReason = keyof typeof CLOSED_TAB_ERRORS;
export type BrowserTabCloseReason = Extract<ClosedTabReason, "person" | "settings">;
type RunningTabOwners = { threadIds: ReadonlySet<string>; agentIds: ReadonlySet<string> };
const PAGE_CLOSED_TAB_LIMIT = 32;
const PROXY_ERROR_LIST: readonly (readonly [name: string, code: number, failure: BrowserProxyFailure])[] = [
  ["net::ERR_PROXY_CONNECTION_FAILED", -130, "unreachable"],
  ["net::ERR_SOCKS_CONNECTION_FAILED", -120, "unreachable"],
  ["net::ERR_TUNNEL_CONNECTION_FAILED", -111, "unreachable"],
  ["net::ERR_PROXY_AUTH_UNSUPPORTED", -115, "signIn"],
  ["net::ERR_PROXY_AUTH_REQUESTED", -127, "signIn"],
  ["net::ERR_PROXY_AUTH_REQUESTED_WITH_NO_CONNECTION", -134, "signIn"],
  ["net::ERR_PROXY_CERTIFICATE_INVALID", -136, "unreachable"],
  ["net::ERR_MANDATORY_PROXY_CONFIGURATION_FAILED", -131, "unreachable"],
];
const EMPTY_RESPONSE_ERROR_CODE = -324;
const PROXY_ROUTE = /^(?:PROXY|HTTPS|SOCKS[45]?|QUIC)\s/u;
const PROXY_ERRORS = new Map(PROXY_ERROR_LIST.map(([name, , failure]) => [name, failure]));
const PROXY_ERROR_CODES = new Map(PROXY_ERROR_LIST.map(([, code, failure]) => [code, failure]));

function chromiumErrorCode(text: string): number | undefined {
  const code = /\((-\d+)\)/u.exec(text)?.[1];
  return code === undefined ? undefined : Number(code);
}

function proxyErrorInText(text: string): BrowserProxyFailure | undefined {
  const name = /\bERR_[A-Z_]+/u.exec(text)?.[0];
  if (name !== undefined) return PROXY_ERRORS.get(`net::${name}`);
  const code = chromiumErrorCode(text);
  return code === undefined ? undefined : PROXY_ERROR_CODES.get(code);
}

function processLimitText(limit: number, detail: string): string {
  return sourceText("error.backend.browserProcessLimit", { limit, detail });
}

function agentNavigationFailure(failure: BrowserOperationError): BrowserOperationError {
  return isPageKeptOpen(failure) ? browserFailure(new Error(NAVIGATION_REFUSED)) : failure;
}

function navigationLoadFailure(failure: BrowserOperationError): BrowserOperationError {
  return isTabClosedDuringNavigation(failure) || isSlowShownPage(failure) ? failure : pageLoadFailure(failure);
}

function certificateLoadFailure(failure: BrowserOperationError): BrowserOperationError {
  const code = chromiumErrorCode(String(failure.cause));
  return code !== undefined && code <= -200 && code > -300
    ? browserFailure(new Error(sourceText("error.backend.browserCertificateUntrusted")))
    : failure;
}

const PROXY_SIGN_IN_ANSWERS = 8;
const PAGE_PART_PROXY_NOTE_INTERVAL = 19;

const PROXY_NOT_REACHED_ERROR = "net::ERR_PROXY_CONNECTION_FAILED";

function pagePartProxyNote(cause: string, action: string): string {
  return `A part of this page, such as a script, a picture or a frame, did not load because ${cause}. If the page works, ignore this. If the page stays incomplete or on a loading screen, tell the user to ${action}. OpenBot has no ad blocker.`;
}

const PAGE_PART_SYSTEM_PROXY_NOTE = pagePartProxyNote(
  "the proxy in the settings of the computer that runs OpenBot does not answer",
  "check the proxy settings of that computer and any VPN or proxy app on it",
);

const PAGE_PART_COMPUTER_PROXY_NOTE = pagePartProxyNote(
  "the computer that this browser profile sends its traffic through is offline",
  "check that this computer is on and that OpenBot runs on it",
);

function pagePartProfileProxyNote(host: string): string {
  return pagePartProxyNote(
    `the proxy ${host} of this browser profile does not answer`,
    "check this proxy, or to select a browser profile with no proxy in the agent settings",
  );
}

function proxyRules(proxy: Extract<BrowserProxyConnection, { kind: "address" }>): string {
  return `${proxy.scheme}://${proxy.host}:${proxy.port}`;
}

function sentThroughEveryProfileComputer(proxy: BrowserProxyConnection | null): boolean {
  return proxy?.kind === "computer" && proxy.everyProfile === true;
}

type ComputerProxy = Extract<BrowserProxyConnection, { kind: "computer" }>;

interface AppliedProxy {
  key: string;
  tabSession: BrowserTabSession | undefined;
  proxy: BrowserProxyConnection | null;
  signIn: { host: string; port: number; username: string; password: string } | null;
  relay: BrowserProxyRelay | null;
}

const logger = createOpenBotLogger("browser-host");
const BROWSER_WEB_PREFERENCES = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false,
  webviewTag: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  backgroundThrottling: false,
  focusOnNavigation: false,
};

const SHOWS_VIEWS_IN_BACKGROUND = process.platform === "linux";
const SECURE_SUBMIT_ALERT_LIMIT = 3;
const NEW_DOCUMENT_WAIT_MS = 5_000;

function newDocumentWaitMs(error: BrowserOperationError, sinceTypedMs: number): number {
  if (secureInputFailure(error)?.reason !== SUBMIT_BUTTON_NOT_READY) return NEW_DOCUMENT_WAIT_MS;
  return Math.min(NEW_DOCUMENT_WAIT_MS, Math.max(0, SUBMIT_BUTTON_WAIT_MS - sinceTypedMs));
}

const SCREENSHOT_TIMED_OUT = "Browser screenshot timed out.";
const APP_DRAWING_CHECK_AFTER_MS = 5_000;
const PAGE_ALERT_ACCEPTED = "The page showed an alert. OpenBot pressed OK so the app stays usable. Alert text: ";
const PAGE_PROMPT_REFUSED_MARKER = "openbot:page-prompt-refused";
const ELECTRON_PROMPT_ERROR = "prompt() is not supported.";
const PAGE_PROMPT_CANCELED =
  "The page asked for text in a prompt() pop-up. The OpenBot browser cannot show this pop-up, so the page got Cancel and may have continued without the text. Do not try this action again. Check the page before you report the result. If the step is not done or needs the text, tell the user to do it in their own browser.";
const PAGE_PROMPT_FAILED =
  "The page asked for text in a prompt() pop-up. The OpenBot browser cannot show this pop-up, so the page did not get the text and its action did not finish. Do not try this action again. Tell the user to do this step in their own browser.";

function keepSubmitAlert(alerts: string[], message: string): void {
  alerts.push(message);
  if (alerts.length > SECURE_SUBMIT_ALERT_LIMIT) alerts.shift();
}

function alertTextWithoutSecrets(
  alerts: readonly string[],
  secrets: readonly string[],
  anyCase: boolean,
): string | undefined {
  if (alerts.length === 0) return undefined;
  const scrub = new CardValueScrub();
  for (const value of secrets) scrub.addDocumentSecret(value, false, anyCase);
  return alerts.map((text) => scrub.text(text)).join("\n");
}

function neutralDownloadName(suggested: string, holdsSecret: (name: string) => boolean): string {
  const extension = extname(suggested);
  const kept = holdsSecret(basename(suggested, extension)) && !holdsSecret(extension) ? extension : "";
  return downloadFileName(`download-${Date.now()}${kept}`);
}

export function createBackgroundWindow(): BaseWindow {
  const window = new BaseWindow({
    show: false,
    ...(process.platform === "win32" ? { type: "toolbar" } : {}),
    ...(process.platform === "linux" ? { type: "notification" } : {}),
    frame: false,
    transparent: true,
    hasShadow: false,
    focusable: false,
    skipTaskbar: true,
    hiddenInMissionControl: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
  });
  window.setIgnoreMouseEvents(true);
  window.setOpacity(0);
  if (process.platform === "darwin") window.excludedFromShownWindowsMenu = true;
  return window;
}

function keepNewPagesDrawing(contents: WebContents): void {
  if (process.platform !== "win32") return;
  contents.on("did-navigate", () => contents.setBackgroundThrottling(false));
}

const MIN_HIDDEN_VIEWPORT = { width: 800, height: 600 };
const ONE_PIXEL = { x: 0, y: 0, width: 1, height: 1 };
const HELD_FRAME_PAUSE_MS = 250;
const IDLE_HELD_FRAME_PAUSE_MS = 500;
const MAX_HELD_FRAME_PAUSE_MS = 1_000;
const FRAME_HOLD_ACTIVITY_MS = 5_000;
const MAX_CONCURRENT_FRAME_CAPTURES = 1;
const CHROME_TOOLBAR_HEIGHT = 85;

interface DormantRestoredTab {
  id: string;
  requestedUrl: string;
  ownerThreadId: string | null;
  ownerAgentId: string | null;
  environment: BrowserTabEnvironment;
  tabSession?: BrowserTabSession;
  sharedThreadIds?: Set<string>;
  openedByPerson?: boolean;
  kept?: boolean;
  lastUsedAt: number;
  focusOnVisible: boolean;
  pendingToolTurns?: Map<string, string>;
  lastToolChat?: { threadId: string; at: number };
}

function browserWebPreferences(preload: string | undefined) {
  return preload === undefined
    ? BROWSER_WEB_PREFERENCES
    : { ...BROWSER_WEB_PREFERENCES, preload, nodeIntegrationInSubFrames: true };
}

export interface AgentScriptTab {
  tabId: string | null;
  ownerAgentId: string | null;
}

export type BrowserSecretOutcome =
  | "submitted"
  | "takeover"
  | "address-blocked"
  | "page-stayed"
  | "page-stayed-password-kept";

export interface PreparedBrowserSecret {
  request: BrowserSecretRequest;
  agentScriptedOrigin: boolean;
  agentScriptTabs: AgentScriptTab[];
  vaultFillable: boolean;
  newPassword: boolean;
  withCode: boolean;
  submit(secret: string, vault: boolean, code?: string): Effect.Effect<BrowserSecretOutcome, BrowserOperationError>;
  pageAlert(): string | undefined;
  cancel(): void;
}

type BrowserAction = BrowserToolArguments<"act">["action"];

type BrowserToolName = BrowserToolCall["tool"];
type BrowserToolCallOf<Name extends BrowserToolName> = Extract<BrowserToolCall, { tool: Name }>;
type BrowserToolHandlers = {
  [Name in BrowserToolName]: (
    call: BrowserToolCallOf<Name>,
    params: DynamicToolCallParams,
    hooks: BrowserDynamicToolHooks,
  ) => Effect.Effect<DynamicToolResult, BrowserOperationError>;
};

function runBrowserTool<Name extends BrowserToolName>(
  handlers: BrowserToolHandlers,
  tool: Name,
  call: BrowserToolCallOf<Name>,
  params: DynamicToolCallParams,
  hooks: BrowserDynamicToolHooks,
): Effect.Effect<DynamicToolResult, BrowserOperationError> {
  return handlers[tool](call, params, hooks);
}

const PAYMENT_APPROVED = "Approved by the owner or within the card limits. Do not ask to approve this payment again.";
const RECORDING_ENDED_BEFORE_SECRET =
  "OpenBot ended this recording before a password, code or card entry, so that the value is not in the video. The video shows the steps before it. To record the next steps, call recording_start. On a page that received the value, it works only after the tab opens a new page.";
const AGENT_CODE_CARD_FILL =
  "Card fill is unavailable while a script from evaluate can still run in this page or in another open page of this site. First close each other tab of this site or navigate it to another site, also a popup or opener tab where you did not run evaluate. A tab of another chat or agent can also block the fill, and list_tabs does not show it: when no other tab of this site is in list_tabs, ask the user to close the other tabs of this site. Then reload this page with navigate direction=reload, not with evaluate or by opening its address again, take a fresh snapshot, and call fill_card again, or use request_takeover.";

function frameOrigins(contents: WebContents): string[] {
  return liveFrames(contents).map((frame) => frame.origin);
}

function markScriptedOrigin(tab: BrowserHostTab, origin: string): void {
  const origins = tab.scriptedOrigins ?? new Set<string>();
  origins.add(origin);
  tab.scriptedOrigins = origins;
}

function markScriptedCacheOrigin(tab: BrowserHostTab, origin: string): void {
  const origins = tab.scriptedCacheOrigins ?? new Set<string>();
  origins.add(origin);
  tab.scriptedCacheOrigins = origins;
}

function hasScriptMark(tab: BrowserHostTab, origin: string): boolean {
  return [tab.scriptedOrigins, tab.workerExposedOrigins, tab.scriptedCacheOrigins].some((marks) => marks?.has(origin));
}

function markWorkerExposedOrigin(tab: BrowserHostTab, origin: string): void {
  const origins = tab.workerExposedOrigins ?? new Set<string>();
  origins.add(origin);
  tab.workerExposedOrigins = origins;
}

function reloadFromNetwork<A, E>(
  tab: BrowserHostTab,
  load: (initiate: () => boolean) => Effect.Effect<A, E>,
): Effect.Effect<A, E> {
  return load(() => {
    tab.networkReloadRequested = true;
    tab.contents.reloadIgnoringCache();
    return true;
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        delete tab.networkReloadRequested;
      }),
    ),
  );
}

function urlOrigin(value: string): string | null {
  return URL.canParse(value) ? new URL(value).origin : null;
}

function webPageOrigin(value: string): string | null {
  const url = URL.parse(value);
  return url && isWebProtocol(url) ? url.origin : null;
}

function tabStorageOrigins(tab: BrowserHostTab): Set<string> {
  const { contents } = tab;
  if (contents.isDestroyed() || contents.mainFrame.isDestroyed()) return new Set();
  const page = webPageOrigin(contents.mainFrame.origin);
  if (page === null) return new Set();
  const site = originSite(page);
  return new Set(
    frameOrigins(contents).filter((origin) => webPageOrigin(origin) !== null && originSite(origin) === site),
  );
}

function confirmsSave({ method, statusCode, responseHeaders }: OnCompletedListenerDetails): boolean {
  const names = new Set(Object.keys(responseHeaders ?? {}).map((name) => name.toLowerCase()));
  if (names.has("precognition") || names.has("precognition-success")) return false;
  if (statusCode === 201) return names.has("location");
  return (statusCode === 204 || statusCode === 205) && (method === "PUT" || method === "PATCH");
}

function ownSiteRequest(tab: BrowserHostTab, url: string): boolean {
  if (tab.contents.isDestroyed()) return false;
  const page = webPageOrigin(tab.contents.getURL());
  const target = webPageOrigin(url);
  return page !== null && target !== null && originSite(page) === originSite(target);
}

function originSite(origin: string): string {
  const { protocol, hostname } = new URL(origin);
  return `${protocol}//${getDomain(hostname, { allowPrivateDomains: true }) ?? hostname}`;
}

function cookieSentToHost(cookie: Electron.Cookie, host: string): boolean {
  const domain = (cookie.domain ?? "").replace(/^\./u, "").toLowerCase();
  return domain === host || (!cookie.hostOnly && domain.includes(".") && host.endsWith(`.${domain}`));
}

function cookieUrl(cookie: Electron.Cookie, host: string): string {
  return `${cookie.secure ? "https" : "http"}://${host}${cookie.path ?? "/"}`;
}

function urlCarriesSecret(url: string, secret: string, anyCase = false): boolean {
  if (anyCase) return urlCarriesSecret(url.toLowerCase(), secret.toLowerCase());
  if (url.includes(secret)) return true;
  try {
    if (decodeURIComponent(url.replaceAll("+", " ")).includes(secret)) return true;
  } catch {}
  try {
    return [...new URL(url).searchParams.values()].some((value) => value.includes(secret));
  } catch {
    return false;
  }
}

function urlValueIs(url: string, secret: string): boolean {
  if (!URL.canParse(url)) return false;
  const parsed = new URL(url);
  return [
    ...parsed.searchParams.values(),
    ...new URLSearchParams(parsed.hash.slice(1)).values(),
    ...parsed.pathname.split("/").map(decodeURIComponentSafely),
  ].includes(secret);
}

function keptSecretIn(tab: BrowserHostTab, url: string): boolean {
  return (
    tab.keptSecrets?.some((secret) =>
      secret.length >= 8 ? urlCarriesSecret(url, secret) : urlValueIs(url, secret),
    ) === true
  );
}

function rejectTakeoverTool(): Effect.Effect<DynamicToolResult, BrowserOperationError> {
  return Effect.fail(
    browserFailure(new Error("Browser takeover is handled by the agent service, not the browser host.")),
  );
}

export interface BrowserUserBrowsing {
  enabled(): boolean;
  record(agentId: string, step: Omit<UserBrowsingStep, "at">): void;
}

export type BrowserUserControlHolder = { kind: "local" } | { kind: "member"; memberId: string; sessionId: string };

const TEACH_MAX_STEPS = 200;
const TEACH_MAX_DURATION_MS = 10 * 60 * 1000;
interface BrowserTeachRecording {
  holder: BrowserUserControlHolder;
  startedAt: number;
  steps: BrowserTeachStep[];
}
function sameUserControlHolder(left: BrowserUserControlHolder, right: BrowserUserControlHolder): boolean {
  if (left.kind === "local" || right.kind === "local") return left.kind === right.kind;
  return left.sessionId === right.sessionId && left.memberId === right.memberId;
}
export type BrowserUserControlOwner =
  | { kind: "local" }
  | { kind: "session"; sessionId: string }
  | { kind: "member"; memberId: string };

export interface BrowserMainPage {
  tabId: string;
  bounds: Rectangle;
  zoomFactor: number;
}

function drivenByAgent(state: BrowserControlState, tab: BrowserHostTab): boolean {
  return state.sessions.some(
    (session) => session.tabId === tab.id || (session.tabId === null && session.threadId === tab.ownerThreadId),
  );
}

function activelyDrivenByAgent(state: BrowserControlState, tab: BrowserHostTab): boolean {
  return state.sessions.some((session) => session.tabId === tab.id);
}

const THIS_CHAT = "this chat";
const NO_CHAT = "none";
const OTHER_CHAT_TABS_NOTE =
  "Check the chat field before you use a tab. When otherChatWorking is true, another chat is using the tab or used it in the last 2 minutes. Do not navigate, type in, or close it. Open a new tab or wait.";
const OTHER_CHAT_WORKING_MS = 120_000;

function otherChatTabsNote(count: number, listsTabsUnderAt: boolean): string {
  const one = count === 1;
  const unavailable = `${count} more ${one ? "tab of this agent is" : "tabs of this agent are"} open in its other chats, and this chat cannot use ${one ? "it" : "them"}.`;
  return listsTabsUnderAt
    ? `${unavailable} To give a tab to this chat, ask the user to type @ in the message box of this chat, select the tab under "Browser tabs", and send the message.`
    : `${unavailable} The user cannot give a tab to this chat. When the user gave the address, open it in this chat now. Otherwise, offer to open the page again in this chat, or to continue in your own chat in OpenBot. A page that you open again starts fresh: unsaved text and an unfinished sign-in stay in the other tab.`;
}

type ToolTab = BrowserTab & { chat: string; otherChatWorking?: true };

export interface BrowserAgentChat {
  agentId: string;
  sideThread: { taskId: string; title: string } | null;
}

function answersHttpSignInPrompt(input: BrowserHttpSignInInput, promptOrigin: string): boolean {
  if ("cancel" in input) return true;
  return input.origin === undefined ? promptOrigin.startsWith("https:") : input.origin === promptOrigin;
}

const CAPTCHA_SCREENSHOT_HINT = " To see a CAPTCHA, call screenshot without a ref.";

export class BrowserHost {
  readonly #window: BrowserWindow | null;
  readonly #session: Session;
  readonly #tabSessions = new Map<string, Session>();
  readonly #browserProfile: (agentId: string) => AgentBrowserProfile;
  readonly #profileExists: (profileId: string) => boolean;
  readonly #agentChat: (threadId: string) => BrowserAgentChat | null;
  readonly #profileProxy: (profileId: string) => BrowserProxyConnection | null;
  readonly #onProxyStatusChanged: () => void;
  readonly #everyProfileComputer: () => ComputerProxy | null;
  readonly #serverHost: boolean;
  readonly #computerExit: (memberId: string) => RelayExit;
  readonly #computerOnline: (memberId: string) => boolean;
  readonly #computerName: (memberId: string) => string | null;
  readonly #appliedProxies = new Map<string, AppliedProxy>();
  readonly #proxyLock = Semaphore.makeUnsafe(1);
  readonly #proxyFailures = new Map<string, { failure: BrowserProxyFailure; memberId: string | null }>();
  readonly #proxySignInRefused = new WeakSet<BrowserHostTab>();
  readonly #pagePartProxyNotes = new WeakMap<
    BrowserHostTab,
    { document: number; clears: number; errorsSinceNote: number }
  >();
  readonly #quitShortcut: (input: Input) => boolean;
  readonly #appStoppedDrawing: Effect.Effect<boolean>;
  readonly #siteMemories: (agentId: string, hostname: string) => BrowserSiteMemory[];
  readonly #userBrowsing: BrowserUserBrowsing | null;
  readonly #hideFromWindowSwitchers: (window: BaseWindow) => void;
  readonly #downloadsRoot: string;
  readonly #statePath: string;
  #stateWritePath: string;
  readonly #tabs = new Map<string, BrowserHostTab>();
  readonly #dormantTabs = new Map<string, DormantRestoredTab>();
  readonly #tabOrder: string[] = [];
  readonly #materializing = new Map<string, Deferred.Deferred<BrowserHostTab, BrowserOperationError>>();
  readonly #recordingOpsPending = new Map<string, number>();
  #visibilityGeneration = 0;
  #activeTabGeneration = 0;
  readonly #closingTabDrains = new Map<
    string,
    { tab: BrowserHostTab; drain: Fiber.Fiber<void, BrowserOperationError> }
  >();
  readonly #listeners = new Set<(...args: BrowserHostEvents["changed"]) => void>();
  readonly #documentListeners = new Set<(...args: BrowserHostEvents["documentChanged"]) => void>();
  readonly #siteVisitListeners = new Set<(...args: BrowserHostEvents["siteVisited"]) => void>();
  readonly #controls = new BrowserControlSessions();
  readonly #frameHolds = new WeakMap<WebContents, symbol>();
  readonly #frameHoldActive = new Set<WebContents>();
  readonly #frameHoldLimit = Semaphore.makeUnsafe(MAX_CONCURRENT_FRAME_CAPTURES);
  readonly #elementNotes = new BrowserElementNotePicker(() => this.#emitChanged());
  readonly #reservedDownloadPaths = new Set<string>();
  #downloadNotes: BrowserDownloadNote[] = [];
  #activeDownloads = 0;
  readonly #downloadStallMs: number;
  readonly #downloadStallTimers = new Set<NodeJS.Timeout>();
  readonly #recorder: BrowserRecorder;
  readonly #privateSessions = new PrivateSessionPool("openbot-private");
  readonly #pageRequests = new BrowserPageRequests();
  readonly #locations = new BrowserLocationRequests((tabId) => {
    const tab = this.#tabs.get(tabId);
    if (tab) tab.permissionRequest = this.#locations.request(tabId);
    this.#emitChanged();
  });
  readonly #sharedLocations = new Map<string, BrowserLocation>();
  readonly #alwaysLocations = new Map<string, BrowserLocation>();
  readonly #answeringLocations = new Set<string>();
  #activeTabId: string | null = null;
  #visible = false;
  #bounds: BrowserBounds | null = null;
  #attachedView: WebContentsView | null = null;
  #pictureInPictureWindow: BrowserWindow | null = null;
  #pictureInPictureShortcuts = false;
  #pictureInPictureOverlayView: WebContentsView | null = null;
  #mainPageListener: ((page: BrowserMainPage | null) => void) | null = null;
  #target: BrowserViewTarget = "main";
  #offersUserControl = false;
  readonly #mountedViews = new Map<WebContentsView, BaseWindow>();
  readonly #callWindows = new Map<WebContentsView, BaseWindow>();
  #backgroundWindow: BaseWindow | null = null;
  #mainViewsInBackground = false;
  #attachedViewShown = false;
  #fittedTab: BrowserHostTab | null = null;
  readonly #takeoverTabIds = new Set<string>();
  readonly #takeoverSignInTabIds = new Set<string>();
  readonly #takeoverRecoveries = new Map<string, Deferred.Deferred<boolean>>();
  readonly #userControlTabIds = new Map<string, BrowserUserControlHolder>();
  readonly #pressHolds = new Map<string, Map<string, string>>();
  readonly #teachRecordings = new Map<string, BrowserTeachRecording>();
  readonly #userControlWaiters = new Map<string, Set<Deferred.Deferred<void>>>();
  readonly #userControlWaitEnds = new Map<string, Map<string, { turnId: string; at: number }>>();
  readonly #userControlPausedTurns = new Map<string, Map<string, string>>();
  readonly #userControlWaitMs: number;
  readonly #scriptedCaches = new WeakMap<Session, Map<string, ScriptedCache>>();
  readonly #savedScriptedSites = new Map<string, readonly string[]>();
  readonly #workerOrigins = new WeakMap<Session, Set<string>>();
  readonly #originPurges = new WeakMap<Session, Map<string, Promise<boolean>>>();
  #persistLock = Semaphore.makeUnsafe(1);
  readonly #scope = Scope.makeUnsafe();
  #destroying: Deferred.Deferred<void, BrowserOperationError> | null = null;
  readonly #pageClosedTabs = new Map<
    string,
    {
      ownerThreadId: string | null;
      ownerAgentId: string | null;
      sharedThreadIds: ReadonlySet<string>;
      reason: ClosedTabReason;
    }
  >();
  readonly #memoryLow: () => boolean;
  readonly #idleMemoryLow: Effect.Effect<boolean>;
  readonly #memoryCritical: () => boolean;
  readonly #memoryHost: HostMemoryKind;
  readonly #repairNetworkService: (probe: Session, failedOpenStartedAt: number) => Effect.Effect<boolean>;
  readonly #tabLimit: () => number;
  readonly #totalTabLimit: () => number;
  readonly #processLimit: HostProcessLimit | null;
  #launchProcessLimit: { limit: number; runningPids: ReadonlySet<number> } | null = null;
  readonly #idleTabSweep: NodeJS.Timeout;
  #pageChangeTimer: NodeJS.Timeout | null = null;
  #pageChangePending = false;
  #persistTimer: NodeJS.Timeout | null = null;
  #persistScheduledAt: number | null = null;
  readonly #awakeTabGraceMs: number;
  readonly #lowMemoryTabSleepMs: number;
  readonly #idleTabFreezeMs: number;
  readonly #turnEndTabFreezeMs: number;
  readonly #turnEndTimers = new Map<string, NodeJS.Timeout>();
  readonly #idleTabCloseMs: number;
  readonly #roomTabIdleMs: number;
  readonly #runningThreadIds: () => ReadonlySet<string>;
  readonly #webPreferences: ReturnType<typeof browserWebPreferences>;
  readonly #serviceWorkerPreload: string | undefined;

  constructor(
    window: BrowserWindow | null,
    downloadsRoot: string,
    statePath: string,
    options: {
      recordingDurationMs?: number;
      recordingMaxConcurrent?: number;
      recordingMaxAggregateBytes?: number;
      memoryLow?: () => boolean;
      idleMemoryLow?: Effect.Effect<boolean>;
      memoryCritical?: () => boolean;
      memoryHost?: HostMemoryKind;
      repairNetworkService?: (probe: Session, failedOpenStartedAt: number) => Effect.Effect<boolean>;
      tabLimit?: () => number;
      totalTabLimit?: () => number;
      processLimit?: HostProcessLimit;
      browserProfile?: (agentId: string) => AgentBrowserProfile;
      profileExists?: (profileId: string) => boolean;
      agentChat?: (threadId: string) => BrowserAgentChat | null;
      profileProxy?: (profileId: string) => BrowserProxyConnection | null;
      onProxyStatusChanged?: () => void;
      everyProfileComputer?: () => ComputerProxy | null;
      serverHost?: boolean;
      computerExit?: (memberId: string) => RelayExit;
      computerOnline?: (memberId: string) => boolean;
      computerName?: (memberId: string) => string | null;
      quitShortcut?: (input: Input) => boolean;
      appStoppedDrawing?: Effect.Effect<boolean>;
      pagePreload?: string;
      serviceWorkerPreload?: string;
      tabSleep?: {
        sweepMs: number;
        awakeGraceMs: number;
        freezeMs?: number;
        turnEndFreezeMs?: number;
        lowMemoryMs?: number;
        closeMs?: number;
        roomMs?: number;
      };
      runningThreadIds?: () => ReadonlySet<string>;
      siteMemories?: (agentId: string, hostname: string) => BrowserSiteMemory[];
      userBrowsing?: BrowserUserBrowsing;
      hideFromWindowSwitchers?: (window: BaseWindow) => void;
      downloadStallMs?: number;
      userControlWaitMs?: number;
    } = {},
  ) {
    this.#window = window;
    this.#userControlWaitMs = options.userControlWaitMs ?? USER_CONTROL_WAIT_MS;
    if (window) {
      const syncBackgroundWindow = () => {
        if (this.#syncBackgroundWindow()) this.#syncAttachedView();
      };
      window.on("hide", syncBackgroundWindow);
      window.on("show", syncBackgroundWindow);
      window.on("minimize", syncBackgroundWindow);
      window.on("restore", syncBackgroundWindow);
      window.once("closed", () => this.#closeBackgroundWindow());
      const wakeSeenTabs = () => this.#wakeSeenTabs();
      window.on("show", wakeSeenTabs);
      window.on("restore", wakeSeenTabs);
      window.on("focus", wakeSeenTabs);
      this.#followWindowSound(window);
    }
    this.#memoryLow = options.memoryLow ?? (() => false);
    this.#idleMemoryLow = options.idleMemoryLow ?? Effect.sync(this.#memoryLow);
    this.#memoryCritical = options.memoryCritical ?? (() => false);
    this.#memoryHost = options.memoryHost ?? "server";
    this.#repairNetworkService = options.repairNetworkService ?? (() => Effect.succeed(false));
    this.#tabLimit = options.tabLimit ?? (() => INPUT_LIMITS.browserTabs);
    this.#totalTabLimit = options.totalTabLimit ?? (() => Math.max(this.#tabLimit(), GLOBAL_BROWSER_TAB_LIMIT));
    this.#processLimit = options.processLimit ?? null;
    this.#awakeTabGraceMs = options.tabSleep?.awakeGraceMs ?? AWAKE_TAB_GRACE_MS;
    this.#lowMemoryTabSleepMs = options.tabSleep?.lowMemoryMs ?? LOW_MEMORY_TAB_SLEEP_MS;
    this.#idleTabFreezeMs = options.tabSleep?.freezeMs ?? IDLE_TAB_FREEZE_MS;
    this.#turnEndTabFreezeMs = options.tabSleep?.turnEndFreezeMs ?? TURN_END_TAB_FREEZE_MS;
    this.#idleTabCloseMs = options.tabSleep?.closeMs ?? IDLE_TAB_CLOSE_MS;
    this.#roomTabIdleMs = options.tabSleep?.roomMs ?? ROOM_TAB_IDLE_MS;
    this.#runningThreadIds = options.runningThreadIds ?? (() => new Set());
    this.#browserProfile = options.browserProfile ?? (() => ({ kind: "shared" }));
    this.#profileExists = options.profileExists ?? (() => false);
    this.#agentChat = options.agentChat ?? (() => null);
    this.#profileProxy = options.profileProxy ?? (() => null);
    this.#onProxyStatusChanged = options.onProxyStatusChanged ?? (() => {});
    this.#everyProfileComputer = options.everyProfileComputer ?? (() => null);
    this.#serverHost = options.serverHost ?? false;
    this.#computerExit = options.computerExit ?? (() => () => Promise.reject(new Error("No computer exit")));
    this.#computerOnline = options.computerOnline ?? (() => true);
    this.#computerName = options.computerName ?? (() => null);
    this.#quitShortcut = options.quitShortcut ?? (() => false);
    this.#appStoppedDrawing = options.appStoppedDrawing ?? Effect.succeed(false);
    this.#siteMemories = options.siteMemories ?? (() => []);
    this.#userBrowsing = options.userBrowsing ?? null;
    this.#hideFromWindowSwitchers = options.hideFromWindowSwitchers ?? (() => {});
    this.#webPreferences = browserWebPreferences(options.pagePreload);
    this.#serviceWorkerPreload = options.serviceWorkerPreload;
    this.#downloadsRoot = downloadsRoot;
    this.#downloadStallMs = options.downloadStallMs ?? DOWNLOAD_STALL_MS;
    this.#statePath = statePath;
    this.#stateWritePath = statePath;
    this.#session = session.fromPartition(`persist:${SHARED_BROWSER_PARTITION}`, { cache: true });
    this.#recorder = new BrowserRecorder(
      downloadsRoot,
      (tabId, recording) => {
        const tab = this.#tabs.get(tabId);
        if (!tab) return;
        tab.recording = recording;
        tab.engine.setTabRecording(recording);
        this.#emitChanged();
      },
      {
        ...(options.recordingDurationMs === undefined ? {} : { maxRecordingMs: options.recordingDurationMs }),
        ...(options.recordingMaxConcurrent === undefined
          ? {}
          : { maxConcurrentRecordings: options.recordingMaxConcurrent }),
        ...(options.recordingMaxAggregateBytes === undefined
          ? {}
          : { maxAggregateBytes: options.recordingMaxAggregateBytes }),
      },
    );
    app.userAgentFallback = sessionBrowserUserAgent(app.userAgentFallback);
    this.#configureSession(this.#session, true);
    this.#controls.onChanged((state) => {
      this.#syncAgentPinchZoom(state);
      this.#syncFrameHolds();
    });
    this.#idleTabSweep = setInterval(() => {
      void runCauseEffect(this.#sleepIdleTabs()).catch((error) =>
        logger.warn("Unable to sleep browser tabs", { error: toLogValue(error) }),
      );
    }, options.tabSleep?.sweepMs ?? IDLE_TAB_SWEEP_MS);
    this.#idleTabSweep.unref();
  }

  readonly restore = Effect.fn("BrowserHost.restore")(function* (
    this: BrowserHost,
    agents: readonly BrowserTabOwner[] = [],
  ): Effect.fn.Return<void, BrowserOperationError> {
    const { state, writePath } = yield* readBrowserState(this.#statePath);
    this.#stateWritePath = writePath;
    this.#restoreScriptedSites(state.scriptedSites ?? []);
    if (state.tabs.length === 0) return;

    const now = Date.now();
    const restoredIds: string[] = [];
    for (const saved of state.tabs) {
      const stored = reownStoredBrowserTab(saved, agents);
      const tabSession = storedTabSession(stored);
      if (tabSession?.kind === "profile" && !this.#profileExists(tabSession.profileId)) continue;
      const dormant: DormantRestoredTab = {
        id: stored.id,
        requestedUrl: stored.url,
        ownerThreadId: stored.ownerThreadId,
        ownerAgentId: stored.ownerAgentId,
        environment: stored.environment ?? defaultBrowserEnvironment(),
        ...(tabSession ? { tabSession } : {}),
        ...(stored.sharedThreadIds ? { sharedThreadIds: new Set(stored.sharedThreadIds) } : {}),
        ...(stored.openedBy === "person" ? { openedByPerson: true } : {}),
        ...(stored.kept ? { kept: true } : {}),
        lastUsedAt: now,
        focusOnVisible: false,
      };
      this.#dormantTabs.set(dormant.id, dormant);
      this.#addTabOrder(dormant.id);
      restoredIds.push(dormant.id);
    }
    this.#activeTabId = this.#hasTab(state.activeTabId ?? "") ? state.activeTabId : (restoredIds[0] ?? null);
    this.#syncAttachedView();
    this.#emitChanged();

    if (this.#activeTabId && this.#visible) yield* this.#materializeAndWakeVisibleActiveTab();
  }).bind(this);

  #hasTab(tabId: string): boolean {
    return this.#tabs.has(tabId) || this.#dormantTabs.has(tabId);
  }

  #addTabOrder(tabId: string): void {
    if (!this.#tabOrder.includes(tabId)) this.#tabOrder.push(tabId);
  }

  #removeTabOrder(tabId: string): void {
    const index = this.#tabOrder.indexOf(tabId);
    if (index >= 0) this.#tabOrder.splice(index, 1);
  }

  #toPublicDormantTab(dormant: DormantRestoredTab, hiddenBounds?: Rectangle): BrowserTab {
    const bounds =
      dormant.environment.viewport.mode === "fill" ? (hiddenBounds ?? this.#hiddenViewBounds(this.#window)) : null;
    const environment = bounds
      ? {
          ...dormant.environment,
          viewport: {
            ...dormant.environment.viewport,
            width: bounds.width,
            height: bounds.height,
          },
        }
      : dormant.environment;
    let title = "New tab";
    try {
      title = new URL(dormant.requestedUrl).hostname || "New tab";
    } catch {}
    return {
      id: dormant.id,
      title,
      url: dormant.requestedUrl,
      loading: false,
      ownerThreadId: dormant.ownerThreadId,
      ownerAgentId: dormant.ownerAgentId,
      environment: publicBrowserEnvironment(environment),
      recording: false,
      diagnosticErrorCount: 0,
      canGoBack: false,
      canGoForward: false,
    };
  }

  readonly #materializeDormantTab = Effect.fn("BrowserHost.materializeDormantTab")(function* (
    this: BrowserHost,
    tabId: string,
  ): Effect.fn.Return<BrowserHostTab, BrowserOperationError> {
    const existing = this.#tabs.get(tabId);
    if (existing) return existing;
    const pending = this.#materializing.get(tabId);
    if (pending) return yield* Deferred.await(pending);
    const dormant = this.#dormantTabs.get(tabId);
    if (!dormant) return yield* browserFailure(new Error(`Unknown browser tab: ${tabId}`));
    const ready = Deferred.makeUnsafe<BrowserHostTab, BrowserOperationError>();
    this.#materializing.set(tabId, ready);
    const outcome = yield* Effect.exit(
      Effect.gen({ self: this }, function* () {
        if (dormant.tabSession?.kind === "profile" && !this.#profileExists(dormant.tabSession.profileId)) {
          this.#dormantTabs.delete(tabId);
          this.#removeTabOrder(tabId);
          if (this.#activeTabId === tabId) this.#activeTabId = this.#tabOrder[0] ?? null;
          this.#syncAttachedView();
          this.#emitChanged();
          yield* this.#persistState().pipe(Effect.ignore);
          return yield* browserFailure(new Error(sourceText("error.backend.browserProfileMissing")));
        }
        yield* this.#applySessionProxy(dormant.tabSession).pipe(
          Effect.timeoutOrElse({
            duration: PROFILE_PROXY_TIMEOUT_MS,
            orElse: () => Effect.fail(pageLoadFailure(navigationTimeoutBeforeCommit())),
          }),
        );
        if (this.#destroying || this.#dormantTabs.get(tabId) !== dormant) {
          return yield* browserFailure(new Error("Browser tab was closed."));
        }
        const tab = this.#createTab(
          dormant.id,
          dormant.requestedUrl,
          dormant.ownerThreadId,
          dormant.ownerAgentId,
          dormant.environment,
          undefined,
          undefined,
          dormant.tabSession,
        );
        if (dormant.sharedThreadIds) tab.sharedThreadIds = new Set(dormant.sharedThreadIds);
        if (dormant.openedByPerson) tab.openedByPerson = true;
        if (dormant.kept) tab.kept = true;
        tab.lastUsedAt = dormant.lastUsedAt;
        tab.focusOnVisible = dormant.focusOnVisible;
        if (dormant.pendingToolTurns?.size) {
          tab.activeToolTurns = new Map(dormant.pendingToolTurns);
          tab.frameHoldUntil = Date.now() + FRAME_HOLD_ACTIVITY_MS;
        }
        if (dormant.lastToolChat) tab.lastToolChat = dormant.lastToolChat;
        tab.pendingRestore = loadSavedPage;
        this.#dormantTabs.delete(tabId);
        this.#tabs.set(tab.id, tab);
        this.#bindTabEvents(tab);
        this.#syncAttachedView();
        this.#syncFrameHolds();
        return tab;
      }),
    );
    if (this.#materializing.get(tabId) === ready) this.#materializing.delete(tabId);
    yield* Deferred.done(ready, outcome);
    return yield* outcome;
  }, Effect.uninterruptible);

  readonly #wake = Effect.fn("BrowserHost.wake")(function* (this: BrowserHost, tab: BrowserHostTab) {
    const pending = tab.pendingRestore;
    if (!pending) return;
    tab.pendingRestore = undefined;
    tab.sleeping = undefined;
    yield* Effect.forkIn(
      enqueueTabOperation(tab, pending, true).pipe(
        Effect.ignore,
        Effect.provideService(BrowserToolHold, () => false),
        Effect.provideService(BrowserToolQueueWait, undefined),
      ),
      tab.scope,
      { startImmediately: true },
    );
  });

  #setTabFocusOnVisible(tabId: string | null, focusOnVisible: boolean): void {
    if (!tabId) return;
    const live = this.#tabs.get(tabId);
    if (live) {
      live.focusOnVisible = focusOnVisible;
      return;
    }
    const dormant = this.#dormantTabs.get(tabId);
    if (dormant) dormant.focusOnVisible = focusOnVisible;
  }

  readonly #materializeAndWakeVisibleActiveTab = Effect.fn("BrowserHost.materializeAndWakeVisibleActiveTab")(function* (
    this: BrowserHost,
  ): Effect.fn.Return<BrowserHostTab | null> {
    const tried = new Set<string>();
    while (this.#visible && this.#activeTabId) {
      const currentId = this.#activeTabId;
      const live = this.#tabs.get(currentId);
      if (live) {
        live.lastUsedAt = Date.now();
        yield* this.#wake(live);
        this.#syncAttachedView();
        return live;
      }
      if (!this.#dormantTabs.has(currentId) || tried.has(currentId)) return null;
      tried.add(currentId);
      const woken = yield* Effect.exit(this.#materializeDormantTab(currentId));
      if (Exit.isFailure(woken)) {
        logger.warn("Unable to restore the active browser tab");
        continue;
      }
      if (!this.#visible || this.#activeTabId !== currentId) return null;
      woken.value.lastUsedAt = Date.now();
      yield* this.#wake(woken.value);
      this.#syncAttachedView();
      return woken.value;
    }
    return null;
  });

  readonly #wakeActiveTab = Effect.fn("BrowserHost.wakeActiveTab")(function* (this: BrowserHost) {
    if (!this.#visible || !this.#activeTabId) return;
    const live = this.#tabs.get(this.#activeTabId);
    if (live) {
      yield* this.#wake(live);
      return;
    }
    if (!this.#dormantTabs.has(this.#activeTabId)) return;
    yield* Effect.forkIn(this.#materializeAndWakeVisibleActiveTab(), this.#scope, { startImmediately: true });
  });

  readonly #requireLiveTab = Effect.fn("BrowserHost.requireLiveTab")(function* (
    this: BrowserHost,
    tabId: string,
    wakeDormant = false,
  ): Effect.fn.Return<BrowserHostTab, BrowserOperationError> {
    let tab = this.#tabs.get(tabId);
    if (!tab && this.#dormantTabs.has(tabId)) {
      tab = yield* this.#materializeDormantTab(tabId).pipe(
        Effect.mapError(() => browserFailure(new Error(sourceText("error.backend.browserTabNotFound")))),
      );
      if (wakeDormant) yield* this.#wake(tab);
    }
    if (!tab || tab.closing) return yield* browserFailure(new Error(sourceText("error.backend.browserTabNotFound")));
    return tab;
  });

  readonly #sleepIdleTabs = Effect.fn("BrowserHost.sleepIdleTabs")(function* (this: BrowserHost) {
    const now = Date.now();
    yield* this.#closeIdleTabs(now);
    if (this.#destroying) return;
    this.#throttleHiddenTabs(now);
    const checkMemory = [...this.#tabs.values()].some(
      (tab) =>
        !tab.pendingRestore &&
        now - tab.lastUsedAt >= this.#lowMemoryTabSleepMs &&
        now - tab.lastUsedAt < IDLE_TAB_SLEEP_MS &&
        this.#maySleep(tab) &&
        !this.#tabInUse(tab),
    );
    const idleMs = checkMemory && (yield* this.#idleMemoryLow) ? this.#lowMemoryTabSleepMs : IDLE_TAB_SLEEP_MS;
    if (this.#destroying) return;
    const awake: BrowserHostTab[] = [];
    for (const tab of this.#tabs.values()) {
      if (tab.pendingRestore || !this.#mayRest(tab)) continue;
      if (this.#tabInUse(tab)) tab.lastUsedAt = now;
      else if (tab.popup) continue;
      else if (now - tab.lastUsedAt >= idleMs) yield* this.#sleep(tab);
      else awake.push(tab);
    }
    awake.sort((left, right) => right.lastUsedAt - left.lastUsedAt);
    for (const tab of awake.slice(MAX_IDLE_AWAKE_TABS)) {
      if (now - tab.lastUsedAt >= this.#awakeTabGraceMs) yield* this.#sleep(tab);
    }
  });

  readonly #closeIdleTabs = Effect.fn("BrowserHost.closeIdleTabs")(function* (this: BrowserHost, now: number) {
    for (const tab of this.#tabs.values()) if (this.#tabInUse(tab)) tab.lastUsedAt = now;
    const idle = [...this.#tabs.values()].filter((tab) => this.#mayAutoClose(tab, now, this.#idleTabCloseMs));
    const idleDormant = [...this.#dormantTabs.values()].filter((tab) =>
      this.#mayAutoCloseDormant(tab, now, this.#idleTabCloseMs),
    );
    if (idle.length === 0 && idleDormant.length === 0) return;
    const running = this.#runningOwners(this.#runningThreadIds());
    let closed = 0;
    for (const tab of idle) {
      if (this.#destroying) return;
      if (!this.#mayAutoClose(tab, Date.now(), this.#idleTabCloseMs, running)) continue;
      if (yield* this.#autoClose(tab, "idle")) closed += 1;
    }
    for (const dormant of idleDormant) {
      if (this.#destroying) return;
      if (!this.#mayAutoCloseDormant(dormant, Date.now(), this.#idleTabCloseMs, running)) continue;
      if (yield* this.#autoCloseDormant(dormant, "idle")) closed += 1;
    }
    if (closed > 0) logger.info("Closed browser tabs that no one used for some time.", { count: closed });
  });

  readonly #makeRoom = Effect.fn("BrowserHost.makeRoom")(function* (
    this: BrowserHost,
    ownerThreadId: string | null,
    ownerAgentId: string | null,
    openedBy: "person" | "agent" | "call",
  ) {
    const runningThreadIds = new Set(this.#runningThreadIds());
    if (openedBy === "agent" && ownerThreadId !== null) runningThreadIds.delete(ownerThreadId);
    const running = this.#runningOwners(runningThreadIds);
    if (!this.#hasOwnedTabCapacity(ownerThreadId, ownerAgentId)) {
      const now = Date.now();
      const candidates: Array<
        | { kind: "live"; tab: BrowserHostTab; lastUsedAt: number }
        | { kind: "dormant"; tab: DormantRestoredTab; lastUsedAt: number }
      > = [
        ...this.#ownedTabs(ownerThreadId, ownerAgentId)
          .filter((tab) => this.#mayAutoClose(tab, now, this.#roomTabIdleMs))
          .map((tab) => ({ kind: "live" as const, tab, lastUsedAt: tab.lastUsedAt })),
        ...this.#ownedDormantTabs(ownerThreadId, ownerAgentId)
          .filter((tab) => this.#mayAutoCloseDormant(tab, now, this.#roomTabIdleMs))
          .map((tab) => ({ kind: "dormant" as const, tab, lastUsedAt: tab.lastUsedAt })),
      ].sort((left, right) => left.lastUsedAt - right.lastUsedAt);
      for (const candidate of candidates) {
        if (this.#hasOwnedTabCapacity(ownerThreadId, ownerAgentId)) break;
        if (candidate.kind === "live") {
          if (!this.#mayAutoClose(candidate.tab, Date.now(), this.#roomTabIdleMs, running)) continue;
          if (yield* this.#autoClose(candidate.tab, "room"))
            logger.info("Closed the least recently used browser tab at the tab limit.");
        } else {
          if (!this.#mayAutoCloseDormant(candidate.tab, Date.now(), this.#roomTabIdleMs, running)) continue;
          if (yield* this.#autoCloseDormant(candidate.tab, "room"))
            logger.info("Closed the least recently used browser tab at the tab limit.");
        }
      }
    }
    if (!this.#hasGlobalTabCapacity()) {
      const now = Date.now();
      const candidates = this.#awakeTabs()
        .filter((tab) => this.#mayAutoClose(tab, now, this.#roomTabIdleMs))
        .sort((left, right) => left.lastUsedAt - right.lastUsedAt);
      const allRunning = this.#runningOwners(this.#runningThreadIds());
      for (const ownerFilter of openedBy === "agent" && ownerThreadId !== null ? [allRunning, running] : [allRunning]) {
        for (const tab of candidates) {
          if (this.#hasGlobalTabCapacity()) return;
          if (!this.#mayAutoClose(tab, Date.now(), this.#roomTabIdleMs, ownerFilter)) continue;
          if (yield* this.#autoClose(tab, "room"))
            logger.info("Closed the least recently used browser tab at the tab limit.");
        }
      }
    }
  });

  #runningOwners(threadIds: ReadonlySet<string>): RunningTabOwners {
    const agentIds = new Set<string>();
    for (const threadId of threadIds) {
      const agentId = this.#agentChat(threadId)?.agentId;
      if (agentId) agentIds.add(agentId);
    }
    return { threadIds, agentIds };
  }

  #tabFamily(tab: BrowserHostTab): BrowserHostTab[] {
    const family = [tab];
    for (let index = 0; index < family.length; index += 1) {
      const parentId = family[index]?.id;
      for (const child of this.#tabs.values())
        if (child.openerTabId === parentId && !family.includes(child)) family.push(child);
    }
    return family;
  }

  #mayAutoClose(tab: BrowserHostTab, now: number, idleMs: number, running?: RunningTabOwners): boolean {
    if (
      tab.closing ||
      tab.privateSession ||
      tab.openerTabId ||
      (tab.ownerThreadId === null && tab.ownerAgentId === null) ||
      this.#tabs.get(tab.id) !== tab ||
      now - tab.lastUsedAt < idleMs
    )
      return false;
    const family = this.#tabFamily(tab);
    if (
      family.some(
        (member) =>
          member.openedByPerson ||
          member.kept ||
          member.engine.dialog ||
          member.engine.hasUploadDocuments() ||
          this.#teachRecordings.has(member.id) ||
          this.#takeoverSignInTabIds.has(member.id) ||
          this.#tabInUse(member),
      )
    )
      return false;
    if (!running) return true;
    if (tab.ownerAgentId !== null && running.agentIds.has(tab.ownerAgentId)) return false;
    return ![tab.ownerThreadId, ...(tab.sharedThreadIds ?? [])].some(
      (threadId) => threadId !== null && running.threadIds.has(threadId),
    );
  }

  readonly #familyHoldsUnsentText = Effect.fn("BrowserHost.familyHoldsUnsentText")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
  ) {
    for (const member of this.#tabFamily(tab)) {
      const unsentText = member.pendingRestore ? member.unsentText === true : yield* this.#holdsUnsentText(member);
      if (unsentText) return true;
    }
    return false;
  });

  #mayAutoCloseDormant(dormant: DormantRestoredTab, now: number, idleMs: number, running?: RunningTabOwners): boolean {
    if (
      (dormant.ownerThreadId === null && dormant.ownerAgentId === null) ||
      this.#dormantTabs.get(dormant.id) !== dormant ||
      now - dormant.lastUsedAt < idleMs ||
      dormant.openedByPerson ||
      dormant.kept ||
      this.#teachRecordings.has(dormant.id) ||
      this.#takeoverSignInTabIds.has(dormant.id) ||
      this.#takeoverTabIds.has(dormant.id) ||
      this.#userControlTabIds.has(dormant.id)
    )
      return false;
    if (!running) return true;
    if (dormant.ownerAgentId !== null && running.agentIds.has(dormant.ownerAgentId)) return false;
    return ![dormant.ownerThreadId, ...(dormant.sharedThreadIds ?? [])].some(
      (threadId) => threadId !== null && running.threadIds.has(threadId),
    );
  }

  readonly #autoCloseDormant = Effect.fn("BrowserHost.autoCloseDormant")(function* (
    this: BrowserHost,
    dormant: DormantRestoredTab,
    reason: Exclude<ClosedTabReason, "page">,
  ) {
    if (this.#dormantTabs.get(dormant.id) !== dormant) return false;
    this.#noteClosedTab(dormant, reason);
    const result = yield* Effect.result(this.close(dormant.id));
    if (Result.isSuccess(result)) return true;
    logger.warn("Unable to close an unused browser tab", { error: toLogValue(result.failure) });
    return false;
  });

  readonly #autoClose = Effect.fn("BrowserHost.autoClose")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
    reason: Exclude<ClosedTabReason, "page">,
  ) {
    const unsentText = yield* this.#familyHoldsUnsentText(tab);
    const family = this.#tabFamily(tab);
    if (unsentText || this.#tabs.get(tab.id) !== tab || tab.closing || family.some((member) => this.#tabInUse(member)))
      return false;
    for (const member of family) this.#noteClosedTab(member, reason);
    const result = yield* Effect.result(this.close(tab.id));
    if (Result.isSuccess(result)) return true;
    logger.warn("Unable to close an unused browser tab", { error: toLogValue(result.failure) });
    return false;
  });

  readonly releaseIdleTabs = Effect.fn("BrowserHost.releaseIdleTabs")(function* (
    this: BrowserHost,
    runningThreadIds: ReadonlySet<string>,
  ) {
    for (const tab of [...this.#tabs.values()]) {
      if (tab.pendingRestore || tab.ownerThreadId === null || !this.#maySleep(tab) || this.#tabInUse(tab)) continue;
      if ([tab.ownerThreadId, ...(tab.sharedThreadIds ?? [])].some((threadId) => runningThreadIds.has(threadId))) {
        continue;
      }
      yield* this.#sleep(tab).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => logger.warn("Unable to sleep a browser tab to free memory", { error: toLogValue(error) })),
        ),
        Effect.ignore,
      );
    }
  }).bind(this);

  #throttleHiddenTabs(now: number): void {
    for (const tab of this.#tabs.values()) {
      if (tab.closing || tab.contents.isDestroyed()) continue;
      if (this.#viewSeen(tab.view)) {
        if (tab.unseenSince !== undefined) this.#unthrottle(tab);
        continue;
      }
      if (this.#tabBusy(tab)) continue;
      const shown = this.#viewShown(tab.view);
      if (shown) tab.unseenSince ??= now;
      if (shown && this.#pageRequests.sendsData(tab.contents.id, now - this.#idleTabFreezeMs)) continue;
      this.#throttle(tab);
      const idleSince = shown ? (tab.unseenSince ?? now) : tab.lastUsedAt;
      if (now - idleSince >= this.#idleTabFreezeMs && this.#mayFreeze(tab, this.#idleTabFreezeMs))
        this.#freeze(tab, this.#idleTabFreezeMs);
    }
  }

  #freezeTabsAfterTurn(threadId: string): void {
    clearTimeout(this.#turnEndTimers.get(threadId));
    const timer = setTimeout(() => {
      this.#turnEndTimers.delete(threadId);
      const now = Date.now();
      const running = this.#runningThreadIds();
      for (const tab of this.#tabs.values()) {
        const threadIds = [tab.ownerThreadId, ...(tab.sharedThreadIds ?? [])];
        if (
          !threadIds.includes(threadId) ||
          threadIds.some((id) => id !== null && running.has(id)) ||
          tab.closing ||
          tab.contents.isDestroyed() ||
          tab.contents.isLoading() ||
          this.#pageRequests.sendsData(tab.contents.id, now - this.#turnEndTabFreezeMs) ||
          this.#viewShown(tab.view) ||
          this.#tabBusy(tab) ||
          tab.activeToolTurns?.size ||
          now - tab.lastUsedAt < this.#turnEndTabFreezeMs ||
          !this.#mayFreeze(tab, this.#turnEndTabFreezeMs)
        )
          continue;
        this.#throttle(tab);
        this.#freeze(tab, this.#turnEndTabFreezeMs);
      }
    }, this.#turnEndTabFreezeMs);
    timer.unref();
    this.#turnEndTimers.set(threadId, timer);
  }

  #wakeSeenTabs(): void {
    for (const tab of this.#tabs.values()) if (this.#viewSeen(tab.view)) this.#unthrottle(tab);
  }

  #throttle(tab: BrowserHostTab): void {
    if (tab.contents.getBackgroundThrottling()) return;
    tab.contents.setBackgroundThrottling(true);
    this.#syncFrameHolds();
    this.#setIdleFocus(tab, false);
  }

  #freeze(tab: BrowserHostTab, idleMs: number): void {
    if (tab.closing) return;
    if (tab.engine.frozen) {
      this.#setFrozen(tab, true);
      return;
    }
    Effect.runFork(
      this.#checkUnsentText(tab).pipe(
        Effect.flatMap((answer) =>
          Effect.sync(() => {
            if (
              Option.isNone(answer) ||
              this.#viewSeen(tab.view) ||
              this.#tabBusy(tab) ||
              !this.#mayFreeze(tab, idleMs)
            )
              return;
            this.#setFrozen(tab, true);
          }),
        ),
        Effect.forkIn(tab.scope, { startImmediately: true }),
      ),
    );
  }

  readonly #checkUnsentText = Effect.fn("BrowserHost.checkUnsentText")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
  ) {
    const contents = tab.contents;
    const answer = yield* browserCall(() => pageHoldsUnsentText(contents)).pipe(
      Effect.timeoutOption(UNSENT_TEXT_CHECK_MS),
      Effect.catch(() => Effect.succeed(Option.some(false))),
    );
    if (Option.isSome(answer)) tab.unsentText = answer.value;
    return answer;
  });

  readonly #holdsUnsentText = Effect.fn("BrowserHost.holdsUnsentText")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
  ) {
    if (tab.engine.frozen) return tab.unsentText !== false;
    if (tab.engine.dialog) return tab.unsentText === true;
    return Option.getOrElse(yield* this.#checkUnsentText(tab), () => tab.unsentText === true);
  });

  #unthrottle(tab: BrowserHostTab): void {
    tab.unseenSince = undefined;
    if (tab.contents.isDestroyed()) return;
    this.#thaw(tab);
    this.#thawSameOrigin(tab);
    if (!tab.contents.getBackgroundThrottling()) return;
    tab.contents.setBackgroundThrottling(false);
    this.#syncFrameHolds();
    this.#setIdleFocus(tab, true);
  }

  #mayFreeze(tab: BrowserHostTab, idleMs: number): boolean {
    return !tab.pendingRestore && !tab.engine.dialog && this.#mayRest(tab) && !this.#sameOriginTabUsed(tab, idleMs);
  }

  #sameOriginTabs(tab: BrowserHostTab, candidate: (other: BrowserHostTab) => boolean): BrowserHostTab[] {
    const origins = tabStorageOrigins(tab);
    if (origins.size === 0) return [];
    return this.#sessionTabs(this.#tabSession(tab)).filter(
      (other) =>
        other !== tab &&
        !other.closing &&
        candidate(other) &&
        [...tabStorageOrigins(other)].some((origin) => origins.has(origin)),
    );
  }

  #thawSameOrigin(tab: BrowserHostTab): void {
    for (const other of this.#sameOriginTabs(tab, (candidate) => candidate.engine.frozen)) this.#thaw(other);
  }

  #sameOriginTabUsed(tab: BrowserHostTab, idleMs: number): boolean {
    return this.#sameOriginTabs(tab, (other) => this.#awakeInUse(other, idleMs)).length > 0;
  }

  #awakeInUse(tab: BrowserHostTab, idleMs: number): boolean {
    if (tab.engine.frozen) return false;
    const usedMs = tab.activeToolTurns?.size ? this.#idleTabFreezeMs : idleMs;
    return this.#tabInUse(tab) || Date.now() - tab.lastUsedAt < usedMs;
  }

  #thaw(tab: BrowserHostTab): void {
    if (!tab.engine.frozen) return;
    this.#setFrozen(tab, false);
    if (!tab.view.getVisible()) return;
    tab.view.setVisible(false);
    tab.view.setVisible(true);
  }

  #setFrozen(tab: BrowserHostTab, frozen: boolean): void {
    if (tab.closing) return;
    Effect.runFork(
      tab.engine.setFrozen(frozen).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            logger.warn("Unable to change the lifecycle state of a browser tab", { error: toLogValue(error) }),
          ),
        ),
        Effect.ignore,
        Effect.forkIn(tab.scope, { startImmediately: true }),
      ),
    );
  }

  #releaseTabBuffers(tab: BrowserHostTab): void {
    tab.preview = undefined;
    delete tab.delivered;
    tab.engine.invalidateReferences();
  }

  #setIdleFocus(tab: BrowserHostTab, enabled: boolean): void {
    if (tab.closing) return;
    Effect.runFork(
      tab.engine.setIdleFocus(enabled).pipe(Effect.ignore, Effect.forkIn(tab.scope, { startImmediately: true })),
    );
  }

  #maySleep(tab: BrowserHostTab): boolean {
    return !tab.popup && this.#mayRest(tab);
  }

  #mayRest(tab: BrowserHostTab): boolean {
    return (
      (tab.ownerThreadId !== null || tab.ownerAgentId !== null) &&
      !tab.closing &&
      !tab.contents.isDestroyed() &&
      !tab.openerTabId &&
      ![...this.#tabs.values()].some((child) => child.openerTabId === tab.id) &&
      !tab.engine.hasUploadDocuments()
    );
  }

  #tabWatched(tab: BrowserHostTab): boolean {
    return (this.#activeTabId === tab.id && this.#viewShown(tab.view)) || tab.viewInvalidations.size > 0;
  }

  #pageWatched(): boolean {
    return [...this.#tabs.values()].some((tab) => this.#tabWatched(tab));
  }

  #tabInUse(tab: BrowserHostTab): boolean {
    return (
      (this.#activeTabId === tab.id && this.#viewShown(tab.view)) ||
      this.#tabBusy(tab) ||
      this.#pageRequests.sendsFile(tab.contents.id, Date.now() - this.#idleTabFreezeMs)
    );
  }

  #tabBusy(tab: BrowserHostTab): boolean {
    return (
      tab.pendingOperations > (tab.previewCapture ? 1 : 0) ||
      tab.opening === true ||
      tab.viewInvalidations.size > 0 ||
      tab.recording ||
      tab.secret !== undefined ||
      tab.secretDocument === true ||
      tab.filledCard === true ||
      tab.permissionRequest !== undefined ||
      this.#takeoverTabIds.has(tab.id) ||
      this.#userControlTabIds.has(tab.id)
    );
  }

  readonly #sleep = Effect.fn("BrowserHost.sleep")(function* (this: BrowserHost, tab: BrowserHostTab) {
    if (yield* this.#holdsUnsentText(tab)) return;
    const saved = savedPreview(tab);
    const capture = saved ? undefined : yield* this.#previewCapture(tab);
    const sleeping: NonNullable<BrowserHostTab["sleeping"]> = { title: tab.contents.getTitle(), preview: null };
    let unloaded = false;
    tab.sleeping = sleeping;
    tab.pendingRestore = (restored, keepQueueBlocked) =>
      unloaded ? loadSavedPage(restored, keepQueueBlocked) : Effect.void;
    yield* Effect.forkIn(
      enqueueTabOperation(
        tab,
        () =>
          Effect.gen({ self: this }, function* () {
            sleeping.preview =
              saved ??
              (capture ? yield* Deferred.await(capture.frame).pipe(Effect.catch(() => Effect.succeed(null))) : null);
            if (tab.sleeping !== sleeping || tab.closing || tab.contents.isDestroyed()) return;
            if (yield* this.#holdsUnsentText(tab)) {
              tab.sleeping = undefined;
              tab.pendingRestore = undefined;
              this.#emitChanged();
              return;
            }
            unloaded = true;
            tab.idleUnloadNoted = new Set();
            yield* this.#closeRenderer(tab);
          }),
        true,
      ).pipe(Effect.ignore, Effect.provideService(BrowserToolQueueWait, undefined)),
      tab.scope,
      { startImmediately: true },
    );
    this.#emitChanged();
  });

  readonly #closeRenderer = Effect.fn("BrowserHost.closeRenderer")(function* (this: BrowserHost, tab: BrowserHostTab) {
    const { view, contents, engine } = tab;
    this.#releaseTabBuffers(tab);
    engine.releaseDialogs();
    this.#forgetLocation(tab.id);
    this.#endHeldSignIn(tab);
    yield* engine.destroy();
    const replaced = yield* browserSync(() => {
      if (tab.closing || this.#destroying || this.#tabs.get(tab.id) !== tab) return false;
      const next = this.#createView(undefined, this.#tabSession(tab));
      this.#mountView(next);
      next.setBounds(view.getBounds());
      tab.view = next;
      tab.contents = next.webContents;
      tab.engine = engine.forContents(next.webContents);
      this.#bindTabEvents(tab);
      this.#unmountView(view);
      this.#releaseScriptedDocument(tab);
      this.#syncAttachedView();
      return true;
    });
    if (replaced) yield* closeAfterPageLeaves(contents);
  });

  onChanged(listener: (...args: BrowserHostEvents["changed"]) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  onControlChanged(listener: (...args: BrowserHostEvents["controlChanged"]) => void): () => void {
    return this.#controls.onChanged(listener);
  }

  onDocumentChanged(listener: (...args: BrowserHostEvents["documentChanged"]) => void): () => void {
    this.#documentListeners.add(listener);
    return () => this.#documentListeners.delete(listener);
  }

  onSiteVisited(listener: (...args: BrowserHostEvents["siteVisited"]) => void): () => void {
    this.#siteVisitListeners.add(listener);
    return () => this.#siteVisitListeners.delete(listener);
  }

  activeDownloadCount(): number {
    return this.#activeDownloads;
  }

  getControlState(): BrowserControlState {
    return this.#controls.state();
  }

  endControl(threadId: string, turnId: string): void {
    this.#controls.end(threadId, turnId);
    this.#freezeTabsAfterTurn(threadId);
    for (const tab of this.#tabs.values()) {
      if (tab.activeToolTurns?.get(threadId) === turnId) tab.activeToolTurns.delete(threadId);
      const turns = this.#pressHolds.get(tab.id);
      if (turns?.get(threadId) === turnId) {
        turns.delete(threadId);
        if (turns.size === 0) this.#endPressHoldWithTurn(tab);
      }
      tab.engine.handOffDialogs(threadId, turnId);
    }
    for (const dormant of this.#dormantTabs.values()) {
      if (dormant.pendingToolTurns?.get(threadId) === turnId) dormant.pendingToolTurns.delete(threadId);
    }
    this.#syncFrameHolds();
  }

  clearControls(): void {
    this.#controls.clear();
    for (const tab of this.#tabs.values()) {
      tab.activeToolTurns?.clear();
      if (this.#pressHolds.has(tab.id)) this.#endPressHoldWithTurn(tab);
      tab.engine.handOffDialogs();
    }
    for (const dormant of this.#dormantTabs.values()) {
      dormant.pendingToolTurns?.clear();
    }
    this.#syncFrameHolds();
  }

  isPrivate(tabId: string): boolean {
    return Boolean(this.#tabs.get(tabId)?.privateSession);
  }

  privateTab(tabId: string): string | null {
    const privateSession = this.#tabs.get(tabId)?.privateSession;
    if (!privateSession) return null;
    return (
      [...this.#tabs.values()].findLast((tab) => tab.privateSession === privateSession && !tab.closing)?.id ?? null
    );
  }

  listTabs(): BrowserTab[] {
    const listed: BrowserTab[] = [];
    let hiddenBounds: Rectangle | undefined;
    for (const id of this.#tabOrder) {
      const tab = this.#tabs.get(id);
      if (tab) {
        if (tab.closing || tab.contents.isDestroyed()) continue;
        const publicTab = toPublicTab(tab);
        listed.push(this.#userControlTabIds.has(tab.id) ? { ...publicTab, userControl: true as const } : publicTab);
        continue;
      }
      const dormant = this.#dormantTabs.get(id);
      if (!dormant) continue;
      if (dormant.environment.viewport.mode === "fill" && hiddenBounds === undefined) {
        hiddenBounds = this.#hiddenViewBounds(this.#window);
      }
      const publicTab = this.#toPublicDormantTab(dormant, hiddenBounds);
      listed.push(this.#userControlTabIds.has(dormant.id) ? { ...publicTab, userControl: true as const } : publicTab);
    }
    return listed;
  }

  #liveTab(tabId: string): BrowserHostTab | undefined {
    const tab = this.#tabs.get(tabId);
    return tab && !tab.closing && !tab.contents.isDestroyed() ? tab : undefined;
  }

  tabProcessIds(): number[] {
    return [...this.#tabs.values()]
      .filter((tab) => !tab.closing && !tab.contents.isDestroyed())
      .map((tab) => tab.contents.getOSProcessId())
      .filter((pid) => pid > 0);
  }

  get activeTabId(): string | null {
    return this.#activeTabId;
  }

  get visible(): boolean {
    return this.#visible;
  }

  getDisplayState(): { tabs: BrowserTab[]; activeTabId: string | null } {
    return { tabs: this.listTabs(), activeTabId: this.#activeTabId };
  }

  setPictureInPictureWindow(window: BrowserWindow | null, options: { shortcuts?: boolean } = {}): void {
    if (window && window !== this.#pictureInPictureWindow) this.#followWindowSound(window);
    this.#pictureInPictureWindow = window;
    this.#pictureInPictureShortcuts = window !== null && options.shortcuts === true;
    if (!window && this.#target === "picture-in-picture") {
      this.#visible = false;
      this.#target = "main";
      if (this.#attachedView) this.#mountView(this.#attachedView, this.#window);
    }
    this.#syncAttachedView();
  }

  setMainPageListener(listener: ((page: BrowserMainPage | null) => void) | null): void {
    this.#mainPageListener = listener;
    this.#syncAttachedView();
  }

  forwardDockShortcut(input: Input): boolean {
    if (!this.#window || this.#window.isDestroyed()) return false;
    if (isToggleDevToolsShortcut(input)) {
      this.#window.webContents.toggleDevTools();
      return true;
    }
    if (!isGlobalSearchShortcut(input) && !isBrowserViewShortcut(input, process.platform === "darwin")) return false;
    this.#forwardKeyToWindow(input);
    return true;
  }

  setPictureInPictureOverlayView(view: WebContentsView | null): void {
    const previous = this.#pictureInPictureOverlayView;
    const window = this.#pictureInPictureWindow;
    if (previous && window && !window.isDestroyed()) window.contentView.removeChildView(previous);
    this.#pictureInPictureOverlayView = view;
    if (view && window && !window.isDestroyed()) window.contentView.addChildView(view);
  }

  readonly open = Effect.fn("BrowserHost.open")(function* (
    this: BrowserHost,
    url: string,
    ownerThreadId: string | null = null,
    ownerAgentId: string | null = null,
    focus = false,
  ): Effect.fn.Return<BrowserTab, BrowserOperationError> {
    return yield* this.#open(url, ownerThreadId, ownerAgentId, focus, false, null, "person");
  }).bind(this);

  readonly openPrivate = Effect.fn("BrowserHost.openPrivate")(function* (
    this: BrowserHost,
    url: string,
    purpose: "person" | "call" = "person",
  ): Effect.fn.Return<BrowserTab, BrowserOperationError> {
    const privateSession = this.#privateSessions.take();
    this.#scriptedCaches.delete(privateSession);
    this.#configureSession(privateSession, false);
    return yield* this.#open(
      url,
      null,
      null,
      false,
      true,
      purpose === "call" ? 30000 : null,
      purpose,
      privateSession,
    ).pipe(
      Effect.onError(() =>
        Effect.suspend(() => this.#privateSessions.release(privateSession, openSessionPages(privateSession))),
      ),
    );
  }).bind(this);

  readonly controlPrivateCall = Effect.fn("BrowserHost.controlPrivateCall")(function* (
    this: BrowserHost,
    tabId: string,
  ) {
    const tab = this.#tabs.get(tabId);
    if (!tab?.privateSession) return yield* browserFailure(new Error(sourceText("error.backend.browserTabNotFound")));
    yield* this.takeUserControl(tabId, { kind: "local" });
    yield* browserSync(() => {
      keepNewPagesDrawing(tab.contents);
      if (this.#viewShown(tab.view) || this.#callWindows.has(tab.view)) return;
      this.#unmountView(tab.view);
      const window = createBackgroundWindow();
      this.#callWindows.set(tab.view, window);
      this.#hideFromWindowSwitchers(window);
      const bounds = this.#hiddenViewBounds(this.#window);
      window.setContentSize(bounds.width, bounds.height);
      window.contentView.addChildView(tab.view);
      tab.view.setBounds(bounds);
      tab.view.setVisible(true);
      window.showInactive();
    });
    return tab.contents;
  }).bind(this);

  readonly #open = Effect.fn("BrowserHost.openTab")(function* (
    this: BrowserHost,
    url: string,
    ownerThreadId: string | null,
    ownerAgentId: string | null,
    focus: boolean,
    closeOnFailure: boolean,
    firstLoadTimeoutMs: number | null,
    openedBy: "person" | "agent" | "call",
    privateSession?: Session,
    firstLoadEnd: NavigationEnd = "load",
    kept = false,
  ): Effect.fn.Return<BrowserTab, BrowserOperationError> {
    if (this.#memoryLow()) {
      if (this.#ownedTabs(ownerThreadId, ownerAgentId).some((tab) => !tab.pendingRestore)) {
        return yield* browserFailure(new Error(this.#lowMemoryText()));
      }
      if (this.#memoryCritical()) return yield* browserFailure(new Error(this.#noMemoryText()));
    }
    const normalizedUrl = yield* browserSync(() => normalizeBrowserUrl(url));
    const tabSession = privateSession || !ownerAgentId ? undefined : yield* this.#agentTabSession(ownerAgentId);
    if (!privateSession)
      yield* this.#applySessionProxy(tabSession).pipe(
        Effect.timeoutOrElse({
          duration: PROFILE_PROXY_TIMEOUT_MS,
          orElse: () => Effect.fail(pageLoadFailure(navigationTimeoutBeforeCommit())),
        }),
      );
    if (!this.#hasTabCapacity(ownerThreadId, ownerAgentId))
      yield* this.#makeRoom(ownerThreadId, ownerAgentId, openedBy);
    if (!this.#hasTabCapacity(ownerThreadId, ownerAgentId)) {
      return yield* browserFailure(
        new Error(
          sourceText("error.backend.browserTabLimit", { limit: this.#tabLimitFor(ownerThreadId, ownerAgentId) }),
        ),
      );
    }
    const previouslyFocused = focus ? null : this.#focusedContentsOutsideTabs();
    const tab = this.#createTab(
      randomUUID(),
      normalizedUrl,
      ownerThreadId,
      ownerAgentId,
      defaultBrowserEnvironment(),
      undefined,
      privateSession,
      tabSession,
    );

    if (openedBy === "person") tab.openedByPerson = true;
    if (kept) tab.kept = true;
    this.#tabs.set(tab.id, tab);
    this.#addTabOrder(tab.id);
    this.#bindTabEvents(tab);
    if (openedBy === "person" || (openedBy === "agent" && !this.#pageWatched())) this.#activeTabId = tab.id;
    tab.focusOnVisible = focus;
    tab.focusOnCommit = focus;
    this.#syncAttachedView();
    if (!focus) restoreWebContentsFocus(previouslyFocused, tab.contents);
    this.#emitChanged();
    return yield* Effect.gen({ self: this }, function* () {
      yield* this.#persistState();

      const loadGeneration = tab.loadGeneration;
      yield* Effect.gen({ self: this }, function* () {
        tab.opening = true;
        yield* navigateAndWait(
          tab.contents,
          () => tab.contents.loadURL(normalizedUrl, browserLoadOptions()),
          firstLoadTimeoutMs,
          "keep",
          firstLoadEnd,
        ).pipe(
          Effect.catchIf(isCommittedNavigationTimeout, () => Effect.void),
          Effect.ensuring(Effect.sync(() => (tab.opening = false))),
        );
        if (focus) {
          this.#focusTabInFocusedApp(tab);
          setImmediate(() => this.#focusTabInFocusedApp(tab));
        } else restoreWebContentsFocus(previouslyFocused, tab.contents);
      }).pipe(
        Effect.catch((operationFailure) =>
          Effect.gen({ self: this }, function* () {
            const error = operationFailure.cause;
            if (this.#tabs.get(tab.id) === tab && tab.loadGeneration !== loadGeneration) return;
            let switchedActive = false;
            if (this.#tabs.get(tab.id) === tab && (closeOnFailure || tab.contents.isDestroyed())) {
              this.#unmountView(tab.view);
              this.#tabs.delete(tab.id);
              this.#removeTabOrder(tab.id);
              this.#forgetLocation(tab.id);
              this.#userControlTabIds.delete(tab.id);
              this.#teachRecordings.delete(tab.id);
              this.#completeUserControlWaiters(tab.id);
              yield* tab.engine.destroy();
              tab.contents.close();
              if (this.#activeTabId === tab.id) {
                this.#activeTabId = this.#tabOrder[0] ?? null;
                switchedActive = true;
              }
              this.#syncAttachedView();
            }
            this.#emitChanged();
            if (switchedActive) yield* this.#wakeActiveTab();
            yield* this.#persistState();
            const proxyFailure = yield* this.#loadFailure(tab, operationFailure, normalizedUrl);
            if (proxyFailure !== operationFailure) return yield* pageLoadFailure(proxyFailure);
            const certificateFailure = closeOnFailure ? operationFailure : certificateLoadFailure(operationFailure);
            if (certificateFailure !== operationFailure) return yield* pageLoadFailure(certificateFailure);
            const openFailed = sourceText("error.backend.browserOpenFailed", {
              url: normalizedUrl,
              reason: String(error),
            });
            const openFailure = browserFailure(new Error(this.#crashText(tab, openFailed), { cause: error }));
            return yield* isTabClosedDuringNavigation(operationFailure) ? openFailure : pageLoadFailure(openFailure);
          }),
        ),
      );

      return toPublicTab(tab);
    }).pipe(Effect.onInterrupt(() => this.close(tab.id).pipe(Effect.ignore)));
  }).bind(this);

  #hasTabCapacity(ownerThreadId: string | null, ownerAgentId: string | null): boolean {
    return this.#hasOwnedTabCapacity(ownerThreadId, ownerAgentId) && this.#hasGlobalTabCapacity();
  }

  #hasOwnedTabCapacity(ownerThreadId: string | null, ownerAgentId: string | null): boolean {
    return (
      this.#ownedTabs(ownerThreadId, ownerAgentId).length + this.#ownedDormantTabs(ownerThreadId, ownerAgentId).length <
      this.#tabLimit()
    );
  }

  #hasGlobalTabCapacity(): boolean {
    return this.#awakeTabs().length < this.#totalTabLimit();
  }

  #lowMemoryText(): string {
    return sourceText(
      this.#memoryHost === "computer" ? "error.backend.browserLowMemoryComputer" : "error.backend.browserLowMemory",
    );
  }

  #noMemoryText(): string {
    return sourceText(
      this.#memoryHost === "computer" ? "error.backend.browserNoMemoryComputer" : "error.backend.browserNoMemory",
    );
  }

  #tabLimitFor(ownerThreadId: string | null, ownerAgentId: string | null): number {
    return this.#hasOwnedTabCapacity(ownerThreadId, ownerAgentId) ? this.#totalTabLimit() : this.#tabLimit();
  }

  #liveTabs(): BrowserHostTab[] {
    return [...this.#tabs.values()].filter((tab) => !tab.closing && !tab.contents.isDestroyed());
  }

  #awakeTabs(): BrowserHostTab[] {
    return this.#liveTabs().filter((tab) => !tab.pendingRestore);
  }

  #ownedTabs(ownerThreadId: string | null, ownerAgentId: string | null): BrowserHostTab[] {
    return this.#liveTabs().filter(
      (tab) => tab.ownerThreadId === ownerThreadId && (tab.ownerAgentId === null || tab.ownerAgentId === ownerAgentId),
    );
  }

  #ownedDormantTabs(ownerThreadId: string | null, ownerAgentId: string | null): DormantRestoredTab[] {
    return [...this.#dormantTabs.values()].filter(
      (tab) => tab.ownerThreadId === ownerThreadId && (tab.ownerAgentId === null || tab.ownerAgentId === ownerAgentId),
    );
  }

  readonly activate = Effect.fn("BrowserHost.activate")(function* (
    this: BrowserHost,
    tabId: string,
  ): Effect.fn.Return<void, BrowserOperationError> {
    if (!this.#hasTab(tabId)) return yield* browserFailure(new Error(`Unknown browser tab: ${tabId}`));
    const generation = ++this.#activeTabGeneration;
    this.#activeTabId = tabId;
    this.#syncAttachedView();
    this.#emitChanged();
    const existing = this.#tabs.get(tabId);
    const tab = existing ?? (yield* this.#materializeDormantTab(tabId));
    if (this.#activeTabGeneration !== generation || this.#activeTabId !== tab.id) return;
    yield* this.#wake(tab);
    tab.lastUsedAt = Date.now();
    this.#unthrottle(tab);
    this.#syncAttachedView();
    this.#emitChanged();
    yield* this.#persistState();
  }).bind(this);

  readonly navigate = Effect.fn("BrowserHost.navigate")(function* (
    this: BrowserHost,
    tabId: string,
    direction: BrowserNavigationDirection,
  ): Effect.fn.Return<void, BrowserOperationError> {
    this.#allowNextAppLinkNote(tabId);
    yield* this.#leaveSilentPage(tabId, direction);
    yield* this.#enqueue(tabId, (tab, keepQueueBlocked) =>
      Effect.gen({ self: this }, function* () {
        const deadline = Date.now() + NAVIGATION_TIMEOUT_MS;
        const newDocument = yield* opensNewDocument(
          tab.contents,
          untilStopped(
            tab,
            navigateAndWait(
              tab.contents,
              () => navigateHistory(tab.contents, direction),
              NAVIGATION_TIMEOUT_MS,
              "keep",
              "ready",
            ).pipe(Effect.catchIf(isSlowShownPage, () => Effect.void)),
          ),
        ).pipe(Effect.mapError(navigationLoadFailure));
        if (newDocument) keepQueueBlocked(waitForPageLoad(tab.contents, Math.max(0, deadline - Date.now())));
      }),
    );
  }).bind(this);

  readonly loadUrl = Effect.fn("BrowserHost.loadUrl")(function* (
    this: BrowserHost,
    tabId: string,
    url: string,
    end: NavigationEnd = "load",
  ): Effect.fn.Return<void, BrowserOperationError> {
    const normalizedUrl = yield* browserSync(() => normalizeBrowserUrl(url));
    this.#allowNextAppLinkNote(tabId);
    yield* this.#leaveSilentPage(tabId);
    yield* this.#enqueue(
      tabId,
      (tab) =>
        Effect.gen({ self: this }, function* () {
          tab.loadGeneration += 1;
          tab.focusOnCommit = true;
          yield* untilStopped(
            tab,
            navigateAndWait(
              tab.contents,
              () => tab.contents.loadURL(normalizedUrl, browserLoadOptions()),
              end === "ready" ? AGENT_OPEN_LOAD_TIMEOUT_MS : undefined,
              end === "ready" ? "stop" : "keep",
              end,
            ),
          ).pipe(
            Effect.catchIf(
              (failure) => end === "load" && isSlowShownPage(failure),
              () => Effect.void,
            ),
            Effect.catch((failure) =>
              this.#loadFailure(tab, failure, normalizedUrl).pipe(
                Effect.flatMap((loadFailure) =>
                  Effect.fail(navigationLoadFailure(certificateLoadFailure(loadFailure))),
                ),
              ),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                tab.focusOnCommit = false;
              }),
            ),
          );
          this.#focusTabInFocusedApp(tab);
        }),
      true,
    );
  }).bind(this);

  readonly reload = Effect.fn("BrowserHost.reload")(function* (
    this: BrowserHost,
    tabId: string,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tab = this.#tabs.get(tabId);
    const protection = tab?.secret;
    if (tab && protection?.submitted) return yield* this.#reloadProtected(tab, protection);
    this.#allowNextAppLinkNote(tabId);
    yield* this.#leaveSilentPage(tabId);
    yield* this.#reloadPage(tabId);
  }).bind(this);

  readonly #reloadPage = Effect.fn("BrowserHost.reloadPage")(function* (this: BrowserHost, tabId: string) {
    yield* this.#enqueue(
      tabId,
      (tab) =>
        Effect.gen({ self: this }, function* () {
          return yield* untilStopped(
            tab,
            reloadFromNetwork(tab, (initiate) => navigateAndWait(tab.contents, initiate)),
          ).pipe(Effect.mapError(navigationLoadFailure));
        }),
      true,
    );
  });

  readonly importSignIn = Effect.fn("BrowserHost.importSignIn")(function* (
    this: BrowserHost,
    tabId: string,
    cookies: readonly BrowserSignInCookie[],
    storage: BrowserSignInStorage | null = null,
    wholeSite = false,
  ): Effect.fn.Return<{ cookies: number; storage: number }, BrowserOperationError> {
    const tab = yield* this.#requireTab(tabId);
    const page = URL.canParse(tab.contents.getURL()) ? new URL(tab.contents.getURL()) : null;
    if (!page || (page.protocol !== "https:" && page.protocol !== "http:")) return { cookies: 0, storage: 0 };
    const target = this.#tabSession(tab);
    const sessionCookieExpiration = tab.privateSession ? null : keptSessionCookieExpiration(Date.now());
    const results = yield* Effect.forEach(
      cookies.filter((cookie) =>
        wholeSite
          ? browserSignInCookieFitsSite(cookie.domain, page.hostname)
          : browserSignInCookieFitsHost(cookie.domain, page.hostname),
      ),
      (cookie) => {
        const expirationDate = cookie.expirationDate ?? sessionCookieExpiration;
        return browserCall(() =>
          target.cookies.set({
            url: `${cookie.secure ? "https" : "http"}://${cookie.domain.replace(/^\./u, "")}${cookie.path}`,
            name: cookie.name,
            value: cookie.value,
            ...(cookie.domain.startsWith(".") ? { domain: cookie.domain } : {}),
            path: cookie.path,
            secure: cookie.secure,
            httpOnly: cookie.httpOnly,
            sameSite: cookie.sameSite,
            ...(expirationDate === null ? {} : { expirationDate }),
          }),
        ).pipe(Effect.match({ onSuccess: () => 1, onFailure: () => 0 }));
      },
    );
    const count = results.reduce((total, set) => total + set, 0);
    if (count > 0) yield* browserCall(() => target.cookies.flushStore());
    const stored =
      storage && storage.entries.length > 0 && storage.origin === page.origin
        ? yield* browserCall(() =>
            tab.contents.executeJavaScriptInIsolatedWorld(SIGN_IN_STORAGE_WORLD, [
              {
                code: `((origin, entries) => { if (location.origin !== origin) return 0; let set = 0; for (const [name, value] of entries) { try { localStorage.setItem(name, value); set += 1; } catch {} } return set; })(${JSON.stringify(storage.origin)}, ${JSON.stringify(storage.entries.map((entry) => [entry.name, entry.value]))})`,
              },
            ]),
          ).pipe(
            Effect.timeoutOption(SIGN_IN_STORAGE_WRITE_TIMEOUT_MS),
            Effect.map((set) => (Option.isSome(set) && isNumber(set.value) ? set.value : 0)),
            Effect.catch(() => Effect.succeed(0)),
          )
        : 0;
    if (count === 0 && stored === 0) return { cookies: 0, storage: 0 };
    if (this.#takeoverTabIds.has(tabId)) this.#takeoverSignInTabIds.add(tabId);
    yield* this.reload(tabId).pipe(Effect.ignore);
    return { cookies: count, storage: stored };
  }).bind(this);

  readonly answerHttpSignIn = Effect.fn("BrowserHost.answerHttpSignIn")(function* (
    this: BrowserHost,
    input: BrowserHttpSignInInput,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tab = yield* this.#requireTab(input.tabId);
    const prompt = tab.httpSignIn;
    if (!prompt || !answersHttpSignInPrompt(input, prompt.origin))
      return yield* browserFailure(new Error(sourceText("error.backend.browserHttpSignInInactive")));
    if ("cancel" in input) tab.httpSignInQuietOrigin = prompt.origin;
    if (prompt.held) return yield* this.#answerHeldSignIn(tab, prompt.held.requests, "cancel" in input ? null : input);
    delete tab.httpSignIn;
    this.#emitChanged();
    if ("cancel" in input) return;
    tab.httpSignInAnswer = {
      origin: prompt.origin,
      realm: prompt.realm,
      username: input.username,
      password: input.password,
    };
    if (this.#takeoverTabIds.has(input.tabId)) this.#takeoverSignInTabIds.add(input.tabId);
    yield* this.reload(input.tabId).pipe(Effect.ignore);
  }).bind(this);

  readonly #answerHeldSignIn = Effect.fn("BrowserHost.answerHeldSignIn")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
    requests: Set<number>,
    answer: { username: string; password: string } | null,
  ) {
    const done = Deferred.makeUnsafe<void>();
    if (answer) tab.httpSignInAnswered = { requests, done };
    settleHeldSignIn(tab, answer);
    this.#emitChanged();
    if (!answer) return;
    if (this.#takeoverTabIds.has(tab.id)) this.#takeoverSignInTabIds.add(tab.id);
    yield* Deferred.await(done).pipe(Effect.timeoutOption(HELD_SIGN_IN_RESULT_WAIT_MS));
  });

  readonly changeElementNotes = Effect.fn("BrowserHost.changeElementNotes")(function* (
    this: BrowserHost,
    input: BrowserElementNotesChange,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tab = yield* this.#requireTab(input.tabId);
    if (input.kind === "start") return yield* this.#elementNotes.start(tab, input.labels);
    if (input.kind === "stop") return yield* this.#elementNotes.stop(tab);
    if (input.kind === "remove") return yield* this.#elementNotes.remove(tab, input.noteId);
    return yield* this.#elementNotes.open(tab, input.noteId);
  }).bind(this);

  readonly takeElementNotes = Effect.fn("BrowserHost.takeElementNotes")(function* (
    this: BrowserHost,
    tabId: string,
  ): Effect.fn.Return<BrowserElementNote[], BrowserOperationError> {
    const tab = yield* this.#requireTab(tabId);
    return yield* this.#elementNotes.take(tab);
  }).bind(this);

  readonly stop = Effect.fn("BrowserHost.stop")(function* (
    this: BrowserHost,
    tabId: string,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tab = yield* this.#requireTab(tabId);
    if (!tab.contents.isLoading()) return;
    tab.loadGeneration += 1;
    yield* browserSync(() => tab.contents.stop());
  }).bind(this);

  readonly clearSiteData = Effect.fn("BrowserHost.clearSiteData")(function* (
    this: BrowserHost,
    tabId: string,
    expectedOrigin: string,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tab = yield* this.#requireTab(tabId);
    const origin = webPageOrigin(currentTabUrl(tab));
    if (origin === null)
      return yield* browserFailure(new Error(sourceText("error.backend.browserSiteDataUnavailable")));
    if (origin !== expectedOrigin)
      return yield* browserFailure(new Error(sourceText("error.backend.browserSiteDataMoved")));
    const target = this.#tabSession(tab);
    yield* browserCall(() => target.clearStorageData({ origin, storages: SITE_DATA_STORAGES }));
    const host = new URL(origin).hostname.toLowerCase();
    const cookies = yield* browserCall(() => target.cookies.get({}));
    yield* Effect.forEach(
      cookies.filter((cookie) => cookieSentToHost(cookie, host)),
      (cookie) => browserCall(() => target.cookies.remove(cookieUrl(cookie, host), cookie.name)),
      { discard: true },
    );
    yield* browserCall(() => target.cookies.flushStore());
    const shown = this.#sessionTabs(target).filter(
      (other) =>
        !other.closing &&
        !other.pendingRestore &&
        !other.contents.isDestroyed() &&
        webPageOrigin(currentTabUrl(other)) === origin,
    );
    for (const other of shown)
      yield* Effect.forkIn(this.reload(other.id).pipe(Effect.ignore), other.scope, { startImmediately: true });
  }).bind(this);

  readonly answerPermission = Effect.fn("BrowserHost.answerPermission")(function* (
    this: BrowserHost,
    answer: BrowserPermissionAnswer,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tab = yield* this.#requireTab(answer.tabId);
    const origin = this.#locations.pendingOrigin(tab.id, answer.requestId);
    if (origin === null || this.#answeringLocations.has(answer.requestId)) return;
    this.#answeringLocations.add(answer.requestId);
    yield* this.#applyLocationAnswer(tab, origin, answer).pipe(
      Effect.ensuring(Effect.sync(() => this.#answeringLocations.delete(answer.requestId))),
    );
  }).bind(this);

  readonly #applyLocationAnswer = Effect.fn("BrowserHost.applyLocationAnswer")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
    origin: string,
    answer: BrowserPermissionAnswer,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const location = answer.allow ? answer.location : undefined;
    if (location) {
      const applied = yield* tab.engine.setLocation(location).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      );
      if (!applied) {
        this.#locations.decide(tab.id, answer.requestId, false);
        return yield* browserFailure(new Error(sourceText("error.backend.browserLocationFailed")));
      }
      this.#sharedLocations.set(tab.id, location);
    } else if (this.#sharedLocations.delete(tab.id)) yield* tab.engine.setLocation(null);
    const owner = locationOwner(tab);
    const alwaysOwner =
      answer.allow && answer.always === true && owner ? (location ? owner : EVERY_LOCATION_OWNER) : null;
    const alwaysKey = alwaysOwner && location ? alwaysLocationKey(alwaysOwner, origin) : null;
    const alwaysBefore = alwaysKey ? this.#alwaysLocations.get(alwaysKey) : undefined;
    if (alwaysKey && location) this.#alwaysLocations.set(alwaysKey, location);
    if (this.#locations.decide(tab.id, answer.requestId, answer.allow, alwaysOwner)) return;
    if (alwaysKey && this.#alwaysLocations.get(alwaysKey) === location) {
      if (alwaysBefore) this.#alwaysLocations.set(alwaysKey, alwaysBefore);
      else this.#alwaysLocations.delete(alwaysKey);
    }
    if (location && this.#sharedLocations.get(tab.id) === location) {
      this.#sharedLocations.delete(tab.id);
      yield* tab.engine.setLocation(null);
    }
  }).bind(this);

  #locationAsker(contents: WebContents | null): { tab: BrowserHostTab; owner: string; origin: string } | null {
    const tab = contents ? [...this.#tabs.values()].find((candidate) => candidate.contents === contents) : undefined;
    const owner = tab ? locationOwner(tab) : null;
    if (!tab || !owner || tab.secret || tab.privateSession || tab.closing) return null;
    const origin = webPageOrigin(tab.contents.getURL());
    return origin ? { tab, owner, origin } : null;
  }

  #askLocation(contents: WebContents, answer: (granted: boolean) => void): void {
    const asker = this.#locationAsker(contents);
    if (!asker) {
      answer(false);
      return;
    }
    const { tab, owner, origin } = asker;
    this.#locations.ask(tab.id, owner, origin, (granted) => {
      const shared = granted
        ? (this.#sharedLocations.get(tab.id) ?? this.#alwaysLocations.get(alwaysLocationKey(owner, origin)))
        : undefined;
      if (!shared) {
        answer(granted);
        return;
      }
      this.#sharedLocations.set(tab.id, shared);
      void runCauseEffect(tab.engine.setLocation(shared)).then(
        () => answer(this.#sharedLocations.get(tab.id) === shared),
        () => answer(false),
      );
    });
  }

  #locationAllowed(contents: WebContents | null): boolean {
    const asker = this.#locationAsker(contents);
    return asker !== null && this.#locations.allowed(asker.tab.id, asker.owner, asker.origin);
  }

  #forgetLocation(tabId: string): void {
    this.#locations.forget(tabId);
    this.#sharedLocations.delete(tabId);
  }

  readonly close = Effect.fn("BrowserHost.close")(function* (
    this: BrowserHost,
    tabId: string,
    reason?: BrowserTabCloseReason | "opener",
  ): Effect.fn.Return<void, BrowserOperationError> {
    const dormant = this.#dormantTabs.get(tabId);
    if (dormant) {
      if (reason && !this.#pageClosedTabs.has(tabId)) this.#noteClosedTab(dormant, reason);
      const tabIds = [...this.#tabOrder];
      const closedIndex = tabIds.indexOf(tabId);
      const browserHadFocus = this.#tabHasFocus();
      this.#dormantTabs.delete(tabId);
      this.#removeTabOrder(tabId);
      this.#forgetLocation(tabId);
      this.#takeoverTabIds.delete(tabId);
      this.#takeoverSignInTabIds.delete(tabId);
      this.#userControlTabIds.delete(tabId);
      this.#teachRecordings.delete(tabId);
      this.#completeUserControlWaiters(tabId);
      const switchedActive = this.#activeTabId === tabId;
      if (switchedActive) {
        this.#activeTabId =
          tabIds.slice(closedIndex + 1).find((id) => this.#hasTab(id)) ??
          tabIds
            .slice(0, closedIndex)
            .reverse()
            .find((id) => this.#hasTab(id)) ??
          null;
        this.#setTabFocusOnVisible(this.#activeTabId, browserHadFocus);
      }
      this.#syncAttachedView();
      this.#emitChanged();
      if (switchedActive) yield* this.#wakeActiveTab();
      yield* this.#persistState();
      return;
    }
    const tab = this.#tabs.get(tabId);
    if (!tab) return;
    if (reason && !this.#pageClosedTabs.has(tabId)) this.#noteClosedTab(tab, reason);
    const tabIds = [...this.#tabOrder];
    const closedIndex = tabIds.indexOf(tabId);
    const browserHadFocus = tab.focusedAtPageClose === true || this.#tabHasFocus();
    this.#unmountView(tab.view);
    this.#releaseScriptedDocument(tab);
    this.#tabs.delete(tabId);
    this.#removeTabOrder(tabId);
    this.#forgetLocation(tabId);
    settleHeldSignIn(tab, null);
    const signInSession = tab.popup ? undefined : tab.privateSession;
    const childDrains = [...this.#tabs.values()]
      .filter((child) => child.openerTabId === tabId || (signInSession && child.privateSession === signInSession))
      .map((child) => this.close(child.id, "opener"));
    this.#takeoverTabIds.delete(tabId);
    this.#takeoverSignInTabIds.delete(tabId);
    this.#userControlTabIds.delete(tabId);
    this.#teachRecordings.delete(tabId);
    this.#completeUserControlWaiters(tabId);

    const switchedActive = this.#activeTabId === tabId;
    if (switchedActive) {
      this.#activeTabId =
        (tab.openerTabId && this.#hasTab(tab.openerTabId) ? tab.openerTabId : null) ??
        tabIds.slice(closedIndex + 1).find((id) => this.#hasTab(id)) ??
        tabIds
          .slice(0, closedIndex)
          .reverse()
          .find((id) => this.#hasTab(id)) ??
        null;
      this.#setTabFocusOnVisible(this.#activeTabId, browserHadFocus);
    }
    this.#syncAttachedView();
    this.#emitChanged();
    tab.closing = true;
    this.#releaseTabBuffers(tab);
    if (tab.sleeping) tab.sleeping.preview = null;
    tab.engine.releaseDialogs();
    const destroy = yield* Effect.forkIn(
      Effect.gen({ self: this }, function* () {
        const queueDrains = (milliseconds: number) =>
          Deferred.await(tab.queue).pipe(Effect.timeoutOption(milliseconds), Effect.map(Option.isSome));
        let drained = yield* queueDrains(CLOSE_QUEUE_WAIT_MS);
        if (!drained) {
          logger.warn("A browser tab closed before an earlier operation on it finished.", {
            tabId,
            host: logUrlHost(tab.requestedUrl),
            pendingOperations: tab.pendingOperations,
          });
          tab.pageClosing = true;
          yield* closeAfterPageLeaves(tab.contents);
          drained = yield* queueDrains(CLOSED_PAGE_DRAIN_MS);
        }
        yield* Effect.all(childDrains, { concurrency: "unbounded", discard: true });
        const discarded = yield* Effect.exit(this.#recorder.discard(tabId));
        yield* tab.engine.destroy();
        if (drained) yield* Scope.close(tab.scope, Exit.void);
        else yield* Effect.forkDetach(Scope.close(tab.scope, Exit.void), { startImmediately: true });
        yield* closeAfterPageLeaves(tab.contents);
        const privateSession = tab.privateSession;
        if (privateSession && ![...this.#tabs.values()].some((other) => other.privateSession === privateSession))
          yield* this.#privateSessions.release(privateSession, [tab.contents]);
        if (Exit.isFailure(discarded)) return yield* Effect.failCause(discarded.cause);
      }),
      this.#scope,
      { startImmediately: true, uninterruptible: true },
    );
    this.#closingTabDrains.set(tab.id, { tab, drain: destroy });
    if (switchedActive) yield* this.#wakeActiveTab();
    const results = yield* Effect.all([Fiber.join(destroy), this.#persistState()].map(Effect.exit), {
      concurrency: "unbounded",
    });
    if (this.#closingTabDrains.get(tab.id)?.drain === destroy) this.#closingTabDrains.delete(tab.id);
    const failure = results.find(Exit.isFailure);
    if (failure) return yield* Effect.failCause(failure.cause);
  }, Effect.uninterruptible).bind(this);

  readonly beginTakeover = Effect.fn("BrowserHost.beginTakeover")(function* (
    this: BrowserHost,
    tabId: string,
  ): Effect.fn.Return<boolean, BrowserOperationError> {
    const tab = yield* this.#requireLiveTab(tabId);
    const wasPendingRestore = tab.pendingRestore !== undefined;
    if (wasPendingRestore) yield* this.#wake(tab);
    tab.takeoverStartPage = currentPageWithoutQuery(tab);
    const reloaded = wasPendingRestore ? false : yield* this.#leaveSilentPage(tabId);
    if (reloaded) yield* this.#reloadPage(tabId).pipe(Effect.timeoutOption(CRASH_RELOAD_TIMEOUT_MS), Effect.ignore);
    if (this.#tabs.get(tabId) !== tab || tab.closing)
      return yield* browserFailure(new Error(sourceText("error.backend.browserTabNotFound")));
    tab.engine.invalidateReferences();
    this.#takeoverTabIds.add(tabId);
    this.#noteTakeoverInput(tab);
    this.#endPressHold(tab);
    this.#takeoverSignInTabIds.delete(tabId);
    stopCookieBanners(tab.contents);
    this.#syncAttachedView();
    tab.diagnostics.clearDiagnostics();
    this.#emitChanged();
    yield* this.#discardRecordingForPerson(tabId).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          tab.diagnostics.clearDiagnostics();
          this.#takeoverTabIds.delete(tabId);
        }),
      ),
    );
    return reloaded;
  }).bind(this);

  readonly takeUserControl = Effect.fn("BrowserHost.takeUserControl")(function* (
    this: BrowserHost,
    tabId: string,
    holder: BrowserUserControlHolder,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#holdTab(tabId, holder, null);
  }).bind(this);

  readonly #holdTab = Effect.fn("BrowserHost.holdTab")(function* (
    this: BrowserHost,
    tabId: string,
    holder: BrowserUserControlHolder,
    pressedDuring: ReadonlyMap<string, string> | null,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tab = yield* this.#requireLiveTab(tabId, true);
    if (tab.secret) return yield* browserFailure(new Error(sourceText("error.backend.browserUserControlBusy")));
    this.#pressHolds.delete(tabId);
    if (this.#userControlTabIds.has(tabId)) return this.#fitHeldPage();
    tab.engine.invalidateReferences();
    this.#userControlTabIds.set(tabId, holder);
    if (pressedDuring) this.#pressHolds.set(tabId, new Map(pressedDuring));
    this.#fitHeldPage();
    stopCookieBanners(tab.contents);
    tab.diagnostics.clearDiagnostics();
    this.#emitChanged();
    yield* this.#discardRecordingForPerson(tabId).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          if (this.#userControlTabIds.get(tabId) === holder) this.#endUserControl(tabId);
        }),
      ),
    );
  });

  #discardRecordingForPerson(tabId: string): Effect.Effect<void, BrowserOperationError> {
    const recordedAtStart = this.#recorder.isRecording(tabId);
    const pendingRecordingOps = this.#recordingOpsPending.get(tabId) ?? 0;
    const tab = this.#tabs.get(tabId);
    const hasRunningAction = tab !== undefined && tab.pendingOperations > (tab.previewCapture ? 1 : 0);
    if (!recordedAtStart && pendingRecordingOps === 0 && !hasRunningAction) return Effect.void;
    return this.#enqueue(
      tabId,
      () =>
        recordedAtStart || this.#recorder.isRecording(tabId) ? this.#recorder.discardWithVideo(tabId) : Effect.void,
      true,
    );
  }

  #withRecordingOp<A, E>(tabId: string, effect: Effect.Effect<A, E>): Effect.Effect<A, E> {
    return Effect.suspend(() => {
      this.#recordingOpsPending.set(tabId, (this.#recordingOpsPending.get(tabId) ?? 0) + 1);
      return effect.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            const remaining = (this.#recordingOpsPending.get(tabId) ?? 1) - 1;
            if (remaining <= 0) this.#recordingOpsPending.delete(tabId);
            else this.#recordingOpsPending.set(tabId, remaining);
          }),
        ),
      );
    });
  }

  releaseUserControl(tabId: string): void {
    if (!this.#userControlTabIds.has(tabId)) return;
    const tab = this.#tabs.get(tabId);
    if (tab) {
      tab.engine.invalidateReferences();
      tab.diagnostics.clearDiagnostics();
    }
    this.#endUserControl(tabId);
  }

  readonly startTeach = Effect.fn("BrowserHost.startTeach")(function* (
    this: BrowserHost,
    tabId: string,
    holder: BrowserUserControlHolder,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tab = yield* this.#requireLiveTab(tabId, true);
    if (tab.ownerAgentId === null || tab.privateSession)
      return yield* browserFailure(new Error(sourceText("error.backend.browserTeachUnavailable")));
    const held = this.#userControlTabIds.get(tabId);
    if (held && !sameUserControlHolder(held, holder))
      return yield* browserFailure(new Error(sourceText("error.backend.browserTeachBusy")));
    yield* this.takeUserControl(tabId, holder);
    const current = this.#userControlTabIds.get(tabId);
    if (this.#tabs.get(tabId) !== tab || !current || !sameUserControlHolder(current, holder))
      return yield* browserFailure(new Error(sourceText("error.backend.browserTabNotFound")));
    this.#teachRecordings.set(tabId, { holder: current, startedAt: Date.now(), steps: [] });
    const place = stepPlace(tab.engine.scrubText(tab.contents.getURL()));
    const title = stepText(tab.engine.scrubText(tab.contents.getTitle()));
    if (place) this.#recordTeachStep(tab, { kind: "page", ...place, ...(title ? { title } : {}) });
  }).bind(this);

  stopTeach(tabId: string, holder: BrowserUserControlHolder, save: boolean): BrowserTeachStep[] {
    const recording = this.#teachRecordings.get(tabId);
    if (!recording || !sameUserControlHolder(recording.holder, holder)) return [];
    this.#teachRecordings.delete(tabId);
    this.releaseUserControl(tabId);
    return save ? recording.steps : [];
  }

  #recordTeachStep(tab: BrowserHostTab, step: BrowserTeachStep): boolean {
    const recording = this.#teachRecordings.get(tab.id);
    if (!recording) return false;
    if (tab.secret || tab.privateSession || tab.contents.isDestroyed()) return true;
    if (recording.steps.length >= TEACH_MAX_STEPS || Date.now() - recording.startedAt > TEACH_MAX_DURATION_MS)
      return true;
    const last = recording.steps.at(-1);
    if (step.kind === "page" && last?.kind === "page" && last.host === step.host && last.path === step.path) {
      if (step.title !== undefined) recording.steps[recording.steps.length - 1] = step;
    } else recording.steps.push(step);
    return true;
  }

  releaseUserControlHeldBy(owner: BrowserUserControlOwner): void {
    for (const [tabId, holder] of [...this.#userControlTabIds]) {
      if (
        (owner.kind === "local" && holder.kind === "local") ||
        (owner.kind === "session" && holder.kind === "member" && holder.sessionId === owner.sessionId) ||
        (owner.kind === "member" && holder.kind === "member" && holder.memberId === owner.memberId)
      )
        this.releaseUserControl(tabId);
    }
  }

  releaseUserControlRefused(refused: (tabId: string, holder: BrowserUserControlHolder) => boolean): void {
    for (const [tabId, holder] of [...this.#userControlTabIds])
      if (refused(tabId, holder)) this.releaseUserControl(tabId);
  }

  userControlTabFor(params: DynamicToolCallParams): string | null {
    return this.#heldTabFor(params) ?? this.#returnedTabFor(params);
  }

  #returnedTabFor(params: DynamicToolCallParams): string | null {
    if (this.#userControlPausedTurns.size === 0) return null;
    const args = TAB_SET_TOOLS.has(params.tool)
      ? undefined
      : repairBrowserToolInput(params.tool, params.arguments).value;
    for (const [id, turns] of this.#userControlPausedTurns) {
      if (this.#userControlTabIds.has(id) || turns.get(params.threadId) !== params.turnId) continue;
      if (args !== undefined && !(isRecord(args) && args.tabId === id)) continue;
      if (this.toolCanUseTab(params, id)) return id;
    }
    return null;
  }

  #heldTabFor(params: DynamicToolCallParams): string | null {
    if (this.#userControlTabIds.size === 0) return null;
    if (TAB_SET_TOOLS.has(params.tool)) {
      for (const id of this.#userControlTabIds.keys()) {
        const tab = this.#liveTab(id);
        if (!tab || !this.#canUseToolTab(params, tab) || this.#userControlWaitLeft(id, params) === 0) continue;
        if (
          tab.ownerThreadId === null ||
          tab.ownerThreadId === params.threadId ||
          tab.sharedThreadIds?.has(params.threadId) ||
          tab.activeToolTurns?.get(params.threadId) === params.turnId
        )
          return id;
      }
      return null;
    }
    const args = repairBrowserToolInput(params.tool, params.arguments).value;
    const tabId = isRecord(args) ? args.tabId : undefined;
    if (!isString(tabId) || !this.#userControlTabIds.has(tabId)) return null;
    if (params.tool === "submit_secret" && this.#pressHolds.has(tabId)) return null;
    return this.toolCanUseTab(params, tabId) ? tabId : null;
  }

  #userControlWaitLeft(tabId: string, turn: BrowserToolTurn): number {
    const end = this.#userControlWaitEnds.get(tabId)?.get(turn.threadId);
    return end?.turnId === turn.turnId ? Math.max(0, end.at - performance.now()) : this.#userControlWaitMs;
  }

  #setUserControlWaitEnd(tabId: string, turn: BrowserToolTurn, at: number): void {
    const ends = this.#userControlWaitEnds.get(tabId) ?? new Map<string, { turnId: string; at: number }>();
    this.#userControlWaitEnds.set(tabId, ends.set(turn.threadId, { turnId: turn.turnId, at }));
  }

  awaitUserControlRelease(
    tabId: string,
    turn: BrowserToolTurn,
    answerBeforeMs = Number.POSITIVE_INFINITY,
  ): Effect.Effect<BrowserUserControlWait> {
    return Effect.suspend((): Effect.Effect<BrowserUserControlWait> => {
      this.#userControlPausedTurns.get(tabId)?.delete(turn.threadId);
      if (!this.#userControlTabIds.has(tabId)) return Effect.succeed("released");
      const waitMs = this.#userControlWaitLeft(tabId, turn);
      if (waitMs === 0) return Effect.succeed("held");
      this.#setUserControlWaitEnd(tabId, turn, performance.now() + waitMs);
      const released = Deferred.makeUnsafe<void>();
      const waiters = this.#userControlWaiters.get(tabId) ?? new Set<Deferred.Deferred<void>>();
      this.#userControlWaiters.set(tabId, waiters);
      waiters.add(released);
      return Deferred.await(released).pipe(
        Effect.as("released" as const),
        Effect.timeoutOrElse({
          duration: Math.min(waitMs, answerBeforeMs),
          orElse: () =>
            Effect.sync(() => {
              if (answerBeforeMs < waitMs) {
                const turns = this.#userControlPausedTurns.get(tabId) ?? new Map<string, string>();
                this.#userControlPausedTurns.set(tabId, turns.set(turn.threadId, turn.turnId));
                return { waitLeftMs: waitMs - answerBeforeMs };
              }
              this.#setUserControlWaitEnd(tabId, turn, 0);
              return "held";
            }),
        }),
        Effect.ensuring(
          Effect.sync(() => {
            waiters.delete(released);
            if (waiters.size === 0 && this.#userControlWaiters.get(tabId) === waiters)
              this.#userControlWaiters.delete(tabId);
          }),
        ),
      );
    });
  }

  #endPressHold(tab: BrowserHostTab): void {
    tab.personPressedAt = undefined;
    if (this.#pressHolds.has(tab.id)) this.releaseUserControl(tab.id);
  }

  #endPressHoldWithTurn(tab: BrowserHostTab): void {
    const pressedAt = tab.personPressedAt;
    this.#endPressHold(tab);
    tab.personPressedAt = pressedAt;
  }

  takeoverInputAt(tabId: string): number | undefined {
    return this.#tabs.get(tabId)?.takeoverInputAt;
  }

  #noteTakeoverInput(tab: BrowserHostTab): void {
    if (this.#takeoverTabIds.has(tab.id)) tab.takeoverInputAt = Date.now();
  }

  #notePersonPress(tab: BrowserHostTab): void {
    if (tab.secret || tab.elementNotes?.picking || this.#takeoverTabIds.has(tab.id)) return;
    tab.personPressedAt = Date.now();
    if (tab.activeToolTurns?.size) this.#holdForPerson(tab, tab.activeToolTurns);
  }

  #holdForPersonAtCursor(tab: BrowserHostTab, turn: { threadId: string; turnId: string }): void {
    const pressedAt = tab.personPressedAt;
    if (pressedAt === undefined || this.#userControlTabIds.has(tab.id)) return;
    tab.personPressedAt = undefined;
    if (Date.now() - pressedAt < RECENT_PRESS_MS && tab.contents.isFocused())
      this.#holdForPerson(tab, new Map([[turn.threadId, turn.turnId]]));
  }

  #holdForPerson(tab: BrowserHostTab, turns: ReadonlyMap<string, string>): void {
    if (
      !this.#offersUserControl ||
      this.#activeTabId !== tab.id ||
      tab.ownerAgentId === null ||
      tab.closing ||
      tab.elementNotes?.picking ||
      this.#userControlTabIds.has(tab.id)
    )
      return;
    void runCauseEffect(this.#holdTab(tab.id, { kind: "local" }, turns)).catch(() => undefined);
  }

  #releasePressHoldsOutOfView(): void {
    for (const tabId of [...this.#pressHolds.keys()]) {
      if (this.#offersUserControl && this.#activeTabId === tabId) continue;
      this.#pressHolds.delete(tabId);
      this.releaseUserControl(tabId);
    }
  }

  #endUserControl(tabId: string): void {
    this.#userControlTabIds.delete(tabId);
    this.#pressHolds.delete(tabId);
    const tab = this.#tabs.get(tabId);
    if (tab) tab.personPressedAt = undefined;
    this.#fitHeldPage();
    this.#reloadStoppedPageForAgent(tabId);
    this.#teachRecordings.delete(tabId);
    this.#completeUserControlWaiters(tabId);
    this.#emitChanged();
  }

  #reloadStoppedPageForAgent(tabId: string): void {
    const tab = this.#tabs.get(tabId);
    if (!tab?.pageStopped || tab.secret || tab.filledCard || tab.pendingRestore || tab.contents.isDestroyed()) return;
    if (this.#takeoverTabIds.has(tabId) || this.#userControlTabIds.has(tabId) || !tab.contents.isCrashed()) return;
    tab.pendingRestore = reloadCrashedPage;
    tab.diagnostics.add({
      kind: "load",
      level: "error",
      message: this.#crashText(tab, BROWSER_PAGE_CRASH_RELOADED),
    });
  }

  #completeUserControlWaiters(tabId: string): void {
    const waiters = this.#userControlWaiters.get(tabId);
    this.#userControlWaiters.delete(tabId);
    this.#userControlWaitEnds.delete(tabId);
    if (!this.#hasTab(tabId)) this.#userControlPausedTurns.delete(tabId);
    for (const released of waiters ?? []) Deferred.doneUnsafe(released, Exit.void);
  }

  readonly prepareSecret = Effect.fn("BrowserHost.prepareSecret")(function* (
    this: BrowserHost,
    params: DynamicToolCallParams,
  ): Effect.fn.Return<PreparedBrowserSecret, BrowserOperationError> {
    const call = yield* browserSync(() => parseBrowserToolCall("submit_secret", params.arguments));
    const args = call.args;
    const asked = this.#tabs.get(args.tabId);
    if (asked && this.#canUseToolTab(params, asked)) this.#endPressHold(asked);
    yield* browserSync(() => this.#requireToolTab(params, args.tabId));
    yield* this.#stopElementPicking(args.tabId);
    const tab = yield* this.#requireTab(args.tabId);
    if (tab.secret) return yield* browserFailure(new Error(sourceText("error.backend.authActive")));
    const url = yield* browserSync(() => new URL(currentTabUrl(tab)));
    if (!isWebProtocol(url)) return yield* browserFailure(new Error(sourceText("error.backend.authWebPageRequired")));
    yield* browserSync(() => this.#requireIsolatedFromConnectedTabs(tab, url.origin));
    const digitFields = args.method === "password" && args.targets.length > 2;
    if ((args.method !== "password" || digitFields) && args.digits < 4)
      return yield* browserFailure(new Error(sourceText("error.backend.authDigitsRange")));
    if (
      (args.method === "password"
        ? digitFields && (!args.loginId || args.targets.length !== args.digits + 1)
        : args.targets.length !== 1 && args.targets.length !== args.digits) ||
      (args.submission === "click") !== Boolean(args.submitTarget)
    )
      return yield* browserFailure(
        new Error(
          args.submission === "click" && !args.submitTarget
            ? "Invalid authentication targets: submission=click needs submitTarget."
            : args.submission !== "click" && args.submitTarget
              ? "Invalid authentication targets: submitTarget is only for submission=click."
              : args.method === "password"
                ? `Invalid authentication targets: method=password needs one field target, a password and its confirmation field, or, with loginId, the password field and then one code field or ${args.digits} digit field targets.`
                : `Invalid authentication targets: use one field target for the whole code, or ${args.digits} digit field targets.`,
        ),
      );
    const codeFields = args.method === "password" ? args.targets.length - 1 : args.targets.length;
    const pageAlerts: string[] = [];
    const protection = { origin: url.origin, submitted: false, replaced: false, running: false, pageAlerts };
    let pageAlert: string | undefined;
    tab.secret = protection;
    this.#elementNotes.secretChanged(tab);
    stopCookieBanners(tab.contents);
    this.#syncAttachedView();
    return yield* Effect.gen({ self: this }, function* () {
      const entry = yield* this.#enqueue(
        args.tabId,
        (_tab, keepQueueBlocked) =>
          Effect.gen({ self: this }, function* () {
            yield* this.#recorder.endBeforeSecret(args.tabId);
            tab.diagnostics.clearDiagnostics();
            return yield* boundEngineOperation(
              tab,
              tab.engine.prepareSecret(
                args.targets,
                args.submission,
                args.submitTarget,
                args.method === "password" && args.targets.length === 1,
                codeFields,
              ),
              10_000,
              "Authentication target resolution timed out.",
              keepQueueBlocked,
            );
          }),
        true,
      );
      const fieldOrigin = entry.origin;
      if (
        fieldOrigin !== url.origin &&
        (url.protocol === "http:" || !websiteMatchesOrigin({ url: url.origin, autofill: "anywhere" }, fieldOrigin))
      )
        return yield* browserFailure(
          new Error("The field target is in a frame of another site. Use browser takeover for this form."),
        );
      const requireIsolated = () => {
        this.#requireIsolatedFromConnectedTabs(tab, url.origin);
        if (fieldOrigin !== url.origin) this.#requireIsolatedFromConnectedTabs(tab, fieldOrigin);
      };
      yield* browserSync(requireIsolated);
      const second = args.targets.length === 2 ? entry.kinds[1] : undefined;
      const confirmation = args.method === "password" && second?.password === true && !second.oneTimeCode;
      const withCode = args.method === "password" && args.targets.length > 1 && !confirmation;
      if (confirmation && !entry.kinds[0]?.password)
        return yield* browserFailure(new Error("A password and its confirmation must both be password fields."));
      if (withCode && !args.loginId)
        return yield* browserFailure(
          new Error(
            "A password and its confirmation must both be password fields. A form that also asks for the authenticator code needs loginId.",
          ),
        );
      const agentScriptedOrigin =
        this.#agentCodeReaches(tab, [url.origin]) ||
        (yield* this.#agentCodeCanRead(tab, [fieldOrigin], entry.servedByWorker));
      return {
        request: {
          method: args.method,
          origin: fieldOrigin,
          digits: args.method === "password" ? 6 : args.digits,
          ...(args.method === "otp" ? { letters: true as const } : {}),
        },
        agentScriptedOrigin,
        agentScriptTabs: agentScriptedOrigin ? this.#agentScriptTabs(params, tab, [url.origin, fieldOrigin]) : [],
        vaultFillable:
          entry.hiddenPasswordFill ||
          entry.kinds.every((kind, index) =>
            args.method === "password" && (index === 0 || confirmation)
              ? kind.password
              : (args.method === "authenticator" || withCode) && kind.oneTimeCode,
          ),
        newPassword: args.method === "password" && (confirmation || entry.newPassword),
        withCode,
        pageAlert: () => pageAlert,
        cancel: () => {
          if (tab.secret === protection && !protection.submitted) {
            tab.secret = undefined;
            this.#syncAttachedView();
            this.#emitChanged();
            this.#elementNotes.secretChanged(tab);
          }
        },
        submit: (secret: string, vault: boolean, code?: string) =>
          Effect.gen({ self: this }, function* (): Effect.fn.Return<BrowserSecretOutcome, BrowserOperationError> {
            if (tab.secret !== protection || protection.submitted)
              return yield* browserFailure(new Error(sourceText("error.backend.authExpired")));
            yield* browserSync(requireIsolated);
            const length = vault && codeFields === 1 ? "4,12" : args.digits;
            const digits = new RegExp(`^[0-9]{${length}}$`, "u");
            if (args.method === "otp" && !new RegExp(`^[0-9A-Za-z]{${length}}$`, "u").test(secret))
              return yield* browserFailure(new Error(sourceText("error.backend.authCodeRequired")));
            if (
              (args.method === "authenticator" && !digits.test(secret)) ||
              (withCode && (!vault || code === undefined || !digits.test(code)))
            )
              return yield* browserFailure(new Error(sourceText("error.backend.authDigitsRequired")));
            const spread = (value: string, fields: number) => (fields === 1 ? [value] : [...value]);
            const filledCode = withCode ? code : undefined;
            const values =
              args.method !== "password"
                ? spread(secret, codeFields)
                : confirmation
                  ? [secret, secret]
                  : [secret, ...(filledCode === undefined ? [] : spread(filledCode, codeFields))];
            const secrets = filledCode === undefined ? [secret] : [secret, filledCode];
            const keepPassword = args.method === "password" && entry.keepsPassword;
            const anyCase = args.method === "otp";
            for (const value of secrets) entry.hide(value, false, anyCase);
            protection.submitted = true;
            this.#invalidateViews(tab);
            protection.running = true;
            this.#syncAttachedView();
            let kept = false;
            let shown = false;
            let leaked = false;
            let stayed = false;
            let codeCleared = false;
            let stopWaiting = () => {};
            let valuesTypedAt: number | undefined;
            let movedInPage = false;
            let questionCancelled = false;
            const contents = tab.contents;
            const addressBefore = contents.getURL();
            const endDialogWait = tab.engine.closeUnansweredSignInDialogs({
              stillBlocked: () => !tab.closing && tab.secret === protection && !protection.replaced,
              closed: ({ type, message }) => {
                if (type === "confirm") questionCancelled = true;
                else keepSubmitAlert(pageAlerts, message);
              },
            });
            const blockLeak = (event: { url: string; isMainFrame: boolean; preventDefault: () => void }) => {
              const address = this.#addressOpenToOthers(tab, event);
              if (!secrets.some((value) => urlCarriesSecret(address, value, anyCase))) return;
              leaked = true;
              event.preventDefault();
              stopWaiting();
            };
            const waitForNewDocument = (waitMs = NEW_DOCUMENT_WAIT_MS) =>
              Effect.callback<void>((resume) => {
                const cleanup = () => {
                  clearTimeout(timer);
                  stopWaiting = () => {};
                  contents.off("did-navigate", finish);
                  contents.off("destroyed", finish);
                };
                const finish = () => {
                  cleanup();
                  resume(Effect.void);
                };
                const timer = setTimeout(() => {
                  stayed = true;
                  finish();
                }, waitMs);
                stopWaiting = finish;
                contents.once("did-navigate", finish);
                contents.once("destroyed", finish);
                return Effect.sync(cleanup);
              });
            const blockFrameRedirectLeak = (event: ElectronEvent<WebContentsWillRedirectEventParams>) => {
              if (!event.isMainFrame) blockLeak(event);
            };
            if (vault) {
              contents.on("will-frame-navigate", blockLeak);
              contents.on("will-redirect", blockFrameRedirectLeak);
            }
            yield* Effect.gen({ self: this }, function* () {
              yield* this.#enqueue(
                args.tabId,
                (_tab, keepQueueBlocked) =>
                  Effect.gen({ self: this }, function* () {
                    const checkMovedInPage = Effect.gen(function* () {
                      movedInPage = yield* boundEngineOperation(
                        tab,
                        entry.fieldsGone(),
                        10_000,
                        "Authentication field check timed out.",
                        keepQueueBlocked,
                      ).pipe(Effect.catch(() => Effect.succeed(false)));
                    });
                    const requirePageMovedOn = Effect.fnUntraced(function* (
                      error: BrowserOperationError,
                      typedAt: number,
                    ) {
                      if (!protection.replaced && !leaked && !contents.isDestroyed())
                        yield* waitForNewDocument(newDocumentWaitMs(error, Date.now() - typedAt));
                      if (protection.replaced && !leaked) return;
                      if (leaked || contents.isDestroyed() || contents.getURL() === addressBefore) return yield* error;
                      yield* checkMovedInPage;
                      if (!movedInPage && !protection.replaced) return yield* error;
                    });
                    yield* boundEngineOperation(
                      tab,
                      entry.enter(values, vault, args.method !== "password" || withCode, () => {
                        valuesTypedAt ??= Date.now();
                      }),
                      SECURE_ENTRY_TIMEOUT_MS,
                      "Authentication submission timed out.",
                      keepQueueBlocked,
                    ).pipe(
                      Effect.catch((error) =>
                        valuesTypedAt === undefined ? Effect.fail(error) : requirePageMovedOn(error, valuesTypedAt),
                      ),
                    );
                    if (!protection.replaced && !leaked && !movedInPage) yield* waitForNewDocument();
                    const stillOpen = !protection.replaced && !leaked && !contents.isDestroyed();
                    if (questionCancelled && stillOpen && contents.getURL() !== addressBefore) yield* checkMovedInPage;
                    if (!protection.replaced) {
                      const cleared = yield* boundEngineOperation(
                        tab,
                        entry.clear(secrets, keepPassword, anyCase),
                        10_000,
                        "Authentication field cleanup timed out.",
                        keepQueueBlocked,
                      ).pipe(Effect.catch(() => Effect.succeed(false)));
                      if (!protection.replaced && (cleared || !leaked)) {
                        for (const value of secrets)
                          entry.hide(value, !cleared || (keepPassword && value === secret), anyCase);
                        kept = true;
                        shown = !cleared;
                        codeCleared = cleared && (args.method !== "password" || withCode);
                      }
                    }
                    if (!protection.replaced && !kept) {
                      yield* boundEngineOperation(
                        tab,
                        reloadWithGet(tab),
                        10_000,
                        "Authentication page reload timed out.",
                        keepQueueBlocked,
                      );
                    }
                  }),
                true,
              );
            }).pipe(
              Effect.mapError((error) =>
                questionCancelled ? browserFailure(new Error(SIGN_IN_QUESTION_CANCELLED)) : error,
              ),
              Effect.ensuring(
                Effect.sync(() => {
                  contents.off("will-frame-navigate", blockLeak);
                  contents.off("will-redirect", blockFrameRedirectLeak);
                  endDialogWait();
                  protection.running = false;
                  pageAlert = alertTextWithoutSecrets(protection.pageAlerts, secrets, anyCase);
                  tab.diagnostics.clearDiagnostics();
                  if (protection.replaced) {
                    tab.contents.navigationHistory.clear();
                    tab.secret = undefined;
                    this.#syncAttachedView();
                  } else if (kept) {
                    tab.secretDocument = true;
                    if (shown) tab.secretShown = true;
                    if (keepPassword) tab.keptSecrets = [...(tab.keptSecrets ?? []), secret];
                    tab.secret = undefined;
                    this.#syncAttachedView();
                  }
                  this.#emitChanged();
                  this.#elementNotes.secretChanged(tab);
                }),
              ),
            );
            if (leaked) return "address-blocked";
            if (questionCancelled && !protection.replaced && !movedInPage)
              return yield* browserFailure(new Error(SIGN_IN_QUESTION_CANCELLED));
            if (!(protection.replaced || kept)) return "takeover";
            if (!stayed || protection.replaced || movedInPage || !codeCleared) return "submitted";
            return keepPassword ? "page-stayed-password-kept" : "page-stayed";
          }),
      };
    }).pipe(
      Effect.catch((error) =>
        Effect.gen({ self: this }, function* () {
          tab.secret = undefined;
          this.#syncAttachedView();
          this.#elementNotes.secretChanged(tab);
          const reason = error.cause instanceof Error ? ` ${error.cause.message.replace(/\.?\s*$/u, ".")}` : "";
          return yield* browserFailure(
            new Error(`Secure authentication is unavailable.${reason} Correct the request, or use browser takeover.`),
          );
        }),
      ),
    );
  }).bind(this);

  #requireIsolatedFromConnectedTabs(tab: BrowserHostTab, origin: string): void {
    if (!tab.hasSharedBrowsingContext) return;
    const site = approximateSite(origin);
    for (const connected of this.#connectedTabs(tab)) {
      if (connected === tab) continue;
      if (
        frameOrigins(connected.contents).some(
          (frameOrigin) => frameOrigin !== "null" && approximateSite(frameOrigin) === site,
        )
      )
        throw new Error(
          "Secure input is unavailable while a connected popup or opener tab shows the same site. Use takeover.",
        );
    }
  }

  #requireNoSecretDocument(tab: BrowserHostTab, action: string): void {
    if ([...this.#connectedTabs(tab)].some((connected) => connected.secretDocument || connected.filledCard))
      throw new Error(
        `${action} is unavailable while a page that received a secret is open. Use snapshots and actions until it navigates.`,
      );
  }

  #requireNoKeptPassword(tab: BrowserHostTab, action: string, next = ""): void {
    if (tab.keptSecrets)
      throw new Error(
        `${action} is unavailable while the page holds a password that OpenBot typed. Use snapshots until it navigates.${next}`,
      );
  }

  #addressOpenToOthers(tab: BrowserHostTab, navigation: { url: string; isMainFrame: boolean }): string {
    const origin = urlOrigin(navigation.url);
    const page = webPageOrigin(tab.contents.getURL());
    if (
      navigation.isMainFrame ||
      !origin?.startsWith("https:") ||
      !page ||
      !websiteMatchesOrigin({ url: page, autofill: "anywhere" }, origin) ||
      this.#agentCodeReaches(tab, [origin]) ||
      this.#scriptedCaches.get(this.#tabSession(tab))?.has(origin)
    )
      return navigation.url;
    return withoutFragment(navigation.url);
  }

  #blockKeptSecretNavigation(
    tab: BrowserHostTab,
    event: { url: string; isMainFrame: boolean; preventDefault: () => void },
  ): boolean {
    if (!keptSecretIn(tab, this.#addressOpenToOthers(tab, event))) return false;
    event.preventDefault();
    tab.diagnostics.add({
      kind: "load",
      level: "error",
      message: "OpenBot stopped a navigation to an address that holds the typed password. Use takeover to continue.",
    });
    this.#emitChanged();
    return true;
  }

  #noteAppLink(tab: BrowserHostTab, url: string): boolean {
    const scheme = appLinkScheme(url);
    if (!scheme || tab.secret || tab.keptSecrets || !this.#personAtTab(tab)) return false;
    const schemes = tab.appLink?.schemes ?? new Set<string>();
    if (tab.appLinkNotedSinceAction || schemes.has(scheme)) return true;
    tab.appLinkNotedSinceAction = true;
    tab.appLink = { id: randomUUID(), schemes: new Set([...schemes, scheme]) };
    this.#emitChanged();
    return true;
  }

  #allowNextAppLinkNote(tabId: string): void {
    const tab = this.#tabs.get(tabId);
    if (tab) tab.appLinkNotedSinceAction = false;
  }

  #personAtTab(tab: BrowserHostTab): boolean {
    return this.#tabWatched(tab) || this.#takeoverTabIds.has(tab.id) || this.#userControlTabIds.has(tab.id);
  }

  #cardUncovered(tab: BrowserHostTab): boolean {
    return tab.filledCard === true && tab.cardMask !== "applied";
  }

  #protectionRunning(tab: BrowserHostTab): boolean {
    return tab.secret?.running === true || tab.cardMask === "applying";
  }

  readonly #coverFilledCard = Effect.fn("BrowserHost.coverFilledCard")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
  ) {
    const documents = tab.documents;
    const cover = (tab.cardCover ?? 0) + 1;
    tab.cardCover = cover;
    tab.cardMask = "applying";
    this.#invalidateViews(tab);
    const covered = yield* tab.engine.watchCardFrames();
    if (tab.cardCover !== cover || tab.documents !== documents || !tab.filledCard) return;
    tab.cardMask = covered ? "applied" : undefined;
    this.#emitChanged();
  });

  readonly #requireCoveredCard = Effect.fn("BrowserHost.requireCoveredCard")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
  ) {
    if (tab.filledCard && tab.cardMask === undefined) yield* this.#coverFilledCard(tab);
    if (tab.cardMask === "applying")
      yield* Effect.callback<void>((resume) => {
        const stopListening = this.onChanged(() => {
          if (!tab.closing && tab.cardMask === "applying") return;
          stopListening();
          resume(Effect.void);
        });
        return Effect.sync(stopListening);
      }).pipe(Effect.timeoutOption(CARD_COVER_WAIT_MS));
    yield* browserSync(() =>
      this.#cardUncovered(tab)
        ? this.#requireNoFilledCard(tab, "Browser view")
        : this.#requireNoShownSecret(tab, "Browser view"),
    );
  });

  #requireNoFilledCard(tab: BrowserHostTab, action: string): void {
    if (tab.filledCard)
      throw new Error(`${action} is unavailable while the page shows a filled card. Use snapshots until it navigates.`);
    this.#requireNoShownSecret(tab, action);
  }

  #requireNoShownSecret(tab: BrowserHostTab, action: string): void {
    if (tab.secretShown)
      throw new Error(
        `${action} is unavailable while the page can show a password or code that OpenBot typed. Use snapshots until it navigates.`,
      );
  }

  #taintCache(target: Session, origin: string): void {
    const caches = this.#scriptedCaches.get(target) ?? new Map<string, ScriptedCache>();
    this.#scriptedCaches.set(target, caches);
    if (webPageOrigin(origin) === null) return;
    const saved = caches.get(origin);
    caches.delete(origin);
    caches.set(origin, { state: "dirty", deletedWorkers: [] });
    if (!saved || saved.state === "cleared") this.#schedulePersist(true);
    if (!saved && caches.size > SCRIPTED_SITE_LIMIT) this.#forgetOldestScriptedSite(target, caches);
  }

  #forgetOldestScriptedSite(target: Session, caches: Map<string, ScriptedCache>): void {
    const open = new Set(this.#sessionTabs(target).flatMap((tab) => frameOrigins(tab.contents)));
    const oldest = [...caches].find(([origin]) => !open.has(origin));
    if (!oldest) return;
    const [origin, cache] = oldest;
    void this.#purgeOrigin(target, origin).then((purged) => {
      if (purged && caches.get(origin) === cache && !this.#originOpen(target, origin)) caches.delete(origin);
    });
  }

  #restoreScriptedSites(sites: readonly StoredScriptedSites[]): void {
    for (const { partition, origins } of sites) {
      const target = partition === SHARED_BROWSER_PARTITION ? this.#session : this.#tabSessions.get(partition);
      if (target) this.#restoreScriptedCaches(target, origins);
      else this.#savedScriptedSites.set(partition, origins);
    }
  }

  #restoreScriptedCaches(target: Session, origins: readonly string[]): void {
    const current = this.#scriptedCaches.get(target) ?? [];
    this.#scriptedCaches.set(
      target,
      new Map([
        ...origins.map((origin): [string, ScriptedCache] => [origin, { state: "dirty", deletedWorkers: [] }]),
        ...current,
      ]),
    );
  }

  #scriptedSites(): StoredScriptedSites[] {
    const open = [[SHARED_BROWSER_PARTITION, this.#session] as const, ...this.#tabSessions].map(
      ([partition, target]) => ({
        partition,
        origins: [...(this.#scriptedCaches.get(target) ?? [])]
          .filter(
            ([origin, cache]) =>
              cache.state !== "cleared" || this.#sessionTabs(target).some((tab) => hasScriptMark(tab, origin)),
          )
          .map(([origin]) => origin),
      }),
    );
    const saved = [...this.#savedScriptedSites].map(([partition, origins]) => ({ partition, origins: [...origins] }));
    return [...open, ...saved].filter(({ origins }) => origins.length > 0);
  }

  #notePageLoaded(tab: BrowserHostTab, origin: string | null): void {
    const target = this.#tabSession(tab);
    const cache = origin === null ? undefined : this.#scriptedCaches.get(target)?.get(origin);
    if (origin === null || !cache || cache.state === "cleared") return;
    const workers = this.#workerOrigins.get(target);
    const workerCanServe =
      cache.state === "clearing"
        ? runningServiceWorkers(target, origin).some((version) => !cache.deletedWorkers.includes(version))
        : workers?.has(origin) || workers?.has(UNKNOWN_WORKER);
    if (workerCanServe) markScriptedOrigin(tab, origin);
    else markScriptedCacheOrigin(tab, origin);
  }

  #followServiceWorkers(target: Session): void {
    if (this.#workerOrigins.has(target)) return;
    const origins = new Set<string>();
    this.#workerOrigins.set(target, origins);
    target.serviceWorkers.on("running-status-changed", ({ versionId, runningStatus }) => {
      if (runningStatus !== "running") return;
      const origin = serviceWorkerOrigin(target, versionId);
      origins.add(origin ?? UNKNOWN_WORKER);
      for (const tab of this.#sessionTabs(target)) {
        const started = [...(tab.scriptedCacheOrigins ?? [])].filter((loaded) => origin === null || loaded === origin);
        for (const loaded of started) {
          tab.scriptedCacheOrigins?.delete(loaded);
          markScriptedOrigin(tab, loaded);
        }
      }
    });
  }

  #clearScriptedCache(target: Session, origin: string, reloading?: BrowserHostTab): Promise<boolean> {
    const purge = this.#purgeOrigin(target, origin, ["cachestorage"]);
    void this.#originStoppedLoading(target, origin, reloading).then(() =>
      target.clearStorageData({ origin, storages: ["serviceworkers"] }).catch((error: unknown) => {
        logger.warn("Unable to clear a site's service workers", { origin, error: toLogValue(error) });
      }),
    );
    return purge;
  }

  #answerWhenSiteCleared(target: Session, details: OnHeadersReceivedListenerDetails, answer: () => void): void {
    const cleared =
      details.resourceType === "mainFrame"
        ? this.#clearBeforeReload(details)
        : this.#originPurges.get(target)?.get(urlOrigin(details.url) ?? "");
    if (!cleared) {
      answer();
      return;
    }
    Effect.runFork(
      Effect.promise<unknown>(() => cleared).pipe(
        Effect.timeoutOption(SITE_CLEAR_HOLD_MS),
        Effect.andThen((result) =>
          Effect.sync(() => {
            if (Option.isNone(result))
              logger.warn("A site was not cleared in time", { origin: urlOrigin(details.url) });
            answer();
          }),
        ),
      ),
    );
  }

  #clearBeforeReload(details: OnHeadersReceivedListenerDetails): Promise<void> | undefined {
    const tab = [...this.#tabs.values()].find((candidate) => candidate.contents.id === details.webContentsId);
    const origin = urlOrigin(details.url);
    if (!tab?.networkReload || origin === null) return undefined;
    const cache = this.#scriptedCaches.get(this.#tabSession(tab))?.get(origin);
    if (!cache || (cache.state === "cleared" && !hasScriptMark(tab, origin))) return undefined;
    return this.#clearReloadingSite(tab, origin, cache);
  }

  async #clearReloadingSite(tab: BrowserHostTab, origin: string, cache: ScriptedCache): Promise<void> {
    try {
      const target = this.#tabSession(tab);
      const workersInUse = this.#loadingPages(target, origin, tab).length > 0;
      const versions = runningServiceWorkers(target, origin);
      await target.clearStorageData({
        origin,
        storages: workersInUse ? ["cachestorage"] : ["cachestorage", "serviceworkers"],
      });
      if (workersInUse) return;
      cache.deletedWorkers = versions;
      tab.workersDeletedFor = origin;
    } catch (error) {
      logger.warn("Unable to clear a site before a reload", { origin, error: toLogValue(error) });
    }
  }

  #noteNetworkReload(tab: BrowserHostTab, origin: string | null): void {
    const target = this.#tabSession(tab);
    const marked = origin !== null && hasScriptMark(tab, origin);
    this.#releaseScriptedDocument(tab, true);
    const cache = origin === null ? undefined : this.#scriptedCaches.get(target)?.get(origin);
    if (origin !== null && cache && (marked || cache.state !== "cleared")) {
      if (!marked) this.#clearReloadedCache(tab, origin);
      this.#notePageLoaded(tab, origin);
    }
    delete tab.workersDeletedFor;
  }

  #clearReloadedCache(tab: BrowserHostTab, origin: string): void {
    const target = this.#tabSession(tab);
    if (tab.workersDeletedFor === origin) void this.#purgeOrigin(target, origin, ["cachestorage"]);
    else void this.#clearScriptedCache(target, origin, tab);
  }

  #releaseScriptedDocument(tab: BrowserHostTab, reloadedFromNetwork = false): void {
    const scripted = tab.scriptedOrigins;
    const exposed = tab.workerExposedOrigins;
    const loaded = tab.scriptedCacheOrigins;
    if (!scripted && !exposed && !loaded) return;
    delete tab.scriptedOrigins;
    delete tab.workerExposedOrigins;
    delete tab.scriptedCacheOrigins;
    const target = this.#tabSession(tab);
    const caches = this.#scriptedCaches.get(target);
    for (const origin of new Set([...(scripted ?? []), ...(exposed ?? []), ...(loaded ?? [])])) {
      if (!caches?.has(origin)) continue;
      if (reloadedFromNetwork) this.#clearReloadedCache(tab, origin);
      else this.#taintCache(target, origin);
    }
    if (!scripted) return;
    const connected = this.#connectedTabs(tab);
    for (const other of this.#sessionTabs(target)) {
      if (other === tab) continue;
      const otherOrigins = new Set(frameOrigins(other.contents));
      for (const origin of scripted) {
        if (!otherOrigins.has(origin)) continue;
        if (connected.has(other)) markScriptedOrigin(other, origin);
        else markWorkerExposedOrigin(other, origin);
      }
    }
  }

  #releaseLeftDocument(tab: BrowserHostTab): void {
    const marked = [
      ...(tab.scriptedOrigins ?? []),
      ...(tab.workerExposedOrigins ?? []),
      ...(tab.scriptedCacheOrigins ?? []),
    ];
    if (marked.length === 0) return;
    const shown = new Set(frameOrigins(tab.contents));
    if (!marked.some((origin) => shown.has(origin))) this.#releaseScriptedDocument(tab);
  }

  #sessionTabs(target: Session): BrowserHostTab[] {
    return [...this.#tabs.values()].filter((other) => this.#tabSession(other) === target);
  }

  #agentCodeReaches(tab: BrowserHostTab, origins: string[]): boolean {
    const target = this.#tabSession(tab);
    return origins.some((origin) => tab.workerExposedOrigins?.has(origin) || this.#agentCodeOpen(target, origin));
  }

  #agentCodeOpen(target: Session, origin: string): boolean {
    return this.#sessionTabs(target).some((tab) => tab.scriptedOrigins?.has(origin));
  }

  #agentScriptTabs(params: DynamicToolCallParams, tab: BrowserHostTab, origins: string[]): AgentScriptTab[] {
    return this.#sessionTabs(this.#tabSession(tab))
      .filter((other) => other !== tab && origins.some((origin) => other.scriptedOrigins?.has(origin)))
      .map((other) => ({
        tabId: this.#canUseToolTab(params, other) ? other.id : null,
        ownerAgentId: other.ownerAgentId,
      }));
  }

  readonly #agentCodeCanRead = Effect.fn("BrowserHost.agentCodeCanRead")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
    origins: string[],
    servedByWorker: boolean,
  ): Effect.fn.Return<boolean> {
    if (this.#agentCodeReaches(tab, origins)) return true;
    const target = this.#tabSession(tab);
    const tainted = this.#scriptedCaches.get(target);
    const dirty = origins.filter((origin) => tainted?.has(origin));
    if (!tainted || dirty.length === 0) return false;
    const clean = servedByWorker ? [] : dirty.filter((origin) => !this.#originOpen(target, origin, tab));
    const purges = dirty.map((origin) =>
      servedByWorker || clean.includes(origin)
        ? this.#purgeOrigin(target, origin)
        : tainted.get(origin)?.state === "dirty"
          ? this.#clearScriptedCache(target, origin)
          : (this.#originPurges.get(target)?.get(origin) ?? Promise.resolve(true)),
    );
    if (!(yield* Effect.promise(() => Promise.all(purges))).every(Boolean)) return true;
    if (this.#agentCodeReaches(tab, origins)) return true;
    if (!servedByWorker) {
      for (const origin of clean) if (!this.#originOpen(target, origin, tab)) tainted.delete(origin);
      this.#schedulePersist(true);
      return false;
    }
    for (const origin of dirty) markWorkerExposedOrigin(tab, origin);
    return true;
  });

  #purgeOrigin(
    target: Session,
    origin: string,
    storages: ("cachestorage" | "serviceworkers")[] = ["cachestorage", "serviceworkers"],
  ): Promise<boolean> {
    const purges = this.#originPurges.get(target) ?? new Map<string, Promise<boolean>>();
    this.#originPurges.set(target, purges);
    const cache = this.#scriptedCaches.get(target)?.get(origin);
    if (cache && !this.#agentCodeOpen(target, origin)) cache.state = "clearing";
    const purge = (purges.get(origin) ?? Promise.resolve(true)).then(() =>
      target.clearStorageData({ origin, storages }).then(
        () => {
          this.#noteCacheCleared(target, origin, cache);
          return true;
        },
        (error: unknown) => {
          logger.warn("Unable to clear a site's caches", { origin, error: toLogValue(error) });
          this.#noteCacheKept(target, origin);
          return false;
        },
      ),
    );
    purges.set(origin, purge);
    void purge.then(() => {
      if (purges.get(origin) === purge) purges.delete(origin);
    });
    return purge;
  }

  #noteCacheCleared(target: Session, origin: string, cache: ScriptedCache | undefined): void {
    if (cache?.state !== "clearing" || this.#scriptedCaches.get(target)?.get(origin) !== cache) return;
    if (this.#agentCodeOpen(target, origin)) {
      cache.state = "dirty";
      return;
    }
    cache.state = "cleared";
    for (const tab of this.#sessionTabs(target)) tab.scriptedCacheOrigins?.delete(origin);
    this.#schedulePersist(true);
  }

  #noteCacheKept(target: Session, origin: string): void {
    if (!this.#scriptedCaches.get(target)?.has(origin)) return;
    this.#taintCache(target, origin);
    for (const tab of this.#sessionTabs(target))
      if (frameOrigins(tab.contents).includes(origin)) this.#notePageLoaded(tab, origin);
  }

  #originStoppedLoading(target: Session, origin: string, reloading?: BrowserHostTab): Promise<void> {
    return new Promise((resolve) => {
      const watched = new Set<WebContents>();
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        for (const contents of watched) {
          contents.off("did-stop-loading", check);
          contents.off("destroyed", check);
        }
        resolve();
      };
      const check = () => {
        if (settled) return;
        const loading = this.#loadingPages(target, origin, reloading);
        if (loading.length === 0) {
          finish();
          return;
        }
        for (const contents of loading) {
          if (watched.has(contents)) continue;
          watched.add(contents);
          contents.on("did-stop-loading", check);
          contents.once("destroyed", check);
        }
      };
      timer = setTimeout(finish, SERVICE_WORKER_CLEAR_WAIT_MS);
      timer.unref();
      check();
    });
  }

  #loadingPages(target: Session, origin: string, except?: BrowserHostTab): WebContents[] {
    return this.#sessionTabs(target)
      .filter((tab) => tab !== except)
      .map((tab) => tab.contents)
      .filter((contents) => !contents.isDestroyed() && contents.isLoading() && frameOrigins(contents).includes(origin));
  }

  #originOpen(target: Session, origin: string, except?: BrowserHostTab): boolean {
    return this.#sessionTabs(target).some((tab) => tab !== except && frameOrigins(tab.contents).includes(origin));
  }

  #connectedTabs(tab: BrowserHostTab): Set<BrowserHostTab> {
    const connected = new Set([tab]);
    for (const current of connected) {
      for (const candidate of this.#tabs.values()) {
        if (candidate.openerTabId === current.id || candidate.id === current.openerTabId) connected.add(candidate);
      }
    }
    return connected;
  }

  takeoverSignInArrived(tabId: string): boolean {
    return this.#takeoverSignInTabIds.has(tabId);
  }

  takeoverMoved(tabId: string): boolean {
    const tab = this.#liveTab(tabId);
    return tab?.takeoverStartPage !== undefined && currentPageWithoutQuery(tab) !== tab.takeoverStartPage;
  }

  takeoverRecovery(tabId: string): Effect.Effect<boolean> | undefined {
    const recovery = this.#takeoverRecoveries.get(tabId);
    return recovery ? Deferred.await(recovery) : undefined;
  }

  untriedCheckHost(tabId: string): string | undefined {
    const tab = this.#tabs.get(tabId);
    const url = tab ? currentTabUrl(tab) : "";
    if (!tab?.untriedCheckOrigin || !URL.canParse(url)) return undefined;
    const { origin, hostname } = new URL(url);
    return origin === tab.untriedCheckOrigin ? hostname : undefined;
  }

  endTakeover(tabId: string, completed = false): void {
    const tab = this.#tabs.get(tabId);
    if (tab) {
      tab.engine.invalidateReferences();
      tab.diagnostics.clearDiagnostics();
      if (completed && tab.checkOrigin) tab.checkAfterTakeover = tab.checkOrigin;
    }
    this.#takeoverTabIds.delete(tabId);
    this.#takeoverSignInTabIds.delete(tabId);
    this.#reloadStoppedPageForAgent(tabId);
    this.#syncAttachedView();
    this.#emitChanged();
    const protection = tab?.secret;
    if (!tab || !protection?.submitted) return;
    const recovered = Deferred.makeUnsafe<boolean>();
    this.#takeoverRecoveries.set(tabId, recovered);
    let cleared = false;
    Effect.runFork(
      this.#reloadProtected(tab, protection).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            logger.warn("Unable to reload a protected browser tab after a takeover", { error: toLogValue(error) }),
          ),
        ),
        Effect.ignore,
        Effect.andThen(
          this.#enqueue(
            tab.id,
            (current) => {
              if (current.secret !== protection) return Effect.void;
              cleared = true;
              return navigateAndWait(current.contents, () => current.contents.loadURL("about:blank"));
            },
            true,
          ),
        ),
        Effect.ignore,
        Effect.ensuring(
          Effect.suspend(() => {
            if (this.#takeoverRecoveries.get(tabId) === recovered) this.#takeoverRecoveries.delete(tabId);
            return Deferred.succeed(recovered, cleared);
          }),
        ),
        Effect.forkIn(tab.scope, { startImmediately: true }),
      ),
    );
  }

  #reloadProtected(tab: BrowserHostTab, protection: NonNullable<BrowserHostTab["secret"]>) {
    return Effect.gen({ self: this }, function* () {
      yield* this.#leaveSilentPage(tab.id, undefined, true);
      yield* this.#enqueue(
        tab.id,
        (current) =>
          Effect.gen(function* () {
            if (current.contents.isLoadingMainFrame())
              yield* waitForLoading(current.contents, 10_000).pipe(Effect.ignore);
            if (current.secret !== protection) return;
            yield* untilStopped(current, reloadWithGet(current)).pipe(Effect.mapError(navigationLoadFailure));
          }),
        true,
      );
    });
  }

  #reloadShownSecret(tab: BrowserHostTab) {
    return this.#enqueue(
      tab.id,
      (current) => (current.secretShown ? untilStopped(current, reloadWithGet(current)) : Effect.void),
      true,
    );
  }

  readonly setVisible = Effect.fn("BrowserHost.setVisible")(function* (
    this: BrowserHost,
    input: BrowserVisibilityInput,
  ) {
    let focusedTab: BrowserHostTab | null = null;
    let generation = 0;
    const applied = yield* browserSync(() => {
      if (!input.visible && input.target !== undefined && input.target !== this.#target) return false;
      generation = ++this.#visibilityGeneration;
      const restoreRendererFocus = !input.visible && this.#attachedView?.webContents.isFocused();
      this.#visible = input.visible;
      if (input.bounds) this.#bounds = validateBounds(input.bounds);
      if (input.target) this.#target = input.target;
      this.#offersUserControl = input.target === "main" && input.offersUserControl === true;
      const active = this.#activeTabId ? this.#tabs.get(this.#activeTabId) : undefined;
      if (active) active.lastUsedAt = Date.now();
      else if (this.#activeTabId) {
        const dormant = this.#dormantTabs.get(this.#activeTabId);
        if (dormant) dormant.lastUsedAt = Date.now();
      }
      this.#syncAttachedView();
      if (restoreRendererFocus && this.#window && !this.#window.isDestroyed()) this.#window.webContents.focus();
      if (input.visible && input.focus && active) {
        this.#focusTab(active);
        focusedTab = active;
      }
      return true;
    });
    if (!applied || !input.visible) return;
    const shown = yield* this.#materializeAndWakeVisibleActiveTab();
    if (shown && shown !== focusedTab && this.#visible && this.#visibilityGeneration === generation && input.focus) {
      this.#focusTab(shown);
    }
  }).bind(this);

  readonly snapshot = Effect.fn("BrowserHost.snapshot")(function* (
    this: BrowserHost,
    tabId: string,
  ): Effect.fn.Return<BrowserSnapshot, BrowserOperationError> {
    return yield* this.#enqueue(tabId, (tab, keepQueueBlocked) =>
      Effect.gen({ self: this }, function* () {
        const revision = tab.revision + 1;
        return (yield* readTabSnapshot(tab, revision, keepQueueBlocked)).snapshot;
      }),
    );
  }).bind(this);

  readonly act = Effect.fn("BrowserHost.act")(function* (
    this: BrowserHost,
    tabId: string,
    revision: number,
    action: BrowserAction,
  ): Effect.fn.Return<BrowserSnapshot, BrowserOperationError> {
    yield* this.#stopElementPicking(tabId);
    return yield* this.#enqueue(tabId, (tab, keepQueueBlocked) =>
      Effect.gen({ self: this }, function* () {
        if (revision !== tab.revision) {
          return yield* browserFailure(new Error("Stale browser references. Take a fresh snapshot before acting."));
        }
        keepQueueBlocked(Effect.sync(tab.engine.watchLeaveRefusal()));
        const target =
          action.type === "click" || action.type === "type"
            ? ({ kind: "ref", ref: action.ref, revision } as const)
            : undefined;
        const startedAt = Date.now();
        const deadline = startedAt + 10_000;
        yield* Effect.gen({ self: this }, function* () {
          const dispatch = () =>
            Effect.gen({ self: this }, function* () {
              switch (action.type) {
                case "click":
                  yield* tab.engine.click({ kind: "ref", ref: action.ref, revision }, {}, deadline);
                  return;
                case "type":
                  yield* tab.engine.type(
                    { kind: "ref", ref: action.ref, revision },
                    action.text,
                    { mode: "replace", submit: action.submit === true },
                    deadline,
                  );
                  return;
                case "key":
                  yield* tab.engine.press(action.key, undefined, deadline);
                  return;
                case "scroll":
                  yield* tab.engine.scroll(undefined, 0, action.deltaY, deadline);
                  return;
                case "back":
                case "forward":
                  yield* navigateAndWait(tab.contents, () => navigateHistory(tab.contents, action.type));
                  return;
                case "reload":
                  yield* reloadFromNetwork(tab, (initiate) => navigateAndWait(tab.contents, initiate));
              }
            });
          const dispatchTimeout = Math.max(1, deadline - Date.now());
          yield* boundEngineOperation(tab, dispatch(), dispatchTimeout, "Browser action timed out.", keepQueueBlocked);
          const settleTimeout = Math.max(1, deadline - Date.now());
          yield* boundEngineOperation(
            tab,
            tab.engine.settle(settleTimeout, startedAt),
            settleTimeout,
            "Browser action timed out.",
            keepQueueBlocked,
          );
          tab.diagnostics.action({
            action: action.type,
            ...(target ? { target: describeBrowserTarget(target) } : {}),
            outcome: "success",
          });
        }).pipe(
          Effect.catch((operationFailure) =>
            Effect.gen({ self: this }, function* () {
              const error = agentNavigationFailure(operationFailure).cause;
              tab.diagnostics.action({
                action: action.type,
                ...(target ? { target: describeBrowserTarget(target) } : {}),
                outcome: "error",
                detail: String(error),
              });
              return yield* browserFailure(error);
            }),
          ),
        );
        const nextRevision = tab.revision + 1;
        return (yield* readTabSnapshot(tab, nextRevision, keepQueueBlocked)).snapshot;
      }),
    );
  }).bind(this);

  readonly #boundScreenshot = Effect.fn("BrowserHost.boundScreenshot")(function* <A>(
    this: BrowserHost,
    tab: BrowserHostTab,
    capture: Effect.Effect<A, BrowserOperationError>,
    keepQueueBlocked: KeepQueueBlocked,
  ): Effect.fn.Return<A, BrowserOperationError> {
    const appStopped = yield* Effect.forkChild(
      Effect.sleep(APP_DRAWING_CHECK_AFTER_MS).pipe(Effect.andThen(this.#appStoppedDrawing)),
    );
    return yield* boundEngineOperation(tab, capture, 10_000, SCREENSHOT_TIMED_OUT, keepQueueBlocked).pipe(
      Effect.catch((failure) =>
        Effect.gen(function* () {
          const timedOut = failure.cause instanceof Error && failure.cause.message.startsWith(SCREENSHOT_TIMED_OUT);
          if (!timedOut || !(yield* Fiber.join(appStopped))) return yield* failure;
          return yield* browserFailure(new Error(sourceText("error.backend.browserAppNotDrawing")));
        }),
      ),
      Effect.ensuring(Fiber.interrupt(appStopped)),
    );
  });

  readonly screenshot = Effect.fn("BrowserHost.screenshot")(function* (
    this: BrowserHost,
    tabId: string,
    target?: BrowserTarget,
    format: CaptureFormat = "compact",
  ): Effect.fn.Return<string, BrowserOperationError> {
    return yield* this.#enqueue(tabId, (tab, keepQueueBlocked) =>
      Effect.gen({ self: this }, function* () {
        yield* browserSync(() => this.#requireNoFilledCard(tab, "Browser screenshot"));
        yield* browserSync(() =>
          this.#requireNoKeptPassword(tab, "Browser screenshot", target ? CAPTCHA_SCREENSHOT_HINT : ""),
        );
        const image = yield* this.#boundScreenshot(
          tab,
          this.#elementNotes.withoutPassivePins(tab, tab.engine.screenshot(target, Date.now() + 10_000, true)),
          keepQueueBlocked,
        );
        const imageUrl = yield* browserSync(() => boundedCaptureDataUrl(image, format));
        if (!target) markImageTaken(tab);
        return imageUrl;
      }),
    );
  }).bind(this);

  readonly #captchaScreenshot = Effect.fn("BrowserHost.captchaScreenshot")(function* (
    this: BrowserHost,
    tabId: string,
  ): Effect.fn.Return<DynamicToolResult, BrowserOperationError> {
    return yield* this.#enqueue(tabId, (tab, keepQueueBlocked) =>
      Effect.gen({ self: this }, function* () {
        yield* browserSync(() => this.#requireNoFilledCard(tab, "Browser screenshot"));
        const captured = yield* this.#boundScreenshot(
          tab,
          this.#elementNotes.withoutPassivePins(tab, tab.engine.captchaScreenshot(tab.keptSecrets ?? [])),
          keepQueueBlocked,
        );
        if (!captured) {
          yield* browserSync(() => this.#requireNoKeptPassword(tab, "Browser screenshot"));
          return yield* browserFailure(new Error("The page changed during the screenshot. Try again."));
        }
        const { image, area } = captured;
        const imageUrl = yield* browserSync(() => boundedCaptureDataUrl(image, "png"));
        const result: DynamicToolResult = {
          success: true,
          contentItems: [
            {
              type: "inputText",
              text: `The page holds a password that OpenBot typed, so this image shows only its security check: ${area.width} x ${area.height} px at x ${area.x}, y ${area.y} of the page. For a point target, add ${area.x} to the x and ${area.y} to the y that you read in the image.`,
            },
            { type: "inputImage", imageUrl },
          ],
        };
        return result;
      }),
    );
  });

  readonly capturePreview = Effect.fn("BrowserHost.capturePreview")(function* (
    this: BrowserHost,
    tabId: string,
  ): Effect.fn.Return<BrowserPreview, BrowserOperationError> {
    let tab = this.#tabs.get(tabId);
    if (!tab && this.#dormantTabs.has(tabId)) tab = yield* this.#materializeDormantTab(tabId);
    if (!tab) return yield* browserFailure(new Error(`Unknown browser tab: ${tabId}`));
    if (tab.sleeping) {
      if (tab.sleeping.preview) return tab.sleeping.preview;
      return yield* browserFailure(new Error("Browser preview is not saved for a sleeping tab."));
    }
    yield* this.#wake(tab);
    if (tab.secret?.submitted)
      return yield* browserFailure(new Error("Browser inspection is protected during authentication. Use takeover."));
    yield* browserSync(() => this.#requireNoFilledCard(tab, "Browser preview"));
    const cached = savedPreview(tab);
    if (cached && tab.pendingOperations > 0) return cached;
    const started = yield* this.#previewCapture(tab);
    const capture = Effect.gen({ self: this }, function* () {
      const frame = yield* Deferred.await(started.frame);
      if (showsCurrentPage(tab, started)) return frame;
      const retry = yield* this.#previewCapture(tab);
      const retried = yield* Deferred.await(retry.frame);
      if (!showsCurrentPage(tab, retry))
        return yield* browserFailure(new Error(sourceText("error.backend.browserPreviewPageChanged")));
      return retried;
    });
    if (!cached) return yield* capture;
    const stale = Effect.sleep(PREVIEW_STALE_AFTER_MS).pipe(
      Effect.andThen(Effect.suspend(() => (savedPreview(tab) === cached ? Effect.succeed(cached) : Effect.never))),
    );
    return yield* Effect.raceFirst(capture, stale);
  }).bind(this);

  readonly #previewCapture = Effect.fn("BrowserHost.previewCapture")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
  ) {
    if (tab.previewCapture && showsCurrentPage(tab, tab.previewCapture)) return tab.previewCapture;
    this.#thaw(tab);
    this.#thawSameOrigin(tab);
    const page = currentPreviewPage(tab);
    const frame = Deferred.makeUnsafe<BrowserPreview, BrowserOperationError>();
    const capture = { ...page, frame };
    tab.previewCapture = capture;
    yield* Effect.forkIn(
      Effect.gen({ self: this }, function* () {
        const result = yield* Effect.exit(
          enqueueTabOperation(tab, (_tab, keepQueueBlocked) =>
            Effect.gen({ self: this }, function* () {
              yield* browserSync(() => this.#requireNoFilledCard(tab, "Browser preview"));
              const image = yield* boundEngineOperation(
                tab,
                tab.engine.screenshot(),
                10_000,
                "Browser preview timed out.",
                keepQueueBlocked,
              );
              const size = image.getSize();
              if (size.width <= 0 || size.height <= 0)
                return yield* browserFailure(new Error("Browser preview is empty."));

              const targetAspectRatio = 16 / 10;
              let cropWidth = size.width;
              let cropHeight = Math.round(cropWidth / targetAspectRatio);
              if (cropHeight > size.height) {
                cropHeight = size.height;
                cropWidth = Math.round(cropHeight * targetAspectRatio);
              }
              const cropped = image.crop({
                x: Math.max(0, Math.floor((size.width - cropWidth) / 2)),
                y: 0,
                width: cropWidth,
                height: cropHeight,
              });
              const preview = cropped.resize({ width: 960, height: 600, quality: "good" });
              const dataUrl = `data:image/jpeg;base64,${preview.toJPEG(72).toString("base64")}`;
              const frame = { dataUrl, width: 960, height: 600 };
              if (showsCurrentPage(tab, page)) tab.preview = { ...page, frame };
              return frame;
            }),
          ).pipe(Effect.provideService(BrowserToolQueueWait, undefined)),
        );
        if (tab.previewCapture === capture) tab.previewCapture = undefined;
        yield* Deferred.done(frame, result);
      }),
      tab.scope,
      { startImmediately: true },
    );
    return capture;
  });

  #invalidateViews(tab: BrowserHostTab): void {
    tab.captureGeneration += 1;
    tab.preview = undefined;
    for (const invalidate of [...tab.viewInvalidations]) invalidate();
  }

  readonly startView = Effect.fn("BrowserHost.startView")(function* (
    this: BrowserHost,
    tabId: string,
    onFrame: (frame: BrowserScreencastFrame) => void,
    onEnded?: (reason: string) => void,
    options: BrowserViewOptions = {},
  ): Effect.fn.Return<() => Effect.Effect<void>, BrowserOperationError> {
    const { onCursor, viewport, frameSize, onPageCopy, onDialog } = options;
    const tab = yield* this.#requireTab(tabId);
    const protection = tab.secret;
    if (protection?.submitted && !protection.running && this.#takeoverTabIds.has(tabId))
      yield* this.#reloadProtected(tab, protection).pipe(Effect.ignore);
    else if (tab.secretShown && (this.#takeoverTabIds.has(tabId) || this.#userControlTabIds.has(tabId)))
      yield* this.#reloadShownSecret(tab).pipe(Effect.ignore);
    if (tab.secret?.submitted)
      return yield* browserFailure(new Error(sourceText("error.backend.browserViewProtected")));
    yield* this.#requireCoveredCard(tab);
    let generation = tab.captureGeneration;
    let invalidated = false;
    let stopped = false;
    let stopStream: (() => Effect.Effect<void>) | undefined;
    let resume: Deferred.Deferred<void> | undefined;
    let paused: Fiber.Fiber<void> | undefined;
    let sequence = 0;
    let lastCursor: BrowserViewCursor | null = null;
    const showsPage = (streamGeneration: number) =>
      streamGeneration === generation &&
      !tab.secret?.submitted &&
      !this.#cardUncovered(tab) &&
      !tab.secretShown &&
      tab.captureGeneration === streamGeneration;
    const cursorChanged = (_event: unknown, type: string) => {
      if (tab.secret?.submitted || tab.captureGeneration !== generation) return;
      const cursor = browserViewCursor(type);
      if (cursor === lastCursor) return;
      lastCursor = cursor;
      onCursor?.(cursor);
    };
    const dialogEngine = tab.engine;
    let shownDialogId: string | null | undefined;
    const reportDialog = () => {
      const open = dialogEngine.dialog;
      const dialog = open && !tab.secret?.submitted && !this.#cardUncovered(tab) && !tab.secretShown ? open : undefined;
      if ((dialog?.id ?? null) === shownDialogId) return;
      shownDialogId = dialog?.id ?? null;
      onDialog?.(dialog ? { id: dialog.id, type: dialog.type, message: dialog.message } : null);
    };
    const stopDialog = onDialog ? dialogEngine.onDialogChange(reportDialog) : () => undefined;
    const stopEvents = () => {
      stopDialog();
      if (onCursor && !tab.contents.isDestroyed()) tab.contents.off("cursor-changed", cursorChanged);
    };
    const end = (reason: string) => {
      invalidated = true;
      tab.viewInvalidations.delete(invalidate);
      stopEvents();
      onEnded?.(reason);
    };
    const endForAuthentication = () => end("Authentication changed the browser view. Open a new view to continue.");
    const tabGone = () => tab.closing || tab.contents.isDestroyed() || this.#tabs.get(tab.id) !== tab;
    const openStream = (streamGeneration: number) =>
      tab.engine.startScreencast(
        {
          quality: VIEW_FRAME_QUALITY,
          ...viewFrameBox(frameSize),
          ...(viewport ? { viewport } : {}),
          ...(onDialog ? { watchDialogs: true } : {}),
          ...(onPageCopy
            ? {
                onPageCopy: (text: string) => {
                  if (!showsPage(streamGeneration)) return;
                  if (tab.filledCard && tab.engine.scrubText(text) !== text) return;
                  onPageCopy(text);
                },
              }
            : {}),
        },
        (frame) => {
          if (!showsPage(streamGeneration)) return;
          sequence += 1;
          onFrame({ ...frame, sequence });
        },
        (error) => {
          if (streamGeneration !== generation) return;
          tab.viewInvalidations.delete(invalidate);
          stopEvents();
          logger.warn("The live browser view stopped.", { error: toLogValue(error) });
          onEnded?.("The live browser view stopped. Open a new view to continue.");
        },
      );
    const pauseUntilProtectionEnds = (previous: () => Effect.Effect<void>) => {
      const protectionEnded = Deferred.makeUnsafe<void>();
      const stopListening = this.onChanged(() => {
        if (tabGone() || !this.#protectionRunning(tab)) Deferred.doneUnsafe(protectionEnded, Effect.void);
      });
      const release = () => {
        stopListening();
        if (resume !== protectionEnded) return;
        resume = undefined;
        paused = undefined;
      };
      resume = protectionEnded;
      paused = Effect.runFork(
        Effect.gen({ self: this }, function* () {
          yield* previous();
          if (tab.cardMask !== "applied" || tab.secret?.submitted) yield* Deferred.await(protectionEnded);
          stopListening();
          if (stopped) return;
          if (this.#protectionRunning(tab)) {
            release();
            return invalidate();
          }
          if (tabGone() || tab.secret?.submitted || this.#cardUncovered(tab) || tab.secretShown)
            return endForAuthentication();
          const streamGeneration = tab.captureGeneration;
          generation = streamGeneration;
          stopStream = yield* openStream(streamGeneration);
          if (stopped) return;
          release();
          if (!showsPage(streamGeneration) || tabGone()) invalidate();
        }).pipe(
          Effect.catchCause(() => Effect.sync(endForAuthentication)),
          Effect.ensuring(Effect.sync(release)),
        ),
      );
    };
    const invalidate = () => {
      if (paused) return;
      const covering = tab.cardMask === "applying";
      const pauses = covering || (!this.#cardUncovered(tab) && (tab.secret?.submitted || tab.filledCard));
      if (!stopStream || stopped || !pauses) return endForAuthentication();
      pauseUntilProtectionEnds(stopStream);
    };
    tab.viewInvalidations.add(invalidate);
    if (onCursor) tab.contents.on("cursor-changed", cursorChanged);
    reportDialog();
    return yield* Effect.gen({ self: this }, function* () {
      stopStream = yield* this.#startViewStream(tab, () => openStream(generation));
      this.#syncFrameHolds();
      const stopOnce = () =>
        Effect.gen({ self: this }, function* () {
          tab.viewInvalidations.delete(invalidate);
          stopEvents();
          if (stopped) return;
          stopped = true;
          if (resume) Deferred.doneUnsafe(resume, Effect.void);
          if (paused) yield* Fiber.await(paused);
          tab.engine.releaseViewButton();
          if (stopStream) yield* stopStream();
          this.#syncFrameHolds();
        });
      if (invalidated) yield* stopOnce();
      return stopOnce;
    }).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          tab.viewInvalidations.delete(invalidate);
          stopEvents();
        }),
      ),
    );
  }).bind(this);

  readonly answerViewDialog = Effect.fn("BrowserHost.answerViewDialog")(function* (
    this: BrowserHost,
    tabId: string,
    id: string,
    accept: boolean,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tab = yield* this.#requireTab(tabId);
    yield* tab.engine.answerPersonDialog(id, accept);
  }).bind(this);

  readonly answerViewFileChooser = Effect.fn("BrowserHost.answerViewFileChooser")(function* (
    this: BrowserHost,
    tabId: string,
    id: string,
    paths: readonly string[],
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tab = yield* this.#requireTab(tabId);
    if (tab.secret?.submitted)
      return yield* browserFailure(new Error(sourceText("error.backend.browserInputProtected")));
    yield* tab.engine.answerFileChooser(id, paths);
  }).bind(this);

  readonly dispatchViewInput = Effect.fn("BrowserHost.dispatchViewInput")(function* (
    this: BrowserHost,
    tabId: string,
    input: BrowserViewportInput,
    onContextMenu?: (menu: BrowserViewContextMenu) => void,
    personSeesDialogs = false,
    onFileChooser?: BrowserFileChooserReport,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tab = yield* this.#requireTab(tabId);
    if (tab.secret?.submitted)
      return yield* browserFailure(new Error(sourceText("error.backend.browserInputProtected")));
    if (input.type !== "pointer" || input.action !== "move") {
      tab.engine.invalidateReferences();
      this.#noteTakeoverInput(tab);
    }
    if (input.type === "key" && input.action === "down") this.#allowNextAppLinkNote(tabId);
    if (personSeesDialogs && (input.type === "pointer" || input.type === "key") && input.action === "down")
      tab.engine.notePersonViewInput();
    if (input.type === "pointer" && input.action === "down") {
      tab.viewContextMenu =
        input.button === "right" && onContextMenu
          ? { deliver: onContextMenu, until: Date.now() + VIEW_CONTEXT_MENU_MS }
          : null;
    }
    yield* tab.engine.dispatchViewportInput(input, onFileChooser);
  }).bind(this);

  readonly copyViewSelection = Effect.fn("BrowserHost.copyViewSelection")(function* (
    this: BrowserHost,
    tabId: string,
    max: number,
  ): Effect.fn.Return<string | null, BrowserOperationError> {
    const tab = yield* this.#requireTab(tabId);
    if (tab.secret?.submitted)
      return yield* browserFailure(new Error(sourceText("error.backend.browserInputProtected")));
    const text = yield* tab.engine.viewportSelectionText(max);
    return tab.filledCard && text !== null && tab.engine.scrubText(text) !== text ? "" : text;
  }).bind(this);

  readonly #toolHandlers: BrowserToolHandlers = {
    open: ({ args }, params) =>
      Effect.gen({ self: this }, function* () {
        const startedAt = Date.now();
        const openStartedAt = performance.now();
        const openTab = () =>
          this.#open(
            args.url,
            params.threadId,
            params.ownerAgentId ?? null,
            false,
            true,
            AGENT_OPEN_LOAD_TIMEOUT_MS,
            "agent",
            undefined,
            "ready",
            args.keep === true,
          );
        const tab = yield* openTab().pipe(
          Effect.catchIf(stalledOpenFailure, (failure) =>
            this.#reopenAfterNetworkRepair(failure, openStartedAt, openTab),
          ),
        );
        this.#controls.updateTab(params, tab.id);
        if (this.#crashedAtLimit(tab.id)) return yield* this.#crashedOpenFailure(tab.id, args.url);
        const opened = yield* Effect.raceFirst(
          Effect.gen({ self: this }, function* () {
            yield* this.#enqueue(tab.id, (current) =>
              current.engine.settle(AGENT_OPEN_SETTLE_MS, startedAt).pipe(Effect.ignore),
            ).pipe(Effect.ignore);
            let read = yield* Effect.result(this.#finalStepsSnapshot(params, tab.id));
            for (
              let again = 0;
              again < OPEN_REDIRECT_READS &&
              Result.isFailure(read) &&
              read.failure.cause instanceof Error &&
              read.failure.cause.message === SNAPSHOT_NAVIGATED_MESSAGE;
              again += 1
            ) {
              const contents = this.#tabs.get(tab.id)?.contents;
              if (contents?.isLoadingMainFrame())
                yield* waitForLoading(contents, OPEN_REDIRECT_WAIT_MS).pipe(Effect.ignore);
              read = yield* Effect.result(this.#finalStepsSnapshot(params, tab.id));
            }
            if (Result.isSuccess(read)) return snapshotTextResult(this.#snapshotReader(params), read.success);
            const error = read.failure.cause;
            return textResult({
              tab,
              snapshotError: redactText(error instanceof Error ? error.message : String(error)),
            });
          }),
          this.#rendererGone(tab.id).pipe(
            Effect.andThen(() => (this.#crashedAtLimit(tab.id) ? Effect.succeed(null) : Effect.never)),
          ),
        );
        return opened ?? (yield* this.#crashedOpenFailure(tab.id, args.url));
      }),
    list_tabs: (_call, params) => browserSync(() => textResult(this.#toolTabs(params))),
    status: (_call, params) =>
      Effect.gen({ self: this }, function* () {
        const control = {
          sessions: this.getControlState().sessions.filter((session) => session.threadId === params.threadId),
        };
        return textResult({ ...this.#toolTabs(params), control });
      }),
    snapshot: ({ args }, params, hooks) =>
      Effect.gen({ self: this }, function* () {
        const tabId = args.tabId;
        yield* browserSync(() => this.#requireToolTab(params, tabId));
        const mode = args.image ?? "auto";
        const readsOnlyText = hooks.readsOnlyText === true;
        const capture = yield* this.#enqueue(tabId, (tab, keepQueueBlocked) =>
          Effect.gen({ self: this }, function* () {
            if (mode === "always" && !readsOnlyText) {
              yield* browserSync(() => this.#requireNoFilledCard(tab, "A snapshot image"));
              yield* browserSync(() => this.#requireNoKeptPassword(tab, "A snapshot image", CAPTCHA_SCREENSHOT_HINT));
            }
            let imageUrl: string | null = null;
            const result = yield* readTabSnapshot(
              tab,
              tab.revision + 1,
              keepQueueBlocked,
              undefined,
              undefined,
              (read) =>
                Effect.gen({ self: this }, function* () {
                  const recommended =
                    mode === "auto" && read.recommendImage && !tab.filledCard && !tab.secretShown && !tab.keptSecrets;
                  if (readsOnlyText) {
                    if (mode === "always" || recommended) {
                      read.snapshot.image = {
                        included: false,
                        reason: TEXT_ONLY_MODEL_IMAGE_NOTE,
                        width: read.snapshot.viewport.width,
                        height: read.snapshot.viewport.height,
                      };
                    }
                    return;
                  }
                  const imageCurrent = hasCurrentImage(tab);
                  if (mode !== "always" && (!recommended || imageCurrent)) {
                    if (imageCurrent) passImageOn(tab);
                    if (recommended) {
                      read.snapshot.image = {
                        included: false,
                        reason:
                          "The last image is of this page, and no tool action ran since. Pass image: always if the page can have changed.",
                        width: read.snapshot.viewport.width,
                        height: read.snapshot.viewport.height,
                      };
                    }
                    return;
                  }
                  const image = yield* this.#boundScreenshot(
                    tab,
                    this.#elementNotes.withoutPassivePins(tab, tab.engine.screenshot(undefined, undefined, true)),
                    keepQueueBlocked,
                  );
                  imageUrl = yield* browserSync(() => boundedCaptureDataUrl(image, "compact"));
                  markImageTaken(tab);
                }),
            );
            return { result, imageUrl };
          }),
        );
        return this.#snapshotResult(
          this.#snapshotReader(params, args.full === true),
          capture.result,
          mode,
          capture.imageUrl,
        );
      }),
    navigate: ({ args }, params) =>
      Effect.gen({ self: this }, function* () {
        const tabId = args.tabId;
        yield* browserSync(() => this.#requireToolTab(params, tabId));
        return snapshotTextResult(this.#snapshotReader(params), yield* this.#navigate(tabId, args, readActionSnapshot));
      }),
    click: (call, params, hooks) => this.#runInputTool(call, params, hooks),
    type: (call, params, hooks) => this.#runInputTool(call, params, hooks),
    fill_fields: ({ args: { tabId, revision, fields, timeoutMs = 10_000 } }, params) => {
      const authorize = () => this.#requireToolTab(params, tabId);
      return browserSync(authorize).pipe(
        Effect.andThen(() => this.#requireTab(tabId)),
        Effect.flatMap((tab) => runTabFillFields(tab, revision, fields, timeoutMs, authorize)),
        Effect.map((result) => {
          const response = snapshotTextResult(this.#snapshotReader(params), result);
          return { ...response, success: result.status === "completed" };
        }),
      );
    },
    press: (call, params, hooks) => this.#runInputTool(call, params, hooks),
    hover: (call, params, hooks) => this.#runInputTool(call, params, hooks),
    scroll: (call, params, hooks) => this.#runInputTool(call, params, hooks),
    select_option: (call, params, hooks) => this.#runInputTool(call, params, hooks),
    set_checked: (call, params, hooks) => this.#runInputTool(call, params, hooks),
    drag: (call, params, hooks) => this.#runInputTool(call, params, hooks),
    upload_files: (call, params, hooks) => this.#runInputTool(call, params, hooks),
    fill_card: ({ args }, params, hooks) =>
      Effect.gen({ self: this }, function* () {
        yield* browserSync(() => this.#requireToolTab(params, args.tabId));
        const vault = hooks.cardVault;
        const card = vault?.secret(args.cardId) ?? null;
        if (!vault || !card)
          return yield* browserFailure(new Error("No saved card has this id. Call list_vault_items."));
        const first = yield* this.#fillCard(args, card, vault, this.#snapshotReader(params));
        if (first.status === "filled") return first.result;
        if (!(yield* vault.approve(first.fill)))
          return yield* browserFailure(
            new Error("The owner did not approve this card fill. Ask the user, or use request_takeover."),
          );
        const second = yield* this.#fillCard(args, card, vault, this.#snapshotReader(params));
        if (second.status === "filled") return second.result;
        return yield* browserFailure(new Error("The card page changed during the approval. Take a fresh snapshot."));
      }),
    wait_for: ({ args }, params) =>
      Effect.gen({ self: this }, function* () {
        const tabId = args.tabId;
        yield* browserSync(() => this.#requireToolTab(params, tabId));
        return snapshotTextResult(
          this.#snapshotReader(params),
          yield* this.#waitFor(tabId, args, (tab, keepQueueBlocked, timeoutMs, timeoutMessage) =>
            readTabSnapshot(tab, tab.revision + 1, keepQueueBlocked, timeoutMs, timeoutMessage).pipe(
              Effect.map((read) => read.snapshot),
            ),
          ),
        );
      }),
    evaluate: ({ args }, params) =>
      Effect.gen({ self: this }, function* () {
        yield* browserSync(() => this.#requireToolTab(params, args.tabId));
        const value = yield* this.#runEvaluation(
          args.tabId,
          args.expression,
          args.awaitPromise ?? true,
          browserToolTimeout(args.timeoutMs),
        );
        return withEvaluationLoadingNote(valueTextResult(value), this.#tabStillLoading(args.tabId));
      }),
    set_environment: ({ args }, params) =>
      Effect.gen({ self: this }, function* () {
        const tabId = args.tabId;
        yield* browserSync(() => this.#requireToolTab(params, tabId));
        return snapshotTextResult(
          this.#snapshotReader(params),
          yield* this.#enqueue(tabId, (tab, keepQueueBlocked) =>
            Effect.gen({ self: this }, function* () {
              const environment = yield* browserSync(() =>
                resolveEnvironment(args, tab.environment, tab.view.getBounds()),
              );
              yield* boundEngineOperation(
                tab,
                tab.engine.setEnvironment(environment),
                10_000,
                "Browser environment change timed out.",
                keepQueueBlocked,
              );
              tab.environment = environment;
              yield* this.#persistState();
              this.#emitChanged();
              return (yield* readTabSnapshot(tab, tab.revision + 1, keepQueueBlocked)).snapshot;
            }),
          ),
        );
      }),
    recording_start: ({ args }, params) =>
      Effect.gen({ self: this }, function* () {
        const tabId = args.tabId;
        yield* browserSync(() => this.#requireToolTab(params, tabId));
        yield* this.#withRecordingOp(
          tabId,
          this.#enqueue(tabId, (tab, keepQueueBlocked) => {
            this.#requireNoSecretDocument(tab, "Recording");
            return Effect.gen({ self: this }, function* () {
              const frameSize = recordingFrameSize(tab.environment);
              yield* this.#recorder.start(tabId, tab.contents, frameSize);
              if (!frameSize) return;
              yield* boundEngineOperation(
                tab,
                tab.engine.setEnvironment(tab.environment),
                10_000,
                "Browser environment change timed out.",
                keepQueueBlocked,
              ).pipe(Effect.ignore);
            });
          }),
        );
        return textResult({ recording: true, tabId, limits: { durationMs: 300_000, bytes: 104_857_600 } });
      }),
    recording_stop: ({ args }, params) =>
      Effect.gen({ self: this }, function* () {
        const tabId = args.tabId;
        yield* browserSync(() => this.#requireToolTab(params, tabId));
        const artifact = yield* this.#withRecordingOp(
          tabId,
          this.#enqueue(tabId, () => this.#recorder.stop(tabId)),
        );
        return textResult({
          artifact,
          ...(artifact.stoppedReason === "secret-entry" ? { note: RECORDING_ENDED_BEFORE_SECRET } : {}),
        });
      }),
    act: ({ args }, params) =>
      Effect.gen({ self: this }, function* () {
        yield* browserSync(() => this.#requireToolTab(params, args.tabId));
        this.#markCheckTried(args.tabId);
        const result = snapshotTextResult(
          this.#snapshotReader(params),
          yield* this.act(args.tabId, args.revision, args.action),
        );
        return withLeaveRefusedNote(result, this.#tabRefusedToLeave(args.tabId));
      }),
    screenshot: ({ args }, params) =>
      Effect.gen({ self: this }, function* () {
        yield* browserSync(() => this.#requireToolTab(params, args.tabId));
        const target: BrowserTarget | undefined = args.ref
          ? { kind: "ref", ref: args.ref, revision: Number(args.ref.split(":", 1)[0]) }
          : undefined;
        if (!target && this.#tabs.get(args.tabId)?.keptSecrets) return yield* this.#captchaScreenshot(args.tabId);
        const imageUrl = yield* this.screenshot(args.tabId, target, args.save ? "png" : "compact");
        return { success: true, contentItems: [{ type: "inputImage", imageUrl }] };
      }),
    run_script: ({ args }, params, hooks) =>
      Effect.gen({ self: this }, function* () {
        const tabId = args.tabId;
        yield* browserSync(() => this.#requireToolTab(params, tabId));
        yield* this.#requireTab(tabId);
        const crashesAtStart = this.#tabs.get(tabId)?.crashes ?? 0;
        const crashed = () => (this.#tabs.get(tabId)?.crashes ?? 0) !== crashesAtStart;
        let evaluatedWhileLoading = false;
        const noteEvaluation = (step: BrowserStep, outcome: BrowserStepOutcome) => {
          if (step.action === "evaluate" && outcome.status === "ok" && this.#tabStillLoading(tabId))
            evaluatedWhileLoading = true;
        };
        let refusedToLeave: string | undefined;
        const noteRefusedLeave = (step: BrowserStep, outcome: BrowserStepOutcome) => {
          if (outcome.status === "ok" && !READING_STEPS.has(step.action) && this.#tabRefusedToLeave(tabId))
            refusedToLeave = this.#tabPageUrl(tabId);
        };
        const run: BrowserScriptResult = yield* runBrowserScript({
          script: args.script,
          timeoutMs: args.timeoutMs ?? BROWSER_SCRIPT_DEFAULT_TIMEOUT_MS,
          maxSteps: BROWSER_SCRIPT_MAX_STEPS,
          runStep: (step) =>
            crashed()
              ? Effect.succeed<BrowserStepOutcome>({ status: "page_crashed" })
              : Effect.raceFirst(
                  this.#runStep(params, tabId, step, hooks).pipe(
                    Effect.tap((outcome) =>
                      Effect.sync(() => {
                        noteEvaluation(step, outcome);
                        noteRefusedLeave(step, outcome);
                      }),
                    ),
                    Effect.map((outcome): BrowserStepOutcome => (crashed() ? { status: "page_crashed" } : outcome)),
                  ),
                  this.#rendererGone(tabId),
                ),
          currentUrl: () => {
            const tab = this.#tabs.get(tabId);
            return tab && !tab.contents.isDestroyed() ? tab.engine.scrubText(currentTabUrl(tab)) : undefined;
          },
        });
        const crashKept = run.status === "page_crashed" && this.#tabs.get(tabId)?.pendingRestore === undefined;
        let result: BrowserScriptResult =
          run.status === "page_crashed"
            ? {
                ...run,
                error: this.#crashText(
                  this.#tabs.get(tabId),
                  crashKept ? BROWSER_PAGE_CRASH_KEPT : BROWSER_PAGE_CRASH_RELOADED,
                ),
              }
            : run;
        let snapshot: BrowserSnapshot | undefined;
        let snapshotError: string | undefined;
        if (
          args.finalSnapshot !== false &&
          !crashKept &&
          run.status !== "user_control" &&
          run.status !== "tab_closed" &&
          run.status !== "dialog"
        ) {
          const read = yield* Effect.result(this.#finalStepsSnapshot(params, tabId));
          if (Result.isSuccess(read)) snapshot = read.success;
          else {
            const error = read.failure.cause;
            if (error instanceof BrowserUserControlHeld)
              result = { ...run, status: "user_control", error: BROWSER_SCRIPT_USER_CONTROL_ERROR };
            else snapshotError = redactText(error instanceof Error ? error.message : String(error));
          }
        }
        const tab = snapshot || (result.status === "completed" && !snapshotError) ? undefined : this.#tabs.get(tabId);
        const noted = withEvaluationLoadingNote(
          {
            ...snapshotTextResult(this.#snapshotReader(params), {
              tabId,
              ...result,
              ...boundedScriptValue(result.value),
              ...(result.error === undefined ? {} : { error: redactText(result.error) }),
              ...(snapshotError === undefined ? {} : { snapshotError }),
              ...(tab && !tab.contents.isDestroyed() ? { url: tab.engine.scrubText(currentTabUrl(tab)) } : {}),
              ...(snapshot ? { snapshot } : {}),
            }),
            success: result.status === "completed",
          },
          evaluatedWhileLoading,
        );
        return withLeaveRefusedNote(noted, refusedToLeave !== undefined && refusedToLeave === this.#tabPageUrl(tabId));
      }),
    handle_dialog: ({ args }, params) =>
      Effect.gen({ self: this }, function* () {
        yield* browserSync(() => this.#requireToolTab(params, args.tabId, true));
        const tab = yield* this.#requireTab(args.tabId);
        yield* tab.engine.answerDialog(args.dialogId, args.accept, {
          threadId: params.threadId,
          turnId: params.turnId,
        });
        const answered = args.accept ? "accepted" : "dismissed";
        const next = Option.getOrUndefined(
          yield* tab.engine.nextDialog().pipe(Effect.timeoutOption(DIALOG_ACTION_WAIT_MS)),
        );
        if (next) return textResult({ answered, ...dialogTabResult(args.tabId, next) });
        const status = yield* this.#runAction(
          args.tabId,
          "handle_dialog",
          undefined,
          () => Effect.void,
          readActionStatus,
        );
        return textResult({ answered, ...status });
      }),
    close_tab: ({ args }, params) =>
      Effect.gen({ self: this }, function* () {
        const tabId = args.tabId;
        if (!this.#closingTabDrains.has(tabId))
          yield* browserSync(() => this.#requireToolTab(params, tabId, true, true));
        const tab = this.#tabs.get(tabId) ?? this.#dormantTabs.get(tabId);
        if (tab) {
          logger.info("Agent closed a browser tab.", {
            tabId,
            host: logUrlHost(tab.requestedUrl),
            agentId: params.ownerAgentId ?? null,
          });
        }
        yield* this.close(tabId);
        return textResult({ closed: true });
      }),
    submit_secret: rejectTakeoverTool,
    request_takeover: rejectTakeoverTool,
    list_logins: rejectTakeoverTool,
    list_vault_items: rejectTakeoverTool,
    save_vault_item: rejectTakeoverTool,
    request_vault_item: rejectTakeoverTool,
    delete_vault_item: rejectTakeoverTool,
    request_link_payment: rejectTakeoverTool,
    request_near_payment: rejectTakeoverTool,
  };

  #reopenAfterNetworkRepair<A>(
    failure: BrowserOperationError,
    openStartedAt: number,
    reopen: () => Effect.Effect<A, BrowserOperationError>,
  ): Effect.Effect<A, BrowserOperationError> {
    return Effect.gen({ self: this }, function* () {
      if (this.#destroying || this.#memoryCritical() || this.#activeDownloads > 0) return yield* Effect.fail(failure);
      if (!(yield* this.#repairNetworkService(this.#session, openStartedAt))) return yield* Effect.fail(failure);
      return yield* reopen();
    });
  }

  #siteRecall(params: DynamicToolCallParams) {
    const agentId = params.ownerAgentId;
    if (!agentId) return undefined;
    return { turnId: params.turnId, recall: (hostname: string) => this.#siteMemories(agentId, hostname) };
  }

  readonly handleDynamicTool = Effect.fn("BrowserHost.handleDynamicTool")(function* (
    this: BrowserHost,
    params: DynamicToolCallParams,
    hooks: BrowserDynamicToolHooks = {},
  ): Effect.fn.Return<DynamicToolResult, BrowserOperationError> {
    let calledTabId: string | undefined;
    const outcome = yield* Effect.gen({ self: this }, function* () {
      const call = yield* browserSync(() => parseBrowserToolCall(params.tool, params.arguments));
      if ("tabId" in call.args) calledTabId = call.args.tabId;
      yield* browserSync(() => this.#controls.begin(params, call));
      const run = runBrowserTool(this.#toolHandlers, call.tool, call, params, hooks);
      if (calledTabId === undefined || call.tool === "run_script") return { result: yield* run };
      if (call.tool !== "close_tab") {
        const dormant = this.#dormantTabs.get(calledTabId);
        if (
          dormant &&
          this.#canUseToolTab(params, dormant) &&
          !this.#takeoverTabIds.has(calledTabId) &&
          !this.#userControlTabIds.has(calledTabId)
        ) {
          yield* this.#materializeDormantTab(calledTabId);
        }
      }
      return { result: yield* Effect.raceFirst(run, this.#pageCrashFailure(calledTabId)) };
    })
      .pipe(
        Effect.provideService(BrowserToolHold, (tabId: string) => this.#userControlTabIds.has(tabId)),
        Effect.provideService(BrowserToolQueueWait, TOOL_QUEUE_WAIT_MS),
        Effect.provideService(BrowserDialogTurn, { threadId: params.threadId, turnId: params.turnId }),
        Effect.provideService(BrowserSiteMemories, this.#siteRecall(params)),
        Effect.provideService(BrowserTabConnection, (tab) =>
          tab.privateSession ? null : this.#connection(this.#tabProxy(tab)),
        ),
        Effect.catch((operationFailure) =>
          Effect.sync((): { result: DynamicToolResult } | { heldTabId: string } => {
            const error = operationFailure.cause;
            if (error instanceof BrowserUserControlHeld) return { heldTabId: error.tabId };
            return {
              result: {
                success: false,
                contentItems: [{ type: "inputText", text: redactText(String(error)) }],
              },
            };
          }),
        ),
      )
      .pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#controls.finish(params);
          }),
        ),
      );
    if ("result" in outcome)
      return this.#withDownloadNotes(params, this.#withIdleUnloadNote(params, calledTabId, outcome.result));
    if (hooks.onUserControl) return yield* hooks.onUserControl(outcome.heldTabId);
    return {
      success: false,
      contentItems: [{ type: "inputText", text: new BrowserUserControlHeld(outcome.heldTabId).message }],
    };
  }).bind(this);

  #withIdleUnloadNote(
    params: DynamicToolCallParams,
    tabId: string | undefined,
    result: DynamicToolResult,
  ): DynamicToolResult {
    const tab = tabId === undefined ? undefined : this.#liveTab(tabId);
    const noted = tab?.idleUnloadNoted;
    if (!tab || !noted || tab.pendingRestore || noted.has(params.threadId)) return result;
    if (!this.#canUseToolTab(params, tab)) return result;
    noted.add(params.threadId);
    return { ...result, contentItems: [...result.contentItems, { type: "inputText", text: IDLE_UNLOAD_NOTE }] };
  }

  #withDownloadNotes(params: DynamicToolCallParams, result: DynamicToolResult): DynamicToolResult {
    const notes = this.#downloadNotes.filter(
      (note) =>
        (note.threadId === null || note.threadId === params.threadId) &&
        !this.#userControlTabIds.has(note.tab.id) &&
        this.#canUseToolTab(params, note.tab),
    );
    if (notes.length === 0) return result;
    this.#downloadNotes = this.#downloadNotes.filter((note) => !notes.includes(note));
    const text = notes.map((note) => note.text).join("\n");
    return { ...result, contentItems: [...result.contentItems, { type: "inputText", text }] };
  }

  #toolTabs(params: DynamicToolCallParams): {
    tabs: ToolTab[];
    activeTabId: string | null;
    otherChatTabs?: number;
    note?: string;
  } {
    const chatOf = this.#cachedAgentChat();
    const otherChatTabIds = new Set(
      this.getControlState()
        .sessions.filter((session) => session.threadId !== params.threadId)
        .map((session) => session.tabId),
    );
    const now = Date.now();
    const allTabs = this.listTabs().filter((tab) => !tab.userControl);
    const tabs = allTabs
      .filter((tab) => this.#canUseToolTab(params, tab, chatOf))
      .map((listed): ToolTab => {
        const { elementNotes: _userNotes, ...tab } = listed;
        const hostTab = this.#tabs.get(tab.id);
        const dormantTab = hostTab ? undefined : this.#dormantTabs.get(tab.id);
        const engine = hostTab?.engine;
        const scrubbed = engine ? { ...tab, title: engine.scrubText(tab.title), url: engine.scrubText(tab.url) } : tab;
        const lastChat = hostTab?.lastToolChat ?? dormantTab?.lastToolChat;
        const turns = hostTab?.activeToolTurns ?? dormantTab?.pendingToolTurns;
        const working =
          otherChatTabIds.has(tab.id) ||
          (turns !== undefined && turns.size > (turns.has(params.threadId) ? 1 : 0)) ||
          (lastChat !== undefined &&
            lastChat.threadId !== params.threadId &&
            now - lastChat.at < OTHER_CHAT_WORKING_MS);
        return {
          ...scrubbed,
          chat: this.#tabChat(params, tab, chatOf),
          ...(working ? { otherChatWorking: true as const } : {}),
        };
      });
    const activeTabId = tabs.some((tab) => tab.id === this.#activeTabId)
      ? this.#activeTabId
      : (tabs.at(-1)?.id ?? null);
    const ownerAgentId = params.ownerAgentId ?? null;
    const otherChatTabs =
      ownerAgentId === null
        ? 0
        : allTabs.filter((tab) => tab.ownerAgentId === ownerAgentId && !this.#canUseToolTab(params, tab, chatOf))
            .length;
    const notes = [
      ...(tabs.some((tab) => tab.otherChatWorking || (tab.chat !== THIS_CHAT && tab.chat !== NO_CHAT))
        ? [OTHER_CHAT_TABS_NOTE]
        : []),
      ...(otherChatTabs === 0 ? [] : [otherChatTabsNote(otherChatTabs, chatOf(params.threadId) !== null)]),
    ];
    return {
      tabs,
      activeTabId,
      ...(otherChatTabs === 0 ? {} : { otherChatTabs }),
      ...(notes.length === 0 ? {} : { note: notes.join(" ") }),
    };
  }

  #cachedAgentChat(): (threadId: string) => BrowserAgentChat | null {
    const known = new Map<string, BrowserAgentChat | null>();
    return (threadId) => {
      const cached = known.get(threadId);
      if (cached !== undefined) return cached;
      const chat = this.#agentChat(threadId);
      known.set(threadId, chat);
      return chat;
    };
  }

  #tabChat(
    params: DynamicToolCallParams,
    tab: BrowserTab,
    chatOf: (threadId: string) => BrowserAgentChat | null,
  ): string {
    if (tab.ownerThreadId === params.threadId) return THIS_CHAT;
    if (tab.ownerThreadId === null) return NO_CHAT;
    const owner = chatOf(tab.ownerThreadId);
    if (owner === null || owner.agentId !== tab.ownerAgentId) return "another conversation";
    if (owner.sideThread === null) return "main chat";
    return `side thread ${JSON.stringify(owner.sideThread.title)} (taskId ${owner.sideThread.taskId})`;
  }

  readonly #fillCard = Effect.fn("BrowserHost.fillCard")(function* (
    this: BrowserHost,
    args: BrowserToolArguments<"fill_card">,
    card: VaultCardSecret,
    vault: BrowserCardVault,
    deliver: SnapshotDeliver,
  ) {
    const tab = yield* this.#requireTab(args.tabId);
    if (tab.secret) return yield* browserFailure(new Error(sourceText("error.backend.authActive")));
    let result: BrowserCardFillResult = { filled: [], unconfirmed: [] };
    const outcome: { approval: BrowserCardFill | null } = { approval: null };
    yield* this.#stopElementPicking(args.tabId);
    const snapshot = yield* this.#runAction(
      args.tabId,
      "fill_card",
      args.targets.number,
      (current, deadline, markDispatched) =>
        Effect.gen({ self: this }, function* () {
          const topOrigin = urlOrigin(currentTabUrl(current));
          if (!topOrigin?.startsWith("https://"))
            return yield* browserFailure(new Error("Card fill needs an HTTPS page. Use request_takeover."));
          const frames = new Set<string>();
          let servedByWorker = false;
          let cover: number | undefined;
          result = yield* current.engine
            .fillCard(
              args.targets,
              card,
              {
                checkOrigin: (origin, frameServedByWorker) => {
                  if (this.#agentCodeReaches(current, [origin, topOrigin])) throw new Error(AGENT_CODE_CARD_FILL);
                  this.#requireIsolatedFromConnectedTabs(current, topOrigin);
                  if (origin !== topOrigin) this.#requireIsolatedFromConnectedTabs(current, origin);
                  frames.add(origin);
                  servedByWorker ||= frameServedByWorker;
                },
                allowFill: (numberField) =>
                  Effect.gen({ self: this }, function* () {
                    if (yield* this.#agentCodeCanRead(current, [...frames], servedByWorker))
                      return yield* browserFailure(new Error(AGENT_CODE_CARD_FILL));
                    const fill: BrowserCardFill = {
                      cardId: args.cardId,
                      page: topOrigin,
                      frames: [...frames],
                      amountCents: args.payment ? Math.ceil(args.payment.amountUsd * 100 - 1e-6) : null,
                      item: args.payment?.item.trim() ?? "",
                    };
                    const charge = { payment: cardFillKey(fill), numberField };
                    const alreadyCharged =
                      fill.amountCents !== null &&
                      current.chargedCardFill?.payment === charge.payment &&
                      current.chargedCardFill.numberField === numberField;
                    if (!(yield* vault.allow(fill, alreadyCharged))) {
                      outcome.approval = fill;
                      return false;
                    }
                    current.chargedCardFill = charge;
                    if (!alreadyCharged) vault.charged?.(fill);
                    yield* this.#recorder.endBeforeSecret(args.tabId);
                    return true;
                  }),
                onFill: () => {
                  markDispatched();
                  current.filledCard = true;
                  current.cardMask = "applying";
                  cover = (current.cardCover ?? 0) + 1;
                  current.cardCover = cover;
                  this.#invalidateViews(current);
                },
                onMasked: () => {
                  if (current.filledCard && current.cardCover === cover) current.cardMask = "applied";
                },
              },
              deadline,
            )
            .pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  if (cover === undefined || current.cardCover !== cover) return;
                  if (current.cardMask === "applying") current.cardMask = undefined;
                  this.#emitChanged();
                }),
              ),
            );
          if (outcome.approval)
            return yield* browserFailure(new OwnerApprovalWait("The card fill waits for the owner's approval."));
        }),
      readActionSnapshot,
      browserToolTimeout(args.timeoutMs),
    ).pipe(Effect.catch((error) => (outcome.approval ? Effect.succeed(null) : Effect.fail(error))));
    if (outcome.approval) return { status: "approval" as const, fill: outcome.approval };
    return {
      status: "filled" as const,
      result: snapshotTextResult(deliver, {
        filled: result.filled,
        ...(result.unconfirmed.length > 0 ? { unconfirmed: result.unconfirmed } : {}),
        ...(args.payment ? { payment: PAYMENT_APPROVED } : {}),
        snapshot,
      }),
    };
  });

  #markCheckTried(tabId: string): void {
    const tab = this.#tabs.get(tabId);
    if (!tab?.untriedCheckOrigin || tab.untriedPicture) return;
    tab.triedCheckOrigin = tab.untriedCheckOrigin;
    tab.untriedCheckOrigin = undefined;
  }

  readonly #countPictureTry = Effect.fn("BrowserHost.countPictureTry")(function* <A>(
    this: BrowserHost,
    tab: BrowserHostTab,
    action: string,
    run: Effect.Effect<A, BrowserOperationError>,
  ): Effect.fn.Return<A, BrowserOperationError> {
    const origin = tab.untriedCheckOrigin;
    if (!origin || !tab.untriedPicture) return yield* run;
    const document = tab.documents;
    const result = yield* run;
    const answered = yield* tab.engine.hasPictureAnswer();
    if (!answered && !(action === "type" && tab.documents !== document)) return result;
    tab.triedCheckOrigin = origin;
    tab.untriedCheckOrigin = undefined;
    return result;
  });

  readonly #runInputTool = Effect.fn("BrowserHost.runInputTool")(function* (
    this: BrowserHost,
    call: BrowserInputCall,
    params: DynamicToolCallParams,
    hooks: BrowserDynamicToolHooks,
  ): Effect.fn.Return<DynamicToolResult, BrowserOperationError> {
    yield* browserSync(() => this.#requireToolTab(params, call.args.tabId));
    yield* this.#stopElementPicking(call.args.tabId);
    const action = yield* browserSync(() => browserInputAction(call, hooks));
    this.#markCheckTried(call.args.tabId);
    const run = <A>(readResult: ActionResultReader<A>) =>
      this.#runAction(
        call.args.tabId,
        action.name,
        action.target,
        (tab, deadline, markDispatched, keepPageLoading) =>
          action.run(tab.engine, deadline, markDispatched, keepPageLoading),
        readResult,
        browserToolTimeout(call.args.timeoutMs),
        call.tool === "upload_files" ? hooks.onUploadOperationStarted : undefined,
      );
    if (!call.args.snapshot) return textResult(yield* run(readActionStatus));
    const result = snapshotTextResult(this.#snapshotReader(params), yield* run(readActionSnapshot));
    return withLeaveRefusedNote(result, this.#tabRefusedToLeave(call.args.tabId));
  });

  readonly #navigate = Effect.fn("BrowserHost.navigate")(function* <A>(
    this: BrowserHost,
    tabId: string,
    args: Pick<BrowserToolArguments<"navigate">, "url" | "direction" | "timeoutMs">,
    readResult: ActionResultReader<A>,
  ) {
    const { url, direction } = args;
    if (!url && !direction) return yield* browserFailure(new Error("navigate requires url or direction."));
    if (url) yield* browserSync(() => normalizeBrowserUrl(url));
    if (!this.#takeoverTabIds.has(tabId) && !this.#userControlTabIds.has(tabId))
      yield* this.#leaveSilentPage(tabId, url ? undefined : direction);
    return yield* this.#runAction(
      tabId,
      "navigate",
      undefined,
      (tab, deadline, _markDispatched, keepPageLoading) =>
        Effect.gen({ self: this }, function* () {
          const operationTimeout = yield* browserSync(() => remainingTime(deadline, "Browser navigate timed out."));
          const loadKeepingCommittedPage = (initiate: () => boolean | Promise<unknown>) =>
            navigateAndWait(tab.contents, initiate, operationTimeout, "keep", "ready").pipe(
              Effect.catchIf(isCommittedNavigationTimeout, () => Effect.sync(keepPageLoading)),
            );
          if (url) {
            const normalizedUrl = yield* browserSync(() => normalizeBrowserUrl(url));
            const previousUrl = tab.requestedUrl;
            tab.requestedUrl = normalizedUrl;
            yield* loadKeepingCommittedPage(() => tab.contents.loadURL(normalizedUrl, browserLoadOptions())).pipe(
              Effect.tapError((failure) =>
                Effect.sync(() => {
                  if (isPageKeptOpen(failure)) tab.requestedUrl = previousUrl;
                }),
              ),
              Effect.catch((failure) =>
                this.#loadFailure(tab, failure, normalizedUrl).pipe(Effect.flatMap(Effect.fail)),
              ),
            );
          } else if (direction === "reload") {
            yield* reloadFromNetwork(tab, loadKeepingCommittedPage);
          } else if (direction) {
            yield* loadKeepingCommittedPage(() => navigateHistory(tab.contents, direction));
          }
        }).pipe(Effect.mapError(agentNavigationFailure)),
      readResult,
      browserToolTimeout(args.timeoutMs),
    ).pipe(Effect.catch((failure) => this.#leavePageAfterNavigationTimeout(tabId, failure)));
  });

  readonly #leavePageAfterNavigationTimeout = Effect.fn("BrowserHost.leavePageAfterNavigationTimeout")(function* (
    this: BrowserHost,
    tabId: string,
    failure: BrowserOperationError,
  ) {
    if (
      !isTimeoutError(failure.cause) ||
      this.#takeoverTabIds.has(tabId) ||
      this.#userControlTabIds.has(tabId) ||
      !(yield* this.#leaveSilentPage(tabId))
    )
      return yield* failure;
    return yield* browserFailure(new Error(STOPPED_PAGE_ERROR));
  });

  readonly #waitFor = Effect.fn("BrowserHost.waitFor")(function* <A>(
    this: BrowserHost,
    tabId: string,
    args: Omit<BrowserToolArguments<"wait_for">, "tabId">,
    readResult: (
      tab: BrowserHostTab,
      keepQueueBlocked: KeepQueueBlocked,
      timeoutMs: number,
      timeoutMessage: string,
    ) => Effect.Effect<A, BrowserOperationError>,
  ) {
    if (!args.target && !args.text && !args.url && !args.state)
      return yield* browserFailure(new Error("wait_for requires a condition."));
    const timeoutMs = browserToolTimeout(args.timeoutMs);
    return yield* this.#enqueue(tabId, (tab, keepQueueBlocked) =>
      Effect.gen(function* () {
        const timeoutMessage = "Browser wait condition timed out.";
        const deadline = Date.now() + timeoutMs;
        const waitTimeout = yield* browserSync(() => remainingTime(deadline, timeoutMessage));
        yield* boundEngineOperation(
          tab,
          tab.engine.waitFor(args, waitTimeout),
          waitTimeout,
          timeoutMessage,
          keepQueueBlocked,
        );
        const readTimeout = yield* browserSync(() => remainingTime(deadline, timeoutMessage));
        return yield* readResult(tab, keepQueueBlocked, readTimeout, timeoutMessage);
      }),
    );
  });

  readonly #runStep = Effect.fn("BrowserHost.runStep")(function* (
    this: BrowserHost,
    params: DynamicToolCallParams,
    tabId: string,
    step: BrowserStep,
    hooks: BrowserDynamicToolHooks,
  ): Effect.fn.Return<BrowserStepOutcome> {
    let dispatched = false;
    const onDispatched = () => {
      dispatched = true;
    };
    const run = Effect.gen({ self: this }, function* (): Effect.fn.Return<BrowserStepOutcome, BrowserOperationError> {
      yield* browserSync(() => this.#requireToolTab(params, tabId));
      const actionResult = (result: ClosedTabResult | DialogTabResult | null): BrowserStepOutcome => {
        if (result === null) return { status: "ok" };
        return "closed" in result ? { status: "tab_closed" } : { status: "dialog", dialog: result };
      };
      switch (step.action) {
        case "navigate":
          return actionResult(yield* this.#navigate(tabId, step, skipActionResult));
        case "wait_for": {
          const { action: _action, ...args } = step;
          yield* this.#waitFor(tabId, args, () => Effect.void);
          return { status: "ok" };
        }
        case "evaluate":
          return {
            status: "ok",
            value: yield* this.#runEvaluation(
              tabId,
              step.expression,
              step.awaitPromise ?? true,
              browserToolTimeout(step.timeoutMs),
              true,
              BROWSER_SCRIPT_EVALUATE_MAX_BYTES,
            ),
          };
        case "sleep":
          yield* Effect.sleep(step.ms);
          return { status: "ok" };
        case "snapshot":
          return {
            status: "ok",
            value: yield* this.#enqueue(tabId, (tab, keepQueueBlocked) =>
              readTabSnapshot(tab, tab.revision + 1, keepQueueBlocked).pipe(Effect.map((read) => read.snapshot)),
            ),
          };
        case "click": {
          const { action, ...args } = step;
          return actionResult(
            yield* this.#runInputStep({ tool: action, args: { ...args, tabId } }, hooks, onDispatched),
          );
        }
        case "type": {
          const { action, ...args } = step;
          return actionResult(
            yield* this.#runInputStep({ tool: action, args: { ...args, tabId } }, hooks, onDispatched),
          );
        }
        case "press": {
          const { action, ...args } = step;
          return actionResult(
            yield* this.#runInputStep({ tool: action, args: { ...args, tabId } }, hooks, onDispatched),
          );
        }
        case "hover": {
          const { action, ...args } = step;
          return actionResult(
            yield* this.#runInputStep({ tool: action, args: { ...args, tabId } }, hooks, onDispatched),
          );
        }
        case "scroll": {
          const { action, ...args } = step;
          return actionResult(
            yield* this.#runInputStep({ tool: action, args: { ...args, tabId } }, hooks, onDispatched),
          );
        }
        case "select_option": {
          const { action, ...args } = step;
          return actionResult(
            yield* this.#runInputStep({ tool: action, args: { ...args, tabId } }, hooks, onDispatched),
          );
        }
        case "fill_date": {
          const { target, date, format, commit, blur, timeoutMs } = step;
          yield* this.#stopElementPicking(tabId);
          this.#markCheckTried(tabId);
          return actionResult(
            yield* this.#runAction(
              tabId,
              "fill-date",
              target,
              (tab, deadline, markDispatched, keepPageLoading) =>
                tab.engine.fillDate(
                  target,
                  date,
                  format,
                  {
                    ...(commit === undefined ? {} : { commit }),
                    ...(blur === undefined ? {} : { blur }),
                  },
                  deadline,
                  () => {
                    onDispatched();
                    markDispatched();
                  },
                  keepPageLoading,
                ),
              skipActionResult,
              browserToolTimeout(timeoutMs),
            ),
          );
        }
        case "set_checked": {
          const { action, ...args } = step;
          return actionResult(
            yield* this.#runInputStep({ tool: action, args: { ...args, tabId } }, hooks, onDispatched),
          );
        }
      }
    });
    const outcome = (cause: unknown): BrowserStepOutcome =>
      cause instanceof BrowserUserControlHeld
        ? { status: "user_control" }
        : {
            status: "error",
            error: redactText(cause instanceof Error ? cause.message : String(cause)),
            ...(dispatched ? { dispatched: true } : {}),
          };
    return yield* run.pipe(
      Effect.catch((failure) => Effect.succeed(outcome(failure.cause))),
      Effect.catchDefect((defect) =>
        Effect.sync(() => {
          logger.warn("A browser script step failed unexpectedly.", { action: step.action, error: toLogValue(defect) });
          return outcome(defect);
        }),
      ),
    );
  });

  readonly #runInputStep = Effect.fn("BrowserHost.runInputStep")(function* (
    this: BrowserHost,
    call: BrowserInputCall,
    hooks: BrowserDynamicToolHooks,
    onDispatched?: () => void,
  ) {
    yield* this.#stopElementPicking(call.args.tabId);
    const action = yield* browserSync(() => browserInputAction(call, hooks));
    this.#markCheckTried(call.args.tabId);
    return yield* this.#runAction(
      call.args.tabId,
      action.name,
      action.target,
      (tab, deadline, markDispatched, keepPageLoading) =>
        action.run(
          tab.engine,
          deadline,
          () => {
            onDispatched?.();
            markDispatched();
          },
          keepPageLoading,
        ),
      skipActionResult,
      browserToolTimeout(call.args.timeoutMs),
    );
  });

  readonly #finalStepsSnapshot = Effect.fn("BrowserHost.finalStepsSnapshot")(function* (
    this: BrowserHost,
    params: DynamicToolCallParams,
    tabId: string,
  ) {
    yield* browserSync(() => this.#requireToolTab(params, tabId));
    return yield* this.#enqueue(tabId, (tab, keepQueueBlocked) =>
      readTabSnapshot(tab, tab.revision + 1, keepQueueBlocked).pipe(Effect.map((read) => read.snapshot)),
    );
  });

  readonly resolveUploadTarget = Effect.fn("BrowserHost.resolveUploadTarget")(function* (
    this: BrowserHost,
    params: DynamicToolCallParams,
  ): Effect.fn.Return<BrowserUploadAssignment, BrowserOperationError> {
    const args = yield* browserSync(() => parseBrowserToolArguments("upload_files", params.arguments));
    const tabId = args.tabId;
    yield* browserSync(() => this.#requireToolTab(params, tabId));
    const target = args.target;
    const timeoutMs = browserToolTimeout(args.timeoutMs);
    return yield* this.#enqueue(tabId, (tab, keepQueueBlocked) =>
      boundEngineOperation(
        tab,
        tab.engine.resolveUploadTarget(target),
        timeoutMs,
        "Browser upload target resolution timed out.",
        keepQueueBlocked,
      ),
    ).pipe(
      Effect.provideService(BrowserToolHold, (heldTabId: string) => this.#userControlTabIds.has(heldTabId)),
      Effect.provideService(BrowserToolQueueWait, TOOL_QUEUE_WAIT_MS),
    );
  }).bind(this);

  readonly destroy = Effect.fn("BrowserHost.destroy")(function* (this: BrowserHost) {
    if (this.#destroying) return yield* Deferred.await(this.#destroying);
    const done = Deferred.makeUnsafe<void, BrowserOperationError>();
    this.#destroying = done;
    clearInterval(this.#idleTabSweep);
    for (const timer of this.#turnEndTimers.values()) clearTimeout(timer);
    this.#turnEndTimers.clear();
    for (const timer of this.#downloadStallTimers) clearTimeout(timer);
    this.#downloadStallTimers.clear();
    this.#stopPageChanges();
    this.#cancelPendingPersist();
    this.#closeBackgroundWindow();
    const result = yield* Effect.exit(
      Effect.gen({ self: this }, function* () {
        const persistence = yield* Effect.forkIn(this.#persistState(), this.#scope, { startImmediately: true });
        const drains = [...this.#closingTabDrains.values()].map(({ drain }) => Fiber.join(drain));
        for (const target of this.#persistentSessions()) target.flushStorageData();
        for (const tab of this.#tabs.values()) {
          tab.closing = true;
          this.#releaseTabBuffers(tab);
          if (tab.sleeping) tab.sleeping.preview = null;
          settleHeldSignIn(tab, null);
          tab.engine.releaseDialogs();
          this.#unmountView(tab.view);
          drains.push(
            Effect.gen(function* () {
              yield* Deferred.await(tab.queue);
              yield* tab.engine.destroy();
              yield* Scope.close(tab.scope, Exit.void);
              yield* closeAfterPageLeaves(tab.contents);
            }),
          );
        }
        this.#tabs.clear();
        this.#dormantTabs.clear();
        this.#tabOrder.length = 0;
        this.#locations.clear();
        this.#sharedLocations.clear();
        this.#alwaysLocations.clear();
        this.#userControlTabIds.clear();
        for (const tabId of [...this.#userControlWaiters.keys()]) this.#completeUserControlWaiters(tabId);
        this.#listeners.clear();
        this.#controls.dispose();
        this.#documentListeners.clear();
        this.#siteVisitListeners.clear();
        const results = yield* Effect.all(
          [
            browserCall(() => Promise.all(this.#persistentSessions().map((target) => target.cookies.flushStore()))),
            Fiber.join(persistence),
            Effect.all(drains.map(Effect.exit), { concurrency: "unbounded" }).pipe(
              Effect.flatMap((results) =>
                this.#recorder.destroy().pipe(
                  Effect.andThen(
                    Effect.suspend(() => {
                      const failure = results.find(Exit.isFailure);
                      return failure ? Effect.failCause(failure.cause) : Effect.void;
                    }),
                  ),
                ),
              ),
            ),
          ].map(Effect.exit),
          { concurrency: "unbounded" },
        );
        this.#closingTabDrains.clear();
        for (const target of this.#persistentSessions()) target.flushStorageData();
        yield* this.#persistLock.withPermit(Effect.void);
        yield* Effect.forEach([...this.#appliedProxies.keys()], this.#dropAppliedProxy, { discard: true });
        yield* Scope.close(this.#scope, Exit.void);
        const failure = results.find(Exit.isFailure);
        if (failure) return yield* Effect.failCause(failure.cause);
      }).pipe(Effect.uninterruptible),
    );
    yield* Deferred.done(done, result);
    return yield* result;
  }, Effect.uninterruptible).bind(this);

  readonly flushPersistentStorage = Effect.fn("BrowserHost.flushPersistentStorage")(function* (
    this: BrowserHost,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const sessions = this.#persistentSessions();
    for (const target of sessions) target.flushStorageData();
    yield* browserCall(() => Promise.all(sessions.map((target) => target.cookies.flushStore())));
    yield* this.#persistState();
  }).bind(this);

  readonly clearAgentSession = Effect.fn("BrowserHost.clearAgentSession")(function* (
    this: BrowserHost,
    agentId: string,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.clearTabSession({ kind: "agent", key: agentBrowserSessionKey(agentId) });
  }).bind(this);

  readonly clearTabSession = Effect.fn("BrowserHost.clearTabSession")(function* (
    this: BrowserHost,
    tabSession: BrowserTabSession,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const partition = browserTabPartition(tabSession);
    const closing = [...this.#closingTabDrains.values()].filter(
      ({ tab }) => tab.tabSession && browserTabPartition(tab.tabSession) === partition,
    );
    yield* Effect.forEach(closing, ({ drain }) => Fiber.await(drain), { concurrency: "unbounded", discard: true });
    if (this.tabIdsInSession(tabSession).length > 0)
      return yield* browserFailure(new Error(sourceText("error.backend.browserSessionInUse")));
    this.#savedScriptedSites.delete(partition);
    if (!this.#tabSessions.has(partition) && !existsSync(join(app.getPath("sessionData"), "Partitions", partition)))
      return;
    const target = this.#tabSessions.get(partition) ?? session.fromPartition(`persist:${partition}`, { cache: true });
    this.#tabSessions.delete(partition);
    if (this.#appliedProxies.has(partition)) {
      yield* this.#dropAppliedProxy(partition);
      yield* browserCall(() => target.setProxy({ mode: "system" }));
    }
    yield* browserCall(() => target.clearStorageData());
    this.#scriptedCaches.delete(target);
    yield* browserCall(() => target.clearCache());
  }).bind(this);

  tabIdsInSession(tabSession: BrowserTabSession): string[] {
    const partition = browserTabPartition(tabSession);
    const ids: string[] = [];
    for (const id of this.#tabOrder) {
      const tab = this.#tabs.get(id) ?? this.#dormantTabs.get(id);
      if (tab?.tabSession && browserTabPartition(tab.tabSession) === partition) ids.push(tab.id);
    }
    return ids;
  }

  listTabSessions(): { tabId: string; tabSession: BrowserTabSession }[] {
    const listed: { tabId: string; tabSession: BrowserTabSession }[] = [];
    for (const id of this.#tabOrder) {
      const tab = this.#tabs.get(id);
      if (tab) {
        if (tab.tabSession && !tab.closing) listed.push({ tabId: tab.id, tabSession: tab.tabSession });
        continue;
      }
      const dormant = this.#dormantTabs.get(id);
      if (dormant?.tabSession) listed.push({ tabId: dormant.id, tabSession: dormant.tabSession });
    }
    return listed;
  }

  readonly #agentTabSession = Effect.fn("BrowserHost.agentTabSession")(function* (
    this: BrowserHost,
    agentId: string,
  ): Effect.fn.Return<BrowserTabSession | undefined, BrowserOperationError> {
    const profile = this.#browserProfile(agentId);
    if (profile.kind === "shared") return undefined;
    if (profile.kind === "agent") return { kind: "agent", key: agentBrowserSessionKey(agentId) };
    if (!this.#profileExists(profile.profileId))
      return yield* browserFailure(new Error(sourceText("error.backend.browserProfileMissing")));
    return { kind: "profile", profileId: profile.profileId };
  }).bind(this);

  readonly #applySessionProxy = Effect.fn("BrowserHost.applySessionProxy")(function* (
    this: BrowserHost,
    tabSession: BrowserTabSession | undefined,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#proxyLock.withPermit(this.#setSessionProxy(tabSession));
  }).bind(this);

  readonly refreshEveryProfileComputer = Effect.fn("BrowserHost.refreshEveryProfileComputer")(function* (
    this: BrowserHost,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* this.#proxyLock.withPermit(
      Effect.gen({ self: this }, function* () {
        if (this.#destroying) return;
        const sessions = new Map<string, BrowserTabSession | undefined>([[SHARED_BROWSER_PARTITION, undefined]]);
        for (const [partition, { tabSession }] of this.#appliedProxies) sessions.set(partition, tabSession);
        for (const { tabSession } of this.#tabs.values())
          if (tabSession) sessions.set(browserTabPartition(tabSession), tabSession);
        const results = yield* Effect.forEach(sessions.values(), (tabSession) =>
          Effect.exit(this.#setSessionProxy(tabSession)),
        );
        const failure = results.find(Exit.isFailure);
        if (failure) return yield* Effect.failCause(failure.cause);
      }),
    );
  }).bind(this);

  #sessionProxy(tabSession: BrowserTabSession | undefined): BrowserProxyConnection | null {
    const own = tabSession?.kind === "profile" ? this.#profileProxy(tabSession.profileId) : null;
    if (own !== null) return own;
    const computer = this.#everyProfileComputer();
    return computer !== null && this.#computerOnline(computer.memberId) ? computer : null;
  }

  #connection(proxy: BrowserProxyConnection | null): BrowserConnection {
    if (sentThroughEveryProfileComputer(proxy)) return "member-online";
    if (proxy !== null) return "own-proxy";
    if (this.#everyProfileComputer() !== null) return "member-offline";
    return this.#serverHost ? "server" : "this-computer";
  }

  agentConnection(agentId: string): BrowserConnection {
    const profile = this.#browserProfile(agentId);
    return this.#connection(
      this.#sessionProxy(profile.kind === "profile" ? { kind: "profile", profileId: profile.profileId } : undefined),
    );
  }

  readonly #setSessionProxy = Effect.fn("BrowserHost.setSessionProxy")(function* (
    this: BrowserHost,
    tabSession: BrowserTabSession | undefined,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const proxy = yield* browserSync(() => this.#sessionProxy(tabSession));
    const partition = tabSession ? browserTabPartition(tabSession) : SHARED_BROWSER_PARTITION;
    const key = JSON.stringify(proxy);
    const previous = this.#appliedProxies.get(partition);
    if (previous?.key === key) return;
    if (previous === undefined && proxy === null && tabSession?.kind !== "profile") return;
    const target = tabSession ? this.#persistentTabSession(tabSession) : this.#session;
    const everyProfile = sentThroughEveryProfileComputer(proxy);
    const keepsConnections =
      (everyProfile || proxy === null) &&
      (previous === undefined
        ? tabSession?.kind !== "profile"
        : previous.proxy === null || sentThroughEveryProfileComputer(previous.proxy));
    const computerExit = this.#computerExit;
    const applied = yield* Effect.gen(function* () {
      const exit =
        proxy?.kind === "computer"
          ? everyProfile
            ? serverFallbackExit(computerExit(proxy.memberId))
            : computerExit(proxy.memberId)
          : proxy?.scheme === "socks5" && proxy.username !== null
            ? socksExit({
                host: proxy.host,
                port: proxy.port,
                username: proxy.username,
                password: proxy.password ?? "",
              })
            : null;
      const relay = exit === null ? null : yield* openBrowserProxyRelay(exit);
      const rules =
        relay !== null ? `http://${relay.host}:${relay.port}` : proxy?.kind === "address" ? proxyRules(proxy) : null;
      yield* Effect.gen(function* () {
        yield* browserCall(() =>
          target.setProxy(rules === null ? { mode: "system" } : { mode: "fixed_servers", proxyRules: rules }),
        );
        if (keepsConnections) return;
        yield* browserCall(() => target.closeAllConnections());
        yield* browserCall(() => target.clearAuthCache());
      }).pipe(Effect.onError(() => relay?.close ?? Effect.void));
      const signIn =
        relay ??
        (proxy?.kind !== "address" || proxy.username === null
          ? null
          : { host: proxy.host, port: proxy.port, username: proxy.username, password: proxy.password ?? "" });
      return { key, tabSession, proxy, signIn, relay } satisfies AppliedProxy;
    }).pipe(
      Effect.onError(() =>
        Effect.sync(() =>
          this.#appliedProxies.set(partition, {
            ...(previous ?? { proxy: null, signIn: null, relay: null }),
            key: "",
            tabSession,
          }),
        ),
      ),
    );
    this.#appliedProxies.set(partition, applied);
    for (const tab of this.#tabs.values()) if (this.#appliedProxy(tab) === applied) this.#setWebRtcPolicy(tab);
    if (previous?.relay) yield* previous.relay.close;
  }).bind(this);

  readonly #dropAppliedProxy = Effect.fn("BrowserHost.dropAppliedProxy")(function* (
    this: BrowserHost,
    partition: string,
  ) {
    yield* this.#proxyLock.withPermit(
      Effect.suspend(() => {
        const applied = this.#appliedProxies.get(partition);
        this.#appliedProxies.delete(partition);
        return applied?.relay?.close ?? Effect.void;
      }),
    );
  }).bind(this);

  readonly releaseProfileProxy = Effect.fn("BrowserHost.releaseProfileProxy")(function* (
    this: BrowserHost,
    profileId: string,
  ): Effect.fn.Return<void, BrowserOperationError> {
    const tabSession: BrowserTabSession = { kind: "profile", profileId };
    const partition = browserTabPartition(tabSession);
    yield* this.#proxyLock.withPermit(
      Effect.gen({ self: this }, function* () {
        const applied = this.#appliedProxies.get(partition);
        if (applied === undefined || this.tabIdsInSession(tabSession).length > 0) return;
        const proxy = yield* browserSync(() => this.#sessionProxy(tabSession));
        if (applied.key === JSON.stringify(proxy)) return;
        this.#appliedProxies.delete(partition);
        if (applied.relay) yield* applied.relay.close;
      }),
    );
  }).bind(this);

  #appliedProxy(tab: Pick<BrowserHostTab, "privateSession" | "tabSession">): AppliedProxy | undefined {
    if (tab.privateSession) return undefined;
    return this.#appliedProxies.get(tab.tabSession ? browserTabPartition(tab.tabSession) : SHARED_BROWSER_PARTITION);
  }

  #tabProxySignIn(tab: BrowserHostTab): AppliedProxy["signIn"] {
    return this.#appliedProxy(tab)?.signIn ?? null;
  }

  #tabProxy(tab: BrowserHostTab): BrowserProxyConnection | null {
    return this.#appliedProxy(tab)?.proxy ?? null;
  }

  #tabRelay(tab: BrowserHostTab): BrowserProxyRelay | null {
    return this.#appliedProxy(tab)?.relay ?? null;
  }

  #proxyReadsHttpSignIn(tab: BrowserHostTab, url: URL): boolean {
    const proxy = this.#tabProxy(tab);
    return url.protocol === "http:" && proxy !== null && !sentThroughEveryProfileComputer(proxy);
  }

  #setWebRtcPolicy(tab: BrowserHostTab): void {
    if (tab.contents.isDestroyed()) return;
    tab.contents.setWebRTCIPHandlingPolicy(this.#tabProxy(tab) ? "disable_non_proxied_udp" : "default");
  }

  #tabProxyFailure(tab: BrowserHostTab, error: BrowserProxyFailure): RelayExitFailure {
    if (this.#proxySignInRefused.has(tab)) return "signIn";
    return this.#tabRelay(tab)?.exitFailure() ?? error;
  }

  #noteProxyLoad(tab: BrowserHostTab, failure: BrowserProxyFailure | null): void {
    const proxy = this.#tabProxy(tab);
    if (proxy === null || sentThroughEveryProfileComputer(proxy)) return;
    if ((this.#proxyFailures.get(proxy.proxyId)?.failure ?? null) === failure) return;
    if (failure === null) this.#proxyFailures.delete(proxy.proxyId);
    else
      this.#proxyFailures.set(proxy.proxyId, {
        failure,
        memberId: proxy.kind === "computer" ? proxy.memberId : null,
      });
    this.#onProxyStatusChanged();
  }

  readonly #loadFailure = Effect.fn("BrowserHost.loadFailure")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
    failure: BrowserOperationError,
    url: string,
  ) {
    const proxyFailure = this.#proxyLoadFailure(tab, failure, url);
    if (proxyFailure !== failure || chromiumErrorCode(String(failure.cause)) !== EMPTY_RESPONSE_ERROR_CODE)
      return proxyFailure;
    const route = yield* Effect.tryPromise(() => this.#tabSession(tab).resolveProxy(url)).pipe(
      Effect.orElseSucceed(() => "DIRECT"),
    );
    if (!PROXY_ROUTE.test(route.trim()) || sentThroughEveryProfileComputer(this.#tabProxy(tab))) return failure;
    return browserFailure(
      new Error(
        sourceText(
          this.#tabProxy(tab) === null
            ? "error.backend.browserSystemProxyOrSiteClosed"
            : "error.backend.browserProfileProxyOrSiteClosed",
        ),
      ),
    );
  }).bind(this);

  #proxyLoadFailure(tab: BrowserHostTab, failure: BrowserOperationError, url: string): BrowserOperationError {
    const proxy = this.#tabProxy(tab);
    const proxyError = proxyErrorInText(String(failure.cause));
    if (proxyError === undefined) return failure;
    if (proxy === null)
      return this.#usesComputerProxySettings(tab)
        ? browserFailure(new Error(sourceText("error.backend.browserSystemProxyFailed")))
        : failure;
    if (sentThroughEveryProfileComputer(proxy))
      return browserFailure(
        new Error(
          this.#siteRefusal(tab, url) === "lookup" ? "ERR_NAME_NOT_RESOLVED (-105)" : "ERR_CONNECTION_FAILED (-104)",
        ),
      );
    if (proxy.kind === "computer")
      return browserFailure(new Error(this.#computerFailureText(tab, proxy.memberId, url)));
    const reason = this.#proxyFailures.get(proxy.proxyId)?.failure ?? this.#tabProxyFailure(tab, proxyError);
    return browserFailure(
      new Error(
        reason === "signIn"
          ? sourceText("error.backend.browserProxySignInRefused", { name: proxy.host })
          : sourceText("error.backend.browserProxyUnreachable", { name: proxy.host }),
      ),
    );
  }

  #usesComputerProxySettings(tab: BrowserHostTab): boolean {
    return tab.tabSession?.kind !== "profile" || this.#appliedProxies.has(browserTabPartition(tab.tabSession));
  }

  #notePagePartProxyFailure(tab: BrowserHostTab, url: string, error: string): void {
    const noted = this.#pagePartProxyNotes.get(tab);
    const current = { document: tab.documents, clears: tab.diagnostics.clears };
    const errorsSinceNote =
      noted?.document === current.document && noted.clears === current.clears
        ? noted.errorsSinceNote + 1
        : PAGE_PART_PROXY_NOTE_INTERVAL;
    if (errorsSinceNote < PAGE_PART_PROXY_NOTE_INTERVAL) {
      this.#pagePartProxyNotes.set(tab, { ...current, errorsSinceNote });
      return;
    }
    if (!this.#proxyDoesNotAnswer(tab, error)) return;
    const note = this.#pagePartProxyNote(tab);
    if (note === null) return;
    this.#pagePartProxyNotes.set(tab, { ...current, errorsSinceNote: 0 });
    tab.diagnostics.add({ kind: "network", level: "error", message: `${note} (${error})`, ...diagnosticUrlField(url) });
  }

  #proxyDoesNotAnswer(tab: BrowserHostTab, error: string): boolean {
    const proxy = this.#tabProxy(tab);
    if (sentThroughEveryProfileComputer(proxy)) return false;
    if (proxy?.kind === "computer") return !this.#computerOnline(proxy.memberId);
    const relay = this.#tabRelay(tab);
    return relay === null ? error === PROXY_NOT_REACHED_ERROR : !relay.proxyReached();
  }

  #pagePartProxyNote(tab: BrowserHostTab): string | null {
    const proxy = this.#tabProxy(tab);
    if (proxy === null) return this.#usesComputerProxySettings(tab) ? PAGE_PART_SYSTEM_PROXY_NOTE : null;
    return proxy.kind === "address" ? pagePartProfileProxyNote(proxy.host) : PAGE_PART_COMPUTER_PROXY_NOTE;
  }

  #computerFailureText(tab: BrowserHostTab, memberId: string, url: string): string {
    const relay = this.#tabRelay(tab);
    if (relay?.exitFailure() === "address") return sourceText("error.backend.browserProxyComputerLocalAddress");
    const siteRefusal = this.#siteRefusal(tab, url);
    if (siteRefusal === "lookup") return sourceText("error.backend.browserProxyComputerSiteNotFound");
    if (siteRefusal === "connect") return sourceText("error.backend.browserProxyComputerSiteNoAnswer");
    if (this.#computerOnline(memberId)) return sourceText("error.backend.browserProxyComputerUnreachable");
    const name = this.#computerName(memberId);
    return name === null
      ? sourceText("error.backend.browserProxyComputerOffline")
      : sourceText("error.backend.browserProxyMemberComputerOffline", { name });
  }

  #siteRefusal(tab: BrowserHostTab, url: string): RelaySiteRefusal | null {
    const relay = this.#tabRelay(tab);
    if (relay === null) return null;
    try {
      return relay.siteRefusal(new URL(url).hostname);
    } catch {
      return null;
    }
  }

  proxyFailure(proxyId: string): BrowserProxyFailure | null {
    return this.#proxyFailures.get(proxyId)?.failure ?? null;
  }

  forgetProxyFailure(proxyId: string): void {
    this.#proxyFailures.delete(proxyId);
  }

  forgetComputerFailures(memberId: string): void {
    for (const [proxyId, failure] of this.#proxyFailures)
      if (failure.memberId === memberId) this.#proxyFailures.delete(proxyId);
  }

  #persistentSessions(): Session[] {
    return [this.#session, ...this.#tabSessions.values()];
  }

  #tabSession(tab: Pick<BrowserHostTab, "privateSession" | "tabSession">): Session {
    return tab.privateSession ?? (tab.tabSession ? this.#persistentTabSession(tab.tabSession) : this.#session);
  }

  #persistentTabSession(tabSession: BrowserTabSession): Session {
    const partition = browserTabPartition(tabSession);
    const existing = this.#tabSessions.get(partition);
    if (existing) return existing;
    const target = session.fromPartition(`persist:${partition}`, { cache: true });
    this.#configureSession(target, true);
    this.#tabSessions.set(partition, target);
    this.#restoreScriptedCaches(target, this.#savedScriptedSites.get(partition) ?? []);
    this.#savedScriptedSites.delete(partition);
    return target;
  }

  #createTab(
    id: string,
    requestedUrl: string,
    ownerThreadId: string | null,
    ownerAgentId: string | null,
    environment: BrowserTabEnvironment = defaultBrowserEnvironment(),
    popupOptions?: BrowserWindowConstructorOptions,
    privateSession?: Session,
    tabSession?: BrowserTabSession,
  ): BrowserHostTab {
    if (this.#destroying) throw new Error("BrowserHost is shutting down.");
    const processLimitHits = this.#processLimit?.limitHits() ?? null;
    const view = this.#createView(
      popupOptions,
      this.#tabSession({
        ...(privateSession ? { privateSession } : {}),
        ...(tabSession ? { tabSession } : {}),
      }),
    );
    this.#mountView(view);
    const diagnostics = new BrowserDiagnostics();
    const queue = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(queue, Exit.void);
    return {
      id,
      view,
      contents: view.webContents,
      popup: popupOptions !== undefined,
      processLimitHits,
      ...(privateSession ? { privateSession } : {}),
      ...(tabSession ? { tabSession } : {}),
      requestedUrl,
      ownerThreadId,
      ownerAgentId,
      revision: 0,
      queue,
      scope: Scope.makeUnsafe(),
      pendingOperations: 0,
      focusOnVisible: false,
      environment,
      engine: new BrowserCdpEngine(view.webContents, undefined, this.#pageRequests),
      diagnostics,
      recording: false,
      captureGeneration: 0,
      loadGeneration: 0,
      documents: 0,
      viewInvalidations: new Set(),
      viewContextMenu: null,
      lastUsedAt: Date.now(),
    };
  }

  #createView(popupOptions: BrowserWindowConstructorOptions | undefined, tabSession: Session): WebContentsView {
    const view = new WebContentsView({
      ...(popupOptions?.webContents ? { webContents: popupOptions.webContents } : {}),
      webPreferences: {
        ...popupOptions?.webPreferences,

        session: tabSession,
        ...this.#webPreferences,
      },
    });
    view.webContents.setAudioMuted(true);
    view.setBackgroundColor("#0b0b0b");
    allowPinchZoom(view.webContents);
    return view;
  }

  #registerServiceWorkerPreload(target: Session): void {
    const filePath = this.#serviceWorkerPreload;
    if (filePath === undefined) return;
    const registered = target
      .getPreloadScripts()
      .some((script) => script.type === "service-worker" && script.filePath === filePath);
    if (!registered) target.registerPreloadScript({ type: "service-worker", filePath });
  }

  #configureSession(target: Session, keepSessionCookies: boolean): void {
    this.#registerServiceWorkerPreload(target);
    this.#followServiceWorkers(target);
    app.userAgentFallback = sessionBrowserUserAgent(app.userAgentFallback);
    target.setUserAgent(sessionBrowserUserAgent(target.getUserAgent()), preferredBrowserLanguageCodes());
    const hintRequests = new BrowserHintRequests();
    target.webRequest.onBeforeSendHeaders((details, callback) => {
      const sender = [...this.#tabs.values()].find((tab) => tab.contents.id === details.webContentsId);
      const agentSends = Boolean(
        sender?.activeToolTurns?.size && this.#agentRunsTab(sender) && ownSiteRequest(sender, details.url),
      );
      this.#pageRequests.started(details, agentSends);
      const contents = details.webContents;
      const pageUrl =
        details.resourceType === "mainFrame"
          ? details.url
          : contents && !contents.isDestroyed()
            ? contents.getURL()
            : "";
      callback({
        requestHeaders: browserRequestHeaders(
          details.url,
          details.requestHeaders,
          hintRequests.requested(details.url, pageUrl),
        ),
      });
    });
    target.webRequest.onHeadersReceived((details, callback) => {
      if (details.resourceType === "mainFrame") hintRequests.note(details.url, details.responseHeaders);
      const responseHeaders = keepSessionCookies ? headersKeepingSessionCookies(details.responseHeaders) : null;
      this.#answerWhenSiteCleared(target, details, () => callback(responseHeaders ? { responseHeaders } : {}));
    });
    target.webRequest.onCompleted((details) => {
      const sent = this.#pageRequests.body(details);
      this.#pageRequestEnded(details);
      const tab = [...this.#tabs.values()].find((candidate) => candidate.contents.id === details.webContentsId);
      if (tab && sent && confirmsSave(details) && this.#agentRunsTab(tab) && ownSiteRequest(tab, details.url))
        releaseSentText(tab.contents, sent);
      if (tab && details.resourceType === "mainFrame")
        this.#noteProxyLoad(tab, details.statusCode === 407 ? "signIn" : null);
      if (!tab || tab.secret || tab.keptSecrets) return;
      tab.diagnostics.add({
        kind: "network",
        level: details.statusCode >= 400 ? "error" : "info",
        message: `${details.method} ${details.statusCode}`,
        ...diagnosticUrlField(details.url),
        method: details.method,
        status: details.statusCode,
      });
      if (details.statusCode >= 400) this.#emitPageChange();
    });
    target.webRequest.onErrorOccurred((details) => {
      this.#pageRequestEnded(details);
      const tab = [...this.#tabs.values()].find((candidate) => candidate.contents.id === details.webContentsId);
      const proxyError = PROXY_ERRORS.get(details.error);
      if (tab && details.resourceType === "mainFrame" && proxyError !== undefined) {
        const failure = this.#siteRefusal(tab, details.url) === null ? this.#tabProxyFailure(tab, proxyError) : null;
        this.#noteProxyLoad(tab, failure === "address" ? null : failure);
      }
      if (!tab || tab.secret || tab.keptSecrets) return;
      const cancelled = details.error === "net::ERR_ABORTED" && details.resourceType !== "mainFrame";
      tab.diagnostics.add({
        kind: "network",
        level: cancelled ? "info" : "error",
        message: `${details.method} ${details.error}`,
        ...diagnosticUrlField(details.url),
        method: details.method,
      });
      if (proxyError !== undefined && details.resourceType !== "mainFrame")
        this.#notePagePartProxyFailure(tab, details.url, details.error);
      if (!cancelled) this.#emitPageChange();
    });
    target.setPermissionRequestHandler((webContents, permission, callback, details) => {
      if (permission === "geolocation") {
        this.#askLocation(webContents, callback);
        return;
      }
      if (permission === "openExternal" && "externalURL" in details && details.externalURL) {
        const tab = [...this.#tabs.values()].find((candidate) => candidate.contents === webContents);
        if (tab) this.#noteAppLink(tab, details.externalURL);
      }
      callback(
        isAllowedBrowserPermission(permission) || this.#recorder.allowsTabCapture(webContents, permission, details),
      );
    });
    target.setPermissionCheckHandler((webContents, permission) =>
      permission === "geolocation" ? this.#locationAllowed(webContents) : isAllowedBrowserPermission(permission),
    );
    target.on("will-download", (event, item, contents) => {
      const tab = [...this.#tabs.values()].find((candidate) => candidate.contents === contents);
      const startedProtected = Boolean(tab?.secret || tab?.keptSecrets);
      const diagnose = (kind: "load" | "network", level: "error" | "info", message: string) => {
        if (!tab || startedProtected || tab.secret || tab.keptSecrets) return;
        tab.diagnostics.add({ kind, level, message, ...diagnosticUrlField(item.getURL()) });
      };
      let note: BrowserDownloadNote | undefined;
      const noteDownload = (text: string) => {
        if (!tab) return;
        const scrubbed = redactText(tab.engine.scrubText(`Browser download in tab ${tab.id}: ${text}`));
        if (note && this.#downloadNotes.includes(note)) {
          note.text = scrubbed;
          return;
        }
        const { id, ownerThreadId, ownerAgentId, sharedThreadIds } = tab;
        const added: BrowserDownloadNote = {
          tab: { id, ownerThreadId, ownerAgentId, ...(sharedThreadIds ? { sharedThreadIds } : {}) },
          threadId: tab.lastToolChat?.threadId ?? ownerThreadId,
          text: scrubbed,
        };
        note = added;
        this.#downloadNotes = [...this.#downloadNotes, added].slice(-MAX_DOWNLOAD_NOTES);
      };
      const stopped = (message: string) => {
        if (!tab) return;
        diagnose("network", "error", message);
        noteDownload(message);
        this.#emitChanged();
      };
      if (this.#activeDownloads >= MAX_ACTIVE_DOWNLOADS) {
        event.preventDefault();
        stopped(
          `Download refused: ${MAX_ACTIVE_DOWNLOADS} downloads are already in progress. No file was saved. Try again when one is done.`,
        );
        return;
      }
      if (item.getTotalBytes() > MAX_DOWNLOAD_BYTES) {
        event.preventDefault();
        stopped(DOWNLOAD_TOO_LARGE);
        return;
      }
      const suggestedName = item.getFilename();
      const safeName = tab?.engine.fileNameHoldsSecret(suggestedName)
        ? neutralDownloadName(suggestedName, (name) => tab.engine.fileNameHoldsSecret(name))
        : downloadFileName(suggestedName);
      const downloadPath = uniqueDownloadPath(
        this.#downloadsRoot,
        safeName || `download-${Date.now()}`,
        this.#reservedDownloadPaths,
      );
      this.#reservedDownloadPaths.add(downloadPath);
      item.setSavePath(downloadPath);
      this.#activeDownloads += 1;
      noteDownload(`started. The file saves at ${downloadPath}. A later browser tool result says when it is complete.`);
      let stallBytes = item.getReceivedBytes();
      let lastProgressAt = Date.now();
      let stallTimer: NodeJS.Timeout | undefined;
      const stopStallTimer = () => {
        if (!stallTimer) return;
        clearTimeout(stallTimer);
        this.#downloadStallTimers.delete(stallTimer);
        stallTimer = undefined;
      };
      const noteProgress = () => {
        const received = item.getReceivedBytes();
        if (received <= stallBytes) return;
        stallBytes = received;
        lastProgressAt = Date.now();
      };
      const checkStall = () => {
        stopStallTimer();
        if (this.#destroying) return;
        noteProgress();
        const remainingMs = lastProgressAt + this.#downloadStallMs - Date.now();
        if (remainingMs > 0) {
          watchStall(remainingMs);
          return;
        }
        logger.warn("Browser download stopped after it received no data", { stallMs: this.#downloadStallMs });
        item.cancel();
        stopped(DOWNLOAD_STALLED);
      };
      const watchStall = (delayMs: number) => {
        stallTimer = setTimeout(checkStall, delayMs);
        stallTimer.unref();
        this.#downloadStallTimers.add(stallTimer);
      };
      watchStall(this.#downloadStallMs);
      item.on("updated", () => {
        noteProgress();
        if (item.getState() !== "progressing" || item.getReceivedBytes() <= MAX_DOWNLOAD_BYTES) return;
        logger.warn("Browser download stopped at the size limit", { limitBytes: MAX_DOWNLOAD_BYTES });
        item.cancel();
        stopped(DOWNLOAD_TOO_LARGE);
      });
      item.once("done", (_doneEvent, state) => {
        stopStallTimer();
        this.#activeDownloads -= 1;
        this.#reservedDownloadPaths.delete(downloadPath);
        if (state === "interrupted") stopped("Download failed before the file was complete. Try again.");
        if (state !== "completed") return;
        const message = `Download complete: saved at ${downloadPath} (${item.getReceivedBytes()} bytes)`;
        diagnose("load", "info", message);
        noteDownload(`${message}.`);
      });
    });
  }

  #agentRunsTab(tab: BrowserHostTab, duringSecureSubmit = false): boolean {
    return (
      (tab.ownerThreadId !== null || tab.ownerAgentId !== null) &&
      (duringSecureSubmit ? tab.secret?.running === true : !tab.secret) &&
      !this.#takeoverTabIds.has(tab.id) &&
      !this.#userControlTabIds.has(tab.id)
    );
  }

  #pageRequestEnded(details: PageRequestDetails): void {
    this.#pageRequests.ended(details);
    for (const tab of this.#tabs.values()) {
      const held = tab.httpSignIn?.held;
      if (held?.requests.delete(details.id) && held.requests.size === 0) this.#endHeldSignIn(tab);
      const answered = tab.httpSignInAnswered;
      if (answered?.requests.delete(details.id) && answered.requests.size === 0) this.#heldSignInDone(tab);
    }
  }

  #endHeldSignIn(tab: BrowserHostTab): void {
    if (!tab.httpSignIn?.held) return;
    settleHeldSignIn(tab, null);
    this.#emitChanged();
  }

  #heldSignInDone(tab: BrowserHostTab): void {
    if (tab.httpSignInAnswered) Deferred.doneUnsafe(tab.httpSignInAnswered.done, Exit.void);
    tab.httpSignInAnswered = undefined;
  }

  #holdSignIn(
    tab: BrowserHostTab,
    url: URL,
    realm: string,
    refused: boolean,
    event: ElectronEvent,
    answer: (username?: string, password?: string) => void,
  ): void {
    const { origin } = url;
    const open = tab.httpSignIn;
    if (
      tab.closing ||
      tab.httpSignInQuietOrigin === origin ||
      origin !== webPageOrigin(tab.contents.getURL()) ||
      !isHttpSignInOrigin(url) ||
      this.#proxyReadsHttpSignIn(tab, url) ||
      (open && (!open.held || open.origin !== origin || open.realm !== realm)) ||
      (open?.held && open.held.requests.size >= MAX_HELD_SIGN_IN_REQUESTS)
    )
      return;
    const request = this.#pageRequests.backgroundRequest(
      tab.contents.id,
      withoutFragment(url.href),
      open?.held?.requests,
    );
    if (request === null) return;
    event.preventDefault();
    if (open?.held) {
      open.held.requests.add(request);
      open.held.answers.push(answer);
      if (!refused || open.refused) return;
      open.refused = true;
      this.#emitChanged();
      return;
    }
    const deadline = setTimeout(() => this.#endHeldSignIn(tab), HELD_SIGN_IN_TIMEOUT_MS);
    deadline.unref();
    tab.httpSignIn = { origin, realm, refused, held: { requests: new Set([request]), answers: [answer], deadline } };
    this.#heldSignInDone(tab);
    this.#emitChanged();
  }

  #siteSignIn(
    tab: BrowserHostTab,
    details: AuthenticationResponseDetails,
    authInfo: AuthInfo,
    event: ElectronEvent,
    callback: (username?: string, password?: string) => void,
  ): void {
    const scheme = authInfo.scheme.toLowerCase();
    const url = URL.canParse(details.url) ? new URL(details.url) : null;
    if ((scheme !== "basic" && scheme !== "digest") || url === null) return;
    if (!details.isRequestForNavigation) {
      this.#holdSignIn(tab, url, authInfo.realm, !details.firstAuthAttempt, event, callback);
      return;
    }
    if (details.url !== tab.mainFrameRequestUrl || tab.secret) return;
    if (!isHttpSignInOrigin(url) || this.#proxyReadsHttpSignIn(tab, url)) {
      if (url.protocol === "http:") tab.insecureHttpSignIn = true;
      return;
    }
    const answer = tab.httpSignInAnswer;
    delete tab.httpSignInAnswer;
    if (answer && answer.origin === url.origin && answer.realm === authInfo.realm) {
      event.preventDefault();
      callback(answer.username, answer.password);
      return;
    }
    settleHeldSignIn(tab, null);
    tab.httpSignIn = { origin: url.origin, realm: authInfo.realm, refused: !details.firstAuthAttempt };
    this.#emitChanged();
  }

  #bindTabEvents(tab: BrowserHostTab): void {
    const contents = tab.contents;
    const changed = () => this.#emitChanged();
    tab.engine.acceptPageAlerts((message) => {
      if (tab.closing) return false;
      if (tab.secret && this.#agentRunsTab(tab, true)) {
        keepSubmitAlert(tab.secret.pageAlerts, message);
        return true;
      }
      if (!this.#agentRunsTab(tab)) return false;
      tab.diagnostics.add({ kind: "console", level: "warning", message: `${PAGE_ALERT_ACCEPTED}${message}` });
      return true;
    });
    if (this.#tabProxy(tab)) this.#setWebRtcPolicy(tab);
    let proxySignIns = 0;
    let answeredSignIn: AppliedProxy["signIn"] = null;
    contents.on("login", (event, details, authInfo, callback) => {
      if (!authInfo.isProxy) {
        this.#siteSignIn(tab, details, authInfo, event, callback);
        return;
      }
      event.preventDefault();
      const signIn = this.#tabProxySignIn(tab);
      if (signIn !== answeredSignIn) proxySignIns = 0;
      answeredSignIn = signIn;
      if (
        signIn === null ||
        proxySignIns >= PROXY_SIGN_IN_ANSWERS ||
        authInfo.host.replace(/^\[|\]$/gu, "") !== signIn.host.replace(/^\[|\]$/gu, "") ||
        authInfo.port !== signIn.port
      ) {
        this.#proxySignInRefused.add(tab);
        callback();
        return;
      }
      proxySignIns += 1;
      callback(signIn.username, signIn.password);
    });
    contents.on("did-navigate", () => {
      if (this.#launchProcessLimit?.runningPids.has(contents.getOSProcessId()) === false)
        this.#launchProcessLimit = null;
      proxySignIns = 0;
      this.#proxySignInRefused.delete(tab);
      delete tab.httpSignInAnswer;
    });
    contents.on("did-start-navigation", (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      tab.mainFrameRequestUrl = withoutFragment(details.url);
      delete tab.insecureHttpSignIn;
      delete tab.httpSignInQuietOrigin;
      if (!tab.httpSignIn) return;
      settleHeldSignIn(tab, null);
      delete tab.httpSignIn;
      changed();
    });
    contents.on("did-redirect-navigation", (details) => {
      if (details.isMainFrame) tab.mainFrameRequestUrl = withoutFragment(details.url);
    });
    contents.on("close", () => {
      if (tab.contents !== contents) return;
      if (!tab.closing && !this.#destroying && this.#tabs.get(tab.id) === tab) this.#noteClosedTab(tab, "page");
      tab.closing = true;
      tab.focusedAtPageClose = contents.isFocused();
    });
    contents.once("destroyed", () => {
      if (tab.contents !== contents) return;
      setImmediate(() => {
        void runCauseEffect(this.close(tab.id)).catch((error) =>
          logger.warn("Unable to clean up browser tab", { error: toLogValue(error) }),
        );
      });
    });
    let documentGeneration = 0;
    contents.on("did-frame-navigate", (_event, url, _code, _status, isMainFrame, processId, routingId) => {
      if (!isMainFrame && tab.contents === contents) this.#notePageLoaded(tab, urlOrigin(url));
      if (!isMainFrame && tab.contents === contents && tab.filledCard) {
        const origin = webFrameMain.fromId(processId, routingId)?.origin ?? urlOrigin(url);
        if (origin && tab.engine.masksCardIn(origin)) void runCauseEffect(this.#coverFilledCard(tab));
      }
      const generation = ++documentGeneration;
      this.#thawSameOrigin(tab);
      if (!tab.engine.hasUploadDocuments()) {
        if (this.#tabs.get(tab.id) !== tab) return;
        for (const listener of this.#documentListeners) listener(tab.id, new Set());
        return;
      }
      if (this.#tabs.get(tab.id) !== tab) return;
      void runCauseEffect(
        this.#enqueue(tab.id, (queuedTab, keepQueueBlocked) =>
          boundEngineOperation(
            queuedTab,
            queuedTab.engine.documentIds(),
            DOCUMENT_ENUMERATION_TIMEOUT_MS,
            "Browser document enumeration timed out.",
            keepQueueBlocked,
          ),
        ),
      )
        .then((documentIds) => {
          if (generation !== documentGeneration || this.#tabs.get(tab.id) !== tab) return;
          for (const listener of this.#documentListeners) listener(tab.id, documentIds);
        })
        .catch((error) => {
          if (isTimeoutError(error)) return;
          if (!isMainFrame || generation !== documentGeneration || this.#tabs.get(tab.id) !== tab) return;
          for (const listener of this.#documentListeners) listener(tab.id, new Set());
        });
    });
    contents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown") {
        this.#noteTakeoverInput(tab);
        this.#allowNextAppLinkNote(tab.id);
      }
      if (this.#window && this.#mountedViews.get(tab.view) === this.#window && this.#quitShortcut(input)) {
        event.preventDefault();
        return;
      }
      if (isToggleDevToolsShortcut(input)) {
        event.preventDefault();
        if (this.#window && !this.#window.isDestroyed()) this.#window.webContents.toggleDevTools();
        return;
      }
      if (isGlobalSearchShortcut(input)) {
        event.preventDefault();
        if (this.#window && !this.#window.isDestroyed()) {
          this.#window.webContents.focus();
          const modifiers: Array<"meta" | "control"> = [input.meta ? "meta" : "control"];
          this.#window.webContents.sendInputEvent({ type: "keyDown", keyCode: "K", modifiers });
          this.#window.webContents.sendInputEvent({ type: "keyUp", keyCode: "K", modifiers });
        }
        return;
      }
      if (isCollapseBrowserShortcut(input)) {
        this.#collapseOnEscape(tab);
        return;
      }
      const shortcutWindow = this.#shortcutWindow(tab.view);
      if (isBrowserViewShortcut(input, process.platform === "darwin") && shortcutWindow) {
        event.preventDefault();
        this.#forwardKeyToWindow(input, shortcutWindow);
        return;
      }
      if (!isCloseBrowserTabShortcut(input)) {
        if (input.type === "keyDown" && !MODIFIER_KEYS.has(input.key) && !tab.engine.takeSentKeyPress())
          this.#notePersonPress(tab);
        return;
      }
      event.preventDefault();
      setImmediate(() => void runCauseEffect(this.close(tab.id, "person")).catch(() => undefined));
    });
    contents.on("context-menu", (event, params) => {
      const items = browserContextMenuItems({
        selectionText: params.selectionText,
        isEditable: params.isEditable,
        linkURL: params.linkURL,
        srcURL: params.srcURL,
        mediaType: params.mediaType,
      });
      const viewMenu = tab.viewContextMenu;
      tab.viewContextMenu = null;
      if (viewMenu && Date.now() <= viewMenu.until) {
        event.preventDefault();
        if (!tab.secret) viewMenu.deliver(viewContextMenu(items, params.linkURL, params.srcURL));
        return;
      }
      if (items.length === 0) return;
      event.preventDefault();
      const window = this.#mountedViews.get(tab.view);
      if (!(window instanceof BrowserWindow) || window.isDestroyed()) return;
      const onPage = (act: (target: WebContents) => void) => () => {
        if (!contents.isDestroyed()) act(contents);
      };
      Menu.buildFromTemplate(
        items.map((item) => {
          if (item === "separator") return { type: "separator" } as const;
          if (item === "copy-link") return { label: "Copy Link", click: () => clipboard.writeText(params.linkURL) };
          if (item === "copy-image-address")
            return { label: "Copy Image Address", click: () => clipboard.writeText(params.srcURL) };
          if (item === "cut") return { label: "Cut", click: onPage((target) => target.cut()) };
          if (item === "copy") return { label: "Copy", click: onPage((target) => target.copy()) };
          if (item === "paste") return { label: "Paste", click: onPage((target) => target.paste()) };
          return { label: "Select All", click: onPage((target) => target.selectAll()) };
        }),
      ).popup({ window });
    });
    this.#bindUserBrowsing(tab);
    contents.on("did-start-loading", () => this.#emitPageChange());
    contents.on("dom-ready", () => {
      watchUserEdits(contents);
      if (this.#agentRunsTab(tab)) refuseCookieBanners(contents);
      if (this.#tabs.get(tab.id) === tab) this.#elementNotes.pageLoaded(tab);
    });
    contents.on("did-stop-loading", () => {
      if (tab.closing || tab.contents !== contents || contents.isDestroyed()) return;
      this.#emitPageChange();
      Effect.runFork(
        this.#syncViewBackground(tab).pipe(Effect.ignore, Effect.forkIn(tab.scope, { startImmediately: true })),
      );
    });
    contents.on("console-message", (event) => {
      if (this.#takeoverTabIds.has(tab.id) || this.#userControlTabIds.has(tab.id) || tab.secret || tab.secretDocument)
        return;
      const promptNote = pagePromptNote(event.message);
      const level = promptNote === null ? event.level : "error";
      tab.diagnostics.add({
        kind: "console",
        level,
        message: promptNote ?? event.message,
        ...diagnosticUrlField(event.sourceId),
      });
      if (level === "error") this.#emitPageChange();
    });
    contents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      if (tab.contents === contents) this.#releaseLeftDocument(tab);
      if (tab.pageStopped && !contents.isCrashed()) {
        delete tab.pageStopped;
        this.#emitChanged();
      }
      if (tab.secret || tab.keptSecrets) return;
      tab.diagnostics.add({
        kind: "load",
        level: "error",
        message: `${code}: ${description}`,
        ...diagnosticUrlField(url),
      });
      this.#emitChanged();
    });
    contents.on("page-title-updated", () => this.#emitPageChange());
    contents.on("render-process-gone", (_event, details) => {
      if (tab.closing || tab.contents !== contents || contents.isDestroyed() || details.reason === "clean-exit") return;
      if (tab.endingSilentPage) return;
      tab.crashes = (tab.crashes ?? 0) + 1;
      const launchFailed = details.reason === "launch-failed";
      const reachedLimit = this.#processLimit?.reachedLimit(tab.processLimitHits ?? null) ?? null;
      if (launchFailed && reachedLimit !== null)
        this.#launchProcessLimit = {
          limit: reachedLimit,
          runningPids: new Set(app.getAppMetrics().map((metric) => metric.pid)),
        };
      tab.crashProcessLimit = reachedLimit ?? (launchFailed ? (this.#launchProcessLimit?.limit ?? null) : null);
      if (tab.secret) return;
      const heldByPerson = this.#takeoverTabIds.has(tab.id) || this.#userControlTabIds.has(tab.id);
      const reload =
        (tab.ownerThreadId !== null || tab.ownerAgentId !== null) &&
        !tab.filledCard &&
        !tab.pendingRestore &&
        !heldByPerson;
      if (heldByPerson && !tab.filledCard && !tab.pendingRestore) tab.pageStopped = true;
      tab.diagnostics.add({
        kind: "load",
        level: "error",
        message: this.#crashText(tab, reload ? BROWSER_PAGE_CRASH_RELOADED : BROWSER_PAGE_CRASH_KEPT),
      });
      if (reload) tab.pendingRestore = reloadCrashedPage;
      this.#emitChanged();
    });
    let focusedBeforeCommit: WebContents | null = null;
    let focusPageAtCommit = false;
    const restoreFocusAfterCommit = () => {
      const previous = focusedBeforeCommit;
      focusedBeforeCommit = null;
      restoreFocusTakenByPage(previous, contents);
    };
    const focusPersonRequestedPage = () => {
      if (!focusPageAtCommit) return false;
      focusPageAtCommit = false;
      if (this.#activeTabId !== tab.id || contents.isDestroyed()) return true;
      if (!this.#viewShown(tab.view)) tab.focusOnVisible = true;
      else this.#focusTabInFocusedApp(tab);
      return true;
    };
    contents.on("did-start-navigation", (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      tab.networkReload = tab.networkReloadRequested === true;
      delete tab.networkReloadRequested;
      delete tab.workersDeletedFor;
      tab.processLimitHits = this.#processLimit?.limitHits() ?? null;
      focusPageAtCommit = tab.focusOnCommit === true;
      focusedBeforeCommit = focusPageAtCommit ? null : this.#focusedContentsOutsideTabs();
      tab.focusOnCommit = false;
    });
    contents.on("did-navigate", () => {
      if (!focusPersonRequestedPage()) restoreFocusAfterCommit();
    });
    contents.on("did-fail-load", (_event, code, _description, _url, isMainFrame) => {
      if (!isMainFrame || (code !== -3 && focusPersonRequestedPage())) return;
      if (contents.isFocused()) restoreFocusAfterCommit();
    });
    contents.on("did-navigate", (_event, url) => {
      if (tab.blankBeforeReload && url === "about:blank") return;
      if (this.#locations.navigated(tab.id, webPageOrigin(url)) && this.#sharedLocations.delete(tab.id))
        void runCauseEffect(tab.engine.setLocation(null)).catch(() => {});
      tab.documents += 1;
      delete tab.pageStopped;
      tab.appLink = undefined;
      if (tab.networkReload) this.#noteNetworkReload(tab, urlOrigin(url));
      else {
        this.#releaseScriptedDocument(tab);
        this.#notePageLoaded(tab, urlOrigin(url));
      }
      if (tab.secretDocument) {
        tab.secretDocument = false;
        tab.secretShown = false;
        tab.keptSecrets = undefined;
        contents.navigationHistory.clear();
      }
      tab.chargedCardFill = undefined;
      if (tab.filledCard) {
        tab.filledCard = false;
        tab.cardMask = undefined;
        tab.cardCover = (tab.cardCover ?? 0) + 1;
        contents.navigationHistory.clear();
      }
      if (tab.secret?.submitted) {
        tab.secret.replaced = true;
        if (!tab.secret.running) {
          contents.navigationHistory.clear();
          tab.secret = undefined;
          this.#syncAttachedView();
          tab.diagnostics.clearDiagnostics();
        }
      }
      if (this.#tabs.get(tab.id) !== tab) return;
      if (isPersistableBrowserUrl(url)) tab.requestedUrl = persistentBrowserUrl(url);
      this.#noteSiteVisit(tab, url);
      tab.revision += 1;
      if (tab.preview && !showsCurrentPage(tab, tab.preview)) tab.preview = undefined;
      changed();
      if (!tab.privateSession) this.#schedulePersist();
    });
    contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (this.#tabs.get(tab.id) !== tab) return;
      if (isMainFrame && isPersistableBrowserUrl(url) && !keptSecretIn(tab, url))
        tab.requestedUrl = persistentBrowserUrl(url);
      tab.revision += 1;
      if (tab.preview && !showsCurrentPage(tab, tab.preview)) tab.preview = undefined;
      if (isMainFrame) tab.chargedCardFill = undefined;
      if (isMainFrame) this.#elementNotes.pageChanged(tab);
      this.#emitPageChange();
      if (isMainFrame && !tab.privateSession) this.#schedulePersist();
    });
    contents.on("will-navigate", (event, url) => {
      if (isAllowedMainUrl(url)) return;
      event.preventDefault();
      this.#noteAppLink(tab, url);
    });
    contents.on("will-frame-navigate", (event) => {
      this.#blockKeptSecretNavigation(tab, event);
    });
    contents.on("will-redirect", (event) => {
      if (this.#blockKeptSecretNavigation(tab, event) || !event.isMainFrame) return;
      if (isAllowedMainUrl(event.url)) return;
      event.preventDefault();
      this.#noteAppLink(tab, event.url);
    });
    contents.setWindowOpenHandler(({ url, referrer, postBody, disposition }) => {
      if (this.#destroying || this.#tabs.get(tab.id) !== tab) return { action: "deny" };
      if (this.#noteAppLink(tab, url)) return { action: "deny" };
      const unsupported = !["foreground-tab", "background-tab", "new-window"].includes(disposition);
      const failure =
        tab.secret || keptSecretIn(tab, url)
          ? sourceText("error.backend.popupSecureInput")
          : unsupported
            ? sourceText("error.backend.popupUnsupportedType")
            : !isAllowedMainUrl(url)
              ? sourceText("error.backend.popupUnsupportedAddress")
              : !this.#hasOwnedTabCapacity(tab.ownerThreadId, tab.ownerAgentId)
                ? sourceText("error.backend.popupTabLimit")
                : this.#memoryLow()
                  ? this.#lowMemoryText()
                  : undefined;
      if (failure) {
        tab.popupFailure = { id: randomUUID(), message: failure };
        this.#emitChanged();
        return { action: "deny" };
      }
      let popup: BrowserHostTab | undefined;
      return {
        action: "allow",
        outlivesOpener: true,
        overrideBrowserWindowOptions: {
          webPreferences: { ...this.#webPreferences, session: this.#tabSession(tab) },
        },
        createWindow: (options) => {
          if (popup) return popup.contents;
          const previouslyFocused = this.#focusedContentsOutsideTabs();
          popup = this.#createTab(
            randomUUID(),
            url,
            tab.ownerThreadId,
            tab.ownerAgentId,
            structuredClone(tab.environment),
            options,
            tab.privateSession,
            tab.tabSession,
          );
          popup.contents.setBackgroundThrottling(false);
          if (tab.sharedThreadIds?.size) popup.sharedThreadIds = new Set(tab.sharedThreadIds);
          if (tab.openedByPerson) popup.openedByPerson = true;
          if (tab.kept) popup.kept = true;
          if (options.webContents?.opener) {
            popup.openerTabId = tab.id;
            popup.hasSharedBrowsingContext = true;
            tab.hasSharedBrowsingContext = true;
          }
          this.#tabs.set(popup.id, popup);
          this.#addTabOrder(popup.id);
          this.#bindTabEvents(popup);
          tab.popupFailure = undefined;
          popup.focusOnVisible = this.#tabHasFocus();
          const created = popup;
          const showCreated = () => {
            if (this.#tabs.get(created.id) !== created) return;
            if (this.#tabWatched(tab) || !this.#pageWatched()) this.#activeTabId = created.id;
            this.#syncAttachedView();
            this.#emitChanged();
            this.#schedulePersist();
          };
          const chromiumFocusCanRaiseWindow = !BrowserWindow.getFocusedWindow();
          if (chromiumFocusCanRaiseWindow) setImmediate(showCreated);
          else showCreated();
          setImmediate(() => restoreFocusTakenByPage(previouslyFocused, created.contents));
          void runCauseEffect(
            enqueueTabOperation(
              created,
              (current, keepQueueBlocked) =>
                boundEngineOperation(
                  current,
                  current.engine.setEnvironment(current.environment).pipe(
                    Effect.tapError(() =>
                      Effect.sync(() => {
                        if (current.closing) return;
                        current.environment = defaultBrowserEnvironment();
                        this.#emitChanged();
                        this.#schedulePersist();
                      }),
                    ),
                  ),
                  POPUP_ENVIRONMENT_TIMEOUT_MS,
                  "Browser environment change timed out.",
                  keepQueueBlocked,
                ),
              true,
            ),
          ).catch((error) => {
            logger.warn("Unable to apply popup environment", { error: toLogValue(error) });
          });
          if (!options.webContents) {
            void created.contents
              .loadURL(url, {
                httpReferrer: referrer,
                ...(postBody
                  ? {
                      postData: postBody.data,
                      extraHeaders: `content-type: ${postBody.contentType}${postBody.boundary ? `; boundary=${postBody.boundary}` : ""}`,
                    }
                  : {}),
              })
              .catch(() => {
                if (this.#tabs.get(tab.id) !== tab) return;
                tab.popupFailure = {
                  id: randomUUID(),
                  message: sourceText("error.backend.popupLoadFailed"),
                };
                this.#emitChanged();
              });
          }
          return created.contents;
        },
      };
    });
  }

  #shortcutWindow(view: WebContentsView): BrowserWindow | null {
    const mounted = this.#mountedViews.get(view);
    if (this.#window && mounted === this.#window) return this.#window;
    return this.#pictureInPictureShortcuts && this.#pictureInPictureWindow && mounted === this.#pictureInPictureWindow
      ? this.#pictureInPictureWindow
      : null;
  }

  #forwardKeyToWindow(input: Input, window: BrowserWindow | null = this.#window): void {
    if (!window || window.isDestroyed()) return;
    const keyCode = FORWARDED_KEY_CODES[input.key] ?? (input.key.length === 1 ? input.key.toUpperCase() : input.key);
    const modifiers: Array<"shift" | "control" | "alt" | "meta"> = [];
    if (input.shift) modifiers.push("shift");
    if (input.control) modifiers.push("control");
    if (input.alt) modifiers.push("alt");
    if (input.meta) modifiers.push("meta");
    window.webContents.focus();
    window.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
  }

  #collapseOnEscape(tab: BrowserHostTab): void {
    if (!this.#collapsesOnEscape(tab)) return;
    const frame = tab.contents.focusedFrame ?? tab.contents.mainFrame;
    if (!frame || frame.isDestroyed()) return;
    void frame
      .executeJavaScript(EDITABLE_FOCUS_SCRIPT, true)
      .then((editable) => {
        if (editable !== false) return;
        if (!this.#collapsesOnEscape(tab) || !this.#window || this.#window.isDestroyed()) return;
        this.#window.webContents.focus();
        this.#window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
        this.#window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
      })
      .catch(() => undefined);
  }

  #collapsesOnEscape(tab: BrowserHostTab): boolean {
    return this.#target === "main" && this.#visible && this.#activeTabId === tab.id && this.#attachedView === tab.view;
  }

  readonly #syncViewBackground = Effect.fn("BrowserHost.syncViewBackground")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
  ): Effect.fn.Return<void, BrowserOperationError> {
    yield* Effect.gen({ self: this }, function* () {
      const background = yield* browserCall(() =>
        tab.contents.executeJavaScript(
          `(() => {
          const transparent = "rgba(0, 0, 0, 0)";
          const body = document.body ? getComputedStyle(document.body).backgroundColor : transparent;
          if (body !== transparent) return body;
          const root = getComputedStyle(document.documentElement).backgroundColor;
          if (root !== transparent) return root;
          return location.href === "about:blank" ? "#0b0b0b" : "#ffffff";
        })()`,
          true,
        ),
      );
      if (isString(background)) tab.view.setBackgroundColor(background);
    }).pipe(Effect.catch(() => Effect.void));
  });

  #snapshotReader(params: DynamicToolCallParams, full = false): SnapshotDeliver {
    const reader = { threadId: params.threadId, turnId: params.turnId, full };
    return (snapshot) => {
      const tab = this.#tabs.get(snapshot.tabId);
      if (!tab) return fullSnapshotPayload(snapshot);
      const { payload, delivered } = deliverSnapshot(
        snapshot,
        tab.delivered,
        reader,
        tab.engine.referenceFloor,
        (ref) => tab.engine.isCurrentReference(ref),
      );
      tab.delivered = delivered;
      return payload;
    };
  }

  #snapshotResult(
    deliver: SnapshotDeliver,
    result: SnapshotReadResult,
    mode: BrowserImageMode,
    imageUrl: string | null,
  ): DynamicToolResult {
    if (!imageUrl) return snapshotTextResult(deliver, result.snapshot);
    result.snapshot.image = {
      included: true,
      reason: mode === "always" ? "requested" : result.imageReason,
      width: result.snapshot.viewport.width,
      height: result.snapshot.viewport.height,
    };
    return {
      success: true,
      contentItems: [
        { type: "inputText", text: snapshotJson(deliver, result.snapshot) },
        { type: "inputImage", imageUrl },
      ],
    };
  }

  #blockMainPinchZoom(blocked: boolean): void {
    if (this.#window && !this.#window.isDestroyed()) blockPinchZoom(this.#window.webContents, blocked);
  }

  #syncAgentPinchZoom(state: BrowserControlState): void {
    for (const tab of this.#tabs.values()) {
      if (!tab.contents.isDestroyed()) blockPinchZoom(tab.contents, drivenByAgent(state, tab));
    }
  }

  #followWindowSound(window: BrowserWindow): void {
    const syncTabSound = () => this.#syncTabSound();
    window.on("hide", syncTabSound);
    window.on("show", syncTabSound);
    window.on("minimize", syncTabSound);
    window.on("restore", syncTabSound);
    window.on("focus", syncTabSound);
  }

  #syncTabSound(): void {
    for (const { contents, view } of this.#tabs.values()) {
      if (contents.isDestroyed()) continue;
      const window = this.#mountedViews.get(view);
      const muted = !this.#viewShown(view) || !(window instanceof BrowserWindow) || !this.#windowSeen(window);
      if (contents.isAudioMuted() !== muted) contents.setAudioMuted(muted);
    }
  }

  #syncAttachedView(): void {
    this.#placeAttachedView();
    this.#syncTabSound();
  }

  #placeAttachedView(): void {
    this.#releasePressHoldsOutOfView();
    const tab = this.#activeTabId ? this.#tabs.get(this.#activeTabId) : null;
    const targetWindow = this.#target === "picture-in-picture" ? this.#pictureInPictureWindow : this.#window;
    if (
      !this.#visible ||
      !this.#bounds ||
      !tab ||
      tab.closing ||
      tab.contents.isDestroyed() ||
      (tab.secret?.submitted && !this.#takeoverTabIds.has(tab.id)) ||
      !targetWindow ||
      targetWindow.isDestroyed()
    ) {
      this.#hideAttachedView();
      this.#mainPageListener?.(null);
      this.#blockMainPinchZoom(false);
      return;
    }

    if (this.#attachedView !== tab.view) {
      this.#hideAttachedView();
      this.#mountView(tab.view, targetWindow);
      this.#attachedView = tab.view;
    } else {
      this.#mountView(tab.view, targetWindow);
    }
    tab.view.setBorderRadius(0);
    const zoomFactor = targetWindow.webContents.getZoomFactor();
    const bounds = validateBounds({
      x: this.#bounds.x * zoomFactor,
      y: this.#bounds.y * zoomFactor,
      width: this.#bounds.width * zoomFactor,
      height: this.#bounds.height * zoomFactor,
    });
    tab.view.setBounds(bounds);
    this.#unthrottle(tab);
    tab.view.setVisible(true);
    this.#attachedViewShown = true;
    this.#syncFrameHolds();
    this.#fitHeldPage();
    tab.contents.invalidate();
    this.#raisePictureInPictureOverlay();
    this.#mainPageListener?.(this.#target === "main" ? { tabId: tab.id, bounds, zoomFactor } : null);
    this.#blockMainPinchZoom(this.#target === "main");
    if (tab.focusOnVisible && !this.#inBackgroundWindow(tab.view)) {
      tab.focusOnVisible = false;
      tab.contents.focus();
    }
  }

  #hideAttachedView(): void {
    this.#attachedViewShown = false;
    this.#fitHeldPage();
    if (this.#attachedView) this.#hideView(this.#attachedView);
  }

  #fitHeldPage(): void {
    const tab = this.#shownHeldTab();
    const previous = this.#fittedTab;
    this.#fittedTab = tab;
    if (previous && previous !== tab) this.#fitPageTo(previous, null);
    if (tab) this.#fitPageTo(tab, tab.view.getBounds());
  }

  #fitPageTo(tab: BrowserHostTab, panel: Rectangle | null): void {
    if (tab.closing || !tab.engine.setUserPanel(panel)) return;
    void runCauseEffect(tab.engine.refreshEnvironment()).catch((error) => {
      if (!tab.closing) logger.warn("Unable to fit the browser page to its panel", { error: toLogValue(error) });
    });
  }

  #shownHeldTab(): BrowserHostTab | null {
    const tab = this.#activeTabId ? this.#tabs.get(this.#activeTabId) : undefined;
    if (!tab || tab.closing || tab.contents.isDestroyed()) return null;
    if (!this.#attachedViewShown || this.#attachedView !== tab.view) return null;
    return this.#personHolds(tab.id) || this.#popupOfHeldPage(tab) ? tab : null;
  }

  #popupOfHeldPage(tab: BrowserHostTab): boolean {
    return tab.openerTabId !== undefined && this.#personHolds(tab.openerTabId) && !tab.activeToolTurns?.size;
  }

  #personHolds(tabId: string): boolean {
    return this.#takeoverTabIds.has(tabId) || (this.#userControlTabIds.has(tabId) && !this.#pressHolds.has(tabId));
  }

  #hideView(view: WebContentsView): void {
    view.setVisible(SHOWS_VIEWS_IN_BACKGROUND && this.#inBackgroundWindow(view));
    this.#syncFrameHolds();
  }

  #syncFrameHolds(): void {
    const state = this.#controls.state();
    const now = Date.now();
    for (const tab of this.#tabs.values()) {
      const { contents } = tab;
      if (contents.isDestroyed()) {
        this.#frameHoldActive.delete(contents);
        continue;
      }
      const hasActiveWork = tab.pendingOperations > (tab.previewCapture ? 1 : 0);
      const recentlyUsed =
        (Boolean(tab.activeToolTurns?.size) || activelyDrivenByAgent(state, tab)) && (tab.frameHoldUntil ?? 0) > now;
      const used = hasActiveWork || recentlyUsed;
      const hold =
        used &&
        !tab.closing &&
        !tab.view.getVisible() &&
        !contents.getBackgroundThrottling() &&
        !tab.engine.hasActiveScreencast;
      if (!hold) {
        this.#frameHolds.delete(contents);
        this.#frameHoldActive.delete(contents);
      } else if (!this.#frameHolds.has(contents)) {
        this.#holdFrames(tab);
      }
    }
  }

  #holdFrames(tab: BrowserHostTab): void {
    const { contents, scope } = tab;
    const hold = Symbol("frame-hold");
    this.#frameHolds.set(contents, hold);
    this.#frameHoldActive.add(contents);
    const keepHolding = () => {
      if (
        contents.isDestroyed() ||
        this.#frameHolds.get(contents) !== hold ||
        tab.closing ||
        tab.view.getVisible() ||
        contents.getBackgroundThrottling() ||
        tab.engine.hasActiveScreencast
      ) {
        this.#frameHolds.delete(contents);
        this.#frameHoldActive.delete(contents);
        return false;
      }
      const hasActiveWork = tab.pendingOperations > (tab.previewCapture ? 1 : 0);
      const active =
        hasActiveWork ||
        ((Boolean(tab.activeToolTurns?.size) || activelyDrivenByAgent(this.#controls.state(), tab)) &&
          (tab.frameHoldUntil ?? 0) > Date.now());
      if (active) return true;
      this.#frameHolds.delete(contents);
      this.#frameHoldActive.delete(contents);
      return false;
    };
    const pauseMs = () => {
      const base =
        tab.pendingOperations > (tab.previewCapture ? 1 : 0) ? HELD_FRAME_PAUSE_MS : IDLE_HELD_FRAME_PAUSE_MS;
      return Math.min(MAX_HELD_FRAME_PAUSE_MS, base * Math.max(1, this.#frameHoldActive.size));
    };
    Effect.runFork(
      Effect.suspend(() => Effect.sleep(pauseMs())).pipe(
        Effect.andThen(
          Effect.suspend(() =>
            keepHolding()
              ? this.#frameHoldLimit.withPermits(1)(
                  Effect.tryPromise(() => contents.capturePage(ONE_PIXEL)).pipe(Effect.ignore),
                )
              : Effect.void,
          ),
        ),
        Effect.repeat({ while: keepHolding }),
        Effect.ensuring(
          Effect.sync(() => {
            if (this.#frameHolds.get(contents) === hold) {
              this.#frameHolds.delete(contents);
              this.#frameHoldActive.delete(contents);
            }
          }),
        ),
        Effect.forkIn(scope, { startImmediately: true }),
      ),
    );
  }

  #viewShown(view: WebContentsView): boolean {
    if (this.#callWindows.has(view)) return false;
    return SHOWS_VIEWS_IN_BACKGROUND ? view === this.#attachedView && this.#attachedViewShown : view.getVisible();
  }

  #viewSeen(view: WebContentsView): boolean {
    if (!this.#viewShown(view)) return false;
    const owner = this.#mountedViews.get(view);
    if (!owner || owner === this.#backgroundWindow) return false;
    return owner !== this.#window || (this.#window !== null && this.#windowSeen(this.#window));
  }

  #windowSeen(window: BrowserWindow): boolean {
    if (process.platform === "darwin" && app.isHidden()) return false;
    return !window.isDestroyed() && window.isVisible() && !window.isMinimized();
  }

  #raisePictureInPictureOverlay(): void {
    const overlay = this.#pictureInPictureOverlayView;
    const window = this.#pictureInPictureWindow;
    if (this.#target !== "picture-in-picture" || !overlay || !window || window.isDestroyed()) return;
    window.contentView.removeChildView(overlay);
    window.contentView.addChildView(overlay);
  }

  #focusTabInFocusedApp(tab: BrowserHostTab): void {
    if (BrowserWindow.getFocusedWindow()) this.#focusTab(tab);
  }

  #focusTab(tab: BrowserHostTab): void {
    if (
      this.#tabs.get(tab.id) !== tab ||
      this.#activeTabId !== tab.id ||
      !this.#viewShown(tab.view) ||
      tab.contents.isDestroyed()
    ) {
      return;
    }
    if (this.#inBackgroundWindow(tab.view)) {
      tab.focusOnVisible = true;
      return;
    }
    tab.contents.focus();
  }

  #mountView(view: WebContentsView, window: BrowserWindow | null = this.#window): void {
    if (this.#callWindows.has(view)) this.#unmountView(view);
    if (window === null) {
      const background = this.#ensureHeadlessBackgroundWindow();
      const currentOwner = this.#mountedViews.get(view);
      if (currentOwner === background) {
        background.contentView.addChildView(view);
        return;
      }
      const currentParent = currentOwner && this.#nativeParent(currentOwner);
      if (currentParent && !currentParent.isDestroyed()) currentParent.contentView.removeChildView(view);
      background.contentView.addChildView(view);
      this.#mountedViews.set(view, background);
      view.setVisible(true);
      view.setBounds(this.#hiddenViewBounds(null));
      this.#hideView(view);
      return;
    }
    if (window === this.#window) this.#syncBackgroundWindow();
    const parent = this.#nativeParent(window);
    const currentWindow = this.#mountedViews.get(view);
    if (currentWindow === window) {
      parent.contentView.addChildView(view);
      return;
    }
    const currentParent = currentWindow && this.#nativeParent(currentWindow);
    if (currentParent && !currentParent.isDestroyed()) currentParent.contentView.removeChildView(view);
    parent.contentView.addChildView(view);
    this.#mountedViews.set(view, window);
    view.setVisible(true);
    view.setBounds(this.#hiddenViewBounds(window));
    this.#hideView(view);
  }

  #ensureHeadlessBackgroundWindow(): BaseWindow {
    if (!this.#backgroundWindow || this.#backgroundWindow.isDestroyed()) {
      const background = this.#openBackgroundWindow();
      const bounds = this.#hiddenViewBounds(null);
      background.setBounds(SHOWS_VIEWS_IN_BACKGROUND ? ONE_PIXEL : bounds);
      background.showInactive();
      this.#backgroundWindow = background;
    }
    this.#mainViewsInBackground = true;
    return this.#backgroundWindow;
  }

  #hiddenViewBounds(window: BrowserWindow | null): Rectangle {
    if (this.#bounds && window && window === this.#window) {
      const zoomFactor = window.webContents.getZoomFactor();
      const { width, height } = validateBounds({
        x: 0,
        y: 0,
        width: this.#bounds.width * zoomFactor,
        height: this.#bounds.height * zoomFactor,
      });
      if (width >= MIN_HIDDEN_VIEWPORT.width && height >= MIN_HIDDEN_VIEWPORT.height)
        return { x: 0, y: 0, width, height };
    }
    const { width, height } = electronScreen.getPrimaryDisplay().workAreaSize;
    return {
      x: 0,
      y: 0,
      width: Math.max(MIN_HIDDEN_VIEWPORT.width, width),
      height: Math.max(MIN_HIDDEN_VIEWPORT.height, height - CHROME_TOOLBAR_HEIGHT),
    };
  }

  #nativeParent(window: BaseWindow): BaseWindow {
    return this.#window && window === this.#window && this.#mainViewsInBackground && this.#backgroundWindow
      ? this.#backgroundWindow
      : window;
  }

  #inBackgroundWindow(view: WebContentsView): boolean {
    const window = this.#mountedViews.get(view);
    return window !== undefined && (window === this.#backgroundWindow || this.#nativeParent(window) !== window);
  }

  #syncBackgroundWindow(): boolean {
    const window = this.#window;
    if (!window || window.isDestroyed() || this.#destroying || (process.platform === "darwin" && app.isHidden()))
      return false;
    const background = !window.isVisible() || window.isMinimized();
    if (background === this.#mainViewsInBackground) return false;
    const from = this.#nativeParent(window);
    if (background) {
      this.#backgroundWindow ??= this.#openBackgroundWindow();
      this.#backgroundWindow.setBounds(this.#backgroundBounds(window));
      this.#backgroundWindow.showInactive();
    }
    this.#mainViewsInBackground = background;
    this.#moveMainViews(from, this.#nativeParent(window), background);
    if (!background) this.#backgroundWindow?.hide();
    return true;
  }

  #openBackgroundWindow(): BaseWindow {
    const background = createBackgroundWindow();
    this.#hideFromWindowSwitchers(background);
    background.once("closed", () => {
      if (this.#backgroundWindow !== background) return;
      this.#backgroundWindow = null;
      if (!this.#mainViewsInBackground) return;
      this.#mainViewsInBackground = false;
      if (this.#window && !this.#window.isDestroyed()) this.#moveMainViews(background, this.#window, false);
    });
    return background;
  }

  #moveMainViews(from: BaseWindow, to: BaseWindow, background: boolean): void {
    for (const [view, owner] of this.#mountedViews) {
      if (owner !== this.#window) continue;
      if (!from.isDestroyed()) from.contentView.removeChildView(view);
      to.contentView.addChildView(view);
      if (SHOWS_VIEWS_IN_BACKGROUND)
        view.setVisible(background || (view === this.#attachedView && this.#attachedViewShown));
    }
    this.#syncFrameHolds();
  }

  #backgroundBounds(window: BrowserWindow): Rectangle {
    if (SHOWS_VIEWS_IN_BACKGROUND) {
      const { x, y } = window.getContentBounds();
      return { x, y, width: 1, height: 1 };
    }
    if (process.platform !== "win32" || !window.isMinimized()) return window.getContentBounds();
    const { x, y, width, height } = window.getNormalBounds();
    let right = width;
    let bottom = height;
    for (const [view, owner] of this.#mountedViews) {
      if (owner !== window) continue;
      const bounds = view.getBounds();
      right = Math.max(right, bounds.x + bounds.width);
      bottom = Math.max(bottom, bounds.y + bounds.height);
    }
    return { x, y, width: right, height: bottom };
  }

  #closeBackgroundWindow(): void {
    const background = this.#backgroundWindow;
    this.#backgroundWindow = null;
    this.#mainViewsInBackground = false;
    if (!background || background.isDestroyed()) return;
    for (const view of [...background.contentView.children]) background.contentView.removeChildView(view);
    background.destroy();
  }

  #unmountView(view: WebContentsView): void {
    view.setVisible(false);
    const callWindow = this.#callWindows.get(view);
    this.#callWindows.delete(view);
    if (callWindow && !callWindow.isDestroyed()) {
      callWindow.contentView.removeChildView(view);
      callWindow.destroy();
    }
    const window = this.#mountedViews.get(view);
    const parent = window && this.#nativeParent(window);
    if (parent && !parent.isDestroyed()) parent.contentView.removeChildView(view);
    this.#mountedViews.delete(view);
    if (this.#attachedView === view) {
      this.#attachedView = null;
      this.#attachedViewShown = false;
    }
  }

  #crashText(tab: BrowserHostTab | undefined, text: string): string {
    const limit = tab?.crashProcessLimit ?? null;
    return limit === null ? text : processLimitText(limit, text);
  }

  #crashedAtLimit(tabId: string): boolean {
    return (this.#tabs.get(tabId)?.crashProcessLimit ?? null) !== null;
  }

  #crashedOpenFailure(tabId: string, url: string): Effect.Effect<never, BrowserOperationError> {
    return Effect.gen({ self: this }, function* () {
      const limit = this.#tabs.get(tabId)?.crashProcessLimit ?? null;
      yield* this.close(tabId).pipe(Effect.ignore);
      const openFailed = sourceText("error.backend.browserOpenFailed", { url, reason: BROWSER_PAGE_CRASH_KEPT });
      return yield* browserFailure(new Error(limit === null ? openFailed : processLimitText(limit, openFailed)));
    });
  }

  #rendererGone(tabId: string): Effect.Effect<BrowserStepOutcome> {
    return Effect.callback<BrowserStepOutcome>((resume) => {
      const contents = this.#tabs.get(tabId)?.contents;
      if (!contents || contents.isDestroyed()) return;
      const gone = (_event: Electron.Event, details: Electron.RenderProcessGoneDetails) => {
        const tab = this.#tabs.get(tabId);
        if (details.reason !== "clean-exit" && tab && !tab.closing && !tab.endingSilentPage)
          resume(Effect.succeed({ status: "page_crashed" }));
      };
      contents.on("render-process-gone", gone);
      return Effect.sync(() => contents.off("render-process-gone", gone));
    });
  }

  #pageCrashFailure(tabId: string): Effect.Effect<never, BrowserOperationError> {
    return this.#rendererGone(tabId).pipe(
      Effect.flatMap(() =>
        Effect.fail(
          browserFailure(
            new Error(
              this.#crashText(
                this.#tabs.get(tabId),
                this.#tabs.get(tabId)?.pendingRestore === undefined
                  ? BROWSER_PAGE_CRASH_KEPT
                  : BROWSER_PAGE_CRASH_RELOADED,
              ),
            ),
          ),
        ),
      ),
    );
  }

  readonly #requireTab = Effect.fn("BrowserHost.requireTab")(function* (this: BrowserHost, tabId: string) {
    let tab = this.#tabs.get(tabId);
    if (!tab && this.#dormantTabs.has(tabId)) tab = yield* this.#materializeDormantTab(tabId);
    if (!tab) return yield* browserFailure(new Error(`Unknown browser tab: ${tabId}`));
    yield* this.#wake(tab);
    tab.lastUsedAt = Date.now();
    this.#unthrottle(tab);
    return tab;
  });

  #requireToolTab(params: DynamicToolCallParams, tabId: string, dialogTool = false, closing = false): void {
    const tab = this.#liveTab(tabId);
    if (!tab) {
      const dormant = this.#dormantTabs.get(tabId);
      if (dormant) {
        if (!this.#canUseToolTab(params, dormant)) throw new Error(`Unknown browser tab: ${tabId}`);
        if (this.#takeoverTabIds.has(tabId)) throw new Error(`Browser tab is under user takeover: ${tabId}`);
        if (this.#userControlTabIds.has(tabId)) throw new BrowserUserControlHeld(tabId);
        dormant.lastToolChat = { threadId: params.threadId, at: Date.now() };
        dormant.pendingToolTurns ??= new Map();
        dormant.pendingToolTurns.set(params.threadId, params.turnId);
        return;
      }
      const closed = this.#pageClosedTabs.get(tabId);
      if (closed && this.#canUseToolTab(params, { ...closed, id: tabId }))
        throw new Error(CLOSED_TAB_ERRORS[closed.reason](tabId));
    }
    if (!tab || !this.#canUseToolTab(params, tab)) throw new Error(`Unknown browser tab: ${tabId}`);
    const secret = tab.secret;
    if (secret && !(closing && secret.submitted && !secret.running))
      throw new Error("Browser inspection is protected during authentication. Use takeover.");
    if (this.#takeoverTabIds.has(tabId)) throw new Error(`Browser tab is under user takeover: ${tabId}`);
    this.#holdForPersonAtCursor(tab, params);
    if (this.#userControlTabIds.has(tabId)) throw new BrowserUserControlHeld(tabId);
    tab.lastToolChat = { threadId: params.threadId, at: Date.now() };
    this.#noteToolTurn(tab, params);
    const { engine } = tab;
    const dialog = engine.dialog;
    if (!dialog || dialogTool) return;
    if (engine.dialogOwnedBy({ threadId: params.threadId, turnId: params.turnId }))
      throw new Error(
        `A ${dialog.type} dialog is open in this tab: ${JSON.stringify(dialog.message)}. Answer it first with handle_dialog, dialogId ${dialog.id}.`,
      );
    throw new Error(
      `A ${dialog.type} dialog is open in this tab, and only a person can answer it: ${JSON.stringify(dialog.message)}. Ask the user to answer it, then try again.`,
    );
  }

  #canUseToolTab(
    params: DynamicToolCallParams,
    tab: Pick<BrowserTab, "id" | "ownerThreadId" | "ownerAgentId"> & { sharedThreadIds?: ReadonlySet<string> },
    chatOf: (threadId: string) => BrowserAgentChat | null = this.#agentChat,
  ): boolean {
    const ownerAgentId = params.ownerAgentId ?? null;
    if (tab.ownerThreadId === params.threadId) return tab.ownerAgentId === null || tab.ownerAgentId === ownerAgentId;
    if (tab.ownerAgentId === null || tab.ownerAgentId !== ownerAgentId) return false;
    if (
      (
        tab.sharedThreadIds ??
        this.#tabs.get(tab.id)?.sharedThreadIds ??
        this.#dormantTabs.get(tab.id)?.sharedThreadIds
      )?.has(params.threadId)
    )
      return true;
    if (chatOf(params.threadId)?.agentId !== ownerAgentId) return false;
    return tab.ownerThreadId === null || chatOf(tab.ownerThreadId)?.agentId === ownerAgentId;
  }

  #noteClosedTab(
    tab: Pick<BrowserHostTab, "id" | "requestedUrl" | "ownerThreadId" | "ownerAgentId" | "sharedThreadIds">,
    reason: ClosedTabReason,
  ): void {
    if (tab.ownerThreadId === null && tab.ownerAgentId === null) return;
    if (reason === "page")
      logger.info("A page closed its own browser tab.", { tabId: tab.id, host: logUrlHost(tab.requestedUrl) });
    this.#pageClosedTabs.set(tab.id, {
      ownerThreadId: tab.ownerThreadId,
      ownerAgentId: tab.ownerAgentId,
      sharedThreadIds: new Set(tab.sharedThreadIds),
      reason,
    });
    const oldest = this.#pageClosedTabs.keys().next().value;
    if (this.#pageClosedTabs.size > PAGE_CLOSED_TAB_LIMIT && oldest !== undefined) this.#pageClosedTabs.delete(oldest);
  }

  #noteToolTurn(tab: BrowserHostTab, params: DynamicToolCallParams): void {
    tab.activeToolTurns ??= new Map();
    tab.activeToolTurns.set(params.threadId, params.turnId);
    tab.frameHoldUntil = Date.now() + FRAME_HOLD_ACTIVITY_MS;
    if (this.#fittedTab === tab) this.#fitHeldPage();
    this.#syncFrameHolds();
  }

  toolCanUseTab(params: DynamicToolCallParams, tabId: string, access?: "use"): boolean {
    const tab = this.#liveTab(tabId);
    if (tab) {
      if (!this.#canUseToolTab(params, tab)) return false;
      if (access === "use") this.#noteToolTurn(tab, params);
      return true;
    }
    const dormant = this.#dormantTabs.get(tabId);
    if (!dormant || !this.#canUseToolTab(params, dormant)) return false;
    if (access === "use") {
      dormant.pendingToolTurns ??= new Map();
      dormant.pendingToolTurns.set(params.threadId, params.turnId);
    }
    return true;
  }

  shareTab(tabId: string, target: { agentId: string; threadId: string }): void {
    const tab = this.#tabs.get(tabId);
    if (tab) {
      if (tab.closing || tab.privateSession || tab.ownerAgentId === null) return;
      if (tab.ownerAgentId !== target.agentId || tab.ownerThreadId === target.threadId) return;
      if (tab.sharedThreadIds?.has(target.threadId)) return;
      tab.sharedThreadIds = (tab.sharedThreadIds ?? new Set()).add(target.threadId);
      this.#schedulePersist();
      return;
    }
    const dormant = this.#dormantTabs.get(tabId);
    if (!dormant || dormant.ownerAgentId === null) return;
    if (dormant.ownerAgentId !== target.agentId || dormant.ownerThreadId === target.threadId) return;
    if (dormant.sharedThreadIds?.has(target.threadId)) return;
    dormant.sharedThreadIds = (dormant.sharedThreadIds ?? new Set()).add(target.threadId);
    this.#schedulePersist();
  }

  contextCompacted(threadId: string): void {
    for (const tab of this.#tabs.values()) if (tab.delivered?.threadId === threadId) delete tab.delivered;
  }

  unshareThread(threadId: string): void {
    let changed = false;
    for (const tab of this.#tabs.values()) changed = tab.sharedThreadIds?.delete(threadId) === true || changed;
    for (const dormant of this.#dormantTabs.values())
      changed = dormant.sharedThreadIds?.delete(threadId) === true || changed;
    if (changed) this.#schedulePersist();
  }

  agentTab(tabId: string, agentId: string): { title: string; url: string } | null {
    const tab = this.#tabs.get(tabId);
    if (tab) {
      if (tab.closing || tab.contents.isDestroyed() || tab.ownerAgentId !== agentId) return null;
      const { title, url } = toPublicTab(tab);
      return { title: tab.engine.scrubText(title), url: tab.engine.scrubText(url) };
    }
    const dormant = this.#dormantTabs.get(tabId);
    if (!dormant || dormant.ownerAgentId !== agentId) return null;
    const { title, url } = this.#toPublicDormantTab(dormant);
    return { title, url };
  }

  readonly #startViewStream = Effect.fn("BrowserHost.startViewStream")(function* (
    this: BrowserHost,
    tab: BrowserHostTab,
    open: () => Effect.Effect<() => Effect.Effect<void>, BrowserOperationError>,
  ) {
    const start = yield* Effect.forkChild(open(), { startImmediately: true });
    for (;;) {
      const done = yield* Fiber.await(start).pipe(Effect.timeoutOption(VIEW_START_CHECK_MS));
      if (Option.isSome(done) && Exit.isSuccess(done.value)) return done.value.value;
      const agentOperationRuns = tab.pendingOperations > (tab.previewCapture ? 1 : 0);
      if (agentOperationRuns && Option.isNone(done)) continue;
      if (agentOperationRuns || !(yield* this.#pageStopped(tab))) return yield* Fiber.join(start);
      break;
    }
    yield* Fiber.interrupt(start);
    const late = yield* Fiber.await(start);
    if (Exit.isSuccess(late)) yield* late.value();
    yield* this.#reloadPage(tab.id).pipe(Effect.timeoutOption(CRASH_RELOAD_TIMEOUT_MS), Effect.ignore);
    return yield* open();
  });

  readonly #pageStopped = Effect.fn("BrowserHost.pageStopped")(function* (this: BrowserHost, tab: BrowserHostTab) {
    if (tab.secret) return false;
    if (tab.endingSilentPage || (!tab.contents.isDestroyed() && tab.contents.isCrashed())) return true;
    return yield* this.#leaveSilentPage(tab.id);
  });

  readonly #leaveSilentPage = Effect.fn("BrowserHost.leaveSilentPage")(function* (
    this: BrowserHost,
    tabId: string,
    direction?: BrowserNavigationDirection | "reload",
    afterSignIn = false,
  ) {
    const tab = this.#tabs.get(tabId);
    if (!tab || tab.closing || tab.pendingRestore || tab.contents.isDestroyed()) return false;
    const protection = tab.secret;
    const blockedBySignIn = () =>
      tab.secret !== protection || (protection !== undefined && !(afterSignIn && signInEnded(protection)));
    if (blockedBySignIn()) return false;
    if (direction === "back" && !hasHistoryEntry(tab.contents, -1)) return false;
    if (direction === "forward" && !hasHistoryEntry(tab.contents, 1)) return false;
    if (yield* tab.engine.pageAnswers().pipe(Effect.orElseSucceed(() => true))) return false;
    if (blockedBySignIn() || tab.closing || tab.contents.isDestroyed()) return false;
    logger.warn("Ending the renderer of a browser tab whose page does not answer before it navigates");
    const contents = tab.contents;
    yield* Effect.callback<void>((resume) => {
      const gone = () => resume(Effect.void);
      contents.once("render-process-gone", gone);
      tab.endingSilentPage = true;
      endRenderer(contents);
      return Effect.sync(() => {
        if (!contents.isDestroyed()) contents.off("render-process-gone", gone);
      });
    }).pipe(
      Effect.timeoutOption(SILENT_PAGE_EXIT_WAIT_MS),
      Effect.ensuring(
        Effect.sync(() => {
          tab.endingSilentPage = false;
        }),
      ),
    );
    return true;
  });

  readonly #enqueue = Effect.fn("BrowserHost.enqueue")(function* <T>(
    this: BrowserHost,
    tabId: string,
    operation: (tab: BrowserHostTab, keepQueueBlocked: KeepQueueBlocked) => Effect.Effect<T, BrowserOperationError>,
    allowProtected = false,
  ) {
    const tab = yield* this.#requireTab(tabId);
    return yield* enqueueTabOperation(tab, operation, allowProtected);
  });

  #stopElementPicking(tabId: string): Effect.Effect<void> {
    const tab = this.#tabs.get(tabId);
    return tab?.elementNotes?.picking ? this.#elementNotes.stop(tab).pipe(Effect.ignore) : Effect.void;
  }

  readonly #runAction = Effect.fn("BrowserHost.runAction")(function* <A>(
    this: BrowserHost,
    tabId: string,
    action: string,
    target: BrowserTarget | undefined,
    operation: (
      tab: BrowserHostTab,
      deadline: number,
      markDispatched: () => void,
      keepPageLoading: () => void,
    ) => Effect.Effect<void, BrowserOperationError>,
    readResult: ActionResultReader<A>,
    timeoutMs?: number,
    onOperationStarted?: (completion: Fiber.Fiber<void, BrowserOperationError>) => void,
  ): Effect.fn.Return<A | ClosedTabResult | DialogTabResult, BrowserOperationError> {
    const tab = yield* this.#requireTab(tabId);
    this.#allowNextAppLinkNote(tabId);
    return yield* runTabAction(
      tab,
      action,
      target,
      (current, ...rest) => this.#countPictureTry(current, action, operation(current, ...rest)),
      readResult,
      timeoutMs,
      onOperationStarted,
    );
  });

  readonly #runEvaluation = Effect.fn("BrowserHost.runEvaluation")(function* (
    this: BrowserHost,
    tabId: string,
    expression: string,
    awaitPromise: boolean,
    timeoutMs: number,
    undefinedAsNull = false,
    maxBytes?: number,
  ): Effect.fn.Return<BrowserJsonValue, BrowserOperationError> {
    const tab = yield* this.#requireTab(tabId);
    const markScripted = () => {
      if (tab.contents.isDestroyed()) return;
      for (const origin of new Set([urlOrigin(currentTabUrl(tab)), frameOrigins(tab.contents)[0]])) {
        if (!origin) continue;
        markScriptedOrigin(tab, origin);
        this.#taintCache(this.#tabSession(tab), origin);
      }
    };
    return yield* runTabEvaluation(
      tab,
      () => {
        this.#requireNoSecretDocument(tab, "Page evaluation");
        markScripted();
      },
      expression,
      awaitPromise,
      timeoutMs,
      undefinedAsNull,
      maxBytes,
    ).pipe(Effect.ensuring(Effect.sync(markScripted)));
  });

  #tabRefusedToLeave(tabId: string): boolean {
    return this.#tabs.get(tabId)?.engine.leaveRefused === true;
  }

  #tabPageUrl(tabId: string): string | undefined {
    const tab = this.#tabs.get(tabId);
    return tab && !tab.contents.isDestroyed() ? tab.contents.getURL() : undefined;
  }

  #tabStillLoading(tabId: string): boolean {
    return this.#tabs.get(tabId)?.engine.documentLoading ?? false;
  }

  #tabHasFocus(): boolean {
    const focusedContents = webContents.getFocusedWebContents();
    return focusedContents !== null && [...this.#tabs.values()].some((tab) => tab.contents === focusedContents);
  }

  #focusedContentsOutsideTabs(): WebContents | null {
    const focusedContents = webContents.getFocusedWebContents();
    return focusedContents && ![...this.#tabs.values()].some((candidate) => candidate.contents === focusedContents)
      ? focusedContents
      : null;
  }

  #userBrowsingAgent(tab: BrowserHostTab): string | null {
    const agentId = tab.ownerAgentId;
    if (agentId === null || tab.secret || tab.privateSession || tab.contents.isDestroyed()) return null;
    if (!this.#takeoverTabIds.has(tab.id) && !this.#userControlTabIds.has(tab.id)) return null;
    return this.#userBrowsing?.enabled() ? agentId : null;
  }

  #recordUserStep(tab: BrowserHostTab, step: BrowserTeachStep): void {
    if (this.#recordTeachStep(tab, step)) return;
    const agentId = this.#userBrowsingAgent(tab);
    if (agentId !== null) this.#userBrowsing?.record(agentId, step);
  }

  #bindUserBrowsing(tab: BrowserHostTab): void {
    const contents = tab.contents;
    const records = () => this.#teachRecordings.has(tab.id) || this.#userBrowsingAgent(tab) !== null;
    const recordPage = () => {
      const place = records() ? stepPlace(tab.engine.scrubText(contents.getURL())) : null;
      if (!place) return;
      const title = stepText(tab.engine.scrubText(contents.getTitle()));
      this.#recordUserStep(tab, { kind: "page", ...place, ...(title ? { title } : {}) });
    };
    contents.on("did-finish-load", recordPage);
    contents.on("page-title-updated", recordPage);
    contents.on("did-navigate-in-page", (_event, _url, isMainFrame) => {
      if (isMainFrame) recordPage();
    });
    let press: { x: number; y: number; inPage: boolean } | null = null;
    contents.on("before-mouse-event", (_event, input) => {
      if (input.type !== "mouseDown") return;
      this.#noteTakeoverInput(tab);
      this.#allowNextAppLinkNote(tab.id);
      if (!records()) {
        if (!tab.engine.takeSentMousePress()) this.#notePersonPress(tab);
        return;
      }
      const place = stepPlace(tab.engine.scrubText(contents.getURL()));
      if (!place) return;
      const zoom = (contents.getZoomFactor() || 1) * tab.engine.pageScale;
      const viewed = tab.engine.viewPress();
      const current = viewed ? { ...viewed, inPage: true } : { x: input.x / zoom, y: input.y / zoom, inPage: false };
      press = current;
      setImmediate(() => {
        if (press === current) press = null;
        this.#recordClick(tab, place, current);
      });
    });
    contents.on("input-event", (_event, input) => {
      if (input.type === "mouseDown" && press) press.inPage = true;
    });
  }

  #recordClick(
    tab: BrowserHostTab,
    place: { host: string; path: string },
    press: { x: number; y: number; inPage: boolean },
  ): void {
    if (tab.closing || tab.contents.isDestroyed()) return;
    const record = Effect.map(tab.engine.clickTargetAt(press.x, press.y, press.inPage), (target) => {
      if (target)
        this.#recordUserStep(tab, {
          kind: "click",
          ...place,
          ...target,
          ...(target.name === undefined ? {} : { name: tab.engine.scrubText(target.name) }),
        });
    });
    Effect.runFork(record.pipe(Effect.forkIn(tab.scope, { startImmediately: true })));
  }

  #noteSiteVisit(tab: BrowserHostTab, url: string): void {
    if (this.#siteVisitListeners.size === 0) return;
    let hostname: string;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
      hostname = parsed.hostname;
    } catch {
      return;
    }
    if (!hostname || tab.visitedHost === hostname) return;
    tab.visitedHost = hostname;
    const driven = drivenByAgent(this.#controls.state(), tab);
    const visit: BrowserSiteVisit = {
      tabId: tab.id,
      hostname,
      actor: driven ? "agent" : "user",
      agentId: driven ? tab.ownerAgentId : null,
    };
    for (const listener of this.#siteVisitListeners) {
      try {
        listener(visit);
      } catch {}
    }
  }

  #emitChanged(): void {
    const tabs = this.listTabs();
    for (const listener of this.#listeners) listener(tabs, this.#activeTabId);
  }

  #emitPageChange(): void {
    if (this.#destroying) return;
    if (this.#pageChangeTimer) {
      this.#pageChangePending = true;
      return;
    }
    this.#emitChanged();
    this.#pageChangeTimer = setTimeout(() => this.#endPageChangeWindow(), PAGE_CHANGE_INTERVAL_MS);
    this.#pageChangeTimer.unref();
  }

  #endPageChangeWindow(): void {
    this.#pageChangeTimer = null;
    if (!this.#pageChangePending) return;
    this.#pageChangePending = false;
    this.#emitPageChange();
  }

  #stopPageChanges(): void {
    if (this.#pageChangeTimer) clearTimeout(this.#pageChangeTimer);
    this.#pageChangeTimer = null;
    this.#pageChangePending = false;
  }

  #cancelPendingPersist(): void {
    if (this.#persistTimer) clearTimeout(this.#persistTimer);
    this.#persistTimer = null;
    this.#persistScheduledAt = null;
  }

  #schedulePersist(immediate = false): void {
    if (this.#destroying) return;
    if (immediate) {
      this.#cancelPendingPersist();
      void runCauseEffect(
        Effect.forkIn(this.#persistLatestState(), this.#scope, { startImmediately: true, uninterruptible: true }),
      );
      return;
    }
    const now = Date.now();
    this.#persistScheduledAt ??= now;
    const delay = Math.max(
      0,
      Math.min(PERSIST_STATE_DEBOUNCE_MS, PERSIST_STATE_MAX_WAIT_MS - (now - this.#persistScheduledAt)),
    );
    if (this.#persistTimer) clearTimeout(this.#persistTimer);
    this.#persistTimer = setTimeout(() => {
      this.#persistTimer = null;
      this.#persistScheduledAt = null;
      if (this.#destroying) return;
      void runCauseEffect(
        Effect.forkIn(this.#persistLatestState(), this.#scope, { startImmediately: true, uninterruptible: true }),
      );
    }, delay);
    this.#persistTimer.unref();
  }

  readonly #persistLatestState = coalescedPasses(() =>
    Effect.suspend(() => (this.#destroying ? Effect.void : this.#persistState())).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.error("Unable to persist browser tabs:", toLogValue(error.cause));
        }),
      ),
    ),
  );

  readonly #persistState = Effect.fn("BrowserHost.persistState")(function* (this: BrowserHost) {
    this.#cancelPendingPersist();
    const savedTabs: StoredBrowserStateV2<StoredBrowserEnvironment>["tabs"] = [];
    for (const id of this.#tabOrder) {
      const tab = this.#tabs.get(id);
      if (tab) {
        if (tab.closing || tab.contents.isDestroyed() || tab.privateSession) continue;
        savedTabs.push({
          id: tab.id,
          url: tab.secret?.origin ?? persistentBrowserUrl(currentTabUrl(tab), { popup: tab.popup }),
          ownerThreadId: tab.ownerThreadId,
          ownerAgentId: tab.ownerAgentId,
          environment: storedBrowserEnvironment(tab.environment),
          ...storedSessionFields(tab.tabSession),
          ...(tab.sharedThreadIds?.size ? { sharedThreadIds: [...tab.sharedThreadIds] } : {}),
          ...(tab.openedByPerson ? { openedBy: "person" as const } : {}),
          ...(tab.kept ? { kept: true as const } : {}),
        });
        continue;
      }
      const dormant = this.#dormantTabs.get(id);
      if (!dormant) continue;
      savedTabs.push({
        id: dormant.id,
        url: persistentBrowserUrl(dormant.requestedUrl, { popup: false }),
        ownerThreadId: dormant.ownerThreadId,
        ownerAgentId: dormant.ownerAgentId,
        environment: storedBrowserEnvironment(dormant.environment),
        ...storedSessionFields(dormant.tabSession),
        ...(dormant.sharedThreadIds?.size ? { sharedThreadIds: [...dormant.sharedThreadIds] } : {}),
        ...(dormant.openedByPerson ? { openedBy: "person" as const } : {}),
        ...(dormant.kept ? { kept: true as const } : {}),
      });
    }
    const scriptedSites = this.#scriptedSites();
    const state: StoredBrowserStateV2<StoredBrowserEnvironment> = {
      version: 2,
      activeTabId: savedTabs.some((tab) => tab.id === this.#activeTabId)
        ? this.#activeTabId
        : (savedTabs[0]?.id ?? null),
      tabs: savedTabs,
      ...(scriptedSites.length === 0 ? {} : { scriptedSites }),
    };
    yield* this.#persistLock.withPermit(
      writeJsonFileAtomically(this.#stateWritePath, state).pipe(
        Effect.mapError((error) => browserFailure(error.cause)),
      ),
    );
  });
}

function runningServiceWorkers(target: Session, origin: string): string[] {
  return Object.entries(target.serviceWorkers.getAllRunning())
    .filter(([, worker]) => urlOrigin(worker.scope) === origin)
    .map(([version]) => version);
}

function serviceWorkerOrigin(target: Session, versionId: number): string | null {
  try {
    return urlOrigin(target.serviceWorkers.getInfoFromVersionID(versionId).scope);
  } catch (error) {
    logger.warn("Unable to read a started service worker", { error: toLogValue(error) });
    return null;
  }
}

function currentPreviewPage(tab: BrowserHostTab): BrowserPreviewPage {
  return { url: currentTabUrl(tab), document: tab.documents, generation: tab.captureGeneration };
}

function showsCurrentPage(tab: BrowserHostTab, page: BrowserPreviewPage): boolean {
  const current = currentPreviewPage(tab);
  return page.url === current.url && page.document === current.document && page.generation === current.generation;
}
const CRASH_RELOAD_TIMEOUT_MS = 30_000;

const CRASH_RELOAD_ENVIRONMENT_TIMEOUT_MS = 10_000;

const POPUP_ENVIRONMENT_TIMEOUT_MS = 10_000;

const SAVED_PAGE_BLANK_TIMEOUT_MS = 10_000;

const SAVED_PAGE_ENVIRONMENT_TIMEOUT_MS = 10_000;

const SAVED_PAGE_NAVIGATE_TIMEOUT_MS = 45_000;

const SILENT_PAGE_EXIT_WAIT_MS = 5_000;

const STOPPED_PAGE_ERROR =
  "Browser navigate timed out. The page did not answer, so OpenBot stopped the page. Open another page or close the tab.";

const VIEW_START_CHECK_MS = 3_000;

const reloadCrashedPage = Effect.fn("BrowserHost.reloadCrashedPage")(function* (
  tab: BrowserHostTab,
  keepQueueBlocked: KeepQueueBlocked,
) {
  const url = currentTabUrl(tab);
  yield* browserCall(() => tab.contents.loadURL(url && url !== "about:blank" ? url : tab.requestedUrl)).pipe(
    Effect.timeoutOption(CRASH_RELOAD_TIMEOUT_MS),
    Effect.ignore,
  );
  yield* boundEngineOperation(
    tab,
    tab.engine.setEnvironment(tab.environment),
    CRASH_RELOAD_ENVIRONMENT_TIMEOUT_MS,
    "Browser environment change timed out.",
    keepQueueBlocked,
  );
});

const loadSavedPage = Effect.fn("BrowserHost.loadSavedPage")(function* (
  tab: BrowserHostTab,
  keepQueueBlocked: KeepQueueBlocked,
) {
  yield* browserCall(() => tab.contents.loadURL("about:blank")).pipe(Effect.timeoutOption(SAVED_PAGE_BLANK_TIMEOUT_MS));
  yield* boundEngineOperation(
    tab,
    tab.engine.setEnvironment(tab.environment),
    SAVED_PAGE_ENVIRONMENT_TIMEOUT_MS,
    "Browser environment change timed out.",
    keepQueueBlocked,
  );
  yield* boundEngineOperation(
    tab,
    tab.engine.navigate(tab.requestedUrl),
    SAVED_PAGE_NAVIGATE_TIMEOUT_MS,
    "Browser navigate timed out.",
    keepQueueBlocked,
  ).pipe(Effect.tapError(() => browserSync(() => stopUnfinishedLoad(tab.contents))));
  yield* browserSync(() => tab.contents.navigationHistory.clear());
});

function stopUnfinishedLoad(contents: WebContents): void {
  if (!contents.isDestroyed() && contents.isLoading()) contents.stop();
}

function savedPreview(tab: BrowserHostTab): BrowserPreview | null {
  return tab.preview && showsCurrentPage(tab, tab.preview) ? tab.preview.frame : null;
}

function validateBounds(bounds: BrowserBounds): BrowserBounds {
  if (!Object.values(bounds).every(Number.isFinite)) throw new Error("Invalid browser bounds.");
  return {
    x: Math.max(0, Math.min(INPUT_LIMITS.browserCoordinate, Math.floor(bounds.x))),
    y: Math.max(0, Math.min(INPUT_LIMITS.browserCoordinate, Math.floor(bounds.y))),
    width: Math.max(1, Math.min(INPUT_LIMITS.browserDimension, Math.ceil(bounds.width))),
    height: Math.max(1, Math.min(INPUT_LIMITS.browserDimension, Math.ceil(bounds.height))),
  };
}

function approximateSite(origin: string): string {
  const hostname = new URL(origin).hostname;
  if (isIP(hostname.replace(/^\[|\]$/gu, "")) !== 0) return hostname;
  return hostname.split(".").slice(-2).join(".");
}

function diagnosticUrlField(value: string): { url?: string } {
  const url = diagnosticUrl(value);
  return url === undefined ? {} : { url };
}

function pagePromptNote(message: string): string | null {
  if (message === PAGE_PROMPT_REFUSED_MARKER) return PAGE_PROMPT_CANCELED;
  return message.includes(ELECTRON_PROMPT_ERROR) ? PAGE_PROMPT_FAILED : null;
}

function boundedCaptureDataUrl(image: NativeImage, format: CaptureFormat): string {
  const size = image.getSize();
  if (size.width <= 0 || size.height <= 0)
    throw new Error(
      "Browser screenshot is empty: the page drew no image. This can happen while the OpenBot window is minimized or hidden. If it is, ask the person to open the OpenBot window, then try again.",
    );
  const area = size.width * size.height;
  const scale = Math.sqrt(MAX_ENCODED_CAPTURE_PIXELS / area);
  const fitted =
    area <= MAX_ENCODED_CAPTURE_PIXELS
      ? image
      : image.resize({
          width: Math.max(1, Math.floor(size.width * scale)),
          height: Math.max(1, Math.floor(size.height * scale)),
          quality: "good",
        });
  const fittedSize = fitted.getSize();
  if (fittedSize.width < MIN_CAPTURE_SIDE || fittedSize.height < MIN_CAPTURE_SIDE) return paddedCaptureDataUrl(fitted);
  return format === "png" ? fitted.toDataURL() : compactCaptureDataUrl(fitted);
}

function compactCaptureDataUrl(image: NativeImage): string {
  const png = image.toPNG();
  const jpeg = image.toJPEG(PHOTO_CAPTURE_JPEG_QUALITY);
  const isPhoto = jpeg.length > 0 && png.length >= jpeg.length * PHOTO_CAPTURE_MIN_PNG_TO_JPEG_BYTES;
  return isPhoto && isOpaque(image)
    ? `data:image/jpeg;base64,${jpeg.toString("base64")}`
    : `data:image/png;base64,${png.toString("base64")}`;
}

function isOpaque(image: NativeImage): boolean {
  const pixels = image.toBitmap();
  for (let alpha = 3; alpha < pixels.length; alpha += 4) if (pixels[alpha] !== 255) return false;
  return true;
}

function paddedCaptureDataUrl(image: NativeImage): string {
  const encoded = image.toDataURL();
  const source = nativeImage.createFromDataURL(encoded);
  const size = source.getSize();
  const width = Math.max(MIN_CAPTURE_SIDE, size.width);
  const height = Math.max(MIN_CAPTURE_SIDE, size.height);
  if (width === size.width && height === size.height) return encoded;
  const pixels = source.toBitmap();
  const padded = Buffer.alloc(width * height * 4);
  padded.fill(pixels.subarray(0, 4));
  for (let row = 0; row < size.height; row++)
    pixels.copy(padded, row * width * 4, row * size.width * 4, (row + 1) * size.width * 4);
  return nativeImage.createFromBitmap(padded, { width, height }).toDataURL();
}

function signInEnded(protection: NonNullable<BrowserHostTab["secret"]>): boolean {
  return protection.submitted && !protection.running;
}

function reloadWithGet(tab: BrowserHostTab): Effect.Effect<void, BrowserOperationError> {
  const url = currentTabUrl(tab);
  const load = navigateAndWait(tab.contents, () => tab.contents.loadURL(url, browserLoadOptions()));
  return withoutFragment(url) === url ? load : blankBeforeReload(tab).pipe(Effect.andThen(load));
}

function blankBeforeReload(tab: BrowserHostTab): Effect.Effect<void, BrowserOperationError> {
  return navigateAndWait(tab.contents, () => {
    tab.blankBeforeReload = true;
    return tab.contents.loadURL("about:blank");
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        tab.blankBeforeReload = false;
      }),
    ),
  );
}

function untilStopped(
  tab: BrowserHostTab,
  load: Effect.Effect<void, BrowserOperationError>,
): Effect.Effect<void, BrowserOperationError> {
  const generation = tab.loadGeneration;
  return load.pipe(Effect.catch((failure) => (tab.loadGeneration === generation ? Effect.fail(failure) : Effect.void)));
}

function navigateHistory(contents: WebContents, direction: BrowserNavigationDirection): boolean {
  const offset = direction === "back" ? -1 : 1;
  if (!hasHistoryEntry(contents, offset)) return false;
  contents.navigationHistory.goToOffset(offset);
  return true;
}

function textResult(value: unknown): DynamicToolResult {
  return {
    success: true,
    contentItems: [{ type: "inputText", text: JSON.stringify(value) }],
  };
}

function withLeaveRefusedNote(result: DynamicToolResult, refused: boolean): DynamicToolResult {
  if (!refused) return result;
  return { ...result, contentItems: [...result.contentItems, { type: "inputText", text: LEAVE_REFUSED_NOTE }] };
}

function withEvaluationLoadingNote(result: DynamicToolResult, pageLoading: boolean): DynamicToolResult {
  if (!pageLoading) return result;
  return { ...result, contentItems: [...result.contentItems, { type: "inputText", text: EVALUATION_LOADING_NOTE }] };
}

function valueTextResult(value: BrowserJsonValue): DynamicToolResult {
  const text = JSON.stringify(value);
  let shown = text;
  if (isString(value)) {
    const cut = cutStringValue(value);
    if (cut) shown = `${JSON.stringify(cut.text)}\n${cut.note}`;
  } else {
    const cut = cutModelText(text, BROWSER_VALUE_TEXT_LIMIT, BROWSER_VALUE_MORE);
    if (cut) shown = `${cut.text}\n${cut.note}`;
  }
  return { success: true, contentItems: [{ type: "inputText", text: shown }] };
}

type ClosedTabResult = { tabId: string; closed: true; openerTabId?: string };

type SnapshotToolPayload =
  | BrowserSnapshot
  | ClosedTabResult
  | DialogTabResult
  | BrowserFillFieldsResult
  | (Pick<BrowserCardFillResult, "filled"> &
      Partial<Pick<BrowserCardFillResult, "unconfirmed">> & {
        snapshot: BrowserSnapshot | ClosedTabResult | DialogTabResult | null;
      })
  | (BrowserScriptResult & {
      tabId: string;
      valueCut?: string;
      snapshotError?: string;
      url?: string;
      snapshot?: BrowserSnapshot;
    });

type SnapshotDeliver = (snapshot: BrowserSnapshot) => DeliveredSnapshotPayload;

function snapshotTextResult(deliver: SnapshotDeliver, value: SnapshotToolPayload): DynamicToolResult {
  return {
    success: true,
    contentItems: [{ type: "inputText", text: snapshotJson(deliver, value) }],
  };
}

function snapshotJson(deliver: SnapshotDeliver, value: SnapshotToolPayload): string {
  if ("elements" in value) return JSON.stringify(deliver(value));
  if ("snapshot" in value) return JSON.stringify({ ...value, snapshot: deliveredSnapshot(deliver, value.snapshot) });
  return JSON.stringify(value);
}

function deliveredSnapshot(
  deliver: SnapshotDeliver,
  snapshot: BrowserSnapshot | ClosedTabResult | DialogTabResult | null | undefined,
) {
  return snapshot && "elements" in snapshot ? deliver(snapshot) : snapshot;
}

function stalledOpenFailure(failure: BrowserOperationError): boolean {
  let cause = failure.cause;
  while (cause instanceof Error) {
    if (isUncommittedNavigationTimeout(cause)) return true;
    cause = cause.cause;
  }
  return false;
}
