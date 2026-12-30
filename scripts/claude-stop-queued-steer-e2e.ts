import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, defaultProviderModel } from "@openbot/contracts/ipc";
import { readJsonLines } from "./complete-lines";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { claudeProgram, claudeTranscript } from "./provider-fakes/claude-program";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { isIdle, waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-stop-queued-steer-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-claude-stop-queued-steer-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const claudeConfig = join(home, ".claude");
const projectsDir = join(claudeConfig, "projects", "stand-in");
const holdMarker = join(root, "holding");
const claudeExecutable = join(root, "claude");
const CLAUDE_MODEL = defaultProviderModel("claude");
const OLD_CLI = process.argv.includes("--old-cli");
const OPENBOT_STOP = process.argv.includes("--openbot-stop");
const MODE = OPENBOT_STOP ? "openbot-stop" : OLD_CLI ? "old-cli" : "cancel-queued";
const cliLog = join(root, "cli-events.jsonl");
const STEERED_MESSAGE = "Use the new picture instead.";
const STEER_ANSWER = "Rendering again with the new picture.";
const AFTER_STOP_MESSAGE = "after-stop";
const AFTER_STOP_ANSWER = "Done.";

process.env.HOME = home;
process.env.OPENBOT_CLAUDE_PATH = claudeExecutable;
process.env.CLAUDE_CONFIG_DIR = claudeConfig;
mkdirSync(projectsDir, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const STAND_IN_CLAUDE = claudeProgram({
  version: "2.1.302",
  body: `${claudeTranscript(projectsDir)}
const capabilities = ${JSON.stringify(OLD_CLI ? ["interrupt_receipt_v1"] : ["interrupt_receipt_v1", "interrupt_cancel_queued_v1"])};
const log = (event) => fs.appendFileSync(${JSON.stringify(cliLog)}, JSON.stringify(event) + "\\n");
const begin = (message) => {
  save({ type: "user", uuid: message.uuid, message: message.message });
  write(frame({ type: "system", subtype: "init", capabilities, uuid: randomUUID() }));
  write(frame({ type: "stream_event", uuid: randomUUID(), user_message_uuid: message.uuid, user_message_uuids: [message.uuid],
    event: { type: "message_start", message: { id: "msg_" + message.uuid, type: "message", role: "assistant", content: [] } } }));
};
const toolStep = (message) => {
  const uuid = randomUUID();
  const reply = { id: "msg_tool_" + message.uuid, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content: [{ type: "tool_use", id: "toolu_" + message.uuid.replaceAll("-", ""), name: "Bash", input: { command: "python3 render.py" } }],
    stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 } };
  save({ type: "assistant", uuid, message: reply });
  write(frame({ type: "assistant", uuid, message: reply, user_message_uuid: message.uuid }));
};
const result = (fields) =>
  write(frame({ type: "result", uuid: randomUUID(), duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0,
    usage: { input_tokens: 1, output_tokens: 1 }, permission_denials: [], ...fields }));
const finish = (message, text) => {
  const uuid = randomUUID();
  const reply = { id: "msg_" + message.uuid, type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
    content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
  save({ type: "assistant", uuid, message: reply });
  write(frame({ type: "assistant", uuid, message: reply, user_message_uuid: message.uuid }));
  result({ subtype: "success", is_error: false, result: text, terminal_reason: "completed" });
};
let held = null;
let queued = [];
let pendingCancel = null;
const runQueued = (message) => {
  log({ event: "ran", uuid: message.uuid });
  begin(message);
  toolStep(message);
  finish(message, ${JSON.stringify(STEER_ANSWER)});
};
const interrupt = (request) => {
  const cancelled = request.cancel_queued === true && capabilities.includes("interrupt_cancel_queued_v1") ? queued : [];
  queued = queued.filter((message) => !cancelled.includes(message));
  log({ event: "interrupt", cancelQueued: request.cancel_queued === true, stillQueued: queued.map((message) => message.uuid) });
  const receipt = { still_queued: queued.map((message) => message.uuid), ...(cancelled.length > 0 ? { cancelled: cancelled.map((message) => message.uuid) } : {}) };
  const after = () => {
    if (!held) return;
    write(frame({ type: "user", uuid: randomUUID(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_" + held.uuid.replaceAll("-", ""), content: "The user doesn't want to proceed with this tool use.", is_error: true }] } }));
    result({ subtype: "error_during_execution", is_error: true, errors: [], terminal_reason: "aborted_tools" });
    held = null;
    const survivors = queued;
    queued = [];
    for (const message of survivors) runQueued(message);
    log({ event: "drained", ran: survivors.length });
  };
  return { receipt, after };
};
const turn = (message) => {
  if (held) {
    queued.push(message);
    log({ event: "queued", uuid: message.uuid, priority: message.priority ?? null });
    return;
  }
  begin(message);
  log({ event: "prompt", text: JSON.stringify(message.message) });
  if (pendingCancel) {
    log({ event: "reply-on-next-turn", uuid: message.uuid });
    write(pendingCancel);
    pendingCancel = null;
  }
  if (JSON.stringify(message.message).includes("stop-steer")) {
    toolStep(message);
    held = message;
    fs.writeFileSync(${JSON.stringify(holdMarker)}, message.uuid);
    return;
  }
  write(frame({ type: "stream_event", uuid: randomUUID(),
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: ${JSON.stringify(AFTER_STOP_ANSWER)} } } }));
  finish(message, ${JSON.stringify(AFTER_STOP_ANSWER)});
};`,
  onMessage: `    if (message.type === "control_request") {
      const request = message.request ?? {};
      let response = {};
      let after = null;
      if (request.subtype === "interrupt") {
        const stop = interrupt(request);
        response = stop.receipt;
        after = stop.after;
      } else if (request.subtype === "cancel_async_message") {
        const before = queued.length;
        queued = queued.filter((entry) => entry.uuid !== request.message_uuid);
        log({ event: "cancel_async_message", uuid: request.message_uuid, cancelled: queued.length < before });
        response = { cancelled: queued.length < before };
        if (held && JSON.stringify(held.message).includes("finish-before-cancel")) {
          pendingCancel = { type: "control_response", response: { subtype: "success", request_id: message.request_id, response } };
          finish(held, "Finished before cancellation.");
          held = null;
          continue;
        }
      }
      write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response } });
      if (after) after();
      continue;
    }`,
});

const report: {
  mode: string;
  steerDeliveryId?: string | undefined;
  cliEvents?: unknown[];
  steerAnswers?: number;
  afterStopAnswered?: boolean;
  passed: boolean;
  error?: string;
} = { mode: MODE, passed: false };

type CliEvent = {
  event: string;
  text?: string;
  uuid?: string;
  ran?: number;
  cancelQueued?: boolean;
  cancelled?: boolean;
  stillQueued?: string[];
};

const cliEvents = () => readJsonLines<CliEvent>(cliLog);

await writeFile(claudeExecutable, STAND_IN_CLAUDE, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const standIns: ClaudeStandIn[] = [];
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "claude",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
  busyMessageMode: () => "steer",
  clientFactory: (_provider, cli) => {
    const standIn = new ClaudeStandIn(new ClaudeAgentClient(cli), CLAUDE_MODEL);
    standIns.push(standIn);
    return standIn;
  },
});
const shownTexts = (agentId: string, threadId: string) =>
  database.readConversationPage(agentId, threadId, { type: "latest" }, 100).messages.map((message) => message.text);
try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Stop with a queued steer",
      description: "Checks that Stop also stops a message that waits in the Claude queue.",
      avatarSeed: "stop-queued-steer",
      avatarHue: null,
      initialMessage: "stop-steer",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  const heldTurnId = await waitFor("the stand-in to run its tool step", () =>
    existsSync(holdMarker) ? readFileSync(holdMarker, "utf8") : null,
  );
  const threadId = store.list().find((item) => item.id === agent.id)?.threadId;
  assert.ok(threadId, "The agent has a chat thread.");
  const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: STEERED_MESSAGE }));
  report.steerDeliveryId = receipt.deliveries[0]?.id;
  await waitFor("the message to wait in the Claude queue", () => cliEvents().some((entry) => entry.event === "queued"));
  if (OPENBOT_STOP) {
    const session = store.database.activeProviderSession(threadId, "claude")?.externalSessionId;
    const standIn = standIns.at(-1);
    assert.ok(standIn && session, "The Claude session runs.");
    await runCauseEffect(
      standIn.request("turn/interrupt", { threadId: session, turnId: heldTurnId }, (value: unknown) => value),
    );
  } else await runCauseEffect(agents.interrupt(agent.id, heldTurnId, undefined, { dropsQueued: true }));
  const drained = await waitFor("the stand-in to end the stopped turn", () =>
    cliEvents().find((entry) => entry.event === "drained"),
  );
  await waitFor("the agent to be idle after Stop", () => isIdle(agents, agent.id));
  report.cliEvents = cliEvents();
  report.steerAnswers = shownTexts(agent.id, threadId).filter((text) => text === STEER_ANSWER).length;
  if (OPENBOT_STOP) {
    assert.equal(drained.ran, 1, "A stop that OpenBot sends by itself keeps the queued message.");
    assert.ok(
      cliEvents().some((entry) => entry.event === "interrupt" && !entry.cancelQueued),
      "A stop that OpenBot sends by itself does not cancel queued messages.",
    );
    report.passed = true;
  } else {
    assert.equal(drained.ran, 0, "No queued message runs after Stop.");
    assert.equal(report.steerAnswers, 0, "The chat shows no new work after Stop.");
    assert.ok(
      OLD_CLI
        ? cliEvents().some((entry) => entry.event === "cancel_async_message" && entry.cancelled)
        : cliEvents().some((entry) => entry.event === "interrupt" && entry.cancelQueued),
      OLD_CLI
        ? "Stop cancels the queued message before the interrupt."
        : "Stop asks the CLI to cancel queued messages.",
    );
    await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: AFTER_STOP_MESSAGE }));
    await waitFor("the next message to get its answer", () =>
      shownTexts(agent.id, threadId).includes(AFTER_STOP_ANSWER),
    );
    report.afterStopAnswered = true;
    const lastPrompt = () => cliEvents().findLast((entry) => entry.event === "prompt")?.text ?? "";
    assert.ok(
      lastPrompt().includes(AFTER_STOP_MESSAGE) && lastPrompt().split(STEERED_MESSAGE).length === 2,
      "The next message tells Claude once about the message that the stopped turn did not read.",
    );
    await waitFor("the agent to be idle again", () => isIdle(agents, agent.id));
    await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "one-more" }));
    await waitFor("one more prompt", () => lastPrompt().includes("one-more"));
    assert.ok(!lastPrompt().includes(STEERED_MESSAGE), "Only one message tells Claude about it.");
    if (OLD_CLI) {
      await waitFor("the next message to finish", () => isIdle(agents, agent.id));
      const before = cliEvents().length;
      await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "stop-steer finish-before-cancel" }));
      const finishingId = await waitFor("the second tool step", () => {
        const id = readFileSync(holdMarker, "utf8");
        return id !== heldTurnId && id;
      });
      await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: STEERED_MESSAGE }));
      const events = () => cliEvents().slice(before);
      await waitFor("a second queued message", () => events().some((entry) => entry.event === "queued"));
      const stopping = runCauseEffect(agents.interrupt(agent.id, finishingId, undefined, { dropsQueued: true }));
      await waitFor("the first turn to finish before the cancel reply", () => isIdle(agents, agent.id));
      await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: AFTER_STOP_MESSAGE }));
      await stopping;
      await waitFor("the new turn to finish", () => isIdle(agents, agent.id));
      report.cliEvents = cliEvents();
      assert.ok(events().some((entry) => entry.event === "reply-on-next-turn"));
      assert.ok(!events().some((entry) => entry.event === "interrupt"), "Stop must not interrupt the next turn.");
      assert.equal(shownTexts(agent.id, threadId).filter((text) => text === AFTER_STOP_ANSWER).length, 3);
      assert.ok(!lastPrompt().includes(STEERED_MESSAGE), "A turn that finished before Stop leaves no note.");
    }
    report.passed = true;
  }
} catch (error) {
  report.cliEvents = cliEvents();
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, `report-${MODE}.json`);
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${file}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
