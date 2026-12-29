import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, defaultProviderModel } from "@openbot/contracts/ipc";
import type { HostMemory } from "../src/backend/host-memory";
import { readJsonLines } from "./complete-lines";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { claudeProgram } from "./provider-fakes/claude-program";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/queue-edit-hold-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-queue-edit-hold-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const processLog = join(root, "claude.jsonl");
const claudeExecutable = join(root, "claude");
const CLAUDE_MODEL = defaultProviderModel("claude");

process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
mkdirSync(home, { recursive: true });

let clockOffset = 0;
const realNow = Date.now.bind(Date);
Date.now = () => realNow() + clockOffset;
let holdWakeDelay = Number.POSITIVE_INFINITY;
const holdWakes: Array<{ at: number; run: () => void }> = [];
const realSetTimeout = globalThis.setTimeout;
Object.defineProperty(globalThis, "setTimeout", {
  configurable: true,
  writable: true,
  value: (handler: (...args: unknown[]) => void, timeout?: number, ...args: unknown[]) => {
    if (timeout !== holdWakeDelay) return realSetTimeout(handler, timeout, ...args);
    holdWakes.push({ at: Date.now() + timeout, run: () => handler(...args) });
    return realSetTimeout(() => {}, 0).unref();
  },
});
function moveClock(ms: number): number {
  clockOffset += ms;
  const due = holdWakes.filter((wake) => wake.at <= Date.now());
  for (const wake of due) holdWakes.splice(holdWakes.indexOf(wake), 1);
  for (const wake of due) wake.run();
  return due.length;
}

const { queueEditEnded, unsentEditText } = await import("../apps/mobile/src/features/chat/model/queue-edit-draft");
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { deliveryPromptInput } = await import("../src/backend/agent/delivery-content");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore, QUEUE_EDIT_HOLD_MS } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
holdWakeDelay = QUEUE_EDIT_HOLD_MS + 1_000;

const STAND_IN_CLAUDE = claudeProgram({
  version: "2.1.302",
  body: `const sessionId = option("--resume") ?? option("--session-id") ?? randomUUID();
const log = (entry) => fs.appendFileSync(${JSON.stringify(processLog)}, JSON.stringify({ pid: process.pid, at: Date.now(), ...entry }) + "\\n");
const result = (text) => {
  write({ type: "assistant", message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content: [{ type: "text", text }], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } },
    parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
  write({ type: "result", subtype: "success", is_error: false, result: text, session_id: sessionId, uuid: randomUUID(),
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] });
};
const turn = (message) => {
  const text = JSON.stringify(message.message?.content ?? "");
  log({ event: "turn", text });
  const slow = text.match(/SLOW-(\\d+)/);
  if (!slow) return result("Done.");
  const release = join(${JSON.stringify(root)}, "release-" + slow[1]);
  const timer = setInterval(() => {
    if (!fs.existsSync(release)) return;
    clearInterval(timer);
    result("Slow done.");
  }, 25);
};`,
});

class QuietClaudeStandIn extends ClaudeStandIn {
  releaseQuietBackgroundThreads() {
    return this.real.releaseQuietBackgroundThreads();
  }
}

let turnLimit = 8;
const memory: HostMemory = {
  level: () => "ok",
  recentShortage: () => false,
  turnLimit: () => turnLimit,
  reserveTurn: () => () => {},
  subscribe: () => () => {},
  host: "server",
};
const turnTexts = () => readJsonLines<{ text: string }>(processLog).map((entry) => entry.text);

interface Report {
  steps: Array<{ name: string; detail?: unknown }>;
  passed: boolean;
  error?: string;
}
const report: Report = { steps: [], passed: false };
const step = (name: string, detail?: unknown) => report.steps.push({ name, detail });

function open() {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    hostMemory: memory,
    preferredProvider: "claude",
    busyMessageMode: () => "queue",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
    clientFactory: (_provider, cli) => new QuietClaudeStandIn(new ClaudeAgentClient(cli), CLAUDE_MODEL),
  });
  return { database, store, mailbox, agents };
}

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
let host = open();

try {
  await runCauseEffect(host.agents.initialize());
  const agent = await runCauseEffect(
    host.agents.createAgent({
      name: "Queue edit",
      description: "Checks how long a queue edit holds its message.",
      avatarSeed: "queue-edit-hold",
      avatarHue: null,
      initialMessage: "Hello.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  const queue = () => host.agents.listQueue(agent.id).deliveries;
  const byText = (text: string) => queue().find((delivery) => delivery.text === text);
  const status = (text: string) => byText(text)?.status;
  const brief = () =>
    queue().map((delivery) => `${delivery.text}:${delivery.status}${delivery.editing ? ":editing" : ""}`);
  const idle = () => !queue().some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
  const settled = () => !queue().some((delivery) => ["starting", "running"].includes(delivery.status));
  const send = (text: string) => runCauseEffect(host.agents.sendMessage({ agentId: agent.id, text }));
  const edit = (input: Parameters<typeof host.agents.editQueuedMessage>[1]) =>
    runCauseEffect(host.agents.editQueuedMessage(agent.id, input));
  await waitFor("the first turn to end", idle);

  await send("SLOW-1 turn.");
  await waitFor("the slow turn", () => status("SLOW-1 turn.") === "running");
  await send("Edit me.");
  await send("After me.");
  const held = await waitFor("the queued message", () => byText("Edit me."));
  await edit({ action: "begin", deliveryId: held.id, editId: "edit-1" });
  writeFileSync(join(root, "release-1"), "");
  await waitFor("the slow turn to end", () => status("SLOW-1 turn.") === "completed");
  await waitFor("the queue to settle", settled);
  assert.equal(status("Edit me."), "queued", "The edited message waits for its edit.");
  assert.equal(status("After me."), "queued", "The message behind the edited one waits.");
  assert.equal(byText("Edit me.")?.editing, true, "The queue shows the edit.");
  step("edit holds the queue", brief());
  const phoneEdit = { delivery: held, text: "Changed on the phone." };
  const savedOnPhone = {
    ...phoneEdit,
    pendingSave: {
      action: "save" as const,
      deliveryId: held.id,
      editId: "edit-1",
      text: phoneEdit.text,
      keepAttachmentIds: [],
      attachmentDraftIds: [],
    },
  };
  const phoneEnds = (edit: Parameters<typeof queueEditEnded>[0]) =>
    queueEditEnded(edit, host.agents.listQueue(agent.id));
  assert.equal(phoneEnds(phoneEdit), false, "The phone keeps the edit of a queued message.");
  assert.equal(queueEditEnded(phoneEdit, undefined), false, "The phone keeps the edit until the queue is loaded.");

  assert.equal(moveClock(QUEUE_EDIT_HOLD_MS / 2), 0, "No wake runs before the time.");
  await waitFor("the queue to settle", settled);
  assert.equal(status("Edit me."), "queued", "The edit still holds its message within the time.");
  assert.equal(moveClock(QUEUE_EDIT_HOLD_MS / 2 + 1_000), 1, "The wake of the hold runs at its time.");
  await waitFor("the held message to complete", () => status("Edit me.") === "completed");
  await waitFor("the next message to complete", () => status("After me.") === "completed");
  assert.equal(byText("Edit me.")?.editing, false, "The edit ended when the message started.");
  assert.ok(
    turnTexts().some((text) => text.includes("Edit me.")),
    "The message ran with its original text.",
  );
  await assert.rejects(
    edit({
      action: "save",
      deliveryId: held.id,
      editId: "edit-1",
      text: "Too late.",
      keepAttachmentIds: [],
      attachmentDraftIds: [],
    }),
    "A Save after the time is refused.",
  );
  assert.ok(!turnTexts().some((text) => text.includes("Too late.")), "A refused Save never reaches the agent.");
  assert.equal(phoneEnds(phoneEdit), true, "The phone ends the edit of a delivered message.");
  assert.equal(phoneEnds(savedOnPhone), false, "The phone keeps a Save that has no answer.");
  assert.equal(unsentEditText(phoneEdit, host.agents.listQueue(agent.id)), phoneEdit.text, "Changed text stays.");
  assert.equal(unsentEditText({ ...phoneEdit, text: held.text }, undefined), null, "Unchanged text is not kept.");
  const changedElsewhere = { ...held, text: "Changed on another device." };
  assert.equal(
    unsentEditText({ ...phoneEdit, text: held.text }, { agentId: agent.id, deliveries: [changedElsewhere] }),
    null,
    "Unchanged text is not kept when another device changed the message.",
  );
  assert.equal(
    unsentEditText(phoneEdit, { agentId: agent.id, deliveries: [{ ...held, text: phoneEdit.text }] }),
    null,
    "Saved text is not kept.",
  );
  step("time ends the hold", brief());

  await send("SLOW-0 turn.");
  await waitFor("the turn before the delete", () => status("SLOW-0 turn.") === "running");
  await send("Delete me.");
  const deleted = await waitFor("the message to delete", () => byText("Delete me."));
  await edit({ action: "begin", deliveryId: deleted.id, editId: "edit-0" });
  await runCauseEffect(host.agents.cancelQueuedMessage(agent.id, deleted.id));
  assert.equal(phoneEnds({ ...phoneEdit, delivery: deleted }), true, "The phone ends the edit of a deleted message.");
  assert.equal(phoneEnds({ ...savedOnPhone, delivery: deleted }), true, "A delete also ends a Save with no answer.");
  writeFileSync(join(root, "release-0"), "");
  await waitFor("the queue to settle after the delete", settled);
  step("a delete ends the phone's edit", brief());

  await send("SLOW-2 turn.");
  await waitFor("the second slow turn", () => status("SLOW-2 turn.") === "running");
  await send("Restart save.");
  await send("Restart lost.");
  const saved = await waitFor("the first queued message", () => byText("Restart save."));
  const lost = await waitFor("the second queued message", () => byText("Restart lost."));
  await edit({ action: "begin", deliveryId: saved.id, editId: "edit-2" });
  await edit({ action: "begin", deliveryId: lost.id, editId: "edit-3" });
  holdWakes.length = 0;
  await runCauseEffect(host.agents.stop());
  host.database.close();
  writeFileSync(join(root, "release-2"), "");
  step("host stopped with two edits", { saved: saved.id, lost: lost.id });

  host = open();
  await runCauseEffect(host.agents.initialize());
  await waitFor("the startup wakes", () => holdWakes.length > 0);
  await waitFor("the queue to settle after the restart", () => status("SLOW-2 turn.") !== "running" && settled());
  assert.equal(status("Restart save."), "queued", "An edit from before the restart holds its message again.");
  assert.equal(byText("Restart save.")?.editing, true, "The queue shows the edit after the restart.");
  step("restart keeps the edits", brief());

  await edit({ action: "begin", deliveryId: saved.id, editId: "edit-2" });
  await edit({
    action: "save",
    deliveryId: saved.id,
    editId: "edit-2",
    text: "Restart save, edited.",
    keepAttachmentIds: [],
    attachmentDraftIds: [],
  });
  await waitFor("the saved message to complete", () => status("Restart save, edited.") === "completed");
  assert.ok(
    turnTexts().some((text) => text.includes("Restart save, edited.")),
    "The Save after the restart ran.",
  );
  await waitFor("the queue to settle", settled);
  assert.equal(status("Restart lost."), "queued", "The second edit still holds its message.");
  step("save after the restart", brief());

  assert.ok(moveClock(QUEUE_EDIT_HOLD_MS + 1_000) >= 1, "The startup wake runs at its time.");
  await waitFor("the lost edit's message to complete", () => status("Restart lost.") === "completed");
  assert.equal(byText("Restart lost.")?.editing, false, "The lost edit ended.");
  step("time ends the hold after a restart", brief());

  const worker = await runCauseEffect(
    host.agents.createAgent({
      name: "Channel worker",
      description: "Works on the channel request.",
      avatarSeed: "queue-edit-channel",
      avatarHue: null,
      initialMessage: "Hello.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  const channel = await runCauseEffect(
    host.agents.channels.command(
      {
        type: "save",
        operationId: "queue-edit-channel",
        channelId: "queue-edit-channel",
        draft: {
          name: "Repair room",
          title: "",
          instructions: "",
          members: [{ agentId: worker.id }],
          leadAgentId: worker.id,
        },
      },
      { id: "local", name: "You" },
    ),
  );
  await runCauseEffect(
    host.agents.channels.handoff({
      operationId: "queue-edit-handoff",
      channelId: channel.id,
      senderAgentId: agent.id,
      text: "SLOW-3 repair.",
      recipientAgentIds: [worker.id],
      sourcePaths: [],
    }),
  );
  const requests = () => host.agents.listQueue(agent.id).channelRequests ?? [];
  await waitFor("the channel request to run", () => requests().some((request) => request.state === "working"));
  assert.deepEqual(
    requests().map(({ channelName, agentIds, taskId }) => ({ channelName, agentIds, taskId })),
    [{ channelName: "Repair room", agentIds: [worker.id], taskId: null }],
    "The sender's queue shows the open channel request.",
  );
  await send("SLOW-4 turn.");
  await waitFor("the fourth slow turn", () => status("SLOW-4 turn.") === "running");
  await send("Edit with a request.");
  const pending = await waitFor("the message to edit", () => byText("Edit with a request."));
  const began = await edit({ action: "begin", deliveryId: pending.id, editId: "edit-4" });
  const ended = await edit({ action: "cancel", deliveryId: pending.id, editId: "edit-4" });
  assert.deepEqual(began.channelRequests, requests(), "The answer to a started edit keeps the channel request.");
  assert.deepEqual(ended.channelRequests, requests(), "The answer to an ended edit keeps the channel request.");
  writeFileSync(join(root, "release-4"), "");
  writeFileSync(join(root, "release-3"), "");
  await waitFor("the channel request to end", () => requests().length === 0);
  step("a queue edit keeps the open channel request", { began: began.channelRequests, ended: ended.channelRequests });

  const [lead, helper, teammate, chat, second] = await Promise.all(
    ["Lead", "Helper", "Teammate", "Chat", "Second"].map((name) =>
      runCauseEffect(
        host.agents.createAgent({
          name: `Slot ${name}`,
          description: "Waits for a turn slot.",
          avatarSeed: `slot-${name.toLowerCase()}`,
          avatarHue: null,
          initialMessage: "Hello.",
          provider: "claude",
          model: CLAUDE_MODEL,
        }),
      ),
    ),
  );
  assert.ok(lead && helper && teammate && chat && second);
  const everyQueue = () =>
    [lead, helper, teammate, chat, second].flatMap(({ id }) => host.agents.listQueue(id).deliveries);
  const everyoneIdle = () =>
    !everyQueue().some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
  await waitFor("the first turns to end", everyoneIdle);
  const makeChannel = (id: string, members: Array<{ id: string }>) =>
    runCauseEffect(
      host.agents.channels.command(
        {
          type: "save",
          operationId: id,
          channelId: id,
          draft: {
            name: id,
            title: "",
            instructions: "",
            members: members.map((member) => ({ agentId: member.id })),
            leadAgentId: members[0]?.id ?? null,
          },
        },
        { id: "local", name: "You" },
      ),
    );
  const askInChannel = (
    channelId: string,
    recipientAgentId: string,
    text: string,
    replyToMessageId: string | null = null,
  ) =>
    runCauseEffect(
      host.agents.channels.command(
        {
          type: "send",
          operationId: `ask-${text}`,
          channelId,
          text,
          recipientAgentId,
          replyToMessageId,
          attachmentDraftIds: [],
        },
        { id: "local", name: "You" },
      ),
    );
  const work = await makeChannel("slot-work", [lead, helper, second]);
  const other = await makeChannel("slot-other", [helper]);
  const handed = await makeChannel("slot-handed", [chat]);
  await runCauseEffect(
    host.agents.channels.command(
      { type: "set-parallel-limit", operationId: "slot-parallel", channelId: work.id, limit: 3 },
      { id: "local", name: "You" },
    ),
  );
  turnLimit = 1;
  await askInChannel(work.id, lead.id, "SLOW-5 lead work.");
  const leadTurn = await waitFor(
    "the lead to work",
    () => host.agents.channels.store.assignments(work.id).find((item) => item.agentId === lead.id)?.turnId,
  );
  const fromTeammate = (text: string) =>
    runCauseEffect(
      host.mailbox.enqueue({ sender: { kind: "agent", agentId: lead.id }, recipientAgentIds: [teammate.id], text }),
    );
  const waitsInQueue = (count: number) =>
    waitFor(
      `${count} waiting messages`,
      () => [helper, teammate, chat, second].flatMap(({ id }) => host.mailbox.queuedDeliveryIds(id)).length === count,
    );
  await fromTeammate("ORDER-teammate-old.");
  await waitsInQueue(1);
  const request = host.agents.channels.store.tasks(work.id)[0]?.requestMessageId;
  assert.ok(request);
  const assign = (recipientAgentId: string, task: string) =>
    runCauseEffect(
      host.agents.channels.tool(work.id, lead.id, leadTurn, task, "channel_assign", {
        recipientAgentId,
        task,
        expectedResult: "One word.",
        sourceMessageIds: [request],
      }),
    );
  await assign(helper.id, "ORDER-assigned.");
  await waitsInQueue(2);
  await assign(second.id, "ORDER-continued-by-person.");
  await waitsInQueue(3);
  await runCauseEffect(
    host.agents.channels.handoff({
      operationId: "slot-handoff",
      channelId: handed.id,
      senderAgentId: lead.id,
      text: "ORDER-handoff.",
      recipientAgentIds: [chat.id],
      sourcePaths: [],
    }),
  );
  await waitsInQueue(4);
  const assigned = host.agents.channels
    .page(work.id)
    .messages.find((item) => item.message.text.includes("ORDER-continued-by-person."));
  assert.ok(assigned);
  await askInChannel(work.id, second.id, "Also check the end.", assigned.id);
  await waitFor("the person's request on the subtask", () => {
    const { store } = host.agents.channels;
    const task = store.tasks(work.id).find((item) => item.ownerAgentId === second.id);
    return task && store.message(work.id, task.requestMessageId)?.message.text === "Also check the end.";
  });
  await waitsInQueue(4);
  await askInChannel(other.id, helper.id, "ORDER-person-channel.");
  await waitsInQueue(5);
  await runCauseEffect(host.agents.sendMessage({ agentId: chat.id, text: "ORDER-person-chat." }));
  host.agents.turnLimitsChanged();
  await waitsInQueue(6);
  const turnsBefore = turnTexts().length;
  writeFileSync(join(root, "release-5"), "");
  const started = () => [
    ...new Set(
      turnTexts()
        .slice(turnsBefore)
        .flatMap((text) => text.match(/ORDER-[a-z-]+/u)?.[0] ?? []),
    ),
  ];
  await waitFor("all waiting work to start", () => started().length === 6);
  const order = started();
  step("one free turn slot", order);
  assert.deepEqual(
    order,
    [
      "ORDER-continued-by-person",
      "ORDER-person-channel",
      "ORDER-person-chat",
      "ORDER-teammate-old",
      "ORDER-assigned",
      "ORDER-handoff",
    ],
    "People go first, then the oldest work, also when an agent gave the work in a channel.",
  );

  await waitFor("all work to end", idle);
  turnLimit = 8;
  const picturePath = (index: number) => join(root, `statement-${index}.png`);
  for (let index = 1; index <= 51; index++) writeFileSync(picturePath(index), `picture ${index}`);
  const drafts = async (from: number, through: number) =>
    (
      await runCauseEffect(
        host.agents.prepareAttachments(
          Array.from({ length: through - from + 1 }, (_, index) => picturePath(from + index)),
        ),
      )
    ).map(({ id }) => id);
  const sendFiles = (text: string, attachmentDraftIds: string[]) =>
    runCauseEffect(host.agents.sendMessage({ agentId: agent.id, text, attachmentDraftIds }));
  await send("SLOW-6 turn.");
  await waitFor("the sixth slow turn", () => status("SLOW-6 turn.") === "running");
  await sendFiles("Fifty files.", await drafts(1, 50));
  await assert.rejects(drafts(1, 51), "One selection of 51 files is refused.");
  await assert.rejects(
    sendFiles("Too many files.", [...(await drafts(1, 50)), ...(await drafts(51, 51))]),
    "A message with 51 files is refused.",
  );
  const fifty = await waitFor("the queued message with 50 files", () => byText("Fifty files."));
  assert.equal(fifty.attachments.length, 50, "The message keeps its 50 files.");
  const olderSave = {
    action: "save" as const,
    deliveryId: fifty.id,
    editId: "edit-older",
    text: "Fifty files, edited.",
    keepAttachmentIds: fifty.attachments.slice(1, 10).map(({ id }) => id),
    attachmentDraftIds: [],
  };
  const olderEdit = (input: Parameters<typeof host.agents.editQueuedMessage>[1]) =>
    runCauseEffect(host.agents.editQueuedMessage(agent.id, input, undefined, 10));
  await olderEdit({ action: "begin", deliveryId: fifty.id, editId: "edit-older" });
  await olderEdit(olderSave);
  const kept = () => byText("Fifty files, edited.")?.attachments.map(({ id }) => id);
  const expected = fifty.attachments.slice(1).map(({ id }) => id);
  assert.deepEqual(kept(), expected, "An edit from an older app removes one shown file and keeps the 40 hidden files.");
  await olderEdit(olderSave);
  assert.deepEqual(kept(), expected, "The same Save again changes nothing.");
  await edit({ action: "begin", deliveryId: fifty.id, editId: "edit-current" });
  await edit({ ...olderSave, editId: "edit-current", text: "Twelve files.", keepAttachmentIds: expected.slice(0, 12) });
  assert.equal(byText("Twelve files.")?.attachments.length, 12, "A current app removes any file.");
  writeFileSync(join(root, "release-6"), "");
  await waitFor("the message with 12 pictures to complete", () => status("Twelve files.") === "completed");
  const pictureTurn = turnTexts().find((text) => text.includes("Twelve files.")) ?? "";
  const twelve = byText("Twelve files.");
  const delivery = twelve && host.mailbox.getDelivery(twelve.id);
  assert.ok(delivery, "The delivery with 12 pictures is stored.");
  const input = deliveryPromptInput(delivery, {
    agentNames: new Map(),
    snapshot: { agentId: agent.id, threadId: null, activeTurnId: null, revision: 0, messages: [] },
    routineRun: null,
    provider: "codex",
  });
  const directPictures = input.filter((item) => item.type === "localImage").length;
  const linkedPictures = input.filter((item) => item.type === "mention").length;
  assert.deepEqual([directPictures, linkedPictures], [10, 2], "Two of the 12 pictures go to the model as paths.");
  assert.equal(pictureTurn.match(/- statement-\d+\.png: /gu)?.length, 12, "The prompt lists the path of each picture.");
  assert.ok(pictureTurn.includes("at most 10 pictures directly"), "The prompt says how to see the other pictures.");
  step("50 files, an edit from an older app and 10 direct pictures", {
    kept: expected.length,
    directPictures,
    linkedPictures,
  });

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  step("failed", { turns: turnTexts().map((text) => text.slice(0, 120)) });
  process.exitCode = 1;
} finally {
  await runCauseEffect(host.agents.stop()).catch(() => {});
  host.database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
