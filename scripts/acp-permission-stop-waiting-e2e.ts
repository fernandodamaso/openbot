import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { type AppServerRequest, getString, PROVIDER_STOPPED_WAITING } from "../src/backend/protocol";
import { abortOf, nextRequest, startCustomAgents, turnEnd, within } from "./provider-fakes/custom-agents";
import { installFakeAgent, readJsonl, startThread, stopClients } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-permission-stop-waiting-e2e");

type Mode = "answer" | "give up" | "cancel" | "cancel at once";

interface LogEntry {
  event: string;
  text?: string;
  outcome?: string;
}

interface Case {
  method: string;
  command: string | null;
  aborted: boolean;
  abortReason: string | null;
  agentOutcome: string | undefined;
  reply: string;
  status: string | null;
}

interface Report {
  passed: boolean;
  cases: Partial<Record<Mode, Case>>;
  failure?: string;
}

const root = await mkdtemp(join(tmpdir(), "openbot-acp-permission-stop-waiting-e2e-"));
const report: Report = { passed: false, cases: {} };
const clients: AgentClient[] = [];

async function runCase(client: AgentClient, thread: string, flags: string, log: string, mode: Mode): Promise<Case> {
  const approval = nextRequest(client, (method) => method.endsWith("/requestApproval"));
  const ended = turnEnd(client, thread);
  await runCauseEffect(
    client.request(
      "turn/start",
      { threadId: thread, input: [{ type: "text", text: mode, text_elements: [] }] },
      (value) => value,
    ),
  );
  const request = await within(approval, `the ${mode} approval card`);
  let abortReason: string | null = null;
  if (mode === "answer") {
    client.respond(request.id, { decision: "accept" });
  } else {
    await writeFile(join(flags, mode), "");
    abortReason = await within(abortOf(request.signal), `the ${mode} card to close`);
  }
  const { reply, status } = await within(ended, `the ${mode} turn`);
  const entries = await readJsonl<LogEntry>(log);
  return {
    method: request.method,
    command: getString(request.params, "command"),
    aborted: request.signal?.aborted === true,
    abortReason,
    agentOutcome: entries.find((entry) => entry.event === "outcome" && entry.text === mode)?.outcome,
    reply,
    status,
  };
}

try {
  const executable = join(root, "bin", "hermes");
  const workspace = join(root, "workspace");
  const flags = join(root, "flags");
  const log = join(root, "agent.jsonl");
  await mkdir(workspace);
  await mkdir(flags);
  await installFakeAgent(executable, "permission-stop-waiting");

  const client = await startCustomAgents(root, [
    {
      id: "fakehermes",
      name: "Fake Hermes",
      command: executable,
      args: ["acp"],
      env: [
        { name: "FAKE_LOG", value: log },
        { name: "FAKE_FLAGS", value: flags },
      ],
      usagePrompt: null,
    },
  ]);
  clients.push(client);
  const thread = await startThread(client, { model: "fakehermes/fake", cwd: workspace });

  const answered = await runCase(client, thread, flags, log, "answer");
  assert.equal(answered.method, "item/commandExecution/requestApproval");
  assert.equal(answered.aborted, false, "An answered card must not close by itself.");
  assert.equal(answered.agentOutcome, "allow_once", "The agent must get the user's answer.");
  report.cases.answer = answered;

  const gaveUp = await runCase(client, thread, flags, log, "give up");
  assert.equal(gaveUp.abortReason, PROVIDER_STOPPED_WAITING, "A failed tool step must close its card.");
  assert.equal(gaveUp.agentOutcome, "cancelled");
  assert.equal(gaveUp.status, "completed");
  report.cases["give up"] = gaveUp;

  const cancelled = await runCase(client, thread, flags, log, "cancel");
  assert.equal(cancelled.abortReason, PROVIDER_STOPPED_WAITING, "A cancelled request must close its card.");
  assert.equal(cancelled.agentOutcome, "cancelled");
  assert.equal(cancelled.status, "completed");
  report.cases.cancel = cancelled;

  const shown: AppServerRequest[] = [];
  const watch = (request: AppServerRequest) => {
    if (request.method.endsWith("/requestApproval")) shown.push(request);
  };
  client.on("request", watch);
  const atOnceEnded = turnEnd(client, thread);
  await runCauseEffect(
    client.request(
      "turn/start",
      { threadId: thread, input: [{ type: "text", text: "cancel at once", text_elements: [] }] },
      (value) => value,
    ),
  );
  const atOnce = await within(atOnceEnded, "the cancel at once turn");
  client.off("request", watch);
  const atOnceOutcome = (await readJsonl<LogEntry>(log)).find(
    (entry) => entry.event === "outcome" && entry.text === "cancel at once",
  )?.outcome;
  assert.equal(atOnceOutcome, "cancelled", "An early cancel must still answer the agent.");
  assert.ok(
    shown.every((request) => request.signal?.aborted === true),
    "An early cancel must not leave a card open.",
  );
  report.cases["cancel at once"] = {
    method: shown[0]?.method ?? "none",
    command: null,
    aborted: shown.every((request) => request.signal?.aborted === true),
    abortReason: shown[0]?.signal?.reason === undefined ? null : String(shown[0].signal.reason),
    agentOutcome: atOnceOutcome,
    reply: atOnce.reply,
    status: atOnce.status,
  };

  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await stopClients(clients);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
if (!report.passed) process.exitCode = 1;
