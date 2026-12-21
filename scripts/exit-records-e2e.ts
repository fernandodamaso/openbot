import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { buildDesktopProbe, reportDesktopProbe, startDesktopProbe, until } from "./desktop-probe";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "exit-records-e2e");
const CRASH_RECORD_LIMIT_MS = 5_000;

await mkdir(OUT, { recursive: true });
const root = await mkdtemp(join(tmpdir(), "openbot-exit-records-"));
const bundle = join(root, "exit-records-electron.mjs");
const userData = join(root, "user-data");
let child: ChildProcess | undefined;
let passed = false;
let error: string | undefined;
interface TraceLine {
  kind: string;
  name: string;
  outcome: string;
}
const results: { crashRecordMs?: number; crashSpan?: TraceLine; dumpCount?: number; mainLogHasQuit?: boolean } = {};

try {
  buildDesktopProbe("exit-records", bundle);

  const readyFile = join(root, "ready.json");
  const probe = startDesktopProbe({ bundle, userData, readyFile, log: join(OUT, "electron.log") });
  child = probe.child;
  const crashDumps = await probe.ready((ready) => {
    assert.ok(isDynamicRecord(ready) && typeof ready.crashDumps === "string", "the ready file names the dump folder");
    return ready.crashDumps;
  });

  const tracePath = join(userData, "logs", "trace.ndjson");
  const crashedAt = Date.now();
  probe.child.stdin?.write("crash\n");
  const span = await until(
    () => readLines(tracePath).find((line) => line.kind === "crash" && line.name === "renderer_gone"),
    "a renderer_gone span in the trace",
  );
  const crashRecordMs = Date.now() - crashedAt;
  results.crashRecordMs = crashRecordMs;
  results.crashSpan = span;
  assert.ok(crashRecordMs < CRASH_RECORD_LIMIT_MS, `the crash reached the trace after ${crashRecordMs} ms`);
  assert.equal(span.outcome, "crashed");
  const dumps = await until(() => {
    const found = filesUnder(crashDumps).filter((path) => path.endsWith(".dmp"));
    return found.length ? found : undefined;
  }, "a crash dump");
  results.dumpCount = dumps.length;
  assert.ok(
    dumps.every((path) => path.startsWith(join(userData, "Crashpad"))),
    "dumps are under the user data",
  );

  probe.child.stdin?.end("quit\n");
  assert.equal((await probe.exited).code, 0, "Electron quits cleanly");
  const mainLog = readFileSync(join(userData, "logs", "main", "main.log"), "utf8");
  results.mainLogHasQuit = mainLog.includes("Quitting: quit.");
  assert.ok(results.mainLogHasQuit, "the main log has the quit line");
  passed = true;
} catch (cause) {
  error = cause instanceof Error ? cause.message : String(cause);
} finally {
  if (child?.pid !== undefined && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  await rm(root, { recursive: true, force: true });
  await reportDesktopProbe(OUT, { passed, results, error });
}

function readLines(path: string): TraceLine[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => parseLine(line) ?? []);
}

function parseLine(line: string): TraceLine | null {
  let value = null;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (
    !isDynamicRecord(value) ||
    typeof value.kind !== "string" ||
    typeof value.name !== "string" ||
    typeof value.outcome !== "string"
  )
    return null;
  return { kind: value.kind, name: value.name, outcome: value.outcome };
}

function filesUnder(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, encoding: "utf8" }).map((path) => join(directory, path));
}
