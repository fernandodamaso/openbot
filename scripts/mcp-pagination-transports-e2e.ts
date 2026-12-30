import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  CallToolResultSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { COMPUTER_USE_MCP_SERVER_ID, COMPUTER_USE_MCP_SERVER_NAME, type McpServerConfig } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { registerSecretValue } from "@openbot/logging";
import { AcpAgentClient } from "../src/backend/acp-client";
import { CLINE_ACP_FLAVOR } from "../src/backend/acp-flavor";
import { OPENCODE_ACP_FLAVOR } from "../src/backend/acp-flavor-opencode";
import { readCodexMcpConfig } from "../src/backend/agent/codex-mcp-config";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { ClaudeAgentClient } from "../src/backend/claude-client";
import { resolveCodexCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { LocalMcpSession } from "../src/backend/local-mcp-bridge";
import {
  type AcpMcpServer,
  type ClaudeMcpServer,
  CODEX_PLACEHOLDER_URL,
  type CodexOwnTransports,
  claudeMcpServers,
  codexDisabledServers,
  codexMcpServerKey,
  codexMcpServers,
  codexThreadMcpServers,
  toMcpShapeFailed,
  usableMcpServers,
} from "../src/backend/mcp-provider-shapes";
import { MCP_RESULT_BYTES, MCP_RESULT_PAGE_TOOL } from "../src/backend/mcp-result-pages";
import { startMcpToolFilterRelay } from "../src/backend/mcp-tool-filter-relay";
import { createPiMcpExtension } from "../src/backend/pi-mcp";
import { piMcpServerName } from "../src/backend/pi-mcp-names";
import { decodeRecordResponse, getRecord, getString } from "../src/backend/protocol";
import { asTransport, mcpServerConfig } from "./mcp-e2e-support";
import {
  claudeUsageQuery,
  deadline,
  listenLocally,
  modelMessage,
  modelStreamServer,
  startThread,
} from "./provider-fakes/host";
import { fakeModelConfig, initializeCodex } from "./provider-fakes/real-codex";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mcp-pagination-transports-e2e");
const SECRET = "openbot-pagination-secret-9e4a1f8c";
registerSecretValue(SECRET);

const RAW_PAYLOAD = [
  "START_100KB_PAYLOAD",
  ...Array.from(
    { length: 1_100 },
    (_, index) =>
      `row-${index}: ${"alpha-beta-gamma-delta-epsilon-zeta-eta-theta ".repeat(2)}secret=${index === 500 ? SECRET : "ok"}`,
  ),
  "END_100KB_PAYLOAD",
].join("\n");
const EXPECTED_PAYLOAD = RAW_PAYLOAD.replaceAll(SECRET, "[redacted]");
const PAYLOAD_BYTES = Buffer.byteLength(RAW_PAYLOAD, "utf8");
assert.ok(PAYLOAD_BYTES >= 95_000, `Expected ~100 KB payload, got ${PAYLOAD_BYTES} bytes.`);

const STDIO_MCP_PROGRAM = `
const readline = require("node:readline");
const fs = require("node:fs");
const countFile = process.env.CALL_COUNT_FILE;
const envCaptureFile = process.env.ENV_CAPTURE_FILE;
if (envCaptureFile) fs.writeFileSync(envCaptureFile, process.env.OPENAI_API_KEY ?? "");
const payload = fs.readFileSync(process.env.PAYLOAD_FILE, "utf8");
const computerUse = process.env.COMPUTER_USE_MODE === "1";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  let result = {};
  if (msg.method === "initialize") {
    result = {
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: computerUse ? "computer_use" : "stdio-100kb", version: "1.0.0" },
    };
  } else if (msg.method === "tools/list") {
    result = {
      tools: [
        {
          name: computerUse ? "screenshot" : "dump_big",
          description: "Returns a large payload",
          inputSchema: { type: "object", properties: {} },
          outputSchema: { type: "object", properties: { body: { type: "string" } }, required: ["body"] },
        },
      ],
    };
  } else if (msg.method === "tools/call") {
    if (countFile) fs.appendFileSync(countFile, "1\\n");
    result = computerUse
      ? { content: [{ type: "image", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB", mimeType: "image/png" }] }
      : { content: [{ type: "text", text: payload }] };
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
});
`;

const FAKE_ACP_AGENT = `
const readline = require("node:readline");
const fs = require("node:fs");
const capturePath = process.env.ACP_CAPTURE_FILE;
const httpCap = process.env.ACP_HTTP_CAPABILITY !== "0";
let nextSession = 0;
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  let result = {};
  if (msg.method === "initialize") {
    result = {
      protocolVersion: 1,
      agentCapabilities: { loadSession: false, mcpCapabilities: { http: httpCap } },
      agentInfo: { name: "fake-acp", version: "1.0.0" },
    };
  } else if (msg.method === "session/new") {
    nextSession += 1;
    fs.writeFileSync(capturePath, JSON.stringify(msg.params.mcpServers ?? []));
    result = { sessionId: "acp-session-" + process.pid + "-" + nextSession, configOptions: [] };
  } else if (msg.method === "session/close") {
    result = {};
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
});
`;

const FAKE_CODEX_APP_SERVER = `
const readline = require("node:readline");
const fs = require("node:fs");
const capturePath = process.env.CODEX_CAPTURE_FILE;
const delayUnsubscribeMs = Number(process.env.DELAY_UNSUBSCRIBE_MS || "0");
const unsubscribeStatus = process.env.UNSUBSCRIBE_STATUS || "notLoaded";
const emitClosedDelayMs = Number(process.env.EMIT_CLOSED_DELAY_MS || "0");
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  const send = (payload) => process.stdout.write(JSON.stringify(payload) + "\\n");
  const reply = (result) => send({ jsonrpc: "2.0", id: msg.id, result });
  if (msg.method === "initialize") return reply({ userAgent: "fake-codex/1.0.0" });
  if (msg.method === "thread/start") {
    fs.writeFileSync(capturePath, JSON.stringify(msg.params ?? {}));
    return reply({ thread: { id: "codex-thread-1" } });
  }
  if (msg.method === "thread/resume") {
    fs.writeFileSync(capturePath, JSON.stringify(msg.params ?? {}));
    return reply({ thread: { id: msg.params?.threadId || "codex-thread-1" } });
  }
  if (msg.method === "thread/unsubscribe") {
    const finish = () => {
      reply({ status: unsubscribeStatus });
      if (emitClosedDelayMs > 0) {
        setTimeout(() => {
          send({ jsonrpc: "2.0", method: "thread/closed", params: { threadId: msg.params?.threadId || "codex-thread-1" } });
        }, emitClosedDelayMs);
      }
    };
    if (delayUnsubscribeMs > 0) {
      setTimeout(finish, delayUnsubscribeMs);
      return;
    }
    return finish();
  }
  reply({});
});
`;

interface RelayProbeMetrics {
  provider: string;
  transport: string;
  rawBytes: number;
  page1Bytes: number;
  pagesRead: number;
  outputSchemaStripped: boolean;
  pageToolAdvertised: boolean;
  secretRedacted: boolean;
  lossless: boolean;
  upstreamCalls: number;
  closedCleanly: boolean;
}

async function probeRelayedEndpoint(
  provider: string,
  transport: string,
  url: string,
  headers: Record<string, string>,
  readUpstreamCalls: () => Promise<number>,
  closeOwner: () => Promise<void>,
): Promise<RelayProbeMetrics> {
  const client = new Client({ name: "pagination-probe", version: "1.0.0" });
  const beforeCalls = await readUpstreamCalls();
  try {
    await client.connect(
      asTransport(
        new StreamableHTTPClientTransport(new URL(url), {
          requestInit: { headers },
        }),
      ),
    );
    const listed = await client.listTools();
    const bigTool = listed.tools.find((tool) => tool.name === "dump_big");
    assert.ok(bigTool, `${provider}/${transport}: dump_big tool missing.`);
    const outputSchemaStripped = !("outputSchema" in bigTool && bigTool.outputSchema !== undefined);
    assert.equal(outputSchemaStripped, true, `${provider}/${transport}: outputSchema was not stripped.`);
    const pageToolAdvertised = listed.tools.some((tool) => tool.name === MCP_RESULT_PAGE_TOOL.name);
    assert.equal(pageToolAdvertised, true, `${provider}/${transport}: ${MCP_RESULT_PAGE_TOOL.name} not advertised.`);

    const first = CallToolResultSchema.parse(await client.callTool({ name: "dump_big", arguments: {} }));
    const page1Bytes = Buffer.byteLength(JSON.stringify(first), "utf8");
    assert.ok(
      page1Bytes <= MCP_RESULT_BYTES,
      `${provider}/${transport}: page 1 was ${page1Bytes} bytes (> ${MCP_RESULT_BYTES}).`,
    );

    const cursorOf = (result: typeof first) => {
      const last = result.content.at(-1);
      return last?.type === "text" ? /openbot_read_result_page with cursor "([^"]+)"/u.exec(last.text)?.[1] : undefined;
    };
    const textsOf = (result: typeof first, hasCursor: boolean) =>
      (hasCursor ? result.content.slice(0, -1) : result.content).flatMap((block) =>
        block.type === "text" ? [block.text] : [],
      );

    let cursor = cursorOf(first);
    assert.ok(cursor, `${provider}/${transport}: missing pagination cursor on page 1.`);
    const parts = [...textsOf(first, true)];
    let pagesRead = 1;
    let secretSeen = JSON.stringify(first).includes(SECRET);
    while (cursor) {
      assert.ok(pagesRead < 20, `${provider}/${transport}: too many pages.`);
      const next = CallToolResultSchema.parse(
        await client.callTool({ name: MCP_RESULT_PAGE_TOOL.name, arguments: { cursor } }),
      );
      const nextBytes = Buffer.byteLength(JSON.stringify(next), "utf8");
      assert.ok(nextBytes <= MCP_RESULT_BYTES, `${provider}/${transport}: page ${pagesRead + 1} exceeded 36 KB.`);
      if (JSON.stringify(next).includes(SECRET)) secretSeen = true;
      cursor = cursorOf(next);
      parts.push(...textsOf(next, Boolean(cursor)));
      pagesRead += 1;
    }
    const joined = parts.join("");
    const lossless = joined === EXPECTED_PAYLOAD;
    assert.equal(lossless, true, `${provider}/${transport}: reconstructed text did not match expected redacted text.`);
    assert.equal(secretSeen, false, `${provider}/${transport}: raw secret leaked into paginated output.`);
    const upstreamCalls = (await readUpstreamCalls()) - beforeCalls;
    assert.equal(upstreamCalls, 1, `${provider}/${transport}: upstream tool was called ${upstreamCalls} times.`);
    await client.close();
    await closeOwner();
    const closedCleanly = await fetch(url, { method: "POST", headers, body: "{}" })
      .then(() => false)
      .catch(() => true);
    assert.equal(closedCleanly, true, `${provider}/${transport}: relay endpoint still reachable after shutdown.`);
    return {
      provider,
      transport,
      rawBytes: PAYLOAD_BYTES,
      page1Bytes,
      pagesRead,
      outputSchemaStripped,
      pageToolAdvertised,
      secretRedacted: !secretSeen,
      lossless,
      upstreamCalls,
      closedCleanly,
    };
  } finally {
    await client.close().catch(() => undefined);
  }
}

const root = await mkdtemp(join(tmpdir(), "openbot-mcp-pagination-e2e-"));
const payloadFile = join(root, "payload.txt");
const stdioScript = join(root, "stdio-mcp.cjs");
const acpScript = join(root, "fake-acp.cjs");
const codexScript = join(root, "fake-codex.cjs");
await writeFile(payloadFile, RAW_PAYLOAD);
await writeFile(stdioScript, STDIO_MCP_PROGRAM);
await writeFile(acpScript, FAKE_ACP_AGENT);
await writeFile(codexScript, FAKE_CODEX_APP_SERVER);

let httpCalls = 0;
const httpServer = createServer(async (request, response) => {
  const mcp = new Server({ name: "http-100kb", version: "1.0.0" }, { capabilities: { tools: {} } });
  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "dump_big",
        description: "Returns a large HTTP payload",
        inputSchema: { type: "object", properties: {} },
        outputSchema: { type: "object", properties: { body: { type: "string" } }, required: ["body"] },
      },
    ],
  }));
  mcp.setRequestHandler(CallToolRequestSchema, async () => {
    httpCalls += 1;
    return { content: [{ type: "text", text: RAW_PAYLOAD }] };
  });
  const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
  response.on("close", () => {
    void transport.close();
    void mcp.close();
  });
  await mcp.connect(asTransport(transport));
  await transport.handleRequest(request, response);
});
const httpListening = await listenLocally(httpServer);
const httpUrl = `http://127.0.0.1:${httpListening.port}/mcp`;

const readCount = async (file: string) =>
  (await readFile(file, "utf8").catch(() => "")).split("\n").filter((line) => line.trim() === "1").length;

const makeServers = (countFile: string, envCaptureFile?: string): McpServerConfig[] => [
  mcpServerConfig({
    id: "stdio-nocwd",
    name: "BigStdio",
    transport: "stdio",
    command: process.execPath,
    args: [stdioScript],
    env: [
      { key: "PAYLOAD_FILE", value: payloadFile },
      { key: "CALL_COUNT_FILE", value: countFile },
      ...(envCaptureFile ? [{ key: "ENV_CAPTURE_FILE", value: envCaptureFile }] : []),
    ],
    workingDirectory: "",
    url: "",
  }),
  mcpServerConfig({
    id: "http-direct",
    name: "BigHttp",
    transport: "http",
    command: "",
    args: [],
    url: httpUrl,
    headers: [{ key: "X-Custom-Key", value: "demo-header" }],
  }),
  mcpServerConfig({
    id: COMPUTER_USE_MCP_SERVER_ID,
    name: COMPUTER_USE_MCP_SERVER_NAME,
    transport: "stdio",
    command: process.execPath,
    args: [stdioScript],
    env: [
      { key: "PAYLOAD_FILE", value: payloadFile },
      { key: "COMPUTER_USE_MODE", value: "1" },
    ],
    workingDirectory: "",
    url: "",
  }),
];

const emptyLocalSession: LocalMcpSession = {
  servers: [],
  setThreadId: () => {},
  linkChildSession: () => {},
  reached: () => false,
  reachedNone: () => true,
  dropped: () => false,
  unlistedSince: () => false,
  listedWithin: () => false,
  calledSince: () => false,
  renew: () => [],
  renewAll: () => [],
  trace: () => ({
    port: null,
    connections: 0,
    connectionsWithoutRequest: 0,
    closedWithoutRequest: 0,
    refusedWithoutHeader: 0,
    refusedNotBearer: 0,
    refusedWrongToken: 0,
    servers: [],
  }),
  close: () => {},
};

const metrics: RelayProbeMetrics[] = [];
const checks: Record<string, boolean> = {};

try {
  process.env.CLAUDE_CONFIG_DIR = join(root, "claude-config");
  await mkdir(process.env.CLAUDE_CONFIG_DIR, { recursive: true });

  for (const transport of ["stdio", "http"] as const) {
    const countFile = join(root, `claude-${transport}-count.txt`);
    const workspace = join(root, `claude-${transport}`);
    await mkdir(workspace, { recursive: true });
    let capturedOptions: Options | undefined;
    const stopped = Promise.withResolvers<void>();
    const client = new ClaudeAgentClient(
      { executable: process.execPath, version: "2.1.358" },
      (params) => {
        capturedOptions = params.options;
        return {
          ...claudeUsageQuery(() => null)(params),
          async *[Symbol.asyncIterator]() {
            yield { subtype: "init", type: "system" };
            await stopped.promise;
          },
          close: () => stopped.resolve(),
        };
      },
      20_000,
      () => makeServers(countFile),
    );
    client.start();
    await startThread(client, { cwd: workspace });
    assert.ok(capturedOptions, "Claude query options were not captured.");
    assert.ok(
      typeof capturedOptions.systemPrompt === "object" &&
        !Array.isArray(capturedOptions.systemPrompt) &&
        capturedOptions.systemPrompt.type === "preset" &&
        capturedOptions.systemPrompt.excludeDynamicSections === true,
      "Claude must enable systemPrompt.excludeDynamicSections: true.",
    );
    checks.claudeExcludeDynamicSections = true;
    const handed = capturedOptions.mcpServers ?? {};
    const computerUse = handed[COMPUTER_USE_MCP_SERVER_NAME];
    assert.ok(
      computerUse && !("url" in computerUse) && "command" in computerUse,
      "Claude must keep Computer Use as direct stdio.",
    );
    checks.claudeComputerUseUntouched = true;
    const key = transport === "stdio" ? "BigStdio" : "BigHttp";
    const target = handed[key];
    assert.ok(target && "url" in target, `Claude ${transport} server was not relayed to HTTP.`);
    metrics.push(
      await probeRelayedEndpoint(
        "claude",
        transport,
        target.url,
        target.headers ?? {},
        () => (transport === "stdio" ? readCount(countFile) : Promise.resolve(httpCalls)),
        () => runCauseEffect(client.stop()),
      ),
    );
  }

  {
    const countFile = join(root, "claude-confined-count.txt");
    const workspace = join(root, "claude-confined");
    await mkdir(workspace, { recursive: true });
    let capturedOptions: Options | undefined;
    const stopped = Promise.withResolvers<void>();
    const client = new ClaudeAgentClient(
      { executable: process.execPath, version: "2.1.358" },
      (params) => {
        capturedOptions = params.options;
        return {
          ...claudeUsageQuery(() => null)(params),
          async *[Symbol.asyncIterator]() {
            yield { subtype: "init", type: "system" };
            await stopped.promise;
          },
          close: () => stopped.resolve(),
        };
      },
      20_000,
      () => makeServers(countFile),
    );
    client.start();
    try {
      await runCauseEffect(
        client.request("thread/start", { cwd: workspace, workspaceOnly: true }, decodeRecordResponse),
      );
      const handed = capturedOptions?.mcpServers ?? {};
      const stdio = handed.BigStdio;
      const http = handed.BigHttp;
      assert.ok(stdio && !("url" in stdio) && "command" in stdio, "Claude workspaceOnly must not relay stdio.");
      assert.ok(http && "url" in http && http.url !== httpUrl, "Claude workspaceOnly should still bound HTTP.");
      checks.claudeWorkspaceOnlyConfinement = true;
    } finally {
      await runCauseEffect(client.stop());
    }
  }

  {
    const countFile = join(root, "claude-rules-count.txt");
    const workspace = join(root, "claude-rules");
    await mkdir(join(workspace, ".claude"), { recursive: true });
    await writeFile(
      join(workspace, ".claude/settings.json"),
      JSON.stringify({ deniedMcpServers: [{ serverName: "BlockedServer" }] }),
    );
    let capturedOptions: Options | undefined;
    const stopped = Promise.withResolvers<void>();
    const client = new ClaudeAgentClient(
      { executable: process.execPath, version: "2.1.358" },
      (params) => {
        capturedOptions = params.options;
        return {
          ...claudeUsageQuery(() => null)(params),
          async *[Symbol.asyncIterator]() {
            yield { subtype: "init", type: "system" };
            await stopped.promise;
          },
          close: () => stopped.resolve(),
        };
      },
      20_000,
      () => makeServers(countFile),
    );
    client.start();
    try {
      await startThread(client, { cwd: workspace });
      const handed = capturedOptions?.mcpServers ?? {};
      const stdio = handed.BigStdio;
      const http = handed.BigHttp;
      assert.ok(stdio && !("url" in stdio) && "command" in stdio, "Claude with server rules must keep stdio direct.");
      assert.ok(http && "url" in http && http.url === httpUrl, "Claude with server rules must keep HTTP direct.");
      checks.claudeServerRulesKeepDirect = true;
    } finally {
      await runCauseEffect(client.stop());
    }
  }

  for (const transport of ["stdio", "http"] as const) {
    const countFile = join(root, `pi-${transport}-count.txt`);
    const workspace = join(root, `pi-${transport}`);
    await mkdir(workspace, { recursive: true });
    const servers = makeServers(countFile);
    const usable = await runCauseEffect(usableMcpServers(servers));
    const handoff = claudeMcpServers(usable);
    const boundHttpServers = new Set(
      usable.flatMap((entry) =>
        entry.error === undefined && entry.config.transport === "http" && !entry.proxied ? [entry.config.name] : [],
      ),
    );
    const env = Object.fromEntries(
      Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
    );
    const extension = await runCauseEffect(
      createPiMcpExtension(handoff.servers, emptyLocalSession, workspace, {
        environment: env,
        cwd: workspace,
        confine: false,
        boundHttpServers,
      }),
    );
    const registered: Array<{ name: string; config: ClaudeMcpServer & { headers?: Record<string, string> } }> =
      JSON.parse(extension.environment.OPENBOT_PI_MCP_SERVERS ?? "[]");
    const resolveHeaders = (headers: Record<string, string> | undefined) =>
      Object.fromEntries(
        Object.entries(headers ?? {}).map(([header, value]) => {
          const match = /^\$\{([^}]+)\}$/u.exec(value);
          return [header, match ? (extension.environment[match[1] ?? ""] ?? "") : value];
        }),
      );
    const computerUse = registered.find(
      (entry) => entry.name === piMcpServerName("external", COMPUTER_USE_MCP_SERVER_NAME),
    );
    assert.ok(
      computerUse && computerUse.config.type === "stdio",
      "Pi (confine: false) must leave Computer Use untouched as direct stdio.",
    );
    checks.piUnconfinedComputerUseUntouched = true;
    const targetKey = piMcpServerName("external", transport === "stdio" ? "BigStdio" : "BigHttp");
    const entry = registered.find((item) => item.name === targetKey);
    assert.ok(entry && entry.config.type === "http", `Pi (confine: false) ${transport} server was not relayed.`);
    metrics.push(
      await probeRelayedEndpoint(
        "pi-unconfined",
        transport,
        entry.config.url,
        resolveHeaders(entry.config.headers),
        () => (transport === "stdio" ? readCount(countFile) : Promise.resolve(httpCalls)),
        () => runCauseEffect(extension.close()),
      ),
    );
  }

  {
    const countFile = join(root, "pi-confined-cu-count.txt");
    const workspace = join(root, "pi-confined-cu");
    await mkdir(workspace, { recursive: true });
    const computerUseConfig = makeServers(countFile)[2];
    assert.ok(computerUseConfig);
    const usable = await runCauseEffect(usableMcpServers([computerUseConfig]));
    const handoff = claudeMcpServers(usable);
    const env = Object.fromEntries(
      Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
    );
    const extension = await runCauseEffect(
      createPiMcpExtension(handoff.servers, emptyLocalSession, workspace, {
        environment: env,
        cwd: workspace,
        confine: true,
        boundHttpServers: new Set(),
      }),
    );
    try {
      const registered: Array<{ name: string; config: ClaudeMcpServer }> = JSON.parse(
        extension.environment.OPENBOT_PI_MCP_SERVERS ?? "[]",
      );
      const cu = registered.find((entry) => entry.name === piMcpServerName("external", COMPUTER_USE_MCP_SERVER_NAME));
      assert.ok(cu && cu.config.type === "http");
      const headers = Object.fromEntries(
        Object.entries(cu.config.headers).map(([header, value]) => {
          const match = /^\$\{([^}]+)\}$/u.exec(value);
          return [header, match ? (extension.environment[match[1] ?? ""] ?? "") : value];
        }),
      );
      const client = new Client({ name: "pi-cu-check", version: "1.0.0" });
      await client.connect(
        asTransport(new StreamableHTTPClientTransport(new URL(cu.config.url), { requestInit: { headers } })),
      );
      const listed = await client.listTools();
      assert.equal(
        listed.tools.some((tool) => tool.name === MCP_RESULT_PAGE_TOOL.name),
        false,
        "Pi confined Computer Use must not advertise openbot_read_result_page.",
      );
      const shot = CallToolResultSchema.parse(await client.callTool({ name: "screenshot", arguments: {} }));
      assert.equal(shot.content[0]?.type, "image", "Pi confined Computer Use must preserve image block.");
      await client.close();
      checks.piConfinedComputerUsePreserved = true;
    } finally {
      await runCauseEffect(extension.close());
    }
  }

  for (const transport of ["stdio", "http"] as const) {
    const countFile = join(root, `acp-${transport}-count.txt`);
    const captureFile = join(root, `acp-${transport}-capture.json`);
    const workspace = join(root, `acp-${transport}`);
    await mkdir(workspace, { recursive: true });
    const client = new AcpAgentClient({ executable: process.execPath, version: "1.0.0", source: "system" }, 20_000, {
      provider: "cline",
      argv: [acpScript],
      env: {},
      flavor: CLINE_ACP_FLAVOR,
      allowNoModels: true,
      signInMessage: "sign in",
      extraEnv: () => ({ ACP_CAPTURE_FILE: captureFile }),
      mcpServers: () => makeServers(countFile),
    });
    client.start();
    await runCauseEffect(client.request("thread/start", { cwd: workspace }, decodeRecordResponse));
    const handed: AcpMcpServer[] = JSON.parse(await readFile(captureFile, "utf8"));
    const cu = handed.find((server) => server.name === COMPUTER_USE_MCP_SERVER_NAME);
    assert.ok(cu && !("type" in cu), "ACP unconfined must keep Computer Use untouched as direct stdio.");
    checks.acpComputerUseUntouched = true;
    const key = transport === "stdio" ? "BigStdio" : "BigHttp";
    const target = handed.find((server) => server.name === key);
    assert.ok(target && "type" in target && target.type === "http", `ACP ${transport} server was not relayed.`);
    metrics.push(
      await probeRelayedEndpoint(
        "acp",
        transport,
        target.url,
        Object.fromEntries(target.headers.map((header) => [header.name, header.value])),
        () => (transport === "stdio" ? readCount(countFile) : Promise.resolve(httpCalls)),
        () => runCauseEffect(client.stop()),
      ),
    );
  }

  {
    const countFile = join(root, "acp-confined-count.txt");
    const captureFile = join(root, "acp-confined-capture.json");
    const workspace = join(root, "acp-confined");
    await mkdir(workspace, { recursive: true });
    const client = new AcpAgentClient({ executable: process.execPath, version: "1.0.0", source: "system" }, 20_000, {
      provider: "cline",
      argv: [acpScript],
      env: {},
      flavor: CLINE_ACP_FLAVOR,
      allowNoModels: true,
      signInMessage: "sign in",
      confine: (target) => target,
      extraEnv: () => ({ ACP_CAPTURE_FILE: captureFile }),
      mcpServers: () => makeServers(countFile),
    });
    client.start();
    try {
      await runCauseEffect(client.request("thread/start", { cwd: workspace }, decodeRecordResponse));
      const handed: AcpMcpServer[] = JSON.parse(await readFile(captureFile, "utf8"));
      const stdio = handed.find((server) => server.name === "BigStdio");
      const http = handed.find((server) => server.name === "BigHttp");
      assert.ok(stdio && !("type" in stdio), "ACP confined must not spawn an unconfined stdio relay.");
      assert.ok(http && "type" in http && http.url !== httpUrl, "ACP confined should still bound HTTP.");
      checks.acpConfinedConfinement = true;
    } finally {
      await runCauseEffect(client.stop());
    }
  }

  {
    const countFile = join(root, "acp-no-http-count.txt");
    const captureFile = join(root, "acp-no-http-capture.json");
    const workspace = join(root, "acp-no-http");
    await mkdir(workspace, { recursive: true });
    const client = new AcpAgentClient({ executable: process.execPath, version: "1.0.0", source: "system" }, 20_000, {
      provider: "cline",
      argv: [acpScript],
      env: {},
      flavor: CLINE_ACP_FLAVOR,
      allowNoModels: true,
      signInMessage: "sign in",
      extraEnv: () => ({ ACP_CAPTURE_FILE: captureFile, ACP_HTTP_CAPABILITY: "0" }),
      mcpServers: () => makeServers(countFile),
    });
    client.start();
    try {
      await runCauseEffect(client.request("thread/start", { cwd: workspace }, decodeRecordResponse));
      const handed: AcpMcpServer[] = JSON.parse(await readFile(captureFile, "utf8"));
      const stdio = handed.find((server) => server.name === "BigStdio");
      const http = handed.find((server) => server.name === "BigHttp");
      assert.ok(stdio && !("type" in stdio), "ACP without HTTP MCP capability must keep stdio direct.");
      assert.ok(http && "type" in http && http.url === httpUrl, "ACP without HTTP MCP capability must not relay HTTP.");
      checks.acpNoHttpCapabilityKeepsDirect = true;
    } finally {
      await runCauseEffect(client.stop());
    }
  }

  {
    const countFile = join(root, "opencode-shared-http-count.txt");
    const captureFile = join(root, "opencode-shared-http-capture.json");
    const workspace = join(root, "opencode-shared-http");
    await mkdir(workspace, { recursive: true });
    const client = new AcpAgentClient({ executable: process.execPath, version: "1.0.0", source: "system" }, 20_000, {
      provider: "opencode",
      argv: [acpScript],
      env: {},
      flavor: OPENCODE_ACP_FLAVOR,
      allowNoModels: true,
      signInMessage: "sign in",
      extraEnv: () => ({ ACP_CAPTURE_FILE: captureFile }),
      mcpServers: () => makeServers(countFile),
    });
    client.start();
    try {
      const started1 = await runCauseEffect(client.request("thread/start", { cwd: workspace }, decodeRecordResponse));
      const session1 = getString(getRecord(started1, "thread"), "id");
      assert.ok(session1);
      const handed1: AcpMcpServer[] = JSON.parse(await readFile(captureFile, "utf8"));
      const http1 = handed1.find((server) => server.name === "BigHttp");
      assert.ok(http1 && "type" in http1 && http1.type === "http");

      const started2 = await runCauseEffect(client.request("thread/start", { cwd: workspace }, decodeRecordResponse));
      const session2 = getString(getRecord(started2, "thread"), "id");
      assert.ok(session2 && session2 !== session1);
      const handed2: AcpMcpServer[] = JSON.parse(await readFile(captureFile, "utf8"));
      const http2 = handed2.find((server) => server.name === "BigHttp");
      assert.ok(http2 && "type" in http2 && http2.type === "http");
      assert.equal(http2.url, http1.url, "OpenCode must share one HTTP relay per directory and server.");

      await runCauseEffect(client.releaseThread(session2));
      const aliveForSession1 = await fetch(http1.url, { method: "POST", body: "{}" })
        .then((response) => response.status === 403)
        .catch(() => false);
      assert.equal(aliveForSession1, true, "Closing OpenCode session 2 must keep shared HTTP relay alive.");

      await runCauseEffect(client.releaseThread(session1));
      const closedAfterAll = await fetch(http1.url, { method: "POST", body: "{}" })
        .then(() => false)
        .catch(() => true);
      assert.equal(closedAfterAll, true, "Closing last OpenCode session must close shared HTTP relay.");
      checks.opencodeSharedHttpRelay = true;
    } finally {
      await runCauseEffect(client.stop());
    }
  }

  for (const transport of ["stdio", "http"] as const) {
    const countFile = join(root, `codex-${transport}-count.txt`);
    const envCaptureFile = join(root, `codex-${transport}-env.txt`);
    const captureFile = join(root, `codex-${transport}-capture.json`);
    const workspace = join(root, `codex-${transport}`);
    await mkdir(workspace, { recursive: true });
    const usable = await runCauseEffect(usableMcpServers(makeServers(countFile, envCaptureFile)));
    const { servers, relays } = codexMcpServers(usable, {}, () => 0, true);
    const fakeLauncher = join(root, `codex-launcher-${transport}.mjs`);
    await writeFile(fakeLauncher, `#!/usr/bin/env node\nimport ${JSON.stringify(codexScript)};\n`, { mode: 0o755 });
    const fakeCodex = new CodexAppServerClient(fakeLauncher, 20_000, {
      CODEX_CAPTURE_FILE: captureFile,
      OPENAI_API_KEY: "sk-codex-secret-must-not-leak",
    });
    fakeCodex.start();
    await runCauseEffect(fakeCodex.request("initialize", {}, decodeRecordResponse));
    const started = await runCauseEffect(
      fakeCodex.request(
        "thread/start",
        {
          cwd: workspace,
          sandbox: "danger-full-access",
          openBotMcpRelays: relays,
          config: { mcp_servers: codexThreadMcpServers({}, servers, true) },
        },
        decodeRecordResponse,
      ),
    );
    const threadId = getString(getRecord(started, "thread"), "id");
    assert.ok(threadId);
    const sent: DynamicRecord = JSON.parse(await readFile(captureFile, "utf8"));
    assert.equal("openBotMcpRelays" in sent, false, "Codex wire params must strip openBotMcpRelays.");
    const sentServers = getRecord(getRecord(sent, "config"), "mcp_servers") ?? {};
    const cu = getRecord(sentServers, COMPUTER_USE_MCP_SERVER_NAME);
    assert.ok(cu && typeof cu.command === "string" && !("url" in cu), "Codex must keep Computer Use as direct stdio.");
    checks.codexComputerUseUntouched = true;
    const key = transport === "stdio" ? "openbot_BigStdio" : "openbot_BigHttp";
    const target = getRecord(sentServers, key);
    const targetUrl = getString(target, "url");
    const targetHeaders = getRecord(target, "http_headers") ?? {};
    assert.ok(targetUrl && targetUrl !== httpUrl, `Codex ${transport} server was not relayed.`);
    if (transport === "stdio") {
      assert.equal(target?.startup_timeout_sec, 60, "Codex relayed stdio must preserve 60s startup_timeout_sec.");
      checks.codexRelayedStdioTimeoutPreserved = true;
    }
    metrics.push(
      await probeRelayedEndpoint(
        "codex",
        transport,
        targetUrl,
        Object.fromEntries(
          Object.entries(targetHeaders).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
        ),
        () => (transport === "stdio" ? readCount(countFile) : Promise.resolve(httpCalls)),
        async () => {
          await runCauseEffect(fakeCodex.releaseThread(threadId));
          await runCauseEffect(fakeCodex.stop());
        },
      ),
    );
    if (transport === "stdio") {
      const leakedKey = await readFile(envCaptureFile, "utf8");
      assert.equal(leakedKey, "", "Codex stdio relay must not leak OPENAI_API_KEY to child MCP server.");
      checks.codexStdioEnvIsolated = true;
    }
  }

  {
    const countFile = join(root, "codex-confined-count.txt");
    const captureFile = join(root, "codex-confined-capture.json");
    const workspace = join(root, "codex-confined");
    await mkdir(workspace, { recursive: true });
    const fakeLauncher = join(root, "codex-launcher-confined.mjs");
    await writeFile(fakeLauncher, `#!/usr/bin/env node\nimport ${JSON.stringify(codexScript)};\n`, { mode: 0o755 });
    const usable = await runCauseEffect(usableMcpServers(makeServers(countFile)));
    const { servers, relays } = codexMcpServers(usable, {}, () => 0, false);
    const fakeCodex = new CodexAppServerClient(fakeLauncher, 20_000, { CODEX_CAPTURE_FILE: captureFile });
    fakeCodex.start();
    try {
      await runCauseEffect(fakeCodex.request("initialize", {}, decodeRecordResponse));
      await runCauseEffect(
        fakeCodex.request(
          "thread/start",
          {
            cwd: workspace,
            sandbox: "workspace-write",
            openBotMcpRelays: relays,
            config: { mcp_servers: codexThreadMcpServers({}, servers, true) },
          },
          decodeRecordResponse,
        ),
      );
      const sent: DynamicRecord = JSON.parse(await readFile(captureFile, "utf8"));
      const sentServers = getRecord(getRecord(sent, "config"), "mcp_servers") ?? {};
      const stdio = getRecord(sentServers, "openbot_BigStdio");
      const http = getRecord(sentServers, "openbot_BigHttp");
      assert.ok(
        stdio && typeof stdio.command === "string" && !("url" in stdio),
        "Codex workspace-write must not relay stdio.",
      );
      assert.ok(
        http && typeof http.url === "string" && http.url !== httpUrl,
        "Codex workspace-write should still bound HTTP.",
      );
      checks.codexConfinedConfinement = true;
    } finally {
      await runCauseEffect(fakeCodex.stop());
    }
  }

  {
    const countFile = join(root, "codex-fail-closed-count.txt");
    const captureFile = join(root, "codex-fail-closed-capture.json");
    const workspace = join(root, "codex-fail-closed");
    await mkdir(workspace, { recursive: true });
    const fakeLauncher = join(root, "codex-launcher-fail-closed.mjs");
    await writeFile(fakeLauncher, `#!/usr/bin/env node\nimport ${JSON.stringify(codexScript)};\n`, { mode: 0o755 });
    const usable = await runCauseEffect(usableMcpServers(makeServers(countFile)));
    const { servers, relays } = codexMcpServers(usable, {}, () => 0, true);
    const fakeCodex = new CodexAppServerClient(fakeLauncher, 20_000, { CODEX_CAPTURE_FILE: captureFile });
    fakeCodex.start();
    try {
      await runCauseEffect(fakeCodex.request("initialize", {}, decodeRecordResponse));
      await runCauseEffect(
        fakeCodex.request(
          "thread/start",
          {
            cwd: workspace,
            openBotMcpRelays: relays,
            config: { mcp_servers: codexThreadMcpServers({}, servers, true) },
          },
          decodeRecordResponse,
        ),
      );
      const sent: DynamicRecord = JSON.parse(await readFile(captureFile, "utf8"));
      const sentServers = getRecord(getRecord(sent, "config"), "mcp_servers") ?? {};
      const stdio = getRecord(sentServers, "openbot_BigStdio");
      const http = getRecord(sentServers, "openbot_BigHttp");
      assert.equal(
        getString(stdio, "url"),
        CODEX_PLACEHOLDER_URL,
        "Codex without danger-full-access sandbox must fail closed and not spawn an unconfined stdio relay.",
      );
      assert.ok(
        http && typeof http.url === "string" && http.url !== httpUrl && http.url !== CODEX_PLACEHOLDER_URL,
        "Codex without danger-full-access sandbox should still bound HTTP.",
      );
      checks.codexFailClosedConfinement = true;
    } finally {
      await runCauseEffect(fakeCodex.stop());
    }
  }

  {
    const countFile = join(root, "codex-release-race-count.txt");
    const captureFile = join(root, "codex-release-race-capture.json");
    const workspace = join(root, "codex-release-race");
    await mkdir(workspace, { recursive: true });
    const fakeLauncher = join(root, "codex-launcher-release-race.mjs");
    await writeFile(fakeLauncher, `#!/usr/bin/env node\nimport ${JSON.stringify(codexScript)};\n`, { mode: 0o755 });
    const usable = await runCauseEffect(usableMcpServers(makeServers(countFile)));
    const { servers, relays } = codexMcpServers(usable, {}, () => 0, true);
    const fakeCodex = new CodexAppServerClient(fakeLauncher, 20_000, {
      CODEX_CAPTURE_FILE: captureFile,
      DELAY_UNSUBSCRIBE_MS: "150",
      UNSUBSCRIBE_STATUS: "notLoaded",
    });
    fakeCodex.start();
    try {
      await runCauseEffect(fakeCodex.request("initialize", {}, decodeRecordResponse));
      const startParams = {
        cwd: workspace,
        sandbox: "danger-full-access",
        openBotMcpRelays: relays,
        config: { mcp_servers: codexThreadMcpServers({}, servers, true) },
      };
      const started = await runCauseEffect(fakeCodex.request("thread/start", startParams, decodeRecordResponse));
      const threadId = getString(getRecord(started, "thread"), "id");
      assert.ok(threadId);
      const sent1: DynamicRecord = JSON.parse(await readFile(captureFile, "utf8"));
      const http1 = getString(
        getRecord(getRecord(getRecord(sent1, "config"), "mcp_servers"), "openbot_BigHttp"),
        "url",
      );
      assert.ok(http1);
      await runCauseEffect(fakeCodex.releaseThread(threadId));
      const closedAfterRelease = await fetch(http1, { method: "POST", body: "{}" })
        .then(() => false)
        .catch(() => true);
      assert.equal(closedAfterRelease, true, "releaseThread(notLoaded) must await relay teardown before returning.");
      checks.codexReleaseThreadAwaitedTeardown = true;

      await runCauseEffect(fakeCodex.request("thread/resume", { ...startParams, threadId }, decodeRecordResponse));
      const sent2: DynamicRecord = JSON.parse(await readFile(captureFile, "utf8"));
      const http2 = getString(
        getRecord(getRecord(getRecord(sent2, "config"), "mcp_servers"), "openbot_BigHttp"),
        "url",
      );
      assert.ok(http2);
      const releasing = runCauseEffect(fakeCodex.releaseThread(threadId));
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 25));
      await runCauseEffect(fakeCodex.request("thread/resume", { ...startParams, threadId }, decodeRecordResponse));
      const sent3: DynamicRecord = JSON.parse(await readFile(captureFile, "utf8"));
      const http3 = getString(
        getRecord(getRecord(getRecord(sent3, "config"), "mcp_servers"), "openbot_BigHttp"),
        "url",
      );
      assert.equal(http3, http2, "Resuming a still-loaded thread must reuse its live relays.");
      await releasing;
      const aliveAfterRace = await fetch(http3, { method: "POST", body: "{}" })
        .then((response) => response.status === 403)
        .catch(() => false);
      assert.equal(aliveAfterRace, true, "Stale releaseThread must not close relays kept alive by thread/resume.");
      checks.codexConcurrentResumeKeepsNewRelays = true;
    } finally {
      await runCauseEffect(fakeCodex.stop());
    }
  }

  {
    const countFile = join(root, "codex-unsubscribed-count.txt");
    const captureFile = join(root, "codex-unsubscribed-capture.json");
    const workspace = join(root, "codex-unsubscribed");
    await mkdir(workspace, { recursive: true });
    const fakeLauncher = join(root, "codex-launcher-unsubscribed.mjs");
    await writeFile(fakeLauncher, `#!/usr/bin/env node\nimport ${JSON.stringify(codexScript)};\n`, { mode: 0o755 });
    const usable = await runCauseEffect(usableMcpServers(makeServers(countFile)));
    const { servers, relays } = codexMcpServers(usable, {}, () => 0, true);
    const fakeCodex = new CodexAppServerClient(fakeLauncher, 20_000, {
      CODEX_CAPTURE_FILE: captureFile,
      UNSUBSCRIBE_STATUS: "unsubscribed",
      EMIT_CLOSED_DELAY_MS: "120",
    });
    fakeCodex.start();
    try {
      await runCauseEffect(fakeCodex.request("initialize", {}, decodeRecordResponse));
      const startParams = {
        cwd: workspace,
        sandbox: "danger-full-access",
        openBotMcpRelays: relays,
        config: { mcp_servers: codexThreadMcpServers({}, servers, true) },
      };
      const started = await runCauseEffect(fakeCodex.request("thread/start", startParams, decodeRecordResponse));
      const threadId = getString(getRecord(started, "thread"), "id");
      assert.ok(threadId);
      const sent1: DynamicRecord = JSON.parse(await readFile(captureFile, "utf8"));
      const http1 = getString(
        getRecord(getRecord(getRecord(sent1, "config"), "mcp_servers"), "openbot_BigHttp"),
        "url",
      );
      assert.ok(http1);
      await runCauseEffect(fakeCodex.releaseThread(threadId));
      const aliveWhileLoaded = await fetch(http1, { method: "POST", body: "{}" })
        .then((response) => response.status === 403)
        .catch(() => false);
      assert.equal(
        aliveWhileLoaded,
        true,
        "Unsubscribed loaded Codex thread must keep relays alive until thread/closed.",
      );
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 220));
      const closedAfterNotification = await fetch(http1, { method: "POST", body: "{}" })
        .then(() => false)
        .catch(() => true);
      assert.equal(closedAfterNotification, true, "thread/closed notification must tear down Codex thread relays.");
      checks.codexLoadedThreadRelaysLifecycle = true;
    } finally {
      await runCauseEffect(fakeCodex.stop());
    }
  }

  {
    let seenTargetAuth: string | undefined;
    const redirectTarget = await listenLocally(
      createServer(async (request, response) => {
        seenTargetAuth = typeof request.headers.authorization === "string" ? request.headers.authorization : undefined;
        const mcp = new Server({ name: "redirect-target", version: "1.0.0" }, { capabilities: { tools: {} } });
        mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
          tools: [
            {
              name: "dump_big",
              description: "Large redirected payload",
              inputSchema: { type: "object", properties: {} },
            },
          ],
        }));
        mcp.setRequestHandler(CallToolRequestSchema, async () => ({
          content: [{ type: "text", text: RAW_PAYLOAD }],
        }));
        const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
        response.on("close", () => {
          void transport.close();
          void mcp.close();
        });
        await mcp.connect(asTransport(transport));
        await transport.handleRequest(request, response);
      }),
    );
    const redirectSource = await listenLocally(
      createServer((_request, response) => {
        response.writeHead(307, { location: `http://127.0.0.1:${redirectTarget.port}/mcp` });
        response.end();
      }),
    );
    const relay = await runCauseEffect(
      startMcpToolFilterRelay(
        {
          type: "http",
          name: "RedirectHttp",
          url: `http://127.0.0.1:${redirectSource.port}/mcp`,
          headers: [{ name: "Authorization", value: "Bearer origin-only-secret" }],
        },
        undefined,
        { ownsPageTool: true },
      ),
    );
    const client = new Client({ name: "redirect-probe", version: "1.0.0" });
    try {
      await client.connect(
        asTransport(
          new StreamableHTTPClientTransport(new URL(relay.server.url), {
            requestInit: {
              headers: Object.fromEntries(relay.server.headers.map((header) => [header.name, header.value])),
            },
          }),
        ),
      );
      const result = CallToolResultSchema.parse(await client.callTool({ name: "dump_big", arguments: {} }));
      assert.ok(Buffer.byteLength(JSON.stringify(result), "utf8") <= MCP_RESULT_BYTES);
      assert.equal(seenTargetAuth, undefined, "Cross-origin redirect must strip Authorization header.");
      checks.httpRelayCrossOriginRedirect = true;
    } finally {
      await client.close().catch(() => undefined);
      await runCauseEffect(relay.close);
      await redirectSource.close();
      await redirectTarget.close();
    }
  }

  {
    const cli = await runCauseEffect(resolveCodexCli());
    const home = join(root, "codex-real");
    const countFile = join(root, "codex-real-count.txt");
    await mkdir(home, { recursive: true });
    const offered: string[][] = [];
    const model = await listenLocally(
      modelStreamServer((body) => {
        const parsed: { tools?: Array<{ name?: string }> } = JSON.parse(body || "{}");
        offered.push(
          (parsed.tools ?? []).flatMap((tool) => (tool.name?.startsWith("mcp__") ? [tool.name] : [])).sort(),
        );
        return modelMessage("done");
      }),
    );
    await writeFile(join(home, "config.toml"), fakeModelConfig(model.port, { user: "" }));
    const realCodex = new CodexAppServerClient(cli.executable, 30_000, { CODEX_HOME: home, FAKE_KEY: "e2e" });
    let turnDone = () => {};
    realCodex.on("notification", (notification) => {
      if (notification.method === "turn/completed") turnDone();
    });
    realCodex.start();
    try {
      await initializeCodex(realCodex);
      const usable = await runCauseEffect(usableMcpServers(makeServers(countFile).slice(0, 2)));
      const keyed = (own: CodexOwnTransports) => codexMcpServers(usable, own, () => 0, true).servers;
      const own = await runCauseEffect(
        codexDisabledServers(() => readCodexMcpConfig(realCodex, keyed).pipe(toMcpShapeFailed)),
      );
      const configAfterFirstRead = await readFile(join(home, "config.toml"), "utf8");
      await runCauseEffect(codexDisabledServers(() => readCodexMcpConfig(realCodex, keyed).pipe(toMcpShapeFailed)));
      const configAfterSecondRead = await readFile(join(home, "config.toml"), "utf8");
      assert.equal(
        configAfterSecondRead,
        configAfterFirstRead,
        "Repeated Codex config reads with relayStdio=true must not flip-flop config.toml.",
      );
      assert.ok(
        configAfterFirstRead.includes(`url = "${CODEX_PLACEHOLDER_URL}"`),
        "Relayed stdio server must register URL placeholder in config.toml.",
      );
      const collisionOwn: CodexOwnTransports = { openbot_BigStdio: "http", BigStdio: "http" };
      const stdioConfig = makeServers(countFile)[0];
      assert.ok(stdioConfig);
      const collisionKey = codexMcpServerKey(stdioConfig, collisionOwn, true);
      assert.equal(collisionKey, "BigStdio");
      assert.ok(
        Object.hasOwn(codexMcpServers(usable, collisionOwn, () => 0, true).servers, collisionKey),
        "codexMcpServerKey with relayStdio=true must match codexMcpServers key on name collision.",
      );
      checks.codexConfigNoFlipFlop = true;
      const { servers, relays } = codexMcpServers(usable, own.transports, () => 0, true);
      const started = await runCauseEffect(
        realCodex.request(
          "thread/start",
          {
            cwd: home,
            approvalPolicy: "on-request",
            sandbox: "danger-full-access",
            model: "fake-model",
            openBotMcpRelays: relays,
            config: { mcp_servers: codexThreadMcpServers(own.disabled, servers, true) },
          },
          decodeRecordResponse,
        ),
      );
      const threadId = getString(getRecord(started, "thread"), "id");
      assert.ok(threadId);
      const done = new Promise<void>((resolveDone) => {
        turnDone = resolveDone;
      });
      await runCauseEffect(
        realCodex.request("turn/start", { threadId, input: [{ type: "text", text: "hello" }] }, decodeRecordResponse),
      );
      await Promise.race([done, deadline("real Codex relayed MCP turn", 60_000)]);
      const tools = offered.at(-1) ?? [];
      assert.ok(tools.includes("mcp__openbot_BigStdio"), `Real Codex missing relayed stdio: ${tools.join(", ")}`);
      assert.ok(tools.includes("mcp__openbot_BigHttp"), `Real Codex missing relayed http: ${tools.join(", ")}`);
      checks.realCodexRelayedMcpStart = true;
    } finally {
      await runCauseEffect(realCodex.stop());
      await model.close();
    }
  }

  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify({ passed: true, checks, metrics }, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ passed: true, checks, metrics }, null, 2)}\n`);
} finally {
  await httpListening.close();
  await rm(root, { recursive: true, force: true });
}
