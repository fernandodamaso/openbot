import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, agentProviderDescriptor } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { teeLogLines } from "@openbot/logging";
import { providerSync } from "../src/backend/provider-client-effects";
import { readJsonLines } from "./complete-lines";
import { createPiCases, type PiCaseResult } from "./pi-case-runner";
import { AgentStandIn } from "./provider-fakes/agent-stand-in";
import { idleAgentBrowser as browser, installFakeAgent, waitForProvider } from "./provider-fakes/host";
import { isIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pi-history-save-failure-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-pi-history-save-failure-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const piDirectory = join(root, "pi-agent");
const executable = join(root, "bin", "pi");
const logPath = join(root, "pi.jsonl");
const PROVIDER = "openrouter";
const MODEL = "fake/empty";
const DISPLAY_NAME = agentProviderDescriptor(PROVIDER).displayName;
const NO_ANSWER_AFTER_STEPS = sourceText("error.provider.stepsWithoutAnswer", { provider: DISPLAY_NAME });

process.env.HOME = home;
process.env.OPENBOT_PI_PATH = executable;
process.env.PI_CODING_AGENT_DIR = piDirectory;
mkdirSync(home, { recursive: true });
mkdirSync(piDirectory, { recursive: true });
await installFakeAgent(executable, "pi-empty-answer", { FAKE_LOG: logPath, FAKE_DIR: root });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { requireProviderDriver } = await import("../src/backend/provider-drivers");
const { providerHistoryPersistence } = await import("../src/backend/provider-history-persistence");
const SAVE_FAILURE = "Forced provider history save failure.";
const logLines: string[] = [];
teeLogLines(["provider-runtime"], (line) => logLines.push(line));

const report: {
  cases: Record<string, PiCaseResult>;
  savesLogged: number;
  passed: boolean;
  failures: string[];
  error?: string;
} = { cases: {}, savesLogged: 0, passed: false, failures: [] };

const prompts = (): string[] =>
  readJsonLines<{ event: string; text?: string }>(logPath).flatMap((entry) =>
    entry.event === "prompt" && typeof entry.text === "string" ? [entry.text] : [],
  );

const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: PROVIDER,
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== PROVIDER),
  clientFactory: (_provider, cli) =>
    new AgentStandIn(
      requireProviderDriver(PROVIDER).createClient(cli, 10_000, {
        apiKey: () => "fake-key",
        customProviders: () => [],
        mcpServers: () => [],
        history: (provider) => ({
          ...providerHistoryPersistence(database, provider),
          append: () =>
            providerSync(() => {
              throw new Error(SAVE_FAILURE);
            }),
        }),
      }),
      [{ model: MODEL, displayName: "Fake empty" }],
    ),
  cacheExpiryCompaction: () => false,
});

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Empty",
      description: "Checks an OpenRouter turn that ends with no answer.",
      avatarSeed: "empty",
      avatarHue: null,
      initialMessage: "First message.",
      provider: PROVIDER,
      model: MODEL,
    }),
  );
  await waitForProvider("the first turn to end", () => prompts().length > 0 && isIdle(agents, agent.id));
  const threadId = store.list().find((item) => item.id === agent.id)?.threadId;
  if (!threadId) throw new Error("The agent has no chat thread.");

  const { runCase, expectAnswer } = createPiCases({
    agents,
    database,
    agentId: agent.id,
    threadId,
    prompts,
    report,
  });

  const logsBefore = logLines.length;
  expectAnswer("an answer", await runCase("PLAIN"), "completed", [], "Done.");
  expectAnswer("a step and no answer", await runCase("STEP-THEN-EMPTY"), "completed", [NO_ANSWER_AFTER_STEPS]);
  report.savesLogged = logLines
    .slice(logsBefore)
    .filter(
      (line) => line.includes("Pi could not save a finished turn to its history.") && line.includes(SAVE_FAILURE),
    ).length;
  if (report.savesLogged !== 2)
    report.failures.push(`The log names the save failure ${report.savesLogged} times, not twice.`);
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
