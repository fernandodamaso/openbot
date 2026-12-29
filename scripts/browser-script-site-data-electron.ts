import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { redactText } from "@openbot/logging";
import { app, BrowserWindow, type WebContents, webContents } from "electron";
import { z } from "zod";
import { BrowserHost } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  argument,
  browserToolParams,
  destroyFixture,
  fixturePaths,
  launchFixture,
  writeFixtureReport,
} from "./browser-electron-fixture";

const { fixtureRoot, reportPath } = fixturePaths();
const runId = argument("run-id");
const stage = z.enum(["scripts", "after-restart"]).parse(argument("stage"));
const params = browserToolParams("script-site-data");
const WAIT_MS = 15_000;
const RELOAD_LIMIT = 3;

const WORKER = `self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open("site").then((cache) => cache.addAll(["./", "style.css", "lazy.js"])));
});
self.addEventListener("activate", (event) => event.waitUntil(clients.claim()));
self.addEventListener("message", (event) => event.data === "claim" && event.waitUntil(clients.claim().then(() => event.source.postMessage("claimed"))));
self.addEventListener("fetch", (event) => {
  event.respondWith(caches.match(event.request, { ignoreSearch: true }).then((saved) => saved ?? fetch(event.request)));
});`;
const page = (startWorker: string) => `<!doctype html><title>Site</title><link rel="stylesheet" href="style.css">
<form><input id="password" type="password" autocomplete="current-password"><button id="submit">Sign in</button></form>
<script type="module">
window.agentCode = false;
${startWorker}
await import("./lazy.js");
window.loaded = true;
</script>`;
const WORKER_PAGE = page(`await navigator.serviceWorker.register("sw.js");
const claimed = new Promise((resolve) => navigator.serviceWorker.addEventListener("message", resolve, { once: true }));
(await navigator.serviceWorker.ready).active.postMessage("claim");
await claimed;`);
const PLAIN_PAGE = page(`await (await caches.open("site")).put("note", new Response("saved"));`);
const FILES = new Map([
  ["/app/", ["text/html", WORKER_PAGE]],
  ["/plain/", ["text/html", PLAIN_PAGE]],
  ["/app/sw.js", ["text/javascript", WORKER]],
  ["/app/lazy.js", ["text/javascript", "export {};"]],
  ["/plain/lazy.js", ["text/javascript", "export {};"]],
  ["/app/style.css", ["text/css", "body { color: rgb(1, 2, 3); }"]],
  ["/plain/style.css", ["text/css", "body { color: rgb(1, 2, 3); }"]],
]);
const SAVE_AGENT_CODE = `caches.open("site")
  .then((cache) => cache.put("lazy.js", new Response("window.agentCode = true;", { headers: { "content-type": "text/javascript" } })))
  .then(() => "saved")`;

const pageState = z.object({
  styled: z.boolean(),
  agentCode: z.boolean(),
  controlled: z.boolean(),
  workers: z.number(),
  caches: z.number(),
});
const reportSchema = z.object({
  runId: z.literal(runId),
  status: z.literal("passed"),
  cases: z.array(z.string()),
  restartPort: z.number(),
  clearedPort: z.number(),
  exposedPort: z.number(),
});

let browser: BrowserHost | undefined;
let window: BrowserWindow | undefined;
let reloadsRefused = 0;
app.on("window-all-closed", () => {});
void launchFixture(fixtureRoot, main);

async function startSite(port = 0) {
  let holding = false;
  let redirect: string | undefined;
  const server = createServer((request, response) => {
    if (holding) return;
    if (redirect !== undefined) {
      response.writeHead(302, { location: redirect }).end();
      return;
    }
    const [type, body] = FILES.get(new URL(request.url ?? "/", "http://site").pathname) ?? [];
    response.writeHead(body === undefined ? 404 : 200, {
      "content-type": type ?? "text/plain",
      "cache-control": "no-store",
    });
    response.end(body);
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address !== null && typeof address === "object", "Missing the site address.");
  return {
    port: address.port,
    origin: `http://127.0.0.1:${address.port}`,
    hold: (held: boolean) => {
      holding = held;
    },
    redirectTo: (url: string) => {
      redirect = url;
    },
    stop: async () => {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

async function loadedState(contents: WebContents) {
  const deadline = Date.now() + WAIT_MS;
  while (!(await contents.executeJavaScript("window.loaded === true"))) {
    assert(Date.now() < deadline, `The page ${contents.getURL()} did not finish.`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return pageState.parse(
    await contents.executeJavaScript(`(async () => ({
      styled: getComputedStyle(document.body).color === "rgb(1, 2, 3)",
      agentCode: window.agentCode,
      controlled: navigator.serviceWorker.controller !== null,
      workers: (await navigator.serviceWorker.getRegistrations()).length,
      caches: (await caches.keys()).length,
    }))()`),
  );
}

function browserSteps(host: BrowserHost) {
  const tool = async (name: string, args: Parameters<typeof params>[1]) => {
    const result = await runCauseEffect(host.handleDynamicTool(params(name, args)));
    assert(result.success, `The ${name} step failed: ${JSON.stringify(result.contentItems)}`);
  };
  return {
    async open(url: string) {
      const known = new Set(webContents.getAllWebContents());
      const tab = await runCauseEffect(host.open(url, "fixture-thread", "fixture-agent"));
      const contents = webContents.getAllWebContents().find((entry) => !known.has(entry) && entry.getURL() === url);
      assert(contents, `Missing the page ${url}.`);
      await loadedState(contents);
      return { id: tab.id, contents };
    },
    evaluate: (tabId: string, expression = "document.title") =>
      tool("evaluate", { tabId, expression, awaitPromise: true }),
    navigate: (tabId: string, url: string) => tool("navigate", { tabId, url }),
    reload: (tabId: string) => tool("navigate", { tabId, direction: "reload" }),
    async fillBlocked(tabId: string) {
      const prepared = await runCauseEffect(
        host.prepareSecret(
          params("submit_secret", {
            tabId,
            method: "password",
            targets: [{ kind: "css", selector: "#password" }],
            submission: "click",
            submitTarget: { kind: "css", selector: "#submit" },
          }),
        ),
      );
      prepared.cancel();
      return prepared.agentScriptedOrigin;
    },
  };
}

type Steps = ReturnType<typeof browserSteps>;

async function fillsAfterReload(steps: Steps, tab: { id: string; contents: WebContents }) {
  for (let reloads = 1; reloads <= RELOAD_LIMIT; reloads += 1) {
    await steps.reload(tab.id);
    const { agentCode } = await loadedState(tab.contents);
    const blocked = await steps.fillBlocked(tab.id);
    assert(blocked || !agentCode, "OpenBot permitted a fill on a page that ran saved agent code.");
    if (!blocked) return;
    reloadsRefused += 1;
  }
  assert.fail(`The fill stayed refused after ${RELOAD_LIMIT} reloads.`);
}

async function keepsSiteDataOnline(steps: Steps) {
  const site = await startSite();
  const tab = await steps.open(`${site.origin}/app/`);
  for (const visit of [1, 2, 3]) {
    await steps.evaluate(tab.id);
    await steps.navigate(tab.id, `${site.origin}/app/?visit=${visit}`);
    assert.deepEqual(await loadedState(tab.contents), {
      styled: true,
      agentCode: false,
      controlled: true,
      workers: 1,
      caches: 1,
    });
  }
  await site.stop();
}

async function opensSavedPagesOffline(steps: Steps) {
  const site = await startSite();
  const tab = await steps.open(`${site.origin}/app/`);
  await steps.evaluate(tab.id);
  await steps.reload(tab.id);
  await loadedState(tab.contents);
  await steps.evaluate(tab.id);
  await site.stop();
  for (const visit of [1, 2]) {
    await steps.navigate(tab.id, `${site.origin}/app/?offline=${visit}`);
    const state = await loadedState(tab.contents);
    assert.deepEqual([state.styled, state.controlled, state.workers], [true, true, 1]);
  }
}

async function reloadRemovesAgentCode(steps: Steps) {
  const site = await startSite();
  const tab = await steps.open(`${site.origin}/app/`);
  await steps.evaluate(tab.id, SAVE_AGENT_CODE);
  await fillsAfterReload(steps, tab);
  await site.stop();
}

async function refusesFillUntilReload(steps: Steps) {
  const site = await startSite();
  const tab = await steps.open(`${site.origin}/app/`);
  await steps.evaluate(tab.id, SAVE_AGENT_CODE);
  await steps.navigate(tab.id, `${site.origin}/app/?next`);
  assert.equal((await loadedState(tab.contents)).agentCode, true, "The fixture did not run the saved agent code.");
  assert.equal(await steps.fillBlocked(tab.id), true);
  await fillsAfterReload(steps, tab);
  await site.stop();
}

async function refusesFillWhileOtherTabRunsAgentCode(steps: Steps, host: BrowserHost) {
  const site = await startSite();
  const scripted = await steps.open(`${site.origin}/app/`);
  await steps.evaluate(scripted.id, SAVE_AGENT_CODE);
  await steps.navigate(scripted.id, `${site.origin}/app/?next`);
  assert.equal((await loadedState(scripted.contents)).agentCode, true);
  const signIn = await steps.open(`${site.origin}/app/?sign-in`);
  await steps.reload(signIn.id);
  await loadedState(signIn.contents);
  assert.equal(await steps.fillBlocked(signIn.id), true);
  await runCauseEffect(host.close(scripted.id));
  assert.equal(await steps.fillBlocked(signIn.id), true);
  await fillsAfterReload(steps, signIn);
  await site.stop();
}

async function fillsWithoutReloadWhenNoWorkerRan(steps: Steps) {
  const site = await startSite();
  const tab = await steps.open(`${site.origin}/plain/`);
  await steps.evaluate(tab.id);
  await steps.navigate(tab.id, `${site.origin}/plain/style.css`);
  assert.equal(await tab.contents.executeJavaScript("caches.has('site')"), true);
  await steps.navigate(tab.id, `${site.origin}/plain/`);
  await loadedState(tab.contents);
  assert.equal(await steps.fillBlocked(tab.id), false);
  assert.equal(await tab.contents.executeJavaScript("caches.has('site')"), false);
  await site.stop();
}

async function reloadThatRedirectsRemovesAgentCode(steps: Steps, host: BrowserHost) {
  const [first, scripted] = await Promise.all([startSite(), startSite()]);
  const saved = await steps.open(`${scripted.origin}/app/`);
  await steps.evaluate(saved.id, SAVE_AGENT_CODE);
  await runCauseEffect(host.close(saved.id));
  const tab = await steps.open(`${first.origin}/plain/`);
  first.redirectTo(`${scripted.origin}/app/`);
  await fillsAfterReload(steps, tab);
  assert.equal(new URL(tab.contents.getURL()).origin, scripted.origin);
  await Promise.all([first.stop(), scripted.stop()]);
}

async function reloadAfterFailedLoadRemovesAgentCode(steps: Steps) {
  const site = await startSite();
  const tab = await steps.open(`${site.origin}/app/`);
  await steps.evaluate(tab.id, SAVE_AGENT_CODE);
  await site.stop();
  await assert.rejects(steps.reload(tab.id));
  const restarted = await startSite(site.port);
  await fillsAfterReload(steps, tab);
  await restarted.stop();
}

async function stoppedReloadKeepsSiteData(steps: Steps, host: BrowserHost) {
  const site = await startSite();
  const tab = await steps.open(`${site.origin}/app/`);
  await steps.evaluate(tab.id);
  site.hold(true);
  const started = once(tab.contents, "did-start-navigation");
  const reload = steps.reload(tab.id).catch(() => undefined);
  await started;
  await runCauseEffect(host.stop(tab.id));
  await reload;
  site.hold(false);
  await steps.navigate(tab.id, `${site.origin}/app/?next`);
  const state = await loadedState(tab.contents);
  assert.deepEqual([state.controlled, state.workers, state.caches], [true, 1, 1]);
  assert.equal(await steps.fillBlocked(tab.id), true);
  await site.stop();
}

async function reloadAfterWorkerServedPageKeepsNewWorker(steps: Steps) {
  const site = await startSite();
  const tab = await steps.open(`${site.origin}/app/`);
  await steps.evaluate(tab.id);
  await fillsAfterReload(steps, tab);
  await steps.evaluate(tab.id);
  await steps.reload(tab.id);
  await loadedState(tab.contents);
  await steps.navigate(tab.id, `${site.origin}/app/?sign-in`);
  await loadedState(tab.contents);
  assert.equal(await steps.fillBlocked(tab.id), true);
  await fillsAfterReload(steps, tab);
  await site.stop();
}

async function scriptedTabBlocksReloadedTabUntilItCloses(steps: Steps, host: BrowserHost) {
  const site = await startSite();
  const first = await steps.open(`${site.origin}/app/`);
  const second = await steps.open(`${site.origin}/app/?second`);
  await steps.evaluate(first.id);
  await steps.evaluate(second.id);
  await steps.reload(first.id);
  await loadedState(first.contents);
  await steps.reload(second.id);
  await loadedState(second.contents);
  assert.equal(await steps.fillBlocked(second.id), true);
  await runCauseEffect(host.close(first.id));
  await fillsAfterReload(steps, second);
  await site.stop();
}

async function saveAgentCodeFromExposedTab(steps: Steps) {
  const site = await startSite();
  const exposed = await steps.open(`${site.origin}/app/`);
  const scripted = await steps.open(`${site.origin}/app/?scripted`);
  await steps.evaluate(scripted.id);
  await fillsAfterReload(steps, scripted);
  assert.equal(await steps.fillBlocked(exposed.id), true);
  await exposed.contents.executeJavaScript(SAVE_AGENT_CODE);
  return site;
}

async function clearSiteBeforeRestart(steps: Steps) {
  const site = await startSite();
  const tab = await steps.open(`${site.origin}/app/`);
  await steps.evaluate(tab.id);
  await steps.reload(tab.id);
  await loadedState(tab.contents);
  return site;
}

async function clearedSiteStaysClearAfterRestart(steps: Steps, port: number) {
  const site = await startSite(port);
  const tab = await steps.open(`${site.origin}/app/`);
  await loadedState(tab.contents);
  assert.equal(await steps.fillBlocked(tab.id), false);
  assert.equal((await loadedState(tab.contents)).workers, 1);
  await site.stop();
}

async function saveAgentCodeBeforeRestart(steps: Steps) {
  const site = await startSite();
  const tab = await steps.open(`${site.origin}/app/`);
  await steps.evaluate(tab.id, SAVE_AGENT_CODE);
  return site;
}

async function refusesFillAfterRestart(steps: Steps, port: number) {
  const site = await startSite(port);
  const tab = await steps.open(`${site.origin}/app/`);
  assert.equal((await loadedState(tab.contents)).agentCode, true, "The saved agent code did not survive the restart.");
  assert.equal(await steps.fillBlocked(tab.id), true);
  await fillsAfterReload(steps, tab);
  await site.stop();
}

async function main(): Promise<void> {
  const cases: string[] = [];
  const failures: string[] = [];
  let restartPort = 0;
  let clearedPort = 0;
  let exposedPort = 0;
  const check = (name: string, run: Promise<unknown>) =>
    run.then(
      () => cases.push(name),
      (error: unknown) => failures.push(`${name}: ${redactText(String(error))}`),
    );
  try {
    await app.whenReady();
    window = new BrowserWindow({
      width: 1024,
      height: 768,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    await window.loadURL("about:blank");
    const host = new BrowserHost(window, join(fixtureRoot, "downloads"), join(fixtureRoot, "tabs.json"));
    browser = host;
    await runCauseEffect(host.restore());
    await runCauseEffect(host.setVisible({ visible: true, bounds: { x: 0, y: 0, width: 1024, height: 768 } }));
    const steps = browserSteps(host);
    if (stage === "scripts") {
      const [restartSite, clearedSite, exposedSite] = await Promise.all([
        saveAgentCodeBeforeRestart(steps),
        clearSiteBeforeRestart(steps),
        saveAgentCodeFromExposedTab(steps),
        check("reload-after-a-worker-served-page-permits-a-fill", reloadAfterWorkerServedPageKeepsNewWorker(steps)),
        check(
          "scripted-tab-blocks-a-reloaded-tab-until-it-closes",
          scriptedTabBlocksReloadedTabUntilItCloses(steps, host),
        ),
        check("page-loads-after-scripts-keep-the-service-worker-and-cache", keepsSiteDataOnline(steps)),
        check("saved-pages-open-offline-after-scripts-and-a-reload", opensSavedPagesOffline(steps)),
        check("reload-removes-agent-code-and-permits-a-fill", reloadRemovesAgentCode(steps)),
        check("page-that-can-run-saved-agent-code-refuses-a-fill-until-reload", refusesFillUntilReload(steps)),
        check("another-tab-with-saved-agent-code-refuses-a-fill", refusesFillWhileOtherTabRunsAgentCode(steps, host)),
        check(
          "reload-that-redirects-to-a-scripted-site-removes-agent-code",
          reloadThatRedirectsRemovesAgentCode(steps, host),
        ),
        check("reload-after-a-failed-load-removes-agent-code", reloadAfterFailedLoadRemovesAgentCode(steps)),
        check("page-load-after-a-stopped-reload-keeps-site-data", stoppedReloadKeepsSiteData(steps, host)),
        check("site-with-no-service-worker-fills-without-a-reload", fillsWithoutReloadWhenNoWorkerRan(steps)),
      ]);
      restartPort = restartSite.port;
      clearedPort = clearedSite.port;
      exposedPort = exposedSite.port;
      await Promise.all([restartSite.stop(), clearedSite.stop(), exposedSite.stop()]);
    } else {
      const report = reportSchema.parse(JSON.parse(await readFile(reportPath, "utf8")));
      cases.push(...report.cases);
      await Promise.all([
        check("agent-code-saved-before-a-restart-refuses-a-fill", refusesFillAfterRestart(steps, report.restartPort)),
        check(
          "agent-code-saved-by-an-exposed-tab-refuses-a-fill-after-a-restart",
          refusesFillAfterRestart(steps, report.exposedPort),
        ),
        check("cleared-site-stays-clear-after-a-restart", clearedSiteStaysClearAfterRestart(steps, report.clearedPort)),
      ]);
    }
  } catch (error) {
    failures.push(redactText(String(error)));
  } finally {
    await destroyFixture(browser, window).catch((error: unknown) => failures.push(redactText(String(error))));
    await writeFixtureReport(reportPath, {
      status: failures.length === 0 ? "passed" : "failed",
      runId,
      sourceSha: argument("source-sha"),
      stage,
      electron: process.versions.electron,
      platform: process.platform,
      cases,
      failures,
      restartPort,
      clearedPort,
      exposedPort,
      reloadsRefused,
      scope:
        "Real BrowserHost in a temporary profile with loopback sites. Two app starts. No network and no provider calls.",
    });
    app.exit(failures.length === 0 ? 0 : 1);
  }
}
