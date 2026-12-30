import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { agentProviderName } from "@openbot/contracts/agent-providers";
import { AGENT_PROVIDERS, type AgentEvent, PLAN_CONTINUATION_ITEM_TYPE } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { readJsonLines } from "./complete-lines";
import { makeRunCheck } from "./e2e-report";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-midturn-compaction-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-midturn-compaction-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
const accountsRoot = join(root, "provider-accounts");
const NOTE_MARKER = "OpenBot note, not a message from the user";
const CODEX_ERROR = "Error running remote compact task: Connection failed: error sending request";
const COMPACTION_TIMEOUT_MS = 200;
const AUTO_COMPACT_LIMIT = 30_000;
const CONTEXT_WINDOW = 100_000;
const AUDIO_MODEL = "gpt-6.3-astra";
const ACCOUNT_AUDIO_MODEL = "gpt-6.2-sol";
const AUDIO_TRIMS = 6;

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ProviderAccountStore } = await import("../src/backend/agent/provider-account-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

type FakeTurn = "ok" | "fail" | "stall" | "loop" | "audio" | "slowAudio" | "refused";
const turns = (...list: FakeTurn[]) => `<<TURNS${JSON.stringify(list)}TURNS>>`;

const FAKE_CODEX = fakeCodexProgram({
  version: "0.167.0",
  logPath: fakeLog,
  setup: `const NOTE = ${JSON.stringify(NOTE_MARKER)};
const CODEX_ERROR = ${JSON.stringify(CODEX_ERROR)};
const scripts = new Map();
const stalled = new Set();
const account = (process.env.CODEX_HOME || "").startsWith(${JSON.stringify(accountsRoot)}) ? "added" : "own";
threads = turns = process.pid * 1000;
const repeats = {
  loop: { left: 20, totalTokens: 60000 },
  audio: { left: ${AUDIO_TRIMS}, totalTokens: 10000, tookMs: 500 },
  slowAudio: { left: 20, totalTokens: 10000, tookMs: 3000 },
};
const looping = new Set();
const compaction = (threadId, turnId) => {
  const item = { type: "contextCompaction", id: "compact-" + turnId };
  write({ method: "item/started", params: { threadId, turnId, item } });
};
const tokenUsage = { total: { totalTokens: 30000 }, last: { totalTokens: 30000 }, modelContextWindow: ${CONTEXT_WINDOW} };
const run = (threadId, turnId, kind) => {
  if (kind === "refused") {
    const error = { message: "The model refused the turn." };
    return write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error } } });
  }
  write({ method: "thread/tokenUsage/updated", params: { threadId, turnId, tokenUsage } });
  const work = { type: "commandExecution", id: "command-" + turnId, command: "ls", status: "completed", aggregatedOutput: "" };
  write({ method: "item/completed", params: { threadId, turnId, item: work } });
  if (kind === "fail") {
    compaction(threadId, turnId);
    return setTimeout(() => {
      const error = { message: CODEX_ERROR, codexErrorInfo: { responseStreamConnectionFailed: { httpStatusCode: null } } };
      write({ method: "error", params: { threadId, turnId, error, willRetry: false } });
      write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error } } });
    }, 50);
  }
  if (kind === "stall") {
    compaction(threadId, turnId);
    return stalled.add(turnId);
  }
  if (repeats[kind]) {
    let { left, totalTokens, tookMs } = repeats[kind];
    looping.add(turnId);
    const again = () => {
      if (!looping.has(turnId)) return;
      if (left-- === 0) {
        looping.delete(turnId);
        return setTimeout(() => finish(threadId, turnId), 20);
      }
      const startedAtMs = tookMs === undefined ? null : Date.now();
      const item = { type: "contextCompaction", id: "compact-" + turnId + "-" + left, startedAtMs, completedAtMs: null };
      write({ method: "item/started", params: { threadId, turnId, item } });
      log({ method: "compaction", threadId, turnId });
      setTimeout(() => {
        if (!looping.has(turnId)) return;
        const completedAtMs = tookMs === undefined ? null : startedAtMs + tookMs;
        write({ method: "item/completed", params: { threadId, turnId, item: { ...item, completedAtMs } } });
        const usage = { total: { totalTokens }, last: { totalTokens }, modelContextWindow: 100000 };
        write({ method: "thread/tokenUsage/updated", params: { threadId, turnId, tokenUsage: usage } });
        setTimeout(again, 10);
      }, 250);
    };
    return again();
  }
  setTimeout(() => finish(threadId, turnId), 20);
};`,
  cases: `    case "model/list": return reply(message, { data: [
      { model: "gpt-6-luna", displayName: "GPT-6 Luna", inputModalities: ["text", "image"] },
      { model: ${JSON.stringify(AUDIO_MODEL)}, displayName: "GPT-6.3 Astra", inputModalities: ["text", "image", "audio"] },
      { model: ${JSON.stringify(ACCOUNT_AUDIO_MODEL)}, displayName: "GPT-6.2 Sol", inputModalities: account === "added" ? ["text", "audio"] : ["text"] },
    ] });
    case "config/read": {
      if (!params.cwd) return reply(message, config);
      const limited = { ...config, config: { ...config.config, model_auto_compact_token_limit: ${AUTO_COMPACT_LIMIT} } };
      return setTimeout(() => reply(message, limited), 50);
    }
    case "thread/resume":
      reply(message, { thread: { id: params.threadId, turns: [] } });
      return write({ method: "thread/tokenUsage/updated", params: { threadId: params.threadId, turnId: "turn-saved", tokenUsage } });
    case "turn/start": {
      const turnId = "turn-" + (++turns);
      const text = inputText(message);
      const note = text.includes(NOTE);
      if (!note) {
        const named = [...text.split("--- current message ---").at(-1).matchAll(/<<TURNS([\\s\\S]*?)TURNS>>/g)].at(-1);
        scripts.set(params.threadId, named ? JSON.parse(named[1]) : []);
      }
      const kind = (scripts.get(params.threadId) || []).shift() || "ok";
      log({ method: "turn", threadId: params.threadId, turnId, note, kind, text, account });
      startTurn(message, turnId);
      return run(params.threadId, turnId, kind);
    }
    case "turn/interrupt": {
      log({ method: "interrupt", threadId: params.threadId, turnId: params.turnId, stalled: stalled.has(params.turnId) });
      stalled.delete(params.turnId);
      looping.delete(params.turnId);
      reply(message, {});
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    }`,
});

const report: {
  compactionRunDeadlineMs: number;
  checks: { name: string; passed: boolean; detail?: unknown }[];
  passed: boolean;
  checkedAt?: string;
  error?: string;
} = { compactionRunDeadlineMs: COMPACTION_TIMEOUT_MS * 10, checks: [], passed: false };

interface LoggedEntry {
  method: "turn" | "interrupt" | "compaction";
  threadId: string;
  turnId: string;
  note?: boolean;
  kind?: FakeTurn;
  text?: string;
  stalled?: boolean;
  account?: "own" | "added";
}

function logged(): LoggedEntry[] {
  return readJsonLines(fakeLog);
}

const check = makeRunCheck(report.checks);

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const accounts = new ProviderAccountStore(join(userData, "openbot-provider-accounts-v1.json"), accountsRoot);
await runCauseEffect(accounts.load());
const added = await runCauseEffect(accounts.create("codex"));
assert.ok(added, "The added ChatGPT account was not created.");
const events: AgentEvent[] = [];
function newService() {
  const created = new AgentService({
    store,
    mailbox,
    browser,
    providerAccounts: accounts,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    contextCompactionTimeoutMs: COMPACTION_TIMEOUT_MS,
  });
  created.on("event", (event) => events.push(event));
  return created;
}
let service = newService();

const ended = (status: string | undefined) =>
  status === "completed" || status === "failed" || status === "interrupted" || status === "cancelled";

async function newAgent(name: string, model?: string) {
  const agent = await runCauseEffect(
    service.createAgent({
      name,
      description: "Checks a compaction that loses the connection.",
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage: "Hello.",
      ...(model ? { model } : {}),
    }),
  );
  await waitFor(`${name}'s first turn`, () =>
    service.listQueue(agent.id).deliveries.every((delivery) => ended(delivery.status)),
  );
  return agent;
}

async function request(name: string, script: FakeTurn[], existing?: { id: string }) {
  const agent = existing ?? (await newAgent(name));
  const mark = logged().length;
  const since = events.length;
  const startedAt = Date.now();
  const receipt = await runCauseEffect(
    service.sendMessage({ agentId: agent.id, text: `Do the work. ${turns(...script)}`, attachmentDraftIds: [] }),
  );
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, "The message has a delivery.");
  const status = await waitFor(`${name}'s request to end`, () => {
    const value = mailbox.getDelivery(deliveryId)?.delivery.status;
    return ended(value) ? value : null;
  });
  const threadId = store.list().find((entry) => entry.id === agent.id)?.threadId ?? null;
  const messages = database.readConversation(agent.id, threadId).messages;
  const entries = logged().slice(mark);
  return {
    agent,
    status,
    threadIds: entries.filter((entry) => entry.method === "turn").map((entry) => entry.threadId),
    durationMs: Date.now() - startedAt,
    deliveryError: mailbox.getDelivery(deliveryId)?.delivery.error ?? null,
    turns: entries.filter((entry) => entry.method === "turn").map(({ kind, note }) => ({ kind, note })),
    interrupts: entries.filter((entry) => entry.method === "interrupt").map(({ stalled }) => ({ stalled })),
    accounts: [...new Set(entries.flatMap((entry) => entry.account ?? []))],
    turnTexts: entries.filter((entry) => entry.method === "turn").map((entry) => entry.text ?? ""),
    compactions: entries.filter((entry) => entry.method === "compaction").length,
    continuationTexts: entries
      .filter((entry) => entry.method === "turn" && entry.note)
      .map((entry) => entry.text ?? ""),
    lines: messages.filter((message) => message.itemType === PLAN_CONTINUATION_ITEM_TYPE).map((line) => line.text),
    errors: events
      .slice(since)
      .flatMap((event) => (event.type === "error" && event.agentId === agent.id ? [event.message] : [])),
  };
}

const continuesLine = sourceText("status.agent.compactionContinues");
const plainError = sourceText("error.agent.compactionConnectionLost");
const loopError = sourceText("error.agent.compactionLoopStopped", { provider: agentProviderName("codex") });
const freshSessionError = sourceText("error.agent.compactionLoopFreshSession", {
  provider: agentProviderName("codex"),
});

try {
  await runCauseEffect(service.initialize());

  await check("a compaction that fails on the connection continues the turn once", async () => {
    const result = await request("Failed", ["fail", "ok"]);
    assert.equal(result.status, "completed", "The request did not complete.");
    assert.deepEqual(result.turns, [
      { kind: "fail", note: false },
      { kind: "ok", note: true },
    ]);
    assert.ok(
      result.continuationTexts.every((text) => !text.includes("Do the work.")),
      "The continuation sent the message again.",
    );
    assert.deepEqual(result.lines, [continuesLine]);
    assert.deepEqual(result.errors, [], "An error showed.");
    return result;
  });

  await check("a compaction that sends nothing is stopped at the deadline, then continues", async () => {
    const result = await request("Stalled", ["stall", "ok"]);
    assert.equal(result.status, "completed", "The request did not complete.");
    assert.deepEqual(result.interrupts, [{ stalled: true }], "OpenBot did not stop the stalled turn.");
    assert.deepEqual(result.turns, [
      { kind: "stall", note: false },
      { kind: "ok", note: true },
    ]);
    assert.ok(result.durationMs >= report.compactionRunDeadlineMs, "The turn stopped before the deadline.");
    assert.deepEqual(result.lines, [continuesLine]);
    assert.deepEqual(result.errors, [], "An error showed.");
    return result;
  });

  await check("a second failure shows the error in plain words and does not continue", async () => {
    const result = await request("Twice", ["fail", "fail", "ok"]);
    assert.equal(result.status, "failed", "The request did not fail.");
    assert.deepEqual(result.turns, [
      { kind: "fail", note: false },
      { kind: "fail", note: true },
    ]);
    assert.deepEqual(result.errors, [plainError], "The error is not the plain text.");
    assert.equal(result.deliveryError, plainError);
    return result;
  });

  await check(
    "a turn that compacts again and again is stopped, and the next message gets a fresh session",
    async () => {
      const result = await request("Looping", ["loop", "ok"]);
      assert.equal(result.status, "failed", "The request did not fail.");
      assert.equal(result.compactions, 3, "OpenBot did not stop the loop at its third compaction.");
      assert.equal(result.interrupts.length, 1, "OpenBot did not stop the turn once.");
      assert.deepEqual(result.turns, [{ kind: "loop", note: false }], "The stopped turn continued.");
      assert.deepEqual(result.errors, [freshSessionError], "The error does not say that a fresh session starts.");
      assert.equal(result.deliveryError, freshSessionError);
      const next = await request("Looping", ["ok"], result.agent);
      assert.notEqual(next.threadIds[0], result.threadIds[0], "The next message went to the full session again.");
      assert.equal(next.status, "completed", "The next message did not complete.");
      assert.deepEqual(next.turns, [{ kind: "ok", note: false }]);
      assert.deepEqual(next.errors, [], "An error showed.");
      return { result, next };
    },
  );

  await check("a fresh session that loops again is stopped without another fresh session", async () => {
    const first = await request("Again", ["loop"]);
    assert.deepEqual(first.errors, [freshSessionError]);
    const second = await request("Again", ["loop"], first.agent);
    assert.notEqual(second.threadIds[0], first.threadIds[0], "The second message did not get a fresh session.");
    assert.equal(second.status, "failed", "The second request did not fail.");
    assert.deepEqual(second.errors, [loopError], "The second error promises another fresh session.");
    const third = await request("Again", ["ok"], first.agent);
    assert.equal(third.status, "completed", "The third message did not complete.");
    assert.equal(third.threadIds[0], second.threadIds[0], "OpenBot started another fresh session.");
    return { first, second, third };
  });

  await check("audio that Codex removes from a chat with room does not stop the turn", async () => {
    const agent = await newAgent("Listening", AUDIO_MODEL);
    const result = await request("Listening", ["audio"], agent);
    assert.equal(result.status, "completed", "The audio turn did not complete.");
    assert.equal(result.compactions, AUDIO_TRIMS, "OpenBot did not let each audio removal run.");
    assert.deepEqual(result.interrupts, [], "OpenBot stopped the audio turn.");
    assert.deepEqual(result.errors, [], "An error showed.");
    return result;
  });

  await check("the audio turn of an agent on an added ChatGPT account does not stop either", async () => {
    await waitFor("the models of the added account", () =>
      service
        .getStatus()
        .providers?.find((row) => row.id === "codex")
        ?.accounts?.some((row) => row.id === added.id && row.models),
    );
    const results = [];
    for (const model of [AUDIO_MODEL, ACCOUNT_AUDIO_MODEL]) {
      const agent = await newAgent("Added", model);
      await runCauseEffect(store.updateAgent({ agentId: agent.id, providerAccountId: added.id }));
      const result = await request("Added", ["audio"], agent);
      assert.deepEqual(result.accounts, ["added"], `${model}: the turn did not run on the added account.`);
      assert.equal(result.status, "completed", `${model}: the audio turn did not complete.`);
      assert.equal(result.compactions, AUDIO_TRIMS, `${model}: OpenBot did not let each audio removal run.`);
      assert.deepEqual(result.errors, [], `${model}: an error showed.`);
      results.push(result);
    }
    return results;
  });

  await check("slow compactions, and a model without audio, still stop at the third compaction", async () => {
    const slow = await request("Slow", ["slowAudio"], await newAgent("Slow", AUDIO_MODEL));
    assert.equal(slow.compactions, 3, "OpenBot did not stop the slow loop at its third compaction.");
    assert.deepEqual(slow.errors, [freshSessionError]);
    const again = await request("Slow", ["slowAudio"], slow.agent);
    assert.deepEqual(again.errors, [loopError]);
    const next = await request("Slow", ["ok"], slow.agent);
    const noted = next.turnTexts.find((text) => text.includes("OpenBot stopped a recent turn of yours"));
    assert.ok(noted, "The agent did not get a note about the stop.");
    assert.ok(noted.includes("compacted again and again"), "The note does not give the reason of the stop.");
    assert.ok(!noted.includes("did not end"), "The note gives the reason of the time limit.");
    const deaf = await request("Deaf", ["audio"], await newAgent("Deaf", "gpt-6-luna"));
    assert.equal(deaf.compactions, 3, "OpenBot did not stop the loop of a model without audio.");
    assert.deepEqual(deaf.errors, [freshSessionError]);
    return { slow, again, next, deaf };
  });

  await check("the meter shows the Codex limit in a new chat, and in a resumed chat whose turn fails", async () => {
    const shownPoint = (agentId: string, since: number) =>
      events
        .slice(since)
        .flatMap((event) => (event.type === "runtime-snapshot" ? [event.snapshot.contextStates ?? []] : []))
        .at(-1)
        ?.find((state) => state.agentId === agentId)?.usage?.autoCompactAt ?? null;
    const limitPoint = AUTO_COMPACT_LIMIT / CONTEXT_WINDOW;
    const started = events.length;
    const first = await request("Limited", ["ok"]);
    await waitFor("the limit of the new chat", () => shownPoint(first.agent.id, started) === limitPoint);
    const restart = async () => {
      await runCauseEffect(service.stop());
      service = newService();
      const since = events.length;
      await runCauseEffect(service.initialize());
      return since;
    };
    const reopened = await restart();
    await waitFor("the saved limit after a restart", () => shownPoint(first.agent.id, reopened) === limitPoint, 5_000);
    await runCauseEffect(service.stop());
    database.connection.exec("DELETE FROM thread_context_usage");
    const restarted = await restart();
    assert.equal(shownPoint(first.agent.id, restarted), null, "A chat with no saved size shows a limit.");
    const resumed = await request("Limited", ["refused"], first.agent);
    assert.equal(resumed.status, "failed", "The refused turn did not fail.");
    assert.equal(resumed.threadIds[0], first.threadIds[0], "The chat did not resume its thread.");
    await waitFor("the limit of the resumed chat", () => shownPoint(first.agent.id, restarted) === limitPoint, 5_000);
    return { limitPoint, resumedStatus: resumed.status };
  });

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(service.stop()).catch(() => {});
  database.close();
  report.checkedAt = new Date().toISOString();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
