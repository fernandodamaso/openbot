import type { Frame, Page } from "playwright-core";

export async function openTestFrame(
  page: Page,
  options: { name: string; url: string; width: number; height: number },
): Promise<Frame> {
  await page.route(options.url, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html lang="en"><body><div id="root"></div></body></html>',
    }),
  );
  await page.evaluate(async ({ name, url, width, height }) => {
    const frame = document.createElement("iframe");
    frame.name = name;
    frame.width = String(width);
    frame.height = String(height);
    frame.style.cssText = "position:fixed;top:8px;left:8px;z-index:2147483647;border:0";
    const loaded = new Promise<void>((resolve) => {
      frame.onload = () => resolve();
    });
    frame.src = url;
    document.body.append(frame);
    await loaded;
  }, options);
  const frame = page.frame({ name: options.name });
  if (!frame) throw new Error(`The test frame ${options.name} did not open.`);
  return frame;
}

export async function removeTestFrame(page: Page, { name, url }: { name: string; url: string }): Promise<void> {
  await page.locator(`iframe[name="${name}"]`).evaluateAll((frames) => {
    for (const frame of frames) frame.remove();
  });
  await page.unroute(url);
}
