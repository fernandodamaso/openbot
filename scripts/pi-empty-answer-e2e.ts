import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, agentProviderDescriptor, TURN_FAILURE_NOTICE_ITEM_TYPE } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { readJsonLines } from "./complete-lines";
import { createPiCases, type PiCaseResult } from "./pi-case-runner";
import { AgentStandIn } from "./provider-fakes/agent-stand-in";
import { idleAgentBrowser, installFakeAgent, waitForProvider } from "./provider-fakes/host";
import { isIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pi-empty-answer-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-pi-empty-answer-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const piDirectory = join(root, "pi-agent");
const executable = join(root, "bin", "pi");
const logPath = join(root, "pi.jsonl");
const PROVIDER = "openrouter";
const MODEL = "fake/empty";
const BACKUP_MODEL = "fake/backup";
const DISPLAY_NAME = agentProviderDescriptor(PROVIDER).displayName;
const NO_ANSWER = sourceText("error.provider.acpNoAnswer", { provider: DISPLAY_NAME });
const NO_ANSWER_AFTER_STEPS = sourceText("error.provider.stepsWithoutAnswer", { provider: DISPLAY_NAME });

process.env.HOME = home;
process.env.OPENBOT_PI_PATH = executable;
process.env.PI_CODING_AGENT_DIR = piDirectory;
mkdirSync(home, { recursive: true });
mkdirSync(piDirectory, { recursive: true });
await installFakeAgent(executable, "pi-empty-answer", { FAKE_LOG: logPath, FAKE_DIR: root });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { HistoryTools } = await import("../src/backend/agent/history-tools");
const { isNoUpdateToolCall } = await import("../src/backend/agent/routine-quiet-runs");
const { piMcpServerName } = await import("../src/backend/pi-mcp-names");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { requireProviderDriver } = await import("../src/backend/provider-drivers");

const report: {
  cases: Record<string, PiCaseResult>;
  failureNotices: { stored: string[]; history: string[]; afterRestart: string[] };
  storedNoUpdateCalls: Record<string, boolean>;
  guardrail: Record<string, { status: string; error: string | null }>;
  failover: Record<string, { status: string; model: string | null; ran: string[] }>;
  passed: boolean;
  failures: string[];
  error?: string;
} = {
  cases: {},
  failureNotices: { stored: [], history: [], afterRestart: [] },
  storedNoUpdateCalls: {},
  guardrail: {},
  failover: {},
  passed: false,
  failures: [],
};

const promptEntries = () =>
  readJsonLines<{ event: string; text?: string; sessionFile?: string; model?: string }>(logPath).flatMap((entry) =>
    entry.event === "prompt" && typeof entry.text === "string"
      ? [{ text: entry.text, sessionFile: String(entry.sessionFile), model: String(entry.model) }]
      : [],
  );
const prompts = (): string[] => promptEntries().map((entry) => entry.text);

const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: PROVIDER,
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== PROVIDER),
  clientFactory: (_provider, cli) =>
    new AgentStandIn(
      requireProviderDriver(PROVIDER).createClient(cli, 10_000, {
        apiKey: () => "fake-key",
        customProviders: () => [],
        mcpServers: () => [],
      }),
      [
        { model: MODEL, displayName: "Fake empty" },
        { model: BACKUP_MODEL, displayName: "Fake backup" },
      ],
    ),
  cacheExpiryCompaction: () => false,
});

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Empty",
      description: "Checks an OpenRouter turn that ends with no answer.",
      avatarSeed: "empty",
      avatarHue: null,
      initialMessage: "First message.",
      provider: PROVIDER,
      model: MODEL,
    }),
  );
  await waitForProvider("the first turn to end", () => prompts().length > 0 && isIdle(agents, agent.id));
  const threadId = store.list().find((item) => item.id === agent.id)?.threadId;
  if (!threadId) throw new Error("The agent has no chat thread.");

  const saveReaction = async (text: string) => {
    const running = await waitForProvider(`the message "${text}" to run`, () =>
      agents.listQueue(agent.id).deliveries.find((item) => item.text === text && item.status === "running"),
    );
    await runCauseEffect(mailbox.setReaction(agent.id, running.id, { kind: "agent", agentId: agent.id }, "👍"));
    writeFileSync(join(root, "reaction-saved"), "");
  };
  const { runCase, expectAnswer } = createPiCases({
    agents,
    database,
    agentId: agent.id,
    threadId,
    prompts,
    report,
    afterSend: async (text) => {
      if (text.startsWith("REACT-WITH")) await saveReaction(text);
    },
  });

  expectAnswer("an answer", await runCase("PLAIN"), "completed", [], "Done.");
  const piOpenBot = `mcp__${piMcpServerName("local", "openbot")}`;
  const userServer = `mcp__${piMcpServerName("external", "chat")}`;
  const reactionTool = "react_to_user_message";
  expectAnswer("only a reaction", await runCase(`REACT-WITH ${piOpenBot}__${reactionTool}`), "completed", []);
  expectAnswer(
    "only a reaction through tool_call",
    await runCase(`REACT-WITH ${piOpenBot}__tool_call`),
    "completed",
    [],
  );
  expectAnswer(
    "a note and then a reaction",
    await runCase(`REACT-WITH ${piOpenBot}__${reactionTool} NOTE-FIRST`),
    "completed",
    [],
    "Enjoy your day.",
  );
  expectAnswer("a tool of a user's server", await runCase(`REACT-WITH ${userServer}__${reactionTool}`), "completed", [
    NO_ANSWER_AFTER_STEPS,
  ]);
  const memorySearch = await runCase(`ANSWER-AFTER ${piOpenBot}__search_memories`);
  expectAnswer("an answer after a memory search", memorySearch, "completed", [], "Done.");
  if (!memorySearch.steps.includes(sourceText("status.agent.memoriesSearching")))
    report.failures.push(`a memory search: the steps are ${JSON.stringify(memorySearch.steps)}.`);
  expectAnswer(
    "only a reaction in a full session",
    await runCase(`REACT-WITH ${piOpenBot}__${reactionTool} IN-FULL-CHAT`),
    "completed",
    [],
  );
  for (const [tool, recognized] of [
    [`${piOpenBot}__routine_no_update`, true],
    [`${userServer}__routine_no_update`, false],
  ] as const) {
    const stored = isNoUpdateToolCall({ id: "stored", type: "dynamicToolCall", tool });
    report.storedNoUpdateCalls[tool] = stored;
    if (stored !== recognized) report.failures.push(`a stored ${tool} call: recognized is ${stored}.`);
  }
  expectAnswer("an empty turn", await runCase("EMPTY-TURN"), "failed", [NO_ANSWER], null, 2);
  expectAnswer("reasoning and no answer", await runCase("REASONING-ONLY"), "failed", [NO_ANSWER], null, 2);
  expectAnswer("a step and no answer", await runCase("STEP-THEN-EMPTY"), "completed", [NO_ANSWER_AFTER_STEPS]);
  expectAnswer("a command that Pi handles", await runCase("/reload"), "completed", []);
  expectAnswer("an unread request body", await runCase("UNREAD-BODY"), "completed", [], "Done.", 2);
  const unreadBodySessions = promptEntries()
    .filter((entry) => entry.text.includes("UNREAD-BODY"))
    .map((entry) => entry.sessionFile);
  if (new Set(unreadBodySessions).size !== 2)
    report.failures.push(`an unread request body: the retry used sessions ${JSON.stringify(unreadBodySessions)}.`);

  const keyLimit = sourceText("error.provider.openrouterKeyLimit");
  const temporaryLimit = sourceText("error.provider.openrouterInFlightBudget");
  const creditLimit = sourceText("error.provider.openrouterCreditLimit");
  expectAnswer("a key limit", await runCase("KEY-CAP"), "failed", [keyLimit]);
  expectAnswer("a key limit with a token count", await runCase("KEY-METADATA"), "failed", [keyLimit]);
  expectAnswer("a temporary limit", await runCase("TEMPORARY-BUDGET"), "failed", [temporaryLimit]);
  expectAnswer("an unspecified limit", await runCase("UNKNOWN-BUDGET"), "failed", [creditLimit]);
  expectAnswer("a reply that costs too much", await runCase("REPLY-COST"), "failed", [creditLimit]);
  expectAnswer("an answer after a refusal", await runCase("RECOVERED"), "completed", [], "Done.");

  const failureNotices = (messages: readonly { itemType?: string | undefined; text: string }[]) =>
    messages.filter((message) => message.itemType === TURN_FAILURE_NOTICE_ITEM_TYPE).map((message) => message.text);
  const expectedNotices = [NO_ANSWER, NO_ANSWER, keyLimit, keyLimit, temporaryLimit, creditLimit, creditLimit];
  report.failureNotices.stored = failureNotices(
    database.readConversationPage(agent.id, threadId, { type: "latest" }, 200).messages,
  );
  const history = new HistoryTools({
    store,
    redact: (text) => text,
    capturedSteps: () => Effect.succeed(null),
    pageText: () => Effect.succeed(null),
    recentThreads: () => [],
  });
  const read = await runCauseEffect(history.call(agent.id, threadId, "history_read", { taskId: "main", limit: 20 }));
  const readText = read.contentItems.flatMap((item) => (item.type === "inputText" ? [item.text] : [])).join("");
  const page = JSON.parse(readText);
  const entries: unknown[] = isDynamicRecord(page) && Array.isArray(page.messages) ? page.messages : [];
  report.failureNotices.history = entries
    .toReversed()
    .flatMap((entry) =>
      isDynamicRecord(entry) &&
      entry.author === "system" &&
      typeof entry.text === "string" &&
      expectedNotices.includes(entry.text)
        ? [entry.text]
        : [],
    );

  for (const text of ["LARGE-BODY-400", "LARGE-BODY-413"]) {
    const label = `a request body over the size limit (${text})`;
    expectAnswer(label, await runCase(text), "completed", [], "Done.", 2);
    const sessions = promptEntries()
      .filter((entry) => entry.text.includes(text))
      .map((entry) => entry.sessionFile);
    if (new Set(sessions).size !== 2)
      report.failures.push(`${label}: the retry used sessions ${JSON.stringify(sessions)}.`);
  }

  const tooLarge = sourceText("error.provider.requestTooLarge", { provider: DISPLAY_NAME });
  for (const [text, status, expectedErrors, lastAnswer] of [
    ["TOO-LONG-AFTER-STEP", "completed", [], "Done."],
    ["TOO-LONG-AGAIN", "failed", [tooLarge], null],
    ["TOO-LONG-NO-ROOM", "completed", [], "Done."],
  ] as const) {
    const label = `a refusal after a step (${text})`;
    expectAnswer(label, await runCase(text), status, expectedErrors, lastAnswer, 2);
    const runs = promptEntries().filter((entry) => entry.text.includes(text));
    const continued = runs[1]?.text ?? "";
    if (new Set(runs.map((entry) => entry.sessionFile)).size !== 2)
      report.failures.push(`${label}: it ran in ${JSON.stringify(runs.map((entry) => entry.sessionFile))}.`);
    if (!continued.includes("Continue the unfinished task below.") || !/\(completed\)/u.test(continued))
      report.failures.push(`${label}: the new session did not get the completed step.`);
  }

  for (const [name, status, expectedErrors, lastAnswer, runs] of [
    ["ONCE", "completed", [], "Done.", 2],
    ["STEP", "completed", [], "Done.", 2],
    ["STOPPED", "completed", [], "Done.", 2],
    ["RETRIED", "completed", [], "Done.", 2],
    ["AGAIN", "failed", [NO_ANSWER], null, 2],
    ["BUSY", "completed", [], "Done.", 2],
    ["ANSWERED", "completed", [], "Done.", 1],
    ["STEPSTOPPED", "completed", [NO_ANSWER_AFTER_STEPS], null, 1],
    ["STEPOVERFLOWSTOPPED", "completed", [], "Done.", 2],
    ["STEPTRUNCATED", "completed", [], "Done.", 2],
  ] as const) {
    const text = `FULL-SESSION-${name}`;
    const label = `a full session with no model error (${name})`;
    expectAnswer(label, await runCase(text), status, expectedErrors, lastAnswer, runs);
    const sent = promptEntries().filter((entry) => entry.text.includes(text));
    if (new Set(sent.map((entry) => entry.sessionFile)).size !== (name === "BUSY" ? 1 : runs))
      report.failures.push(`${label}: it ran in ${JSON.stringify(sent.map((entry) => entry.sessionFile))}.`);
    if (name.startsWith("STEP") && runs === 2 && !/\(completed\)/u.test(sent[1]?.text ?? ""))
      report.failures.push(`${label}: the new session did not get the completed step.`);
  }

  const thread = await runCauseEffect(agents.startTask({ agentId: agent.id, text: "PLAIN thread" }));
  await waitForProvider("the thread to end", () => isIdle(agents, agent.id));
  for (const [name, status, runs] of [
    ["UPDATEONCE", "completed", 2],
    ["UPDATEBUSY", "failed", 1],
  ] as const) {
    const text = `FULL-SESSION-${name}`;
    const label = `an informational update in a full session (${name})`;
    const { messageId } = await runCauseEffect(
      mailbox.enqueue({
        sender: { kind: "agent", agentId: agent.id },
        taskId: thread.id,
        recipientAgentIds: [agent.id],
        text,
        expectsReply: false,
        replyToMessageId: null,
        idempotencyKey: `message-task:${name}`,
      }),
    );
    await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "PLAIN" }));
    const deliveryId = mailbox.deliveryForKey(`message-task:${name}`)?.delivery.id;
    if (!deliveryId) throw new Error(`${label}: ${messageId} has no delivery.`);
    const delivery = await waitForProvider(`${label} to settle`, () => {
      const found = mailbox.getDelivery(deliveryId)?.delivery;
      return found && ["completed", "failed"].includes(found.status) && isIdle(agents, agent.id) ? found : null;
    });
    const sessions = promptEntries()
      .filter((entry) => entry.text.includes(text))
      .map((entry) => entry.sessionFile);
    if (delivery.status !== status || sessions.length !== runs || new Set(sessions).size !== runs)
      report.failures.push(`${label}: ${delivery.status} with ${delivery.error} after ${sessions.length} runs.`);
    if (status === "failed" && !delivery.error?.includes(NO_ANSWER))
      report.failures.push(`${label}: the reason is ${delivery.error}.`);
  }

  const guarded = await runCauseEffect(
    agents.createAgent({
      name: "Guarded",
      description: "Checks a request that the OpenRouter guardrail blocks.",
      avatarSeed: "guarded",
      avatarHue: null,
      initialMessage: "First guarded message.",
      provider: PROVIDER,
      model: MODEL,
    }),
  );
  await waitForProvider("the first guarded turn to end", () => isIdle(agents, guarded.id));
  const guardedCase = async (label: string, text: string, status: string, error: string | null, taskId?: string) => {
    const receipt = await runCauseEffect(
      agents.sendMessage({ agentId: guarded.id, text, ...(taskId ? { taskId } : {}) }),
    );
    const deliveryId = receipt.deliveries[0]?.id;
    if (!deliveryId) throw new Error(`"${text}" has no delivery.`);
    const delivery = await waitForProvider(`the message "${text}" to settle`, () => {
      const found = mailbox.getDelivery(deliveryId)?.delivery;
      return found && ["completed", "failed"].includes(found.status) && isIdle(agents, guarded.id) ? found : null;
    });
    report.guardrail[label] = { status: delivery.status, error: delivery.error };
    if (delivery.status !== status || delivery.error !== error)
      report.failures.push(`${label}: ${JSON.stringify(report.guardrail[label])}, not ${status} with ${error}.`);
  };
  const blocked = sourceText("error.provider.openrouterGuardrailBlockedPatterns", { patterns: "role_tag_injection" });
  await guardedCase(
    "another refusal",
    "OTHER-REFUSAL",
    "failed",
    sourceText("error.provider.modelServiceRefusedReason", { reason: "This model is not available in your region" }),
  );
  const wrapped = (raw?: string) =>
    `400: ${JSON.stringify({ message: "Provider returned error", code: 400, metadata: { ...(raw ? { raw } : {}), provider_name: "Decart" } })}`;
  const grammarLimit = "bad request: guided_decoding.structural_tag grammar is over 65536 bytes";
  const refusedText = sourceText("error.provider.modelServiceRefused");
  for (const refusal of [
    wrapped(grammarLimit),
    `400 Provider returned error\n${grammarLimit}`,
    wrapped(),
    "400 Provider returned error",
    "400 status code (no body)",
    "400",
  ])
    await guardedCase(
      `an unexplained refusal: ${refusal}`,
      `REFUSAL-400 ${Buffer.from(refusal).toString("base64url")}`,
      "failed",
      refusedText,
    );
  const serviceText = sourceText("error.provider.modelServiceFailure", { provider: DISPLAY_NAME });
  for (const failure of ["550 status code (no body)", '503: {"message":"Model overloaded"}'])
    await guardedCase(
      `a service failure: ${failure}`,
      `REFUSAL-400 ${Buffer.from(failure).toString("base64url")}`,
      "failed",
      serviceText,
    );
  const contextFull = '{"code":500,"message":"Context size has been exceeded.","type":"server_error"}';
  for (const failure of [
    "Context size has been exceeded.",
    `500: ${contextFull}`,
    `Engine protocol predict stream returned an error: ${contextFull}`,
  ])
    await guardedCase(
      `a full context on the model server: ${failure}`,
      `REFUSAL-400 ${Buffer.from(failure).toString("base64url")}`,
      "failed",
      sourceText("error.provider.modelServerContextFull"),
    );
  for (const reason of [
    "Your organization must be verified to use this model. Click on Verify Organization.",
    "You're out of extra usage. Add more at claude.ai/settings/usage and keep going.",
    "Invalid schema for function 'mcp__crm__create': schema must be an object",
    "guided_decoding.structural_tag has an invalid schema for mcp__crm__create",
    "Incorrect API key provided.",
    "User location is not supported for the API use.",
    "Content Exists Risk",
    "image exceeds 5 MB maximum",
    "content-blocked",
  ])
    for (const refusal of [
      `400: ${reason}`,
      wrapped(reason),
      `${wrapped(JSON.stringify({ error: reason }))}\n${reason}`,
    ])
      await guardedCase(
        `an explained refusal: ${refusal}`,
        `REFUSAL-400 ${Buffer.from(refusal).toString("base64url")}`,
        "failed",
        refusal,
      );
  for (const refusal of [
    '400: {"message":"Provider returned error","code":400,"metadata":{"previous_errors":[{"message":"Key expired"}]}}',
    '400: {"message":"Provider returned error","param":"tools[3]"}',
  ])
    await guardedCase(
      `a refusal with another detail: ${refusal}`,
      `REFUSAL-400 ${Buffer.from(refusal).toString("base64url")}`,
      "failed",
      refusal,
    );
  const side = await runCauseEffect(agents.startTask({ agentId: guarded.id, text: "First side message." }));
  await waitForProvider("the side thread to answer", () =>
    agents.readTask(guarded.id, side.id).messages.some((message) => message.text === "Done."),
  );
  await guardedCase("a block in a side thread", "GUARDRAIL-TRIGGER side", "failed", blocked, side.id);
  await guardedCase("a later message in the blocked side thread", "side again", "failed", blocked, side.id);
  await guardedCase("the main chat beside a blocked side thread", "main message", "completed", null);
  const nextSide = await runCauseEffect(agents.startTask({ agentId: guarded.id, text: "Next side message." }));
  await waitForProvider("the new side thread to answer", () =>
    agents.readTask(guarded.id, nextSide.id).messages.some((message) => message.text === "Done."),
  );
  await guardedCase(
    "a block with no pattern names",
    "GUARDRAIL-TRIGGER NO-PATTERNS",
    "failed",
    sourceText("error.provider.openrouterGuardrailBlocked"),
  );
  await guardedCase("a later message in the blocked main chat", "main again", "failed", blocked);
  await runCauseEffect(agents.clearAgentContext(guarded.id));
  await guardedCase("the main chat after New chat", "main after new chat", "completed", null);
  await guardedCase("the blocked side thread after New chat", "side after new chat", "failed", blocked, side.id);

  const refusedCases = [
    { name: "Refused", text: "OTHER-REFUSAL with a backup", status: "completed", ran: [MODEL, BACKUP_MODEL] },
    { name: "Blocked", text: "GUARDRAIL-TRIGGER with a backup", status: "failed", ran: [MODEL] },
    { name: "Content", text: "CONTENT-BLOCK with a backup", status: "completed", ran: [MODEL, BACKUP_MODEL] },
  ];
  for (const { name, text, status, ran } of refusedCases) {
    const refused = await runCauseEffect(
      agents.createAgent({
        name,
        description: "Checks a refused request with an automatic backup model.",
        avatarSeed: name.toLowerCase(),
        avatarHue: null,
        initialMessage: `First message of ${name}.`,
        provider: PROVIDER,
        model: MODEL,
      }),
    );
    await waitForProvider(`the first turn of ${name} to end`, () => isIdle(agents, refused.id));
    await runCauseEffect(
      agents.updateAgent({
        agentId: refused.id,
        backupModels: { automatic: true, order: [{ provider: PROVIDER, model: BACKUP_MODEL }] },
      }),
    );
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: refused.id, text }));
    const deliveryId = receipt.deliveries[0]?.id;
    if (!deliveryId) throw new Error(`"${text}" has no delivery.`);
    const delivery = await waitForProvider(`the message "${text}" to settle`, () => {
      const found = mailbox.getDelivery(deliveryId)?.delivery;
      return found && ["completed", "failed"].includes(found.status) && isIdle(agents, refused.id) ? found : null;
    });
    const result = {
      status: delivery.status,
      model: store.list().find((item) => item.id === refused.id)?.model ?? null,
      ran: promptEntries()
        .filter((entry) => entry.text.includes(text))
        .map((entry) => entry.model),
    };
    report.failover[name] = result;
    if (JSON.stringify(result) !== JSON.stringify({ status, model: ran.at(-1), ran }))
      report.failures.push(`a refused request with a backup (${name}): ${JSON.stringify(result)}.`);
  }

  await runCauseEffect(agents.stop());
  database.close();
  const reopened = new OpenBotDatabase(userData);
  await runCauseEffect(reopened.initialize());
  report.failureNotices.afterRestart = failureNotices(
    reopened.readConversationPage(agent.id, threadId, { type: "latest" }, 200).messages,
  );
  reopened.close();
  for (const [label, notices] of Object.entries(report.failureNotices)) {
    const expected = label === "afterRestart" ? [...expectedNotices, tooLarge, NO_ANSWER] : expectedNotices;
    if (JSON.stringify(notices) !== JSON.stringify(expected))
      report.failures.push(`failure notices (${label}): ${JSON.stringify(notices)}, not ${JSON.stringify(expected)}.`);
  }
  report.passed = report.failures.length === 0;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
