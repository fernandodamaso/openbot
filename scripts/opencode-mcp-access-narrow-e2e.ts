import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { COMPUTER_USE_MCP_SERVER_ID, COMPUTER_USE_MCP_SERVER_NAME, type McpServerConfig } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { AgentClient } from "../src/backend/agent-client";
import { resolveOpencodeCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { getRecord, getString, isRecord } from "../src/backend/protocol";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { listenOnLoopback } from "./electron-fixture";
import { freePort } from "./free-port";
import { mcpServerConfig } from "./mcp-e2e-support";
import {
  createExecuteModel,
  isolateOpenCodeHome,
  OPENCODE_MODEL,
  readJsonBody,
  sparkEndpoint,
} from "./opencode-agent-harness";
import { runTurn, startThread, stopClients } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/opencode-mcp-access-narrow");
const AGENT = "agent-wording";
const TOKEN = "e2e-token";
const TOOL = "getBrandSettings";
const run = promisify(execFile);

interface Step {
  step: string;
  called: string;
  result: string | null;
  holdsRetiredMcpServers: boolean;
}

interface Report {
  passed: boolean;
  openCodeVersion?: string;
  steps: Step[];
  error?: string;
}

const report: Report = { passed: false, steps: [] };

let target = "";
const toolResults: string[] = [];
const model = createExecuteModel({
  code: () => `return JSON.stringify(await tools[${JSON.stringify(target)}][${JSON.stringify(TOOL)}]({}))`,
  onToolResult: (result) => toolResults.push(result),
});

function mcpServer(account: string): Server {
  return createServer((request, response) => {
    void (async () => {
      if (request.headers.authorization !== `Bearer ${TOKEN}`) {
        response.writeHead(401).end();
        return;
      }
      if (request.method !== "POST") {
        response.writeHead(405).end();
        return;
      }
      const message = await readJsonBody(request);
      const id = isRecord(message) ? message.id : undefined;
      if (id === undefined) {
        response.writeHead(202).end();
        return;
      }
      const method = getString(message, "method");
      const result =
        method === "initialize"
          ? {
              protocolVersion: getString(getRecord(message, "params"), "protocolVersion"),
              capabilities: { tools: {} },
              serverInfo: { name: account, version: "1" },
            }
          : method === "tools/list"
            ? { tools: [{ name: TOOL, description: "Brands.", inputSchema: { type: "object", properties: {} } }] }
            : method === "tools/call"
              ? { content: [{ type: "text", text: `account:${account}` }] }
              : {};
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    })().catch((error: unknown) => {
      response.writeHead(500);
      response.end(String(error));
    });
  });
}

function httpServer(id: string, name: string, port: number): McpServerConfig {
  return mcpServerConfig({
    id,
    name,
    url: `http://127.0.0.1:${port}/mcp`,
    headers: [{ key: "Authorization", value: `Bearer ${TOKEN}` }],
  });
}

async function callTool(
  client: AgentClient,
  cwd: string,
  server: string,
  step: string,
  computerUse = false,
): Promise<string | null> {
  target = server;
  const before = toolResults.length;
  const thread = await startThread(client, { cwd, model: OPENCODE_MODEL, openbotAgentId: AGENT, computerUse });
  const turn = await runTurn(client, thread, { text: "Read the brands.", timeoutMs: 120_000 });
  assert.equal(turn.error, null, `The turn failed: ${turn.error}`);
  const result = toolResults[before] ?? null;
  report.steps.push({
    step,
    called: server,
    result,
    holdsRetiredMcpServers: client.holdsRetiredMcpServers?.() === true,
  });
  return result;
}

const root = await mkdtemp(join(tmpdir(), "openbot-opencode-mcp-access-narrow-"));
const clients: AgentClient[] = [];
const ottimoPort = await freePort();
const wordingPort = await freePort();
const ottimo = mcpServer("ottimo");
const wording = mcpServer("wording");
const driverPort = await freePort();
const driverServer = mcpServer("driver");
let cliPath: string | null = null;
try {
  const modelPort = await listenOnLoopback(model);
  await new Promise<void>((listening) => ottimo.listen(ottimoPort, "127.0.0.1", listening));
  await new Promise<void>((listening) => wording.listen(wordingPort, "127.0.0.1", listening));
  await new Promise<void>((listening) => driverServer.listen(driverPort, "127.0.0.1", listening));
  await isolateOpenCodeHome(root);
  const workspace = join(root, "Agents", AGENT);
  await mkdir(workspace, { recursive: true });
  const endpoint = sparkEndpoint(`http://127.0.0.1:${modelPort}/v1`);
  const metricool = httpServer("mcp-ottimo", "metricool", ottimoPort);
  const wordingServer = httpServer("mcp-wording", "Wording", wordingPort);
  const computerUse = httpServer(COMPUTER_USE_MCP_SERVER_ID, COMPUTER_USE_MCP_SERVER_NAME, driverPort);
  let given: McpServerConfig[] = [wordingServer];
  let narrowWhileOpening = false;

  const cli = await runCauseEffect(resolveOpencodeCli({ bundledExecutable: process.env.OPENCODE_CLI }));
  report.openCodeVersion = cli.version;
  cliPath = cli.executable;
  await run(cli.executable, ["service", "set", "port", String(await freePort())], { env: process.env });
  const startClient = () => {
    const client = requireProviderDriver("opencode").createClient(cli, 120_000, {
      apiKey: () => null,
      customProviders: () => [endpoint],
      mcpServers: () => given,
      mcpEndpoint: ({ url }) =>
        Effect.sync(() => {
          if (narrowWhileOpening) given = [wordingServer];
          return { url, authorization: null, proxied: false };
        }),
      providerStateDirectory: join(root, "provider-state"),
    });
    clients.push(client);
    client.start();
    return client;
  };

  const first = startClient();
  const onlyOwn = await callTool(first, workspace, "Wording", "only Wording given");
  assert.ok(onlyOwn?.includes("account:wording"), `The agent's own server must answer: ${onlyOwn}`);
  assert.equal(first.holdsRetiredMcpServers?.(), false, "Nothing is retired before a change.");

  given = [metricool, wordingServer];
  assert.equal(first.holdsRetiredMcpServers?.(), false, "Added access must not restart OpenCode.");
  const widened = await callTool(first, workspace, "metricool", "access widened to metricool");
  assert.ok(widened?.includes("account:ottimo"), `The added server must answer: ${widened}`);

  given = [wordingServer];
  assert.equal(first.holdsRetiredMcpServers?.(), true, "Narrowed access must ask for a restart.");
  const kept = await callTool(first, workspace, "metricool", "access narrowed, same process");
  assert.ok(kept?.includes("account:ottimo"), `Without a restart OpenCode keeps the server: ${kept}`);

  await stopClients(clients.splice(0));
  const restarted = startClient();
  const gone = await callTool(restarted, workspace, "metricool", "access narrowed, after restart");
  assert.match(gone ?? "", /Unknown tool/, `After a restart the removed server must be gone: ${gone}`);
  const own = await callTool(restarted, workspace, "Wording", "own server after restart");
  assert.ok(own?.includes("account:wording"), `The agent's own server must still answer: ${own}`);
  assert.equal(restarted.holdsRetiredMcpServers?.(), false, "A new process holds no retired server.");

  given = [metricool, wordingServer];
  narrowWhileOpening = true;
  const opening = await callTool(restarted, workspace, "metricool", "access narrowed while the chat opens");
  narrowWhileOpening = false;
  assert.match(opening ?? "", /Unknown tool/, `The chat must open without the removed server: ${opening}`);
  assert.equal(restarted.holdsRetiredMcpServers?.(), false, "The process never got the removed server.");

  given = [wordingServer, computerUse];
  const driver = await callTool(restarted, workspace, COMPUTER_USE_MCP_SERVER_NAME, "Computer Use given", true);
  assert.ok(driver?.includes("account:driver"), `Computer Use must answer: ${driver}`);
  given = [wordingServer];
  assert.equal(
    restarted.holdsRetiredMcpServers?.(),
    false,
    "A stopped Computer Use driver must not restart the shared process: its chat has its own process.",
  );
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await stopClients(clients);
  if (cliPath) await run(cliPath, ["service", "stop"], { env: process.env }).catch(() => undefined);
  model.close();
  ottimo.close();
  wording.close();
  driverServer.close();
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${report.passed ? "passed" : "failed"}: ${join(OUT, "report.json")}\n`);
}
