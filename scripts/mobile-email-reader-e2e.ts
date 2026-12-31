import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import {
  emailReaderDocument,
  preparedEmailReaderDocument,
  showEmailPictures,
} from "../apps/mobile/src/features/email/components/email-reader-document";
import { checkReaderScript } from "./build-mobile-email-reader";

const root = resolve(import.meta.dirname, "..");
const out = resolve(root, ".openbot-build/mobile-email-reader");
const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const site = "https://example.invalid";
const link = `${site}/survey/${"ab".repeat(300)}`;
const newsletter = `</script><script>parent.document.title="unsafe"</script><form><input></form>
  <iframe src="${site}/blocked"></iframe>
  <style>td{padding:24px;background-image:url(${site}/background.png)}</style>
  <table style="width:640px;min-width:640px"><tr><td>
    <img alt="Logo" src="http://example.invalid/logo.png" width="36">
    <h2>How is it going?</h2>
    <a style="display:inline-block;padding:12px;background:#123456;color:white" href="${link}">Take the survey</a>
    <p><a href="mailto:test@example.invalid?subject=Feedback">Reply</a></p>
    <img width="42" src="cid:test"><img width="42" src="cid:test">
    <div style="position:absolute;left:9999px;width:1px;height:1px"></div>
  </td></tr></table>`;
const darkModeMail = `<style>h2,p{color:#202124}@media ( prefers-color-scheme : dark ){p{color:#e8eaed!important}.light{display:none}}</style>
  <style media="(prefers-color-scheme: dark)">h2{color:#ffffff}</style>
  <style>:root,body{color-scheme:light dark}b{color:light-dark(#202124,#e8eaed)}</style>
  <style>i{color:#e8eaed}@media screen and (prefers-color-scheme:light){i{color:#202124}}</style>
  <h2>Invoice</h2><p>Ready (prefers-color-scheme: dark)</p><b>Total</b><i>Due</i><span class="light">Logo</span>`;
const lessCommonPictures = {
  "srcset only": `<p>Hello</p><img alt="Logo" srcset="${site}/first.png 1x, ${site}/second.png 2x">`,
  "picture source only": `<p>Hello</p><picture><source srcset="${site}/first.png"><img alt="Logo"></picture>`,
  "inside a form": `<form action="${site}"><p>Hello</p><img src="${site}/first.png"><input><button>Go</button></form>`,
};

declare global {
  interface Window {
    readerEvents: string[];
    openbotEmail: {
      receivePicture(id: string, data: string): void;
      showPictures(source: string): void;
    };
  }
}

await mkdir(out, { recursive: true });
await checkReaderScript();
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, isMobile: true });
  page.setDefaultTimeout(4000);
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    requests.push(route.request().url());
    if (route.request().headers().referer) errors.push("Picture sent a referrer");
    return route.fulfill({ contentType: "image/png", body: Buffer.from(pixel, "base64") });
  });
  const bridge = `<script>window.readerEvents=[];window.ReactNativeWebView={postMessage:s=>window.readerEvents.push(s)}</script>`;
  const html = emailReaderDocument(newsletter, "Message");
  await page.setContent(html.replace("<head>", `<head>${bridge}`));
  await page.waitForFunction(() => window.readerEvents.some((value) => /^size:[1-9]\d*:1$/u.test(value)));
  const frame = page.frameLocator("iframe");
  assert.equal(await frame.locator("form,input,script,iframe").count(), 0);
  assert.equal(await page.title(), "");
  assert.equal(await frame.locator("h2").innerText(), "How is it going?");
  const action = frame.getByRole("link", { name: "Take the survey" });
  assert.equal(await action.evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(18, 52, 86)");
  assert.equal(
    await frame
      .locator("body")
      .innerText()
      .then((text) => text.includes(link)),
    false,
  );
  await action.click();
  await frame.getByRole("link", { name: "Reply" }).click();
  const events = await page.evaluate(() => window.readerEvents);
  assert(events.includes(`link:${link}`));
  assert(events.includes("link:mailto:test@example.invalid?subject=Feedback"));
  assert(events.includes("inline:test"));
  await page.evaluate((uri) => window.openbotEmail.receivePicture("test", uri), `data:image/png;base64,${pixel}`);
  await frame.locator('img[src^="data:"]').last().waitFor();
  await page.setViewportSize({ width: 375, height: 640 });
  await page.waitForFunction(() => document.querySelector("iframe")?.clientWidth === 375);
  assert.deepEqual(requests, []);
  await page.screenshot({ path: resolve(out, "newsletter.png") });
  await page.evaluate(showEmailPictures(newsletter));
  await frame.locator('img[alt="Logo"]').waitFor();
  await page.waitForFunction(
    () => document.querySelector("iframe")?.contentDocument?.querySelectorAll('img[src^="data:"]').length === 2,
  );
  assert.deepEqual(requests.sort(), [`${site}/background.png`, `${site}/logo.png`]);
  const finalEvents = await page.evaluate(() => window.readerEvents);
  assert.equal(finalEvents.filter((value) => value.startsWith("inline:")).length, 1);
  assert(!finalEvents.includes("failed"));
  const prepared = finalEvents.filter((event) => event.startsWith("prepared:"));
  assert.equal(prepared.length, 1);
  const reopened = preparedEmailReaderDocument(prepared[0] ?? "", "Message");
  assert(reopened);
  await page.goto("about:blank");
  await page.setContent(reopened.replace("<head>", `<head>${bridge}`));
  await page.waitForFunction(() => window.readerEvents.some((value) => /^size:[1-9]\d*:1$/u.test(value)));
  assert.equal(await frame.locator("form,input,script,iframe").count(), 0);
  assert.equal(await page.title(), "");
  assert.equal(await frame.locator("h2").innerText(), "How is it going?");
  assert.equal(await action.evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(18, 52, 86)");
  await action.click();
  const cachedEvents = await page.evaluate(() => window.readerEvents);
  assert(cachedEvents.includes(`link:${link}`));
  assert(cachedEvents.includes("inline:test"));
  assert(!cachedEvents.some((event) => event.startsWith("prepared:")));
  assert.deepEqual(requests.sort(), [`${site}/background.png`, `${site}/logo.png`]);
  await page.evaluate(showEmailPictures(newsletter));
  await frame.locator('img[alt="Logo"]').waitFor();
  assert.equal(await page.title(), "");
  for (const [name, source] of Object.entries(lessCommonPictures)) {
    requests.length = 0;
    await page.goto("about:blank");
    await page.setContent(emailReaderDocument(source, "Message").replace("<head>", `<head>${bridge}`));
    await page.waitForFunction(() => window.readerEvents.some((value) => /^size:[1-9]\d*:1$/u.test(value)));
    assert.equal(await frame.locator("form,input,button").count(), 0, name);
    assert.equal(await frame.getByText("Hello").count(), 1, name);
    assert.deepEqual(requests, [], name);
    await page.evaluate(showEmailPictures(source));
    await frame.locator('img[src^="https:"]').waitFor();
    assert.deepEqual(requests, [`${site}/first.png`], name);
  }
  assert.deepEqual(errors, []);
  const darkPage = await browser.newPage({
    viewport: { width: 320, height: 640 },
    isMobile: true,
    colorScheme: "dark",
  });
  await darkPage.setContent(emailReaderDocument(darkModeMail, "Message").replace("<head>", `<head>${bridge}`));
  await darkPage.waitForFunction(() => window.readerEvents.some((value) => /^size:[1-9]\d*:0$/u.test(value)));
  const darkFrame = darkPage.frameLocator("iframe");
  const darkModeColors = await darkFrame
    .locator("h2,p,b,i")
    .evaluateAll((elements) => elements.map((element) => getComputedStyle(element).color));
  await darkPage.screenshot({ path: resolve(out, "dark-mode.png") });
  assert.deepEqual(darkModeColors, Array(4).fill("rgb(32, 33, 36)"));
  assert.equal(await darkFrame.locator(".light").isVisible(), true);
  assert.equal(await darkFrame.locator("p").innerText(), "Ready (prefers-color-scheme: dark)");
  const report = {
    darkModeColors,
    sizes: finalEvents.filter((value) => value.startsWith("size:")),
    cachedSizes: cachedEvents.filter((value) => value.startsWith("size:")),
    requests,
    errors,
  };
  await writeFile(resolve(out, "report.json"), JSON.stringify(report, null, 2));
  process.stdout.write(JSON.stringify(report));
} finally {
  await browser.close();
}
