import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, DEFAULT_PROVIDER_ACCOUNT_ID } from "@openbot/contracts/ipc";
import { readJsonLines } from "./complete-lines";
import { isProcessAlive } from "./dev-automation/registry-files";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser, waitForProvider as waitFor } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-disconnect-own-account-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-codex-disconnect-own-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const codexHome = join(home, ".codex");
const ownSignIn = join(codexHome, "auth.json");
const accountsRoot = join(root, "provider-accounts");
const fakeCodex = join(root, "codex");
const turnLog = join(root, "codex-turns.jsonl");
const startLog = join(root, "codex-starts.jsonl");
const readLog = join(root, "codex-history-reads.jsonl");

process.env.HOME = home;
process.env.CODEX_HOME = codexHome;
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(codexHome, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ProviderAccountStore } = await import("../src/backend/agent/provider-account-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const FAKE_CODEX = fakeCodexProgram({
  version: "0.172.0",
  setup: `const { appendFileSync, existsSync, readdirSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const added = process.env.CODEX_HOME.startsWith(${JSON.stringify(accountsRoot)});
const signInFile = join(process.env.CODEX_HOME, "auth.json");
if (process.argv.includes("logout")) {
  rmSync(signInFile, { force: true });
  process.exit(0);
}
const signedOutAccount = existsSync(join(process.env.CODEX_HOME, "signed-out"));
const account = signedOutAccount ? "signed-out" : added ? "second" : "default";
const signedIn = () => (added && !signedOutAccount) || existsSync(signInFile);
const hasSession = (id) => ["sessions", "archived_sessions"].some((folder) => {
  const path = join(process.env.CODEX_HOME, folder);
  return existsSync(path) && readdirSync(path, { recursive: true }).some((file) => file.includes(id));
});`,
  cases: `    case "initialize":
      appendFileSync(${JSON.stringify(startLog)}, JSON.stringify({ account, pid: process.pid }) + "\\n");
      return reply(message, {});
    case "account/read":
      return reply(message, { account: signedIn() ? { type: "chatgpt", email: account + "@example.com" } : null, requiresOpenaiAuth: true });
    case "thread/turns/list":
      appendFileSync(${JSON.stringify(readLog)}, JSON.stringify({ account, threadId: params.threadId }) + "\\n");
      if (!hasSession(params.threadId)) return write({ id: message.id, error: { code: -32600, message: "thread not loaded: " + params.threadId } });
      return reply(message, { data: [{ id: "turn-" + params.threadId, status: "completed", items: [] }], nextCursor: null });
    case "thread/items/list":
      return reply(message, { data: [{ turnId: params.turnId, item: { type: "agentMessage", id: "answer-" + params.threadId, text: "Answer of " + params.threadId, phase: "final_answer" } }], nextCursor: null });
    case "thread/start": return reply(message, { thread: { id: "thread-" + account + "-" + process.pid + "-" + (++threads), turns: [] } });
    case "turn/start": {
      const turnId = "turn-" + account + "-" + process.pid + "-" + (++turns);
      const text = inputText(message);
      appendFileSync(${JSON.stringify(turnLog)}, JSON.stringify({ account, turnId, text }) + "\\n");
      startTurn(message, turnId);
      return setTimeout(() => finish(params.threadId, turnId), 20);
    }`,
});

interface TurnLog {
  account: "default" | "second";
  turnId: string;
  text: string;
}

const report: {
  checks: { name: string; passed: boolean; detail?: unknown }[];
  passed: boolean;
  error?: string;
} = { checks: [], passed: false };

function turnLogs(): TurnLog[] {
  return readJsonLines<TurnLog>(turnLog);
}

function ownStarts(): number {
  return readJsonLines<{ account: string }>(startLog).filter((start) => start.account === "default").length;
}

function pass(name: string, condition: boolean, detail?: unknown) {
  report.checks.push({ name, passed: condition, detail });
  assert.ok(condition, `${name}: ${JSON.stringify(detail)}`);
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
writeFileSync(ownSignIn, JSON.stringify({ tokens: { refresh_token: "rt-1" } }));
const accounts = new ProviderAccountStore(join(userData, "openbot-provider-accounts-v1.json"), accountsRoot);
await runCauseEffect(accounts.load());
const second = await runCauseEffect(accounts.create("codex"));
assert.ok(second, "The second Codex account was not created.");
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const createService = () =>
  new AgentService({
    store,
    mailbox,
    browser,
    providerAccounts: accounts,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  });
let agents = createService();

const accountOf = (agentId: string) => store.get(agentId)?.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID;
const codexRow = () => agents.getStatus().providers?.find((row) => row.id === "codex");
const accountRow = (id: string) => codexRow()?.accounts?.find((account) => account.id === id);
const idle = (agentId: string) =>
  agents
    .listQueue(agentId)
    .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status));

async function create(name: string) {
  const agent = await runCauseEffect(
    agents.createAgent({
      name,
      description: name,
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitFor(`${name}'s first turn to end`, () => idle(agent.id));
  return agent.id;
}

const RETIRED_SESSIONS = {
  own: "01a2b565-0000-7000-8000-000000000001",
  ownArchived: "01a2b565-0000-7000-8000-000000000002",
  second: "01a2b565-0000-7000-8000-000000000003",
  secondArchived: "01a2b565-0000-7000-8000-000000000004",
  signedOut: "01a2b565-0000-7000-8000-000000000005",
  missing: "01a2b565-0000-7000-8000-000000000006",
};

function writeSessionFile(accountHome: string, folder: string, name: string) {
  mkdirSync(join(accountHome, folder), { recursive: true });
  writeFileSync(join(accountHome, folder, name), "{}\n");
}

async function checkRetiredHistory(agentId: string, secondHome: string) {
  const signedOut = await runCauseEffect(accounts.create("codex"));
  assert.ok(signedOut, "The signed-out Codex account was not created.");
  const signedOutHome = accounts.home(signedOut);
  writeFileSync(join(signedOutHome, "signed-out"), "");
  const day = join("sessions", "2026", "12", "27");
  const file = (id: string) => `rollout-2026-12-27T02-48-00-${id}.jsonl`;
  writeSessionFile(codexHome, day, file(RETIRED_SESSIONS.own));
  writeSessionFile(codexHome, "archived_sessions", file(RETIRED_SESSIONS.ownArchived));
  writeSessionFile(secondHome, day, file(`${RETIRED_SESSIONS.second}_${RETIRED_SESSIONS.missing}`));
  writeSessionFile(secondHome, "archived_sessions", `${file(RETIRED_SESSIONS.secondArchived)}.zst`);
  writeSessionFile(signedOutHome, day, file(RETIRED_SESSIONS.signedOut));
  const threadId = await runCauseEffect(store.ensureThreadId(agentId));
  for (const externalSessionId of Object.values(RETIRED_SESSIONS))
    database.bindProviderSession({
      threadId,
      provider: "codex",
      externalSessionId,
      model: "gpt-5.5",
      effort: "medium",
    });
  database.deactivateProviderSessions(threadId);
  await runCauseEffect(agents.stop());
  agents = createService();
  const errors: string[] = [];
  agents.on("event", (event) => {
    if (event.type === "error") errors.push(event.message);
  });
  const answers = () =>
    database
      .readConversation(agentId, threadId)
      .messages.filter((message) => message.text.startsWith("Answer of "))
      .map((message) => message.text.replace("Answer of ", ""))
      .sort();
  const readable = [
    RETIRED_SESSIONS.own,
    RETIRED_SESSIONS.ownArchived,
    RETIRED_SESSIONS.second,
    RETIRED_SESSIONS.secondArchived,
  ];
  await runCauseEffect(agents.initialize());
  await waitFor("the missed answers of both accounts", () => answers().length >= readable.length, 10_000).catch(
    () => {},
  );
  const signedOutStarts = () =>
    readJsonLines<{ account: string; pid: number }>(startLog).filter(({ account }) => account === "signed-out");
  await waitFor(
    "the account check and the history read of the signed-out account to end",
    () => signedOutStarts().length >= 2 && signedOutStarts().every(({ pid }) => !isProcessAlive(pid)),
    10_000,
  );
  const reads = readJsonLines<{ account: string; threadId: string }>(readLog).filter(({ threadId: id }) =>
    Object.values(RETIRED_SESSIONS).includes(id),
  );
  pass(
    "The missed answers of old sessions appear once, also from an added account",
    answers().join() === readable.join(),
    {
      answers: answers(),
    },
  );
  pass(
    "Each old session is read on the account that has it, and a session in no account is not read",
    reads.length === readable.length &&
      reads.every(
        ({ account, threadId: id }) =>
          account === (id === RETIRED_SESSIONS.second || id === RETIRED_SESSIONS.secondArchived ? "second" : "default"),
      ),
    { reads },
  );
  pass("An old session of a signed-out account shows no error", errors.length === 0, { errors });
}

async function send(agentId: string, text: string) {
  const receipt = await runCauseEffect(agents.sendMessage({ agentId, text }));
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, `No delivery for "${text}".`);
  const status = await waitFor(`"${text}" to end`, () => {
    const value = mailbox.getDelivery(deliveryId)?.delivery.status;
    return value === "completed" || value === "failed" ? value : null;
  });
  await waitFor(`the queue after "${text}" to settle`, () => idle(agentId));
  return { status, turns: turnLogs().filter((turn) => turn.text.includes(text)) };
}

try {
  await runCauseEffect(agents.initialize());
  const own = await create("Own");
  const onSecond = await create("Second");
  if (accountOf(own) !== DEFAULT_PROVIDER_ACCOUNT_ID)
    await runCauseEffect(store.updateAgent({ agentId: own, providerAccountId: DEFAULT_PROVIDER_ACCOUNT_ID }));
  if (accountOf(onSecond) !== second.id)
    await runCauseEffect(store.updateAgent({ agentId: onSecond, providerAccountId: second.id }));
  pass(
    "Before Disconnect, both accounts are connected and each agent uses its account",
    accountRow(DEFAULT_PROVIDER_ACCOUNT_ID)?.state === "connected" &&
      accountRow(second.id)?.state === "connected" &&
      accountOf(own) === DEFAULT_PROVIDER_ACCOUNT_ID &&
      accountOf(onSecond) === second.id,
    { accounts: codexRow()?.accounts?.map(({ id, state }) => ({ id, state })) },
  );

  const status = await runCauseEffect(agents.signOutProvider("codex"));
  const rowAfter = status.providers?.find((row) => row.id === "codex");
  pass("Disconnect runs the CLI sign-out on the own sign-in only", !existsSync(ownSignIn));
  pass(
    "After Disconnect, Codex stays available, the own account is signed out, and the added account stays connected",
    rowAfter?.state === "available" &&
      accountRow(DEFAULT_PROVIDER_ACCOUNT_ID)?.state === "signed-out" &&
      accountRow(second.id)?.state === "connected",
    { state: rowAfter?.state, accounts: codexRow()?.accounts?.map(({ id, state }) => ({ id, state })) },
  );
  pass("Disconnect moves the agent of the own account to the added account", accountOf(own) === second.id, {
    account: accountOf(own),
  });

  const moved = await send(own, "MOVED-TURN");
  pass(
    "The moved agent answers on the added account",
    moved.status === "completed" && moved.turns.length > 0 && moved.turns.every((turn) => turn.account === "second"),
    moved,
  );
  const kept = await send(onSecond, "KEPT-TURN");
  pass(
    "The agent that was already on the added account keeps working",
    kept.status === "completed" && kept.turns.length > 0 && kept.turns.every((turn) => turn.account === "second"),
    kept,
  );

  const startsBeforeRestart = ownStarts();
  await runCauseEffect(agents.restartProvider("codex"));
  await waitFor(
    "the restart to start a candidate and then the shared client again",
    () =>
      ownStarts() >= startsBeforeRestart + 2 &&
      codexRow()?.state === "available" &&
      accountRow(DEFAULT_PROVIDER_ACCOUNT_ID)?.state === "signed-out",
  );
  pass(
    "A provider restart while the own account is signed out keeps Codex available and the added account connected",
    codexRow()?.state === "available" && accountRow(second.id)?.state === "connected",
    { state: codexRow()?.state, accounts: codexRow()?.accounts?.map(({ id, state }) => ({ id, state })) },
  );
  const afterRestart = await send(onSecond, "RESTART-TURN");
  pass(
    "The added account answers after the restart",
    afterRestart.status === "completed" &&
      afterRestart.turns.length > 0 &&
      afterRestart.turns.every((turn) => turn.account === "second"),
    afterRestart,
  );

  writeFileSync(ownSignIn, JSON.stringify({ tokens: { refresh_token: "rt-2" } }));
  await waitFor(
    "the own account to connect after a terminal sign-in",
    () => accountRow(DEFAULT_PROVIDER_ACCOUNT_ID)?.state === "connected",
  );
  pass(
    "A terminal sign-in connects the own account again and keeps the added account",
    codexRow()?.state === "available" && accountRow(second.id)?.state === "connected",
    { accounts: codexRow()?.accounts?.map(({ id, state }) => ({ id, state })) },
  );

  await runCauseEffect(store.updateAgent({ agentId: own, providerAccountId: DEFAULT_PROVIDER_ACCOUNT_ID }));
  const back = await send(own, "BACK-TURN");
  pass(
    "After the terminal sign-in, an agent on the own account answers on it",
    back.status === "completed" && back.turns.length > 0 && back.turns.every((turn) => turn.account === "default"),
    back,
  );
  const stillKept = await send(onSecond, "STILL-KEPT-TURN");
  pass(
    "The added account still answers after the terminal sign-in",
    stillKept.status === "completed" && stillKept.turns.every((turn) => turn.account === "second"),
    stillKept,
  );
  await checkRetiredHistory(own, accounts.home(second));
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
