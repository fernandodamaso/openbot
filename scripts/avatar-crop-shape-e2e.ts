import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AVATAR_FRAMES, isAvatarFrame } from "@openbot/contracts/avatar-images";
import { type AgentSummary, isAgentSummary, isClientAgentSummary } from "@openbot/contracts/ipc";
import {
  avatarCropImageTransform,
  avatarCropSourceRect,
  clampAvatarCrop,
  DEFAULT_AVATAR_CROP,
  panAvatarCrop,
  zoomAvatarCropAtPoint,
} from "@openbot/ui/avatar-crop";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { parseUpdateAgent } from "../src/main/ipc/agent-inputs";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "avatar-crop-shape");

interface Step {
  name: string;
  passed: boolean;
  detail?: unknown;
  error?: string;
}

const report: { passed: boolean; steps: Step[] } = { passed: false, steps: [] };

async function step<T>(name: string, run: () => Promise<T> | T): Promise<T> {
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

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: expected ${expected}, got ${actual}`);
}

function withStoredField<T extends object>(value: T, field: string, fieldValue: unknown): T {
  return Object.assign(value, { [field]: fieldValue });
}

function insideCrop(
  rect: { sourceX: number; sourceY: number; sourceSize: number },
  width: number,
  height: number,
): void {
  assert.ok(rect.sourceSize > 0, "the crop size is positive");
  assert.ok(rect.sourceX >= -1e-6, "the crop starts inside the left edge");
  assert.ok(rect.sourceY >= -1e-6, "the crop starts inside the top edge");
  assert.ok(rect.sourceX + rect.sourceSize <= width + 1e-6, "the crop ends inside the right edge");
  assert.ok(rect.sourceY + rect.sourceSize <= height + 1e-6, "the crop ends inside the bottom edge");
}

const root = await mkdtemp(join(tmpdir(), "openbot-avatar-crop-shape-"));
const userData = join(root, "state");
const home = join(root, "home");
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);

try {
  await runCauseEffect(store.initialize());
  const agent = await runCauseEffect(
    store.createAgent({ name: "Crop tester", description: "", avatarSeed: "crop-tester", avatarHue: null }),
  );
  const current = (id = agent.id): AgentSummary =>
    required(
      store.list().find((item) => item.id === id),
      "the stored agent",
    );

  await step("1. crop rects stay inside portrait, landscape and square images", () => {
    const portrait = avatarCropSourceRect(800, 1200, DEFAULT_AVATAR_CROP);
    assert.deepEqual(portrait, { sourceX: 0, sourceY: 200, sourceSize: 800 });
    const landscape = avatarCropSourceRect(1600, 900, DEFAULT_AVATAR_CROP);
    assert.deepEqual(landscape, { sourceX: 350, sourceY: 0, sourceSize: 900 });
    const square = avatarCropSourceRect(512, 512, DEFAULT_AVATAR_CROP);
    assert.deepEqual(square, { sourceX: 0, sourceY: 0, sourceSize: 512 });

    for (const [width, height] of [
      [800, 1200],
      [1600, 900],
      [512, 512],
    ] as const) {
      for (const zoom of [1, 4]) {
        for (const centerX of [-3, 0, 0.5, 1, 7]) {
          for (const centerY of [-3, 0, 0.5, 1, 7]) {
            insideCrop(avatarCropSourceRect(width, height, { centerX, centerY, zoom }), width, height);
          }
        }
      }
    }

    const zoomed = avatarCropSourceRect(800, 1200, { centerX: 5, centerY: -3, zoom: 4 });
    near(zoomed.sourceSize, 200, "the zoom 4 crop size");
    insideCrop(zoomed, 800, 1200);
    return { portrait, landscape, square, zoomed };
  });

  await step("2. dragging pans the crop and leaves no dead zone past an edge", () => {
    const start = { centerX: 0.5, centerY: 0.5, zoom: 1 };
    const dragged = panAvatarCrop(start, 1600, 900, 280, 50, 0);
    assert.ok(dragged.centerX < start.centerX, "a right drag moves the image right, so the center moves left");
    near(dragged.centerY, 0.5, "a horizontal drag keeps the vertical center");
    const back = panAvatarCrop(dragged, 1600, 900, 280, -50, 0);
    near(back.centerX, start.centerX, "dragging back returns the center");
    insideCrop(avatarCropSourceRect(1600, 900, dragged), 1600, 900);

    const againstEdge = panAvatarCrop(start, 1600, 900, 280, 10_000, 0);
    near(againstEdge.centerX, 450 / 1600, "a drag past the edge stops at the edge");
    const smallDrag = panAvatarCrop(start, 1600, 900, 280, 20, 0);
    const edgeSmallDrag = panAvatarCrop(againstEdge, 1600, 900, 280, 20, 0);
    near(edgeSmallDrag.centerX, againstEdge.centerX, "a drag from the edge cannot move further");
    assert.notEqual(smallDrag.centerX, againstEdge.centerX, "the center still follows the drag from the start crop");
    return { dragged, back, againstEdge };
  });

  await step("3. zooming keeps the source point under the cursor and the transform matches", () => {
    const start = { centerX: 0.5, centerY: 0.5, zoom: 1 };
    const before = avatarCropSourceRect(1600, 900, start);
    const offsetX = 0.25;
    const offsetY = -0.1;
    const sourcePointX = before.sourceX + (0.5 + offsetX) * before.sourceSize;
    const sourcePointY = before.sourceY + (0.5 + offsetY) * before.sourceSize;
    const zoomed = zoomAvatarCropAtPoint(start, 1600, 900, offsetX, offsetY, 2);
    const after = avatarCropSourceRect(1600, 900, zoomed);
    near(zoomed.zoom, 2, "the zoom level");
    near(after.sourceX + (0.5 + offsetX) * after.sourceSize, sourcePointX, "the source point under the cursor");
    near(after.sourceY + (0.5 + offsetY) * after.sourceSize, sourcePointY, "the source point under the cursor");

    const transform = avatarCropImageTransform(1600, 900, 280, start);
    const scale = 280 / before.sourceSize;
    near(transform.width, 1600 * scale, "the preview width");
    near(transform.height, 900 * scale, "the preview height");
    near(transform.translateX, -before.sourceX * scale, "the preview origin");
    near(transform.translateY, -before.sourceY * scale, "the preview origin");

    insideCrop(
      avatarCropSourceRect(800, 1200, clampAvatarCrop({ centerX: 0.2, centerY: 0.9, zoom: 1 }, 800, 1200)),
      800,
      1200,
    );
    return { zoomed, transform };
  });

  await step("4. contracts and IPC accept circle, square, null and undefined only", () => {
    assert.deepEqual([...AVATAR_FRAMES], ["circle", "square"]);
    assert.equal(isAvatarFrame("circle"), true);
    assert.equal(isAvatarFrame("square"), true);
    assert.equal(isAvatarFrame("hexagon"), false);
    assert.equal(isAvatarFrame(undefined), false);
    assert.equal(isAvatarFrame(3), false);

    const summary: AgentSummary = { ...current(), avatarFrame: "square" };
    assert.equal(isAgentSummary(summary), true);
    assert.equal(isClientAgentSummary(summary), true);
    assert.equal(isAgentSummary({ ...summary, avatarFrame: "circle" }), true);
    assert.equal(isAgentSummary({ ...summary, avatarFrame: "hexagon" }), false);
    assert.equal(isAgentSummary({ ...summary, avatarFrame: 2 }), false);

    assert.equal(parseUpdateAgent({ agentId: agent.id, avatarFrame: "square" }).avatarFrame, "square");
    assert.equal(parseUpdateAgent({ agentId: agent.id, avatarFrame: "circle" }).avatarFrame, "circle");
    assert.equal(parseUpdateAgent({ agentId: agent.id, avatarFrame: null }).avatarFrame, null);
    assert.equal("avatarFrame" in parseUpdateAgent({ agentId: agent.id }), false);
    assert.throws(() => parseUpdateAgent({ agentId: agent.id, avatarFrame: "hexagon" }));
    assert.throws(() => parseUpdateAgent({ agentId: agent.id, avatarFrame: 2 }));
    return { summary };
  });

  await step("5. the store persists, reloads, duplicates, resets and rolls back the frame", async () => {
    const squared = await runCauseEffect(store.updateAgent({ agentId: agent.id, avatarFrame: "square" }));
    assert.equal(squared.avatarFrame, "square");
    assert.equal(
      required(
        database.listAgents().find((item) => item.id === agent.id),
        "the persisted agent",
      ).avatarFrame,
      "square",
    );

    const reopened = new AgentStore(userData, home, new OpenBotDatabase(userData));
    await runCauseEffect(reopened.initialize());
    assert.equal(
      required(
        reopened.list().find((item) => item.id === agent.id),
        "the reloaded agent",
      ).avatarFrame,
      "square",
    );

    const copy = await runCauseEffect(store.duplicateAgent(agent.id));
    assert.equal(copy.avatarFrame, "square");

    const circled = await runCauseEffect(store.updateAgent({ agentId: agent.id, avatarFrame: "circle" }));
    assert.equal("avatarFrame" in circled, false);
    assert.equal("avatarFrame" in current(), false);
    const reloadedCircle = new AgentStore(userData, home, new OpenBotDatabase(userData));
    await runCauseEffect(reloadedCircle.initialize());
    assert.equal(
      "avatarFrame" in
        required(
          reloadedCircle.list().find((item) => item.id === agent.id),
          "the reloaded agent",
        ),
      false,
    );

    await runCauseEffect(store.updateAgent({ agentId: agent.id, avatarFrame: "square" }));
    const original = database.replaceAgents.bind(database);
    Object.assign(database, {
      replaceAgents: () => {
        throw new Error("simulated persist failure");
      },
    });
    try {
      await assert.rejects(() => runCauseEffect(store.updateAgent({ agentId: agent.id, avatarFrame: "circle" })));
    } finally {
      Object.assign(database, { replaceAgents: original });
    }
    assert.equal(current().avatarFrame, "square");
    assert.equal(
      required(
        database.listAgents().find((item) => item.id === agent.id),
        "the stored agent",
      ).avatarFrame,
      "square",
    );

    const stored = required(
      database.listAgents().find((item) => item.id === agent.id),
      "the stored agent",
    );
    database.replaceAgents(
      `agents:test-frame:${crypto.randomUUID()}`,
      [
        withStoredField({ ...stored }, "avatarFrame", "hexagon"),
        withStoredField({ ...stored, id: copy.id }, "avatarFrame", "circle"),
      ],
      "agent.updated",
    );
    const repaired = new AgentStore(userData, home, new OpenBotDatabase(userData));
    await runCauseEffect(repaired.initialize());
    assert.equal(repaired.list().length, 2);
    for (const item of repaired.list()) assert.equal("avatarFrame" in item, false);
    return { copy };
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
