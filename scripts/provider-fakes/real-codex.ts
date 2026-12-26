import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import type { CodexAppServerClient } from "../../src/backend/app-server-client";
import { runCauseEffect } from "../../src/backend/effect-boundary";
import { decodeRecordResponse } from "../../src/backend/protocol";

export const fakeModelConfig = (
  port: number,
  options: { model?: string; catalog?: string; user?: string | undefined } = {},
) =>
  [
    `model = "${options.model ?? "fake-model"}"`,
    ...(options.catalog ? [`model_catalog_json = ${JSON.stringify(options.catalog)}`] : []),
    'model_provider = "fake"',
    "[model_providers.fake]",
    'name = "fake"',
    `base_url = "http://127.0.0.1:${port}/v1"`,
    'env_key = "FAKE_KEY"',
    'wire_api = "responses"',
    "",
    options.user ?? "",
  ].join("\n");

export async function initializeCodex(client: CodexAppServerClient, capabilities: DynamicRecord = {}): Promise<void> {
  await runCauseEffect(
    client.request(
      "initialize",
      { clientInfo: { name: "openbot_e2e", title: "OpenBot E2E", version: "0.0.0" }, capabilities },
      decodeRecordResponse,
    ),
  );
  client.notify("initialized");
}

export const PING_MCP_PROGRAM = String.raw`
const fs = require("node:fs");
const readline = require("node:readline");
if (process.argv[2]) fs.writeFileSync(process.argv[2], "started");
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    send({ id: message.id, result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stdio", version: "1" } } });
  } else if (message.method === "tools/list") {
    send({ id: message.id, result: { tools: [{ name: "ping", description: "ping", inputSchema: { type: "object", properties: {} } }] } });
  } else if (message.id !== undefined) {
    send({ id: message.id, result: {} });
  }
});
`;
