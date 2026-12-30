import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkoutTinyAsrSource, loadTinyAsrRuntimeLock } from "./build-tinyasr-runtime";

const RECIPE = 1;
const RUST_VERSION = "1.101.0";
const RUSTUP_VERSION = "1.29.4";
const RUSTUP_HOSTS: Readonly<Record<string, { triple: string; sha256: string }>> = {
  "darwin-arm64": {
    triple: "aarch64-apple-darwin",
    sha256: "217d1f3386b158fa54c14e234bf59b060abfb955d511e2603e94ace0467796f8",
  },
  "darwin-x64": {
    triple: "x86_64-apple-darwin",
    sha256: "f97e49b1b02ec47930267463c8f1167971e1cef8b664ef98eabb891cdd420d40",
  },
  "linux-x64": {
    triple: "x86_64-unknown-linux-gnu",
    sha256: "dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13",
  },
  "linux-arm64": {
    triple: "aarch64-unknown-linux-gnu",
    sha256: "62688ed6e38d7331725d3d7d6029811188350be85d74f07f6edf22929a8a9125",
  },
};
const IOS_DEPLOYMENT_TARGET = "16.4";
const IOS_DEVICE = "aarch64-apple-ios";
const IOS_SIMULATORS = ["aarch64-apple-ios-sim", "x86_64-apple-ios"];
const ANDROID_TARGETS: Readonly<Record<string, string>> = {
  "arm64-v8a": "aarch64-linux-android",
  "armeabi-v7a": "armv7-linux-androideabi",
  x86: "i686-linux-android",
  x86_64: "x86_64-linux-android",
};
const LIBRARY = "libtinyasr.a";
const HEADERS = ["tinyasr.h", "tinylid.h"];
const MODULE_MAP = `module TinyAsrC {
  header "tinyasr.h"
  header "tinylid.h"
  export *
}
`;

const root = fileURLToPath(new URL("..", import.meta.url));
const lock = await loadTinyAsrRuntimeLock(root);
const marker = `${lock.commit} rust-${RUST_VERSION} recipe-${RECIPE}\n`;

async function isPrepared(directory: string): Promise<boolean> {
  const file = join(directory, ".prepared");
  return existsSync(file) && (await readFile(file, "utf8")) === marker;
}

async function prepareCargo(platform: string, targets: readonly string[]) {
  const host = RUSTUP_HOSTS[`${process.platform}-${process.arch}`];
  if (!host) throw new Error(`Cannot build TinyASR for mobile on ${process.platform}-${process.arch}.`);
  const home = join(root, ".openbot-build", `tinyasr-rust-${platform}`);
  const env = {
    ...process.env,
    RUSTUP_HOME: join(home, "rustup"),
    CARGO_HOME: join(home, "cargo"),
    RUSTUP_TOOLCHAIN: RUST_VERSION,
    IPHONEOS_DEPLOYMENT_TARGET: IOS_DEPLOYMENT_TARGET,
  };
  const rustup = join(home, "cargo/bin/rustup");
  if (!existsSync(rustup)) {
    const url = `https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/${host.triple}/rustup-init`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Unable to download rustup-init (${response.status}).`);
    const installer = Buffer.from(await response.arrayBuffer());
    if (createHash("sha256").update(installer).digest("hex") !== host.sha256)
      throw new Error("The downloaded rustup-init failed its SHA-256 check.");
    await mkdir(home, { recursive: true });
    const installerPath = join(home, "rustup-init");
    await writeFile(installerPath, installer);
    await chmod(installerPath, 0o755);
    execFileSync(installerPath, ["-y", "--no-modify-path", "--profile", "minimal", "--default-toolchain", "none"], {
      env,
      stdio: "inherit",
    });
  }
  execFileSync(
    rustup,
    ["toolchain", "install", RUST_VERSION, "--profile", "minimal", "--no-self-update", "--target", targets.join(",")],
    { env, stdio: "inherit" },
  );
  return { cargo: join(home, "cargo/bin/cargo"), env };
}

async function buildStaticLibraries<T>(
  platform: string,
  targets: readonly string[],
  use: (libraryOf: (target: string) => string, headers: string, workRoot: string) => Promise<T>,
): Promise<T> {
  const workRoot = await mkdtemp(join(tmpdir(), "openbot-tinyasr-mobile-"));
  try {
    const [{ cargo, env }, source] = await Promise.all([
      prepareCargo(platform, targets),
      checkoutTinyAsrSource(lock, workRoot, "staticlib"),
    ]);
    const targetDirectory = join(workRoot, "cargo-target");
    const remapPaths = `--remap-path-prefix=${workRoot}=/tinyasr`;
    execFileSync(
      cargo,
      [
        "build",
        "--release",
        "--features",
        "c-api",
        "--lib",
        "--target-dir",
        targetDirectory,
        ...targets.flatMap((target) => ["--target", target]),
      ],
      {
        cwd: source,
        env: {
          ...env,
          CARGO_BUILD_RUSTFLAGS: remapPaths,
          CARGO_TARGET_ARMV7_LINUX_ANDROIDEABI_RUSTFLAGS: `${remapPaths} -Ctarget-feature=+neon`,
        },
        stdio: "inherit",
      },
    );
    return await use((target) => join(targetDirectory, target, "release", LIBRARY), join(source, "include"), workRoot);
  } finally {
    await rm(workRoot, { recursive: true, force: true });
  }
}

async function prepareIos(output: string): Promise<void> {
  const framework = join(output, "TinyAsrC.xcframework");
  if (existsSync(framework) && (await isPrepared(output))) return;
  await buildStaticLibraries("ios", [IOS_DEVICE, ...IOS_SIMULATORS], async (libraryOf, include, workRoot) => {
    const headers = join(workRoot, "Headers");
    const moduleDirectory = join(headers, "TinyAsrC");
    await mkdir(moduleDirectory, { recursive: true });
    for (const header of HEADERS) await copyFile(join(include, header), join(moduleDirectory, header));
    await writeFile(join(moduleDirectory, "module.modulemap"), MODULE_MAP);
    const simulator = join(workRoot, "simulator", LIBRARY);
    await mkdir(join(workRoot, "simulator"));
    execFileSync("lipo", ["-create", ...IOS_SIMULATORS.map(libraryOf), "-output", simulator], { stdio: "inherit" });
    await rm(output, { recursive: true, force: true });
    await mkdir(output, { recursive: true });
    execFileSync(
      "/usr/bin/xcodebuild",
      [
        "-create-xcframework",
        ...[libraryOf(IOS_DEVICE), simulator].flatMap((library) => ["-library", library, "-headers", headers]),
        "-output",
        framework,
      ],
      { stdio: "inherit" },
    );
    await writeFile(join(output, ".prepared"), marker);
  });
}

async function prepareAndroid(output: string, abis: readonly string[]): Promise<void> {
  const missing: { abi: string; target: string }[] = [];
  for (const abi of abis) {
    const target = ANDROID_TARGETS[abi];
    if (!target) throw new Error(`TinyASR has no Android target for ${abi}.`);
    if (!(await isPrepared(join(output, abi)))) missing.push({ abi, target });
  }
  if (missing.length === 0) return;
  await buildStaticLibraries(
    "android",
    missing.map(({ target }) => target),
    async (libraryOf, include) => {
      for (const { abi, target } of missing) {
        const directory = join(output, abi);
        await rm(directory, { recursive: true, force: true });
        await mkdir(join(directory, "include"), { recursive: true });
        await copyFile(libraryOf(target), join(directory, LIBRARY));
        for (const header of HEADERS) await copyFile(join(include, header), join(directory, "include", header));
        await writeFile(join(directory, ".prepared"), marker);
      }
    },
  );
}

const [platform, output, abis] = process.argv.slice(2);
if (platform === "ios" && output) await prepareIos(resolve(output));
else if (platform === "android" && output && abis) await prepareAndroid(resolve(output), abis.split(","));
else throw new Error("Usage: bun scripts/prepare-mobile-tinyasr.ts ios <output> | android <output> <abi,abi>");
