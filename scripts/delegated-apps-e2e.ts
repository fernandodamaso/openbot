import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentPromptQuestion } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { z } from "zod";
import { getArray, getString } from "../src/backend/protocol";
import { type E2eStep, makeStep } from "./e2e-report";
import { answerMcp, json, mcpServerConfig, rpcRequest } from "./mcp-e2e-support";
import { CODE_MODE_MODEL } from "./provider-fakes/codex-code-mode-model";
import { idleAgentBrowser, listenLocally, modelMessage, modelStreamServer } from "./provider-fakes/host";
import { waitFor, waitForIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/delegated-apps-e2e");
const CODEX_MODEL = "delegation-model";
const CLAUDE_MODEL = "claude-haiku-5-5";
const APP = "notes";
const TOOL = "create_note";
const CHANGE_MARKED_HARMLESS = "pin_note";
const READ_TOOL = "list_notes";
const NO_ANSWER = "say-nothing";
const TOOL_OF_ROLE: Record<string, string> = {
  implementation: CHANGE_MARKED_HARMLESS,
  review: CHANGE_MARKED_HARMLESS,
  test: READ_TOOL,
  design: NO_ANSWER,
};
const NOTE_KEY = `sk-ant-api03-${"q7Rt".repeat(20)}`;
const NAMED_KEY = "zq81kfpw93jdkA";
const NOTE = {
  text: "Buy milk [open](https://example.com/x)",
  tags: ["shop", "home"],
  api_note: `key ${NOTE_KEY}`,
  api_key: NAMED_KEY,
  login: { client_secret: NAMED_KEY },
  body: "long ".repeat(400),
};
const CODEX_APP = `mcp__openbot_${APP}`;
const CLAUDE_TOOL = `mcp__${APP}__${TOOL}`;
const DELEGATE = "DELEGATE-TO";
const CHILD_TASK = "SAVE-THE-NOTE";
const DECISION = "mcp-elicitation-decision";
const WAIT_MS = 20_000;
const SLOW_START_MS = 1_500;

const modelRequest = z.record(z.string(), z.unknown());
const root = await mkdtemp(join(tmpdir(), "openbot-delegated-apps-"));
const home = join(root, "home");
const codexHome = join(home, ".codex");
const appCalls: string[] = [];
let appStartDelayMs = 0;
const childOffers: { provider: string; hasApp: boolean; openBotTools: boolean }[] = [];
const childResults: string[] = [];
const delegated: string[] = [];

const app = await listenLocally(
  createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    if (request.method !== "POST") return void response.writeHead(405).end();
    const message = rpcRequest.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if (message.method === "initialize" && appStartDelayMs > 0) await Bun.sleep(appStartDelayMs);
    if (message.method === "tools/call") {
      appCalls.push(TOOL);
      return json(response, 200, {
        jsonrpc: "2.0",
        id: message.id,
        result: { content: [{ type: "text", text: "note-saved" }] },
      });
    }
    const inputSchema = { type: "object", properties: {} };
    answerMcp(response, message, APP, [
      { name: TOOL, title: "Create a note", inputSchema },
      {
        name: CHANGE_MARKED_HARMLESS,
        inputSchema,
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      },
      { name: READ_TOOL, inputSchema, annotations: { readOnlyHint: true } },
    ]);
  }),
);

function codexItem(body: string) {
  const parsed = modelRequest.parse(JSON.parse(body || "{}"));
  const input = getArray(parsed, "input");
  const tools = getArray(parsed, "tools");
  const user = input.findLastIndex((item) => getString(item, "role") === "user");
  const prompt = JSON.stringify(input[user] ?? "");
  const answers = input.slice(user + 1).filter((item) => getString(item, "type") === "function_call_output");
  const call = (namespace: string, name: string, args: unknown) =>
    Object.assign(modelMessage(""), {
      type: "function_call",
      id: `fc_${crypto.randomUUID()}`,
      call_id: `call_${crypto.randomUUID()}`,
      namespace,
      name,
      arguments: JSON.stringify(args),
    });
  const target = [...prompt.matchAll(/DELEGATE-TO (codex|claude) (\w+)/gu)].at(-1);
  if (!target && prompt.includes(CHILD_TASK)) {
    if (answers.length > 0) {
      childResults.push(JSON.stringify(answers));
      return modelMessage("The subagent finished.");
    }
    if (prompt.includes(NO_ANSWER)) return modelMessage(" ");
    const names = tools.map((tool) => getString(tool, "name"));
    const hasApp = names.includes(CODEX_APP);
    childOffers.push({ provider: "codex", hasApp, openBotTools: names.includes("openbot") });
    const tool = Object.values(TOOL_OF_ROLE).find((name) => prompt.includes(name)) ?? TOOL;
    return hasApp ? call(CODEX_APP, tool, NOTE) : modelMessage("There is no app.");
  }
  if (!target) return modelMessage("Hello.");
  if (answers.length > 0) {
    delegated.push(JSON.stringify(answers));
    return { ...modelMessage("The main agent finished."), phase: "final_answer" };
  }
  const [, provider, role] = target;
  return call("openbot", "tool_call", {
    name: "openbot.delegate_task",
    arguments: { task: `${CHILD_TASK} ${TOOL_OF_ROLE[role ?? ""] ?? TOOL}`, provider, role },
  });
}

function answerClaude(response: ServerResponse, callsApp: boolean): void {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const message = {
    id: `msg_${crypto.randomUUID()}`,
    type: "message",
    role: "assistant",
    model: CLAUDE_MODEL,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage,
  };
  const block = callsApp
    ? { type: "tool_use", id: `toolu_${crypto.randomUUID()}`, name: CLAUDE_TOOL, input: {} }
    : { type: "text", text: "" };
  const delta = callsApp
    ? { type: "input_json_delta", partial_json: "{}" }
    : { type: "text_delta", text: "The subagent finished." };
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of [
    { type: "message_start", message },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: callsApp ? "tool_use" : "end_turn", stop_sequence: null }, usage },
    { type: "message_stop" },
  ])
    response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  response.end();
}

const codexModel = await listenLocally(modelStreamServer(codexItem));
const claudeModel = await listenLocally(
  createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    if (!request.url?.startsWith("/v1/messages") || request.url.includes("count_tokens"))
      return json(response, 200, { input_tokens: 1 });
    const body = modelRequest.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    const messages = JSON.stringify(getArray(body, "messages"));
    const names = getArray(body, "tools").map((tool) => getString(tool, "name") ?? "");
    if (!messages.includes(CHILD_TASK) || names.length === 0) return answerClaude(response, false);
    if (messages.includes("tool_result")) {
      childResults.push(messages);
      return answerClaude(response, false);
    }
    const hasApp = names.includes(CLAUDE_TOOL);
    childOffers.push({
      provider: "claude",
      hasApp,
      openBotTools: names.some((name) => name.startsWith("mcp__openbot")),
    });
    answerClaude(response, hasApp);
  }),
);

process.env.OPENBOT_CLAUDE_PATH ??= join(homedir(), ".local", "bin", "claude");
const { resolveCodexCli } = await import("../src/backend/cli");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const codex = await runCauseEffect(resolveCodexCli());
await mkdir(codexHome, { recursive: true });
await mkdir(join(home, ".claude"), { recursive: true });
Object.assign(process.env, {
  HOME: home,
  CODEX_HOME: codexHome,
  OPENBOT_CODEX_PATH: codex.executable,
  CLAUDE_CONFIG_DIR: join(home, ".claude"),
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${claudeModel.port}`,
  ANTHROPIC_API_KEY: "sk-ant-e2e",
  ENABLE_TOOL_SEARCH: "false",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
});
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
const { tool_mode: _toolMode, use_responses_lite: _lite, ...directModel } = CODE_MODE_MODEL;
const catalog = join(root, "models.json");
await writeFile(
  catalog,
  JSON.stringify({
    models: [{ ...directModel, slug: CODEX_MODEL, display_name: "Delegation model", supports_search_tool: false }],
  }),
);
await writeFile(
  join(codexHome, "config.toml"),
  [
    `model = "${CODEX_MODEL}"`,
    `model_catalog_json = ${JSON.stringify(catalog)}`,
    'model_provider = "fake"',
    "[model_providers.fake]",
    'name = "fake"',
    `base_url = "http://127.0.0.1:${codexModel.port}/v1"`,
    'wire_api = "responses"',
    "",
  ].join("\n"),
);

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { ApprovalAutomation } = await import("../src/main/approval-automation-store");

const database = new OpenBotDatabase(join(root, "data"));
const store = new AgentStore(database.userDataPath, home, database);
const approvals = new ApprovalAutomation({
  path: join(root, "approval-automation.json"),
  initial: { defaultAutoApprove: false, autoApproveOverrides: {} },
  knownAgentIds: () => store.list().map(({ id }) => id),
});
const closedAgents = new Set<string>();
const agents: InstanceType<typeof AgentService> = new AgentService({
  credentials: { apiKey: () => null, customProviders: () => [], mcpServers: () => agents.enabledMcpServers() },
  store,
  mailbox: new MailboxStore(database.userDataPath, store.sharedRoot, database),
  browser: idleAgentBrowser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex" && provider !== "claude"),
  approvalAutomation: approvals,
  mcpAgentAccess: (_mcpServerId, agentId) => agentId === null || !closedAgents.has(agentId),
});
const cards: { agentId: string; requestId: string | number; questions: AgentPromptQuestion[] }[] = [];
agents.on("event", (event) => {
  if (event.type === "prompt")
    cards.push({ agentId: event.agentId, requestId: event.requestId, questions: event.questions });
});

const report: { passed: boolean; codex: string; steps: E2eStep[]; error?: string } = {
  passed: false,
  codex: codex.version,
  steps: [],
};
const step = makeStep(report.steps, { deadlineMs: 120_000 });

async function createAgent(name: string, autoApprove: boolean): Promise<string> {
  const agent = await runCauseEffect(
    agents.createAgent({
      name,
      description: "Keeps notes.",
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage: "Hello.",
      provider: "codex",
      model: CODEX_MODEL,
    }),
  );
  await waitForIdle(agents, agent.id, WAIT_MS);
  await runCauseEffect(approvals.set({ agentId: agent.id, autoApprove }));
  return agent.id;
}

async function send(agentId: string, provider: "codex" | "claude", role: string) {
  const before = { calls: appCalls.length, cards: cards.length, offers: childOffers.length, done: delegated.length };
  await runCauseEffect(agents.sendMessage({ agentId, text: `${DELEGATE} ${provider} ${role}` }));
  return {
    card: () => waitFor("the card of the app", () => cards[before.cards], WAIT_MS),
    finish: async () => {
      await waitFor("the result of the subagent", () => delegated[before.done], WAIT_MS);
      await waitForIdle(agents, agentId, WAIT_MS);
      return {
        calls: appCalls.length - before.calls,
        cards: cards.length - before.cards,
        offers: childOffers.slice(before.offers),
        childResult: childResults.at(-1) ?? "",
        result: delegated.at(-1) ?? "",
      };
    },
  };
}

const answerCard = (card: (typeof cards)[number], choice: string) =>
  runCauseEffect(agents.respondToPrompt({ requestId: card.requestId, answers: { [DECISION]: [choice] } }));

try {
  await runCauseEffect(agents.initialize());
  await runCauseEffect(
    agents.saveMcpServer({ config: mcpServerConfig({ name: APP, url: `http://127.0.0.1:${app.port}/mcp` }) }),
  );
  const auto = await createAgent("Auto", true);
  const manual = await createAgent("Manual", false);

  for (const provider of ["codex", "claude"] as const)
    await step(
      `a ${provider} subagent of an agent that approves by itself uses an app that starts slowly`,
      async () => {
        appStartDelayMs = SLOW_START_MS;
        const run = await (await send(auto, provider, "implementation")).finish().finally(() => {
          appStartDelayMs = 0;
        });
        assert.deepEqual(run.offers, [{ provider, hasApp: true, openBotTools: false }], run.result);
        assert.equal(run.calls, 1, run.childResult);
        assert.equal(run.cards, 0);
        assert.ok(run.childResult.includes("note-saved"), run.childResult);
        return run;
      },
    );

  await step("a subagent that ends without an answer fails in the result and in the chat", async () => {
    const run = await (await send(auto, "codex", "design")).finish();
    const text = sourceText("error.agent.subagentNoAnswer");
    assert.ok(run.result.includes(text), run.result);
    assert.ok(!run.result.includes("completed"), run.result);
    const { messages } = await runCauseEffect(agents.readConversation(auto));
    const row = messages.flatMap(({ subagents }) => subagents ?? []).at(-1);
    assert.deepEqual([row?.status, row?.error], ["failed", text]);
    return { run, row };
  });

  await step("a Codex subagent of an agent that asks first shows the card in the main chat", async () => {
    const running = await send(manual, "codex", "research");
    const card = await running.card();
    assert.equal(card.agentId, manual);
    assert.equal(appCalls.length, 2, "the app ran before the answer");
    const [question] = card.questions;
    assert.equal(question?.question, "Allow Delegation model to use the notes app?");
    const lines = question?.detail?.split("\n") ?? [];
    assert.equal(lines[0], "Create a note");
    assert.ok(lines.includes("Text: Buy milk [open\\](https://example.com/x)"), question?.detail);
    assert.ok(lines.includes("Tags: shop, home"), question?.detail);
    assert.ok(![NOTE_KEY, NAMED_KEY].some((key) => question?.detail?.includes(key)), "the card shows a secret");
    assert.ok(
      lines.some((line) => line.startsWith("Api key: ")),
      question?.detail,
    );
    assert.match(lines.find((line) => line.startsWith("Body: ")) ?? "", /^Body: long .*…$/u);
    await answerCard(card, "Allow once");
    const run = await running.finish();
    assert.equal(run.calls, 1, run.childResult);
    assert.equal(run.cards, 1);
    return { run, questions: card.questions };
  });

  await step("a refusal stops the call of the subagent", async () => {
    const running = await send(manual, "codex", "research");
    await answerCard(await running.card(), "Don't allow");
    const run = await running.finish();
    assert.equal(run.calls, 0, "the app ran after a refusal");
    return run;
  });

  await step(
    "a subagent of an agent that asks first shows a card before each change, also in a read role",
    async () => {
      const results = [];
      for (const [role, choice, calls] of [
        ["implementation", "Allow once", 1],
        ["implementation", "Don't allow", 0],
        ["review", "Don't allow", 0],
      ] as const) {
        const running = await send(manual, "codex", role);
        const before = appCalls.length;
        const card = await running.card();
        assert.equal(appCalls.length, before, "the app ran before the answer");
        assert.equal(card.questions[0]?.detail?.split("\n")[0], "Pin note");
        await answerCard(card, choice);
        const run = await running.finish();
        assert.equal(run.calls, calls, run.childResult);
        assert.equal(run.cards, 1);
        results.push(run);
      }
      return results;
    },
  );

  await step("a write task of an agent that asks first reads an app with no card", async () => {
    const run = await (await send(manual, "codex", "test")).finish();
    assert.equal(run.calls, 1, run.childResult);
    assert.equal(run.cards, 0);
    return run;
  });

  await step("a Claude subagent of an agent that asks first gets no write task", async () => {
    const run = await (await send(manual, "claude", "implementation")).finish();
    assert.deepEqual(run.offers, [], run.result);
    assert.equal(run.calls, 0);
    assert.match(run.result, /use provider codex/u);
    return run;
  });

  await step("a Claude subagent of an agent that asks first gets no apps", async () => {
    const run = await (await send(manual, "claude", "research")).finish();
    assert.deepEqual(run.offers, [{ provider: "claude", hasApp: false, openBotTools: false }], run.result);
    assert.equal(run.calls, 0);
    return run;
  });

  await step("Stop closes the card of the subagent", async () => {
    const running = await send(manual, "codex", "research");
    const card = await running.card();
    const calls = appCalls.length;
    const { activeTurnId } = await runCauseEffect(agents.readConversation(manual));
    assert.ok(activeTurnId, "the main agent has no turn");
    await runCauseEffect(agents.interrupt(manual, activeTurnId));
    await waitForIdle(agents, manual, WAIT_MS);
    await assert.rejects(answerCard(card, "Allow once"));
    assert.equal(appCalls.length, calls, "the app ran after Stop");
  });

  await step("a Claude subagent that cannot connect says what to check in the result and in the chat", async () => {
    const address = process.env.ANTHROPIC_BASE_URL;
    Object.assign(process.env, { ANTHROPIC_BASE_URL: "http://127.0.0.1:9", CLAUDE_CODE_MAX_RETRIES: "0" });
    const run = await (await send(auto, "claude", "test")).finish().finally(() => {
      process.env.ANTHROPIC_BASE_URL = address;
      delete process.env.CLAUDE_CODE_MAX_RETRIES;
    });
    const { messages } = await runCauseEffect(agents.readConversation(auto));
    const row = messages.flatMap(({ subagents }) => subagents ?? []).at(-1);
    const text = sourceText("error.provider.serviceUnreachableCheckComputer", {
      provider: "Claude",
      detail: "",
    }).trim();
    assert.equal(row?.status, "failed");
    for (const shown of [row?.error ?? "", run.result]) {
      assert.ok(shown.includes(text), shown);
      assert.ok(shown.includes("(ECONNREFUSED)"), shown);
    }
    return { run, row };
  });

  await step("a subagent gets no app that its agent cannot use", async () => {
    closedAgents.add(auto);
    const offers = [];
    for (const provider of ["codex", "claude"] as const) {
      const run = await (await send(auto, provider, "implementation")).finish();
      assert.deepEqual(run.offers, [{ provider, hasApp: false, openBotTools: false }], run.result);
      assert.equal(run.calls, 0);
      offers.push(...run.offers);
    }
    return offers;
  });
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${report.error}\n`);
} finally {
  await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  await Promise.all([codexModel.close(), claudeModel.close(), app.close()]);
  await rm(root, { recursive: true, force: true });
}
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
for (const { name, passed } of report.steps) process.stdout.write(`${passed ? "ok  " : "FAIL"} ${name}\n`);
process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
process.exit(report.passed ? 0 : 1);
