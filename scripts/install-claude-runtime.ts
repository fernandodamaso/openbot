import { execFileSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createOpenBotLogger } from "@openbot/logging";
import { z } from "zod";
import { type AgentRuntimeLock, loadAgentRuntimeLock } from "./agent-runtime-lock";
import { rejectNonRegularFiles, sha256 } from "./remote-desktop-runtime-release";
import {
  bundledRuntimeTarget,
  download,
  installValidatedTree,
  isCurrentInstallation,
  plainArchiveEntries,
  RUNTIME_TARGETS,
  type RuntimeTarget,
  runtimePath,
  safeArchivePathParts,
} from "./runtime-install";

const logger = createOpenBotLogger("install-claude-runtime");

const packageManifestSchema = z.object({
  name: z.string(),
  version: z.string(),
});

const installedManifestSchema = z.object({
  layoutVersion: z.literal(1),
  version: z.string(),
  sdkVersion: z.string(),
  target: z.enum(RUNTIME_TARGETS),
  executable: z.string(),
});

async function installClaudeRuntime(target: RuntimeTarget): Promise<void> {
  const outputRoot = resolve("build/claude");
  const lock = await loadAgentRuntimeLock(process.cwd());
  const artifact = lock.claude.artifacts[target];
  const targetRoot = runtimePath(outputRoot, target);

  if (await isCurrentInstallation(() => verifyClaudeRuntime(targetRoot, target, lock))) {
    await writeMetadata(outputRoot, targetRoot, lock);
    logger.info(`Using verified bundled Claude Code ${lock.claude.version} for ${target}.`);
    return;
  }

  const url = `${lock.claude.registry}/${artifact.package}/-/${artifact.asset}`;
  const archiveBytes = await download(fetch, url, "Claude runtime");
  if (sha256(archiveBytes) !== artifact.assetSha256) {
    throw new Error(`The ${target} Claude runtime archive checksum is invalid.`);
  }

  const temporaryRoot = await mkdtemp(join(tmpdir(), "openbot-claude-install-"));
  try {
    const archive = join(temporaryRoot, artifact.asset);
    const extracted = join(temporaryRoot, "extracted");
    const staged = join(temporaryRoot, "runtime");
    await writeFile(archive, archiveBytes, { mode: 0o600 });
    validateClaudeArchive(archive, artifact.executable);
    await mkdir(extracted, { recursive: true });
    execFileSync("tar", ["-xzf", archive, "-C", extracted, "--no-same-owner"], { stdio: "inherit" });
    await rejectNonRegularFiles(extracted);
    await stageClaudeRuntime(join(extracted, "package"), staged, target, lock);
    await verifyClaudeRuntime(staged, target, lock);
    await installValidatedTree(staged, targetRoot);
    await verifyClaudeRuntime(targetRoot, target, lock);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }

  await writeMetadata(outputRoot, targetRoot, lock);
  logger.info(`Installed bundled Claude Code ${lock.claude.version} for ${target}.`);
}

export async function verifyClaudeRuntime(root: string, target: RuntimeTarget, lock: AgentRuntimeLock): Promise<void> {
  const artifact = lock.claude.artifacts[target];
  const manifest = installedManifestSchema.parse(JSON.parse(await readFile(join(root, "claude-package.json"), "utf8")));
  if (
    manifest.version !== lock.claude.version ||
    manifest.sdkVersion !== lock.claude.sdkVersion ||
    manifest.target !== target ||
    manifest.executable !== `bin/${artifact.executable}`
  ) {
    throw new Error("The bundled Claude package manifest does not match the runtime lock.");
  }
  const executable = join(root, "bin", artifact.executable);
  if (sha256(await readFile(executable)) !== artifact.binarySha256) {
    throw new Error("The bundled Claude executable checksum is invalid.");
  }
  if (sha256(await readFile(join(root, "LICENSE.md"))) !== lock.claude.licenseSha256) {
    throw new Error("The bundled Claude license checksum is invalid.");
  }
  const output = execFileSync(executable, ["--version"], {
    encoding: "utf8",
    windowsHide: true,
  }).trim();
  if (!new RegExp(`^${RegExp.escape(lock.claude.version)}(?:\\s|$)`, "u").test(output)) {
    throw new Error(`Unexpected bundled Claude version: ${output}`);
  }
}

function validateClaudeArchive(archive: string, executable: string): void {
  const names = plainArchiveEntries(archive, "Claude");
  for (const name of names) validateArchivePath(name);
  for (const required of [`package/${executable}`, "package/package.json", "package/LICENSE.md"]) {
    if (!names.includes(required)) throw new Error(`The Claude runtime archive is missing ${required}.`);
  }
}

async function stageClaudeRuntime(
  packageRoot: string,
  destination: string,
  target: RuntimeTarget,
  lock: AgentRuntimeLock,
): Promise<void> {
  const artifact = lock.claude.artifacts[target];
  const packageManifest = packageManifestSchema.parse(
    JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8")),
  );
  if (packageManifest.name !== artifact.package || packageManifest.version !== lock.claude.sdkVersion) {
    throw new Error("The Claude runtime npm package does not match the runtime lock.");
  }
  await mkdir(join(destination, "bin"), { recursive: true });
  await Promise.all([
    copyFile(join(packageRoot, artifact.executable), join(destination, "bin", artifact.executable)),
    copyFile(join(packageRoot, "LICENSE.md"), join(destination, "LICENSE.md")),
    writeFile(
      join(destination, "claude-package.json"),
      `${JSON.stringify(
        {
          layoutVersion: 1,
          version: lock.claude.version,
          sdkVersion: lock.claude.sdkVersion,
          target,
          executable: `bin/${artifact.executable}`,
        },
        null,
        2,
      )}\n`,
    ),
  ]);
  if (target !== "win32-x64") await chmod(join(destination, "bin", artifact.executable), 0o755);
}

function validateArchivePath(name: string): void {
  if (safeArchivePathParts(name, "Claude")[0] !== "package") throw new Error(`Unsafe Claude archive path: ${name}`);
}

async function writeMetadata(outputRoot: string, targetRoot: string, lock: AgentRuntimeLock): Promise<void> {
  const licenseRoot = join(outputRoot, "licenses");
  await mkdir(licenseRoot, { recursive: true });
  await Promise.all([
    copyFile(join(targetRoot, "LICENSE.md"), join(licenseRoot, "Claude-Code-LICENSE.md")),
    writeFile(
      join(outputRoot, "source-manifest.json"),
      `${JSON.stringify({ name: "claude-code", ...lock.claude }, null, 2)}\n`,
    ),
  ]);
}

if (import.meta.main) {
  await installClaudeRuntime(
    bundledRuntimeTarget(process.argv[2] ?? process.platform, process.argv[3] ?? process.arch, "Claude"),
  );
}
