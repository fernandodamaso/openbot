import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { withoutElectronRuntimeFlags } from "./electron-spawn-env";

interface StartOptions {
  profile: string;
  switches?: string[];
  environment?: NodeJS.ProcessEnv;
}

function launchProbe(executable: string, entry: string, log: string, options: StartOptions) {
  const clean = withoutElectronRuntimeFlags(process.env);
  delete clean.OPENBOT_DISABLE_GPU;
  const args = [entry, `--user-data-dir=${options.profile}`, ...(options.switches ?? [])];
  const fd = openSync(log, "w", 0o600);
  const child = (() => {
    try {
      return spawn(executable, args, {
        stdio: ["pipe", "pipe", fd],
        env: { ...clean, ...options.environment },
        detached: true,
      });
    } finally {
      closeSync(fd);
    }
  })();
  const terminate = () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  };
  const timeout = setTimeout(terminate, 120_000);
  const exited = new Promise<number | null>((resolve) => {
    child.once("close", (code) => {
      clearTimeout(timeout);
      resolve(code);
    });
  });
  const reply = new Promise<unknown>((resolve, reject) => {
    child.once("error", reject);
    assert(child.stdout);
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      if (!line.startsWith("OPENBOT_PROBE ")) return;
      try {
        resolve(JSON.parse(line.slice("OPENBOT_PROBE ".length)));
      } catch (error) {
        reject(error);
      }
    });
    lines.once("close", () => reject(new Error(`Electron did not send a result. See ${log}`)));
  });
  return { child, terminate, exited, reply, log };
}

export async function linuxProbeSuite<T>(
  kind: "gpu-fallback" | "password-store",
  records: { steps: T[] } | { results: T[] },
  run: (root: string, start: (options: StartOptions) => Promise<ReturnType<typeof launchProbe>>) => Promise<void>,
) {
  if (process.platform !== "linux") {
    process.stdout.write("SKIP Linux is required.\n");
    return;
  }
  const name = `linux-${kind}`;
  const output = join(import.meta.dirname, "..", ".openbot-build", `${name}-e2e`);
  await mkdir(output, { recursive: true });
  const report = join(output, "report.json");
  const scratch = await mkdtemp(join(tmpdir(), `${name}-`));
  let failure: string | undefined;
  const active = new Set<ReturnType<typeof launchProbe>>();
  try {
    const executable = createRequire(import.meta.url)("electron");
    assert(typeof executable === "string" && executable.length > 0);
    const bundle = join(scratch, "probe.mjs");
    const source = join(import.meta.dirname, `${name}-electron.ts`);
    execFileSync("bun", ["build", "--external=electron", "--format=esm", "--target=node", source, "--outfile", bundle]);
    let sequence = 0;
    await run(scratch, async (options) => {
      await mkdir(options.profile, { recursive: true });
      const log = join(output, `electron-${++sequence}.log`);
      const process = launchProbe(executable, bundle, log, options);
      active.add(process);
      void process.exited.then(() => active.delete(process));
      return process;
    });
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    process.exitCode = 1;
  } finally {
    for (const process of active) {
      process.terminate();
      await process.exited;
    }
    await rm(scratch, { force: true, recursive: true });
    const data = { ...records, passed: failure === undefined, error: failure };
    await writeFile(report, `${JSON.stringify(data, null, 2)}\n`);
    process.stdout.write(`${failure === undefined ? "PASS" : "FAIL"} ${report}\n`);
  }
}
