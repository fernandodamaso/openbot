import assert from "node:assert/strict";
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type { AgentClient } from "../src/backend/agent-client";
import { resolveOpencodeCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { listenOnLoopback } from "./electron-fixture";
import { freePort } from "./free-port";
import { json, mcpServerConfig } from "./mcp-e2e-support";
import {
  createExecuteModel,
  isolateOpenCodeHome,
  OPENCODE_MODEL,
  readJsonBody,
  sparkEndpoint,
} from "./opencode-agent-harness";
import { runTurn, startThread, stopClients } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/opencode-mcp-call-stall-e2e");
const TOKEN = "e2e-token";
const IDLE_MS = 3_000;
const APPROVAL_MS = 5_000;
const NO_ANSWER = `did not answer in ${IDLE_MS / 1000} seconds`;
const ANSWER = "answer-ok";
const run = promisify(execFile);

const SERVERS = {
  app: { host: "app.example.com" },
  google: { host: "calendarmcp.googleapis.com" },
} as const;
type Server = keyof typeof SERVERS;

const TOOLS = {
  silent_after_headers: NO_ANSWER,
  silent_json: NO_ANSWER,
  no_headers: NO_ANSWER,
  partial_event: NO_ANSWER,
  server_pings: NO_ANSWER,
  slow_progress: ANSWER,
  answered_stream_open: ANSWER,
  slow_approval: ANSWER,
  silent_after_approval: NO_ANSWER,
} as const;
type Tool = keyof typeof TOOLS;

const CASES: ReadonlyArray<{ server: Server; tool: Tool }> = [
  { server: "app", tool: "silent_after_headers" },
  { server: "app", tool: "silent_json" },
  { server: "app", tool: "no_headers" },
  { server: "app", tool: "partial_event" },
  { server: "app", tool: "server_pings" },
  { server: "app", tool: "slow_progress" },
  { server: "app", tool: "answered_stream_open" },
  { server: "google", tool: "silent_after_headers" },
  { server: "google", tool: "silent_json" },
  { server: "google", tool: "no_headers" },
  { server: "google", tool: "partial_event" },
  { server: "google", tool: "server_pings" },
  { server: "google", tool: "slow_progress" },
  { server: "google", tool: "answered_stream_open" },
  { server: "google", tool: "slow_approval" },
  { server: "google", tool: "silent_after_approval" },
];

interface CaseResult {
  server: Server;
  tool: Tool;
  toolResult: string | null;
  turnError: string | null;
  status: string | null;
  seconds: number;
}

const report: {
  passed: boolean;
  openCodeVersion?: string;
  idleSubscriptionStaysOpen?: boolean;
  cases: CaseResult[];
  error?: string;
} = {
  passed: false,
  cases: [],
};

let current = CASES[0];
const toolResults: string[] = [];
const model = createExecuteModel({
  code: () =>
    `return JSON.stringify(await tools[${JSON.stringify(current?.server)}][${JSON.stringify(current?.tool)}]({}))`,
  onToolResult: (result) => void toolResults.push(result),
});

const openStreams = new Set<ServerResponse>();

function streamCall(response: ServerResponse, id: unknown, tool: string, params: DynamicRecord): void {
  const event = (message: DynamicRecord) =>
    `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", ...message })}\n\n`;
  const answer = event({ id, result: { content: [{ type: "text", text: ANSWER }] } });
  const ping = () => {
    const timer = setInterval(() => {
      response.write(": pi");
      setTimeout(() => response.write("ng\n\n"), 100);
    }, 1_000);
    response.once("close", () => clearInterval(timer));
  };
  openStreams.add(response);
  if (tool === "no_headers") return;
  response.writeHead(200, { "content-type": tool === "silent_json" ? "application/json" : "text/event-stream" });
  response.flushHeaders();
  if (tool === "silent_after_headers" || tool === "silent_after_approval") ping();
  if (tool === "partial_event") response.write('event: message\ndata: {"jsonrpc":"2.0","method":"notifications/pro');
  if (tool === "server_pings") {
    let pings = 0;
    const timer = setInterval(() => {
      const [name, data] = event({ id: `ping-${++pings}`, method: "ping" }).split(/(?=data: )/u);
      response.write(name);
      setTimeout(() => response.write(data), 100);
    }, 1_000);
    response.once("close", () => clearInterval(timer));
  }
  if (tool === "slow_approval") response.end(answer);
  if (tool === "answered_stream_open") {
    response.write(answer);
    ping();
  }
  if (tool !== "slow_progress") return;
  const progressToken = isDynamicRecord(params._meta) ? params._meta.progressToken : undefined;
  let sent = 0;
  const progress = setInterval(() => {
    sent += 1;
    if (sent <= 6) {
      response.write(event({ method: "notifications/progress", params: { progressToken, progress: sent } }));
      return;
    }
    clearInterval(progress);
    response.end(answer);
  }, 1_000);
  response.once("close", () => clearInterval(progress));
}

function approvalAnswer(tool: string, params: DynamicRecord): DynamicRecord | null {
  if (tool !== "slow_approval" && tool !== "silent_after_approval") return null;
  const meta = isDynamicRecord(params._meta) ? params._meta : {};
  if (meta["io.modelcontextprotocol/protocolVersion"] !== "2026-07-28")
    return {
      error: {
        code: -32021,
        message: "This action requires user confirmation.",
        data: { requiredCapabilities: { elicitation: { form: {} } } },
      },
    };
  if (isDynamicRecord(params.inputResponses)) return null;
  return {
    result: {
      resultType: "input_required",
      requestState: "state",
      inputRequests: {
        choice: {
          method: "elicitation/create",
          params: {
            mode: "form",
            message: "Allow?",
            requestedSchema: { type: "object", properties: { choice: { type: "string", enum: ["ALLOW", "DENY"] } } },
          },
        },
      },
    },
  };
}

const upstream = createServer((request, response) => {
  void (async () => {
    if (request.headers.authorization !== `Bearer ${TOKEN}`) return void response.writeHead(401).end();
    if (request.method !== "POST") return void response.writeHead(405).end();
    const message = await readJsonBody(request);
    if (!isDynamicRecord(message) || message.id === undefined) return void response.writeHead(202).end();
    const { id, method } = message;
    const params = isDynamicRecord(message.params) ? message.params : {};
    const reply = (answer: DynamicRecord) => json(response, 200, { jsonrpc: "2.0", id, ...answer });
    if (method === "initialize")
      return reply({
        result: {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "stall", version: "1" },
        },
      });
    if (method === "tools/list")
      return reply({
        result: {
          tools: Object.keys(TOOLS).map((name) => ({
            name,
            description: `Test tool ${name}.`,
            inputSchema: { type: "object", properties: {} },
          })),
        },
      });
    if (method === "subscriptions/listen") return streamCall(response, id, "silent_after_headers", params);
    if (method !== "tools/call" || !isString(params.name)) return reply({ result: {} });
    const approval = approvalAnswer(params.name, params);
    if (approval) return reply(approval);
    streamCall(response, id, params.name, params);
  })().catch((error: unknown) => {
    if (!response.headersSent) response.writeHead(500);
    response.end(String(error));
  });
});

const PROXY_HOST = `
import { Effect } from "effect";
import { runCauseEffect } from ${JSON.stringify(resolve(import.meta.dirname, "../src/backend/effect-boundary.ts"))};
import { McpOAuthProxy } from ${JSON.stringify(resolve(import.meta.dirname, "../src/backend/mcp-oauth-proxy.ts"))};
const [upstream, token, idle, approval, hosts] = process.argv.slice(2);
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => realFetch(upstream, init);
const servers = JSON.parse(hosts);
const routes = Object.fromEntries(servers.map(([name], index) => [name, String(index).padStart(32, "0")]));
const proxy = new McpOAuthProxy({
  settings: null,
  target: (route) => Effect.succeed({ url: "https://" + servers[Number(route)][1] + "/mcp", headers: [], token }),
  refresh: () => Effect.succeed(null),
  scopeRefused: () => Effect.succeed("sign-in"),
  signInEnded: () => false,
  signInNeeded: () => false,
  approve: () => Effect.succeed({ action: "accept", content: { choice: "ALLOW" } }).pipe(Effect.delay(Number(approval))),
  callIdleMs: Number(idle),
});
const started = {};
for (const [name, route] of Object.entries(routes))
  started[name] = await runCauseEffect(proxy.route(route, "f".repeat(32)));
process.stdout.write("ROUTES " + JSON.stringify(started) + "\\n");
`;

const root = await mkdtemp(join(tmpdir(), "openbot-opencode-mcp-call-stall-"));
const clients: AgentClient[] = [];
const proxyHosts: ChildProcess[] = [];
let cliPath: string | null = null;

async function startNodeProxy(upstreamUrl: string): Promise<Record<Server, { url: string; bearer: string }>> {
  const folder = join(OUT, "proxy-host");
  await mkdir(folder, { recursive: true });
  const entry = join(folder, "entry.ts");
  await writeFile(entry, PROXY_HOST);
  const built = await Bun.build({ entrypoints: [entry], outdir: folder, target: "node", format: "esm" });
  const output = built.outputs[0]?.path;
  if (!built.success || !output) throw new Error(`The proxy host did not build: ${built.logs.join("\n")}`);
  const hosts = JSON.stringify(Object.entries(SERVERS).map(([name, { host }]) => [name, host]));
  const host = spawn("node", [output, upstreamUrl, TOKEN, String(IDLE_MS), String(APPROVAL_MS), hosts], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  proxyHosts.push(host);
  return await new Promise((started, failed) => {
    let text = "";
    host.stdout.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
      const line = text.split("\n").find((entry) => entry.startsWith("ROUTES "));
      if (line) started(JSON.parse(line.slice("ROUTES ".length)));
    });
    host.once("exit", (code) => failed(new Error(`The Node proxy host exited with code ${code}.`)));
  });
}

async function idleSubscriptionStaysOpen({ url, bearer }: { url: string; bearer: string }): Promise<boolean> {
  const stop = new AbortController();
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${bearer}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: "sub", method: "subscriptions/listen", params: {} }),
    signal: stop.signal,
  });
  assert.ok(response.body, "the subscription has a stream");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const startedAt = Date.now();
  let text = "";
  let open = true;
  while (open && Date.now() - startedAt < IDLE_MS + 2_000) {
    const { done, value } = await reader.read();
    if (value) text += decoder.decode(value, { stream: true });
    open = !done;
  }
  stop.abort();
  return open && !text.includes("data:");
}

try {
  const modelPort = await listenOnLoopback(model);
  const upstreamPort = await listenOnLoopback(upstream);
  await isolateOpenCodeHome(root);
  const workspace = join(root, "workspace");
  await mkdir(workspace, { recursive: true });
  const routes = await startNodeProxy(`http://127.0.0.1:${upstreamPort}/mcp`);
  const subscription = idleSubscriptionStaysOpen(routes.app);
  subscription.catch(() => undefined);
  const servers = (["app", "google"] as const).map((name) =>
    mcpServerConfig({
      id: `mcp-${name}`,
      name,
      url: routes[name].url,
      headers: [{ key: "Authorization", value: `Bearer ${routes[name].bearer}` }],
    }),
  );
  const cli = await runCauseEffect(resolveOpencodeCli({ bundledExecutable: process.env.OPENCODE_CLI }));
  report.openCodeVersion = cli.version;
  cliPath = cli.executable;
  await run(cli.executable, ["service", "set", "port", String(await freePort())], { env: process.env });
  const client = requireProviderDriver("opencode").createClient(cli, 120_000, {
    apiKey: () => null,
    customProviders: () => [sparkEndpoint(`http://127.0.0.1:${modelPort}/v1`)],
    mcpServers: () => servers,
    providerStateDirectory: join(root, "provider-state"),
  });
  clients.push(client);
  client.start();
  const thread = await startThread(client, { cwd: workspace, model: OPENCODE_MODEL, openbotAgentId: "agent-e2e" });
  for (const testCase of CASES) {
    current = testCase;
    const before = toolResults.length;
    const startedAt = Date.now();
    const turn = await runTurn(client, thread, { text: `Call ${testCase.tool}.`, timeoutMs: 40_000 });
    const result = {
      ...testCase,
      toolResult: toolResults[before] ?? null,
      turnError: turn.error,
      status: turn.status,
      seconds: (Date.now() - startedAt) / 1000,
    };
    report.cases.push(result);
    const name = `${result.server}.${result.tool}`;
    assert.equal(result.status, "completed", `The ${name} turn did not complete: ${result.turnError}`);
    const expected = TOOLS[result.tool];
    assert.ok(result.toolResult?.includes(expected), `${name} must give "${expected}": ${result.toolResult}`);
    if (expected === ANSWER) assert.ok(!result.toolResult?.includes(NO_ANSWER), `${name} was answered in time`);
  }
  report.idleSubscriptionStaysOpen = await subscription;
  assert.ok(report.idleSubscriptionStaysOpen, "The limit must not end an idle subscription.");
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await stopClients(clients);
  if (cliPath) await run(cliPath, ["service", "stop"], { env: process.env }).catch(() => undefined);
  for (const host of proxyHosts) host.kill();
  for (const stream of openStreams) stream.destroy();
  model.close();
  upstream.close();
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${report.passed ? "passed" : "failed"}: ${join(OUT, "report.json")}\n`);
  process.exit();
}
