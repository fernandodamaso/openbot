import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AVATAR_STATE_SLOTS, type AvatarStateSlot, isAvatarStateSlot } from "@openbot/contracts/avatar-images";
import { type AgentSummary, isAgentSummary, isClientAgentSummary } from "@openbot/contracts/ipc";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { parseSetAgentAvatar } from "../src/main/ipc/agent-inputs";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "agent-state-avatars");
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

interface Step {
  name: string;
  passed: boolean;
  detail?: unknown;
  error?: string;
}

const report: { passed: boolean; steps: Step[] } = { passed: false, steps: [] };

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  process.stdout.write(`- ${name}\n`);
  try {
    const value = await run();
    report.steps.push({ name, passed: true, detail: value });
    return value;
  } catch (error) {
    report.steps.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

function required<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw new Error(`Missing ${label}.`);
  return value;
}

function versionOf(url: string): string {
  return required(new URL(url).searchParams.get("v"), "avatar version");
}

function slotUrl(agent: AgentSummary, slot: AvatarStateSlot): string {
  return required(agent.avatarStateUrls?.[slot], `the ${slot} state image`);
}

async function files(directory: string): Promise<string[]> {
  return (await readdir(directory).catch(() => [])).sort();
}

const root = await mkdtemp(join(tmpdir(), "openbot-agent-state-avatars-"));
const userData = join(root, "state");
const home = join(root, "home");
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const avatarsRoot = join(userData, "avatars", "agents");

try {
  await runCauseEffect(store.initialize());
  const agent = await runCauseEffect(
    store.createAgent({ name: "State tester", description: "", avatarSeed: "state-tester", avatarHue: null }),
  );
  const idle = await runCauseEffect(store.setAvatar(agent.id, { mimeType: "image/png", bytes: PNG }));
  const image = { mimeType: "image/png" as const, bytes: PNG };
  const current = (): AgentSummary => required(store.list()[0], "the stored agent");

  await step("1. contracts and IPC parsing validate slots", async () => {
    assert.deepEqual([...AVATAR_STATE_SLOTS], ["working", "waiting", "failed", "responded", "hover"]);
    assert.equal(isAvatarStateSlot("working"), true);
    assert.equal(isAvatarStateSlot("idle"), false);
    assert.equal(isAvatarStateSlot(undefined), false);

    const valid = parseSetAgentAvatar({ agentId: agent.id, image: null, slot: "working" });
    assert.equal(valid.slot, "working");
    assert.equal("slot" in parseSetAgentAvatar({ agentId: agent.id, image: null }), false);
    assert.throws(() => parseSetAgentAvatar({ agentId: agent.id, image: null, slot: "idle" }));
    assert.throws(() => parseSetAgentAvatar({ agentId: agent.id, image: null, slot: 3 }));

    const summary: AgentSummary = { ...current(), avatarStateUrls: { working: required(idle.avatarUrl, "idle url") } };
    assert.equal(isAgentSummary(summary), true);
    assert.equal(isClientAgentSummary(summary), true);
    assert.equal(isAgentSummary({ ...summary, avatarStateUrls: { idle: "x" } }), false);
    assert.equal(isAgentSummary({ ...summary, avatarStateUrls: { working: "x".repeat(2_049) } }), false);
  });

  await step("2. set a state slot writes its own file and keeps the idle image", async () => {
    const updated = await runCauseEffect(store.setAvatar(agent.id, image, "working"));
    const url = slotUrl(updated, "working");
    assert.equal(updated.avatarUrl, idle.avatarUrl);
    assert.match(url, /slot=working/u);
    assert.deepEqual(await files(join(avatarsRoot, agent.id)), [
      `${versionOf(required(idle.avatarUrl, "idle url"))}.png`,
      `working-${versionOf(url)}.png`,
    ]);
  });

  await step("3. replace a state slot removes the previous file", async () => {
    const before = slotUrl(current(), "working");
    const after = slotUrl(await runCauseEffect(store.setAvatar(agent.id, image, "working")), "working");
    assert.notEqual(before, after);
    const names = await files(join(avatarsRoot, agent.id));
    assert.equal(names.includes(`working-${versionOf(before)}.png`), false);
    assert.equal(names.includes(`working-${versionOf(after)}.png`), true);
  });

  await step("4. removing an unset slot writes nothing", async () => {
    const before = current();
    const result = await runCauseEffect(store.setAvatar(agent.id, null, "waiting"));
    assert.equal(result.updatedAt, before.updatedAt);
    assert.deepEqual(result.avatarStateUrls, before.avatarStateUrls);
  });

  await step("5. removing the last slot deletes the field and the file", async () => {
    const workingBefore = slotUrl(current(), "working");
    const added = await runCauseEffect(store.setAvatar(agent.id, image, "failed"));
    const failedUrl = slotUrl(added, "failed");
    const removedFailed = await runCauseEffect(store.setAvatar(agent.id, null, "failed"));
    assert.equal(removedFailed.avatarStateUrls?.failed, undefined);
    assert.equal((await files(join(avatarsRoot, agent.id))).includes(`failed-${versionOf(failedUrl)}.png`), false);
    const removedLast = await runCauseEffect(store.setAvatar(agent.id, null, "working"));
    assert.equal("avatarStateUrls" in removedLast, false);
    assert.equal((await files(join(avatarsRoot, agent.id))).includes(`working-${versionOf(workingBefore)}.png`), false);
    assert.equal(removedLast.avatarUrl, idle.avatarUrl);
  });

  await step("6. a failed persist restores the previous urls and removes the new file", async () => {
    const before = current();
    const beforeFiles = await files(join(avatarsRoot, agent.id));
    const original = database.replaceAgents.bind(database);
    Object.assign(database, {
      replaceAgents: () => {
        throw new Error("simulated persist failure");
      },
    });
    try {
      await assert.rejects(() => runCauseEffect(store.setAvatar(agent.id, image, "waiting")));
    } finally {
      Object.assign(database, { replaceAgents: original });
    }
    const after = current();
    assert.deepEqual(after.avatarStateUrls, before.avatarStateUrls);
    assert.equal(after.updatedAt, before.updatedAt);
    assert.deepEqual(await files(join(avatarsRoot, agent.id)), beforeFiles);
  });

  await step("7. resolveAvatar resolves only the matching slot and version", async () => {
    await runCauseEffect(store.setAvatar(agent.id, image, "working"));
    const resolved = required(store.resolveAvatar(agent.id, "working"), "the working state image");
    assert.match(resolved.path, /[/\\]working-[0-9a-f-]+\.png$/u);
    assert.equal(store.resolveAvatar(agent.id, "waiting"), null);
    assert.equal(required(store.resolveAvatar(agent.id), "the idle avatar").path.endsWith(".png"), true);
  });

  await step("8. a reload keeps valid slots and drops malformed ones", async () => {
    const workingUrl = slotUrl(current(), "working");
    const stored = required(database.listAgents()[0], "the persisted agent");
    database.replaceAgents(
      `agents:test-malformed:${crypto.randomUUID()}`,
      [
        {
          ...stored,
          avatarStateUrls: {
            working: workingUrl,
            waiting: required(idle.avatarUrl, "idle url"),
            failed: "openbot-avatar://agent/other?v=bad&type=image/png&slot=failed",
          },
        },
      ],
      "agent.updated",
    );
    const reopened = new AgentStore(userData, home, new OpenBotDatabase(userData));
    await runCauseEffect(reopened.initialize());
    const reloaded = required(reopened.list()[0], "the reloaded agent");
    assert.equal(reloaded.avatarStateUrls?.working, workingUrl);
    assert.equal(reloaded.avatarStateUrls?.waiting, undefined);
    assert.equal(reloaded.avatarStateUrls?.failed, undefined);
  });

  await step("9. duplicateAgent copies every state image to the new id", async () => {
    await runCauseEffect(store.setAvatar(agent.id, image, "responded"));
    const copy = await runCauseEffect(store.duplicateAgent(agent.id));
    assert.notEqual(copy.id, agent.id);
    let copied = 0;
    for (const slot of AVATAR_STATE_SLOTS) {
      const url = copy.avatarStateUrls?.[slot];
      if (url === undefined) continue;
      copied += 1;
      assert.match(url, new RegExp(`/agent/${copy.id}\\?`, "u"));
      assert.match(url, new RegExp(`slot=${slot}`, "u"));
      const resolved = required(store.resolveAvatar(copy.id, slot), `the copied ${slot} image`);
      assert.equal(resolved.path.endsWith(`/${slot}-${versionOf(url)}.png`), true);
      assert.equal((await files(join(avatarsRoot, copy.id))).includes(`${slot}-${versionOf(url)}.png`), true);
    }
    assert.equal(copied >= 1, true);
  });

  await step("10. deleteAgent removes the slot files with the avatar directory", async () => {
    const copy = required(
      store.list().find((candidate) => candidate.id !== agent.id),
      "the duplicated agent",
    );
    await runCauseEffect(store.deleteAgent(copy.id));
    assert.deepEqual(await files(join(avatarsRoot, copy.id)), []);
    assert.equal(
      store.list().some((candidate) => candidate.id === copy.id),
      false,
    );
  });

  report.passed = report.steps.every((item) => item.passed);
} finally {
  try {
    database.close();
  } catch {
    report.passed = false;
  }
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}

if (!report.passed) {
  process.stderr.write(
    `${JSON.stringify(
      report.steps.filter((item) => !item.passed),
      null,
      2,
    )}\n`,
  );
  process.exitCode = 1;
}
