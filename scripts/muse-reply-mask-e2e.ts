import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentClient } from "../src/backend/agent-client";
import { getRecord, getString, isRecord } from "../src/backend/protocol";
import { runTurn, startThread, stopClients } from "./provider-fakes/host";
import { museServerSource, startMuseClient } from "./provider-fakes/muse-server";

const OUT = resolve(import.meta.dirname, "../.openbot-build/muse-reply-mask-e2e");
const EMAIL = "anna@example.com";
const SAVED_KEY = "muse-saved-key-7Qx2Lp9";

const fixture = museServerSource(
  "reply-mask-fixture",
  `const email = ${JSON.stringify(EMAIL)};
const key = ${JSON.stringify(SAVED_KEY)};`,
  `  const item = (itemId, kind, status, fields) =>
    send({ method: status === "inProgress" ? "item/started" : "item/completed",
      params: { sessionId, item: { itemId, turnId, kind, revision: status === "inProgress" ? 1 : 2, status, ...fields } } });
  const delta = (itemId, field, text) => send({ method: "item/delta", params: { sessionId, itemId, field, delta: text } });
  item("thought", "reasoning", "inProgress", {});
  delta("thought", "summary.0", "Write to " + email + " with " + key.slice(0, 9));
  delta("thought", "summary.0", key.slice(9) + " now");
  item("thought", "reasoning", "completed", { summary: ["Write to " + email + " with " + key + " now"] });
  item("command", "commandExecution", "completed", { commandText: "mail " + email, visibleOutput: "sent to " + email, exitCode: 0 });
  item("reply", "agentMessage", "inProgress", { text: "" });
  delta("reply", "text", "Mail " + email + " key " + key.slice(0, 9));
  delta("reply", "text", key.slice(9) + " done");
  item("reply", "agentMessage", "completed", { text: "Mail " + email + " key " + key + " done" });`,
);

interface Report {
  passed: boolean;
  replyDeltas: string;
  summaryDeltas: string;
  reply: string | null;
  summary: string[];
  command: string | null;
  commandOutput: string | null;
}

const root = await mkdtemp(join(tmpdir(), "openbot-muse-reply-mask-e2e-"));
const report: Report = {
  passed: false,
  replyDeltas: "",
  summaryDeltas: "",
  reply: null,
  summary: [],
  command: null,
  commandOutput: null,
};
const clients: AgentClient[] = [];

try {
  const { client, workspace } = await startMuseClient(root, fixture, clients, { apiKey: SAVED_KEY });
  client.on("notification", (notification) => {
    const params = notification.params;
    if (notification.method === "item/agentMessage/delta") report.replyDeltas += getString(params, "delta") ?? "";
    if (notification.method === "item/reasoning/summaryTextDelta")
      report.summaryDeltas += getString(params, "delta") ?? "";
    if (notification.method !== "item/completed") return;
    const item = getRecord(params, "item");
    const type = getString(item, "type");
    if (type === "agentMessage") report.reply = getString(item, "text");
    if (type === "reasoning" && isRecord(item) && Array.isArray(item.summary))
      report.summary = item.summary.filter((part): part is string => typeof part === "string");
    if (type === "commandExecution") {
      report.command = getString(item, "command");
      report.commandOutput = getString(item, "aggregatedOutput");
    }
  });
  const thread = await startThread(client, { cwd: workspace, runtimeWorkspaceRoots: [workspace] });
  const turn = await runTurn(client, thread, { text: "mail", timeoutMs: 15_000 });
  assert.equal(turn.status, "completed", "The turn completes.");

  const shown = [report.replyDeltas, report.summaryDeltas, report.reply ?? "", ...report.summary];
  for (const text of shown) {
    assert.ok(text.includes(EMAIL), `Reply and thinking text show the email address: ${text}`);
    assert.ok(!text.includes(SAVED_KEY), `Reply and thinking text hide the saved key: ${text}`);
  }
  assert.ok(report.reply?.includes("•••"), "The completed reply marks the hidden saved key.");
  for (const text of [report.command ?? "", report.commandOutput ?? ""]) {
    assert.ok(!text.includes(EMAIL), `Command text keeps the log mask: ${text}`);
    assert.ok(text.includes("[redacted-email]"), `Command text keeps the log mask: ${text}`);
  }
  report.passed = true;
} finally {
  await stopClients(clients);
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
