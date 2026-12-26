import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { getString, isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { type E2eCheck, makeRecord } from "./e2e-report";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser } from "./provider-fakes/host";
import { isIdle, waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-loss-scope-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-provider-loss-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const exitedPath = join(root, "exited");
const fakeCodex = join(root, "codex");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const FAKE_CODEX = fakeCodexProgram({
  models: [{ model: "gpt-5.5", displayName: "GPT-5.5" }],
  logPath,
  setup: `const fs = require("node:fs");
const EXITED = ${JSON.stringify(exitedPath)};
const compacting = new Map();`,
  onMessage: "log({ method: message.method ?? null, id: message.id ?? null, params: message.params ?? null });",
  cases: `
    case "turn/start": {
      if (compacting.has(params.threadId)) {
        return write({ id: message.id, error: { code: -32603, message: "failed to submit turn input: ActiveTurnNotSteerable { turn_kind: Compact }" } });
      }
      const turnId = startTurn(message);
      write({ method: "thread/tokenUsage/updated", params: { threadId: params.threadId, turnId, tokenUsage: { total: { totalTokens: 90000 }, last: { totalTokens: 90000 }, modelContextWindow: 100000 } } });
      return setTimeout(() => finish(params.threadId, turnId), 50);
    }
    case "thread/compact/start": {
      const turnId = "compact-turn-" + (++turns);
      const item = { type: "contextCompaction", id: "compact-item-" + turnId };
      reply(message, {});
      write({ method: "turn/started", params: { threadId: params.threadId, turn: { id: turnId } } });
      write({ method: "item/started", params: { threadId: params.threadId, turnId, item } });
      if (!fs.existsSync(EXITED)) {
        fs.writeFileSync(EXITED, String(process.pid));
        process.stdout.write("", () => process.exit(1));
        return;
      }
      const end = (status) => {
        if (compacting.get(params.threadId)?.turnId !== turnId) return;
        compacting.delete(params.threadId);
        clearTimeout(timer);
        if (status === "completed") write({ method: "item/completed", params: { threadId: params.threadId, turnId, item } });
        write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: turnId, status } } });
      };
      const timer = setTimeout(() => end("completed"), 0);
      compacting.set(params.threadId, { turnId, end });
      return;
    }
    case "turn/interrupt": {
      reply(message, {});
      const compaction = compacting.get(params.threadId);
      if (compaction?.turnId === params.turnId) return compaction.end("interrupted");
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    }`,
});

const checks: E2eCheck[] = [];
const check = makeRecord(checks);
const report: { passed: boolean; checks: typeof checks; error?: string } = { passed: false, checks };

const calls = { clearControls: 0 };
const browser: AgentBrowserHost = {
  ...idleAgentBrowser,
  clearControls: () => {
    calls.clearControls += 1;
  },
};

const protocol = () => readJsonLines(logPath).map(protocolEntry);

function protocolEntry(value: unknown) {
  const entry = isRecord(value) ? value : {};
  const params = isRecord(entry.params) ? entry.params : {};
  return { method: getString(entry, "method"), threadId: getString(params, "threadId") };
}

async function settle<T>(label: string, read: () => T | null | undefined | false, timeoutMs?: number) {
  return waitFor(label, read, timeoutMs).catch(() => null);
}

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
  contextCompactionTimeoutMs: 30_000,
});

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Provider loss",
      description: "Checks the work that a lost provider process ends.",
      avatarSeed: "provider-loss",
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  const threadId = await waitFor("the first turn to end", () => {
    const session = store.activeProviderSession(agent.id)?.externalSessionId;
    const started = protocol().some((line) => line.method === "turn/start" && line.threadId === session);
    return session && started && isIdle(agents, agent.id) ? session : null;
  });
  const receipt = await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: "Second message." }));
  const deliveryId = receipt.deliveries[0]?.id;
  if (!deliveryId) throw new Error("The second message has no delivery.");
  await waitFor("the compaction to start", () =>
    protocol().some((line) => line.method === "thread/compact/start" && line.threadId === threadId),
  );
  await waitFor("the fake Codex to exit", () => existsSync(exitedPath));

  const failed = await settle("the compaction to end as failed", () =>
    agents
      .getRuntimeSnapshot()
      .contextStates?.find((state) => state.agentId === agent.id && state.compaction?.status === "failed"),
  );
  check("the compaction of the lost process ends as failed", Boolean(failed), {
    contextStates: agents.getRuntimeSnapshot().contextStates?.filter((state) => state.agentId === agent.id),
  });
  const finalStatus = await settle("the second message to end", () => {
    const status = mailbox.getDelivery(deliveryId)?.delivery.status;
    return status === "completed" || status === "failed" || status === "interrupted" ? status : null;
  });
  check("the queued message completes after the loss", finalStatus === "completed", {
    finalStatus,
    error: mailbox.getDelivery(deliveryId)?.delivery.error ?? null,
  });
  check("the loss of one process does not clear the browser controls of every agent", calls.clearControls === 0, {
    clearControls: calls.clearControls,
  });
  report.passed = checks.every((entry) => entry.passed);
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  for (const entry of checks) process.stdout.write(`${entry.passed ? "PASS" : "FAIL"} ${entry.name}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
  process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
  if (!report.passed) process.exitCode = 1;
}
