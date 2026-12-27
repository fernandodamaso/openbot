import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { readJsonLines } from "./complete-lines";
import { makePass } from "./e2e-report";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser } from "./provider-fakes/host";
import { isIdle, waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pinned-message-agent-tool-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-pin-tool-"));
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

const CALL_MARK = "PIN-CALL";
const PERSON = { id: "local", name: "Alex" };
const DECISION = "We decided: ship on Friday.";
const QUOTE = "ship on Friday";
const NEWER_COPIES = 25;

const TURN_STEPS = `
const turnSteps = new Map();
const nextStep = (threadId, turnId) => {
  const steps = turnSteps.get(turnId) || [];
  const step = steps.shift();
  if (!step) return finish(threadId, turnId);
  const { __tool, ...args } = step;
  const id = "step-" + turnId + "-" + steps.length;
  waiting.set(id, { threadId, turnId });
  write({
    id,
    method: "item/tool/call",
    params: { threadId, turnId, callId: "call-" + id, namespace: "openbot", tool: "tool_call", arguments: { name: "openbot." + __tool, arguments: args } },
  });
};
`;
const RUN_TURN_STEPS = `
    const marked = message.method === "turn/start" ? markedCall(inputText(message)) : null;
    if (Array.isArray(marked)) {
      const turnId = startTurn(message);
      turnSteps.set(turnId, marked);
      nextStep(message.params.threadId, turnId);
      continue;
    }
    if (!message.method && waiting.has(message.id) && turnSteps.has(waiting.get(message.id).turnId)) {
      const { threadId, turnId } = waiting.get(message.id);
      waiting.delete(message.id);
      log({ turnId, result: message.result ?? null, error: message.error ?? null });
      nextStep(threadId, turnId);
      continue;
    }
`;
const FAKE_CODEX = fakeCodexProgram({
  logPath: fakeLog,
  callMark: CALL_MARK,
  setup: TURN_STEPS,
  onMessage: RUN_TURN_STEPS,
});

interface ToolLog {
  turnId: string;
  result: { success: boolean; contentItems: { type: string; text: string }[] } | null;
  error: unknown;
}

const report: {
  calls: { name: string; success: boolean; text: string }[];
  checks: { name: string; passed: boolean }[];
  passed: boolean;
  error?: string;
} = { calls: [], checks: [], passed: false };

const pass = makePass(report.checks);

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  timezone: () => "UTC",
});

const idle = (agentId: string) =>
  waitFor(
    "the turns to end",
    () =>
      isIdle(agents, agentId) &&
      agents.listTasks(agentId).tasks.every((task) => task.state !== "running" && task.state !== "queued"),
  );

interface PinArgs {
  quote?: string;
  pinned?: boolean;
}

const pinCall = (args: PinArgs) => ({ __tool: "pin_message", ...args });
const callText = (args: PinArgs) => `${CALL_MARK} <<ARGS${JSON.stringify(pinCall(args))}ARGS>>`;
const stepsText = (steps: PinArgs[]) => `${CALL_MARK} <<ARGS${JSON.stringify(steps.map(pinCall))}ARGS>>`;

async function say(agentId: string, text: string) {
  await runCauseEffect(agents.sendMessage({ agentId, text }, PERSON));
  await idle(agentId);
}

async function call(name: string, agentId: string, text: string, where: "chat" | "new-thread" = "chat") {
  const before = readJsonLines<ToolLog>(fakeLog).length;
  if (where === "chat") await runCauseEffect(agents.sendMessage({ agentId, text }, PERSON));
  else await runCauseEffect(agents.startTask({ agentId, text }, PERSON));
  const entry = await waitFor(`${name} tool result`, () => readJsonLines<ToolLog>(fakeLog)[before]);
  await idle(agentId);
  const result = {
    success: entry.result?.success === true,
    text: entry.result?.contentItems.map((item) => item.text).join("\n") ?? JSON.stringify(entry.error),
  };
  report.calls.push({ name, ...result });
  return result;
}

async function pinThenUnpin(name: string, agentId: string, text: string, quote: string) {
  const before = readJsonLines<ToolLog>(fakeLog).length;
  await runCauseEffect(
    agents.sendMessage({ agentId, text: `${text} ${stepsText([{}, { quote, pinned: false }])}` }, PERSON),
  );
  const results = await waitFor(`${name} tool results`, () => {
    const entries = readJsonLines<ToolLog>(fakeLog).slice(before);
    return entries.length === 2 ? entries : undefined;
  });
  await idle(agentId);
  const [pinned, unpinned] = results.map((entry) => ({
    success: entry.result?.success === true,
    text: entry.result?.contentItems.map((item) => item.text).join("\n") ?? JSON.stringify(entry.error),
  }));
  assert.ok(pinned && unpinned);
  report.calls.push({ name: `${name}: pin`, ...pinned }, { name: `${name}: unpin`, ...unpinned });
  return { pinned, unpinned };
}

const pins = (agentId: string) => agents.listPinnedMessages(agentId).pins;

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Planner",
      description: "Planner keeps the plan.",
      avatarSeed: "planner",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await idle(agent.id);
  await say(agent.id, DECISION);

  const pinned = await call("pin by quote", agent.id, `Pin the message "${QUOTE}". ${callText({ quote: QUOTE })}`);
  const decision = pins(agent.id).find((pin) => pin.text === DECISION);
  pass(
    "A quote pins the message that it names in the agent's own chat",
    pinned.success && decision?.pinnedBy.kind === "agent" && decision.taskId === null && pins(agent.id).length === 1,
    `${pinned.text} ${JSON.stringify(pins(agent.id))}`,
  );
  assert.ok(decision);

  for (let reminder = 1; reminder <= NEWER_COPIES; reminder += 1)
    await say(agent.id, `Reminder ${reminder}: ${QUOTE} stays the plan.`);
  const unpinned = await call(
    "unpin by quote",
    agent.id,
    `Unpin "${QUOTE}". ${callText({ quote: QUOTE, pinned: false })}`,
  );
  pass(
    `An unpin by quote removes the pin under ${NEWER_COPIES} newer unpinned copies`,
    unpinned.success && pins(agent.id).length === 0,
    `${unpinned.text} ${JSON.stringify(pins(agent.id))}`,
  );

  const missing = await call("quote only in the request", agent.id, `Pin "zebra". ${callText({ quote: "zebra" })}`);
  pass(
    "A quote that only the request contains pins nothing",
    !missing.success && pins(agent.id).length === 0,
    missing.text,
  );

  const current = await call("pin the request", agent.id, `Pin this message. ${callText({})}`);
  pass(
    "With no quote, the agent pins the current user message",
    current.success && pins(agent.id).some((pin) => pin.text.startsWith("Pin this message.") && pin.author === "user"),
    `${current.text} ${JSON.stringify(pins(agent.id))}`,
  );

  const sameTurn = await pinThenUnpin("one turn", agent.id, "Draft budget: 40.", "Draft budget");
  pass(
    "The agent unpins by quote a message that it pinned in the same turn",
    sameTurn.pinned.success &&
      sameTurn.unpinned.success &&
      !pins(agent.id).some((pin) => pin.text.startsWith("Draft budget")),
    `${sameTurn.unpinned.text} ${JSON.stringify(pins(agent.id))}`,
  );

  await call("pin the first plan", agent.id, `Release plan: May. ${callText({})}`);
  const replaced = await pinThenUnpin("replace a pin", agent.id, "Release plan: June.", "Release plan");
  const plans = pins(agent.id).filter((pin) => pin.text.startsWith("Release plan"));
  pass(
    "An unpin by quote removes the earlier pin and keeps the pin of the same turn",
    replaced.unpinned.success && plans.length === 1 && plans[0]?.text.startsWith("Release plan: June.") === true,
    `${replaced.unpinned.text} ${JSON.stringify(plans)}`,
  );

  await Effect.runPromise(
    agents.setMessagePinned(
      { agentId: agent.id, messageId: decision.messageId, pinned: true },
      { kind: "person", sender: null },
    ),
  );
  const personPin = await call(
    "unpin a person's pin",
    agent.id,
    `Unpin "We decided". ${callText({ quote: "We decided", pinned: false })}`,
  );
  pass(
    "The agent cannot unpin a person's pin",
    !personPin.success &&
      personPin.text.includes("A person pinned") &&
      pins(agent.id).some((pin) => pin.messageId === decision.messageId && pin.pinnedBy.kind === "person"),
    personPin.text,
  );

  const inThread = await call("pin in a side thread", agent.id, `Thread note. ${callText({})}`, "new-thread");
  const task = agents.listTasks(agent.id).tasks.find((candidate) => candidate.origin !== "agent");
  pass(
    "The agent pins in a side thread, and the pin names that thread",
    inThread.success &&
      task !== undefined &&
      pins(agent.id).some((pin) => pin.taskId === task.id && pin.text.startsWith("Thread note.")),
    `${inThread.text} ${JSON.stringify(pins(agent.id))}`,
  );

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
