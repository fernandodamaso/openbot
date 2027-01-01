import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const TARGETS = ["darwin-arm64", "darwin-x64", "win32-x64", "linux-x64", "linux-arm64"] as const;
export type PokkaTarget = (typeof TARGETS)[number];

interface PokkaReleaseArtifact {
  asset: string;
  sha256: string;
}

export interface PokkaRuntimeLock {
  schemaVersion: 1;
  recipeVersion: number;
  repository: string;
  commit: string;
  license: "Apache-2.0";
  licenseSha256: string;
  libraries: Record<PokkaTarget, string>;
  artifactRelease?: {
    repository: string;
    tag: string;
    inputDigest: string;
  };
  releaseArtifacts: Partial<Record<PokkaTarget, PokkaReleaseArtifact>>;
}

const SHA256_RE = /^[0-9a-f]{64}$/u;
const COMMIT_RE = /^[0-9a-f]{40}$/u;

function expectNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`Invalid Pokka lock field: ${field}.`);
  return value;
}

function expectMatch(value: unknown, pattern: RegExp, field: string): string {
  const text = expectNonEmptyString(value, field);
  if (!pattern.test(text)) throw new Error(`Invalid Pokka lock field: ${field}.`);
  return text;
}

function parseReleaseArtifact(entry: unknown, key: string): PokkaReleaseArtifact {
  if (typeof entry !== "object" || entry === null || !("asset" in entry) || !("sha256" in entry)) {
    throw new Error(`Invalid Pokka lock field: releaseArtifacts.${key}.`);
  }
  return {
    asset: expectNonEmptyString(entry.asset, `releaseArtifacts.${key}.asset`),
    sha256: expectMatch(entry.sha256, SHA256_RE, `releaseArtifacts.${key}.sha256`),
  };
}

function parsePokkaRuntimeLock(raw: unknown): PokkaRuntimeLock {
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
    throw new Error("Pokka lock file is missing required fields.");
  }
  if (raw.schemaVersion !== 1) throw new Error("Unsupported Pokka lock schemaVersion.");
  if (typeof raw.recipeVersion !== "number" || !Number.isInteger(raw.recipeVersion) || raw.recipeVersion <= 0) {
    throw new Error("Invalid Pokka lock field: recipeVersion.");
  }
  const repository = expectNonEmptyString(raw.repository, "repository");
  new URL(repository);
  const commit = expectMatch(raw.commit, COMMIT_RE, "commit");
  if (raw.license !== "Apache-2.0") throw new Error("Invalid Pokka lock field: license.");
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
    throw new Error("Invalid Pokka lock field: libraries.");
  }
  const libraries: Record<PokkaTarget, string> = {
    "darwin-arm64": expectNonEmptyString(rawLibraries["darwin-arm64"], "libraries.darwin-arm64"),
    "darwin-x64": expectNonEmptyString(rawLibraries["darwin-x64"], "libraries.darwin-x64"),
    "win32-x64": expectNonEmptyString(rawLibraries["win32-x64"], "libraries.win32-x64"),
    "linux-x64": expectNonEmptyString(rawLibraries["linux-x64"], "libraries.linux-x64"),
    "linux-arm64": expectNonEmptyString(rawLibraries["linux-arm64"], "libraries.linux-arm64"),
  };
  let artifactRelease: PokkaRuntimeLock["artifactRelease"];
  if ("artifactRelease" in raw && raw.artifactRelease !== undefined) {
    const rel = raw.artifactRelease;
    if (
      typeof rel !== "object" ||
      rel === null ||
      !("repository" in rel) ||
      !("tag" in rel) ||
      !("inputDigest" in rel)
    ) {
      throw new Error("Invalid Pokka lock field: artifactRelease.");
    }
    artifactRelease = {
      repository: expectNonEmptyString(rel.repository, "artifactRelease.repository"),
      tag: expectNonEmptyString(rel.tag, "artifactRelease.tag"),
      inputDigest: expectMatch(rel.inputDigest, SHA256_RE, "artifactRelease.inputDigest"),
    };
  }
  const rawArtifacts = raw.releaseArtifacts;
  if (typeof rawArtifacts !== "object" || rawArtifacts === null || Array.isArray(rawArtifacts)) {
    throw new Error("Invalid Pokka lock field: releaseArtifacts.");
  }
  const releaseArtifacts: Partial<Record<PokkaTarget, PokkaReleaseArtifact>> = {};
  for (const [key, entry] of Object.entries(rawArtifacts)) {
    if (!isPokkaTarget(key)) throw new Error(`Invalid Pokka lock field: releaseArtifacts.${key}.`);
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

export function isPokkaTarget(value: string): value is PokkaTarget {
  return TARGETS.some((target) => target === value);
}

export async function loadPokkaRuntimeLock(root = process.cwd()): Promise<PokkaRuntimeLock> {
  return parsePokkaRuntimeLock(JSON.parse(await readFile(resolve(root, "pokka-runtime.lock.json"), "utf8")));
}

export async function createPokkaInputDigest(lock: PokkaRuntimeLock, root = process.cwd()): Promise<string> {
  const capiSha256 = sha256Buffer(await readFile(resolve(root, "scripts/pokka-capi/src/lib.rs")));
  const manifestSha256 = sha256Buffer(await readFile(resolve(root, "scripts/pokka-capi/Cargo.toml")));
  const lockSha256 = sha256Buffer(await readFile(resolve(root, "scripts/pokka-capi/Cargo.lock")));
  return createHash("sha256")
    .update(
      JSON.stringify({
        recipeVersion: lock.recipeVersion,
        repository: lock.repository,
        commit: lock.commit,
        capiSha256,
        manifestSha256,
        lockSha256,
      }),
    )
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

function hostTarget(): PokkaTarget {
  const key = `${process.platform}-${process.arch}`;
  if (isPokkaTarget(key)) return key;
  throw new Error(`Unsupported Pokka target: ${key}.`);
}

function cargoMinorVersion(): number | null {
  try {
    const out = execFileSync("cargo", ["--version"], { encoding: "utf8" });
    const match = /cargo\s+1\.(\d+)\./u.exec(out);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

export async function buildPokkaSharedLibrary(outputPath: string, root = process.cwd()): Promise<string> {
  const lock = await loadPokkaRuntimeLock(root);
  const workRoot = await mkdtemp(join(tmpdir(), "openbot-pokka-build-"));
  try {
    const repoDir = join(workRoot, "pokka");
    execFileSync(
      "git",
      [
        "clone",
        "-c",
        "core.autocrlf=false",
        "--depth",
        "1",
        "--filter=blob:none",
        "--sparse",
        lock.repository,
        repoDir,
      ],
      { stdio: "inherit" },
    );
    execFileSync("git", ["-C", repoDir, "fetch", "--depth", "1", "origin", lock.commit], { stdio: "inherit" });
    execFileSync("git", ["-C", repoDir, "checkout", "--detach", lock.commit], { stdio: "inherit" });
    execFileSync("git", ["-C", repoDir, "sparse-checkout", "set", "--no-cone", "/LICENSE", "/rust/pokka-core/**"], {
      stdio: "inherit",
    });
    const head = execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    if (head !== lock.commit) throw new Error(`Expected Pokka commit ${lock.commit}, found ${head}.`);
    const licenseHash = sha256Buffer(await readFile(join(repoDir, "LICENSE")));
    if (licenseHash !== lock.licenseSha256) throw new Error("Pokka LICENSE SHA-256 mismatch.");

    const needsDotprodBootstrap = process.arch === "arm64" && (cargoMinorVersion() ?? 100) < 98;
    if (needsDotprodBootstrap) {
      const coreLibPath = join(repoDir, "rust", "pokka-core", "src", "lib.rs");
      const coreLib = await readFile(coreLibPath, "utf8");
      await writeFile(coreLibPath, `#![feature(stdarch_neon_dotprod)]\n${coreLib}`);
    }

    const capiDir = join(workRoot, "pokka-capi");
    await mkdir(join(capiDir, "src"), { recursive: true });
    copyFileSync(resolve(root, "scripts/pokka-capi/Cargo.toml"), join(capiDir, "Cargo.toml"));
    copyFileSync(resolve(root, "scripts/pokka-capi/Cargo.lock"), join(capiDir, "Cargo.lock"));
    copyFileSync(resolve(root, "scripts/pokka-capi/src/lib.rs"), join(capiDir, "src", "lib.rs"));
    const useMetal = process.platform === "darwin" && process.arch === "arm64";

    const targetDir = join(workRoot, "cargo-target");
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (needsDotprodBootstrap) env.RUSTC_BOOTSTRAP = "1";
    if (process.platform === "win32" && process.arch === "x64") {
      const existingFlags = env.CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS ?? "";
      if (!existingFlags.includes("+crt-static")) {
        env.CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS = [existingFlags, "-C target-feature=+crt-static"]
          .filter(Boolean)
          .join(" ");
      }
    }
    const cargoArgs = [
      "build",
      "--release",
      "--lib",
      "--locked",
      ...(useMetal ? ["--features", "wgpu-gpu"] : []),
      "--message-format=json-render-diagnostics",
      "--target-dir",
      targetDir,
    ];
    const stdout = execFileSync("cargo", cargoArgs, {
      cwd: capiDir,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    });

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
    if (!builtPath) throw new Error(`Unable to find built Pokka shared library (${extension}) in ${targetDir}.`);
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
  const lock = await loadPokkaRuntimeLock();
  const target = hostTarget();
  const outputDirectory = resolve("build/pokka-runtime", target);
  const libraryName = lock.libraries[target];
  const outputPath = join(outputDirectory, libraryName);
  const sha256 = await buildPokkaSharedLibrary(outputPath);
  if (!existsSync(outputPath)) throw new Error(`Expected Pokka output at ${outputPath}.`);
  await writeFile(join(outputDirectory, `${libraryName}.sha256`), `${sha256}  ${libraryName}\n`);
  process.stdout.write(`Built ${outputPath} (sha256: ${sha256})\n`);
}
