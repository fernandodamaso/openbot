import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, COMPUTER_USE_MCP_SERVER_ID, COMPUTER_USE_MCP_SERVER_NAME } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { readJsonLines } from "./complete-lines";
import { mcpServerConfig } from "./mcp-e2e-support";
import { idleAgentBrowser } from "./provider-fakes/host";
import { isIdle, waitFor } from "./wait-for";

const COMPUTER_USE = process.argv.includes("--computer-use");
const OUT = resolve(
  import.meta.dirname,
  `../.openbot-build/opencode-server-lost-e2e${COMPUTER_USE ? "-computer-use" : ""}`,
);
const root = await mkdtemp(join(tmpdir(), "openbot-opencode-server-lost-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const fakeOpenCode = join(root, "opencode");

process.env.HOME = home;
process.env.OPENBOT_OPENCODE_PATH = fakeOpenCode;
process.env.OPENBOT_FAKE_OPENCODE_LOG = logPath;
process.env.OPENBOT_FAKE_OPENCODE_LOST = join(root, "server-lost");
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { NO_PROVIDER_CREDENTIALS } = await import("../src/backend/provider-drivers");

const REFUSED_STEP = "Submit application 1";
const GENERAL_REFUSAL = "The upstream provider rejected request parameters. Adjust the request before retrying.";
const REFUSALS = {
  GENERAL: GENERAL_REFUSAL,
  REJECTED: "Invalid request parameters",
  STUBBORN: GENERAL_REFUSAL,
};

const FAKE_OPENCODE = `#!/usr/bin/env node
const fs = require("node:fs");
const NL = String.fromCharCode(10);
if (process.argv.includes("--version")) { process.stdout.write("2.3.0" + NL); process.exit(0); }
const log = (entry) => fs.appendFileSync(process.env.OPENBOT_FAKE_OPENCODE_LOG, JSON.stringify({ pid: process.pid, ...entry }) + NL);
log({ start: true });
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + NL);
const MODEL = "opencode/big-pickle";
const REFUSALS = ${JSON.stringify(REFUSALS)};
let sessions = 0;
const setup = (sessionId) => ({ sessionId, models: { availableModels: [{ modelId: MODEL, name: "Big Pickle" }], currentModelId: MODEL } });
const chunk = (sessionId, text) => write({ method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } });
function handle(message) {
  const params = message.params ?? {};
  const text = (params.prompt ?? []).map((part) => part.text ?? "").join(" ");
  log({ method: message.method ?? null, sessionId: params.sessionId ?? null, text: text.slice(-300), continues: text.includes("Continue the unfinished task below."), knowsStep: text.includes("${REFUSED_STEP} (completed)"), mcpServers: (params.mcpServers ?? []).map((server) => server.name) });
  if (message.id === undefined) return;
  if (message.method === "initialize")
    return write({ id: message.id, result: { protocolVersion: 1, authMethods: [], agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } } } });
  if (message.method === "session/new") return write({ id: message.id, result: setup("ses-" + process.pid + "-" + ++sessions) });
  if (message.method === "session/resume" || message.method === "session/load") return write({ id: message.id, result: setup(params.sessionId) });
  if (message.method === "session/list") return write({ id: message.id, result: { sessions: [] } });
  if (message.method === "session/prompt") {
    const refusal = Object.keys(REFUSALS).find((word) => text.endsWith(word + " refusal."));
    const continues = text.includes("Continue the unfinished task below.");
    if (refusal && (!continues || refusal === "STUBBORN")) {
      if (!continues) {
        const call = { toolCallId: "apply-" + refusal, title: "${REFUSED_STEP}", kind: "execute" };
        write({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "tool_call", ...call, status: "in_progress" } } });
        write({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "tool_call_update", toolCallId: call.toolCallId, status: "completed" } } });
      }
      return write({ id: message.id, error: { code: -32603, message: "Internal error: " + REFUSALS[refusal], data: { errorName: "provider.invalid-request", status: 400 } } });
    }
    const lost = text.includes("Second message") ? "exit" : text.includes("Third message") ? "stay" : null;
    const marker = process.env.OPENBOT_FAKE_OPENCODE_LOST + "-" + lost;
    if (lost && !fs.existsSync(marker)) {
      fs.writeFileSync(marker, "");
      chunk(params.sessionId, "Here is the first part");
      setTimeout(() => {
        write({ id: message.id, error: { code: -32603, message: "Internal error: OpenCode server is unavailable", data: { errorName: "ServerUnavailable" } } });
        if (lost === "exit") setTimeout(() => process.exit(1), 300);
      }, 200);
      return;
    }
    chunk(params.sessionId, "Done.");
    return write({ id: message.id, result: { stopReason: "end_turn" } });
  }
  write({ id: message.id, result: {} });
}
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (data) => {
  buffer += data;
  let index;
  while ((index = buffer.indexOf(NL)) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (line.trim()) handle(JSON.parse(line));
  }
});
setInterval(() => {}, 1000);
`;

interface ProtocolLine {
  pid: number;
  start?: boolean;
  method?: string | null;
  sessionId?: string | null;
  text?: string;
  continues?: boolean;
  knowsStep?: boolean;
  mcpServers?: string[];
}

interface RefusedAfterStep {
  status: string;
  error: string | null;
  sessions: number;
  prompts: { continues: boolean; knowsStep: boolean }[];
}

interface Report {
  passed: boolean;
  computerUseOwnProcess?: boolean;
  lostPid?: number;
  restartedPid?: number;
  continuationPrompt?: string | null;
  secondDelivery?: { status: string; error: string | null } | null;
  thirdDelivery?: { status: string; shownError: string | null; startsAfter: number } | null;
  refusedAfterStep?: Record<string, RefusedAfterStep>;
  agentsInTurn?: { name: string; keptProcess: boolean }[];
  oldestKeptProcessAfterFourth?: boolean;
  error?: string;
}

const report: Report = { passed: false };
const protocol = () => readJsonLines<ProtocolLine>(logPath);

await writeFile(fakeOpenCode, FAKE_OPENCODE, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: "opencode",
  ...(COMPUTER_USE
    ? {
        credentials: {
          ...NO_PROVIDER_CREDENTIALS,
          mcpServers: () => [
            mcpServerConfig({
              id: COMPUTER_USE_MCP_SERVER_ID,
              name: COMPUTER_USE_MCP_SERVER_NAME,
              transport: "stdio",
              command: process.execPath,
              args: [resolve(import.meta.dirname, "provider-fakes/stdio-mcp-server.ts")],
            }),
          ],
        },
      }
    : {}),
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "opencode"),
});

const errors: string[] = [];
agents.on("event", (event) => {
  if (event.type === "error") errors.push(event.message);
});

async function refusedAfterStep(agentId: string, word: string): Promise<RefusedAfterStep> {
  const text = `${word} refusal.`;
  const known = protocol().length;
  await runCauseEffect(agents.sendMessage({ agentId, text }));
  const delivery = await waitFor(`the ${text} message to settle`, () =>
    agents
      .listQueue(agentId)
      .deliveries.find((candidate) => candidate.text === text && ["completed", "failed"].includes(candidate.status)),
  );
  const prompts = protocol()
    .slice(known)
    .filter((line) => line.method === "session/prompt" && line.text?.endsWith(text));
  return {
    status: delivery.status,
    error: delivery.error ?? null,
    sessions: new Set(prompts.map((line) => line.sessionId)).size,
    prompts: prompts.map((line) => ({ continues: line.continues === true, knowsStep: line.knowsStep === true })),
  };
}

async function promptPid(agentId: string, text: string): Promise<number> {
  const prompt = await waitFor(`the ${text} message to run`, () =>
    protocol().find((line) => line.method === "session/prompt" && line.text?.endsWith(text)),
  );
  await waitFor(`the ${text} message to end`, () => isIdle(agents, agentId));
  return prompt.pid;
}

async function openAgent(name: string): Promise<{ id: string; name: string; pid: number }> {
  const initialMessage = `Opening of ${name}.`;
  const { id } = await runCauseEffect(
    agents.createAgent({
      name,
      description: "Answers in turn with other agents.",
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage,
    }),
  );
  return { id, name, pid: await promptPid(id, initialMessage) };
}

async function keepsProcess(agent: { id: string; pid: number }, text: string): Promise<boolean> {
  await runCauseEffect(agents.sendMessage({ agentId: agent.id, text }));
  return (await promptPid(agent.id, text)) === agent.pid;
}

function continuedOnce(refused: RefusedAfterStep | undefined): boolean {
  const [first, second, ...more] = refused?.prompts ?? [];
  return (
    refused?.sessions === 2 &&
    first?.continues === false &&
    second?.continues === true &&
    second.knowsStep &&
    more.length === 0
  );
}

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Server lost",
      description: "Checks a turn whose OpenCode server stops.",
      avatarSeed: "server-lost",
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  await waitFor(
    "the first turn to end",
    () => protocol().some((line) => line.method === "session/prompt") && isIdle(agents, agent.id),
  );

  const firstPid = protocol().find((line) => line.method === "session/prompt")?.pid ?? 0;
  await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Second message." }));
  const lost = await waitFor("the server to stop", () =>
    protocol().find((line) => line.method === "session/prompt" && line.text?.includes("Second message")),
  );
  report.lostPid = lost.pid;
  const restarted = await waitFor("OpenCode to start again", () =>
    protocol().find((line) => line.start && line.pid !== lost.pid && line.pid !== firstPid),
  );
  report.restartedPid = restarted.pid;
  const continuing = (line: ProtocolLine) =>
    line.method === "session/prompt" && line.pid !== lost.pid && line.pid !== firstPid;
  await waitFor(
    "the second message to settle",
    () =>
      isIdle(agents, agent.id) &&
      (protocol().some(continuing) ||
        agents.listQueue(agent.id).deliveries.some((delivery) => delivery.status === "failed")),
    30_000,
  );
  await waitFor("the agent to be idle", () => isIdle(agents, agent.id), 30_000);
  report.continuationPrompt = protocol().find(continuing)?.text ?? null;
  const second = agents.listQueue(agent.id).deliveries.find((delivery) => delivery.text === "Second message.");
  report.secondDelivery = second ? { status: second.status, error: second.error ?? null } : null;

  const starts = protocol().filter((line) => line.start).length;
  const errorsBefore = errors.length;
  await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Third message." }));
  const third = await waitFor(
    "the third message to fail",
    () =>
      agents
        .listQueue(agent.id)
        .deliveries.find((delivery) => delivery.text === "Third message." && delivery.status === "failed"),
    30_000,
  );
  report.thirdDelivery = {
    status: third.status,
    shownError: errors.slice(errorsBefore).find((message) => message.includes("OpenCode")) ?? null,
    startsAfter: protocol().filter((line) => line.start).length - starts,
  };
  const firstStart = protocol().find((line) => line.start)?.pid;
  report.computerUseOwnProcess = protocol().some(
    (line) =>
      line.pid === lost.pid &&
      line.pid !== firstStart &&
      line.mcpServers?.includes(COMPUTER_USE_MCP_SERVER_NAME) === true,
  );
  const refused: Record<string, RefusedAfterStep> = {};
  for (const word of Object.keys(REFUSALS)) refused[word] = await refusedAfterStep(agent.id, word);
  report.refusedAfterStep = refused;
  const opened = [await openAgent("Ada"), await openAgent("Bob"), await openAgent("Cid")] as const;
  report.agentsInTurn = [];
  for (const other of opened)
    report.agentsInTurn.push({
      name: other.name,
      keptProcess: await keepsProcess(other, `Next question for ${other.name}.`),
    });
  await openAgent("Dot");
  report.oldestKeptProcessAfterFourth = await keepsProcess(opened[0], "Last question for Ada.");
  report.passed =
    Object.values(refused).every(continuedOnce) &&
    report.agentsInTurn.every(({ keptProcess }) => keptProcess) &&
    report.oldestKeptProcessAfterFourth !== COMPUTER_USE &&
    refused.GENERAL?.status === "completed" &&
    refused.REJECTED?.status === "completed" &&
    refused.STUBBORN?.status === "failed" &&
    refused.STUBBORN.error === sourceText("error.provider.opencodeRequestRefused", { detail: GENERAL_REFUSAL }) &&
    report.computerUseOwnProcess === COMPUTER_USE &&
    report.continuationPrompt !== null &&
    report.secondDelivery?.status === "completed" &&
    report.thirdDelivery.startsAfter === 0 &&
    report.thirdDelivery.shownError?.startsWith("OpenCode could not complete this turn") === true;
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
