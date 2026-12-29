import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Page } from "playwright-core";
import { argument } from "./script-arguments";

const out = resolve(import.meta.dirname, "../.openbot-build/unsaved-edits-e2e");
const storybook = argument("storybook");
assert.ok(storybook, "Pass --storybook=<url> with the URL that bun run storybook:static reports.");
const APP = "app--playground";
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

declare global {
  interface Window {
    __unsavedWork?: readonly string[];
  }
}

interface Step {
  form: string;
  step: string;
  unsaved: readonly string[];
}
const steps: Step[] = [];

async function openApp(page: Page): Promise<void> {
  page.setDefaultTimeout(15_000);
  await page.goto(`${storybook}/iframe.html?id=${APP}&viewMode=story`);
  await page.getByRole("button", { name: "Settings", exact: true }).waitFor();
  await page.evaluate(() => {
    const { update } = window.openbot;
    const send = update.setUnsavedWork;
    window.__unsavedWork = [];
    update.setUnsavedWork = (kinds) => {
      window.__unsavedWork = kinds;
      return send(kinds);
    };
  });
}

async function expectUnsaved(
  page: Page,
  form: string,
  step: string,
  unsaved: boolean,
  kind: "edit" | "voice" = "edit",
): Promise<void> {
  const expected = unsaved ? kind : "";
  await page
    .waitForFunction((kinds) => window.__unsavedWork?.join() === kinds, expected, { timeout: 8_000 })
    .catch(async () => {
      const seen = await page.evaluate(() => window.__unsavedWork?.join());
      assert.equal(seen, expected, `${form}: ${step}`);
    });
  steps.push({ form, step, unsaved: unsaved ? [kind] : [] });
}

async function openEmailDialog(page: Page, item: string, title: string) {
  await page.getByRole("button", { name: "Email", exact: true }).click();
  await page.getByRole("button", { name: "New email" }).first().click();
  await page
    .getByRole("button", { name: /^Template:/ })
    .last()
    .click();
  await page.getByRole("menuitem", { name: item }).click();
  return page.getByRole("dialog", { name: title });
}

async function checkTemplate(page: Page): Promise<void> {
  const form = "email template";
  const dialog = await openEmailDialog(page, "Manage templates…", "Email templates");
  await dialog.getByRole("button", { name: "Customize" }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expectUnsaved(page, form, "saved", false);
  await dialog.getByLabel("Design").selectOption("banner");
  await expectUnsaved(page, form, "design changed", true);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expectUnsaved(page, form, "design saved", false);
  await dialog.getByLabel("Design").selectOption("letter");
  await expectUnsaved(page, form, "design changed again", true);
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expectUnsaved(page, form, "discarded", false);
}

async function checkSignature(page: Page): Promise<void> {
  const form = "email signature";
  const dialog = await openEmailDialog(page, "Manage signatures…", "Signatures");
  const byDefault = dialog.getByRole("switch").first();
  await byDefault.press("Space");
  await expectUnsaved(page, form, "default changed", true);
  await byDefault.press("Space");
  await expectUnsaved(page, form, "default changed back", false);
  await dialog.getByRole("tab", { name: "Card" }).click();
  await expectUnsaved(page, form, "type changed", true);
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expectUnsaved(page, form, "discarded", false);
}

async function openServerSettings(page: Page) {
  await page.getByRole("button", { name: "Open server menu for Local" }).click();
  await page
    .getByRole("menuitem", { name: /settings/i })
    .first()
    .click();
}

async function checkServerLogo(page: Page): Promise<void> {
  const form = "server logo";
  await openServerSettings(page);
  await page.getByRole("button", { name: "Add server logo" }).waitFor();
  await page
    .getByLabel("Server logo", { exact: true })
    .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PIXEL });
  await expectUnsaved(page, form, "logo chosen", true);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expectUnsaved(page, form, "reset", false);
}

async function checkProviderVariables(page: Page): Promise<void> {
  const form = "provider variables";
  await openServerSettings(page);
  await page.getByRole("tab", { name: "Providers", exact: true }).click();
  await page
    .getByRole("button", { name: /Claude/ })
    .last()
    .click();
  await page.getByRole("button", { name: "Add variable" }).click();
  await expectUnsaved(page, form, "row added", true);
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expectUnsaved(page, form, "discarded", false);
}

async function checkTasksDictation(page: Page): Promise<void> {
  const form = "Threads page dictation";
  await page.getByRole("button", { name: "Threads", exact: true }).click();
  await page.getByRole("button", { name: "Create prompt with voice" }).last().click();
  await expectUnsaved(page, form, "recording", true, "voice");
  await page.getByRole("button", { name: "Cancel voice recording" }).click();
  await expectUnsaved(page, form, "cancelled", false);
}

async function checkEmailDictation(page: Page): Promise<void> {
  const form = "email dictation";
  await page.getByRole("button", { name: "Email", exact: true }).click();
  await page.getByRole("button", { name: "New email" }).first().click();
  await page.getByRole("button", { name: "Dictate", exact: true }).click();
  await expectUnsaved(page, form, "recording", true, "voice");
  await page.getByRole("button", { name: "Stop voice recording" }).click();
  await expectUnsaved(page, form, "text in the email", false);
}

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
try {
  const results = await Promise.allSettled(
    [
      checkTemplate,
      checkSignature,
      checkServerLogo,
      checkProviderVariables,
      checkTasksDictation,
      checkEmailDictation,
    ].map(async (check) => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      try {
        await openApp(page);
        await check(page);
      } catch (error) {
        await page.screenshot({ path: resolve(out, `${check.name}.png`) });
        throw error;
      }
    }),
  );
  const failures = results.flatMap((result) => (result.status === "rejected" ? [String(result.reason)] : []));
  writeFileSync(resolve(out, "report.json"), `${JSON.stringify({ steps, failures }, null, 2)}\n`);
  assert.deepEqual(failures, []);
  process.stdout.write(`PASS ${steps.length} steps. Report: ${resolve(out, "report.json")}\n`);
} finally {
  await browser.close();
}
