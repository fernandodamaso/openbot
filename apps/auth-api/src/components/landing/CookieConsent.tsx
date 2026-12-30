import { Portal } from "@solidjs/web";
import { Link, useLocation } from "@tanstack/solid-router";
import { createEffect, createSignal, createUniqueId, onSettled, Show } from "solid-js";
import {
  acceptAllCookies,
  closeCookiePreferences,
  consentReady,
  consentState,
  cookiePreferencesOpen,
  declineOptionalCookies,
  hydrateCookieConsent,
  openCookiePreferences,
  saveCookiePreferences,
} from "../../lib/cookie-consent";
import {
  hasSensitiveQueryParam,
  isPublicMarketingPath,
  marketingTags,
  stripSensitiveQueryParams,
} from "../../lib/marketing-tags";
import { PRIVACY_POLICY_ROUTE } from "../../lib/privacy-policy";
import { useSiteChrome } from "./SiteText";
import "./CookieConsent.css";

export function CookieConsent() {
  const location = useLocation();
  const isPublicPage = () => isPublicMarketingPath(location().pathname);
  const isTrackingPage = () => isPublicPage() && !hasSensitiveQueryParam(window.location.search);
  const pageKey = () => `${location().pathname}${location().searchStr ?? ""}`;

  onSettled(() => {
    stripSensitiveQueryParams(window);
    hydrateCookieConsent(document);
    return marketingTags.attachDownloadListener(window, document, isTrackingPage);
  });

  createEffect(
    () => ({
      ready: consentReady(),
      consent: consentState(),
      publicPage: isPublicPage(),
      currentKey: pageKey(),
    }),
    ({ ready, consent, publicPage }) => {
      if (!ready) return;
      stripSensitiveQueryParams(window);
      const allowedPage = publicPage && !hasSensitiveQueryParam(window.location.search);
      const currentKey = `${window.location.pathname}${window.location.search}`;
      marketingTags.sync(window, document, consent, currentKey, allowedPage);
    },
  );

  const showBanner = () => consentReady() && isPublicPage() && !consentState().decided && !cookiePreferencesOpen();
  const showDialog = () => cookiePreferencesOpen();

  return (
    <>
      <Show when={showBanner()}>
        <CookieBanner />
      </Show>
      <Show when={showDialog()}>
        <CookiePreferencesDialog />
      </Show>
    </>
  );
}

function CookieBanner() {
  const chrome = useSiteChrome();
  const text = () => chrome().text.cookies;

  return (
    <aside class="cookie-banner" aria-label={text().region} lang={chrome().lang} dir={chrome().dir}>
      <p class="cookie-banner-text">
        {text().description}{" "}
        <Link to={PRIVACY_POLICY_ROUTE} class="cookie-banner-link">
          {text().privacyPolicy}
        </Link>
      </p>
      <div class="cookie-banner-actions">
        <button type="button" class="cookie-banner-manage" onClick={openCookiePreferences}>
          {text().customize}
        </button>
        <div class="cookie-banner-buttons">
          <button
            type="button"
            class="landing-button landing-button-secondary cookie-banner-btn"
            onClick={declineOptionalCookies}
          >
            {text().decline}
          </button>
          <button
            type="button"
            class="landing-button landing-button-primary cookie-banner-btn"
            onClick={acceptAllCookies}
          >
            {text().accept}
          </button>
        </div>
      </div>
    </aside>
  );
}

function CookiePreferencesDialog() {
  const chrome = useSiteChrome();
  const text = () => chrome().text.cookies;
  const titleId = createUniqueId();
  const analyticsId = createUniqueId();
  const marketingId = createUniqueId();
  const [analytics, setAnalytics] = createSignal(consentState().analytics);
  const [marketing, setMarketing] = createSignal(consentState().marketing);
  let dialog: HTMLDialogElement | undefined;

  const openDialog = (element: HTMLDialogElement) => {
    dialog = element;
    element.addEventListener("click", (event) => {
      if (event.target === element) element.close();
    });
    queueMicrotask(() => {
      if (!element.open) element.showModal();
    });
  };

  return (
    <Portal>
      <dialog
        ref={openDialog}
        class="plugin-dialog cookie-dialog"
        aria-labelledby={titleId}
        lang={chrome().lang}
        dir={chrome().dir}
        onClose={closeCookiePreferences}
      >
        <div class="cookie-dialog-header">
          <h2 class="plugin-dialog-title" id={titleId}>
            {text().dialogTitle}
          </h2>
          <button type="button" class="cookie-dialog-close" aria-label={text().close} onClick={() => dialog?.close()}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            </svg>
          </button>
        </div>
        <p class="plugin-dialog-copy">
          {text().dialogDescription}{" "}
          <Link to={PRIVACY_POLICY_ROUTE} class="cookie-banner-link" onClick={() => dialog?.close()}>
            {text().privacyPolicy}
          </Link>
        </p>

        <div class="cookie-dialog-groups">
          <div class="cookie-dialog-group">
            <div class="cookie-dialog-group-copy">
              <span class="cookie-dialog-group-title">{text().necessaryTitle}</span>
              <p class="cookie-dialog-group-text">{text().necessaryDescription}</p>
            </div>
            <span class="cookie-dialog-badge">{text().alwaysOn}</span>
          </div>

          <div class="cookie-dialog-group">
            <label for={analyticsId} class="cookie-dialog-group-copy">
              <span class="cookie-dialog-group-title">{text().analyticsTitle}</span>
              <p class="cookie-dialog-group-text">{text().analyticsDescription}</p>
            </label>
            <input
              id={analyticsId}
              type="checkbox"
              role="switch"
              aria-checked={analytics() ? "true" : "false"}
              class="cookie-dialog-switch"
              checked={analytics()}
              onChange={(event) => setAnalytics(event.currentTarget.checked)}
            />
          </div>

          <div class="cookie-dialog-group">
            <label for={marketingId} class="cookie-dialog-group-copy">
              <span class="cookie-dialog-group-title">{text().marketingTitle}</span>
              <p class="cookie-dialog-group-text">{text().marketingDescription}</p>
            </label>
            <input
              id={marketingId}
              type="checkbox"
              role="switch"
              aria-checked={marketing() ? "true" : "false"}
              class="cookie-dialog-switch"
              checked={marketing()}
              onChange={(event) => setMarketing(event.currentTarget.checked)}
            />
          </div>
        </div>

        <div class="cookie-dialog-actions">
          <button
            type="button"
            class="landing-button landing-button-secondary landing-button-sm"
            onClick={declineOptionalCookies}
          >
            {text().declineAll}
          </button>
          <button
            type="button"
            class="landing-button landing-button-secondary landing-button-sm"
            onClick={() => saveCookiePreferences({ analytics: analytics(), marketing: marketing() })}
          >
            {text().save}
          </button>
          <button
            type="button"
            class="landing-button landing-button-primary landing-button-sm"
            onClick={acceptAllCookies}
          >
            {text().acceptAll}
          </button>
        </div>
      </dialog>
    </Portal>
  );
}
