import { appendFileSync } from "node:fs";
import type { SessionUpdate } from "@agentclientprotocol/sdk";

export interface AcpParams {
  sessionId?: string;
  cwd?: string;
  mcpServers?: {
    name: string;
    type?: string;
    url?: string;
    headers?: { name: string; value: string }[];
    command?: string;
    args?: string[];
    env?: { name: string; value: string }[];
  }[];
  prompt?: { type: string; text?: string }[];
  configId?: string;
  value?: string;
  type?: string;
  modelId?: string;
  text?: string;
  yolo_mode?: boolean;
  auto_mode?: boolean;
  content?: { type: string; text?: string }[];
}

export interface AcpRequest {
  id: number | string;
  method: string;
  params: AcpParams;
}

export interface AcpError {
  code: number;
  message: string;
  data?: unknown;
}

export interface AcpPeer {
  reply(request: AcpRequest, result: unknown): void;
  fail(request: AcpRequest, error: AcpError): void;
  say(sessionId: string | undefined, text: string): void;
  update(sessionId: string | undefined, update: SessionUpdate): void;
  ask(method: string, params: unknown, id?: string): Promise<unknown>;
  notify(method: string, params: unknown): void;
}

export type AcpHandler = (request: AcpRequest, peer: AcpPeer) => void;

export type LogValue = string | number | boolean | null | undefined | readonly string[];

type OutgoingMessage =
  | { id: AcpRequest["id"]; result: unknown }
  | { id: AcpRequest["id"]; error: AcpError }
  | { id?: string; method: string; params: unknown };

interface IncomingMessage {
  id?: number | string;
  method?: unknown;
  params?: AcpParams;
  result?: unknown;
  error?: unknown;
}

const NL = "\n";

export function logEntry(entry: Readonly<Record<string, LogValue>>): void {
  const path = process.env.FAKE_LOG;
  if (path) appendFileSync(path, `${JSON.stringify(entry)}${NL}`);
}

export function promptText(request: AcpRequest): string {
  return (request.params.prompt ?? [])
    .map((block) => block.text ?? "")
    .join("")
    .replace(/^[\s\S]*<\/openbot-developer-instructions>/u, "")
    .trim();
}

export async function mcpRequest(
  server: NonNullable<AcpParams["mcpServers"]>[number],
  method: string,
  params: unknown,
  id = 1,
): Promise<{ text: string; contentType: string | null }> {
  const response = await fetch(server.url ?? "", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...Object.fromEntries((server.headers ?? []).map(({ name, value }) => [name, value])),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  return { text: await response.text(), contentType: response.headers.get("content-type") };
}

export function toolPage(text: string): { count: number; nextCursor: string | undefined } {
  const answer: { result?: { tools?: readonly object[]; nextCursor?: string } } = JSON.parse(
    text.startsWith("{") ? text : (/^data: (.*)$/mu.exec(text)?.[1] ?? "{}"),
  );
  return { count: answer.result?.tools?.length ?? 0, nextCursor: answer.result?.nextCursor };
}

export function serveFakeAcpAgent(
  handlers: Readonly<Record<string, AcpHandler>>,
  options: {
    onRequest?: (request: AcpRequest) => void;
    onNotification?: (method: string, params: AcpParams) => void;
  } = {},
): void {
  if (process.argv.includes("sessions")) process.exit(0);
  const write = (message: OutgoingMessage) =>
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}${NL}`);
  const asked = new Map<string, (result: unknown) => void>();
  const peer: AcpPeer = {
    reply: (request, result) => write({ id: request.id, result }),
    fail: (request, error) => write({ id: request.id, error }),
    say: (sessionId, text) =>
      peer.update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } }),
    update: (sessionId, update) => write({ method: "session/update", params: { sessionId, update } }),
    ask: (method, params, chosenId) =>
      new Promise((answered) => {
        const id = chosenId ?? `agent-${asked.size + 1}-${Date.now()}`;
        asked.set(id, answered);
        write({ id, method, params });
      }),
    notify: (method, params) => write({ method, params }),
  };
  const handle = (message: IncomingMessage) => {
    if (typeof message.method !== "string") {
      const answered = typeof message.id === "string" ? asked.get(message.id) : undefined;
      if (typeof message.id === "string") asked.delete(message.id);
      answered?.(message.error === undefined ? message.result : { error: message.error });
      return;
    }
    if (message.id === undefined) {
      options.onNotification?.(message.method, message.params ?? {});
      return;
    }
    const request: AcpRequest = { id: message.id, method: message.method, params: message.params ?? {} };
    options.onRequest?.(request);
    const handler = handlers[request.method];
    if (handler) handler(request, peer);
    else peer.reply(request, {});
  };
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    buffer += chunk;
    for (let index = buffer.indexOf(NL); index >= 0; index = buffer.indexOf(NL)) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.trim()) handle(JSON.parse(line));
    }
  });
  setInterval(() => {}, 1000);
}
