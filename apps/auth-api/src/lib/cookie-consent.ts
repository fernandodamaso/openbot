import { createSignal } from "solid-js";
import { cookieValue } from "./request-locale-headers";

const CONSENT_COOKIE_NAME = "openbot_consent";
const CONSENT_COOKIE_MAX_AGE = 60 * 60 * 24 * 180;

export interface CookieConsentChoice {
  readonly analytics: boolean;
  readonly marketing: boolean;
}

export interface CookieConsentState extends CookieConsentChoice {
  readonly decided: boolean;
}

const DEFAULT_CONSENT: CookieConsentState = {
  decided: false,
  analytics: false,
  marketing: false,
};

const [consentState, setConsentState] = createSignal<CookieConsentState>(DEFAULT_CONSENT);
const [consentReady, setConsentReady] = createSignal(false);
const [cookiePreferencesOpen, setCookiePreferencesOpen] = createSignal(false);

export { consentReady, consentState, cookiePreferencesOpen };

function parseConsentCookie(cookieHeader: string): CookieConsentChoice | null {
  const raw = cookieValue(cookieHeader, CONSENT_COOKIE_NAME);
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  if (params.get("v") !== "1") return null;
  const analytics = params.get("analytics");
  const marketing = params.get("marketing");
  if ((analytics !== "0" && analytics !== "1") || (marketing !== "0" && marketing !== "1")) return null;
  return {
    analytics: analytics === "1",
    marketing: marketing === "1",
  };
}

function serializeConsentCookie(choice: CookieConsentChoice): string {
  return `v=1&analytics=${choice.analytics ? "1" : "0"}&marketing=${choice.marketing ? "1" : "0"}`;
}

function writeConsentCookie(doc: Document, choice: CookieConsentChoice, secure: boolean): void {
  try {
    const suffix = secure ? "; Secure" : "";
    doc.cookie = `${CONSENT_COOKIE_NAME}=${serializeConsentCookie(choice)}; Path=/; Max-Age=${CONSENT_COOKIE_MAX_AGE}; SameSite=Lax${suffix}`;
  } catch {}
}

export function hydrateCookieConsent(doc: Document): CookieConsentState {
  let parsed: CookieConsentChoice | null = null;
  try {
    parsed = parseConsentCookie(doc.cookie);
  } catch {}
  const next: CookieConsentState = parsed ? { decided: true, ...parsed } : DEFAULT_CONSENT;
  setConsentState(next);
  setConsentReady(true);
  return next;
}

function applyCookieConsent(choice: CookieConsentChoice): CookieConsentState {
  if (typeof document !== "undefined") {
    writeConsentCookie(document, choice, typeof window !== "undefined" && window.location.protocol === "https:");
  }
  const next: CookieConsentState = { decided: true, ...choice };
  setConsentState(next);
  setCookiePreferencesOpen(false);
  return next;
}

export function acceptAllCookies(): CookieConsentState {
  return applyCookieConsent({ analytics: true, marketing: true });
}

export function declineOptionalCookies(): CookieConsentState {
  return applyCookieConsent({ analytics: false, marketing: false });
}

export function saveCookiePreferences(choice: CookieConsentChoice): CookieConsentState {
  return applyCookieConsent(choice);
}

export function openCookiePreferences(): void {
  setCookiePreferencesOpen(true);
}

export function closeCookiePreferences(): void {
  setCookiePreferencesOpen(false);
}
