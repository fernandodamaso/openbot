import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sourceText, sourceTextValues } from "@openbot/i18n/source";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { McpServerDrop } from "../src/backend/mcp-provider-shapes";
import { type AppServerNotification, getRecord, getString } from "../src/backend/protocol";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { CustomAgentStore } from "../src/main/custom-agent-store";
import { mcpServerConfig } from "./mcp-e2e-support";
import { installFakeAgent, readJsonl, runTurn, stopClients, xorCipher } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-refused-mcp-servers-e2e");

const DYNAMIC_TOOLS = [
  {
    type: "namespace",
    name: "openbot",
    description: "OpenBot tools",
    tools: [{ type: "function", name: "send_message", description: "Send a message", inputSchema: { type: "object" } }],
  },
];

function userServer(name: string) {
  return mcpServerConfig({ id: name, name, transport: "stdio", command: "/bin/sh", args: ["-c", "sleep 120"] });
}

const USER_SERVER = userServer("user_server");
const LONG_NAME = "Lenovo_workstation_in_the_back_office";
const LONG_NAME_IN_HARNESS = "Lenovo_workstation_i_0dfd3bdb";

interface LogLine {
  event: "open" | "prompt";
  method?: string;
  servers?: number;
  names?: string[];
  sessionId?: string | null;
  refused?: boolean;
  toolsNote?: boolean;
}

interface Phase {
  opens: LogLine[];
  prompts: LogLine[];
  reply?: string;
  error?: string | null;
  startError?: string;
}

interface TypedLine {
  method: string;
  types?: string[];
  type?: string;
  value?: string;
  refused: boolean;
}

interface Report {
  passed: boolean;
  typed: Record<string, TypedLine[]>;
  phases: Record<string, Phase>;
  drops?: McpServerDrop[];
  unreachedWarnings?: Record<string, string[]>;
}

const root = await mkdtemp(join(tmpdir(), "openbot-acp-refused-mcp-e2e-"));
const report: Report = { passed: false, typed: {}, phases: {} };
const clients: AgentClient[] = [];
const drops: McpServerDrop[] = [];
const workspace = join(root, "workspace");

async function agentClient(
  name: string,
  http: "false" | "omit",
  error: "refusal" | "other" | "none" = "refusal",
  sessions: "kept" | "lost" = "kept",
): Promise<{ client: AgentClient; log: string }> {
  return customAgent(name, "refused-mcp", { FAKE_HTTP: http, FAKE_ERROR: error, FAKE_SESSIONS: sessions });
}

async function customAgent(
  name: string,
  agent: string,
  env: Readonly<Record<string, string>>,
  command = "fake-acp-agent",
  servers = [USER_SERVER],
): Promise<{ client: AgentClient; log: string }> {
  const executable = join(root, name, command);
  const log = join(root, name, "requests.jsonl");
  await installFakeAgent(executable, agent, { ...env, FAKE_LOG: log });
  const store = new CustomAgentStore({ path: join(root, name, "custom-agents.json"), cipher: xorCipher });
  await runCauseEffect(store.load());
  await runCauseEffect(
    store.save({ id: name.toLowerCase(), name, command: executable, args: [], env: [], usagePrompt: null }),
  );
  const driver = requireProviderDriver("acp");
  const context = {
    apiKey: () => null,
    customProviders: () => [],
    mcpServers: () => servers,
    reportMcpDrops: (_provider: string, dropped: readonly McpServerDrop[]) => drops.push(...dropped),
    customAgents: () => store.configs(),
  };
  const cli = await runCauseEffect(driver.resolveCli());
  const client = driver.createClient(cli, 20_000, context, undefined);
  clients.push(client);
  client.start();
  return { client, log };
}

function chatWarnings(client: AgentClient): string[] {
  const threads: string[] = [];
  client.on("notification", (notification: AppServerNotification) => {
    if (notification.method !== "warning") return;
    const message = getString(notification.params, "message") ?? "";
    assert.ok(sourceTextValues(message, "error.provider.acpToolsUnreached"), "The warning uses the catalog text.");
    threads.push(getString(notification.params, "threadId") ?? "");
  });
  return threads;
}

async function openThread(
  client: AgentClient,
  method: "thread/start" | "thread/resume",
  params: { model: string; threadId?: string; openbotAgentId?: string },
): Promise<string> {
  const response = await runCauseEffect(
    client.request(
      method,
      { cwd: workspace, dynamicTools: DYNAMIC_TOOLS, developerInstructions: "Answer briefly.", ...params },
      (value) => value,
    ),
  );
  const id = getString(getRecord(response, "thread"), "id");
  assert.ok(id, `${method} answers a thread id.`);
  return id;
}

function fromFirstRefusal(opens: readonly LogLine[]): LogLine[] {
  const first = opens.findIndex((line) => line.refused);
  return first < 0 ? [...opens] : opens.slice(first);
}

async function typedLines(name: string, log: string): Promise<TypedLine[]> {
  const lines = await readJsonl<TypedLine>(log);
  report.typed[name] = lines;
  return lines;
}

function stdioTypes(line: TypedLine): string[] {
  return (line.types ?? []).filter((type) => type !== "http");
}

async function startFailure(opening: Promise<string>): Promise<string | null> {
  return opening.then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
}

async function phase(log: string, seen: number, run: () => Promise<Partial<Phase>>): Promise<[Phase, number]> {
  const result = await run();
  const lines = await readJsonl<LogLine>(log);
  const fresh = lines.slice(seen);
  return [
    {
      ...result,
      opens: fresh.filter((line) => line.event === "open"),
      prompts: fresh.filter((line) => line.event === "prompt"),
    },
    lines.length,
  ];
}

try {
  await mkdir(workspace, { recursive: true });
  const first = await agentClient("refused", "false");
  const model = "refused/default";
  let threadId = "";
  const [started, afterStart] = await phase(first.log, 0, async () => {
    threadId = await openThread(first.client, "thread/start", { model });
    const turn = await runTurn(first.client, threadId, { model, text: "Reply with OK only." });
    return { reply: turn.reply, error: turn.error };
  });
  report.phases.started = started;
  assert.deepEqual(
    fromFirstRefusal(started.opens).map((line) => [line.method, line.servers !== 0, line.refused]),
    [
      ["session/new", true, true],
      ["session/new", false, false],
    ],
    "The agent refuses the servers once, and the session opens again without them.",
  );
  assert.equal(started.error, null, "The turn has no error.");
  assert.equal(started.reply, "OK", "The agent answers.");
  assert.deepEqual(
    started.prompts.map((line) => line.toolsNote),
    [true],
    "The instructions tell the model that it has no OpenBot tools.",
  );

  const [second, afterSecond] = await phase(first.log, afterStart, async () => {
    const other = await openThread(first.client, "thread/start", { model });
    const turn = await runTurn(first.client, other, { model, text: "Reply with OK only." });
    return { reply: turn.reply, error: turn.error };
  });
  report.phases.second = second;
  assert.ok(
    second.opens.some((line) => line.method === "session/new"),
    "The second chat opens a session.",
  );
  assert.ok(
    second.opens.every((line) => line.servers === 0 && !line.refused),
    "The same agent process gets no servers again, with no refused request first.",
  );
  assert.equal(second.reply, "OK", "The second chat answers.");

  const restarted = await agentClient("refused", "false");
  const [resumed] = await phase(restarted.log, afterSecond, async () => {
    const id = await openThread(restarted.client, "thread/resume", { threadId, model });
    assert.equal(id, threadId, "The resumed thread keeps its id.");
    const turn = await runTurn(restarted.client, id, { model, text: "Reply with OK only." });
    return { reply: turn.reply, error: turn.error };
  });
  report.phases.resumed = resumed;
  assert.deepEqual(
    fromFirstRefusal(resumed.opens).map((line) => [line.method, line.servers !== 0, line.sessionId]),
    [
      ["session/resume", true, started.prompts[0]?.sessionId],
      ["session/resume", false, started.prompts[0]?.sessionId],
    ],
    "A resume after a restart opens the same session again without the servers.",
  );
  assert.equal(resumed.error, null, "The resumed turn has no error.");
  assert.equal(resumed.reply, "OK", "The resumed chat answers.");

  const forgetful = await agentClient("refused", "false", "refusal", "lost");
  const [lost] = await phase(forgetful.log, (await readJsonl<LogLine>(forgetful.log)).length, async () => {
    const failed = await startFailure(openThread(forgetful.client, "thread/resume", { threadId, model }));
    assert.ok(failed, "A session that the agent lost does not open again.");
    return { startError: failed };
  });
  report.phases.lost = lost;
  assert.match(
    lost.startError ?? "",
    /session not found/iu,
    "A session that the agent lost is reported as missing, not as a refusal of MCP servers.",
  );

  const unchanged = await agentClient("unchanged", "omit");
  const [control] = await phase(unchanged.log, 0, async () => {
    const failed = await startFailure(openThread(unchanged.client, "thread/start", { model: "unchanged/default" }));
    assert.ok(failed, "An agent that does not say that it refuses HTTP servers keeps the error.");
    return { startError: failed };
  });
  report.phases.control = control;
  assert.deepEqual(
    fromFirstRefusal(control.opens).map((line) => [line.method, line.servers !== 0]),
    [["session/new", true]],
    "OpenBot does not open the session again for an agent that does not report http: false.",
  );

  const otherError = await agentClient("other", "false", "other");
  const [other] = await phase(otherError.log, 0, async () => {
    const failed = await startFailure(openThread(otherError.client, "thread/start", { model: "other/default" }));
    assert.ok(failed, "An error that does not name MCP servers stays an error.");
    return { startError: failed };
  });
  report.phases.other = other;
  assert.deepEqual(
    fromFirstRefusal(other.opens).map((line) => [line.method, line.servers !== 0]),
    [["session/new", true]],
    "OpenBot does not open the session again for an error that is not a refusal of MCP servers.",
  );

  const quiet = await agentClient("unreached", "omit", "none");
  const quietModel = "unreached/default";
  const quietWarnings = chatWarnings(quiet.client);
  const chats = [
    { openbotAgentId: "agent-a", threadId: "" },
    { openbotAgentId: "agent-a", threadId: "" },
    { openbotAgentId: "agent-b", threadId: "" },
  ];
  for (const chat of chats)
    chat.threadId = await openThread(quiet.client, "thread/start", {
      model: quietModel,
      openbotAgentId: chat.openbotAgentId,
    });
  const [unreached, afterUnreached] = await phase(quiet.log, 0, async () => {
    for (const { threadId } of [...chats, ...chats, ...chats]) {
      const turn = await runTurn(quiet.client, threadId, { model: quietModel, text: "Reply with OK only." });
      assert.deepEqual([turn.reply, turn.error], ["OK", null], "The warning does not fail the turn.");
    }
    return {};
  });
  report.phases.unreached = unreached;
  assert.ok(
    unreached.opens.some((line) => line.method === "session/resume"),
    "OpenBot closes an idle chat and opens its session again.",
  );
  await runCauseEffect(quiet.client.stop());
  const woken = await agentClient("unreached", "omit", "none");
  const wokenWarnings = chatWarnings(woken.client);
  const [reopened] = await phase(woken.log, afterUnreached, async () => {
    for (const chat of chats) {
      await openThread(woken.client, "thread/resume", { ...chat, model: quietModel });
      await runTurn(woken.client, chat.threadId, { model: quietModel, text: "Reply with OK only." });
    }
    const fresh = await openThread(woken.client, "thread/start", { model: quietModel, openbotAgentId: "agent-a" });
    await runTurn(woken.client, fresh, { model: quietModel, text: "Reply with OK only." });
    return {};
  });
  report.phases.unreachedReopened = reopened;
  report.unreachedWarnings = { firstProcess: quietWarnings, secondProcess: wokenWarnings };
  assert.deepEqual(
    quietWarnings,
    [chats[0]?.threadId, chats[2]?.threadId],
    "Each agent shows the warning once, also with more sessions that take turns.",
  );
  assert.deepEqual(wokenWarnings, [], "A new agent process or session does not show the warning again.");

  report.drops = drops;
  const refusedDrops = drops.filter((drop) => drop.name === "OpenBot");
  assert.ok(refusedDrops.length > 0, "The user is told that the agent works without OpenBot's tools.");
  for (const drop of refusedDrops) {
    assert.equal(drop.reason, "failed_in_provider");
    assert.ok(
      sourceTextValues(drop.detail, "error.provider.acpRefusesOpenBotTools"),
      "The note uses the catalog text.",
    );
  }

  const offlineEnv = {
    FAKE_HTTP: "true",
    FAKE_OFFLINE: JSON.stringify({ notion: "notion", [LONG_NAME]: LONG_NAME_IN_HARNESS }),
  };
  const apps = [userServer("notion"), USER_SERVER, userServer(LONG_NAME)];
  const appNames = apps.map((app) => app.name);
  const ownAnd = (names: readonly string[]) => [...names, "openbot"];
  const harness = await customAgent("Harness", "refused-mcp", offlineEnv, "dsh", apps);
  const harnessModel = "harness/default";
  const dropsBefore = drops.length;
  let harnessThread = "";
  const [offline, afterOffline] = await phase(harness.log, 0, async () => {
    harnessThread = await openThread(harness.client, "thread/start", { model: harnessModel });
    const turn = await runTurn(harness.client, harnessThread, { model: harnessModel, text: "Reply with OK only." });
    return { reply: turn.reply, error: turn.error };
  });
  report.phases.offline = offline;
  assert.deepEqual([offline.reply, offline.error], ["OK", null], "The chat answers while two apps are offline.");
  assert.deepEqual(
    fromFirstRefusal(offline.opens).map((line) => [line.method, line.names]),
    [
      ["session/new", ownAnd(appNames)],
      ["session/new", ownAnd(["user_server", LONG_NAME])],
      ["session/new", ownAnd(["user_server"])],
    ],
    "Only the apps that DeepSeek Harness names are left out, one at a time.",
  );
  assert.deepEqual(
    drops.slice(dropsBefore).map((drop) => [drop.name, drop.reason]),
    [
      ["notion", "failed_to_start"],
      [LONG_NAME, "failed_to_start"],
    ],
    "The user is told which apps did not start, with their saved names.",
  );

  const harnessAgain = await customAgent("Harness", "refused-mcp", offlineEnv, "dsh", apps);
  const [offlineResumed] = await phase(harnessAgain.log, afterOffline, async () => {
    await openThread(harnessAgain.client, "thread/resume", { threadId: harnessThread, model: harnessModel });
    const turn = await runTurn(harnessAgain.client, harnessThread, {
      model: harnessModel,
      text: "Reply with OK only.",
    });
    return { reply: turn.reply, error: turn.error };
  });
  report.phases.offlineResumed = offlineResumed;
  assert.deepEqual([offlineResumed.reply, offlineResumed.error], ["OK", null], "The resumed chat answers.");
  assert.deepEqual(
    fromFirstRefusal(offlineResumed.opens).map((line) => [line.method, line.names?.length, line.sessionId]),
    [4, 3, 2].map((count) => ["session/resume", count, offline.prompts[0]?.sessionId]),
    "A saved chat keeps its session when its apps are offline.",
  );

  const typed = await customAgent("Tagger", "typed-requests", { FAKE_MODE: "typed" });
  let taggedThread = "";
  for (const chat of ["first", "second"]) {
    taggedThread = await openThread(typed.client, "thread/start", { model: "tagger/deep" });
    const turn = await runTurn(typed.client, taggedThread, { model: "tagger/deep", text: "Reply with OK only." });
    assert.equal(turn.error, null, `The ${chat} chat of an agent that needs types has no error.`);
    assert.equal(turn.reply, "OK", `The ${chat} chat of an agent that needs types answers.`);
  }
  const tagged = await typedLines("typed", typed.log);
  assert.ok(
    tagged.some((line) => line.method === "session/new" && !line.refused && stdioTypes(line).includes("stdio")),
    "The agent gets the user's stdio server with a type.",
  );
  assert.ok(
    tagged.some((line) => line.type === "id" && line.value === "deep" && !line.refused),
    "The agent gets the model change with a type.",
  );

  const lostTyped = await customAgent("Tagger", "typed-requests", { FAKE_MODE: "typed", FAKE_SESSIONS: "lost" });
  assert.match(
    (await startFailure(
      openThread(lostTyped.client, "thread/resume", { threadId: taggedThread, model: "tagger/deep" }),
    )) ?? "",
    /session not found/iu,
    "A session that the agent lost is reported as missing, not as a refused request.",
  );

  const classic = await customAgent("Plainer", "typed-requests", { FAKE_MODE: "classic" });
  const plainThread = await openThread(classic.client, "thread/start", { model: "plainer/deep" });
  const plainTurn = await runTurn(classic.client, plainThread, { model: "plainer/deep", text: "Reply with OK only." });
  assert.equal(plainTurn.reply, "OK", "An agent that needs no types answers.");
  const plain = await typedLines("classic", classic.log);
  assert.ok(
    plain.some((line) => stdioTypes(line).length > 0),
    "The agent gets the user's stdio server.",
  );
  assert.ok(
    plain.every((line) => (line.type ?? "none") === "none" && stdioTypes(line).every((type) => type === "none")),
    "An agent that accepts the first request never gets a type.",
  );

  const refusing = await customAgent("Gatekeeper", "typed-requests", { FAKE_MODE: "refusing" });
  assert.equal(
    await startFailure(openThread(refusing.client, "thread/start", { model: "gatekeeper/deep" })),
    sourceText("error.provider.customAgentRequestRefused", { agent: "Gatekeeper" }),
    "A refused session start has a plain message.",
  );
  assert.deepEqual(
    (await typedLines("refusing", refusing.log)).filter((line) => line.refused).map(stdioTypes),
    [["none"], ["stdio"]],
    "OpenBot sends the refused request once more, with types.",
  );

  const noHttp = await customAgent("Bouncer", "typed-requests", { FAKE_MODE: "refusing", FAKE_HTTP: "false" });
  const bareThread = await openThread(noHttp.client, "thread/start", { model: "bouncer/deep" });
  const bareTurn = await runTurn(noHttp.client, bareThread, { model: "bouncer/deep", text: "Reply with OK only." });
  assert.equal(bareTurn.reply, "OK", "An agent that refuses the typed servers too still chats without them.");
  assert.deepEqual(
    (await typedLines("refusing-no-http", noHttp.log)).filter((line) => line.refused).map(stdioTypes),
    [["none"], ["stdio"]],
    "OpenBot tries the types before it opens the session without servers.",
  );

  const hermes = await customAgent("Harbor", "hermes-refused-start", {}, "hermes");
  const hermesModel = "harbor/default";
  const hermesWarnings: string[] = [];
  hermes.client.on("notification", (notification: AppServerNotification) => {
    if (notification.method === "warning") hermesWarnings.push(getString(notification.params, "message") ?? "");
  });
  let seen = 0;
  const hermesTurn = async (key: string, text: string) => {
    const thread = await openThread(hermes.client, "thread/start", { model: hermesModel });
    const before = drops.length;
    const [result, lines] = await phase(hermes.log, seen, async () => {
      const turn = await runTurn(hermes.client, thread, { model: hermesModel, text, timeoutMs: 30_000 });
      return { reply: turn.reply, error: turn.error };
    });
    seen = lines;
    report.phases[key] = result;
    return { ...result, drops: drops.slice(before) };
  };
  const repeated = await hermesTurn("hermesAppDown", "Reply with OK only.");
  assert.equal(repeated.error, null, "A Hermes turn that did not start because an app is down has no error.");
  assert.equal(repeated.reply, "OK", "The chat shows only the answer, not the Hermes notice or the old history.");
  assert.equal(repeated.prompts.length, 2, "OpenBot sends the message again once.");
  assert.deepEqual(
    repeated.drops.map((drop) => [drop.name, drop.reason]),
    [[USER_SERVER.name, "failed_in_provider"]],
    "The user is told which app the chat does not have.",
  );
  const refusedAgain = await hermesTurn("hermesAlwaysRefuses", "ALWAYS-REFUSE");
  assert.equal(refusedAgain.error, sourceText("error.provider.hermesTurnFailed"), "A second refusal fails the turn.");
  assert.equal(refusedAgain.prompts.length, 2, "OpenBot repeats a refused message only once.");
  const worked = await hermesTurn("hermesFailsAfterTool", "RUN-TOOL");
  assert.equal(worked.error, sourceText("error.provider.hermesTurnFailed"), "A failure after a tool call stays.");
  assert.equal(worked.prompts.length, 1, "OpenBot does not repeat a message that already ran a tool.");
  const reported = await hermesTurn("hermesReportsReason", "PROVIDER-SAID");
  assert.match(reported.error ?? "", /Upstream closed the stream/u, "The error shows what the provider said.");
  assert.equal(reported.prompts.length, 1, "OpenBot does not repeat a message that reached the model provider.");
  assert.deepEqual(hermesWarnings, [], "The opened chat has OpenBot's tools, so there is no warning.");

  report.passed = true;
} finally {
  await stopClients(clients);
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
