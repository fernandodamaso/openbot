import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, type Page } from "playwright-core";
import { type E2eCheck, makeRecord } from "./e2e-report";
import { argument } from "./script-arguments";

export const WAIT_MS = 15_000;

interface StoryCheck {
  page: Page;
  check: ReturnType<typeof makeRecord>;
  shot: (name: string) => Promise<void>;
}

export async function selectAgent(page: Page, name: string): Promise<void> {
  await page.locator(".sidebar").getByText(name, { exact: true }).first().click();
  await page.locator(".conversation-header").getByText(name, { exact: true }).first().waitFor({ timeout: WAIT_MS });
}

export async function checkPlaygroundStory(
  options: { name: string; storybookCommand: string; viewport: { width: number; height: number } },
  run: (story: StoryCheck) => Promise<void>,
): Promise<void> {
  const storybook = argument("storybook")?.replace(/\/$/, "");
  const executablePath = argument("browser-executable");
  assert.ok(storybook, `Pass --storybook=<url> from \`${options.storybookCommand}\`.`);
  const directory = resolve(import.meta.dirname, "../.openbot-build", options.name);
  const checks: E2eCheck[] = [];
  const report: { passed: boolean; checks: E2eCheck[]; errors: string[]; error?: string } = {
    passed: false,
    checks,
    errors: [],
  };
  const check = makeRecord(checks);
  mkdirSync(directory, { recursive: true });
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: options.viewport });
    page.on("pageerror", (error) => report.errors.push(error.stack ?? String(error)));
    await page.goto(`${storybook}/iframe.html?id=app--playground&viewMode=story`, { timeout: 120_000 });
    await page.locator(".side-panel-toggle").waitFor({ timeout: 60_000 });
    await run({
      page,
      check,
      shot: async (name) => {
        await page.screenshot({ path: join(directory, `${name}.png`) });
      },
    });
    check("no page errors", report.errors.length === 0, report.errors);
    report.passed = checks.every((entry) => entry.passed);
  } catch (error) {
    report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  } finally {
    await browser.close();
    writeFileSync(join(directory, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    for (const entry of checks) process.stdout.write(`${entry.passed ? "PASS" : "FAIL"} ${entry.name}\n`);
    if (report.error) process.stdout.write(`${report.error}\n`);
    process.stdout.write(`Report: ${join(directory, "report.json")}\n`);
    if (!report.passed) process.exitCode = 1;
  }
}
