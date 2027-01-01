import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  AGENT_PROVIDERS,
  type AgentEvent,
  type ChannelMessage,
  COMPUTER_USE_MCP_SERVER_ID,
  COMPUTER_USE_MCP_SERVER_NAME,
} from "@openbot/contracts/ipc";
import { teeLogLines } from "@openbot/logging";
import { Effect } from "effect";
import type { boundedHistoryPage, historyMessagePart } from "../src/backend/channel-history";
import { readJsonLines } from "./complete-lines";
import { makePass } from "./e2e-report";
import { mcpServerConfig } from "./mcp-e2e-support";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

type HistoryPage = ReturnType<typeof boundedHistoryPage>;
type HistoryPart = ReturnType<typeof historyMessagePart>;

const OUT = resolve(import.meta.dirname, "../.openbot-build/channel-context-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-channel-context-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
const release = join(root, "release");
const holdSummary = join(root, "hold-summary");
const failSummary = join(root, "fail-summary");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { effectiveAgentFolders } = await import("../src/backend/agent/workspace-sandbox");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const PERSON = { id: "local", name: "Alex" };
const PACKET_STARTS = [
  "You have one assignment in a shared OpenBot channel chat.",
  "You have a new assignment in the same shared OpenBot channel chat.",
];
const CHANNEL_RULE = "Use channel_history for earlier history";
const SUMMARY_REQUEST = "Summarize shared facts";
const UNCHANGED_MEMORIES = "The saved channel memories are the same as in your earlier channel message";
const SUMMARY_TEXT = "Summary: the team discussed the release.";
const TRANSCRIPT_CHARACTERS = 30_000;
const SAVED_SECRET = "openbot-e2e-saved-value-4821";
const KNOWN_KEY = `sk-proj-${"a1B2".repeat(12)}`;
const SUMMARY_PROVIDER_ERROR = `The summary connection closed. ${SAVED_SECRET} ${KNOWN_KEY}`;

const FAKE_CODEX = fakeCodexProgram({
  models: [
    { model: "gpt-6-luna", displayName: "GPT-6 Luna" },
    { model: "gpt-6-sol", displayName: "GPT-6 Sol" },
  ],
  logPath: fakeLog,
  setup: `
const { existsSync } = require("node:fs");
const RELEASE = ${JSON.stringify(release)};
const HOLD_SUMMARY = ${JSON.stringify(holdSummary)};
const FAIL_SUMMARY = ${JSON.stringify(failSummary)};
let calls = 0;
const quietCompactions = new Set();
const handedOff = new Set();
const run = (steps) => {
  const next = () => {
    const step = steps.shift();
    if (!step) return;
    step();
    setTimeout(next, 20);
  };
  setTimeout(next, 20);
};
const usage = (threadId, turnId, used) => {
  const counts = { totalTokens: used, inputTokens: used, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 };
  write({ method: "thread/tokenUsage/updated", params: { threadId, turnId, tokenUsage: { last: counts, total: counts, modelContextWindow: 100000 } } });
};`,
  cases: `
    case "thread/start": {
      const id = "thread-" + (++threads);
      log({ method: "thread/start", threadId: id, text: "", instructions: params.developerInstructions || "", mcpServers: Object.entries((params.config && params.config.mcp_servers) || {}).filter(([, server]) => server.enabled !== false).map(([name]) => name) });
      return reply(message, { thread: { id, turns: [] } });
    }
    case "turn/start": {
      const turnId = "turn-" + (++turns);
      const threadId = params.threadId;
      const text = inputText(message);
      log({ threadId, turnId, text, model: params.model, roots: params.runtimeWorkspaceRoots || [], writableRoots: (params.sandboxPolicy && params.sandboxPolicy.writableRoots) || [] });
      startTurn(message, turnId);
      const assignment = (text.match(/Current assignment:\\n([^\\n]*)/) || [])[1] || "";
      const answerText = text.includes(${JSON.stringify(SUMMARY_REQUEST)})
        ? ${JSON.stringify(SUMMARY_TEXT)}
        : "Done.";
      const steps = [];
      if (assignment.startsWith("STUCK")) {
        for (let index = 0; index < 2; index++) {
          const item = { type: "contextCompaction", id: "compaction-" + turnId + "-" + index };
          steps.push(() => write({ method: "item/started", params: { threadId, turnId, item } }));
          steps.push(() => write({ method: "item/completed", params: { threadId, turnId, item } }));
          steps.push(() => usage(threadId, turnId, 76000));
        }
        steps.push(() => usage(threadId, turnId, 84000));
      }
      if (assignment.startsWith("USAGE")) steps.push(() => usage(threadId, turnId, 60000));
      if (assignment.startsWith("FULL")) steps.push(() => usage(threadId, turnId, 84000));
      if (assignment.startsWith("RETRY")) {
        quietCompactions.add(threadId);
        if (!assignment.startsWith("RETRY AGAIN")) steps.push(() => usage(threadId, turnId, 60000));
        for (let index = 0; index < 3; index++)
          steps.push(() => write({ method: "error", params: { threadId, turnId, willRetry: true, error: { message: "stream disconnected before completion" } } }));
      }
      const end = () => finish(threadId, turnId, answerText);
      const call = (tool, args, then) => {
        const id = "tool-" + (++calls);
        waiting.set(id, (response) => {
          log({ threadId, turnId, method: "tool/result", text: JSON.stringify(response.result ?? response.error) });
          then(response);
        });
        write({ id, method: "item/tool/call", params: { threadId, turnId, callId: "call-" + calls, namespace: "openbot", tool, arguments: args } });
      };
      if (assignment.startsWith("REMEMBER")) {
        const text = assignment.slice("REMEMBER: ".length);
        steps.push(() => call("remember", { text, memoryId: "memory-1" }, () => call("remember", { text }, end)));
      } else if (assignment.startsWith("FRESH") && !handedOff.has(assignment)) {
        if (/^FRESH (ASSIGN|EMPTY)/.test(assignment)) handedOff.add(assignment);
        const [, action, target] = assignment.split(" ");
        const next = {
          HOLD: () => {},
          EMPTY: () => write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } }),
          ASSIGN: () => {
            const source = (text.match(/"requestMessageId":"([^"]+)"/) || [])[1];
            call("channel_assign", { recipientAgentId: target, task: "Check one part.", expectedResult: "One word.", sourceMessageIds: [source] }, end);
          },
        };
        steps.push(() => call("start_new_chat", {}, next[action] || end));
      } else if (assignment.startsWith("HANDOFF") && !handedOff.has(assignment)) {
        handedOff.add(assignment);
        const [, kind, , ...targets] = assignment.split(" ");
        const source = (text.match(/"requestMessageId":"([^"]+)"/) || [])[1];
        const chained = assignment.startsWith("HANDOFF CHAIN-");
        const next = (response) => {
          const target = targets.shift();
          if (!target) return end();
          const first = (JSON.stringify((response && response.result) || "").match(/taskId[^0-9a-f]+([0-9a-f-]{36})/) || [])[1];
          const task = chained && first ? "Check the last part." : kind.replace("CHAIN-", "") + " one part.";
          call("channel_assign", { recipientAgentId: target, task, expectedResult: "One word.", sourceMessageIds: [source], ...(chained && first ? { dependencies: [first] } : {}) }, next);
        };
        steps.push(() => next());
      } else if (assignment.startsWith("FAIL") && !existsSync(RELEASE)) {
        steps.push(() => write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error: { message: "The test turn failed." } } } }));
      } else if (assignment.startsWith("HOLD") || /Current assignment:\\nRequest from [^\\n]*\\n\\nHOLD/.test(text))
        steps.push(() => {
          const wait = setInterval(() => {
            if (!existsSync(RELEASE)) return;
            clearInterval(wait);
            end();
          }, 20);
        });
      else if (text.includes(${JSON.stringify(SUMMARY_REQUEST)}) && existsSync(FAIL_SUMMARY))
        steps.push(() => write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error: { message: ${JSON.stringify(SUMMARY_PROVIDER_ERROR)} } } } }));
      else if (text.includes(${JSON.stringify(SUMMARY_REQUEST)}) && existsSync(HOLD_SUMMARY))
        steps.push(() => {
          const wait = setInterval(() => {
            if (existsSync(HOLD_SUMMARY)) return;
            clearInterval(wait);
            end();
          }, 20);
        });
      else steps.push(end);
      return run(steps);
    }
    case "thread/compact/start": {
      log({ threadId: params.threadId, method: "thread/compact/start", text: "" });
      reply(message, {});
      const threadId = params.threadId;
      const turnId = "turn-" + (++turns);
      const item = { type: "contextCompaction", id: "compaction-" + turnId };
      return run([
        () => write({ method: "turn/started", params: { threadId, turn: { id: turnId } } }),
        () => write({ method: "item/started", params: { threadId, turnId, item } }),
        () => write({ method: "item/completed", params: { threadId, turnId, item } }),
        () => write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } }),
        ...(quietCompactions.has(threadId) ? [] : [() => usage(threadId, turnId, 10000)]),
      ]);
    }`,
  onMessage: `
    if (!message.method && waiting.has(message.id)) {
      const done = waiting.get(message.id);
      waiting.delete(message.id);
      done(message);
      continue;
    }`,
});

interface TurnLog {
  threadId: string;
  model?: string;
  turnId?: string;
  method?: string;
  text: string;
  instructions?: string;
  mcpServers?: string[];
  roots?: string[];
  writableRoots?: string[];
}

interface PacketReport {
  agent: string;
  length: number;
  delta: boolean;
  transcriptLength: number;
  omitted: string | null;
}

const report: {
  packets: PacketReport[];
  summary?: {
    before: { version: number; throughSequence: number };
    after: { version: number; throughSequence: number };
  };
  summaryRequests?: { beforeContinue: number; afterContinue: number };
  summaryHold?: { startMs: number };
  summaryRestores?: { name: string; changed: number; from: number; to: number; version: number }[];
  checks: { name: string; passed: boolean }[];
  notices?: { code: string; message: string }[];
  history?: {
    pageMessages?: number;
    pageCharacters?: number;
    longCharacters?: number;
    handoffPacketCharacters?: number;
  };
  passed: boolean;
  error?: string;
} = { packets: [], checks: [], passed: false };

const turnLogs = () => readJsonLines<TurnLog>(fakeLog);

const packets = () => turnLogs().filter((entry) => PACKET_STARTS.some((start) => entry.text.includes(start)));
const compactions = (threadId: string) =>
  turnLogs().filter((entry) => entry.method === "thread/compact/start" && entry.threadId === threadId).length;
const summaryInputs = () => turnLogs().filter((entry) => entry.text.includes(SUMMARY_REQUEST));
const summaryRequests = () => summaryInputs().length;

const pass = makePass(report.checks);

const blocks = (packet: string) => packet.split(/\n{2,}/);

function transcript(packet: string): string {
  const block = blocks(packet).find(
    (entry) => entry.startsWith("Recent shared messages:") || entry.startsWith("Shared messages after"),
  );
  assert.ok(block, "The packet has no transcript block.");
  return block;
}

function rows(block: string): { id: string; author: { id: string } }[] {
  return block
    .split("\n")
    .slice(1)
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
}

function facts(packet: string): {
  channel?: { instructions: string; isolated?: boolean };
  task?: { id?: string; instruction?: string; expectedResult?: string };
} {
  return JSON.parse(
    blocks(packet).find((entry) => entry.startsWith('{"channel":') || entry.startsWith('{"agentId":')) ?? "{}",
  );
}

function referenced(packet: string): string {
  const block = blocks(packet).find((entry) => entry.startsWith("Referenced messages:"));
  assert.ok(block, "The packet has no referenced messages block.");
  return block;
}

function record(agent: string, packet: string): void {
  const omitted = blocks(packet).find((entry) => entry.includes("are left out to keep this turn small")) ?? null;
  report.packets.push({
    agent,
    length: packet.length,
    delta: packet.includes("Shared messages after the ones you already have"),
    transcriptLength: transcript(packet).length,
    omitted,
  });
}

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
  computerUseMcpServer: () =>
    mcpServerConfig({
      id: COMPUTER_USE_MCP_SERVER_ID,
      name: COMPUTER_USE_MCP_SERVER_NAME,
      transport: "stdio",
      command: fakeCodex,
      env: [{ key: "E2E_VALUE", value: SAVED_SECRET }],
    }),
});
const channels = () => agents.channels;
const events: { code: string; agentId?: string; message: string }[] = [];
agents.on("event", (event: AgentEvent) => {
  if (event.type === "error")
    events.push({ code: event.code, message: event.message, ...(event.agentId ? { agentId: event.agentId } : {}) });
});

function settled(channelId: string) {
  return waitFor("the channel tasks to end", () =>
    channels()
      .store.tasks(channelId)
      .every((task) => !["queued", "running", "waiting"].includes(task.state)),
  );
}

async function send(
  channelId: string,
  recipientAgentId: string,
  text: string,
  replyToMessageId: string | null = null,
  open = false,
): Promise<string> {
  const before = packets().length;
  await runCauseEffect(
    channels().command(
      {
        type: "send",
        operationId: randomUUID(),
        channelId,
        text,
        recipientAgentId,
        replyToMessageId,
        attachmentDraftIds: [],
      },
      PERSON,
    ),
  );
  const packet = await waitFor("the member packet", () => packets()[before]?.text);
  if (!open) await settled(channelId);
  return packet;
}

const messages = (channelId: string): ChannelMessage[] => channels().store.messages(channelId);

const isPage = (value: unknown): value is HistoryPage =>
  typeof value === "object" && value !== null && "messages" in value && "cutMessages" in value;
const isPart = (value: unknown): value is HistoryPart =>
  typeof value === "object" && value !== null && "nextOffset" in value && "text" in value;

try {
  await runCauseEffect(agents.initialize());
  const create = async (name: string, model?: string) => {
    const agent = await runCauseEffect(
      agents.createAgent({
        ...(model ? { provider: "codex" as const, model } : {}),
        name,
        description: `${name} works in the team channel.`,
        avatarSeed: name.toLowerCase(),
        avatarHue: null,
        initialMessage: "Hello.",
      }),
    );
    await waitFor(`the first chat turn of ${name} to end`, () =>
      agents
        .listQueue(agent.id)
        .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status)),
    );
    return agent;
  };
  const lead = await create("Lead", "gpt-6-sol");
  const tester = await create("Tester");
  const channelId = randomUUID();
  const save = (instructions: string, update = true, isolated?: boolean) =>
    runCauseEffect(
      channels().command(
        {
          type: "save",
          operationId: randomUUID(),
          channelId,
          draft: {
            name: "team",
            title: "",
            instructions,
            members: [lead, tester].map((agent) => ({ agentId: agent.id })),
            leadAgentId: lead.id,
            ...(isolated === undefined ? {} : { isolated }),
          },
          ...(update ? { update } : {}),
        },
        PERSON,
      ),
    );
  await save("Ship the release.", false);

  const first = await send(channelId, lead.id, "Plan the release checklist.");
  record("Lead", first);
  const firstBlocks = blocks(first);
  pass(
    "The assignment is the second block of the packet",
    firstBlocks[1]?.startsWith("Current assignment:\nPlan the release checklist.") === true,
    firstBlocks[1],
  );
  pass(
    "A short assignment is given again at the end",
    firstBlocks.at(-1)?.startsWith("Current assignment, again:\nPlan the release checklist.") === true,
    firstBlocks.at(-1),
  );
  const firstFacts = facts(first);
  pass(
    "The task facts do not give the instruction again",
    typeof firstFacts.task?.id === "string" &&
      !("instruction" in firstFacts.task) &&
      !("expectedResult" in firstFacts.task),
    JSON.stringify(firstFacts.task),
  );
  pass(
    "The complete packet has the channel rules and facts",
    first.includes(CHANNEL_RULE) && Boolean(firstFacts.channel),
  );
  const channelThread = packets().find((entry) => entry.text === first)?.threadId;
  const channelStart = turnLogs().find((entry) => entry.method === "thread/start" && entry.threadId === channelThread);
  pass(
    "A channel turn gets Computer Use",
    channelStart?.mcpServers?.includes(COMPUTER_USE_MCP_SERVER_NAME) === true &&
      channelStart.instructions?.includes(
        `Use ${COMPUTER_USE_MCP_SERVER_NAME} only for desktop apps, not for websites (openbot_browser) unless the user asks for their own browser`,
      ) === true,
    JSON.stringify(channelStart?.mcpServers),
  );

  const request = messages(channelId).find((message) => message.message.text === "Plan the release checklist.");
  assert.ok(request, "The first request is not stored.");
  const reply = await send(channelId, lead.id, "Add the database backup step.", request.id);
  record("Lead", reply);
  pass("The second packet is a delta", reply.includes("Shared messages after the ones you already have"));
  pass(
    "The delta has no reply of the member itself",
    rows(transcript(reply)).every((row) => row.author.id !== lead.id),
    transcript(reply),
  );
  pass(
    "The first request, which the cursor passed, is a referenced message",
    rows(referenced(reply)).some((row) => row.id === request.id),
    referenced(reply),
  );
  pass(
    "A reply to the request that made the task does not quote it again",
    !reply.includes("The request replies to message"),
    blocks(reply).slice(1, 3).join("\n\n"),
  );
  pass("The delta does not give the channel rules again", !reply.includes(CHANNEL_RULE));
  pass(
    "The delta has no channel facts while the channel is the same",
    !facts(reply).channel,
    JSON.stringify(facts(reply)),
  );
  await save("Ship the release on Friday.");
  const changed = await send(channelId, lead.id, "Check the date.");
  record("Lead", changed);
  pass(
    "The delta after a settings change gives the new channel facts",
    facts(changed).channel?.instructions === "Ship the release on Friday.",
    JSON.stringify(facts(changed)),
  );

  const remembered = "The release needs a signed build.";
  const memory = channels().memories.saveFromTool(channelId, remembered, randomUUID(), randomUUID());
  const withMemory = await send(channelId, lead.id, "Read the saved memory.");
  pass(
    "A delta after a new memory gives the memories, each after its id",
    withMemory.includes(`<channel_memories>\n[${memory.id}] ${remembered}\n</channel_memories>`),
    blocks(withMemory).find((entry) => entry.includes("channel memories")),
  );
  const sameMemory = await send(channelId, lead.id, "Check the build again.");
  pass(
    "A delta with the same memories does not give them again",
    !sameMemory.includes("<channel_memories>") && sameMemory.includes(UNCHANGED_MEMORIES),
    blocks(sameMemory).find((entry) => entry.includes("channel memories")),
  );
  const added = "The backup is tested on Thursday.";
  channels().memories.saveFromTool(channelId, added, randomUUID(), randomUUID());
  const changedMemory = await send(channelId, lead.id, "Read the new memory.");
  pass(
    "A delta after a memory change gives all memories again",
    changedMemory.includes(remembered) && changedMemory.includes(added),
    blocks(changedMemory).find((entry) => entry.includes("channel memories")),
  );
  channels().memories.deleteByText(channelId, remembered);
  channels().memories.deleteByText(channelId, added);

  const paragraph = (index: number) => `Note ${index}: ${"the release needs one more check. ".repeat(180)}`;
  const notes: string[] = [];
  for (let index = 0; index < 4; index++) notes.push(await send(channelId, lead.id, paragraph(index)));
  pass(
    "The next delta has no channel facts again",
    notes[0] !== undefined && !facts(notes[0]).channel,
    JSON.stringify(notes[0] && facts(notes[0])),
  );
  const ahead = await waitFor("the summary after a turn", () => {
    const summary = channels().store.summary(channelId);
    return summary.throughSequence > 0 && summary;
  });
  pass("A long channel is summarized after a turn ends", ahead.text === SUMMARY_TEXT);
  const summaryModels = [...new Set(summaryInputs().map((entry) => entry.model))];
  pass(
    "The summary runs on the provider's smaller model",
    summaryModels.length === 1 && summaryModels[0] === "gpt-6-luna",
    JSON.stringify(summaryModels),
  );
  const leadModels = [
    ...new Set(
      packets()
        .filter((entry) => entry.text.includes(`"agentId":"${lead.id}"`))
        .map((entry) => entry.model),
    ),
  ];
  pass(
    "The Lead's turns run on its own model",
    leadModels.length === 1 && leadModels[0] === "gpt-6-sol",
    JSON.stringify(leadModels),
  );
  const aheadInput = summaryInputs().at(-1)?.text ?? "";
  pass("The summary keeps the newest note as it is", !aheadInput.includes("Note 3:"));

  for (let index = 4; index < 6; index++) await send(channelId, lead.id, paragraph(index));
  const complete = await send(channelId, tester.id, "Review the checklist.");
  record("Tester", complete);
  pass("The first packet of a new member is complete", complete.includes("Recent shared messages:"));
  pass("The complete packet has the summary", complete.includes(`Shared history summary (through `));
  pass(
    "No message is left out of both the summary and the transcript",
    !complete.includes("are left out to keep this turn small"),
  );
  const largest = Math.max(...rows(transcript(complete)).map((row) => JSON.stringify(row).length));
  pass(
    "The transcript of the complete packet stays in its part of the budget",
    transcript(complete).length <= TRANSCRIPT_CHARACTERS + largest,
    String(transcript(complete).length),
  );
  pass("The transcript keeps the newest notes", complete.includes("Note 4:") && complete.includes("Note 5:"));
  pass("The new request of the Tester is in the packet", complete.includes("Review the checklist."));

  for (let index = 8; index < 16; index++) await send(channelId, lead.id, paragraph(index));
  await send(channelId, lead.id, "Summarize where we are.");
  const before = channels().store.summary(channelId);
  pass("The channel has a summary", before.throughSequence > 0 && before.text === SUMMARY_TEXT);
  const summarizedReply = messages(channelId).find(
    (message) =>
      message.author.kind === "agent" &&
      message.author.id === lead.id &&
      message.taskId !== null &&
      !message.superseded &&
      message.sequence <= before.throughSequence,
  );
  assert.ok(summarizedReply, "No reply of the lead is in the summary.");
  const requestsBefore = summaryRequests();
  await send(channelId, lead.id, "Go on with this one.", summarizedReply.id);
  const after = channels().store.summary(channelId);
  report.summary = {
    before: { version: before.version, throughSequence: before.throughSequence },
    after: { version: after.version, throughSequence: after.throughSequence },
  };
  report.summaryRequests = { beforeContinue: requestsBefore, afterContinue: summaryRequests() };
  pass(
    "The continued turn is superseded",
    messages(channelId).some((message) => message.id === summarizedReply.id && message.superseded),
  );
  pass(
    "The summary stays after a summarized turn is superseded",
    after.throughSequence >= before.throughSequence && after.text === SUMMARY_TEXT,
    JSON.stringify(report.summary),
  );
  pass(
    "The channel is not summarized again from the first message",
    summaryInputs()
      .slice(requestsBefore)
      .every((entry) => !entry.text.includes(request.id)),
    JSON.stringify(report.summaryRequests),
  );

  const threadId = randomUUID();
  const threadMemory = channels().createMemory({ channelId, text: "THREAD-MEMORY: the launch is on Friday." });
  await runCauseEffect(
    channels().threadCommand(
      { type: "create", operationId: randomUUID(), threadId, channelId, title: "Launch video" },
      PERSON,
    ),
  );
  const threadPacket = await send(threadId, tester.id, "Write the hook.");
  pass(
    "The packet of a channel thread names the channel and the thread",
    threadPacket.includes('"thread":"Launch video"') &&
      threadPacket.includes(`"name":"${channels().store.get(channelId).name}"`),
  );
  pass("A thread gets the memories of its channel", threadPacket.includes("THREAD-MEMORY:"));
  pass(
    "A thread gets no message of the channel's main chat",
    threadPacket.includes("Write the hook.") && !threadPacket.includes("Review the checklist."),
  );
  pass(
    "The agent answers in the thread, in its own session",
    messages(threadId).some((message) => message.author.kind === "agent" && message.message.text === "Done.") &&
      channels().store.context(threadId, tester.id).threadId !==
        channels().store.context(channelId, tester.id).threadId,
  );
  channels().memories.delete(channelId, threadMemory.id);

  const stuck = await send(channelId, tester.id, "STUCK: check the context of this chat.");
  const stuckThread = packets().find((entry) => entry.text === stuck)?.threadId;
  assert.ok(stuckThread, "The Tester's packet has no thread.");
  const ineffective = await waitFor("the notice about compactions that do not help", () =>
    events.find((event) => event.code === "context_compaction_ineffective" && event.agentId === tester.id),
  );
  pass("The notice gives the share of the window", ineffective.message.includes("76%"), ineffective.message);
  pass("OpenBot asks for no compaction of the full session", compactions(stuckThread) === 0);
  const smaller = await send(channelId, tester.id, "USAGE: report the size.");
  await send(channelId, tester.id, "FULL: report the size.");
  pass(
    "The same session gets the next turns",
    packets().find((entry) => entry.text === smaller)?.threadId === stuckThread,
  );
  await waitFor("the compaction of the session that became smaller", () => compactions(stuckThread) > 0);
  pass("A session that became smaller compacts again", compactions(stuckThread) === 1);

  const retried = await send(channelId, lead.id, "RETRY: run the release check.");
  const retryThread = packets().find((entry) => entry.text === retried)?.threadId;
  assert.ok(retryThread, "The Lead's packet has no thread.");
  const retrying = events.filter(
    (event) => event.code === "agent_warning" && event.agentId === lead.id && event.message.includes("3 times"),
  );
  pass("A request that the provider retries three times gives one notice", retrying.length === 1);
  pass("The notice gives the share of the window", retrying[0]?.message.includes("60%") === true, retrying[0]?.message);
  await waitFor("the compaction after the retries", () => compactions(retryThread) > 0);
  pass("The session compacts after a turn that the provider retried", compactions(retryThread) === 1);
  await send(channelId, lead.id, "RETRY AGAIN: run the release check.");
  await send(channelId, lead.id, "Say one word.");
  pass("A retried turn with no usage since the last compaction does not compact again", compactions(retryThread) === 1);

  const long = `Long log start. ${"The release log has one more line. ".repeat(1_200)}Long log end.`;
  const longPacket = await send(channelId, lead.id, long);
  pass(
    "The packet gives a long request once",
    longPacket.split("Long log start.").length === 2 &&
      longPacket.includes('[the text under \\"Current assignment\\"]'),
    String(longPacket.length),
  );
  const longMessage = messages(channelId).find((message) => message.message.text === long);
  assert.ok(longMessage, "The long message is not stored.");
  await send(channelId, tester.id, "HOLD: read the history.", null, true);
  const assignment = await waitFor("the open turn of the Tester", () =>
    channels()
      .store.assignments(channelId)
      .find(
        (item) =>
          item.agentId === tester.id &&
          item.turnId &&
          channels()
            .store.tasks(channelId)
            .some((task) => task.id === item.taskId && task.state === "running"),
      ),
  );
  const turnId = assignment.turnId ?? "";
  const history = (args: Record<string, string | number>) =>
    runCauseEffect(channels().tool(channelId, tester.id, turnId, randomUUID(), "channel_history", args));
  const page = await history({});
  assert.ok(isPage(page), "channel_history gave no page.");
  const pageSize = page.messages.reduce((total, message) => total + JSON.stringify(message).length, 0);
  report.history = { pageMessages: page.messages.length, pageCharacters: pageSize, longCharacters: long.length };
  pass("A history page stays in its budget", pageSize <= 24_000, String(pageSize));
  pass(
    "The page cuts the long message and names it",
    page.cutMessages.some((item) => item.messageId === longMessage.id && item.totalCharacters === long.length) &&
      page.messages.some((message) => message.id === longMessage.id && message.message.text.length < long.length),
    JSON.stringify(page.cutMessages),
  );
  pass(
    "The page gives a cursor to the older messages",
    page.olderCursor !== null && page.olderCursor === page.messages[0]?.sequence,
    String(page.olderCursor),
  );
  pass(
    "The page gives only the tasks that its messages name",
    page.tasks.every((task) => page.messages.some((message) => message.taskId === task.id)),
  );
  const longTask = channels()
    .store.tasks(channelId)
    .find((task) => task.instruction === long);
  const pageTask = page.tasks.find((task) => task.id === longTask?.id);
  pass(
    "The page cuts the long instruction of a task",
    pageTask !== undefined &&
      page.tasks.every((task) => task.instruction.length <= 2_001 && task.expectedResult.length <= 2_001),
    String(pageTask?.instruction.length),
  );
  const older = await history({ beforeSequence: page.olderCursor ?? 0 });
  assert.ok(isPage(older), "channel_history gave no older page.");
  pass(
    "The older page continues before the first page",
    older.messages.length > 0 && older.messages.every((message) => message.sequence < (page.olderCursor ?? 0)),
  );
  let text = "";
  let offset: number | null = 0;
  let parts = 0;
  while (offset !== null && parts < 10) {
    const part = await history({ messageId: longMessage.id, offset });
    assert.ok(isPart(part), "channel_history gave no message part.");
    text += part.text;
    offset = part.nextOffset;
    parts++;
  }
  pass(
    "A read by messageId gives the long message in parts",
    parts === Math.ceil(long.length / 16_000) && text === long,
  );
  const handoffText = `Handoff log start. ${"One more line of the pasted log. ".repeat(900)}Handoff log end.`;
  const holdRequest = messages(channelId).find((message) => message.message.text === "HOLD: read the history.");
  assert.ok(holdRequest, "The HOLD request is not stored.");
  const beforeHandoff = packets().length;
  await runCauseEffect(
    channels().tool(channelId, tester.id, turnId, randomUUID(), "channel_assign", {
      recipientAgentId: lead.id,
      task: handoffText,
      expectedResult: "A short result.",
      sourceMessageIds: [holdRequest.id],
    }),
  );
  const handoffPacket = await waitFor(
    "the packet of the handoff",
    () =>
      packets()
        .slice(beforeHandoff)
        .find((entry) => entry.text.includes("Handoff log start."))?.text,
  );
  const pointer = handoffPacket.match(/channel_history with messageId "([^"]+)" and offset (\d+)/);
  report.history = { ...report.history, handoffPacketCharacters: handoffPacket.length };
  pass(
    "The packet cuts a long handoff of an agent once",
    pointer !== null &&
      handoffPacket.split("Handoff log start.").length === 2 &&
      handoffPacket.length < handoffText.length,
    String(handoffPacket.length),
  );
  const rest = await history({ messageId: pointer?.[1] ?? "", offset: Number(pointer?.[2]) });
  assert.ok(isPart(rest), "channel_history gave no handoff part.");
  pass(
    "The pointer reads the part of the handoff that the packet left out",
    rest.text.startsWith(handoffText.slice(18_000, 18_100)),
    rest.text.slice(0, 80),
  );
  writeFileSync(release, "");
  await settled(channelId);

  const usageThread = retryThread;
  await send(channelId, lead.id, "USAGE: report the size.");
  const atSixty = compactions(usageThread);
  await send(channelId, lead.id, "Say one word.");
  pass("A short message does not compact a session at 60%", compactions(usageThread) === atSixty);
  await send(channelId, lead.id, "USAGE: report the size again.");
  const beforeLarge = compactions(usageThread);
  const large = `Large paste start. ${"A pasted line of a large log file. ".repeat(2_550)}`;
  const largePacket = await send(channelId, lead.id, large);
  const order = turnLogs().filter((entry) => entry.threadId === usageThread);
  const packetIndex = order.findIndex((entry) => entry.text === largePacket);
  pass(
    "A session compacts before a turn whose input fills it",
    compactions(usageThread) === beforeLarge + 1 &&
      order.slice(0, packetIndex).filter((entry) => entry.method === "thread/compact/start").length === beforeLarge + 1,
    `${beforeLarge} -> ${compactions(usageThread)}, ${large.length} characters`,
  );

  await save("Ship the release.", true, true);
  await save("Ship the release.");
  pass("A save without isolated keeps the channel isolated", channels().store.get(channelId).isolated === true);
  const fact = "The release branch is release-7.";
  const agentMemories = agents.listMemories(tester.id).length;
  const isolatedPacket = await send(channelId, tester.id, `REMEMBER: ${fact}`);
  pass(
    "The packet says that the channel is isolated",
    facts(isolatedPacket).channel?.isolated === true &&
      isolatedPacket.includes("openbot.remember saves a channel memory here"),
  );
  const results = turnLogs()
    .filter((entry) => entry.method === "tool/result")
    .map((entry) => entry.text);
  pass(
    "remember cannot change an own memory from an isolated channel",
    results[0]?.includes("cannot change your own memories") === true,
    results[0],
  );
  pass(
    "remember saves a channel memory in an isolated channel",
    results[1]?.includes("channel memory") === true &&
      channels()
        .memories.list(channelId)
        .some((memory) => memory.text === fact),
    results[1],
  );
  pass(
    "The agent keeps no memory from the isolated channel",
    agents.listMemories(tester.id).length === agentMemories &&
      !agents.listMemories(tester.id).some((memory) => memory.text === fact),
  );
  await save("Ship the release.", true, false);
  const sharedPacket = await send(channelId, tester.id, "Say one word.");
  pass(
    "The packet says when isolation is off",
    facts(sharedPacket).channel?.isolated === undefined &&
      sharedPacket.includes("no longer isolated") &&
      !sharedPacket.includes("openbot.remember saves a channel memory here"),
  );

  const answer = messages(channelId)
    .filter((message) => message.author.id === tester.id && message.message.text === "Done.")
    .at(-1);
  assert.ok(answer, "The Tester's answer is not stored.");
  const quoted = await send(channelId, lead.id, `@[Lead](agent:${lead.id}) `, answer.id);
  record("Lead", quoted);
  pass(
    "The assignment gives the quoted message",
    quoted.includes(`The request replies to message ${answer.id} from Tester:\nDone.`),
    blocks(quoted).slice(1, 3).join("\n\n"),
  );
  const quotedLine = quoted.split("\n").find((line) => line.startsWith(`{"id":${JSON.stringify(answer.id)},`));
  const quotedRow: { superseded?: boolean } | undefined = quotedLine ? JSON.parse(quotedLine) : undefined;
  pass(
    "The packet does not show the quoted message superseded",
    quotedRow?.superseded === false &&
      messages(channelId).find((message) => message.id === answer.id)?.superseded === true,
    JSON.stringify(quotedRow),
  );

  await writeFile(holdSummary, "");
  const heldRequests = summaryRequests();
  const heldVersion = channels().store.summary(channelId).version;
  for (let index = 16; index < 24 && summaryRequests() === heldRequests; index++)
    await send(channelId, lead.id, paragraph(index));
  await waitFor("a held channel summary", () => summaryRequests() > heldRequests);
  const startedAt = Date.now();
  const whileHeld = await send(channelId, tester.id, "Check the release notes.");
  report.summaryHold = { startMs: Date.now() - startedAt };
  pass(
    "A channel turn starts while the channel summary still runs",
    whileHeld.includes("Check the release notes.") && channels().store.summary(channelId).version === heldVersion,
    JSON.stringify(report.summaryHold),
  );
  await rm(holdSummary, { force: true });
  const caughtUp = await waitFor(
    "the held summary to finish",
    () => channels().store.summary(channelId).version > heldVersion,
  );
  pass("The held summary is saved for the next turn", caughtUp);

  const runOf = (requestId: string) => {
    const roots = new Set(
      channels()
        .store.tasks(channelId)
        .filter((task) => task.requestMessageId === requestId)
        .map((task) => task.rootTaskId),
    );
    const ids = new Set(
      channels()
        .store.tasks(channelId)
        .filter((task) => roots.has(task.rootTaskId))
        .map((task) => task.id),
    );
    return new Set(
      messages(channelId)
        .filter((message) => message.id === requestId || (message.taskId !== null && ids.has(message.taskId)))
        .map((message) => message.id),
    );
  };
  const requestOf = (text: string) => {
    const found = messages(channelId).find((message) => message.message.text === text);
    assert.ok(found, `The request "${text}" is not stored.`);
    return found;
  };
  await send(channelId, lead.id, "SECRET: the old key rotation notes.");
  const secretRun = runOf(requestOf("SECRET: the old key rotation notes.").id);
  const windowStart = new Date(
    Math.max(...messages(channelId).map((message) => Date.parse(message.message.createdAt))) + 1,
  ).toISOString();
  await waitFor("the audit window to start", () => Date.now() > Date.parse(windowStart));
  await send(channelId, lead.id, "AUDIT: the build passed.");
  await send(channelId, lead.id, "PRIVATE: the hiring notes.");
  const privateRequest = requestOf("PRIVATE: the hiring notes.");
  const privateRun = runOf(privateRequest.id);
  const hidden = new Set([...secretRun, ...privateRun]);
  const privateRoots = new Set(
    channels()
      .store.tasks(channelId)
      .filter((task) => task.parentTaskId === null && task.requestMessageId === privateRequest.id)
      .map((task) => task.id),
  );
  const scopedMemory = channels().memories.saveFromTool(
    channelId,
    "SCOPED-MEMORY: the hiring budget.",
    randomUUID(),
    randomUUID(),
  );
  await rm(release, { force: true });
  const beforeScoped = packets().length;
  await runCauseEffect(
    channels().handoff({
      operationId: randomUUID(),
      channelId,
      senderAgentId: lead.id,
      text: "HOLD: check the transcript of the day.",
      recipientAgentIds: [tester.id],
      sourcePaths: [],
      historyScope: { after: windowStart, excludeTaskIds: [privateRequest.id] },
    }),
  );
  const scopedPacket = await waitFor(
    "the packet of the scoped request",
    () =>
      packets()
        .slice(beforeScoped)
        .find((entry) => entry.text.includes("HOLD: check the transcript of the day."))?.text,
  );
  const scopedRequest = requestOf("HOLD: check the transcript of the day.");
  const storedScope = channels()
    .store.tasks(channelId)
    .find((task) => task.requestMessageId === scopedRequest.id)?.historyScope;
  pass(
    "send_to_channel stores the history scope on the request task",
    storedScope?.after === windowStart &&
      storedScope.excludedTaskIds?.length === privateRoots.size &&
      storedScope.excludedTaskIds.every((id) => privateRoots.has(id)),
    JSON.stringify(storedScope),
  );
  pass(
    "The scoped packet has the messages in the window",
    scopedPacket.includes("AUDIT: the build passed.") &&
      scopedPacket.includes("This request limits the channel history to this scope"),
  );
  pass(
    "The scoped packet has no message before the window and no excluded run",
    !scopedPacket.includes("SECRET:") &&
      !scopedPacket.includes("PRIVATE:") &&
      !scopedPacket.includes(SUMMARY_TEXT) &&
      !scopedPacket.includes("SCOPED-MEMORY:") &&
      scopedPacket.includes("This request leaves out the saved channel memories.") &&
      rows(transcript(scopedPacket)).every((row) => !hidden.has(row.id)),
  );
  const scopedAssignment = await waitFor("the open scoped turn", () =>
    channels()
      .store.assignments(channelId)
      .find(
        (item) =>
          item.agentId === tester.id &&
          item.turnId &&
          channels()
            .store.tasks(channelId)
            .some(
              (task) =>
                task.id === item.taskId && task.requestMessageId === scopedRequest.id && task.state === "running",
            ),
      ),
  );
  const scopedTurn = scopedAssignment.turnId ?? "";
  const scopedHistory = (args: Record<string, string | number | string[]>) =>
    runCauseEffect(channels().tool(channelId, tester.id, scopedTurn, randomUUID(), "channel_history", args));
  const refusal = (args: Record<string, string | number | string[]>) =>
    scopedHistory(args).then(
      () => null,
      (error: unknown) => String(error),
    );
  const memoryStore = channels().memories;
  const fillers: string[] = [];
  while (memoryStore.count(channelId) < INPUT_LIMITS.channelMemories)
    fillers.push(
      memoryStore.saveFromTool(channelId, `FILLER-MEMORY ${fillers.length}`, scopedTurn, `filler:${fillers.length}`).id,
    );
  const scopedRemember = (args: { text: string; forgetMemoryIds?: string[] }) =>
    runCauseEffect(channels().tool(channelId, tester.id, scopedTurn, randomUUID(), "channel_remember", args)).then(
      (result) => JSON.stringify(result),
    );
  const forgetRefusal = await scopedRemember({
    text: "SCOPED-NEW: a new fact.",
    forgetMemoryIds: fillers.slice(0, 1),
  });
  const fullRefusal = await scopedRemember({ text: "SCOPED-NEW: a new fact." });
  pass(
    "channel_remember in a scoped request at the cap forgets no memory and lists no ids",
    forgetRefusal.includes('"accepted":false') &&
      fullRefusal.includes("leaves out the saved memories, so do not forget any") &&
      fillers.every((id) => !fullRefusal.includes(id) && memoryStore.get(channelId, id) !== null) &&
      memoryStore.count(channelId) === INPUT_LIMITS.channelMemories,
    `${forgetRefusal} ${fullRefusal}`.slice(0, 400),
  );
  for (const id of fillers) memoryStore.delete(channelId, id);
  const scopedPage = await scopedHistory({});
  assert.ok(isPage(scopedPage), "channel_history gave no scoped page.");
  pass(
    "channel_history in a scoped request gives only the scope and the request",
    scopedPage.messages.some((message) => message.message.text === "AUDIT: the build passed.") &&
      scopedPage.messages.some((message) => message.id === scopedRequest.id) &&
      scopedPage.messages.every(
        (message) => !hidden.has(message.id) && Date.parse(message.message.createdAt) >= Date.parse(windowStart),
      ),
    scopedPage.messages.map((message) => message.message.text.slice(0, 40)).join(" | "),
  );
  const secretRequest = requestOf("SECRET: the old key rotation notes.");
  pass(
    "channel_history in a scoped request does not read a message out of the scope",
    (await refusal({ messageId: secretRequest.id })) !== null &&
      (await refusal({ messageId: privateRequest.id })) !== null,
  );
  const auditRequest = requestOf("AUDIT: the build passed.");
  const onlyAudit = await scopedHistory({ taskIds: [auditRequest.id] });
  assert.ok(isPage(onlyAudit), "channel_history gave no page for taskIds.");
  pass(
    "taskIds keeps only the named runs",
    onlyAudit.messages.length > 0 && onlyAudit.messages.every((message) => runOf(auditRequest.id).has(message.id)),
    onlyAudit.messages.map((message) => message.message.text.slice(0, 40)).join(" | "),
  );
  const windowEnd = scopedRequest.message.createdAt;
  const beforeRequest = await scopedHistory({ before: windowEnd });
  assert.ok(isPage(beforeRequest), "channel_history gave no page for before.");
  pass(
    "before keeps only older messages, inside the scope of the request",
    beforeRequest.messages.some((message) => message.id === auditRequest.id) &&
      beforeRequest.messages.every(
        (message) => Date.parse(message.message.createdAt) < Date.parse(windowEnd) && !hidden.has(message.id),
      ),
    beforeRequest.messages.map((message) => message.message.text.slice(0, 40)).join(" | "),
  );
  await send(channelId, lead.id, "PRIVATE: more hiring notes.", privateRequest.id, true);
  const continuedPrivate = requestOf("PRIVATE: more hiring notes.");
  await waitFor("the continued private run to end", () =>
    channels()
      .store.tasks(channelId)
      .some(
        (task) =>
          privateRoots.has(task.id) &&
          task.requestMessageId === continuedPrivate.id &&
          ["completed", "failed", "cancelled"].includes(task.state),
      ),
  );
  const privateIds = new Set(
    channels()
      .store.tasks(channelId)
      .filter((task) => privateRoots.has(task.rootTaskId))
      .map((task) => task.id),
  );
  const privateMessages = new Set(
    messages(channelId)
      .filter((message) => message.taskId !== null && privateIds.has(message.taskId))
      .map((message) => message.id),
  );
  const afterContinue = await scopedHistory({});
  const stillExcluded = await scopedHistory({ excludeTaskIds: [privateRequest.id] });
  assert.ok(
    isPage(afterContinue) && isPage(stillExcluded),
    "channel_history gave no page after the private run continued.",
  );
  pass(
    "A person who continues an excluded run does not bring it into the scope",
    privateMessages.has(continuedPrivate.id) &&
      [...afterContinue.messages, ...stillExcluded.messages].every((message) => !privateMessages.has(message.id)),
    afterContinue.messages.map((message) => message.message.text.slice(0, 40)).join(" | "),
  );
  const emptyLists = await scopedHistory({ taskIds: [], excludeTaskIds: [] });
  assert.ok(isPage(emptyLists), "channel_history gave no page for empty lists.");
  pass(
    "channel_history accepts empty taskIds and excludeTaskIds",
    emptyLists.messages.length === afterContinue.messages.length,
  );
  pass(
    "channel_history refuses a bad time, a reversed window and an unknown run",
    (await refusal({ after: "yesterday" })) !== null &&
      (await refusal({ after: windowStart, before: windowStart })) !== null &&
      (await refusal({ taskIds: ["no-such-run"] })) !== null,
  );
  writeFileSync(release, "");
  await settled(channelId);
  channels().memories.deleteByText(channelId, scopedMemory.text);

  const roomId = randomUUID();
  const store = channels().store;
  await runCauseEffect(
    channels().command(
      {
        type: "save",
        operationId: randomUUID(),
        channelId: roomId,
        draft: {
          name: "long-room",
          title: "",
          instructions: "",
          members: [{ agentId: lead.id }],
          leadAgentId: lead.id,
        },
      },
      PERSON,
    ),
  );
  store.update(store.get(roomId), {
    messages: Array.from({ length: 20 }, (_, index) => ({
      id: `long-room-${index + 1}`,
      channelId: roomId,
      taskId: null,
      author: { kind: "member", ...PERSON },
      sequence: 0,
      superseded: false,
      message: {
        id: `long-room-${index + 1}`,
        text: `Fact ${index + 1}.`,
        author: "user",
        source: "user",
        createdAt: new Date().toISOString(),
        status: "completed",
      },
    })),
  });
  const restores: NonNullable<typeof report.summaryRestores> = [];
  report.summaryRestores = restores;
  const change = (name: string, sequence: number, apply: (message: ChannelMessage) => void) => {
    const message = messages(roomId).find((item) => item.sequence === sequence);
    assert.ok(message, `The room has no message ${sequence}.`);
    const from = store.summary(roomId);
    apply(message);
    const to = store.summary(roomId);
    restores.push({
      name,
      changed: sequence,
      from: from.throughSequence,
      to: to.throughSequence,
      version: to.version,
    });
    return { from, to };
  };
  const edit = (message: ChannelMessage) =>
    void store.update(store.get(roomId), {
      messages: [{ ...message, message: { ...message.message, text: `${message.message.text} Edited.` } }],
    });
  const remove = (message: ChannelMessage) => void store.deleteMessage(store.get(roomId), message);
  const summarizeThrough = (...ends: number[]) => {
    for (const throughSequence of ends)
      store.saveSummary(roomId, {
        version: store.summary(roomId).version + 1,
        throughSequence,
        text: `Summary through ${throughSequence}.`,
      });
  };
  const hasSummary = (throughSequence: number) =>
    store.summary(roomId).throughSequence === throughSequence &&
    store.summary(roomId).text === (throughSequence ? `Summary through ${throughSequence}.` : "");

  summarizeThrough(5, 10, 15, 20);
  const recent = change("edit", 18, edit);
  pass("An edit goes back to the newest summary before the message", hasSummary(15));
  pass("The restored summary has a new version", recent.to.version > recent.from.version);
  change("second edit", 12, edit);
  pass("A second edit goes back further", hasSummary(10));
  summarizeThrough(16);
  change("edit after a restore", 16, edit);
  pass("An edit does not bring back a summary with the text from before an older edit", hasSummary(10));
  change("deletion", 7, remove);
  pass("A deletion goes back to the newest summary before the message", hasSummary(5));
  summarizeThrough(10, 15, 20);
  const together = messages(roomId).filter((item) => item.sequence === 17 || item.sequence === 13);
  store.update(store.get(roomId), {
    messages: together.reverse().map((item) => ({ ...item, message: { ...item.message, text: "Edited together." } })),
  });
  pass("Two changed messages go back to before the older one", hasSummary(10));
  const rebuilt = JSON.stringify(store.summary(roomId));
  store.rebuild(roomId);
  pass("A rebuild gives the same summary", JSON.stringify(store.summary(roomId)) === rebuilt);
  change("edit of the first message", 1, edit);
  pass("An edit before each summary starts from the first message", hasSummary(0));
  summarizeThrough(15);
  change("edit after a full reset", 9, edit);
  pass("A summary from before a full reset does not come back", hasSummary(0));

  summarizeThrough(5, 10);
  await runCauseEffect(channels().clearContext(roomId, PERSON, { busy: () => false, end: () => Effect.void }));
  change("deletion before New chat", 8, remove);
  pass("A deletion before New chat does not bring back the cleared summary", hasSummary(0));

  const freshId = randomUUID();
  await runCauseEffect(
    channels().command(
      {
        type: "save",
        operationId: randomUUID(),
        channelId: freshId,
        draft: {
          name: "fresh-room",
          title: "",
          instructions: "",
          members: [{ agentId: lead.id }, { agentId: tester.id }],
          leadAgentId: lead.id,
        },
      },
      PERSON,
    ),
  );
  const sessionOf = (packet: string) =>
    packets().findLast((entry) => entry.text === packet)?.threadId ?? assert.fail("The packet has no session.");
  const publicThread = (agentId: string) => store.context(freshId, agentId).threadId;
  const liveSession = (agentId: string) =>
    database.activeProviderSession(publicThread(agentId), "codex")?.externalSessionId ?? null;
  const lastToolResult = () => turnLogs().findLast((entry) => entry.method === "tool/result")?.text ?? "";

  const testerSession = sessionOf(await send(freshId, tester.id, "Say one word."));
  const earlierSession = sessionOf(await send(freshId, lead.id, "Say one word."));
  const requestSession = sessionOf(await send(freshId, lead.id, "FRESH"));
  pass("A channel member may ask for a new context", lastToolResult().includes("requested"), lastToolResult());
  pass("The task that asks keeps its session", requestSession === earlierSession);
  await waitFor("the channel session of the member to end", () => liveSession(lead.id) === null);
  pass("The other member keeps its session", liveSession(tester.id) === testerSession);
  pass("The channel shows no context reset", store.contextResetSequence(freshId) === 0);
  const freshPacket = await send(freshId, lead.id, "Say one more word.");
  pass("The next task starts in a new session", sessionOf(freshPacket) !== earlierSession);
  pass(
    "The new session gets the complete packet with the recent messages",
    freshPacket.includes(CHANNEL_RULE) && transcript(freshPacket).includes("Say one word."),
  );

  const beforeAssign = sessionOf(freshPacket);
  const memberTurns = () =>
    turnLogs()
      .filter((entry) => entry.turnId && !entry.method && entry.threadId !== testerSession)
      .map((entry) => entry.threadId);
  const turnsBefore = memberTurns().length;
  await send(freshId, lead.id, `FRESH ASSIGN ${tester.id}`);
  const waitingTurns = memberTurns().slice(turnsBefore);
  pass(
    "A task that waits for a teammate keeps its session until it ends",
    waitingTurns.length === 2 && waitingTurns.every((threadId) => threadId === beforeAssign),
    JSON.stringify(waitingTurns),
  );
  await waitFor("the session to end after the waiting task", () => liveSession(lead.id) === null);

  const turnsBeforeRetry = memberTurns().length;
  await send(freshId, lead.id, "FRESH EMPTY");
  const retriedTurns = memberTurns().slice(turnsBeforeRetry);
  pass(
    "A task that runs again after an empty answer keeps its session until it ends",
    retriedTurns.length === 2 && retriedTurns[0] === retriedTurns[1],
    JSON.stringify(retriedTurns),
  );
  await waitFor("the session to end after the second run", () => liveSession(lead.id) === null);

  const heldSession = sessionOf(await send(freshId, lead.id, "FRESH HOLD", null, true));
  await waitFor("the request of the held task", () =>
    turnLogs().some((entry) => entry.method === "tool/result" && entry.threadId === heldSession),
  );
  const heldTask = await waitFor("the held task", () =>
    store.tasks(freshId).find((task) => task.instruction.includes("FRESH HOLD") && task.state === "running"),
  );
  await runCauseEffect(
    channels().command(
      { type: "stop", operationId: randomUUID(), channelId: freshId, taskId: heldTask.id, recipientAgentId: null },
      PERSON,
    ),
  );
  await settled(freshId);
  const afterStop = await send(freshId, lead.id, "Say one word after the stop.");
  pass("A stopped task ends the request", sessionOf(afterStop) === heldSession);

  await runCauseEffect(agents.updateAgent({ agentId: lead.id, allowNewChat: false }));
  const refusedSession = sessionOf(await send(freshId, lead.id, "FRESH"));
  pass("The agent setting refuses the request", lastToolResult().includes("not allowed"), lastToolResult());
  pass(
    "A refused request keeps the session",
    sessionOf(await send(freshId, lead.id, "Say the last word.")) === refusedSession,
  );

  const helper = await create("Helper");
  const heldId = randomUUID();
  await runCauseEffect(
    channels().command(
      {
        type: "save",
        operationId: randomUUID(),
        channelId: heldId,
        draft: {
          name: "held-room",
          title: "",
          instructions: "",
          members: [lead, tester, helper].map((agent) => ({ agentId: agent.id })),
          leadAgentId: lead.id,
        },
      },
      PERSON,
    ),
  );
  const heldTaskOf = (id: string) => store.tasks(heldId).find((task) => task.id === id) ?? assert.fail("No task.");
  const taskCommand = (type: "stop" | "resume" | "cancel", taskId: string) =>
    runCauseEffect(
      channels().command(
        { type, operationId: randomUUID(), channelId: heldId, taskId, recipientAgentId: null },
        PERSON,
      ),
    );
  const resets = {
    "New conversation": () => runCauseEffect(agents.clearChannelContext(heldId, PERSON)),
    "Delete history": () => runCauseEffect(agents.deleteChannelHistory(heldId)),
  };
  const resetRefusal = (reset: () => Promise<unknown>) =>
    reset().then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
  const noTurnRuns = () =>
    waitFor(
      "the channel turns to end",
      () =>
        !channels().compactionBlocked(heldId) &&
        [lead, tester, helper].every(
          (agent) => !database.readActiveTurnId(agent.id, store.context(heldId, agent.id).threadId),
        ),
    );
  const handOff = async (
    text: string,
    targets: readonly string[],
    attachmentDraftIds: string[] = [],
    startedCount = targets.length,
  ) => {
    await rm(release, { force: true });
    const known = new Set(store.tasks(heldId).map((task) => task.id));
    await runCauseEffect(
      channels().command(
        {
          type: "send",
          operationId: randomUUID(),
          channelId: heldId,
          text: `${text} ${targets.join(" ")}`,
          recipientAgentId: lead.id,
          replyToMessageId: null,
          attachmentDraftIds,
        },
        PERSON,
      ),
    );
    const added = () => store.tasks(heldId).filter((task) => !known.has(task.id));
    const parent = await waitFor("the request to wait", () =>
      added().find((task) => task.parentTaskId === null && task.state === "waiting"),
    );
    const children = await waitFor("the subtasks to start", () => {
      const all = added().filter((task) => task.parentTaskId === parent.id);
      const started = all.filter((task) => task.state !== "queued").length;
      return all.length === targets.length && started === startedCount && all;
    });
    return { parent, children };
  };
  const stop = async (taskId: string) => {
    await taskCommand("stop", taskId);
    await waitFor("the subtask to stop", () => heldTaskOf(taskId).state === "paused");
  };
  const EARLIER = "The earlier chat names the harbor.";
  const FILE = "harbor-note.txt";

  for (const [kind, childState] of [
    ["HOLD", "paused"],
    ["FAIL", "failed"],
  ] as const)
    for (const [name, reset] of Object.entries(resets)) {
      const label = `${name} with a ${childState} subtask`;
      await send(heldId, lead.id, EARLIER);
      const notePath = join(root, FILE);
      await writeFile(notePath, "The harbor opens at nine.");
      const drafts = await runCauseEffect(mailbox.prepareAttachments([notePath]));
      const before = packets().length;
      const { parent, children } = await handOff(
        `HANDOFF ${kind} ${name.replace(" ", "-")}`,
        [tester.id],
        drafts.map((draft) => draft.id),
      );
      const [child = assert.fail("No subtask.")] = children;
      const firstPacket = packets()[before]?.text ?? "";
      pass(`${label}: the first turn has the file`, firstPacket.includes(FILE), firstPacket.slice(0, 2_000));
      if (kind === "HOLD") await stop(child.id);
      else await waitFor("the subtask to fail", () => heldTaskOf(child.id).state === "failed");
      await noTurnRuns();
      const refused = await resetRefusal(reset);
      pass(`${label} works`, refused === null, refused ?? undefined);
      pass(
        `${label} keeps the tasks`,
        heldTaskOf(parent.id).state === "waiting" && heldTaskOf(child.id).state === childState,
      );
      const continuedFrom = packets().length;
      writeFileSync(release, "");
      await taskCommand("resume", child.id);
      await settled(heldId);
      const continued = packets()
        .slice(continuedFrom)
        .map((entry) => entry.text);
      pass(
        `${label}: Continue completes the subtask and its request`,
        [parent.id, child.id].every((id) => heldTaskOf(id).state === "completed") && continued.length === 2,
        JSON.stringify(continued.length),
      );
      pass(
        `${label}: Continue uses the task text without the earlier chat`,
        continued[0]?.includes(`${kind} one part.`) === true &&
          continued[1]?.includes(`HANDOFF ${kind}`) === true &&
          continued.every((packet) => !packet.includes(EARLIER)),
      );
      if (name === "Delete history")
        pass(
          `${label}: Continue gets no deleted file`,
          continued.every((packet) => !packet.includes(FILE)),
        );
    }

  for (const [kind, firstState] of [
    ["HOLD", "paused"],
    ["FAIL", "failed"],
  ] as const)
    for (const [name, reset] of Object.entries(resets)) {
      const label = `${name} with a subtask behind a ${firstState} subtask`;
      const { parent, children } = await handOff(
        `HANDOFF CHAIN-${kind} ${name.replace(" ", "-")}`,
        [tester.id, helper.id],
        [],
        1,
      );
      const first = children.find((task) => task.ownerAgentId === tester.id) ?? assert.fail("No subtask.");
      const behind = children.find((task) => task.ownerAgentId === helper.id) ?? assert.fail("No subtask.");
      assert.deepEqual(behind.dependencies, [first.id]);
      if (kind === "HOLD") {
        pass(
          `${label}: refused while the first one runs`,
          (await resetRefusal(reset))?.startsWith("Wait until") === true,
        );
        await stop(first.id);
      } else await waitFor("the subtask to fail", () => heldTaskOf(first.id).state === "failed");
      await noTurnRuns();
      const refused = await resetRefusal(reset);
      pass(`${label} works`, refused === null, refused ?? undefined);
      const states = () => [parent, first, behind].map((task) => heldTaskOf(task.id).state);
      pass(`${label} keeps the tasks`, states().join() === ["waiting", firstState, "queued"].join(), states().join());
      writeFileSync(release, "");
      await taskCommand("resume", first.id);
      await settled(heldId);
      pass(
        `${label}: Continue completes all of them`,
        states().every((state) => state === "completed"),
        states().join(),
      );
    }

  const cancelled = await handOff("HANDOFF HOLD cancel", [tester.id]);
  const [cancelledChild = assert.fail("No subtask.")] = cancelled.children;
  await stop(cancelledChild.id);
  await noTurnRuns();
  pass("New conversation works before Cancel task", (await resetRefusal(resets["New conversation"])) === null);
  await taskCommand("cancel", cancelledChild.id);
  pass(
    "Cancel task still ends the held request",
    [cancelled.parent.id, cancelledChild.id].every((id) => heldTaskOf(id).state === "cancelled"),
  );

  const mixed = await handOff("HANDOFF HOLD sibling", [tester.id, helper.id]);
  const testerPart = mixed.children.find((task) => task.ownerAgentId === tester.id) ?? assert.fail("No subtask.");
  const helperPart = mixed.children.find((task) => task.ownerAgentId === helper.id) ?? assert.fail("No subtask.");
  await stop(testerPart.id);
  for (const [name, reset] of Object.entries(resets))
    pass(
      `${name} waits while another subtask runs`,
      heldTaskOf(helperPart.id).state === "running" && (await resetRefusal(reset))?.startsWith("Wait until") === true,
    );
  await stop(helperPart.id);
  await noTurnRuns();
  const timedRetry = { attempt: 1, limit: 3, at: Date.now() + 600_000 };
  store.update(store.get(heldId), { tasks: [{ ...heldTaskOf(mixed.parent.id), retry: timedRetry }] });
  for (const [name, reset] of Object.entries(resets))
    pass(`${name} waits for a timed retry`, (await resetRefusal(reset))?.startsWith("Wait until") === true);
  store.update(store.get(heldId), { tasks: [{ ...heldTaskOf(mixed.parent.id), retry: undefined }] });
  await taskCommand("cancel", testerPart.id);
  await settled(heldId);

  const folder = (name: string) => {
    const path = join(root, "folders", name);
    mkdirSync(path, { recursive: true });
    return path;
  };
  const ownFolder = folder("own");
  const sharedFolders = [folder("alpha"), folder("beta")];
  const [alphaFolder = "", betaFolder = ""] = sharedFolders;
  const folderRoom = async (name: string, path: string) => {
    const id = randomUUID();
    await runCauseEffect(
      channels().command(
        {
          type: "save",
          operationId: randomUUID(),
          channelId: id,
          draft: { name, title: "", instructions: "", members: [{ agentId: tester.id }], leadAgentId: tester.id },
        },
        PERSON,
      ),
    );
    await runCauseEffect(channels().setFolders(id, [path]));
    return id;
  };
  const alphaRoom = await folderRoom("alpha-room", alphaFolder);
  const betaRoom = await folderRoom("beta-room", betaFolder);
  const turnWith = (text: string) =>
    waitFor(`the turn "${text}"`, () =>
      turnLogs().findLast(
        (entry) => entry.turnId && entry.text.includes(text) && !entry.text.startsWith("OpenBot thread title."),
      ),
    );
  const testerIdle = () =>
    waitFor("the member to finish", () =>
      agents
        .listQueue(tester.id)
        .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status)),
    );
  const instructionsOf = (threadId: string) =>
    turnLogs().find((entry) => entry.method === "thread/start" && entry.threadId === threadId)?.instructions ?? "";
  const gets = (turn: TurnLog, paths: readonly string[]) =>
    [ownFolder, ...sharedFolders].every(
      (path) =>
        turn.roots?.includes(path) === paths.includes(path) &&
        turn.writableRoots?.includes(path) === paths.includes(path) &&
        instructionsOf(turn.threadId).includes(path) === paths.includes(path),
    );
  const askOwnChat = async (text: string) => {
    await runCauseEffect(agents.sendMessage({ agentId: tester.id, text }));
    const turn = await turnWith(text);
    await testerIdle();
    return turn;
  };
  const askChannel = async (id: string, text: string) => {
    await send(id, tester.id, text);
    return turnWith(text);
  };
  await runCauseEffect(agents.updateAgent({ agentId: tester.id, access: "workspace", additionalFolders: [ownFolder] }));

  const alphaTurn = await askChannel(alphaRoom, "List the alpha files.");
  pass("A channel turn gets the folders of its channel and of the agent", gets(alphaTurn, [ownFolder, alphaFolder]));
  const betaTurn = await askChannel(betaRoom, "List the beta files.");
  pass("Another channel gets only its own folders", gets(betaTurn, [ownFolder, betaFolder]));
  const alphaThread = randomUUID();
  await runCauseEffect(
    channels().threadCommand(
      {
        type: "create",
        operationId: randomUUID(),
        threadId: alphaThread,
        channelId: alphaRoom,
        title: "Alpha thread",
      },
      PERSON,
    ),
  );
  const alphaThreadTurn = await askChannel(alphaThread, "List the alpha files in the thread.");
  pass("A thread of a channel gets the folders of the channel", gets(alphaThreadTurn, [ownFolder, alphaFolder]));
  const ownTurn = await askOwnChat("Tell me about an unrelated topic.");
  pass("The own chat gets no channel folder", gets(ownTurn, [ownFolder]), JSON.stringify(ownTurn));
  await runCauseEffect(agents.startTask({ agentId: tester.id, text: "Look at another unrelated topic." }));
  const threadTurn = await turnWith("Look at another unrelated topic.");
  await testerIdle();
  pass("A side thread gets no channel folder", gets(threadTurn, [ownFolder]), JSON.stringify(threadTurn));
  const alphaAgain = await askChannel(alphaRoom, "List the alpha files again.");
  pass("The channel keeps its folders after the own chat", gets(alphaAgain, [ownFolder, alphaFolder]));
  pass("The own chat and the channel keep their sessions", alphaAgain.threadId === alphaTurn.threadId);
  const testerAgent = agents.listAgents().find((agent) => agent.id === tester.id) ?? assert.fail("No tester.");
  pass(
    "Files of each channel folder still open for the agent",
    sharedFolders.every((path) => effectiveAgentFolders(testerAgent).includes(path)),
  );
  await runCauseEffect(channels().setFolders(alphaRoom, []));
  pass(
    "A channel with no folders gives none",
    gets(await askChannel(alphaRoom, "List the files after the removal."), [ownFolder]),
  );

  const pausedRoom = await folderRoom("paused-room", alphaFolder);
  const pausedRequests = () => summaryInputs().filter((entry) => entry.text.includes("Paused note")).length;
  const pausedNote = (index: number) => `Paused note ${index}: ${"the draft needs one more check. ".repeat(180)}`;
  const failures: string[] = [];
  const stopTee = teeLogLines(["agent-service"], (line) => {
    if (line.includes("A background channel summary failed.")) failures.push(line);
  });
  const realNow = Date.now;
  try {
    await writeFile(failSummary, "");
    for (let index = 0; index < 8 && pausedRequests() === 0; index++)
      await send(pausedRoom, tester.id, pausedNote(index));
    await waitFor("the first failed summary", () => failures.length === 1);
    const firstFailure = failures[0] ?? "";
    pass(
      "A failed summary logs the provider's error, with secrets masked",
      firstFailure.includes("The summary connection closed.") &&
        !firstFailure.includes(SAVED_SECRET) &&
        !firstFailure.includes(KNOWN_KEY) &&
        firstFailure.includes('"pauseMs":60000'),
      firstFailure,
    );
    const requestsAtPause = pausedRequests();
    await send(pausedRoom, tester.id, "Check the draft once.");
    await send(pausedRoom, tester.id, "Check the draft twice.");
    pass(
      "A failed summary does not start again at the next turns",
      pausedRequests() === requestsAtPause && failures.length === 1,
      `${requestsAtPause} -> ${pausedRequests()}`,
    );
    Date.now = () => realNow() + 61_000;
    await send(pausedRoom, tester.id, "Check the draft after a minute.");
    await waitFor("the second failed summary", () => failures.length === 2);
    pass(
      "The summary starts again after the pause, and the next pause is longer",
      pausedRequests() === requestsAtPause + 1 && failures[1]?.includes('"pauseMs":300000') === true,
      failures[1],
    );
    await rm(failSummary, { force: true });
    Date.now = () => realNow() + 7 * 60_000;
    await send(pausedRoom, tester.id, "Check the draft after the long pause.");
    pass(
      "The summary is saved after the provider recovers",
      await waitFor("the summary after the pause", () => channels().store.summary(pausedRoom).text === SUMMARY_TEXT),
    );
  } finally {
    Date.now = realNow;
    stopTee();
  }
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  report.notices = events.map(({ code, message }) => ({ code, message }));
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
