import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentEvent, ConversationMessage, ConversationSnapshot } from "@openbot/contracts/ipc";
import { CONVERSATION_CACHE_BYTES_LIMIT, ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import { AgentStore } from "../src/backend/agent-store";
import { AgentThreadStore } from "../src/backend/agent-threads/agent-thread-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";

const OUT = resolve(import.meta.dirname, "../.openbot-build/conversation-cache-miss-write-e2e");
const SEEDED_MESSAGES = 150;
const IDLE_LATER_MS = 24 * 60 * 60 * 1000;

type CaseName =
  | "provider-read"
  | "idle-eviction"
  | "other-thread"
  | "execution-idle-eviction"
  | "active-turn-delta-trim"
  | "transaction-single-clone";

interface CaseReport {
  name: CaseName;
  heldMessages: number;
  writtenMessageIds: string[];
  storedEditedText: string | null;
  storedAddedText: string | null;
  passed: boolean;
  error?: string;
}

const report: { cases: CaseReport[]; passed: boolean } = { cases: [], passed: false };

function answer(index: number): ConversationMessage {
  return {
    id: `answer-${index}`,
    turnId: `turn-${index}`,
    author: "assistant",
    text: `Answer ${index}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, index)).toISOString(),
    status: "completed",
  };
}

async function runCase(name: CaseName, result: CaseReport): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "openbot-cache-miss-write-"));
  const database = new OpenBotDatabase(join(root, "state"));
  const store = new AgentStore(join(root, "state"), join(root, "home"), database);
  const emitted: AgentEvent[] = [];
  const conversation = new ConversationRuntime(
    store,
    (event) => {
      emitted.push(event);
    },
    () => store.list(),
  );
  try {
    await runCauseEffect(store.initialize());
    const writes: string[][] = [];
    const persistConversationChanges = database.persistConversationChanges.bind(database);
    database.persistConversationChanges = (input) => {
      writes.push(input.changedMessages.map((message) => message.id));
      return persistConversationChanges(input);
    };
    const agent = await runCauseEffect(
      store.createAgent({ name: "Writer", description: "Answers", avatarSeed: "cache-miss", avatarHue: null }),
    );
    if (name === "active-turn-delta-trim") {
      const threadId = store.ensureThreadIdNow(agent.id);
      const chunk = "z".repeat(120_000);
      const messages: ConversationMessage[] = Array.from({ length: 50 }, (_, index) => ({
        ...answer(index),
        text: chunk,
      }));
      const activeMessage: ConversationMessage = {
        id: "active-stream",
        turnId: "live-turn",
        author: "assistant",
        text: "initial",
        createdAt: new Date(Date.UTC(2026, 0, 1, 1, 0, 0)).toISOString(),
        status: "streaming",
      };
      messages.push(activeMessage);
      conversation.emitConversation(
        { agentId: agent.id, threadId, activeTurnId: "live-turn", revision: 0, messages },
        "e2e.active-seed",
        {},
      );
      const live = conversation.ensureSnapshot(agent.id, threadId);
      const streaming = live.messages.find((message) => message.id === activeMessage.id);
      assert.ok(streaming);
      const beforeCount = live.messages.length;
      streaming.text += "d".repeat(CONVERSATION_CACHE_BYTES_LIMIT / 2);
      conversation.ensureSnapshot(agent.id, threadId);
      assert.ok(live.messages.length < beforeCount, "completed messages are trimmed while streaming mutates text");
      assert.ok(
        live.messages.some((message) => message.id === activeMessage.id),
        "the active streaming message stays retained",
      );
      streaming.status = "completed";
      live.activeTurnId = null;
      conversation.emitConversation(live, "turn.completed", {});
      const storedCount = database.connection
        .prepare("SELECT message_id FROM projection_thread_messages WHERE thread_id = ?")
        .all(threadId).length;
      assert.equal(storedCount, 51, "trimmed completed messages stay persisted in SQLite");
      result.heldMessages = live.messages.length;
      result.passed = true;
      return;
    }
    if (name === "transaction-single-clone") {
      const threadId = store.ensureThreadIdNow(agent.id);
      const activeMessage: ConversationMessage = {
        id: "tx-streaming",
        turnId: "tx-live-turn",
        author: "assistant",
        text: "streaming text",
        createdAt: new Date(Date.UTC(2026, 0, 1, 1, 0, 0)).toISOString(),
        status: "streaming",
      };
      conversation.emitConversation(
        {
          agentId: agent.id,
          threadId,
          activeTurnId: "tx-live-turn",
          revision: 0,
          messages: [answer(0), answer(1), activeMessage],
        },
        "e2e.tx-seed",
        {},
      );
      emitted.length = 0;
      let cloneCalls = 0;
      const originalStructuredClone = globalThis.structuredClone;
      globalThis.structuredClone = function countingStructuredClone<T>(
        value: T,
        options?: StructuredSerializeOptions,
      ): T {
        cloneCalls += 1;
        return originalStructuredClone(value, options);
      };
      try {
        conversation.withConversationTransaction(agent.id, ({ threadId: txThreadId, snapshot }) => {
          const notice: ConversationMessage = {
            id: "tx-notice",
            author: "system",
            source: "system",
            text: "Notice",
            createdAt: new Date(Date.UTC(2026, 0, 1, 2, 0, 0)).toISOString(),
            status: "completed",
          };
          snapshot.messages.push(notice);
          snapshot.revision = database.appendConversationMessage({
            agentId: agent.id,
            threadId: txThreadId,
            activeTurnId: snapshot.activeTurnId,
            message: notice,
            eventType: "e2e.tx-notice",
            detail: {},
          });
          return { result: null, snapshot };
        });
      } finally {
        globalThis.structuredClone = originalStructuredClone;
      }
      assert.equal(cloneCalls, 1, "an unmodified mutable message is cloned once across transaction and publish");
      const publishedEvent = emitted.findLast((event) => event.type === "conversation");
      assert.ok(publishedEvent?.type === "conversation");
      const liveStreaming = conversation.loadedSnapshot(agent.id)?.messages.find((m) => m.id === activeMessage.id);
      const emittedStreaming = publishedEvent.snapshot.messages.find((m) => m.id === activeMessage.id);
      assert.ok(liveStreaming && emittedStreaming);
      assert.notEqual(liveStreaming, emittedStreaming, "emitted payload does not alias live mutable message");
      liveStreaming.text = "mutated later";
      assert.equal(emittedStreaming.text, "streaming text", "later live mutation does not leak into emitted snapshot");
      result.heldMessages = publishedEvent.snapshot.messages.length;
      result.passed = true;
      return;
    }
    if (name === "execution-idle-eviction") {
      const threads = new AgentThreadStore(database);
      const execThreadId = threads.create({
        agentId: agent.id,
        title: "Side thread",
        titleSource: "auto",
        origin: "user",
      }).threadId;
      const archivedThreadId = threads.create({
        agentId: agent.id,
        title: "Archived side thread",
        titleSource: "auto",
        origin: "user",
      }).threadId;
      const deletedThreadId = threads.create({
        agentId: agent.id,
        title: "Deleted side thread",
        titleSource: "auto",
        origin: "user",
      }).threadId;
      conversation.registerTaskThread(agent.id, execThreadId);
      conversation.registerTaskThread(agent.id, archivedThreadId);
      conversation.registerTaskThread(agent.id, deletedThreadId);
      const seededExec: ConversationSnapshot = {
        agentId: agent.id,
        threadId: execThreadId,
        activeTurnId: null,
        revision: 0,
        messages: Array.from({ length: SEEDED_MESSAGES }, (_, index) => answer(index)),
      };
      conversation.emitConversation(seededExec, "e2e.seeded", {});
      conversation.emitConversation(
        { agentId: agent.id, threadId: archivedThreadId, activeTurnId: null, revision: 0, messages: [answer(0)] },
        "e2e.seeded",
        {},
      );
      conversation.emitConversation(
        { agentId: agent.id, threadId: deletedThreadId, activeTurnId: null, revision: 0, messages: [answer(0)] },
        "e2e.seeded",
        {},
      );
      database.connection
        .prepare("UPDATE projection_agent_threads SET archived_at = ? WHERE thread_id = ?")
        .run(new Date().toISOString(), archivedThreadId);
      database.connection.prepare("DELETE FROM projection_agent_threads WHERE thread_id = ?").run(deletedThreadId);
      database.connection.prepare("DELETE FROM projection_threads WHERE thread_id = ?").run(deletedThreadId);
      assert.ok(conversation.loadedExecutionSnapshot(execThreadId), "execution snapshot is loaded before eviction");
      conversation.evictIdleSnapshots(Date.now() + IDLE_LATER_MS);
      assert.equal(conversation.loadedExecutionSnapshot(execThreadId), undefined, "idle execution snapshot is evicted");
      assert.equal(conversation.isExecutionThread(execThreadId), true, "open execution thread stays registered");
      assert.equal(conversation.isTaskThread(execThreadId), true, "open task thread stays registered");
      assert.equal(
        conversation.isExecutionThread(archivedThreadId),
        true,
        "archived execution thread stays registered",
      );
      assert.equal(conversation.isTaskThread(archivedThreadId), true, "archived task registration stays intact");
      assert.equal(conversation.isExecutionThread(deletedThreadId), false, "deleted idle stub is pruned");
      assert.equal(conversation.isTaskThread(deletedThreadId), false, "deleted task registration is pruned");
      const reloaded = conversation.ensureSnapshot(agent.id, execThreadId);
      assert.ok(reloaded.messages.length > 0, "execution snapshot re-hydrates from SQLite");
      const edited = reloaded.messages.at(-1);
      assert.ok(edited);
      edited.text = `Edited after ${name}`;
      const added = { ...answer(SEEDED_MESSAGES), text: `Added after ${name}` };
      reloaded.messages.push(added);
      result.heldMessages = reloaded.messages.length;
      const first = writes.length;
      conversation.emitConversation(reloaded);
      result.writtenMessageIds = writes.slice(first).flat();
      const stored = database.connection
        .prepare("SELECT message_id, message_json FROM projection_thread_messages WHERE thread_id = ?")
        .all(execThreadId)
        .map((row) => ({ id: String(row.message_id), message: JSON.parse(String(row.message_json)) }));
      const storedText = (id: string): string | null => stored.find((row) => row.id === id)?.message.text ?? null;
      result.storedEditedText = storedText(edited.id);
      result.storedAddedText = storedText(added.id);
      assert.deepEqual(
        [...result.writtenMessageIds].sort(),
        [edited.id, added.id].sort(),
        "only the edited and the added message are written",
      );
      assert.equal(result.storedEditedText, edited.text, "the edit is stored");
      assert.equal(result.storedAddedText, added.text, "the added message is stored");
      assert.equal(stored.length, SEEDED_MESSAGES + 1, "no stored message is lost");
      result.passed = true;
      return;
    }
    const threadId = store.ensureThreadIdNow(agent.id);
    const seeded: ConversationSnapshot = {
      agentId: agent.id,
      threadId,
      activeTurnId: null,
      revision: 0,
      messages: Array.from({ length: SEEDED_MESSAGES }, (_, index) => answer(index)),
    };
    conversation.emitConversation(seeded, "e2e.seeded", {});

    const held = conversation.ensureSnapshot(agent.id, threadId);
    if (name === "provider-read") conversation.setSnapshot(agent.id, structuredClone(held));
    else if (name === "idle-eviction") conversation.evictIdleSnapshots(Date.now() + IDLE_LATER_MS);
    else conversation.ensureSnapshot(agent.id, `${threadId}-other`);

    const edited = held.messages.at(-1);
    assert.ok(edited);
    edited.text = `Edited after ${name}`;
    const added = { ...answer(SEEDED_MESSAGES), text: `Added after ${name}` };
    held.messages.push(added);
    result.heldMessages = held.messages.length;
    const first = writes.length;
    conversation.emitConversation(held);
    result.writtenMessageIds = writes.slice(first).flat();

    const stored = database.connection
      .prepare("SELECT message_id, message_json FROM projection_thread_messages WHERE thread_id = ?")
      .all(threadId)
      .map((row) => ({ id: String(row.message_id), message: JSON.parse(String(row.message_json)) }));
    const storedText = (id: string): string | null => stored.find((row) => row.id === id)?.message.text ?? null;
    result.storedEditedText = storedText(edited.id);
    result.storedAddedText = storedText(added.id);

    assert.deepEqual(
      [...result.writtenMessageIds].sort(),
      [edited.id, added.id].sort(),
      "only the edited and the added message are written",
    );
    assert.equal(result.storedEditedText, edited.text, "the edit is stored");
    assert.equal(result.storedAddedText, added.text, "the added message is stored");
    assert.equal(stored.length, SEEDED_MESSAGES + 1, "no stored message is lost");
    result.passed = true;
  } finally {
    conversation.dispose();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
}

for (const name of [
  "provider-read",
  "idle-eviction",
  "other-thread",
  "execution-idle-eviction",
  "active-turn-delta-trim",
  "transaction-single-clone",
] as const) {
  const result: CaseReport = {
    name,
    heldMessages: 0,
    writtenMessageIds: [],
    storedEditedText: null,
    storedAddedText: null,
    passed: false,
  };
  report.cases.push(result);
  try {
    await runCase(name, result);
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
  }
}
report.passed = report.cases.every((result) => result.passed);
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
for (const result of report.cases)
  process.stdout.write(
    `${result.passed ? "PASS" : "FAIL"} ${result.name}: wrote ${result.writtenMessageIds.length} of ${result.heldMessages}${result.error ? ` (${result.error})` : ""}\n`,
  );
process.stdout.write(`passed: ${report.passed}, report: ${join(OUT, "report.json")}\n`);
if (!report.passed) process.exit(1);
