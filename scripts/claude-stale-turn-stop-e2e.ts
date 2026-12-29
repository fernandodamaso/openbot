import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type ConversationMessage, defaultProviderModel, isAgentAnswer } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { AppServerNotification, ResponseDecoder } from "../src/backend/protocol";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { claudeProgram, claudeTranscript } from "./provider-fakes/claude-program";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-stale-turn-stop-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-claude-stale-stop-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const claudeConfig = join(home, ".claude");
const projectsDir = join(claudeConfig, "projects", "stand-in");
const claudeExecutable = join(root, "claude");
const repeatFile = join(root, "repeat");
const silentRepeatFile = join(root, "silent-repeat");
const CLAUDE_MODEL = defaultProviderModel("claude");
const QUEUED_MESSAGE = "Message that waits behind the stale turn.";
const REPEATED_PROMPT = "Repeat the prompt ID.";
const SILENT_PROMPT = "Repeat the prompt ID with no answer.";
const HELD_PROMPT = "Work until I stop you.";
const HELD_NOTE = "I look at the files first.";
const REPEATED_ANSWER = "The answer after the wake.";
const TURN_EVENTS = ["turn/started", "turn/completed"];

process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
process.env.CLAUDE_CONFIG_DIR = claudeConfig;
mkdirSync(projectsDir, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { ProviderAccountStore } = await import("../src/backend/agent/provider-account-store");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const STAND_IN_CLAUDE = claudeProgram({
  version: "2.1.302",
  body: `${claudeTranscript(projectsDir)}
const pendingRepeats = new Map();
let held = null;
const holdTurn = (message) => {
  held = message;
  save({ type: "user", uuid: message.uuid, message: message.message });
  const uuid = randomUUID();
  const toolId = "toolu_" + randomUUID();
  const reply = { id: "msg_" + uuid, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content: [{ type: "text", text: ${JSON.stringify(HELD_NOTE)} }, { type: "tool_use", id: toolId, name: "Bash", input: { command: "true" } }],
    stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 } };
  write(frame({ type: "stream_event", uuid: randomUUID(), user_message_uuid: message.uuid, user_message_uuids: [message.uuid],
    event: { type: "message_start", message: { id: reply.id, type: "message", role: "assistant", content: [] } } }));
  save({ type: "assistant", uuid, message: reply });
  write(frame({ type: "assistant", uuid, message: reply, user_message_uuid: message.uuid }));
  const result = { role: "user", content: [{ type: "tool_result", tool_use_id: toolId, content: "ok" }] };
  const resultId = randomUUID();
  save({ type: "user", uuid: resultId, message: result });
  write(frame({ type: "user", uuid: resultId, message: result }));
};
const stopHeldTurn = () => {
  if (!held) return;
  held = null;
  write(frame({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["Request was aborted."], uuid: randomUUID(),
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] }));
};
const turn = (message, answer = "Done.") => {
  if (JSON.stringify(message.message).includes(${JSON.stringify(HELD_PROMPT)})) return holdTurn(message);
  const messageId = "msg_" + randomUUID();
  if (!pendingRepeats.has(message.uuid)) save({ type: "user", uuid: message.uuid, message: message.message });
  write(frame({ type: "stream_event", uuid: randomUUID(), user_message_uuid: message.uuid, user_message_uuids: [message.uuid],
    event: { type: "message_start", message: { id: messageId, type: "message", role: "assistant", content: [] } } }));
  const text = JSON.stringify(message.message);
  const silent = text.includes(${JSON.stringify(SILENT_PROMPT)});
  const uuid = randomUUID();
  const toolId = "toolu_" + randomUUID();
  const reply = { id: messageId, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content: [silent ? { type: "tool_use", id: toolId, name: "Bash", input: { command: "true" } } : { type: "text", text: answer }],
    stop_reason: silent ? "tool_use" : "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
  save({ type: "assistant", uuid, message: reply });
  write(frame({ type: "assistant", uuid, message: reply, user_message_uuid: message.uuid }));
  if (silent) {
    const result = { role: "user", content: [{ type: "tool_result", tool_use_id: toolId, content: "" }] };
    const resultId = randomUUID();
    save({ type: "user", uuid: resultId, message: result });
    write(frame({ type: "user", uuid: resultId, message: result }));
  }
  write(frame({ type: "result", subtype: "success", is_error: false, result: silent ? "" : answer, uuid: randomUUID(),
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] }));
  const repeats = silent ? ${JSON.stringify(silentRepeatFile)} : ${JSON.stringify(repeatFile)};
  if ((silent || text.includes(${JSON.stringify(REPEATED_PROMPT)})) && !pendingRepeats.has(message.uuid)) {
    pendingRepeats.set(message.uuid, setInterval(() => {
      if (!fs.existsSync(repeats)) return;
      clearInterval(pendingRepeats.get(message.uuid));
      turn(message, ${JSON.stringify(REPEATED_ANSWER)});
    }, 25));
  }
};`,
  onMessage: `if (message.type === "control_request" && message.request?.subtype === "interrupt") setTimeout(stopHeldTurn, 0);`,
});

const lostTurnEvents: { drop: string[]; dropped: string[]; hold: boolean; held: AppServerNotification[] } = {
  drop: TURN_EVENTS,
  dropped: [],
  hold: false,
  held: [],
};

const stuckQueue: {
  armed: boolean;
  turnId: string | null;
  turnEnded: boolean;
  release: ReturnType<typeof Promise.withResolvers<void>>;
} = { armed: false, turnId: null, turnEnded: false, release: Promise.withResolvers<void>() };

const armStuckQueue = () => {
  stuckQueue.armed = true;
  stuckQueue.turnId = null;
  stuckQueue.turnEnded = false;
  stuckQueue.release = Promise.withResolvers<void>();
};

const turnThreads = new Map<string, string>();
const droppedTurnEnds = new Set<string>();
const claudeEnds: string[] = [];

const threadIdOf = (notification: AppServerNotification) => {
  const params = notification.params;
  const threadId = params && typeof params === "object" && "threadId" in params ? params.threadId : null;
  return typeof threadId === "string" ? threadId : null;
};

const turnIdOf = (notification: AppServerNotification) => {
  const params = notification.params;
  const turn = params && typeof params === "object" && "turn" in params ? params.turn : null;
  return turn && typeof turn === "object" && "id" in turn && typeof turn.id === "string" ? turn.id : null;
};

class LostTurnStandIn extends ClaudeStandIn {
  protected override passNotification(notification: AppServerNotification): void {
    const startedTurn = notification.method === "turn/started" ? turnIdOf(notification) : null;
    const startedThread = threadIdOf(notification);
    if (startedTurn && startedThread) turnThreads.set(startedTurn, startedThread);
    const endedTurn = notification.method === "turn/completed" ? turnIdOf(notification) : null;
    if (endedTurn) claudeEnds.push(endedTurn);
    if (endedTurn && endedTurn === emptyNote.turnId)
      this.emit("notification", {
        method: "item/started",
        params: {
          threadId: threadIdOf(notification),
          turnId: endedTurn,
          item: { id: `${endedTurn}:empty-note`, type: "agentMessage", phase: "commentary", text: "" },
        },
      });
    if (lostTurnEvents.drop.includes(notification.method)) {
      lostTurnEvents.dropped.push(notification.method);
      const droppedTurn = notification.method === "turn/completed" ? turnIdOf(notification) : null;
      if (droppedTurn) droppedTurnEnds.add(droppedTurn);
      return;
    }
    if (lostTurnEvents.hold && notification.method === "turn/completed") {
      lostTurnEvents.held.push(notification);
      return;
    }
    super.passNotification(notification);
    const turnId = turnIdOf(notification);
    if (notification.method === "turn/started" && stuckQueue.armed && turnId && mailbox.getDelivery(turnId)) {
      stuckQueue.armed = false;
      stuckQueue.turnId = turnId;
      const params = notification.params && typeof notification.params === "object" ? notification.params : {};
      this.emit("notification", { method: "turn/started", params: { ...params, unprompted: true } });
    }
    if (notification.method === "turn/completed" && turnId !== null && turnId === stuckQueue.turnId)
      stuckQueue.turnEnded = true;
  }

  threadOpen = (externalThreadId: string) => this.real.threadOpen(externalThreadId);

  override request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>, timeoutMs?: number) {
    if (method === "turn/interrupt") {
      lostTurnEvents.hold = false;
      for (const notification of lostTurnEvents.held.splice(0)) this.emit("notification", notification);
    }
    return super.request(method, params, decoder, timeoutMs);
  }
}

interface StopCase {
  turnId: string;
  droppedEvents: string[];
  queuedBeforeStop: string | undefined;
  queuedRanInTime: boolean;
  turnEnds: number;
  afterStop: { activeTurnId: string | null; stopped: string | undefined; queued: string | undefined };
}

interface StuckTaskCase {
  turnId: string;
  afterStop: { activeTurnId: string | null; state: string | undefined; stopped: string | undefined };
}

interface ForgottenThreadTaskCase {
  turnId: string;
  threadOpenBeforeStop: boolean;
  stopError: string | null;
  closeError: string | null;
  afterStop: { activeTurnId: string | null; stopped: string | undefined; closed: boolean };
}

interface OwnProcessCase {
  turnId: string;
  stopError: string | null;
  afterStop: { activeTurnId: string | null; stopped: string | undefined; queued: string | undefined };
  ownProcesses: number;
}

interface RepeatedPromptCase {
  turnId: string;
  turnStarts: number;
  turnEnds: number;
  activeTurnId: string | null;
  answers: string[];
  repeated: string | undefined;
  next: string | undefined;
}

const emptyNote: { turnId: string | null } = { turnId: null };

interface TurnRow {
  id: string;
  tracedSteps: number;
  itemType: string | undefined;
  text: string;
}

const report: {
  noStartRecord?: StopCase;
  startRecorded?: StopCase;
  lateTurnEnd?: StopCase;
  stuckQueue?: StopCase & { turnEndsAfterRelease: number; turnStartsAfterRelease: number };
  stuckTask?: StuckTaskCase;
  forgottenThreadTask?: ForgottenThreadTaskCase;
  ownProcessGone?: OwnProcessCase;
  repeatedPrompt?: RepeatedPromptCase;
  stoppedWork?: { turnId: string; shown: TurnRow[]; saved: TurnRow[] };
  silentRepeat?: { turnId: string; turnEnds: number; noAnswerNotices: number; repeatedIds: string[] };
  passed: boolean;
  error?: string;
} = { passed: false };

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const moveSteerToTurn = mailbox.moveSteerToTurn;
mailbox.moveSteerToTurn = (agentId, turnId) =>
  turnId === stuckQueue.turnId
    ? Effect.promise(() => stuckQueue.release.promise).pipe(Effect.as(false))
    : moveSteerToTurn(agentId, turnId);
const accounts = new ProviderAccountStore(
  join(userData, "openbot-provider-accounts-v1.json"),
  join(root, "provider-accounts"),
);
const ownProcesses: LostTurnStandIn[] = [];
const sharedClients: LostTurnStandIn[] = [];
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "claude",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
  busyMessageMode: () => "queue",
  providerAccounts: accounts,
  clientFactory: (_provider, cli, _purpose, accountEnvironment) => {
    const client = new LostTurnStandIn(new ClaudeAgentClient(cli), CLAUDE_MODEL);
    if (accountEnvironment) ownProcesses.push(client);
    else sharedClients.push(client);
    return client;
  },
});
const turnEnds: string[] = [];
const turnStarts: string[] = [];
const repeatedMessageIds = new Set<string>();
agents.on("event", (event) => {
  const shown =
    event.type === "conversation"
      ? event.snapshot.messages
      : event.type === "conversation-page"
        ? event.page.messages
        : [];
  const shownIds = new Set<string>();
  for (const { id } of shown) {
    if (shownIds.has(id)) repeatedMessageIds.add(id);
    shownIds.add(id);
  }
  if (event.type === "turn-completed") turnEnds.push(event.turnId);
  if (event.type === "turn-started") turnStarts.push(event.turnId);
});
const send = async (agentId: string, text: string) => {
  const deliveryId = (await runCauseEffect(agents.sendMessage({ agentId, text }))).deliveries[0]?.id;
  assert.ok(deliveryId, `The message "${text}" has a delivery.`);
  return deliveryId;
};
const deliveryStatus = (agentId: string, deliveryId: string) =>
  agents.listQueue(agentId).deliveries.find((delivery) => delivery.id === deliveryId)?.status;
try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Stale turn",
      description: "Checks Stop on a turn that Claude does not run.",
      avatarSeed: "stale-turn",
      avatarHue: null,
      initialMessage: "Start.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  const firstDelivery = () => agents.listQueue(agent.id).deliveries[0]?.id;

  const stopCase = async (
    label: string,
    stoppedId: string,
    turnEnded: () => boolean,
    stops: number,
  ): Promise<StopCase> => {
    await waitFor(`Claude to end the ${label} turn`, turnEnded);
    const conversation = await runCauseEffect(agents.readConversation(agent.id));
    const turnId = conversation.activeTurnId;
    assert.ok(turnId, `The chat keeps the ${label} turn as active.`);
    const droppedEvents = lostTurnEvents.dropped.splice(0);
    lostTurnEvents.drop = [];
    const queuedId = await send(agent.id, QUEUED_MESSAGE);
    const queuedBeforeStop = deliveryStatus(agent.id, queuedId);
    assert.equal(queuedBeforeStop, "queued", `The new message waits behind the ${label} turn.`);
    await Promise.all(Array.from({ length: stops }, () => runCauseEffect(agents.interrupt(agent.id, turnId))));
    const queuedRanInTime = await waitFor(
      "the queued message to run after Stop",
      () => deliveryStatus(agent.id, queuedId) === "completed",
      10_000,
    ).catch(() => false);
    const after = await runCauseEffect(agents.readConversation(agent.id));
    return {
      turnId,
      droppedEvents,
      queuedBeforeStop,
      queuedRanInTime,
      turnEnds: turnEnds.filter((ended) => ended === turnId).length,
      afterStop: {
        activeTurnId: after.activeTurnId,
        stopped: deliveryStatus(agent.id, stoppedId),
        queued: deliveryStatus(agent.id, queuedId),
      },
    };
  };

  const firstId = firstDelivery();
  assert.ok(firstId, "The first message has a delivery.");
  report.noStartRecord = await stopCase("first", firstId, () => lostTurnEvents.dropped.includes("turn/completed"), 1);
  assert.notEqual(
    report.noStartRecord.afterStop.activeTurnId,
    report.noStartRecord.turnId,
    "Stop ends the stale turn.",
  );
  assert.equal(report.noStartRecord.afterStop.stopped, "interrupted", "The stopped turn ends as interrupted.");
  assert.equal(report.noStartRecord.afterStop.queued, "completed", "The queued message runs after Stop.");

  lostTurnEvents.drop = ["turn/completed"];
  const secondId = await send(agent.id, "Second.");
  report.startRecorded = await stopCase(
    "started",
    secondId,
    () => lostTurnEvents.dropped.includes("turn/completed"),
    2,
  );
  assert.deepEqual(report.startRecorded.droppedEvents, ["turn/completed"], "OpenBot got the start of the turn.");
  assert.notEqual(
    report.startRecorded.afterStop.activeTurnId,
    report.startRecorded.turnId,
    "Stop ends a started turn that Claude no longer runs.",
  );
  assert.equal(report.startRecorded.afterStop.stopped, "interrupted", "The stopped turn ends as interrupted.");
  assert.equal(report.startRecorded.turnEnds, 1, "Two Stops end the turn one time.");
  assert.equal(report.startRecorded.afterStop.queued, "completed", "The queued message runs after Stop.");

  lostTurnEvents.hold = true;
  const thirdId = await send(agent.id, "Third.");
  report.lateTurnEnd = await stopCase("late", thirdId, () => lostTurnEvents.held.length > 0, 1);
  assert.equal(report.lateTurnEnd.afterStop.stopped, "completed", "A turn end that arrives with Stop wins.");
  assert.equal(report.lateTurnEnd.afterStop.queued, "completed", "The queued message runs after the late turn end.");

  armStuckQueue();
  const fourthId = await send(agent.id, "Fourth.");
  const stuck = await stopCase("stuck", fourthId, () => stuckQueue.turnEnded, 1);
  const startsBeforeRelease = turnStarts.filter((started) => started === stuck.turnId).length;
  stuckQueue.release.resolve();
  const afterReleaseId = await send(agent.id, "After the release.");
  await waitFor("the message after the release", () => deliveryStatus(agent.id, afterReleaseId) === "completed");
  report.stuckQueue = {
    ...stuck,
    turnEndsAfterRelease: turnEnds.filter((ended) => ended === stuck.turnId).length,
    turnStartsAfterRelease: turnStarts.filter((started) => started === stuck.turnId).length - startsBeforeRelease,
  };
  assert.notEqual(stuck.afterStop.activeTurnId, stuck.turnId, "Stop ends a turn whose provider events wait.");
  assert.equal(stuck.afterStop.stopped, "interrupted", "The stopped turn ends as interrupted.");
  assert.equal(stuck.afterStop.queued, "completed", "The queued message runs while the old events still wait.");
  assert.equal(report.stuckQueue.turnEndsAfterRelease, 1, "The late turn end does not end the turn again.");
  assert.equal(report.stuckQueue.turnStartsAfterRelease, 0, "The stuck start does not start the stopped turn again.");

  armStuckQueue();
  const task = await runCauseEffect(agents.startTask({ agentId: agent.id, text: "Side task." }));
  await waitFor("Claude to end the side task turn", () => stuckQueue.turnEnded);
  const taskTurnId = stuckQueue.turnId;
  assert.ok(taskTurnId, "The side task has a turn.");
  const taskOf = () => agents.listTasks(agent.id).tasks.find((candidate) => candidate.id === task.id);
  const taskDelivery = () => mailbox.getDelivery(taskTurnId)?.delivery;
  assert.equal(taskOf()?.activeTurnId, taskTurnId, "The side task keeps its turn as active.");
  await runCauseEffect(agents.stopTask({ agentId: agent.id, taskId: task.id }));
  await waitFor("the side task turn to end", () => taskOf()?.activeTurnId !== taskTurnId, 10_000).catch(() => false);
  report.stuckTask = {
    turnId: taskTurnId,
    afterStop: {
      activeTurnId: taskOf()?.activeTurnId ?? null,
      state: taskOf()?.state,
      stopped: taskDelivery()?.status,
    },
  };
  stuckQueue.release.resolve();
  assert.notEqual(report.stuckTask.afterStop.activeTurnId, taskTurnId, "Stop ends a side task turn whose events wait.");
  assert.equal(report.stuckTask.afterStop.stopped, "interrupted", "The side task turn ends as interrupted.");

  const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
  lostTurnEvents.drop = ["turn/completed"];
  const forgottenTask = await runCauseEffect(agents.startTask({ agentId: agent.id, text: "Forgotten task." }));
  const forgottenTaskOf = () => agents.listTasks(agent.id).tasks.find((candidate) => candidate.id === forgottenTask.id);
  const forgottenTurnId = await waitFor("Claude to end the forgotten task turn", () => {
    const turnId = forgottenTaskOf()?.activeTurnId;
    return turnId && droppedTurnEnds.has(turnId) ? turnId : null;
  });
  lostTurnEvents.drop = [];
  lostTurnEvents.dropped.splice(0);
  const forgottenThread = turnThreads.get(forgottenTurnId);
  assert.ok(forgottenThread, "Claude started the task turn in a known thread.");
  const forgottenClient = sharedClients.find((client) => client.threadOpen(forgottenThread));
  assert.ok(forgottenClient, "A shared Claude client runs the task thread.");
  await runCauseEffect(forgottenClient.releaseThread(forgottenThread));
  const threadOpenBeforeStop = forgottenClient.threadOpen(forgottenThread);
  const forgottenStopError = await runCauseEffect(
    agents.stopTask({ agentId: agent.id, taskId: forgottenTask.id }),
  ).then(() => null, errorText);
  await waitFor(
    "the forgotten task turn to end",
    () => forgottenTaskOf()?.activeTurnId !== forgottenTurnId,
    10_000,
  ).catch(() => false);
  const forgottenActiveTurnId = forgottenTaskOf()?.activeTurnId ?? null;
  const forgottenStopped = mailbox.getDelivery(forgottenTurnId)?.delivery.status;
  const closeError = await runCauseEffect(agents.closeTask({ agentId: agent.id, taskId: forgottenTask.id })).then(
    () => null,
    errorText,
  );
  report.forgottenThreadTask = {
    turnId: forgottenTurnId,
    threadOpenBeforeStop,
    stopError: forgottenStopError,
    closeError,
    afterStop: {
      activeTurnId: forgottenActiveTurnId,
      stopped: forgottenStopped,
      closed: (forgottenTaskOf()?.closedAt ?? null) !== null,
    },
  };
  assert.equal(threadOpenBeforeStop, false, "Claude no longer knows the task thread.");
  assert.equal(forgottenStopError, null, "Stop works on a task whose Claude thread is gone.");
  assert.notEqual(forgottenActiveTurnId, forgottenTurnId, "Stop ends the task turn.");
  assert.equal(forgottenStopped, "interrupted", "The task turn ends as interrupted.");
  assert.equal(closeError, null, "The task closes after Stop.");
  assert.equal(report.forgottenThreadTask.afterStop.closed, true, "The task is closed.");

  const repeated = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: REPEATED_PROMPT }));
  const repeatedId = repeated.deliveries[0]?.id;
  assert.ok(repeatedId, "The repeated prompt has a delivery.");
  await waitFor("the repeated prompt to end", () => turnEnds.includes(repeatedId));
  await writeFile(repeatFile, "");
  await waitFor("Claude to run the prompt ID again", () => claudeEnds.filter((id) => id === repeatedId).length === 2);
  const afterRepeat = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: QUEUED_MESSAGE }));
  const afterRepeatId = afterRepeat.deliveries[0]?.id;
  assert.ok(afterRepeatId, "The message after the repeated prompt has a delivery.");
  await waitFor(
    "the message after the repeated prompt",
    () => deliveryStatus(agent.id, afterRepeatId) === "completed",
    10_000,
  ).catch(() => false);
  const repeatedConversation = await runCauseEffect(agents.readConversation(agent.id));
  report.repeatedPrompt = {
    turnId: repeatedId,
    turnStarts: turnStarts.filter((id) => id === repeatedId).length,
    turnEnds: turnEnds.filter((id) => id === repeatedId).length,
    activeTurnId: repeatedConversation.activeTurnId,
    answers: repeatedConversation.messages
      .filter((message) => message.turnId === repeatedId && isAgentAnswer(message))
      .map(({ text }) => text),
    repeated: deliveryStatus(agent.id, repeatedId),
    next: deliveryStatus(agent.id, afterRepeatId),
  };
  assert.notEqual(repeatedConversation.activeTurnId, repeatedId, "A turn that runs again under its ID also ends.");
  assert.ok(report.repeatedPrompt.answers.includes(REPEATED_ANSWER), "The chat shows the answer of the repeated turn.");
  assert.equal(report.repeatedPrompt.repeated, "completed", "The answered message stays completed.");
  assert.equal(report.repeatedPrompt.next, "completed", "The next message runs after the repeated turn.");

  const silent = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: SILENT_PROMPT }));
  const silentId = silent.deliveries[0]?.id;
  assert.ok(silentId, "The prompt with no answer has a delivery.");
  const silentEnds = () => turnEnds.filter((id) => id === silentId).length;
  await waitFor("the prompt with no answer to end", () => silentEnds() === 1);
  await writeFile(silentRepeatFile, "");
  await waitFor("the repeated prompt with no answer to end", () => silentEnds() === 2);
  const silentIds = (await runCauseEffect(agents.readConversation(agent.id))).messages.map((message) => message.id);
  report.silentRepeat = {
    turnId: silentId,
    turnEnds: silentEnds(),
    noAnswerNotices: silentIds.filter((id) => id === `${silentId}:no-answer`).length,
    repeatedIds: [...repeatedMessageIds],
  };
  assert.equal(report.silentRepeat.noAnswerNotices, 1, "The chat shows one notice for a turn with no answer.");
  assert.deepEqual(report.silentRepeat.repeatedIds, [], "Each message ID is in the live chat one time.");

  const turnRows = (messages: readonly ConversationMessage[], turnId: string): TurnRow[] =>
    messages
      .filter((message) => message.turnId === turnId && message.author !== "user")
      .map(({ id, itemType, text, trace }) => ({ id, itemType, text, tracedSteps: trace?.steps.length ?? 0 }));
  const heldId = await send(agent.id, HELD_PROMPT);
  const heldRows = async () => turnRows((await runCauseEffect(agents.readConversation(agent.id))).messages, heldId);
  await waitFor("the note of the turn to stop", async () => (await heldRows()).some(({ text }) => text === HELD_NOTE));
  emptyNote.turnId = heldId;
  await runCauseEffect(agents.interrupt(agent.id, heldId));
  await waitFor("the turn to stop", () => deliveryStatus(agent.id, heldId) === "interrupted");
  await waitFor("the stop notice", async () => (await heldRows()).some(({ id }) => id === `${heldId}:stopped`));
  const { threadId } = await runCauseEffect(agents.readConversation(agent.id));
  report.stoppedWork = {
    turnId: heldId,
    shown: await heldRows(),
    saved: turnRows(database.readConversation(agent.id, threadId).messages, heldId),
  };
  for (const rows of [report.stoppedWork.shown, report.stoppedWork.saved]) {
    assert.ok(
      rows.some(({ itemType, text }) => itemType === "commentary" && text === HELD_NOTE),
      "A stopped turn keeps the work that it did.",
    );
    assert.ok(
      rows.some(({ id }) => id === `${heldId}:stopped`),
      "A stopped turn says that the agent stopped.",
    );
    assert.ok(
      !rows.some(({ itemType, text }) => itemType !== "commentary" && !text.trim()),
      "A stopped turn saves no empty reply.",
    );
    assert.ok(
      rows.some(({ tracedSteps }) => tracedSteps > 0),
      "A stopped turn keeps its saved tool steps, also when its last note is empty.",
    );
  }

  const account = await runCauseEffect(accounts.create("claude"));
  assert.ok(account, "The own-process agent has a Claude account.");
  const own = await runCauseEffect(
    agents.createAgent({
      name: "Own process",
      description: "Checks Stop after its own Claude process exits.",
      avatarSeed: "own-process",
      avatarHue: null,
      initialMessage: "Start.",
      provider: "claude",
      model: CLAUDE_MODEL,
      providerAccountId: account.id,
    }),
  );
  const ownFirst = agents.listQueue(own.id).deliveries[0]?.id;
  assert.ok(ownFirst, "The first message of the own-process agent has a delivery.");
  await waitFor("the first own-process turn", () => deliveryStatus(own.id, ownFirst) === "completed");
  assert.equal(ownProcesses.length, 1, "The agent runs on its own Claude process.");
  lostTurnEvents.drop = ["turn/completed"];
  const lostId = await send(own.id, "Lost turn.");
  await waitFor("Claude to end the lost turn", () => lostTurnEvents.dropped.includes("turn/completed"));
  lostTurnEvents.drop = [];
  lostTurnEvents.dropped.splice(0);
  const ownTurnId = (await runCauseEffect(agents.readConversation(own.id))).activeTurnId;
  assert.ok(ownTurnId, "The chat keeps the lost turn as active.");
  const ownQueuedId = await send(own.id, QUEUED_MESSAGE);
  ownProcesses[0]?.emit("exit", new Error("The stand-in Claude process exited."));
  const stopError = await runCauseEffect(agents.interrupt(own.id, ownTurnId)).then(() => null, errorText);
  await waitFor(
    "the queued message after the own process exit",
    () => deliveryStatus(own.id, ownQueuedId) === "completed",
    10_000,
  ).catch(() => false);
  report.ownProcessGone = {
    turnId: ownTurnId,
    stopError,
    afterStop: {
      activeTurnId: (await runCauseEffect(agents.readConversation(own.id))).activeTurnId,
      stopped: deliveryStatus(own.id, lostId),
      queued: deliveryStatus(own.id, ownQueuedId),
    },
    ownProcesses: ownProcesses.length,
  };
  assert.equal(stopError, null, "Stop works after the agent's own process exits.");
  assert.notEqual(report.ownProcessGone.afterStop.activeTurnId, ownTurnId, "Stop ends the turn of the exited process.");
  assert.equal(report.ownProcessGone.afterStop.stopped, "interrupted", "The stopped turn ends as interrupted.");
  assert.equal(report.ownProcessGone.afterStop.queued, "completed", "The queued message runs in a new own process.");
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
