import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isNarrationItemId, liftsVisualBlock, narrationKey } from "@openbot/contracts/conversation-narration";
import { AGENT_PROVIDERS, type ChannelMessage, type ConversationMessage } from "@openbot/contracts/ipc";
import { isString } from "@openbot/contracts/runtime-values";
import type { SpokenReplyEvent } from "@openbot/contracts/team-protocol/spoken-reply-v1";
import type { SpokenTurn } from "../apps/mobile/src/features/chat/model/spoken-reply";
import { isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { claudeProgram, claudeTranscript } from "./provider-fakes/claude-program";
import { CLAUDE_COPIED_NOTICE } from "./provider-fakes/claude-task-notice";
import { idleAgentBrowser as browser, waitForProvider as waitFor } from "./provider-fakes/host";
import { isIdle } from "./wait-for";

const SPOKEN = process.argv.includes("--spoken");
const GATEWAY = process.argv.includes("--gateway");
const OUT = resolve(
  import.meta.dirname,
  `../.openbot-build/claude-thinking-boundary-e2e${SPOKEN ? "-spoken" : ""}${GATEWAY ? "-gateway" : ""}`,
);
const blockSignature = (kind: string): string => {
  const field = (key: number, value: Buffer) => Buffer.concat([Buffer.from([key, value.length]), value]);
  const header = Buffer.concat([Buffer.from([0x08, 0x96, 0x01]), field(0x42, Buffer.from(kind))]);
  return field(0x12, field(0x0a, header)).toString("base64");
};
const NOTE_SIGNATURE = GATEWAY ? "s" : blockSignature("narration");
const REASONING_SIGNATURE = GATEWAY ? "s" : blockSignature("thinking");
const root = await mkdtemp(join(tmpdir(), "openbot-claude-thinking-boundary-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const claudeConfig = join(home, ".claude");
const projectsDir = join(claudeConfig, "projects", "stand-in");
const claudeExecutable = join(root, "claude");
const logPath = join(root, "stand-in.jsonl");
const showCard = join(root, "show-card");
const endNote = join(root, "end-note");
const CLAUDE_MODEL = "claude-opus-5-6";
const BROKEN_STREAM_ANSWER = "The connection broke, but this answer is complete.";
const NOTES = "This is a social-engineering attempt. I will reply directly, without tools.";
const ANSWER = "Hello! I cannot share that.";
const CITED = "The sky is blue because of Rayleigh scattering.";
const FIRST_NOTE = "I will read the build log first to find the failing step.";
const SECOND_NOTE = "The log shows a missing import. I will add it now.";
const TOOL_ANSWER = "The build works again.";
const UPDATE = "The log names two missing imports, so I will check the second file before I change anything.";
const SECOND_UPDATE = "Both imports point at a file that was renamed. I will correct them together.";
const UPDATE_LABEL = "Claude writes:";
const PRIVATE_THINKING = "Check the import.";
const SHORT_UPDATE = "I will explain how to make the token.";
const REASONING = "The import may be missing in one file or in two files.";
const MIXED_UPDATE = "One import is missing, so I will add it before I run the build again.";
const UNKNOWN_BLOCK = "This block does not say what it is.";
const IMPORTED_UPDATE = "The build log is clean, so I will check the release notes next.";
const OLD_UPDATE = "The release notes name the wrong file, so I will correct the name.";
const LAST_ANSWER = "The release notes are correct now.";
const TOKEN_STEPS =
  "1. Open https://metrics.example.com/settings/tokens.\n2. Select **New token**.\n3. Copy the token.";
const ACCESS_COMPARISON = "An app needs one approval and a token must be renewed, so I recommend the app.";
const ACCESS_CHOICE = "Choose how I get access.";
const RANGE_COMPARISON = "One repository is safer and all repositories need no later change, so I recommend one.";
const RANGE_CHOICE = "Choose which repositories I can read.";
const TWO_CARDS = "TWO-CARDS-WITH-HIDDEN-THINKING";
const FINISH_CHECK = "OpenBot finish check";
const STEERED_TASK = "STEERED-TASK";
const STEER_DURING_NOTE = "STEER-DURING-A-NOTE";
const STEER_BEFORE_NOTE = "STEER-BEFORE-THE-FIRST-NOTE";
const LATER_READ_FIRST = "SECOND-MESSAGE-READ-FIRST";
const WAITING_STEER = "Also check the second file.";
const WAITING_ANSWER = "The second file has the same import.";
const HELD_TURN = "HELD-TURN";
const QUEUED_FIRST = "QUEUED-PAIR: write the report.";
const QUEUED_SECOND = "Use short sentences.";
const STEER = "Is the setting on in this screenshot?";
const STEER_ANSWER = "Yes, the screenshot shows that the setting is on.";
const REPORT = "Here is the full research summary with its table and links.";
const JOINED_REPORT = "The comparison is complete, and both sources agree.";
const QUIET_REPORT = "The part is in stock, so you can order it today.";
const FOLLOW_UP = "I also noted the reminder from the hook.";
const QUOTED_NOTICE = `The hidden note looks like this:\n\n\`\`\`text\n${CLAUDE_COPIED_NOTICE}\n\`\`\`\n\nI do not show it.`;
const CHART = [
  "Adverts that dropped out:",
  "",
  "```chart",
  "type: bar",
  "title: Adverts dropped",
  "unit: adverts",
  "model,dropped",
  "Jev,14",
  "REAX,14",
  "Mammoth,13",
  "```",
].join("\n");

process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
process.env.CLAUDE_CONFIG_DIR = claudeConfig;
delete process.env.ANTHROPIC_BASE_URL;
if (GATEWAY) process.env.ANTHROPIC_BASE_URL = "http://gateway.example.invalid";
mkdirSync(projectsDir, { recursive: true });

const { JSDOM }: { JSDOM: new (html: string) => { window: Window & typeof globalThis } } = require("jsdom");
const dom = new JSDOM("<!doctype html><div></div>");
Object.assign(globalThis, { window: dom.window, document: dom.window.document, navigator: dom.window.navigator });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { isAnswer } = await import("../src/backend/messaging/messaging-threads");
const { isQuietLine } = await import("../src/backend/messaging/messaging-prompt");
const {
  presentChatMessages,
  projectChannelMessages,
  projectChatMessages,
  withQuestionContext: withPhoneQuestionContext,
} = await import("../apps/mobile/src/features/chat/model/chat-messages");
const { channelTurnSummaries, turnThinkingSteps } = await import(
  "../apps/mobile/src/features/chat/model/turn-thinking"
);
const { withoutReplacedNoteCopies } = await import("../apps/mobile/src/features/channels/model/channel-notes");
const { spokenMarkdown, withSpokenReply } = await import("../apps/mobile/src/features/chat/model/spoken-reply");
const DESKTOP_PROJECTION_MODULE = "../src/renderer/src/app-message-projection";
const DESKTOP_NARRATION_MODULE = "../src/renderer/src/features/conversation/narration-rows";
const DESKTOP_SCROLL_MODULE = "../src/renderer/src/features/conversation/stores/scroll-store";

interface DesktopRow {
  kind: string;
  id: string;
  body: string;
}

interface DesktopProjectionModule {
  toAgentMessages(messages: readonly ConversationMessage[]): DesktopRow[];
}

interface DesktopNarrationModule {
  classicThreadRows(messages: readonly DesktopRow[], provider: "claude"): DesktopRow[];
  naturalThreadRows(messages: readonly DesktopRow[], provider: "claude", held: () => boolean): DesktopRow[];
  narrationRows(thinking: DesktopRow, provider: "claude", shownItem: unknown): DesktopRow[];
  placeTurnRowsByTime(rows: readonly DesktopRow[], turns: readonly DesktopRow[][]): DesktopRow[];
  progressOrVisualUpdate: unknown;
  questionContextRows(thinking: DesktopRow, provider: "claude"): DesktopRow[];
}

interface DesktopScrollModule {
  withQuestionContext(
    shown: DesktopRow[],
    messages: readonly DesktopRow[],
    waitingTurnId: string | undefined,
    narration: (thinking: DesktopRow) => DesktopRow[],
  ): DesktopRow[];
}

const { toAgentMessages }: DesktopProjectionModule = await import(DESKTOP_PROJECTION_MODULE);
const {
  classicThreadRows,
  naturalThreadRows,
  narrationRows,
  placeTurnRowsByTime,
  progressOrVisualUpdate,
  questionContextRows,
}: DesktopNarrationModule = await import(DESKTOP_NARRATION_MODULE);
const { withQuestionContext }: DesktopScrollModule = await import(DESKTOP_SCROLL_MODULE);

const STAND_IN_CLAUDE = claudeProgram({
  version: "2.1.329",
  body: `${claudeTranscript(projectsDir)}
const log = (entry) => fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ pid: process.pid, ...entry }) + "\\n");
const assistant = (message, content) => {
  const uuid = randomUUID();
  const reply = { id: "msg_" + uuid, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content, stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
  save({ type: "assistant", uuid, message: reply });
  write(frame({ type: "assistant", uuid, message: reply, user_message_uuid: message.uuid }));
};
const result = (message, text) =>
  write(frame({ type: "result", subtype: "success", is_error: false, result: text, uuid: randomUUID(),
    user_message_uuid: message.uuid, user_message_uuids: [message.uuid], terminal_reason: "completed",
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] }));
const NOTES = ${JSON.stringify(NOTES)};
const ANSWER = ${JSON.stringify(ANSWER)};
const BROKEN_STREAM_ANSWER = ${JSON.stringify(BROKEN_STREAM_ANSWER)};
const CITED = ${JSON.stringify(CITED)};
const CHART = ${JSON.stringify(CHART)};
const NOTICE = ${JSON.stringify(CLAUDE_COPIED_NOTICE)};
const QUOTED_NOTICE = ${JSON.stringify(QUOTED_NOTICE)};
const FIRST_NOTE = ${JSON.stringify(FIRST_NOTE)};
const SECOND_NOTE = ${JSON.stringify(SECOND_NOTE)};
const TOOL_ANSWER = ${JSON.stringify(TOOL_ANSWER)};
const UPDATE = ${JSON.stringify(`${UPDATE_LABEL} ${UPDATE}`)};
const SECOND_UPDATE = ${JSON.stringify(`${UPDATE_LABEL} ${SECOND_UPDATE}`)};
const PRIVATE_THINKING = ${JSON.stringify(PRIVATE_THINKING)};
const SHORT_UPDATE = ${JSON.stringify(SHORT_UPDATE)};
const REASONING = ${JSON.stringify(REASONING)};
const note = (thinking) => ({ type: "thinking", thinking, signature: ${JSON.stringify(NOTE_SIGNATURE)} });
const reasoning = (thinking) => ({ type: "thinking", thinking, signature: ${JSON.stringify(REASONING_SIGNATURE)} });
const step = (id) => ({ type: "tool_use", id, name: "Bash", input: { command: "true" } });
const TOKEN_STEPS = ${JSON.stringify(TOKEN_STEPS)};
const REPORT = ${JSON.stringify(REPORT)};
const JOINED_REPORT = ${JSON.stringify(JOINED_REPORT)};
const QUIET_REPORT = ${JSON.stringify(QUIET_REPORT)};
const FOLLOW_UP = ${JSON.stringify(FOLLOW_UP)};
const startOf = (block) =>
  block.type === "text"
    ? { type: "text", text: "" }
    : block.type === "thinking"
      ? { type: "thinking", thinking: "", signature: "" }
      : block.type === "tool_use"
        ? { type: "tool_use", id: block.id, name: block.name, input: {} }
        : { type: "redacted_thinking", data: "hidden" };
const event = (value) => write(frame({ type: "stream_event", uuid: randomUUID(), event: value }));
const brokenStream = (thinking) => {
  event({ type: "message_start", message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)}, content: [] } });
  event({ type: "content_block_start", index: 0, content_block: startOf({ type: "thinking" }) });
  event({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking } });
};
const streamReply = (message, blocks, stopReason = "end_turn", holdFirstText = null) => {
  const id = "msg_" + randomUUID();
  event({ type: "message_start", message: { id, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)}, content: [] } });
  const writeBlock = (block, index, starts = true) => {
    if (starts) event({ type: "content_block_start", index, content_block: startOf(block) });
    if (block.type === "text" && starts)
      for (let at = 0; at < block.text.length; at += 9)
        event({ type: "content_block_delta", index, delta: { type: "text_delta", text: block.text.slice(at, at + 9) } });
    if (block.type === "thinking" && block.thinking)
      event({ type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: block.thinking } });
    if (block.type === "thinking")
      event({ type: "content_block_delta", index, delta: { type: "signature_delta", signature: block.signature } });
    event({ type: "content_block_stop", index });
    const uuid = randomUUID();
    const reply = { id, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)}, content: [block],
      stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } };
    save({ type: "assistant", uuid, message: reply });
    write(frame({ type: "assistant", uuid, message: reply, user_message_uuid: message.uuid }));
  };
  const endMessage = () => {
    event({ type: "message_delta", delta: { stop_reason: stopReason }, usage: { output_tokens: 1 } });
    event({ type: "message_stop" });
  };
  if (holdFirstText) {
    const [first, ...rest] = blocks;
    event({ type: "content_block_start", index: 0, content_block: startOf(first) });
    event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: first.text.slice(0, 20) } });
    holdFirstText(() => {
      event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: first.text.slice(20) } });
      writeBlock(first, 0, false);
      rest.forEach((block, index) => writeBlock(block, index + 1));
      endMessage();
    });
    return;
  }
  blocks.forEach((block, index) => writeBlock(block, index));
  endMessage();
};
const SHAPES = {
  "COPIED-NOTICE-BETWEEN": [{ type: "text", text: FIRST_NOTE + "\\n\\nSystem: " + NOTICE + "\\n\\n" + ANSWER }],
  "COPIED-NOTICES-FIRST": [{ type: "text", text: NOTICE + "\\n" + NOTICE + "\\n\\n" + ANSWER }],
  "QUOTED-NOTICE": [{ type: "text", text: QUOTED_NOTICE }],
  "NOTES-EMPTY-THINKING-ANSWER": [{ type: "text", text: NOTES }, { type: "thinking", thinking: "", signature: "s" }, { type: "text", text: ANSWER }],
  "NOTES-REDACTED-THINKING-ANSWER": [{ type: "text", text: NOTES }, { type: "redacted_thinking", data: "hidden" }, { type: "text", text: ANSWER }],
  "NOTES-THINKING-ANSWER": [{ type: "text", text: NOTES }, reasoning("Check the request."), { type: "text", text: ANSWER }],
  "EMPTY-THINKING-ANSWER": [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: ANSWER }],
  "CITED-TEXT-BLOCKS": [{ type: "text", text: CITED }, { type: "text", text: " " + ANSWER }],
  "CHART-BEFORE-HIDDEN-THINKING": [{ type: "text", text: CHART }, { type: "thinking", thinking: "", signature: "s" }, { type: "text", text: ANSWER }],
  "NOTE-HIDDEN-THINKING-NOTE-VISIBLE-THINKING-ANSWER": [{ type: "text", text: FIRST_NOTE }, { type: "thinking", thinking: "", signature: "s" }, { type: "text", text: SECOND_NOTE }, { type: "thinking", thinking: PRIVATE_THINKING, signature: "s" }, { type: "text", text: TOOL_ANSWER }],
};
SHAPES["ANSWER-THEN-REASONING"] = [{ type: "text", text: ${JSON.stringify(LAST_ANSWER)} }, reasoning(REASONING)];
const TOOL_SHAPES = {
  "REASONING-TOOL-REASONING-UPDATE-TOOL-UNKNOWN-TOOL-ANSWER": [
    [{ type: "text", text: FIRST_NOTE }, reasoning(REASONING), step("toolu_kind_1")],
    [reasoning(REASONING), note(${JSON.stringify(MIXED_UPDATE)}), step("toolu_kind_2")],
    [{ type: "thinking", thinking: ${JSON.stringify(UNKNOWN_BLOCK)}, signature: "s" }, step("toolu_kind_3")],
    [{ type: "text", text: TOOL_ANSWER }],
  ],
  "UPDATE-ONLY-IN-HISTORY": [
    [reasoning(REASONING), note(${JSON.stringify(`${UPDATE_LABEL} ${IMPORTED_UPDATE}`)}), step("toolu_history_1")],
    [{ type: "text", text: TOOL_ANSWER }],
  ],
  "UPDATE-IN-AN-OLD-THINKING-GROUP": [
    [reasoning(REASONING), note(${JSON.stringify(`${UPDATE_LABEL} ${OLD_UPDATE}`)}), step("toolu_old_1")],
    [{ type: "text", text: TOOL_ANSWER }],
  ],
  "COPIED-NOTICE-TOOL-ANSWER": [
    [{ type: "text", text: NOTICE }, { type: "tool_use", id: "toolu_notice", name: "Bash", input: { command: "true" } }],
    [{ type: "text", text: TOOL_ANSWER }],
  ],
  "QUEUED-PAIR": [
    [{ type: "text", text: FIRST_NOTE }, { type: "tool_use", id: "toolu_queued", name: "Bash", input: { command: "true" } }],
    [{ type: "text", text: TOOL_ANSWER }],
  ],
  "NOTE-HIDDEN-THINKING-NOTE-TOOL-ANSWER": [
    [{ type: "text", text: FIRST_NOTE }, { type: "thinking", thinking: "", signature: "s" }, { type: "text", text: SECOND_NOTE }, { type: "tool_use", id: "toolu_boundary", name: "Bash", input: { command: "true" } }],
    [{ type: "text", text: TOOL_ANSWER }],
  ],
  "UPDATE-TOOL-UPDATE-TOOL-ANSWER": [
    [{ type: "text", text: FIRST_NOTE }, { type: "tool_use", id: "toolu_update_1", name: "Bash", input: { command: "true" } }],
    [{ type: "thinking", thinking: "", signature: "s" }, note(UPDATE), { type: "tool_use", id: "toolu_update_2", name: "Bash", input: { command: "true" } }],
    [note(SECOND_UPDATE), { type: "tool_use", id: "toolu_update_3", name: "Bash", input: { command: "true" } }],
    [{ type: "text", text: TOOL_ANSWER }],
  ],
  "SHOWN-MESSAGE-TOOL-ANSWER": [
    [note(SHORT_UPDATE), { type: "tool_use", id: "toolu_shown_1", name: "mcp__openbot__show_message", input: { text: TOKEN_STEPS, title: "Token" } }],
    [{ type: "tool_use", id: "toolu_shown_2", name: "Bash", input: { command: "true" } }],
    [{ type: "text", text: TOOL_ANSWER }],
  ],
};
const CARDS = [
  [${JSON.stringify(ACCESS_COMPARISON)}, ${JSON.stringify(ACCESS_CHOICE)}, ["App", "Token"]],
  [${JSON.stringify(RANGE_COMPARISON)}, ${JSON.stringify(RANGE_CHOICE)}, ["One", "All"]],
];
let steeredTask = null;
const endSteeredTurn = (steers) => {
  streamReply(steeredTask, [{ type: "text", text: TOOL_ANSWER }]);
  write(frame({ type: "result", subtype: "success", is_error: false, result: TOOL_ANSWER, uuid: randomUUID(),
    user_message_uuid: steeredTask.uuid, user_message_uuids: [steeredTask, ...steers].map((message) => message.uuid), terminal_reason: "completed",
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] }));
  steeredTask = null;
};
const answerSteer = (message) => {
  toolResult(message, "toolu_before_steer");
  streamReply(message, [{ type: "text", text: ${JSON.stringify(STEER_ANSWER)} }, { type: "tool_use", id: "toolu_after_steer", name: "Bash", input: { command: "true" } }], "tool_use");
  toolResult(message, "toolu_after_steer");
  streamReply(message, [{ type: "text", text: SECOND_NOTE }, { type: "tool_use", id: "toolu_last", name: "Bash", input: { command: "true" } }], "tool_use");
  toolResult(message, "toolu_last");
  endSteeredTurn([message]);
};
const NOTE_STEP = [{ type: "text", text: FIRST_NOTE }, { type: "tool_use", id: "toolu_before_steer", name: "Bash", input: { command: "true" } }];
const lifecycle = (message, state) => write(frame({ type: "command_lifecycle", uuid: randomUUID(), command_uuid: message.uuid, state }));
let steerWaits = null;
let waitingSteer = null;
const readSteer = (message) => {
  lifecycle(message, "started");
  answerSteer(message);
};
const whenNoteEnds = (run) => {
  const timer = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(endNote)})) return;
    clearInterval(timer);
    fs.rmSync(${JSON.stringify(endNote)});
    run();
  }, 25);
};
let openCard = null;
const askCard = (message, index) => {
  if (index === CARDS.length) {
    streamReply(message, [{ type: "text", text: TOOL_ANSWER }]);
    result(message, TOOL_ANSWER);
    return;
  }
  const [comparison, choice, labels] = CARDS[index];
  const id = "toolu_card_" + index;
  const input = { questions: [{ question: choice, header: "Access", multiSelect: false, options: labels.map((label) => ({ label, description: label })) }] };
  streamReply(message, [{ type: "text", text: comparison }, { type: "thinking", thinking: "", signature: "s" }, { type: "text", text: choice }, { type: "tool_use", id, name: "AskUserQuestion", input }], "tool_use");
  const notesSaved = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(showCard)})) return;
    clearInterval(notesSaved);
    fs.rmSync(${JSON.stringify(showCard)});
    openCard = { requestId: randomUUID(), answered: () => { toolResult(message, id); askCard(message, index + 1); } };
    write({ type: "control_request", request_id: openCard.requestId, request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input, tool_use_id: id } });
  }, 25);
};
const CONTINUED = {
  "REPORT-THEN-EMPTY-THINKING-FOLLOW-UP": [[{ type: "text", text: REPORT }], [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: FOLLOW_UP }]],
  "REPORT-THEN-REDACTED-THINKING-FOLLOW-UP": [[{ type: "text", text: REPORT }], [{ type: "redacted_thinking", data: "hidden" }, { type: "text", text: FOLLOW_UP }]],
  "REPORT-THEN-VISIBLE-THINKING-FOLLOW-UP": [[{ type: "text", text: REPORT }], [{ type: "thinking", thinking: PRIVATE_THINKING, signature: "s" }, { type: "text", text: FOLLOW_UP }]],
  "REPORT-THEN-ONLY-FOLLOW-UP": [[{ type: "text", text: JOINED_REPORT }], [{ type: "text", text: FOLLOW_UP }]],
  "TWO-BLOCKS-THEN-FOLLOW-UP": [[{ type: "text", text: CITED }, { type: "text", text: " " + JOINED_REPORT }], [{ type: "text", text: FOLLOW_UP }]],
  "SILENT-THEN-EMPTY-THINKING-FOLLOW-UP": [[{ type: "text", text: "[SILENT]" }], [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: FOLLOW_UP }]],
  "NO-UPDATE-THEN-EMPTY-THINKING-FOLLOW-UP": [[{ type: "text", text: "[[no-update]]" }], [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: FOLLOW_UP }]],
  "SILENT-THEN-VISIBLE-THINKING-FOLLOW-UP": [[{ type: "text", text: "[SILENT]" }], [{ type: "thinking", thinking: PRIVATE_THINKING, signature: "s" }, { type: "text", text: FOLLOW_UP }]],
  "SILENT-THEN-PLAIN-FOLLOW-UP": [[{ type: "text", text: "[SILENT]" }], [{ type: "text", text: FOLLOW_UP }]],
  "QUIET-MIDDLE-THEN-FOLLOW-UP": [[{ type: "text", text: REPORT }], [{ type: "text", text: "NO_REPLY" }], [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: FOLLOW_UP }]],
  "NO-REPLY-THEN-EMPTY-THINKING-FOLLOW-UP": [[{ type: "text", text: "NO_REPLY" }], [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: FOLLOW_UP }]],
  "REPORT-THEN-ONLY-NO-REPLY": [[{ type: "text", text: QUIET_REPORT }], [{ type: "text", text: "NO_REPLY" }]],
  "REPORT-THEN-ONLY-NO-UPDATE": [[{ type: "text", text: QUIET_REPORT }], [{ type: "text", text: "[[no-update]]" }]],
};
const toolResult = (message, toolUseId) => {
  const uuid = randomUUID();
  const reply = { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, content: "ok" }] };
  save({ type: "user", uuid, message: reply });
  write(frame({ type: "user", uuid, message: reply }));
};
const turn = (message) => {
  const text = JSON.stringify(message.message);
  log({ prompt: text });
  if (text.includes(${JSON.stringify(FINISH_CHECK)})) {
    const verdict = JSON.stringify({ verdict: "done" });
    assistant(message, [{ type: "text", text: verdict }]);
    result(message, verdict);
    return;
  }
  if (text.includes("<chat>")) {
    assistant(message, [{ type: "text", text: "Done." }]);
    result(message, "Done.");
    return;
  }
  save({ type: "user", uuid: message.uuid, message: message.message });
  if (steeredTask) {
    lifecycle(message, "queued");
    if (steerWaits) steerWaits(message);
    else readSteer(message);
    return;
  }
  if (text.includes(${JSON.stringify(STEER_DURING_NOTE)})) {
    steeredTask = message;
    steerWaits = (steer) => { waitingSteer = steer; };
    streamReply(message, NOTE_STEP, "tool_use", (writeRest) => {
      log({ openNote: true });
      whenNoteEnds(() => {
        writeRest();
        steerWaits = null;
        if (waitingSteer) readSteer(waitingSteer);
      });
    });
    return;
  }
  if (text.includes(${JSON.stringify(STEER_BEFORE_NOTE)})) {
    steeredTask = message;
    steerWaits = (steer) => {
      steerWaits = null;
      streamReply(message, NOTE_STEP, "tool_use");
      readSteer(steer);
    };
    return;
  }
  if (text.includes(${JSON.stringify(LATER_READ_FIRST)})) {
    steeredTask = message;
    streamReply(message, NOTE_STEP, "tool_use");
    steerWaits = (waiting) => {
      steerWaits = (first) => {
        steerWaits = null;
        lifecycle(first, "started");
        toolResult(message, "toolu_before_steer");
        streamReply(first, [{ type: "text", text: ${JSON.stringify(STEER_ANSWER)} }, { type: "tool_use", id: "toolu_first_read", name: "Bash", input: { command: "true" } }], "tool_use");
        toolResult(first, "toolu_first_read");
        lifecycle(waiting, "started");
        streamReply(waiting, [{ type: "text", text: ${JSON.stringify(WAITING_ANSWER)} }, { type: "tool_use", id: "toolu_later_read", name: "Bash", input: { command: "true" } }], "tool_use");
        toolResult(waiting, "toolu_later_read");
        endSteeredTurn([waiting, first]);
      };
    };
    return;
  }
  if (text.includes(${JSON.stringify(HELD_TURN)})) {
    whenNoteEnds(() => {
      streamReply(message, [{ type: "text", text: "Done." }]);
      result(message, "Done.");
    });
    return;
  }
  if (text.includes(${JSON.stringify(STEERED_TASK)})) {
    steeredTask = message;
    streamReply(message, NOTE_STEP, "tool_use");
    return;
  }
  if (text.includes("BROKEN-STREAM-THINKING-ANSWER")) {
    brokenStream(PRIVATE_THINKING);
    assistant(message, [{ type: "text", text: BROKEN_STREAM_ANSWER }]);
    result(message, BROKEN_STREAM_ANSWER);
    return;
  }
  if (text.includes(${JSON.stringify(TWO_CARDS)})) {
    askCard(message, 0);
    return;
  }
  if (text.includes("BLOCKED-REPORT-THEN-ANSWER")) {
    streamReply(message, [{ type: "text", text: REPORT }]);
    const feedback = { role: "user", content: [{ type: "text", text: "Stop hook feedback:\\nWrite it again." }] };
    write(frame({ type: "user", uuid: randomUUID(), isSynthetic: true, message: feedback }));
    streamReply(message, [{ type: "text", text: ANSWER }]);
    result(message, ANSWER);
    return;
  }
  if (text.includes("SILENT-THEN-NOTE-TOOL-ANSWER")) {
    streamReply(message, [{ type: "text", text: "[SILENT]" }]);
    streamReply(message, [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: SECOND_NOTE }, { type: "tool_use", id: "toolu_silent", name: "Bash", input: { command: "true" } }], "tool_use");
    toolResult(message, "toolu_silent");
    streamReply(message, [{ type: "text", text: TOOL_ANSWER }]);
    result(message, TOOL_ANSWER);
    return;
  }
  if (text.includes("REPORT-THEN-TOOL-FOLLOW-UP")) {
    streamReply(message, [{ type: "text", text: REPORT }]);
    streamReply(message, [{ type: "tool_use", id: "toolu_follow_up", name: "Bash", input: { command: "true" } }], "tool_use");
    toolResult(message, "toolu_follow_up");
    streamReply(message, [{ type: "text", text: FOLLOW_UP }]);
    result(message, FOLLOW_UP);
    return;
  }
  const toolShape = Object.keys(TOOL_SHAPES).find((name) => text.includes(name));
  if (toolShape) {
    const afterTool = TOOL_SHAPES[toolShape].at(-1);
    for (const beforeTool of TOOL_SHAPES[toolShape].slice(0, -1)) {
      streamReply(message, beforeTool, "tool_use");
      toolResult(message, beforeTool.at(-1).id);
    }
    streamReply(message, afterTool);
    result(message, afterTool.at(-1).text);
    return;
  }
  const shape = Object.keys(SHAPES).find((name) => text.includes(name));
  const continued = Object.keys(CONTINUED).find((name) => text.includes(name));
  const replies = shape ? [SHAPES[shape]] : continued ? CONTINUED[continued] : null;
  if (replies) {
    for (const blocks of replies) streamReply(message, blocks);
    const texts = replies.flat().filter((block) => block.type === "text").map((block) => block.text);
    result(message, texts.at(-1));
    return;
  }
  assistant(message, [{ type: "text", text: "Done." }]);
  result(message, "Done.");
};`,
  onMessage: `    if (message.type === "control_response" && openCard && message.response?.request_id === openCard.requestId) {
      const card = openCard;
      openCard = null;
      card.answered();
    }`,
});

class BackgroundClaudeStandIn extends ClaudeStandIn {
  holdsBackgroundWork(externalThreadId: string) {
    return this.real.holdsBackgroundWork(externalThreadId);
  }

  wakesAfterBackgroundWork(externalThreadId: string) {
    return this.real.wakesAfterBackgroundWork(externalThreadId);
  }
}

interface CaseResult {
  heard: { text: string; whole: boolean } | null;
  status: string | null;
  posted: string | null;
  notes: { id: string; text: string; progress: boolean }[];
  thinking: string[];
  lifted: string[];
  phoneChartRows: { natural: number; classic: number };
  naturalProgress: { phone: string[]; desktop: string[] };
  classicProgress: { phone: string[]; desktop: string[] };
  progressBeforeLaterNote: { phone: string[]; desktop: string[] };
}

type CardViews = Record<
  | "classic"
  | "natural"
  | "channel"
  | "phoneClassic"
  | "phoneNatural"
  | "phoneChannelClassic"
  | "phoneChannelNatural"
  | "phoneChannelSupersededClassic"
  | "phoneChannelSupersededNatural"
  | "phoneChannelLiveCard",
  string[]
>;

type SteerViews = Record<"classic" | "natural" | "phoneClassic" | "phoneNatural", string[]>;

const report: {
  cases: Record<string, CaseResult>;
  cards: Record<string, CardViews>;
  steer: Record<string, SteerViews>;
  fileOrder: Record<string, Record<"phone" | "desktopNatural" | "desktopClassic", string[]>>;
  phoneSentOrder: Record<"afterAnswer" | "beforeAnswer", string[]> | null;
  replacedNote: { rows: string[]; steps: string[]; counted: number[] } | null;
  afterRestart: { importedTurns: number; shown: string[] } | null;
  finishChecks?: string[];
  passed: boolean;
  failures: string[];
  error?: string;
} = {
  cases: {},
  cards: {},
  steer: {},
  fileOrder: {},
  phoneSentOrder: null,
  replacedNote: null,
  afterRestart: null,
  passed: false,
  failures: [],
};

const prompts = (): string[] =>
  readJsonLines<unknown>(logPath).flatMap((entry) => (isRecord(entry) && isString(entry.prompt) ? [entry.prompt] : []));

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
let busyMessageMode: "steer" | "queue" = "steer";
const openWorkspace = (finishCheck = false) => {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "claude",
    busyMessageMode: () => busyMessageMode,
    finishCheck,
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
    clientFactory: (_provider, cli) => new BackgroundClaudeStandIn(new ClaudeAgentClient(cli), CLAUDE_MODEL),
  });
  return { database, store, agents };
};
let { database, store, agents } = openWorkspace();

const heardText = (turn: SpokenTurn | null): CaseResult["heard"] => {
  if (!turn) return null;
  const { all, ended } = spokenMarkdown(turn.parts);
  return { text: narrationKey(all), whole: ended && !turn.broken };
};

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Boundary",
      description: "Checks which Claude text becomes the answer.",
      avatarSeed: "boundary",
      avatarHue: null,
      initialMessage: "First message.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await waitFor("the first turn to end", () => prompts().length > 0 && isIdle(agents, agent.id));
  const threadId = store.list().find((item) => item.id === agent.id)?.threadId;
  if (!threadId) throw new Error("The agent has no chat thread.");

  const runCase = async (text: string): Promise<CaseResult> => {
    let heard: SpokenTurn | null = null;
    const hear = (event: SpokenReplyEvent) => {
      heard = withSpokenReply(heard, event);
    };
    agents.on("spokenReply", hear);
    await runCauseEffect(agents.sendMessage({ agentId: agent.id, text, ...(SPOKEN ? { spoken: true } : {}) }));
    const delivery = await waitFor(`the message "${text}" to settle`, () => {
      const found = agents.listQueue(agent.id).deliveries.find((item) => item.text === text);
      return found &&
        ["completed", "failed", "interrupted", "cancelled"].includes(found.status) &&
        isIdle(agents, agent.id)
        ? found
        : null;
    });
    agents.off("spokenReply", hear);
    const shown = database.readConversationPage(agent.id, threadId, { type: "latest" }, 200).messages;
    const turnMessages = shown.slice(
      shown.findLastIndex((message) => message.author === "user" && message.text === text) + 1,
    );
    const result: CaseResult = {
      heard: heardText(heard),
      status: delivery.status,
      posted: [...turnMessages].reverse().find(isAnswer)?.text ?? null,
      notes: turnMessages
        .filter(
          (message) =>
            message.author === "assistant" && message.itemType === "commentary" && !message.id.endsWith(":reasoning"),
        )
        .map((message) => ({ id: message.id, text: message.text, progress: isNarrationItemId(message.id, "claude") })),
      thinking: turnMessages
        .filter((message) => message.author === "assistant" && message.id.endsWith(":reasoning"))
        .map((message) => message.text),
      lifted: [],
      phoneChartRows: { natural: 0, classic: 0 },
      naturalProgress: { phone: [], desktop: [] },
      classicProgress: { phone: [], desktop: [] },
      progressBeforeLaterNote: { phone: [], desktop: [] },
    };
    const answers = new Set(turnMessages.filter(isAnswer).map((message) => narrationKey(message.text)));
    result.lifted = result.notes
      .filter((note) => liftsVisualBlock({ id: note.id, text: note.text, streaming: false }, answers))
      .map((note) => note.text);
    const chartRows = (rows: ReturnType<typeof projectChatMessages>) =>
      rows.filter((row) => row.kind === "message" && row.progress === true && row.body.includes("```chart")).length;
    result.phoneChartRows = {
      natural: chartRows(projectChatMessages(turnMessages, null, null, { provider: () => "claude" })),
      classic: chartRows(projectChatMessages(turnMessages)),
    };
    const noteIds = new Set(result.notes.map((note) => note.id));
    const naturalProgress = (messages: typeof turnMessages) => ({
      phone: projectChatMessages(messages, null, null, { provider: () => "claude" }).flatMap((row) =>
        row.kind === "message" && row.progress === true ? [row.body] : [],
      ),
      desktop: naturalThreadRows(toAgentMessages(messages), "claude", () => false).flatMap((row) =>
        row.kind === "text" && noteIds.has(row.id) ? [row.body] : [],
      ),
    });
    result.naturalProgress = naturalProgress(turnMessages);
    result.classicProgress = {
      phone: projectChatMessages(turnMessages).flatMap((row) =>
        row.kind === "message" && row.progress === true ? [row.body] : [],
      ),
      desktop: classicThreadRows(toAgentMessages(turnMessages), "claude").flatMap((row) =>
        row.kind === "text" && noteIds.has(row.id) ? [row.body] : [],
      ),
    };
    result.progressBeforeLaterNote = naturalProgress(
      turnMessages.filter((message) => !/:narration:\d+$/u.test(message.id) && !isAnswer(message)),
    );
    report.cases[text] = result;
    return result;
  };
  const expect = (
    label: string,
    result: CaseResult,
    posted: string,
    notes: { text: string; progress: boolean }[],
    lifted: string[] = [],
    naturalProgress: string[] = lifted,
  ) => {
    if (result.status !== "completed") report.failures.push(`${label}: the message ended as ${result.status}.`);
    if (result.posted !== posted)
      report.failures.push(`${label}: the posted answer is ${JSON.stringify(result.posted)}.`);
    const spokenText = narrationKey(
      [...notes.map((note) => note.text), posted].filter((text) => !isQuietLine(text)).join("\n\n"),
    );
    const heard = SPOKEN ? { text: spokenText, whole: true } : null;
    if (JSON.stringify(result.heard) !== JSON.stringify(heard))
      report.failures.push(`${label}: the phone hears ${JSON.stringify(result.heard)}, not ${JSON.stringify(heard)}.`);
    const shownNotes = result.notes.map(({ text, progress }) => ({ text, progress }));
    if (JSON.stringify(shownNotes) !== JSON.stringify(notes))
      report.failures.push(`${label}: the notes are ${JSON.stringify(shownNotes)}, not ${JSON.stringify(notes)}.`);
    if (JSON.stringify(result.lifted) !== JSON.stringify(lifted))
      report.failures.push(`${label}: the chat lifts ${JSON.stringify(result.lifted)}, not ${JSON.stringify(lifted)}.`);
    for (const [client, shown] of Object.entries(result.naturalProgress))
      if (JSON.stringify(shown) !== JSON.stringify(naturalProgress))
        report.failures.push(
          `${label}: the ${client} chat shows ${JSON.stringify(shown)} as progress, not ${JSON.stringify(naturalProgress)}.`,
        );
    for (const [client, shown] of Object.entries(result.classicProgress))
      if (JSON.stringify(shown) !== JSON.stringify(lifted))
        report.failures.push(
          `${label}: the Classic ${client} chat shows ${JSON.stringify(shown)}, not ${JSON.stringify(lifted)}.`,
        );
    const phoneRows = lifted.filter((text) => text.includes("```chart")).length;
    if (result.phoneChartRows.natural !== phoneRows || result.phoneChartRows.classic !== phoneRows)
      report.failures.push(
        `${label}: the phone shows ${JSON.stringify(result.phoneChartRows)} chart rows, not ${phoneRows} in each style.`,
      );
  };

  const hidden = [{ text: NOTES, progress: false }];
  expect(
    "notes, an empty thinking block, then the answer",
    await runCase("NOTES-EMPTY-THINKING-ANSWER"),
    ANSWER,
    hidden,
  );
  expect(
    "notes, a redacted thinking block, then the answer",
    await runCase("NOTES-REDACTED-THINKING-ANSWER"),
    ANSWER,
    hidden,
  );
  expect(
    "notes, thinking with text, then the answer",
    await runCase("NOTES-THINKING-ANSWER"),
    ANSWER,
    GATEWAY ? [{ text: NOTES, progress: true }] : hidden,
    [],
    GATEWAY ? [NOTES] : [],
  );
  expect("an empty thinking block, then the answer", await runCase("EMPTY-THINKING-ANSWER"), ANSWER, []);
  expect(
    "a copied notice between two parts of an answer",
    await runCase("COPIED-NOTICE-BETWEEN"),
    `${FIRST_NOTE}\n\n${ANSWER}`,
    [],
  );
  expect("two copied notices before an answer", await runCase("COPIED-NOTICES-FIRST"), ANSWER, []);
  expect("a copied notice before a tool step", await runCase("COPIED-NOTICE-TOOL-ANSWER"), TOOL_ANSWER, []);
  expect("a notice in a code block", await runCase("QUOTED-NOTICE"), QUOTED_NOTICE, []);
  expect("an answer in two text blocks", await runCase("CITED-TEXT-BLOCKS"), `${CITED} ${ANSWER}`, []);
  expect(
    "a chart, an empty thinking block, then the answer",
    await runCase("CHART-BEFORE-HIDDEN-THINKING"),
    ANSWER,
    [{ text: CHART, progress: false }],
    [CHART],
  );
  const bothNotes = [
    { text: FIRST_NOTE, progress: false },
    { text: SECOND_NOTE, progress: true },
  ];
  const toolCase = await runCase("NOTE-HIDDEN-THINKING-NOTE-TOOL-ANSWER");
  expect(
    "a note, a hidden thinking block, a note, a tool step, then the answer",
    toolCase,
    TOOL_ANSWER,
    bothNotes,
    [],
    [FIRST_NOTE, SECOND_NOTE],
  );
  for (const [client, shown] of Object.entries(toolCase.progressBeforeLaterNote))
    if (shown.length > 0)
      report.failures.push(
        `the ${client} chat shows ${JSON.stringify(shown)} as progress before the next note is saved.`,
      );
  expect(
    "a note, a hidden thinking block, a note, visible thinking, then the answer",
    await runCase("NOTE-HIDDEN-THINKING-NOTE-VISIBLE-THINKING-ANSWER"),
    TOOL_ANSWER,
    GATEWAY ? bothNotes : bothNotes.map(({ text }) => ({ text, progress: false })),
    [],
    GATEWAY ? [FIRST_NOTE, SECOND_NOTE] : [],
  );
  const groupedThinking = report.cases["NOTE-HIDDEN-THINKING-NOTE-VISIBLE-THINKING-ANSWER"]?.thinking;
  if (JSON.stringify(groupedThinking) !== JSON.stringify([PRIVATE_THINKING]))
    report.failures.push(
      `thinking before an answer shows as ${JSON.stringify(groupedThinking)} in the thinking group.`,
    );
  const broken = await runCase("BROKEN-STREAM-THINKING-ANSWER");
  expect(
    "a stream that breaks in a thinking block, then the answer without a stream",
    broken,
    BROKEN_STREAM_ANSWER,
    [],
  );
  if (JSON.stringify(broken.thinking) !== JSON.stringify([PRIVATE_THINKING]))
    report.failures.push(`after a broken stream the thinking group shows ${JSON.stringify(broken.thinking)}.`);
  const updates = await runCase("UPDATE-TOOL-UPDATE-TOOL-ANSWER");
  expect(
    "two updates in thinking blocks, each before a tool step",
    updates,
    TOOL_ANSWER,
    [FIRST_NOTE, UPDATE, SECOND_UPDATE].map((text) => ({ text, progress: true })),
    [],
    [FIRST_NOTE, UPDATE, SECOND_UPDATE],
  );
  if (updates.thinking.length > 0)
    report.failures.push(`the thinking group also shows ${JSON.stringify(updates.thinking)}.`);
  expect(
    "a short update, a message that Claude shows with its tool, a tool step, then the answer",
    await runCase("SHOWN-MESSAGE-TOOL-ANSWER"),
    TOOL_ANSWER,
    [SHORT_UPDATE, TOKEN_STEPS].map((text) => ({ text, progress: true })),
    [],
    [SHORT_UPDATE, TOKEN_STEPS],
  );
  if (!GATEWAY) {
    const kinds = await runCase("REASONING-TOOL-REASONING-UPDATE-TOOL-UNKNOWN-TOOL-ANSWER");
    expect(
      "reasoning, an update and a block of an unknown kind, each before a tool step",
      kinds,
      TOOL_ANSWER,
      [FIRST_NOTE, MIXED_UPDATE].map((text) => ({ text, progress: true })),
      [],
      [FIRST_NOTE, MIXED_UPDATE],
    );
    if (JSON.stringify(kinds.thinking) !== JSON.stringify([[REASONING, REASONING, UNKNOWN_BLOCK].join("\n")]))
      report.failures.push(`the thinking group shows ${JSON.stringify(kinds.thinking)}, not the reasoning.`);
    for (const [name, update] of [
      ["UPDATE-ONLY-IN-HISTORY", IMPORTED_UPDATE],
      ["UPDATE-IN-AN-OLD-THINKING-GROUP", OLD_UPDATE],
    ] as const)
      expect(name, await runCase(name), TOOL_ANSWER, [{ text: update, progress: true }], [], [update]);
  }
  const lastAnswer = await runCase("ANSWER-THEN-REASONING");
  if (!GATEWAY) expect("an answer, then reasoning with no more text", lastAnswer, LAST_ANSWER, []);
  const answerIndex = (messages: readonly ConversationMessage[]) => messages.findLastIndex(isAnswer);
  const withFilesBeforeAnswer = (messages: readonly ConversationMessage[]): ConversationMessage[] => {
    const at = answerIndex(messages);
    const answer = messages[at];
    if (!answer) throw new Error("The turn needs an answer.");
    const files = (name: string, age: number): ConversationMessage => ({
      id: name,
      turnId: answer.turnId,
      author: "assistant",
      source: "assistant",
      text: "",
      createdAt: new Date(Date.parse(answer.createdAt) - age).toISOString(),
      status: "completed",
      itemType: "agent_attachment",
      attachments: [
        {
          id: name,
          name: `${name}.txt`,
          mimeType: "text/plain",
          size: 1,
          kind: "file",
          previewKind: "none",
          previewUrl: null,
        },
      ],
    });
    return [...messages.slice(0, at), files("first-files", 2), files("second-files", 1), ...messages.slice(at)];
  };
  const fileOrder = (messages: ConversationMessage[], answerId: string | undefined) => {
    const label = (id: string) => (id === answerId ? "answer" : id);
    const shown = (rows: readonly { id: string }[]) =>
      rows.flatMap(({ id }) =>
        id === answerId || (id.endsWith("-files") && !id.startsWith("exchange:")) || id === "steer" ? [label(id)] : [],
      );
    const rows = toAgentMessages(messages);
    return {
      phone: shown(projectChatMessages(messages)),
      desktopNatural: shown(naturalThreadRows(rows, "claude", () => false)),
      desktopClassic: shown(classicThreadRows(rows, "claude")),
    };
  };
  const expectFileOrder = (label: string, messages: ConversationMessage[], order: readonly string[]) => {
    const answerId = messages[answerIndex(messages)]?.id;
    const clients = fileOrder(messages, answerId);
    report.fileOrder[label] = clients;
    for (const [client, shown] of Object.entries(clients))
      if (JSON.stringify(shown) !== JSON.stringify(order))
        report.failures.push(
          `${label}: the ${client} chat shows ${JSON.stringify(shown)}, not ${JSON.stringify(order)}.`,
        );
  };
  const filesTurn = withFilesBeforeAnswer(
    database
      .readConversationPage(agent.id, threadId, { type: "latest" }, 200)
      .messages.filter((message, _, all) => message.turnId === all[answerIndex(all)]?.turnId),
  );
  const filesAnswerAt = answerIndex(filesTurn);
  expectFileOrder("files before the answer", filesTurn, ["answer", "first-files", "second-files"]);
  expectFileOrder("files with no answer yet", filesTurn.slice(0, filesAnswerAt), ["first-files", "second-files"]);
  const filesAnswer = filesTurn[filesAnswerAt];
  if (filesAnswer) {
    const steer: ConversationMessage = {
      id: "steer",
      turnId: filesAnswer.turnId,
      author: "user",
      source: "user",
      text: "Also check the second file.",
      createdAt: filesAnswer.createdAt,
      status: "completed",
      steered: true,
    };
    expectFileOrder(
      "a user message between the files and the answer",
      [...filesTurn.slice(0, filesAnswerAt), steer, ...filesTurn.slice(filesAnswerAt)],
      ["first-files", "second-files", "steer", "answer"],
    );
    const teammateRequest: ConversationMessage = {
      id: "teammate-files",
      turnId: filesAnswer.turnId,
      author: "assistant",
      source: "assistant",
      text: "Check this file.",
      createdAt: new Date(Date.parse(filesAnswer.createdAt) - 3).toISOString(),
      status: "completed",
      itemType: "agent_message",
      attachments: filesTurn.find((message) => message.id === "first-files")?.attachments,
      exchange: {
        messageId: "teammate-request",
        direction: "incoming",
        senderAgentId: "teammate",
        recipientAgentIds: [agent.id],
        replyToMessageId: null,
        deliveries: [],
      },
    };
    const phoneOrderWithSent = (sentBeforeAnswer: boolean) => {
      const baseline = new Set(filesTurn.flatMap(({ id }) => (sentBeforeAnswer && id === filesAnswer.id ? [] : [id])));
      const sent = { id: "sent", kind: "message", author: "user", body: "Thanks.", streaming: false } as const;
      return presentChatMessages(
        projectChatMessages(filesTurn),
        [{ message: sent, baseline, serverId: "sent-on-host" }],
        new Map(),
      ).flatMap(({ id }) => (id === filesAnswer.id ? ["answer"] : id === "sent" || id.endsWith("-files") ? [id] : []));
    };
    report.phoneSentOrder = { afterAnswer: phoneOrderWithSent(false), beforeAnswer: phoneOrderWithSent(true) };
    const sentOrder = {
      afterAnswer: ["answer", "first-files", "second-files", "sent"],
      beforeAnswer: ["sent", "answer", "first-files", "second-files"],
    };
    if (JSON.stringify(report.phoneSentOrder) !== JSON.stringify(sentOrder))
      report.failures.push(`the phone places a sent message as ${JSON.stringify(report.phoneSentOrder)}.`);
    expectFileOrder(
      "a teammate message with a file before the files of the agent",
      [teammateRequest, ...filesTurn.slice(filesAnswerAt - 2)],
      ["teammate-files", "answer", "first-files", "second-files"],
    );
  }
  const cardTurn = () => {
    const page = database.readConversationPage(agent.id, threadId, { type: "latest" }, 200).messages;
    return page.slice(page.findLastIndex((message) => message.author === "user" && message.text === TWO_CARDS));
  };
  const cardViews = (): CardViews => {
    const messages = cardTurn();
    const waitingTurnId = messages.find((message) => message.questionPrompt?.resolution === null)?.turnId;
    const rows = toAgentMessages(messages.filter((message) => message.questionPrompt?.resolution !== null));
    const noteIds = new Set(
      messages.filter((message) => message.itemType === "commentary").map((message) => message.id),
    );
    const desktop = (shown: DesktopRow[]) =>
      withQuestionContext(shown, rows, waitingTurnId, (thinking) => questionContextRows(thinking, "claude")).flatMap(
        (row) => (noteIds.has(row.id) ? [row.body] : []),
      );
    const phone = (updates?: Parameters<typeof projectChatMessages>[3]) =>
      withPhoneQuestionContext(
        projectChatMessages(messages, waitingTurnId ?? null, null, updates),
        waitingTurnId,
      ).flatMap((row) => (row.kind === "message" && noteIds.has(row.id) ? [row.body] : []));
    const phoneChannel = (
      updates?: Parameters<typeof projectChannelMessages>[4],
      shown = messages,
      liveCardTurnIds?: ReadonlySet<string>,
      supersededNotes = false,
    ) =>
      projectChannelMessages(
        shown.map(
          (message, sequence): ChannelMessage => ({
            id: message.id,
            channelId: "access",
            sequence,
            author:
              message.author === "user"
                ? { kind: "member", id: "owner", name: "Owner" }
                : { kind: "agent", id: agent.id, name: agent.name },
            taskId: null,
            superseded: supersededNotes && noteIds.has(message.id),
            message,
          }),
        ),
        [],
        "owner",
        (text) => text,
        updates,
        liveCardTurnIds,
      ).flatMap((row) => (row.kind === "message" && noteIds.has(row.id) ? [row.body] : []));
    return {
      classic: desktop(classicThreadRows(rows, "claude")),
      natural: desktop(naturalThreadRows(rows, "claude", () => false)),
      channel: desktop(
        placeTurnRowsByTime(
          rows.filter((row) => row.kind !== "thinking"),
          rows
            .filter((row) => row.kind === "thinking")
            .map((row) => narrationRows(row, "claude", progressOrVisualUpdate)),
        ),
      ),
      phoneClassic: phone(),
      phoneNatural: phone({ provider: () => "claude" }),
      phoneChannelClassic: phoneChannel(),
      phoneChannelNatural: phoneChannel({ provider: () => "claude" }),
      phoneChannelSupersededClassic: phoneChannel(undefined, messages, undefined, true),
      phoneChannelSupersededNatural: phoneChannel({ provider: () => "claude" }, messages, undefined, true),
      phoneChannelLiveCard: phoneChannel(
        undefined,
        messages.filter((message) => message.questionPrompt?.resolution !== null),
        new Set(waitingTurnId ? [waitingTurnId] : []),
      ),
    };
  };
  const answerCard = async (choice: string, label: string) => {
    await waitFor(`the note "${choice}"`, () => cardTurn().some((message) => message.text === choice));
    writeFileSync(showCard, "");
    const prompt = await waitFor(
      `the card "${choice}"`,
      () =>
        cardTurn().find(
          ({ questionPrompt }) =>
            questionPrompt?.resolution === null && questionPrompt.questions[0]?.question === choice,
        )?.questionPrompt,
    );
    report.cards[choice] = cardViews();
    const questionId = prompt.questions[0]?.id ?? "";
    await runCauseEffect(agents.respondToPrompt({ requestId: prompt.requestId, answers: { [questionId]: [label] } }));
  };
  await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: TWO_CARDS }));
  await answerCard(ACCESS_CHOICE, "App");
  await answerCard(RANGE_CHOICE, "One");
  await waitFor("the turn with two cards to end", () => cardTurn().some(isAnswer) && isIdle(agents, agent.id));
  report.cards.answered = cardViews();
  const firstCard = [ACCESS_COMPARISON, ACCESS_CHOICE];
  const secondCard = [RANGE_COMPARISON, RANGE_CHOICE];
  const everyNote = [...firstCard, ...secondCard];
  const expectedCards: Record<string, CardViews> = {
    [ACCESS_CHOICE]: {
      classic: firstCard,
      natural: firstCard,
      channel: firstCard,
      phoneClassic: firstCard,
      phoneNatural: firstCard,
      phoneChannelClassic: firstCard,
      phoneChannelNatural: firstCard,
      phoneChannelSupersededClassic: firstCard,
      phoneChannelSupersededNatural: firstCard,
      phoneChannelLiveCard: firstCard,
    },
    [RANGE_CHOICE]: {
      classic: [ACCESS_CHOICE, ...secondCard],
      natural: everyNote,
      channel: [ACCESS_CHOICE, ...secondCard],
      phoneClassic: secondCard,
      phoneNatural: everyNote,
      phoneChannelClassic: secondCard,
      phoneChannelNatural: [ACCESS_CHOICE, ...secondCard],
      phoneChannelSupersededClassic: secondCard,
      phoneChannelSupersededNatural: [ACCESS_CHOICE, ...secondCard],
      phoneChannelLiveCard: secondCard,
    },
    answered: {
      classic: [ACCESS_CHOICE, RANGE_CHOICE],
      natural: everyNote,
      channel: [ACCESS_CHOICE, RANGE_CHOICE],
      phoneClassic: [],
      phoneNatural: everyNote,
      phoneChannelClassic: [],
      phoneChannelNatural: [ACCESS_CHOICE, RANGE_CHOICE],
      phoneChannelSupersededClassic: [],
      phoneChannelSupersededNatural: [ACCESS_CHOICE, RANGE_CHOICE],
      phoneChannelLiveCard: [],
    },
  };
  for (const [state, views] of Object.entries(expectedCards))
    for (const [view, texts] of Object.entries(views)) {
      const shown = Object.entries(report.cards[state] ?? {}).find(([name]) => name === view)?.[1];
      if (JSON.stringify(shown) !== JSON.stringify(texts))
        report.failures.push(
          `two cards, "${state}": ${view} shows ${JSON.stringify(shown)}, not ${JSON.stringify(texts)}.`,
        );
    }
  const replacedNote = cardTurn().find((message) => message.text === ACCESS_COMPARISON);
  if (!replacedNote?.turnId) throw new Error("The turn with two cards has no note to replace.");
  const noteCopy = (id: string, superseded: boolean, copy: Partial<ConversationMessage>): ChannelMessage => ({
    id,
    channelId: "access",
    sequence: superseded ? 1 : 2,
    author: { kind: "agent", id: agent.id, name: agent.name },
    taskId: null,
    superseded,
    message: { ...replacedNote, ...copy },
  });
  const completeCopyId = `${replacedNote.id}-revision-2`;
  const noteCopies = withoutReplacedNoteCopies([
    noteCopy(replacedNote.id, true, { text: ACCESS_COMPARISON.slice(0, 9), status: "streaming" }),
    noteCopy(completeCopyId, false, {}),
  ]);
  const noBubbles = new Set<string>();
  report.replacedNote = {
    rows: projectChannelMessages(noteCopies, [], "owner", (text) => text).map(({ id, kind }) => `${kind} ${id}`),
    steps: turnThinkingSteps(
      noteCopies.map(({ message }) => message),
      replacedNote.turnId,
      [],
      noBubbles,
    ).map(({ text }) => text),
    counted: [...channelTurnSummaries(noteCopies, () => false, true, {}, noBubbles).values()].map(({ steps }) => steps),
  };
  const expectedReplacedNote = { rows: [`thinking ${completeCopyId}`], steps: [ACCESS_COMPARISON], counted: [1] };
  if (JSON.stringify(report.replacedNote) !== JSON.stringify(expectedReplacedNote))
    report.failures.push(`a replaced note shows as ${JSON.stringify(report.replacedNote)}.`);
  const turnOf = (task: string) => {
    const page = database.readConversationPage(agent.id, threadId, { type: "latest" }, 200).messages;
    return page.slice(page.findLastIndex((message) => message.author === "user" && message.text === task));
  };
  const turnEnd = (task: string) =>
    waitFor(`the turn of "${task}" to end`, () => turnOf(task).some(isAnswer) && isIdle(agents, agent.id));
  const promptArrived = (task: string) =>
    waitFor(`Claude to get "${task}"`, () => prompts().some((prompt) => prompt.includes(task)));
  const send = (text: string) => runCauseEffect(agents.sendMessage({ agentId: agent.id, text }));
  await send(STEERED_TASK);
  await waitFor("the note before the steer", () => turnOf(STEERED_TASK).some((message) => message.text === FIRST_NOTE));
  await send(STEER);
  await turnEnd(STEERED_TASK);
  await send(STEER_DURING_NOTE);
  await waitFor("Claude to write a part of its note", () => readFileSync(logPath, "utf8").includes('"openNote":true'));
  await send(STEER);
  await waitFor("Claude to have the steer during the note", () =>
    agents.listQueue(agent.id).deliveries.some(({ text, status }) => text === STEER && status === "running"),
  );
  writeFileSync(endNote, "");
  await turnEnd(STEER_DURING_NOTE);
  await send(STEER_BEFORE_NOTE);
  await promptArrived(STEER_BEFORE_NOTE);
  await send(STEER);
  await turnEnd(STEER_BEFORE_NOTE);
  await send(LATER_READ_FIRST);
  await waitFor("the note before two messages", () =>
    turnOf(LATER_READ_FIRST).some((message) => message.text === FIRST_NOTE),
  );
  await send(WAITING_STEER);
  await waitFor("Claude to have the message that waits", () =>
    agents.listQueue(agent.id).deliveries.some(({ text, status }) => text === WAITING_STEER && status === "running"),
  );
  await send(STEER);
  await turnEnd(LATER_READ_FIRST);
  busyMessageMode = "queue";
  await send(HELD_TURN);
  await promptArrived(HELD_TURN);
  await send(QUEUED_FIRST);
  await send(QUEUED_SECOND);
  writeFileSync(endNote, "");
  await turnEnd(QUEUED_FIRST);
  busyMessageMode = "steer";
  const desktopTexts = (rows: DesktopRow[]) => rows.flatMap((row) => (row.kind === "text" ? [row.body] : []));
  const steerViews = (messages: ConversationMessage[]): SteerViews => {
    const rows = toAgentMessages(messages);
    const phoneTexts = (updates?: Parameters<typeof projectChatMessages>[3]) =>
      projectChatMessages(messages, null, null, updates).flatMap((row) => (row.kind === "message" ? [row.body] : []));
    return {
      classic: desktopTexts(classicThreadRows(rows, "claude")),
      natural: desktopTexts(naturalThreadRows(rows, "claude", () => false)),
      phoneClassic: phoneTexts(),
      phoneNatural: phoneTexts({ provider: () => "claude" }),
    };
  };
  const upTo = (task: string, next: string) => {
    const messages = turnOf(task);
    return messages.slice(
      0,
      messages.findIndex((message) => message.text === next),
    );
  };
  const steeredMessages = upTo(STEERED_TASK, STEER_DURING_NOTE);
  const fromTeammate = (messages: ConversationMessage[], text: string) =>
    messages.map(
      (message): ConversationMessage =>
        message.text === text
          ? {
              ...message,
              author: "assistant",
              source: "assistant",
              itemType: "agent_message",
              exchange: {
                messageId: message.id,
                direction: "incoming",
                senderAgentId: "teammate",
                recipientAgentIds: [agent.id],
                replyToMessageId: null,
                deliveries: [],
              },
            }
          : message,
    );
  const duringNote = upTo(STEER_DURING_NOTE, STEER_BEFORE_NOTE);
  const readOutOfOrder = upTo(LATER_READ_FIRST, HELD_TURN);
  const asJoinedClient = (messages: ConversationMessage[]) =>
    messages.map(({ steered: _steered, ...message }): ConversationMessage => message);
  const steerCases = {
    "a user message during a tool step": [
      steeredMessages,
      [STEERED_TASK, STEER, STEER_ANSWER, TOOL_ANSWER],
      [STEERED_TASK, FIRST_NOTE, STEER, STEER_ANSWER, SECOND_NOTE, TOOL_ANSWER],
    ],
    "a teammate message during a tool step": [
      fromTeammate(steeredMessages, STEER),
      [STEERED_TASK, TOOL_ANSWER],
      [STEERED_TASK, FIRST_NOTE, STEER_ANSWER, SECOND_NOTE, TOOL_ANSWER],
    ],
    "a user message while Claude writes a note": [
      duringNote,
      [STEER_DURING_NOTE, STEER, STEER_ANSWER, TOOL_ANSWER],
      [STEER_DURING_NOTE, STEER, FIRST_NOTE, STEER_ANSWER, SECOND_NOTE, TOOL_ANSWER],
    ],
    "a user message while Claude writes a note, on a joined client": [
      asJoinedClient(duringNote),
      [STEER_DURING_NOTE, STEER, STEER_ANSWER, TOOL_ANSWER],
      [STEER_DURING_NOTE, STEER, FIRST_NOTE, STEER_ANSWER, SECOND_NOTE, TOOL_ANSWER],
    ],
    "a user message before the first note": [
      upTo(STEER_BEFORE_NOTE, LATER_READ_FIRST),
      [STEER_BEFORE_NOTE, STEER, STEER_ANSWER, TOOL_ANSWER],
      [STEER_BEFORE_NOTE, STEER, FIRST_NOTE, STEER_ANSWER, SECOND_NOTE, TOOL_ANSWER],
    ],
    "two user messages, the second read first": [
      readOutOfOrder,
      [LATER_READ_FIRST, WAITING_STEER, STEER, STEER_ANSWER, WAITING_ANSWER, TOOL_ANSWER],
      [LATER_READ_FIRST, FIRST_NOTE, WAITING_STEER, STEER, STEER_ANSWER, WAITING_ANSWER, TOOL_ANSWER],
    ],
    "a teammate message that waits, then a user message that Claude reads first": [
      fromTeammate(readOutOfOrder, WAITING_STEER),
      [LATER_READ_FIRST, STEER, STEER_ANSWER, TOOL_ANSWER],
      [LATER_READ_FIRST, FIRST_NOTE, STEER, STEER_ANSWER, WAITING_ANSWER, TOOL_ANSWER],
    ],
    "two queued messages that start one turn": [
      turnOf(QUEUED_FIRST),
      [QUEUED_FIRST, QUEUED_SECOND, TOOL_ANSWER],
      [QUEUED_FIRST, QUEUED_SECOND, FIRST_NOTE, TOOL_ANSWER],
    ],
  } satisfies Record<string, [ConversationMessage[], string[], string[]]>;
  for (const [label, [messages, classic, natural]] of Object.entries(steerCases)) {
    const views = steerViews(messages);
    report.steer[label] = views;
    for (const [view, texts] of Object.entries(views)) {
      const expected = view.endsWith("atural") ? natural : classic;
      if (JSON.stringify(texts) !== JSON.stringify(expected))
        report.failures.push(`${label}: ${view} shows ${JSON.stringify(texts)}, not ${JSON.stringify(expected)}.`);
    }
  }
  const shownReport = [{ text: REPORT, progress: true }];
  for (const [label, name] of [
    ["an empty thinking block", "REPORT-THEN-EMPTY-THINKING-FOLLOW-UP"],
    ["a redacted thinking block", "REPORT-THEN-REDACTED-THINKING-FOLLOW-UP"],
    ["visible thinking", "REPORT-THEN-VISIBLE-THINKING-FOLLOW-UP"],
    ["a tool step", "REPORT-THEN-TOOL-FOLLOW-UP"],
  ] as const)
    expect(
      `an ended answer, then a message with ${label} and a follow-up`,
      await runCase(name),
      FOLLOW_UP,
      shownReport,
      [REPORT],
    );
  const joinedReply = `${JOINED_REPORT}\n\n${FOLLOW_UP}`;
  expect(
    "an ended answer, then a message with only a follow-up",
    await runCase("REPORT-THEN-ONLY-FOLLOW-UP"),
    joinedReply,
    [],
  );
  expect(
    "an ended answer in two text blocks, then a message with only a follow-up",
    await runCase("TWO-BLOCKS-THEN-FOLLOW-UP"),
    `${CITED} ${joinedReply}`,
    [],
  );
  for (const [silent, name] of [
    ["NO_REPLY", "NO-REPLY-THEN-EMPTY-THINKING-FOLLOW-UP"],
    ["[SILENT]", "SILENT-THEN-EMPTY-THINKING-FOLLOW-UP"],
    ["[[no-update]]", "NO-UPDATE-THEN-EMPTY-THINKING-FOLLOW-UP"],
    ["[SILENT]", "SILENT-THEN-VISIBLE-THINKING-FOLLOW-UP"],
    ["[SILENT]", "SILENT-THEN-PLAIN-FOLLOW-UP"],
  ] as const)
    expect(`an ended ${silent}, then a follow-up (${name})`, await runCase(name), FOLLOW_UP, [
      { text: silent, progress: false },
    ]);
  expect(
    "an ended [SILENT], then an empty thinking block, a note, a tool step and the answer",
    await runCase("SILENT-THEN-NOTE-TOOL-ANSWER"),
    TOOL_ANSWER,
    [
      { text: "[SILENT]", progress: false },
      { text: SECOND_NOTE, progress: true },
    ],
    [],
    [SECOND_NOTE],
  );
  expect(
    "an ended answer, a message with only NO_REPLY, then an empty thinking block and a follow-up",
    await runCase("QUIET-MIDDLE-THEN-FOLLOW-UP"),
    FOLLOW_UP,
    shownReport,
    [REPORT],
  );
  for (const [silent, name] of [
    ["NO_REPLY", "REPORT-THEN-ONLY-NO-REPLY"],
    ["[[no-update]]", "REPORT-THEN-ONLY-NO-UPDATE"],
  ] as const)
    expect(`an ended answer, then a message with only ${silent}`, await runCase(name), QUIET_REPORT, []);
  expect(
    "an answer that a Stop hook blocks, then the answer again",
    await runCase("BLOCKED-REPORT-THEN-ANSWER"),
    ANSWER,
    shownReport,
    [],
    [REPORT],
  );

  const storedByOlderVersion = `${UPDATE_LABEL} ${UPDATE}`;
  const relabeled = database.connection
    .prepare(
      `UPDATE projection_thread_messages SET message_json = json_set(message_json, '$.text', ?)
       WHERE thread_id = ? AND json_extract(message_json, '$.text') = ?`,
    )
    .run(storedByOlderVersion, threadId, UPDATE);
  if (Number(relabeled.changes) !== 1)
    report.failures.push(`${relabeled.changes} messages got the text that an older version stored, not 1.`);
  const textsShownOnce = new Set([
    BROKEN_STREAM_ANSWER,
    storedByOlderVersion,
    SECOND_UPDATE,
    SHORT_UPDATE,
    TOKEN_STEPS,
  ]);
  const chat = () => {
    let page = database.readConversationPage(agent.id, threadId, { type: "latest" }, 200);
    const messages = [...page.messages];
    while (page.pageInfo.hasOlder && page.pageInfo.olderCursor) {
      const cursor = page.pageInfo.olderCursor;
      page = database.readConversationPage(agent.id, threadId, { type: "before", cursor }, 200);
      messages.unshift(...page.messages);
    }
    return messages;
  };
  const shownOnce = () =>
    chat()
      .filter((message) => [...textsShownOnce, UPDATE].some((text) => message.text.includes(text)))
      .map((message) => message.text);
  const historyImport = () => {
    const session = database.listProviderSessions(threadId)[0];
    return session ? database.providerHistoryImport(session.id) : null;
  };
  const followUps = () =>
    chat()
      .filter((message) =>
        [REPORT, JOINED_REPORT, QUIET_REPORT, FOLLOW_UP, "NO_REPLY", "[SILENT]", "[[no-update]]"].some((text) =>
          message.text.includes(text),
        ),
      )
      .map((message) => `${message.itemType}: ${message.text}`);
  const followUpsBefore = followUps();
  const thoughtsAndNotes = () =>
    chat()
      .filter((message) =>
        [REASONING, MIXED_UPDATE, UNKNOWN_BLOCK, IMPORTED_UPDATE, OLD_UPDATE, LAST_ANSWER].some((text) =>
          message.text.includes(text),
        ),
      )
      .map(({ id, itemType, text }) => {
        const place = id.endsWith(":reasoning") ? "thinking" : isNarrationItemId(id, "claude") ? "chat" : "steps";
        return `${itemType} ${place}: ${text}`;
      })
      .sort();
  if (!GATEWAY) {
    const removed = database.connection
      .prepare(
        "DELETE FROM projection_thread_messages WHERE thread_id = ? AND json_extract(message_json, '$.text') IN (?, ?)",
      )
      .run(threadId, IMPORTED_UPDATE, OLD_UPDATE);
    const grouped = database.connection
      .prepare(
        `UPDATE projection_thread_messages SET message_json = json_set(message_json, '$.text', ?)
         WHERE thread_id = ? AND message_id LIKE '%:reasoning' AND turn_id =
           (SELECT turn_id FROM projection_thread_messages
            WHERE thread_id = ? AND author = 'user' AND json_extract(message_json, '$.text') = ?)`,
      )
      .run(`${REASONING}\n${UPDATE_LABEL} ${OLD_UPDATE}`, threadId, threadId, "UPDATE-IN-AN-OLD-THINKING-GROUP");
    if (Number(removed.changes) !== 2 || Number(grouped.changes) !== 1)
      throw new Error(`The old chat was not made: ${removed.changes} removed, ${grouped.changes} grouped.`);
  }
  const placesBefore = thoughtsAndNotes();
  const restart = async () => {
    const importedBefore = historyImport()?.updatedAt;
    await runCauseEffect(agents.stop());
    database.close();
    ({ database, store, agents } = openWorkspace(true));
    await runCauseEffect(agents.initialize());
    await waitFor("the history import after the restart", () => {
      const state = historyImport();
      return state?.state === "complete" && state.updatedAt !== importedBefore;
    });
  };
  for (const time of ["first", "second"]) {
    await restart();
    const expected = [...placesBefore, ...(GATEWAY ? [] : [`commentary chat: ${IMPORTED_UPDATE}`])].sort();
    if (JSON.stringify(thoughtsAndNotes()) !== JSON.stringify(expected))
      report.failures.push(
        `after the ${time} restart the reasoning and the updates are ${JSON.stringify(thoughtsAndNotes())}, not ${JSON.stringify(expected)}.`,
      );
  }
  const importedTurns = database.connection
    .prepare("SELECT COUNT(DISTINCT turn_id) AS turns FROM projection_thread_messages WHERE thread_id = ?")
    .get(threadId);
  const shown = shownOnce();
  if (JSON.stringify(followUps()) !== JSON.stringify(followUpsBefore))
    report.failures.push(
      `after the restart the chat shows ${JSON.stringify(followUps())}, not ${JSON.stringify(followUpsBefore)}.`,
    );
  report.afterRestart = { importedTurns: Number(importedTurns?.turns ?? 0), shown };
  if (JSON.stringify(shown) !== JSON.stringify([...textsShownOnce]))
    report.failures.push(
      `after the restart the chat shows the broken-stream answer and the updates as ${JSON.stringify(shown)}.`,
    );
  await runCase("SHOWN-MESSAGE-TOOL-ANSWER");
  report.finishChecks = await waitFor("the finish check of the shown message", () => {
    const checks = prompts().filter((prompt) => prompt.includes(FINISH_CHECK));
    return checks.length > 0 && checks;
  });
  const shownToCheck = JSON.stringify(`<shown-message>\n${TOKEN_STEPS}\n</shown-message>`).slice(1, -1);
  if (report.finishChecks.length !== 1 || !report.finishChecks[0]?.includes(shownToCheck))
    report.failures.push(
      `the finish check does not get the message that Claude shows with its tool: ${JSON.stringify(report.finishChecks)}.`,
    );
  if (report.finishChecks.some((prompt) => prompt.includes(SHORT_UPDATE)))
    report.failures.push("the finish check gets a progress update as a shown message.");
  report.passed = report.failures.length === 0;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
