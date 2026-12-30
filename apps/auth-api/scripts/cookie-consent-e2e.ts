import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type BrowserContext, chromium, type Page } from "playwright-core";
import { createTestHarness } from "wrangler";
import { AUDIENCE_PATHS } from "../src/lib/audience-paths";
import { GOOGLE_TAG_SRC, META_PIXEL_ID, META_PIXEL_SRC } from "../src/lib/marketing-tags";
import { LIST_PRICE_PLANS } from "../src/lib/pricing-page";

declare global {
  interface Window {
    __capturedFbq?: (string | boolean | { os: string })[][];
    __capturedGtm?: { isArguments: boolean; values: string[] }[];
  }
}

const ROOT = resolve(import.meta.dirname, "../../..");
const REPORT_DIR = join(ROOT, ".openbot-build/cookie-consent");
const PREVIEW_ORIGIN = "https://pr-test-openbot-landing-preview.internal9671.workers.dev";

interface CapturedCalls {
  googleRequests: string[];
  metaRequests: string[];
  downloadRequests: string[];
}

const FBQ_STUB_SCRIPT = `
(() => {
  const existing = window.fbq;
  const calls = [];
  window.__capturedFbq = calls;
  const record = (...args) => calls.push(args);
  if (existing && Array.isArray(existing.queue)) {
    for (const item of existing.queue) record(...item);
    existing.queue.length = 0;
    existing.callMethod = record;
  }
})();
`;

const GTM_STUB_SCRIPT = `
(() => {
  window.__capturedGtm = Array.isArray(window.dataLayer)
    ? window.dataLayer.map((item) => ({
        isArguments: Object.prototype.toString.call(item) === "[object Arguments]",
        values: Array.from(item).map((part) => (part instanceof Date ? "Date" : String(part))),
      }))
    : [];
})();
`;

async function installRoutes(context: BrowserContext, localUrl: URL, captured: CapturedCalls): Promise<void> {
  await context.route(`${PREVIEW_ORIGIN}/**`, async (route) => {
    const requestUrl = new URL(route.request().url());
    if (/^\/download\/(macos|windows|linux)\/latest$/u.test(requestUrl.pathname)) {
      captured.downloadRequests.push(`${requestUrl.pathname}${requestUrl.search}`);
      await route.fulfill({
        status: 200,
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": 'attachment; filename="openbot-test.bin"',
        },
        body: "",
      });
      return;
    }
    const target = new URL(`${requestUrl.pathname}${requestUrl.search}`, localUrl);
    const forwardHeaders = new Headers(route.request().headers());
    forwardHeaders.delete("accept-encoding");
    forwardHeaders.delete("host");
    const upstream = await fetch(target, {
      method: route.request().method(),
      headers: forwardHeaders,
      redirect: "manual",
    });
    const responseHeaders = Object.fromEntries(
      [...upstream.headers.entries()].filter(
        ([name]) => name.toLowerCase() !== "content-encoding" && name.toLowerCase() !== "content-length",
      ),
    );
    const body = Buffer.from(await upstream.arrayBuffer());
    await route.fulfill({ status: upstream.status, headers: responseHeaders, body });
  });

  await context.route("https://www.googletagmanager.com/**", async (route) => {
    captured.googleRequests.push(route.request().url());
    await route.fulfill({ status: 200, contentType: "application/javascript", body: GTM_STUB_SCRIPT });
  });

  await context.route("https://*.google-analytics.com/**", async (route) => {
    captured.googleRequests.push(route.request().url());
    await route.fulfill({ status: 204, body: "" });
  });

  await context.route("https://connect.facebook.net/**", async (route) => {
    captured.metaRequests.push(route.request().url());
    await route.fulfill({ status: 200, contentType: "application/javascript", body: FBQ_STUB_SCRIPT });
  });

  await context.route("https://*.facebook.com/**", async (route) => {
    captured.metaRequests.push(route.request().url());
    await route.fulfill({ status: 204, body: "" });
  });
}

async function readCapturedFbq(page: Page): Promise<readonly (readonly (string | boolean | { os: string })[])[]> {
  return page.evaluate(() => (window.__capturedFbq ? [...window.__capturedFbq] : []));
}

async function readCapturedGtm(page: Page): Promise<readonly { isArguments: boolean; values: readonly string[] }[]> {
  return page.evaluate(() => (window.__capturedGtm ? [...window.__capturedGtm] : []));
}

const ACCOUNT_STUB_DIR = join(REPORT_DIR, "account-stub");
const ACCOUNT_STUB_CONFIG = join(ACCOUNT_STUB_DIR, "wrangler.json");
const ACCOUNT_STUB_MAIN = join(ACCOUNT_STUB_DIR, "index.mjs");
const REFERRAL_CODE = "abcdefgh";
const REFERRAL_INVITER_NAME = "Alex";

await mkdir(ACCOUNT_STUB_DIR, { recursive: true });
await writeFile(
  ACCOUNT_STUB_MAIN,
  `import { WorkerEntrypoint } from "cloudflare:workers";
const PLANS = ${JSON.stringify(LIST_PRICE_PLANS)};
export default class AccountStub extends WorkerEntrypoint {
  fetch() {
    return new Response("ok");
  }
  referral(code) {
    if (code === ${JSON.stringify(REFERRAL_CODE)}) {
      return { found: true, inviterName: ${JSON.stringify(REFERRAL_INVITER_NAME)} };
    }
    return { found: false, inviterName: null };
  }
  pricing(inEu) {
    return { plans: PLANS, inEu };
  }
}
`,
);
await writeFile(
  ACCOUNT_STUB_CONFIG,
  JSON.stringify({
    name: "openbot-auth-api",
    main: "index.mjs",
    compatibility_date: "2025-09-27",
  }),
);

const site = createTestHarness({
  root: ROOT,
  workers: [{ configPath: "apps/landing/dist/server/wrangler.json" }, { configPath: ACCOUNT_STUB_CONFIG }],
});

const browser = await chromium.launch();
try {
  const { url: localUrl } = await site.listen();
  const captured: CapturedCalls = { googleRequests: [], metaRequests: [], downloadRequests: [] };
  const pageErrors: string[] = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await installRoutes(context, localUrl, captured);
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(error.message));

  for (const path of ["/", ...AUDIENCE_PATHS, "/privacy-policy"]) {
    await page.goto(`${PREVIEW_ORIGIN}${path}`, { waitUntil: "networkidle" });
    const banner = page.getByRole("complementary", { name: "Cookie consent" });
    await banner.waitFor({ state: "visible" });
    if (path.startsWith("/for/")) {
      const bodyText = await page.locator("body").innerText();
      assert.equal(bodyText.includes("Your first message to OpenBot"), false, `${path} still contains removed block.`);
    }
  }
  assert.deepEqual(captured.googleRequests, [], "Google Tag loaded before consent.");
  assert.deepEqual(captured.metaRequests, [], "Meta Pixel loaded before consent.");

  await page.goto(`${PREVIEW_ORIGIN}/for/agencies`, { waitUntil: "networkidle" });
  const preConsentState = await page.evaluate(() => ({
    hasFbq: typeof window.fbq !== "undefined",
    hasGtag: typeof window.gtag !== "undefined",
  }));
  assert.deepEqual(preConsentState, { hasFbq: false, hasGtag: false });

  await page.getByRole("button", { name: "Decline", exact: true }).click();
  await page.getByRole("complementary", { name: "Cookie consent" }).waitFor({ state: "hidden" });
  const declinedCookie = await page.evaluate(() => document.cookie);
  assert.match(declinedCookie, /openbot_consent=v=1&analytics=0&marketing=0/u);

  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await page.getByRole("complementary", { name: "Cookie consent" }).count(), 0);
  await page.locator(".audience-hero .landing-download-primary").click();
  assert.deepEqual(captured.googleRequests, [], "Google Tag loaded after decline.");
  assert.deepEqual(captured.metaRequests, [], "Meta Pixel loaded after decline.");

  await page.getByRole("button", { name: "Cookie settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Cookie settings" });
  await dialog.waitFor({ state: "visible" });
  const switches = dialog.getByRole("switch");
  assert.equal(await switches.count(), 2);
  assert.equal(await switches.nth(0).getAttribute("aria-checked"), "false");
  assert.equal(await switches.nth(1).getAttribute("aria-checked"), "false");

  await dialog.getByRole("button", { name: "Accept all" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => Array.isArray(window.__capturedFbq));
  await page.waitForFunction(() => Array.isArray(window.__capturedGtm));

  assert.deepEqual(captured.googleRequests, [GOOGLE_TAG_SRC]);
  assert.deepEqual(captured.metaRequests, [META_PIXEL_SRC]);
  const gtmCalls = await readCapturedGtm(page);
  assert.equal(gtmCalls.length, 3);
  assert.equal(gtmCalls[0]?.isArguments, true);
  assert.equal(gtmCalls[0]?.values[0], "consent");
  assert.equal(gtmCalls[0]?.values[1], "default");
  assert.equal(gtmCalls[1]?.isArguments, true);
  assert.deepEqual(gtmCalls[1]?.values, ["js", "Date"]);
  assert.equal(gtmCalls[2]?.isArguments, true);
  assert.deepEqual(gtmCalls[2]?.values, ["config", "G-61VG1C233D"]);

  assert.equal(await page.evaluate(() => window.fbq?.disablePushState), true);
  const initialFbq = await readCapturedFbq(page);
  assert.deepEqual(initialFbq, [
    ["set", "autoConfig", false, META_PIXEL_ID],
    ["init", META_PIXEL_ID],
    ["track", "PageView"],
  ]);

  await page.locator(".audience-next-back").click();
  await page.locator(".audience-hero .landing-download-primary").click();
  await page.locator(".audience-next").waitFor({ state: "visible" });
  await page.locator('a[data-download-retry="true"]').click();

  const afterAgencyDownload = await readCapturedFbq(page);
  assert.deepEqual(afterAgencyDownload, [
    ["set", "autoConfig", false, META_PIXEL_ID],
    ["init", META_PIXEL_ID],
    ["track", "PageView"],
    ["trackCustom", "DownloadDesktop", { os: "mac" }],
  ]);

  await page.locator(".landing-footer-cta").click();
  await page.waitForURL(`${PREVIEW_ORIGIN}/download`);
  await page.waitForFunction(() => (window.__capturedFbq?.length ?? 0) >= 5);

  await page.locator('a[href="/download/macos/latest?arch=x64"]').first().click();
  await page.locator('a[href="/download/windows/latest"]').first().click();
  await page.locator('a[href="/download/linux/latest"]').first().click();
  await page.locator('a[href="/download/linux/latest?arch=arm64"]').first().click();

  const afterAllDesktopDownloads = await readCapturedFbq(page);
  assert.deepEqual(afterAllDesktopDownloads, [
    ["set", "autoConfig", false, META_PIXEL_ID],
    ["init", META_PIXEL_ID],
    ["track", "PageView"],
    ["trackCustom", "DownloadDesktop", { os: "mac" }],
    ["track", "PageView"],
    ["trackCustom", "DownloadDesktop", { os: "mac" }],
    ["trackCustom", "DownloadDesktop", { os: "windows" }],
    ["trackCustom", "DownloadDesktop", { os: "linux" }],
    ["trackCustom", "DownloadDesktop", { os: "linux" }],
  ]);

  await page.goto(`${PREVIEW_ORIGIN}/privacy-policy`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => Array.isArray(window.__capturedFbq));
  await page.waitForFunction(() => Array.isArray(window.__capturedGtm));
  const reloadGtmCalls = await readCapturedGtm(page);
  assert.equal(reloadGtmCalls.length, 3, "Expected no duplicate Google consent update on initial load.");
  await page.getByRole("button", { name: "Manage cookie settings" }).click();
  const privacyDialog = page.getByRole("dialog", { name: "Cookie settings" });
  await privacyDialog.waitFor({ state: "visible" });
  await privacyDialog.getByRole("switch").nth(1).click();
  await privacyDialog.getByRole("button", { name: "Save preferences" }).click();
  await privacyDialog.waitFor({ state: "hidden" });
  assert.match(await page.evaluate(() => document.cookie), /openbot_consent=v=1&analytics=1&marketing=0/u);
  const afterMarketingRevoke = await readCapturedFbq(page);
  assert.deepEqual(afterMarketingRevoke.at(-1), ["consent", "revoke"]);

  await page.getByRole("button", { name: "Cookie settings", exact: true }).click();
  await privacyDialog.waitFor({ state: "visible" });
  await privacyDialog.getByRole("button", { name: "Decline all" }).click();
  await privacyDialog.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window["ga-disable-G-61VG1C233D"]), true);

  for (const excludedPath of [
    "/app-preview",
    "/join",
    "/human-check",
    "/report-site",
    `/agents/${crypto.randomUUID()}`,
  ]) {
    await context.addCookies([
      {
        name: "openbot_consent",
        value: "v=1&analytics=1&marketing=1",
        url: PREVIEW_ORIGIN,
      },
    ]);
    const beforeG: number = captured.googleRequests.length;
    const beforeM: number = captured.metaRequests.length;
    await page.goto(`${PREVIEW_ORIGIN}${excludedPath}`, { waitUntil: "networkidle" });
    assert.equal(await page.getByRole("complementary", { name: "Cookie consent" }).count(), 0, excludedPath);
    assert.equal(captured.googleRequests.length, beforeG, `Google loaded on ${excludedPath}`);
    assert.equal(captured.metaRequests.length, beforeM, `Meta loaded on ${excludedPath}`);
  }

  await context.addCookies([
    {
      name: "openbot_consent",
      value: "v=1&analytics=1&marketing=1",
      url: PREVIEW_ORIGIN,
    },
  ]);
  await page.goto(`${PREVIEW_ORIGIN}/?ref=${REFERRAL_CODE}&promo=TEST20`, { waitUntil: "networkidle" });
  await page.waitForFunction(
    () => !window.location.search.includes("ref=") && !window.location.search.includes("promo="),
  );
  const referralPage = page.locator(".referral-page");
  await referralPage.waitFor({ state: "visible" });
  const referralText = await referralPage.innerText();
  assert.match(referralText, new RegExp(REFERRAL_INVITER_NAME, "u"), "Referral inviter disappeared after strip.");
  assert.match(referralText, new RegExp(REFERRAL_CODE, "iu"), "Referral code disappeared after strip.");

  await page.locator("header .landing-brand").first().click();
  await page.locator(".landing-hero").waitFor({ state: "visible" });
  assert.equal(await referralPage.count(), 0, "Immediate logo click on stripped referral page stayed on referral.");
  await page.goBack({ waitUntil: "networkidle" });
  await referralPage.waitFor({ state: "visible" });
  assert.match(await referralPage.innerText(), new RegExp(REFERRAL_INVITER_NAME, "u"), "Back from logo lost referral.");

  await page.reload({ waitUntil: "networkidle" });
  await referralPage.waitFor({ state: "visible" });
  const reloadedReferralText = await referralPage.innerText();
  assert.match(reloadedReferralText, new RegExp(REFERRAL_INVITER_NAME, "u"), "Referral inviter lost on reload.");
  assert.match(reloadedReferralText, new RegExp(REFERRAL_CODE, "iu"), "Referral code lost on reload.");

  const savedCodes = await page.evaluate(() => ({
    href: window.location.href,
    ref: window.localStorage.getItem("openbot.referral-code.v1"),
    promo: window.localStorage.getItem("openbot.promotion-code.v1"),
  }));
  assert.equal(savedCodes.href.includes(REFERRAL_CODE), false);
  assert.equal(savedCodes.href.includes("TEST20"), false);
  assert.match(savedCodes.ref ?? "", new RegExp(REFERRAL_CODE, "u"));
  assert.match(savedCodes.promo ?? "", /TEST20/u);

  const [newTab] = await Promise.all([
    context.waitForEvent("page"),
    page.evaluate((origin) => {
      window.open(`${origin}/download`, "_blank");
    }, PREVIEW_ORIGIN),
  ]);
  await newTab.waitForLoadState("networkidle");
  const newTabReferrer = await newTab.evaluate(() => document.referrer);
  assert.equal(newTabReferrer.includes(REFERRAL_CODE), false, `Referral code leaked in referrer: ${newTabReferrer}`);
  assert.equal(newTabReferrer.includes("TEST20"), false, `Promo code leaked in referrer: ${newTabReferrer}`);
  await newTab.close();

  await page.locator(".referral-actions a[href='/download']").click();
  await page.waitForURL(`${PREVIEW_ORIGIN}/download`);
  await page.goBack({ waitUntil: "networkidle" });
  await referralPage.waitFor({ state: "visible" });
  const backHref = await page.evaluate(() => window.location.href);
  assert.equal(backHref.includes(REFERRAL_CODE), false, `Referral code reappeared on Back: ${backHref}`);
  assert.equal(backHref.includes("TEST20"), false, `Promo code reappeared on Back: ${backHref}`);
  assert.match(await referralPage.innerText(), new RegExp(REFERRAL_INVITER_NAME, "u"), "Referral page lost on Back.");

  await page.locator("header .landing-brand").first().click();
  await page.locator(".landing-hero").waitFor({ state: "visible" });
  assert.equal(await referralPage.count(), 0, "Logo navigation to / stayed on referral page.");

  await page.goto(`${PREVIEW_ORIGIN}/?ref=zzzzzzzz`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => !window.location.search.includes("ref="));
  await page.locator(".landing-hero").waitFor({ state: "visible" });
  assert.equal(await referralPage.count(), 0, "Unknown referral code showed previous inviter.");
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".landing-hero").waitFor({ state: "visible" });
  assert.equal(await referralPage.count(), 0, "Reload after unknown referral code showed previous inviter.");

  await page.goto(`${PREVIEW_ORIGIN}/for/agencies`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => Array.isArray(window.__capturedFbq));
  await page.evaluate(() => {
    window.history.pushState(window.history.state, "", "/join");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await page.waitForURL(`${PREVIEW_ORIGIN}/join`);
  assert.equal(await page.evaluate(() => window["ga-disable-G-61VG1C233D"]), true);
  await page.getByRole("button", { name: "Cookie settings", exact: true }).click();
  const joinDialog = page.getByRole("dialog", { name: "Cookie settings" });
  await joinDialog.waitFor({ state: "visible" });
  await joinDialog.getByRole("button", { name: "Decline all" }).click();
  await joinDialog.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window["ga-disable-G-61VG1C233D"]), true);
  assert.deepEqual((await readCapturedFbq(page)).at(-1), ["consent", "revoke"]);
  assert.deepEqual(pageErrors, []);
  await context.close();

  const mobileCaptured: CapturedCalls = { googleRequests: [], metaRequests: [], downloadRequests: [] };
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    acceptDownloads: true,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });
  await installRoutes(mobileContext, localUrl, mobileCaptured);
  const mobilePage = await mobileContext.newPage();
  await mobilePage.goto(`${PREVIEW_ORIGIN}/download/macos`, { waitUntil: "networkidle" });
  await mobilePage.getByRole("button", { name: "Accept", exact: true }).click();
  await mobilePage.waitForFunction(() => Array.isArray(window.__capturedFbq));
  await mobilePage.locator('a[href="/download/macos/latest"]').first().click();
  const mobileFbq = await readCapturedFbq(mobilePage);
  assert.deepEqual(mobileFbq, [
    ["set", "autoConfig", false, META_PIXEL_ID],
    ["init", META_PIXEL_ID],
    ["track", "PageView"],
  ]);
  await mobileContext.close();

  await mkdir(REPORT_DIR, { recursive: true });
  await writeFile(
    join(REPORT_DIR, "report.json"),
    `${JSON.stringify({ ok: true, desktopDownloads: afterAllDesktopDownloads.length, mobileFbq }, null, 2)}\n`,
  );
  console.log("cookie-consent-e2e passed.");
} finally {
  await browser.close();
  await site.close();
}
