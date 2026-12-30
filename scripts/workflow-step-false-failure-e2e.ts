import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { encodeHealthReadAnswer } from "@openbot/contracts/health";
import {
  AGENT_PROVIDERS,
  type ChannelTask,
  latestTurnAnswer,
  type WorkflowGraph,
  type WorkflowRunDetail,
} from "@openbot/contracts/ipc";
import { UI_HEALTH_FIELD_ID, uiBlockAnswersFromResponse } from "@openbot/contracts/ui-blocks";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { RequestId } from "../src/backend/protocol";
import type { WorkflowsHandle } from "../src/backend/workflows/workflows";
import { completeLines } from "./complete-lines";

const OUT = resolve(import.meta.dirname, "../.openbot-build/workflow-step-false-failure-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-workflow-false-failure-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { WorkflowGitHubStore } = await import("../src/backend/workflows/workflow-github-store");
const { WorkflowRunStore } = await import("../src/backend/workflows/workflow-run-store");
const { WorkflowStore } = await import("../src/backend/workflows/workflow-store");
const { channelAssignment, channelTask } = await import("./channel-service-e2e-support");
const { workflowScheduleDueAt } = await import("../src/backend/workflows/workflow-triggers");
const { createWorkflows, workflowNoticeEvent } = await import("../src/backend/workflows/workflows");

const CALL_MARK = "FAILURE-CALL";
const ANSWER = "Selected 50 posts and saved the evidence.";
const NOTHING_FAILED = "Ninguno; la consulta REST autenticada devolvió 50 entradas válidas y se guardó la evidencia.";
const REAL_FAILURE = "None of the servers responded.";
const LABELED_FAILURE = "N/A: the API returned 503.";
const REFUSED_FAILURE = "N/A. The API returned 503.";
const REPEATED_FAILURE = "The API returned 503.";
const THEN = " THEN ";
const WITHDRAW = "WITHDRAW";
const GIVE_ANSWER = "GIVE-ANSWER";
const SILENT = "SILENT-STEP";
const SILENT_ONCE = `${SILENT} ONCE`;
const SAYS_QUIET = `${SILENT} [[no-update]]`;
const ANSWER_SUMMARY = "Selected 50 posts.";
const LIMIT_MARK = "REACH-USAGE-LIMIT";
const READ_MARK = "READ-TOOL";
const CARD_MARK = "ASK-WITH-CARD";
const CARD_TITLE = "Publish the report?";
const FIRST_TITLE = "Archive the report?";
const SECOND_TITLE = "Send the report?";
const FOLLOW_UP_TITLE = "Delete the draft?";
const KEEPS_WORKING = `${CARD_MARK} KEEP-WORKING`;
const ASKS_TWICE = `${CARD_MARK} TWICE`;
const ASKS_HEALTH = `${CARD_MARK} HEALTH`;
const HEALTH_TITLE = "Share your steps?";
const HEALTH_STEPS = 4321;
const HEALTH_READ = {
  reason: HEALTH_TITLE,
  types: ["steps"],
  start: new Date(Date.now() - 2 * 86_400_000).toISOString(),
};
const ASKS_AGAIN = `${ASKS_TWICE} THEN-AGAIN`;
const STEERED = "STEERED";
const CARD_WAIT_REPLY = "I wait for your approval.";
const CARD_ANSWER_REPLY = "The user answered the card.";
const OTHER_MESSAGE = "What is the time?";
const ANSWER_LIMIT_MS = 300;
const LIMITED_MODEL = "gpt-6.3-astra";

const FAKE_CODEX = `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const LOG = ${JSON.stringify(fakeLog)};
const config = { config: { mcp_servers: {} }, layers: [{ name: { type: "user", file: "/fake/.codex/config.toml", profile: null }, version: "1", config: { mcp_servers: {} } }] };
let buffer = "";
let threads = 0;
let turns = 0;
const waiting = new Map();
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});
const log = (entry) => appendFileSync(LOG, JSON.stringify(entry) + "\\n");
const logTurn = (text) => appendFileSync(LOG + ".turns", JSON.stringify(text) + "\\n");
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const finish = (threadId, turnId, text) => {
  const item = { type: "agentMessage", id: "message-" + turnId, text, phase: "final_answer" };
  write({ method: "item/completed", params: { threadId, turnId, item } });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
};
const answerCall = (turnId, status) => ({ type: "dynamicToolCall", id: "answer-" + turnId, namespace: "openbot", tool: "workflow_answer", arguments: {}, status });
const callTool = (threadId, turnId, [reason, ...reasons]) => {
  const id = "tool-" + turnId + "-" + reasons.length;
  const givesAnswer = reason === ${JSON.stringify(GIVE_ANSWER)};
  waiting.set(id, { threadId, turnId, reasons, givesAnswer });
  if (givesAnswer) write({ method: "item/started", params: { threadId, turnId, item: answerCall(turnId, "inProgress") } });
  write({
    id,
    method: "item/tool/call",
    params: {
      threadId,
      turnId,
      callId: "call-" + id,
      namespace: "openbot",
      tool: "tool_call",
      arguments: givesAnswer
        ? { name: "openbot.workflow_answer", arguments: { answer: { summary: ${JSON.stringify(ANSWER_SUMMARY)} } } }
        : { name: "openbot.routine_report_failure", arguments: reason === ${JSON.stringify(WITHDRAW)} ? { withdraw: true } : { reason } },
    },
  });
};
const readTool = (threadId, turnId, tool, args) => {
  const id = "read-" + turnId;
  waiting.set(id, { threadId, turnId, reasons: [], givesAnswer: false });
  write({ id, method: "item/tool/call", params: { threadId, turnId, callId: id, namespace: "openbot", tool: "tool_call", arguments: { name: "openbot." + tool, arguments: args } } });
};
const cardReply = (text) => {
  const workflow = [...text.matchAll(/A step of the workflow "([^"]+)"/g)].at(-1);
  return workflow && text.includes("--- task of the step ---") ? ${JSON.stringify(CARD_ANSWER_REPLY)} + " " + workflow[1] : "What does this answer?";
};
let cards = 0;
const askWithCard = (threadId, turnId, [title, ...titles] = [${JSON.stringify(CARD_TITLE)}], keepsWorking = false) => {
  const id = "card-" + turnId + "-" + (++cards);
  waiting.set(id, { threadId, turnId, reasons: [], givesAnswer: false, titles, keepsWorking, reply: ${JSON.stringify(CARD_WAIT_REPLY)} });
  const block = { type: "confirm", title, actions: [{ id: "publish", label: "Publish" }] };
  write({ id, method: "item/tool/call", params: { threadId, turnId, callId: id, namespace: "openbot", tool: "ask_ui", arguments: { block } } });
};
const askHealth = (threadId, turnId, reply = "") => {
  const id = "health-" + turnId;
  waiting.set(id, { threadId, turnId, reasons: [], givesAnswer: false, healthReply: reply, reply: ${JSON.stringify(CARD_WAIT_REPLY)} });
  write({ id, method: "item/tool/call", params: { threadId, turnId, callId: id, namespace: "openbot", tool: "read_health", arguments: ${JSON.stringify(HEALTH_READ)} } });
};
const silentOnce = new Set();
const endSilent = (threadId, turnId, mark) => {
  const used = mark.match(/WITH (\\S+)/)?.[1];
  const item = used
    ? { type: "dynamicToolCall", id: "used-" + turnId, namespace: "openbot", tool: used, arguments: {} }
    : { type: "commandExecution", id: "command-" + turnId, command: "ls", cwd: "/tmp" };
  write({ method: "item/started", params: { threadId, turnId, item: { ...item, status: "inProgress" } } });
  write({ method: "item/completed", params: { threadId, turnId, item: { ...item, status: "completed", ...(used ? { success: true, contentItems: [] } : { aggregatedOutput: "", exitCode: 0 }) } } });
  if (mark === ${JSON.stringify(SAYS_QUIET)}) return finish(threadId, turnId, "[[no-update]]");
  if (mark === ${JSON.stringify(SILENT_ONCE)} && silentOnce.has(mark)) return finish(threadId, turnId, ${JSON.stringify(ANSWER)});
  silentOnce.add(mark);
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
};
const reachLimit = (threadId, turnId) => {
  const error = { message: "You've hit your usage limit. Try again later.", codexErrorInfo: "usageLimitExceeded", additionalDetails: null };
  write({ method: "error", params: { threadId, turnId, error, willRetry: false } });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error } } });
};
const answer = (message) => {
  const params = message.params || {};
  switch (message.method) {
    case "initialize": return write({ id: message.id, result: {} });
    case "account/read": return write({ id: message.id, result: { account: { type: "chatgpt", email: "codex@example.com" } } });
    case "account/rateLimits/read": return write({ id: message.id, result: { rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null } });
    case "model/list": return write({ id: message.id, result: { data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }, { model: ${JSON.stringify(LIMITED_MODEL)}, displayName: "GPT-6.3 Astra" }] } });
    case "plugin/list": return write({ id: message.id, result: { marketplaces: [] } });
    case "config/read": return write({ id: message.id, result: config });
    case "config/batchWrite": return write({ id: message.id, result: {} });
    case "thread/start": return write({ id: message.id, result: { thread: { id: "thread-" + process.pid + "-" + (++threads), turns: [] } } });
    case "thread/resume": return write({ id: message.id, result: { thread: { id: params.threadId, turns: [] } } });
    case "thread/unsubscribe": return write({ id: message.id, result: { status: "Unsubscribed" } });
    case "thread/turns/list":
    case "thread/items/list": return write({ id: message.id, result: { data: [], nextCursor: null } });
    case "thread/read": return write({ id: message.id, result: { thread: { id: params.threadId, turns: [] } } });
    case "turn/start": {
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const text = (params.input || []).map((item) => item.text || "").join("\\n");
      write({ id: message.id, result: { turn: { id: turnId, status: "inProgress", items: [] } } });
      write({ method: "turn/started", params: { threadId: params.threadId, turn: { id: turnId } } });
      logTurn(text);
      const newest = [${JSON.stringify(CARD_MARK)}, "> " + ${JSON.stringify(CARD_TITLE)}, "> " + ${JSON.stringify(FIRST_TITLE)}, "> " + ${JSON.stringify(SECOND_TITLE)}, "> " + ${JSON.stringify(FOLLOW_UP_TITLE)}, "> " + ${JSON.stringify(HEALTH_TITLE)}, "Write the summary.", ${JSON.stringify(OTHER_MESSAGE)}]
        .map((mark) => ({ mark, at: text.lastIndexOf(mark) }))
        .sort((left, right) => right.at - left.at)[0];
      if (text.includes(${JSON.stringify(CARD_MARK)})) {
        const task = text.slice(newest.at);
        if (task.startsWith(${JSON.stringify(KEEPS_WORKING)})) return askWithCard(params.threadId, turnId, undefined, true);
        if (task.startsWith(${JSON.stringify(ASKS_HEALTH)})) return askHealth(params.threadId, turnId);
        if (newest.mark === "> " + ${JSON.stringify(HEALTH_TITLE)}) return askHealth(params.threadId, turnId, cardReply(text));
        if (task.startsWith(${JSON.stringify(ASKS_TWICE)})) return askWithCard(params.threadId, turnId, [${JSON.stringify(FIRST_TITLE)}, ${JSON.stringify(SECOND_TITLE)}]);
        if (newest.mark === ${JSON.stringify(CARD_MARK)}) return askWithCard(params.threadId, turnId);
        if (newest.mark === "> " + ${JSON.stringify(FIRST_TITLE)} && text.includes(${JSON.stringify(ASKS_AGAIN)})) return void setTimeout(() => askWithCard(params.threadId, turnId, [${JSON.stringify(FOLLOW_UP_TITLE)}]), 1500);
        if (newest.mark === "> " + ${JSON.stringify(FIRST_TITLE)}) return void setTimeout(() => finish(params.threadId, turnId, "I still wait for the second answer."), 1500);
        return finish(params.threadId, turnId, newest.mark.startsWith("> ") ? cardReply(text) : "Done.");
      }
      if (text.includes("> " + ${JSON.stringify(CARD_TITLE)})) return finish(params.threadId, turnId, cardReply(text));
      const read = [...text.matchAll(/READ-TOOL (\\S+) (\\{.*?\\})/g)].at(-1);
      if (read) return readTool(params.threadId, turnId, read[1], JSON.parse(read[2]));
      if (text.includes(${JSON.stringify(LIMIT_MARK)})) return reachLimit(params.threadId, turnId);
      if (text.lastIndexOf("Your answer did not fit") > text.lastIndexOf(${JSON.stringify(CALL_MARK)})) return finish(params.threadId, turnId, JSON.stringify({ summary: ${JSON.stringify(ANSWER_SUMMARY)} }));
      const match = text.includes(${JSON.stringify(CALL_MARK)}) ? [...text.matchAll(/<<REASON([\\s\\S]*?)REASON>>/g)].at(-1) : null;
      if (!match) return setTimeout(() => finish(params.threadId, turnId, "Done."), 20);
      if (match[1].startsWith(${JSON.stringify(SILENT)})) return endSilent(params.threadId, turnId, match[1]);
      return callTool(params.threadId, turnId, match[1].split(${JSON.stringify(THEN)}));
    }
    case "turn/steer": {
      write({ id: message.id, result: { turnId: params.expectedTurnId } });
      logTurn(${JSON.stringify(STEERED)});
      const item = { type: "userMessage", id: "steer-" + params.clientUserMessageId, clientId: params.clientUserMessageId, content: params.input };
      write({ method: "item/started", params: { threadId: params.threadId, turnId: params.expectedTurnId, item } });
      write({ method: "item/completed", params: { threadId: params.threadId, turnId: params.expectedTurnId, item } });
      return;
    }
    case "turn/interrupt": {
      write({ id: message.id, result: {} });
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    }
    default:
      return write({ id: message.id, error: { code: -32601, message: "Method not found: " + message.method } });
  }
};
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (line) {
      const message = JSON.parse(line);
      if (message.method && message.id !== undefined) answer(message);
      else if (!message.method && waiting.has(message.id)) {
        const turn = waiting.get(message.id);
        waiting.delete(message.id);
        log({ turnId: turn.turnId, result: message.result ?? null, error: message.error ?? null });
        if (turn.givesAnswer) {
          const { threadId, turnId } = turn;
          write({ method: "item/completed", params: { threadId, turnId, item: { ...answerCall(turnId, "completed"), success: message.result?.success } } });
          return write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
        }
        if (turn.keepsWorking) return;
        if (turn.healthReply && JSON.stringify(message.result).includes("${HEALTH_STEPS}")) return finish(turn.threadId, turn.turnId, turn.healthReply);
        if (turn.titles && turn.titles.length > 0) askWithCard(turn.threadId, turn.turnId, turn.titles);
        else if (turn.reasons.length > 0) callTool(turn.threadId, turn.turnId, turn.reasons);
        else finish(turn.threadId, turn.turnId, turn.reply || ${JSON.stringify(ANSWER)});
      }
    }
    newline = buffer.indexOf("\\n");
  }
});
`;

interface ToolLog {
  turnId: string;
  result: { success: boolean; contentItems: { type: string; text: string }[] } | null;
  error: unknown;
}

const unused = () => Effect.die(new Error("Not used by this check."));
const browser: AgentBrowserHost = {
  listTabs: () => [],
  toolCanUseTab: () => false,
  beginTakeover: unused,
  endTakeover: () => {},
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};

const report: {
  calls: { turnId: string; success: boolean | null; text: string }[];
  runs: Record<string, { status: string; steps: { nodeId: string; status: string; error: string | null }[] }>;
  checks: { name: string; passed: boolean }[];
  passed: boolean;
  error?: string;
} = { calls: [], runs: {}, checks: [], passed: false };

function pass(name: string, condition: boolean, detail?: string) {
  report.checks.push({ name, passed: condition });
  assert.ok(condition, detail ? `${name}: ${detail}` : name);
}

async function waitFor<T>(label: string, read: () => Promise<T | null | undefined | false>, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

function toolLogs(): ToolLog[] {
  let text = "";
  try {
    text = readFileSync(fakeLog, "utf8");
  } catch {
    return [];
  }
  return completeLines(text)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function startedTurns(): string[] {
  return completeLines(readFileSync(`${fakeLog}.turns`, "utf8"))
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
let workflows: WorkflowsHandle | null = null;
const askedCards: RequestId[] = [];
const openServices = () => {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    timezone: () => "UTC",
    approvalAutomation: {
      autoApproves: () => true,
      set: () => Effect.succeed({ defaultAutoApprove: true, autoApproveOverrides: {} }),
    },
    workflowTools: () => {
      assert.ok(workflows, "The workflow service is not ready.");
      return workflows;
    },
    userAnswerLimitMs: ANSWER_LIMIT_MS,
  });
  agents.on("event", (event) => {
    if (event.type === "prompt") askedCards.push(event.requestId);
    if (workflows && workflowNoticeEvent(event)) Effect.runFork(workflows.notice(event));
  });
  return { database, store, mailbox, agents };
};
let { database, store, mailbox, agents } = openServices();

const graphOf = (agentId: string, reason: string, answer?: string): WorkflowGraph => ({
  nodes: [
    { id: "prompt", kind: "prompt", at: { x: 0, y: 0 }, fields: { text: "Select the posts of today." } },
    {
      id: "select",
      kind: "agent",
      at: { x: 300, y: 0 },
      fields: { agentId, task: `${CALL_MARK} <<REASON${reason}REASON>>`, ...(answer ? { answer } : {}) },
    },
    { id: "next", kind: "agent", at: { x: 600, y: 0 }, fields: { agentId, task: "Write the summary." } },
  ],
  edges: [
    { id: "prompt-select", from: "prompt", to: "select", type: "text" },
    { id: "select-next", from: "select", to: "next", type: "text" },
  ],
  strokes: [],
});

async function runWorkflow(name: string, agentId: string, reason: string, answer?: string) {
  assert.ok(workflows);
  const handle = workflows;
  const before = toolLogs().length;
  const created = await runCauseEffect(handle.create({ title: name }));
  const saved = await runCauseEffect(
    handle.saveGraph({
      workflowId: created.summary.id,
      baseRevision: created.revision,
      graph: graphOf(agentId, reason, answer),
    }),
  );
  assert.ok(saved.ok, name);
  const started = await runCauseEffect(
    handle.startRun({ workflowId: created.summary.id, requestId: crypto.randomUUID() }),
  );
  const detail: WorkflowRunDetail = await waitFor(`${name} to end`, async () => {
    await Effect.runPromise(handle.sweep());
    const current = await runCauseEffect(handle.run(started.run.id));
    return current.run.status !== "running" && current;
  });
  const entry = toolLogs()[before];
  const call = {
    turnId: entry?.turnId ?? "",
    success: entry ? entry.result?.success === true : null,
    text: entry?.result?.contentItems.map((item) => item.text).join("\n") ?? JSON.stringify(entry?.error ?? null),
  };
  report.calls.push(call);
  report.runs[name] = {
    status: detail.run.status,
    steps: detail.steps.map((step) => ({ nodeId: step.nodeId, status: step.status, error: step.error ?? null })),
  };
  const step = (nodeId: string) => detail.steps.find((candidate) => candidate.nodeId === nodeId);
  return { call, detail, select: step("select"), next: step("next") };
}

try {
  await runCauseEffect(agents.initialize());
  const openWorkflows = () =>
    Effect.runPromise(
      createWorkflows({
        store: new WorkflowStore({ database, nextDueAt: workflowScheduleDueAt(() => "UTC") }),
        runs: new WorkflowRunStore({ database }),
        github: new WorkflowGitHubStore({ database }),
        githubApp: () => null,
        delivery: (deliveryId) => {
          const found = mailbox.getDelivery(deliveryId)?.delivery;
          return found ? { status: found.status, turnId: found.turnId, error: found.error } : null;
        },
        queuedWait: (deliveryId) => agents.queuedWait(deliveryId),
        turnAnswer: (agentId, turnId) =>
          latestTurnAnswer(store.database.readTurnAssistantMessages(agentId, turnId), turnId)?.text ?? null,
        sendHandoff: (input) => agents.enqueueRoutineHandoff(input),
        agentStepEnded: (stepId) => agents.closeWorkflowStepQuestions(stepId),
        agentStepCard: (stepId) => agents.workflowStepCard(stepId),
        stopDelivery: (agentId, deliveryId) => agents.stopHandoff(agentId, deliveryId),
        generateText: () => Effect.fail({ message: "No model step runs in this test." }),
        notify: () => {},
        connectionOn: () => false,
        post: () => Effect.die(new Error("No output step runs in this test.")),
        changed: () => {},
        rearm: () => {},
        timezone: () => "UTC",
      }),
    );
  workflows = await openWorkflows();
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Selector",
      description: "Selector picks posts.",
      avatarSeed: "selector",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitFor("the first chat turn to end", async () =>
    agents
      .listQueue(agent.id)
      .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status)),
  );

  const quiet = await runWorkflow("nothing failed", agent.id, NOTHING_FAILED);
  pass(
    "A workflow step's report with a reason that says nothing failed is refused",
    quiet.call.success === false && quiet.call.text.includes("nothing failed"),
    quiet.call.text,
  );
  pass(
    "The step ends done with the agent's answer",
    quiet.select?.status === "done" && quiet.select.output === ANSWER,
    JSON.stringify(quiet.select),
  );
  pass("The next step runs", quiet.next?.status === "done", JSON.stringify(quiet.next));
  pass("The run succeeds", quiet.detail.run.status === "done", JSON.stringify(quiet.detail.run));

  const real = await runWorkflow("real failure", agent.id, `${REAL_FAILURE}${THEN}${REAL_FAILURE}`);
  pass(
    "A real failure that starts with 'None of' is accepted",
    real.call.success === true && real.call.text.includes("failed"),
    real.call.text,
  );
  pass(
    "The step still fails with the reason",
    real.select?.status === "failed" && real.select.error === REAL_FAILURE,
    JSON.stringify(real.select),
  );
  pass("The next step is skipped", real.next?.status === "skipped", JSON.stringify(real.next));

  const labeled = await runWorkflow("labeled failure", agent.id, `${LABELED_FAILURE}${THEN}${LABELED_FAILURE}`);
  pass(
    "A real failure that starts with 'N/A:' is accepted",
    labeled.call.success === true && labeled.select?.status === "failed" && labeled.select.error === LABELED_FAILURE,
    JSON.stringify({ call: labeled.call, select: labeled.select }),
  );

  const repeated = await runWorkflow("repeated failure", agent.id, `${REFUSED_FAILURE}${THEN}${REPEATED_FAILURE}`);
  pass(
    "A refused report tells the agent to report a real failure again with only the cause",
    repeated.call.success === false && repeated.call.text.includes("call it again with only the cause"),
    repeated.call.text,
  );
  pass(
    "The second report in the same turn fails the step",
    repeated.select?.status === "failed" && repeated.select.error === REPEATED_FAILURE,
    JSON.stringify(repeated.select),
  );

  const standing = await runWorkflow("standing failure", agent.id, REAL_FAILURE);
  pass(
    "A step that answers after one failure report and does not take it back fails (#42654)",
    standing.select?.status === "failed" &&
      standing.select.error === REAL_FAILURE &&
      standing.next?.status === "skipped",
    JSON.stringify({ select: standing.select, next: standing.next }),
  );

  const withdrawn = await runWorkflow("withdrawn failure", agent.id, `${REAL_FAILURE}${THEN}${WITHDRAW}`);
  pass(
    "A step that takes its failure report back ends done (#39228)",
    withdrawn.call.text.includes("check-your-reason") &&
      withdrawn.select?.status === "done" &&
      withdrawn.next?.status === "done",
    JSON.stringify({ call: withdrawn.call, select: withdrawn.select, next: withdrawn.next }),
  );

  const nothingFailed = await runWorkflow("report, then none", agent.id, `${REAL_FAILURE}${THEN}${NOTHING_FAILED}`);
  pass(
    "A reason that says nothing failed takes an earlier report of the step back (#42654)",
    nothingFailed.select?.status === "done" && nothingFailed.next?.status === "done",
    JSON.stringify({ select: nothingFailed.select, next: nothingFailed.next }),
  );

  const answered = await runWorkflow(
    "answered with the tool",
    agent.id,
    `${REAL_FAILURE}${THEN}${GIVE_ANSWER}`,
    "summary: text",
  );
  pass(
    "A step that gives its answer with workflow_answer after one failure report ends done (#39228)",
    answered.select?.status === "done" && answered.select.output?.includes(ANSWER_SUMMARY) === true,
    JSON.stringify(answered.select),
  );

  const noAnswer = sourceText("error.provider.workflowStepNoAnswer", { provider: "ChatGPT" });
  const silent = await runWorkflow("no answer", agent.id, SILENT_ONCE);
  pass(
    "A step that works and writes no answer fails with the reason, and the next step is skipped (#45889)",
    silent.detail.run.status === "failed" &&
      silent.select?.status === "failed" &&
      silent.select.error === noAnswer &&
      silent.next?.status === "skipped",
    JSON.stringify({ run: silent.detail.run, select: silent.select, next: silent.next }),
  );
  const handle = workflows;
  await runCauseEffect(handle.retryStep({ stepId: silent.select?.id ?? "", requestId: crypto.randomUUID() }));
  const retried = await waitFor("the retried run to end", async () => {
    await Effect.runPromise(handle.sweep());
    const current = await runCauseEffect(handle.run(silent.detail.run.id));
    return current.run.status !== "running" && current;
  });
  pass(
    "Retry of that step runs it again, and the run ends done",
    retried.run.status === "done" &&
      retried.steps.findLast((step) => step.nodeId === "select")?.output === ANSWER &&
      retried.steps.findLast((step) => step.nodeId === "next")?.status === "done",
    JSON.stringify(retried),
  );

  const saysQuiet = await runWorkflow("nothing to report", agent.id, SAYS_QUIET);
  pass(
    "A step that says it has nothing to report still ends done with no output",
    saysQuiet.select?.status === "done" && !saysQuiet.select.output && saysQuiet.detail.run.status === "done",
    JSON.stringify(saysQuiet.detail),
  );
  for (const tool of ["execute_data", "messaging_post"]) {
    const delivered = await runWorkflow(`result with ${tool}`, agent.id, `${SILENT} WITH ${tool}`);
    pass(
      `A step that leaves its result with ${tool} and writes no answer still ends done`,
      delivered.select?.status === "done" && delivered.detail.run.status === "done",
      JSON.stringify(delivered.detail),
    );
  }
  const corrected = await runWorkflow("no typed answer", agent.id, `${SILENT} TYPED`, "summary: text");
  pass(
    "A step with answer fields and no answer is still asked to correct it",
    corrected.select?.status === "done" && corrected.select.output?.includes(ANSWER_SUMMARY) === true,
    JSON.stringify(corrected.detail),
  );

  const limited = await runCauseEffect(
    agents.createAgent({
      name: "Limited",
      description: "Limited reaches its usage limit.",
      avatarSeed: "limited",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitFor("the first chat turn of the second agent to end", async () =>
    agents
      .listQueue(limited.id)
      .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status)),
  );
  await runCauseEffect(agents.updateAgent({ agentId: agent.id, provider: "codex", model: "gpt-6-luna" }));
  await runCauseEffect(agents.updateAgent({ agentId: limited.id, provider: "codex", model: LIMITED_MODEL }));
  const held = await runCauseEffect(workflows.create({ title: "Held step" }));
  const heldGraph = await runCauseEffect(
    workflows.saveGraph({
      workflowId: held.summary.id,
      baseRevision: held.revision,
      graph: {
        nodes: [
          {
            id: "select",
            kind: "agent",
            at: { x: 0, y: 0 },
            fields: { agentId: limited.id, task: LIMIT_MARK, runIn: "thread" },
          },
        ],
        edges: [],
        strokes: [],
      },
    }),
  );
  assert.ok(heldGraph.ok);
  const { run: heldRun } = await runCauseEffect(
    workflows.startRun({ workflowId: held.summary.id, requestId: crypto.randomUUID() }),
  );
  await waitFor("the limit to hold the thread", async () =>
    agents.listTasks(limited.id).tasks.some((task) => task.hold === "usage-limit"),
  );
  const saveTeamChannel = async () => {
    const channelId = crypto.randomUUID();
    await runCauseEffect(
      agents.channels.command(
        {
          type: "save",
          operationId: crypto.randomUUID(),
          channelId,
          draft: {
            name: "Team",
            title: "",
            instructions: "",
            members: [{ agentId: agent.id }, { agentId: limited.id }],
            leadAgentId: agent.id,
          },
        },
        { id: "local", name: "Alex" },
      ),
    );
    return channelId;
  };
  const readTool = async (tool: string, args: Record<string, string>) => {
    const before = toolLogs().length;
    await runCauseEffect(
      agents.sendMessage({ agentId: agent.id, text: `${READ_MARK} ${tool} ${JSON.stringify(args)}` }),
    );
    const entry = await waitFor(`the answer of ${tool}`, async () => toolLogs()[before]);
    return JSON.parse(entry.result?.contentItems[0]?.text ?? "null");
  };
  const { agents: rows } = await readTool("list_agents", {});
  const row = rows.find(({ id }: { id: string }) => id === limited.id);
  pass(
    "An agent with a waiting thread message is queued with the reason, not ready (#41972)",
    row?.status === "queued" &&
      row.queuedMessages === 0 &&
      row.queuedThreadMessages === 1 &&
      row.queuedBecause === "usage-limit",
    JSON.stringify(row),
  );
  const { steps: heldSteps } = await readTool("read_workflow_runs", {
    workflowId: held.summary.id,
    runId: heldRun.id,
  });
  pass(
    "The queued step gives the same reason and tells the agent not to run it again (#41972)",
    heldSteps[0]?.status === "running" &&
      heldSteps[0].waitsInAgentQueue === true &&
      heldSteps[0].queuedBecause === "usage-limit" &&
      heldSteps[0].note.includes("do not run it again"),
    JSON.stringify(heldSteps),
  );
  const { agents: freeRows } = await readTool("list_agents", {});
  const freeRow = freeRows.find(({ id }: { id: string }) => id === agent.id);
  pass(
    "An agent with no waiting thread message has no thread count",
    freeRow !== undefined && !("queuedThreadMessages" in freeRow) && !("queuedBecause" in freeRow),
    JSON.stringify(freeRow),
  );

  const team = await saveTeamChannel();
  const archivedTeam = await saveTeamChannel();
  const channelStore = agents.channels.store;
  const queuedPart = (channelId: string, fields: Partial<ChannelTask> = {}) =>
    channelTask({ channelId, ownerAgentId: agent.id, state: "queued", ...fields });
  const runningPart = channelTask({ channelId: team, ownerAgentId: agent.id });
  const stoppedPart = queuedPart(team, { state: "paused" });
  channelStore.update(channelStore.get(team), {
    tasks: [
      runningPart,
      stoppedPart,
      queuedPart(team),
      queuedPart(team),
      queuedPart(team, { rootTaskId: stoppedPart.id }),
      queuedPart(team, { dependencies: [runningPart.id] }),
      queuedPart(team, { ownerAgentId: null }),
    ],
    assignments: [channelAssignment(runningPart)],
  });
  channelStore.update(channelStore.get(archivedTeam), { tasks: [queuedPart(archivedTeam)] });
  channelStore.update({ ...channelStore.get(archivedTeam), archived: true }, {});
  const waitingRow = async () => {
    const { agents: listed } = await readTool("list_agents", {});
    return listed.find(({ id }: { id: string }) => id === agent.id);
  };
  const busyRow = await waitingRow();
  pass(
    "The agent list counts the messages that wait for an agent in a channel (#42420)",
    busyRow?.queuedMessages === 0 && busyRow.queuedChannelMessages === 2,
    JSON.stringify(busyRow),
  );
  channelStore.update(channelStore.get(team), {
    tasks: channelStore.tasks(team).map((task) => ({ ...task, state: "cancelled" as const })),
  });
  const clearedRow = await waitingRow();
  pass(
    "An agent with no waiting channel message has no channel count",
    clearedRow !== undefined && !("queuedChannelMessages" in clearedRow),
    JSON.stringify(clearedRow),
  );

  const approver = await runCauseEffect(
    agents.createAgent({
      name: "Approver",
      description: "Approver asks before it publishes.",
      avatarSeed: "approver",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await runCauseEffect(agents.updateAgent({ agentId: approver.id, provider: "codex", model: "gpt-6-luna" }));
  const workflowNames = new Map<string, string>();
  const startCard = async (name: string, task = CARD_MARK) => {
    assert.ok(workflows);
    const asked = askedCards.length;
    const logged = toolLogs().length;
    const created = await runCauseEffect(workflows.create({ title: name }));
    workflowNames.set(created.summary.id, name);
    const saved = await runCauseEffect(
      workflows.saveGraph({
        workflowId: created.summary.id,
        baseRevision: created.revision,
        graph: {
          nodes: [
            { id: "select", kind: "agent", at: { x: 0, y: 0 }, fields: { agentId: approver.id, task } },
            {
              id: "next",
              kind: "agent",
              at: { x: 300, y: 0 },
              fields: { agentId: approver.id, task: "Write the summary." },
            },
          ],
          edges: [{ id: "select-next", from: "select", to: "next", type: "text" }],
          strokes: [],
        },
      }),
    );
    assert.ok(saved.ok, name);
    const { run } = await runCauseEffect(
      workflows.startRun({ workflowId: created.summary.id, requestId: crypto.randomUUID() }),
    );
    const read = async () => {
      assert.ok(workflows);
      return runCauseEffect(workflows.run(run.id));
    };
    const requestId = await waitFor(`the card of "${name}" to leave its turn`, async () => {
      const step = (await read()).steps[0];
      const delivery = step ? mailbox.deliveryForKey(`workflow-step:${step.id}`)?.delivery : null;
      const left = delivery?.status === "completed" || (task === KEEPS_WORKING && toolLogs().length > logged);
      return left && askedCards[asked];
    });
    await Effect.runPromise(workflows.sweep());
    const waitingRun = await read();
    pass(
      `${name}: the step waits after its turn ended, and the next step does not start (#20481)`,
      waitingRun.run.status === "running" && waitingRun.steps.length === 1 && waitingRun.steps[0]?.status === "running",
      JSON.stringify(waitingRun),
    );
    const ended = async () => {
      const detail = await waitFor(`"${name}" to end`, async () => {
        const current = await read();
        return current.run.status !== "running" && current;
      });
      report.runs[name] = {
        status: detail.run.status,
        steps: detail.steps.map((step) => ({ nodeId: step.nodeId, status: step.status, error: step.error ?? null })),
      };
      return {
        detail,
        select: detail.steps.find((step) => step.nodeId === "select"),
        next: detail.steps.find((step) => step.nodeId === "next"),
      };
    };
    return { runId: run.id, requestId, asked, read, ended };
  };
  const continued = ({ detail, select, next }: Awaited<ReturnType<Awaited<ReturnType<typeof startCard>>["ended"]>>) =>
    select?.status === "done" &&
    select.output === `${CARD_ANSWER_REPLY} ${workflowNames.get(detail.run.workflowId)}` &&
    next?.status === "done";
  const unanswered = ({ select, next }: Awaited<ReturnType<Awaited<ReturnType<typeof startCard>>["ended"]>>) =>
    select?.status === "failed" &&
    select.error === sourceText("error.workflow.questionClosed") &&
    next?.status === "skipped";

  const publish = (requestId: RequestId | undefined, title = CARD_TITLE) => {
    assert.ok(requestId !== undefined, `The card "${title}" is not open.`);
    const answers = uiBlockAnswersFromResponse(
      { type: "confirm", title, actions: [{ id: "publish", label: "Publish" }] },
      { actionId: "publish" },
    );
    return runCauseEffect(agents.respondToPrompt({ requestId, answers }));
  };
  const lateCard = await startCard("late answer");
  await publish(lateCard.requestId);
  const lateEnd = await lateCard.ended();
  pass("A late answer continues the same run with no retry (#20481)", continued(lateEnd), JSON.stringify(lateEnd));

  const skippedCard = await startCard("skipped card");
  await runCauseEffect(agents.respondToPrompt({ requestId: skippedCard.requestId, answers: {} }));
  const skippedEnd = await skippedCard.ended();
  pass("Skip continues the run and tells the agent", continued(skippedEnd), JSON.stringify(skippedEnd));

  const healthCard = await startCard("health card", ASKS_HEALTH);
  const healthAnswer = encodeHealthReadAnswer({
    timeZone: "UTC",
    buckets: [HEALTH_READ.start.slice(0, 10)],
    totals: { steps: [HEALTH_STEPS] },
    ranges: {},
    latest: {},
  });
  await runCauseEffect(
    agents.respondToPrompt({ requestId: healthCard.requestId, answers: { [UI_HEALTH_FIELD_ID]: [healthAnswer] } }),
  );
  const healthEnd = await healthCard.ended();
  pass(
    "A late Apple Health answer continues the run, and the agent reads the values",
    continued(healthEnd),
    JSON.stringify(healthEnd),
  );

  const messageCard = await startCard("message instead of an answer");
  await runCauseEffect(agents.sendMessage({ agentId: approver.id, text: OTHER_MESSAGE }));
  const messageEnd = await messageCard.ended();
  pass("A message that closes the card fails the step", unanswered(messageEnd), JSON.stringify(messageEnd));

  const stoppedCard = await startCard("stopped run");
  await runCauseEffect(workflows.stopRun(stoppedCard.runId));
  const stoppedEnd = await stoppedCard.ended();
  pass("Stop ends a run that waits for a card", stoppedEnd.detail.run.status === "stopped", JSON.stringify(stoppedEnd));

  const workingCard = await startCard("stopped while the first turn works", KEEPS_WORKING);
  const workingStep = (await workingCard.read()).steps[0];
  const firstDelivery = () =>
    workingStep ? mailbox.deliveryForKey(`workflow-step:${workingStep.id}`)?.delivery : undefined;
  await publish(workingCard.requestId);
  await waitFor("the answer to wait behind the first turn", async () =>
    agents.listQueue(approver.id).deliveries.some(({ status }) => status === "queued"),
  );
  pass("The first turn still works when the answer arrives", firstDelivery()?.status === "running");
  await runCauseEffect(workflows.stopRun(workingCard.runId));
  await workingCard.ended();
  await waitFor("the first turn to stop", async () => firstDelivery()?.status !== "running");
  pass(
    "Stop also ends the first turn of a step that got its answer",
    firstDelivery()?.status === "interrupted" &&
      mailbox.unresolvedDeliveries().every(({ delivery }) => delivery.recipientAgentId !== approver.id),
    JSON.stringify(firstDelivery()),
  );

  await runCauseEffect(agents.updateAgent({ agentId: approver.id, busyMessageMode: "steer" }));
  const twoCards = await startCard("two answers of one step", ASKS_TWICE);
  await publish(twoCards.requestId, FIRST_TITLE);
  await waitFor("the turn of the first answer", async () =>
    startedTurns().some((text) => text.endsWith(`> ${FIRST_TITLE}\n\nPublish`)),
  );
  await publish(askedCards[twoCards.asked + 1], SECOND_TITLE);
  await runCauseEffect(agents.sendMessage({ agentId: approver.id, text: OTHER_MESSAGE }));
  const twoCardsEnd = await twoCards.ended();
  pass("The last answer of a step gives its result", continued(twoCardsEnd), JSON.stringify(twoCardsEnd));
  const secondTurns = startedTurns().filter((text) => text.endsWith(`> ${SECOND_TITLE}\n\nPublish`));
  pass(
    "An answer of a step does not share its turn with another message",
    secondTurns.length === 1 &&
      secondTurns[0]?.includes("--- task of the step ---") === true &&
      !secondTurns[0].includes(OTHER_MESSAGE) &&
      !startedTurns().includes(STEERED),
    JSON.stringify(secondTurns),
  );

  const followUpWaits = (asked: number) =>
    waitFor("the follow-up card and the turn of the second answer", async () => {
      const working = mailbox.unresolvedDeliveries().some(({ delivery }) => delivery.recipientAgentId === approver.id);
      return !working && askedCards[asked + 2] !== undefined;
    });
  const followUp = await startCard("answer that asks again", ASKS_AGAIN);
  const turnsBefore = startedTurns().length;
  await publish(followUp.requestId, FIRST_TITLE);
  await waitFor("the turn of the first answer", async () => startedTurns().length > turnsBefore);
  await publish(askedCards[followUp.asked + 1], SECOND_TITLE);
  await followUpWaits(followUp.asked);
  await Effect.runPromise(workflows.sweep());
  const followUpRun = await followUp.read();
  pass(
    "A new card of an earlier answer holds the step after a later answer",
    followUpRun.run.status === "running" && followUpRun.steps.length === 1,
    JSON.stringify(followUpRun),
  );
  await publish(askedCards[followUp.asked + 2], FOLLOW_UP_TITLE);
  const followUpEnd = await followUp.ended();
  pass("The answer to the new card continues the run", continued(followUpEnd), JSON.stringify(followUpEnd));

  const firstOfTwo = await startCard("first of two steps");
  const secondOfTwo = await startCard("second of two steps");
  await Promise.all([publish(firstOfTwo.requestId), publish(secondOfTwo.requestId)]);
  const bothEnds = await Promise.all([firstOfTwo.ended(), secondOfTwo.ended()]);
  pass(
    "Two steps that get their answers together keep their own results",
    bothEnds.every(continued),
    JSON.stringify(bothEnds),
  );

  const waitingStep = await startCard("step that waits");
  const cardsBefore = askedCards.length;
  const askingStep = startCard("step that asks");
  await waitFor("the card of the second step", async () => askedCards.length > cardsBefore);
  await publish(waitingStep.requestId);
  const asked = await askingStep;
  await publish(asked.requestId);
  const askingEnds = await Promise.all([waitingStep.ended(), asked.ended()]);
  pass(
    "An answer to one step does not close the card of another",
    askingEnds.every(continued),
    JSON.stringify(askingEnds),
  );

  const restart = async () => {
    assert.ok(workflows);
    await Effect.runPromise(workflows.close());
    workflows = null;
    await runCauseEffect(agents.stop());
    database.close();
    ({ database, store, mailbox, agents } = openServices());
    await runCauseEffect(agents.initialize());
    workflows = await openWorkflows();
    await Effect.runPromise(workflows.sweep());
  };
  const answerFirst = async (asked: number) => {
    const turnsBefore = startedTurns().length;
    await publish(askedCards[asked], FIRST_TITLE);
    await waitFor("the turn of the first answer", async () => startedTurns().length > turnsBefore);
  };

  const openSecond = await startCard("restart with one of two cards open", ASKS_TWICE);
  await answerFirst(openSecond.asked);
  await restart();
  const openSecondEnd = await openSecond.ended();
  pass(
    "A restart that closes the second card fails the step while the first answer works",
    unanswered(openSecondEnd),
    JSON.stringify(openSecondEnd),
  );

  const openFollowUp = await startCard("restart with a new card open", ASKS_AGAIN);
  await answerFirst(openFollowUp.asked);
  await publish(askedCards[openFollowUp.asked + 1], SECOND_TITLE);
  await followUpWaits(openFollowUp.asked);
  await restart();
  const openFollowUpEnd = await openFollowUp.ended();
  pass(
    "A restart that closes a new card of an earlier answer fails the step",
    unanswered(openFollowUpEnd),
    JSON.stringify(openFollowUpEnd),
  );

  const restartCard = await startCard("restart");
  await restart();
  const restartEnd = await restartCard.ended();
  pass("A restart that closes the card fails the step", unanswered(restartEnd), JSON.stringify(restartEnd));

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  if (workflows) await Effect.runPromise(workflows.close()).catch(() => {});
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
