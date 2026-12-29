import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  type AgentEvent,
  type ChannelCommand,
  defaultProviderModel,
  TURN_FAILURE_NOTICE_ITEM_TYPE,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import type { RoutineFailureStreak } from "../src/backend/agent/routine-failure-streak";
import type { ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import { readJsonLines } from "./complete-lines";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { claudeProgram } from "./provider-fakes/claude-program";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/turn-recovery-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-turn-recovery-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const controlPath = join(root, "control.json");
const turnLog = join(root, "claude-turns.jsonl");
const claudeExecutable = join(root, "claude");
const CLAUDE_MODEL = defaultProviderModel("claude");
const OTHER_MODEL = "claude-sonnet-5-5";
const NOTICE_MS = 600;
const SLOW_STOP_MS = 800;
const QUIET_MS = 2_000;
const SLOW_CHECK_NOTICE_MS = 4_000;
const OUTPUT_BEFORE_NEXT_CHECK_MS = 4_500;
const ENDED_STATUSES: ReadonlySet<string> = new Set(["completed", "failed", "interrupted", "cancelled"]);
const RESETS_AT = Math.floor(Date.now() / 1_000) + 3 * 3_600;

type Mode =
  | "answer"
  | "silent"
  | "silent-slow-stop"
  | "tool-runs"
  | "work-then-silent"
  | "thinking"
  | "late-output"
  | "output-before-next-check"
  | "limit-with-reset"
  | "limit-without-reset"
  | "clear";

process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
mkdirSync(home, { recursive: true });

type ChannelCommandInput = ChannelCommand extends infer Command
  ? Command extends ChannelCommand
    ? Omit<Command, "operationId" | "channelId">
    : never
  : never;

const { RoutineFailureStreaks } = await import("../src/backend/agent/routine-failure-streak");
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const STAND_IN_CLAUDE = claudeProgram({
  version: "2.1.354",
  body: `const sessionId = option("--resume") ?? option("--session-id") ?? randomUUID();
let model = option("--model");
const base = () => ({ parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
let timers = [];
let open = false;
let stopMs = 0;
const later = (ms, run) => timers.push(setTimeout(run, ms));
const result = (fields) => {
  for (const timer of timers) clearTimeout(timer);
  timers = [];
  open = false;
  write({ type: "result", session_id: sessionId, uuid: randomUUID(), duration_ms: 1,
    duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 },
    permission_denials: [], ...fields });
};
const say = (content, fields = {}) => write({ type: "assistant", ...base(), ...fields,
  message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model, content, stop_reason: null,
    usage: { input_tokens: 1, output_tokens: 1 } } });
const answer = () => {
  say([{ type: "text", text: "Done." }]);
  result({ subtype: "success", is_error: false, result: "Done." });
};
const startTool = () => {
  const id = "toolu_" + randomUUID();
  say([{ type: "tool_use", id, name: "Bash", input: { command: "echo work", description: "Work" } }]);
  return id;
};
const limit = (resetsAt) => {
  const text = "You've hit your limit. Try again later.";
  write({ type: "rate_limit_event", session_id: sessionId, uuid: randomUUID(),
    rate_limit_info: { status: "rejected", rateLimitType: "five_hour", ...(resetsAt ? { resetsAt } : {}) } });
  say([{ type: "text", text }], { error: "rate_limit" });
  result({ subtype: "success", is_error: true, result: text });
};
const stream = (event) => write({ type: "stream_event", ...base(), event });
const modes = {
  answer,
  silent: () => {},
  "silent-slow-stop": () => { stopMs = ${SLOW_STOP_MS}; },
  "tool-runs": () => { startTool(); },
  "work-then-silent": () => {
    const id = startTool();
    write({ type: "user", ...base(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "work" }] } });
  },
  thinking: () => {
    stream({ type: "message_start", message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model, content: [], usage: { input_tokens: 1, output_tokens: 1 } } });
    stream({ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } });
    for (let step = 1; step * 100 < ${QUIET_MS}; step += 1)
      later(step * 100, () => stream({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Step " + step + ". " } }));
    later(${QUIET_MS}, answer);
  },
  "late-output": () => {
    later(${QUIET_MS}, () => say([{ type: "text", text: "Late text." }]));
    later(${QUIET_MS + 500}, answer);
  },
  "output-before-next-check": () => {
    later(${OUTPUT_BEFORE_NEXT_CHECK_MS}, () => startTool());
  },
  "limit-with-reset": () => limit(${RESETS_AT}),
  "limit-without-reset": () => limit(null),
  clear: (message) => result({ subtype: "success", is_error: false, result: "", local_command: "clear", user_message_uuid: message.uuid }),
};
const abort = () => {
  if (!open) return;
  result({ subtype: "error_during_execution", is_error: true, errors: ["Request was aborted."], terminal_reason: "aborted_streaming" });
};
const turn = (message) => {
  const text = JSON.stringify(message.message);
  const name = /case-[a-z-]+/.exec(text)?.[0] ?? "";
  const mode = JSON.parse(fs.readFileSync(${JSON.stringify(controlPath)}, "utf8"))[name] ?? "answer";
  fs.appendFileSync(${JSON.stringify(turnLog)}, JSON.stringify({ name, mode, model, hasFile: text.includes("note-of-the-user.txt") }) + "\\n");
  open = true;
  stopMs = 0;
  modes[mode](message);
};`,
  onMessage: `if (message.request?.subtype === "set_model") model = message.request.model ?? model;
    if (message.request?.subtype === "interrupt") setTimeout(abort, stopMs);`,
});

class TurnRecoveryStandIn extends ClaudeStandIn {
  turnSilence(externalThreadId: string, turnId: string) {
    return this.real.turnSilence(externalThreadId, turnId);
  }

  override request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>, timeoutMs?: number) {
    if (!this.running || method !== "model/list") return super.request(method, params, decoder, timeoutMs);
    return providerSync(() =>
      decoder({
        data: [
          { model: CLAUDE_MODEL, displayName: "Claude" },
          { model: OTHER_MODEL, displayName: "Claude Sonnet" },
        ],
      }),
    );
  }
}

const report: { checks: { name: string; passed: boolean; detail?: unknown }[]; passed: boolean; error?: string } = {
  checks: [],
  passed: false,
};

function pass(name: string, condition: boolean, detail?: unknown) {
  report.checks.push({ name, passed: condition, detail });
  assert.ok(condition, `${name}: ${JSON.stringify(detail)}`);
}

const modes: Record<string, Mode> = {};
function setMode(name: string, mode: Mode) {
  modes[name] = mode;
  writeFileSync(controlPath, JSON.stringify(modes));
}

interface TurnRecord {
  readonly name: string;
  readonly mode: Mode;
  readonly model: string;
  readonly hasFile: boolean;
}

function turnsOf(name: string): TurnRecord[] {
  return readJsonLines<TurnRecord>(turnLog).filter((turn) => turn.name === name);
}

function openService(turnSilenceNoticeMs = NOTICE_MS) {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "claude",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
    turnSilenceNoticeMs,
    clientFactory: (_provider, cli) => new TurnRecoveryStandIn(new ClaudeAgentClient(cli), CLAUDE_MODEL),
  });
  const events: AgentEvent[] = [];
  agents.on("event", (event) => events.push(event));
  const silent = (agentId: string) =>
    (agents.getRuntimeSnapshot().silentTurns ?? []).find((turn) => turn.agentId === agentId);
  const held = (agentId: string) => agents.getRuntimeSnapshot().usageLimits?.find((limit) => limit.agentId === agentId);
  const statusOf = (deliveryId: string) => mailbox.getDelivery(deliveryId)?.delivery.status;
  const create = async (name: string) => {
    const agent = await runCauseEffect(
      agents.createAgent({
        name,
        description: "Checks the recovery of a turn.",
        avatarSeed: name,
        avatarHue: null,
        provider: "claude",
        model: CLAUDE_MODEL,
        initialMessage: "Hello.",
      }),
    );
    await waitFor(`the first turn of ${name}`, () =>
      agents.listQueue(agent.id).deliveries.some(({ status }) => status === "completed"),
    );
    return agent.id;
  };
  const send = async (agentId: string, text: string, attachmentDraftIds: string[] = []) => {
    const receipt = await runCauseEffect(agents.sendMessage({ agentId, text, attachmentDraftIds }));
    const id = receipt.deliveries.at(-1)?.id;
    assert.ok(id, `No delivery for "${text}".`);
    return id;
  };
  const completed = (deliveryId: string) =>
    waitFor("the message to complete", () => statusOf(deliveryId) === "completed");
  const ended = (deliveryId: string) =>
    waitFor("the stopped turn to end", () => {
      const status = statusOf(deliveryId);
      return status !== undefined && ENDED_STATUSES.has(status);
    });
  const retry = (agentId: string, turnId: string) =>
    runCauseEffect(agents.retryTurn({ agentId, turnId })).then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
  const chat = async (agentId: string) => (await runCauseEffect(agents.readConversation(agentId))).messages;
  const completedTurns = (agentId: string) =>
    events.filter((event) => event.type === "turn-completed" && event.agentId === agentId).length;
  const endReasons = (agentId: string) =>
    events.flatMap((event) =>
      event.type === "turn-completed" && event.agentId === agentId && event.endReason ? [event.endReason] : [],
    );
  return {
    agents,
    events,
    store,
    silent,
    held,
    statusOf,
    create,
    send,
    completed,
    ended,
    retry,
    chat,
    endReasons,
    completedTurns,
    close: async () => {
      await runCauseEffect(agents.stop()).catch(() => {});
      database.close();
    },
  };
}

type Service = ReturnType<typeof openService>;

async function staysQuiet(service: Service, agentId: string, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (service.silent(agentId)) return false;
    await new Promise((done) => setTimeout(done, 20));
  }
  return true;
}

async function retryRunsTheMessageAgain(service: Service) {
  const name = "case-retry";
  const agentId = await service.create(name);
  setMode(name, "silent");
  const file = join(root, "note-of-the-user.txt");
  await writeFile(file, "note");
  const drafts = await runCauseEffect(service.agents.prepareAttachments([file]));
  const threadId = service.store.get(agentId)?.threadId;
  const delivery = await service.send(
    agentId,
    name,
    drafts.map(({ id }) => id),
  );
  const notice = await waitFor("the notice", () => service.silent(agentId));
  setMode(name, "answer");
  const answers = await Promise.all([
    service.retry(agentId, notice.turnId),
    service.retry(agentId, notice.turnId),
    service.retry(agentId, notice.turnId),
  ]);
  await service.completed(delivery);
  const turns = turnsOf(name);
  const messages = (await service.chat(agentId)).filter(({ author, text }) => author === "user" && text.includes(name));
  pass("A turn with no output offers Retry", notice.retry, notice);
  pass(
    "Three clicks on Retry run the message one more time, with its file and in the same thread",
    answers.every((answer) => answer === null) &&
      turns.length === 2 &&
      turns.every(({ hasFile }) => hasFile) &&
      messages.length === 1 &&
      messages[0]?.attachments?.length === 1 &&
      service.store.get(agentId)?.threadId === threadId &&
      service.silent(agentId) === undefined,
    { answers, turns, messages },
  );
  pass(
    "The stopped turn has a cause and shows no failure",
    service.endReasons(agentId).length === 1 &&
      (await service.chat(agentId)).every(({ itemType }) => itemType !== TURN_FAILURE_NOTICE_ITEM_TYPE),
    service.endReasons(agentId),
  );
}

async function runningToolIsNotSilent(service: Service) {
  const name = "case-tool";
  const agentId = await service.create(name);
  setMode(name, "tool-runs");
  await service.send(agentId, name);
  await waitFor("the tool to run", () => turnsOf(name).length === 1);
  pass("A tool that runs for a long time shows no notice", await staysQuiet(service, agentId, QUIET_MS));
}

async function thinkingIsNotSilent(service: Service) {
  const name = "case-thinking";
  const agentId = await service.create(name);
  setMode(name, "thinking");
  const delivery = await service.send(agentId, name);
  await waitFor("the thinking to start", () => turnsOf(name).length === 1);
  pass("A model that streams its thinking shows no notice", await staysQuiet(service, agentId, QUIET_MS - 300));
  await service.completed(delivery);
}

async function finishedWorkDoesNotRunAgain(service: Service) {
  const name = "case-worked";
  const agentId = await service.create(name);
  setMode(name, "work-then-silent");
  const delivery = await service.send(agentId, name);
  const notice = await waitFor("the notice", () => service.silent(agentId));
  const refused = await service.retry(agentId, notice.turnId);
  pass(
    "A silent turn that already did work offers no Retry and says why",
    !notice.retry && refused === sourceText("error.agent.retryAfterWork") && service.statusOf(delivery) === "running",
    { notice, refused, status: service.statusOf(delivery) },
  );
  await runCauseEffect(service.agents.interrupt(agentId, notice.turnId));
  await service.ended(delivery);
  pass("Stop ends that turn and does not run the message again", turnsOf(name).length === 1, turnsOf(name));
}

async function outputAfterTheNotice(service: Service) {
  const name = "case-late";
  const agentId = await service.create(name);
  setMode(name, "late-output");
  const delivery = await service.send(agentId, name);
  const notice = await waitFor("the notice", () => service.silent(agentId));
  await waitFor("the notice to go away", () => service.silent(agentId) === undefined);
  const refused = await service.retry(agentId, notice.turnId);
  await service.completed(delivery);
  pass(
    "Output after the notice removes the notice, and a late Retry does not stop the turn",
    refused === sourceText("error.agent.retryWorksAgain") && turnsOf(name).length === 1,
    { refused, turns: turnsOf(name) },
  );
}

async function stopKeepsTheTurnStopped(service: Service) {
  const name = "case-stop";
  const agentId = await service.create(name);
  setMode(name, "silent");
  const delivery = await service.send(agentId, name);
  const notice = await waitFor("the notice", () => service.silent(agentId));
  await runCauseEffect(service.agents.interrupt(agentId, notice.turnId));
  await service.ended(delivery);
  pass("Stop on the notice ends the turn and does not run it again", turnsOf(name).length === 1, turnsOf(name));
}

async function stopAfterRetryKeepsTheTurnStopped(service: Service) {
  const name = "case-late-stop";
  const agentId = await service.create(name);
  setMode(name, "silent-slow-stop");
  const delivery = await service.send(agentId, name);
  const notice = await waitFor("the notice", () => service.silent(agentId));
  setMode(name, "answer");
  const retried = service.retry(agentId, notice.turnId);
  await waitFor("Retry to stop the turn", () => service.silent(agentId) === undefined);
  const statusAtStop = service.statusOf(delivery);
  const stopped = runCauseEffect(service.agents.interrupt(agentId, notice.turnId));
  await Promise.all([retried, stopped]);
  await service.ended(delivery);
  await service.completed(await service.send(agentId, "case-after-stop"));
  pass(
    "Stop after Retry, while the provider still ends the turn, does not run the message again",
    statusAtStop === "running" && turnsOf(name).length === 1 && service.statusOf(delivery) !== "completed",
    { statusAtStop, status: service.statusOf(delivery), turns: turnsOf(name) },
  );
}

async function routineRunOffersNoRetry(service: Service) {
  const name = "case-silent-routine";
  const agentId = await service.create(name);
  setMode(name, "silent");
  const routine = service.agents.createRoutine(
    {
      agentId,
      name: "Silent routine",
      instruction: name,
      active: false,
      timezone: "UTC",
      schedule: { kind: "daily", time: "03:00" },
      runIn: "chat",
    },
    { legacyChat: true },
  );
  await runCauseEffect(service.agents.testRoutine({ agentId, routineId: routine.id }));
  const notice = await waitFor("the notice of the routine run", () => service.silent(agentId));
  const refused = await service.retry(agentId, notice.turnId);
  pass(
    "A silent routine run offers no Retry, and a Retry request does not stop it",
    !notice.retry &&
      refused === sourceText("error.agent.retryAfterWork") &&
      service.silent(agentId)?.turnId === notice.turnId,
    { notice, refused },
  );
  await runCauseEffect(service.agents.interrupt(agentId, notice.turnId));
  await waitFor("the routine run to end", () => service.silent(agentId) === undefined);
}

async function channelNamesTheSilentService(service: Service) {
  const name = "case-channel-silent";
  const agentId = await service.create(name);
  setMode(name, "silent");
  const { channels } = service.agents;
  const person = { id: "local", name: "Alex" };
  const channelId = randomUUID();
  const command = (input: ChannelCommandInput) =>
    runCauseEffect(channels.command({ ...input, operationId: randomUUID(), channelId }, person));
  await command({
    type: "save",
    draft: { name: "Silent", title: "", instructions: "", members: [{ agentId }], leadAgentId: agentId },
  });
  await command({
    type: "send",
    text: name,
    recipientAgentId: agentId,
    replyToMessageId: null,
    attachmentDraftIds: [],
  });
  const waits = () => channels.page(channelId).waits ?? [];
  const announced = () =>
    service.events.filter((event) => event.type === "channels-changed" && event.channelId === channelId).length;
  await waitFor("the channel turn", () => channels.page(channelId).tasks.some(({ state }) => state === "running"));
  const early = waits();
  await waitFor("the text of the silent service", () => waits().length > 0);
  const before = announced();
  await waitFor("the event of the silent service", () => announced() > before);
  const [task] = channels.page(channelId).tasks;
  assert.ok(task, "The channel has no task.");
  const shown = waits();
  const ownChat = service.silent(agentId) ?? null;
  pass(
    "A channel names the silent model service of a running task, and the agent's own chat gets no notice (#43602)",
    early.length === 0 &&
      ownChat === null &&
      JSON.stringify(shown) ===
        JSON.stringify([{ taskId: task.id, agentId, reason: "service-silent", service: "Claude" }]),
    { early, shown, ownChat },
  );
  await command({ type: "stop", taskId: task.id, recipientAgentId: null });
  await waitFor("the text to go away", () => waits().length === 0);
  setMode(name, "work-then-silent");
  await command({
    type: "send",
    text: name,
    recipientAgentId: agentId,
    replyToMessageId: null,
    attachmentDraftIds: [],
  });
  await waitFor("the text after a tool step", () => waits().some(({ reason }) => reason === "service-silent"));
  for (const { id, state } of channels.page(channelId).tasks)
    if (state === "running") await command({ type: "stop", taskId: id, recipientAgentId: null });
}

async function limitHoldsTheMessage(first: Service) {
  const agentId = await first.create("case-limit");
  const cancelled = await first.create("case-cancel");
  setMode("case-limit", "limit-with-reset");
  setMode("case-cancel", "limit-with-reset");
  const delivery = await first.send(agentId, "case-limit");
  const limit = await waitFor("the limit", () => first.held(agentId));
  pass(
    "A limit with a reset time keeps the message and gives the time",
    limit.resetsAt === RESETS_AT && first.statusOf(delivery) === "queued",
    { limit, status: first.statusOf(delivery) },
  );
  const cancelledDelivery = await first.send(cancelled, "case-cancel");
  await waitFor(
    "the second hold",
    () =>
      turnsOf("case-cancel").length === 1 &&
      first.held(cancelled) !== undefined &&
      first.statusOf(cancelledDelivery) === "queued",
  );
  await runCauseEffect(first.agents.cancelQueuedMessage(cancelled, cancelledDelivery));
  pass(
    "The user can cancel a message that waits for the reset",
    first.statusOf(cancelledDelivery) !== "queued" &&
      first.agents.listQueue(cancelled).deliveries.every(({ status }) => status !== "queued"),
    first.agents.listQueue(cancelled),
  );
  const triesBefore = turnsOf("case-limit").length;
  await first.close();

  const second = openService();
  try {
    await runCauseEffect(second.agents.initialize());
    const again = await waitFor("the limit after the restart", () => second.held(agentId));
    pass(
      "After a restart the message still waits for the same reset time",
      again.resetsAt === RESETS_AT &&
        second.statusOf(delivery) === "queued" &&
        turnsOf("case-limit").length <= triesBefore + 1,
      { again, status: second.statusOf(delivery), triesBefore, tries: turnsOf("case-limit").length },
    );
    setMode("case-limit", "answer");
    const threadId = second.store.get(agentId)?.threadId;
    const triesHeld = turnsOf("case-limit").length;
    await runCauseEffect(
      second.agents.updateAgent({ agentId, provider: "claude", model: OTHER_MODEL, leaveUsageLimit: true }),
    );
    await second.completed(delivery);
    const turns = turnsOf("case-limit").slice(triesHeld);
    const messages = (await second.chat(agentId)).filter(
      ({ author, text }) => author === "user" && text.includes("case-limit"),
    );
    pass(
      "The same message then runs one time on the other model, in the same thread",
      turns.length === 1 &&
        turns[0]?.model === OTHER_MODEL &&
        messages.length === 1 &&
        second.store.get(agentId)?.threadId === threadId,
      { turns, messages: messages.length },
    );
    pass("The cancelled message did not run after the restart", second.statusOf(cancelledDelivery) !== "completed");
  } finally {
    await second.close();
  }
}

async function outputBeforeTheNextCheckEndsTheReadNotice() {
  const name = "case-read-notice";
  const service = openService(SLOW_CHECK_NOTICE_MS);
  try {
    await runCauseEffect(service.agents.initialize());
    const agentId = await service.create(name);
    setMode(name, "output-before-next-check");
    await service.send(agentId, name);
    await waitFor("the notice in a snapshot that a client reads", () => service.silent(agentId));
    const eventsBefore = service.events.length;
    const snapshots = () =>
      service.events
        .slice(eventsBefore)
        .flatMap((event) => (event.type === "runtime-snapshot" ? [event.snapshot.silentTurns ?? []] : []));
    await waitFor("the turn to work again", () => service.silent(agentId) === undefined);
    await waitFor("a snapshot with no notice", () => snapshots().at(-1)?.length === 0);
    const sent = snapshots().length;
    await new Promise((done) => setTimeout(done, SLOW_CHECK_NOTICE_MS / 2));
    pass(
      "Output before the next check ends the notice that a client read, and the check does not repeat the snapshot",
      snapshots().length === sent,
      snapshots(),
    );
  } finally {
    await service.close();
  }
}

async function limitWithoutResetHoldsTheMessage() {
  const service = openService();
  try {
    await runCauseEffect(service.agents.initialize());
    const agentId = await service.create("case-no-reset");
    setMode("case-no-reset", "limit-without-reset");
    const delivery = await service.send(agentId, "case-no-reset");
    const limit = await waitFor("the limit", () => service.held(agentId));
    setMode("case-no-reset", "answer");
    pass(
      "A limit without a reset time also keeps the message",
      limit.resetsAt === null && service.statusOf(delivery) === "queued",
      { limit, status: service.statusOf(delivery) },
    );
    const next = await service.send(agentId, "case-no-reset again");
    await service.completed(delivery);
    await service.completed(next);
    pass("A new message from the user tries the held message at once", service.held(agentId) === undefined);
  } finally {
    await service.close();
  }
}

async function pausedRoutineStartsAgainAfterTheFirstAnswer() {
  const first = openService();
  let agentId: string;
  let signInRoutine: string;
  let otherRoutine: string;
  let otherAccountRoutine: string;
  try {
    await runCauseEffect(first.agents.initialize());
    agentId = await first.create("case-routine");
    const pausedRoutine = (
      name: string,
      kind: RoutineFailureStreak["kind"],
      cause: RoutineFailureStreak["cause"],
      accountId: string | null = null,
    ) => {
      const routine = first.agents.createRoutine({
        agentId,
        name,
        instruction: "Say hello.",
        active: false,
        timezone: "UTC",
        schedule: { kind: "daily", time: "03:00" },
      });
      const at = new Date().toISOString();
      new RoutineFailureStreaks(first.store.database).save(routine.id, {
        routineUpdatedAt: routine.updatedAt,
        kind,
        cause,
        count: 5,
        countedRunAt: null,
        firstAt: at,
        kindCount: 5,
        kindSince: at,
        provider: "claude",
        accountId,
        choice: null,
        holdUntil: null,
        pausedAt: at,
      });
      return routine.id;
    };
    signInRoutine = pausedRoutine("Sign-in routine", "sign-in", "authentication");
    otherRoutine = pausedRoutine("Billing routine", "billing", "billing");
    otherAccountRoutine = pausedRoutine("Other account routine", "sign-in", "authentication", "second-account");
  } finally {
    await first.close();
  }

  const second = openService();
  try {
    await runCauseEffect(second.agents.initialize());
    const active = (routineId: string) =>
      second.agents.listRoutines(agentId).find(({ id }) => id === routineId)?.active;
    pass("A restart alone does not start a routine that a refused sign-in paused", active(signInRoutine) === false);
    setMode("case-routine", "clear");
    await second.completed(await second.send(agentId, "case-routine"));
    await waitFor("the end of the command turn", () => second.completedTurns(agentId) === 1);
    pass(
      "A command that Claude Code handles with no model does not start the paused routine",
      active(signInRoutine) === false && turnsOf("case-routine").at(-1)?.mode === "clear",
    );
    setMode("case-routine", "answer");
    await second.completed(await second.send(agentId, "case-routine"));
    await waitFor("the routine to start again", () => active(signInRoutine) === true);
    pass(
      "The first answer after a restart starts the routine that a refused sign-in paused, and no other routine",
      active(otherRoutine) === false,
    );
    pass(
      "An answer on one account does not start a routine that a refused sign-in of another account paused",
      active(otherAccountRoutine) === false,
    );
  } finally {
    await second.close();
  }
}

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
await writeFile(turnLog, "");
await writeFile(controlPath, "{}");
const service = openService();
try {
  await runCauseEffect(service.agents.initialize());
  await Promise.all([
    retryRunsTheMessageAgain(service),
    channelNamesTheSilentService(service),
    runningToolIsNotSilent(service),
    thinkingIsNotSilent(service),
    finishedWorkDoesNotRunAgain(service),
    outputAfterTheNotice(service),
    stopKeepsTheTurnStopped(service),
    stopAfterRetryKeepsTheTurnStopped(service),
    routineRunOffersNoRetry(service),
  ]);
  await limitHoldsTheMessage(service);
  await limitWithoutResetHoldsTheMessage();
  await outputBeforeTheNextCheckEndsTheReadNotice();
  await pausedRoutineStartsAgainAfterTheFirstAnswer();
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await service.close().catch(() => {});
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  for (const check of report.checks) process.stdout.write(`${check.passed ? "PASS" : "FAIL"} ${check.name}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
  process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
}
