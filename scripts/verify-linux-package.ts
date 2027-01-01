import { constants, existsSync } from "node:fs";
import { access, readdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { elfSearchPaths, ORIGIN_SEARCH_PATH } from "./elf-search-paths";
import {
  assertAbsent,
  assertNoVoiceModels,
  exitsWithin,
  expectEqual,
  verifyFuses,
  verifyLaunch,
} from "./package-launch-check";
import { readArchivedFile, verifyMainCodeFolder, verifyPackagedLibraries } from "./packaged-archive";

const logger = createOpenBotLogger("verify-linux-package");

const HOSTED_SCRIPTS = [
  "openbot-hosted-server",
  "openbot-hosted-env",
  "openbot-hosted-update",
  "openbot-hosted-keyring",
  "openbot",
  "openbot-boat-pre-stop",
  "openbot-server-setup",
];
const HOSTED_UNITS = [
  "openbot.service",
  "openbot-update.service",
  "openbot-update.timer",
  "openbot-update-apply.service",
  "openbot-update-request.path",
  "openbot-update-request.service",
];

if (process.platform !== "linux") {
  throw new Error("The Linux package verifier must run on Linux.");
}

const LINUX_ARCHITECTURES = {
  x64: { label: "x86-64", elfMachine: 0x3e },
  arm64: { label: "AArch64", elfMachine: 0xb7 },
} as const;
const architecture = process.arch;
if (architecture !== "x64" && architecture !== "arm64") {
  throw new Error(`The Linux package verifier does not support ${architecture}.`);
}
const target = LINUX_ARCHITECTURES[architecture];

const requireUpdateMetadata = process.argv.includes("--require-update-metadata");
const appPathArgument = process.argv.slice(2).find((argument) => !argument.startsWith("--"));
const appPath = resolve(
  appPathArgument ?? (architecture === "x64" ? "dist/linux-unpacked" : "dist/linux-arm64-unpacked"),
);
const executablePath = resolve(appPath, "openbot");
const resourcesPath = resolve(appPath, "resources");
const asarPath = resolve(resourcesPath, "app.asar");
const voiceRuntimePath = resolve(resourcesPath, "voice/runtime");
const voiceRuntimeLibraries = [
  "sherpa-onnx.node",
  "libsherpa-onnx-c-api.so",
  "libonnxruntime.so",
  "libtinyasr.so",
  "libpokka.so",
];
const voiceSessionSettingsPath = resolve(voiceRuntimePath, "no-arena.cfg");
const voiceHostPath = resolve(resourcesPath, "app.asar.unpacked/out/main/voice-transcription-host.js");
const speechHostPath = resolve(resourcesPath, "app.asar.unpacked/out/main/voice-speech-host.js");

await Promise.all([
  access(executablePath),
  access(resolve(resourcesPath, "app.asar.unpacked/node_modules/effect/package.json")),
  access(resolve(resourcesPath, "app.asar.unpacked/node_modules/koffi/index.cjs")),
  access(resolve(resourcesPath, "app.asar.unpacked/node_modules/koffi/src/koffi/index.cjs")),
  access(resolve(resourcesPath, `app.asar.unpacked/node_modules/@koromix/koffi-linux-${architecture}/package.json`)),
  access(resolve(resourcesPath, "app.asar.unpacked/node_modules/effect/dist/index.js")),
  access(resolve(resourcesPath, `app.asar.unpacked/node_modules/@lydell/node-pty-linux-${architecture}/pty.node`)),
  access(asarPath),
  access(resolve(resourcesPath, "managed-skills")),
  access(resolve(resourcesPath, "licenses/Electron-LICENSE")),
  access(resolve(resourcesPath, "licenses/LICENSES.chromium.html")),
  access(resolve(resourcesPath, "licenses/THIRD-PARTY-LICENSES.txt")),
  access(resolve(resourcesPath, "licenses/sherpa-onnx-LICENSE")),
  access(resolve(resourcesPath, "licenses/Smart-Turn-v3.2-LICENSE")),
  access(resolve(resourcesPath, "licenses/Telegram-TinyASR-LICENSE")),
  access(resolve(resourcesPath, "licenses/Pokka-LICENSE")),
  access(resolve(resourcesPath, "licenses/Pokka-THIRD-PARTY-NOTICES")),
  access(resolve(resourcesPath, "licenses/onnxruntime-LICENSE")),
  ...voiceRuntimeLibraries.map((name) => access(resolve(voiceRuntimePath, name))),
  access(voiceSessionSettingsPath),
  access(resolve(voiceRuntimePath, "silero_vad_v5.onnx")),
  access(resolve(voiceRuntimePath, "smart-turn-v3.2-int8.onnx")),
  access(voiceHostPath),
  access(speechHostPath),
  ...["packages.txt", "optional-packages.txt", "openbot-hosted.apparmor", "openbot-oomd.conf", ...HOSTED_UNITS].map(
    (file) => access(resolve(resourcesPath, "hosting", file)),
  ),
  ...HOSTED_SCRIPTS.map((file) => access(resolve(resourcesPath, "hosting", file), constants.X_OK)),
  access(resolve(resourcesPath, "hosting/openbot-desktop"), constants.X_OK),
  ...[
    "openbox/openbot-rc.xml",
    "openbox/openbot-menu.xml",
    "themes/OpenBot/openbox-3/themerc",
    "tint2/openbot-panelrc",
    "openbot-logo.png",
  ].map((file) => access(resolve(resourcesPath, "hosting/desktop", file))),
  access(resolve(resourcesPath, `cua-driver/linux/${architecture}/cua-driver`)),
  access(resolve(resourcesPath, `cua-driver/linux/${architecture}/wayland-helper/winrects@cua/extension.js`)),
  access(resolve(resourcesPath, `cua-driver/linux/${architecture}/LICENSE.md`)),
]);
await Promise.all(
  ["darwin", "win32"].map((name) =>
    assertAbsent(resolve(resourcesPath, "cua-driver", name), "Only this platform's driver ships"),
  ),
);

await Promise.all(voiceRuntimeLibraries.map((name) => assertElfMachine(resolve(voiceRuntimePath, name))));
for (const name of voiceRuntimeLibraries) {
  const paths = elfSearchPaths(await readFile(resolve(voiceRuntimePath, name)));
  if (paths.some(({ value }) => value !== ORIGIN_SEARCH_PATH)) {
    throw new Error(
      `${name} must load libraries only from its own directory: ${paths.map(({ value }) => value).join(", ")}`,
    );
  }
}
await assertNoVoiceModels(resourcesPath);
for (const [path, name] of [
  [voiceHostPath, "voice transcription"],
  [speechHostPath, "speech"],
] as const) {
  if (/from "(?!node:)/.test(await readFile(path, "utf8"))) {
    throw new Error(`The ${name} host must import nothing but node: builtins.`);
  }
}
const remoteDesktopRuntimePath = resolve(resourcesPath, "remote-desktop-runtime/linux", architecture);
const remoteDesktopExecutables = ["sunshine", "web-server", "streamer"];
await Promise.all([
  ...remoteDesktopExecutables.map((name) => access(resolve(remoteDesktopRuntimePath, name))),
  access(resolve(remoteDesktopRuntimePath, "static/stream.html")),
]);
await Promise.all(remoteDesktopExecutables.map((name) => assertElfMachine(resolve(remoteDesktopRuntimePath, name))));
await Promise.all([
  ...["darwin", "win32"].map((name) =>
    assertAbsent(resolve(resourcesPath, "remote-desktop-runtime", name), "Only this platform's runtime ships"),
  ),
  assertAbsent(
    resolve(resourcesPath, "remote-desktop-runtime/linux", architecture === "x64" ? "arm64" : "x64"),
    "Only this architecture's runtime ships",
  ),
]);

await Promise.all(
  ["codex", "claude", "grok", "cloudflared"].map((name) =>
    assertAbsent(resolve(resourcesPath, name), "Runtimes must not be packaged"),
  ),
);
await assertAbsent(
  resolve(resourcesPath, `app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk-linux-${architecture}`),
  "The native Claude runtime must not be duplicated",
);
await verifyPackagedLibraries(asarPath);
await verifyMainCodeFolder(asarPath);

const packageJson = JSON.parse(await readFile("package.json", "utf8"));
if (!isDynamicRecord(packageJson)) throw new Error("package.json is not a JSON object.");
if (!isString(packageJson.version)) throw new Error("package.json version is missing.");

const packagedManifest = JSON.parse(await readArchivedFile(asarPath, "package.json"));
if (!isDynamicRecord(packagedManifest)) throw new Error("The packaged package.json is not a JSON object.");
expectEqual(packagedManifest.name, "openbot", "packaged name");
expectEqual(packagedManifest.productName, "OpenBot", "packaged product name");
expectEqual(packagedManifest.version, packageJson.version, "packaged version");

await assertElfMachine(executablePath);

const appImages = existsSync("dist") ? await findAppImages() : [];
for (const appImage of appImages) {
  if (!appImage.startsWith(`OpenBot-${packageJson.version}-`)) {
    throw new Error(`Unexpected AppImage name: ${appImage} (expected OpenBot-${packageJson.version}-<arch>.AppImage)`);
  }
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

await verifyFuses(executablePath);

if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
  throw new Error("The launch check needs a display. Run it under `xvfb-run -a`.");
}
await verifyLaunch({
  executable: executablePath,
  lockName: "SingletonLock",
  extraEnvironment: (userDataPath) => ({
    XDG_DATA_HOME: join(userDataPath, "xdg-data"),
    XDG_CONFIG_HOME: join(userDataPath, "xdg-config"),
  }),
  stop: async (child) => {
    child.kill("SIGTERM");
    await exitsWithin(child, 5_000);
    child.kill("SIGKILL");
  },
  kill: (child) => child.kill("SIGKILL"),
  removeProfile: async (userDataPath) => {
    try {
      await rm(userDataPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch (error) {
      logger.warn("Could not remove the temporary Linux profile:", toLogValue(error));
    }
  },
});

logger.info(`Verified ${appPath}`);
logger.info(
  `OpenBot ${packageJson.version} · Linux ${architecture} · manifest · voice runtime · ASAR integrity · hardened fuses · launch`,
);

async function assertElfMachine(path: string): Promise<void> {
  const file = await readFile(path);
  if (file.toString("binary", 0, 4) !== "\x7fELF") throw new Error(`${path} has no ELF header.`);
  if (file[4] !== 2) throw new Error(`Expected a 64-bit ELF file: ${path}`);
  const machine = file.readUInt16LE(18);
  if (machine !== target.elfMachine) {
    throw new Error(
      `Expected a Linux ${target.label} file, but the ELF machine type of ${path} is 0x${machine.toString(16)}.`,
    );
  }
}

async function findAppImages(): Promise<string[]> {
  return (await readdir("dist")).filter((name) => name.endsWith(".AppImage"));
}
