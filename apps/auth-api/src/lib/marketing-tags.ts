import { PROMOTION_CODE_PARAM, rememberPromotionCode } from "@openbot/contracts/promotion-code";
import { isReferralCode, REFERRAL_CODE_PARAM, rememberReferralCode } from "@openbot/contracts/referral";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { CookieConsentChoice } from "./cookie-consent";
import { OPENBOT_ALTERNATE_DOWNLOAD_LINKS, OPENBOT_DOWNLOAD_LINKS } from "./landing-links";
import { isMobileDevice } from "./mobile-apps";

const GOOGLE_TAG_ID = "G-61VG1C233D";
export const GOOGLE_TAG_SRC = `https://www.googletagmanager.com/gtag/js?id=${GOOGLE_TAG_ID}`;
export const META_PIXEL_ID = "4638944886379248";
export const META_PIXEL_SRC = "https://connect.facebook.net/en_US/fbevents.js";

type DesktopDownloadOs = "mac" | "windows" | "linux";

type FbqCommand =
  | ["set", "autoConfig", boolean, string]
  | ["init", string]
  | ["track", "PageView"]
  | ["trackCustom", "DownloadDesktop", { os: DesktopDownloadOs }]
  | ["consent", "grant" | "revoke"];

interface FbqFunction {
  (...args: FbqCommand): void;
  callMethod?: (...args: FbqCommand) => void;
  queue: FbqCommand[];
  push?: FbqFunction;
  disablePushState?: boolean;
  loaded: boolean;
  version: string;
}

type GtagConsentValue = "granted" | "denied";

interface GtagConsentParameters {
  analytics_storage: GtagConsentValue;
  ad_storage: GtagConsentValue;
  ad_user_data: GtagConsentValue;
  ad_personalization: GtagConsentValue;
}

type GtagCommand = ["js", Date] | ["config", string] | ["consent", "default" | "update", GtagConsentParameters];

type GtagFunction = (...args: GtagCommand) => void;

declare global {
  interface Window {
    dataLayer?: IArguments[];
    gtag?: GtagFunction;
    fbq?: FbqFunction;
    _fbq?: FbqFunction;
    "ga-disable-G-61VG1C233D"?: boolean;
  }
}

const EXCLUDED_MARKETING_PREFIXES = [
  "/app",
  "/app-preview",
  "/human-check",
  "/near",
  "/mcp-sign-in",
  "/mcp",
  "/oauth",
  "/discord",
  "/slack",
  "/join",
  "/report-site",
  "/billing",
  "/agents",
  "/artifacts",
  "/api",
  "/v1",
  "/v2",
  "/scim",
  "/health",
] as const;

const DESKTOP_DOWNLOAD_OS_BY_HREF = new Map<string, DesktopDownloadOs>([
  [OPENBOT_DOWNLOAD_LINKS.macos, "mac"],
  [OPENBOT_ALTERNATE_DOWNLOAD_LINKS.macos, "mac"],
  [OPENBOT_DOWNLOAD_LINKS.windows, "windows"],
  [OPENBOT_DOWNLOAD_LINKS.linux, "linux"],
  [OPENBOT_ALTERNATE_DOWNLOAD_LINKS.linux, "linux"],
]);

const ANALYTICS_COOKIE_NAMES = ["_ga", "_ga_61VG1C233D"] as const;
const MARKETING_COOKIE_NAMES = ["_fbp", "_fbc"] as const;
const SENSITIVE_QUERY_PARAMS = [REFERRAL_CODE_PARAM, PROMOTION_CODE_PARAM] as const;
const HISTORY_REFERRAL_CODE_KEY = "openbotReferralCode";

export function isPublicMarketingPath(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/u, "") : pathname;
  for (const prefix of EXCLUDED_MARKETING_PREFIXES) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) return false;
  }
  return true;
}

export function hasSensitiveQueryParam(search: string): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search);
  return SENSITIVE_QUERY_PARAMS.some((name) => params.has(name));
}

export function referralCodeFromHistoryState(state: object | null | undefined): string | undefined {
  if (!isDynamicRecord(state)) return undefined;
  const code = state[HISTORY_REFERRAL_CODE_KEY];
  return isReferralCode(code) ? code : undefined;
}

export function readHistoryReferralCode(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return referralCodeFromHistoryState(window.history.state);
  } catch {
    return undefined;
  }
}

export function clearHistoryReferralCode(win: Window): void {
  try {
    const state = win.history.state;
    if (!isDynamicRecord(state) || !(HISTORY_REFERRAL_CODE_KEY in state)) return;
    const nextState = Object.fromEntries(Object.entries(state).filter(([key]) => key !== HISTORY_REFERRAL_CODE_KEY));
    win.history.replaceState(nextState, "", `${win.location.pathname}${win.location.search}${win.location.hash}`);
  } catch {}
}

export function stripSensitiveQueryParams(win: Window): void {
  try {
    const now = Date.now();
    rememberPromotionCode(() => win.localStorage, win.location.href, now);
    rememberReferralCode(() => win.localStorage, win.location.href, now);
    const url = new URL(win.location.href);
    const rawRef = url.searchParams.get(REFERRAL_CODE_PARAM)?.toLowerCase();
    const refCode = isReferralCode(rawRef) ? rawRef : undefined;
    let changed = false;
    for (const name of SENSITIVE_QUERY_PARAMS) {
      if (!url.searchParams.has(name)) continue;
      url.searchParams.delete(name);
      changed = true;
    }
    if (!changed) return;
    const state = win.history.state;
    const nextState = refCode
      ? isDynamicRecord(state)
        ? { ...state, [HISTORY_REFERRAL_CODE_KEY]: refCode }
        : { [HISTORY_REFERRAL_CODE_KEY]: refCode }
      : state;
    win.history.replaceState(nextState, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {}
}

function isMarketingTagsHost(hostname: string, isProd = import.meta.env.PROD): boolean {
  if (!isProd) return false;
  const host = hostname.toLowerCase();
  return host === "openbot.run" || host === "www.openbot.run" || host.endsWith(".workers.dev");
}

function desktopDownloadOsFromHref(href: string, origin?: string): DesktopDownloadOs | undefined {
  const direct = DESKTOP_DOWNLOAD_OS_BY_HREF.get(href);
  if (direct) return direct;
  if (!origin) return undefined;
  try {
    const parsed = new URL(href, origin);
    if (parsed.origin !== origin) return undefined;
    return DESKTOP_DOWNLOAD_OS_BY_HREF.get(`${parsed.pathname}${parsed.search}`);
  } catch {
    return undefined;
  }
}

function expireCookies(doc: Document, hostname: string, names: readonly string[]): void {
  const domains = ["", hostname];
  const parts = hostname.split(".");
  if (parts.length >= 2) domains.push(`.${parts.slice(-2).join(".")}`);
  for (const name of names) {
    for (const domain of domains) {
      const domainAttribute = domain ? `; Domain=${domain}` : "";
      try {
        doc.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax${domainAttribute}`;
      } catch {}
    }
  }
}

function appendExternalScript(doc: Document, src: string): void {
  if (doc.querySelector(`script[src="${src}"]`)) return;
  const script = doc.createElement("script");
  script.async = true;
  script.src = src;
  const firstScript = doc.getElementsByTagName("script")[0];
  if (firstScript?.parentNode) firstScript.parentNode.insertBefore(script, firstScript);
  else doc.head.appendChild(script);
}

function ensureGtag(win: Window): GtagFunction {
  if (!win.dataLayer) win.dataLayer = [];
  if (!win.gtag) {
    const dataLayer = win.dataLayer;
    win.gtag = function gtag() {
      dataLayer.push(arguments);
    };
  }
  return win.gtag;
}

function ensureFbq(win: Window, doc: Document): FbqFunction {
  if (win.fbq) return win.fbq;
  const queue: FbqCommand[] = [];
  const fbq: FbqFunction = Object.assign(
    function fbqCall(...args: FbqCommand) {
      if (fbq.callMethod) fbq.callMethod(...args);
      else queue.push(args);
    },
    {
      queue,
      disablePushState: true,
      loaded: true,
      version: "2.0",
    },
  );
  fbq.push = fbq;
  win.fbq = fbq;
  if (!win._fbq) win._fbq = fbq;
  appendExternalScript(doc, META_PIXEL_SRC);
  return fbq;
}

class MarketingTagController {
  #googleLoaded = false;
  #metaInitialized = false;
  #metaConsentGranted = false;
  #marketingActive = false;
  #lastMetaPage = "";
  #clickCleanup: (() => void) | undefined;

  sync(win: Window, doc: Document, consent: CookieConsentChoice, pageKey: string, allowedPage = true): void {
    const enabled = allowedPage && isMarketingTagsHost(win.location.hostname);
    this.#syncGoogle(win, doc, consent, enabled);
    this.#syncMeta(win, doc, consent, pageKey, enabled);
  }

  attachDownloadListener(win: Window, doc: Document, isEnabled: () => boolean): () => void {
    this.#clickCleanup?.();
    const onClick = (event: MouseEvent) => {
      if (!this.#marketingActive || !isEnabled()) return;
      if (event.button !== 0 || isMobileDevice(win.navigator)) return;
      const target = event.target;
      const link = target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.closest(".site-language-menu") || link.dataset.downloadRetry === "true") return;
      const href = link.getAttribute("href");
      if (!href) return;
      const os = desktopDownloadOsFromHref(href, win.location.origin);
      if (!os) return;
      win.fbq?.("trackCustom", "DownloadDesktop", { os });
    };
    doc.addEventListener("click", onClick);
    const cleanup = () => {
      doc.removeEventListener("click", onClick);
      if (this.#clickCleanup === cleanup) this.#clickCleanup = undefined;
    };
    this.#clickCleanup = cleanup;
    return cleanup;
  }

  #syncGoogle(win: Window, doc: Document, consent: CookieConsentChoice, enabled: boolean): void {
    if (!consent.analytics) {
      if (this.#googleLoaded) {
        win["ga-disable-G-61VG1C233D"] = true;
        win.gtag?.("consent", "update", {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
        });
      }
      expireCookies(doc, win.location.hostname, ANALYTICS_COOKIE_NAMES);
      return;
    }
    if (!enabled) {
      if (this.#googleLoaded) {
        win["ga-disable-G-61VG1C233D"] = true;
      }
      return;
    }
    win["ga-disable-G-61VG1C233D"] = false;
    const gtag = ensureGtag(win);
    const adState: GtagConsentValue = consent.marketing ? "granted" : "denied";
    const consentParams: GtagConsentParameters = {
      analytics_storage: "granted",
      ad_storage: adState,
      ad_user_data: adState,
      ad_personalization: adState,
    };
    if (!this.#googleLoaded) {
      gtag("consent", "default", consentParams);
      gtag("js", new Date());
      gtag("config", GOOGLE_TAG_ID);
      appendExternalScript(doc, GOOGLE_TAG_SRC);
      this.#googleLoaded = true;
      return;
    }
    gtag("consent", "update", consentParams);
  }

  #syncMeta(win: Window, doc: Document, consent: CookieConsentChoice, pageKey: string, enabled: boolean): void {
    if (!consent.marketing) {
      if (this.#metaInitialized && this.#metaConsentGranted) {
        win.fbq?.("consent", "revoke");
        this.#metaConsentGranted = false;
      }
      this.#marketingActive = false;
      this.#lastMetaPage = "";
      expireCookies(doc, win.location.hostname, MARKETING_COOKIE_NAMES);
      return;
    }
    if (!enabled) {
      this.#marketingActive = false;
      return;
    }
    const fbq = ensureFbq(win, doc);
    if (!this.#metaInitialized) {
      fbq("set", "autoConfig", false, META_PIXEL_ID);
      fbq("init", META_PIXEL_ID);
      fbq("track", "PageView");
      this.#metaInitialized = true;
      this.#metaConsentGranted = true;
      this.#marketingActive = true;
      this.#lastMetaPage = pageKey;
      return;
    }
    if (!this.#metaConsentGranted) {
      fbq("consent", "grant");
      this.#metaConsentGranted = true;
      this.#marketingActive = true;
      fbq("track", "PageView");
      this.#lastMetaPage = pageKey;
      return;
    }
    this.#marketingActive = true;
    if (this.#lastMetaPage !== pageKey) {
      fbq("track", "PageView");
      this.#lastMetaPage = pageKey;
    }
  }
}

export const marketingTags = new MarketingTagController();
