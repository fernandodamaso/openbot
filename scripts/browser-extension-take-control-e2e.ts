import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type { ClientBrowserCommand } from "@openbot/contracts/team-protocol/client-browser-v1";
import { chromium, type Page, type Worker } from "playwright-core";
import { buildTestExtension, extensionFlags, extensionTabId, htmlPage } from "./browser-extension-fixture";
import { argument } from "./script-arguments";

const NAME = "browser-extension-take-control-e2e";
const OUT = resolve(import.meta.dirname, `../.openbot-build/${NAME}`);
const EXECUTOR = resolve(import.meta.dirname, "../apps/browser-extension/src/client-browser-executor.ts");
const LABELS = {
  working: "Chief is using this tab",
  takeOver: "Take over",
  userControl: "You control this page",
  done: "I’m done",
};
const COMMAND_MS = 100_000;
const SHORT_HOLD_MS = 1_500;
const EMPTY_ANSWER_MS = 500;
const executable = argument("browser-executable");
const run = crypto.randomUUID().slice(0, 6);

const EXTENSION = await buildTestExtension(
  OUT,
  "OpenBot take control test",
  `import { installExecutor, runCommand, runOutsideHolds } from ${JSON.stringify(EXECUTOR)};
installExecutor();
const started = new Map();
Object.assign(globalThis, {
  start: (key, command, holdMs, agentId) => {
    const context = {
      agentId,
      groupId: null,
      allow: async () => undefined,
      addToGroup: async () => undefined,
      watchDownloads: async (_url, _allowed, action) => ({ value: await action(), downloads: [] }),
      labels: ${JSON.stringify(LABELS)},
    };
    started.set(key, runOutsideHolds(command, Date.now() + holdMs, () => runCommand(command, context)).then(
      (result) => ({ ok: true, text: result.text, tab: result.tab }),
      (error) => ({ ok: false, code: error.code ?? "failed", text: String(error.message ?? error) }),
    ));
  },
  settled: (key) => Promise.race([started.get(key).then(() => true), Promise.resolve(false)]),
  answer: (key) => started.get(key),
});
`,
  { manifest: { permissions: ["debugger", "tabs", "tabGroups", "storage"] } },
);

const DIALOG_PAGES = {
  dialog: "",
  "dialog-in-shadow-root": "",
  "dialog-with-no-backdrop": "dialog::backdrop{display:none}",
};
const dialogPage = (path: string, css: string) =>
  htmlPage(`<title>Job ${run}</title><h1>Job ${run}</h1><button type="button" id="open">Easy Apply</button><div id="place"></div>
<script>const place = document.querySelector("#place");
const root = ${path === "dialog-in-shadow-root"} ? place.attachShadow({ mode: "open" }) : place;
root.innerHTML = \`<style>${css}</style>
<dialog id="apply" style="width:700px;height:640px;transform:translateX(0)"><label>Phone <input id="phone"></label>
<button type="button" id="next">Next</button>
<button type="button" id="low" style="position:fixed;bottom:4px;left:50%;transform:translateX(-50%)">Low button</button></dialog>
<dialog id="ask"><button type="button" id="keep">Keep</button></dialog>\`;
const [apply, ask] = root.querySelectorAll("dialog");
document.querySelector("#open").addEventListener("click", () => apply.showModal());
root.querySelector("#next").addEventListener("click", () => ask.showModal());
root.querySelector("#keep").addEventListener("click", () => ask.close());
root.querySelector("#low").addEventListener("click", () => { document.body.dataset.low = "yes"; });
apply.addEventListener("click", (event) => {
  const box = apply.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) apply.close();
});</script>`);
const slottedPage = () =>
  htmlPage(`<title>Slotted ${run}</title><site-dialog><site-button style="position:fixed;bottom:16px;left:50%;transform:translateX(-50%)">Submit application</site-button></site-dialog>
<script>const button = document.querySelector("site-button");
button.attachShadow({ mode: "open" }).innerHTML = "<button type='button'><slot></slot></button>";
button.addEventListener("click", () => { document.body.dataset.sent = String(Number(document.body.dataset.sent ?? 0) + 1); });
const root = document.querySelector("site-dialog").attachShadow({ mode: "open" });
root.innerHTML = "<dialog style='width:700px;height:640px'><slot></slot></dialog>";
root.querySelector("dialog").showModal();</script>`);
const noPage = () => new Response(null, { status: 204 });
const answerHeldPages = Promise.withResolvers<void>();

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: async (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/empty") {
      await Bun.sleep(EMPTY_ANSWER_MS);
      return noPage();
    }
    if (path === "/app") return new Response(null, { status: 302, headers: { location: "openbot-e2e://open" } });
    if (path.startsWith("/held/")) {
      await answerHeldPages.promise;
      return path === "/held/slow" ? htmlPage(`<title>Slow ${run}</title><h1>Slow page ${run}</h1>`) : noPage();
    }
    for (const [name, css] of Object.entries(DIALOG_PAGES)) if (path === `/${name}`) return dialogPage(name, css);
    if (path === "/slotted") return slottedPage();
    return path === "/next"
      ? htmlPage(`<title>Next ${run}</title><h1>Next page ${run}</h1>`)
      : htmlPage(`<title>Request a demo ${run}</title>
<style>body{font:16px system-ui;margin:40px;height:1400px}label{display:block;margin:12px 0}input{font:inherit;padding:6px}</style>
<h1>Request a demo ${run}</h1>
<label>Company <input id="company" name="company"></label>
<label>Work email <input id="email" name="email"></label>
<button type="button" id="send">Send request</button>
<button type="button" id="accept" style="position:fixed;bottom:20px;left:50%;transform:translateX(-50%)">Accept cookies</button>
<script>document.querySelector("#send").addEventListener("click", () => { document.body.dataset.sent = String(Number(document.body.dataset.sent ?? 0) + 1); });
document.querySelector("#accept").addEventListener("click", () => { document.body.dataset.accepted = "yes"; });</script>`);
  },
});
const pageUrl = `http://127.0.0.1:${server.port}/`;

const profile = resolve(tmpdir(), `${NAME}-${run}`);
const context = await chromium.launchPersistentContext(profile, {
  ...(executable ? { executablePath: executable } : { channel: "chromium" }),
  headless: true,
  viewport: { width: 1000, height: 700 },
  args: extensionFlags(EXTENSION),
});
interface Step {
  ok: boolean;
  text: string;
  tab?: { id: string; url: string };
}
interface Report {
  run: string;
  agentIsland?: string;
  userIsland?: string;
  heldWhileUserTyped?: boolean;
  heldClick?: Step;
  staleType?: Step;
  clickUnderBar?: Step;
  acceptedUnderBar?: string;
  snapshotAfterDone?: Step;
  agentClick?: Step;
  islandAfterAgentClick?: string;
  islandAfterScriptClick?: string;
  takeOverIsland?: string;
  islandAfterNavigation?: string;
  heldTooLong?: Step;
  sentCount?: string;
  dialogs: string[];
  valueAfterMacSelectAll?: string;
  unloaded: Record<string, Step>;
  screenshots: string[];
  passed: boolean;
}
const report: Report = { run, dialogs: [], unloaded: {}, screenshots: [], passed: false };

async function island(page: Page): Promise<string> {
  const handle = page.locator("openbot-agent-overlay");
  const label = await handle.locator("#label").textContent();
  const button = await handle.locator("#handoff").textContent();
  return `${label} | ${button}`;
}

async function waitForIsland(page: Page, expected: string): Promise<string> {
  await page.waitForFunction(
    (wanted) => {
      const root = document.querySelector("openbot-agent-overlay")?.shadowRoot;
      return (
        `${root?.getElementById("label")?.textContent} | ${root?.getElementById("handoff")?.textContent}` === wanted
      );
    },
    expected,
    { timeout: 10_000 },
  );
  return island(page);
}

async function waitForBarIn(page: Page, component: string): Promise<void> {
  await page.waitForFunction(
    (name) => document.querySelector(name)?.shadowRoot?.querySelector("dialog > openbot-agent-overlay"),
    component,
    { timeout: 10_000 },
  );
}

async function shoot(page: Page, name: string): Promise<void> {
  await page.waitForFunction(() =>
    (document.querySelector("openbot-agent-overlay")?.getAnimations() ?? []).every(
      (animation) => animation.id === "life" || animation.playState !== "running",
    ),
  );
  await page.mouse.move(0, 0);
  const path = resolve(OUT, `${name}.png`);
  await page.screenshot({ path });
  report.screenshots.push(path);
}

const AGENT = `${LABELS.working} | ${LABELS.takeOver}`;
const USER = `${LABELS.userControl} | ${LABELS.done}`;

try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  await page.goto(pageUrl);
  const tabId = await extensionTabId(worker, pageUrl);
  let key = 0;
  const start = async (command: ClientBrowserCommand, holdMs = COMMAND_MS, agentId = "ada"): Promise<string> => {
    key += 1;
    await worker.evaluate(
      `globalThis.start(${key}, ${JSON.stringify(command)}, ${holdMs}, ${JSON.stringify(agentId)})`,
    );
    return String(key);
  };
  const answer = async (id: string): Promise<Step> => {
    const value = await worker.evaluate<unknown>(`globalThis.answer(${id})`);
    assert.ok(isDynamicRecord(value) && isString(value.text));
    const { tab } = value;
    return {
      ok: value.ok === true,
      text: value.text,
      ...(isDynamicRecord(tab) && { tab: { id: String(tab.id), url: String(tab.url) } }),
    };
  };
  const command = async (value: ClientBrowserCommand, holdMs = COMMAND_MS) => answer(await start(value, holdMs));
  const settled = async (id: string) => (await worker.evaluate<unknown>(`globalThis.settled(${id})`)) === true;
  const sent = () => page.evaluate(() => document.body.dataset.sent ?? "0");

  const snapshot = await command({ kind: "snapshot", tabId });
  assert.ok(snapshot.ok, snapshot.text);
  report.agentIsland = await waitForIsland(page, AGENT);
  await shoot(page, "1-agent");

  await page.locator("#company").click();
  report.userIsland = await waitForIsland(page, USER);
  await shoot(page, "2-user");

  const sendRef = /\[(e\d+)\] button "Send request"/u.exec(snapshot.text)?.[1];
  assert.ok(sendRef, "The snapshot has the Send button.");
  const held = await start({ kind: "click", tabId, target: { ref: sendRef } });
  await page.keyboard.type("Acme Ops");
  report.heldWhileUserTyped = !(await settled(held));
  assert.ok(report.heldWhileUserTyped, "The agent click waits while the person controls the tab.");
  assert.equal(await sent(), "0", "The held click did not reach the page.");

  await page.locator("openbot-agent-overlay").locator("#handoff").click();
  report.heldClick = await answer(held);
  assert.ok(!report.heldClick.ok, "The held click answers as a failure, so a script stops.");
  assert.match(report.heldClick.text, /gave it back/u, "The held click says that the person gave the tab back.");
  assert.match(report.heldClick.text, /did not run/u);
  assert.equal(await sent(), "0", "The held click did not run after Done.");
  await waitForIsland(page, AGENT);
  await shoot(page, "3-resumed");

  const companyRef = /\[(e\d+)\] input text "Company"/u.exec(snapshot.text)?.[1];
  assert.ok(companyRef, "The snapshot has the Company field.");
  report.staleType = await command({
    kind: "type",
    tabId,
    target: { ref: companyRef },
    text: "Northwind Labs",
    submit: false,
  });
  assert.ok(!report.staleType.ok, "A stale action answers as a failure.");
  assert.match(report.staleType.text, /did not run/u, "An action before a new snapshot does not run after Done.");
  assert.equal(
    await page.locator("#company").inputValue(),
    "Acme Ops",
    "An action that the agent planned before Done keeps the change of the person.",
  );

  report.snapshotAfterDone = await command({ kind: "snapshot", tabId });
  assert.match(report.snapshotAfterDone.text, /value="Acme Ops"/u, "The agent reads the change of the person.");

  const acceptRef = /\[(e\d+)\] button "Accept cookies"/u.exec(report.snapshotAfterDone.text)?.[1];
  assert.ok(acceptRef, "The snapshot has the button under the bar.");
  report.clickUnderBar = await command({ kind: "click", tabId, target: { ref: acceptRef } });
  assert.match(report.clickUnderBar.text, /^Clicked/u, report.clickUnderBar.text);
  report.acceptedUnderBar = await page.evaluate(() => document.body.dataset.accepted ?? "no");
  assert.equal(report.acceptedUnderBar, "yes", "An agent click under the bar reaches the page.");
  assert.equal(await island(page), AGENT, "An agent click under the bar does not take control from the agent.");

  const freshRef = /\[(e\d+)\] button "Send request"/u.exec(report.snapshotAfterDone.text)?.[1];
  assert.ok(freshRef);
  report.agentClick = await command({ kind: "click", tabId, target: { ref: freshRef } });
  assert.ok(report.agentClick.ok, report.agentClick.text);
  assert.match(report.agentClick.text, /^Clicked/u, report.agentClick.text);
  report.sentCount = await sent();
  assert.equal(report.sentCount, "1", "The agent click reached the page.");
  report.islandAfterAgentClick = await island(page);
  assert.equal(report.islandAfterAgentClick, AGENT, "The click of the agent does not take control from it.");

  if (process.platform === "darwin") {
    const fieldRef = /\[(e\d+)\] input text "Company"/u.exec(report.snapshotAfterDone.text)?.[1];
    assert.ok(fieldRef);
    const steps: ClientBrowserCommand[] = [
      { kind: "click", tabId, target: { ref: fieldRef } },
      { kind: "press", tabId, key: "Meta+A" },
      { kind: "press", tabId, key: "Backspace" },
    ];
    for (const step of steps) {
      const result = await command(step);
      assert.ok(result.ok, result.text);
    }
    report.valueAfterMacSelectAll = await page.locator("#company").inputValue();
    assert.equal(report.valueAfterMacSelectAll, "", "Meta+A selects the full text of the field on a Mac.");
  }

  await page.evaluate(() =>
    document.querySelector("openbot-agent-overlay")?.shadowRoot?.getElementById("handoff")?.click(),
  );
  await command({ kind: "snapshot", tabId });
  report.islandAfterScriptClick = await island(page);
  assert.equal(report.islandAfterScriptClick, AGENT, "A page script cannot press Take over.");

  await page.locator("openbot-agent-overlay").locator("#handoff").click();
  report.takeOverIsland = await waitForIsland(page, USER);

  await page.goto(`${pageUrl}next`);
  report.islandAfterNavigation = await waitForIsland(page, USER);
  await shoot(page, "4-user-after-navigation");

  report.heldTooLong = await command({ kind: "snapshot", tabId }, SHORT_HOLD_MS);
  assert.ok(!report.heldTooLong.ok, "A command that waits too long answers as a failure.");
  assert.match(report.heldTooLong.text, /still controls/u, "A command that waits too long says so.");

  await page.locator("openbot-agent-overlay").locator("#handoff").click();
  await waitForIsland(page, AGENT);
  const last = await command({ kind: "snapshot", tabId });
  assert.match(last.text, new RegExp(`Next page ${run}`, "u"), "The agent reads the page that the person opened.");

  for (const name of Object.keys(DIALOG_PAGES)) {
    const site = await context.newPage();
    await site.goto(`${pageUrl}${name}`);
    const siteTab = await extensionTabId(worker, `${pageUrl}${name}`);
    const bar = site.locator("openbot-agent-overlay");
    const shows = (button: string) => bar.locator("#handoff", { hasText: button }).waitFor({ timeout: 10_000 });
    const handBack = async () => {
      await shows(LABELS.done);
      await bar.locator("#handoff").click({ timeout: 10_000 });
      await shows(LABELS.takeOver);
      const read = await command({ kind: "snapshot", tabId: siteTab });
      assert.ok(read.ok, read.text);
      assert.doesNotMatch(read.text, /Take over/u, "The agent does not read the bar as a part of the dialog.");
    };
    const clickText = async (text: string) => {
      const clicked = await command({ kind: "click", tabId: siteTab, target: { text } });
      assert.match(clicked.text, /^Clicked/u, clicked.text);
    };
    await clickText("Easy Apply");
    await site.locator("#phone").click();
    await shows(LABELS.done);
    await shoot(site, `5-${name}`);
    await handBack();
    assert.ok(await site.locator("#apply").isVisible(), "A click on the bar keeps the dialog of the site open.");
    await clickText("Low button");
    assert.equal(await site.evaluate(() => document.body.dataset.low), "yes", "The agent can click under the bar.");

    await site.locator("#phone").click();
    await site.locator("#next").click();
    await handBack();
    await site.locator("#keep").click();
    await shows(LABELS.done);
    await site.locator("#phone").focus();
    const onBar = () => bar.evaluate((host) => host.shadowRoot?.activeElement?.id === "handoff");
    for (let press = 0; press < 8 && !(await onBar()); press += 1) await site.keyboard.press("Tab");
    assert.ok(await onBar(), "The keyboard reaches the bar in the dialog.");
    await site.keyboard.press("Enter");
    await shows(LABELS.takeOver);
    assert.ok((await command({ kind: "snapshot", tabId: siteTab })).ok);

    await site.locator("#phone").click();
    await shows(LABELS.done);
    await site.locator("#apply").evaluate((dialog: HTMLDialogElement) => {
      dialog.close();
      dialog.showModal();
    });
    await handBack();

    await site.locator("#phone").click();
    await shows(LABELS.done);
    await site.locator("#apply").evaluate((dialog) => dialog.remove());
    await handBack();
    assert.equal(await bar.count(), 1, "One bar is on the page after the site removes its dialog.");
    report.dialogs.push(name);
    await site.close();
  }

  const slotted = await context.newPage();
  await slotted.goto(`${pageUrl}slotted`);
  const slottedTab = await extensionTabId(worker, `${pageUrl}slotted`);
  const buttons = await command({ kind: "snapshot", tabId: slottedTab });
  await waitForBarIn(slotted, "site-dialog");
  const submitRef = /\[(e\d+)\] button "Submit application"/u.exec(buttons.text)?.[1];
  assert.ok(submitRef, "The snapshot has the button of the web component.");
  for (const target of [{ ref: submitRef }, { text: "Submit application" }, { x: 500, y: 670 }]) {
    const clicked = await command({ kind: "click", tabId: slottedTab, target });
    assert.match(clicked.text, /^Clicked .*Submit application/u, clicked.text);
  }
  assert.equal(await slotted.evaluate(() => document.body.dataset.sent), "3", "Each click under the bar arrives.");
  await slotted.close();

  const unloadedStep = async (name: string, value: ClientBrowserCommand, agentId = "ada"): Promise<Step> => {
    const step = await answer(await start(value, COMMAND_MS, agentId));
    report.unloaded[name] = step;
    return step;
  };
  const tabIds = () => worker.evaluate<number[]>("chrome.tabs.query({}).then((tabs) => tabs.map((tab) => tab.id))");
  const unloadedRecords = () =>
    worker.evaluate<number>("chrome.storage.session.get(null).then((items) => Object.keys(items).length)");
  const waitForAddress = async (id: string, reached: (address: string) => boolean): Promise<void> => {
    const deadline = Date.now() + 10_000;
    const address = `chrome.tabs.get(${id}).then((tab) => tab.url || tab.pendingUrl || "")`;
    while (!reached(await worker.evaluate<string>(address))) {
      assert.ok(Date.now() < deadline, "The tab did not reach the expected address in time.");
      await Bun.sleep(100);
    }
  };
  const tabsBefore = await tabIds();
  const empty = await unloadedStep("open an address with no page", { kind: "open", url: `${pageUrl}empty` });
  assert.ok(!empty.ok, "An address with no page fails.");
  assert.match(empty.text, /closed the empty tab/u);
  assert.deepEqual(await tabIds(), tabsBefore, "OpenBot closes the empty tab.");

  const app = await unloadedStep("open an app link", { kind: "open", url: `${pageUrl}app` });
  assert.ok(app.ok && app.tab, "The tab of an app link stays open.");
  assert.match(app.text, /open an app/u);
  assert.ok((await tabIds()).includes(Number(app.tab.id)), "Chrome can still ask the person about the app.");
  const appWait = await unloadedStep("wait on an app link", { kind: "wait_for", tabId: app.tab.id, ms: 100 });
  assert.ok(appWait.ok, "The agent can wait for the answer of the person.");
  const appClose = await unloadedStep("close an app link", { kind: "close_tab", tabId: app.tab.id });
  assert.ok(appClose.ok, "The agent can close the tab of an app link.");

  const stopped = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
  const refusedUrl = `http://127.0.0.1:${stopped.port}/`;
  await stopped.stop(true);
  const refused = await unloadedStep("open a refused local page", { kind: "open", url: refusedUrl });
  assert.ok(refused.ok && refused.tab, "The tab of a refused page stays open.");
  assert.equal(refused.tab.url, refusedUrl, "The tab keeps the address that Chrome refused.");
  assert.ok((await unloadedStep("close a refused page", { kind: "close_tab", tabId: refused.tab.id })).ok);
  const looping = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => Response.redirect(request.url) });
  for (const [url, code] of [
    [refusedUrl, "ERR_CONNECTION_REFUSED"],
    [`http://127.0.0.1:${looping.port}/`, "ERR_TOO_MANY_REDIRECTS"],
    [`https://127.0.0.1:${looping.port}/`, "ERR_SSL_PROTOCOL_ERROR"],
  ] as const) {
    const opened = await unloadedStep(`open a page with ${code}`, { kind: "open", url });
    assert.ok(opened.tab, `The tab of a page with ${code} stays open.`);
    const read = await unloadedStep(`snapshot with ${code}`, { kind: "snapshot", tabId: opened.tab.id });
    assert.match(read.text, /^Title: [^\n]*\nURL: chrome-error:\/\//u, "The server can see Chrome's error page.");
    assert.ok(read.text.includes(code), `The server can see ${code}.`);
    assert.ok((await unloadedStep(`close a page with ${code}`, { kind: "close_tab", tabId: opened.tab.id })).ok);
  }
  await looping.stop(true);

  const openHeld = (path: string) => start({ kind: "open", url: `${pageUrl}held/${path}` });
  const opens = [await openHeld("late"), await openHeld("slow"), await openHeld("closed"), await openHeld("moved")];
  const [late, slow, closed, moved] = await Promise.all(
    opens.map(async (id) => {
      const opened = await answer(id);
      report.unloaded[`open ${id}`] = opened;
      assert.ok(opened.ok && opened.tab, "A page that is still loading opens.");
      assert.match(opened.text, /is still loading/u);
      return opened.tab;
    }),
  );
  assert.ok(late && slow && closed && moved);
  assert.equal(slow.url, `${pageUrl}held/slow`, "The agent gets the address that is loading.");
  const loading = await unloadedStep("snapshot while loading", { kind: "snapshot", tabId: slow.id });
  assert.ok(!loading.ok);
  assert.match(loading.text, /still loading/u);
  const waited = await unloadedStep("wait while loading", { kind: "wait_for", tabId: slow.id, ms: 100 });
  assert.ok(waited.ok, "The agent can wait on a tab that is loading.");
  const closedLoading = await unloadedStep("close while loading", { kind: "close_tab", tabId: closed.id }, "bo");
  assert.ok(closedLoading.ok, "An agent can close a tab that is loading a web page.");

  answerHeldPages.resolve();
  await waitForAddress(late.id, (address) => address === "");
  await waitForAddress(moved.id, (address) => address === "");
  const loaded = await unloadedStep("snapshot after the load", { kind: "snapshot", tabId: slow.id });
  assert.match(loaded.text, new RegExp(`Slow page ${run}`, "u"), "The agent uses the tab after the page loads.");
  assert.equal(await unloadedRecords(), 2, "Only the two empty tabs keep a record.");
  assert.ok((await unloadedStep("close after the load", { kind: "close_tab", tabId: slow.id })).ok);

  const lateRead = await unloadedStep("snapshot of an empty tab", { kind: "snapshot", tabId: late.id });
  assert.ok(!lateRead.ok);
  assert.match(lateRead.text, /No web page loaded/u);
  const otherClose = await unloadedStep("close by another agent", { kind: "close_tab", tabId: late.id }, "bo");
  assert.ok(!otherClose.ok, "Only the agent that opened an empty tab can close it.");
  const openerClose = await unloadedStep("close by the opener", { kind: "close_tab", tabId: late.id });
  assert.ok(openerClose.ok, "The agent that opened the empty tab can close it.");

  await worker.evaluate(`chrome.tabs.update(${moved.id}, { url: "chrome://version" })`);
  await waitForAddress(moved.id, (address) => address.startsWith("chrome:"));
  const movedClose = await unloadedStep("close a moved tab", { kind: "close_tab", tabId: moved.id });
  assert.ok(!movedClose.ok, "The agent cannot close a tab that the person moved to a non-web page.");
  await worker.evaluate(`chrome.tabs.remove(${moved.id})`);
  assert.deepEqual(await tabIds(), tabsBefore, "No test tab stays open.");
  assert.equal(await unloadedRecords(), 0, "No record stays.");
  report.passed = true;
} finally {
  answerHeldPages.resolve();
  writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await context.close();
  server.stop(true);
  rmSync(profile, { recursive: true, force: true });
}
process.stdout.write(`${NAME}: passed. Report: ${resolve(OUT, "report.json")}\n`);
