import type { ServerResponse } from "node:http";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { z } from "zod";
import { GoogleMcpUsage } from "../src/backend/google-mcp-usage";
import {
  type McpOAuthAuthority,
  type McpOAuthRecord,
  type McpOAuthStorage,
  mcpOAuthRecordSchema,
} from "../src/backend/mcp-oauth-provider";

export const mcpServerConfig = (fields: Partial<McpServerConfig>): McpServerConfig => ({
  id: "",
  name: "",
  transport: "http",
  enabled: true,
  command: "",
  args: [],
  env: [],
  envPassthrough: [],
  workingDirectory: "",
  url: "",
  headers: [],
  ...fields,
});

export function json(
  response: ServerResponse,
  status: number,
  value: unknown,
  headers: Record<string, string> = {},
): void {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(value));
}

export const rpcRequest = z.object({ id: z.union([z.number(), z.string()]).optional(), method: z.string() });

export function answerMcp(
  response: ServerResponse,
  request: z.infer<typeof rpcRequest>,
  serverName: string,
  tools: readonly unknown[],
): void {
  if (request.id === undefined) {
    response.writeHead(202).end();
    return;
  }
  const base = { jsonrpc: "2.0", id: request.id };
  if (request.method === "initialize")
    json(response, 200, {
      ...base,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: serverName, version: "1" },
      },
    });
  else if (request.method === "tools/list") json(response, 200, { ...base, result: { tools } });
  else json(response, 200, { ...base, error: { code: -32601, message: "unknown" } });
}

export const memoryOAuthStorage = (records: Map<string, McpOAuthRecord>): McpOAuthStorage => ({
  read: (resource) => records.get(resource) ?? null,
  write: (resource, record) => Effect.sync(() => void records.set(resource, record)),
  clear: (resource) => Effect.sync(() => void records.delete(resource)),
});

export const parsedOAuthStorage = (records: Map<string, McpOAuthRecord>): McpOAuthStorage => ({
  ...memoryOAuthStorage(records),
  write: (resource, record) =>
    Effect.sync(() => void records.set(resource, mcpOAuthRecordSchema.parse(JSON.parse(JSON.stringify(record))))),
});

export const signedInMcpOAuth = (overrides: Partial<McpOAuthAuthority> = {}): McpOAuthAuthority => ({
  googleMcpUsage: new GoogleMcpUsage(),
  googleUsageAccount: (url) => url,
  accessToken: () => Effect.succeed("e2e-access"),
  refreshAccessToken: () => Effect.succeed(null),
  endRefusedSignIn: () => Effect.succeed(false),
  recordScopeRefusal: () => Effect.succeed("sign-in"),
  signIn: () => null,
  cancelSignIn: () => false,
  signInLink: () => null,
  receiveSignInAddress: () => "ended",
  finishSignInAddress: () => Effect.succeed("ended"),
  signedIn: () => true,
  needsSignIn: () => false,
  additionalScopes: () => undefined,
  hasSignIn: () => true,
  asksForSignIn: () => false,
  recordSignInAsked: () => Effect.void,
  signInOffer: () => Effect.succeed("none"),
  signOut: () => Effect.void,
  forget: () => Effect.void,
  dropUnfinishedSignIn: () => Effect.void,
  redirectUrl: "http://127.0.0.1:28417/mcp-auth",
  signInAppRedirectUrl: () => "http://127.0.0.1:28417/mcp-auth",
  signInApp: () => null,
  saveSignInApp: () => Effect.succeed(false),
  removeSignInApp: () => Effect.succeed(false),
  ...overrides,
});

export function redirectFetch(move: (url: URL) => URL | null): () => void {
  const realFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      const moved = move(new URL(input instanceof Request ? input.url : String(input)));
      if (!moved) return realFetch(input, init);
      return realFetch(input instanceof Request ? new Request(moved, input) : moved, init);
    },
    { preconnect: realFetch.preconnect },
  );
  return () => {
    globalThis.fetch = realFetch;
  };
}

export const redirectMcpHost = (hostname: string, target: () => string): (() => void) =>
  redirectFetch((url) => (url.hostname === hostname ? new URL(url.search, target()) : null));

export function asTransport(inner: {
  start(): Promise<void>;
  send: Transport["send"];
  close(): Promise<void>;
  onclose?: (() => void) | undefined;
  onerror?: ((error: Error) => void) | undefined;
  onmessage?: Transport["onmessage"] | undefined;
  setProtocolVersion?: ((version: string) => void) | undefined;
}): Transport {
  const transport: Transport = {
    start: () => {
      inner.onclose = () => transport.onclose?.();
      inner.onerror = (error) => transport.onerror?.(error);
      inner.onmessage = (message, extra) => transport.onmessage?.(message, extra);
      return inner.start();
    },
    send: (message, options) => inner.send(message, options),
    close: () => inner.close(),
    setProtocolVersion: (version) => inner.setProtocolVersion?.(version),
  };
  return transport;
}
