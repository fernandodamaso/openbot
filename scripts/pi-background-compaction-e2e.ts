import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentContextState } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { isProcessAlive } from "./dev-automation/registry-files";
import { AgentStandIn } from "./provider-fakes/agent-stand-in";
import { idleAgentBrowser as browser, installFakeAgent, readJsonl, waitForProvider } from "./provider-fakes/host";
import { isIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pi-background-compaction-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-pi-background-compaction-"));
const home = join(root, "home");
const piDirectory = join(root, "pi-agent");
const executable = join(root, "bin", "pi");
const MODEL = "openrouter/fake/cache";
const PREPARED_SUMMARY = "Summary prepared on the copy.";
const COPY_FLAGS = ["--offline", "--no-extensions", "--no-tools", "--fork", "--session-dir"];

process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = piDirectory;
process.env.OPENBOT_PI_PATH = executable;
mkdirSync(home, { recursive: true });
mkdirSync(piDirectory, { recursive: true });
writeFileSync(join(piDirectory, "auth.json"), JSON.stringify({ openrouter: { type: "api_key", key: "fake" } }));

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { requireProviderDriver } = await import("../src/backend/provider-drivers");

interface HandOff {
  sessionFile?: string;
  model?: string;
  leafId?: string;
  summary?: string;
  firstKeptEntryId?: string;
  tokensBefore?: number;
  estimatedTokensAfter?: number;
  limitTokens?: number;
}

interface LogEntry {
  event: string;
  role: "live" | "copy" | "catalog";
  pid: number;
  args?: string[];
  prepared?: boolean;
  modelCall?: boolean;
  summary?: string;
  name?: string;
  payload?: HandOff | null;
}

class PiStandIn extends AgentStandIn {
  readonly #prepareCalls: number[];

  constructor(prepareCalls: number[]) {
    super(
      requireProviderDriver("pi").createClient({ executable, version: "1.1.0", source: "managed" }, 10_000, {
        apiKey: () => null,
        customProviders: () => [],
        mcpServers: () => [],
        promptCacheTtl: () => "5m",
      }),
      [{ model: MODEL, displayName: "Fake cache" }],
    );
    this.#prepareCalls = prepareCalls;
  }

  prepareCompaction(externalThreadId: string, limitTokens: number) {
    this.#prepareCalls.push(limitTokens);
    return (
      this.real.prepareCompaction?.(externalThreadId, limitTokens) ??
      Effect.succeed({ status: "later" as const, reason: null })
    );
  }

  discardPreparedCompaction(externalThreadId: string) {
    return this.real.discardPreparedCompaction?.(externalThreadId) ?? Effect.void;
  }
}

interface CaseReport {
  mode: CaseMode;
  prepareCalls: number[];
  copyCompactions: number;
  copyArgs?: string[];
  copyFolderRemoved?: boolean;
  copyProcessEnded?: boolean;
  handOff?: HandOff | null;
  liveCompaction?: { prepared: boolean; modelCall: boolean; summary: string | null };
  compaction?: NonNullable<AgentContextState["compaction"]>;
  usageAfter?: number | null;
  failures: string[];
}

type CaseMode = "on" | "failedOnce" | "off";

async function runCase(mode: CaseMode): Promise<CaseReport> {
  const enabled = mode !== "off";
  const dir = join(root, mode);
  const userData = join(dir, "user-data");
  const logPath = join(dir, "pi.jsonl");
  mkdirSync(userData, { recursive: true });
  await installFakeAgent(executable, "pi-background-compaction", {
    FAKE_LOG: logPath,
    FAKE_DIR: dir,
    FAKE_FAIL_FIRST_COPY: mode === "failedOnce" ? "1" : "0",
  });
  const result: CaseReport = { mode, prepareCalls: [], copyCompactions: 0, failures: [] };
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "pi",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "pi"),
    clientFactory: () => new PiStandIn(result.prepareCalls),
    cacheExpiryCompaction: () => false,
    backgroundCompaction: () => enabled,
  });
  const contextState = (agentId: string): AgentContextState | undefined =>
    agents.getRuntimeSnapshot().contextStates?.find((state) => state.agentId === agentId);
  const log = () => readJsonl<LogEntry>(logPath);
  try {
    await runCauseEffect(agents.initialize());
    const agent = await runCauseEffect(
      agents.createAgent({
        name: `Pi background ${mode}`,
        description: "Checks the background compaction of a Pi session.",
        avatarSeed: "pi-background",
        avatarHue: null,
        initialMessage: "First message.",
        provider: "pi",
        model: MODEL,
      }),
    );
    await waitForProvider(
      "the first turn to end",
      () => isIdle(agents, agent.id) && contextState(agent.id)?.usage?.usedTokens,
    );
    if (mode === "failedOnce") {
      await waitForProvider("the first copy to fail and stop", async () => {
        const failed = (await log()).find((entry) => entry.role === "copy" && entry.event === "compact-failed");
        return failed && !isProcessAlive(failed.pid);
      });
      await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Second message." }));
    }
    if (enabled) {
      const handOff = await waitForProvider("the prepared compaction to reach the live Pi", async () =>
        (await log()).find((entry) => entry.role === "live" && entry.event === "command" && entry.payload),
      );
      result.handOff = handOff.payload ?? null;
      const copy = (await log()).find((entry) => entry.role === "copy" && entry.event === "compact");
      result.copyArgs = copy?.args ?? [];
      const folderIndex = result.copyArgs.indexOf("--session-dir");
      const folder = folderIndex >= 0 ? result.copyArgs[folderIndex + 1] : undefined;
      if (folder)
        result.copyFolderRemoved = await waitForProvider("the copy folder to go", () => !existsSync(folder), 10_000);
      if (copy)
        result.copyProcessEnded = await waitForProvider("the copy to stop", () => !isProcessAlive(copy.pid), 10_000);
    }
    await runCauseEffect(agents.compactAgentContext(agent.id));
    result.compaction = await waitForProvider("the compaction to end", () => {
      const current = contextState(agent.id)?.compaction;
      return current?.status === "completed" ? current : null;
    });
    result.usageAfter = contextState(agent.id)?.usage?.usedTokens ?? null;
    const entries = await log();
    result.copyCompactions = entries.filter((entry) => entry.role === "copy" && entry.event === "compact").length;
    const live = entries.find((entry) => entry.role === "live" && entry.event === "compact");
    if (live)
      result.liveCompaction = {
        prepared: live.prepared === true,
        modelCall: live.modelCall === true,
        summary: live.summary ?? null,
      };
  } finally {
    await runCauseEffect(agents.stop()).catch(() => {});
    database.close();
  }
  const failures = result.failures;
  if (!result.liveCompaction) failures.push("The live Pi got no compact command.");
  if (enabled) {
    if (result.prepareCalls.length !== (mode === "failedOnce" ? 2 : 1))
      failures.push(`OpenBot asked ${result.prepareCalls.length} times to prepare.`);
    if (result.prepareCalls[0] !== 700_000)
      failures.push(`The prepared compaction limit is ${result.prepareCalls[0]}, not 700000.`);
    if (result.copyCompactions !== 1) failures.push(`The copy got ${result.copyCompactions} compact commands, not 1.`);
    for (const flag of COPY_FLAGS)
      if (!result.copyArgs?.includes(flag)) failures.push(`The copy did not start with ${flag}.`);
    if (result.copyFolderRemoved !== true) failures.push("The copy folder stayed on disk.");
    if (result.copyProcessEnded !== true) failures.push("The copy process did not stop.");
    if (result.handOff?.summary !== PREPARED_SUMMARY) failures.push("The live Pi did not get the prepared summary.");
    if (result.liveCompaction?.prepared !== true || result.liveCompaction.modelCall)
      failures.push("The live compaction did not use the prepared summary.");
  } else {
    if (result.prepareCalls.length !== 0)
      failures.push(`OpenBot asked ${result.prepareCalls.length} times to prepare.`);
    if (result.copyCompactions !== 0) failures.push(`A copy compacted ${result.copyCompactions} times.`);
    if (result.liveCompaction?.prepared !== false || !result.liveCompaction.modelCall)
      failures.push("The live compaction did not make its own model call.");
  }
  if (result.compaction?.status !== "completed") failures.push("The compaction marker did not complete.");
  return result;
}

const report: { passed: boolean; cases: CaseReport[]; error?: string } = { passed: false, cases: [] };

try {
  report.cases.push(await runCase("on"));
  report.cases.push(await runCase("failedOnce"));
  report.cases.push(await runCase("off"));
  report.passed = report.cases.every((entry) => entry.failures.length === 0);
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
