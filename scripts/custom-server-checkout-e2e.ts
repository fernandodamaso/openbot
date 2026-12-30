import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parsePricingOrder } from "@openbot/contracts/license";
import { type Browser, chromium } from "playwright-core";

const origin = new URL(process.argv[2] ?? "");
assert(["localhost", "127.0.0.1"].includes(origin.hostname), "Pass the local account service URL.");
const output = resolve(import.meta.dirname, "../.openbot-build/custom-server-checkout");

async function clicksBeforeScripts(browser: Browser) {
  const page = await browser.newPage({ locale: "en-US", reducedMotion: "reduce" });
  page.setDefaultTimeout(30000);
  const selected = () =>
    page
      .locator("input[type=radio]:checked")
      .evaluateAll((inputs) => inputs.map((input) => input.getAttribute("value")));
  const scripts = Promise.withResolvers<void>();
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "script") await scripts.promise;
    await route.continue();
  });
  await page.goto(new URL("/pricing", origin).href, { waitUntil: "commit" });
  await page.getByText("Starter license", { exact: true }).waitFor();
  const initial = await selected();
  for (const name of ["Monthly", "USD", "PLN", "Pro", "Starter license"]) {
    await page.getByText(name, { exact: true }).first().click();
  }
  const waiting = await selected();
  assert.deepEqual(waiting, initial);
  scripts.resolve();
  for (const name of ["Monthly", "PLN", /^Pro/, /^Starter license/]) {
    await page.getByRole("radio", { name, checked: true }).waitFor({ state: "attached" });
  }
  const ready = await selected();
  assert.deepEqual(ready, ["month", "pln", "pro", "starter"]);
  await page.close();
  return { initial, waiting, ready };
}

async function currencyToggleKeyboardAndNodes(browser: Browser) {
  const page = await browser.newPage({ locale: "en-US" });
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(new URL("/pricing", origin).href, { waitUntil: "networkidle" });
  const initialAnimated = await page.locator(".t-digit-group.is-animating").count();
  assert.equal(initialAnimated, 0);
  const currency = page.getByRole("radiogroup", { name: "Currency" });
  const usdLabel = currency.getByText("USD", { exact: true });
  const usdHandle = await usdLabel.elementHandle();
  assert.ok(usdHandle);
  const observer = await page.evaluateHandle(() => {
    const amount = document.querySelector(".order-form-total .order-form-price-amount");
    const sr = amount?.querySelector(".sr-only");
    const digits = amount?.querySelector(".t-digit-group");
    const mismatches: { sr: string | null; digits: string | null }[] = [];
    const watcher = new MutationObserver(() => {
      const srText = sr?.textContent ?? null;
      const digitsText = digits?.textContent ?? null;
      if (srText !== digitsText) mismatches.push({ sr: srText, digits: digitsText });
    });
    if (amount) watcher.observe(amount, { childList: true, characterData: true, subtree: true });
    return {
      stop() {
        watcher.disconnect();
        return mismatches;
      },
    };
  });
  await usdLabel.click();
  await currency.getByRole("radio", { name: "USD", checked: true }).waitFor({ state: "attached" });
  assert.equal(await usdHandle.evaluate((node) => node.isConnected), true);
  const mismatches = await observer.evaluate((handle) => handle.stop());
  await observer.dispose();
  assert.deepEqual(mismatches, []);
  const totalAmount = page.locator(".order-form-total .order-form-price-amount");
  const expectedUsdTotal = await totalAmount.locator(".sr-only").textContent();
  assert.equal(await totalAmount.locator(".t-digit-group").textContent(), expectedUsdTotal);
  const focusedAfterClick = await page.evaluate(() => {
    const active = document.activeElement;
    return active instanceof HTMLInputElement ? active.value : null;
  });
  assert.equal(focusedAfterClick, "usd");
  await page.keyboard.press("ArrowRight");
  await currency.getByRole("radio", { name: "PLN", checked: true }).waitFor({ state: "attached" });
  const focusedAfterFirstArrow = await page.evaluate(() => {
    const active = document.activeElement;
    return active instanceof HTMLInputElement ? active.value : null;
  });
  assert.equal(focusedAfterFirstArrow, "pln");
  await page.keyboard.press("ArrowLeft");
  await currency.getByRole("radio", { name: "USD", checked: true }).waitFor({ state: "attached" });
  const focusedAfterSecondArrow = await page.evaluate(() => {
    const active = document.activeElement;
    return active instanceof HTMLInputElement ? active.value : null;
  });
  assert.equal(focusedAfterSecondArrow, "usd");
  await page.evaluate(() => {
    for (const element of document.querySelectorAll(".t-digit-group.is-animating")) {
      element.classList.remove("is-animating");
    }
  });
  await page.getByText("Pro", { exact: true }).first().click();
  await page.getByRole("radio", { name: /^Pro/, checked: true }).waitFor({ state: "attached" });
  const unchangedLicenseAnimated = await page
    .locator(".order-form-choice", { hasText: "Starter license" })
    .locator(".t-digit-group.is-animating")
    .count();
  assert.equal(unchangedLicenseAnimated, 0);
  assert.deepEqual(errors, []);
  await page.close();
}

const browser = await chromium.launch({ channel: "chrome" });
try {
  const earlyClicks = await clicksBeforeScripts(browser);
  await currencyToggleKeyboardAndNodes(browser);
  const page = await browser.newPage({ locale: "en-US", reducedMotion: "reduce" });
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let available = "uk.object-storage.io";
  const hosts = new Set<string>();
  await page.route(/^https:\/\/[^/]+\.(?:object-storage\.io|vultr\.com)\//, (route) => {
    const host = new URL(route.request().url()).hostname;
    hosts.add(host);
    return host === available ? route.fulfill({ status: 200 }) : route.abort();
  });
  await page.goto(new URL("/pricing", origin).href, { waitUntil: "networkidle" });
  assert.equal(hosts.size, 0);
  await page.getByText("USD", { exact: true }).first().click();
  await page.getByRole("button", { name: "Customize server" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByText("Our team sets up your server after payment. This usually takes 12 hours and can take up to 48 hours.")
    .waitFor();
  const preferred = dialog.getByRole("radio", { name: /London.*Preferred/, checked: true });
  await preferred.waitFor({ state: "attached" });
  assert.equal(hosts.size, 8);
  await dialog.getByText("Amsterdam", { exact: true }).click();
  available = "ca.object-storage.io";
  await dialog.getByRole("button", { name: "Check latency again" }).click();
  await dialog.getByRole("radio", { name: /Montreal.*Preferred/ }).waitFor({ state: "attached" });
  await dialog.getByRole("radio", { name: /Amsterdam/, checked: true }).waitFor({ state: "attached" });
  await dialog.locator('[aria-label="Server size"]').click();
  await page.getByRole("option", { name: /24 vCPU/ }).click();
  await dialog.locator('[aria-label="Extra storage"]').click();
  await page.getByRole("option", { name: /500 GB/ }).click();
  const footer = dialog.locator("footer");
  await footer.getByText("$795", { exact: true }).waitFor();
  await dialog.getByText("London", { exact: true }).click();
  await footer.getByText("$855", { exact: true }).waitFor();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Continue to Stripe" }).click();
  await page.waitForURL((url) => url.pathname === "/app" && url.searchParams.has("configuration"));
  const params = new URL(page.url()).searchParams;
  const request = Object.fromEntries(params);
  const order = parsePricingOrder(params);
  assert.equal(order?.configuration, "LON-01.24.500.usd");
  params.set("currency", "eur");
  assert.equal(parsePricingOrder(params), null);
  assert.deepEqual(request, {
    start: "server",
    plan: "custom",
    configuration: "LON-01.24.500.usd",
    interval: "month",
    currency: "usd",
  });
  assert.deepEqual(errors, []);
  await mkdir(output, { recursive: true });
  await writeFile(
    resolve(output, "request.json"),
    JSON.stringify({ earlyClicks, locations: hosts.size, request }, null, 2),
  );
} finally {
  await browser.close();
}
