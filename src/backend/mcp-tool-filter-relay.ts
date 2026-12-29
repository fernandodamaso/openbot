import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { buffer } from "node:stream/consumers";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger, registerSecretValue, toLogValue } from "@openbot/logging";
import { Effect } from "effect";
import { runCauseEffect } from "./effect-boundary";
import { answerRewriter } from "./mcp-approval-filter";
import { McpOperationError, mcpCall } from "./mcp-effects";
import {
  allowedHost,
  authorized,
  copyMcpRequestHeaders,
  forwardedHeaders,
  pipeBody,
  refuse,
  sendToMcpServer,
} from "./mcp-oauth-proxy";
import type { AcpMcpServer, McpToolFilter } from "./mcp-provider-shapes";

type HttpMcpServer = Extract<AcpMcpServer, { type: "http" }>;

const logger = createOpenBotLogger("mcp-tool-filter-relay");

export const startMcpToolFilterRelay = Effect.fn("McpToolFilterRelay.start")(function* (
  target: HttpMcpServer,
  accepts: McpToolFilter["accepts"],
) {
  const bearer = randomBytes(32).toString("base64url");
  registerSecretValue(bearer);

  const answer = Effect.fnUntraced(function* (request: IncomingMessage, response: ServerResponse) {
    if (!allowedHost(request.headers.host, request.socket.localPort ?? 0) || !authorized(request, bearer))
      return refuse(response, 403);
    const method = request.method ?? "";
    if (method !== "POST" && method !== "GET" && method !== "DELETE") return refuse(response, 405);
    const controller = new AbortController();
    response.once("close", () => controller.abort());
    const body = method === "POST" ? yield* mcpCall(() => buffer(request)) : null;
    const headers = new Headers(target.headers.map(({ name, value }): [string, string] => [name, value]));
    copyMcpRequestHeaders(headers, request.headers);
    const upstream = yield* sendToMcpServer(target.url, headers, method, body, controller);
    response.writeHead(upstream.status, forwardedHeaders(upstream));
    response.flushHeaders();
    const stream = upstream.body ?? new Blob().stream();
    const rewriter =
      method === "GET" || asksForTools(body)
        ? answerRewriter(
            upstream.headers.get("content-type"),
            (message) => withAcceptedTools(message, accepts),
            Number.POSITIVE_INFINITY,
          )
        : null;
    yield* mcpCall(() => pipeBody(stream, response, controller.signal, rewriter));
  });

  const server = createServer((request, response) => {
    void runCauseEffect(
      answer(request, response).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (response.destroyed) return;
            logger.warn("An MCP request ended before its answer was complete.", { cause: toLogValue(error.cause) });
            if (response.headersSent) response.destroy();
            else refuse(response, 502);
          }),
        ),
      ),
    );
  });
  yield* mcpCall(
    () =>
      new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      }),
  );
  const address = server.address();
  if (!address || isString(address)) {
    server.close();
    return yield* new McpOperationError({ cause: new Error("The MCP tool filter has no loopback port.") });
  }
  const relayed: HttpMcpServer = {
    type: "http",
    name: target.name,
    url: `http://127.0.0.1:${address.port}/mcp`,
    headers: [{ name: "Authorization", value: `Bearer ${bearer}` }],
  };
  const close = Effect.callback<void>((resume) => {
    server.close(() => resume(Effect.void));
    server.closeAllConnections();
  });
  return { server: relayed, close };
});

function asksForTools(body: Buffer | null): boolean {
  if (!body) return false;
  try {
    return [JSON.parse(body.toString("utf8"))]
      .flat()
      .some((message) => isDynamicRecord(message) && message.method === "tools/list");
  } catch {
    return false;
  }
}

function withAcceptedTools(message: DynamicRecord, accepts: McpToolFilter["accepts"]): DynamicRecord {
  const { result } = message;
  if (!isDynamicRecord(result) || !Array.isArray(result.tools)) return message;
  const tools = result.tools.filter(
    (tool: unknown) => !isDynamicRecord(tool) || !isString(tool.name) || accepts(tool.name, tool.inputSchema, tool),
  );
  return tools.length === result.tools.length ? message : { ...message, result: { ...result, tools } };
}
