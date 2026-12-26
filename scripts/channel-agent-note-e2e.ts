import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type ChannelCommand } from "@openbot/contracts/ipc";
import { hiddenAuthor } from "../src/main/team-api/route-channels";
import { readJsonLines } from "./complete-lines";
import { makePass } from "./e2e-report";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/channel-agent-note-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-channel-note-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
const inputLog = join(root, "inputs.jsonl");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const CALL_MARK = "CHANNEL-CALL";
const PERSON = { id: "local", name: "Alex" };
const SECRET = `ghp_${"a1B2c3D4e5F6g7H8i9".repeat(2)}`;

const FAKE_CODEX = fakeCodexProgram({
  logPath: fakeLog,
  callMark: CALL_MARK,
  setup: `
const INPUTS = ${JSON.stringify(inputLog)};
const again = new Map();`,
  cases: `
    case "turn/start": {
      const text = inputText(message);
      require("node:fs").appendFileSync(INPUTS, JSON.stringify({ text }) + "\\n");
      const turnId = startTurn(message);
      const call = markedCall(text);
      if (!call) return setTimeout(() => finish(params.threadId, turnId), 20);
      const { __tool, __twice, ...args } = call;
      const callAs = (id) => callTool(params.threadId, turnId, __tool, args, id);
      const id = "tool-" + turnId;
      if (__twice) again.set(id, { turnId, retry: () => callAs(id + "-retry") });
      return callAs(id);
    }`,
  onMessage: `
    if (again.has(message.id)) {
      const { turnId, retry } = again.get(message.id);
      again.delete(message.id);
      waiting.delete(message.id);
      log({ turnId, result: message.result ?? null, error: message.error ?? null });
      retry();
      continue;
    }`,
});

interface NoteArgs {
  channelId: string;
  text: string;
  note?: boolean;
  recipientAgentIds?: string[];
  paths?: string[];
  __twice?: boolean;
}

interface ToolLog {
  turnId: string;
  result: { success: boolean; contentItems: { type: string; text: string }[] } | null;
  error: unknown;
}

const report: {
  calls: { name: string; success: boolean | null; text: string }[];
  checks: { name: string; passed: boolean }[];
  passed: boolean;
  error?: string;
} = { calls: [], checks: [], passed: false };

const toolLogs = () => readJsonLines<ToolLog>(fakeLog);
const turnInputs = () => readJsonLines<{ text: string }>(inputLog).map((entry) => entry.text);

const pass = makePass(report.checks);

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  timezone: () => "UTC",
});

const channels = () => agents.channels;
const messagesOf = (channelId: string) => channels().store.messages(channelId);
const tasksOf = (channelId: string) => channels().store.tasks(channelId);
const command = (input: ChannelCommand) => runCauseEffect(channels().command(input, PERSON));
const callText = (tool: string, args: NoteArgs) =>
  `${CALL_MARK} <<ARGS${JSON.stringify({ __tool: tool, ...args })}ARGS>>`;

const chatIdle = (agentId: string) =>
  agents
    .listQueue(agentId)
    .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status));
const channelIdle = (channelId: string) =>
  tasksOf(channelId).every((task) => !["queued", "running", "waiting"].includes(task.state));

async function saveChannel(name: string, memberIds: string[]) {
  const channelId = randomUUID();
  await command({
    type: "save",
    operationId: randomUUID(),
    channelId,
    draft: {
      name,
      title: "",
      instructions: "",
      members: memberIds.map((agentId) => ({ agentId })),
      leadAgentId: memberIds[0] ?? null,
    },
  });
  return channelId;
}

async function ask(channelId: string, recipientAgentId: string, text: string) {
  await command({
    type: "send",
    operationId: randomUUID(),
    channelId,
    text,
    recipientAgentId,
    replyToMessageId: null,
    attachmentDraftIds: [],
  });
  await waitFor("the channel tasks to end", () => channelIdle(channelId));
}

function noteResult(name: string, entry: ToolLog) {
  const text = entry.result?.contentItems.map((item) => item.text).join("\n") ?? JSON.stringify(entry.error);
  report.calls.push({ name, success: entry.result?.success ?? null, text });
  return { success: entry.result?.success === true, text };
}

async function callFromChat(name: string, agentId: string, args: NoteArgs) {
  const before = toolLogs().length;
  const results = args.__twice ? 2 : 1;
  await runCauseEffect(
    agents.sendMessage({ agentId, text: callText("send_to_channel", args), attachmentDraftIds: [] }),
  );
  await waitFor(`${name} tool result`, () => toolLogs().length >= before + results);
  await waitFor(`the ${name} chat turn to end`, () => chatIdle(agentId));
  const logged = toolLogs().slice(before);
  const [first] = logged;
  assert.ok(first);
  return { ...noteResult(name, first), results: logged.length };
}

try {
  await runCauseEffect(agents.initialize());
  const create = async (name: string) => {
    const agent = await runCauseEffect(
      agents.createAgent({
        name,
        description: `${name} works in the team channel.`,
        avatarSeed: name.toLowerCase(),
        avatarHue: null,
        initialMessage: "Hello.",
      }),
    );
    await waitFor(`the first chat turn of ${name} to end`, () => chatIdle(agent.id));
    return agent;
  };
  const lead = await create("Lead");
  const writer = await create("Writer");
  const team = await saveChannel("team", [lead.id, writer.id]);
  const solo = await saveChannel("solo", [lead.id]);

  await ask(team, lead.id, "Start the migration.");
  const tasksBefore = tasksOf(team).length;
  const messagesBefore = messagesOf(team).length;
  const turnsBefore = turnInputs().length;
  const text = `@Writer Migration: 3 of 5 pages are done. Token ${SECRET}`;
  const posted = await callFromChat("lead note", lead.id, {
    channelId: team,
    text,
    note: true,
    recipientAgentIds: [],
    paths: [],
    __twice: true,
  });
  const added = messagesOf(team).slice(messagesBefore);
  const [note] = added;
  pass("A lead can post a note into its own channel from its chat", posted.success, posted.text);
  pass("The result says that nobody works on the note", posted.text.includes("Nobody works on it"), posted.text);
  pass("A retried call posts one note", posted.results === 2 && added.length === 1, `${added.length} messages`);
  pass("The note makes no task", tasksOf(team).length === tasksBefore);
  pass(
    "The note and its @mention start no turn",
    channelIdle(team) && chatIdle(writer.id) && turnInputs().length === turnsBefore + 1,
    `${turnInputs().length - turnsBefore} turns`,
  );
  pass(
    "The note is a finished message of the agent with no task",
    note?.author.kind === "agent" &&
      note.author.id === lead.id &&
      note.author.name === "Lead" &&
      note.taskId === null &&
      note.message.author === "assistant" &&
      note.message.status === "completed",
    JSON.stringify(note),
  );
  pass(
    "The note keeps its text and masks a key",
    note?.message.text.includes("3 of 5 pages are done") === true && !note.message.text.includes(SECRET),
    note?.message.text,
  );
  const hidden = new Set([lead.id]);
  pass(
    "A person who cannot see the agent does not get its note",
    note !== undefined &&
      hiddenAuthor(note, hidden) &&
      channels().store.latestPreviewWithoutAgents(team, hidden)?.text.includes("3 of 5 pages") !== true,
  );

  await ask(team, lead.id, "What did you post here?");
  pass(
    "The next channel turn of the agent has its own note",
    turnInputs().at(-1)?.includes("3 of 5 pages are done") === true,
    turnInputs().at(-1)?.slice(-1_500),
  );
  await ask(team, lead.id, "Thanks.");
  pass("A later channel turn does not repeat the note", !turnInputs().at(-1)?.includes("3 of 5 pages are done"));

  const soloNote = await callFromChat("one-member note", lead.id, {
    channelId: solo,
    text: "Backup is fine.",
    note: true,
  });
  pass(
    "A note in a one-member channel makes no task",
    soloNote.success && tasksOf(solo).length === 0 && messagesOf(solo).length === 1,
    soloNote.text,
  );

  const refusals: [string, NoteArgs, string][] = [
    ["recipients", { channelId: solo, text: "Do it.", note: true, recipientAgentIds: [lead.id] }, "recipientAgentIds"],
    ["files", { channelId: solo, text: "See this.", note: true, paths: [fakeLog] }, "paths"],
    ["unknown channel", { channelId: randomUUID(), text: "Hello.", note: true }, "does not exist"],
  ];
  for (const [name, args, reason] of refusals) {
    const refused = await callFromChat(name, lead.id, args);
    pass(`A note is refused with the reason: ${name}`, !refused.success && refused.text.includes(reason), refused.text);
  }
  pass("A refused note posts nothing", messagesOf(solo).length === 1 && tasksOf(solo).length === 0);

  const archived = await saveChannel("old", [lead.id]);
  await command({ type: "archive", operationId: randomUUID(), channelId: archived });
  const closed = await callFromChat("archived channel", lead.id, { channelId: archived, text: "Hello.", note: true });
  pass(
    "A note into an archived channel is refused with the reason",
    !closed.success && closed.text.includes("is archived") && messagesOf(archived).length === 0,
    closed.text,
  );

  const before = toolLogs().length;
  await ask(solo, lead.id, callText("send_to_channel", { channelId: team, text: "From a task.", note: true }));
  const inTask = toolLogs()[before];
  assert.ok(inTask);
  const taskRefusal = noteResult("note inside a channel task", inTask);
  pass("A note inside a channel task is refused", !taskRefusal.success, taskRefusal.text);

  const own = await saveChannel("own-work", [lead.id]);
  const request = await callFromChat("own request", lead.id, {
    channelId: own,
    text: "Write the summary.",
    note: false,
    recipientAgentIds: [lead.id],
  });
  await waitFor("the own request to end", () => tasksOf(own).length === 1 && channelIdle(own));
  const [ownTask] = tasksOf(own);
  pass(
    "A request without a note still makes a task, also for the sender itself",
    request.success && ownTask?.ownerAgentId === lead.id && ownTask.state === "completed",
    JSON.stringify(ownTask),
  );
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
