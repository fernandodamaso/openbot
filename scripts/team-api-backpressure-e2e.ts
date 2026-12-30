import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentEvent, BrowserTab } from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import { TEAM_PROTOCOL_V1_WEBSOCKET } from "@openbot/contracts/team-protocol";
import { TEAM_CURRENT_CAPABILITIES } from "@openbot/contracts/team-protocol/current";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { setPerfProbeSink } from "../src/backend/perf-probe-hooks";
import { SLOW_EVENT_CLIENT_BUFFER_LIMIT, TeamApiServer } from "../src/main/team-api-server";
import { TeamStore } from "../src/main/team-store";
import {
  countPerfProbes,
  eventAgents,
  eventBrowser,
  eventMailbox,
  waitForEvent,
} from "./provider-fakes/team-api-events";
import { maskedTextFrame } from "./websocket-frames";

const OUT = resolve(import.meta.dirname, "../.openbot-build/team-api-backpressure-e2e");
const BURST = 300;
const TABS_PER_EVENT = 32;
const TITLE_BYTES = 1_900;

interface Report {
  burst: number;
  eventBytes: number;
  host: { heldWhilePaused: number; sentWhilePaused: number; probes: Record<string, number> };
  slowClient: {
    received: number;
    receivedBytes: number;
    lastStep: number | null;
    userControlAfterStep: number | null;
    ordered: boolean;
  };
  fastClient: { received: number; lastStep: number | null };
  stalledNonCoalesced?: {
    emittedBytes: number;
    slowClientClosed: number;
    closed: boolean;
    fastReceived: number;
  };
  wallMs: number;
}

interface Received {
  steps: number[];
  userControlAfterStep: number | null;
  runtimeSnapshots: number;
  wake: (() => void) | null;
}

function burstEvent(step: number): AgentEvent {
  const title = "t".repeat(TITLE_BYTES);
  const tabs: BrowserTab[] = Array.from({ length: TABS_PER_EVENT }, (_, index) => ({
    id: `tab-${index}`,
    title,
    url: `https://example.test/step/${step}/tab/${index}`,
    loading: false,
    ownerThreadId: null,
    ownerAgentId: null,
  }));
  return { type: "browser-changed", tabs, activeTabId: "tab-0" };
}

function receive(received: Received, text: string): void {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return;
  }
  if (!isDynamicRecord(value) || !isString(value.type)) return;
  if (value.type === "runtime-snapshot") received.runtimeSnapshots += 1;
  if (value.type === "browser-user-control-changed") received.userControlAfterStep = received.steps.at(-1) ?? -1;
  if (value.type === "browser-changed" && Array.isArray(value.tabs)) {
    const url =
      value.tabs
        .filter(isDynamicRecord)
        .map((tab) => tab.url)
        .find(isString) ?? "";
    const step = /\/step\/(\d+)\//.exec(url)?.[1];
    if (step !== undefined) received.steps.push(Number(step));
  }
  received.wake?.();
}

function scopeMessage(includeConversations = false): string {
  return JSON.stringify({
    type: "agent-event-scope",
    includeConversations,
    capabilities: [...TEAM_CURRENT_CAPABILITIES],
  });
}

async function openSlowClient(
  port: number,
  token: string,
  includeConversations = false,
): Promise<{ socket: Socket; received: Received; closed: Promise<boolean> }> {
  const received: Received = { steps: [], userControlAfterStep: null, runtimeSnapshots: 0, wake: null };
  const socket = connect(port, "127.0.0.1");
  await new Promise<void>((resolveConnect, reject) => {
    socket.once("connect", () => resolveConnect());
    socket.once("error", reject);
  });
  socket.write(
    [
      `GET ${TEAM_API_ROUTES.events} HTTP/1.1`,
      `Host: 127.0.0.1:${port}`,
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`,
      "Sec-WebSocket-Version: 13",
      `Sec-WebSocket-Protocol: ${TEAM_PROTOCOL_V1_WEBSOCKET}, openbot-token.${token}`,
      "",
      "",
    ].join("\r\n"),
  );
  let buffer = Buffer.alloc(0);
  let upgraded = false;
  let upgradeFailed: ((error: Error) => void) | null = null;
  let closedByPeer = false;
  let markClosed: ((closed: boolean) => void) | null = null;
  const closed = new Promise<boolean>((resolveClosed) => {
    markClosed = resolveClosed;
  });
  const upgrade = new Promise<void>((resolveUpgrade, reject) => {
    upgradeFailed = reject;
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const end = buffer.indexOf("\r\n\r\n");
        if (end < 0) return;
        const status = buffer.subarray(0, end).toString("latin1").split("\r\n")[0] ?? "";
        if (!status.includes(" 101 ")) {
          reject(new Error(`The slow client upgrade failed: ${status}`));
          return;
        }
        upgraded = true;
        buffer = buffer.subarray(end + 4);
        resolveUpgrade();
      }
      for (;;) {
        if (buffer.length < 2) return;
        const opcode = (buffer[0] ?? 0) & 0x0f;
        let length = (buffer[1] ?? 0) & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (buffer.length < 10) return;
          length = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        if (buffer.length < offset + length) return;
        const payload = buffer.subarray(offset, offset + length);
        buffer = buffer.subarray(offset + length);
        if (opcode === 0x1) receive(received, payload.toString("utf8"));
        if (opcode === 0x8) {
          closedByPeer = true;
          markClosed?.(true);
        }
      }
    });
  });
  socket.once("close", () => {
    upgradeFailed?.(new Error("The slow client socket closed."));
    markClosed?.(closedByPeer || upgraded);
  });
  await upgrade;
  socket.write(maskedTextFrame(scopeMessage(includeConversations)));
  await waitForEvent(received, () => received.runtimeSnapshots >= 1, "the first runtime snapshot");
  return { socket, received, closed };
}

async function openFastClient(port: number, token: string): Promise<{ socket: WebSocket; received: Received }> {
  const received: Received = { steps: [], userControlAfterStep: null, runtimeSnapshots: 0, wake: null };
  const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
    TEAM_PROTOCOL_V1_WEBSOCKET,
    `openbot-token.${token}`,
  ]);
  socket.addEventListener("message", (message) => receive(received, String(message.data)));
  await new Promise<void>((resolveOpen, reject) => {
    socket.addEventListener("open", () => resolveOpen(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The fast client did not open.")), { once: true });
  });
  socket.send(scopeMessage());
  await waitForEvent(received, () => received.runtimeSnapshots >= 1, "the first runtime snapshot");
  return { socket, received };
}

const root = mkdtempSync(join(tmpdir(), "openbot-team-api-backpressure-e2e-"));
const logged: string[] = [];
const { agents, emit } = eventAgents();
const probes = countPerfProbes();
const store = new TeamStore(join(root, "team.json"));
let server: TeamApiServer | null = null;
const failures: string[] = [];
let report: Report | null = null;

try {
  const ownerPassword = randomBytes(18).toString("hex");
  await runCauseEffect(store.initialize());
  await runCauseEffect(store.configure("Backpressure Server", "owner", ownerPassword));
  const slowSession = await runCauseEffect(store.login("owner", ownerPassword));
  const fastSession = await runCauseEffect(store.login("owner", ownerPassword));
  server = new TeamApiServer({
    appVersion: "0.43.0",
    store,
    agents,
    mailbox: eventMailbox,
    browser: eventBrowser,
    logger: createOpenBotLogger("team-api-backpressure-e2e", (line) => logged.push(line)),
  });
  const port = await Effect.runPromise(server.start());
  const slow = await openSlowClient(port, slowSession.sessionToken);
  const fast = await openFastClient(port, fastSession.sessionToken);

  slow.received.userControlAfterStep = null;
  fast.received.userControlAfterStep = null;
  slow.socket.pause();
  probes.clear();
  const startedAt = performance.now();
  const last = BURST - 1;
  for (let step = 0; step < BURST; step += 1) {
    emit(burstEvent(step));
    await new Promise<void>((resolveTick) => setImmediate(resolveTick));
  }
  emit({ type: "browser-user-control-changed", tabIds: ["tab-0"] });
  await waitForEvent(
    fast.received,
    () => fast.received.steps.at(-1) === last && fast.received.userControlAfterStep !== null,
    "the last browser state and the user control event",
  );
  const heldWhilePaused = probes.get("teamapi.held browser-changed") ?? 0;
  const sentWhilePaused = probes.get("teamapi.send browser-changed") ?? 0;
  slow.socket.resume();
  await waitForEvent(
    slow.received,
    () => slow.received.userControlAfterStep !== null,
    "the user control event after resume",
  );
  const wallMs = Math.round(performance.now() - startedAt);

  const eventBytes = Buffer.byteLength(JSON.stringify(burstEvent(last)));
  const ordered = slow.received.steps.every((step, index, steps) => index === 0 || step > (steps[index - 1] ?? -1));
  if (heldWhilePaused === 0) failures.push("The host held no browser state for the paused client.");
  if (slow.received.steps.length >= BURST) {
    failures.push(`The paused client got all ${BURST} browser states; the host buffered each one.`);
  }
  if (!ordered) failures.push("The paused client got browser states out of order.");
  if (slow.received.steps.at(-1) !== last) failures.push("The paused client did not get the last browser state.");
  if (slow.received.userControlAfterStep !== last) {
    failures.push("The paused client got the user control event before the last browser state.");
  }

  report = {
    burst: BURST,
    eventBytes,
    host: { heldWhilePaused, sentWhilePaused, probes: Object.fromEntries(probes) },
    slowClient: {
      received: slow.received.steps.length,
      receivedBytes: slow.received.steps.length * eventBytes,
      lastStep: slow.received.steps.at(-1) ?? null,
      userControlAfterStep: slow.received.userControlAfterStep,
      ordered,
    },
    fastClient: { received: fast.received.steps.length, lastStep: fast.received.steps.at(-1) ?? null },
    wallMs,
  };
  slow.socket.destroy();

  const stalled = await openSlowClient(port, slowSession.sessionToken, true);
  stalled.socket.pause();
  probes.clear();
  const payloadText = "x".repeat(128 * 1024);
  const floodEvents = Math.ceil((SLOW_EVENT_CLIENT_BUFFER_LIMIT * 2) / payloadText.length) + 16;
  const createdAt = new Date().toISOString();
  for (let index = 0; index < floodEvents; index += 1) {
    emit({
      type: "agent-task-conversation",
      taskId: "task-1",
      snapshot: {
        agentId: "agent-1",
        threadId: "thread-1",
        activeTurnId: "turn-1",
        revision: index + 1,
        messages: [
          {
            id: `msg-${index}`,
            turnId: "turn-1",
            author: "assistant",
            text: `${index}:${payloadText}`,
            createdAt,
            status: "streaming",
          },
        ],
      },
    });
  }
  const slowClientClosed = probes.get("teamapi.slowClientClosed") ?? 0;
  const sentConversation = probes.get("teamapi.send agent-task-conversation") ?? 0;
  stalled.socket.resume();
  const stalledClosed = await Promise.race([
    stalled.closed,
    new Promise<boolean>((resolveTimeout) => setTimeout(() => resolveTimeout(false), 3_000)),
  ]);
  if (slowClientClosed < 1) {
    failures.push(
      `The host did not close a stalled event client whose send buffer exceeded the limit (sent=${sentConversation}).`,
    );
  }
  if (!stalledClosed) {
    failures.push("The stalled event client socket did not receive a close frame.");
  }
  const fastBefore = fast.received.steps.length;
  emit(burstEvent(BURST + 1));
  await waitForEvent(
    fast.received,
    () => fast.received.steps.length > fastBefore,
    "the fast client still gets events after closing a stalled client",
  );
  report.stalledNonCoalesced = {
    emittedBytes: floodEvents * payloadText.length,
    slowClientClosed,
    closed: stalledClosed,
    fastReceived: fast.received.steps.length - fastBefore,
  };
  stalled.socket.destroy();
  fast.socket.close();
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
} finally {
  setPerfProbeSink(null);
  if (server) await Effect.runPromise(server.stop()).catch(() => undefined);
  rmSync(root, { recursive: true, force: true });
}

mkdirSync(OUT, { recursive: true });
const reportPath = join(OUT, "report.json");
writeFileSync(
  reportPath,
  `${JSON.stringify({ generatedAt: new Date().toISOString(), report, failures, hostLog: logged.length }, null, 2)}\n`,
);
process.stdout.write(`Report: ${reportPath}\n`);
if (failures.length > 0) {
  for (const failure of failures) process.stderr.write(`Failure: ${failure}\n`);
  process.exit(1);
}
process.stdout.write(`Paused client got ${report?.slowClient.received ?? 0} of ${BURST} browser states.\n`);
process.exit(0);
