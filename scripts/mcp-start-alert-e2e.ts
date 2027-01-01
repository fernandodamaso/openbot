import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  COMPUTER_USE_MCP_SERVER_ID,
  COMPUTER_USE_MCP_SERVER_NAME,
  GITHUB_CONNECTOR_MCP_SERVER_ID,
  GITHUB_CONNECTOR_MCP_SERVER_NAME,
  type McpServerConfig,
} from "@openbot/contracts/ipc";
import { TRANSLATED_LOCALES } from "@openbot/i18n/locale";
import { matchingSourceKeys, sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { userErrorMessage } from "@openbot/user-errors";
import { Effect } from "effect";
import { ComputerUseStartAlerts } from "../src/backend/agent/computer-use-start-alerts";
import { McpGateway } from "../src/backend/agent/mcp-gateway";
import { missingChatToolsNote } from "../src/backend/agent/missing-chat-tools";
import {
  codexMcpFailureKind,
  codexMcpFailureText,
  codexMcpStartReason,
  MCP_PROVIDER_FAILURE_TEXT,
} from "../src/backend/agent/provider-diagnostics";
import type { AgentClient } from "../src/backend/agent-client";
import { ClaudeAgentClient } from "../src/backend/claude-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { callMcpServerTool, inspectMcpServer } from "../src/backend/mcp-probe";
import {
  acpMcpServers,
  codexMcpServers,
  type McpEndpointSource,
  type McpServerDrop,
  NO_MCP_TOOL_RUNTIMES,
  usableMcpServer,
} from "../src/backend/mcp-provider-shapes";
import { MCP_RESULT_PAGE_TOOL } from "../src/backend/mcp-result-pages";
import { McpServerStore } from "../src/backend/mcp-server-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { NO_PROVIDER_CREDENTIALS, requireProviderDriver } from "../src/backend/provider-drivers";
import { claudeUsageQuery, installFakeAgent, runTurn, startThread, stopClients } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mcp-start-alert-e2e");
const FALLBACK = "The agent could not continue. Try again.";
const NOTICE_LIMIT = 300;
const LONGEST_NAME = "N".repeat(INPUT_LIMITS.mcpServerName);

interface Alert {
  code: string;
  text: string;
  shown: string;
  keys: readonly string[];
}

interface ClaudeTools {
  direct: boolean;
  listed: string[];
  called: string;
  drops: McpServerDrop[];
}

const root = await mkdtemp(join(tmpdir(), "openbot-mcp-start-alert-e2e-"));
const report: {
  passed: boolean;
  alerts: Record<string, Alert>;
  toolsLeftOut?: string[];
  noToolListTest?: string | null;
  codexRefusal?: Awaited<ReturnType<typeof codexRefusal>>;
  claudeTools?: Record<string, ClaudeTools>;
  error?: string;
} = {
  passed: false,
  alerts: {},
};
const clients: AgentClient[] = [];
const database = new OpenBotDatabase(join(root, "data"));
let gateway: McpGateway | undefined;

function server(name: string, over: Partial<McpServerConfig> = {}): McpServerConfig {
  return {
    id: name,
    name,
    transport: "stdio",
    enabled: true,
    command: process.execPath,
    args: [],
    env: [],
    envPassthrough: [],
    workingDirectory: "",
    url: "",
    headers: [],
    ...over,
  };
}

const usable = (config: McpServerConfig, endpoint?: McpEndpointSource) =>
  runCauseEffect(usableMcpServer(config, undefined, endpoint));

const startFailure = (name: string, detail: string): McpServerDrop[] => [{ name, reason: "failed_to_start", detail }];

async function dropsOf(name: string): Promise<Record<string, McpServerDrop[]>> {
  const plain = await usable(server(name));
  const inFolder = await usable(server(name, { workingDirectory: root }));
  const refused = await usable(server(name, { transport: "http", url: "http://127.0.0.1:1/mcp", command: "" }), () =>
    Effect.succeed({ error: sourceText("error.backend.mcpOAuthProxyUnavailable") }),
  );
  return {
    mcpServerProgramNotFoundForProvider: codexMcpServers([
      await usable(server(name, { command: "node /home/me/missing/index.js" })),
    ]).dropped,
    mcpServerNameConflictForProvider: codexMcpServers([plain, plain]).dropped,
    mcpServerWorkingDirectoryForProvider: acpMcpServers([inFolder]).dropped,
    mcpServerWorkingDirectoryConfinedForProvider: acpMcpServers([inFolder], [], undefined, "confined").dropped,
    mcpServerOverLimitForProvider: acpMcpServers([plain], [], undefined, "none", 0).dropped,
    mcpServerConnectionForProvider: codexMcpServers([refused]).dropped,
    mcpServerFailedForProvider: startFailure(
      name,
      sourceText("error.backend.mcpServerFailedToStart", { reason: "spawn /home/me/server ENOENT" }),
    ),
    mcpServerToolSchemaUnsupported: startFailure(
      name,
      sourceText("error.backend.mcpToolSchemaRefused", { tool: "search" }),
    ),
    mcpServerTimedOutInProvider: startFailure(
      name,
      sourceText("error.backend.mcpServerStartAbandoned", { provider: "Gemini" }),
    ),
  };
}

const STOPPED_BEFORE_ANSWER = "connection closed: initialize response: connection closed: initialize response";

const REFUSING_SERVER = `
const { existsSync } = require("node:fs");
const bad = !existsSync(process.argv[2] + "/corrected");
const good = existsSync(process.argv[2] + "/good");
const tool = { name: "convert", inputSchema: { type: "object" }, ...(bad ? { icons: [{ src: "a.png", sizes: "48x48" }] } : {}) };
const results = {
  initialize: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "design", version: "1" } },
  "tools/list": { tools: [{ name: "check", inputSchema: { type: "object" }, ...(good ? {} : { outputSchema: [] }) }, tool] },
};
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method } = JSON.parse(line);
  if (id !== undefined) console.log(JSON.stringify({ jsonrpc: "2.0", id, result: results[method] ?? {} }));
});
`;

async function codexRefusal(opened: McpGateway, sent: { text: string }[]) {
  const folder = join(root, "refusing");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "server.cjs"), REFUSING_SERVER);
  const [saved] = (
    await runCauseEffect(
      opened.save({ config: server("Design", { id: "", args: [join(folder, "server.cjs"), folder] }) }),
    )
  ).filter(({ name }) => name === "Design");
  assert.ok(saved);
  const test = () => runCauseEffect(opened.test({ config: saved }));
  const waiting = sourceText(MCP_PROVIDER_FAILURE_TEXT.no_tool_list, { provider: "ChatGPT", name: "Design" });
  const alert = async () => {
    sent.length = 0;
    opened.reportRefusedToolList("Design", waiting);
    while (sent.length === 0) await new Promise((next) => setImmediate(next));
    return sent[0]?.text;
  };
  const beforeAnyStart = await test();
  opened.recordFailedStart(saved, "no_tool_list");
  const temporary = await test();
  opened.recordFailedStart(saved, "refused_list");
  const refused = { alert: await alert(), test: await test() };
  await writeFile(join(folder, "corrected"), "");
  const correctedList = await test();
  await writeFile(join(folder, "good"), "");
  const goodList = await test();
  const goodAlert = await alert();
  opened.recordFailedStart(saved, "refused_answer");
  const lastStart = await test();
  opened.recordCodexStart(saved);
  const started = await test();
  return { waiting, beforeAnyStart, refused, correctedList, goodList, goodAlert, lastStart, started, temporary };
}

async function codexStartReasons(opened: McpGateway) {
  const [saved] = opened.list().filter(({ name }) => name === "Design");
  assert.ok(saved);
  const note = async () => (await runCauseEffect(opened.test({ config: saved }))).providerNote;
  opened.recordFailedStart(saved, "access_refused");
  const refused = await note();
  opened.recordFailedStart(saved, "stopped");
  const stopped = await note();
  opened.recordFailedStart(saved, "timeout");
  const slow = await note();
  opened.recordFailedStart(saved, "address_unusable");
  opened.recordCodexStart(saved);
  return { refused, stopped, slow, started: await note() };
}

async function testWithoutToolList(opened: McpGateway): Promise<string | null> {
  const withoutToolList = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { id, method } = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    if (id === undefined) return void response.writeHead(request.method === "POST" ? 202 : 405).end();
    const result =
      method === "initialize"
        ? {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "design", version: "1" },
          }
        : { isError: true, content: [{ type: "text", text: "No window open" }] };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  await new Promise<void>((ready) => withoutToolList.listen(0, "127.0.0.1", ready));
  const address = withoutToolList.address();
  assert.ok(address && typeof address === "object");
  try {
    const url = `http://127.0.0.1:${address.port}/mcp`;
    return (await runCauseEffect(opened.inspect(server("Design", { transport: "http", url, command: "" })))).error;
  } finally {
    withoutToolList.closeAllConnections();
    withoutToolList.close();
  }
}

async function claudeWithRefusedTool(version: string, rulesFile?: string): Promise<ClaudeTools> {
  const repository = await mkdtemp(join(root, "claude-"));
  const cwd = join(repository, "Agents", "ada");
  await mkdir(join(repository, ".git"));
  await mkdir(join(repository, ".claude"));
  await mkdir(join(cwd, ".claude"), { recursive: true });
  if (rulesFile)
    await writeFile(
      join(repository, rulesFile),
      JSON.stringify({ deniedMcpServers: [{ serverUrl: "http://127.0.0.1:*/*" }] }),
    );
  const key = "e2e-key-31383";
  const app = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    if (request.headers["x-api-key"] !== key) return void response.writeHead(401).end();
    const { id, method } = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    if (id === undefined) return void response.writeHead(request.method === "POST" ? 202 : 405).end();
    const result =
      method === "initialize"
        ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "notes", version: "1" } }
        : method === "tools/list"
          ? {
              tools: [
                { name: "read_note", inputSchema: { type: "object" } },
                { name: "untyped", inputSchema: { properties: {} } },
                { name: "numbered", description: 5, inputSchema: { type: "object" } },
              ],
            }
          : { content: [{ type: "text", text: "note text" }] };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  await new Promise<void>((ready) => app.listen(0, "127.0.0.1", ready));
  const address = app.address();
  assert.ok(address && typeof address === "object");
  const drops: McpServerDrop[] = [];
  let given: { url: string; headers?: Record<string, string> } | undefined;
  const notes = server("Notes", {
    transport: "http",
    url: `http://127.0.0.1:${address.port}/mcp`,
    command: "",
    headers: [{ key: "X-Api-Key", value: key }],
  });
  const stopped = Promise.withResolvers<void>();
  const client = new ClaudeAgentClient(
    { executable: process.execPath, version },
    (params) => {
      const handed = params.options?.mcpServers?.Notes;
      if (handed && "url" in handed) given = handed;
      return {
        ...claudeUsageQuery(() => null)(params),
        async *[Symbol.asyncIterator]() {
          yield { subtype: "init", type: "system" };
          await stopped.promise;
        },
        close: () => stopped.resolve(),
      };
    },
    20_000,
    () => [notes],
    (_provider, dropped) => drops.push(...dropped),
  );
  clients.push(client);
  client.start();
  try {
    await startThread(client, { cwd });
    assert.ok(given, "Claude gets the app.");
    const handed: McpServerConfig = {
      ...notes,
      url: given.url,
      headers: Object.entries(given.headers ?? {}).map(([name, value]) => ({ key: name, value })),
    };
    const { tools } = await runCauseEffect(inspectMcpServer(handed));
    const called = await runCauseEffect(callMcpServerTool(handed, "read_note", {}, NO_MCP_TOOL_RUNTIMES));
    return { direct: given.url === notes.url, listed: tools, called: JSON.stringify(called), drops };
  } finally {
    app.closeAllConnections();
    app.close();
  }
}

async function geminiDrops(failing: McpServerConfig): Promise<McpServerDrop[]> {
  const executable = join(root, failing.name, "bin", "antigravity");
  const workspace = join(root, failing.name, "workspace");
  await mkdir(workspace, { recursive: true });
  await installFakeAgent(executable, "antigravity-mcp-load-failure", {
    FAKE_LOG: join(root, `${failing.name}.jsonl`),
    FAKE_STDOUT_FIRST: "1",
    FAKE_FAILING_SERVER: failing.name,
  });
  const drops: McpServerDrop[] = [];
  const client = requireProviderDriver("antigravity").createClient(
    { executable, version: "1.5.4", source: "managed" },
    20_000,
    {
      apiKey: () => null,
      customProviders: () => [],
      mcpServers: () => [failing],
      reportMcpDrops: (_provider, dropped) => drops.push(...dropped),
    },
  );
  clients.push(client);
  client.start();
  const thread = await startThread(client, { cwd: workspace });
  const turn = await runTurn(client, thread, { text: "Reply with OK only.", timeoutMs: 30_000 });
  assert.equal(turn.reply, "OK", `The turn answers without ${failing.name}.`);
  return drops;
}

try {
  process.env.GEMINI_HOME = join(root, "gemini");
  process.env.CLAUDE_CONFIG_DIR = join(root, "claude-config");
  await runCauseEffect(database.initialize());
  const logger = createOpenBotLogger("mcp-start-alert", () => undefined);
  const store = new McpServerStore(database, logger);
  const sent: { code: string; text: string }[] = [];
  const longName = "W".repeat(INPUT_LIMITS.agentName);
  const longTitle = "T".repeat(INPUT_LIMITS.agentTaskTitle);
  const chatNames: Record<string, { agent: string; thread: string | null }> = {
    main: { agent: "Alpha", thread: null },
    thread: { agent: "Alpha", thread: "401 unauthorized /home/me" },
    longMain: { agent: longName, thread: null },
    longThread: { agent: longName, thread: longTitle },
    channel: { agent: "Beta", thread: "Workshop" },
    sixth: { agent: "Beta", thread: null },
  };
  const computerUseAlerts = new ComputerUseStartAlerts(
    ({ threadId }) => chatNames[threadId] ?? null,
    ({ code, text }) => sent.push({ code, text }),
  );
  const opened = new McpGateway({
    servers: store,
    credentials: NO_PROVIDER_CREDENTIALS,
    computerUseMcpServer: () => null,
    logger,
    hooks: {
      emitError: (code, error) => sent.push({ code, text: String(error) }),
      computerUseNotStarted: (provider, chat) => computerUseAlerts.report(provider, chat),
      refreshAllAgentRuntimes: () => Effect.void,
    },
  });
  gateway = opened;
  const alertOf = (label: string, drops: readonly McpServerDrop[]): Alert => {
    assert.equal(drops.length, 1, `${label} drops one server.`);
    sent.length = 0;
    opened.reportDrops("antigravity", drops);
    assert.equal(sent.length, 1, `${label} shows one alert.`);
    const { code, text } = sent[0] ?? { code: "", text: "" };
    const alert = { code, text, shown: userErrorMessage(text, FALLBACK), keys: matchingSourceKeys(text) };
    report.alerts[label] = alert;
    return alert;
  };

  for (const name of ["Files", LONGEST_NAME]) {
    for (const [key, drops] of Object.entries(await dropsOf(name))) {
      const alert = alertOf(`${key} ${name.length}`, drops);
      assert.equal(alert.code, "mcp_server_not_started");
      assert.deepEqual(alert.keys, [`error.backend.${key}`], "The alert is one catalog text.");
      assert.ok(alert.shown.includes(name), `The alert for ${key} names the app.`);
      assert.doesNotMatch(alert.text, /\/home\/|ENOENT/u, "The alert has no raw cause.");
    }
  }

  for (const [cause, expected] of [
    ["Unexpected response type", "refused_list"],
    ["invalid tools/list result: missing field `tools`", "refused_list"],
    ["tools/list returned a repeated pagination cursor", "refused_list"],
    ["Mcp error: -32603: No window open", "no_tool_list"],
  ]) {
    const kind = codexMcpFailureKind(`MCP client for \`openbot_Design\` failed to start: MCP startup failed: ${cause}`);
    assert.equal(kind, expected, `Codex says "${cause}" when it gets no tool list.`);
  }
  const handshake = "MCP startup failed: handshaking with MCP server failed: ";
  const bothFailed = "discover and legacy initialize both failed";
  const closedApp = 'Some(CallToolResult(CallToolResult { content: [Text(TextContent { text: "App is not open" })] }))';
  for (const [cause, kind] of [
    [
      'no compatible protocol version (client: [ProtocolVersion("2025-06-18")], server: [ProtocolVersion("1.0")])',
      "refused_answer",
    ],
    ["invalid initialize result at serverInfo: missing field `version`", "refused_answer"],
    ["invalid initialize result: invalid type: null, expected struct InitializeResult", "failed"],
    [`expect initialized result, but received: ${closedApp}`, "failed"],
    [`${bothFailed}: ${bothFailed}`, "failed"],
    [STOPPED_BEFORE_ANSWER, "stopped"],
    ["JSON-RPC error: -32000: App is not open: JSON-RPC error: -32000: App is not open", "failed"],
  ])
    assert.equal(codexMcpFailureKind(`${handshake}${cause}`), kind, `Codex says "${cause}".`);
  const noToolList = alertOf("no tool list", [
    {
      name: LONGEST_NAME,
      reason: "failed_in_provider",
      detail: sourceText(MCP_PROVIDER_FAILURE_TEXT.no_tool_list, { provider: "ChatGPT", name: LONGEST_NAME }),
    },
  ]);
  assert.deepEqual(noToolList.keys, ["error.backend.mcpServerNoToolListInProvider"]);
  assert.ok(noToolList.shown.includes(LONGEST_NAME), "The alert names the app.");
  assert.ok(noToolList.shown.length <= NOTICE_LIMIT, "The notice shows the full alert.");
  assert.equal(
    codexMcpFailureKind("MCP startup failed: Mcp error: -32001: HTTP 503 service unavailable"),
    "unavailable",
    "A known cause keeps its own text.",
  );
  report.noToolListTest = await testWithoutToolList(opened);
  assert.equal(report.noToolListTest, sourceText("error.backend.mcpServerNoToolList"));

  const names = { provider: "ChatGPT", name: "Design" };
  const toolRefused = sourceText("error.backend.mcpServerToolRefusedByProvider", { ...names, tool: "convert" });
  const refusal = await codexRefusal(opened, sent);
  report.codexRefusal = refusal;
  assert.deepEqual(refusal.beforeAnyStart, { toolCount: 2, error: null }, "No note before Codex refuses the server.");
  assert.deepEqual(refusal.refused, {
    alert: toolRefused,
    test: { toolCount: 2, error: null, providerNote: toolRefused },
  });
  assert.equal(refusal.goodAlert, refusal.waiting, "A list that Codex can read keeps the waiting text.");
  assert.equal(refusal.lastStart.providerNote, sourceText("error.backend.mcpServerAnswerRefusedAtLastStart", names));
  assert.deepEqual(refusal.goodList, { toolCount: 2, error: null }, "A corrected list ends the note.");
  assert.equal(
    refusal.correctedList.providerNote,
    sourceText("error.backend.mcpServerToolRefusedByProvider", { ...names, tool: "check" }),
    "An outputSchema gets the blame only when no other part of a tool is refused.",
  );
  assert.deepEqual(refusal.temporary, { toolCount: 2, error: null }, "A temporary error of the server is no refusal.");
  assert.deepEqual(refusal.started, { toolCount: 2, error: null }, "A start of Codex ends the note.");

  const transport = `${handshake}Send message error Transport [Worker] error: Client error:`;
  const proxied = (text: string) => `Mcp error: -32001: ${text}`;
  for (const [cause, kind] of [
    [`${transport} unexpected server response: HTTP 403: , when send initialize request`, "access_refused"],
    [`${transport} unexpected server response: HTTP 404: , when send initialize request`, "address_unusable"],
    [`${transport} Unexpected content type: Some("text/html; body: secret page")`, "address_unusable"],
    [`${transport} streamable HTTP session expired with 404 Not Found`, "failed"],
    [`MCP startup failed: ${proxied(sourceText("error.backend.mcpOAuthSignInNeeded"))}`, "sign_in"],
    [`MCP startup failed: ${proxied(sourceText("error.backend.mcpOAuthRenewalFailed"))}`, "sign_in_not_renewed"],
    [`${handshake}${proxied(sourceText("error.backend.mcpOAuthRequestRefused"))}`, "access_refused"],
    [`${handshake}${proxied(sourceText("error.backend.mcpOAuthScopeUnavailable"))}`, "failed"],
    ["MCP startup failed: Transport closed", "failed"],
    [`${handshake}${STOPPED_BEFORE_ANSWER}`, "stopped"],
  ] as const) {
    assert.equal(codexMcpFailureKind(cause), kind, `Codex says "${cause}".`);
    const text = codexMcpFailureText(kind, LONGEST_NAME);
    assert.doesNotMatch(text, /HTTP|secret page|Start a new chat/u, "The alert has no raw cause and no empty promise.");
    if (kind === "sign_in") continue;
    for (const locale of TRANSLATED_LOCALES) {
      const shown = userErrorMessage(text, FALLBACK, locale);
      assert.ok(shown.length <= NOTICE_LIMIT, `The ${locale} notice shows the full ${kind} alert (${shown.length}).`);
    }
  }
  const withoutKey = server("Mail", { args: ["-e", 'console.error("Error: No API key."); process.exit(1)'] });
  const stoppedAlert = codexMcpFailureText("stopped", withoutKey.name);
  assert.match(stoppedAlert, /Test connection/u, "The alert sends the user to the test that shows the cause.");
  assert.doesNotMatch(stoppedAlert, /another provider/u, "No provider can start a server that stops by itself.");
  const stoppedTest = await runCauseEffect(opened.inspect(withoutKey));
  assert.match(stoppedTest.error ?? "", /No API key/u, "The test shows what the server wrote before it stopped.");

  const accessRefused = codexMcpFailureText("access_refused", "Design");
  const lastStart = sourceText("error.backend.mcpServerLastStartFailed", {
    provider: "ChatGPT",
    reason: accessRefused,
  });
  const stoppedReason = codexMcpStartReason("stopped", "Design");
  assert.doesNotMatch(
    stoppedReason,
    /Test connection/u,
    "A test that passed does not send the user to the test again.",
  );
  assert.deepEqual(await codexStartReasons(opened), {
    refused: lastStart,
    stopped: sourceText("error.backend.mcpServerLastStartFailed", { provider: "ChatGPT", reason: stoppedReason }),
    slow: undefined,
    started: undefined,
  });
  const missing = { state: "missing" as const, tools: ["check"], allTools: true };
  const reader = { person: true, waitsForBackground: false };
  const told = missingChatToolsNote(server("Design"), { ...missing, startReason: accessRefused }, reader).text;
  assert.ok(told.includes(accessRefused), "The agent gets the reason of the failed start.");
  assert.doesNotMatch(told, /does not know the reason/u);
  assert.match(missingChatToolsNote(server("Design"), missing, reader).text, /does not know the reason/u);

  const leftOut = Array.from({ length: 12 }, (_, index) => `UpdateIssueTemplate${index}`);
  const alertsBefore = sent.length;
  opened.reportDrops("kimi", [{ name: LONGEST_NAME, reason: "tools_left_out", detail: leftOut.join(", ") }]);
  const leftOutAlerts = sent.slice(alertsBefore).map(({ text }) => userErrorMessage(text, FALLBACK));
  report.toolsLeftOut = leftOutAlerts;
  assert.ok(leftOutAlerts.length > 1, "A long list of tools uses more than one alert.");
  assert.ok(!leftOutAlerts.includes(FALLBACK), "Each alert is short enough to show.");
  for (const tool of leftOut)
    assert.ok(
      leftOutAlerts.some((text) => new RegExp(`${tool}\\b`, "u").test(text)),
      `An alert names ${tool}.`,
    );

  const leftOutByClaude: McpServerDrop[] = [{ name: "Notes", reason: "tools_left_out", detail: "untyped, numbered" }];
  const older = await claudeWithRefusedTool("2.1.309");
  const withRule = await claudeWithRefusedTool("2.1.309", "Agents/ada/.claude/settings.json");
  const withRepositoryRule = await claudeWithRefusedTool("2.1.309", ".claude/settings.local.json");
  const newer = await claudeWithRefusedTool("2.1.349");
  report.claudeTools = { older, withRule, withRepositoryRule, newer };
  assert.deepEqual(
    older.listed,
    ["read_note", MCP_RESULT_PAGE_TOOL.name],
    "An older Claude gets only the tools that it accepts plus the result page reader.",
  );
  assert.match(older.called, /note text/u, "A call reaches the app with its key.");
  assert.deepEqual(older.drops, leftOutByClaude);
  for (const { direct, drops } of [withRule, withRepositoryRule]) {
    assert.ok(direct, "Claude compares its server rules with the saved address.");
    assert.deepEqual(drops, []);
  }
  assert.equal(newer.direct, false, "A Claude without server rules bounds HTTP replies through the relay.");
  assert.match(newer.called, /note text/u, "A newer Claude call reaches the app with its key.");
  assert.deepEqual(newer.drops, leftOutByClaude);

  const computerUse = alertOf(
    "computer use",
    await geminiDrops(server(COMPUTER_USE_MCP_SERVER_NAME, { id: COMPUTER_USE_MCP_SERVER_ID })),
  );
  assert.equal(computerUse.code, "antigravity_computer_use_not_started");
  assert.deepEqual(computerUse.keys, ["error.backend.computerUseNotStarted"]);

  const computerUseTexts = (threadId: string | null) => {
    sent.length = 0;
    const drops = startFailure(COMPUTER_USE_MCP_SERVER_NAME, "closed");
    opened.reportDrops("deepseek", drops, threadId === null ? null : { agentId: "agent", threadId });
    return sent.map(({ text }) => text);
  };
  for (const [threadId, { agent, thread }] of Object.entries(chatNames)) {
    if (threadId === "sixth") continue;
    const texts = computerUseTexts(threadId);
    assert.equal(texts.length, 1, `Chat ${threadId} gets its own alert.`);
    const text = texts[0] ?? "";
    assert.deepEqual(matchingSourceKeys(text), [
      thread === null ? "error.backend.computerUseNotStartedInMainChat" : "error.backend.computerUseNotStartedInThread",
    ]);
    for (const name of [agent, thread ?? ""]) assert.ok(text.includes(name.slice(0, 29)), "The alert names the chat.");
    for (const locale of TRANSLATED_LOCALES) {
      const shown = userErrorMessage(text, FALLBACK, locale);
      assert.ok(shown.length <= NOTICE_LIMIT, `The ${locale} notice shows the full alert (${shown.length}).`);
      assert.ok(shown.includes(agent.slice(0, 29)), `The ${locale} notice names the agent.`);
    }
    assert.deepEqual(computerUseTexts(threadId), [], "A chat gets one alert.");
  }
  assert.deepEqual(
    computerUseTexts("sixth").flatMap((text) => matchingSourceKeys(text)),
    ["error.backend.computerUseNotStarted"],
    "After five chats in one minute, one general alert replaces the others.",
  );
  assert.equal(computerUseTexts(null).length, 1, "A run with no chat gets the general alert.");
  assert.deepEqual(computerUseTexts(null), [], "A provider gets one general alert for runs with no chat.");

  const gitHub = await geminiDrops(
    server(GITHUB_CONNECTOR_MCP_SERVER_NAME, {
      id: GITHUB_CONNECTOR_MCP_SERVER_ID,
      transport: "http",
      url: "https://github.example/mcp",
      command: "",
    }),
  );
  assert.deepEqual(alertOf("connected GitHub", gitHub).keys, ["error.backend.githubToolsNotStarted"]);

  await runCauseEffect(opened.save({ config: server(GITHUB_CONNECTOR_MCP_SERVER_NAME, { id: "" }) }));
  assert.deepEqual(
    alertOf(
      "own GitHub server",
      gitHub.map((drop) => ({ ...drop, detail: `${drop.detail} ` })),
    ).keys,
    ["error.backend.mcpServerFailedForProvider"],
    "A saved server with the name github keeps the text for saved servers.",
  );
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await stopClients(clients);
  if (gateway) await runCauseEffect(gateway.close());
  database.close();
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
