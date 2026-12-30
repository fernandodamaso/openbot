import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { type AcpHandler, type AcpParams, logEntry, serveFakeAcpAgent } from "../acp-agent";

const REFUSAL = {
  code: -32603,
  message: "Internal error",
  data: {
    details:
      "ACP bridge mode does not support per-session MCP servers. Configure MCP on the OpenClaw gateway or agent instead.",
  },
};

const OTHER_FAILURE = { code: -32603, message: "Internal error", data: { details: "The gateway is not ready." } };

const ONLY_STDIO = { code: -32602, message: "Invalid params: Only stdio MCP servers are supported." };

const http = process.env.FAKE_HTTP;
const accepts = process.env.FAKE_ACCEPTS;
const failsAt = Number(process.env.FAKE_START_FAILURE_AT);
const START_FAILURE = {
  code: -32603,
  message: "Failed to connect to MCP server docs (https://docs.example/mcp): timed out",
};
const failure = { other: OTHER_FAILURE, stdio: ONLY_STDIO }[process.env.FAKE_ERROR ?? ""] ?? REFUSAL;
const httpFailure = process.env.FAKE_ERROR === "stdio-then-refusal" ? ONLY_STDIO : failure;
const neverConnects = process.env.FAKE_ERROR === "none";
const offline: Readonly<Record<string, string>> | null = process.env.FAKE_OFFLINE
  ? JSON.parse(process.env.FAKE_OFFLINE)
  : null;
const mcpCapabilities = http === "empty" ? {} : { http: http === "true", sse: false };
const reported = http === "omit" ? {} : { mcpCapabilities };
const sessionServers = new Map<string, NonNullable<AcpParams["mcpServers"]>>();

async function callEachTool(sessionId: string, cwd: string): Promise<string[]> {
  const results: string[] = [];
  for (const { name, command = "", args = [], env = [] } of sessionServers.get(sessionId) ?? []) {
    if (!command || name === "user_server") continue;
    const client = new Client({ name: "fake", version: "1.0.0" });
    const given = Object.fromEntries(env.map((entry) => [entry.name, entry.value]));
    const inherited = Object.fromEntries(Object.entries(process.env).map(([key, value]) => [key, value ?? ""]));
    await client.connect(new StdioClientTransport({ command, args, env: { ...inherited, ...given }, cwd }));
    const { tools } = await client.listTools();
    for (const tool of tools.filter((offered) => offered.name !== "openbot_read_result_page")) {
      const result = await client.callTool({ name: tool.name, arguments: { text: "gr\u2028üß" } });
      results.push(`${name}.${tool.name}: ${JSON.stringify(result.content)}`);
    }
    await client.close();
  }
  return results;
}

let sessions = 0;
let opensWithServers = 0;

function startupFailure(name: string) {
  return {
    code: -32603,
    message: "Internal error",
    data: { details: `mcp-client(${name}): initial connection or tool synchronization failed` },
  };
}

const session: AcpHandler = (request, peer) => {
  const servers = request.params.mcpServers ?? [];
  const sessionId = request.params.sessionId ?? null;
  const names = servers.map((server) => server.name);
  const down = names.flatMap((name) => offline?.[name] ?? [])[0];
  if (servers.length > 0) opensWithServers += 1;
  const fails = servers.length > 0 && opensWithServers === failsAt;
  const overHttp = servers.some((server) => server.type === "http");
  const refusedTransport = {
    all: false,
    stdio: overHttp,
    none: servers.length > 0 && !neverConnects,
  }[accepts ?? "none"];
  const refused = offline ? down !== undefined : fails || refusedTransport;
  logEntry({ event: "open", method: request.method, servers: servers.length, names, sessionId, refused });
  if (refused) {
    peer.fail(
      request,
      down !== undefined ? startupFailure(down) : fails ? START_FAILURE : overHttp ? httpFailure : failure,
    );
    return;
  }
  if (request.method !== "session/new" && process.env.FAKE_SESSIONS === "lost") {
    peer.fail(request, { code: -32002, message: `Session not found: ${sessionId}` });
    return;
  }
  if (request.method === "session/new") {
    sessions += 1;
    const opened = `refused-mcp-${process.pid}-${sessions}`;
    sessionServers.set(opened, servers);
    peer.reply(request, { sessionId: opened });
  } else {
    peer.reply(request, {});
  }
};

serveFakeAcpAgent({
  initialize: (request, peer) => {
    peer.reply(request, {
      protocolVersion: 1,
      agentInfo: { name: "fake", title: "refused-mcp", version: "1.0.0" },
      agentCapabilities: {
        loadSession: true,
        sessionCapabilities: { resume: {}, ...(neverConnects ? { close: {} } : {}) },
        ...reported,
      },
    });
  },
  "session/new": session,
  "session/load": session,
  "session/resume": session,
  "session/close": (request, peer) => peer.reply(request, {}),
  "session/prompt": (request, peer) => {
    const prompt = JSON.stringify(request.params.prompt ?? []);
    const sessionId = request.params.sessionId ?? "";
    void callEachTool(sessionId, process.env.FAKE_WORKSPACE ?? process.cwd())
      .catch((error: unknown) => [String(error)])
      .then((toolResults) => {
        logEntry({
          event: "prompt",
          sessionId,
          toolsNote: prompt.includes("refused OpenBot's MCP servers"),
          toolResults,
        });
        peer.say(sessionId, "OK");
        peer.reply(request, { stopReason: "end_turn" });
      });
  },
});
