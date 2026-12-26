import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Effect } from "effect";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { type DynamicToolNamespace, LocalMcpBridge } from "../src/backend/local-mcp-bridge";
import type { PendingServerRequests } from "../src/backend/pending-server-requests";
import { type DynamicToolResult, isRecord, type RequestId } from "../src/backend/protocol";
import { asTransport } from "./mcp-e2e-support";

export class BridgedAgentClient extends CodexAppServerClient {
  constructor(readonly requests: { resolve(id: RequestId, result: unknown): void }) {
    super("/nonexistent/agent");
  }
  override get running(): boolean {
    return true;
  }
  override respond(id: RequestId, result: unknown): void {
    this.requests.resolve(id, result);
  }
}

function isDynamicToolResult(value: unknown): value is DynamicToolResult {
  return isRecord(value) && typeof value.success === "boolean" && Array.isArray(value.contentItems);
}

export async function openBridgeSession(
  requests: PendingServerRequests,
  threadId: string,
  namespace: DynamicToolNamespace,
  turnId: () => string,
) {
  const bridge = new LocalMcpBridge();
  const session = await runCauseEffect(
    bridge.createSession(threadId, [namespace], turnId, (call, signal, detachAfterMs) =>
      requests
        .call("item/tool/call", call, signal, detachAfterMs)
        .pipe(
          Effect.flatMap((result) =>
            isDynamicToolResult(result) ? Effect.succeed(result) : Effect.die(new Error("invalid dynamic tool result")),
          ),
        ),
    ),
  );
  return {
    async connect(name: string): Promise<Client> {
      const server = session.servers[0];
      const token = server?.headers.find((header) => header.name === "Authorization")?.value;
      assert.ok(server && token);
      const client = new Client({ name, version: "1.0.0" });
      await client.connect(
        asTransport(
          new StreamableHTTPClientTransport(new URL(server.url), {
            requestInit: { headers: { Authorization: token } },
          }),
        ),
      );
      return client;
    },
    async close(): Promise<void> {
      session.close();
      await runCauseEffect(bridge.close()).catch(() => undefined);
    },
  };
}
