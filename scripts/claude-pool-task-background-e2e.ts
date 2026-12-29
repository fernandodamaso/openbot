import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  type AgentBackupModelChoice,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  defaultProviderModel,
  WORKFLOW_BUILDER_AGENT_ID,
} from "@openbot/contracts/ipc";
import { CLAUDE_API_KEY_ACCOUNT_ID } from "@openbot/contracts/team-protocol/claude-api-key-v1";
import { TRANSLATED_LOCALES } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import { localizeSourceText } from "@openbot/i18n/source-languages";
import { userErrorMessage } from "@openbot/user-errors";
import { Effect } from "effect";
import type { BackgroundMoveCause } from "../src/backend/agent-client";
import type { AgentCliInfo } from "../src/backend/cli";
import { CLAUDE_CLI_API_KEY_ACCOUNT_TYPE, getString, type ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import { NO_PROVIDER_CREDENTIALS } from "../src/backend/provider-drivers";
import type { WorkflowTools } from "../src/backend/workflows/workflow-tools";
import { readJsonLines } from "./complete-lines";
import { ClaudeStandIn } from "./provider-fakes/agent-stand-in";
import { claudeProgram } from "./provider-fakes/claude-program";
import { idleAgentBrowser as browser, unusedInCheck } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-pool-task-background-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-claude-pool-task-background-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const processLog = join(root, "claude-processes.jsonl");
const CLAUDE_MODEL = defaultProviderModel("claude");
const EXTRA_MODEL = "claude-opus-5-5";
const BACKGROUND = "START-BACKGROUND-WORK";
const HOLD = "HOLD-TURN";
const INSTALLED = "9.0.0";
const NEWER = "9.0.1";
const LIMIT_RESETS_AT = Math.ceil(Date.now() / 60_000) * 60 + 3 * 3_600;

process.env.HOME = home;
delete process.env.OPENBOT_CLAUDE_PATH;
process.env.PATH = (process.env.PATH ?? "")
  .split(delimiter)
  .filter((folder) => folder && !existsSync(join(folder, "claude")))
  .join(delimiter);
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { ClaudeAgentClient } = await import("../src/backend/claude-client");
const { ProviderAccountStore } = await import("../src/backend/agent/provider-account-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { chatFailureReason } = await import("../src/backend/messaging/messaging-types");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const standInClaude = (version: string) =>
  claudeProgram({
    version,
    body: `if (args[0] === "auth") process.exit(0);
const sessionId = option("--resume") ?? option("--session-id") ?? randomUUID();
const log = (entry) => fs.appendFileSync(${JSON.stringify(processLog)}, JSON.stringify({ pid: process.pid, ...entry }) + "\\n");
log({ event: "start", version: "${version}", sessionId, configDir: process.env.CLAUDE_CONFIG_DIR ?? null });
let exited = false;
const exit = (reason) => {
  if (exited) return;
  exited = true;
  log({ event: "exit", reason });
  process.exit(0);
};
process.on("SIGTERM", () => exit("SIGTERM"));
const say = (text) =>
  write({ type: "assistant", message: { id: "msg_" + process.pid + "_" + randomUUID(), type: "message", role: "assistant",
    model: ${JSON.stringify(CLAUDE_MODEL)}, content: [{ type: "text", text }], stop_reason: null,
    usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
const answer = (text) => {
  say(text);
  write({ type: "result", subtype: "success", is_error: false, result: text, session_id: sessionId, uuid: randomUUID(),
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] });
};
const accountName = process.env.CLAUDE_CONFIG_DIR ? require("node:path").basename(process.env.CLAUDE_CONFIG_DIR) : "default";
const refuse = () => {
  const text = "You've hit your 5-hour limit";
  const info = { status: "rejected", rateLimitType: "five_hour", resetsAt: ${LIMIT_RESETS_AT} };
  write({ type: "rate_limit_event", rate_limit_info: info, session_id: sessionId, uuid: randomUUID() });
  write({ type: "assistant", error: "rate_limit", api_error: "usage_limit_reached", api_error_params: { rate_limit_info: info },
    message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model: ${JSON.stringify(CLAUDE_MODEL)},
      content: [{ type: "text", text }], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } },
    parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID() });
  write({ type: "result", subtype: "success", is_error: true, result: text, session_id: sessionId, uuid: randomUUID(),
    duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 },
    permission_denials: [] });
};
const hold = (name, text) => {
  log({ event: "held", name });
  say("Working.");
  const held = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(root)} + "/release-" + name)) return;
    clearInterval(held);
    log({ event: "released", name });
    answer(text);
  }, 25);
};
let background = null;
let finished = false;
setInterval(() => {
  if (!background || finished || !fs.existsSync(${JSON.stringify(root)} + "/finish-" + process.pid)) return;
  finished = true;
  write({ type: "system", subtype: "task_notification", task_id: "bg-" + process.pid, status: "completed",
    summary: "Done.", output_file: "", session_id: sessionId, uuid: randomUUID() });
  write({ type: "system", subtype: "background_tasks_changed", tasks: [], session_id: sessionId, uuid: randomUUID() });
  log({ event: "background-ended" });
  if (background.includes(${JSON.stringify(`${BACKGROUND} and ${HOLD}`)})) hold("background", "Background work done.");
  else answer("Background work done.");
}, 25).unref();
const turn = (message) => {
  const line = JSON.stringify(message);
  if (line.includes(${JSON.stringify(BACKGROUND)}) && !background) {
    background = line;
    log({ event: "background-started", text: line });
    const task = { task_id: "bg-" + process.pid, task_type: "local_bash", description: "Build in " + process.pid };
    write({ type: "system", subtype: "task_started", ...task, is_backgrounded: true, session_id: sessionId, uuid: randomUUID() });
    answer("Started.");
    write({ type: "system", subtype: "background_tasks_changed", tasks: [task], session_id: sessionId, uuid: randomUUID() });
    return;
  }
  if (fs.existsSync(${JSON.stringify(root)} + "/limit-" + accountName)) return refuse();
  const held = new RegExp(${JSON.stringify(`${HOLD}:([a-z]+)`)}).exec(line);
  if (held) return hold(held[1], "Done.");
  log({ event: "answered", text: line });
  answer("Done.");
};`,
    onEnd: 'exit("stdin");',
  });

const flag = (kind: "limit" | "signed-out", account: string) => join(root, `${kind}-${account}`);

let signedInEmail: string | null = "claude@example.com";
let savedKey: string | null = null;
let firstAccountType = "claude";
let withoutExtraModel: string | null = null;

class AccountStandIn extends ClaudeStandIn {
  readonly accountName: string;

  constructor(cli: AgentCliInfo, accountEnvironment?: Readonly<Record<string, string>>) {
    super(
      new ClaudeAgentClient(
        cli,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        accountEnvironment && (() => accountEnvironment),
      ),
      CLAUDE_MODEL,
    );
    this.accountName = basename(accountEnvironment?.CLAUDE_CONFIG_DIR ?? DEFAULT_PROVIDER_ACCOUNT_ID);
  }

  readonly workedSessions = new Set<string>();

  runsBackgroundWork = () => this.real.runsBackgroundWork();

  unfinishedBackgroundWork = (threadId: string, cause: BackgroundMoveCause) =>
    this.real.unfinishedBackgroundWork(threadId, cause);

  crash(): void {
    Effect.runFork(this.real.stop());
    this.emit("exit", new Error("Claude session stream ended unexpectedly."));
  }

  holdsBackgroundWork(threadId: string) {
    return this.real.holdsBackgroundWork(threadId);
  }

  override request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>, timeoutMs?: number) {
    const session = method === "turn/start" ? getString(params, "threadId") : undefined;
    if (session) this.workedSessions.add(session);
    if (this.running && method === "account/read")
      return providerSync(() =>
        decoder({
          account: existsSync(flag("signed-out", this.accountName))
            ? null
            : {
                type: this.accountName === DEFAULT_PROVIDER_ACCOUNT_ID ? firstAccountType : "claude",
                email: signedInEmail,
              },
        }),
      );
    if (this.running && method === "account/rateLimits/read")
      return providerSync(() =>
        decoder({ rateLimits: { limitId: "claude", primary: null, secondary: null }, rateLimitsByLimitId: null }),
      );
    if (this.running && method === "model/list")
      return providerSync(() =>
        decoder({
          data: [
            { model: CLAUDE_MODEL, displayName: "Claude" },
            ...(this.accountName === withoutExtraModel ? [] : [{ model: EXTRA_MODEL, displayName: "Opus" }]),
          ],
        }),
      );
    return super.request(method, params, decoder, timeoutMs);
  }
}

interface ProcessEntry {
  pid: number;
  event: "start" | "exit" | "background-started" | "background-ended" | "held" | "released" | "answered";
  version?: string;
  name?: string;
  text?: string;
  sessionId?: string;
  configDir?: string | null;
}

interface Step {
  name: string;
  account: string;
  passed: boolean;
}

const report: { steps: Step[]; processes: ProcessEntry[]; passed: boolean; texts?: string[]; error?: string } = {
  steps: [],
  processes: [],
  passed: false,
};

const entries = () => readJsonLines<ProcessEntry>(processLog);

function live(): number[] {
  const exited = new Set(entries().flatMap((entry) => (entry.event === "exit" ? [entry.pid] : [])));
  return entries()
    .filter((entry) => entry.event === "start" && !exited.has(entry.pid))
    .map((entry) => entry.pid);
}

async function installClaude(version: string): Promise<string> {
  const folder = join(root, "runtimes", version);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "claude"), standInClaude(version), { mode: 0o755 });
  return join(folder, "claude");
}

const installedClaude = await installClaude(INSTALLED);
const accounts = new ProviderAccountStore(
  join(userData, "openbot-provider-accounts-v1.json"),
  join(root, "provider-accounts"),
);
await runCauseEffect(accounts.load());
const second = await runCauseEffect(accounts.create("claude"));
assert.ok(second, "The second Claude account was not created.");
withoutExtraModel = second.id;
const third = await runCauseEffect(accounts.create("claude"));
assert.ok(third, "The third Claude account was not created.");
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const claudeClients: AccountStandIn[] = [];
const workflowTools: WorkflowTools = {
  list: unusedInCheck,
  listWithGraphs: unusedInCheck,
  get: () =>
    Effect.succeed({
      summary: { id: "leads", title: "Lead form", steps: 0, updatedAt: "2026-12-25T00:00:00.000Z", lastRun: null },
      revision: 1,
      graph: { nodes: [], edges: [], strokes: [] },
      triggers: [],
    }),
  create: unusedInCheck,
  rename: unusedInCheck,
  remove: unusedInCheck,
  saveGraph: unusedInCheck,
  startRun: unusedInCheck,
  requestRuns: () => [],
  agentRunWorks: () => false,
  runStep: unusedInCheck,
  runs: unusedInCheck,
  run: unusedInCheck,
  stepSettings: unusedInCheck,
  runGraph: unusedInCheck,
  stepRanAs: unusedInCheck,
  stepWait: unusedInCheck,
  giveAnswer: unusedInCheck,
  githubAccess: unusedInCheck,
};
const agents = new AgentService({
  store,
  mailbox,
  browser,
  providerAccounts: accounts,
  preferredProvider: "claude",
  credentials: {
    ...NO_PROVIDER_CREDENTIALS,
    apiKey: (provider) => (provider === "claude" ? savedKey : null),
    accountKeys: { get: () => null, set: () => Effect.void },
  },
  workflowTools: () => workflowTools,
  bundledExecutables: { claude: installedClaude },
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "claude"),
  clientFactory: (_provider, cli, _confinement, accountEnvironment) => {
    const client = new AccountStandIn(cli, accountEnvironment);
    claudeClients.push(client);
    return client;
  },
});

const accountOf = (agentId: string) => store.get(agentId)?.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID;
const idle = (agentId: string) =>
  agents
    .listQueue(agentId)
    .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status));

function step(name: string, agentId: string, check: () => void): void {
  const entry: Step = { name, account: accountOf(agentId), passed: false };
  report.steps.push(entry);
  check();
  entry.passed = true;
}

async function create(name: string) {
  const agent = await runCauseEffect(
    agents.createAgent({
      name,
      description: name,
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage: "Hello.",
      provider: "claude",
      model: CLAUDE_MODEL,
    }),
  );
  await waitFor(`${name}'s first turn to end`, () => idle(agent.id));
  return agent.id;
}

async function send(agentId: string, text: string) {
  const receipt = await runCauseEffect(agents.sendMessage({ agentId, text }));
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, "The message has no delivery.");
  const status = await waitFor("the message to end", () => {
    const value = mailbox.getDelivery(deliveryId)?.delivery.status;
    return value === "completed" || value === "failed" || value === "interrupted" ? value : null;
  });
  assert.equal(status, "completed", mailbox.getDelivery(deliveryId)?.delivery.error ?? status);
}

const claudeAccount = (accountId: string) =>
  agents
    .getStatus()
    .providers?.find((row) => row.id === "claude")
    ?.accounts?.find((account) => account.id === accountId);

async function failedSend(agentId: string, text: string): Promise<string> {
  const receipt = await runCauseEffect(agents.sendMessage({ agentId, text }));
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, "The message has no delivery.");
  const delivery = await waitFor(`"${text}" to fail`, () => {
    const value = mailbox.getDelivery(deliveryId)?.delivery;
    return value && ["failed", "completed", "interrupted"].includes(value.status) ? value : null;
  });
  assert.equal(delivery.status, "failed");
  assert.equal(accountOf(agentId), DEFAULT_PROVIDER_ACCOUNT_ID);
  return delivery.error ?? "";
}

async function failedChannelTask(agentId: string): Promise<string> {
  const channelId = randomUUID();
  const author = { id: "local", name: "Alex" };
  const operation = () => ({ channelId, operationId: randomUUID() });
  const draft = { name: "Pool", title: "", instructions: "", leadAgentId: agentId, members: [{ agentId }] };
  await runCauseEffect(agents.channels.command({ ...operation(), type: "save", draft }, author));
  const target = { recipientAgentId: agentId, replyToMessageId: null, attachmentDraftIds: [] };
  await runCauseEffect(agents.channels.command({ ...operation(), type: "send", text: "Work.", ...target }, author));
  const assignment = await waitFor("the channel work to fail", () =>
    agents.channels.store.assignments(channelId).find((entry) => {
      const status = entry.deliveryId ? mailbox.getDelivery(entry.deliveryId)?.delivery.status : null;
      return status === "failed";
    }),
  );
  return JSON.stringify([assignment, agents.channels.store.tasks(channelId)]);
}

async function leftOutSteps(secondId: string, thirdId: string) {
  const pool = (leftOut: string[]) => runCauseEffect(agents.setProviderAccountPool("claude", true, leftOut));
  const author = { id: "local", name: "Alex" };
  const operation = (channelId: string) => ({ channelId, operationId: randomUUID() });
  const holds = (entry: ProcessEntry, text: string) =>
    entry.text?.includes(text) === true && !entry.text.includes("Answer format");
  const newest = (text: string) => entries().findLast((entry) => holds(entry, text));
  const accountOfProcess = (pid: number | undefined) => {
    const folder = entries().find((entry) => entry.event === "start" && entry.pid === pid)?.configDir;
    return folder ? basename(folder) : DEFAULT_PROVIDER_ACCOUNT_ID;
  };
  const begun = (text: string) =>
    waitFor(`"${text}" to start`, () =>
      entries().find((entry) => entry.event === "background-started" && holds(entry, text)),
    );
  const continued = (text: string) =>
    waitFor(`"${text}" to continue on the pool account`, () => {
      const entry = newest(text);
      return entry && accountOfProcess(entry.pid) === secondId ? entry : null;
    });
  await runCauseEffect(agents.setProviderAccountPool("claude", false, []));
  const chat = await create("Chat");
  const tasks = await create("Tasks");
  const member = await create("Member");
  const busy = await create("Busy");
  const both = await create("Both");
  const pinned = await create("Pinned");
  const queued = await create("Queued");
  await pool([secondId, thirdId]);
  await runCauseEffect(agents.updateAgent({ agentId: pinned, providerAccountId: DEFAULT_PROVIDER_ACCOUNT_ID }, pinned));
  assert.equal(store.get(pinned)?.pinnedAccountId, DEFAULT_PROVIDER_ACCOUNT_ID);

  await send(chat, `${BACKGROUND} build-chat`);
  const task = await runCauseEffect(agents.startTask({ agentId: tasks, text: `${BACKGROUND} build-task` }));
  const channelId = randomUUID();
  const say = (text: string) =>
    runCauseEffect(
      agents.channels.command(
        {
          ...operation(channelId),
          type: "send",
          text,
          recipientAgentId: member,
          replyToMessageId: null,
          attachmentDraftIds: [],
        },
        author,
      ),
    );
  const draft = { name: "Left out", title: "", instructions: "", leadAgentId: member, members: [{ agentId: member }] };
  await runCauseEffect(agents.channels.command({ ...operation(channelId), type: "save", draft }, author));
  await say(`${BACKGROUND} build-channel`);
  await send(busy, `${BACKGROUND} build-busy`);
  await send(both, `${BACKGROUND} both-chat`);
  const bothTask = await runCauseEffect(agents.startTask({ agentId: both, text: `${BACKGROUND} both-task` }));
  await Promise.all(["both-chat", "both-task"].map(begun));
  await send(pinned, `${BACKGROUND} build-pinned`);
  const names = ["build-chat", "build-task", "build-channel", "build-busy", "build-pinned"];
  const [chatWork, taskWork, channelWork, busyWork, pinnedWork] = await Promise.all(names.map(begun));
  assert.ok(chatWork && taskWork && channelWork && busyWork && pinnedWork);
  await waitFor("the first turns to end", () => [tasks, member, both].every(idle));
  await send(queued, `${BACKGROUND} build-queued`);
  const queuedWork = await begun("build-queued");
  await runCauseEffect(agents.updateAgent({ agentId: queued, providerAccountId: thirdId }));
  step("an account change of the user waits for the background work", queued, () => {
    assert.equal(accountOf(queued), DEFAULT_PROVIDER_ACCOUNT_ID);
    assert.equal(store.get(queued)?.pendingRuntime?.providerAccountId, thirdId);
  });

  await pool([DEFAULT_PROVIDER_ACCOUNT_ID, secondId, thirdId]);
  await send(chat, "Every account is left out.");
  step("background work continues when no pool account is ready", chat, () => {
    assert.equal(accountOf(chat), DEFAULT_PROVIDER_ACCOUNT_ID);
    assert.ok(live().includes(chatWork.pid), "The background work stopped with no account to move to.");
  });

  const running = send(busy, `${HOLD}:busy`);
  await waitFor("the held turn to run", () => entries().some((entry) => entry.name === "busy"));
  await pool([DEFAULT_PROVIDER_ACCOUNT_ID, thirdId]);
  await waitFor("the waiting change to apply", () => accountOf(queued) !== DEFAULT_PROVIDER_ACCOUNT_ID);
  await waitFor("the process on the left-out account to stop", () => !live().includes(queuedWork.pid));
  step("a waiting change does not keep an agent on a left-out account", queued, () => {
    assert.ok(!live().includes(queuedWork.pid), "The process on the left-out account still runs.");
  });
  const chatAgain = await continued("build-chat");
  const taskAgain = await continued("build-task");
  await Promise.all(["both-chat", "both-task"].map(continued));
  await waitFor("both threads to rest", () => idle(both));
  await send(both, "Next both-message.");
  step("a chat and a thread of one agent each continue once in one new session", both, () => {
    const onPool = (text: string) =>
      entries().filter((entry) => holds(entry, text) && accountOfProcess(entry.pid) === secondId);
    assert.equal(onPool("both-task").length, 1);
    assert.deepEqual([...new Set(onPool("both-").map(({ pid }) => pid))].length, 2);
    for (const threadId of [store.get(both)?.threadId ?? "", bothTask.threadId])
      assert.equal(store.database.listProviderSessions(threadId).length, 2);
  });
  await waitFor("the channel member to move", () => accountOf(member) === secondId);
  step("a chat with background work leaves a left-out account at once and continues", chat, () => {
    assert.equal(accountOf(chat), secondId);
    assert.ok(!live().includes(chatWork.pid), "The process on the left-out account still runs.");
    assert.match(chatAgain.text ?? "", /left the Claude account of this chat out of the account pool/u);
    assert.doesNotMatch(chatAgain.text ?? "", /SendMessage/u);
  });
  step("a thread with background work leaves a left-out account and continues", tasks, () => {
    assert.ok(!live().includes(taskWork.pid), "The process on the left-out account still runs.");
    assert.match(taskAgain.text ?? "", /left the Claude account of this chat out of the account pool/u);
    assert.equal(
      entries().find((entry) => entry.event === "start" && entry.pid === taskAgain.pid)?.sessionId,
      store.database.listProviderSessions(task.threadId).find((session) => session.state === "active")
        ?.externalSessionId,
    );
  });
  step("a running turn ends before the agent leaves a left-out account", busy, () => {
    assert.equal(accountOf(busy), DEFAULT_PROVIDER_ACCOUNT_ID);
    assert.ok(live().includes(busyWork.pid), "The running turn stopped.");
  });
  writeFileSync(join(root, "release-busy"), "");
  await running;
  await continued("build-busy");
  await say("What is the state?");
  const channelAgain = await continued("What is the state?");
  step("a channel member learns at its next message what stopped", member, () => {
    assert.ok(!live().includes(channelWork.pid), "The process on the left-out account still runs.");
    assert.match(channelAgain.text ?? "", /left the Claude account of this chat out of the account pool/u);
  });
  step("an agent that chose the left-out account keeps it and its background work", pinned, () => {
    assert.equal(accountOf(pinned), DEFAULT_PROVIDER_ACCOUNT_ID);
    assert.ok(live().includes(pinnedWork.pid), "The background work of the pinned agent stopped.");
  });
  step("no background work wakes an agent on the left-out account", chat, () => {
    const moved = new Set([chatWork.pid, taskWork.pid, channelWork.pid, busyWork.pid]);
    assert.ok(!entries().some((entry) => moved.has(entry.pid) && entry.event === "background-ended"));
  });
  for (const pid of live()) writeFileSync(join(root, `finish-${pid}`), "");
  await waitFor("the continued work to end", () =>
    [chatAgain, taskAgain, pinnedWork].every(({ pid }) =>
      entries().some((entry) => entry.pid === pid && entry.event === "background-ended"),
    ),
  );
  await waitFor("the agents to be idle", () => [chat, tasks, member, busy, both, pinned].every(idle));
}

async function ownProcessSteps(accountId: string) {
  await runCauseEffect(agents.setProviderAccountPool("claude", false, []));
  const owner = await create("Owner");
  await runCauseEffect(agents.updateAgent({ agentId: owner, providerAccountId: accountId }));
  await send(owner, "Use the second account.");
  const answeredBy = (text: string) =>
    entries().find(
      (entry) => entry.event === "start" && entries().some((e) => e.pid === entry.pid && e.text?.includes(text)),
    );
  const works = (taskId: string) => agents.readTask(owner, taskId).activeTurnId !== null;
  const heldTask = async (name: string, text = `${HOLD}:${name}`, model?: AgentBackupModelChoice) => {
    const task = await runCauseEffect(agents.startTask({ agentId: owner, text, ...(model ? { model } : {}) }));
    await waitFor(`the ${name} thread to work`, () => works(task.id) && entries().some((entry) => entry.name === name));
    return task.id;
  };
  const release = async (name: string, taskId: string) => {
    writeFileSync(join(root, `release-${name}`), "");
    await waitFor(`the ${name} thread to end`, () => !works(taskId) && idle(owner));
  };
  const sharedProcess = () => claudeClients.find((client) => client.accountName === "default" && client.running);
  const holdOf = (agentId: string, taskId: string) =>
    agents.listTasks(agentId).tasks.find((task) => task.id === taskId)?.hold ?? null;

  const onFirst = { provider: "claude", model: CLAUDE_MODEL, providerAccountId: DEFAULT_PROVIDER_ACCOUNT_ID } as const;
  const onSecondAccount = await heldTask("account");
  const onFirstAccount = await heldTask("first", `${HOLD}:first`, onFirst);
  const sessionOf = (taskId: string) =>
    store.database.listProviderSessions(agents.readTask(owner, taskId).threadId ?? "").at(-1)?.externalSessionId ?? "";
  const processOf = (taskId: string) =>
    claudeClients.findLast((client) => client.running && client.workedSessions.has(sessionOf(taskId)));
  const secondProcess = processOf(onSecondAccount);
  step("threads on two accounts of one provider work at the same time", owner, () => {
    assert.ok(works(onSecondAccount) && works(onFirstAccount), "One thread waited for the other.");
    assert.ok(secondProcess, "The second account has no process.");
    assert.notEqual(secondProcess, processOf(onFirstAccount));
  });
  await send(owner, "Main chat beside both accounts.");
  step("the main chat works beside threads on two accounts", owner, () => {
    assert.ok(works(onSecondAccount) && works(onFirstAccount), "A thread stopped.");
  });

  await runCauseEffect(agents.stopTask({ agentId: owner, taskId: onFirstAccount }));
  await waitFor("the thread on the first account to stop", () => !works(onFirstAccount));
  step("Stop ends only the thread on its account", owner, () => {
    assert.ok(works(onSecondAccount), "Stop ended the thread on the other account.");
  });

  await runCauseEffect(
    agents.sendMessage({ agentId: owner, taskId: onFirstAccount, text: `${HOLD}:lost`, attachmentDraftIds: [] }),
  );
  await waitFor("the first account to work again", () => entries().some((entry) => entry.name === "lost"));
  secondProcess?.crash();
  await waitFor("the thread of the lost process to end", () => !works(onSecondAccount));
  step("a lost process ends only the work of its account", owner, () => {
    assert.ok(works(onFirstAccount), "The thread on the other account stopped.");
    const mine = agents.listTasks(owner).tasks.find((task) => task.id === onFirstAccount);
    assert.equal(mine?.state, "running");
  });
  await release("lost", onFirstAccount);
  step("the other account finishes its work after the loss", owner, () => {
    assert.equal(agents.listTasks(owner).tasks.find((task) => task.id === onFirstAccount)?.outcome, "completed");
  });

  const beforeMove = sessionOf(onFirstAccount);
  agents.setTaskModel({ agentId: owner, taskId: onFirstAccount, model: null });
  await runCauseEffect(
    agents.sendMessage({ agentId: owner, taskId: onFirstAccount, text: "After the move.", attachmentDraftIds: [] }),
  );
  await waitFor("the moved thread to answer", () => entries().some((entry) => entry.text?.includes("After the move.")));
  await waitFor("the moved thread to end", () => !works(onFirstAccount) && idle(owner));
  step("a thread that moves to the other account leaves no session on the first", owner, () => {
    const moved = answeredBy("After the move.");
    assert.notEqual(moved?.configDir ?? null, null, "The thread stayed on the first account.");
    const open = live().filter((pid) =>
      entries().some((entry) => entry.pid === pid && entry.event === "start" && entry.sessionId === beforeMove),
    );
    assert.ok(
      open.every((pid) => pid === moved?.pid),
      "The session is open in two processes.",
    );
  });

  const leaving = await heldTask("leaving");
  const leftProcess = processOf(leaving);
  assert.ok(leftProcess?.running);
  await release("leaving", leaving);
  await runCauseEffect(agents.updateAgent({ agentId: owner, providerAccountId: DEFAULT_PROVIDER_ACCOUNT_ID }));
  step("an agent that moves stops the process of the account that it left", owner, () => {
    assert.equal(leftProcess.running, false);
  });
  await runCauseEffect(agents.updateAgent({ agentId: owner, providerAccountId: accountId }));
  await send(owner, "Back on the second account.");

  const crashed = await heldTask("crash");
  signedInEmail = null;
  sharedProcess()?.crash();
  await waitFor("the shared Claude to come back", () => sharedProcess() && claudeAccount("default"));
  await waitFor("Claude to be ready", () => {
    const row = agents.getStatus().providers?.find((candidate) => candidate.id === "claude");
    return row?.state === "available";
  });
  await send(owner, "Main chat after the crash.");
  step("a message starts while a thread works after the shared Claude restarts", owner, () => {
    assert.ok(works(crashed), "The thread stopped.");
    assert.ok(
      !entries().some((entry) => entry.event === "released" && entry.name === "crash"),
      "The message waited for the thread.",
    );
  });
  await release("crash", crashed);
  await send(owner, "Main chat with no other work.");
  step("the agent moves to a new process when no thread works", owner, () => {
    assert.notEqual(answeredBy("Main chat with no other work.")?.pid, answeredBy("Main chat after the crash.")?.pid);
  });

  const signedInAgain = await heldTask("login");
  const signedInProcess = answeredBy("Main chat with no other work.")?.pid;
  const beforeSignIn = sharedProcess();
  signedInEmail = "other@example.com";
  await runCauseEffect(agents.connectProvider("claude", async () => {}));
  await waitFor("the first account's new sign-in", () => sharedProcess() !== beforeSignIn && sharedProcess());
  await waitFor("Claude to be ready", () => {
    const row = agents.getStatus().providers?.find((candidate) => candidate.id === "claude");
    return row?.state === "available" && row.connectionState === undefined;
  });
  await send(owner, "Main chat after the sign-in.");
  step("a message starts while a thread works after a new sign-in of the first account", owner, () => {
    assert.ok(works(signedInAgain), "The thread stopped.");
    assert.equal(answeredBy("Main chat after the sign-in.")?.pid, signedInProcess);
  });
  await release("login", signedInAgain);

  const updated = await runCauseEffect(agents.startTask({ agentId: owner, text: `${BACKGROUND} and ${HOLD}` }));
  await waitFor("the thread's turn to end", () => idle(owner) && !works(updated.id));
  const newerClaude = await installClaude(NEWER);
  await runCauseEffect(
    agents.updateProviderCli(
      "claude",
      () => Effect.succeed(newerClaude),
      new AbortController().signal,
      () => {},
    ),
  );
  for (const pid of live()) writeFileSync(join(root, `finish-${pid}`), "");
  await waitFor("the thread to work after the update", () => works(updated.id));
  await send(owner, "Main chat after the update.");
  step("a message starts while a thread works on the earlier Claude version", owner, () => {
    assert.ok(works(updated.id), "The thread stopped.");
    assert.equal(answeredBy("Main chat after the update.")?.version, INSTALLED);
    assert.ok(agents.runningExecutables().includes(installedClaude));
  });
  await release("background", updated.id);
  await send(owner, "Main chat on the new version.");
  step("the agent moves to the new Claude version when no thread works", owner, () => {
    assert.equal(answeredBy("Main chat on the new version.")?.version, NEWER);
    const onNewer = agents.runningExecutables().filter((path) => path === newerClaude);
    assert.equal(onNewer.length, 2, "the shared process and the agent's own process run the new version");
  });

  const neighbor = await create("Neighbor");
  const changed = await heldTask("settings");
  await runCauseEffect(agents.providerSpawnSettingsChanged("claude"));
  const waiting = send(owner, "Main chat with new variables.");
  const second = await runCauseEffect(agents.startTask({ agentId: owner, text: "Thread with new variables." }));
  const ownHold = await waitFor("the new work to wait", () => holdOf(owner, second.id));
  const neighborThread = await runCauseEffect(agents.startTask({ agentId: neighbor, text: "Neighbor thread." }));
  const neighborHold = await waitFor("the other agent to wait", () => holdOf(neighbor, neighborThread.id));
  step("only an agent that waits for the provider restart says so", owner, () => {
    assert.equal(ownHold, "agent-busy");
    assert.equal(neighborHold, "agent-restarting");
  });
  await release("settings", changed);
  await waiting;
  step("a message waits for the running thread when the variables changed", owner, () => {
    const order = entries();
    assert.ok(
      order.findIndex((entry) => entry.text?.includes("Main chat with new variables.")) >
        order.findIndex((entry) => entry.event === "released" && entry.name === "settings"),
    );
  });
}

async function signedOutPoolSteps(secondId: string, thirdId: string) {
  const pool = (leftOut: string[]) => runCauseEffect(agents.setProviderAccountPool("claude", true, leftOut));
  const refresh = () => runCauseEffect(agents.refreshProviders({ automatic: false }));
  await runCauseEffect(agents.setProviderAccountPool("claude", false, []));
  await refresh();
  await waitFor("the third account to connect", () => claudeAccount(thirdId)?.state === "connected");
  const lead = await create("Lead");
  const healthy = await create("Healthy");
  const limited = await create("Limited");
  const spent = await create("Spent");
  const chooseModel = (model: string) =>
    runCauseEffect(
      agents.setWorkflowBuilderRuntime({ workflowId: "leads", provider: "claude", model, reasoningEffort: "medium" }),
    );
  const useSecondAccount = () =>
    runCauseEffect(agents.updateAgent({ agentId: WORKFLOW_BUILDER_AGENT_ID, providerAccountId: secondId }));
  await sendToBuilder("Use the first account.");
  firstAccountType = CLAUDE_CLI_API_KEY_ACCOUNT_TYPE;
  await refresh();
  await useSecondAccount();
  await chooseModel(EXTRA_MODEL);
  const listed = await sendToBuilder("Use a model that the added account does not have.");
  step("Workflow chat leaves an added account that does not have the model", WORKFLOW_BUILDER_AGENT_ID, () => {
    assert.equal(listed.status, "completed", listed.error ?? undefined);
    assert.equal(accountOf(WORKFLOW_BUILDER_AGENT_ID), thirdId);
  });
  await useSecondAccount();
  await chooseModel(CLAUDE_MODEL);
  writeFileSync(flag("limit", secondId), "");
  const passed = await sendToBuilder("The first account runs on an API key.");
  step("Workflow chat passes over a first account that runs on an API key", WORKFLOW_BUILDER_AGENT_ID, () => {
    assert.equal(passed.status, "completed", passed.error ?? undefined);
    assert.equal(accountOf(WORKFLOW_BUILDER_AGENT_ID), thirdId);
  });
  firstAccountType = "claude";
  await refresh();
  const returned = await sendToBuilder("The first account has its plan again.");
  step("Workflow chat returns to the first account when it is ready again", WORKFLOW_BUILDER_AGENT_ID, () => {
    assert.equal(returned.status, "completed", returned.error ?? undefined);
    assert.equal(accountOf(WORKFLOW_BUILDER_AGENT_ID), DEFAULT_PROVIDER_ACCOUNT_ID);
  });
  writeFileSync(flag("signed-out", DEFAULT_PROVIDER_ACCOUNT_ID), "");
  await refresh();
  await waitFor("the default account to sign out", () => claudeAccount("default")?.state === "signed-out");
  await pool([]);
  await send(healthy, "Use the pool.");
  step("a signed-out pool agent moves to an account that is ready", healthy, () =>
    assert.notEqual(accountOf(healthy), DEFAULT_PROVIDER_ACCOUNT_ID),
  );
  await runCauseEffect(agents.setProviderAccountPool("claude", false, []));
  const moved = await sendToBuilder("Pool off.");
  step("Workflow chat moves to a ready plan account without a pool", WORKFLOW_BUILDER_AGENT_ID, () => {
    assert.equal(moved.status, "completed", moved.error ?? undefined);
    assert.ok([secondId, thirdId].includes(accountOf(WORKFLOW_BUILDER_AGENT_ID)));
  });

  for (const [agentId, account] of [
    [limited, secondId],
    [spent, thirdId],
  ] as const) {
    writeFileSync(flag("limit", account), "");
    await runCauseEffect(agents.updateAgent({ agentId, providerAccountId: account }));
    await runCauseEffect(agents.sendMessage({ agentId, text: "Reach the limit." }));
    await waitFor("an added account to reach its limit", () =>
      agents.getRuntimeSnapshot().usageLimits?.some((limit) => limit.agentId === agentId && limit.resetsAt !== null),
    );
  }
  const texts: string[] = [];
  const explain = async (name: string, leftOut: string[], expected: RegExp) => {
    await pool(leftOut);
    const text = await failedSend(lead, name);
    texts.push(text);
    step(name, lead, () => assert.match(text, expected));
  };
  const utc = new Date((LIMIT_RESETS_AT + 60) * 1_000).toISOString().replace("T", " ").slice(0, 16);
  await explain(
    "a signed-out pool agent names left-out accounts",
    [secondId, thirdId],
    /^Account 1 of Claude is signed out\. Every other account is left out of the pool\./u,
  );
  await explain(
    "a signed-out pool agent names the usage limit and its reset time",
    [],
    new RegExp(
      `^Account 1 of Claude is signed out\\. Every other account is at its usage limit\\..*after ${utc} UTC\\.$`,
      "u",
    ),
  );
  step("the limit of another account is not saved for the signed-out account", lead, () =>
    assert.ok(!agents.getRuntimeSnapshot().usageLimits?.some((limit) => limit.agentId === lead)),
  );
  await explain(
    "a signed-out pool agent names both reasons",
    [thirdId],
    /The other accounts are left out of the pool or at their usage limit\./u,
  );
  await runCauseEffect(agents.renameProviderAccount("claude", DEFAULT_PROVIDER_ACCOUNT_ID, "Weekly limit resets soon"));
  await explain(
    "an account name that reads like a limit does not queue the message again",
    [],
    /^The Claude account "Weekly limit resets soon" is signed out\./u,
  );
  await runCauseEffect(agents.renameProviderAccount("claude", DEFAULT_PROVIDER_ACCOUNT_ID, "W".repeat(60)));
  await explain("a long account name is cut", [], /^The Claude account "W{39}…" is signed out\./u);
  await runCauseEffect(agents.renameProviderAccount("claude", DEFAULT_PROVIDER_ACCOUNT_ID, "ana@example.com"));
  await explain("an account name with an email address is not shown", [], /^Account 1 of Claude is signed out\./u);
  step("WhatsApp keeps its sign-in text", lead, () =>
    assert.equal(chatFailureReason(texts.at(-1)), "Your Claude sign-in expired. Sign in again to continue."),
  );
  const channelText = await failedChannelTask(lead);
  step("a channel shows the same reason", lead, () =>
    assert.match(channelText, /Every other account is at its usage/u),
  );

  assert.ok(await runCauseEffect(accounts.create("claude")), "The unchecked Claude account was not created.");
  await explain(
    "an account that is not connected gives the neutral reason",
    [],
    /No other account in the pool is ready\./u,
  );

  await runCauseEffect(agents.setProviderAccountPool("claude", false, []));
  const alone = await failedSend(lead, "Pool off.");
  step("without a pool the sign-in text stays the same", lead, () =>
    assert.equal(alone, "Connect Claude to continue."),
  );

  step("each language shows a full text with the local reset time", lead, () => {
    for (const locale of TRANSLATED_LOCALES)
      for (const text of texts) {
        const shown = userErrorMessage(text, "fallback", locale);
        assert.ok(shown.length <= 300, `${locale}: ${shown.length} characters`);
        assert.ok(!shown.includes(`${utc} UTC`), `${locale}: ${shown}`);
        assert.ok(locale === "en" || shown !== text, `${locale} shows English.`);
        assert.equal(shown, localizeSourceText(text, locale));
      }
  });
  report.texts = texts;
}

async function sendToBuilder(text: string) {
  const task = await runCauseEffect(agents.sendWorkflowBuilder({ workflowId: "leads", text }));
  return waitFor(`the Workflow chat message "${text}" to end`, () => {
    const sent = agents
      .readTask(WORKFLOW_BUILDER_AGENT_ID, task.id)
      .messages.find((entry) => entry.text.includes(text));
    const delivery = sent && mailbox.getDelivery(sent.id)?.delivery;
    return delivery && ["completed", "failed", "interrupted"].includes(delivery.status) ? delivery : null;
  });
}

async function builderKeySteps(limitedIds: readonly string[]) {
  const ended = await runCauseEffect(accounts.create("claude"));
  assert.ok(ended, "The signed-out Claude account was not created.");
  writeFileSync(flag("signed-out", ended.id), "");
  await runCauseEffect(
    agents.changeProviderCredential("claude", () =>
      Effect.sync(() => {
        savedKey = "sk-ant-e2e-builder";
      }),
    ),
  );
  const claudeReady = () =>
    agents.getStatus().providers?.some((row) => row.id === "claude" && row.state === "available");
  const keyWaits = () =>
    claudeReady() &&
    claudeAccount(DEFAULT_PROVIDER_ACCOUNT_ID)?.state === "signed-out" &&
    claudeAccount(CLAUDE_API_KEY_ACCOUNT_ID)?.state === "connected";
  const spare = await waitFor(
    "the unchecked account and the key account to connect",
    () =>
      keyWaits() &&
      accounts
        .list("claude")
        .find(
          ({ id }) =>
            ![...limitedIds, CLAUDE_API_KEY_ACCOUNT_ID].includes(id) && claudeAccount(id)?.state === "connected",
        ),
  );
  const returnToOwnAccount = () =>
    runCauseEffect(agents.updateAgent({ agentId: WORKFLOW_BUILDER_AGENT_ID, providerAccountId: null }));
  await returnToOwnAccount();
  const moved = await sendToBuilder("One plan account is ready.");
  step("Workflow chat passes over accounts at their limit and the API key", WORKFLOW_BUILDER_AGENT_ID, () => {
    assert.equal(moved.status, "completed", moved.error ?? undefined);
    assert.equal(accountOf(WORKFLOW_BUILDER_AGENT_ID), spare.id);
  });

  await waitFor("the added account to sign out", () => claudeAccount(ended.id)?.state === "signed-out");
  await runCauseEffect(agents.updateAgent({ agentId: WORKFLOW_BUILDER_AGENT_ID, providerAccountId: ended.id }));
  const left = await sendToBuilder("The added account is signed out.");
  step("Workflow chat leaves an added account that is signed out", WORKFLOW_BUILDER_AGENT_ID, () => {
    assert.equal(left.status, "completed", left.error ?? undefined);
    assert.equal(accountOf(WORKFLOW_BUILDER_AGENT_ID), spare.id);
  });

  await returnToOwnAccount();
  await runCauseEffect(agents.removeProviderAccount("claude", spare.id));
  await waitFor("Claude to be ready with the limited accounts", keyWaits);
  const limited = await sendToBuilder("Plan accounts at their limit.");
  step("Workflow chat uses no API key while the plan accounts are at their limit", WORKFLOW_BUILDER_AGENT_ID, () => {
    assert.equal(limited.status, "failed");
    assert.equal(accountOf(WORKFLOW_BUILDER_AGENT_ID), DEFAULT_PROVIDER_ACCOUNT_ID);
  });

  for (const id of limitedIds) await runCauseEffect(agents.removeProviderAccount("claude", id));
  await waitFor("Claude to be ready with only the key account", keyWaits);
  await runCauseEffect(agents.updateAgent({ agentId: WORKFLOW_BUILDER_AGENT_ID, providerAccountId: ended.id }));
  const refused = await sendToBuilder("Only the key is connected.");
  step("Workflow chat does not use the API key by itself and says how to use it", WORKFLOW_BUILDER_AGENT_ID, () => {
    assert.equal(refused.status, "failed");
    assert.equal(accountOf(WORKFLOW_BUILDER_AGENT_ID), DEFAULT_PROVIDER_ACCOUNT_ID);
    assert.equal(refused.error, sourceText("error.provider.workflowChatClaudeKey"));
    for (const locale of TRANSLATED_LOCALES)
      assert.equal(userErrorMessage(refused.error, "fallback", locale), localizeSourceText(refused.error, locale));
  });

  await waitFor("Claude to be ready for Disconnect", keyWaits);
  await runCauseEffect(agents.signOutProvider("claude"));
  const continued = await sendToBuilder("After Disconnect.");
  step("Workflow chat uses the API key after Disconnect", WORKFLOW_BUILDER_AGENT_ID, () => {
    assert.equal(continued.status, "completed", continued.error ?? undefined);
    assert.equal(accountOf(WORKFLOW_BUILDER_AGENT_ID), CLAUDE_API_KEY_ACCOUNT_ID);
  });

  firstAccountType = CLAUDE_CLI_API_KEY_ACCOUNT_TYPE;
  await rm(flag("signed-out", DEFAULT_PROVIDER_ACCOUNT_ID), { force: true });
  await runCauseEffect(agents.refreshProviders({ automatic: false }));
  await waitFor("the first account to run on its own key", () => claudeAccount("default")?.state === "connected");
  await runCauseEffect(agents.updateAgent({ agentId: WORKFLOW_BUILDER_AGENT_ID, providerAccountId: ended.id }));
  const kept = await sendToBuilder("The first account runs on a key and no plan account is ready.");
  step("Workflow chat does not go back to a first account that runs on an API key", WORKFLOW_BUILDER_AGENT_ID, () => {
    assert.equal(kept.status, "failed");
    assert.equal(accountOf(WORKFLOW_BUILDER_AGENT_ID), ended.id);
  });
}

try {
  await runCauseEffect(agents.initialize());
  await waitFor("the second Claude account to connect", () =>
    agents
      .getStatus()
      .providers?.find((row) => row.id === "claude")
      ?.accounts?.some((candidate) => candidate.id === second.id && candidate.state === "connected"),
  );
  const worker = await create("Worker");
  const neighbor = await create("Neighbor");
  assert.equal(accountOf(worker), DEFAULT_PROVIDER_ACCOUNT_ID);
  assert.equal(accountOf(neighbor), DEFAULT_PROVIDER_ACCOUNT_ID);

  const task = await runCauseEffect(agents.startTask({ agentId: worker, text: `${BACKGROUND} in a task.` }));
  await waitFor("the task turn to end", () => idle(worker));
  const session = await waitFor("the task's provider session", () =>
    store.database.listProviderSessions(task.threadId).find((candidate) => candidate.state === "active"),
  );
  const started = await waitFor("the task's background work to start", () =>
    entries().find(
      (entry) =>
        entry.event === "start" &&
        entry.sessionId === session.externalSessionId &&
        entries().some((other) => other.pid === entry.pid && other.event === "background-started"),
    ),
  );
  assert.equal(accountOf(worker), DEFAULT_PROVIDER_ACCOUNT_ID);
  await runCauseEffect(accounts.setPool("claude", { leftOut: [third.id], strategy: "spread" }));

  await send(worker, "A new message in the main chat.");
  step("a pool move waits while a task runs background work", worker, () => {
    assert.equal(accountOf(worker), DEFAULT_PROVIDER_ACCOUNT_ID, "The agent moved while its task ran background work.");
    assert.ok(live().includes(started.pid), "The process of the task's background work stopped.");
  });

  writeFileSync(join(root, `finish-${started.pid}`), "");
  await waitFor("the background work to end", () =>
    entries().some((entry) => entry.pid === started.pid && entry.event === "background-ended"),
  );
  await waitFor("the task to settle", () => idle(worker));
  await waitFor("Claude's turn for the background result to end", () => {
    const conversation = agents.readTask(worker, task.id);
    return (
      conversation.activeTurnId === null && JSON.stringify(conversation.messages).includes("Background work done.")
    );
  });
  await waitFor("Claude to read the background result", async () => {
    for (const client of claudeClients)
      if (await runCauseEffect(client.holdsBackgroundWork(session.externalSessionId))) return false;
    return true;
  });
  await send(worker, "Another message after the background work.");
  step("the pool move runs after the background work ends", worker, () => {
    assert.equal(accountOf(worker), second.id, "The agent did not move after its background work ended.");
  });
  await leftOutSteps(second.id, third.id);
  await ownProcessSteps(second.id);
  await signedOutPoolSteps(second.id, third.id);
  await builderKeySteps([second.id, third.id]);
  report.passed = report.steps.every((entry) => entry.passed);
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  report.processes = entries();
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  for (const entry of report.steps) process.stdout.write(`${entry.passed ? "PASS" : "FAIL"} ${entry.name}\n`);
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
