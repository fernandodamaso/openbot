import { execFileSync } from "node:child_process";
import { access, readdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { parse as parseYaml } from "yaml";
import {
  assertAbsent,
  assertNoVoiceModels,
  exitsWithin,
  expectEqual,
  verifyFuses,
  verifyLaunch,
} from "./package-launch-check";
import { verifyMainCodeFolder, verifyPackagedLibraries } from "./packaged-archive";

const logger = createOpenBotLogger("verify-windows-package");

const MICROSOFT_LIBRARY_SIGNERS = ["Microsoft Windows", "Microsoft Corporation"];
const VISUAL_C_RUNTIME_DLL = /(?:vcruntime|msvcp|concrt|vccorlib)\d+(?:_\w+)?\.dll/i;

if (process.platform !== "win32") {
  throw new Error("The Windows package verifier must run on Windows.");
}

const requireUpdateMetadata = process.argv.includes("--require-update-metadata");
const requireSignature = process.argv.includes("--require-signature");
const appPathArgument = process.argv.slice(2).find((argument) => !argument.startsWith("--"));
const appPath = resolve(appPathArgument ?? "dist/win-unpacked");
const executablePath = resolve(appPath, "OpenBot.exe");
const resourcesPath = resolve(appPath, "resources");
const voiceRuntimePath = resolve(resourcesPath, "voice/runtime");
const voiceRuntimeFiles = [
  "sherpa-onnx.node",
  "sherpa-onnx-c-api.dll",
  "onnxruntime.dll",
  "onnxruntime_providers_shared.dll",
  "tinyasr.dll",
  "pokka.dll",
  "no-arena.cfg",
  "silero_vad_v5.onnx",
  "smart-turn-v3.2-int8.onnx",
];
const databaseHostPath = resolve(resourcesPath, "app.asar.unpacked/out/main/agent-database-host.js");
const voiceHostPath = resolve(resourcesPath, "app.asar.unpacked/out/main/voice-transcription-host.js");
const speechHostPath = resolve(resourcesPath, "app.asar.unpacked/out/main/voice-speech-host.js");
const processLauncherHostPath = resolve(resourcesPath, "app.asar.unpacked/out/main/process-launcher-host.js");

await Promise.all([
  access(executablePath),
  access(resolve(resourcesPath, "app.asar.unpacked/node_modules/effect/package.json")),
  access(resolve(resourcesPath, "app.asar.unpacked/node_modules/koffi/index.cjs")),
  access(resolve(resourcesPath, "app.asar.unpacked/node_modules/koffi/src/koffi/index.cjs")),
  access(resolve(resourcesPath, "app.asar.unpacked/node_modules/@koromix/koffi-win32-x64/package.json")),
  access(resolve(resourcesPath, "app.asar.unpacked/node_modules/effect/dist/index.js")),
  ...["conpty.node", "conpty_console_list.node"].map((name) =>
    access(resolve(resourcesPath, "app.asar.unpacked/node_modules/@lydell/node-pty-win32-x64", name)),
  ),
  access(
    resolve(
      resourcesPath,
      "app.asar.unpacked/node_modules/@indutny/simple-windows-notifications/prebuilds/win32-x64/@indutny+simple-windows-notifications.node",
    ),
  ),
  access(resolve(resourcesPath, "app.asar")),
  access(resolve(resourcesPath, "licenses/Electron-LICENSE")),
  access(resolve(resourcesPath, "licenses/LICENSES.chromium.html")),
  access(resolve(resourcesPath, "licenses/THIRD-PARTY-LICENSES.txt")),
  access(resolve(resourcesPath, "licenses/sherpa-onnx-LICENSE")),
  access(resolve(resourcesPath, "licenses/Smart-Turn-v3.2-LICENSE")),
  access(resolve(resourcesPath, "licenses/onnxruntime-LICENSE")),
  access(resolve(resourcesPath, "licenses/NVIDIA-Parakeet-TDT-0.6B-v3-LICENSE")),
  access(resolve(resourcesPath, "licenses/NVIDIA-Parakeet-Unified-EN-0.6B-LICENSE")),
  access(resolve(resourcesPath, "licenses/Underdog-Bark-3.0-Plus-LICENSE")),
  access(resolve(resourcesPath, "licenses/OpenAI-Whisper-LICENSE")),
  access(resolve(resourcesPath, "licenses/Cohere-Transcribe-LICENSE")),
  access(resolve(resourcesPath, "licenses/Cohere-Transcribe-2-Nano-LICENSE")),
  access(resolve(resourcesPath, "licenses/Telegram-TinyASR-LICENSE")),
  access(resolve(resourcesPath, "licenses/Supertone-Supertonic-3-LICENSE")),
  access(resolve(resourcesPath, "licenses/Pokka-LICENSE")),
  access(resolve(resourcesPath, "licenses/Pokka-THIRD-PARTY-NOTICES")),
  ...voiceRuntimeFiles.map((name) => access(resolve(voiceRuntimePath, name))),
  access(voiceHostPath),
  access(speechHostPath),
  access(processLauncherHostPath),
  access(resolve(resourcesPath, "remote-desktop-runtime/licenses/Sunshine-GPL-3.0.txt")),
  access(resolve(resourcesPath, "remote-desktop-runtime/licenses/moonlight-web-stream-GPL-3.0.txt")),
  access(resolve(resourcesPath, "remote-desktop-runtime/source-manifest.json")),
  access(resolve(resourcesPath, "remote-desktop-runtime/DISTRIBUTION-SHA256SUMS.txt")),
  access(resolve(resourcesPath, "remote-desktop-runtime/sources/Sunshine-v2026.516.143833-source.tar.gz")),
  access(resolve(resourcesPath, "remote-desktop-runtime/sources/sunshine-v2026.516.143833-openbot.patch")),
  access(resolve(resourcesPath, "remote-desktop-runtime/sources/moonlight-web-stream-v2.10.0-openbot-source.tar.gz")),
  access(resolve(resourcesPath, "remote-desktop-runtime/sources/moonlight-web-stream-v2.10.0-openbot.patch")),
  access(
    resolve(
      resourcesPath,
      "remote-desktop-runtime/sources/webrtc-rs-c9675e222245e95c056e2dcc0195fb076ffa9b89-openbot-source.tar.gz",
    ),
  ),
  access(resolve(resourcesPath, "remote-desktop-runtime/sources/webrtc-rs-0.17.1-openbot.patch")),
  access(resolve(resourcesPath, "remote-desktop-runtime/win32/x64/sunshine.exe")),
  access(resolve(resourcesPath, "remote-desktop-runtime/win32/x64/web-server.exe")),
  access(resolve(resourcesPath, "remote-desktop-runtime/win32/x64/streamer.exe")),
  access(resolve(resourcesPath, "remote-desktop-runtime/win32/x64/static/stream.html")),
  access(
    resolve(
      resourcesPath,
      "remote-desktop-runtime/win32/x64/assets/shaders/directx/convert_yuv420_packed_uv_type0_ps.hlsl",
    ),
  ),
  access(resolve(resourcesPath, "remote-desktop-runtime/win32/x64/SHA256SUMS.txt")),
  access(resolve(resourcesPath, "cua-driver/win32/x64/cua-driver.exe")),
  access(resolve(resourcesPath, "cua-driver/win32/x64/LICENSE.md")),
]);
await Promise.all(["darwin", "linux"].map((name) => assertAbsent(resolve(resourcesPath, "cua-driver", name))));
await Promise.all(["codex", "claude", "grok"].map((name) => assertAbsent(resolve(resourcesPath, name))));
await assertAbsent(resolve(resourcesPath, "cloudflared"));
await assertAbsent(resolve(resourcesPath, "app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk-win32-x64"));
await verifyPackagedLibraries(resolve(resourcesPath, "app.asar"));
await verifyMainCodeFolder(resolve(resourcesPath, "app.asar"));

await assertNoVoiceModels(resourcesPath);
await verifyNoVisualCRuntime(appPath);

const packageJson = JSON.parse(await readFile("package.json", "utf8"));
if (!isDynamicRecord(packageJson)) throw new Error("package.json is not a JSON object.");
if (!isString(packageJson.version)) throw new Error("package.json version is missing.");

const databaseHost = await readFile(databaseHostPath, "utf8");
if (/from "(?!node:|effect["/])/.test(databaseHost)) {
  throw new Error("The database host must import nothing but node: builtins and effect.");
}
for (const [path, name] of [
  [voiceHostPath, "voice transcription"],
  [speechHostPath, "speech"],
] as const) {
  if (/from "(?!node:)/.test(await readFile(path, "utf8"))) {
    throw new Error(`The ${name} host must import nothing but node: builtins.`);
  }
}

const executable = await readFile(executablePath);
if (executable.toString("ascii", 0, 2) !== "MZ") throw new Error("The executable has no MZ header.");
const peOffset = executable.readUInt32LE(0x3c);
if (executable.toString("ascii", peOffset, peOffset + 4) !== "PE\0\0") {
  throw new Error("The executable has no PE header.");
}
const machine = executable.readUInt16LE(peOffset + 4);
if (machine !== 0x8664) {
  throw new Error(`Expected a Windows x64 executable, but its machine type is 0x${machine.toString(16)}.`);
}

const versionInfo = JSON.parse(
  runWindowsPowerShell(
    `$value = (Get-Item -LiteralPath '${powerShellLiteral(executablePath)}').VersionInfo; ` +
      "[pscustomobject]@{ ProductName = $value.ProductName; FileDescription = $value.FileDescription; ProductVersion = $value.ProductVersion } | ConvertTo-Json -Compress",
  ),
);
if (!isDynamicRecord(versionInfo)) throw new Error("Windows version metadata is invalid.");
expectEqual(versionInfo.ProductName, "OpenBot", "product name");
expectEqual(versionInfo.FileDescription, "OpenBot", "file description");
if (!String(versionInfo.ProductVersion).startsWith(packageJson.version)) {
  throw new Error(
    `Unexpected product version: ${String(versionInfo.ProductVersion)} (expected ${packageJson.version})`,
  );
}

const updateMetadataPath = resolve(resourcesPath, "app-update.yml");
let updateMetadata: string | null = null;
try {
  updateMetadata = await readFile(updateMetadataPath, "utf8");
} catch (error) {
  if (requireUpdateMetadata) throw error;
}
if (updateMetadata !== null && !updateMetadata.includes("provider: github")) {
  throw new Error("The packaged update provider is not GitHub.");
}

const ownExecutables = [
  executablePath,
  ...["sunshine.exe", "web-server.exe", "streamer.exe"].map((name) =>
    resolve(resourcesPath, "remote-desktop-runtime/win32/x64", name),
  ),
];
if (requireSignature) {
  const metadata = updateMetadata === null ? null : parseYaml(updateMetadata);
  const publisherNames = isDynamicRecord(metadata) ? metadata.publisherName : undefined;
  if (!Array.isArray(publisherNames) || publisherNames.length !== 1 || !isString(publisherNames[0])) {
    throw new Error("app-update.yml must name exactly one publisher.");
  }
  const publisherName = publisherNames[0];
  const signatureProblems = [
    ...[...ownExecutables, resolve(resourcesPath, "cua-driver/win32/x64/cua-driver.exe")].map((path) =>
      signatureProblem(path, [publisherName]),
    ),
    ...(await nativeLibraries(appPath)).map((path) =>
      signatureProblem(path, [publisherName, ...MICROSOFT_LIBRARY_SIGNERS]),
    ),
  ].filter(isString);
  if (signatureProblems.length > 0) throw new Error(signatureProblems.join("\n"));
} else {
  for (const path of ownExecutables) verifyUnsigned(path);
}

await verifyFuses(executablePath);

await verifyLaunch({
  executable: executablePath,
  lockName: "lockfile",
  executableSuffix: ".exe",
  stop: async (child) => {
    terminateProcessTree(child.pid);
    await exitsWithin(child, 5_000);
  },
  kill: (child) => terminateProcessTree(child.pid),
  removeProfile: async (userDataPath) => {
    try {
      await rm(userDataPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch (error) {
      logger.warn("Could not remove the temporary Windows profile:", toLogValue(error));
    }
  },
});

logger.info(`Verified ${appPath}`);
logger.info(
  `OpenBot ${packageJson.version} · Windows x64 · metadata · GPL remote runtime · ASAR integrity · hardened fuses · launch`,
);

async function verifyNoVisualCRuntime(root: string): Promise<void> {
  const problems: string[] = [];
  for (const path of await nativeLibraries(root)) {
    const dll = VISUAL_C_RUNTIME_DLL.exec((await readFile(path)).toString("latin1"))?.[0];
    if (dll !== undefined) problems.push(`  ${path} loads ${dll}`);
  }
  if (problems.length > 0) {
    throw new Error(
      `The package loads libraries that a clean Windows installation does not have:\n${problems.join("\n")}`,
    );
  }
}

async function nativeLibraries(root: string): Promise<string[]> {
  const libraries = (await readdir(root, { recursive: true }))
    .filter((path) => /\.(dll|node)$/i.test(path))
    .map((path) => resolve(root, path));
  for (const name of ["ffmpeg.dll", "vk_swiftshader.dll"]) {
    if (!libraries.includes(resolve(root, name))) throw new Error(`The package has no ${name}.`);
  }
  return libraries;
}

function powerShellLiteral(value: string): string {
  return value.replaceAll("'", "''");
}

function runWindowsPowerShell(command: string): string {
  const environment = { ...process.env };
  delete environment.PSModulePath;
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
    encoding: "utf8",
    env: environment,
  }).trim();
}

function signatureProblem(path: string, signers: readonly string[]): string | undefined {
  const signature = readAuthenticode(path);
  if (signature.Status !== "Valid") {
    return `Unexpected signature status for ${path}: ${String(signature.Status)} (expected Valid)`;
  }
  const subject = String(signature.Subject);
  if (signers.some((signer) => subject.startsWith(`CN=${signer},`))) return undefined;
  return `Unexpected signer for ${path}: ${subject} (expected ${signers.map((signer) => `CN=${signer}`).join(" or ")})`;
}

function readAuthenticode(path: string): DynamicRecord {
  const signature = JSON.parse(
    runWindowsPowerShell(
      "[Console]::OutputEncoding = [Text.Encoding]::UTF8; " +
        `$value = Get-AuthenticodeSignature -LiteralPath '${powerShellLiteral(path)}'; ` +
        "[pscustomobject]@{ Status = $value.Status.ToString(); Subject = $value.SignerCertificate.Subject } | ConvertTo-Json -Compress",
    ),
  );
  if (!isDynamicRecord(signature)) throw new Error(`Signature metadata is invalid for ${path}.`);
  return signature;
}

function verifyUnsigned(path: string): void {
  const signature = readAuthenticode(path);
  if (signature.Status !== "NotSigned") {
    throw new Error(`Unexpected signature status for ${path}: ${String(signature.Status)} (expected NotSigned)`);
  }
}

function terminateProcessTree(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    execFileSync("taskkill.exe", ["/pid", String(pid), "/t", "/f"], { stdio: "ignore" });
  } catch {}
}
