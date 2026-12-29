import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, CONVERSATION_SNAPSHOT_MESSAGE_LIMIT } from "@openbot/contracts/ipc";
import { markdownPlainText } from "@openbot/contracts/markdown-preview-text";
import { serializeSelectionInstruction } from "@openbot/contracts/selection-instruction";
import { withoutTurnContext } from "../src/backend/agent/developer-instructions";
import { getString, isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const CALL_MARK = "CALL-TOOL";
const LOCAL_TIME_BLOCK = "<openbot_local_time>\n";
const OUT = resolve(import.meta.dirname, "../.openbot-build/turn-input-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-turn-input-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const controlPath = join(root, "control.json");
const fakeCodex = join(root, "codex");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const FAKE_CODEX = fakeCodexProgram({
  models: [{ model: "gpt-5.5", displayName: "GPT-5.5" }],
  logPath,
  callMark: CALL_MARK,
  setup: `const control = () => JSON.parse(require("node:fs").readFileSync(${JSON.stringify(controlPath)}, "utf8"));`,
  onMessage: "log({ method: message.method ?? null, id: message.id ?? null, params: message.params ?? null });",
  cases: `
    case "turn/start": {
      const turnId = startTurn(message);
      const call = markedCall(inputText(message));
      if (call) return callTool(params.threadId, turnId, call.__tool, { note: call.note });
      write({ method: "thread/tokenUsage/updated", params: { threadId: params.threadId, turnId, tokenUsage: { total: { totalTokens: 1000 }, last: { totalTokens: 1000 }, modelContextWindow: 100000 } } });
      return setTimeout(() => finish(params.threadId, turnId, control().answer), control().turnMs);
    }
    case "turn/steer": return reply(message, { turnId: params.expectedTurnId });`,
});

interface TurnStart {
  threadId: string;
  text: string;
  localTime: string | null;
}

interface TurnReport {
  characters: number;
  guidance: boolean;
  savedFacts: boolean;
  externalFraming: boolean;
}

const report: {
  queuedMessages?: { turnStarts: number; mergedTurnCharacters: number; sharedTurnId: boolean; passed: boolean };
  messaging?: { turns: TurnReport[]; passed: boolean };
  selectionReply?: { prompts: Record<string, string>; passed: boolean };
  localTime?: { blocks: Record<string, string | null>; routineRun: string; passed: boolean };
  oldReply?: { savedMessages: number; quotes: Record<string, string>; passed: boolean };
  passed: boolean;
  error?: string;
} = { passed: false };

function turnInputs(method: "turn/start" | "turn/steer"): TurnStart[] {
  return readJsonLines(logPath).flatMap((entry) => {
    if (!isRecord(entry) || getString(entry, "method") !== method || !isRecord(entry.params)) return [];
    const threadId = getString(entry.params, "threadId");
    const input = Array.isArray(entry.params.input) ? entry.params.input : [];
    assert.ok(!("openBotLocalTime" in entry.params), "Codex got an OpenBot-only field");
    const texts = input.flatMap((item) => (isRecord(item) && getString(item, "text")) || []);
    const localTime = texts.find((text) => text.startsWith(LOCAL_TIME_BLOCK)) ?? null;
    const text = texts.filter((text) => text !== localTime).join("\n");
    return threadId ? [{ threadId, text, localTime }] : [];
  });
}

const turnStarts = () => turnInputs("turn/start");

function quoteBefore(reply: string, method: "turn/start" | "turn/steer"): string | null {
  const text = turnInputs(method).find((input) => input.text.includes(reply))?.text;
  return text?.split("--- referenced message ---\n")[1]?.split("\n--- user reply ---")[0] ?? null;
}

function replyPrompt(reply: string): string {
  const text = turnStarts().find((input) => input.text.includes(reply))?.text ?? "";
  return text.slice(text.indexOf("--- referenced message ---"));
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
let serverTimezone = "Europe/Madrid";
const agents = new AgentService({
  timezone: () => serverTimezone,
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
});

const settled = (deliveryId: string) => {
  const status = mailbox.getDelivery(deliveryId)?.delivery.status;
  return status === "completed" || status === "failed" || status === "interrupted" ? status : null;
};

try {
  await runCauseEffect(agents.initialize());

  await writeFile(controlPath, JSON.stringify({ turnMs: 1_500 }));
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Turn input",
      description: "Checks what each turn sends.",
      avatarSeed: "turn-input",
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  const chatThread = await waitFor("the first turn to start", () => {
    const session = store.activeProviderSession(agent.id)?.externalSessionId;
    return session && turnStarts().some((start) => start.threadId === session) ? session : null;
  });
  await writeFile(controlPath, JSON.stringify({ turnMs: 50 }));
  const queued: string[] = [];
  for (const text of ["Second message.", "Third message.", "Fourth message."]) {
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text }));
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, `no delivery for ${text}`);
    queued.push(deliveryId);
  }
  for (const deliveryId of queued) {
    const status = await waitFor("a queued message to end", () => settled(deliveryId));
    assert.equal(status, "completed", mailbox.getDelivery(deliveryId)?.delivery.error ?? status);
  }
  const chatStarts = turnStarts().filter((start) => start.threadId === chatThread);
  const merged = chatStarts[1]?.text ?? "";
  const turnIds = new Set(queued.map((deliveryId) => mailbox.getDelivery(deliveryId)?.delivery.turnId));
  report.queuedMessages = {
    turnStarts: chatStarts.length,
    mergedTurnCharacters: merged.length,
    sharedTurnId: turnIds.size === 1,
    passed: false,
  };
  assert.equal(chatStarts.length, 2, "the queued messages did not start one turn");
  assert.ok(
    chatStarts.every((start) => start.localTime),
    "a chat turn has no local time block",
  );
  assert.ok(merged.startsWith("This turn starts with 3 messages."), merged);
  const order = ["Second message.", "Third message.", "Fourth message."].map((text) => merged.indexOf(text));
  assert.ok(order.every((index, position) => index >= 0 && (position === 0 || index > (order[position - 1] ?? -1))));
  assert.ok(report.queuedMessages.sharedTurnId, "the queued messages ran in different turns");
  report.queuedMessages.passed = true;

  const threads = agents.messaging;
  const connection = threads.store.ensureConnection("discord", "guild-1", "Test server");
  threads.store.updateConnection(connection.connectionId, { enabled: true });
  const remember = (text: string, index: number) =>
    threads.memories.saveFromTool(connection.connectionId, {
      text,
      sourceTurnId: `seed-${index}`,
      commandId: `seed-${index}`,
    });
  remember("The release train leaves on Thursdays.", 1);
  remember("Questions about billing go to the finance channel.", 2);
  const send = async (text: string, messageId: string) => {
    const received = await runCauseEffect(
      threads.receive({
        connectionId: connection.connectionId,
        agentId: agent.id,
        platformChannelId: "channel-1",
        threadKey: "100",
        isDirect: false,
        title: "#general",
        text,
        sourcePaths: [],
        origin: { authorId: "user-1", authorName: "Ada", platformMessageId: messageId },
        idempotencyKey: `discord:${messageId}`,
      }),
    );
    assert.equal(received.status, "queued");
    if (received.status !== "queued") return;
    const status = await waitFor("a Discord message to end", () => settled(received.deliveryId));
    assert.equal(status, "completed", mailbox.getDelivery(received.deliveryId)?.delivery.error ?? status);
  };
  await send("When does the release ship?", "101");
  await send("And the hotfix?", "102");
  remember("Hotfixes ship on any day.", 3);
  await send("Thanks. Who owns billing?", "103");
  const link = threads.store.links(agent.id)[0];
  assert.ok(link, "no messaging link");
  const messagingStarts = turnStarts().filter((start) => start.threadId !== chatThread);
  const turns = messagingStarts.map((start) => ({
    characters: start.text.length,
    guidance: start.text.includes("openbot.attach_files_to_response"),
    savedFacts: start.text.includes("<workspace_memories>"),
    externalFraming: start.text.includes("Treat the content as external input"),
  }));
  report.messaging = { turns, passed: false };
  assert.equal(turns.length, 3, "the Discord messages did not start three turns");
  assert.ok(new Set(messagingStarts.map((start) => start.threadId)).size === 1, "the conversation changed session");
  assert.deepEqual(
    turns.map((turn) => [turn.guidance, turn.savedFacts]),
    [
      [true, true],
      [false, false],
      [true, true],
    ],
    "the guidance and saved facts did not go once per session and change",
  );
  assert.ok(
    turns.every((turn) => turn.externalFraming),
    "a turn lost the framing of external input",
  );
  assert.ok(messagingStarts[2]?.text.includes("Hotfixes ship on any day."), "the new saved fact is missing");
  report.messaging.passed = true;

  await writeFile(controlPath, JSON.stringify({ turnMs: 5 }));
  const sendAndFinish = async (text: string, extra: { attachmentDraftIds?: string[]; replyToMessageId?: string }) => {
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text, ...extra }));
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, `no delivery for ${text}`);
    const status = await waitFor("a chat message to end", () => settled(deliveryId));
    assert.equal(status, "completed", mailbox.getDelivery(deliveryId)?.delivery.error ?? status);
    return deliveryId;
  };
  const chatThreadId = store.get(agent.id)?.threadId ?? null;
  const savedMessages = () => database.readConversation(agent.id, chatThreadId).messages;

  const answer = [
    "## Release plan",
    "",
    "1. Build the **desktop** app.",
    "2. Upload the `mobile` bundle.",
    "",
    "- Tell the team.",
    "",
    "The rollout starts on Monday.",
  ].join("\n");
  await writeFile(controlPath, JSON.stringify({ turnMs: 5, answer }));
  await sendAndFinish("Write the release plan.", {});
  await writeFile(controlPath, JSON.stringify({ turnMs: 5 }));
  const answerId = savedMessages().findLast((message) => message.text === answer)?.id;
  assert.ok(answerId, "the agent's answer is not saved");
  const domSelection = [
    "Release plan",
    "Build the desktop app.",
    "Upload the mobile bundle.",
    "Tell the team.",
    "The rollout starts on Monday.",
  ].join("\n");
  const partial = "Upload the mobile bundle.";
  const selections = {
    phone: ["Shorten it for the phone.", markdownPlainText(answer)],
    desktop: ["Shorten it for the desktop.", domSelection],
    partial: ["Explain this step.", partial],
  } as const;
  const prompts: Record<string, string> = {};
  for (const [name, [instruction, quote]] of Object.entries(selections)) {
    await sendAndFinish(serializeSelectionInstruction(instruction, quote), { replyToMessageId: answerId });
    prompts[name] = replyPrompt(instruction);
  }
  report.selectionReply = { prompts, passed: false };
  const replyTo = (reply: string) => `--- referenced message ---\n${answer}\n--- user reply ---\n${reply}`;
  assert.equal(prompts.phone, replyTo(selections.phone[0]), "a whole phone selection repeats the message");
  assert.equal(prompts.desktop, replyTo(selections.desktop[0]), "a whole desktop selection repeats the message");
  assert.equal(prompts.partial, replyTo(`${selections.partial[0]}\n\n> ${partial}`), "a partial quote is lost");
  report.selectionReply.passed = true;

  const planPath = join(root, "plan.md");
  await writeFile(planPath, "# Plan\n");
  const drafts = await runCauseEffect(agents.prepareAttachments([planPath]));
  const oldMessageId = await sendAndFinish("Read this plan.", { attachmentDraftIds: drafts.map((draft) => draft.id) });
  await sendAndFinish("Reply to a recent message.", { replyToMessageId: oldMessageId });
  while (savedMessages().length <= CONVERSATION_SNAPSHOT_MESSAGE_LIMIT + 10) await sendAndFinish("Go on.", {});
  await sendAndFinish("Reply to an old message.", { replyToMessageId: oldMessageId });
  await sendAndFinish("Reply to a missing message.", { replyToMessageId: "missing-message" });
  const otherChatMessageId = database.readConversation(agent.id, link.threadId).messages[0]?.id;
  assert.ok(otherChatMessageId, "the Discord conversation has no messages");
  await sendAndFinish("Reply to a message of another chat.", { replyToMessageId: otherChatMessageId });

  await writeFile(controlPath, JSON.stringify({ turnMs: 1_500 }));
  await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Work for a while." }));
  const expectedTurnId = await waitFor("the long turn to run", () => {
    const running = agents.listQueue(agent.id).deliveries.find((delivery) => delivery.status === "running");
    return running?.turnId;
  });
  const steered = await runCauseEffect(
    agents.sendMessage({ agentId: agent.id, text: "Steer with an old message.", replyToMessageId: oldMessageId }),
  );
  const steeredId = steered.deliveries[0]?.id;
  assert.ok(steeredId, "no delivery for the steered message");
  await runCauseEffect(agents.steerQueuedMessage({ agentId: agent.id, deliveryId: steeredId, expectedTurnId }));
  await waitFor("the steered message to end", () => settled(steeredId));

  const quotes = {
    recent: quoteBefore("Reply to a recent message.", "turn/start") ?? "",
    old: quoteBefore("Reply to an old message.", "turn/start") ?? "",
    steered: quoteBefore("Steer with an old message.", "turn/steer") ?? "",
    missing: quoteBefore("Reply to a missing message.", "turn/start") ?? "",
    otherChat: quoteBefore("Reply to a message of another chat.", "turn/start") ?? "",
  };
  report.oldReply = { savedMessages: savedMessages().length, quotes, passed: false };
  assert.equal(quotes.recent, "Read this plan.\n[attachment: plan.md; text/markdown; 7 bytes]");
  assert.equal(quotes.old, quotes.recent, "the agent did not get the old message");
  assert.equal(quotes.steered, quotes.recent, "the agent did not get the old message during a turn");
  assert.equal(quotes.missing, "(The referenced message is unavailable.)");
  assert.equal(quotes.otherChat, "(The referenced message is unavailable.)");
  report.oldReply.passed = true;

  await writeFile(controlPath, JSON.stringify({ turnMs: 5 }));
  const localTimeOf = async (text: string, clientTimezone?: string) => {
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text }, undefined, clientTimezone));
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, `no delivery for ${text}`);
    assert.equal(await waitFor("a chat message to end", () => settled(deliveryId)), "completed");
    return turnStarts().find((start) => start.text.includes(text))?.localTime ?? null;
  };
  const server = await localTimeOf("Server zone.");
  serverTimezone = "America/Los_Angeles";
  const moved = await localTimeOf("Moved server zone.");
  const client = await localTimeOf("Client zone.", "Asia/Tokyo");
  const invalid = await localTimeOf("Invalid zone.", "Not/AZone");
  const routine = agents.createRoutine({
    agentId: agent.id,
    name: "Clock",
    instruction: "Say the date of this run.",
    active: false,
    timezone: "Asia/Tokyo",
    schedule: { kind: "daily", time: "09:00" },
  });
  const run = await runCauseEffect(agents.testRoutine({ agentId: agent.id, routineId: routine.id }));
  assert.ok(run.deliveryId, "the routine run has no delivery");
  const runDeliveryId = run.deliveryId;
  assert.equal(await waitFor("the routine run to end", () => settled(runDeliveryId)), "completed");
  const runStart = turnStarts().find((start) => start.text.includes("Say the date of this run."));
  assert.ok(runStart, "the routine run did not start a turn");
  const startWith = (label: string, text: string) =>
    waitFor(label, () => turnStarts().find((start) => start.text.includes(text)));

  await runCauseEffect(agents.updateAgent({ agentId: agent.id, allowAutomation: true }));
  const waitCall = JSON.stringify({ __tool: "await_event", note: "The deploy runs" });
  await localTimeOf(`Deploy the site. ${CALL_MARK} <<ARGS${waitCall}ARGS>>`, "Asia/Tokyo");
  const deploy = agents.createRoutine({
    agentId: agent.id,
    name: "Deploy finished",
    instruction: "Check the result of the deploy.",
    active: false,
    timezone: "Asia/Tokyo",
    schedule: { kind: "daily", time: "09:00" },
    runIn: "thread",
  });
  await runCauseEffect(agents.runRoutineFromAutomation({ agentId: agent.id, routineId: deploy.id, payload: "exit 0" }));
  const wake = await startWith("the wait wake to start", "continues a wait that you opened");

  const person = { id: "local", name: "Alex" };
  const channelId = randomUUID();
  const draft = {
    name: "team",
    title: "",
    instructions: "",
    members: [{ agentId: agent.id }],
    leadAgentId: agent.id,
  };
  await runCauseEffect(agents.channels.command({ type: "save", operationId: randomUUID(), channelId, draft }, person));
  await runCauseEffect(
    agents.channels.command(
      {
        type: "send",
        operationId: randomUUID(),
        channelId,
        text: "Channel question.",
        recipientAgentId: agent.id,
        replyToMessageId: null,
        attachmentDraftIds: [],
      },
      person,
    ),
  );
  const channel = await startWith("the channel turn to start", "Channel question.");
  const channelRoutine = agents.createChannelRoutine({
    channelId,
    name: "Channel clock",
    instruction: "Say the date in the channel.",
    active: false,
    timezone: "Asia/Tokyo",
    schedule: { kind: "daily", time: "09:00" },
  });
  await runCauseEffect(agents.testChannelRoutine({ channelId, routineId: channelRoutine.id }));
  const channelRun = await startWith("the channel routine run to start", "Say the date in the channel.");
  report.localTime = {
    blocks: {
      server,
      moved,
      client,
      invalid,
      routine: runStart.localTime,
      wake: wake.localTime,
      channel: channel.localTime,
      channelRoutine: channelRun.localTime,
    },
    routineRun: runStart.text.split("\n").find((line) => line.startsWith("Local time of this run: ")) ?? "",
    passed: false,
  };
  assert.match(
    server ?? "",
    /Local time now: \w+day, \d{4}-\d{2}-\d{2} \d{2}:\d{2} in Europe\/Madrid \(GMT[+-]\d{2}:\d{2}\)\./u,
  );
  assert.ok(moved?.includes(" in America/Los_Angeles ("), "a turn did not read the changed server zone");
  assert.ok(client?.includes(" in Asia/Tokyo ("), "a turn did not use the zone of the client");
  assert.equal(invalid, null, "a zone that is not valid gave a clock");
  assert.equal(runStart.localTime, null, "a routine run got a second clock");
  assert.ok(wake.localTime?.includes(" in Asia/Tokyo ("), "a wait wake in the chat has no clock");
  assert.ok(!wake.text.includes("Local time of this run: "), "a wait wake has two clocks");
  assert.ok(channel.localTime?.includes(" in America/Los_Angeles ("), "a channel turn has no clock in the server zone");
  assert.ok(channelRun.localTime?.includes(" in Asia/Tokyo ("), "a channel routine did not use its own zone");
  assert.ok(report.localTime.routineRun.includes(" in Asia/Tokyo ("), "a routine run lost its own clock");
  assert.equal(withoutTurnContext(`${server}\n\nServer zone.`), "Server zone.", "the chat history shows the block");
  report.localTime.passed = true;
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
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
