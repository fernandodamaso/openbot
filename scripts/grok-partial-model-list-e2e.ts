import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { installFakeAgent, readJsonl, waitForProvider, writeProviderReport } from "./provider-fakes/host";

const root = await mkdtemp(join(tmpdir(), "openbot-grok-catalog-"));
const home = join(root, "home");
const userData = join(root, "user-data");
const controlPath = join(root, "control.json");
const logPath = join(root, "grok.jsonl");
const fakeGrok = join(root, "grok");
await mkdir(home);
await writeFile(controlPath, JSON.stringify({ partial: 0 }));
await installFakeAgent(fakeGrok, "grok-partial-list", { FAKE_CONTROL: controlPath, FAKE_LOG: logPath });
Object.assign(process.env, { HOME: home, OPENBOT_GROK_PATH: fakeGrok });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

type SetupLine = { event: string; models: string[]; cwd: string; pid: number };
type RestartLog = () => Promise<SetupLine[]>;
type Observation = { setups: string[][]; model: string | undefined };
const report: {
  passed: boolean;
  error?: string;
  restartWithLateList?: Observation;
  restartDuringWait?: Observation;
  oneStartWithoutModel?: Observation;
  restartWithoutModel?: Observation;
} = { passed: false };
const MODEL = "grok-4.7";
const unavailable = () => Effect.die(new Error("A catalog read cannot use a browser."));
const noop = () => {};
const watch = () => noop;
const browser: AgentBrowserHost = {
  listTabs: () => [],
  agentTab: () => null,
  userControlTabFor: () => null,
  onControlChanged: watch,
  onChanged: watch,
  onDocumentChanged: watch,
  shareTab: noop,
  unshareThread: noop,
  clearControls: noop,
  endControl: noop,
  beginTakeover: unavailable,
  endTakeover: noop,
  awaitUserControlRelease: unavailable,
  handleDynamicTool: unavailable,
  resolveUploadTarget: unavailable,
  toolCanUseTab: () => false,
  clearAgentSession: () => Effect.void,
  close: () => Effect.void,
};
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const agents = new AgentService({
  browser,
  store,
  mailbox: new MailboxStore(userData, store.sharedRoot, store.database),
  offProviders: AGENT_PROVIDERS.filter((id) => id !== "grok"),
  preferredProvider: "grok",
});
const setups = async () => (await readJsonl<SetupLine>(logPath)).filter(({ event }) => event === "setup");
const modelOf = (id: string) => store.get(id)?.model;
const waitFor = <T>(label: string, poll: () => Promise<T | undefined | false | null>) =>
  waitForProvider(label, poll, 30_000);
async function everyStartReadModelsAgain(agentFolder: string): Promise<void> {
  await waitFor("three catalog requests per process", async () => {
    const counts = new Map<number, number>();
    for (const { pid, cwd } of await setups()) {
      if (cwd !== agentFolder) counts.set(pid, (counts.get(pid) ?? 0) + 1);
    }
    return Array.from(counts.values()).reduce((sum, count) => sum + count, 0) === 3 * counts.size;
  });
}

async function restartGrok(
  agentFolder: string,
  partial: number,
  options: { markLists?: boolean; whileStartReadsAgain?: boolean } = {},
): Promise<RestartLog> {
  if (!options.whileStartReadsAgain) await everyStartReadModelsAgain(agentFolder);
  const previous = new Set<number>();
  for (const { pid } of await setups()) previous.add(pid);
  await writeFile(controlPath, JSON.stringify({ partial, markLists: options.markLists === true }));
  await runCauseEffect(agents.restartProvider("grok"));
  await waitFor("the restart to end", async () => {
    const row = agents.getStatus().providers?.find((provider) => provider.id === "grok");
    return row !== undefined && !row.restartPending;
  });
  return async () => (await setups()).filter(({ pid }) => !previous.has(pid));
}

async function listsAfter(label: string, read: RestartLog, done: (lines: SetupLine[]) => boolean) {
  return waitFor(label, async () => {
    const started = await read();
    if (!started.length || !done(started)) return null;
    return started.map(({ models }) => models);
  });
}

const listMark = () => agents.listModels().find((model) => model.id.startsWith("grok-list-"))?.id;

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Grok partial list",
      description: "Check model selection during a provider restart.",
      provider: "grok",
      model: MODEL,
      avatarSeed: "grok-partial-list",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  const { id, workspacePath } = agent;
  await waitFor("the greeting to finish", async () =>
    agents.listQueue(id).deliveries.every(({ status }) => !["queued", "starting", "running"].includes(status)),
  );
  assert.equal(modelOf(id), MODEL);
  const expectRecovery = async (read: RestartLog): Promise<Observation> => {
    const models = await listsAfter(
      "the complete catalog",
      read,
      (rows) => modelOf(id) !== MODEL || rows.some((row) => row.models.includes(MODEL)),
    );
    const model = modelOf(id);
    assert.equal(model, MODEL);
    return { setups: models, model };
  };
  report.restartWithLateList = await expectRecovery(await restartGrok(workspacePath, 2));
  const pending = await restartGrok(workspacePath, Number.MAX_SAFE_INTEGER);
  await listsAfter("the second incomplete catalog", pending, (rows) => rows.length >= 2);
  report.restartDuringWait = await expectRecovery(await restartGrok(workspacePath, 3, { whileStartReadsAgain: true }));

  const once = await restartGrok(agent.workspacePath, Number.MAX_SAFE_INTEGER, { markLists: true });
  const startMark = await waitFor("the first list of the start", async () => listMark());
  await waitFor("OpenBot to read the list again", async () => {
    const mark = listMark();
    return mark !== undefined && mark !== startMark;
  });
  const onceLists = (await once()).map((line) => line.models);
  const gone = await restartGrok(agent.workspacePath, Number.MAX_SAFE_INTEGER);
  report.oneStartWithoutModel = { setups: onceLists, model: modelOf(agent.id) };
  assert.equal(report.oneStartWithoutModel.model, MODEL, "One start whose lists all lack the model keeps it.");
  const moved = await listsAfter("fallback selection", gone, () => modelOf(id) !== MODEL);
  report.restartWithoutModel = { model: modelOf(id), setups: moved };
  assert.ok(moved.length >= 2);
  assert.equal(report.restartWithoutModel.model, "grok-4.6");
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  const output = resolve(import.meta.dirname, "../.openbot-build/grok-partial-model-list-e2e");
  process.stdout.write(await writeProviderReport(output, report));
  await rm(root, { force: true, recursive: true });
  if (!report.passed) process.exitCode = 1;
}
