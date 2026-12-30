import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { redactText } from "@openbot/logging";
import { Effect } from "effect";
import { app, BrowserWindow, webContents } from "electron";
import { BrowserHost } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MacWindowRepair } from "../src/main/mac-window-repair";
import {
  argument,
  destroyFixture,
  fixturePaths,
  fixtureProgress,
  launchFixture,
  listenOnLoopback,
  writeFixtureReport,
} from "./browser-electron-fixture";

const { fixtureRoot, reportPath } = fixturePaths();
const runId = argument("run-id");
const { cases, phase, recordCases, currentPhase } = fixtureProgress(runId);
const PAGE = '<!doctype html><meta charset="utf-8"><title>Form</title><input id="field"><p>Page text</p>';
const CRASH_LIMIT_SWITCH = "disable-gpu-process-crash-limit";
const LONGEST_CHECK_MS = 9_000;
const CHECK_AFTER_RESTART_MS = 18_000;

function gpuPid(): number {
  const gpu = app.getAppMetrics().find((metric) => metric.type === "GPU");
  assert.ok(gpu, "The app has no GPU process.");
  return gpu.pid;
}

async function draws(window: BrowserWindow): Promise<boolean> {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    const picture = window.webContents.capturePage().then(
      () => true,
      () => false,
    );
    if (await Promise.race([picture, delay(1_500, false)])) return true;
    await delay(50);
  }
  return false;
}

async function gpuRestarted(previous: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const gpu = app.getAppMetrics().find((metric) => metric.type === "GPU");
    if (gpu && gpu.pid !== previous) return true;
    await delay(100);
  }
  return false;
}

async function run() {
  await app.whenReady();
  let stopped = 0;
  let browser: BrowserHost | undefined;
  let window: BrowserWindow | undefined;
  let status: "passed" | "failed" = "failed";
  let failure: string | undefined;
  const timings: Record<string, number> = {};
  const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(PAGE);
  });
  const stopGpu = () => {
    stopped = gpuPid();
    process.kill(stopped, "SIGSTOP");
  };
  try {
    const origin = `http://127.0.0.1:${await listenOnLoopback(server)}/`;
    const mainWindow = new BrowserWindow({ width: 1024, height: 768 });
    window = mainWindow;
    await mainWindow.loadURL(origin);
    let idleState: "active" | "locked" = "active";
    const recovery = new MacWindowRepair({
      window: () => mainWindow,
      platform: "darwin",
      idleState: () => idleState,
    });
    browser = new BrowserHost(mainWindow, join(fixtureRoot, "downloads"), join(fixtureRoot, "tabs.json"), {
      appStoppedDrawing: recovery.stoppedDrawing,
    });
    const host = browser;
    const known = new Set(webContents.getAllWebContents().map(({ id }) => id));
    const tab = await runCauseEffect(host.open(origin, "fixture-thread", "fixture-agent"));
    const page = webContents.getAllWebContents().find(({ id }) => !known.has(id));
    assert.ok(page);
    await page.executeJavaScript('document.getElementById("field").value = "unsent text"');
    await runCauseEffect(host.screenshot(tab.id));

    phase("healthy");
    let before = gpuPid();
    recovery.wake();
    assert.equal(await gpuRestarted(before, 4_000), false);
    recordCases("A wake with a window that draws restarts nothing");

    phase("hidden");
    mainWindow.hide();
    stopGpu();
    before = stopped;
    assert.equal(await Effect.runPromise(recovery.stoppedDrawing), false);
    recovery.wake();
    assert.equal(await gpuRestarted(before, 6_000), false);
    recordCases("A hidden window restarts nothing");
    process.kill(before, "SIGCONT");
    mainWindow.show();
    assert.equal(await draws(mainWindow), true);
    assert.equal(await gpuRestarted(before, 3_000), false);
    recordCases("The waiting check restarts nothing when the shown window draws");

    phase("locked");
    idleState = "locked";
    stopGpu();
    before = stopped;
    recovery.wake();
    assert.equal(await gpuRestarted(before, LONGEST_CHECK_MS), false);
    recordCases("A locked computer restarts nothing");
    idleState = "active";
    assert.equal(await gpuRestarted(before, LONGEST_CHECK_MS), true);
    assert.equal(await draws(mainWindow), true);
    recordCases("The window draws again when the person is back");
    assert.equal(app.commandLine.hasSwitch(CRASH_LIMIT_SWITCH), false);
    recordCases("Chromium keeps its own limit for real crashes");

    phase("screenshot");
    app.commandLine.appendSwitch(CRASH_LIMIT_SWITCH);
    stopGpu();
    before = stopped;
    const startedAt = Date.now();
    await assert.rejects(runCauseEffect(host.screenshot(tab.id)), /OpenBot stopped drawing its windows/);
    timings.agentErrorMs = Date.now() - startedAt;
    assert.ok(timings.agentErrorMs < 12_500, `The agent waited ${timings.agentErrorMs} ms.`);
    recordCases("The agent learns that the whole app stopped drawing");
    assert.equal(await gpuRestarted(before, CHECK_AFTER_RESTART_MS), true);
    timings.repairedMs = Date.now() - startedAt;
    await runCauseEffect(host.screenshot(tab.id));
    recordCases("The next browser screenshot works");
    assert.equal(app.commandLine.hasSwitch(CRASH_LIMIT_SWITCH), true);
    recordCases("The repair keeps the crash limit off when the GPU recovery turned it off");
    assert.equal(await page.executeJavaScript('document.getElementById("field").value'), "unsent text");
    recordCases("The page keeps its unsent text");

    phase("limit");
    stopGpu();
    before = stopped;
    recovery.wake();
    assert.equal(await gpuRestarted(before, CHECK_AFTER_RESTART_MS), false);
    process.kill(before, "SIGCONT");
    assert.equal(await draws(mainWindow), true);
    recordCases("A third stall in one hour restarts nothing and the app stays open");
    recovery.dispose();
    status = "passed";
  } catch (error) {
    failure = redactText(String(error));
    process.stderr.write(`${currentPhase()}: ${failure}\n`);
    try {
      if (stopped) process.kill(stopped, "SIGCONT");
    } catch {
      stopped = 0;
    }
  }
  await writeFixtureReport(reportPath, {
    runId,
    sourceSha: argument("source-sha"),
    status,
    cases,
    timings,
    ...(failure ? { phase: currentPhase(), failure } : {}),
  });
  await destroyFixture(browser, window);
  server.close();
  app.exit(status === "passed" ? 0 : 1);
}

void launchFixture(fixtureRoot, run);
