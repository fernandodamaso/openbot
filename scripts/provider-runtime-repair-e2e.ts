import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { ProviderRuntimeSnapshot } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { ProviderRuntimeManager } from "../src/main/provider-runtime-manager";
import { fakeCodexRelease, nextRuntimeStatus, sha256 } from "./provider-fakes/managed-runtime";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-runtime-repair-e2e");
const WAIT_MS = 30_000;
const VERSION = "999.0.0";
const HOST = "codex-code-mode-host";
const root = await mkdtemp(join(tmpdir(), "openbot-provider-runtime-repair-"));

interface Step {
  phase: string;
  version: string | null;
  hostPresent: boolean;
  installFolderInode: number | null;
  archiveRequests: number;
  activations: number;
}

interface ClaudeStep {
  phase: string;
  version: string | null;
  executablePresent: boolean;
  archiveRequests: number;
}

interface SetupStep {
  phase: string;
  version: string | null;
  message: string | null;
}

interface Report {
  passed: boolean;
  installed?: Step;
  repaired?: Step;
  removedAgain?: Step;
  claudeInstalled?: ClaudeStep;
  claudeRepaired?: ClaudeStep;
  claudeRemovedAgain?: ClaudeStep;
  claudeDownloadedAgain?: ClaudeStep;
  opencodeWithLockedFolder?: SetupStep & { keptFolders: number };
  claudeSetupCrashed?: SetupStep;
  claudeSetupRetried?: SetupStep;
  error?: string;
}

const report: Report = { passed: false };

const { archive, license, pinned, lock: codexLock } = fakeCodexRelease(root, VERSION);
const CLAUDE_SDK_VERSION = "9.0.0";
const claudeArtifact = pinned.claude.artifacts["linux-x64"];
const claudeRoot = join(root, "claude-package", "package");
mkdirSync(claudeRoot, { recursive: true });
writeFileSync(
  join(claudeRoot, "package.json"),
  JSON.stringify({ name: claudeArtifact.package, version: CLAUDE_SDK_VERSION }),
);
const claudeProgram = Buffer.from(`#!/bin/sh\necho "${VERSION} (Claude Code)"\n`);
const claudeLicense = Buffer.from("Claude license (test copy)\n");
writeFileSync(join(claudeRoot, claudeArtifact.executable), claudeProgram);
await chmod(join(claudeRoot, claudeArtifact.executable), 0o755);
writeFileSync(join(claudeRoot, "LICENSE.md"), claudeLicense);
const claudeArchivePath = join(root, "claude.tgz");
execFileSync("tar", ["-czf", claudeArchivePath, "-C", dirname(claudeRoot), "package"]);
const claudeArchive = readFileSync(claudeArchivePath);
const opencodeArtifact = pinned.opencode.artifacts["linux-x64"];
const opencodeRoot = join(root, "opencode-package", "package");
const opencodeBin = join(opencodeRoot, "bin");
const opencodeProgram = Buffer.from(`#!/bin/sh\necho "${VERSION}"\n`);
mkdirSync(opencodeBin, { recursive: true });
writeFileSync(join(opencodeRoot, "package.json"), JSON.stringify({ name: opencodeArtifact.package, version: VERSION }));
writeFileSync(join(opencodeBin, opencodeArtifact.executable), opencodeProgram, { mode: 0o755 });
await chmod(opencodeBin, 0o555);
const opencodeArchivePath = join(root, "opencode.tgz");
execFileSync("tar", ["-czf", opencodeArchivePath, "-C", dirname(opencodeRoot), "package"]);
await chmod(opencodeBin, 0o755);
const opencodeArchive = readFileSync(opencodeArchivePath);
const opencodeLicense = Buffer.from("OpenCode license (test copy)\n");
const licensePackage = pinned.opencode.licensePackage;
const licenseRoot = join(root, "opencode-license", "package");
mkdirSync(licenseRoot, { recursive: true });
writeFileSync(join(licenseRoot, "package.json"), JSON.stringify(licensePackage));
writeFileSync(join(licenseRoot, "LICENSE"), opencodeLicense);
const licenseArchivePath = join(root, "opencode-license.tgz");
execFileSync("tar", ["-czf", licenseArchivePath, "-C", dirname(licenseRoot), "package"]);
const licenseArchive = readFileSync(licenseArchivePath);
const lock = {
  ...codexLock,
  opencode: {
    ...pinned.opencode,
    version: VERSION,
    licenseSha256: sha256(opencodeLicense),
    artifacts: {
      ...pinned.opencode.artifacts,
      "linux-x64": {
        ...opencodeArtifact,
        assetSha256: sha256(opencodeArchive),
        binarySha256: sha256(opencodeProgram),
        downloadBytes: opencodeArchive.length,
        installedBytes: 1_000_000,
      },
    },
  },
  claude: {
    ...pinned.claude,
    version: VERSION,
    sdkVersion: CLAUDE_SDK_VERSION,
    licenseSha256: sha256(claudeLicense),
    artifacts: {
      ...pinned.claude.artifacts,
      "linux-x64": {
        ...claudeArtifact,
        assetSha256: sha256(claudeArchive),
        binarySha256: sha256(claudeProgram),
        downloadBytes: claudeArchive.length,
        installedBytes: 1_000_000,
      },
    },
  },
};

let archiveRequests = 0;
let claudeArchiveRequests = 0;
let activations = 0;
let setupCrashes = false;
const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.endsWith("/LICENSE")) return new Response(license);
  if (url.includes(`/${licensePackage.name}/-/`)) return new Response(licenseArchive);
  if (url.includes(`/${opencodeArtifact.package}/-/`))
    return new Response(opencodeArchive, { headers: { "content-length": String(opencodeArchive.length) } });
  if (url.endsWith(".tgz")) {
    claudeArchiveRequests += 1;
    return new Response(claudeArchive, { headers: { "content-length": String(claudeArchive.length) } });
  }
  if (url.endsWith(".tar.gz")) {
    archiveRequests += 1;
    return new Response(archive, { headers: { "content-length": String(archive.length) } });
  }
  return new Response("not found", { status: 404 });
};

const manager = new ProviderRuntimeManager({
  root: join(root, "store"),
  downloadRoot: join(root, "downloads"),
  platform: "linux",
  architecture: "x64",
  lock,
  fetchImpl,
  availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
  updateRuntime: (_runtime, install) =>
    setupCrashes
      ? Effect.die(new Error("The setup step crashed."))
      : install().pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              activations += 1;
            }),
          ),
          Effect.asVoid,
        ),
});

function step(): Step {
  const codex = manager.getStatus().providers.codex;
  const executable = manager.executablePath("codex");
  const installFolder = executable ? dirname(dirname(executable)) : null;
  return {
    phase: codex.phase,
    version: codex.version,
    hostPresent: executable ? existsSync(join(dirname(executable), HOST)) : false,
    installFolderInode: installFolder && existsSync(installFolder) ? statSync(installFolder).ino : null,
    archiveRequests,
    activations,
  };
}

function claudeStep(): ClaudeStep {
  const claude = manager.getStatus().providers.claude;
  const executable = manager.executablePath("claude");
  return {
    phase: claude.phase,
    version: claude.version,
    executablePresent: executable ? existsSync(executable) : false,
    archiveRequests: claudeArchiveRequests,
  };
}

const opencodeStore = join(root, "store", "opencode");

function keptOpencodeFolders(): string[] {
  return existsSync(opencodeStore) ? readdirSync(opencodeStore).filter((name) => name.startsWith(".staging-")) : [];
}

async function setUp(provider: "opencode" | "claude"): Promise<SetupStep> {
  await runCauseEffect(manager.downloadAndWait(provider)).catch(() => undefined);
  const { phase, version, message } = manager.getStatus().providers[provider];
  return { phase, version, message };
}

function waitForRepair(provider: "codex" | "claude", requests: () => number): Promise<ProviderRuntimeSnapshot> {
  return nextRuntimeStatus(
    manager,
    `the ${provider} repair`,
    (snapshot) => snapshot.providers[provider].phase === "ready" && requests() >= 2,
    WAIT_MS,
  );
}

try {
  await runCauseEffect(manager.initialize());
  await runCauseEffect(manager.downloadAndWait("codex"));
  report.installed = step();
  const executable = manager.executablePath("codex");
  if (!executable) throw new Error("The managed Codex has no executable path.");

  await rm(join(dirname(executable), HOST));
  const repaired = waitForRepair("codex", () => archiveRequests);
  await runCauseEffect(manager.repairDamagedCopies());
  await repaired;
  report.repaired = step();

  await rm(join(dirname(executable), HOST));
  await runCauseEffect(manager.repairDamagedCopies());
  await runCauseEffect(manager.repairDamagedCopies());
  report.removedAgain = step();

  await runCauseEffect(manager.downloadAndWait("claude"));
  report.claudeInstalled = claudeStep();
  const claudeExecutable = manager.executablePath("claude");
  if (!claudeExecutable) throw new Error("The managed Claude has no executable path.");

  await rm(dirname(dirname(claudeExecutable)), { recursive: true });
  const claudeRepaired = waitForRepair("claude", () => claudeArchiveRequests);
  await runCauseEffect(manager.repairDamagedCopies());
  await claudeRepaired;
  report.claudeRepaired = claudeStep();

  await rm(claudeExecutable);
  await runCauseEffect(manager.repairDamagedCopies());
  await runCauseEffect(manager.repairDamagedCopies());
  report.claudeRemovedAgain = claudeStep();
  await runCauseEffect(manager.downloadAndWait("claude"));
  report.claudeDownloadedAgain = claudeStep();

  report.opencodeWithLockedFolder = { ...(await setUp("opencode")), keptFolders: keptOpencodeFolders().length };

  await rm(dirname(dirname(claudeExecutable)), { recursive: true });
  setupCrashes = true;
  report.claudeSetupCrashed = await setUp("claude");
  setupCrashes = false;
  report.claudeSetupRetried = await setUp("claude");

  report.passed =
    report.installed.phase === "ready" &&
    report.installed.hostPresent &&
    report.installed.archiveRequests === 1 &&
    report.repaired.phase === "ready" &&
    report.repaired.version === VERSION &&
    report.repaired.hostPresent &&
    report.repaired.archiveRequests === 2 &&
    report.repaired.activations === report.installed.activations + 1 &&
    report.repaired.installFolderInode === report.installed.installFolderInode &&
    report.removedAgain.phase === "ready" &&
    report.removedAgain.archiveRequests === 2 &&
    !report.removedAgain.hostPresent &&
    report.claudeInstalled.phase === "ready" &&
    report.claudeInstalled.executablePresent &&
    report.claudeInstalled.archiveRequests === 1 &&
    report.claudeRepaired.phase === "ready" &&
    report.claudeRepaired.version === VERSION &&
    report.claudeRepaired.executablePresent &&
    report.claudeRepaired.archiveRequests === 2 &&
    report.claudeRemovedAgain.phase === "not-downloaded" &&
    report.claudeRemovedAgain.version === null &&
    report.claudeRemovedAgain.archiveRequests === 2 &&
    !report.claudeRemovedAgain.executablePresent &&
    report.claudeDownloadedAgain.phase === "ready" &&
    report.claudeDownloadedAgain.version === VERSION &&
    report.claudeDownloadedAgain.executablePresent &&
    report.claudeDownloadedAgain.archiveRequests === 3 &&
    report.opencodeWithLockedFolder.phase === "ready" &&
    report.opencodeWithLockedFolder.version === VERSION &&
    report.opencodeWithLockedFolder.keptFolders === 1 &&
    report.claudeSetupCrashed.phase === "download-error" &&
    report.claudeSetupCrashed.message !== null &&
    report.claudeSetupRetried.phase === "ready" &&
    report.claudeSetupRetried.version === VERSION;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
} finally {
  await runCauseEffect(manager.stop()).catch(() => undefined);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  for (const folder of keptOpencodeFolders()) await chmod(join(opencodeStore, folder, "package", "bin"), 0o755);
  await rm(root, { recursive: true, force: true });
}

process.stdout.write(
  `provider-runtime-repair-e2e: ${report.passed ? "passed" : "failed"}, report in ${OUT}/report.json\n`,
);
if (!report.passed) process.exit(1);
