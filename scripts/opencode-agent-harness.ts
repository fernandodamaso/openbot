import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";
import type { AgentClient } from "../src/backend/agent-client";
import { type AgentCliInfo, resolveOpencodeCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { CustomProviderConfig } from "../src/backend/opencode-config";
import { getArray, getRecord, getString, isRecord } from "../src/backend/protocol";
import { type ProviderClientContext, requireProviderDriver } from "../src/backend/provider-drivers";
import { freePort } from "./free-port";
import { stopClients } from "./provider-fakes/host";

const NL = "\n";
const run = promisify(execFile);
const ENDPOINT = "spark";
const MODEL = "agent-model";
export const OPENCODE_MODEL = `${ENDPOINT}/${MODEL}`;

export interface ModelRequest {
  body: unknown;
  roles: string[];
  system: string;
  tools: string[];
  lastUser: string;
  toolResults: number;
}

export type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };

export type ModelAnswer = { text: string } | { tool: string; arguments: { readonly [key: string]: Json } };

export type ModelScript = (request: ModelRequest) => ModelAnswer | Promise<ModelAnswer>;

export interface OpenCodeHarness {
  readonly root: string;
  readonly workspace: string;
  readonly cli: AgentCliInfo;
  readonly requests: ModelRequest[];
  readonly modelUrl: string;
  script: ModelScript;
  writeGlobalConfig(config: { readonly [key: string]: Json }): Promise<void>;
  createClient(options?: Pick<Partial<ProviderClientContext>, "mcpServers" | "openCodeHost">): AgentClient;
  createProfileClient(): AgentClient;
  stop(): Promise<void>;
}

function messageText(message: unknown): string {
  if (!isRecord(message)) return "";
  const content = message.content;
  if (typeof content === "string") return content;
  return JSON.stringify(content ?? "");
}

function readModelRequest(value: unknown): ModelRequest {
  const messages = getArray(value, "messages");
  const users = messages.filter((message) => getString(message, "role") === "user");
  return {
    body: value,
    roles: messages.map((message) => getString(message, "role") ?? ""),
    system: messages
      .filter((message) => getString(message, "role") === "system")
      .map(messageText)
      .join(NL),
    tools: getArray(value, "tools").map((tool) => (isRecord(tool) ? (getString(tool.function, "name") ?? "") : "")),
    lastUser: messageText(users.at(-1)),
    toolResults: messages.filter((message) => getString(message, "role") === "tool").length,
  };
}

export function sendModelDelta(
  response: ServerResponse,
  delta: { readonly [key: string]: Json },
  finish: string,
): void {
  const chunk = (value: { readonly [key: string]: Json }, reason: string | null) => {
    const choices = [{ index: 0, delta: value, finish_reason: reason }];
    return `data: ${JSON.stringify({ id: "chatcmpl-e2e", object: "chat.completion.chunk", created: 0, model: MODEL, choices })}${NL}${NL}`;
  };
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  response.write(chunk(delta, null));
  response.write(chunk({}, finish));
  response.end(`data: [DONE]${NL}${NL}`);
}

export function modelToolCall(id: string, name: string, input: { readonly [key: string]: Json }) {
  return {
    role: "assistant",
    tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: JSON.stringify(input) } }],
  };
}

export async function readJsonBody(request: IncomingMessage): Promise<Json> {
  const body = await text(request);
  return body ? JSON.parse(body) : null;
}

export async function isolateOpenCodeHome(root: string): Promise<void> {
  for (const [variable, folder] of [
    ["HOME", "home"],
    ["XDG_CONFIG_HOME", "config"],
    ["XDG_DATA_HOME", "data"],
    ["XDG_STATE_HOME", "state"],
    ["XDG_CACHE_HOME", "cache"],
  ] as const) {
    process.env[variable] = join(root, folder);
    await mkdir(join(root, folder), { recursive: true });
  }
}

export const sparkEndpoint = (baseUrl: string): CustomProviderConfig => ({
  id: ENDPOINT,
  name: "Spark",
  baseUrl,
  apiKey: null,
  headers: [],
  models: [{ id: MODEL, name: "Agent model" }],
});

export function createExecuteModel(options: {
  code: () => string;
  onToolResult: (result: string) => void;
  finalText?: (result: string) => string;
}): Server {
  let calls = 0;
  return createServer((request, response) => {
    void (async () => {
      const body = await readJsonBody(request);
      const last = getArray(body, "messages").at(-1);
      const tools = getArray(body, "tools").flatMap((tool) => getString(getRecord(tool, "function"), "name") ?? []);
      if (getString(last, "role") === "tool") {
        const result = messageText(last);
        options.onToolResult(result);
        sendModelDelta(response, { role: "assistant", content: options.finalText?.(result) ?? "done" }, "stop");
        return;
      }
      if (!tools.includes("execute")) {
        sendModelDelta(response, { role: "assistant", content: "Title" }, "stop");
        return;
      }
      calls += 1;
      sendModelDelta(response, modelToolCall(`call_${calls}`, "execute", { code: options.code() }), "tool_calls");
    })().catch((error: unknown) => {
      response.writeHead(500);
      response.end(String(error));
    });
  });
}

export async function startOpenCodeHarness(name: string): Promise<OpenCodeHarness> {
  const root = await mkdtemp(join(tmpdir(), `openbot-${name}-`));
  const requests: ModelRequest[] = [];
  const clients: AgentClient[] = [];
  let calls = 0;
  let script: ModelScript = () => ({ text: "OK" });
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    void (async () => {
      const modelRequest = readModelRequest(await readJsonBody(request));
      requests.push(modelRequest);
      const answer = await script(modelRequest);
      if ("text" in answer) {
        sendModelDelta(response, { role: "assistant", content: answer.text }, "stop");
        return;
      }
      calls += 1;
      sendModelDelta(response, modelToolCall(`call-${calls}`, answer.tool, answer.arguments), "tool_calls");
    })().catch((error: unknown) => {
      response.writeHead(500);
      response.end(String(error));
    });
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The fake model has no port.");

  await isolateOpenCodeHome(root);
  delete process.env.OPENCODE_CONFIG;
  delete process.env.OPENCODE_CONFIG_DIR;
  await mkdir(join(root, "config", "opencode"), { recursive: true });
  const workspace = join(root, "workspace");
  await mkdir(workspace, { recursive: true });

  const modelUrl = `http://127.0.0.1:${address.port}/v1`;
  const endpoint = sparkEndpoint(modelUrl);
  const cli = await runCauseEffect(resolveOpencodeCli({ bundledExecutable: process.env.OPENCODE_CLI }));
  await run(cli.executable, ["service", "set", "port", String(await freePort())], { env: process.env });
  const context: ProviderClientContext = {
    apiKey: () => null,
    customProviders: () => [endpoint],
    mcpServers: () => [],
    providerStateDirectory: join(root, "provider-state"),
  };

  return {
    root,
    workspace,
    cli,
    requests,
    modelUrl,
    get script() {
      return script;
    },
    set script(next: ModelScript) {
      script = next;
    },
    async writeGlobalConfig(config: { readonly [key: string]: Json }) {
      const value = { $schema: "https://opencode.ai/config.json", ...config };
      await writeFile(join(root, "config", "opencode", "opencode.json"), `${JSON.stringify(value)}${NL}`);
    },
    createClient(options = {}) {
      const client = requireProviderDriver("opencode").createClient(cli, 60_000, { ...context, ...options });
      clients.push(client);
      return client;
    },
    createProfileClient() {
      const { createProfileClient } = requireProviderDriver("opencode");
      if (!createProfileClient) throw new Error("OpenCode has no client for turns without tools.");
      const client = createProfileClient(cli, 60_000, context);
      clients.push(client);
      return client;
    },
    async stop() {
      await stopClients(clients);
      await run(cli.executable, ["service", "stop"], { env: process.env }).catch(() => undefined);
      server.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

export function codeModeCatalog(system: string): { openbot: string[]; opencode: string[]; header: string | null } {
  const names = (namespace: string) => [
    ...new Set(
      [...system.matchAll(new RegExp(`tools\\.${namespace}\\.([a-z_]+)\\(`, "gu"))].map((match) => match[1] ?? ""),
    ),
  ];
  return {
    openbot: names("openbot").sort(),
    opencode: names("opencode").sort(),
    header: system.match(/- openbot \(([^)]*)\)/u)?.[1] ?? null,
  };
}

export function listedSkills(system: string): string[] {
  return [...system.matchAll(/<id>([^<]+)<\/id>/gu)].map((match) => match[1] ?? "").sort();
}
