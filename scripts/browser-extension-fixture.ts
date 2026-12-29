import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { isString } from "@openbot/contracts/runtime-values";
import type { Worker } from "playwright-core";

export const htmlPage = (body: string) =>
  new Response(`<!doctype html><meta charset="utf-8">${body}`, { headers: { "content-type": "text/html" } });

export async function buildTestExtension(
  out: string,
  name: string,
  workerSource: string,
  { define, manifest = {} }: { define?: Record<string, string>; manifest?: DynamicRecord } = {},
): Promise<string> {
  rmSync(out, { recursive: true, force: true });
  const extension = resolve(out, "extension");
  mkdirSync(extension, { recursive: true });
  const entry = resolve(out, "entry.ts");
  writeFileSync(entry, workerSource);
  const built = await Bun.build({
    entrypoints: [entry],
    outdir: extension,
    naming: "background.js",
    target: "browser",
    ...(define && { define }),
  });
  assert.ok(built.success, built.logs.map(String).join("\n"));
  writeFileSync(
    resolve(extension, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name,
      version: "1.0.0",
      permissions: ["debugger", "tabs", "tabGroups", "storage"],
      background: { service_worker: "background.js", type: "module" },
      ...manifest,
    }),
  );
  return extension;
}

export const extensionFlags = (extension: string) => [
  `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`,
];

export async function extensionTabId(worker: Worker, url: string): Promise<string> {
  const tabId = await worker.evaluate<unknown>(
    `chrome.tabs.query({ url: ${JSON.stringify(url)} }).then(([tab]) => String(tab?.id))`,
  );
  assert.ok(isString(tabId));
  return tabId;
}
