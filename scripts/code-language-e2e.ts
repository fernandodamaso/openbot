import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { translateFor } from "@openbot/i18n";
import type { Locator } from "playwright-core";
import { storybookCheck } from "./storybook-check";

const snippet = `export async function churnBatch() {
  const flavor = await getFlavor("pistachio");
  const base = await dairy.fetch({ flavor });
  await freezer.store(base, { temp: "-14C" });
  return base.gallons;
}`;
const component = "packages/ui/src/features/conversation/CodeBlock.tsx";
const bytes = await readFile(join(import.meta.dirname, "..", component));
const codeBlock = { path: component, sha256: createHash("sha256").update(bytes).digest("hex") };
const copy = translateFor("en")("chat.code.copy");

interface Reading {
  text: string;
  expected: string;
  visible: boolean;
}

interface StoryCheck {
  id: string;
  url: string;
  screenshot?: string;
  visibleText?: string;
  pageErrors: string[];
  errors: string[];
  observations: Reading[];
  passed: boolean;
}

const cases: StoryCheck[] = [];
await storybookCheck(
  "code-language-e2e",
  { codeBlock, cases },
  async (browser, story, output) => {
    async function check(slug: string, label: string, content: string, framed: boolean) {
      const id = `conversation-messagebody--${slug}`;
      const url = story(id);
      const result: StoryCheck = { id, url, errors: [], observations: [], pageErrors: [], passed: false };
      cases.push(result);
      const page = await browser.newPage({ viewport: { width: 1200, height: 860 } });
      page.on("pageerror", (e) => result.pageErrors.push(e.message));
      page.setDefaultTimeout(15000);
      async function read(element: Locator, expected: string) {
        await element.waitFor();
        const text = await element.innerText();
        const visible = await element.isVisible();
        result.observations.push({ visible, text, expected });
        assert(visible);
        assert.equal(text, expected);
      }
      try {
        assert((await page.goto(url))?.ok());
        const block = page.locator(".message-code-block");
        await block.waitFor({ timeout: 45000 });
        await read(block.locator(".message-code-language"), label);
        const lines = block.locator(".message-code-line-source");
        const expected = content.split("\n");
        assert.equal(await lines.count(), expected.length);
        for (const [i, line] of expected.entries()) await read(lines.nth(i), line);
        await read(block.getByRole("button", { name: copy, exact: true }), translateFor("en")("common.copy"));
        if (framed) {
          for (const words of ["Start of sample.", "End of sample."])
            await read(page.getByText(words, { exact: true }), words);
        }
      } catch (error) {
        result.errors.push(error instanceof Error ? error.message : String(error));
      } finally {
        try {
          result.visibleText = await page.locator("body").innerText();
          const file = `${slug}.png`;
          await page.screenshot({ fullPage: true, animations: "disabled", path: join(output, file) });
          result.screenshot = file;
        } finally {
          await page.close();
        }
      }
      result.passed = !result.errors.length && !result.pageErrors.length;
    }
    await check("code-block", "TypeScript", snippet, false);
    for (const [kind, label, rank] of [
      ["ordinary", "MYLANG", 16],
      ["prototype", "__PROTO__", 14],
      ["constructor", "CONSTRUCTOR", 12],
    ] as const) {
      await check(`unknown-${kind}-language`, label, `let rank = ${rank};`, true);
    }
    assert.deepEqual(
      cases.filter((result) => !result.passed).map((result) => result.id),
      [],
    );
  },
  true,
);
