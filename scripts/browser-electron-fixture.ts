import type { Server } from "node:http";
import { join } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { redactText } from "@openbot/logging";
import { app, BrowserWindow, type WebContents, webContents } from "electron";
import type { BrowserHost } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { DynamicToolCallParams } from "../src/backend/protocol";
import { argument, writeFixtureReport } from "./electron-fixture";

export { argument, fixturePaths, listenOnLoopback, toolText, writeFixtureReport } from "./electron-fixture";

export async function launchFixture(root: string, start: () => Promise<void>) {
  try {
    app.setPath("userData", join(root, "profile"));
    app.setPath("sessionData", join(root, "session"));
    if (process.platform === "darwin") app.setActivationPolicy("accessory");
    await start();
  } catch (error) {
    process.stderr.write(`${redactText(String(error))}\n`);
    app.exit(1);
  }
}

export function hiddenFixtureWindow(width = 1024, height = 768, opacity?: number) {
  return new BrowserWindow({
    width,
    height,
    ...(opacity === undefined ? {} : { opacity }),
    show: false,
    focusable: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
}

export function fixtureProgress(runId: string) {
  const cases: string[] = [];
  let active = "entry";
  function send(update: { status: "passed"; case: string } | { status: "running"; phase: string }) {
    process.stdout.write(`${JSON.stringify({ runId, ...update })}\n`);
  }
  return {
    cases,
    currentPhase: () => active,
    phase(name: string) {
      active = name;
      send({ phase: name, status: "running" });
    },
    recordCases(...labels: string[]) {
      for (const label of labels) {
        cases.push(label);
        send({ case: label, status: "passed" });
      }
    },
    passedReport<Details extends object>(details: Details) {
      return {
        status: "passed",
        runId,
        sourceSha: argument("source-sha"),
        harnessRuntime: argument("harness-runtime"),
        bunVersion: argument("bun-version"),
        electron: process.versions.electron,
        cases,
        ...details,
      };
    },
    async waitUntil(check: () => Promise<boolean>) {
      const deadline = Date.now() + 10_000;
      while (!(await check())) {
        if (Date.now() > deadline) throw new Error(`State did not change in phase ${active}.`);
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    },
    async reportFailure(reportPath: string, error: unknown, details: DynamicRecord = {}) {
      await writeFixtureReport(reportPath, {
        status: "failed",
        runId,
        sourceSha: argument("source-sha"),
        phase: active,
        cases,
        ...details,
        reason: redactText(String(error)),
      });
      process.exitCode = 1;
    },
  };
}

export async function destroyFixture(browser: BrowserHost | undefined, window: BrowserWindow | undefined) {
  if (browser) await runCauseEffect(browser.destroy());
  if (window?.isDestroyed() === false) window.destroy();
}

export async function closeFixture(
  browser: BrowserHost | undefined,
  window: BrowserWindow | undefined,
  ...servers: Server[]
) {
  await destroyFixture(browser, window);
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  app.exit(Number(process.exitCode ?? 0));
}

export function browserToolParams(
  callName: string,
  owner = { ownerAgentId: "fixture-agent", threadId: "fixture-thread", turnId: "fixture-turn" },
) {
  let sequence = 0;
  return (tool: string, args: DynamicToolCallParams["arguments"]): DynamicToolCallParams => ({
    namespace: "openbot_browser",
    tool,
    arguments: args,
    ...owner,
    callId: `${callName}-${++sequence}`,
  });
}

export function nextWindow(): Promise<BrowserWindow> {
  return new Promise((resolve) => app.once("browser-window-created", (_event, created) => resolve(created)));
}

export function loadedContents(host: BrowserHost, url: string): Promise<WebContents> {
  return new Promise((resolve) => {
    const check = () => {
      const contents = webContents.getAllWebContents().find((item) => item.getURL() === url && !item.isLoading());
      if (!contents) return false;
      unsubscribe();
      resolve(contents);
      return true;
    };
    const unsubscribe = host.onChanged(() => void check());
    check();
  });
}

export function controlStarted(host: BrowserHost, callId: string) {
  return new Promise<void>((resolve) => {
    const stop = host.onControlChanged(({ sessions }) => {
      for (const session of sessions) {
        if (session.callId !== callId || session.phase !== "acting") continue;
        stop();
        resolve();
        return;
      }
    });
  });
}
