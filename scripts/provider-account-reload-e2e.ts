import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { appendFileSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type AgentEvent, agentProviderName, type ProviderAccountState } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import { ProviderAccountStore } from "../src/backend/agent/provider-account-store";
import { type AgentClientFactory, ProviderRuntime } from "../src/backend/agent/provider-runtime";
import { AgentStore } from "../src/backend/agent-store";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { ClaudeAgentClient } from "../src/backend/claude-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { BUILT_IN_PROVIDER_DRIVERS, NO_PROVIDER_CREDENTIALS } from "../src/backend/provider-drivers";

import { claudeUsageQuery, writeProviderReport } from "./provider-fakes/host";

const realNow = Date.now.bind(Date);
const MINUTE = 60_000;
const executableVars = { codex: "OPENBOT_CODEX_PATH", claude: "OPENBOT_CLAUDE_PATH" };
type Provider = keyof typeof executableVars;
const homeVars = { codex: "CODEX_HOME", claude: "CLAUDE_CONFIG_DIR" };
const providersToCheck = ["codex", "claude"] as const;
const cliVersion = {
  codex: ["codex-cli 0.163.0", "codex-cli 0.164.0"],
  claude: ["2.1.304 (Claude Code)", "2.1.305 (Claude Code)"],
};
const fixtureName = "fixture-account.json";
const cliSource = `
const { join } = require("node:path");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
function readLogin() {
  const identity = JSON.parse(readFileSync(join(folder, "fixture-account.json"), "utf8"));
  return identity.email;
}
if (process.argv.includes("--version")) {
  console.log(version);
  process.exit(0);
}
if (provider === "claude") {
  if (process.argv.slice(2).join(" ") !== "auth status --json") process.exit(2);
  const email = readLogin();
  console.log(JSON.stringify({ subscriptionType: "pro", email, loggedIn: email !== null }));
  process.exit(Number(email === null));
}
const methods = {
  initialize: () => ({}),
  "model/list": () => ({
    data: [
      { displayName: "GPT-5.5", model: "gpt-5.5" },
      ...(folder.includes("default-") ? [] : [{ displayName: "GPT-6.2 Astra", model: "gpt-6.2-astra" }]),
    ],
  }),
  "config/batchWrite": () => ({}),
  "config/read": () => ({ layers: [], config: { mcp_servers: {} } }),
  "plugin/list": () => ({ marketplaces: [] }),
  "account/read": () => {
    const email = readLogin();
    return { account: email === null ? null : { email, type: "chatgpt" } };
  },
  "account/rateLimits/read": () => {
    const usage = join(folder, "usage.json");
    const rateLimits = existsSync(usage) ? JSON.parse(readFileSync(usage, "utf8")) : null;
    return { rateLimitsByLimitId: null, rateLimits };
  },
};
function handle({ method, id }) {
  if (id === undefined) return;
  if (!Object.hasOwn(methods, method)) {
    return { id, error: { code: -32601, message: "Unsupported fixture method" } };
  }
  if (method === "account/rateLimits/read" && existsSync(join(folder, "usage-refused"))) {
    writeFileSync(join(folder, "usage-read"), "");
    return { id, error: { message: "Usage service refused the read", code: -32603 } };
  }
  return { id, result: methods[method]() };
}
require("node:readline").createInterface({ input: process.stdin }).on("line", input => {
  const response = handle(JSON.parse(input));
  if (response) console.log(JSON.stringify(response));
});
`;

async function saveAccount(home: string, email: string | null) {
  await mkdir(home, { recursive: true });
  await writeFile(join(home, fixtureName), JSON.stringify({ email }));
}

export async function checkProviderAccountReload(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "openbot-account-reload-"));
  const out = resolve(import.meta.dirname, "../.openbot-build/provider-update-busy-e2e");
  const defaultHome = (id: Provider) => join(root, `default-${id}`);
  const changes = new EventEmitter();
  const results: Array<{ name: string; passed: boolean }> = [];
  const savedEnvironment = Object.values(executableVars).map((variable) => [variable, process.env[variable]] as const);
  const accountsPath = join(root, "accounts.json");
  const accountsRoot = join(root, "accounts");
  const profile = join(root, "profile");
  const database = new OpenBotDatabase(profile);
  const agents = new AgentStore(profile, join(root, "home"), database);

  async function install(updated: boolean) {
    for (const id of providersToCheck) {
      const file = join(root, `${id}${updated ? "-updated" : ""}.cjs`);
      const source = [
        `#!${process.execPath}`,
        `const provider = ${JSON.stringify(id)};`,
        `const version = ${JSON.stringify(cliVersion[id][Number(updated)])};`,
        `const folder = process.env.${homeVars[id]};`,
        cliSource,
      ];
      await writeFile(file, source.join("\n"), { mode: 0o755 });
      process.env[executableVars[id]] = file;
    }
  }

  let claudeUsageRefused = false;
  let claudeUsageReads = 0;
  let claudeUsageResetsAt: number | null = null;
  let claudeUsageError: string | null = null;
  const claudeUsageLogs = join(root, "claude-state", "claude-usage-log");

  const clientFactory: AgentClientFactory = (provider, cli, _, accountEnvironment) => {
    const environment = (id: Provider) => ({ [homeVars[id]]: defaultHome(id), ...accountEnvironment });
    if (provider === "codex") return new CodexAppServerClient(cli.executable, 5000, environment(provider));
    assert.equal(provider, "claude");
    return new ClaudeAgentClient(
      cli,
      claudeUsageQuery((debugFile) => {
        if (claudeUsageRefused || claudeUsageResetsAt !== null) claudeUsageReads += 1;
        if (claudeUsageRefused && claudeUsageError !== null) {
          assert.ok(debugFile);
          assert.equal(statSync(debugFile).mode & 0o077, 0, "Only the user can read the log of the usage read.");
          appendFileSync(
            debugFile,
            `2026-12-27T00:00:00.000Z [ERROR] Failed to fetch MCP registry: connect ECONNREFUSED 127.0.0.1:9\n2026-12-27T00:00:00.000Z [ERROR] Failed to load usage data: ${claudeUsageError}\n`,
          );
        }
        if (claudeUsageRefused) return { rate_limits_available: true };
        if (claudeUsageResetsAt === null) return { rate_limits_available: false };
        const resets_at = new Date(claudeUsageResetsAt).toISOString();
        return { rate_limits_available: true, rate_limits: { five_hour: { utilization: 20, resets_at } } };
      }),
      5_000,
      () => [],
      undefined,
      undefined,
      undefined,
      join(root, "claude-state"),
      () => environment("claude"),
    );
  };

  function createRuntime(accounts: ProviderAccountStore, unreachableRetryMs?: number) {
    const noop = () => undefined;
    const complete = () => Effect.void;
    const inactive = () => false;
    const conversation = new ConversationRuntime(agents, noop, () => agents.list());
    const offProviders = BUILT_IN_PROVIDER_DRIVERS.flatMap(({ id }) => (id === "claude" || id === "codex" ? [] : [id]));
    return new ProviderRuntime({
      conversation,
      clientFactory,
      accounts,
      offProviders,
      requestTimeoutMs: 5000,
      ...(unreachableRetryMs === undefined ? {} : { unreachableRetryMs }),
      credentials: NO_PROVIDER_CREDENTIALS,
      preferredProvider: "codex",
      bundledExecutables: {},
      emitError: noop,
      emit: changes.emit.bind(changes, "status"),
      redactMcp: (value) => value,
      hooks: {
        bindClient: noop,
        sharedRoot: () => join(root, "shared"),
        captureConfigRevision: () => 0,
        isAgentBusy: inactive,
        isStopping: inactive,
        isProviderBusy: inactive,
        isProviderAssigned: () => true,
        onProviderLost: noop,
        onProviderResumed: noop,
        onProviderActivated: complete,
        onClientStopped: complete,
        onProvidersReady: complete,
        onAgentClientLost: complete,
      },
    });
  }

  async function waitForStatus(missing: string, ready: () => boolean) {
    const pending = Promise.withResolvers<void>();
    const check = () => {
      if (ready()) pending.resolve();
    };
    const timeout = setTimeout(() => pending.reject(new Error(missing)), 5000);
    changes.on("status", check);
    try {
      check();
      await pending.promise;
    } finally {
      clearTimeout(timeout);
      changes.off("status", check);
    }
  }

  const accountRows = (runtime: ProviderRuntime, id: Provider) =>
    runtime.status().providers?.find((provider) => provider.id === id)?.accounts;

  function waitForAccounts(runtime: ProviderRuntime, expected: ProviderAccountState) {
    return waitForStatus(`The second accounts did not reach ${expected}.`, () =>
      providersToCheck.every((id) => {
        const accounts = accountRows(runtime, id);
        return accounts?.length === 2 && accounts[0]?.state === "connected" && accounts[1]?.state === expected;
      }),
    );
  }

  async function stop(instance: ProviderRuntime) {
    for (const child of await runCauseEffect(instance.dispose())) await runCauseEffect(child.stop());
  }

  async function loadAccounts() {
    const accounts = new ProviderAccountStore(accountsPath, accountsRoot);
    await runCauseEffect(accounts.load());
    return accounts;
  }
  const snapshots = (list: ProviderAccountStore) =>
    Promise.all(list.list().map((entry) => readFile(join(list.home(entry), fixtureName), "utf8")));

  let passed = false;
  let runtime: ProviderRuntime | undefined;
  try {
    await install(false);
    const initial = await loadAccounts();
    for (const id of providersToCheck) {
      await saveAccount(defaultHome(id), `${id}-default@example.invalid`);
      const secondary = await runCauseEffect(initial.create(id));
      assert.ok(secondary);
      await runCauseEffect(initial.rename(id, secondary.id, `${id} secondary`));
      await saveAccount(initial.home(secondary), `${id}-secondary@example.invalid`);
    }
    const savedList = await readFile(accountsPath);
    async function verifySavedAccounts(scenario: string) {
      const current = await readFile(accountsPath);
      assert.ok(current.equals(savedList), `The saved account list changed during ${scenario}.`);
    }
    const baseline = await snapshots(initial);
    const scenarios = [
      { name: "cold start" },
      { name: "reload" },
      { name: "CLI version change", update: true },
      { name: "on-demand start", lazy: true },
    ];
    for (const { name, update, lazy } of scenarios) {
      if (update) await install(true);
      const accounts = await loadAccounts();
      runtime = createRuntime(accounts);
      if (!lazy) await runCauseEffect(runtime.start());
      else for (const id of providersToCheck) await runCauseEffect(runtime.ensureProvider(id));
      await waitForAccounts(runtime, "connected");
      const status = runtime.status().providers;
      for (const id of providersToCheck) {
        const provider = status?.find((entry) => entry.id === id);
        assert.ok(provider?.accounts);
        const [primary, extra] = provider.accounts;
        assert.equal(primary?.email, `${id}-default@example.invalid`);
        assert.equal(extra?.email, `${id}-secondary@example.invalid`);
        assert.equal(extra?.id, initial.list(id)[0]?.id);
        assert.equal(extra?.label, `${id} secondary`);
        if (update) assert.equal(provider.version, id === "claude" ? "2.1.305" : "0.164.0");
      }
      await verifySavedAccounts(name);
      assert.deepEqual(await snapshots(accounts), baseline);
      await stop(runtime);
      runtime = undefined;
      results.push({ passed: true, name });
    }

    const lostLogin = await loadAccounts();
    runtime = createRuntime(lostLogin);
    await runCauseEffect(runtime.start());
    await waitForAccounts(runtime, "connected");
    await runCauseEffect(agents.initialize());
    const agent = await runCauseEffect(
      agents.createAgent({ name: "Writer", description: "", avatarSeed: "account-a", avatarHue: null }),
    );
    for (const account of lostLogin.list()) await saveAccount(lostLogin.home(account), null);
    for (const provider of providersToCheck) {
      const accountId = lostLogin.list(provider)[0]?.id;
      assert.ok(accountId);
      await assert.rejects(
        runCauseEffect(runtime.ensureAgentClient({ ...agent, provider, providerAccountId: accountId })),
        /account is signed out\. Sign in again\./,
      );
    }
    await waitForAccounts(runtime, "signed-out");
    for (const account of lostLogin.list()) await saveAccount(lostLogin.home(account), "restored@example.invalid");
    results.push({ name: "an agent start that finds no login marks the account signed out", passed: true });
    await stop(runtime);
    runtime = undefined;

    const turnLostLogin = await loadAccounts();
    const running = createRuntime(turnLostLogin);
    runtime = running;
    await runCauseEffect(runtime.start());
    await waitForAccounts(runtime, "connected");
    for (const provider of providersToCheck) {
      const accountId = turnLostLogin.list(provider)[0]?.id;
      assert.ok(accountId);
      const client = await runCauseEffect(
        runtime.ensureAgentClient({ ...agent, provider, providerAccountId: accountId }),
      );
      assert.ok(client instanceof EventEmitter);
      const turnFailed = (message: string) =>
        client.emit("notification", { method: "error", params: { threadId: "thread", turnId: "turn", message } });
      turnFailed("API Error: 403 Forbidden");
      const row = () => accountRows(running, provider)?.find((account) => account.id === accountId);
      assert.equal(row()?.state, "connected");
      turnFailed(sourceText("error.provider.signInExpired", { provider: agentProviderName(provider) }));
      assert.equal(row()?.state, "signed-out");
    }
    results.push({ name: "a turn that finds no login marks the account signed out", passed: true });
    await stop(runtime);
    runtime = undefined;

    const refusedUsage = await loadAccounts();
    const codexSecondary = refusedUsage.list("codex")[0];
    assert.ok(codexSecondary);
    await writeFile(join(refusedUsage.home(codexSecondary), "usage-refused"), "");
    claudeUsageRefused = true;
    runtime = createRuntime(refusedUsage);
    await runCauseEffect(runtime.start());
    await waitForAccounts(runtime, "connected");
    assert.ok(claudeUsageReads > 0, "the Claude account check read the usage");
    await readFile(join(refusedUsage.home(codexSecondary), "usage-read"));
    claudeUsageRefused = false;
    await rm(join(refusedUsage.home(codexSecondary), "usage-refused"));
    results.push({ name: "a background check whose usage read fails keeps the account connected", passed: true });
    await stop(runtime);
    runtime = undefined;

    const pushing = await loadAccounts();
    const pushRuntime = createRuntime(pushing);
    runtime = pushRuntime;
    let pushSkewMs = 0;
    Date.now = () => realNow() + pushSkewMs;
    await runCauseEffect(pushRuntime.start());
    await waitForAccounts(pushRuntime, "connected");
    const claudeAccount = pushing.list("claude")[0];
    assert.ok(claudeAccount);
    const claudeRows = async () =>
      (await runCauseEffect(pushRuntime.usage())).limits
        .filter((limit) => limit.id === "claude")
        .sort((left, right) => Number(left.accountId !== undefined) - Number(right.accountId !== undefined))
        .map((limit) => [limit.accountId ?? "default", limit.primary?.usedPercent, limit.secondary?.usedPercent]);
    const ownClient = await runCauseEffect(pushRuntime.ensureAgentClient({ ...agent, provider: "claude" }));
    const addedAgent = { ...agent, provider: "claude", providerAccountId: claudeAccount.id } as const;
    const addedClient = await runCauseEffect(pushRuntime.ensureAgentClient(addedAgent));
    const replyLimits = (session: number, weekly: number) => {
      const resetsAt = (minutes: number) => Math.floor((Date.now() + minutes * MINUTE) / 1_000);
      const primary = { usedPercent: session, windowDurationMins: 300, resetsAt: resetsAt(120) };
      const secondary = { usedPercent: weekly, windowDurationMins: 10_080, resetsAt: resetsAt(4 * 24 * 60) };
      return { rateLimits: { limitId: "claude", primary, secondary } };
    };
    assert.deepEqual(await claudeRows(), [], "A setup-token account has no usage before its first reply.");
    const pushedAccounts: Array<string | undefined> = [];
    const notePushed = (event: AgentEvent) => {
      if (event.type === "usage-changed") pushedAccounts.push(...event.usage.limits.map((limit) => limit.accountId));
    };
    changes.on("status", notePushed);
    pushRuntime.applyPushedUsage(addedClient, replyLimits(33, 59));
    assert.deepEqual(pushedAccounts, [claudeAccount.id], "The clients hear about the added account only.");
    changes.off("status", notePushed);
    assert.deepEqual(await claudeRows(), [[claudeAccount.id, 33, 59]], "A reply gives its limits to its own account.");
    pushRuntime.applyPushedUsage(ownClient, replyLimits(20, 40));
    const bothAccounts = [
      ["default", 20, 40],
      [claudeAccount.id, 33, 59],
    ];
    assert.deepEqual(await claudeRows(), bothAccounts);
    pushSkewMs += 5 * MINUTE;
    assert.deepEqual(await claudeRows(), bothAccounts, "A later read with no plan usage keeps the limits of a reply.");
    assert.deepEqual(await claudeRows(), bothAccounts);
    pushSkewMs += 3 * 60 * MINUTE;
    assert.deepEqual([await claudeRows(), await claudeRows()], [[], []], "Limits whose window reset do not stay.");
    pushRuntime.applyPushedUsage(addedClient, replyLimits(4, 60));
    assert.deepEqual(await claudeRows(), [[claudeAccount.id, 4, 60]], "The next reply gives new limits.");
    pushSkewMs += 3 * 60 * MINUTE;
    claudeUsageRefused = true;
    const failedRow = [claudeAccount.id, undefined, undefined];
    assert.deepEqual((await claudeRows()).at(-1), failedRow, "A read that fails shows the failure.");
    pushRuntime.applyPushedUsage(addedClient, replyLimits(8, 61));
    assert.deepEqual((await claudeRows()).at(-1), [claudeAccount.id, 8, 61], "A reply shows during a failed read.");
    pushSkewMs += 121 * MINUTE;
    assert.deepEqual((await claudeRows()).at(-1), failedRow, "The failure shows again after the window reset.");
    claudeUsageRefused = false;
    claudeUsageResetsAt = Date.now() + 60 * MINUTE;
    pushRuntime.recheckAfterWake();
    assert.deepEqual(
      (await claudeRows()).at(-1),
      [claudeAccount.id, 20, undefined],
      "A real reading replaces a reply.",
    );
    claudeUsageResetsAt = null;
    pushRuntime.applyPushedUsage(addedClient, replyLimits(12, 62));
    pushSkewMs += 5 * MINUTE;
    const changedSignIn = [await claudeRows(), await claudeRows()].map((rows) => rows.at(-1));
    const changedLimits = [claudeAccount.id, 12, 62];
    assert.deepEqual(changedSignIn, [changedLimits, changedLimits], "A sign-in that becomes a token keeps its limits.");
    results.push({ name: "limits in a Claude reply show on the added account that sent it", passed: true });
    Date.now = realNow;
    await stop(pushRuntime);
    runtime = undefined;

    const sleeping = await loadAccounts();
    const usageHomes = [defaultHome("codex"), ...sleeping.list("codex").map((account) => sleeping.home(account))];
    let skewMs = 0;
    Date.now = () => realNow() + skewMs;
    const allowUsage = async () => {
      claudeUsageRefused = false;
      claudeUsageResetsAt = Date.now() + 5 * 60 * MINUTE;
      const resetsAt = Math.floor(claudeUsageResetsAt / 1_000);
      const primary = { usedPercent: 20, windowDurationMins: 300, resetsAt };
      for (const home of usageHomes) {
        await rm(join(home, "usage-refused"), { force: true });
        await writeFile(join(home, "usage.json"), JSON.stringify({ limitId: "codex", primary, secondary: null }));
      }
    };
    const refuseUsage = async () => {
      claudeUsageRefused = true;
      for (const home of usageHomes) await writeFile(join(home, "usage-refused"), "");
    };
    await allowUsage();
    const awake = createRuntime(sleeping);
    runtime = awake;
    await runCauseEffect(awake.start());
    await waitForAccounts(awake, "connected");
    const shownUsage = async (from = awake) => {
      const { limits } = await runCauseEffect(from.usage());
      return providersToCheck.flatMap((id) =>
        ["default", sleeping.list(id)[0]?.id].map((accountId) => {
          const limit = limits.find((row) => row.id === id && (row.accountId ?? "default") === accountId);
          return limit ? (limit.readFailed ? "failed" : (limit.primary?.usedPercent ?? "empty")) : "missing";
        }),
      );
    };
    const refreshFails = async (from = awake) =>
      Promise.all(
        providersToCheck.map(async (id) => (await runCauseEffect(from.readUsageNow(id))).failedAccountIds.length),
      );
    const numbers = [20, 20, 20, 20];
    const failures = ["failed", "failed", "failed", "failed"];
    assert.deepEqual(await shownUsage(), numbers);

    skewMs += 30 * MINUTE;
    await refuseUsage();
    assert.deepEqual(await shownUsage(), numbers, "A failed read keeps numbers whose window did not reset.");
    skewMs += 8 * 60 * MINUTE;
    assert.deepEqual(await shownUsage(), failures, "Each account whose read failed stays in the usage.");
    results.push({ name: "an added account whose usage read fails stays in the usage", passed: true });

    await allowUsage();
    skewMs += MINUTE;
    const readsInWait = claudeUsageReads;
    assert.deepEqual(await refreshFails(), [2, 2], "A refresh without a wake keeps the wait.");
    assert.equal(claudeUsageReads, readsInWait);
    awake.recheckAfterWake();
    assert.deepEqual(await refreshFails(), [0, 0], "A refresh after a wake reads each account.");
    assert.equal(claudeUsageReads, readsInWait + 2, "A wake permits one read for each account.");
    assert.deepEqual(await shownUsage(), numbers);
    awake.recheckAfterWake();
    assert.deepEqual(await shownUsage(), numbers);
    assert.equal(claudeUsageReads, readsInWait + 2, "A wake after a good read adds no read.");
    results.push({ name: "a wake ends the wait after a failed usage read for each account", passed: true });

    claudeUsageRefused = true;
    for (const [error, cause] of [
      ["Request failed with status code 429", "rateLimited"],
      ["Request failed with status code 403", "refused"],
      ["getaddrinfo ENOTFOUND api.anthropic.com", "connection"],
      ["connect ENETUNREACH 160.79.104.10:443", "connection"],
      ["connect EHOSTUNREACH 160.79.104.10:443", "connection"],
      ["Proxy connection ended before receiving CONNECT response", "connection"],
      ["Request failed with status code 500", undefined],
      ["A text of a newer Claude Code with sk-ant-oat01-secret", undefined],
    ] as const) {
      claudeUsageError = error;
      skewMs += 6 * 60 * MINUTE;
      const { limits } = await runCauseEffect(awake.usage());
      const claude = limits.filter((limit) => limit.id === "claude");
      assert.deepEqual(
        claude.map((limit) => [limit.readFailed, limit.readFailedCause]),
        [
          [true, cause],
          [true, cause],
        ],
        `Each Claude account names the cause of: ${error}`,
      );
      assert.ok(!JSON.stringify(limits).includes(error), "The text of the log does not leave the reader.");
      assert.deepEqual(await readdir(claudeUsageLogs), [], "No log of a usage read stays.");
    }
    claudeUsageError = null;
    skewMs += 5 * MINUTE;
    await allowUsage();
    awake.recheckAfterWake();
    assert.deepEqual(await shownUsage(), numbers);
    results.push({ name: "a failed Claude usage read names its cause and keeps no log", passed: true });

    skewMs += 6 * 60 * MINUTE;
    await refuseUsage();
    awake.recheckAfterWake();
    assert.deepEqual(await shownUsage(), failures);
    skewMs += MINUTE;
    const readsAfterFailedWake = claudeUsageReads;
    assert.deepEqual(await refreshFails(), [2, 2]);
    assert.equal(claudeUsageReads, readsAfterFailedWake, "A read that fails after a wake starts the wait again.");
    claudeUsageRefused = false;
    claudeUsageResetsAt = null;
    for (const home of usageHomes) {
      await rm(join(home, "usage-refused"));
      await rm(join(home, "usage.json"));
    }
    awake.recheckAfterWake();
    const afterAnswer = [...(await shownUsage()), ...(await shownUsage())];
    assert.ok(!afterAnswer.includes("failed"), `A read that worked shows no failure: ${afterAnswer.join(", ")}`);
    results.push({ name: "an answer with no plan usage clears the failed read", passed: true });
    await stop(awake);
    runtime = undefined;

    const oneFailed = [20, "failed", 20, "failed"];
    const startWithFailedChecks = async () => {
      const accounts = await loadAccounts();
      await allowUsage();
      for (const record of accounts.list())
        await writeFile(join(accounts.home(record), fixtureName), "invalid fixture");
      const failed = createRuntime(accounts);
      runtime = failed;
      await runCauseEffect(failed.start());
      await waitForAccounts(failed, "error");
      assert.deepEqual(await shownUsage(failed), oneFailed, "An account whose check failed stays in the usage.");
      const signInAgain = async () => {
        for (const record of accounts.list()) await saveAccount(accounts.home(record), "recovered@example.invalid");
      };
      return { failed, signInAgain };
    };
    const refreshed = await startWithFailedChecks();
    assert.deepEqual(await refreshFails(refreshed.failed), [1, 1], "A refresh names an account whose check fails.");
    assert.deepEqual(await shownUsage(refreshed.failed), oneFailed);
    await refreshed.signInAgain();
    assert.deepEqual(await refreshFails(refreshed.failed), [1, 1], "A refresh checks an account once a minute.");
    skewMs += MINUTE;
    assert.deepEqual(await refreshFails(refreshed.failed), [0, 0], "A refresh checks a failed account again.");
    assert.deepEqual(await shownUsage(refreshed.failed), numbers);
    await waitForAccounts(refreshed.failed, "connected");
    await stop(refreshed.failed);
    runtime = undefined;
    results.push({ name: "an account whose start check failed stays in the usage until a refresh", passed: true });

    const woken = await startWithFailedChecks();
    await woken.signInAgain();
    woken.failed.recheckAfterWake();
    assert.ok(!(await shownUsage(woken.failed)).includes("missing"), "A new check keeps the account in the usage.");
    await waitForAccounts(woken.failed, "connected");
    assert.deepEqual(await shownUsage(woken.failed), numbers);
    Date.now = realNow;
    await stop(woken.failed);
    runtime = undefined;
    results.push({ name: "a wake checks an account whose start check failed again", passed: true });

    for (const answer of ["connected", "signed-out"] as const) {
      const accounts = await loadAccounts();
      for (const record of accounts.list())
        await writeFile(join(accounts.home(record), fixtureName), "invalid fixture");
      const retrying = createRuntime(accounts, 200);
      runtime = retrying;
      await runCauseEffect(retrying.start());
      await waitForAccounts(retrying, "error");
      const shownStates = new Set<ProviderAccountState | undefined>();
      const noteStates = () => {
        for (const id of providersToCheck) shownStates.add(accountRows(retrying, id)?.[1]?.state);
      };
      changes.on("status", noteStates);
      const email = answer === "connected" ? "recovered@example.invalid" : null;
      for (const record of accounts.list()) await saveAccount(accounts.home(record), email);
      await waitForAccounts(retrying, answer);
      changes.off("status", noteStates);
      assert.deepEqual([...shownStates].sort(), ["error", answer].sort(), "A retry does not show a new check.");
      await stop(retrying);
      runtime = undefined;
      results.push({ name: `a failed start check is repeated by itself until the account is ${answer}`, passed: true });
    }

    for (const [expected, name] of [
      ["signed-out", "signed-out secondary accounts finish checking and stay saved"],
      ["error", "failed secondary checks show errors and keep the primary accounts connected"],
    ] as const) {
      const accounts = await loadAccounts();
      for (const record of accounts.list()) {
        const dir = accounts.home(record);
        if (expected === "error") await writeFile(join(dir, fixtureName), "invalid fixture");
        else await saveAccount(dir, null);
      }
      runtime = createRuntime(accounts);
      await runCauseEffect(runtime.start());
      await waitForAccounts(runtime, expected);
      await verifySavedAccounts(name);
      results.push({ passed: true, name });
      if (expected === "error") {
        const recovering = runtime;
        for (const record of accounts.list()) {
          await saveAccount(accounts.home(record), "recovered@example.invalid");
          const { provider, id: providerAccountId } = record;
          await runCauseEffect(recovering.ensureAgentClient({ ...agent, provider, providerAccountId }));
          if (provider === "codex")
            await waitForStatus("The recovered account did not list its own model.", () =>
              Boolean(accountRows(recovering, provider)?.[1]?.models?.some((model) => model.id === "gpt-6.2-astra")),
            );
        }
        await waitForAccounts(recovering, "connected");
        for (const id of providersToCheck)
          assert.equal(accountRows(recovering, id)?.[1]?.email, "recovered@example.invalid");
        results.push({
          passed: true,
          name: "an agent that starts on a failed account makes the account available again",
        });
      }
      await stop(runtime);
      runtime = undefined;
    }
    passed = true;
  } finally {
    Date.now = realNow;
    try {
      if (runtime) await stop(runtime);
    } finally {
      for (const [key, value] of savedEnvironment) {
        if (value !== undefined) process.env[key] = value;
        else delete process.env[key];
      }
      database.close();
      const summary = { results, checkedAt: new Date().toISOString(), passed };
      await writeProviderReport(out, summary, "account-reload-report.json");
      await rm(root, { force: true, recursive: true });
    }
  }
}

if (import.meta.main) await checkProviderAccountReload();
