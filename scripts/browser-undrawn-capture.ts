import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { type NativeImage, nativeImage, type WebContents, webContents } from "electron";
import type { BrowserHost } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { waitForPresentedFrame } from "./browser-smoke-frames";

const UNDRAWN = "UnknownVizError";
const SCREENSHOT_LIMIT_MS = 10_000;

async function withRefusedCaptures<A>(
  contents: WebContents,
  refusals: number,
  message: string,
  run: () => Promise<A>,
  onRefusal = () => {},
): Promise<{ result: A; captures: number }> {
  const capturePage = contents.capturePage.bind(contents);
  let captures = 0;
  contents.capturePage = (...area): Promise<NativeImage> => {
    captures += 1;
    if (captures > refusals) return capturePage(...area);
    onRefusal();
    return Promise.reject(new Error(message));
  };
  try {
    return { result: await run(), captures };
  } finally {
    contents.capturePage = capturePage;
  }
}

export async function runUndrawnCaptureScenario(browser: BrowserHost, origin: string): Promise<void> {
  const known = new Set(webContents.getAllWebContents().map((contents) => contents.id));
  const tab = await runCauseEffect(browser.open(origin, "smoke-thread", "smoke-bot"));
  try {
    const contents = webContents.getAllWebContents().find((candidate) => !known.has(candidate.id));
    assert(contents, "The browser tab has no web contents.");
    await waitForPresentedFrame(contents);
    const screenshot = () => runCauseEffect(browser.screenshot(tab.id));
    const failure = (capture = screenshot) =>
      capture().then(
        () => "no failure",
        (error) => String(error),
      );

    const drawnLate = await withRefusedCaptures(contents, 2, UNDRAWN, screenshot);
    const size = nativeImage.createFromDataURL(drawnLate.result).getSize();
    assert(drawnLate.captures >= 3, `The screenshot asked for ${drawnLate.captures} captures.`);
    assert(size.width > 0 && size.height > 0, "The screenshot after two refusals is empty.");

    const otherError = await withRefusedCaptures(contents, 1, "Capture is not allowed", failure);
    assert.match(otherError.result, /Capture is not allowed/);
    assert.equal(otherError.captures, 1);

    const startedAt = Date.now();
    const neverDrawn = await withRefusedCaptures(contents, Number.POSITIVE_INFINITY, UNDRAWN, failure);
    const neverDrawnMs = Date.now() - startedAt;
    assert.match(neverDrawn.result, /UnknownVizError/);
    assert(neverDrawnMs < SCREENSHOT_LIMIT_MS, `The refused screenshot took ${neverDrawnMs} ms.`);

    const { elements } = await runCauseEffect(browser.snapshot(tab.id));
    const element = elements.find(({ name }) => name === "Task");
    assert(element, "The page has no Task field.");
    let left: Promise<void> | undefined;
    const changedPage = await withRefusedCaptures(
      contents,
      1,
      UNDRAWN,
      () =>
        failure(() =>
          runCauseEffect(
            browser.screenshot(tab.id, {
              kind: "ref",
              ref: element.ref,
              revision: Number(element.ref.split(":", 1)[0]),
            }),
          ),
        ),
      () => {
        left = contents.loadURL(`${origin}/child`);
      },
    );
    await left;
    assert.notEqual(changedPage.result, "no failure");

    const folder = ".openbot-build/browser-undrawn-capture";
    await mkdir(folder, { recursive: true });
    await writeFile(
      `${folder}/report.json`,
      `${JSON.stringify(
        {
          drawnLate: { captures: drawnLate.captures, size },
          otherError: { captures: otherError.captures, error: otherError.result },
          neverDrawn: { captures: neverDrawn.captures, ms: neverDrawnMs, error: neverDrawn.result },
          changedPage: { captures: changedPage.captures, error: changedPage.result },
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await runCauseEffect(browser.close(tab.id));
  }
}
