import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { redactText } from "@openbot/logging";
import { z } from "zod";
import { ClaudeAgentClient } from "../src/backend/claude-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { waitForProvider, writeProviderReport } from "./provider-fakes/host";

if (process.platform !== "win32") {
  process.stdout.write("Windows only.\n");
  process.exit(1);
}

const launchRecord = z.object({
  argv: z.array(z.string()),
  pid: z.number().int().positive(),
  ppid: z.number().int().positive(),
});
type Wrapper = "npm" | "other-wrapper";
type Result = {
  passed: boolean;
  name: Wrapper;
  parent?: string;
  argv?: string[];
  error?: string;
  standInStopped?: boolean;
};

async function install(root: string, name: Wrapper, trace: string) {
  const bin = join(root, "Jane Doe", "npm");
  const script = name === "npm" ? "node_modules\\@anthropic-ai\\claude-code\\cli.js" : "stand-in.cjs";
  const program = join(bin, script);
  await mkdir(dirname(program), { recursive: true });
  const capture = `
const { writeFileSync, renameSync } = require("node:fs");
const result = ${JSON.stringify(trace)};
const { pid, ppid, argv } = process;
writeFileSync(result + ".pending", JSON.stringify({ argv: argv.slice(2), pid, ppid }));
renameSync(result + ".pending", result);
process.stdin.resume();
setInterval(() => {}, 1000);
`;
  await writeFile(program, capture);
  const wrapper = join(bin, "claude.cmd");
  const batch =
    name === "npm"
      ? [
          "@echo off",
          "setlocal",
          'set "dp0=%~dp0"',
          `set "_prog=${process.execPath}"`,
          `"%_prog%" "%dp0%\\${script}" %*`,
        ]
      : [`@"${process.execPath}" "%~dp0${script}" %*`];
  await writeFile(wrapper, [...batch, ""].join("\r\n"));
  return wrapper;
}

function image(pid: number): string | undefined {
  const csv = execFileSync("tasklist", ["/fi", `PID eq ${pid}`, "/nh", "/fo", "csv"], { encoding: "utf8" });
  return csv
    .trim()
    .match(/^"([^"]+)"/u)?.[1]
    ?.toLowerCase();
}

function stopped(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

async function check(name: Wrapper) {
  const result: Result = { name, passed: false };
  const root = await mkdtemp(join(tmpdir(), "openbot-claude-wrapper-"));
  const file = join(root, "started.json");
  let child: number | undefined;
  let active: ClaudeAgentClient | undefined;
  try {
    const executable = await install(root, name, file);
    const cwd = join(root, "workspace");
    await mkdir(cwd);
    const claude = new ClaudeAgentClient({ source: "system", version: "2.1.310", executable });
    active = claude;
    claude.start();
    await runCauseEffect(claude.request("thread/start", { persistSession: false, cwd }, (response) => response));
    const launch = await waitForProvider(
      "the Claude launcher",
      async () => {
        const row = await readFile(file, "utf8").catch(() => null);
        return row ? launchRecord.parse(JSON.parse(row)) : undefined;
      },
      10_000,
      50,
    );
    child = launch.pid;
    const { argv, ppid } = launch;
    result.argv = argv.map((value) => redactText(value));
    const parent = image(ppid);
    assert.ok(parent, "The parent must be running.");
    result.parent = parent;
    assert.equal(parent === "cmd.exe", name === "other-wrapper");
    assert.ok(argv.some((arg, index) => arg === "--output-format" && argv[index + 1] === "stream-json"));
    assert.ok(argv.includes("--setting-sources=user,project,local"));
    await runCauseEffect(claude.stop());
    active = undefined;
    result.standInStopped = await waitForProvider(
      "the Claude child to exit",
      async () => stopped(launch.pid),
      15_000,
      50,
    );
    result.passed = true;
  } catch (error) {
    result.error = redactText(error instanceof Error ? error.message : String(error));
  } finally {
    if (active) await runCauseEffect(active.stop()).catch(() => undefined);
    if (child && !stopped(child)) execFileSync("taskkill", ["/T", "/F", "/pid", String(child)]);
    await rm(root, { force: true, recursive: true }).catch(() => undefined);
  }
  return result;
}

const variants = [await check("npm"), await check("other-wrapper")];
const passed = variants.every((row) => row.passed);
const out = resolve(import.meta.dirname, "../.openbot-build/claude-windows-cmd-e2e");
process.stdout.write(await writeProviderReport(out, { variants, passed }));
process.exit(passed ? 0 : 1);
