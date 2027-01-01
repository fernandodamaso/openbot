import { randomBytes } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import { buffer } from "node:stream/consumers";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger, registerSecretValue, toLogValue } from "@openbot/logging";
import { Effect } from "effect";
import { runCauseEffect } from "./effect-boundary";
import { McpOperationError, mcpCall } from "./mcp-effects";
import { isRemembered, RememberedMcpSession, requestMessage } from "./mcp-http-lists";
import {
  allowedHost,
  authorized,
  copyMcpRequestHeaders,
  forwardedHeaders,
  pipeBody,
  refuse,
  sendToMcpServer,
} from "./mcp-oauth-proxy";
import { MCP_STDIO_PROBE_TIMEOUT_MS } from "./mcp-probe";
import type { AcpMcpServer, McpToolFilter } from "./mcp-provider-shapes";
import {
  asksForToolCall,
  asksForToolsList,
  boundedAnswerRewriter,
  firstToolsListIds,
  hasFirstToolsListId,
  MAX_CLAUDE_RESULT_FILE_BYTES,
  MAX_PENDING_MCP_RESULT_BYTES,
  McpResultPages,
  pageReadRequest,
  toolCallOverflowTarget,
  withBoundedTools,
} from "./mcp-result-pages";
import { withResultAsText } from "./mcp-result-text";

type HttpMcpServer = Extract<AcpMcpServer, { type: "http" }>;

export interface McpHttpRelayOptions {
  readonly ownsPageTool?: boolean | undefined;
  readonly claudeFiles?: boolean | undefined;
  readonly resultsAsText?: boolean | undefined;
  readonly remembers?: { key: string; failed: (error: string) => void } | undefined;
}

const SIGNED_IN_IDLE_MS = 24 * 60 * 60_000;

const logger = createOpenBotLogger("mcp-tool-filter-relay");

export const startMcpToolFilterRelay = Effect.fn("McpToolFilterRelay.start")(function* (
  target: HttpMcpServer,
  accepts?: McpToolFilter["accepts"],
  options?: McpHttpRelayOptions,
) {
  const bearer = randomBytes(32).toString("base64url");
  registerSecretValue(bearer);
  const pages = new McpResultPages();
  const ownsPageTool = options?.ownsPageTool === true;
  const resultsAsText = options?.resultsAsText === true;
  const claudeFiles = options?.claudeFiles === true;

  const send = (
    requestHeaders: IncomingHttpHeaders,
    method: string,
    body: Buffer<ArrayBuffer> | null,
    controller: AbortController,
    idleMs?: number,
  ) => {
    const headers = new Headers(target.headers.map(({ name, value }): [string, string] => [name, value]));
    copyMcpRequestHeaders(headers, requestHeaders);
    return sendToMcpServer(target.url, headers, method, body, controller, idleMs, ownsPageTool);
  };
  const refreshing = new AbortController();
  const session = options?.remembers
    ? new RememberedMcpSession({
        ...options.remembers,
        shape: (message) => withBoundedTools(accepts ? withAcceptedTools(message, accepts) : message),
        forward: (requestHeaders, body, id) => {
          const controller = new AbortController();
          const signal = AbortSignal.any([refreshing.signal, AbortSignal.timeout(MCP_STDIO_PROBE_TIMEOUT_MS)]);
          signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
          return runCauseEffect(
            send(requestHeaders, "POST", Buffer.from(body), controller).pipe(
              Effect.flatMap((upstream) => mcpCall(() => forwardedAnswer(upstream, id))),
            ),
          );
        },
      })
    : null;

  const answer = Effect.fnUntraced(function* (request: IncomingMessage, response: ServerResponse) {
    if (!allowedHost(request.headers.host, request.socket.localPort ?? 0) || !authorized(request, bearer))
      return refuse(response, 403);
    const method = request.method ?? "";
    if (method !== "POST" && method !== "GET" && method !== "DELETE") return refuse(response, 405);
    const sessionHeader = request.headers["mcp-session-id"];
    const scope = typeof sessionHeader === "string" && sessionHeader.length > 0 ? sessionHeader : "relay";
    if (method === "DELETE") pages.clear(scope);
    const controller = new AbortController();
    response.once("close", () => controller.abort());
    const body = method === "POST" ? yield* mcpCall(() => buffer(request)) : null;
    const asked = session && requestMessage(body);
    const pageRead = method === "POST" ? pageReadRequest(body) : null;
    if (pageRead && (ownsPageTool || pages.hasCursor(pageRead.cursor, scope))) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: pageRead.id, result: pages.read(pageRead.cursor, scope) }));
      return;
    }
    if (session && (yield* mcpCall(() => session.take(request, body, asked, response)))) return;
    const idleMs = ownsPageTool || !session ? undefined : SIGNED_IN_IDLE_MS;
    const upstream = yield* send(
      session?.headers(request.headers) ?? request.headers,
      method,
      body,
      controller,
      idleMs,
    );
    if (!response.headersSent) response.writeHead(upstream.status, forwardedHeaders(upstream));
    else if (!upstream.ok) return yield* mcpCall(async () => upstream.body?.cancel());
    response.flushHeaders();
    const stream = upstream.body ?? new Blob().stream();
    const listsTools = method === "GET" || asksForToolsList(body);
    const firstToolsPages = method === "POST" && listsTools ? firstToolsListIds(body) : null;
    const callsTool = method === "GET" || asksForToolCall(body);
    const rewriter =
      listsTools || callsTool || (asked && isRemembered(asked))
        ? boundedAnswerRewriter(
            upstream.headers.get("content-type"),
            (message) => {
              session?.observe(asked, message);
              const filtered = listsTools
                ? withBoundedTools(
                    accepts ? withAcceptedTools(message, accepts) : message,
                    firstToolsPages !== null && hasFirstToolsListId(message, firstToolsPages),
                  )
                : message;
              if (!callsTool) return filtered;
              const normalized = resultsAsText ? withResultAsText(filtered) : filtered;
              return pages.boundMessage(normalized, scope, true, claudeFiles);
            },
            toolCallOverflowTarget(body),
            claudeFiles ? MAX_CLAUDE_RESULT_FILE_BYTES : MAX_PENDING_MCP_RESULT_BYTES,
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
    session?.close();
    refreshing.abort();
    pages.clearAll();
    server.close(() => resume(Effect.void));
    server.closeAllConnections();
  });
  return { server: relayed, close, connected: () => session?.connected() ?? Promise.resolve(true) };
});

async function forwardedAnswer(upstream: Response, id: string | number | undefined) {
  const found: DynamicRecord[] = [];
  const reader = boundedAnswerRewriter(upstream.headers.get("content-type"), (message) => {
    if (message.id === id) found.push(message);
    return message;
  });
  const decoder = new TextDecoder();
  for await (const chunk of upstream.body ?? []) {
    reader.push(decoder.decode(chunk, { stream: true }));
    if (id === undefined || found.length > 0) break;
  }
  reader.end();
  return { status: upstream.status, sessionId: upstream.headers.get("mcp-session-id"), message: found[0] ?? null };
}

function withAcceptedTools(message: DynamicRecord, accepts: McpToolFilter["accepts"]): DynamicRecord {
  const { result } = message;
  if (!isDynamicRecord(result) || !Array.isArray(result.tools)) return message;
  const tools = result.tools.filter(
    (tool: unknown) => !isDynamicRecord(tool) || !isString(tool.name) || accepts(tool.name, tool.inputSchema, tool),
  );
  return tools.length === result.tools.length ? message : { ...message, result: { ...result, tools } };
}
