import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type AgentSummary,
  FIXED_AGENT_SKILL_LIMIT,
  type MarketplaceAgentDetail,
  type MarketplaceSkillDetail,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Schema } from "effect";
import { unzipSync, zipSync } from "fflate";
import { AgentMarketplaceService } from "../src/main/agent-marketplace-service";
import { CentralAuthOperationError } from "../src/main/central-auth-effects";
import { CentralAuthManager } from "../src/main/central-auth-manager";
import { INSTANCE_TRANSFER_MANIFEST } from "../src/main/instance-transfer-manifest";
import { type InstanceTransferOptions, InstanceTransferService } from "../src/main/instance-transfer-service";
import { LocalSkillLibrary } from "../src/main/local-skill-library";
import { SkillMarketplaceService } from "../src/main/skill-marketplace-service";
import { expandedTooLargeText, MAX_BYTES, MAX_FILES, tooManyFilesText } from "../src/main/skill-package";
import { agentSummary } from "./channel-service-e2e-support";
import { emptyTransferAgents, transferSettings } from "./instance-transfer-e2e-fixture";

const run = Effect.runPromise;
const root = await mkdtemp(join(tmpdir(), "openbot-transfer-pack-"));
const reportPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  ".openbot-build",
  "transfer-skill-pack-e2e.json",
);
interface LinkedSkill {
  skillId: string;
  version: number;
  state: string;
}
interface Report {
  status: "running" | "pass" | "fail";
  summarySkillCount?: number | undefined;
  exportWarnings?: string[];
  importWarnings?: string[];
  sourceLock?: Array<{ slug: string; folders: number }>;
  importedLock?: Array<{ slug: string; folders: number }>;
  skillLimit?: { olderVersionReads: number; imported: number; refused: string; installedAfterRaise: number };
  skillFiles?: { source: number; imported: number };
  linkedSkills?: { source: LinkedSkill[]; imported: LinkedSkill[]; updated: LinkedSkill[] };
  largeSkills?: { skipped: string[]; warnings: string[]; imported: Record<string, number> };
  reason?: string;
}
const report: Report = { status: "running" };

const text = (value: string) => new TextEncoder().encode(value);
const skillMarkdown = (name: string) => text(`---\nname: ${name}\ndescription: Test ${name}.\n---\nUse ${name}.\n`);
const FileAgents = Schema.Struct({
  agents: Schema.Array(
    Schema.Struct({ skills: Schema.Array(Schema.String), moreSkills: Schema.optionalKey(Schema.Array(Schema.String)) }),
  ),
});
const loweredLimit = FIXED_AGENT_SKILL_LIMIT;
const raisedLimit = 64;
const fullAgentSkills = Array.from({ length: loweredLimit + 8 }, (_, index) => `own-skill-${index + 1}`);
const children = Array.from({ length: INPUT_LIMITS.agentSkills + 8 }, (_, index) => `kit-skill-${index + 1}`);
const packFiles: Record<string, Uint8Array> = {
  "SKILL.md": skillMarkdown("kit"),
  LICENSE: text("Test license.\n"),
  ...Object.fromEntries(children.map((child) => [`skills/${child}/SKILL.md`, skillMarkdown(child)])),
};
const bundle = zipSync(packFiles);
const detail: MarketplaceSkillDetail = {
  id: "kit-pack",
  versionId: "kit-pack-version-1",
  slug: "kit",
  name: "kit",
  description: "Test kit.",
  category: "coding",
  creatorName: "Test Author",
  creatorAvatarUrl: null,
  version: 1,
  installs: 0,
  featured: false,
  iconUrl: null,
  updatedAt: "2026-10-30T00:00:00.000Z",
  instructions: "Use kit.",
  files: Object.keys(packFiles),
  bundleSha256: createHash("sha256").update(bundle).digest("hex"),
};

function catalogSkill(slug: string, version: number): { detail: MarketplaceSkillDetail; bundle: Uint8Array } {
  const content = zipSync({ "SKILL.md": skillMarkdown(slug), "notes.md": text(`Version ${version}.\n`) });
  return {
    detail: {
      ...detail,
      id: `catalog-${slug}`,
      versionId: `catalog-${slug}-version-${version}`,
      slug,
      name: slug,
      version,
      files: ["SKILL.md", "notes.md"],
      bundleSha256: createHash("sha256").update(content).digest("hex"),
    },
    bundle: content,
  };
}

const catalog = [catalogSkill("style", 1), catalogSkill("tone", 1), catalogSkill("style", 2), catalogSkill("tone", 2)];
const listing: MarketplaceAgentDetail = {
  id: "linked-listing",
  versionId: "linked-listing-version-2",
  name: "Linked",
  title: "",
  description: "",
  creatorName: "Test Author",
  version: 2,
  installs: 0,
  featured: false,
  avatarSeed: "linked",
  avatarHue: null,
  avatarUrl: null,
  skillCount: 2,
  routineCount: 0,
  activeRoutineCount: 0,
  updatedAt: "2026-10-30T00:00:00.000Z",
  skills: catalog.slice(2).map((skill) => ({
    skillId: skill.detail.id,
    versionId: skill.detail.versionId,
    slug: skill.detail.slug,
    name: skill.detail.name,
    version: skill.detail.version,
  })),
  routines: [],
};

class CatalogAuth extends CentralAuthManager {
  override requestAuthorized<T>(
    path: string,
    init: RequestInit,
    decode: (value: unknown) => T,
  ): Effect.Effect<T, CentralAuthOperationError> {
    if (init.method === "GET" && path === `/v1/skills/${detail.id}`) return Effect.succeed(decode(detail));
    if (init.method === "POST" && path.endsWith("/install")) return Effect.succeed(decode({ installed: true }));
    if (path === `/v1/marketplace/agents/${listing.id}/listing`) return Effect.succeed(decode(listing));
    const version = catalog.find(
      (skill) => path === `/v1/skills/${skill.detail.id}/versions/${skill.detail.versionId}`,
    );
    if (version) return Effect.succeed(decode(version.detail));
    const newest = catalog.findLast((skill) => path === `/v1/skills/${skill.detail.id}`);
    if (newest) return Effect.succeed(decode(newest.detail));
    return Effect.fail(new CentralAuthOperationError({ cause: "unexpected request" }));
  }

  override readonly downloadAuthorized = (path: string): Effect.Effect<Uint8Array, CentralAuthOperationError> => {
    if (path === `/v1/skills/${detail.id}/content`) return Effect.succeed(bundle);
    const version = catalog.find(
      (skill) => path === `/v1/skills/${skill.detail.id}/versions/${skill.detail.versionId}/content`,
    );
    return version
      ? Effect.succeed(version.bundle)
      : Effect.fail(new CentralAuthOperationError({ cause: "unexpected download" }));
  };
}

const packAgent = (id: string, name: string): AgentSummary =>
  agentSummary({ id, name, model: "gpt-5", workspacePath: join(root, "agents", id) });

async function skillTree(workspace: string): Promise<Record<string, string>> {
  const tree: Record<string, string> = {};
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else tree[relative(workspace, path)] = await readFile(path, "utf8");
    }
  };
  await visit(join(workspace, ".agents/skills"));
  return tree;
}

const decodeLock = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      skills: Schema.Record(
        Schema.String,
        Schema.Struct({ slug: Schema.String, folders: Schema.optionalKey(Schema.Array(Schema.String)) }),
      ),
    }),
  ),
);

async function lockedFolders(workspace: string): Promise<Array<{ slug: string; folders: number }>> {
  const lock = decodeLock(await readFile(join(workspace, ".openbot", "skills-lock.json"), "utf8"));
  return Object.values(lock.skills)
    .map((entry) => ({ slug: entry.slug, folders: entry.folders?.length ?? 0 }))
    .sort((left, right) => left.slug.localeCompare(right.slug));
}

try {
  const source = packAgent("agent-source", "Source");
  const agents: AgentSummary[] = [source];
  await mkdir(source.workspacePath, { recursive: true });
  const library = new LocalSkillLibrary(join(root, "local-skills"), () => agents);
  const auth = new CatalogAuth({
    apiUrl: "https://example.invalid",
    storagePath: join(root, "auth.json"),
    canPersist: () => false,
    encrypt: (value) => Buffer.from(value),
    decrypt: (value) => value.toString("utf8"),
  });
  let skillLimit = raisedLimit;
  const skills = new SkillMarketplaceService(
    auth,
    () => agents,
    () => Effect.void,
    library,
    undefined,
    () => skillLimit,
  );
  await run(skills.install({ agentId: source.id, skillId: detail.id }));
  await mkdir(join(source.workspacePath, ".agents/skills/notes"), { recursive: true });
  await writeFile(join(source.workspacePath, ".agents/skills/notes/SKILL.md"), skillMarkdown("notes"));

  const transferAgents: InstanceTransferOptions["agents"] = {
    ...emptyTransferAgents(agents),
    restoreMemorySelection: () => undefined,
    listModels: () => [{ provider: "codex", id: "gpt-5" }],
    modelListPending: () => false,
    createAgentProfile: (input) =>
      Effect.promise(async () => {
        const created = packAgent(`agent-imported-${agents.length}`, input.name);
        await mkdir(created.workspacePath, { recursive: true });
        agents.push(created);
        return created;
      }),
    updateAgent: (input) =>
      Effect.sync(() => {
        const agent = agents.find((item) => item.id === input.agentId);
        assert.ok(agent);
        return agent;
      }),
    setMarketplaceSource: (agentId, source) => {
      const agent = agents.find((item) => item.id === agentId);
      assert.ok(agent);
      agent.marketplaceSource = source;
      return agent;
    },
    memoryLimit: () => 0,
    initializeMemorySelection: () => undefined,
  };
  const transfer = new InstanceTransferService({
    agents: transferAgents,
    skills: {
      library: () => library,
      installLocal: (input) => skills.installLocal(input),
      restoreCatalogSkill: (input) => skills.restoreCatalogSkill(input),
    },
    channelActor: () => ({ id: "local", name: "You" }),
    settings: transferSettings({ providersOff: () => [] }),
    sharedRoot: join(root, "shared"),
    userDataPath: root,
    uploadDirectory: join(root, "uploads"),
    appVersion: "e2e",
    timezone: () => "UTC",
  });

  const summary = await run(transfer.summary());
  report.summarySkillCount = summary.agents[0]?.skillCount;
  assert.equal(report.summarySkillCount, 2, "The pack counts as one skill.");

  const file = join(root, "transfer.zip");
  const exported = await run(
    transfer.exportTo(file, { agentIds: [source.id], includeFiles: false, includeSettings: false }),
  );
  report.exportWarnings = exported.warnings;
  assert.deepEqual(exported.warnings, [], "The export keeps every skill.");

  const preview = await run(transfer.stage(file));
  const imported = await run(
    transfer.apply({ token: preview.token, keys: preview.agents.map((agent) => agent.key), includeSettings: false }),
  );
  report.importWarnings = imported.warnings;
  const copy = agents.find((agent) => agent.id === imported.agents[0]?.id);
  assert.ok(copy, "The import creates the agent.");

  report.sourceLock = await lockedFolders(source.workspacePath);
  report.importedLock = await lockedFolders(copy.workspacePath);
  assert.deepEqual(report.importedLock, [
    { slug: "kit", folders: children.length },
    { slug: "notes", folders: 0 },
  ]);
  const sourceTree = await skillTree(source.workspacePath);
  const importedTree = await skillTree(copy.workspacePath);
  report.skillFiles = { source: Object.keys(sourceTree).length, imported: Object.keys(importedTree).length };
  assert.deepEqual(importedTree, sourceTree, "The imported agent has the same skill folders and files.");

  const full = packAgent("agent-full", "Full");
  agents.push(full);
  for (const slug of fullAgentSkills) {
    await mkdir(join(full.workspacePath, ".agents/skills", slug), { recursive: true });
    await writeFile(join(full.workspacePath, ".agents/skills", slug, "SKILL.md"), skillMarkdown(slug));
  }
  const fullFile = join(root, "full.zip");
  const fullExport = await run(
    transfer.exportTo(fullFile, { agentIds: [full.id], includeFiles: false, includeSettings: false }),
  );
  assert.deepEqual(
    fullExport.warnings,
    [sourceText("error.import.transferOlderSkillLimit", { limit: FIXED_AGENT_SKILL_LIMIT })],
    "The export says what an older version imports.",
  );
  const manifestBytes = unzipSync(await readFile(fullFile))[INSTANCE_TRANSFER_MANIFEST];
  assert.ok(manifestBytes, "The export has a manifest.");
  const fileAgent = Schema.decodeUnknownSync(FileAgents)(JSON.parse(new TextDecoder().decode(manifestBytes))).agents[0];
  assert.ok(fileAgent, "The export has the agent.");
  const olderSkills = fileAgent.skills.length;
  assert.equal(olderSkills, FIXED_AGENT_SKILL_LIMIT, "An older version reads a skill list that it accepts.");
  assert.equal(fileAgent.moreSkills?.length, fullAgentSkills.length - FIXED_AGENT_SKILL_LIMIT);
  skillLimit = loweredLimit;
  const fullPreview = await run(transfer.stage(fullFile));
  const fullImport = await run(
    transfer.apply({
      token: fullPreview.token,
      keys: fullPreview.agents.map(({ key }) => key),
      includeSettings: false,
    }),
  );
  const fullCopy = agents.find((agent) => agent.id === fullImport.agents[0]?.id);
  assert.ok(fullCopy, `The import creates the full agent: ${JSON.stringify(fullImport.skipped)}`);
  const keptSkills = (await lockedFolders(fullCopy.workspacePath)).length;
  assert.equal(keptSkills, fullAgentSkills.length, "An import keeps every skill, also past the limit.");
  const refused = await run(skills.install({ agentId: fullCopy.id, skillId: detail.id }).pipe(Effect.flip));
  const refusedText = refused.cause instanceof Error ? refused.cause.message : "";
  assert.equal(refusedText, sourceText("error.skill.tooManySkills", { limit: loweredLimit }));
  skillLimit = raisedLimit;
  await run(skills.install({ agentId: fullCopy.id, skillId: detail.id }));
  report.skillLimit = {
    olderVersionReads: olderSkills,
    imported: keptSkills,
    refused: refusedText,
    installedAfterRaise: (await lockedFolders(fullCopy.workspacePath)).length,
  };
  assert.equal(report.skillLimit.installedAfterRaise, keptSkills + 1, "A raised limit permits one more skill.");

  const linked = packAgent("agent-linked", "Linked");
  agents.push(linked);
  await mkdir(linked.workspacePath, { recursive: true });
  for (const { detail: skill } of catalog.slice(0, 2))
    await run(skills.installVersion({ agentId: linked.id, skillId: skill.id, versionId: skill.versionId }));
  for (const folder of [".agents/skills/tone", ".claude/skills/tone"])
    await writeFile(join(linked.workspacePath, folder, "notes.md"), "My own notes.\n");
  for (const folder of [".agents/skills/style-mine", ".claude/skills/style-mine"]) {
    await mkdir(join(linked.workspacePath, folder), { recursive: true });
    await writeFile(join(linked.workspacePath, folder, "SKILL.md"), skillMarkdown("style"));
  }
  const toneScript = ".agents/skills/tone/notes.md";
  const ownScript = ".agents/skills/style-mine/SKILL.md";
  for (const path of [toneScript, ownScript]) await chmod(join(linked.workspacePath, path), 0o755);
  linked.marketplaceSource = {
    listingId: listing.id,
    versionId: "linked-listing-version-1",
    version: 1,
    skillIds: catalog.slice(0, 2).map((skill) => skill.detail.id),
    routineIds: [],
  };
  const linkedFile = join(root, "linked.zip");
  await run(transfer.exportTo(linkedFile, { agentIds: [linked.id], includeFiles: false, includeSettings: false }));
  const linkedPreview = await run(transfer.stage(linkedFile));
  const linkedImport = await run(
    transfer.apply({
      token: linkedPreview.token,
      keys: linkedPreview.agents.map(({ key }) => key),
      includeSettings: false,
    }),
  );
  const moved = agents.find((agent) => agent.id === linkedImport.agents[0]?.id);
  assert.ok(moved, `The import creates the catalog agent: ${JSON.stringify(linkedImport.skipped)}`);
  if (process.platform !== "win32") {
    for (const path of [toneScript, ownScript])
      assert.ok((await stat(join(moved.workspacePath, path))).mode & 0o100, `The import keeps ${path} executable.`);
    assert.equal(
      (await stat(join(moved.workspacePath, ".agents/skills/tone/SKILL.md"))).mode & 0o111,
      0,
      "The import adds no executable bit.",
    );
  }
  assert.deepEqual(linkedImport.warnings, [], "The import keeps every skill of the catalog agent.");
  const linkedSkills = async (agentId: string): Promise<LinkedSkill[]> =>
    (await run(skills.listInstalled(agentId))).map(({ skillId, installedVersion, state }) => ({
      skillId,
      version: installedVersion,
      state,
    }));
  const before = { source: await linkedSkills(linked.id), imported: await linkedSkills(moved.id) };
  assert.deepEqual(before.source, [
    { skillId: "catalog-style", version: 1, state: "update-available" },
    { skillId: "workspace:style-mine", version: 1, state: "installed" },
    { skillId: "catalog-tone", version: 1, state: "modified" },
  ]);
  assert.deepEqual(before.imported, before.source, "The catalog skills keep their identity and state.");
  const catalogAgents = new AgentMarketplaceService(
    auth,
    {
      ...transferAgents,
      createAgentProfile: () => Effect.die("An update creates no agent."),
      updateAgent: () => Effect.succeed(moved),
      setAvatar: () => Effect.succeed(moved),
      listRoutines: () => [],
      deleteRoutine: () => Effect.void,
      deleteAgent: () => Effect.die("An update deletes no agent."),
    },
    skills,
  );
  await run(
    catalogAgents.install({ listingId: listing.id, agentId: moved.id, timezone: "UTC", receiptId: "linked-update" }),
  );
  report.linkedSkills = { ...before, updated: await linkedSkills(moved.id) };
  assert.deepEqual(
    report.linkedSkills.updated,
    [
      { skillId: "catalog-style", version: 2, state: "installed" },
      { skillId: "workspace:style-mine", version: 1, state: "installed" },
      { skillId: "catalog-tone", version: 1, state: "modified" },
    ],
    "The update of a moved catalog agent replaces its skills and keeps a changed skill.",
  );
  assert.equal(moved.marketplaceSource?.version, 2);
  assert.equal(await readFile(join(moved.workspacePath, ".agents/skills/tone/notes.md"), "utf8"), "My own notes.\n");

  const large = packAgent("agent-large", "Large");
  agents.push(large);
  const numbered = (folder: string, count: number) =>
    Array.from({ length: count }, (_, index) => [`${folder}/${index}.txt`, text(`${index}`)] as const);
  const largeSkills: Record<string, ReadonlyArray<readonly [string, Uint8Array]>> = {
    corpus: numbered("cases", MAX_FILES),
    media: [["video.bin", new Uint8Array(MAX_BYTES)]],
    memo: [["reference.md", text("Memo.\n")]],
    tool: [...numbered("data", 3), ...numbered("__pycache__", MAX_FILES)],
  };
  for (const [slug, files] of Object.entries(largeSkills))
    for (const [name, bytes] of [["SKILL.md", skillMarkdown(slug)] as const, ...files]) {
      const path = join(large.workspacePath, ".agents/skills", slug, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
    }
  const largeFile = join(root, "large.zip");
  await run(transfer.exportTo(largeFile, { agentIds: [large.id], includeFiles: false, includeSettings: false }));
  const largePreview = await run(transfer.stage(largeFile));
  const largeImport = await run(
    transfer.apply({
      token: largePreview.token,
      keys: largePreview.agents.map(({ key }) => key),
      includeSettings: false,
    }),
  );
  const largeCopy = agents.find((agent) => agent.id === largeImport.agents[0]?.id);
  const largeCounts: Record<string, number> = {};
  if (largeCopy)
    for (const path of Object.keys(await skillTree(largeCopy.workspacePath))) {
      const slug = path.split(sep)[2] ?? "";
      largeCounts[slug] = (largeCounts[slug] ?? 0) + 1;
    }
  report.largeSkills = {
    skipped: largeImport.skipped.map(({ name, reason }) => `${name}: ${reason}`),
    warnings: largeImport.warnings,
    imported: largeCounts,
  };
  assert.deepEqual(report.largeSkills.skipped, [], "A skill over a limit does not stop its agent.");
  assert.deepEqual(
    largeImport.warnings,
    [
      { skill: "corpus", reason: tooManyFilesText() },
      { skill: "media", reason: expandedTooLargeText() },
    ].map((left) => sourceText("error.import.hermesSkillSkipped", { name: "Large", ...left })),
    "The import names each skill that it leaves out and its limit.",
  );
  assert.deepEqual(largeCounts, { memo: 2, tool: 4 }, "The import keeps the other skills.");
  report.status = "pass";
} catch (error) {
  report.status = "fail";
  report.reason = error instanceof assert.AssertionError ? error.message : "An operation failed.";
  process.exitCode = 1;
} finally {
  await rm(root, { recursive: true, force: true });
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
