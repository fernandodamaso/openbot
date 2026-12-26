import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
  type RuntimeTarget,
  runtimePath,
  safeArchivePathParts,
} from "./runtime-install";

const logger = createOpenBotLogger("install-codex-runtime");

const packageManifestSchema = z.object({
  layoutVersion: z.literal(1),
  version: z.string(),
  target: z.enum([
    "aarch64-apple-darwin",
    "x86_64-apple-darwin",
    "x86_64-pc-windows-msvc",
    "x86_64-unknown-linux-musl",
    "aarch64-unknown-linux-musl",
  ]),
  variant: z.literal("codex"),
  entrypoint: z.string(),
  resourcesDir: z.literal("codex-resources"),
  pathDir: z.literal("codex-path"),
});

async function installCodexRuntime(target: RuntimeTarget): Promise<void> {
  const outputRoot = resolve("build/codex");
  const lock = await loadAgentRuntimeLock(process.cwd());
  const artifact = lock.codex.artifacts[target];
  const targetRoot = runtimePath(outputRoot, target);

  if (await isCurrentInstallation(() => verifyCodexRuntime(targetRoot, target, lock))) {
    await writeMetadata(outputRoot, lock);
    logger.info(`Using verified bundled Codex ${lock.codex.version} for ${target}.`);
    return;
  }

  const archiveBytes = await download(
    fetch,
    `${lock.codex.repository}/releases/download/${encodeURIComponent(lock.codex.tag)}/${artifact.asset}`,
    "Codex runtime",
  );
  if (sha256(archiveBytes) !== artifact.assetSha256) {
    throw new Error(`The ${target} Codex runtime archive checksum is invalid.`);
  }

  const temporaryRoot = await mkdtemp(join(tmpdir(), "openbot-codex-install-"));
  try {
    const archive = join(temporaryRoot, artifact.asset);
    const extracted = join(temporaryRoot, "extracted");
    await writeFile(archive, archiveBytes, { mode: 0o600 });
    validateCodexArchive(archive);
    await mkdir(extracted, { recursive: true });
    execFileSync("tar", ["-xzf", archive, "-C", extracted, "--no-same-owner"], { stdio: "inherit" });
    await rejectNonRegularFiles(extracted);
    await verifyCodexRuntime(extracted, target, lock);
    await installValidatedTree(extracted, targetRoot);
    await verifyCodexRuntime(targetRoot, target, lock);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }

  await writeMetadata(outputRoot, lock);
  logger.info(`Installed bundled Codex ${lock.codex.version} for ${target}.`);
}

const CODEX_MANIFEST_TARGETS = {
  "darwin-arm64": "aarch64-apple-darwin",
  "darwin-x64": "x86_64-apple-darwin",
  "linux-x64": "x86_64-unknown-linux-musl",
  "linux-arm64": "aarch64-unknown-linux-musl",
  "win32-x64": "x86_64-pc-windows-msvc",
} as const satisfies Record<RuntimeTarget, string>;

export async function verifyCodexRuntime(root: string, target: RuntimeTarget, lock: AgentRuntimeLock): Promise<void> {
  const artifact = lock.codex.artifacts[target];
  const manifest = packageManifestSchema.parse(JSON.parse(await readFile(join(root, "codex-package.json"), "utf8")));
  const expectedTarget = CODEX_MANIFEST_TARGETS[target];
  if (
    manifest.version !== lock.codex.version ||
    manifest.target !== expectedTarget ||
    manifest.entrypoint !== artifact.executable
  ) {
    throw new Error("The bundled Codex package manifest does not match the runtime lock.");
  }
  const executable = join(root, ...artifact.executable.split("/"));
  const output = execFileSync(executable, ["--version"], { encoding: "utf8", windowsHide: true }).trim();
  if (!new RegExp(`(?:codex-cli\\s+)?${RegExp.escape(lock.codex.version)}(?:\\s|$)`, "u").test(output)) {
    throw new Error(`Unexpected bundled Codex version: ${output}`);
  }
  await readFile(join(root, "bin", target === "win32-x64" ? "codex-code-mode-host.exe" : "codex-code-mode-host"));
  await readFile(join(root, "codex-path", target === "win32-x64" ? "rg.exe" : "rg"));
}

function validateCodexArchive(archive: string): void {
  const names = plainArchiveEntries(archive, "Codex");
  for (const name of names) validateArchivePath(name);
  if (!names.includes("codex-package.json") || !names.some((name) => /^bin\/codex(?:\.exe)?$/u.test(name))) {
    throw new Error("The Codex runtime archive is incomplete.");
  }
}

function validateArchivePath(name: string): void {
  const parts = safeArchivePathParts(name, "Codex");
  if (!["bin", "codex-package.json", "codex-path", "codex-resources"].includes(parts[0] ?? "")) {
    throw new Error(`Unexpected Codex archive path: ${name}`);
  }
}

async function writeMetadata(root: string, lock: AgentRuntimeLock): Promise<void> {
  const licenseRoot = join(root, "licenses");
  const licensePath = join(licenseRoot, "Codex-Apache-2.0.txt");
  await mkdir(licenseRoot, { recursive: true });
  let currentLicense: string | null = null;
  try {
    currentLicense = sha256(await readFile(licensePath));
  } catch {}
  if (currentLicense !== lock.codex.licenseSha256) {
    const bytes = await download(
      fetch,
      `${lock.codex.repository}/raw/${encodeURIComponent(lock.codex.tag)}/LICENSE`,
      "Codex license",
    );
    if (sha256(bytes) !== lock.codex.licenseSha256) throw new Error("The Codex license checksum is invalid.");
    await writeFile(licensePath, bytes);
  }
  await writeFile(join(root, "source-manifest.json"), `${JSON.stringify({ name: "codex", ...lock.codex }, null, 2)}\n`);
}

if (import.meta.main) {
  await installCodexRuntime(
    bundledRuntimeTarget(process.argv[2] ?? process.platform, process.argv[3] ?? process.arch, "Codex"),
  );
}
