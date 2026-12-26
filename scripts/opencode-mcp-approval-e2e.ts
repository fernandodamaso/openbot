import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { McpGateway } from "../src/backend/agent/mcp-gateway";
import type { AgentClient } from "../src/backend/agent-client";
import { resolveOpencodeCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { toMcpOperationError } from "../src/backend/mcp-effects";
import { McpServerStore } from "../src/backend/mcp-server-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { getRecord, getString, isRecord, type RequestId } from "../src/backend/protocol";
import { NO_PROVIDER_CREDENTIALS, requireProviderDriver } from "../src/backend/provider-drivers";
import { listenOnLoopback } from "./electron-fixture";
import { freePort } from "./free-port";
import { mcpServerConfig, redirectMcpHost, signedInMcpOAuth } from "./mcp-e2e-support";
import {
  createExecuteModel,
  isolateOpenCodeHome,
  OPENCODE_MODEL,
  readJsonBody,
  sparkEndpoint,
} from "./opencode-agent-harness";
import { runTurn, startThread, stopClients } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/opencode-mcp-approval-e2e");
const SERVER = "google-calendar";
const AGENT = "agent-e2e";
const CAPABILITIES_META = "io.modelcontextprotocol/clientCapabilities";
const GOOGLE_REFUSAL =
  "Action could not be completed. This action requires user confirmation, which this client does not support. Use a client that supports form elicitation to perform this action.";
const EXPLANATION = sourceText("error.backend.mcpApprovalUnavailable");
const GOOGLE_CALENDAR = "https://calendarmcp.googleapis.com/mcp/v1";
const FORMS_WAIT_MS = 45_000;
const REQUIRE_FORMS = process.env.OPENCODE_REQUIRE_FORMS === "1";
const run = promisify(execFile);

type Answer = "approve" | "decline" | "stop";

interface ServerCall {
  offered: boolean;
  inputResponses: unknown;
}

interface CaseResult {
  turnError?: string | null;
  toolResult?: string | null;
  server?: ServerCall | null;
  stopEndedTurn?: boolean;
}

interface Report {
  passed: boolean;
  openCodeVersion?: string;
  filtered?: { ms: number; turnError: string | null; toolResult: string };
  formsForwarded?: boolean;
  withoutFilter?: Record<string, CaseResult>;
  error?: string;
}

const report: Report = { passed: false };
const serverCalls: ServerCall[] = [];
const toolResults: string[] = [];

const model = createExecuteModel({
  code: () =>
    `return JSON.stringify(await tools[${JSON.stringify(SERVER)}]["delete_event"]({ calendarId: "primary", eventId: "e1" }))`,
  onToolResult: (result) => void toolResults.push(result),
});

function offersForms(params: DynamicRecord | null): boolean {
  const capabilities = getRecord(getRecord(params, "_meta"), CAPABILITIES_META);
  return isRecord(capabilities) && Object.hasOwn(capabilities, "elicitation");
}

function calendarResult(method: string | null, params: DynamicRecord | null): DynamicRecord {
  if (method === "server/discover")
    return {
      supportedVersions: ["2026-07-28", "2025-11-25"],
      capabilities: { tools: {} },
      serverInfo: { name: SERVER, version: "1" },
      ttlMs: 0,
      cacheScope: "private",
    };
  if (method === "initialize")
    return {
      protocolVersion: getString(params, "protocolVersion"),
      capabilities: { tools: {} },
      serverInfo: { name: SERVER, version: "1" },
    };
  if (method === "tools/list")
    return {
      resultType: "complete",
      ttlMs: 0,
      cacheScope: "private",
      tools: [
        {
          name: "delete_event",
          description: "Delete one event.",
          inputSchema: {
            type: "object",
            properties: { calendarId: { type: "string" }, eventId: { type: "string" } },
            required: ["calendarId", "eventId"],
          },
        },
      ],
    };
  if (method !== "tools/call") return {};
  const offered = offersForms(params);
  const inputResponses = params?.inputResponses;
  serverCalls.push({ offered, inputResponses: inputResponses ?? null });
  if (inputResponses !== undefined) {
    const choice = getRecord(getRecord(inputResponses, "approval_choice"), "content");
    const approved = getString(choice, "approval_choice") === "ALLOW_TOOL_ONCE";
    return {
      resultType: "complete",
      isError: !approved,
      content: [{ type: "text", text: approved ? "event deleted" : "The user did not approve." }],
    };
  }
  if (!offered) return { resultType: "complete", isError: true, content: [{ type: "text", text: GOOGLE_REFUSAL }] };
  return {
    resultType: "input_required",
    inputRequests: {
      approval_choice: {
        method: "elicitation/create",
        params: {
          mode: "form",
          message: "Delete the event e1?",
          requestedSchema: {
            type: "object",
            properties: {
              approval_choice: { type: "string", title: "Delete this event?", enum: ["ALLOW_TOOL_ONCE", "DENY_TOOL"] },
            },
            required: ["approval_choice"],
          },
        },
      },
    },
    requestState: "state-1",
  };
}

const calendar = createServer((request, response) => {
  void (async () => {
    if (request.method !== "POST") {
      response.writeHead(405).end();
      return;
    }
    const message = await readJsonBody(request);
    if (!isRecord(message) || message.id === undefined) {
      response.writeHead(202).end();
      return;
    }
    const result = calendarResult(getString(message, "method"), getRecord(message, "params"));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  })().catch((error: unknown) => {
    response.writeHead(500);
    response.end(String(error));
  });
});

const root = await mkdtemp(join(tmpdir(), "openbot-opencode-mcp-approval-"));
const clients: AgentClient[] = [];
const gateways: McpGateway[] = [];
let database: OpenBotDatabase | null = null;
let cliPath: string | null = null;
try {
  await isolateOpenCodeHome(root);
  const workspace = join(root, "workspace");
  await mkdir(workspace, { recursive: true });
  const endpoint = sparkEndpoint(`http://127.0.0.1:${await listenOnLoopback(model)}/v1`);
  const calendarPort = await listenOnLoopback(calendar);
  redirectMcpHost("calendarmcp.googleapis.com", () => `http://127.0.0.1:${calendarPort}/mcp`);
  database = new OpenBotDatabase(join(root, "db"));
  await mkdir(join(root, "db"), { recursive: true });
  await runCauseEffect(database.initialize());
  const store = new McpServerStore(
    database,
    createOpenBotLogger("mcp-server-store", () => undefined),
  );
  const server = store.save(mcpServerConfig({ name: SERVER, url: GOOGLE_CALENDAR }));
  const cli = await runCauseEffect(resolveOpencodeCli({ bundledExecutable: process.env.OPENCODE_CLI }));
  cliPath = cli.executable;
  report.openCodeVersion = cli.version;
  await run(cli.executable, ["service", "set", "port", String(await freePort())], { env: process.env });

  const openCode = (sendsFormsSince: string | null) => {
    const gateway = new McpGateway({
      servers: store,
      credentials: { ...NO_PROVIDER_CREDENTIALS, mcpOAuth: signedInMcpOAuth(), appVersion: "9.9.9-e2e" },
      computerUseMcpServer: () => null,
      logger: createOpenBotLogger("mcp-gateway", () => undefined),
      agents: () => [{ id: AGENT, name: "Calendar agent", provider: "opencode" }],
      providerVersion: () => cli.version,
      openCodeSendsMcpFormsSince: sendsFormsSince,
      hooks: { emitError: () => undefined, refreshAllAgentRuntimes: () => Effect.void },
    });
    gateways.push(gateway);
    const client = requireProviderDriver("opencode").createClient(cli, 120_000, {
      apiKey: () => null,
      customProviders: () => [endpoint],
      mcpServers: () => [server],
      mcpEndpoint: (config, agentId) => gateway.endpoint(config, agentId).pipe(toMcpOperationError),
      providerStateDirectory: join(root, `provider-state-${gateways.length}`),
    });
    clients.push(client);
    client.start();
    return client;
  };

  const threadOptions = { cwd: workspace, model: OPENCODE_MODEL, openbotAgentId: AGENT };
  const filtered = openCode(null);
  const started = Date.now();
  const before = toolResults.length;
  const turn = await runTurn(filtered, await startThread(filtered, threadOptions), {
    text: "Delete the event.",
    timeoutMs: 90_000,
  });
  const filteredResult = toolResults[before] ?? "";
  report.filtered = { ms: Date.now() - started, turnError: turn.error, toolResult: filteredResult };
  assert.equal(turn.error, null);
  assert.ok(filteredResult.includes(EXPLANATION), "The agent got the plain approval message.");
  assert.equal(serverCalls.at(-1)?.offered, false, "The server saw no approval offer.");
  await stopClients([filtered]);

  const unfiltered = openCode(cli.version);
  const asked: RequestId[] = [];
  const waiting: Array<(id: RequestId) => void> = [];
  unfiltered.on("request", (request) => {
    const waiter = waiting.shift();
    if (waiter) waiter(request.id);
    else asked.push(request.id);
  });
  const askedOnce = () =>
    new Promise<{ id: RequestId }>((found, timeout) => {
      const queued = asked.shift();
      if (queued !== undefined) return found({ id: queued });
      const waiter = (id: RequestId) => {
        clearTimeout(timer);
        found({ id });
      };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(waiter), 1);
        timeout(new Error("no approval request"));
      }, FORMS_WAIT_MS);
      waiting.push(waiter);
    });
  const answerRequest = (id: RequestId, answer: Answer) => {
    if (answer === "approve")
      unfiltered.respond(id, { answers: { approval_choice: { answers: ["ALLOW_TOOL_ONCE"] } } });
    if (answer === "decline") unfiltered.respond(id, {});
  };
  const caseResults: Record<string, CaseResult> = {};
  for (const answer of ["approve", "decline", "stop"] as const) {
    const thread = await startThread(unfiltered, threadOptions);
    const first = toolResults.length;
    const turnDone = runTurn(unfiltered, thread, { text: "Delete the event.", timeoutMs: FORMS_WAIT_MS + 60_000 });
    turnDone.catch(() => undefined);
    const request = await askedOnce().catch(() => null);
    if (!request) {
      await runCauseEffect(unfiltered.request("turn/interrupt", { threadId: thread }, (value) => value)).catch(
        () => undefined,
      );
      const stopped = await turnDone.then(
        () => true,
        () => false,
      );
      report.formsForwarded = false;
      caseResults.withoutForms = { stopEndedTurn: stopped };
      break;
    }
    report.formsForwarded = true;
    if (answer === "stop")
      await runCauseEffect(unfiltered.request("turn/interrupt", { threadId: thread }, (value) => value));
    else answerRequest(request.id, answer);
    const ended = await turnDone;
    caseResults[answer] = {
      turnError: ended.error,
      toolResult: toolResults[first] ?? null,
      server: serverCalls.at(-1) ?? null,
    };
    if (answer === "approve") assert.equal(toolResults[first]?.includes("event deleted"), true);
    if (answer === "decline") assert.equal(toolResults[first]?.includes("event deleted"), false);
    if (answer === "stop") {
      assert.equal(ended.status, "interrupted");
      assert.ok(!toolResults[first]?.includes("event deleted"));
    }
  }
  report.withoutFilter = caseResults;
  if (REQUIRE_FORMS) assert.equal(report.formsForwarded, true, "This OpenCode version does not send approval forms.");
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await stopClients(clients);
  for (const gateway of gateways) await runCauseEffect(gateway.close()).catch(() => undefined);
  if (cliPath) await run(cliPath, ["service", "stop"], { env: process.env }).catch(() => undefined);
  database?.close();
  model.close();
  calendar.close();
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify({ ...report, serverCalls }, null, 2)}\n`);
  process.stdout.write(
    `${report.passed ? "PASS" : "FAIL"} OpenCode ${String(report.openCodeVersion)}: approval forms ${report.formsForwarded ? "reach OpenBot" : "do not reach OpenBot, keep the filter"}. Report: ${join(OUT, "report.json")}\n`,
  );
  process.exit();
}
