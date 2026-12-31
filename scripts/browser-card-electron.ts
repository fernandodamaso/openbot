import assert from "node:assert/strict";
import { readdir, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { redactText } from "@openbot/logging";
import { Effect } from "effect";
import { app, type BrowserWindow, nativeImage, type WebContents, type WebFrameMain, webContents } from "electron";
import { z } from "zod";
import { BrowserHost } from "../src/backend/browser-host";
import { type BrowserCardFill, type BrowserCardVault, cardFillKey } from "../src/backend/browser-tool-actions";
import { BROWSER_DYNAMIC_TOOLS } from "../src/backend/browser-tools";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { DynamicToolCallParams, DynamicToolResult } from "../src/backend/protocol";
import type { VaultCardSecret } from "../src/backend/vault-items";
import {
  argument,
  browserToolParams,
  destroyFixture,
  fixturePaths,
  fixtureProgress,
  hiddenFixtureWindow,
  launchFixture,
  listenOnLoopback,
  writeFixtureReport,
} from "./browser-electron-fixture";
import { parseBrowserToolText } from "./browser-snapshot-text";

const { fixtureRoot, reportPath } = fixturePaths();
const runId = argument("run-id");

const CARD: VaultCardSecret = {
  number: "4242424242424242",
  securityCode: "737",
  expMonth: 3,
  expYear: 2030,
  nameOnCard: "Ada Lovelace",
};
const CARD_ID = "card-fixture";
const CHECKOUT = "https://checkout.openbot.test";
const SCRIPTED = "https://scripted.openbot.test";
const SHOP = "https://shop.openbot.test";
const PAYMENTS = "https://payments.cardfixture.test";
const BANK = "https://bank.bankfixture.test";
const HIDDEN_PAIRS = [
  ["number", "number-dots"],
  ["code", "code-dots"],
  ["month", "month-dots"],
  ["echo", "echo-dots"],
  ["split", "split-dots"],
  ["drawn", "drawn-dots"],
  ["copy", "number-dots"],
] as const;
const RANDOM_ID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gu;
const DOT_HEIGHT_SLACK = 3;
const SCALE_MARKER_LEFT = 760;

const snapshotSchema = z.object({
  tabId: z.string(),
  revision: z.number(),
  title: z.string(),
  elements: z.array(z.object({ ref: z.string(), name: z.string(), tag: z.string().optional() })),
});
const fillSchema = z.object({
  filled: z.array(z.string()),
  unconfirmed: z.array(z.string()).optional(),
  snapshot: snapshotSchema.omit({ elements: true }),
});

async function savedVideoData(contents: WebContents): Promise<void> {
  const folder = join(fixtureRoot, "downloads");
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    contents.invalidate();
    const names = (await readdir(folder)).filter((name) => name.endsWith(".webm"));
    const sizes = await Promise.all(names.map(async (name) => (await stat(join(folder, name))).size));
    if (sizes.some((size) => size > 0)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("The recording has no video data.");
}

const { phase, recordCases, passedReport, reportFailure } = fixtureProgress(runId);
const formats: Record<string, string> = {};
let sequence = 0;
const params = browserToolParams("card", { ownerAgentId: "card-agent", threadId: "card-thread", turnId: "card-turn" });

function checkoutForm(kind: "selects" | "expiry", method = "post"): string {
  const months = Array.from(
    { length: 12 },
    (_, index) =>
      `<option value="${String(index + 1).padStart(2, "0")}">${String(index + 1).padStart(2, "0")} - ${new Date(Date.UTC(2000, index, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" })}</option>`,
  ).join("");
  const years = Array.from({ length: 10 }, (_, index) => `<option>${2026 + index}</option>`).join("");
  return `<form method="${method}" action="/pay">
    ${kind === "selects" ? '<label>Name on card<input id="name" autocomplete="cc-name"></label>' : ""}
    <label>Card number<input id="number" inputmode="numeric" autocomplete="cc-number"></label>
    <label>Security code<input id="code" inputmode="numeric" autocomplete="cc-csc"></label>
    ${
      kind === "selects"
        ? `<label>Expiry month<select id="month"><option value="">Month</option>${months}</select></label>
    <label>Expiry year<select id="year"><option value="">Year</option>${years}</select></label>`
        : '<label>Expiry date<input id="expiry" placeholder="MM / YY"></label>'
    }
    <button type="button">Pay</button>
  </form>
  <script>
  document.addEventListener('input', (event) => {
    if (event.target instanceof HTMLInputElement) event.target.dataset.trusted = String(event.isTrusted);
    if (event.target.id === 'number') document.title = 'Card ' + event.target.value;
  });
  </script>`;
}

function watchedCheckout(): string {
  const digits = "0000000000000000";
  const box = (top: number, left = 20) => `position:absolute;top:${top}px;left:${left}px;margin:0`;
  const dots = "-webkit-text-security:disc";
  return `<style>
    body { margin: 0; font: 20px monospace; background: #fff; color: #000; }
    input, select { width: 300px; height: 30px; box-sizing: border-box; border: 1px solid #000; font: inherit; outline: none; caret-color: transparent; background: #fff; color: #000; }
    p { width: 300px; height: 30px; }
    p span { float: left; }
  </style>
  <input id="number" aria-label="Card number" autocomplete="cc-number" style="${box(10)}">
  <input id="number-dots" value="${digits}" style="${box(10, 400)};${dots}">
  <input id="code" aria-label="Security code" autocomplete="cc-csc" style="${box(50)}">
  <input id="code-dots" value="000" style="${box(50, 400)};${dots}">
  <select id="month" aria-label="Expiry month" style="${box(90)}"><option></option>${Array.from({ length: 12 }, (_, index) => `<option>${String(index + 1).padStart(2, "0")}</option>`).join("")}</select>
  <select id="month-dots" style="${box(90, 400)};${dots}"><option>00</option></select>
  <p id="echo" style="${box(130)}"></p><p id="echo-dots" style="${box(130, 400)};${dots}">0000 0000 0000 0000</p>
  <p id="split" style="${box(170)}"></p><p id="split-dots" style="${box(170, 400)};${dots}">${[...digits].map((digit) => `<span>${digit}</span>`).join("")}</p>
  <svg style="${box(210)}" width="300" height="30"><text id="drawn" x="0" y="20"></text></svg>
  <svg style="${box(210, 400)}" width="300" height="30"><text id="drawn-dots" x="0" y="20" style="${dots}">${digits}</text></svg>
  <input id="copy" aria-label="Repeated number" style="${box(250)}">
  <div style="${box(10, SCALE_MARKER_LEFT)};width:30px;height:30px;background:#f0f"></div>
  <input id="open" aria-label="Notes" value="12 Elm Street" style="${box(290)}">
  <iframe id="bank" title="Bank check" style="${box(330)};width:600px;height:200px;border:0"></iframe>
  <script>
    const number = document.getElementById('number');
    number.addEventListener('input', () => {
      document.getElementById('echo').textContent = number.value.replace(/(....)(?=.)/g, '$1 ');
      document.getElementById('drawn').textContent = number.value;
      document.getElementById('copy').value = number.value;
      document.getElementById('split').replaceChildren(...[...number.value].map((digit) => Object.assign(document.createElement('span'), { textContent: digit })));
    });
  </script>`;
}

function page(body: string): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><title>Checkout</title></head><body>${body}</body></html>`,
    {
      headers: { "Content-Type": "text/html" },
    },
  );
}

const server = createServer((_request, response) => {
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.end(`<!doctype html><title>Checkout</title>${checkoutForm("selects")}`);
});

let browser: BrowserHost | undefined;
let window: BrowserWindow | undefined;

void launchFixture(fixtureRoot, main);

async function main(): Promise<void> {
  phase("entry-start");
  try {
    const fixturePort = await listenOnLoopback(server);
    const httpOrigin = `http://127.0.0.1:${fixturePort}`;
    await app.whenReady();
    window = hiddenFixtureWindow();
    browser = new BrowserHost(window, join(fixtureRoot, "downloads"), join(fixtureRoot, "tabs.json"));
    const host = browser;

    phase("https-fixtures");
    const seed = await runCauseEffect(host.open(`${httpOrigin}/seed`, "card-thread", "card-agent"));
    const seedContents = webContents.getAllWebContents().find((contents) => contents.getURL() === seed.url);
    assert(seedContents, "Missing fixture session.");
    const protocol = seedContents.session.protocol;
    protocol.handle("https", (request) => {
      const url = new URL(request.url);
      if (url.origin === PAYMENTS && url.pathname === "/watched") return page(watchedCheckout());
      if (url.origin === PAYMENTS) return page(checkoutForm("expiry"));
      if (url.origin === BANK)
        return page(
          '<body style="margin:0;background:#0a0"><input id="sms" aria-label="Bank code" style="position:absolute;top:10px;left:10px;width:200px;height:40px">',
        );
      if (url.origin !== CHECKOUT && url.origin !== SCRIPTED && url.origin !== SHOP)
        return new Response("Not found", { status: 404 });
      if (url.pathname === "/framed")
        return page(
          `<label>Name on card<input id="name" autocomplete="cc-name"></label><iframe title="Card frame" src="${PAYMENTS}/fields" width="500" height="300"></iframe>`,
        );
      if (url.pathname === "/watched") return page(watchedCheckout());
      if (url.pathname === "/watched-frame")
        return page(
          `<body style="margin:0"><iframe title="Card frame" src="${PAYMENTS}/watched" style="border:0;width:800px;height:560px"></iframe>`,
        );
      if (url.pathname === "/same-origin")
        return page('<iframe title="Card frame" src="/checkout" width="600" height="400"></iframe>');
      if (url.pathname === "/opaque-and-plain")
        return page(
          `${checkoutForm("expiry")}<iframe title="Card frame" sandbox="allow-scripts allow-forms" src="${PAYMENTS}/fields" width="500" height="300"></iframe>`,
        );
      if (url.pathname === "/opaque")
        return page(
          `<iframe title="Card frame" sandbox="allow-scripts allow-forms" src="${PAYMENTS}/fields" width="500" height="300"></iframe>`,
        );
      if (url.pathname === "/get") return page(checkoutForm("selects", "get"));
      if (url.pathname === "/next") return page("<h1>Order placed</h1>");
      return page(checkoutForm("selects"));
    });
    await runCauseEffect(host.close(seed.id));

    const approvedSites = new Map<string, Set<string>>();
    const approvals: Array<{ page: string; frames: readonly string[] }> = [];
    const charges: Array<{ amountCents: number | null; item: string }> = [];
    const notices: string[] = [];
    let ownerAnswer = true;
    let limitCents = 0;
    let approvedFill: string | null = null;
    const cardVault: BrowserCardVault = {
      secret: (cardId) => (cardId === CARD_ID ? CARD : null),
      allow: (fill: BrowserCardFill, alreadyCharged) =>
        Effect.sync(() => {
          if (!fill.frames.every((frame) => approvedSites.get(fill.page)?.has(frame))) return false;
          if (alreadyCharged) return true;
          const withinLimit = fill.amountCents !== null && fill.amountCents <= limitCents;
          if (!withinLimit && approvedFill !== cardFillKey(fill)) return false;
          approvedFill = null;
          charges.push({ amountCents: fill.amountCents, item: fill.item });
          return true;
        }),
      charged: ({ item }) => notices.push(item),
      approve: (fill) =>
        Effect.sync(() => {
          const { page, frames } = fill;
          approvals.push({ page, frames });
          if (!ownerAnswer) return false;
          approvedSites.set(page, new Set([...(approvedSites.get(page) ?? []), ...frames]));
          approvedFill = cardFillKey(fill);
          return true;
        }),
    };
    const call = (tool: string, args: DynamicToolCallParams["arguments"]) =>
      runCauseEffect(host.handleDynamicTool(params(tool, args), { cardVault }));
    const text = (result: DynamicToolResult) =>
      result.contentItems.map((item) => (item.type === "inputText" ? item.text : "")).join("\n");
    const failure = (result: DynamicToolResult) => {
      assert(!result.success, "The call succeeded where a refusal was expected.");
      return text(result);
    };
    const assertHidden = (value: string, where: string) => {
      assert(!/4242[\s.-]*4242[\s.-]*4242[\s.-]*4242/u.test(value), `The card number is in ${where}.`);
      const found = /(?<![0-9])737(?![0-9])/u.exec(value.replace(RANDOM_ID, "id"));
      assert(
        !found,
        `The security code is in ${where}: ${found?.input.slice(Math.max(0, found.index - 30), found.index + 30)}`,
      );
    };
    const contentsOf = (url: string) => {
      const contents = webContents.getAllWebContents().find((item) => !item.isDestroyed() && item.getURL() === url);
      assert(contents, "Missing fixture contents.");
      return contents;
    };
    const loaded = async (contents: WebContents, frames = 1) => {
      for (;;) {
        const ready = await Promise.all(
          contents.mainFrame.framesInSubtree.map((frame) =>
            frame.executeJavaScript("document.readyState === 'complete'").catch(() => false),
          ),
        );
        if (ready.length >= frames && ready.every(Boolean)) return;
        await new Promise<void>((resolve) => contents.once("did-frame-finish-load", () => resolve()));
      }
    };
    const open = async (url: string, frames = 1) => {
      const opened = await call("open", { url: `${url}${url.includes("?") ? "&" : "?"}n=${++sequence}` });
      assert(opened.success, "Fixture tab did not open.");
      const tab = z.object({ tabId: z.string(), url: z.string() }).parse(JSON.parse(text(opened)));
      const contents = contentsOf(tab.url);
      await loaded(contents, frames);
      return { tabId: tab.tabId, contents };
    };
    const snapshot = async (tabId: string) => {
      const result = await call("snapshot", { tabId, image: "never", full: true });
      assert(result.success, "Fixture snapshot failed.");
      assertHidden(text(result), "a snapshot");
      return snapshotSchema.parse(parseBrowserToolText(text(result)));
    };
    const ref = (current: z.infer<typeof snapshotSchema>, name: string) => {
      const element = current.elements.find((item) => item.name === name);
      assert(element, `The ${name} field is not in the snapshot.`);
      return { kind: "ref", ref: element.ref, revision: current.revision };
    };
    const fieldValues = z.record(z.string(), z.object({ value: z.string(), trusted: z.string().nullable() }));
    const values = async (frame: WebContents | WebFrameMain) =>
      fieldValues.parse(
        await frame.executeJavaScript(
          "Object.fromEntries([...document.querySelectorAll('input, select')].map((field) => [field.id, { value: field.value, trusted: field.dataset.trusted ?? null }]))",
        ),
      );

    assert(
      BROWSER_DYNAMIC_TOOLS.some((namespace) =>
        ["fill_card", "list_vault_items"].every((name) => namespace.tools.some((tool) => tool.name === name)),
      ),
      "The tool catalog lacks fill_card or list_vault_items.",
    );
    recordCases("catalog");

    phase("main-frame-fill");
    const main = await open(`${CHECKOUT}/checkout`);
    const before = await snapshot(main.tabId);
    const mainTargets = {
      number: ref(before, "Card number"),
      securityCode: ref(before, "Security code"),
      expMonth: ref(before, "Expiry month"),
      expYear: ref(before, "Expiry year"),
      nameOnCard: ref(before, "Name on card"),
    };
    const recording = await call("recording_start", { tabId: main.tabId });
    assert(recording.success, `Recording did not start: ${text(recording)}`);
    ownerAnswer = false;
    const declined = await call("fill_card", { tabId: main.tabId, cardId: CARD_ID, targets: mainTargets });
    assert(failure(declined).includes("did not approve"), "A declined fill was not refused.");
    assert.equal((await values(main.contents)).number?.value, "", "A declined fill typed the number.");
    const kept = await call("recording_stop", { tabId: main.tabId });
    assert(!text(kept).includes("not being recorded"), "A declined fill discarded the recording.");
    assert.deepEqual(approvals, [{ page: CHECKOUT, frames: [CHECKOUT] }], "The approval did not name the page.");
    ownerAnswer = true;
    assert((await call("recording_start", { tabId: main.tabId })).success, "Recording did not start again.");
    await savedVideoData(main.contents);
    const mainFill = await call("fill_card", { tabId: main.tabId, cardId: CARD_ID, targets: mainTargets });
    assert(mainFill.success, `Main-frame fill failed: ${redactText(text(mainFill))}`);
    assert.equal(approvals.length, 2, "The approved fill did not ask the owner once.");
    const ended = await call("recording_stop", { tabId: main.tabId });
    assert(
      ended.success && text(ended).includes('"stoppedReason":"secret-entry"'),
      `An approved fill lost the recording: ${text(ended)}`,
    );
    assertHidden(text(mainFill), "the fill result");
    const mainResult = fillSchema.parse(parseBrowserToolText(text(mainFill)));
    assert.deepEqual(
      [...mainResult.filled].sort(),
      ["expMonth", "expYear", "nameOnCard", "number", "securityCode"],
      "The fill result does not name each field.",
    );
    assert.equal(mainResult.unconfirmed, undefined, "A main-frame field did not hold its value.");
    const mainValues = await values(main.contents);
    assert.equal(mainValues.number?.value, CARD.number, "The number did not arrive.");
    assert.equal(mainValues.code?.value, CARD.securityCode, "The security code did not arrive.");
    assert.equal(mainValues.name?.value, CARD.nameOnCard, "The name did not arrive.");
    assert.equal(mainValues.month?.value, "03", "The month option is wrong.");
    assert.equal(mainValues.year?.value, "2030", "The year option is wrong.");
    assert.equal(mainValues.number?.trusted, "true", "The number input was not native.");
    formats.selects = `${mainValues.month?.value}/${mainValues.year?.value}`;
    recordCases(
      "approval-declined-types-nothing",
      "approval-declined-keeps-recording",
      "approved-fill-keeps-video-before-it",
      "approval-names-page",
      "main-frame-fill",
      "result-names-fields-only",
      "native-input",
      "select-month-year",
    );

    phase("scrub");
    const after = await snapshot(main.tabId);
    assert(after.title.includes("•••• 4242"), "The snapshot title was not scrubbed.");
    const tabs = await call("list_tabs", {});
    assertHidden(text(tabs), "list_tabs");
    const revealing = await call("click", {
      tabId: main.tabId,
      target: { kind: "text", text: CARD.number },
    });
    assert(failure(revealing).includes("cannot name a filled card value"), "A revealing target was not refused.");
    const revealingWait = await call("wait_for", { tabId: main.tabId, text: CARD.securityCode, timeoutMs: 200 });
    assert(failure(revealingWait).includes("filled card value"), "A revealing wait was not refused.");
    recordCases("snapshot-scrub", "list-tabs-scrub", "revealing-target-refused");

    phase("capture-gates");
    assert(failure(await call("screenshot", { tabId: main.tabId })).includes("filled card"), "Screenshot ran.");
    assert(
      failure(await call("snapshot", { tabId: main.tabId, image: "always" })).includes("filled card"),
      "A snapshot image was taken.",
    );
    const auto = await call("snapshot", { tabId: main.tabId, image: "auto" });
    assert(
      auto.success && auto.contentItems.every((item) => item.type !== "inputImage"),
      "An automatic snapshot image was taken.",
    );
    assert(
      failure(await call("evaluate", { tabId: main.tabId, expression: "1" })).includes("unavailable"),
      "Evaluation ran.",
    );
    assert(failure(await call("recording_start", { tabId: main.tabId })).includes("unavailable"), "Recording started.");
    const preview = await runCauseEffect(host.capturePreview(main.tabId)).then(
      () => "captured",
      (error: unknown) => String(error),
    );
    assert(preview.includes("filled card"), "A preview was captured.");
    recordCases(
      "screenshot-refused",
      "snapshot-image-refused",
      "evaluate-refused",
      "recording-refused",
      "preview-refused",
    );

    phase("navigation-clears");
    const navigated = await call("navigate", { tabId: main.tabId, url: `${CHECKOUT}/next` });
    assert(navigated.success, "Navigation failed.");
    const shot = await call("screenshot", { tabId: main.tabId });
    assert(shot.success, "Screenshot stayed blocked after navigation.");
    recordCases("navigation-clears-gates");

    phase("payment-frame-fill");
    const framed = await open(`${SHOP}/framed`, 2);
    const paymentFrame = framed.contents.mainFrame.framesInSubtree.find((frame) => frame.origin === PAYMENTS);
    assert(paymentFrame, "The payment frame did not load.");
    const outOfProcess = paymentFrame.processId !== framed.contents.mainFrame.processId;
    const framedSnapshot = await snapshot(framed.tabId);
    const frameFill = await call("fill_card", {
      tabId: framed.tabId,
      cardId: CARD_ID,
      targets: {
        number: ref(framedSnapshot, "Card number"),
        securityCode: ref(framedSnapshot, "Security code"),
        expiry: ref(framedSnapshot, "Expiry date"),
        nameOnCard: ref(framedSnapshot, "Name on card"),
      },
    });
    assert(frameFill.success, `Payment-frame fill failed: ${redactText(text(frameFill))}`);
    assert.deepEqual(
      approvals.at(-1),
      { page: SHOP, frames: [PAYMENTS, SHOP] },
      "The approval did not name the page and each frame origin.",
    );
    assertHidden(text(frameFill), "the frame fill result");
    const frameValues = await values(paymentFrame);
    assert.equal(frameValues.number?.value, CARD.number, "The number did not reach the payment frame.");
    assert.equal(frameValues.code?.value, CARD.securityCode, "The security code did not reach the payment frame.");
    assert.equal(frameValues.expiry?.value, "03 / 30", "The expiry does not follow the placeholder.");
    assert.equal(frameValues.number?.trusted, "true", "The frame number input was not native.");
    assert.equal((await values(framed.contents)).name?.value, CARD.nameOnCard, "The name did not arrive.");
    formats.placeholder = String(frameValues.expiry?.value);
    const asked = approvals.length;
    const refill = await call("fill_card", {
      tabId: framed.tabId,
      cardId: CARD_ID,
      targets: { number: ref(await snapshot(framed.tabId), "Card number") },
    });
    assert(refill.success, `The approved site was refused: ${redactText(text(refill))}`);
    assert.equal(approvals.length, asked + 1, "A second fill with no amount did not ask the owner.");
    recordCases("payment-frame-fill", "expiry-placeholder-format", "approval-frames-named", "no-amount-refill-asks");
    await runCauseEffect(host.close(framed.tabId));

    phase("covered-view");
    const picture = (image: Buffer) => {
      const decoded = nativeImage.createFromBuffer(image);
      return { ...decoded.getSize(), pixels: decoded.toBitmap() };
    };
    type Picture = ReturnType<typeof picture>;
    const boxSchema = z.record(
      z.string(),
      z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
    );
    const boxes = async (frame: WebContents | WebFrameMain) =>
      boxSchema.parse(
        await frame.executeJavaScript(
          "Object.fromEntries([...document.querySelectorAll('[id]')].map((node) => { const box = (node.closest('svg') ?? node).getBoundingClientRect(); return [node.id, { x: box.x, y: box.y, width: box.width, height: box.height }]; }))",
        ),
      );
    const pixel = (shown: Picture, x: number, y: number) => {
      const at = (Math.round(y) * shown.width + Math.round(x)) * 4;
      return [shown.pixels[at + 2] ?? 0, shown.pixels[at + 1] ?? 0, shown.pixels[at] ?? 0] as const;
    };
    const scaleOf = (shown: Picture) => {
      for (let y = 0; y < shown.height; y += 4)
        for (let x = 0; x < shown.width; x += 1) {
          const [red, green, blue] = pixel(shown, x, y);
          if (red > 200 && green < 80 && blue > 200) return x / SCALE_MARKER_LEFT;
        }
      throw new Error("The picture has no scale marker.");
    };
    const inkedRows = (shown: Picture, box: z.infer<typeof boxSchema>[string]) => {
      const scale = scaleOf(shown);
      let rows = 0;
      for (let y = 5; y < box.height - 5; y += 1)
        for (let x = 4; x < 230; x += 1)
          if (pixel(shown, (box.x + x) * scale, (box.y + y) * scale)[1] < 120) {
            rows += 1;
            break;
          }
      return rows;
    };
    const visiblePairs = (shown: Picture, layout: z.infer<typeof boxSchema>) =>
      HIDDEN_PAIRS.filter(([field, dots]) => {
        const [first, second] = [layout[field], layout[dots]];
        assert(first && second, `The ${field} box is missing.`);
        return inkedRows(shown, first) > inkedRows(shown, second) + DOT_HEIGHT_SLACK;
      }).map(([field]) => field);
    const watch = async (tabId: string) => {
      const frames: Array<{ image: Buffer }> = [];
      const endings: string[] = [];
      const copies: string[] = [];
      const stop = await runCauseEffect(
        host.startView(
          tabId,
          ({ image }) => frames.push({ image: Buffer.from(image) }),
          (reason) => endings.push(reason),
          { viewport: { width: 1_000, height: 700 }, onPageCopy: (copied) => copies.push(copied) },
        ),
      );
      return { frames, endings, copies, stop: () => runCauseEffect(stop()) };
    };
    const until = async (ready: () => boolean | Promise<boolean>, what: string) => {
      const deadline = Date.now() + 8_000;
      while (!(await ready())) {
        if (Date.now() > deadline) throw new Error(`The page never had ${what}.`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };
    const nextFrame = async (view: Awaited<ReturnType<typeof watch>>, contents: WebContents) => {
      const seen = view.frames.length;
      await until(async () => {
        await contents.executeJavaScript(
          "document.documentElement.style.outline = document.documentElement.style.outline ? '' : '1px solid red'",
        );
        return view.frames.length > seen + 1 || view.endings.length > 0;
      }, "a new picture");
      const last = view.frames.at(-1);
      assert(last, `The view has no picture: ${view.endings.join(", ")}`);
      return { shown: picture(last.image) };
    };
    const coveredFill = async (path: string, framed: boolean) => {
      const tab = await open(`${SHOP}${path}`, framed ? 3 : 2);
      const cardFrame = () => {
        const frame = framed
          ? tab.contents.mainFrame.framesInSubtree.find((item) => item.url.startsWith(`${PAYMENTS}/`))
          : tab.contents.mainFrame;
        assert(frame, "The card frame is missing.");
        return frame;
      };
      const layout = await boxes(cardFrame());
      const view = await watch(tab.tabId);
      await until(() => view.frames.length > 0, "a first picture");
      const current = await snapshot(tab.tabId);
      const before = view.frames.length;
      const fill = await call("fill_card", {
        tabId: tab.tabId,
        cardId: CARD_ID,
        targets: {
          number: ref(current, "Card number"),
          securityCode: ref(current, "Security code"),
          expMonth: ref(current, "Expiry month"),
        },
      });
      assert(fill.success, `The watched fill failed: ${redactText(text(fill))}`);
      const last = await nextFrame(view, tab.contents);
      assert.deepEqual(view.endings, [], "The view ended at the card fill.");
      assert.deepEqual(visiblePairs(last.shown, layout), [], "The view shows a card value.");
      assert.equal((await values(cardFrame())).copy?.value, CARD.number, "The page did not repeat the number.");
      for (const { image } of view.frames.slice(before))
        assert.deepEqual(visiblePairs(picture(image), layout), [], "A picture during the fill shows a card value.");
      for (const [field] of HIDDEN_PAIRS) {
        const box = layout[field];
        assert(box && inkedRows(last.shown, box) > 0, `The ${field} dots are missing.`);
      }
      return { ...tab, view, layout, cardFrame };
    };
    const covered = await coveredFill("/watched", false);
    recordCases("view-stays-open-at-fill", "view-covers-fields", "view-covers-repeated-number");

    await covered.contents.executeJavaScript(
      "(() => { const field = document.getElementById('number'); field.type = 'password'; field.type = 'text'; field.style.cssText += ';-webkit-text-security: none !important'; const old = document.getElementById('copy'); const next = old.cloneNode(); next.removeAttribute('style'); next.style.cssText = 'position:absolute;top:250px;left:20px;margin:0'; next.value = old.value; old.replaceWith(next); })()",
    );
    const changed = await nextFrame(covered.view, covered.contents);
    assert.deepEqual(visiblePairs(changed.shown, covered.layout), [], "The page uncovered a card value.");
    await covered.contents.executeJavaScript("document.getElementById('echo').textContent = 'Order total 12 dollars'");
    const reused = await nextFrame(covered.view, covered.contents);
    assert.deepEqual(visiblePairs(reused.shown, covered.layout), ["echo"], "Reused text stays covered.");
    recordCases("page-cannot-uncover", "reused-text-shows-again");

    await covered.contents.executeJavaScript(
      "document.getElementById('number').focus(); document.getElementById('number').select()",
    );
    assert.equal(await runCauseEffect(host.copyViewSelection(covered.tabId, 1_000)), "", "The card field was copied.");
    await covered.contents.executeJavaScript(
      "document.getElementById('open').focus(); document.getElementById('open').select()",
    );
    assert.equal(
      await runCauseEffect(host.copyViewSelection(covered.tabId, 1_000)),
      "12 Elm Street",
      "Other text was not copied.",
    );
    recordCases("card-field-not-copied", "other-text-copied");

    await covered.contents.executeJavaScript(
      "document.getElementById('open').value = ''; document.activeElement?.blur()",
    );
    await nextFrame(covered.view, covered.contents);
    const beforeLate = covered.view.frames.length;
    await covered.contents.executeJavaScript(
      `new Promise((resolve) => setTimeout(() => { document.getElementById('open').value = '${CARD.number}'; resolve(true); }, 300))`,
    );
    const lateValue = await nextFrame(covered.view, covered.contents);
    const [lateBox, lateDots] = [covered.layout.open, covered.layout["number-dots"]];
    assert(lateBox && lateDots, "The late field has no box.");
    assert(inkedRows(lateValue.shown, lateBox) > 0, "The late value has no dots.");
    for (const { image } of covered.view.frames.slice(beforeLate)) {
      const shown = picture(image);
      assert(
        inkedRows(shown, lateBox) <= inkedRows(shown, lateDots) + DOT_HEIGHT_SLACK,
        "The view shows a value that the page set later.",
      );
    }
    recordCases("late-field-value-covered");
    await covered.contents.executeJavaScript(
      `(async () => {
        const root = document.documentElement;
        root.remove();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        document.append(root);
      })()`,
    );
    await nextFrame(covered.view, covered.contents);
    const beforeQueued = covered.view.frames.length;
    await covered.contents.executeJavaScript(
      `(async () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        for (let round = 0; round < 20; round += 1) {
          const old = document.getElementById('open');
          const next = old.cloneNode();
          next.style.removeProperty('-webkit-text-security');
          next.value = '';
          next.removeAttribute('value');
          old.replaceWith(next);
          await wait(60);
          requestAnimationFrame(() => { next.value = '${CARD.number}'; });
          await wait(60);
        }
      })()`,
    );
    await nextFrame(covered.view, covered.contents);
    assert(covered.view.frames.length > beforeQueued + 20, "The view has too few pictures of the queued values.");
    for (const { image } of covered.view.frames.slice(beforeQueued)) {
      const shown = picture(image);
      assert(
        inkedRows(shown, lateBox) <= inkedRows(shown, lateDots) + DOT_HEIGHT_SLACK,
        "The view shows a value that the page set in a frame callback.",
      );
    }
    recordCases("frame-callback-value-covered", "cover-continues-without-root");

    await covered.contents.executeJavaScript(`document.getElementById('bank').src = '${BANK}/check'`);
    await loaded(covered.contents, 2);
    const bankFrame = () => covered.contents.mainFrame.framesInSubtree.find((frame) => frame.url.startsWith(BANK));
    await until(() => bankFrame() !== undefined, "the bank check");
    const bankBox = covered.layout.bank;
    assert(bankBox, "The bank frame has no box.");
    const bankColor = async () => {
      const { shown } = await nextFrame(covered.view, covered.contents);
      const scale = scaleOf(shown);
      return pixel(shown, (bankBox.x + 300) * scale, (bankBox.y + 150) * scale);
    };
    await until(async () => {
      const [red, green, blue] = await bankColor();
      return red < 60 && green > 120 && blue < 60;
    }, "the bank check in the view");
    const press = { x: bankBox.x + 60, y: bankBox.y + 30 };
    for (const action of ["down", "up"] as const)
      await runCauseEffect(
        host.dispatchViewInput(covered.tabId, {
          type: "pointer",
          action,
          ...press,
          button: "left",
          clickCount: 1,
          deltaX: 0,
          deltaY: 0,
          modifiers: 0,
        }),
      );
    for (const digit of "482913")
      for (const action of ["down", "char", "up"] as const)
        await runCauseEffect(
          host.dispatchViewInput(covered.tabId, {
            type: "key",
            action,
            key: digit,
            code: `Digit${digit}`,
            text: action === "char" ? digit : "",
            modifiers: 0,
          }),
        );
    await until(
      async () => (await bankFrame()?.executeJavaScript("document.getElementById('sms').value")) === "482913",
      "the bank code that the person typed",
    );
    assert.deepEqual(covered.view.endings, [], "The view ended at the bank check.");
    assert(failure(await call("screenshot", { tabId: covered.tabId })).includes("filled card"), "Screenshot ran.");
    recordCases("bank-check-visible", "person-types-bank-code", "agent-captures-stay-refused");
    const late = await watch(covered.tabId);
    const lateFrame = await nextFrame(late, covered.contents);
    assert.deepEqual(
      visiblePairs(lateFrame.shown, covered.layout),
      ["echo"],
      "A view that opened after the fill shows a card value.",
    );
    recordCases("view-opens-after-fill");
    await late.stop();
    await covered.view.stop();
    await runCauseEffect(host.close(covered.tabId));

    const coveredFrame = await coveredFill("/watched-frame", true);
    await coveredFrame.cardFrame().executeJavaScript("location.href = '/watched?again=1'");
    await until(
      () =>
        coveredFrame.cardFrame().url.endsWith("again=1") &&
        Promise.race([
          coveredFrame
            .cardFrame()
            .executeJavaScript("document.readyState")
            .then((state) => state === "complete"),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 500)),
        ]).catch(() => false),
      "the card frame that loads again",
    );
    await nextFrame(coveredFrame.view, coveredFrame.contents);
    await coveredFrame
      .cardFrame()
      .executeJavaScript(
        `for (const id of ['number', 'copy']) document.getElementById(id).value = '${CARD.number}'; document.getElementById('code').value = '${CARD.securityCode}'; document.getElementById('number').dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('month').style.webkitTextSecurity = 'disc'; document.getElementById('month').selectedIndex = 3`,
      );
    const again = await nextFrame(coveredFrame.view, coveredFrame.contents);
    assert.deepEqual(coveredFrame.view.endings, [], "The view ended when the card frame loaded again.");
    assert.deepEqual(
      visiblePairs(again.shown, coveredFrame.layout),
      [],
      "The card frame shows a card value after it loaded again.",
    );
    recordCases("card-frame-covered", "card-frame-covered-after-reload");
    await coveredFrame.view.stop();
    await runCauseEffect(host.close(coveredFrame.tabId));

    const fillIn = async (path: string) => {
      const tab = await open(`${SHOP}${path}`, 2);
      const current = await snapshot(tab.tabId);
      const fill = await call("fill_card", {
        tabId: tab.tabId,
        cardId: CARD_ID,
        targets: { number: ref(current, "Card number"), securityCode: ref(current, "Security code") },
      });
      assert(fill.success, `The fill of ${path} failed: ${redactText(text(fill))}`);
      return tab;
    };
    const nested = await fillIn("/same-origin");
    const copied: Array<string | null> = [];
    for (const end of [16, 12]) {
      await nested.contents.executeJavaScript(
        `(() => { const frame = document.querySelector('iframe'); frame.focus(); const field = frame.contentDocument.getElementById('number'); field.focus(); field.setSelectionRange(0, ${end}); })()`,
      );
      copied.push(await runCauseEffect(host.copyViewSelection(nested.tabId, 1_000)));
    }
    assert.deepEqual(copied, ["", ""], "A card field in a frame of the same site was copied.");
    recordCases("same-origin-frame-not-copied");
    await runCauseEffect(host.close(nested.tabId));

    const opaque = await fillIn("/opaque");
    const opaqueView = await runCauseEffect(host.startView(opaque.tabId, () => {})).then(
      () => "shown",
      (error: unknown) => String(error),
    );
    assert(opaqueView.includes("filled card"), "A card frame with no origin did not keep the view refused.");
    recordCases("opaque-card-frame-stays-refused");
    await runCauseEffect(host.close(opaque.tabId));

    const mixed = await open(`${SHOP}/opaque-and-plain`, 2);
    for (const index of [0, 1, 0]) {
      const current = await snapshot(mixed.tabId);
      const numbers = current.elements.filter((item) => item.name === "Card number");
      const element = numbers[index];
      assert(numbers.length === 2 && element, "The page does not have two card fields.");
      const fill = await call("fill_card", {
        tabId: mixed.tabId,
        cardId: CARD_ID,
        targets: { number: { kind: "ref", ref: element.ref, revision: current.revision } },
      });
      assert(fill.success, `The mixed fill failed: ${redactText(text(fill))}`);
    }
    const mixedView = await runCauseEffect(host.startView(mixed.tabId, () => {})).then(
      () => "shown",
      (error: unknown) => String(error),
    );
    assert(mixedView.includes("filled card"), "A later fill made a page with an uncovered card visible.");
    recordCases("failed-cover-is-kept");
    await runCauseEffect(host.close(mixed.tabId));

    phase("card-limit");
    limitCents = 3_890;
    const paid = await open(`${CHECKOUT}/checkout`);
    const pay = async (amountUsd: number, item: string) => {
      const result = await call("fill_card", {
        tabId: paid.tabId,
        cardId: CARD_ID,
        targets: { number: ref(await snapshot(paid.tabId), "Card number") },
        payment: { amountUsd, item },
      });
      assert(result.success, `The payment fill failed: ${redactText(text(result))}`);
    };
    const askedBefore = approvals.length;
    charges.length = 0;
    notices.length = 0;
    await pay(38.9, "Printer paper");
    assert.equal(approvals.length, askedBefore, "A payment within the limit asked the owner.");
    assert.deepEqual(charges, [{ amountCents: 3_890, item: "Printer paper" }], "The amount did not become cents.");
    await pay(38.9, "Printer paper");
    assert.equal(charges.length, 1, "A second fill of the same payment was charged again.");
    assert.deepEqual(notices, ["Printer paper"], "The payment was not told once.");
    await paid.contents.mainFrame.executeJavaScript(
      "(() => { const field = document.getElementById('number'); field.replaceWith(field.cloneNode()); })()",
    );
    await pay(38.9, "Printer paper");
    assert.equal(charges.length, 2, "The same payment in a new form of the page was not charged.");
    const moved = new Promise<void>((resolve) => paid.contents.once("did-navigate-in-page", () => resolve()));
    await paid.contents.mainFrame.executeJavaScript("history.pushState(null, '', '/checkout?order=2')");
    await moved;
    await pay(38.9, "Printer paper");
    assert.equal(charges.length, 3, "The same payment after an address change was not charged.");
    assert.equal(approvals.length, askedBefore, "A new payment within the limit asked the owner.");
    await pay(38.901, "Printer paper, 6 packs");
    assert.equal(approvals.length, askedBefore + 1, "A payment above the limit did not ask the owner.");
    assert.deepEqual(charges.at(-1), { amountCents: 3_891, item: "Printer paper, 6 packs" });
    const noAmount = await call("fill_card", {
      tabId: paid.tabId,
      cardId: CARD_ID,
      targets: { number: ref(await snapshot(paid.tabId), "Card number") },
    });
    assert(noAmount.success, `The fill with no amount failed: ${redactText(text(noAmount))}`);
    assert.equal(approvals.length, askedBefore + 2, "A fill with no amount did not ask the owner.");
    await paid.contents.mainFrame.executeJavaScript(
      "document.getElementById('number').addEventListener('input', () => document.getElementById('code')?.remove(), { once: true })",
    );
    charges.length = 0;
    notices.length = 0;
    const stopped = await snapshot(paid.tabId);
    const interrupted = await call("fill_card", {
      tabId: paid.tabId,
      cardId: CARD_ID,
      targets: { number: ref(stopped, "Card number"), securityCode: ref(stopped, "Security code") },
      payment: { amountUsd: 10, item: "Envelopes" },
    });
    assert(failure(interrupted).includes("Card fill stopped"), "A fill with a removed field did not stop.");
    assert.equal(charges.length, 1, "The stopped fill was not charged.");
    assert.deepEqual(notices, ["Envelopes"], "The charge of a stopped fill was not told.");
    await pay(10, "Envelopes");
    assert.equal(charges.length, 1, "The retry of a stopped fill was charged again.");
    assert.deepEqual(notices, ["Envelopes"], "The retry of a stopped fill was told again.");
    recordCases(
      "stopped-fill-told",
      "limit-no-ask",
      "same-payment-charged-once",
      "new-form-charged-again",
      "new-address-charged-again",
      "over-limit-asks",
      "no-amount-asks",
    );
    await runCauseEffect(host.close(paid.tabId));

    phase("refusals");
    const unknown = await call("fill_card", {
      tabId: main.tabId,
      cardId: "card-missing",
      targets: { number: { kind: "css", selector: "#number" } },
    });
    assert(failure(unknown).includes("No saved card"), "An unknown card was not refused.");
    const plain = await open(`${httpOrigin}/checkout`);
    const plainSnapshot = await snapshot(plain.tabId);
    const insecure = await call("fill_card", {
      tabId: plain.tabId,
      cardId: CARD_ID,
      targets: { number: ref(plainSnapshot, "Card number") },
    });
    assert(failure(insecure).includes("HTTPS"), "An HTTP page was not refused.");
    assert.equal((await values(plain.contents)).number?.value, "", "The HTTP page received the number.");
    const get = await open(`${SHOP}/get`);
    const getSnapshot = await snapshot(get.tabId);
    const getFill = await call("fill_card", {
      tabId: get.tabId,
      cardId: CARD_ID,
      targets: { number: ref(getSnapshot, "Card number") },
    });
    assert(failure(getFill).includes("page address"), "A GET form was not refused.");
    const scripted = await open(`${SCRIPTED}/checkout`);
    assert((await call("evaluate", { tabId: scripted.tabId, expression: "1" })).success, "Evaluation failed.");
    const scriptedSnapshot = await snapshot(scripted.tabId);
    const scriptedFill = await call("fill_card", {
      tabId: scripted.tabId,
      cardId: CARD_ID,
      targets: { number: ref(scriptedSnapshot, "Card number") },
    });
    assert(failure(scriptedFill).includes("evaluate"), "A scripted site was not refused.");
    assert.equal((await values(scripted.contents)).number?.value, "", "The scripted page received the number.");
    recordCases("unknown-card-refused", "http-refused", "get-form-refused", "scripted-origin-refused");

    protocol.unhandle("https");
    const report = passedReport({
      paymentFrameOutOfProcess: outOfProcess,
      expiryFormats: formats,
      scope: "Owned hidden native process, temporary profile, synthetic HTTPS pages and a test card number.",
    });
    assertHidden(JSON.stringify(report), "the report");
    await writeFixtureReport(reportPath, report);
  } catch (error) {
    await reportFailure(reportPath, error);
  } finally {
    phase("native-cleanup");
    await destroyFixture(browser, window);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    app.exit(Number(process.exitCode ?? 0));
  }
}
