import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentEvent, ConversationMessage, ConversationSnapshot } from "@openbot/contracts/ipc";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import { DeltaBuffer } from "../src/backend/agent/delta-buffer";
import { ReplyMask } from "../src/backend/agent/reply-mask";
import { AgentStore } from "../src/backend/agent-store";
import { drainCommitDurations, withTransaction } from "../src/backend/database/sqlite-transaction";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { modelTextMask } from "../src/backend/mcp-redaction";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { flushMainLog, startMainLog, startProviderLog } from "../src/main/provider-log";
import { appendRemoteDiagnosticLog } from "../src/main/remote-diagnostics";

const NAME = "streaming-disk-writes-e2e";
const OUT = resolve(import.meta.dirname, `../.openbot-build/${NAME}`);
const OLDER_MESSAGES = 200;
const STREAM_MS = 10_000;
const CHUNK_EVERY_MS = 20;
const CHUNK = "The agent writes the next part of a long answer. ";
const CLIENT_CHECK_EVERY_CHUNKS = 37;
const CLIENT_CHECK_MS = 4_000;
const CRASH_CHILD_FLAG = "--crash-child";
const CRASH_CHILD_STREAMING = "streaming for a while";
const MAX_LOST_BYTES = 5_000;
const CRASH_AFTER_FIRST_SAVE_MS = 6_000;
const print = (line: string) => process.stdout.write(`${line}\n`);

type Delta = Extract<AgentEvent, { type: "conversation-delta" }>;

interface Stack {
  database: OpenBotDatabase;
  conversation: ConversationRuntime;
  deltas: DeltaBuffer;
  events: AgentEvent[];
  agentId: string;
  threadId: string;
}

const bunFfi = process.platform === "darwin" && typeof Bun !== "undefined" ? await import("bun:ffi") : null;

function processBytesWritten(): number | null {
  if (process.platform === "linux") {
    const line = readFileSync("/proc/self/io", "utf8")
      .split("\n")
      .find((entry) => entry.startsWith("write_bytes:"));
    return line ? Number(line.split(":")[1]) : null;
  }
  if (!bunFfi) return null;
  const { dlopen, FFIType, ptr } = bunFfi;
  const library = dlopen("/usr/lib/libSystem.B.dylib", {
    proc_pid_rusage: { args: [FFIType.i32, FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
  });
  const usage = new BigUint64Array(40);
  const status = library.symbols.proc_pid_rusage(process.pid, 2, ptr(usage));
  library.close();
  return status === 0 ? Number(usage[19]) : null;
}

function olderMessage(index: number): ConversationMessage {
  const author = index % 2 === 0 ? "user" : "assistant";
  return {
    id: `older-${index}`,
    turnId: `older-turn-${Math.floor(index / 2)}`,
    author,
    source: author,
    text: `Older message ${index}. ${"The team checked the plan and the next steps. ".repeat(4)}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    status: "completed",
  };
}

async function openStack(root: string, onEvent?: (event: AgentEvent) => void): Promise<Stack> {
  const state = join(root, "state");
  const database = new OpenBotDatabase(state);
  const store = new AgentStore(state, join(root, "home"), database);
  const events: AgentEvent[] = [];
  const record = (event: AgentEvent) => {
    events.push(event);
    onEvent?.(event);
  };
  const conversation = new ConversationRuntime(store, record, () => store.list());
  await runCauseEffect(store.initialize());
  const existing = store.list()[0];
  const agent =
    existing ??
    (await runCauseEffect(
      store.createAgent({ name: "Writer", description: "Writes long answers", avatarSeed: "disk", avatarHue: null }),
    ));
  const threadId = store.ensureThreadIdNow(agent.id);
  const deltas = new DeltaBuffer({ conversation, database, hooks: { emit: record } });
  return { database, conversation, deltas, events, agentId: agent.id, threadId };
}

function closeStack(stack: Stack): void {
  stack.conversation.dispose();
  stack.database.close();
}

function seedOlderMessages(stack: Stack): void {
  const snapshot: ConversationSnapshot = {
    agentId: stack.agentId,
    threadId: stack.threadId,
    activeTurnId: null,
    revision: 0,
    messages: Array.from({ length: OLDER_MESSAGES }, (_, index) => olderMessage(index)),
  };
  stack.conversation.emitConversation(snapshot, "e2e.seeded", {});
}

function startReply(stack: Stack, turnId: string): ConversationMessage {
  const snapshot = stack.conversation.ensureSnapshot(stack.agentId, stack.threadId);
  const message: ConversationMessage = {
    id: `reply-${turnId}`,
    turnId,
    author: "assistant",
    source: "assistant",
    text: "",
    createdAt: new Date().toISOString(),
    status: "streaming",
  };
  snapshot.activeTurnId = turnId;
  snapshot.messages.push(message);
  stack.conversation.emitConversation(snapshot, "item.started", { turnId, itemId: message.id });
  return message;
}

function streamChunk(stack: Stack, message: ConversationMessage, text: string, fullText = message.text + text): void {
  message.text = fullText;
  stack.deltas.buffer({
    agentId: stack.agentId,
    externalThreadId: stack.threadId,
    publicThreadId: stack.threadId,
    turnId: message.turnId ?? "",
    messageId: message.id,
    text,
    createdAt: message.createdAt,
  });
}

function deltasOf(stack: Stack, messageId: string): Delta[] {
  return stack.events.filter(
    (event): event is Delta => event.type === "conversation-delta" && event.messageId === messageId,
  );
}

function storedText(stack: Stack, messageId: string): string | null {
  const page = stack.database.readConversationPage(stack.agentId, stack.threadId, { type: "latest" }, 5);
  return page.messages.find((message) => message.id === messageId)?.text ?? null;
}

function clientViewAfterPageRead(stack: Stack, messageId: string): { text: string; pageRevision: number } {
  stack.deltas.saveAgent(stack.agentId);
  const page = stack.database.readConversationPage(stack.agentId, stack.threadId, { type: "latest" }, 5);
  const fromPage = page.messages.find((message) => message.id === messageId)?.text ?? "";
  const later = deltasOf(stack, messageId)
    .filter((delta) => delta.revision > page.revision)
    .map((delta) => delta.delta)
    .join("");
  return { text: fromPage + later, pageRevision: page.revision };
}

const waitFor = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function streamFor(
  stack: Stack,
  message: ConversationMessage,
  durationMs: number,
  onChunk?: (index: number) => void,
) {
  const started = performance.now();
  let index = 0;
  while (performance.now() - started < durationMs) {
    streamChunk(stack, message, `${CHUNK}${index} `);
    onChunk?.(index);
    index += 1;
    await waitFor(CHUNK_EVERY_MS);
  }
  return index;
}

function replyKey(stack: Stack, message: ConversationMessage): string {
  return `${stack.threadId}:${message.turnId}:${message.id}`;
}

function revisionsIncrease(deltas: readonly Delta[]): boolean {
  return deltas.every((delta, index) => index === 0 || delta.revision > (deltas[index - 1]?.revision ?? 0));
}

async function measureReplyHeap() {
  const collect = typeof Bun === "undefined" ? global.gc : () => Bun.gc(true);
  assert.ok(collect, "Run the heap check with node --expose-gc.");
  const root = await mkdtemp(join(tmpdir(), "openbot-streaming-heap-"));
  const stack = await openStack(root);
  try {
    const owner = { agentId: stack.agentId, threadId: stack.threadId, turnId: "heap-turn" };
    const message = startReply(stack, owner.turnId);
    const mask = new ReplyMask(() => modelTextMask([]));
    const chunk = "example ".repeat(8);
    const chunks = 2_000;
    collect();
    const before = process.memoryUsage().heapUsed;
    for (let index = 0; index < chunks; index += 1) {
      const next = mask.appendDelta(owner, message.id, message.text, chunk);
      assert.equal(next.rewritten, false);
      streamChunk(stack, message, next.delta, next.text);
    }
    collect();
    const retainedBytes = process.memoryUsage().heapUsed - before;
    const expected = chunk.repeat(chunks);
    assert.equal(mask.finish(message.id)?.text, expected);
    stack.deltas.flush(replyKey(stack, message));
    const deltas = deltasOf(stack, message.id);
    assert.equal(deltas.map((event) => event.delta).join(""), expected);
    assert.equal(storedText(stack, message.id), expected);
    assert.ok(retainedBytes < 16 * 1024 ** 2, "The stream retained earlier copies of the reply.");
    return { chunks, replyBytes: Buffer.byteLength(expected), liveDeltas: deltas.length, retainedBytes };
  } finally {
    stack.deltas.dispose();
    closeStack(stack);
    await rm(root, { recursive: true, force: true });
  }
}

async function measureLongReply() {
  const root = await mkdtemp(join(tmpdir(), "openbot-streaming-writes-"));
  const stack = await openStack(root);
  try {
    seedOlderMessages(stack);
    const message = startReply(stack, "long-turn");
    stack.database.connection.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    drainCommitDurations();
    const bytesBefore = processBytesWritten();
    const started = performance.now();
    const chunks = await streamFor(stack, message, STREAM_MS);
    const streamMs = performance.now() - started;
    const bytesAfterStream = processBytesWritten();
    const streamCommits = drainCommitDurations().length;
    const storedBeforeEnd = storedText(stack, message.id) ?? "";
    stack.deltas.flush(replyKey(stack, message));
    const storedAtEnd = storedText(stack, message.id);
    const deltas = deltasOf(stack, message.id);
    const seconds = streamMs / 1000;
    const bytes = bytesBefore !== null && bytesAfterStream !== null ? bytesAfterStream - bytesBefore : null;
    const result = {
      streamMs: Math.round(streamMs),
      chunks,
      replyBytes: Buffer.byteLength(message.text, "utf8"),
      liveDeltas: deltas.length,
      liveDeltasPerSecond: Math.round((deltas.length / seconds) * 10) / 10,
      databaseCommits: streamCommits,
      databaseCommitsPerSecond: Math.round((streamCommits / seconds) * 10) / 10,
      processBytesWritten: bytes,
      processBytesWrittenPerSecond: bytes === null ? null : Math.round(bytes / seconds),
      unsavedBytesBeforeEnd: Buffer.byteLength(message.text, "utf8") - Buffer.byteLength(storedBeforeEnd, "utf8"),
      revisionsIncrease: revisionsIncrease(deltas),
      liveTextComplete: deltas.map((delta) => delta.delta).join("") === message.text,
      storedAtEndComplete: storedAtEnd === message.text,
    };
    assert.ok(result.liveTextComplete, "The live deltas do not give the full reply text.");
    assert.ok(result.revisionsIncrease, "The live delta revisions do not increase.");
    assert.ok(result.storedAtEndComplete, "The end of the stream did not save the full reply.");
    return result;
  } finally {
    stack.deltas.dispose();
    closeStack(stack);
    await rm(root, { recursive: true, force: true });
  }
}

async function pageReadsDuringStream() {
  const root = await mkdtemp(join(tmpdir(), "openbot-streaming-reads-"));
  const stack = await openStack(root);
  try {
    seedOlderMessages(stack);
    const message = startReply(stack, "read-turn");
    const checks: Array<{ chunk: number; pageRevision: number; matches: boolean }> = [];
    await streamFor(stack, message, CLIENT_CHECK_MS, (index) => {
      if (index % CLIENT_CHECK_EVERY_CHUNKS !== CLIENT_CHECK_EVERY_CHUNKS - 1) return;
      const view = clientViewAfterPageRead(stack, message.id);
      const emitted = deltasOf(stack, message.id)
        .map((delta) => delta.delta)
        .join("");
      checks.push({ chunk: index, pageRevision: view.pageRevision, matches: view.text === emitted });
    });
    stack.deltas.flush(replyKey(stack, message));
    const deltas = deltasOf(stack, message.id);
    const result = {
      clientChecks: checks.length,
      clientChecksMatching: checks.filter((check) => check.matches).length,
      revisionsIncrease: revisionsIncrease(deltas),
      liveTextComplete: deltas.map((delta) => delta.delta).join("") === message.text,
    };
    assert.ok(result.clientChecks > 0, "No page read ran during the stream.");
    assert.equal(
      result.clientChecksMatching,
      result.clientChecks,
      "A page read with later deltas lost or doubled text.",
    );
    assert.ok(result.revisionsIncrease, "The live delta revisions do not increase.");
    assert.ok(result.liveTextComplete, "The live deltas do not give the full reply text.");
    return result;
  } finally {
    stack.deltas.dispose();
    closeStack(stack);
    await rm(root, { recursive: true, force: true });
  }
}

async function quitDuringStream() {
  const root = await mkdtemp(join(tmpdir(), "openbot-streaming-quit-"));
  const stack = await openStack(root);
  try {
    const message = startReply(stack, "quit-turn");
    await streamFor(stack, message, 1_500);
    streamChunk(stack, message, "Last words before the app quits.");
    stack.deltas.dispose();
    const stored = storedText(stack, message.id);
    const result = { replyBytes: Buffer.byteLength(message.text, "utf8"), savedAtQuit: stored === message.text };
    assert.ok(result.savedAtQuit, "Quit during a stream did not save the full reply.");
    return result;
  } finally {
    closeStack(stack);
    await rm(root, { recursive: true, force: true });
  }
}

const seenFile = (root: string) => join(root, "seen.log");

async function crashChild(root: string): Promise<void> {
  let seenBytes = 0;
  const stack = await openStack(root, (event) => {
    if (event.type !== "conversation-delta") return;
    seenBytes += Buffer.byteLength(event.delta, "utf8");
    appendFileSync(seenFile(root), `${event.revision} ${seenBytes}\n`);
  });
  seedOlderMessages(stack);
  const message = startReply(stack, "crash-turn");
  await streamFor(stack, message, CRASH_AFTER_FIRST_SAVE_MS);
  print(CRASH_CHILD_STREAMING);
  await streamFor(stack, message, 60_000);
}

function lastSeen(root: string): { revision: number; bytes: number } {
  const lines = readFileSync(seenFile(root), "utf8").split("\n");
  lines.pop();
  const [revision, bytes] = (lines.at(-1) ?? "0 0").split(" ").map(Number);
  return { revision: revision ?? 0, bytes: bytes ?? 0 };
}

async function crashDuringStream() {
  const root = await mkdtemp(join(tmpdir(), "openbot-streaming-crash-"));
  const child = spawn(process.execPath, [...process.execArgv, resolve(process.argv[1] ?? ""), CRASH_CHILD_FLAG, root], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = new Promise<NodeJS.Signals | null>((done) => child.once("exit", (_code, signal) => done(signal)));
  await new Promise<void>((done, fail) => {
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.includes(CRASH_CHILD_STREAMING)) done();
    });
    child.once("exit", () => fail(new Error("The crash child stopped before it streamed.")));
  });
  child.kill("SIGKILL");
  const signal = await exited;
  const seen = lastSeen(root);
  const stack = await openStack(root);
  try {
    const recovered = storedText(stack, "reply-crash-turn") ?? "";
    const snapshot = stack.conversation.ensureSnapshot(stack.agentId, stack.threadId);
    snapshot.messages.push({ ...olderMessage(OLDER_MESSAGES), id: "after-restart" });
    stack.conversation.emitConversation(snapshot, "e2e.after-restart", {});
    const revisionAfterRestart = stack.database.readConversationRevision(stack.agentId, stack.threadId);
    const savedBytes = Buffer.byteLength(recovered, "utf8");
    const result = {
      killedBy: signal,
      seenBytes: seen.bytes,
      savedBytes,
      lostBytes: seen.bytes - savedBytes,
      maxSeenRevision: seen.revision,
      revisionAfterRestart,
      revisionMovesForward: revisionAfterRestart > seen.revision,
    };
    assert.equal(signal, "SIGKILL", "The crash child did not stop by SIGKILL.");
    assert.ok(result.revisionMovesForward, "After a crash, a new save has a revision that clients already saw.");
    assert.ok(savedBytes > 0, "After a crash, the host has no saved text of the reply.");
    assert.ok(result.lostBytes <= MAX_LOST_BYTES, `A crash lost ${result.lostBytes} bytes of the reply.`);
    return result;
  } finally {
    stack.deltas.dispose();
    closeStack(stack);
    await rm(root, { recursive: true, force: true });
  }
}

async function publishAndSearchDeferral() {
  const root = await mkdtemp(join(tmpdir(), "openbot-streaming-deferral-"));
  const stack = await openStack(root);
  try {
    const message = startReply(stack, "deferral-turn");
    const snapshot = stack.conversation.ensureSnapshot(stack.agentId, stack.threadId);
    await waitFor(400);
    const mapWhileStreaming = Number(
      stack.database.connection
        .prepare("SELECT COUNT(*) AS n FROM thread_message_search_map WHERE thread_id = ? AND message_id = ?")
        .get(stack.threadId, message.id)?.n ?? 0,
    );
    assert.equal(mapWhileStreaming, 0, "The search indexer wrote a map row while the reply was still streaming.");

    drainCommitDurations();
    for (let index = 0; index < 20; index += 1) {
      streamChunk(stack, message, `chunk-${index} `);
      stack.conversation.publishConversation(snapshot);
    }
    const publishCommits = drainCommitDurations().length;
    assert.ok(publishCommits <= 2, `Publishing while streaming caused ${publishCommits} database commits.`);

    let latestStreamRevision = snapshot.revision;
    for (let index = 0; index < 10; index += 1) {
      message.text += `flush-${index} `;
      latestStreamRevision = stack.database.persistStreamingMessage({
        snapshot,
        messageId: message.id,
        eventType: "response.delta-flushed",
        detail: { turnId: "deferral-turn" },
        timestampsNormalized: true,
      });
    }
    const streamedEvents = Number(
      stack.database.connection
        .prepare(
          `SELECT COUNT(*) AS n FROM orchestration_events
           WHERE aggregate_type = 'thread' AND aggregate_id = ? AND event_type = 'response.delta-flushed'`,
        )
        .get(stack.threadId)?.n ?? 0,
    );
    assert.equal(streamedEvents, 1, "Streaming flushes kept more than one event row.");

    const rebuiltMidStream = stack.database.rebuildThreadProjection(stack.threadId);
    assert.equal(
      rebuiltMidStream.revision,
      latestStreamRevision,
      "Rebuilding the thread projection regressed last_event_sequence after in-place streaming updates.",
    );
    assert.equal(
      rebuiltMidStream.messages.find((item) => item.id === message.id)?.text,
      message.text,
      "Rebuilding the thread projection lost mid-stream text.",
    );

    const sibling: ConversationMessage = {
      id: "reply-deferral-sibling",
      turnId: "deferral-turn",
      author: "assistant",
      source: "assistant",
      text: "sibling streaming text",
      createdAt: new Date(Date.now() + 1_000).toISOString(),
      status: "streaming",
    };
    snapshot.messages.push(sibling);
    const siblingRevision = stack.database.persistStreamingMessage({
      snapshot,
      messageId: sibling.id,
      eventType: "response.delta-flushed",
      detail: { turnId: "deferral-turn" },
      timestampsNormalized: true,
    });
    const rebuiltWithSibling = stack.database.rebuildThreadProjection(stack.threadId);
    assert.equal(
      rebuiltWithSibling.revision,
      siblingRevision,
      "Rebuilding the thread projection after persisting the sibling regressed last_event_sequence.",
    );
    const primaryLastSeqAfterRebuild = Number(
      stack.database.connection
        .prepare("SELECT last_event_sequence FROM projection_thread_messages WHERE thread_id = ? AND message_id = ?")
        .get(stack.threadId, message.id)?.last_event_sequence ?? 0,
    );
    assert.equal(
      primaryLastSeqAfterRebuild,
      siblingRevision,
      "Rebuild should align every message row's last_event_sequence to the sibling revision so lookback supersedes the older primary event.",
    );

    const reopenStack = await openStack(root);
    try {
      const reopenedSnapshot = reopenStack.conversation.ensureSnapshot(reopenStack.agentId, reopenStack.threadId);
      const reopenedPrimary = reopenedSnapshot.messages.find((item) => item.id === message.id);
      assert.ok(reopenedPrimary, "Primary streaming message missing after reopen.");
      reopenedPrimary.text += "post-restart-chunk ";
      const postRestartRevision = reopenStack.database.persistStreamingMessage({
        snapshot: reopenedSnapshot,
        messageId: reopenedPrimary.id,
        eventType: "response.delta-flushed",
        detail: { turnId: "deferral-turn" },
        timestampsNormalized: true,
      });
      assert.ok(postRestartRevision > siblingRevision, "Post-restart streaming revision did not move forward.");
      const eventsAfterRestart = Number(
        reopenStack.database.connection
          .prepare(
            `SELECT COUNT(*) AS n FROM orchestration_events
             WHERE aggregate_type = 'thread' AND aggregate_id = ? AND event_type = 'response.delta-flushed'`,
          )
          .get(reopenStack.threadId)?.n ?? 0,
      );
      assert.equal(
        eventsAfterRestart,
        2,
        "Post-restart supersede did not clean up the interleaved primary streaming event.",
      );
      const rebuiltAfterRestart = reopenStack.database.rebuildThreadProjection(reopenStack.threadId);
      assert.equal(
        rebuiltAfterRestart.revision,
        postRestartRevision,
        "Rebuild after restart did not preserve the monotonic post-restart revision.",
      );
      assert.equal(
        rebuiltAfterRestart.messages.find((item) => item.id === message.id)?.text,
        reopenedPrimary.text,
        "Rebuild after restart lost interleaved primary text.",
      );

      reopenedPrimary.text += "rolled-back-batch ";
      assert.throws(() => {
        withTransaction(reopenStack.database.connection, () => {
          const batchResults = reopenStack.database.persistStreamingMessages([
            {
              snapshot: reopenedSnapshot,
              messageId: reopenedPrimary.id,
              eventType: "response.delta-flushed",
              detail: { turnId: "deferral-turn" },
              timestampsNormalized: true,
            },
          ]);
          assert.ok(batchResults[0] && "revision" in batchResults[0]);
          throw new Error("forced batch rollback");
        });
      }, /forced batch rollback/u);

      const unknownAgentResults = reopenStack.database.persistStreamingMessages([
        {
          snapshot: { ...reopenedSnapshot, agentId: "missing-agent-id" },
          messageId: reopenedPrimary.id,
          eventType: "response.delta-flushed",
          detail: { turnId: "deferral-turn" },
          timestampsNormalized: true,
        },
        {
          snapshot: reopenedSnapshot,
          messageId: reopenedPrimary.id,
          eventType: "response.delta-flushed",
          detail: { turnId: "deferral-turn" },
          timestampsNormalized: true,
        },
      ]);
      assert.ok(unknownAgentResults[0] && "error" in unknownAgentResults[0]);
      assert.ok(unknownAgentResults[1] && "revision" in unknownAgentResults[1]);
      const revisionAfterBatch = unknownAgentResults[1].revision;
      assert.ok(revisionAfterBatch > postRestartRevision, "Revision after savepoint rollback did not move forward.");

      const insertedNote: ConversationMessage = {
        id: "after-rollback-note",
        turnId: "deferral-turn",
        author: "assistant",
        source: "assistant",
        text: "inserted after rolled-back batch",
        createdAt: new Date(Date.now() + 2_000).toISOString(),
        status: "completed",
      };
      const insertRevision = reopenStack.database.persistConversationChanges({
        agentId: reopenStack.agentId,
        threadId: reopenStack.threadId,
        activeTurnId: "deferral-turn",
        changedMessages: [insertedNote],
        eventType: "item.completed",
      });
      assert.ok(insertRevision > revisionAfterBatch, "Insert revision after rollback did not move forward.");

      reopenedPrimary.text += "after-rollback-in-place-1 ";
      const inPlaceAfterRollback1 = reopenStack.database.persistStreamingMessage({
        snapshot: reopenedSnapshot,
        messageId: reopenedPrimary.id,
        eventType: "response.delta-flushed",
        detail: { turnId: "deferral-turn" },
        timestampsNormalized: true,
      });
      reopenedPrimary.text += "after-rollback-in-place-2 ";
      const inPlaceAfterRollback2 = reopenStack.database.persistStreamingMessage({
        snapshot: reopenedSnapshot,
        messageId: reopenedPrimary.id,
        eventType: "response.delta-flushed",
        detail: { turnId: "deferral-turn" },
        timestampsNormalized: true,
      });
      assert.ok(
        inPlaceAfterRollback1 > insertRevision && inPlaceAfterRollback2 > inPlaceAfterRollback1,
        "In-place streaming updates after rollback did not stay strictly monotonic.",
      );
      message.text = reopenedPrimary.text;
    } finally {
      reopenStack.deltas.dispose();
      closeStack(reopenStack);
    }

    message.text += "quasar-completed-marker";
    message.status = "completed";
    stack.deltas.flush(replyKey(stack, message));
    stack.database.persistConversationChanges({
      agentId: stack.agentId,
      threadId: stack.threadId,
      activeTurnId: null,
      changedMessages: [message],
      eventType: "item.completed",
    });
    await stack.database.messageSearchIndexed();
    const hits = stack.database.connection
      .prepare("SELECT rowid FROM thread_message_search WHERE text MATCH ?")
      .all('"quasar"').length;
    const pending = Number(
      stack.database.connection.prepare("SELECT COUNT(*) AS n FROM thread_message_search_pending").get()?.n ?? 0,
    );
    assert.equal(hits, 1, "The completed reply was not indexed for search.");
    assert.equal(pending, 1, "Only the still-streaming sibling should remain deferred in the search queue.");
    return { mapWhileStreaming, publishCommits, streamedEvents, hitsAfterComplete: hits };
  } finally {
    stack.deltas.dispose();
    closeStack(stack);
    await rm(root, { recursive: true, force: true });
  }
}

async function diagnosticLogBatchingAndRotation() {
  const root = await mkdtemp(join(tmpdir(), "openbot-log-batch-"));
  const stopProvider = startProviderLog(root);
  startMainLog(root);
  try {
    const providerLogger = createOpenBotLogger("provider-turn");
    const mainLogger = createOpenBotLogger("main");
    for (let index = 0; index < 25; index += 1) {
      providerLogger.info(`provider line ${index} api_key=sk-live-0123456789abcdef`);
      mainLogger.info(`main line ${index} token=secret_token_987654`);
    }
    await Effect.runPromise(appendRemoteDiagnosticLog(join(root, "providers"), "providers", ""));
    await Effect.runPromise(flushMainLog());
    const providerText = await readFile(join(root, "providers", "providers.log"), "utf8");
    const mainText = await readFile(join(root, "main", "main.log"), "utf8");
    assert.equal(providerText.trim().split("\n").length, 25);
    assert.equal(mainText.trim().split("\n").length, 25);
    assert.ok(!providerText.includes("0123456789abcdef"), "Provider log leaked a secret.");
    assert.ok(!mainText.includes("secret_token_987654"), "Main log leaked a secret.");

    const rotateDir = join(root, "rotate");
    const bigChunk = `${"r".repeat(600_000)}\n`;
    await Effect.runPromise(appendRemoteDiagnosticLog(rotateDir, "rot", bigChunk));
    await Effect.runPromise(appendRemoteDiagnosticLog(rotateDir, "rot", bigChunk));
    await Effect.runPromise(appendRemoteDiagnosticLog(rotateDir, "rot", "after-rotation\n"));
    const rotated = await stat(join(rotateDir, "rot.log.1"));
    const current = await readFile(join(rotateDir, "rot.log"), "utf8");
    assert.ok(rotated.size >= 1_024 * 1_024, "The rotated log file did not reach the rotation threshold.");
    assert.equal(current, "after-rotation\n");
    return { providerLines: 25, mainLines: 25, rotatedBytes: rotated.size };
  } finally {
    stopProvider();
    await Effect.runPromise(flushMainLog());
    await rm(root, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const replyHeap = await measureReplyHeap();
  if (process.argv.includes("--heap-only")) {
    const report = JSON.stringify(replyHeap, null, 2);
    writeFileSync(join(OUT, "heap.json"), `${report}\n`);
    print(report);
    return;
  }
  const longReply = await measureLongReply();
  const pageReads = await pageReadsDuringStream();
  const quit = await quitDuringStream();
  const crash = await crashDuringStream();
  const deferral = await publishAndSearchDeferral();
  const logBatching = await diagnosticLogBatchingAndRotation();
  const report = {
    name: NAME,
    createdAt: new Date().toISOString(),
    platform: process.platform,
    olderMessages: OLDER_MESSAGES,
    chunkEveryMs: CHUNK_EVERY_MS,
    replyHeap,
    longReply,
    pageReads,
    quit,
    crash,
    deferral,
    logBatching,
  };
  const reportPath = join(OUT, "report.json");
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  print(JSON.stringify(report, null, 2));
  print(`Report: ${reportPath}`);
}

const crashChildRoot = process.argv[2] === CRASH_CHILD_FLAG ? process.argv[3] : undefined;
if (crashChildRoot) await crashChild(crashChildRoot);
else await main();
