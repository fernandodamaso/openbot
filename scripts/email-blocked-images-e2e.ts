import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Page } from "playwright-core";
import { dockStoryOptions } from "./browser-fixture";

const OUT = resolve(import.meta.dirname, "../.openbot-build/email-blocked-images-e2e");
const { storybook, browserExecutable } = dockStoryOptions();
const STORY = "features-email--blocked-pictures";
const IMAGE_ORIGIN = "https://img.example.test/";
const TEST_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="44"><rect width="180" height="44" rx="6" fill="#2563eb"/></svg>';
const EXPECTED_LABELS = [
  "Northwind Status",
  "Security banner",
  "Hero banner",
  "Open alert",
  "Audit log",
  "Full report",
  "Status",
  "Docs",
];
const REMOTE_FILES = [
  "arrow.png",
  "audit-a.png",
  "audit-b.png",
  "banner.png",
  "branch.png",
  "brand-dark.png",
  "brand.png",
  "cta.png",
  "docs.png",
  "env.png",
  "hero.png",
  "repo.png",
  "status.png",
  "track.gif",
];

const checks: string[] = [];
const requests: string[] = [];

const mailFrame = (page: Page) => page.frameLocator("iframe.email-html-frame");

function visibleBrokenImages(page: Page) {
  return mailFrame(page)
    .locator("img")
    .evaluateAll((nodes) =>
      nodes
        .filter((node) => node instanceof (node.ownerDocument.defaultView ?? window).HTMLImageElement)
        .filter((node) => node.checkVisibility() && !(node.complete && node.naturalWidth > 0))
        .map((node) => node.alt),
    );
}

async function verifyBlockedState(page: Page) {
  const mail = mailFrame(page);
  await mail.getByText("Review the token and create a new one.").waitFor();
  await mail.getByRole("img", { name: "Inline badge" }).and(mail.locator('img[src^="data:"]')).waitFor();
  await mail.getByText("Verification seal", { exact: true }).waitFor({ state: "visible" });
  await page.screenshot({ path: resolve(OUT, "blocked.png") });

  assert.deepEqual(await visibleBrokenImages(page), [], "Blocked images must not show as broken images.");
  for (const cellText of ["northwind/web", "release/v2", "production"]) {
    const box = await mail.getByRole("cell", { name: cellText, exact: true }).boundingBox();
    assert.ok(box && box.height <= 32, `Row "${cellText}" stretched to ${box?.height} px.`);
  }
  assert.equal(await mail.getByText("-icon-badge").count(), 0);
  assert.equal(await mail.getByText("arrow-icon").count(), 0);
  assert.equal(await mail.getByText("Northwind Status dark").count(), 0);
  checks.push("Blocked images show no broken icons, keep narrow icon rows compact, and respect sender display:none.");

  const bannerBox = await mail.getByText("Security banner", { exact: true }).boundingBox();
  assert.ok(
    bannerBox && bannerBox.height >= 13 && bannerBox.height <= 32,
    "Wide-cell 100% image stretched vertically.",
  );
  for (const text of [...EXPECTED_LABELS, "Verification seal"]) {
    const box = await mail.getByText(text, { exact: true }).boundingBox();
    assert.ok(box && box.height >= 13 && box.height <= 32, `Fallback "${text}" is not one readable line.`);
  }
  const linkStyles = await mail
    .locator('[data-openbot-image-fallback="link"]')
    .evaluateAll((nodes) => nodes.map((node) => node.textContent));
  assert.deepEqual(linkStyles, ["Open alert", "Audit log", "Full report", "Status", "Docs"]);
  assert.equal(await mail.getByText("Inline badge").isVisible(), false);
  assert.deepEqual(requests, [], "No remote image may be requested while pictures are blocked.");
  checks.push("Fallback labels render on one readable line, style multi-image links, and make no remote requests.");
}

async function verifyBlockedLink(page: Page) {
  await page.evaluate(() => {
    window.openbot.openUrl = async (url) => {
      document.documentElement.dataset.openedUrl = url;
    };
  });
  await mailFrame(page).getByRole("link", { name: "Open alert", exact: true }).click();
  await page.locator('html[data-opened-url="https://example.test/alert/42"]').waitFor({ state: "attached" });
  checks.push("A link containing only blocked images opens its target URL.");
}

async function verifyShownPictures(page: Page) {
  await page.getByRole("button", { name: "Show pictures" }).click();
  const mail = mailFrame(page);
  for (const name of ["repo-icon-badge", "branch-icon-badge", "env-icon-badge", "Inline badge", ...EXPECTED_LABELS]) {
    await mail.getByRole("img", { name, exact: true }).waitFor();
  }
  await page.waitForFunction(() =>
    [...(document.querySelector<HTMLIFrameElement>("iframe.email-html-frame")?.contentDocument?.images ?? [])].every(
      (img) => !img.src || (img.complete && img.naturalWidth > 0),
    ),
  );
  await page.screenshot({ path: resolve(OUT, "shown.png") });
  assert.deepEqual(
    [...new Set(requests)].sort(),
    REMOTE_FILES.map((file) => `${IMAGE_ORIGIN}${file}`),
  );
  for (const text of EXPECTED_LABELS) {
    assert.equal(await mail.getByText(text, { exact: true }).count(), 0);
  }
  checks.push("Show pictures loads all remote images and removes their fallback labels.");
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  ...(browserExecutable ? { executablePath: browserExecutable } : { channel: "chrome" }),
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1300 } });
  page.setDefaultTimeout(15_000);
  await page.route(`${IMAGE_ORIGIN}**`, (route) => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: "image/svg+xml", body: TEST_SVG });
  });
  await page.goto(`${storybook}/iframe.html?id=${STORY}&viewMode=story&globals=colorScheme:dark`);
  await page.getByText("Rotate your build token").first().click();
  await verifyBlockedState(page);
  await verifyBlockedLink(page);
  await verifyShownPictures(page);
  writeFileSync(resolve(OUT, "report.json"), JSON.stringify({ passed: true, checks }, null, 2));
  process.stdout.write(`${checks.join("\n")}\n`);
} finally {
  await browser.close();
}
