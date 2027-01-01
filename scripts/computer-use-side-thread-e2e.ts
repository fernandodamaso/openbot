import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, COMPUTER_USE_MCP_SERVER_ID, COMPUTER_USE_MCP_SERVER_NAME } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { readJsonLines } from "./complete-lines";
import { makePass } from "./e2e-report";
import { mcpServerConfig } from "./mcp-e2e-support";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser, linkedServerSender } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/computer-use-side-thread-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-computer-use-side-thread-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { COMPUTER_USE_RESTART_NEXT } = await import("../src/backend/agent/openbot-tool-router");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { NO_PROVIDER_CREDENTIALS } = await import("../src/backend/provider-drivers");

const CALL_MARK = "CU-CALL";

const FAKE_CODEX = fakeCodexProgram({
  logPath: fakeLog,
  setup: `const { existsSync } = require("node:fs");
const calls = new Map();`,
  cases: `    case "thread/start": {
      const threadId = "thread-" + process.pid + "-" + (++threads);
      const servers = (params.config && params.config.mcp_servers) || {};
      log({ start: threadId, servers: Object.keys(servers).filter((name) => servers[name].enabled !== false), instructions: params.developerInstructions || "" });
      return reply(message, { thread: { id: threadId, turns: [] } });
    }
    case "turn/start": {
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const text = inputText(message);
      startTurn(message, turnId);
      const match = text.includes(${JSON.stringify(CALL_MARK)}) ? [...text.matchAll(/<<LABEL(\\w+)LABEL>>(?:<<READ([\\w-]+)READ>>)?/g)].at(-1) : null;
      if (!match) return setTimeout(() => finish(params.threadId, turnId), 20);
      const id = "tool-" + turnId;
      calls.set(id, { threadId: params.threadId, turnId, label: match[1] });
      const call = () => write({
        id,
        method: "item/tool/call",
        params: {
          threadId: params.threadId,
          turnId,
          callId: "call-" + turnId,
          namespace: "openbot",
          tool: "tool_call",
          arguments: { name: "openbot.read_agent", arguments: match[2] ? { agentId: match[2] } : {} },
        },
      });
      if (!match[1].startsWith("held")) return call();
      log({ held: match[1] });
      const timer = setInterval(() => {
        if (!existsSync(LOG + "." + match[1])) return;
        clearInterval(timer);
        call();
      }, 10);
      return;
    }`,
  onMessage: `if (!message.method && calls.has(message.id)) {
      const { label, threadId, turnId } = calls.get(message.id);
      calls.delete(message.id);
      log({ label, threadId, turnId, result: message.result ?? null });
      finish(threadId, turnId);
    }`,
});

interface ToolLog {
  label: string;
  threadId: string;
  turnId: string;
  result: { success: boolean; contentItems: { type: string; text: string }[] } | null;
}

interface HeldLog {
  held: string;
}

interface StartLog {
  start: string;
  servers: string[];
  instructions: string;
}

interface AgentProfileBody {
  computerUse?: boolean;
  computerUseReady?: boolean;
  computerUseProblem?: string;
  computerUseNext?: string;
  computerUseInThisThread?: boolean;
}

interface ThreadRead {
  label: string;
  body: AgentProfileBody | null;
  servers: string[] | null;
  computerUse: "ready" | "not-ready" | "not-in-task" | "off" | null;
  namesSettings: boolean;
}

const COMPUTER_USE_RULES = {
  ready: `Use ${COMPUTER_USE_MCP_SERVER_NAME} only for desktop apps, not for websites (openbot_browser) unless the user asks for their own browser`,
  "not-ready": "Computer Use is on for you, but it is not ready",
  "not-in-task": "Computer Use is not available in this task",
  off: "The user turned Computer Use off for you",
} as const;

const report: {
  reads: ThreadRead[];
  checks: { name: string; passed: boolean }[];
  passed: boolean;
  error?: string;
} = { reads: [], checks: [], passed: false };

const computerUseServer = mcpServerConfig({
  id: COMPUTER_USE_MCP_SERVER_ID,
  name: COMPUTER_USE_MCP_SERVER_NAME,
  transport: "stdio",
  command: process.execPath,
  args: ["--version"],
});

const DRIVER_PROBLEM = "The Computer Use driver did not start.";
let computerUseReady = true;
let computerUseNeedsRestart = false;
const computerUseStops: string[] = [];
let operatorId = "";

function logLines(): (ToolLog | StartLog | HeldLog)[] {
  return readJsonLines(fakeLog);
}

async function profileRead(label: string): Promise<ThreadRead> {
  const entry = await waitFor(`${label} read_agent result`, () =>
    logLines().find((log): log is ToolLog => "label" in log && log.label === label),
  );
  const text = entry.result?.contentItems.map((item) => item.text).join("\n") ?? "";
  const body: AgentProfileBody | null = entry.result?.success === true && text ? JSON.parse(text) : null;
  const start = logLines().find((log): log is StartLog => "start" in log && log.start === entry.threadId);
  const instructions = start?.instructions ?? "";
  const rules = (["ready", "not-ready", "not-in-task", "off"] as const).filter((rule) =>
    instructions.includes(COMPUTER_USE_RULES[rule]),
  );
  const read: ThreadRead = {
    label,
    body,
    servers: start?.servers ?? null,
    computerUse: rules.length === 1 ? (rules[0] ?? null) : null,
    namesSettings:
      instructions.includes("openbot.show_setting with computer-use.permissions") ||
      instructions.includes("the user can turn it on in your settings"),
  };
  report.reads.push(read);
  return read;
}

async function startLinkedTask(agentId: string, label: string) {
  const sender = await linkedServerSender(store.mcpRoot, agentId);
  const task = await runCauseEffect(agents.startTask({ agentId, text: `${CALL_MARK} <<LABEL${label}LABEL>>` }, sender));
  return { ...(await profileRead(label)), taskId: task.id };
}

async function readInTurn(label: string, taskId: string | null, duringTurn: () => Promise<void>, readAgentId?: string) {
  const text = `${CALL_MARK} <<LABEL${label}LABEL>>${readAgentId ? `<<READ${readAgentId}READ>>` : ""}`;
  if (taskId) await runCauseEffect(agents.sendMessage({ agentId: operatorId, taskId, text }));
  else taskId = (await runCauseEffect(agents.startTask({ agentId: operatorId, text }))).id;
  await waitFor(`${label} turn`, () => logLines().some((log) => "held" in log && log.held === label));
  await duringTurn();
  writeFileSync(`${fakeLog}.${label}`, "");
  return { ...(await profileRead(label)), taskId };
}

const pass = makePass(report.checks);

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  credentials: NO_PROVIDER_CREDENTIALS,
  computerUseMcpServer: () => (computerUseReady ? computerUseServer : null),
  computerUseProblem: () => DRIVER_PROBLEM,
  computerUseNeedsRestart: () => computerUseNeedsRestart,
  stopComputerUse: (agentId) => {
    computerUseStops.push(agentId);
    return Effect.void;
  },
});

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Operator",
      description: "Operator",
      avatarSeed: "operator",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  operatorId = agent.id;
  pass(
    "The new agent has Computer Use on",
    store.list().some((row) => row.id === agent.id && row.computerUse),
  );

  await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: `${CALL_MARK} <<LABELmainLABEL>>` }));
  const main = await profileRead("main");
  pass(
    "In the agent's own chat, read_agent says that Computer Use is ready and gives no thread limit",
    main.body?.computerUse === true &&
      main.body.computerUseReady === true &&
      main.body.computerUseInThisThread === undefined,
    JSON.stringify(main),
  );
  pass(
    "The agent's own chat session starts with the Computer Use server",
    main.servers?.includes(COMPUTER_USE_MCP_SERVER_NAME) === true,
    JSON.stringify(main.servers),
  );

  await runCauseEffect(agents.startTask({ agentId: agent.id, text: `${CALL_MARK} <<LABELtaskLABEL>>` }));
  const task = await profileRead("task");
  pass(
    "In a side thread, read_agent says that Computer Use is ready and gives no thread limit",
    task.body?.computerUse === true &&
      task.body.computerUseReady === true &&
      task.body.computerUseInThisThread === undefined,
    JSON.stringify(task),
  );
  pass(
    "The side thread session starts with the Computer Use server, as the agent's own chat does",
    task.servers?.includes(COMPUTER_USE_MCP_SERVER_NAME) === true,
    JSON.stringify(task.servers),
  );

  pass(
    "The agent's own chat and side thread are told to use Computer Use",
    main.computerUse === "ready" && task.computerUse === "ready",
    JSON.stringify([main.computerUse, task.computerUse]),
  );

  const linked = await startLinkedTask(agent.id, "linked");
  pass(
    "A task from a linked server gets no Computer Use server and no OpenBot tools",
    linked.servers?.length === 0 && linked.body === null,
    JSON.stringify(linked),
  );
  pass(
    "A task from a linked server is told that Computer Use is not available there, with no way to Settings",
    linked.computerUse === "not-in-task" && !linked.namesSettings,
    JSON.stringify(linked),
  );

  computerUseReady = false;
  await runCauseEffect(agents.startTask({ agentId: agent.id, text: `${CALL_MARK} <<LABELstoppedLABEL>>` }));
  const stopped = await profileRead("stopped");
  computerUseReady = true;
  pass(
    "A side thread is still told that Computer Use is not ready and where to fix it when the driver does not run",
    stopped.computerUse === "not-ready" && stopped.namesSettings && stopped.body?.computerUseReady === false,
    JSON.stringify(stopped),
  );
  pass(
    "read_agent gives the reason when the driver does not run, and no reason when Computer Use is ready",
    stopped.body?.computerUseProblem === DRIVER_PROBLEM && main.body?.computerUseProblem === undefined,
    JSON.stringify([stopped.body, main.body]),
  );

  const hasSteps = () =>
    logLines().some((log) => "start" in log && log.instructions.includes(`Reason and steps: "${DRIVER_PROBLEM}"`));
  const hadSteps = hasSteps();
  computerUseReady = false;
  computerUseNeedsRestart = true;
  await runCauseEffect(
    agents.startTask({ agentId: agent.id, text: `${CALL_MARK} <<LABELrestartLABEL>><<READselfREAD>>` }),
  );
  const restart = await profileRead("restart");
  computerUseNeedsRestart = false;
  computerUseReady = true;
  pass(
    "Only when a person must restart OpenBot, read_agent says that the agent gives the steps and does not restart it",
    restart.body?.computerUseProblem === DRIVER_PROBLEM &&
      restart.body.computerUseNext === COMPUTER_USE_RESTART_NEXT &&
      stopped.body?.computerUseNext === undefined,
    JSON.stringify([restart.body, stopped.body]),
  );
  pass(
    "When a person must restart OpenBot, the agent has the steps from the start, and read_agent accepts the ID self",
    restart.body?.computerUse === true && !hadSteps && hasSteps(),
    JSON.stringify([restart.body, hadSteps, hasSteps()]),
  );

  const refreshForAnotherReason = () => runCauseEffect(agents.refreshAllAgentRuntimes("after-background-work"));
  const linkedReply = await readInTurn("heldLinkedReply", linked.taskId, refreshForAnotherReason);
  pass(
    "A reply of the user in a task from a linked server gets no note, because that task never gets Computer Use",
    linkedReply.servers?.length === 0 &&
      linkedReply.body?.computerUseReady === true &&
      linkedReply.body.computerUseNext === undefined,
    JSON.stringify(linkedReply),
  );
  computerUseReady = false;
  computerUseNeedsRestart = true;
  const linkedRestart = await readInTurn("heldLinkedRestart", linked.taskId, async () => {});
  computerUseNeedsRestart = false;
  computerUseReady = true;
  pass(
    "A task from a linked server gets no restart steps, because a restart does not give it Computer Use",
    linkedRestart.body?.computerUseReady === false && linkedRestart.body.computerUseNext === undefined,
    JSON.stringify(linkedRestart.body),
  );

  const becomeReady = async () => {
    computerUseReady = true;
    await runCauseEffect(agents.notifyComputerUseChanged("after-background-work"));
  };
  computerUseReady = false;
  const readyInTurn = await readInTurn("heldReady", null, becomeReady);
  pass(
    "When Computer Use becomes ready during a turn, read_agent says that the tools arrive with the next turn",
    readyInTurn.computerUse === "not-ready" &&
      readyInTurn.body?.computerUseReady === true &&
      readyInTurn.body.computerUseNext?.includes("from your next turn") === true,
    JSON.stringify(readyInTurn),
  );
  const nextTurn = await readInTurn("heldNext", readyInTurn.taskId, refreshForAnotherReason);
  pass(
    "The next turn has the Computer Use server, and another pending refresh gives no such note",
    nextTurn.servers?.includes(COMPUTER_USE_MCP_SERVER_NAME) === true &&
      nextTurn.computerUse === "ready" &&
      nextTurn.body?.computerUseReady === true &&
      nextTurn.body.computerUseNext === undefined,
    JSON.stringify(nextTurn),
  );
  const teammate = await runCauseEffect(
    agents.createAgent({
      name: "Teammate",
      description: "Teammate",
      avatarSeed: "teammate",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  computerUseReady = false;
  computerUseNeedsRestart = true;
  const restartOfTeammate = await readInTurn("heldRestartTeammate", null, async () => {}, teammate.id);
  computerUseNeedsRestart = false;
  pass(
    "read_agent for another agent gives the reason, but no steps for this agent",
    restartOfTeammate.body?.computerUseProblem === DRIVER_PROBLEM &&
      restartOfTeammate.body.computerUseNext === undefined,
    JSON.stringify(restartOfTeammate.body),
  );
  const readTeammate = await readInTurn("heldTeammate", null, becomeReady, teammate.id);
  pass(
    "read_agent for another agent gives no note about this session",
    readTeammate.computerUse === "not-ready" &&
      readTeammate.body?.computerUseReady === true &&
      readTeammate.body.computerUseNext === undefined,
    JSON.stringify(readTeammate),
  );

  await runCauseEffect(agents.updateAgent({ agentId: agent.id, computerUse: false }));
  pass(
    "Turning off Computer Use stops the agent's Computer Use at once",
    computerUseStops.length === 1 && computerUseStops[0] === agent.id,
    JSON.stringify(computerUseStops),
  );

  const linkedOff = await startLinkedTask(agent.id, "linkedOff");
  pass(
    "With Computer Use off, a task from a linked server gets the same text and no way to Settings",
    linkedOff.computerUse === "not-in-task" && !linkedOff.namesSettings,
    JSON.stringify(linkedOff),
  );

  await runCauseEffect(agents.updateAgent({ agentId: agent.id, title: "Operator lead" }));
  await runCauseEffect(agents.updateAgent({ agentId: agent.id, computerUse: true }));
  pass(
    "Other changes and turning Computer Use on again do not stop it",
    computerUseStops.length === 1,
    JSON.stringify(computerUseStops),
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
