import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_PROVIDERS, HOME_COMPUTER, isAgentRuntimeSnapshot } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { RUNNER_CHOICES_ROUTES } from "@openbot/contracts/team-protocol/runner-choices-v1";
import type { RunnerStartRequest } from "@openbot/contracts/team-protocol/runner-v1";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import type { ProviderIdleRelease } from "../src/backend/agent/provider-runtime";
import type { AgentService } from "../src/backend/agent-service";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { HostMemory } from "../src/backend/host-memory";
import { decodeRecordResponse, getRecord, getString } from "../src/backend/protocol";
import { StoredStateFailure } from "../src/backend/stored-state-effects";
import { HttpError } from "../src/main/team-api/http-error";
import { routeRunnerChoices } from "../src/main/team-api/route-runner-choices";
import { readJsonLines } from "./complete-lines";
import { answerMcp, json, mcpServerConfig, rpcRequest } from "./mcp-e2e-support";
import { claudeProgram, claudeTranscript } from "./provider-fakes/claude-program";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser, listenLocally, providerExited, refusalOf } from "./provider-fakes/host";
import { check, type Link, newLink, RUNNER_ID, report, runnerWorld, setLink, until } from "./runner-e2e-world";
import { waitFor, waitForIdle } from "./wait-for";

const realTimeout = globalThis.setTimeout;
const PERSON = { id: "local", name: "Alex" };
const MEMBER = { id: "member-remote", name: "Sam" };

const LIMIT = { message: "You've hit your usage limit. Try again later.", codexErrorInfo: "usageLimitExceeded" };
const SIGN_IN = { message: "401 Unauthorized", codexErrorInfo: "unauthorized" };
const BROKEN = { message: "The server had an error.", codexErrorInfo: "internalServerError" };
const NO_CREDITS = { message: "Your credit balance is too low to continue.", codexErrorInfo: "usageLimitExceeded" };
const BACKUP = "gpt-6-terra";

const program = (root: string) =>
  fakeCodexProgram({
    models: [
      { model: "gpt-6-luna", displayName: "GPT-6 Luna" },
      { model: BACKUP, displayName: "GPT-6 Terra" },
    ],
    logPath: join(root, "codex.jsonl"),
    setup: `
const fs = require("node:fs");
threads = process.pid * 1000;
turns = process.pid * 1000;
const onRunner = process.cwd().includes("/Runner/");
const lastTurns = new Map();
log({ pid: process.pid, cwd: process.cwd(), argv: process.argv.slice(2), noProxy: process.env.NO_PROXY });
const whenReleased = (step, run) => {
  if (fs.existsSync(${JSON.stringify(root)} + "/release-" + step)) return run();
  setTimeout(() => whenReleased(step, run), 15);
};`,
    onMessage: `if (message.method && message.id !== undefined) log({ method: message.method, pid: process.pid, instructions: message.params?.developerInstructions, processId: message.params?.processId, threadId: message.params?.threadId });`,
    cases: `
    case "account/read": return reply(message, !onRunner && fs.existsSync(${JSON.stringify(root)} + "/signed-out") ? { account: null, requiresOpenaiAuth: true } : { account: { type: "chatgpt", email: "codex@example.com" } });
    case "thread/compact/start": return reply(message, {});
    case "thread/archive": {
      const rollout = ${JSON.stringify(root)} + "/rollout-" + (onRunner ? "runner-" : "home-") + params.threadId;
      if (!fs.existsSync(rollout)) return write({ id: message.id, error: { code: -32600, message: "no rollout found for thread id " + params.threadId } });
      fs.rmSync(rollout);
      log({ archived: params.threadId, place: onRunner ? "runner" : "home" });
      return reply(message, {});
    }
    case "thread/turns/list": return reply(message, { data: fs.existsSync(${JSON.stringify(root)} + "/keeps-history") && lastTurns.has(params.threadId) ? [{ id: lastTurns.get(params.threadId), status: "completed", startedAt: 1 }] : [], nextCursor: null });
    case "thread/items/list": return reply(message, { data: [{ turnId: params.turnId, item: { type: "commandExecution", id: "command-kept", command: "make report-on-" + (onRunner ? "runner" : "home"), status: "completed", exitCode: 0, aggregatedOutput: "ok" } }], nextCursor: null });
    case "thread/read": return reply(message, { thread: { id: params.threadId, turns: [], path: process.env.CODEX_HOME + "/sessions/rollout-" + params.threadId + ".jsonl" } });
    case "thread/backgroundTerminals/list": return reply(message, { data: fs.existsSync(${JSON.stringify(root)} + "/command-ended") ? [] : [{ itemId: "command-1", processId: "41", command: "make" }] });
    case "thread/backgroundTerminals/terminate": return reply(message, { terminated: true });
    case "turn/steer": return reply(message, { turnId: params.expectedTurnId });
    case "turn/start": {
      const text = inputText(message);
      const step = [...text.matchAll(/STEP:([a-z0-9-]+)/g)].at(-1)?.[1] ?? "none";
      if (step.startsWith("slow-")) {
        log({ step, pid: process.pid, model: params.model });
        return whenReleased(step, () => finish(params.threadId, startTurn(message), "Result of " + step));
      }
      const turnId = startTurn(message);
      lastTurns.set(params.threadId, turnId);
      fs.writeFileSync(${JSON.stringify(root)} + "/rollout-" + (onRunner ? "runner-" : "home-") + params.threadId, "");
      log({ step, pid: process.pid, model: params.model, roots: params.runtimeWorkspaceRoots, steps: [...text.matchAll(/make report-on-([a-z]+)/g)].map((found) => found[1]), bigFiles: /<openbot_big_files>[^]*?<\\/openbot_big_files>/.exec(text)?.[0] });
      const place = onRunner ? "runner" : "home";
      const error = fs.existsSync(${JSON.stringify(root)} + "/limit-" + place) ? ${JSON.stringify(LIMIT)} : fs.existsSync(${JSON.stringify(root)} + "/refused-" + place) ? ${JSON.stringify(SIGN_IN)} : fs.existsSync(${JSON.stringify(root)} + "/broken-" + place) ? ${JSON.stringify(BROKEN)} : null;
      if (error) {
        write({ method: "error", params: { threadId: params.threadId, turnId, error, willRetry: false } });
        return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: turnId, status: "failed", error } } });
      }
      if (step === "spent") {
        write({ method: "item/completed", params: { threadId: params.threadId, turnId, item: { type: "commandExecution", id: "command-" + turnId, command: "make", status: "completed", exitCode: 0 } } });
        write({ method: "error", params: { threadId: params.threadId, turnId, error: ${JSON.stringify(NO_CREDITS)}, willRetry: false } });
        return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: turnId, status: "failed", error: ${JSON.stringify(NO_CREDITS)} } } });
      }
      if (step === "quiet") {
        write({ method: "item/started", params: { threadId: params.threadId, turnId, item: { type: "commandExecution", id: "command-1", processId: "41", source: "unifiedExecStartup", command: "make", status: "inProgress" } } });
        return write({ method: "thread/tokenUsage/updated", params: { threadId: params.threadId, turnId, tokenUsage: {} } });
      }
      if (step === "ask") {
        const id = "tool-" + turnId;
        waiting.set(id, { threadId: params.threadId, turnId });
        return write({ id, method: "item/tool/call", params: { threadId: params.threadId, turnId, callId: "call-" + turnId, namespace: "openbot", ...JSON.parse(fs.readFileSync(${JSON.stringify(root)} + "/ask", "utf8")) } });
      }
      if (step.startsWith("held-")) return whenReleased(step, () => finish(params.threadId, turnId, "Result of " + step));
      if (step.startsWith("tell-")) return callTool(params.threadId, turnId, "send_message", { recipientAgentIds: [fs.readFileSync(${JSON.stringify(root)} + "/owner", "utf8")], text: "STEP:steered", expectsReply: false });
      if (step.startsWith("files-")) return callTool(params.threadId, turnId, "read_agent", { agentId: fs.readFileSync(${JSON.stringify(root)} + "/owner", "utf8"), path: "plan.md" });
      return setTimeout(() => finish(params.threadId, turnId), 20);
    }`,
  });

const claudeCli = (root: string) =>
  claudeProgram({
    version: "2.1.329",
    onMessage: `if (message.request?.subtype === "initialize") {
      write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: { commands: [], agents: [], output_style: "default", available_output_styles: ["default"], models: [{ value: "claude-opus-5-6", displayName: "Claude Opus 5.6", description: "Test model" }], account: { email: "claude@example.com", subscriptionType: "max" } } } });
      continue;
    }`,
    body: `if (args[0] === "auth") {
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "claude@example.com", subscriptionType: "max" }));
  process.exit(0);
}
${claudeTranscript(root)}
const root = ${JSON.stringify(root)};
const log = (entry) => fs.appendFileSync(root + "/codex.jsonl", JSON.stringify(entry) + "\\n");
const usage = { input_tokens: 1, output_tokens: 1 };
const resultFrame = (fields) => ({ ...frame(fields), type: "result" });
const say = (message, content) =>
  write(frame({ type: "assistant", uuid: randomUUID(), message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model: "claude-opus-5-6", content, stop_reason: null, usage }, user_message_uuid: message.uuid }));
const state = (message, state) => write(frame({ type: "command_lifecycle", uuid: randomUUID(), command_uuid: message.uuid, state }));
const end = (messages, result) =>
  write(resultFrame({ subtype: "success", is_error: false, result, uuid: randomUUID(), user_message_uuid: messages[0].uuid, user_message_uuids: messages.map(({ uuid }) => uuid), terminal_reason: "completed", duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage, permission_denials: [] }));
const whenReleased = (run) => (fs.existsSync(root + "/release-note") ? run() : setTimeout(() => whenReleased(run), 15));
let noted = null;
const turn = (message) => {
  const text = JSON.stringify(message.message);
  if (noted) {
    log({ step: "joined" });
    state(message, "queued");
    say(noted, [{ type: "text", text: "I read the log first." }, { type: "tool_use", id: "toolu_note", name: "Bash", input: { command: "true" } }]);
    return whenReleased(() => {
      write(frame({ type: "user", uuid: randomUUID(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_note", content: "ok" }] } }));
      state(message, "started");
      say(message, [{ type: "text", text: "Both are done." }]);
      end([noted, message], "Both are done.");
    });
  }
  if (text.includes("STEP:noted")) {
    noted = message;
    return log({ step: "noted" });
  }
  const step = text.includes("started this turn after a restart") ? "wake" : /STEP:([a-z-]+)/.exec(text)?.[1];
  if (step === "tasked" || step === "left") {
    write(frame({ type: "system", subtype: "task_started", task_id: "task-1", task_type: "local_bash", description: "make", uuid: randomUUID() }));
    write(frame({ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: "task-1", task_type: "local_bash", description: "make" }], uuid: randomUUID() }));
  }
  if (step === "limited-wake") {
    log({ step });
    say(message, [{ type: "text", text: "Started." }]);
    end([message], "Started.");
    write(frame({ type: "system", subtype: "task_started", task_id: "task-2", task_type: "local_bash", description: "make", uuid: randomUUID() }));
    write(frame({ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: "task-2", task_type: "local_bash", description: "make" }], uuid: randomUUID() }));
    return whenReleased(() => {
      write(frame({ type: "system", subtype: "task_notification", task_id: "task-2", status: "completed", summary: "Done.", output_file: "", uuid: randomUUID() }));
      write(frame({ type: "system", subtype: "background_tasks_changed", tasks: [], uuid: randomUUID() }));
      write(frame({ type: "assistant", uuid: randomUUID(), message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text: "Reading the result." }], stop_reason: null, usage } }));
      const limit = "You've hit your 5-hour limit";
      const resetsAt = Math.floor(Date.now() / 1000) + 3600;
      write(frame({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt }, uuid: randomUUID() }));
      write(frame({ type: "assistant", uuid: randomUUID(), message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model: "<synthetic>", content: [{ type: "text", text: limit }], stop_reason: "stop_sequence", usage }, error: "rate_limit" }));
      write(resultFrame({ subtype: "success", is_error: true, result: limit, uuid: randomUUID(), duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage, permission_denials: [] }));
      log({ step: "wake-limited" });
    });
  }
  if (step === "tasked") {
    log({ step });
    say(message, [{ type: "text", text: "The build runs." }, { type: "tool_use", id: "toolu_build", name: "Read", input: { file_path: "build.log" } }]);
    return whenReleased(() => {
      say(message, [{ type: "text", text: "The build is done." }]);
      end([message], "The build is done.");
    });
  }
  log({ step });
  say(message, [{ type: "text", text: "Done." }]);
  end([message], "Done.");
};`,
  });

interface FakeEntry {
  readonly pid?: number;
  readonly cwd?: string;
  readonly method?: string;
  readonly step?: string;
  readonly model?: string;
  readonly instructions?: string;
  readonly steps?: readonly string[];
  readonly bigFiles?: string;
  readonly roots?: readonly string[];
  readonly archived?: string;
  readonly place?: "home" | "runner";
  readonly processId?: string;
  readonly threadId?: string;
  readonly argv?: readonly string[];
  readonly noProxy?: string;
  readonly result?: { readonly success: boolean; readonly contentItems: readonly { readonly text: string }[] };
}

const open = new Set<() => Promise<void>>();

function closing(close: () => Promise<void>): () => Promise<void> {
  const once = async () => {
    if (open.delete(once)) await close();
  };
  open.add(once);
  return once;
}

async function newWorld(
  name: string,
  beforeCli?: () => Promise<void>,
  variables: Record<string, string> = {},
  agentProvider: "codex" | "claude" = "codex",
) {
  const claudeDirectory = realpathSync(mkdtempSync(join(tmpdir(), "openbot-runner-claude-")));
  const world = await runnerWorld(name, {
    enabled: () => true,
    role: () => "owner",
    program: agentProvider === "claude" ? claudeCli : program,
    ...(agentProvider === "claude" ? { claudeDirectory } : {}),
    variables,
    ...(beforeCli ? { beforeCli } : {}),
  });
  const userHome = join(world.root, "home");
  process.env.HOME = userHome;
  process.env.CODEX_HOME = join(userHome, ".codex");
  process.env[agentProvider === "claude" ? "OPENBOT_CLAUDE_PATH" : "OPENBOT_CODEX_PATH"] = world.cli;
  mkdirSync(process.env.CODEX_HOME, { recursive: true });
  const [{ AgentService: Service }, { AgentStore }, { MailboxStore }, { OpenBotDatabase }] = await Promise.all([
    import("../src/backend/agent-service"),
    import("../src/backend/agent-store"),
    import("../src/backend/mailbox-store"),
    import("../src/backend/openbot-database"),
  ]);
  const hidden: { agentId: string | null } = { agentId: null };
  const openHome = async ({
    failingRequeues = 0,
    connected = true,
    providerIdleRelease,
    hostMemory = null,
    before = null,
  }: {
    before?: Link["before"];
    failingRequeues?: number;
    connected?: boolean;
    providerIdleRelease?: ProviderIdleRelease;
    hostMemory?: HostMemory | null;
  } = {}) => {
    const link = newLink();
    if (!connected) setLink(link, false);
    link.before = before;
    const { service: runners } = await world.home(link);
    const database = new OpenBotDatabase(world.homeData);
    const store = new AgentStore(world.homeData, userHome, database);
    const mailbox = new MailboxStore(world.homeData, store.sharedRoot, store.database);
    const requeue = mailbox.requeueForRun;
    let failures = failingRequeues;
    mailbox.requeueForRun = (ids) => {
      if (failures === 0) return requeue(ids);
      failures -= 1;
      return Effect.fail(new StoredStateFailure({ cause: new Error("The disk is full.") }));
    };
    const agents = new Service({
      store,
      mailbox,
      runners,
      credentials: {
        apiKey: () => null,
        customProviders: () => [],
        mcpServers: () => [],
        agentEnvironment: () => ({ OPENBOT_TEST_ACCOUNT: "connected" }),
        runners,
      },
      browser: idleAgentBrowser,
      restartStops: {
        file: join(world.root, "restart-stops.json"),
        leftPrograms: () => [],
        endedPrograms: () => Effect.succeed([]),
      },
      ...(providerIdleRelease ? { providerIdleRelease } : {}),
      hostMemory,
      preferredProvider: agentProvider,
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== agentProvider),
      timezone: () => "UTC",
      personCanAdminister: (personId) => personId === PERSON.id,
      channelRemotePerson: (personId) => personId === MEMBER.id,
      channelPersonAgentLevel: (personId, agentId) =>
        personId === MEMBER.id && agentId === hidden.agentId ? "none" : "chat",
    });
    const ready = runCauseEffect(agents.initialize());
    if (!before) {
      await ready;
      await runCauseEffect(runners.states());
    }
    const close = closing(async () => {
      await runCauseEffect(agents.stop());
      database.close();
    });
    return { link, runners, agents, ready, close };
  };
  const log = () => readJsonLines<FakeEntry>(join(world.root, "codex.jsonl"));
  return {
    ...world,
    close: closing(async () => {
      await world.close();
      rmSync(claudeDirectory, { recursive: true });
    }),
    claudeDirectory,
    hidden,
    openHome,
    log,
    set: (flag: string) => writeFileSync(join(world.root, flag), ""),
    savedSessions: () => {
      const saved = JSON.parse(readFileSync(join(world.homeData, "openbot-runners-v1.json"), "utf8"));
      return Object.keys(getRecord(saved, "sessions") ?? {});
    },
    clear: (flag: string) => rmSync(join(world.root, flag)),
    release: (step: string) => writeFileSync(join(world.root, `release-${step}`), ""),
    starts: (step: string) => log().filter((entry) => entry.step === step),
    results: () => log().flatMap((entry) => (entry.result ? [entry.result] : [])),
  };
}
type World = Awaited<ReturnType<typeof newWorld>>;

async function createAgent(agents: AgentService, name: string) {
  const agent = await runCauseEffect(
    agents.createAgent({
      name,
      description: `${name} helps with tests.`,
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitForIdle(agents, agent.id);
  return agent;
}

const send = (agents: AgentService, agentId: string, text: string, taskId?: string, sender = PERSON) =>
  runCauseEffect(agents.sendMessage({ agentId, text, ...(taskId ? { taskId } : {}) }, sender));
const says = (messages: readonly { readonly text: string }[], text: string) =>
  messages.some((message) => message.text === text);
const chatSays = (agents: AgentService, agentId: string, text: string) =>
  waitFor(`the chat to say ${text}`, async () =>
    says((await runCauseEffect(agents.readConversation(agentId))).messages, text),
  );
const taskSays = (agents: AgentService, agentId: string, taskId: string, text: string) =>
  waitFor(`the side chat to say ${text}`, () => says(agents.readTask(agentId, taskId).messages, text));
const processOn = (world: World, place: "home" | "runner", step: string, from = 0) => {
  const pids = new Set(
    world
      .starts(step)
      .slice(from)
      .map((entry) => entry.pid),
  );
  const entry = world
    .log()
    .find((started) => started.cwd !== undefined && started.pid !== undefined && pids.has(started.pid));
  if (!entry?.pid || entry.cwd?.includes("/Runner/") !== (place === "runner"))
    throw new Error(`${step} does not run on the ${place}.`);
  return entry.pid;
};

async function choose(agents: AgentService, agentId: string, taskId: string | null, runnerId: string | null) {
  await waitForIdle(agents, agentId);
  await waitFor("the agent to have no work", () =>
    runCauseEffect(agents.chooseRunner({ agentId, taskId, runnerId })).then(
      () => true,
      () => false,
    ),
  );
}

async function sideChat(agents: AgentService, agentId: string) {
  const task = await runCauseEffect(agents.startTask({ agentId, text: "STEP:none" }, PERSON));
  await taskSays(agents, agentId, task.id, "Done.");
  return task.id;
}

async function lostProcess(place: "home" | "runner"): Promise<void> {
  const other = place === "home" ? "runner" : "home";
  const world = await newWorld(`agents-lost-${place}`);
  const { agents, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  const taskId = await sideChat(agents, agent.id);
  if (place === "runner") await choose(agents, agent.id, taskId, HOME_COMPUTER);
  await choose(agents, agent.id, place === "runner" ? null : taskId, RUNNER_ID);
  await send(agents, agent.id, "STEP:held-main");
  await send(agents, agent.id, "STEP:held-side", taskId);
  await waitFor("both turns", () => world.starts("held-main").length === 1 && world.starts("held-side").length === 1);
  processOn(world, other, "held-side");
  process.kill(processOn(world, place, "held-main"), "SIGKILL");
  await waitForIdle(agents, agent.id);
  await send(agents, agent.id, "STEP:held-after");
  world.release("held-after");
  await chatSays(agents, agent.id, "Result of held-after");
  check(`${place}: the chat of the lost process works again`, true);
  world.release("held-side");
  await taskSays(agents, agent.id, taskId, "Result of held-side");
  check(`${place}: the chat on the other computer keeps its turn`, world.starts("held-side").length === 1);
  await close();
  await world.close();
}

async function changeDuringStart(): Promise<void> {
  const held: (() => void)[] = [];
  let holds = false;
  const world = await newWorld("agents-start", () =>
    holds
      ? new Promise<void>((done) => {
          held.push(done);
        })
      : Promise.resolve(),
  );
  const { agents, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  await choose(agents, agent.id, null, RUNNER_ID);
  holds = true;
  await send(agents, agent.id, "STEP:held-start");
  await waitFor("the start on the runner", () => held.length > 0);
  const refused = await refusalOf(
    runCauseEffect(agents.chooseRunner({ agentId: agent.id, taskId: null, runnerId: null })),
  );
  check("the computer does not change during a start", refused.includes(sourceText("error.runner.chatBusy")), refused);
  holds = false;
  for (const done of held) done();
  world.release("held-start");
  await chatSays(agents, agent.id, "Result of held-start");
  processOn(world, "runner", "held-start");
  await close();
  await world.close();
}

async function memberAccess(): Promise<void> {
  const world = await newWorld("agents-access");
  const { agents, close } = await world.openHome();
  const reader = await createAgent(agents, "Reader");
  const secret = await createAgent(agents, "Secret");
  world.hidden.agentId = secret.id;
  writeFileSync(join(world.root, "owner"), secret.id);
  mkdirSync(secret.workspacePath, { recursive: true });
  writeFileSync(join(secret.workspacePath, "plan.md"), "private plan");
  const read = async (sender: typeof PERSON) => {
    const before = world.results().length;
    await send(agents, reader.id, `STEP:files-${sender.id}`, undefined, sender);
    return waitFor("the tool result", () => world.results()[before]);
  };
  const member = await read(MEMBER);
  await waitForIdle(agents, reader.id);
  check(
    "a member gets no files of an agent that they cannot use",
    !member.success && !JSON.stringify(member).includes("plan.md"),
    member,
  );
  const person = await read(PERSON);
  check("the owner gets them", person.success && JSON.stringify(person).includes("plan.md"), person);
  await waitForIdle(agents, reader.id);
  await close();
  await world.close();
}

async function homeRestart(): Promise<void> {
  const world = await newWorld("agents-restart");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  const taskId = await sideChat(first.agents, agent.id);
  await choose(first.agents, agent.id, taskId, HOME_COMPUTER);
  await choose(first.agents, agent.id, taskId, RUNNER_ID);
  await choose(first.agents, agent.id, null, RUNNER_ID);
  await send(first.agents, agent.id, "STEP:held-main");
  await send(first.agents, agent.id, "STEP:held-side", taskId);
  await waitFor("both turns", () => world.starts("held-main").length === 1 && world.starts("held-side").length === 1);
  await first.close();
  setLink(first.link, false);
  const second = await world.openHome({ failingRequeues: 1 });
  const moved = await refusalOf(
    runCauseEffect(second.agents.chooseRunner({ agentId: agent.id, taskId: null, runnerId: null })),
  );
  check(
    "the computer does not change while a run continues after a restart",
    moved.includes(sourceText("error.runner.chatBusy")),
    moved,
  );
  world.release("held-main");
  await chatSays(second.agents, agent.id, "Result of held-main");
  world.release("held-side");
  await taskSays(second.agents, agent.id, taskId, "Result of held-side");
  check(
    "each message reaches the CLI one time after a restart and a failed save",
    world.starts("held-main").length === 1 && world.starts("held-side").length === 1,
    [world.starts("held-main").length, world.starts("held-side").length],
  );
  await send(second.agents, agent.id, "STEP:held-next");
  world.release("held-next");
  await chatSays(second.agents, agent.id, "Result of held-next");
  check("the next message works", true);
  await second.close();
  await world.close();
}

async function endIdleProcess(link: Link, pid: number): Promise<void> {
  const heard = new Promise<void>((done) => {
    link.after = async (path) => {
      if (path.endsWith("/process/read")) done();
    };
  });
  process.kill(pid, "SIGKILL");
  await heard;
  link.after = null;
  await until(() => false, 300);
}

async function runnerChat(): Promise<void> {
  const world = await newWorld("agents-chat");
  const { agents, link, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  await choose(agents, agent.id, null, RUNNER_ID);
  const requests = (method: string) => world.log().filter((entry) => entry.method === method);
  await send(agents, agent.id, "STEP:none");
  await waitForIdle(agents, agent.id);
  const homePid = world.log().find((entry) => entry.cwd && !entry.cwd.includes("/Runner/"))?.pid;
  check(
    "a chat that moves to a runner closes its session at home",
    requests("thread/unsubscribe").some((entry) => entry.pid === homePid),
    requests("thread/unsubscribe"),
  );
  const sessions = requests("thread/start").length;
  await send(agents, agent.id, "STEP:none");
  await waitForIdle(agents, agent.id);
  check("a chat on a runner keeps its session", requests("thread/start").length === sessions);

  await send(agents, agent.id, "STEP:held-steer");
  await waitFor("the turn", () => world.starts("held-steer").length === 1);
  const runnerPid = processOn(world, "runner", "held-steer");
  await send(agents, agent.id, "Also this.");
  await waitFor("the message in the turn", () => requests("turn/steer").length === 1);
  check(
    "a message for a running turn goes to the runner",
    requests("turn/steer").every((entry) => entry.pid === runnerPid),
    requests("turn/steer"),
  );
  world.release("held-steer");
  await waitForIdle(agents, agent.id);

  await endIdleProcess(link, runnerPid);
  await runCauseEffect(agents.compactAgentContext(agent.id));
  const compacts = await waitFor("the compaction", () => {
    const found = requests("thread/compact/start");
    return found.length > 0 && found;
  });
  const homePids = new Set(
    world.log().flatMap((entry) => (entry.cwd && !entry.cwd.includes("/Runner/") ? [entry.pid] : [])),
  );
  check(
    "a manual compaction starts on the runner",
    compacts.every((entry) => !homePids.has(entry.pid)),
    compacts,
  );
  setLink(link, false);
  await close();
  await world.close();
}

async function signedOutHome(): Promise<void> {
  const world = await newWorld("agents-signed-out");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  await choose(first.agents, agent.id, null, RUNNER_ID);
  await first.close();
  writeFileSync(join(world.root, "signed-out"), "");
  const { agents, link, close } = await world.openHome();
  world.release("held-signed-out");
  await send(agents, agent.id, "STEP:held-signed-out");
  await chatSays(agents, agent.id, "Result of held-signed-out");
  check("a runner works when home is signed out", processOn(world, "runner", "held-signed-out") > 0);
  await waitForIdle(agents, agent.id);
  await endIdleProcess(link, processOn(world, "runner", "held-signed-out"));
  setLink(link, false);
  await send(agents, agent.id, "STEP:held-offline");
  const failed = await failedDelivery(agents, agent.id);
  check("an offline runner shows its error", (failed.error ?? "").includes("offline"), failed.error);
  await close();
  await world.close();
}

const withBackup = (agents: AgentService, agentId: string) =>
  runCauseEffect(
    agents.updateAgent({
      agentId,
      backupModels: { automatic: true, order: [{ provider: "codex", model: BACKUP }] },
    }),
  );
const heldAgents = (agents: AgentService) =>
  agents.getRuntimeSnapshot().usageLimits?.map(({ agentId }) => agentId) ?? [];
const failedDelivery = (agents: AgentService, agentId: string) =>
  waitFor("the message to fail", () =>
    agents.listQueue(agentId).deliveries.find((delivery) => delivery.status === "failed"),
  );

async function limits(): Promise<void> {
  const long: (() => void)[] = [];
  globalThis.setTimeout = Object.assign((run: () => void, ms?: number) => {
    if ((ms ?? 0) > 60_000) long.push(run);
    return realTimeout(run, ms);
  }, realTimeout);
  const world = await newWorld("agents-limits");
  const { agents, close } = await world.openHome();
  const local = await createAgent(agents, "Local");
  const remote = await createAgent(agents, "Remote");
  await choose(agents, remote.id, null, RUNNER_ID);
  await withBackup(agents, remote.id);
  const own = await runCauseEffect(
    agents.startTask(
      {
        agentId: remote.id,
        text: "STEP:none",
        model: { provider: "codex", model: "gpt-6-luna", reasoningEffort: "medium" },
      },
      PERSON,
    ),
  );
  await taskSays(agents, remote.id, own.id, "Done.");
  await choose(agents, remote.id, own.id, RUNNER_ID);
  world.set("limit-home");
  await send(agents, local.id, "STEP:limited");
  await waitFor("the limit at home", () => world.starts("limited").length > 0);
  await waitFor("the message to wait", () =>
    agents.listQueue(local.id).deliveries.some((delivery) => delivery.status === "queued"),
  );
  world.release("held-free");
  await send(agents, remote.id, "STEP:none");
  await waitForIdle(agents, remote.id);
  await send(agents, remote.id, "STEP:held-free");
  await chatSays(agents, remote.id, "Result of held-free");
  processOn(world, "runner", "held-free");
  const model = agents.listAgents().find((agent) => agent.id === remote.id)?.model;
  check(
    "a limit at home does not change the model of an agent on a runner",
    model === "gpt-6-luna" && world.starts("held-free")[0]?.model === "gpt-6-luna",
    [model, world.starts("held-free")],
  );
  await waitForIdle(agents, remote.id);
  world.release("held-own");
  await send(agents, remote.id, "STEP:held-own", own.id);
  await taskSays(agents, remote.id, own.id, "Result of held-own");
  processOn(world, "runner", "held-own");
  check(
    "a limit at home does not change the model of a side chat on a runner",
    world.starts("held-own")[0]?.model === "gpt-6-luna",
    world.starts("held-own"),
  );
  await waitForIdle(agents, remote.id);

  check(
    "a limit at home does not show on the agent of a runner",
    heldAgents(agents).includes(local.id) && !heldAgents(agents).includes(remote.id),
    heldAgents(agents),
  );
  const foreign = await refusalOf(
    runCauseEffect(agents.chooseRunner({ agentId: local.id, taskId: own.id, runnerId: null })),
  );
  check(
    "a side chat of another agent cannot be read or changed",
    foreign.includes(sourceText("error.backend.threadNotFound")) && agents.runnerThreadId(local.id, own.id) === null,
    foreign,
  );
  world.set("limit-runner");
  long.length = 0;
  await send(agents, remote.id, "STEP:held-later");
  await waitFor("the limit on the runner", () => world.starts("held-later").length > 0);
  await waitFor("the message to wait", () =>
    agents.listQueue(remote.id).deliveries.some((delivery) => delivery.status === "queued"),
  );
  await new Promise<void>((done) => realTimeout(done, 500));
  check(
    "a message waits at the limit of the runner",
    world.starts("held-later").length === 1,
    world.starts("held-later"),
  );
  check("a limit of a runner shows on its agent", heldAgents(agents).includes(remote.id), heldAgents(agents));
  check(
    "a limit of a runner is not in the state that the clients read",
    isAgentRuntimeSnapshot(agents.getRuntimeSnapshot()) &&
      !JSON.stringify(agents.getRuntimeSnapshot()).includes("runner:"),
  );
  await send(agents, remote.id, "STEP:held-again");
  check(
    "a new message tries the runner again",
    await until(() => world.starts("held-again").length === 1),
    world.starts("held-again"),
  );
  await waitFor("the messages to wait", () =>
    agents.listQueue(remote.id).deliveries.some((delivery) => delivery.status === "queued"),
  );
  world.clear("limit-runner");
  world.release("held-again");
  for (const wake of [...long]) wake();
  await chatSays(agents, remote.id, "Result of held-again");
  check("it runs when the limit ends", world.starts("held-again").length === 2, world.starts("held-again"));
  await waitForIdle(agents, remote.id);

  await close();
  await world.close();
}

async function mainChatDecides(): Promise<void> {
  const world = await newWorld("agents-main-chat");
  const { agents, runners, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  const own = await sideChat(agents, agent.id);
  const following = await sideChat(agents, agent.id);
  await choose(agents, agent.id, own, HOME_COMPUTER);
  await choose(agents, agent.id, null, RUNNER_ID);
  const ask = async (step: string, taskId?: string) => {
    await send(agents, agent.id, `STEP:${step}`, taskId);
    await waitFor(`the step ${step}`, () => world.starts(step).length === 1);
    await waitForIdle(agents, agent.id);
  };
  await ask("main-far");
  await ask("side-far", following);
  await ask("side-near", own);
  check("the main chat runs on its computer", processOn(world, "runner", "main-far") > 0);
  check("a thread follows the main chat", processOn(world, "runner", "side-far") > 0);
  check("a thread with its own computer stays there", processOn(world, "home", "side-near") > 0);
  const later = await sideChat(agents, agent.id);
  const computerOf = (taskId: string) => runners.store.runnerFor(agent.id, agents.runnerThreadId(agent.id, taskId));
  check("a new thread follows the main chat", computerOf(later) === RUNNER_ID);
  await choose(agents, agent.id, null, HOME_COMPUTER);
  check("the threads follow the main chat back home", computerOf(later) === null && computerOf(following) === null);
  await close();
  await world.close();
}

async function homeTurnLimit(): Promise<void> {
  const world = await newWorld("agents-home-turn-limit");
  const { agents, close } = await world.openHome({
    hostMemory: {
      host: "computer",
      level: () => "ok",
      recentShortage: () => false,
      turnLimit: () => 1,
      reserveTurn: () => () => {},
      subscribe: () => () => {},
    },
  });
  const remote = await createAgent(agents, "Ada");
  const local = await createAgent(agents, "Ben");
  const waiting = await createAgent(agents, "Cleo");
  await choose(agents, remote.id, null, RUNNER_ID);
  await send(agents, remote.id, "STEP:held-far");
  await waitFor("the turn on the runner", () => world.starts("held-far").length === 1);
  await send(agents, local.id, "STEP:held-near");
  check(
    "a turn on a runner takes no place of the home computer",
    await until(() => world.starts("held-near").length === 1),
  );
  await send(agents, waiting.id, "STEP:held-next");
  await new Promise<void>((done) => realTimeout(done, 500));
  check("the home computer keeps its own limit", world.starts("held-next").length === 0);
  world.release("held-far");
  await chatSays(agents, remote.id, "Result of held-far");
  await waitForIdle(agents, remote.id);
  await send(agents, remote.id, "STEP:held-far-again");
  check(
    "a full home computer does not hold a turn on a runner",
    await until(() => world.starts("held-far-again").length === 1),
  );
  for (const step of ["held-far-again", "held-near", "held-next"]) world.release(step);
  await chatSays(agents, waiting.id, "Result of held-next");
  await close();
  await world.close();
}

async function removedComputer(): Promise<void> {
  const world = await newWorld("agents-removed");
  const { agents, runners, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  const isAdded = async () => (await runCauseEffect(runners.states())).find(({ id }) => id === RUNNER_ID)?.added;
  check("a runner of the account is in the list", (await isAdded()) === true);
  await choose(agents, agent.id, null, RUNNER_ID);
  await send(agents, agent.id, "STEP:slow-removed");
  await waitFor("the work on the runner", () => world.starts("slow-removed").length === 1);
  const refused = await runCauseEffect(runners.remove(RUNNER_ID)).then(
    () => "",
    (error: unknown) => String(error),
  );
  check("a computer with a working agent is not removed", refused.includes("works on"), refused);
  world.release("slow-removed");
  await chatSays(agents, agent.id, "Result of slow-removed");
  await waitForIdle(agents, agent.id);
  await runCauseEffect(runners.remove(RUNNER_ID));
  const { store } = runners;
  check(
    "a removed computer is the choice of no agent and no chat",
    store.agentRunner(agent.id) === null && store.runnerFor(agent.id, agents.runnerThreadId(agent.id, null)) === null,
  );
  check("it stays out of the list, also when it is still a runner", (await isAdded()) === false);
  await send(agents, agent.id, "STEP:home-again");
  await waitFor("the next step", () => world.starts("home-again").length === 1);
  check("the agent works at home again", processOn(world, "home", "home-again") > 0);
  await runCauseEffect(store.addComputer(RUNNER_ID));
  check("it can be added again", (await isAdded()) === true);
  await close();
  await world.close();
}

async function homeThread(): Promise<void> {
  const world = await newWorld("agents-home-thread");
  const { agents, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  const taskId = await sideChat(agents, agent.id);
  await choose(agents, agent.id, taskId, HOME_COMPUTER);
  await choose(agents, agent.id, null, RUNNER_ID);
  await withBackup(agents, agent.id);
  world.set("broken-home");
  await send(agents, agent.id, "STEP:broken", taskId);
  await waitFor("the failure at home", () => world.starts("broken").length > 0);
  const chat = () => agents.listTasks(agent.id).tasks.find((task) => task.id === taskId);
  const failed = await until(() => chat()?.error !== null && chat()?.queue?.length === 0, 15_000);
  check("a side chat at home fails normally when the agent works on a runner", failed, chat());
  await close();
  await world.close();
}

async function stopAllSignedOut(): Promise<void> {
  const world = await newWorld("agents-stop-all");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  await choose(first.agents, agent.id, null, RUNNER_ID);
  await first.close();
  world.set("signed-out");
  const { agents, close } = await world.openHome();
  await send(agents, agent.id, "STEP:held-stop");
  await waitFor("the turn", () => world.starts("held-stop").length === 1);
  await waitFor("the turn to be saved", () =>
    agents.listQueue(agent.id).deliveries.some((delivery) => delivery.status === "running"),
  );
  await runCauseEffect(agents.interruptAll());
  const stops = world.log().filter((entry) => entry.method === "turn/interrupt");
  check("Stop all stops a turn on a runner when home is signed out", stops.length === 1, stops);
  await close();
  await world.close();
}

async function signedOutChannel(): Promise<void> {
  const world = await newWorld("agents-channel");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  await choose(first.agents, agent.id, null, RUNNER_ID);
  const channelId = randomUUID();
  const command = (input: Parameters<typeof first.agents.channels.command>[0]) =>
    runCauseEffect(first.agents.channels.command(input, PERSON));
  await command({
    type: "save",
    operationId: randomUUID(),
    channelId,
    draft: {
      name: "work",
      title: "",
      instructions: "Answer each request.",
      members: [{ agentId: agent.id }],
      leadAgentId: agent.id,
    },
  });
  await command({
    type: "send",
    operationId: randomUUID(),
    channelId,
    text: "STEP:held-channel",
    recipientAgentId: agent.id,
    replyToMessageId: null,
    attachmentDraftIds: [],
  });
  await waitFor("the channel turn", () => world.starts("held-channel").length === 1);
  processOn(world, "runner", "held-channel");
  await first.close();
  setLink(first.link, false);
  world.set("signed-out");
  const { agents, close } = await world.openHome();
  world.release("held-channel");
  const states = () => agents.channels.store.tasks(channelId).map((task) => task.state);
  const settled = await until(() => states().every((state) => state !== "running" && state !== "queued"), 25_000);
  check("a channel turn on a runner ends after a restart with no home sign-in", settled, states());
  await close();
  await world.close();
}

async function homeUpdate(): Promise<void> {
  const world = await newWorld("agents-update");
  const { agents, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  await choose(agents, agent.id, null, RUNNER_ID);
  await send(agents, agent.id, "STEP:held-update");
  await waitFor("the turn", () => world.starts("held-update").length === 1);
  let installs = false;
  const updating = runCauseEffect(
    agents.updateProviderCli(
      "codex",
      () =>
        Effect.sync(() => {
          installs = true;
          return world.cli;
        }),
      new AbortController().signal,
      () => undefined,
    ),
  ).catch(() => undefined);
  check("an update of the home CLI does not wait for a turn on a runner", await until(() => installs, 8_000));
  world.release("held-update");
  await chatSays(agents, agent.id, "Result of held-update");
  check("the turn on the runner continues", world.starts("held-update").length === 1);
  await updating;
  await close();
  await world.close();
}

async function steeredTeammate(): Promise<void> {
  const world = await newWorld("agents-steered");
  const first = await world.openHome();
  const ada = await createAgent(first.agents, "Ada");
  const bob = await createAgent(first.agents, "Bob");
  writeFileSync(join(world.root, "owner"), ada.id);
  await choose(first.agents, ada.id, null, RUNNER_ID);
  await send(first.agents, ada.id, "STEP:held-long");
  await waitFor("the turn", () => world.starts("held-long").length === 1);
  await send(first.agents, bob.id, "STEP:tell-ada");
  const steers = () => world.log().filter((entry) => entry.method === "turn/steer").length;
  const queued = await waitFor("the message of the teammate", () =>
    first.agents.listQueue(ada.id).deliveries.find((delivery) => delivery.status === "queued"),
  );
  const running = await waitFor(
    "the running turn",
    () => first.agents.listQueue(ada.id).deliveries.find((delivery) => delivery.status === "running")?.turnId,
  );
  await runCauseEffect(
    first.agents.steerQueuedMessage({ agentId: ada.id, deliveryId: queued.id, expectedTurnId: running }),
  );
  await waitFor("the message of the teammate in the turn", () => steers() === 1);
  await waitFor("the steer to be saved", () =>
    first.agents
      .listQueue(ada.id)
      .deliveries.some((delivery) => delivery.id === queued.id && delivery.status === "running"),
  );
  await waitForIdle(first.agents, bob.id);
  await first.close();
  setLink(first.link, false);
  const second = await world.openHome();
  await waitFor("the turn to continue", () =>
    second.agents
      .listQueue(ada.id)
      .deliveries.some((delivery) => delivery.status === "running" && delivery.id !== queued.id),
  );
  check("a continued turn with two messages waits for no runner", !second.agents.awaitsRunner(ada.id, null));
  world.release("held-long");
  await chatSays(second.agents, ada.id, "Result of held-long");
  await waitForIdle(second.agents, ada.id);
  check(
    "a teammate message in a turn reaches the CLI one time after a restart",
    world.starts("steered").length === 0 && world.starts("held-long").length === 1 && steers() === 1,
    [world.starts("steered").length, world.starts("held-long").length, steers()],
  );
  await second.close();
  await world.close();
}

async function noteBeforeJoinedMessage(): Promise<void> {
  const world = await newWorld("agents-noted", undefined, {}, "claude");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  await choose(first.agents, agent.id, null, RUNNER_ID);
  await send(first.agents, agent.id, "STEP:noted");
  await waitFor("the turn", () => world.starts("noted").length === 1);
  await send(first.agents, agent.id, "Also check the second file.");
  await waitFor("the message in the turn", () => world.starts("joined").length === 1);
  const NOTE = "I read the log first.";
  await chatSays(first.agents, agent.id, NOTE);
  await waitFor("the message to be saved in the turn", () =>
    first.agents
      .listQueue(agent.id)
      .deliveries.some((delivery) => delivery.text.includes("second file") && delivery.status === "running"),
  );
  const notes = async (agents: AgentService) =>
    (await runCauseEffect(agents.readConversation(agent.id))).messages.filter((message) => message.text === NOTE);
  const [before] = await notes(first.agents);
  check(
    "Claude writes a note before it reads the joined message",
    before?.id.includes(":before:") === true,
    before?.id,
  );
  await first.close();
  setLink(first.link, false);
  const second = await world.openHome();
  world.release("note");
  await chatSays(second.agents, agent.id, "Both are done.");
  await waitForIdle(second.agents, agent.id);
  const after = (await notes(second.agents)).map((message) => message.id);
  check("the note shows one time after a restart", after.length === 1 && after[0] === before?.id, after);
  check("the joined message reaches Claude one time", world.starts("joined").length === 1);
  await second.close();
  await world.close();
}

async function backgroundWorkAtRestart(): Promise<void> {
  const world = await newWorld("agents-tasked", undefined, {}, "claude");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  await choose(first.agents, agent.id, null, RUNNER_ID);
  await send(first.agents, agent.id, "STEP:tasked");
  await chatSays(first.agents, agent.id, "The build runs.");
  await first.close();
  setLink(first.link, false);
  const second = await world.openHome();
  world.release("note");
  await chatSays(second.agents, agent.id, "The build is done.");
  await waitForIdle(second.agents, agent.id);
  await send(second.agents, agent.id, "STEP:left");
  await waitFor("the next answer", () => world.starts("left").length === 1);
  await waitForIdle(second.agents, agent.id);
  check(
    "an agent whose turn goes on after a restart is not told that its work stopped",
    world.starts("wake").length === 0 && world.starts("tasked").length === 1,
    [world.starts("wake").length, world.starts("tasked").length],
  );
  await second.close();
  setLink(second.link, false);
  const third = await world.openHome();
  await waitFor("the agent to hear about the work that stopped", () => world.starts("wake").length === 1);
  await waitForIdle(third.agents, agent.id);
  check("an agent with no running turn hears one time about its stopped work", world.starts("wake").length === 1);
  await third.close();
  await world.close();
}

async function movedChat(): Promise<void> {
  const world = await newWorld("agents-moved");
  world.set("keeps-history");
  world.set("command-ended");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  const ask = async (agents: AgentService, step: string) => {
    await send(agents, agent.id, `STEP:${step}`);
    await waitFor(`the step ${step}`, () => world.starts(step).length === 1);
    await waitForIdle(agents, agent.id);
  };
  const archived = () => world.log().flatMap(({ archived: id, place }) => (id && place ? [place] : []));
  await ask(first.agents, "one");
  await choose(first.agents, agent.id, null, RUNNER_ID);
  await ask(first.agents, "two");
  check(
    "a chat that moves to a runner takes the commands of its last session",
    world.starts("two")[0]?.steps?.includes("home") === true,
    world.starts("two"),
  );
  check("its old session is archived at home", archived().join() === "home", archived());
  await choose(first.agents, agent.id, null, null);
  await ask(first.agents, "three");
  check(
    "a chat that moves back takes the commands from the runner",
    world.starts("three")[0]?.steps?.includes("runner") === true,
    world.starts("three"),
  );
  check("its old session is archived on the runner", archived().join() === "home,runner", archived());
  await first.close();
  const second = await world.openHome();
  await choose(second.agents, agent.id, null, RUNNER_ID);
  await ask(second.agents, "four");
  check("an old session at home waits while no Codex runs there", archived().length === 2, archived());
  const other = await createAgent(second.agents, "Bob");
  await waitForIdle(second.agents, other.id);
  check(
    "it is archived when Codex starts a chat at home",
    await until(() => archived().join() === "home,runner,home"),
    archived(),
  );
  await second.close();
  await world.close();
}

async function runnerLimitWork(): Promise<void> {
  const world = await newWorld("agents-limit-work");
  const { agents, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  await choose(agents, agent.id, null, RUNNER_ID);
  world.set("limit-runner");
  await send(agents, agent.id, "STEP:limited");
  await waitFor("the limit", () => world.starts("limited").length === 1);
  await waitFor("the message to wait", () =>
    agents.listQueue(agent.id).deliveries.some((delivery) => delivery.status === "queued"),
  );
  await waitFor("the turn to end", () => !agents.workBeforeRestart().includes("agent-turn"));
  check(
    "a message that waits for the limit of a runner does not hold a restart",
    agents.workBeforeRestart().length === 0,
    agents.workBeforeRestart(),
  );
  const deleted = await runCauseEffect(agents.deleteAgent(agent.id)).then(
    () => "",
    (error: unknown) => String(error),
  );
  check("an agent that waits for the limit of a runner can be deleted", deleted === "", deleted);
  await close();
  await world.close();
}

async function wakeAtRunnerLimit(): Promise<void> {
  const world = await newWorld("agents-wake-limit", undefined, {}, "claude");
  const { agents, close } = await world.openHome();
  const local = await createAgent(agents, "Local");
  const remote = await createAgent(agents, "Remote");
  await choose(agents, remote.id, null, RUNNER_ID);
  await send(agents, remote.id, "STEP:limited-wake");
  await waitForIdle(agents, remote.id);
  world.release("note");
  await waitFor("the limit of the turn that Claude starts", () => world.starts("wake-limited").length === 1);
  await waitForIdle(agents, remote.id);
  await until(() => heldAgents(agents).length > 0);
  check(
    "a limit in a turn that Claude starts on a runner holds the runner and not home",
    heldAgents(agents).join() === remote.id,
    [heldAgents(agents), local.id, remote.id],
  );
  await close();
  await world.close();
}

async function deletedClaudeHistory(): Promise<void> {
  const world = await newWorld("agents-history", undefined, {}, "claude");
  const { link, runners, agents, close } = await world.openHome();
  const projects = join(world.claudeDirectory, "projects", "agents");
  mkdirSync(projects, { recursive: true });
  const transcript = (session: string) => join(projects, `${session}.jsonl`);
  const own = randomUUID();
  writeFileSync(transcript(own), "own chat of the runner");
  const chat = async (name: string) => {
    const agent = await createAgent(agents, name);
    await choose(agents, agent.id, null, RUNNER_ID);
    const before = new Set(world.savedSessions());
    await send(agents, agent.id, "STEP:chat");
    await waitForIdle(agents, agent.id);
    const session = world.savedSessions().find((id) => !before.has(id)) ?? "";
    writeFileSync(transcript(session), "chat");
    return { agent, session };
  };
  const near = await chat("Ada");
  await runCauseEffect(agents.deleteAgentHistory(near.agent.id));
  check(
    "a deleted chat leaves no Claude history on the runner",
    near.session !== "" && !existsSync(transcript(near.session)) && existsSync(transcript(own)),
    near.session,
  );
  const far = await chat("Bob");
  setLink(link, false);
  await runCauseEffect(agents.deleteAgent(far.agent.id));
  const kept = existsSync(transcript(far.session));
  setLink(link, true);
  runners.endUnwantedRuns(() => true);
  check(
    "the history of an agent that was deleted while its runner was offline goes when it is back",
    kept && (await until(() => !existsSync(transcript(far.session)))) && existsSync(transcript(own)),
    [kept, far.session],
  );
  await close();
  await world.close();
}

async function spentOnRunner(): Promise<void> {
  const world = await newWorld("agents-spent");
  const { agents, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  await withBackup(agents, agent.id);
  await choose(agents, agent.id, null, RUNNER_ID);
  const errors: string[] = [];
  agents.on("event", (event) => {
    if (event.type === "error") errors.push(event.message);
  });
  await send(agents, agent.id, "STEP:spent");
  await failedDelivery(agents, agent.id);
  check(
    "a runner turn that spends its credits after work does not run again for a home backup",
    errors.length > 0 && world.starts("spent").length === 1,
    [errors, world.starts("spent")],
  );
  await close();
  await world.close();
}

async function lostLinkProbe(): Promise<void> {
  const world = await newWorld("agents-probe");
  const { link, runners, close } = await world.openHome();
  const workspacePath = join(world.root, "home", "OpenBot", "Agents", "probe");
  mkdirSync(workspacePath, { recursive: true });
  const { cli, launchProcess } = await runCauseEffect(
    runners.launch(RUNNER_ID, "codex", { id: "probe", workspacePath }),
  );
  const client = new CodexAppServerClient(
    cli.executable,
    6_000,
    undefined,
    undefined,
    [],
    undefined,
    launchProcess,
    cli.version,
  );
  const seen: string[] = [];
  client.on("notification", ({ method }) => seen.push(method));
  client.start();
  await runCauseEffect(client.request("initialize", {}, decodeRecordResponse));
  const input = [{ type: "text", text: "STEP:held-probe" }];
  const answer = await runCauseEffect(
    client.request("turn/start", { threadId: "thread-probe", input }, decodeRecordResponse),
  );
  const expectedTurnId = getString(getRecord(answer, "turn"), "id");
  setLink(link, false);
  const steered = { threadId: "thread-probe", expectedTurnId, input };
  for (let request = 0; request < 3; request += 1)
    await runCauseEffect(client.request("turn/steer", steered, decodeRecordResponse)).catch(() => undefined);
  check("requests with no answer do not end Codex while the link is lost", client.running && !seen.includes("error"));
  setLink(link, true);
  world.release("held-probe");
  check("the turn ends well when the link returns", await until(() => seen.includes("turn/completed"), 15_000), seen);
  await runCauseEffect(client.stop());
  await close();
  await world.close();
}

async function runnerInstructionsFit(): Promise<void> {
  const world = await newWorld("agents-platform");
  const { host } = world;
  const openHost = host.open;
  const platform = process.platform === "linux" ? "darwin" : "linux";
  Object.assign(host, {
    open: (request: Parameters<typeof openHost>[0]) =>
      openHost(request).pipe(Effect.map((answer) => ({ ...answer, platform }))),
  });
  const { agents, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  const notes = join(world.root, "home", "Notes");
  mkdirSync(notes);
  await runCauseEffect(agents.updateAgent({ agentId: agent.id, allowAutomation: true, additionalFolders: [notes] }));
  await send(agents, agent.id, "STEP:home");
  await waitForIdle(agents, agent.id);
  await choose(agents, agent.id, null, RUNNER_ID);
  await send(agents, agent.id, "STEP:away");
  await waitForIdle(agents, agent.id);
  const given = (place: "home" | "runner") => {
    const pid = processOn(world, place, place === "home" ? "home" : "away");
    return (
      world
        .log()
        .filter((entry) => entry.pid === pid)
        .flatMap(({ instructions }) => (instructions ? [instructions] : []))
        .at(-1) ?? ""
    );
  };
  const longJob = { linux: "setsid nohup", darwin: "perl -MPOSIX" };
  check(
    "the instructions name the commands of the computer that runs them",
    given("runner").includes(longJob[platform]) &&
      given("home").includes(longJob[platform === "linux" ? "darwin" : "linux"]),
    [given("runner").includes(longJob[platform]), given("home").length],
  );
  const works = (step: string) => world.starts(step)[0]?.roots?.some((root) => root.endsWith("/Notes")) === true;
  check(
    "a folder that the user added at home is not offered on a runner",
    given("home").includes(notes) && works("home") && !given("runner").includes("/Notes") && !works("away"),
    [given("home").includes(notes), works("home"), given("runner").includes("/Notes"), works("away")],
  );
  check(
    "an agent on a runner is not told to wake itself with a script of the home computer",
    given("home").includes("Local script wake:") && !given("runner").includes("Local script wake:"),
  );
  await close();
  await world.close();
}

async function failures(): Promise<void> {
  const world = await newWorld("agents-failures");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  await choose(first.agents, agent.id, null, RUNNER_ID);
  await withBackup(first.agents, agent.id);
  setLink(first.link, false);
  await send(first.agents, agent.id, "STEP:offline");
  const offline = await failedDelivery(first.agents, agent.id);
  check("a start that fails on a runner fails with a backup too", (offline.error ?? "").includes("offline"), offline);
  await first.close();

  world.set("signed-out");
  world.set("refused-runner");
  const { agents, close } = await world.openHome();
  await send(agents, agent.id, "STEP:refused");
  const refused = await waitFor("the message to fail", () =>
    agents
      .listQueue(agent.id)
      .deliveries.find((delivery) => delivery.status === "failed" && delivery.id !== offline.id),
  );
  check("a refused sign-in of the runner fails and does not repeat", world.starts("refused").length <= 2, [
    refused,
    world.starts("refused").length,
  ]);
  await close();
  await world.close();
}

async function mainChatRoutine(): Promise<void> {
  const world = await newWorld("agents-routine");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  await choose(first.agents, agent.id, null, RUNNER_ID);
  const routine = first.agents.createRoutine(
    {
      agentId: agent.id,
      name: "Disk check",
      instruction: "STEP:held-routine",
      active: false,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
      runIn: "chat",
    },
    { legacyChat: true },
  );
  await runCauseEffect(first.agents.testRoutine({ agentId: agent.id, routineId: routine.id }));
  await waitFor("the routine", () => world.starts("held-routine").length === 1);
  const oldProcess = processOn(world, "runner", "held-routine");
  await first.close();
  const second = await world.openHome();
  await waitForIdle(second.agents, agent.id);
  const ended = await until(() => providerExited(oldProcess), 20_000);
  check("a routine of the main chat does not work twice after a restart", ended, world.starts("held-routine"));
  await send(second.agents, agent.id, "STEP:held-after");
  world.release("held-after");
  await chatSays(second.agents, agent.id, "Result of held-after");
  check("the main chat works after the lost routine", true);
  await second.close();
  await world.close();
}

async function waitingLane(): Promise<void> {
  const world = await newWorld("agents-lane");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  const taskId = await sideChat(first.agents, agent.id);
  await choose(first.agents, agent.id, taskId, RUNNER_ID);
  await choose(first.agents, agent.id, null, RUNNER_ID);
  await send(first.agents, agent.id, "STEP:held-main");
  await waitFor("the turn", () => world.starts("held-main").length === 1);
  await first.close();
  setLink(first.link, false);
  const second = await world.openHome({ connected: false });
  await waitFor("the main chat to wait", () => second.agents.awaitsRunner(agent.id, null));
  check("only the chat with the lost run waits for its runner", !second.agents.awaitsRunner(agent.id, taskId));
  const waits: boolean[] = [];
  second.runners.onChanged(() => waits.push(second.agents.awaitsRunner(agent.id, null)));
  setLink(second.link, true);
  world.release("held-main");
  await chatSays(second.agents, agent.id, "Result of held-main");
  check("a chat with no lost run does not wait", !second.agents.awaitsRunner(agent.id, null));
  check("the chat hears that its run no longer waits", waits.at(-1) === false, waits);
  await second.close();
  await world.close();
}

function newestVersionServer() {
  const version = "2026-07-28";
  const complete = { resultType: "complete", ttlMs: 0, cacheScope: "private" };
  const results = new Map<string, DynamicRecord>([
    ["server/discover", { supportedVersions: [version], capabilities: { tools: {} } }],
    [
      "tools/list",
      {
        tools: [
          {
            name: "water_garden",
            description: "Water the garden.",
            inputSchema: { type: "object", properties: { litres: { type: "number" } } },
          },
        ],
      },
    ],
    ["tools/call", { content: [{ type: "text", text: "garden-watered" }] }],
  ]);
  return createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      if (request.method !== "POST") return void response.writeHead(405).end();
      const { id, method } = rpcRequest.parse(JSON.parse(body));
      if (request.headers["mcp-protocol-version"] !== version)
        return json(response, 400, {
          jsonrpc: "2.0",
          id,
          error: { code: -32022, message: "Unsupported protocol version", data: { supported: [version] } },
        });
      json(response, 200, { jsonrpc: "2.0", id, result: { ...complete, ...results.get(method) } });
    });
  });
}

async function appTools(): Promise<void> {
  const calls: string[] = [];
  const tools = [
    {
      name: "create_page",
      description: "Create a page in a notebook.",
      inputSchema: { type: "object", properties: { heading: { type: "string" } }, required: ["heading"] },
    },
    { name: "read_page", description: "Read a page.", inputSchema: { type: "object", properties: {} } },
  ];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      if (request.method !== "POST") return void response.writeHead(405).end();
      const message = rpcRequest.parse(JSON.parse(body));
      calls.push(message.method);
      if (message.method === "tools/call")
        return json(response, 200, {
          jsonrpc: "2.0",
          id: message.id,
          result: { content: [{ type: "text", text: "page-made" }] },
        });
      answerMcp(response, message, "notes", tools);
    });
  });
  const app = await listenLocally(server);
  const world = await newWorld("agents-apps");
  const { agents, close } = await world.openHome();
  const config = mcpServerConfig({ name: "Notes", url: `http://127.0.0.1:${app.port}/mcp` });
  await runCauseEffect(agents.saveMcpServer({ config }));
  agents.on("event", (event) => {
    if (event.type === "approval")
      Effect.runFork(agents.respondToApproval({ requestId: event.approval.requestId, decision: "accept" }));
  });
  const agent = await createAgent(agents, "Ada");
  await choose(agents, agent.id, null, RUNNER_ID);
  const ask = async (tool: string, args: unknown) => {
    const before = world.results().length;
    writeFileSync(join(world.root, "ask"), JSON.stringify({ tool, arguments: args }));
    await send(agents, agent.id, "STEP:ask");
    const result = await waitFor(`the answer of ${tool}`, () => world.results()[before]);
    await waitForIdle(agents, agent.id);
    return { success: result.success, text: result.contentItems.map(({ text }) => text).join("") };
  };
  const delegated = await ask("tool_call", {
    name: "openbot.delegate_task",
    arguments: { task: "Say hello.", provider: "codex" },
  });
  check(
    "a subagent of an agent on a runner does not start at home",
    !delegated.success && delegated.text.includes("not on yours"),
    delegated,
  );
  const search = await ask("tool_search", { query: "create page in notebook" });
  check(
    "a search gives the app tools of home with their schemas",
    search.success && search.text.includes("create_page") && search.text.includes('"heading"'),
    search,
  );
  const names = [...search.text.matchAll(/"([a-z_0-9-]+\.create_page)"/gi)].map(([, name]) => name);
  const described = await ask("tool_describe", { names: [names[0], "openbot.create_routine"] });
  check(
    "a description gives app tools and built-in tools together",
    described.success &&
      described.text.includes('"heading"') &&
      described.text.includes("create_routine") &&
      !described.text.includes("notFound"),
    described,
  );
  const partial = await ask("tool_describe", { names: [names[0], "notes.missing_tool"] });
  check(
    "a description with one unknown name keeps the found app tool",
    partial.success && partial.text.includes('"heading"') && partial.text.includes("missing_tool"),
    partial,
  );
  const appName = names[0]?.split(".")[0];
  const typo = await ask("tool_describe", { names: [names[0], `${appName}.typo`, "openbot.create_routine"] });
  check(
    "a description names a wrong tool of a known app",
    typo.success && JSON.stringify(JSON.parse(typo.text).notFound) === JSON.stringify([`${appName}.typo`]),
    typo,
  );
  const down = mcpServerConfig({ name: "Down", url: "http://127.0.0.1:1/mcp" });
  await runCauseEffect(agents.saveMcpServer({ config: down }));
  const unavailable = await ask("tool_describe", { names: ["Down.any_tool", "openbot.no_such_tool"] });
  check(
    "a description names an app that does not answer beside an unknown name",
    unavailable.text.includes("unavailableApps") && unavailable.text.includes("no_such_tool"),
    unavailable,
  );
  const called = await ask("tool_call", { name: names[0], arguments: { heading: "Plan" } });
  check("the found name runs the tool at home", called.success && called.text.includes("page-made"), called);
  const instructions = world.log().flatMap((entry) => (entry.instructions ? [entry.instructions] : []));
  check(
    "the instructions name the search at home and no local schema file",
    instructions.some((text) => text.includes("appTools gives its name")) &&
      !instructions.some((text) => text.includes("<appDataDir>")),
  );
  check(
    "the instructions say that a runner has no Computer Use",
    instructions.some((text) => text.includes("changes the computer of this chat to the OpenBot computer")),
  );
  check(
    "the searches read the tool list one time",
    calls.filter((method) => method === "tools/list").length === 1,
    calls,
  );
  const newest = await listenLocally(newestVersionServer());
  const garden = mcpServerConfig({ name: "Garden", url: `http://127.0.0.1:${newest.port}/mcp` });
  await runCauseEffect(agents.saveMcpServer({ config: garden }));
  const watering = await ask("tool_search", { query: "water the garden" });
  const [wateringTool] = /[a-z_0-9-]+\.water_garden/i.exec(watering.text) ?? [];
  const watered = await ask("tool_call", { name: wateringTool, arguments: { litres: 2 } });
  check(
    "a runner uses an app that accepts only the newest MCP version",
    watering.text.includes('"litres"') && watered.success && watered.text.includes("garden-watered"),
    [watering, watered],
  );
  await close();
  await world.close();
  await app.close();
  await newest.close();
}

async function quietCommand(): Promise<void> {
  const variables: Record<string, string> = {};
  const world = await newWorld("agents-quiet", undefined, variables);
  variables.CODEX_HOME = join(world.root, "runner-codex");
  const sessions = join(variables.CODEX_HOME, "sessions");
  mkdirSync(sessions, { recursive: true });
  const { runners, close } = await world.openHome();
  const workspacePath = join(world.root, "home", "OpenBot", "Agents", "quiet");
  mkdirSync(workspacePath, { recursive: true });
  const { cli, launchProcess } = await runCauseEffect(
    runners.launch(RUNNER_ID, "codex", { id: "quiet", workspacePath }),
  );
  const client = new CodexAppServerClient(
    cli.executable,
    30_000,
    undefined,
    undefined,
    [],
    undefined,
    launchProcess,
    cli.version,
  );
  const seen: string[] = [];
  client.on("notification", ({ method }) => seen.push(method));
  client.start();
  await runCauseEffect(client.request("initialize", {}, decodeRecordResponse));
  const start = async (threadId: string, waits: boolean) => {
    const before = seen.filter((method) => method === "thread/tokenUsage/updated").length;
    const answer = await runCauseEffect(
      client.request("turn/start", { threadId, input: [{ type: "text", text: "STEP:quiet" }] }, decodeRecordResponse),
    );
    await waitFor("the command", () => seen.filter((method) => method === "thread/tokenUsage/updated").length > before);
    const turnId = getString(getRecord(answer, "turn"), "id");
    const records = [
      { type: "event_msg", payload: { type: "task_started", turn_id: turnId } },
      ...(waits
        ? [
            {
              type: "response_item",
              payload: {
                type: "function_call",
                name: "write_stdin",
                call_id: "wait-1",
                arguments: '{"session_id":41}',
              },
            },
          ]
        : []),
    ];
    writeFileSync(
      join(sessions, `rollout-${threadId}.jsonl`),
      records.map((record) => `${JSON.stringify(record)}\n`).join(""),
    );
    return turnId;
  };
  const stopped = async (threadId: string, waits: boolean) => {
    const terminated = () =>
      world
        .log()
        .filter(
          (entry) =>
            entry.method === "thread/backgroundTerminals/terminate" &&
            entry.threadId === threadId &&
            entry.processId === "41",
        );
    const turnId = await start(threadId, waits);
    await runCauseEffect(client.request("turn/interrupt", { threadId, turnId }, decodeRecordResponse));
    return terminated().length;
  };
  await start("thread-quiet", true);
  const from = Date.now();
  const pass = async (first: number, last: number) => {
    for (let minute = first; minute <= last; minute += 1)
      await runCauseEffect(client.checkStalls(from + minute * 60_000));
  };
  await pass(1, 70);
  check("a quiet command on a runner keeps its turn", !seen.includes("error"), seen);
  world.set("command-ended");
  await pass(71, 140);
  check("a turn with no live command ends", seen.includes("error"), seen);
  world.clear("command-ended");
  check("Stop ends a command that Codex waits for on a runner", (await stopped("thread-stopped", true)) === 1);
  check("Stop keeps a command that Codex does not wait for", (await stopped("thread-server", false)) === 0);
  await runCauseEffect(client.stop());
  await close();
  await world.close();
}

async function idleWhenSignedOut(): Promise<void> {
  const world = await newWorld("agents-idle");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  await choose(first.agents, agent.id, null, RUNNER_ID);
  await first.close();
  world.set("signed-out");
  const { agents, close } = await world.openHome({ providerIdleRelease: { afterMs: 300, checkMs: 100 } });
  world.release("held-idle");
  await send(agents, agent.id, "STEP:held-idle");
  await chatSays(agents, agent.id, "Result of held-idle");
  const pid = processOn(world, "runner", "held-idle");
  const ended = await until(() => providerExited(pid), 8_000);
  check("an idle runner process ends when home is signed out", ended);
  await close();
  await world.close();
}

async function runnerEndsWhileAway(provider: "codex" | "claude"): Promise<void> {
  const world = await newWorld(`agents-away-${provider}`, undefined, {}, provider);
  const { link, runners, agents, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  await choose(agents, agent.id, null, RUNNER_ID);
  await send(agents, agent.id, "STEP:first");
  await waitForIdle(agents, agent.id);
  const errors: string[] = [];
  agents.on("event", (event) => {
    if (event.type === "error") errors.push(event.message);
  });
  setLink(link, false);
  await world.restartRunner();
  let reads = 0;
  link.after = async (path) => {
    if (path.endsWith("/process/read")) reads += 1;
  };
  setLink(link, true);
  await waitFor("home to read the ended process", () => reads > 0);
  await send(agents, agent.id, "STEP:second");
  await waitFor("the next answer", () => world.starts("second").length === 1);
  await waitForIdle(agents, agent.id);
  check(`${provider}: an idle process that ended while home was away shows no error`, errors.length === 0, errors);
  const readsBefore = reads;
  await runCauseEffect(world.currentHost().endHome(runners.store.homeId));
  if (provider === "codex") await waitFor("home to hear about the end", () => reads > readsBefore);
  await until(() => errors.length > 0, 500);
  await send(agents, agent.id, "STEP:third");
  await waitFor("the answer after the runner ended the process", () => world.starts("third").length === 1);
  await waitForIdle(agents, agent.id);
  check(`${provider}: an idle process that the runner ends shows no error`, errors.length === 0, errors);
  if (provider === "codex") {
    await send(agents, agent.id, "STEP:held-away");
    await waitFor("the turn", () => world.starts("held-away").length === 1);
    setLink(link, false);
    await world.restartRunner();
    setLink(link, true);
    await waitFor("the error of the lost turn", () => errors.length > 0);
    check("a process that ended in a turn shows an error", true);
  }
  await close();
  await world.close();
}

async function runnerGateway(): Promise<void> {
  const world = await newWorld("agents-gateway", undefined, {
    OPENAI_BASE_URL: "https://gateway.example.test/v1/",
    OPENAI_API_KEY: "test",
    HTTPS_PROXY: "http://proxy.example.test:8080",
  });
  const { agents, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  await choose(agents, agent.id, null, RUNNER_ID);
  world.release("held-gateway");
  await send(agents, agent.id, "STEP:held-gateway");
  await chatSays(agents, agent.id, "Result of held-gateway");
  const pid = processOn(world, "runner", "held-gateway");
  const { argv = [], noProxy = "" } = world.log().find((entry) => entry.pid === pid && entry.argv) ?? {};
  check(
    "Codex on a runner uses the model address of the runner",
    argv[0] === "app-server" &&
      argv.includes("model_provider=openbot_environment") &&
      argv.includes("model_providers.openbot_environment.base_url=https://gateway.example.test/v1"),
    argv,
  );
  check("Codex on a runner reaches local addresses with no proxy", noProxy.includes("localhost"), noProxy);
  await close();
  await world.close();
}

async function lateCapability(): Promise<void> {
  const world = await newWorld("agents-late");
  const { runners, link, close } = await world.openHome();
  const support = (supported: boolean) => {
    link.supported = supported;
    for (const listener of link.changed) listener();
  };
  support(false);
  let changes = 0;
  const stop = runners.onChanged(() => {
    changes += 1;
  });
  support(true);
  check("a runner that reports its support late shows a change", changes > 0);
  stop();
  await close();
  await world.close();
}

async function stopDuringStart(): Promise<void> {
  const held: (() => void)[] = [];
  let holds = false;
  const world = await newWorld("agents-early-stop", () =>
    holds
      ? new Promise<void>((done) => {
          held.push(done);
        })
      : Promise.resolve(),
  );
  const { runners, link, close } = await world.openHome();
  const workspacePath = join(world.root, "home", "OpenBot", "Agents", "early");
  mkdirSync(workspacePath, { recursive: true });
  const { cli, launchProcess } = await runCauseEffect(
    runners.launch(RUNNER_ID, "codex", { id: "early", workspacePath }),
  );
  holds = true;
  let stopSent = false;
  link.before = async (path) => {
    if (path.endsWith("/process/stop")) stopSent = true;
  };
  const host = world.currentHost();
  const start = host.start.bind(host);
  let startEnded = false;
  Object.assign(host, {
    start: (request: RunnerStartRequest) =>
      start(request).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            startEnded = true;
          }),
        ),
      ),
  });
  const child = launchProcess({ command: cli.executable, args: ["app-server"], cwd: workspacePath, env: {} });
  child.once("error", () => undefined);
  await waitFor("the start on the runner", () => held.length > 0);
  child.kill("SIGKILL");
  await waitFor("the stop", () => stopSent);
  await new Promise((done) => realTimeout(done, 300));
  holds = false;
  for (const done of held) done();
  await waitFor("the end of the start", () => startEnded);
  const ended = await until(() => host.runningExecutables().length === 0, 6_000);
  check("a stop during a start ends the process on the runner", ended);
  await close();
  await world.close();
}

async function deletedThread(): Promise<void> {
  const world = await newWorld("agents-deleted");
  const { agents, runners, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  const taskId = await sideChat(agents, agent.id);
  await choose(agents, agent.id, taskId, RUNNER_ID);
  const threadId = agents.runnerThreadId(agent.id, taskId);
  const before = runners.store.runnerFor(agent.id, threadId);
  await runCauseEffect(agents.deleteTask({ agentId: agent.id, taskId }));
  check(
    "a deleted thread leaves no saved computer",
    before === RUNNER_ID && runners.store.runnerFor(agent.id, threadId) === null,
    [before, runners.store.runnerFor(agent.id, threadId)],
  );
  const otherTaskId = await sideChat(agents, agent.id);
  await choose(agents, agent.id, otherTaskId, RUNNER_ID);
  await choose(agents, agent.id, null, RUNNER_ID);
  const threads = [null, otherTaskId].map((id) => agents.runnerThreadId(agent.id, id));
  const places = () => threads.map((thread) => runners.store.runnerFor(agent.id, thread));
  const chosen = places();
  const { store } = runners;
  const forgetAgent = store.forgetAgent.bind(store);
  const other = await createAgent(agents, "Bob");
  store.forgetAgent = () => Effect.fail(new StoredStateFailure({ cause: new Error("The disk is full.") }));
  const kept = await runCauseEffect(agents.deleteAgent(other.id)).then(
    () => "",
    (error: unknown) => String(error),
  );
  store.forgetAgent = forgetAgent;
  check("an agent is deleted when its computer cannot be forgotten", kept === "", kept);
  await runCauseEffect(agents.deleteAgent(agent.id));
  check(
    "a deleted agent leaves no saved computer",
    chosen.every((place) => place === RUNNER_ID) && places().every((place) => place === null),
    [chosen, places()],
  );
  await close();
  await world.close();
}

async function choiceDuringOutlook(): Promise<void> {
  const world = await newWorld("agents-choice");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  await choose(first.agents, agent.id, null, RUNNER_ID);
  await send(first.agents, agent.id, "STEP:held-move");
  await waitFor("the turn", () => world.starts("held-move").length === 1);
  const oldProcess = processOn(world, "runner", "held-move");
  await first.close();
  const held: (() => void)[] = [];
  let holds = true;
  const second = await world.openHome({
    before: (path) =>
      holds && path.endsWith("/runner/open")
        ? new Promise<void>((done) => {
            held.push(done);
          })
        : Promise.resolve(),
  });
  await waitFor("the question to the runner", () => held.length > 0);
  await runCauseEffect(second.agents.chooseRunner({ agentId: agent.id, taskId: null, runnerId: null }));
  holds = false;
  for (const done of held) done();
  await second.ready;
  check("a run ends when its chat moves while home asks about it", await until(() => providerExited(oldProcess)));
  const again = await until(() => world.starts("held-move").length === 2);
  check("the moved message works on the new computer", again && processOn(world, "home", "held-move", 1) > 0);
  await second.close();
  await world.close();
}

async function quitDuringStart(): Promise<void> {
  const world = await newWorld("agents-quit");
  const first = await world.openHome();
  const agent = await createAgent(first.agents, "Ada");
  await choose(first.agents, agent.id, null, RUNNER_ID);
  const atWork = () => world.starts("slow-quit").length === 1;
  await send(first.agents, agent.id, "STEP:slow-quit");
  await waitFor("the message on the runner", atWork);
  await first.close();
  const second = await world.openHome();
  await waitFor("the message to start again at home", () =>
    second.agents.listQueue(agent.id).deliveries.some((delivery) => delivery.status === "starting"),
  );
  await second.close();
  const third = await world.openHome();
  world.release("slow-quit");
  const answered = await chatSays(third.agents, agent.id, "Result of slow-quit").then(
    () => true,
    () => false,
  );
  check("a message that starts on a runner continues after two quits", answered, third.agents.listQueue(agent.id));
  check("it reaches the CLI one time", atWork(), world.starts("slow-quit"));
  await third.close();
  await world.close();
}

async function bigFilesKnown(): Promise<void> {
  const world = await newWorld("agents-big");
  const { agents, close } = await world.openHome();
  const agent = await createAgent(agents, "Ada");
  await choose(agents, agent.id, null, RUNNER_ID);
  const told = async (step: string) => {
    await send(agents, agent.id, `STEP:${step}`);
    await waitForIdle(agents, agent.id);
    return world.starts(step)[0]?.bigFiles;
  };
  const before = await told("small");
  writeFileSync(join(agent.workspacePath, "late.bin"), "l".repeat(21 * 1024 * 1024));
  const added = await told("added");
  check(
    "an agent in an open chat learns of a big file before it works",
    before === undefined && added?.includes('"late.bin" (21 MB)') === true,
    [before, added],
  );
  check("the same list is not sent again", (await told("same")) === undefined, world.starts("same"));
  writeFileSync(join(world.root, "ask"), JSON.stringify({ tool: "read_agent", arguments: { path: "late.bin" } }));
  await told("ask");
  const homeId = readdirSync(world.runnerRoot).find((name) => !name.startsWith(".")) ?? "";
  const file = join(world.runnerRoot, homeId, "Agents", agent.id, "late.bin");
  check("the agent gets the file with its path only", existsSync(file) && !existsSync(`${file}.not-copied`), file);
  check(
    "then the agent learns that no file is missing",
    (await told("after"))?.includes("All your files are on this computer") === true,
    world.starts("after"),
  );
  await close();
  await world.close();
}

async function ownerOnlyChoices(): Promise<void> {
  const asked: string[] = [];
  const chat = { agentRunnerId: null, runnerId: null, runnerName: null, homeName: "Mac", sync: null, problem: null };
  const server = createServer((request, response) => {
    const role = request.headers["x-role"] === "owner" ? "owner" : "member";
    routeRunnerChoices(
      {
        method: request.method ?? "",
        url: new URL(request.url ?? "/", "http://127.0.0.1"),
        request,
        member: { role },
        json: (status, body) => {
          json(response, status, body);
          return "handled";
        },
      },
      {
        list: () => Promise.resolve([]),
        looks: () => [],
        read: () => {
          asked.push(role);
          return chat;
        },
        choose: () => Promise.reject(new Error("Not asked.")),
      },
    ).catch((error: unknown) => json(response, error instanceof HttpError ? error.status : 500, {}));
  });
  const { port, close } = await listenLocally(server);
  const read = async (role: string) =>
    (
      await fetch(`http://127.0.0.1:${port}${RUNNER_CHOICES_ROUTES.read}`, {
        method: "POST",
        headers: { "x-role": role },
        body: JSON.stringify({ agentId: "agent-ada", taskId: null }),
      })
    ).status;
  const answers = [await read("member"), await read("owner")];
  check("only the owner reads the computer of a chat", answers.join() === "403,200" && asked.join() === "owner", [
    answers,
    asked,
  ]);
  await close();
}

const scenarios = {
  bigFilesKnown,
  ownerOnlyChoices,
  quitDuringStart,
  choiceDuringOutlook,
  stopDuringStart,
  deletedThread,
  idleWhenSignedOut,
  codexEndsWhileAway: () => runnerEndsWhileAway("codex"),
  claudeEndsWhileAway: () => runnerEndsWhileAway("claude"),
  runnerGateway,
  lateCapability,
  mainChatRoutine,
  waitingLane,
  appTools,
  quietCommand,
  lostLinkProbe,
  limits,
  steeredTeammate,
  noteBeforeJoinedMessage,
  backgroundWorkAtRestart,
  movedChat,
  runnerLimitWork,
  wakeAtRunnerLimit,
  deletedClaudeHistory,
  spentOnRunner,
  runnerInstructionsFit,
  homeThread,
  homeTurnLimit,
  removedComputer,
  mainChatDecides,
  signedOutChannel,
  homeUpdate,
  stopAllSignedOut,
  failures,
  runnerChat,
  signedOutHome,
  lostAtHome: () => lostProcess("home"),
  lostOnRunner: () => lostProcess("runner"),
  changeDuringStart,
  memberAccess,
  homeRestart,
};
const chosen = process.argv[2];
for (const [name, scenario] of Object.entries(scenarios))
  if (chosen === undefined || chosen === name) {
    await scenario()
      .catch((error: unknown) => check(`${name} finishes`, false, String(error)))
      .finally(() => {
        globalThis.setTimeout = realTimeout;
      });
    for (const close of [...open].reverse()) await close();
  }
report("agents");
