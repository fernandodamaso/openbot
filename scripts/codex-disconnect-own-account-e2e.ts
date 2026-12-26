import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, DEFAULT_PROVIDER_ACCOUNT_ID } from "@openbot/contracts/ipc";
import { readJsonLines } from "./complete-lines";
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
  setup: `const { appendFileSync, existsSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const added = process.env.CODEX_HOME.startsWith(${JSON.stringify(accountsRoot)});
const signInFile = join(process.env.CODEX_HOME, "auth.json");
if (process.argv.includes("logout")) {
  rmSync(signInFile, { force: true });
  process.exit(0);
}
const account = added ? "second" : "default";
const signedIn = () => added || existsSync(signInFile);`,
  cases: `    case "initialize":
      appendFileSync(${JSON.stringify(startLog)}, JSON.stringify({ account, pid: process.pid }) + "\\n");
      return reply(message, {});
    case "account/read":
      return reply(message, { account: signedIn() ? { type: "chatgpt", email: account + "@example.com" } : null, requiresOpenaiAuth: true });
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
const agents = new AgentService({
  store,
  mailbox,
  browser,
  providerAccounts: accounts,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
});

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
