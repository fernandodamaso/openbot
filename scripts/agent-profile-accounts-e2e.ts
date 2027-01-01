import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type AccountUsage,
  AGENT_PROVIDERS,
  type AgentEvent,
  type AgentSummary,
  usageReadingEvent,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { registerSecretValue } from "@openbot/logging";
import {
  joinSharedLoginRows,
  planLimitRows,
  sharedLoginAccountId,
  type UsageReadingAge,
} from "@openbot/team-client/plan-limits";
import type { z } from "zod";
import type {
  createAgentToolSchema,
  listModelsToolSchema,
  updateAgentsToolSchema,
  updateProfileToolSchema,
} from "../src/backend/agent/profile-tools";
import { readJsonLines } from "./complete-lines";
import { isProcessAlive } from "./dev-automation/registry-files";
import { makePass } from "./e2e-report";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser, installFakeAgent } from "./provider-fakes/host";
import type { ToolLog } from "./provider-fakes/tool-calls";
import { isIdle, waitFor } from "./wait-for";

type ProfileToolArgs = z.input<typeof updateProfileToolSchema> &
  Pick<z.input<typeof createAgentToolSchema>, "initialMessage"> &
  z.input<typeof listModelsToolSchema> &
  Pick<z.input<typeof updateAgentsToolSchema>, "agentIds">;

const PROFILE_SECRET = "Zq9vault77x";
const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-profile-accounts-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-profile-accounts-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const accountsRoot = join(root, "provider-accounts");
const sharedLoginFile = join(root, "own-login-is-team-b");
const fakeCodex = join(root, "codex");
const fakeGrok = join(root, "bin", "grok");
const fakePi = join(root, "bin", "pi");
const fakeHermes = join(root, "bin", "hermes");
const hermesLog = join(root, "hermes.jsonl");
const hermesBroken = join(root, "hermes-is-broken");
const hermesHangs = join(root, "hermes-hangs");
const hermesSlowVersion = join(root, "hermes-version-is-slow");
const fakeLog = join(root, "codex.jsonl");
const releaseFile = join(root, "release-held-turn");
const turnAccountLog = join(root, "turn-accounts.jsonl");
const secondCheckHeld = join(root, "second-account-check-is-held");
const secondCheckResult = join(root, "second-account-check-result");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_GROK_PATH = fakeGrok;
process.env.OPENBOT_PI_PATH = fakePi;
process.env.OPENBOT_HERMES_PATH = fakeHermes;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { discoverTools } = await import("../src/backend/agent/tool-catalog");
const { ProviderAccountStore } = await import("../src/backend/agent/provider-account-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { NO_PROVIDER_CREDENTIALS } = await import("../src/backend/provider-drivers");

const CALL_MARK = "PROFILE-CALL";
const HOLD_MARK = "PROFILE-HOLD";
const KEY_HOME_MARK = "e2e-api-key-account";
const MODEL = "gpt-6-luna";
const OTHER_MODEL = "gpt-6-sol";
const ACCOUNT_MODEL = "gpt-6.1-sol";
const GROK_MODEL = "grok-4.6";
const RUNNING_PROVIDERS: readonly string[] = ["codex", "grok", "pi", "deepseek"];
const MEMBER = { id: "member-remote", name: "Sam" };
const RESETS_AT = Math.floor(Date.now() / 1_000) + 7_200;
const OWN_LIMITS = {
  limitId: "codex",
  primary: { usedPercent: 38, windowDurationMins: 300, resetsAt: RESETS_AT },
  secondary: { usedPercent: 55, windowDurationMins: 10_080, resetsAt: RESETS_AT + 86_400 },
};
const TEAM_LIMITS = { ...OWN_LIMITS, primary: { ...OWN_LIMITS.primary, usedPercent: 91 } };
const EXTRA_MODELS = Array.from({ length: 10 }, (_, index) => `gpt-6-extra-${index + 1}`);
const EFFORT_MODEL = "gpt-6-extra-9";
const PENDING_EFFORT_MODEL = "gpt-6-extra-8";
const ACCOUNT_EFFORT = "xhigh";
const ACCOUNT_EFFORTS = {
  defaultReasoningEffort: "medium",
  supportedReasoningEfforts: ["medium", ACCOUNT_EFFORT].map((reasoningEffort) => ({ reasoningEffort })),
};
const PENDING_EFFORTS = {
  defaultReasoningEffort: "medium",
  supportedReasoningEfforts: [{ reasoningEffort: "medium" }],
  reasoningEffortConfigurable: false,
  reasoningEffortsPending: true,
};
const CATALOG = [
  { model: MODEL, displayName: "GPT-6 Luna" },
  ...EXTRA_MODELS.map((model, index) => ({
    model,
    displayName: `GPT-6 Extra ${index + 1}`,
    ...(model === PENDING_EFFORT_MODEL ? ACCOUNT_EFFORTS : {}),
  })),
  { model: OTHER_MODEL, displayName: "GPT-6 Sol" },
];
const OWN_SIGN_IN_MODEL = "gpt-6-extra-10";
const ACCOUNT_CATALOG = [
  ...CATALOG.filter(({ model }) => model !== OWN_SIGN_IN_MODEL).map((entry) => ({
    ...entry,
    ...(entry.model === EFFORT_MODEL ? ACCOUNT_EFFORTS : {}),
    ...(entry.model === PENDING_EFFORT_MODEL ? PENDING_EFFORTS : {}),
  })),
  { model: ACCOUNT_MODEL, displayName: "GPT-6.1 Sol" },
];
const ENDPOINT = {
  id: "gateway",
  name: "Gateway",
  baseUrl: "http://127.0.0.1:9/v1",
  apiKey: "sk-endpoint-secret-6471",
  models: [{ id: "chat-model", name: "Chat Model" }],
  headers: [],
  harness: "opencode",
} as const;

const FAKE_CODEX = fakeCodexProgram({
  logPath: fakeLog,
  setup: `
const fs = require("node:fs");
const keyMark = process.env.CODEX_HOME + "/${KEY_HOME_MARK}";
if (process.argv.includes("--with-api-key")) {
  fs.writeFileSync(keyMark, "");
  process.exit(0);
}
threads = process.pid * 1000;
const second = process.env.CODEX_HOME.startsWith(${JSON.stringify(accountsRoot)});
const secondAccount = (message) => {
  const result = fs.existsSync(${JSON.stringify(secondCheckResult)}) ? fs.readFileSync(${JSON.stringify(secondCheckResult)}, "utf8") : "";
  if (result === "error") return write({ id: message.id, error: { code: -32603, message: "The account service failed." } });
  if (result === "signed-out") return reply(message, { account: null, requiresOpenaiAuth: true });
  return reply(message, { account: fs.existsSync(keyMark) ? { type: "apiKey" } : { type: "chatgpt", email: "team-b@example.com" } });
};`,
  cases: `
    case "account/read":
      if (second && fs.existsSync(${JSON.stringify(secondCheckHeld)})) {
        const held = setInterval(() => {
          if (fs.existsSync(${JSON.stringify(secondCheckHeld)})) return;
          clearInterval(held);
          secondAccount(message);
        }, 20);
        return;
      }
      if (second) return secondAccount(message);
      return reply(message, { account: fs.existsSync(keyMark) ? { type: "apiKey" } : { type: "chatgpt", email: fs.existsSync(${JSON.stringify(sharedLoginFile)}) ? "team-b@example.com" : "codex@example.com" } });
    case "account/rateLimits/read": return reply(message, { rateLimits: second ? ${JSON.stringify(TEAM_LIMITS)} : ${JSON.stringify(OWN_LIMITS)}, rateLimitsByLimitId: null });
    case "model/list": return reply(message, { data: second ? ${JSON.stringify(ACCOUNT_CATALOG)} : ${JSON.stringify(CATALOG)} });
    case "turn/start": {
      const text = inputText(message);
      const turnId = startTurn(message, "turn-" + process.pid + "-" + ++turns);
      fs.appendFileSync(${JSON.stringify(turnAccountLog)}, JSON.stringify({ text, second }) + "\\n");
      if (text.includes(${JSON.stringify(HOLD_MARK)})) {
        const held = setInterval(() => {
          if (!require("node:fs").existsSync(${JSON.stringify(releaseFile)})) return;
          clearInterval(held);
          finish(params.threadId, turnId);
        }, 20);
        return;
      }
      const match = text.includes(${JSON.stringify(CALL_MARK)}) ? /<<ARGS([\\s\\S]*?)ARGS>>/.exec(text) : null;
      if (!match) return setTimeout(() => finish(params.threadId, turnId), 20);
      const { __tool, __calls = 1, ...args } = JSON.parse(match[1]);
      const call = (left) => {
        callTool(params.threadId, turnId, __tool, args);
        if (left > 1) waiting.get("tool-" + turnId).next = () => call(left - 1);
      };
      return call(__calls);
    }`,
  onMessage: `
    const next = message.method ? undefined : waiting.get(message.id)?.next;
    if (next) {
      next();
      continue;
    }`,
});

interface ChoiceBody {
  provider: string;
  model: string;
  providerAccountId: string;
}

interface UsageToolAccount {
  provider: string;
  providerAccountId: string;
  label?: string;
  yours?: boolean;
  sharesQuotaWith?: string;
  windows?: { window: string; percentLeft: number; resetsAt: string | null }[];
}

interface ProfileToolBody {
  accounts?: UsageToolAccount[];
  notReported?: string[];
  providers?: {
    provider: string;
    models?: { id: string }[];
    omittedModels?: number;
    turnedOffModels?: { models: string[]; omittedModels?: number; reason: string };
    turnedOffInUse?: { models: string[]; reason: string };
    accountsNote?: string;
    accounts?: { id: string; label: string | null; state: string; models?: { id: string }[] }[];
  }[];
  id?: string;
  model?: string;
  name?: string;
  description?: string;
  providerAccountId?: string;
  backupModels?: { automatic: boolean; order: ChoiceBody[] } | null;
  usageLimitReturn?: unknown;
  note?: string;
  unavailableProviders?: { provider: string; state: string }[];
  customProviders?: {
    settings: string;
    endpoints: { id: string; name: string; provider: string; models: string[]; message?: string }[];
  };
  updated?: number;
}

const report: {
  calls: { name: string; turnId: string; success: boolean | null; text: string }[];
  stored?: Pick<AgentSummary, "providerAccountId" | "backupModels">;
  deletedAgent?: { ownProcessStopped: boolean; workspaceRemoved: boolean };
  pool?: { second: string | null; default: string | null; null: string | null };
  poolModels?: {
    statusMarked: boolean;
    agentChoice: { model: string; account: string | null; pin: string | null };
    personChoice: { model: string; account: string | null; pin: string | null };
    pinnedBefore: string | null;
    created: { model: string; account: string | null; pin: string | null };
  };
  accountCheck?: Record<
    "kept" | "leftOut" | "signedOut" | "failed",
    { status: string; ranOn: string | null; account: string | null; pin: string | null }
  >;
  keyAccount?: {
    id: string;
    poolAccount: string;
    choices: { strategy: string; picked: string | null; afterMessage: string | null; backInPool: string | null }[];
  };
  liveVoice?: { saved: string | null; afterRemove: string | null; automatic: string | null };
  checks: { name: string; passed: boolean }[];
  passed: boolean;
  error?: string;
} = { calls: [], checks: [], passed: false };

const toolLogs = () => readJsonLines<ToolLog>(fakeLog);
const firstTaskAccounts = (task: string) =>
  readJsonLines<{ text: string; second: boolean }>(turnAccountLog)
    .filter((turn) => turn.text.includes(task) && !turn.text.includes(CALL_MARK))
    .map((turn) => (turn.second ? "second" : "default"));

const pass = makePass(report.checks);

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
await installFakeAgent(fakeGrok, "grok-settings-hang", {});
await installFakeAgent(fakeHermes, "paused-hermes", {
  FAKE_LOG: hermesLog,
  FAKE_BROKEN: hermesBroken,
  FAKE_HANGS: hermesHangs,
  FAKE_SLOW_VERSION: hermesSlowVersion,
});
const accounts = new ProviderAccountStore(join(userData, "openbot-provider-accounts-v1.json"), accountsRoot);
await runCauseEffect(accounts.load());
const second = await runCauseEffect(accounts.create("codex"));
assert.ok(second, "The second Codex account was not created.");
await runCauseEffect(accounts.rename("codex", second.id, "Team B"));
let turnedOff: ReadonlySet<string> = new Set();
let visibleToMembers = true;
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const createAgents = () =>
  new AgentService({
    store,
    mailbox,
    browser: idleAgentBrowser,
    providerAccounts: accounts,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => !RUNNING_PROVIDERS.includes(provider)),
    credentials: {
      ...NO_PROVIDER_CREDENTIALS,
      apiKey: (provider) => (provider === "deepseek" ? "sk-deepseek-e2e-key" : null),
      customProviders: () => [ENDPOINT],
    },
    hiddenModels: (provider) => (provider === "codex" ? turnedOff : undefined),
    personCanAdminister: (personId) => personId !== MEMBER.id,
    channelRemotePerson: (personId) => personId === MEMBER.id,
    crmAgentVisibleToMembers: () => visibleToMembers,
  });
let agents = createAgents();

const idle = (agentId: string) => isIdle(agents, agentId);

async function callTool(
  name: string,
  agentId: string,
  tool: string,
  args: Partial<ProfileToolArgs> | DynamicRecord = {},
  sender?: typeof MEMBER,
) {
  const receipt = await runCauseEffect(
    agents.sendMessage(
      { agentId, text: `${CALL_MARK} <<ARGS${JSON.stringify({ __tool: tool, ...args })}ARGS>>` },
      sender,
    ),
  );
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, `${name}: no delivery`);
  const turnId = await waitFor(`${name} turn end`, () => {
    const delivery = mailbox.getDelivery(deliveryId)?.delivery;
    const ended =
      delivery?.status === "completed" || delivery?.status === "failed" || delivery?.status === "interrupted";
    if (ended && !delivery.turnId) throw new Error(`${name}: the delivery ended as ${delivery.status} without a turn.`);
    return ended && delivery.turnId;
  });
  const entry = await waitFor(`${name} tool result`, () => toolLogs().find((log) => log.turnId === turnId));
  const text = entry.result?.contentItems.map((item) => item.text).join("\n") ?? "";
  report.calls.push({ name, turnId: entry.turnId, success: entry.result?.success ?? null, text });
  let body: ProfileToolBody | null = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {}
  return { success: entry.result?.success === true, text, body };
}

const storedAgent = (agentId: string) => {
  const agent = store.list().find((candidate) => candidate.id === agentId);
  assert.ok(agent, "The worker agent is missing.");
  return agent;
};

try {
  await runCauseEffect(agents.initialize());
  const create = (name: string) =>
    runCauseEffect(
      agents.createAgent({
        name,
        description: name,
        avatarSeed: name.toLowerCase(),
        avatarHue: null,
        initialMessage: "Hello.",
      }),
    );
  const coordinator = await create("Coordinator");
  const worker = await create("Worker");
  await waitFor("the first chat turns to end", () => idle(coordinator.id) && idle(worker.id));
  await waitFor("the second account to connect", () =>
    agents
      .getStatus()
      .providers?.find((row) => row.id === "codex")
      ?.accounts?.some(
        (account) => account.id === second.id && account.state === "connected" && account.models?.length === 1,
      ),
  );

  const listed = await callTool("list models", coordinator.id, "list_models", { provider: "codex" });
  const listedAccounts = listed.body?.providers?.find((row) => row.provider === "codex")?.accounts ?? [];
  pass("list_models succeeds", listed.success, listed.text);
  pass(
    "list_models lists the provider's own sign-in and the second account with their labels",
    listedAccounts.length === 2 &&
      listedAccounts[0]?.id === "default" &&
      listedAccounts[0]?.label === null &&
      listedAccounts[1]?.id === second.id &&
      listedAccounts[1]?.label === "Team B" &&
      listedAccounts[1]?.state === "connected",
    listed.text,
  );
  const codexModels = (call: { body: ProfileToolBody | null }) =>
    call.body?.providers?.find((row) => row.provider === "codex");
  pass(
    "list_models lists the default model and the first models, and counts the others",
    codexModels(listed)
      ?.models?.map((model) => model.id)
      .join(",") === [MODEL, ...EXTRA_MODELS.slice(0, 7)].join(",") && codexModels(listed)?.omittedModels === 4,
    listed.text,
  );
  pass(
    "list_models lists the model that only the second account serves under that account",
    listedAccounts[1]?.models?.map((model) => model.id).join(",") === ACCOUNT_MODEL &&
      listedAccounts[0]?.models === undefined &&
      codexModels(listed)?.models?.some((model) => model.id === ACCOUNT_MODEL) === false,
    listed.text,
  );
  pass(
    "list_models says that an account row leaves out the provider's own models",
    Boolean(codexModels(listed)?.accountsNote) && !listed.text.includes('"modelsNotRead":true'),
    listed.text,
  );
  pass(
    "list_models has no account email or folder",
    !listed.text.includes("@") &&
      !listed.text.includes("redacted") &&
      !listed.text.includes(accountsRoot) &&
      !listed.text.includes(home),
    listed.text,
  );
  pass(
    "A list_models call for another provider leaves the custom endpoints out",
    listed.body?.customProviders === undefined,
    listed.text,
  );

  const usage = await callTool("read usage", coordinator.id, "read_usage");
  const [ownUsage, teamUsage] = usage.body?.accounts ?? [];
  pass(
    "read_usage gives the percent left and the reset time of each window of the agent's own account",
    usage.success &&
      usage.body?.accounts?.length === 2 &&
      ownUsage?.providerAccountId === "default" &&
      ownUsage.yours === true &&
      JSON.stringify(ownUsage.windows) ===
        JSON.stringify([
          { window: "5 hours", percentLeft: 62, resetsAt: new Date(RESETS_AT * 1_000).toISOString() },
          { window: "weekly", percentLeft: 45, resetsAt: new Date((RESETS_AT + 86_400) * 1_000).toISOString() },
        ]),
    usage.text,
  );
  pass(
    "read_usage gives the second account with its label and its own reading",
    teamUsage?.providerAccountId === second.id &&
      teamUsage.label === "Team B" &&
      teamUsage.yours === undefined &&
      teamUsage.windows?.[0]?.percentLeft === 9,
    usage.text,
  );
  pass(
    "read_usage has no account email or folder",
    !usage.text.includes("@") && !usage.text.includes(accountsRoot) && !usage.text.includes(home),
    usage.text,
  );
  const memberUsage = await callTool("read usage for a member", coordinator.id, "read_usage", {}, MEMBER);
  pass(
    "read_usage for a member leaves out an account that no agent uses",
    memberUsage.success &&
      memberUsage.body?.accounts?.length === 1 &&
      memberUsage.body.accounts[0]?.providerAccountId === "default" &&
      !memberUsage.text.includes("Team B"),
    memberUsage.text,
  );

  const usageCards = async (agentId = coordinator.id) => {
    const snapshot = await runCauseEffect(agents.readConversation(agentId));
    return snapshot.messages.flatMap((message) => {
      const reading = usageReadingEvent(message);
      return reading ? [{ turnId: message.turnId, reading, text: message.text }] : [];
    });
  };
  const cardsBefore = await usageCards();
  pass(
    "each read for a person posts one card with the reading, and no label or money",
    cardsBefore.length === 2 &&
      cardsBefore.every(({ reading }) => reading.limits.some((limit) => limit.primary?.usedPercent === 38)) &&
      cardsBefore.every(({ text }) => !text.includes("Team B") && !text.includes("money")),
    JSON.stringify(cardsBefore),
  );
  pass(
    "a card in a chat that members can see leaves out an account that its agent does not use",
    cardsBefore.every(({ reading }) => reading.limits.every((limit) => limit.accountId !== second.id)),
    JSON.stringify(cardsBefore),
  );
  pass(
    "a card says that it leaves accounts out only when the person who asked can read more accounts",
    cardsBefore[0]?.reading.accountsLeftOut === true && cardsBefore[1]?.reading.accountsLeftOut === undefined,
    JSON.stringify(cardsBefore),
  );
  await callTool("read usage twice in one turn", coordinator.id, "read_usage", { __calls: 2 });
  const cardsAfterTwoReads = await usageCards();
  pass("two reads in one turn keep one card", cardsAfterTwoReads.length === 3, JSON.stringify(cardsAfterTwoReads));
  const routineUsage = async () => {
    const seen = toolLogs().length;
    const routine = agents.createRoutine({
      agentId: worker.id,
      name: "Read usage",
      instruction: `${CALL_MARK} <<ARGS${JSON.stringify({ __tool: "read_usage" })}ARGS>>`,
      active: true,
      timezone: "UTC",
      schedule: { kind: "daily", time: "03:00" },
    });
    await runCauseEffect(agents.testRoutine({ agentId: worker.id, routineId: routine.id }));
    const entry = await waitFor("the routine's read_usage result", () => toolLogs()[seen]);
    await waitFor("the routine turn to end", () => idle(worker.id));
    return entry.result?.contentItems.map((item) => item.text).join("\n") ?? "";
  };
  const sharedRoutine = await routineUsage();
  pass(
    "a routine of an agent that members can see gets no label and no account that those agents do not use",
    sharedRoutine.includes('"percentLeft":62') &&
      !sharedRoutine.includes("Team B") &&
      !sharedRoutine.includes(second.id),
    sharedRoutine,
  );
  visibleToMembers = false;
  const privateRoutine = await routineUsage();
  pass("a routine on a host with no members reads every account", privateRoutine.includes("Team B"), privateRoutine);
  const routineCards = await usageCards(worker.id);
  pass("a routine posts no card", routineCards.length === 0, JSON.stringify(routineCards));
  const privateUsage = await callTool("read usage in a private chat", coordinator.id, "read_usage");
  const privateCard = (await usageCards()).at(-1);
  pass(
    "a card in a chat that no member can see has every account, and the agent does not list them again",
    privateCard?.reading.limits.some((limit) => limit.accountId === second.id && limit.primary?.usedPercent === 91) ===
      true &&
      privateCard?.reading.accountsLeftOut === undefined &&
      privateUsage.text.includes("on a card") &&
      !usage.text.includes("on a card"),
    JSON.stringify(privateCard),
  );

  const ownRow = () =>
    agents
      .getStatus()
      .providers?.find((provider) => provider.id === "codex")
      ?.accounts?.find((account) => account.id === "default");
  await writeFile(sharedLoginFile, "");
  await runCauseEffect(agents.restartProvider("codex"));
  await waitFor("the first account to share the login", () => ownRow()?.message);
  const sharedUsage = await callTool("read usage of one login in two accounts", coordinator.id, "read_usage");
  pass(
    "read_usage says that the second account shares the quota of the first one, and shows no email",
    sharedUsage.body?.accounts?.length === 2 &&
      sharedUsage.body.accounts[0]?.sharesQuotaWith === undefined &&
      sharedUsage.body.accounts[1]?.providerAccountId === second.id &&
      sharedUsage.body.accounts[1]?.sharesQuotaWith === "default" &&
      !sharedUsage.text.includes("@"),
    sharedUsage.text,
  );
  const usageRowsOf = (reading: AccountUsage, age: UsageReadingAge = { kind: "live", nowMs: Date.now() }) =>
    joinSharedLoginRows(planLimitRows(reading), age, (provider) =>
      sharedLoginAccountId(agents.getStatus().providers?.find((status) => status.id === provider)?.accounts),
    ).filter((row) => row.provider === "codex");
  const sharedReading = (await usageCards()).at(-1)?.reading ?? { limits: [] };
  const sharedRows = usageRowsOf(sharedReading);
  pass(
    "the usage views show one row for one login in two accounts, with the lowest reading",
    sharedRows.length === 1 &&
      sharedRows[0]?.accountId === null &&
      sharedRows[0].joinedAccountId === second.id &&
      sharedRows[0].remainingPercent === 9,
    JSON.stringify(sharedRows),
  );
  const otherReset = {
    limits: sharedReading.limits.map((limit) =>
      limit.accountId === second.id && limit.secondary
        ? { ...limit, secondary: { ...limit.secondary, resetsAt: RESETS_AT + 3 * 86_400 } }
        : limit,
    ),
  };
  pass(
    "two rows stay when their reset times show two different allowances",
    usageRowsOf(otherReset).length === 2,
    JSON.stringify(usageRowsOf(otherReset)),
  );
  const unread = {
    limits: sharedReading.limits.map((limit) =>
      limit.id === "codex" && limit.accountId === undefined
        ? { ...limit, primary: null, secondary: null, readFailed: true as const }
        : limit,
    ),
  };
  pass(
    "one row shows the reading of the added account when the first account has none",
    usageRowsOf(unread).length === 1 && usageRowsOf(unread)[0]?.remainingPercent === 9,
    JSON.stringify(usageRowsOf(unread)),
  );
  const readingAfterReset = (usedPercent: number) => ({
    limits: sharedReading.limits.map((limit) =>
      limit.id === "codex" && limit.accountId === undefined && limit.primary
        ? { ...limit, primary: { ...limit.primary, usedPercent, resetsAt: RESETS_AT + 18_000 } }
        : limit,
    ),
  });
  const minuteAfterReset: UsageReadingAge = { kind: "live", nowMs: (RESETS_AT + 60) * 1_000 };
  pass(
    "after a reset one row shows the new reading, not the old one of the other account",
    [0, 3].every((usedPercent) => {
      const rows = usageRowsOf(readingAfterReset(usedPercent), minuteAfterReset);
      return rows.length === 1 && rows[0]?.windows[0]?.remainingPercent === 100 - usedPercent;
    }),
    JSON.stringify(usageRowsOf(readingAfterReset(3), minuteAfterReset)),
  );
  pass(
    "a saved card joins equal readings, and keeps two rows for readings that do not match",
    usageRowsOf(sharedReading, { kind: "saved" }).length === 1 &&
      [unread, otherReset, readingAfterReset(0)].every(
        (reading) => usageRowsOf(reading, { kind: "saved" }).length === 2,
      ),
    JSON.stringify(usageRowsOf(unread, { kind: "saved" })),
  );
  const sharedMemberUsage = await callTool(
    "read usage of one login for a member",
    coordinator.id,
    "read_usage",
    {},
    MEMBER,
  );
  pass(
    "read_usage for a member does not name an account that the member does not see",
    sharedMemberUsage.body?.accounts?.length === 1 && !sharedMemberUsage.text.includes("sharesQuotaWith"),
    sharedMemberUsage.text,
  );
  await rm(sharedLoginFile);
  await runCauseEffect(agents.restartProvider("codex"));
  await waitFor("the first account to have its own login", () => ownRow()?.email === "codex@example.com");
  const separateUsage = await callTool("read usage of two logins", coordinator.id, "read_usage");
  pass(
    "read_usage has no shared quota after the first account has a different login",
    usage.text.includes(second.id) &&
      !usage.text.includes("sharesQuotaWith") &&
      separateUsage.body?.accounts?.length === 2 &&
      !separateUsage.text.includes("sharesQuotaWith"),
    separateUsage.text,
  );
  const separateRows = usageRowsOf((await usageCards()).at(-1)?.reading ?? { limits: [] });
  pass(
    "the usage views show two rows again after the first account has a different login",
    separateRows.length === 2 && separateRows.every((row) => row.joinedAccountId === undefined),
    JSON.stringify(separateRows),
  );

  const turnedOffReason =
    "These models are turned off, so the model picker does not show them. An admin turns them on in Server settings > Providers > ChatGPT > Models.";
  const turnedOffOrder = [...EXTRA_MODELS, OTHER_MODEL];
  for (const count of [8, 9, 11]) {
    turnedOff = new Set(turnedOffOrder.slice(0, count));
    const call = await callTool(`list models with ${count} turned off`, coordinator.id, "list_models", {
      provider: "codex",
    });
    const off = codexModels(call)?.turnedOffModels;
    const omitted = count - 8;
    pass(
      `list_models with ${count} models turned off names 8 and explains the count of the others`,
      off?.models.join(",") === turnedOffOrder.slice(0, 8).join(",") &&
        off.omittedModels === (omitted > 0 ? omitted : undefined) &&
        off.reason ===
          (omitted > 0
            ? `${turnedOffReason} The omittedModels in turnedOffModels (${omitted}) counts other models that are turned off too. A list_models query with part of a model's id or name finds them.`
            : turnedOffReason) &&
        codexModels(call)?.omittedModels === undefined,
      call.text,
    );
  }
  const searchedOff = await callTool("search turned-off models", coordinator.id, "list_models", {
    provider: "codex",
    query: "extra 9",
  });
  pass(
    "A list_models query names a turned-off model that the short list leaves out",
    codexModels(searchedOff)?.models?.length === 0 &&
      codexModels(searchedOff)?.turnedOffModels?.models.join(",") === "gpt-6-extra-9" &&
      codexModels(searchedOff)?.turnedOffModels?.reason === turnedOffReason,
    searchedOff.text,
  );
  turnedOff = new Set();

  const listedAll = await callTool("list all models", coordinator.id, "list_models");
  const endpointRow = listedAll.body?.customProviders?.endpoints[0];
  pass(
    "list_models names the saved custom endpoint and where the user changes it",
    listedAll.body?.customProviders?.settings === "Server settings > Providers > Custom provider" &&
      listedAll.body.customProviders.endpoints.length === 1 &&
      endpointRow?.id === ENDPOINT.id &&
      endpointRow.name === ENDPOINT.name &&
      endpointRow.provider === "opencode" &&
      endpointRow.models.length === 0 &&
      endpointRow.message?.startsWith("OpenCode runs this endpoint and cannot run now.") === true,
    listedAll.text,
  );
  pass(
    "list_models has no base URL or key of a custom endpoint",
    !listedAll.text.includes(ENDPOINT.baseUrl) && !listedAll.text.includes(ENDPOINT.apiKey),
    listedAll.text,
  );

  const providerState = (id: string) => agents.getStatus().providers?.find((row) => row.id === id)?.state;
  const beforeInstall = await callTool("list DeepSeek before Pi is installed", coordinator.id, "list_models", {
    provider: "deepseek",
  });
  pass(
    "list_models says that DeepSeek is not installed while the Pi CLI is missing",
    beforeInstall.body?.unavailableProviders?.[0]?.state === "not-installed" && providerState("pi") === "not-installed",
    beforeInstall.text,
  );
  await installFakeAgent(fakePi, "pi-models", { FAKE_LIST_MS: "300" });
  const afterInstall = await callTool("list DeepSeek after Pi is installed", coordinator.id, "list_models", {
    provider: "deepseek",
  });
  pass(
    "list_models finds a CLI that was installed while OpenBot runs, and waits for its models",
    afterInstall.body?.providers?.[0]?.models?.[0]?.id === "deepseek-flash" && providerState("pi") === "not-installed",
    afterInstall.text,
  );
  const piBackup = await callTool("back up to Pi without a list", coordinator.id, "update_profile", {
    agentId: worker.id,
    backupModels: { automatic: true, order: [{ provider: "pi", model: "local/small" }] },
  });
  pass(
    "update_profile finds the CLI of a backup model that was installed while OpenBot runs",
    piBackup.success &&
      storedAgent(worker.id).backupModels?.order[0]?.provider === "pi" &&
      providerState("pi") === "available",
    piBackup.text,
  );

  const hermesStarts = () => readJsonLines<{ event: string }>(hermesLog).length;
  const hermesRow = () => agents.getStatus().providers?.find((row) => row.id === "hermes");
  const paused = sourceText("error.provider.startPaused", { provider: "Hermes" });
  const pauseHermes = async () => {
    await writeFile(hermesBroken, "");
    await runCauseEffect(agents.setProviderOn("hermes", true));
    await waitFor("the first Hermes start to fail", () => hermesRow()?.state === "error");
    for (let check = 0; check < 2; check += 1) await runCauseEffect(agents.refreshProviders({ automatic: true }));
    assert.equal(hermesRow()?.message, paused);
  };
  const listHermes = (name: string) => callTool(name, coordinator.id, "list_models", { provider: "hermes" });
  const alerts: string[] = [];
  const noteAlert = (event: AgentEvent) => {
    if (event.type === "error") alerts.push(event.code);
  };
  await pauseHermes();
  await rm(hermesBroken);
  const recovered = await listHermes("list Hermes after it works again");
  pass(
    "list_models starts a provider that OpenBot paused after failed starts, and waits for its models",
    recovered.body?.providers?.[0]?.models?.[0]?.id === "custom:scripted" && hermesRow()?.state === "available",
    recovered.text,
  );
  await runCauseEffect(agents.setProviderOn("hermes", false));
  await pauseHermes();
  const startsBefore = hermesStarts();
  agents.on("event", noteAlert);
  const stillBroken = await listHermes("list Hermes while it does not start");
  const askedAgain = await listHermes("list Hermes again at once");
  agents.off("event", noteAlert);
  pass(
    "list_models tries a paused provider that stays broken one time, with no alert and no new try at once",
    hermesStarts() === startsBefore + 1 &&
      alerts.length === 0 &&
      [stillBroken, askedAgain].every(({ body }) => body?.unavailableProviders?.[0]?.state === "error") &&
      hermesRow()?.message === paused,
    JSON.stringify({ starts: hermesStarts() - startsBefore, alerts, answer: askedAgain.text }),
  );
  const askWhileHermesHangs = async (name: string) => {
    await pauseHermes();
    await rm(hermesBroken);
    await writeFile(hermesHangs, "");
    const starts = hermesStarts();
    const answer = listHermes(name);
    await waitFor("the hanging Hermes start", () => hermesStarts() > starts);
    await rm(hermesHangs);
    return { answer };
  };
  await runCauseEffect(agents.setProviderOn("hermes", false));
  const turnedOffWhileAsked = await askWhileHermesHangs("list Hermes while it hangs and is turned off");
  await runCauseEffect(agents.setProviderOn("hermes", false));
  await turnedOffWhileAsked.answer;
  pass("The user can turn a provider off while an agent's start of it hangs", hermesRow()?.off === true);
  await pauseHermes();
  await writeFile(hermesSlowVersion, "");
  const startsBeforeVersion = hermesStarts();
  const slowVersion = listHermes("list Hermes while its version is slow and it is turned off");
  await waitFor("the slow version read", () => hermesRow()?.state === "checking");
  await runCauseEffect(agents.setProviderOn("hermes", false));
  await slowVersion;
  await rm(hermesSlowVersion);
  pass(
    "The user can turn a provider off while an agent's start of it reads the version",
    hermesRow()?.off === true && hermesStarts() === startsBeforeVersion,
    JSON.stringify({ row: hermesRow(), starts: hermesStarts() - startsBeforeVersion }),
  );
  const refreshedWhileAsked = await askWhileHermesHangs("list Hermes while it hangs and is refreshed");
  await runCauseEffect(agents.refreshProviders({ automatic: false }));
  const refreshedRow = hermesRow();
  await refreshedWhileAsked.answer;
  pass(
    "A refresh by the user finds a repaired provider while an agent's start of it hangs",
    refreshedRow?.state === "available",
    JSON.stringify(refreshedRow),
  );
  await runCauseEffect(agents.setProviderOn("hermes", false));

  for (const query of ["change model", "change my model", "switch model", "use another model", "switch provider"]) {
    const { tools } = discoverTools(
      {
        threadId: "search",
        turnId: "search",
        callId: "search",
        namespace: "openbot",
        tool: "tool_search",
        arguments: { query },
      },
      "claude",
    );
    pass(
      `A tool search for "${query}" leads to update_profile`,
      tools.some(({ name, description }) => `${name} ${description}`.includes("update_profile")),
      JSON.stringify(tools),
    );
  }

  for (const [setting, changesItself] of [
    ["change agent model", true],
    ["dark mode", false],
  ] as const) {
    const found = await callTool(`search the settings for ${setting}`, coordinator.id, "show_setting", { setting });
    pass(
      `A settings search for "${setting}" ${changesItself ? "says" : "does not say"} that the agent can change its model`,
      found.success && found.text.includes("update_profile") === changesItself,
      found.text,
    );
  }

  const mover = await create("Mover");
  await waitFor("the mover's first turn to end", () => idle(mover.id));
  const { threadId: moverThread, workspacePath: moverWorkspace } = storedAgent(mover.id);
  const movedItself = await callTool("change the own provider in the chat", mover.id, "update_profile", {
    agentId: mover.id,
    provider: "grok",
    model: GROK_MODEL,
  });
  pass("An agent can change its own provider and model from its chat", movedItself.success, movedItself.text);
  await waitFor("the mover to use Grok", () => {
    const agent = storedAgent(mover.id);
    return agent.provider === "grok" && agent.model === GROK_MODEL && !agent.pendingRuntime;
  });
  const movedAgent = storedAgent(mover.id);
  pass(
    "An agent that changed its own provider keeps its chat and workspace",
    movedAgent.threadId === moverThread && movedAgent.workspacePath === moverWorkspace,
    JSON.stringify({ threadId: movedAgent.threadId, workspacePath: movedAgent.workspacePath }),
  );

  const updated = await callTool("set account and backups", coordinator.id, "update_profile", {
    agentId: worker.id,
    providerAccountId: second.id,
    backupModels: {
      automatic: true,
      order: [
        { provider: "codex", model: MODEL, providerAccountId: "default" },
        { provider: "codex", model: MODEL },
        { provider: "codex", model: OTHER_MODEL, providerAccountId: second.id },
        { provider: "codex", model: MODEL, providerAccountId: second.id },
      ],
    },
  });
  pass("update_profile succeeds", updated.success, updated.text);
  const afterUpdate = storedAgent(worker.id);
  report.stored = {
    ...(afterUpdate.providerAccountId === undefined ? {} : { providerAccountId: afterUpdate.providerAccountId }),
    ...(afterUpdate.backupModels === undefined ? {} : { backupModels: afterUpdate.backupModels }),
  };
  pass("The store has the new account", afterUpdate.providerAccountId === second.id);
  pass(
    "The store has the backup models as the settings page writes them",
    JSON.stringify(afterUpdate.backupModels) ===
      JSON.stringify({
        automatic: true,
        order: [
          { provider: "codex", model: MODEL },
          { provider: "codex", model: OTHER_MODEL, providerAccountId: second.id },
        ],
      }),
    JSON.stringify(afterUpdate.backupModels),
  );
  pass("The update_profile result has the account", updated.body?.providerAccountId === second.id, updated.text);
  pass(
    "update_profile says that it did not save the agent's own model as a backup",
    updated.body?.note ===
      `codex ${MODEL} (account ${second.id}) is not saved in backupModels: it is this agent's own model. A model cannot be its own backup.`,
    updated.text,
  );

  const listedInUse = await callTool("list models in use", coordinator.id, "list_models", { provider: "codex" });
  pass(
    "list_models lists a model that an agent uses as a backup model",
    codexModels(listedInUse)?.models?.some((model) => model.id === OTHER_MODEL) === true &&
      codexModels(listedInUse)?.omittedModels === 4 &&
      codexModels(listedInUse)?.turnedOffInUse === undefined,
    listedInUse.text,
  );
  turnedOff = new Set([OTHER_MODEL, "gpt-6-extra-9"]);
  for (const query of [undefined, "gpt-6"]) {
    const call = await callTool("list a turned-off model in use", coordinator.id, "list_models", {
      provider: "codex",
      ...(query ? { query } : {}),
    });
    const row = codexModels(call);
    pass(
      `list_models ${query ? "with a query " : ""}says that a model in use is turned off and where an admin turns it on`,
      row?.models?.some((model) => model.id === OTHER_MODEL) === true &&
        row.turnedOffInUse?.models.join(",") === OTHER_MODEL &&
        row.turnedOffInUse.reason.includes("Server settings > Providers > ChatGPT > Models.") &&
        row.turnedOffModels?.models.join(",") === "gpt-6-extra-9",
      call.text,
    );
  }
  turnedOff = new Set();
  const searched = await callTool("search models", coordinator.id, "list_models", { query: "extra 9" });
  pass(
    "A list_models query searches all models",
    codexModels(searched)
      ?.models?.map((model) => model.id)
      .join(",") === "gpt-6-extra-9" && codexModels(searched)?.omittedModels === undefined,
    searched.text,
  );
  const created = await callTool("create with an omitted model", coordinator.id, "create_agent", {
    name: "Helper",
    description: "Helper",
    initialMessage: "Hello.",
    provider: "codex",
    model: "gpt-6-extra-9",
  });
  pass(
    "create_agent accepts a model that the short list leaves out",
    created.success && created.body?.model === "gpt-6-extra-9",
    created.text,
  );

  const read = await callTool("read worker", coordinator.id, "read_agent", { agentId: worker.id });
  pass(
    "read_agent returns the account and the backup models",
    read.body?.providerAccountId === second.id &&
      read.body.backupModels?.automatic === true &&
      read.body.backupModels.order.map((choice) => choice.providerAccountId).join(",") === `default,${second.id}` &&
      read.body.usageLimitReturn === null,
    read.text,
  );

  registerSecretValue(PROFILE_SECRET);
  const words = "- tokens.md: color, type, spacing\nMail nora@example.com";
  const described = await callTool("set description", coordinator.id, "update_profile", {
    agentId: worker.id,
    description: `${words}\n${PROFILE_SECRET}`,
  });
  const readWords = await callTool("read description", coordinator.id, "read_agent", { agentId: worker.id });
  pass(
    "read_agent keeps the words of a description and masks a saved secret",
    described.success && readWords.body?.description === `${words}\n[redacted]` && readWords.body.id === worker.id,
    readWords.text,
  );
  const maskSaved = await callTool("save the mask", coordinator.id, "update_profile", {
    agentId: worker.id,
    name: "Renamed",
    description: `${readWords.body?.description} More.`,
  });
  pass(
    "update_profile refuses a mask that would replace the secret, and changes nothing",
    !maskSaved.success &&
      maskSaved.text.includes("would save [redacted] over it") &&
      storedAgent(worker.id).description === `${words}\n${PROFILE_SECRET}` &&
      storedAgent(worker.id).name === "Worker",
    maskSaved.text,
  );
  const wordsSaved = await callTool("save the words", coordinator.id, "update_profile", {
    agentId: worker.id,
    description: words,
  });
  pass(
    "update_profile saves the words that read_agent returned",
    wordsSaved.success && storedAgent(worker.id).description === words,
    wordsSaved.text,
  );
  await callTool("restore description", coordinator.id, "update_profile", {
    agentId: worker.id,
    description: "Worker",
  });

  const unknownAccount = await callTool("unknown account", coordinator.id, "update_profile", {
    agentId: worker.id,
    name: "Renamed",
    providerAccountId: "a0123456789abcdef",
  });
  const unknownBackupAccount = await callTool("unknown backup account", coordinator.id, "update_profile", {
    agentId: worker.id,
    name: "Renamed",
    backupModels: {
      automatic: false,
      order: [{ provider: "codex", model: MODEL, providerAccountId: "a0123456789abcdef" }],
    },
  });
  const unknownBackupModel = await callTool("unknown backup model", coordinator.id, "update_profile", {
    agentId: worker.id,
    name: "Renamed",
    backupModels: { automatic: false, order: [{ provider: "codex", model: "gpt-0" }] },
  });
  const badId = await callTool("bad account id", coordinator.id, "update_profile", {
    agentId: worker.id,
    providerAccountId: "../other",
  });
  const refused = (call: { success: boolean; text: string }, reason: string) =>
    !call.success && call.text.includes(reason);
  pass(
    "Unknown accounts, models and ids are tool failures that name the reason",
    refused(unknownAccount, "account is not on this computer") &&
      refused(unknownBackupAccount, "account is not on this computer") &&
      refused(unknownBackupModel, `Available models: ${[MODEL, ...EXTRA_MODELS.slice(0, 7), "…"].join(", ")}.`) &&
      refused(badId, "Use an account id from list_models"),
    [unknownAccount, unknownBackupAccount, unknownBackupModel, badId].map((call) => call.text).join("\n"),
  );
  const extraBackupField = await callTool("extra backupModels field", coordinator.id, "update_profile", {
    agentId: worker.id,
    name: "Renamed",
    backupModels: { models: [{ provider: "codex", model: MODEL }], automatic: true, order: [] },
  });
  const extraEntryField = await callTool("extra backup entry field", coordinator.id, "update_profile", {
    agentId: worker.id,
    backupModels: { automatic: true, order: [{ provider: "codex", model: MODEL, effortLevel: "high" }] },
  });
  const extraToolField = await callTool("extra update_profile field", coordinator.id, "update_profile", {
    agentId: worker.id,
    fallbackModels: [MODEL],
  });
  const tokenField = `ghp_${"a1".repeat(18)}`;
  const secretToolField = await callTool("secret-shaped update_profile field", coordinator.id, "update_profile", {
    agentId: worker.id,
    fallbackModels: [MODEL],
    [tokenField]: true,
  });
  const entryFields = "Each backupModels.order entry takes only: provider, model, providerAccountId, reasoningEffort.";
  pass(
    "A field that update_profile does not take is refused with the fields that its object takes and the refused field name, not its value",
    refused(
      extraBackupField,
      `Remove unsupported profile fields. backupModels takes only: automatic, order, switchAtPercentLeft. ${entryFields}`,
    ) &&
      refused(extraEntryField, `Remove unsupported profile fields. ${entryFields}`) &&
      refused(extraToolField, "Remove unsupported profile fields. update_profile takes only: agentId, name,") &&
      refused(extraBackupField, "Refused fields: models.") &&
      refused(extraEntryField, "Refused fields: effortLevel.") &&
      refused(extraToolField, "Refused fields: fallbackModels.") &&
      [extraBackupField, extraEntryField, extraToolField].every((call) => !call.text.includes(MODEL)),
    [extraBackupField, extraEntryField, extraToolField].map((call) => call.text).join("\n"),
  );
  pass(
    "A refused field name that looks like a secret is only counted",
    refused(secretToolField, "Refused fields: fallbackModels and 1 more.") && !secretToolField.text.includes("ghp_"),
    secretToolField.text,
  );
  const hueChoices =
    "avatarHue: Invalid avatar hue. Use the nearest of 0 red, 30 orange, 55 yellow, 100 lime, 150 green, 185 cyan, 215 blue, 245 indigo, 280 violet, 320 magenta, or null for automatic. Correct the arguments and retry.";
  const agentsBeforeHues = JSON.stringify(store.list().map(({ id, name, avatarHue }) => ({ id, name, avatarHue })));
  const painter = { name: "Painter", description: "Painter", initialMessage: "Hello." };
  const refusedHues = [];
  for (const avatarHue of [120, 210]) {
    refusedHues.push(
      await callTool(`create with hue ${avatarHue}`, coordinator.id, "create_agent", { ...painter, avatarHue }),
      await callTool(`update with hue ${avatarHue}`, coordinator.id, "update_profile", {
        agentId: worker.id,
        name: "Renamed",
        avatarHue,
      }),
    );
  }
  pass(
    "create_agent and update_profile refuse a color that is not in the list, and name the accepted colors",
    refusedHues.every((call) => refused(call, hueChoices)),
    refusedHues.map((call) => call.text).join("\n"),
  );
  pass(
    "A refused color creates no agent and changes no agent",
    JSON.stringify(store.list().map(({ id, name, avatarHue }) => ({ id, name, avatarHue }))) === agentsBeforeHues,
  );
  const painted = await callTool("create with a listed hue", coordinator.id, "create_agent", {
    ...painter,
    avatarHue: 215,
  });
  const unpainted = await callTool("create with the automatic hue", coordinator.id, "create_agent", {
    ...painter,
    name: "Automatic",
    avatarHue: null,
  });
  const hueOf = (name: string) => store.list().find((agent) => agent.name === name)?.avatarHue;
  pass(
    "create_agent accepts a listed color and null",
    painted.success && unpainted.success && hueOf("Painter") === 215 && hueOf("Automatic") === null,
    `${painted.text}\n${unpainted.text}`,
  );
  const afterFailures = storedAgent(worker.id);
  pass(
    "A refused request changes nothing, the name in the same call included",
    afterFailures.name === "Worker" &&
      afterFailures.providerAccountId === second.id &&
      JSON.stringify(afterFailures.backupModels) === JSON.stringify(afterUpdate.backupModels),
  );

  const switchPercents: (number | undefined)[] = [];
  for (const switchAtPercentLeft of [10, undefined, 0]) {
    const saved = await callTool("set switch percentage", coordinator.id, "update_profile", {
      agentId: worker.id,
      backupModels: {
        automatic: true,
        order: [{ provider: "codex", model: MODEL }],
        ...(switchAtPercentLeft === undefined ? {} : { switchAtPercentLeft }),
      },
    });
    pass("update_profile saves the switch percentage", saved.success, saved.text);
    switchPercents.push(storedAgent(worker.id).backupModels?.switchAtPercentLeft);
  }
  pass(
    "update_profile sets the switch percentage, keeps it when it is omitted, and 0 removes it",
    JSON.stringify(switchPercents) === JSON.stringify([10, 10, undefined]),
    JSON.stringify(switchPercents),
  );

  const reset = await callTool("reset", coordinator.id, "update_profile", {
    agentId: worker.id,
    providerAccountId: null,
    backupModels: { automatic: false, order: [] },
  });
  const afterReset = storedAgent(worker.id);
  pass(
    "The reset clears the account and the backup models",
    reset.success &&
      afterReset.providerAccountId === undefined &&
      afterReset.backupModels === undefined &&
      reset.body?.providerAccountId === "default" &&
      reset.body.backupModels === null &&
      reset.body.note === undefined,
    reset.text,
  );

  const confined = await create("Confined");
  await waitFor("the first turn of the Workspace only agent", () => idle(confined.id));
  await waitFor("the Grok models", () => agents.agentModels(confined).some((model) => model.id === GROK_MODEL));
  const grokBackup = { provider: "grok", model: GROK_MODEL } as const;
  const codexBackup = { provider: "codex", model: OTHER_MODEL } as const;
  const saveBackups = (name: string, order: { provider: "codex" | "grok"; model: string }[]) =>
    callTool(name, coordinator.id, "update_profile", {
      agentId: confined.id,
      backupModels: { automatic: true, order },
    });
  const skippedNote =
    process.platform === "darwin"
      ? undefined
      : `This agent has Workspace only. On this computer, these backup models do not work with Workspace only, so OpenBot skips them: grok ${GROK_MODEL} (account default). Tell the user. To use them, the user must change Permissions to Full access in the agent settings; an agent cannot do that.`;
  const noneWorksNote =
    skippedNote && `${skippedNote} To keep Workspace only, add a backup model from Claude or ChatGPT.`;
  const ownNote = `codex ${MODEL} (account default) is not saved in backupModels: it is this agent's own model. A model cannot be its own backup.`;
  const fullAccess = await saveBackups("Grok backup with Full access", [grokBackup, codexBackup]);
  pass(
    "update_profile gives no note for a Grok backup of an agent with Full access",
    fullAccess.success && fullAccess.body?.note === undefined,
    fullAccess.text,
  );
  const narrowed = await callTool("set Workspace only", coordinator.id, "update_profile", {
    agentId: confined.id,
    access: "workspace",
  });
  pass(
    "update_profile names the saved backups that OpenBot skips when it sets Workspace only",
    narrowed.success && narrowed.body?.note === skippedNote,
    narrowed.text,
  );
  const skippedSave = await saveBackups("Grok backup with Workspace only", [grokBackup, codexBackup]);
  pass(
    "update_profile saves a Grok backup of a Workspace only agent and says that OpenBot skips it",
    skippedSave.success &&
      skippedSave.body?.note === skippedNote &&
      storedAgent(confined.id)
        .backupModels?.order.map((choice) => choice.provider)
        .join(",") === "grok,codex",
    skippedSave.text,
  );
  const bothNotes = await saveBackups("own model and Grok backup", [{ provider: "codex", model: MODEL }, grokBackup]);
  pass(
    "update_profile keeps the note about the agent's own model beside the note about skipped backups",
    bothNotes.success && bothNotes.body?.note === [ownNote, noneWorksNote].filter(Boolean).join(" "),
    bothNotes.text,
  );
  const usable = await saveBackups("usable backup with Workspace only", [codexBackup]);
  pass(
    "update_profile gives no note when each backup works with Workspace only",
    usable.success && usable.body?.note === undefined,
    usable.text,
  );

  const byEmail = await callTool("account by email", coordinator.id, "update_profile", {
    agentId: worker.id,
    providerAccountEmail: "  Team-B@Example.com ",
  });
  pass(
    "update_profile finds the account by the email that the user names, and does not show the email",
    byEmail.success &&
      storedAgent(worker.id).providerAccountId === second.id &&
      byEmail.body?.providerAccountId === second.id &&
      !byEmail.text.includes("@"),
    byEmail.text,
  );
  const unknownEmail = await callTool("unknown account email", coordinator.id, "update_profile", {
    agentId: worker.id,
    name: "Renamed",
    providerAccountEmail: "nobody@example.com",
  });
  const emailAndId = await callTool("account email and id", coordinator.id, "update_profile", {
    agentId: worker.id,
    name: "Renamed",
    providerAccountId: null,
    providerAccountEmail: "codex@example.com",
  });
  const afterEmailFailures = storedAgent(worker.id);
  pass(
    "An unknown account email, or an email with an id, is a tool failure that changes nothing and shows no saved email",
    refused(unknownEmail, "No account of this provider has this email.") &&
      refused(emailAndId, "Use providerAccountId or providerAccountEmail, not both.") &&
      !unknownEmail.text.includes("team-b@") &&
      !unknownEmail.text.includes("codex@") &&
      afterEmailFailures.name === "Worker" &&
      afterEmailFailures.providerAccountId === second.id,
    [unknownEmail, emailAndId].map((call) => call.text).join("\n"),
  );
  const backToOwnSignIn = await callTool("own sign-in again", coordinator.id, "update_profile", {
    agentId: worker.id,
    providerAccountId: null,
  });
  pass(
    "The agent goes back to the own sign-in",
    backToOwnSignIn.success && storedAgent(worker.id).providerAccountId === undefined,
    backToOwnSignIn.text,
  );

  const ownSignIn = await callTool("account model on the own sign-in", coordinator.id, "update_profile", {
    agentId: worker.id,
    model: ACCOUNT_MODEL,
  });
  const ownSignInBackup = await callTool("account model backup on the own sign-in", coordinator.id, "update_profile", {
    agentId: worker.id,
    backupModels: { automatic: false, order: [{ provider: "codex", model: ACCOUNT_MODEL }] },
  });
  pass(
    "A model that only the second account serves is refused on the own sign-in",
    refused(ownSignIn, "Available models") &&
      refused(ownSignInBackup, "Available models") &&
      storedAgent(worker.id).model === MODEL &&
      storedAgent(worker.id).backupModels === undefined,
    [ownSignIn, ownSignInBackup].map((call) => call.text).join("\n"),
  );
  const accountModel = await callTool("account model with its account", coordinator.id, "update_profile", {
    agentId: worker.id,
    providerAccountId: second.id,
    model: ACCOUNT_MODEL,
    backupModels: {
      automatic: false,
      order: [
        { provider: "codex", model: ACCOUNT_MODEL, providerAccountId: second.id },
        { provider: "codex", model: MODEL },
      ],
    },
  });
  const afterAccountModel = storedAgent(worker.id);
  pass(
    "update_profile sets a model that only the agent's account serves",
    accountModel.success &&
      accountModel.body?.model === ACCOUNT_MODEL &&
      afterAccountModel.model === ACCOUNT_MODEL &&
      afterAccountModel.providerAccountId === second.id &&
      JSON.stringify(afterAccountModel.backupModels) ===
        JSON.stringify({ automatic: false, order: [{ provider: "codex", model: MODEL }] }) &&
      accountModel.body.note?.startsWith(`codex ${ACCOUNT_MODEL} (account ${second.id}) is not saved`) === true,
    `${accountModel.text}\n${JSON.stringify(afterAccountModel.backupModels)}`,
  );
  const usageLimitReturn = {
    provider: "codex" as const,
    model: OTHER_MODEL,
    providerAccountId: second.id,
    reasoningEffort: afterAccountModel.reasoningEffort,
  };
  await runCauseEffect(store.updateAgent({ agentId: worker.id, usageLimitReturn }));
  const returnBackup = await callTool("return model as a backup", coordinator.id, "update_profile", {
    agentId: worker.id,
    backupModels: {
      automatic: false,
      order: [
        { provider: "codex", model: OTHER_MODEL, providerAccountId: second.id },
        { provider: "codex", model: MODEL },
      ],
    },
  });
  const afterReturnBackup = storedAgent(worker.id);
  pass(
    "update_profile says that the model the agent goes back to is not saved as a backup",
    returnBackup.success &&
      JSON.stringify(afterReturnBackup.backupModels) ===
        JSON.stringify({ automatic: false, order: [{ provider: "codex", model: MODEL }] }) &&
      afterReturnBackup.usageLimitReturn?.model === OTHER_MODEL &&
      returnBackup.body?.note ===
        `codex ${OTHER_MODEL} (account ${second.id}) is not saved in backupModels: it is this agent's own model, the one that it goes back to from the backup in use. A model cannot be its own backup.`,
    returnBackup.text,
  );
  await runCauseEffect(store.updateAgent({ agentId: worker.id, usageLimitReturn: null }));
  const bulkModel = await callTool("update_agents to the account model", coordinator.id, "update_agents", {
    agentIds: [worker.id],
    model: ACCOUNT_MODEL,
  });
  const bulkEffort = await callTool("update_agents effort on the account model", coordinator.id, "update_agents", {
    agentIds: [worker.id],
    reasoningEffort: "medium",
  });
  pass(
    "update_agents accepts a model that only the agent's account serves",
    bulkModel.body?.updated === 1 && bulkEffort.body?.updated === 1 && storedAgent(worker.id).model === ACCOUNT_MODEL,
    `${bulkModel.text}\n${bulkEffort.text}`,
  );

  const createdBy = async (name: string, runtime: Partial<ProfileToolArgs>) => {
    const call = await callTool(name, worker.id, "create_agent", {
      name,
      description: name,
      initialMessage: "Hello.",
      ...runtime,
    });
    const agent = store.list().find((candidate) => candidate.name === name);
    return { call, agent };
  };
  const inheritedTeammate = await createdBy("Inherited teammate", {});
  const namedTeammate = await createdBy("Named teammate", { provider: "codex", model: ACCOUNT_MODEL });
  const modelTeammate = await createdBy("Model teammate", { model: ACCOUNT_MODEL });
  pass(
    "create_agent with no provider and no model gives the caller's model, effort and account",
    inheritedTeammate.call.success &&
      inheritedTeammate.agent?.provider === "codex" &&
      inheritedTeammate.agent.model === ACCOUNT_MODEL &&
      inheritedTeammate.agent.reasoningEffort === "medium" &&
      inheritedTeammate.agent.providerAccountId === second.id,
    `${inheritedTeammate.call.text}\n${JSON.stringify(inheritedTeammate.agent ?? null)}`,
  );
  pass(
    "create_agent with the caller's own provider and model gives the caller's account",
    namedTeammate.call.success &&
      namedTeammate.agent?.provider === "codex" &&
      namedTeammate.agent.model === ACCOUNT_MODEL &&
      namedTeammate.agent.providerAccountId === second.id,
    `${namedTeammate.call.text}\n${JSON.stringify(namedTeammate.agent ?? null)}`,
  );
  pass(
    "create_agent with only the caller's own model gives the caller's account",
    modelTeammate.call.success &&
      modelTeammate.agent?.provider === "codex" &&
      modelTeammate.agent.model === ACCOUNT_MODEL &&
      modelTeammate.agent.providerAccountId === second.id,
    `${modelTeammate.call.text}\n${JSON.stringify(modelTeammate.agent ?? null)}`,
  );
  const chosenAccounts = [
    { name: "Second account", runtime: { model: OTHER_MODEL, providerAccountId: second.id }, account: "second" },
    { name: "Provider and account", runtime: { provider: "codex", providerAccountId: second.id }, account: "second" },
    { name: "Only account", runtime: { providerAccountId: second.id }, account: "second" },
    { name: "Own sign-in", runtime: { model: MODEL, providerAccountId: "default" }, account: "default" },
    { name: "No account", runtime: { model: OTHER_MODEL }, account: "default" },
  ] as const;
  const accountTeammates: AgentSummary[] = [];
  for (const { name, runtime, account } of chosenAccounts) {
    const task = `First task of ${name}.`;
    const { call, agent } = await createdBy(name, { ...runtime, initialMessage: task });
    if (agent) accountTeammates.push(agent);
    const ranOn = agent ? await waitFor(`${name}'s first turn`, () => firstTaskAccounts(task)[0]) : null;
    const model = "model" in runtime ? runtime.model : ACCOUNT_MODEL;
    pass(
      `create_agent runs the first task on the ${account} account: ${name}`,
      call.success &&
        agent?.model === model &&
        agent.providerAccountId === (account === "second" ? second.id : undefined) &&
        agent.pinnedAccountId === undefined &&
        ranOn === account,
      `${call.text}\n${ranOn}`,
    );
  }
  const effortTeammate = await createdBy("Account effort", {
    model: EFFORT_MODEL,
    reasoningEffort: ACCOUNT_EFFORT,
    providerAccountId: second.id,
  });
  if (effortTeammate.agent) accountTeammates.push(effortTeammate.agent);
  pass(
    "create_agent keeps an effort that only the named account has for the model",
    effortTeammate.call.success &&
      effortTeammate.agent?.model === EFFORT_MODEL &&
      effortTeammate.agent.reasoningEffort === ACCOUNT_EFFORT &&
      effortTeammate.agent.providerAccountId === second.id,
    `${effortTeammate.call.text}\n${JSON.stringify(effortTeammate.agent ?? null)}`,
  );
  const pendingEffortAgent = await runCauseEffect(
    agents.createAgent({
      name: "Pending account effort",
      description: "Pending account effort",
      avatarSeed: "pending-account-effort",
      avatarHue: null,
      initialMessage: "Hello.",
      provider: "codex",
      model: PENDING_EFFORT_MODEL,
      reasoningEffort: ACCOUNT_EFFORT,
      providerAccountId: second.id,
    }),
  );
  accountTeammates.push(pendingEffortAgent);
  pass(
    "A new agent keeps the chosen effort while the account's own efforts are not read",
    pendingEffortAgent.reasoningEffort === ACCOUNT_EFFORT && pendingEffortAgent.providerAccountId === second.id,
    JSON.stringify(pendingEffortAgent),
  );
  const agentsBeforeRefusals = store.list().length;
  const unknownCreateAccount = await createdBy("Unknown account", { providerAccountId: "a0123456789abcdef" });
  const otherProviderAccount = await createdBy("Other provider", { provider: "grok", providerAccountId: second.id });
  const accountWithoutModel = await createdBy("Account without model", {
    model: ACCOUNT_MODEL,
    providerAccountId: "default",
  });
  const modelOfOwnSignIn = await createdBy("Model of the own sign-in", {
    model: OWN_SIGN_IN_MODEL,
    providerAccountId: second.id,
  });
  pass(
    "create_agent refuses an account that the provider does not have, or a model that the account does not have, and makes no agent",
    refused(unknownCreateAccount.call, sourceText("error.provider.accountNotFound", { provider: "ChatGPT" })) &&
      refused(otherProviderAccount.call, sourceText("error.provider.accountNotFound", { provider: "Grok" })) &&
      refused(accountWithoutModel.call, "Available models") &&
      refused(modelOfOwnSignIn.call, "Available models") &&
      store.list().length === agentsBeforeRefusals,
    [unknownCreateAccount, otherProviderAccount, accountWithoutModel, modelOfOwnSignIn]
      .map(({ call }) => call.text)
      .join("\n"),
  );
  for (const teammate of [inheritedTeammate.agent, namedTeammate.agent, modelTeammate.agent, ...accountTeammates]) {
    if (!teammate) continue;
    await waitFor(`${teammate.name}'s first turn to end`, () => idle(teammate.id));
    await runCauseEffect(agents.deleteAgent(teammate.id));
  }

  const reassigned = await callTool("set account again", coordinator.id, "update_profile", {
    agentId: worker.id,
    providerAccountId: second.id,
  });
  pass("update_profile sets the account again", reassigned.success, reassigned.text);
  const receipt = await runCauseEffect(agents.sendMessage({ agentId: worker.id, text: "Hello again." }));
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, "own process turn: no delivery");
  await waitFor("the worker's turn to end", () => mailbox.getDelivery(deliveryId)?.delivery.status === "completed");
  const ownPid = Number(mailbox.getDelivery(deliveryId)?.delivery.turnId?.split("-")[1]);
  pass("The worker's turn ran on a live process of its own", Number.isInteger(ownPid) && isProcessAlive(ownPid));
  const { workspacePath } = storedAgent(worker.id);
  await runCauseEffect(agents.deleteAgent(worker.id));
  const stopped = !isProcessAlive(ownPid);
  report.deletedAgent = { ownProcessStopped: stopped, workspaceRemoved: !existsSync(workspacePath) };
  pass("The delete stops the agent's own process", stopped);
  pass(
    "The delete removes the workspace and the record",
    report.deletedAgent.workspaceRemoved && !store.list().some((candidate) => candidate.id === worker.id),
  );

  await runCauseEffect(accounts.setPool("codex", { leftOut: [] }));
  const pooled = await create("Pooled");
  await waitFor("the pooled agent's first turn to end", () => idle(pooled.id));
  const pinnedSecond = await callTool("pin the second account", coordinator.id, "update_profile", {
    agentId: pooled.id,
    providerAccountId: second.id,
  });
  const pinSecond = storedAgent(pooled.id).pinnedAccountId;
  const pinnedDefault = await callTool("pin the own sign-in", coordinator.id, "update_profile", {
    agentId: pooled.id,
    providerAccountId: "default",
  });
  const afterDefault = storedAgent(pooled.id);
  const pooledAgain = await callTool("give the account to the pool", coordinator.id, "update_profile", {
    agentId: pooled.id,
    providerAccountId: null,
  });
  const afterNull = storedAgent(pooled.id);
  report.pool = {
    second: pinSecond ?? null,
    default: afterDefault.pinnedAccountId ?? null,
    null: afterNull.pinnedAccountId ?? null,
  };
  pass(
    "With Pool accounts on, an agent that names an account keeps it, also the own sign-in",
    pinnedSecond.success &&
      pinSecond === second.id &&
      pinnedDefault.success &&
      afterDefault.providerAccountId === undefined &&
      afterDefault.pinnedAccountId === "default",
    `${pinnedSecond.text}\n${pinnedDefault.text}`,
  );
  pass(
    "With Pool accounts on, a null account gives the agent to the pool",
    pooledAgain.success && afterNull.providerAccountId === undefined && afterNull.pinnedAccountId === undefined,
    pooledAgain.text,
  );
  for (const [account, providerAccountId] of [
    ["second", second.id],
    ["default", "default"],
  ] as const) {
    const name = `Pooled on ${account}`;
    const task = `First task of ${name}.`;
    const call = await callTool(name, coordinator.id, "create_agent", {
      name,
      description: name,
      initialMessage: task,
      model: OTHER_MODEL,
      providerAccountId,
    });
    const ranOn = await waitFor(`${name}'s first turn`, () => firstTaskAccounts(task)[0]);
    const agent = store.list().find((candidate) => candidate.name === name);
    pass(
      `With Pool accounts on, create_agent keeps the named ${account} account for the first task`,
      call.success && agent?.pinnedAccountId === providerAccountId && ranOn === account,
      `${call.text}\n${ranOn}`,
    );
    if (!agent) continue;
    await waitFor(`${name}'s first turn to end`, () => idle(agent.id));
    await runCauseEffect(agents.deleteAgent(agent.id));
  }
  const secondState = () =>
    agents
      .getStatus()
      .providers?.find((row) => row.id === "codex")
      ?.accounts?.find((account) => account.id === second.id)?.state;
  const restartAgents = async () => {
    await runCauseEffect(agents.stop());
    agents = createAgents();
    await runCauseEffect(agents.initialize());
  };
  const turnDuringCheck = async (task: string, result: "connected" | "signed-out" | "error" = "connected") => {
    writeFileSync(secondCheckHeld, "");
    writeFileSync(secondCheckResult, result);
    await restartAgents();
    await waitFor("the check of the second account to start", () => secondState() === "checking");
    const sent = await runCauseEffect(agents.sendMessage({ agentId: pooled.id, text: task }));
    const sentId = sent.deliveries[0]?.id;
    assert.ok(sentId, `${task}: no delivery`);
    await waitFor(
      `${task}: the turn to start or the agent to move`,
      () => !idle(pooled.id) || storedAgent(pooled.id).providerAccountId !== second.id,
    );
    await rm(secondCheckHeld);
    const status = await waitFor(`${task}: the turn to end`, () => {
      const ended = mailbox.getDelivery(sentId)?.delivery.status;
      return ended === "completed" || ended === "failed" ? ended : null;
    });
    await waitFor("the check of the second account to end", () => secondState() === result);
    const { providerAccountId, pinnedAccountId } = storedAgent(pooled.id);
    return {
      status,
      ranOn: firstTaskAccounts(task)[0] ?? null,
      account: providerAccountId ?? null,
      pin: pinnedAccountId ?? null,
    };
  };
  const pinForCheck = (name: string) =>
    callTool(name, coordinator.id, "update_profile", { agentId: pooled.id, providerAccountId: second.id });
  await pinForCheck("pin the second account before its check");
  const keptDuringCheck = await turnDuringCheck("Message during the account check.");
  await pinForCheck("pin the second account before it leaves the pool");
  await runCauseEffect(accounts.setPool("codex", { leftOut: [second.id] }));
  const leftOutDuringCheck = await turnDuringCheck("Message during the check of an account outside the pool.");
  await runCauseEffect(accounts.setPool("codex", { leftOut: [] }));
  const signedOutDuringCheck = await turnDuringCheck("Message during a check that finds a sign-out.", "signed-out");
  await rm(secondCheckResult);
  await restartAgents();
  await waitFor("the second account to connect after the sign-out", () => secondState() === "connected");
  await pinForCheck("pin the second account before its check fails");
  const failedDuringCheck = await turnDuringCheck("Message during a check that fails.", "error");
  await rm(secondCheckResult);
  await restartAgents();
  await waitFor("the second account to connect after the failed check", () => secondState() === "connected");
  report.accountCheck = {
    kept: keptDuringCheck,
    leftOut: leftOutDuringCheck,
    signedOut: signedOutDuringCheck,
    failed: failedDuringCheck,
  };
  pass(
    "With Pool accounts on, an agent keeps its named account when a message comes during the check of that account",
    isDeepStrictEqual(keptDuringCheck, { status: "completed", ranOn: "second", account: second.id, pin: second.id }),
    JSON.stringify(keptDuringCheck),
  );
  pass(
    "An agent also keeps its named account during the check when the pool leaves that account out",
    isDeepStrictEqual(leftOutDuringCheck, { status: "completed", ranOn: "second", account: second.id, pin: second.id }),
    JSON.stringify(leftOutDuringCheck),
  );
  for (const [name, moved] of [
    ["finds a sign-out", signedOutDuringCheck],
    ["fails", failedDuringCheck],
  ] as const)
    pass(
      `A message during the check of the named account runs on another pool account when the check ${name}`,
      isDeepStrictEqual(moved, { status: "completed", ranOn: "default", account: null, pin: null }),
      JSON.stringify(moved),
    );
  await callTool("give the account to the pool after the checks", coordinator.id, "update_profile", {
    agentId: pooled.id,
    providerAccountId: null,
  });
  const choiceOf = (agentId: string) => {
    const agent = storedAgent(agentId);
    return { model: agent.model, account: agent.providerAccountId ?? null, pin: agent.pinnedAccountId ?? null };
  };
  const statusMarked =
    agents.getStatus().providers?.find((row) => row.id === "codex")?.accountPool?.accountModels === true;
  await callTool("pin the own sign-in again", coordinator.id, "update_profile", {
    agentId: pooled.id,
    providerAccountId: "default",
  });
  const pinnedBefore = storedAgent(pooled.id).pinnedAccountId ?? null;
  const agentChose = await callTool("choose a model of one pool account", coordinator.id, "update_profile", {
    agentId: pooled.id,
    model: ACCOUNT_MODEL,
  });
  const agentChoice = choiceOf(pooled.id);
  await runCauseEffect(agents.updateAgent({ agentId: pooled.id, model: MODEL, providerAccountId: null }));
  const nullChose = await callTool("give a model of one pool account to the pool", coordinator.id, "update_profile", {
    agentId: pooled.id,
    model: ACCOUNT_MODEL,
    providerAccountId: null,
  });
  const nullChoice = choiceOf(pooled.id);
  await runCauseEffect(agents.updateAgent({ agentId: pooled.id, model: MODEL, providerAccountId: null }));
  await runCauseEffect(agents.updateAgent({ agentId: pooled.id, model: ACCOUNT_MODEL }));
  const personChoice = choiceOf(pooled.id);
  const createdAgent = await runCauseEffect(
    agents.createAgent({
      name: "Pool model",
      description: "Pool model",
      avatarSeed: "pool-model",
      avatarHue: null,
      initialMessage: "Hello.",
      provider: "codex",
      model: ACCOUNT_MODEL,
    }),
  );
  await waitFor("the new pool agent's first turn to end", () => idle(createdAgent.id));
  const createdChoice = choiceOf(createdAgent.id);
  report.poolModels = { statusMarked, agentChoice, personChoice, pinnedBefore, created: createdChoice };
  pass("The local status marks the pool as one that lists the models of each account", statusMarked);
  pass(
    "With Pool accounts on, an agent that selects a model of one account moves to that account and stays in the pool",
    pinnedBefore === "default" &&
      agentChose.success &&
      agentChoice.model === ACCOUNT_MODEL &&
      agentChoice.account === second.id &&
      agentChoice.pin === null,
    agentChose.text,
  );
  pass(
    "With Pool accounts on, a new agent with a model of one account starts on that account",
    createdChoice.model === ACCOUNT_MODEL && createdChoice.account === second.id && createdChoice.pin === null,
    JSON.stringify(createdChoice),
  );
  pass(
    "With Pool accounts on, an agent that selects a model of one account with a null account moves to that account",
    nullChose.success &&
      nullChoice.model === ACCOUNT_MODEL &&
      nullChoice.account === second.id &&
      nullChoice.pin === null,
    nullChose.text,
  );
  pass(
    "With Pool accounts on, a person who selects a model of one account moves the agent to that account in the pool",
    personChoice.model === ACCOUNT_MODEL && personChoice.account === second.id && personChoice.pin === null,
    JSON.stringify(personChoice),
  );
  await runCauseEffect(agents.connectProviderAccountKey("codex", null, "sk-e2e-account-key-2290"));
  const keyAccount = accounts.list("codex").find((account) => account.id !== second.id);
  assert.ok(keyAccount, "The API key account was not created.");
  await waitFor("the API key account to connect", () =>
    agents
      .getStatus()
      .providers?.find((row) => row.id === "codex")
      ?.accounts?.some(
        (account) => account.id === keyAccount.id && account.state === "connected" && account.usesApiKey,
      ),
  );
  const afterMessage = async (agentId: string) => {
    const sent = await runCauseEffect(agents.sendMessage({ agentId, text: "Hello again." }));
    const sentId = sent.deliveries[0]?.id;
    assert.ok(sentId, "pool strategy turn: no delivery");
    await waitFor("the pool strategy turn to end", () => mailbox.getDelivery(sentId)?.delivery.status === "completed");
    return choiceOf(agentId).account;
  };
  const keyChoices: NonNullable<typeof report.keyAccount>["choices"] = [];
  for (const strategy of ["fillFirst", "spread"] as const) {
    await runCauseEffect(accounts.setPool("codex", { leftOut: ["default"], strategy }));
    await runCauseEffect(agents.updateAgent({ agentId: pooled.id, model: MODEL, providerAccountId: keyAccount.id }));
    const picked = choiceOf(pooled.id).account;
    const kept = await afterMessage(pooled.id);
    await runCauseEffect(agents.updateAgent({ agentId: pooled.id, model: MODEL, providerAccountId: null }));
    keyChoices.push({ strategy, picked, afterMessage: kept, backInPool: await afterMessage(pooled.id) });
  }
  report.keyAccount = { id: keyAccount.id, poolAccount: second.id, choices: keyChoices };
  pass(
    "With Pool accounts on, an agent that a person puts on an API key account stays on it",
    keyChoices.every((choice) => choice.picked === keyAccount.id && choice.afterMessage === keyAccount.id),
    JSON.stringify(report.keyAccount),
  );
  pass(
    "With Pool accounts on, a person can move an agent from an API key account back to the pool",
    keyChoices.every((choice) => choice.backInPool === second.id),
    JSON.stringify(report.keyAccount),
  );
  await runCauseEffect(accounts.setPool("codex", null));
  await runCauseEffect(agents.removeProviderAccount("codex", keyAccount.id));

  await runCauseEffect(accounts.setLiveVoiceAccount(second.id));
  const reloaded = new ProviderAccountStore(join(userData, "openbot-provider-accounts-v1.json"), accountsRoot);
  await runCauseEffect(reloaded.load());
  const saved = reloaded.liveVoiceAccount();
  const removable = await runCauseEffect(accounts.create("codex"));
  assert.ok(removable, "live voice: no account to remove");
  await runCauseEffect(accounts.setLiveVoiceAccount(removable.id));
  await runCauseEffect(accounts.remove(removable));
  const afterRemove = accounts.liveVoiceAccount();
  await runCauseEffect(accounts.setLiveVoiceAccount(second.id));
  await runCauseEffect(accounts.setLiveVoiceAccount(null));
  report.liveVoice = { saved, afterRemove, automatic: accounts.liveVoiceAccount() };
  pass(
    "The live voice account is saved, a removed account is no longer the choice, and null goes back to automatic",
    saved === second.id &&
      afterRemove === null &&
      report.liveVoice.automatic === null &&
      reloaded.list("codex").length > 0,
  );

  const photoSource = join(root, "photo.png");
  await copyFile(resolve(import.meta.dirname, "../apps/auth-api/public/apple-touch-icon.png"), photoSource);
  const photo = await callTool("set photo", coordinator.id, "update_profile", {
    agentId: coordinator.id,
    avatarPath: photoSource,
  });
  const photoUrl = storedAgent(coordinator.id).avatarUrl;
  const photoFile = store.resolveAvatar(coordinator.id)?.path ?? "";
  pass("update_profile sets a photo", photo.success && photoUrl !== null && existsSync(photoFile), photo.text);
  const color = await callTool("set color", coordinator.id, "update_profile", {
    agentId: coordinator.id,
    avatarHue: 0,
  });
  pass(
    "update_profile with avatarHue keeps the photo and its file",
    color.success &&
      storedAgent(coordinator.id).avatarHue === 0 &&
      storedAgent(coordinator.id).avatarUrl === photoUrl &&
      existsSync(photoFile),
    color.text,
  );
  const face = await callTool("set generated face", coordinator.id, "update_profile", {
    agentId: coordinator.id,
    avatarSeed: storedAgent(coordinator.id).avatarSeed,
  });
  pass(
    "update_profile with avatarSeed removes the photo and its file",
    face.success && storedAgent(coordinator.id).avatarUrl === null && !existsSync(photoFile),
    face.text,
  );
  const busy = await create("Busy");
  await waitFor("the busy agent's first turn to end", () => idle(busy.id));
  await callTool("busy agent backups", coordinator.id, "update_profile", {
    agentId: busy.id,
    backupModels: { automatic: true, order: [{ provider: "codex", model: OTHER_MODEL }] },
  });
  await runCauseEffect(agents.sendMessage({ agentId: busy.id, text: `${HOLD_MARK} Work on this.` }));
  await waitFor("the busy agent to work", () => !idle(busy.id));
  const queuedAccount = await callTool("queue an account change", coordinator.id, "update_profile", {
    agentId: busy.id,
    providerAccountId: second.id,
  });
  pass(
    "An account change for a working agent waits for its next turn",
    queuedAccount.success && storedAgent(busy.id).pendingRuntime?.providerAccountId === second.id,
    queuedAccount.text,
  );
  const keptOutgoing = await callTool("backups with the outgoing model", coordinator.id, "update_profile", {
    agentId: busy.id,
    backupModels: {
      automatic: true,
      order: [
        { provider: "codex", model: MODEL, providerAccountId: "default" },
        { provider: "codex", model: OTHER_MODEL, providerAccountId: second.id },
      ],
    },
  });
  const outgoingKept = JSON.stringify({
    automatic: true,
    order: [
      { provider: "codex", model: MODEL },
      { provider: "codex", model: OTHER_MODEL, providerAccountId: second.id },
    ],
  });
  pass(
    "update_profile keeps the model that a working agent leaves at its next turn in the backup models",
    keptOutgoing.success &&
      JSON.stringify(storedAgent(busy.id).backupModels) === outgoingKept &&
      keptOutgoing.body?.backupModels?.order
        .map((choice) => `${choice.model}@${choice.providerAccountId}`)
        .join(",") === `${MODEL}@default,${OTHER_MODEL}@${second.id}`,
    keptOutgoing.text,
  );
  const modelWhileQueued = await callTool(
    "change the model while an account change waits",
    coordinator.id,
    "update_profile",
    {
      agentId: busy.id,
      provider: "codex",
      model: EXTRA_MODELS[0],
    },
  );
  const mergedQueue = storedAgent(busy.id).pendingRuntime;
  pass(
    "A model change while an account change waits joins the waiting change and keeps its account",
    modelWhileQueued.success &&
      mergedQueue?.providerAccountId === second.id &&
      mergedQueue.model === EXTRA_MODELS[0] &&
      mergedQueue.reasoningEffort === "medium" &&
      storedAgent(busy.id).model === MODEL &&
      storedAgent(busy.id).providerAccountId === undefined,
    `${modelWhileQueued.text} ${JSON.stringify(mergedQueue)}`,
  );
  writeFileSync(releaseFile, "");
  await waitFor(
    "the queued account change",
    () =>
      storedAgent(busy.id).providerAccountId === second.id &&
      storedAgent(busy.id).model === EXTRA_MODELS[0] &&
      !storedAgent(busy.id).pendingRuntime,
  );
  pass(
    "The backup models stay after the queued account change",
    JSON.stringify(storedAgent(busy.id).backupModels) === outgoingKept,
    JSON.stringify(storedAgent(busy.id).backupModels),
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
