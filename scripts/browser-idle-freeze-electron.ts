import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { Effect } from "effect";
import { app, type BrowserWindow, type WebContents, webContents } from "electron";
import { z } from "zod";
import { BrowserHost } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { DynamicToolCallParams } from "../src/backend/protocol";
import {
  argument,
  browserToolParams,
  closeFixture,
  fixturePaths,
  fixtureProgress,
  hiddenFixtureWindow,
  launchFixture,
  listenOnLoopback,
  toolText,
  writeFixtureReport,
} from "./browser-electron-fixture";
import { parseBrowserToolText } from "./browser-snapshot-text";

const { fixtureRoot, reportPath } = fixturePaths();
const runId = argument("run-id");

const FREEZE_MS = 3_000;
const STILL_WINDOW_MS = 2_500;
const STATE_DEADLINE_MS = 20_000;
const VIEW_BOUNDS = { x: 0, y: 0, width: 800, height: 600 };
const OWNERS = [{ id: "fixture-agent", threadId: "fixture-thread" }];

const TIMER_PAGE = `<!doctype html><meta charset="utf-8"><title>tick 0</title>
<main><p id="out">Idle timer page</p></main>
<script>
  let ticks = 0;
  window.lifecycle = [];
  document.addEventListener("freeze", () => window.lifecycle.push("freeze"));
  document.addEventListener("resume", () => window.lifecycle.push("resume"));
  window.readTicks = () => ticks;
  setInterval(() => {
    ticks += 1;
    document.title = "tick " + ticks;
  }, 50);
</script>`;

const STORE_PAGE = `<!doctype html><meta charset="utf-8"><title>tick 0</title>
<main><p>Store page</p></main>
<script>
  let ticks = 0;
  window.versionChanges = 0;
  window.readTicks = () => ticks;
  window.holdStore = () => new Promise((resolve, reject) => {
    const request = indexedDB.open("store");
    request.onupgradeneeded = () => request.result.createObjectStore("items");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        window.versionChanges += 1;
        db.close();
        setTimeout(() => window.holdStore(), 100);
      };
      resolve(db.version);
    };
  });
  window.upgradeStore = (version) => new Promise((resolve) => {
    const request = indexedDB.open("store", version);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("items")) request.result.createObjectStore("items");
    };
    request.onerror = () => resolve("error");
    request.onsuccess = () => {
      request.result.close();
      resolve("success");
    };
  });
  setInterval(() => {
    ticks += 1;
    document.title = "tick " + ticks;
  }, 50);
</script>`;

const SIGN_IN_PAGE = `<!doctype html><meta charset="utf-8"><title>sign-in</title>
<main><p>Sign-in page</p></main>
<script>
  const query = new URLSearchParams(location.search);
  if (query.has("seed") && localStorage.seeded !== "yes") {
    localStorage.seeded = "yes";
    localStorage.token = "signed-in";
  }
  const token = localStorage.getItem("token");
  localStorage.removeItem("token");
  document.title = token === null ? "signed out" : "signed in";
  addEventListener("beforeunload", (event) => {
    if (event.isTrusted && token !== null) localStorage.token = token;
    if (query.has("guard")) event.preventDefault();
    if (query.has("hang")) for (;;);
  });
</script>`;

const LAUNCH_PAGE = `<!doctype html><meta charset="utf-8"><title>launcher</title>
<a id="independent" href="/timer?independent" target="_blank">independent</a>
<a id="linked" href="/timer?linked" target="_blank" rel="opener">linked</a>`;

const scriptSchema = z.object({
  status: z.literal("completed"),
  value: z.object({
    before: z.number(),
    after: z.number(),
    lifecycle: z.array(z.string()),
  }),
});

const { phase, recordCases, passedReport, reportFailure } = fixtureProgress(runId);
const measurements: Record<string, number | string | boolean> = {};
const uploads: ServerResponse[] = [];
const server = createServer((request, response) => {
  if (request.url === "/upload") {
    request.resume();
    uploads.push(response);
    return;
  }
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  if (request.url?.startsWith("/sign-in")) response.end(SIGN_IN_PAGE);
  else response.end(request.url === "/launch" ? LAUNCH_PAGE : TIMER_PAGE);
});

const heldFrames: (() => void)[] = [];
const storeServer = createServer(async (request, response) => {
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  if (request.url === "/store?frame") await new Promise<void>((resolve) => heldFrames.push(resolve));
  response.end(STORE_PAGE);
});

let browser: BrowserHost | undefined;
let window: BrowserWindow | undefined;
const toolParams = browserToolParams("idle-freeze");

void launchFixture(fixtureRoot, main);

async function main(): Promise<void> {
  phase("entry-start");
  try {
    const fixturePort = await listenOnLoopback(server);
    const timerUrl = `http://127.0.0.1:${fixturePort}/timer`;
    const storeOrigin = `http://127.0.0.1:${await listenOnLoopback(storeServer)}`;
    await app.whenReady();
    phase("electron-ready");
    const fixtureWindow = hiddenFixtureWindow(1024, 768, 0);
    window = fixtureWindow;
    fixtureWindow.showInactive();
    const statePath = join(fixtureRoot, "tabs.json");
    let lowMemory = false;
    const hostOptions = {
      idleMemoryLow: Effect.sync(() => lowMemory),
      tabSleep: { sweepMs: 100, awakeGraceMs: 10 * 60_000, freezeMs: FREEZE_MS, lowMemoryMs: 0 },
    };
    browser = new BrowserHost(window, join(fixtureRoot, "downloads"), statePath, hostOptions);
    const host = browser;
    const call = (target: BrowserHost, tool: string, args: DynamicToolCallParams["arguments"]) =>
      runCauseEffect(target.handleDynamicTool(toolParams(tool, args)));
    const ticksDuringCall = async (target: BrowserHost, tabId: string) =>
      scriptSchema.parse(
        parseBrowserToolText(
          toolText(
            await call(target, "run_script", {
              tabId,
              script: `
              const before = await evaluate("readTicks()");
              await waitFor(async () => (await evaluate("readTicks()")) > before);
              const after = await evaluate("readTicks()");
              const lifecycle = await evaluate("window.lifecycle");
              return { before, after, lifecycle };
            `,
            }),
          ),
        ),
      );

    phase("idle-selected-tab-freezes");
    const tab = await runCauseEffect(host.open(timerUrl, "fixture-thread", "fixture-agent"));
    assert.equal(host.activeTabId, tab.id, "The opened tab is not the selected tab.");
    const contents = timerContents(timerUrl);
    const openedTicks = ticks(contents);
    await waitForTicks(contents, (value) => value > openedTicks, "The new tab did not run its timer.");
    recordCases("new-tab-runs-timer");
    const frozenAfterMs = await waitForStill(contents, "The idle selected tab was not frozen.");
    measurements.freezeObservedMs = frozenAfterMs;
    measurements.frozenTicks = ticks(contents);
    recordCases("idle-unseen-selected-tab-freezes", "freeze-outlives-debugger-detach");

    phase("agent-call-thaws");
    const result = await ticksDuringCall(host, tab.id);
    measurements.ticksDuringCall = result.value.after - result.value.before;
    measurements.lifecycle = result.value.lifecycle.join(",");
    assert(result.value.after > result.value.before, "The page timer did not run during the agent call.");
    assert(
      result.value.lifecycle.includes("freeze") && result.value.lifecycle.at(-1) === "resume",
      `The page did not see a freeze and a resume: ${result.value.lifecycle.join(",")}`,
    );
    recordCases("agent-call-thaws-tab", "page-sees-freeze-and-resume");
    const image = await runCauseEffect(host.screenshot(tab.id));
    assert(image.startsWith("data:image/") && image.length > 1_000, "The thawed tab gave no screenshot.");
    recordCases("thawed-tab-draws-screenshot");

    phase("idle-tab-freezes-again");
    measurements.refreezeObservedMs = await waitForStill(contents, "The tab was not frozen again after the call.");
    recordCases("tab-freezes-again-after-use");

    phase("shown-tab-stays-awake");
    await runCauseEffect(host.setVisible({ visible: true, bounds: VIEW_BOUNDS }));
    const shownTicks = ticks(contents);
    await waitForTicks(contents, (value) => value > shownTicks, "The shown tab did not thaw.");
    await expectAwake(contents, "The shown selected tab was frozen.");
    recordCases("shown-selected-tab-stays-awake");

    phase("upload-keeps-shown-tab-awake");
    await contents.executeJavaScript(
      `void fetch("/upload", { method: "POST", body: new Blob(["part"]) }).catch(() => undefined)`,
    );
    fixtureWindow.hide();
    await expectAwake(contents, "The shown tab was frozen while its page sent a file.");
    assert.equal(uploads.length, 1, "The fixture did not get the upload.");
    recordCases("upload-keeps-shown-tab-awake");
    for (const upload of uploads) upload.end();

    phase("hidden-window-freezes-shown-tab");
    measurements.hiddenWindowFreezeObservedMs = await waitForStill(
      contents,
      "The shown tab was not frozen while the window was hidden.",
    );
    recordCases("hidden-window-freezes-shown-tab");
    const hiddenTicks = ticks(contents);
    fixtureWindow.showInactive();
    await waitForTicks(contents, (value) => value > hiddenTicks, "The shown tab did not thaw with its window.");
    await expectAwake(contents, "The shown tab was frozen again in a visible window.");
    recordCases("shown-window-thaws-shown-tab");
    await runCauseEffect(host.setVisible({ visible: false }));

    phase("upload-keeps-hidden-tab-awake");
    const sentBefore = uploads.length;
    const send = async (body: string, from = "window", options = "") => {
      const sent = uploads.length;
      await contents.executeJavaScript(
        `void ${from}.fetch("/upload", { method: "POST", body: ${body}${options} }).catch(() => undefined)`,
      );
      await waitForTicks(contents, () => uploads.length > sent, "The fixture did not get the request.");
    };
    await send('new Blob(["part"])');
    lowMemory = true;
    await contents.executeJavaScript(`new Promise((resolve) => {
      const frame = document.createElement("iframe");
      frame.onload = () => resolve(true);
      frame.src = "/launch";
      document.body.append(frame);
    })`);
    await send('new Blob(["last"])', "frames[0]", ", keepalive: true");
    await contents.executeJavaScript('document.querySelector("iframe").remove()');
    await send("JSON.stringify({ beat: 1 })");
    await expectAwake(contents, "The hidden tab was frozen or unloaded while its page sent a file.");
    recordCases("upload-keeps-hidden-tab-awake", "low-memory-keeps-uploading-tab-loaded");
    lowMemory = false;
    for (const upload of uploads.slice(sentBefore, -1)) upload.end();
    measurements.uploadEndFreezeObservedMs = await waitForStill(
      contents,
      "The hidden tab was not frozen after its upload, while a small message was open.",
    );
    recordCases(
      "hidden-tab-freezes-after-upload",
      "removed-frame-upload-ends",
      "small-message-does-not-keep-hidden-tab-awake",
    );
    uploads.at(-1)?.end();

    phase("restore-unwatched");
    await runCauseEffect(host.destroy());
    browser = undefined;
    const restored = new BrowserHost(window, join(fixtureRoot, "downloads"), statePath, hostOptions);
    browser = restored;
    await runCauseEffect(restored.restore(OWNERS));
    assert.equal(restored.activeTabId, tab.id, "The selected tab was not restored.");
    assert(
      !liveContents().some((item) => item.getURL() === timerUrl || item.isLoading()),
      "The restored selected tab loaded its page while no person watched it.",
    );
    recordCases("restore-keeps-unwatched-selected-tab-unloaded");
    await runCauseEffect(restored.setVisible({ visible: true, bounds: VIEW_BOUNDS }));
    const shown = await waitForContents(timerUrl, "The restored tab did not load when shown.");
    const shownFrom = ticks(shown);
    await waitForTicks(shown, (value) => value > shownFrom, "The restored shown tab did not run.");
    recordCases("restored-tab-loads-when-shown");
    await runCauseEffect(restored.setVisible({ visible: false }));
    const snapshot = parseBrowserToolText(
      toolText(await call(restored, "snapshot", { tabId: tab.id, image: "never" })),
    );
    assert(
      z.object({ url: z.literal(timerUrl) }).safeParse(snapshot).success,
      "The agent snapshot of the restored tab failed.",
    );
    recordCases("restored-tab-answers-agent");

    phase("page-opened-tab-freezes");
    const origin = new URL(timerUrl).origin;
    const launcherTab = await runCauseEffect(restored.open(`${origin}/launch`, "fixture-thread", "fixture-agent"));
    const launcher = await waitForContents(`${origin}/launch`, "The launcher tab did not load.");
    const openFromPage = async (linkId: string, url: string) => {
      await call(restored, "snapshot", { tabId: launcherTab.id, image: "never" });
      await launcher.executeJavaScript(`document.getElementById(${JSON.stringify(linkId)}).click()`, true);
      const opened = await waitForContents(url, `The page did not open ${url}.`);
      const openedFrom = ticks(opened);
      await waitForTicks(opened, (value) => value > openedFrom, `The tab at ${url} did not run its timer.`);
      const tabId = restored.activeTabId;
      assert(tabId, `The tab at ${url} is not the selected tab.`);
      return { contents: opened, tabId };
    };
    const independent = await openFromPage("independent", `${origin}/timer?independent`);
    assert.equal(independent.contents.opener, null, "The target=_blank tab kept a link to its opener.");
    measurements.pageOpenedFreezeObservedMs = await waitForStill(
      independent.contents,
      "The idle tab that a page opened was not frozen.",
    );
    recordCases("idle-page-opened-tab-freezes");
    const thawed = await ticksDuringCall(restored, independent.tabId);
    assert(thawed.value.after > thawed.value.before, "The page-opened tab did not run during the agent call.");
    recordCases("agent-call-thaws-page-opened-tab");

    phase("linked-tab-stays-awake");
    const linked = await openFromPage("linked", `${origin}/timer?linked`);
    assert(linked.contents.opener, "The rel=opener tab has no link to its opener.");
    await expectAwake(linked.contents, "The tab with a live link to its opener was frozen.");
    recordCases("linked-page-opened-tab-stays-awake");

    phase("low-memory-sleep");
    lowMemory = true;
    await once(shown, "destroyed", { signal: AbortSignal.timeout(STATE_DEADLINE_MS) });
    assert(!linked.contents.isDestroyed() && !launcher.isDestroyed(), "A linked tab went to sleep.");
    recordCases("low-memory-unloads-idle-tab", "low-memory-keeps-linked-tabs-loaded");
    await runCauseEffect(restored.close(linked.tabId));
    if (!launcher.isDestroyed()) await once(launcher, "destroyed", { signal: AbortSignal.timeout(STATE_DEADLINE_MS) });
    lowMemory = false;
    assert(!independent.contents.isDestroyed(), "An independent popup went to sleep.");
    assert.equal(restored.activeTabId, launcherTab.id);
    recordCases("opener-can-sleep-after-last-linked-popup-closes");

    phase("close-hidden-selection");
    await runCauseEffect(restored.close(independent.tabId));
    await runCauseEffect(restored.close(launcherTab.id));
    assert.equal(restored.activeTabId, tab.id);
    assert.equal(restored.tabProcessIds().length, 0, "Closing a hidden tab loaded its replacement.");
    recordCases("hidden-replacement-stays-asleep");
    await runCauseEffect(restored.setVisible({ visible: true, bounds: VIEW_BOUNDS }));
    await waitForContents(timerUrl, "The replacement tab did not load when shown.");
    recordCases("shown-replacement-loads");
    await runCauseEffect(restored.setVisible({ visible: false }));

    phase("same-site-frozen-tab-releases-storage");
    const holderUrl = `${storeOrigin}/store?holder`;
    await runCauseEffect(restored.open(holderUrl, "other-thread", "other-agent"));
    const holder = await waitForContents(holderUrl, "The store tab of the other agent did not load.");
    assert.equal(await holder.executeJavaScript("window.holdStore()", true), 1);
    measurements.storeHolderFreezeObservedMs = await waitForStill(
      holder,
      "The idle store tab of the other agent was not frozen.",
    );
    recordCases("idle-tab-holding-site-storage-freezes");
    const visitorUrl = `${storeOrigin}/store?visitor`;
    const visitorTab = await runCauseEffect(restored.open(visitorUrl, "fixture-thread", "fixture-agent"));
    const visitor = await waitForContents(visitorUrl, "The store tab of this agent did not load.");
    assert.equal(
      await upgradeStore(visitor, 2, "The store upgrade waited on the frozen tab of another agent."),
      "success",
    );
    assert(
      (await holder.executeJavaScript("window.versionChanges", true)) >= 1,
      "The frozen store tab did not close its connection.",
    );
    recordCases("opening-same-site-thaws-frozen-tab-of-other-agent");
    await waitForStill(visitor, "The idle store tab of this agent was not frozen.");
    await waitForStill(holder, "The store tab of the other agent was not frozen again when the site was idle.");
    recordCases("same-site-tabs-freeze-again-when-idle");
    await call(restored, "snapshot", { tabId: visitorTab.id, image: "never" });
    assert.equal(
      await upgradeStore(visitor, 3, "The store upgrade after an agent call waited on a frozen tab."),
      "success",
    );
    recordCases("agent-call-thaws-frozen-tab-of-same-site");
    await waitForStill(visitor, "The store tab was not frozen again after the agent call.");
    await waitForStill(holder, "The store tab of the other agent was not frozen again after the agent call.");
    await runCauseEffect(restored.setVisible({ visible: true, bounds: VIEW_BOUNDS }));
    assert.equal(
      await upgradeStore(visitor, 4, "The store upgrade in the shown tab waited on a frozen tab."),
      "success",
    );
    recordCases("showing-tab-thaws-frozen-tab-of-same-site");
    const pendingNavigation = call(restored, "navigate", {
      tabId: visitorTab.id,
      url: `http://localhost:${fixturePort}/upload`,
    });
    await expectAwake(holder, "A request that did not commit let the other tab of the shown site freeze.");
    const pendingPage = uploads.at(-1);
    assert(pendingPage && !pendingPage.writableEnded, "The shown tab did not request the other page.");
    pendingPage.writeHead(204).end();
    await pendingNavigation;
    recordCases("pending-request-keeps-tab-of-shown-site-awake");
    fixtureWindow.hide();
    await waitForStill(visitor, "The shown store tab was not frozen while the window was hidden.");
    await waitForStill(holder, "The frozen shown tab kept the other tab of its site awake.");
    recordCases("hidden-window-freezes-all-tabs-of-same-site");
    await runCauseEffect(restored.setVisible({ visible: false }));
    fixtureWindow.showInactive();
    const embedderUrl = `${origin}/timer?embedder`;
    await runCauseEffect(restored.open(embedderUrl, "fixture-thread", "fixture-agent"));
    const embedder = await waitForContents(embedderUrl, "The page for the same-site frame did not load.");
    const frameUrl = `${storeOrigin}/store?frame`;
    await runCauseEffect(restored.setVisible({ visible: true, bounds: VIEW_BOUNDS }));
    const frameLoad = embedder.executeJavaScript(
      `new Promise((resolve) => {
        const frame = document.createElement("iframe");
        frame.onload = () => resolve(true);
        frame.src = ${JSON.stringify(frameUrl)};
        document.body.append(frame);
      })`,
      true,
    );
    await new Promise<void>((resolve) => setTimeout(resolve, FREEZE_MS));
    await waitForStill(holder, "The frozen store tab did not rest while the same-site frame was loading.");
    for (const release of heldFrames) release();
    await before(frameLoad, "The same-site frame did not finish its load.");
    const storeFrame = embedder.mainFrame.framesInSubtree.find((frame) => frame.url === frameUrl);
    assert(storeFrame, "The same-site frame did not load.");
    assert.equal(
      await upgradeStore(storeFrame, 5, "The store upgrade in a same-site frame waited on a frozen tab."),
      "success",
    );
    recordCases("same-site-frame-thaws-frozen-tab");
    await runCauseEffect(restored.setVisible({ visible: false }));

    phase("turn-end-freezes-agent-tab");
    await runCauseEffect(restored.destroy());
    browser = undefined;
    const running = new Set<string>();
    const turnHost = new BrowserHost(window, join(fixtureRoot, "downloads"), join(fixtureRoot, "turn-tabs.json"), {
      runningThreadIds: () => running,
      tabSleep: { sweepMs: 100, awakeGraceMs: 10 * 60_000, freezeMs: 10 * 60_000, turnEndFreezeMs: 500 },
    });
    browser = turnHost;
    const turnUrl = `${origin}/timer?turn`;
    const turnTab = await runCauseEffect(turnHost.open(turnUrl, "fixture-thread", "fixture-agent"));
    const turnContents = timerContents(turnUrl);
    running.add("fixture-thread");
    turnHost.endControl("fixture-thread", "fixture-turn");
    await expectAwake(turnContents, "The tab was frozen while its thread ran the next turn.");
    recordCases("running-thread-keeps-tab-awake");
    running.clear();
    turnHost.endControl("fixture-thread", "fixture-turn");
    measurements.turnEndFreezeObservedMs = await waitForStill(turnContents, "The tab was not frozen after the turn.");
    recordCases("turn-end-freezes-agent-tab");
    const turnTicks = ticks(turnContents);
    await runCauseEffect(turnHost.setVisible({ visible: true, bounds: VIEW_BOUNDS }));
    await waitForTicks(turnContents, (value) => value > turnTicks, "The tab did not thaw when shown.");
    turnHost.endControl("fixture-thread", "fixture-turn");
    await expectAwake(turnContents, "The shown tab was frozen after the turn.");
    recordCases("turn-end-keeps-shown-tab-awake");
    await runCauseEffect(turnHost.setVisible({ visible: false }));
    const pairUrl = `${origin}/timer?pair`;
    await runCauseEffect(turnHost.open(pairUrl, "fixture-thread", "fixture-agent"));
    const pairContents = await waitForContents(pairUrl, "The second tab of the turn did not load.");
    turnHost.endControl("fixture-thread", "fixture-turn");
    await waitForStill(turnContents, "A tab of the same site kept the first tab awake after the turn.");
    await waitForStill(pairContents, "A tab of the same site kept the second tab awake after the turn.");
    recordCases("turn-end-freezes-all-tabs-of-same-site");
    await runCauseEffect(turnHost.close(turnTab.id));

    phase("leaving-page-saves-sign-in");
    await runCauseEffect(turnHost.destroy());
    browser = undefined;
    const signInHost = () =>
      new BrowserHost(fixtureWindow, join(fixtureRoot, "downloads"), join(fixtureRoot, "sign-in-tabs.json"), {
        idleMemoryLow: Effect.sync(() => lowMemory),
        tabSleep: { sweepMs: 100, awakeGraceMs: 10 * 60_000, freezeMs: 500, lowMemoryMs: 0 },
        browserProfile: (agentId) => (agentId === "own-session-agent" ? { kind: "agent" } : { kind: "shared" }),
      });
    const openSignIn = async (host: BrowserHost, url: string) => {
      const opened = await runCauseEffect(host.open(url, "fixture-thread", "fixture-agent"));
      return { tabId: opened.id, contents: await waitForContents(url, "The sign-in page did not load.") };
    };
    const expectSignedIn = (contents: WebContents, message: string) =>
      assert.equal(contents.getTitle(), "signed in", message);
    let signIn = signInHost();
    browser = signIn;
    for (const query of ["seed", "seed&guard", "seed&hang"]) {
      const url = `${origin}/sign-in?${query}`;
      const sleeper = await openSignIn(signIn, url);
      expectSignedIn(sleeper.contents, "The sign-in page did not start signed in.");
      lowMemory = true;
      if (!sleeper.contents.isDestroyed())
        await once(sleeper.contents, "destroyed", { signal: AbortSignal.timeout(STATE_DEADLINE_MS) });
      lowMemory = false;
      await runCauseEffect(signIn.screenshot(sleeper.tabId));
      expectSignedIn(
        await waitForContents(url, "The page did not wake."),
        `A page (${query}) lost its sign-in asleep.`,
      );
      await runCauseEffect(signIn.close(sleeper.tabId));
      assert(!liveContents().some((item) => item.getURL() === url), "The closed page still ran after the close.");
    }
    recordCases("sleeping-page-saves-sign-in", "leave-guard-does-not-stop-sleep", "endless-leave-does-not-stop-sleep");
    const signInUrl = `${origin}/sign-in?seed`;
    expectSignedIn((await openSignIn(signIn, signInUrl)).contents, "The closed page lost its sign-in.");
    recordCases("closed-page-saves-sign-in");
    await runCauseEffect(signIn.destroy());
    assert(
      !liveContents().some((item) => item.getURL() === signInUrl),
      "The page still ran after the browser stopped.",
    );
    signIn = signInHost();
    browser = signIn;
    expectSignedIn(
      (await openSignIn(signIn, signInUrl)).contents,
      "The page lost its sign-in when the browser stopped.",
    );
    recordCases("stopped-browser-saves-sign-in");
    const openOwnSignIn = async (url: string) => {
      const opened = await runCauseEffect(signIn.open(url, "own-session-thread", "own-session-agent"));
      return { tabId: opened.id, contents: await waitForContents(url, "The page of the own session did not load.") };
    };
    const busy = await openOwnSignIn(`${origin}/sign-in?seed&own`);
    expectSignedIn(busy.contents, "The page of the own session did not start signed in.");
    const busyCall = runCauseEffect(
      signIn.handleDynamicTool({
        ...toolParams("evaluate", {
          tabId: busy.tabId,
          expression: "window.busy = true, new Promise((resolve) => setTimeout(resolve, 2000, 1))",
        }),
        ownerAgentId: "own-session-agent",
        threadId: "own-session-thread",
      }),
    );
    while (!(await busy.contents.executeJavaScript("window.busy === true")))
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    const closing = runCauseEffect(signIn.close(busy.tabId));
    await runCauseEffect(signIn.clearAgentSession("own-session-agent"));
    await Promise.all([closing, busyCall]);
    const cleared = await openOwnSignIn(`${origin}/sign-in?own`);
    assert.equal(cleared.contents.getTitle(), "signed out", "A closing page wrote its sign-in back after the clear.");
    recordCases("closing-page-does-not-undo-session-clear");

    await writeFixtureReport(
      reportPath,
      passedReport({
        platform: process.platform,
        measurements,
        scope:
          "Owned hidden native process, temporary profile, and loopback timer and IndexedDB pages. BrowserHost idle sweep with a short freeze delay, run_script, screenshot, setVisible, restore, tabs that a page opened with and without an opener link, and a frozen tab of another agent that holds the site storage. No provider calls.",
      }),
    );
  } catch (error) {
    await reportFailure(reportPath, error, { measurements });
  } finally {
    phase("native-cleanup");
    await closeFixture(browser, window, server, storeServer);
  }
}

function liveContents(): WebContents[] {
  return webContents.getAllWebContents().filter((item) => !item.isDestroyed());
}

function timerContents(url: string): WebContents {
  const contents = liveContents().find((item) => item.getURL() === url);
  assert(contents, "Missing the contents of the timer tab.");
  return contents;
}

function ticks(contents: WebContents): number {
  const value = /^tick (\d+)$/u.exec(contents.getTitle())?.[1];
  return value === undefined ? 0 : Number(value);
}

function nextTitle(contents: WebContents, untilMs: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      contents.off("page-title-updated", done);
      resolve();
    };
    const timer = setTimeout(done, Math.max(0, untilMs - Date.now()));
    contents.on("page-title-updated", done);
  });
}

async function waitForTicks(
  contents: WebContents,
  predicate: (value: number) => boolean,
  message: string,
  deadline = Date.now() + STATE_DEADLINE_MS,
): Promise<void> {
  while (!predicate(ticks(contents))) {
    if (Date.now() >= deadline) throw new Error(message);
    await nextTitle(contents, Math.min(deadline, Date.now() + 250));
  }
}

async function expectAwake(contents: WebContents, message: string): Promise<void> {
  const until = Date.now() + FREEZE_MS + STILL_WINDOW_MS;
  while (Date.now() < until) await nextTitle(contents, until);
  const before = ticks(contents);
  await waitForTicks(contents, (value) => value > before, message);
}

async function waitForStill(contents: WebContents, message: string): Promise<number> {
  const startedAt = Date.now();
  const deadline = startedAt + STATE_DEADLINE_MS;
  let value = ticks(contents);
  let stillSince = Date.now();
  while (Date.now() - stillSince < STILL_WINDOW_MS) {
    if (Date.now() >= deadline) throw new Error(message);
    await nextTitle(contents, Math.min(deadline, stillSince + STILL_WINDOW_MS));
    const current = ticks(contents);
    if (current !== value) {
      value = current;
      stillSince = Date.now();
    }
  }
  return stillSince - startedAt;
}

async function waitForContents(url: string, message: string): Promise<WebContents> {
  const deadline = Date.now() + STATE_DEADLINE_MS;
  for (;;) {
    const contents = liveContents().find((item) => item.getURL() === url && !item.isLoading());
    if (contents) return contents;
    if (Date.now() >= deadline) throw new Error(message);
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
}

function before<Value>(task: Promise<Value>, message: string): Promise<Value> {
  return Promise.race([
    task,
    new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error(message)), STATE_DEADLINE_MS).unref()),
  ]);
}

async function upgradeStore(
  contents: Pick<WebContents, "executeJavaScript">,
  version: number,
  message: string,
): Promise<string> {
  return z.string().parse(await before(contents.executeJavaScript(`window.upgradeStore(${version})`, true), message));
}
