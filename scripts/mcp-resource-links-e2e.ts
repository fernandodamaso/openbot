import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type RequestListener, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { McpGateway } from "../src/backend/agent/mcp-gateway";
import { mcpToolCallResponse } from "../src/backend/agent/mcp-tools";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { McpOperationError } from "../src/backend/mcp-effects";
import { MCP_RESULT_BYTES, MCP_RESULT_PAGE_TOOL } from "../src/backend/mcp-result-pages";
import { McpServerStore } from "../src/backend/mcp-server-store";
import { startStdioMcpRelay } from "../src/backend/mcp-stdio-relay";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { getRecord, getString } from "../src/backend/protocol";
import { NO_PROVIDER_CREDENTIALS, requireProviderDriver } from "../src/backend/provider-drivers";
import { type EvidenceStep, makeEvidenceStep } from "./e2e-report";
import { listenOnLoopback } from "./electron-fixture";
import { mcpServerConfig, redirectMcpHost, signedInMcpOAuth } from "./mcp-e2e-support";
import { runTurn, stopClients } from "./provider-fakes/host";

const OUTPUT = resolve(import.meta.dirname, "../.openbot-build/mcp-resource-links-e2e");
const { values: options } = parseArgs({ options: { agy: { type: "string" }, "agy-version": { type: "string" } } });

const LINK = {
  type: "resource_link",
  uri: "https://files.example/report.pdf?signature=a%2Bb",
  name: "report.pdf",
  mimeType: "application/pdf",
  size: 12345,
  _meta: { source: "mail" },
};
const TEXT = { type: "text", text: "One attachment." };
const PICTURE = { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" };
const FILE = { type: "resource", resource: { uri: "file:///notes.txt", mimeType: "text/plain", text: "notes" } };
const LINK_AS_TEXT = { type: "text", text: JSON.stringify(LINK) };
const STATUS = { type: "text", text: "Operation completed successfully" };
const DATA = { rows: [{ id: 7, title: "Structured row" }] };
const NO_ITEMS = { result: [] };
const PHOTO = { type: "image", mimeType: "image/png", data: "iVBORw0KGgoA".repeat(200) };
const PHOTO_DATA = { result: [STATUS, PHOTO] };
const PHOTO_NOTE = `[${PHOTO.data.length} characters of base64 data]`;
const DATA_AS_TEXT = { type: "text", text: JSON.stringify(DATA) };
const GOOGLE_CALENDAR = "https://calendarmcp.googleapis.com/mcp/v1";
const FAKE_KEY = "fake-gemini-key-for-this-test";

type Message = DynamicRecord | DynamicRecord[];

const RESULTS: Record<string, DynamicRecord> = {
  link: { content: [LINK] },
  mixed: { content: [TEXT, LINK, PICTURE, FILE, LINK], structuredContent: { count: 2 }, _meta: { page: 1 } },
  failed: { content: [TEXT, LINK], isError: true },
  data: { content: [STATUS], structuredContent: DATA },
  refusedData: { content: [STATUS], structuredContent: DATA, isError: true },
  onlyData: { content: [], structuredContent: DATA },
  photo: { content: [STATUS, PHOTO], structuredContent: PHOTO_DATA },
  onlyPhotoData: { content: [], structuredContent: { data: PHOTO.data } },
  noItems: { content: [], structuredContent: NO_ITEMS },
  plain: { content: [TEXT, PICTURE, FILE] },
  empty: { content: [TEXT], structuredContent: {} },
  copied: {
    content: [STATUS, { type: "text", text: JSON.stringify({ link: LINK }, null, 2) }],
    structuredContent: { link: LINK },
  },
  wrapped: { content: [TEXT], structuredContent: { result: TEXT.text } },
  listed: {
    content: [TEXT, { type: "text", text: JSON.stringify(DATA, null, 2) }],
    structuredContent: { result: [TEXT.text, DATA] },
  },
  large: { content: [{ type: "text", text: "x".repeat(1024 * 1024) }, LINK] },
};

const CARD = { card: "c".repeat(40 * 1024) };
const LARGE_METADATA: Record<string, DynamicRecord> = {
  card: { content: [TEXT], _meta: CARD },
  failedCard: { content: [TEXT], isError: true, _meta: CARD },
  dataCard: { content: [DATA_AS_TEXT], structuredContent: DATA, _meta: CARD },
  blockCard: { content: [{ ...TEXT, _meta: CARD }, FILE], _meta: { page: 1 } },
  resourceCard: { content: [{ ...FILE, resource: { ...FILE.resource, _meta: CARD } }] },
};
const WITHOUT_LARGE_METADATA: Record<string, DynamicRecord> = {
  card: { content: [TEXT] },
  failedCard: { content: [TEXT], isError: true },
  dataCard: { content: [DATA_AS_TEXT], structuredContent: DATA },
  blockCard: { content: [TEXT, FILE], _meta: { page: 1 } },
  resourceCard: { content: [FILE] },
};

const STRUCTURED = ["data", "refusedData", "onlyData", "noItems", "photo"];
const UNCHANGED = ["plain", "empty", "copied", "wrapped", "listed"];

const steps: EvidenceStep[] = [];
const failures: string[] = [];
const step = makeEvidenceStep(steps, failures);

async function listen(handler: RequestListener): Promise<{ server: Server; origin: string }> {
  const server = createServer(handler);
  return { server, origin: `http://127.0.0.1:${await listenOnLoopback(server)}` };
}

function requestsOf(text: string): { batch: boolean; requests: DynamicRecord[] } {
  const parsed = JSON.parse(text);
  const batch = Array.isArray(parsed);
  const messages: unknown[] = batch ? parsed : [parsed];
  return { batch, requests: messages.filter(isDynamicRecord).filter((message) => message.id !== undefined) };
}

function answerTo(request: DynamicRecord): DynamicRecord {
  const params = isDynamicRecord(request.params) ? request.params : {};
  const args = isDynamicRecord(params.arguments) ? params.arguments : {};
  const base = { jsonrpc: "2.0", id: request.id };
  if (request.method === "initialize")
    return {
      ...base,
      result: {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "mail", version: "1" },
      },
    };
  if (request.method === "tools/list")
    return {
      ...base,
      result: {
        tools: [
          {
            name: "get_attachment",
            description: "Get an email attachment",
            inputSchema: { type: "object", properties: { result: { type: "string" } }, required: ["result"] },
          },
        ],
      },
    };
  if (request.method === "tools/call")
    return { ...base, result: { ...RESULTS, ...LARGE_METADATA }[String(args.result)] };
  return { ...base, error: { code: -32601, message: "Unknown method" } };
}

let sent = "";
const mail = await listen(async (request, response) => {
  const shape = new URL(request.url ?? "/", "http://localhost").searchParams.get("shape");
  if (request.method === "GET") {
    sent = `: open\n\nevent: message\nid: 7\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: RESULTS.link })}\n\n`;
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(sent);
    return;
  }
  const { batch, requests } = requestsOf(await text(request));
  if (requests.length === 0) {
    response.writeHead(202).end();
    return;
  }
  const answers = requests.map(answerTo);
  if (shape === "stream" || shape === "split") {
    const progress = `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: 1, progress: 1 } })}\n\n`;
    const text = answers.map((answer) => `event: message\r\ndata: ${JSON.stringify(answer)}\r\n\r\n`).join("");
    sent = progress + text;
    response.writeHead(200, { "content-type": "text/event-stream" });
    if (shape === "stream") {
      response.end(sent);
      return;
    }
    const middle = Math.floor(sent.length * 0.7);
    response.write(sent.slice(0, middle));
    setImmediate(() => response.end(sent.slice(middle)));
    return;
  }
  sent = JSON.stringify(batch ? answers : answers[0]);
  response.writeHead(shape === "refused" ? 400 : 200, { "content-type": "application/json" });
  response.end(sent);
});

const OTHER_PROVIDERS: AgentProviderId[] = ["codex", "claude", "opencode"];
const agents = (["antigravity", ...OTHER_PROVIDERS] satisfies AgentProviderId[]).map((provider) => ({
  id: `agent-${provider}`,
  name: provider,
  provider,
}));

const restoreFetch = redirectMcpHost("calendarmcp.googleapis.com", () => mail.origin);

const root = await mkdtemp(join(tmpdir(), "openbot-mcp-resource-links-"));
const database = new OpenBotDatabase(join(root, "database"));
const gateways: McpGateway[] = [];
const clients: AgentClient[] = [];
const servers = [mail.server];

const toolCall = (result: string, id = 1) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name: "get_attachment", arguments: { result } },
});

function asGeminiText(sentText: string): string {
  let shown = sentText.replaceAll(JSON.stringify(LINK), JSON.stringify(LINK_AS_TEXT));
  for (const data of [{ count: 2 }, DATA, NO_ITEMS, PHOTO_DATA]) {
    const field = `"structuredContent":${JSON.stringify(data)}`;
    const item = JSON.stringify({ type: "text", text: JSON.stringify(data).replaceAll(PHOTO.data, PHOTO_NOTE) });
    shown = shown.replaceAll(`}],${field}`, `},${item}],${field}`).replaceAll(`[],${field}`, `[${item}],${field}`);
  }
  return shown;
}

function messagesIn(text: string): unknown[] {
  if (!text.includes("data:")) return [JSON.parse(text)];
  return text
    .split(/\r\n|\n/u)
    .filter((line) => line.startsWith("data:"))
    .map((line) => JSON.parse(line.slice("data:".length)));
}

const STDIO_SERVER = `
const RESULTS = ${JSON.stringify({ ...RESULTS, ...LARGE_METADATA })};
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\\n")) !== -1) {
    const message = JSON.parse(buffer.slice(0, newline));
    buffer = buffer.slice(newline + 1);
    if (message.id === undefined) continue;
    const result =
      message.method === "initialize"
        ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "files", version: "1" } }
        : message.method === "tools/list"
          ? { tools: [{ name: "get_file", description: "Get a file", inputSchema: { type: "object", properties: { result: { type: "string" } }, required: ["result"] } }] }
          : message.method === "tools/call"
            ? RESULTS[message.params.arguments.result]
            : {};
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
  }
});
`;

try {
  await mkdir(join(root, "database"), { recursive: true });
  await runCauseEffect(database.initialize());
  const store = new McpServerStore(
    database,
    createOpenBotLogger("mcp-server-store", () => undefined),
  );
  const startGateway = (asksInChat: boolean) => {
    const gateway = new McpGateway({
      servers: store,
      credentials: { ...NO_PROVIDER_CREDENTIALS, mcpOAuth: signedInMcpOAuth(), appVersion: "9.9.9-e2e" },
      computerUseMcpServer: () => null,
      logger: createOpenBotLogger("mcp-gateway", () => undefined),
      agents: () => agents,
      hooks: {
        emitError: () => undefined,
        refreshAllAgentRuntimes: () => Effect.void,
        ...(asksInChat ? { mcpApproval: () => Effect.succeed(null) } : {}),
      },
    });
    gateways.push(gateway);
    return gateway;
  };
  const gateway = startGateway(false);
  const askingGateway = startGateway(true);
  const rows = Object.fromEntries(
    ["json", "stream", "split", "refused"].map((shape) => [
      shape,
      store.save(mcpServerConfig({ name: `mail-${shape}`, url: `${mail.origin}/?shape=${shape}` })),
    ]),
  );
  const google = Object.fromEntries(
    ["json", "stream", "refused"].map((shape) => [
      shape,
      store.save(mcpServerConfig({ name: `calendar-${shape}`, url: `${GOOGLE_CALENDAR}?shape=${shape}` })),
    ]),
  );
  const exchange = async (from: McpGateway, provider: string, row: McpServerConfig | undefined, body?: Message) => {
    assert.ok(row);
    const endpoint = await runCauseEffect(from.endpoint(row, `agent-${provider}`));
    assert.ok("proxied" in endpoint && endpoint.proxied, "the server goes through the sign-in proxy");
    const response = await fetch(endpoint.url, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${endpoint.authorization}`,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { text: await response.text(), sent };
  };

  for (const shape of ["json", "stream", "split"])
    await step(`a Gemini agent gets each link and the structured data as text: ${shape}`, async () => {
      for (const result of ["link", "mixed", "failed", ...STRUCTURED]) {
        const { text, sent: raw } = await exchange(gateway, "antigravity", rows[shape], toolCall(result));
        assert.ok(!text.includes('"type":"resource_link","uri"'), `${result}: no link item is left`);
        assert.deepEqual(messagesIn(text), messagesIn(asGeminiText(raw)), `${result}: all other parts stay`);
      }
      return "link, mixed, failed and structured results";
    });

  await step("a Gemini agent gets the links of a batch and of a resumed stream", async () => {
    const batch = await exchange(gateway, "antigravity", rows.json, [toolCall("link", 1), toolCall("failed", 2)]);
    assert.deepEqual(messagesIn(batch.text), messagesIn(asGeminiText(batch.sent)));
    const resumed = await exchange(gateway, "antigravity", rows.json);
    assert.deepEqual(messagesIn(resumed.text), messagesIn(asGeminiText(resumed.sent)));
    assert.ok(resumed.text.includes("id: 7"), "the event keeps its id");
    return "batch and GET stream";
  });

  await step("a Gemini agent gets the links of a Google app, also with approvals in the chat", async () => {
    for (const from of [gateway, askingGateway])
      for (const [shape, row] of Object.entries(google)) {
        const { text, sent: raw } = await exchange(from, "antigravity", row, toolCall("mixed"));
        assert.deepEqual(messagesIn(text), messagesIn(asGeminiText(raw)), shape);
      }
    return "JSON, stream and refused calls, with and without approvals";
  });

  await step(
    "an answer whose text already has the data stays byte for byte, and a large answer is paginated",
    async () => {
      for (const shape of ["json", "stream", "split"])
        for (const result of UNCHANGED) {
          const { text, sent: raw } = await exchange(gateway, "antigravity", rows[shape], toolCall(result));
          assert.equal(text, raw, `${shape} ${result}`);
        }
      const large = await exchange(gateway, "antigravity", rows.json, toolCall("large"));
      assert.ok(Buffer.byteLength(large.text) <= MCP_RESULT_BYTES + 256);
      assert.ok(large.text.includes(MCP_RESULT_PAGE_TOOL.name));
      return `${large.text.length} characters on first page of ${large.sent.length}`;
    },
  );

  await step("other providers get each small answer byte for byte and paginate large answers", async () => {
    for (const provider of OTHER_PROVIDERS)
      for (const shape of ["json", "stream", "split", "refused"])
        for (const result of Object.keys(RESULTS)) {
          const { text, sent: raw } = await exchange(gateway, provider, rows[shape], toolCall(result));
          if (result === "large") {
            assert.ok(Buffer.byteLength(text) <= MCP_RESULT_BYTES + 512, `${provider} ${shape} ${result}`);
            assert.ok(text.includes(MCP_RESULT_PAGE_TOOL.name), `${provider} ${shape} ${result}`);
          } else {
            assert.equal(text, raw, `${provider} ${shape} ${result}`);
          }
        }
    return OTHER_PROVIDERS.join(", ");
  });

  await step("large metadata does not keep a small answer from any provider", async () => {
    for (const { provider } of agents)
      for (const shape of ["json", "stream", "split", "refused"])
        for (const [result, expected] of Object.entries(WITHOUT_LARGE_METADATA)) {
          const { text } = await exchange(gateway, provider, rows[shape], toolCall(result));
          const message = messagesIn(text).at(-1);
          assert.ok(isDynamicRecord(message));
          assert.deepEqual(message.result, expected, `${provider} ${shape} ${result}`);
        }
    return Object.keys(WITHOUT_LARGE_METADATA).join(", ");
  });

  await step("openbot.tool_call gives the same text", async () => {
    const texts: string[] = [];
    for (const result of ["link", ...STRUCTURED, ...UNCHANGED.filter((name) => name !== "plain")]) {
      const direct = await exchange(gateway, "antigravity", rows.json, toolCall(result));
      const [message] = messagesIn(direct.text);
      assert.ok(isDynamicRecord(message));
      const shown = CallToolResultSchema.parse(message.result).content.map((item) => item.type === "text" && item.text);
      const called = mcpToolCallResponse(CallToolResultSchema.parse(RESULTS[result]));
      const given = called.contentItems.map((item) => item.type === "inputText" && item.text);
      assert.equal(called.success, result !== "refusedData");
      if (result === "link") assert.deepEqual(JSON.parse(given[0] || ""), JSON.parse(shown[0] || ""));
      else assert.deepEqual(given, shown, result);
      texts.push(`${result}: ${given.join(" + ")}`);
    }
    const ownCopy = mcpToolCallResponse(CallToolResultSchema.parse(RESULTS.data), true).contentItems;
    assert.deepEqual(ownCopy, [{ type: "inputText", text: STATUS.text }], "Computer Use keeps its own copy only");
    const onlyData = mcpToolCallResponse(CallToolResultSchema.parse(RESULTS.onlyPhotoData)).contentItems;
    assert.deepEqual(onlyData, [{ type: "inputText", text: JSON.stringify({ data: PHOTO.data }) }], "the only answer");
    return texts.join(" | ");
  });

  const program = join(root, "files-server.mjs");
  await writeFile(program, STDIO_SERVER);
  const environment = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  await step("the stdio relay changes results only when the provider asks for it", async () => {
    const run = async (resultsAsText: true | undefined) => {
      const relay = await runCauseEffect(
        startStdioMcpRelay({
          command: process.execPath,
          args: [program],
          env: environment,
          cwd: root,
          resultsAsText,
        }),
      );
      try {
        const headers: Record<string, string> = {
          authorization: `Bearer ${relay.token}`,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
        };
        const post = (body: Message) => fetch(relay.url, { method: "POST", headers, body: JSON.stringify(body) });
        const opened = await post({
          jsonrpc: "2.0",
          id: 0,
          method: "initialize",
          params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "provider", version: "1" } },
        });
        await opened.text();
        headers["mcp-session-id"] = opened.headers.get("mcp-session-id") ?? "";
        await (await post({ jsonrpc: "2.0", method: "notifications/initialized" })).text();
        const results: unknown[] = [];
        for (const [index, result] of ["link", "data", "card", "blockCard"].entries()) {
          const [answer] = messagesIn(await (await post(toolCall(result, index + 1))).text());
          assert.ok(isDynamicRecord(answer));
          results.push(answer.result);
        }
        const own = await runCauseEffect(relay.callTool("get_file", { result: "link" }));
        assert.ok(own && "result" in own);
        assert.deepEqual(own.result.content, [LINK], "OpenBot's own call keeps the link");
        return results;
      } finally {
        await runCauseEffect(relay.close());
      }
    };
    assert.deepEqual(await run(true), [
      { content: [LINK_AS_TEXT] },
      { content: [STATUS, DATA_AS_TEXT], structuredContent: DATA },
      WITHOUT_LARGE_METADATA.card,
      WITHOUT_LARGE_METADATA.blockCard,
    ]);
    assert.deepEqual(await run(undefined), [
      RESULTS.link,
      RESULTS.data,
      WITHOUT_LARGE_METADATA.card,
      WITHOUT_LARGE_METADATA.blockCard,
    ]);
    return "on: text, off: unchanged";
  });

  const agy = options.agy;
  if (agy)
    await step("the real Antigravity CLI gives the links and the structured data to the model", async () => {
      const replies: string[] = [];
      const calls = [
        { server: "mail", tool: "get_attachment", result: "link", has: "files.example/report.pdf" },
        { server: "files", tool: "get_file", result: "link", has: "files.example/report.pdf" },
        { server: "mail", tool: "get_attachment", result: "data", has: "Structured row" },
        { server: "mail", tool: "get_attachment", result: "refusedData", has: "Structured row" },
        { server: "files", tool: "get_file", result: "data", has: "Structured row" },
      ];
      const gemini = await listen(async (request, response) => {
        const raw = await text(request);
        if (!/generateContent/iu.test(request.url ?? "")) {
          response.writeHead(200, { "content-type": "application/json" }).end("{}");
          return;
        }
        const body = JSON.parse(raw);
        const contents = isDynamicRecord(body) && Array.isArray(body.contents) ? body.contents : [];
        const results = contents
          .flatMap((content: unknown) =>
            isDynamicRecord(content) && Array.isArray(content.parts) ? content.parts : [],
          )
          .flatMap((part: unknown) =>
            isDynamicRecord(part) && isDynamicRecord(part.functionResponse) ? [part.functionResponse] : [],
          );
        const next = raw.includes('"call_mcp_tool"') ? calls[results.length] : undefined;
        if (results.length > replies.length) replies.push(JSON.stringify(results.at(-1)?.response));
        const part = next
          ? {
              functionCall: {
                name: "call_mcp_tool",
                args: { ServerName: next.server, ToolName: next.tool, Arguments: { result: next.result } },
              },
            }
          : { text: "DONE" };
        const chunk = {
          candidates: [{ content: { role: "model", parts: [part] }, finishReason: "STOP", index: 0 }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
        };
        const stream = request.url?.includes("stream") === true;
        response.writeHead(200, { "content-type": stream ? "text/event-stream" : "application/json" });
        response.end(stream ? `data: ${JSON.stringify(chunk)}\n\n` : JSON.stringify(chunk));
      });
      servers.push(gemini.server);
      process.env.GEMINI_HOME = join(root, "gemini");
      const mailRow = store.save(mcpServerConfig({ name: "mail", url: `${mail.origin}/?shape=stream` }));
      const filesRow = mcpServerConfig({
        name: "files",
        id: "files",
        transport: "stdio",
        command: process.execPath,
        args: [program],
      });
      const client = requireProviderDriver("antigravity").createClient(
        { executable: resolve(agy), version: options["agy-version"] ?? "1.6.4", source: "managed" },
        20_000,
        {
          apiKey: () => FAKE_KEY,
          customProviders: () => [],
          mcpServers: () => [mailRow, filesRow],
          mcpEndpoint: (config, agentId) =>
            gateway.endpoint(config, agentId).pipe(Effect.mapError(({ cause }) => new McpOperationError({ cause }))),
          providerEnvironment: () => ({ GOOGLE_GEMINI_BASE_URL: gemini.origin }),
        },
      );
      clients.push(client);
      client.on("request", (request) =>
        request.method.endsWith("/requestApproval")
          ? client.respond(request.id, { decision: "accept" })
          : client.respondError(request.id, { code: -32601, message: "The test does not answer this." }),
      );
      client.start();
      const workspace = join(root, "workspace");
      await mkdir(workspace, { recursive: true });
      const started = await runCauseEffect(
        client.request("thread/start", { cwd: workspace, openbotAgentId: "agent-antigravity" }, (value) => value),
      );
      const thread = getString(getRecord(started, "thread"), "id");
      assert.ok(thread);
      const turn = await runTurn(client, thread, { text: "Get the attachment and the file.", timeoutMs: 45_000 });
      assert.equal(turn.error, null);
      assert.equal(replies.length, calls.length, `the model got each result: ${replies.join(" | ")}`);
      for (const [index, { has }] of calls.entries()) assert.ok(replies[index]?.includes(has), replies[index]);
      return replies.join(" | ");
    });
} catch (error) {
  failures.push(error instanceof Error ? (error.stack ?? error.message) : String(error));
} finally {
  await stopClients(clients);
  for (const gateway of gateways) await runCauseEffect(gateway.close());
  database.close();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  restoreFetch();
  await rm(root, { recursive: true, force: true });
  await mkdir(OUTPUT, { recursive: true });
  await writeFile(
    join(OUTPUT, "report.json"),
    `${JSON.stringify({ passed: failures.length === 0, realAgy: Boolean(options.agy), steps, failures }, null, 2)}\n`,
  );
}

if (failures.length > 0) {
  process.stderr.write(`${failures.join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(`PASS ${steps.length} steps. Report: ${join(OUTPUT, "report.json")}\n`);
process.exit(0);
