import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { glowColors } from "@norbert_bodziony/bloub/glow/appearance";
import {
  AVATAR_COLOR_CHOICES,
  AVATAR_STYLES,
  type AvatarStyle,
  avatarHeadColor,
  GLOW_AVATAR_CHARACTERS,
  glowAvatarSeed,
  SUPPORTED_AVATAR_SILHOUETTES,
} from "@openbot/brand/bloub-avatar";
import { isAgentTemplateCardPng } from "@openbot/contracts/ipc";
import solidPlugin from "@solidjs/vite-plugin";
import { build } from "vite";
import { buildFontScript, runCardElectron } from "./card-electron";

const require = createRequire(import.meta.url);
const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outputDirectory = path.join(projectRoot, ".openbot-build/agent-template-card-e2e");
const ELECTRON_SILENCE_MS = 120_000;
const MIN_COLOR_PIXELS = 20_000;
const COLOR_TOLERANCE = 6;
const EXPRESSIONS = ["heureux", "curieux", "fier", "neutre", "excite"] as const;

interface CardRequest {
  agentId: string;
  style: AvatarStyle;
  shape: string;
  expression: string;
  hue: number | null;
  color: string | null;
  name: string;
  title: string;
  description: string;
}

interface CardItem {
  fileName: string;
  request: CardRequest;
  countColor?: string;
}

const base: CardRequest = {
  agentId: "agent-card-e2e",
  style: "flat",
  shape: "nuage",
  expression: "heureux",
  hue: null,
  color: null,
  name: "Research Agent",
  title: "Finds answers and organizes ideas",
  description: "",
};

for (const character of GLOW_AVATAR_CHARACTERS) {
  assert.equal(
    avatarHeadColor(glowAvatarSeed("agent-card-e2e", character, "neutre"), null),
    glowColors(character).ink,
    `The automatic color of ${character} must match its picture.`,
  );
}

const items: CardItem[] = [];
for (const [shapeIndex, shape] of SUPPORTED_AVATAR_SILHOUETTES.entries()) {
  for (const style of AVATAR_STYLES) {
    const choice = AVATAR_COLOR_CHOICES[(shapeIndex + (style === "flat" ? 3 : 0)) % AVATAR_COLOR_CHOICES.length];
    assert(choice, "The color choices are empty.");
    items.push({
      fileName: `${style}-${shape}.png`,
      ...(style === "flat" && choice.color ? { countColor: choice.color } : {}),
      request: {
        ...base,
        style,
        shape,
        expression: EXPRESSIONS[shapeIndex % EXPRESSIONS.length] ?? "heureux",
        hue: choice.hue,
        color: choice.color,
      },
    });
  }
}
for (const style of AVATAR_STYLES) {
  items.push(
    {
      fileName: `private-input-${style}.png`,
      request: {
        ...base,
        style,
        title: "",
        description: "Private instructions: call the customer at home and use the saved password.",
      },
    },
    {
      fileName: `public-input-${style}.png`,
      request: { ...base, style, title: "", description: "" },
    },
    { fileName: `titled-${style}.png`, request: { ...base, style } },
  );
}

const workspace = await mkdtemp(path.join(tmpdir(), "openbot-agent-card-"));
try {
  await mkdir(outputDirectory, { recursive: true });
  const bundle = await bundlePage(workspace);
  const controlPath = path.join(workspace, "control.json");
  await writeFile(
    controlPath,
    JSON.stringify({
      items,
      outputDirectory,
      bundle,
      tolerance: COLOR_TOLERANCE,
      fontScript: await buildFontScript(),
    }),
  );
  await runCardElectron(
    require("electron"),
    [
      ...(process.platform === "linux" ? ["--no-sandbox"] : []),
      path.join(projectRoot, "scripts/agent-template-card-electron.mjs"),
      controlPath,
    ],
    { silenceMs: ELECTRON_SILENCE_MS },
  );

  const counts: Record<string, number> = JSON.parse(await readFile(path.join(outputDirectory, "counts.json"), "utf8"));
  const report: Array<{ fileName: string; bytes: number; sha256: string; matchingColorPixels: number | null }> = [];
  const files = new Map<string, Buffer>();
  for (const item of items) {
    const png = await readFile(path.join(outputDirectory, item.fileName));
    files.set(item.fileName, png);
    assert(isAgentTemplateCardPng(new Uint8Array(png)), `${item.fileName} is not a valid share card PNG.`);
    const matching = counts[item.fileName] ?? null;
    if (item.countColor) {
      assert(
        matching !== null && matching >= MIN_COLOR_PIXELS,
        `${item.fileName} has ${matching} pixels of ${item.countColor}; the flat body must use the agent color.`,
      );
    }
    report.push({
      fileName: item.fileName,
      bytes: png.byteLength,
      sha256: createHash("sha256").update(png).digest("hex"),
      matchingColorPixels: matching,
    });
  }

  for (const shape of SUPPORTED_AVATAR_SILHOUETTES) {
    assert.notEqual(
      files.get(`flat-${shape}.png`)?.toString("base64"),
      files.get(`plush-${shape}.png`)?.toString("base64"),
      `The flat and plush cards of ${shape} must differ.`,
    );
    assert.notEqual(
      files.get(`glow-${shape}.png`)?.toString("base64"),
      files.get(`plush-${shape}.png`)?.toString("base64"),
      `The glow and plush cards of ${shape} must differ.`,
    );
  }
  for (const style of AVATAR_STYLES) {
    assert.deepEqual(
      files.get(`private-input-${style}.png`),
      files.get(`public-input-${style}.png`),
      `The ${style} card must not show the instructions.`,
    );
    assert.notDeepEqual(
      files.get(`titled-${style}.png`),
      files.get(`public-input-${style}.png`),
      `The ${style} card must show the title.`,
    );
  }

  await writeFile(
    path.join(outputDirectory, "report.json"),
    `${JSON.stringify({ status: "passed", cards: report }, null, 2)}\n`,
  );
  process.stdout.write(`${JSON.stringify({ status: "passed", cards: report.length, directory: outputDirectory })}\n`);
} finally {
  await rm(workspace, { recursive: true, force: true });
}

async function bundlePage(directory: string): Promise<string> {
  await build({
    configFile: false,
    root: projectRoot,
    logLevel: "warn",
    plugins: [solidPlugin({ performanceTracks: false })],
    resolve: { dedupe: ["solid-js", "@solidjs/web"] },
    define: { "import.meta.url": JSON.stringify("about:blank") },
    build: {
      outDir: directory,
      emptyOutDir: false,
      minify: false,
      assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      lib: {
        entry: path.join(projectRoot, "src/renderer/stories/agent-template-card-e2e-page.ts"),
        formats: ["iife"],
        name: "OpenBotAgentTemplateCardPage",
        fileName: () => "page.js",
      },
    },
  });
  return await readFile(path.join(directory, "page.js"), "utf8");
}
