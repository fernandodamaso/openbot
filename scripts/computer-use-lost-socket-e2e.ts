import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { CuaDriverActionTap } from "../src/main/cua-driver-action-tap";
import { CuaDriverRuntime } from "../src/main/cua-driver-runtime";
import { CUA_DRIVER_TARGETS, cuaDriverInstallRoot, cuaDriverTarget } from "./cua-driver-lock";
import { waitFor } from "./wait-for";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build/computer-use-lost-socket");
const REPAIR_DIAGNOSTIC = "one of its socket files is gone";
const CAPTURE_DIAGNOSTIC = "macOS did not finish a screenshot";
const INPUT_DIAGNOSTIC = "an input action did not finish, which blocks";
const CHECK_MS = 40;
const INPUT_TICK_MS = 10;
const AGENT = "agent-1";
const OTHER_AGENT = "agent-2";
const WORKED_THEN_HELD = {
  steps: [{ press_key: {} }, { press_key: {} }],
  step_results: [
    { tool: "press_key", ok: true },
    { tool: "press_key", ok: false },
  ],
};

const FAKE_DRIVER = `
const { createServer } = require("node:net");
const { rmSync } = require("node:fs");
const socketPath = process.argv[process.argv.indexOf("--socket") + 1];
rmSync(socketPath, { force: true });
const blocked = new Set();
let heldAnswer = null;
let desktopHeld = false;
const HELD = "a previous call's input is still finishing: its call ended, but its worker still holds the desktop; retry once it has stopped";
const refusesCapture = (args) => args.no_approval && process.env.CUA_DRIVER_ALLOW_CAPTURE_CONSENT_ALERT !== "1";
const NO_APPROVAL = "direct_capture_consent_required: screen capture skipped.";
const windowState = (args) => {
  if (refusesCapture(args)) return { window_id: 7, screenshot_error: { code: "px_capture_unavailable", window_id: 7, reason: NO_APPROVAL } };
  if (args.shows_refusal) return { window_id: 7, tree_markdown: HELD };
  if (args.include_screenshot === false) return { window_id: 7 };
  if (args.other_error) return { window_id: 7, screenshot_error: { code: "px_capture_unavailable", window_id: 7, reason: args.other_error } };
  if (!blocked.has("window")) return { window_id: 7, screenshot_width: 800 };
  return {
    window_id: 7,
    screenshot_error: {
      code: "px_capture_unavailable",
      window_id: 7,
      reason: "ScreenCaptureKit capture failed for window 7: a timed-out ScreenCaptureKit worker is still blocked after 2197900 ms; using shell fallback",
    },
  };
};
const answerOf = (name, args) => {
  const text = [{ type: "text", text: "pid " + process.pid }];
  if (args.macos_refuses) return { content: [{ type: "text", text: "click failed: AXError -25211 (kAXErrorAPIDisabled)" }], isError: true };
  if (name === "block") blocked.add(args.target);
  if (name === "unblock") blocked.delete(args.target);
  if (name === "get_window_state") return { content: text, structuredContent: windowState(args) };
  if (name === "run_steps") return { content: text, structuredContent: { observation: { state: windowState(args) } } };
  if (name === "get_desktop_state" && refusesCapture(args))
    return { content: [{ type: "text", text: "Desktop screenshot failed: " + NO_APPROVAL }], isError: true };
  if (name === "get_desktop_state" && blocked.has("desktop"))
    return {
      content: [{ type: "text", text: "Desktop screenshot failed: a timed-out ScreenCaptureKit worker is still blocked after 9000 ms" }],
      isError: true,
    };
  return { content: text };
};
const server = createServer((socket) => {
  let pending = "";
  socket.on("error", () => {});
  socket.on("data", (chunk) => {
    pending += chunk.toString("utf8");
    let newline = pending.indexOf("\\n");
    while (newline >= 0) {
      const line = pending.slice(0, newline);
      pending = pending.slice(newline + 1);
      newline = pending.indexOf("\\n");
      let request = {};
      try { request = JSON.parse(line); } catch {}
      if (request.method === "shutdown") process.exit(0);
      const result = request.method === "list" ? { tools: [] } : answerOf(request.name, request.args ?? {});
      const send = () => socket.write(JSON.stringify({ ok: true, result }) + "\\n");
      if (request.args?.hangs) desktopHeld = true;
      if (request.args?.half) socket.write('{"ok":true,');
      if (request.args?.step_results) {
        const steps = request.args.step_results.map((step) => ({ ...step, message: step.ok ? "" : HELD }));
        const failed = steps.some((step) => !step.ok);
        const answer = {
          content: [{ type: "text", text: failed ? HELD : "ok" }],
          structuredContent: { steps },
          isError: failed,
        };
        socket.write(JSON.stringify({ ok: true, result: answer }) + "\\n");
        continue;
      }
      if (request.name === "run_steps" && desktopHeld) {
        socket.write(JSON.stringify({ ok: true, result: { content: [{ type: "text", text: "steps timed out" }], isError: true } }) + "\\n");
        continue;
      }
      if (request.name === "press_key" && desktopHeld) {
        if (request.args.refused) socket.write(JSON.stringify({ ok: true, result: { content: [{ type: "text", text: HELD }], isError: true } }) + "\\n");
        continue;
      }
      if (request.args?.takes_ms) {
        setTimeout(send, request.args.takes_ms);
        continue;
      }
      if (request.name === "slow_action") {
        heldAnswer = send;
        continue;
      }
      if (request.name === "finish_action") heldAnswer?.();
      send();
    }
  });
});
server.listen(socketPath);
process.stdin.on("end", () => process.exit(0));
process.stdin.resume();
`;

interface DriverCallArguments {
  target?: string;
  other_error?: string;
  no_approval?: boolean;
  include_screenshot?: boolean;
  hangs?: boolean;
  macos_refuses?: boolean;
  half?: boolean;
  refused?: boolean;
  shows_refusal?: boolean;
  takes_ms?: number;
  step_results?: { tool: string; ok: boolean }[];
  steps?: { press_key: Record<string, never> }[];
  text?: string;
}

type PermissionAnswer = "answers" | "times out" | "refuses";

interface Rig {
  runtime: CuaDriverRuntime;
  socketFolder: string;
  repairs: () => number;
  captureRestarts: () => number;
  inputRestarts: () => number;
  waits: () => number;
  spawns: () => number;
  unavailableAnnouncements: () => number;
  states: string[];
  skew: (ms: number) => void;
  permission: (answer: PermissionAnswer) => void;
  permissionReads: () => number;
  grantScreenRecording: (granted: boolean) => void;
  quit: () => void;
  close: () => Promise<void>;
}

function connects(address: string): Promise<void> {
  return new Promise((done, fail) => {
    const socket = connect(address);
    socket.once("error", fail);
    socket.once("connect", () => {
      socket.destroy();
      done();
    });
  });
}

async function callPid(address: string): Promise<number> {
  return Number(/pid (\d+)/.exec(await callDriver(address, "list_windows"))?.[1] ?? Number.NaN);
}

function callDriver(address: string, name: string, args: DriverCallArguments = {}): Promise<string> {
  return new Promise((done, fail) => {
    const socket = connect(address);
    let received = "";
    socket.on("error", fail);
    socket.on("close", () => fail(new Error("The driver connection closed with no answer.")));
    const limit = setTimeout(() => socket.destroy(new Error(`The call ${name} got no answer in 10 s.`)), 10_000);
    limit.unref();
    socket.on("data", (chunk: Buffer) => {
      received += chunk.toString("utf8");
      if (!received.includes("\n")) return;
      done(received);
      socket.destroy();
    });
    socket.write(`${JSON.stringify({ method: "call", name, args })}\n`);
  });
}

function callInARow(address: string, calls: { name: string; args: DriverCallArguments }[]): Promise<string[]> {
  return new Promise((done, fail) => {
    const socket = connect(address);
    let received = "";
    socket.on("error", fail);
    socket.on("close", () => done(received.split("\n").filter(Boolean)));
    socket.on("data", (chunk: Buffer) => {
      received += chunk.toString("utf8");
      if (received.split("\n").length > calls.length) socket.end();
    });
    socket.write(calls.map((call) => `${JSON.stringify({ method: "call", ...call })}\n`).join(""));
  });
}

function socketOf(config: McpServerConfig | null): string {
  const address = config?.args.at(-1);
  if (!address) throw new Error("Computer Use has no address for the agent.");
  return address;
}

async function openRig(
  socketCheckMs: number,
  platform: "linux" | "darwin" | "win32" = "linux",
  extraServer = false,
): Promise<Rig> {
  const directory = await mkdtemp(join(tmpdir(), "obls-"));
  const fakeDriver = join(directory, "fake-cua-driver.cjs");
  writeFileSync(fakeDriver, FAKE_DRIVER);
  const socketFolder = join(directory, "e");
  const diagnostics: string[] = [];
  const states: string[] = [];
  let skew = 0;
  let clockReads = 0;
  let spawns = 0;
  let unavailable = 0;
  let permission: PermissionAnswer = "answers";
  let permissionReads = 0;
  let screenRecording = true;
  let quitting = false;
  const runtime = new CuaDriverRuntime({
    executable: fakeDriver,
    endpoint: { kind: "unix-socket", directory: socketFolder },
    stateDirectory: join(directory, "home"),
    supported: true,
    hostBundleId: "run.openbot.computer-use-lost-socket-e2e",
    platform,
    drawsCursor: false,
    extraServer,
    actionTap: new CuaDriverActionTap(
      () => Date.now() + skew,
      null,
      false,
      platform,
      undefined,
      null,
      null,
      INPUT_TICK_MS,
    ),
    spawnProcess: (_command, args, options) => {
      spawns += 1;
      return spawn(process.execPath, [fakeDriver, ...args], options);
    },
    readPermissions: async (config) => {
      permissionReads += 1;
      if (permission === "times out") throw new Error("The operation was aborted due to timeout");
      if (permission === "refuses") throw new Error("connect ECONNREFUSED");
      await connects(socketOf(config));
      if (platform !== "darwin") return [];
      return [
        { id: "screen-recording", granted: screenRecording },
        { id: "accessibility", granted: true },
      ];
    },
    now: () => {
      clockReads += 1;
      return Date.now() + skew;
    },
    quitting: () => quitting,
    socketCheckMs,
    onDiagnostic: (line) => diagnostics.push(line),
  });
  runtime.onStateChanged((state) => states.push(state.status));
  runtime.onMcpServerChanged(() => {
    if (runtime.mcpServerForProviders() === null) unavailable += 1;
  });
  const first = await Effect.runPromise(runtime.state());
  assert(first.status === "ready", `The fake driver did not become ready: ${first.status}`);
  states.length = 0;
  return {
    runtime,
    socketFolder,
    repairs: () => diagnostics.filter((line) => line.includes(REPAIR_DIAGNOSTIC)).length,
    captureRestarts: () => diagnostics.filter((line) => line.includes(CAPTURE_DIAGNOSTIC)).length,
    inputRestarts: () => diagnostics.filter((line) => line.includes(INPUT_DIAGNOSTIC)).length,
    waits: () => clockReads,
    spawns: () => spawns,
    unavailableAnnouncements: () => unavailable,
    states,
    skew: (ms) => {
      skew += ms;
    },
    permission: (answer) => {
      permission = answer;
    },
    permissionReads: () => permissionReads,
    grantScreenRecording: (granted) => {
      screenRecording = granted;
    },
    quit: () => {
      quitting = true;
    },
    close: async () => {
      await Effect.runPromise(runtime.stop()).catch(() => undefined);
      await rm(directory, { recursive: true, force: true });
    },
  };
}

async function settingsChecks(): Promise<Record<string, boolean>> {
  const rig = await openRig(3_600_000);
  try {
    const { runtime, socketFolder } = rig;
    const address = socketOf(runtime.mcpServerForProviders(AGENT));
    const firstPid = await callPid(address);

    await rm(socketFolder, { recursive: true, force: true });
    const answers = await Promise.all([1, 2, 3].map(() => Effect.runPromise(runtime.state())));
    assert(
      answers.every((state) => state.status === "ready"),
      "A Settings check did not recover the driver.",
    );
    assert(rig.repairs() === 1 && rig.spawns() === 2, "Three checks at once did not restart the driver exactly once.");
    assert(socketOf(runtime.mcpServerForProviders(AGENT)) === address, "The agent address changed.");
    const secondPid = await callPid(address);
    assert(secondPid !== firstPid, "The agent still reached the old driver.");
    assert(rig.states.length === 0, `The repair published ${rig.states.join(", ")}.`);
    assert(rig.unavailableAnnouncements() === 0, "The repair announced that Computer Use is unavailable.");

    await rm(address);
    await Effect.runPromise(runtime.state());
    assert(rig.repairs() === 2, "A lost agent socket did not restart the driver.");
    const thirdPid = await callPid(address);
    assert(thirdPid !== secondPid, "The agent did not get a new driver after its socket was lost.");

    for (const answer of ["times out", "refuses"] as const) {
      rig.permission(answer);
      const state = await Effect.runPromise(runtime.state());
      assert(state.status === "error", `A driver that ${answer} did not show an error.`);
    }
    rig.permission("answers");
    await Effect.runPromise(runtime.state());
    assert((await callPid(address)) === thirdPid, "A slow or refused answer restarted the driver.");
    assert(rig.repairs() === 2, "A slow or refused answer counted as a lost socket.");
    return {
      settingsCheckRecoversLostFolder: true,
      concurrentChecksRestartOnce: true,
      agentAddressStaysTheSame: true,
      repairDoesNotAnnounceUnavailable: true,
      lostAgentSocketIsRepaired: true,
      slowOrRefusedAnswerDoesNotRestart: true,
    };
  } finally {
    await rig.close();
  }
}

async function backgroundChecks(): Promise<Record<string, boolean>> {
  const rig = await openRig(CHECK_MS);
  try {
    const { runtime, socketFolder } = rig;
    const address = socketOf(runtime.mcpServerForProviders(AGENT));
    socketOf(runtime.mcpServerForProviders(OTHER_AGENT));
    const observeWaits = async (repairs: number, message: string) => {
      const before = rig.waits();
      await waitFor("the background check to run", () => rig.waits() >= before + 3, 10_000, 10);
      assert(rig.repairs() === repairs, message);
    };
    const repaired = async (repairs: number) => {
      await waitFor(`repair ${repairs}`, () => rig.repairs() === repairs && rig.spawns() === repairs + 1, 10_000, 10);
      await Effect.runPromise(runtime.state());
      assert(rig.repairs() === repairs, "The driver restarted again after a repair.");
    };

    await rm(socketFolder, { recursive: true, force: true });
    await repaired(1);

    const secondPid = await callPid(address);
    runtime.agentTurnStarted(AGENT, "thread-1");
    runtime.agentTurnEnded(AGENT, "thread-1");
    rig.skew(150_000);
    assert((await callPid(address)) === secondPid, "The driver changed with all its files in place.");
    runtime.agentTurnEnded(AGENT, "thread-1");
    await rm(join(socketFolder, "tap.sock"));
    await observeWaits(1, "The driver restarted while an agent used Computer Use.");
    assert((await callPid(address)) === secondPid, "The running agent lost its driver.");
    rig.skew(61_000);
    await repaired(2);

    rig.skew(61_000);
    await rm(socketFolder, { recursive: true, force: true });
    await observeWaits(2, "The driver restarted again before the gap ended.");
    rig.skew(240_000);
    await repaired(3);

    rig.skew(600_000);
    await callPid(address);
    await rm(join(socketFolder, "driver.sock"));
    await observeWaits(3, "The driver restarted during recent use.");
    rig.skew(50_000);
    assert((await callPid(address).catch(() => null)) === null, "A call worked with no driver socket.");
    rig.skew(11_000);
    await repaired(4);

    rig.skew(1_200_000);
    const busyPid = await callPid(address);
    await rm(join(socketFolder, "tap.sock"));
    for (let minute = 0; minute < 5; minute += 1) {
      assert((await callPid(address)) === busyPid, "The driver restarted while an agent kept using it.");
      await observeWaits(4, "The driver restarted while an agent kept using it.");
      rig.skew(55_000);
    }
    await callPid(address);
    rig.skew(30_000);
    await repaired(5);

    await Effect.runPromise(runtime.stop());
    const spawns = rig.spawns();
    await rm(socketFolder, { recursive: true, force: true });
    rig.skew(7_200_000);
    await delay(CHECK_MS * 5);
    assert(rig.spawns() === spawns && !runtime.running(), "The driver started again after it was stopped.");
    return {
      backgroundCheckRepairsLostFolder: true,
      recentUseDelaysRepairAlsoAfterTurnEnd: true,
      repeatedRepairsWaitForTheGap: true,
      failedCallsDoNotDelayRepair: true,
      constantUseDelaysRepairAtMostFiveMinutes: true,
      noRestartAfterStop: true,
    };
  } finally {
    await rig.close();
  }
}

async function captureChecks(): Promise<Record<string, boolean>> {
  const rig = await openRig(CHECK_MS, "darwin");
  const linux = await openRig(CHECK_MS);
  try {
    const { runtime } = rig;
    const address = socketOf(runtime.mcpServerForProviders(AGENT));
    const otherAddress = socketOf(runtime.mcpServerForProviders(OTHER_AGENT));
    const keepsDriver = async (restarts: number, message: string) => {
      await delay(CHECK_MS * 5);
      assert(rig.captureRestarts() === restarts && rig.spawns() === restarts + 1, message);
    };
    const restarted = async (restarts: number) => {
      await waitFor(
        `capture restart ${restarts}`,
        () => rig.captureRestarts() === restarts && rig.spawns() === restarts + 1,
        10_000,
        10,
      );
      await Effect.runPromise(runtime.state());
      assert(socketOf(runtime.mcpServerForProviders(AGENT)) === address, "The agent address changed.");
    };
    const block = (target: string) => callDriver(address, "block", { target });
    const shows = async (name: string, image: string) => (await callDriver(address, name)).includes(image);

    const linuxDriver = socketOf(linux.runtime.mcpServerForProviders(AGENT));
    for (const tool of ["get_desktop_state", "get_window_state"]) {
      const refused = async (driver: string) =>
        (await callDriver(driver, tool, { no_approval: true })).includes("direct_capture_consent_required");
      assert(!(await refused(address)), `The Mac driver refused ${tool} with no macOS approval for CuaDriver.app.`);
      assert(await refused(linuxDriver), "The Linux driver got the capture setting of macOS.");
    }

    await callDriver(address, "get_window_state", { other_error: "ScreenCaptureKit capture timed out after 3000 ms" });
    await callDriver(address, "get_window_state", { other_error: "ScreenCaptureKit capture already in flight" });
    rig.skew(400_000);
    await keepsDriver(0, "A capture error that is not a blocked worker restarted the driver.");

    await block("window");
    assert(await shows("get_window_state", "still blocked"), "The stand-in driver did not block.");
    await callDriver(address, "unblock", { target: "window" });
    await callDriver(address, "get_window_state");
    rig.skew(400_000);
    await keepsDriver(0, "The driver restarted after a later screenshot worked.");

    const firstPid = await callPid(address);
    await block("window");
    await callDriver(address, "get_window_state");
    await callDriver(address, "get_window_state", { include_screenshot: false });
    await callDriver(address, "get_desktop_state");
    for (let step = 0; step < 3; step += 1) {
      rig.skew(50_000);
      assert((await callPid(otherAddress)) === firstPid, "The driver restarted while another agent used it.");
      await keepsDriver(0, "The driver restarted while another agent used it.");
    }
    const startSlowAction = async () => {
      const sent = new Promise<void>((done) => {
        const stop = runtime.onToolCall(() => {
          stop();
          done();
        });
      });
      const answer = callDriver(address, "slow_action");
      await sent;
      return { answer };
    };
    const shortAction = await startSlowAction();
    rig.skew(70_000);
    await callDriver(runtime.socketPath(), "finish_action");
    assert((await shortAction.answer).includes(`pid ${firstPid}`), "The action lost its answer.");
    await keepsDriver(0, "The driver restarted immediately after an action.");
    const longAction = await startSlowAction();
    rig.skew(400_000);
    await keepsDriver(0, "The driver restarted during an action.");
    await callDriver(runtime.socketPath(), "finish_action");
    assert((await longAction.answer).includes(`pid ${firstPid}`), "The action lost its answer.");
    await restarted(1);
    assert(rig.unavailableAnnouncements() === 0, "The restart announced that Computer Use is unavailable.");
    assert(rig.states.length === 0, `The restart published ${rig.states.join(", ")}.`);
    assert(await shows("get_window_state", "screenshot_width"), "Screenshots did not work after the restart.");

    await block("window");
    await callDriver(address, "run_steps");
    rig.skew(61_000);
    await keepsDriver(1, "The driver restarted again before the gap ended.");
    rig.skew(240_000);
    await restarted(2);

    rig.skew(600_000);
    await block("desktop");
    assert(await shows("get_desktop_state", "still blocked"), "The stand-in driver did not block the desktop.");
    await callDriver(address, "get_window_state");
    rig.skew(61_000);
    await restarted(3);

    rig.skew(1_200_000);
    await block("window");
    await callDriver(address, "get_window_state");
    for (let step = 0; step < 5; step += 1) {
      rig.skew(55_000);
      await callPid(address);
      await keepsDriver(3, "The driver restarted before the maximum wait.");
    }
    rig.skew(30_000);
    await callPid(address).catch(() => undefined);
    await restarted(4);

    const linuxAddress = socketOf(linux.runtime.mcpServerForProviders(AGENT));
    await callDriver(linuxAddress, "block", { target: "window" });
    await callDriver(linuxAddress, "get_window_state");
    linux.skew(400_000);
    await delay(CHECK_MS * 5);
    assert(linux.spawns() === 1, "The Linux driver restarted for a macOS capture error.");
    return {
      macScreenshotsNeedNoApprovalForTheDriverApp: true,
      blockedCaptureRestartsIdleDriver: true,
      screenshotsWorkAfterCaptureRestart: true,
      otherCaptureErrorsDoNotRestart: true,
      laterScreenshotCancelsRestart: true,
      otherAgentAndRunningActionDelayRestart: true,
      quietTimeStartsAfterTheAnswer: true,
      repeatedCaptureRestartsWaitForTheGap: true,
      blockedDesktopCaptureRestartsDriver: true,
      constantUseDelaysCaptureRestartAtMostFiveMinutes: true,
      captureRestartIsMacOnly: true,
    };
  } finally {
    await Promise.all([rig.close(), linux.close()]);
  }
}

async function inputChecks(): Promise<Record<string, boolean>> {
  const rig = await openRig(3_600_000, "win32");
  const linux = await openRig(3_600_000);
  try {
    const { runtime } = rig;
    const address = socketOf(runtime.mcpServerForProviders(AGENT));
    const otherAddress = socketOf(runtime.mcpServerForProviders(OTHER_AGENT));
    const restarted = async (restarts: number) => {
      await waitFor(
        `input restart ${restarts}`,
        () => rig.inputRestarts() === restarts && rig.spawns() === restarts + 1,
        10_000,
        10,
      );
      const state = await Effect.runPromise(runtime.state());
      assert(state.status === "ready", `The driver did not become ready again: ${state.status}`);
    };
    const gaveUp = (answer: string) => answer.includes('"ok":false') && answer.includes("The result is unknown");

    const firstPid = await callPid(address);
    const longText = callDriver(address, "type_text", { text: "x".repeat(600), takes_ms: 450 });
    const behind = callDriver(otherAddress, "click", { takes_ms: 600 });
    const read = callDriver(otherAddress, "get_window_state", { takes_ms: 700 });
    for (const answer of await Promise.all([longText, behind, read]))
      assert(answer.includes(`pid ${firstPid}`), "A slow action lost its answer.");
    const shown = await callDriver(address, "get_window_state", { shows_refusal: true });
    assert(shown.includes("still holds the desktop"), "The window text did not reach the agent.");
    await delay(CHECK_MS * 5);
    assert(rig.spawns() === 1, "A slow action or a window text restarted the driver.");

    const queued = await callInARow(address, [
      { name: "browser_prepare", args: { takes_ms: 700 } },
      { name: "click", args: { takes_ms: 900 } },
    ]);
    assert(queued.length === 2 && queued.every((line) => line.includes(`pid ${firstPid}`)), "A queued click failed.");
    assert(rig.spawns() === 1, "A click behind a call that waits for the user restarted the driver.");
    const late = callInARow(address, [
      { name: "browser_prepare", args: { takes_ms: 200 } },
      { name: "click", args: { takes_ms: 1000 } },
    ]);
    await delay(100);
    const typing = callDriver(otherAddress, "type_text", { text: "x".repeat(1_400), takes_ms: 750 });
    assert((await typing).includes(`pid ${firstPid}`), "A long text lost its answer.");
    assert(
      (await late).every((line) => line.includes(`pid ${firstPid}`)),
      "A click behind a long text failed.",
    );
    assert(rig.spawns() === 1, "A click that waits behind the long text of another agent restarted the driver.");

    const stuck = callDriver(address, "press_key", { hangs: true, half: true });
    const waiting = callDriver(otherAddress, "press_key");
    const reading = callDriver(otherAddress, "get_window_state", { takes_ms: 60_000 });
    for (const answer of await Promise.all([stuck, waiting, reading]))
      assert(gaveUp(answer), `A call that the driver did not answer got: ${answer}`);
    await restarted(1);
    const secondPid = await callPid(address);
    assert(secondPid !== firstPid, "The agent still reached the stuck driver.");
    assert((await callDriver(otherAddress, "press_key")).includes(`pid ${secondPid}`), "Input did not work again.");
    assert(socketOf(runtime.mcpServerForProviders(AGENT)) === address, "The agent address changed.");
    assert(rig.unavailableAnnouncements() === 0, "The restart announced that Computer Use is unavailable.");
    assert(rig.states.length === 0, `The restart published ${rig.states.join(", ")}.`);

    assert(gaveUp(await callDriver(address, "press_key", { hangs: true })), "The second stuck call got no answer.");
    await delay(CHECK_MS * 5);
    assert(rig.spawns() === 2, "The driver restarted again before the gap ended.");
    rig.skew(130_000);
    const refused = await callDriver(address, "press_key", { refused: true });
    assert(refused.includes("still holds the desktop"), "The refusal of the driver did not reach the agent.");
    await delay(CHECK_MS * 5);
    assert(rig.spawns() === 2, "The first refusal restarted the driver.");
    rig.skew(31_000);
    await callDriver(address, "press_key", { refused: true });
    await restarted(2);

    rig.skew(600_000);
    await callDriver(address, "run_steps", { steps: [{ press_key: {} }], hangs: true });
    await callDriver(address, "press_key", { refused: true });
    await callDriver(address, "run_steps", {
      steps: [{ press_key: {} }],
      step_results: [{ tool: "press_key", ok: true }],
    });
    rig.skew(31_000);
    await callDriver(address, "press_key", { refused: true });
    await delay(CHECK_MS * 5);
    assert(rig.spawns() === 3, "The driver restarted although the input of a step worked.");
    for (let round = 0; round < 2; round += 1) {
      rig.skew(31_000);
      await callDriver(address, "run_steps", { ...WORKED_THEN_HELD });
    }
    await delay(CHECK_MS * 5);
    assert(rig.spawns() === 3, "The driver restarted although an input worked before the refusal.");
    rig.skew(20_000);
    await callDriver(address, "run_steps", { step_results: [{ tool: "get_window_state", ok: true }] });
    rig.skew(11_000);
    await callDriver(address, "run_steps", {
      steps: [{ press_key: {} }],
      step_results: [{ tool: "press_key", ok: false }],
    });
    await restarted(3);
    assert((await callDriver(address, "press_key")).includes("pid "), "Input did not work after stuck steps.");

    const linuxAddress = socketOf(linux.runtime.mcpServerForProviders(AGENT));
    const linuxStuck = callDriver(linuxAddress, "press_key", { hangs: true }).catch(() => "closed");
    await callDriver(linuxAddress, "press_key", { refused: true });
    const early = await Promise.race([linuxStuck, delay(500).then(() => "still waiting")]);
    assert(early === "still waiting" && linux.spawns() === 1, "The Linux driver restarted for stuck input.");
    return {
      stuckInputRestartsDriver: true,
      waitingCallsGetAnAnswerBeforeTheRestart: true,
      slowInputAndTheCallBehindItKeepTheirAnswers: true,
      windowTextDoesNotRestartDriver: true,
      repeatedInputRestartsWaitForTheGap: true,
      clickBehindACallThatWaitsForTheUserKeepsItsAnswer: true,
      clickBehindTheTextOfAnotherAgentKeepsItsAnswer: true,
      oneRefusalDoesNotRestartDriver: true,
      refusedInputAfterStuckStepsRestartsDriver: true,
      stepsCountByTheirOwnInput: true,
      inputThatWorkedBeforeARefusalResetsTheCount: true,
      inputRestartIsWindowsOnly: true,
    };
  } finally {
    await Promise.all([rig.close(), linux.close()]);
  }
}

async function openRigWithMissingPermission(): Promise<Rig> {
  const rig = await openRig(3_600_000, "darwin");
  rig.grantScreenRecording(false);
  const state = await Effect.runPromise(rig.runtime.state());
  assert(state.status === "permissions-required", `A missing permission gave ${state.status}.`);
  assert(!rig.runtime.running(), "The driver kept running without its permission.");
  return rig;
}

async function permissionChecks(): Promise<Record<string, boolean>> {
  const rigs = await Promise.all([1, 2, 3, 4, 5].map(openRigWithMissingPermission));
  const [granted, quick, denied, failing, quitting] = rigs;
  assert(granted && quick && denied && failing && quitting);
  const statusOf = (rig: Rig): string => rig.runtime.lastState.status;
  const focus = (rig: Rig) => Effect.runPromise(rig.runtime.recheckMissingPermissions());
  const readsDuring = async (rig: Rig, run: () => Promise<unknown>) => {
    const before = rig.permissionReads();
    await run();
    return rig.permissionReads() - before;
  };
  try {
    granted.grantScreenRecording(true);
    assert.deepEqual(granted.runtime.missingPermissions(), ["screen-recording"]);
    const burst = await readsDuring(granted, () => Promise.all([1, 2, 3, 4, 5].map(() => focus(granted))));
    assert(burst === 1, `Five focus events read the permissions ${burst} times.`);
    assert(statusOf(granted) === "ready", "A focus after the grant did not make Computer Use ready.");
    assert.deepEqual(granted.runtime.missingPermissions(), []);
    await callPid(socketOf(granted.runtime.mcpServerForProviders(AGENT)));
    assert((await readsDuring(granted, () => focus(granted))) === 0, "A focus while ready read the permissions.");

    quitting.grantScreenRecording(true);
    quitting.quit();
    assert((await readsDuring(quitting, () => focus(quitting))) === 0, "A focus while quitting read the permissions.");

    await Promise.all([
      (async () => {
        await focus(quick);
        assert(statusOf(quick) === "permissions-required", "A focus without the grant changed the state.");
        quick.grantScreenRecording(true);
        assert((await readsDuring(quick, () => focus(quick))) === 1, "A quick return did not get its own check.");
        assert(statusOf(quick) === "ready", "A grant just after a focus check was lost.");
      })(),
      (async () => {
        await focus(denied);
        const reads = await readsDuring(denied, () => Promise.all([focus(denied), focus(denied)]));
        assert(reads === 1, `Two focus events in the pause read the permissions ${reads} times.`);
      })(),
      (async () => {
        failing.grantScreenRecording(true);
        failing.permission("times out");
        await focus(failing);
        assert(statusOf(failing) === "error", "A failed focus check did not show an error.");
        failing.permission("answers");
        await waitFor("the failed check to recover", () => statusOf(failing) === "ready");
      })(),
    ]);
    return {
      focusAfterGrantMakesReady: true,
      focusBurstReadsPermissionsOnce: true,
      focusWhileReadyOrQuittingReadsNothing: true,
      quickReturnAfterGrantIsNotLost: true,
      focusEventsInThePauseShareOneCheck: true,
      failedFocusCheckRecovers: true,
    };
  } finally {
    await Promise.all(rigs.map((rig) => rig.close()));
  }
}

async function refusedActionChecks(): Promise<Record<string, boolean>> {
  const reasonAfterRefusal = async (extraServer: boolean) => {
    const rig = await openRig(3_600_000, "darwin", extraServer);
    try {
      const { runtime } = rig;
      await callDriver(socketOf(runtime.mcpServerForProviders(AGENT)), "click", { macos_refuses: true });
      await waitFor("the state after macOS refused a click", () => runtime.lastState.status === "restart-required");
      const reason = runtime.problemForAgent();
      const again = await Effect.runPromise(runtime.state());
      assert(
        again.status === "restart-required" && runtime.problemForAgent() === reason,
        "A new check changed the reason.",
      );
      assert(again.message === null, "Settings got the reason, so a failed check there hides its own error.");
      assert(
        runtime.missingPermissions().length === 0 && again.permissions.every(({ granted }) => granted),
        "The refusal was shown as a missing permission.",
      );
      assert(runtime.mcpServerForProviders(AGENT) === null, "The agent kept Computer Use after the refusal.");
      return reason ?? "";
    } finally {
      await rig.close();
    }
  };
  const [server, app] = await Promise.all([reasonAfterRefusal(true), reasonAfterRefusal(false)]);
  const givesReason = (text: string) =>
    text.includes("although both permissions are on") && text.includes("remove OpenBot from “Accessibility”");
  assert(
    givesReason(server) && server.includes("“Restart server”") && !server.includes("“Restart OpenBot”"),
    `An extra server gave this reason after macOS refused a click: ${server || "none"}`,
  );
  assert(
    givesReason(app) && app.includes("“Restart OpenBot”") && !app.includes("“Restart server”"),
    `The app gave this reason after macOS refused a click: ${app || "none"}`,
  );
  return { refusedActionNamesTheServerRestart: true, refusedActionNamesTheAppRestart: true };
}

async function openAgentSession(): Promise<Record<string, boolean | string>> {
  const target = cuaDriverTarget();
  const file = CUA_DRIVER_TARGETS[target].files.find((candidate) => candidate.executable);
  const executable = file ? join(cuaDriverInstallRoot(ROOT, target), file.path) : "";
  if (!existsSync(executable) || !process.env.DISPLAY)
    return { openAgentSessionRecovers: "skipped: needs `bun run prepare:cua-driver` and a display" };
  const directory = await mkdtemp(join(tmpdir(), "obls-"));
  const socketFolder = join(directory, "e");
  const runtime = new CuaDriverRuntime({
    executable,
    endpoint: { kind: "unix-socket", directory: socketFolder },
    stateDirectory: join(directory, "home"),
    supported: true,
    hostBundleId: "run.openbot.computer-use-lost-socket-e2e",
    platform: "linux",
    drawsCursor: false,
  });
  const client = new Client({ name: "computer-use-lost-socket-e2e", version: "1" }, { capabilities: {} });
  const screenSize = async () => {
    const result = await client.callTool(
      { name: "get_desktop_state", arguments: { metadata_only: "display" } },
      undefined,
      { timeout: 10_000 },
    );
    return result.isError !== true;
  };
  try {
    await Effect.runPromise(runtime.state());
    const config = runtime.mcpServerForProviders(AGENT);
    if (!config) throw new Error("The real driver is not ready.");
    await client.connect(
      new StdioClientTransport({
        command: config.command,
        args: config.args,
        env: {
          ...getDefaultEnvironment(),
          DISPLAY: process.env.DISPLAY,
          ...Object.fromEntries(config.env.map(({ key, value }) => [key, value])),
        },
        stderr: "ignore",
      }),
    );
    assert(await screenSize(), "The open agent session did not work before the loss.");
    await rm(socketFolder, { recursive: true, force: true });
    assert(!(await screenSize().catch(() => false)), "The open agent session worked with no socket.");
    const state = await Effect.runPromise(runtime.state());
    assert(state.status === "ready", `The real driver did not recover: ${state.message ?? state.status}`);
    assert(await screenSize(), "The open agent session did not work after the repair.");
    return { openAgentSessionRecovers: true };
  } finally {
    await client.close().catch(() => undefined);
    await Effect.runPromise(runtime.stop()).catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  if (process.platform !== "linux") {
    process.stdout.write("Skipped: this check runs on Linux only.\n");
    return;
  }
  mkdirSync(OUT, { recursive: true });
  const [settings, background, capture, input, permissions, refused, session] = await Promise.all([
    settingsChecks(),
    backgroundChecks(),
    captureChecks(),
    inputChecks(),
    permissionChecks(),
    refusedActionChecks(),
    openAgentSession(),
  ]);
  const report = `${JSON.stringify({ ok: true, checks: { ...settings, ...background, ...capture, ...input, ...permissions, ...refused, ...session } }, null, 2)}\n`;
  writeFileSync(join(OUT, "report.json"), report);
  process.stdout.write(report);
}

main().catch((error: unknown) => {
  mkdirSync(OUT, { recursive: true });
  const message = error instanceof Error ? error.message : String(error);
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ ok: false, error: message }, null, 2)}\n`);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
