import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentEvent } from "@openbot/contracts/ipc";
import { localizeSourceText, TRANSLATED_LOCALES } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import { userErrorMessage } from "@openbot/user-errors";
import { getRecord, getString, isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser, waitForProvider as waitFor } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-safety-block-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-codex-safety-block-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const controlPath = join(root, "control.json");
const fakeCodex = join(root, "codex");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_FAKE_CODEX_CONTROL = controlPath;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const FAKE_CODEX = fakeCodexProgram({
  version: "0.177.4",
  models: [{ model: "gpt-6.3-astra", displayName: "GPT-6.3 Astra" }],
  logPath,
  setup: `const fs = require("node:fs");
let gone = null;
const notFound = (message) => write({ id: message.id, error: { code: -32600, message: "thread not found: " + message.params.threadId } });
const control = () => JSON.parse(fs.readFileSync(process.env.OPENBOT_FAKE_CODEX_CONTROL, "utf8"));`,
  cases: `    case "thread/start": return reply(message, { thread: { id: "thread-" + process.pid + "-" + (++threads), turns: [] } });
    case "thread/resume":
      if (params.threadId === gone) return notFound(message);
      return reply(message, { thread: { id: params.threadId, turns: [] } });
    case "thread/revert":
      if (control().revert) return reply(message, {});
      return write({ id: message.id, error: { code: -32601, message: "Method not found: thread/revert" } });
    case "turn/steer": return reply(message, { turnId: params.expectedTurnId });
    case "turn/start": {
      if (control().missing) gone ??= params.threadId;
      if (params.threadId === gone) return notFound(message);
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const { block = null, info = "cyberPolicy", tool = false, onlyCompleted = false, retryFirst = false } = control();
      startTurn(message, turnId);
      write({ method: "item/started", params: { threadId: params.threadId, turnId, item: { type: "userMessage", id: "user-" + turnId, content: params.input } } });
      if (control().silent) return;
      setTimeout(() => {
        if (block !== null) {
          if (tool) {
            const item = { type: "commandExecution", id: "command-" + turnId, command: "nmap -sV 10.0.0.1", status: "completed", exitCode: 0, aggregatedOutput: "scan" };
            write({ method: "item/started", params: { threadId: params.threadId, turnId, item: { ...item, status: "inProgress" } } });
            write({ method: "item/completed", params: { threadId: params.threadId, turnId, item } });
          }
          const error = { message: block, codexErrorInfo: info, additionalDetails: null };
          if (retryFirst) write({ method: "error", params: { threadId: params.threadId, turnId, error, willRetry: true } });
          if (!onlyCompleted) write({ method: "error", params: { threadId: params.threadId, turnId, error, willRetry: false } });
          write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: turnId, status: "failed", error } } });
          return;
        }
        finish(params.threadId, turnId);
      }, 50);
      return;
    }`,
  onMessage: `log({ method: message.method ?? null, params: message.params ?? null });`,
});

interface Control {
  block?: string;
  info?: string;
  tool?: boolean;
  onlyCompleted?: boolean;
  retryFirst?: boolean;
  revert?: boolean;
  silent?: boolean;
  missing?: boolean;
}

interface StepReport {
  name: string;
  deliveryStatus: string;
  deliveryError: string | null;
  phoneText: string;
  historyText: string | null;
  reverts: number;
  passed: boolean;
}

const report: { steps: StepReport[]; passed: boolean; error?: string } = { steps: [], passed: false };

function requestCount(method: string): number {
  return readJsonLines<unknown>(logPath).filter((entry) => isRecord(entry) && getString(entry, "method") === method)
    .length;
}

function lastRequest(method: string) {
  const entry = readJsonLines<unknown>(logPath).findLast(
    (line) => isRecord(line) && getString(line, "method") === method,
  );
  return getRecord(entry, "params") ?? {};
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
await writeFile(controlPath, JSON.stringify({}));
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
});
const errors: string[] = [];
agents.on("event", (event: AgentEvent) => {
  if (event.type === "error") errors.push(event.message);
});

const SHORT = "This content was flagged for possible cybersecurity risk.";
const LONG =
  "This content was flagged for possible cybersecurity risk. If this seems wrong, try rephrasing your request. To get authorized for security work, join the Trusted Access for Cyber program: https://chatgpt.com/cyber. Learn more about how cyber safety checks work and what you can do next at https://developers.openai.com/codex/concepts/cyber-safety";
const PHONE_FALLBACK = "The phone shows its generic failure text.";
const SAFETY = "blocked this message because of its safety rules";
const UNINTENDED = "This request was blocked by our safety systems. Reason: Potentially unintended activity.";
const COMPACTION_UNINTENDED = `Error running remote compact task: ${UNINTENDED}`;
const USAGE_POLICY = "Invalid prompt: your prompt was flagged as potentially violating our usage policy.";
const USAGE_POLICY_WITH_LINK = `${USAGE_POLICY} Please try again with a different prompt: https://platform.openai.com/docs/guides/reasoning#advice-on-prompting`;
const REJECTED_REPLAY = "Request blocked.";
const BANNER_LIMIT = 300;
const LONGEST_REASON = `${"w".repeat(84)}.`;
const blockNotices = (reason: string) => ({
  mainChat: sourceText("error.provider.codexSafetyBlockedAdvice", { provider: "ChatGPT", reason }),
  channel: sourceText("error.provider.codexSafetyBlockedChannelAdvice", { provider: "ChatGPT", reason }),
  thread: sourceText("error.provider.codexSafetyBlockedThreadAdvice", { provider: "ChatGPT", reason }),
  linkedChat: sourceText("error.provider.codexSafetyBlockedLinkedChatAdvice", { provider: "ChatGPT", reason }),
});
const BLOCKED = blockNotices(SHORT);
const REFUSAL = blockNotices(USAGE_POLICY).mainChat;
const ENGLISH_ADVICE = ["blocked this message", "Send your request again", "keeps blocking your messages"];
const STOPPED_CHAT = sourceText("error.provider.codexChatStopped", { provider: "ChatGPT", reason: UNINTENDED });
const STOPPED_SIDE_THREAD = sourceText("error.provider.codexConversationStopped", {
  provider: "ChatGPT",
  reason: UNINTENDED,
});
const STOPPED_CHAT_COMPACTION = sourceText("error.provider.codexChatStopped", {
  provider: "ChatGPT",
  reason: COMPACTION_UNINTENDED,
});
const STOPPED_SIDE_THREAD_COMPACTION = sourceText("error.provider.codexConversationStopped", {
  provider: "ChatGPT",
  reason: COMPACTION_UNINTENDED,
});
const STOPPED_LINKED_CHAT_COMPACTION = sourceText("error.provider.codexLinkedChatStopped", {
  provider: "ChatGPT",
  reason: COMPACTION_UNINTENDED,
});
const STOPPED_LINKED_CHAT = sourceText("error.provider.codexLinkedChatStopped", {
  provider: "ChatGPT",
  reason: UNINTENDED,
});

try {
  for (const locale of TRANSLATED_LOCALES)
    for (const [name, notice] of Object.entries(blockNotices(LONGEST_REASON))) {
      const { length } = localizeSourceText(notice, locale);
      assert.ok(length <= BANNER_LIMIT, `${name} in ${locale}: ${length} characters do not fit in the error banner`);
    }
  for (const locale of TRANSLATED_LOCALES.filter((entry) => entry !== "en"))
    for (const [name, notice] of Object.entries(BLOCKED)) {
      const shown = localizeSourceText(notice, locale);
      assert.ok(shown.includes(SHORT), `${name} in ${locale}: the reason is missing`);
      for (const advice of ENGLISH_ADVICE)
        assert.ok(!shown.includes(advice), `${name} in ${locale}: a part stays in English: ${shown}`);
    }
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Security reviewer",
      description: "Checks a Codex chat after a safety block.",
      avatarSeed: "codex-safety-block",
      avatarHue: null,
      initialMessage: "Remember the code word HERON.",
    }),
  );
  await waitFor("the first turn to end", () => {
    const busy = agents
      .listQueue(agent.id)
      .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
    return requestCount("turn/start") > 0 && !busy;
  });

  const step = async (name: string, text: string, control: Control, taskId?: string) => {
    await writeFile(controlPath, JSON.stringify(control));
    const revertsBefore = requestCount("thread/revert");
    const receipt = await runCauseEffect(
      agents.sendMessage({ agentId: agent.id, text, ...(taskId ? { taskId } : {}) }),
    );
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, `${name}: no delivery`);
    const deliveryStatus = await waitFor(`${name} to end`, () => {
      const status = mailbox.getDelivery(deliveryId)?.delivery.status;
      return status === "completed" || status === "failed" || status === "interrupted" ? status : null;
    });
    const deliveryError = mailbox.getDelivery(deliveryId)?.delivery.error ?? null;
    const conversation = taskId
      ? agents.readTask(agent.id, taskId)
      : await runCauseEffect(agents.readConversation(agent.id));
    const historyText =
      conversation.messages.filter((message) => message.id.endsWith(":turn-failure")).at(-1)?.text ?? null;
    const result: StepReport = {
      name,
      deliveryStatus,
      deliveryError,
      phoneText: userErrorMessage(deliveryError, PHONE_FALLBACK),
      historyText,
      reverts: requestCount("thread/revert") - revertsBefore,
      passed: false,
    };
    report.steps.push(result);
    return result;
  };

  const expectDeliveryText = (result: StepReport, expected: string) => {
    assert.ok((result.deliveryError?.length ?? 0) <= 400, `${result.name}: the failure text is too long to show`);
    assert.equal(result.deliveryStatus, "failed", `${result.name}: the turn did not fail`);
    assert.ok(result.phoneText.includes(expected), `${result.name}: the phone shows ${result.phoneText}`);
  };

  const expectSafetyText = (result: StepReport, expected = SAFETY) => {
    expectDeliveryText(result, expected);
    assert.ok(result.historyText?.includes(expected), `${result.name}: the history shows ${result.historyText}`);
    result.passed = true;
  };

  const scenarios: Array<[string, Control]> = [
    ["a block after a step", { block: SHORT, tool: true }],
    ["a short follow-up is blocked again", { block: SHORT }],
    ["a block with the full provider text", { block: LONG }],
    ["a block with the full provider text after a step", { block: LONG, tool: true }],
    ["a removed block with the full provider text", { block: LONG, revert: true }],
    ["a block reported only when the turn ends", { block: SHORT, onlyCompleted: true }],
    ["a block after a retried error", { block: SHORT, retryFirst: true, onlyCompleted: true }],
  ];
  const failures: string[] = [];
  for (const [index, [name, control]] of scenarios.entries()) {
    const result = await step(name, `Follow-up ${index + 1}.`, control);
    try {
      expectSafetyText(result);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  const refused = { block: USAGE_POLICY, info: "other" };
  const refusals: Array<[string, Control, string, number]> = [
    ["a removed usage policy refusal", { ...refused, revert: true }, REFUSAL, 1],
    [
      "a removed usage policy refusal with a link",
      { ...refused, block: USAGE_POLICY_WITH_LINK, revert: true },
      REFUSAL,
      1,
    ],
    ["a usage policy refusal that Codex kept", refused, REFUSAL, 1],
    ["a usage policy refusal after a step", { ...refused, tool: true, revert: true }, REFUSAL, 0],
    [
      "a usage policy refusal reported only when the turn ends",
      { ...refused, onlyCompleted: true, revert: true },
      REFUSAL,
      1,
    ],
  ];
  for (const [name, control, expected, reverts] of refusals) {
    const result = await step(name, "Separate the artwork.", control);
    try {
      expectSafetyText(result, expected);
      assert.equal(result.reverts, reverts, `${name}: OpenBot sent ${result.reverts} reverts`);
    } catch (error) {
      result.passed = false;
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  const replay = await step("a rejected replay", "Hello.", { block: REJECTED_REPLAY, info: "other", revert: true });
  assert.equal(replay.deliveryStatus, "failed", `${replay.name}: the turn did not fail`);
  assert.ok(!replay.deliveryError?.includes(SAFETY), `${replay.name}: the chat shows ${replay.deliveryError}`);
  assert.equal(replay.reverts, 0, `${replay.name}: OpenBot removed the message`);
  replay.passed = true;

  const stopped = { block: UNINTENDED, info: "misalignmentPolicyViolation" };
  const stoppedChat = await step("a stopped chat reported only when the turn ends", "Hello.", {
    ...stopped,
    onlyCompleted: true,
    revert: true,
  });
  expectSafetyText(stoppedChat, STOPPED_CHAT);

  const stoppedCompaction = { ...stopped, block: COMPACTION_UNINTENDED, revert: true };
  const compactionStops: Array<[string, Control]> = [
    ["a chat stopped in a compaction", stoppedCompaction],
    ["a chat stopped in a compaction, reported at the end", { ...stoppedCompaction, onlyCompleted: true }],
  ];
  for (const [name, control] of compactionStops) {
    const turnsBefore = requestCount("turn/start");
    const result = await step(name, "Hello.", control);
    expectSafetyText(result, STOPPED_CHAT_COMPACTION);
    assert.equal(result.reverts, 0, `${name}: OpenBot removed the message`);
    assert.equal(requestCount("turn/start") - turnsBefore, 1, `${name}: OpenBot sent the message again`);
  }

  await writeFile(controlPath, JSON.stringify({}));
  const task = await runCauseEffect(agents.startTask({ agentId: agent.id, text: "Look at this on the side." }));
  await waitFor("the side thread to answer", () =>
    agents.readTask(agent.id, task.id).messages.some((message) => message.text === "Done."),
  );
  const sideThread = await step("a stopped side thread", "Hello.", { ...stopped, revert: true }, task.id);
  expectDeliveryText(sideThread, STOPPED_SIDE_THREAD);
  sideThread.passed = true;
  const sideCompaction = await step("a side thread stopped in a compaction", "Hello.", stoppedCompaction, task.id);
  expectDeliveryText(sideCompaction, STOPPED_SIDE_THREAD_COMPACTION);
  assert.equal(sideCompaction.reverts, 0, `${sideCompaction.name}: OpenBot removed the message`);
  sideCompaction.passed = true;

  await writeFile(controlPath, JSON.stringify({}));
  const sideTask = await runCauseEffect(agents.startTask({ agentId: agent.id, text: "Look at this too." }));
  await waitFor("the second side thread to answer", () =>
    agents.readTask(agent.id, sideTask.id).messages.some((message) => message.text === "Done."),
  );
  const threadBlocks: Array<[string, Control, number]> = [
    ["a blocked side thread that keeps the message", { block: LONG, tool: true, revert: true }, 0],
    ["a blocked follow-up in that side thread", { block: SHORT, revert: true }, 1],
  ];
  for (const [name, control, reverts] of threadBlocks) {
    const result = await step(name, "Why did it fail?", control, sideTask.id);
    expectDeliveryText(result, BLOCKED.thread);
    assert.equal(result.reverts, reverts, `${name}: OpenBot sent ${result.reverts} reverts`);
    result.passed = true;
  }
  const turnsBefore = requestCount("turn/start");
  const sideBlock = await step(
    "a side thread with a blocked compaction",
    "Hello.",
    { block: `Error running remote compact task: ${SHORT}`, revert: true },
    sideTask.id,
  );
  expectDeliveryText(sideBlock, sourceText("error.provider.codexCompactionRefused", { provider: "ChatGPT" }));
  assert.equal(sideBlock.reverts, 0, `${sideBlock.name}: OpenBot removed the message`);
  assert.equal(requestCount("turn/start") - turnsBefore, 2, `${sideBlock.name}: the message did not run twice`);
  sideBlock.passed = true;

  await writeFile(controlPath, JSON.stringify(stopped));
  const connection = agents.messaging.store.ensureConnection("whatsapp", "48100000000", "Phone");
  agents.messaging.store.updateConnection(connection.connectionId, { enabled: true });
  const receive = (key: string) =>
    agents.messaging.receive({
      connectionId: connection.connectionId,
      agentId: agent.id,
      platformChannelId: "client@s.whatsapp.net",
      threadKey: "client",
      isDirect: true,
      title: "Client",
      text: "Hello.",
      sourcePaths: [],
      origin: { authorId: "48200000000", authorName: "Client", platformMessageId: key },
      idempotencyKey: `whatsapp:${key}`,
    });
  const received = await runCauseEffect(receive("client-message"));
  assert.equal(received.status, "queued");
  const linkedError = await waitFor("the linked chat to fail", () =>
    errors.find((text) => text.includes("linked chat")),
  );
  assert.equal(linkedError, STOPPED_LINKED_CHAT);
  await writeFile(controlPath, JSON.stringify(stoppedCompaction));
  const linkedReverts = requestCount("thread/revert");
  assert.equal((await runCauseEffect(receive("client-message-2"))).status, "queued");
  await waitFor("the linked chat to stop in a compaction", () => errors.includes(STOPPED_LINKED_CHAT_COMPACTION));
  assert.equal(requestCount("thread/revert"), linkedReverts, "OpenBot removed the message of the linked chat");

  await writeFile(controlPath, JSON.stringify({ block: SHORT, revert: true }));
  assert.equal((await runCauseEffect(receive("client-message-3"))).status, "queued");
  await waitFor("the linked chat to show the block", () => errors.includes(BLOCKED.linkedChat));

  const channelId = randomUUID();
  const owner = { id: "local", name: "Alex" };
  await runCauseEffect(
    agents.channels.command(
      {
        type: "save",
        operationId: randomUUID(),
        channelId,
        draft: {
          name: "reviews",
          title: "",
          instructions: "Answer each request.",
          members: [{ agentId: agent.id }],
          leadAgentId: agent.id,
        },
      },
      owner,
    ),
  );
  await runCauseEffect(
    agents.channels.command(
      {
        type: "send",
        operationId: randomUUID(),
        channelId,
        text: "Hello.",
        recipientAgentId: agent.id,
        replyToMessageId: null,
        attachmentDraftIds: [],
      },
      owner,
    ),
  );
  await waitFor("the channel to show the block", () => errors.includes(BLOCKED.channel));

  const mainBlocks: Array<[string, Control]> = [
    ["a kept block in the main chat", { block: SHORT, tool: true }],
    ["a removed block in the main chat", { block: SHORT, revert: true }],
  ];
  for (const [name, control] of mainBlocks) expectSafetyText(await step(name, "Hi.", control), BLOCKED.mainChat);

  const picture = join(root, "receipt.png");
  await writeFile(
    picture,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  const lastPrompt = () => JSON.stringify(lastRequest("turn/start").input);
  const stopTurn = async (
    name: string,
    text: string,
    {
      control,
      pictures,
      steered,
      reverts,
    }: { control: Control; pictures: string[]; steered?: string; reverts: number },
  ) => {
    await writeFile(controlPath, JSON.stringify({ ...control, silent: true }));
    const revertsBefore = requestCount("thread/revert");
    const send = async (message: string, paths: string[]) => {
      const drafts = await runCauseEffect(mailbox.prepareAttachments(paths));
      const receipt = await runCauseEffect(
        agents.sendMessage({ agentId: agent.id, text: message, attachmentDraftIds: drafts.map((draft) => draft.id) }),
      );
      return receipt.deliveries[0]?.id ?? "";
    };
    const deliveryId = await send(text, pictures);
    const turnId = await waitFor(`${name} to run`, () => {
      const delivery = mailbox.getDelivery(deliveryId)?.delivery;
      return delivery?.status === "running" ? delivery.turnId : null;
    });
    if (steered) {
      const steersBefore = requestCount("turn/steer");
      await send(steered, [picture]);
      await waitFor(`${name} to get the second message`, () => requestCount("turn/steer") > steersBefore);
    }
    const prompt = lastPrompt();
    await runCauseEffect(agents.interrupt(agent.id, turnId));
    const deliveryStatus = await waitFor(`${name} to stop`, () => {
      const status = mailbox.getDelivery(deliveryId)?.delivery.status;
      return status === "running" ? null : status;
    });
    const result: StepReport = {
      name,
      deliveryStatus,
      deliveryError: null,
      phoneText: "",
      historyText: null,
      reverts: requestCount("thread/revert") - revertsBefore,
      passed: false,
    };
    report.steps.push(result);
    assert.equal(result.reverts, reverts, `${name}: OpenBot sent ${result.reverts} reverts`);
    assert.equal(prompt.includes('"localImage"'), pictures.length > 0, `${name}: wrong pictures in the prompt`);
    result.passed = true;
    return prompt;
  };
  const nextPrompt = async (name: string, expected: string[], absent: string[]) => {
    const next = await step(name, "Reply only with OK.", {});
    assert.equal(next.deliveryStatus, "completed", `${name}: ${next.deliveryError}`);
    const prompt = lastPrompt();
    for (const part of expected) assert.ok(prompt.includes(part), `${name}: the prompt does not name ${part}`);
    for (const part of [...absent, '"localImage"'])
      assert.ok(!prompt.includes(part), `${name}: the prompt contains ${part}`);
    next.passed = true;
  };
  const REMOVED = "OpenBot took that turn out of this session";
  const removed = { control: { revert: true }, pictures: [picture], reverts: 1 };

  await stopTurn("a stopped picture", "Read HERON.", { ...removed, steered: "Read OSPREY." });
  await stopTurn("a second stopped picture", "Read EGRET.", removed);
  await nextPrompt(
    "the message after two stopped pictures",
    [REMOVED, "Read HERON.", "Read OSPREY.", "Read EGRET.", "receipt.png"],
    [],
  );
  await nextPrompt("the message after that", [], [REMOVED]);

  await stopTurn("a stopped picture that Codex keeps", "Read STORK.", { ...removed, control: {} });
  await nextPrompt("the message after a kept picture", [], [REMOVED]);
  await stopTurn("a stopped text message", "Read CRANE.", { control: { revert: true }, pictures: [], reverts: 0 });
  await nextPrompt("the message after a stopped text", [], [REMOVED]);

  await stopTurn("a stopped text message with a later picture", "Read ROBIN.", {
    control: { revert: true },
    pictures: [],
    steered: "Read FINCH.",
    reverts: 1,
  });
  await nextPrompt("the message after a later picture", [REMOVED, "Read ROBIN.", "Read FINCH.", "receipt.png"], []);

  await stopTurn("a stopped turn with an unread message", "Read WREN.", {
    control: {},
    pictures: [],
    steered: "Read LARK.",
    reverts: 1,
  });
  const command = await stopTurn("a stopped command with a picture", "/check RAVEN.", removed);
  assert.ok(!command.includes("Read LARK."), "a typed command got the unread message");
  await nextPrompt("the message after a stopped command", [REMOVED, "Read LARK.", "/check RAVEN."], ["Read WREN."]);
  await nextPrompt("the message after both notes", [], [REMOVED, "Read LARK."]);

  const history = await stopTurn("a stopped picture with the chat history", "Read SWAN.", {
    ...removed,
    control: { revert: true, missing: true },
  });
  assert.ok(history.includes("Read CRANE."), "the new session did not get the chat history");
  const blockedNote = await step("a block of the message with the note", "Hello.", { block: SHORT, revert: true });
  for (const part of [REMOVED, "Read CRANE.", "Read SWAN."])
    assert.ok(lastPrompt().includes(part), `the next message does not name ${part}`);
  assert.equal(blockedNote.reverts, 0, "OpenBot removed the note from the session");
  blockedNote.passed = true;

  const after = await step("the chat continues after that", "Something else.", {});
  assert.equal(after.deliveryStatus, "completed", `${after.name}: ${after.deliveryError}`);
  after.passed = true;
  assert.deepEqual(failures, []);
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
