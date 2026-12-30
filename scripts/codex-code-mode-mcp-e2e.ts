import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  COMPUTER_USE_MCP_SERVER_ID,
  COMPUTER_USE_MCP_SERVER_NAME,
  GITHUB_CONNECTOR_MCP_SERVER_ID,
  GITHUB_CONNECTOR_MCP_SERVER_NAME,
  type McpServerConfig,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { redactText } from "@openbot/logging";
import { Effect } from "effect";
import { readCodexMcpConfig } from "../src/backend/agent/codex-mcp-config";
import { finishCheckPrompt, finishCheckScripts } from "../src/backend/agent/finish-check";
import { codexFeaturesConfig } from "../src/backend/agent/thread-lifecycle";
import { visibleDynamicTools } from "../src/backend/agent/tool-catalog";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { codexTakesMcpMixedOutput, resolveCodexCli } from "../src/backend/cli";
import type { CodexLeftOutTools } from "../src/backend/codex-mcp-tools";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { inspectMcpServer } from "../src/backend/mcp-probe";
import {
  type CodexOwnTransports,
  codexDirectMcpNamespaces,
  codexDisabledServers,
  codexMcpServers,
  codexThreadMcpServers,
  GITHUB_TEXT_PAGES_HEADER,
  toMcpShapeFailed,
  usableMcpServers,
} from "../src/backend/mcp-provider-shapes";
import { decodeRecordResponse, getRecord, getString } from "../src/backend/protocol";
import { GitHubMcpProxy } from "../src/main/github-mcp-proxy";
import { GITHUB_PAGE_TOOL } from "../src/main/github-mcp-results";
import { asTransport, mcpServerConfig } from "./mcp-e2e-support";
import { CODE_MODE_MODEL, MODEL_CATALOG, SEARCH_MODEL } from "./provider-fakes/codex-code-mode-model";
import { deadline, listenLocally, modelMessage, modelStreamServer } from "./provider-fakes/host";
import { fakeModelConfig, initializeCodex } from "./provider-fakes/real-codex";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-code-mode-mcp-e2e");
const NL = String.fromCharCode(10);
const DEADLINE_MS = 60_000;
const MODEL = CODE_MODE_MODEL.slug;
const TOOL = "list_calendars";
const RESULT = "calendar_fixture_result";
const STRUCTURED = "calendar_fixture_structured";
const GITHUB_READ = "list_issues";
const GITHUB_END = "last_issue_from_github";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const ASK_TOOLS = "name the lesson tools";
const ASK_VALUES = "print the measured values";
const MEASURED = "search 1: 812 ms";
const PRINTED_KEY = "sk-test-local-e2e-0123456789abcdef";
const PRINTED_HEADER = "tenant-value-number";
const PRINTED = [
  `${MEASURED}, key ${PRINTED_KEY}`,
  ...Array.from({ length: 300 }, () => "a plain line of text"),
  JSON.stringify({
    headers: Object.fromEntries(
      Array.from({ length: 120 }, (_, index) => [`X-Tenant-${index}`, `${PRINTED_HEADER}-${index}-abcdef`]),
    ),
  }),
].join(NL);
const pair = { type: "array", items: [{ type: "number" }, { type: "string" }] };
const lesson = (name: string, field: DynamicRecord, more: DynamicRecord = {}) => ({
  name,
  description: name,
  inputSchema: { type: "object" as const, properties: { field }, ...more },
});
const READABLE_LESSONS = [
  lesson("get_course", { type: "string" }),
  lesson("save_one_type", { type: "array", items: { anyOf: [{ type: "number" }, { type: "string" }] }, minItems: 2 }),
  lesson("save_prefix_items", { type: "array", prefixItems: [{ type: "number" }, { type: "string" }] }),
  lesson("save_unused_definition", { type: "string" }, { $defs: { Pair: pair } }),
  lesson(
    "save_nested_definition",
    { type: "object", $defs: { Local: { $ref: "#/$defs/Pair" } } },
    { $defs: { Pair: pair } },
  ),
  lesson("save_untyped", { description: { en: "text" } }),
];
const REFUSED_LESSONS = [
  lesson("save_tuple", pair),
  lesson("save_tuple_definition", { $ref: "#/$defs/Pair" }, { $defs: { Pair: pair } }),
  lesson("save_required_flag", { type: "string", required: true }),
  lesson("save_text_items", { type: "array", items: "string" }),
  lesson("save_part_item", { type: "array", items: {}, minItems: 1.5 }),
  lesson("save_long", pair, { description: "d".repeat(70_000) }),
];
const APP_LESSON = { ...lesson("save_from_view", { type: "string" }), _meta: { ui: { visibility: ["app"] } } };
const LESSONS = [...READABLE_LESSONS, ...REFUSED_LESSONS, APP_LESSON];
const namesOf = (tools: readonly { name: string }[]) => tools.map(({ name }) => name).sort();

interface ModelTool {
  type?: string;
  name?: string;
  description?: string;
  tools?: Array<{ name?: string }>;
}

interface ModelRequest {
  input?: Array<{ type?: string; role?: string; tools?: ModelTool[] }>;
  tools?: ModelTool[];
}

interface ModelItem {
  type: string;
  id: string;
  role?: string;
  call_id?: string;
  name?: string;
  namespace?: string;
  arguments?: string;
  input?: string;
  content?: Array<{ type: string; text: string }>;
}

interface Offer {
  names: string[];
  mentionsTool: boolean;
  search: string;
  hasResult: boolean;
  hasStructured: boolean;
  hasImage: boolean;
  hasLastPage: boolean;
  lessons: string[];
}

function modelResponse(
  tools: ModelTool[],
  results: NonNullable<ModelRequest["input"]>,
  readIssues: boolean,
  nameTools: boolean,
  printValues: boolean,
): ModelItem {
  const done = modelMessage("done");
  if (printValues) {
    const id = `call-${crypto.randomUUID()}`;
    const input = `text(${JSON.stringify(PRINTED)});`;
    return results.length > 0 ? done : { type: "custom_tool_call", id, call_id: id, name: "exec", input };
  }
  if (nameTools) {
    const id = `call-${crypto.randomUUID()}`;
    const input = 'text(ALL_TOOLS.map((tool) => tool.name).join(" "));';
    return results.length > 0 ? done : { type: "custom_tool_call", id, call_id: id, name: "exec", input };
  }
  const cursor = readIssues ? /[a-f0-9-]{36}\.\d+/u.exec(JSON.stringify(results.at(-1) ?? {}))?.[0] : undefined;
  if (results.length > 0 && (!cursor || results.length >= 5)) return done;
  if (!readIssues && tools.some((tool) => tool.tools?.some((t) => t.name === GITHUB_READ))) return done;
  const name = cursor ? GITHUB_PAGE_TOOL.name : readIssues ? GITHUB_READ : TOOL;
  const args = JSON.stringify(cursor ? { cursor } : {});
  const id = `call-${crypto.randomUUID()}`;
  const namespace = tools.find((tool) => tool.name?.startsWith("mcp__") && tool.tools?.some((t) => t.name === name));
  if (namespace?.name)
    return { type: "function_call", id, call_id: id, name, namespace: namespace.name, arguments: args };
  if (!tools.some((tool) => tool.name === "functions" && tool.tools?.some((t) => t.name === "exec"))) return done;
  const code = [
    `const tool = ALL_TOOLS.find((t) => t.name.startsWith("mcp__") && t.name.endsWith("__${name}"));`,
    `const result = await tools[tool.name](${args});`,
    "text(JSON.stringify(result));",
  ].join(NL);
  return { type: "custom_tool_call", id, call_id: id, name: "exec", input: code };
}

async function startFakeModel() {
  const offers: Offer[] = [];
  const server = modelStreamServer((body) => {
    const parsed: ModelRequest = JSON.parse(body || "{}");
    const input = parsed.input ?? [];
    const tools = parsed.tools ?? input.find((item) => item.tools)?.tools ?? [];
    const results = input
      .slice(input.findLastIndex((item) => item.role === "user") + 1)
      .filter((item) => item.type === "function_call_output" || item.type === "custom_tool_call_output");
    const output = JSON.stringify(results);
    const search = tools.find((tool) => tool.type === "tool_search");
    const namespaces = input.flatMap((item) => {
      const text = JSON.stringify(item);
      return text.includes("Deferred tool namespaces:") ? (text.match(/mcp__[a-z0-9_]+/giu) ?? []) : [];
    });
    offers.push({
      names: tools.flatMap((tool) => (tool.name ? [tool.name] : [])).sort(),
      mentionsTool: body.includes(TOOL),
      search: search ? [search.description, ...namespaces].join(NL) : "",
      hasResult: output.includes(RESULT),
      hasStructured: output.includes(STRUCTURED),
      hasImage: output.includes('"input_image"'),
      hasLastPage: output.includes(GITHUB_END),
      lessons: [...output.matchAll(/mcp__openbot_lessons__(\w+)/gu)].flatMap(([, name]) => name ?? []).sort(),
    });
    return modelResponse(
      tools,
      results,
      body.includes("read the issues"),
      body.includes(ASK_TOOLS),
      body.includes(ASK_VALUES),
    );
  });
  return { offers, ...(await listenLocally(server)) };
}

async function startHttpMcp() {
  const calls: string[] = [];
  const server = createServer(async (request, response) => {
    const image = request.url !== "/mcp";
    const structured = request.url === "/structured-image";
    const github = request.url === "/github";
    const mcp = new Server({ name: "calendar", version: "1.0.0" }, { capabilities: { tools: {} } });
    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools:
        request.url === "/lessons"
          ? LESSONS
          : github
            ? [
                {
                  name: GITHUB_READ,
                  description: "List issues.",
                  inputSchema: { type: "object" },
                  outputSchema: {
                    type: "object",
                    properties: { marker: { type: "string" } },
                    required: ["marker"],
                    additionalProperties: false,
                  },
                },
              ]
            : [{ name: TOOL, description: "Lists calendars.", inputSchema: { type: "object", properties: {} } }],
    }));
    mcp.setRequestHandler(CallToolRequestSchema, async (message) => {
      calls.push(message.params.name);
      if (github)
        return {
          content: [{ type: "text", text: RESULT + "x".repeat(52_000) + GITHUB_END }],
          structuredContent: { marker: STRUCTURED },
        };
      return {
        content: [
          { type: "text", text: RESULT },
          ...(image ? [{ type: "image", mimeType: "image/png", data: PNG }] : []),
        ],
        ...(structured ? { structuredContent: { marker: STRUCTURED, width: 1, height: 1 } } : {}),
      };
    });
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    response.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(asTransport(transport));
    await transport.handleRequest(request, response);
  });
  return { calls, ...(await listenLocally(server)) };
}

const row = (name: string, fields: Partial<McpServerConfig> = {}) =>
  mcpServerConfig({ id: `row-${name}`, name, url: httpUrl, ...fields });

function computerUse(url = httpUrl): McpServerConfig {
  return row(COMPUTER_USE_MCP_SERVER_NAME, { id: COMPUTER_USE_MCP_SERVER_ID, url });
}

interface Case {
  name: string;
  user?: string;
  rows: McpServerConfig[];
  model?: string;
  resume?: boolean;
  openBotFeatures?: boolean;
  ask?: string;
}

interface Outcome {
  keys: string[];
  directOnly: string[];
  offered: string[];
  mentionsTool: boolean;
  search: string;
  calls: string[];
  resultReturned: boolean;
  structuredReturned: boolean;
  imageReturned: boolean;
  lastPageReturned: boolean;
  lessons: string[];
  leftOut: CodexLeftOutTools | null;
  check: string;
}

async function open(home: string) {
  const client = new CodexAppServerClient(cli.executable, 30_000, { CODEX_HOME: home, FAKE_KEY: "e2e" });
  let turnDone = () => {};
  client.on("notification", (notification) => {
    if (notification.method === "turn/completed") turnDone();
  });
  client.start();
  try {
    await initializeCodex(client, { experimentalApi: true });
  } catch (error) {
    await runCauseEffect(client.stop());
    throw error;
  }
  const turn = async (threadId: string, text = "list calendars") => {
    const done = new Promise<void>((resolveTurn) => {
      turnDone = resolveTurn;
    });
    const started = await runCauseEffect(
      client.request("turn/start", { threadId, input: [{ type: "text", text }] }, decodeRecordResponse),
    );
    await Promise.race([done, deadline(`the turn in ${home}`, DEADLINE_MS)]);
    return getString(getRecord(started, "turn"), "id") ?? "";
  };
  return { client, turn };
}

async function run(test: Case): Promise<Outcome> {
  const home = join(OUT, test.name);
  await mkdir(home, { recursive: true });
  await writeFile(
    join(home, "config.toml"),
    fakeModelConfig(model.port, { model: test.model ?? MODEL, catalog, user: test.user }),
  );
  let session = await open(home);
  try {
    const usable = await runCauseEffect(usableMcpServers(test.rows));
    const keyed = (own: CodexOwnTransports) => codexMcpServers(usable, own).servers;
    const own = await runCauseEffect(
      codexDisabledServers(() => readCodexMcpConfig(session.client, keyed).pipe(toMcpShapeFailed)),
    );
    const servers = keyed(own.transports);
    const openbot = visibleDynamicTools("codex").map((namespace) => namespace.name);
    const current = [...openbot, ...codexDirectMcpNamespaces(servers)];
    const everyServer = [
      ...openbot,
      ...Object.keys(servers).map((key) => `mcp__${key.replace(/[^A-Za-z0-9_]/gu, "_")}`),
    ];
    const params = (directOnly: string[], openBotFeatures = false) => ({
      cwd: home,
      approvalPolicy: "never",
      sandbox: "danger-full-access",
      model: test.model ?? MODEL,
      config: {
        mcp_servers: codexThreadMcpServers(own.disabled, servers, false),
        ...(openBotFeatures ? codexFeaturesConfig(cli.version) : {}),
        "features.code_mode.direct_only_tool_namespaces": directOnly,
      },
      dynamicTools: visibleDynamicTools("codex"),
    });
    const initial = params(test.resume ? everyServer : current, test.openBotFeatures && !test.resume);
    if (test.resume) {
      for (const server of Object.values(initial.config.mcp_servers)) {
        if (!("http_headers" in server)) continue;
        server.http_headers = { ...server.http_headers };
        delete server.http_headers[GITHUB_TEXT_PAGES_HEADER];
      }
    }
    const started = await runCauseEffect(session.client.request("thread/start", initial, decodeRecordResponse));
    const threadId = getString(getRecord(started, "thread"), "id");
    assert(threadId, "thread/start returned no thread id");
    if (test.resume) {
      await session.turn(threadId);
      await runCauseEffect(session.client.stop());
      session = await open(home);
      await runCauseEffect(
        session.client.request(
          "thread/resume",
          { threadId, ...params(current, test.openBotFeatures) },
          decodeRecordResponse,
        ),
      );
    }
    const firstOffer = model.offers.length;
    const firstCall = http.calls.length;
    const turnId = await session.turn(
      threadId,
      test.rows.some((config) => config.id === GITHUB_CONNECTOR_MCP_SERVER_ID) ? "read the issues" : test.ask,
    );
    const offers = model.offers.slice(firstOffer);
    const outputs = await runCauseEffect(session.client.scriptOutputs(threadId, new Set([turnId])));
    const scripts = finishCheckScripts(outputs, turnId, [], [], redactText);
    return {
      keys: Object.keys(servers).sort(),
      directOnly: current,
      offered: (offers[0]?.names ?? []).filter((name) => name.startsWith("mcp__")),
      mentionsTool: offers[0]?.mentionsTool ?? false,
      search: offers[0]?.search ?? "",
      calls: http.calls.slice(firstCall),
      resultReturned: offers.some((offer) => offer.hasResult),
      structuredReturned: offers.some((offer) => offer.hasStructured),
      imageReturned: offers.some((offer) => offer.hasImage),
      lastPageReturned: offers.some((offer) => offer.hasLastPage),
      lessons: offers.at(-1)?.lessons ?? [],
      check: finishCheckPrompt({
        request: [ASK_VALUES],
        context: [],
        steps: [],
        plan: null,
        answer: "done",
        continuations: 0,
        ...(scripts ? { scripts } : {}),
      }),
      leftOut: test.ask ? await runCauseEffect(session.client.leftOutMcpTools(threadId, "openbot_lessons")) : null,
    };
  } finally {
    await runCauseEffect(session.client.stop());
  }
}

const steps: Array<{ step: string; outcome: Outcome }> = [];
async function step(name: string, test: Case, expected: (outcome: Outcome) => void): Promise<void> {
  const outcome = await run(test);
  steps.push({ step: name, outcome });
  try {
    expected(outcome);
  } catch (error) {
    throw new Error(`${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const catalog = join(OUT, "model-catalog.json");
await writeFile(catalog, JSON.stringify(MODEL_CATALOG));
const cli = await runCauseEffect(resolveCodexCli());
const model = await startFakeModel();
const http = await startHttpMcp();
const httpOrigin = `http://127.0.0.1:${http.port}`;
const httpUrl = `${httpOrigin}/mcp`;
const github = new GitHubMcpProxy({
  upstreamUrl: `${httpOrigin}/github`,
  secret: () => "local-page-test",
  userToken: () => Effect.succeed("local-user"),
  repositoryToken: () => null,
  canRead: () => Effect.succeed(true),
  refused: () => Effect.void,
});

try {
  await step(
    "issue #4468: the request declares no MCP schema, and exec finds the tool in ALL_TOOLS and calls it",
    { name: "deferred", rows: [row("composio")] },
    (o) => {
      assert.deepEqual(o.keys, ["openbot_composio"]);
      assert.ok(!o.directOnly.includes("mcp__openbot_composio"), `direct-only ${o.directOnly.join(", ")}`);
      assert.deepEqual(o.offered, []);
      assert.equal(o.mentionsTool, false, "the request named the MCP tool");
      assert.deepEqual(o.calls, [TOOL]);
      assert.equal(o.resultReturned, true, "the model did not get the MCP result");
    },
  );
  await step(
    "issue #4468: a model with tool_search sees the deferred server name",
    { name: "tool-search", rows: [row("composio")], model: SEARCH_MODEL },
    (o) => {
      assert.deepEqual(o.offered, []);
      assert.equal(o.mentionsTool, false, "the request named the MCP tool");
      assert.ok(o.search.includes("composio"), `Missing deferred server for tool_search. ${o.search}`);
    },
  );
  await step(
    "a thread started with every MCP namespace direct keeps them on resume",
    { name: "resumed", rows: [row("composio")], resume: true },
    (o) => assert.deepEqual(o.offered, ["mcp__openbot_composio"]),
  );
  await step(
    "a user stdio composio renames the row: exec reaches the renamed tool",
    {
      name: "renamed",
      user: `[mcp_servers.composio]${NL}command = "node"${NL}enabled = true${NL}`,
      rows: [row("composio")],
    },
    (o) => {
      assert.deepEqual(o.keys, ["openbot_composio"]);
      assert.deepEqual(o.offered, []);
      assert.deepEqual(o.calls, [TOOL]);
    },
  );
  await step(
    "Computer Use stays direct: the model sees its namespace and calls it",
    { name: "computer-use", rows: [computerUse()] },
    (o) => {
      assert.ok(
        o.directOnly.includes(`mcp__${COMPUTER_USE_MCP_SERVER_NAME}`),
        `direct-only ${o.directOnly.join(", ")}`,
      );
      assert.deepEqual(o.offered, [`mcp__${COMPUTER_USE_MCP_SERVER_NAME}`]);
      assert.deepEqual(o.calls, [TOOL]);
      assert.equal(o.resultReturned, true, "the model did not get the MCP result");
    },
  );
  await step(
    "a turned-off row adds no namespace",
    { name: "disabled", rows: [row("composio", { enabled: false })] },
    (o) => {
      assert.deepEqual(o.keys, []);
      assert.ok(!o.directOnly.some((namespace) => namespace.startsWith("mcp__")), o.directOnly.join(", "));
      assert.deepEqual(o.offered, []);
      assert.deepEqual(o.calls, []);
    },
  );
  await step(
    "a direct MCP image without structuredContent reaches the model with the text",
    { name: "image", rows: [computerUse(`${httpOrigin}/image`)] },
    (o) => {
      assert.deepEqual(o.calls, [TOOL]);
      assert.equal(o.resultReturned, true, "the model did not get the text");
      assert.equal(o.imageReturned, true, "the model did not get the image");
    },
  );
  await step(
    "issue #3265: beside structuredContent, a direct call gives the model the structured JSON alone",
    { name: "structured-image", rows: [computerUse(`${httpOrigin}/structured-image`)] },
    (o) => {
      assert.deepEqual(o.calls, [TOOL]);
      assert.equal(o.structuredReturned, true, "the model did not get structuredContent");
      assert.equal(o.resultReturned, false, "the model got the text of content");
      assert.equal(o.imageReturned, false, "the model got the image of content");
    },
  );
  for (const resume of [false, true]) {
    await step(
      `issue #19889: with the OpenBot settings, a ${resume ? "resumed" : "new"} thread gets the image beside structuredContent from Codex 0.180.0`,
      {
        name: resume ? "mixed-image-resumed" : "mixed-image",
        resume,
        openBotFeatures: true,
        rows: [computerUse(`${httpOrigin}/structured-image`)],
      },
      (o) => {
        const mixed = codexTakesMcpMixedOutput(cli.version);
        assert.deepEqual(o.calls, [TOOL]);
        assert.equal(o.structuredReturned, true, "the model did not get structuredContent");
        assert.equal(o.resultReturned, mixed, "the text of content");
        assert.equal(o.imageReturned, mixed, "the image of content");
      },
    );
  }

  const inspected = await runCauseEffect(inspectMcpServer(row("lessons", { url: `${httpOrigin}/lessons` })));
  await step(
    "issue #44431: OpenBot names exactly the tools that Codex does not give to the model",
    { name: "left-out", rows: [row("lessons", { url: `${httpOrigin}/lessons` })], ask: ASK_TOOLS },
    ({ lessons, leftOut }) => {
      assert.deepEqual(lessons, namesOf(READABLE_LESSONS), "Codex changed the tools that it accepts");
      for (const found of [leftOut, inspected.codexLeftOut]) {
        assert.deepEqual([...(found?.refused ?? [])].sort(), namesOf(REFUSED_LESSONS));
        assert.deepEqual(found?.appOnly, [APP_LESSON.name]);
        assert.equal(found?.othersWork, true);
      }
    },
  );

  for (const resume of [false, true]) {
    await step(
      `issue #45582: the finish check of a ${resume ? "resumed" : "new"} thread gets what a script printed, with its key masked`,
      { name: resume ? "script-output-resumed" : "script-output", resume, rows: [], ask: ASK_VALUES },
      ({ check }) => {
        assert.ok(check.includes(MEASURED), "The check did not get the printed value.");
        assert.ok(!check.includes(PRINTED_KEY.slice(8, 24)), "The check got the printed key.");
        assert.ok(check.includes("[redacted]"), "The check does not show the end of the output.");
        assert.ok(!check.includes(PRINTED_HEADER), "The check got a header value from the end of a long output.");
      },
    );
  }

  await runCauseEffect(github.start(null));
  const url = github.url();
  assert.ok(url);
  const rows = [
    row(GITHUB_CONNECTOR_MCP_SERVER_NAME, {
      id: GITHUB_CONNECTOR_MCP_SERVER_ID,
      url,
      headers: [{ key: "Authorization", value: "Bearer local-page-test" }],
    }),
  ];
  for (const resume of [true, false]) {
    const mode = resume ? "resumed direct" : "deferred";
    await step(
      `a ${mode} GitHub tool delivers structured data and both text pages without repeating the call`,
      { name: resume ? "github-pages" : "github-deferred", resume, rows },
      (o) => {
        assert.deepEqual(o.offered, resume ? ["mcp__openbot_github"] : []);
        assert.deepEqual(o.calls, [GITHUB_READ]);
        assert.ok(o.structuredReturned, "The model did not receive the structured value.");
        assert.ok(o.resultReturned, "The model did not receive the first text page.");
        assert.ok(o.lastPageReturned, "The model could not retrieve the last page.");
      },
    );
  }
  await writeFile(
    join(OUT, "report.json"),
    `${JSON.stringify({ ok: true, codex: { version: cli.version }, steps }, null, 2)}${NL}`,
  );
  process.stdout.write(`codex-code-mode-mcp-e2e: ${steps.length} steps passed with Codex ${cli.version}${NL}`);
} catch (error) {
  await writeFile(
    join(OUT, "report.json"),
    `${JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error), steps }, null, 2)}${NL}`,
  );
  process.stderr.write(
    `codex-code-mode-mcp-e2e failed: ${error instanceof Error ? error.message : String(error)}${NL}`,
  );
  process.exitCode = 1;
} finally {
  await runCauseEffect(github.stop());
  await http.close();
  await model.close();
}
