import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGENT_PROVIDERS, defaultProviderModel } from "@openbot/contracts/ipc";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { claudeProgram, claudeTranscript } from "./provider-fakes/claude-program";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-late-steer-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-claude-late-steer-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const claudeConfig = join(home, ".claude");
const projectsDir = join(claudeConfig, "projects", "stand-in");
const holdMarker = join(root, "holding");
const steerHoldMarker = join(root, "steer-holding");
const steerRelease = join(root, "steer-release");
const checkMarker = join(root, "checking");
const exitMarker = join(root, "exited-");
const EXIT_UNREAD = "exit-unread";
const EXIT_READING = "exit-reading";
const EXIT_BATCH = "exit-batch";
const EXIT_POSTED = "exit-posted";
const EXITS = [EXIT_UNREAD, EXIT_READING, EXIT_BATCH, EXIT_POSTED];
const POSTED_ANSWER = "Answer in the posted result.";
const RESENT_ANSWER = "Answer after the exit.";
const CHECKED = "-checked";
const claudeExecutable = join(root, "claude");
const CLAUDE_MODEL = defaultProviderModel("claude");
const OLD_ANSWER = "Answer of the running turn.";
const STEERED_ANSWER = "Answer of the steered message.";
const STEERED_MESSAGE = "Steered message.";
const SHOWN_ORDER = [OLD_ANSWER, STEERED_MESSAGE, STEERED_ANSWER];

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
  version: "2.1.302",
  body: `${claudeTranscript(projectsDir)}
const useTool = (message) => {
  const id = "toolu_" + message.uuid;
  const input = { command: "run the job", description: "Run the job" };
  write(frame({ type: "assistant", uuid: randomUUID(), user_message_uuid: message.uuid, message: { id: "msg_tool_" + message.uuid,
    type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)}, content: [{ type: "tool_use", id, name: "Bash", input }],
    stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 } } }));
  write(frame({ type: "user", uuid: randomUUID(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }));
};
const begin = (message, text, taken = [message.uuid]) => {
  save({ type: "user", uuid: message.uuid, message: message.message });
  write(frame({ type: "stream_event", uuid: randomUUID(), user_message_uuid: message.uuid, user_message_uuids: taken,
    event: { type: "message_start", message: { id: "msg_" + message.uuid, type: "message", role: "assistant", content: [] } } }));
  write(frame({ type: "stream_event", uuid: randomUUID(),
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } }));
};
const finish = (message, text) => {
  const uuid = randomUUID();
  const reply = { id: "msg_" + message.uuid, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
  save({ type: "assistant", uuid, message: reply });
  write(frame({ type: "assistant", uuid, message: reply, user_message_uuid: message.uuid }));
  write(frame({ type: "result", subtype: "success", is_error: false, result: text, uuid: randomUUID(), user_message_uuids: [message.uuid],
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] }));
};
let held = null;
let afterTool = null;
const joined = [];
let suffix = "";
const exitNow = (name) => {
  fs.writeFileSync(${JSON.stringify(exitMarker)} + name, "");
  setTimeout(() => process.exit(1), 100);
};
const turn = (message) => {
  const exits = ${JSON.stringify(EXITS)}.find((name) => JSON.stringify(message.message).includes(name));
  if (exits && fs.existsSync(${JSON.stringify(exitMarker)} + exits)) {
    begin(message, ${JSON.stringify(RESENT_ANSWER)});
    return finish(message, ${JSON.stringify(RESENT_ANSWER)});
  }
  if (held && exits) {
    joined.push(message);
    if (exits === ${JSON.stringify(EXIT_BATCH)} && joined.length < 2) return;
    finish(held, ${JSON.stringify(OLD_ANSWER)});
    held = null;
    return setTimeout(() => {
      if (exits !== ${JSON.stringify(EXIT_UNREAD)}) begin(message, "Part of the answer", joined.map((item) => item.uuid));
      if (exits !== ${JSON.stringify(EXIT_POSTED)}) return exitNow(exits);
      afterTool = () => exitNow(exits);
      setTimeout(() => {
        write({ type: "control_request", request_id: "req_result", request: { subtype: "mcp_message", server_name: "openbot",
          message: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "channel_result", arguments: { text: ${JSON.stringify(POSTED_ANSWER)} } } } } });
      }, 300);
    }, 500);
  }
  if (exits) {
    begin(message, ${JSON.stringify(OLD_ANSWER)});
    held = message;
    return;
  }
  if (JSON.stringify(message.message).includes("OpenBot finish check")) {
    fs.writeFileSync(${JSON.stringify(checkMarker)}, message.uuid);
    setTimeout(() => finish(message, JSON.stringify({ verdict: "continue", missing: "Run the job again." })), 20_000);
    return;
  }
  if (held) {
    finish(held, ${JSON.stringify(OLD_ANSWER)});
    held = null;
    const steeredTurn = () => {
      if (suffix && !fs.existsSync(${JSON.stringify(checkMarker)})) return setTimeout(steeredTurn, 25);
      begin(message, ${JSON.stringify(STEERED_ANSWER)});
      fs.writeFileSync(${JSON.stringify(steerHoldMarker)} + suffix, message.uuid);
      const release = setInterval(() => {
        if (!fs.existsSync(${JSON.stringify(steerRelease)} + suffix)) return;
        clearInterval(release);
        finish(message, ${JSON.stringify(STEERED_ANSWER)});
      }, 25);
    };
    steeredTurn();
    return;
  }
  if (JSON.stringify(message.message).includes("late-steer")) {
    suffix = JSON.stringify(message.message).includes("slow-check") ? ${JSON.stringify(CHECKED)} : "";
    if (suffix) useTool(message);
    begin(message, ${JSON.stringify(OLD_ANSWER)});
    held = message;
    fs.writeFileSync(${JSON.stringify(holdMarker)} + suffix, message.uuid);
    return;
  }
  begin(message, "Done.");
  finish(message, "Done.");
};`,
  onMessage: `if (message.type === "control_response" && message.response?.request_id === "req_result" && afterTool) {
      const next = afterTool;
      afterTool = null;
      next();
    }`,
});

interface ChannelExit {
  states: string[];
  errors: (string | null)[];
  secondTaskAsksForMessage: boolean;
  answers: string[];
  afterContinue?: { state: string; answers: string[] };
}

interface StoredAnswer {
  messageId: string;
  turnId: string | null;
}

const report: {
  steerDeliveryId?: string;
  steeredTurnDelivery?: { status: string; turnId: string | null; sender: string; inTurn: boolean };
  steerDeliveryAfter?: { status: string; turnId: string | null };
  live?: { old: StoredAnswer[]; steered: StoredAnswer[] };
  afterImport?: { old: StoredAnswer[]; steered: StoredAnswer[] };
  shownLive?: string[];
  shownAfterImport?: string[];
  steeredTurnDuringCheck?: { shownAfterMs: number; answers: number; status: string };
  channelExits?: Record<string, Partial<ChannelExit>>;
  passed: boolean;
  error?: string;
} = { passed: false };

function startService() {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "claude",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
    busyMessageMode: () => "steer",
    finishCheck: true,
    clientFactory: (_provider, cli) => new ClaudeStandIn(new ClaudeAgentClient(cli), CLAUDE_MODEL),
  });
  let connection: DatabaseSync | null = null;
  const sqlite = () => {
    connection ??= new DatabaseSync(database.path);
    return connection;
  };
  const messages = (threadId: string, author: string, text: string): StoredAnswer[] =>
    sqlite()
      .prepare(
        `SELECT message_id, turn_id FROM projection_thread_messages
         WHERE thread_id = ? AND author = ? AND json_extract(message_json, '$.text') = ?
         ORDER BY created_at, ordinal`,
      )
      .all(threadId, author, text)
      .map((row) => ({ messageId: String(row.message_id), turnId: row.turn_id === null ? null : String(row.turn_id) }));
  const answers = (threadId: string, text: string) => messages(threadId, "assistant", text);
  const shown = (agentId: string, threadId: string) =>
    database
      .readConversationPage(agentId, threadId, { type: "latest" }, 100)
      .messages.map((message) => message.text)
      .filter((text) => SHOWN_ORDER.includes(text));
  const idle = (agentId: string) =>
    !agents
      .listQueue(agentId)
      .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
  const stop = async () => {
    await runCauseEffect(agents.stop()).catch(() => {});
    connection?.close();
    database.close();
  };
  return { database, store, mailbox, agents, messages, answers, shown, idle, stop };
}

async function startChannel({ agents, database }: ReturnType<typeof startService>, name: string) {
  const person = { id: "local", name: "Alex" };
  const channelId = randomUUID();
  const { channels } = agents;
  const command = (input: Parameters<typeof channels.command>[0]) => runCauseEffect(channels.command(input, person));
  const agent = await runCauseEffect(
    agents.createAgent({
      name: `Channel lead ${name}`,
      description: "Leads a channel and gets a message at the end of its turn.",
      avatarSeed: name,
      avatarHue: null,
      initialMessage: "Ready.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await command({
    type: "save",
    operationId: randomUUID(),
    channelId,
    draft: { name, title: "", instructions: "", members: [{ agentId: agent.id }], leadAgentId: agent.id },
  });
  const send = (text: string) =>
    command({
      type: "send",
      operationId: randomUUID(),
      channelId,
      text,
      recipientAgentId: null,
      replyToMessageId: null,
      attachmentDraftIds: [],
    });
  const tasks = () => channels.store.tasks(channelId);
  const answers = () =>
    channels.store
      .messages(channelId)
      .filter((item) => item.author.kind === "agent" && item.message.status !== "streaming")
      .map((item) => item.message.text);
  await send(`Write the report. ${name}`);
  await waitFor(`${name}: the channel turn`, () =>
    channels.store.assignments(channelId).some((item) => item.state === "running" && item.turnId),
  );
  const ended = (count: number) =>
    waitFor(`${name}: ${count} ended tasks`, () => {
      const current = tasks();
      return current.length === count && current.every((task) => task.state === "completed" || task.state === "failed")
        ? current
        : null;
    });
  const stoppedTurn = () => {
    const { threadId } = channels.store.context(channelId, agent.id);
    return waitFor(`${name}: the stopped follow-up turn`, () =>
      database.connection
        .prepare("SELECT 1 FROM projection_turns WHERE thread_id = ? AND status = 'failed'")
        .get(threadId),
    );
  };
  return { channels, channelId, command, send, tasks, answers, ended, stoppedTurn };
}

async function channelExit(service: ReturnType<typeof startService>, name: string): Promise<ChannelExit> {
  const { channels, channelId, command, send, tasks, answers, ended } = await startChannel(service, name);
  const question = `Which rivers are longest? ${name}`;
  await send(question);
  const [, second] = await ended(2);
  assert.ok(second);
  const asked = channels.store.messages(channelId).find((item) => item.message.text === question);
  const result: ChannelExit = {
    states: tasks().map((task) => task.state),
    errors: tasks().map((task) => task.error),
    secondTaskAsksForMessage: second.requestMessageId === asked?.id && asked?.taskId === second.id,
    answers: answers(),
  };
  if (second.state !== "failed") return result;
  await command({
    type: "resume",
    operationId: randomUUID(),
    channelId,
    taskId: second.id,
    recipientAgentId: null,
  });
  await waitFor(`${name}: the answer after Continue`, () => tasks()[1]?.state === "completed");
  return { ...result, afterContinue: { state: tasks()[1]?.state ?? "missing", answers: answers() } };
}

async function batchExit(service: ReturnType<typeof startService>): Promise<Pick<ChannelExit, "states">> {
  const { channels, channelId, send, ended } = await startChannel(service, EXIT_BATCH);
  const questions = ["Which river is longest?", "Which river is widest?"].map((text) => `${text} ${EXIT_BATCH}`);
  for (const question of questions) await send(question);
  const [, ...stopped] = await ended(3);
  assert.deepEqual(
    stopped.map((task) => channels.store.message(channelId, task.requestMessageId)?.message.text),
    questions,
    "Each message of a stopped follow-up turn has its own stopped task, in the order of the messages.",
  );
  return { states: ["completed", ...stopped.map((task) => task.state)] };
}

async function postedExit(service: ReturnType<typeof startService>): Promise<Pick<ChannelExit, "states" | "answers">> {
  const { send, tasks, answers, ended, stoppedTurn } = await startChannel(service, EXIT_POSTED);
  await send(`Which river is longest? ${EXIT_POSTED}`);
  await stoppedTurn();
  await send(`One more question. ${EXIT_POSTED}`);
  await ended(2);
  return { states: tasks().map((task) => task.state), answers: answers() };
}

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
let service: ReturnType<typeof startService> | null = startService();
try {
  const first = service;
  await runCauseEffect(first.agents.initialize());
  const agent = await runCauseEffect(
    first.agents.createAgent({
      name: "Late steer",
      description: "Checks a steer at the end of a Claude turn.",
      avatarSeed: "late-steer",
      avatarHue: null,
      initialMessage: "late-steer",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await waitFor("the stand-in to hold its answer", () => existsSync(holdMarker));
  const threadId = first.store.list().find((item) => item.id === agent.id)?.threadId;
  assert.ok(threadId, "The agent has a chat thread.");
  const receipt = await runCauseEffect(first.agents.sendMessage({ agentId: agent.id, text: STEERED_MESSAGE }));
  const steerDeliveryId = receipt.deliveries[0]?.id;
  assert.ok(steerDeliveryId, "The steered message has a delivery.");
  report.steerDeliveryId = steerDeliveryId;
  await waitFor("the stand-in to hold the steered turn", () => existsSync(steerHoldMarker));
  const moved = await waitFor(
    "the steered delivery to move to its own turn",
    () =>
      first.mailbox.getDelivery(steerDeliveryId)?.delivery.turnId === steerDeliveryId &&
      first.mailbox.getDelivery(steerDeliveryId),
  );
  report.steeredTurnDelivery = {
    status: moved.delivery.status,
    turnId: moved.delivery.turnId,
    sender: moved.delivery.sender.kind,
    inTurn: first.mailbox
      .findDeliveriesByTurn(agent.id, steerDeliveryId)
      .some(({ delivery }) => delivery.id === steerDeliveryId && delivery.sender.kind === "user"),
  };
  assert.equal(report.steeredTurnDelivery.status, "running", "The steered turn runs the person's message.");
  assert.ok(report.steeredTurnDelivery.inTurn, "The steered turn counts the person's message as its request.");
  writeFileSync(steerRelease, "");
  await waitFor("both turns to end", () => first.answers(threadId, STEERED_ANSWER).length > 0 && first.idle(agent.id));
  report.live = { old: first.answers(threadId, OLD_ANSWER), steered: first.answers(threadId, STEERED_ANSWER) };
  const ended = first.mailbox.getDelivery(steerDeliveryId)?.delivery;
  report.steerDeliveryAfter = { status: ended?.status ?? "missing", turnId: ended?.turnId ?? null };
  assert.equal(report.steerDeliveryAfter.status, "completed", "The steered turn completes the person's message.");
  assert.equal(report.live.steered.length, 1, "The live chat shows the steered answer one time.");
  assert.equal(
    report.live.steered[0]?.turnId,
    steerDeliveryId,
    "The CLI's turn for the steer keeps the uuid of the steered message.",
  );
  report.shownLive = first.shown(agent.id, threadId);
  assert.deepEqual(report.shownLive, SHOWN_ORDER, "The live chat shows the steered message above its own answer.");
  const sessions = first.database.listProviderSessions(threadId).map((session) => session.id);
  assert.equal(sessions.length, 1, "The chat has one Claude session.");

  const checkedAgent = await runCauseEffect(
    first.agents.createAgent({
      name: "Late steer in a check",
      description: "Checks a steer at the end of a Claude turn with a slow finish check.",
      avatarSeed: "late-steer-check",
      avatarHue: null,
      initialMessage: "Ready.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  const checkedThreadId = first.store.list().find((item) => item.id === checkedAgent.id)?.threadId;
  assert.ok(checkedThreadId, "The second agent has a chat thread.");
  await waitFor(
    "the first answer",
    () => first.answers(checkedThreadId, "Done.").length > 0 && first.idle(checkedAgent.id),
  );
  await runCauseEffect(first.agents.sendMessage({ agentId: checkedAgent.id, text: "late-steer slow-check" }));
  await waitFor("the stand-in to hold its checked answer", () => existsSync(holdMarker + CHECKED));
  const checkedReceipt = await runCauseEffect(
    first.agents.sendMessage({ agentId: checkedAgent.id, text: STEERED_MESSAGE }),
  );
  const checkedSteerId = checkedReceipt.deliveries[0]?.id;
  assert.ok(checkedSteerId, "The message in the checked turn has a delivery.");
  await waitFor("the slow finish check", () => existsSync(checkMarker));
  const checkStartedAt = Date.now();
  await waitFor(
    "the chat to show the steered turn during the check",
    () =>
      first.agents.getRuntimeSnapshot().activeTurns.find((turn) => turn.agentId === checkedAgent.id)?.turnId ===
      checkedSteerId,
    5_000,
  );
  const shownAfterMs = Date.now() - checkStartedAt;
  writeFileSync(steerRelease + CHECKED, "");
  await waitFor(
    "the checked turns to end",
    () => first.answers(checkedThreadId, STEERED_ANSWER).length > 0 && first.idle(checkedAgent.id),
  );
  report.steeredTurnDuringCheck = {
    shownAfterMs,
    answers: first.answers(checkedThreadId, STEERED_ANSWER).length,
    status: first.mailbox.getDelivery(checkedSteerId)?.delivery.status ?? "missing",
  };
  assert.equal(report.steeredTurnDuringCheck.answers, 1, "The message runs one time.");
  assert.equal(report.steeredTurnDuringCheck.status, "completed", "The steered turn completes the message.");
  const unread = await channelExit(first, EXIT_UNREAD);
  const reading = await channelExit(first, EXIT_READING);
  const batch = await batchExit(first);
  const posted = await postedExit(first);
  report.channelExits = { unread, reading, batch, posted };
  assert.deepEqual(batch.states, ["completed", "failed", "failed"], "No message of a stopped follow-up gets lost.");
  assert.deepEqual(
    posted.states,
    ["completed", "completed"],
    "A follow-up that posted its result has no stopped task.",
  );
  assert.ok(posted.answers.includes(POSTED_ANSWER), "The channel shows the posted result.");
  assert.deepEqual(unread.states, ["completed", "completed"], "An unread channel message is a new request.");
  assert.ok(unread.secondTaskAsksForMessage, "The new request is the unread message.");
  assert.ok(unread.answers.includes(RESENT_ANSWER), "The unread message gets its answer.");
  assert.deepEqual(reading.states, ["completed", "failed"], "A stopped follow-up shows a stopped task.");
  assert.ok(reading.secondTaskAsksForMessage, "The stopped task is the joined message.");
  assert.ok(!reading.answers.includes(RESENT_ANSWER), "OpenBot does not repeat started work by itself.");
  assert.ok(reading.afterContinue?.answers.includes(RESENT_ANSWER), "Continue gives the answer.");
  await first.stop();
  service = null;

  const second = startService();
  service = second;
  const restartedAt = new Date().toISOString();
  await runCauseEffect(second.agents.initialize());
  await waitFor("the history import", () => {
    const imported = second.database.providerHistoryImport(sessions[0] ?? "");
    return imported?.state === "complete" && imported.updatedAt >= restartedAt;
  });
  report.afterImport = { old: second.answers(threadId, OLD_ANSWER), steered: second.answers(threadId, STEERED_ANSWER) };
  assert.equal(report.afterImport.old.length, 1, "The running turn's answer is stored one time.");
  assert.equal(report.afterImport.steered.length, 1, "The steered answer is stored one time after the import.");
  assert.equal(
    second.messages(threadId, "user", STEERED_MESSAGE).length,
    1,
    "The steered message is stored one time after the import.",
  );
  report.shownAfterImport = second.shown(agent.id, threadId);
  assert.deepEqual(
    report.shownAfterImport,
    SHOWN_ORDER,
    "The imported chat keeps the steered message above its answer.",
  );
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await service?.stop();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
process.exit();
