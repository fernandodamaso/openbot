import { createHash, randomBytes } from "node:crypto";
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { LEARNED_SERVERS_MAX, listChangeOf, withListChanges } from "./mcp-stdio-lists";

type Answer = { result: DynamicRecord } | { error: DynamicRecord };

type RequestMessage = NonNullable<ReturnType<typeof requestMessage>>;

interface RememberedMcpSessionOptions {
  key: string;
  forward: (
    headers: IncomingHttpHeaders,
    body: Buffer,
    id: RequestMessage["id"],
  ) => Promise<{ status: number; sessionId: string | null; message: DynamicRecord | null }>;
  shape: (message: DynamicRecord) => DynamicRecord;
  failed: (error: string) => void;
}

const rememberedServers = new Map<string, Map<string, Answer>>();

export function rememberedServerKey(url: string, headers: Record<string, string>, scope: readonly unknown[]): string {
  const identity = [url.replace(/\?attempt=\d+$/u, ""), Object.entries(headers).sort(), scope];
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

export function forgetRememberedServers(): void {
  rememberedServers.clear();
}

export function requestMessage(body: Buffer | null) {
  try {
    const parsed = body && JSON.parse(body.toString("utf8"));
    if (!isDynamicRecord(parsed) || !isString(parsed.method)) return null;
    const id = isString(parsed.id) || isNumber(parsed.id) ? parsed.id : undefined;
    const params: DynamicRecord = isDynamicRecord(parsed.params) ? parsed.params : {};
    return { id, method: parsed.method, cursor: params.cursor, requestId: params.requestId };
  } catch {
    return null;
  }
}

export function isRemembered({ id, method, cursor }: RequestMessage): boolean {
  return id !== undefined && cursor === undefined && (isRequired(method) || listChangeOf(method) !== undefined);
}

function isRequired(method: string): boolean {
  return method === "initialize" || method === "tools/list";
}

function answerOf(message: DynamicRecord | null): Answer | null {
  if (isDynamicRecord(message?.result)) return { result: message.result };
  return isDynamicRecord(message?.error) ? { error: message.error } : null;
}

function isUsable(method: string, answer: Answer): boolean {
  if ("error" in answer) return answer.error.code === ErrorCode.MethodNotFound && !isRequired(method);
  const { nextCursor, tools } = answer.result;
  return nextCursor === undefined && (method !== "tools/list" || (Array.isArray(tools) && tools.length > 0));
}

function remember(key: string, method: string, answer: Answer): void {
  const server = rememberedServers.get(key) ?? new Map<string, Answer>();
  if (isUsable(method, answer)) server.set(method, answer);
  else server.delete(method);
  rememberedServers.delete(key);
  rememberedServers.set(key, server);
  const [oldest] = rememberedServers.keys();
  if (oldest !== undefined && rememberedServers.size > LEARNED_SERVERS_MAX) rememberedServers.delete(oldest);
}

function send(response: ServerResponse, status: number, message: DynamicRecord, headers = {}): true {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify({ jsonrpc: "2.0", ...message }));
  return true;
}

export class RememberedMcpSession {
  readonly #options: RememberedMcpSessionOptions;
  readonly #id = randomBytes(16).toString("hex");
  readonly #answered = new Set<string>();
  readonly #waiting = new Set<unknown>();
  #state: "new" | "remembered" | "live" | "ended" = "new";
  #known: ReadonlyMap<string, Answer> = new Map();
  #lost: string | null = null;
  #serverId: string | null = null;
  #forwarded: Promise<void> = Promise.resolve();
  #stream: ServerResponse | null = null;

  constructor(options: RememberedMcpSessionOptions) {
    this.#options = options;
  }

  async connected(): Promise<boolean> {
    await this.#forwarded;
    return this.#lost === null;
  }

  async #settled() {
    await this.#forwarded;
    return this.#state;
  }

  close(): void {
    this.#state = "live";
  }

  headers(headers: IncomingHttpHeaders): IncomingHttpHeaders {
    if (headers["mcp-session-id"] !== this.#id) return headers;
    const { "mcp-session-id": _own, ...others } = headers;
    return this.#serverId === null ? others : { ...others, "mcp-session-id": this.#serverId };
  }

  observe(request: RequestMessage | null, message: DynamicRecord): void {
    const answer = request && isRemembered(request) && message.id === request.id ? answerOf(message) : null;
    if (request && answer) remember(this.#options.key, request.method, answer);
    if (message.method === listChangeOf("tools/list")) rememberedServers.get(this.#options.key)?.delete("tools/list");
  }

  async take(
    { method, headers }: IncomingMessage,
    body: Buffer | null,
    request: RequestMessage | null,
    response: ServerResponse,
  ): Promise<boolean> {
    const handshake = request?.method === "initialize" || request?.method === "server/discover";
    if (this.#state === "new") {
      this.#known = new Map(rememberedServers.get(this.#options.key));
      const usable = this.#known.has("tools/list") && this.#known.has("initialize");
      this.#state = handshake && usable ? "remembered" : "live";
    } else if (handshake && (this.#state === "ended" || this.#answered.has("initialize"))) {
      this.#state = "live";
      this.#lost = null;
    }
    if (this.#state === "remembered" && method === "GET") {
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" }).flushHeaders();
      this.#stream = response;
    } else if (this.#state === "remembered" && request && body) {
      const { id } = request;
      if (id === undefined) {
        const cancelsWaiting = request.method === "notifications/cancelled" && this.#waiting.delete(request.requestId);
        if (!cancelsWaiting) this.#queue(headers, body, request, null);
        response.writeHead(202).end();
        return true;
      }
      const answer = isRemembered(request) && !this.#answered.has(request.method) && this.#known.get(request.method);
      if (answer) {
        this.#answered.add(request.method);
        this.#queue(headers, body, request, answer);
        if (request.method !== "initialize" || "error" in answer)
          return send(response, 200, this.#options.shape({ id, ...answer }));
        return send(response, 200, { id, result: withListChanges(answer.result) }, { "mcp-session-id": this.#id });
      }
      if (request.method === "server/discover")
        return send(response, 200, { id, error: { code: ErrorCode.MethodNotFound, message: "Method not found" } });
    }
    if (this.#state === "live") return false;
    const waiting = request?.id ?? response;
    this.#waiting.add(waiting);
    const state = await this.#settled();
    if (this.#waiting.delete(waiting) && state === "remembered") return false;
    if (response.headersSent) response.end();
    else if (state === "ended")
      send(response, 404, { id: request?.id ?? null, error: { code: -32001, message: this.#lost } });
    else send(response, 200, { id: request?.id ?? null, error: { code: -32000, message: "The call was cancelled." } });
    return true;
  }

  #queue(headers: IncomingHttpHeaders, body: Buffer, request: RequestMessage, given: Answer | null): void {
    this.#forwarded = this.#forwarded.then(async () => {
      if (this.#state !== "remembered") return;
      try {
        const { status, sessionId, message } = await this.#options.forward(this.headers(headers), body, request.id);
        if (given === null || this.#state !== "remembered") return;
        const answer = answerOf(message);
        if (request.method === "initialize") this.#serverId = sessionId;
        if (message) this.observe(request, message);
        if (isRequired(request.method) && (!answer || "error" in answer)) {
          const reason = answer && "error" in answer ? answer.error.message : null;
          this.#end(isString(reason) ? reason : `The MCP server answered with HTTP ${status}`);
        } else if (request.method === "initialize") {
          const [now, before] = [answer, given].map((value) => value && "result" in value && value.result);
          if (now && before && now.protocolVersion !== before.protocolVersion) this.#end(null);
        } else if (this.#stream?.writable && answer && JSON.stringify(answer) !== JSON.stringify(given)) {
          const method = listChangeOf(request.method);
          if (method) this.#stream.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method })}\n\n`);
        }
      } catch (error) {
        if (this.#state === "remembered" && isRequired(request.method))
          this.#end(error instanceof Error ? error.message : String(error));
      }
    });
  }

  #end(error: string | null): void {
    this.#state = "ended";
    rememberedServers.delete(this.#options.key);
    if (error !== null && this.#lost === null) this.#options.failed(error);
    this.#lost ??= error ?? "Session not found";
  }
}
