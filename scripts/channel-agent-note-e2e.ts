import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGENT_PROVIDERS, type ChannelCommand, isQueuedMessageReceipt } from "@openbot/contracts/ipc";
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

interface MessageArgs {
  recipientAgentIds: string[];
  text: string;
  paths: string[];
  expectsReply: false;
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
const callText = (tool: string, args: NoteArgs | MessageArgs) =>
  `${CALL_MARK} <<ARGS${JSON.stringify({ __tool: tool, ...args })}ARGS>>`;

const chatIdle = (agentId: string) =>
  agents
    .listQueue(agentId)
    .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status));
const channelIdle = (channelId: string) =>
  tasksOf(channelId).every((task) => !["queued", "running", "waiting"].includes(task.state));

async function saveChannel(name: string, memberIds: string[], channelId: string = randomUUID()) {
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

async function callFromChat(name: string, agentId: string, args: NoteArgs | MessageArgs) {
  const before = toolLogs().length;
  const results = "__twice" in args && args.__twice ? 2 : 1;
  const tool = "channelId" in args ? "send_to_channel" : "send_message";
  await runCauseEffect(agents.sendMessage({ agentId, text: callText(tool, args), attachmentDraftIds: [] }));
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

  const swapDigit = (id: string, at: number) => `${id.slice(0, at)}${id[at] === "4" ? "7" : "4"}${id.slice(at + 1)}`;
  const phone = await saveChannel("phone", [lead.id], `channel-${randomUUID()}`);
  const nearIds: [string, string, string, string][] = [
    ["one changed character", swapDigit(solo, 20), solo, "solo"],
    ["one lost character", solo.slice(0, 20) + solo.slice(21), solo, "solo"],
    ["a space after the ID", `${solo} `, solo, "solo"],
    ["the prefix left out", phone.slice("channel-".length), phone, "phone"],
  ];
  for (const [name, channelId, nearId, channelName] of nearIds) {
    for (const note of [true, false]) {
      const kind = note ? "note" : "request";
      const refused = await callFromChat(`${kind}: ${name}`, lead.id, { channelId, text: "Hello.", note });
      pass(
        `A ${kind} to a near channel ID names the channel: ${name}`,
        !refused.success &&
          refused.text.includes("Nothing was posted.") &&
          refused.text.includes(`\\"${channelName}\\" has the ID ${nearId}`),
        refused.text,
      );
    }
  }
  pass(
    "A near channel ID posts nothing",
    messagesOf(solo).length === 1 && tasksOf(solo).length === 0 && messagesOf(phone).length === 0,
  );
  const corrected = await callFromChat("corrected ID", lead.id, { channelId: phone, text: "Hello.", note: true });
  pass("The named ID works", corrected.success && messagesOf(phone).length === 1, corrected.text);

  const twin = randomUUID();
  const twins = [
    await saveChannel("twin-a", [lead.id], twin),
    await saveChannel("twin-b", [lead.id], swapDigit(twin, 0)),
  ];
  const unclear = await callFromChat("two near channels", lead.id, {
    channelId: swapDigit(twin, 20),
    text: "Hello.",
    note: true,
  });
  pass(
    "An ID near to two channels names none of them",
    !unclear.success && unclear.text.includes("does not exist") && !twins.some((id) => unclear.text.includes(id)),
    unclear.text,
  );

  const archived = await saveChannel("old", [lead.id]);
  await command({ type: "archive", operationId: randomUUID(), channelId: archived });
  const closed = await callFromChat("archived channel", lead.id, { channelId: archived, text: "Hello.", note: true });
  pass(
    "A note into an archived channel is refused with the reason",
    !closed.success && closed.text.includes("is archived") && messagesOf(archived).length === 0,
    closed.text,
  );

  const nearClosed = await callFromChat("near an archived channel", lead.id, {
    channelId: swapDigit(archived, 20),
    text: "Hello.",
    note: true,
  });
  pass(
    "An ID near to an archived channel does not name it",
    !nearClosed.success && nearClosed.text.includes("does not exist") && !nearClosed.text.includes(archived),
    nearClosed.text,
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

  const appFolder = join(root, "app-folder");
  const { workspacePath } = lead;
  const put = (path: string, content: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  put(join(appFolder, "R4/report.md"), "wrong file");
  put(join(appFolder, "app-only.md"), "wrong file");
  put(join(workspacePath, "R4/report.md"), "workspace file");
  put(join(workspacePath, "100%25.md"), "file with a percent sign");
  put(join(store.sharedRoot, "R4/shared.md"), "shared file");
  process.chdir(appFolder);

  const contentOf = async (attachments: readonly { id: string }[] | undefined) => {
    const [attachment] = attachments ?? [];
    if (!attachment) return null;
    const file = await runCauseEffect(mailbox.resolveAttachment(attachment.id));
    return file ? await readFile(file.path, "utf8") : null;
  };
  const files = await saveChannel("files", [writer.id]);
  const deliveredFile = (_text: string, result: string) => {
    const receipt = JSON.parse(result);
    const [delivery] = isQueuedMessageReceipt(receipt) ? receipt.deliveries : [];
    return contentOf(delivery && mailbox.getDelivery(delivery.id)?.managedAttachments);
  };
  const routes = [
    {
      route: "send_message",
      send: (text: string, path: string) =>
        callFromChat(text, lead.id, {
          recipientAgentIds: [writer.id],
          text,
          paths: [path],
          expectsReply: false,
        }),
      sentFile: deliveredFile,
    },
    {
      route: "send_to_channel",
      send: async (text: string, path: string) => {
        const result = await callFromChat(text, lead.id, { channelId: files, text, paths: [path] });
        await waitFor("the channel tasks to end", () => channelIdle(files) && chatIdle(lead.id));
        return result;
      },
      sentFile: (text: string) =>
        contentOf(messagesOf(files).find(({ message }) => message.text === text)?.message.attachments),
    },
    {
      route: "a note to the own chat",
      send: async (text: string, path: string) => {
        const before = toolLogs().length;
        await ask(
          team,
          lead.id,
          callText("send_message", { recipientAgentIds: [lead.id], text, paths: [path], expectsReply: false }),
        );
        const entry = toolLogs()[before];
        assert.ok(entry);
        return noteResult(text, entry);
      },
      sentFile: deliveredFile,
    },
  ];
  for (const { route, send, sentFile } of routes) {
    const sources: [string, string, string][] = [
      ["a path in the workspace", "R4/report.md", "workspace file"],
      ["a path in Shared", "Shared/R4/shared.md", "shared file"],
      ["a full path", join(workspacePath, "R4/report.md"), "workspace file"],
      ["a full path with a percent sign", join(workspacePath, "100%25.md"), "file with a percent sign"],
    ];
    for (const [name, path, expected] of sources) {
      const text = `${route} with ${name}`;
      const result = await send(text, path);
      const content = await sentFile(text, result.text);
      pass(`${text} sends that file`, result.success && content === expected, `${content} ${result.text}`);
    }
    const text = `${route} with a file that is only in the folder of the app`;
    const refused = await send(text, "app-only.md");
    pass(
      `${text} is refused with the reason`,
      !refused.success && refused.text.includes("Nothing was sent") && (await sentFile(text, refused.text)) === null,
      refused.text,
    );
  }
  const damages = [
    { name: "context and thread records", context: true, thread: true },
    { name: "context record", context: true, thread: false },
    { name: "thread record", context: false, thread: true },
  ];
  for (const damage of damages) {
    const label = `A channel works again without its ${damage.name}`;
    const damaged = await saveChannel("damaged", [lead.id]);
    await ask(damaged, lead.id, "The lighthouse opens at nine.");
    const { threadId } = channels().store.context(damaged, lead.id);
    const outside = new DatabaseSync(join(userData, "openbot.db"));
    outside.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = OFF");
    if (damage.context) outside.prepare("DELETE FROM projection_channel_contexts WHERE channel_id = ?").run(damaged);
    if (damage.thread) outside.prepare("DELETE FROM projection_threads WHERE thread_id = ?").run(threadId);
    outside.close();
    await ask(damaged, lead.id, "Continue the work.");
    pass(
      `${label}: each task completes`,
      tasksOf(damaged).length === 2 && tasksOf(damaged).every((task) => task.state === "completed"),
      JSON.stringify(tasksOf(damaged).map(({ state, error }) => ({ state, error }))),
    );
    pass(
      `${label}: the agent gets the earlier message again`,
      turnInputs().at(-1)?.includes("The lighthouse opens at nine.") === true,
    );
    const threadKept = () =>
      channels().store.context(damaged, lead.id).threadId === threadId &&
      channels().store.contextThreads(damaged).join() === threadId;
    pass(`${label}: the thread stays the same`, threadKept());
    channels().store.rebuild(damaged);
    pass(`${label}: the thread stays the same after a rebuild`, threadKept());
  }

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
