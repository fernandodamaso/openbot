import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { applyLocalD1Migrations } from "../../../scripts/local-worker-storage.ts";
import { freePort } from "./local-ports.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const WRANGLER = join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");
const START_LIMIT_MS = 120_000;

interface WorkerPairConfig {
  readonly name: string;
  readonly main: string;
}

export interface WorkerPair {
  readonly origin: string;
  stop(): Promise<void>;
}

function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((stopped) => {
    child.once("exit", () => stopped());
    child.kill("SIGTERM");
  });
}

export async function emptyDirectory(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
  await mkdir(path, { recursive: true });
}

export async function startWorkerPair(
  work: string,
  first: WorkerPairConfig,
  second: WorkerPairConfig,
): Promise<WorkerPair> {
  const state = join(work, "state");
  const firstConfig = join(work, "a.jsonc");
  const secondConfig = join(work, "b.jsonc");
  await writeFile(firstConfig, JSON.stringify(first));
  await writeFile(secondConfig, JSON.stringify(second));
  await applyLocalD1Migrations({ config: firstConfig, persistTo: state, database: "openbot-auth" });
  const port = await freePort();
  const inspector = await freePort([port]);
  const child = spawn(
    WRANGLER,
    [
      "dev",
      "-c",
      firstConfig,
      "-c",
      secondConfig,
      "--persist-to",
      state,
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      String(inspector),
      "--show-interactive-dev-session=false",
    ],
    {
      cwd: work,
      env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false", NO_D1_WARNING: "true" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const log: string[] = [];
  const writeLog = () => writeFile(join(work, "wrangler-dev.log"), log.join(""));
  const started = new Promise<void>((ready, failed) => {
    const deadline = setTimeout(() => failed(new Error("wrangler dev did not start in 120 s.")), START_LIMIT_MS);
    const listen = (chunk: Buffer) => {
      const text = chunk.toString();
      log.push(text);
      if (/Ready on/u.test(text)) {
        clearTimeout(deadline);
        ready();
      }
      if (/\[ERROR\]/u.test(text)) {
        clearTimeout(deadline);
        failed(new Error(`wrangler dev failed: ${text.slice(0, 4000)}`));
      }
    };
    child.stdout?.on("data", listen);
    child.stderr?.on("data", listen);
    child.once("exit", (code) => {
      clearTimeout(deadline);
      failed(new Error(`wrangler dev stopped with ${code}: ${log.join("").slice(-4000)}`));
    });
  });
  try {
    await started;
  } catch (error) {
    await writeLog();
    await stopChild(child);
    throw error;
  }
  await writeLog();
  return {
    origin: `http://127.0.0.1:${port}`,
    stop: async () => {
      await writeLog();
      await stopChild(child);
    },
  };
}
