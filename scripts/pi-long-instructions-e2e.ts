import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentClient } from "../src/backend/agent-client";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { referenceRequest } from "./provider-fakes/api-reference";
import {
  installFakeAgent,
  readJsonl,
  runTurn,
  startThread,
  stopClients,
  writeProviderReport,
} from "./provider-fakes/host";

const instructions = Array.from(
  { length: 220 },
  (_, n) => `Rule ${n + 1}. Check the input and keep the result in the current workspace.`,
).join("\n");

type LogEntry =
  | { event: "argv"; promptIsFile: boolean; promptPath?: string; promptLength: number; commandLine: string }
  | { event: "prompt"; text: string }
  | { event: "abort" };

interface Report {
  passed: boolean;
  referenceProviders: string[];
  withInstructions?: {
    reply: string;
    status: string | null;
    error: string | null;
    commandLineLength: number;
    promptIsFile: boolean;
    instructionsArrived: boolean;
  };
  withoutInstructions?: { reply: string; status: string | null; promptArgument: boolean };
  failure?: string;
}

const root = await mkdtemp(join(tmpdir(), "openbot-pi-cli-"));
const logFile = join(root, "agent.jsonl");
const clients: AgentClient[] = [];
const report: Report = { passed: false, referenceProviders: [] };

async function installFakePi(bin: string) {
  const env = { FAKE_LOG: logFile, FAKE_DIR: root };
  if (process.platform !== "win32") {
    const path = join(bin, "pi");
    await installFakeAgent(path, "pi-instructions", env);
    return path;
  }
  const launcher = join(bin, "pi.cmd");
  await mkdir(bin, { recursive: true });
  const script = resolve(import.meta.dirname, "provider-fakes/agents/pi-instructions.ts");
  const lines = [
    "@echo off",
    ...Object.entries(env).map(([key, value]) => `set "${key}=${value}"`),
    `"${process.execPath}" "${script}" %*`,
    "",
  ];
  await writeFile(launcher, lines.join("\r\n"));
  return launcher;
}

async function open(provider: "pi" | "inception" | "deepseek" | "openrouter" = "pi"): Promise<AgentClient> {
  const executable = await installFakePi(join(root, "bin"));
  const client = requireProviderDriver(provider).createClient(
    { executable, version: "1.4.0", source: "managed" },
    10_000,
    {
      apiKey: () => (provider === "pi" ? null : "local-test-key"),
      customProviders: () => [],
      mcpServers: () => [],
    },
  );
  clients.push(client);
  client.start();
  return client;
}

async function checkLaunch(client: AgentClient, include: boolean) {
  const before = (await readJsonl<LogEntry>(logFile)).length;
  const options = include ? { cwd: root, developerInstructions: instructions } : { cwd: root };
  const thread = await startThread(client, options);
  const result = await runTurn(client, thread, { text: include ? "summarize the rules" : "say ok", timeoutMs: 30_000 });
  assert.equal(result.error, null);
  assert.equal(result.status, "completed");
  const launches = (await readJsonl<LogEntry>(logFile)).slice(before).filter((record) => record.event === "argv");
  const launch = launches.at(-1);
  assert.ok(launch, "Each new session must start Pi.");
  const { promptLength, promptIsFile, promptPath, commandLine } = launch;
  const { status, reply, error } = result;
  if (!include) {
    assert.equal(promptLength, 0);
    assert.ok(!commandLine.includes("--append-system-prompt"));
    report.withoutInstructions = { reply, status, promptArgument: false };
    return;
  }
  assert.ok(instructions.length > 8191 && commandLine.length < 8191);
  assert.ok(promptIsFile && promptPath && commandLine.includes(`--append-system-prompt ${promptPath}`));
  assert.equal(promptLength, Buffer.byteLength(instructions));
  assert.equal(await readFile(promptPath, "utf8"), instructions);
  assert.match(reply, /long instructions ok/u);
  report.withInstructions = {
    status,
    reply,
    error,
    instructionsArrived: true,
    commandLineLength: commandLine.length,
    promptIsFile,
  };
}

try {
  const client = await open();
  await checkLaunch(client, true);
  await checkLaunch(client, false);

  for (const provider of ["pi", "deepseek", "inception", "openrouter"] as const) {
    const driver = provider === "pi" ? client : await open(provider);
    const session = await startThread(driver, { cwd: root });
    const request = await referenceRequest(driver);
    const result = await runTurn(driver, session, { ...request, timeoutMs: 30_000 });
    assert.equal(result.status, "completed");
    const next = await runTurn(driver, session, { text: "continue", timeoutMs: 30_000 });
    assert.equal(next.status, "completed");
    const prompts = (await readJsonl<LogEntry>(logFile)).filter((row) => row.event === "prompt");
    const received = prompts.at(-2)?.text;
    assert.ok(received?.includes(request.openBotApiReference) && received.includes(request.text));
    assert.equal(prompts.at(-1)?.text, "continue");
    report.referenceProviders.push(provider);
  }
  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await stopClients(clients);
  const output = resolve(import.meta.dirname, "../.openbot-build/pi-long-instructions-e2e");
  process.stdout.write(await writeProviderReport(output, report));
  await rm(root, { force: true, recursive: true });
}
