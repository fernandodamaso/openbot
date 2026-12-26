import { mkdir, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { join } from "node:path";
import type { CustomProviderConfig } from "../src/backend/opencode-config";
import type { ProviderClientContext } from "../src/backend/provider-drivers";
import { listenOnLoopback } from "./electron-fixture";
import { mcpServerConfig } from "./mcp-e2e-support";

export const PING_TOOL = {
  name: "ping_fixture",
  description: "Answers pong.",
  inputSchema: { type: "object", properties: {} },
};

export const stdioMcpSource = (options: { tool: { name: string }; answer: string; delay?: string; setup?: string }) => `
const fs = require("node:fs");
const readline = require("node:readline");
${options.setup ?? ""}
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + String.fromCharCode(10));
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "initialize")
    setTimeout(send, ${options.delay ?? "0"}, { id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stdio", version: "1" } } });
  else if (method === "tools/list") send({ id, result: { tools: [${JSON.stringify(options.tool)}] } });
  else if (method === "tools/call" && params.name === ${JSON.stringify(options.tool.name)}) send({ id, result: { content: [{ type: "text", text: ${JSON.stringify(options.answer)} }] } });
  else send({ id, result: {} });
});
`;

interface ChatDelta {
  role?: "assistant";
  content?: string;
  tool_calls?: Array<{
    index: number;
    id?: string;
    type?: string;
    function: { name?: string; arguments: string };
  }>;
}

export function chatChunk(delta: ChatDelta, finish: string | null): string {
  const value = {
    id: "chatcmpl-e2e",
    object: "chat.completion.chunk",
    created: 0,
    model: "fake-coder",
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
  return `data: ${JSON.stringify(value)}\n\n`;
}

export async function preparePiMcpFixture(options: {
  root: string;
  server: Server;
  models: CustomProviderConfig["models"];
  source: string;
  args?: string[];
}) {
  const { root } = options;
  const port = await listenOnLoopback(options.server);
  const agentDirectory = join(root, "agent");
  const workspace = join(root, "workspace");
  for (const folder of [agentDirectory, workspace]) await mkdir(folder, { recursive: true });
  await writeFile(join(agentDirectory, "settings.json"), "{}\n");
  await writeFile(join(agentDirectory, "auth.json"), "{}");
  process.env.PI_CODING_AGENT_DIR = agentDirectory;
  const script = join(root, "mcp-server.cjs");
  await writeFile(script, options.source);
  const endpoint: CustomProviderConfig = {
    id: "spark-e2e",
    name: "Spark E2E",
    baseUrl: `http://127.0.0.1:${port}/v1`,
    apiKey: "sk-e2e",
    headers: [],
    models: options.models,
    harness: "pi",
  };
  const fixture = mcpServerConfig({
    id: "row-fixture",
    name: "fixture",
    transport: "stdio",
    command: process.execPath,
    args: [script, ...(options.args ?? [])],
  });
  const credentials = {
    apiKey: () => null,
    customProviders: () => [endpoint],
    mcpServers: () => [fixture],
    providerStateDirectory: join(root, "state"),
  } satisfies ProviderClientContext;
  return { agentDirectory, workspace, credentials };
}
