import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  agentProviderDescriptor,
  defaultProviderModel,
  isNoAnswerNotice,
} from "@openbot/contracts/ipc";
import { isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { userErrorMessage } from "@openbot/user-errors";
import { isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { claudeProgram, claudeTranscript } from "./provider-fakes/claude-program";
import { CLAUDE_COPIED_NOTICE } from "./provider-fakes/claude-task-notice";
import { idleAgentBrowser as browser, waitForProvider as waitFor } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-empty-turn-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-claude-empty-turn-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const claudeConfig = join(home, ".claude");
const projectsDir = join(claudeConfig, "projects", "stand-in");
const claudeExecutable = join(root, "claude");
const logPath = join(root, "stand-in.jsonl");
const lostSession = join(root, "lost-session");
const REASONING_THEN_LOST = "REASONING-THEN-LOST-SESSION";
const CLAUDE_MODEL = defaultProviderModel("claude");
const CLAUDE = agentProviderDescriptor("claude").displayName;
const NO_ANSWER = sourceText("error.provider.acpNoAnswer", { provider: CLAUDE });
const TOOL_REJECTED = "The user doesn't want to proceed with this tool use. The tool use was rejected.";
const PROMPT_BLOCK = "UserPromptSubmit operation blocked by hook:\n[/hooks/check.sh]: Request refused.";
const COMPACTION_STOP =
  "Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row.";
const PAYMENT_START =
  "API Error: 402 This request requires more credits, or fewer max_tokens. You requested up to 64000 tokens, but can only afford 13123. To increase, visit";
const PAYMENT_ERRORS = {
  "PAYMENT-SHORT": "API Error: 402 This request requires more credits.",
  "PAYMENT-CREDITS": `${PAYMENT_START} https://openrouter.ai/settings/credits and add more credits`,
  "PAYMENT-PLAN": `${PAYMENT_START} https://openrouter.ai/settings/credits and upgrade to a paid account`,
  "PAYMENT-QUOTA":
    `API Error: 402 Usage limit of this key reached. ${"Ask the owner of the gateway for more budget. ".repeat(6)}`.trim(),
  "PAYMENT-KEY": `${PAYMENT_START} https://openrouter.ai/workspaces/default/keys/${"0123456789abcdef".repeat(4)} and adjust the key's daily limit`,
};
const NO_ANSWER_AFTER_STEPS = sourceText("error.provider.stepsWithoutAnswer", { provider: CLAUDE });

process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
process.env.CLAUDE_CONFIG_DIR = claudeConfig;
mkdirSync(projectsDir, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const STAND_IN_CLAUDE = claudeProgram({
  version: "2.1.329",
  body: `${claudeTranscript(projectsDir)}
const log = (entry) => fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ pid: process.pid, ...entry }) + "\\n");
const backgroundTasks = [];
const assistant = (message, content) => {
  const uuid = randomUUID();
  const reply = { id: "msg_" + uuid, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content, stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
  save({ type: "assistant", uuid, message: reply });
  write(frame({ type: "assistant", uuid, message: reply, user_message_uuid: message.uuid }));
};
const toolStep = (message, id, name, input, output = "Read.", isError = false) => {
  assistant(message, [{ type: "tool_use", id, name, input }]);
  const uuid = randomUUID();
  const result = { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: output, is_error: isError }] };
  save({ type: "user", uuid, message: result });
  write(frame({ type: "user", uuid, message: result }));
};
const result = (message, text) =>
  write(frame({ type: "result", subtype: "success", is_error: false, result: text, uuid: randomUUID(),
    user_message_uuid: message.uuid, user_message_uuids: [message.uuid], terminal_reason: "completed",
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] }));
const ADVISOR_END = "[ede_diagnostic] result_type=assistant last_content_type=advisor_tool_result stop_reason=end_turn";
const advisorStep = (message) =>
  assistant(message, [
    { type: "server_tool_use", id: "srvtoolu_advisor", name: "advisor", input: {} },
    { type: "advisor_tool_result", tool_use_id: "srvtoolu_advisor", content: { type: "advisor_result", text: "Looks good." } },
  ]);
const errorResult = (message, errors) =>
  write(frame({ type: "result", subtype: "error_during_execution", is_error: true, errors, uuid: randomUUID(),
    user_message_uuid: message.uuid, user_message_uuids: [message.uuid], terminal_reason: "completed",
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] }));
const overflowResult = (message) =>
  write(frame({ type: "result", subtype: "success", is_error: true, result: "Prompt is too long", uuid: randomUUID(),
    user_message_uuid: message.uuid, user_message_uuids: [message.uuid], terminal_reason: "prompt_too_long",
    api_error_status: 400, duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0,
    usage: { input_tokens: 1, output_tokens: 1 }, permission_denials: [] }));
const turn = (message) => {
  const text = JSON.stringify(message.message);
  log({ prompt: text });
  save({ type: "user", uuid: message.uuid, message: message.message });
  if (text.includes(${JSON.stringify(REASONING_THEN_LOST)})) {
    if (fs.existsSync(${JSON.stringify(lostSession)})) {
      assistant(message, [{ type: "text", text: "Done." }]);
      result(message, "Done.");
      return;
    }
    fs.writeFileSync(${JSON.stringify(lostSession)}, "");
    assistant(message, [{ type: "thinking", thinking: "I look at the log first.", signature: "s" }]);
    errorResult(message, ["No conversation found with session ID: " + sessionId]);
    return;
  }
  if (text.includes("OVERFLOW-")) {
    if (text.includes("OVERFLOW-ONCE") && !text.includes("OVERFLOW-ALWAYS") && text.includes("interrupted task progress")) {
      assistant(message, [{ type: "text", text: "Continued." }]);
      result(message, "Continued.");
      return;
    }
    toolStep(message, "toolu_overflow_" + randomUUID(), "Bash", { command: "render-first-video" });
    overflowResult(message);
    return;
  }
  if (text.includes("AFTER-STOP")) {
    assistant(message, [{ type: "text", text: "Done." }]);
    result(message, "Done.");
    return;
  }
  const payment = Object.entries(${JSON.stringify(PAYMENT_ERRORS)}).find(([name]) => text.includes(name));
  if (payment) {
    write(frame({ type: "result", subtype: "success", is_error: true, result: payment[1], uuid: randomUUID(),
      user_message_uuid: message.uuid, user_message_uuids: [message.uuid], terminal_reason: "completed",
      duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
      permission_denials: [] }));
    return;
  }
  if (text.includes("COMPACTION-STOP")) {
    errorResult(message, [${JSON.stringify(COMPACTION_STOP)}]);
    return;
  }
  if (text.includes("COPIED-NOTICE")) {
    assistant(message, [{ type: "text", text: ${JSON.stringify(CLAUDE_COPIED_NOTICE)} }]);
    result(message, ${JSON.stringify(CLAUDE_COPIED_NOTICE)});
    return;
  }
  if (text.includes("ADVISOR-")) {
    if (text.includes("ADVISOR-AFTER-TEXT")) assistant(message, [{ type: "text", text: "Pushed." }]);
    else toolStep(message, "toolu_bash_push", "Bash", { command: "git push" });
    advisorStep(message);
    errorResult(message, text.includes("ADVISOR-OTHER-ERROR") ? [ADVISOR_END, "Tool execution failed: EACCES"] : [ADVISOR_END]);
    return;
  }
  if (message.message.content === "/clear") {
    write(frame({ type: "conversation_reset", new_conversation_id: randomUUID(), uuid: randomUUID(), trigger: "clear",
      user_message_uuid: message.uuid, timestamp: new Date().toISOString() }));
    write(frame({ type: "result", subtype: "success", is_error: false, result: "", uuid: randomUUID(),
      user_message_uuid: message.uuid, user_message_uuids: [message.uuid], local_command: "clear", duration_ms: 1,
      duration_api_ms: 0, num_turns: 0, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 },
      permission_denials: [] }));
    return;
  }
  if (text.includes("HOOK-BLOCK")) {
    write(frame({ type: "result", subtype: "success", is_error: false, uuid: randomUUID(),
      result: ${JSON.stringify(PROMPT_BLOCK)} + "\\n\\n\\nOriginal prompt: " + text,
      user_message_uuid: message.uuid, user_message_uuids: [message.uuid], duration_ms: 1, duration_api_ms: 0,
      num_turns: 0, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 }, permission_denials: [] }));
    return;
  }
  if (text.includes("HOOK-QUOTE")) {
    assistant(message, [{ type: "text", text: "The log says: " + ${JSON.stringify(PROMPT_BLOCK)} }]);
    result(message, "The log says: " + ${JSON.stringify(PROMPT_BLOCK)});
    return;
  }
  if (text.includes("HOOK-ECHO")) {
    assistant(message, [{ type: "text", text: ${JSON.stringify(PROMPT_BLOCK)} }]);
    result(message, ${JSON.stringify(PROMPT_BLOCK)});
    return;
  }
  if (text.includes("EMPTY-TURN")) {
    result(message, "");
    return;
  }
  if (text.includes("STEP-THEN-EMPTY")) {
    toolStep(message, "toolu_read", "Read", { file_path: "/tmp/screenshot.png" });
    result(message, "");
    return;
  }
  if (text.includes("BACKGROUND-THEN-EMPTY")) {
    backgroundTasks.push({ id: "task_" + (backgroundTasks.length + 1), type: "local_bash", status: "running" });
    toolStep(message, "toolu_bash_" + backgroundTasks.length, "Bash", { command: "sleep 600", run_in_background: true });
    write(frame({ type: "system", subtype: "background_tasks_changed", uuid: randomUUID(), tasks: backgroundTasks }));
    result(message, "");
    return;
  }
  if (text.includes("CREATE-REJECTED")) {
    const task = { subject: "Check the pier", description: "Check the pier" };
    toolStep(message, "toolu_pier_create", "TaskCreate", task, "Task #1 created successfully: Check the pier");
    toolStep(message, "toolu_pier_update", "TaskUpdate", { taskId: "1", status: "completed" }, "Updated task #1 status");
    const rejected = { subject: "Check the lighthouse", description: "Check the lighthouse" };
    toolStep(message, "toolu_rejected_create", "TaskCreate", rejected, ${JSON.stringify(TOOL_REJECTED)}, true);
    assistant(message, [{ type: "text", text: "Done." }]);
    result(message, "Done.");
    return;
  }
  if (text.includes("CREATE-OPEN")) {
    const task = { subject: "Check the buoys", description: "Check the buoys" };
    toolStep(message, "toolu_open_create", "TaskCreate", task, "Task #2 created successfully: Check the buoys");
    assistant(message, [{ type: "text", text: "Done." }]);
    result(message, "Done.");
    return;
  }
  if (text.includes("UPDATE-WITHOUT-STATUS")) {
    const task = { subject: "Check the harbor", description: "Check the harbor" };
    toolStep(message, "toolu_task_create", "TaskCreate", task, "Task #1 created successfully: Check the harbor");
    toolStep(message, "toolu_task_update", "TaskUpdate", { taskId: "1" }, "Updated task #1 ");
    assistant(message, [{ type: "text", text: "Done." }]);
    result(message, "Done.");
    return;
  }
  if (text.includes("NEXT-STEP")) {
    if (text.includes("BACKGROUND")) {
      backgroundTasks.push({ id: "task_" + (backgroundTasks.length + 1), type: "local_bash", status: "running" });
      toolStep(message, "toolu_bash_" + backgroundTasks.length, "Bash", { command: "sleep 600", run_in_background: true });
      write(frame({ type: "system", subtype: "background_tasks_changed", uuid: randomUUID(), tasks: backgroundTasks }));
    }
    assistant(message, [{ type: "text", text: "Next, I'll run the tests." }]);
    result(message, "Next, I'll run the tests.");
    return;
  }
  assistant(message, [{ type: "text", text: "Done." }]);
  result(message, "Done.");
};`,
});

class BackgroundWorkStandIn extends ClaudeStandIn {
  holdsBackgroundWork(externalThreadId: string) {
    return this.real.holdsBackgroundWork(externalThreadId);
  }

  wakesAfterBackgroundWork(externalThreadId: string) {
    return this.real.wakesAfterBackgroundWork(externalThreadId);
  }
}

interface CaseResult {
  status: string | null;
  runs: number;
  turns: number;
  errors: string[];
  notices: string[];
  lastAnswer: string | null;
}

interface PaymentCaseResult {
  status: string;
  error: string | null;
  notice: string | null;
}

interface ChannelCaseResult {
  state: string;
  error: string | null;
  reply: string | null;
  replyStatus: string | null;
  turns: number;
}

const report: {
  cases: Record<string, CaseResult>;
  channelCases: Record<string, ChannelCaseResult>;
  paymentCases: Record<string, PaymentCaseResult>;
  passed: boolean;
  failures: string[];
  error?: string;
} = { cases: {}, channelCases: {}, paymentCases: {}, passed: false, failures: [] };

const prompts = (): string[] =>
  readJsonLines<unknown>(logPath).flatMap((entry) => (isRecord(entry) && isString(entry.prompt) ? [entry.prompt] : []));

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "claude",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
  clientFactory: (_provider, cli) => new BackgroundWorkStandIn(new ClaudeAgentClient(cli), CLAUDE_MODEL),
});
const errors: { agentId: string | null; message: string }[] = [];
agents.on("event", (event) => {
  if (event.type === "error") errors.push({ agentId: event.agentId ?? null, message: event.message });
});
const idle = (agentId: string) =>
  !agents.listQueue(agentId).deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Empty",
      description: "Checks a Claude turn that ends with no answer.",
      avatarSeed: "empty",
      avatarHue: null,
      initialMessage: "First message.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await waitFor("the first turn to end", () => prompts().length > 0 && idle(agent.id));
  const threadId = store.list().find((item) => item.id === agent.id)?.threadId;
  if (!threadId) throw new Error("The agent has no chat thread.");

  const runCase = async (text: string): Promise<CaseResult> => {
    const errorsBefore = errors.length;
    const promptsBefore = prompts().length;
    await runCauseEffect(agents.sendMessage({ agentId: agent.id, text }));
    const delivery = await waitFor(`the message "${text}" to settle`, () => {
      const found = agents.listQueue(agent.id).deliveries.find((item) => item.text === text);
      return found && ["completed", "failed", "interrupted", "cancelled"].includes(found.status) && idle(agent.id)
        ? found
        : null;
    });
    const shown = database.readConversationPage(agent.id, threadId, { type: "latest" }, 200).messages;
    const turnStart = shown.findLastIndex((message) => message.author === "user" && message.text === text);
    const answer = shown
      .slice(turnStart + 1)
      .findLast((message) => message.author === "assistant" && message.text.trim() !== "");
    const result: CaseResult = {
      status: delivery.status,
      runs: prompts().filter((prompt) => prompt.includes(text)).length,
      turns: prompts().length - promptsBefore,
      errors: errors
        .slice(errorsBefore)
        .filter((error) => error.agentId === agent.id)
        .map((error) => error.message),
      notices: shown
        .slice(turnStart + 1)
        .filter(isNoAnswerNotice)
        .map((message) => message.text),
      lastAnswer: answer?.text ?? null,
    };
    report.cases[text] = result;
    return result;
  };
  const expect = (
    label: string,
    result: CaseResult,
    status: string,
    expectedErrors: string[],
    lastAnswer: string | null = null,
    runs = 1,
  ) => {
    if (result.status !== status)
      report.failures.push(`${label}: the message ended as ${result.status}, not ${status}.`);
    if (result.runs !== runs) report.failures.push(`${label}: the message ran ${result.runs} times, not ${runs}.`);
    if (JSON.stringify(result.errors) !== JSON.stringify(expectedErrors))
      report.failures.push(`${label}: errors ${JSON.stringify(result.errors)}, not ${JSON.stringify(expectedErrors)}.`);
    const expectedNotices = expectedErrors.filter((error) => error === NO_ANSWER_AFTER_STEPS);
    if (JSON.stringify(result.notices) !== JSON.stringify(expectedNotices))
      report.failures.push(
        `${label}: the chat keeps the notes ${JSON.stringify(result.notices)}, not ${JSON.stringify(expectedNotices)}.`,
      );
    if (result.lastAnswer !== lastAnswer)
      report.failures.push(`${label}: the last answer is ${JSON.stringify(result.lastAnswer)}.`);
  };

  expect("an answer", await runCase("PLAIN"), "completed", [], "Done.");
  expect("an empty turn", await runCase("EMPTY-TURN"), "failed", [NO_ANSWER], null, 2);
  expect("a reply that is only a copied notice", await runCase("COPIED-NOTICE"), "failed", [NO_ANSWER], null, 2);
  expect("a /clear", await runCase("/clear"), "completed", []);
  expect("a message after /clear", await runCase("AFTER-CLEAR"), "completed", [], "Done.");
  expect("a step and no answer", await runCase("STEP-THEN-EMPTY"), "completed", [NO_ANSWER_AFTER_STEPS]);
  expect("background work and no answer", await runCase("BACKGROUND-THEN-EMPTY"), "completed", []);
  expect(
    "a later step and no answer while earlier background work runs",
    await runCase("LATER-STEP-THEN-EMPTY"),
    "completed",
    [NO_ANSWER_AFTER_STEPS],
  );
  expect(
    "more background work and no answer while earlier background work runs",
    await runCase("SECOND-BACKGROUND-THEN-EMPTY"),
    "completed",
    [],
  );
  expect("a step and an end on an advisor result", await runCase("ADVISOR-THEN-END"), "completed", [
    NO_ANSWER_AFTER_STEPS,
  ]);
  expect("an answer and an end on an advisor result", await runCase("ADVISOR-AFTER-TEXT"), "completed", [], "Pushed.");
  const otherError = await runCase("ADVISOR-OTHER-ERROR");
  if (otherError.status !== "failed" || otherError.errors.length === 0)
    report.failures.push(
      `an advisor end with another error: the message ended as ${otherError.status} with ${otherError.errors.length} errors; it must fail.`,
    );
  const startedWork = await runCase("BACKGROUND-NEXT-STEP");
  if (startedWork.turns !== 1)
    report.failures.push(`a next step after the turn starts background work: ${startedWork.turns} turns ran, not 1.`);
  const laterTurn = await runCase("LATER-NEXT-STEP");
  if (laterTurn.status !== "completed" || laterTurn.turns < 2)
    report.failures.push(
      `a next step while earlier background work runs: ${laterTurn.turns} turns ran and the message ended as ${laterTurn.status}; the agent must continue.`,
    );
  const compactionStop = await runCase("COMPACTION-STOP");
  if (
    compactionStop.status !== "failed" ||
    compactionStop.runs !== 2 ||
    JSON.stringify(compactionStop.errors) !== JSON.stringify([sourceText("error.provider.claudeCompactionStopped")])
  )
    report.failures.push(`a compaction stop with no output: ${JSON.stringify(compactionStop)}.`);
  expect("a message after a compaction stop", await runCase("AFTER-STOP"), "completed", [], "Done.");
  const createRejected = await runCase("CREATE-REJECTED");
  expect("a rejected task creation", createRejected, "completed", [], "Done.");
  if (createRejected.turns !== 1)
    report.failures.push(`a rejected task creation: ${createRejected.turns} turns ran, not 1.`);
  const createOpen = await runCase("CREATE-OPEN");
  if (createOpen.status !== "completed" || createOpen.turns < 2)
    report.failures.push(
      `a created task that stays open: ${createOpen.turns} turns ran and the message ended as ${createOpen.status}; the agent must continue.`,
    );
  const updateWithoutStatus = await runCase("UPDATE-WITHOUT-STATUS");
  expect("a task update that names no change", updateWithoutStatus, "completed", [], "Done.");
  if (updateWithoutStatus.turns !== 1)
    report.failures.push(`a task update that names no change: ${updateWithoutStatus.turns} turns ran, not 1.`);

  const runInChannel = async (text: string): Promise<ChannelCaseResult> => {
    const person = { id: "local", name: "Alex" };
    const channelId = randomUUID();
    const promptsBefore = prompts().length;
    await runCauseEffect(
      agents.channels.command(
        {
          type: "save",
          operationId: randomUUID(),
          channelId,
          draft: { name: text, title: "", instructions: "", members: [{ agentId: agent.id }], leadAgentId: agent.id },
        },
        person,
      ),
    );
    await runCauseEffect(
      agents.channels.command(
        {
          type: "send",
          operationId: randomUUID(),
          channelId,
          text,
          recipientAgentId: agent.id,
          replyToMessageId: null,
          attachmentDraftIds: [],
        },
        person,
      ),
    );
    const task = await waitFor(`the channel task "${text}" to end`, () =>
      agents.channels.store.tasks(channelId).find((item) => ["completed", "failed", "paused"].includes(item.state)),
    );
    await waitFor("the agent to be idle", () => idle(agent.id));
    const reply = agents.channels.store.messages(channelId).findLast((entry) => entry.author.kind === "agent");
    return {
      state: task.state,
      error: task.error,
      reply: reply?.message.text ?? null,
      replyStatus: reply?.message.status ?? null,
      turns: prompts().length - promptsBefore,
    };
  };
  const blocked = await runInChannel("HOOK-BLOCK in a channel");
  report.channelCases["HOOK-BLOCK"] = blocked;
  if (
    blocked.state !== "failed" ||
    blocked.error !== PROMPT_BLOCK ||
    blocked.replyStatus !== "failed" ||
    !blocked.reply?.startsWith(`${PROMPT_BLOCK}\n\n\nOriginal prompt: `) ||
    blocked.turns !== 1
  )
    report.failures.push(`a blocked prompt in a channel: ${JSON.stringify(blocked)}.`);
  for (const mode of ["HOOK-QUOTE", "HOOK-ECHO"]) {
    const answered = await runInChannel(`${mode} in a channel`);
    report.channelCases[mode] = answered;
    if (answered.state !== "completed" || answered.error !== null || answered.replyStatus !== "completed")
      report.failures.push(`a model answer with the text of a block, ${mode}: ${JSON.stringify(answered)}.`);
  }
  const overflowOnce = await runCase("OVERFLOW-ONCE");
  const continuedPrompt = prompts().findLast((prompt) => prompt.includes("OVERFLOW-ONCE")) ?? "";
  if (
    overflowOnce.status !== "completed" ||
    overflowOnce.turns !== 2 ||
    overflowOnce.errors.length > 0 ||
    overflowOnce.lastAnswer !== "Continued." ||
    !continuedPrompt.includes("[work steps]\\ntool Bash")
  )
    report.failures.push(`a chat that is too long after a step: ${JSON.stringify(overflowOnce)}.`);
  const overflowAgain = await runCase("OVERFLOW-ALWAYS");
  if (
    overflowAgain.status !== "failed" ||
    overflowAgain.turns !== 2 ||
    JSON.stringify(overflowAgain.errors) !== JSON.stringify([sourceText("error.provider.claudeContextFull")])
  )
    report.failures.push(`a chat that is too long after a step, two times: ${JSON.stringify(overflowAgain)}.`);

  const settingsFile = join(claudeConfig, "settings.json");
  const addressSources = [
    { source: "account", host: "openrouter.ai" },
    { source: "environment", host: "openrouter.ai" },
    { source: "both", host: "openrouter.ai" },
    { source: "environment", host: "claude-gateway.platform.internal.example.com" },
  ] as const;
  const setAddress = ({ source, host }: (typeof addressSources)[number]) => {
    const address = `https://${host}/api`;
    writeFileSync(
      settingsFile,
      JSON.stringify(source === "environment" ? {} : { env: { ANTHROPIC_BASE_URL: address } }),
    );
    if (source === "account") delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = address;
  };
  for (const addressSource of addressSources) {
    const { source, host } = addressSource;
    const label = `${source} ${host}`;
    setAddress(addressSource);
    const payer = await runCauseEffect(
      agents.createAgent({
        name: `Payer ${label}`,
        description: "Checks a service that refuses a request for its balance.",
        avatarSeed: source,
        avatarHue: null,
        initialMessage: `First message with the address of the ${label}.`,
        provider: "claude",
        model: CLAUDE_MODEL,
      }),
    );
    await waitFor("the first turn of the payer to end", () => idle(payer.id));
    const payerThread = store.list().find((item) => item.id === payer.id)?.threadId;
    if (!payerThread) throw new Error("The payer has no chat thread.");
    for (const [text, detail] of Object.entries(PAYMENT_ERRORS)) {
      const errorsBefore = errors.length;
      await runCauseEffect(agents.sendMessage({ agentId: payer.id, text }));
      const delivery = await waitFor(`the message "${text}" to fail`, () => {
        const found = agents.listQueue(payer.id).deliveries.find((item) => item.text === text);
        return found && ["completed", "failed", "interrupted", "cancelled"].includes(found.status) && idle(payer.id)
          ? found
          : null;
      });
      const messages = database.readConversationPage(payer.id, payerThread, { type: "latest" }, 200).messages;
      const start = messages.findLastIndex((message) => message.author === "user" && message.text === text);
      const result: PaymentCaseResult = {
        status: delivery.status,
        error: errors.slice(errorsBefore).find((error) => error.agentId === payer.id)?.message ?? null,
        notice: messages.slice(start + 1).findLast((message) => message.author === "system")?.text ?? null,
      };
      report.paymentCases[`${text} ${label}`] = result;
      const [lead = ""] = sourceText(
        source === "account"
          ? "error.provider.claudeCustomEndpointAccountBilling"
          : "error.provider.claudeCustomEndpointBilling",
        { host, detail: "" },
      ).split("\n");
      const shownLead = lead.length < 400 ? `${lead}\n` : "";
      const shownDetail = result.error?.slice(shownLead.length) ?? "";
      if (
        result.status !== "failed" ||
        result.error === null ||
        result.notice !== result.error ||
        userErrorMessage(result.error, "") !== result.error ||
        !result.error.startsWith(shownLead) ||
        !(shownDetail === detail || (shownDetail.endsWith("…") && detail.startsWith(`${shownDetail.slice(0, -1)} `)))
      )
        report.failures.push(`a refusal for the balance, ${text} ${label}: ${JSON.stringify(result)}.`);
    }
  }
  const lost = await runCase(REASONING_THEN_LOST);
  if (lost.status !== "completed" || lost.runs !== 2 || lost.lastAnswer !== "Done.")
    report.failures.push(
      `a lost session after only reasoning: ${JSON.stringify(lost)}, not a second run with an answer.`,
    );
  const leftReasoning = database
    .readConversationPage(agent.id, threadId, { type: "latest" }, 200)
    .messages.filter((message) => message.id.endsWith(":reasoning"));
  if (leftReasoning.length > 0)
    report.failures.push(`the chat keeps the reasoning of the first run: ${JSON.stringify(leftReasoning)}.`);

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
