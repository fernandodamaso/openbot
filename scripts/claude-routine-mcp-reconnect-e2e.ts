import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { createOpenBotLogger } from "@openbot/logging";
import { Deferred, Effect } from "effect";
import { getArray, getString } from "../src/backend/protocol";
import { observedQuery } from "./claude-agent-harness";
import { answerMcp, mcpServerConfig, rpcRequest, signedInMcpOAuth } from "./mcp-e2e-support";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { idleAgentBrowser, listenLocally, runTurn, startThread } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-routine-mcp-reconnect-e2e");
const APP_NAME = "calendar";
const APP_TOOL = `mcp__${APP_NAME}__list_events`;
const MODEL = "claude-haiku-5-5";
const AGENT_ID = "agent-e2e";
const OUTAGE_MS = 8_000;
const FULL_WAIT_MS = 30_000;
const NO_WAIT_MS = 5_000;
const STOP_AFTER_MS = 3_000;
const QUICK_REOPENS = 5;
const ONE_TRY_MS = 10_000;
const SLOW_START_MS = 7_000;
const LATE_START_MS = 25_000;

type AppState = "ready" | "renewal-fails" | "down" | "silent" | "slow" | "late" | "refused" | "signed-out";

const root = await mkdtemp(join(tmpdir(), "openbot-claude-routine-mcp-"));
const requests: { body: string; at: number }[] = [];
const CALLS_APP = "CALL-THE-APP";
let calledApp = 0;
const model = await listenLocally(
  createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString("utf8");
    if (!request.url?.startsWith("/v1/messages") || request.url.includes("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
      return;
    }
    if (getArray(JSON.parse(body), "tools").length > 0) requests.push({ body, at: Date.now() });
    const messages = getArray(JSON.parse(body), "messages").map((message) => JSON.stringify(message));
    const asked = messages.findLastIndex((message) => /PROMPT-|CALL-THE-APP/u.test(message));
    const callsApp =
      messages[asked]?.includes(CALLS_APP) === true &&
      !messages.slice(asked + 1).some((message) => message.includes("tool_result"));
    if (callsApp) calledApp += 1;
    answerModel(response, callsApp);
  }),
);

process.env.OPENBOT_CLAUDE_PATH ??= join(homedir(), ".local", "bin", "claude");
process.env.HOME = join(root, "home");
process.env.CLAUDE_CONFIG_DIR = join(root, "home", ".claude");
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${model.port}`;
process.env.ANTHROPIC_API_KEY = "sk-ant-e2e";
process.env.ENABLE_TOOL_SEARCH = "false";
process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
await mkdir(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
await mkdir(OUT, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { McpGateway } = await import("../src/backend/agent/mcp-gateway");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { resolveClaudeCli } = await import("../src/backend/cli");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { toMcpOperationError } = await import("../src/backend/mcp-effects");
const { McpServerStore } = await import("../src/backend/mcp-server-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { NO_PROVIDER_CREDENTIALS } = await import("../src/backend/provider-drivers");
const cli = await runCauseEffect(resolveClaudeCli());

function answerModel(response: ServerResponse, callsApp: boolean): void {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const message = { id: `msg_${crypto.randomUUID()}`, type: "message", role: "assistant", model: MODEL, content: [] };
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of [
    { type: "message_start", message: { ...message, stop_reason: null, stop_sequence: null, usage } },
    {
      type: "content_block_start",
      index: 0,
      content_block: callsApp
        ? { type: "tool_use", id: `toolu_${crypto.randomUUID()}`, name: APP_TOOL, input: {} }
        : { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: callsApp ? { type: "input_json_delta", partial_json: "{}" } : { type: "text_delta", text: "Done." },
    },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: callsApp ? "tool_use" : "end_turn", stop_sequence: null }, usage },
    { type: "message_stop" },
  ])
    response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  response.end();
}

const askedModel = (prompt: string) => requests.find(({ body }) => body.includes(prompt));
const hasTool = (prompt: string) => {
  const request = askedModel(prompt);
  assert.ok(request, `the model got the prompt ${prompt}`);
  return getArray(JSON.parse(request.body), "tools").some((tool) => getString(tool, "name") === APP_TOOL);
};

const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function until(what: string, ready: () => boolean, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  while (!ready()) {
    if (Date.now() > end) throw new Error(`Timed out: ${what}.`);
    await delay(50);
  }
}

async function openApp(name: string, first: AppState) {
  let state = first;
  let asksForSignIn = false;
  let appRequests = 0;
  const methods: string[] = [];
  const configFiles: string[] = [];
  const app = await listenLocally(
    createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      appRequests += 1;
      if (state === "down") return void request.socket.destroy();
      if (state === "refused") return void response.writeHead(400).end();
      if (state === "silent") return;
      if (state !== "ready" && state !== "slow" && state !== "late")
        return void response.writeHead(401, { "www-authenticate": "Bearer" }).end();
      if (request.method !== "POST") return void response.writeHead(405).end();
      const message = rpcRequest.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      methods.push(message.method);
      if (state === "slow" && message.method === "initialize") await delay(SLOW_START_MS);
      if (state === "late" && message.method === "initialize") await delay(LATE_START_MS);
      answerMcp(response, message, APP_NAME, [
        { name: "list_events", inputSchema: { type: "object", properties: {} } },
      ]);
    }),
  );
  const directory = join(root, name);
  const workspace = join(directory, "workspace");
  await mkdir(workspace, { recursive: true });
  const appDatabase = new OpenBotDatabase(join(directory, "apps"));
  await runCauseEffect(appDatabase.initialize());
  const servers = new McpServerStore(appDatabase);
  servers.save(mcpServerConfig({ name: APP_NAME, url: `http://127.0.0.1:${app.port}/mcp` }));
  const gateway = new McpGateway({
    servers,
    credentials: {
      ...NO_PROVIDER_CREDENTIALS,
      mcpOAuth: signedInMcpOAuth({
        signedIn: () => state !== "signed-out",
        hasSignIn: () => first !== "refused",
        asksForSignIn: () => asksForSignIn,
      }),
    },
    computerUseMcpServer: () => null,
    logger: createOpenBotLogger("mcp-gateway", () => undefined),
    agents: () => [{ id: AGENT_ID, name: "Routine e2e" }],
    hooks: { emitError: () => undefined, refreshAllAgentRuntimes: () => Effect.void },
  });
  const newClient = () =>
    new ClaudeAgentClient(
      cli,
      observedQuery(
        () => undefined,
        (options) => {
          configFiles.push(options.extraArgs?.["mcp-config"] ?? "none");
          return options;
        },
      ),
      60_000,
      () => servers.list(),
      undefined,
      undefined,
      (config, agentId) => gateway.endpoint(config, agentId).pipe(toMcpOperationError),
      join(directory, "state"),
    );
  return {
    directory,
    workspace,
    newClient,
    setState: (next: AppState) => {
      state = next;
    },
    askForSignIn: () => {
      asksForSignIn = true;
    },
    requests: () => appRequests,
    calls: () => methods.filter((method) => method === "tools/call").length,
    configFiles,
    recoverAfter: (ms: number) => void setTimeout(() => (state = "ready"), ms),
    close: app.close,
  };
}

type App = Awaited<ReturnType<typeof openApp>>;

async function withClient<T>(
  name: string,
  first: AppState,
  run: (client: ReturnType<typeof openClient>) => Promise<T>,
) {
  const app = await openApp(name, first);
  const current = openClient(name, app);
  try {
    return await run(current);
  } finally {
    await runCauseEffect(current.client.stop()).catch(() => undefined);
    await app.close();
  }
}

function openClient(name: string, app: App) {
  const client = app.newClient();
  client.on("request", (request) => client.respond(request.id, { decision: "accept" }));
  client.start();
  let prompts = 0;
  return {
    app,
    client,
    open: (params: { persistSession?: false } = {}) =>
      startThread(client, { cwd: app.workspace, model: MODEL, developerInstructions: "Answer.", ...params }),
    connectMs: async (thread: string) => {
      const startedAt = Date.now();
      await runCauseEffect(client.connectMcpServers(thread));
      return Date.now() - startedAt;
    },
    turnHasTool: async (thread: string) => {
      prompts += 1;
      const prompt = `PROMPT-${name}-${prompts}.`;
      const turn = await runTurn(client, thread, { text: prompt, timeoutMs: 60_000 });
      assert.equal(turn.status, "completed", `${name}: the turn ends`);
      return hasTool(prompt);
    },
  };
}

const within = (value: number, low: number, high: number, what: string) =>
  assert.ok(value >= low && value < high, `${what}: ${value} ms is not from ${low} to ${high} ms`);

const shortOutage = (state: AppState) =>
  withClient(`short-${state}`, state, async ({ app, open, connectMs, turnHasTool }) => {
    const thread = await open();
    app.recoverAfter(OUTAGE_MS);
    const waitMs = await connectMs(thread);
    within(waitMs, NO_WAIT_MS, FULL_WAIT_MS, "the wait ends when the app is back");
    assert.equal(await turnHasTool(thread), true, "the run has the app");
    return { waitMs };
  });

const staysAway = (state: AppState) =>
  withClient(`away-${state}`, state, async ({ app, open, connectMs, turnHasTool }) => {
    const thread = await open();
    const waitMs = await connectMs(thread);
    within(waitMs, FULL_WAIT_MS - 1_000, FULL_WAIT_MS + 5_000, "the first run waits 30 s at most");
    assert.equal(await turnHasTool(thread), false, "the run starts without the app");
    const nextWaitMs = await connectMs(await open());
    within(nextWaitMs, 0, ONE_TRY_MS + 2_500, "the next run makes one try");
    app.setState("ready");
    const recovered = await open();
    await connectMs(recovered);
    assert.equal(await turnHasTool(recovered), true, "a run after the recovery has the app");
    if (state === "silent") {
      app.setState("silent");
      await connectMs(await open());
      app.setState("slow");
      const slow = await open();
      await connectMs(slow);
      assert.equal(await turnHasTool(slow), true, "a slow app that was left down gets its one try");
    }
    app.setState("renewal-fails");
    const again = await open();
    app.recoverAfter(OUTAGE_MS);
    const waitAfterRecoveryMs = await connectMs(again);
    within(waitAfterRecoveryMs, NO_WAIT_MS, FULL_WAIT_MS, "an app that connected again gets the full wait");
    return { waitMs, nextWaitMs, waitAfterRecoveryMs };
  });

const stoppedWait = (state: AppState) =>
  withClient(`stopped-${state}`, state, async ({ client, open }) => {
    const thread = await open();
    const stopped = Deferred.makeUnsafe<void>();
    setTimeout(() => Deferred.doneUnsafe(stopped, Effect.void), STOP_AFTER_MS);
    const startedAt = Date.now();
    await runCauseEffect(
      Effect.raceFirst(Deferred.await(stopped), Effect.interruptible(client.connectMcpServers(thread))),
    );
    const waitMs = Date.now() - startedAt;
    within(waitMs, STOP_AFTER_MS - 500, STOP_AFTER_MS + 3_000, "Stop ends the wait");
    return { waitMs };
  });

const cases: Record<string, () => Promise<unknown>> = {
  "a failed renewal at the start": () => shortOutage("renewal-fails"),
  "an app that is down at the start": () => shortOutage("down"),
  "an app that stays down": () => staysAway("down"),
  "an app that never answers": () => staysAway("silent"),
  "a connected app": () =>
    withClient("connected", "ready", async ({ open, connectMs, turnHasTool }) => {
      const thread = await open();
      const waitMs = await connectMs(thread);
      within(waitMs, 0, NO_WAIT_MS, "a connected app adds no wait");
      assert.equal(await turnHasTool(thread), true, "the run has the app");
      return { waitMs };
    }),
  "an ended sign-in": () =>
    withClient("signed-out", "signed-out", async ({ open, connectMs }) => {
      const waitMs = await connectMs(await open());
      within(waitMs, 0, NO_WAIT_MS, "an ended sign-in adds no wait");
      return { waitMs };
    }),
  "an app that needs a sign-in now": () =>
    withClient("withheld", "refused", async ({ app, open, connectMs, turnHasTool }) => {
      const thread = await open();
      assert.equal(await turnHasTool(thread), false, "the first connection of Claude ended with a refusal");
      app.askForSignIn();
      const before = app.requests();
      const waitMs = await connectMs(thread);
      within(waitMs, 0, NO_WAIT_MS, "the run does not wait for the sign-in");
      assert.equal(app.requests(), before, "the app gets no unsigned request");
      return { waitMs };
    }),
  "a chat": () =>
    withClient("chat", "down", async ({ open, turnHasTool }) => {
      const thread = await open();
      const startedAt = Date.now();
      assert.equal(await turnHasTool(thread), false, "the chat starts without the app");
      const turnMs = Date.now() - startedAt;
      within(turnMs, 0, NO_WAIT_MS + 5_000, "a chat does not wait");
      return { turnMs };
    }),
  "a session that closed while idle": () =>
    withClient("idle", "ready", async ({ app, client, open, connectMs, turnHasTool }) => {
      const thread = await open();
      assert.equal(await turnHasTool(thread), true, "the first run has the app");
      await runCauseEffect(client.releaseIdleThreads());
      app.setState("renewal-fails");
      app.recoverAfter(OUTAGE_MS);
      const waitMs = await connectMs(thread);
      assert.equal(await turnHasTool(thread), true, "the run in the reopened session has the app");
      return { waitMs };
    }),
  "a chat that reopens with a late app": () =>
    withClient("late", "ready", async ({ app, client, open, connectMs, turnHasTool }) => {
      const thread = await open();
      assert.equal(await turnHasTool(thread), true, "the first turn has the app");
      await runCauseEffect(client.releaseIdleThreads());
      app.setState("late");
      assert.equal(await turnHasTool(thread), true, "a reopened chat has the app");
      await runCauseEffect(client.releaseIdleThreads());
      const startedAt = Date.now();
      assert.equal(await turnHasTool(thread), true, "a close during the start of the app keeps its tools");
      const turnMs = Date.now() - startedAt;
      within(turnMs, 0, SLOW_START_MS, "the turn does not wait for the app");
      const waitMs = await connectMs(thread);
      within(turnMs + waitMs, LATE_START_MS - 1_000, FULL_WAIT_MS + 5_000, "a routine run waits for the real app");
      return { turnMs, waitMs };
    }),
  "a call that Stop ends while its app starts": () =>
    withClient("stopped-call", "ready", async ({ app, client, open, connectMs, turnHasTool }) => {
      const thread = await open();
      assert.equal(await turnHasTool(thread), true, "the first turn has the app");
      const callApp = () => runTurn(client, thread, { text: CALLS_APP, timeoutMs: 60_000 });
      const reopen = async () => {
        await runCauseEffect(client.releaseIdleThreads());
        app.setState("slow");
        const asked = calledApp;
        const turn = callApp();
        await until("the model calls the app", () => calledApp > asked);
        return turn;
      };
      assert.equal((await reopen()).status, "completed");
      assert.equal(app.calls(), 1, "a call waits for the app");
      const stoppedTurn = reopen();
      const asked = calledApp;
      await until("the second call", () => calledApp > asked);
      await delay(STOP_AFTER_MS / 2);
      const startedAt = Date.now();
      await runCauseEffect(client.request("turn/interrupt", { threadId: thread }, (value) => value));
      const stopped = await stoppedTurn;
      const stopMs = Date.now() - startedAt;
      assert.notEqual(stopped.status, "completed", "Stop ends the turn");
      await connectMs(thread);
      await delay(STOP_AFTER_MS / 2);
      assert.equal(app.calls(), 1, "the app does not get the stopped call");
      assert.equal((await callApp()).status, "completed");
      assert.equal(app.calls(), 2, "a later call reaches the app");
      return { stopMs, status: stopped.status };
    }),
  "a chat that reopens while its app is down": () =>
    withClient("reopened-down", "ready", async ({ app, client, open, turnHasTool }) => {
      const failed: string[] = [];
      client.on("notification", ({ method, params }) => {
        if (method === "mcpServer/startupStatus/updated") failed.push(getString(params, "name") ?? "");
      });
      const thread = await open();
      assert.equal(await turnHasTool(thread), true, "the first turn has the app");
      await runCauseEffect(client.releaseIdleThreads());
      app.setState("down");
      await turnHasTool(thread);
      await until("the notice about the app", () => failed.includes(APP_NAME));
      app.setState("ready");
      await runCauseEffect(client.connectMcpServers(thread));
      assert.equal(await turnHasTool(thread), true, "the app is back after its outage");
      return { notices: failed.length };
    }),
  "a session that reopens at once": () =>
    withClient("reopened", "ready", async ({ app, client, open, turnHasTool }) => {
      const thread = await open();
      assert.equal(await turnHasTool(thread), true, "the first turn has the app");
      for (let reopen = 1; reopen <= QUICK_REOPENS; reopen += 1) {
        await runCauseEffect(client.releaseIdleThreads());
        assert.equal(await turnHasTool(thread), true, `turn ${reopen} after a reopen has the app`);
      }
      assert.equal(app.configFiles.length, QUICK_REOPENS + 1, "each reopen starts Claude again");
      assert.deepEqual([...new Set(app.configFiles)], [join(app.directory, "state", "claude-mcp", `${thread}.json`)]);
      await runCauseEffect(client.stop());
      assert.deepEqual(await readdir(join(app.directory, "state", "claude-mcp")), [], "no file with the apps stays");
      return { starts: app.configFiles.length };
    }),
  "a one-run session": () =>
    withClient("one-run", "down", async ({ open, connectMs }) => {
      const startedAt = Date.now();
      const thread = await open({ persistSession: false });
      const openMs = Date.now() - startedAt;
      within(openMs, 0, NO_WAIT_MS + 5_000, "the session opens with no wait of its own");
      const waitMs = await connectMs(thread);
      within(waitMs, FULL_WAIT_MS - 1_000, FULL_WAIT_MS + 5_000, "the run waits one time");
      return { openMs, waitMs };
    }),
  "a wait that Stop ends": () => stoppedWait("down"),
  "a try with no answer that Stop ends": () => stoppedWait("silent"),
  "a routine of an agent": () =>
    withRoutine("service", async ({ app, agents, target, instruction }) => {
      app.setState("renewal-fails");
      app.recoverAfter(OUTAGE_MS);
      const startedAt = Date.now();
      const run = await runCauseEffect(agents.testRoutine(target));
      await until("the routine run to end", () => statusOf(agents, target, run.id) === "succeeded");
      assert.equal(hasTool(instruction), true, "the routine run has the app");
      return { startMs: (askedModel(instruction)?.at ?? 0) - startedAt };
    }),
  "a routine that a person stops": () =>
    withRoutine("service-stop", async ({ app, agents, target, instruction }) => {
      app.setState("down");
      const run = await runCauseEffect(agents.testRoutine(target));
      await delay(STOP_AFTER_MS);
      const startedAt = Date.now();
      await runCauseEffect(agents.stopRoutineRun({ ...target, runId: run.id }));
      await until("the routine run to stop", () => !["queued", "running"].includes(statusOf(agents, target, run.id)));
      const stopMs = Date.now() - startedAt;
      within(stopMs, 0, 12_000, "Stop does not wait for the app");
      assert.equal(askedModel(instruction), undefined, "the stopped run does not reach the model");
      return { stopMs, status: statusOf(agents, target, run.id) };
    }),
};

type Agents = InstanceType<typeof AgentService>;
interface RoutineTarget {
  agentId: string;
  routineId: string;
}

const statusOf = (agents: Agents, target: RoutineTarget, runId: string): string =>
  agents.listRoutineRuns(target).find((run) => run.id === runId)?.status ?? "missing";

async function withRoutine<T>(
  name: string,
  run: (service: { app: App; agents: Agents; target: RoutineTarget; instruction: string }) => Promise<T>,
) {
  const app = await openApp(name, "ready");
  const userData = join(app.directory, "user-data");
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, app.workspace, database);
  const agents = new AgentService({
    store,
    mailbox: new MailboxStore(userData, store.sharedRoot, store.database),
    browser: idleAgentBrowser,
    preferredProvider: "claude",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
    clientFactory: () => new ClaudeStandIn(app.newClient(), MODEL),
  });
  try {
    await runCauseEffect(agents.initialize());
    const agent = await runCauseEffect(
      agents.createAgent({
        name: "Planner",
        description: "Plans the day.",
        avatarSeed: name,
        avatarHue: null,
        initialMessage: "Hello.",
        provider: "claude",
        model: MODEL,
      }),
    );
    await until("the first turn to end", () =>
      agents.listQueue(agent.id).deliveries.every(({ status }) => !["queued", "starting", "running"].includes(status)),
    );
    const instruction = `INSTRUCTION-${name}.`;
    const routine = agents.createRoutine({
      agentId: agent.id,
      name: "Morning plan",
      instruction,
      active: true,
      timezone: "UTC",
      schedule: { kind: "once", date: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), time: "09:00" },
      missedPolicy: "run-once",
    });
    return await run({ app, agents, target: { agentId: agent.id, routineId: routine.id }, instruction });
  } finally {
    await runCauseEffect(agents.stop()).catch(() => undefined);
    database.close();
    await app.close();
  }
}

const results = await Promise.all(
  Object.entries(cases).map(async ([name, run]) => {
    try {
      return { name, passed: true, measured: await run() };
    } catch (error) {
      return { name, passed: false, error: error instanceof Error ? error.message : String(error) };
    }
  }),
);
await model.close();
await rm(root, { recursive: true, force: true });
const report = { date: new Date().toISOString(), claude: cli.version, results };
await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exit(results.every(({ passed }) => passed) ? 0 : 1);
