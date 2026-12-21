import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentSummary } from "@openbot/contracts/ipc";
import { redactText } from "@openbot/logging";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";

const directory = resolve(import.meta.dirname, "../.openbot-build/agent-pending-runtime-e2e");
const sandbox = await mkdtemp(join(tmpdir(), "openbot-pending-runtime-"));
const statePath = join(sandbox, "state");
const homePath = join(sandbox, "home");
const steps: Array<{ name: string; passed: boolean; detail?: unknown; error?: string }> = [];
let phase = "run";

function start(name: string) {
  phase = name;
  process.stdout.write(`- ${name}\n`);
}

function record(detail: unknown) {
  steps.push({ name: phase, detail, passed: true });
  phase = "run";
}

async function withStore<T>(visit: (store: AgentStore) => T | Promise<T>): Promise<T> {
  const database = new OpenBotDatabase(statePath);
  try {
    const store = new AgentStore(statePath, homePath, database);
    await runCauseEffect(store.initialize());
    return await visit(store);
  } finally {
    database.close();
  }
}

function runtimeOf({ provider, model, reasoningEffort, pendingRuntime }: AgentSummary) {
  return { provider, model, reasoningEffort, pendingRuntime };
}

function persistedRuntime(expected: AgentSummary) {
  return withStore((reader) => {
    const saved = reader.get(expected.id);
    assert.ok(saved, "The agent must exist after a reload.");
    const state = runtimeOf(saved);
    assert.deepEqual(state, runtimeOf(expected));
    const listed = reader.list().filter(({ id }) => id === expected.id);
    assert.deepEqual(listed.map(runtimeOf), [state]);
    return state;
  });
}

async function exercise(store: AgentStore) {
  const agent = await runCauseEffect(
    store.createAgent({
      name: "Writer",
      description: "",
      avatarSeed: "pending-a",
      avatarHue: null,
    }),
  );
  const pending = {
    provider: agent.provider === "codex" ? "claude" : "codex",
    model: "pending-model",
    reasoningEffort: "high",
  } as const;

  start("A queued runtime is stored on the agent");
  const queued = await runCauseEffect(store.updateAgent({ pendingRuntime: pending, agentId: agent.id }));
  assert.deepEqual([queued.provider, queued.model], [agent.provider, agent.model]);
  assert.deepEqual(queued.pendingRuntime, pending);
  record(queued.pendingRuntime);

  start("The queued runtime survives a reload");
  const restored = await persistedRuntime(queued);
  assert.deepEqual(restored.pendingRuntime, pending);
  record(restored.pendingRuntime);

  start("A provider handover that lands clears the queued runtime");
  const applied = await runCauseEffect(store.updateAgent({ agentId: agent.id, ...pending }));
  assert.equal(applied.provider, pending.provider);
  assert.equal(applied.pendingRuntime, undefined);
  assert.deepEqual(await persistedRuntime(applied), { ...pending, pendingRuntime: undefined });
  record({ provider: applied.provider, pendingRuntime: null });
}

try {
  await withStore(exercise);
} catch (cause) {
  const error = redactText(cause instanceof Error ? cause.message : String(cause)).replaceAll(
    sandbox,
    "[private-root]",
  );
  steps.push({ name: phase, passed: false, error });
} finally {
  await rm(sandbox, { force: true, recursive: true });
  const passed = steps.length === 3 && steps.every((result) => result.passed);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "report.json"), `${JSON.stringify({ passed, steps }, null, 2)}\n`);
  if (!passed) process.exitCode = 1;
}
