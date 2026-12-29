import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentAccess } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { getRecord, getString, isRecord } from "../src/backend/protocol";
import { completeLines } from "./complete-lines";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-windows-sandbox-e2e");
const SANDBOX_KEY = "windows.sandbox";
const root = await mkdtemp(join(tmpdir(), "openbot-windows-sandbox-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const controlPath = join(root, "control.json");
const fakeCodex = join(root, "codex");
const hostPlatform = process.platform;

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_FAKE_CODEX_LOG = logPath;
process.env.OPENBOT_FAKE_CODEX_CONTROL = controlPath;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const FAKE_CODEX = `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.180.0\\n");
  process.exit(0);
}
const log = (entry) => fs.appendFileSync(process.env.OPENBOT_FAKE_CODEX_LOG, JSON.stringify(entry) + "\\n");
const control = () => JSON.parse(fs.readFileSync(process.env.OPENBOT_FAKE_CODEX_CONTROL, "utf8"));
const config = (windows) => ({ config: { mcp_servers: {}, windows }, layers: [{ name: { type: "user", file: "/fake/.codex/config.toml", profile: null }, version: "1", config: { mcp_servers: {} } }] });
let buffer = "";
let threads = 0;
let turns = 0;
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const answer = (message) => {
  const params = message.params || {};
  switch (message.method) {
    case "initialize": return write({ id: message.id, result: {} });
    case "account/read": return write({ id: message.id, result: { account: { type: "chatgpt", email: "codex@example.com" } } });
    case "account/rateLimits/read": return write({ id: message.id, result: { rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null } });
    case "model/list": return write({ id: message.id, result: { data: [{ model: "gpt-5.5", displayName: "GPT-5.5" }] } });
    case "plugin/list": return write({ id: message.id, result: { marketplaces: [] } });
    case "config/read": {
      const { mode, projectMode } = control();
      if (projectMode && params.cwd) return write({ id: message.id, result: config({ sandbox: projectMode, allow_mxc: null }) });
      if (mode === "unreadable") return write({ id: message.id, error: { code: -32603, message: "The config is not readable." } });
      return write({ id: message.id, result: config(mode ? { sandbox: mode, allow_mxc: null } : null) });
    }
    case "config/batchWrite": return write({ id: message.id, result: {} });
    case "thread/start":
    case "thread/resume": {
      const threadId = message.method === "thread/start" ? "thread-" + (++threads) : params.threadId;
      write({ id: message.id, result: { thread: { id: threadId, turns: [] } } });
      return;
    }
    case "thread/archive":
    case "thread/name/set": return write({ id: message.id, result: {} });
    case "thread/unsubscribe": return write({ id: message.id, result: { status: "Unsubscribed" } });
    case "thread/turns/list":
    case "thread/items/list": return write({ id: message.id, result: { data: [], nextCursor: null } });
    case "thread/read": return write({ id: message.id, result: { thread: { id: params.threadId, turns: [] } } });
    case "windowsSandbox/readiness": {
      const { readiness } = control();
      if (readiness === "silent") return;
      if (readiness === "unknown") return write({ id: message.id, error: { code: -32600, message: "Invalid request: unknown variant" } });
      return write({ id: message.id, result: { status: readiness } });
    }
    case "turn/start": {
      const turnId = "turn-" + (++turns);
      const threadId = params.threadId;
      write({ id: message.id, result: { turn: { id: turnId, status: "inProgress", items: [] } } });
      write({ method: "turn/started", params: { threadId, turn: { id: turnId } } });
      setTimeout(() => {
        const item = { type: "agentMessage", id: "message-" + turnId, text: "Done.", phase: "final_answer" };
        write({ method: "item/completed", params: { threadId, turnId, item } });
        write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
      }, 20);
      return;
    }
    case "turn/interrupt": {
      write({ id: message.id, result: {} });
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    }
    default:
      return write({ id: message.id, error: { code: -32601, message: "Method not found: " + message.method } });
  }
};
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (line) {
      const message = JSON.parse(line);
      log({ method: message.method ?? null, id: message.id ?? null, params: message.params ?? null });
      if (message.method && message.id !== undefined) answer(message);
    }
    newline = buffer.indexOf("\\n");
  }
});
`;

type Readiness = "ready" | "notConfigured" | "updateRequired" | "unknown" | "silent";
type SandboxMode = "elevated" | "unelevated" | "mxc" | "unreadable" | null;

interface SandboxCase {
  name: string;
  platform: NodeJS.Platform;
  access: AgentAccess;
  readiness: Readiness;
  mode: SandboxMode;
  projectMode?: SandboxMode;
  asked: boolean;
  sent: "unelevated" | null;
}

interface CaseReport {
  name: string;
  started: string | null;
  resumed: string | null;
  asked: number;
  passed: boolean;
}

const workspaceOnWindows = { platform: "win32", access: "workspace", asked: true } as const;
const cases: SandboxCase[] = [
  { ...workspaceOnWindows, name: "No Windows sandbox", readiness: "notConfigured", mode: null, sent: "unelevated" },
  {
    ...workspaceOnWindows,
    name: "The administrator setup is not complete",
    readiness: "updateRequired",
    mode: "elevated",
    sent: "unelevated",
  },
  { ...workspaceOnWindows, name: "The administrator setup is ready", readiness: "ready", mode: "elevated", sent: null },
  { ...workspaceOnWindows, name: "MXC is selected", readiness: "ready", mode: "mxc", sent: null },
  {
    ...workspaceOnWindows,
    name: "The user set a sandbox after Codex started",
    readiness: "notConfigured",
    mode: "elevated",
    sent: null,
  },
  {
    ...workspaceOnWindows,
    name: "The user changed the sandbox after Codex started",
    readiness: "updateRequired",
    mode: "mxc",
    sent: null,
  },
  {
    ...workspaceOnWindows,
    name: "The Codex config is not readable",
    readiness: "notConfigured",
    mode: "unreadable",
    sent: null,
  },
  {
    ...workspaceOnWindows,
    name: "The Codex config is not readable and the administrator setup is not complete",
    readiness: "updateRequired",
    mode: "unreadable",
    sent: null,
  },
  {
    ...workspaceOnWindows,
    name: "The project of the agent selects a sandbox",
    readiness: "notConfigured",
    mode: null,
    projectMode: "elevated",
    sent: null,
  },
  { ...workspaceOnWindows, name: "An older Codex", readiness: "unknown", mode: null, sent: null },
  { ...workspaceOnWindows, name: "Codex does not answer", readiness: "silent", mode: null, sent: null },
  {
    name: "Full access",
    platform: "win32",
    access: "full",
    readiness: "notConfigured",
    mode: null,
    asked: false,
    sent: null,
  },
  {
    name: "Linux",
    platform: "linux",
    access: "workspace",
    readiness: "notConfigured",
    mode: null,
    asked: false,
    sent: null,
  },
];

const report: { cases: CaseReport[]; passed: boolean; error?: string } = { cases: [], passed: false };

const unused = () => Effect.die(new Error("Not used by this check."));
const browser: AgentBrowserHost = {
  listTabs: () => [],
  toolCanUseTab: () => false,
  beginTakeover: unused,
  endTakeover: () => {},
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};

function requests(method: string): unknown[] {
  return completeLines(readFileSync(logPath, "utf8"))
    .filter(Boolean)
    .map((line): unknown => JSON.parse(line))
    .flatMap((entry) => (isRecord(entry) && getString(entry, "method") === method ? [entry.params] : []));
}

async function waitFor<T>(label: string, read: () => T | null | undefined | false, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, "platform", { value: platform });
}

function sentSandbox(method: "thread/start" | "thread/resume"): string | null {
  const params = requests(method).at(-1);
  assert.ok(params, `Codex got no ${method}`);
  return getString(getRecord(params, "config"), SANDBOX_KEY);
}

async function runInService(
  data: string,
  platform: NodeJS.Platform,
  use: (agents: InstanceType<typeof AgentService>, store: InstanceType<typeof AgentStore>) => Promise<string>,
): Promise<string> {
  const database = new OpenBotDatabase(data);
  const store = new AgentStore(data, home, database);
  const mailbox = new MailboxStore(data, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  });
  try {
    await runCauseEffect(agents.initialize());
    setPlatform(platform);
    return await use(agents, store);
  } finally {
    setPlatform(hostPlatform);
    await runCauseEffect(agents.stop()).catch(() => {});
    database.close();
  }
}

async function runTurn(agents: InstanceType<typeof AgentService>, agentId: string, text: string): Promise<void> {
  assert.ok(await runCauseEffect(agents.sendMessage({ agentId, text })));
  const deliveries = await waitFor(`the message "${text}" to end`, () => {
    const queue = agents.listQueue(agentId).deliveries;
    return queue.length > 0 && queue.every((item) => item.status === "completed" || item.status === "failed") && queue;
  });
  assert.ok(
    deliveries.every((item) => item.status === "completed"),
    `The message "${text}" failed`,
  );
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
try {
  for (const [index, entry] of cases.entries()) {
    await writeFile(
      controlPath,
      JSON.stringify({ readiness: entry.readiness, mode: entry.mode, projectMode: entry.projectMode ?? null }),
    );
    await writeFile(logPath, "");
    const data = join(userData, String(index));
    const agentId = await runInService(data, entry.platform, async (agents, store) => {
      const agent = await runCauseEffect(
        agents.createAgent({
          name: `Sandbox ${index + 1}`,
          description: "Checks the Windows sandbox of Codex.",
          avatarSeed: `sandbox-${index}`,
          avatarHue: null,
          initialMessage: "First message.",
        }),
      );
      await waitFor("the first message to end", () =>
        agents.listQueue(agent.id).deliveries.some((item) => item.status === "completed"),
      );
      await runCauseEffect(store.updateAgent({ agentId: agent.id, access: entry.access }));
      await runTurn(agents, agent.id, "Read the note.");
      return agent.id;
    });
    const started = sentSandbox("thread/start");
    await runInService(data, entry.platform, async (agents) => {
      await runTurn(agents, agentId, "Read the note again.");
      return agentId;
    });
    const resumed = sentSandbox("thread/resume");
    const asked = requests("windowsSandbox/readiness").length;
    const result = { name: entry.name, started, resumed, asked, passed: false };
    report.cases.push(result);
    assert.equal(started, entry.sent, `${entry.name}: thread/start`);
    assert.equal(resumed, entry.sent, `${entry.name}: thread/resume`);
    assert.equal(asked > 0, entry.asked, `${entry.name}: the readiness request`);
    assert.equal(requests("windowsSandbox/setupStart").length, 0, `${entry.name}: OpenBot started a setup`);
    assert.ok(
      requests("config/batchWrite").every((params) => !JSON.stringify(params).includes("sandbox")),
      `${entry.name}: OpenBot changed the sandbox in the Codex config`,
    );
    result.passed = true;
  }
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
