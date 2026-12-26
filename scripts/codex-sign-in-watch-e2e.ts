import { mkdirSync, writeFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { agentProviderDescriptor } from "@openbot/contracts/agent-providers";
import type { AgentProviderState } from "@openbot/contracts/ipc";
import { Effect, Result } from "effect";
import { readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { waitForProvider } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-sign-in-watch-e2e");
const WAIT_MS = 15_000;
const root = await mkdtemp(join(tmpdir(), "openbot-codex-sign-in-watch-"));
const home = join(root, "home");
const codexHome = join(home, ".codex");
const authPath = join(codexHome, "auth.json");
const logPath = join(root, "protocol.jsonl");

process.env.HOME = home;
process.env.CODEX_HOME = codexHome;
delete process.env.OPENBOT_CODEX_PATH;
mkdirSync(codexHome, { recursive: true });

const { ConversationRuntime } = await import("../src/backend/agent/conversation-runtime");
const { ProviderRuntime } = await import("../src/backend/agent/provider-runtime");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { BUILT_IN_PROVIDER_DRIVERS, NO_PROVIDER_CREDENTIALS } = await import("../src/backend/provider-drivers");

const FAKE_CODEX = fakeCodexProgram({
  version: "99.0.0",
  models: [{ model: "gpt-5.5", displayName: "GPT-5.5" }],
  logPath,
  setup: `const fs = require("node:fs");
const path = require("node:path");
setInterval(() => {}, 1000);
log({ executable: __filename });
const signedIn = () => fs.existsSync(path.join(process.env.CODEX_HOME, "auth.json"));`,
  cases: `    case "account/read":
      return reply(message, { account: signedIn() ? { type: "chatgpt", email: "codex@example.com" } : null, requiresOpenaiAuth: true });
    case "config/read": return reply(message, { config: { mcp_servers: {} }, layers: [] });`,
});

interface Report {
  passed: boolean;
  connected?: { state: AgentProviderState | null; email: string | null };
  update?: { succeeded: boolean; error: string | null; state: AgentProviderState | null; message: string | null };
  signInFileBack?: { states: (AgentProviderState | undefined)[]; email: string | null; onNewCopy: boolean };
  error?: string;
}

const report: Report = { passed: false };

function starts(): string[] {
  return readJsonLines<{ executable: string }>(logPath).map((entry) => entry.executable);
}

async function installFakeCodex(directory: string): Promise<string> {
  const path = join(directory, "bin", "codex");
  await mkdir(join(directory, "bin"), { recursive: true });
  await writeFile(path, FAKE_CODEX);
  await chmod(path, 0o755);
  return path;
}

const executable = await installFakeCodex(join(root, "codex", "1"));
const updatedExecutable = await installFakeCodex(join(root, "codex", "2"));
const store = new AgentStore(join(root, "profile"), home, new OpenBotDatabase(join(root, "profile")));
const codexStates: (AgentProviderState | undefined)[] = [];
const providers = new ProviderRuntime({
  offProviders: BUILT_IN_PROVIDER_DRIVERS.map((driver) => driver.id).filter((id) => id !== "codex"),
  conversation: new ConversationRuntime(
    store,
    () => undefined,
    () => store.list(),
  ),
  hooks: {
    bindClient: () => undefined,
    onProvidersReady: () => Effect.void,
    onProviderLost: () => undefined,
    onClientStopped: () => Effect.void,
    isStopping: () => false,
    isProviderBusy: () => false,
    isAgentBusy: () => false,
    isProviderAssigned: () => true,
    onAgentClientLost: () => Effect.void,
    sharedRoot: () => join(root, "shared"),
    onProviderResumed: () => undefined,
    onProviderActivated: () => Effect.void,
    captureConfigRevision: () => 0,
  },
  emit: (event) => {
    if (event.type !== "status") return;
    const state = event.status.providers?.find((row) => row.id === "codex")?.state;
    if (codexStates.at(-1) !== state) codexStates.push(state);
  },
  emitError: () => undefined,
  requestTimeoutMs: 5_000,
  preferredProvider: "codex",
  clientFactory: null,
  bundledExecutables: { codex: executable },
  credentials: NO_PROVIDER_CREDENTIALS,
  redactMcp: (text) => text,
});

const codexRow = () => providers.status().providers?.find((row) => row.id === "codex");

try {
  writeFileSync(authPath, JSON.stringify({ tokens: { refresh_token: "rt-1" } }));
  await runCauseEffect(providers.start());
  report.connected = { state: codexRow()?.state ?? null, email: codexRow()?.email ?? null };

  await rm(authPath);
  const update = await Effect.runPromise(
    Effect.result(
      providers.updateProviderCli(
        "codex",
        () => Effect.succeed(updatedExecutable),
        new AbortController().signal,
        () => undefined,
      ),
    ),
  );
  report.update = {
    succeeded: Result.isSuccess(update),
    error: Result.isFailure(update)
      ? update.failure.cause instanceof Error
        ? update.failure.cause.message
        : String(update.failure.cause)
      : null,
    state: codexRow()?.state ?? null,
    message: codexRow()?.message ?? null,
  };

  const from = codexStates.length;
  writeFileSync(authPath, JSON.stringify({ tokens: { refresh_token: "rt-2" } }));
  await waitForProvider("Codex to become available", () => codexStates.slice(from).includes("available"), WAIT_MS);
  report.signInFileBack = {
    states: codexStates.slice(from),
    email: codexRow()?.email ?? null,
    onNewCopy: starts().at(-1) === updatedExecutable,
  };

  report.passed =
    report.connected.state === "available" &&
    report.connected.email === "codex@example.com" &&
    report.update.succeeded &&
    report.update.state === "sign-in-required" &&
    report.update.message === agentProviderDescriptor("codex").signInMessage &&
    report.signInFileBack.email === "codex@example.com" &&
    report.signInFileBack.onNewCopy;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  for (const client of await runCauseEffect(providers.dispose())) await runCauseEffect(client.stop());
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
