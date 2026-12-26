import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { McpGateway } from "../src/backend/agent/mcp-gateway";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { asTransport } from "./mcp-e2e-support";

export function answerGoogleMcp(message: DynamicRecord, call: (name: string) => DynamicRecord): DynamicRecord {
  const id = typeof message.id === "string" || typeof message.id === "number" ? message.id : null;
  const params = isDynamicRecord(message.params) ? message.params : {};
  const answer = (result: DynamicRecord) => ({ jsonrpc: "2.0", id, result });
  if (message.method === "initialize")
    return answer({
      protocolVersion: String(params.protocolVersion),
      capabilities: { tools: {} },
      serverInfo: { name: "fake-gmail", version: "1" },
    });
  if (message.method === "tools/call") return answer(call(String(params.name)));
  return answer(message.method === "tools/list" ? { tools: [] } : {});
}

export async function connectProxiedClient(
  gateway: McpGateway,
  server: McpServerConfig,
  agentId: string | null,
): Promise<Client> {
  const endpoint = await runCauseEffect(gateway.endpoint(server, agentId));
  assert.ok("proxied" in endpoint && endpoint.proxied, "the Google server goes through the sign-in proxy");
  const client = new Client({ name: "provider-e2e", version: "1" }, { capabilities: {} });
  await client.connect(
    asTransport(
      new StreamableHTTPClientTransport(new URL(endpoint.url), {
        requestInit: { headers: { authorization: `Bearer ${endpoint.authorization}` } },
      }),
    ),
  );
  return client;
}
