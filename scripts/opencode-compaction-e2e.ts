import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { AGENT_PROVIDERS, type AgentContextState } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import type { ProviderIdleRelease } from "../src/backend/agent/provider-runtime";
import {
  idleAgentBrowser as browser,
  installFakeAgent,
  providerExited,
  readJsonl,
  waitForProvider,
} from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/opencode-compaction-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-opencode-compaction-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "fake.jsonl");
const executable = join(root, "opencode", "bin", "opencode");
const COMPACTED_TOKENS = 20_000;
const SLOW_START_LIMIT_MS = 400;

process.env.HOME = home;
process.env.OPENBOT_OPENCODE_PATH = executable;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

interface FakeLine {
  event: string;
  sessionId?: string;
  pid?: number;
  text?: string;
  blocks?: number;
  failed?: boolean;
}

interface NoOpResult {
  message: string;
  statuses: string[];
  errors: string[];
}

interface LongInputResult {
  delivered: boolean;
  compactions: number;
  errors: string[];
}

interface UnmarkedResult {
  message: string;
  statuses: string[];
  errors: string[];
  compactionsAfterNextTurn: number;
  usedAfterNextTurn: number | null;
  showsSummary: boolean;
}

interface RestartResult {
  before: AgentContextState["usage"];
  after: AgentContextState["usage"] | undefined;
  uncountedAfter: AgentContextState["usage"] | undefined;
  afterIdleStop: AgentContextState["usage"] | undefined;
  afterNewChat: AgentContextState["usage"] | undefined;
  afterNewChatAndRestart: AgentContextState["usage"] | undefined;
}

interface NoOpRestartResult {
  size: number | null;
  sizeAfterRestart: number | null;
  sizeAfterSecondRestart: number | null;
  statuses: string[];
  errors: string[];
}

interface NoWindowResult {
  usage: AgentContextState["usage"];
  automaticCompactions: number;
  compactionsAfterSwitch: number;
  manual: string;
  usedAfterNextTurn: number | null;
  outgrownUsage: AgentContextState["usage"] | undefined;
  outgrownAfterCompaction: Pick<AgentContextState, "usage" | "compaction"> | null;
}

interface SlowModelResult {
  model: string;
  summaryMs: number;
  statuses: string[];
  errors: string[];
}

interface LongTurnsResult {
  compactions: number;
  errors: string[];
}

interface Report {
  passed: boolean;
  failures: string[];
  automatic?: { compaction: AgentContextState["compaction"]; usedTokens: number | null };
  manual?: { compaction: AgentContextState["compaction"]; usedTokens: number | null };
  failed?: { compaction: AgentContextState["compaction"]; errors: string[] };
  noOps?: NoOpResult[];
  longInput?: LongInputResult;
  tooSmall?: { compaction: AgentContextState["compaction"]; errors: { code: string; message: string }[] };
  unmarked?: UnmarkedResult[];
  longTurns?: LongTurnsResult;
  restart?: RestartResult;
  noOpRestart?: NoOpRestartResult;
  noWindow?: NoWindowResult;
  slowModels?: SlowModelResult[];
  fake?: FakeLine[];
  error?: string;
}

const report: Report = { passed: false, failures: [] };

await installFakeAgent(executable, "opencode-compaction", { FAKE_LOG: logPath });
const errors: { agentId: string | undefined; code: string; message: string }[] = [];
function openService(providerIdleRelease?: ProviderIdleRelease, contextCompactionTimeoutMs?: number) {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "opencode",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "opencode"),
    cacheExpiryCompaction: () => false,
    ...(providerIdleRelease ? { providerIdleRelease } : {}),
    ...(contextCompactionTimeoutMs === undefined ? {} : { contextCompactionTimeoutMs }),
  });
  agents.on("event", (event) => {
    if (event.type === "error") errors.push({ agentId: event.agentId, code: event.code, message: event.message });
  });
  return { database, agents };
}
let { database, agents } = openService();
async function restartService(
  providerIdleRelease?: ProviderIdleRelease,
  contextCompactionTimeoutMs?: number,
): Promise<void> {
  await runCauseEffect(agents.stop());
  database.close();
  ({ database, agents } = openService(providerIdleRelease, contextCompactionTimeoutMs));
  await runCauseEffect(agents.initialize());
}
const idle = (agentId: string) =>
  !agents.listQueue(agentId).deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));
const contextState = (agentId: string): AgentContextState | undefined =>
  agents.getRuntimeSnapshot().contextStates?.find((state) => state.agentId === agentId);
const finished = (agentId: string, previous: string | null = null) => {
  const compaction = contextState(agentId)?.compaction;
  return compaction && compaction.status !== "running" && compaction.id !== previous ? compaction : null;
};
async function compactTwice(agentId: string, earlier: string | null): Promise<string[]> {
  const statuses: string[] = [];
  let previous = earlier;
  for (const attempt of [1, 2]) {
    await runCauseEffect(agents.compactAgentContext(agentId));
    const last = previous;
    const compaction: NonNullable<AgentContextState["compaction"]> = await waitForProvider(
      `manual compaction ${attempt} of ${agentId}`,
      () => idle(agentId) && finished(agentId, last),
    );
    statuses.push(compaction.status);
    previous = compaction.id;
  }
  return statuses;
}
async function slowModelCompactions(model: string, summaryMs: number, times: number): Promise<SlowModelResult> {
  const { id: agentId } = await runCauseEffect(
    agents.createAgent({
      name: `Slow ${model} ${summaryMs}`,
      description: "Checks the time limit of a compaction.",
      avatarSeed: "opencode-compaction-slow",
      avatarHue: null,
      provider: "opencode",
      model,
      initialMessage: `Slow summary ${summaryMs}.`,
    }),
  );
  await waitForProvider(`the first turn on ${model}`, () => idle(agentId) && contextState(agentId)?.usage);
  const statuses: string[] = [];
  let previous: string | null = null;
  for (let attempt = 1; attempt <= times; attempt += 1) {
    await runCauseEffect(agents.compactAgentContext(agentId));
    const last = previous;
    const compaction: NonNullable<AgentContextState["compaction"]> = await waitForProvider(
      `compaction ${attempt} on ${model}`,
      () => idle(agentId) && finished(agentId, last),
    );
    statuses.push(compaction.status);
    previous = compaction.id;
  }
  return {
    model,
    summaryMs,
    statuses,
    errors: errors.filter((error) => error.agentId === agentId).map((error) => error.message),
  };
}
async function noOpCompactions(message: string): Promise<NoOpResult> {
  const { id: agentId } = await runCauseEffect(
    agents.createAgent({
      name: message,
      description: "Checks a manual compaction that OpenCode has nothing for.",
      avatarSeed: "opencode-compaction-no-op",
      avatarHue: null,
      initialMessage: message,
    }),
  );
  await waitForProvider(`${message} first reply`, () => idle(agentId) && contextState(agentId)?.usage);
  let previous: string | null = null;
  if (message === "Compacts once.")
    previous = (await waitForProvider(`${message} first compaction`, () => idle(agentId) && finished(agentId))).id;
  const statuses = await compactTwice(agentId, previous);
  return {
    message,
    statuses,
    errors: errors.filter((error) => error.agentId === agentId).map((error) => error.code),
  };
}
async function longInputWithNothingToCompact(): Promise<LongInputResult> {
  const { id: agentId } = await runCauseEffect(
    agents.createAgent({
      name: "Long input",
      description: "Checks a long message to a chat that OpenCode cannot compact.",
      avatarSeed: "opencode-compaction-long-input",
      avatarHue: null,
      initialMessage: "Nearly full.",
    }),
  );
  await waitForProvider("the nearly full chat", () => idle(agentId) && contextState(agentId)?.usage);
  const compactions = async () => (await fake()).filter((line) => line.event === "compact").length;
  const before = await compactions();
  await runCauseEffect(agents.sendMessage({ agentId, text: "Long input. ".repeat(4_000) }));
  const delivered = await waitForProvider("the long message", () => idle(agentId), 5_000).catch(() => false);
  return {
    delivered,
    compactions: (await compactions()) - before,
    errors: errors.filter((error) => error.agentId === agentId).map((error) => error.code),
  };
}
async function unmarkedCompactions(message: string): Promise<UnmarkedResult> {
  const agent = await runCauseEffect(
    agents.createAgent({
      name: message,
      description: "Checks an OpenCode 1 compaction, which sends no marker.",
      avatarSeed: "opencode-compaction-unmarked",
      avatarHue: null,
      initialMessage: message,
    }),
  );
  const statuses: string[] = [];
  let previous: string | null = null;
  if (message !== "Unmarked uncounted.") {
    const automatic = await waitForProvider(`${message} automatic`, () => idle(agent.id) && finished(agent.id));
    statuses.push(automatic.status);
    previous = automatic.id;
  } else await waitForProvider(`${message} first turn`, () => idle(agent.id) && contextState(agent.id)?.usage);
  await runCauseEffect(agents.compactAgentContext(agent.id));
  const manual = await waitForProvider(`${message} manual`, () => idle(agent.id) && finished(agent.id, previous));
  statuses.push(manual.status);
  const messageErrors = errors.filter((error) => error.agentId === agent.id).map((error) => error.code);
  await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "After the summary." }));
  await waitForProvider(
    `${message} next turn`,
    () => idle(agent.id) && contextState(agent.id)?.usage?.usedTokens === COMPACTED_TOKENS,
  );
  const conversation = await runCauseEffect(agents.readConversation(agent.id));
  return {
    message,
    statuses,
    errors: messageErrors,
    compactionsAfterNextTurn: contextState(agent.id)?.compaction?.id === manual.id ? 0 : 1,
    usedAfterNextTurn: contextState(agent.id)?.usage?.usedTokens ?? null,
    showsSummary: JSON.stringify(conversation).includes("Unmarked summary text"),
  };
}
async function longTurnsAfterCompaction(): Promise<LongTurnsResult> {
  const { id: agentId } = await runCauseEffect(
    agents.createAgent({
      name: "Long turns",
      description: "Checks that long turns after a compaction do not stop compaction.",
      avatarSeed: "opencode-compaction-long-turns",
      avatarHue: null,
      initialMessage: "Long turn.",
    }),
  );
  let compaction = await waitForProvider("the first long-turn compaction", () => idle(agentId) && finished(agentId));
  let compactions = 1;
  for (const expected of [2, 3]) {
    await runCauseEffect(agents.sendMessage({ agentId, text: "Long turn." }));
    await waitForProvider(
      `the long turn after compaction ${compactions}`,
      () => idle(agentId) && contextState(agentId)?.usage?.usedTokens === 150_000,
    );
    await runCauseEffect(agents.sendMessage({ agentId, text: "Long turn." }));
    const previous = compaction.id;
    const next = await waitForProvider(
      `the long-turn compaction ${expected}`,
      () => idle(agentId) && contextState(agentId)?.usage?.usedTokens === 180_000 && finished(agentId, previous),
      5_000,
    ).catch(() => null);
    if (!next) break;
    compaction = next;
    compactions = expected;
  }
  return { compactions, errors: errors.filter((error) => error.agentId === agentId).map((error) => error.code) };
}
async function contextAcrossRestarts(): Promise<RestartResult> {
  const { id: agentId } = await runCauseEffect(
    agents.createAgent({
      name: "Compacted before a restart",
      description: "Checks that the size after a compaction stays after a restart.",
      avatarSeed: "opencode-compaction-restart",
      avatarHue: null,
      initialMessage: "Fill first.",
    }),
  );
  await waitForProvider("the compaction before a restart", () => idle(agentId) && finished(agentId));
  const usage = () => contextState(agentId)?.usage;
  const before = usage() ?? null;
  const uncounted = await runCauseEffect(
    agents.createAgent({
      name: "Uncounted compaction",
      description: "Checks a compaction that reports no size after it, before a restart.",
      avatarSeed: "opencode-compaction-uncounted",
      avatarHue: null,
      initialMessage: "Unmarked summary.",
    }),
  );
  await waitForProvider("the uncounted compaction", () => idle(uncounted.id) && finished(uncounted.id));
  await restartService({ afterMs: 500, checkMs: 100, unassignedAfterMs: 500 });
  const after = usage();
  const uncountedAfter = contextState(uncounted.id)?.usage;
  const started = (await fake()).findLast((line) => line.event === "start")?.pid;
  if (started === undefined) throw new Error("OpenCode did not start after the restart.");
  await waitForProvider("OpenCode to stop when idle", () => providerExited(started));
  const afterIdleStop = usage();
  await runCauseEffect(agents.clearAgentContext(agentId));
  const afterNewChat = usage();
  await restartService();
  return { before, after, uncountedAfter, afterIdleStop, afterNewChat, afterNewChatAndRestart: usage() };
}
async function noOpAfterRestart(): Promise<NoOpRestartResult> {
  const { id: agentId } = await runCauseEffect(
    agents.createAgent({
      name: "Compact after a restart",
      description: "Checks a compaction with nothing to compact after a restart.",
      avatarSeed: "opencode-compaction-no-op-restart",
      avatarHue: null,
      initialMessage: "Already compact.",
    }),
  );
  const size = () => contextState(agentId)?.usage?.usedTokens ?? null;
  await waitForProvider("the chat before the restart", () => idle(agentId) && size());
  const before = size();
  await restartService();
  const sizeAfterRestart = size();
  const statuses = await compactTwice(agentId, null);
  await restartService();
  return {
    size: before,
    sizeAfterRestart,
    sizeAfterSecondRestart: size(),
    statuses,
    errors: errors.filter((error) => error.agentId === agentId).map((error) => error.code),
  };
}
const fake = () => readJsonl<FakeLine>(logPath);

async function compactionsWithNoWindow(): Promise<NoWindowResult> {
  const folder = join(root, "no-window");
  const log = join(folder, "fake.jsonl");
  const oldOpenCode = join(folder, "bin", "opencode");
  await installFakeAgent(oldOpenCode, "opencode-compaction", { FAKE_LOG: log, FAKE_VERSION: "1.19.6" });
  process.env.OPENBOT_OPENCODE_PATH = oldOpenCode;
  const oldDatabase = new OpenBotDatabase(join(folder, "user-data"));
  const oldStore = new AgentStore(join(folder, "user-data"), join(folder, "home"), oldDatabase);
  const oldMailbox = new MailboxStore(join(folder, "user-data"), oldStore.sharedRoot, oldStore.database);
  const service = new AgentService({
    store: oldStore,
    mailbox: oldMailbox,
    browser,
    preferredProvider: "opencode",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "opencode"),
    cacheExpiryCompaction: () => false,
    contextCompactionSize: () => 200_000,
  });
  try {
    await runCauseEffect(service.initialize());
    const agent = await runCauseEffect(
      service.createAgent({
        name: "No window",
        description: "Checks OpenCode 1 with an unknown context window.",
        avatarSeed: "opencode-compaction-no-window",
        avatarHue: null,
        initialMessage: "No window.",
      }),
    );
    const state = () => service.getRuntimeSnapshot().contextStates?.find(({ agentId }) => agentId === agent.id);
    const settled = () => service.listQueue(agent.id).deliveries.every(({ status }) => status === "completed");
    const compactions = async () => (await readJsonl<FakeLine>(log)).filter(({ event }) => event === "compact").length;
    const usage = await waitForProvider("the estimated size", () => settled() && state()?.usage);
    await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "One more message." }));
    await waitForProvider("the second turn", settled);
    const automaticCompactions = await compactions();
    await runCauseEffect(service.compactAgentContext(agent.id));
    const manual = await waitForProvider("the compaction with no window", () => {
      const status = state()?.compaction?.status;
      return status !== "running" && status;
    });
    await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "After the summary." }));
    await waitForProvider(
      "the size after the summary",
      () => settled() && state()?.usage?.usedTokens === COMPACTED_TOKENS,
    );
    const usedAfterNextTurn = state()?.usage?.usedTokens ?? null;
    await waitForProvider("the saved size after the summary", () => oldDatabase.activeThreadContextUsage().size === 1);
    await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "Outgrow the window." }));
    await waitForProvider("the unknown size", () => settled() && state() && !state()?.usage);
    const outgrownUsage = state()?.usage;
    await waitForProvider("the saved size to go", () => oldDatabase.activeThreadContextUsage().size === 0);
    await runCauseEffect(service.compactAgentContext(agent.id));
    await waitForProvider("the compaction with an unknown size", () => state()?.compaction?.status === "completed");
    await runCauseEffect(service.sendMessage({ agentId: agent.id, text: "Outgrow the window. Again." }));
    await waitForProvider("the next large reply", settled);
    const unknownAgain = await waitForProvider("the unknown size again", () => !state()?.compaction && state());
    const outgrownAfterCompaction = { usage: unknownAgain.usage, compaction: unknownAgain.compaction };
    const compactionsBeforeSwitch = await compactions();
    const switching = await runCauseEffect(
      service.createAgent({
        name: "Known window",
        description: "Moves to a model with an unknown context window.",
        avatarSeed: "opencode-compaction-known-window",
        avatarHue: null,
        initialMessage: "Known window.",
      }),
    );
    const switchingUsage = () =>
      service.getRuntimeSnapshot().contextStates?.find(({ agentId }) => agentId === switching.id)?.usage;
    const switchingSettled = () =>
      service.listQueue(switching.id).deliveries.every(({ status }) => status === "completed");
    await waitForProvider("the real size", () => switchingSettled() && switchingUsage()?.usedTokens === 150_000);
    await runCauseEffect(service.updateAgent({ agentId: switching.id, model: "opencode/no-window" }));
    await runCauseEffect(service.sendMessage({ agentId: switching.id, text: "No window." }));
    await waitForProvider("the estimate after the switch", () => switchingSettled() && switchingUsage()?.estimated);
    await runCauseEffect(service.sendMessage({ agentId: switching.id, text: "Long input. ".repeat(6_000) }));
    await waitForProvider("the long message", switchingSettled);
    const compactionsAfterSwitch = (await compactions()) - compactionsBeforeSwitch;
    return {
      usage,
      automaticCompactions,
      compactionsAfterSwitch,
      manual,
      usedAfterNextTurn,
      outgrownUsage,
      outgrownAfterCompaction,
    };
  } finally {
    await runCauseEffect(service.stop()).catch(() => {});
    oldDatabase.close();
  }
}

try {
  await runCauseEffect(agents.initialize());
  const full = await runCauseEffect(
    agents.createAgent({
      name: "Full context",
      description: "Checks that OpenCode compacts in its own session.",
      avatarSeed: "opencode-compaction",
      avatarHue: null,
      initialMessage: "Fill first.",
    }),
  );
  const automatic = await waitForProvider("the automatic compaction to end", () => idle(full.id) && finished(full.id));
  report.automatic = { compaction: automatic, usedTokens: contextState(full.id)?.usage?.usedTokens ?? null };
  if (automatic.status !== "completed") report.failures.push(`The automatic compaction ${automatic.status}.`);
  if (report.automatic.usedTokens !== COMPACTED_TOKENS)
    report.failures.push(`The usage after the compaction is ${report.automatic.usedTokens}, not ${COMPACTED_TOKENS}.`);

  await runCauseEffect(agents.compactAgentContext(full.id));
  const manual = await waitForProvider(
    "the manual compaction to end",
    () => idle(full.id) && finished(full.id, automatic.id),
  );
  report.manual = { compaction: manual, usedTokens: contextState(full.id)?.usage?.usedTokens ?? null };
  if (manual.status !== "completed") report.failures.push(`The manual compaction ${manual.status}.`);

  const failing = await runCauseEffect(
    agents.createAgent({
      name: "Failing compaction",
      description: "Checks a failed OpenCode compaction.",
      avatarSeed: "opencode-compaction-failure",
      avatarHue: null,
      initialMessage: "Fail first.",
    }),
  );
  const failed = await waitForProvider("the failed compaction to end", () => idle(failing.id) && finished(failing.id));
  report.failed = {
    compaction: failed,
    errors: errors.filter((error) => error.agentId === failing.id).map((error) => error.code),
  };
  if (failed.status !== "failed") report.failures.push(`The failed compaction shows ${failed.status}.`);
  if (!report.failed.errors.includes("context_compaction_failed"))
    report.failures.push("The failed compaction did not report context_compaction_failed.");

  report.noOps = [await noOpCompactions("Already compact."), await noOpCompactions("Compacts once.")];
  for (const { message, statuses, errors: codes } of report.noOps) {
    if (statuses.join() !== "completed,completed")
      report.failures.push(`${message} Compactions with nothing to compact ended as ${statuses.join()}.`);
    if (codes.length > 0) report.failures.push(`${message} The chat reported ${codes.join()}.`);
  }

  report.longInput = await longInputWithNothingToCompact();
  if (!report.longInput.delivered || report.longInput.compactions !== 1 || report.longInput.errors.length > 0)
    report.failures.push(`A long message to a nearly full chat gave ${JSON.stringify(report.longInput)}.`);

  const tooSmall = await runCauseEffect(
    agents.createAgent({
      name: "Window too small",
      description: "Checks a full chat that OpenCode cannot compact.",
      avatarSeed: "opencode-compaction-too-small",
      avatarHue: null,
      initialMessage: "Too small.",
    }),
  );
  const tooFull = await waitForProvider(
    "the full chat's compaction to end",
    () => idle(tooSmall.id) && finished(tooSmall.id),
  );
  report.tooSmall = {
    compaction: tooFull,
    errors: errors.filter((error) => error.agentId === tooSmall.id).map(({ code, message }) => ({ code, message })),
  };
  if (tooFull.status !== "failed") report.failures.push(`The full chat's compaction shows ${tooFull.status}.`);
  const tooSmallText = sourceText("error.provider.contextOverflow");
  const tooSmallErrors = report.tooSmall.errors.filter((error) => error.code === "context_compaction_failed");
  if (tooSmallErrors.length !== 1 || tooSmallErrors[0]?.message !== tooSmallText)
    report.failures.push("The full chat did not report one context_compaction_failed with the context-too-small text.");

  const lines = await fake();
  report.fake = lines;
  const compacts = lines.filter((line) => line.event === "compact");
  const prompted = new Set(lines.filter((line) => line.event === "prompt").map((line) => line.sessionId));
  const lastPrompt = lines.findLastIndex((line) => line.event === "prompt");
  const opensAfterPrompt = lines.slice(lastPrompt + 1).filter((line) => line.event === "session-new").length;
  if (prompted.size !== 6) report.failures.push(`OpenCode got messages in ${prompted.size} sessions, not 6.`);
  if (opensAfterPrompt !== 0) report.failures.push(`OpenCode opened ${opensAfterPrompt} sessions after a compaction.`);
  if (compacts.length !== 10) report.failures.push(`OpenCode got ${compacts.length} compactions, not 10.`);
  if (compacts.some((line) => line.blocks !== 1 || line.text !== "/compact"))
    report.failures.push("A compaction prompt was not the bare /compact command.");
  if (compacts.some((line) => !prompted.has(line.sessionId)))
    report.failures.push("A compaction did not run in the session of its agent.");

  const FAILED_TWICE = ["context_compaction_failed", "context_compaction_failed", "context_compaction_stopped"];
  const expected = [
    { message: "Unmarked summary.", statuses: ["completed", "completed"], errors: [] },
    { message: "Unmarked refusal.", statuses: ["failed", "failed"], errors: FAILED_TWICE },
    { message: "Unmarked cut.", statuses: ["failed", "failed"], errors: FAILED_TWICE },
    { message: "Unmarked uncounted.", statuses: ["completed"], errors: [] },
  ];
  const [outcomes, longTurns] = await Promise.all([
    Promise.all(expected.map(async (wanted) => ({ wanted, result: await unmarkedCompactions(wanted.message) }))),
    longTurnsAfterCompaction(),
  ]);
  report.longTurns = longTurns;
  if (longTurns.errors.length > 0) report.failures.push(`Long turns gave the errors ${longTurns.errors.join()}.`);
  if (longTurns.compactions !== 3)
    report.failures.push(`The chat with long turns got ${longTurns.compactions} compactions, not 3.`);
  report.unmarked = outcomes.map(({ result }) => result);
  for (const { wanted, result } of outcomes) {
    const { message, statuses, errors: codes } = wanted;
    if (result.statuses.join() !== statuses.join() || result.errors.join() !== codes.join())
      report.failures.push(`${message} gave ${result.statuses.join()} with errors ${result.errors.join() || "none"}.`);
    if (statuses.includes("completed") && result.compactionsAfterNextTurn !== 0)
      report.failures.push(`${message} showed one more compaction after the next turn.`);
    if (result.showsSummary) report.failures.push(`${message} showed the summary as a message.`);
  }

  const restart = await contextAcrossRestarts();
  report.restart = restart;
  if (restart.before?.usedTokens !== COMPACTED_TOKENS) report.failures.push("There was no context size to keep.");
  if (!isDeepStrictEqual(restart.after, restart.before))
    report.failures.push("The context size changed after a restart.");
  if (restart.uncountedAfter) report.failures.push("The size from before a compaction shows after a restart.");
  if (!isDeepStrictEqual(restart.afterIdleStop, restart.before))
    report.failures.push("The context size changed when the idle OpenCode stopped after a restart.");
  if (restart.afterNewChat || restart.afterNewChatAndRestart)
    report.failures.push("A new chat shows the context size of the chat before it.");

  const noOpRestart = await noOpAfterRestart();
  report.noOpRestart = noOpRestart;
  if (noOpRestart.statuses.join() !== "completed,completed" || noOpRestart.errors.length > 0)
    report.failures.push(
      `After a restart, compactions with nothing to compact ended as ${noOpRestart.statuses.join()} with errors ${noOpRestart.errors.join() || "none"}.`,
    );
  if (noOpRestart.sizeAfterRestart !== COMPACTED_TOKENS || noOpRestart.sizeAfterSecondRestart !== COMPACTED_TOKENS)
    report.failures.push("A compaction with nothing to compact lost the saved context size.");

  report.noWindow = await compactionsWithNoWindow();
  const { usage, automaticCompactions, manual: manualWithNoWindow } = report.noWindow;
  if (usage?.usedTokens !== 180_000 || usage.windowTokens !== 200_000 || !usage.estimated)
    report.failures.push(`OpenCode 1 with no window shows ${JSON.stringify(usage)}, not an estimate.`);
  if (usage?.autoCompactAt !== null || automaticCompactions !== 0)
    report.failures.push(`An assumed window started ${automaticCompactions} automatic compactions.`);
  if (report.noWindow.outgrownUsage !== null)
    report.failures.push("A chat above the assumed window still shows a size.");
  if (report.noWindow.outgrownAfterCompaction?.usage !== null)
    report.failures.push("A chat above the assumed window shows a size after a compaction.");
  if (report.noWindow.compactionsAfterSwitch !== 0)
    report.failures.push("The window of the earlier model started a compaction after a switch to an unknown window.");
  if (manualWithNoWindow !== "completed")
    report.failures.push(`Compact now with an assumed window ${manualWithNoWindow}.`);

  await restartService(undefined, SLOW_START_LIMIT_MS);
  const timedOut = sourceText("error.backend.contextCompactionTimedOut");
  const slowCases = [
    { model: "ollama/slow", summaryMs: 5_000, statuses: ["completed"], errors: [] },
    { model: "ollama/slow:cloud", summaryMs: 5_000, statuses: ["failed"], errors: [timedOut] },
    { model: "opencode/big-pickle", summaryMs: 5_000, statuses: ["failed"], errors: [timedOut] },
    {
      model: "ollama/slow",
      summaryMs: 60_000,
      statuses: ["failed", "failed"],
      errors: [timedOut, timedOut, sourceText("error.backend.contextCompactionStoppedLocal")],
    },
  ];
  report.slowModels = await Promise.all(
    slowCases.map(({ model, summaryMs, statuses }) => slowModelCompactions(model, summaryMs, statuses.length)),
  );
  if (!isDeepStrictEqual(report.slowModels, slowCases))
    report.failures.push("A slow compaction did not get the time limit of its model.");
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
