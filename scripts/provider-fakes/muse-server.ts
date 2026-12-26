import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EXPECTED_SCHEMA_FINGERPRINT } from "@muse-code/sdk";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import type { AgentClient } from "../../src/backend/agent-client";
import { MuseAgentClient } from "../../src/backend/muse-client";

export const museServerSource = (name: string, setup: string, turn: string) => `#!${process.execPath}
const readline = require("node:readline");
const send = (entry) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...entry }) + "\\n");
${setup}
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  const p = message.params || {};
  const result = (value) => send({ id: message.id, result: value });
  if (message.method === "initialize") {
    return result({ experimentalApi: false, grantedCapabilities: ["sessionMcp"],
      museHome: process.env.HOME, platformFamily: "unix", platformOs: process.platform,
      schema: { version: 1, fingerprint: process.env.FIXTURE_FINGERPRINT },
      serverInfo: { name: ${JSON.stringify(name)}, version: "1" },
      sessionDurability: "durable", userAgent: "local-e2e" });
  }
  if (message.method === "initialized") return;
  if (message.method === "session/start" || message.method === "session/resume") {
    return result({ session: { sessionId: p.sessionId } });
  }
  if (message.method === "session/read") {
    return result({ session: { sessionId: p.sessionId },
      history: { mode: "inline", items: [], snapshot: null }, pendingRequests: [], viewCursor: "1" });
  }
  if (message.method !== "turn/start") {
    return send({ id: message.id, error: { code: -32601, message: "unexpected " + message.method } });
  }
  const turnId = p.commandId;
  const sessionId = p.sessionId;
  result({ commandId: turnId, status: "accepted", turnId });
${turn}
  send({ method: "turn/completed", params: { sessionId, turnId, terminal: "completed" } });
});
`;

export async function startMuseClient(
  root: string,
  source: string,
  clients: AgentClient[],
  options: { apiKey: string | null; mcpServers?: () => McpServerConfig[] },
): Promise<{ client: MuseAgentClient; workspace: string }> {
  const executable = join(root, "fixture.cjs");
  const workspace = join(root, "workspace");
  const home = join(root, "home");
  await mkdir(workspace, { recursive: true });
  await mkdir(home, { recursive: true });
  await writeFile(executable, source);
  await chmod(executable, 0o700);
  const client = new MuseAgentClient(
    { executable, version: "fixture" },
    {
      ...options,
      apiKey: () => options.apiKey,
      requestTimeoutMs: 8_000,
      env: { HOME: home, TMPDIR: root, FIXTURE_FINGERPRINT: EXPECTED_SCHEMA_FINGERPRINT },
    },
  );
  clients.push(client);
  client.start();
  return { client, workspace };
}
