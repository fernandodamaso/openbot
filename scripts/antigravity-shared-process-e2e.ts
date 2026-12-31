import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer, type RequestListener, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import type { AgentClient } from "../src/backend/agent-client";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { getRecord, getString } from "../src/backend/protocol";
import {
  NO_PROVIDER_CREDENTIALS,
  type ProviderClientContext,
  requireProviderDriver,
} from "../src/backend/provider-drivers";
import { listenOnLoopback } from "./electron-fixture";
import { answerMcp, mcpServerConfig, rpcRequest } from "./mcp-e2e-support";
import { antigravityRuntime } from "./provider-fakes/antigravity-runtime";
import {
  installFakeAgent,
  readJsonl,
  runTurn,
  startThread,
  stopClients,
  waitForProvider,
  writeProviderReport,
} from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/antigravity-shared-process-e2e");
const { values: options } = parseArgs({ options: { agy: { type: "string" }, "agy-version": { type: "string" } } });
const SHARED_VERSION = "1.6.5";
const SHARED_PROCESS = "OPENBOT_GEMINI_SHARED_PROCESS";
const REFUSED_SERVER = "refusedapp";
const SLOW_MCP_MS = 1_200;
const NETWORK_LINE =
  'W1230 10:00:00.260042     275 browser.go:405] token refresh failed due to network error: Post "https://oauth2.googleapis.com/token": dial tcp: connect: connection refused';
const ENDED_LINE =
  'W1230 10:00:00.358258     245 browser.go:407] token refresh failed: oauth2: "invalid_grant" "Bad Request"';
const TURN = { timeoutMs: 30_000 };
const supported = process.platform !== "win32";

type ModelPart = { text: string } | { functionCall: { name: string; args: Record<string, string | number> } };

interface LogEntry {
  event: string;
  pid: number;
  sessionId: string;
  text?: string;
}

const root = await mkdtemp(join(tmpdir(), "openbot-antigravity-shared-process-e2e-"));
process.env.GEMINI_HOME = join(root, "gemini");
process.env[SHARED_PROCESS] = "1";
const clients: AgentClient[] = [];
const servers: Server[] = [];
const report: { passed: boolean; steps: string[]; failure?: string } = { passed: false, steps: [] };

async function open(
  name: string,
  setup: { version?: string; env?: Record<string, string>; context?: Partial<ProviderClientContext> } = {},
) {
  const version = setup.version ?? SHARED_VERSION;
  const executable = join(root, name, "bin", "antigravity");
  const log = join(root, name, "agent.jsonl");
  await installFakeAgent(executable, "antigravity-shared", { FAKE_LOG: log, FAKE_VERSION: version, ...setup.env });
  const client = connect(executable, version, setup.context);
  const cwd = join(root, name, "work");
  await mkdir(cwd, { recursive: true });
  const entries = async (event: string) => (await readJsonl<LogEntry>(log)).filter((entry) => entry.event === event);
  const processOf = async (thread: string) =>
    (await readJsonl<LogEntry>(log)).findLast((entry) => entry.sessionId === thread)?.pid;
  return { client, cwd, entries, processOf, chat: () => startThread(client, { cwd }) };
}

function connect(executable: string, version: string, context: Partial<ProviderClientContext> = {}): AgentClient {
  const client = requireProviderDriver("antigravity").createClient({ executable, version, source: "managed" }, 10_000, {
    ...NO_PROVIDER_CREDENTIALS,
    ...context,
  });
  clients.push(client);
  client.start();
  return client;
}

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  return `http://127.0.0.1:${await listenOnLoopback(server)}`;
}

async function mcpServer(name: string, delayMs: number, tools: string[] = []): Promise<McpServerConfig> {
  const origin = await listen(async (request, response) => {
    if (request.method !== "POST") {
      response.writeHead(405).end();
      return;
    }
    const message = rpcRequest.parse(JSON.parse(await text(request)));
    setTimeout(
      () =>
        answerMcp(
          response,
          message,
          name,
          tools.map((tool) => ({ name: tool, description: tool, inputSchema: { type: "object", properties: {} } })),
        ),
      delayMs,
    );
  });
  return mcpServerConfig({ id: name, name, url: `${origin}/mcp` });
}

async function beginTurn(client: AgentClient, threadId: string, message: string): Promise<string> {
  const response = await runCauseEffect(
    client.request("turn/start", { threadId, input: [{ type: "text", text: message }] }, (value) => value),
  );
  const id = getString(getRecord(response, "turn"), "id");
  assert.ok(id, "turn/start answers a turn id.");
  return id;
}

const stopTurn = (client: AgentClient, threadId: string, turnId: string) =>
  runCauseEffect(client.request("turn/interrupt", { threadId, turnId }, () => undefined));

const endOfTurn = (client: AgentClient, threadId: string) =>
  new Promise<string | null>((ended) => {
    client.on("notification", (notification) => {
      if (notification.method !== "turn/completed" || getString(notification.params, "threadId") !== threadId) return;
      ended(getString(getRecord(notification.params, "turn"), "status"));
    });
  });

async function stopAndContinue(): Promise<void> {
  const agent = await open("stop");
  const [first, second] = [await agent.chat(), await agent.chat()];
  assert.equal(await agent.processOf(first), await agent.processOf(second), "Two chats run in one process.");
  const secondEnd = endOfTurn(agent.client, second);
  const firstTurn = await beginTurn(agent.client, first, "wait");
  const secondTurn = await beginTurn(agent.client, second, "wait");
  await waitForProvider("both prompts", async () => (await agent.entries("prompt")).length === 2);
  await stopTurn(agent.client, first, firstTurn);
  await waitForProvider("the stop", async () => (await agent.entries("cancel")).length === 1);
  const reply = await runTurn(agent.client, first, { ...TURN, text: "again" });
  assert.equal(reply.reply, `answer ${first}`, "A stopped chat continues.");
  assert.deepEqual(
    (await agent.entries("close")).map((entry) => entry.sessionId),
    [first],
    "The next message closes only the stopped chat.",
  );
  assert.deepEqual(
    (await agent.entries("resume")).map((entry) => entry.sessionId),
    [first],
    "The stopped chat opens again in the same process.",
  );
  assert.equal(await agent.processOf(first), await agent.processOf(second));
  assert.equal((await agent.entries("cancel")).length, 1, "The other chat still runs.");
  await stopTurn(agent.client, second, secondTurn);
  assert.equal(await secondEnd, "interrupted");
}

async function unfinishedStop(): Promise<void> {
  const agent = await open("unfinished-stop", { env: { FAKE_IGNORE_CLOSE: "1" } });
  const thread = await agent.chat();
  const exited = new Promise<boolean>((end) => agent.client.once("exit", () => end(true)));
  const turn = await beginTurn(agent.client, thread, "wait");
  await waitForProvider("the prompt", async () => (await agent.entries("prompt")).length === 1);
  await stopTurn(agent.client, thread, turn);
  await runTurn(agent.client, thread, { ...TURN, text: "again" }).catch(() => undefined);
  assert.ok(await exited, "A chat that does not close after a stop ends its process.");
}

async function idleChats(): Promise<void> {
  const home = join(root, "idle");
  const executable = join(home, "agy", SHARED_VERSION, "bin", "antigravity");
  const log = join(home, "agent.jsonl");
  const cwd = join(home, "work");
  await mkdir(cwd, { recursive: true });
  await installFakeAgent(executable, "antigravity-shared", { FAKE_LOG: log, FAKE_VERSION: SHARED_VERSION });
  const database = new OpenBotDatabase(join(home, "profile"));
  const store = new AgentStore(join(home, "profile"), join(home, "home"), database);
  let busy = true;
  const providers = antigravityRuntime(store, home, {
    executable,
    hooks: { isProviderBusy: () => busy },
    idleRelease: { afterMs: 3_600_000, checkMs: 50 },
  });
  const entries = async (event: string) => (await readJsonl<LogEntry>(log)).filter((entry) => entry.event === event);
  try {
    await runCauseEffect(providers.start());
    const client = providers.clientFor("antigravity");
    assert.ok(client, "Gemini starts.");
    const threads: string[] = [];
    for (let index = 0; index < 206; index += 1) {
      const thread = await startThread(client, { cwd });
      threads.push(thread);
      const { reply } = await runTurn(client, thread, { ...TURN, text: "hello" });
      assert.equal(reply, `answer ${thread}`);
      if (index !== 6) continue;
      await waitForProvider("the idle chats to close", async () => (await entries("close")).length >= 2);
      const again = await runTurn(client, threads[0] ?? "", { ...TURN, text: "hello" });
      assert.equal(again.reply, `answer ${threads[0]}`, "A closed chat opens again.");
    }
    await waitForProvider("200 closed chats", async () => (await entries("close")).length >= 200);
    assert.equal(new Set((await entries("prompt")).map((entry) => entry.pid)).size, 1, "All chats use one process.");
    assert.equal(providers.currentClient("antigravity"), client, "A busy Gemini keeps its process.");
    busy = false;
    await waitForProvider("the grown process to stop", () => providers.currentClient("antigravity") === null);
  } finally {
    for (const client of await runCauseEffect(providers.dispose())) await runCauseEffect(client.stop());
    database.close();
  }
}

const startError = (chat: Promise<string>) =>
  chat.then(
    () => "The chat opened.",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

async function refusedSignIn(): Promise<void> {
  const refusal = join(root, "token-refused");
  const agent = await open("refused-sign-in", { env: { FAKE_TOKEN_REFUSED: refusal } });
  const thread = await agent.chat();
  await writeFile(refusal, NETWORK_LINE);
  assert.equal(await startError(agent.chat()), sourceText("error.provider.geminiSignInCheckUnreachable"));
  assert.ok(agent.client.running, "A network failure does not sign Gemini out.");
  assert.equal(agent.client.outgrewProcess?.(), true, "The process that lost the network starts again when idle.");
  const { reply } = await runTurn(agent.client, thread, { ...TURN, text: "hello" });
  assert.equal(reply, `answer ${thread}`, "The open chat still answers.");
  const exited = new Promise<string>((end) => agent.client.once("exit", (error) => end(error.message)));
  await writeFile(refusal, ENDED_LINE);
  assert.equal(await startError(agent.chat()), sourceText("error.provider.antigravitySignIn"));
  assert.equal(await exited, sourceText("error.provider.antigravitySignIn"), "An ended sign-in signs Gemini out.");
}

async function sharedLog(): Promise<void> {
  const added = await mcpServer("added", 0);
  let offered: McpServerConfig[] = [];
  const agent = await open("shared-log", { context: { mcpServers: () => offered } });
  const thread = await agent.chat();
  const generic = sourceText("error.provider.antigravityTurnStopped");
  const shared = await runTurn(agent.client, thread, { ...TURN, text: "fail" });
  assert.equal(shared.status, "failed");
  assert.equal(shared.error, generic, "A chat shows no failure of another chat.");
  const sharedProcess = await agent.processOf(thread);
  offered = [added];
  const turn = await beginTurn(agent.client, thread, "wait");
  await waitForProvider("the prompt", async () => (await agent.entries("prompt")).length === 2);
  await stopTurn(agent.client, thread, turn);
  const own = await runTurn(agent.client, thread, { ...TURN, text: "fail unlogged" });
  assert.notEqual(
    await agent.processOf(thread),
    sharedProcess,
    "The new MCP server moves the chat to its own process.",
  );
  assert.equal(own.status, "failed");
  assert.equal(own.error, generic, "A moved chat does not read the log of the shared process.");
}

async function mcpServers(): Promise<void> {
  const quick = await mcpServer("quick", 0);
  const slow = await mcpServer("slow", SLOW_MCP_MS);
  const quickAgent = await open("quick-mcp", { context: { mcpServers: () => [quick] } });
  const chats = [await quickAgent.chat(), await quickAgent.chat(), await quickAgent.chat()];
  const processes = await Promise.all(chats.map(quickAgent.processOf));
  assert.notEqual(processes[0], processes[1], "The first chat with a new MCP server has its own process.");
  assert.equal(processes[1], processes[2], "Later chats share when the server connected quickly.");
  const slowAgent = await open("slow-mcp", { context: { mcpServers: () => [slow] } });
  const slowChats = [await slowAgent.chat(), await slowAgent.chat(), await slowAgent.chat()];
  const slowProcesses = await Promise.all(slowChats.map(slowAgent.processOf));
  assert.equal(new Set(slowProcesses).size, 3, "Chats with a slow MCP server never share.");
}

async function ownProcesses(): Promise<void> {
  for (const agent of [
    await open("old-cli", { version: "1.6.0" }),
    await open("switched-off", { context: { providerEnvironment: () => ({ [SHARED_PROCESS]: "0" }) } }),
    await open("default", { context: { providerEnvironment: () => ({ [SHARED_PROCESS]: "" }) } }),
  ]) {
    const chats = [await agent.chat(), await agent.chat()];
    assert.notEqual(await agent.processOf(chats[0] ?? ""), await agent.processOf(chats[1] ?? ""));
  }
}

async function reopenedChat(): Promise<void> {
  const agent = await open("reopened", { context: { providerEnvironment: () => ({ [SHARED_PROCESS]: "" }) } });
  const chats: string[] = [];
  for (let index = 0; index < 6; index += 1) {
    const chat = await agent.chat();
    chats.push(chat);
    await runTurn(agent.client, chat, { ...TURN, text: "hello" });
  }
  const [first = ""] = chats;
  const { reply } = await runTurn(agent.client, first, { ...TURN, text: "again" });
  assert.equal(reply, `answer ${first}`);
  assert.deepEqual(
    (await agent.entries("resume")).map((entry) => entry.sessionId),
    [first],
    "The idle chat opens again.",
  );
  assert.equal(new Set(await Promise.all(chats.map(agent.processOf))).size, 6, "A reopened chat has its own process.");
}

const cliLogs = async () =>
  (await readdir(join(root, "real-gemini", "antigravity-acp", "log"))).filter((name) => name.startsWith("acp-server-"));

async function realCli(executable: string): Promise<void> {
  const answer = (part: ModelPart) =>
    `data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [part] }, finishReason: "STOP" }] })}\n\n`;
  let refusals = 0;
  const gateway = await listen(async (request, response) => {
    const body = await text(request);
    if (!/generateContent/iu.test(request.url ?? "")) {
      const model = {
        name: "models/gemini-3.8-flash",
        displayName: "F",
        supportedGenerationMethods: ["generateContent"],
      };
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ models: [model] }));
      return;
    }
    const { contents = [], tools, systemInstruction } = JSON.parse(body);
    if (JSON.stringify([tools, systemInstruction]).includes(REFUSED_SERVER)) {
      const message = `Unable to submit request because \`mcp_${REFUSED_SERVER}_find\` functionDeclaration is invalid`;
      refusals += 1;
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { code: 400, message, status: "INVALID_ARGUMENT" } }));
      return;
    }
    const last = JSON.stringify(contents.at(-1) ?? "");
    const command = /RUN<([^>]+)>/u.exec(last)?.[1];
    response.writeHead(200, { "content-type": "text/event-stream" });
    if (tools && command && !last.includes("functionResponse"))
      response.end(
        answer({
          functionCall: {
            name: "run_command",
            args: { CommandLine: command, WaitMsBeforeAsync: 10_000, toolSummary: "x" },
          },
        }),
      );
    else response.end(answer({ text: `turns=${body.split("RUN<").length - 1} ${/MARK\w+/u.exec(last)?.[0] ?? ""}` }));
  });
  const refused = await mcpServer(REFUSED_SERVER, 0, ["find"]);
  let offered: McpServerConfig[] = [];
  const client = connect(executable, options["agy-version"] ?? SHARED_VERSION, {
    mcpServers: () => offered,
    accountEnvironment: { GEMINI_HOME: join(root, "real-gemini") },
    providerEnvironment: () => ({ AGY_LLM_GATEWAY_URL: gateway, AGY_LLM_GATEWAY_API_KEY: "test" }),
  });
  client.on("request", (request) => client.respond(request.id, { decision: "accept" }));
  const cwd = join(root, "real");
  await mkdir(cwd, { recursive: true });
  const [first, second] = [await startThread(client, { cwd }), await startThread(client, { cwd })];
  const secondReply = runTurn(client, second, { ...TURN, text: "RUN<sleep 3; echo MARKsecond>" });
  const turn = await beginTurn(client, first, "RUN<sleep 47>");
  await new Promise((wait) => setTimeout(wait, 1_500));
  await stopTurn(client, first, turn);
  const continued = await runTurn(client, first, { ...TURN, text: "RUN<echo MARKfirst>" });
  assert.match(continued.reply, /turns=[2-9].*MARKfirst/u, "The stopped chat keeps its history and runs a command.");
  assert.equal((await cliLogs()).length, 1, "The real CLI runs in one process.");
  assert.match((await secondReply).reply, /MARKsecond/u, "The other chat finishes its command.");
  offered = [refused];
  await startThread(client, { cwd });
  const processes = (await cliLogs()).length;
  const third = await startThread(client, { cwd });
  const recovered = await runTurn(client, third, { ...TURN, text: "RUN<echo MARKthird>" });
  assert.match(recovered.reply, /MARKthird/u, "A chat continues without the MCP server that the model refused.");
  assert.equal(refusals, 1, "The model refused the MCP server one time.");
  const later = await runTurn(client, third, { ...TURN, text: "RUN<echo MARKlater>" });
  assert.match(later.reply, /MARKlater/u, "The refused MCP server stays out of the chat.");
  assert.equal(refusals, 1, "The later message does not offer the refused MCP server.");
  assert.equal((await cliLogs()).length, processes, "The recovered chat stays in the shared process.");
}

async function step(name: string, run: () => Promise<void>): Promise<void> {
  await run();
  report.steps.push(name);
}

try {
  assert.ok(supported, "Windows gives each chat its own process.");
  await Promise.all([
    step("a stop and the next message touch only one chat", stopAndContinue),
    step("a stop that does not finish ends the process", unfinishedStop),
    step("idle chats close, open again, and age the process", idleChats),
    step("a refused sign-in names its cause and keeps the open chats", refusedSignIn),
    step("a chat does not show the failure of another chat", sharedLog),
    step("chats share only with MCP servers that connect quickly", mcpServers),
    step("each chat has its own process by default, with an old CLI, and with the switch off", ownProcesses),
    step("a chat that opens again has its own process by default", reopenedChat),
    ...(options.agy ? [step("the real CLI keeps two chats apart", () => realCli(resolve(options.agy ?? "")))] : []),
  ]);
  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await stopClients(clients);
  for (const server of servers) server.close();
  await rm(root, { recursive: true, force: true });
  process.stdout.write(await writeProviderReport(OUT, report));
}
process.exit();
