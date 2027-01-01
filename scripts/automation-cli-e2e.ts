import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type AgentModelOption,
  DEFAULT_AGENT_DEFAULTS,
  type Routine,
  type UpdateAgentInput,
} from "@openbot/contracts/ipc";
import { ContextResetBusyError } from "@openbot/contracts/team-protocol/context-reset-v1";
import { sourceText } from "@openbot/i18n/source";
import { registerSecretValue } from "@openbot/logging";
import { RoutineInputError } from "@openbot/team-client/routine-schedule";
import { Effect } from "effect";
import { AgentSettingsRefused } from "../src/backend/agent/agent-settings-refused";
import { UnlistedPromptAnswer } from "../src/backend/agent/inactive-attention-request";
import { ProviderUnavailableError } from "../src/backend/agent/provider-unavailable";
import { AgentLifecycleFailed } from "../src/backend/agent-service";
import { automationRunCommand } from "../src/backend/automation-command";
import { AgentInstructionsRefusedError } from "../src/main/agent-instructions-files";
import {
  AutomationServer,
  type AutomationServerOptions,
  type AutomationTeammateInput,
  type UpdatedAgent,
} from "../src/main/automation-server";

const root = mkdtempSync(join(tmpdir(), "automation-service-"));
const project = resolve(import.meta.dirname, "..");
const reportDirectory = join(project, ".openbot-build", "automation-cli-e2e");
const executable = join(project, "resources", "cli", "openbot-cli.mjs");
const SKIPPED_AT_LIMIT = sourceText("status.agent.routineSkippedUsageLimit");

type State = NonNullable<ReturnType<AutomationServerOptions["delivery"]>>;
type Execution = {
  code: number;
  stdout: string;
  stderr: string;
};

const providerSecret = "local-script-saved-value-7431";
const sendFailures = new Map<string, Error>([
  ["provider broken", new ProviderUnavailableError(`Claude did not accept ${providerSecret}.`)],
  ["send breaks", new Error("An unexpected detail.")],
]);

const outcomes = new Map([
  ["please fail", "error"],
  ["ask me", "question"],
  ["forever", "timeout"],
  ["behind a question", "blocked"],
  ["restart", "reconnect"],
  ["continue later", "continued"],
]);
const announcedNextStep = "Next, I will run the tests.";

function waitingTurn(agentId: string, text: string, id: string) {
  const scenario = outcomes.get(text);
  let count = 0;
  const read = (): State => {
    count++;
    const turnId = count > 1 ? `turn-${id}` : null;
    const common = { turnId, recipientAgentId: agentId, error: null };
    if (count === 1 || scenario === "blocked") return { ...common, status: "queued" };
    if (count === 2 && scenario === "reconnect") restarted = restart();
    if (count === 2 || scenario === "question" || scenario === "timeout") return { ...common, status: "running" };
    if (scenario === "continued")
      return { ...common, status: "completed", earlierTurnIds: [`first-${id}`, `announces-${id}`] };
    return scenario === "error"
      ? { ...common, error: "The provider stopped.", status: "failed" }
      : { ...common, status: "completed" };
  };
  return { read, attention: scenario === "blocked" || scenario === "question" ? agentId : null };
}

let adaAvatarHue: 0 | 30 | null = 30;
const agents = [
  {
    id: "agent-ada",
    name: "Ada",
    allowAutomation: true,
    provider: "claude",
    model: "claude-sonnet-5-5",
    reasoningEffort: "high",
    avatarSeed: "agent-ada",
    get avatarHue() {
      return adaAvatarHue;
    },
    avatarUrl: null,
  },
  {
    id: "agent-bo",
    name: "Bo",
    allowAutomation: false,
    provider: "claude",
    model: "claude-sonnet-5-5",
    reasoningEffort: "high",
    avatarSeed: "agent-bo",
    avatarHue: null,
    avatarUrl: null,
  },
  {
    id: "agent-cy",
    name: "Cy",
    allowAutomation: true,
    provider: "codex",
    model: "gpt-6.2-astra",
    reasoningEffort: "high",
    providerAccountId: "a1111111111111111",
    avatarSeed: "agent-cy:flat:0",
    avatarHue: 215,
    avatarUrl: null,
  },
] as const;
const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const avatarRenders: { agentId: string; size: number; state: string; frames: number }[] = [];
let avatarFallback = false;
function fakeAvatarPng(agentId: string, size: number, state = "idle", frames = 1): Buffer {
  return Buffer.concat([PNG_HEADER, Buffer.from(`${agentId}:${size}:${state}:${frames}`, "utf8")]);
}
function model(
  provider: AgentModelOption["provider"],
  id: string,
  defaultReasoningEffort: AgentModelOption["defaultReasoningEffort"],
  supportedReasoningEfforts: AgentModelOption["supportedReasoningEfforts"],
): AgentModelOption {
  return { provider, id, name: id, description: "", defaultReasoningEffort, supportedReasoningEfforts };
}
const models = [
  model("claude", "claude-sonnet-5-5", "high", ["low", "medium", "high"]),
  model("claude", "claude-opus-5-5", "high", ["low", "medium", "high", "max"]),
  model("codex", "gpt-5.5", "medium", ["low", "medium"]),
  model("opencode", "opencode/big-pickle", "medium", ["low", "medium"]),
];
const secondAccountModels = [model("codex", "gpt-6.2-astra", "medium", ["low", "medium", "high", "max"])];
const deliveries = new Map<string, ReturnType<typeof waitingTurn>>();
const updates: UpdateAgentInput[] = [];
const cleared: string[] = [];
const teammates: AutomationTeammateInput[] = [];
const routines = new Map<string, Routine>();
const instructions = new Map<string, string>([["agent-ada", "# Ada\nBe brief."]]);
let busy = false;
let approvalCommand: string | null = null;
let openQuestion: { detached?: true } | null = null;
let activity: ReturnType<AutomationServerOptions["agentActivity"]> = new Map();
let automationRunsPerHour = DEFAULT_AGENT_DEFAULTS.automationRunsPerHour;
let turnedOff: ReadonlySet<string> | undefined;
let atLimit = false;

const options: AutomationServerOptions = {
  root,
  serverName: () => null,
  listAgents: () => agents,
  renderAvatar: async (agent, { size, state, frames }) => {
    avatarRenders.push({ agentId: agent.id, size, state, frames });
    return { bytes: fakeAvatarPng(agent.id, size, state, frames), fallback: avatarFallback };
  },
  agentDefaults: () => ({ ...DEFAULT_AGENT_DEFAULTS, automationRunsPerHour }),
  agentModels: (choice) =>
    choice.provider === "codex" && choice.providerAccountId === "a1111111111111111"
      ? [...models, ...secondAccountModels]
      : models,
  poolModel: (provider, id) =>
    provider === "codex" && id === "gpt-pool-1" ? model("codex", "gpt-pool-1", "medium", ["low", "medium"]) : undefined,
  hiddenModels: () => turnedOff,
  providerStatuses: () => [{ id: "opencode", state: "not-installed", message: null }],
  listRoutines: (agentId) => [...routines.values()].filter((routine) => routine.agentId === agentId),
  createRoutine: (input) => {
    const id = `routine-${routines.size + 1}`;
    const routine: Routine = {
      id,
      agentId: input.agentId,
      name: input.name,
      instruction: input.instruction,
      active: input.active,
      timezone: input.timezone,
      trigger: {
        id: `trigger-${id}`,
        routineId: id,
        schedule: input.schedule,
        nextRunAt: "2026-12-16T09:00:00.000Z",
        createdAt: "2026-12-15T09:00:00.000Z",
        updatedAt: "2026-12-15T09:00:00.000Z",
      },
      createdAt: "2026-12-15T09:00:00.000Z",
      updatedAt: "2026-12-15T09:00:00.000Z",
    };
    routines.set(id, routine);
    return routine;
  },
  updateRoutine: (input) => {
    const current = routines.get(input.routineId);
    if (!current || current.agentId !== input.agentId) throw new RoutineInputError("This routine no longer exists.");
    const routine: Routine = {
      ...current,
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.instruction === undefined ? {} : { instruction: input.instruction }),
      ...(input.active === undefined ? {} : { active: input.active }),
      ...(input.schedule === undefined ? {} : { trigger: { ...current.trigger, schedule: input.schedule } }),
    };
    routines.set(routine.id, routine);
    return routine;
  },
  deleteRoutine: (input) => {
    const current = routines.get(input.routineId);
    if (!current || current.agentId !== input.agentId)
      return Effect.fail({ cause: new RoutineInputError("This routine no longer exists.") });
    routines.delete(input.routineId);
    return Effect.void;
  },
  readInstructions: async (agentId) => {
    const text = instructions.get(agentId);
    return { fileName: "AGENTS.md", exists: text !== undefined, text: text ?? "" };
  },
  saveInstructions: async (input) => {
    if ((instructions.get(input.agentId) ?? "") !== input.expected)
      throw new AgentInstructionsRefusedError("The instructions changed. Read them again.");
    instructions.set(input.agentId, input.text);
    return { fileName: "AGENTS.md", exists: true, text: input.text };
  },
  createTeammate: (input) => {
    teammates.push(input);
    const agent: UpdatedAgent = {
      id: `agent-new-${teammates.length}`,
      name: input.name,
      title: input.title ?? "",
      description: input.description,
      provider: input.runtime.provider ?? "claude",
      model: input.runtime.model ?? "claude-sonnet-5-5",
      reasoningEffort: input.runtime.reasoningEffort ?? "high",
    };
    return Effect.succeed(agent);
  },
  runRoutine: ({ waitId }) =>
    Effect.succeed(
      atLimit
        ? { id: "run-skipped", deliveryId: null, status: "cancelled", error: SKIPPED_AT_LIMIT }
        : {
            id: "run-queued",
            deliveryId: "delivery-of-run",
            status: "queued",
            error: null,
            ...(waitId ? { waitMatched: false, ...(waitId === "near" ? { wokenWaitId: "wait-1" } : {}) } : {}),
          },
    ),
  sendMessage: ({ agentId, text }) => {
    const failure = sendFailures.get(text);
    if (failure) return Effect.fail(new AgentLifecycleFailed({ operation: "send message", cause: failure }));
    const key = `delivery-${1 + deliveries.size}`;
    deliveries.set(key, waitingTurn(agentId, text, key));
    return Effect.succeed({
      deliveries: [{ recipientAgentId: agentId, id: key, position: 1, status: "queued" as const }],
      messageId: `message-${key}`,
    });
  },
  agentActivity: () => activity,
  getLocalAttention: (agentId) => {
    const waiting = Array.from(deliveries.values()).at(-1)?.attention === agentId;
    return {
      prompts: openQuestion
        ? [
            {
              requestId: "prompt-1",
              requiresOpenBot: false,
              questions: [{ id: "build", header: "Build", question: "Which build?", isSecret: false, options: null }],
              ...openQuestion,
            },
          ]
        : [],
      approvals:
        waiting && approvalCommand
          ? [
              {
                requestId: "approval-1",
                agentId,
                threadId: "thread-ada",
                turnId: "turn-ada",
                kind: "command" as const,
                command: approvalCommand,
                cwd: null,
                reason: null,
                grantRoot: null,
                permissions: null,
              },
            ]
          : [],
      browserTakeovers: waiting ? [{ requestId: "takeover-1", requiresOpenBot: true }] : [],
    };
  },
  respondToLocalAttention: (_agentId, input) =>
    input.kind === "prompt" && input.requestId === "choice-only"
      ? Effect.fail(
          new AgentLifecycleFailed({
            operation: "respondToLocalAttention",
            cause: new UnlistedPromptAnswer(sourceText("error.backend.promptChoiceOnly")),
          }),
        )
      : Effect.void,
  delivery: (id) => deliveries.get(id)?.read() ?? null,
  turnAnswer: (_, turn) => (turn.startsWith("announces-") ? announcedNextStep : `Answer of ${turn}`),
  updateAgent: (change) => {
    if (busy) return Effect.fail({ cause: new AgentSettingsRefused("Wait until the agent is idle.") });
    if (change.providerAccountId === "a0000000000000000") return Effect.fail({ cause: new Error("disk full") });
    updates.push(change);
    const { provider, model, reasoningEffort, name } = agents[0];
    const saved: UpdatedAgent = {
      provider: change.provider ?? provider,
      model: change.model ?? model,
      reasoningEffort: change.reasoningEffort ?? reasoningEffort,
      id: change.agentId,
      title: change.title ?? "",
      description: change.description ?? "",
      name: change.name ?? name,
    };
    return Effect.succeed(change.providerAccountId ? { ...saved, providerAccountId: change.providerAccountId } : saved);
  },
  clearAgentContext: (id) => {
    if (!busy) {
      cleared.push(id);
      return Effect.void;
    }
    const cause = new ContextResetBusyError("Wait for the active turn to finish.");
    return Effect.fail({ cause });
  },
};
let server = new AutomationServer(options);
let restarted: Promise<void> | null = null;
function restart(): Promise<void> {
  const old = server;
  server = new AutomationServer(options);
  return Effect.runPromise(Effect.andThen(old.stop(), server.sync()));
}

const checks: { name: string; passed: boolean; detail: object | null }[] = [];
const outputs: string[] = [];
const parsed = (result: Execution) => JSON.parse(result.stdout);

function cliBinary(args: string[], directory = root): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  const env = { ...process.env, OPENBOT_AUTOMATION_DIR: directory };
  return new Promise((resolve, reject) => {
    const child = execFile(
      "node",
      [executable, ...args],
      { encoding: "buffer", timeout: 30000, env },
      (cause, stdout, stderr) => {
        if (cause && typeof cause.code !== "number") {
          reject(cause);
          return;
        }
        resolve({
          code: typeof cause?.code === "number" ? cause.code : 0,
          stdout,
          stderr: stderr.toString("utf8"),
        });
      },
    );
    child.stdin?.end();
  });
}

function cli(args: string[], input = "", directory = root): Promise<Execution> {
  return cliIn({ OPENBOT_AUTOMATION_DIR: directory }, args, input);
}

function cliIn(environment: Record<string, string>, args: string[], input = ""): Promise<Execution> {
  const env = { ...process.env, ...environment };
  return new Promise((resolve, reject) => {
    const child = execFile(
      "node",
      [executable, ...args],
      { encoding: "utf8", timeout: 30000, env },
      (cause, stdout, stderr) => {
        if (cause && typeof cause.code !== "number") {
          reject(cause);
          return;
        }
        resolve({ code: typeof cause?.code === "number" ? cause.code : 0, stdout, stderr });
      },
    );
    child.stdin?.end(input);
  });
}

async function interruptedReply(): Promise<void> {
  const folder = mkdtempSync(join(root, "broken-reply-"));
  let clearRequests = 0;
  const partial = createServer((request, response) => {
    if (request.url === "/v1/agents") {
      response.end(JSON.stringify(agents));
      return;
    }
    if (request.url === "/v1/agents/agent-ada/context/clear") clearRequests++;
    response.writeHead(200, { "Content-Length": "256", Connection: "close" });
    response.end('{"cleared":');
  });
  try {
    await new Promise<void>((ready, reject) => {
      partial.once("error", reject);
      partial.listen(0, "127.0.0.1", ready);
    });
    const address = partial.address();
    assert(address && typeof address !== "string");
    writeFileSync(join(folder, "url"), `http://127.0.0.1:${address.port}`);
    writeFileSync(join(folder, "token"), "local-test");
    const output = await cli(["agent", "new-chat", "Ada", "--json"], "", folder);
    const result = parsed(output);
    checks.push({
      name: "A truncated success reply cannot confirm a new chat or repeat the request",
      passed: clearRequests === 1 && output.code === 1 && result.ok === false && result.cleared === undefined,
      detail: { clearRequests, code: output.code },
    });
  } finally {
    partial.closeAllConnections();
    partial.close();
  }
}

async function serversOnThisComputer(): Promise<void> {
  const home = mkdtempSync(join(root, "home-"));
  const settings = process.platform === "darwin" ? join(home, "Library", "Application Support") : home;
  const data = join(settings, "OpenBot");
  const folder = (id: string) => join(data, "local-servers", id, "automation");
  const environment = { OPENBOT_AUTOMATION_DIR: "", HOME: home, XDG_CONFIG_HOME: home, APPDATA: home };
  const run = (...args: string[]) => cliIn(environment, args);
  const ada = "agent-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const sent: string[] = [];
  let reads = 0;
  let restartedAdded: Promise<void> | null = null;
  const studioOptions: AutomationServerOptions = {
    ...options,
    root: folder("11111111-1111-4111-8111-111111111111"),
    serverName: () => "Studio ż",
    listAgents: () => [
      { ...agents[0], id: "agent-dee", name: "Dee" },
      { ...agents[0], id: ada, name: "Ada" },
    ],
    sendMessage: (input) => {
      sent.push(input.agentId);
      return options.sendMessage(input);
    },
    delivery: (id) => {
      reads++;
      if (reads === 2) {
        const old = studio;
        studio = new AutomationServer(studioOptions);
        restartedAdded = Effect.runPromise(Effect.andThen(old.stop(), studio.sync()));
      }
      return options.delivery(id);
    },
  };
  let studio = new AutomationServer(studioOptions);
  const first = new AutomationServer({ ...options, root: join(data, "automation"), serverName: () => "First" });
  const add = (name: string, passed: boolean, result: Execution) =>
    checks.push({ name, passed, detail: { code: result.code } });
  try {
    const none = await run("list");
    add("With no server, the error names both folders", none.code === 5 && none.stderr.includes("local-servers"), none);
    await Effect.runPromise(studio.sync());
    const only = await run("list");
    add(
      "Find the agents of an added server with no variable set",
      only.code === 0 && only.stdout === `agent-dee\tDee\tStudio ż\n${ada}\tAda\tStudio ż\n`,
      only,
    );
    await Effect.runPromise(first.sync());
    const dead = folder("22222222-2222-4222-8222-222222222222");
    mkdirSync(dead, { recursive: true });
    writeFileSync(join(dead, "url"), "http://127.0.0.1:9");
    writeFileSync(join(dead, "token"), "old");
    const both = await run("list", "--json");
    const listed = parsed(both).agents.map((agent: { id: string; server?: string }) => [agent.id, agent.server]);
    add(
      "List all servers, and warn about one that does not answer",
      both.code === 0 &&
        both.stderr.includes("Some agents can be missing. OpenBot does not answer") &&
        isDeepStrictEqual(listed, [
          ["agent-ada", undefined],
          ["agent-cy", undefined],
          ["agent-dee", "Studio ż"],
          [ada, "Studio ż"],
        ]),
      both,
    );
    const byName = await run("run", "Ada", "hello");
    add("A name of the first server stays on the first server", byName.code === 0 && sent.length === 0, byName);
    const byId = await run("run", ada, "hello");
    add("An ID reaches the added server", byId.code === 0 && isDeepStrictEqual(sent, [ada]), byId);
    const unsure = await run("run", "Dee", "hello");
    add(
      "A name on an added server needs the ID while another server does not answer",
      unsure.code === 5 && sent.length === 1 && unsure.stderr.includes("Use the agent ID."),
      unsure,
    );
    rmSync(dead, { recursive: true });
    const waited = await run("run", "Dee", "hello", "--json", "--wait");
    await restartedAdded;
    add(
      "A wait continues on the same added server after it restarts",
      waited.code === 0 && restartedAdded !== null && parsed(waited).status === "completed" && sent[1] === "agent-dee",
      waited,
    );
    await Effect.runPromise(first.stop());
    writeFileSync(join(data, "automation", "url"), "http://127.0.0.1:9");
    writeFileSync(join(data, "automation", "token"), "old");
    const silent = await run("run", "Ada", "hello");
    add(
      "A name does not move to an added server when the first server does not answer",
      silent.code === 5 && sent.length === 2 && silent.stderr.includes("does not answer"),
      silent,
    );
  } finally {
    await Effect.runPromise(Effect.andThen(first.stop(), studio.stop()));
  }
}

async function check(
  name: string,
  command: string[],
  exit: number,
  accepts: (result: Execution) => boolean,
  input?: string,
) {
  const result = await cli(command, input);
  const { stdout, stderr, code } = result;
  outputs.push(stdout, stderr);
  const detail = {
    code,
    expected: exit,
    stdoutBytes: Buffer.byteLength(stdout),
    stderrBytes: Buffer.byteLength(stderr),
  };
  checks.push({ name, detail, passed: code === exit && accepts(result) });
}

function jsonCase(
  name: string,
  args: string[],
  exit: number,
  expected: Record<string, string | string[]>,
  input?: string,
) {
  return check(
    name,
    [...args, "--json"],
    exit,
    (result) => {
      const value = parsed(result);
      return Object.entries(expected).every(([key, wanted]) => isDeepStrictEqual(value[key], wanted));
    },
    input,
  );
}
async function postSettings(
  agentId: string,
  body: Pick<UpdateAgentInput, "reasoningEffort"> | Pick<UpdateAgentInput, "provider">,
): Promise<number> {
  return post(`/v1/agents/${agentId}/settings`, body);
}
interface RawRequest {
  waitId?: string;
  answers?: Record<string, string[]>;
  name?: string;
  description?: string;
  initialMessage?: string;
  access?: string;
  text?: string;
  expected?: string;
  reasoningEffort?: UpdateAgentInput["reasoningEffort"];
  provider?: UpdateAgentInput["provider"];
  instruction?: string;
  schedule?: Routine["trigger"]["schedule"];
  clientMessageId?: string;
}

function connectionValue(file: "url" | "token") {
  return readFileSync(join(root, file), "utf8").trim();
}

async function post(path: string, body: RawRequest): Promise<number> {
  return (await postForText(path, body)).status;
}

async function postForText(path: string, body: RawRequest): Promise<{ status: number; text: string }> {
  const url = connectionValue("url");
  const bearer = connectionValue("token");
  const response = await fetch(`${url}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  outputs.push(text);
  return { status: response.status, text };
}

let completed = false;
try {
  await Effect.runPromise(server.sync());
  const token = connectionValue("token");

  await check("The list omits agents that disable scripts", ["list", "--json"], 0, (output) => {
    const { ok, agents: rows } = parsed(output);
    return ok === true && rows.length === 2 && rows[0].name === "Ada" && rows[1].name === "Cy";
  });
  const turnStartedAt = "2026-12-26T09:00:00.000Z";
  const statusCase = (
    name: string,
    expected: { status: string; turnStartedAt: string | null; queuedMessages: number },
  ) =>
    check(name, ["list", "--json"], 0, (run) => {
      const { status, turnStartedAt, queuedMessages } = parsed(run).agents[0];
      return isDeepStrictEqual({ status, turnStartedAt, queuedMessages }, expected);
    });
  await statusCase("The list shows an idle agent as ready", {
    status: "ready",
    turnStartedAt: null,
    queuedMessages: 0,
  });
  activity = new Map([["agent-ada", { working: false, turnStartedAt: null, queuedMessages: 2 }]]);
  await statusCase("The list shows an agent with only waiting messages as queued", {
    status: "queued",
    turnStartedAt: null,
    queuedMessages: 2,
  });
  activity = new Map([["agent-ada", { working: true, turnStartedAt: Date.parse(turnStartedAt), queuedMessages: 1 }]]);
  await statusCase("The list shows a working agent with its start time and queue", {
    status: "working",
    turnStartedAt,
    queuedMessages: 1,
  });
  openQuestion = { detached: true };
  await statusCase("A question that the agent went on without does not hide its work", {
    status: "working",
    turnStartedAt,
    queuedMessages: 1,
  });
  openQuestion = {};
  await statusCase("The list shows an agent that waits for an answer as needs-person", {
    status: "needs-person",
    turnStartedAt,
    queuedMessages: 1,
  });
  openQuestion = null;
  await check(
    "Another command does not repeat the status from before it",
    ["run", "Ada", "status", "--json"],
    0,
    (run) => {
      const { agent, status } = parsed(run);
      return (
        agent.id === "agent-ada" &&
        !("access" in agent) &&
        !("status" in agent) &&
        !("turnStartedAt" in agent) &&
        !("avatarVersion" in agent) &&
        status === "queued"
      );
    },
  );
  {
    const listBefore = parsed(await cli(["list", "--json"]));
    const adaVersionBefore: string = listBefore.agents[0].avatarVersion;
    const baseUrl = connectionValue("url");
    const bearer = connectionValue("token");
    const authHeaders = { authorization: `Bearer ${bearer}` };
    const defaultReply = await fetch(`${baseUrl}/v1/agents/agent-ada/avatar`, { headers: authHeaders });
    const defaultBytes = Buffer.from(await defaultReply.arrayBuffer());
    const defaultEtag = defaultReply.headers.get("etag");
    checks.push({
      name: "GET /v1/agents/:agentId/avatar returns a PNG with ETag and default size 256",
      passed:
        defaultReply.status === 200 &&
        defaultReply.headers.get("content-type") === "image/png" &&
        defaultReply.headers.get("x-content-type-options") === "nosniff" &&
        defaultEtag === `"${adaVersionBefore}-256"` &&
        defaultBytes.equals(fakeAvatarPng("agent-ada", 256)),
      detail: {
        status: defaultReply.status,
        contentType: defaultReply.headers.get("content-type"),
        etag: defaultEtag,
        bytes: defaultBytes.length,
      },
    });
    const rendersBefore304 = avatarRenders.length;
    const notModified = await fetch(`${baseUrl}/v1/agents/agent-ada/avatar`, {
      headers: { ...authHeaders, "if-none-match": defaultEtag ?? "" },
    });
    checks.push({
      name: "GET /v1/agents/:agentId/avatar honors If-None-Match without re-rendering",
      passed: notModified.status === 304 && avatarRenders.length === rendersBefore304,
      detail: { status: notModified.status, rendersBefore304, rendersAfter: avatarRenders.length },
    });
    avatarFallback = true;
    const fallbackReply = await fetch(`${baseUrl}/v1/agents/agent-ada/avatar?size=64`, { headers: authHeaders });
    avatarFallback = false;
    checks.push({
      name: "GET /v1/agents/:agentId/avatar omits ETag and sets no-store on fallback render",
      passed:
        fallbackReply.status === 200 &&
        fallbackReply.headers.get("etag") === null &&
        fallbackReply.headers.get("cache-control") === "no-store",
      detail: {
        status: fallbackReply.status,
        etag: fallbackReply.headers.get("etag"),
        cacheControl: fallbackReply.headers.get("cache-control"),
      },
    });
    const sizedReply = await fetch(`${baseUrl}/v1/agents/agent-ada/avatar?size=144`, { headers: authHeaders });
    const sizedBytes = Buffer.from(await sizedReply.arrayBuffer());
    checks.push({
      name: "GET /v1/agents/:agentId/avatar supports ?size=144",
      passed:
        sizedReply.status === 200 &&
        sizedReply.headers.get("etag") === `"${adaVersionBefore}-144"` &&
        sizedReply.headers.get("x-avatar-frames") === "1" &&
        sizedReply.headers.get("x-avatar-fps") === "0" &&
        sizedBytes.equals(fakeAvatarPng("agent-ada", 144)),
      detail: { status: sizedReply.status, etag: sizedReply.headers.get("etag") },
    });
    const spriteReply = await fetch(`${baseUrl}/v1/agents/agent-ada/avatar?size=144&state=working&frames=12`, {
      headers: authHeaders,
    });
    const spriteBytes = Buffer.from(await spriteReply.arrayBuffer());
    const readyAlias = await fetch(`${baseUrl}/v1/agents/agent-ada/avatar?size=144&state=ready`, {
      headers: authHeaders,
    });
    checks.push({
      name: "GET /v1/agents/:agentId/avatar supports state and multi-frame sprite sheets",
      passed:
        spriteReply.status === 200 &&
        spriteReply.headers.get("etag") === `"${adaVersionBefore}-144-working-12"` &&
        spriteReply.headers.get("x-avatar-frames") === "12" &&
        spriteReply.headers.get("x-avatar-fps") === "8" &&
        spriteBytes.equals(fakeAvatarPng("agent-ada", 144, "working", 12)) &&
        readyAlias.status === 200 &&
        readyAlias.headers.get("etag") === `"${adaVersionBefore}-144"`,
      detail: {
        spriteStatus: spriteReply.status,
        spriteEtag: spriteReply.headers.get("etag"),
        spriteFps: spriteReply.headers.get("x-avatar-fps"),
        readyEtag: readyAlias.headers.get("etag"),
      },
    });
    const badQueries = await Promise.all(
      [
        "size=10",
        "size=513",
        "size=abc",
        "size=144.5",
        "state=bogus",
        "frames=0",
        "frames=17",
        "size=512&frames=9",
      ].map(async (query) => {
        const reply = await fetch(`${baseUrl}/v1/agents/agent-ada/avatar?${query}`, { headers: authHeaders });
        return reply.status;
      }),
    );
    const wrongMethod = await fetch(`${baseUrl}/v1/agents/agent-ada/avatar`, {
      method: "POST",
      headers: authHeaders,
    });
    const disabledAgent = await fetch(`${baseUrl}/v1/agents/agent-bo/avatar`, { headers: authHeaders });
    const missingAgent = await fetch(`${baseUrl}/v1/agents/agent-missing/avatar`, { headers: authHeaders });
    checks.push({
      name: "GET /v1/agents/:agentId/avatar rejects invalid queries, wrong methods and disallowed agents",
      passed:
        badQueries.every((status) => status === 400) &&
        wrongMethod.status === 405 &&
        disabledAgent.status === 403 &&
        missingAgent.status === 404,
      detail: {
        badQueries,
        wrongMethod: wrongMethod.status,
        disabledAgent: disabledAgent.status,
        missingAgent: missingAgent.status,
      },
    });
    const savedAvatarPath = join(root, "ada-avatar.png");
    await check(
      "agent avatar saves a PNG sprite sheet with --out, --size, --state and --frames",
      [
        "agent",
        "avatar",
        "Ada",
        "--out",
        savedAvatarPath,
        "--size",
        "96",
        "--state",
        "working",
        "--frames",
        "6",
        "--json",
      ],
      0,
      (run) => {
        const value = parsed(run);
        const written = readFileSync(savedAvatarPath);
        return (
          value.ok === true &&
          value.mimeType === "image/png" &&
          value.size === 96 &&
          value.state === "working" &&
          value.frames === 6 &&
          value.fps === 4 &&
          value.avatarVersion === adaVersionBefore &&
          written.equals(fakeAvatarPng("agent-ada", 96, "working", 6))
        );
      },
    );
    const rawStdout = await cliBinary(["agent", "avatar", "Ada", "--out", "-", "--size", "72"]);
    checks.push({
      name: "agent avatar writes raw PNG bytes to stdout with --out -",
      passed: rawStdout.code === 0 && rawStdout.stdout.equals(fakeAvatarPng("agent-ada", 72)),
      detail: { code: rawStdout.code, bytes: rawStdout.stdout.length },
    });
    await check(
      "agent avatar returns pngBase64 with --json and no --out",
      ["agent", "avatar", "Ada", "--size", "128", "--json"],
      0,
      (run) => {
        const value = parsed(run);
        return (
          value.ok === true &&
          value.size === 128 &&
          value.avatarVersion === adaVersionBefore &&
          Buffer.from(value.pngBase64, "base64").equals(fakeAvatarPng("agent-ada", 128))
        );
      },
    );
    await check(
      "agent avatar refuses missing --out without --json and --out - with --json",
      ["agent", "avatar", "Ada"],
      2,
      (run) => run.stderr.includes("--out"),
    );
    await check(
      "agent avatar refuses --out - with --json",
      ["agent", "avatar", "Ada", "--out", "-", "--json"],
      2,
      (run) => parsed(run).ok === false,
    );
    adaAvatarHue = 0;
    const listAfter = parsed(await cli(["list", "--json"]));
    adaAvatarHue = 30;
    checks.push({
      name: "avatarVersion changes when the agent avatar changes",
      passed:
        typeof listAfter.agents[0].avatarVersion === "string" && listAfter.agents[0].avatarVersion !== adaVersionBefore,
      detail: { before: adaVersionBefore, after: listAfter.agents[0].avatarVersion },
    });
  }
  activity = new Map();
  deliveries.clear();
  const answer = (index: number) => `Answer of turn-delivery-${index}`;
  await jsonCase("Queue a message by name", ["run", "ada", "first"], 0, { deliveryId: "delivery-1", status: "queued" });
  await check(
    "Read plain text after completion",
    ["run", "Ada", "second", "--wait"],
    0,
    ({ stdout }) => stdout.trim() === answer(2),
  );
  await jsonCase(
    "Read a message from stdin by agent ID",
    ["run", "agent-ada", "-", "--wait"],
    0,
    { answer: answer(3), status: "completed" },
    "third",
  );
  await jsonCase("Return the provider failure", ["run", "Ada", "please fail", "--wait"], 1, {
    error: "The provider stopped.",
    status: "failed",
  });
  await jsonCase("Stop for an answer", ["run", "Ada", "ask me", "--wait"], 3, { state: "needs-person" });
  await check(
    "Stop waiting at the time limit",
    ["run", "Ada", "forever", "--timeout", "3s", "--wait"],
    4,
    ({ stdout }) => stdout.includes("Timed out"),
  );
  await jsonCase("Read a finished request again", ["status", "Ada", "delivery-2"], 0, { answer: answer(2) });
  await jsonCase("A continued task also gives its earlier answers", ["run", "Ada", "continue later", "--wait"], 0, {
    answer: `Answer of turn-delivery-${deliveries.size + 1}`,
    earlierAnswers: [`Answer of first-delivery-${deliveries.size + 1}`],
    status: "completed",
  });
  const continued = deliveries.size;
  await check(
    "The text of a continued task shows the earlier answer first",
    ["status", "Ada", `delivery-${continued}`],
    0,
    ({ stdout }) => stdout.trim() === `Answer of first-delivery-${continued}\n\n${answer(continued)}`,
  );
  await check(
    "a task queued behind a question exits 3",
    ["run", "Ada", "behind a question", "--wait", "--json"],
    3,
    (run) => parsed(run).state === "needs-person",
  );
  openQuestion = { detached: true };
  await jsonCase(
    "A question that no longer holds the turn does not stop the wait",
    ["run", "Ada", "go on", "--wait"],
    0,
    {
      status: "completed",
    },
  );
  openQuestion = {};
  await jsonCase("A question with no mark stops the wait", ["run", "Ada", "hold", "--wait"], 3, {
    state: "needs-person",
  });
  openQuestion = null;
  await check("status of an unknown delivery exits 1", ["status", "Ada", "delivery-404"], 1, (run) => {
    return run.stderr.length > 0;
  });
  const sent = deliveries.size;
  await check(
    "a wrong --timeout exits 2 and sends nothing",
    ["run", "Ada", "hello", "--wait", "--timeout", "soon"],
    2,
    (run) => {
      return run.stderr.length > 0 && deliveries.size === sent;
    },
  );
  const cliError = (name: string, args: string[], exit: number, explanation: string) =>
    check(name, args, exit, ({ stderr }) => stderr.includes(explanation));
  await cliError("Hide the disabled agent", ["run", "Bo", "test"], 5, 'No agent "Bo"');
  await cliError("Require message text", ["run", "Ada"], 2, "Usage:");
  const oldUrl = connectionValue("url");
  await check(
    "Resume the active request on the new server",
    ["run", "Ada", "restart", "--json", "--wait"],
    0,
    (result) => parsed(result).status === "completed" && oldUrl !== connectionValue("url"),
  );
  await restarted;
  const newToken = connectionValue("token");
  const account = "a0123456789abcdef";
  await check(
    "Change the runtime account",
    ["agent", "set-account", "Ada", account],
    0,
    ({ stdout }) => updates.at(-1)?.providerAccountId === account && stdout.includes(`account ${account}`),
  );
  const selected = "claude-opus-5-5";
  await check(
    "Save the model and reasoning effort",
    ["agent", "set-model", "Ada", selected, "--effort", "max", "--json"],
    0,
    (result) => updates.at(-1)?.reasoningEffort === "max" && parsed(result).agent.model === selected,
  );
  await check(
    "set-model takes the provider from the model",
    ["agent", "set-model", "Ada", "gpt-5.5"],
    0,
    ({ stdout }) => {
      const update = updates.at(-1);
      return (
        update?.provider === "codex" &&
        update.model === "gpt-5.5" &&
        update.reasoningEffort === "medium" &&
        stdout.trim() === "Ada: codex gpt-5.5 (medium), account default."
      );
    },
  );
  await check(
    "set-model accepts a model of a pooled account",
    ["agent", "set-model", "Ada", "gpt-pool-1", "--provider", "codex"],
    0,
    () => updates.at(-1)?.provider === "codex" && updates.at(-1)?.model === "gpt-pool-1",
  );
  const effortStatus = await postSettings("agent-cy", { reasoningEffort: "max" });
  checks.push({
    name: "an effort change checks the models of the agent's own account",
    passed: effortStatus === 200 && updates.at(-1)?.agentId === "agent-cy" && updates.at(-1)?.reasoningEffort === "max",
    detail: { effortStatus, update: updates.at(-1) },
  });
  turnedOff = new Set(["claude-sonnet-5-5"]);
  const shownStatus = await postSettings("agent-ada", { provider: "claude" });
  turnedOff = undefined;
  checks.push({
    name: "a provider-only change skips a model that an admin turned off",
    passed: shownStatus === 200 && updates.at(-1)?.provider === "claude" && updates.at(-1)?.model === "claude-opus-5-5",
    detail: { shownStatus, update: updates.at(-1) },
  });
  const updateCount = updates.length;
  await check(
    "a model of another account is not available to an agent on the default account",
    ["agent", "set-model", "Ada", "gpt-6.2-astra"],
    1,
    (run) => run.stderr.includes("gpt-6.2-astra") && updates.length === updateCount,
  );
  await check(
    "an effort that the model does not support exits 1",
    ["agent", "set-model", "Ada", "claude-sonnet-5-5", "--effort", "max"],
    1,
    (run) => run.stderr.includes("max") && updates.length === updateCount,
  );
  await check(
    "a model of a provider that is not installed exits 1 with the reason",
    ["agent", "set-model", "Ada", "opencode/big-pickle"],
    1,
    (run) => run.stderr.includes("OpenCode is not installed.") && updates.length === updateCount,
  );
  await check(
    "an unexpected update failure exits 1 without its detail",
    ["agent", "set-account", "Ada", "a0000000000000000"],
    1,
    (run) => run.stderr.includes("internal error") && !run.stderr.includes("disk full"),
  );
  registerSecretValue(providerSecret);
  await check(
    "a message to a provider that does not start exits 1 with the masked reason",
    ["run", "Ada", "provider broken"],
    1,
    (run) => run.stderr.includes("Claude did not accept [redacted]") && !run.stderr.includes(providerSecret),
  );
  await check(
    "an unexpected message failure exits 1 without its detail",
    ["run", "Ada", "send breaks"],
    1,
    (run) => run.stderr.includes("internal error") && !run.stderr.includes("unexpected detail"),
  );
  await cliError(
    "Reject invalid account paths",
    ["agent", "set-account", "Ada", "../x"],
    1,
    "providerAccountId is invalid.",
  );
  const newChat = ["agent", "new-chat"];
  await check(
    "Start a separate conversation",
    [...newChat, "Ada", "--json"],
    0,
    (result) => cleared.at(-1) === "agent-ada" && parsed(result).cleared === true,
  );
  await cliError("Require an agent to start a conversation", newChat, 2, "Usage:");
  await interruptedReply();
  automationRunsPerHour = 2;
  await check("a message under the limit is accepted", ["run", "Ada", "hello"], 0, () => true);
  await check("a message at the limit is accepted", ["run", "Ada", "hello"], 0, () => true);
  const beforeLimit = deliveries.size;
  await check("a message over the account limit exits 1 with the limit", ["run", "Ada", "hello"], 1, (run) => {
    return run.stderr.includes("2 message or routine requests") && deliveries.size === beforeLimit;
  });
  automationRunsPerHour = 3;
  await check("a raised limit accepts the next message at once", ["run", "Ada", "hello"], 0, () => {
    return deliveries.size === beforeLimit + 1;
  });
  automationRunsPerHour = 10;
  const shortVaultPassword = "nt-ad";
  registerSecretValue(shortVaultPassword, { allowShort: true });
  registerSecretValue("gentI", { allowShort: true });
  approvalCommand = `echo ${shortVaultPassword}`;
  await check("a short saved secret inside an agent ID keeps the ID in the list", ["list", "--json"], 0, (run) => {
    return parsed(run).agents[0]?.id === "agent-ada";
  });
  await check(
    "a short saved secret inside an agent ID still finds the agent by ID and redacts the approval",
    ["run", "agent-ada", "ask me", "--wait", "--json"],
    3,
    (run) => {
      const approval = parsed(run).pending.approvals[0];
      return approval?.agentId === "agent-ada" && approval.command === "echo [redacted]";
    },
  );
  approvalCommand = null;
  await check(
    "agent create makes a teammate with the parent's setup and a retry key",
    ["agent", "create", "Ada", "Helper", "--description", "Reviews PRs", "--task", "Say hi", "--title", "QA", "--json"],
    0,
    (run) => {
      const value = parsed(run);
      const input = teammates.at(-1);
      return (
        value.agent.id === "agent-new-1" &&
        value.agent.localScripts === false &&
        input?.parentId === "agent-ada" &&
        input.title === "QA" &&
        input.initialMessage === "Say hi" &&
        Object.keys(input.runtime).length === 0 &&
        input.operationId?.startsWith("automation:cli-") === true
      );
    },
  );
  await check(
    "agent create with a model sends the checked model",
    ["agent", "create", "Ada", "Opus", "--description", "Plans", "--task", "-", "--model", "claude-opus-5-5"],
    0,
    (run) => {
      const runtime = teammates.at(-1)?.runtime;
      return (
        run.stdout.includes("claude-opus-5-5") &&
        teammates.at(-1)?.initialMessage === "Plan the release" &&
        runtime?.provider === "claude" &&
        runtime.model === "claude-opus-5-5" &&
        runtime.reasoningEffort === "high"
      );
    },
    "Plan the release",
  );
  await check(
    "agent create with only an effort checks it on the parent's own account",
    ["agent", "create", "Cy", "Fast", "--description", "Runs", "--task", "go", "--effort", "max"],
    0,
    () => {
      const input = teammates.at(-1);
      return input?.parentId === "agent-cy" && input.runtime.reasoningEffort === "max" && !input.runtime.provider;
    },
  );
  const teammateCount = teammates.length;
  await check(
    "agent create refuses a model that the providers do not list",
    ["agent", "create", "Ada", "X", "--description", "d", "--task", "go", "--model", "gpt-6.2-astra"],
    1,
    (run) => run.stderr.includes("gpt-6.2-astra") && teammates.length === teammateCount,
  );
  const widened = await post("/v1/agents/agent-ada/agents", {
    name: "Root",
    description: "d",
    initialMessage: "go",
    access: "full",
  });
  checks.push({
    name: "agent create refuses fields such as access",
    passed: widened === 400 && teammates.length === teammateCount,
    detail: { widened },
  });
  await check("agent create needs a task", ["agent", "create", "Ada", "X", "--description", "d"], 2, (run) => {
    return run.stderr.includes("Usage:") && teammates.length === teammateCount;
  });
  await check(
    "agent create from an agent without Local scripts is refused",
    ["agent", "create", "Bo", "X", "--description", "d", "--task", "go"],
    5,
    () => teammates.length === teammateCount,
  );
  await check(
    "agent profile changes only the given fields",
    ["agent", "profile", "Ada", "--title", "Lead", "--description", "Leads the team", "--json"],
    0,
    (run) => {
      const update = updates.at(-1);
      return (
        parsed(run).agent.title === "Lead" &&
        update?.title === "Lead" &&
        update.description === "Leads the team" &&
        update.name === undefined &&
        update.provider === undefined
      );
    },
  );
  await check("agent profile needs a field", ["agent", "profile", "Ada"], 2, (run) => run.stderr.includes("Usage:"));
  await check("agent instructions prints the file", ["agent", "instructions", "Ada"], 0, (run) => {
    return run.stdout === "# Ada\nBe brief.\n";
  });
  const instructionsFile = join(root, "instructions.md");
  writeFileSync(instructionsFile, "# Ada\nBe thorough.\n");
  await check(
    "agent instructions --set replaces the file",
    ["agent", "instructions", "Ada", "--set", instructionsFile],
    0,
    () => {
      return instructions.get("agent-ada") === "# Ada\nBe thorough.\n";
    },
  );
  await check(
    "agent instructions --set - reads standard input",
    ["agent", "instructions", "Ada", "--set", "-", "--json"],
    0,
    (run) => parsed(run).instructions.text === "From stdin" && instructions.get("agent-ada") === "From stdin",
    "From stdin",
  );
  const typed = { answers: { "question-0": ["Make it shorter first"] } };
  const accepted = await post("/v1/agents/agent-ada/prompts/open-question/answer", typed);
  const unlisted = await post("/v1/agents/agent-ada/prompts/choice-only/answer", typed);
  checks.push({
    name: "an answer that is no listed choice is refused",
    passed: accepted === 200 && unlisted === 400,
    detail: { accepted, unlisted },
  });
  const stale = await post("/v1/agents/agent-ada/instructions", { text: "late", expected: "old text" });
  checks.push({
    name: "an instructions save with an old expected text is refused",
    passed: stale === 409 && instructions.get("agent-ada") === "From stdin",
    detail: { stale },
  });
  const instructionsSecret = "obk-e2e-7f3a9c2d4b6e8f1a";
  registerSecretValue(instructionsSecret);
  instructions.set("agent-ada", `# Ada\nKey: ${instructionsSecret}\n`);
  const shown = await cli(["agent", "instructions", "Ada", "--json"]);
  outputs.push(shown.stdout, shown.stderr);
  const shownText: string = JSON.parse(shown.stdout).instructions.text;
  const overwrite = await post("/v1/agents/agent-ada/instructions", { text: shownText.replace("Key", "Token") });
  checks.push({
    name: "a save that writes a mask over a hidden secret is refused",
    passed:
      !shownText.includes(instructionsSecret) &&
      shownText.includes("[redacted]") &&
      overwrite === 409 &&
      instructions.get("agent-ada")?.includes(instructionsSecret) === true,
    detail: { overwrite },
  });
  const replaced = await post("/v1/agents/agent-ada/instructions", { text: "# Ada\nNo key.\n", expected: shownText });
  checks.push({
    name: "a save with the masked text as expected replaces the file",
    passed: replaced === 200 && instructions.get("agent-ada") === "# Ada\nNo key.\n",
    detail: { replaced },
  });
  await check(
    "routine create saves an active routine in the server timezone",
    [
      "routine",
      "create",
      "Ada",
      "Standup",
      "--instruction",
      "Post the plan",
      "--schedule",
      '{"kind":"daily","time":"09:00"}',
      "--json",
    ],
    0,
    (run) => {
      const routine = parsed(run).routine;
      return (
        routine.id === "routine-1" &&
        routine.active === true &&
        routine.timezone === Intl.DateTimeFormat().resolvedOptions().timeZone &&
        routine.trigger.schedule.time === "09:00"
      );
    },
  );
  await check(
    "routine create with a schedule that is not JSON exits 2",
    ["routine", "create", "Ada", "Bad", "--instruction", "x", "--schedule", "daily"],
    2,
    () => routines.size === 1,
  );
  await check(
    "routine create with an invalid schedule exits 1",
    ["routine", "create", "Ada", "Bad", "--instruction", "x", "--schedule", '{"kind":"daily","time":"25:99"}'],
    1,
    (run) => run.stderr.length > 0 && routines.size === 1,
  );
  await check(
    "routine update pauses a routine",
    ["routine", "update", "Ada", "routine-1", "--pause", "--name", "Plan"],
    0,
    () => {
      const routine = routines.get("routine-1");
      return routine?.active === false && routine.name === "Plan";
    },
  );
  await check("routine list shows the routine", ["routine", "list", "Ada"], 0, (run) => {
    return run.stdout.trim() === "routine-1\tpaused\tPlan";
  });
  await check(
    "routine update of another agent's routine exits 1",
    ["routine", "update", "Cy", "routine-1", "--resume"],
    1,
    () => {
      return routines.get("routine-1")?.active === false;
    },
  );
  await check(
    "routine update resumes a routine",
    ["routine", "update", "Ada", "routine-1", "--resume"],
    0,
    () => routines.get("routine-1")?.active === true,
  );
  await check(
    "routine update accepts --paused",
    ["routine", "update", "Ada", "routine-1", "--paused", "--name", "Plan"],
    0,
    () => routines.get("routine-1")?.active === false,
  );
  await check(
    "routine create accepts --pause",
    [
      "routine",
      "create",
      "Ada",
      "Later",
      "--instruction",
      "Wait",
      "--schedule",
      '{"kind":"daily","time":"09:00"}',
      "--pause",
      "--json",
    ],
    0,
    (run) => {
      const { id, active } = parsed(run).routine;
      routines.delete(id);
      return active === false;
    },
  );
  const keyFormat = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
  const addressText = "Mail the plan to ops@example.com and be short";
  const secretText = `Sign in with ${instructionsSecret} and ${keyFormat} first`;
  const wordText = "Replace each name with [redacted] and be short";
  const mixedText = `Write [redacted] for names, sign in with ${instructionsSecret} and be short`;
  const hiddenTextError = sourceText("error.agent.routineHiddenText");
  const storeRoutine = (id: string, name: string, instruction: string) => {
    const routine = routines.get("routine-1");
    assert(routine);
    routines.set(id, { ...routine, id, name, instruction });
  };
  storeRoutine("address", "Mail bo@example.com", addressText);
  storeRoutine("secret", "Secret", secretText);
  storeRoutine("word", "Word", wordText);
  storeRoutine("mixed", "Mixed", mixedText);
  const listed = await cli(["routine", "list", "Ada", "--json"]);
  outputs.push(listed.stdout, listed.stderr);
  const readRoutines: (Routine & { hiddenFields?: string[] })[] = parsed(listed).routines;
  const readRoutine = (id: string) => {
    const routine = readRoutines.find((entry) => entry.id === id);
    assert(routine);
    return routine;
  };
  checks.push({
    name: "routine list hides email addresses, saved secrets and known keys, and names the hidden fields",
    passed:
      !["example.com", instructionsSecret, keyFormat].some((value) => listed.stdout.includes(value)) &&
      isDeepStrictEqual(
        readRoutines.map(({ id, hiddenFields }) => [id, hiddenFields]),
        [
          ["routine-1", undefined],
          ["address", ["name", "instruction"]],
          ["secret", ["instruction"]],
          ["word", undefined],
          ["mixed", ["instruction"]],
        ],
      ),
    detail: { readRoutines },
  });
  await check("routine list marks only the routines with hidden text", ["routine", "list", "Ada"], 0, (run) =>
    isDeepStrictEqual(run.stdout.trim().split("\n"), [
      "routine-1\tpaused\tPlan",
      "address\tpaused\tMail [redacted-email]\thas hidden text",
      "secret\tpaused\tSecret\thas hidden text",
      "word\tpaused\tWord",
      "mixed\tpaused\tMixed\thas hidden text",
    ]),
  );
  for (const [id, stored] of [
    ["address", addressText],
    ["secret", secretText],
    ["mixed", mixedText],
  ] as const) {
    await check(
      `routine update refuses the masked text of the ${id} routine`,
      [
        "routine",
        "update",
        "Ada",
        id,
        "--instruction",
        readRoutine(id).instruction.replace("first", "now"),
        "--resume",
      ],
      1,
      (run) =>
        run.stderr.includes(hiddenTextError) &&
        routines.get(id)?.instruction === stored &&
        routines.get(id)?.active === false,
    );
  }
  await check(
    "routine update refuses a masked text that also has a new address",
    ["routine", "update", "Ada", "address", "--instruction", `${readRoutine("address").instruction}, cy@example.com`],
    1,
    () => routines.get("address")?.instruction === addressText,
  );
  await check(
    "routine update refuses a masked name",
    ["routine", "update", "Ada", "address", "--name", `${readRoutine("address").name} daily`],
    1,
    (run) => run.stderr.includes(hiddenTextError) && routines.get("address")?.name === "Mail bo@example.com",
  );
  await check(
    "routine update without the text keeps the hidden values",
    ["routine", "update", "Ada", "address", "--resume", "--schedule", '{"kind":"daily","time":"10:00"}'],
    0,
    () => routines.get("address")?.active === true && routines.get("address")?.instruction === addressText,
  );
  for (const [id, text] of [
    ["address", addressText.replace("short", "brief")],
    ["word", readRoutine("word").instruction.replace("short", "brief")],
    ["mixed", mixedText.replace("short", "brief")],
    ["secret", "Ask for the key first"],
  ] as const) {
    await check(
      `routine update saves a text that keeps or removes the real values of the ${id} routine`,
      ["routine", "update", "Ada", id, "--instruction", text],
      0,
      () => routines.get(id)?.instruction === text,
    );
  }
  for (const id of ["address", "secret", "word", "mixed"]) routines.delete(id);
  instructions.set("agent-ada", mixedText);
  const mixedShown: string = parsed(await cli(["agent", "instructions", "Ada", "--json"])).instructions.text;
  const mixedOverwrite = await post("/v1/agents/agent-ada/instructions", { text: mixedShown });
  checks.push({
    name: "an instructions save with a mask is refused also when the file has the word itself",
    passed: mixedOverwrite === 409 && instructions.get("agent-ada") === mixedText,
    detail: { mixedOverwrite },
  });
  const runPath = "/v1/agents/agent-ada/routines/routine-1/run";
  atLimit = true;
  const skippedRun = await postForText(runPath, {});
  atLimit = false;
  const queuedRun = await postForText(runPath, {});
  checks.push({
    name: "a routine run that is skipped at the usage limit answers with the reason",
    passed:
      skippedRun.status === 202 &&
      skippedRun.text ===
        JSON.stringify({ runId: "run-skipped", deliveryId: null, status: "cancelled", reason: SKIPPED_AT_LIMIT }),
    detail: skippedRun,
  });
  checks.push({
    name: "a queued routine run answers with its delivery only",
    passed:
      queuedRun.status === 202 &&
      queuedRun.text === JSON.stringify({ runId: "run-queued", deliveryId: "delivery-of-run" }),
    detail: queuedRun,
  });
  const nearRun = await postForText(runPath, { waitId: "near" });
  const unknownRun = await postForText(runPath, { waitId: "unknown" });
  const queued = { runId: "run-queued", deliveryId: "delivery-of-run", waitMatched: false };
  checks.push({
    name: "a routine run that names a wrong wait says so (#45304)",
    passed:
      nearRun.status === 202 &&
      nearRun.text === JSON.stringify({ ...queued, wokenWaitId: "wait-1" }) &&
      unknownRun.status === 202 &&
      unknownRun.text === JSON.stringify(queued),
    detail: { nearRun, unknownRun },
  });
  if (process.platform !== "win32") {
    const command = automationRunCommand({
      root,
      agentId: "agent-ada",
      routineId: "routine-1",
      payload: "the build ended",
      waitId: "near",
      platform: process.platform,
    });
    const mentionedFiles = [...command.matchAll(/@(?:'([^']+)'|"([^"]+)"|(\S+))/gu)]
      .map(([, single, double, bare]) => single ?? double ?? bare ?? "")
      .filter((path) => existsSync(path));
    automationRunsPerHour = 11;
    const reply = await new Promise<string>((done, fail) => {
      execFile("sh", ["-c", command], { encoding: "utf8", timeout: 30000 }, (cause, stdout) =>
        cause ? fail(cause) : done(stdout),
      );
    });
    automationRunsPerHour = 10;
    outputs.push(command, reply);
    checks.push({
      name: "the run command starts the routine and mentions no file with @ (#46982)",
      passed: mentionedFiles.length === 0 && reply === JSON.stringify({ ...queued, wokenWaitId: "wait-1" }),
      detail: { mentionedFiles: mentionedFiles.length, reply },
    });
  }
  await check(
    "routine delete removes the routine",
    ["routine", "delete", "Ada", "routine-1"],
    0,
    () => routines.size === 0,
  );
  await check("routine delete of an unknown routine exits 1", ["routine", "delete", "Ada", "routine-1"], 1, (run) => {
    return run.stderr.includes("no longer exists");
  });
  automationRunsPerHour = 30;
  const longestText = "\u0001".repeat(INPUT_LIMITS.routineInstruction);
  const daily = { kind: "daily", time: "09:00" } as const;
  const longRoutine = await post("/v1/agents/agent-ada/routines", {
    name: "Long",
    instruction: longestText,
    schedule: daily,
  });
  checks.push({
    name: "routine create saves the longest instruction when each character is escaped",
    passed: longRoutine === 201 && routines.get("routine-1")?.instruction === longestText,
    detail: { longRoutine },
  });
  const changedText = "x".repeat(INPUT_LIMITS.routineInstruction);
  const longUpdate = await post("/v1/agents/agent-ada/routines/routine-1", { instruction: changedText });
  checks.push({
    name: "routine update saves the longest instruction",
    passed: longUpdate === 200 && routines.get("routine-1")?.instruction === changedText,
    detail: { longUpdate },
  });
  const overLength = await post("/v1/agents/agent-ada/routines/routine-1", { instruction: `${changedText}x` });
  const overBody = await postForText("/v1/agents/agent-ada/routines/routine-1", {
    instruction: "x".repeat(1024 * 1024),
  });
  checks.push({
    name: "routine update refuses a longer instruction and names the limit of the body",
    passed:
      overLength === 400 &&
      overBody.status === 413 &&
      overBody.text.includes("1024 KiB") &&
      routines.get("routine-1")?.instruction === changedText,
    detail: { overLength, overBody },
  });
  const messagesBefore = deliveries.size;
  const longMessage = await post("/v1/agents/agent-ada/messages", { text: longestText, clientMessageId: "long-text" });
  checks.push({
    name: "a message of the longest length is accepted",
    passed: longMessage === 202 && deliveries.size === messagesBefore + 1,
    detail: { longMessage },
  });
  const longTeammate = await post("/v1/agents/agent-ada/agents", {
    name: "Long",
    description: "Reads a long task",
    initialMessage: longestText,
  });
  checks.push({
    name: "agent create accepts a first message of the longest length",
    passed: longTeammate === 201 && teammates.at(-1)?.initialMessage === longestText,
    detail: { longTeammate },
  });
  const longAnswer = await post("/v1/agents/agent-ada/prompts/open-question/answer", {
    answers: { "question-0": [longestText] },
  });
  checks.push({
    name: "an answer of the longest length is accepted",
    passed: longAnswer === 200,
    detail: { longAnswer },
  });
  const longProfile = await postForText("/v1/agents/agent-ada/profile", { description: "x".repeat(40_000) });
  checks.push({
    name: "a route without a long text keeps its limit and names it",
    passed: longProfile.status === 413 && longProfile.text.includes("32 KiB"),
    detail: longProfile,
  });
  busy = true;
  await cliError(
    "Block account changes during a turn",
    ["agent", "set-account", "Ada", "default"],
    1,
    "Wait until the agent is idle.",
  );
  await check(
    "Keep the current chat during a turn",
    [...newChat, "Ada"],
    1,
    ({ stderr }) => cleared.length === 1 && stderr.includes("Wait for the active turn to finish."),
  );
  busy = false;
  await Effect.runPromise(server.stop());
  await cliError("Report a stopped server", ["list"], 5, "OpenBot is not running");
  {
    const viewRoot = join(root, "view-only");
    let viewLevel: "view" | "off" = "view";
    const viewAgents = () => [
      {
        id: "agent-view",
        name: "Vera",
        allowAutomation: false,
        automationLevel: viewLevel,
        provider: "claude" as const,
        model: "claude-sonnet-5-5",
        reasoningEffort: "high" as const,
        avatarSeed: "agent-view",
        avatarHue: 100 as const,
        avatarUrl: null,
      },
      {
        id: "agent-off",
        name: "Otto",
        allowAutomation: false,
        automationLevel: "off" as const,
        provider: "claude" as const,
        model: "claude-sonnet-5-5",
        reasoningEffort: "high" as const,
        avatarSeed: "agent-off",
        avatarHue: null,
        avatarUrl: null,
      },
    ];
    const viewServer = new AutomationServer({
      ...options,
      root: viewRoot,
      listAgents: viewAgents,
      listRoutines: (agentId) =>
        agentId === "agent-view"
          ? [
              {
                id: "routine-view",
                agentId,
                name: "Secret routine",
                instruction: "Private",
                active: true,
                timezone: "UTC",
                trigger: {
                  id: "trigger-view",
                  routineId: "routine-view",
                  schedule: { kind: "daily", time: "09:00" },
                  nextRunAt: "2026-12-16T09:00:00.000Z",
                  createdAt: "2026-12-15T09:00:00.000Z",
                  updatedAt: "2026-12-15T09:00:00.000Z",
                },
                createdAt: "2026-12-15T09:00:00.000Z",
                updatedAt: "2026-12-15T09:00:00.000Z",
              },
            ]
          : [],
      agentActivity: () =>
        new Map([["agent-view", { working: true, turnStartedAt: Date.UTC(2026, 11, 30, 12, 0), queuedMessages: 2 }]]),
    });
    try {
      await Effect.runPromise(viewServer.sync());
      const viewUrl = readFileSync(join(viewRoot, "url"), "utf8").trim();
      const viewToken = readFileSync(join(viewRoot, "token"), "utf8").trim();
      const viewHeaders = { authorization: `Bearer ${viewToken}` };
      const viewJsonHeaders = { ...viewHeaders, "content-type": "application/json" };
      const listRes = await fetch(`${viewUrl}/v1/agents`, { headers: viewHeaders });
      const listedJson = await listRes.json();
      const firstAgent =
        Array.isArray(listedJson) && listedJson.length === 1 && typeof listedJson[0] === "object" && listedJson[0]
          ? listedJson[0]
          : null;
      checks.push({
        name: "View-only agent starts the automation server, shows name/avatar/status with access=view, and hides routines",
        passed:
          listRes.status === 200 &&
          firstAgent !== null &&
          "id" in firstAgent &&
          firstAgent.id === "agent-view" &&
          "name" in firstAgent &&
          firstAgent.name === "Vera" &&
          "access" in firstAgent &&
          firstAgent.access === "view" &&
          "status" in firstAgent &&
          firstAgent.status === "working" &&
          "queuedMessages" in firstAgent &&
          firstAgent.queuedMessages === 2 &&
          "avatarVersion" in firstAgent &&
          typeof firstAgent.avatarVersion === "string" &&
          "routines" in firstAgent &&
          Array.isArray(firstAgent.routines) &&
          firstAgent.routines.length === 0,
        detail: { listed: listedJson },
      });
      const avatarRes = await fetch(`${viewUrl}/v1/agents/agent-view/avatar?size=96&state=working`, {
        headers: viewHeaders,
      });
      const avatarBytes = Buffer.from(await avatarRes.arrayBuffer());
      checks.push({
        name: "View-only agent allows GET /v1/agents/:agentId/avatar",
        passed:
          avatarRes.status === 200 &&
          avatarRes.headers.get("content-type") === "image/png" &&
          avatarBytes.equals(fakeAvatarPng("agent-view", 96, "working", 1)),
        detail: { status: avatarRes.status, bytes: avatarBytes.length },
      });
      const blockedCases: Array<[string, string, string | undefined]> = [
        ["GET", "/v1/agents/agent-view/pending", undefined],
        ["GET", "/v1/agents/agent-view/deliveries/delivery-1", undefined],
        ["GET", "/v1/agents/agent-view/instructions", undefined],
        ["GET", "/v1/agents/agent-view/routines", undefined],
        ["POST", "/v1/agents/agent-view/messages", JSON.stringify({ text: "hi", clientMessageId: "v1" })],
        ["POST", "/v1/agents/agent-view/prompts/p1/answer", JSON.stringify({ answers: { "question-0": ["a"] } })],
        ["POST", "/v1/agents/agent-view/approvals/a1/respond", JSON.stringify({ decision: "allow" })],
        ["POST", "/v1/agents/agent-view/settings", JSON.stringify({ model: "claude-opus-5-5" })],
        ["POST", "/v1/agents/agent-view/profile", JSON.stringify({ title: "Lead" })],
        ["POST", "/v1/agents/agent-view/instructions", JSON.stringify({ text: "changed" })],
        ["POST", "/v1/agents/agent-view/context/clear", JSON.stringify({})],
        [
          "POST",
          "/v1/agents/agent-view/agents",
          JSON.stringify({ name: "Sub", description: "Helper", initialMessage: "hi" }),
        ],
        [
          "POST",
          "/v1/agents/agent-view/routines",
          JSON.stringify({ name: "R", instruction: "x", schedule: { kind: "daily", time: "09:00" } }),
        ],
        ["POST", "/v1/agents/agent-view/routines/routine-view/run", JSON.stringify({ payload: "" })],
      ];
      const blockedResults = await Promise.all(
        blockedCases.map(async ([method, path, body]) => {
          const res = await fetch(`${viewUrl}${path}`, {
            method,
            headers: body === undefined ? viewHeaders : viewJsonHeaders,
            ...(body === undefined ? {} : { body }),
          });
          const data = await res.json();
          const error = typeof data === "object" && data !== null && "error" in data ? data.error : undefined;
          return { path, status: res.status, error };
        }),
      );
      checks.push({
        name: "View-only agent refuses every write, pending, prompt, approval, instruction and routine route with 403",
        passed: blockedResults.every(
          (entry) =>
            entry.status === 403 &&
            entry.error === "This agent only allows local scripts to view its name, avatar, and status.",
        ),
        detail: blockedResults,
      });
      const cliAvatar = await cli(["agent", "avatar", "Vera", "--size", "64", "--json"], "", viewRoot);
      const cliRun = await cli(["run", "Vera", "hello", "--json"], "", viewRoot);
      checks.push({
        name: "openbot-cli allows agent avatar and refuses run on a view-only agent",
        passed:
          cliAvatar.code === 0 &&
          parsed(cliAvatar).ok === true &&
          cliRun.code === 5 &&
          parsed(cliRun).ok === false &&
          String(parsed(cliRun).error).includes("only allows local scripts to view"),
        detail: { avatarCode: cliAvatar.code, runCode: cliRun.code, runOut: cliRun.stdout },
      });
      viewLevel = "off";
      await Effect.runPromise(viewServer.sync());
      checks.push({
        name: "Turning the last view-only agent off stops the automation server and deletes its files",
        passed: !existsSync(join(viewRoot, "url")) && !existsSync(join(viewRoot, "token")),
        detail: { urlExists: existsSync(join(viewRoot, "url")) },
      });
    } finally {
      await Effect.runPromise(viewServer.stop());
    }
  }
  await serversOnThisComputer();
  await check("a wrong command line exits 2 also when the app is stopped", ["agent", "foo", "Ada"], 2, (run) =>
    run.stderr.includes("Usage:"),
  );
  await check(
    "agent avatar validates options before connecting when the app is stopped",
    ["agent", "avatar", "Ada", "--size", "10", "--json"],
    2,
    (run) => parsed(run).ok === false && parsed(run).error.includes("--size"),
  );
  const exposed = [token, newToken].some((credential) => outputs.some((line) => line.includes(credential)));
  checks.push({ name: "Keep both credentials out of all responses", detail: null, passed: !exposed });
  assert(
    checks.every((item) => item.passed),
    "A CLI check failed. Read the report.",
  );
  completed = true;
} finally {
  await Effect.runPromise(server.stop());
  rmSync(root, { force: true, recursive: true });
  mkdirSync(reportDirectory, { recursive: true });
  const summary = JSON.stringify({ passed: completed, checks }, null, 2);
  writeFileSync(join(reportDirectory, "report.json"), summary);
  for (const { passed, name } of checks) process.stdout.write(`${passed ? "ok" : "FAILED"} ${name}\n`);
}
