import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-ended-sign-in-e2e");
const CASES = [
  "one-account",
  "running-work",
  "added-accounts",
  "idle",
  "renewed",
  "check-fails",
  "still-listed",
  "idle-still-listed",
  "idle-still-listed-added",
  "restart-fails",
  "one-account-error",
  "added-accounts-error",
  "idle-error",
  "idle-first-message",
] as const;
type Case = (typeof CASES)[number];
type CaseDetails = Record<string, object | string | number | null | undefined>;

const FAKE_CODEX = fakeCodexProgram({
  version: "0.180.0",
  setup: `const fs = require("node:fs");
const { basename, join } = require("node:path");
const home = process.env.CODEX_HOME;
const endedFile = join(home, "ended");
const ended = () => (fs.existsSync(endedFile) ? fs.readFileSync(endedFile, "utf8") : null);
const record = (entry) => fs.appendFileSync(join(home, "calls.jsonl"), JSON.stringify(entry) + "\\n");
let refused = ended() === "refused";
const startedEnded = ended() !== null;
const refusesStart = fs.existsSync(join(home, "refuses-start"));
const startedOffline = fs.existsSync(join(home, "offline"));
record({ started: process.pid });
const resetsAt = Math.floor(Date.now() / 1000) + 5 * 86400;
const account = () => (refused && ended() ? null : { type: "chatgpt", email: basename(home) + "@example.com" });`,
  cases: `    case "initialize":
      if (refusesStart) return write({ id: message.id, error: { code: -32603, message: "Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again." } });
      return reply(message, {});
    case "account/read": {
      if (startedOffline) return write({ id: message.id, error: { code: -32603, message: "error sending request for url (https://chatgpt.com/backend-api/wham/accounts/check)" } });
      record({ accountRead: params.refreshToken === true });
      if (ended() === "refused-error" && (params.refreshToken || startedEnded))
        return write({ id: message.id, error: { code: -32603, message: "Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again." } });
      if (params.refreshToken && ended() === "renewed") fs.rmSync(endedFile);
      if (params.refreshToken && (ended() === "refused" || ended() === "still-listed")) refused = true;
      return reply(message, { account: account(), requiresOpenaiAuth: true });
    }
    case "model/list":
      record({ modelList: true });
      return reply(message, { data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }] });
    case "account/login/start": {
      fs.rmSync(endedFile, { force: true });
      refused = false;
      reply(message, { type: "chatgpt", loginId: "login", authUrl: "https://auth.openai.com/oauth/authorize" });
      return write({ method: "account/login/completed", params: { loginId: "login", success: true, error: null } });
    }
    case "account/rateLimits/read":
      record({ usageRead: ended() });
      if (ended())
        return write({ id: message.id, error: { code: -32603, message: "failed to fetch codex rate limits: GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized; content-type=application/json; body={\\"error\\":{\\"message\\":\\"Encountered invalidated oauth token for user, failing request\\",\\"code\\":\\"token_revoked\\"},\\"status\\":401}" } });
      return reply(message, { rateLimits: { limitId: "codex", primary: { usedPercent: 100, windowDurationMins: 10080, resetsAt }, secondary: null }, rateLimitsByLimitId: null });
    case "turn/start": {
      const turnId = startTurn(message);
      record({ turn: inputText(message).slice(-40) });
      const end = () => (fs.existsSync(join(home, "hold")) ? setTimeout(end, 20) : finish(params.threadId, turnId));
      return setTimeout(end, 20);
    }`,
});

async function runCase(name: Case): Promise<CaseDetails> {
  const root = await mkdtemp(join(tmpdir(), "openbot-codex-ended-sign-in-"));
  const userData = join(root, "user-data");
  const home = join(root, "home");
  const codexHome = join(home, "own");
  const fakeCodex = join(root, "codex");
  mkdirSync(codexHome, { recursive: true });
  writeFileSync(fakeCodex, FAKE_CODEX, { mode: 0o755 });
  Object.assign(process.env, { HOME: home, CODEX_HOME: codexHome, OPENBOT_CODEX_PATH: fakeCodex });

  const realNow = Date.now.bind(Date);
  let skewMs = 0;
  Date.now = () => realNow() + skewMs;

  const { AgentService } = await import("../src/backend/agent-service");
  const { AgentStore } = await import("../src/backend/agent-store");
  const { ProviderAccountStore } = await import("../src/backend/agent/provider-account-store");
  const { runCauseEffect } = await import("../src/backend/effect-boundary");
  const { MailboxStore } = await import("../src/backend/mailbox-store");
  const { OpenBotDatabase } = await import("../src/backend/openbot-database");

  const accounts = new ProviderAccountStore(join(userData, "provider-accounts.json"), join(root, "provider-accounts"));
  await runCauseEffect(accounts.load());
  const added =
    name.startsWith("added-accounts") || name === "idle-still-listed-added"
      ? await runCauseEffect(accounts.create("codex"))
      : null;
  const addedHome = added ? accounts.home(added) : null;
  if (addedHome) mkdirSync(addedHome, { recursive: true });
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const idleRelease = { afterMs: 200, unassignedAfterMs: 200, checkMs: 50 };
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    providerAccounts: accounts,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
    ...(name.startsWith("idle") ? { providerIdleRelease: idleRelease } : {}),
  });

  const provider = () => agents.getStatus().providers?.find((row) => row.id === "codex");
  const account = (id: string) => provider()?.accounts?.find((row) => row.id === id);
  const calls = (folder = codexHome) =>
    readJsonLines<{
      started?: number;
      accountRead?: boolean;
      usageRead?: string | null;
      turn?: string;
      modelList?: boolean;
    }>(join(folder, "calls.jsonl"));
  const end = (how: string, folder = codexHome) => writeFileSync(join(folder, "ended"), how);
  const poll = async (minutes: number) => {
    skewMs += minutes * 60_000;
    const { limits } = await runCauseEffect(agents.getUsage());
    return limits.map((limit) => ({
      account: limit.accountId ?? "default",
      used: limit.primary?.usedPercent ?? null,
      readFailed: limit.readFailed === true,
    }));
  };
  const create = (label: string) =>
    runCauseEffect(
      agents.createAgent({
        name: label,
        description: label,
        avatarSeed: label.toLowerCase(),
        avatarHue: null,
        initialMessage: "Hello.",
      }),
    );
  const unfinished = (agentId: string) =>
    agents.listQueue(agentId).deliveries.filter(({ status }) => status !== "completed");

  try {
    await runCauseEffect(agents.initialize());
    const own = { account: "default", used: 100, readFailed: false };
    assert.deepEqual(
      (await poll(0)).find((row) => row.account === "default"),
      own,
      "The first read shows the limit.",
    );

    const refusal = name.endsWith("-error") ? "refused-error" : "refused";
    if (name === "one-account" || name === "one-account-error") {
      const agent = await create("Work");
      await waitFor("the first turn", () => unfinished(agent.id).length === 0);
      end(refusal);
      const shown = await poll(5);
      assert.ok(!shown.some((row) => row.used !== null), `The old numbers go away: ${JSON.stringify(shown)}`);
      await waitFor("the sign-in request", () => provider()?.state === "sign-in-required");
      const turns = calls().filter((call) => call.turn).length;
      const answer = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "No sign-in." })).then(
        () => null,
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      assert.equal(answer, provider()?.message, "A message names the missing sign-in.");
      assert.equal(calls().filter((call) => call.turn).length, turns, "No turn starts without a sign-in.");
      await runCauseEffect(agents.connectProvider("codex", async () => undefined));
      await waitFor("the new sign-in", () => provider()?.state === "available");
      await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Signed in." }));
      await waitFor("a turn after the sign-in", () => calls().filter((call) => call.turn).length > turns);
      const after = await poll(5);
      assert.deepEqual(after, [own], "The usage returns after the sign-in.");
      return { shown, answer, after };
    }

    if (name === "running-work") {
      const hold = join(codexHome, "hold");
      writeFileSync(hold, "");
      const agent = await create("Busy");
      await waitFor("the turn to start", () => calls().some((call) => call.turn));
      end("refused");
      const shown = await poll(5);
      assert.ok(!shown.some((row) => row.used !== null), `The old numbers go away: ${JSON.stringify(shown)}`);
      const later = await poll(5);
      assert.equal(provider()?.state, "available", "Running work keeps its process.");
      assert.equal(calls().filter((call) => call.started).length, 1);
      rmSync(hold);
      await waitFor("the running turn to complete", () => unfinished(agent.id).length === 0);
      await waitFor("the sign-in request", () => provider()?.state === "sign-in-required");
      return { shown, later, state: provider()?.state };
    }

    if (name === "added-accounts" || name === "added-accounts-error") {
      assert.ok(added && addedHome);
      await waitFor("the added account", () => account(added.id)?.state === "connected");
      end(refusal);
      await poll(5);
      await waitFor("the first account to be signed out", () => account("default")?.state === "signed-out");
      assert.equal(provider()?.state, "available");
      await waitFor("the added account to stay", () => account(added.id)?.state === "connected");
      const shown = await poll(5);
      assert.deepEqual(shown, [{ ...own, account: added.id }]);
      const agent = await create("Added");
      await runCauseEffect(agents.updateAgent({ agentId: agent.id, providerAccountId: added.id }));
      await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Run on the added account." }));
      await waitFor("a turn of the added account", () => calls(addedHome).some((call) => call.turn));
      await waitFor("the added turn to end", () =>
        agents.listQueue(agent.id).deliveries.every(({ status }) => !["starting", "running"].includes(status)),
      );
      const starts = calls(addedHome).filter((call) => call.started).length;
      end(refusal, addedHome);
      await poll(5);
      await waitFor("the added account to be signed out", () => account(added.id)?.state === "signed-out");
      assert.equal(
        calls(addedHome).filter((call) => call.started).length,
        starts,
        "Its running process gave the answer.",
      );
      return { shown, first: account("default"), added: account(added.id)?.state };
    }

    if (name === "idle" || name === "idle-error" || name === "idle-still-listed") {
      const agent = await create("Idle");
      await waitFor("the first turn", () => unfinished(agent.id).length === 0);
      const settled = () => calls().filter((call) => call.started).length;
      skewMs += 60 * 60_000;
      await new Promise((done) => setTimeout(done, 500));
      const before = settled();
      end(name === "idle-still-listed" ? "still-listed" : refusal);
      await poll(5);
      await waitFor("the sign-in request", () => provider()?.state === "sign-in-required");
      assert.ok(settled() > before, "The stopped Codex was started for the read.");
      for (let step = 0; step < 3; step += 1) assert.deepEqual(await poll(61), []);
      return { state: provider()?.state, starts: settled() - before };
    }

    if (name === "idle-first-message") {
      const chat = async (agentId: string) =>
        (await runCauseEffect(agents.readConversationPageFor(agentId, "local"))).messages.map((message) => [
          message.text,
          message.delivery?.status ?? null,
        ]);
      const stopped = () =>
        calls().every(({ started }) => {
          if (started === undefined) return true;
          try {
            process.kill(started, 0);
            return false;
          } catch {
            return true;
          }
        });
      const agent = await runCauseEffect(
        agents.createAgentProfile({ name: "New", description: "New", avatarSeed: "new", avatarHue: null }),
      );
      assert.equal(store.get(agent.id)?.threadId, null, "The new agent has no main chat yet.");
      await waitFor("Codex to stop while idle", stopped);
      const refusesStart = join(codexHome, "refuses-start");
      writeFileSync(refusesStart, "");
      await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Plan my trip." }));
      await waitFor("the message to fail", () => agents.listQueue(agent.id).deliveries[0]?.status === "failed");
      const failed = await chat(agent.id);
      assert.deepEqual(failed, [["Plan my trip.", "failed"]], "The failed first message stays in the chat.");
      rmSync(refusesStart);
      await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Try again." }));
      await waitFor("the next message to complete", () =>
        agents.listQueue(agent.id).deliveries.some(({ status }) => status === "completed"),
      );
      const after = await chat(agent.id);
      assert.deepEqual(
        after.slice(0, 2),
        [
          ["Plan my trip.", "failed"],
          ["Try again.", "completed"],
        ],
        "The failed first message stays above the next message.",
      );
      return { failed, after };
    }

    if (name === "restart-fails") {
      const offline = join(codexHome, "offline");
      writeFileSync(offline, "");
      end("refused");
      await poll(5);
      await waitFor("the restart that fails", () => calls().filter((call) => call.started).length > 1);
      await waitFor("the end of that restart", () => provider()?.connectionState !== "connecting");
      const failed = provider()?.state;
      rmSync(offline);
      await waitFor("the sign-in request", async () => {
        await poll(6);
        return provider()?.state === "sign-in-required";
      });
      return { failed, state: provider()?.state };
    }

    if (name === "idle-still-listed-added") {
      const released = () => new Promise((done) => setTimeout(done, 700));
      const wakes = () => calls().filter((call) => call.modelList).length;
      const reads = () => calls().filter((call) => "usageRead" in call).length;
      end("still-listed");
      for (let step = 0; step < 3; step += 1) {
        await poll(61);
        await released();
      }
      const before = { wakes: wakes(), reads: reads() };
      for (let step = 0; step < 3; step += 1) {
        await poll(61);
        await released();
      }
      const after = { wakes: wakes(), reads: reads() };
      assert.ok(after.reads > before.reads, "The usage is still read.");
      assert.equal(after.wakes, before.wakes, "A read does not wake the shared Codex again.");
      assert.ok(added && account(added.id)?.state === "connected", "The added account stays.");
      await runCauseEffect(agents.removeProviderAccount("codex", added.id));
      await waitFor("the added account to go", () => !account(added.id));
      await waitFor("the sign-in request", async () => {
        await poll(61);
        return provider()?.state === "sign-in-required";
      });
      return { before, after, state: provider()?.state };
    }

    if (name === "still-listed") {
      end("still-listed");
      await poll(5);
      await waitFor("the sign-in request", () => provider()?.state === "sign-in-required");
      for (let step = 0; step < 3; step += 1) assert.deepEqual(await poll(61), []);
      const starts = calls().filter((call) => call.started).length;
      assert.equal(starts, 2, "A Codex that still lists the account is restarted only one time.");
      return { starts, state: provider()?.state };
    }

    end(name === "renewed" ? "renewed" : "server-error");
    const refused = await poll(5);
    assert.deepEqual(refused, [own]);
    assert.ok(
      calls().some((call) => call.accountRead),
      "The host asked Codex to renew the sign-in.",
    );
    const next = await poll(6);
    assert.deepEqual(next, [own]);
    assert.equal(provider()?.state, "available");
    assert.equal(calls().filter((call) => call.started).length, 1, "Codex was not restarted.");
    const last = calls()
      .filter((call) => "usageRead" in call)
      .at(-1)?.usageRead;
    assert.equal(last, name === "renewed" ? null : "server-error");
    return { refused, next };
  } finally {
    await runCauseEffect(agents.stop()).catch(() => {});
    database.close();
    await rm(root, { recursive: true, force: true });
  }
}

const requested = CASES.find((name) => name === process.argv[2]);
if (requested) {
  const details = await runCase(requested);
  process.stdout.write(`\nRESULT ${JSON.stringify(details)}\n`);
  process.exit(0);
}

const results = await Promise.all(
  CASES.map(
    (name) =>
      new Promise<{ name: Case; passed: boolean; details: unknown }>((done) => {
        const child = spawn(process.execPath, [import.meta.filename, name], { stdio: ["ignore", "pipe", "pipe"] });
        const chunks: string[] = [];
        for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => chunks.push(String(chunk)));
        child.on("close", (code) => {
          const output = chunks.join("");
          const line = output.split("\n").findLast((text) => text.startsWith("RESULT "));
          const passed = code === 0 && line !== undefined;
          done({ name, passed, details: passed && line ? JSON.parse(line.slice(7)) : output.slice(-4_000) });
        });
      }),
  ),
);
const passed = results.every((result) => result.passed);
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed, cases: results }, null, 2)}\n`);
for (const result of results)
  process.stdout.write(`${result.passed ? "PASS" : "FAIL"} ${result.name} ${result.passed ? "" : result.details}\n`);
process.stdout.write(`${passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
process.exitCode = passed ? 0 : 1;
