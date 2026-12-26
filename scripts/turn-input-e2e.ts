import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, CONVERSATION_SNAPSHOT_MESSAGE_LIMIT } from "@openbot/contracts/ipc";
import { getString, isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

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
  setup: `const control = () => JSON.parse(require("node:fs").readFileSync(${JSON.stringify(controlPath)}, "utf8"));`,
  onMessage: "log({ method: message.method ?? null, id: message.id ?? null, params: message.params ?? null });",
  cases: `
    case "turn/start": {
      const turnId = startTurn(message);
      write({ method: "thread/tokenUsage/updated", params: { threadId: params.threadId, turnId, tokenUsage: { total: { totalTokens: 1000 }, last: { totalTokens: 1000 }, modelContextWindow: 100000 } } });
      return setTimeout(() => finish(params.threadId, turnId), control().turnMs);
    }
    case "turn/steer": return reply(message, { turnId: params.expectedTurnId });`,
});

interface TurnStart {
  threadId: string;
  text: string;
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
  oldReply?: { savedMessages: number; quotes: Record<string, string>; passed: boolean };
  passed: boolean;
  error?: string;
} = { passed: false };

function turnInputs(method: "turn/start" | "turn/steer"): TurnStart[] {
  return readJsonLines(logPath).flatMap((entry) => {
    if (!isRecord(entry) || getString(entry, "method") !== method || !isRecord(entry.params)) return [];
    const threadId = getString(entry.params, "threadId");
    const input = Array.isArray(entry.params.input) ? entry.params.input : [];
    const text = input.flatMap((item) => (isRecord(item) && getString(item, "text")) || []).join("\n");
    return threadId ? [{ threadId, text }] : [];
  });
}

const turnStarts = () => turnInputs("turn/start");

function quoteBefore(reply: string, method: "turn/start" | "turn/steer"): string | null {
  const text = turnInputs(method).find((input) => input.text.includes(reply))?.text;
  return text?.split("--- referenced message ---\n")[1]?.split("\n--- user reply ---")[0] ?? null;
}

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
