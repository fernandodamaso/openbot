import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { visibleDynamicTools } from "../src/backend/agent/tool-catalog";
import type { AgentClient } from "../src/backend/agent-client";
import { resolvePiCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { isProcessAlive } from "./dev-automation/registry-files";
import { chatChunk, PING_TOOL, preparePiMcpFixture, stdioMcpSource } from "./pi-mcp-fixture";
import { runTurn, startThread, stopClients, waitForProvider } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pi-mcp-workspace-only-e2e");
const NL = String.fromCharCode(10);
const TOOL = PING_TOOL.name;
if (process.platform !== "darwin") throw new Error("The Workspace only sandbox runs on macOS only.");

const STDIO_SERVER = stdioMcpSource({
  tool: PING_TOOL,
  answer: "pong",
  setup: "fs.writeFileSync(process.argv[2], String(process.pid));",
});

interface ChatRequest {
  tools?: Array<{ function?: { name?: string } }>;
  messages?: Array<{ role?: string; content?: string | Array<{ text?: string }> }>;
}

interface Report {
  passed: boolean;
  piVersion?: string;
  requests: string[][];
  search?: string;
  serverPid?: number;
  serverStopped?: boolean;
  reply?: string;
  error?: string;
}

const report: Report = { passed: false, requests: [] };
const root = await mkdtemp(join(tmpdir(), "openbot-pi-mcp-workspace-only-e2e-"));
const clients: AgentClient[] = [];

async function body(request: IncomingMessage): Promise<ChatRequest> {
  const chunks: Buffer[] = [];
  for await (const part of request) chunks.push(Buffer.from(part));
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

const server = createServer((request: IncomingMessage, response: ServerResponse) => {
  void (async () => {
    const parsed = await body(request);
    const names = (parsed.tools ?? []).flatMap((tool) => tool.function?.name ?? []).sort();
    if (names.length > 0) {
      report.requests.push(names);
      const last = parsed.messages?.at(-1);
      if (last?.role === "tool") report.search = typeof last.content === "string" ? last.content : "";
    }
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    if (names.length > 0 && report.requests.length === 1) {
      const call = { index: 0, id: "call_1", type: "function", function: { name: "tool_search", arguments: "" } };
      response.write(chatChunk({ role: "assistant", tool_calls: [call] }, null));
      const args = JSON.stringify({ query: TOOL });
      response.write(chatChunk({ tool_calls: [{ index: 0, function: { arguments: args } }] }, null));
      response.write(chatChunk({}, "tool_calls"));
    } else {
      response.write(chatChunk({ role: "assistant", content: "done" }, null));
      response.write(chatChunk({}, "stop"));
    }
    response.end(`data: [DONE]${NL}${NL}`);
  })().catch((error: unknown) => {
    response.writeHead(500);
    response.end(String(error));
  });
});

try {
  const cache = join(OUT, "cache");
  await rm(cache, { recursive: true, force: true });
  await mkdir(cache, { recursive: true });
  const pidFile = join(cache, "server.pid");
  const { workspace, credentials } = await preparePiMcpFixture({
    root,
    server,
    models: [{ id: "fake-coder", name: "Fake coder", contextWindow: 32_768 }],
    source: STDIO_SERVER,
    args: [pidFile],
  });

  const cli = await runCauseEffect(resolvePiCli({ bundledExecutable: process.env.PI_CLI }));
  report.piVersion = cli.version;
  const client = requireProviderDriver("pi").createClient(cli, 60_000, credentials, {
    writableRoots: [workspace],
  });
  clients.push(client);
  client.start();

  const thread = await startThread(client, {
    cwd: workspace,
    model: "spark-e2e/fake-coder",
    dynamicTools: visibleDynamicTools("pi"),
  });
  const turn = await runTurn(client, thread, { text: "Find the ping tool.", timeoutMs: 60_000 });
  report.reply = turn.reply;
  assert.equal(turn.error, null, `The turn failed: ${turn.error}`);

  const [first, second] = report.requests;
  assert.ok(first && second, `Pi sent ${report.requests.length} requests, not 2.`);
  const external = (names: string[]) => names.filter((name) => name.startsWith("mcp__") && name.endsWith(TOOL));
  assert.ok(first.includes("tool_search"), `The first request has no tool_search: ${first.join(", ")}`);
  assert.equal(external(second).length, 1, `tool_search did not load the server's tool: ${report.search}`);
  const pid = Number(await readFile(pidFile, "utf8"));
  report.serverPid = pid;
  assert.ok(isProcessAlive(pid), "The MCP server does not run.");
  await stopClients(clients);
  report.serverStopped = false;
  report.serverStopped = await waitForProvider(
    "the MCP server to stop with its client",
    () => !isProcessAlive(pid),
    10_000,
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
