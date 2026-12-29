import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import patchedFs from "node:fs/promises";
import { dirname, join } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { fsPromisesWithoutAsarArchives } from "../src/backend/fs-without-asar-archives";
import { CentralAuthManager } from "../src/main/central-auth-manager";
import { InstanceTransferService } from "../src/main/instance-transfer-service";
import { LocalSkillLibrary } from "../src/main/local-skill-library";
import { SkillMarketplaceService } from "../src/main/skill-marketplace-service";
import { agentSummary } from "./channel-service-e2e-support";
import { emptyInstanceTransferService, emptyTransferAgents, transferSettings } from "./instance-transfer-e2e-fixture";

const { lstat, mkdir, readFile, writeFile } = fsPromisesWithoutAsarArchives;
const [root = "", packedAppPath = "", reportPath = ""] = process.argv.slice(2);
assert.ok(root && packedAppPath && reportPath);

const report: { checks: { name: string; passed: boolean }[]; passed: boolean; error?: string } = {
  checks: [],
  passed: false,
};

function pass(name: string, condition: boolean) {
  report.checks.push({ name, passed: condition });
}

const PACKED_APP = "Editor.app/Contents/Resources/app.asar";
const packedApp = await readFile(packedAppPath);
const files = new Map<string, Buffer>([
  ["note.txt", Buffer.from("A plain note.")],
  [PACKED_APP, packedApp],
  ["large.asar", Buffer.concat([packedApp, randomBytes(3 * 1024 * 1024)])],
  ["not-an-archive.asar", Buffer.from("Only the name ends in .asar.")],
  ["folder.asar/inside.txt", Buffer.from("A real folder with an .asar name.")],
]);

function transferIn(name: string) {
  const home = join(root, name);
  return { shared: join(home, "shared"), service: emptyInstanceTransferService(join(home, "uploads")) };
}

const sameFile = (folder: string, name: string, bytes: Uint8Array) =>
  readFile(join(folder, name)).then(
    (saved) => saved.equals(bytes),
    () => false,
  );

async function writeFiles(folder: string, contents: ReadonlyMap<string, Buffer>) {
  for (const [name, bytes] of contents) {
    await mkdir(dirname(join(folder, name)), { recursive: true });
    await writeFile(join(folder, name), bytes);
  }
}

const isMissing = (path: string) =>
  lstat(path).then(
    () => false,
    (error) => error.code === "ENOENT",
  );

async function importInto(name: string, zip: string, prepare?: (shared: string) => Promise<void>) {
  const { shared, service } = transferIn(name);
  await mkdir(shared, { recursive: true });
  await prepare?.(shared);
  const preview = await runCauseEffect(service.stage(zip));
  const result = await runCauseEffect(
    service.apply({ token: preview.token, keys: [], includeSettings: false, includeServerPreferences: false }),
  );
  return { shared, warnings: result.warnings };
}

async function checkAgent() {
  const home = join(root, "agent");
  const packedAgent = (id: string, name: string) =>
    agentSummary({ id, name, model: "gpt-5", workspacePath: join(home, id) });
  const source = packedAgent("agent-source", "Editor");
  const agents = [source];
  const agentFiles = new Map<string, Buffer>([
    [PACKED_APP, packedApp],
    [".agents/skills/packer/SKILL.md", Buffer.from("---\nname: packer\ndescription: Packs an app.\n---\nPack it.\n")],
    [".agents/skills/packer/tool/app.asar", packedApp],
  ]);
  await writeFiles(source.workspacePath, agentFiles);

  const library = new LocalSkillLibrary(join(home, "local-skills"), () => agents);
  const auth = new CentralAuthManager({
    apiUrl: "https://example.invalid",
    storagePath: join(home, "auth.json"),
    canPersist: () => false,
    encrypt: (value) => Buffer.from(value),
    decrypt: (value) => value.toString("utf8"),
  });
  const skills = new SkillMarketplaceService(
    auth,
    () => agents,
    () => Effect.void,
    library,
  );
  const transfer = new InstanceTransferService({
    agents: {
      ...emptyTransferAgents(agents),
      restoreMemorySelection: () => undefined,
      listModels: () => [{ provider: "codex", id: "gpt-5" }],
      modelListPending: () => false,
      createAgentProfile: (input) =>
        Effect.promise(async () => {
          const created = packedAgent(`agent-imported-${agents.length}`, input.name);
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
      deleteAgent: () => Effect.void,
      memoryLimit: () => 0,
      initializeMemorySelection: () => undefined,
    },
    skills: {
      library: () => library,
      installLocal: (input) => skills.installLocal(input),
      restoreCatalogSkill: (input) => skills.restoreCatalogSkill(input),
    },
    channelActor: () => ({ id: "local", name: "You" }),
    settings: transferSettings({ providersOff: () => [] }),
    sharedRoot: join(home, "shared"),
    userDataPath: home,
    uploadDirectory: join(home, "uploads"),
    appVersion: "e2e",
    timezone: () => "UTC",
  });

  const zip = join(home, "agent.zip");
  await runCauseEffect(transfer.exportTo(zip, { agentIds: [source.id], includeFiles: true, includeSettings: false }));
  const preview = await runCauseEffect(transfer.stage(zip));
  const result = await runCauseEffect(
    transfer.apply({ token: preview.token, keys: preview.agents.map(({ key }) => key), includeSettings: false }),
  );
  const copy = agents.find((agent) => agent.id === result.agents[0]?.id);
  pass("the import creates an agent that has .asar files", copy !== undefined && result.skipped.length === 0);
  if (!copy) return;
  for (const [name, bytes] of agentFiles)
    pass(`the imported agent has ${name}`, await sameFile(copy.workspacePath, name, bytes));
  pass("the agent import has no warnings", result.warnings.length === 0);
  const installed = await runCauseEffect(skills.listInstalled(copy.id));
  pass("the imported skill is not changed", installed.length === 1 && installed[0]?.state === "installed");
}

async function checkTransfer() {
  pass("Electron reads the packed app as a folder", (await patchedFs.lstat(packedAppPath)).isDirectory());

  const source = transferIn("source");
  await writeFiles(source.shared, files);
  const zip = join(root, "export.zip");
  const exported = await Effect.runPromise(
    source.service
      .exportTo(zip, { agentIds: [], includeFiles: true, includeSettings: false, includeServerPreferences: true })
      .pipe(Effect.result),
  );
  pass("the export with .asar files finishes", exported._tag === "Success");
  if (exported._tag === "Failure") throw exported.failure.cause;

  const copied = await importInto("target", zip);
  for (const [name, bytes] of files) pass(`the import writes ${name}`, await sameFile(copied.shared, name, bytes));
  pass("the import has no warnings", copied.warnings.length === 0);

  const existing = Buffer.from("The file that was here before.");
  const kept = await importInto("kept", zip, (shared) => writeFile(join(shared, "large.asar"), existing));
  pass("the import keeps an .asar file that is already here", await sameFile(kept.shared, "large.asar", existing));
  pass(
    "the import reports only the kept file",
    kept.warnings.length === 1 && kept.warnings[0] === sourceText("error.import.transferSharedKept", { count: 1 }),
  );

  await checkAgent();

  const damaged = await readFile(zip);
  const at = damaged.indexOf(files.get("large.asar")?.subarray(-1024) ?? "");
  assert.ok(at > 0);
  damaged[at] = (damaged[at] ?? 0) ^ 0xff;
  const damagedZip = join(root, "damaged.zip");
  await writeFile(damagedZip, damaged);
  const partial = await importInto("damaged", damagedZip);
  pass("a damaged .asar file is not left behind", await isMissing(join(partial.shared, "large.asar")));
  pass("the files beside a damaged file arrive", await sameFile(partial.shared, PACKED_APP, packedApp));
}

try {
  await checkTransfer();
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
}
report.passed = !report.error && report.checks.every((check) => check.passed);
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
process.exit(report.passed ? 0 : 1);
