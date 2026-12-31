import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, truncateSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { redactPostText } from "@openbot/logging";
import { Effect } from "effect";
import { AgentStore } from "../src/backend/agent-store";
import { claudeHistoryReader, claudeTaskTurnId, claudeWakeTurnId } from "../src/backend/claude-history";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { DeliveryContext } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import type { ProviderHistoryFragment } from "../src/backend/provider-history";
import { importProviderHistory } from "../src/backend/provider-history-import";
import { CLAUDE_COPIED_NOTICE } from "./provider-fakes/claude-task-notice";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-history-resume-e2e");
const TURNS = 200;
const SESSION = "11111111-2222-4333-8444-555555555555";
const PROJECT = "-tmp-resume-project";

interface Start {
  label: string;
  sentTurns: number;
  chatMessages: number;
  ms: number;
}

const report: { turns: number; starts: Start[]; savedIndexCases: string[]; passed: boolean; error?: string } = {
  turns: TURNS,
  starts: [],
  savedIndexCases: [],
  passed: false,
};

interface TranscriptRecord {
  type: "user" | "assistant" | "system" | "attachment";
  uuid: string;
  message?: { role: "user" | "assistant"; content: unknown; [field: string]: unknown };
  [field: string]: unknown;
}

let parent: string | null = null;
let clock = Date.parse("2026-11-01T08:00:00.000Z");

function transcriptLine(record: TranscriptRecord): string {
  clock += 1000;
  const line = JSON.stringify({
    parentUuid: parent,
    isSidechain: false,
    sessionId: SESSION,
    cwd: "/tmp/resume-project",
    timestamp: new Date(clock).toISOString(),
    ...record,
  });
  if (record.isSidechain !== true) parent = record.uuid;
  return line;
}

function turns(prefix: string, count: number): string {
  const lines: string[] = [];
  const push = (record: TranscriptRecord) => lines.push(transcriptLine(record));
  for (let index = 0; index < count; index += 1) {
    const turn = `${prefix}${index}`;
    push({ type: "user", uuid: `u-${turn}`, message: { role: "user", content: `Prompt ${turn}` } });
    for (let tool = 0; tool < 3; tool += 1) {
      const id = `toolu_${turn}_${tool}`;
      push({
        type: "assistant",
        uuid: `a-${turn}-${tool}`,
        message: {
          id: `msg_${turn}_${tool}`,
          type: "message",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [{ type: "tool_use", id, name: "Read", input: { file_path: `/tmp/resume-project/${tool}.ts` } }],
          stop_reason: "tool_use",
        },
      });
      push({
        type: "user",
        uuid: `r-${turn}-${tool}`,
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "file text" }] },
      });
    }
    push({
      type: "assistant",
      uuid: `a-${turn}-final`,
      message: {
        id: `msg_${turn}_final`,
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text: `Answer ${turn}` }],
        stop_reason: "end_turn",
      },
    });
  }
  return `${lines.join("\n")}\n`;
}

function testRunDelivery(recipientAgentId: string, id: string): DeliveryContext {
  const createdAt = new Date(clock).toISOString();
  return {
    delivery: {
      id,
      messageId: `${id}-message`,
      recipientAgentId,
      sender: { kind: "routine", routineId: "routine", runId: "run", routineName: "Check", scheduledFor: createdAt },
      text: "Check the build.",
      attachments: [],
      replyToMessageId: null,
      status: "completed",
      position: null,
      turnId: id,
      error: null,
      createdAt,
    },
    managedAttachments: [],
  };
}

async function run(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "openbot-claude-history-resume-"));
  const projectDirectory = join(root, "claude", "projects", PROJECT);
  mkdirSync(projectDirectory, { recursive: true });
  const transcript = join(projectDirectory, `${SESSION}.jsonl`);
  const database = new OpenBotDatabase(join(root, "state"));
  try {
    const agentStore = new AgentStore(join(root, "state"), join(root, "home"), database);
    await runCauseEffect(agentStore.initialize());
    const agent = await runCauseEffect(agentStore.getOrCreate("resume-agent", "Resume agent", "Resume agent"));
    const threadId = await runCauseEffect(agentStore.ensureThreadId(agent.id));
    const readHistory = claudeHistoryReader({
      configDirectory: join(root, "claude"),
      projectDirectoryName: PROJECT,
      indexDirectory: join(root, "index"),
    });
    const answers = () =>
      database
        .readConversation(agent.id, threadId)
        .messages.map((message) => message.text)
        .filter((text) => text.startsWith("Answer "));
    const start = async (label: string, routineThread = false): Promise<Start> => {
      const began = performance.now();
      const result = await Effect.runPromise(
        importProviderHistory({
          database,
          readHistory: (request, consume) =>
            readHistory(request, (fragment) => {
              if (fragment.complete) sent += 1;
              return consume(fragment);
            }),
          sessionId: "resume-session",
          provider: "claude",
          externalSessionId: SESSION,
          agentId: agent.id,
          publicThreadId: threadId,
          cwd: "/tmp/resume-project",
          findDelivery: (id) => (id.startsWith("marker-test-run") ? testRunDelivery(agent.id, id) : null),
          findMessageDelivery: () => null,
          redactModelText: redactPostText,
          quietRoutineDelivery: () => false,
          routineThread,
        }),
      );
      const entry = {
        label,
        sentTurns: sent,
        chatMessages: answers().length,
        ms: Math.round(performance.now() - began),
      };
      sent = 0;
      report.starts.push(entry);
      assert.ok(result.turns <= entry.sentTurns);
      return entry;
    };
    let sent = 0;

    writeFileSync(transcript, turns("t", TURNS));
    assert.equal((await start("first import")).sentTurns, TURNS);
    assert.equal(answers().length, TURNS);
    assert.equal((await start("unchanged, saves the turn list")).sentTurns, TURNS);
    const unchanged = await start("unchanged, resumes");
    assert.equal(unchanged.sentTurns, 1, "an unchanged transcript sends only the newest turn");
    assert.equal(unchanged.chatMessages, TURNS, "the chat keeps every answer");

    appendFileSync(transcript, turns("n", 5));
    const added = await start("five new turns");
    assert.equal(added.sentTurns, 6, "the newest earlier turn and the five new turns are sent");
    assert.ok(answers().includes("Answer n4"), "a turn made while OpenBot was closed imports");
    assert.equal(added.chatMessages, TURNS + 5);

    parent = `a-t${TURNS - 10}-final`;
    appendFileSync(transcript, turns("fork", 1));
    const fork = await start("rewind to an older turn");
    assert.ok(fork.sentTurns > 1, "a changed branch sends all of its turns");
    assert.ok(answers().includes("Answer fork0"), "the turn of the new branch imports");
    assert.equal(fork.chatMessages, TURNS + 6, "the chat keeps the answers of the earlier branch");

    parent = null;
    writeFileSync(transcript, turns("rewritten", 3));
    const rewritten = await start("rewritten transcript");
    assert.equal(rewritten.sentTurns, 3, "a rewritten transcript sends all of its turns");
    assert.ok(answers().includes("Answer rewritten2"), "the rewritten turns import");

    const header = "[SYSTEM NOTIFICATION - NOT USER INPUT]";
    const notice = "<task-notification><task-id>job</task-id><result>Done</result></task-notification>";
    const question = `${header} ${notice}\nWhat does this mean?`;
    const output = "Read the output file to retrieve the result: job.txt";
    const transcriptLink = "Full transcript available at: /tmp/tasks/job.output";
    const example = notice.replace("Done", "The log contains </task-notification> here.");
    const batch = `${header}\n${notice}\n${output}\n${header}\n${example}\n${output}`;
    const quotedCopy = `\`\`\`text\n${CLAUDE_COPIED_NOTICE}\n\`\`\``;
    const records = [
      { type: "system", subtype: "compact_boundary" },
      {
        type: "user",
        message: { content: "This session is being continued from a previous conversation that ran out of context." },
      },
      { type: "user", message: { content: `${header} ${notice}` } },
      { type: "assistant", message: { id: "wake", content: "The first task finished." } },
      { type: "user", origin: { kind: "task-notification", runId: "run" }, message: { content: notice } },
      { type: "assistant", message: { id: "task", content: "The second task finished." } },
      { type: "user", origin: { kind: "task-notification" }, message: { content: "Task completed." } },
      { type: "assistant", message: { id: "no-run", content: "The third task finished." } },
      { type: "user", message: { content: batch } },
      { type: "assistant", message: { id: "batch", content: "The batch finished." } },
      { type: "user", message: { content: `${notice}\n${transcriptLink}` } },
      { type: "assistant", message: { id: "transcript", content: "The agent finished." } },
      { type: "user", message: { content: question } },
      { type: "assistant", message: { id: "reply", content: "All tasks finished." } },
      { type: "user", message: { content: "Is the build ready?" } },
      {
        type: "assistant",
        message: { id: "mixed", content: `Still running.\n\n${CLAUDE_COPIED_NOTICE}\n\nThe build is ready.` },
      },
      { type: "assistant", message: { id: "copy", content: CLAUDE_COPIED_NOTICE } },
      { type: "user", message: { content: "Show me the note." } },
      { type: "assistant", message: { id: "quote", content: quotedCopy } },
    ];
    for (const [index, record] of records.entries()) {
      const uuid = `after-compact-${index}`;
      clock += 1000;
      const row = {
        ...record,
        uuid,
        parentUuid: parent,
        sessionId: SESSION,
        timestamp: new Date(clock).toISOString(),
      };
      appendFileSync(transcript, `${JSON.stringify(row)}\n`);
      parent = uuid;
    }
    for (const label of ["task notices after compaction", "resume after task notices"]) {
      await start(label);
      const messages = database.readConversation(agent.id, threadId).messages;
      const imported = messages.filter((row) => row.id.startsWith("after-compact-"));
      assert.deepEqual(
        imported.map((row) => row.text),
        [
          "The first task finished.",
          "The second task finished.",
          "The third task finished.",
          "The batch finished.",
          "The agent finished.",
          question,
          "All tasks finished.",
          "Is the build ready?",
          "Still running.\n\nThe build is ready.",
          "Show me the note.",
          quotedCopy,
        ],
      );
      assert.equal(imported.find((row) => row.text.startsWith("Still running."))?.itemType, "agentMessage");
      assert.equal(imported[0]?.turnId, claudeWakeTurnId(SESSION, "wake"));
      assert.equal(imported[1]?.turnId, claudeTaskTurnId(SESSION, "job", "run"));
      assert.equal(imported[2]?.turnId, claudeWakeTurnId(SESSION, "no-run"));
      assert.equal(imported[3]?.turnId, claudeWakeTurnId(SESSION, "batch"));
      assert.equal(imported[4]?.turnId, claudeWakeTurnId(SESSION, "transcript"));
    }

    const marker = "[[no-update]]";
    const answersTo = (id: string, content: unknown, ...replies: string[]) => {
      const lines = [transcriptLine({ type: "user", uuid: id, message: { role: "user", content } })];
      for (const [index, text] of replies.entries())
        lines.push(
          transcriptLine({
            type: "assistant",
            uuid: `${id}-answer-${index}`,
            message: {
              id: `${id}-${index}`,
              role: "assistant",
              content: [{ type: "text", text }],
              stop_reason: "end_turn",
            },
          }),
        );
      appendFileSync(transcript, `${lines.join("\n")}\n`);
    };
    answersTo("marker-user", "Thanks.", marker);
    answersTo("marker-wake", `${header} ${notice}`, marker);
    answersTo("marker-mention", "What does it mean?", `${marker} means that I have nothing to add.`);
    answersTo("marker-test-run", "Check the build.", marker);
    answersTo("marker-last", "Good night.", "Good night.");
    const thinkingOnly = "The user needs no reply.";
    appendFileSync(
      transcript,
      `${[
        transcriptLine({ type: "user", uuid: "silent-user", message: { role: "user", content: "Thank you." } }),
        transcriptLine({
          type: "assistant",
          uuid: "silent-answer",
          message: {
            id: "silent",
            role: "assistant",
            content: [{ type: "thinking", thinking: thinkingOnly }],
            stop_reason: "end_turn",
          },
        }),
      ].join("\n")}\n`,
    );
    answersTo("after-silent", "Good morning.", "Good morning.");
    for (const label of ["answers that are only the marker", "resume after the marker", "a routine's own thread"]) {
      const routineThread = label === "a routine's own thread";
      if (routineThread) answersTo("marker-test-run-thread", "Check the build.", marker);
      await start(label, routineThread);
      const shown = database
        .readConversation(agent.id, threadId)
        .messages.filter((row) => row.author === "assistant" && row.text.includes(marker))
        .map((row) => [row.id, row.text]);
      assert.deepEqual(
        shown,
        [
          ["marker-mention-answer-0", `${marker} means that I have nothing to add.`],
          ["marker-test-run-answer-0", marker],
        ],
        "only an answer that names the marker and a Test run in the main chat show it (#45267)",
      );
      const rows = database.readConversation(agent.id, threadId).messages;
      assert.ok(rows.some((row) => row.text === "Thank you."));
      assert.ok(
        rows.every((row) => row.text !== thinkingOnly),
        "the import does not add the thinking of a turn with no answer (#17446)",
      );
    }
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
}

async function checkSavedIndex(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "openbot-claude-history-index-"));
  const projectDirectory = join(root, "claude", "projects", PROJECT);
  mkdirSync(projectDirectory, { recursive: true });
  const transcript = join(projectDirectory, `${SESSION}.jsonl`);
  const savedIndex = join(root, "saved");
  const savedIndexFile = join(savedIndex, "openbot-claude-history", `${SESSION}.sqlite`);
  let freshIndexes = 0;
  const read = async (indexDirectory: string, items: "none" | "full", signal?: AbortSignal) => {
    const fragments: ProviderHistoryFragment[] = [];
    await Effect.runPromise(
      claudeHistoryReader({ configDirectory: join(root, "claude"), projectDirectoryName: PROJECT, indexDirectory })(
        { threadId: SESSION, items },
        (fragment) =>
          Effect.sync(() => {
            fragments.push(fragment);
            return true;
          }),
      ),
      signal ? { signal } : undefined,
    );
    return fragments;
  };
  const readFresh = (items: "none" | "full") => {
    freshIndexes += 1;
    return read(join(root, `fresh-${freshIndexes}`), items);
  };
  const matchesFreshIndex = async (label: string) => {
    for (const items of ["full", "none", "full"] as const) {
      assert.deepEqual(await read(savedIndex, items), await readFresh(items), `${label}: ${items}`);
    }
    const together = await Promise.all([read(savedIndex, "none"), read(savedIndex, "full"), read(savedIndex, "full")]);
    const full = await readFresh("full");
    assert.deepEqual(together, [await readFresh("none"), full, full], `${label}: reads at the same time`);
    assert.deepEqual(await read(savedIndex, "full"), full, `${label}: full read`);
    const before = readFileSync(savedIndexFile);
    assert.deepEqual(await read(savedIndex, "full"), full, `${label}: unchanged`);
    assert.ok(
      before.equals(readFileSync(savedIndexFile)),
      `${label}: an unchanged transcript does not write the index`,
    );
    report.savedIndexCases.push(label);
  };
  const editSavedIndex = (sql: string) => {
    const index = new DatabaseSync(savedIndexFile);
    try {
      index.exec(sql);
    } finally {
      index.close();
    }
  };
  try {
    parent = null;
    writeFileSync(transcript, turns("s", 20));
    await matchesFreshIndex("first read");

    appendFileSync(transcript, turns("added", 2));
    await matchesFreshIndex("appended turns");

    appendFileSync(
      transcript,
      `${transcriptLine({ type: "user", uuid: "u-open", message: { role: "user", content: "Prompt open" } })}\n`,
    );
    await matchesFreshIndex("turn that is not complete");

    const answer = transcriptLine({
      type: "assistant",
      uuid: "a-open",
      message: { role: "assistant", content: [{ type: "text", text: "Answer open" }], stop_reason: "end_turn" },
    });
    appendFileSync(transcript, answer.slice(0, 40));
    await matchesFreshIndex("line that is not complete");
    appendFileSync(transcript, `${answer.slice(40)}\n`);
    await matchesFreshIndex("completed line and turn");

    appendFileSync(
      transcript,
      `${transcriptLine({
        type: "assistant",
        uuid: "a-side",
        isSidechain: true,
        message: { role: "assistant", content: [{ type: "text", text: "Side answer" }], stop_reason: "end_turn" },
      })}\n`,
    );
    await matchesFreshIndex("sidechain");

    parent = "a-s10-final";
    appendFileSync(transcript, turns("branch", 1));
    await matchesFreshIndex("new branch");

    const kept = parent;
    parent = null;
    appendFileSync(
      transcript,
      `${transcriptLine({
        type: "system",
        uuid: "boundary",
        subtype: "compact_boundary",
        compactMetadata: { preservedMessages: { anchorUuid: "boundary", uuids: [kept] } },
      })}\n${turns("compacted", 2)}`,
    );
    await matchesFreshIndex("compaction");

    const quietTurn: TranscriptRecord[] = [
      { type: "user", uuid: "u-quiet", message: { role: "user", content: "Prompt quiet" } },
      {
        type: "assistant",
        uuid: "a-quiet",
        message: {
          role: "assistant",
          content: [{ type: "tool_use", id: "toolu_quiet", name: "mcp__openbot__routine_no_update", input: {} }],
          stop_reason: "tool_use",
        },
      },
      {
        type: "user",
        uuid: "r-quiet",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_quiet", content: "quiet" }] },
      },
      { type: "attachment", uuid: "note-quiet", attachment: { type: "hook_additional_context", content: ["Note."] } },
      { type: "attachment", uuid: "tokens-quiet", attachment: { type: "total_tokens_reminder" } },
    ];
    const compacted = (await readFresh("full")).map((fragment) => fragment.turnId);
    appendFileSync(transcript, quietTurn.map((record) => `${transcriptLine(record)}\n`).join(""));
    const afterQuietTurn = (await readFresh("full")).map((fragment) => fragment.turnId);
    assert.deepEqual(
      new Set(afterQuietTurn),
      new Set([...compacted, "u-quiet"]),
      "a quiet turn that ends on hook notes keeps the turns after a compaction",
    );
    await matchesFreshIndex("quiet turn that ends on hook notes");

    const metadataOnly = await readFresh("none");
    for (let steps = 0; steps < 60; steps += 3) {
      const controller = new AbortController();
      const stopped = read(savedIndex, steps % 2 ? "full" : "none", controller.signal).catch(() => undefined);
      for (let step = 0; step < steps; step += 1) await new Promise<void>((next) => setImmediate(next));
      controller.abort();
      await stopped;
      assert.deepEqual(await read(savedIndex, "none"), metadataOnly, `aborted after ${steps} steps`);
    }
    await matchesFreshIndex("aborted reads");

    editSavedIndex(
      "UPDATE history_meta SET value = value WHERE key = 'size'; DELETE FROM selected; UPDATE turn_metadata SET final_answer_uuid = NULL;",
    );
    await matchesFreshIndex("index that an older release wrote after this one");

    editSavedIndex("DROP TRIGGER derived_key_cleared; DELETE FROM history_meta WHERE key = 'derived_key';");
    await matchesFreshIndex("index of an older release");

    editSavedIndex(
      `CREATE TEMP TABLE saved_key AS SELECT value FROM history_meta WHERE key = 'derived_key';
       UPDATE turn_metadata SET final_answer_uuid = NULL;
       INSERT OR REPLACE INTO history_meta (key, value)
       SELECT 'derived_key', '[2' || substr(value, instr(value, ',')) FROM saved_key;`,
    );
    await matchesFreshIndex("final answers that v0.97.0 saved");

    const goodIndex = readFileSync(savedIndexFile);
    writeFileSync(savedIndexFile, Buffer.alloc(goodIndex.length));
    await matchesFreshIndex("index with no content after a power loss");

    writeFileSync(savedIndexFile, Buffer.from(goodIndex).fill(0, 4096, 4096 * 6));
    await matchesFreshIndex("index with empty pages after a power loss");

    writeFileSync(savedIndexFile, goodIndex.subarray(0, 8192));
    writeFileSync(`${savedIndexFile}-journal`, goodIndex.subarray(0, 4096));
    await matchesFreshIndex("cut index with a left journal");
    assert.deepEqual(readdirSync(join(savedIndex, "openbot-claude-history")), [`${SESSION}.sqlite`], "no file is left");

    truncateSync(transcript, Math.floor(readFileSync(transcript).length / 2));
    await matchesFreshIndex("truncated transcript");

    parent = null;
    writeFileSync(`${transcript}.new`, turns("replaced", 4));
    renameSync(`${transcript}.new`, transcript);
    await matchesFreshIndex("replaced transcript");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

try {
  await run();
  await checkSavedIndex();
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  for (const entry of report.starts) {
    process.stdout.write(
      `${entry.label}: ${entry.sentTurns} turns sent, ${entry.chatMessages} answers, ${entry.ms} ms\n`,
    );
  }
  process.stdout.write(`saved index equals a new index: ${report.savedIndexCases.join(", ")}\n`);
  process.stdout.write(report.passed ? "PASS\n" : `FAIL: ${report.error ?? "unknown"}\n`);
}
