import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const TARGETS = ["darwin-arm64", "darwin-x64", "win32-x64", "linux-x64", "linux-arm64"] as const;
export type TinyAsrTarget = (typeof TARGETS)[number];

interface TinyAsrReleaseArtifact {
  asset: string;
  sha256: string;
}

export interface TinyAsrRuntimeLock {
  schemaVersion: 1;
  recipeVersion: number;
  repository: string;
  commit: string;
  license: "Apache-2.0";
  licenseSha256: string;
  libraries: Record<TinyAsrTarget, string>;
  artifactRelease?: {
    repository: string;
    tag: string;
    inputDigest: string;
  };
  releaseArtifacts: Partial<Record<TinyAsrTarget, TinyAsrReleaseArtifact>>;
}

const SHA256_RE = /^[0-9a-f]{64}$/u;
const COMMIT_RE = /^[0-9a-f]{40}$/u;

function expectNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`Invalid TinyASR lock field: ${field}.`);
  return value;
}

function expectMatch(value: unknown, pattern: RegExp, field: string): string {
  const text = expectNonEmptyString(value, field);
  if (!pattern.test(text)) throw new Error(`Invalid TinyASR lock field: ${field}.`);
  return text;
}

function parseReleaseArtifact(entry: unknown, key: string): TinyAsrReleaseArtifact {
  if (typeof entry !== "object" || entry === null || !("asset" in entry) || !("sha256" in entry)) {
    throw new Error(`Invalid TinyASR lock field: releaseArtifacts.${key}.`);
  }
  return {
    asset: expectNonEmptyString(entry.asset, `releaseArtifacts.${key}.asset`),
    sha256: expectMatch(entry.sha256, SHA256_RE, `releaseArtifacts.${key}.sha256`),
  };
}

function parseTinyAsrRuntimeLock(raw: unknown): TinyAsrRuntimeLock {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("schemaVersion" in raw) ||
    !("recipeVersion" in raw) ||
    !("repository" in raw) ||
    !("commit" in raw) ||
    !("license" in raw) ||
    !("licenseSha256" in raw) ||
    !("libraries" in raw) ||
    !("releaseArtifacts" in raw)
  ) {
    throw new Error("TinyASR lock file is missing required fields.");
  }
  if (raw.schemaVersion !== 1) throw new Error("Unsupported TinyASR lock schemaVersion.");
  if (typeof raw.recipeVersion !== "number" || !Number.isInteger(raw.recipeVersion) || raw.recipeVersion <= 0) {
    throw new Error("Invalid TinyASR lock field: recipeVersion.");
  }
  const repository = expectNonEmptyString(raw.repository, "repository");
  new URL(repository);
  const commit = expectMatch(raw.commit, COMMIT_RE, "commit");
  if (raw.license !== "Apache-2.0") throw new Error("Invalid TinyASR lock field: license.");
  const licenseSha256 = expectMatch(raw.licenseSha256, SHA256_RE, "licenseSha256");
  const rawLibraries = raw.libraries;
  if (
    typeof rawLibraries !== "object" ||
    rawLibraries === null ||
    !("darwin-arm64" in rawLibraries) ||
    !("darwin-x64" in rawLibraries) ||
    !("win32-x64" in rawLibraries) ||
    !("linux-x64" in rawLibraries) ||
    !("linux-arm64" in rawLibraries)
  ) {
    throw new Error("Invalid TinyASR lock field: libraries.");
  }
  const libraries: Record<TinyAsrTarget, string> = {
    "darwin-arm64": expectNonEmptyString(rawLibraries["darwin-arm64"], "libraries.darwin-arm64"),
    "darwin-x64": expectNonEmptyString(rawLibraries["darwin-x64"], "libraries.darwin-x64"),
    "win32-x64": expectNonEmptyString(rawLibraries["win32-x64"], "libraries.win32-x64"),
    "linux-x64": expectNonEmptyString(rawLibraries["linux-x64"], "libraries.linux-x64"),
    "linux-arm64": expectNonEmptyString(rawLibraries["linux-arm64"], "libraries.linux-arm64"),
  };
  let artifactRelease: TinyAsrRuntimeLock["artifactRelease"];
  if ("artifactRelease" in raw && raw.artifactRelease !== undefined) {
    const rel = raw.artifactRelease;
    if (
      typeof rel !== "object" ||
      rel === null ||
      !("repository" in rel) ||
      !("tag" in rel) ||
      !("inputDigest" in rel)
    ) {
      throw new Error("Invalid TinyASR lock field: artifactRelease.");
    }
    artifactRelease = {
      repository: expectNonEmptyString(rel.repository, "artifactRelease.repository"),
      tag: expectNonEmptyString(rel.tag, "artifactRelease.tag"),
      inputDigest: expectMatch(rel.inputDigest, SHA256_RE, "artifactRelease.inputDigest"),
    };
  }
  const rawArtifacts = raw.releaseArtifacts;
  if (typeof rawArtifacts !== "object" || rawArtifacts === null || Array.isArray(rawArtifacts)) {
    throw new Error("Invalid TinyASR lock field: releaseArtifacts.");
  }
  const releaseArtifacts: Partial<Record<TinyAsrTarget, TinyAsrReleaseArtifact>> = {};
  for (const [key, entry] of Object.entries(rawArtifacts)) {
    if (!isTinyAsrTarget(key)) throw new Error(`Invalid TinyASR lock field: releaseArtifacts.${key}.`);
    releaseArtifacts[key] = parseReleaseArtifact(entry, key);
  }
  return {
    schemaVersion: 1,
    recipeVersion: raw.recipeVersion,
    repository,
    commit,
    license: "Apache-2.0",
    licenseSha256,
    libraries,
    ...(artifactRelease ? { artifactRelease } : {}),
    releaseArtifacts,
  };
}

export function isTinyAsrTarget(value: string): value is TinyAsrTarget {
  return TARGETS.some((target) => target === value);
}

export async function loadTinyAsrRuntimeLock(root = process.cwd()): Promise<TinyAsrRuntimeLock> {
  return parseTinyAsrRuntimeLock(JSON.parse(await readFile(resolve(root, "tinyasr-runtime.lock.json"), "utf8")));
}

export function createTinyAsrInputDigest(lock: TinyAsrRuntimeLock): string {
  return createHash("sha256")
    .update(JSON.stringify({ recipeVersion: lock.recipeVersion, repository: lock.repository, commit: lock.commit }))
    .digest("hex");
}

function sha256Buffer(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function libraryExtension(platform: NodeJS.Platform): ".dylib" | ".dll" | ".so" {
  if (platform === "darwin") return ".dylib";
  if (platform === "win32") return ".dll";
  return ".so";
}

function hostTarget(): TinyAsrTarget {
  const key = `${process.platform}-${process.arch}`;
  if (isTinyAsrTarget(key)) return key;
  throw new Error(`Unsupported TinyASR target: ${key}.`);
}

export async function checkoutTinyAsrSource(
  lock: TinyAsrRuntimeLock,
  workRoot: string,
  crateType: "cdylib" | "staticlib",
): Promise<string> {
  const repoDir = join(workRoot, "tinyasr");
  execFileSync(
    "git",
    ["clone", "-c", "core.autocrlf=false", "--depth", "1", "--filter=blob:none", "--sparse", lock.repository, repoDir],
    {
      stdio: "inherit",
    },
  );
  execFileSync("git", ["-C", repoDir, "fetch", "--depth", "1", "origin", lock.commit], { stdio: "inherit" });
  execFileSync("git", ["-C", repoDir, "checkout", "--detach", lock.commit], { stdio: "inherit" });
  execFileSync(
    "git",
    ["-C", repoDir, "sparse-checkout", "set", "--no-cone", "/Cargo.toml", "/LICENSE", "/src/**", "/include/**"],
    { stdio: "inherit" },
  );
  const head = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (head !== lock.commit) throw new Error(`Expected TinyASR commit ${lock.commit}, found ${head}.`);
  const licenseHash = sha256Buffer(await readFile(join(repoDir, "LICENSE")));
  if (licenseHash !== lock.licenseSha256) throw new Error("TinyASR LICENSE SHA-256 mismatch.");
  const cargoTomlPath = join(repoDir, "Cargo.toml");
  const cargoToml = await readFile(cargoTomlPath, "utf8");
  const patchedToml = cargoToml.replace(/crate-type\s*=\s*\[[^\]]*\]/u, `crate-type = ["${crateType}"]`);
  if (patchedToml === cargoToml) throw new Error("Could not find crate-type in TinyASR Cargo.toml.");
  await writeFile(cargoTomlPath, patchedToml);
  return repoDir;
}

export async function buildTinyAsrSharedLibrary(outputPath: string, root = process.cwd()): Promise<string> {
  const lock = await loadTinyAsrRuntimeLock(root);
  const workRoot = await mkdtemp(join(tmpdir(), "openbot-tinyasr-build-"));
  try {
    const repoDir = await checkoutTinyAsrSource(lock, workRoot, "cdylib");
    const targetDir = join(workRoot, "cargo-target");
    const stdout = execFileSync(
      "cargo",
      [
        "build",
        "--release",
        "--features",
        "c-api",
        "--lib",
        "--message-format=json-render-diagnostics",
        "--target-dir",
        targetDir,
      ],
      {
        cwd: repoDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    const extension = libraryExtension(process.platform);
    let builtPath: string | undefined;
    for (const line of stdout.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) continue;
      const event = JSON.parse(trimmed);
      if (
        typeof event === "object" &&
        event !== null &&
        "reason" in event &&
        event.reason === "compiler-artifact" &&
        "filenames" in event &&
        Array.isArray(event.filenames)
      ) {
        for (const candidate of event.filenames) {
          if (typeof candidate === "string" && candidate.endsWith(extension) && existsSync(candidate)) {
            builtPath = candidate;
          }
        }
      }
    }
    if (!builtPath) throw new Error(`Unable to find built TinyASR shared library (${extension}) in ${targetDir}.`);
    await mkdir(resolve(outputPath, ".."), { recursive: true });
    copyFileSync(builtPath, outputPath);
    if (process.platform === "darwin") {
      execFileSync("install_name_tool", ["-id", `@rpath/${basename(outputPath)}`, outputPath], { stdio: "inherit" });
    }
    return sha256Buffer(await readFile(outputPath));
  } finally {
    await rm(workRoot, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const lock = await loadTinyAsrRuntimeLock();
  const target = hostTarget();
  const outputDirectory = resolve("build/tinyasr-runtime", target);
  const libraryName = lock.libraries[target];
  const outputPath = join(outputDirectory, libraryName);
  const sha256 = await buildTinyAsrSharedLibrary(outputPath);
  if (!existsSync(outputPath)) throw new Error(`Expected TinyASR output at ${outputPath}.`);
  await writeFile(join(outputDirectory, `${libraryName}.sha256`), `${sha256}  ${libraryName}\n`);
  process.stdout.write(`Built ${outputPath} (sha256: ${sha256})\n`);
}
