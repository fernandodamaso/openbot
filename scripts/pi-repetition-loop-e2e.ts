import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, agentProviderDescriptor } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { readJsonLines } from "./complete-lines";
import { createPiCases, type PiCaseResult } from "./pi-case-runner";
import { AgentStandIn } from "./provider-fakes/agent-stand-in";
import { idleAgentBrowser, installFakeAgent, waitForProvider } from "./provider-fakes/host";
import { isIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pi-repetition-loop-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-pi-repetition-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const piDirectory = join(root, "pi-agent");
const executable = join(root, "bin", "pi");
const logPath = join(root, "pi.jsonl");
const PROVIDER = "openrouter";
const MODEL = "fake/loop";
const DISPLAY_NAME = agentProviderDescriptor(PROVIDER).displayName;
const REPETITION_STOPPED = sourceText("error.agent.repetitionStopped", { provider: DISPLAY_NAME });
const STOP_NOTE_REASON = "you wrote the same text again and again";

process.env.HOME = home;
process.env.OPENBOT_PI_PATH = executable;
process.env.PI_CODING_AGENT_DIR = piDirectory;
mkdirSync(home, { recursive: true });
mkdirSync(piDirectory, { recursive: true });
await installFakeAgent(executable, "pi-repetition", { FAKE_LOG: logPath, FAKE_DIR: root });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { requireProviderDriver } = await import("../src/backend/provider-drivers");

interface LogEntry {
  event: string;
  text?: string;
  stopped?: boolean;
  characters?: number;
}

const report: {
  cases: Record<string, PiCaseResult>;
  aborts: number;
  promptsAfterLoop: number | null;
  stopNoteSent: boolean;
  passed: boolean;
  failures: string[];
  error?: string;
} = { cases: {}, aborts: 0, promptsAfterLoop: null, stopNoteSent: false, passed: false, failures: [] };

const logEntries = () => readJsonLines<LogEntry>(logPath);
const prompts = (): string[] =>
  logEntries().flatMap((entry) => (entry.event === "prompt" && typeof entry.text === "string" ? [entry.text] : []));

const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: PROVIDER,
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== PROVIDER),
  clientFactory: (_provider, cli) =>
    new AgentStandIn(
      requireProviderDriver(PROVIDER).createClient(cli, 10_000, {
        apiKey: () => "fake-key",
        customProviders: () => [],
        mcpServers: () => [],
      }),
      [{ model: MODEL, displayName: "Fake loop" }],
    ),
  cacheExpiryCompaction: () => false,
});

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Looper",
      description: "Checks a Pi turn that repeats the same text.",
      avatarSeed: "looper",
      avatarHue: null,
      initialMessage: "First message.",
      provider: PROVIDER,
      model: MODEL,
    }),
  );
  await waitForProvider("the first turn to end", () => prompts().length > 0 && isIdle(agents, agent.id));
  const threadId = store.list().find((item) => item.id === agent.id)?.threadId;
  if (!threadId) throw new Error("The agent has no chat thread.");

  const { runCase, expectTurn } = createPiCases({ agents, database, agentId: agent.id, threadId, prompts, report });

  const table = await runCase("TABLE");
  expectTurn("a long table with distinct rows", table, "completed", []);
  if (!table.lastAnswer?.includes("| 1500 | item-1500 |"))
    report.failures.push("a long table with distinct rows: the full table is not in the chat.");

  const json = await runCase("JSON");
  expectTurn("a long JSON list with repeated field values", json, "completed", []);
  if (!json.lastAnswer?.includes('"id": 399'))
    report.failures.push("a long JSON list with repeated field values: the full list is not in the chat.");

  const yaml = await runCase("YAML");
  expectTurn("a long YAML list with repeated field values", yaml, "completed", []);
  if (!yaml.lastAnswer?.includes("svc-399"))
    report.failures.push("a long YAML list with repeated field values: the full list is not in the chat.");

  const promptsBeforeLoop = prompts().length;
  expectTurn("a repeating tool call written as text", await runCase("LOOP"), "failed", [REPETITION_STOPPED]);
  report.promptsAfterLoop = prompts().length - promptsBeforeLoop;
  report.aborts = logEntries().filter((entry) => entry.event === "abort" && entry.stopped === true).length;
  if (report.promptsAfterLoop !== 1)
    report.failures.push(`the stop started ${report.promptsAfterLoop - 1} more model turns, not none.`);
  if (report.aborts !== 1)
    report.failures.push(`OpenBot aborted the repeating stream ${report.aborts} times, not once.`);
  if (logEntries().some((entry) => entry.event === "loop_not_stopped"))
    report.failures.push("the repeating stream ran until the fake Pi gave up.");

  expectTurn("the next message", await runCase("AFTER"), "completed", []);
  const nextPrompt = prompts().findLast((prompt) => prompt.includes("AFTER")) ?? "";
  report.stopNoteSent = nextPrompt.includes("<openbot_stop>") && nextPrompt.includes(STOP_NOTE_REASON);
  if (!report.stopNoteSent) report.failures.push("the next prompt does not tell the agent why OpenBot stopped it.");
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
