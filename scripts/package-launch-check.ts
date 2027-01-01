import { type ChildProcess, spawn } from "node:child_process";
import { access, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { FuseV1Options, getCurrentFuseWire } from "@electron/fuses";
import { isMissingFileError } from "../src/backend/file-errors";
import { pathExists } from "./path-exists";

const FUSE_DISABLED = 48;
const FUSE_ENABLED = 49;
const EXPECTED_FUSES: Array<[FuseV1Options, number]> = [
  [FuseV1Options.RunAsNode, FUSE_DISABLED],
  [FuseV1Options.EnableCookieEncryption, FUSE_ENABLED],
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable, FUSE_DISABLED],
  [FuseV1Options.EnableNodeCliInspectArguments, FUSE_DISABLED],
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation, FUSE_ENABLED],
  [FuseV1Options.OnlyLoadAppFromAsar, FUSE_ENABLED],
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot, FUSE_DISABLED],
  [FuseV1Options.GrantFileProtocolExtraPrivileges, FUSE_DISABLED],
];
const ON_DEMAND_VOICE_MODELS = [
  "voice/tinyasr-v1",
  "voice/model",
  "voice/parakeet-unified-en-0.6b-int8",
  "voice/bark-3.0-plus-int8",
  "voice/whisper-turbo-int8",
  "voice/cohere-transcribe-14-lang-int8",
  "voice/parakeet-ultra-int8",
  "voice/qwen3-asr-0.6b-int8-2026-03-25",
  "voice/sense-voice-small-int8-2024-07-17",
  "voice/zipformer-thai-2024-06-20",
  "voice/lomasub-open-int8",
  "voice/cohere-transcribe-2-nano-int8",
  "voice/supertonic-3-int8",
  "voice/pokka-mini-q8",
  "voice/pokka-q8",
  "voice/runtime/encoder.int8.onnx",
  "voice/runtime/turbo-encoder.int8.onnx",
  "voice/runtime/vocoder.int8.onnx",
];
const LAUNCH_STEP_LIMIT_MS = 5 * 60_000;

interface PackageLaunch {
  executable: string;
  lockName: "SingletonLock" | "lockfile";
  args?: readonly string[];
  executableSuffix?: string;
  extraEnvironment?: (userDataPath: string) => NodeJS.ProcessEnv;
  stop: (child: ChildProcess) => Promise<void>;
  kill: (child: ChildProcess) => void;
  removeProfile: (userDataPath: string) => Promise<void>;
}

export function expectEqual(actual: unknown, expected: unknown, label: string): void {
  if (actual !== expected) {
    throw new Error(`Unexpected ${label}: ${String(actual)} (expected ${String(expected)})`);
  }
}

export async function assertAbsent(path: string, reason = "Provider runtime must not be packaged"): Promise<void> {
  try {
    await access(path);
  } catch {
    return;
  }
  throw new Error(`${reason}: ${path}`);
}

export async function assertNoVoiceModels(resourcesPath: string): Promise<void> {
  await Promise.all(
    ON_DEMAND_VOICE_MODELS.map((path) =>
      assertAbsent(resolve(resourcesPath, path), "The on-demand voice models must not be in the application"),
    ),
  );
}

export async function verifyFuses(executablePath: string): Promise<void> {
  const fuses = await getCurrentFuseWire(executablePath);
  for (const [fuse, expected] of EXPECTED_FUSES) {
    if (fuses[fuse] !== expected) {
      throw new Error(`Unexpected Electron fuse ${FuseV1Options[fuse]}: ${String(fuses[fuse])}`);
    }
  }
}

export async function exitsWithin(child: ChildProcess, limitMs: number): Promise<boolean> {
  return Promise.race([
    new Promise<boolean>((resolveExit) => child.once("exit", () => resolveExit(true))),
    delay(limitMs, false),
  ]);
}

export async function verifyLaunch(launch: PackageLaunch): Promise<void> {
  const userDataPath = await mkdtemp(join(tmpdir(), "openbot-package-smoke-"));
  const { child, stderr } = startPackage(launch, userDataPath);
  const launchExit = new Promise<never>((_, reject) => {
    child.once("exit", (code, signal) => {
      reject(new Error(`Packaged OpenBot exited during launch (${signal ?? `code ${String(code)}`}): ${stderr()}`));
    });
  });
  try {
    await waitForFirstInstance(
      launchExit,
      () => pathExists(join(userDataPath, launch.lockName)),
      "take its lock",
      stderr,
    );
    await waitForFirstInstance(launchExit, () => rendererCalledMain(userDataPath), "load its window", stderr);
    await verifySecondInstanceExits(launch, userDataPath, launchExit);
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Packaged OpenBot exited when a second instance started (${child.signalCode ?? `code ${String(child.exitCode)}`}): ${stderr()}`,
      );
    }
  } finally {
    await launch.stop(child);
    await launch.removeProfile(userDataPath);
  }
}

function startPackage(launch: PackageLaunch, userDataPath: string) {
  const suffix = launch.executableSuffix ?? "";
  const child = spawn(launch.executable, [`--user-data-dir=${userDataPath}`, ...(launch.args ?? [])], {
    env: {
      ...process.env,
      ...launch.extraEnvironment?.(userDataPath),
      CODEX_HOME: join(userDataPath, "codex-home"),
      CLAUDE_CONFIG_DIR: join(userDataPath, "claude-home"),
      OPENBOT_CODEX_PATH: join(userDataPath, `missing-codex${suffix}`),
      OPENBOT_CLAUDE_PATH: join(userDataPath, `missing-claude${suffix}`),
      OPENBOT_GROK_PATH: join(userDataPath, `missing-grok${suffix}`),
    },
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr = `${stderr}${chunk}`.slice(-4_000);
  });
  return { child, stderr: () => stderr.trim() };
}

async function waitForFirstInstance(
  launchExit: Promise<never>,
  reached: () => Promise<boolean>,
  step: string,
  stderr: () => string,
): Promise<void> {
  const stop = new AbortController();
  const waitForState = async () => {
    const limit = Date.now() + LAUNCH_STEP_LIMIT_MS;
    while (!(await reached())) {
      if (Date.now() > limit) {
        throw new Error(`Packaged OpenBot did not ${step} in 5 minutes: ${stderr()}`);
      }
      await delay(200, undefined, { signal: stop.signal });
    }
  };
  try {
    await Promise.race([launchExit, waitForState()]);
  } finally {
    stop.abort();
  }
}

async function rendererCalledMain(userDataPath: string): Promise<boolean> {
  try {
    return (await readFile(join(userDataPath, "logs", "trace.ndjson"), "utf8")).includes('"kind":"ipc"');
  } catch (error) {
    if (isMissingFileError(error)) return false;
    throw error;
  }
}

async function verifySecondInstanceExits(
  launch: PackageLaunch,
  userDataPath: string,
  launchExit: Promise<never>,
): Promise<void> {
  const { child: second, stderr } = startPackage(launch, userDataPath);
  const stop = new AbortController();
  try {
    const result = await Promise.race([
      new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolveExit) => {
        second.once("exit", (code, signal) => resolveExit({ code, signal }));
      }),
      launchExit,
      delay(LAUNCH_STEP_LIMIT_MS, null, { signal: stop.signal }),
    ]);
    if (!result) {
      throw new Error(`A second OpenBot instance did not exit in 5 minutes: ${stderr()}`);
    }
    if (result.code !== 0 || result.signal) {
      throw new Error(
        `A second OpenBot instance exited unexpectedly (${result.signal ?? `code ${String(result.code)}`}): ${stderr()}`,
      );
    }
  } finally {
    stop.abort();
    if (second.exitCode === null && second.signalCode === null) launch.kill(second);
  }
}
