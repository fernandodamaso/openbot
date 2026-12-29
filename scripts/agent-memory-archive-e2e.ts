import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGENT_PROVIDERS, type AgentEvent } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { redactText, registerSecretValue } from "@openbot/logging";
import { readJsonLines } from "./complete-lines";
import { type E2eCheck, makeRunCheck } from "./e2e-report";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-memory-archive-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-memory-archive-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
const controlPath = join(root, "control.json");
const holdEndPath = join(root, "hold-end");
const REVIEW_MARKER = "You keep the long-term memory of the agent";
const IDLE_MS = 1_000;
const LIMIT = 3;

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

interface FakeCall {
  tool: "remember" | "search_memories" | "list_memories" | "forget_memory";
  arguments: Record<string, string | number>;
}

const calls = (...items: FakeCall[]) => `<<CALLS${JSON.stringify(items)}CALLS>>`;

const FAKE_CODEX = fakeCodexProgram({
  logPath: fakeLog,
  setup: `
threads = process.pid * 1000;
turns = process.pid * 1000;
const fs = require("node:fs");
const callNext = (turn) => {
  const call = turn.calls.shift();
  if (!call && turn.hold && !fs.existsSync(${JSON.stringify(holdEndPath)})) return setTimeout(() => callNext(turn), 20);
  if (!call) return setTimeout(() => finish(turn.threadId, turn.turnId), 5);
  const id = "tool-" + turn.turnId + "-" + turn.calls.length;
  waiting.set(id, { turn, call });
  write({ id, method: "item/tool/call", params: { threadId: turn.threadId, turnId: turn.turnId, callId: "call-" + id, namespace: "openbot", tool: call.tool, arguments: call.arguments } });
};`,
  cases: `
    case "turn/start": {
      const text = inputText(message);
      const turnId = startTurn(message);
      if (text.includes(${JSON.stringify(REVIEW_MARKER)})) {
        const control = JSON.parse(fs.readFileSync(${JSON.stringify(controlPath)}, "utf8"));
        log({ method: "review", text });
        return setTimeout(() => finish(params.threadId, turnId, control.answer), 5);
      }
      const named = /<<CALLS([\\s\\S]*?)CALLS>>/.exec(text.split("--- current message ---").at(-1));
      return callNext({ threadId: params.threadId, turnId, calls: named ? JSON.parse(named[1]) : [], hold: text.includes("<<HOLD>>") });
    }`,
  onMessage: `
    if (!message.method && waiting.has(message.id)) {
      const { turn, call } = waiting.get(message.id);
      waiting.delete(message.id);
      log({ method: "toolResult", tool: call.tool, result: message.result });
      callNext(turn);
      continue;
    }`,
});

const report: {
  checks: E2eCheck[];
  passed: boolean;
  checkedAt?: string;
  error?: string;
} = { checks: [], passed: false };

interface LoggedEntry {
  method: string;
  tool?: string;
  result?: { success?: boolean; contentItems?: { text?: string }[] };
}

const logged = (method: string) => readJsonLines<LoggedEntry>(fakeLog).filter((entry) => entry.method === method);

function lastToolResult(tool: string): { success: boolean; body: string } {
  const entry = logged("toolResult")
    .filter((item) => item.tool === tool)
    .at(-1);
  return { success: entry?.result?.success === true, body: entry?.result?.contentItems?.[0]?.text ?? "" };
}

function control(answer: unknown) {
  writeFileSync(controlPath, JSON.stringify({ answer: JSON.stringify(answer) }));
}

const check = makeRunCheck(report.checks);

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
control({ operations: [] });
let reviewInterval = 0;
const events: AgentEvent[] = [];

function open() {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const service = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    memoryReviewIdleMs: IDLE_MS,
    memoryReviewInterval: () => reviewInterval,
    agentMemoryLimit: () => LIMIT,
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  });
  service.on("event", (event) => events.push(event));
  return { database, mailbox, service };
}
let { database, mailbox, service } = open();

const ended = (status: string | undefined) =>
  status === "completed" || status === "failed" || status === "interrupted" || status === "cancelled";

async function send(agentId: string, text: string) {
  const receipt = await runCauseEffect(service.sendMessage({ agentId, text, attachmentDraftIds: [] }));
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, "The message has a delivery.");
  const status = await waitFor(`"${text.slice(0, 40)}" to end`, () => {
    const value = mailbox.getDelivery(deliveryId)?.delivery.status;
    return ended(value) ? value : null;
  });
  assert.equal(status, "completed", "The turn completes.");
}

const remember = (text: string) => calls({ tool: "remember", arguments: { text } });
const correct = (memoryId: string, text: string, ...after: FakeCall[]) =>
  calls({ tool: "remember", arguments: { memoryId, text } }, ...after);
const listAll = () => calls({ tool: "list_memories", arguments: {} });
const forget = (memoryId: string) => calls({ tool: "forget_memory", arguments: { memoryId } });
const search = (query: string) => calls({ tool: "search_memories", arguments: { query } });

function active(agentId: string): string[] {
  return service
    .listMemories(agentId)
    .map((memory) => memory.text)
    .sort();
}

function archived(agentId: string): string[] {
  return service
    .listArchivedMemories(agentId)
    .map((memory) => memory.text)
    .sort();
}

function idOf(agentId: string, text: string): string {
  const memory = [...service.listMemories(agentId), ...service.listArchivedMemories(agentId)].find(
    (entry) => entry.text === text,
  );
  assert.ok(memory, `"${text}" exists.`);
  return memory.id;
}

async function readsWithNoSelection(agentId: string, text: string) {
  const memoryId = idOf(agentId, text);
  const saved = active(agentId);
  await send(agentId, `List them. ${listAll()}`);
  const listed = lastToolResult("list_memories");
  assert.ok(listed.success, "The list does not fail.");
  const memories: { id: string; text: string; inclusion: string }[] = JSON.parse(listed.body).memories;
  assert.deepEqual(memories.map((memory) => memory.text).sort(), saved, "The list has every memory.");
  assert.equal(memories.find((memory) => memory.id === memoryId)?.inclusion, "searchable");
  await send(agentId, `Find it. ${search(text.split(" ")[0] ?? "")}`);
  assert.ok(lastToolResult("search_memories").body.includes(text), "The search finds the memory.");
  return memoryId;
}

function chooseEveryChat(agentId: string, memoryId: string) {
  const find = () => service.getMemorySelection(agentId).selections.find((entry) => entry.memoryId === memoryId);
  const before = find();
  assert.ok(before, "Settings has a choice for the memory.");
  service.setMemoryInclusion({
    agentId,
    changes: [{ memoryId, inclusion: "essential", expectedRevision: before.revision }],
  });
  assert.equal(find()?.inclusion, "essential", "The user's choice is saved.");
  assert.equal(find()?.userControlled, true);
  assert.equal(
    rowCount("SELECT COUNT(*) AS count FROM agent_memory_selections NOT INDEXED WHERE memory_id = ?", memoryId),
    1,
    "The memory has one selection row.",
  );
}

function damageSelectionIndex(memoryId: string) {
  const file = join(userData, "openbot.db");
  const connection = new DatabaseSync(file);
  const root = connection
    .prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'sqlite_autoindex_agent_memory_selections_1'")
    .get()?.rootpage;
  const pageSize = connection.prepare("PRAGMA page_size").get()?.page_size;
  connection.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  connection.close();
  const bytes = readFileSync(file);
  const start = (Number(root) - 1) * Number(pageSize);
  const entry = bytes.subarray(start, start + Number(pageSize)).indexOf(memoryId);
  assert.ok(entry >= 0, "The index has an entry for the memory.");
  const last = start + entry + memoryId.length - 1;
  bytes[last] = bytes[last] === 0x30 ? 0x31 : 0x30;
  writeFileSync(file, bytes);
}

const selectionIntegrity = () =>
  database.connection.prepare("PRAGMA integrity_check(agent_memory_selections)").get()?.integrity_check;

async function reopenWithDamage(memoryId: string) {
  await runCauseEffect(service.stop());
  database.close();
  damageSelectionIndex(memoryId);
  ({ database, mailbox, service } = open());
  await runCauseEffect(service.initialize());
  const damage = selectionIntegrity();
  assert.ok(String(damage).includes("missing from index sqlite_autoindex_agent_memory_selections_1"));
  return damage;
}

function rowCount(sql: string, ...values: string[]): number {
  const row = database.connection.prepare(sql).get(...values);
  return Number(row?.count ?? 0);
}

const ALPHA = "Alpha project uses Rust.";
const BRAVO = "Bravo team meets on Mondays.";
const CHARLIE = "Charlie server runs Debian.";
const DELTA = "Delta release ships in March.";
const ECHO = "Echo office is in Lisbon.";
const FOXTROT = "Foxtrot plan ended in November.";
const GOLF = "Golf club opens at nine.";
const HOTEL = "Hotel booking is under Miso.";
const INDIA = "India branch opened in Pune.";
const JULIET = "Juliet runs the design review.";
const KILO = "Kilo parser is written in Zig.";

try {
  await runCauseEffect(service.initialize());
  const agent = await runCauseEffect(
    service.createAgent({
      name: "Archivist",
      description: "Checks the memory archive.",
      avatarSeed: "archivist",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitFor("the first turn", () =>
    service.listQueue(agent.id).deliveries.every((delivery) => ended(delivery.status)),
  );
  const agentId = agent.id;

  await check("the agent fills its memory up to the limit with no archive", async () => {
    await send(agentId, `Remember these. ${remember(ALPHA)}`);
    await send(agentId, `And this. ${remember(BRAVO)}`);
    await send(agentId, `And this. ${remember(CHARLIE)}`);
    assert.deepEqual(active(agentId), [ALPHA, BRAVO, CHARLIE].sort());
    assert.deepEqual(archived(agentId), []);
    return { active: active(agentId) };
  });

  await check("a new memory at the limit moves the least recently used memory to the archive", async () => {
    await send(agentId, `New fact. ${remember(DELTA)}`);
    const result = lastToolResult("remember");
    assert.ok(result.success, "The remember call succeeds at the limit.");
    assert.ok(result.body.includes("archive"), "The tool result tells the agent about the archive.");
    assert.deepEqual(active(agentId), [BRAVO, CHARLIE, DELTA].sort());
    assert.deepEqual(archived(agentId), [ALPHA]);
    assert.equal(service.listMemories(agentId).length, LIMIT, "The active count stays at the limit.");
    return { active: active(agentId), archived: archived(agentId), note: result.body };
  });

  await check("a memory that search returns counts as used and stays active", async () => {
    await send(agentId, `Find it. ${search("Bravo")}`);
    assert.ok(lastToolResult("search_memories").body.includes(BRAVO), "The search finds Bravo.");
    await send(agentId, `New fact. ${remember(ECHO)}`);
    assert.deepEqual(active(agentId), [BRAVO, DELTA, ECHO].sort());
    assert.deepEqual(archived(agentId), [ALPHA, CHARLIE].sort());
    return { active: active(agentId), archived: archived(agentId) };
  });

  await check("search finds an archived memory and restores it", async () => {
    const since = events.length;
    await send(agentId, `What do we use? ${search("Alpha")}`);
    const result = lastToolResult("search_memories");
    const body = JSON.parse(result.body);
    assert.equal(body.memories[0]?.text, ALPHA, "The search returns the archived memory.");
    assert.equal(body.memories[0]?.archived, undefined, "The returned memory is active again.");
    const liveAlpha = service
      .getMemorySelection(agentId)
      .selections.find((entry) => entry.memoryId === body.memories[0]?.id);
    assert.equal(body.memories[0]?.revision, liveAlpha?.revision, "The search returns the live selection revision.");
    assert.deepEqual(active(agentId), [ALPHA, BRAVO, ECHO].sort());
    assert.deepEqual(archived(agentId), [CHARLIE, DELTA].sort());
    assert.ok(
      events.slice(since).some((event) => event.type === "memories-changed" && event.agentId === agentId),
      "The Memories page gets a change event.",
    );
    return { active: active(agentId), archived: archived(agentId) };
  });

  await check("saving the text of an archived memory restores it, with no copy", async () => {
    const deltaId = idOf(agentId, DELTA);
    await send(agentId, `Again. ${remember(DELTA)}`);
    assert.ok(
      service.listMemories(agentId).some((memory) => memory.id === deltaId),
      "The same memory is active.",
    );
    assert.equal(
      rowCount(
        "SELECT COUNT(*) AS count FROM projection_agent_memories WHERE agent_id = ? AND text = ?",
        agentId,
        DELTA,
      ),
      1,
      "There is one row for the text.",
    );
    assert.deepEqual(active(agentId), [ALPHA, DELTA, ECHO].sort());
    assert.deepEqual(archived(agentId), [BRAVO, CHARLIE].sort());
    return { active: active(agentId), archived: archived(agentId) };
  });

  await check("archive and restore keep the user's inclusion choice", async () => {
    const memoryId = idOf(agentId, ALPHA);
    const selection = service.getMemorySelection(agentId).selections.find((entry) => entry.memoryId === memoryId);
    assert.ok(selection);
    service.setMemoryInclusion({
      agentId,
      changes: [{ memoryId, inclusion: "essential", expectedRevision: selection.revision }],
    });
    const pinned = service.getMemorySelection(agentId).selections.find((entry) => entry.memoryId === memoryId);
    assert.ok(pinned);
    service.archiveMemory({ agentId, memoryId });
    assert.ok(
      !service.getMemorySelection(agentId).selections.some((entry) => entry.memoryId === memoryId),
      "An archived memory is not in the selection.",
    );
    assert.throws(
      () =>
        service.setMemoryInclusion({
          agentId,
          changes: [{ memoryId, inclusion: "searchable", expectedRevision: pinned.revision }],
        }),
      { message: sourceText("error.backend.memorySelectionConflict") },
      "An archived memory cannot have its inclusion changed.",
    );
    service.restoreMemory({ agentId, memoryId });
    const restored = service.getMemorySelection(agentId).selections.find((entry) => entry.memoryId === memoryId);
    assert.ok((restored?.revision ?? 0) > pinned.revision, "Archive and restore advance the selection revision.");
    assert.equal(restored?.inclusion, "essential", "The memory is essential again.");
    assert.equal(restored?.userControlled, true, "The user's choice stays.");
    service.setMemoryInclusion({
      agentId,
      changes: [{ memoryId, inclusion: "searchable", expectedRevision: restored?.revision ?? 0 }],
    });
    const again = service.getMemorySelection(agentId).selections.find((entry) => entry.memoryId === memoryId);
    service.setMemoryInclusion({
      agentId,
      changes: [{ memoryId, inclusion: "automatic", expectedRevision: again?.revision ?? 0 }],
    });
    return { restored };
  });

  await check("the user archives and restores a memory", async () => {
    service.archiveMemory({ agentId, memoryId: idOf(agentId, ECHO) });
    assert.deepEqual(active(agentId), [ALPHA, DELTA].sort());
    service.restoreMemory({ agentId, memoryId: idOf(agentId, CHARLIE) });
    assert.deepEqual(active(agentId), [ALPHA, CHARLIE, DELTA].sort());
    assert.deepEqual(archived(agentId), [BRAVO, ECHO].sort());
    const archivedRow = service.listArchivedMemories(agentId)[0];
    assert.ok(archivedRow && !Number.isNaN(Date.parse(archivedRow.archivedAt)), "An archived memory has its date.");
    assert.ok(
      rowCount(
        "SELECT COUNT(*) AS count FROM orchestration_events WHERE aggregate_type = 'agent-memory' AND event_type = 'agent-memory.archived'",
      ) > 0,
      "Archiving records an event.",
    );
    return { active: active(agentId), archived: archived(agentId) };
  });

  const manual = ["The user's cat is called Miso.", "The user lives in Gdańsk.", "The user drinks green tea."];
  await check("with only the user's memories active, a restore and an add at the limit are refused", async () => {
    for (const text of [ALPHA, CHARLIE, DELTA]) service.archiveMemory({ agentId, memoryId: idOf(agentId, text) });
    for (const text of manual) service.createMemory({ agentId, text });
    assert.deepEqual(active(agentId), [...manual].sort());
    assert.throws(
      () => service.restoreMemory({ agentId, memoryId: idOf(agentId, BRAVO) }),
      { message: sourceText("error.backend.agentMemoryArchiveFull", { limit: LIMIT }) },
      "The restore says that no memory can move to the archive.",
    );
    assert.throws(
      () => service.updateMemory({ agentId, memoryId: idOf(agentId, BRAVO), text: "Bravo revised." }),
      { message: sourceText("error.backend.agentMemoryLimit", { limit: LIMIT }) },
      "Updating an archived memory at the limit with no archive candidate is refused.",
    );
    assert.ok(archived(agentId).includes(BRAVO), "The archived memory keeps its original text when refused.");
    assert.throws(
      () => service.createMemory({ agentId, text: "One more fact." }),
      { message: sourceText("error.backend.agentMemoryLimit", { limit: LIMIT }) },
      "A manual add at the limit is refused as before.",
    );
    await send(agentId, `Try. ${remember("The agent cannot save this.")}`);
    const result = lastToolResult("remember");
    assert.equal(result.success, false, "The agent's save is refused.");
    assert.equal(
      JSON.parse(result.body).error,
      sourceText("error.backend.agentMemoryLimitReached", { saved: LIMIT, limit: LIMIT }),
    );
    assert.deepEqual(active(agentId), [...manual].sort(), "No user memory moved to the archive.");
    return { active: active(agentId), refused: result.body };
  });

  await check("the user deletes an archived memory for good", async () => {
    const bravoId = idOf(agentId, BRAVO);
    service.deleteMemory({ agentId, memoryId: bravoId });
    assert.ok(!archived(agentId).includes(BRAVO));
    assert.equal(
      rowCount("SELECT COUNT(*) AS count FROM projection_agent_memories WHERE memory_id = ?", bravoId),
      0,
      "The row is gone.",
    );
    return { archived: archived(agentId) };
  });

  await check("the memory review archives a memory that is no longer in use", async () => {
    service.deleteMemory({ agentId, memoryId: idOf(agentId, manual[2] ?? "") });
    await send(agentId, `Plan. ${remember(FOXTROT)}`);
    const foxtrotId = idOf(agentId, FOXTROT);
    control({ operations: [{ type: "archive", memoryId: foxtrotId }] });
    reviewInterval = 1;
    await send(agentId, "The Foxtrot plan is over.");
    await waitFor("the review to archive Foxtrot", () => archived(agentId).includes(FOXTROT));
    reviewInterval = 0;
    assert.deepEqual(active(agentId), [manual[0], manual[1]].sort());
    return { active: active(agentId), archived: archived(agentId) };
  });

  await check("the archive stays after a restart", async () => {
    const before = archived(agentId);
    await runCauseEffect(service.stop());
    database.close();
    ({ database, mailbox, service } = open());
    await runCauseEffect(service.initialize());
    assert.deepEqual(archived(agentId), before);
    assert.deepEqual(active(agentId), [manual[0], manual[1]].sort());
    return { archived: archived(agentId) };
  });

  await check("a memory with no selection row does not block the other memories", async () => {
    await send(agentId, `Remember. ${remember(GOLF)}`);
    const memoryId = idOf(agentId, GOLF);
    const lose = () =>
      database.connection.prepare("DELETE FROM agent_memory_selections WHERE memory_id = ?").run(memoryId);
    lose();
    await readsWithNoSelection(agentId, GOLF);
    chooseEveryChat(agentId, memoryId);
    lose();
    await send(agentId, `Forget it. ${forget(memoryId)}`);
    assert.ok(!active(agentId).includes(GOLF), "The agent can forget the memory.");
    return { active: active(agentId) };
  });

  await check("the user's edit during a turn wins, also for a memory with no selection row", async () => {
    const edited = "The user lives in Sopot.";
    const memoryId = service.createMemory({ agentId, text: "The user lives in Gdynia." }).id;
    database.connection.prepare("DELETE FROM agent_memory_selections WHERE memory_id = ?").run(memoryId);
    const staged = logged("toolResult").length;
    const turn = send(
      agentId,
      `<<HOLD>> ${calls({ tool: "remember", arguments: { memoryId, text: "The user lives in Gdansk." } })}`,
    );
    await waitFor("the staged update", () => logged("toolResult").length > staged);
    assert.ok(lastToolResult("remember").success, "The update is staged.");
    service.updateMemory({ agentId, memoryId, text: edited });
    writeFileSync(holdEndPath, "");
    await turn;
    assert.equal(service.listMemories(agentId).find((memory) => memory.id === memoryId)?.text, edited);
    service.deleteMemory({ agentId, memoryId });
    return { edited };
  });

  await check("a damaged selection index does not hide the user's choice from the agent's changes", async () => {
    await send(agentId, `Remember. ${remember(HOTEL)}`);
    const memoryId = idOf(agentId, HOTEL);
    chooseEveryChat(agentId, memoryId);
    await reopenWithDamage(memoryId);
    await readsWithNoSelection(agentId, HOTEL);
    await send(agentId, `Forget it. ${forget(memoryId)}`);
    assert.equal(lastToolResult("forget_memory").success, false, "The agent cannot delete the user's memory.");
    const selection = service.getMemorySelection(agentId).selections.find((entry) => entry.memoryId === memoryId);
    assert.equal(selection?.inclusion, "essential", "The user's choice is back.");
    assert.equal(selection?.userControlled, true);
    assert.equal(selectionIntegrity(), "ok", "The index is good again.");
    service.deleteMemory({ agentId, memoryId });
    return { selection };
  });

  await check("a damaged selection index does not block the memories, and a user's choice repairs it", async () => {
    await send(agentId, `Remember. ${remember(HOTEL)}`);
    const memoryId = idOf(agentId, HOTEL);
    const damage = await reopenWithDamage(memoryId);
    await readsWithNoSelection(agentId, HOTEL);
    chooseEveryChat(agentId, memoryId);
    assert.equal(selectionIntegrity(), "ok", "The index is good again.");
    return { damage };
  });

  await check("the agent corrects an archived memory by its ID, with no copy", async () => {
    service.clearMemories(agentId);
    for (const text of [INDIA, JULIET, KILO, DELTA]) await send(agentId, `Remember. ${remember(text)}`);
    assert.deepEqual(archived(agentId), [INDIA]);
    const memoryId = idOf(agentId, INDIA);
    const corrected = "India branch opened in Goa.";
    await send(agentId, `Correct it. ${correct(memoryId, corrected)}`);
    const result = lastToolResult("remember");
    assert.ok(result.success, `The correction is accepted: ${result.body}`);
    assert.equal(idOf(agentId, corrected), memoryId, "The same memory has the new text.");
    assert.deepEqual(active(agentId), [corrected, KILO, DELTA].sort());
    assert.deepEqual(archived(agentId), [JULIET], "The least recently used memory makes room.");
    return { active: active(agentId), archived: archived(agentId) };
  });

  await check("a search in the same turn does not archive a memory that waits for its correction", async () => {
    const memoryId = idOf(agentId, KILO);
    const corrected = "Kilo parser is written in Rust.";
    await send(
      agentId,
      `Correct it. ${correct(memoryId, corrected, { tool: "search_memories", arguments: { query: "Juliet" } })}`,
    );
    assert.ok(lastToolResult("search_memories").body.includes(JULIET), "The search restores Juliet.");
    assert.equal(idOf(agentId, corrected), memoryId, "The correction is saved.");
    assert.deepEqual(active(agentId), [corrected, JULIET, "India branch opened in Goa."].sort());
    assert.deepEqual(archived(agentId), [DELTA]);
    return { active: active(agentId), archived: archived(agentId) };
  });

  await check("a new memory in the same turn does not archive a memory that waits for its correction", async () => {
    const memoryId = idOf(agentId, "India branch opened in Goa.");
    const corrected = "India branch opened in Delhi.";
    const both = calls(
      { tool: "remember", arguments: { text: ECHO } },
      { tool: "remember", arguments: { memoryId, text: corrected } },
    );
    await send(agentId, `Save both. ${both}`);
    assert.equal(idOf(agentId, corrected), memoryId, "The correction is saved.");
    assert.ok(active(agentId).includes(ECHO), "The new memory is saved.");
    assert.equal(service.listMemories(agentId).length, LIMIT);
    return { active: active(agentId), archived: archived(agentId) };
  });

  await check("the user's archive action during a turn wins over the agent's correction", async () => {
    const text = "India branch opened in Delhi.";
    const memoryId = idOf(agentId, text);
    await rm(holdEndPath, { force: true });
    const staged = logged("toolResult").length;
    const turn = send(agentId, `<<HOLD>> ${correct(memoryId, "India branch closed.")}`);
    await waitFor("the staged correction", () => logged("toolResult").length > staged);
    service.archiveMemory({ agentId, memoryId });
    writeFileSync(holdEndPath, "");
    await turn;
    assert.ok(archived(agentId).includes(text), "The memory stays archived with its text.");
    return { archived: archived(agentId) };
  });

  await check("a correction with no room for the archived memory gives the true reason", async () => {
    service.clearMemories(agentId);
    await send(agentId, `Remember. ${remember(INDIA)}`);
    const memoryId = idOf(agentId, INDIA);
    service.archiveMemory({ agentId, memoryId });
    for (const text of manual) service.createMemory({ agentId, text });
    await send(agentId, `Correct it. ${correct(memoryId, "India branch closed.")}`);
    const result = lastToolResult("remember");
    assert.equal(result.success, false);
    const refused: string = JSON.parse(result.body).error;
    assert.ok(refused.startsWith(sourceText("error.backend.agentMemoryArchiveFull", { limit: LIMIT })), refused);
    assert.deepEqual(archived(agentId), [INDIA], "The archived memory keeps its text.");
    assert.deepEqual(active(agentId), [...manual].sort(), "No user memory moved to the archive.");
    service.deleteMemory({ agentId, memoryId: idOf(agentId, manual[2] ?? "") });
    await send(agentId, `Try again. ${correct(memoryId, "India branch closed.")}`);
    assert.equal(idOf(agentId, "India branch closed."), memoryId, "With room, the same call works.");
    await send(agentId, `Correct it. ${correct("no-such-memory", "Nothing.")}`);
    const gone: string = JSON.parse(lastToolResult("remember").body).error;
    assert.ok(gone.startsWith(sourceText("error.backend.memoryGone")), "An unknown ID is still refused.");
    return { refused, gone };
  });

  await check("a restore does not drop the only other change that waits in the same turn", async () => {
    for (const next of ["remember", "search_memories"] as const) {
      service.clearMemories(agentId);
      for (const text of [INDIA, JULIET]) await send(agentId, `Remember. ${remember(text)}`);
      const memoryId = idOf(agentId, INDIA);
      service.archiveMemory({ agentId, memoryId });
      for (const text of manual.slice(0, 2)) service.createMemory({ agentId, text });
      const corrected = "India branch opened in Surat.";
      const second: FakeCall =
        next === "remember"
          ? { tool: next, arguments: { memoryId, text: corrected } }
          : { tool: next, arguments: { query: "India" } };
      await send(
        agentId,
        `Forget one. ${calls({ tool: "forget_memory", arguments: { memoryId: idOf(agentId, JULIET) } }, second)}`,
      );
      assert.ok(![...active(agentId), ...archived(agentId)].includes(JULIET), `Juliet is forgotten after ${next}.`);
      await send(agentId, `Correct it. ${correct(memoryId, corrected)}`);
      assert.equal(idOf(agentId, corrected), memoryId, "The correction works in the next turn.");
    }
    return { active: active(agentId), archived: archived(agentId) };
  });

  await check("a search does not archive the memory that a waiting correction merges into", async () => {
    service.clearMemories(agentId);
    for (const text of [JULIET, INDIA, DELTA]) await send(agentId, `Remember. ${remember(text)}`);
    service.archiveMemory({ agentId, memoryId: idOf(agentId, DELTA) });
    await send(agentId, `Remember. ${remember(KILO)}`);
    const merge = correct(idOf(agentId, INDIA), JULIET, {
      tool: "search_memories",
      arguments: { query: "Delta" },
    });
    await send(agentId, `Merge them. ${merge}`);
    assert.deepEqual(active(agentId), [DELTA, JULIET].sort(), "India is merged into Juliet.");
    assert.deepEqual(archived(agentId), [KILO]);
    return { active: active(agentId), archived: archived(agentId) };
  });

  await check("clearing the memories also deletes the archive", async () => {
    service.clearMemories(agentId);
    assert.deepEqual(active(agentId), []);
    assert.deepEqual(archived(agentId), []);
    assert.equal(
      rowCount("SELECT COUNT(*) AS count FROM projection_agent_memories WHERE agent_id = ?", agentId),
      0,
      "No row is left.",
    );
    return {};
  });

  await check("a saved secret in one memory stays masked and the agent can still read every memory", async () => {
    const secret = "juniper-lantern-42";
    registerSecretValue(secret);
    const plainId = service.createMemory({ agentId, text: "Router model is Juniper." }).id;
    const secretId = service.createMemory({ agentId, text: `Router login:\n${secret}` }).id;
    const bodies: Record<string, string> = {};
    for (const [tool, call] of [
      ["list_memories", listAll()],
      ["search_memories", search("Router")],
    ] as const) {
      await send(agentId, `Read them. ${call}`);
      const { success, body } = lastToolResult(tool);
      assert.ok(success);
      const { memories }: { memories: { id: string; text: string; revision: number }[] } = JSON.parse(body);
      assert.deepEqual(
        new Map(memories.map((memory) => [memory.id, memory.text])),
        new Map([
          [plainId, "Router model is Juniper."],
          [secretId, "Router login:\n[redacted]"],
        ]),
      );
      assert.ok(memories.every((memory) => Number.isInteger(memory.revision)));
      bodies[tool] = body;
    }
    assert.ok(!redactText(`Router login:\n${secret}`).includes(secret), "Logs still mask the secret.");
    return bodies;
  });

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(service.stop()).catch(() => {});
  report.checkedAt = new Date().toISOString();
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  for (const entry of report.checks) process.stdout.write(`PASS ${entry.name}\n`);
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
