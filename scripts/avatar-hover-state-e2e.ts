import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AVATAR_STATE_SLOTS, isAvatarStateSlot } from "@openbot/contracts/avatar-images";
import { type AgentSummary, isAgentSummary } from "@openbot/contracts/ipc";
import { showAvatarHover } from "@openbot/ui/avatar-hover";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { parseSetAgentAvatar } from "../src/main/ipc/agent-inputs";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "avatar-hover-state");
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

async function files(directory: string): Promise<string[]> {
  return (await readdir(directory).catch(() => [])).sort();
}

const root = await mkdtemp(join(tmpdir(), "openbot-avatar-hover-state-"));
const userData = join(root, "state");
const home = join(root, "home");
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const avatarsRoot = join(userData, "avatars", "agents");

try {
  await runCauseEffect(store.initialize());
  const agent = await runCauseEffect(
    store.createAgent({ name: "Hover tester", description: "", avatarSeed: "hover-tester", avatarHue: null }),
  );
  const idle = await runCauseEffect(store.setAvatar(agent.id, { mimeType: "image/png", bytes: PNG }));
  const image = { mimeType: "image/png" as const, bytes: PNG };
  const current = (): AgentSummary => required(store.list()[0], "the stored agent");

  await step("1. contracts accept the hover slot", async () => {
    assert.deepEqual([...AVATAR_STATE_SLOTS].at(-1), "hover");
    assert.equal(isAvatarStateSlot("hover"), true);
    assert.equal(parseSetAgentAvatar({ agentId: agent.id, image: null, slot: "hover" }).slot, "hover");

    const idleUrl = required(idle.avatarUrl, "idle url");
    const summary: AgentSummary = { ...current(), avatarStateUrls: { hover: idleUrl } };
    assert.equal(isAgentSummary(summary), true);
    assert.equal(isAgentSummary({ ...summary, avatarStateUrls: { hovering: idleUrl } }), false);
  });

  await step("2. set writes hover-<version>.png and keeps the idle image", async () => {
    const updated = await runCauseEffect(store.setAvatar(agent.id, image, "hover"));
    const url = required(updated.avatarStateUrls?.hover, "the hover state image");
    assert.equal(updated.avatarUrl, idle.avatarUrl);
    assert.match(url, /slot=hover/u);
    assert.deepEqual(await files(join(avatarsRoot, agent.id)), [
      `${versionOf(required(idle.avatarUrl, "idle url"))}.png`,
      `hover-${versionOf(url)}.png`,
    ]);
  });

  await step("3. remove deletes the file and the field", async () => {
    const url = required(current().avatarStateUrls?.hover, "the hover state image");
    const removed = await runCauseEffect(store.setAvatar(agent.id, null, "hover"));
    assert.equal("avatarStateUrls" in removed, false);
    assert.equal((await files(join(avatarsRoot, agent.id))).includes(`hover-${versionOf(url)}.png`), false);
  });

  await step("4. a reload keeps a valid hover url and drops a malformed one", async () => {
    const restored = await runCauseEffect(store.setAvatar(agent.id, image, "hover"));
    const hoverUrl = required(restored.avatarStateUrls?.hover, "the hover state image");
    const stored = required(database.listAgents()[0], "the persisted agent");
    database.replaceAgents(
      `agents:test-malformed:${crypto.randomUUID()}`,
      [
        {
          ...stored,
          avatarStateUrls: {
            hover: hoverUrl,
            waiting: "openbot-avatar://agent/other?v=bad&type=image/png&slot=waiting",
          },
        },
      ],
      "agent.updated",
    );
    const reopened = new AgentStore(userData, home, new OpenBotDatabase(userData));
    await runCauseEffect(reopened.initialize());
    const reloaded = required(reopened.list()[0], "the reloaded agent");
    assert.equal(reloaded.avatarStateUrls?.hover, hoverUrl);
    assert.equal(reloaded.avatarStateUrls?.waiting, undefined);
  });

  await step("5. duplicateAgent rebinds the hover url to the copy", async () => {
    const copy = await runCauseEffect(store.duplicateAgent(agent.id));
    assert.notEqual(copy.id, agent.id);
    const url = required(copy.avatarStateUrls?.hover, "the copied hover image");
    assert.match(url, new RegExp(`/agent/${copy.id}\\?`, "u"));
    assert.match(url, /slot=hover/u);
    const resolved = required(store.resolveAvatar(copy.id, "hover"), "the copied hover image");
    assert.equal(resolved.path.endsWith(`hover-${versionOf(url)}.png`), true);
  });

  await step("6. hover image shows only while hovered at idle without reduced motion", async () => {
    assert.equal(showAvatarHover({ hovered: true, reducedMotion: false, hasStatusSlot: false }), true);
    assert.equal(showAvatarHover({ hovered: false, reducedMotion: false, hasStatusSlot: false }), false);
    assert.equal(showAvatarHover({ hovered: true, reducedMotion: true, hasStatusSlot: false }), false);
    assert.equal(showAvatarHover({ hovered: true, reducedMotion: false, hasStatusSlot: true }), false);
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
