import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { BrowserElementNote, BrowserElementPickerLabels, BrowserTab } from "@openbot/contracts/ipc";
import { Schema } from "effect";
import { app, type BrowserWindow, nativeImage, type WebContents, webContents } from "electron";
import { BrowserHost } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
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

const LABELS: BrowserElementPickerLabels = {
  placeholder: "What should change here?",
  add: "Add note",
  save: "Save",
  remove: "Remove note",
  close: "Close",
  parent: "Select the parent element",
  openNote: "Open note",
};
const SHOP_PAGE = `<!doctype html><meta charset="utf-8"><title>shop</title>
<style>body{margin:0;font:16px sans-serif} main{padding:40px} button{display:block;margin:0 0 40px;width:200px;height:48px}</style>
<main>
  <h1 id="heading">Spring sale</h1>
  <button id="buy" class="buy primary" onclick="window.presses++">Buy now</button>
  <button id="later" onclick="window.presses++">Save for later</button>
  <input id="password" type="password" aria-label="Password">
</main>
<script>
window.presses = 0;
window.heard = [];
for (const type of ["beforeinput", "input", "textInput", "keydown", "keyup", "keypress", "compositionupdate"])
  document.addEventListener(type, (event) => { if (event.key !== "Escape" && !(type === "keyup" && event.key === "Enter")) window.heard.push(type); }, true);
</script>`;

const GUARDED_PAGE = `<!doctype html><meta charset="utf-8"><title>guarded</title>
<style>body{margin:0;font:16px sans-serif} header{height:48px} #panel{margin-left:300px;height:240px}</style>
<header>Board</header><section id="panel">Right panel</section>
<main style="position:relative;height:260px">
  <article>${"Background text ".repeat(45)}</article>
  <form id="overlay" style="position:absolute;left:100px;top:20px;width:300px;height:160px;background:white">
    <label>Delivery address <input></label>
    <button type="button">Save address</button>
  </form>
</main>
<script>
window.pageClicks = 0;
window.addEventListener("click", (event) => event.stopPropagation(), true);
document.addEventListener("click", (event) => { window.pageClicks++; event.stopPropagation(); }, true);
document.addEventListener("pointerdown", (event) => { try { document.body.setPointerCapture(event.pointerId); } catch {} });
</script>`;

const { phase, recordCases, passedReport, reportFailure } = fixtureProgress(runId);
const toolParams = browserToolParams("notes");

function site(request: IncomingMessage, response: ServerResponse): void {
  const url = new URL(request.url ?? "/", "http://fixture");
  const page = url.pathname === "/shop" ? SHOP_PAGE : url.pathname === "/guarded" ? GUARDED_PAGE : null;
  response.writeHead(page ? 200 : 404, { "Content-Type": "text/html; charset=utf-8" });
  response.end(page ?? "<!doctype html><title>missing</title>");
}

let browser: BrowserHost | undefined;
let window: BrowserWindow | undefined;
const server = createServer(site);

void launchFixture(fixtureRoot, main);

async function main(): Promise<void> {
  phase("entry-start");
  try {
    const origin = `http://127.0.0.1:${await listenOnLoopback(server)}`;
    await app.whenReady();
    phase("electron-ready");
    window = hiddenFixtureWindow();
    browser = new BrowserHost(window, join(fixtureRoot, "downloads"), join(fixtureRoot, "tabs.json"));
    const host = browser;
    const tabOf = (tabId: string) => host.listTabs().find((tab) => tab.id === tabId);
    const changed = (test: () => boolean) =>
      new Promise<void>((resolve) => {
        if (test()) {
          resolve();
          return;
        }
        const stop = host.onChanged(() => {
          if (!test()) return;
          stop();
          resolve();
        });
      });
    const settled = (tabId: string, test: (tab: BrowserTab) => boolean) =>
      changed(() => {
        const tab = tabOf(tabId);
        return tab !== undefined && !tab.loading && test(tab);
      });
    const notesOf = (tabId: string): BrowserElementNote[] => tabOf(tabId)?.elementNotes?.notes ?? [];

    phase("cases");
    const pageUrl = `${origin}/shop?sale=spring#top`;
    const tab = await runCauseEffect(host.open(pageUrl, "fixture-thread", "fixture-agent"));
    await settled(tab.id, (current) => current.title === "shop");
    await runCauseEffect(host.activate(tab.id));
    await runCauseEffect(host.setVisible({ visible: true, bounds: { x: 0, y: 0, width: 800, height: 600 } }));
    const contents = webContents.getAllWebContents().find((item) => item.getURL() === pageUrl);
    assert(contents, "The tab contents are missing.");

    await runCauseEffect(host.changeElementNotes({ tabId: tab.id, kind: "start", labels: LABELS }));
    await settled(tab.id, (current) => current.elementNotes?.picking === true);
    await waitForPicker(contents);
    recordCases("start-shows-picking-on-tab");

    await pickAndNote(contents, "#buy", "Make this button larger");
    await settled(tab.id, (current) => (current.elementNotes?.notes.length ?? 0) === 1);
    const [first] = notesOf(tab.id);
    assert(first);
    assert.equal(first.text, "Make this button larger");
    assert.equal(first.url, `${origin}/shop?sale=spring`);
    assert.match(first.html, /^<button id="buy"/u);
    assert.equal(first.elementText, "Buy now");
    assert.ok(first.label.length > 0);
    recordCases("click-and-enter-saves-note-with-element-data");

    assert.equal(
      await contents.executeJavaScript(`document.querySelector(${JSON.stringify(first.selector)})?.id ?? null`),
      "buy",
    );
    recordCases("selector-finds-the-element");

    assert.equal(Number(await contents.executeJavaScript("window.presses")), 0, "The page got the picker click.");
    recordCases("page-does-not-get-picker-clicks");

    assert.deepEqual(await contents.executeJavaScript("window.heard"), [], "The page heard the note text.");
    recordCases("page-does-not-hear-note-typing");

    await pickAndNote(contents, "#later", "Remove this button");
    await settled(tab.id, (current) => (current.elementNotes?.notes.length ?? 0) === 2);
    assert.deepEqual(
      notesOf(tab.id).map((note) => note.text),
      ["Make this button larger", "Remove this button"],
    );
    recordCases("second-note-keeps-the-first");

    for (const tool of ["list_tabs", "status"]) {
      const result = await runCauseEffect(host.handleDynamicTool(toolParams(tool, {})));
      const output = result.contentItems.map((item) => (item.type === "inputText" ? item.text : "")).join("\n");
      assert.ok(output.includes(tab.id), `${tool} does not list the tab.`);
      assert.ok(!output.includes("Remove this button"), `${tool} gives the agent the unsent note.`);
      assert.ok(!output.includes("elementNotes"), `${tool} gives the agent the note state.`);
    }
    recordCases("agent-tools-do-not-get-unsent-notes");

    await runCauseEffect(host.changeElementNotes({ tabId: tab.id, kind: "remove", noteId: first.id }));
    await settled(tab.id, (current) => current.elementNotes?.notes.length === 1);
    assert.equal(notesOf(tab.id)[0]?.text, "Remove this button");
    recordCases("remove-deletes-one-note");

    contents.reload();
    await settled(tab.id, (current) => current.title === "shop" && current.elementNotes?.picking === true);
    await waitForPicker(contents);
    await pickAndNote(contents, "#heading", "Say summer sale");
    await settled(tab.id, (current) => current.elementNotes?.notes.length === 2);
    recordCases("picker-comes-back-after-reload");

    contents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    contents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await settled(tab.id, (current) => current.elementNotes?.picking === false);
    assert.equal(notesOf(tab.id).length, 2);
    recordCases("escape-stops-picking-and-keeps-notes");

    await waitForPaintedFrame(contents);
    assert.equal(await pickerConnected(contents), true, "Escape removed the pins of the unsent notes.");
    const pinPoint = await cornerOf(contents, "#heading");
    assert.equal(hasPinColor(await contents.capturePage(around(pinPoint))), true, "The page shows no pin.");
    recordCases("pins-stay-after-picking-stops");

    assert.equal(
      await contents.executeJavaScript(`document.elementFromPoint(${pinPoint.x}, ${pinPoint.y})?.localName ?? null`),
      "h1",
      "A pin takes page clicks after picking stops.",
    );
    recordCases("pins-let-page-clicks-through-after-picking-stops");

    const agentImage = nativeImage.createFromDataURL(await runCauseEffect(host.screenshot(tab.id)));
    assert.equal(hasPinColor(agentImage.crop(around(pinPoint))), false, "The agent screenshot shows a pin.");
    await waitForPinColor(contents, pinPoint);
    recordCases("agent-screenshot-hides-pins");

    await runCauseEffect(host.setVisible({ visible: false, bounds: { x: 0, y: 0, width: 800, height: 600 } }));
    const hiddenImage = nativeImage.createFromDataURL(await runCauseEffect(host.screenshot(tab.id)));
    assert.equal(hasPinColor(hiddenImage.crop(around(pinPoint))), false, "The hidden tab screenshot shows a pin.");
    await runCauseEffect(host.setVisible({ visible: true, bounds: { x: 0, y: 0, width: 800, height: 600 } }));
    await waitForPinColor(contents, pinPoint);
    recordCases("agent-screenshot-of-hidden-tab-hides-pins");

    const reloaded = new Promise<void>((resolve) => contents.once("did-finish-load", () => resolve()));
    contents.reload();
    await reloaded;
    await settled(tab.id, (current) => current.title === "shop" && current.elementNotes?.picking === false);
    await waitForPicker(contents);
    recordCases("pins-come-back-after-reload-without-picking");

    const shopUrl = `${origin}/shop?sale=spring`;
    const guardedPageUrl = `${origin}/guarded`;
    const lastLoad = (url: string) =>
      new Promise<void>((resolve) => {
        const finished = () => {
          if (contents.getURL() !== url) return;
          contents.off("did-finish-load", finished);
          resolve();
        };
        contents.on("did-finish-load", finished);
      });
    const onGuarded = lastLoad(guardedPageUrl);
    void contents.loadURL(shopUrl).catch(() => undefined);
    void contents.loadURL(guardedPageUrl).catch(() => undefined);
    void contents.loadURL(shopUrl).catch(() => undefined);
    void contents.loadURL(guardedPageUrl).catch(() => undefined);
    await onGuarded;
    await settled(tab.id, (current) => current.title === "guarded");
    await waitForPaintedFrame(contents);
    await waitForPaintedFrame(contents);
    assert.equal(await pickerConnected(contents), false, "A fast navigation drew pins on a page without notes.");
    const onShop = lastLoad(shopUrl);
    void contents.loadURL(guardedPageUrl).catch(() => undefined);
    void contents.loadURL(shopUrl).catch(() => undefined);
    await onShop;
    await settled(tab.id, (current) => current.title === "shop" && current.elementNotes?.picking === false);
    await waitForPinColor(contents, await cornerOf(contents, "#heading"));
    recordCases("pins-follow-fast-navigation");

    const shopPin = await cornerOf(contents, "#heading");
    const images = await Promise.all([
      runCauseEffect(host.screenshot(tab.id)),
      runCauseEffect(host.screenshot(tab.id)),
      runCauseEffect(host.screenshot(tab.id)),
    ]);
    for (const image of images)
      assert.equal(
        hasPinColor(nativeImage.createFromDataURL(image).crop(around(shopPin))),
        false,
        "A parallel agent screenshot shows a pin.",
      );
    await waitForPinColor(contents, shopPin);
    recordCases("parallel-agent-screenshots-hide-pins");

    const snapshot = decodeSnapshot(
      parseBrowserToolText(
        await runCauseEffect(host.handleDynamicTool(toolParams("snapshot", { tabId: tab.id, image: "never" }))).then(
          (result) => result.contentItems.flatMap((item) => (item.type === "inputText" ? [item.text] : [])).join(""),
        ),
      ),
    );
    const passwordRef = snapshot.elements.find((element) => element.name === "Password")?.ref;
    assert(passwordRef, "The password field is missing from the snapshot.");
    const protection = await runCauseEffect(
      host.prepareSecret(
        toolParams("submit_secret", {
          tabId: tab.id,
          method: "password",
          submission: "on_input",
          targets: [{ kind: "ref", ref: passwordRef, revision: snapshot.revision }],
        }),
      ),
    );
    await waitForPickerGone(contents);
    recordCases("secret-entry-removes-pins");

    const secretReload = lastLoad(shopUrl);
    contents.reload();
    await secretReload;
    await waitForPaintedFrame(contents);
    await waitForPaintedFrame(contents);
    assert.equal(await pickerConnected(contents), false, "A page load during a secret entry drew pins.");
    recordCases("page-load-during-secret-entry-keeps-pins-off");

    protection.cancel();
    await waitForPinColor(contents, await cornerOf(contents, "#heading"));
    recordCases("cancelled-secret-entry-shows-pins-again");

    await runCauseEffect(host.changeElementNotes({ tabId: tab.id, kind: "start", labels: LABELS }));
    await settled(tab.id, (current) => current.elementNotes?.picking === true);
    await waitForPicker(contents);
    const { revision } = await runCauseEffect(host.snapshot(tab.id));
    await runCauseEffect(host.act(tab.id, revision, { type: "scroll", deltaY: 40 }));
    await settled(tab.id, (current) => current.elementNotes?.picking === false);
    assert.equal(notesOf(tab.id).length, 2);
    recordCases("agent-action-stops-picking");

    const taken = await runCauseEffect(host.takeElementNotes(tab.id));
    assert.deepEqual(
      taken.map((note) => note.text),
      ["Remove this button", "Say summer sale"],
    );
    await settled(tab.id, (current) => current.elementNotes === undefined);
    await waitForPaintedFrame(contents);
    assert.equal(await pickerConnected(contents), false, "Send left the pins on the page.");
    recordCases("take-gives-notes-and-clears-tab");

    const guarded = await runCauseEffect(host.open(guardedPageUrl, "fixture-thread", "fixture-agent"));
    await settled(guarded.id, (current) => current.title === "guarded");
    await runCauseEffect(host.activate(guarded.id));
    const guardedContents = webContents.getAllWebContents().find((item) => item.getURL() === guardedPageUrl);
    assert(guardedContents, "The guarded tab contents are missing.");
    await runCauseEffect(host.changeElementNotes({ tabId: guarded.id, kind: "start", labels: LABELS }));
    await settled(guarded.id, (current) => current.elementNotes?.picking === true);
    await waitForPicker(guardedContents);
    await pickAndNote(guardedContents, "#panel", "Show the totals");
    await settled(guarded.id, (current) => current.elementNotes?.notes.length === 1);
    await clickIn(guardedContents, "#panel", "{ x: box.left + 2, y: box.top + 2 }");
    await guardedContents.insertText(" first");
    guardedContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    guardedContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    await settled(guarded.id, (current) => current.elementNotes?.notes[0]?.text === "Show the totals first");
    assert.equal(
      Number(await guardedContents.executeJavaScript("window.pageClicks")),
      0,
      "The page got the pin click.",
    );
    recordCases("pin-opens-note-on-page-that-stops-clicks");

    const outsideForm = decodePoint(
      await guardedContents.executeJavaScript(`(() => {
        window.addEventListener("click", () => window.pageClicks++, true);
        const box = document.querySelector("#overlay").getBoundingClientRect();
        return { x: box.right + 1, y: box.bottom - 8 };
      })()`),
    );
    await pickAndNote(guardedContents, "#overlay", "Check the form", outsideForm);
    await settled(guarded.id, (current) => current.elementNotes?.notes.length === 2);
    const formNote = notesOf(guarded.id)[1];
    assert.equal(formNote?.selector, "#overlay");
    assert.equal(formNote.elementText, "Delivery address Save address");
    assert.equal(await guardedContents.executeJavaScript("window.pageClicks"), 0, "The page got the drag click.");
    recordCases("drag-one-pixel-past-form-keeps-form-text");

    await runCauseEffect(host.changeElementNotes({ tabId: guarded.id, kind: "remove", noteId: formNote.id }));
    await settled(guarded.id, (current) => current.elementNotes?.notes.length === 1);
    const saveButton = decodePoint(
      await guardedContents.executeJavaScript(`(() => {
        const box = document.querySelector("#overlay button").getBoundingClientRect();
        return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
      })()`),
    );
    await pickAndNote(guardedContents, "#overlay input", "Check the whole form", saveButton);
    await settled(guarded.id, (current) => current.elementNotes?.notes.length === 2);
    assert.equal(notesOf(guarded.id)[1]?.selector, "#overlay");
    assert.equal(notesOf(guarded.id)[1]?.elementText, "Delivery address Save address");
    recordCases("drag-inside-form-selects-the-form");

    await runCauseEffect(
      host.changeElementNotes({ tabId: guarded.id, kind: "remove", noteId: notesOf(guarded.id)[1]?.id ?? "" }),
    );
    await settled(guarded.id, (current) => current.elementNotes?.notes.length === 1);
    const outsideStackedForm = decodePoint(
      await guardedContents.executeJavaScript(`(() => {
        const form = document.querySelector("#overlay");
        form.style.cssText = "position:relative;z-index:1;margin-top:-50px;width:300px;height:160px;background:white";
        const box = form.getBoundingClientRect();
        return { x: Math.round(box.right) + 1, y: Math.round(box.top) + 20 };
      })()`),
    );
    await pickAndNote(guardedContents, "#overlay", "Check the stacked form", outsideStackedForm);
    await settled(guarded.id, (current) => current.elementNotes?.notes.length === 2);
    assert.equal(notesOf(guarded.id)[1]?.selector, "#overlay");
    recordCases("drag-past-stacked-form-keeps-the-form");

    await runCauseEffect(
      host.changeElementNotes({ tabId: guarded.id, kind: "remove", noteId: notesOf(guarded.id)[1]?.id ?? "" }),
    );
    await settled(guarded.id, (current) => current.elementNotes?.notes.length === 1);
    const lastRow = decodePoint(
      await guardedContents.executeJavaScript(`(() => {
        const rows = document.createElement("div");
        rows.id = "rows";
        rows.style.cssText = "position:absolute;left:0;top:50px;width:800px;height:500px;background:white";
        rows.innerHTML = [0, 1, 2].map((row) => '<div style="position:absolute;top:' + row * 40 + 'px;height:40px;width:280px"><input type="checkbox"><span id="row' + row + '">Customer ' + row + "</span></div>").join("");
        document.body.append(rows);
        const box = document.querySelector("#row2").getBoundingClientRect();
        return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
      })()`),
    );
    await pickAndNote(guardedContents, "#row0", "Check these rows", lastRow);
    await settled(guarded.id, (current) => current.elementNotes?.notes.length === 2);
    assert.equal(notesOf(guarded.id)[1]?.selector, "#rows");
    recordCases("drag-across-table-rows-selects-the-table");

    await writeFixtureReport(
      reportPath,
      passedReport({
        scope:
          "Owned hidden native process, temporary profile, and a loopback fixture page. BrowserHost and the element picker with real input events: no Team API transport, no renderer, no real site.",
      }),
    );
  } catch (error) {
    await reportFailure(reportPath, error);
  } finally {
    phase("native-cleanup");
    await destroyFixture(browser, window);
    if (server.listening) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    app.exit(Number(process.exitCode ?? 0));
  }
}

async function waitForPicker(contents: WebContents): Promise<void> {
  await contents.executeJavaScript(
    `new Promise((resolve) => { const seen = () => (document.querySelector("openbot-element-picker") ? resolve() : requestAnimationFrame(seen)); seen(); })`,
  );
}

async function waitForPaintedFrame(contents: WebContents): Promise<void> {
  await contents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))",
  );
}

const decodePoint = Schema.decodeUnknownSync(Schema.Struct({ x: Schema.Number, y: Schema.Number }));

const decodeSnapshot = Schema.decodeUnknownSync(
  Schema.Struct({
    revision: Schema.Number,
    elements: Schema.Array(Schema.Struct({ ref: Schema.String, name: Schema.String })),
  }),
);

async function waitForPickerGone(contents: WebContents): Promise<void> {
  await contents.executeJavaScript(
    `new Promise((resolve) => { const gone = () => (document.querySelector("openbot-element-picker") ? requestAnimationFrame(gone) : resolve()); gone(); })`,
  );
}

async function pickerConnected(contents: WebContents): Promise<boolean> {
  return (await contents.executeJavaScript(`document.querySelector("openbot-element-picker") !== null`)) === true;
}

async function cornerOf(contents: WebContents, selector: string): Promise<{ x: number; y: number }> {
  return decodePoint(
    await contents.executeJavaScript(
      `(() => { const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(box.left), y: Math.round(box.top) }; })()`,
    ),
  );
}

async function waitForPinColor(contents: WebContents, point: { x: number; y: number }): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await waitForPaintedFrame(contents);
    if (hasPinColor(await contents.capturePage(around(point)))) return;
  }
  throw new Error("The pins did not come back.");
}

function around(point: { x: number; y: number }) {
  return { x: point.x - 4, y: point.y - 4, width: 8, height: 8 };
}

function hasPinColor(image: Electron.NativeImage): boolean {
  const pixels = image.toBitmap();
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const blue = pixels[index] ?? 0;
    const green = pixels[index + 1] ?? 0;
    const red = pixels[index + 2] ?? 0;
    if (blue > 200 && red < 80 && green > 80 && green < 170) return true;
  }
  return false;
}

async function pickAndNote(
  contents: WebContents,
  selector: string,
  text: string,
  dragTo?: { x: number; y: number },
): Promise<void> {
  await clickIn(contents, selector, "{ x: box.left + box.width / 2, y: box.top + box.height / 2 }", dragTo);
  await contents.insertText(text);
  contents.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
  contents.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
}

async function clickIn(
  contents: WebContents,
  selector: string,
  place: string,
  dragTo?: { x: number; y: number },
): Promise<void> {
  await waitForPaintedFrame(contents);
  const point = decodePoint(
    await contents.executeJavaScript(
      `(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); const place = ${place}; return { x: Math.round(place.x), y: Math.round(place.y) }; })()`,
    ),
  );
  contents.sendInputEvent({ type: "mouseMove", x: point.x, y: point.y });
  contents.sendInputEvent({ type: "mouseDown", x: point.x, y: point.y, button: "left", clickCount: 1 });
  if (dragTo) contents.sendInputEvent({ type: "mouseMove", ...dragTo, modifiers: ["leftbuttondown"] });
  contents.sendInputEvent({ type: "mouseUp", ...(dragTo ?? point), button: "left", clickCount: 1 });
  await contents.executeJavaScript(
    `new Promise((resolve) => { const seen = () => (document.activeElement && document.activeElement !== document.body ? resolve() : requestAnimationFrame(seen)); seen(); })`,
  );
}
