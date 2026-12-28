import type { IncomingMessage, ServerResponse } from "node:http";
import { isString } from "@openbot/contracts/runtime-values";

const EDGE_BYTES = 4 * 1024;
const LEADING_REQUEST_ID =
  /^\s*\{\s*(?:"jsonrpc"\s*:\s*"2\.0"\s*,\s*)?"id"\s*:\s*(-?\d{1,16}|"(?:[^"\\]|\\.){0,256}")/u;
const TRAILING_REQUEST_ID = /,\s*"id"\s*:\s*(-?\d{1,16}|"(?:[^"\\]|\\.){0,256}")\s*\}\s*$/u;

const REQUEST_TOO_LARGE_CODE = -32000;

export class RequestEdges {
  #head = Buffer.alloc(0);
  #tail = Buffer.alloc(0);

  addHead(buffer: Buffer): void {
    if (this.#head.length < EDGE_BYTES)
      this.#head = Buffer.concat([this.#head, buffer.subarray(0, EDGE_BYTES - this.#head.length)]);
  }

  addTail(buffer: Buffer): void {
    this.#tail =
      buffer.length >= EDGE_BYTES
        ? Buffer.from(buffer.subarray(-EDGE_BYTES))
        : Buffer.concat([this.#tail, buffer]).subarray(-EDGE_BYTES);
  }

  requestId(): string | number | undefined {
    const match =
      LEADING_REQUEST_ID.exec(this.#head.toString("utf8")) ?? TRAILING_REQUEST_ID.exec(this.#tail.toString("utf8"));
    if (!match?.[1]) return undefined;
    try {
      const id = JSON.parse(match[1]);
      return isString(id) || typeof id === "number" ? id : undefined;
    } catch {
      return undefined;
    }
  }
}

export function refuseLargeRequest(response: ServerResponse, id: string | number | undefined, message: string): void {
  response.writeHead(id === undefined ? 413 : 200, { "content-type": "application/json" });
  response.end(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code: REQUEST_TOO_LARGE_CODE, message } }));
}

export type McpRequestBody = { body: Buffer } | { tooLargeBytes: number; id: string | number | undefined };

export async function readMcpRequestBody(
  request: IncomingMessage,
  limits: { maxBytes: number; maxDiscardedBytes: number },
): Promise<McpRequestBody> {
  const chunks: Buffer[] = [];
  const edges = new RequestEdges();
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limits.maxDiscardedBytes) break;
    edges.addHead(buffer);
    if (size <= limits.maxBytes) {
      chunks.push(buffer);
      continue;
    }
    chunks.length = 0;
    edges.addTail(buffer);
  }
  return size <= limits.maxBytes ? { body: Buffer.concat(chunks) } : { tooLargeBytes: size, id: edges.requestId() };
}
