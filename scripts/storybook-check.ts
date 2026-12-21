import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type Browser, chromium } from "playwright-core";

export async function storybookCheck<T extends object>(
  name: string,
  report: T,
  run: (browser: Browser, story: (id: string) => string, output: string) => Promise<void>,
  phased = false,
) {
  const { values } = parseArgs({
    options: { storybook: { type: "string" }, phase: { type: "string" }, "browser-executable": { type: "string" } },
  });
  assert(values.storybook, "Supply the Storybook address with --storybook.");
  const origin = new URL(values.storybook);
  assert(["https:", "http:"].includes(origin.protocol));
  const phase = values.phase;
  if (phased) assert(phase === "after" || phase === "before", "Specify --phase=before or --phase=after.");
  const output = join(import.meta.dirname, "..", ".openbot-build", name, phased && phase ? phase : "");
  await mkdir(output, { recursive: true });
  const story = (id: string) => {
    const url = new URL("iframe.html", origin);
    url.search = new URLSearchParams({ id, viewMode: "story" }).toString();
    return url.href;
  };
  let passed = false;
  let error: string | null = null;
  try {
    const executablePath = values["browser-executable"];
    const browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
    try {
      await run(browser, story, output);
    } finally {
      await browser.close();
    }
    passed = true;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    process.exitCode = 1;
  } finally {
    const data = { ...report, passed, phase, storybook: origin.href, error };
    const path = join(output, "report.json");
    await writeFile(path, JSON.stringify(data, null, 2));
    process.stdout.write(`${passed ? "PASS" : "FAIL"} ${path}\n`);
    if (error) process.stderr.write(`${error}\n`);
  }
}
