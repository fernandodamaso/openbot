import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { agentProviderName } from "@openbot/contracts/agent-providers";
import { AGENT_PROVIDERS, type AgentEvent } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { HANDOFF_START } from "../src/backend/agent/delivery-content";
import { type CodexRequestEntry, fakeCodexProgram, readCodexRequests } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser, waitForProvider as waitFor } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-unreadable-audio-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-unreadable-audio-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const controlPath = join(root, "control.json");
const fakeCodex = join(root, "codex");
const picturePath = join(root, "screenshot.png");
const UNREADABLE =
  "We couldn't read the audio input. Please remove or replace the affected audio attachment and try again.";
const REFUSED = "Audio input is not available.";
const OTHER = "The request has too many tokens for this model.";
const REFUSED_IMAGE = "Invalid image in your last message. Please remove it and try again.";
const REWORDED = [
  "We could not read the audio input.",
  "We couldn’t read the audio input.",
  "Unable to process the audio input.",
  "The model cannot decode this audio input.",
];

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
const control = () => JSON.parse(fs.readFileSync(process.env.OPENBOT_FAKE_CODEX_CONTROL, "utf8"));`,
  cases: `    case "thread/start": return reply(message, { thread: { id: "thread-" + process.pid + "-" + (++threads), turns: [] } });
    case "turn/start": {
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const { poisoned = {}, every = null, images = null, tool = false } = control();
      const withImage = (params.input || []).some((item) => item.type === "localImage");
      const failure = every ?? poisoned[params.threadId] ?? (withImage ? images : null);
      startTurn(message, turnId);
      setTimeout(() => {
        if (failure !== null) {
          if (tool) {
            const item = { type: "commandExecution", id: "command-" + turnId, command: "read review.mp4", status: "completed", exitCode: 0, aggregatedOutput: "audio" };
            write({ method: "item/started", params: { threadId: params.threadId, turnId, item: { ...item, status: "inProgress" } } });
            write({ method: "item/completed", params: { threadId: params.threadId, turnId, item } });
          }
          const error = { message: failure, codexErrorInfo: "badRequest", additionalDetails: null };
          write({ method: "error", params: { threadId: params.threadId, turnId, error, willRetry: false } });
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
  poisoned?: Record<string, string>;
  every?: string;
  images?: string;
  tool?: boolean;
}

interface StepReport {
  name: string;
  text: string;
  deliveryStatus: string;
  deliveryError: string | null;
  turnStarts: Array<{
    threadId: string | null;
    carriesHandoff: boolean;
    carriesHistory: boolean;
    carriesImage: boolean;
  }>;
  shownErrors: string[];
  passed: boolean;
}

const events: { code: string; agentId?: string; message: string }[] = [];
const report: { steps: StepReport[]; passed: boolean; error?: string } = { steps: [], passed: false };

const protocol = () => readCodexRequests(logPath);

function turnStarts(entries: CodexRequestEntry[]): CodexRequestEntry[] {
  return entries.filter((line) => line.method === "turn/start");
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
await writeFile(controlPath, JSON.stringify({}));
await writeFile(picturePath, Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));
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
agents.on("event", (event: AgentEvent) => {
  if (event.type === "error")
    events.push({ code: event.code, message: event.message, ...(event.agentId ? { agentId: event.agentId } : {}) });
});

const unreadableText = sourceText("error.provider.codexAudioUnreadable");
const refusedText = sourceText("error.provider.codexAudioRefused");
const refusedImageText = sourceText("error.provider.imageUnreadable", { provider: agentProviderName("codex") });
const FIRST_MESSAGE = "Remember the code word HERON.";
const CLIP_MESSAGE = "Review the clip review.mp4.";

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Clip reviewer",
      description: "Checks a Codex chat after the model cannot read audio.",
      avatarSeed: "unreadable-audio",
      avatarHue: null,
      initialMessage: FIRST_MESSAGE,
    }),
  );
  let session = await waitFor("the first turn to end", () => {
    const active = store.activeProviderSession(agent.id)?.externalSessionId;
    const started = turnStarts(protocol()).some((line) => line.threadId === active);
    const busy = agents
      .listQueue(agent.id)
      .deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
    return active && started && !busy ? active : null;
  });

  const step = async (
    name: string,
    text: string,
    control: (current: string) => Control,
    sourcePaths: string[] = [],
  ) => {
    await writeFile(controlPath, JSON.stringify(control(session)));
    const before = protocol().length;
    const eventsBefore = events.length;
    const attachments = await runCauseEffect(mailbox.prepareAttachments(sourcePaths));
    const receipt = await runCauseEffect(
      agents.sendMessage({
        agentId: agent.id,
        text,
        attachmentDraftIds: attachments.map((attachment) => attachment.id),
      }),
    );
    const deliveryId = receipt.deliveries[0]?.id;
    assert.ok(deliveryId, `${name}: no delivery`);
    const deliveryStatus = await waitFor(`${name} to end`, () => {
      const status = mailbox.getDelivery(deliveryId)?.delivery.status;
      return status === "completed" || status === "failed" || status === "interrupted" ? status : null;
    });
    const starts = turnStarts(protocol().slice(before));
    const result: StepReport = {
      name,
      text,
      deliveryStatus,
      deliveryError: mailbox.getDelivery(deliveryId)?.delivery.error ?? null,
      turnStarts: starts.map((line) => ({
        threadId: line.threadId,
        carriesHandoff: line.input.includes(HANDOFF_START),
        carriesHistory: line.input.includes("HERON") && line.input.includes("review.mp4"),
        carriesImage: line.input.includes('"localImage"'),
      })),
      shownErrors: events
        .slice(eventsBefore)
        .filter((event) => event.agentId === agent.id)
        .map((event) => event.message),
      passed: false,
    };
    report.steps.push(result);
    const previous = session;
    session = starts.at(-1)?.threadId ?? session;
    return { result, previous };
  };

  const expectRetried = (result: StepReport, previous: string) => {
    assert.equal(
      result.deliveryStatus,
      "completed",
      `${result.name}: ${result.deliveryError ?? result.deliveryStatus}`,
    );
    assert.equal(result.turnStarts.length, 2, `${result.name}: the message did not run exactly twice`);
    assert.equal(result.turnStarts[0]?.threadId, previous, `${result.name}: the first try used another session`);
    assert.notEqual(result.turnStarts[1]?.threadId, previous, `${result.name}: the retry kept the broken session`);
    assert.ok(result.turnStarts[1]?.carriesHandoff, `${result.name}: the new session had no chat history`);
    assert.ok(result.turnStarts[1]?.carriesHistory, `${result.name}: the chat history lost earlier messages`);
    result.passed = true;
  };

  {
    const { result, previous } = await step(
      "a tool gives audio that the model cannot read",
      CLIP_MESSAGE,
      (current) => ({
        poisoned: { [current]: UNREADABLE },
        tool: true,
      }),
    );
    assert.equal(result.deliveryStatus, "failed", `${result.name}: the turn did not fail`);
    assert.equal(result.deliveryError, unreadableText, `${result.name}: the failure text`);
    assert.equal(result.turnStarts.length, 1, `${result.name}: OpenBot ran the message again after a step`);
    assert.equal(result.turnStarts[0]?.threadId, previous, `${result.name}: the first try used another session`);
    assert.ok(!JSON.stringify(result).includes("couldn't read"), `${result.name}: the Codex text reached the user`);
    result.passed = true;
  }

  {
    const { result, previous } = await step("a text-only follow-up", "Give me the visual findings only.", () => ({}));
    assert.equal(
      result.deliveryStatus,
      "completed",
      `${result.name}: ${result.deliveryError ?? result.deliveryStatus}`,
    );
    assert.equal(result.turnStarts.length, 1, `${result.name}: the message did not run once`);
    assert.notEqual(result.turnStarts[0]?.threadId, previous, `${result.name}: the follow-up used the broken session`);
    assert.ok(result.turnStarts[0]?.carriesHandoff, `${result.name}: the new session had no chat history`);
    assert.ok(result.turnStarts[0]?.carriesHistory, `${result.name}: the chat history lost earlier messages`);
    result.passed = true;
  }

  {
    const { result, previous } = await step(
      "the error comes back with no output",
      "Check the second clip.",
      (current) => ({
        poisoned: { [current]: UNREADABLE },
      }),
    );
    expectRetried(result, previous);
  }

  {
    const { result, previous } = await step("every new session fails too", "Check the third clip.", () => ({
      every: UNREADABLE,
    }));
    assert.equal(result.deliveryStatus, "failed", `${result.name}: the turn did not fail`);
    assert.equal(result.deliveryError, unreadableText, `${result.name}: the failure text`);
    assert.equal(result.turnStarts.length, 2, `${result.name}: OpenBot did not stop after one retry`);
    assert.equal(result.turnStarts[0]?.threadId, previous, `${result.name}: the first try used another session`);
    assert.ok(result.turnStarts[1]?.carriesHistory, `${result.name}: the chat history lost earlier messages`);
    result.passed = true;
  }

  {
    const { result, previous } = await step(
      "the chat continues after that",
      "Give me the visual findings.",
      () => ({}),
    );
    assert.equal(
      result.deliveryStatus,
      "completed",
      `${result.name}: ${result.deliveryError ?? result.deliveryStatus}`,
    );
    assert.equal(result.turnStarts.length, 1, `${result.name}: the message did not run once`);
    assert.notEqual(result.turnStarts[0]?.threadId, previous, `${result.name}: the message used the broken session`);
    assert.ok(result.turnStarts[0]?.carriesHistory, `${result.name}: the chat history lost earlier messages`);
    result.passed = true;
  }

  for (const [index, wording] of REWORDED.entries()) {
    const { result, previous } = await step(`reworded: ${wording}`, `Reworded check ${index + 1}.`, (current) => ({
      poisoned: { [current]: wording },
    }));
    expectRetried(result, previous);
  }

  {
    const { result, previous } = await step("the older audio refusal keeps its text", CLIP_MESSAGE, (current) => ({
      poisoned: { [current]: REFUSED },
      tool: true,
    }));
    assert.equal(result.deliveryStatus, "failed", `${result.name}: the turn did not fail`);
    assert.equal(result.deliveryError, refusedText, `${result.name}: the failure text`);
    assert.equal(result.turnStarts[0]?.threadId, previous, `${result.name}: the first try used another session`);
    result.passed = true;
  }

  {
    const { result, previous } = await step("another error keeps the session", "Another error.", () => ({
      every: OTHER,
    }));
    assert.equal(result.deliveryStatus, "failed", `${result.name}: the turn did not fail`);
    assert.equal(result.turnStarts.length, 1, `${result.name}: OpenBot ran the message again`);
    assert.notEqual(result.turnStarts[0]?.threadId, undefined, `${result.name}: no turn started`);
    assert.notEqual(result.deliveryError, unreadableText, `${result.name}: the audio text showed`);
    assert.ok(!result.shownErrors.includes(unreadableText), `${result.name}: the audio text showed`);
    const kept = result.turnStarts[0]?.threadId ?? null;
    assert.notEqual(kept, previous, `${result.name}: the session of the audio refusal was kept`);
    const next = await step("the next message uses the same session", "Last message.", () => ({}));
    assert.equal(next.result.deliveryStatus, "completed", `${next.result.name}: ${next.result.deliveryError}`);
    assert.equal(next.result.turnStarts[0]?.threadId, kept, `${next.result.name}: OpenBot dropped the session`);
    next.result.passed = true;
    result.passed = true;
  }

  {
    const { result, previous } = await step(
      "an earlier picture that the model refuses",
      "Text after an earlier picture.",
      (current) => ({ poisoned: { [current]: REFUSED_IMAGE } }),
    );
    expectRetried(result, previous);
    assert.ok(!JSON.stringify(result).includes(REFUSED_IMAGE), `${result.name}: the Codex text reached the user`);
  }

  {
    const { result, previous } = await step(
      "the sent picture is refused",
      "What is in this picture?",
      () => ({ images: REFUSED_IMAGE }),
      [picturePath],
    );
    assert.equal(result.deliveryStatus, "failed", `${result.name}: the turn did not fail`);
    assert.equal(result.deliveryError, refusedImageText, `${result.name}: the failure text`);
    assert.equal(result.turnStarts.length, 1, `${result.name}: OpenBot sent the refused picture again`);
    assert.equal(result.turnStarts[0]?.threadId, previous, `${result.name}: the first try used another session`);
    assert.ok(result.turnStarts[0]?.carriesImage, `${result.name}: the message had no picture`);
    assert.ok(!JSON.stringify(result).includes(REFUSED_IMAGE), `${result.name}: the Codex text reached the user`);
    result.passed = true;
    const next = await step("a text message after the refused picture", "Only text now.", () => ({
      images: REFUSED_IMAGE,
    }));
    const [start] = next.result.turnStarts;
    assert.equal(next.result.deliveryStatus, "completed", `${next.result.name}: ${next.result.deliveryError}`);
    assert.equal(next.result.turnStarts.length, 1, `${next.result.name}: the message did not run once`);
    assert.notEqual(start?.threadId, previous, `${next.result.name}: the message used the broken session`);
    assert.ok(start?.carriesHistory, `${next.result.name}: the chat history lost earlier messages`);
    assert.ok(!start?.carriesImage, `${next.result.name}: the new session got the refused picture`);
    next.result.passed = true;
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
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
