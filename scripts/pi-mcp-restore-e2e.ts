import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { visibleDynamicTools } from "../src/backend/agent/tool-catalog";
import type { AgentClient } from "../src/backend/agent-client";
import { resolvePiCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { chatChunk, PING_TOOL, preparePiMcpFixture, stdioMcpSource } from "./pi-mcp-fixture";
import { runTurn, startThread, stopClients } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pi-mcp-restore-e2e");
const NL = String.fromCharCode(10);
const TOOL = PING_TOOL.name;
const SLOW_START_MS = 2_000;
const STOPPED_START_MS = 6_000;
const STOP_AFTER_MS = 700;
const STOP_LIMIT_MS = 3_000;
const FULL_CONTEXT_TOKENS = 150_000;
const COMPACTING = "stopped, compacting";
const FAILED_SERVER_LIMIT_MS = 6_000;

interface ChatRequest {
  tools?: Array<{ function?: { name?: string } }>;
  messages?: Array<{ role?: string; content?: unknown }>;
}

interface Report {
  passed: boolean;
  piVersion?: string;
  loadedTool?: string;
  requests: Array<{ phase: string; declaresTool: boolean }>;
  toolResults: Array<{ phase: string; text: string }>;
  removedInSession?: boolean;
  failedServerReplyMs?: number;
  stops: Array<{ next: string; answeredMs: number; status: string | null; modelRequests: number }>;
  error?: string;
}

const report: Report = { passed: false, requests: [], toolResults: [], stops: [] };
const root = await mkdtemp(join(tmpdir(), "openbot-pi-restore-e2e-"));
const slowFlag = join(root, "slow");
const brokenFlag = join(root, "broken");
const clients: AgentClient[] = [];
let phase = "first";
let calledAfterRestart = false;
let compactionStarted = () => {};

const STDIO_SERVER = stdioMcpSource({
  tool: PING_TOOL,
  answer: "pong",
  setup: `if (fs.existsSync(${JSON.stringify(brokenFlag)})) process.exit(1);`,
  delay: `fs.existsSync(${JSON.stringify(slowFlag)}) ? Number(fs.readFileSync(${JSON.stringify(slowFlag)}, "utf8")) : 0`,
});

function toolCall(id: string, name: string, args: string): string[] {
  return [
    chatChunk(
      { role: "assistant", tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: "" } }] },
      null,
    ),
    chatChunk({ tool_calls: [{ index: 0, function: { arguments: args } }] }, null),
    chatChunk({}, "tool_calls"),
  ];
}

function answer(): string[] {
  return [chatChunk({ role: "assistant", content: "done" }, null), chatChunk({}, "stop")];
}

function text(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("");
}

function usage(tokens: number): string {
  const value = {
    id: "chatcmpl-e2e",
    object: "chat.completion.chunk",
    created: 0,
    model: "fake-coder",
    choices: [],
    usage: { prompt_tokens: tokens, completion_tokens: 5, total_tokens: tokens + 5 },
  };
  return `data: ${JSON.stringify(value)}${NL}${NL}`;
}

function reply(parsed: ChatRequest): string[] {
  const names = (parsed.tools ?? []).flatMap((tool) => tool.function?.name ?? []);
  if (names.length === 0) return answer();
  const declared = names.find((name) => name.startsWith("mcp__") && name.endsWith(TOOL));
  report.requests.push({ phase, declaresTool: declared !== undefined });
  const last = (parsed.messages ?? []).at(-1);
  if (last?.role === "tool") report.toolResults.push({ phase, text: text(last.content) });
  if (phase === "first" && declared && !report.loadedTool) {
    report.loadedTool = declared;
    return toolCall("call_first", declared, "{}");
  }
  if (last?.role === "tool") return answer();
  if (phase === "first" && !declared) return toolCall("call_search", "tool_search", JSON.stringify({ query: TOOL }));
  if (phase === "restarted" && report.loadedTool && !calledAfterRestart) {
    calledAfterRestart = true;
    return toolCall("call_restarted", report.loadedTool, "{}");
  }
  return answer();
}

const server = createServer((request: IncomingMessage, response: ServerResponse) => {
  void (async () => {
    const chunks: Buffer[] = [];
    for await (const part of request) chunks.push(Buffer.from(part));
    const body = Buffer.concat(chunks).toString("utf8");
    const parsed: ChatRequest = body ? JSON.parse(body) : {};
    const parts = reply(parsed);
    if (phase === "full context") parts.push(usage(FULL_CONTEXT_TOKENS));
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    if (phase === COMPACTING && !parsed.tools?.length) {
      response.flushHeaders();
      compactionStarted();
      return;
    }
    for (const part of parts) response.write(part);
    response.end(`data: [DONE]${NL}${NL}`);
  })().catch((error: unknown) => {
    response.writeHead(500);
    response.end(String(error));
  });
});

async function sessionRecordsRemoval(directory: string, name: string): Promise<boolean> {
  const files = await readdir(directory, { recursive: true });
  for (const file of files) {
    if (!String(file).endsWith(".jsonl")) continue;
    const lines = (await readFile(join(directory, String(file)), "utf8")).split(NL);
    if (lines.some((line) => line.includes('"toolsRemoved"') && line.includes(name))) return true;
  }
  return false;
}

try {
  const { agentDirectory, workspace, credentials } = await preparePiMcpFixture({
    root,
    server,
    models: [
      { id: "fake-coder", name: "Fake coder", contextWindow: 400_000 },
      { id: "small-coder", name: "Small coder", contextWindow: 60_000 },
    ],
    source: STDIO_SERVER,
  });

  const cli = await runCauseEffect(resolvePiCli({ bundledExecutable: process.env.PI_CLI }));
  report.piVersion = cli.version;
  const client = requireProviderDriver("pi").createClient(cli, 60_000, credentials);
  clients.push(client);
  client.start();

  const params = { cwd: workspace, model: "spark-e2e/fake-coder", dynamicTools: visibleDynamicTools("pi") };
  const thread = await startThread(client, params);

  const first = await runTurn(client, thread, { text: "Use the ping tool.", timeoutMs: 60_000 });
  assert.equal(first.error, null, `The first turn failed: ${first.error}`);
  assert.ok(report.loadedTool, "tool_search did not load the user's tool.");

  assert.ok(client.releaseThread, "The Pi client cannot release a thread.");
  await runCauseEffect(client.releaseThread(thread));
  await writeFile(slowFlag, String(SLOW_START_MS));
  phase = "restarted";
  await runCauseEffect(client.request("thread/resume", { ...params, threadId: thread }, (value) => value));
  const restarted = await runTurn(client, thread, { text: "Ping again.", timeoutMs: 60_000 });
  assert.equal(restarted.error, null, `The turn after the restart failed: ${restarted.error}`);

  const restartedRequests = report.requests.filter((request) => request.phase === "restarted");
  assert.ok(restartedRequests[0]?.declaresTool, "The first request after the restart does not declare the tool.");
  const restartedResult = report.toolResults.find((result) => result.phase === "restarted");
  assert.equal(restartedResult?.text, "pong", `The tool call after the restart failed: ${restartedResult?.text}`);
  report.removedInSession = await sessionRecordsRemoval(join(agentDirectory, "sessions"), report.loadedTool);
  assert.equal(report.removedInSession, false, "The session records the restored tool as removed.");

  const reopen = async (startMs: number, model = params.model) => {
    assert.ok(client.releaseThread, "The Pi client cannot release a thread.");
    await runCauseEffect(client.releaseThread(thread));
    await writeFile(slowFlag, String(startMs));
    await runCauseEffect(client.request("thread/resume", { ...params, model, threadId: thread }, (value) => value));
  };
  for (const next of ["same process", "new process", "compacting"]) {
    if (next === "compacting") {
      phase = "full context";
      for (const long of ["x ".repeat(60_000), "More."])
        await runTurn(client, thread, { text: long, timeoutMs: 60_000 });
    }
    const model = next === "compacting" ? "spark-e2e/small-coder" : params.model;
    await reopen(STOPPED_START_MS, model);
    const compacting = new Promise<void>((begun) => {
      compactionStarted = begun;
    });
    phase = `stopped, ${next}`;
    const stoppedTurn = runTurn(client, thread, { model, text: "Wait for the tools.", timeoutMs: 60_000 });
    await (next === "compacting" ? compacting : new Promise((wait) => setTimeout(wait, STOP_AFTER_MS)));
    const stoppedAt = performance.now();
    await runCauseEffect(client.request("turn/interrupt", { threadId: thread }, (value) => value));
    const { status } = await stoppedTurn;
    const answeredMs = Math.round(performance.now() - stoppedAt);
    const modelRequests = report.requests.filter((request) => request.phase === phase).length;
    report.stops.push({ next, answeredMs, status, modelRequests });
    assert.ok(answeredMs < STOP_LIMIT_MS, `Stop took ${answeredMs} ms while the tools were connecting.`);
    assert.equal(status, "interrupted", `The stopped turn ended as ${status}.`);
    assert.equal(modelRequests, 0, "The stopped turn sent a request to the model.");
    if (next !== "same process") await reopen(0);
    phase = `after Stop, ${next}`;
    const following = await runTurn(client, thread, { text: "Say done.", timeoutMs: 60_000 });
    assert.equal(following.error, null, `The turn after Stop failed: ${following.error}`);
    const request = report.requests.find((sent) => sent.phase === phase);
    assert.ok(request?.declaresTool, `The turn after Stop (${next}) does not declare the tool.`);
  }

  await runCauseEffect(client.releaseThread(thread));
  await writeFile(brokenFlag, "1");
  phase = "failed-server";
  await runCauseEffect(client.request("thread/resume", { ...params, threadId: thread }, (value) => value));
  const sentAt = performance.now();
  const failed = await runTurn(client, thread, { text: "Say done.", timeoutMs: 60_000 });
  report.failedServerReplyMs = Math.round(performance.now() - sentAt);
  assert.equal(failed.error, null, `The turn with a failed server failed: ${failed.error}`);
  assert.ok(
    report.failedServerReplyMs < FAILED_SERVER_LIMIT_MS,
    `A failed server held the reply for ${report.failedServerReplyMs} ms.`,
  );
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await stopClients(clients);
  server.close();
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}${NL}`);
  process.stdout.write(`${report.passed ? "passed" : "failed"}: ${join(OUT, "report.json")}${NL}`);
}
